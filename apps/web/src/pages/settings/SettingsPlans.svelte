<script lang="ts">
  import { t } from '../../lib/i18n/index.svelte';
  import { onMount } from 'svelte';
  import Card from '../../components/ui/Card.svelte';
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
  <Card>
    <div class="hero">
      <div>
        <span class="tier">{$planType}</span>
        <span class="muted">· {$planType === 'FREE' ? t('{n} credits / month', { n: 50 }) : t('{n} credits / month', { n: $creditInfo.max })}</span>
      </div>
      <CreditMeter />
    </div>
    {#if $planType === 'FREE'}
      <div class="mt"><Button variant="primary" href="/plans">{t('Upgrade to Pro')}</Button></div>
    {:else if $planType === 'PRO'}
      <div class="mt"><Button variant="primary" href="/plans">{t('Upgrade to Studio')}</Button></div>
    {:else}
      <div class="mt"><Button href="/plans/buy-more">{t('Buy more credits')}</Button></div>
    {/if}
  </Card>
</div>

<style>
  .h {
    font-size: var(--fs-xl);
    margin-bottom: 1.5rem;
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
    font-weight: 700;
    color: var(--green-600);
    letter-spacing: 0.06em;
  }
  .mt {
    margin-top: 1rem;
  }
</style>
