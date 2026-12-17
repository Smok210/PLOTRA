<script lang="ts">
  // Entscheidungsvorlage, Blätter „Nachbarschaft“ und „Belange“ (Dok. 75 §4.4). Eine Grafik bzw. acht Kennwerte je Blatt,
  // keine Fließtexte (Blattregeln Dok. 61). Die Werte kommen aus Statistik, Standort-Plan und Eignung; das Blatt wertet nicht.
  import { CONCERN_LIMITS, storeyBars, type Concern, type ConcernKey } from '../lib/workspace/bplanSheet';
  import type { Surroundings } from '../lib/workspace/bplanCompare';
  import { roman } from '../lib/workspace/bplanForm';
  import { formatNumber } from '../lib/util/math';
  import { t } from '../lib/i18n/index.svelte';

  interface Props {
    kind: 'neighbours' | 'concerns';
    around?: Surroundings | null;
    designStoreys?: number;
    designHeight?: number;
    setbackLine?: string;
    list?: Concern[];
    /** Entscheidungsvorlage auf einem Blatt (Bericht 17.12.2026): nur das Diagramm bzw. die Belange als kleine Liste */
    compact?: boolean;
  }
  let { kind, around = null, designStoreys, designHeight, setbackLine = '', list = [], compact = false }: Props = $props();

  const bars = $derived(storeyBars(around?.levels ?? [], designStoreys));
  const peak = $derived(Math.max(1, ...bars.map((b) => b.count)));

  const LABEL: Record<ConcernKey, () => string> = {
    noise: () => t('Noise'),
    transit: () => t('Public transport'),
    stop: () => t('Nearest stop'),
    school: () => t('Primary school'),
    kita: () => t('Day care'),
    supply: () => t('Supermarket'),
    mix: () => t('Family apartments'),
    parking: () => t('Parking spots'),
  };
  const UNIT: Record<ConcernKey, () => string> = {
    noise: () => 'dB',
    transit: () => t('dep./h'),
    stop: () => t('min on foot'),
    school: () => t('min on foot'),
    kita: () => t('min on foot'),
    supply: () => t('min on foot'),
    mix: () => '%',
    parking: () => '',
  };
  function value(c: Concern): string {
    if (c.value === null) return '–';
    if (c.key === 'mix') return formatNumber(c.value * 100, 0);
    if (c.key === 'noise') return `${c.below ? '< ' : ''}${formatNumber(c.value, 0)}`;
    return formatNumber(c.value, 0);
  }
  function sub(c: Concern): string {
    const L = CONCERN_LIMITS;
    if (c.value === null) return t('not determined');
    switch (c.key) {
      case 'noise':
        return c.below ? t('below the mapping threshold') : t('Lden at the plot; look closer from {n} dB', { n: L.noiseLden });
      case 'transit':
        return t('departures per hour nearby; look closer below {n}', { n: L.transitPerHour });
      case 'stop':
        return t('look closer above {n} min', { n: L.stopMin });
      case 'school':
        return t('look closer above {n} min', { n: L.schoolMin });
      case 'kita':
        return t('look closer above {n} min', { n: L.kitaMin });
      case 'supply':
        return t('look closer above {n} min', { n: L.supplyMin });
      case 'mix':
        return t('apartments with three or more rooms');
      case 'parking':
        return c.extra === undefined ? t('no demand calculated') : t('demand {n}', { n: formatNumber(c.extra, 0) });
    }
  }
</script>

{#if kind === 'neighbours'}
  <div class="nb" class:compact data-testid="report-bplan-neighbours">
    <section class="nb-main">
      <h3>{t('Storeys in the surroundings')}<span>{around ? t('{n} buildings in the block and across the street, {l} with a storey count.', { n: around.count, l: around.withLevels }) : ''}</span></h3>
      {#if bars.length}
        <div class="hist" role="img" aria-label={t('Storeys in the surroundings')}>
          {#each bars as b (b.storeys)}
            <div class="col" class:design={b.design}>
              <span class="n">{b.count || ''}</span>
              <i class="bar" class:zero={!b.count} style:height={`${(b.count / peak) * 100}%`}></i>
              {#if b.design}<i class="tag">{t('Design')}</i>{/if}
              <span class="x">{roman(b.storeys)}</span>
            </div>
          {/each}
        </div>
        <p class="axis">{t('Full storeys')} · {t('number of buildings above each bar')}</p>
      {:else}
        <p class="empty">{t('No storey counts known for the surroundings')}</p>
      {/if}
    </section>
    {#if !compact}
    <section class="nb-side">
      <div class="fig">
        <span class="k">{t('Design')}</span>
        <span class="v">{designStoreys === undefined ? '–' : roman(designStoreys)}</span>
        <span class="s">{designHeight === undefined ? '' : t('{h} m building height', { h: formatNumber(designHeight, 1) })}</span>
      </div>
      <div class="fig">
        <span class="k">{t('Surroundings')}</span>
        <span class="v">{around?.storeysMin === undefined ? '–' : around.storeysMin === around.storeysMax ? roman(around.storeysMax ?? 0) : `${roman(around.storeysMin)}–${roman(around.storeysMax ?? 0)}`}</span>
        <span class="s">{around?.footprintMax === undefined ? '' : t('footprints up to {a} m²', { a: formatNumber(around.footprintMax, 0) })}</span>
      </div>
      <div class="fig">
        <span class="k">{t('Setback areas')}</span>
        <span class="line">{setbackLine}</span>
      </div>
      <p class="ref">{t('Storey counts from OpenStreetMap; buildings without a count are missing in the chart. Sunlight on neighbouring buildings is not calculated on this sheet.')}</p>
    </section>
    {/if}
  </div>
{:else}
  <div class="cn" class:compact data-testid="report-bplan-concerns">
    <section class="cn-figs">
      {#each list as c (c.key)}
        <div class="fig" class:flag={c.flag} class:missing={c.value === null}>
          <span class="k">{LABEL[c.key]()}</span>
          <span class="v">{value(c)}{#if c.value !== null && UNIT[c.key]()}<small>{UNIT[c.key]()}</small>{/if}</span>
          {#if !compact || c.flag}<span class="s">{sub(c)}</span>{/if}
        </div>
      {/each}
    </section>
    {#if !compact}<p class="ref">{t('Guide values of PLOTRA for a closer look, not limits. Walking times along the path network at 4.8 km/h; noise and public transport from the suitability profile.')}</p>{/if}
  </div>
{/if}

<style>
  .nb {
    flex: 1;
    min-width: 0;
    display: flex;
    gap: 64px;
    padding-top: 16px;
  }
  .nb-main {
    flex: 1;
    min-width: 0;
    display: flex;
    flex-direction: column;
  }
  h3 {
    margin: 0 0 16px;
    display: flex;
    align-items: baseline;
    gap: 12px;
    font-size: var(--p-schrift-15);
    font-weight: var(--p-gewicht-betont);
    color: var(--ui-text);
  }
  h3 span {
    font-weight: var(--p-gewicht-normal);
    font-size: var(--p-schrift-13);
    color: var(--ui-text-2);
  }
  .hist {
    flex: 1;
    min-height: 260px;
    max-height: 420px;
    display: flex;
    align-items: stretch;
    justify-content: center;
    gap: 16px;
    padding-top: 40px;
    border-bottom: 1px solid var(--ui-line-strong);
  }
  .col {
    position: relative;
    flex: 1;
    max-width: 110px;
    display: flex;
    flex-direction: column;
    justify-content: flex-end;
    align-items: center;
  }
  .n {
    font: var(--p-gewicht-betont) var(--p-schrift-15)/var(--p-zeile-klein) var(--font-family-mono);
    color: var(--ui-text-2);
  }
  .bar {
    width: 100%;
    min-height: 2px;
    border-radius: var(--r-balken);
    background: var(--grey-300, var(--fog-50));
  }
  .col:not(.design) .bar.zero {
    min-height: 0;
    height: 0 !important;
  }
  .col.design .bar {
    background: var(--v-300, var(--fog-100));
    min-height: 6px;
  }
  .tag {
    position: absolute;
    top: -30px;
    font-style: normal;
    font-size: var(--p-schrift-13);
    font-weight: var(--p-gewicht-betont);
    color: var(--tinte);
    white-space: nowrap;
  }
  /* Marke über der Säule statt einer Linie durch Zahl und Balken (Bericht 17.12.2026: „1“ lag auf der Linie) */
  .col.design::before {
    content: '';
    position: absolute;
    top: -12px;
    height: 8px;
    width: 2px;
    background: var(--tinte);
    opacity: 0.25;
  }
  .x {
    position: absolute;
    bottom: -28px;
    font: var(--p-gewicht-betont) var(--p-schrift-15)/1 var(--font-family-mono);
    color: var(--tinte);
  }
  .axis {
    margin: 40px 0 0;
    font-size: var(--p-schrift-13);
    color: var(--ui-text-2);
  }
  .empty {
    margin: 0;
    font-size: var(--p-schrift-16);
    color: var(--ui-text-2);
  }
  .nb-side {
    width: 460px;
    flex-shrink: 0;
    display: flex;
    flex-direction: column;
    gap: 32px;
  }
  .fig {
    display: flex;
    flex-direction: column;
    gap: 6px;
    padding-left: 16px;
    border-left: 2px solid var(--grey-300, var(--fog-50));
  }
  .fig.flag {
    border-left-color: var(--ui-warn-line);
  }
  .k {
    font-size: var(--p-schrift-15);
    color: var(--ui-text-2);
  }
  .v {
    font: var(--p-gewicht-betont) var(--p-schrift-48)/1 var(--font-family-mono);
    letter-spacing: -0.03em;
    color: var(--tinte);
  }
  .v small {
    margin-left: 8px;
    font: var(--p-gewicht-normal) var(--p-schrift-16)/1 var(--font-family-sans, inherit);
    letter-spacing: 0;
    color: var(--ui-text-2);
  }
  .fig.missing .v {
    color: var(--grey-400, var(--fog-100));
  }
  .s {
    font-size: var(--p-schrift-13);
    line-height: var(--p-zeile-klein);
    color: var(--ui-text-2);
  }
  .line {
    font-size: var(--p-schrift-18);
    font-weight: var(--p-gewicht-betont);
    line-height: var(--p-zeile-ui);
    color: var(--tinte);
  }
  .ref {
    margin: auto 0 0;
    font-size: var(--p-schrift-13);
    line-height: var(--p-zeile-klein);
    color: var(--ui-text-2);
  }
  .cn {
    flex: 1;
    min-width: 0;
    display: flex;
    flex-direction: column;
    padding-top: 24px;
  }
  .cn-figs {
    display: grid;
    grid-template-columns: repeat(4, 1fr);
    column-gap: 48px;
    row-gap: 48px;
  }
  /* kompakt (Entscheidungsvorlage auf einem Blatt): zwei Spalten, kleinere Zahlen, Erläuterung nur bei auffälligen Werten */
  .cn.compact {
    flex: none;
    padding-top: 0;
  }
  .cn.compact .cn-figs {
    grid-template-columns: 1fr 1fr;
    column-gap: 32px;
    row-gap: 20px;
  }
  .cn.compact .fig {
    gap: 2px;
    padding-left: 12px;
  }
  .cn.compact .k {
    font-size: var(--p-schrift-13);
  }
  .cn.compact .v {
    font-size: var(--p-schrift-28, 28px);
  }
  .cn.compact .v small {
    font-size: var(--p-schrift-13);
    margin-left: 6px;
  }
  .nb.compact {
    flex: 1;
    min-height: 0;
    padding-top: 0;
  }
  .nb.compact .hist {
    min-height: 180px;
    max-height: 260px;
  }
  .nb.compact .axis {
    margin-top: 36px;
  }
</style>
