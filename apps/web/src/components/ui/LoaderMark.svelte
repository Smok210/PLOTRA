<script lang="ts">
  // Ladezeichen (Redesign 25.11.2026, Lovable „MarkLoader“): die zwei Flächen des PLOTRA-Zeichens gleiten entlang der
  // 45°-Fuge zusammen, die Fuge zeichnet sich dabei ein. Farbe = currentColor (Graphit auf Papier).
  // `lit`/`complete` stammen aus dem früheren Grenzpunkt-Zeichen und bleiben als Schnittstelle: complete = Zeichen steht still.
  interface Props {
    lit: number;
    complete?: boolean;
    size?: number;
  }
  let { lit, complete = false, size = 56 }: Props = $props();
</script>

<svg class="zeichen" class:complete data-lit={lit} style:width="{size}px" viewBox="-6 -6 52 52" aria-hidden="true">
  <path class="fuge" d="M-4 2L36 42" />
  <path class="oben" d="M0 0H28L40 12V28H22L0 6Z" />
  <path class="unten" d="M0 10L18 28V40H10L0 30Z" />
</svg>

<style>
  .zeichen {
    height: auto;
    overflow: visible;
  }
  .oben,
  .unten {
    fill: currentColor;
  }
  .fuge {
    fill: none;
    stroke: currentColor;
    stroke-width: 0.6;
    stroke-dasharray: 60;
    stroke-dashoffset: 60;
    opacity: 0.5;
    animation: fuge 1.8s cubic-bezier(0.6, 0, 0.2, 1) infinite;
  }
  .oben {
    animation: oben 1.8s cubic-bezier(0.6, 0, 0.2, 1) infinite;
  }
  .unten {
    animation: unten 1.8s cubic-bezier(0.6, 0, 0.2, 1) infinite;
  }
  .complete .oben,
  .complete .unten {
    animation: none;
  }
  .complete .fuge {
    animation: none;
    opacity: 0;
  }
  @keyframes oben {
    0%,
    100% {
      transform: translate(4px, -4px);
      opacity: 0.35;
    }
    40%,
    70% {
      transform: none;
      opacity: 1;
    }
  }
  @keyframes unten {
    0%,
    100% {
      transform: translate(-4px, 4px);
      opacity: 0.35;
    }
    40%,
    70% {
      transform: none;
      opacity: 1;
    }
  }
  @keyframes fuge {
    0% {
      stroke-dashoffset: 60;
    }
    40% {
      stroke-dashoffset: 0;
      opacity: 0.5;
    }
    70%,
    100% {
      stroke-dashoffset: 0;
      opacity: 0;
    }
  }
  @media (prefers-reduced-motion: reduce) {
    .oben,
    .unten,
    .fuge {
      animation: none;
      opacity: 1;
    }
    .fuge {
      opacity: 0;
    }
  }
</style>
