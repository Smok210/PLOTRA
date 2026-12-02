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
    font: var(--p-gewicht-betont) var(--p-schrift-12)/var(--p-zeile-klein) var(--font-family-sans);
    padding: 2px 6px;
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
    font-weight: var(--p-gewicht-betont);
    padding: 2px 8px;
    line-height: var(--p-zeile-eng);
  }
  /* Wertmarke: sitzt an Auswahlrahmen, Maß/Fläche des Gewählten */
  .value {
    background: var(--v-500);
    color: var(--white);
    font: var(--p-gewicht-betont) var(--p-schrift-11)/var(--p-zeile-ui) var(--font-family-mono);
    font-variant-numeric: tabular-nums;
    padding: 2px 6px;
  }
  /* Kürzel/Format/Norm: DIN 277, § 6 SächsBO, DXF, PDF */
  .code {
    background: var(--salbei);
    color: var(--tinte);
    font: var(--p-gewicht-betont) var(--p-schrift-11)/var(--p-zeile-klein) var(--font-family-mono);
    padding: 1px 6px;
  }
</style>
