<script lang="ts">
  // UI language picker. Saves the choice on this device and, when signed in, in the account.
  import { LOCALES, locale, setLocale, isLocale, t } from './index.svelte';
  import { userApi } from '../api/endpoints';
  import { authStatus, userSettings } from '../stores/session';
  import Select from '../../components/ui/Select.svelte';

  let { compact = false }: { compact?: boolean } = $props();

  const options = LOCALES.map((l) => ({ value: l.code as string, label: l.name }));

  async function choose(v: string) {
    if (!isLocale(v)) return;
    await setLocale(v);
    if ($authStatus === 'authenticated') {
      try {
        const s = await userApi.updateSettings({ uiLanguage: v });
        userSettings.update((x) => ({ ...x, ...(s ?? {}), uiLanguage: v }));
      } catch {
        /* the device setting still applies */
      }
    }
  }
</script>

<!-- Gleicher Baustein wie alle Auswahlen der App (Select.svelte): kompakt als ruhige Auswahl ohne Rahmen -->
{#if compact}
  <Select value={locale.current as string} {options} ariaLabel={t('Language')} variant="quiet" size="small" onchange={(v) => choose(v)} />
{:else}
  <Select value={locale.current as string} {options} label={t('Language')} stretch onchange={(v) => choose(v)} />
{/if}
