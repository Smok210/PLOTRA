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
  .notificationBanner {
    display: flex;
    align-items: center;
    justify-content: center;
    gap: 0.75rem;
    background: var(--grey-600);
    color: var(--white);
    font-size: var(--fs-xs);
    padding: 0.4rem 2.5rem;
    position: relative;
  }
  .error {
    background: var(--pink-600);
  }
  .warning {
    background: var(--yellow-600);
  }
  .close-button {
    position: absolute;
    right: 0.75rem;
    color: inherit;
    display: flex;
  }
</style>
