<script lang="ts">
  // Messbalken: Ist-Wert gegen ein Ziel (Strich) oder eine Zielspanne (Band) auf einer festen Skala.
  // Farbe: Violett = Ist; Bernstein mit Symbol, wenn ein Grenzwert überschritten ist (Balken und Wert). Liegt der Wert nur
  // außerhalb der Zielspanne, ist das eine Abweichung, kein Verstoß: Wert und Symbol bernstein, der Balken bleibt violett.
  // Die Grenzen der Spanne stehen als Striche über dem Balken, damit sie auch bei Überschreitung zu sehen sind.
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
  const outside = $derived(!!range && value !== undefined && (value > range[1] + 1e-9 || value < range[0] - 1e-9));
  const goal = $derived(range ? `${fmt(range[0])}–${fmt(range[1])}` : target !== undefined ? fmt(target) : null);
  /** Was genau abweicht, als Zeile unter dem Balken (die Farbe allein erklärt es nicht) */
  const why = $derived.by(() => {
    if (value === undefined) return '';
    if (over && limit !== undefined) return t('{label} {d} above the limit {m}', { label, d: fmt(value - limit), m: fmt(limit) });
    if (outside && range && value > range[1]) return t('{label} {d} above the maximum {m}', { label, d: fmt(value - range[1]), m: fmt(range[1]) });
    if (outside && range) return t('{label} {d} below the minimum {m}', { label, d: fmt(range[0] - value), m: fmt(range[0]) });
    return '';
  });
  const tip = $derived(
    value === undefined ? label : `${label}: ${fmt(value)}${unit ? ' ' + unit : ''}${goal ? ` · ${targetLabel ?? t('Target')} ${goal}${unit ? ' ' + unit : ''}` : ''}`
  );
</script>

<div class="meter" class:over class:outside>
  <div class="head">
    <span class="lbl">{#if icon}<Icon name={icon} size={15} />{/if}{label}</span>
    <span class="val">
      {#if over || outside}<Icon name="alert" size={13} />{/if}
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
    {#if range}<span class="tick edge" style:left={pos(range[0])}></span><span class="tick edge" style:left={pos(range[1])}></span>{/if}
    {#if target !== undefined}<span class="tick" style:left={pos(target)}></span>{/if}
  </div>
  {#if why}<span class="why">{why}</span>{/if}
</div>

<style>
  /* Website-Sprache (18.11.2026): Schiene 6 px, Radius 2, #EEEEEE; Ist in Flieder, Zielspanne Flieder hell,
     Zielstrich 1,5 px Tinte. Überschritten: Gelborange (App-Ausnahme). Wert Geist Mono Variable (--font-family-num). */
  .meter {
    display: flex;
    flex-direction: column;
    gap: 8px;
    font-size: var(--chart-fs, var(--ui-fs-1));
    color: var(--tinte);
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
    gap: 8px;
    color: var(--tinte-2);
    font-size: var(--chart-fs, var(--fs-wert));
    align-self: center;
  }
  .val {
    display: inline-flex;
    align-items: baseline;
    gap: 4px;
    white-space: nowrap;
  }
  .val b {
    font-family: var(--font-family-num);
    font-variant-numeric: tabular-nums;
    font-size: var(--chart-fs-strong, var(--p-text-ui)); /* Panel 13 px (17.12.2026, vorher 15), Berichtsblatt setzt 21 */
    font-weight: var(--p-gewicht-betont);
    letter-spacing: -0.02em;
  }
  .val :global(svg) {
    align-self: center;
    color: var(--ui-warn);
  }
  .over .val b,
  .outside .val b {
    color: var(--ui-warn-text);
  }
  .unit {
    font-family: var(--font-family-num);
    color: var(--tinte-2);
  }
  .why {
    color: var(--ui-warn-text);
    line-height: var(--p-zeile-klein);
  }
  .goal {
    margin-left: 4px;
    font-size: var(--chart-fs, var(--p-schrift-12));
    color: var(--p-farbe-text-2); /* lesbar ≥ 4,5:1 statt Graphit 50 (02.12.2026) */
  }
  .track {
    position: relative;
    height: 6px;
    border-radius: var(--r-balken);
    background: var(--segment);
    print-color-adjust: exact;
    -webkit-print-color-adjust: exact;
  }
  .track:focus-visible {
    outline: 2px solid var(--fokus);
    outline-offset: 2px;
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
    border-radius: var(--r-balken);
    /* Diagramme in einer Farbe (Brand Guidelines 19.12.2026): geplant voll in Blau 800, möglich schraffiert, Ziel gestrichelt */
    background: var(--chart-fill, var(--blue-800));
  }
  .over .fill {
    background: var(--ui-warn);
  }
  /* Zielspanne: Petrol hell, liegt unter dem Ist-Balken und hebt sich von der Spur ab (vorher gleich der Spur, 02.12.2026) */
  /* Zielspanne gestrichelt umrandet, ohne Fläche (19.12.2026) */
  .band {
    background: transparent;
    outline: 1px dashed var(--blue-500);
    outline-offset: 1px;
  }
  .tick {
    position: absolute;
    top: -4px;
    bottom: -4px;
    width: 1.5px;
    margin-left: -0.75px;
    /* Ziel gestrichelt (19.12.2026) */
    background: repeating-linear-gradient(180deg, var(--tinte) 0 2px, transparent 2px 4px);
    box-shadow: 0 0 0 1.5px var(--white);
    print-color-adjust: exact;
    -webkit-print-color-adjust: exact;
  }
  /* Grenzen der Zielspanne: leiser als der Zielstrich, aber über dem Ist-Balken */
  .tick.edge {
    top: -3px;
    bottom: -3px;
    background: repeating-linear-gradient(180deg, var(--tinte-2) 0 2px, transparent 2px 4px);
  }
  /* Präsentationsblätter: Ist bleibt im Druck Violett */
  :global(.report) .fill {
    background: var(--chart-fill, var(--ui-accent));
  }
</style>
