// Standort-Tool (Dok. 59): Planblatt A3 quer einer Ansicht im Browser erzeugen – zum Herunterladen (SVG) und für die Seiten
// im Bericht (ReportSheets). Der Plan wird mit LocationMap im Ruhemodus außerhalb des Bildschirms im Blattmaßstab gezeichnet,
// die berechneten Stile werden eingetragen (serializeMapSvg), die Farben der Legende aus den CSS-Variablen des Plans aufgelöst.
// Das Blatt selbst setzt siteMapSheet.ts (reine Funktionen, getestet).
import { flushSync, mount, unmount } from 'svelte';
import LocationMap from './LocationMap.svelte';
import { siteMap, viewLabel, viewCaption, sheetLabel, MODE_VIEWS, type LayerSheet, type MapView } from '../../lib/workspace/siteMap.svelte';
import { siteAnalysis, categoryLabel, groupLabel, formatDistance, type PoiGroup } from '../../lib/workspace/siteAnalysis.svelte';
import { ISO_MINUTES, SPEED_KMH, type BuildingUse, type MapPoi, type SiteMap, type TravelMode } from '../../lib/workspace/siteMapTypes';
import { AIR_RINGS, airCounts, formatDetour, formatRoute, serializeMapSvg, topUses } from '../../lib/workspace/siteMapDraw';
import {
  DEFAULT_PALETTE,
  buildSheetSvg,
  sheetPlanView,
  sketchLegend,
  type LegendItem,
  type Palette,
  type SheetPlanView,
  sheetSlug
} from '../../lib/workspace/siteMapSheet';
import { formatNumber } from '../../lib/util/math';
import { t } from '../../lib/i18n/index.svelte';
import { siteMapContext, TERRAIN_CREDIT } from '../../lib/workspace/siteMapContext.svelte';

export interface RenderedPlan {
  svg: string;
  plan: SheetPlanView;
  palette: Palette;
  /** Farben der Nutzungen (Schichten) */
  uses: Record<BuildingUse, string>;
  /** was der gezeichnete Plan enthält (für die Legende): Ziele als Punkt ohne Pin, Weg zum Grün mit Einfassung,
   *  Höhenlinien, Kartenbilder der Planungsebenen, orientierende Schraffur */
  has?: { dots: boolean; greenCase: boolean; contours: boolean; raster: boolean; hatch: boolean };
}

/* ---------------- Farben auflösen ---------------- */
let probe: CanvasRenderingContext2D | null = null;
/** beliebige CSS-Farbe (auch color-mix) → #rrggbb; Ersatzwert, wenn der Browser sie nicht kennt */
function hex(value: string, fallback: string): string {
  const v = value.trim();
  if (!v) return fallback;
  if (/^#[0-9a-f]{6}$/i.test(v)) return v.toLowerCase();
  try {
    probe ??= Object.assign(document.createElement('canvas'), { width: 1, height: 1 }).getContext('2d', { willReadFrequently: true });
    if (!probe) return fallback;
    probe.clearRect(0, 0, 1, 1);
    probe.fillStyle = '#000';
    probe.fillStyle = v;
    probe.fillRect(0, 0, 1, 1);
    const [r, g, b, a] = probe.getImageData(0, 0, 1, 1).data;
    if (!a) return fallback;
    return '#' + [r, g, b].map((c) => c.toString(16).padStart(2, '0')).join('');
  } catch {
    return fallback;
  }
}
function paletteOf(el: Element): { palette: Palette; uses: Record<BuildingUse, string> } {
  const cs = getComputedStyle(el);
  const v = (name: string, fb: string) => hex(cs.getPropertyValue(name), fb);
  const D = DEFAULT_PALETTE;
  return {
    palette: {
      paper: v('--white', D.paper),
      ground: v('--m-ground', D.ground),
      ink: v('--m-ink', D.ink),
      ink2: v('--m-ink2', D.ink2),
      ink3: v('--m-ink3', D.ink3),
      accent: v('--m-accent', D.accent),
      accentSoft: v('--m-accent-soft', D.accentSoft),
      line: v('--linie', D.line),
      bldg: v('--m-bldg', D.bldg),
      bldgLine: v('--m-bldg-line', D.bldgLine),
      green: v('--m-green', D.green),
      greenCase: v('--m-green-case', D.greenCase),
      groups: {
        education: v('--c-edu', D.groups.education),
        supply: v('--c-sup', D.groups.supply),
        mobility: v('--c-mob', D.groups.mobility),
        leisure: v('--c-lei', D.groups.leisure),
        green: v('--c-grn', D.groups.green)
      }
    },
    uses: {
      residential: v('--u-residential', '#dce4e1'),
      mixed: v('--u-mixed', '#bfddd3'),
      commercial: v('--u-commercial', '#8a9a96'),
      public: v('--u-public', '#c9bee6'),
      other: v('--u-other', '#eaefed')
    }
  };
}

/* ---------------- Stand des Blatts ---------------- */
/** Fortbewegung, Themen und Ebenen eines Blatts: beim Herunterladen der Stand der Bedienung, im Bericht der beim Übernehmen
 *  festgehaltene Stand (SiteMapEdits.report) – das Blatt hängt dann nicht davon ab, was gerade im Schritt eingestellt ist */
export interface SheetState {
  mode: TravelMode;
  groups: PoiGroup[];
  sheets: LayerSheet[];
  /** Luftlinien-Ringe 250 / 500 / 1000 m (nur Erreichbarkeit) */
  rings?: boolean;
  /** Gebäudekonturen im Plan (fehlt: an) */
  contours?: boolean;
}
const liveState = (): SheetState => ({ mode: siteMap.mode, groups: siteMap.groups, sheets: siteMap.sheets, rings: siteMap.airRings, contours: siteMap.contours });
/** Ringe wirken nur auf das Blatt der Erreichbarkeit */
const ringsOn = (view: MapView, st: SheetState) => view === 'reach' && st.rings === true;

/* ---------------- Plan zeichnen ---------------- */
const cache = new Map<string, RenderedPlan>();
const CACHE_MAX = 12;

function cacheKey(map: SiteMap, view: MapView, st: SheetState) {
  // nur der Teil der Änderungen, der den Plan ändert (nicht die Berichtsauswahl)
  const { hidden, moved, sketches } = siteMap.edits;
  // Schichten: nachgeladene Höhenlinien und Planungsbilder gehören zum Stand (sonst bliebe ein Plan ohne sie im Speicher)
  // (Stand des Höhenmodells statt nur „Linien ja/nein“: ein Blatt aus der Ladezeit darf nach einem Fehlschlag nicht bleiben)
  const extra = view === 'layers' ? [siteMapContext.terrainState(map.base.origin), siteMapContext.planningFor(siteMap.projectId, map.base.origin).map((r) => r.id)] : null;
  return JSON.stringify([map.computedAt, map.base.origin, view, st.mode, st.groups, st.sheets, ringsOn(view, st), st.contours !== false, hidden, moved, sketches, siteAnalysis.analysis?.planning?.hint.paragraph, extra]);
}

/** `fn` ausführen, während die Planrand-Gruppen (`.furniture`) aus dem SVG genommen sind */
export function withoutFurniture<T>(svg: Element, fn: () => T): T {
  const taken = [...svg.querySelectorAll('.furniture')].map((g) => ({ g, parent: g.parentNode!, next: g.nextSibling }));
  for (const { g } of taken) g.remove();
  try {
    return fn();
  } finally {
    for (const { g, parent, next } of taken) parent.insertBefore(g, next && next.parentNode === parent ? next : null);
  }
}

/** Untertitel rechts im Kopf: „Standortanalyse · Variante 1“ (die Marke „Standort-Tool“ steht nur im Fuß) */
export function sheetSubtitle(variant?: string): string {
  return variant ? `${t('Location analysis')} · ${variant}` : t('Location analysis');
}

/** Plan einer Ansicht im Blattmaßstab als SVG-Text (nur im Browser) */
export function renderPlan(map: SiteMap, view: MapView, st: SheetState = liveState()): RenderedPlan {
  const key = cacheKey(map, view, st);
  const hit = cache.get(key);
  if (hit) return hit;
  const plan = sheetPlanView(map, view, st.mode, st.groups, ringsOn(view, st));
  const host = document.createElement('div');
  // außerhalb des Bildschirms, aber sichtbar (sonst trügen alle Elemente „visibility:hidden“ in die Datei)
  host.style.cssText = `position:fixed;left:-${plan.wPx + 200}px;top:0;width:${plan.wPx}px;height:${plan.hPx}px;pointer-events:none;contain:strict;`;
  host.setAttribute('aria-hidden', 'true');
  document.body.appendChild(host);
  let cmp: Record<string, any> | null = null;
  try {
    cmp = mount(LocationMap, {
      target: host,
      props: { map, view, still: true, width: plan.wPx, height: plan.hPx, controls: false, caption: false, fixed: plan.fixed, mode: st.mode, groups: st.groups, sheets: st.sheets, rings: ringsOn(view, st), contours: st.contours !== false, selected: null }
    });
    flushSync();
    const svg = host.querySelector('svg');
    const lm = host.querySelector('.lm') ?? host;
    if (!svg) throw new Error('no plan');
    // Planrand (Maßstab, Nordpfeil, Quellenvermerk) setzt das Blatt selbst (Maßstab, Nordpfeil, „Quellen“): die Gruppen
    // für das Serialisieren aus dem Plan nehmen statt nur auszublenden – sonst stünde der OSM-Vermerk zweimal in der
    // Datei (einmal unsichtbar im Planrahmen) und Programme ohne display-Unterstützung zeigten ihn doppelt.
    // Danach an derselben Stelle wieder einsetzen, damit Svelte beim Aushängen seinen DOM vollständig vorfindet.
    const has = {
      dots: !!svg.querySelector('.pins circle.pin-dot[class*="g-"]'),
      greenCase: !!svg.querySelector('.route-k'),
      contours: [...svg.querySelectorAll('.layers path.contour')].some((p) => (p.getAttribute('d') ?? '').length > 2),
      raster: !!svg.querySelector('.layers .plan-raster'),
      hatch: !!svg.querySelector('.layers .plan-area')
    };
    const out: RenderedPlan = { svg: withoutFurniture(svg, () => serializeMapSvg(svg)), plan, ...paletteOf(lm), has };
    cache.set(key, out);
    if (cache.size > CACHE_MAX) cache.delete(cache.keys().next().value!);
    return out;
  } finally {
    if (cmp) unmount(cmp);
    host.remove();
  }
}

/* ---------------- Inhalte des Blatts ---------------- */
const mpm = (m: TravelMode) => (SPEED_KMH[m] * 1000) / 60;
const dist = (m: number) => formatDistance(m, formatNumber);
const pct = (v: number) => `${formatNumber(v * 100, v < 0.1 ? 1 : 0)} %`;
const USE_LABEL: Record<BuildingUse, () => string> = {
  residential: () => t('Residential'),
  mixed: () => t('Mixed use'),
  commercial: () => t('Commercial'),
  public: () => t('Public'),
  other: () => t('Other')
};

export function sheetLegend(map: SiteMap, view: MapView, r: RenderedPlan, st: SheetState = liveState()): LegendItem[] {
  const P = r.palette;
  const { groups, mode } = st;
  const plot: LegendItem = { sym: 'plot', label: t('Site') };
  let items: LegendItem[];
  if (view === 'reach')
    items = [
      plot,
      { sym: 'iso', label: mode === 'walk' ? t('Reach on foot: {list} min', { list: ISO_MINUTES.walk.join(' / ') }) : t('Reach by bike: {list} min', { list: ISO_MINUTES.bike.join(' / ') }) },
      ...(ringsOn(view, st) ? [{ sym: 'ring', label: ringsLabel() } as LegendItem] : []),
      ...groups.map((g): LegendItem => ({ sym: 'pin', label: groupLabel(g), color: P.groups[g] }))
    ];
  else if (view === 'routes')
    items = [
      plot,
      // Weg zum Grün: wie im Plan mit schmaler Einfassung in Nahversorgungsgrün (route-k)
      ...groups.map((g): LegendItem => ({ sym: 'route', label: `${t('Route along the network')} · ${groupLabel(g)}`, color: P.groups[g], casing: g === 'green' ? P.greenCase : undefined })),
      { sym: 'air', label: t('Straight line'), color: P.ink2 }
    ];
  else if (view === 'network') {
    const s = map.structure;
    items = [plot, { sym: 'axis', label: t('Main axis') }, { sym: 'node', label: t('Node') }];
    if (s.transit.lines.some((l) => l.kind !== 'bus')) items.push({ sym: 'tram', label: t('Tram and rail') });
    if (s.transit.lines.some((l) => l.kind === 'bus')) items.push({ sym: 'bus', label: t('Bus') });
    if (s.transit.stops.length) items.push({ sym: 'stop', label: t('Stop') });
    if (s.corridors.length) items.push({ sym: 'corridor', label: t('Green corridor') });
    if (s.barriers.length) items.push({ sym: 'barrier', label: t('Barrier') });
    if (s.bridges.length) items.push({ sym: 'bridge', label: t('Bridge') });
  } else
    items = [
      plot,
      { sym: 'conn', label: t('The site through all layers') },
      ...(['residential', 'mixed', 'commercial', 'public'] as BuildingUse[]).map((u): LegendItem => ({ sym: 'swatch', label: USE_LABEL[u](), color: r.uses[u] })),
      ...(r.has?.contours ? [{ sym: 'contour', label: t('Contour line') } as LegendItem] : []),
      ...(r.has?.raster ? [{ sym: 'raster', label: t('Planning map layer') } as LegendItem] : r.has?.hatch ? [{ sym: 'hatch', label: t('Planning context (indicative)') } as LegendItem] : [])
    ];
  // Pins: nächstes Ziel je Kategorie (Papier hat keine Themenchips – die Themenfarben stehen deshalb als Pinzeilen oben);
  // alle übrigen Ziele als kleiner Punkt in der Themenfarbe (Zeichen hier neutral in Tinte 2)
  if (r.has?.dots && (view === 'reach' || view === 'routes')) items.push({ sym: 'dot', label: t('Further destination'), color: P.ink2 });
  if (view !== 'layers') items.push(...sketchLegend(siteMap.edits.sketches, P, t('Own sketch')));
  return items;
}

export function sheetFacts(map: SiteMap, view: MapView, st: SheetState = liveState()): { label: string; value: string }[] {
  const { groups, mode } = st;
  const reach = map.reach[mode];
  const byId = new Map(map.pois.map((p) => [p.id, p]));
  const routes = reach.routes
    .map((r) => ({ r, p: byId.get(r.poiId) }))
    .filter((x): x is { r: (typeof reach.routes)[number]; p: MapPoi } => !!x.p && groups.includes(x.p.group))
    .sort((a, b) => a.r.length - b.r.length);
  if (view === 'reach') {
    const shown = map.pois.filter((p) => groups.includes(p.group));
    const bands = ISO_MINUTES[mode].map((b) => ({
      label: t('Destinations in {n} min', { n: b }),
      value: formatNumber(shown.filter((p) => (reach.poiNet[p.id] ?? Infinity) <= b * mpm(mode)).length, 0)
    }));
    // Luftlinien-Ringe: Ziele der gezeigten Themen je Ring (kumulativ, airCounts), eine Zeile direkt unter den Minutenbändern
    const rings: { label: string; value: string }[] = [];
    if (ringsOn(view, st)) {
      const c = airCounts(map.pois, groups);
      const sum = AIR_RINGS.map((_, k) => groups.reduce((a, g) => a + c[g][k], 0));
      rings.push({ label: t('Straight line up to {list} m', { list: AIR_RINGS.map((r) => formatNumber(r, 0)).join(' / ') }), value: sum.map((n) => formatNumber(n, 0)).join(' / ') });
    }
    return [...bands, ...rings, ...routes.slice(0, 9).map(({ r }) => ({ label: categoryLabel(r.category), value: formatRoute(r.minutes, r.length, formatNumber) }))];
  }
  if (view === 'routes')
    return routes.slice(0, 14).map(({ r }) => ({ label: categoryLabel(r.category), value: `${formatRoute(r.minutes, r.length, formatNumber)} · ${formatDetour(r.detour, formatNumber)}` }));
  if (view === 'network') {
    const f = map.structure.facts;
    const out = [{ label: t('Main axes at the site'), value: formatNumber(f.axesAtPlot, 0) }];
    if (f.nearestNode) out.push({ label: t('Nearest node of the main network'), value: dist(f.nearestNode.distance) });
    out.push({ label: t('Nodes within the 10-minute area'), value: formatNumber(f.nodesIn10min, 0) });
    if (f.nearestStop) {
      const kind = { tram: t('Nearest tram stop'), rail: t('Nearest railway station'), bus: t('Nearest bus stop') }[f.nearestStop.kind];
      out.push({ label: kind, value: formatRoute(f.nearestStop.net / mpm('walk'), f.nearestStop.net, formatNumber) });
    }
    out.push({ label: t('Green corridors within 400 m'), value: formatNumber(f.corridorsWithin400, 0) });
    if (f.nearestBridge) out.push({ label: t('Nearest bridge'), value: dist(f.nearestBridge.net) });
    return out;
  }
  if (view === 'layers') {
    const tf = map.base.contours.length ? undefined : siteMapContext.terrainFor(map.base.origin);
    // Höhenunterschied: aus dem Plan, sonst aus dem nachgeladenen Höhenmodell (wie die Ebene „Gelände und Wasser“)
    const L = { ...map.layers, terrainRange: map.layers.terrainRange ?? (tf ? Math.round(tf.range * 10) / 10 : undefined) };
    const out: { label: string; value: string }[] = [];
    const p = siteAnalysis.analysis?.planning?.hint.paragraph;
    if (st.sheets.includes('planning') && p && p !== 'unknown') out.push({ label: sheetLabel('planning'), value: `§ ${p} BauGB` });
    const uses = topUses(L.useShare500);
    return [
      ...out,
      ...uses.map(([u, v]) => ({ label: `${USE_LABEL[u]()} (500 m)`, value: pct(v) })),
      { label: t('Green share'), value: pct(L.greenShare500) },
      ...(L.terrainRange !== undefined ? [{ label: t('Height difference'), value: `${formatNumber(L.terrainRange, 1)} m` }] : [])
    ];
  }
  return [];
}

/** Legendenzeile der Luftlinien-Ringe: „Luftlinie 250 / 500 / 1.000 m“ */
export function ringsLabel(): string {
  return t('Straight line {list} m', { list: AIR_RINGS.map((r) => formatNumber(r, 0)).join(' / ') });
}

export function sheetSources(map: SiteMap, view?: MapView, sheets: LayerSheet[] = siteMap.sheets): string[] {
  const fmtDate = (s?: string) => {
    const m = s && /^(\d{4})-(\d{2})-(\d{2})/.exec(s);
    return m ? `${m[3]}.${m[2]}.${m[1]}` : (s ?? '');
  };
  const lines = map.sources.map((s) => [s.attribution, s.license, s.stand ? t('As of {date}', { date: fmtDate(s.stand) }) : ''].filter(Boolean).join(' · '));
  if (!map.sources.some((s) => /openstreetmap/i.test(s.attribution))) lines.unshift(`${t('© OpenStreetMap contributors')} · ODbL`);
  // Schichten: nachgeladene Inhalte (Höhenlinien, Kartenbilder der Planungsebenen) wie im Plan selbst nennen
  if (view === 'layers') {
    if (sheets.includes('ground') && !map.base.contours.length && siteMapContext.terrainFor(map.base.origin))
      lines.push(t('Elevation data: {a}', { a: TERRAIN_CREDIT }));
    const planning = sheets.includes('planning') ? siteMapContext.planningFor(siteMap.projectId, map.base.origin) : [];
    if (planning.length) lines.push(t('Map layers: {a}', { a: planning.map((r) => [r.name, r.attribution].filter(Boolean).join(' · ')).join(', ') }));
  }
  lines.push(t('Routes: own calculation along the path network, walking {walk} km/h, cycling {bike} km/h.', { walk: formatNumber(SPEED_KMH.walk, 1), bike: formatNumber(SPEED_KMH.bike, 0) }));
  return lines;
}

export interface SheetMeta {
  project: string;
  /** Name der Variante (Untertitel „Standortanalyse · Variante 1“) */
  variant?: string;
  number?: string;
  page?: string;
  date?: string;
  idPrefix?: string;
}

/** komplettes Planblatt einer Ansicht (SVG-Text) */
export function buildViewSheet(map: SiteMap, view: MapView, meta: SheetMeta, st: SheetState = liveState(), rendered = renderPlan(map, view, st)): string {
  return buildSheetSvg({
    planSvg: rendered.svg,
    plan: rendered.plan,
    // Erreichbarkeit und Wege gibt es je Fortbewegung als eigenes Blatt: im Titel unterscheiden
    title: MODE_VIEWS.includes(view) ? `${viewLabel(view)} · ${st.mode === 'walk' ? t('On foot') : t('Bike')}` : viewLabel(view),
    caption: viewCaption(view, st.mode),
    project: meta.project,
    subtitle: sheetSubtitle(meta.variant),
    number: meta.number,
    page: meta.page,
    date: meta.date ?? new Date().toLocaleDateString(undefined, { year: 'numeric', month: '2-digit', day: '2-digit' }),
    legend: sheetLegend(map, view, rendered, st),
    facts: sheetFacts(map, view, st),
    sources: sheetSources(map, view, st.sheets),
    texts: { legend: t('Legend'), facts: t('Key figures'), sources: t('Sources'), scale: t('Scale'), noScale: t('Isometric, not to scale'), brand: t('Location tool'), analysis: t('Location analysis') },
    palette: rendered.palette,
    idPrefix: meta.idPrefix ?? `s${view}-`
  });
}

/** Dateiname „projekt-standort-erreichbarkeit.svg“ (Umlaute als ae/oe/ue, ß als ss) */
export function sheetFileName(project: string, view: MapView): string {
  return `${sheetSlug(project) || 'plotra'}-${sheetSlug(t('Location'))}-${sheetSlug(viewLabel(view))}.svg`;
}

/** Planblatt herunterladen */
export function downloadSheet(view: MapView, project: string, variant?: string): boolean {
  const map = siteMap.map;
  if (!map) return false;
  const svg = buildViewSheet(map, view, { project, variant });
  const blob = new Blob([`<?xml version="1.0" encoding="UTF-8"?>\n`, svg], { type: 'image/svg+xml' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = sheetFileName(project, view);
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
  return true;
}
