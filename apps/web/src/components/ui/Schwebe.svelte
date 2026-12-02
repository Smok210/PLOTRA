<script lang="ts">
  // Popover-Fläche auf Bits UI (02.12.2026) für Inhalte am Auslöser (Ansicht, Prüfungen, Außenanlagen, Varianten …).
  // Gebrauch: <Popover.Root bind:open><Popover.Trigger …/><Schwebe titel="…">…</Schwebe></Popover.Root>
  // Escape, Klick außerhalb, Fokus und Kollision übernimmt Bits UI; Aussehen aus styles/schwebe.css.
  import { Popover } from 'bits-ui';
  import type { Snippet } from 'svelte';

  interface Props {
    children: Snippet;
    align?: 'start' | 'center' | 'end';
    side?: 'top' | 'right' | 'bottom' | 'left';
    sideOffset?: number;
    breite?: string;
    /** ohne Panel-Polster (Inhalt bringt eigenes mit) */
    roh?: boolean;
    ariaLabel?: string;
    /** Abstand zu den Bildschirmrändern; z. B. { top: 64 }, damit lange Flächen unter der Kopfleiste beginnen */
    abstand?: number | Partial<Record<'top' | 'right' | 'bottom' | 'left', number>>;
    class?: string;
  }
  let { children, align = 'start', side = 'bottom', sideOffset = 8, breite, roh = false, ariaLabel, abstand = 12, class: kl = '' }: Props = $props();
</script>

<Popover.Portal>
  <Popover.Content
    class="p-schwebe {roh ? '' : 'p-schwebe--panel'} {kl}"
    {align}
    {side}
    {sideOffset}
    collisionPadding={typeof abstand === 'number' ? abstand : { top: 12, right: 12, bottom: 12, left: 12, ...abstand }}
    aria-label={ariaLabel}
    style={breite ? `width: ${breite}` : undefined}
  >
    {@render children()}
  </Popover.Content>
</Popover.Portal>
