<script lang="ts">
  // Standort-Tool (Dok. 59): rechte Spalte – Reiter „Ansicht“ (Kennzahlen der gewählten Ansicht, gewähltes Ziel) und
  // „Steckbrief“ (bisheriges Standort-Panel: Bodenrichtwert, Bevölkerung, Planungsgrundlagen, Quellen).
  // Werte wie im Plan: Minuten und Meter in DM Mono („6 min · 480 m“), Umweg „1,3×“. Themenfarbe nur als kleiner Punkt.
  import Icon from '../../components/ui/Icon.svelte';
  import IconButton from '../../components/ui/IconButton.svelte';
  import Button from '../../components/ui/Button.svelte';
  import Checkbox from '../../components/ui/Checkbox.svelte';
  import SitePanel from '../panels/SitePanel.svelte';
  import { getWorkspace } from '../../lib/workspace/context';
  import { siteMap, LAYER_SHEETS, MODE_VIEWS, sheetLabel, viewLabel, type MapView } from '../../lib/workspace/siteMap.svelte';
  import { reportKey as reportKeyOf, sameSheet } from '../../lib/workspace/siteMapReport';
  import { siteAnalysis, groupLabel, categoryLabel, formatDistance, type PoiGroup } from '../../lib/workspace/siteAnalysis.svelte';
  import { ISO_MINUTES, SPEED_KMH, type BuildingUse, type MapPoi, type MapRoute, type TravelMode } from '../../lib/workspace/siteMapTypes';
  import { AIR_RINGS, MAP_GROUP_COLOR, airCounts, routeFor, topUses } from '../../lib/workspace/siteMapDraw';
  import { formatNumber } from '../../lib/util/math';
  import { notify } from '../../lib/stores/ui';
  import { t } from '../../lib/i18n/index.svelte';
  import { onDestroy } from 'svelte';
  import { downloadSheet } from './sheetExport';
  import { variantName } from '../../lib/workspace/variants';
  import { siteMapContext } from '../../lib/workspace/siteMapContext.svelte';

  const ws = getWorkspace();
  const canEdit = $derived(!ws.readOnly && siteMap.canEdit);

  // Planungsrecht der Schichten kommt aus der Standortanalyse (Steckbrief)
  $effect(() => {
    if (ws.projectId) siteAnalysis.open(ws.projectId, ws.evaluationId || null);
  });

  const map = $derived(siteMap.map);
  // Höhenunterschied: aus dem Plan, sonst aus den Höhenlinien, die die Ansicht „Schichten“ nachlädt (siteMapContext)
  const terrainRange = $derived(map ? (map.layers.terrainRange ?? siteMapContext.terrainFor(map.base.origin)?.range ?? undefined) : undefined);
  const mode = $derived(siteMap.mode);
  const reach = $derived(map?.reach[mode]);
  const poiById = $derived(new Map((map?.pois ?? []).map((p) => [p.id, p])));
  const shown = $derived((map?.pois ?? []).filter((p) => siteMap.groups.includes(p.group)));

  /** Meter je Minute */
  const mpm = (m: TravelMode) => (SPEED_KMH[m] * 1000) / 60;
  const minutes = (m: number, tm: TravelMode = mode) => Math.max(1, Math.round(m / mpm(tm)));
  const dist = (m: number) => formatDistance(m, formatNumber);
  const time = (m: number, tm: TravelMode = mode) => `${minutes(m, tm)} min · ${dist(m)}`;
  const factor = (v: number) => `${formatNumber(v, 1)}×`;
  const pct = (v: number) => `${formatNumber(v * 100, v < 0.1 ? 1 : 0)} %`;

  /* ---------------- Erreichbarkeit ---------------- */
  const bands = $derived(ISO_MINUTES[mode]);
  const bandCounts = $derived(bands.map((b) => shown.filter((p) => (reach?.poiNet[p.id] ?? Infinity) <= b * mpm(mode)).length));
  /** nächstes Ziel je Kategorie (nur gezeigte Themen), nach Weglänge */
  const nearest = $derived(
    (reach?.routes ?? [])
      .map((r) => ({ r, poi: poiById.get(r.poiId) }))
      .filter((x): x is { r: MapRoute; poi: MapPoi } => !!x.poi && siteMap.groups.includes(x.poi.group))
      .sort((a, b) => a.r.length - b.r.length)
  );
  const bandMax = $derived(bands[bands.length - 1]! * mpm(mode));
  const detourMany = $derived(nearest.filter((x) => x.r.detour >= 1.5).length);

  /* ---------------- Netz & Struktur ---------------- */
  type Glyph = 'axis' | 'node' | 'transit' | 'corridor' | 'barrier' | 'bridge';
  /** muted: Zusatzangabe (kein Befund zum Grundstück), leiser gesetzt */
  type Finding = { glyph: Glyph; text: string; value?: string; muted?: boolean };
  const findings = $derived.by<Finding[]>(() => {
    const s = map?.structure;
    if (!s) return [];
    const f = s.facts;
    const out: Finding[] = [];
    const visibleAxes = s.axes.filter((a) => !siteMap.edits.hidden.includes(a.id)).length;
    // Befund zum Grundstück als Satz ohne Wert; die Zahl aller Achsen im Ausschnitt ist kein Befund, sondern eine leise Zusatzzeile
    out.push({
      glyph: 'axis',
      text: f.axesAtPlot === 0 ? t('No main axis touches the site.') : f.axesAtPlot === 1 ? t('The site lies on a main axis.') : t('The site lies on {n} main axes.', { n: f.axesAtPlot })
    });
    if (visibleAxes) out.push({ glyph: 'axis', text: t('Main axes in the plan area'), value: formatNumber(visibleAxes, 0), muted: true });
    if (f.nearestNode) out.push({ glyph: 'node', text: t('Nearest node of the main network'), value: dist(f.nearestNode.distance) });
    out.push({ glyph: 'node', text: t('Nodes within the 10-minute area'), value: formatNumber(f.nodesIn10min, 0) });
    if (f.nearestStop) {
      const kind = { tram: t('Nearest tram stop'), rail: t('Nearest railway station'), bus: t('Nearest bus stop') }[f.nearestStop.kind];
      out.push({ glyph: 'transit', text: f.nearestStop.name ? `${kind} · ${f.nearestStop.name}` : kind, value: time(f.nearestStop.net, 'walk') });
    } else out.push({ glyph: 'transit', text: t('No tram, rail or bus stop in the plan area.') });
    out.push(
      f.corridorsWithin400
        ? { glyph: 'corridor', text: t('Green corridors within 400 m'), value: formatNumber(f.corridorsWithin400, 0) }
        : { glyph: 'corridor', text: t('No green corridor within 400 m.') }
    );
    const kinds = [...new Set(s.barriers.map((b) => b.kind))];
    if (kinds.length) {
      const names = kinds.map((k) => ({ water: t('water'), rail: t('railway'), motorway: t('motorway') })[k]);
      out.push({ glyph: 'barrier', text: t('Barriers: {list}', { list: names.join(', ') }) });
    }
    if (f.nearestBridge) out.push({ glyph: 'bridge', text: t('Nearest bridge'), value: dist(f.nearestBridge.net) });
    return out;
  });
  const editedAuto = $derived(siteMap.edits.hidden.length + Object.keys(siteMap.edits.moved).length);

  /* ---------------- Schichten ---------------- */
  const USE_LABEL: Record<BuildingUse, () => string> = {
    residential: () => t('Residential'),
    mixed: () => t('Mixed use'),
    commercial: () => t('Commercial'),
    public: () => t('Public'),
    other: () => t('Other')
  };
  const useText = $derived.by(() => {
    const u = map?.layers.useShare500;
    if (!u) return '';
    // „Sonstiges“ sagt nichts über das Umfeld – wie Plan und A3-Blatt die zwei häufigsten benannten Nutzungen
    return topUses(u)
      .map(([k, v]) => `${USE_LABEL[k]()} ${pct(v)}`)
      .join(', ');
  });
  const planning = $derived(siteAnalysis.analysis?.planning);

  /* ---------------- Im Umkreis (Luftlinie), aufklappbar in der Erreichbarkeit ---------------- */
  /** zugeklappt beim Öffnen des Schritts */
  let airOpen = $state(false);
  /** Zählung kumulativ je Thema (airCounts: Abstand zum Schwerpunkt ≤ Radius) – „≤ 500 m“ enthält die Ziele bis 250 m */
  const airRows = $derived.by(() => {
    if (!map || siteMap.view !== 'reach' || !airOpen) return [];
    const c = airCounts(map.pois, siteMap.groups);
    return siteMap.groups.map((g) => ({ g, counts: c[g] }));
  });
  const ringHead = (r: number) => (r >= 1000 ? `${formatNumber(r / 1000, 0)} km` : `${formatNumber(r, 0)} m`);

  /* ---------------- gewähltes Ziel ---------------- */
  const sel = $derived(siteMap.selectedPoi ? poiById.get(siteMap.selectedPoi) : undefined);
  const selNet = $derived(sel && map ? { walk: map.reach.walk.poiNet[sel.id], bike: map.reach.bike.poiNet[sel.id] } : null);
  const selRoute = $derived(sel && reach ? routeFor(reach, sel) : undefined);

  function showRoute() {
    const id = siteMap.selectedPoi;
    if (siteMap.view !== 'routes') siteMap.setView('routes');
    siteMap.selectPoi(id);
  }

  /* ---------------- Ausgabe: Berichtsblatt, SVG, 3D ---------------- */
  // Anschluss der Knöpfe im Blattkopf (LocationSheet): Blatt in den Bericht übernehmen, Reichweiten und Wege in 3D zeigen
  /** Name eines Blatts: Ansicht, bei Erreichbarkeit und Wegen mit Fortbewegung (zu Fuß und Rad sind getrennte Blätter) */
  const sheetName = (v: MapView) => (MODE_VIEWS.includes(v) ? `${viewLabel(v)} · ${siteMap.mode === 'walk' ? t('On foot') : t('Bike')}` : viewLabel(v));
  /** Blatt mit dem aktuellen Stand (Fortbewegung, Themen, Ebenen) in den Bericht übernehmen bzw. dort auffrischen */
  function addSheet(v: MapView = siteMap.view) {
    const r = siteMap.addReportSheet(siteMap.currentSheet(v));
    const view = sheetName(v);
    if (r === 'added') notify.success(t('“{view}” is now a sheet in the presentation sheets (A3 landscape).', { view }), t('Report sheet added'));
    else if (r === 'updated') notify.success(t('The sheet “{view}” in the report now shows the current settings.', { view }), t('Report sheet updated'));
    else notify.info(t('“{view}” is already part of the presentation sheets.', { view }));
  }
  siteMap.requestSheet = (v) => addSheet(v);
  /** Ansicht in 3D an/aus – hält Ansicht, Fortbewegung, Themen und gewähltes Ziel fest (die Szene folgt späteren Umschaltungen
   *  im Schritt nicht). Nur eine Ziel-Ebene in der Szene: die ältere Luftlinien-Markierung (SiteOverlay) aus */
  function setScene(on: boolean, v: MapView = siteMap.view) {
    siteMap.scene = { on, view: v, mode: siteMap.mode, groups: [...siteMap.groups], poi: siteMap.selectedPoi, rings: v === 'reach' && siteMap.airRings };
    if (on) siteAnalysis.showInScene = false;
  }
  /** die 3D-Szene zeigt gerade diese Ansicht (mit dieser Fortbewegung, wo sie wirkt) */
  const sceneShowsView = $derived(
    siteMap.scene.on &&
      siteMap.scene.view === siteMap.view &&
      (!MODE_VIEWS.includes(siteMap.view) || siteMap.scene.mode === siteMap.mode) &&
      (siteMap.view !== 'reach' || !!siteMap.scene.rings === siteMap.airRings)
  );
  siteMap.showIn3d = (v) => {
    setScene(true, v);
    ws.setStep('design', false);
  };
  onDestroy(() => {
    siteMap.requestSheet = null;
    siteMap.showIn3d = null;
  });
  /** Blatt dieser Ansicht (und Fortbewegung) im Bericht: gleicher Stand → „Im Bericht“, anderer Stand → auffrischen */
  const reportEntry = $derived(siteMap.reportEntry(siteMap.view));
  const inReport = $derived(!!reportEntry && sameSheet(reportEntry, siteMap.currentSheet()));
  const reportStale = $derived(!!reportEntry && !inReport);
  function toggleReport() {
    if (inReport && reportEntry) siteMap.removeReportSheet(reportKeyOf(reportEntry));
    else addSheet();
  }
  let downloading = $state(false);
  function download() {
    if (downloading) return;
    downloading = true;
    // ein Bild Zeit lassen, damit der Knopf seinen Zustand zeigt; das Zeichnen des Blatts dauert einen Moment
    setTimeout(async () => {
      try {
        // Schichten: Höhenlinien und Planungsbilder erst fertig laden, sonst fehlen sie im Blatt
        const m = siteMap.map;
        if (m && siteMap.view === 'layers' && !siteMap.sharedView) await siteMapContext.settle(siteMap.projectId, m.base.origin, siteMap.sheets, !m.base.contours.length);
        if (!downloadSheet(siteMap.view, ws.project?.name ?? 'PLOTRA', variantName(ws.evaluation?.name))) notify.info(t('The analysis plan is not ready yet.'));
      } catch {
        notify.error(t('The sheet could not be created.'));
      } finally {
        downloading = false;
      }
    }, 30);
  }

  // Reiterwechsel: der gemeinsame Scrollbereich beginnt oben (sonst öffnet der Steckbrief mitten im Text)
  let body = $state<HTMLDivElement | null>(null);
  $effect(() => {
    void siteMap.detailTab;
    if (body) body.scrollTop = 0;
  });

  const sourcesLine = $derived(
    (map?.sources ?? []).map((s) => `${s.attribution} · ${s.license}${s.stand ? ` · ${t('Status: {date}', { date: s.stand })}` : ''}`)
  );
</script>

<div class="details">
  <div class="tabs" role="tablist" aria-label={t('Details')}>
    <button role="tab" class="tab" class:on={siteMap.detailTab === 'view'} aria-selected={siteMap.detailTab === 'view'} onclick={() => (siteMap.detailTab = 'view')}>{t('View')}</button>
    {#if !siteMap.sharedView}
      <!-- Steckbrief braucht die Anmeldung (Standortanalyse des Projekts): im Freigabe-Link nur die Ansicht -->
      <button role="tab" class="tab" class:on={siteMap.detailTab === 'profile'} aria-selected={siteMap.detailTab === 'profile'} onclick={() => (siteMap.detailTab = 'profile')}>{t('Fact sheet')}</button>
    {/if}
  </div>

  <div class="body hk-scroll" bind:this={body}>
    {#if siteMap.detailTab === 'profile' && !siteMap.sharedView}
      <!-- Steckbrief im Schritt „Standort“: Erreichbarkeit nur als Luftlinien-Übersicht mit Verweis auf die Netz-Ansicht,
           ohne eigenen 3D-Schalter (Reichweiten in 3D: Abschnitt „Ausgabe“ der Ansicht) -->
      <SitePanel
        embedded
        onShowReach={() => {
          siteMap.setView('reach');
          siteMap.detailTab = 'view';
        }}
      />
    {:else if !map}
      <p class="muted">{t('The key figures appear as soon as the analysis plan is ready.')}</p>
    {:else}
      {#if sel}
        <!-- gewähltes Ziel: Name, Art, Netzentfernung zu Fuß und mit dem Rad, Luftlinie, Umweg -->
        <section class="card" style:--c={MAP_GROUP_COLOR[sel.group]} aria-label={t('Selected destination')}>
          <div class="card-head">
            <i class="dot" aria-hidden="true"></i>
            <span class="card-title">
              <strong>{sel.name ?? categoryLabel(sel.category)}</strong>
              <small>{categoryLabel(sel.category)} · {groupLabel(sel.group)}{sel.areaHa ? ` · ${formatNumber(sel.areaHa, 1)} ha` : ''}</small>
            </span>
            <IconButton size="small" icon="x" label={t('Close')} onclick={() => siteMap.selectPoi(null)} />
          </div>
          <dl class="kv">
            <dt><Icon name="walk" size={14} />{t('On foot')}</dt>
            <dd class="hk-num">{selNet?.walk !== undefined ? time(selNet.walk, 'walk') : t('not reachable')}</dd>
            <dt><Icon name="bike" size={14} />{t('Bike')}</dt>
            <dd class="hk-num">{selNet?.bike !== undefined ? time(selNet.bike, 'bike') : t('not reachable')}</dd>
            <dt>{t('Straight line')}</dt>
            <dd class="hk-num">{dist(sel.air)}</dd>
            {#if selNet?.[mode] !== undefined && sel.air > 0}
              <dt>{t('Detour')}</dt>
              <dd class="hk-num">{factor(Math.max(1, selNet[mode]! / sel.air))}</dd>
            {/if}
          </dl>
          {#if sel.detail}<p class="muted">{sel.detail}</p>{/if}
          {#if selRoute && siteMap.view !== 'routes'}
            <Button variant="secondary" size="small" icon="view-routes" onclick={showRoute}>{t('Show route')}</Button>
          {:else if !selRoute && selNet?.[mode] !== undefined}
            <p class="muted">{t('Routes are drawn to destinations within the largest reach.')}</p>
          {/if}
        </section>
      {/if}

      {#if siteMap.view === 'reach'}
        <header class="h">
          <h3>{mode === 'walk' ? t('Reachable on foot') : t('Reachable by bike')}</h3>
          <small>{t('Destinations within reach along the path network')}</small>
        </header>
        <div class="stats">
          {#each bands as b, i (b)}
            <div class="stat"><b class="hk-num">{bandCounts[i]}</b><span>{t('in {n} min', { n: b })}</span></div>
          {/each}
        </div>
        <header class="h"><h3>{t('Nearest destination per topic')}</h3></header>
        {#if nearest.length}
          <ul class="rows">
            {#each nearest as { r, poi } (r.category)}
              <li>
                <button type="button" class="row" class:sel={siteMap.selectedPoi === poi.id} style:--c={MAP_GROUP_COLOR[poi.group]} onclick={() => siteMap.selectPoi(poi.id)}>
                  <i class="dot" aria-hidden="true"></i>
                  <span class="nm">{categoryLabel(r.category)}<small>{poi.name ?? ''}</small></span>
                  <span class="v hk-num">{minutes(r.length)} min<small>{dist(r.length)}</small></span>
                  <span class="bar" aria-hidden="true"><b style:width="{Math.min(100, (r.length / bandMax) * 100).toFixed(0)}%"></b></span>
                </button>
              </li>
            {/each}
          </ul>
        {:else}
          <p class="muted">{t('No destinations of the selected topics in the plan area.')}</p>
        {/if}
        <!-- Luftlinie zum Vergleich mit der Reichweite entlang der Wege; aufklappbar, anfangs zu -->
        <section class="fold" class:open={airOpen}>
          <button type="button" class="fold-head" aria-expanded={airOpen} aria-controls="loc-air-table" onclick={() => (airOpen = !airOpen)}>
            <span class="fold-title">{t('In the surroundings (straight line)')}</span>
            <Icon name="chevron-down" size={16} />
          </button>
          {#if airOpen}
            <div id="loc-air-table" class="fold-body">
              <small class="fold-sub">{t('Number of destinations within the radius around the site')}</small>
              <table class="tbl">
                <thead>
                  <tr><th>{t('Topic')}</th>{#each AIR_RINGS as r (r)}<th class="hk-num">≤ {ringHead(r)}</th>{/each}</tr>
                </thead>
                <tbody>
                  {#each airRows as row (row.g)}
                    <tr style:--c={MAP_GROUP_COLOR[row.g as PoiGroup]}>
                      <td><i class="dot" aria-hidden="true"></i>{groupLabel(row.g)}</td>
                      {#each row.counts as c, i (i)}<td class="hk-num">{c}</td>{/each}
                    </tr>
                  {/each}
                </tbody>
              </table>
              {#if !siteMap.airRings}
                <Button variant="ghost" size="small" onclick={() => siteMap.setAirRings(true)}>{t('Show rings on the plan')}</Button>
              {/if}
            </div>
          {/if}
        </section>
      {:else if siteMap.view === 'routes'}
        <header class="h">
          <h3>{t('Routes to the nearest destination')}</h3>
          <small>{mode === 'walk' ? t('Route length, walking time and detour compared with the straight line') : t('Route length, cycling time and detour compared with the straight line')}</small>
        </header>
        {#if nearest.length}
          <ul class="rows">
            {#each nearest as { r, poi } (r.category)}
              <li>
                <button type="button" class="row" class:sel={siteMap.selectedPoi === poi.id} style:--c={MAP_GROUP_COLOR[poi.group]} onclick={() => siteMap.selectPoi(poi.id)}>
                  <i class="dot" aria-hidden="true"></i>
                  <span class="nm">{categoryLabel(r.category)}<small>{poi.name ? `${poi.name} · ` : ''}{t('detour')} <span class="hk-num" class:warn={r.detour >= 1.5}>{factor(r.detour)}</span></small></span>
                  <span class="v hk-num">{minutes(r.length)} min<small>{dist(r.length)}</small></span>
                </button>
              </li>
            {/each}
          </ul>
        {:else}
          <p class="muted">{t('No destinations of the selected topics in the plan area.')}</p>
        {/if}
        <p class="hint">
          {t('A large detour points to barriers: rivers, railways, missing crossings.')}
          {#if detourMany}{detourMany === 1 ? t('One destination is reached only with a detour of 1.5× or more.') : t('{n} destinations are reached only with a detour of 1.5× or more.', { n: detourMany })}{/if}
        </p>
      {:else if siteMap.view === 'network'}
        <header class="h">
          <h3>{t('Connection')}</h3>
          <small>{t('Detected automatically, can be changed')}</small>
        </header>
        <ul class="finds">
          {#each findings as f, i (i)}
            <li class:muted-row={f.muted}>
              <svg viewBox="0 0 22 14" aria-hidden="true">
                {#if f.glyph === 'axis'}<path d="M1 7h20" class="g-axis" />
                {:else if f.glyph === 'node'}<circle cx="11" cy="7" r="4.5" class="g-node" />
                {:else if f.glyph === 'transit'}<path d="M1 7h20" class="g-transit" />
                {:else if f.glyph === 'corridor'}<path d="M2 7h18" class="g-corridor" />
                {:else if f.glyph === 'barrier'}<path d="M1 4h20M1 10h20" class="g-barrier" />
                {:else}<path d="M3 4q8 4 16 0M3 10q8-4 16 0" class="g-bridge" />{/if}
              </svg>
              <span class="f-text">{f.text}</span>
              {#if f.value}<span class="f-val hk-num">{f.value}</span>{/if}
            </li>
          {/each}
        </ul>
        {#if map?.structure.transit.routeData === false}
          <p class="hint">{t('Bus routes and line numbers are not in the data basis; only stops are shown.')}</p>
        {/if}
        {#if canEdit}
          <div class="actions">
            <Button variant="secondary" size="small" icon="pencil" selected={siteMap.tool === 'edit'} onclick={() => (siteMap.tool = siteMap.tool === 'edit' ? 'select' : 'edit')}>{t('Edit axes and green corridors')}</Button>
            {#if editedAuto}
              <Button variant="ghost" size="small" icon="undo" onclick={() => siteMap.resetAuto()}>{t('Reset suggestions')}</Button>
            {/if}
          </div>
        {/if}
      {:else if siteMap.view === 'layers'}
        <header class="h">
          <h3>{t('Layers')}</h3>
          <small>{t('Order from top to bottom')}</small>
        </header>
        <div class="checks">
          {#each LAYER_SHEETS as s (s)}
            <Checkbox checked={siteMap.sheets.includes(s)} label={sheetLabel(s)} onchange={() => siteMap.toggleSheet(s)} />
          {/each}
        </div>
        <header class="h"><h3>{t('At the site')}</h3></header>
        <ul class="rows static">
          <li class="row" style:--c="var(--v-500)">
            <i class="dot" aria-hidden="true"></i>
            <span class="nm">{t('Planning law')}<small>{planning ? (planning.hits[0]?.label ?? planning.hint.reason) : siteAnalysis.status === 'ready' ? t('no data') : t('loading…')}</small></span>
            <span class="v hk-num">{planning && planning.hint.paragraph !== 'unknown' ? `§ ${planning.hint.paragraph}` : '–'}</span>
          </li>
          <li class="row" style:--c="var(--tinte)">
            <i class="dot" aria-hidden="true"></i>
            <span class="nm">{t('Uses nearby')}<small>{useText || t('no buildings')}</small></span>
            <span class="v hk-num">500 m</span>
          </li>
          <li class="row" style:--c="var(--g-700)">
            <i class="dot" aria-hidden="true"></i>
            <span class="nm">{t('Green share')}<small>{t('Parks, woods, allotments within 500 m')}</small></span>
            <span class="v hk-num">{pct(map.layers.greenShare500)}</span>
          </li>
          <li class="row" style:--c="var(--g-600)">
            <i class="dot" aria-hidden="true"></i>
            <span class="nm">{t('Terrain')}<small>{terrainRange !== undefined ? t('Height difference in the plan area') : t('no terrain model')}</small></span>
            <span class="v hk-num">{terrainRange !== undefined ? `${formatNumber(terrainRange, 1)} m` : '–'}</span>
          </li>
        </ul>
      {/if}

      <section class="out" aria-label={t('Output')}>
        <header class="h"><h3>{t('Output')}</h3></header>
        <div class="actions">
          <Button
            variant={inReport ? 'secondary' : 'primary'}
            size="small"
            icon={inReport ? 'check' : 'print'}
            selected={inReport}
            aria-pressed={inReport}
            onclick={toggleReport}
          >{inReport ? t('In the report') : reportStale ? t('Update report sheet') : t('Add as report sheet')}</Button>
          <Button variant="secondary" size="small" icon="download" disabled={downloading} onclick={download}>{t('Download SVG')}</Button>
        </div>
        <Checkbox
          checked={sceneShowsView}
          label={t('Show this view in the 3D scene')}
          onchange={(on) => setScene(on)}
        />
        {#if siteMap.scene.on}
          <!-- Die 3D-Szene liegt im Schritt „Standort“ hinter dem Plan; gezeigt wird die Übergabe nur im Schritt „Baukörper“ -->
          <p class="scene-hint" role="status">
            <Icon name="cube" size={13} />
            <span>{sceneShowsView ? t('Visible in the Massing step.') : t('The 3D scene shows a different view. Visible in the Massing step.')}</span>
            <button type="button" class="link" onclick={() => ws.setStep('design', false)}>{t('Go to Massing')}</button>
          </p>
        {/if}
        <small class="out-hint">{siteMap.report.length ? t('{n} map sheets in the presentation sheets', { n: siteMap.report.length }) : t('A3 landscape with legend, scale and sources. Printed with the presentation sheets.')}</small>
      </section>

      <footer class="src">
        <span class="src-title">{t('Sources')}</span>
        {#each sourcesLine as l, i (i)}<span>{l}</span>{/each}
        <span>{t('Routes: own calculation along the path network, walking {walk} km/h, cycling {bike} km/h.', { walk: formatNumber(SPEED_KMH.walk, 1), bike: formatNumber(SPEED_KMH.bike, 0) })}</span>
        <span>{t('As of {date}', { date: new Date(map.computedAt).toLocaleDateString() })} · {viewLabel(siteMap.view)}</span>
      </footer>
    {/if}
  </div>
</div>

<style>
  .details {
    display: flex;
    flex-direction: column;
    min-height: 0;
    height: 100%;
    color: var(--tinte-2);
    font-size: var(--ui-fs-1);
  }
  /* Reiter wie die Unterreiter im Schrittpanel: Text, violette Unterkante */
  .tabs {
    display: flex;
    gap: 16px;
    padding: 0 16px;
    min-height: 44px;
    border-bottom: 1px solid var(--linie);
    flex: none;
  }
  .tab {
    position: relative;
    display: flex;
    align-items: center;
    font-size: var(--ui-fs-1);
    font-weight: 500;
    color: var(--tinte-2);
    transition: color 160ms var(--kurve);
  }
  .tab::after {
    content: '';
    position: absolute;
    left: 0;
    right: 0;
    bottom: 0;
    height: 2px;
    background: var(--v-500);
    transform: scaleX(0);
    transition: transform 160ms var(--kurve);
  }
  .tab:hover,
  .tab.on {
    color: var(--tinte);
  }
  .tab.on::after {
    transform: scaleX(1);
  }
  .tab:focus-visible,
  .row:focus-visible {
    outline: 2px solid var(--v-500);
    outline-offset: 2px;
    border-radius: var(--r-reiter);
  }
  .body {
    flex: 1;
    min-height: 0;
    overflow-y: auto;
    overscroll-behavior: contain;
    /* schmale Blätter: die Schublade endet über dem Assistenten-Knopf (LocationSheet), hier ist kein Zusatzabstand nötig */
    padding: 14px 16px 18px;
    display: flex;
    flex-direction: column;
    gap: 14px;
  }
  .muted {
    margin: 0;
    line-height: 1.45;
    color: var(--tinte-2);
  }
  .h {
    display: flex;
    flex-direction: column;
    gap: 2px;
  }
  .h h3 {
    margin: 0;
    font-size: var(--fs-ui);
    font-weight: 600;
    color: var(--tinte);
    letter-spacing: -0.005em;
  }
  .h small {
    font-size: var(--ui-fs-1);
    color: var(--ui-text-3);
    line-height: 1.4;
  }
  .stats {
    display: grid;
    grid-template-columns: repeat(3, minmax(0, 1fr));
    gap: 8px;
  }
  .stat {
    display: flex;
    flex-direction: column;
    gap: 2px;
    padding: 8px 10px;
    border: 1px solid var(--linie);
    border-radius: var(--r-kasten);
    background: #fff;
  }
  .stat b {
    font: 500 20px/1.1 var(--font-family-mono);
    color: var(--tinte);
  }
  .stat span {
    font-size: 11.5px;
    color: var(--tinte-2);
  }
  .dot {
    flex: none;
    width: 8px;
    height: 8px;
    border-radius: 50%;
    background: var(--c, var(--tinte-2));
  }
  .rows {
    list-style: none;
    margin: 0;
    padding: 0;
    display: flex;
    flex-direction: column;
  }
  .rows > li {
    border-bottom: 1px solid var(--linie-2);
  }
  .rows > li:last-child {
    border-bottom: 0;
  }
  .row {
    width: calc(100% + 8px);
    display: grid;
    grid-template-columns: 8px minmax(0, 1fr) auto;
    column-gap: 9px;
    row-gap: 4px;
    align-items: center;
    padding: 7px 4px;
    margin: 0 -4px;
    box-sizing: border-box;
    text-align: left;
    font-size: var(--fs-ui);
    color: var(--tinte);
    border-radius: var(--r-reiter);
    transition: background-color 160ms var(--kurve);
  }
  button.row:hover {
    background: var(--hover);
  }
  .row.sel {
    background: var(--v-50);
  }
  .static .row {
    width: 100%;
    margin: 0;
    padding: 7px 0;
  }
  .nm {
    min-width: 0;
    display: flex;
    flex-direction: column;
    line-height: 1.3;
  }
  .nm small {
    font-size: 11.5px;
    color: var(--ui-text-3);
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .nm small .warn {
    color: var(--v-500);
    font-weight: 500;
  }
  .v {
    font: 500 12.5px/1.3 var(--font-family-mono);
    text-align: right;
    white-space: nowrap;
    color: var(--tinte);
  }
  .v small {
    display: block;
    font-size: 11px;
    font-weight: 400;
    color: var(--ui-text-3);
  }
  .bar {
    grid-column: 2 / 4;
    height: 3px;
    border-radius: var(--r-balken);
    background: var(--linie-2);
    overflow: hidden;
  }
  .bar b {
    display: block;
    height: 100%;
    background: var(--c);
  }
  .hint {
    margin: 0;
    line-height: 1.45;
    color: var(--ui-text-3);
  }
  .finds {
    list-style: none;
    margin: 0;
    padding: 0;
    display: flex;
    flex-direction: column;
    gap: 10px;
  }
  .finds li {
    display: grid;
    grid-template-columns: 22px minmax(0, 1fr) auto;
    gap: 9px;
    align-items: start;
    font-size: var(--fs-ui);
    line-height: 1.4;
    color: var(--tinte);
  }
  .finds svg {
    width: 22px;
    height: 14px;
    margin-top: 2px;
    overflow: visible;
  }
  .f-text {
    min-width: 0;
    overflow-wrap: anywhere;
  }
  .f-val {
    font: 500 12.5px/1.4 var(--font-family-mono);
    white-space: nowrap;
    text-align: right;
  }
  /* Zusatzzeile (z. B. Achsen im Ausschnitt): leiser als die Befunde, Wert rechts */
  .finds li.muted-row {
    color: var(--ui-text-3);
    font-size: var(--ui-fs-1);
  }
  .finds li.muted-row .f-val {
    color: var(--tinte-2);
  }
  /* Linienarten wie im Plan: Achse kräftig violett, Knoten als Ring, Bahn gestrichelt, Grünzug gepunktet */
  .g-axis {
    stroke: var(--v-500);
    stroke-width: 4;
    stroke-linecap: round;
  }
  .g-node {
    fill: #fff;
    stroke: var(--v-500);
    stroke-width: 2;
  }
  .g-transit {
    stroke: var(--tinte);
    stroke-width: 2.5;
    stroke-dasharray: 6 3;
  }
  .g-corridor {
    stroke: var(--g-600);
    stroke-width: 3;
    stroke-dasharray: 0.1 5;
    stroke-linecap: round;
  }
  .g-barrier {
    stroke: var(--ui-text-3);
    stroke-width: 2;
  }
  .g-bridge {
    fill: none;
    stroke: var(--tinte-2);
    stroke-width: 1.6;
  }
  .actions {
    display: flex;
    flex-wrap: wrap;
    gap: 6px;
  }
  .checks {
    display: flex;
    flex-direction: column;
    gap: 6px;
  }
  .tbl {
    width: 100%;
    border-collapse: collapse;
    font-size: var(--fs-ui);
  }
  .tbl th {
    padding: 4px 0;
    white-space: nowrap;
    font: 400 11px/1.3 var(--font-family-mono);
    color: var(--ui-text-3);
    text-align: right;
  }
  .tbl th:first-child {
    font-family: var(--font-family-sans);
    text-align: left;
  }
  .tbl td {
    padding: 6px 0;
    white-space: nowrap;
    border-top: 1px solid var(--linie-2);
    text-align: right;
    font: 500 12.5px/1.3 var(--font-family-mono);
    color: var(--tinte);
  }
  /* Zahlenspalten: Abstand zur Nachbarspalte, damit „250 m“ und „500 m“ nicht aneinanderstoßen */
  .tbl th.hk-num,
  .tbl td.hk-num {
    padding-left: 8px;
  }
  .tbl td:first-child {
    white-space: normal;
    display: flex;
    align-items: center;
    gap: 7px;
    text-align: left;
    font: 400 var(--fs-ui) / 1.3 var(--font-family-sans);
  }
  /* aufklappbarer Block (Im Umkreis, Luftlinie): Kopfzeile wie die Überschriften, Pfeil dreht beim Öffnen */
  .fold {
    display: flex;
    flex-direction: column;
    gap: 8px;
    padding-top: 10px;
    border-top: 1px solid var(--linie-2);
  }
  .fold-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    width: calc(100% + 8px);
    margin: 0 -4px;
    padding: 4px;
    border-radius: var(--r-reiter);
    text-align: left;
    color: var(--tinte);
    transition: background-color 160ms var(--kurve);
  }
  .fold-head:hover {
    background: var(--hover);
  }
  .fold-head:focus-visible {
    outline: 2px solid var(--v-500);
    outline-offset: 2px;
  }
  .fold-title {
    font-size: var(--fs-ui);
    font-weight: 600;
  }
  .fold-head :global(svg) {
    flex: none;
    color: var(--ui-text-3);
    transition: transform 160ms var(--kurve);
  }
  .fold.open .fold-head :global(svg) {
    transform: rotate(180deg);
  }
  .fold-body {
    display: flex;
    flex-direction: column;
    gap: 8px;
    align-items: flex-start;
  }
  .fold-sub {
    font-size: var(--ui-fs-1);
    color: var(--ui-text-3);
    line-height: 1.4;
  }
  .card {
    display: flex;
    flex-direction: column;
    gap: 10px;
    padding: 10px 12px 12px;
    border: 1px solid var(--linie);
    border-left: 3px solid var(--c);
    border-radius: var(--r-kasten);
    background: #fff;
  }
  .card-head {
    display: flex;
    align-items: flex-start;
    gap: 8px;
  }
  .card-head .dot {
    margin-top: 5px;
  }
  .card-title {
    flex: 1;
    min-width: 0;
    display: flex;
    flex-direction: column;
    line-height: 1.35;
  }
  .card-title strong {
    font-size: var(--fs-ui);
    font-weight: 600;
    color: var(--tinte);
  }
  .card-title small {
    font-size: 11.5px;
    color: var(--ui-text-3);
  }
  .kv {
    display: grid;
    grid-template-columns: auto 1fr;
    gap: 4px 12px;
    margin: 0;
  }
  .kv dt {
    display: inline-flex;
    align-items: center;
    gap: 5px;
    color: var(--tinte-2);
  }
  .kv dd {
    margin: 0;
    text-align: right;
    font: 500 12.5px/1.4 var(--font-family-mono);
    color: var(--tinte);
  }
  .out {
    display: flex;
    flex-direction: column;
    gap: 8px;
    padding-top: 12px;
    border-top: 1px solid var(--linie-2);
  }
  .scene-hint {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 4px 6px;
    margin: -2px 0 0;
    font-size: var(--ui-fs-1);
    color: var(--ui-text-2);
    line-height: 1.4;
  }
  .scene-hint :global(svg) {
    color: var(--v-500);
    flex: none;
  }
  .scene-hint .link {
    font: inherit;
    font-weight: 600;
    color: var(--v-500);
    border-radius: var(--r-marke);
  }
  .scene-hint .link:hover {
    text-decoration: underline;
    text-underline-offset: 3px;
  }
  .scene-hint .link:focus-visible {
    outline: 2px solid var(--v-500);
    outline-offset: 2px;
  }
  .out-hint {
    font-size: var(--ui-fs-1);
    color: var(--ui-text-3);
    line-height: 1.4;
  }
  .src {
    display: flex;
    flex-direction: column;
    gap: 2px;
    margin-top: auto;
    padding-top: 10px;
    border-top: 1px solid var(--linie-2);
    font-size: 11px;
    line-height: 1.45;
    color: var(--ui-text-3);
  }
  .src-title {
    font-weight: 600;
    color: var(--tinte-2);
  }
  @media (prefers-reduced-motion: reduce) {
    .tab,
    .tab::after,
    .row,
    .fold-head,
    .fold-head :global(svg) {
      transition: none;
    }
  }
</style>
