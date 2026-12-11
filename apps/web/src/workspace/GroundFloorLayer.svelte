<script lang="ts">
  // Erdgeschoss mit Gewerbe als Ebene des gemeinsamen Grundrissblatts (Nutzer 11.12.2026: „Nur noch alle Häuser zeigen“): der
  // abgeleitete EG-Plan eines Hauses (groundFloorOf, Dok. 96) – Achsen, Räume, Briefkästen, Kerne, Stützen, Wände, Fenster, Türen,
  // Beschriftung – wie bisher das eigene EG-Blatt, aber in der Lage des Hauses auf dem Blatt (`tf`: gebäudelokal → Blatt).
  // Umgebung, Grundstück und Rampen zeichnet das Blatt einmal für alle Häuser.
  import { PAL } from '../lib/palette.gen';
  import type { GroundFloorPlan, GroundRoom } from '../lib/workspace/groundFloorPlan';
  import type { FpVariant, PtM } from '../lib/workspace/floorPlanDto';
  import type { Ring } from '../lib/workspace/floorPlan';
  import { pointInRing } from '../lib/workspace/floorPlan';
  import { groundFloorDrawing } from '../lib/workspace/groundFloorDraw';
  import type { PmDoor, PmWindow } from '../lib/workspace/planModelDraw';
  import { roomLabelBaselines, roomLabelLayout } from '../lib/workspace/planRoomLabel';
  import { formatNumber } from '../lib/util/math';
  import { t } from '../lib/i18n/index.svelte';
  import PlanCoreShapes from './PlanCoreShapes.svelte';

  type Tf = (x: number, y: number) => [number, number];
  interface Props {
    gp: GroundFloorPlan;
    plans: readonly { blockIndex: number; variant: FpVariant }[];
    wallT: number;
    tf: Tf;
    fs: number;
    labels: boolean;
    roomColors: boolean;
    hatch: string;
  }
  let { gp, plans, wallT, tf, fs, labels, roomColors, hatch }: Props = $props();

  const blocks = $derived(gp.blocks);
  const drw = $derived(groundFloorDrawing(gp, plans, wallT));
  const d = (r: Ring) => r.map(([x, y], i) => { const [X, Y] = tf(x, y); return `${i ? 'L' : 'M'}${X.toFixed(2)} ${Y.toFixed(2)}`; }).join(' ') + 'Z';
  const rp = (rs: Ring[]) => rs.map((r) => d(r)).join(' ');
  const mp = (m: Ring[][]) => m.map((pg) => rp(pg)).join(' ');
  const P = (p: PtM) => tf(p.x, p.y);
  const seg = (a: PtM, b: PtM) => { const [x1, y1] = P(a), [x2, y2] = P(b); return `M${x1.toFixed(3)} ${y1.toFixed(3)}L${x2.toFixed(3)} ${y2.toFixed(3)}`; };
  const pd = (ring: readonly PtM[]) => d(ring.map((p) => [p.x, p.y] as [number, number]));
  const doorArc = (dr: PmDoor) => {
    const [hx, hy] = P(dr.hinge), [lx, ly] = P(dr.leafEnd), [cx, cy] = P(dr.closedEnd);
    const r = Math.hypot(lx - hx, ly - hy);
    const sweep = (lx - hx) * (cy - hy) - (ly - hy) * (cx - hx) > 0 ? 1 : 0;
    return `M${lx.toFixed(3)} ${ly.toFixed(3)}A${r.toFixed(3)} ${r.toFixed(3)} 0 0 ${sweep} ${cx.toFixed(3)} ${cy.toFixed(3)}`;
  };
  const winKey = (w: PmWindow, i: number) => `${w.id}:${i}`;
  /** Beschriftungspunkt: Schwerpunkt, in L-förmigen Räumen der Punkt mit dem größten Abstand zu den Wänden */
  const labelAt = (r: Ring): [number, number] => {
    const edgeDist = (p: [number, number]) => {
      let m = Infinity;
      for (let i = 0; i < r.length; i++) {
        const a = r[i], b = r[(i + 1) % r.length];
        const dx = b[0] - a[0], dy = b[1] - a[1], l2 = dx * dx + dy * dy || 1;
        const u = Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / l2));
        m = Math.min(m, Math.hypot(p[0] - a[0] - dx * u, p[1] - a[1] - dy * u));
      }
      return m;
    };
    let a = 0, cx = 0, cy = 0;
    for (let i = 0; i < r.length; i++) {
      const [x0, y0] = r[i], [x1, y1] = r[(i + 1) % r.length], f = x0 * y1 - x1 * y0;
      a += f; cx += (x0 + x1) * f; cy += (y0 + y1) * f;
    }
    const c: [number, number] = a ? [cx / (3 * a), cy / (3 * a)] : [r[0][0], r[0][1]];
    if (pointInRing(c, r) && edgeDist(c) >= 1.5) return tf(c[0], c[1]);
    const xs = r.map((p) => p[0]), ys = r.map((p) => p[1]);
    const x0 = Math.min(...xs), x1 = Math.max(...xs), y0 = Math.min(...ys), y1 = Math.max(...ys);
    let best = c, bd = pointInRing(c, r) ? edgeDist(c) : -1;
    for (let i = 1; i < 24; i++)
      for (let j = 1; j < 24; j++) {
        const p: [number, number] = [x0 + ((x1 - x0) * i) / 24, y0 + ((y1 - y0) * j) / 24];
        if (!pointInRing(p, r)) continue;
        const dd = edgeDist(p);
        if (dd > bd + 0.05) { bd = dd; best = p; }
      }
    return tf(best[0], best[1]);
  };
  const span = (r: Ring): [number, number] => {
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    for (const [x, y] of r) {
      const [X, Y] = tf(x, y);
      minX = Math.min(minX, X); minY = Math.min(minY, Y); maxX = Math.max(maxX, X); maxY = Math.max(maxY, Y);
    }
    return [maxX - minX, maxY - minY];
  };
  const fits = (text: string, size: number, r: Ring, lines = 1) => {
    const [w, h] = span(r);
    return text.length * size * 0.54 + size * 0.6 <= w && lines * size * 1.3 <= h;
  };
  const FILL: Record<GroundRoom['kind'], string> = { foyer: PAL.fog10, waste: PAL.fog25, pram: PAL.frost25, bike: PAL.frost50, utility: PAL.frost50, technical: PAL.frost50, storage: PAL.frost25, commercial: PAL.white, sanitary: PAL.fog25 };
  const roomName = (r: GroundRoom) => (r.kind === 'commercial' ? `${t('Commercial unit')} ${r.no ?? ''}`.trim() : t(r.label));
</script>

{#each blocks as b, bi (bi)}
  <!-- Achsen (quer: Zahlen, längs: Buchstaben) -->
  {#each b.axes as ax, i (i)}
    {@const a = tf(ax.a[0], ax.a[1])}
    {@const e = tf(ax.b[0], ax.b[1])}
    <line x1={a[0]} y1={a[1]} x2={e[0]} y2={e[1]} stroke={PAL.graphite50} stroke-width="0.6" stroke-dasharray="8 3 1 3" vector-effect="non-scaling-stroke" />
    <circle cx={a[0]} cy={a[1]} r={fs * 0.55} fill={PAL.white} stroke={PAL.graphite75} stroke-width="0.7" vector-effect="non-scaling-stroke" />
    <text x={a[0]} y={a[1] + fs * 0.2} font-size={fs * 0.55} text-anchor="middle" fill={PAL.graphite100}>{ax.label}</text>
  {/each}
  <path d={d(b.outline)} fill={PAL.white} stroke="none" />
  {#each b.rooms as r, i (i)}
    <path d={d(r.ring)} fill={roomColors ? FILL[r.kind] : PAL.white} stroke={PAL.graphite50} stroke-width="0.5" vector-effect="non-scaling-stroke" />
  {/each}
  {#each b.mailboxes as m, i (i)}
    <path d={d(m.ring)} fill={PAL.graphite50} stroke={PAL.graphite100} stroke-width="0.6" vector-effect="non-scaling-stroke"><title>{t('Mailboxes')}: {m.columns * 5}</title></path>
  {/each}
  {#if !drw?.core.length}
    {#each [...b.stairs, ...b.lifts] as r, i (i)}
      <path d={d(r)} fill="url(#{hatch})" stroke={PAL.graphite100} stroke-width="1.2" vector-effect="non-scaling-stroke" />
    {/each}
  {/if}
  {#each b.columns as r, i (i)}
    <path d={d(r)} fill={PAL.graphite100} stroke="none" />
  {/each}
{/each}
{#if drw?.core.length}<PlanCoreShapes shapes={drw.core} {tf} {fs} {labels} />{/if}
{#if drw}
  {#if drw.light.length}<path d={mp(drw.light)} fill="none" stroke={PAL.graphite100} stroke-width="1.1" stroke-linejoin="miter" vector-effect="non-scaling-stroke" />{/if}
  {#if drw.heavy.length}<path d={mp(drw.heavy)} fill="none" stroke={PAL.graphite100} stroke-width="1.6" stroke-linejoin="miter" vector-effect="non-scaling-stroke" />{/if}
  {#if drw.light.length}<path d={mp(drw.light)} fill={PAL.white} fill-rule="evenodd" stroke="none" />{/if}
  {#if drw.heavy.length}<path d={mp(drw.heavy)} fill={PAL.white} fill-rule="evenodd" stroke="none" />{/if}
  {#each drw.windows as w, i (winKey(w, i))}
    {#if w.frame}<path d={pd(w.frame)} fill={PAL.white} stroke="none" />{/if}
    {#each w.lines as l, k (k)}<path d={seg(l[0], l[1])} fill="none" stroke={PAL.graphite100} stroke-width="0.6" vector-effect="non-scaling-stroke" />{/each}
  {/each}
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
    {@const a = tf(dr.a[0], dr.a[1])}
    {@const e = tf(dr.b[0], dr.b[1])}
    {@const m = [(a[0] + e[0]) / 2, (a[1] + e[1]) / 2]}
    <circle cx={m[0]} cy={m[1]} r={fs * 0.28} fill={PAL.graphite100}><title>{t('House entrance')}</title></circle>
  {/each}
  {#if labels}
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
  {/if}
{/each}
