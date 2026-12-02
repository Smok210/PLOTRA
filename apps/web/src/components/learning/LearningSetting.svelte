<script lang="ts">
  // Einstellung „Aus meinen Korrekturen lernen“ (Dok. 52 §3, Entscheidung 16.11.2026: standardmäßig an, abschaltbar).
  // users.settings.learning: 'on' Büro und global, 'office' nur fürs eigene Büro, 'off' weder Protokoll noch gelernte Werte.
  import { t } from '../../lib/i18n/index.svelte';
  import Toggle from '../ui/Toggle.svelte';
  import Checkbox from '../ui/Checkbox.svelte';
  import { userSettings } from '../../lib/stores/session';
  import { userApi } from '../../lib/api/endpoints';
  import { notify } from '../../lib/stores/ui';
  import type { LearningMode } from '../../lib/api/learning';

  const mode = $derived<LearningMode>($userSettings.learning ?? 'on');
  let saving = $state(false);

  async function set(next: LearningMode) {
    if (next === mode || saving) return;
    saving = true;
    const before = $userSettings.learning;
    userSettings.update((s) => ({ ...s, learning: next }));
    try {
      await userApi.updateSettings({ learning: next });
      notify.success(next === 'off' ? t('Learning from your corrections is off') : t('Learning from your corrections is on'));
    } catch (e) {
      userSettings.update((s) => ({ ...s, learning: before }));
      notify.error((e as Error).message);
    } finally {
      saving = false;
    }
  }
</script>

<section class="learning" aria-labelledby="learning-h">
  <h3 id="learning-h">{t('Learning from corrections')}</h3>
  <Toggle checked={mode !== 'off'} label={t('Learn from my corrections')} disabled={saving} onchange={(on) => set(on ? 'on' : 'off')} />
  <p class="desc">
    {t('When you correct a floor plan (move walls, change room types, doors or furniture), PLOTRA records what was changed and adjusts the defaults for new calculations – for your office and, anonymised, for all users. Recorded are the kind of change and features such as unit type, field size and building depth; no addresses, coordinates, project names or plan geometry leave your office. Existing and edited plans never change.')}
  </p>
  {#if mode !== 'off'}
    <Checkbox
      checked={mode === 'office'}
      disabled={saving}
      label={t('Only for my office')}
      description={t('Your corrections adjust the defaults of your office only and do not contribute to the shared defaults.')}
      onchange={(v) => set(v ? 'office' : 'on')}
    />
  {/if}
</section>

<style>
  .learning {
    display: flex;
    flex-direction: column;
    gap: 0.75rem;
    max-width: 36rem;
    margin-top: 2rem;
    padding: 1rem;
    border: 1px solid var(--grey-200);
    border-radius: var(--radius-lg);
  }
  h3 {
    font-size: var(--fs-md);
    margin: 0;
  }
  .desc {
    font-size: var(--fs-xs);
    color: var(--grey-500);
    margin: 0;
    line-height: var(--p-zeile-text);
  }
</style>
