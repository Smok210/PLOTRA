<script lang="ts">
  import { onMount } from 'svelte';
  import AuthLayout, { SSO_ZIEL } from './AuthLayout.svelte';
  import Button from '../../components/ui/Button.svelte';
  import PageLoader from '../../components/ui/PageLoader.svelte';
  import { refreshAccessToken } from '../../lib/api/http';
  import { validateSession } from '../../lib/stores/session';
  import { navigate, query, safeRedirect } from '../../lib/router';
  import { storage } from '../../lib/stores/ui';
  import { t } from '../../lib/i18n/index.svelte';

  let failed = $state<string | null>(null);

  onMount(async () => {
    const err = $query.get('error');
    if (err) {
      failed = $query.get('error_description') ?? err;
      return;
    }
    const provider = $query.get('provider');
    if (provider) storage.set('lastUsedSsoProvider', provider);
    if ($query.get('existing') === 'true') {
      navigate(`/verify-existing-email?email=${encodeURIComponent($query.get('email') ?? '')}`, { replace: true });
      return;
    }
    const token = await refreshAccessToken();
    if (token && (await validateSession())) {
      // Ziel von vor der Anmeldung (Welcome.svelte, z. B. /project/new?adresse=…), sonst Projekte (02.12.2026)
      let ziel: string | null = null;
      try {
        ziel = sessionStorage.getItem(SSO_ZIEL);
        sessionStorage.removeItem(SSO_ZIEL);
      } catch {
        /* ignore */
      }
      navigate(safeRedirect(ziel), { replace: true });
    }
    else failed = t('We could not sign you in.');
  });
</script>

{#if failed}
  <AuthLayout title={t('Sign in failed')} subtitle={failed}>
    <Button variant="primary" stretch href="/login">{t('Back to sign in')}</Button>
  </AuthLayout>
{:else}
  <PageLoader label={t('Signing in')} />
{/if}

<style>
  .center {
    min-height: 100vh;
    display: flex;
    align-items: center;
    justify-content: center;
  }
</style>
