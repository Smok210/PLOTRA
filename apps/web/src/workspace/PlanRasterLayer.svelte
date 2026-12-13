<script lang="ts">
  // Fassadenraster beim Ziehen eines Fensters (Nutzer 13.12.2026): Striche quer zur Fassade – untergeordnetes Raster fein, Feldgrenzen
  // kräftig, Feldmitten als Marke. Koordinaten gebäudelokal, `tf` bildet aufs Blatt ab. Fängt keine Klicks.
  import type { PtM } from '../lib/workspace/floorPlanDto';

  interface Props {
    ticks: { a: PtM; b: PtM; kind: 'minor' | 'major' | 'centre' }[];
    tf: (x: number, y: number) => [number, number];
  }
  let { ticks, tf }: Props = $props();
  const lines = $derived(ticks.map((g) => { const a = tf(g.a.x, g.a.y), b = tf(g.b.x, g.b.y); return { x1: a[0], y1: a[1], x2: b[0], y2: b[1], kind: g.kind }; }));
</script>

<g class="raster" pointer-events="none" aria-hidden="true">
  {#each lines as l, i (i)}
    <line class={l.kind} x1={l.x1} y1={l.y1} x2={l.x2} y2={l.y2} vector-effect="non-scaling-stroke" />
  {/each}
</g>

<style>
  .raster line { stroke: var(--ui-select); }
  .raster .minor { stroke-width: 0.75; stroke-opacity: 0.45; }
  .raster .major { stroke-width: 1.5; stroke-opacity: 0.9; }
  .raster .centre { stroke-width: 1; stroke-opacity: 0.7; stroke-dasharray: 2 2; }
</style>
