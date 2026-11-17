<script lang="ts">
  // Abschnitt der Einstellungsseiten: Überschrift über einer Haarlinie statt umrahmter Karte.
  import type { Snippet } from 'svelte';
  interface Props {
    title?: string;
    class?: string;
    children: Snippet;
    actions?: Snippet;
  }
  let { title, class: cls = '', children, actions }: Props = $props();
</script>

<section class="section {cls}">
  {#if title || actions}
    <header class="section-head">
      {#if title}<h3>{title}</h3>{/if}
      {@render actions?.()}
    </header>
  {/if}
  {@render children()}
</section>

<style>
  .section {
    min-width: 0;
    padding-top: 1rem;
    border-top: 1px solid var(--grey-200);
  }
  .section-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 0.5rem;
    margin-bottom: 0.875rem;
  }
  h3 {
    margin: 0;
    font-size: var(--fs-h6);
    font-weight: 600;
    color: var(--grey-700);
  }
</style>
