<script lang="ts">
  // Messbalken: Ist-Wert gegen ein Ziel (Strich) oder eine Zielspanne (Band) auf einer festen Skala.
  // Farbe: Grün = Ist; Bernstein mit Symbol, wenn ein Grenzwert überschritten ist. Ziel und Skala bleiben neutral.
  import Icon from '../ui/Icon.svelte';
  import { tooltip } from '../../lib/actions/tooltip';
  import { formatNumber } from '../../lib/util/math';
  import { t } from '../../lib/i18n/index.svelte';

  interface Props {
    icon?: string;
    label: string;
    /** long name / explanation for the tooltip */
    description?: string;
    value: number | undefined;
    max: number;
    decimals?: number;
    unit?: string;
    /** single target value */
    target?: number;
    /** target range (band) */
    range?: [number, number];
    targetLabel?: string;
    /** the value must not exceed this (warning when it does) */
    limit?: number;
  }
  let { icon, label, description, value, max, decimals = 2, unit = '', target, range, targetLabel, limit }: Props = $props();
  const pos = (v: number) => `${Math.max(0, Math.min(100, (v / (max || 1)) * 100))}%`;
  const fmt = (v: number) => formatNumber(v, decimals);
  const over = $derived(limit !== undefined && value !== undefined && value > limit + 1e-9);
  const goal = $derived(range ? `${fmt(range[0])}–${fmt(range[1])}` : target !== undefined ? fmt(target) : null);
  const tip = $derived(
    value === undefined ? label : `${label}: ${fmt(value)}${unit ? ' ' + unit : ''}${goal ? ` · ${targetLabel ?? t('Target')} ${goal}${unit ? ' ' + unit : ''}` : ''}`
  );
</script>

<div class="meter" class:over>
  <div class="head">
    <span class="lbl">{#if icon}<Icon name={icon} size={15} />{/if}{label}</span>
    <span class="val">
      {#if over}<Icon name="alert" size={13} />{/if}
      <b>{value === undefined ? '–' : fmt(value)}</b>{#if unit}<span class="unit">{unit}</span>{/if}
      {#if goal}<span class="goal">{targetLabel ?? t('Target')} {goal}</span>{/if}
    </span>
  </div>
  <!-- svelte-ignore a11y_no_noninteractive_tabindex -->
  <div
    class="track"
    role="meter"
    tabindex="0"
    aria-label={label}
    aria-valuemin="0"
    aria-valuemax={max}
    aria-valuenow={value ?? 0}
    aria-valuetext={tip}
    use:tooltip={{ text: tip, description }}
  >
    {#if range}<span class="band" style:left={pos(range[0])} style:width="calc({pos(range[1])} - {pos(range[0])})"></span>{/if}
    {#if value !== undefined}<span class="fill" style:width={pos(value)}></span>{/if}
    {#if target !== undefined}<span class="tick" style:left={pos(target)}></span>{/if}
  </div>
  <div class="scale" aria-hidden="true"><span>0</span><span>{formatNumber(max, max < 10 && max % 1 ? 1 : 0)}{unit ? ' ' + unit : ''}</span></div>
</div>

<style>
  .meter {
    display: flex;
    flex-direction: column;
    gap: 5px;
    font-size: var(--chart-fs, var(--ui-fs-1));
    color: var(--ui-text);
  }
  .head {
    display: flex;
    align-items: baseline;
    justify-content: space-between;
    gap: 8px;
  }
  .lbl {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    color: var(--ui-text-2);
    align-self: center;
  }
  .val {
    font-family: var(--font-family-num);
    font-variant-numeric: tabular-nums;
    letter-spacing: -0.03em;
    display: inline-flex;
    align-items: baseline;
    gap: 4px;
    white-space: nowrap;
  }
  .val b {
    font-size: var(--chart-fs-strong, var(--ui-fs-3));
    font-weight: 600;
  }
  .val :global(svg) {
    align-self: center;
    color: var(--ui-warn);
  }
  .unit {
    color: var(--ui-text-3);
  }
  .goal {
    margin-left: 6px;
    color: var(--ui-text-3);
  }
  .track {
    position: relative;
    height: 8px;
    border-radius: 4px;
    background: var(--ui-sunken);
    print-color-adjust: exact;
    -webkit-print-color-adjust: exact;
  }
  .track:focus-visible {
    outline: 2px solid var(--ui-select);
    outline-offset: 3px;
  }
  .fill,
  .band {
    position: absolute;
    top: 0;
    bottom: 0;
    print-color-adjust: exact;
    -webkit-print-color-adjust: exact;
  }
  .fill {
    left: 0;
    min-width: 2px;
    border-radius: 4px;
    background: var(--ui-accent);
  }
  .over .fill {
    background: var(--ui-warn);
  }
  /* Zielspanne: hellere Stufe derselben Farbe, liegt unter dem Ist-Balken */
  .band {
    background: var(--ui-accent-line);
    opacity: 0.55;
  }
  .tick {
    position: absolute;
    top: -4px;
    bottom: -4px;
    width: 2px;
    margin-left: -1px;
    border-radius: 1px;
    background: var(--ui-text);
    box-shadow: 0 0 0 2px var(--ui-surface);
    print-color-adjust: exact;
    -webkit-print-color-adjust: exact;
  }
  .scale {
    display: flex;
    justify-content: space-between;
    color: var(--ui-text-3);
    font-size: 11px;
    line-height: 1;
  }
</style>
