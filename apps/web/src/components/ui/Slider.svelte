<script lang="ts">
  import { t, decimalSeparator } from '../../lib/i18n/index.svelte';
  // Slider mit Wertefeld (wie „Floor height [m]  3,2“).
  import { clampStep, normalizeNumberInput } from '../../lib/util/math';
  import type { Snippet } from 'svelte';

  interface Props {
    value: number;
    min: number;
    max: number;
    step?: number;
    label?: string;
    unit?: string;
    decimals?: number;
    showInput?: boolean;
    disabled?: boolean;
    /** deprecated: static pictograms before labels are no longer shown */
    icon?: string;
    /** live pictogram in front of the label (e.g. a Glyph that follows the value) */
    lead?: Snippet;
    oninput?: (v: number) => void;
    onchange?: (v: number) => void;
  }
  let {
    value = $bindable(),
    min,
    max,
    step = 1,
    label,
    unit,
    decimals = 1,
    showInput = true,
    disabled = false,
    lead,
    oninput,
    onchange
  }: Props = $props();
  const id = `sl-${Math.random().toString(36).slice(2, 8)}`;
  const pct = $derived(((value - min) / (max - min || 1)) * 100);
  let draft = $state<string | null>(null);

  function commitDraft() {
    if (draft === null) return;
    const n = parseFloat(normalizeNumberInput(draft));
    draft = null;
    if (Number.isNaN(n)) return;
    value = clampStep(n, min, max, step);
    onchange?.(value);
  }
</script>

<div class="slidecontainer" class:disabled>
  {#if label || showInput}
    <div class="value-wrapper">
      {#if label}
        <label class="slider-text" for={id}>
          <!-- Symbole vor Beschriftungen nur, wenn sie den Wert zeigen (lead, z. B. Dachneigung); statische Icons entfallen (Runde 2) -->
          {#if lead}<span class="lead">{@render lead()}</span>{/if}
          <span>{label}{#if unit && !showInput}<span class="unit"> {unit}</span>{/if}</span>
        </label>
      {/if}
      {#if showInput}
        <span class="field">
        <input
          class="num tabular"
          aria-label={label ?? t('Value')}
          inputmode="decimal"
          {disabled}
          value={draft ?? value.toFixed(decimals).replace('.', decimalSeparator())}
          oninput={(e) => (draft = (e.currentTarget as HTMLInputElement).value)}
          onblur={commitDraft}
          onkeydown={(e) => e.key === 'Enter' && (e.currentTarget as HTMLInputElement).blur()}
        />{#if unit}<span class="unit">{unit}</span>{/if}
        </span>
      {/if}
    </div>
  {/if}
  <input
    {id}
    type="range"
    class="slider"
    {min}
    {max}
    {step}
    {disabled}
    style:--pct="{pct}%"
    {value}
    oninput={(e) => {
      value = Number((e.currentTarget as HTMLInputElement).value);
      oninput?.(value);
    }}
    onchange={() => onchange?.(value)}
  />
</div>

<style>
  .slidecontainer {
    display: flex;
    flex-direction: column;
    gap: 0.4rem;
    width: 100%;
  }
  .value-wrapper {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 0.5rem;
  }
  .slider-text {
    display: inline-flex;
    align-items: center;
    gap: 8px;
    min-width: 0;
    font-size: var(--ui-fs-1);
    color: var(--ui-text-2);
  }
  .lead {
    display: inline-flex;
    color: var(--ui-text);
  }
  /* Einheit als Suffix am Wertefeld, in --ui-text-3 (DESIGN.md) */
  .field {
    display: inline-flex;
    align-items: center;
    gap: 5px;
    flex: none;
  }
  /* Wert und Einheit in Geist Mono Variable */
  .unit {
    min-width: 1.4em;
    font: 400 11.5px/1 var(--font-family-mono);
    color: var(--tinte-2);
  }
  .num {
    width: 3.6rem;
    height: 28px;
    text-align: right;
    font: 500 12.5px/1 var(--font-family-mono);
    font-variant-numeric: tabular-nums;
    padding: 0 7px;
    border: 1px solid var(--linie);
    border-radius: var(--r-knopf-s);
    background: var(--white);
    color: var(--tinte);
    transition: border-color 160ms var(--kurve), box-shadow 160ms var(--kurve);
  }
  .num:hover {
    border-color: var(--linie-knopf);
  }
  .num:focus {
    outline: none;
    border-color: var(--zustand);
    box-shadow: 0 0 0 3px var(--v-100);
  }
  .slider {
    appearance: none;
    width: 100%;
    height: 16px;
    background: transparent;
    cursor: pointer;
  }
  /* Website-Sprache: Schiene 4 px var(--frost-50), Füllung Violett (harter Stopp), Griff = Ringgriff weiß mit violettem Ring */
  .slider::-webkit-slider-runnable-track {
    height: 4px;
    border-radius: 2px;
    background: linear-gradient(to right, var(--v-500) var(--pct), var(--segment) var(--pct));
  }
  .slider::-moz-range-track {
    height: 4px;
    border-radius: 2px;
    background: linear-gradient(to right, var(--v-500) var(--pct), var(--segment) var(--pct));
  }
  .slider::-webkit-slider-thumb {
    appearance: none;
    box-sizing: border-box;
    width: 14px;
    height: 14px;
    margin-top: -5px;
    border-radius: 50%;
    background: var(--white);
    border: 2px solid var(--v-500);
    transition: box-shadow 160ms var(--kurve);
  }
  .slider::-moz-range-thumb {
    box-sizing: border-box;
    width: 14px;
    height: 14px;
    border-radius: 50%;
    background: var(--white);
    border: 2px solid var(--v-500);
    transition: box-shadow 160ms var(--kurve);
  }
  .slider:hover::-webkit-slider-thumb,
  .slider:focus-visible::-webkit-slider-thumb {
    box-shadow: 0 0 0 4px var(--v-100);
  }
  .slider:hover::-moz-range-thumb,
  .slider:focus-visible::-moz-range-thumb {
    box-shadow: 0 0 0 4px var(--v-100);
  }
  .slider:focus-visible {
    outline: none;
  }
  .disabled .slider {
    cursor: default;
  }
  .disabled .slider::-webkit-slider-runnable-track {
    background: linear-gradient(to right, var(--linie-knopf) var(--pct), var(--segment) var(--pct));
  }
  .disabled .slider::-webkit-slider-thumb {
    border-color: var(--grey-400);
    box-shadow: none;
  }
  .disabled .slider::-moz-range-thumb {
    border-color: var(--grey-400);
    box-shadow: none;
  }
</style>
