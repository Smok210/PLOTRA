<script lang="ts" module>
  import { unitTypeColor } from '../../lib/scene/SceneView';
  import { persisted as persistedStore } from '../../lib/stores/ui';
  /** Grafik oder Tabelle – geteilt mit StepPanel, das danach den Hauptknopf der Ansicht wählt. */
  export const statisticsView = persistedStore<'charts' | 'table'>('statisticsView', 'charts');
</script>

<script lang="ts">
  // Kennzahlen: zuerst als Grafik (Kacheln, Messbalken, Anteile, Rangfolgen), auf Wunsch als Tabelle (Lauf 2, 2026-11-10).
  import StatTable from './StatTable.svelte';
  import BplanCompareBlock from './BplanCompareBlock.svelte';
  import Select from '../../components/ui/Select.svelte';
  import { getWorkspace } from '../../lib/workspace/context';
  import { UNIT_TYPES, mixCompliance, statRows, type StatNorm } from '../../lib/workspace/statistics';
  import Button from '../../components/ui/Button.svelte';
  import Icon from '../../components/ui/Icon.svelte';
  import SegmentedControl from '../../components/ui/SegmentedControl.svelte';
  import Meter from '../../components/charts/Meter.svelte';
  import SegmentBar from '../../components/charts/SegmentBar.svelte';
  import RankBars from '../../components/charts/RankBars.svelte';
  import { buildReport, buildingBars, chainBars, mixBars, niceMax, parkingDemand } from '../../lib/workspace/report';
  import { formatNumber } from '../../lib/util/math';
  import { useOf } from '@plotra/engine/uses';
  import { persisted } from '../../lib/stores/ui';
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

  // Nutzungen (Dok. 121 §14.2): BGF und Leitgröße je Nutzung, nur wenn mehr als Wohnen/Gewerbe vorkommt oder gemischt wird
  const useRowsChart = $derived.by(() => {
    const u = ws.stats.uses ?? [];
    const plain = u.every((r) => r.use === 'apartments' || r.use === 'commercial');
    if (!u.length || (plain && u.length <= 2)) return [];
    const fn = (id: string) => ws.buildingFunctions.find((f) => f.id === id);
    return u.map((r) => {
      const p = useOf(r.use);
      const lead = r.use === 'apartments' ? (r.leads.units ? `${formatNumber(r.leads.units, 0)} ${t('units')}` : '') : (p?.leads ?? []).filter((l) => r.leads[l.id] !== undefined).map((l) => `${formatNumber(r.leads[l.id]!, l.decimals)}${l.unit === 'M2' ? ' m²' : l.unit === 'MW' ? ' MW' : ''} ${t(l.label)}`).join(' · ');
      return { key: r.use, label: t(fn(r.use)?.name ?? r.use), value: r.gfa, text: `${formatNumber(r.gfa, 0)} m²`, lead, color: fn(r.use)?.color, detail: `${formatNumber(r.floors, 0)} ${t('floors')} · ${t('{n} buildings', { n: r.buildings })}${r.parking !== null ? ` · ≈ ${formatNumber(r.parking, 0)} ${t('parking spots (guide value)')}` : ''}` };
    });
  });

  function toggle(tab: string) {
    tabs.update((l) => (l.includes(tab) ? (l.length > 1 ? l.filter((x) => x !== tab) : l) : [...l, tab]));
  }

  // Grafik oder Tabelle
  const mode = statisticsView;
  const report = $derived(
    buildReport(scope, ws.stats, { norm: $norm, mixTarget: ws.mixTarget, objects: ws.objects, saved: ws.savedZoneInputs, zoneId: zoneId === 'all' ? undefined : zoneId })
  );
  const A = $derived(report.areas);
  const Q = $derived(report.quantities);
  const R = $derived(report.ratios);
  const T = $derived(report.term);
  const chain = $derived(chainBars(report));
  const houses = $derived(buildingBars(report, 8));
  // eine Farbe für „Ist“: die Abstufung nach Wohnungsgröße trägt hier keine Information
  // Stufe 5: Wohnungsmix in den Wohnungsfarben (Lavendel), wie Plan und Legende
  const mixRowsChart = $derived(mixBars(report, (ty) => unitTypeColor(ty, ws.unitAreaSpans.map((a) => a.name))));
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
  <!-- Flächennorm DIN 277 / GFA-NIA: Einstellungen › Konto (Dok. 74 §12) -->
  {#if zones.length > 1}
    <!-- Zonenwahl nur, wenn es etwas zu wählen gibt -->
    <Select
      size="small"
      variant="quiet"
      ariaLabel={t('Statistics zone')}
      bind:value={zoneId}
      options={[{ value: 'all', label: t('All zones') }, ...zones.map((z) => ({ value: z.zoneId, label: z.name }))]}
    />
  {/if}
</div>

{#if $mode === 'charts'}
  {#if !hasBuildings}
    <div class="empty">
      <p>{t('No buildings yet.')}</p>
      <p class="note">{t('Generate or draw buildings in the step "Massing" to see the figures here.')}</p>
    </div>
  {:else}
    <!-- Kennzahlen als Wertzeilen wie im Panel auf plotra.ai: Name gedämpft links, Wert rechts in Geist Mono Variable;
         die Nebenangabe als leise Zeile darunter (17.11.: statt 2×2-Großzahlen). -->
    <dl class="kennzahlen">
      {#each [
        { label: T.gfa, title: t('Gross floor area'), value: formatNumber(A.grossFloorArea, 0), unit: 'm²', sub: t('{n} buildings · avg. {f} floors', { n: Q.numberOfBuildings, f: formatNumber(Q.averageFloors, 1) }) },
        { label: T.nia, title: t('Net internal area'), value: formatNumber(A.netInternalArea, 0), unit: 'm²', sub: R.niaGfaRatio === undefined ? undefined : t('{pct} of the {term}', { pct: `${pct(R.niaGfaRatio)} %`, term: T.gfa }) },
        { label: t('Apartments'), title: undefined, value: formatNumber(Q.numberOfUnits, 0), unit: undefined, sub: Q.numberOfUnits ? t('avg. {a} m²', { a: formatNumber(A.averageUnitSize, 0) }) : undefined },
        { label: t('Parking spots'), title: undefined, value: formatNumber(Q.numberOfParkingSpots, 0), unit: undefined, sub: R.parkingPerApartment === undefined ? undefined : t('{r} per apartment', { r: formatNumber(R.parkingPerApartment, 2) }) }
      ] as k (k.label)}
        <div class="kz">
          <dd class="wert">{k.value}</dd>
          <dt title={k.title}>{k.unit ? `${k.unit} ${k.label}` : k.label}</dt>
          {#if k.sub}<dd class="kz-sub">{k.sub}</dd>{/if}
        </div>
      {/each}
    </dl>

    <section class="block" aria-label={t('Site potential')}>
      <h3>{t('Site potential')}{#if A.siteArea !== undefined}<span class="aside num-aside">{formatNumber(A.siteArea, 0)} <span class="u">m²</span></span>{/if}</h3>
      {#if A.siteArea === undefined}
        <p class="note">{t('Draw a site boundary to see the ratios and the use of the plot.')}</p>
      {:else}
        <Meter
          label={T.far}
          description={t('Floor area ratio: gross floor area / site area.')}
          value={R.floorAreaRatio}
          max={farMax}
          target={report.targets?.far}
        />
        <Meter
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

    <!-- Soll-Ist-Vergleich mit dem Bebauungsplan bzw. der Umgebung (Dok. 75 §4.1); gilt für das ganze Grundstück -->
    {#if zoneId === 'all'}<BplanCompareBlock />{/if}

    <section class="block" aria-label={t('Floor areas')}>
      <h3>{t('Floor areas')}</h3>
      <RankBars rows={chain} label={t('From gross to usable floor area')} labelWidth="6.6rem" />
      {#if houses.rows.length > 1}
        <div class="sub-title">{t('{term} per building', { term: T.gfa })}</div>
        <RankBars rows={houses.rows} label={t('{term} per building', { term: T.gfa })} labelWidth="5.4rem" barHeight={8} onpick={(id) => (ws.selectedId = id)} />
        {#if houses.more}<p class="note">{t('+ {n} smaller buildings', { n: houses.more })}</p>{/if}
      {/if}
    </section>

    {#if useRowsChart.length}
      <section class="block" aria-label={t('Uses')}>
        <h3>{t('Uses')}</h3>
        <RankBars rows={useRowsChart} label={t('{term} per use', { term: T.gfa })} labelWidth="6.6rem" barHeight={12} />
        <dl class="use-leads">
          {#each useRowsChart.filter((r) => r.lead) as r (r.key)}
            <dt>{r.label}</dt><dd>{r.lead}</dd>
          {/each}
        </dl>
        <p class="note">{t('Key figures of non-residential uses are guide values from the use profile.')}</p>
      </section>
    {/if}

    <section class="block" aria-label={t('Unit mix')}>
      <h3>
        {t('Unit mix')}
        {#if mix.total}
          <span class="aside" class:warn={mix.compliance < 0.7}>
            {#if mix.compliance < 0.7}<Icon name="alert" size={13} />{/if}{t('{pct} % on target', { pct: pct(mix.compliance) })}
          </span>
        {/if}
      </h3>
      {#if !mix.total}
        <p class="note">{t('No apartments yet.')}</p>
      {:else}
        <RankBars rows={mixRowsChart} label={t('Unit mix: actual share and target')} labelWidth="5.4rem" barHeight={24} />
        <div class="key" aria-hidden="true">
          <span><i class="k-bar"></i>{t('Actual')}</span>
          <span><i class="k-mark"></i>{t('Target')}</span>
          <span class="k-n">{t('Share · number')}</span>
        </div>
        <div class="actions">
          <Button size="small" variant="secondary" loading={optimizing} disabled={optimizing || ws.readOnly} onclick={optimize}>{t('Optimise unit mix')}</Button>
          <Button size="small" variant="ghost" icon="target" onclick={editTargets}>{t('Edit targets')}</Button>
        </div>
      {/if}
    </section>

    <section class="block" aria-label={t('Parking')}>
      <h3>{t('Parking')}</h3>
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
    <h3>{t('Unit mix')}</h3>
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
      <Button size="small" variant="primary" loading={optimizing} disabled={optimizing || ws.readOnly} onclick={optimize}>{t('Optimise unit mix')}</Button>
      <p class="note">{t('Target: taken from the generation settings, editable here. The optimiser picks other unit layouts per building section; buildings stay in place.')}</p>
    {/if}
  </section>
{/if}
{/if}
{#if ws.stats.approximate}
  <p class="approx">{t('Some values are estimated until type plans are recalculated.')}</p>
{/if}


<style>
  /* Website-Sprache (18.11.2026): Abschnitte zwischen Haarlinien, Werte in Geist Mono Variable, Tabellen wie `.gr-mix__tabelle`,
     Balken Radius 2 in Fliedertönen; Verstoß gelborange. */
  .controls {
    display: flex;
    align-items: center;
    flex-wrap: wrap;
    gap: 8px;
    margin-bottom: 12px;
  }
  .spacer {
    flex: 1;
  }
  /* Kennzahlen als 2 × 2 große Zahlen (Lovable-Mockup Auswerten): Zahl groß in Geist, Einheit und Name klein darunter */
  .kennzahlen {
    margin: 0;
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: 16px 12px;
  }
  .kz {
    display: flex;
    flex-direction: column;
    gap: 2px;
    min-width: 0;
  }
  .kz .wert {
    order: -1;
    margin: 0;
    font-family: var(--font-family-sans);
    font-size: var(--p-schrift-24);
    font-weight: var(--p-gewicht-betont);
    line-height: var(--p-zeile-titel);
    letter-spacing: -0.02em;
    font-variant-numeric: tabular-nums;
    color: var(--ink);
    white-space: nowrap;
  }
  /* Typstufen deutlicher (02.12.2026): Name und Unterzeile 12 px statt 11/10 px */
  .kz dt {
    font-size: var(--p-schrift-12);
    color: var(--ink-60);
  }
  .kz-sub {
    margin: 0;
    font: var(--p-schrift-12)/var(--p-zeile-klein) var(--font-family-sans);
    color: var(--ink-60);
  }
  .block {
    display: flex;
    flex-direction: column;
    gap: 12px;
    margin: 16px -16px 0;
    padding: 16px 16px 0;
    border-top: 1px solid var(--fog);
  }
  /* Abschnittstitel h3 statt h4 (kein Sprung nach dem Panel-h2), 13 px 500 Graphit (02.12.2026) */
  h3 {
    display: flex;
    align-items: center;
    gap: 8px;
    margin: 0 0 2px;
    font-size: var(--p-schrift-13);
    font-weight: var(--p-gewicht-betont);
    letter-spacing: 0;
    color: var(--tinte);
  }
  .aside {
    margin-left: auto;
    display: inline-flex;
    align-items: center;
    gap: 4px;
    font-size: var(--ui-fs-1);
    font-weight: var(--p-gewicht-normal);
    color: var(--tinte-2);
    font-variant-numeric: tabular-nums;
  }
  /* reiner Wert (Grundstücksfläche) in Geist Mono Variable */
  .num-aside {
    font: 500 var(--p-schrift-15) var(--font-family-sans); /* Wert 15 px (02.12.2026) */
    color: var(--tinte);
  }
  .num-aside .u {
    font-weight: var(--p-gewicht-normal);
    font-size: var(--p-schrift-12);
    color: var(--tinte-2);
  }
  .aside.warn {
    color: var(--ui-warn-text);
  }
  .aside.warn :global(svg),
  .note.warn :global(svg) {
    color: var(--ui-warn);
  }
  .sub-title {
    margin-top: 4px;
    font-size: var(--ui-fs-1);
    color: var(--tinte-2);
  }
  .key {
    display: flex;
    align-items: center;
    gap: 12px;
    font-size: var(--p-schrift-12);
    color: var(--tinte-2);
  }
  .key span {
    display: inline-flex;
    align-items: center;
    gap: 4px;
  }
  .k-n {
    margin-left: auto;
  }
  .k-bar {
    width: 12px;
    height: 6px;
    border-radius: var(--r-balken);
    background: var(--v-300);
  }
  .k-mark {
    width: 1.5px;
    height: 12px;
    background: var(--tinte);
  }
  .actions {
    display: flex;
    flex-wrap: wrap;
    gap: 8px;
  }
  /* leerer Zustand: Satz, kein Symbol */
  .empty {
    display: flex;
    flex-direction: column;
    gap: 4px;
    padding: 8px 0;
  }
  .empty p {
    margin: 0;
    color: var(--tinte);
    font-size: var(--ui-fs-titel);
    font-weight: var(--p-gewicht-betont);
    letter-spacing: -0.01em;
  }
  .note,
  .empty .note {
    margin: 0;
    font-size: var(--ui-fs-1);
    font-weight: var(--p-gewicht-normal);
    letter-spacing: 0;
    line-height: var(--p-zeile-klein);
    color: var(--tinte-2);
  }
  .note.warn {
    display: flex;
    align-items: center;
    gap: 4px;
    color: var(--ui-warn-text);
  }

  /* Tabellenansicht */
  /* Filter als Chips (Mehrfachwahl, 24 hoch): gewählt = weiße Kachel mit Petrol-Kante */
  .tabs {
    display: flex;
    flex-wrap: wrap;
    gap: 8px;
    margin-bottom: 12px;
  }
  .tab {
    height: var(--h-mini);
    padding: 0 8px;
    border-radius: var(--r-knopf-s);
    box-shadow: inset 0 0 0 1px var(--linie-knopf);
    background: var(--white);
    font-size: var(--p-schrift-12);
    font-weight: var(--p-gewicht-betont);
    color: var(--tinte-2);
    transition: color var(--p-dauer-bedien) var(--p-kurve-aus), background-color var(--p-dauer-bedien) var(--p-kurve-aus), box-shadow var(--p-dauer-bedien) var(--p-kurve-aus);
  }
  @media (hover: hover) and (pointer: fine) {
  .tab:hover {
    color: var(--tinte);
    box-shadow: inset 0 0 0 1px var(--tinte);
  }
}
  .tab.active {
    color: var(--tinte);
    background: var(--white);
    box-shadow: var(--wahl-kante);
  }
  .tab:focus-visible {
    outline: 2px solid var(--fokus);
    outline-offset: 2px;
  }
  .mix {
    display: flex;
    flex-direction: column;
    gap: 8px;
    margin-top: 12px;
    padding-top: 12px;
    border-top: 1px solid var(--linie-2);
  }
  .mix:first-child {
    margin-top: 0;
    padding-top: 0;
    border-top: 0;
  }
  .score {
    display: flex;
    align-items: baseline;
    gap: 8px;
    color: var(--tinte-2);
    font-size: var(--ui-fs-1);
  }
  .score .value {
    font: var(--p-gewicht-betont) var(--p-schrift-20)/var(--p-zeile-eng) var(--font-family-mono);
    letter-spacing: -0.03em;
    color: var(--tinte);
    font-variant-numeric: tabular-nums;
  }
  .score.bad .value {
    color: var(--ui-warn-text);
  }
  .meter {
    height: 6px;
    border-radius: var(--r-balken);
    background: var(--segment);
    overflow: hidden;
  }
  .meter span {
    display: block;
    height: 100%;
    border-radius: var(--r-balken);
    background: var(--graphite-75); /* ≥ 3:1 gegen die Spur (02.12.2026) */
  }
  .score.bad + .meter span {
    background: var(--ui-warn);
  }
  table {
    width: 100%;
    border-collapse: collapse;
    font-size: var(--fs-ui);
  }
  th {
    text-align: left;
    font-size: var(--ui-fs-1);
    font-weight: var(--p-gewicht-normal);
    color: var(--tinte-2);
    padding: 0 0 8px;
    border-bottom: 1px solid var(--tinte);
  }
  td {
    padding: 8px 0;
    color: var(--tinte);
    border-bottom: 1px solid var(--linie-2);
  }
  .num {
    text-align: right;
    white-space: nowrap;
    font: 500 var(--p-schrift-13) / 16px var(--font-family-sans); /* Werte 13 px (02.12.2026) */
    font-variant-numeric: tabular-nums;
  }
  th.num {
    font: 400 var(--ui-fs-1) var(--font-family-sans);
  }
  td.off {
    color: var(--ui-warn-text);
  }
  .count {
    font-weight: var(--p-gewicht-normal);
    font-size: var(--p-schrift-12);
    color: var(--tinte-2);
  }
  .bars {
    width: 34%;
    padding-left: 12px;
  }
  .bar {
    display: block;
    height: 4px;
    min-width: 1px;
    border-radius: var(--r-balken);
  }
  .bar.target {
    background: var(--v-200);
    margin-bottom: 2px;
  }
  .bar.actual {
    background: var(--v-500);
  }
  .target-input {
    width: 3.2rem;
    height: var(--h-bedien);
    box-sizing: border-box;
    padding: 0 6px;
    text-align: right;
    border: 1px solid var(--p-farbe-linie-stark); /* Feldrand sichtbar statt Frost-Linie 1,4:1 (02.12.2026) */
    border-radius: var(--r-knopf-s);
    background: var(--white);
    color: inherit;
    font: inherit;
    transition: border-color var(--p-dauer-bedien) var(--p-kurve-aus), box-shadow var(--p-dauer-bedien) var(--p-kurve-aus);
  }
  @media (hover: hover) and (pointer: fine) {
  .target-input:hover:not(:disabled) {
    border-color: var(--p-farbe-text-2);
  }
}
  .target-input:focus {
    outline: none;
    border-color: var(--zustand);
    outline: 2px solid var(--fokus);
    outline-offset: 2px;
  }
  .warn {
    margin: 0;
    font-size: var(--ui-fs-1);
    color: var(--ui-warn-text);
  }
  .approx {
    margin: 12px 0 0;
    font-size: var(--ui-fs-1);
    line-height: var(--p-zeile-klein);
    color: var(--tinte-2);
  }
  .use-leads {
    display: grid;
    grid-template-columns: 6.6rem 1fr;
    gap: 2px 8px;
    margin: 8px 0 0;
    font-size: var(--fs-ui);
    color: var(--tinte-2);
  }
  .use-leads dd {
    margin: 0;
    color: var(--tinte);
  }
</style>
