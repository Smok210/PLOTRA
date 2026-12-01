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
  /* Außerhalb der Panels: Haarlinie, Radius 10, kein Schatten. Gewählt = violette Kante + Fliederhauch. */
  .cardContainer {
    border: 1px solid var(--linie);
    border-radius: var(--r-panel);
    background: var(--white);
    min-width: 0;
    transition: border-color var(--p-dauer-bedien) var(--p-kurve-aus), background-color var(--p-dauer-bedien) var(--p-kurve-aus);
  }
  .padded {
    padding: 16px;
  }
  .selected {
    border-color: var(--zustand);
    background: var(--v-50);
  }
  .card-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    margin-bottom: 12px;
  }
  h6 {
    font-size: var(--p-schrift-15);
    font-weight: var(--p-gewicht-betont);
    letter-spacing: -0.01em;
    color: var(--tinte);
  }
</style>
