<script lang="ts">
  import { t, LOCALES, locale, setLocale, isLocale } from '../../lib/i18n/index.svelte';
  import { onMount } from 'svelte';
  import Card from './Section.svelte';
  import Select from '../../components/ui/Select.svelte';
  import Checkbox from '../../components/ui/Checkbox.svelte';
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

  // Oberflächensprache (wie LanguageSelect, aber im gleichen Feldbaustein wie die Parameter-Benennung)
  let uiLang = $state<string>(locale.current);
  async function chooseUi(v: string) {
    if (!isLocale(v)) return;
    await setLocale(v);
    try {
      const s = await userApi.updateSettings({ uiLanguage: v });
      userSettings.update((x) => ({ ...x, ...(s ?? {}), uiLanguage: v }));
    } catch {
      /* die Gerätewahl gilt trotzdem */
    }
  }
  const planName = $derived($planType ? $planType.charAt(0) + $planType.slice(1).toLowerCase() : '–');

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
<div class="stack">
  <Card title={t('Personal information')}>
    <dl class="kv">
      <div><dt>{t('First name')}</dt><dd>{$user?.firstName ?? '–'}</dd></div>
      <div><dt>{t('Last name')}</dt><dd>{$user?.lastName ?? '–'}</dd></div>
      <div><dt>{t('Email')}</dt><dd class="email">{$user?.email}</dd></div>
    </dl>
  </Card>
  <Card title={t('Account information')}>
    <dl class="kv">
      <div><dt>{t('Your plan')}</dt><dd>{planName} <a class="more" href="/plans">{t('See plans')}</a></dd></div>
      <div><dt>{t('Created at')}</dt><dd>{formatDate($user?.createdAt as string)}</dd></div>
    </dl>
  </Card>
  <Card title={t('Preferences')}>
    <div class="fields">
      <Select label={t('Language')} bind:value={uiLang} onchange={chooseUi} stretch options={LOCALES.map((l) => ({ value: l.code as string, label: l.name }))} />
      <Select
        label={t('Technical terms')}
        bind:value={language}
        onchange={setLanguage}
        stretch
        options={[
          { value: 'DE', label: t('German (GFZ, GRZ, BGF)') },
          { value: 'EN', label: t('International (FAR, SCR, GFA)') },
          { value: 'LV', label: t('Latvian') },
          { value: 'SV', label: t('Swedish') }
        ]}
      />
      <p class="help">{t('Names of the key figures in panels, tables and exports, independent of the interface language.')}</p>
    </div>
  </Card>
  <Card title={t('Email preferences')}>
    <div class="checks">
      <Checkbox bind:checked={consent.addToNewsletter} label={t('I want to receive updates and news from PLOTRA')} onchange={saveConsent} />
      <Checkbox bind:checked={consent.personalizedEmailsOptIn} label={t('I agree to receive personalized emails based on my usage')} onchange={saveConsent} />
    </div>
  </Card>
</div>

<style>
  .h {
    font-size: var(--fs-xl);
    margin-bottom: 2rem;
  }
  .stack {
    display: flex;
    flex-direction: column;
    gap: 2.25rem;
    max-width: 44rem;
  }
  .kv {
    margin: 0;
    font-size: var(--fs-sm);
  }
  .kv > div {
    display: grid;
    grid-template-columns: 12rem minmax(0, 1fr);
    gap: 1rem;
    padding: 0.4rem 0;
  }
  dt {
    color: var(--grey-500);
  }
  dd {
    margin: 0;
    color: var(--grey-700);
    overflow-wrap: anywhere;
    font-variant-numeric: tabular-nums;
  }
  .more {
    margin-left: 0.75rem;
    color: var(--grey-600);
    text-decoration: underline;
    text-underline-offset: 3px;
    text-decoration-color: var(--grey-300);
  }
  .more:hover {
    color: var(--grey-700);
    text-decoration-color: currentColor;
  }
  .fields {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: 1rem;
  }
  .help {
    grid-column: 2;
    margin: -0.5rem 0 0;
    font-size: 12px;
    color: var(--grey-500);
  }
  .checks {
    display: flex;
    flex-direction: column;
    gap: 0.75rem;
  }
  @media (max-width: 640px) {
    .kv > div {
      grid-template-columns: minmax(0, 1fr);
      gap: 0.1rem;
    }
    .fields {
      grid-template-columns: minmax(0, 1fr);
    }
  }
</style>
