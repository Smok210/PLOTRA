<script lang="ts">
  // Übersicht in Auswerten je Arbeitsmodus (Dok. 61 §5.2 „Rechte Spalte in Auswerten“, Stufe 3) – erster Reiter des Schritts.
  // Entwicklung: Eignung (Note bzw. „gesperrt“, Sprung in den Reiter Eignung) · Fläche und Ertrag · Markt kurz.
  // Städtebau: Dichte (WE/ha, EW/ha) · GRZ/GFZ gegen Ziel · Freifläche und Grün · ÖPNV-Takt · Lärm.
  // Keine neue Rechnung: Kennzahlen der Variante (ws.stats), Ziele des Generators (siteTargets) und Eignung/Markt
  // (suitability-Speicher, gleiche Daten wie Reiter Eignung). Die volle Tiefe bleibt in „Kennzahlen“ und im Schritt Standort.
  import Button from '../../components/ui/Button.svelte';
  import { getWorkspace } from '../../lib/workspace/context';
  import { siteMap } from '../../lib/workspace/siteMap.svelte';
  import { suitability } from '../../lib/workspace/suitability.svelte';
  import { blockText, criterionValue, marketCompare, marketLabel, marketPlain, marketUnit, marketValue, profileLabel } from '../../lib/workspace/suitabilityText';
  import type { CriterionId, MarketFigureId, SuitabilityCriterion } from '../../lib/workspace/suitabilityTypes';
  import { siteTargets } from '../../lib/workspace/report';
  import { densityFigures } from '../../lib/modes/density';
  import type { ReviewSection } from '../../lib/modes/presets';
  import { formatNumber } from '../../lib/util/math';
  import { bplan } from '../../lib/workspace/bplan.svelte';
  import { consentDeadline } from '../../lib/workspace/bplanScenario';
  import { intlLocale } from '../../lib/i18n/index.svelte';
  import { t } from '../../lib/i18n/index.svelte';

  let { sections }: { sections: ReviewSection[] } = $props();
  const ws = getWorkspace();

  // Eignung und Markt brauchen den Speicher des Reiters Eignung (rechnet im Hintergrund, wenn nötig)
  const needsSuitability = $derived(sections.some((s) => s === 'suitability' || s === 'market' || s === 'openSpace' || s === 'transit' || s === 'noise'));
  $effect(() => {
    if (needsSuitability && ws.projectId && !ws.shareToken) suitability.open(ws.projectId, ws.evaluationId || null, !ws.readOnly);
  });

  // Prüfung: Zustimmung der Gemeinde (Steckbrief des Bebauungsplans)
  $effect(() => {
    if (sections.includes('consent') && ws.projectId) bplan.open(ws.projectId);
  });
  const consent = $derived(bplan.record?.consent);
  const deadline = $derived(consent?.requestedAt ? consentDeadline(consent.requestedAt, consent.participationDays ?? 0) : null);
  const longDate = (isoDay: string) => new Date(`${isoDay}T12:00:00`).toLocaleDateString(intlLocale(), { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });

  const s = $derived(ws.stats);
  const d = $derived(densityFigures(s));
  const targets = $derived(siteTargets(ws.objects, ws.savedZoneInputs));
  const has = $derived(s.quantities.numberOfBuildings > 0);
  const data = $derived(suitability.data);
  const profile = $derived(suitability.profile);
  /** Kriterium aus irgendeinem Profil (Messwerte sind je Profil gleich, nur Gewichte unterscheiden sich) */
  function crit(id: CriterionId): SuitabilityCriterion | undefined {
    for (const p of Object.values(data?.profiles ?? {})) {
      const c = p?.subAreas.flatMap((a) => a.criteria).find((x) => x.id === id);
      if (c) return c;
    }
    return undefined;
  }
  const fig = (id: MarketFigureId) => data?.market?.figures.find((f) => f.id === id);
  const suitState = $derived(suitability.status === 'loading' || suitability.status === 'running' || data?.status === 'running' ? 'busy' : data?.status === 'unavailable' ? 'none' : data ? 'ready' : 'idle');

  const n0 = (v: number | null | undefined) => (v === null || v === undefined || !Number.isFinite(v) ? '–' : formatNumber(v, 0));
  const n2 = (v: number | null | undefined) => (v === null || v === undefined || !Number.isFinite(v) ? '–' : formatNumber(v, 2));
  const pct = (v: number | null | undefined) => (v === null || v === undefined || !Number.isFinite(v) ? '–' : `${formatNumber(v * 100, 0)} %`);
  const critText = (id: CriterionId) => {
    const c = crit(id);
    return c ? criterionValue(c) : suitState === 'busy' ? t('Calculating…') : '–';
  };

  function openSuitability() {
    siteMap.detailTab = 'suitability';
    ws.setStep('location');
  }
  function openLocation(view: 'reach' | 'layers' | 'network') {
    siteMap.view = view;
    siteMap.detailTab = 'view';
    ws.setStep('location');
  }
</script>

<div class="ov">
  {#each sections as sec (sec)}
    {#if sec === 'suitability'}
      <section class="block" data-section="suitability" aria-label={t('Suitability')}>
        <h4>{t('Suitability')}{#if profile}<span class="aside">{profileLabel(profile.id)}</span>{/if}</h4>
        {#if ws.shareToken}
          <p class="note">{t('Not available in shared views.')}</p>
        {:else if suitState === 'busy' && !profile}
          <p class="note">{t('Calculating…')}</p>
        {:else if !profile}
          <p class="note">{data?.reason === 'no-plot' ? t('Draw a site boundary to assess the site.') : t('No assessment yet.')}</p>
        {:else if profile.score !== null && !profile.blocks.length}
          <div class="score"><span class="big">{formatNumber(profile.score, 0)}</span><span class="of">/ 100</span>{#if profile.customWeights}<span class="tag">{t('adjusted weighting')}</span>{/if}</div>
        {:else}
          <p class="blocked">{blockText(profile.blocks)}</p>
        {/if}
        <Button size="small" variant="ghost" icon="arrow-right" onclick={openSuitability}>{t('Open suitability')}</Button>
      </section>
    {:else if sec === 'yield'}
      <section class="block" data-section="yield" aria-label={t('Area and yield')}>
        <h4>{t('Area and yield')}</h4>
        {#if !has}
          <p class="note">{t('No buildings yet.')}</p>
        {:else}
          <dl>
            <div class="kz"><dt title={t('Sum of the unit areas from the unit plans – an approximation, not a calculation after WoFlV.')}>{t('Living area (approx.)')}</dt><dd>{n0(d.livingArea)}<span class="u">m²</span></dd></div>
            <div class="kz"><dt title={t('Apartments')}>{t('Apartments')}</dt><dd>{n0(d.units)}</dd>{#if d.units}<dd class="sub">{t('avg. {a} m²', { a: n0(s.areas.averageUnitSize) })}</dd>{/if}</div>
            <div class="kz"><dt>BGF</dt><dd>{n0(s.areas.grossFloorArea)}<span class="u">m²</span></dd>{#if s.ratios.floorAreaRatio !== undefined}<dd class="sub">GFZ {n2(s.ratios.floorAreaRatio)}{#if targets} · {t('target')} {n2(targets.far)}{/if}</dd>{/if}</div>
          </dl>
        {/if}
      </section>
    {:else if sec === 'market'}
      {@const lv = fig('land_value')}
      {@const rent = fig('rent')}
      {@const offer = fig('offer_rent')}
      {@const cityRent = rent ? (marketCompare(rent, 'municipality') ?? marketCompare(rent, 'district')) : undefined}
      <section class="block" data-section="market" aria-label={t('Market')}>
        <h4>{t('Market')}</h4>
        {#if !data?.market}
          <p class="note">{suitState === 'busy' ? t('Calculating…') : t('No market figures yet.')}</p>
        {:else}
          <dl>
            <div class="kz"><dt title={t('Standard land value')}>{t('Standard land value')}</dt><dd>{lv ? marketValue(lv) : '–'}</dd></div>
            <div class="kz"><dt title={t('Rent, city')}>{t('Rent, city')}</dt><dd>{#if rent && cityRent !== undefined}{marketPlain(rent, cityRent)}<span class="u">{marketUnit(rent)}</span>{:else if offer && offer.value !== null}{marketPlain(offer, offer.value)}<span class="u">{marketUnit(offer)}</span>{:else}–{/if}</dd>
              {#if !(rent && cityRent !== undefined) && offer && offer.value !== null}<dd class="sub">{marketLabel('offer_rent')}</dd>{/if}
              {#if rent && rent.value !== null}<dd class="sub">{t('site')} {marketPlain(rent, rent.value)} {marketUnit(rent)}</dd>{/if}</div>
          </dl>
        {/if}
      </section>
    {:else if sec === 'density'}
      <section class="block" data-section="density" aria-label={t('Density')}>
        <h4>{t('Density')}{#if d.areaHa !== null}<span class="aside">{formatNumber(d.areaHa, 2)} ha</span>{/if}</h4>
        {#if d.areaHa === null}
          <p class="note">{t('Draw a site boundary to see the ratios and the use of the plot.')}</p>
        {:else}
          <dl>
            <div class="kz"><dt title={t('Homes per ha')}>{t('Homes per ha')}</dt><dd>{n0(d.unitsPerHa)}<span class="u">WE/ha</span></dd></div>
            <div class="kz"><dt title={t('Estimated from the unit types (1.3–3.6 persons per unit).')}>{t('Residents per ha (est.)')}</dt><dd>{n0(d.residentsPerHa)}<span class="u">EW/ha</span></dd><dd class="sub">{t('{n} residents', { n: n0(d.residents) })}</dd></div>
          </dl>
        {/if}
      </section>
    {:else if sec === 'ratios'}
      <section class="block" data-section="ratios" aria-label={t('Use of the plot')}>
        <h4>GRZ / GFZ</h4>
        <dl>
          <div class="kz"><dt>GRZ</dt><dd>{n2(s.ratios.siteCoverageRatio)}</dd>{#if targets}<dd class="sub">{t('target')} {n2(targets.scrMin)}–{n2(targets.scrMax)}</dd>{/if}</div>
          <div class="kz"><dt>GFZ</dt><dd>{n2(s.ratios.floorAreaRatio)}</dd>{#if targets}<dd class="sub">{t('target')} {n2(targets.far)}</dd>{/if}</div>
        </dl>
      </section>
    {:else if sec === 'openSpace'}
      <section class="block" data-section="openSpace" aria-label={t('Open space and green')}>
        <h4>{t('Open space and green')}</h4>
        <dl>
          <div class="kz"><dt title={t('Open space (excluding traffic and parking)')}>{t('Open space (excluding traffic and parking)')}</dt><dd>{pct(d.openShare)}</dd></div>
          <div class="kz"><dt title={t('Green share within 500 m')}>{t('Green share within 500 m')}</dt><dd>{critText('green_share')}</dd></div>
        </dl>
        <Button size="small" variant="ghost" icon="arrow-right" onclick={() => openLocation('network')}>{t('Network & structure')}</Button>
      </section>
    {:else if sec === 'transit'}
      <section class="block" data-section="transit" aria-label={t('Public transport')}>
        <h4>{t('Public transport')}</h4>
        <dl>
          <div class="kz"><dt title={t('Departures per hour (10-min area)')}>{t('Departures per hour (10-min area)')}</dt><dd>{critText('transit_frequency')}</dd></div>
          <div class="kz"><dt title={t('Nearest stop')}>{t('Nearest stop')}</dt><dd>{critText('stop')}</dd></div>
        </dl>
      </section>
    {:else if sec === 'noise'}
      <section class="block" data-section="noise" aria-label={t('Noise')}>
        <h4>{t('Noise')}</h4>
        <dl>
          <div class="kz"><dt title={t('Lden loud / quiet side')}>{t('Lden loud / quiet side')}</dt><dd>{critText('noise_lden')}</dd></div>
          <div class="kz"><dt title={t('Lnight')}>{t('Lnight')}</dt><dd>{critText('noise_lnight')}</dd></div>
        </dl>
      </section>
    {:else if sec === 'consent'}
      <section class="block" data-section="consent" aria-label={t('Consent of the municipality')}>
        <h4>{t('Consent of the municipality')}{#if bplan.record?.planName}<span class="aside">{bplan.record.planName}</span>{/if}</h4>
        {#if deadline}
          <dl>
            <div class="kz"><dt title={t('Deadline')}>{t('Deadline')}</dt><dd>{longDate(deadline.end)}</dd></div>
          </dl>
          <p class="note" class:blocked={deadline.daysLeft < 0}>{deadline.daysLeft < 0 ? t('Deadline passed – deemed granted unless refused') : t('{n} days left', { n: deadline.daysLeft })}</p>
          {#if consent?.conditions}<p class="note">{consent.conditions}</p>{/if}
        {:else}
          <p class="note">{t('No date of receipt entered in the zoning record')}</p>
        {/if}
        {#if !ws.shareToken}<Button size="small" variant="ghost" icon="arrow-right" onclick={() => (bplan.dialogOpen = true)}>{t('Open zoning record')}</Button>{/if}
      </section>
    {/if}
  {/each}
</div>

<style>
  /* gleiche Sprache wie Kennzahlen (StatisticsPanel): Abschnitte zwischen Haarlinien, Werte rechts in Geist Mono Variable */
  .ov {
    display: flex;
    flex-direction: column;
  }
  .block {
    padding: 4px 0 12px;
    border-bottom: 1px solid var(--linie-2);
    margin-bottom: 12px;
  }
  .block:last-of-type {
    border-bottom: 0;
  }
  h4 {
    display: flex;
    align-items: baseline;
    gap: 8px;
    margin: 0 0 8px;
    font-size: var(--fs-ui);
    font-weight: var(--p-gewicht-betont);
    color: var(--tinte);
  }
  .aside {
    margin-left: auto;
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    font-weight: var(--p-gewicht-normal);
    font-size: var(--ui-fs-1);
    color: var(--tinte-2);
  }
  dl {
    margin: 0 0 8px;
  }
  .kz {
    display: grid;
    grid-template-columns: minmax(0, 1fr) auto;
    align-items: baseline;
    column-gap: 12px;
    padding: 8px 0;
  }
  .kz + .kz {
    border-top: 1px solid var(--linie-2);
  }
  dt {
    min-width: 0;
    font-size: var(--fs-ui);
    color: var(--tinte-2);
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  dd {
    margin: 0;
    font: 500 var(--fs-wert) var(--font-family-mono);
    font-variant-numeric: tabular-nums;
    color: var(--tinte);
    text-align: right;
    white-space: nowrap;
  }
  .u {
    margin-left: 2px;
    font-weight: var(--p-gewicht-normal);
    font-size: var(--p-schrift-11);
    color: var(--tinte-2);
  }
  dd.sub {
    grid-column: 1 / -1;
    font: var(--p-gewicht-normal) var(--p-schrift-11)/var(--p-zeile-klein) var(--font-family-sans);
    color: var(--tinte-2);
    text-align: left;
  }
  .score {
    display: flex;
    align-items: baseline;
    gap: 8px;
    margin: 2px 0 8px;
  }
  .big {
    font: var(--p-gewicht-betont) var(--p-schrift-24)/var(--p-zeile-titel) var(--font-family-sans);
    color: var(--tinte);
  }
  .of {
    color: var(--tinte-2);
    font-size: var(--p-schrift-12);
  }
  .tag {
    margin-left: auto;
    font-size: var(--p-schrift-11);
    color: var(--tinte-2);
  }
  .blocked {
    margin: 2px 0 8px;
    padding: 8px 12px;
    border-radius: var(--r-reiter);
    background: var(--ui-warn-soft);
    color: var(--ui-warn-text);
    font-size: var(--ui-fs-1);
    line-height: var(--p-zeile-klein);
  }
  .note {
    margin: 0 0 8px;
    font-size: var(--ui-fs-1);
    color: var(--tinte-2);
    line-height: var(--p-zeile-klein);
  }
</style>
