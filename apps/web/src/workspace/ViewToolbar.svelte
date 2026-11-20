<script lang="ts">
  import Legend from '../components/ui/Legend.svelte';
  import { setbackLegend, unitTypeEntries } from '../lib/workspace/legends';
  import { GOOGLE_MAPS_KEY } from '../lib/config';
  // Unten rechts: „3D“ · „Colour buildings by“ · „View options“ · Kompass „Turn north up“.
  import IconButton from '../components/ui/IconButton.svelte';
  import Toggle from '../components/ui/Toggle.svelte';
  import { getWorkspace } from '../lib/workspace/context';
  import { clickOutside, tooltip } from '../lib/actions/tooltip';
  import PictoPicker from '../components/ui/PictoPicker.svelte';
  import Glyph from '../components/ui/Glyph.svelte';
  import Icon from '../components/ui/Icon.svelte';
  import { unitTypeColor } from '../lib/scene/SceneView';
  import { t } from '../lib/i18n/index.svelte';

  import { ELEVATION_RAMP_CSS, SLOPE_CLASSES, siteTerrain, type TerrainMode } from '../lib/scene/terrain';
  import { footprintPolygon, localToLonLat, transformPoints } from '../lib/util/geo';
  import { formatNumber } from '../lib/util/math';

  interface Props {
    onShortcuts: () => void;
  }
  let { onShortcuts }: Props = $props();
  const ws = getWorkspace();
  let menu = $state<'display' | 'camera' | 'layers' | 'map' | null>(null);
  const toggle = (m: 'display' | 'camera' | 'layers' | 'map') => (menu = menu === m ? null : m);

  // map display: base map + terrain analysis
  const basemaps = $derived<{ value: 'standard' | 'satellite' | 'streets'; label: string; description: string; swatch: string[] }[]>([
    { value: 'standard', label: t('Standard'), description: t('Calm site plan'), swatch: ['#f1f6f4', '#ffffff', '#d2e7e0'] },
    { value: 'satellite', label: t('Satellite'), description: t('Aerial imagery'), swatch: ['#4b5a3c', '#7c7a5e', '#a9a28a'] },
    { value: 'streets', label: t('Street map'), description: t('Streets and names'), swatch: ['#f6f6f4', '#dde5e1', '#cfe3dc'] }
  ]);
  /** elevation / slope on the plot: site boundaries, else the generative zones */
  const site = $derived.by(() => {
    const d = ws.terrainDem;
    if (!d || menu !== 'map') return null;
    const zones = ws.objects.filter((o) => o.type === 'zone') as any[];
    const sites = zones.filter((z) => z.properties?.type === 'site-boundary');
    const plot = (sites.length ? sites : zones.filter((z) => z.properties?.type === 'generative-zone'))[0];
    if (!plot) return null;
    return siteTerrain(d, transformPoints(footprintPolygon(plot.footprint), plot.transformation), (p) => localToLonLat(p, ws.referencePoint));
  });
  const m1 = (v: number) => formatNumber(v, 1);

  type Mode = 'facade' | 'none' | 'function' | 'unit' | 'heights';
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
    { mode: 'facade', label: t('Facade'), description: t('Windows, doors and balconies from the floor plans'), swatch: ['#ffffff', '#7d9299', '#3a4044'] },
    { mode: 'none', label: t('Massing'), description: t('Neutral massing'), swatch: ['var(--white)', 'var(--grey-150, #e9f1ee)', 'var(--grey-300)'] },
    { mode: 'function', label: t('Building function'), description: summary(ws.buildingFunctions.map((f) => t(f.name))), swatch: ws.buildingFunctions.slice(0, 3).map((f) => f.color) },
    { mode: 'unit', label: t('Apartment sizes'), description: summary(unitLegend.map((u) => t(u.label))), swatch: unitLegend.map((u) => u.color) },
    { mode: 'heights', label: t('Heights'), description: t('Heights above sea level'), swatch: ['#5b4ba3', '#8fc4b5', '#c9bfe4'] }
  ]);

  const legend = $derived<{ color: string; label: string; range?: string }[]>(
    ws.colorBy === 'function'
      ? ws.buildingFunctions.map((f) => ({ color: f.color, label: f.name }))
      : ws.colorBy === 'unit'
        ? unitLegend.map((u) => ({ color: u.color, label: u.label, range: u.areaSpan ? `${u.areaSpan.t0}–${u.areaSpan.t1} m²` : t('No area range') }))
        : []
  );

  /** Werkzeuge der Leiste mit Beschriftung (Nutzer 20.11.2026); Darstellung nennt den gewählten Modus */
  const displayLabel = $derived(options.find((o) => o.mode === ws.colorBy)?.label ?? t('Display'));
  const tools = $derived<{ id: 'display' | 'camera' | 'layers' | 'map'; icon: string; label: string; on: boolean }[]>([
    { id: 'display', icon: 'facade', label: displayLabel, on: menu === 'display' },
    { id: 'camera', icon: 'camera', label: t('Camera'), on: menu === 'camera' || ws.walkMode !== 'off' || ws.twoPoint },
    { id: 'layers', icon: 'layers', label: t('Layers'), on: menu === 'layers' },
    { id: 'map', icon: 'globe', label: t('Map'), on: menu === 'map' || ws.basemap !== 'standard' || ws.terrainMode !== 'none' || ws.showGoogle3d }
  ]);
  function choose(mode: Mode) {
    ws.colorBy = mode;
    ws.colorByAuto = false;
    menu = null;
  }
</script>

<div class="view-toolbar" use:clickOutside={() => (menu = null)}>
  <div class="group hk-float">
    <button
      class="text-btn"
      aria-label={ws.viewMode === '3d' ? t('Switch to top view (2D)') : t('Switch to 3D view')}
      use:tooltip={{ text: ws.viewMode === '3d' ? t('Switch to top view (2D)') : t('Switch to 3D view'), placement: 'top' }}
      onclick={() => (ws.viewMode = ws.viewMode === '3d' ? '2d' : '3d')}>
      {ws.viewMode === '3d' ? '3D' : '2D'}
    </button>
    {#each tools as tool (tool.id)}
      <button class="tool-btn" class:selected={tool.on} aria-haspopup="menu" aria-expanded={menu === tool.id} onclick={() => toggle(tool.id)}>
        <Icon name={tool.icon} size={18} />
        <span class="tool-label">{tool.label}</span>
        <Icon name="chevron-down" size={12} />
      </button>
    {/each}
    <span class="sep" aria-hidden="true"></span>
    <IconButton shape="square" icon="keyboard" label={t('Keyboard shortcuts')} description="?" placement="top" onclick={onShortcuts} />
  </div>
  <button class="compass" aria-label={t('Turn north up')} onclick={() => ws.view?.northUp()}>
    <span class="dial" style:transform="rotate({ws.compassDeg}deg)">
      <span class="north">N</span>
      <span class="needle"></span>
    </span>
  </button>

  {#if menu === 'display'}
    <div class="map-popover colour-menu" role="menu" aria-label={t('Display')}>
      <h6 class="menu-head">{t('Display')}</h6>
      {#each options as o (o.mode)}
        <button class="option" class:selected={ws.colorBy === o.mode} role="menuitemradio" aria-checked={ws.colorBy === o.mode} onclick={() => choose(o.mode)}>
          <span class="swatch">{#each o.swatch as c, i (i)}<span style:background-color={c}></span>{/each}</span>
          <span class="text"><span class="opt-label">{o.label}</span><span class="description">{o.description}</span></span>
          {#if ws.colorBy === o.mode}<Icon name="check" size={16} strokeWidth={2.5} />{/if}
        </button>
      {/each}
      {#if legend.length}
        <ul class="legend">
          {#each legend as l (l.label)}
            <li><span class="color-dot" style:background-color={l.color}></span><span class="legend-label">{t(l.label)}</span>{#if l.range}<span class="legend-range">{l.range}</span>{/if}</li>
          {/each}
        </ul>
      {/if}
      {#if ws.colorBy === 'heights'}
        <ul class="legend">
          <li><span class="color-dot marker" style:background-color="#ffffff" style:border-color="#5b4ba3"></span><span class="legend-label">{t('Building roofs')}</span></li>
          <li><span class="color-dot marker" style:background-color="#e4f0ec" style:border-color="#c3d0cc"></span><span class="legend-label">{t('Terrain')}</span></li>
          <li><span class="color-dot marker" style:background-color="#f6f3fc" style:border-color="#c9bee6"></span><span class="legend-label">{t('Context buildings')}</span></li>
        </ul>
        <span class="note">
          {ws.terrain3d
            ? t('Elevation: AWS Terrain Tiles (open data, approx. 10–30 m source grid).')
            : t('Turn on 3D terrain to show heights above sea level (NN).')}
        </span>
      {/if}
      {#if ws.colorBy === 'facade'}
        <span class="note">
          {#if ws.viewMode !== '3d'}{t('Visible in the 3D view.')}
          {:else if !ws.facadeCount}{t('No floor plans yet – calculate detailed floor plans in the “Floor plans” step first.')}
          {:else}{t('Windows, doors and balconies of the selected floor plans on {n} building(s).', { n: ws.facadeCount })}{/if}
        </span>
      {/if}
      <div class="menu-sep"></div>
      <Toggle checked={ws.undergroundView} label={t('Underground (garages)')} onchange={(v) => (ws.undergroundView = v)} />
    </div>
  {:else if menu === 'map'}
    <div class="map-popover colour-menu" role="menu" aria-label={t('Map display')}>
      <h6 class="menu-head">{t('Map')}</h6>
      {#each basemaps as o (o.value)}
        <button class="option" class:selected={ws.basemap === o.value} role="menuitemradio" aria-checked={ws.basemap === o.value} onclick={() => ws.setBasemap(o.value)}>
          <span class="swatch">{#each o.swatch as c, i (i)}<span style:background-color={c}></span>{/each}</span>
          <span class="text"><span class="opt-label">{o.label}</span><span class="description">{o.description}</span></span>
          {#if ws.basemap === o.value}<Icon name="check" size={16} strokeWidth={2.5} />{/if}
        </button>
      {/each}
      {#if GOOGLE_MAPS_KEY}
        <div class="google-3d"><Toggle checked={ws.showGoogle3d} label={t('Google 3D (photorealistic)')} onchange={(v) => (ws.showGoogle3d = v)} /></div>
      {/if}
      <h6 class="menu-head terrain-head">{t('Terrain')}</h6>
      <PictoPicker
        label={t('Terrain')}
        value={ws.terrainMode}
        options={[
          { value: 'none', icon: 'eye-off', label: t('Off'), hint: t('No terrain analysis') },
          { value: 'elevation', icon: 'elevation', label: t('Elevation'), hint: t('Heights above sea level') },
          { value: 'slope', icon: 'slope', label: t('Slope'), hint: t('Gradient in %') }
        ]}
        onchange={(v) => ws.setTerrainMode(v as TerrainMode)}
      />
      <div class="terrain-3d" use:tooltip={{ text: t('Terrain in 3D'), description: t('Real relief from the elevation model; buildings, trees and areas stand on it.'), placement: 'left' }}>
        <Icon name="relief" size={18} />
        <Toggle checked={ws.terrain3d} label={t('Terrain in 3D')} onchange={(v) => ws.setTerrain3d(v)} />
      </div>
      {#if ws.terrainMode !== 'none'}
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
                <span class="site-glyph"><Glyph kind="slope" value={site.meanSlope} size={36} strokeWidth={1.25} /></span>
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
  {:else if menu === 'layers'}
    <div class="map-popover" role="dialog" aria-label={t('Layers')}>
      <h6>{t('Layers')}</h6>
      <Toggle checked={ws.showContext} label={t('Context buildings')} onchange={(v) => (ws.showContext = v)} />
      <Toggle checked={ws.showParcels} label={t('Parcel boundaries')} onchange={(v) => ws.setShowParcels(v)} />
      {#if ws.showParcels && ws.parcels.status === 'loading'}<span class="note">{t('Loading parcels…')}</span>
      {:else if ws.showParcels && ws.parcels.status === 'unsupported'}<span class="note">{t('Not available here yet (currently Saxony).')}</span>
      {:else if ws.showParcels && ws.parcels.status === 'error'}<span class="note">{t("Couldn't load parcels.")}</span>
      {:else if ws.showParcels && ws.parcels.attribution}<span class="note">{ws.parcels.attribution}</span>{/if}
      <Toggle checked={ws.showSetbacks} label={t('Setback areas')} onchange={(v) => ws.setShowSetbacks(v)} />
      {#if ws.showSetbacks}
        <!-- Legende an der Stelle, wo die Abstandsflächen eingeschaltet werden -->
        <div class="setback-legend"><Legend legend={setbackLegend(!!ws.setbacks?.context?.length, !!ws.setbacks?.notes)} compact /></div>
        <span class="note" class:bad={!!ws.setbacks?.violations}>
          {#if ws.setbacksLoading && !ws.setbacks}{t('Checking…')}
          {:else if !ws.setbacks}{t('No buildings to check.')}
          {:else if ws.setbacks.violations}{t('{n} wall(s) violate · {area} m² off the plot or overlapping', { n: ws.setbacks.violations, area: Math.round(ws.setbacks.conflictArea) })}
          {:else}{t('All {n} areas kept', { n: ws.setbacks.areas.length })}<span class="rule">{formatNumber(0.4, 2)} H · {t('min.')} {formatNumber(3, 1)} m</span>{/if}
          {#if ws.setbacks?.notes}<span class="street-note">{t('Note: {n} area(s) reach past the street middle', { n: ws.setbacks.notes })}</span>{/if}
        </span>
      {/if}
    </div>
  {:else if menu === 'camera'}
    <div class="map-popover" role="dialog" aria-label={t('Camera')}>
      <h6>{t('Camera')}</h6>
      <div class="cam-row">
        <span class="note">{t('Field of view')}</span>
        <span class="cam-val">{ws.cameraFov}° · ≈ {Math.round(12 / Math.tan((ws.cameraFov * Math.PI) / 360))} mm</span>
      </div>
      <input class="cam-slider" type="range" min="15" max="90" step="1" value={ws.cameraFov} style:--pct="{((ws.cameraFov - 15) / 75) * 100}%" aria-label={t('Field of view')} oninput={(e) => ws.setCameraFov(Number((e.currentTarget as HTMLInputElement).value))} />
      <div class="cam-ends"><span>{t('Tele')}</span><span>{t('Normal')}</span><span>{t('Wide angle')}</span></div>
      <div class="menu-sep"></div>
      <button class="walk-btn" class:on={ws.walkMode !== 'off'} use:tooltip={{ text: t('Pedestrian view'), description: t('Click a spot on the ground, then look around by dragging and walk with W/A/S/D or the arrow keys. Esc ends it.'), placement: 'left' }} onclick={() => (ws.walkMode = ws.walkMode === 'off' ? 'placing' : 'off')}>
        <Icon name="walk" size={18} /><span>{ws.walkMode === 'off' ? t('Pedestrian view') : t('End pedestrian view')}</span>
      </button>
      <div class="cam-row">
        <span class="note">{t('Eye height')}</span>
        <span class="cam-val">{formatNumber(ws.eyeHeight, 2)} m</span>
      </div>
      <input class="cam-slider" type="range" min="0.5" max="3" step="0.05" value={ws.eyeHeight} style:--pct="{((ws.eyeHeight - 0.5) / 2.5) * 100}%" aria-label={t('Eye height')} oninput={(e) => ws.setEyeHeight(Number((e.currentTarget as HTMLInputElement).value))} />
      <div class="menu-sep"></div>
      <div use:tooltip={{ text: t('Two-point perspective'), description: t('Vertical edges stay vertical: the camera stays level and the image is shifted like a shift lens. Not for steep views from above.'), placement: 'left' }}>
        <Toggle checked={ws.twoPoint} label={t('Two-point perspective')} onchange={(v) => ws.setTwoPoint(v)} />
      </div>
      <Toggle checked={ws.showNavHelp} label={t('Show navigation keys')} onchange={(v) => ws.setShowNavHelp(v)} />
      <button class="link" onclick={() => ws.view?.resetView()}>{t('Reset camera')}</button>
    </div>
  {/if}
</div>

<style>
  .menu-sep {
    height: 0;
    border-top: 0.5px solid var(--grey-200, #dde5e1);
    margin: 0.45rem 0;
  }
  .google-3d {
    padding: 0.35rem 0 0.1rem;
  }
  .walk-btn {
    display: flex;
    align-items: center;
    gap: 0.5rem;
    width: 100%;
    padding: 0.4rem 0.5rem;
    border: 1px solid var(--grey-200, #dde5e1);
    border-radius: 6px;
    background: var(--white, #fff);
    font: inherit;
    font-size: 0.8125rem;
    color: var(--tinte, #172b26);
    cursor: pointer;
    margin-bottom: 0.4rem;
  }
  .walk-btn:hover {
    border-color: var(--grey-300, #c3d0cc);
  }
  .walk-btn.on {
    border-color: var(--violett, #5b4ba3);
    color: var(--violett, #5b4ba3);
  }
  .setback-legend {
    padding: 2px 0 2px 2px;
  }
  .terrain-head {
    margin-top: 0.6rem;
  }
  .cam-row {
    display: flex;
    justify-content: space-between;
    align-items: baseline;
    gap: 0.5rem;
  }
  .cam-val {
    font: 500 12.5px/1.3 var(--font-family-mono);
    color: var(--tinte);
    font-variant-numeric: tabular-nums;
  }
  /* wie ui/Slider: Schiene 4 px, Füllung Violett (harter Stopp), Ringgriff */
  .cam-slider {
    appearance: none;
    width: 100%;
    height: 16px;
    background: transparent;
    cursor: pointer;
  }
  .cam-slider::-webkit-slider-runnable-track {
    height: 4px;
    border-radius: 2px;
    background: linear-gradient(to right, var(--v-500) var(--pct), var(--segment) var(--pct));
  }
  .cam-slider::-moz-range-track {
    height: 4px;
    border-radius: 2px;
    background: linear-gradient(to right, var(--v-500) var(--pct), var(--segment) var(--pct));
  }
  .cam-slider::-webkit-slider-thumb {
    appearance: none;
    box-sizing: border-box;
    width: 14px;
    height: 14px;
    margin-top: -5px;
    border-radius: 50%;
    background: #fff;
    border: 2px solid var(--v-500);
    transition: box-shadow 160ms var(--kurve);
  }
  .cam-slider::-moz-range-thumb {
    box-sizing: border-box;
    width: 14px;
    height: 14px;
    border-radius: 50%;
    background: #fff;
    border: 2px solid var(--v-500);
  }
  .cam-slider:hover::-webkit-slider-thumb,
  .cam-slider:focus-visible::-webkit-slider-thumb {
    box-shadow: 0 0 0 4px var(--v-100);
  }
  .cam-slider:focus-visible {
    outline: none;
  }
  .cam-ends {
    display: flex;
    justify-content: space-between;
    font-size: 11.5px;
    color: var(--tinte-2);
    margin-top: -0.2rem;
  }
  /* Neigung: Segmentschiene */
  .terrain-3d {
    display: flex;
    align-items: center;
    gap: 8px;
    padding: 0.5rem 0.25rem 0.2rem;
    color: var(--ui-text);
  }
  .terrain-3d :global(label),
  .terrain-3d :global(.toggle) {
    flex: 1;
  }
  .terrain-info {
    display: flex;
    flex-direction: column;
    gap: 0.4rem;
    padding: 0.4rem 0.25rem 0;
    font-size: var(--fs-xs, 12px);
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
    gap: 10px;
    padding: 8px 10px;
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
    line-height: 1.3;
    color: var(--ui-text-2);
    font-size: var(--ui-fs-1);
  }
  .site-fig b {
    font-size: 12.5px;
    font-weight: 500;
    color: var(--ui-text);
  }
  .sep {
    width: 1px;
    height: 18px;
    align-self: center;
    margin: 0 4px;
    background: var(--linie);
  }
  .view-toolbar {
    position: absolute;
    right: var(--ws-gap);
    bottom: var(--ws-gap);
    z-index: 25;
    display: flex;
    gap: 0.5rem;
    align-items: center;
  }
  /* gleicher Leistenbaustein wie unten in der Mitte: 4 px Polster, 40-px-Knöpfe, 48 px hoch */
  .group {
    display: flex;
    align-items: center;
    gap: 2px;
    padding: 4px;
  }
  /* „3D“/„2D“ ist ein Kürzel: DM Mono */
  .tool-btn {
    height: 40px;
    display: inline-flex;
    align-items: center;
    gap: 6px;
    padding: 0 10px 0 9px;
    border-radius: var(--r-knopf-s);
    font: 500 13px/1 var(--font-family, inherit);
    color: var(--tinte);
    white-space: nowrap;
    transition: background-color 160ms var(--kurve);
  }
  .tool-btn:hover {
    background: var(--hover);
  }
  .tool-btn.selected {
    background: var(--v-50);
    color: var(--v-500);
    box-shadow: inset 0 0 0 1px var(--v-500);
  }
  .tool-btn:focus-visible {
    outline: 2px solid var(--v-500);
    outline-offset: 2px;
  }
  .text-btn {
    width: 40px;
    height: 40px;
    border-radius: var(--r-knopf-s);
    font: 500 12px/1 var(--font-family-mono);
    color: var(--tinte);
    transition: background-color 160ms var(--kurve);
  }
  .text-btn:hover {
    background: var(--hover);
  }
  /* Zifferblatt: der einzige Kreis der Leiste, auf Leistenhöhe */
  .compass {
    width: 48px;
    height: 48px;
    border-radius: 50%;
    background: var(--ui-surface);
    box-shadow: var(--ui-float-shadow);
    display: flex;
    align-items: center;
    justify-content: center;
  }
  .compass:hover {
    background: var(--hover);
  }
  .dial {
    position: relative;
    width: 100%;
    height: 100%;
    display: flex;
    align-items: center;
    justify-content: center;
    transition: transform 0.1s linear;
  }
  .north {
    font: 500 11px/1 var(--font-family-mono);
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
  .map-popover {
    position: absolute;
    right: 3.5rem;
    bottom: calc(100% + 8px);
    max-height: calc(100vh - 9rem);
    overflow-y: auto;
    background: #fff;
    border-radius: var(--r-panel);
    box-shadow: var(--ui-float-shadow);
    padding: 16px;
    min-width: 13rem;
    display: flex;
    flex-direction: column;
    gap: 10px;
    scrollbar-width: thin;
    scrollbar-color: var(--linie-knopf) transparent;
  }
  @media (prefers-reduced-motion: no-preference) {
    .map-popover {
      animation: auf 240ms var(--kurve);
    }
  }
  @keyframes auf {
    from {
      opacity: 0;
      transform: translateY(6px) scale(0.985);
    }
  }
  h6 {
    font-size: 13px;
    font-weight: 600;
    letter-spacing: -0.005em;
    color: var(--tinte);
  }
  .colour-menu {
    gap: 2px;
    width: 19rem;
    padding: 0.5rem;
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
    transition: background-color 160ms var(--kurve);
  }
  .option:hover {
    background-color: var(--hover);
  }
  .option.selected {
    background-color: var(--v-50);
  }
  .option.selected :global(svg) {
    color: var(--v-500);
  }
  .swatch {
    display: flex;
    flex-shrink: 0;
    width: 2rem;
    height: 2rem;
    border-radius: var(--r-knopf-s);
    overflow: hidden;
    box-shadow: inset 0 0 0 1px rgba(22, 51, 47, 0.1);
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
    font-size: 13px;
    font-weight: 600;
  }
  .description {
    overflow: hidden;
    font-size: 12px;
    color: var(--tinte-2);
    white-space: nowrap;
    text-overflow: ellipsis;
  }
  .legend {
    display: flex;
    flex-direction: column;
    gap: 4px;
    max-height: 14rem;
    margin: 6px 0 0;
    padding: 10px 0.75rem 4px;
    border-top: 1px solid var(--linie-2);
    overflow-y: auto;
    list-style: none;
    font-size: 12px;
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
    border: 1px solid rgba(22, 51, 47, 0.12);
    border-radius: var(--r-balken);
  }
  /* Höhenmarken: Legende zeigt die Marke selbst (Fläche + Kante wie HEIGHT_LABEL_STYLES in SceneView) */
  .color-dot.marker {
    width: 1rem;
    height: 0.625rem;
    border-width: 1.5px;
    border-radius: var(--r-balken);
  }
  .legend-label {
    min-width: 0;
    overflow-wrap: anywhere;
  }
  .legend-range {
    font: 500 11.5px/1.3 var(--font-family-mono);
    font-variant-numeric: tabular-nums;
    color: var(--tinte);
    flex-shrink: 0;
    margin-left: auto;
    text-align: right;
    white-space: nowrap;
  }
  .note.bad {
    color: var(--ui-warn-text);
  }
  .note :global(.street-note) {
    display: block;
    color: #a86b12;
  }
  .note :global(.rule) {
    display: block;
    color: var(--ui-text-3);
  }
  .note {
    font-size: 12px;
    line-height: 1.45;
    color: var(--tinte-2);
    margin-top: -0.35rem;
  }
  /* Textlink-Knopf: Violett 600, Unterstreichung erst auf Hover */
  .link {
    align-self: flex-start;
    text-align: left;
    font-size: 12.5px;
    font-weight: 600;
    color: var(--v-500);
    text-underline-offset: 3px;
  }
  .link:hover {
    text-decoration: underline;
  }
</style>
