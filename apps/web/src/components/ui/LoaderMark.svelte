<script lang="ts">
  // Das Zeichen des Logos (P als Flurstück) als Ladezeichen: `lit` Grenzpunkte sitzen, die Kanten dazwischen sind gezogen,
  // die nächste wird gestrichelt abgesteckt; bei `complete` schließt sich der Umriss und die Fläche füllt sich.
  // Gebraucht vom Ladebild beim Öffnen eines Projekts (echte Schritte) und vom allgemeinen Ladebild (Schleife).
  interface Props {
    lit: number;
    complete?: boolean;
    size?: number;
  }
  let { lit, complete = false, size = 68 }: Props = $props();

  // Geometrie des Zeichens (public/plotra_symbol_weiss.svg, viewBox 100 × 140): Grenzpunkte im Umlaufsinn und die
  // Kanten dazwischen, an beiden Enden um den Punktradius gekürzt
  const POINTS: [number, number][] = [
    [12, 12],
    [88, 12],
    [88, 74],
    [48, 74],
    [48, 128],
    [12, 128]
  ];
  const R = 8.5;
  const EDGES = POINTS.map(([x1, y1], i) => {
    const [x2, y2] = POINTS[(i + 1) % POINTS.length];
    const len = Math.hypot(x2 - x1, y2 - y1);
    const ux = (x2 - x1) / len;
    const uy = (y2 - y1) / len;
    return { x1: x1 + ux * R, y1: y1 + uy * R, x2: x2 - ux * R, y2: y2 - uy * R };
  });
</script>

<svg class="zeichen" class:complete style:width="{size}px" viewBox="0 0 100 140" aria-hidden="true">
  <path class="flaeche" d="M12 12L88 12L88 74L48 74L48 128L12 128Z" />
  {#each EDGES as e, i (i)}
    <line class="spur" x1={e.x1} y1={e.y1} x2={e.x2} y2={e.y2} />
    <!-- Kante i führt von Punkt i zu Punkt i+1: gezogen, sobald ihr Zielpunkt sitzt; die nächste wird abgesteckt -->
    <line class="kante" class:gezogen={lit > i + 1 || complete} pathLength="1" x1={e.x1} y1={e.y1} x2={e.x2} y2={e.y2} />
    {#if !complete && lit === i + 1}
      <line class="absteckung" x1={e.x1} y1={e.y1} x2={e.x2} y2={e.y2} />
    {/if}
  {/each}
  {#each POINTS as [cx, cy], i (i)}
    <circle class="punkt" class:gesetzt={lit > i} class:ziel={!complete && lit === i} {cx} {cy} r={R} />
  {/each}
</svg>

<style>
  .zeichen {
    height: auto;
    overflow: visible;
  }
  .flaeche {
    fill: var(--v-300);
    fill-opacity: 0;
    transition: fill-opacity 420ms ease-out 160ms;
  }
  .complete .flaeche {
    fill-opacity: 0.22;
  }
  .spur {
    stroke: var(--g-linie);
    stroke-width: 8;
  }
  .kante {
    stroke: var(--v-300);
    stroke-width: 8;
    stroke-dasharray: 1;
    stroke-dashoffset: 1;
    transition: stroke-dashoffset 420ms cubic-bezier(0.2, 0.7, 0.2, 1);
  }
  .kante.gezogen {
    stroke-dashoffset: 0;
  }
  .absteckung {
    stroke: var(--v-300);
    stroke-width: 3;
    stroke-dasharray: 5 7;
    animation: abstecken 700ms linear infinite;
  }
  .punkt {
    fill: var(--g-800);
    stroke: var(--g-linie-stark);
    stroke-width: 6;
    transition: stroke 240ms ease-out;
  }
  .punkt.gesetzt {
    stroke: #fff;
    animation: setzen 380ms cubic-bezier(0.2, 0.7, 0.2, 1);
    transform-box: fill-box;
    transform-origin: center;
  }
  .punkt.ziel {
    stroke: var(--v-300);
    animation: anpeilen 1100ms ease-in-out infinite;
  }
  @keyframes abstecken {
    to {
      stroke-dashoffset: -12;
    }
  }
  @keyframes setzen {
    from {
      transform: scale(1.5);
    }
  }
  @keyframes anpeilen {
    50% {
      stroke-opacity: 0.35;
    }
  }
  @media (prefers-reduced-motion: reduce) {
    .kante,
    .flaeche,
    .punkt {
      transition: none;
    }
    .absteckung,
    .punkt.gesetzt,
    .punkt.ziel {
      animation: none;
    }
  }
</style>
