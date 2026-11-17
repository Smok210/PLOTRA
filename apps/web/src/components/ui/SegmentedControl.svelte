<script lang="ts" generics="T extends string">
  import Icon from './Icon.svelte';
  interface Option {
    value: T;
    label: string;
    icon?: string;
  }
  interface Props {
    value: T;
    options: Option[];
    label: string;
    variant?: 'segmented' | 'toggle' | 'pills';
    stretch?: boolean;
    onchange?: (v: T) => void;
  }
  let { value = $bindable(), options, label, variant = 'segmented', stretch = false, onchange }: Props = $props();

  function select(v: T) {
    value = v;
    onchange?.(v);
  }
  function onKey(e: KeyboardEvent, i: number) {
    let n = i;
    if (e.key === 'ArrowRight' || e.key === 'ArrowDown') n = (i + 1) % options.length;
    else if (e.key === 'ArrowLeft' || e.key === 'ArrowUp') n = (i - 1 + options.length) % options.length;
    else return;
    e.preventDefault();
    select(options[n].value);
    const btns = (e.currentTarget as HTMLElement).parentElement?.querySelectorAll('button');
    btns?.[n]?.focus();
  }
</script>

<div class="seg {variant}" class:stretch role="radiogroup" aria-label={label}>
  {#each options as o, i (o.value)}
    <button
      role="radio"
      aria-checked={o.value === value}
      tabindex={o.value === value ? 0 : -1}
      class="segment"
      class:active={o.value === value}
      onclick={() => select(o.value)}
      onkeydown={(e) => onKey(e, i)}
    >
      {#if o.icon}<Icon name={o.icon} size={14} />{/if}
      {o.label}
    </button>
  {/each}
</div>

<style>
  /* D (17.11.): eine Gestalt für alle Varianten und dieselben Regeln wie die Werkzeugknöpfe – kein Rahmen,
     keine Wanne, keine Schatten. Hover = --ui-hover, gewählt = Flieder-Fläche mit violetter Schrift ohne Linie.
     „pills“ unterscheidet sich nur durch gestapelte Inhalte. */
  .seg {
    display: inline-flex;
    gap: 2px;
    flex-wrap: wrap;
  }
  .stretch {
    display: flex;
  }
  .stretch .segment {
    flex: 1;
  }
  .segment {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    gap: 0.35rem;
    min-height: 26px;
    font-size: var(--fs-xs);
    font-weight: 500;
    color: var(--grey-500);
    border-radius: var(--ui-r-sm);
    padding: 4px 10px;
    white-space: nowrap;
    transition:
      background var(--ui-fast) ease-out,
      color var(--ui-fast) ease-out;
  }
  .segment:hover {
    color: var(--grey-700);
    background: var(--ui-hover);
  }
  .seg .active,
  .seg .active:hover {
    background: var(--blue-50);
    color: var(--blue-500);
  }
  .segment:focus-visible {
    outline: 2px solid var(--focus-ring-color);
    outline-offset: -2px;
  }
  .pills .segment {
    font-variant-numeric: tabular-nums;
    flex: 1;
    flex-direction: column;
    padding: 6px 8px;
  }
</style>
