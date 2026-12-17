<script lang="ts">
  // Solar (Dok. 129 §3–5): ohne Eingabe – Dachflächen, Belegung und Leistung aus dem Modell, Solarpflicht des Landes; Stufe 2:
  // Ertrag aus PVGIS mit Verschattung (Höhenraster wie die Sonnenstudie), Dachflächen in 3D gefärbt, Klick schaltet sie.
  // Einzige Einstellung ist die Belegung; die Annahmen stehen eingeklappt. Stufe 3: Erlös, Investition, Amortisation und Förderung
  // (Sätze mit Stand aus solarTariffs.ts), Stromnutzung und €/kWp unter den Annahmen.
  import { onDestroy } from 'svelte';
  import PanelHeader from './PanelHeader.svelte';
  import SegmentedControl from '../../components/ui/SegmentedControl.svelte';
  import Disclosure from '../../components/ui/Disclosure.svelte';
  import Button from '../../components/ui/Button.svelte';
  import NumberStepper from '../../components/ui/NumberStepper.svelte';
  import Icon from '../../components/ui/Icon.svelte';
  import { solarEconomics, type SolarUse } from '../../lib/workspace/solarEconomics';
  import { SOLAR_TARIFFS, costPerKwp } from '../../lib/workspace/solarTariffs';
  import { getWorkspace } from '../../lib/workspace/context';
  import { setSolarSettings, solarFor, solarLand, solarSettingsOf, solarUseOf, solarSettingsStore, SOLAR_SETTINGS_DEFAULT } from '../../lib/workspace/solarSettings';
  import { FLAT_COVER, type SolarCoverage, type SolarRacking } from '../../lib/workspace/solar';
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
  // Reiter offen → Dachflächen in 3D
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
  // Szene: gefärbte Flächen (Viewport)
  $effect(() => {
    solarState.view = { faces: r.faces, used: new Set(r.used.map((u) => u.face.id)), excluded: new Set(settings.excluded) };
  });
  onDestroy(() => (solarState.view = null));
  const law = $derived(calc.law);
  const buildings = $derived(ws.objects.filter((o) => o.type === 'building' && o.properties?.isVisible !== false));
  const changed = $derived(
    settings.racking !== SOLAR_SETTINGS_DEFAULT.racking ||
      settings.margin !== SOLAR_SETTINGS_DEFAULT.margin ||
      settings.kwpPerM2 !== SOLAR_SETTINGS_DEFAULT.kwpPerM2 ||
      (settings.use ?? 'auto') !== 'auto' ||
      (settings.costPerKwp ?? null) !== null
  );
  const resetAssumptions = () =>
    set({ racking: SOLAR_SETTINGS_DEFAULT.racking, margin: SOLAR_SETTINGS_DEFAULT.margin, kwpPerM2: SOLAR_SETTINGS_DEFAULT.kwpPerM2, use: 'auto', costPerKwp: null });
  /** Verschattungsverlust der Belegung (Anteil am Ertrag) */
  const shadeLoss = $derived.by(() => {
    const sh = solarState.shade;
    if (!sh || !r.kwp) return null;
    return r.used.reduce((s, u) => s + u.kwp * BEAM_SHARE * (1 - (sh.get(u.face.id) ?? 1)), 0) / r.kwp;
  });
  const excludedCount = $derived(settings.excluded.filter((id) => r.faces.some((f) => f.id === id)).length);
  const legend = `linear-gradient(90deg, ${SUN_PALETTE.join(', ')})`;

  const m2 = (v: number) => `${formatNumber(Math.round(v), 0)} m²`;
  const pct = (v: number) => `${formatNumber(Math.round(v * 100), 0)} %`;
  const set = (p: Parameters<typeof setSolarSettings>[1]) => setSolarSettings(ws.evaluationId, p);

  const coverageOptions = $derived([
    ...(r.duty ? [{ value: 'duty' as SolarCoverage, label: t('Duty') }] : []),
    { value: 'sensible' as SolarCoverage, label: t('Sensible') },
    { value: 'max' as SolarCoverage, label: t('Max') }
  ]);
  const coverage = $derived(settings.coverage === 'duty' && !r.duty ? 'sensible' : settings.coverage);

  /** Hinweis bei PV-ready / Soll / keiner Pflicht */
  const lawNote = $derived(
    !land
      ? t('No federal state set – no solar obligation checked.')
      : law.residential === 'pv-ready'
        ? t('{law}: new buildings must be prepared for PV (PV-ready), no obligation to install.', { law: law.law })
        : law.residential === 'should'
          ? t('{law}: solar systems should be installed (no binding obligation).', { law: law.law })
          : law.residential === 'none' && !law.scopes.length
            ? t('No solar obligation for new buildings in this state.')
            : !r.duty
              ? t('{law}: the obligation does not apply to these buildings.', { law: law.law })
              : ''
  );
  // Wirtschaftlichkeit (Stufe 3)
  const use = $derived(solarUseOf(ws.objects, settings));
  const econ = $derived(withYield ? solarEconomics(r, { mode: use, costPerKwp: settings.costPerKwp, fmt: formatNumber }) : null);
  /** mittlere Investition je kWp nach Anlagengrößen (Vorgabe, wenn keine eigene) */
  const autoCost = $derived(r.kwp ? Math.round(r.perBuilding.reduce((s, p) => s + p.kwp * costPerKwp(p.kwp), 0) / r.kwp / 10) * 10 : costPerKwp(30));
  const eur = (v: number) => `${formatNumber(Math.round(v / 100) * 100, 0)} €`;
  let fundingOpen = $state(false);
  const missing = $derived(r.duty && !r.duty.ok ? Math.max(0, r.duty.required - r.duty.achieved) : 0);
  const reachable = $derived(!!r.duty && r.duty.possible + 0.5 >= r.duty.required);
</script>

<PanelHeader title={t('Solar')} info={t('Roof areas, module layout and output from the model; yield per roof face from PVGIS with shading by buildings and surroundings. Click a roof face in 3D to switch it off or on.')} />

{#if !buildings.length}
  <p class="muted">{t('No buildings yet.')}</p>
{:else}
  <div class="big">
    <span class="big-val hk-num">{formatNumber(Math.round(r.kwp), 0)} kWp</span>
    {#if r.kwhYear !== null && !solarState.loading}
      <span class="big-val hk-num">{formatNumber(r.kwhYear / 1000, r.kwhYear < 100_000 ? 1 : 0)} MWh/{t('year')}</span>
    {:else}
      <span class="big-val muted placeholder" aria-hidden="true">–</span>
    {/if}
  </div>
  <div class="muted hk-num sub">
    {#if r.specific !== null}{formatNumber(Math.round(r.specific), 0)} kWh/kWp{' · '}{/if}{m2(r.moduleArea)} {t('modules')}
    {#if solarState.approx && !solarState.loading}<span class="tag">{t('Approximation')}</span>{/if}
  </div>

  {#if r.duty}
    <div class="duty" class:bad={!r.duty.ok}>
      <div>
        <div class="duty-title">{r.duty.ok ? t('Solar obligation met') : t('Solar obligation not met')}</div>
        <div class="muted hk-num">{r.duty.quota ? t('{a} of {b} of the roof area', { a: pct(r.duty.basisArea ? r.duty.achieved / r.duty.basisArea : 0), b: pct(r.duty.share) }) : t('Suitable roof area must carry modules, no minimum share')} · {law.law}</div>
        {#if !r.duty.ok}
          <div class="muted">{reachable ? t('{m} of modules missing – choose “Sensible” or “Max”.', { m: m2(missing) }) : t('{m} of modules missing – the suitable roof areas are not enough.', { m: m2(missing) })}</div>
        {/if}
      </div>
    </div>
  {:else if lawNote}
    <p class="muted note">{lawNote}</p>
  {/if}

  <div class="sec">
    <SegmentedControl label={t('Coverage')} value={coverage} stretch options={coverageOptions} onchange={(v) => set({ coverage: v })} />
  </div>

  <dl class="kv sec">
    <dt>{t('Roof area')}</dt><dd class="hk-num">{m2(r.grossRoof)}</dd>
    <dt>{t('Suitable')}</dt><dd class="hk-num">{m2(r.suitableRoof)}</dd>
    <dt>{t('Covered faces')}</dt><dd class="hk-num">{r.used.length} / {r.faces.filter((f) => f.kind !== 'terrace').length}</dd>
    {#if r.specific === null}<dt>{t('Orientation factor')}</dt><dd class="hk-num">{r.moduleArea ? pct(r.factor) : '–'}</dd>{/if}
    <dt>{t('Shading loss')}</dt><dd class="hk-num">{solarState.shading ? '…' : shadeLoss !== null ? pct(shadeLoss) : '–'}</dd>
    {#if excludedCount}
      <dt>{t('Switched off')}</dt><dd class="hk-num">{excludedCount}</dd>
    {/if}
  </dl>
  {#if excludedCount}<Button variant="ghost" size="small" onclick={() => set({ excluded: [] })}>{t('Switch all on')}</Button>{/if}
  {#if econ}
    <dl class="kv sec" data-testid="solar-economics">
      <dt>{t('Revenue')}</dt><dd class="hk-num">{eur(econ.revenue)}/{t('year')}</dd>
      <dt>{t('Investment')}</dt><dd class="hk-num">{eur(econ.investment)}</dd>
      <dt>{t('Payback')}</dt><dd class="hk-num">{econ.payback === null ? '–' : t('{n} years', { n: formatNumber(econ.payback, 0) })}</dd>
      <dt>{t('Funding')}</dt>
      <dd>
        <button class="link" type="button" aria-expanded={fundingOpen} onclick={() => (fundingOpen = !fundingOpen)}>
          {use === 'tenant' ? t('Tenant electricity, KfW 270') : t('EEG tariff, KfW 270')}
          <Icon name={fundingOpen ? 'chevron-up' : 'chevron-down'} size={12} />
        </button>
      </dd>
    </dl>
    {#if fundingOpen}
      <ul class="funding">
        {#each SOLAR_TARIFFS.programs as p (p.name)}
          <li><a href={p.url} target="_blank" rel="noopener noreferrer">{p.name}</a> <span class="muted">{t(p.note)}</span></li>
        {/each}
        <li class="muted">{t(SOLAR_TARIFFS.next)}</li>
        <li class="muted">{econ.lines.map((l) => t(l.text, l.params)).join(' ')}</li>
      </ul>
    {/if}
    <p class="muted fine stand">{t('As of {date}', { date: SOLAR_TARIFFS.stand })}</p>
  {/if}
  <div class="legend">
    <span class="bar" style:background={legend}></span>
    <span class="muted hk-num">kWh/kWp · {formatNumber(YIELD_SCALE[0], 0)} … {formatNumber(YIELD_SCALE[1], 0)}</span>
  </div>
  <p class="muted fine">{t('Click a roof face in 3D to switch it off or on.')}</p>

  {#if buildings.length > 1}
    <ul class="houses sec">
      {#each r.perBuilding as p (p.buildingId)}
        {@const b = buildings.find((x) => x.id === p.buildingId)}
        {#if b}<li><span>{objectLabel(b)}</span><span class="hk-num">{formatNumber(Math.round(p.kwp), 0)} kWp</span></li>{/if}
      {/each}
    </ul>
  {/if}

  <div class="sec">
    <Disclosure id="solar-assumptions" icon="settings" title={t('Assumptions')} summary={settings.racking === 'south' ? t('Flat roofs south') : t('Flat roofs east-west')}>
      <div class="assume">
        <SegmentedControl
          label={t('Flat roofs')}
          value={settings.racking}
          stretch
          options={[
            { value: 'east-west' as SolarRacking, label: t('East-west') },
            { value: 'south' as SolarRacking, label: t('South') }
          ]}
          onchange={(v) => set({ racking: v })}
        />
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
        <div class="cost">
          <span>{t('Investment')} €/kWp</span>
          <NumberStepper size="sm" value={settings.costPerKwp ?? autoCost} min={400} max={3000} step={50} label={t('Investment per kWp')} onchange={(v) => set({ costPerKwp: v })} />
        </div>
        <dl class="kv">
          <dt>{t('Module coverage flat roof')}</dt><dd class="hk-num">{pct(FLAT_COVER[settings.racking])}</dd>
          <dt>{t('Edge distance')}</dt><dd class="hk-num">{formatNumber(settings.margin, 2)} m</dd>
          <dt>{t('Module output')}</dt><dd class="hk-num">{formatNumber(settings.kwpPerM2 * 1000, 0)} Wp/m²</dd>
          <dt>{t('Pitched roofs')}</dt><dd>{t('85 % usable, no north faces from 20°')}</dd>
        </dl>
        {#if changed}<Button variant="ghost" size="small" onclick={resetAssumptions}>{t('Reset')}</Button>{/if}
      </div>
    </Disclosure>
  </div>
  <p class="muted fine">{t('Guide values from the model; they do not replace specialist planning.')} {t('Yield: PVGIS © European Union.')}</p>
{/if}

<style>
  .muted {
    margin: 0;
    line-height: var(--p-zeile-klein);
    color: var(--tinte-2);
  }
  .note {
    margin-top: 8px;
  }
  .fine {
    margin-top: 12px;
    font-size: var(--ui-fs-1);
  }
  .big {
    display: flex;
    align-items: baseline;
    justify-content: space-between;
    gap: 8px;
    flex-wrap: wrap;
    margin-top: 4px;
  }
  .sub {
    margin-top: 2px;
  }
  .placeholder {
    color: var(--tinte-2);
  }
  .tag {
    margin-left: 6px;
    padding: 0 6px;
    border-radius: 4px;
    background: var(--ui-warn-soft);
    color: var(--ui-warn-text);
    font-size: var(--ui-fs-1);
  }
  .legend {
    display: flex;
    align-items: center;
    gap: 8px;
    margin-top: 12px;
  }
  .legend .bar {
    flex: 1;
    height: 6px;
    border-radius: 3px;
  }
  .big-val {
    font: var(--p-gewicht-betont) var(--p-schrift-20) / var(--p-zeile-titel) var(--font-family-mono);
    color: var(--tinte);
  }
  .sec {
    margin: 12px 0 0;
    padding-top: 12px;
    border-top: 1px solid var(--linie-2);
  }
  .duty {
    display: flex;
    gap: 8px;
    align-items: flex-start;
    margin-top: 12px;
    padding-top: 12px;
    border-top: 1px solid var(--linie-2);
    color: var(--tinte);
  }
  .duty-title {
    font-weight: var(--p-gewicht-betont);
  }
  .duty::before {
    content: '';
    flex: none;
    margin-top: 2px;
    width: 12px;
    height: 12px;
    box-sizing: border-box;
    border-radius: 50%;
    border: 1.5px solid var(--g-600);
    background: var(--salbei);
  }
  .duty.bad::before {
    border-color: var(--ui-warn-line);
    background: var(--ui-warn-soft);
  }
  .duty.bad .duty-title {
    color: var(--ui-warn-text);
  }
  .link {
    display: inline-flex;
    align-items: center;
    gap: 4px;
    padding: 0;
    border: 0;
    background: none;
    color: var(--tinte);
    font: inherit;
    cursor: pointer;
    text-align: right;
    white-space: nowrap;
  }
  .link:hover {
    text-decoration: underline;
  }
  .funding {
    margin: 8px 0 0;
    padding: 0;
    list-style: none;
    display: grid;
    gap: 6px;
    font-size: var(--ui-fs-1);
    line-height: var(--p-zeile-klein);
  }
  .funding a {
    color: var(--tinte);
    font-weight: var(--p-gewicht-betont);
  }
  .stand {
    margin-top: 8px;
  }
  .cost {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
  }
  .kv {
    display: grid;
    grid-template-columns: auto 1fr;
    gap: 4px 12px;
  }
  .kv dt {
    color: var(--tinte-2);
  }
  .kv dd {
    margin: 0;
    text-align: right;
    color: var(--tinte);
  }
  .houses {
    list-style: none;
    padding-left: 0;
    display: grid;
    gap: 4px;
  }
  .houses li {
    display: flex;
    justify-content: space-between;
    gap: 12px;
  }
  .assume {
    display: grid;
    gap: 12px;
    padding-top: 8px;
  }
</style>
