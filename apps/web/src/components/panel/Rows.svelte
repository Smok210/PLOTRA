<script lang="ts">
  // Liste von Wertzeilen ohne eigenen Abstand zwischen den Zeilen (die Zeilenhöhe 24/32 trägt den Rhythmus)
  import type { Snippet } from 'svelte';
  let { children }: { children: Snippet } = $props();
</script>

<div class="rows">{@render children()}</div>

<style>
  .rows {
    display: flex;
    flex-direction: column;
    min-width: 0;
  }
</style>
