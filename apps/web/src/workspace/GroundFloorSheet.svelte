<script lang="ts">
  import { PAL } from '../lib/palette.gen';
  // Plan-Blatt des Erdgeschosses mit Gewerbe (Dok. 96 Stufe 1, Nutzer 30.11.2026). Nur Anzeige: regelbasiert aus dem
  // Regelgeschoss (lib/workspace/groundFloorPlan.ts) – Kerne, Eingangsband mit Foyer, Briefkästen und Nebenräumen, offene
  // Gewerbeflächen, Stützenraster mit Achsen und Abfangträgern. Gleiche Blattsprache wie das UG-Blatt.
  import Icon from '../components/ui/Icon.svelte';
  import IconButton from '../components/ui/IconButton.svelte';
  import { getWorkspace } from '../lib/workspace/context';
  import { objectLabel } from '../lib/workspace/factory';
  import { plan } from '../lib/workspace/planState.svelte';
  import { effectivePlans } from '../lib/workspace/effectivePlans.svelte';
  import { detailedPlans } from '../lib/workspace/detailedPlans.svelte';
  import { groundFloorOf } from '../lib/workspace/groundFloorOf';
  import type { GroundRoom } from '../lib/workspace/groundFloorPlan';
  import { floorName } from '../lib/workspace/floorName';
  import type { Ring } from '../lib/workspace/floorPlan';
  import { sheetAngle } from '../lib/workspace/planOrientation';
  import { sheetFrame } from '../lib/workspace/sheetFrame';
  import { formatNumber } from '../lib/util/math';
  import { rotationToRad } from '../lib/util/geo';
  import type { BuildingObject } from '../lib/types';
  import { t } from '../lib/i18n/index.svelte';

  const ws = getWorkspace();
  const building = $derived(ws.objects.find((o) => o.id === plan.buildingId && o.type === 'building') as BuildingObject | undefined);
  const land = $derived(detailedPlans.overrides.state === 'MBO' ? null : (detailedPlans.overrides.state ?? detailedPlans.law?.land ?? null));
  const gp = $derived(building ? groundFloorOf(building, ws.objects, effectivePlans(building), land) : null);
  const blocks = $derived(gp?.blocks ?? []);
  const rings = $derived(blocks.map((b) => b.outline));

  const frame = $derived(building ? sheetFrame(building, ws.objects) : null);
  const ang = $derived(building && rings.length ? sheetAngle(frame?.angleRing ?? rings[0], building.transformation.rotation) : 0);
  const rot = (x: number, y: number): [number, number] => {
    const c = Math.cos(-ang), s = Math.sin(-ang);
    return [x * c - y * s, -(x * s + y * c)];
  };
  const d = (r: Ring) => r.map(([x, y], i) => { const [X, Y] = rot(x, y); return `${i ? 'L' : 'M'}${X.toFixed(2)} ${Y.toFixed(2)}`; }).join(' ') + 'Z';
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
    for (const r of frame?.rings.length ? frame.rings : rings)
      for (const [x, y] of r) {
        const [X, Y] = rot(x, y);
        minX = Math.min(minX, X); minY = Math.min(minY, Y); maxX = Math.max(maxX, X); maxY = Math.max(maxY, Y);
      }
    return { minX, minY, maxX, maxY };
  });
  const base = $derived.by(() => {
    if (!Number.isFinite(box.minX)) return { x: 0, y: 0, w: 10, h: 10 };
    const pad = Math.max(box.maxX - box.minX, box.maxY - box.minY) * 0.06 + 2.5;
    return { x: box.minX - pad, y: box.minY - pad, w: box.maxX - box.minX + 2 * pad, h: box.maxY - box.minY + 2 * pad + 3 };
  });
  const vb = $derived(`${base.x} ${base.y} ${base.w} ${base.h}`);
  const fs = $derived(Math.max(0.5, Math.min(1.2, (box.maxX - box.minX) / 40)));
  const fits = (text: string, size: number, r: Ring, lines = 1) => {
    const [w, h] = span(r);
    return text.length * size * 0.54 + size * 0.4 <= w && lines * size * 1.3 <= h;
  };
  const north = $derived.by(() => {
    if (!building) return 0;
    const r = -rotationToRad(building.transformation.rotation);
    const [X, Y] = rot(-Math.sin(r), Math.cos(r));
    return (Math.atan2(X, -Y) * 180) / Math.PI;
  });

  const FILL: Record<GroundRoom['kind'], string> = { foyer: PAL.fog10, waste: PAL.fog25, pram: PAL.frost25, bike: PAL.frost50, utility: PAL.frost50, technical: PAL.frost50, storage: PAL.frost25, commercial: PAL.white, sanitary: PAL.fog25 };
  const roomName = (r: GroundRoom) => (r.kind === 'commercial' ? `${t('Commercial unit')} ${r.no ?? ''}`.trim() : t(r.label));
  const has = (k: GroundRoom['kind']) => blocks.some((b) => b.rooms.some((r) => r.kind === k));
  const label = $derived(floorName(plan.floor));
  let svgEl: SVGSVGElement | undefined = $state();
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
</script>

{#if building && gp}
  <section class="sheet" class:with-panel={ws.panelOpen} class:with-inspector={!!ws.selected} aria-label={t('Ground floor plan')}>
    <header class="bar">
      <Icon name="step-plans" size={16} />
      <span class="title">{objectLabel(building)}</span>
      <span class="floor">{label}</span>
      <span class="mode">{t('Ground floor with commercial use')}</span>
      <span class="spacer"></span>
      <span class="legend">
        <span class="lg"><svg width="14" height="12" aria-hidden="true"><rect x="1" y="1" width="12" height="10" fill={FILL.commercial} stroke={PAL.graphite75} /></svg>{t('Commercial unit')}</span>
        <span class="lg"><svg width="14" height="12" aria-hidden="true"><rect x="1" y="1" width="12" height="10" fill={FILL.foyer} stroke={PAL.graphite75} /></svg>{t('Entrance hall')}</span>
        {#if has('utility') || has('technical') || has('bike') || has('pram') || has('storage')}<span class="lg"><svg width="14" height="12" aria-hidden="true"><rect x="1" y="1" width="12" height="10" fill={FILL.bike} stroke={PAL.graphite75} /></svg>{t('Ancillary room')}</span>{/if}
        <span class="lg"><svg width="12" height="12" aria-hidden="true"><rect x="3" y="3" width="6" height="6" fill={PAL.graphite100} /></svg>{t('Column')}</span>
        {#if gp.beams}<span class="lg"><svg width="18" height="12" aria-hidden="true"><path d="M1 6H17" stroke={PAL.sunrise100} stroke-width="2.4" stroke-dasharray="5 2" /></svg>{t('Transfer beam')}</span>{/if}
      </span>
      <IconButton size="small" icon="download" label={t('Export floor as SVG')} placement="bottom" onclick={exportSvg} />
      <IconButton size="small" icon="cube" label={t('Show 3D model')} placement="bottom" onclick={() => plan.setSheet(false)} />
    </header>
    <div class="canvas" data-theme="light">
      <svg bind:this={svgEl} viewBox={vb} preserveAspectRatio="xMidYMid meet" role="img" aria-label={`${t('Ground floor plan')} ${label}`} font-family="Geist Variable, Geist, sans-serif">
        <defs>
          <pattern id="eg-core-hatch" width="0.6" height="0.6" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
            <rect width="0.6" height="0.6" fill={PAL.fog50} />
            <line x1="0" y1="0" x2="0" y2="0.6" stroke={PAL.graphite50} stroke-width="0.12" />
          </pattern>
        </defs>
        {#each blocks as b, bi (bi)}
          <!-- Achsen (quer: Zahlen, längs: Buchstaben) -->
          {#each b.axes as ax, i (i)}
            {@const a = rot(ax.a[0], ax.a[1])}
            {@const e = rot(ax.b[0], ax.b[1])}
            <line x1={a[0]} y1={a[1]} x2={e[0]} y2={e[1]} stroke={PAL.graphite50} stroke-width="0.6" stroke-dasharray="8 3 1 3" vector-effect="non-scaling-stroke" />
            <circle cx={a[0]} cy={a[1]} r={fs * 0.55} fill={PAL.white} stroke={PAL.graphite75} stroke-width="0.7" vector-effect="non-scaling-stroke" />
            <text x={a[0]} y={a[1] + fs * 0.2} font-size={fs * 0.55} text-anchor="middle" fill={PAL.graphite100}>{ax.label}</text>
          {/each}
          <path d={d(b.outline)} fill={PAL.white} stroke={PAL.graphite100} stroke-width="1.6" vector-effect="non-scaling-stroke" />
          {#each b.rooms as r, i (i)}
            <path d={d(r.ring)} fill={FILL[r.kind]} stroke={PAL.graphite75} stroke-width={r.kind === 'commercial' ? 1.1 : 0.7} vector-effect="non-scaling-stroke" />
          {/each}
          {#each b.rooms.filter((r) => r.kind !== 'sanitary') as r, i (i)}
            {@const c = centroid(r.ring)}
            {@const name = roomName(r)}
            {@const area = `${formatNumber(r.area, 1)} m²`}
            {#if fits(name, fs * 0.62, r.ring, 2)}
              <text x={c[0]} y={c[1] - fs * 0.1} font-size={fs * 0.62} text-anchor="middle" fill={PAL.graphite100}>{name}</text>
              <text x={c[0]} y={c[1] + fs * 0.62} font-size={fs * 0.54} text-anchor="middle" fill={PAL.graphite75}>{area}</text>
            {:else if fits(area, fs * 0.5, r.ring)}
              <text x={c[0]} y={c[1] + fs * 0.18} font-size={fs * 0.5} text-anchor="middle" fill={PAL.graphite75}><title>{name}</title>{area}</text>
            {/if}
          {/each}
          {#each b.rooms.filter((r) => r.kind === 'sanitary') as r, i (i)}
            {@const c = centroid(r.ring)}
            {#if fits('WC', fs * 0.5, r.ring)}<text x={c[0]} y={c[1] + fs * 0.18} font-size={fs * 0.5} text-anchor="middle" fill={PAL.graphite75}><title>{t(r.label)}</title>WC</text>{/if}
          {/each}
          {#each b.mailboxes as m, i (i)}
            <path d={d(m.ring)} fill={PAL.graphite50} stroke={PAL.graphite100} stroke-width="0.6" vector-effect="non-scaling-stroke"><title>{t('Mailboxes')}: {m.columns * 5}</title></path>
          {/each}
          <!-- Kerne aus dem Regelgeschoss -->
          {#each b.stairs as r, i (i)}
            <path d={d(r)} fill="url(#eg-core-hatch)" stroke={PAL.graphite100} stroke-width="1" vector-effect="non-scaling-stroke" />
          {/each}
          {#each b.landings as r, i (i)}
            <path d={d(r)} fill={PAL.fog25} stroke={PAL.graphite100} stroke-width="0.8" vector-effect="non-scaling-stroke" />
          {/each}
          {#each b.lifts as r, i (i)}
            <path d={d(r)} fill={PAL.white} stroke={PAL.graphite100} stroke-width="0.8" vector-effect="non-scaling-stroke" />
          {/each}
          {#each b.shafts as r, i (i)}
            <path d={d(r)} fill={PAL.graphite100} fill-opacity="0.18" stroke={PAL.graphite100} stroke-width="0.6" vector-effect="non-scaling-stroke" />
          {/each}
          {#each b.beams as bm, i (i)}
            {@const a = rot(bm.a[0], bm.a[1])}
            {@const e = rot(bm.b[0], bm.b[1])}
            <line x1={a[0]} y1={a[1]} x2={e[0]} y2={e[1]} stroke={PAL.sunrise100} stroke-width="2.4" stroke-dasharray="5 2" vector-effect="non-scaling-stroke"><title>{t('Transfer beam under a load-bearing wall above')}</title></line>
          {/each}
          {#each b.columns as r, i (i)}
            <path d={d(r)} fill={PAL.graphite100} stroke="none" />
          {/each}
          {#each b.doors as dr, i (i)}
            {@const a = rot(dr.a[0], dr.a[1])}
            {@const e = rot(dr.b[0], dr.b[1])}
            <line x1={a[0]} y1={a[1]} x2={e[0]} y2={e[1]} stroke={dr.kind === 'shop' ? PAL.frost100 : PAL.white} stroke-width="3.2" vector-effect="non-scaling-stroke" />
            {#if dr.kind === 'house'}
              {@const m = [(a[0] + e[0]) / 2, (a[1] + e[1]) / 2]}
              <circle cx={m[0]} cy={m[1]} r={fs * 0.28} fill={PAL.graphite100}><title>{t('House entrance')}</title></circle>
            {/if}
          {/each}
        {/each}
        <g transform="translate({box.minX} {box.maxY + 2.6})">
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
      {t('Ground floor derived from the standard floor: cores carried down, entrance with mailboxes and ancillary rooms next to each core, the rest open commercial space. Column grid {a} m (three parking spaces below, two facade bays above); walls above that are not on an axis are carried by transfer beams. Not calculated by the floor plan generator.', { a: formatNumber(gp.axis, 2) })}
      {#if gp.unplacedM2 > 0.5}<span class="warn">{t('{a} m² of ancillary rooms find no space in the entrance zones.', { a: formatNumber(gp.unplacedM2, 0) })}</span>{/if}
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
  /* links beginnt das Blatt hinter allem, was die Szene links belegt (Panel, Fassaden-Panel; --ws-left misst Workspace) */
  .sheet {
    left: var(--ws-left, 0px);
  }
  .sheet.with-inspector {
    right: var(--ws-right, 272px);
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
