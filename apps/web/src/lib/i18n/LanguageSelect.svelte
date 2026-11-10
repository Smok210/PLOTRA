<script lang="ts">
  // UI language picker. Saves the choice on this device and, when signed in, in the account.
  import { LOCALES, locale, setLocale, isLocale, t } from './index.svelte';
  import { userApi } from '../api/endpoints';
  import { authStatus, userSettings } from '../stores/session';

  let { compact = false }: { compact?: boolean } = $props();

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

<label class="lang" class:compact>
  {#if !compact}<span class="label">{t('Language')}</span>{/if}
  <select aria-label={t('Language')} value={locale.current} onchange={(e) => choose((e.currentTarget as HTMLSelectElement).value)}>
    {#each LOCALES as l (l.code)}
      <option value={l.code}>{l.name}</option>
    {/each}
  </select>
</label>

<style>
  .lang {
    display: flex;
    flex-direction: column;
    gap: 6px;
    font-size: 13px;
  }
  .lang.compact {
    flex-direction: row;
    align-items: center;
  }
  .label {
    color: var(--color-text-secondary, #6b6b6b);
    font-size: 12px;
  }
  select {
    height: 36px;
    padding: 0 10px;
    border: 1px solid var(--color-border, #e2e2e2);
    border-radius: 8px;
    background: var(--color-bg, #fff);
    color: inherit;
    font: inherit;
    cursor: pointer;
  }
  .compact select {
    height: 28px;
    font-size: 12px;
    padding: 0 6px;
  }
</style>
