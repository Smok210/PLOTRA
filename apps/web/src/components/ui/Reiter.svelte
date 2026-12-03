<script lang="ts" generics="T extends string">
  // Reiterleiste auf Bits UI Tabs (02.12.2026): die eine Reiterform der App. 40 hoch, Graphit-Text,
  // gewählt mit 2-px-Petrol-Linie unten (komponente.reiter). Pfeiltasten wechseln, Pos1/Ende springen.
  // Der Inhalt bleibt beim Aufrufer; Reiter steuert nur value.
  import { Tabs } from 'bits-ui';
  import type { Snippet } from 'svelte';

  interface Props {
    value: T;
    items: { value: T; label: string; disabled?: boolean }[];
    ariaLabel?: string;
    /** Reiter teilen sich die Breite */
    stretch?: boolean;
    onchange?: (v: T) => void;
    /** Zusatz hinter der Beschriftung je Reiter (Statuspunkt, Haken) */
    zusatz?: Snippet<[T]>;
  }
  let { value = $bindable(), items, ariaLabel, stretch = false, onchange, zusatz }: Props = $props();
</script>

<Tabs.Root
  {value}
  onValueChange={(v) => {
    value = v as T;
    onchange?.(v as T);
  }}
  activationMode="automatic"
  class="reiter-wurzel"
>
  <Tabs.List class="reiter {stretch ? 'reiter--breit' : ''}" aria-label={ariaLabel}>
    {#each items as it (it.value)}
      <Tabs.Trigger value={it.value} disabled={it.disabled} class="reiter-punkt">{it.label}{#if zusatz}{@render zusatz(it.value)}{/if}</Tabs.Trigger>
    {/each}
  </Tabs.List>
</Tabs.Root>

<style>
  :global(.reiter) {
    display: flex;
    gap: 16px;
    height: var(--h-gross);
    border-bottom: 1px solid var(--p-farbe-linie);
  }
  :global(.reiter--breit .reiter-punkt) {
    flex: 1;
  }
  :global(.reiter-punkt) {
    position: relative;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    gap: 6px;
    padding: 0 2px;
    font: var(--p-gewicht-normal) var(--p-schrift-13) / 1 var(--font-family-sans);
    color: var(--p-farbe-text-2);
    white-space: nowrap;
    transition: color var(--p-dauer-bedien) var(--p-kurve-aus);
  }
  :global(.reiter-punkt[data-state='active']) {
    color: var(--p-farbe-text);
    font-weight: var(--p-gewicht-betont);
  }
  :global(.reiter-punkt[data-state='active']::after) {
    content: '';
    position: absolute;
    left: 0;
    right: 0;
    bottom: -1px;
    height: 2px;
    background: var(--p-reiter-an);
  }
  @media (hover: hover) and (pointer: fine) {
    :global(.reiter-punkt:hover) {
      color: var(--p-farbe-text);
    }
  }
  :global(.reiter-punkt:focus-visible) {
    outline: 2px solid var(--p-farbe-zustand);
    outline-offset: -2px;
    border-radius: var(--p-radius-bedien);
  }
  :global(.reiter-punkt[data-disabled]) {
    opacity: 0.4;
  }
</style>
