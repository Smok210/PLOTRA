<script lang="ts">
  import { t } from '../../lib/i18n/index.svelte';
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
  const pl = $derived(((low - min) / (max - min)) * 100);
  const ph = $derived(((high - min) / (max - min)) * 100);
</script>

<div class="range" role="group" aria-label={label}>
  <div class="track">
    <div class="fill" style:left="{pl}%" style:width="{ph - pl}%"></div>
  </div>
  <input
    type="range"
    class="multi-range-min"
    aria-label={t('{label} minimum', { label })}
    {min}
    {max}
    {step}
    value={low}
    oninput={(e) => {
      low = Math.min(Number((e.currentTarget as HTMLInputElement).value), high);
    }}
    onchange={() => onchange?.(low, high)}
  />
  <input
    type="range"
    class="multi-range-max"
    aria-label={t('{label} maximum', { label })}
    {min}
    {max}
    {step}
    value={high}
    oninput={(e) => {
      high = Math.max(Number((e.currentTarget as HTMLInputElement).value), low);
    }}
    onchange={() => onchange?.(low, high)}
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
  .range:has(.ticks) {
    height: 40px;
  }
  .track {
    position: absolute;
    left: 0;
    right: 0;
    top: 9px;
    height: 4px;
    background: var(--segment);
    border-radius: 2px;
    overflow: hidden;
  }
  .fill {
    position: absolute;
    top: 0;
    bottom: 0;
    background: var(--v-500);
  }
  input {
    position: absolute;
    left: 0;
    top: 0;
    width: 100%;
    height: 22px;
    appearance: none;
    background: transparent;
    pointer-events: none;
    margin: 0;
  }
  input::-webkit-slider-thumb {
    appearance: none;
    pointer-events: all;
    box-sizing: border-box;
    width: 14px;
    height: 14px;
    border-radius: 50%;
    background: var(--white);
    border: 2px solid var(--v-500);
    cursor: pointer;
    transition: box-shadow 160ms var(--kurve);
  }
  input::-webkit-slider-thumb:hover,
  input:focus-visible::-webkit-slider-thumb {
    box-shadow: 0 0 0 4px var(--v-100);
  }
  input:focus-visible {
    outline: none;
  }
  input::-moz-range-thumb {
    pointer-events: all;
    box-sizing: border-box;
    width: 14px;
    height: 14px;
    border-radius: 50%;
    background: var(--white);
    border: 2px solid var(--v-500);
    cursor: pointer;
  }
  input:focus-visible::-moz-range-thumb {
    box-shadow: 0 0 0 4px var(--v-100);
  }
  .ticks {
    position: absolute;
    left: 0;
    right: 0;
    top: 22px;
    font: 400 11px/1.3 var(--font-family-mono);
    color: var(--tinte-2);
    font-variant-numeric: tabular-nums;
  }
  .ticks span {
    position: absolute;
    transform: translateX(-50%);
  }
</style>
