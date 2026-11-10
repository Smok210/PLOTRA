<script lang="ts">
  // SSO-Kollision: bestehendes Passwortkonto verknüpfen (POST /sso/link).
  import AuthLayout from './AuthLayout.svelte';
  import Button from '../../components/ui/Button.svelte';
  import TextInput from '../../components/ui/TextInput.svelte';
  import { http } from '../../lib/api/http';
  import { query, navigate } from '../../lib/router';
  import { setTokenAndValidate } from '../../lib/stores/session';
  import { t, tServer } from '../../lib/i18n/index.svelte';

  let email = $state($query.get('email') ?? '');
  let password = $state('');
  let error = $state<string | null>(null);
  let loading = $state(false);

  async function submit(e: Event) {
    e.preventDefault();
    loading = true;
    error = null;
    try {
      const res: any = await http.post('/sso/link', { email, password });
      if (res?.accessToken) await setTokenAndValidate(res.accessToken);
      navigate('/', { replace: true });
    } catch (err) {
      error = tServer((err as Error).message);
    } finally {
      loading = false;
    }
  }
</script>

<AuthLayout title={t('Link your account')} subtitle={t('An account with this email already exists. Enter your password to connect it.')}>
  <form onsubmit={submit} novalidate>
    <TextInput bind:value={email} type="email" label={t('Email')} />
    <TextInput bind:value={password} passwordToggle label={t('Password')} {error} />
    <Button type="submit" variant="primary" stretch {loading}>{t('Link account')}</Button>
  </form>
</AuthLayout>

<style>
  form {
    display: flex;
    flex-direction: column;
    gap: 0.75rem;
  }
</style>
