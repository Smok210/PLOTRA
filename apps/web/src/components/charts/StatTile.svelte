<script lang="ts">
  // Kennzahl: Bezeichnung, darunter der Wert; optional eine Nebenzeile. Ohne Rahmen und Fläche (17.11.),
  // die Kennzahlen stehen als ruhiger Block im Raster; Piktogramm nur noch, wenn ausdrücklich übergeben.
  import Icon from '../ui/Icon.svelte';
  interface Props {
    icon?: string;
    label: string;
    value: string;
    unit?: string;
    sub?: string;
    /** full name for screen readers and hover when `label` is an abbreviation */
    title?: string;
  }
  let { icon, label, value, unit, sub, title }: Props = $props();
</script>

<div class="tile" {title}>
  <span class="lbl">{#if icon}<Icon name={icon} size={15} />{/if}{label}</span>
  <span class="val">{value}{#if unit}<span class="unit">{unit}</span>{/if}</span>
  {#if sub}<span class="sub">{sub}</span>{/if}
</div>

<style>
  /* Website-Sprache (18.11.2026): Bezeichnung Geist gedämpft, Wert Geist Mono Variable 500 (--font-family-num; die
     Präsentationsblätter setzen sie in `.report` auf Geist zurück), Einheit Geist Mono Variable 400 gedämpft. */
  .tile {
    display: flex;
    flex-direction: column;
    gap: 2px;
    min-width: 0;
  }
  .lbl {
    display: inline-flex;
    align-items: center;
    gap: 8px;
    color: var(--tinte-2);
    font-size: var(--chart-fs, var(--ui-fs-1));
    white-space: nowrap;
  }
  .val {
    font-family: var(--font-family-num);
    font-variant-numeric: tabular-nums;
    color: var(--tinte);
    font-size: var(--chart-fs-value, 20px);
    font-weight: var(--p-gewicht-betont);
    line-height: var(--p-zeile-eng);
    letter-spacing: -0.03em;
    white-space: nowrap;
  }
  .unit {
    margin-left: 2px;
    color: var(--tinte-2);
    font-size: var(--chart-fs, 11.5px);
    font-weight: var(--p-gewicht-normal);
    letter-spacing: 0;
  }
  .sub {
    color: var(--ui-text-3);
    font-size: var(--chart-fs, 11.5px);
    line-height: var(--p-zeile-klein);
  }
</style>
