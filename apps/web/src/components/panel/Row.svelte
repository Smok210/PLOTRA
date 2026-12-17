<script lang="ts">
  // Wertzeile im Panel (17.12.2026): Name links 13 gedämpft (kürzt mit „…“), Wert oder Bedienelement rechts 13 in Tabellenziffern,
  // nie umbrechend. Zeilen mit Bedienelement sind 32 hoch, reine Werte 24.
  import type { Snippet } from 'svelte';
  import { tooltip } from '../../lib/actions/tooltip';
  let {
    label,
    value,
    hint,
    warn = false,
    children
  }: { label: string; value?: string; /** Erklärung als Tooltip am Namen */ hint?: string; warn?: boolean; children?: Snippet } = $props();
</script>

<div class="row" class:ctl={!!children}>
  {#if hint}
    <span class="l has-hint" use:tooltip={{ text: label, description: hint }}>{label}</span>
  {:else}
    <span class="l" title={label}>{label}</span>
  {/if}
  <span class="v" class:warn>{#if children}{@render children()}{:else}{value ?? '–'}{/if}</span>
</div>

<style>
  .row {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: var(--p-abstand-zeile);
    min-height: var(--h-mini);
    min-width: 0;
    font-size: var(--p-text-ui);
    line-height: var(--p-zeile-ui);
  }
  .row.ctl {
    min-height: var(--h-bedien);
  }
  .l {
    flex: 1 1 auto;
    min-width: 0;
    color: var(--tinte-2);
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .has-hint {
    text-decoration: underline dotted var(--fog);
    text-underline-offset: 3px;
    cursor: help;
  }
  .v {
    flex: none;
    display: inline-flex;
    align-items: center;
    gap: var(--p-abstand-bedien);
    max-width: 70%;
    color: var(--tinte);
    font-variant-numeric: tabular-nums;
    white-space: nowrap;
    text-align: right;
  }
  .v.warn {
    color: var(--ui-warn-text);
  }
</style>
