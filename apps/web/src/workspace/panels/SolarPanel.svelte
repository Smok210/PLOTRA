<script lang="ts">
  // Solar (Dok. 129, Neufassung 17.12.2026): oben vier Kennzahlen (Leistung, Ertrag, Amortisation, Stromkosten), die Solarpflicht als
  // Prüfzeile und die Belegung. Darunter Abschnitte Anlage (Modul, Aufständerung, Neigung, Randabstand, 3D-Darstellung), Ertrag
  // (Monate, je Wohnung, CO₂), Wirtschaftlichkeit (Stromnutzung, Investition, Rendite, Förderung) und Gebäude. Kein Kleingedrucktes:
  // Herleitungen stehen als Tooltip am Namen. Module werden einzeln gesetzt (solarLayout.ts) und in 3D gezeigt; Klick auf eine
  // Dachfläche schaltet sie.
  import { onDestroy } from 'svelte';
  import PanelHeader from './PanelHeader.svelte';
  import SegmentedControl from '../../components/ui/SegmentedControl.svelte';
  import Select from '../../components/ui/Select.svelte';
  import Button from '../../components/ui/Button.svelte';
  import NumberStepper from '../../components/ui/NumberStepper.svelte';
  import KpiGrid, { type Kpi } from '../../components/panel/KpiGrid.svelte';
  import PanelSection from '../../components/panel/PanelSection.svelte';
  import Row from '../../components/panel/Row.svelte';
  import Rows from '../../components/panel/Rows.svelte';
  import StatusRow from '../../components/panel/StatusRow.svelte';
  import MonthBars from '../../components/charts/MonthBars.svelte';
  import { monthlyYield, solarEconomics, type SolarUse } from '../../lib/workspace/solarEconomics';
  import { SOLAR_TARIFFS, costPerKwp } from '../../lib/workspace/solarTariffs';
  import { getWorkspace } from '../../lib/workspace/context';
  import { moduleOf, rackTiltOf, setSolarSettings, solarFor, solarLand, solarSettingsOf, solarUseOf, solarSettingsStore, SOLAR_SETTINGS_DEFAULT } from '../../lib/workspace/solarSettings';
  import type { SolarCoverage, SolarRacking } from '../../lib/workspace/solar';
  import { PV_MODULES, RACK_TILT } from '../../lib/workspace/solarLayout';
  import { solarState } from '../../lib/workspace/solarState.svelte';
  import { BEAM_SHARE, YIELD_SCALE } from '../../lib/workspace/solarYield';
  import { SUN_PALETTE } from '../../lib/scene/sunAnalysis';
  import { scenarioPrisms } from '../../lib/scene/scenarioPrisms';
  import type { ContextBuildingNormalized } from '../../lib/types';
  import { objectLabel } from '../../lib/workspace/factory';
  import { formatNumber } from '../../lib/util/math';
  import { t } from '../../lib/i18n/index.svelte';

  let { contextBuildings = [] }: { contextBuildings?: ContextBuildingNormalized[] } = $props();
  const ws = getWorkspace();
  const settings = $derived(solarSettingsOf($solarSettingsStore, ws.evaluationId));
  const land = $derived(solarLand());
  const lat = $derived(ws.referencePoint[1]);
  // Reiter offen → Module in 3D
  solarState.active = true;
  onDestroy(() => (solarState.active = false));
  // Flächen ohne Ertrag (Geometrie, Ausrichtungen) für PVGIS und Verschattung
  const faces = $derived(solarFor(ws.objects, settings, land).result.faces);
  $effect(() => {
    void solarState.ensureYields(ws.projectId, faces, settings.racking);
  });
  $effect(() => {
    const objs = ws.objects;
    const ctx = ws.showContext ? contextBuildings : null;
    const [lon, la] = ws.referencePoint;
    solarState.scheduleShade([objs, ctx, faces.length], faces, () => [
      ...scenarioPrisms(objs),
      ...(ctx ?? []).map((b) => ({ polygon: b.polygon, height: b.height, scenario: false }))
    ], la, lon);
  });
  const withYield = $derived(!!solarState.yields || !!solarState.shade || solarState.approx);
  const calc = $derived(solarFor(ws.objects, settings, land, withYield ? solarState.kwhOf(settings.racking, lat) : undefined));
  const r = $derived(calc.result);
  // Szene: einzelne Module je Fläche
  $effect(() => {
    solarState.view = { faces: r.faces, used: new Map(r.used.map((u) => [u.face.id, u.modules])), excluded: new Set(settings.excluded), colorBy: solarState.colorBy };
  });
  onDestroy(() => (solarState.view = null));
  const law = $derived(calc.law);
  const buildings = $derived(ws.objects.filter((o) => o.type === 'building' && o.properties?.isVisible !== false));
  const hasFlat = $derived(r.faces.some((f) => f.kind === 'flat'));
  const mod = $derived(moduleOf(settings));
  const tilt = $derived(rackTiltOf(settings));
  const tiltRange = $derived(RACK_TILT[settings.racking]);
  const changed = $derived(
    settings.racking !== SOLAR_SETTINGS_DEFAULT.racking ||
      settings.margin !== SOLAR_SETTINGS_DEFAULT.margin ||
      settings.moduleId !== SOLAR_SETTINGS_DEFAULT.moduleId ||
      settings.wp !== null ||
      settings.tilt !== null ||
      (settings.use ?? 'auto') !== 'auto' ||
      (settings.costPerKwp ?? null) !== null
  );
  const reset = () =>
    set({ racking: SOLAR_SETTINGS_DEFAULT.racking, margin: SOLAR_SETTINGS_DEFAULT.margin, moduleId: SOLAR_SETTINGS_DEFAULT.moduleId, wp: null, tilt: null, use: 'auto', costPerKwp: null });
  /** Verschattungsverlust der Belegung (Anteil am Ertrag) */
  const shadeLoss = $derived.by(() => {
    const sh = solarState.shade;
    if (!sh || !r.kwp) return null;
    return r.used.reduce((s, u) => s + u.kwp * BEAM_SHARE * (1 - (sh.get(u.face.id) ?? 1)), 0) / r.kwp;
  });
  const roofFaces = $derived(r.faces.filter((f) => f.kind !== 'terrace'));
  const excludedCount = $derived(settings.excluded.filter((id) => r.faces.some((f) => f.id === id)).length);
  const legend = `linear-gradient(90deg, ${SUN_PALETTE.join(', ')})`;

  const n0 = (v: number) => formatNumber(Math.round(v), 0);
  const m2 = (v: number) => `${n0(v)} m²`;
  const pct = (v: number) => `${n0(v * 100)} %`;
  const eur = (v: number) => `${formatNumber(Math.round(v / 100) * 100, 0)} €`;
  const set = (p: Parameters<typeof setSolarSettings>[1]) => setSolarSettings(ws.evaluationId, p);

  const coverageOptions = $derived([
    ...(r.duty ? [{ value: 'duty' as SolarCoverage, label: t('Duty') }] : []),
    { value: 'sensible' as SolarCoverage, label: t('Sensible') },
    { value: 'max' as SolarCoverage, label: t('Max') }
  ]);
  const coverage = $derived(settings.coverage === 'duty' && !r.duty ? 'sensible' : settings.coverage);

  /** Solarpflicht in einem Wort, wenn es keine Prüfung gibt */
  const lawWord = $derived(
    !land
      ? null
      : law.residential === 'pv-ready'
        ? t('PV-ready')
        : law.residential === 'should'
          ? t('Recommended')
          : law.residential === 'none' && !law.scopes.length
            ? t('No obligation')
            : t('Not applicable')
  );
  const missing = $derived(r.duty && !r.duty.ok ? Math.max(0, r.duty.required - r.duty.achieved) : 0);
  const dutyDetail = $derived(
    !r.duty
      ? ''
      : !r.duty.ok
        ? t('{m} missing', { m: m2(missing) }) + ` · ${law.law}`
        : r.duty.quota
          ? `${t('{a} of {b}', { a: pct(r.duty.basisArea ? r.duty.achieved / r.duty.basisArea : 0), b: pct(r.duty.share) })} · ${law.law}`
          : law.law
  );

  // Wirtschaftlichkeit (Stufe 3)
  const use = $derived(solarUseOf(ws.objects, settings));
  const econ = $derived(withYield ? solarEconomics(r, { mode: use, costPerKwp: settings.costPerKwp, fmt: formatNumber }) : null);
  /** mittlere Investition je kWp nach Anlagengrößen (Vorgabe, wenn keine eigene) */
  const autoCost = $derived(r.kwp ? Math.round(r.perBuilding.reduce((s, p) => s + p.kwp * costPerKwp(p.kwp), 0) / r.kwp / 10) * 10 : costPerKwp(30));
  const monthly = $derived(withYield && !solarState.loading ? monthlyYield(r, solarState.yields, settings.racking) : null);
  const units = $derived(ws.stats.quantities.numberOfUnits);
  const ready = $derived(r.kwhYear !== null && !solarState.loading);

  const kpis = $derived<Kpi[]>([
    { value: n0(r.kwp), unit: 'kWp', label: t('Solar output'), sub: t('{n} modules', { n: n0(r.count) }) },
    {
      value: ready ? formatNumber(r.kwhYear! / 1000, r.kwhYear! < 100_000 ? 1 : 0) : '–',
      unit: 'MWh',
      label: t('per year'),
      sub: solarState.approx && ready ? t('Approximation') : r.specific !== null && ready ? `${n0(r.specific)} kWh/kWp` : undefined,
      warn: solarState.approx
    },
    { value: econ?.payback != null ? formatNumber(econ.payback, 0) : '–', unit: t('years'), label: t('Payback'), sub: econ?.irr != null ? t('{p} return', { p: `${formatNumber(econ.irr * 100, 1)} %` }) : undefined },
    { value: econ ? formatNumber(econ.lcoeCt, 1) : '–', unit: 'ct/kWh', label: t('Electricity cost'), title: t('Levelised cost of electricity over {n} years', { n: SOLAR_TARIFFS.years }), sub: econ ? `${eur(econ.investment)}` : undefined }
  ]);
  const moduleOptions = $derived(PV_MODULES.map((m) => ({ value: m.id, label: `${t(m.label)} · ${m.wp} Wp` })));
  const fundingHint = $derived(`${SOLAR_TARIFFS.programs.map((p) => `${p.name}: ${t(p.note)}`).join('\n')}\n${t('As of {date}', { date: SOLAR_TARIFFS.stand })}`);
</script>

<PanelHeader title={t('Solar')} />

{#if !buildings.length}
  <p class="empty">{t('No buildings yet.')}</p>
{:else}
  <KpiGrid items={kpis} label={t('Solar')} />

  <div class="lead">
    {#if r.duty}
      <StatusRow ok={r.duty.ok} title={r.duty.ok ? t('Solar obligation met') : t('Solar obligation not met')} detail={dutyDetail} />
    {/if}
    <SegmentedControl label={t('Coverage')} value={coverage} stretch options={coverageOptions} onchange={(v) => set({ coverage: v })} />
  </div>

  <PanelSection title={t('System')} aside={`${n0(r.count)} × ${mod.wp} Wp`}>
    <Rows>
      <Row label={t('Module')}>
        <Select size="small" ariaLabel={t('Module')} value={settings.moduleId} options={moduleOptions} onchange={(v) => set({ moduleId: v, wp: null })} />
      </Row>
      <Row label={t('Rated power')}>
        <NumberStepper size="sm" value={mod.wp} min={300} max={750} step={5} label={t('Rated power')} onchange={(v) => set({ wp: v === moduleOf({ moduleId: settings.moduleId, wp: null }).wp ? null : v })} />
      </Row>
      {#if hasFlat}
        <Row label={t('Flat roofs')}>
          <SegmentedControl
            label={t('Flat roofs')}
            value={settings.racking}
            options={[
              { value: 'east-west' as SolarRacking, label: t('East-west') },
              { value: 'south' as SolarRacking, label: t('South') }
            ]}
            onchange={(v) => set({ racking: v, tilt: null })}
          />
        </Row>
        <Row label={t('Tilt')}>
          <NumberStepper size="sm" value={tilt} min={tiltRange.min} max={tiltRange.max} step={1} label={t('Tilt')} onchange={(v) => set({ tilt: v })} />
        </Row>
      {/if}
      <Row label={t('Edge distance')} hint={t('Distance of the modules from parapets, roof edges and cores.')}>
        <NumberStepper size="sm" value={settings.margin} min={0.3} max={2} step={0.1} decimals={1} label={t('Edge distance')} onchange={(v) => set({ margin: v })} />
      </Row>
      <Row label={t('Roof faces')} hint={t('Click a roof face in 3D to switch it off or on.')} value={`${r.used.length} / ${roofFaces.length}`}>
        {#if excludedCount}
          <Button variant="ghost" size="small" onclick={() => set({ excluded: [] })}>{t('Switch all on')}</Button>
        {/if}
        <span>{r.used.length} / {roofFaces.length}</span>
      </Row>
      <Row label={t('3D view')}>
        <SegmentedControl
          label={t('3D view')}
          value={solarState.colorBy}
          options={[
            { value: 'modules' as const, label: t('Modules') },
            { value: 'yield' as const, label: t('Yield') }
          ]}
          onchange={(v) => (solarState.colorBy = v)}
        />
      </Row>
    </Rows>
    {#if solarState.colorBy === 'yield'}
      <div class="legend" aria-label={t('Yield')}>
        <span class="bar" style:background={legend}></span>
        <span class="ends"><span>{n0(YIELD_SCALE[0])}</span><span>{n0(YIELD_SCALE[1])} kWh/kWp</span></span>
      </div>
    {/if}
    {#if changed}<div class="reset"><Button variant="ghost" size="small" icon="undo" onclick={reset}>{t('Reset')}</Button></div>{/if}
  </PanelSection>

  {#if ready}
    <PanelSection title={t('Yield')} aside={`${formatNumber(r.kwhYear! / 1000, r.kwhYear! < 100_000 ? 1 : 0)} MWh`}>
      {#if monthly}
        <MonthBars values={monthly} label={t('Yield per month')} format={(v) => `${formatNumber(v / 1000, 1)} MWh`} />
      {/if}
      <Rows>
        <Row label={t('Specific yield')} value={r.specific !== null ? `${n0(r.specific)} kWh/kWp` : '–'} />
        <Row label={t('Shading')} hint={t('Loss from shading by buildings and surroundings.')} value={solarState.shading ? '…' : shadeLoss !== null ? `– ${pct(shadeLoss)}` : '–'} />
        {#if units > 0}
          <Row label={t('Per apartment')} value={`${n0(r.kwhYear! / units)} kWh`} />
        {/if}
        {#if econ}<Row label={t('CO₂ avoided')} value={`${formatNumber(econ.co2, econ.co2 < 10 ? 1 : 0)} t/${t('year')}`} />{/if}
      </Rows>
    </PanelSection>
  {/if}

  {#if econ}
    <PanelSection title={t('Economics')} aside={`${eur(econ.revenue - econ.operating)}/${t('year')}`}>
      <SegmentedControl
        label={t('Electricity use')}
        value={use}
        stretch
        options={[
          { value: 'tenant' as SolarUse, label: t('Tenant electricity') },
          { value: 'feed-in' as SolarUse, label: t('Feed-in') }
        ]}
        onchange={(v) => set({ use: v })}
      />
      <Rows>
        <Row label={t('Investment')} value={eur(econ.investment)} />
        <Row label={t('per kWp')}>
          <NumberStepper size="sm" value={settings.costPerKwp ?? autoCost} min={400} max={3000} step={50} label={t('Investment per kWp')} onchange={(v) => set({ costPerKwp: v })} />
        </Row>
        <Row label={t('Revenue')} hint={econ.lines.map((l) => t(l.text, l.params)).join(' ')} value={`${eur(econ.revenue)}/${t('year')}`} />
        <Row label={t('Operating costs')} value={`${eur(econ.operating)}/${t('year')}`} />
        <Row label={t('Return')} hint={t('Internal rate of return over {n} years.', { n: SOLAR_TARIFFS.years })} value={econ.irr !== null ? `${formatNumber(econ.irr * 100, 1)} %` : '–'} />
        <Row label={t('Funding')} hint={fundingHint}>
          <span class="links">
            {#each SOLAR_TARIFFS.programs.filter((p) => (use === 'tenant' ? ['Mieterstrom', 'KfW 270'] : ['EEG', 'KfW 270']).includes(p.name)) as p (p.name)}
              <a href={p.url} target="_blank" rel="noopener noreferrer">{p.name}</a>
            {/each}
          </span>
        </Row>
      </Rows>
    </PanelSection>
  {/if}

  {#if !r.duty && lawWord}
    <PanelSection>
      <Row label={t('Solar obligation')} value={lawWord} hint={land ? law.law : undefined} />
    </PanelSection>
  {/if}

  {#if buildings.length > 1}
    <PanelSection title={t('Buildings')}>
      <Rows>
        {#each r.perBuilding as p (p.buildingId)}
          {@const b = buildings.find((x) => x.id === p.buildingId)}
          {#if b}<Row label={objectLabel(b)} value={`${n0(p.kwp)} kWp`} />{/if}
        {/each}
      </Rows>
    </PanelSection>
  {/if}
{/if}

<style>
  .empty {
    margin: 0;
    color: var(--tinte-2);
  }
  .lead {
    display: flex;
    flex-direction: column;
    gap: var(--p-abstand-zeile);
    margin-top: var(--p-abstand-gruppe);
  }
  .legend {
    display: flex;
    flex-direction: column;
    gap: var(--p-abstand-inline);
  }
  .legend .bar {
    height: 6px;
    border-radius: 3px;
  }
  .ends {
    display: flex;
    justify-content: space-between;
    font-size: var(--p-text-klein);
    color: var(--tinte-2);
    font-variant-numeric: tabular-nums;
  }
  .reset {
    display: flex;
    justify-content: flex-end;
  }
  .links {
    display: inline-flex;
    gap: var(--p-abstand-bedien);
  }
  .links a {
    color: var(--tinte);
    text-decoration: underline;
    text-decoration-color: var(--fog);
    text-underline-offset: 3px;
  }
  @media (hover: hover) and (pointer: fine) {
    .links a:hover {
      text-decoration-color: currentColor;
    }
  }
</style>
