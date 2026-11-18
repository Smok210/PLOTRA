<script lang="ts">
  import { t } from '../../lib/i18n/index.svelte';
  // Modal: Esc + Backdrop-Klick schließen, role=dialog, Fokusfalle + Fokus-Rückgabe.
  import type { Snippet } from 'svelte';
  import { onMount, tick } from 'svelte';
  import IconButton from './IconButton.svelte';

  interface Props {
    open: boolean;
    title?: string;
    description?: string;
    width?: string;
    onclose?: () => void;
    closable?: boolean;
    padded?: boolean;
    variant?: 'default' | 'lightbox' | 'fullscreen';
    labelledBy?: string;
    children?: Snippet;
    footer?: Snippet;
    header?: Snippet;
  }
  let {
    open = $bindable(),
    title,
    description,
    width = '32rem',
    onclose,
    closable = true,
    padded = true,
    variant = 'default',
    children,
    footer,
    header
  }: Props = $props();

  let dialog: HTMLDivElement | undefined = $state();
  let previouslyFocused: Element | null = null;
  const titleId = `modal-title-${Math.random().toString(36).slice(2, 8)}`;

  function close() {
    if (!closable) return;
    open = false;
    onclose?.();
  }

  function onKeydown(e: KeyboardEvent) {
    if (!open) return;
    if (e.key === 'Escape') {
      e.stopPropagation();
      close();
    } else if (e.key === 'Tab' && dialog) {
      const f = Array.from(
        dialog.querySelectorAll<HTMLElement>('button:not([disabled]), [href], input:not([disabled]), select, textarea, [tabindex]:not([tabindex="-1"])')
      ).filter((el) => el.offsetParent !== null);
      if (!f.length) return;
      const first = f[0];
      const last = f[f.length - 1];
      if (e.shiftKey && document.activeElement === first) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && document.activeElement === last) {
        e.preventDefault();
        first.focus();
      }
    }
  }

  $effect(() => {
    if (open) {
      previouslyFocused = document.activeElement;
      tick().then(() => {
        const target = dialog?.querySelector<HTMLElement>('[autofocus], input:not([type=checkbox]):not([type=radio]), select, textarea') ?? dialog;
        target?.focus();
      });
    } else if (previouslyFocused instanceof HTMLElement) {
      previouslyFocused.focus();
      previouslyFocused = null;
    }
  });

  onMount(() => () => {
    if (previouslyFocused instanceof HTMLElement) previouslyFocused.focus();
  });
</script>

<svelte:window onkeydown={onKeydown} />

{#if open}
  <div class="modal {variant}">
    <!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
    <div class="backdrop" onclick={close}></div>
    <div
      class="content"
      class:padded
      style:--w={width}
      role="dialog"
      aria-modal="true"
      aria-labelledby={title ? titleId : undefined}
      tabindex="-1"
      bind:this={dialog}
    >
      {#if header}
        {@render header()}
      {:else if title}
        <div class="head">
          <div>
            <h5 id={titleId}>{title}</h5>
            {#if description}<p class="desc">{description}</p>{/if}
          </div>
          {#if closable}<IconButton icon="x" label={t('Close')} onclick={close} />{/if}
        </div>
      {:else if closable}
        <div class="close-abs"><IconButton icon="x" label={t('Close')} onclick={close} /></div>
      {/if}
      {@render children?.()}
      {#if footer}<div class="footer">{@render footer()}</div>{/if}
    </div>
  </div>
{/if}

<style>
  .modal {
    position: fixed;
    inset: 0;
    z-index: var(--z-modal);
    display: flex;
    align-items: center;
    justify-content: center;
    padding: 4vh 16px;
    overscroll-behavior: contain;
  }
  .backdrop {
    position: absolute;
    inset: 0;
    background: #0000008c;
    cursor: pointer;
    animation: fade 160ms ease-out;
  }
  .lightbox .backdrop {
    background: #000000d9;
  }
  .content {
    position: relative;
    background: var(--white);
    border-radius: var(--radius-md);
    width: min(var(--w), 100%);
    max-height: 92vh;
    overflow: auto;
    box-shadow: var(--shadow-md);
    animation: pop 160ms cubic-bezier(0.16, 1, 0.3, 1);
    outline: none;
  }
  .content.padded {
    padding: 1.5rem;
  }
  .fullscreen .content {
    width: min(var(--w), 96vw);
  }
  .lightbox .content {
    background: transparent;
    box-shadow: none;
  }
  .head {
    display: flex;
    align-items: flex-start;
    justify-content: space-between;
    gap: 1rem;
    margin-bottom: 1rem;
  }
  .desc {
    color: var(--grey-500);
    margin-top: 0.25rem;
  }
  .close-abs {
    position: absolute;
    right: 0.75rem;
    top: 0.75rem;
    z-index: 2;
  }
  .footer {
    display: flex;
    justify-content: flex-end;
    gap: 0.5rem;
    margin-top: 1.25rem;
    flex-wrap: wrap;
  }
  @keyframes fade {
    from {
      opacity: 0;
    }
  }
  @keyframes pop {
    from {
      opacity: 0;
      transform: translateY(4px);
    }
  }
  @media (prefers-reduced-motion: reduce) {
    .backdrop,
    .content {
      animation: none;
    }
  }
</style>
