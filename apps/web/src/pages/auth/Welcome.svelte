<script lang="ts">
  import AuthLayout, { mitZiel, SSO_ZIEL } from './AuthLayout.svelte';
  import Button from '../../components/ui/Button.svelte';
  import TextInput from '../../components/ui/TextInput.svelte';
  import Callout from '../../components/ui/Callout.svelte';
  import { authApi } from '../../lib/api/endpoints';
  import { navigate, query } from '../../lib/router';
  import { isEmail } from '../../lib/util/math';
  import { storage } from '../../lib/stores/ui';
  import { t, tServer } from '../../lib/i18n/index.svelte';

  let email = $state($query.get('email') ?? '');
  let error = $state<string | null>(null);
  let loading = $state(false);
  let expired = $state(false);
  const lastSso = storage.get<string | null>('lastUsedSsoProvider', null);

  try {
    expired = sessionStorage.getItem('session_expired') === 'true';
  } catch {
    /* ignore */
  }

  async function submit(e: Event) {
    e.preventDefault();
    error = null;
    if (!isEmail(email)) {
      error = t('Please enter a valid email.');
      return;
    }
    loading = true;
    const addr = email.trim().toLowerCase();
    try {
      const res: any = await authApi.validateEmail(addr);
      const exists = res?.exists ?? res?.isRegistered ?? res?.registered ?? res?.userExists ?? res?.emailExists ?? true;
      // E-Mail plus Ziel und Sprache (?redirect, ?lang) weitergeben (02.12.2026)
      const mit = (pfad: string) => mitZiel(pfad, { email: addr });
      if (exists === false || res?.isNewUser === true) {
        storage.set('signupStore', { email: addr });
        navigate(mit('/signup'));
      } else if (res?.emailConfirmed === false) {
        await authApi.sendConfirmationMail(addr).catch(() => undefined);
        navigate(mit('/confirm-email'));
      } else {
        navigate(mit('/password'));
      }
    } catch (err) {
      error = tServer((err as Error).message);
    } finally {
      loading = false;
    }
  }

  function sso(provider: 'google' | 'microsoft') {
    storage.set('lastUsedSsoProvider', provider);
    // Ziel über den Umweg zum Anbieter retten; SsoCallback liest es wieder
    try {
      const ziel = $query.get('redirect');
      if (ziel) sessionStorage.setItem(SSO_ZIEL, ziel);
      else sessionStorage.removeItem(SSO_ZIEL);
    } catch {
      /* ohne Speicher: nach der Anmeldung zu den Projekten */
    }
    window.location.href = authApi.ssoAuthorizeUrl(provider, 'login');
  }
</script>

<AuthLayout title={t('Welcome to PLOTRA')} subtitle={t('Sign in or sign up for free\nwith your work email')} handyHinweis>
  {#if expired}
    <Callout level="warning">{t('Session expired. Please log in to save your work.')}</Callout>
  {/if}
  <Button stretch icon="google" onclick={() => sso('google')}>
    {t('Continue with {provider}', { provider: 'Google' })} {#if lastSso === 'google'}<span class="last">{t('Last used')}</span>{/if}
  </Button>
  <Button stretch icon="microsoft" onclick={() => sso('microsoft')}>
    {t('Continue with {provider}', { provider: 'Microsoft' })} {#if lastSso === 'microsoft'}<span class="last">{t('Last used')}</span>{/if}
  </Button>
  <div class="divider"><span>{t('or')}</span></div>
  <form onsubmit={submit} novalidate>
    <TextInput
      bind:value={email}
      type="email"
      placeholder={t('name@company.com')}
      autocomplete="email"
      aria-label={t('Work email')}
      {error}
    />
    <Button type="submit" variant="primary" stretch {loading}>{t('Continue')}</Button>
  </form>
  <p class="forgot"><a href="/forgot">{t('Forgot your password?')}</a></p>
</AuthLayout>

<style>
  form {
    display: flex;
    flex-direction: column;
    gap: 12px;
  }
  .divider {
    display: flex;
    align-items: center;
    gap: 12px;
    color: var(--tinte-2);
    font-size: var(--p-schrift-12);
    margin: 8px 0;
  }
  .divider::before,
  .divider::after {
    content: '';
    flex: 1;
    height: 1px;
    background: var(--linie-2);
  }
  .last {
    font-size: var(--p-schrift-12);
    font-weight: var(--p-gewicht-normal);
    color: var(--tinte-2);
    margin-left: 4px;
  }
  .forgot {
    font-size: var(--p-schrift-13);
  }
</style>
