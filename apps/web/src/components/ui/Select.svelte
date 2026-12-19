<script lang="ts" generics="T extends string | number | null">
  // Auswahl auf Bits UI (02.12.2026): Liste in der gemeinsamen Schwebe-Hülle (styles/schwebe.css) statt der
  // Systemliste, damit Menü, Auswahl und Popover gleich aussehen. Tastatur (Pfeile, Tippen, Pos1/Ende), ARIA und
  // Kollisionen übernimmt Bits UI. Schnittstelle unverändert.
  import { Select } from 'bits-ui';
  interface Option {
    value: T;
    label: string;
    disabled?: boolean;
    /** Gruppentitel statt wählbarer Option (z. B. „Meine Stile“) */
    gruppe?: boolean;
  }
  interface Props {
    value: T;
    options: Option[];
    label?: string;
    ariaLabel?: string;
    /** quiet: ohne Rahmen und Fläche, für Auswahlen in einer Werkzeugzeile */
    variant?: 'select' | 'quiet';
    /** small 32 in Panels, medium/large 40 auf Seiten */
    size?: 'small' | 'medium' | 'large';
    stretch?: boolean;
    disabled?: boolean;
    id?: string;
    placeholder?: string;
    onchange?: (v: T) => void;
  }
  let {
    value = $bindable(),
    options,
    label,
    ariaLabel,
    variant = 'select',
    size = 'medium',
    stretch = false,
    disabled = false,
    id = `sel-${Math.random().toString(36).slice(2, 8)}`,
    placeholder,
    onchange
  }: Props = $props();

  const selectedIndex = $derived(options.findIndex((o) => o.value === value));
  const items = $derived(options.map((o, i) => ({ value: String(i), label: o.label, disabled: o.disabled, gruppe: o.gruppe })).filter((o) => !o.gruppe));
  const zeilen = $derived(options.map((o, i) => ({ value: String(i), label: o.label, disabled: o.disabled, gruppe: o.gruppe })));

  function waehle(v: string) {
    const opt = options[Number(v)];
    if (!opt) return;
    value = opt.value;
    onchange?.(opt.value);
  }
</script>

<div class="dropdown" class:stretch>
  {#if label}<label class="label" for={id}>{label}</label>{/if}
  <Select.Root type="single" value={selectedIndex < 0 ? '' : String(selectedIndex)} onValueChange={waehle} {items} {disabled}>
    <Select.Trigger {id} class="trigger {variant} {size} {selectedIndex < 0 ? 'placeholder' : ''}" aria-label={label ? undefined : ariaLabel}>
      <span class="wert">{selectedIndex < 0 ? (placeholder ?? '') : options[selectedIndex].label}</span>
    </Select.Trigger>
    <Select.Portal>
      <Select.Content class="p-schwebe auswahl-liste" sideOffset={4} collisionPadding={12}>
        {#each zeilen as it (it.value)}
          {#if it.gruppe}
            <div class="p-gruppe-titel">{it.label}</div>
          {:else}
          <Select.Item value={it.value} label={it.label} disabled={it.disabled} class="p-punkt">
            {#snippet children({ selected })}
              <span class="p-punkt-text">{it.label}</span>
              {#if selected}
                <svg class="p-punkt-haken" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" aria-hidden="true"><path d="m5 12.5 4.5 4.5L19 7.5" /></svg>
              {/if}
            {/snippet}
          </Select.Item>
          {/if}
        {/each}
      </Select.Content>
    </Select.Portal>
  </Select.Root>
</div>

<style>
  .dropdown {
    display: inline-flex;
    flex-direction: column;
    min-width: 0;
  }
  .stretch {
    display: flex;
    width: 100%;
  }
  .dropdown :global(.trigger) {
    appearance: none;
    display: flex;
    align-items: center;
    text-align: left;
    box-sizing: border-box;
    height: var(--h-gross);
    padding: 0 32px 0 12px;
    font-size: var(--p-schrift-13);
    color: var(--tinte);
    background-color: var(--white);
    background-image: url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='12' height='12' viewBox='0 0 24 24' fill='none' stroke='%234e6460' stroke-width='1.5' stroke-linecap='square' stroke-linejoin='miter'%3E%3Cpath d='m6 9 6 6 6-6' vector-effect='non-scaling-stroke'/%3E%3C/svg%3E");
    background-repeat: no-repeat;
    background-position: right 12px center;
    border: 1px solid var(--feld-kante);
    border-radius: var(--r-knopf);
    cursor: pointer;
    width: 100%;
    transition:
      border-color var(--p-dauer-bedien) var(--p-kurve-aus),
      background-color var(--p-dauer-bedien) var(--p-kurve-aus),
      box-shadow var(--p-dauer-bedien) var(--p-kurve-aus),
      color var(--p-dauer-bedien) var(--p-kurve-aus);
  }
  @media (hover: hover) and (pointer: fine) {
  .dropdown :global(.trigger:hover) {
    border-color: var(--p-feld-rand-hover);
  }
}
  .dropdown :global(.trigger:focus) {
    outline: none;
    border-color: transparent;
    background: var(--white);
    background-color: var(--white);
  }
  .dropdown :global(.trigger:focus-visible) {
    outline: 2px solid var(--fokus);
    outline-offset: 2px;
  }
  .dropdown :global(.trigger.placeholder) {
    color: var(--ui-text-3);
  }
  .dropdown :global(.quiet) {
    height: var(--h-bedien);
    font-size: var(--p-schrift-12);
    font-weight: var(--p-gewicht-betont);
    color: var(--tinte-2);
    background-color: transparent;
    border-color: transparent;
    border-radius: var(--r-knopf-s);
    padding: 0 24px 0 8px;
    background-position: right 8px center;
  }
  @media (hover: hover) and (pointer: fine) {
  .dropdown :global(.quiet:hover) {
    color: var(--tinte);
    background-color: var(--hover);
    border-color: transparent;
  }
}
  .dropdown :global(.quiet:focus) {
    border-color: transparent;
    background-color: transparent;
  }
  .dropdown :global(.quiet:focus-visible) {
    box-shadow: none;
    outline: 2px solid var(--fokus);
    outline-offset: 2px;
  }
  .dropdown :global(.small) {
    height: var(--h-bedien);
    font-size: var(--p-schrift-12);
    border-radius: var(--r-knopf-s);
  }
  .dropdown :global(.large) {
    height: var(--h-gross);
  }
  .dropdown :global(.trigger:disabled) {
    background-color: var(--segment);
    color: var(--grey-400);
    border-color: transparent;
    cursor: not-allowed;
  }
  .wert {
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .dropdown :global(.trigger[data-state='open']) {
    border-color: transparent;
    background: var(--white);
  }
  /* Liste mindestens so breit wie das Feld */
  :global(.auswahl-liste) {
    min-width: var(--bits-select-anchor-width);
  }
</style>
