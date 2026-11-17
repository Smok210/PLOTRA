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
    font-size: var(--control-font-size);
    color: var(--grey-700);
    background-color: var(--white);
    background-image: url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='12' height='12' viewBox='0 0 24 24' fill='none' stroke='%235c706c' stroke-width='2.2' stroke-linecap='round' stroke-linejoin='round'%3E%3Cpath d='m6 9 6 6 6-6'/%3E%3C/svg%3E");
    background-repeat: no-repeat;
    background-position: right 12px center;
    border: 1px solid var(--grey-200);
    border-radius: var(--control-radius);
    cursor: pointer;
    width: 100%;
    text-overflow: ellipsis;
    transition: border-color var(--ui-fast) ease-out, background-color var(--ui-fast) ease-out;
  }
  .trigger:hover {
    border-color: var(--grey-300);
  }
  .trigger:focus {
    outline: none;
    border-color: var(--blue-400);
    background-color: var(--white);
  }
  .trigger:focus-visible {
    outline: 2px solid var(--focus-ring-color);
    outline-offset: 2px;
  }
  .trigger.placeholder {
    color: var(--grey-400);
  }
  .quiet {
    height: 32px;
    font-size: var(--fs-xs);
    color: var(--ui-text-2);
    background-color: transparent;
    border-color: transparent;
    border-radius: var(--ui-r-sm);
    padding: 0 26px 0 8px;
    background-position: right 8px center;
  }
  .quiet:hover {
    color: var(--ui-text);
    background-color: var(--ui-hover);
    border-color: transparent;
  }
  .quiet:focus {
    border-color: transparent;
    background-color: transparent;
  }
  .small {
    height: 32px;
    font-size: var(--fs-xs);
  }
  .large {
    height: 48px;
  }
  .trigger:disabled {
    background-color: var(--grey-100);
    color: var(--grey-400);
    border-color: var(--grey-200);
    cursor: not-allowed;
  }
</style>
