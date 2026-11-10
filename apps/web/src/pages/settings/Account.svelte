<script lang="ts">
  import LanguageSelect from '../../lib/i18n/LanguageSelect.svelte';
  import { t } from '../../lib/i18n/index.svelte';
  import { onMount } from 'svelte';
  import Card from '../../components/ui/Card.svelte';
  import Select from '../../components/ui/Select.svelte';
  import Checkbox from '../../components/ui/Checkbox.svelte';
  import Badge from '../../components/ui/Badge.svelte';
  import Wordmark from '../../components/ui/Wordmark.svelte';
  import { user, planType, userSettings } from '../../lib/stores/session';
  import { userApi } from '../../lib/api/endpoints';
  import { notify } from '../../lib/stores/ui';
  import { formatDate } from '../../lib/util/math';

  type Lang = 'EN' | 'DE' | 'SV' | 'LV';
  let language = $state<Lang>($userSettings.language ?? 'EN');
  let consent = $state({ addToNewsletter: false, personalizedEmailsOptIn: false });

  onMount(async () => {
    try {
      const c: any = await userApi.marketingConsent();
      consent = {
        addToNewsletter: !!(c?.addToNewsletter ?? c?.newsletterOptIn),
        personalizedEmailsOptIn: !!c?.personalizedEmailsOptIn
      };
    } catch {
      /* ignore */
    }
  });

  const LANG_NAMES: Record<Lang, string> = { DE: 'German', EN: 'English', LV: 'Latvian', SV: 'Swedish' };
  async function setLanguage(v: Lang) {
    try {
      const s = await userApi.updateSettings({ language: v });
      userSettings.update((x) => ({ ...x, ...(s ?? {}), language: v }));
      notify.success(t('Language updated to {lang}', { lang: t(LANG_NAMES[v]) }));
    } catch (e) {
      notify.error((e as Error).message);
    }
  }
  async function saveConsent() {
    try {
      await userApi.updateMarketingConsent({ ...consent, newsletterOptIn: consent.addToNewsletter });
      notify.success(t('Email preferences updated'));
    } catch (e) {
      notify.error((e as Error).message);
    }
  }
</script>

<h2 class="h">{t('Account settings')}</h2>
<div class="grid">
  <Card title={t('Personal information')}>
    <dl class="kv">
      <div><dt>{t('First name')}</dt><dd>{$user?.firstName ?? '–'}</dd></div>
      <div><dt>{t('Last name')}</dt><dd>{$user?.lastName ?? '–'}</dd></div>
      <div class="full"><dt>{t('Email')}</dt><dd class="email">{$user?.email}</dd></div>
    </dl>
  </Card>
  <Card title={t('Account information')}>
    <dl class="kv">
      <div><dt>{t('Your plan')}</dt><dd class="plan"><Wordmark href="" size="sm" /> <Badge tone={$planType === 'FREE' ? 'grey' : 'dark'}>{$planType}</Badge></dd></div>
      <div><dt>{t('Created at')}</dt><dd>{formatDate($user?.createdAt as string)}</dd></div>
    </dl>
  </Card>
  <Card title={t('Preferences')}>
    <LanguageSelect />
    <Select
      label={t('Parameter naming convention')}
      bind:value={language}
      onchange={setLanguage}
      options={[
        { value: 'DE', label: 'DE' },
        { value: 'EN', label: 'EN' },
        { value: 'LV', label: 'LV' },
        { value: 'SV', label: 'SV' }
      ]}
    />
  </Card>
  <Card title={t('Email preferences')} class="wide">
    <div class="stack">
      <Checkbox bind:checked={consent.addToNewsletter} label={t('I want to receive updates and news from PLOTRA')} onchange={saveConsent} />
      <Checkbox bind:checked={consent.personalizedEmailsOptIn} label={t('I agree to receive personalized emails based on my usage')} onchange={saveConsent} />
    </div>
  </Card>
</div>

<style>
  .h {
    font-size: var(--fs-xl);
    margin-bottom: 1.5rem;
  }
  .grid {
    display: grid;
    grid-template-columns: repeat(3, minmax(0, 1fr));
    gap: 1rem;
  }
  .grid :global(.wide) {
    grid-column: 1 / -1;
  }
  .kv {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: 0.75rem;
    font-size: var(--fs-sm);
  }
  .kv .full {
    grid-column: 1 / -1;
  }
  dt {
    font-size: var(--fs-2xs);
    color: var(--grey-400);
  }
  dd {
    margin: 0;
    color: var(--grey-700);
    overflow-wrap: anywhere;
  }
  .plan {
    display: flex;
    gap: 0.4rem;
    align-items: center;
    flex-wrap: wrap;
  }
  .stack {
    display: flex;
    flex-direction: column;
    gap: 0.75rem;
  }
  @media (max-width: 1100px) {
    .grid {
      grid-template-columns: minmax(0, 1fr);
    }
  }
</style>
