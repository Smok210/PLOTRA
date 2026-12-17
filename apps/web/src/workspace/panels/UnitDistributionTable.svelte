<script lang="ts">
  // Wohnungsmix (Stufe 5, Nutzer 25.11.): je Typ nur Farbfeld + Name, Soll-Anteil als Balken mit Ist-Marke.
  // Oben ein hoher gestapelter Balken über alle Typen mit Prozentwerten; Summe muss 100 ergeben.
  import { validateUnitDistribution, DEFAULT_UNIT_DISTRIBUTION } from '../../lib/far';
  import type { UnitDistributionEntry } from '../../lib/types';
  import { t } from '../../lib/i18n/index.svelte';
  import { unitTypeColor } from '../../lib/scene/SceneView';
  import Icon from '../../components/ui/Icon.svelte';

  interface Props {
    target: UnitDistributionEntry[];
    current?: Record<string, number> | null;
    /** Typen in der Reihenfolge der Flächenspannen (bestimmt die Farbe) */
    spans?: { name: string; areaSpan?: { t0: number; t1: number } }[];
    onchange: (t: UnitDistributionEntry[]) => void;
  }
  let { target, current = null, spans = [], onchange }: Props = $props();
  const total = $derived(target.reduce((s, e) => s + (Number(e.percentage) || 0), 0));
  const error = $derived(validateUnitDistribution(target));
  const curTotal = $derived(current ? Object.values(current).reduce((a, b) => a + b, 0) : 0);
  const order = $derived(spans.length ? spans.map((s) => s.name) : target.map((e) => e.name));
  const isDefault = $derived(
    target.length === DEFAULT_UNIT_DISTRIBUTION.length && target.every((e, i) => e.name === DEFAULT_UNIT_DISTRIBUTION[i].name && e.percentage === DEFAULT_UNIT_DISTRIBUTION[i].percentage)
  );

  function set(i: number, n: number) {
    const v = Math.max(0, Math.min(100, Math.round(n || 0)));
    onchange(target.map((e, k) => (k === i ? { ...e, percentage: v } : e)));
  }
</script>

<div class="mix">
  <div class="stack" class:bad={!!error} role="img" aria-label={t('Target mix: {list}', { list: target.filter((e) => e.percentage > 0).map((e) => `${t(e.name)} ${e.percentage} %`).join(', ') })}>
    {#each target as e (e.name)}
      {#if e.percentage > 0}
        <span class="seg" style:flex-grow={e.percentage} style:background={unitTypeColor(e.name, order)} title="{t(e.name)} · {e.percentage} %">{#if e.percentage >= 10}<span class="seg-pct hk-num">{e.percentage} %</span>{/if}</span>
      {/if}
    {/each}
    {#if total < 100}<span class="seg rest" style:flex-grow={100 - total}></span>{/if}
  </div>

  {#each target as e, i (e.name)}
    {@const cur = current && curTotal ? Math.round(((current[e.name] ?? 0) / curTotal) * 100) : null}
    <div class="row" class:off={e.percentage === 0}>
      <span class="swatch" style:background={unitTypeColor(e.name, order)} aria-hidden="true"></span>
      <div class="name">
        <span class="n">{t(e.name)}</span>
      </div>
      <div class="bar" title={cur === null ? undefined : t('Current {cur} %, target {target} %', { cur, target: e.percentage })}>
        <input
          type="range"
          min="0"
          max="100"
          step="5"
          value={e.percentage}
          style:--pct="{e.percentage}%"
          style:--c={unitTypeColor(e.name, order)}
          aria-label={t('Target share {name} in percent', { name: t(e.name) })}
          oninput={(ev) => set(i, Number((ev.currentTarget as HTMLInputElement).value))}
        />
        {#if cur !== null}<span class="cur" style:left="{Math.min(100, cur)}%"></span>{/if}
      </div>
      <label class="pct">
        <input
          class="hk-num"
          inputmode="numeric"
          aria-label={t('Target share {name} in percent', { name: t(e.name) })}
          value={e.percentage}
          onchange={(ev) => set(i, Number((ev.currentTarget as HTMLInputElement).value.replace(',', '.')))}
        />
        <span class="hk-unit">%</span>
      </label>
    </div>
  {/each}

  <div class="foot">
    {#if error}
      <span class="err" role="alert"><Icon name="alert" size={14} />{error}</span>
    {:else}
      <span class="legend">
        {#if current && curTotal}<span class="cur-key"></span>{t('Current')}{/if}
      </span>
    {/if}
    <span class="sum hk-num" class:bad={!!error}>{total} <span class="hk-unit">%</span></span>
    {#if !isDefault}
      <button class="reset" title={t('Reset')} aria-label={t('Reset')} onclick={() => onchange(DEFAULT_UNIT_DISTRIBUTION.map((x) => ({ ...x })))}><Icon name="undo" size={14} /></button>
    {/if}
  </div>
</div>

<style>
  /* Website-Sprache (18.11.2026): Mixbalken wie `.wb-mix` (10 px, Segmente Radius 2, Fliederstufen aus
     unitTypeColor), Zeilenschienen 6 px #EEEEEE mit hartem Stopp, Werte Geist Mono Variable. */
  .mix {
    display: flex;
    flex-direction: column;
    gap: 8px;
    font-size: var(--ui-fs-1);
  }
  .stack {
    display: flex;
    gap: 2px;
    height: 28px;
    margin-bottom: 8px;
  }
  .seg {
    min-width: 2px;
    border-radius: var(--r-balken);
    display: flex;
    align-items: center;
    justify-content: center;
    overflow: hidden;
  }
  .seg-pct {
    color: var(--graphite-100);
    font-size: var(--p-schrift-11);
    font-weight: var(--p-gewicht-betont);
    white-space: nowrap;
  }
  .swatch {
    width: 14px;
    height: 14px;
    border: 1px solid color-mix(in srgb, var(--graphite-100) 18%, transparent);
  }
  .seg.rest {
    background: var(--segment);
    outline: 1px dashed var(--linie-knopf);
    outline-offset: -1px;
  }
  .row {
    display: grid;
    grid-template-columns: 14px 4.6rem minmax(0, 1fr) 3.4rem;
    align-items: center;
    gap: 8px;
    color: var(--tinte);
  }
  .row.off {
    color: var(--ui-text-3);
  }
  .row.off .swatch {
    opacity: 0.55;
  }
  .name {
    display: flex;
    flex-direction: column;
    line-height: var(--p-zeile-eng);
    min-width: 0;
  }
  .n {
    font-size: var(--fs-wert);
    font-weight: var(--p-gewicht-betont);
  }
  .bar {
    position: relative;
    display: flex;
    align-items: center;
    height: 24px;
  }
  .bar input {
    appearance: none;
    width: 100%;
    height: 24px;
    margin: 0;
    background: transparent;
    cursor: pointer;
  }
  /* harter Stopp = Füllung der Schiene, kein Verlauf */
  .bar input::-webkit-slider-runnable-track {
    height: 12px;
    border-radius: var(--r-balken);
    background: linear-gradient(to right, var(--c) var(--pct), var(--segment) var(--pct));
  }
  .bar input::-moz-range-track {
    height: 12px;
    border-radius: var(--r-balken);
    background: linear-gradient(to right, var(--c) var(--pct), var(--segment) var(--pct));
  }
  .bar input::-webkit-slider-thumb {
    appearance: none;
    width: 3px;
    height: 18px;
    margin-top: -2px;
    border-radius: var(--r-balken);
    background: var(--tinte);
  }
  .bar input::-moz-range-thumb {
    width: 3px;
    height: 18px;
    border: none;
    border-radius: var(--r-balken);
    background: var(--tinte);
  }
  .bar input:focus-visible {
    outline: 2px solid var(--fokus);
    outline-offset: 2px;
    border-radius: var(--r-marke);
  }
  /* Ist-Anteil: kleine Marke unter dem Balken */
  .cur {
    position: absolute;
    bottom: 0;
    width: 0;
    height: 0;
    margin-left: -4px;
    border-left: 4px solid transparent;
    border-right: 4px solid transparent;
    border-bottom: 5px solid var(--tinte-2);
    pointer-events: none;
  }
  .pct {
    display: flex;
    align-items: center;
    gap: 2px;
  }
  .pct input {
    width: 100%;
    min-width: 0;
    height: var(--h-bedien);
    box-sizing: border-box;
    text-align: right;
    border: 1px solid var(--linie);
    border-radius: var(--r-knopf-s);
    padding: 0 6px;
    background: var(--white);
    color: inherit;
    font-size: var(--fs-wert);
    transition: border-color var(--p-dauer-bedien) var(--p-kurve-aus), box-shadow var(--p-dauer-bedien) var(--p-kurve-aus);
  }
  @media (hover: hover) and (pointer: fine) {
  .pct input:hover {
    border-color: var(--linie-knopf);
  }
}
  .pct input:focus {
    outline: none;
    border-color: var(--v-500);
    outline: 2px solid var(--fokus);
    outline-offset: 2px;
  }
  .foot {
    display: flex;
    align-items: center;
    gap: 8px;
    min-height: 24px;
    padding-top: 8px;
    border-top: 1px solid var(--linie-2);
    color: var(--tinte-2);
  }
  .legend,
  .err {
    flex: 1;
    display: inline-flex;
    align-items: center;
    gap: 8px;
    min-width: 0;
  }
  .err {
    color: var(--ui-danger);
  }
  .cur-key {
    width: 0;
    height: 0;
    border-left: 4px solid transparent;
    border-right: 4px solid transparent;
    border-bottom: 5px solid var(--tinte-2);
  }
  .sum {
    font-size: var(--fs-wert);
    color: var(--tinte);
  }
  .sum.bad {
    color: var(--ui-danger);
  }
  .reset {
    display: inline-flex;
    padding: 4px;
    border-radius: var(--r-knopf-s);
    color: var(--tinte-2);
    transition: background-color var(--p-dauer-bedien) var(--p-kurve-aus), color var(--p-dauer-bedien) var(--p-kurve-aus);
  }
  @media (hover: hover) and (pointer: fine) {
  .reset:hover {
    background: var(--hover);
    color: var(--tinte);
  }
}
  .reset:focus-visible {
    outline: 2px solid var(--fokus);
    outline-offset: 2px;
  }
</style>
