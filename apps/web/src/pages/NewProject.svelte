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
  import { intakeFiles, isPlanFile, PLAN_ACCEPT } from '../lib/workspace/intake';
  import { ApiError, Status } from '../lib/api/http';
  import { navigate } from '../lib/router';
  import { notify, openUpgrade } from '../lib/stores/ui';
  import { qk } from '../lib/query';
  import { ParcelMapLayer } from '../lib/workspace/parcelMap.svelte';
  import { intlLocale, t, tServer } from '../lib/i18n/index.svelte';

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

  // Projektbeschreibung (Dok. 88): optional, wie ein Chat-Eingabefeld; der Assistent übernimmt sie im Projekt als erste Nachricht
  let brief = $state('');
  let briefEl: HTMLTextAreaElement | undefined = $state();
  const EXAMPLES = [
    'Residential block with a green courtyard, 5 to 7 storeys, underground garage',
    'Three point houses with 8 storeys each and a shared garden',
    'Terraced houses with gardens, 2 storeys plus attic',
    'Mixed use: shops on the ground floor, flats above, a high point on the corner'
  ];
  function autosize() {
    if (!briefEl) return;
    briefEl.style.height = 'auto';
    briefEl.style.height = `${Math.min(phase === 'map' ? 96 : 180, briefEl.scrollHeight)}px`;
  }
  function useExample(ex: string) {
    brief = t(ex);
    queueMicrotask(() => {
      autosize();
      briefEl?.focus();
    });
  }

  // Einstieg (Dok. 88 §14): erst das Vorhaben beschreiben (mittig, wie ein Chat), dann die Karte; „Auf der Karte wählen“ überspringt
  let phase = $state<'describe' | 'map'>('describe');
  let locating = $state(false);
  /** Stufe der Ortssuche, als Statuszeile unter dem Eingabefeld */
  let locateStage = $state('');
  /** Ort aus der Beschreibung: gefundener Ort und ob ein Flurstück vorgeschlagen ist */
  let located = $state<{ place: string; parcel: boolean; asked: string | null } | null>(null);
  let locateNote = $state<string | null>(null);
  /** angehängte Planunterlagen (B-Plan): werden im Projekt hochgeladen und gelesen */
  let attached = $state<File[]>([]);
  let attachInput: HTMLInputElement | undefined = $state();
  const MAX_ATTACH = 4;

  function pickPlans(e: Event) {
    const input = e.currentTarget as HTMLInputElement;
    const list = [...(input.files ?? [])];
    input.value = '';
    const ok = list.filter(isPlanFile);
    if (ok.length < list.length) notify.warning(t('Only PDF, PNG or JPEG files can be read.'));
    attached = [...attached, ...ok].slice(0, MAX_ATTACH);
  }

  // neues Eingabefeld (Karte): Höhe an den mitgenommenen Text anpassen
  $effect(() => {
    if (phase === 'map' && briefEl) queueMicrotask(autosize);
  });

  function toMap() {
    phase = 'map';
    locateNote = null;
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

  /** Ort aus der Beschreibung lesen (Server), suchen, hinfahren und das Flurstück vorschlagen – der Nutzer bestätigt auf der Karte */
  async function startFromDescription() {
    const text = brief.trim();
    if (!text) return toMap();
    if (locating) return;
    locating = true;
    locateNote = null;
    located = null;
    try {
      locateStage = t('Reading the location from your description…');
      for (let i = 0; i < 100 && mapLoading; i++) await new Promise((r) => setTimeout(r, 100));
      const loc = await chatApi.locate(text).catch(() => null);
      const query = loc?.query ?? loc?.district ?? null;
      if (!query) {
        locateNote = t('Your description names no place. Search the address above or click your parcel on the map.');
        return;
      }
      locateStage = t('Searching for “{place}”…', { place: query });
      const c = map?.getCenter();
      const hit = (await geocode(query, c ? [c.lng, c.lat] : undefined).catch(() => []))[0];
      if (!hit) {
        q = query;
        locateNote = t('“{place}” was not found. Search the address above or move the map.', { place: query });
        return;
      }
      q = hit.title;
      // Adresse oder Ort mit Punkt: nah heran, das Flurstück am Punkt vorschlagen; Stadt oder Viertel: nur hinfahren
      const precise = /^(address|poi)\./.test(String(hit.id));
      locateStage = t('Marking the parcel…');
      await flyAndWait(hit.center, precise ? 17.3 : 15.6);
      const ready = parcels ? await parcels.whenReady() : false;
      const id = ready && parcels ? parcels.findParcel(precise ? hit.center : null, loc?.parcel) : null;
      if (id) parcels!.setSelection([id]);
      located = { place: [hit.title, hit.subtitle].filter(Boolean).join(', '), parcel: !!id, asked: loc?.parcel ?? null };
    } finally {
      locating = false;
      locateStage = '';
      phase = 'map';
    }
  }

  function submitIntake(big: boolean) {
    if (big) void startFromDescription();
    else if (!(tooFar || mapLoading || !MAPBOX_TOKEN || creating)) void create();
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
    // Einstieg: gleich lostippen können
    if (phase === 'describe') requestAnimationFrame(() => briefEl?.focus({ preventScroll: true }));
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

  function choose(r: GeocodeResult) {
    q = r.title;
    showResults = false;
    results = [];
    if (!map) return;
    // Zielzoom so wählen, dass der Kontextbereich ≈ 750 m groß ist
    const targetMpp = 750 / Math.max(200, desiredPx);
    const z = Math.log2((Math.cos((r.center[1] * Math.PI) / 180) * 2 * Math.PI * 6378137) / (512 * targetMpp));
    map.flyTo({ center: r.center, zoom: Math.min(18, Math.max(14, z)), speed: 1.6 });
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
      const prompt = brief.trim();
      if (pid) intakeFiles.set(pid, attached);
      if (pid && prompt) {
        try {
          sessionStorage.setItem(`plotra.intake.${pid}`, JSON.stringify({ prompt, at: Date.now() }));
        } catch {
          /* kein Speicher: ohne Übergabe weiter */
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

{#snippet intakeForm(big: boolean)}
  <!-- Projektbeschreibung wie ein Chat-Eingabefeld (Dok. 88): groß im Einstieg, unten auf der Karte; mit Text plant der Assistent -->
  <form
    class="intake"
    class:big
    class:busy={big && locating}
    aria-label={t('Describe your project')}
    onsubmit={(e) => {
      e.preventDefault();
      submitIntake(big);
    }}
  >
    {#if attached.length}
      <ul class="attached" aria-label={t('Attached plans')}>
        {#each attached as f, i (`${f.name}-${i}`)}
          <li class="file-chip">
            <Icon name="file" size={13} /><span class="fname">{f.name}</span>
            <button type="button" aria-label={t('Remove {name}', { name: f.name })} onclick={() => (attached = attached.filter((_, j) => j !== i))}><Icon name="x" size={12} /></button>
          </li>
        {/each}
      </ul>
    {/if}
    <textarea
      bind:this={briefEl}
      bind:value={brief}
      rows={big ? 3 : 1}
      maxlength="2000"
      aria-label={big ? t('Describe your project and its location') : t('Describe what you plan on this site (optional)')}
      placeholder={big ? t('e.g. Residential courtyard with about 60 flats, 5 storeys, Wilsdruffer Straße 10, Dresden') : t('Describe what you plan on this site (optional)')}
      oninput={autosize}
      onkeydown={(e) => {
        if (e.key === 'Enter' && !e.shiftKey) {
          e.preventDefault();
          submitIntake(big);
        }
      }}
    ></textarea>
    <div class="intake-bar">
      <IconButton
        type="button"
        icon="paperclip"
        size="small"
        label={t('Attach zoning plan')}
        description={t('PDF, PNG or JPEG – the assistant reads the provisions, you confirm them')}
        disabled={attached.length >= MAX_ATTACH}
        onclick={() => attachInput?.click()}
      />
      <span class="intake-hint">
        {#if big}{locating ? locateStage : t('Name the address or the parcel – the map then shows the site for you to confirm.')}
        {:else}{brief.trim() ? t('The assistant asks what is still open, then designs variants.') : t('Optional – without a description you start with the generator.')}{/if}
      </span>
      {#if big}
        <Button type="submit" variant="primary" icon="search" loading={locating} disabled={!brief.trim()}>{t('Find site')}</Button>
      {:else}
        <Button type="submit" variant="primary" icon={brief.trim() ? 'send' : 'arrow-right'} disabled={tooFar || mapLoading || !MAPBOX_TOKEN} loading={creating}>
          {brief.trim() ? t('Create and plan') : t('Create project')}
        </Button>
      {/if}
    </div>
  </form>
{/snippet}

<div class="page">
  <AppTopbar title={t('Create new project')} />
  <div class="map-wrap">
    <div class="map" bind:this={container}></div>

    {#if !MAPBOX_TOKEN}
      <div class="no-token">Map unavailable: set <code>VITE_MAPBOX_TOKEN</code> in <code>.env.local</code>.</div>
    {/if}

    <div class="location-search" class:hidden={phase === 'describe'}>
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

    <div class="map-controls" class:hidden={phase === 'describe'}>
      <IconButton shape="square" variant="secondary" icon="plus" label={t('Zoom in')} onclick={() => map?.zoomIn()} />
      <IconButton shape="square" variant="secondary" icon="minus" label={t('Zoom out')} onclick={() => map?.zoomOut()} />
      <button class="sat" class:active={satellite} aria-pressed={satellite} aria-label={t('Satellite view')} onclick={toggleSatellite} style:background-image={satThumb ? `linear-gradient(${palA('graphite100', 0.38)}, ${palA('graphite100', 0.38)}), url("${satThumb}")` : undefined}>
        <Icon name={satellite ? 'globe' : 'satellite'} size={18} />
        <span>{satellite ? t('Map') : t('Satellite')}</span>
      </button>
    </div>

    <div class="bottom-stack" class:hidden={phase === 'describe'}>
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
                    ? t('Suggested from your description – click other parcels to change or extend the site.')
                    : t('The first scenario starts with a generative zone on this site. Add adjoining parcels to extend it.')}
          </span>
        {:else if parcels.status === 'zoom'}
          <span class="row">{t('Zoom in to pick your site from cadastral parcels (optional).')}</span>
        {:else if parcels.status === 'loading'}
          <span class="row">{t('Loading parcels…')}</span>
        {:else if parcels.status === 'unsupported'}
          <span class="row">{t("Parcels aren't available here yet (currently Saxony).")}</span>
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
            {located.parcel
              ? t('Found from your description: {place}. The marked parcel is a suggestion – click other parcels to change it.', { place: located.place })
              : located.asked
                ? t('Found {place}, but not parcel {parcel}. Click your parcel on the map.', { place: located.place, parcel: located.asked })
                : t('Found from your description: {place}. Click your parcel on the map.', { place: located.place })}
          {:else}{locateNote}{/if}
        </span>
        <button class="icon" aria-label={t('Close')} onclick={() => ((located = null), (locateNote = null))}><Icon name="x" size={13} /></button>
      </div>
    {/if}
    {#if phase === 'map'}{@render intakeForm(false)}{/if}
    </div>

    <input class="file-input" type="file" accept={PLAN_ACCEPT} multiple bind:this={attachInput} onchange={pickPlans} tabindex="-1" aria-hidden="true" />

    {#if phase === 'describe'}
      <!-- Einstieg wie ein Chat (Dok. 88 §14): Vorhaben mit Ort beschreiben; die Karte bleibt sichtbar und einen Klick entfernt -->
      <section class="describe" aria-labelledby="describe-title">
        <div class="describe-inner">
          <h1 id="describe-title">{t('What do you want to build?')}</h1>
          <p class="lead">{t('Describe the project and where it should be. The assistant finds the site, asks what is still open and designs variants – the manual tools stay available.')}</p>
          {@render intakeForm(true)}
          <span class="visually-hidden" role="status">{locating ? locateStage : ''}</span>
          <div class="examples" aria-label={t('Examples')}>
            {#each EXAMPLES as ex (ex)}
              <button type="button" class="ex" disabled={locating} onclick={() => useExample(ex)}>{t(ex)}</button>
            {/each}
          </div>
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
  .result:hover,
  .result.active {
    background: var(--grey-100);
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
    transition: border-color 0.2s;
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
    line-height: 1.3;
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
    font-weight: 500;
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
  .intake {
    width: 100%;
    background: var(--white);
    border: 1px solid var(--linie, var(--grey-200));
    border-radius: 18px;
    box-shadow: var(--shadow-md);
    padding: 10px 10px 10px 14px;
    display: flex;
    flex-direction: column;
    gap: 8px;
    transition: box-shadow 160ms ease, border-color 160ms ease;
  }
  .intake:focus-within {
    border-color: var(--tinte, var(--grey-700));
    box-shadow: var(--shadow-md), 0 0 0 3px color-mix(in srgb, var(--fokus, #5b7) 25%, transparent);
  }
  .intake textarea {
    border: 0;
    resize: none;
    background: transparent;
    font-size: var(--fs-md, 15px);
    line-height: 1.45;
    color: var(--tinte, var(--grey-700));
    min-height: 1.5em;
    max-height: 180px;
    padding: 4px 0;
    width: 100%;
  }
  .intake textarea:focus {
    outline: none;
  }
  .intake textarea::placeholder {
    color: var(--grey-400);
  }
  .intake-bar {
    display: flex;
    align-items: flex-end;
    gap: 10px;
  }
  .examples {
    display: flex;
    flex-wrap: wrap;
    justify-content: center;
    gap: 6px;
    max-width: 40rem;
  }
  .ex {
    font-size: var(--fs-xs);
    line-height: 1.3;
    color: var(--grey-600);
    background: color-mix(in srgb, var(--white) 70%, transparent);
    border: 1px solid var(--linie, var(--grey-200));
    border-radius: 999px;
    padding: 6px 12px;
    text-align: left;
    transition: background-color 140ms ease, color 140ms ease, border-color 140ms ease;
  }
  .ex:hover:not(:disabled),
  .ex:focus-visible {
    background: var(--white);
    border-color: var(--grey-300, var(--grey-200));
    color: var(--grey-700);
  }
  .ex:disabled {
    opacity: 0.5;
  }
  .intake-hint {
    flex: 1;
    min-width: 0;
    font-size: var(--fs-xs);
    line-height: 1.35;
    color: var(--grey-500);
    align-self: center;
    text-wrap: pretty;
  }
  .intake :global(.btn:disabled:not([aria-busy])) {
    opacity: 0.35;
  }
  .intake-bar > :global(.btn) {
    margin-left: auto;
    flex-shrink: 0;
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
  .site-bar .icon:hover {
    background: var(--grey-100);
  }
  .site-bar .row {
    flex-basis: 100%;
    text-align: center;
    font-size: var(--fs-xs);
    line-height: 1.4;
    color: var(--grey-600);
  }
  .site-bar .place {
    display: inline-flex;
    align-items: center;
    gap: 5px;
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
    font-weight: 600;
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
    background: var(--grey-100);
    color: var(--grey-500);
    z-index: 6;
  }
  .waiting {
    position: absolute;
    inset: 0;
    background: color-mix(in srgb, var(--white) 92%, transparent);
    z-index: 10;
    display: flex;
    align-items: center;
    justify-content: center;
    animation: overlay-in 0.4s ease-out;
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
    background: var(--green-100);
    border-radius: var(--r-balken);
    overflow: hidden;
  }
  .progress span {
    display: block;
    height: 100%;
    width: 40%;
    background: var(--green-500);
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
  /* Einstieg (Dok. 88 §14): Beschreibung mittig über der abgedunkelten Karte */
  .describe {
    position: absolute;
    inset: 0;
    z-index: 8;
    display: flex;
    align-items: center;
    justify-content: center;
    padding: 1rem;
    background: color-mix(in srgb, var(--white) 72%, transparent);
    backdrop-filter: blur(6px);
    -webkit-backdrop-filter: blur(6px);
  }
  .describe-inner {
    width: min(44rem, 100%);
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 14px;
    margin-top: -6vh;
  }
  .describe h1 {
    font-size: clamp(1.5rem, 3.2vw, 2.1rem);
    font-weight: 600;
    letter-spacing: -0.01em;
    color: var(--tinte, var(--grey-700));
    text-align: center;
    text-wrap: balance;
  }
  .describe .lead {
    max-width: 36rem;
    text-align: center;
    color: var(--grey-600);
    font-size: var(--fs-sm);
    line-height: 1.5;
    text-wrap: pretty;
  }
  .intake.big {
    padding: 14px 12px 12px 16px;
    margin-top: 6px;
  }
  .intake.big textarea {
    min-height: 4.4em;
    font-size: var(--fs-md, 15px);
  }
  .skip {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    font-size: var(--fs-sm);
    color: var(--grey-600);
    padding: 6px 10px;
    border-radius: 999px;
    transition: background-color 140ms ease, color 140ms ease;
  }
  .skip:hover:not(:disabled),
  .skip:focus-visible {
    background: var(--grey-100);
    color: var(--grey-700);
  }
  .skip:disabled {
    opacity: 0.5;
  }
  .file-input {
    display: none;
  }
  .attached {
    list-style: none;
    display: flex;
    flex-wrap: wrap;
    gap: 6px;
  }
  .file-chip {
    display: inline-flex;
    align-items: center;
    gap: 5px;
    max-width: 16rem;
    font-size: var(--fs-xs);
    color: var(--grey-700);
    background: var(--grey-100);
    border-radius: 8px;
    padding: 4px 4px 4px 8px;
  }
  .file-chip .fname {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    min-width: 0;
  }
  .file-chip button {
    display: inline-flex;
    padding: 3px;
    border-radius: 6px;
    color: var(--grey-500);
  }
  .file-chip button:hover {
    background: var(--white);
    color: var(--grey-700);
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
    line-height: 1.4;
  }
  .found > :global(svg) {
    flex-shrink: 0;
    margin-top: 2px;
    color: var(--grey-500);
  }
  .found .icon {
    display: inline-flex;
    padding: 3px;
    border-radius: 6px;
    color: var(--grey-500);
    margin-left: auto;
  }
  .found .icon:hover {
    background: var(--grey-100);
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
    /* Handy: der lange Hinweis passt nicht neben den Knopf; die Suchstufen bleiben sichtbar */
    .intake.big:not(.busy) .intake-hint {
      visibility: hidden;
    }
    .intake textarea {
      font-size: 15px;
      min-height: 2.9em;
    }
  }
</style>
