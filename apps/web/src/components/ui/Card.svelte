<script lang="ts">
  import type { Snippet } from 'svelte';
  interface Props {
    title?: string;
    padded?: boolean;
    selected?: boolean;
    class?: string;
    children: Snippet;
    actions?: Snippet;
  }
  let { title, padded = true, selected = false, class: cls = '', children, actions }: Props = $props();
</script>

<section class="cardContainer {cls}" class:padded class:selected>
  {#if title || actions}
    <header class="card-head">
      {#if title}<h6>{title}</h6>{/if}
      {@render actions?.()}
    </header>
  {/if}
  {@render children()}
</section>

<style>
  .cardContainer {
    border: 1px solid var(--grey-200);
    border-radius: var(--radius-lg);
    background: var(--white);
    min-width: 0;
  }
  .padded {
    padding: 1.25rem;
  }
  .selected {
    border-color: var(--green-300);
  }
  .card-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 0.5rem;
    margin-bottom: 1rem;
  }
  h6 {
    font-size: var(--fs-h6);
    font-weight: 500;
    color: var(--grey-600);
  }
</style>
