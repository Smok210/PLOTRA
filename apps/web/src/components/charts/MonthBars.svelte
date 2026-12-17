<script lang="ts">
  // Zwölf Monatsbalken (Solarertrag u. a.): Balken mit Radius 2 in der Balkenfarbe, Monatskürzel 11 px darunter, Wert als Tooltip.
  // Balken wachsen nur bei Änderung (DESIGN.md: Daten animieren nie beim Einhängen).
  import { tooltip } from '../../lib/actions/tooltip';
  let { values, format, label, height = 56 }: { values: readonly number[]; format: (v: number) => string; label: string; height?: number } = $props();
  const max = $derived(Math.max(1e-9, ...values));
  const months = $derived(
    Array.from({ length: 12 }, (_, m) => new Intl.DateTimeFormat(undefined, { month: 'narrow' }).format(new Date(2026, m, 15)))
  );
  const names = $derived(Array.from({ length: 12 }, (_, m) => new Intl.DateTimeFormat(undefined, { month: 'long' }).format(new Date(2026, m, 15))));
</script>

<figure class="mb" aria-label={label}>
  <div class="bars" style:height="{height}px">
    {#each values as v, i (i)}
      <span class="col" use:tooltip={{ text: names[i]!, description: format(v) }} aria-label="{names[i]}: {format(v)}" role="img">
        <span class="bar" style:height="{Math.max(2, (v / max) * height)}px"></span>
      </span>
    {/each}
  </div>
  <div class="ax" aria-hidden="true">
    {#each months as m, i (i)}<span>{m}</span>{/each}
  </div>
</figure>

<style>
  .mb {
    margin: 0;
    display: flex;
    flex-direction: column;
    gap: var(--p-abstand-inline);
  }
  .bars,
  .ax {
    display: grid;
    grid-template-columns: repeat(12, minmax(0, 1fr));
    gap: var(--p-abstand-inline);
  }
  .col {
    display: flex;
    align-items: flex-end;
    height: 100%;
  }
  .bar {
    width: 100%;
    border-radius: 2px 2px 0 0;
    background: var(--p-balken-fuellung);
    transition: height var(--p-dauer-wechsel) var(--p-kurve-aus);
  }
  @media (hover: hover) and (pointer: fine) {
    .col:hover .bar {
      background: var(--p-farbe-zustand);
    }
  }
  .ax span {
    text-align: center;
    font-size: var(--p-text-mini);
    line-height: 1;
    color: var(--tinte-2);
  }
</style>
