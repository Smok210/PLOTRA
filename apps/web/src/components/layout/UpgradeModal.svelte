<script lang="ts">
  import { t } from '../../lib/i18n/index.svelte';
  // Paywall-Modal: Pro (79 €, alle Exporte) oder Studio (249 €, mit Grundrissen) – Tarife wie plotra.ai/preise (18.11.2026).
  import Modal from '../ui/Modal.svelte';
  import Button from '../ui/Button.svelte';
  import Select from '../ui/Select.svelte';
  import Wordmark from '../ui/Wordmark.svelte';
  import { upgradeModal, closeUpgrade, type UpgradeTrigger } from '../../lib/stores/ui';
  import { planType } from '../../lib/stores/session';
  import { billingApi } from '../../lib/api/endpoints';
  import { navigate } from '../../lib/router';
  import { notify } from '../../lib/stores/ui';

  type Tier = 'PRO' | 'STUDIO';
  const TIERS: Record<Tier, { name: string; price: number; credits: number }> = {
    PRO: { name: 'Pro', price: 79, credits: 1000 },
    STUDIO: { name: 'Studio', price: 249, credits: 2500 }
  };

  const COPY: Record<UpgradeTrigger, { title: string; text: string }> = {
    project_limit: { title: 'Go unlimited', text: 'The Free plan includes 1 project. Upgrade to Pro to create as many as you need.' },
    export: { title: 'Export is a Pro feature', text: 'Upgrade to Pro to export scenarios to PDF, DXF, 3DM, OBJ, XLSX and more.' },
    credit_cap_free: { title: 'Out of credits', text: 'You’ve used this month’s free credits. Upgrade to Pro to keep working on your project.' },
    credit_cap_trial: { title: 'Your trial credits are used up', text: 'Your Studio subscription starts after the trial – your credits renew then.' },
    credit_cap_pro: {
      title: 'You’ve used this month’s credits',
      text: 'Your credits renew at the start of your next billing period. Studio includes 2,500 credits a month.'
    },
    feature_gate: { title: 'Unlock PLOTRA Pro', text: 'This feature is available from the Pro plan.' },
    floor_plans: { title: 'Floor plans come with Studio', text: 'Generate and edit floor plans down to the furniture, checked against state law.' },
    upgrade_button: { title: 'Go unlimited', text: 'Unlimited projects, monthly credits and all exports. Studio adds floor plans.' },
    direct: { title: 'Go unlimited', text: 'Unlimited projects, monthly credits and all exports. Studio adds floor plans.' }
  };

  let tier = $state<Tier>('PRO');
  let loading = $state(false);
  const copy = $derived(COPY[$upgradeModal.trigger] ?? COPY.direct);
  const open = $derived($upgradeModal.open);
  const sel = $derived(TIERS[tier]);
  // Zahl = Wert (Geist Mono Variable), Wort in Geist: die übersetzte Zeile an der Zahl teilen
  const MARK = '\u0000';
  const creditsLine = $derived(t('{n} credits every month', { n: MARK }).split(MARK));
  // Grundrisse und aufgebrauchte Credits in Pro führen zu Studio, sonst zu Pro
  $effect(() => {
    if (!$upgradeModal.open) return;
    const trg = $upgradeModal.trigger;
    tier = trg === 'floor_plans' || trg === 'credit_cap_trial' || $planType === 'PRO' ? 'STUDIO' : 'PRO';
  });

  async function checkout() {
    loading = true;
    try {
      const plans: any = await billingApi.plans().catch(() => null);
      const list: any[] = Array.isArray(plans) ? plans : (plans?.plans ?? []);
      const plan = list.find((p) => String(p.planType ?? '').toUpperCase() === tier);
      const res: any = await billingApi.checkout({ priceId: plan?.priceId ?? undefined, trigger: $upgradeModal.trigger, surface: 'modal' });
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
        <Wordmark href="" size="md" />
        <Select
          bind:value={tier}
          size="small"
          ariaLabel={t('Select plan')}
          options={[
            { value: 'PRO', label: t('Pro · {n} credits', { n: (1000).toLocaleString() }) },
            { value: 'STUDIO', label: t('Studio · {n} credits', { n: (2500).toLocaleString() }) }
          ]}
        />
      </div>
      <div class="price"><strong>€{sel.price}</strong> <span>{t('/month')}</span></div>
      <!-- Leistungen als Zeilen zwischen Haarlinien: Name in Tinte, Erklärung gedämpft darunter -->
      <ul class="benefits">
        <li><b>{t('Generate more')}</b><span>{creditsLine[0]}<span class="wert">{sel.credits.toLocaleString()}</span>{creditsLine[1]}</span></li>
        <li><b>{t('Explore without limits')}</b><span>{t('Unlimited projects and scenario comparisons')}</span></li>
        <li><b>{t('Take your designs further')}</b><span>{t('All exports: PDF, PNG, DXF, SVG, 3DM, OBJ, XLSX, CSV')}</span></li>
        {#if tier === 'STUDIO'}
          <li><b>{t('Floor plans')}</b><span>{t('Down to the furniture, checked against state law')}</span></li>
        {/if}
      </ul>
      <Button variant="primary" size="large" stretch {loading} onclick={checkout}>{tier === 'STUDIO' ? t('Choose Studio') : t('Choose Pro')}</Button>
      <p class="fine">{tier === 'STUDIO' ? t('7-day trial when you take out an annual subscription.') : t('Cancel anytime · Secure checkout')}</p>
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
  /* Kopf ohne Fläche und Marke: Titel und Satz, rechts Platz für das Schließen */
  .head {
    padding: 24px 48px 0 24px;
  }
  .head h3 {
    margin: 0 0 8px;
    font-size: var(--p-schrift-20);
    font-weight: var(--p-gewicht-betont);
    line-height: var(--p-zeile-eng);
    letter-spacing: -0.02em;
    color: var(--tinte);
    text-wrap: balance;
  }
  .head p {
    margin: 0;
    color: var(--tinte-2);
    font-size: var(--p-schrift-13);
    line-height: var(--p-zeile-text);
  }
  .offer {
    margin: 24px 24px 0;
    padding-top: 24px;
    border-top: 1px solid var(--linie-2);
    display: flex;
    flex-direction: column;
    gap: 12px;
  }
  .offer-head {
    display: flex;
    justify-content: space-between;
    align-items: center;
    gap: 8px;
  }
  /* Preis wie auf der Tarifseite: Geist mit Tabellenziffern */
  .price {
    display: flex;
    align-items: baseline;
    gap: 8px;
    color: var(--tinte);
  }
  .price strong {
    font-size: var(--p-schrift-32);
    font-weight: var(--p-gewicht-betont);
    line-height: var(--p-zeile-titel);
    letter-spacing: -0.04em;
    font-variant-numeric: tabular-nums;
  }
  .price span {
    color: var(--tinte-2);
    font-size: var(--p-schrift-13);
  }
  .benefits {
    list-style: none;
    padding: 0;
    margin: 0;
    font-size: var(--p-schrift-13);
    line-height: var(--p-zeile-klein);
  }
  .benefits li {
    display: flex;
    flex-direction: column;
    gap: 2px;
    padding: 8px 0;
    border-top: 1px solid var(--linie-2);
    color: var(--tinte-2);
  }
  .benefits li:last-child {
    border-bottom: 1px solid var(--linie-2);
  }
  .benefits b {
    font-size: var(--p-schrift-13);
    font-weight: var(--p-gewicht-betont);
    color: var(--tinte);
  }
  .benefits .wert {
    font-size: var(--p-schrift-13);
    color: var(--tinte);
  }
  .fine {
    margin: 0;
    text-align: center;
    font-size: var(--p-schrift-12);
    line-height: var(--p-zeile-klein);
    color: var(--tinte-2);
  }
  .compare {
    text-align: center;
    padding: 16px 16px 24px;
  }
  /* Textlink: Violett 600, Unterstreichung erst bei Hover */
  .compare-link {
    color: var(--v-500);
    font-size: var(--p-schrift-13);
    font-weight: var(--p-gewicht-betont);
    text-underline-offset: 3px;
  }
  @media (hover: hover) and (pointer: fine) {
  .compare-link:hover {
    text-decoration: underline;
  }
}
</style>
