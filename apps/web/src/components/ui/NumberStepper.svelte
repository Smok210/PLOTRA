<script lang="ts">
  import { t, decimalSeparator } from '../../lib/i18n/index.svelte';
  // − | Wert | +  mit Clamp; −/+ an Grenzen deaktiviert. Direkteingabe wird beim Verlassen geklemmt.
  import { clampStep } from '../../lib/util/math';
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
    const n = parseFloat(draft.replace(/\s/g, '').replace(',', '.'));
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
  .stepper {
    display: inline-flex;
    align-items: stretch;
    border: 1px solid var(--grey-200);
    border-radius: var(--radius-md);
    background: var(--white);
    overflow: hidden;
    height: 38px;
  }
  .stepper:focus-within {
    border-color: var(--focus-ring-color);
  }
  .step-btn {
    width: 36px;
    display: flex;
    align-items: center;
    justify-content: center;
    color: var(--grey-600);
  }
  .step-btn:hover:not(:disabled) {
    background: var(--ui-hover);
  }
  .step-btn:disabled {
    color: var(--grey-300);
    cursor: not-allowed;
  }
  .sep {
    width: 1px;
    background: var(--grey-200);
  }
  .step-value {
    width: 60px;
    border: none;
    text-align: center;
    font-size: var(--fs-h6);
    color: var(--grey-700);
    background: transparent;
  }
  .step-value:focus {
    outline: none;
  }
  .sm {
    height: 28px;
  }
  .sm .step-btn {
    width: 28px;
  }
  .sm .step-value {
    width: 40px;
    font-size: var(--fs-xs);
  }
  .disabled {
    opacity: 0.6;
  }
</style>
