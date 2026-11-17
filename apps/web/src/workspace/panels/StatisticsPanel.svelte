<script lang="ts">
  // Kennzahlen: zuerst als Grafik (Kacheln, Messbalken, Anteile, Rangfolgen), auf Wunsch als Tabelle (Lauf 2, 2026-11-10).
  import StatTable from './StatTable.svelte';
  import Select from '../../components/ui/Select.svelte';
  import { getWorkspace } from '../../lib/workspace/context';
  import { UNIT_TYPES, mixCompliance, statRows, type StatNorm } from '../../lib/workspace/statistics';
  import Button from '../../components/ui/Button.svelte';
  import Icon from '../../components/ui/Icon.svelte';
  import SegmentedControl from '../../components/ui/SegmentedControl.svelte';
  import Glyph, { unitRooms } from '../../components/ui/Glyph.svelte';
  import StatTile from '../../components/charts/StatTile.svelte';
  import Meter from '../../components/charts/Meter.svelte';
  import SegmentBar from '../../components/charts/SegmentBar.svelte';
  import RankBars from '../../components/charts/RankBars.svelte';
  import { buildReport, buildingBars, chainBars, mixBars, niceMax, parkingDemand } from '../../lib/workspace/report';
  import { unitTypeColor } from '../../lib/scene/SceneView';
  import { formatNumber } from '../../lib/util/math';
  import { persisted, storage } from '../../lib/stores/ui';
  import { t } from '../../lib/i18n/index.svelte';

  const ws = getWorkspace();
  // Tabs wirken als Filter (alle drei aktiv → alle Abschnitte sichtbar)
  const tabs = persisted<string[]>('statisticsTab', ['areas', 'ratios', 'quantities']);
  let zoneId = $state<string>('all');
  const zones = $derived(ws.stats.statisticsZones);
  const scope = $derived(zoneId === 'all' ? ws.stats : (zones.find((z) => z.zoneId === zoneId) ?? ws.stats));
  // German terms after DIN 277 / BauNVO (default) or the English labels
  const norm = persisted<StatNorm>('statisticsNorm', 'din');
  const rows = $derived(statRows(scope, $norm));
  // unit mix compliance against the target of the buildings ("Unit mix compliance … % matching")
  const mix = $derived(mixCompliance(scope.quantities.unitsByType, ws.mixTarget));
  // all unit types, so a target can also be set for types not built yet
  const mixRows = $derived(
    UNIT_TYPES.map((u) => mix.rows.find((r) => r.type === u) ?? { type: u, target: 0, actual: 0, count: 0 })
  );
  const targetSum = $derived(Math.round(ws.mixTarget.reduce((s, e) => s + e.percentage, 0)));
  function setTarget(type: string, value: number) {
    if (!Number.isFinite(value)) return;
    const dist = UNIT_TYPES.map((u) => ({ name: u, percentage: u === type ? Math.min(100, Math.max(0, value)) : (ws.mixTarget.find((e) => e.name === u)?.percentage ?? 0) }));
    ws.setMixTarget(dist);
  }
  const pct = (v: number) => formatNumber(v * 100, 0);
  let optimizing = $state(false);
  async function optimize() {
    optimizing = true;
    try {
      await ws.optimizeUnitMix();
    } finally {
      optimizing = false;
    }
  }

  function toggle(tab: string) {
    tabs.update((l) => (l.includes(tab) ? (l.length > 1 ? l.filter((x) => x !== tab) : l) : [...l, tab]));
  }

  // Grafik oder Tabelle
  const mode = persisted<'charts' | 'table'>('statisticsView', 'charts');
  const order = $derived(ws.unitAreaSpans.map((a) => a.name));
  const report = $derived(
    buildReport(scope, ws.stats, { norm: $norm, mixTarget: ws.mixTarget, objects: ws.objects, saved: storage.get<any[]>('buildableAreasInputs', []), zoneId: zoneId === 'all' ? undefined : zoneId })
  );
  const A = $derived(report.areas);
  const Q = $derived(report.quantities);
  const R = $derived(report.ratios);
  const T = $derived(report.term);
  const chain = $derived(chainBars(report));
  const houses = $derived(buildingBars(report, 8));
  const mixRowsChart = $derived(mixBars(report, (ty) => unitTypeColor(ty, order)));
  const parking = $derived(parkingDemand(report));
  const farMax = $derived(niceMax(Math.max(R.floorAreaRatio ?? 0, report.targets?.far ?? 0, 0.1) * 1.1));
  const scrMax = $derived(Math.min(1, niceMax(Math.max(R.siteCoverageRatio ?? 0, report.targets?.scrMax ?? 0, 0.1) * 1.1)));
  const hasBuildings = $derived(Q.numberOfBuildings > 0);
  function editTargets() {
    tabs.update((l) => (l.includes('mix') ? l : [...l, 'mix']));
    mode.set('table');
  }
</script>

<div class="controls">
  <SegmentedControl
    label={t('Show as')}
    value={$mode}
    onchange={(v) => mode.set(v)}
    options={[
      { value: 'charts', label: t('Charts'), icon: 'chart' },
      { value: 'table', label: t('Table'), icon: 'table' }
    ]}
  />
  <span class="spacer"></span>
  <Select
    size="small"
    variant="pill"
    ariaLabel={t('Statistics terms')}
    value={$norm}
    onchange={(v) => norm.set(v as StatNorm)}
    options={[
      { value: 'din', label: 'DIN 277' },
      { value: 'intl', label: 'GFA/NIA' }
    ]}
  />
  <Select
    size="small"
    variant="pill"
    ariaLabel={t('Statistics zone')}
    bind:value={zoneId}
    options={[{ value: 'all', label: t('Zones {n}/{total}', { n: zoneId === 'all' ? 0 : zones.findIndex((z) => z.zoneId === zoneId) + 1, total: zones.length }) }, ...zones.map((z) => ({ value: z.zoneId, label: z.name }))]}
  />
</div>

{#if $mode === 'charts'}
  {#if !hasBuildings}
    <div class="empty">
      <Icon name="chart" size={28} />
      <p>{t('No buildings yet.')}</p>
      <p class="note">{t('Generate or draw buildings in the step "Massing" to see the figures here.')}</p>
    </div>
  {:else}
    <div class="tiles">
      <StatTile icon="area" label={T.gfa} title={t('Gross floor area')} value={formatNumber(A.grossFloorArea, 0)} unit="m²" sub={t('{n} buildings · avg. {f} floors', { n: Q.numberOfBuildings, f: formatNumber(Q.averageFloors, 1) })} />
      <StatTile icon="layout" label={T.nia} title={t('Net internal area')} value={formatNumber(A.netInternalArea, 0)} unit="m²" sub={R.niaGfaRatio === undefined ? undefined : t('{pct} of the {term}', { pct: `${pct(R.niaGfaRatio)} %`, term: T.gfa })} />
      <StatTile icon="units" label={t('Apartments')} value={formatNumber(Q.numberOfUnits, 0)} sub={Q.numberOfUnits ? t('avg. {a} m²', { a: formatNumber(A.averageUnitSize, 0) }) : undefined} />
      <StatTile icon="car" label={t('Parking spots')} value={formatNumber(Q.numberOfParkingSpots, 0)} sub={R.parkingPerApartment === undefined ? undefined : t('{r} per apartment', { r: formatNumber(R.parkingPerApartment, 2) })} />
    </div>

    <section class="block" aria-label={t('Site potential')}>
      <h4><Icon name="potential" size={16} />{t('Site potential')}{#if A.siteArea !== undefined}<span class="aside">{formatNumber(A.siteArea, 0)} m²</span>{/if}</h4>
      {#if A.siteArea === undefined}
        <p class="note">{t('Draw a site boundary to see the ratios and the use of the plot.')}</p>
      {:else}
        <Meter
          icon="floors"
          label={T.far}
          description={t('Floor area ratio: gross floor area / site area.')}
          value={R.floorAreaRatio}
          max={farMax}
          target={report.targets?.far}
        />
        <Meter
          icon="zone-site"
          label={T.scr}
          description={t('Site coverage ratio: built-up area / site area.')}
          value={R.siteCoverageRatio}
          max={scrMax}
          range={report.targets ? [report.targets.scrMin, report.targets.scrMax] : undefined}
        />
        <div class="sub-title">{t('Use of the plot')}</div>
        <SegmentBar segments={report.site.segments} label={t('Use of the plot')} />
      {/if}
    </section>

    <section class="block" aria-label={t('Floor areas')}>
      <h4><Icon name="area" size={16} />{t('Floor areas')}</h4>
      <RankBars rows={chain} label={t('From gross to usable floor area')} labelWidth="6.6rem" />
      {#if houses.rows.length > 1}
        <div class="sub-title">{t('{term} per building', { term: T.gfa })}</div>
        <RankBars rows={houses.rows} label={t('{term} per building', { term: T.gfa })} labelWidth="5.4rem" barHeight={8} onpick={(id) => (ws.selectedId = id)} />
        {#if houses.more}<p class="note">{t('+ {n} smaller buildings', { n: houses.more })}</p>{/if}
      {/if}
    </section>

    <section class="block" aria-label={t('Unit mix')}>
      <h4>
        <Icon name="mix" size={16} />{t('Unit mix')}
        {#if mix.total}
          <span class="aside" class:warn={mix.compliance < 0.7}>
            {#if mix.compliance < 0.7}<Icon name="alert" size={13} />{/if}{t('{pct} % on target', { pct: pct(mix.compliance) })}
          </span>
        {/if}
      </h4>
      {#if !mix.total}
        <p class="note">{t('No apartments yet.')}</p>
      {:else}
        <RankBars rows={mixRowsChart} label={t('Unit mix: actual share and target')} labelWidth="5.4rem">
          {#snippet lead(r)}<Glyph kind="unit" value={unitRooms(r.key)} color={r.color} size={18} />{/snippet}
        </RankBars>
        <div class="key" aria-hidden="true">
          <span><i class="k-bar"></i>{t('Actual')}</span>
          <span><i class="k-mark"></i>{t('Target')}</span>
          <span class="k-n">{t('Share · number')}</span>
        </div>
        <div class="actions">
          <Button size="small" variant="secondary" icon="sparkles" loading={optimizing} disabled={optimizing || ws.readOnly} onclick={optimize}>{t('Optimise unit mix')}</Button>
          <Button size="small" variant="ghost" icon="target" onclick={editTargets}>{t('Edit targets')}</Button>
        </div>
      {/if}
    </section>

    <section class="block" aria-label={t('Parking')}>
      <h4><Icon name="car" size={16} />{t('Parking')}</h4>
      <Meter
        label={t('Parking spots')}
        value={parking.spots}
        max={parking.max}
        decimals={0}
        target={parking.required}
        targetLabel={t('Demand')}
      />
      {#if parking.required !== undefined && parking.spots < parking.required}
        <p class="note warn"><Icon name="alert" size={13} />{t('{n} spots are missing.', { n: parking.required - parking.spots })}</p>
      {/if}
    </section>
  {/if}
{:else}
<div class="tabs" role="group" aria-label={t('Statistic sections')}>
  {#each [['areas', 'Areas'], ['ratios', 'Ratios'], ['quantities', 'Quantities'], ['mix', 'Unit mix']] as [k, l] (k)}
    <button class="tab" class:active={$tabs.includes(k)} aria-pressed={$tabs.includes(k)} onclick={() => toggle(k)}>{t(l)}</button>
  {/each}
</div>
{#if $tabs.includes('areas')}
  <StatTable title={t('Areas')} info={t('Areas are calculated in the browser from the scenario geometry.')} rows={rows.areas} />
{/if}
{#if $tabs.includes('ratios')}
  <StatTable title={t('Ratios')} rows={rows.ratios} />
{/if}
{#if $tabs.includes('quantities')}
  <StatTable title={t('Quantities')} rows={rows.quantities} />
{/if}
{#if $tabs.includes('mix')}
  <section class="mix" aria-label={t('Unit mix')}>
    <h4>{t('Unit mix')}</h4>
    {#if !mix.total}
      <p class="note">{t('No apartments yet.')}</p>
    {:else}
      <div class="score" class:good={mix.compliance >= 0.9} class:mid={mix.compliance >= 0.7 && mix.compliance < 0.9} class:bad={mix.compliance < 0.7}>
        <span class="value tabular">{pct(mix.compliance)} %</span>
        <span class="label">{t('match with the target mix')}</span>
      </div>
      <div class="meter" role="meter" aria-valuemin="0" aria-valuemax="100" aria-valuenow={Math.round(mix.compliance * 100)} aria-label={t('Unit mix compliance')}>
        <span style:width="{Math.min(100, mix.compliance * 100)}%"></span>
      </div>
      <table>
        <thead>
          <tr><th>{t('Type')}</th><th class="num">{t('Target')}</th><th class="num">{t('Actual')}</th><th class="bars" aria-hidden="true"></th></tr>
        </thead>
        <tbody>
          {#each mixRows as r (r.type)}
            <tr>
              <td>{t(r.type)}</td>
              <td class="num tabular">
                <input
                  class="target-input"
                  type="number"
                  min="0"
                  max="100"
                  step="5"
                  aria-label={t('Target share {type} in %', { type: t(r.type) })}
                  value={Math.round(r.target * targetSum)}
                  disabled={ws.readOnly}
                  onchange={(e) => setTarget(r.type, Number((e.currentTarget as HTMLInputElement).value))}
                /> %
              </td>
              <td class="num tabular" class:off={Math.abs(r.actual - r.target) >= 0.1}>{pct(r.actual)} % <span class="count">({r.count})</span></td>
              <td class="bars" aria-hidden="true">
                <span class="bar target" style:width="{r.target * 100}%"></span>
                <span class="bar actual" style:width="{r.actual * 100}%"></span>
              </td>
            </tr>
          {/each}
        </tbody>
      </table>
      {#if targetSum !== 100}<p class="warn">{t('The target shares add up to {n} % instead of 100 %.', { n: targetSum })}</p>{/if}
      <Button size="small" variant="primary" icon="sparkles" loading={optimizing} disabled={optimizing || ws.readOnly} onclick={optimize}>{t('Optimise unit mix')}</Button>
      <p class="note">{t('Target: taken from the generation settings, editable here. The optimiser picks other unit layouts per building section; buildings stay in place.')}</p>
    {/if}
  </section>
{/if}
{/if}
{#if ws.stats.approximate}
  <p class="approx">{t('Some values are estimated until type plans are recalculated.')}</p>
{/if}


<style>
  .controls {
    display: flex;
    align-items: center;
    flex-wrap: wrap;
    gap: 6px;
    margin-bottom: 12px;
  }
  .spacer {
    flex: 1;
  }
  .tiles {
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: 8px;
  }
  .block {
    display: flex;
    flex-direction: column;
    gap: 10px;
    margin-top: 16px;
    padding-top: 14px;
    border-top: 1px solid var(--ui-line);
  }
  h4 {
    display: flex;
    align-items: center;
    gap: 7px;
    margin: 0;
    font-size: var(--ui-fs-2);
    font-weight: 600;
    color: var(--ui-text);
  }
  .aside {
    margin-left: auto;
    display: inline-flex;
    align-items: center;
    gap: 4px;
    font-size: var(--ui-fs-1);
    font-weight: 400;
    color: var(--ui-text-2);
    font-variant-numeric: tabular-nums;
  }
  .aside.warn :global(svg),
  .note.warn :global(svg) {
    color: var(--ui-warn);
  }
  .sub-title {
    margin-top: 4px;
    font-size: var(--ui-fs-1);
    color: var(--ui-text-2);
  }
  .key {
    display: flex;
    align-items: center;
    gap: 12px;
    font-size: 11px;
    color: var(--ui-text-3);
  }
  .key span {
    display: inline-flex;
    align-items: center;
    gap: 5px;
  }
  .k-n {
    margin-left: auto;
  }
  .k-bar {
    width: 12px;
    height: 6px;
    border-radius: 0 3px 3px 0;
    background: var(--ui-text-3);
  }
  .k-mark {
    width: 2px;
    height: 12px;
    border-radius: 1px;
    background: var(--ui-text);
  }
  .actions {
    display: flex;
    flex-wrap: wrap;
    gap: 6px;
  }
  .empty {
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 6px;
    padding: 28px 12px;
    text-align: center;
    color: var(--ui-text-3);
  }
  .empty p {
    margin: 0;
    color: var(--ui-text-2);
    font-size: var(--ui-fs-2);
  }
  .note,
  .empty .note {
    margin: 0;
    font-size: var(--ui-fs-1);
    line-height: 1.45;
    color: var(--ui-text-3);
  }
  .note.warn {
    display: flex;
    align-items: center;
    gap: 5px;
    color: var(--ui-text-2);
  }

  /* Tabellenansicht */
  .tabs {
    display: flex;
    flex-wrap: wrap;
    gap: 4px;
    margin-bottom: 12px;
  }
  .tab {
    padding: 4px 10px;
    border: 1px solid var(--ui-line);
    border-radius: var(--ui-r-sm);
    font-size: var(--ui-fs-1);
    color: var(--ui-text-2);
    background: var(--ui-surface);
  }
  .tab:hover {
    background: var(--ui-hover);
  }
  .tab.active {
    border-color: var(--ui-accent-line);
    background: var(--ui-accent-soft);
    color: var(--ui-accent-ink);
  }
  .mix {
    display: flex;
    flex-direction: column;
    gap: 8px;
    margin-bottom: 1rem;
  }
  .score {
    display: flex;
    align-items: baseline;
    gap: 8px;
    color: var(--ui-text-2);
    font-size: var(--ui-fs-1);
  }
  .score .value {
    font-size: var(--ui-fs-4);
    font-weight: 600;
    color: var(--ui-text);
    font-variant-numeric: tabular-nums;
    font-family: var(--font-family-num);
    font-variant-numeric: tabular-nums;
    letter-spacing: -0.02em;
  }
  .score.bad .value {
    color: var(--ui-warn);
  }
  .meter {
    height: 6px;
    border-radius: 3px;
    background: var(--ui-sunken);
    overflow: hidden;
  }
  .meter span {
    display: block;
    height: 100%;
    border-radius: 3px;
    background: var(--ui-accent);
  }
  table {
    width: 100%;
    border-collapse: collapse;
    font-size: var(--ui-fs-1);
  }
  th {
    text-align: left;
    font-weight: 500;
    color: var(--ui-text-3);
    padding: 4px 0;
    border-bottom: 1px solid var(--ui-line);
  }
  td {
    padding: 4px 0;
    color: var(--ui-text);
  }
  .num {
    text-align: right;
    white-space: nowrap;
    font-variant-numeric: tabular-nums;
    font-family: var(--font-family-num);
    font-variant-numeric: tabular-nums;
    letter-spacing: -0.02em;
  }
  td.off {
    color: var(--ui-warn);
  }
  .count {
    color: var(--ui-text-3);
  }
  .bars {
    width: 34%;
    padding-left: 10px;
  }
  .bar {
    display: block;
    height: 4px;
    min-width: 1px;
    border-radius: 0 2px 2px 0;
  }
  .bar.target {
    background: var(--ui-line-strong);
    margin-bottom: 2px;
  }
  .bar.actual {
    background: var(--ui-accent);
  }
  .target-input {
    width: 3.2rem;
    padding: 2px 4px;
    text-align: right;
    border: 1px solid var(--ui-line);
    border-radius: var(--ui-r-sm);
    background: var(--ui-surface);
    color: inherit;
    font: inherit;
  }
  .target-input:focus {
    outline: none;
    border-color: var(--ui-accent-line);
  }
  .warn {
    margin: 0;
    font-size: var(--ui-fs-1);
    color: var(--ui-warn);
  }
  .approx {
    margin: 14px 0 0;
    font-size: var(--ui-fs-1);
    color: var(--ui-text-3);
  }
</style>
