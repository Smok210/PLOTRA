<script lang="ts">
  // 460 AgreementMissing → Consent-Seite; 465 OnboardingRequired → Hinweis.
  import AuthLayout from './AuthLayout.svelte';
  import Button from '../../components/ui/Button.svelte';
  import { authApi } from '../../lib/api/endpoints';
  import { authStatus, validateSession, logout } from '../../lib/stores/session';
  import { isSanitizedName } from '../../lib/util/math';
  import TextInput from '../../components/ui/TextInput.svelte';
  import { userApi } from '../../lib/api/endpoints';
  import { t, tServer } from '../../lib/i18n/index.svelte';

  let loading = $state(false);
  let firstName = $state('');
  let lastName = $state('');
  let country = $state('');
  let err = $state<string | null>(null);

  async function finishOnboarding(e: Event) {
    e.preventDefault();
    err = null;
    if (!isSanitizedName(firstName) || !isSanitizedName(lastName)) return void (err = t('Names can be 1 to 100 characters without special characters.'));
    loading = true;
    try {
      await userApi.updateProfile({ firstName, lastName, country: country || undefined });
      await userApi.updateSettings({ onboarding: { firstBuildingGuideCompleted: false } }).catch(() => undefined);
      await validateSession();
      if ($authStatus === 'onboarding') err = t('Onboarding could not be completed. Please try again later.');
    } catch (e2) {
      err = tServer((e2 as Error).message);
    } finally {
      loading = false;
    }
  }
  async function agree() {
    loading = true;
    try {
      await authApi.agreeTerms();
      await validateSession();
    } finally {
      loading = false;
    }
  }
</script>

{#if $authStatus === 'agreement'}
  <AuthLayout title={t('Updated terms')} subtitle={t('Please review and accept our updated Terms & Conditions and Privacy Policy to continue.')}>
    <p class="links"><a href="/terms-and-conditions" target="_blank">{t('Terms & Conditions')}</a> · <a href="/privacy-policy" target="_blank">{t('Privacy Policy')}</a></p>
    <Button variant="primary" stretch {loading} onclick={agree}>{t('Agree')}</Button>
    <Button variant="ghost" stretch onclick={logout}>{t('Log out')}</Button>
  </AuthLayout>
{:else}
  <AuthLayout title={t('Finish setting up your account')} subtitle={t('A few more details are needed before you can continue.')}>
    <form class="f" onsubmit={finishOnboarding} novalidate>
      <TextInput bind:value={firstName} label={t('First name')} autocomplete="given-name" />
      <TextInput bind:value={lastName} label={t('Last name')} autocomplete="family-name" />
      <TextInput bind:value={country} label={t('Country')} autocomplete="country-name" />
      {#if err}<div class="field-error" role="alert">{err}</div>{/if}
      <Button type="submit" variant="primary" stretch {loading}>{t('Continue')}</Button>
      <Button variant="ghost" stretch onclick={logout}>{t('Log out')}</Button>
    </form>
  </AuthLayout>
{/if}

<style>
  .f {
    display: flex;
    flex-direction: column;
    gap: 0.75rem;
  }
  .links {
    font-size: var(--p-schrift-13);
    color: var(--tinte-2);
  }
</style>
