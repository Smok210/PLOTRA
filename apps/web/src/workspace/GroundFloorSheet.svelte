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
  import { garageRampPartsOf } from '../lib/workspace/basementPlan';
  import { bendLength, bendTicks, rampCoverFrom, rampSections } from '../lib/workspace/rampCover';
  import { RAMP_SLOPE } from '@plotra/engine/garage';
  import type { GroundRoom } from '../lib/workspace/groundFloorPlan';
  import { floorName } from '../lib/workspace/floorName';
  import type { Ring } from '../lib/workspace/floorPlan';
  import { sheetAngle } from '../lib/workspace/planOrientation';
  import { sheetFrame } from '../lib/workspace/sheetFrame';
  import { formatNumber } from '../lib/util/math';
  import { rotationToRad } from '../lib/util/geo';
  import type { BuildingObject } from '../lib/types';
  import { t } from '../lib/i18n/index.svelte';
  import { untrack } from 'svelte';
  import { PanZoom } from '../lib/workspace/panZoom.svelte';
  import SheetViewControls from './SheetViewControls.svelte';
  import { outerWallThickness } from '../lib/workspace/outerWall';
  import { extractFloor, pointInRing, unitFloors } from '../lib/workspace/floorPlan';
  import { localOf, worldOf } from '@plotra/engine/basement';
  import { normalizeContextBuildings } from '../lib/scene/contextData';
  import type { ZoneObject } from '../lib/types';
  import { groundFloorDrawing } from '../lib/workspace/groundFloorDraw';
  import type { PmDoor, PmWindow } from '../lib/workspace/planModelDraw';
  import type { PtM } from '../lib/workspace/floorPlanDto';
  import { roomLabelBaselines, roomLabelLayout } from '../lib/workspace/planRoomLabel';
  import Toggle from '../components/ui/Toggle.svelte';
  import PlanCoreShapes from './PlanCoreShapes.svelte';

  const ws = getWorkspace();
  const building = $derived(ws.objects.find((o) => o.id === plan.buildingId && o.type === 'building') as BuildingObject | undefined);
  const land = $derived(detailedPlans.overrides.state === 'MBO' ? null : (detailedPlans.overrides.state ?? detailedPlans.law?.land ?? null));
  const plans = $derived(building ? effectivePlans(building) : []);
  const gp = $derived(building ? groundFloorOf(building, ws.objects, plans, land) : null);  const blocks = $derived(gp?.blocks ?? []);
  const rings = $derived(blocks.map((b) => b.outline));
  // Außenwände wie in den Obergeschossen (Nutzer 04.12.2026): Stärke aus den Grundrissen darüber, Abschnitte zu einem Haus vereint
  const wallT = $derived(building ? outerWallThickness(effectivePlans(building)) : 0.3);
  /**
   * Zeichnung wie die Obergeschosse (Nutzer 08.12.2026): Kern, Kernwände und Fenster aus dem Grundriss darüber, Wände weiß mit Kontur
   * (tragend kräftig, leicht fein), Türen mit Blatt und Aufschlag (lib/workspace/groundFloorDraw.ts)
   */
  const drw = $derived(gp ? groundFloorDrawing(gp, plans, wallT) : null);
  const rp = (rs: Ring[]) => rs.map((r) => d(r)).join(' ');
  const mp = (m: Ring[][]) => m.map((pg) => rp(pg)).join(' ');
  const P = (p: PtM) => rot(p.x, p.y);
  const seg = (a: PtM, b: PtM) => { const [x1, y1] = P(a), [x2, y2] = P(b); return `M${x1.toFixed(3)} ${y1.toFixed(3)}L${x2.toFixed(3)} ${y2.toFixed(3)}`; };
  const pd = (ring: readonly PtM[]) => d(ring.map((p) => [p.x, p.y] as [number, number]));
  /** Türbogen um die Angel vom Blattende zur geschlossenen Lage (wie DetailedPlanLayer) */
  const doorArc = (dr: PmDoor) => {
    const [hx, hy] = P(dr.hinge), [lx, ly] = P(dr.leafEnd), [cx, cy] = P(dr.closedEnd);
    const r = Math.hypot(lx - hx, ly - hy);
    const sweep = (lx - hx) * (cy - hy) - (ly - hy) * (cx - hx) > 0 ? 1 : 0;
    return `M${lx.toFixed(3)} ${ly.toFixed(3)}A${r.toFixed(3)} ${r.toFixed(3)} 0 0 ${sweep} ${cx.toFixed(3)} ${cy.toFixed(3)}`;
  };
  const winKey = (w: PmWindow, i: number) => `${w.id}:${i}`;

  const frame = $derived(building ? sheetFrame(building, ws.objects) : null);
  /**
   * Rampen der Tiefgarage (Nutzer 05.12.2026): offene Rampe neben dem Haus mit Gefällestrichen je Meter und Pfeil abwärts; eine
   * Rampe unter dem Haus (Tor in der Außenwand) gestrichelt, sie liegt unter der Decke des EG.
   */
  const ramps = $derived.by(() => {
    if (!building) return [];
    return garageRampPartsOf(building, ws.objects).map(({ ramp: r, bend }) => {
      const mid = (p: [number, number], q: [number, number]): [number, number] => [(p[0] + q[0]) / 2, (p[1] + q[1]) / 2];
      const top = mid(r[0] as [number, number], r[1] as [number, number]), low = mid(r[2] as [number, number], r[3] as [number, number]);
      const L = Math.hypot(low[0] - top[0], low[1] - top[1]) || 1;
      const u: [number, number] = [(low[0] - top[0]) / L, (low[1] - top[1]) / L];
      // offen bis zum Deckenbeginn (rampCover.ts: lichte Höhe 2,10 m + Decke 0,45 m), dahinter unter dem Haus überbaut (Nutzer 13.12.2026)
      // gebogene Rampe: der Bogen liegt vor dem geraden Stück und bleibt offen, die Decke beginnt entsprechend früher im geraden Stück
      const sec = rampSections(r, 1 / RAMP_SLOPE, Math.max(0, rampCoverFrom() - (bend ? bendLength(bend) : 0)));
      const lowCov = sec.covered ? mid(sec.covered[2] as [number, number], sec.covered[3] as [number, number]) : null;
      const under = !!sec.covered && rings.some((o) => pointInRing(mid(sec.cut![0] as [number, number], lowCov!), o));
      const openL = under ? Math.hypot(sec.cut![0][0] - r[0][0], sec.cut![0][1] - r[0][1]) : L;
      const ticks: [Ring[number], Ring[number]][] = [];
      for (let k = 1; k < openL; k += 1) ticks.push([[r[0][0] + u[0] * k, r[0][1] + u[1] * k], [r[1][0] + u[0] * k, r[1][1] + u[1] * k]]);
      const arrow: Ring = [top, [top[0] + u[0] * Math.min(L - 1, 6), top[1] + u[1] * Math.min(L - 1, 6)]];
      return { bend, bendTicks: bend ? bendTicks(bend) : [], ring: under ? sec.open : r, coveredRing: under ? sec.covered : null, cut: under ? sec.cut : null, ticks, arrow, label: under ? mid(top, mid(sec.cut![0] as [number, number], sec.cut![1] as [number, number])) : mid(top, low), coverLabel: under ? mid(mid(sec.cut![0] as [number, number], sec.cut![1] as [number, number]), lowCov!) : null };
    });
  });
  // Grundstück und Umgebung (Nutzer 04.12.2026): Grundstücksgrenze, Nachbargebäude (Kontext) und die anderen Häuser des Entwurfs,
  // gebäudelokal wie der Plan
  const toLocal = $derived(building ? localOf(building as never) : null);
  const site = $derived.by((): Ring[] => {
    if (!building || !toLocal) return [];
    const zones = ws.objects.filter((o): o is ZoneObject => o.type === 'zone');
    // Grundstück: Grundstücksgrenze, sonst die Baufläche (Projekte ohne eigene Grenze)
    const sb = zones.filter((z) => z.properties.type === 'site-boundary');
    const zs = sb.length ? sb : zones.filter((z) => z.properties.type === 'generative-zone');
    return zs.map((z) => { const w = worldOf(z as never); return z.footprint.polygon.map((p) => toLocal!(w(p))); });
  });
  const neighbours = $derived.by((): Ring[] => {
    if (!building || !toLocal) return [];
    const out: Ring[] = [];
    for (const o of ws.objects) {
      if (o.type !== 'building' || o.id === building.id) continue;
      const ob = o as BuildingObject;
      const f = unitFloors(ob)[0];
      const fl = f === undefined ? null : extractFloor(ob, f);
      if (!fl) continue;
      const w = worldOf(ob as never);
      for (const r of fl.outline) out.push(r.map(([x, y]) => toLocal!(w({ x, y }))));
    }
    return out;
  });
  const context = $derived.by((): Ring[] => {
    if (!building || !toLocal || !ws.referencePoint) return [];
    const list = normalizeContextBuildings(ws.contextBuildings.entities, ws.referencePoint);
    return list.filter((c) => !c.hidden && c.polygon.length >= 3).map((c) => c.polygon.map((p) => toLocal!(p)));
  });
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
  /** Beschriftungspunkt: Schwerpunkt, in L-förmigen Räumen (Laden um den Kern) der Punkt mit dem größten Abstand zu den Wänden */
  const labelAt = (r: Ring): [number, number] => {
    const edgeDist = (p: [number, number]) => {
      let m = Infinity;
      for (let i = 0; i < r.length; i++) {
        const a = r[i], b = r[(i + 1) % r.length];
        const dx = b[0] - a[0], dy = b[1] - a[1], l2 = dx * dx + dy * dy || 1;
        const t = Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / l2));
        m = Math.min(m, Math.hypot(p[0] - a[0] - dx * t, p[1] - a[1] - dy * t));
      }
      return m;
    };
    let a = 0, cx = 0, cy = 0;
    for (let i = 0; i < r.length; i++) {
      const [x0, y0] = r[i], [x1, y1] = r[(i + 1) % r.length], f = x0 * y1 - x1 * y0;
      a += f; cx += (x0 + x1) * f; cy += (y0 + y1) * f;
    }
    const c: [number, number] = a ? [cx / (3 * a), cy / (3 * a)] : [r[0][0], r[0][1]];
    if (pointInRing(c, r) && edgeDist(c) >= 1.5) return rot(c[0], c[1]);
    const xs = r.map((p) => p[0]), ys = r.map((p) => p[1]);
    const x0 = Math.min(...xs), x1 = Math.max(...xs), y0 = Math.min(...ys), y1 = Math.max(...ys);
    let best = c, bd = pointInRing(c, r) ? edgeDist(c) : -1;
    for (let i = 1; i < 24; i++)
      for (let j = 1; j < 24; j++) {
        const p: [number, number] = [x0 + ((x1 - x0) * i) / 24, y0 + ((y1 - y0) * j) / 24];
        if (!pointInRing(p, r)) continue;
        const d = edgeDist(p);
        if (d > bd + 0.05) { bd = d; best = p; }
      }
    return rot(best[0], best[1]);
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
    // derselbe Ausschnitt wie die Obergeschosse (sheetFrame): das Haus bleibt beim Geschosswechsel an seiner Stelle und im selben Maßstab
    for (const r of [...(frame?.rings ?? []), ...rings])
      for (const [x, y] of r) {
        const [X, Y] = rot(x, y);
        minX = Math.min(minX, X); minY = Math.min(minY, Y); maxX = Math.max(maxX, X); maxY = Math.max(maxY, Y);
      }
    return { minX, minY, maxX, maxY };
  });
  const base = $derived.by(() => {
    if (!Number.isFinite(box.minX)) return { x: 0, y: 0, w: 10, h: 10 };
    const pad = Math.max(box.maxX - box.minX, box.maxY - box.minY) * 0.05 + 1.5;
    return { x: box.minX - pad, y: box.minY - pad, w: box.maxX - box.minX + 2 * pad, h: box.maxY - box.minY + 2 * pad + 3 };
  });
  // Zoomen und Verschieben wie im Regelgeschoss (Nutzer 04.12.2026); der Export nimmt das ganze Blatt
  const pz = new PanZoom(() => base);
  const vb = $derived(pz.vb);
  const baseVb = $derived(`${base.x} ${base.y} ${base.w} ${base.h}`);
  // Ausschnitt wie im zuletzt gezeigten Geschoss (gleiches Blatt): kein Sprung beim Geschosswechsel (Nutzer 08.12.2026)
  $effect(() => {
    const k = baseVb;
    untrack(() => pz.restore(k));
  });
  $effect(() => {
    if (Number.isFinite(box.minX)) pz.save(baseVb);
  });
  // Schrift wächst beim Zoomen langsamer als der Plan (wie im Regelgeschoss)
  const fs = $derived(Math.max(0.5, Math.min(1.2, (box.maxX - box.minX) / 36)) / Math.pow(pz.zoom, 0.6));
  const fits = (text: string, size: number, r: Ring, lines = 1) => {
    const [w, h] = span(r);
    return text.length * size * 0.54 + size * 0.6 <= w && lines * size * 1.3 <= h;
  };
  const north = $derived.by(() => {
    if (!building) return 0;
    const r = -rotationToRad(building.transformation.rotation);
    const [X, Y] = rot(-Math.sin(r), Math.cos(r));
    return (Math.atan2(X, -Y) * 180) / Math.PI;
  });

  const FILL: Record<GroundRoom['kind'], string> = { foyer: PAL.fog10, waste: PAL.fog25, pram: PAL.frost25, bike: PAL.frost50, utility: PAL.frost50, technical: PAL.frost50, storage: PAL.frost25, commercial: PAL.white, sanitary: PAL.fog25, ramp: PAL.fog10 };
  const roomName = (r: GroundRoom) => (r.kind === 'commercial' ? `${t('Commercial unit')} ${r.no ?? ''}`.trim() : t(r.label));
  const has = (k: GroundRoom['kind']) => blocks.some((b) => b.rooms.some((r) => r.kind === k));
  const label = $derived(floorName(plan.floor));
  function exportSvg() {
    if (!pz.svg) return;
    const clone = pz.svg.cloneNode(true) as SVGSVGElement;
    clone.setAttribute('viewBox', baseVb);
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
      <!-- Raumfarben wie im Regelgeschoss: aus = Räume weiß (Nutzer 08.12.2026) -->
      <span class="room-colors"><Toggle checked={plan.layers.roomColors} label={t('Room colours')} onchange={(v) => plan.setRoomColors(v)} /></span>
      <span class="legend">
        {#if plan.layers.roomColors}
        <span class="lg"><svg width="14" height="12" aria-hidden="true"><rect x="1" y="1" width="12" height="10" fill={FILL.commercial} stroke={PAL.graphite50} /></svg>{t('Commercial unit')}</span>
        <span class="lg"><svg width="14" height="12" aria-hidden="true"><rect x="1" y="1" width="12" height="10" fill={FILL.foyer} stroke={PAL.graphite50} /></svg>{t('Entrance hall')}</span>
        {#if has('utility') || has('technical') || has('bike') || has('pram') || has('storage')}<span class="lg"><svg width="14" height="12" aria-hidden="true"><rect x="1" y="1" width="12" height="10" fill={FILL.bike} stroke={PAL.graphite50} /></svg>{t('Ancillary room')}</span>{/if}
        {/if}
        <span class="lg"><svg width="12" height="12" aria-hidden="true"><rect x="3" y="3" width="6" height="6" fill={PAL.graphite100} /></svg>{t('Column')}</span>
      </span>
      <IconButton size="small" icon="download" label={t('Export floor as SVG')} placement="bottom" onclick={exportSvg} />
      <IconButton size="small" icon="cube" label={t('Show 3D model')} placement="bottom" onclick={() => plan.setSheet(false)} />
    </header>
    <!-- svelte-ignore a11y_no_noninteractive_tabindex, a11y_no_noninteractive_element_interactions -->
    <div
      class="canvas"
      data-theme="light"
      class:dragging={pz.dragging}
      class:zoomed={pz.zoom > 1}
      bind:clientWidth={pz.canvasW}
      bind:clientHeight={pz.canvasH}
      role="application"
      aria-label={t('Floor plan, zoom with the mouse wheel, drag to move')}
      tabindex="0"
      use:pz.wheel
      onpointerdown={pz.down}
      onpointermove={pz.move}
      onpointerup={pz.up}
      onpointercancel={pz.up}
      ondblclick={pz.dbl}
      onkeydown={pz.key}
    >
      <svg bind:this={pz.svg} viewBox={vb} preserveAspectRatio="xMidYMid meet" role="img" aria-label={`${t('Ground floor plan')} ${label}`} font-family="Geist Variable, Geist, sans-serif">
        <defs>
          <pattern id="eg-core-hatch" width="0.6" height="0.6" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
            <!-- wie die Kerne im Regelgeschoss ohne Grundriss (PlanSheet core-hatch) -->
            <rect width="0.6" height="0.6" fill={PAL.fog25} />
            <line x1="0" y1="0" x2="0" y2="0.6" stroke={PAL.graphite25} stroke-width="0.12" />
          </pattern>
          <marker id="eg-ramp-arrow" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse">
            <path d="M0 0L10 5L0 10Z" fill={PAL.graphite100} />
          </marker>
        </defs>
        <!-- Umgebung: Nachbargebäude und die anderen Häuser, darüber die Grundstücksgrenze -->
        {#each context as r, i (i)}<path d={d(r)} fill={PAL.fog25} stroke={PAL.graphite50} stroke-width="0.6" vector-effect="non-scaling-stroke" />{/each}
        {#each neighbours as r, i (i)}<path d={d(r)} fill={PAL.fog10} stroke={PAL.graphite75} stroke-width="0.9" vector-effect="non-scaling-stroke" />{/each}
        {#each site as r, i (i)}<path d={d(r)} fill="none" stroke={PAL.graphite100} stroke-width="1.6" stroke-dasharray="10 3 2 3" vector-effect="non-scaling-stroke" />{/each}
        {#each blocks as b, bi (bi)}
          <path d={d(b.outline)} fill={PAL.white} stroke="none" />
          <!-- Räume wie im Regelgeschoss: weiß, mit „Raumfarben“ nach Raumart; feine Raumkante -->
          {#each b.rooms as r, i (i)}
            <path d={d(r.ring)} fill={plan.layers.roomColors ? FILL[r.kind] : PAL.white} stroke={PAL.graphite50} stroke-width="0.5" vector-effect="non-scaling-stroke" />
          {/each}
          {#each b.mailboxes as m, i (i)}
            <path d={d(m.ring)} fill={PAL.graphite50} stroke={PAL.graphite100} stroke-width="0.6" vector-effect="non-scaling-stroke"><title>{t('Mailboxes')}: {m.columns * 5}</title></path>
          {/each}
          <!-- Kerne ohne Bauteilmodell darüber: schraffiert wie im Regelgeschoss ohne Grundriss -->
          {#if !drw?.core.length}
            {#each [...b.stairs, ...b.lifts] as r, i (i)}
              <path d={d(r)} fill="url(#eg-core-hatch)" stroke={PAL.graphite100} stroke-width="1.2" vector-effect="non-scaling-stroke" />
            {/each}
          {/if}
          {#each b.columns as r, i (i)}
            <path d={d(r)} fill={PAL.white} stroke={PAL.graphite100} stroke-width="0.8" vector-effect="non-scaling-stroke" />
          {/each}
        {/each}
        <!-- Kerne aus dem Regelgeschoss: Treppe, Podest, Aufzug, Schacht wie oben gezeichnet -->
        {#if drw?.core.length}<PlanCoreShapes shapes={drw.core} tf={rot} {fs} labels />{/if}
        <!-- Rampe der Tiefgarage -->
        {#each ramps as rm, i (i)}
          {#if rm.bend}
            <path d={d(rm.bend)} fill={PAL.fog10} stroke={PAL.graphite100} stroke-width="1" vector-effect="non-scaling-stroke"><title>{t('Curved ramp')}</title></path>
            {#each rm.bendTicks as [p, q], k (k)}
              {@const a = rot(p[0], p[1])}
              {@const e = rot(q[0], q[1])}
              <line x1={a[0]} y1={a[1]} x2={e[0]} y2={e[1]} stroke={PAL.graphite50} stroke-width="0.5" vector-effect="non-scaling-stroke" />
            {/each}
          {/if}
          <path d={d(rm.ring)} fill={PAL.fog10} stroke={PAL.graphite100} stroke-width="1" vector-effect="non-scaling-stroke"><title>{t('Garage ramp')}</title></path>
          {#each rm.ticks as [p, q], k (k)}
            {@const a = rot(p[0], p[1])}
            {@const e = rot(q[0], q[1])}
            <line x1={a[0]} y1={a[1]} x2={e[0]} y2={e[1]} stroke={PAL.graphite50} stroke-width="0.5" vector-effect="non-scaling-stroke" />
          {/each}
          {#if rm.coveredRing && rm.cut && rm.coverLabel}
            <!-- überbauter Teil unter der EG-Decke: gestrichelt (verdeckte Kante), Deckenkante als kräftige Linie -->
            <path d={d(rm.coveredRing)} fill="none" stroke={PAL.graphite100} stroke-width="1" stroke-dasharray="6 3" vector-effect="non-scaling-stroke"><title>{t('Garage ramp below the ground-floor slab (clear height 2.10 m)')}</title></path>
            {@const k0 = rot(rm.cut[0][0], rm.cut[0][1])}
            {@const k1 = rot(rm.cut[1][0], rm.cut[1][1])}
            <line x1={k0[0]} y1={k0[1]} x2={k1[0]} y2={k1[1]} stroke={PAL.graphite100} stroke-width="1.6" vector-effect="non-scaling-stroke" />
            {@const cl = rot(rm.coverLabel[0], rm.coverLabel[1])}
            <text x={cl[0]} y={cl[1]} font-size={fs * 0.5} text-anchor="middle" fill={PAL.graphite50} paint-order="stroke" stroke={PAL.white} stroke-width={fs * 0.2}>{t('Ramp covered')}</text>
          {/if}
          {@const a0 = rot(rm.arrow[0][0], rm.arrow[0][1])}
          {@const a1 = rot(rm.arrow[1][0], rm.arrow[1][1])}
          <line x1={a0[0]} y1={a0[1]} x2={a1[0]} y2={a1[1]} stroke={PAL.graphite100} stroke-width="1.2" vector-effect="non-scaling-stroke" marker-end="url(#eg-ramp-arrow)" />
          {@const c = rot(rm.label[0], rm.label[1])}
          <text x={c[0]} y={c[1]} font-size={fs * 0.6} text-anchor="middle" fill={PAL.graphite100} paint-order="stroke" stroke={PAL.white} stroke-width={fs * 0.2}>{t('Garage ramp')}</text>
        {/each}
        {#if drw}
          <!-- Wände weiß mit Kontur wie im Regelgeschoss: erst alle Konturen (tragend kräftig, leicht fein), dann die Flächen weiß -->
          {#if drw.light.length}<path d={mp(drw.light)} fill="none" stroke={PAL.graphite100} stroke-width="1.1" stroke-linejoin="miter" stroke-miterlimit="2" vector-effect="non-scaling-stroke" />{/if}
          {#if drw.heavy.length}<path d={mp(drw.heavy)} fill="none" stroke={PAL.graphite100} stroke-width="1.6" stroke-linejoin="miter" stroke-miterlimit="2" vector-effect="non-scaling-stroke" />{/if}
          {#if drw.light.length}<path d={mp(drw.light)} fill={PAL.white} fill-rule="evenodd" stroke="none" />{/if}
          {#if drw.heavy.length}<path d={mp(drw.heavy)} fill={PAL.white} fill-rule="evenodd" stroke="none" />{/if}
          <!-- Fenster der Außenwand wie darüber -->
          {#each drw.windows as w, i (winKey(w, i))}
            {#if w.frame}<path d={pd(w.frame)} fill={PAL.white} stroke="none" />{/if}
            {#each w.lines as l, k (k)}<path d={seg(l[0], l[1])} fill="none" stroke={PAL.graphite100} stroke-width="0.6" vector-effect="non-scaling-stroke" />{/each}
          {/each}
          <!-- Türen mit Blatt und Aufschlag -->
          {#each drw.doors as dr, i (i)}
            {#if dr.sliding}
              <path d={seg(dr.sliding[0][0], dr.sliding[0][1])} fill="none" stroke={PAL.graphite100} stroke-width="0.8" vector-effect="non-scaling-stroke" />
              <path d={seg(dr.sliding[1][0], dr.sliding[1][1])} fill="none" stroke={PAL.graphite75} stroke-width="0.5" vector-effect="non-scaling-stroke" />
            {:else}
              <path d={seg(dr.hinge, dr.leafEnd)} fill="none" stroke={PAL.graphite100} stroke-width="0.8" vector-effect="non-scaling-stroke"><title>{t('Door')}</title></path>
              <path d={doorArc(dr)} fill="none" stroke={PAL.graphite75} stroke-width="0.5" vector-effect="non-scaling-stroke" />
            {/if}
          {/each}
        {/if}
        {#each blocks as b, bi (bi)}
          {#each b.doors.filter((x) => x.kind === 'house') as dr, i (i)}
            {@const a = rot(dr.a[0], dr.a[1])}
            {@const e = rot(dr.b[0], dr.b[1])}
            {@const m = [(a[0] + e[0]) / 2, (a[1] + e[1]) / 2]}
            <circle cx={m[0]} cy={m[1]} r={fs * 0.28} fill={PAL.graphite100}><title>{t('House entrance')}</title></circle>
          {/each}
          <!-- Beschriftung wie im Regelgeschoss (planRoomLabel): Name ein- oder zweizeilig, Fläche darunter -->
          <g pointer-events="none">
            {#each b.rooms as r, i (i)}
              {@const c = labelAt(r.ring)}
              {@const area = `${formatNumber(r.area, 1)} m²`}
              {@const lay = roomLabelLayout(roomName(r), r.kind === 'sanitary' ? 'WC' : undefined, area, (text, size, lines) => fits(text, size, r.ring, lines), { name: fs * 0.62, area: fs * 0.52 })}
              {#if lay}
                {@const y = roomLabelBaselines(lay)}
                {#each lay.lines as ln, j (j)}
                  <text x={c[0]} y={c[1] + y.names[j]} font-size={lay.size} text-anchor="middle" fill={PAL.graphite100}>{ln}</text>
                {/each}
                <text x={c[0]} y={c[1] + y.area} font-size={lay.areaSize} text-anchor="middle" fill={PAL.graphite75}>{area}</text>
              {/if}
            {/each}
          </g>
        {/each}
        <g class="export-scale" transform="translate({box.minX} {box.maxY + 2.6})">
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
      <SheetViewControls {pz} />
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
  .canvas {
    cursor: default;
    touch-action: none;
    outline: none;
    user-select: none;
  }
  .canvas.zoomed {
    cursor: grab;
  }
  .canvas.dragging {
    cursor: grabbing;
  }
  .canvas:focus-visible {
    box-shadow: inset 0 0 0 2px var(--zustand);
  }
  /* Maßstabsleiste im Blatt nur für den Export; auf dem Bildschirm steht sie am Rand (SheetViewControls) */
  .export-scale {
    display: none;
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
