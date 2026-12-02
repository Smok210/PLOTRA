<script lang="ts">
  import AuthLayout, { mitZiel } from './AuthLayout.svelte';
  import Button from '../../components/ui/Button.svelte';
  import OtpInput from '../../components/ui/OtpInput.svelte';
  import { authApi } from '../../lib/api/endpoints';
  import { navigate, query, safeRedirect } from '../../lib/router';
  import { notify } from '../../lib/stores/ui';
  import { setTokenAndValidate } from '../../lib/stores/session';
  import { t, tServer } from '../../lib/i18n/index.svelte';

  let { params = {} }: { params?: Record<string, string> } = $props();
  const email = $query.get('email') ?? '';
  let code = $state(params['*'] && /^\d{6}$/.test(params['*']) ? params['*'] : ($query.get('code') ?? ''));
  let error = $state<string | null>(null);
  let loading = $state(false);

  async function submit(e: Event) {
    e.preventDefault();
    if (!/^\d{6}$/.test(code)) {
      error = t('Please enter the 6-digit code from your email.');
      return;
    }
    loading = true;
    error = null;
    try {
      // Ziel vorher lesen (nach der Anmeldung leitet der Routenschutz evtl. schon weiter)
      const ziel = safeRedirect($query.get('redirect'));
      const zurAnmeldung = mitZiel('/login', { email });
      const res: any = await authApi.confirmEmail(email, code);
      notify.success(t('Your email has been confirmed.'));
      if (res?.accessToken && (await setTokenAndValidate(res.accessToken))) navigate(ziel, { replace: true });
      else navigate(zurAnmeldung);
    } catch (err) {
      error = tServer((err as Error).message);
    } finally {
      loading = false;
    }
  }
</script>

<AuthLayout title={t('Confirm your email')} subtitle={email ? t('Enter the code we sent to {email}', { email }) : t('Enter the code from your email')}>
  <form onsubmit={submit} novalidate>
    <OtpInput bind:value={code} />
    {#if error}<div class="field-error" role="alert">{error}</div>{/if}
    <Button type="submit" variant="primary" stretch {loading}>{t('Confirm email')}</Button>
    <Button variant="ghost" stretch onclick={() => authApi.sendConfirmationMail(email).then(() => notify.success(t('We sent you a new code.')))}
      >{t('Resend code')}</Button
    >
  </form>
</AuthLayout>

<style>
  form {
    display: flex;
    flex-direction: column;
    gap: 0.75rem;
  }
</style>
