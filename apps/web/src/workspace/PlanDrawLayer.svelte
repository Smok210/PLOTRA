<script lang="ts">
  // Zeichnen im Plan (Dok. 57 E3): Vorschau der neuen Wände als Bänder (gültig in der Auswahlfarbe, abgelehnt rot), Hilfslinien,
  // Messung, Knotengriffe der gewählten Wand und die gedrehte Achse beim Drehen einer Wand. Koordinaten gebäudelokal, `tf` aufs
  // Blatt; Größen in Bildschirmpixeln über `px`.
  import type { PtM } from '../lib/workspace/floorPlanDto';
  import type { DrawPiece } from '../lib/workspace/planDrawMode.svelte';
  import { formatNumber } from '../lib/util/math';
  import { t } from '../lib/i18n/index.svelte';

  interface Props {
    pieces: readonly DrawPiece[];
    /** Linie zum Zeiger ohne Wand (Hilfslinie, Messen, Schließlinie des Polygons, Rechteckumriss) */
    lines: readonly { a: PtM; b: PtM; dashed?: boolean }[];
    guides: readonly { a: PtM; b: PtM }[];
    measure: { a: PtM; b: PtM; length: number } | null;
    /** Knotengriffe der gewählten Wand (Index 0/1) und Mitte */
    handles: readonly { at: PtM; movable: boolean; tJoint: boolean; trim?: 'both' | 'only' }[];
    mid: PtM | null;
    wallId: string | null;
    blockIndex: number | null;
    /** gezogener Knoten bzw. gedrehte Wand: Achse vom festen zum neuen Ende, rot wenn abgelehnt */
    axis: { a: PtM; b: PtM; bad: boolean } | null;
    tf: (x: number, y: number) => [number, number];
    px: number;
  }
  let { pieces, lines, guides, measure, handles, mid, wallId, blockIndex, axis, tf, px }: Props = $props();
  const P = (p: PtM) => tf(p.x, p.y);
  function band(p: DrawPiece): string {
    const a = P(p.a), b = P(p.b);
    const l = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
    const h = p.thickness / 2;
    const nx = (-(b[1] - a[1]) / l) * h, ny = ((b[0] - a[0]) / l) * h;
    return `M${a[0] + nx} ${a[1] + ny}L${b[0] + nx} ${b[1] + ny}L${b[0] - nx} ${b[1] - ny}L${a[0] - nx} ${a[1] - ny}Z`;
  }
</script>

<g class="draw" aria-hidden="true">
  {#each guides as g, i (i)}
    {@const a = P(g.a)}{@const b = P(g.b)}
    <line class="guide" x1={a[0]} y1={a[1]} x2={b[0]} y2={b[1]} pointer-events="none" />
  {/each}
  {#each pieces as p, i (i)}
    <path class="piece" class:bad={!!p.reason} class:placed={p.placed} d={band(p)} pointer-events="none" />
  {/each}
  {#each lines as l, i (i)}
    {@const a = P(l.a)}{@const b = P(l.b)}
    <line class="line" class:dashed={l.dashed} x1={a[0]} y1={a[1]} x2={b[0]} y2={b[1]} pointer-events="none" />
  {/each}
  {#if measure}
    {@const a = P(measure.a)}{@const b = P(measure.b)}
    <g class="measure" pointer-events="none">
      <line x1={a[0]} y1={a[1]} x2={b[0]} y2={b[1]} />
      <circle cx={a[0]} cy={a[1]} r={px * 3} /><circle cx={b[0]} cy={b[1]} r={px * 3} />
      <text x={(a[0] + b[0]) / 2} y={(a[1] + b[1]) / 2 - px * 8} font-size={px * 12} stroke-width={px * 3} text-anchor="middle">{formatNumber(measure.length, 3)} m</text>
    </g>
  {/if}
  {#if axis}
    {@const a = P(axis.a)}{@const b = P(axis.b)}
    <line class="axis" class:bad={axis.bad} x1={a[0]} y1={a[1]} x2={b[0]} y2={b[1]} pointer-events="none" />
    <circle class="axis-end" class:bad={axis.bad} cx={b[0]} cy={b[1]} r={px * 4} pointer-events="none" />
  {/if}
</g>
{#if wallId !== null && blockIndex !== null}
  <g class="nodes">
    {#if mid}
      {@const m = P(mid)}
      <!-- Mitte: wie die Wand selbst greifen (bisheriges Verschieben) -->
      <rect class="grip mid" data-fp={wallId} data-fp-kind="wall" data-block={blockIndex} x={m[0] - px * 4} y={m[1] - px * 4} width={px * 8} height={px * 8} transform="rotate(45 {m[0]} {m[1]})"><title>{t('Drag to move the wall')}</title></rect>
    {/if}
    {#each handles as h, i (i)}
      {@const c = P(h.at)}
      {#if h.movable}
        {@const tip = h.trim === 'only' ? t('Drag along the wall to shorten it') : h.trim ? (h.tJoint ? t('Drag along the wall to shorten or lengthen it, along its wall to move the end') : t('Drag along the wall to shorten or lengthen it, sideways to move the end')) : h.tJoint ? t('Drag the end along its wall') : t('Drag the end of the wall')}
        <rect class="grip" class:t={h.tJoint} data-fp-node={i} x={c[0] - px * 5} y={c[1] - px * 5} width={px * 10} height={px * 10} role="button" aria-label={tip}><title>{tip}</title></rect>
      {:else}
        <rect class="grip fixed" x={c[0] - px * 4} y={c[1] - px * 4} width={px * 8} height={px * 8} pointer-events="none" />
      {/if}
    {/each}
  </g>
{/if}

<style>
  .guide {
    stroke: var(--v-500);
    stroke-width: 1;
    stroke-dasharray: 6 4;
    stroke-opacity: 0.7;
    vector-effect: non-scaling-stroke;
  }
  .piece {
    fill: var(--ui-select);
    fill-opacity: 0.35;
    stroke: var(--ui-select);
    stroke-width: 1.2;
    vector-effect: non-scaling-stroke;
  }
  .piece.placed {
    fill-opacity: 0.55;
  }
  .piece.bad {
    fill: var(--graphite-100);
    fill-opacity: 0.3;
    stroke: var(--graphite-100);
  }
  .line {
    stroke: var(--ui-select);
    stroke-width: 1;
    vector-effect: non-scaling-stroke;
  }
  .line.dashed {
    stroke-dasharray: 4 3;
    stroke-opacity: 0.7;
  }
  .measure line {
    stroke: var(--graphite-100);
    stroke-width: 1.2;
    vector-effect: non-scaling-stroke;
  }
  .measure circle {
    fill: var(--white);
    stroke: var(--graphite-100);
    stroke-width: 1.2;
    vector-effect: non-scaling-stroke;
  }
  .measure text {
    fill: var(--graphite-100);
    paint-order: stroke;
    stroke: var(--white);
    font-weight: var(--p-gewicht-betont);
  }
  .axis {
    stroke: var(--ui-select);
    stroke-width: 2;
    stroke-dasharray: 5 3;
    vector-effect: non-scaling-stroke;
  }
  .axis-end {
    fill: var(--white);
    stroke: var(--ui-select);
    stroke-width: 1.5;
    vector-effect: non-scaling-stroke;
  }
  .axis.bad,
  .axis-end.bad {
    stroke: var(--graphite-100);
  }
  .grip {
    fill: var(--white);
    stroke: var(--ui-select);
    stroke-width: 1.5;
    vector-effect: non-scaling-stroke;
    cursor: move;
  }
  @media (hover: hover) and (pointer: fine) {
  .grip:hover {
    fill: var(--frost-50);
  }
}
  .grip.t {
    rx: 0;
    stroke-dasharray: 3 1.5;
  }
  .grip.mid {
    cursor: grab;
  }
  .grip.fixed {
    fill: var(--linie);
    stroke: var(--tinte-2);
    cursor: default;
  }
</style>
