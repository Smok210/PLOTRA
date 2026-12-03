<script lang="ts">
  // Ladezeichen „Vom Grundstück zum Grundriss“ (Nutzer 03.12.2026, neue Ladeanimation): das Flurstück zeichnet sich als feine Linie,
  // darin das Baufeld mit leichter Petrol-Fläche, Grundrisslinien teilen es in Räume – zuletzt gleiten die vier Ecken des
  // PLOTRA-Zeichens aus den Baufeld-Ecken zusammen, Grundstück und Plan treten zurück.
  // `lit` (0…5) folgt dem Ladefortschritt (ProjectLoader: fertige Datenpakete; PageLoader: Schleife), `complete` = Zeichen steht.
  // Farbe = currentColor (Tinte), Fläche Petrol. Reduzierte Bewegung: ohne Übergänge.
  interface Props {
    lit: number;
    complete?: boolean;
    size?: number;
  }
  let { lit, complete = false, size = 56 }: Props = $props();

  const ECKE = 'M17.2 14.8V1L20.4 11.6L31 14.8Z';
  // Ecke oben rechts, unten rechts, unten links, oben links: Herkunft an der jeweiligen Baufeld-Ecke
  const ECKEN = [
    { w: 0, dx: 11, dy: -9 },
    { w: 90, dx: 11, dy: 9 },
    { w: 180, dx: -11, dy: 9 },
    { w: 270, dx: -11, dy: -9 }
  ];
  const stage = $derived(complete ? 6 : Math.max(0, Math.min(5, lit)));
</script>

<svg class="zeichen" data-stage={stage} class:complete style:width="{size}px" viewBox="0 0 64 64" aria-hidden="true">
  <!-- Flurstück: unregelmäßiges Viereck -->
  <path class="flur" pathLength="100" d="M7 15L53 6L59 51L11 58Z" style:--draw={stage >= 2 ? 0 : stage >= 1 ? 52 : 100} />
  <!-- Baufeld: Rechteck mit Abstand zur Grenze -->
  <rect class="baufeld" x="17" y="19" width="30" height="27" pathLength="100" style:--draw={stage >= 3 ? 0 : 100} class:an={stage >= 3} />
  <!-- Grundriss: Wohnungstrennwand, Flur, Zimmerwand -->
  <path class="wand" pathLength="100" d="M31 19V46" style:--draw={stage >= 4 ? 0 : 100} />
  <path class="wand w2" pathLength="100" d="M31 33H47" style:--draw={stage >= 4 ? 0 : 100} />
  <path class="wand w3" pathLength="100" d="M39 33V46" style:--draw={stage >= 5 ? 0 : 100} />
  <!-- Zeichen: vier Ecken aus den Baufeld-Ecken -->
  <g class="marke" transform="translate(32 32) scale(0.86) translate(-16 -16)">
    {#each ECKEN as e, i (e.w)}
      <g class="ecke" style:--dx="{e.dx}px" style:--dy="{e.dy}px" style:--i={i}>
        <path d={ECKE} transform={e.w ? `rotate(${e.w} 16 16)` : undefined} />
      </g>
    {/each}
  </g>
</svg>

<style>
  .zeichen {
    height: auto;
    overflow: visible;
    --kurve: cubic-bezier(0.6, 0, 0.2, 1);
    --dauer: 420ms;
  }
  .flur,
  .baufeld,
  .wand {
    fill: none;
    stroke: currentColor;
    stroke-linecap: round;
    stroke-linejoin: round;
    stroke-dasharray: 100;
    stroke-dashoffset: var(--draw);
    transition:
      stroke-dashoffset var(--dauer) var(--kurve),
      opacity var(--dauer) var(--kurve),
      fill-opacity var(--dauer) var(--kurve);
  }
  .flur {
    stroke-width: 0.9;
    opacity: 0.55;
  }
  .baufeld {
    stroke-width: 1.1;
    fill: var(--petrol-100, #3e7c80);
    fill-opacity: 0;
  }
  .baufeld.an {
    fill-opacity: 0.12;
  }
  .wand {
    stroke-width: 1.1;
  }
  .w2 {
    transition-delay: 90ms;
  }
  .ecke {
    fill: currentColor;
    opacity: 0;
    transform: translate(var(--dx), var(--dy)) scale(0.6);
    transform-box: fill-box;
    transform-origin: center;
    transition:
      transform var(--dauer) var(--kurve),
      opacity var(--dauer) var(--kurve);
  }
  /* fertig: das Zeichen setzt sich zusammen, Grundstück und Plan treten zurück */
  .complete .ecke {
    opacity: 1;
    transform: none;
    transition-delay: calc(var(--i) * 70ms);
  }
  .complete .flur,
  .complete .wand,
  .complete .baufeld {
    opacity: 0.14;
  }
  .complete .baufeld {
    fill-opacity: 0;
  }
  @media (prefers-reduced-motion: reduce) {
    .flur,
    .baufeld,
    .wand,
    .ecke {
      transition: none;
    }
  }
</style>
