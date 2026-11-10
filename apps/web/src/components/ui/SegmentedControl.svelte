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
    font-size: var(--fs-xs);
    font-weight: 500;
    color: var(--grey-500);
    border-radius: calc(var(--radius-md) - 2px);
    padding: 6px 10px;
    white-space: nowrap;
    transition: background var(--transition-control), color var(--transition-control);
  }
  .segmented {
    background: var(--grey-100);
    padding: 3px;
    border-radius: var(--radius-md);
  }
  .segmented .segment:hover {
    color: var(--grey-700);
  }
  .segmented .active {
    background: var(--white);
    color: var(--ui-accent-ink);
    box-shadow: 0 1px 2px rgba(27, 24, 24, 0.08);
  }
  /* redesign 2026-11-09: no filled dark green – same calm track as "segmented", text in brand ink */
  .toggle {
    background: var(--ui-sunken);
    padding: 2px;
    border-radius: 9px;
  }
  .toggle .segment {
    border-radius: 7px;
    padding: 4px 9px;
  }
  .toggle .segment:hover {
    color: var(--ui-text);
  }
  .toggle .active,
  .toggle .active:hover {
    background: var(--ui-surface);
    color: var(--ui-accent-ink);
    box-shadow: 0 1px 2px rgba(27, 24, 24, 0.08);
  }
  .pills {
    gap: 0.4rem;
  }
  .pills .segment {
    border: 1px solid var(--grey-200);
    background: var(--white);
    font-variant-numeric: tabular-nums;
    flex: 1;
    flex-direction: column;
    padding: 6px 8px;
  }
  .pills .segment:hover {
    background: var(--grey-50);
  }
  .pills .active,
  .pills .active:hover {
    background: var(--green-100);
    border-color: var(--green-300);
    color: var(--green-600);
  }
</style>
