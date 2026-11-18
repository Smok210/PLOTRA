<script lang="ts">
  // Tarife wie auf plotra.ai/preise (Nutzerentscheidung 18.11.2026): Free · Pro 79 € ohne Grundrisse · Studio 249 € mit
  // Grundrissen · Enterprise auf Anfrage. Werte aus /billing/plans, Rückfall auf dieselben Zahlen.
  import { createQuery } from '@tanstack/svelte-query';
  import AppTopbar from '../components/layout/AppTopbar.svelte';
  import Button from '../components/ui/Button.svelte';
  import Icon from '../components/ui/Icon.svelte';
  import { billingApi } from '../lib/api/endpoints';
  import { qk } from '../lib/query';
  import { planType } from '../lib/stores/session';
  import { notify, storage } from '../lib/stores/ui';
  import { t, tServer } from '../lib/i18n/index.svelte';

  const plans = createQuery({ queryKey: qk.plans, queryFn: billingApi.plans });
  createQuery({ queryKey: qk.subscriptions, queryFn: billingApi.subscriptions });

  let loading = $state<string | null>(null);
  let enterpriseSent = $state(storage.get('plotra-enterprise-request-sent', false, 'session'));

  type Paid = { planType: 'PRO' | 'STUDIO'; credits: number; price: number; priceId?: string };
  const FALLBACK: Record<Paid['planType'], Paid> = {
    PRO: { planType: 'PRO', credits: 1000, price: 79 },
    STUDIO: { planType: 'STUDIO', credits: 2500, price: 249 }
  };
  const paid = $derived.by(() => {
    const raw: any = $plans.data;
    const list: any[] = Array.isArray(raw) ? raw : (raw?.plans ?? []);
    const pick = (type: Paid['planType']): Paid => {
      const p = list.find((x) => String(x.planType ?? '').toUpperCase() === type);
      if (!p) return FALLBACK[type];
      return { planType: type, credits: Number(p.credits ?? FALLBACK[type].credits), price: Math.round(Number(p.monthlyPriceCents ?? FALLBACK[type].price * 100) / 100), priceId: p.priceId ?? undefined };
    };
    return { PRO: pick('PRO'), STUDIO: pick('STUDIO') };
  });
  const fmt = (n: number) => n.toLocaleString();

  async function upgrade(tier: Paid) {
    loading = tier.planType;
    try {
      const res: any = await billingApi.checkout({ priceId: tier.priceId, trigger: 'direct', surface: 'page' });
      if (res?.url) window.location.href = res.url;
      else notify.info(t('Checkout is not available in this environment.'));
    } catch (e) {
      notify.error(tServer((e as Error).message));
    } finally {
      loading = null;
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
      <p>{t('Pro with all exports, Studio with floor plans.')}</p>
    </header>
    {#if $plans.isPending}
      <div class="grid"><div class="skeleton-box sk"></div><div class="skeleton-box sk"></div><div class="skeleton-box sk"></div><div class="skeleton-box sk"></div></div>
    {:else}
      <div class="grid">
        <section class="plan-card" aria-labelledby="free-title">
          <h3 id="free-title">Free</h3>
          <p class="sub">{t('One project, from the address to the evaluation.')}</p>
          <div class="price"><strong>€0</strong></div>
          {#if $planType === 'FREE'}<Button stretch disabled>{t('Current plan')}</Button>{/if}
          <ul>
            <li><Icon name="check" size={16} /> {t('1 project')}</li>
            <li><Icon name="check" size={16} /> {t('{n} credits / month', { n: 50 })}</li>
            <li class="no"><Icon name="x" size={16} /> {t('No export')}</li>
            <li class="no"><Icon name="x" size={16} /> {t('No floor plans')}</li>
          </ul>
        </section>
        {#each [paid.PRO, paid.STUDIO] as tier (tier.planType)}
          {@const studio = tier.planType === 'STUDIO'}
          <section class="plan-card" class:plan-card--highlight={studio} aria-labelledby="{tier.planType}-title">
            {#if studio}<span class="plan-badge">{t('WITH FLOOR PLANS')}</span>{/if}
            <h3 id="{tier.planType}-title">{studio ? 'Studio' : 'Pro'}</h3>
            <p class="sub">{studio ? t('Plus floor plans down to the furniture, checked against state law.') : t('Massing, variants and sheets for every project.')}</p>
            <div class="price"><strong>€{tier.price}</strong><span>{t('/month')}</span></div>
            {#if $planType === tier.planType}
              <Button stretch disabled>{t('Current plan')}</Button>
            {:else if studio && $planType === 'TRIAL'}
              <Button stretch disabled>{t('Trial running')}</Button>
            {:else if $planType !== 'ENTERPRISE' && !(studio === false && $planType === 'STUDIO')}
              <Button variant={studio ? 'primary' : 'secondary'} stretch loading={loading === tier.planType} onclick={() => upgrade(tier)}>{studio ? t('Choose Studio') : t('Choose Pro')}</Button>
            {/if}
            <ul>
              <li><Icon name="check" size={16} /> {t('Unlimited projects')}</li>
              <li><Icon name="check" size={16} /> {t('{n} credits / month', { n: fmt(tier.credits) })}</li>
              <li><Icon name="check" size={16} /> {t('All exports: PDF, PNG, DXF, SVG, 3DM, OBJ, XLSX, CSV')}</li>
              <li><Icon name="check" size={16} /> {t('Team collaboration')}</li>
              {#if studio}
                <li><Icon name="check" size={16} /> <b>{t('Floor plans')}</b></li>
              {:else}
                <li class="no"><Icon name="x" size={16} /> {t('No floor plans')}</li>
              {/if}
            </ul>
            {#if studio}<p class="fine">{t('7-day trial when you take out an annual subscription.')}</p>{/if}
          </section>
        {/each}
        <section class="plan-card" aria-labelledby="ent-title">
          <h3 id="ent-title">Enterprise</h3>
          <p class="sub">{t('For offices with their own requirements.')}</p>
          <div class="price"><strong>{t('On request')}</strong></div>
          {#if $planType === 'ENTERPRISE'}
            <Button stretch disabled>{t('Current plan')}</Button>
          {:else}
            <Button stretch disabled={enterpriseSent} onclick={talkToSales}>{enterpriseSent ? t('Request sent') : t('Talk to sales')}</Button>
          {/if}
          <ul>
            <li><Icon name="check" size={16} /> {t('Custom credits')}</li>
            <li><Icon name="check" size={16} /> {t('Floor plans')}</li>
            <li><Icon name="check" size={16} /> {t('Single sign-on (SSO)')}</li>
            <li><Icon name="check" size={16} /> {t('Personal support')}</li>
            <li><Icon name="check" size={16} /> {t('Custom data integrations')}</li>
          </ul>
        </section>
      </div>
    {/if}
    <p class="contact">{t('Questions?')} <a href="/book-demo">{t('Book a demo with our team.')}</a></p>
  </main>
</div>

<style>
  .wrap {
    max-width: 76rem;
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
    grid-template-columns: repeat(4, 1fr);
    gap: 1.25rem;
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
    border-radius: 999px;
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
    flex: none;
  }
  li.no {
    color: var(--grey-400);
  }
  li.no :global(svg) {
    color: var(--grey-300);
  }
  .fine {
    font-size: var(--fs-xs);
    color: var(--grey-400);
  }
  .contact {
    text-align: center;
    margin-top: 2rem;
    color: var(--grey-400);
  }
  @media (max-width: 1100px) {
    .grid {
      grid-template-columns: 1fr 1fr;
      gap: 2rem 1.25rem;
    }
  }
  @media (max-width: 640px) {
    .grid {
      grid-template-columns: 1fr;
    }
  }
</style>
