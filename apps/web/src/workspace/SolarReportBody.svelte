<script lang="ts">
  // Berichtsblatt „Solar“ (Dok. 129 §6, Stufe 3): links Leistung, Ertrag je Monat und die belegten Dachflächen, rechts Solarpflicht,
  // Wirtschaftlichkeit (Erlös, Investition, Amortisation) und Förderung mit Stand. Die Monatskurve gibt es nur hier (nicht im Panel).
  import Icon from '../components/ui/Icon.svelte';
  import { formatNumber } from '../lib/util/math';
  import { intlLocale, t } from '../lib/i18n/index.svelte';
  import type { SolarResult } from '../lib/workspace/solar';
  import type { SolarLaw } from '../lib/workspace/solarLaw';
  import type { SolarEconomics } from '../lib/workspace/solarEconomics';
  import { SOLAR_TARIFFS } from '../lib/workspace/solarTariffs';
  import { yieldColor } from '../lib/scene/solarOverlay';

  let {
    result,
    law,
    econ,
    monthly,
    approx,
    shadeLoss,
    labelOf,
    land
  }: {
    result: SolarResult;
    law: SolarLaw;
    econ: SolarEconomics | null;
    monthly: number[] | null;
    approx: boolean;
    shadeLoss: number | null;
    labelOf: (buildingId: string) => string;
    /** Bundesland (null: nicht gesetzt, Pflicht nicht geprüft) */
    land: string | null;
  } = $props();

  /** Monatsnamen kurz in der UI-Sprache */
  const MONTHS = $derived(Array.from({ length: 12 }, (_, i) => new Date(2026, i, 15).toLocaleDateString(intlLocale(), { month: 'short' })));
  const pct = (v: number) => `${formatNumber(Math.round(v * 100), 0)} %`;
  const eur = (v: number) => `${formatNumber(Math.round(v / 100) * 100, 0)} €`;
  const dir = (az: number) => ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'][Math.round((((az % 360) + 360) % 360) / 45) % 8]!;
  const ROWS = 9;
  const rows = $derived([...result.used].sort((a, b) => b.kwp - a.kwp));
  const maxMonth = $derived(monthly ? Math.max(1, ...monthly) : 1);
  const mwh = (v: number) => formatNumber(v / 1000, v < 100_000 ? 1 : 0);
</script>

<div class="p-body so" data-testid="report-solar">
  <section class="so-main">
    <div class="heroes">
      <div class="hero">
        <span class="hero-l"><Icon name="solar" size={20} />{t('Peak output')}</span>
        <span class="hero-v">{formatNumber(Math.round(result.kwp), 0)}<small>kWp</small></span>
        <span class="hero-l">{t('{n} modules', { n: formatNumber(result.count, 0) })} · {result.wp} Wp</span>
      </div>
      {#if result.kwhYear !== null}
        <div class="hero">
          <span class="hero-l">{t('Yield per year')}{#if approx}<span class="tag">{t('Approximation')}</span>{/if}</span>
          <span class="hero-v">{mwh(result.kwhYear)}<small>MWh</small></span>
        </div>
        <div class="hero">
          <span class="hero-l">{t('Specific yield')}</span>
          <span class="hero-v">{formatNumber(Math.round(result.specific ?? 0), 0)}<small>kWh/kWp</small></span>
        </div>
      {/if}
    </div>

    {#if monthly}
      <section class="blk">
        <h3>{t('Yield per month')}<span class="aside">MWh</span></h3>
        <div class="months" role="img" aria-label={t('Yield per month')}>
          {#each monthly as m, i (i)}
            <div class="mo">
              <span class="mo-v">{formatNumber(m / 1000, 1)}</span>
              <i style:height="{(m / maxMonth) * 100}%"></i>
              <span class="mo-l">{MONTHS[i]}</span>
            </div>
          {/each}
        </div>
      </section>
    {/if}

    <section class="blk">
      <h3>{t('Covered roof faces')}<span class="aside">{result.used.length} / {result.faces.filter((f) => f.kind !== 'terrace').length}</span></h3>
      <table class="tbl">
        <thead><tr><th>{t('Building')}</th><th>{t('Roof face')}</th><th class="r">{t('Modules')}</th><th class="r">kWp</th><th class="r">kWh/kWp</th></tr></thead>
        <tbody>
          {#each rows.slice(0, ROWS) as u (u.face.id)}
            <tr>
              <td>{labelOf(u.face.buildingId)}</td>
              <td>{u.face.kind === 'flat' ? t('Flat roof') : `${u.face.tilt}° ${dir(u.face.azimuth)}`}</td>
              <td class="r">{formatNumber(u.modules.length, 0)}</td>
              <td class="r">{formatNumber(u.kwp, 1)}</td>
              <td class="r"><i class="sw" style:background={`#${yieldColor(u.face.kwh ?? 0).getHexString()}`}></i>{u.face.kwh !== undefined ? formatNumber(u.face.kwh, 0) : '–'}</td>
            </tr>
          {/each}
          {#if rows.length > ROWS}<tr><td colspan="5" class="more">{t('{n} more', { n: rows.length - ROWS })}</td></tr>{/if}
        </tbody>
      </table>
      <p class="hint">
        {t('Roof area {a} m², suitable {b} m².', { a: formatNumber(Math.round(result.grossRoof), 0), b: formatNumber(Math.round(result.suitableRoof), 0) })}
        {#if shadeLoss !== null}{t('Shading by buildings and surroundings costs {p} of the yield.', { p: pct(shadeLoss) })}{/if}
      </p>
    </section>
  </section>

  <aside class="so-side">
    <section class="blk">
      <h3>{t('Solar obligation')}{#if law.law}<span class="aside">{law.law}</span>{/if}</h3>
      {#if result.duty}
        <p class="duty" class:bad={!result.duty.ok}>
          <b>{result.duty.ok ? t('Met') : t('Not met')}</b>
          {#if result.duty.quota}· {t('{a} of {b} of the roof area', { a: pct(result.duty.basisArea ? result.duty.achieved / result.duty.basisArea : 0), b: pct(result.duty.share) })}{/if}
        </p>
      {:else}
        <p class="hint">{!land ? t('No federal state set – no solar obligation checked.') : law.residential === 'none' && !law.scopes.length ? t('No solar obligation for new buildings in this state.') : t('The obligation does not apply to these buildings.')}</p>
      {/if}
    </section>

    {#if econ}
      <section class="blk">
        <h3>{t('Economics')}<span class="aside">{econ.mode === 'tenant' ? t('Tenant electricity') : t('Feed-in')}</span></h3>
        <table class="tbl">
          <tbody>
            <tr><td class="k">{t('Revenue')}</td><td class="r">{eur(econ.revenue)} / {t('year')}</td></tr>
            <tr><td class="k">{t('Operating costs')}</td><td class="r">{eur(econ.operating)} / {t('year')}</td></tr>
            <tr><td class="k">{t('Investment')}</td><td class="r">{eur(econ.investment)}</td></tr>
            <tr><td class="k">{t('Payback')}</td><td class="r">{econ.payback === null ? '–' : t('{n} years', { n: formatNumber(econ.payback, 0) })}</td></tr>
            <tr><td class="k">{t('Return')}</td><td class="r">{econ.irr === null ? '–' : `${formatNumber(econ.irr * 100, 1)} %`}</td></tr>
            <tr><td class="k">{t('Electricity cost')}</td><td class="r">{formatNumber(econ.lcoeCt, 1)} ct/kWh</td></tr>
            <tr><td class="k">{t('CO₂ avoided')}</td><td class="r">{formatNumber(econ.co2, econ.co2 < 10 ? 1 : 0)} t / {t('year')}</td></tr>
          </tbody>
        </table>
        <p class="hint">{econ.lines.map((l) => t(l.text, l.params)).join(' ')}</p>
      </section>
    {/if}

    <section class="blk">
      <h3>{t('Funding')}<span class="aside">{t('As of {date}', { date: SOLAR_TARIFFS.stand })}</span></h3>
      <ul class="prog">
        {#each SOLAR_TARIFFS.programs as p (p.name)}
          <li><b>{p.name}</b> <span>{t(p.note)}</span></li>
        {/each}
        <li><span>{t(SOLAR_TARIFFS.next)}</span></li>
      </ul>
      <p class="hint">{t('Guide values from the model; they do not replace specialist planning.')} {t('Yield: PVGIS © European Union.')}</p>
    </section>
  </aside>
</div>

<style>
  .so {
    flex: 1;
    min-height: 0;
    display: flex;
    gap: 32px;
    padding: 16px 0 12px;
  }
  .so-main {
    flex: 1;
    min-width: 0;
    display: flex;
    flex-direction: column;
    gap: 24px;
  }
  .so-side {
    width: 360px;
    flex-shrink: 0;
    display: flex;
    flex-direction: column;
    gap: 24px;
  }
  .so-side > .blk {
    padding-top: 16px;
    border-top: 1px solid var(--ui-line);
  }
  .heroes {
    display: flex;
    gap: 40px;
    flex-wrap: wrap;
  }
  h3 {
    margin: 0;
    font-size: var(--p-schrift-16);
    font-weight: var(--p-gewicht-betont);
    display: flex;
    align-items: baseline;
    gap: 8px;
  }
  .aside {
    font-size: var(--p-schrift-13);
    font-weight: var(--p-gewicht-betont);
    color: var(--ui-text-2);
  }
  .hero {
    display: flex;
    flex-direction: column;
    gap: 2px;
  }
  .hero-l {
    display: inline-flex;
    align-items: center;
    gap: 8px;
    color: var(--ui-text-2);
    font-size: var(--p-schrift-15);
  }
  .hero-v {
    font-size: var(--p-schrift-48);
    font-weight: var(--p-gewicht-betont);
    line-height: var(--p-zeile-titel);
    font-family: var(--font-family-num);
    font-variant-numeric: tabular-nums;
    letter-spacing: -0.02em;
  }
  .hero-v small {
    font-size: 0.42em;
    font-weight: var(--p-gewicht-betont);
    color: var(--ui-text-2);
    margin-left: 0.3em;
  }
  .tag {
    padding: 0 6px;
    border-radius: 4px;
    background: var(--ui-warn-soft);
    color: var(--ui-warn-text);
    font-size: var(--p-schrift-12);
  }
  .blk {
    display: flex;
    flex-direction: column;
    gap: 12px;
  }
  .months {
    display: grid;
    grid-template-columns: repeat(12, 1fr);
    gap: 6px;
    height: 150px;
    align-items: end;
  }
  .mo {
    height: 100%;
    display: flex;
    flex-direction: column;
    justify-content: flex-end;
    align-items: stretch;
    gap: 4px;
    text-align: center;
  }
  .mo i {
    display: block;
    background: var(--graphite-75, #6f7476);
    border-radius: 2px 2px 0 0;
    min-height: 1px;
  }
  .mo-v,
  .mo-l {
    font-size: var(--p-schrift-11);
    color: var(--ui-text-2);
    font-variant-numeric: tabular-nums;
  }
  .tbl {
    width: 100%;
    border-collapse: collapse;
    font-size: var(--p-schrift-13);
  }
  .tbl th,
  .tbl td {
    padding: 4px 12px 4px 0;
    border-bottom: 1px solid var(--ui-line);
    text-align: left;
    vertical-align: top;
    font-weight: var(--p-gewicht-betont);
    line-height: var(--p-zeile-ui);
  }
  .tbl th {
    color: var(--ui-text-2);
  }
  .tbl td.k {
    white-space: nowrap;
  }
  .r {
    text-align: right !important;
    font-variant-numeric: tabular-nums;
    white-space: nowrap;
  }
  .sw {
    display: inline-block;
    width: 8px;
    height: 8px;
    margin-right: 6px;
    border-radius: 2px;
  }
  .more {
    color: var(--ui-text-2);
  }
  .duty {
    margin: 0;
    font-size: var(--p-schrift-15);
  }
  .duty.bad b {
    color: var(--ui-warn-text);
  }
  .prog {
    margin: 0;
    padding: 0;
    list-style: none;
    display: grid;
    gap: 6px;
    font-size: var(--p-schrift-13);
  }
  .prog span {
    color: var(--ui-text-2);
  }
  .hint {
    margin: 0;
    color: var(--ui-text-2);
    font-size: var(--p-schrift-13);
    line-height: var(--p-zeile-klein);
  }
</style>
