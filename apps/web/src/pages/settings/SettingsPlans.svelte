<script lang="ts">
  import { t } from '../../lib/i18n/index.svelte';
  import { onMount } from 'svelte';
  import Card from './Section.svelte';
  import Button from '../../components/ui/Button.svelte';
  import CreditMeter from '../../components/ui/CreditMeter.svelte';
  import { planType, creditInfo, loadCredits } from '../../lib/stores/session';
  import { billingApi } from '../../lib/api/endpoints';

  // Zahl = Wert (Geist Mono Variable), Wort in Geist: die übersetzte Zeile an der Zahl teilen
  const MARK = '\u0000';
  const quota = $derived(t('{n} credits / month', { n: MARK }).split(MARK));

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
        <span class="muted">· {quota[0]}<span class="wert">{$planType === 'FREE' ? 50 : $creditInfo.max}</span>{quota[1]}</span>
      </div>
      <CreditMeter bar />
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
  .muted {
    color: var(--tinte-2);
  }
  .h {
    font-size: var(--p-schrift-32);
    line-height: var(--p-zeile-titel);
    letter-spacing: -0.035em;
    color: var(--tinte);
    margin-bottom: 8px;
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
  .hero {
    font-size: var(--p-schrift-13);
  }
  .wert {
    color: var(--tinte);
  }
  .tier {
    font-weight: var(--p-gewicht-betont);
    color: var(--tinte);
  }
  .mt {
    margin-top: 16px;
  }
</style>
