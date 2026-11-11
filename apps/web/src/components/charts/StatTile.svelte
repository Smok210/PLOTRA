<script lang="ts">
  // Kennzahl-Kachel: Piktogramm + Bezeichnung, darunter der Wert; optional eine Nebenzeile.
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
  .tile {
    display: flex;
    flex-direction: column;
    gap: 2px;
    min-width: 0;
    padding: 10px 12px;
    border: 1px solid var(--ui-line);
    border-radius: var(--ui-r);
    background: var(--ui-surface);
  }
  .lbl {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    color: var(--ui-text-2);
    font-size: var(--chart-fs, var(--ui-fs-1));
    white-space: nowrap;
  }
  .val {
    font-family: var(--font-family-num);
    font-variant-numeric: tabular-nums;
    letter-spacing: -0.03em;
    color: var(--ui-text);
    font-size: var(--chart-fs-value, var(--ui-fs-4));
    font-weight: 600;
    line-height: 1.2;
    letter-spacing: -0.01em;
    white-space: nowrap;
  }
  .unit {
    margin-left: 4px;
    color: var(--ui-text-3);
    font-size: var(--chart-fs, var(--ui-fs-1));
    font-weight: 400;
    letter-spacing: 0;
  }
  .sub {
    color: var(--ui-text-3);
    font-size: var(--chart-fs, var(--ui-fs-1));
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
</style>
