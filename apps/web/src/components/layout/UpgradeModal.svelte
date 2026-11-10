<script lang="ts">
  import { t } from '../../lib/i18n/index.svelte';
  // Paywall-Modal: „Go unlimited“ bzw. „Export is a Pro feature“.
  import Modal from '../ui/Modal.svelte';
  import Button from '../ui/Button.svelte';
  import Icon from '../ui/Icon.svelte';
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

  let pkg = $state<number>(500);
  let loading = $state(false);
  const copy = $derived(COPY[$upgradeModal.trigger] ?? COPY.direct);
  const open = $derived($upgradeModal.open);

  async function checkout() {
    loading = true;
    try {
      const plans: any = await billingApi.plans().catch(() => null);
      const list: any[] = Array.isArray(plans) ? plans : (plans?.plans ?? []);
      const pro = list.find((p) => String(p.planType ?? p.title ?? '').toUpperCase().includes('PRO') && (p.credits ?? 500) === pkg) ?? list[0];
      const res: any = await billingApi.checkout({ priceId: pro?.priceId ?? pro?.tiers?.[0]?.priceId, trigger: $upgradeModal.trigger, surface: 'modal' });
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
    <div class="hero">
      <span class="hero-badge">PLOTRA PRO</span>
      <h3>{t(copy.title)}</h3>
      <p>{t(copy.text)}</p>
      <div class="hero-art" aria-hidden="true">
        <span></span><span></span><span></span>
      </div>
    </div>
    <div class="offer">
      <div class="offer-head">
        <Wordmark href="" size="md" pro />
        <Select
          bind:value={pkg}
          size="small"
          ariaLabel={t('Select credit package')}
          options={[
            { value: 500, label: t('{n} credits', { n: 500 }) },
            { value: 1000, label: t('{n} credits', { n: 1000 }) },
            { value: 2500, label: t('{n} credits', { n: 2500 }) }
          ]}
        />
      </div>
      <div class="price"><strong>€{pkg === 500 ? 25 : pkg === 1000 ? 45 : 99}</strong> <span>{t('/month')}</span></div>
      <ul class="benefits">
        <li><Icon name="sparkles" size={18} /><span><b>{t('Generate more')}</b><br />{t('{n} credits every month', { n: pkg })}</span></li>
        <li><Icon name="layers" size={18} /><span><b>{t('Explore without limits')}</b><br />{t('Unlimited projects and scenario comparisons')}</span></li>
        <li><Icon name="upload" size={18} /><span><b>{t('Take your designs further')}</b><br />{t('Export to PDF, 3DM, OBJ and XLS')}</span></li>
      </ul>
      <Button variant="primary" stretch iconRight="arrow-right" {loading} onclick={checkout}>{t('Unlock PLOTRA Pro')}</Button>
      <p class="fine"><Icon name="check" size={12} /> {t('Cancel anytime · Secure checkout')}</p>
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
  .hero {
    position: relative;
    background: linear-gradient(135deg, var(--green-50), var(--green-100));
    padding: 1.5rem 9rem 1.5rem 1.5rem;
    border-radius: var(--radius-md) var(--radius-md) 0 0;
    min-height: 9rem;
  }
  .hero h3 {
    margin: 0.75rem 0 0.4rem;
  }
  .hero p {
    color: var(--grey-600);
  }
  .hero-badge {
    font-size: var(--fs-2xs);
    font-weight: 600;
    letter-spacing: 0.08em;
    background: var(--white);
    color: var(--green-600);
    padding: 3px 8px;
    border-radius: var(--radius-xs);
  }
  .hero-art {
    position: absolute;
    right: 1.5rem;
    bottom: 1.25rem;
    display: flex;
    align-items: flex-end;
    gap: 4px;
  }
  .hero-art span {
    width: 26px;
    background: var(--white);
    border: 1px solid var(--green-200);
    border-radius: 3px 3px 0 0;
  }
  .hero-art span:nth-child(1) {
    height: 44px;
  }
  .hero-art span:nth-child(2) {
    height: 70px;
  }
  .hero-art span:nth-child(3) {
    height: 32px;
  }
  .offer {
    margin: -0.75rem 1rem 0;
    background: var(--white);
    border: 1px solid var(--grey-200);
    border-radius: var(--radius-lg);
    padding: 1.25rem;
    display: flex;
    flex-direction: column;
    gap: 1rem;
    position: relative;
  }
  .offer-head {
    display: flex;
    justify-content: space-between;
    align-items: center;
    gap: 0.5rem;
  }
  .price strong {
    font-size: var(--fs-xl);
    color: var(--grey-700);
  }
  .price span {
    color: var(--grey-400);
    font-size: var(--fs-sm);
  }
  .benefits {
    list-style: none;
    padding: 0;
    display: flex;
    flex-direction: column;
    gap: 0.75rem;
    font-size: var(--fs-xs);
  }
  .benefits li {
    display: flex;
    gap: 0.75rem;
    align-items: flex-start;
    color: var(--grey-500);
  }
  .benefits b {
    color: var(--grey-700);
  }
  .benefits :global(svg) {
    color: var(--green-500);
    margin-top: 2px;
  }
  .fine {
    text-align: center;
    font-size: var(--fs-2xs);
    color: var(--grey-400);
  }
  .compare {
    text-align: center;
    padding: 1rem;
  }
  .compare-link {
    color: var(--green-600);
    font-weight: 600;
    font-size: var(--fs-xs);
    text-decoration: underline;
  }
  @media (max-width: 480px) {
    .hero {
      padding-right: 1.5rem;
    }
    .hero-art {
      display: none;
    }
  }
</style>
