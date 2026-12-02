<script lang="ts">
  // Live-Maße beim Ziehen im Grundriss-Editor (lichte Raumtiefen, Möbelabstände, Pfeiler): Maßlinie mit Endstrichen und Wert in m.
  // Koordinaten gebäudelokal; `tf` bildet sie aufs Blatt ab wie im übrigen PlanSheet. Fängt keine Klicks.
  import { formatNumber } from '../lib/util/math';
  import type { LiveDim } from '../lib/workspace/planLiveDims';

  interface Props {
    dims: LiveDim[];
    tf: (x: number, y: number) => [number, number];
    /** Schriftgröße in Planeinheiten */
    fs: number;
  }
  let { dims, tf, fs }: Props = $props();

  const shown = $derived(
    dims.map((m) => {
      const [x1, y1] = tf(m.a.x, m.a.y), [x2, y2] = tf(m.b.x, m.b.y);
      const l = Math.hypot(x2 - x1, y2 - y1) || 1;
      // Endstriche quer zur Maßlinie
      const k = fs * 0.25, nx = (-(y2 - y1) / l) * k, ny = ((x2 - x1) / l) * k;
      return { x1, y1, x2, y2, nx, ny, mx: (x1 + x2) / 2, my: (y1 + y2) / 2, text: `${formatNumber(m.value, 2)} m` };
    })
  );
</script>

<g class="live-dims" pointer-events="none" aria-hidden="true">
  {#each shown as m, i (i)}
    <line x1={m.x1} y1={m.y1} x2={m.x2} y2={m.y2} />
    <line x1={m.x1 - m.nx} y1={m.y1 - m.ny} x2={m.x1 + m.nx} y2={m.y1 + m.ny} />
    <line x1={m.x2 - m.nx} y1={m.y2 - m.ny} x2={m.x2 + m.nx} y2={m.y2 + m.ny} />
    <text x={m.mx} y={m.my} dy="0.35em" font-size={fs * 0.55} text-anchor="middle">{m.text}</text>
  {/each}
</g>

<style>
  .live-dims line {
    stroke: var(--ui-select);
    stroke-width: 1;
    vector-effect: non-scaling-stroke;
  }
  .live-dims text {
    fill: var(--ui-select);
    font-weight: var(--p-gewicht-betont);
    paint-order: stroke;
    stroke: var(--white);
    stroke-width: 3px;
    stroke-linejoin: round;
    vector-effect: non-scaling-stroke;
  }
</style>
