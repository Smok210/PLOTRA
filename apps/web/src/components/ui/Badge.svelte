<script lang="ts">
  import type { Snippet } from 'svelte';
  interface Props {
    /** value = Wertmarke (Violett, Geist Mono Variable, nur an Auswahl) · code = Kürzel/Norm/Format (Salbei, Geist Mono Variable)
     *  blue = Tarifmarke („Pro“) · grey = ruhig · green = Status auf Salbei · dark = veraltet, wie blue */
    tone?: 'green' | 'grey' | 'dark' | 'blue' | 'value' | 'code';
    children: Snippet;
  }
  let { tone = 'green', children }: Props = $props();
</script>

<span class="badge {tone}">{@render children()}</span>

<style>
  .badge {
    display: inline-flex;
    align-items: center;
    font: 500 12px/1.35 var(--font-family-sans);
    padding: 2px 7px;
    border-radius: var(--r-marke);
    white-space: nowrap;
  }
  .green {
    background: var(--salbei);
    color: var(--tinte);
  }
  .grey {
    background: var(--segment);
    color: var(--tinte-2);
  }
  /* Tarifmarke */
  .blue,
  .dark {
    background: var(--v-100);
    color: var(--v-500);
    font-weight: 600;
    padding: 3px 8px;
    line-height: 1.2;
  }
  /* Wertmarke: sitzt an Auswahlrahmen, Maß/Fläche des Gewählten */
  .value {
    background: var(--v-500);
    color: var(--white);
    font: 500 11.5px/1.3 var(--font-family-mono);
    font-variant-numeric: tabular-nums;
    padding: 3px 7px;
  }
  /* Kürzel/Format/Norm: DIN 277, § 6 SächsBO, DXF, PDF */
  .code {
    background: var(--salbei);
    color: var(--tinte);
    font: 500 11.5px/1.4 var(--font-family-mono);
    padding: 1px 6px;
  }
</style>
