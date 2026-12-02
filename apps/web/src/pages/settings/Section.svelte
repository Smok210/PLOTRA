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
  /* Abschnitt ohne Kasten (Website .s-fp-gruppe): leise Haarlinie oben, Luft statt Rahmen */
  .section {
    min-width: 0;
    padding-block: 24px;
    border-top: 1px solid var(--linie-2);
  }
  .section-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    margin-bottom: 12px;
  }
  h3 {
    margin: 0;
    font-size: var(--p-schrift-16);
    font-weight: var(--p-gewicht-betont);
    line-height: var(--p-zeile-eng);
    letter-spacing: -0.02em;
    color: var(--tinte);
  }
</style>
