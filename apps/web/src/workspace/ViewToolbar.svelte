<script lang="ts">
  import FixWithAgent from './agent/FixWithAgent.svelte';
  import { UNIT_SUN_COLORS } from '../lib/workspace/unitSun';
  import { PAL } from '../lib/palette.gen';
  import { unitTypeEntries } from '../lib/workspace/legends';
  import { PHOTOREAL_SOURCE } from '../lib/config';
  // Unten rechts: „3D“ · „Colour buildings by“ · „View options“ · Kompass „Turn north up“.
  import IconButton from '../components/ui/IconButton.svelte';
  import Toggle from '../components/ui/Toggle.svelte';
  import Slider from '../components/ui/Slider.svelte';
  import { DISPLAY_SWATCHES } from '../lib/scene/displayStyles';
  import { EXPLODE_MAX, EXPLODE_MIN } from '../lib/scene/explode';
  import type { ModelStyle } from '../lib/mapPalette';
  import { getWorkspace } from '../lib/workspace/context';
  import { plan } from '../lib/workspace/planState.svelte';
  import { environmentData } from '../lib/workspace/environmentData.svelte';
  import SegmentedControl from '../components/ui/SegmentedControl.svelte';
  import { tooltip } from '../lib/actions/tooltip';
  import { Popover } from 'bits-ui';
  import Schwebe from '../components/ui/Schwebe.svelte';
  import Select from '../components/ui/Select.svelte';
  import Glyph from '../components/ui/Glyph.svelte';
  import Icon from '../components/ui/Icon.svelte';
  import { festsetzungen } from '../lib/workspace/festsetzungen.svelte';
  import { unitTypeColor } from '../lib/scene/SceneView';
  import { t } from '../lib/i18n/index.svelte';

  import { ELEVATION_RAMP_CSS, SLOPE_CLASSES, siteTerrain, type TerrainMode } from '../lib/scene/terrain';
  import { isAnalysisMode, type BlueGreenItem } from '../lib/scene/terrainAnalysis';
  import { terrainAnalysisLegend } from '../lib/workspace/legends';
  import Legend from '../components/ui/Legend.svelte';
  import { footprintPolygon, localToLonLat, transformPoints } from '../lib/util/geo';
  import { formatNumber } from '../lib/util/math';
  import OutdoorPanel from './panels/OutdoorPanel.svelte';
  import { outdoorPlots } from '../lib/workspace/outdoor';
  import Button from '../components/ui/Button.svelte';
  import { projectApi } from '../lib/api/endpoints';
  import { notify } from '../lib/stores/ui';
  import type { Basemap } from '../lib/workspace/store.svelte';

  interface Props {
    /** fehlt in Freigabe/Einbettung: dort gibt es keine Tastenkürzel-Übersicht, also auch keinen Knopf */
    onShortcuts?: () => void;
  }
  let { onShortcuts }: Props = $props();
  const ws = getWorkspace();
  /** Schritt Grundrisse: derselbe Knopf schaltet zwischen Grundriss (2D) und 3D-Modell um (Nutzer 27.11.2026) */
  const planStep = $derived(ws.step === 'plans');
  // Dok. 74 Stufe 2: drei Menüs (Darstellung, Ebenen, Karte); das Kamera-Menü entfällt – Fußgänger ist ein eigener Knopf,
  // die Augenhöhe steht in der Fußgänger-Leiste der Szene, die 2-Fluchtpunkt-Perspektive in der Darstellung,
  // Startansicht per Doppelklick auf den Kompass (oder H). Blickwinkel-Regler und Steuerungstasten-Hilfe entfallen.
  type Menu = 'display' | 'checks' | 'outdoor' | 'view';
  let menu = $state<Menu | null>(null);

  // map display: base map + terrain analysis
  const basemaps = $derived<{ value: Basemap; label: string; description: string; swatch: string[] }[]>([
    { value: 'standard', label: t('Standard'), description: t('Calm site plan'), swatch: [PAL.fog10, PAL.white, PAL.fog50] },
    { value: 'satellite', label: t('Satellite'), description: t('Aerial imagery'), swatch: [PAL.graphite75, PAL.graphite50, PAL.graphite50] },
    // amtliches Luftbild (DOP der Länder, PDOK, swisstopo, basemap.at, IGN): nur, wo ein Dienst das Projektgebiet abdeckt
    ...(ws.orthoServices.length || ws.basemap === 'ortho'
      ? [
          {
            value: 'ortho' as const,
            label: t('Official aerial photo (DOP)'),
            description: ws.orthoServices[0]?.label ?? t('Not available here – showing satellite imagery'),
            swatch: [PAL.graphite75, PAL.graphite50, PAL.fog50]
          }
        ]
      : []),
    { value: 'streets', label: t('Street map'), description: t('Streets and names'), swatch: [PAL.fog10, PAL.fog50, PAL.fog50] }
  ]);
  // Bäume aus dem Luftbild (Empfindlichkeit 0–100 %, Standard 50 %): erkennt Kronen neu und ergänzt die Kontextbäume
  let treeSensitivity = $state(50);
  let detecting = $state(false);
  async function detectTreesFromImagery() {
    if (detecting || !ws.projectId) return;
    detecting = true;
    try {
      const r = await projectApi.detectOrthoTrees(ws.projectId, treeSensitivity / 100);
      if (!r?.service) {
        notify.warning(t('No official aerial photo available for this area'));
        return;
      }
      ws.contextTrees.load(r.trees);
      notify.success(t('{n} trees detected from the aerial photo', { n: r.added }));
    } catch (e) {
      notify.error(e instanceof Error ? e.message : String(e));
    } finally {
      detecting = false;
    }
  }
  /** elevation / slope on the plot: site boundaries, else the generative zones */
  const site = $derived.by(() => {
    const d = ws.terrainDem;
    if (!d || menu !== 'display') return null;
    const zones = ws.objects.filter((o) => o.type === 'zone') as any[];
    const sites = zones.filter((z) => z.properties?.type === 'site-boundary');
    const plot = (sites.length ? sites : zones.filter((z) => z.properties?.type === 'generative-zone'))[0];
    if (!plot) return null;
    return siteTerrain(d, transformPoints(footprintPolygon(plot.footprint), plot.transformation), (p) => localToLonLat(p, ws.referencePoint));
  });
  const m1 = (v: number) => formatNumber(v, 1);
  // Gelände als eine Wahl (Dok. 74 §12): Aus · Relief (3D) · Höhen · Neigung; Höhen und Neigung zeigen das Relief mit.
  // Zweite Reihe (Planimetric-Ideen): abgeleitete Analysen Feuchteindex (TWI), Höhe über Tiefenlinie (HAND), Oberflächenwärme
  // und Blau-grünes Gerüst – ebenfalls als Bodenfärbung, Rechnung in lib/scene/terrainAnalysis.ts.
  type TerrainPick = 'relief' | TerrainMode;
  const terrainPick = $derived<TerrainPick>(ws.terrainMode !== 'none' ? ws.terrainMode : ws.terrain3d ? 'relief' : 'none');
  function setTerrainPick(p: TerrainPick) {
    ws.setTerrainMode(p === 'relief' ? 'none' : p);
    ws.setTerrain3d(p !== 'none');
  }
  const analysisMode = $derived(isAnalysisMode(ws.terrainMode) ? ws.terrainMode : null);
  const analysisState = $derived(analysisMode && ws.terrainAnalysis?.mode === analysisMode ? ws.terrainAnalysis : null);
  const pct = (v: number) => formatNumber(Math.round(v * 100), 0);
  const ha = (m2: number) => formatNumber(m2 / 10_000, m2 < 100_000 ? 2 : 1);
  /** Vorschläge des Blau-grünen Gerüsts: am Grundstück zuerst, dann nach Art; höchstens acht Zeilen */
  const BG_ORDER: Record<BlueGreenItem['kind'], number> = { corridor: 0, pocketPark: 1, ecoPark: 2, protect: 3 };
  const bgItems = $derived.by(() => {
    const s = analysisState?.summary;
    if (s?.mode !== 'bluegreen') return [];
    return [...s.items].sort((a, b) => Number(b.nearSite) - Number(a.nearSite) || BG_ORDER[a.kind] - BG_ORDER[b.kind] || b.size - a.size).slice(0, 8);
  });
  const bgLabel = (i: BlueGreenItem) =>
    i.kind === 'corridor'
      ? t('Green corridor · {m} m', { m: formatNumber(Math.round(i.size / 10) * 10, 0) })
      : i.kind === 'pocketPark'
        ? t('Pocket park candidate · {ha} ha', { ha: ha(i.size) })
        : i.kind === 'ecoPark'
          ? t('Eco park / retention · {ha} ha', { ha: ha(i.size) })
          : t('Protect · {ha} ha', { ha: ha(i.size) });

  type Mode = 'none' | 'function' | 'unit' | 'unitSun' | 'heights';
  /** up to three names, else "a, b and n more" */
  const summary = (names: string[]) => (names.length <= 3 ? names.join(', ') : t('{names} and {n} more', { names: names.slice(0, 2).join(', '), n: names.length - 2 }));

  /** unit types present in the scenario, in area-span order, unknown ones sorted after */
  const unitLegend = $derived.by(() => {
    const present = new Set<string>();
    for (const o of ws.objects) {
      if (o.type !== 'building' || o.detailing.type !== 'detailed') continue;
      for (const md of o.detailing.meshDatas ?? []) if (md.properties?.type === 'apartment') present.add(md.properties.unitTypeName ?? 'Generic');
    }
    return unitTypeEntries(present, ws.unitAreaSpans);
  });

  const options = $derived<{ mode: Mode; label: string; description: string; swatch: string[] }[]>([
    { mode: 'none', label: t('Default'), description: t('Neutral massing'), swatch: ['var(--white)', 'var(--grey-150, ' + PAL.fog10 + ')', 'var(--grey-300)'] },
    { mode: 'function', label: t('Building function'), description: summary(ws.buildingFunctions.map((f) => t(f.name))), swatch: ws.buildingFunctions.slice(0, 3).map((f) => f.color) },
    { mode: 'unit', label: t('Apartment sizes'), description: summary(unitLegend.map((u) => t(u.label))), swatch: unitLegend.map((u) => u.color) },
    { mode: 'unitSun', label: t('Sunlight per apartment'), description: t('Sun hours on 21 March (DIN EN 17037)'), swatch: [UNIT_SUN_COLORS.high, UNIT_SUN_COLORS.min, UNIT_SUN_COLORS.fail] },
    { mode: 'heights', label: t('Heights'), description: t('Building height per section, heights above sea level'), swatch: [PAL.height1, PAL.height3, PAL.height5] }
  ]);

  /** Abstandsregel der letzten Prüfung (Landesrecht bzw. Zoneneingabe), nicht fest 0,4 H / 3 m */
  const setbackRule = $derived(`${formatNumber(ws.setbacks?.rules?.factor ?? 0.4, 2)} H · ${t('min.')} ${formatNumber(ws.setbacks?.rules?.minDepth ?? 3, 1)} m`);

  /** Werkzeuge der Leiste: feste Symbole ohne Beschriftung (Nutzer 20.11.2026); der Tooltip der Darstellung nennt die Färbung */
  const displayLabel = $derived(options.find((o) => o.mode === ws.colorBy)?.label ?? '');
  /** Fassade und Ansicht spielen erst ab dem Baukörper eine Rolle (Nutzer 27.11.2026): vorher ausgegraut */
  const early = $derived(ws.step === 'site' || ws.step === 'location');
  const plots = $derived(outdoorPlots(ws.objects));
  type RailId = Menu | 'facade';
  const railTools = $derived<{ id: RailId; icon: string; label: string; hint?: string; on: boolean; disabled?: boolean }[]>([
    { id: 'display', icon: 'palette', label: t('Display'), hint: displayLabel, on: menu === 'display' },
    { id: 'checks', icon: 'setback', label: t('Layers'), hint: t('Setback areas, parcel boundaries, noise and sun on the facades'), on: menu === 'checks' || ws.showSetbacks || ws.showParcels || (ws.showFestsetzungen && festsetzungen.status === 'ready') },
    { id: 'outdoor', icon: 'veg-park', label: t('Outdoor spaces'), hint: t('Planned automatically with paths; adjust here if needed'), on: menu === 'outdoor' },
    { id: 'view', icon: 'walk', label: t('View'), hint: t('Pedestrian view, section cut, two-point perspective, exploded axonometry'), on: menu === 'view' || ws.walkMode !== 'off', disabled: early },
    { id: 'facade', icon: 'facade', label: t('Facade'), hint: t('Style, materials, windows and roof of the buildings'), on: ws.facadeEditorOpen, disabled: early }
  ]);
  /** Fassade ist kein Menü, sondern ein Schalter zum Fassadeneditor */
  function railFacade() {
    menu = null;
    if (ws.facadeEditorOpen) { ws.facadeEditorOpen = false; return; }
    ws.viewMode = '3d';
    if (!ws.showFacade) ws.setShowFacade(true);
    ws.facadeEditorOpen = true;
  }
  /** Modellart wie Farben und Karte als Auswahlzeilen mit Farbprobe */
  const modelStyles = $derived<{ value: ModelStyle; label: string; description: string; swatch: string[] }[]>([
    { value: 'map', label: t('Map'), description: t('Buildings on the map'), swatch: [PAL.fog10, PAL.white, PAL.fog50] },
    { value: 'wood', label: t('Wood'), description: t('Wooden model'), swatch: ['#d9b98c', '#c9a274', PAL.white] },
    { value: 'concept', label: t('Concept'), description: t('Concept model'), swatch: [PAL.white, PAL.fog50, PAL.graphite50] },
    // Nutzer 29.11.2026: Illustrativ und Minimal entfallen, das frühere „Weiß“ geht im Weißmodell (vormals „Präsentation“) auf
    { value: 'presentation', label: t('White model'), description: t('Crisp edges, for competition boards'), swatch: [...DISPLAY_SWATCHES.presentation] }
  ]);
  function choose(mode: Mode) {
    ws.colorBy = mode;
  }
</script>

<!-- Nutzer 27.11.2026: Werkzeuge als Toolboxen in einer festen Leiste am rechten Rand; jede öffnet sich erst per Klick und bleibt dort
     wiederzufinden. Unten rechts nur noch 2D/3D und Kompass. Karten, Analysekarten und eigene Pläne stehen im Schritt „Grundstück“. -->
<!-- Inhalt der vier Werkzeug-Schwebeflächen (Darstellung, Prüfen, Außenanlagen, Ansicht); geöffnet werden sie unten in der Leiste -->
<div class="tool-rail hk-float" role="toolbar" aria-orientation="vertical" aria-label={t('Tools')}>
  {#snippet displayPanel()}
    <div class="pop-inhalt colour-menu" role="menu">
      <h6 class="menu-head">{t('Colours')}</h6>
      {#each options as o (o.mode)}
        <button class="option" class:selected={ws.colorBy === o.mode} role="menuitemradio" aria-checked={ws.colorBy === o.mode} onclick={() => choose(o.mode)}>
          <span class="swatch">{#each o.swatch as c, i (i)}<span style:background-color={c}></span>{/each}</span>
          <span class="text"><span class="opt-label">{o.label}</span><span class="description">{o.description}</span></span>
          {#if ws.colorBy === o.mode}<Icon name="check" size={16} />{/if}
        </button>
      {/each}
      <!-- Legende der Einfärbung steht nur unten links in der Szene (Dok. 74, R6) -->
      {#if ws.colorBy === 'heights'}
        <span class="note">
          {ws.terrain3d
            ? t('Elevation: AWS Terrain Tiles (open data, approx. 10–30 m source grid).')
            : t('Turn on 3D terrain to show heights above sea level (NN).')}
        </span>
      {/if}
      <!-- Baukörper (Nutzer 12.12.2026): Farbe und Wohnungsteilung für alle Gebäude gleich -->
      <h6 class="menu-head">{t('Buildings')}</h6>
      <div class="model-trees">
        <span class="note">{t('Colour')}</span>
        <SegmentedControl value={ws.buildingColor} label={t('Buildings')} options={[{ value: 'white', label: t('White') }, { value: 'wood', label: t('Wood') }]} onchange={(v) => ws.setBuildingColor(v)} />
      </div>
      <div class="lrow model-detail" use:tooltip={{ text: t('Unit division'), description: t('Shows the division into flats as fine lines on the buildings.'), placement: 'left' }}>
        <Toggle checked={ws.showDivision} label={t('Unit division')} onchange={(v) => ws.setShowDivision(v)} />
      </div>
      <!-- Modellart (Stufe 1, 26.11.2026): gleich dargestellt wie Farben und Karte (Nutzer 27.11.2026) -->
      <h6 class="menu-head">{t('Model')}</h6>
      {#each modelStyles as o (o.value)}
        <button class="option" class:selected={ws.modelStyle === o.value} role="menuitemradio" aria-checked={ws.modelStyle === o.value} onclick={() => ws.setModelStyle(o.value)}>
          <span class="swatch">{#each o.swatch as c, i (i)}<span style:background-color={c}></span>{/each}</span>
          <span class="text"><span class="opt-label">{o.label}</span><span class="description">{o.description}</span></span>
          {#if ws.modelStyle === o.value}<Icon name="check" size={16} />{/if}
        </button>
      {/each}
      {#if ws.modelStyle === 'presentation'}
        <div class="model-trees">
          <span class="note">{t('Trees')}</span>
          <SegmentedControl value={ws.modelTrees} label={t('Trees')} options={[{ value: 'natural', label: t('Natural wood') }, { value: 'white', label: t('White') }]} onchange={(v) => ws.setModelTrees(v)} />
        </div>
      {/if}
      {#if ws.modelStyle !== 'map'}
        <div class="lrow model-detail" use:tooltip={{ text: t('Material texture'), description: t('Wood grain, plate texture and model trees (wooden balls, foam crowns). Off: smooth surfaces.'), placement: 'left' }}>
          <Toggle checked={ws.modelDetail} label={t('Material texture')} onchange={(v) => ws.setModelDetail(v)} />
        </div>
      {/if}
      <h6 class="menu-head">{t('Map')}</h6>
      {#each basemaps as o (o.value)}
        <button class="option" class:selected={ws.basemap === o.value} role="menuitemradio" aria-checked={ws.basemap === o.value} onclick={() => ws.setBasemap(o.value)}>
          <span class="swatch">{#each o.swatch as c, i (i)}<span style:background-color={c}></span>{/each}</span>
          <span class="text"><span class="opt-label">{o.label}</span><span class="description">{o.description}</span></span>
          {#if ws.basemap === o.value}<Icon name="check" size={16} />{/if}
        </button>
      {/each}
      {#if ws.basemap === 'ortho'}
        <div class="ortho-info">
          {#if ws.orthoShown}
            <span class="note attribution">{ws.orthoShown.attribution} · {ws.orthoShown.license}</span>
          {/if}
          {#if ws.orthoServices.length && !ws.readOnly && !ws.shareToken}
            <Slider label={t('Tree detection sensitivity')} unit="%" value={treeSensitivity} min={0} max={100} step={5} decimals={0} disabled={detecting} onchange={(v) => (treeSensitivity = v)} />
            <Button size="small" variant="secondary" disabled={detecting} onclick={detectTreesFromImagery}>
              {detecting ? t('Detecting trees…') : t('Detect trees from imagery')}
            </Button>
          {/if}
        </div>
      {/if}
      <!-- Google 3D gehört zur Darstellung, nicht zu den Prüfungen (Nutzer 29.11.2026) -->
      {#if PHOTOREAL_SOURCE}
        <div class="lrow google-row"><Icon name="google" size={18} /><Toggle checked={ws.showGoogle3d} label={t('Google 3D (photorealistic)')} onchange={(v) => (ws.showGoogle3d = v)} /></div>
        {#if ws.showGoogle3d && ws.google3dNote.startsWith('Google 3D')}<span class="note bad google-note">{t(ws.google3dNote)}</span>{/if}
      {/if}
      <h6 class="menu-head terrain-head">{t('Terrain')}</h6>
      <!-- Gelände als Auswahl (02.12.2026) statt acht Bildkacheln: die Darstellung bleibt kurz -->
      <div class="terrain-select">
        <Select
          size="small"
          stretch
          ariaLabel={t('Terrain')}
          value={terrainPick}
          options={[
            { value: 'none', label: t('Off') },
            { value: 'relief', label: t('Relief') },
            { value: 'elevation', label: t('Elevation') },
            { value: 'slope', label: t('Slope') },
            { value: 'twi', label: t('Wetness') },
            { value: 'hand', label: t('Flood') },
            { value: 'heat', label: t('Heat') },
            { value: 'bluegreen', label: t('Blue-green') }
          ]}
          onchange={(v) => setTerrainPick(v as TerrainPick)}
        />
      </div>
      {#if ws.terrain3d}
        <div class="lrow"><Icon name="terrain" size={18} /><Toggle checked={ws.showContours} label={t('Contour lines')} onchange={(v) => ws.setShowContours(v)} /></div>
      {/if}
      {#if analysisMode}
        <div class="terrain-info" data-testid="terrain-analysis">
          {#if !analysisState || analysisState.status === 'loading'}
            <span class="note">{t('Calculating terrain analysis…')}</span>
          {:else if analysisState.status === 'error'}
            <span class="note bad">
              {analysisState.reason === 'disabled'
                ? t('Land cover data is switched off on this server.')
                : analysisState.reason === 'nodata'
                  ? t('No data available for this area.')
                  : t("Couldn't load the data. Please try again later.")}
            </span>
          {:else}
            {@const s = analysisState.summary}
            <Legend legend={terrainAnalysisLegend(analysisMode)} compact />
            {#if s?.mode === 'hand'}
              <span class="an-site">{t('Plot: {high} % high, {medium} % elevated flood exposure', { high: pct(s.shareHigh), medium: pct(s.shareMedium) })}</span>
            {:else if s?.mode === 'twi'}
              <span class="an-site">{t('Plot: {share} % moist or wet', { share: pct(s.shareWet) })}</span>
            {:else if s?.mode === 'heat'}
              <span class="an-site">
                {t('Plot: {hot} % hot or warm, {cool} % cool', { hot: pct(s.shares.hot + s.shares.warm), cool: pct(s.shares.cool + s.shares.cold) })}
                {#if s.ownBuildings}<span class="an-sub">{t('Includes {n} planned building(s).', { n: s.ownBuildings })}</span>{/if}
              </span>
            {:else if s?.mode === 'bluegreen'}
              <p class="an-explain">{t('Green corridors link existing green along wet, low ground; pocket parks are proposed on unbuilt land far from larger green; wet low areas suit eco parks and rain retention. Proposals only – check ownership and planning law.')}</p>
              {#if bgItems.length}
                <ul class="an-list" aria-label={t('Proposals')}>
                  {#each bgItems as i, k (k)}
                    <li><span class="an-kind" data-kind={i.kind}></span><span>{bgLabel(i)}</span>{#if i.nearSite}<span class="an-tag">{t('at the plot')}</span>{/if}</li>
                  {/each}
                </ul>
              {:else}
                <span class="note">{t('No proposals for this area.')}</span>
              {/if}
              {#if !s.hasHydro}<span class="note">{t('Without elevation data: wetness and flood exposure not considered.')}</span>{/if}
              {#if !s.hasOsm}<span class="note">{t('OpenStreetMap was not reachable: protected areas and parks may be missing.')}</span>{/if}
            {/if}
            {#if analysisState.sources?.length}
              <span class="note">{t('Sources')}: {analysisState.sources.map((x) => x.name).join(' · ')}</span>
            {/if}
          {/if}
        </div>
      {:else if ws.terrainMode !== 'none'}
        <div class="terrain-info">
          {#if ws.terrainLoading && !ws.terrainDem}
            <span class="note">{t('Loading elevation data…')}</span>
          {:else if !ws.terrainDem}
            <span class="note">{t('No elevation data available.')}</span>
          {:else}
            {#if ws.terrainMode === 'elevation'}
              <div class="ramp" style:background={ELEVATION_RAMP_CSS}></div>
              <div class="ramp-labels"><span>{m1(ws.terrainDem.min)} m</span><span>{m1(ws.terrainDem.max)} m</span></div>
            {:else}
              <ul class="legend">
                {#each SLOPE_CLASSES as c (c.label)}
                  <li><span class="color-dot" style:background-color={`rgb(${c.color.join(',')})`}></span><span class="legend-label">{c.label}</span></li>
                {/each}
              </ul>
            {/if}
            {#if site}
              <div class="site" role="group" aria-label="{t('Plot')}: {t('{min}–{max} m above sea level (Δ {d} m)', { min: m1(site.min), max: m1(site.max), d: m1(site.max - site.min) })}, {t('slope Ø {mean} %, max. {max} %', { mean: m1(site.meanSlope), max: m1(site.maxSlope) })}">
                <span class="site-glyph"><Glyph kind="slope" value={site.meanSlope} size={36} /></span>
                <span class="site-fig" use:tooltip={{ text: t('Slope') }}>
                  <b class="hk-num">Ø {m1(site.meanSlope)} <span class="hk-unit">%</span></b>
                  <span class="hk-num">max. {m1(site.maxSlope)} %</span>
                </span>
                <span class="site-fig" use:tooltip={{ text: t('Heights above sea level') }}>
                  <b class="hk-num">Δ {m1(site.max - site.min)} <span class="hk-unit">m</span></b>
                  <span class="hk-num">{m1(site.min)}–{m1(site.max)} m</span>
                </span>
              </div>
            {/if}
            <span class="note">{ws.terrain3d ? t('Elevation: AWS Terrain Tiles (open data, approx. 10–30 m source grid).') : t('Elevation: AWS Terrain Tiles (open data, approx. 10–30 m source grid). Shown flat, without 3D relief.')}</span>
          {/if}
        </div>
      {/if}
    </div>
  {/snippet}
  {#snippet checksPanel()}
    <!-- „Ebenen“ (02.12.2026, vorher „Prüfungen“): oben die echten Prüfungen mit Anzahl der Verstöße, darunter die Ebenen.
         Die Fassade steht hier nicht mehr: Anzeige über den Schalter unten rechts, Gestalten über das Symbol in der Leiste. -->
    <div class="pop-inhalt ebenen">
      <section class="ebenen-gruppe" aria-labelledby="ebenen-pruefungen">
        <h6 id="ebenen-pruefungen">{t('Checks')}</h6>
        <div class="lrow"><Icon name="setback" size={18} /><Toggle checked={ws.showSetbacks} label={ws.showSetbacks && ws.setbacks?.violations ? `${t('Setback areas')} · ${ws.setbacks.violations}` : t('Setback areas')} onchange={(v) => ws.setShowSetbacks(v)} /></div>
        {#if ws.showSetbacks}
          <span class="note" class:bad={!!ws.setbacks?.violations}>
            {#if ws.setbacksLoading && !ws.setbacks}{t('Checking…')}
            {:else if !ws.setbacks}{t('No buildings to check.')}
            {:else if ws.setbacks.violations}{t('{n} wall(s) violate · {area} m² off the plot or overlapping', { n: ws.setbacks.violations, area: Math.round(ws.setbacks.conflictArea) })}
            {:else}{t('All {n} areas kept', { n: ws.setbacks.areas.length })}<span class="rule">{setbackRule}</span>{/if}
            {#if ws.setbacks?.notes}<span class="street-note">{t('Note: {n} area(s) reach past the street middle', { n: ws.setbacks.notes })}</span>{/if}
          </span>
          {#if ws.setbacks?.violations}<FixWithAgent prompt={t('The setback check shows {n} wall(s) that violate the setback areas ({area} m² off the plot or overlapping). Fix them with as few changes as possible and keep as much floor area as possible. If that would cost a lot of floor area, ask me first and show me the options.', { n: ws.setbacks.violations, area: Math.round(ws.setbacks.conflictArea) })} />{/if}
        {/if}
        <div class="facade-colours">
          <span class="note">{t('Facade colours')}</span>
          <SegmentedControl
            value={environmentData.bandMode}
            label={t('Facade colours')}
            stretch
            options={[
              { value: 'off', label: t('Off') },
              { value: 'noise', label: t('Noise') },
              { value: 'sun', label: t('Sun') }
            ]}
            onchange={(v) => environmentData.setBandMode(v)}
          />
        </div>
      </section>
      <section class="ebenen-gruppe" aria-labelledby="ebenen-ebenen">
        <h6 id="ebenen-ebenen">{t('Layers')}</h6>
        <div class="lrow"><Icon name="context" size={18} /><Toggle checked={ws.showContext} label={t('Context buildings')} onchange={(v) => (ws.showContext = v)} /></div>
        {#if ws.showContext && ws.contextBuildings.attribution.length}<span class="note">{ws.contextBuildings.attribution.join(' · ')}</span>{/if}
        <div class="lrow"><Icon name="parcel" size={18} /><Toggle checked={ws.showParcels} label={t('Parcel boundaries')} onchange={(v) => ws.setShowParcels(v)} /></div>
        {#if ws.showParcels && ws.parcels.status === 'loading'}<span class="note">{t('Loading parcels…')}</span>
        {:else if ws.showParcels && ws.parcels.status === 'unsupported'}<span class="note">{t('Not available here (only in Germany).')}</span>
        {:else if ws.showParcels && ws.parcels.status === 'error'}<span class="note">{t("Couldn't load parcels.")}</span>
        {:else if ws.showParcels && ws.parcels.attribution}<span class="note">{ws.parcels.attribution}</span>{/if}
        <div class="lrow"><Icon name="building-line" size={18} /><Toggle checked={ws.showFestsetzungen} label={t('Building lines and limits (development plan)')} onchange={(v) => ws.setShowFestsetzungen(v)} /></div>
        {#if ws.showFestsetzungen && festsetzungen.status === 'loading'}<span class="note">{t('Loading development plan…')}</span>
        {:else if ws.showFestsetzungen && festsetzungen.status === 'none'}<span class="note">{t('No digital development plan (XPlanung) here.')}</span>
        {:else if ws.showFestsetzungen && festsetzungen.status === 'error'}<span class="note">{t("Couldn't load the development plan.")}</span>
        {:else if ws.showFestsetzungen && festsetzungen.status === 'ready' && festsetzungen.source}<span class="note">{festsetzungen.source}{festsetzungen.plans.length ? ` · ${festsetzungen.plans.slice(0, 2).join(', ')}` : ''}</span>{/if}
        <div class="lrow"><Icon name="basement" size={18} /><Toggle checked={ws.undergroundView} label={t('Underground (garages)')} onchange={(v) => (ws.undergroundView = v)} /></div>
      </section>
    </div>
  {/snippet}
  {#snippet outdoorPanel()}
    <div class="pop-inhalt">
      {#if plots.length}
        {#each plots as z (z.id)}<OutdoorPanel zone={z} />{/each}
      {:else}
        <h6>{t('Outdoor spaces')}</h6>
        <span class="note">{t('Draw a site boundary or a generative zone first.')}</span>
      {/if}
    </div>
  {/snippet}
  {#snippet viewPanel()}
    <div class="pop-inhalt">
      <h6>{t('View')}</h6>
      <div class="lrow"><Icon name="walk" size={18} /><Toggle checked={ws.walkMode !== 'off'} label={t('Pedestrian view')} onchange={(v) => { menu = null; ws.walkMode = v ? 'placing' : 'off'; }} /></div>
      <div class="lrow" use:tooltip={{ text: t('Two-point perspective'), description: t('Vertical edges stay vertical: the camera stays level and the image is shifted like a shift lens. Not for steep views from above.'), placement: 'left' }}>
        <Icon name="building" size={18} />
        <Toggle checked={ws.twoPoint} label={t('Two-point perspective')} onchange={(v) => ws.setTwoPoint(v)} />
      </div>
      <!-- Explosionsaxonometrie (Planimetric, 27.11.2026): Geschosse auseinanderziehen, Taste X -->
      <div class="lrow" use:tooltip={{ text: t('Exploded axonometry') + ' (X)', description: t('Lifts every storey of the planned buildings apart, so the apartments of each floor become visible. Context and terrain stay in place.'), placement: 'left' }}>
        <Icon name="view-layers" size={18} />
        <Toggle checked={ws.explode} label={t('Exploded axonometry')} onchange={(v) => ws.setExplode(v)} />
      </div>
      {#if ws.explode}
        <div class="explode-spacing">
          <Slider label={t('Layer spacing')} unit="m" value={ws.explodeSpacing} min={EXPLODE_MIN} max={EXPLODE_MAX} step={0.5} decimals={1} oninput={(v) => ws.setExplodeSpacing(v)} onchange={(v) => ws.setExplodeSpacing(v)} />
        </div>
      {/if}
    </div>
  {/snippet}

  {#each railTools as r (r.id)}
    {#if r.id === 'facade'}
      <IconButton shape="square" icon={r.icon} label={r.label} description={r.disabled ? t('Available from the Massing step') : r.hint} placement="left" selected={r.on} disabled={r.disabled} onclick={railFacade} />
    {:else}
      <Popover.Root open={menu === r.id} onOpenChange={(o) => (menu = o ? (r.id as Menu) : null)}>
        <Popover.Trigger>
          {#snippet child({ props })}
            <IconButton {...props} shape="square" icon={r.icon} label={r.label} description={r.disabled ? t('Available from the Massing step') : r.hint} placement="left" selected={r.on} disabled={r.disabled} />
          {/snippet}
        </Popover.Trigger>
        {#if r.id === 'display'}
          <!-- Darstellung ist lang: beginnt unterhalb der Kopfleiste (56 px + Luft); Höchsthöhe und Scrollen von .p-schwebe -->
          <Schwebe side="left" align="start" breite="20rem" roh abstand={{ top: 64 }} ariaLabel={r.label}>
            {@render displayPanel()}
          </Schwebe>
        {:else}
          <Schwebe side="left" align="start" breite={r.id === 'outdoor' ? '22rem' : '20rem'} ariaLabel={r.label}>
            {#if r.id === 'checks'}{@render checksPanel()}{:else if r.id === 'outdoor'}{@render outdoorPanel()}{:else}{@render viewPanel()}{/if}
          </Schwebe>
        {/if}
      </Popover.Root>
    {/if}
  {/each}
  {#if onShortcuts}
    <span class="rail-sep" aria-hidden="true"></span>
    <IconButton shape="square" icon="keyboard" label={t('Keyboard shortcuts')} description="?" placement="left" onclick={onShortcuts} />
  {/if}
</div>

<div class="view-toolbar">
  <div class="group hk-float">
    <button
      class="text-btn"
      aria-label={planStep ? (plan.sheet ? t('Show 3D model') : t('Show floor plan')) : ws.viewMode === '3d' ? t('Switch to top view (2D)') : t('Switch to 3D view')}
      use:tooltip={{ text: planStep ? (plan.sheet ? t('Show 3D model') : t('Show floor plan')) : ws.viewMode === '3d' ? t('Switch to top view (2D)') : t('Switch to 3D view'), placement: 'top' }}
      onclick={() => (planStep ? plan.setSheet(!plan.sheet) : (ws.viewMode = ws.viewMode === '3d' ? '2d' : '3d'))}>
      {planStep ? (plan.sheet ? '2D' : '3D') : ws.viewMode === '3d' ? '3D' : '2D'}
    </button>
  </div>
  {#if !(planStep && plan.sheet)}
    <!-- Fassade gut sichtbar ein- und ausschalten (Nutzer 01.12.2026): eigener Schalter neben 3D/2D statt nur im Menü „Prüfen“.
         Einfache Gebäude bleiben immer weiß mit Wohnungsteilung. -->
    <div class="group hk-float">
      <button
        type="button"
        class="facade-switch"
        class:on={ws.showFacade}
        aria-pressed={ws.showFacade}
        aria-label={t('Show facade')}
        disabled={early}
        use:tooltip={{ text: ws.showFacade ? t('Hide facade') : t('Show facade'), description: early ? t('Available from the Massing step') : ws.viewMode !== '3d' ? t('Visible in the 3D view.') : ws.showFacade && !ws.facadeCount ? t('No floor plans yet – calculate detailed floor plans in the “Floor plans” step first.') : t('Windows, materials and roofs of the detailed buildings; simple buildings stay white.'), placement: 'top' }}
        onclick={() => { ws.setShowFacade(!ws.showFacade); if (ws.showFacade && ws.viewMode !== '3d' && !planStep) ws.viewMode = '3d'; }}
      >
        <Icon name="facade" size={16} />
        <span>{t('Facade')}</span>
        <span class="state" aria-hidden="true">{ws.showFacade ? t('On') : t('Off')}</span>
      </button>
    </div>
  {/if}
  <button class="compass" aria-label={t('Turn north up')} use:tooltip={{ text: t('Turn north up'), description: t('Double-click: home view (H)'), placement: 'top' }} onclick={() => ws.view?.northUp()} ondblclick={() => ws.view?.resetView()}>
    <span class="dial" style:transform="rotate({ws.compassDeg}deg)">
      <span class="north">N</span>
      <span class="needle"></span>
    </span>
  </button>
</div>

<style>
  .explode-spacing {
    padding: 0 0 4px 24px;
  }
  /* Ebenen-Popover: zwei Gruppen mit Abstand statt Linie (zwischen den Gruppen 24) */
  .pop-inhalt.ebenen {
    gap: 24px;
  }
  .ebenen-gruppe {
    display: flex;
    flex-direction: column;
    gap: 12px;
  }
  .terrain-select {
    padding: 0 0.75rem;
  }
  .facade-colours {
    display: grid;
    gap: 4px;
    margin-bottom: 8px;
  }
  /* Bäume im Weißmodell: kleine Wahl unter der Modellart */
  .model-trees {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    margin-top: 2px;
  }
  /* Zeile mit Piktogramm vor dem Schalter (Ebenen, Darstellung) */
  .lrow {
    display: flex;
    align-items: center;
    gap: 8px;
    color: var(--tinte-2);
  }
  .lrow :global(.toggle) {
    flex: 1;
  }
  .model-detail {
    margin-top: 4px;
  }
  .google-row {
    padding: 4px 0.75rem 0;
  }
  .google-note {
    margin: 2px 0.75rem 0;
  }
  .terrain-head {
    margin-top: 0.6rem;
  }
  /* amtliches Luftbild: Quellenvermerk und Baumerkennung */
  .ortho-info {
    display: flex;
    flex-direction: column;
    gap: 8px;
    padding: 4px 0.25rem 0;
  }
  .ortho-info .attribution {
    margin-top: 0;
    color: var(--ui-text-3);
  }
  /* Neigung: Segmentschiene */
  .terrain-info {
    display: flex;
    flex-direction: column;
    gap: 0.4rem;
    padding: 0.4rem 0.25rem 0;
    font-size: var(--fs-xs, 12px);
  }
  .an-site {
    font-size: var(--ui-fs-1);
    color: var(--ui-text);
  }
  .an-sub {
    display: block;
    color: var(--ui-text-2);
  }
  .an-explain {
    margin: 0;
    font-size: var(--p-schrift-12);
    line-height: var(--p-zeile-klein);
    color: var(--ui-text-2);
  }
  .an-list {
    list-style: none;
    margin: 0;
    padding: 0;
    display: flex;
    flex-direction: column;
    gap: 4px;
    font-size: var(--ui-fs-1);
    color: var(--ui-text);
  }
  .an-list li {
    display: flex;
    align-items: center;
    gap: 8px;
  }
  .an-kind {
    flex: none;
    width: 10px;
    height: 10px;
    border-radius: 2px;
    background: var(--theme-grn);
  }
  .an-kind[data-kind='pocketPark'] {
    border-radius: 50%;
    background: var(--sunrise-100);
  }
  .an-kind[data-kind='ecoPark'] {
    background: var(--petrol-50);
  }
  .an-kind[data-kind='corridor'] {
    height: 3px;
  }
  .an-tag {
    margin-left: auto;
    color: var(--ui-text-2);
    font-size: var(--p-schrift-11);
  }
  .ramp {
    height: 8px;
    border-radius: var(--r-balken);
  }
  .ramp-labels {
    display: flex;
    justify-content: space-between;
    color: var(--ui-text-2);
  }
  .site {
    display: grid;
    grid-template-columns: 36px 1fr 1fr;
    align-items: center;
    gap: 12px;
    padding: 8px 12px;
    border-radius: var(--r-kasten);
    background: var(--salbei-2);
  }
  .site-glyph {
    display: inline-flex;
    color: var(--ui-text);
  }
  .site-fig {
    display: flex;
    flex-direction: column;
    line-height: var(--p-zeile-ui);
    color: var(--ui-text-2);
    font-size: var(--ui-fs-1);
  }
  .site-fig b {
    font-size: var(--p-schrift-12);
    font-weight: var(--p-gewicht-betont);
    color: var(--ui-text);
  }
  /* Werkzeugleiste am rechten Rand (Nutzer 27.11.2026): senkrecht, oben unter der Kopfzeile der Szene; Toolboxen öffnen links daneben */
  .tool-rail {
    position: absolute;
    right: calc(var(--ws-right, 0px) + 14px);
    top: 64px;
    z-index: 26;
    display: flex;
    flex-direction: column;
    gap: 1px;
    padding: 2px;
    border-radius: var(--r-knopf);
  }
  .rail-sep {
    height: 1px;
    width: 18px;
    align-self: center;
    margin: 4px 0;
    background: var(--linie);
  }
  /* Inhalt einer Schwebefläche: Fläche, Schatten und Polster kommen von Schwebe.svelte */
  .pop-inhalt {
    display: flex;
    flex-direction: column;
    gap: 12px;
  }
  .view-toolbar {
    position: absolute;
    right: calc(var(--ws-right, 0px) + 14px);
    bottom: 16px;
    z-index: 25;
    display: flex;
    gap: 0.5rem;
    align-items: center;
  }
  /* gleicher Leistenbaustein wie unten in der Mitte: 4 px Polster, 40-px-Knöpfe, 48 px hoch */
  /* eckige Leiste über der Szene (Lovable `.system-toolbar`): Weiß, Nebel-Kante, 3 px Polster */
  .group {
    display: flex;
    align-items: center;
    gap: 1px;
    padding: 2px;
    border-radius: var(--r-knopf);
  }
  /* „3D“/„2D“ ist ein Kürzel: Geist Mono Variable */
  .text-btn {
    width: var(--h-bedien);
    height: var(--h-bedien);
    border-radius: var(--r-knopf);
    font: var(--p-gewicht-betont) var(--p-schrift-12)/1 var(--font-family-mono);
    color: var(--tinte);
    transition: background-color var(--p-dauer-bedien) var(--p-kurve-aus);
  }
  @media (hover: hover) and (pointer: fine) {
  .text-btn:hover {
    background: var(--hover);
  }
}
  /* Fassadenschalter: Beschriftung + Zustand, an = Zustandsfläche (Petrol 10) mit Zustandsschrift */
  .facade-switch {
    height: 32px;
    display: inline-flex;
    align-items: center;
    gap: var(--p-abstand-bedien); /* 02.12.2026: Knopflücke 8, Polster 12/8, Höhe bleibt 32 */
    padding: 0 var(--p-abstand-zeile) 0 8px;
    border-radius: var(--r-knopf);
    font: var(--p-gewicht-betont) var(--p-schrift-12)/1 var(--font-family-sans);
    color: var(--tinte);
    transition: background-color var(--p-dauer-bedien) var(--p-kurve-aus), color var(--p-dauer-bedien) var(--p-kurve-aus);
  }
  @media (hover: hover) and (pointer: fine) {
  .facade-switch:hover:not(:disabled) {
    background: var(--hover);
  }
}
  .facade-switch .state {
    min-width: 2.2em;
    padding: 2px 4px;
    border-radius: var(--r-marke);
    background: var(--segment);
    color: var(--tinte-2);
    font-size: var(--p-schrift-12);
    text-align: center;
  }
  .facade-switch.on .state {
    background: var(--zustand);
    color: var(--auf-zustand);
  }
  .facade-switch:disabled {
    opacity: 0.45;
    cursor: default;
  }
  /* Zifferblatt: der einzige Kreis der Leiste, auf Leistenhöhe */
  .compass {
    width: 40px;
    height: 40px;
    border-radius: var(--r-knopf);
    background: var(--ui-surface);
    box-shadow: var(--ui-float-shadow);
    display: flex;
    align-items: center;
    justify-content: center;
  }
  @media (hover: hover) and (pointer: fine) {
  .compass:hover {
    background: var(--hover);
  }
}
  .dial {
    position: relative;
    width: 100%;
    height: 100%;
    display: flex;
    align-items: center;
    justify-content: center;
    /* folgt der Kamera je Bild: ein eigener Übergang liefe nur hinterher (02.12.2026) */
    transition: none;
  }
  .north {
    font: var(--p-gewicht-betont) var(--p-schrift-11)/1 var(--font-family-mono);
    color: var(--tinte);
  }
  .needle {
    position: absolute;
    top: 3px;
    left: 50%;
    width: 0;
    height: 0;
    transform: translateX(-50%);
    border-left: 4px solid transparent;
    border-right: 4px solid transparent;
    border-bottom: 7px solid var(--v-500);
  }
  h6 {
    font-size: var(--p-schrift-13);
    font-weight: var(--p-gewicht-betont);
    letter-spacing: -0.005em;
    color: var(--tinte);
  }
  .colour-menu {
    gap: 2px;
  }
  .menu-head {
    margin: 0.5rem 0.75rem;
  }
  .option {
    display: flex;
    align-items: center;
    gap: 0.75rem;
    width: 100%;
    min-width: 0;
    padding: 0.5rem 0.75rem;
    border-radius: var(--r-knopf-s);
    color: var(--tinte);
    text-align: left;
    transition: background-color var(--p-dauer-bedien) var(--p-kurve-aus);
  }
  @media (hover: hover) and (pointer: fine) {
  .option:hover {
    background-color: var(--hover);
  }
}
  /* gewählt in einer Auswahlliste: Petrol-Tönung, Text bleibt Graphit */
  .option.selected {
    background-color: var(--wahl-zeile);
  }
  .option.selected :global(svg) {
    color: var(--zustand);
  }
  .swatch {
    display: flex;
    flex-shrink: 0;
    width: 2rem;
    height: 2rem;
    border-radius: var(--r-balken);
    overflow: hidden;
    box-shadow: inset 0 0 0 1px color-mix(in srgb, var(--graphite-100) 10%, transparent);
  }
  .swatch > span {
    flex: 1;
  }
  .text {
    display: flex;
    flex: 1;
    flex-direction: column;
    min-width: 0;
  }
  .opt-label {
    font-size: var(--p-schrift-13);
    font-weight: var(--p-gewicht-betont);
  }
  .description {
    overflow: hidden;
    font-size: var(--p-schrift-12);
    color: var(--tinte-2);
    white-space: nowrap;
    text-overflow: ellipsis;
  }
  .legend {
    display: flex;
    flex-direction: column;
    gap: 4px;
    max-height: 14rem;
    margin: 8px 0 0;
    padding: 12px 0.75rem 4px;
    border-top: 1px solid var(--linie-2);
    overflow-y: auto;
    list-style: none;
    font-size: var(--p-schrift-12);
    color: var(--tinte-2);
  }
  .legend li {
    display: flex;
    align-items: center;
    gap: 0.5rem;
  }
  /* Farbfeld wie in den Legenden der Website: 9×9, Radius 2 */
  .color-dot {
    flex-shrink: 0;
    width: 9px;
    height: 9px;
    border: 1px solid color-mix(in srgb, var(--graphite-100) 12%, transparent);
    border-radius: var(--r-balken);
  }
  /* Höhenmarken: Legende zeigt die Marke selbst (Fläche + Kante wie HEIGHT_LABEL_STYLES in SceneView) */
  .legend-label {
    min-width: 0;
    overflow-wrap: anywhere;
  }
  .note.bad {
    color: var(--ui-warn-text);
  }
  .note :global(.street-note) {
    display: block;
    color: var(--graphite-100);
  }
  .note :global(.rule) {
    display: block;
    color: var(--ui-text-3);
  }
  .note {
    font-size: var(--p-schrift-12);
    line-height: var(--p-zeile-klein);
    color: var(--tinte-2);
    margin-top: -0.35rem;
  }
</style>
