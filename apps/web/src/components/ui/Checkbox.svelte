<script lang="ts">
  import type { Snippet } from 'svelte';
  interface Props {
    checked: boolean;
    label?: string;
    ariaLabel?: string;
    description?: string;
    disabled?: boolean;
    indeterminate?: boolean;
    onchange?: (v: boolean) => void;
    children?: Snippet;
  }
  let { checked = $bindable(), label, ariaLabel, description, disabled = false, indeterminate = false, onchange, children }: Props = $props();
</script>

<label class="cb" class:disabled>
  <input type="checkbox" bind:checked {disabled} {indeterminate} aria-label={ariaLabel} onchange={() => onchange?.(checked)} />
  <span class="mark" aria-hidden="true">
    {#if indeterminate}
      <svg viewBox="0 0 18 18"><path d="M5 9h8" stroke="white" stroke-width="2" /></svg>
    {:else}
      <svg viewBox="0 0 18 18"><path d="m4.5 9.5 3 3 6-7" stroke="white" stroke-width="2" fill="none" stroke-linecap="round" /></svg>
    {/if}
  </span>
  {#if label || children || description}
    <span class="text">
      {#if label}<span>{label}</span>{/if}
      {@render children?.()}
      {#if description}<span class="desc">{description}</span>{/if}
    </span>
  {/if}
</label>

<style>
  .cb {
    display: inline-flex;
    align-items: flex-start;
    gap: 0.6rem;
    cursor: pointer;
    font-size: var(--fs-sm);
    position: relative;
  }
  input {
    position: absolute;
    opacity: 0;
    width: 18px;
    height: 18px;
    margin: 0;
  }
  .mark {
    width: 18px;
    height: 18px;
    border-radius: var(--radius-xs);
    border: 2px solid var(--grey-300);
    background: var(--white);
    display: inline-flex;
    flex-shrink: 0;
    transition: background var(--transition-control), border-color var(--transition-control);
  }
  .mark svg {
    width: 100%;
    height: 100%;
    opacity: 0;
  }
  .cb:hover .mark {
    border-color: var(--grey-400);
  }
  input:checked + .mark,
  input:indeterminate + .mark {
    background: var(--green-600);
    border-color: var(--green-600);
  }
  input:checked + .mark svg,
  input:indeterminate + .mark svg {
    opacity: 1;
  }
  input:focus-visible + .mark {
    outline: 2px solid var(--focus-ring-color);
    outline-offset: 2px;
  }
  .text {
    display: flex;
    flex-direction: column;
    line-height: 1.3;
    color: var(--grey-700);
  }
  .desc {
    color: var(--grey-400);
    font-size: var(--fs-xs);
  }
  .disabled {
    opacity: 0.5;
    cursor: not-allowed;
  }
</style>
