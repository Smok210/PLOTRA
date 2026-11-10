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
    gap: 0.4rem;
    border: 2px solid var(--grey-200);
    background: var(--grey-50);
    border-radius: var(--control-radius);
    padding: 0 8px 0 10px;
    height: 38.4px;
    min-width: 0;
    color: var(--grey-400);
    transition: border-color var(--transition-control);
  }
  .search:focus-within {
    border-color: var(--green-300);
    background: var(--white);
  }
  .stretch {
    display: flex;
    width: 100%;
  }
  input {
    border: none;
    background: transparent;
    font-size: var(--fs-sm);
    color: var(--grey-700);
    flex: 1;
    min-width: 0;
    height: 100%;
  }
  input:focus {
    outline: none;
  }
  input::placeholder {
    color: var(--grey-400);
  }
  input::-webkit-search-cancel-button {
    display: none;
  }
  .clear-button {
    color: var(--grey-400);
    display: flex;
    padding: 2px;
    border-radius: 4px;
  }
  .clear-button:hover {
    color: var(--grey-700);
  }
</style>
