<script lang="ts">
  import { t } from '../../lib/i18n/index.svelte';
  import Icon from './Icon.svelte';
  interface Props {
    password: string;
    confirm?: string;
    showMatch?: boolean;
  }
  let { password, confirm = '', showMatch = false }: Props = $props();
  const longEnough = $derived(password.length >= 10);
  const matches = $derived(password.length > 0 && password === confirm);
</script>

<ul class="requirementsList" aria-live="polite">
  <li class:checked={longEnough}><Icon name={longEnough ? 'check' : 'x'} size={14} /> {t('At least 10 characters')}</li>
  {#if showMatch}
    <li class:checked={matches}><Icon name={matches ? 'check' : 'x'} size={14} /> {t('Passwords match')}</li>
  {/if}
</ul>

<style>
  .requirementsList {
    list-style: none;
    padding: 0;
    font-size: var(--fs-xs);
    color: var(--grey-400);
    display: flex;
    flex-direction: column;
    gap: 0.2rem;
  }
  li {
    display: flex;
    gap: 0.35rem;
    align-items: center;
  }
  .checked {
    color: var(--ui-accent-ink);
  }
</style>
