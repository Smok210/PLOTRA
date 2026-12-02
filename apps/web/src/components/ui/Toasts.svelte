<script lang="ts">
  import { toasts, dismissToast } from '../../lib/stores/ui';
  import Icon from './Icon.svelte';
  import { fade } from 'svelte/transition';
  import { cubicOut } from 'svelte/easing';
  import { prefersReducedMotion } from 'svelte/motion';
  const icons = { success: 'check', warning: 'alert', danger: 'alert', info: 'info' } as const;
</script>

<div class="stack" aria-live="polite" aria-atomic="false">
  {#each $toasts as t (t.id)}
    <button
      class="toast {t.kind}"
      out:fade={{ duration: prefersReducedMotion.current ? 0 : 120, easing: cubicOut }}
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
  /* Weiße Fläche mit Haarlinie und Schwebeschatten, nur das Symbol trägt den Ton – keine Vollflächen */
  .stack {
    position: fixed;
    right: 16px;
    bottom: 16px;
    z-index: var(--z-index-notification);
    display: flex;
    flex-direction: column;
    gap: 8px;
    align-items: flex-end;
    max-width: calc(100vw - 32px);
  }
  .toast {
    display: flex;
    gap: 10px;
    align-items: flex-start;
    text-align: left;
    max-width: 22rem;
    padding: 12px 12px 12px 12px;
    border-radius: var(--r-panel);
    border: 1px solid var(--linie);
    background: var(--white);
    color: var(--tinte);
    box-shadow: var(--schatten-schwebe);
  }
  /* Toasts kommen schnell hintereinander: Übergang statt Keyframes, damit ein neuer Toast eine laufende Bewegung übernimmt */
  @media (prefers-reduced-motion: no-preference) {
    .toast {
      transition:
        opacity var(--p-dauer-wechsel) var(--p-kurve-aus),
        transform var(--p-dauer-wechsel) var(--p-kurve-aus);
      @starting-style {
        opacity: 0;
        transform: translateY(6px);
      }
    }
  }
  .icon {
    display: flex;
    flex: none;
    padding-top: 1px;
  }
  .success .icon {
    color: var(--g-600);
  }
  .warning .icon {
    color: var(--ui-warn);
  }
  .danger .icon {
    color: var(--ui-danger);
  }
  .info .icon {
    color: var(--v-500);
  }
  .body {
    display: flex;
    flex-direction: column;
    gap: 2px;
    font-size: var(--p-schrift-13);
    line-height: var(--p-zeile-klein);
  }
  .title {
    font-weight: var(--p-gewicht-betont);
  }
  .text {
    color: var(--tinte-2);
  }
</style>
