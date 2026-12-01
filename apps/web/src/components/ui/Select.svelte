<script lang="ts" generics="T extends string | number | null">
  // Natives <select> im App-Styling (Chevron als Hintergrund-SVG).
  interface Option {
    value: T;
    label: string;
    disabled?: boolean;
  }
  interface Props {
    value: T;
    options: Option[];
    label?: string;
    ariaLabel?: string;
    /** quiet: ohne Rahmen und Fläche, für Auswahlen in einer Werkzeugzeile */
    variant?: 'select' | 'quiet';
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

  function handle(e: Event) {
    const idx = (e.currentTarget as HTMLSelectElement).selectedIndex - (placeholder ? 1 : 0);
    const opt = options[idx];
    if (!opt) return;
    value = opt.value;
    onchange?.(opt.value);
  }
  const selectedIndex = $derived(options.findIndex((o) => o.value === value));
</script>

<div class="dropdown" class:stretch>
  {#if label}<label class="label" for={id}>{label}</label>{/if}
  <select
    {id}
    class="trigger {variant} {size}"
    class:placeholder={selectedIndex < 0}
    aria-label={label ? undefined : ariaLabel}
    {disabled}
    onchange={handle}
  >
    {#if placeholder}<option value="" disabled selected={selectedIndex < 0}>{placeholder}</option>{/if}
    {#each options as o, i (i)}
      <option value={i} selected={i === selectedIndex} disabled={o.disabled}>{o.label}</option>
    {/each}
  </select>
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
  .trigger {
    appearance: none;
    box-sizing: border-box;
    height: 40px;
    padding: 0 32px 0 12px;
    font-size: var(--p-schrift-13);
    color: var(--tinte);
    background-color: var(--white);
    background-image: url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='12' height='12' viewBox='0 0 24 24' fill='none' stroke='%234e6460' stroke-width='1.5' stroke-linecap='square' stroke-linejoin='miter'%3E%3Cpath d='m6 9 6 6 6-6' vector-effect='non-scaling-stroke'/%3E%3C/svg%3E");
    background-repeat: no-repeat;
    background-position: right 12px center;
    border: 1px solid var(--linie);
    border-radius: var(--r-knopf);
    cursor: pointer;
    width: 100%;
    text-overflow: ellipsis;
    transition:
      border-color var(--p-dauer-bedien) var(--p-kurve-aus),
      background-color var(--p-dauer-bedien) var(--p-kurve-aus),
      box-shadow var(--p-dauer-bedien) var(--p-kurve-aus),
      color var(--p-dauer-bedien) var(--p-kurve-aus);
  }
  @media (hover: hover) and (pointer: fine) {
  .trigger:hover {
    border-color: var(--linie-knopf);
  }
}
  .trigger:focus {
    outline: none;
    border-color: var(--zustand);
    background-color: var(--white);
  }
  .trigger:focus-visible {
    outline: 2px solid var(--fokus);
    outline-offset: 2px;
  }
  .trigger.placeholder {
    color: var(--ui-text-3);
  }
  .quiet {
    height: 32px;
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
  .quiet:hover {
    color: var(--tinte);
    background-color: var(--hover);
    border-color: transparent;
  }
}
  .quiet:focus {
    border-color: transparent;
    background-color: transparent;
  }
  .quiet:focus-visible {
    box-shadow: none;
    outline: 2px solid var(--fokus);
    outline-offset: 2px;
  }
  .small {
    height: 32px;
    font-size: var(--p-schrift-12);
    border-radius: var(--r-knopf-s);
  }
  .large {
    height: 44px;
  }
  .trigger:disabled {
    background-color: var(--segment);
    color: var(--grey-400);
    border-color: transparent;
    cursor: not-allowed;
  }
</style>
