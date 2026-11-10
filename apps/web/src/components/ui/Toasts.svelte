<script lang="ts">
  import { toasts, dismissToast } from '../../lib/stores/ui';
  import Icon from './Icon.svelte';
  const icons = { success: 'check', warning: 'alert', danger: 'alert', info: 'info' } as const;
</script>

<div class="stack" aria-live="polite" aria-atomic="false">
  {#each $toasts as t (t.id)}
    <button
      class="toast {t.kind}"
      role={t.kind === 'danger' ? 'alert' : 'status'}
      onclick={() => {
        t.onClick?.();
        dismissToast(t.id);
      }}
    >
      <Icon name={icons[t.kind]} size={18} />
      <span class="body">
        <span class="title">{t.title}</span>
        {#if t.text}<span class="text">{t.text}</span>{/if}
      </span>
    </button>
  {/each}
</div>

<style>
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
    gap: 0.75rem;
    align-items: flex-start;
    text-align: left;
    max-width: 22rem;
    padding: 1rem 1.5rem 1rem 1rem;
    border-radius: 0.35rem;
    box-shadow: var(--shadow-md);
    animation: in 0.25s var(--ease-standard);
  }
  /* kontrastreich (dunklere Flächen) */
  .success {
    background: var(--green-600);
    color: var(--green-50);
  }
  .warning {
    background: var(--yellow-200);
    color: var(--yellow-700);
  }
  .danger {
    background: var(--pink-600);
    color: var(--pink-50);
  }
  .info {
    background: var(--teal-500);
    color: var(--teal-50);
  }
  .body {
    display: flex;
    flex-direction: column;
    gap: 0.15rem;
  }
  .title {
    font-weight: 600;
    font-size: var(--fs-h6);
  }
  .text {
    font-size: var(--fs-sm);
  }
  @keyframes in {
    from {
      transform: translateY(10px);
      opacity: 0;
    }
  }
</style>
