<script lang="ts" generics="T extends string">
  import Icon from './Icon.svelte';
  interface Option {
    value: T;
    label: string;
    icon?: string;
    disabled?: boolean;
  }
  interface Props {
    value: T;
    options: Option[];
    label: string;
    variant?: 'segmented' | 'toggle' | 'pills';
    /** small = kompakt in Panels (Standard), medium = Seiten */
    size?: 'small' | 'medium';
    stretch?: boolean;
    /** ganze Spur gesperrt (z. B. nur lesen) */
    disabled?: boolean;
    onchange?: (v: T) => void;
  }
  let { value = $bindable(), options, label, variant = 'segmented', size = 'small', stretch = false, disabled = false, onchange }: Props = $props();

  function select(v: T) {
    if (disabled || options.find((o) => o.value === v)?.disabled) return;
    value = v;
    onchange?.(v);
  }
  function onKey(e: KeyboardEvent, i: number) {
    let n = i;
    const schritt = e.key === 'ArrowRight' || e.key === 'ArrowDown' ? 1 : e.key === 'ArrowLeft' || e.key === 'ArrowUp' ? -1 : 0;
    if (!schritt) return;
    e.preventDefault();
    // gesperrte Segmente überspringen
    for (let k = 0; k < options.length; k++) {
      n = (n + schritt + options.length) % options.length;
      if (!options[n].disabled) break;
    }
    select(options[n].value);
    const btns = (e.currentTarget as HTMLElement).parentElement?.querySelectorAll('button');
    btns?.[n]?.focus();
  }
</script>

<div class="seg {variant} {size}" class:stretch class:gesperrt={disabled} role="radiogroup" aria-label={label} aria-disabled={disabled || undefined}>
  {#each options as o, i (o.value)}
    <button
      role="radio"
      aria-checked={o.value === value}
      tabindex={o.value === value ? 0 : -1}
      class="segment"
      title={o.label.length > 12 ? o.label : undefined}
      class:active={o.value === value}
      disabled={disabled || o.disabled}
      onclick={() => select(o.value)}
      onkeydown={(e) => onKey(e, i)}
    >
      {#if o.icon}<Icon name={o.icon} size={14} />{/if}
      <span class="seg-text">{o.label}</span>
    </button>
  {/each}
</div>

<style>
  /* Website-Sprache (.br-segment / .wb-segment): Schiene #EEEEEE, 2 px innen; aktives Segment weiß, 600,
     mit 1 px violettem Ring statt Füllung. „pills“ unterscheidet sich nur durch gestapelte Inhalte. */
  /* Spur 32 (medium 40), Segmente füllen sie mit 2 px Innenrand */
  .seg {
    display: inline-flex;
    box-sizing: border-box;
    height: var(--h-bedien);
    gap: 0;
    padding: 2px;
    border-radius: var(--r-knopf);
    background: var(--segment);
    max-width: 100%;
  }
  .stretch {
    display: flex;
  }
  /* gleich breite Segmente; zu lange Beschriftungen enden mit „…“ (title zeigt den vollen Text) – lange Wahlen besser als Select */
  .stretch .segment {
    flex: 1 1 0;
  }
  .seg-text {
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .segment {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    gap: 6px;
    min-width: 0;
    font: var(--p-gewicht-normal) var(--p-schrift-12)/var(--p-zeile-eng) var(--font-family-sans);
    color: var(--tinte-2);
    border-radius: var(--r-knopf);
    padding: 0 8px;
    white-space: nowrap;
    transition:
      background-color var(--p-dauer-bedien) var(--p-kurve-aus),
      color var(--p-dauer-bedien) var(--p-kurve-aus),
      box-shadow var(--p-dauer-bedien) var(--p-kurve-aus),
      transform var(--p-dauer-druck) var(--p-kurve-aus);
  }
  .segment:active {
    transform: scale(0.97);
  }
  .medium {
    height: var(--h-gross);
  }
  .medium .segment {
    font-size: var(--p-schrift-13);
    padding: 0 10px;
  }
  @media (hover: hover) and (pointer: fine) {
  .segment:hover {
    color: var(--tinte);
  }
}
  /* gewählt heißt angehoben (19.12.2026) */
  .seg .active {
    background: var(--p-segment-an);
    color: var(--p-segment-auf-an);
    font-weight: var(--p-gewicht-betont);
    box-shadow: var(--p-segment-schatten-an);
  }
  @media (hover: hover) and (pointer: fine) {
  .seg .active:hover {
    background: var(--p-segment-an);
    color: var(--p-segment-auf-an);
    font-weight: var(--p-gewicht-betont);
    box-shadow: var(--p-segment-schatten-an);
  }
}
  .segment:focus-visible {
    outline: 2px solid var(--fokus);
    outline-offset: 2px;
  }
  .segment:disabled {
    cursor: not-allowed;
    opacity: 0.4;
  }
  .gesperrt .segment.active:disabled {
    opacity: 0.6;
  }
  .pills {
    height: auto;
  }
  .pills .segment {
    font-variant-numeric: tabular-nums;
    flex: 1;
    flex-direction: column;
    gap: 2px;
    padding: 6px 8px;
  }
</style>
