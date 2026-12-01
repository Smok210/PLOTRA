<script lang="ts">
  // Drehmodus im Plan (Dok. 57, „Drehen“): Drehgriff am gewählten Möbel und während des Drehens Drehpunkt, Bezugs- und
  // Zeigerstrahl. Koordinaten gebäudelokal, `tf` aufs Blatt; Größen in Bildschirmpixeln über `px`. Den Winkelfang zeigt
  // PlanSnapLayer (Symbol + Hilfslinie zum Bezugsobjekt). Dazu die Endgriffe einer Küchenzeile bzw. Kochinsel (Länge ziehen,
  // planFurnitureResize.ts) – eigene Kennung data-fp-fend, getrennt von den Knotengriffen der Wände (data-fp-node).
  import type { PtM } from '../lib/workspace/floorPlanDto';
  import { t } from '../lib/i18n/index.svelte';

  interface Props {
    /** Drehgriff (nur ohne laufendes Drehen) */
    handle: { at: PtM; center: PtM } | null;
    /** Endgriffe zum Ändern der Länge (Anfang, Ende); null = keine */
    ends?: PtM[] | null;
    rotating: { pivot: PtM; ref: PtM | null; pointer: PtM | null; phase: 'pivot' | 'angle' } | null;
    tf: (x: number, y: number) => [number, number];
    px: number;
  }
  let { handle, ends = null, rotating, tf, px }: Props = $props();
  const P = (p: PtM) => tf(p.x, p.y);
  /** im Drehpunkt-Schritt folgt das Drehpunkt-Symbol dem Zeiger */
  const pivotAt = $derived(rotating ? (rotating.phase === 'pivot' && rotating.pointer ? P(rotating.pointer) : P(rotating.pivot)) : [0, 0]);
</script>

{#if handle}
  {@const h = P(handle.at)}
  {@const c = P(handle.center)}
  <g class="rot-handle">
    <line class="stem" x1={c[0]} y1={c[1]} x2={h[0]} y2={h[1]} />
    <!-- Griff: Klick startet das Drehen (Drehpunkt = Mitte) -->
    <circle class="grip" data-fp-rot="1" cx={h[0]} cy={h[1]} r={px * 7} role="button" aria-label={t('Rotate (click, move, click)')}><title>{t('Rotate (click, move, click)')}</title></circle>
    <path class="arrow" pointer-events="none" d="M{h[0] - px * 3.5} {h[1] + px * 1.5} A {px * 3.6} {px * 3.6} 0 1 1 {h[0] + px * 3.4} {h[1] + px * 1.8} M{h[0] + px * 3.4} {h[1] + px * 1.8} l{px * 0.4} {-px * 2.6} M{h[0] + px * 3.4} {h[1] + px * 1.8} l{-px * 2.4} {-px * 0.6}" />
  </g>
{/if}
{#if ends}
  <g class="end-handles">
    {#each ends as p, i (i)}
      {@const c = P(p)}
      <rect class="grip" data-fp-fend={i} x={c[0] - px * 4.5} y={c[1] - px * 4.5} width={px * 9} height={px * 9} rx={px * 2} role="button" aria-label={t('Drag to change the length')}><title>{t('Drag to change the length')}</title></rect>
    {/each}
  </g>
{/if}
{#if rotating}
  {@const pv = P(rotating.pivot)}
  <g class="rot" pointer-events="none" aria-hidden="true">
    {#if rotating.phase === 'angle'}
      {#if rotating.ref}{@const r = P(rotating.ref)}<line class="ray ref" x1={pv[0]} y1={pv[1]} x2={r[0]} y2={r[1]} />{/if}
      {#if rotating.pointer}{@const q = P(rotating.pointer)}<line class="ray" x1={pv[0]} y1={pv[1]} x2={q[0]} y2={q[1]} />{/if}
    {/if}
    <circle class="pivot" cx={pivotAt[0]} cy={pivotAt[1]} r={px * 5} />
    <path class="pivot-x" d="M{pivotAt[0] - px * 8} {pivotAt[1]}H{pivotAt[0] + px * 8}M{pivotAt[0]} {pivotAt[1] - px * 8}V{pivotAt[1] + px * 8}" />
  </g>
{/if}

<style>
  .rot-handle .stem {
    stroke: var(--ui-select);
    stroke-width: 1;
    stroke-dasharray: 2 2;
    vector-effect: non-scaling-stroke;
    pointer-events: none;
  }
  .rot-handle .grip {
    fill: var(--white);
    stroke: var(--ui-select);
    stroke-width: 1.5;
    vector-effect: non-scaling-stroke;
    cursor: grab;
  }
  .end-handles .grip {
    fill: var(--white);
    stroke: var(--ui-select);
    stroke-width: 1.5;
    vector-effect: non-scaling-stroke;
    cursor: grab;
  }
  @media (hover: hover) and (pointer: fine) {
  .end-handles .grip:hover,
.rot-handle .grip:hover {
    fill: var(--frost-50);
  }
}
  .rot-handle .arrow,
  .rot .pivot-x {
    fill: none;
    stroke: var(--ui-select);
    stroke-width: 1.2;
    stroke-linecap: round;
    vector-effect: non-scaling-stroke;
  }
  .rot .ray {
    stroke: var(--ui-select);
    stroke-width: 1;
    vector-effect: non-scaling-stroke;
  }
  .rot .ray.ref {
    stroke-dasharray: 4 3;
    stroke-opacity: 0.7;
  }
  .rot .pivot {
    fill: var(--white);
    stroke: var(--ui-select);
    stroke-width: 1.5;
    vector-effect: non-scaling-stroke;
  }
</style>
