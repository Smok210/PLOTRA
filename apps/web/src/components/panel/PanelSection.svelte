<script lang="ts">
  // Abschnitt im Panel (17.12.2026): Haarlinie über die ganze Panelbreite, Titel 13/500, Nebenwert rechts 13 gedämpft,
  // Inhalt untereinander mit 12 px (Ebene „zeile“). Abstand zum Abschnitt davor 16 (Ebene „gruppe“).
  import type { Snippet } from 'svelte';
  let { title, aside, children, label }: { title?: string; aside?: string | Snippet; children: Snippet; label?: string } = $props();
</script>

<section class="sec" aria-label={label ?? title}>
  {#if title}
    <h3>
      <span class="t">{title}</span>
      {#if typeof aside === 'string'}<span class="aside">{aside}</span>{:else if aside}<span class="aside">{@render aside()}</span>{/if}
    </h3>
  {/if}
  {@render children()}
</section>

<style>
  .sec {
    display: flex;
    flex-direction: column;
    gap: var(--p-abstand-zeile);
    margin: var(--p-abstand-gruppe) calc(-1 * var(--p-abstand-gruppe)) 0;
    padding: var(--p-abstand-gruppe) var(--p-abstand-gruppe) 0;
    border-top: 1px solid var(--linie-2);
    min-width: 0;
  }
  h3 {
    display: flex;
    align-items: baseline;
    gap: var(--p-abstand-bedien);
    margin: 0;
    font-size: var(--p-text-ui);
    font-weight: var(--p-gewicht-betont);
    line-height: var(--p-zeile-ui);
    color: var(--tinte);
    min-width: 0;
  }
  .t {
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .aside {
    margin-left: auto;
    flex: none;
    font-weight: var(--p-gewicht-normal);
    font-variant-numeric: tabular-nums;
    color: var(--tinte-2);
    white-space: nowrap;
  }
</style>
