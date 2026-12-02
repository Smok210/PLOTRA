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
      <svg viewBox="0 0 18 18"><path d="M5 9h8" stroke="white" stroke-width="1.5" vector-effect="non-scaling-stroke" /></svg>
    {:else}
      <svg viewBox="0 0 18 18"><path d="m4.5 9.5 3 3 6-7" stroke="white" stroke-width="1.5" fill="none" stroke-linecap="square" stroke-linejoin="miter" vector-effect="non-scaling-stroke" /></svg>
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
    gap: 10px;
    cursor: pointer;
    font-size: var(--p-schrift-13);
    position: relative;
  }
  input {
    position: absolute;
    opacity: 0;
    width: 16px;
    height: 16px;
    margin: 0;
  }
  .mark {
    width: 16px;
    height: 16px;
    margin-top: 1px;
    /* halber Bedienradius: 8 px auf 16 px wäre ein Kreis und sähe aus wie ein Optionsfeld */
    border-radius: calc(var(--p-radius-bedien) / 2);
    border: 1px solid var(--linie-knopf);
    background: var(--white);
    display: inline-flex;
    flex-shrink: 0;
    transition: background-color var(--p-dauer-bedien) var(--p-kurve-aus), border-color var(--p-dauer-bedien) var(--p-kurve-aus);
  }
  .mark svg {
    width: 100%;
    height: 100%;
    opacity: 0;
  }
  @media (hover: hover) and (pointer: fine) {
  @media (hover: hover) and (pointer: fine) {
    .cb:hover .mark {
      border-color: var(--tinte-2);
    }
  }
}
  input:checked + .mark,
  input:indeterminate + .mark {
    background: var(--zustand);
    border-color: var(--zustand);
  }
  input:checked + .mark svg,
  input:indeterminate + .mark svg {
    opacity: 1;
  }
  input:focus-visible + .mark {
    outline: 2px solid var(--fokus);
    outline-offset: 2px;
  }
  .text {
    display: flex;
    flex-direction: column;
    gap: 2px;
    line-height: var(--p-zeile-ui);
    color: var(--tinte);
  }
  .desc {
    color: var(--tinte-2);
    font-size: var(--p-schrift-11);
  }
  .disabled {
    opacity: 0.5;
    cursor: not-allowed;
  }
</style>
