<script lang="ts">
  // Layout-Blätter für die Präsentation (Lauf 2, 2026-11-10): fertige Seiten im Querformat aus dem aktuellen Szenario –
  // Grundstückspotenzial (Lageplan + Kennzahlen), Flächen & Wohnungen, Visualisierung, Grundriss.
  // Jede Seite hat das logische Maß 1400 × 990 px (Seitenverhältnis DIN A); Vorschau und Druck skalieren sie nur.
  import Icon from '../components/ui/Icon.svelte';
  import IconButton from '../components/ui/IconButton.svelte';
  import Button from '../components/ui/Button.svelte';
  import SegmentedControl from '../components/ui/SegmentedControl.svelte';
  import Glyph, { unitRooms } from '../components/ui/Glyph.svelte';
  import StatTile from '../components/charts/StatTile.svelte';
  import Meter from '../components/charts/Meter.svelte';
  import SegmentBar from '../components/charts/SegmentBar.svelte';
  import RankBars from '../components/charts/RankBars.svelte';
  import FloorPlanFigure from './FloorPlanFigure.svelte';
  import { getWorkspace } from '../lib/workspace/context';
  import { buildReport, buildingBars, chainBars, mixBars, niceMax, parkingDemand } from '../lib/workspace/report';
  import { PLAN_COLORS, sitePlanModel, sitePlanSVG } from '../lib/workspace/sitePlan';
  import { extractFloor, unitFloors } from '../lib/workspace/floorPlan';
  import { plan } from '../lib/workspace/planState.svelte';
  import { objectLabel } from '../lib/workspace/factory';
  import { unitRows } from '../lib/export/tables';
  import { siteTerrain } from '../lib/scene/terrain';
  import { unitTypeColor } from '../lib/scene/SceneView';
  import { footprintPolygon, localToLonLat, transformPoints } from '../lib/util/geo';
  import { formatNumber } from '../lib/util/math';
  import { openUpgrade, persisted, storage } from '../lib/stores/ui';
  import { EXPORT_GATE } from '../lib/config';
  import { planType } from '../lib/stores/session';
  import type { StatNorm } from '../lib/workspace/statistics';
  import type { BuildingObject, ContextBuildingNormalized } from '../lib/types';
  import { t } from '../lib/i18n/index.svelte';
  import { variantName } from '../lib/workspace/variants';
  import { environmentData } from '../lib/workspace/environmentData.svelte';
  import { environmentReportRows, hazardHints, hazardStatusLines, originLabel, overrideCount } from '../lib/workspace/environment';

  interface Props {
    open: boolean;
    contextBuildings: ContextBuildingNormalized[];
    onExport: () => void;
  }
  let { open = $bindable(), contextBuildings, onExport }: Props = $props();
  const ws = getWorkspace();

  // ---- Inhalt -------------------------------------------------------------
  const norm = persisted<StatNorm>('statisticsNorm', 'din');
  const order = $derived(ws.unitAreaSpans.map((a) => a.name));
  const report = $derived(buildReport(ws.stats, ws.stats, { norm: $norm, mixTarget: ws.mixTarget, objects: ws.objects, saved: storage.get<any[]>('buildableAreasInputs', []) }));
  const A = $derived(report.areas);
  const Q = $derived(report.quantities);
  const R = $derived(report.ratios);
  const T = $derived(report.term);
  const chain = $derived(chainBars(report));
  const houses = $derived(buildingBars(report, 10));
  const mixRows = $derived(mixBars(report, (ty) => unitTypeColor(ty, order)));
  const parking = $derived(parkingDemand(report));
  const farMax = $derived(niceMax(Math.max(R.floorAreaRatio ?? 0, report.targets?.far ?? 0, 0.1) * 1.1));
  const scrMax = $derived(Math.min(1, niceMax(Math.max(R.siteCoverageRatio ?? 0, report.targets?.scrMax ?? 0, 0.1) * 1.1)));
  /** apartments per type: number, mean and total area (from the detailed buildings) */
  const typeRows = $derived.by(() => {
    const m = new Map<string, { n: number; nia: number }>();
    const types = new Set(order);
    for (const u of unitRows(ws.objects)) {
      if (!types.has(u.type)) continue; // commercial and special units are not part of the apartment mix
      const e = m.get(u.type) ?? { n: 0, nia: 0 };
      e.n += 1;
      e.nia += u.nia;
      m.set(u.type, e);
    }
    const total = [...m.values()].reduce((a, e) => a + e.n, 0);
    return [...m].map(([type, e]) => ({ type, n: e.n, share: e.n / total, avg: e.nia / e.n, sum: e.nia })).sort((a, b) => order.indexOf(a.type) - order.indexOf(b.type));
  });
  const ratioRows = $derived(
    (
      [
        ['floors', T.far, R.floorAreaRatio === undefined ? null : formatNumber(R.floorAreaRatio, 2), ''],
        ['zone-site', T.scr, R.siteCoverageRatio === undefined ? null : formatNumber(R.siteCoverageRatio, 2), ''],
        ['layout', `${T.nia} / ${T.gfa}`, R.niaGfaRatio === undefined ? null : formatNumber(R.niaGfaRatio * 100, 0), '%'],
        ['floors', t('Average floors'), Q.numberOfBuildings ? formatNumber(Q.averageFloors, 1) : null, ''],
        ['units', t('Average apartment size'), Q.numberOfUnits ? formatNumber(A.averageUnitSize, 1) : null, 'm²'],
        ['car', t('Parking spots per apartment'), R.parkingPerApartment === undefined ? null : formatNumber(R.parkingPerApartment, 2), '']
      ] as [string, string, string | null, string][]
    ).filter((r) => r[2] !== null)
  );
  const pct = (v: number) => formatNumber(v * 100, 0);
  const n0 = (v: number) => formatNumber(v, 0);

  const model = $derived(sitePlanModel(ws.objects, { floors: new Map(ws.stats.buildings.map((b) => [b.buildingId, b.floors])), context: contextBuildings }));
  /** frame of the site plan on sheet 1 (px): 800 × 716 */
  const planSvg = $derived(model.empty ? '' : sitePlanSVG(model, { aspect: 800 / 716, title: t('Site plan') }));
  const planLayers = $derived(new Set(model.shapes.map((s) => s.layer)));

  /** elevation and slope on the plot (only with a loaded terrain model) */
  const terrain = $derived.by(() => {
    const dem = ws.terrainDem;
    if (!dem) return null;
    const zones = ws.objects.filter((o) => o.type === 'zone') as any[];
    const sites = zones.filter((z) => z.properties?.type === 'site-boundary');
    const plot = (sites.length ? sites : zones.filter((z) => z.properties?.type === 'generative-zone'))[0];
    if (!plot) return null;
    return siteTerrain(dem, transformPoints(footprintPolygon(plot.footprint), plot.transformation), (p) => localToLonLat(p, ws.referencePoint));
  });

  /** floor plan sheet: the building chosen in the step "Floor plans", else the first one with apartments */
  const detailed = $derived(ws.objects.filter((o): o is BuildingObject => o.type === 'building' && o.detailing.type === 'detailed' && unitFloors(o as BuildingObject).length > 0));
  const fpBuilding = $derived(detailed.find((b) => b.id === plan.buildingId) ?? detailed[0]);
  const fpFloor = $derived.by(() => {
    if (!fpBuilding) return 0;
    const fl = unitFloors(fpBuilding);
    return fpBuilding.id === plan.buildingId && fl.includes(plan.floor) ? plan.floor : (fl.find((f) => f >= 1) ?? fl[0]);
  });
  const fp = $derived(fpBuilding ? extractFloor(fpBuilding, fpFloor) : null);
  const fpTypes = $derived.by(() => {
    const m = new Map<string, { n: number; nia: number }>();
    for (const u of fp?.units ?? []) {
      const e = m.get(u.type) ?? { n: 0, nia: 0 };
      e.n += 1;
      e.nia += u.nia;
      m.set(u.type, e);
    }
    return [...m].map(([type, e]) => ({ type, n: e.n, avg: e.nia / e.n, sum: e.nia })).sort((a, b) => order.indexOf(a.type) - order.indexOf(b.type));
  });
  const floorLabel = (f: number) => (f === 0 ? t('Ground floor') : t('{n}. floor', { n: f }));

  /**
   * Umwelt (Dok. 49, Paket U4): Fassadenwerte, Standortgefahren und Quellen eines Gebäudes mit geladenen Umweltdaten oder
   * eigenen Korrekturen – das im Schritt „Grundrisse“ gewählte, sonst das erste. Orientierend, ersetzt kein Gutachten.
   */
  const ENV_ROWS_MAX = 20;
  const envBuildings = $derived(
    ws.objects.filter((o): o is BuildingObject => o.type === 'building' && o.detailing.type === 'detailed' && (!!environmentData.of(o as BuildingObject) || overrideCount(o as BuildingObject) > 0))
  );
  const envBuilding = $derived(envBuildings.find((b) => b.id === plan.buildingId) ?? envBuildings[0]);
  const envData = $derived(envBuilding ? environmentData.of(envBuilding) : null);
  const envRows = $derived(envBuilding ? environmentReportRows(envBuilding, envData) : []);
  const envHints = $derived(hazardHints(envData?.hazards));
  const envStatus = $derived(envData ? hazardStatusLines(envData, envHints) : []);

  // ---- Blätter ------------------------------------------------------------
  type SheetKey = 'site' | 'areas' | 'view' | 'plans' | 'env';
  const SHEETS = $derived<{ key: SheetKey; icon: string; title: string; available: boolean }[]>([
    { key: 'site', icon: 'potential', title: t('Site potential'), available: true },
    { key: 'areas', icon: 'area', title: t('Areas and apartments'), available: Q.numberOfBuildings > 0 },
    { key: 'view', icon: 'cube', title: t('Visualisation'), available: true },
    { key: 'plans', icon: 'step-plans', title: t('Floor plan'), available: !!fp },
    { key: 'env', icon: 'globe', title: t('Environment'), available: !!envBuilding }
  ]);
  const chosen = persisted<Partial<Record<SheetKey, boolean>>>('reportSheets', { site: true, areas: true, view: true, plans: true, env: true });
  /** gespeicherte Auswahl älterer Fassung kennt neue Blätter nicht: dann gewählt */
  const isChosen = (k: SheetKey) => $chosen[k] ?? true;
  const pages = $derived(SHEETS.filter((s) => s.available && isChosen(s.key)));
  const pageNo = (k: SheetKey) => pages.findIndex((p) => p.key === k) + 1;
  const format = persisted<'a3' | 'a4'>('reportFormat', 'a3');

  // ---- Bild der Szene: einmal beim Öffnen, in Blattproportion ------------------
  let shot = $state('');
  function capture() {
    try {
      shot = ws.view?.capturePNG(2560, 1360) ?? '';
    } catch {
      shot = '';
    }
  }
  $effect(() => {
    if (open) capture();
  });

  // ---- Vorschau-Maßstab -------------------------------------------------------
  const PAGE_W = 1400;
  let stageW = $state(1200);
  const scale = $derived(Math.max(0.3, Math.min(1, (stageW - 48) / PAGE_W)));

  // ---- Druck / PDF: Seiten in eine eigene Wurzel am <body> kopieren, alles andere ausblenden -----
  let pagesEl: HTMLElement | undefined = $state();
  /** px of the paper width at 96 dpi, minus a hair so that rounding never spills onto a second page */
  const PAPER = { a3: 1586.5, a4: 1121.5 };
  function print() {
    if (EXPORT_GATE === 'plan' && $planType === 'FREE') {
      openUpgrade('export');
      return;
    }
    printPages();
  }
  // dev hook like __plotraView: lets the browser check measure the print layout without the plan gate
  if (import.meta.env.DEV) (window as any).__plotraPrintSheets = () => printPages();
  function printPages() {
    if (!pagesEl) return;
    const k = PAPER[$format] / PAGE_W;
    const root = document.createElement('div');
    root.id = 'hk-print-root';
    for (const p of pagesEl.querySelectorAll<HTMLElement>('.page')) {
      const c = p.cloneNode(true) as HTMLElement;
      c.style.zoom = String(k);
      root.appendChild(c);
    }
    const style = document.createElement('style');
    style.textContent =
      `@page{size:${$format === 'a3' ? 'A3' : 'A4'} landscape;margin:0}` +
      `html.hk-printing,html.hk-printing body{background:#fff!important;height:auto!important;min-height:0!important;overflow:visible!important;margin:0!important}` +
      `html.hk-printing body>*:not(#hk-print-root){display:none!important}` +
      `#hk-print-root{display:block}` +
      `#hk-print-root .page{margin:0!important;box-shadow:none!important;border-radius:0!important;break-after:page;page-break-after:always;break-inside:avoid}` +
      `#hk-print-root .page:last-child{break-after:auto;page-break-after:auto}` +
      `#hk-print-root,#hk-print-root *{-webkit-print-color-adjust:exact!important;print-color-adjust:exact!important}`;
    document.head.appendChild(style);
    document.body.appendChild(root);
    document.documentElement.classList.add('hk-printing');
    const title = document.title;
    document.title = `${ws.project?.name ?? 'PLOTRA'} – ${variantName(ws.evaluation?.name)}`.trim();
    let done = false;
    const cleanup = () => {
      if (done) return;
      done = true;
      document.documentElement.classList.remove('hk-printing');
      root.remove();
      style.remove();
      document.title = title;
      window.removeEventListener('afterprint', cleanup);
    };
    window.addEventListener('afterprint', cleanup);
    // give the copied images a moment to decode before the print dialog freezes the page
    // (a timer, not requestAnimationFrame: that one never fires in a background tab)
    setTimeout(() => {
      window.print();
      // browsers without a blocking dialog fire afterprint; the timeout is the safety net
      setTimeout(cleanup, 1500);
    }, 80);
  }

  function onKey(e: KeyboardEvent) {
    if (!open) return;
    if (e.key === 'Escape') {
      e.stopPropagation();
      open = false;
    } else if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'p') {
      e.preventDefault();
      print();
    }
  }
  const today = $derived(new Date().toLocaleDateString(undefined, { year: 'numeric', month: '2-digit', day: '2-digit' }));
  const LEGEND = $derived(
    (
      [
        ['site', t('Site boundary')],
        ['zone', t('Building zone')],
        ['building', t('Buildings · floors')],
        ['parking', t('Parking')],
        ['road', report.norm === 'din' ? t('Traffic') : t('Roads')],
        ['park', report.norm === 'din' ? t('Green') : t('Parks')],
        ['context', t('Surroundings')]
      ] as const
    ).filter(([k]) => planLayers.has(k))
  );
</script>

<svelte:window onkeydowncapture={onKey} />

{#snippet pageHead(key: SheetKey, title: string)}
  <header class="p-head">
    <span class="p-no">{String(pageNo(key)).padStart(2, '0')}</span>
    <h2>{title}</h2>
    <span class="p-proj">
      <strong>{ws.project?.name ?? ''}</strong>
      <span>{variantName(ws.evaluation?.name)}</span>
    </span>
  </header>
{/snippet}
{#snippet pageFoot(key: SheetKey)}
  <footer class="p-foot">
    <span class="p-brand">PLOTRA</span>
    <span class="p-note">{report.approximate ? t('Figures partly estimated from the massing; not a substitute for a survey.') : t('Figures calculated from the scenario geometry.')}</span>
    <span class="p-date">{today}</span>
    <span class="p-page">{pageNo(key)} / {pages.length}</span>
  </footer>
{/snippet}
{#snippet figure(icon: string, label: string, value: string, unit?: string)}
  <div class="fig">
    <span class="fig-l"><Icon name={icon} size={18} />{label}</span>
    <span class="fig-v">{value}{#if unit}<small>{unit}</small>{/if}</span>
  </div>
{/snippet}

{#if open}
  <div class="report" role="dialog" aria-modal="true" aria-label={t('Presentation sheets')}>
    <header class="bar">
      <IconButton icon="arrow-left" label={t('Back to the model')} placement="bottom" onclick={() => (open = false)} />
      <span class="bar-title"><Icon name="layout" size={18} />{t('Presentation sheets')}</span>
      <div class="picks" role="group" aria-label={t('Sheets')}>
        {#each SHEETS as s (s.key)}
          <button
            class="pick"
            class:on={s.available && isChosen(s.key)}
            disabled={!s.available}
            aria-pressed={s.available && isChosen(s.key)}
            title={s.available ? s.title : t('{sheet}: nothing to show yet', { sheet: s.title })}
            onclick={() => chosen.update((c) => ({ ...c, [s.key]: !(c[s.key] ?? true) }))}
          >
            <Icon name={s.icon} size={16} /><span>{s.title}</span>
          </button>
        {/each}
      </div>
      <span class="spacer"></span>
      <SegmentedControl
        label={t('Paper size')}
        value={$format}
        onchange={(v) => format.set(v)}
        options={[
          { value: 'a3', label: 'A3' },
          { value: 'a4', label: 'A4' }
        ]}
      />
      <Button variant="secondary" icon="download" onclick={onExport}>{t('More formats')}</Button>
      <Button variant="primary" icon="print" disabled={!pages.length} onclick={print}>{t('PDF / Print')}</Button>
    </header>

    <div class="stage hk-scroll" bind:clientWidth={stageW}>
      {#if !pages.length}
        <p class="none">{t('Choose at least one sheet.')}</p>
      {/if}
      <div class="pages" bind:this={pagesEl} style:--k={scale}>
        {#each pages as pg (pg.key)}
          <div class="page-slot">
            <article class="page" aria-label={pg.title}>
              {@render pageHead(pg.key, pg.title)}

              {#if pg.key === 'site'}
                <div class="p-body site">
                  <div class="plan-col">
                    <div class="plan-frame">
                      {#if planSvg}{@html planSvg}{:else}<p class="hint">{t('Draw a site boundary or buildings to see the site plan.')}</p>{/if}
                    </div>
                    <ul class="legend">
                      {#each LEGEND as [k, l] (k)}
                        <li>
                          <svg width="26" height="16" viewBox="0 0 26 16" aria-hidden="true">
                            {#if k === 'site'}<rect x="1.5" y="1.5" width="23" height="13" fill="none" stroke={PLAN_COLORS.site} stroke-width="2" stroke-dasharray="8 3 2 3" />
                            {:else if k === 'zone'}<rect x="1.5" y="1.5" width="23" height="13" fill={PLAN_COLORS.zone} fill-opacity="0.07" stroke={PLAN_COLORS.zone} stroke-width="1.4" stroke-dasharray="4 3" />
                            {:else if k === 'building'}<rect x="1" y="1" width="24" height="14" fill={PLAN_COLORS.building} stroke={PLAN_COLORS.buildingLine} stroke-width="1.4" /><text x="13" y="12" font-size="10" font-weight="600" fill="#fff" text-anchor="middle" font-family="DM Sans Variable, DM Sans, sans-serif">IV</text>
                            {:else if k === 'parking'}<rect x="1" y="1" width="24" height="14" fill={PLAN_COLORS.parking} stroke={PLAN_COLORS.parkingLine} stroke-width="1" />
                            {:else}<rect x="0" y="0" width="26" height="16" fill={PLAN_COLORS[k]} />{/if}
                          </svg>{l}
                        </li>
                      {/each}
                    </ul>
                  </div>
                  <div class="side">
                    {#if A.siteArea === undefined}
                      <p class="hint">{t('Draw a site boundary to see the ratios and the use of the plot.')}</p>
                    {:else}
                      <div class="hero">
                        <span class="hero-l"><Icon name="zone-site" size={20} />{t('Site area')}</span>
                        <span class="hero-v">{n0(A.siteArea)}<small>m²</small></span>
                      </div>
                      <section class="blk">
                        <h3>{t('Density')}</h3>
                        <Meter icon="floors" label={T.far} description={t('Floor area ratio: gross floor area / site area.')} value={R.floorAreaRatio} max={farMax} target={report.targets?.far} />
                        <Meter icon="zone-site" label={T.scr} description={t('Site coverage ratio: built-up area / site area.')} value={R.siteCoverageRatio} max={scrMax} range={report.targets ? [report.targets.scrMin, report.targets.scrMax] : undefined} />
                      </section>
                      <section class="blk">
                        <h3>{t('Use of the plot')}</h3>
                        <SegmentBar segments={report.site.segments} label={t('Use of the plot')} height={26} />
                      </section>
                    {/if}
                    <section class="blk figs">
                      {@render figure('area', T.gfa, n0(A.grossFloorArea), 'm²')}
                      {@render figure('units', t('Apartments'), n0(Q.numberOfUnits))}
                      {@render figure('building', t('Buildings'), n0(Q.numberOfBuildings))}
                      {@render figure('car', t('Parking spots'), n0(Q.numberOfParkingSpots))}
                    </section>
                    {#if terrain}
                      <section class="blk terrain">
                        <h3>{t('Terrain')}</h3>
                        <div class="terrain-row">
                          <Glyph kind="slope" value={terrain.meanSlope} size={44} strokeWidth={1.3} />
                          <dl>
                            <div><dt>{t('Elevation')}</dt><dd>{formatNumber(terrain.min, 1)} – {formatNumber(terrain.max, 1)} <small>m</small></dd></div>
                            <div><dt>{t('Height difference')}</dt><dd>{formatNumber(terrain.max - terrain.min, 1)} <small>m</small></dd></div>
                            <div><dt>{t('Mean slope')}</dt><dd>{formatNumber(terrain.meanSlope, 1)} <small>%</small></dd></div>
                          </dl>
                        </div>
                      </section>
                    {/if}
                  </div>
                </div>
              {:else if pg.key === 'areas'}
                <div class="p-body areas">
                  <div class="tiles">
                    <StatTile icon="area" label={T.gfa} title={t('Gross floor area')} value={n0(A.grossFloorArea)} unit="m²" sub={t('{n} buildings · avg. {f} floors', { n: Q.numberOfBuildings, f: formatNumber(Q.averageFloors, 1) })} />
                    <StatTile icon="layout" label={T.nia} title={t('Net internal area')} value={n0(A.netInternalArea)} unit="m²" sub={R.niaGfaRatio === undefined ? undefined : t('{pct} of the {term}', { pct: `${pct(R.niaGfaRatio)} %`, term: T.gfa })} />
                    <StatTile icon="units" label={t('Apartments')} value={n0(Q.numberOfUnits)} sub={Q.numberOfUnits ? t('avg. {a} m²', { a: n0(A.averageUnitSize) }) : undefined} />
                    <StatTile icon="car" label={t('Parking spots')} value={n0(Q.numberOfParkingSpots)} sub={R.parkingPerApartment === undefined ? undefined : t('{r} per apartment', { r: formatNumber(R.parkingPerApartment, 2) })} />
                  </div>
                  <div class="cols">
                    <div class="col">
                      <section class="blk">
                        <h3><Icon name="area" size={18} />{t('From gross to usable floor area')}</h3>
                        <RankBars rows={chain} label={t('From gross to usable floor area')} labelWidth="11rem" barHeight={16} />
                      </section>
                      {#if houses.rows.length > 1}
                        <section class="blk">
                          <h3><Icon name="building" size={18} />{t('{term} per building', { term: T.gfa })}</h3>
                          <RankBars rows={houses.rows} label={t('{term} per building', { term: T.gfa })} labelWidth="11rem" barHeight={12} />
                          {#if houses.more}<p class="hint small">{t('+ {n} smaller buildings', { n: houses.more })}</p>{/if}
                        </section>
                      {/if}
                      <section class="blk">
                        <h3><Icon name="chart" size={18} />{t('Key ratios')}</h3>
                        <table class="tbl">
                          <tbody>
                            {#each ratioRows as [icon, label, value, unit] (label)}
                              <tr>
                                <td><span class="ty"><Icon name={icon} size={18} />{label}</span></td>
                                <td class="r strong">{value}{#if unit}<small>{unit}</small>{/if}</td>
                              </tr>
                            {/each}
                          </tbody>
                        </table>
                      </section>
                    </div>
                    <div class="col">
                      <section class="blk">
                        <h3>
                          <Icon name="mix" size={18} />{t('Unit mix')}
                          {#if report.mix.total}<span class="aside">{t('{pct} % on target', { pct: pct(report.mix.compliance) })}</span>{/if}
                        </h3>
                        {#if !report.mix.total}
                          <p class="hint small">{t('No apartments yet.')}</p>
                        {:else}
                          <RankBars rows={mixRows} label={t('Unit mix: actual share and target')} labelWidth="7rem" barHeight={16}>
                            {#snippet lead(r)}<Glyph kind="unit" value={unitRooms(r.key)} color={r.color} size={26} />{/snippet}
                          </RankBars>
                          <div class="key" aria-hidden="true">
                            <span><i class="k-bar"></i>{t('Actual')}</span>
                            <span><i class="k-mark"></i>{t('Target')}</span>
                            <span class="k-n">{t('Share · number')}</span>
                          </div>
                          {#if typeRows.length}
                            <table class="tbl mixtbl">
                              <thead>
                                <tr><th>{t('Type')}</th><th class="r">{t('Number')}</th><th class="r">{t('Share')}</th><th class="r">{t('avg. m²')}</th><th class="r">{t('Total m²')}</th></tr>
                              </thead>
                              <tbody>
                                {#each typeRows as r (r.type)}
                                  <tr>
                                    <td><span class="ty"><i class="sw" style:background={unitTypeColor(r.type, order)}></i>{t(r.type)}</span></td>
                                    <td class="r">{r.n}</td>
                                    <td class="r">{pct(r.share)} %</td>
                                    <td class="r">{formatNumber(r.avg, 1)}</td>
                                    <td class="r">{n0(r.sum)}</td>
                                  </tr>
                                {/each}
                              </tbody>
                            </table>
                          {/if}
                        {/if}
                      </section>
                      <section class="blk">
                        <h3><Icon name="car" size={18} />{t('Parking')}</h3>
                        <Meter label={t('Parking spots')} value={parking.spots} max={parking.max} decimals={0} target={parking.required} targetLabel={t('Demand')} />
                      </section>
                    </div>
                  </div>
                </div>
              {:else if pg.key === 'view'}
                <div class="p-body view">
                  <div class="shot">
                    {#if shot}<img src={shot} alt={t('View of the 3D model')} />{:else}<p class="hint">{t('The view of the 3D model could not be captured.')}</p>{/if}
                  </div>
                  <div class="strip">
                    {#if A.siteArea !== undefined}{@render figure('zone-site', t('Site area'), n0(A.siteArea), 'm²')}{/if}
                    {@render figure('area', T.gfa, n0(A.grossFloorArea), 'm²')}
                    {#if R.floorAreaRatio !== undefined}{@render figure('floors', T.far, formatNumber(R.floorAreaRatio, 2))}{/if}
                    {#if R.siteCoverageRatio !== undefined}{@render figure('potential', T.scr, formatNumber(R.siteCoverageRatio, 2))}{/if}
                    {@render figure('units', t('Apartments'), n0(Q.numberOfUnits))}
                    {@render figure('car', t('Parking spots'), n0(Q.numberOfParkingSpots))}
                  </div>
                </div>
              {:else if pg.key === 'plans' && fpBuilding && fp}
                <div class="p-body plans">
                  <div class="fp-frame">
                    <FloorPlanFigure building={fpBuilding} floor={fpFloor} {order} title={`${objectLabel(fpBuilding)}, ${floorLabel(fpFloor)}`} />
                  </div>
                  <div class="side">
                    <div class="hero">
                      <span class="hero-l"><Icon name="building" size={20} />{objectLabel(fpBuilding)}</span>
                      <span class="hero-v sm">{floorLabel(fpFloor)}</span>
                    </div>
                    <section class="blk">
                      <h3>{t('Apartments on this floor')}</h3>
                      <table class="tbl">
                        <thead>
                          <tr><th>{t('Type')}</th><th class="r">{t('Number')}</th><th class="r">{t('avg. m²')}</th><th class="r">{t('Total m²')}</th></tr>
                        </thead>
                        <tbody>
                          {#each fpTypes as r (r.type)}
                            <tr>
                              <td><span class="ty"><Glyph kind="unit" value={unitRooms(r.type)} color={unitTypeColor(r.type, order)} size={24} />{t(r.type)}</span></td>
                              <td class="r">{r.n}</td>
                              <td class="r">{formatNumber(r.avg, 1)}</td>
                              <td class="r">{n0(r.sum)}</td>
                            </tr>
                          {/each}
                        </tbody>
                        <tfoot>
                          <tr><td>{t('Total')}</td><td class="r">{fp.units.length}</td><td class="r"></td><td class="r">{n0(fp.units.reduce((s, u) => s + u.nia, 0))}</td></tr>
                        </tfoot>
                      </table>
                    </section>
                    <p class="hint small">{t('Room zoning stage 1 (schematic): living rooms on the facade, bath and hall on the core side. Furniture, WoFlV and daylight follow.')}</p>
                  </div>
                </div>
              {:else if pg.key === 'env' && envBuilding}
                <div class="p-body env" data-testid="report-environment">
                  <section class="env-main">
                    <h3><Icon name="building" size={18} />{objectLabel(envBuilding)}<span class="aside">{t('Noise and sunlight per facade')}</span></h3>
                    <table class="tbl env-tbl">
                      <thead>
                        <tr><th>{t('Section')}</th><th>{t('Facade')}</th><th>{t('Noise')}</th><th>{t('Sun')}</th></tr>
                      </thead>
                      <tbody>
                        {#each envRows.slice(0, ENV_ROWS_MAX) as r (`${r.blockIndex}-${r.side}`)}
                          <tr>
                            <td>{r.blockIndex + 1}</td>
                            <td>{r.label}</td>
                            <td><span class="ev">{#if r.noiseColor}<i style:background={r.noiseColor}></i>{/if}{r.noise}<small class="eo">{originLabel(r.noiseOrigin, 'noise')}</small></span></td>
                            <td><span class="ev">{#if r.sunColor}<i style:background={r.sunColor}></i>{/if}{r.sun}<small class="eo">{originLabel(r.sunOrigin, 'sun')}</small></span></td>
                          </tr>
                        {/each}
                      </tbody>
                    </table>
                    {#if envRows.length > ENV_ROWS_MAX}
                      <p class="hint small">{t('{n} more facades – see the panel “Environment” in the app.', { n: envRows.length - ENV_ROWS_MAX })}</p>
                    {/if}
                    {#if !envData}
                      <p class="hint small">{t('Environmental data not loaded – only your own corrections and the standard assumptions are shown.')}</p>
                    {/if}
                  </section>
                  <div class="side">
                    <section class="blk">
                      <h3>{t('Site hazards')}</h3>
                      <ul class="env-list">
                        {#each envHints as h (h.id)}<li class={h.severity}>{h.text}</li>{/each}
                        {#each envStatus as l (l.kind)}<li class="st {l.kind}">{l.text}</li>{/each}
                        {#if !envData}<li class="st unchecked">{t('Not checked: environmental data not loaded.')}</li>{/if}
                      </ul>
                    </section>
                    {#if envData}
                      <section class="blk">
                        <h3>{t('Sources')}</h3>
                        <ul class="env-list src">
                          {#each envData.sources as s (s.id)}
                            <li class:bad={!s.ok}><strong>{s.name_de}</strong>{s.attribution ? ` · ${s.attribution}` : ''}{!s.ok ? ` – ${t('not available')}${s.reason_de ? `: ${s.reason_de}` : ''}` : ''}</li>
                          {/each}
                          {#if !envData.sources.length}<li class="st unchecked">{t('No map service answered for this site.')}</li>{/if}
                        </ul>
                      </section>
                    {/if}
                    <p class="hint small">{t('Derived values for orientation only – they do not replace a noise, daylight or flood expert report.')}</p>
                  </div>
                </div>
              {/if}

              {@render pageFoot(pg.key)}
            </article>
          </div>
        {/each}
      </div>
    </div>
  </div>
{/if}

<style>
  .report {
    position: fixed;
    inset: 0;
    z-index: 1050;
    display: flex;
    flex-direction: column;
    background: var(--ui-sunken);
    color: var(--ui-text);
  }
  .bar {
    display: flex;
    align-items: center;
    gap: 12px;
    padding: 8px 16px;
    background: var(--ui-surface);
    border-bottom: 1px solid var(--ui-line);
    flex-shrink: 0;
    flex-wrap: wrap;
  }
  .bar-title {
    display: inline-flex;
    align-items: center;
    gap: 8px;
    font-size: var(--ui-fs-3);
    font-weight: 600;
    margin-right: 8px;
    white-space: nowrap;
  }
  .picks {
    display: flex;
    gap: 6px;
    flex-wrap: wrap;
  }
  .pick {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    height: 32px;
    padding: 0 10px;
    border-radius: var(--ui-r-sm);
    border: 1px solid var(--ui-line);
    background: var(--ui-surface);
    color: var(--ui-text-2);
    font-size: var(--ui-fs-2);
    white-space: nowrap;
    transition: background var(--ui-fast) var(--ui-ease), color var(--ui-fast) var(--ui-ease), border-color var(--ui-fast) var(--ui-ease);
  }
  .pick:hover:not(:disabled) {
    background: var(--ui-hover);
  }
  .pick.on {
    background: var(--ui-accent-soft);
    border-color: var(--ui-accent-line);
    color: var(--ui-accent-ink);
    font-weight: 500;
  }
  .pick:disabled {
    opacity: 0.45;
    cursor: not-allowed;
  }
  .pick:focus-visible {
    outline: 2px solid var(--ui-select);
    outline-offset: 2px;
  }
  .spacer {
    flex: 1;
  }
  .stage {
    flex: 1;
    min-height: 0;
    overflow: auto;
    padding: 24px;
  }
  .none {
    text-align: center;
    color: var(--ui-text-2);
    margin-top: 80px;
  }
  .pages {
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 24px;
  }
  /* the slot takes the scaled size, the page keeps its logical size */
  .page-slot {
    width: calc(1400px * var(--k));
    height: calc(990px * var(--k));
    flex-shrink: 0;
  }
  .page-slot .page {
    transform: scale(var(--k));
    transform-origin: 0 0;
  }

  /* ---- Seite: 1400 × 990, alles darin in festen px ---- */
  .page {
    --chart-fs: 15px;
    --chart-fs-strong: 21px;
    --chart-fs-value: 34px;
    box-sizing: border-box;
    width: 1400px;
    height: 990px;
    padding: 40px 48px 30px;
    display: flex;
    flex-direction: column;
    background: #fff;
    color: var(--ui-text);
    font-size: 15px;
    line-height: 1.4;
    box-shadow: 0 1px 3px rgba(27, 24, 24, 0.08), 0 12px 32px rgba(27, 24, 24, 0.1);
    overflow: hidden;
  }
  .p-head {
    display: flex;
    align-items: baseline;
    gap: 16px;
    padding-bottom: 14px;
    border-bottom: 2px solid var(--ui-text);
    flex-shrink: 0;
  }
  .p-no {
    font-size: 15px;
    font-weight: 600;
    color: var(--ui-accent-strong);
    font-variant-numeric: tabular-nums;
    font-family: var(--font-family-num);
    font-variant-numeric: tabular-nums;
    letter-spacing: -0.02em;
    letter-spacing: 0.04em;
  }
  .p-head h2 {
    margin: 0;
    font-size: 30px;
    font-weight: 600;
    letter-spacing: -0.02em;
    line-height: 1.1;
    flex: 1;
  }
  .p-proj {
    display: flex;
    flex-direction: column;
    align-items: flex-end;
    font-size: 14px;
    line-height: 1.3;
    color: var(--ui-text-2);
  }
  .p-proj strong {
    color: var(--ui-text);
    font-weight: 600;
  }
  .p-foot {
    display: flex;
    align-items: baseline;
    gap: 16px;
    padding-top: 10px;
    border-top: 1px solid var(--ui-line-strong);
    font-size: 12px;
    color: var(--ui-text-2);
    flex-shrink: 0;
  }
  .p-brand {
    font-weight: 700;
    letter-spacing: -0.03em;
    font-size: 15px;
    color: var(--ui-text);
  }
  .p-note {
    flex: 1;
  }
  .p-page {
    font-variant-numeric: tabular-nums;
    font-family: var(--font-family-num);
    font-variant-numeric: tabular-nums;
    letter-spacing: -0.02em;
    color: var(--ui-text);
    font-weight: 600;
  }
  .p-body {
    flex: 1;
    min-height: 0;
    padding: 22px 0 18px;
    display: flex;
    gap: 36px;
  }
  .hint {
    color: var(--ui-text-2);
    margin: 0;
  }
  .hint.small {
    font-size: 13px;
  }
  h3 {
    display: flex;
    align-items: center;
    gap: 8px;
    margin: 0 0 12px;
    font-size: 15px;
    font-weight: 600;
    color: var(--ui-text);
  }
  h3 .aside {
    margin-left: auto;
    font-weight: 500;
    font-size: 14px;
    color: var(--ui-text-2);
  }
  .blk {
    display: flex;
    flex-direction: column;
    gap: 12px;
  }
  .blk h3 {
    margin: 0;
  }
  .side {
    width: 432px;
    flex-shrink: 0;
    display: flex;
    flex-direction: column;
    gap: 22px;
    min-height: 0;
  }
  .side > .blk + .blk,
  .side > .hero + .blk {
    padding-top: 20px;
    border-top: 1px solid var(--ui-line);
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
    font-size: 15px;
  }
  .hero-v {
    font-size: 54px;
    font-weight: 600;
    letter-spacing: -0.03em;
    line-height: 1.1;
    font-variant-numeric: tabular-nums;
    font-family: var(--font-family-num);
    font-variant-numeric: tabular-nums;
    letter-spacing: -0.02em;
  }
  .hero-v.sm {
    font-size: 34px;
  }
  .hero-v small,
  .fig-v small {
    font-size: 0.42em;
    font-weight: 500;
    letter-spacing: 0;
    color: var(--ui-text-2);
    margin-left: 0.3em;
  }

  /* Blatt 1 */
  .plan-col {
    flex: 1;
    min-width: 0;
    display: flex;
    flex-direction: column;
    gap: 12px;
  }
  .plan-frame {
    flex: 1;
    min-height: 0;
    border: 1px solid var(--ui-line-strong);
    display: flex;
    align-items: center;
    justify-content: center;
    background: #fff;
  }
  .plan-frame :global(svg) {
    display: block;
    width: 100%;
    height: 100%;
  }
  .legend {
    display: flex;
    flex-wrap: wrap;
    gap: 6px 22px;
    margin: 0;
    padding: 0;
    list-style: none;
    font-size: 13px;
    color: var(--ui-text-2);
  }
  .legend li {
    display: inline-flex;
    align-items: center;
    gap: 8px;
  }
  .figs {
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: 14px 24px;
  }
  .fig {
    display: flex;
    flex-direction: column;
    gap: 2px;
    min-width: 0;
  }
  .fig-l {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    font-size: 13px;
    color: var(--ui-text-2);
    white-space: nowrap;
  }
  .fig-v {
    font-size: 26px;
    font-weight: 600;
    letter-spacing: -0.02em;
    line-height: 1.15;
    font-variant-numeric: tabular-nums;
    font-family: var(--font-family-num);
    font-variant-numeric: tabular-nums;
    letter-spacing: -0.02em;
  }
  .terrain-row {
    display: flex;
    align-items: center;
    gap: 18px;
    color: var(--ui-text);
  }
  dl {
    flex: 1;
    margin: 0;
    display: flex;
    flex-direction: column;
    gap: 4px;
  }
  dl div {
    display: flex;
    justify-content: space-between;
    gap: 12px;
  }
  dt {
    color: var(--ui-text-2);
  }
  dd {
    margin: 0;
    font-weight: 600;
    font-variant-numeric: tabular-nums;
  }
  dd small {
    font-weight: 500;
    color: var(--ui-text-2);
    font-size: 0.85em;
  }

  /* Blatt 2 */
  .p-body.areas {
    flex-direction: column;
    gap: 30px;
  }
  .tiles {
    display: grid;
    grid-template-columns: repeat(4, 1fr);
    gap: 18px;
    flex-shrink: 0;
  }
  .cols {
    flex: 1;
    min-height: 0;
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: 56px;
  }
  .col {
    display: flex;
    flex-direction: column;
    gap: 30px;
    min-width: 0;
  }
  .col > .blk + .blk {
    padding-top: 26px;
    border-top: 1px solid var(--ui-line);
  }
  .key {
    display: flex;
    align-items: center;
    gap: 18px;
    font-size: 13px;
    color: var(--ui-text-2);
  }
  .key span {
    display: inline-flex;
    align-items: center;
    gap: 6px;
  }
  .k-bar {
    width: 18px;
    height: 8px;
    border-radius: 0 3px 3px 0;
    background: var(--ui-text-3);
  }
  .k-mark {
    width: 2px;
    height: 14px;
    background: var(--ui-text);
  }
  .k-n {
    margin-left: auto;
  }

  /* Blatt 3 */
  .p-body.view {
    flex-direction: column;
    gap: 20px;
  }
  .shot {
    flex: 1;
    min-height: 0;
    display: flex;
    align-items: center;
    justify-content: center;
    background: var(--ui-sunken);
    overflow: hidden;
  }
  .shot img {
    width: 100%;
    height: 100%;
    object-fit: cover;
    display: block;
  }
  .strip {
    display: flex;
    gap: 0;
    flex-shrink: 0;
  }
  .strip :global(.fig) {
    flex: 1;
    padding-left: 20px;
    border-left: 1px solid var(--ui-line);
  }
  .strip :global(.fig:first-child) {
    padding-left: 0;
    border-left: none;
  }

  /* Blatt Umwelt */
  .env-main {
    flex: 1;
    min-width: 0;
    display: flex;
    flex-direction: column;
    gap: 10px;
  }
  .env-tbl {
    font-size: 13px;
  }
  .tbl.env-tbl td {
    padding: 5px 10px 5px 0;
    vertical-align: top;
  }
  .ev {
    display: inline-flex;
    align-items: center;
    gap: 6px;
  }
  .ev i {
    display: inline-block;
    width: 10px;
    height: 10px;
    border-radius: 3px;
    flex-shrink: 0;
  }
  .tbl .eo {
    margin-left: 2px;
    font-size: 11px;
  }
  .env-list {
    list-style: none;
    margin: 0;
    padding: 0;
    display: flex;
    flex-direction: column;
    gap: 6px;
    font-size: 13px;
    line-height: 1.4;
  }
  .env-list li {
    padding-left: 8px;
    border-left: 2px solid var(--ui-line);
  }
  .env-list li.high {
    border-left-color: var(--ui-danger, #a33a3a);
  }
  .env-list li.medium,
  .env-list li.failed,
  .env-list li.bad {
    border-left-color: var(--ui-warn, #8a6d1f);
  }
  .env-list li.st {
    color: var(--ui-text-2);
  }
  .env-list.src {
    font-size: 12px;
  }

  /* Blatt 4 */
  .fp-frame {
    flex: 1;
    min-width: 0;
    border: 1px solid var(--ui-line-strong);
    padding: 16px;
    display: flex;
  }
  .tbl {
    width: 100%;
    border-collapse: collapse;
    font-size: 15px;
    font-variant-numeric: tabular-nums;
  }
  .tbl th {
    text-align: left;
    font-weight: 500;
    font-size: 13px;
    color: var(--ui-text-2);
    padding: 0 0 8px;
    border-bottom: 1px solid var(--ui-line-strong);
  }
  .tbl td {
    padding: 8px 0;
    border-bottom: 1px solid var(--ui-line);
  }
  .tbl .r {
    text-align: right;
  }
  .tbl tfoot td {
    font-weight: 600;
    border-bottom: none;
    border-top: 1px solid var(--ui-text);
  }
  .tbl .strong {
    font-weight: 600;
  }
  .tbl small {
    margin-left: 0.3em;
    font-weight: 500;
    color: var(--ui-text-2);
  }
  .tbl tbody tr:last-child td {
    border-bottom: none;
  }
  .tbl tfoot td {
    border-top: 1px solid var(--ui-text);
  }
  .mixtbl {
    margin-top: 6px;
  }
  .sw {
    width: 12px;
    height: 12px;
    border-radius: 3px;
    flex-shrink: 0;
  }
  .ty {
    display: inline-flex;
    align-items: center;
    gap: 10px;
  }

  @media (max-width: 900px) {
    .pick span {
      display: none;
    }
    .stage {
      padding: 12px;
    }
  }
</style>
