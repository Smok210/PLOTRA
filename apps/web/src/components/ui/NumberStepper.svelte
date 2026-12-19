<script lang="ts">
  import { t, decimalSeparator } from '../../lib/i18n/index.svelte';
  // − | Wert | +  mit Clamp; −/+ an Grenzen deaktiviert. Direkteingabe wird beim Verlassen geklemmt.
  import { clampStep, normalizeNumberInput } from '../../lib/util/math';
  import Icon from './Icon.svelte';

  interface Props {
    value: number;
    min?: number;
    max?: number;
    step?: number;
    label?: string;
    size?: 'default' | 'sm';
    disabled?: boolean;
    decimals?: number;
    onchange?: (v: number) => void;
  }
  let { value = $bindable(), min = -Infinity, max = Infinity, step = 1, label: labelProp, size = 'default', disabled = false, decimals = 0, onchange }: Props =
    $props();

  const label = $derived(labelProp ?? t('Value'));
  let draft = $state('');
  let editing = $state(false);

  function commit(v: number) {
    const next = clampStep(v, min, max, step);
    if (next !== value) {
      value = next;
      onchange?.(next);
    }
  }
  function onBlur() {
    editing = false;
    const n = parseFloat(normalizeNumberInput(draft));
    if (!Number.isNaN(n)) commit(n);
  }
</script>

<div class="stepper {size}" class:disabled role="group" aria-label={label}>
  <button class="step-btn" aria-label={t('Decrease {label}', { label })} disabled={disabled || value <= min} onclick={() => commit(value - step)}>
    <Icon name="minus" size={14} />
  </button>
  <span class="sep"></span>
  <input
    class="step-value tabular"
    inputmode="decimal"
    aria-label={label}
    {disabled}
    value={editing ? draft : value.toFixed(decimals).replace('.', decimalSeparator())}
    onfocus={() => {
      editing = true;
      draft = value.toFixed(decimals).replace('.', decimalSeparator());
    }}
    oninput={(e) => (draft = (e.currentTarget as HTMLInputElement).value)}
    onblur={onBlur}
    onkeydown={(e) => {
      if (e.key === 'Enter') (e.currentTarget as HTMLInputElement).blur();
      if (e.key === 'ArrowUp') {
        e.preventDefault();
        commit(value + step);
      }
      if (e.key === 'ArrowDown') {
        e.preventDefault();
        commit(value - step);
      }
    }}
  />
  <span class="sep"></span>
  <button class="step-btn" aria-label={t('Increase {label}', { label })} disabled={disabled || value >= max} onclick={() => commit(value + step)}>
    <Icon name="plus" size={14} />
  </button>
</div>

<style>
  /* Zahlenfeld = Wert: Geist Mono Variable 500, rechtsbündig; Stepper-Knöpfe innen 24×24, Radius 5 */
  .stepper {
    display: inline-flex;
    align-items: center;
    gap: 2px;
    padding: 0 6px;
    border: 1px solid var(--feld-kante);
    border-radius: var(--r-knopf);
    background: var(--feld-grund);
    height: var(--h-gross);
    transition: border-color var(--p-dauer-bedien) var(--p-kurve-aus), box-shadow var(--p-dauer-bedien) var(--p-kurve-aus);
  }
  @media (hover: hover) and (pointer: fine) {
  .stepper:hover:not(.disabled) {
    border-color: var(--p-feld-rand-hover);
  }
}
  .stepper:focus-within {
    border-color: transparent;
    background: var(--white);
    outline: 2px solid var(--fokus);
    outline-offset: 2px;
  }
  .step-btn {
    width: 24px;
    height: 24px;
    flex: none;
    display: flex;
    align-items: center;
    justify-content: center;
    border-radius: var(--r-reiter);
    color: var(--tinte-2);
    transition: background-color var(--p-dauer-bedien) var(--p-kurve-aus), color var(--p-dauer-bedien) var(--p-kurve-aus);
  }
  @media (hover: hover) and (pointer: fine) {
  .step-btn:hover:not(:disabled) {
    background: var(--hover);
    color: var(--tinte);
  }
}
  .step-btn:disabled {
    color: var(--linie-knopf);
    cursor: not-allowed;
  }
  .sep {
    display: none;
  }
  .step-value {
    width: 56px;
    border: none;
    text-align: center;
    font: var(--p-gewicht-betont) var(--p-schrift-12)/1 var(--font-family-mono);
    font-variant-numeric: tabular-nums;
    color: var(--tinte);
    background: transparent;
  }
  .step-value:focus {
    outline: none;
  }
  .sm {
    height: var(--h-bedien);
    padding: 0 2px;
    border-radius: var(--r-knopf-s);
  }
  .sm .step-btn {
    width: 24px;
    height: 24px;
  }
  .sm .step-value {
    width: 40px;
    font-size: var(--p-schrift-12);
  }
  .disabled {
    background: var(--segment);
    border-color: transparent;
    opacity: 0.7;
  }
</style>
