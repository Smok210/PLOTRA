<script lang="ts">
  // Wortmarke „Plotra.“ als feste Kontur aus packages/marke (19.12.2026). Farbe = currentColor.
  // hoehe = Höhe der Wortmarke (Versalhöhe + Überhang), z. B. '0.64em' oder 18.
  import { WORTMARKE } from '../../../../../packages/marke/wortmarke';
  interface Props {
    hoehe?: number | string;
    class?: string;
  }
  let { hoehe = '0.64em', class: klasse = '' }: Props = $props();
</script>

<svg
  class="wortmarke {klasse}"
  viewBox="0 0 {WORTMARKE.breite} {WORTMARKE.hoehe}"
  style:height={typeof hoehe === 'number' ? `${hoehe}px` : hoehe}
  aria-hidden="true"><path fill="currentColor" d={WORTMARKE.d} /></svg>

<style>
  .wortmarke {
    display: block;
    flex: none;
    width: auto;
    overflow: visible;
  }
</style>
