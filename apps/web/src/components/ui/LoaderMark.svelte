<script lang="ts">
  // Ladezeichen nur aus dem Logo (Nutzer 03.12.2026: „Die Animation sollte nur mit dem Logo selbst zu tun haben“): über einer
  // blassen Spur des Zeichens schwenken die vier Baufeld-Ecken nacheinander im Uhrzeigersinn ein – je Ladeschritt eine; ist alles
  // geladen, macht das ganze Zeichen eine Vierteldrehung und steht (danach sieht es genau aus wie das Logo).
  // `lit` (0…5) folgt dem Ladefortschritt (ProjectLoader: fertige Datenpakete; PageLoader: Schleife), `complete` = Zeichen steht.
  // Farbe = currentColor. Reduzierte Bewegung: ohne Übergänge.
  interface Props {
    lit: number;
    complete?: boolean;
    size?: number;
  }
  let { lit, complete = false, size = 56 }: Props = $props();

  const ECKE = 'M17.2 14.8V1L20.4 11.6L31 14.8Z';
  // oben rechts, unten rechts, unten links, oben links – im Uhrzeigersinn
  const ECKEN = [0, 90, 180, 270];
  /** gesetzte Ecken: je Schritt eine (0…4); fertig = alle */
  const placed = $derived(complete ? 4 : Math.max(0, Math.min(4, lit)));
</script>

<svg class="zeichen" class:complete style:width="{size}px" viewBox="0 0 32 32" aria-hidden="true">
  <g class="spur">
    {#each ECKEN as w (w)}<path d={ECKE} transform={w ? `rotate(${w} 16 16)` : undefined} />{/each}
  </g>
  <g class="marke">
    {#each ECKEN as w, i (w)}
      <g class="ecke" class:an={i < placed} style:--i={i}>
        <path d={ECKE} transform={w ? `rotate(${w} 16 16)` : undefined} />
      </g>
    {/each}
  </g>
</svg>

<style>
  .zeichen {
    height: auto;
    overflow: visible;
    --kurve: cubic-bezier(0.6, 0, 0.2, 1);
  }
  .spur {
    fill: currentColor;
    opacity: 0.1;
    transition: opacity 360ms var(--kurve);
  }
  .marke,
  .ecke {
    transform-box: view-box;
    transform-origin: 16px 16px;
  }
  .ecke {
    fill: currentColor;
    opacity: 0;
    /* noch nicht gesetzt: eine Vierteldrehung zurück und kleiner – die Ecke schwenkt wie ein Zeiger an ihren Platz */
    transform: rotate(-90deg) scale(0.55);
    transition:
      transform 460ms var(--kurve),
      opacity 300ms var(--kurve);
  }
  .ecke.an {
    opacity: 1;
    transform: none;
  }
  /* fertig: Vierteldrehung des ganzen Zeichens, die Spur tritt zurück */
  .marke {
    transition: transform 640ms var(--kurve) 120ms;
  }
  .complete .marke {
    transform: rotate(90deg);
  }
  .complete .spur {
    opacity: 0;
  }
  @media (prefers-reduced-motion: reduce) {
    .spur,
    .ecke,
    .marke {
      transition: none;
    }
  }
</style>
