<script lang="ts">
  import { t } from '../../lib/i18n/index.svelte';
  import type { Snippet } from 'svelte';
  import Icon from './Icon.svelte';
  interface Props {
    level?: 'warning' | 'error' | 'info' | 'neutral';
    ondismiss?: () => void;
    children: Snippet;
  }
  let { level = 'warning', ondismiss, children }: Props = $props();
</script>

<div class="validation {level}" role={level === 'error' ? 'alert' : 'status'}>
  <Icon name={level === 'info' || level === 'neutral' ? 'info' : 'alert'} size={16} />
  <div class="txt">{@render children()}</div>
  {#if ondismiss}
    <button class="dismiss" aria-label={t('Dismiss')} onclick={ondismiss}><Icon name="x" size={14} /></button>
  {/if}
</div>

<style>
  /* D (17.11.): getönte Fläche ohne Rahmen – eine Betonung, nicht zwei */
  .validation {
    display: flex;
    gap: 0.5rem;
    align-items: flex-start;
    font-size: var(--fs-xs);
    line-height: 1.4;
    padding: 0.6rem 0.75rem;
    border-radius: var(--ui-r-sm);
  }
  .txt {
    flex: 1;
  }
  .warning {
    color: var(--ui-warn);
    background: var(--ui-warn-soft);
  }
  .error {
    color: var(--ui-danger);
    background: var(--ui-danger-soft);
  }
  .info {
    color: var(--grey-700);
    background: var(--green-100);
  }
  .neutral {
    color: var(--grey-500);
    background: var(--grey-100);
  }
  .dismiss {
    color: inherit;
    display: flex;
  }
</style>
