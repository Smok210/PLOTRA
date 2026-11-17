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
  {#if !compact}<span class="lang-label">{t('Language')}</span>{/if}
  <select aria-label={t('Language')} value={locale.current} onchange={(e) => choose((e.currentTarget as HTMLSelectElement).value)}>
    {#each LOCALES as l (l.code)}
      <option value={l.code}>{l.name}</option>
    {/each}
  </select>
</label>

<style>
  /* Designsystem D (17.11.): wie Select.svelte – Haarlinie grey-200, Radius 3 px, Hover grey-400, violetter Fokus */
  .lang {
    display: flex;
    flex-direction: column;
    gap: 6px;
    font-size: var(--ui-fs-2);
  }
  .lang.compact {
    flex-direction: row;
    align-items: center;
  }
  .lang-label {
    color: var(--ui-text-2);
    font-size: var(--ui-fs-1);
  }
  select {
    height: 36px;
    padding: 0 10px;
    border: 1px solid var(--grey-200);
    border-radius: var(--ui-r-sm);
    background: var(--white);
    color: var(--ui-text);
    font: inherit;
    cursor: pointer;
    transition: border-color var(--ui-fast) ease-out;
  }
  select:hover {
    border-color: var(--grey-400);
  }
  select:focus-visible {
    outline: 2px solid var(--focus-ring-color);
    outline-offset: 1px;
  }
  .compact select {
    height: 28px;
    font-size: var(--ui-fs-1);
    padding: 0 6px;
  }
</style>
