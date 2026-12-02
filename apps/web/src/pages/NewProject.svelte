<script lang="ts">
  import { palA } from '../lib/palette.gen';
  // /project/new – Mapbox-Karte, Adresssuche, quadratischer Kontextbereich (500–1200 m), Create project.
  import { onMount, onDestroy } from 'svelte';
  import mapboxgl from 'mapbox-gl';
  import 'mapbox-gl/dist/mapbox-gl.css';
  import { useQueryClient } from '@tanstack/svelte-query';
  import AppTopbar from '../components/layout/AppTopbar.svelte';
  import Button from '../components/ui/Button.svelte';
  import IconButton from '../components/ui/IconButton.svelte';
  import SearchInput from '../components/ui/SearchInput.svelte';
  import Icon from '../components/ui/Icon.svelte';
  import { MAPBOX_TOKEN, MAPBOX_STYLE_LIGHT, MAPBOX_STYLE_SATELLITE, DEFAULT_MAP_CENTER } from '../lib/config';
  import { geocode, type GeocodeResult } from '../lib/util/mapbox';
  import { metersPerPixel, parseCoordinates, squareBounds } from '../lib/util/geo';
  import { projectApi, miscApi, chatApi } from '../lib/api/endpoints';
  import { ApiError, Status } from '../lib/api/http';
  import { navigate, query } from '../lib/router';
  import { notify, openUpgrade } from '../lib/stores/ui';
  import { qk } from '../lib/query';
  import { ParcelMapLayer } from '../lib/workspace/parcelMap.svelte';
  import { intlLocale, t, tServer, isLocale, locale, setLocale } from '../lib/i18n/index.svelte';

  // 22.11.2026 größer (vorher 356–800 m): mehr Umgebung im 3D-Modell
  const CONTEXT_MIN_M = 500;
  const CONTEXT_MAX_M = 1200;

  const client = useQueryClient();
  let container: HTMLDivElement | undefined = $state();
  let map: mapboxgl.Map | null = null;
  let mapLoading = $state(true);
  let satellite = $state(false);
  /** Vorschaubild für den Kartenart-Knopf: die jeweils andere Kartenart am aktuellen Ausschnitt. */
  let thumbAt = $state<{ lng: number; lat: number; zoom: number } | null>(null);
  const satThumb = $derived.by(() => {
    if (!MAPBOX_TOKEN || !thumbAt) return '';
    const style = (satellite ? MAPBOX_STYLE_LIGHT : MAPBOX_STYLE_SATELLITE).replace('mapbox://styles/', '');
    const z = Math.max(0, Math.min(20, thumbAt.zoom - 1)).toFixed(2);
    return `https://api.mapbox.com/styles/v1/${style}/static/${thumbAt.lng.toFixed(5)},${thumbAt.lat.toFixed(5)},${z}/108x108?attribution=false&logo=false&access_token=${MAPBOX_TOKEN}`;
  });
  function syncThumb() {
    if (!map) return;
    const c = map.getCenter();
    thumbAt = { lng: c.lng, lat: c.lat, zoom: map.getZoom() };
  }
  let viewport = $state({ w: 0, h: 0 });
  let zoom = $state(15);
  let centerLat = $state(DEFAULT_MAP_CENTER[1]);

  // Suche
  let q = $state('');
  let results = $state<GeocodeResult[]>([]);
  let active = $state(-1);
  let searching = $state(false);
  let showResults = $state(false);
  let searchCtrl: AbortController | null = null;
  let searchTimer: ReturnType<typeof setTimeout> | undefined;

  // Einstieg (Nutzer 28.11.2026): immer erst die Adresse. Die Karte schlägt das Grundstück vor (Flurstück an der Adresse und
  // eingeschlossene Restflächen), danach legt „Projekt anlegen“ an – die Umgebung lädt im Projekt, und der Assistent fragt, was
  // gebaut werden soll. „Direkt auf der Karte wählen“ überspringt die Adresse.
  let phase = $state<'address' | 'map'>('address');
  let addressEl: HTMLInputElement | undefined = $state();
  let locating = $state(false);
  /** Stufe der Ortssuche, als Statuszeile unter dem Feld */
  let locateStage = $state('');
  /** gefundener Ort; `extra` = dazu vorgeschlagene Restflächen (Nummern) */
  let located = $state<{ place: string; parcel: boolean; asked: string | null; extra: string[] } | null>(null);
  let locateNote = $state<string | null>(null);

  function toMap() {
    phase = 'map';
    locateNote = null;
    showResults = false;
  }

  const flyAndWait = (center: [number, number], z: number) =>
    new Promise<void>((resolve) => {
      if (!map) return resolve();
      const done = setTimeout(resolve, 4000);
      map.once('moveend', () => {
        clearTimeout(done);
        resolve();
      });
      map.flyTo({ center, zoom: z, speed: 1.8 });
    });

  /** zum Ort fahren und das Grundstück vorschlagen: Flurstück am Adresspunkt (oder nach Nummer) plus eingeschlossene Restflächen */
  async function goTo(hit: GeocodeResult, parcelNo: string | null = null) {
    q = hit.title;
    showResults = false;
    results = [];
    locateStage = t('Marking the parcel…');
    const precise = /^(address|poi|coords)/.test(String(hit.id));
    await flyAndWait(hit.center, precise || parcelNo ? 17.3 : 15.6);
    const ready = parcels ? await parcels.whenReady() : false;
    const id = ready && parcels ? parcels.findParcel(precise ? hit.center : null, parcelNo) : null;
    let extra: string[] = [];
    if (id && parcels) {
      const more = parcels.enclosedFor([id]);
      parcels.setSelection([id, ...more]);
      extra = parcels.labelsOf(more);
    }
    located = { place: [hit.title, hit.subtitle].filter(Boolean).join(', '), parcel: !!id, asked: parcelNo, extra };
  }

  /** Eingabe ohne gewählten Treffer: Adresse oder Flurstück aus dem Text lesen (Server), suchen und hinfahren */
  async function findFromText() {
    const text = q.trim();
    if (!text || locating) return;
    locating = true;
    locateNote = null;
    located = null;
    try {
      for (let i = 0; i < 100 && mapLoading; i++) await new Promise((r) => setTimeout(r, 100));
      const coords = parseCoordinates(text);
      if (coords) return void (await goTo({ id: 'coords', title: text, subtitle: '', center: coords } as GeocodeResult));
      locateStage = t('Searching for “{place}”…', { place: text });
      const c = map?.getCenter();
      let hit = (await geocode(text, c ? [c.lng, c.lat] : undefined).catch(() => []))[0];
      let parcelNo: string | null = null;
      // „Flurstück 848/a, Gemarkung Neustadt“ und freie Texte: Ort und Nummer lesen lassen
      if (!hit || /flurst|gemarkung/i.test(text)) {
        const loc = await chatApi.locate(text).catch(() => null);
        parcelNo = loc?.parcel ?? null;
        const query = loc?.query ?? loc?.district ?? null;
        if (query) hit = (await geocode(query, c ? [c.lng, c.lat] : undefined).catch(() => []))[0] ?? hit;
      }
      if (!hit) {
        locateNote = t('“{place}” was not found. Search the address above or move the map.', { place: text });
        return;
      }
      await goTo(hit, parcelNo);
    } finally {
      locating = false;
      locateStage = '';
      phase = 'map';
    }
  }

  async function pickResult(r: GeocodeResult) {
    if (locating) return;
    locating = true;
    locateNote = null;
    located = null;
    try {
      for (let i = 0; i < 100 && mapLoading; i++) await new Promise((res) => setTimeout(res, 100));
      await goTo(r);
    } finally {
      locating = false;
      locateStage = '';
      phase = 'map';
    }
  }

  function onAddressKey(e: KeyboardEvent) {
    if (e.key === 'Enter' && !(showResults && active >= 0)) {
      e.preventDefault();
      const r = showResults ? results[0] : undefined;
      if (r && r.id !== 'coords') void pickResult(r);
      else void findFromText();
      return;
    }
    onSearchKey(e);
  }

  // Erstellung
  let creating = $state(false);
  let stepText = $state('Setting up your project');
  const STEPS = ['Setting up your project', 'Fetching context buildings', 'Fetching terrain', 'Placing trees', 'Finalizing workspace'];

  // Grundstück aus Flurstücken (optional): Auswahl zentriert den Kontextbereich auf das Grundstück
  let parcels = $state<ParcelMapLayer | null>(null);
  const siteTooLarge = $derived(!!parcels?.site && parcels.siteSizeM() * 1.25 > CONTEXT_MAX_M);
  const fmtM2 = (n: number) => Math.round(n).toLocaleString(intlLocale());

  function zoomForContext(sizeMeters: number, lat: number) {
    const targetMpp = sizeMeters / Math.max(200, desiredPx);
    return Math.log2((Math.cos((lat * Math.PI) / 180) * 2 * Math.PI * 6378137) / (512 * targetMpp));
  }

  function onParcelSelection() {
    const site = parcels?.site;
    if (!map || !site) return;
    const [w, s, e, n] = site.bbox;
    const center: [number, number] = [(w + e) / 2, (s + n) / 2];
    // context area ≈ 2.4 × site, within the allowed CONTEXT_MIN_M–CONTEXT_MAX_M
    const want = Math.max(CONTEXT_MIN_M, Math.min(CONTEXT_MAX_M, (parcels?.siteSizeM() ?? 0) * 2.4));
    map.easeTo({ center, zoom: Math.min(18, Math.max(14, zoomForContext(want, center[1]))), duration: 600 });
  }

  const mpp = $derived(metersPerPixel(centerLat, zoom));
  const desiredPx = $derived(Math.min(viewport.w, viewport.h) * 0.72);
  const rawMeters = $derived(desiredPx * mpp);
  const tooFar = $derived(rawMeters > CONTEXT_MAX_M);
  const sizeM = $derived(Math.round(Math.max(CONTEXT_MIN_M, Math.min(CONTEXT_MAX_M, rawMeters))));
  const boxPx = $derived(Math.min(sizeM / mpp, Math.min(viewport.w, viewport.h) * 0.92));

  onMount(() => {
    // Einstieg von der Website (02.12.2026): ?adresse=… aus dem Hero-Formular vorbelegen und die Vorschläge holen
    // (Geocoder und Flurstückssuche wie beim Tippen, kostet keine Credits); ?lang=en stellt die Sprache für diese Sitzung um
    const lang = $query.get('lang');
    if (isLocale(lang) && lang !== locale.current) void setLocale(lang, false);
    const vorgabe = $query.get('adresse')?.trim().slice(0, 200);
    if (vorgabe && phase === 'address') {
      q = vorgabe;
      onSearchInput(q);
    }
    // Einstieg: gleich lostippen können
    if (phase === 'address') requestAnimationFrame(() => addressEl?.focus({ preventScroll: true }));
    if (!MAPBOX_TOKEN || !container) {
      mapLoading = false;
      return;
    }
    mapboxgl.accessToken = MAPBOX_TOKEN;
    map = new mapboxgl.Map({
      container,
      style: MAPBOX_STYLE_LIGHT,
      center: DEFAULT_MAP_CENTER,
      zoom: 15, // auf Dresdens Breite liegt der Umgebungsbereich damit bei ≈ 700–800 m
      attributionControl: true,
      pitchWithRotate: false,
      dragRotate: false
    });
    map.touchZoomRotate.disableRotation();
    const sync = () => {
      if (!map) return;
      zoom = map.getZoom();
      centerLat = map.getCenter().lat;
    };
    map.on('move', sync);
    map.on('moveend', syncThumb);
    map.on('load', syncThumb);
    map.on('load', () => {
      mapLoading = false;
      sync();
      if (map) {
        parcels = new ParcelMapLayer(map, onParcelSelection);
        void parcels.refresh();
      }
    });
    const ro = new ResizeObserver(() => {
      if (!container) return;
      viewport = { w: container.clientWidth, h: container.clientHeight };
      map?.resize();
    });
    ro.observe(container);
    return () => ro.disconnect();
  });
  onDestroy(() => {
    parcels?.destroy();
    map?.remove();
    map = null;
  });

  function toggleSatellite() {
    satellite = !satellite;
    map?.setStyle(satellite ? MAPBOX_STYLE_SATELLITE : MAPBOX_STYLE_LIGHT);
  }

  function onSearchInput(v: string) {
    clearTimeout(searchTimer);
    active = -1;
    if (!v.trim()) {
      results = [];
      showResults = false;
      return;
    }
    searchTimer = setTimeout(async () => {
      searchCtrl?.abort();
      searchCtrl = new AbortController();
      searching = true;
      showResults = true;
      const coords = parseCoordinates(v);
      const c = map?.getCenter();
      try {
        const [geo] = await Promise.all([
          geocode(v, c ? [c.lng, c.lat] : undefined, searchCtrl.signal),
          miscApi.propertySearch(v).catch(() => [])
        ]);
        results = coords
          ? [{ id: 'coords', title: `${coords[1].toFixed(5)}, ${coords[0].toFixed(5)}`, subtitle: t('Coordinates'), center: coords }, ...geo]
          : geo;
      } catch {
        /* abgebrochen */
      } finally {
        searching = false;
      }
    }, 250);
  }

  /** Treffer der Suche: hinfahren und (bei einer Adresse) das Grundstück vorschlagen */
  function choose(r: GeocodeResult) {
    void pickResult(r);
  }

  function onSearchKey(e: KeyboardEvent) {
    if (!showResults) return;
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      active = Math.min(results.length - 1, active + 1);
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      active = Math.max(0, active - 1);
    } else if (e.key === 'Enter') {
      e.preventDefault();
      const r = results[active] ?? results[0];
      if (r) choose(r);
    } else if (e.key === 'Escape') {
      showResults = false;
    }
  }

  async function create() {
    if (!map) return void notify.warning(t('Please position the context box on the map'));
    if (tooFar) return;
    const c = map.getCenter();
    const bounds = squareBounds([c.lng, c.lat], sizeM);
    creating = true;
    let i = 0;
    const timer = setInterval(() => (stepText = STEPS[Math.min(STEPS.length - 1, ++i)]), 2200);
    try {
      // picked site → `property` of createProject: the server creates the first scenario with a zone on it
      const site = parcels?.site;
      const labels = parcels?.selectedLabels ?? [];
      const property = site
        ? {
            id: parcels!.selectedIds.join('+').slice(0, 256),
            designation: (labels.length === 1 ? labels[0] : `${labels[0]} +${labels.length - 1}`).slice(0, 200),
            geometry: { type: 'Polygon', coordinates: [[...site.ring, site.ring[0]]] }
          }
        : undefined;
      const res: any = await projectApi.create(bounds, property ? { property } : {});
      await client.invalidateQueries({ queryKey: qk.projects });
      const project = res?.project ?? res;
      const pid = project?._id ?? res?.projectId;
      const evalId = res?.evaluationId ?? res?.evaluation?._id ?? project?.evaluations?.[0]?._id;
      // im Projekt öffnet sich der Assistent und fragt, was gebaut werden soll (die Umgebung lädt derweil)
      if (pid) {
        try {
          sessionStorage.setItem(`plotra.intake.${pid}`, JSON.stringify({ ask: true, at: Date.now() }));
        } catch {
          /* kein Speicher: ohne Assistent weiter */
        }
      }
      if (pid && evalId) navigate(`/project/${pid}/scenario/${evalId}`);
      else if (pid) navigate(`/project/${pid}`);
      else navigate('/');
    } catch (e) {
      const err = e as ApiError;
      if (err.status === Status.RequiresPlanUpgrade) {
        openUpgrade(/project/i.test(err.message) ? 'project_limit' : 'credit_cap_free');
      } else notify.error(err.message ? tServer(err.message) : t('Couldn’t generate the 3D context for this area. Try selecting a smaller area or try again later.'));
    } finally {
      clearInterval(timer);
      creating = false;
      stepText = STEPS[0];
    }
  }
</script>


<div class="page">
  <AppTopbar title={t('Create new project')} />
  <div class="map-wrap">
    <div class="map" bind:this={container}></div>

    {#if !MAPBOX_TOKEN}
      <div class="no-token">Map unavailable: set <code>VITE_MAPBOX_TOKEN</code> in <code>.env.local</code>.</div>
    {/if}

    <div class="location-search" class:hidden={phase === 'address'}>
      <SearchInput
        bind:value={q}
        stretch
        placeholder={t('Address, coordinates or property')}
        label={t('Address, coordinates or property')}
        oninput={onSearchInput}
        onkeydown={onSearchKey}
        controls="search-results"
        expanded={showResults}
        activeDescendant={active >= 0 ? `res-${active}` : undefined}
      />
      {#if showResults}
        <ul class="results" id="search-results" role="listbox">
          {#if searching && !results.length}
            <li class="hint">{t('Searching…')}</li>
          {:else if !results.length}
            <li class="hint">{t('No results')}</li>
          {/if}
          {#each results as r, i (r.id)}
            <li id="res-{i}" role="option" aria-selected={i === active}>
              <button class="result" class:active={i === active} onclick={() => choose(r)}>
                <Icon name="flag" size={14} />
                <span><span class="result-title">{r.title}</span><span class="result-subtitle">{r.subtitle}</span></span>
              </button>
            </li>
          {/each}
        </ul>
      {/if}
    </div>

    {#if viewport.w > 0 && phase === 'map'}
      <div class="context-box" class:far={tooFar} style:width="{boxPx}px" style:height="{boxPx}px">
        <div class="dimension-label">{t('Select your context area:')}<br />{sizeM} m x {sizeM} m</div>
        <span class="center-dot"></span>
      </div>
    {/if}

    {#if tooFar && !mapLoading}
      <div class="zoom-message" role="status">{t('Zoom in to create project')}</div>
    {/if}

    <div class="map-controls" class:hidden={phase === 'address'}>
      <IconButton shape="square" variant="secondary" icon="plus" label={t('Zoom in')} onclick={() => map?.zoomIn()} />
      <IconButton shape="square" variant="secondary" icon="minus" label={t('Zoom out')} onclick={() => map?.zoomOut()} />
      <button class="sat" class:active={satellite} aria-pressed={satellite} aria-label={t('Satellite view')} onclick={toggleSatellite} style:background-image={satThumb ? `linear-gradient(${palA('graphite100', 0.38)}, ${palA('graphite100', 0.38)}), url("${satThumb}")` : undefined}>
        <Icon name={satellite ? 'globe' : 'satellite'} size={18} />
        <span>{satellite ? t('Map') : t('Satellite')}</span>
      </button>
    </div>

    <div class="bottom-stack" class:hidden={phase === 'address'}>
    {#if parcels && !mapLoading && !tooFar}
      <div class="site-bar" role="status" aria-live="polite">
        {#if parcels.selectedIds.length}
          <span class="chip"><span class="swatch"></span><b>{parcels.selectedIds.length === 1 ? t('{n} parcel', { n: 1 }) : t('{n} parcels', { n: parcels.selectedIds.length })}</b> <span class="muted">{fmtM2(parcels.selectedArea)} m²</span></span>
          {#if located?.parcel}<span class="place" title={located.place}><Icon name="flag" size={13} />{located.place}</span>{/if}
          <button class="icon" aria-label={t('Clear site')} onclick={() => parcels?.clear()}><Icon name="x" size={14} /></button>
          <span class="row" class:warn={parcels.restarted || siteTooLarge} class:detail={!!parcels.hover}>
            {parcels.hover
              ? [parcels.hover.label, `${fmtM2(parcels.hover.area)} m²`, parcels.hover.landUse, parcels.hover.location].filter(Boolean).join(' · ')
              : parcels.restarted
                ? t('That parcel does not adjoin – started a new selection.')
                : siteTooLarge
                  ? t('The site is larger than the maximum context area (1200 m).')
                  : located?.parcel
                    ? located.extra.length
                      ? t('Suggested: the parcel at the address and the enclosed small parcels {list} – click parcels to change the site.', { list: located.extra.join(', ') })
                      : t('Suggested: the parcel at the address – click adjoining parcels to extend the site.')
                    : t('The first scenario starts with a generative zone on this site. Add adjoining parcels to extend it.')}
          </span>
        {:else if parcels.status === 'zoom'}
          <span class="row">{t('Zoom in to pick your site from cadastral parcels (optional).')}</span>
        {:else if parcels.status === 'loading'}
          <span class="row">{t('Loading parcels…')}</span>
        {:else if parcels.status === 'unsupported'}
          <span class="row">{t("Parcels aren't available for this location (only in Germany).")}</span>
        {:else if parcels.status === 'error'}
          <span class="row">{t("Couldn't load parcels.")}</span>
        {:else}
          <span class="row">{t('Click a parcel to pick your site (optional).')}</span>
        {/if}
        {#if !parcels.selectedIds.length && parcels.status === 'ready'}
          <span class="row hover" class:empty={!parcels.hover}>
            {parcels.hover
              ? [parcels.hover.label, `${fmtM2(parcels.hover.area)} m²`, parcels.hover.landUse, parcels.hover.location].filter(Boolean).join(' · ')
              : t('Hover a parcel for details')}
          </span>
        {/if}
        {#if parcels.status === 'ready' || parcels.selectedIds.length}
          {#if parcels.attribution}<span class="row attribution">{t('Parcels {attribution}', { attribution: parcels.attribution })}</span>{/if}
        {/if}
      </div>
    {/if}

    {#if (located && !(located.parcel && parcels?.selectedIds.length)) || locateNote}
      <div class="found" role="status">
        <Icon name={located ? 'flag' : 'info'} size={14} />
        <span>
          {#if located}
            {located.asked
              ? t('Found {place}, but not parcel {parcel}. Click your parcel on the map.', { place: located.place, parcel: located.asked })
              : t('Found {place}. Click your parcel on the map.', { place: located.place })}
          {:else}{locateNote}{/if}
        </span>
        <button class="icon" aria-label={t('Close')} onclick={() => ((located = null), (locateNote = null))}><Icon name="x" size={13} /></button>
      </div>
    {/if}
    {#if phase === 'map'}
      <div class="create-bar">
        <span class="create-hint">{t('Next, PLOTRA loads the surroundings and the assistant asks what you want to build.')}</span>
        <Button variant="primary" iconRight="arrow-right" disabled={tooFar || mapLoading || !MAPBOX_TOKEN} loading={creating} onclick={() => void create()}>{t('Create project')}</Button>
      </div>
    {/if}
    </div>

    {#if phase === 'address'}
      <!-- Einstieg (Nutzer 28.11.2026): immer erst die Adresse; danach Karte mit Grundstücksvorschlag, dann Assistent im Projekt -->
      <section class="describe" aria-labelledby="address-title">
        <div class="describe-inner">
          <h1 id="address-title">{t('Where do you want to build?')}</h1>
          <p class="lead">{t('Enter the address or parcel. The map suggests the site; then PLOTRA loads the surroundings and the assistant asks what you want to build.')}</p>
          <!-- Handy-Hinweis (02.12.2026): nur unter 768 px -->
          <p class="handy-hinweis">{t('PLOTRA is built for the computer. On your phone you can sign up and view projects; to plan, open PLOTRA on a computer.')}</p>
          <form
            class="address"
            role="search"
            onsubmit={(e) => {
              e.preventDefault();
              void findFromText();
            }}
          >
            <Icon name="search" size={18} />
            <input
              bind:this={addressEl}
              bind:value={q}
              type="text"
              role="combobox"
              autocomplete="off"
              aria-label={t('Address, coordinates or property')}
              aria-controls="address-results"
              aria-expanded={showResults}
              aria-activedescendant={active >= 0 ? `ares-${active}` : undefined}
              placeholder={t('e.g. Leipziger Straße 1, Dresden')}
              oninput={() => onSearchInput(q)}
              onkeydown={onAddressKey}
              disabled={locating}
            />
            <Button type="submit" variant="primary" icon="arrow-right" loading={locating} disabled={!q.trim()}>{t('Continue')}</Button>
            {#if showResults && results.length}
              <ul class="results address-results" id="address-results" role="listbox">
                {#each results as r, i (r.id)}
                  <li id="ares-{i}" role="option" aria-selected={i === active}>
                    <button type="button" class="result" class:active={i === active} onclick={() => void pickResult(r)}>
                      <Icon name="flag" size={14} />
                      <span><span class="result-title">{r.title}</span><span class="result-subtitle">{r.subtitle}</span></span>
                    </button>
                  </li>
                {/each}
              </ul>
            {/if}
          </form>
          <p class="locating" role="status">{locating ? locateStage : ''}</p>
          <button type="button" class="skip" onclick={toMap} disabled={locating}><Icon name="parcel" size={15} />{t('Or pick the site directly on the map')}</button>
        </div>
      </section>
    {/if}

    {#if mapLoading && MAPBOX_TOKEN && phase === 'map'}
      <div class="map-loading-overlay">{t('Preparing map...')}</div>
    {/if}
    {#if creating}
      <div class="waiting">
        <div class="wbox">
          <strong>{t(stepText)}</strong>
          <div class="progress"><span></span></div>
        </div>
      </div>
    {/if}
  </div>
</div>

<style>
  .page {
    height: 100vh;
    display: flex;
    flex-direction: column;
  }
  .map-wrap {
    position: relative;
    flex: 1;
    overflow: hidden;
  }
  .map {
    position: absolute;
    inset: 0;
    background: var(--grey-150);
  }
  .no-token {
    position: absolute;
    inset: 0;
    display: flex;
    align-items: center;
    justify-content: center;
    color: var(--grey-500);
    font-size: var(--fs-sm);
    padding: 16px;
    text-align: center;
  }
  .location-search {
    position: absolute;
    top: 1rem;
    left: 50%;
    transform: translateX(-50%);
    width: min(26rem, calc(100% - 32px));
    z-index: 5;
  }
  .location-search.hidden,
  .bottom-stack.hidden,
  .map-controls.hidden {
    display: none;
  }
  .location-search :global(.search) {
    background: var(--white);
    box-shadow: var(--shadow-sm);
  }
  .results {
    list-style: none;
    margin-top: 4px;
    padding: 4px;
    background: var(--white);
    border-radius: var(--r-panel);
    box-shadow: var(--shadow-md);
    max-height: 18rem;
    overflow: auto;
  }
  .result {
    display: flex;
    gap: 0.6rem;
    align-items: flex-start;
    width: 100%;
    text-align: left;
    padding: 0.5rem;
    border-radius: var(--r-knopf-s);
  }
  .result.active {
    background: var(--grey-100);
  }
  @media (hover: hover) and (pointer: fine) {
  .result:hover {
    background: var(--grey-100);
  }
}
  .result > span {
    display: flex;
    flex-direction: column;
    min-width: 0;
  }
  .result-title {
    font-size: var(--fs-sm);
    color: var(--grey-700);
  }
  .result-subtitle {
    font-size: var(--fs-xs);
    color: var(--grey-400);
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .hint {
    padding: 0.5rem;
    font-size: var(--fs-xs);
    color: var(--grey-400);
  }
  .context-box {
    position: absolute;
    left: 50%;
    top: 50%;
    transform: translate(-50%, -50%);
    border: 1px dashed color-mix(in srgb, var(--graphite-100) 55%, transparent);
    box-shadow: 0 0 0 200vmax color-mix(in srgb, var(--shadow-ink) 28%, transparent);
    pointer-events: none;
    z-index: 2;
    transition: border-color var(--p-dauer-bedien);
  }
  .context-box.far {
    border-color: color-mix(in srgb, var(--graphite-100) 70%, transparent);
  }
  .dimension-label {
    position: absolute;
    top: 0.5rem;
    left: 50%;
    transform: translateX(-50%);
    background: color-mix(in srgb, var(--graphite-100) 70%, transparent);
    color: var(--white);
    font-size: var(--fs-2xs);
    line-height: var(--p-zeile-ui);
    text-align: center;
    padding: 4px 10px;
    border-radius: var(--r-marke);
    white-space: nowrap;
  }
  .center-dot {
    position: absolute;
    left: 50%;
    top: 50%;
    width: 6px;
    height: 6px;
    border-radius: 50%;
    background: var(--grey-700);
    transform: translate(-50%, -50%);
  }
  .zoom-message {
    position: absolute;
    top: 50%;
    left: 50%;
    transform: translate(-50%, -50%);
    z-index: 3;
    background: color-mix(in srgb, var(--graphite-100) 60%, transparent);
    color: var(--white);
    font-weight: var(--p-gewicht-betont);
    padding: 0.6rem 1.2rem;
    border-radius: var(--r-panel);
    box-shadow: var(--shadow-sm);
  }
  .map-controls {
    position: absolute;
    right: 1rem;
    bottom: 2rem;
    display: flex;
    gap: 0.4rem;
    z-index: 4;
    align-items: flex-end;
  }
  .map-controls :global(.ib) {
    background: var(--white);
  }
  .sat {
    width: 54px;
    height: 54px;
    border-radius: var(--r-knopf);
    border: 1px solid var(--white);
    background: var(--grey-600) center / cover no-repeat;
    color: var(--white);
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    font-size: 10px;
    box-shadow: var(--shadow-sm);
  }
  .sat.active {
    background-color: var(--grey-500);
  }
  /* Projektbeschreibung: Chat-Eingabefeld unten mittig (Claude/ChatGPT-artig), wächst mit dem Text */
  .bottom-stack {
    position: absolute;
    left: 50%;
    bottom: 1.25rem;
    transform: translateX(-50%);
    z-index: 4;
    width: min(44rem, calc(100% - 2rem));
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 8px;
    pointer-events: none;
  }
  .bottom-stack > :global(*) {
    pointer-events: auto;
  }
  .site-bar {
    max-width: min(36rem, 100%) !important;
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: center;
    gap: 0.3rem 0.6rem;
    background: var(--white);
    border-radius: var(--r-panel);
    box-shadow: var(--shadow-md);
    padding: 0.5rem 0.8rem;
    font-size: var(--fs-sm);
    color: var(--grey-700);
    width: max-content;
    max-width: 100%;
  }
  .site-bar .chip {
    display: inline-flex;
    align-items: center;
    gap: 0.45rem;
    min-height: 1.9rem;
  }
  .site-bar .swatch {
    width: 1rem;
    height: 1rem;
    border-radius: var(--r-balken);
    background: var(--parcel-10);
    border: 1px solid var(--parcel-100);
  }
  .site-bar .muted {
    color: var(--grey-500);
  }
  .site-bar .icon {
    display: inline-flex;
    padding: 0.25rem;
    border-radius: var(--r-knopf-s);
  }
  @media (hover: hover) and (pointer: fine) {
  .site-bar .icon:hover {
    background: var(--grey-100);
  }
}
  .site-bar .row {
    flex-basis: 100%;
    text-align: center;
    font-size: var(--fs-xs);
    line-height: var(--p-zeile-klein);
    color: var(--grey-600);
  }
  .site-bar .place {
    display: inline-flex;
    align-items: center;
    gap: 4px;
    min-width: 0;
    max-width: 22rem;
    color: var(--grey-600);
    font-size: var(--fs-xs);
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .site-bar .row.detail {
    color: var(--grey-700);
  }
  .site-bar .row.warn {
    color: var(--green-500);
    font-weight: var(--p-gewicht-betont);
  }
  .site-bar .row.hover {
    min-height: 2.6em;
    display: flex;
    align-items: center;
    justify-content: center;
    color: var(--grey-700);
  }
  .site-bar .row.hover.empty {
    color: var(--grey-400, var(--fog-100));
  }
  .site-bar .row.attribution {
    font-size: 10px;
    color: var(--grey-500);
  }

  .map-loading-overlay {
    position: absolute;
    inset: 0;
    display: flex;
    align-items: center;
    justify-content: center;
    background: var(--horizon);
    color: var(--ink-60);
    z-index: 6;
  }
  .waiting {
    position: absolute;
    inset: 0;
    /* Projekt wird angelegt: Laden mit Verlauf „Horizon“ */
    background: var(--horizon);
    z-index: 10;
    display: flex;
    align-items: center;
    justify-content: center;
    animation: overlay-in var(--p-dauer-flaeche) ease-out;
  }
  .wbox {
    display: flex;
    flex-direction: column;
    gap: 1rem;
    align-items: center;
    width: min(20rem, 90%);
  }
  .progress {
    width: 100%;
    height: 4px;
    background: var(--zustand-flaeche);
    border-radius: var(--r-balken);
    overflow: hidden;
  }
  .progress span {
    display: block;
    height: 100%;
    width: 40%;
    background: var(--zustand); /* Fortschritt ist Zustand: Petrol */
    animation: progress-indeterminate 2.4s infinite ease-in-out;
  }
  @keyframes progress-indeterminate {
    from {
      transform: translateX(-100%);
    }
    to {
      transform: translateX(250%);
    }
  }
  /* Einstieg (Dok. 88 §14): Frage mittig auf dem Verlauf „Horizon“ (01.12.2026, Marke „Farbfeld“: ruhiger Schein aus
     Salbei und Blau mit Korn; deckt die Karte, die erst im nächsten Schritt gebraucht wird). Darüber ein feines Raster,
     zur Mitte hin ausgeblendet. Das Adressfeld bleibt weiß. */
  .describe {
    position: absolute;
    inset: 0;
    z-index: 8;
    display: flex;
    align-items: center;
    justify-content: center;
    padding: 1rem;
    background: var(--horizon);
    isolation: isolate;
  }
  .describe::before {
    content: '';
    position: absolute;
    inset: 0;
    z-index: -1;
    background: var(--raster);
    mask-image: radial-gradient(75% 70% at 50% 42%, transparent 18%, #000 75%);
    pointer-events: none;
  }
  .describe-inner {
    width: min(44rem, 100%);
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 12px;
    margin-top: -6vh;
  }
  .describe h1 {
    font-size: clamp(1.5rem, 3.2vw, 2.1rem);
    font-weight: var(--p-gewicht-betont);
    letter-spacing: -0.01em;
    color: var(--tinte, var(--grey-700));
    text-align: center;
    text-wrap: balance;
  }
  .describe .lead {
    max-width: 36rem;
    text-align: center;
    color: var(--ink-60);
    font-size: var(--fs-sm);
    line-height: var(--p-zeile-text);
    text-wrap: pretty;
  }
  /* Handy-Hinweis (02.12.2026): ruhige Textzeile, nur unter 768 px */
  .handy-hinweis {
    display: none;
    max-width: 36rem;
    margin: 0;
    padding: 10px 12px;
    border-radius: var(--p-radius-bedien);
    background: var(--p-farbe-vertieft);
    color: var(--tinte-2);
    font-size: var(--p-schrift-13);
    line-height: var(--p-zeile-text);
    text-align: center;
  }
  @media (max-width: 767px) {
    .handy-hinweis {
      display: block;
    }
  }
  .skip {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    font-size: var(--fs-sm);
    color: var(--grey-600);
    padding: 6px 10px;
    border-radius: var(--r-knopf);
    transition: background-color var(--p-dauer-druck) ease, color var(--p-dauer-druck) ease;
  }
  .skip:focus-visible {
    background: var(--grey-100);
    color: var(--grey-700);
  }
  @media (hover: hover) and (pointer: fine) {
  .skip:hover:not(:disabled) {
    background: var(--grey-100);
    color: var(--grey-700);
  }
}
  .skip:disabled {
    opacity: 0.5;
  }
  /* Einstieg: Adressfeld (Nutzer 28.11.2026) */
  .address {
    position: relative;
    width: 100%;
    display: flex;
    align-items: center;
    gap: 10px;
    margin-top: 6px;
    padding: 8px 8px 8px 16px;
    background: var(--panel);
    border: 1px solid var(--linie);
    border-radius: var(--r-knopf);
    transition: box-shadow var(--p-dauer-bedien) ease, border-color var(--p-dauer-bedien) ease;
  }
  .address:focus-within {
    border-color: var(--zustand);
    box-shadow: var(--focus-ring-halo);
  }
  .address > :global(svg) {
    flex-shrink: 0;
    color: var(--grey-500);
  }
  .address input {
    flex: 1;
    min-width: 0;
    border: 0;
    background: transparent;
    font-size: var(--fs-md, 15px);
    color: var(--tinte, var(--grey-700));
    padding: 8px 0;
  }
  .address input:focus {
    outline: none;
  }
  .address input::placeholder {
    color: var(--grey-400);
  }
  .address :global(.btn:disabled:not([aria-busy])) {
    opacity: 0.35;
  }
  .address-results {
    position: absolute;
    left: 0;
    right: 0;
    top: calc(100% + 6px);
    z-index: 2;
    text-align: left;
  }
  .locating {
    min-height: 1.4em;
    font-size: var(--fs-sm);
    color: var(--grey-600);
  }
  /* Kartenschritt: Anlegen */
  .create-bar {
    width: 100%;
    display: flex;
    align-items: center;
    gap: 12px;
    background: var(--white);
    border-radius: var(--r-panel);
    box-shadow: var(--shadow-md);
    padding: 10px 10px 10px 16px;
  }
  .create-hint {
    flex: 1;
    min-width: 0;
    font-size: var(--fs-xs);
    line-height: var(--p-zeile-klein);
    color: var(--grey-600);
  }
  .create-bar > :global(.btn) {
    flex-shrink: 0;
  }
  .found {
    display: flex;
    align-items: flex-start;
    gap: 8px;
    max-width: min(36rem, 100%);
    background: var(--white);
    border-radius: var(--r-panel);
    box-shadow: var(--shadow-md);
    padding: 0.55rem 0.6rem 0.55rem 0.8rem;
    font-size: var(--fs-sm);
    color: var(--grey-700);
    line-height: var(--p-zeile-klein);
  }
  .found > :global(svg) {
    flex-shrink: 0;
    margin-top: 2px;
    color: var(--grey-500);
  }
  .found .icon {
    display: inline-flex;
    padding: 2px;
    border-radius: var(--p-radius-flaeche);
    color: var(--grey-500);
    margin-left: auto;
  }
  @media (hover: hover) and (pointer: fine) {
  .found .icon:hover {
    background: var(--grey-100);
  }
}
  @keyframes overlay-in {
    from {
      opacity: 0;
    }
  }
  @media (max-width: 1180px) {
    .map-controls {
      bottom: 9rem;
    }
  }
  @media (max-width: 576px) {
    .location-search {
      top: 0.75rem;
    }
    .map-controls {
      bottom: 9rem;
    }
    .create-hint {
      display: none;
    }
  }
</style>
