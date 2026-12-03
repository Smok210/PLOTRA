<script lang="ts" module>
  // Sensible Felder nur im Speicher (überleben Schrittwechsel, nicht Reload)
  const mem = { password: '', code: '' };
</script>

<script lang="ts">
  // Registrierung: E-Mail → confirm-email (Code) → password → user-info → work-info → intent → /registration-complete.
  import AuthLayout, { mitZiel } from './AuthLayout.svelte';
  import Button from '../../components/ui/Button.svelte';
  import TextInput from '../../components/ui/TextInput.svelte';
  import Checkbox from '../../components/ui/Checkbox.svelte';
  import Select from '../../components/ui/Select.svelte';
  import PasswordRequirements from '../../components/ui/PasswordRequirements.svelte';
  import OtpInput from '../../components/ui/OtpInput.svelte';
  import { authApi, userApi } from '../../lib/api/endpoints';
  import { navigate, query } from '../../lib/router';
  import { isEmail, isSanitizedName } from '../../lib/util/math';
  import { storage, notify } from '../../lib/stores/ui';
  import { validateSession, loginWithPassword } from '../../lib/stores/session';
  import { setAccessToken } from '../../lib/api/http';
  import { ApiError } from '../../lib/api/http';
  import { t, tServer } from '../../lib/i18n/index.svelte';
  import ModeCards from '../../components/modes/ModeCards.svelte';
  import { isWorkMode, modeFromRole, type WorkMode } from '../../lib/modes/presets';

  let { params = {} }: { params?: Record<string, string> } = $props();

  interface SignupState {
    email: string;
    code: string;
    password: string;
    firstName: string;
    lastName: string;
    country: string;
    company: string;
    role: string;
    intent: string;
    /** Arbeitsmodus (Dok. 61 §3.2, ersetzt „Maßstab“); `modeTouched`: selbst gewählt, sonst Vorauswahl aus der Rolle */
    mode: string;
    modeTouched: boolean;
    agreedToTermsAndPrivacyPolicy: boolean;
    addToNewsletter: boolean;
    personalizedEmailsOptIn: boolean;
  }
  const EMPTY: SignupState = {
    email: '',
    code: '',
    password: '',
    firstName: '',
    lastName: '',
    country: '',
    company: '',
    role: '',
    intent: '',
    mode: '',
    modeTouched: false,
    agreedToTermsAndPrivacyPolicy: false,
    addToNewsletter: false,
    personalizedEmailsOptIn: false
  };
  let s = $state<SignupState>({ ...EMPTY, ...storage.get<Partial<SignupState>>('signupStore', {}), ...mem });
  if ($query.get('email')) s.email = $query.get('email')!;
  // Passwort/Code nie in localStorage ablegen
  $effect(() => {
    const { password: _p, code: _c, ...rest } = $state.snapshot(s);
    mem.password = _p;
    mem.code = _c;
    storage.set('signupStore', rest);
  });

  // Reihenfolge passend zur API: /auth/signup braucht alle Profildaten inkl. Passwort,
  // danach Code-Bestätigung (PATCH /auth/confirm-email liefert den Access-Token).
  const STEPS = ['', 'password', 'user-info', 'work-info', 'intent', 'confirm-email'];
  const step = $derived(params.step ?? '');
  const stepIndex = $derived(Math.max(1, STEPS.indexOf(step) + 1));

  // „Womit starten Sie?“: Vorauswahl aus der Rolle des vorigen Schritts, solange nicht selbst gewählt
  $effect(() => {
    if (step === 'intent' && (!s.modeTouched || !isWorkMode(s.mode))) s.mode = modeFromRole(s.role);
  });
  const mode = $derived<WorkMode>(isWorkMode(s.mode) ? s.mode : modeFromRole(s.role));

  let error = $state<string | null>(null);
  let loading = $state(false);
  let confirm = $state('');

  // Cloudflare Turnstile vor „Konto erstellen“ (nur wenn der Server einen Site-Key meldet; Dok. 64)
  let turnstileSiteKey = $state<string | null>(null);
  let turnstileToken = $state('');
  let turnstileEl = $state<HTMLDivElement | null>(null);
  let turnstileWidget: string | null = null;
  type TurnstileApi = { render: (el: HTMLElement, o: Record<string, unknown>) => string; reset: (id?: string) => void; remove: (id: string) => void };
  const turnstile = () => (window as unknown as { turnstile?: TurnstileApi }).turnstile;
  authApi
    .signupConfig()
    .then((c) => (turnstileSiteKey = c.turnstileSiteKey))
    .catch(() => undefined);
  function loadTurnstile(): Promise<void> {
    if (turnstile()) return Promise.resolve();
    return new Promise((resolve, reject) => {
      const el = document.createElement('script');
      el.src = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit';
      el.async = true;
      el.onload = () => resolve();
      el.onerror = () => reject(new Error('turnstile'));
      document.head.appendChild(el);
    });
  }
  $effect(() => {
    if (step !== 'intent' || !turnstileSiteKey || !turnstileEl) return;
    const el = turnstileEl;
    let cancelled = false;
    loadTurnstile()
      .then(() => {
        if (cancelled || !turnstile()) return;
        turnstileWidget = turnstile()!.render(el, {
          sitekey: turnstileSiteKey,
          action: 'signup',
          callback: (tok: string) => (turnstileToken = tok),
          'expired-callback': () => (turnstileToken = ''),
          'error-callback': () => (turnstileToken = ''),
          theme: 'light'
        });
      })
      .catch(() => (error = t('The security check could not be loaded. Please check your connection or disable content blockers.')));
    return () => {
      cancelled = true;
      if (turnstileWidget) turnstile()?.remove(turnstileWidget);
      turnstileWidget = null;
      turnstileToken = '';
    };
  });

  async function next(e?: Event) {
    e?.preventDefault();
    error = null;
    try {
      loading = true;
      switch (step) {
        case '': {
          if (!isEmail(s.email)) throw new Error(t('Please enter a valid email.'));
          s.email = s.email.trim().toLowerCase();
          // Wegwerf-Adressen früh ablehnen (der Server prüft beim Anlegen noch einmal)
          const check = await authApi.validateEmail(s.email).catch(() => null);
          if (check?.disposable) throw new Error(t('Please use a permanent email address. Disposable email addresses cannot be used for PLOTRA.'));
          navigate(mitZiel('/signup/password'));
          break;
        }
        case 'password': {
          if (s.password.length < 10) throw new Error(t('Password must contain at least 10 characters'));
          if (s.password !== confirm) throw new Error(t('Passwords do not match.'));
          navigate(mitZiel('/signup/user-info'));
          break;
        }
        case 'user-info': {
          if (!isSanitizedName(s.firstName) || !isSanitizedName(s.lastName))
            throw new Error(t('Names can be 1 to 100 characters without special characters.'));
          if (!s.country) throw new Error(t('Please select your country.'));
          navigate(mitZiel('/signup/work-info'));
          break;
        }
        case 'work-info':
          navigate(mitZiel('/signup/intent'));
          break;
        case 'intent': {
          if (!s.agreedToTermsAndPrivacyPolicy) throw new Error(t('Please accept the terms and privacy policy.'));
          if (!s.password) {
            navigate(mitZiel('/signup/password'));
            throw new Error(t('Please set your password again.'));
          }
          if (turnstileSiteKey && !turnstileToken) throw new Error(t('Please complete the security check.'));
          await authApi
            .signup({
            email: s.email,
            password: s.password,
            firstName: s.firstName,
            lastName: s.lastName,
            country: s.country,
            agreedToTermsAndPrivacyPolicy: true,
            addToNewsletter: s.addToNewsletter,
            personalizedEmailsOptIn: s.personalizedEmailsOptIn,
            partnerOptIn: false,
            mode,
            turnstileToken: turnstileToken || undefined
          })
            .catch((e) => {
              // Token ist nur einmal gültig – nach einem Fehler neu ausstellen lassen
              turnstileToken = '';
              if (turnstileWidget) turnstile()?.reset(turnstileWidget);
              throw e;
            });
          navigate(mitZiel('/signup/confirm-email'));
          break;
        }
        case 'confirm-email': {
          if (!/^\d{6}$/.test(s.code)) throw new Error(t('Please enter the 6-digit code from your email.'));
          // Ziel vorher lesen: nach der Bestätigung leitet der Routenschutz (App.svelte) evtl. schon weiter
          const fertig = mitZiel('/registration-complete');
          const res: any = await authApi.confirmEmail(s.email, s.code);
          if (res?.accessToken) {
            setAccessToken(res.accessToken);
            await userApi
              .updateProfile({ firstName: s.firstName, lastName: s.lastName, country: s.country, jobTitle: s.role || undefined, company: s.company ? { name: s.company } : undefined })
              .catch(() => undefined);
            // Modus auch nachtragen, falls er bei /auth/signup nicht ankam (ältere API); Fehler: einmalige Auswahl beim Start
            await userApi.updateSettings({ mode }).catch(() => undefined);
            await validateSession();
          } else {
            await loginWithPassword(s.email, s.password).catch(() => undefined);
          }
          storage.remove('signupStore');
          mem.password = mem.code = '';
          // Ziel von der Website (?redirect=…) bleibt bis „PLOTRA starten“ erhalten (02.12.2026)
          navigate(fertig, { replace: true });
          break;
        }
      }
    } catch (err) {
      error = tServer((err as ApiError).message);
    } finally {
      loading = false;
    }
  }

  async function resend() {
    try {
      await authApi.sendConfirmationMail(s.email);
      notify.success(t('We sent you a new code.'));
    } catch (e) {
      notify.error(tServer((e as Error).message));
    }
  }

  const titles: Record<string, [string, string?]> = $derived({
    '': [t('Create your account'), t('Sign up for free with your work email')],
    'confirm-email': [t('Check your inbox'), t('We sent a 6-digit code to {email}', { email: s.email })],
    password: [t('Set a password'), t('Choose a password with at least 10 characters')],
    'user-info': [t('Tell us about yourself')],
    'work-info': [t('Where do you work?')],
    intent: [t('How will you use PLOTRA?')]
  });
  const COUNTRIES = ['Sweden', 'Germany', 'Latvia', 'Norway', 'Denmark', 'Finland', 'United Kingdom', 'Netherlands', 'Austria', 'Switzerland', 'Other'];
</script>

<AuthLayout title={titles[step]?.[0] ?? t('Sign up')} subtitle={titles[step]?.[1]} step={{ index: stepIndex, total: STEPS.length }} handyHinweis={step === ''}>
  <form onsubmit={next} novalidate>
    {#if step === ''}
      <TextInput bind:value={s.email} type="email" label={t('Work email')} placeholder={t('name@company.com')} autocomplete="email" />
    {:else if step === 'confirm-email'}
      <OtpInput bind:value={s.code} />
      <button type="button" class="link" onclick={resend}>{t('Resend code')}</button>
    {:else if step === 'password'}
      <TextInput bind:value={s.password} passwordToggle label={t('Password')} autocomplete="new-password" />
      <TextInput bind:value={confirm} passwordToggle label={t('Confirm password')} autocomplete="new-password" />
      <PasswordRequirements password={s.password} {confirm} showMatch />
    {:else if step === 'user-info'}
      <TextInput bind:value={s.firstName} label={t('First name')} autocomplete="given-name" />
      <TextInput bind:value={s.lastName} label={t('Last name')} autocomplete="family-name" />
      <Select
        label={t('Country')}
        bind:value={s.country}
        stretch
        placeholder={t('Select country')}
        options={COUNTRIES.map((c) => ({ value: c, label: t(c) }))}
      />
    {:else if step === 'work-info'}
      <TextInput bind:value={s.company} label={t('Company')} autocomplete="organization" />
      <Select
        label={t('Role')}
        bind:value={s.role}
        stretch
        placeholder={t('Select role')}
        options={['Architect', 'Urban planner', 'Developer', 'Municipality', 'Student', 'Other'].map((r) => ({ value: r, label: t(r) }))}
      />
    {:else if step === 'intent'}
      <div class="options" role="radiogroup" aria-label={t('Intent')}>
        {#each [['exploring', 'Exploring', 'I want to see what PLOTRA can do'], ['active', 'Active project', 'I have a site I am working on']] as [v, title, d] (v)}
          <button type="button" role="radio" aria-checked={s.intent === v} class="option-box" class:selected={s.intent === v} onclick={() => (s.intent = v)}>
            <strong>{t(title)}</strong><span>{t(d)}</span>
          </button>
        {/each}
      </div>
      <span class="label">{t('What would you like to start with?')}</span>
      <ModeCards
        value={mode}
        onchange={(m) => {
          s.mode = m;
          s.modeTouched = true;
        }}
      />
      <p class="hint">{t('You can switch the mode at any time at the top of a project or in the settings.')}</p>
      <Checkbox bind:checked={s.agreedToTermsAndPrivacyPolicy}>
        <span
          >{@html t('I agree to the {terms} and {privacy}', {
            terms: `<a href="/terms-and-conditions" target="_blank">${t('Terms & Conditions')}</a>`,
            privacy: `<a href="/privacy-policy" target="_blank">${t('Privacy Policy')}</a>`
          })}</span
        >
      </Checkbox>
      <Checkbox bind:checked={s.addToNewsletter} label={t('I want to receive updates and news from PLOTRA')} />
      <Checkbox bind:checked={s.personalizedEmailsOptIn} label={t('I agree to receive personalized emails based on my usage')} />
      {#if turnstileSiteKey}<div class="turnstile" bind:this={turnstileEl}></div>{/if}
    {/if}
    {#if error}<div class="field-error" role="alert">{error}</div>{/if}
    <Button type="submit" variant="primary" stretch {loading}>{step === 'intent' ? t('Create account') : step === 'confirm-email' ? t('Confirm email') : t('Continue')}</Button>
    <p class="alt">{t('Already have an account?')} <a href={mitZiel('/login')}>{t('Sign in')}</a></p>
  </form>
</AuthLayout>

<style>
  form {
    display: flex;
    flex-direction: column;
    gap: 0.85rem;
  }
  .link {
    font-size: var(--p-schrift-13);
    align-self: flex-start;
  }
  .options {
    display: grid;
    gap: 0.5rem;
  }
  .turnstile {
    min-height: 65px;
  }
  /* Wahlfelder: Haarlinie, gewählt = Auswahlkante violett mit Fliederhauch */
  .option-box {
    border: 1px solid var(--linie);
    border-radius: var(--r-kasten);
    padding: 12px 12px;
    text-align: left;
    display: flex;
    flex-direction: column;
    gap: 2px;
    font-size: var(--p-schrift-13);
    color: var(--tinte);
    background: var(--white);
    transition: border-color var(--p-dauer-bedien) var(--p-kurve-aus), background-color var(--p-dauer-bedien) var(--p-kurve-aus), box-shadow var(--p-dauer-bedien) var(--p-kurve-aus);
  }
  .option-box strong {
    font-weight: var(--p-gewicht-betont);
  }
  @media (hover: hover) and (pointer: fine) {
  .option-box:hover:not(.selected) {
    border-color: var(--linie-knopf);
  }
}
  .option-box span {
    color: var(--tinte-2);
    font-size: var(--p-schrift-12);
  }
  .option-box.selected {
    border-color: var(--linie);
    background: var(--white);
    box-shadow: var(--wahl-kante);
  }
  .hint {
    margin: -4px 0 0;
    font-size: var(--p-schrift-12);
    color: var(--tinte-2);
  }
  .alt {
    font-size: var(--p-schrift-13);
    color: var(--tinte-2);
  }
  @media (prefers-reduced-motion: reduce) {
    .option-box {
      transition: none;
    }
  }
</style>
