<script lang="ts">
  import { t, tServer, LOCALES, locale, setLocale, isLocale } from '../../lib/i18n/index.svelte';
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
  import { formatDate, isSanitizedName } from '../../lib/util/math';
  import Button from '../../components/ui/Button.svelte';
  import TextInput from '../../components/ui/TextInput.svelte';
  import OtpInput from '../../components/ui/OtpInput.svelte';
  import type { ApiError } from '../../lib/api/http';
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

  // Name ändern (02.12.2026): PATCH /user/profile kann Vor- und Nachname
  let editName = $state(false);
  let first = $state('');
  let last = $state('');
  let nameError = $state<string | null>(null);
  let savingName = $state(false);
  function startName() {
    first = $user?.firstName ?? '';
    last = $user?.lastName ?? '';
    nameError = null;
    editName = true;
  }
  async function saveName(e: Event) {
    e.preventDefault();
    const f = first.trim();
    const l = last.trim();
    if (!isSanitizedName(f) || (l && !isSanitizedName(l))) return void (nameError = t('Names can be 1 to 100 characters without special characters.'));
    savingName = true;
    try {
      await userApi.updateProfile({ firstName: f, ...(l ? { lastName: l } : {}) });
      user.update((u) => (u ? { ...u, firstName: f, lastName: l || u.lastName } : u));
      notify.success(t('Saved'));
      editName = false;
    } catch (err) {
      nameError = (err as Error).message;
    } finally {
      savingName = false;
    }
  }

  // E-Mail ändern (02.12.2026): neue Adresse + Passwort → Code an die neue Adresse → Code bestätigen (POST/PATCH /user/email)
  let emailStep = $state<'view' | 'request' | 'code'>('view');
  let newEmail = $state('');
  let emailPassword = $state('');
  let emailCode = $state('');
  let emailError = $state<string | null>(null);
  let codeError = $state<string | null>(null);
  let emailBusy = $state(false);
  const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
  function startEmail() {
    newEmail = '';
    emailPassword = '';
    emailCode = '';
    emailError = null;
    codeError = null;
    emailStep = 'request';
  }
  function emailErrorText(err: unknown): string {
    const reason = (err as ApiError).body?.reason;
    if (reason === 'NO_PASSWORD') return t('Your account has no password yet. Set one with “Forgot password?” on the sign-in page first.');
    if (reason === 'WRONG_PASSWORD') return t('Password is incorrect');
    if (reason === 'SAME_EMAIL') return t('This is already your email address.');
    if (reason === 'INVALID_CODE') return t('Invalid confirmation code');
    if (reason === 'EMAIL_TAKEN') return t('This email address is already in use.');
    return tServer((err as Error).message);
  }
  async function requestEmail(e: Event) {
    e.preventDefault();
    const address = newEmail.trim().toLowerCase();
    if (!EMAIL_RE.test(address)) return void (emailError = t('Please enter a valid email.'));
    if (address === $user?.email?.toLowerCase()) return void (emailError = t('This is already your email address.'));
    if (!emailPassword) return void (emailError = t('Password is incorrect'));
    emailBusy = true;
    emailError = null;
    try {
      await userApi.requestEmailChange(address, emailPassword);
      newEmail = address;
      emailPassword = '';
      emailCode = '';
      codeError = null;
      emailStep = 'code';
    } catch (err) {
      emailError = emailErrorText(err);
    } finally {
      emailBusy = false;
    }
  }
  async function confirmEmail(e: Event) {
    e.preventDefault();
    if (!/^\d{6}$/.test(emailCode)) return void (codeError = t('Please enter the 6-digit code from your email.'));
    emailBusy = true;
    codeError = null;
    try {
      const profile = await userApi.confirmEmailChange(emailCode);
      user.update((u) => (u ? { ...u, ...profile } : profile));
      notify.success(t('Email address changed'));
      emailStep = 'view';
    } catch (err) {
      codeError = emailErrorText(err);
    } finally {
      emailBusy = false;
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
    {#if editName}
      <form class="name-form" onsubmit={saveName} novalidate>
        <TextInput label={t('First name')} bind:value={first} maxlength={100} autocomplete="given-name" />
        <TextInput label={t('Last name')} bind:value={last} maxlength={100} autocomplete="family-name" error={nameError} />
        <div class="name-actions">
          <Button size="small" onclick={() => (editName = false)}>{t('Cancel')}</Button>
          <Button size="small" type="submit" variant="primary" loading={savingName}>{t('Save')}</Button>
        </div>
      </form>
    {:else}
      <dl class="kv">
        <div><dt>{t('First name')}</dt><dd>{$user?.firstName ?? '–'}</dd><dd class="act"><Button size="small" variant="ghost" onclick={startName}>{t('Change')}</Button></dd></div>
        <div><dt>{t('Last name')}</dt><dd>{$user?.lastName ?? '–'}</dd></div>
      </dl>
    {/if}
    {#if emailStep === 'request'}
      <form class="email-form" onsubmit={requestEmail} novalidate>
        <TextInput label={t('New email address')} type="email" bind:value={newEmail} maxlength={254} autocomplete="email" />
        <TextInput label={t('Password')} type="password" passwordToggle bind:value={emailPassword} autocomplete="current-password" />
        {#if emailError}<div class="field-error" role="alert">{emailError}</div>{/if}
        <p class="help-row">{t('We send a 6-digit code to the new address. Your sign-in changes only after you confirm it.')}</p>
        <div class="name-actions">
          <Button size="small" onclick={() => (emailStep = 'view')}>{t('Cancel')}</Button>
          <Button size="small" type="submit" variant="primary" loading={emailBusy}>{t('Send code')}</Button>
        </div>
      </form>
    {:else if emailStep === 'code'}
      <form class="code-form" onsubmit={confirmEmail} novalidate>
        <p class="help-row">{t('Enter the code we sent to {email}', { email: newEmail })}</p>
        <OtpInput bind:value={emailCode} />
        {#if codeError}<div class="field-error" role="alert">{codeError}</div>{/if}
        <p class="help-row">{t('No code? Check the address and your spam folder. The code is valid for 30 minutes.')}</p>
        <div class="name-actions">
          <Button size="small" variant="ghost" onclick={() => (emailStep = 'request')}>{t('Use a different address')}</Button>
          <Button size="small" onclick={() => (emailStep = 'view')}>{t('Cancel')}</Button>
          <Button size="small" type="submit" variant="primary" loading={emailBusy}>{t('Confirm')}</Button>
        </div>
      </form>
    {:else}
      <dl class="kv">
        <div><dt>{t('Email')}</dt><dd class="email">{$user?.email}</dd><dd class="act"><Button size="small" variant="ghost" onclick={startEmail}>{t('Change')}</Button></dd></div>
      </dl>
    {/if}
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
  .kv + .kv > div:first-child,
  .name-form + .kv > div:first-child {
    border-top: 1px solid var(--linie-2);
  }
  .kv > div:has(.act) {
    grid-template-columns: 12rem minmax(0, 1fr) auto;
    align-items: center;
  }
  .kv .act {
    font-weight: var(--p-gewicht-normal);
  }
  /* E-Mail ändern: Formular unter der Haarlinie der Namenszeilen, Code-Feld links bündig */
  .email-form,
  .code-form {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: var(--p-abstand-zeile);
    margin-top: var(--p-abstand-gruppe);
    padding-top: var(--p-abstand-gruppe);
    border-top: 1px solid var(--linie-2);
  }
  .code-form {
    grid-template-columns: minmax(0, 1fr);
    justify-items: start;
  }
  .code-form :global(.otp) {
    justify-content: flex-start;
  }
  .code-form .name-actions {
    justify-self: stretch;
  }
  .help-row {
    grid-column: 1 / -1;
    margin: 0;
    font-size: var(--p-schrift-12);
    line-height: var(--p-zeile-klein);
    color: var(--tinte-2);
  }
  .email-form .field-error {
    grid-column: 1 / -1;
  }
  .name-form {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: var(--p-abstand-gruppe);
    margin-bottom: var(--p-abstand-gruppe);
  }
  .name-actions {
    grid-column: 1 / -1;
    display: flex;
    justify-content: flex-end;
    gap: var(--p-abstand-bedien);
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
    margin: 12px 0 0;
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
    .fields,
    .email-form {
      grid-template-columns: minmax(0, 1fr);
    }
  }
</style>
