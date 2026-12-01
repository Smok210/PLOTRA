<script lang="ts">
  // Ladezeichen (Marke „Farbfeld“, 01.12.2026): die vier Baufeld-Ecken des Zeichens gleiten nacheinander aus der Diagonale
  // ins Achskreuz, das Fadenkreuz zeichnet sich dabei leise ein. Farbe = currentColor (Graphit auf Papier).
  // `lit`/`complete` stammen aus dem früheren Grenzpunkt-Zeichen und bleiben als Schnittstelle: complete = Zeichen steht still.
  interface Props {
    lit: number;
    complete?: boolean;
    size?: number;
  }
  let { lit, complete = false, size = 56 }: Props = $props();
  const ECKE = 'M17.2 14.8V1L20.4 11.6L31 14.8Z';
  // Ecke oben rechts, unten rechts, unten links, oben links: Richtung, aus der sie kommt
  const ECKEN = [
    { w: 0, dx: 1, dy: -1 },
    { w: 90, dx: 1, dy: 1 },
    { w: 180, dx: -1, dy: 1 },
    { w: 270, dx: -1, dy: -1 }
  ];
</script>

<svg class="zeichen" class:complete data-lit={lit} style:width="{size}px" viewBox="-4 -4 40 40" aria-hidden="true">
  <path class="kreuz" d="M16 -2V34M-2 16H34" />
  {#each ECKEN as e, i (e.w)}
    <g class="ecke" style:--dx="{e.dx * 2.5}px" style:--dy="{e.dy * 2.5}px" style:--i={i}>
      <path d={ECKE} transform={e.w ? `rotate(${e.w} 16 16)` : undefined} />
    </g>
  {/each}
</svg>

<style>
  .zeichen {
    height: auto;
    overflow: visible;
  }
  .ecke {
    fill: currentColor;
    animation: ecke 1.8s cubic-bezier(0.6, 0, 0.2, 1) infinite;
    animation-delay: calc(var(--i) * 90ms);
  }
  .kreuz {
    fill: none;
    stroke: currentColor;
    stroke-width: 0.35;
    stroke-dasharray: 36;
    stroke-dashoffset: 36;
    opacity: 0.4;
    animation: kreuz 1.8s cubic-bezier(0.6, 0, 0.2, 1) infinite;
  }
  .complete .ecke {
    animation: none;
  }
  .complete .kreuz {
    animation: none;
    opacity: 0;
  }
  @keyframes ecke {
    0%,
    100% {
      transform: translate(var(--dx), var(--dy));
      opacity: 0.3;
    }
    40%,
    70% {
      transform: none;
      opacity: 1;
    }
  }
  @keyframes kreuz {
    0% {
      stroke-dashoffset: 36;
    }
    40%,
    70% {
      stroke-dashoffset: 0;
    }
    100% {
      stroke-dashoffset: -36;
    }
  }
  @media (prefers-reduced-motion: reduce) {
    .ecke,
    .kreuz {
      animation: none;
    }
    .kreuz {
      opacity: 0;
    }
  }
</style>
