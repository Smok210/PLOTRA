<script lang="ts">
  // Händische Wohnungsteilung (Nutzer 03.12.2026): Griffe auf den Grenzen und Eckpunkten zwischen Wohnungen in der schematischen
  // 2D-Ansicht. Ziehen zeigt die neue Lage als Vorschau (Teilung ohne Volumen), Loslassen übernimmt sie (oncommit). Raster 12,5 cm,
  // mit Alt frei. Koordinaten: Teilung gebäude-lokal, Darstellung über `rot` (Blatt), Zeiger über `toPlan` → `unrot`.
  import { PAL } from '../lib/palette.gen';
  import type { BuildingObject, Point2 } from '../lib/types';
  import type { Teilung } from '@plotra/engine';
  import { fieldArea, teilungNiaRatio } from '@plotra/engine';
  import { cutSnap, divisionSegments, divisionVertices, offsetAcross, previewCut, previewMoves, snapDivision, unitRings, vertexMoves, type CutSnap, type DivisionSegment, type DivisionVertex } from '../lib/workspace/divisionEdit';
  import { formatLength, formatNumber } from '../lib/util/math';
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
    /** Werkzeug Schnittlinie: von einem Punkt der Kontur einer Wohnung zu einem anderen ziehen teilt sie dort */
    cutting?: boolean;
    oncut?: (blockIndex: number, teilung: Teilung) => void;
  } = $props();

  // Schnittlinie (Nutzer 13.12.2026): Anfang und Ende rasten auf der Kontur der Wohnung ein (Eckpunkt, rechtwinklig, Kantenpunkt auf
  // 12,5 cm, mit Alt 1 cm); beim Ziehen zeigt die Vorschau beide Teile mit Fläche, Loslassen übernimmt sie. Gebäude-lokale Meter.
  const local = (e: PointerEvent): Point2 | null => {
    const p = toPlan(e.clientX, e.clientY);
    return p ? unrot(p.x, p.y) : null;
  };
  const snapTol = $derived(px * 14);
  let hoverSnap = $state<CutSnap | null>(null);
  let cut = $state<{ a: CutSnap; b: CutSnap | null; id: number } | null>(null);
  const cutPreview = $derived.by(() => {
    if (!cut?.b) return null;
    const r = previewCut(building, cut.a.blockIndex, cut.a.unitIndex, cut.a.p, cut.b.p);
    return 'error' in r ? { error: r.error } : { teilung: r.teilung, fields: r.fields };
  });
  function cutBegin(e: PointerEvent) {
    if (e.button !== 0) return;
    const q = local(e);
    if (!q) return;
    e.stopPropagation();
    e.preventDefault();
    const s = cutSnap(building, blocks, q, snapTol, undefined, e.altKey);
    if (!s) return;
    (e.currentTarget as Element).setPointerCapture(e.pointerId);
    cut = { a: s, b: null, id: e.pointerId };
    hoverSnap = null;
  }
  function cutMove(e: PointerEvent) {
    const q = local(e);
    if (!q) return;
    if (!cut) {
      hoverSnap = cutSnap(building, blocks, q, snapTol, undefined, e.altKey);
      return;
    }
    if (e.pointerId !== cut.id) return;
    e.stopPropagation();
    cut = { ...cut, b: cutSnap(building, blocks, q, snapTol, cut.a, e.altKey) };
  }
  function cutEnd(e: PointerEvent) {
    if (!cut || e.pointerId !== cut.id) return;
    e.stopPropagation();
    const c = cut;
    const r = cutPreview;
    cut = null;
    if (e.type === 'pointercancel' || !c.b || !r) return;
    if ('error' in r) {
      if (r.error && r.error !== 'nothing') onerror(r.error);
      return;
    }
    if (r.teilung) oncut?.(c.a.blockIndex, r.teilung);
  }
  const cutRings = $derived(cut ? unitRings(building, cut.a.blockIndex, cut.a.unitIndex) : hoverSnap ? unitRings(building, hoverSnap.blockIndex, hoverSnap.unitIndex) : []);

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
      label = `${off >= 0 ? '+' : '−'}${formatLength(Math.abs(off))} m`;
    } else {
      const v = drag.d.v;
      blockIndex = v.blockIndex;
      moves = vertexMoves(v, segments, local).map((m) => ({ ...m, offset: snapDivision(m.offset, free) }));
      label = moves.map((m) => `${formatLength(Math.abs(m.offset))} m`).join(' · ');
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
  const cutRatio = $derived(teilungNiaRatio(building as never, cut?.a.blockIndex ?? 0));
  const reasonText = (r: string) => (REASON[r] ?? REASON['no-boundary']!)();
  const failMsg = $derived.by(() => {
    if (failed) return { at: failed.at, text: reasonText(failed.reason) };
    if (cut?.b && cutPreview && 'error' in cutPreview && cutPreview.error !== 'nothing') {
      const [x, y] = P(cut.b.p);
      const e = cutPreview.error;
      return { at: [x, y] as [number, number], text: e === 'too-small' || e === 'split' ? reasonText(e) : t('This unit cannot be split along this line.') };
    }
    return null;
  });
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
  {#if cutting}
    {#each cutRings as r, i (i)}
      <path d={ringD(r)} fill="none" stroke={PAL.petrol100} stroke-width={px * 1.5} stroke-dasharray={`${px * 4} ${px * 3}`} pointer-events="none" />
    {/each}
    {#if cutPreview?.teilung}
      {@const cf = cutPreview.fields ?? []}
      {#each cutPreview.teilung.fields.filter((f) => cf.includes(f.id)) as f, i (f.id)}
        <path d={f.rects.map(ringD).join(' ')} fill={i ? PAL.petrol100 : PAL.white} fill-opacity={i ? 0.14 : 0.55} stroke="none" pointer-events="none" />
        {@const c = f.rects.flat().reduce((a, q) => ({ x: a.x + q.x / f.rects.flat().length, y: a.y + q.y / f.rects.flat().length }), { x: 0, y: 0 })}
        {@const [cx, cy] = P(c)}
        <text x={cx} y={cy + fs * 1.9} font-size={fs * 0.72} text-anchor="middle" fill={PAL.petrol100} font-weight="600" paint-order="stroke" stroke={PAL.white} stroke-width={fs * 0.2} pointer-events="none" data-testid="division-cut-area-label">≈ {formatNumber(fieldArea(f) * cutRatio, 0)} m²</text>
      {/each}
    {/if}
    <!-- svelte-ignore a11y_no_static_element_interactions, a11y_click_events_have_key_events -->
    <rect
      x={-100000}
      y={-100000}
      width={200000}
      height={200000}
      fill="transparent"
      style:cursor={cut || hoverSnap ? 'crosshair' : 'default'}
      data-testid="division-cut-area"
      onpointerdown={cutBegin}
      onpointermove={cutMove}
      onpointerup={cutEnd}
      onpointercancel={cutEnd}
      onpointerleave={() => { if (!cut) hoverSnap = null; }}
      onclick={(e) => e.stopPropagation()}
    />
    {#if cut?.b}
      {@const [ax, ay] = P(cut.a.p)}
      {@const [bx, by] = P(cut.b.p)}
      {@const bad = !!cutPreview && 'error' in cutPreview && cutPreview.error !== 'nothing'}
      <line x1={ax} y1={ay} x2={bx} y2={by} stroke={bad ? PAL.orange500 : PAL.petrol100} stroke-width={px * 2.5} pointer-events="none" data-testid="division-cut-line" />
      <g pointer-events="none">
        <rect x={(ax + bx) / 2 + px * 10} y={(ay + by) / 2 + px * 10} width={fs * (0.5 + (formatNumber(Math.hypot(cut.b.p.x - cut.a.p.x, cut.b.p.y - cut.a.p.y), 2).length + 2) * 0.42)} height={fs * 1.25} rx={fs * 0.25} fill={PAL.graphite100} fill-opacity="0.88" />
        <text x={(ax + bx) / 2 + px * 10 + fs * 0.25} y={(ay + by) / 2 + px * 10 + fs * 0.9} font-size={fs * 0.72} fill={PAL.white}>{formatNumber(Math.hypot(cut.b.p.x - cut.a.p.x, cut.b.p.y - cut.a.p.y), 2)} m</text>
      </g>
    {/if}
    {#each [cut?.a, cut?.b ?? hoverSnap].filter((x): x is CutSnap => !!x) as sn, i (i)}
      {@const [x, y] = P(sn.p)}
      {#if sn.kind === 'vertex'}
        <rect x={x - px * 5} y={y - px * 5} width={px * 10} height={px * 10} fill={PAL.white} stroke={PAL.petrol100} stroke-width={px * 2} pointer-events="none" data-testid="division-cut-snap" data-kind="vertex" />
      {:else}
        <circle cx={x} cy={y} r={px * 5} fill={sn.kind === 'square' ? PAL.petrol100 : PAL.white} stroke={PAL.petrol100} stroke-width={px * 2} pointer-events="none" data-testid="division-cut-snap" data-kind={sn.kind} />
      {/if}
    {/each}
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
  <!-- Fehlerschild zuletzt und unter dem Zeiger: Grenzschild und Auswahlschild liegen darüber (Nutzer 13.12.2026: die Warnung
       verschwand unter „1-Zi. · 37 m²“) -->
  {#if failMsg}
    <g pointer-events="none" data-testid="division-warning">
      <rect x={failMsg.at[0] + px * 14} y={failMsg.at[1] + px * 16} width={fs * (0.6 + failMsg.text.length * 0.38)} height={fs * 1.3} rx={fs * 0.25} fill={PAL.orange500} stroke={PAL.white} stroke-width={px * 1.5} />
      <text x={failMsg.at[0] + px * 14 + fs * 0.3} y={failMsg.at[1] + px * 16 + fs * 0.9} font-size={fs * 0.68} fill={PAL.graphite100}>{failMsg.text}</text>
    </g>
  {/if}
</g>

<style>
  .seg-hit {
    stroke-linecap: butt;
  }
  .vertex:hover {
    stroke-width: 2.5px;
  }
</style>
