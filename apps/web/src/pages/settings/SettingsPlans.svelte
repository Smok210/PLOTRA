<script lang="ts">
  import { t } from '../../lib/i18n/index.svelte';
  import { onMount } from 'svelte';
  import Card from './Section.svelte';
  import Button from '../../components/ui/Button.svelte';
  import CreditMeter from '../../components/ui/CreditMeter.svelte';
  import { planType, creditInfo, loadCredits } from '../../lib/stores/session';
  import { billingApi } from '../../lib/api/endpoints';

  onMount(() => {
    void billingApi.fetchOrCreate().catch(() => undefined);
    void loadCredits();
  });
</script>

<h2 class="h">{t('Plans')}</h2>
<div class="stack">
  <Card title={t('Your plan')}>
    <div class="hero">
      <div>
        <span class="tier">{$planType ? $planType.charAt(0) + $planType.slice(1).toLowerCase() : ''}</span>
        <span class="muted">· {$planType === 'FREE' ? t('{n} credits / day', { n: 50 }) : t('{n} credits / month', { n: $creditInfo.max })}</span>
      </div>
      <CreditMeter bar />
    </div>
    {#if $planType === 'FREE'}
      <div class="mt"><Button variant="primary" href="/plans">{t('Upgrade to Pro')}</Button></div>
    {:else}
      <div class="mt"><Button href="/plans/buy-more">{t('Buy more credits')}</Button></div>
    {/if}
  </Card>
</div>

<style>
  .muted {
    color: var(--grey-500);
  }
  .h {
    font-size: var(--fs-xl);
    margin-bottom: 2rem;
  }
  .stack {
    max-width: 44rem;
  }
  .hero {
    display: flex;
    justify-content: space-between;
    align-items: center;
    gap: 1rem;
    flex-wrap: wrap;
  }
  .tier {
    font-weight: 600;
    color: var(--grey-700);
  }
  .mt {
    margin-top: 1rem;
  }
</style>
