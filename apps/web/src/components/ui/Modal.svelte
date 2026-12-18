<script lang="ts">
  import { t } from '../../lib/i18n/index.svelte';
  // Dialog auf Bits UI (02.12.2026): Portal an <body>, Fokusfalle, Fokus-Rückgabe, Escape, Klick auf den Hintergrund,
  // Scroll-Sperre und ARIA übernimmt Bits UI. Schnittstelle unverändert. Öffnen 240 ms, Schließen 150 ms.
  import type { Snippet } from 'svelte';
  import { Dialog } from 'bits-ui';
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
    /** per Taste geöffnet/geschlossen: ohne Ein- und Ausblendung (02.12.2026) */
    instant?: boolean;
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
    labelledBy,
    children,
    footer,
    header,
    instant = false
  }: Props = $props();

  function close() {
    if (!closable) return;
    open = false;
    onclose?.();
  }
  const verhalten = $derived(closable ? 'close' : 'ignore');
</script>

<Dialog.Root
  {open}
  onOpenChange={(o) => {
    if (!o) close();
  }}
>
  <Dialog.Portal>
    <Dialog.Overlay class="modal-hintergrund {variant} {instant ? 'instant' : ''}" />
    <Dialog.Content
      class="modal-flaeche {variant} {padded ? 'padded' : ''} {instant ? 'instant' : ''}"
      style="--w: {width}"
      aria-labelledby={labelledBy}
      escapeKeydownBehavior={verhalten}
      interactOutsideBehavior={verhalten}
      onOpenAutoFocus={(e) => {
        // wie vorher: erstes Eingabefeld, sonst die Fläche selbst – nicht der Schließen-Knopf (sein Tooltip spränge auf)
        e.preventDefault();
        const flaeche = e.currentTarget as HTMLElement | null;
        const ziel = flaeche?.querySelector<HTMLElement>('[autofocus], input:not([type=checkbox]):not([type=radio]):not([type=hidden]), select, textarea') ?? flaeche;
        ziel?.focus();
      }}
      tabindex={-1}
    >
      {#if header}
        {@render header()}
      {:else if title}
        <div class="modal-kopf">
          <div>
            <Dialog.Title level={5} class="modal-titel">{title}</Dialog.Title>
            {#if description}<Dialog.Description class="modal-text">{description}</Dialog.Description>{/if}
          </div>
          {#if closable}<IconButton icon="x" size="small" label={t('Close')} onclick={close} />{/if}
        </div>
      {:else if closable}
        <div class="modal-schliessen"><IconButton icon="x" size="small" label={t('Close')} onclick={close} /></div>
      {/if}
      {@render children?.()}
      {#if footer}<div class="modal-fuss">{@render footer()}</div>{/if}
    </Dialog.Content>
  </Dialog.Portal>
</Dialog.Root>

<style>
  :global(.modal-hintergrund) {
    position: fixed;
    inset: 0;
    z-index: var(--z-modal);
    background: color-mix(in srgb, var(--shadow-ink) 65%, transparent);
  }
  :global(.modal-hintergrund.lightbox) {
    background: color-mix(in srgb, var(--shadow-ink) 90%, transparent);
  }
  /* mittig ohne Transform (inset 0 + margin auto), damit die Öffnen-Animation transform frei hat */
  :global(.modal-flaeche) {
    position: fixed;
    inset: 0;
    z-index: var(--z-modal);
    margin: auto;
    height: fit-content;
    width: min(var(--w), calc(100% - 32px));
    max-height: 92vh;
    overflow: auto;
    background: var(--white);
    border: 1px solid var(--linie);
    border-radius: var(--r-fenster);
    box-shadow: 0 32px 72px -48px color-mix(in srgb, var(--shadow-ink) 34%, transparent);
    outline: none;
    overscroll-behavior: contain;
    scrollbar-width: thin;
    scrollbar-color: var(--linie-knopf) transparent;
  }
  :global(.modal-flaeche.padded) {
    padding: 24px;
  }
  :global(.modal-flaeche.fullscreen) {
    width: min(var(--w), 96vw);
  }
  :global(.modal-flaeche.lightbox) {
    background: transparent;
    border: 0;
    box-shadow: none;
  }
  .modal-kopf {
    display: flex;
    align-items: flex-start;
    justify-content: space-between;
    gap: 16px;
    margin-bottom: 16px;
    /* Kopf mit dem X bleibt beim Rollen stehen (Nutzer 12.12.2026) */
    position: sticky;
    top: 0;
    z-index: 2;
    background: var(--white);
  }
  :global(.modal-flaeche.padded) > .modal-kopf {
    margin: -24px -24px 4px;
    padding: 24px 24px 12px;
    /* klebt am Rand der Fläche, nicht an ihrem Innenabstand – sonst rutscht der Kopf 24 px in den Inhalt und verdeckt dessen
       erste Zeile */
    top: -24px;
  }
  :global(.modal-flaeche.lightbox) > .modal-kopf {
    background: transparent;
  }
  :global(.modal-titel) {
    font-size: var(--p-schrift-20);
    font-weight: var(--p-gewicht-betont);
    line-height: var(--p-zeile-eng);
    letter-spacing: -0.02em;
    color: var(--tinte);
    text-wrap: balance;
  }
  .modal-kopf > :global(button) {
    margin: -4px -4px 0 0;
  }
  :global(.modal-text) {
    font-size: var(--p-schrift-13);
    line-height: var(--p-zeile-text);
    max-width: 34em;
    color: var(--tinte-2);
    margin-top: 8px;
    text-wrap: pretty;
  }
  /* ohne Titel: das X klebt oben rechts, nimmt keine Höhe ein und rollt nicht mit weg */
  .modal-schliessen {
    position: sticky;
    top: 12px;
    z-index: 2;
    height: 0;
    display: flex;
    justify-content: flex-end;
    padding-right: 12px;
  }
  :global(.modal-flaeche.padded) > .modal-schliessen {
    margin: -12px -12px 12px 0;
    padding-right: 0;
  }
  .modal-fuss {
    display: flex;
    justify-content: flex-end;
    gap: 8px;
    margin-top: 24px;
    padding-top: 16px;
    border-top: 1px solid var(--linie-2);
    flex-wrap: wrap;
  }
  @media (prefers-reduced-motion: no-preference) {
    :global(.modal-hintergrund[data-state='open']) {
      animation: modal-ein var(--p-dauer-bedien) var(--p-kurve-aus);
    }
    :global(.modal-hintergrund[data-state='closed']) {
      animation: modal-aus 150ms var(--p-kurve-aus) forwards;
    }
    :global(.modal-flaeche[data-state='open']) {
      animation: modal-auf var(--p-dauer-wechsel) var(--p-kurve-aus);
    }
    :global(.modal-flaeche[data-state='closed']) {
      animation: modal-zu 150ms var(--p-kurve-aus) forwards;
    }
  }
  :global(.modal-hintergrund.instant),
  :global(.modal-flaeche.instant) {
    animation: none !important;
  }
  @keyframes -global-modal-ein {
    from {
      opacity: 0;
    }
  }
  @keyframes -global-modal-aus {
    to {
      opacity: 0;
    }
  }
  @keyframes -global-modal-auf {
    from {
      opacity: 0;
      transform: translateY(6px) scale(0.985);
    }
  }
  @keyframes -global-modal-zu {
    to {
      opacity: 0;
      transform: scale(0.985);
    }
  }
</style>
