<script lang="ts">
  // Händische Wohnungsteilung (Nutzer 03.12.2026): Griffe auf den Grenzen und Eckpunkten zwischen Wohnungen in der schematischen
  // 2D-Ansicht. Ziehen zeigt die neue Lage als Vorschau (Teilung ohne Volumen), Loslassen übernimmt sie (oncommit). Raster 12,5 cm,
  // mit Alt frei. Koordinaten: Teilung gebäude-lokal, Darstellung über `rot` (Blatt), Zeiger über `toPlan` → `unrot`.
  import { PAL } from '../lib/palette.gen';
  import type { BuildingObject, Point2 } from '../lib/types';
  import type { Teilung } from '@plotra/engine';
  import { fieldArea, teilungNiaRatio } from '@plotra/engine';
  import { divisionSegments, divisionVertices, offsetAcross, previewMoves, snapDivision, vertexMoves, type DivisionSegment, type DivisionVertex } from '../lib/workspace/divisionEdit';
  import { formatNumber } from '../lib/util/math';
  import { t } from '../lib/i18n/index.svelte';

  let {
    building,
    blocks,
    rot,
    unrot,
    toPlan,
    px,
    fs,
    oncommit,
    onerror,
    cutting = false,
    oncut
  }: {
    building: BuildingObject;
    blocks: number[];
    rot: (x: number, y: number) => [number, number];
    unrot: (X: number, Y: number) => Point2;
    toPlan: (clientX: number, clientY: number) => Point2 | null;
    px: number;
    fs: number;
    oncommit: (blockIndex: number, teilung: Teilung) => void;
    onerror: (reason: string) => void;
    /** Werkzeug Schnittlinie: eine Linie über eine Wohnung ziehen teilt sie dort */
    cutting?: boolean;
    oncut?: (a: Point2, b: Point2) => void;
  } = $props();

  let cut = $state<{ a: Point2; b: Point2; id: number } | null>(null);
  function cutBegin(e: PointerEvent) {
    if (e.button !== 0) return;
    const p = toPlan(e.clientX, e.clientY);
    if (!p) return;
    e.stopPropagation();
    e.preventDefault();
    (e.currentTarget as Element).setPointerCapture(e.pointerId);
    cut = { a: p, b: p, id: e.pointerId };
  }
  function cutMove(e: PointerEvent) {
    if (!cut || e.pointerId !== cut.id) return;
    e.stopPropagation();
    const p = toPlan(e.clientX, e.clientY);
    if (!p) return;
    // mit Umschalt: waagrecht oder senkrecht auf dem Blatt
    const q = e.shiftKey ? (Math.abs(p.x - cut.a.x) > Math.abs(p.y - cut.a.y) ? { x: p.x, y: cut.a.y } : { x: cut.a.x, y: p.y }) : p;
    cut = { ...cut, b: q };
  }
  function cutEnd(e: PointerEvent) {
    if (!cut || e.pointerId !== cut.id) return;
    e.stopPropagation();
    const c = cut;
    cut = null;
    if (e.type === 'pointercancel') return;
    oncut?.(unrot(c.a.x, c.a.y), unrot(c.b.x, c.b.y));
  }

  const segments = $derived(blocks.flatMap((k) => divisionSegments(building, k)));
  const vertices = $derived(divisionVertices(segments));

  type Drag = { kind: 'seg'; seg: DivisionSegment } | { kind: 'vertex'; v: DivisionVertex };
  let drag = $state<{ d: Drag; start: Point2; id: number } | null>(null);
  let preview = $state<{ blockIndex: number; teilung: Teilung; moved: string[]; label: string; at: [number, number] } | null>(null);
  let failed = $state<{ reason: string; at: [number, number] } | null>(null);
  let hover = $state<string | null>(null);

  const P = (p: Point2) => rot(p.x, p.y);
  const ringD = (r: readonly Point2[]) => r.map((p, i) => { const [X, Y] = P(p); return `${i ? 'L' : 'M'}${X.toFixed(3)} ${Y.toFixed(3)}`; }).join(' ') + 'Z';

  /** Mauszeiger je Grenze: quer zur Linie auf dem Blatt */
  function cursorOf(s: DivisionSegment): string {
    const [ax, ay] = P(s.a);
    const [bx, by] = P(s.b);
    const ang = Math.abs((Math.atan2(by - ay, bx - ax) * 180) / Math.PI) % 180;
    return ang < 25 || ang > 155 ? 'ns-resize' : ang > 65 && ang < 115 ? 'ew-resize' : 'move';
  }

  function begin(e: PointerEvent, d: Drag) {
    if (e.button !== 0) return;
    e.stopPropagation();
    e.preventDefault();
    const p = toPlan(e.clientX, e.clientY);
    if (!p) return;
    (e.currentTarget as Element).setPointerCapture(e.pointerId);
    drag = { d, start: p, id: e.pointerId };
    preview = null;
    failed = null;
  }
  function moveTo(e: PointerEvent) {
    if (!drag || e.pointerId !== drag.id) return;
    e.stopPropagation();
    const p = toPlan(e.clientX, e.clientY);
    if (!p) return;
    const local = unrot(p.x - drag.start.x, p.y - drag.start.y);
    const free = e.altKey;
    const at = [p.x, p.y] as [number, number];
    let blockIndex: number;
    let moves;
    let label: string;
    if (drag.d.kind === 'seg') {
      const s = drag.d.seg;
      blockIndex = s.blockIndex;
      const off = snapDivision(offsetAcross(s, local), free);
      moves = [{ a: s.a, b: s.b, offset: off }];
      label = `${off >= 0 ? '+' : '−'}${formatNumber(Math.abs(off), 2)} m`;
    } else {
      const v = drag.d.v;
      blockIndex = v.blockIndex;
      moves = vertexMoves(v, segments, local).map((m) => ({ ...m, offset: snapDivision(m.offset, free) }));
      label = moves.map((m) => `${formatNumber(Math.abs(m.offset), 2)} m`).join(' · ');
    }
    const r = previewMoves(building, blockIndex, moves);
    if ('error' in r) {
      preview = null;
      failed = r.error === 'nothing' ? null : { reason: r.error, at };
      return;
    }
    failed = null;
    preview = { blockIndex, teilung: r.teilung, moved: r.moved, label, at };
  }
  function end(e: PointerEvent) {
    if (!drag || e.pointerId !== drag.id) return;
    e.stopPropagation();
    const p = preview;
    const f = failed;
    drag = null;
    preview = null;
    failed = null;
    if (p) oncommit(p.blockIndex, p.teilung);
    else if (f) onerror(f.reason);
  }

  const REASON: Record<string, () => string> = {
    'too-narrow': () => t('A unit would become too narrow to plan its rooms.'),
    overlap: () => t('The boundary would run into a core or another unit.'),
    'no-boundary': () => t('This boundary cannot be moved.'),
    'too-small': () => t('A unit would become too small.'),
    split: () => t('A unit would be split into two pieces.')
  };
  const ratio = $derived(teilungNiaRatio(building as never, preview?.blockIndex ?? 0));
</script>

<g class="division-edit" role="group" aria-label={t('Edit unit division')}>
  {#if preview}
    {#each preview.teilung.fields.filter((f) => preview!.moved.includes(f.id)) as f (f.id)}
      <path d={f.rects.map(ringD).join(' ')} fill={PAL.white} fill-opacity="0.55" stroke={PAL.petrol100} stroke-width={px * 2} pointer-events="none" />
      {@const c = f.rects.flat().reduce((a, q) => ({ x: a.x + q.x / f.rects.flat().length, y: a.y + q.y / f.rects.flat().length }), { x: 0, y: 0 })}
      {@const [cx, cy] = P(c)}
      <text x={cx} y={cy + fs * 1.9} font-size={fs * 0.7} text-anchor="middle" fill={PAL.petrol100} font-weight="600" pointer-events="none">≈ {formatNumber(fieldArea(f) * ratio, 0)} m²</text>
    {/each}
    <g pointer-events="none">
      <rect x={preview.at[0] + px * 12} y={preview.at[1] - fs * 1.1} width={fs * (0.5 + preview.label.length * 0.42)} height={fs * 1.25} rx={fs * 0.25} fill={PAL.graphite100} fill-opacity="0.88" />
      <text x={preview.at[0] + px * 12 + fs * 0.25} y={preview.at[1] - fs * 0.2} font-size={fs * 0.72} fill={PAL.white}>{preview.label}</text>
    </g>
  {/if}
  {#if failed}
    <g pointer-events="none">
      <rect x={failed.at[0] + px * 12} y={failed.at[1] - fs * 1.1} width={fs * 14} height={fs * 1.25} rx={fs * 0.25} fill={PAL.orange500} />
      <text x={failed.at[0] + px * 12 + fs * 0.25} y={failed.at[1] - fs * 0.2} font-size={fs * 0.68} fill={PAL.graphite100}>{(REASON[failed.reason] ?? REASON['no-boundary']!)()}</text>
    </g>
  {/if}
  {#if cutting}
    <!-- svelte-ignore a11y_no_static_element_interactions, a11y_click_events_have_key_events -->
    <rect
      x={-100000}
      y={-100000}
      width={200000}
      height={200000}
      fill="transparent"
      style:cursor="crosshair"
      data-testid="division-cut-area"
      onpointerdown={cutBegin}
      onpointermove={cutMove}
      onpointerup={cutEnd}
      onpointercancel={cutEnd}
      onclick={(e) => e.stopPropagation()}
    />
    {#if cut}
      <line x1={cut.a.x} y1={cut.a.y} x2={cut.b.x} y2={cut.b.y} stroke={PAL.petrol100} stroke-width={px * 2} stroke-dasharray={`${px * 6} ${px * 4}`} pointer-events="none" />
    {/if}
  {/if}
  {#each cutting ? [] : segments as s (s.key)}
    {@const [ax, ay] = P(s.a)}
    {@const [bx, by] = P(s.b)}
    <line x1={ax} y1={ay} x2={bx} y2={by} stroke={hover === s.key || (drag?.d.kind === 'seg' && drag.d.seg.key === s.key) ? PAL.petrol100 : 'transparent'} stroke-width={px * 3} pointer-events="none" />
    <!-- svelte-ignore a11y_no_static_element_interactions, a11y_click_events_have_key_events -->
    <line
      class="seg-hit"
      x1={ax}
      y1={ay}
      x2={bx}
      y2={by}
      stroke="transparent"
      stroke-width={px * 12}
      style:cursor={cursorOf(s)}
      data-testid="division-segment"
      onpointerenter={() => (hover = s.key)}
      onpointerleave={() => (hover = hover === s.key ? null : hover)}
      onpointerdown={(e) => begin(e, { kind: 'seg', seg: s })}
      onpointermove={moveTo}
      onpointerup={end}
      onpointercancel={end}
      onclick={(e) => e.stopPropagation()}
    />
  {/each}
  {#each cutting ? [] : vertices as v (v.key)}
    {@const [x, y] = P(v.p)}
    <!-- svelte-ignore a11y_no_static_element_interactions, a11y_click_events_have_key_events -->
    <rect
      class="vertex"
      x={x - px * 5}
      y={y - px * 5}
      width={px * 10}
      height={px * 10}
      fill={PAL.white}
      stroke={drag?.d.kind === 'vertex' && drag.d.v.key === v.key ? PAL.petrol100 : PAL.graphite100}
      stroke-width={px * 1.5}
      style:cursor="move"
      data-testid="division-vertex"
      onpointerdown={(e) => begin(e, { kind: 'vertex', v })}
      onpointermove={moveTo}
      onpointerup={end}
      onpointercancel={end}
      onclick={(e) => e.stopPropagation()}
    />
  {/each}
</g>

<style>
  .seg-hit {
    stroke-linecap: butt;
  }
  .vertex:hover {
    stroke-width: 2.5px;
  }
</style>
