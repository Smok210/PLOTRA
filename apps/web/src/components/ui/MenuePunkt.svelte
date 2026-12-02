<script lang="ts">
  // Menüpunkt (Bits UI DropdownMenu.Item), 32 hoch; optional als Häkchen- oder Auswahlpunkt (checked).
  import { DropdownMenu } from 'bits-ui';
  import type { Snippet } from 'svelte';

  interface Props {
    children: Snippet;
    onSelect?: () => void;
    disabled?: boolean;
    /** zeigt ein Häkchen rechts und die Wahl-Tönung (Modus, Filter) */
    checked?: boolean;
    /** Menü bleibt nach dem Wählen offen (Häkchen umschalten, mehrere nacheinander) */
    offenLassen?: boolean;
    class?: string;
  }
  let { children, onSelect, disabled = false, checked, offenLassen = false, class: kl = '' }: Props = $props();
</script>

{#if checked === undefined}
  <DropdownMenu.Item class="p-punkt {kl}" {disabled} {onSelect} closeOnSelect={!offenLassen}>
    {@render children()}
  </DropdownMenu.Item>
{:else}
  <!-- Häkchenpunkt (menuitemcheckbox): Bits setzt data-state="checked" → Wahl-Tönung -->
  <DropdownMenu.CheckboxItem class="p-punkt {kl}" {disabled} {checked} closeOnSelect={!offenLassen} onCheckedChange={() => onSelect?.()}>
    {@render children()}
    {#if checked}
      <svg class="p-punkt-haken" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" aria-hidden="true"><path d="m5 12.5 4.5 4.5L19 7.5" /></svg>
    {/if}
  </DropdownMenu.CheckboxItem>
{/if}
