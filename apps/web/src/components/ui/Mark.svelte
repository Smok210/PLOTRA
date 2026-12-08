<script lang="ts">
  // Zeichen der Marke „Farbfeld“ (12/2026, gleich der Website `komponenten/neu/Marke.tsx`): vier Baufeld-Ecken bilden ein
  // Achskreuz, die Schlitze sind die Flurstücksgrenzen. Farbe = currentColor.
  interface Props {
    size?: number | string;
    class?: string;
  }
  let { size = 24, class: klasse = '' }: Props = $props();
  const ECKE = 'M17.2 14.8V1L20.4 11.6L31 14.8Z';
</script>

<svg class="mark {klasse}" viewBox="0 0 32 32" width={size} height={size} aria-hidden="true">
  <g fill="currentColor">
    {#each [0, 90, 180, 270] as w (w)}<path d={ECKE} transform={w ? `rotate(${w} 16 16)` : undefined} />{/each}
  </g>
</svg>

<style>
  .mark {
    display: block;
    flex: none;
  }
</style>
