<script lang="ts">
  import { t } from '../../lib/i18n/index.svelte';
  import ReglerSpur from './ReglerSpur.svelte';
  // Zwei-Griff-Slider (Avg. floors 5–12, Time range 06:00–18:00).
  interface Props {
    low: number;
    high: number;
    min: number;
    max: number;
    step?: number;
    label?: string;
    format?: (v: number) => string;
    ticks?: number[];
    onchange?: (low: number, high: number) => void;
  }
  let { low = $bindable(), high = $bindable(), min, max, step = 1, label: labelProp, format = (v) => String(v), ticks, onchange }: Props = $props();
  const label = $derived(labelProp ?? t('Range'));
</script>

<div class="range" role="group" aria-label={label}>
  <ReglerSpur
    value={[low, high]}
    {min}
    {max}
    {step}
    labels={[t('{label} minimum', { label }), t('{label} maximum', { label })]}
    valueText={format}
    oninput={([a, b]) => {
      low = a;
      high = b;
    }}
    onchange={([a, b]) => onchange?.(a, b)}
  />
  {#if ticks}
    <div class="ticks">
      {#each ticks as t (t)}
        <span style:left="{((t - min) / (max - min)) * 100}%">{format(t)}</span>
      {/each}
    </div>
  {/if}
</div>

<style>
  .range {
    position: relative;
    height: 22px;
    margin: 4px 0;
  }
  /* Spur auf der Höhe der alten Schiene (Mitte 11 px) */
  .range > :global(.regler) {
    height: 22px;
  }
  .range:has(.ticks) {
    height: 40px;
  }
  .ticks {
    position: absolute;
    left: 0;
    right: 0;
    top: 22px;
    font: var(--p-gewicht-normal) var(--p-schrift-11)/var(--p-zeile-ui) var(--font-family-mono);
    color: var(--tinte-2);
    font-variant-numeric: tabular-nums;
  }
  .ticks span {
    position: absolute;
    transform: translateX(-50%);
  }
</style>
