<script lang="ts">
  // Rückmeldung des Fang-Bausteins im Grundriss-Editor (Dok. 57 E1): Fangsymbol je Art am gefangenen Punkt, gestrichelte
  // Hilfslinien (Flucht, Winkel, Lot …) und der Name der Fangart. Koordinaten gebäudelokal, `tf` bildet aufs Blatt ab; die Größen
  // folgen dem Bildschirm (`px` = Blatteinheiten je Pixel). Fängt keine Klicks.
  import type { SnapKind } from '../lib/workspace/planSnap';
  import { SNAP_GLYPH, SNAP_NAME } from '../lib/workspace/planSnapSettings';
  import type { PtM } from '../lib/workspace/floorPlanDto';
  import { t } from '../lib/i18n/index.svelte';

  interface Props {
    kind: SnapKind | null;
    marker: PtM | null;
    guides: { a: PtM; b: PtM; kind: SnapKind }[];
    tf: (x: number, y: number) => [number, number];
    px: number;
  }
  let { kind, marker, guides, tf, px }: Props = $props();

  const m = $derived(marker ? tf(marker.x, marker.y) : null);
  const lines = $derived(guides.map((g) => { const a = tf(g.a.x, g.a.y), b = tf(g.b.x, g.b.y); return { x1: a[0], y1: a[1], x2: b[0], y2: b[1] }; }));
  // Symbol 5 px halbe Breite, Schrift 11 px
  const s = $derived(px * 5);
</script>

<g class="snap" pointer-events="none" aria-hidden="true">
  {#each lines as l, i (i)}
    <line class="guide" x1={l.x1} y1={l.y1} x2={l.x2} y2={l.y2} />
  {/each}
  {#if m && kind}
    <path class="mark" d={SNAP_GLYPH[kind]} transform="translate({m[0]} {m[1]}) scale({s})" />
    <text x={m[0] + px * 9} y={m[1] - px * 8} font-size={px * 11}>{t(SNAP_NAME[kind])}</text>
  {/if}
</g>

<style>
  .snap .guide {
    stroke: var(--ui-select);
    stroke-width: 1;
    stroke-dasharray: 4 3;
    stroke-opacity: 0.8;
    vector-effect: non-scaling-stroke;
  }
  .snap .mark {
    fill: var(--white);
    fill-opacity: 0.85;
    stroke: var(--ui-select);
    stroke-width: 1.6;
    stroke-linejoin: round;
    vector-effect: non-scaling-stroke;
  }
  .snap text {
    fill: var(--ui-select);
    font-weight: var(--p-gewicht-betont);
    paint-order: stroke;
    stroke: var(--white);
    stroke-width: 3px;
    stroke-linejoin: round;
    vector-effect: non-scaling-stroke;
  }
</style>
