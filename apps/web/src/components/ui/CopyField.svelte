<script lang="ts">
  import { t } from '../../lib/i18n/index.svelte';
  import { notify } from '../../lib/stores/ui';
  interface Props {
    value: string;
    label?: string;
  }
  let { value, label }: Props = $props();
  let copied = $state(false);
  async function copy() {
    try {
      await navigator.clipboard.writeText(value);
      copied = true;
      setTimeout(() => (copied = false), 1500);
    } catch {
      notify.error(t('Could not copy to clipboard.'));
    }
  }
</script>

<div class="linkBox">
  <input readonly {value} aria-label={label ?? t('Link')} onfocus={(e) => (e.currentTarget as HTMLInputElement).select()} />
  <button class="copy" onclick={copy} aria-live="polite">{copied ? t('Copied') : t('Copy')}</button>
</div>

<style>
  .linkBox {
    display: flex;
    gap: 0.4rem;
    align-items: center;
    background: var(--grey-50);
    border: 1px solid var(--grey-200);
    border-radius: var(--radius-md);
    padding: 3px 3px 3px 10px;
    min-width: 0;
  }
  input {
    flex: 1;
    min-width: 0;
    border: none;
    background: transparent;
    font-size: var(--fs-xs);
    color: var(--grey-600);
  }
  input:focus {
    outline: none;
  }
  .copy {
    background: var(--grey-200);
    color: var(--grey-700);
    font-size: var(--fs-xs);
    font-weight: 600;
    padding: 6px 12px;
    border-radius: var(--radius-sm);
    transition: background var(--transition-control);
  }
  .copy:hover {
    background: var(--ui-hover);
    color: var(--grey-700);
  }
</style>
