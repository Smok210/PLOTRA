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
  const nf = $derived(new Intl.NumberFormat(locale.current));
  // Zahl = Wert (DM Mono), Wort in DM Sans: die übersetzte Zeile an der Zahl teilen
  const MARK = '\u0000';
  const creditsLine = $derived(t('{n} credits every month', { n: MARK }).split(MARK));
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
          options={tiers.map((tr) => ({ value: tr.credits, label: t('{n} credits', { n: nf.format(tr.credits) }) }))}
        />
      </div>
      <div class="price"><strong>{price}</strong> <span>{t('/month')}</span></div>
      <ul class="benefits">
        <li>{creditsLine[0]}<span class="wert">{nf.format(pkg)}</span>{creditsLine[1]}</li>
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
    padding: 24px 56px 0 24px;
  }
  .head h3 {
    margin: 0 0 8px;
    font-size: 22px;
    font-weight: 600;
    line-height: 1.2;
    letter-spacing: -0.02em;
    color: var(--tinte);
    text-wrap: balance;
  }
  .head p {
    margin: 0;
    color: var(--tinte-2);
    font-size: 14px;
    line-height: 1.5;
  }
  .offer {
    margin: 20px 24px 0;
    padding-top: 20px;
    border-top: 1px solid var(--linie-2);
    display: flex;
    flex-direction: column;
    gap: 14px;
  }
  .offer-head {
    display: flex;
    justify-content: space-between;
    align-items: center;
    gap: 8px;
  }
  /* Preis wie auf der Tarifseite: DM Sans mit Tabellenziffern */
  .price {
    display: flex;
    align-items: baseline;
    gap: 8px;
    color: var(--tinte);
  }
  .price strong {
    font-size: 36px;
    font-weight: 600;
    line-height: 1.1;
    letter-spacing: -0.04em;
    font-variant-numeric: tabular-nums;
  }
  .price span {
    color: var(--tinte-2);
    font-size: 14px;
  }
  .benefits {
    list-style: none;
    padding: 0;
    margin: 0;
    font-size: 14px;
    color: var(--tinte);
  }
  .benefits li {
    padding: 9px 0;
    border-top: 1px solid var(--linie-2);
  }
  .benefits li:last-child {
    border-bottom: 1px solid var(--linie-2);
  }
  .benefits .wert {
    font-size: 13.5px;
  }
  .fine {
    margin: 0;
    text-align: center;
    font-size: 12px;
    color: var(--tinte-2);
  }
  .compare {
    text-align: center;
    padding: 16px 16px 20px;
  }
  /* Textlink: Violett 600, Unterstreichung erst bei Hover */
  .compare-link {
    color: var(--v-500);
    font-size: 13px;
    font-weight: 600;
    text-underline-offset: 3px;
  }
  .compare-link:hover {
    text-decoration: underline;
  }
</style>
