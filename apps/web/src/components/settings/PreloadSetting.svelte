<script lang="ts">
  // Einstellung „Kartenebenen vorladen“ (Dok. 56 §3, Nutzer 18.11.2026: Variante B als Standard, abschaltbar).
  // users.settings.preloadLayers: 'all' – nach dem Anlegen bzw. Öffnen eines Projekts holt der Server alle Kartenebenen mit Daten
  // im Hintergrund, unsichtbar; Einschalten zeigt sie sofort. 'onDemand' – eine Karte wird erst beim Einschalten geholt.
  import { t } from '../../lib/i18n/index.svelte';
  import Toggle from '../ui/Toggle.svelte';
  import { userSettings } from '../../lib/stores/session';
  import { userApi } from '../../lib/api/endpoints';
  import { notify } from '../../lib/stores/ui';

  const on = $derived(($userSettings.preloadLayers ?? 'all') === 'all');
  let saving = $state(false);

  async function set(next: boolean) {
    if (next === on || saving) return;
    saving = true;
    const before = $userSettings.preloadLayers;
    const value = next ? 'all' : 'onDemand';
    userSettings.update((s) => ({ ...s, preloadLayers: value }));
    try {
      await userApi.updateSettings({ preloadLayers: value });
      notify.success(next ? t('Map layers are preloaded in the background') : t('Map layers load when switched on'));
    } catch (e) {
      userSettings.update((s) => ({ ...s, preloadLayers: before }));
      notify.error((e as Error).message);
    } finally {
      saving = false;
    }
  }
</script>

<section class="preload" aria-labelledby="preload-h">
  <h3 id="preload-h">{t('Map layers')}</h3>
  <Toggle checked={on} label={t('Preload all map layers')} disabled={saving} onchange={(v) => set(v)} />
  <p class="desc">
    {t('After a project is created or opened, PLOTRA first loads the terrain, 3D view, surrounding buildings and trees. All other map layers with data at the site are then fetched in the background and stay hidden until you switch them on – they appear immediately. Switch this off to fetch a map only when you switch it on.')}
  </p>
</section>

<style>
  .preload {
    display: flex;
    flex-direction: column;
    gap: 0.75rem;
    max-width: 36rem;
    margin-top: 2rem;
    padding: 1rem;
    border: 1px solid var(--linie);
    border-radius: var(--radius-lg);
  }
  h3 {
    font-size: var(--fs-md);
    margin: 0;
  }
  .desc {
    font-size: var(--fs-xs);
    color: var(--tinte-2);
    margin: 0;
    line-height: var(--p-zeile-text);
  }
</style>
