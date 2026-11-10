<script lang="ts">
  import AppTopbar from '../components/layout/AppTopbar.svelte';
  import Button from '../components/ui/Button.svelte';
  import { pathname } from '../lib/router';
  import { loadCredits } from '../lib/stores/session';
  import { t } from '../lib/i18n/index.svelte';
  const success = $derived($pathname.endsWith('success'));
  $effect(() => {
    if (success) void loadCredits();
  });
</script>

<div class="page">
  <AppTopbar />
  <main class="wrap">
    {#if success}
      <h3>{t('Welcome to PLOTRA Pro!')}</h3>
      <p>{t('Your subscription is active. It may take a moment until your new credits show up.')}</p>
    {:else}
      <h3>{t('Checkout canceled')}</h3>
      <p>{t('No payment was made. You can upgrade at any time.')}</p>
    {/if}
    <div class="actions">
      <Button variant="primary" href="/">{t('Back to my projects')}</Button>
      <Button href="/settings/billing">{t('Billing settings')}</Button>
    </div>
  </main>
</div>

<style>
  .wrap {
    max-width: 36rem;
    margin: 0 auto;
    padding: 4rem 16px;
    text-align: center;
    display: flex;
    flex-direction: column;
    gap: 1rem;
  }
  .actions {
    display: flex;
    gap: 0.5rem;
    justify-content: center;
    flex-wrap: wrap;
  }
</style>
