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
  import { projectApi, miscApi } from '../lib/api/endpoints';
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
    briefEl.style.height = `${Math.min(180, briefEl.scrollHeight)}px`;
  }
  function useExample(ex: string) {
    brief = t(ex);
    queueMicrotask(() => {
      autosize();
      briefEl?.focus();
    });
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

<div class="page">
  <AppTopbar title={t('Create new project')} />
  <div class="map-wrap">
    <div class="map" bind:this={container}></div>

    {#if !MAPBOX_TOKEN}
      <div class="no-token">Map unavailable: set <code>VITE_MAPBOX_TOKEN</code> in <code>.env.local</code>.</div>
    {/if}

    <div class="location-search">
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

    {#if viewport.w > 0}
      <div class="context-box" class:far={tooFar} style:width="{boxPx}px" style:height="{boxPx}px">
        <div class="dimension-label">{t('Select your context area:')}<br />{sizeM} m x {sizeM} m</div>
        <span class="center-dot"></span>
      </div>
    {/if}

    {#if tooFar && !mapLoading}
      <div class="zoom-message" role="status">{t('Zoom in to create project')}</div>
    {/if}

    <div class="map-controls">
      <IconButton shape="square" variant="secondary" icon="plus" label={t('Zoom in')} onclick={() => map?.zoomIn()} />
      <IconButton shape="square" variant="secondary" icon="minus" label={t('Zoom out')} onclick={() => map?.zoomOut()} />
      <button class="sat" class:active={satellite} aria-pressed={satellite} aria-label={t('Satellite view')} onclick={toggleSatellite} style:background-image={satThumb ? `linear-gradient(${palA('graphite100', 0.38)}, ${palA('graphite100', 0.38)}), url("${satThumb}")` : undefined}>
        <Icon name={satellite ? 'globe' : 'satellite'} size={18} />
        <span>{satellite ? t('Map') : t('Satellite')}</span>
      </button>
    </div>

    <div class="bottom-stack">
    {#if parcels && !mapLoading && !tooFar}
      <div class="site-bar" role="status" aria-live="polite">
        {#if parcels.selectedIds.length}
          <span class="chip"><span class="swatch"></span><b>{parcels.selectedIds.length === 1 ? t('{n} parcel', { n: 1 }) : t('{n} parcels', { n: parcels.selectedIds.length })}</b> <span class="muted">{fmtM2(parcels.selectedArea)} m²</span></span>
          <button class="icon" aria-label={t('Clear site')} onclick={() => parcels?.clear()}><Icon name="x" size={14} /></button>
          <span class="row" class:warn={parcels.restarted || siteTooLarge}>
            {parcels.restarted
              ? t('That parcel does not adjoin – started a new selection.')
              : siteTooLarge
                ? t('The site is larger than the maximum context area (1200 m).')
                : t('The first scenario starts with a generative zone on this site. Add adjoining parcels to extend it.')}
          </span>
        {:else if parcels.status === 'zoom'}
          <span class="row">{t('Zoom in to pick your site from cadastral parcels (optional).')}</span>
        {:else if parcels.status === 'loading'}
          <span class="row">{t('Loading parcels…')}</span>
        {:else if parcels.status === 'unsupported'}
          <span class="row">{t("Parcels aren't available for this location (open cadastre data covers Germany except Bavaria).")}</span>
        {:else if parcels.status === 'error'}
          <span class="row">{t("Couldn't load parcels.")}</span>
        {:else}
          <span class="row">{t('Click a parcel to pick your site (optional).')}</span>
        {/if}
        {#if parcels.status === 'ready' || parcels.selectedIds.length}
          <span class="row hover" class:empty={!parcels.hover}>
            {parcels.hover
              ? [parcels.hover.label, `${fmtM2(parcels.hover.area)} m²`, parcels.hover.landUse, parcels.hover.location].filter(Boolean).join(' · ')
              : t('Hover a parcel for details')}
          </span>
          {#if parcels.attribution}<span class="row attribution">{t('Parcels {attribution}', { attribution: parcels.attribution })}</span>{/if}
        {/if}
      </div>
    {/if}

    <!-- Projektbeschreibung wie ein Chat-Eingabefeld (Dok. 88): optional; mit Text plant der Assistent im Projekt weiter -->
    <form
      class="intake"
      aria-label={t('Describe your project')}
      onsubmit={(e) => {
        e.preventDefault();
        if (!(tooFar || mapLoading || !MAPBOX_TOKEN || creating)) void create();
      }}
    >
      <textarea
        bind:this={briefEl}
        bind:value={brief}
        rows="1"
        maxlength="2000"
        aria-label={t('Describe what you plan on this site (optional)')}
        placeholder={t('Describe what you plan on this site (optional)')}
        oninput={autosize}
        onkeydown={(e) => {
          if (e.key === 'Enter' && !e.shiftKey) {
            e.preventDefault();
            if (!(tooFar || mapLoading || !MAPBOX_TOKEN || creating)) void create();
          }
        }}
      ></textarea>
      <div class="intake-bar">
        {#if !brief.trim()}
          <div class="examples" aria-label={t('Examples')}>
            {#each EXAMPLES as ex (ex)}
              <button type="button" class="ex" onclick={() => useExample(ex)}>{t(ex)}</button>
            {/each}
          </div>
        {:else}
          <span class="intake-hint">{t('The assistant asks what is still open, then designs variants – the manual generator stays available.')}</span>
        {/if}
        <Button type="submit" variant="primary" icon={brief.trim() ? 'send' : 'arrow-right'} disabled={tooFar || mapLoading || !MAPBOX_TOKEN} loading={creating}>
          {brief.trim() ? t('Create and plan') : t('Create project')}
        </Button>
      </div>
    </form>
    </div>

    {#if mapLoading && MAPBOX_TOKEN}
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
    gap: 6px;
    flex: 1;
    min-width: 0;
    overflow-x: auto;
    scrollbar-width: none;
    mask-image: linear-gradient(to right, #000 88%, transparent);
  }
  .ex {
    flex-shrink: 0;
    font-size: var(--fs-xs);
    color: var(--grey-600);
    background: var(--grey-100);
    border-radius: 999px;
    padding: 5px 10px;
    white-space: nowrap;
    transition: background-color 140ms ease, color 140ms ease;
  }
  .ex:hover,
  .ex:focus-visible {
    background: var(--grey-150, var(--grey-100));
    color: var(--grey-700);
  }
  .intake-hint {
    flex: 1;
    font-size: var(--fs-xs);
    color: var(--grey-500);
    align-self: center;
  }
  .intake :global(.btn:disabled) {
    background: var(--white);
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
    color: var(--grey-600);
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
    .examples {
      display: none;
    }
    .intake textarea {
      font-size: 15px;
      min-height: 2.9em;
    }
  }
</style>
