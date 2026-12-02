<script lang="ts">
  import { t, tServer } from '../../lib/i18n/index.svelte';
  import { banners, online, storage } from '../../lib/stores/ui';
  import Icon from '../ui/Icon.svelte';

  function dismiss(id: string) {
    const removed = storage.get<string[]>('REMOVED_NOTIFICATION_IDS', [], 'session');
    storage.set('REMOVED_NOTIFICATION_IDS', [...removed, id], 'session');
    banners.update((b) => b.filter((x) => x.id !== id));
  }
</script>

<div class="message-banner-stack" aria-live="polite">
  {#if !$online}
    <div class="notificationBanner" role="status">{t('You are offline, changes will not be saved until reconnected.')}</div>
  {/if}
  {#each $banners as b (b.id)}
    <div class="notificationBanner {b.level.toLowerCase()}" role="status">
      <span class="txt">{tServer(b.text)}</span>
      <button class="close-button" aria-label={t('Dismiss notification')} onclick={() => dismiss(b.id)}><Icon name="x" size={14} /></button>
    </div>
  {/each}
</div>

<style>
  .message-banner-stack {
    position: relative;
    z-index: 9999;
  }
  /* Keine Vollfarb-Balken: Info auf Salbei, Verstoß gelborange hell, Fehler rot hell; Haarlinie unten */
  .notificationBanner {
    display: flex;
    align-items: center;
    justify-content: center;
    gap: 12px;
    min-height: 40px;
    background: var(--salbei);
    color: var(--tinte);
    border-bottom: 1px solid var(--linie);
    font-size: var(--p-schrift-13);
    line-height: var(--p-zeile-klein);
    padding: 8px 32px;
    position: relative;
  }
  .warning {
    background: var(--ui-warn-soft);
    color: var(--ui-warn-text);
    border-bottom-color: var(--sunrise-50);
  }
  .error {
    background: var(--ui-danger-soft);
    color: var(--ui-danger);
    border-bottom-color: var(--sunrise-50);
  }
  .close-button {
    position: absolute;
    right: 10px;
    display: grid;
    place-items: center;
    width: var(--h-mini);
    height: var(--h-mini);
    border-radius: var(--r-knopf-s);
    color: inherit;
    transition: background-color var(--p-dauer-bedien) var(--p-kurve-aus);
  }
  @media (hover: hover) and (pointer: fine) {
  .close-button:hover {
    background: color-mix(in srgb, var(--steel) 7%, transparent);
  }
}
</style>
