<script lang="ts">
  import { t, locale } from '../../lib/i18n/index.svelte';
  // Paywall-Modal: „Go unlimited“ bzw. „Export is a Pro feature“.
  import Modal from '../ui/Modal.svelte';
  import Button from '../ui/Button.svelte';
  import Select from '../ui/Select.svelte';
  import Wordmark from '../ui/Wordmark.svelte';
  import { upgradeModal, closeUpgrade, type UpgradeTrigger } from '../../lib/stores/ui';
  import { billingApi } from '../../lib/api/endpoints';
  import { navigate } from '../../lib/router';
  import { notify } from '../../lib/stores/ui';

  const COPY: Record<UpgradeTrigger, { title: string; text: string }> = {
    project_limit: { title: 'Go unlimited', text: 'The Free plan includes 1 project. Upgrade to Pro to create as many as you need.' },
    export: { title: 'Export is a Pro feature', text: 'Upgrade to Pro to export scenarios to .pdf, .3dm, .obj and .xls.' },
    credit_cap_free: { title: 'Out of credits', text: 'You’ve reached today’s free credit limit. Upgrade to Pro to keep working on your project.' },
    credit_cap_trial: { title: 'Your trial credits are used up', text: 'Upgrade to Pro to keep working on your project.' },
    credit_cap_pro: {
      title: 'You’ve used this month’s credits',
      text: 'Your credits renew at the start of your next billing period. Move to a higher credit package to keep going now.'
    },
    feature_gate: { title: 'Unlock PLOTRA Pro', text: 'This feature is available on PLOTRA Pro.' },
    upgrade_button: { title: 'Go unlimited', text: 'Get a generous monthly credit allowance, unlimited projects and exports. Unleash the full potential of PLOTRA!' },
    direct: { title: 'Go unlimited', text: 'Get a generous monthly credit allowance, unlimited projects and exports. Unleash the full potential of PLOTRA!' }
  };

  type Tier = { credits: number; price: number; priceId?: string };
  // Gleiche Quelle wie die Tarifseite (billingApi.plans); feste Werte nur als Rückfall.
  const FALLBACK: Tier[] = [
    { credits: 500, price: 25 },
    { credits: 1000, price: 45 },
    { credits: 2500, price: 99 }
  ];
  let tiers = $state<Tier[]>(FALLBACK);
  let loaded = false;
  let pkg = $state<number>(500);
  let loading = $state(false);
  const copy = $derived(COPY[$upgradeModal.trigger] ?? COPY.direct);
  const open = $derived($upgradeModal.open);
  const tier = $derived(tiers.find((tr) => tr.credits === pkg) ?? tiers[0]);
  const price = $derived(
    new Intl.NumberFormat(locale.current, { style: 'currency', currency: 'EUR', maximumFractionDigits: 0 }).format(tier.price)
  );

  $effect(() => {
    if (!open || loaded) return;
    loaded = true;
    billingApi
      .plans()
      .then((raw: any) => {
        const list: any[] = Array.isArray(raw) ? raw : (raw?.plans ?? []);
        const pro = list.filter((p) => String(p.planType ?? p.title ?? '').toUpperCase().includes('PRO'));
        if (pro.length)
          tiers = pro.map((p) => ({ credits: Number(p.credits ?? 500), price: Math.round(Number(p.monthlyPriceCents ?? 2500) / 100), priceId: p.priceId }));
      })
      .catch(() => (loaded = false));
  });

  async function checkout() {
    loading = true;
    try {
      const res: any = await billingApi.checkout({ priceId: tier.priceId, trigger: $upgradeModal.trigger, surface: 'modal' });
      if (res?.url) window.location.href = res.url;
      else notify.info(t('Checkout is not available in this environment.'));
    } catch (e) {
      notify.error((e as Error).message || t('Checkout failed.'));
    } finally {
      loading = false;
    }
  }
</script>

<Modal open={open} onclose={closeUpgrade} width="26rem" padded={false}>
  <div class="paywall">
    <header class="head">
      <h3>{t(copy.title)}</h3>
      <p>{t(copy.text)}</p>
    </header>
    <div class="offer">
      <div class="offer-head">
        <Wordmark href="" size="md" pro />
        <Select
          bind:value={pkg}
          size="small"
          ariaLabel={t('Select credit package')}
          options={tiers.map((tr) => ({ value: tr.credits, label: t('{n} credits', { n: tr.credits }) }))}
        />
      </div>
      <div class="price"><strong>{price}</strong> <span>{t('/month')}</span></div>
      <ul class="benefits">
        <li>{t('{n} credits every month', { n: pkg })}</li>
        <li>{t('Unlimited projects and scenario comparisons')}</li>
        <li>{t('Export to PDF, 3DM, OBJ and XLS')}</li>
      </ul>
      <Button variant="primary" stretch {loading} onclick={checkout}>{t('Unlock PLOTRA Pro')}</Button>
      <p class="fine">{t('Cancel anytime · Secure checkout')}</p>
    </div>
    <div class="compare">
      <button
        class="compare-link"
        onclick={() => {
          closeUpgrade();
          navigate('/plans');
        }}>{t('Compare all plans')}</button
      >
    </div>
  </div>
</Modal>

<style>
  .paywall {
    display: flex;
    flex-direction: column;
  }
  .head {
    padding: 1.5rem 3.5rem 0 1.5rem;
  }
  .head h3 {
    margin: 0 0 0.4rem;
    font-size: var(--fs-md);
    font-weight: 600;
    color: var(--grey-700);
  }
  .head p {
    margin: 0;
    color: var(--grey-600);
    font-size: var(--fs-sm);
    line-height: 1.5;
  }
  .offer {
    margin: 1.25rem 1.5rem 0;
    padding-top: 1.25rem;
    border-top: 1px solid var(--grey-200);
    display: flex;
    flex-direction: column;
    gap: 1rem;
  }
  .offer-head {
    display: flex;
    justify-content: space-between;
    align-items: center;
    gap: 0.5rem;
  }
  .price {
    font-variant-numeric: tabular-nums;
  }
  .price strong {
    font-size: var(--fs-xl);
    font-weight: 600;
    color: var(--grey-700);
  }
  .price span {
    color: var(--grey-500);
    font-size: var(--fs-sm);
  }
  .benefits {
    list-style: none;
    padding: 0;
    margin: 0;
    font-size: var(--fs-sm);
    color: var(--grey-600);
  }
  .benefits li {
    padding: 0.45rem 0;
    border-top: 1px solid var(--grey-150);
  }
  .benefits li:last-child {
    border-bottom: 1px solid var(--grey-150);
  }
  .fine {
    margin: 0;
    text-align: center;
    font-size: var(--ui-fs-1);
    color: var(--grey-500);
  }
  .compare {
    text-align: center;
    padding: 1rem 1rem 1.25rem;
  }
  .compare-link {
    color: var(--grey-600);
    font-size: var(--fs-xs);
    text-decoration: underline;
    text-underline-offset: 2px;
  }
  .compare-link:hover {
    color: var(--blue-400);
  }
</style>
