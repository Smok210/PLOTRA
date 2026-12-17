<script lang="ts">
  import { expandable } from '../../lib/actions/expandable';
  // Standort-Tool (Dok. 59): rechte Spalte – Reiter „Ansicht“ (Kennzahlen der gewählten Ansicht, gewähltes Ziel) und
  // „Steckbrief“ (bisheriges Standort-Panel: Bodenrichtwert, Bevölkerung, Planungsgrundlagen, Quellen) und „Eignung“
  // (Eignungsprofil, Dok. 60: Teilnoten je Nutzungsprofil, SuitabilityPanel).
  // Werte wie im Plan: Minuten und Meter in Geist Mono Variable („6 min · 480 m“), Umweg „1,3×“. Themenfarbe nur als kleiner Punkt.
  import Icon from '../../components/ui/Icon.svelte';
  import IconButton from '../../components/ui/IconButton.svelte';
  import Button from '../../components/ui/Button.svelte';
  import Modal from '../../components/ui/Modal.svelte';
  import SitePanel from '../panels/SitePanel.svelte';
  import SuitabilityPanel from './SuitabilityPanel.svelte';
  import TargetList from './TargetList.svelte';
  import { getWorkspace } from '../../lib/workspace/context';
  import { siteMap } from '../../lib/workspace/siteMap.svelte';
  import { siteAnalysis, groupLabel, categoryLabel, formatDistance, type PoiGroup } from '../../lib/workspace/siteAnalysis.svelte';
  import { ISO_MINUTES, SPEED_KMH, type BuildingUse, type MapPoi, type MapRoute, type TravelMode } from '../../lib/workspace/siteMapTypes';
  import { AIR_RINGS, MAP_GROUP_COLOR, airCounts, routeFor, topUses } from '../../lib/workspace/siteMapDraw';
  import { formatNumber } from '../../lib/util/math';
  import { t } from '../../lib/i18n/index.svelte';
  import { siteMapContext } from '../../lib/workspace/siteMapContext.svelte';
  import { suitability } from '../../lib/workspace/suitability.svelte';
  import { bplan } from '../../lib/workspace/bplan.svelte';
  import { roman } from '../../lib/workspace/bplanForm';

  /**
   * Dok. 74 Stufe 4: das linke Panel zeigt „view“ (Reiter Karte) bzw. „rating“ (Reiter Bewertung = Eignung + Grundlagen des
   * früheren Steckbriefs) ohne eigene Reiter; „all“ ist die rechte Spalte des Freigabe-Links (nur Ansicht).
   */
  let { part = 'all' }: { part?: 'all' | 'view' | 'rating' } = $props();
  const ws = getWorkspace();
  const inline = $derived(part !== 'all');
  const tab = $derived(part === 'view' ? 'view' : part === 'rating' ? 'rating' : siteMap.sharedView ? 'view' : siteMap.detailTab === 'view' ? 'view' : 'rating');

  // Planungsrecht der Schichten kommt aus der Standortanalyse (Steckbrief)
  $effect(() => {
    if (ws.projectId) siteAnalysis.open(ws.projectId, ws.evaluationId || null);
  });
  // Bebauungsplan-Steckbrief (Dok. 75 §3): Kurzzeile des maßgeblichen Baugebiets
  $effect(() => {
    if (ws.projectId) bplan.open(ws.projectId);
  });
  const bplanLine = $derived.by(() => {
    const z = bplan.activeZone;
    if (!z) return '';
    return [
      z.name,
      z.grz !== undefined ? `GRZ ${formatNumber(z.grz, 2)}` : '',
      z.gfz !== undefined ? `GFZ ${formatNumber(z.gfz, 2)}` : '',
      z.storeys !== undefined ? roman(z.storeys) : '',
    ]
      .filter(Boolean)
      .join(' · ');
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
  // ÖPNV-Takt aus dem Eignungsprofil (GTFS, Abfahrten werktags 7–9 Uhr im 10-Minuten-Gebiet): derselbe Abruf wie der Reiter „Eignung“
  // (je Projekt und Variante einmal, dann über die Socket-Ereignisse aktuell), kein eigener Fahrplanabruf
  $effect(() => {
    if (siteMap.view === 'network' && !siteMap.sharedView && ws.projectId) suitability.open(ws.projectId, ws.evaluationId || null, !ws.readOnly && !ws.shareToken);
  });
  const transitPerHour = $derived.by(() => {
    const c = suitability.data?.profiles?.family.subAreas.flatMap((a) => a.criteria).find((x) => x.id === 'transit_frequency');
    return c && !c.missing && c.value !== null ? c.value : null;
  });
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
    if (transitPerHour !== null)
      out.push({ glyph: 'transit', text: t('Public transport frequency: {n} departures/h (weekdays 7–9 am)', { n: formatNumber(transitPerHour, Number.isInteger(transitPerHour) ? 0 : 1) }) });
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
  /** Bebauungsplan, den der Dienst am Grundstück nennt (in Kraft oder im Verfahren) */
  const planHit = $derived(planning?.hits.find((h) => !!h.status));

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

  // Reiterwechsel: der gemeinsame Scrollbereich beginnt oben (sonst öffnet der Steckbrief mitten im Text)
  let body = $state<HTMLDivElement | null>(null);
  $effect(() => {
    void siteMap.detailTab;
    if (body) body.scrollTop = 0;
  });

  /* ---------------- Quellen und Hinweise: ein Dialog für alle drei Reiter (20.11.2026: Quellen nicht mehr in der Spalte) ---------------- */
  let sourcesOpen = $state(false);
  const sourceLines = $derived.by(() => {
    if (!sourcesOpen) return [];
    const line = (attribution: string, license?: string, stand?: string) => [attribution, license, stand ? t('Status: {date}', { date: stand }) : ''].filter(Boolean).join(' · ');
    const out: string[] = [];
    for (const x of map?.sources ?? []) out.push(line(x.attribution, x.license, x.stand));
    for (const x of siteAnalysis.analysis?.sources ?? []) out.push(line(x.attribution, x.license, x.stand));
    for (const x of siteAnalysis.analysis?.planning?.bplanSources ?? []) out.push(line(x.attribution, x.license));
    for (const c of suitability.profile?.subAreas.flatMap((a) => a.criteria) ?? []) if (c.source) out.push(line(c.source.name, undefined, c.source.stand ?? undefined));
    for (const x of suitability.data?.market?.sources ?? []) out.push(line(x.attribution, x.license, x.stand ?? undefined));
    return [...new Set(out)];
  });
</script>

<!-- eine Zielliste für Erreichbarkeit und Wege (gleiche Zeilen, gleiche Reihenfolge); „Wege“ mit Umweg-Spalte -->
{#snippet targets(detour: boolean)}
  {#if nearest.length}
    <TargetList rows={nearest} {mode} {detour} maxLength={bandMax} selected={siteMap.selectedPoi} onselect={(id) => siteMap.selectPoi(id)} />
  {:else}
    <p class="muted">{t('No destinations of the selected topics in the plan area.')}</p>
  {/if}
{/snippet}

<div class="details" class:inline>
  <div class="body" class:hk-scroll={!inline} bind:this={body}>
    {#if tab === 'rating' && !siteMap.sharedView}
      <!-- Bewertung: Eignungsprofil, darunter die Grundlagen des früheren Steckbriefs (Bodenrichtwert, Bevölkerung,
           Planungsgrundlagen) als Belege – ein Ort statt drei Reiter -->
      <!-- Bodenrichtwert und Zensus stehen unter „Markt“, die Planungsgrundlagen unter „Planungsrecht“ (Dok. 74 §12) -->
      <SuitabilityPanel />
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
          <!-- Minuten und Tempo im Titel: das Rad rechnet mit kürzeren Zeiten (2 / 4 / 6 min) als zu Fuß (5 / 10 / 15 min) -->
          <h3>{mode === 'walk' ? t('Reachable on foot in {list} min', { list: bands.join(' / ') }) : t('Reachable by bike in {list} min', { list: bands.join(' / ') })}</h3>
        </header>
        <div class="stats">
          {#each bands as b, i (b)}
            <div class="stat"><span>{t('in {n} min', { n: b })}</span><b class="hk-num">{bandCounts[i]}</b></div>
          {/each}
        </div>
        <header class="h"><h3>{t('Nearest destination per topic')}</h3></header>
        {@render targets(false)}
        <!-- Luftlinie zum Vergleich mit der Reichweite entlang der Wege; aufklappbar, anfangs zu -->
        <section class="fold" class:open={airOpen}>
          <button type="button" class="fold-head" aria-expanded={airOpen} aria-controls="loc-air-table" onclick={() => (airOpen = !airOpen)}>
            <span class="fold-title">{t('In the surroundings (straight line)')}</span>
            <Icon name="chevron-down" size={16} />
          </button>
          {#if airOpen}
            <div id="loc-air-table" class="fold-body">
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
            </div>
          {/if}
        </section>
      {:else if siteMap.view === 'routes'}
        <header class="h"><h3>{t('Nearest destination per topic')}</h3></header>
        {@render targets(true)}
        {#if detourMany}
          <p class="hint">{detourMany === 1 ? t('One destination is reached only with a detour of 1.5× or more.') : t('{n} destinations are reached only with a detour of 1.5× or more.', { n: detourMany })}</p>
        {/if}
      {:else if siteMap.view === 'network'}
        <header class="h"><h3>{t('Connection')}</h3></header>
        <ul class="finds">
          {#each findings as f, i (i)}
            <li class:muted-row={f.muted}>
              <svg viewBox="0 0 22 14" aria-hidden="true">
                {#if f.glyph === 'axis'}<path d="M1 7h20" class="g-axis" />
                {:else if f.glyph === 'node'}<path d="M11 2.5L15.5 7L11 11.5L6.5 7Z" class="g-node" />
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
      {:else if siteMap.view === 'layers'}
        <header class="h"><h3>{t('At the site')}</h3></header>
        <ul class="rows static">
          <li class="row" style:--c="var(--v-500)">
            <i class="dot" aria-hidden="true"></i>
            <span class="nm">{t('Planning law')}<small use:expandable>{planning ? (planning.hits[0]?.label ?? planning.hint.reason) : siteAnalysis.status === 'ready' ? t('no data') : t('loading…')}</small></span>
            <span class="v hk-num">{planning && planning.hint.paragraph !== 'unknown' ? `§ ${planning.hint.paragraph}` : '–'}</span>
          </li>
          <!-- Bebauungsplan-Steckbrief (Dok. 75 §3): Festsetzungen ansehen bzw. erfassen -->
          <li>
            <button type="button" class="row" style:--c="var(--v-500)" onclick={() => (bplan.dialogOpen = true)}>
              <i class="dot" aria-hidden="true"></i>
              <span class="nm">{t('Zoning plan')}<small>{bplan.activeZone ? bplanLine : planHit ? t('{plan} – enter provisions', { plan: planHit.label }) : planning?.hint.paragraph === '30' ? t('enter provisions') : t('none entered')}</small></span>
              <span class="v"><Icon name={bplan.activeZone ? 'pencil' : 'plus'} size={14} /></span>
            </button>
          </li>
          <li class="row" style:--c="var(--tinte)">
            <i class="dot" aria-hidden="true"></i>
            <span class="nm">{t('Uses nearby')}<small use:expandable>{useText || t('no buildings')}</small></span>
            <span class="v hk-num">500 m</span>
          </li>
          <li class="row" style:--c="var(--g-700)">
            <i class="dot" aria-hidden="true"></i>
            <span class="nm">{t('Green share')}<small use:expandable>{t('Parks, woods, allotments within 500 m')}</small></span>
            <span class="v hk-num">{pct(map.layers.greenShare500)}</span>
          </li>
          <li class="row" style:--c="var(--g-600)">
            <i class="dot" aria-hidden="true"></i>
            <span class="nm">{t('Terrain')}<small use:expandable>{terrainRange !== undefined ? t('Height difference in the plan area') : t('no terrain model')}</small></span>
            <span class="v hk-num">{terrainRange !== undefined ? `${formatNumber(terrainRange, 1)} m` : '–'}</span>
          </li>
        </ul>
      {/if}

    {/if}
    <!-- Quellen, Lizenzen und der Hinweis zur Verbindlichkeit: ein Knopf am Fuß der Spalte statt Fußzeilen in jedem Reiter -->
    <button type="button" class="src-btn" onclick={() => (sourcesOpen = true)}>{t('Sources and notes')}</button>
  </div>
</div>

<Modal bind:open={sourcesOpen} title={t('Sources and notes')} width="34rem">
  <div class="src-dialog">
    <p>{t('Orientation for project development from public data. Does not replace an expert report, a valuation or information from the authorities.')}</p>
    <ul>
      {#each sourceLines as l, i (i)}<li>{l}</li>{/each}
      <li>{t('Routes: own calculation along the path network, walking {walk} km/h, cycling {bike} km/h.', { walk: formatNumber(SPEED_KMH.walk, 1), bike: formatNumber(SPEED_KMH.bike, 0) })}</li>
    </ul>
    {#if map}<p class="src-date">{t('As of {date}', { date: new Date(map.computedAt).toLocaleDateString() })}</p>{/if}
  </div>
</Modal>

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
  /* im linken Panel (Karte, Bewertung): kein eigener Scrollbereich und kein Rand, das Panel scrollt */
  .details.inline {
    height: auto;
  }
  .details.inline .body {
    overflow: visible;
    padding: 0;
  }
  .body {
    flex: 1;
    min-height: 0;
    overflow-y: auto;
    overscroll-behavior: contain;
    /* schmale Blätter: die Schublade endet über dem Assistenten-Knopf (LocationSheet), hier ist kein Zusatzabstand nötig */
    padding: 12px 16px 16px;
    display: flex;
    flex-direction: column;
    gap: 12px;
  }
  .muted {
    margin: 0;
    line-height: var(--p-zeile-klein);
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
    font-weight: var(--p-gewicht-betont);
    color: var(--tinte);
    letter-spacing: -0.005em;
  }
  /* Kennzahlen als einfache Zeilen mit Haarlinie: Name grau links, Wert rechts (keine Kacheln, Reihenfolge wie im Markup) */
  .stats {
    display: flex;
    flex-direction: column;
  }
  .stat {
    display: flex;
    justify-content: space-between;
    align-items: baseline;
    gap: 12px;
    padding: 8px 0;
    border-bottom: 1px solid var(--linie-2);
  }
  .stat b {
    font: var(--p-gewicht-betont) var(--p-schrift-13)/var(--p-zeile-eng) var(--font-family-mono);
    color: var(--tinte);
  }
  .stat span {
    font-size: var(--p-schrift-12);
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
    column-gap: 8px;
    row-gap: 4px;
    align-items: center;
    padding: 8px 4px;
    margin: 0 -4px;
    box-sizing: border-box;
    text-align: left;
    font-size: var(--fs-ui);
    color: var(--tinte);
    border-radius: var(--r-knopf-s);
    transition: background-color var(--p-dauer-bedien) var(--p-kurve-aus);
  }
  .static .row {
    width: 100%;
    margin: 0;
    padding: 8px 0;
  }
  .nm {
    min-width: 0;
    display: flex;
    flex-direction: column;
    line-height: var(--p-zeile-ui);
  }
  .nm small {
    font-size: var(--p-schrift-11);
    color: var(--ui-text-3);
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .v {
    font: var(--p-gewicht-betont) var(--p-schrift-12)/var(--p-zeile-ui) var(--font-family-mono);
    text-align: right;
    white-space: nowrap;
    color: var(--tinte);
  }
  .hint {
    margin: 0;
    line-height: var(--p-zeile-klein);
    color: var(--ui-text-3);
  }
  .finds {
    list-style: none;
    margin: 0;
    padding: 0;
    display: flex;
    flex-direction: column;
    gap: 12px;
  }
  .finds li {
    display: grid;
    grid-template-columns: 22px minmax(0, 1fr) auto;
    gap: 8px;
    align-items: start;
    font-size: var(--fs-ui);
    line-height: var(--p-zeile-klein);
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
    font: var(--p-gewicht-betont) var(--p-schrift-12)/var(--p-zeile-klein) var(--font-family-mono);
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
  /* Linienarten wie im Plan: Achse (Straße) kräftig, Knoten als Raute, ÖPNV Petrol, Grünzug gepunktet */
  .g-axis {
    stroke: var(--network);
    stroke-width: 4;
    stroke-linecap: round;
  }
  .g-node {
    fill: var(--white);
    stroke: var(--network);
    stroke-width: 1.6;
    stroke-linejoin: round;
  }
  /* ÖPNV in Petrol wie im Plan */
  .g-transit {
    stroke: var(--reach-line);
    stroke-width: 2.6;
    stroke-linecap: round;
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
  .tbl {
    width: 100%;
    border-collapse: collapse;
    font-size: var(--fs-ui);
  }
  .tbl th {
    padding: 4px 0;
    white-space: nowrap;
    font: var(--p-gewicht-normal) var(--p-schrift-11)/var(--p-zeile-ui) var(--font-family-mono);
    color: var(--ui-text-3);
    text-align: right;
  }
  .tbl th:first-child {
    font-family: var(--font-family-sans);
    text-align: left;
  }
  .tbl td {
    padding: 8px 0;
    white-space: nowrap;
    border-top: 1px solid var(--linie-2);
    text-align: right;
    font: var(--p-gewicht-betont) var(--p-schrift-12)/var(--p-zeile-ui) var(--font-family-mono);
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
    gap: 8px;
    text-align: left;
    font: 400 var(--fs-ui) / 1.3 var(--font-family-sans);
  }
  /* aufklappbarer Block (Im Umkreis, Luftlinie): Kopfzeile wie die Überschriften, Pfeil dreht beim Öffnen */
  .fold {
    display: flex;
    flex-direction: column;
    gap: 8px;
    padding-top: 12px;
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
    border-radius: var(--r-knopf-s);
    text-align: left;
    color: var(--tinte);
    transition: background-color var(--p-dauer-bedien) var(--p-kurve-aus);
  }
  @media (hover: hover) and (pointer: fine) {
  .fold-head:hover {
    background: var(--hover);
  }
}
  .fold-head:focus-visible {
    outline: 2px solid var(--fokus);
    outline-offset: 2px;
  }
  .fold-title {
    font-size: var(--fs-ui);
    font-weight: var(--p-gewicht-betont);
  }
  .fold-head :global(svg) {
    flex: none;
    color: var(--ui-text-3);
    transition: transform var(--p-dauer-bedien) var(--p-kurve-aus);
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
  .card {
    display: flex;
    flex-direction: column;
    gap: 12px;
    padding: 12px 12px 12px;
    /* Gruppenfarbe nur am 6-px-Statuspunkt im Kopf, kein farbiger Rand links */
    border: 1px solid var(--linie);
    border-radius: var(--r-kasten);
    background: var(--white);
  }
  .card-head {
    display: flex;
    align-items: flex-start;
    gap: 8px;
  }
  .card-head .dot {
    width: 6px;
    height: 6px;
    margin-top: 8px;
  }
  .card-title {
    flex: 1;
    min-width: 0;
    display: flex;
    flex-direction: column;
    line-height: var(--p-zeile-klein);
  }
  .card-title strong {
    font-size: var(--fs-ui);
    font-weight: var(--p-gewicht-betont);
    color: var(--tinte);
  }
  .card-title small {
    font-size: var(--p-schrift-11);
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
    gap: 4px;
    color: var(--tinte-2);
  }
  .kv dd {
    margin: 0;
    text-align: right;
    font: var(--p-gewicht-betont) var(--p-schrift-12)/var(--p-zeile-klein) var(--font-family-mono);
    color: var(--tinte);
  }
  @media (prefers-reduced-motion: reduce) {
  .row,
  .fold-head,
  .fold-head :global(svg) {
      transition: none;
    }
  }
  .src-btn {
    align-self: flex-start;
    margin-top: auto;
    height: var(--h-mini);
    padding-top: 0;
    font-size: var(--p-schrift-12);
    color: var(--ui-text-3);
    text-decoration: underline;
    text-underline-offset: 2px;
  }
  @media (hover: hover) and (pointer: fine) {
  .src-btn:hover {
    color: var(--tinte);
  }
}
  .src-btn:focus-visible {
    outline: 2px solid var(--fokus);
    outline-offset: 2px;
  }
  .src-dialog {
    display: flex;
    flex-direction: column;
    gap: 12px;
    font-size: var(--ui-fs-1);
    line-height: var(--p-zeile-text);
    color: var(--tinte-2);
  }
  .src-dialog p {
    margin: 0;
  }
  .src-dialog ul {
    margin: 0;
    padding-left: 16px;
    display: flex;
    flex-direction: column;
    gap: 2px;
    overflow-wrap: anywhere;
  }
  .src-date {
    color: var(--ui-text-3);
  }
</style>
