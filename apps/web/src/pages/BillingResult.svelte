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
      <h1>{t('Welcome to PLOTRA Pro!')}</h1>
      <p>{t('Your subscription is active. It may take a moment until your new credits show up.')}</p>
    {:else}
      <h1>{t('Checkout canceled')}</h1>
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
    width: min(36rem, 100% - 2 * clamp(16px, 4vw, 48px));
    margin: 0 auto;
    padding: clamp(48px, 8vw, 96px) 0;
    display: flex;
    flex-direction: column;
    gap: 12px;
  }
  h1 {
    font-size: var(--p-schrift-32);
    font-weight: var(--p-gewicht-betont);
    line-height: var(--p-zeile-titel);
    letter-spacing: -0.035em;
    color: var(--tinte);
    text-wrap: balance;
  }
  p {
    max-width: 34em;
    font-size: var(--p-schrift-15);
    line-height: var(--p-zeile-text);
    color: var(--tinte-2);
  }
  .actions {
    display: flex;
    gap: 8px;
    margin-top: 16px;
    flex-wrap: wrap;
  }
</style>
