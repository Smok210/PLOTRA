<script lang="ts">
  import { t } from '../../lib/i18n/index.svelte';
  // Modal: Esc + Backdrop-Klick schließen, role=dialog, Fokusfalle + Fokus-Rückgabe.
  import type { Snippet } from 'svelte';
  import { onMount, tick } from 'svelte';
  import IconButton from './IconButton.svelte';
  /**
   * Dialog an <body> hängen: steht der Auslöser in einem Element mit Transform oder Filter (z. B. das Seitenpanel mit seiner
   * Einblend-Animation), wäre `position: fixed` sonst auf dieses Element begrenzt – das gerenderte Bild erschien nur in der
   * Leiste am Rand statt im Vollbild (Nutzer 29.11.2026).
   */
  function portal(node: HTMLElement) {
    document.body.appendChild(node);
    return { destroy: () => node.remove() };
  }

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
  <div class="modal {variant}" use:portal>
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
          {#if closable}<IconButton icon="x" size="small" label={t('Close')} onclick={close} />{/if}
        </div>
      {:else if closable}
        <div class="close-abs"><IconButton icon="x" size="small" label={t('Close')} onclick={close} /></div>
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
    background: color-mix(in srgb, var(--shadow-ink) 65%, transparent);
    cursor: pointer;
  }
  .lightbox .backdrop {
    background: color-mix(in srgb, var(--shadow-ink) 90%, transparent);
  }
  /* Dialog: Haarlinie, Radius 0, ruhiger Feldschatten (Marke „Farbfeld“ 01.12.: leichter, nicht schwer) */
  .content {
    position: relative;
    background: var(--white);
    border: 1px solid var(--linie);
    border-radius: var(--r-fenster);
    width: min(var(--w), 100%);
    max-height: 92vh;
    overflow: auto;
    box-shadow: 0 32px 72px -48px color-mix(in srgb, var(--shadow-ink) 34%, transparent);
    outline: none;
    scrollbar-width: thin;
    scrollbar-color: var(--linie-knopf) transparent;
  }
  .content.padded {
    padding: 24px;
  }
  .fullscreen .content {
    width: min(var(--w), 96vw);
  }
  .lightbox .content {
    background: transparent;
    border: 0;
    box-shadow: none;
  }
  .head {
    display: flex;
    align-items: flex-start;
    justify-content: space-between;
    gap: 16px;
    margin-bottom: 16px;
  }
  .head h5 {
    font-size: var(--p-schrift-20);
    font-weight: var(--p-gewicht-betont);
    line-height: var(--p-zeile-eng);
    letter-spacing: -0.02em;
    color: var(--tinte);
    text-wrap: balance;
  }
  .head > :global(button) {
    margin: -6px -10px 0 0;
  }
  .desc {
    font-size: var(--p-schrift-13);
    line-height: var(--p-zeile-text);
    max-width: 34em;
    color: var(--tinte-2);
    margin-top: 6px;
    text-wrap: pretty;
  }
  .close-abs {
    position: absolute;
    right: 12px;
    top: 12px;
    z-index: 2;
  }
  .footer {
    display: flex;
    justify-content: flex-end;
    gap: 8px;
    margin-top: 24px;
    padding-top: 16px;
    border-top: 1px solid var(--linie-2);
    flex-wrap: wrap;
  }
  @media (prefers-reduced-motion: no-preference) {
    .backdrop {
      animation: fade var(--p-dauer-bedien) var(--p-kurve-aus);
    }
    .content {
      animation: pop var(--p-dauer-wechsel) var(--p-kurve-aus);
    }
  }
  @keyframes fade {
    from {
      opacity: 0;
    }
  }
  @keyframes pop {
    from {
      opacity: 0;
      transform: translateY(6px) scale(0.985);
    }
  }
</style>
