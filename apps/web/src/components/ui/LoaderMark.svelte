<script lang="ts">
  // Ladezeichen nur aus dem Logo (Nutzer 03.12.2026: „Die Animation sollte nur mit dem Logo selbst zu tun haben“): über einer
  // blassen Spur des Zeichens schwenken die vier Baufeld-Ecken nacheinander im Uhrzeigersinn ein – je Ladeschritt eine; ist alles
  // geladen, macht das ganze Zeichen eine Vierteldrehung und steht (danach sieht es genau aus wie das Logo).
  // `lit` (0…5) folgt dem Ladefortschritt (ProjectLoader: fertige Datenpakete; PageLoader: Schleife), `complete` = Zeichen steht.
  // Farbe = currentColor. Reduzierte Bewegung: ohne Übergänge.
  // Schleife (PageLoader) läuft nur im Uhrzeigersinn (Nutzer 05.12.2026: „nicht zurückspringen“): `turns` zählt die
  // Vierteldrehungen hoch, statt die Drehung zurückzunehmen; `leaving` lässt die Ecken nach vorn ausschwenken. Ein- und Ausschwenken
  // sind Keyframes mit festem Anfang: auch wenn der Browser Zeitgeber zusammenlegt (Seite beschäftigt), läuft nichts rückwärts.
  interface Props {
    lit: number;
    complete?: boolean;
    size?: number;
    /** Vierteldrehungen des ganzen Zeichens; ohne Angabe eine, sobald es fertig ist */
    turns?: number;
    /** die gesetzten Ecken schwenken im Uhrzeigersinn aus */
    leaving?: boolean;
  }
  let { lit, complete = false, size = 56, turns, leaving = false }: Props = $props();
  const dreh = $derived((turns ?? (complete ? 1 : 0)) * 90);

  const ECKE = 'M17.2 14.8V1L20.4 11.6L31 14.8Z';
  // oben rechts, unten rechts, unten links, oben links – im Uhrzeigersinn
  const ECKEN = [0, 90, 180, 270];
  /** gesetzte Ecken: je Schritt eine (0…4); fertig = alle */
  const placed = $derived(complete ? 4 : Math.max(0, Math.min(4, lit)));
</script>

<svg class="zeichen" class:complete style:width="{size}px" style:--dreh="{dreh}deg" viewBox="0 0 32 32" aria-hidden="true">
  <g class="spur">
    {#each ECKEN as w (w)}<path d={ECKE} transform={w ? `rotate(${w} 16 16)` : undefined} />{/each}
  </g>
  <g class="marke">
    {#each ECKEN as w, i (w)}
      <g class="ecke" class:an={i < placed && !leaving} class:ab={i < placed && leaving} style:--i={i}>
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
  }
  /* setzen: aus einer Vierteldrehung zurück und kleiner – die Ecke schwenkt wie ein Zeiger an ihren Platz */
  .ecke.an {
    opacity: 1;
    animation: ein 460ms var(--kurve) backwards;
  }
  /* ausschwenken: dieselbe Bewegung nach vorn weiter (im Uhrzeigersinn), eine Ecke nach der anderen */
  .ecke.ab {
    animation: aus 420ms var(--kurve) calc(var(--i) * 80ms) backwards;
  }
  @keyframes ein {
    from {
      opacity: 0;
      transform: rotate(-90deg) scale(0.55);
    }
    65% {
      opacity: 1;
    }
  }
  @keyframes aus {
    from {
      opacity: 1;
      transform: none;
    }
    35% {
      opacity: 1;
    }
    to {
      opacity: 0;
      transform: rotate(90deg) scale(0.55);
    }
  }
  /* fertig: Vierteldrehung des ganzen Zeichens, die Spur tritt zurück. Die Drehung wird nur weitergezählt, nie zurückgenommen */
  .marke {
    transform: rotate(var(--dreh, 0deg));
    transition: transform 640ms var(--kurve) 120ms;
  }
  .complete .spur {
    opacity: 0;
  }
  @media (prefers-reduced-motion: reduce) {
    .spur,
    .marke {
      transition: none;
    }
    .ecke {
      animation: none !important;
    }
  }
</style>
