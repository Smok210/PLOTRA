<script lang="ts">
  // UF-4: E-Mail → Code (Mail) → neues Passwort → /login?email=…
  import AuthLayout from './AuthLayout.svelte';
  import Button from '../../components/ui/Button.svelte';
  import TextInput from '../../components/ui/TextInput.svelte';
  import OtpInput from '../../components/ui/OtpInput.svelte';
  import PasswordRequirements from '../../components/ui/PasswordRequirements.svelte';
  import { authApi } from '../../lib/api/endpoints';
  import { navigate, query } from '../../lib/router';
  import { isEmail } from '../../lib/util/math';
  import { notify } from '../../lib/stores/ui';
  import { t, tServer } from '../../lib/i18n/index.svelte';

  let { params = {} }: { params?: Record<string, string> } = $props();
  let email = $state($query.get('email') ?? '');
  let code = $state(params.code ?? '');
  let password = $state('');
  let confirm = $state('');
  let sent = $state(!!params.code);
  let error = $state<string | null>(null);
  let loading = $state(false);

  async function sendCode(e: Event) {
    e.preventDefault();
    if (!isEmail(email)) {
      error = t('Please enter a valid email.');
      return;
    }
    loading = true;
    error = null;
    try {
      await authApi.sendResetCode(email.trim().toLowerCase());
      sent = true;
    } catch (err) {
      error = tServer((err as Error).message);
    } finally {
      loading = false;
    }
  }

  async function reset(e: Event) {
    e.preventDefault();
    error = null;
    if (password.length < 10) return void (error = t('Password must contain at least 10 characters'));
    if (password !== confirm) return void (error = t('Passwords do not match.'));
    loading = true;
    try {
      await authApi.resetPassword(email.trim().toLowerCase(), code, password);
      notify.success(t('Your password has been reset.'));
      navigate(`/login?email=${encodeURIComponent(email)}`);
    } catch (err) {
      error = tServer((err as Error).message);
    } finally {
      loading = false;
    }
  }
</script>

{#if !sent}
  <AuthLayout title={t('Forgot your password?')} subtitle={t("Enter your email and we'll send you a code to reset it.")}>
    <form onsubmit={sendCode} novalidate>
      <TextInput bind:value={email} type="email" placeholder="name@work-email.com" aria-label={t('Email')} {error} />
      <Button type="submit" variant="primary" stretch {loading}>{t('Send reset code')}</Button>
      <a class="back" href="/login">{t('Back to sign in')}</a>
    </form>
  </AuthLayout>
{:else}
  <AuthLayout title={t('Reset your password')} subtitle={email ? t('Enter the code we sent to {email}', { email }) : t('Enter the code from your email')}>
    <form onsubmit={reset} novalidate>
      {#if !email}<TextInput bind:value={email} type="email" label={t('Email')} />{/if}
      <OtpInput bind:value={code} />
      <TextInput bind:value={password} passwordToggle label={t('New password')} autocomplete="new-password" />
      <TextInput bind:value={confirm} passwordToggle label={t('Confirm new password')} autocomplete="new-password" />
      <PasswordRequirements {password} {confirm} showMatch />
      {#if error}<div class="field-error" role="alert">{error}</div>{/if}
      <Button type="submit" variant="primary" stretch {loading}>{t('Reset password')}</Button>
    </form>
  </AuthLayout>
{/if}

<style>
  form {
    display: flex;
    flex-direction: column;
    gap: 0.75rem;
  }
  .back {
    text-align: center;
    font-size: var(--fs-xs);
    color: var(--grey-500);
  }
</style>
