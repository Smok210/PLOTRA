<script lang="ts">
  // Berichtsblatt „Solar“ (Dok. 129 §6; neu 17.12.2026 nach Solar Stufe 4, Nutzer: „mit PV-Modulen“): links groß der Belegungsplan
  // mit jedem Modul in der Farbe seines Ertrags, rechts Leistung, Ertrag je Monat, Solarpflicht, Wirtschaftlichkeit als Kacheln und
  // Förderung in einer Zeile. Die Dachflächentabelle entfällt, der Plan zeigt dasselbe.
  import Icon from '../components/ui/Icon.svelte';
  import { formatNumber } from '../lib/util/math';
  import { intlLocale, t } from '../lib/i18n/index.svelte';
  import type { SolarResult } from '../lib/workspace/solar';
  import type { SolarLaw } from '../lib/workspace/solarLaw';
  import type { SolarEconomics } from '../lib/workspace/solarEconomics';
  import { SOLAR_TARIFFS } from '../lib/workspace/solarTariffs';
  import { yieldColor } from '../lib/scene/solarOverlay';
  import { solarPlanSVG } from '../lib/workspace/solarPlan';
  import { YIELD_SCALE } from '../lib/workspace/solarYield';
  import { SUN_PALETTE } from '../lib/scene/sunAnalysis';
  import { PAL } from '../lib/palette.gen';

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
  const maxMonth = $derived(monthly ? Math.max(1, ...monthly) : 1);
  const mwh = (v: number) => formatNumber(v / 1000, v < 100_000 ? 1 : 0);
  /** Belegungsplan; ohne Ertrag (nur Leistung) Module einheitlich dunkel */
  const plan = $derived(
    solarPlanSVG(result, (kwh) => (kwh === null ? PAL.graphite75 : `#${yieldColor(kwh).getHexString()}`), {
      roof: PAL.fog25,
      roofLine: PAL.graphite25,
      usedLine: PAL.graphite100,
      moduleLine: PAL.white,
      ink: PAL.graphite100
    })
  );
  const hasYield = $derived(result.used.some((u) => u.face.kwh !== undefined));
  const scale = `linear-gradient(90deg, ${SUN_PALETTE.join(', ')})`;
  /** Ost-West und Süd: Aufständerung auf Flachdächern; geneigte Dächer dachparallel */
  const flatShare = $derived(result.count ? result.used.filter((u) => u.face.kind === 'flat').reduce((s, u) => s + u.modules.length, 0) / result.count : 0);
</script>

<div class="p-body so" data-testid="report-solar">
  <section class="so-plan">
    <figure class="plan" aria-label={t('Module layout')}>
      {#if plan}{@html plan}{/if}
    </figure>
    <div class="legend">
      {#if hasYield}
        <span class="lg-scale">
          <span class="lg-t">{t('Yield per module')}</span>
          <span class="lg-bar"><i style:background={scale}></i><span class="lg-ends"><span>{YIELD_SCALE[0]}</span><span>{YIELD_SCALE[1]} kWh/kWp</span></span></span>
        </span>
      {/if}
      <span class="lg-i"><i class="roof" style:background={PAL.fog25} style:border-color={PAL.graphite25}></i>{t('Roof without modules')}</span>
      <span class="lg-i"><i class="used" style:background={PAL.fog25} style:border-color={PAL.graphite100}></i>{t('Covered roof face')}</span>
      <span class="lg-i muted">{t('{n} of {m} roof faces', { n: result.used.length, m: result.faces.filter((f) => f.kind !== 'terrace').length })} · {result.wp} Wp{#if flatShare > 0.5} · {t('flat roofs elevated')}{/if}</span>
    </div>
  </section>
  <aside class="so-side">
    <div class="kpis">
      <div class="kpi">
        <span class="k">{t('Peak output')}</span>
        <span class="v">{formatNumber(Math.round(result.kwp), 0)}<small>kWp</small></span>
      </div>
      <div class="kpi">
        <span class="k">{t('Modules')}</span>
        <span class="v">{formatNumber(result.count, 0)}</span>
      </div>
      {#if result.kwhYear !== null}
        <div class="kpi">
          <span class="k">{t('Yield per year')}{#if approx}<span class="tag">{t('Approximation')}</span>{/if}</span>
          <span class="v">{mwh(result.kwhYear)}<small>MWh</small></span>
        </div>
        <div class="kpi">
          <span class="k">{t('Specific yield')}</span>
          <span class="v">{formatNumber(Math.round(result.specific ?? 0), 0)}<small>kWh/kWp</small></span>
        </div>
      {/if}
    </div>
    {#if monthly}
      <section class="blk">
        <h3>{t('Yield per month')}<span class="aside">MWh</span></h3>
        <div class="months" role="img" aria-label={t('Yield per month')}>
          {#each monthly as m, i (i)}
            <div class="mo" title={`${MONTHS[i]}: ${formatNumber(m / 1000, 1)} MWh`}>
              <i style:height="{(m / maxMonth) * 100}%" style:background={PAL.sun4}></i>
              <span class="mo-l">{MONTHS[i]!.slice(0, 1)}</span>
            </div>
          {/each}
        </div>
      </section>
    {/if}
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
        <div class="tiles">
          <div class="tile"><span class="k">{t('Return')}</span><span class="v">{econ.irr === null ? '–' : formatNumber(econ.irr * 100, 1)}<small>%</small></span></div>
          <div class="tile"><span class="k">{t('Payback')}</span><span class="v">{econ.payback === null ? '–' : formatNumber(econ.payback, 0)}<small>{t('years')}</small></span></div>
          <div class="tile"><span class="k">{t('Electricity cost')}</span><span class="v">{formatNumber(econ.lcoeCt, 1)}<small>ct/kWh</small></span></div>
          <div class="tile"><span class="k">{t('CO₂ avoided')}</span><span class="v">{formatNumber(econ.co2, econ.co2 < 10 ? 1 : 0)}<small>t/{t('year')}</small></span></div>
        </div>
        <p class="hint">{t('Investment')} {eur(econ.investment)} · {t('Revenue')} {eur(econ.revenue)} / {t('year')} · {t('Operating costs')} {eur(econ.operating)} / {t('year')}</p>
      </section>
    {/if}
    <p class="hint foot">
      {#if shadeLoss !== null}{t('Shading by buildings and surroundings costs {p} of the yield.', { p: pct(shadeLoss) })} {/if}
      {t('Funding')} ({t('As of {date}', { date: SOLAR_TARIFFS.stand })}): {SOLAR_TARIFFS.programs.map((p) => p.name).join(', ')}.
      {t('Guide values from the model; they do not replace specialist planning.')} {t('Yield: PVGIS © European Union.')}
    </p>
  </aside>
</div>

<style>
  .so {
    flex: 1;
    min-height: 0;
    display: flex;
    gap: 48px;
    padding: 8px 0 4px;
  }
  .so-plan {
    flex: 1;
    min-width: 0;
    display: flex;
    flex-direction: column;
    gap: 12px;
  }
  .plan {
    flex: 1;
    min-height: 0;
    margin: 0;
  }
  .plan :global(svg) {
    display: block;
    width: 100%;
    height: 100%;
  }
  .legend {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 8px 24px;
    font-size: var(--p-schrift-12);
    color: var(--ui-text-2);
  }
  .lg-scale {
    display: inline-flex;
    align-items: center;
    gap: 10px;
  }
  .lg-bar {
    display: flex;
    flex-direction: column;
    gap: 2px;
    width: 150px;
  }
  .lg-bar i {
    display: block;
    height: 8px;
    border-radius: 2px;
  }
  .lg-ends {
    display: flex;
    justify-content: space-between;
    font-size: var(--p-schrift-11);
    font-variant-numeric: tabular-nums;
  }
  .lg-i {
    display: inline-flex;
    align-items: center;
    gap: 6px;
  }
  .lg-i i {
    width: 14px;
    height: 10px;
    border-radius: 2px;
    border: 1px solid;
  }
  .lg-i i.used {
    border-width: 1.5px;
  }
  .lg-i.muted {
    color: var(--ui-text-3);
  }
  .so-side {
    width: 400px;
    flex-shrink: 0;
    display: flex;
    flex-direction: column;
    gap: 22px;
  }
  .kpis {
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: 18px 24px;
  }
  .kpi,
  .tile {
    display: flex;
    flex-direction: column;
    gap: 2px;
  }
  .k {
    display: flex;
    align-items: center;
    gap: 6px;
    font-size: var(--p-schrift-13);
    color: var(--ui-text-2);
  }
  .v {
    font-size: var(--p-schrift-32);
    font-weight: var(--p-gewicht-betont);
    line-height: 1.1;
    font-family: var(--font-family-num);
    font-variant-numeric: tabular-nums;
    letter-spacing: -0.02em;
  }
  .v small {
    font-size: var(--p-schrift-13);
    font-weight: var(--p-gewicht-betont);
    color: var(--ui-text-2);
    margin-left: 6px;
    letter-spacing: 0;
  }
  .tiles {
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: 14px 24px;
  }
  .tile .v {
    font-size: var(--p-schrift-24);
  }
  .tag {
    padding: 0 6px;
    border-radius: 4px;
    background: var(--ui-warn-soft);
    color: var(--ui-warn-text);
    font-size: var(--p-schrift-11);
  }
  .blk {
    display: flex;
    flex-direction: column;
    gap: 10px;
    padding-top: 14px;
    border-top: 1px solid var(--ui-line);
  }
  h3 {
    display: flex;
    align-items: baseline;
    margin: 0;
    font-size: var(--p-schrift-15);
    font-weight: var(--p-gewicht-betont);
  }
  h3 .aside {
    margin-left: auto;
    font-size: var(--p-schrift-12);
    font-weight: var(--p-gewicht-normal);
    color: var(--ui-text-2);
  }
  .months {
    display: grid;
    grid-template-columns: repeat(12, 1fr);
    gap: 5px;
    height: 90px;
    align-items: end;
  }
  .mo {
    height: 100%;
    display: flex;
    flex-direction: column;
    justify-content: flex-end;
    gap: 3px;
    text-align: center;
  }
  .mo i {
    display: block;
    border-radius: 2px 2px 0 0;
    min-height: 1px;
  }
  .mo-l {
    font-size: var(--p-schrift-11);
    color: var(--ui-text-2);
  }
  .duty {
    margin: 0;
    font-size: var(--p-schrift-15);
  }
  .duty.bad b {
    color: var(--ui-warn-text);
  }
  .hint {
    margin: 0;
    color: var(--ui-text-2);
    font-size: var(--p-schrift-12);
    line-height: var(--p-zeile-klein);
  }
  .hint.foot {
    margin-top: auto;
    font-size: var(--p-schrift-11);
  }
</style>
