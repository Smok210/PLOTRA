<script lang="ts">
  import { t } from '../../lib/i18n/index.svelte';
  import Icon from './Icon.svelte';
  interface Props {
    value: string;
    placeholder?: string;
    label?: string;
    stretch?: boolean;
    oninput?: (v: string) => void;
    onkeydown?: (e: KeyboardEvent) => void;
    inputEl?: HTMLInputElement;
    autocomplete?: 'off' | 'on';
    controls?: string;
    activeDescendant?: string;
    expanded?: boolean;
  }
  let {
    value = $bindable(),
    placeholder,
    label,
    stretch = false,
    oninput,
    onkeydown,
    inputEl = $bindable(),
    autocomplete = 'off',
    controls,
    activeDescendant,
    expanded
  }: Props = $props();
</script>

<div class="search" class:stretch>
  <Icon name="search" size={16} class="search-icon" />
  <input
    bind:this={inputEl}
    type="search"
    placeholder={placeholder ?? t('Search…')}
    aria-label={label ?? t('Search')}
    {autocomplete}
    role={controls ? 'combobox' : undefined}
    aria-controls={controls}
    aria-expanded={controls ? !!expanded : undefined}
    aria-activedescendant={activeDescendant}
    bind:value
    oninput={() => oninput?.(value)}
    {onkeydown}
  />
  {#if value}
    <button
      class="clear-button"
      aria-label={t('Clear search')}
      onclick={() => {
        value = '';
        oninput?.('');
        inputEl?.focus();
      }}><Icon name="x" size={14} /></button
    >
  {/if}
</div>

<style>
  .search {
    display: inline-flex;
    align-items: center;
    gap: 8px;
    border: 1px solid var(--feld-kante);
    background: var(--feld-grund);
    border-radius: var(--r-knopf);
    padding: 0 8px 0 12px;
    height: 40px;
    min-width: 0;
    color: var(--ui-text-3);
    transition: border-color var(--p-dauer-bedien) var(--p-kurve-aus), box-shadow var(--p-dauer-bedien) var(--p-kurve-aus);
  }
  @media (hover: hover) and (pointer: fine) {
  .search:hover {
    border-color: var(--p-feld-rand-hover);
  }
}
  .search:focus-within {
    border-color: transparent;
    background: var(--white);
    outline: 2px solid var(--fokus);
    outline-offset: 2px;
    background: var(--white);
  }
  .stretch {
    display: flex;
    width: 100%;
  }
  input {
    border: none;
    background: transparent;
    font-size: var(--p-schrift-13);
    color: var(--tinte);
    flex: 1;
    min-width: 0;
    height: 100%;
  }
  input:focus {
    outline: none;
  }
  input::placeholder {
    color: var(--ui-text-3);
  }
  input::-webkit-search-cancel-button {
    display: none;
  }
  .clear-button {
    color: var(--tinte-2);
    display: flex;
    padding: 2px;
    border-radius: var(--r-knopf-s);
    transition: background-color var(--p-dauer-bedien) var(--p-kurve-aus), color var(--p-dauer-bedien) var(--p-kurve-aus);
  }
  @media (hover: hover) and (pointer: fine) {
  .clear-button:hover {
    background: var(--hover);
    color: var(--tinte);
  }
}
</style>
