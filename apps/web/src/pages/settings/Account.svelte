<script lang="ts">
  import { t, LOCALES, locale, setLocale, isLocale } from '../../lib/i18n/index.svelte';
  import { onMount } from 'svelte';
  import Card from './Section.svelte';
  import Select from '../../components/ui/Select.svelte';
  import Checkbox from '../../components/ui/Checkbox.svelte';
  import { user, planType, userSettings, setUserMode } from '../../lib/stores/session';
  import ModeCards from '../../components/modes/ModeCards.svelte';
  import { DEFAULT_MODE, isWorkMode, modePreset, type WorkMode } from '../../lib/modes/presets';
  import { userApi } from '../../lib/api/endpoints';
  import { notify, persisted } from '../../lib/stores/ui';
  import type { AgentMode } from '../../lib/types';
  import { formatDate } from '../../lib/util/math';
  import SegmentedControl from '../../components/ui/SegmentedControl.svelte';
  import { theme, type ThemeChoice } from '../../lib/stores/theme.svelte';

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
  // Arbeitsmodus (Dok. 61): Standard für neue Projekte und Spalten der Projektübersicht
  let workMode = $state<WorkMode>(isWorkMode($userSettings.mode) ? $userSettings.mode : isWorkMode($user?.suggestedMode) ? $user!.suggestedMode! : DEFAULT_MODE);
  async function chooseMode(m: WorkMode) {
    try {
      await setUserMode(m);
      notify.success(t('Work mode: {mode}', { mode: modePreset(m).label() }));
    } catch (e) {
      notify.error((e as Error).message);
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
  // Dok. 74 §12: Agentenmodus und Flächennorm hier statt im Eingabefeld des Assistenten bzw. im Panel „Kennzahlen“
  let agentMode = $state<AgentMode>($userSettings.aiChatMode ?? 'ask-for-approval');
  async function setAgentMode(v: AgentMode) {
    userSettings.update((x) => ({ ...x, aiChatMode: v }));
    try {
      await userApi.updateSettings({ aiChatMode: v });
      notify.success(t('Saved'));
    } catch {
      notify.error(t('Could not save your changes · click to retry'));
    }
  }
  const statNorm = persisted<'din' | 'intl'>('statisticsNorm', 'din');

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
      <div><dt>{t('Created at')}</dt><dd class="datum">{formatDate($user?.createdAt as string)}</dd></div>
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
      <Select
        label={t('Area standard')}
        value={$statNorm}
        onchange={(v) => statNorm.set(v as 'din' | 'intl')}
        stretch
        options={[
          { value: 'din', label: 'DIN 277' },
          { value: 'intl', label: 'GFA/NIA' }
        ]}
      />
      <Select
        label={t('AI assistant')}
        bind:value={agentMode}
        onchange={(v) => setAgentMode(v as AgentMode)}
        stretch
        options={[
          { value: 'read-only', label: t('Read-only') },
          { value: 'ask-for-approval', label: t('Ask for approval') },
          { value: 'accept-edits', label: t('Accept edits') }
        ]}
      />
      <p class="help">{t('Whether the assistant may change the project: only read, ask before each change, or make changes right away.')}</p>
    </div>
  </Card>
  <!-- Farbmodus (Farbkonzept B): hell, dunkel oder wie das System; wirkt sofort und bleibt in diesem Browser gespeichert -->
  <Card title={t('Appearance')}>
    <SegmentedControl
      label={t('Appearance')}
      size="medium"
      value={theme.choice}
      onchange={(v: ThemeChoice) => theme.set(v)}
      options={[
        { value: 'light', label: t('Light mode') },
        { value: 'dark', label: t('Dark mode') },
        { value: 'system', label: t('Match system') }
      ]}
    />
    <p class="help mode-help">{t('Light, dark or as set in your operating system. Plan sheets, reports and printouts always stay light.')}</p>
  </Card>
  <Card title={t('Work mode')}>
    <ModeCards bind:value={workMode} onchange={chooseMode} compact />
    <p class="help mode-help">{t('Sets the columns of your project overview and the start view of new projects. Each project can use its own mode (switch at the top of the project).')}</p>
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
    font-size: var(--p-schrift-32);
    line-height: var(--p-zeile-titel);
    letter-spacing: -0.035em;
    color: var(--tinte);
    margin-bottom: 8px;
  }
  .stack {
    display: flex;
    flex-direction: column;
    gap: 0;
    max-width: 44rem;
  }
  .kv {
    margin: 0;
    font-size: var(--fs-sm);
  }
  /* Wertzeilen: Name gedämpft links, Wert rechts daneben, leise Haarlinie */
  .kv > div {
    display: grid;
    grid-template-columns: 12rem minmax(0, 1fr);
    gap: 16px;
    padding: 8px 0;
    border-bottom: 1px solid var(--linie-2);
  }
  .kv > div:last-child {
    border-bottom: 0;
  }
  dt {
    color: var(--tinte-2);
  }
  dd {
    margin: 0;
    color: var(--tinte);
    font-weight: var(--p-gewicht-betont);
    overflow-wrap: anywhere;
  }
  dd.wert,
  dd.datum {
    font-size: var(--p-schrift-13);
  }
  /* Textlink: Violett 600, Unterstreichung erst bei Hover */
  .more {
    margin-left: 12px;
    font-weight: var(--p-gewicht-betont);
    color: var(--v-500);
    text-decoration: none;
    text-underline-offset: 3px;
  }
  @media (hover: hover) and (pointer: fine) {
  .more:hover {
    text-decoration: underline;
  }
}
  .fields {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: 1rem;
  }
  .help {
    grid-column: 2;
    margin: -8px 0 0;
    font-size: var(--p-schrift-12);
    line-height: var(--p-zeile-klein);
    color: var(--tinte-2);
  }
  .mode-help {
    margin: 10px 0 0;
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
