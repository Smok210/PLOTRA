<script lang="ts">
  import { createQuery } from '@tanstack/svelte-query';
  import AppTopbar from '../components/layout/AppTopbar.svelte';
  import Button from '../components/ui/Button.svelte';
  import Select from '../components/ui/Select.svelte';
  import Icon from '../components/ui/Icon.svelte';
  import Wordmark from '../components/ui/Wordmark.svelte';
  import { billingApi } from '../lib/api/endpoints';
  import { qk } from '../lib/query';
  import { planType } from '../lib/stores/session';
  import { notify, storage } from '../lib/stores/ui';
  import { t, tServer } from '../lib/i18n/index.svelte';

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
  const tier = $derived(tiers.find((tr) => tr.credits === credits) ?? tiers[0]);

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
    </header>
    {#if $plans.isPending}
      <div class="grid"><div class="skeleton-box sk"></div><div class="skeleton-box sk"></div></div>
    {:else}
      <div class="grid">
        <section class="plan-card plan-card--highlight" aria-labelledby="pro-title">
          <span class="plan-badge">{t('POPULAR')}</span>
          <h3 id="pro-title"><Wordmark href="" pro /></h3>
          <Select
            bind:value={credits}
            ariaLabel={t('Select credit tier')}
            options={tiers.map((tr) => ({ value: tr.credits, label: t('{n} credits', { n: tr.credits }) }))}
          />
          <div class="price"><strong>€{tier.price}</strong><span>{t('/month')}</span></div>
          {#if $planType === 'PRO'}
            <Button stretch disabled>{t('Current plan')}</Button>
          {:else}
            <Button variant="primary" stretch {loading} onclick={upgrade}>{t('Upgrade to Pro')}</Button>
          {/if}
          <ul>
            <li><Icon name="check" size={16} /> {t('{n} credits/month', { n: credits })}</li>
            <li><Icon name="check" size={16} /> {t('Unlimited projects')}</li>
            <li><Icon name="check" size={16} /> {t('Export to pdf, 3dm, obj and xls')}</li>
            <li><Icon name="check" size={16} /> {t('Compare scenarios')}</li>
          </ul>
        </section>
        <section class="plan-card" aria-labelledby="ent-title">
          <h3 id="ent-title">Enterprise</h3>
          <p class="sub">{t('For teams and organisations')}</p>
          <div class="price"><strong>{t('Custom')}</strong></div>
          <Button stretch disabled={enterpriseSent} onclick={talkToSales}>{enterpriseSent ? t('Request sent') : t('Talk to sales')}</Button>
          <ul>
            <li><Icon name="check" size={16} /> {t('Dedicated onboarding & training')}</li>
            <li><Icon name="check" size={16} /> {t('Priority support')}</li>
            <li><Icon name="check" size={16} /> {t('Volume licensing')}</li>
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
    color: var(--grey-400);
    margin-top: 0.5rem;
  }
  .grid {
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: 1.5rem;
  }
  .sk {
    height: 26rem;
  }
  .plan-card {
    position: relative;
    border: 2px solid var(--grey-200);
    border-radius: var(--radius-lg);
    padding: 1.75rem;
    display: flex;
    flex-direction: column;
    gap: 1rem;
    background: var(--white);
  }
  .plan-card--highlight {
    border-color: var(--green-300);
    transition: box-shadow var(--transition-control);
  }
  .plan-card--highlight:hover {
    box-shadow: var(--shadow-md);
  }
  .plan-badge {
    position: absolute;
    top: -0.75rem;
    right: 1.25rem;
    background: var(--green-600);
    color: var(--green-50);
    font-size: var(--fs-2xs);
    font-weight: 600;
    letter-spacing: 0.08em;
    padding: 3px 10px;
    border-radius: var(--ui-r-sm);
  }
  h3 {
    font-size: var(--fs-lg);
  }
  .sub {
    color: var(--grey-400);
  }
  .price strong {
    font-size: var(--fs-2xl);
    color: var(--grey-700);
  }
  .price span {
    color: var(--grey-400);
    margin-left: 0.25rem;
  }
  ul {
    list-style: none;
    padding: 0;
    display: flex;
    flex-direction: column;
    gap: 0.5rem;
    font-size: var(--fs-sm);
  }
  li {
    display: flex;
    gap: 0.5rem;
    align-items: center;
  }
  li :global(svg) {
    color: var(--green-500);
  }
  .contact {
    text-align: center;
    margin-top: 2rem;
    color: var(--grey-400);
  }
  @media (max-width: 720px) {
    .grid {
      grid-template-columns: 1fr;
      gap: 2rem;
    }
  }
</style>
