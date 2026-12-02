<script lang="ts">
  import { PAL } from '../lib/palette.gen';
  // Plan-Blatt eines Untergeschosses im Schritt „Grundrisse“ (Nutzer 20.11.2026). Nur Anzeige: vereinfachter, regelbasierter
  // UG-Plan aus lib/workspace/basementPlan.ts – Kerne aus den Obergeschossen, Tiefgarage aus der Engine, Keller/Technik/Fahrrad.
  // Gleiche Blattsprache wie PlanSheet (Umriss weiß mit dunkler Kontur, Kerne schraffiert, Nordpfeil, Maßstab), ohne Editor.
  import Icon from '../components/ui/Icon.svelte';
  import IconButton from '../components/ui/IconButton.svelte';
  import { getWorkspace } from '../lib/workspace/context';
  import { objectLabel } from '../lib/workspace/factory';
  import { plan } from '../lib/workspace/planState.svelte';
  import { effectivePlans } from '../lib/workspace/effectivePlans.svelte';
  import { basementOverview, basementPlan, type BasementRoom } from '../lib/workspace/basementPlan';
  import { garageColumnClashes, groundFloorOf } from '../lib/workspace/groundFloorOf';
  import { floorName } from '../lib/workspace/floorName';
  import type { Ring } from '../lib/workspace/floorPlan';
  import { sheetAngle } from '../lib/workspace/planOrientation';
  import { sheetFrame } from '../lib/workspace/sheetFrame';
  import { floorPlanDXF } from '../lib/export/dxf';
  import { downloadBlob, safeName } from '../lib/scene/exporters';
  import { formatNumber } from '../lib/util/math';
  import { rotationToRad } from '../lib/util/geo';
  import type { BuildingObject } from '../lib/types';
  import { t } from '../lib/i18n/index.svelte';

  const ws = getWorkspace();
  const building = $derived(ws.objects.find((o) => o.id === plan.buildingId && o.type === 'building') as BuildingObject | undefined);
  // Übersicht aller Häuser (kein Haus gewählt): alle UG in Weltlage, genordet – wie die Übersicht der Obergeschosse (PlanSheet)
  const allBuildings = $derived(ws.objects.filter((o): o is BuildingObject => o.type === 'building' && o.detailing.type === 'detailed'));
  const overview = $derived(!building && allBuildings.length > 1);
  const bp = $derived(building ? basementPlan(building, ws.objects, effectivePlans(building)) : null);
  const lv = $derived(overview ? basementOverview(allBuildings, ws.objects, -plan.floor, (b) => effectivePlans(b)) : (bp?.levels.find((l) => l.level === -plan.floor) ?? null));

  // derselbe Rahmen wie die Geschosspläne (sheetFrame.ts): Ausrichtung und Ausschnitt gleich, das Gebäude bleibt an seiner Stelle
  const frame = $derived(building ? sheetFrame(building, ws.objects) : null);
  const ang = $derived(building && lv ? sheetAngle(frame?.angleRing ?? lv.above[0], building.transformation.rotation) : 0);
  const rot = (x: number, y: number): [number, number] => {
    if (overview) return [x, -y];
    const c = Math.cos(-ang), s = Math.sin(-ang);
    return [x * c - y * s, -(x * s + y * c)];
  };
  const d = (r: Ring) => r.map(([x, y], i) => { const [X, Y] = rot(x, y); return `${i ? 'L' : 'M'}${X.toFixed(2)} ${Y.toFixed(2)}`; }).join(' ') + 'Z';
  const rp = (rings: Ring[]) => rings.map(d).join(' ');
  const centroid = (r: Ring): [number, number] => {
    let a = 0, cx = 0, cy = 0;
    for (let i = 0; i < r.length; i++) {
      const [x0, y0] = r[i];
      const [x1, y1] = r[(i + 1) % r.length];
      const f = x0 * y1 - x1 * y0;
      a += f;
      cx += (x0 + x1) * f;
      cy += (y0 + y1) * f;
    }
    return a ? rot(cx / (3 * a), cy / (3 * a)) : rot(r[0][0], r[0][1]);
  };
  const span = (r: Ring): [number, number] => {
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    for (const [x, y] of r) {
      const [X, Y] = rot(x, y);
      minX = Math.min(minX, X); minY = Math.min(minY, Y); maxX = Math.max(maxX, X); maxY = Math.max(maxY, Y);
    }
    return [maxX - minX, maxY - minY];
  };
  const box = $derived.by(() => {
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    for (const r of lv ? (!overview && frame?.rings.length ? frame.rings : [...lv.outline, ...lv.above]) : [])
      for (const [x, y] of r) {
        const [X, Y] = rot(x, y);
        minX = Math.min(minX, X); minY = Math.min(minY, Y); maxX = Math.max(maxX, X); maxY = Math.max(maxY, Y);
      }
    return { minX, minY, maxX, maxY };
  });
  const base = $derived.by(() => {
    if (!lv || !Number.isFinite(box.minX)) return { x: 0, y: 0, w: 10, h: 10 };
    const pad = Math.max(box.maxX - box.minX, box.maxY - box.minY) * 0.05 + 1.5;
    return { x: box.minX - pad, y: box.minY - pad, w: box.maxX - box.minX + 2 * pad, h: box.maxY - box.minY + 2 * pad + 3 };
  });
  const vb = $derived(`${base.x} ${base.y} ${base.w} ${base.h}`);
  const fs = $derived(Math.max(0.5, Math.min(1.2, (box.maxX - box.minX) / 40)));
  /** passt eine Beschriftung in den Raum (Geist ≈ 0,54 em je Zeichen) */
  const fits = (text: string, size: number, r: Ring, lines = 1) => {
    const [w, h] = span(r);
    return text.length * size * 0.54 + size * 0.4 <= w && lines * size * 1.3 <= h;
  };
  const north = $derived.by(() => {
    if (!building || overview) return 0;
    const r = -rotationToRad(building.transformation.rotation);
    const [X, Y] = rot(-Math.sin(r), Math.cos(r));
    return (Math.atan2(X, -Y) * 180) / Math.PI;
  });

  const FILL: Record<BasementRoom['kind'], string> = { cellarRoom: PAL.fog10, cellar: PAL.frost25, corridor: PAL.fog25, utility: PAL.frost50, technical: PAL.frost50, bike: PAL.frost50, waste: PAL.fog25, storage: PAL.frost50, installation: PAL.fog25, airlock: PAL.fog50, sprinkler: PAL.frost50, fireWater: PAL.frost50, emergencyPower: PAL.frost50, pressurisation: PAL.frost50 };
  /** Dok. 81 Phase F: Technik des Hochhauses im UG */
  const HH_TECH: readonly BasementRoom['kind'][] = ['sprinkler', 'fireWater', 'emergencyPower', 'pressurisation'];
  const named = $derived((lv?.rooms ?? []).filter((r) => r.kind !== 'cellar' && r.kind !== 'cellarRoom' && r.kind !== 'corridor'));
  const has = (k: BasementRoom['kind']) => (lv?.rooms ?? []).some((r) => r.kind === k);
  const cellars = $derived((lv?.rooms ?? []).filter((r) => r.kind === 'cellar'));
  const removed = $derived((lv?.garages ?? []).reduce((s, g) => s + g.displaced, 0));
  const ramps = $derived((lv?.garages ?? []).flatMap((g) => (g.ramp ? [g.ramp] : [])));
  // Dok. 96 Stufe 2: Stützen des Gewerbe-EG laufen durch die Tiefgarage; Stellplätze, die eine Stütze berühren
  const egColumns = $derived(building && !overview && lv?.garages.length ? (groundFloorOf(building, ws.objects, effectivePlans(building))?.blocks.flatMap((b) => b.columns) ?? []) : []);
  const clashes = $derived(egColumns.length ? garageColumnClashes(egColumns, (lv?.garages ?? []).flatMap((g) => g.spots)) : 0);
  /** Rampenpfeil: von der Mitte der Einfahrtskante (Punkte 0–1) zur Gegenkante */
  const rampArrow = (r: Ring) => {
    if (r.length !== 4) return null;
    const a = rot((r[0][0] + r[1][0]) / 2, (r[0][1] + r[1][1]) / 2);
    const b = rot((r[2][0] + r[3][0]) / 2, (r[2][1] + r[3][1]) / 2);
    return { a, b };
  };

  let svgEl: SVGSVGElement | undefined = $state();
  const label = $derived(floorName(plan.floor));
  function exportSvg() {
    if (!svgEl) return;
    const clone = svgEl.cloneNode(true) as SVGSVGElement;
    clone.setAttribute('xmlns', 'http://www.w3.org/2000/svg');
    const blob = new Blob([new XMLSerializer().serializeToString(clone)], { type: 'image/svg+xml' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `${(building ? objectLabel(building) : 'plan').replace(/[^\w-]+/g, '_')}_${label.replace(/\W+/g, '')}.svg`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  }
  function exportDxf() {
    if (!building) return;
    downloadBlob(new Blob([floorPlanDXF(building, 'all', (x) => t(x))], { type: 'application/dxf' }), `${safeName(objectLabel(building))}-${safeName(t('Floor plans'))}.dxf`);
  }
</script>

{#if (building || overview) && lv}
  <section class="sheet" class:with-panel={ws.panelOpen} class:with-inspector={!!ws.selected} aria-label={t('Basement plan')}>
    <header class="bar">
      <Icon name="basement" size={16} />
      <span class="title">{building ? objectLabel(building) : t('All houses')}</span>
      <span class="floor">{label}</span>
      <span class="mode">{t('Simplified basement plan')}</span>
      <span class="spacer"></span>
      <span class="legend">
        {#if cellars.length}<span class="lg"><svg width="14" height="12" aria-hidden="true"><rect x="1" y="1" width="12" height="10" fill={FILL.cellar} stroke={PAL.graphite75} /></svg>{t('Cellar')}</span>{/if}
        {#if has('airlock')}<span class="lg"><svg width="14" height="12" aria-hidden="true"><rect x="1" y="1" width="12" height="10" fill={FILL.airlock} stroke={PAL.graphite75} /></svg>{t('Safety airlock')}</span>{/if}
        {#if has('utility') || has('technical') || HH_TECH.some(has)}<span class="lg"><svg width="14" height="12" aria-hidden="true"><rect x="1" y="1" width="12" height="10" fill={FILL.technical} stroke={PAL.graphite75} /></svg>{t('Plant room')}</span>{/if}
        {#if has('bike')}<span class="lg"><svg width="14" height="12" aria-hidden="true"><rect x="1" y="1" width="12" height="10" fill={FILL.bike} stroke={PAL.graphite75} /></svg>{t('Bicycle room')}</span>{/if}
        {#if has('waste') || has('storage') || has('installation')}<span class="lg"><svg width="14" height="12" aria-hidden="true"><rect x="1" y="1" width="12" height="10" fill={FILL.storage} stroke={PAL.graphite75} /></svg>{t('Ancillary room')}</span>{/if}
        {#if lv.garages.length}<span class="lg"><svg width="14" height="12" aria-hidden="true"><rect x="1" y="1" width="12" height="10" fill={PAL.white} stroke={PAL.graphite50} /></svg>{t('Parking space')}</span>{/if}
        <span class="lg"><svg width="18" height="12" aria-hidden="true"><path d="M1 6H17" stroke={PAL.graphite100} stroke-width="1.2" stroke-dasharray="4 2" /></svg>{t('Building above')}</span>
      </span>
      <IconButton size="small" icon="download" label={t('Export floor as SVG')} placement="bottom" onclick={exportSvg} />
      <IconButton size="small" icon="cad" label={t('Export all floors as DXF (CAD)')} placement="bottom" onclick={exportDxf} />
      <IconButton size="small" icon="cube" label={t('Show 3D model')} placement="bottom" onclick={() => plan.setSheet(false)} />
    </header>
    <!-- Planfläche bleibt Papier: auch im dunklen Modus hell (Farbkonzept B) -->
    <div class="canvas" data-theme="light">
      <svg bind:this={svgEl} viewBox={vb} preserveAspectRatio="xMidYMid meet" role="img" aria-label={`${t('Basement plan')} ${label}`} font-family="Geist Variable, Geist, sans-serif">
        <defs>
          <pattern id="ug-core-hatch" width="0.6" height="0.6" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
            <rect width="0.6" height="0.6" fill={PAL.fog50} />
            <line x1="0" y1="0" x2="0" y2="0.6" stroke={PAL.graphite50} stroke-width="0.12" />
          </pattern>
        </defs>
        <!-- Umriss des Untergeschosses -->
        <path d={rp(lv.outline)} fill={PAL.white} fill-rule="evenodd" stroke={PAL.graphite100} stroke-width="1.6" vector-effect="non-scaling-stroke" />
        <!-- Tiefgarage: Stellplätze und Rampe aus der Engine (garageLayout) -->
        {#each lv.garages as g (g.id)}
          {#each g.aisles as r, i (i)}
            <path d={d(r)} fill="none" stroke={PAL.fog75} stroke-width="0.6" stroke-dasharray="3 3" vector-effect="non-scaling-stroke" />
          {/each}
          {#each g.spots as s, i (i)}
            <path d={d(s)} fill="none" stroke={PAL.graphite50} stroke-width="0.7" vector-effect="non-scaling-stroke" />
          {/each}
        {/each}
        {#each ramps as r, i (i)}
          {@const ar = rampArrow(r)}
          {@const c = centroid(r)}
          <path d={d(r)} fill={PAL.fog10} stroke={PAL.graphite75} stroke-width="0.8" vector-effect="non-scaling-stroke" />
          {#if ar}
            <line x1={ar.a[0]} y1={ar.a[1]} x2={ar.b[0]} y2={ar.b[1]} stroke={PAL.graphite75} stroke-width="0.8" vector-effect="non-scaling-stroke" marker-end="url(#ug-arrow)" />
          {/if}
          <text x={c[0]} y={c[1]} font-size={fs * 0.7} text-anchor="middle" fill={PAL.graphite100} paint-order="stroke" stroke={PAL.fog10} stroke-width={fs * 0.25}>{t('Ramp')}</text>
        {/each}
        <!-- Nebenräume: Kellergang, Kellerabteile, Technik, Fahrradraum -->
        {#each lv.rooms as r, i (i)}
          <path d={d(r.ring)} fill={FILL[r.kind]} stroke={r.kind === 'corridor' ? 'none' : PAL.graphite75} stroke-width={r.kind === 'cellarRoom' ? 1.2 : 0.7} vector-effect="non-scaling-stroke" />
        {/each}
        {#each cellars as r, i (i)}
          {@const c = centroid(r.ring)}
          {#if fits(String(r.no), fs * 0.5, r.ring)}
            <text x={c[0]} y={c[1] + fs * 0.18} font-size={fs * 0.5} text-anchor="middle" fill={PAL.graphite75}>{r.no}</text>
          {/if}
        {/each}
        {#each named as r, i (i)}
          {@const c = centroid(r.ring)}
          {@const name = t(r.label)}
          {@const area = `${formatNumber(r.area, 1)} m²`}
          {#if fits(name, fs * 0.62, r.ring, 2)}
            <text x={c[0]} y={c[1] - fs * 0.1} font-size={fs * 0.62} text-anchor="middle" fill={PAL.graphite100}>{name}</text>
            <text x={c[0]} y={c[1] + fs * 0.62} font-size={fs * 0.54} text-anchor="middle" fill={PAL.graphite75}>{area}</text>
          {:else if fits(area, fs * 0.5, r.ring)}
            <text x={c[0]} y={c[1] + fs * 0.18} font-size={fs * 0.5} text-anchor="middle" fill={PAL.graphite75}><title>{name}</title>{area}</text>
          {/if}
        {/each}
        <!-- Stützen des Gewerbe-EG (Dok. 96) -->
        {#each egColumns as c, i (i)}
          <path d={d(c)} fill={PAL.graphite100} stroke="none"><title>{t('Column')}</title></path>
        {/each}
        <!-- Gebäude darüber -->
        <path d={rp(lv.above)} fill="none" stroke={PAL.graphite100} stroke-width="1" stroke-dasharray="6 4" vector-effect="non-scaling-stroke" pointer-events="none" />
        <!-- Kerne aus den Obergeschossen (gleiche Lage), Treppe/Aufzug/Schächte aus dem detaillierten Grundriss -->
        {#each lv.otherCores as r, i (i)}
          <path d={d(r)} fill="url(#ug-core-hatch)" fill-opacity="0.6" stroke={PAL.graphite75} stroke-width="0.8" vector-effect="non-scaling-stroke" />
        {/each}
        {#each lv.cores as r, i (i)}
          <path d={d(r)} fill="url(#ug-core-hatch)" stroke={PAL.graphite100} stroke-width="1.2" vector-effect="non-scaling-stroke" />
        {/each}
        {#each lv.stairs as r, i (i)}
          <path d={d(r)} fill="none" stroke={PAL.graphite100} stroke-width="0.8" vector-effect="non-scaling-stroke" />
        {/each}
        {#each lv.lifts as r, i (i)}
          <path d={d(r)} fill={PAL.white} stroke={PAL.graphite100} stroke-width="0.8" vector-effect="non-scaling-stroke" />
        {/each}
        {#each lv.shafts as r, i (i)}
          <path d={d(r)} fill={PAL.graphite100} fill-opacity="0.18" stroke={PAL.graphite100} stroke-width="0.6" vector-effect="non-scaling-stroke" />
        {/each}
        <defs>
          <marker id="ug-arrow" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse">
            <path d="M0 0 10 5 0 10Z" fill={PAL.graphite75} />
          </marker>
        </defs>
        <g transform="translate({box.minX} {box.maxY + 1.8})">
          <rect width="5" height="0.35" fill={PAL.graphite100} />
          <rect x="5" width="5" height="0.35" fill="none" stroke={PAL.graphite100} stroke-width="0.08" />
          <text x="0" y="1.4" font-size={fs * 0.65} fill={PAL.graphite75}>0</text>
          <text x="10" y="1.4" font-size={fs * 0.65} fill={PAL.graphite75} text-anchor="middle">10 m</text>
        </g>
      </svg>
      <div class="north" title={t('North')} aria-label={t('North')}>
        <svg viewBox="0 0 24 24" width="30" height="30" style:transform="rotate({north}deg)" aria-hidden="true">
          <path d="M12 3 17.5 19 12 15.6 6.5 19Z" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linejoin="round" />
          <path d="M12 3 12 15.6 6.5 19Z" fill="currentColor" />
        </svg>
        <span>N</span>
      </div>
    </div>
    <footer class="note">
      {t('Simplified, rule-based basement plan: cores carried down from the upper floors, parking from the garage layout, one cellar compartment of {a} m² per apartment (house rule), plant and bicycle rooms. Not calculated by the floor plan generator.', { a: formatNumber(bp?.cellars.areaEach ?? 4, 1) })}
      {#if clashes}<span class="warn">{t('{n} parking spaces touch a column of the commercial ground floor – align the garage rows with the {a} m grid.', { n: clashes, a: '7,50' })}</span>{/if}
      {#if removed}<span class="warn">{t('{n} parking spaces of the garage layout give way to the cellar zone here.', { n: removed })}</span>{/if}
    </footer>
  </section>
{/if}

<style>
  /* Blatt füllt die Szene ganz wie PlanSheet (Nutzer 30.11.) */
  .sheet {
    position: absolute;
    top: 0;
    right: 0;
    bottom: 0;
    left: 0;
    z-index: 19;
    display: flex;
    flex-direction: column;
    overflow: hidden;
    background: var(--white);
    border-left: 1px solid var(--hairline);
  }
  .sheet:not(.with-panel) {
    top: 52px;
  }
  .sheet.with-panel {
    left: var(--ws-left, var(--ws-panel-w));
  }
  .sheet.with-inspector {
    right: 272px;
  }
  .bar {
    display: flex;
    align-items: center;
    gap: 8px;
    container-type: inline-size;
    white-space: nowrap;
    padding: 0 8px 0 16px;
    border-bottom: 1px solid var(--fog);
    background: var(--white);
    color: var(--tinte-2);
    min-height: 44px;
    flex: none;
  }
  .title {
    font-size: var(--fs-ui);
    font-weight: var(--p-gewicht-betont);
    color: var(--tinte);
  }
  .floor {
    font-size: var(--fs-ui);
    font-weight: var(--p-gewicht-betont);
    color: var(--tinte-2);
    font-variant-numeric: tabular-nums;
  }
  .mode {
    font-size: var(--fs-wert);
    color: var(--tinte-2);
  }
  .spacer {
    flex: 1;
  }
  .legend {
    display: flex;
    gap: 12px;
    margin-right: 8px;
    min-width: 0;
    overflow: hidden;
    font-size: var(--ui-fs-1);
    color: var(--tinte-2);
  }
  .lg {
    display: inline-flex;
    align-items: center;
    gap: 4px;
  }
  .canvas {
    flex: 1;
    min-height: 0;
    position: relative;
    padding: 16px;
    background: var(--flaeche-plan);
  }
  .canvas svg {
    width: 100%;
    height: 100%;
    display: block;
  }
  .north {
    position: absolute;
    top: 14px;
    right: 16px;
    display: grid;
    justify-items: center;
    color: var(--tinte-2);
    font: var(--p-gewicht-betont) var(--p-schrift-11)/1 var(--font-family-mono);
    pointer-events: none;
  }
  .note {
    font-size: var(--fs-wert);
    line-height: var(--p-zeile-klein);
    color: var(--tinte-2);
    padding: 12px 16px;
    border-top: 1px solid var(--linie);
    background: var(--white);
    flex: none;
  }
  .warn {
    margin-left: 4px;
    color: var(--ui-warn);
  }
  @container (max-width: 640px) {
    .legend,
    .mode {
      display: none;
    }
  }
</style>
