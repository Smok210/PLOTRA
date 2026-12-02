<script lang="ts">
  // Menüfläche auf Bits UI DropdownMenu (02.12.2026). Gebrauch:
  //   <DropdownMenu.Root><DropdownMenu.Trigger …/><Menue><MenuePunkt onSelect={…}>…</MenuePunkt></Menue></DropdownMenu.Root>
  // Tastatur (Pfeile, Pos1/Ende, Tippen, Escape), Fokus zurück zum Auslöser, Klick außerhalb und Kollision übernimmt
  // Bits UI; Aussehen und Öffnen aus styles/schwebe.css (.p-schwebe, .p-punkt).
  import { DropdownMenu } from 'bits-ui';
  import type { Snippet } from 'svelte';

  interface Props {
    children: Snippet;
    align?: 'start' | 'center' | 'end';
    side?: 'top' | 'right' | 'bottom' | 'left';
    sideOffset?: number;
    /** feste Breite, z. B. "16rem" */
    breite?: string;
    /** Name des Menüs für Bildschirmleser */
    ariaLabel?: string;
    class?: string;
  }
  let { children, align = 'end', side = 'bottom', sideOffset = 6, breite, ariaLabel, class: kl = '' }: Props = $props();
</script>

<DropdownMenu.Portal>
  <DropdownMenu.Content class="p-schwebe {kl}" {align} {side} {sideOffset} collisionPadding={12} aria-label={ariaLabel} style={breite ? `width: ${breite}` : undefined}>
    {@render children()}
  </DropdownMenu.Content>
</DropdownMenu.Portal>
