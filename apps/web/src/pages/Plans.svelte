<script lang="ts">
  import { createQuery } from '@tanstack/svelte-query';
  import AppTopbar from '../components/layout/AppTopbar.svelte';
  import Button from '../components/ui/Button.svelte';
  import Select from '../components/ui/Select.svelte';
  import Wordmark from '../components/ui/Wordmark.svelte';
  import { billingApi } from '../lib/api/endpoints';
  import { qk } from '../lib/query';
  import { planType } from '../lib/stores/session';
  import { notify, storage } from '../lib/stores/ui';
  import { t, tServer, locale } from '../lib/i18n/index.svelte';

  const plans = createQuery({ queryKey: qk.plans, queryFn: billingApi.plans });
  createQuery({ queryKey: qk.subscriptions, queryFn: billingApi.subscriptions });

  let credits = $state(500);
  let loading = $state(false);
  let enterpriseSent = $state(storage.get('plotra-enterprise-request-sent', false, 'session'));

  const tiers = $derived.by(() => {
    const raw: any = $plans.data;
    const list: any[] = Array.isArray(raw) ? raw : (raw?.plans ?? []);
    const pro = list.filter((p) => String(p.planType ?? p.title ?? '').toUpperCase().includes('PRO'));
    if (pro.length) return pro.map((p) => ({ credits: Number(p.credits ?? 500), price: Math.round(Number(p.monthlyPriceCents ?? 2500) / 100), priceId: p.priceId }));
    return [
      { credits: 500, price: 25, priceId: undefined },
      { credits: 1000, price: 45, priceId: undefined },
      { credits: 2500, price: 99, priceId: undefined }
    ];
  });
  // Die Stufen kommen aus der API; startet die Auswahl auf einem Wert, den es dort nicht gibt,
  // stünde die Select leer und Preis und Liste widersprächen sich. Darum immer auf eine echte Stufe setzen.
  $effect(() => {
    if (tiers.length && !tiers.some((tr) => tr.credits === credits)) credits = tiers[0].credits;
  });
  const tier = $derived(tiers.find((tr) => tr.credits === credits) ?? tiers[0]);
  const planName = $derived($planType ? $planType.charAt(0) + $planType.slice(1).toLowerCase() : '');
  const price = $derived(
    new Intl.NumberFormat(locale.current, { style: 'currency', currency: 'EUR', maximumFractionDigits: 0 }).format(tier.price)
  );

  async function upgrade() {
    loading = true;
    try {
      const res: any = await billingApi.checkout({ priceId: tier.priceId, trigger: 'direct', surface: 'page' });
      if (res?.url) window.location.href = res.url;
      else notify.info(t('Checkout is not available in this environment.'));
    } catch (e) {
      notify.error(tServer((e as Error).message));
    } finally {
      loading = false;
    }
  }
  async function talkToSales() {
    try {
      await billingApi.requestEnterprise({});
      storage.set('plotra-enterprise-request-sent', true, 'session');
      enterpriseSent = true;
      notify.success(t('Our team will get in touch with you shortly.'), t('Request sent'));
    } catch (e) {
      notify.error(tServer((e as Error).message));
    }
  }
</script>

<div class="page">
  <AppTopbar />
  <main class="wrap">
    <header class="ph">
      <h2>{t('Choose your plan')}</h2>
      <p>{t('Unlock unlimited projects, more credits and exports.')}</p>
      {#if planName && $planType !== 'PRO'}
        <p class="mine">{t('Your plan')}: {planName}</p>
      {/if}
    </header>
    {#if $plans.isPending}
      <div class="grid"><div class="skeleton-box sk"></div><div class="skeleton-box sk"></div></div>
    {:else}
      <div class="grid">
        <section class="plan-card plan-card--highlight" aria-labelledby="pro-title">
          <!-- Designsystem D: empfohlener Tarif mit violetter Kante und vier Grenzpunkten wie auf plotra.ai/preise -->
          <i class="eckpunkt" aria-hidden="true"></i><i class="eckpunkt" aria-hidden="true"></i><i class="eckpunkt" aria-hidden="true"></i><i class="eckpunkt" aria-hidden="true"></i>
          <h3 id="pro-title"><Wordmark href="" pro /></h3>
          <Select
            bind:value={credits}
            ariaLabel={t('Select credit tier')}
            options={tiers.map((tr) => ({ value: tr.credits, label: t('{n} credits', { n: tr.credits }) }))}
          />
          <div class="price"><strong>{price}</strong><span>{t('/month')}</span></div>
          {#if $planType === 'PRO'}
            <p class="current">{t('Current plan')}</p>
          {:else}
            <Button variant="primary" stretch {loading} onclick={upgrade}>{t('Upgrade to Pro')}</Button>
          {/if}
          <ul>
            <li>{t('{n} credits/month', { n: tier.credits })}</li>
            <li>{t('Unlimited projects')}</li>
            <li>{t('Export to pdf, 3dm, obj and xls')}</li>
            <li>{t('Compare scenarios')}</li>
          </ul>
        </section>
        <section class="plan-card" aria-labelledby="ent-title">
          <h3 id="ent-title">Enterprise</h3>
          <p class="sub">{t('For teams and organisations')}</p>
          <!-- Wort statt Zahl: kleiner und leichter gesetzt, damit „Individuell“ nicht schwerer wirkt als der Pro-Preis -->
          <div class="price price--text"><strong>{t('Custom')}</strong></div>
          <Button stretch disabled={enterpriseSent} onclick={talkToSales}>{enterpriseSent ? t('Request sent') : t('Talk to sales')}</Button>
          <ul>
            <li>{t('Dedicated onboarding & training')}</li>
            <li>{t('Priority support')}</li>
            <li>{t('Volume licensing')}</li>
          </ul>
        </section>
      </div>
    {/if}
    <p class="contact">{t('Questions?')} <a href="/book-demo">{t('Book a demo with our team.')}</a></p>
  </main>
</div>

<style>
  .wrap {
    max-width: 52rem;
    margin: 0 auto;
    padding: 3rem 16px;
  }
  .ph {
    text-align: center;
    margin-bottom: 2rem;
  }
  .ph p {
    color: var(--grey-500);
    margin-top: 0.5rem;
  }
  .ph .mine {
    color: var(--grey-600);
    font-size: var(--fs-sm);
  }
  .grid {
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: 1.5rem;
  }
  .sk {
    height: 26rem;
  }
  /* Beide Karten teilen dieselben fünf Zeilen (Kopf, Untertitel/Auswahl, Preis, Handlung, Liste):
     Preise, Knöpfe und Listen stehen auf gemeinsamen Achsen. */
  .grid {
    grid-template-rows: repeat(5, auto);
    row-gap: 0;
  }
  .plan-card {
    position: relative;
    border: 1px solid var(--grey-200);
    border-radius: var(--ui-r);
    padding: 1.75rem;
    display: grid;
    grid-row: span 5;
    grid-template-rows: subgrid;
    row-gap: 1rem;
    align-items: center;
    background: var(--white);
  }
  .plan-card ul {
    align-self: start;
  }
  .plan-card--highlight {
    border: 1.5px solid var(--blue-400);
    border-radius: 0;
  }
  .eckpunkt {
    position: absolute;
    box-sizing: border-box;
    width: 13px;
    height: 13px;
    border: 3px solid var(--grey-700);
    border-radius: 50%;
    background: var(--white);
  }
  .eckpunkt:nth-of-type(1) { left: -7px; top: -7px; }
  .eckpunkt:nth-of-type(2) { right: -7px; top: -7px; }
  .eckpunkt:nth-of-type(3) { left: -7px; bottom: -7px; }
  .eckpunkt:nth-of-type(4) { right: -7px; bottom: -7px; }
  /* Titel auf Höhe der Pro-Wortmarke: kein Wort ist größer als der Preis */
  h3 {
    display: flex;
    align-items: center;
    min-height: 2rem;
    font-size: var(--fs-md);
    font-weight: 600;
  }
  .sub {
    color: var(--grey-500);
  }
  .price strong {
    font-size: var(--fs-2xl);
    font-weight: 600;
    color: var(--grey-700);
    font-variant-numeric: tabular-nums;
  }
  /* Gleiche Zeilenhöhe wie der Zahlenpreis, Knöpfe beider Karten stehen auf einer Linie */
  .price {
    display: flex;
    align-items: baseline;
    min-height: calc(var(--fs-2xl) * 1.2);
  }
  .price--text {
    align-items: flex-end;
  }
  .price--text strong {
    font-size: var(--fs-md);
    font-weight: 500;
    line-height: 1.6;
  }
  .price span {
    color: var(--grey-500);
    margin-left: 0.25rem;
  }
  /* Aktiver Tarif: Text statt deaktiviertem Knopf – die Eckpunkte der Karte zeichnen Pro schon aus */
  .current {
    display: flex;
    align-items: center;
    gap: 0.5rem;
    min-height: 2.5rem;
    margin: 0;
    font-size: var(--fs-sm);
    font-weight: 600;
    color: var(--grey-700);
  }
  ul {
    list-style: none;
    padding: 0;
    margin: 0;
    font-size: var(--fs-sm);
    color: var(--grey-600);
  }
  li {
    padding: 0.5rem 0;
    border-top: 1px solid var(--grey-150);
  }
  .contact {
    text-align: center;
    margin-top: 2rem;
    color: var(--grey-500);
  }
  @media (max-width: 720px) {
    .grid {
      grid-template-columns: 1fr;
      gap: 2rem;
    }
  }
</style>
