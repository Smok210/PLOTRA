<script lang="ts">
  import { toasts, dismissToast } from '../../lib/stores/ui';
  import Icon from './Icon.svelte';
  import { fade } from 'svelte/transition';
  const icons = { success: 'check', warning: 'alert', danger: 'alert', info: 'info' } as const;
</script>

<div class="stack" aria-live="polite" aria-atomic="false">
  {#each $toasts as t (t.id)}
    <button
      class="toast {t.kind}"
      out:fade={{ duration: 120 }}
      role={t.kind === 'danger' ? 'alert' : 'status'}
      onclick={() => {
        t.onClick?.();
        dismissToast(t.id);
      }}
    >
      <span class="icon"><Icon name={icons[t.kind]} size={16} /></span>
      <span class="body">
        <span class="title">{t.title}</span>
        {#if t.text}<span class="text">{t.text}</span>{/if}
      </span>
    </button>
  {/each}
</div>

<style>
  /* D (17.11.): weiße Fläche mit Haarlinie, nur das Symbol trägt den Ton – keine Vollflächen */
  .stack {
    position: fixed;
    right: 16px;
    bottom: 16px;
    z-index: var(--z-index-notification);
    display: flex;
    flex-direction: column;
    gap: 0.5rem;
    align-items: flex-end;
    max-width: calc(100vw - 32px);
  }
  .toast {
    display: flex;
    gap: 0.6rem;
    align-items: flex-start;
    text-align: left;
    max-width: 22rem;
    padding: 10px 14px 10px 12px;
    border-radius: var(--ui-r);
    background: var(--white);
    color: var(--ui-text);
    box-shadow: var(--shadow-md);
    animation: in 160ms ease-out;
  }
  .icon {
    display: flex;
    flex: none;
    padding-top: 1px;
  }
  .success .icon {
    color: var(--grey-700);
  }
  .warning .icon {
    color: var(--ui-warn);
  }
  .danger .icon {
    color: var(--ui-danger);
  }
  .info .icon {
    color: var(--blue-400);
  }
  .body {
    display: flex;
    flex-direction: column;
    gap: 2px;
    font-size: var(--ui-fs-2);
    line-height: 1.4;
  }
  .title {
    font-weight: 600;
  }
  .text {
    color: var(--ui-text-2);
  }
  @keyframes in {
    from {
      transform: translateY(4px);
      opacity: 0;
    }
  }
</style>
