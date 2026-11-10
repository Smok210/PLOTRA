<script lang="ts">
  import { onMount } from 'svelte';
  import AuthLayout from './AuthLayout.svelte';
  import Button from '../../components/ui/Button.svelte';
  import TextInput from '../../components/ui/TextInput.svelte';
  import { navigate, query } from '../../lib/router';
  import { loginWithPassword } from '../../lib/stores/session';
  import { ApiError, Status } from '../../lib/api/http';
  import { t, tServer } from '../../lib/i18n/index.svelte';

  const email = $query.get('email') ?? '';
  let password = $state('');
  let error = $state<string | null>(null);
  let loading = $state(false);

  onMount(() => {
    if (!email) navigate('/login', { replace: true });
  });

  async function submit(e: Event) {
    e.preventDefault();
    if (!password) {
      error = t('Please enter your password.');
      return;
    }
    loading = true;
    error = null;
    try {
      const ok = await loginWithPassword(email, password);
      if (ok) navigate($query.get('redirect') || '/', { replace: true });
    } catch (err) {
      const e2 = err as ApiError;
      if (e2.status === Status.EmailNotConfirmed) navigate(`/confirm-email?email=${encodeURIComponent(email)}`);
      else error = e2.status === 401 || e2.status === 400 ? t('Incorrect email or password.') : tServer(e2.message);
    } finally {
      loading = false;
    }
  }
</script>

<AuthLayout title={t('Enter your password')} subtitle={email}>
  <form onsubmit={submit} novalidate>
    <TextInput bind:value={password} passwordToggle label={t('Password')} autocomplete="current-password" {error} autofocus />
    <Button type="submit" variant="primary" stretch {loading}>{t('Sign in')}</Button>
  </form>
  <div class="links">
    <a href="/login">{t('Use another email')}</a>
    <a href="/forgot?email={encodeURIComponent(email)}">{t('Forgot password?')}</a>
  </div>
</AuthLayout>

<style>
  form {
    display: flex;
    flex-direction: column;
    gap: 0.75rem;
  }
  .links {
    display: flex;
    justify-content: space-between;
    font-size: var(--fs-xs);
  }
  .links a {
    color: var(--grey-500);
  }
</style>
