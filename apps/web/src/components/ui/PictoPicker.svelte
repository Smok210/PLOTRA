<script lang="ts" generics="V extends string">
  // Auswahl über Piktogramm-Kacheln statt Dropdown (Redesign 2026-11-09).
  // Einzelwahl (radio) oder Mehrfachwahl (checkbox). Beschriftung klein unter dem Bild, Tooltip mit Erklärung.
  import Icon from './Icon.svelte';
  import { tooltip } from '../../lib/actions/tooltip';

  interface Option {
    value: V;
    icon: string;
    label: string;
    hint?: string;
  }
  interface Props {
    options: Option[];
    /** single choice */
    value?: V;
    /** multiple choice */
    values?: V[];
    label: string;
    columns?: number;
    disabled?: boolean;
    compact?: boolean;
    onchange?: (v: V) => void;
    ontoggle?: (v: V, on: boolean) => void;
  }
  let { options, value, values, label, columns, disabled = false, compact = false, onchange, ontoggle }: Props = $props();
  const multi = $derived(values !== undefined);
  const isOn = (v: V) => (multi ? !!values?.includes(v) : value === v);
</script>

<div class="picto-picker" class:compact role={multi ? 'group' : 'radiogroup'} aria-label={label} style:--cols={columns ?? options.length}>
  {#each options as o (o.value)}
    <button
      type="button"
      class="tile"
      class:on={isOn(o.value)}
      role={multi ? 'checkbox' : 'radio'}
      aria-checked={isOn(o.value)}
      {disabled}
      use:tooltip={{ text: o.label, description: o.hint, placement: 'top' }}
      onclick={() => (multi ? ontoggle?.(o.value, !isOn(o.value)) : onchange?.(o.value))}
    >
      <Icon name={o.icon} size={compact ? 20 : 24} strokeWidth={1.5} />
      {#if !compact}<span class="tl">{o.label}</span>{/if}
    </button>
  {/each}
</div>

<style>
  .picto-picker {
    display: grid;
    grid-template-columns: repeat(var(--cols), minmax(0, 1fr));
    gap: 4px;
  }
  .tile {
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    gap: 4px;
    min-height: 58px;
    padding: 8px 2px 6px;
    border-radius: var(--ui-r-sm);
    background: transparent;
    color: var(--ui-text-2);
    transition:
      background var(--ui-fast) var(--ui-ease),
      color var(--ui-fast) var(--ui-ease);
  }
  .compact .tile {
    min-height: 40px;
    padding: 8px 2px;
  }
  /* wie alle Werkzeugknöpfe (17.11.): kein Rahmen, Hover grau, gewählt Flieder-Fläche mit violettem Symbol */
  .tile:hover:not(:disabled) {
    background: var(--ui-hover);
    color: var(--ui-text);
  }
  .tile.on,
  .tile.on:hover:not(:disabled) {
    background: var(--blue-50);
    color: var(--blue-400);
  }
  .tile:focus-visible {
    outline: 2px solid var(--focus-ring-color);
    outline-offset: -2px;
  }
  .tile:disabled {
    opacity: 0.5;
    cursor: not-allowed;
  }
  .tl {
    font-size: 11px;
    line-height: 1.1;
    font-weight: 500;
    max-width: 100%;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
</style>
