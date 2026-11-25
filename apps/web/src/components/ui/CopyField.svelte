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
    gap: 6px;
    align-items: center;
    background: var(--flaeche-plan);
    border: 1px solid var(--linie);
    border-radius: var(--r-knopf);
    padding: 3px 3px 3px 12px;
    min-width: 0;
  }
  /* Link/Schlüssel ist ein Wert: Geist Mono Variable */
  input {
    flex: 1;
    min-width: 0;
    border: none;
    background: transparent;
    font: 400 12.5px/1.3 var(--font-family-mono);
    color: var(--tinte);
  }
  input:focus {
    outline: none;
  }
  .copy {
    background: var(--white);
    border: 1px solid var(--linie-knopf);
    color: var(--tinte);
    font-size: 12.5px;
    font-weight: 600;
    min-height: 32px;
    padding: 0 12px;
    border-radius: var(--r-knopf-s);
    transition: border-color 160ms var(--kurve), background-color 160ms var(--kurve);
  }
  .copy:hover {
    border-color: var(--tinte);
  }
</style>
