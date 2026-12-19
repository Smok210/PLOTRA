<script lang="ts">
  import { t, decimalSeparator } from '../../lib/i18n/index.svelte';
  // Slider mit Wertefeld (wie „Floor height [m]  3,2“).
  import { clampStep, normalizeNumberInput } from '../../lib/util/math';
  import type { Snippet } from 'svelte';
  import ReglerSpur from './ReglerSpur.svelte';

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
        <span class="slider-text" id={id}>
          <!-- Symbole vor Beschriftungen nur, wenn sie den Wert zeigen (lead, z. B. Dachneigung); statische Icons entfallen (Runde 2) -->
          {#if lead}<span class="lead">{@render lead()}</span>{/if}
          <span>{label}{#if unit && !showInput}<span class="unit"> {unit}</span>{/if}</span>
        </span>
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
  <ReglerSpur
    value={[value]}
    {min}
    {max}
    {step}
    {disabled}
    labelledby={label ? id : undefined}
    labels={[label ?? t('Value')]}
    valueText={(v) => `${v.toFixed(decimals).replace('.', decimalSeparator())}${unit ? ' ' + unit : ''}`}
    oninput={([v]) => {
      value = v;
      oninput?.(v);
    }}
    onchange={([v]) => onchange?.(v)}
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
    gap: 4px;
    flex: none;
  }
  /* Wert und Einheit in Geist Mono Variable */
  .unit {
    min-width: 1.4em;
    font: var(--p-gewicht-normal) var(--p-schrift-11)/1 var(--font-family-mono);
    color: var(--tinte-2);
  }
  .num {
    width: 3.6rem;
    height: var(--h-bedien);
    text-align: right;
    font: var(--p-gewicht-betont) var(--p-schrift-12)/1 var(--font-family-mono);
    font-variant-numeric: tabular-nums;
    padding: 0 6px;
    border: 1px solid var(--feld-kante); /* Feld als Fläche (19.12.2026) */
    border-radius: var(--r-knopf-s);
    background: var(--feld-grund);
    color: var(--tinte);
    transition: border-color var(--p-dauer-bedien) var(--p-kurve-aus), box-shadow var(--p-dauer-bedien) var(--p-kurve-aus);
  }
  @media (hover: hover) and (pointer: fine) {
  .num:hover {
    border-color: var(--p-feld-rand-hover);
  }
}
  .num:focus {
    border-color: transparent;
    background: var(--white);
    outline: 2px solid var(--fokus);
    outline-offset: 2px;
  }
</style>
