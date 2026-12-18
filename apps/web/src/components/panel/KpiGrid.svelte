<script lang="ts" module>
  export interface Kpi {
    value: string;
    /** Einheit, steht vor der Bezeichnung (wie „m² BGF“) */
    unit?: string;
    label: string;
    /** leise Nebenangabe */
    sub?: string;
    /** voller Name als Tooltip */
    title?: string;
    /** Nebenangabe als Warnung */
    warn?: boolean;
  }
</script>

<script lang="ts">
  // Große Kennzahlen im Panel (17.12.2026, gemeinsam für Kennzahlen, Solar …): Zahl 24/500 mit Tabellenziffern, darunter Einheit und
  // Name 12 px gedämpft, Nebenangabe 12 px. Zwei Spalten, Zeilenabstand 16, Spaltenabstand 12. Lange Zahlen enden nie im Rand.
  let { items, label }: { items: Kpi[]; label?: string } = $props();
</script>

<dl class="kpis" aria-label={label}>
  {#each items as k (k.label)}
    <div class="kpi">
      <dd class="v">{k.value}</dd>
      <dt title={k.title}>{k.unit ? `${k.unit} ${k.label}` : k.label}</dt>
      {#if k.sub}<dd class="s" class:warn={k.warn}>{k.sub}</dd>{/if}
    </div>
  {/each}
</dl>

<style>
  .kpis {
    margin: 0;
    display: grid;
    grid-template-columns: minmax(0, 1fr) minmax(0, 1fr);
    gap: var(--p-abstand-gruppe) var(--p-abstand-zeile);
  }
  .kpi {
    display: flex;
    flex-direction: column;
    gap: 2px;
    min-width: 0;
  }
  .v {
    order: -1;
    margin: 0;
    font: var(--p-gewicht-betont) var(--p-schrift-24) / var(--p-zeile-titel) var(--font-family-sans);
    letter-spacing: -0.02em;
    font-variant-numeric: tabular-nums;
    color: var(--tinte);
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  dt,
  .s {
    margin: 0;
    font-size: var(--p-text-klein);
    line-height: var(--p-zeile-klein);
    color: var(--tinte-2);
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .s.warn {
    color: var(--ui-warn-text);
  }
</style>
