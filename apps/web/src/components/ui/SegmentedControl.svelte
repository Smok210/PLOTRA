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
    /** small = kompakt in Panels (Standard), medium = Seiten */
    size?: 'small' | 'medium';
    stretch?: boolean;
    onchange?: (v: T) => void;
  }
  let { value = $bindable(), options, label, variant = 'segmented', size = 'small', stretch = false, onchange }: Props = $props();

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

<div class="seg {variant} {size}" class:stretch role="radiogroup" aria-label={label}>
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
  /* Website-Sprache (.br-segment / .wb-segment): Schiene #EBEFEC, 2 px innen; aktives Segment weiß, 600,
     mit 1 px violettem Ring statt Füllung. „pills“ unterscheidet sich nur durch gestapelte Inhalte. */
  .seg {
    display: inline-flex;
    gap: 0;
    padding: 2px;
    border-radius: var(--r-knopf);
    background: var(--segment);
    max-width: 100%;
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
    gap: 6px;
    min-width: 0;
    font: 500 12.5px/1.25 var(--font-family-sans);
    color: var(--tinte-2);
    border-radius: var(--r-reiter);
    padding: 5px 8px;
    white-space: nowrap;
    transition:
      background-color 160ms var(--kurve),
      color 160ms var(--kurve),
      box-shadow 160ms var(--kurve);
  }
  .medium .segment {
    font-size: 13px;
    padding: 7px 10px;
  }
  .segment:hover {
    color: var(--tinte);
  }
  .seg .active,
  .seg .active:hover {
    background: #fff;
    color: var(--tinte);
    font-weight: 600;
    box-shadow: 0 0 0 1px var(--v-500);
  }
  .segment:focus-visible {
    outline: 2px solid var(--v-500);
    outline-offset: 2px;
  }
  .pills .segment {
    font-variant-numeric: tabular-nums;
    flex: 1;
    flex-direction: column;
    gap: 2px;
    padding: 6px 8px;
  }
</style>
