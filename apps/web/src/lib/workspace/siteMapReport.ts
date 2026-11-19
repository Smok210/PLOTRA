// Standort-Tool (Dok. 59): Planblätter im Bericht. Reine Funktionen (ohne Svelte, testbar).
// Die Auswahl liegt je Projekt auf dem Server (SiteMapEdits.report), jedes Blatt hält Ansicht, Fortbewegung, Themen und
// Ebenen fest – der Bericht sieht für alle Bearbeiter, Geräte und Sitzungen gleich aus und ändert sich nicht mit der
// Bedienung im Schritt „Standort“. Je Ansicht höchstens ein Blatt, bei Erreichbarkeit und Wegen je Fortbewegung eins
// (Reichweite zu Fuß und mit dem Rad nebeneinander).
import type { PoiCategory, PoiGroup } from './siteAnalysis.svelte';
import type { MapPoi, MapRoute, ReportLayer, ReportSheet, ReportView, SiteMap, SiteMapEdits, TravelMode } from './siteMapTypes';

export const REPORT_VIEWS: ReportView[] = ['reach', 'routes', 'network', 'layers', 'scan'];
const ALL_GROUPS: PoiGroup[] = ['education', 'supply', 'mobility', 'leisure', 'green'];
const ALL_LAYERS: ReportLayer[] = ['planning', 'use', 'access', 'green', 'ground'];
/** Ansichten, in denen die Fortbewegung wirkt (wie MODE_VIEWS im Speicher) */
const MODE_DEPENDENT: ReportView[] = ['reach', 'routes'];

/**
 * Grundauswahl, solange im Projekt noch nie gewählt wurde: Erreichbarkeit und Wege zu Fuß sowie Netz & Struktur. Die Blätter
 * ersetzen den Standortsteckbrief im Bericht (Dok. 59), daher gibt es von Anfang an welche.
 */
export const DEFAULT_REPORT: ReportSheet[] = [
  { view: 'reach', mode: 'walk', groups: [...ALL_GROUPS], sheets: [...ALL_LAYERS] },
  { view: 'routes', mode: 'walk', groups: [...ALL_GROUPS], sheets: [...ALL_LAYERS] },
  { view: 'network', mode: 'walk', groups: [...ALL_GROUPS], sheets: [...ALL_LAYERS] }
];

/** Blatt in Normalform: Fortbewegung nur dort, wo sie wirkt; Themen und Ebenen ohne Doppel in fester Reihenfolge */
export function normalizeSheet(s: ReportSheet): ReportSheet {
  return {
    view: s.view,
    mode: MODE_DEPENDENT.includes(s.view) ? s.mode : 'walk',
    groups: ALL_GROUPS.filter((g) => s.groups.includes(g)),
    sheets: ALL_LAYERS.filter((l) => s.sheets.includes(l))
  };
}

/** Schlüssel eines Blatts im Bericht: „reach-walk“, „reach-bike“, „network“ … */
export function reportKey(s: Pick<ReportSheet, 'view' | 'mode'>): string {
  return MODE_DEPENDENT.includes(s.view) ? `${s.view}-${s.mode}` : s.view;
}

/** Blätter des Projekts (gespeicherte Auswahl oder Grundauswahl), sortiert nach Ansicht, zu Fuß vor Rad */
export function reportOf(edits: Pick<SiteMapEdits, 'report'>): ReportSheet[] {
  return sortReport((edits.report ?? DEFAULT_REPORT).map(normalizeSheet));
}

function sortReport(list: ReportSheet[]): ReportSheet[] {
  const rank = (s: ReportSheet) => REPORT_VIEWS.indexOf(s.view) * 2 + (s.mode === 'bike' ? 1 : 0);
  const seen = new Set<string>();
  return [...list]
    .sort((a, b) => rank(a) - rank(b))
    .filter((s) => {
      const k = reportKey(s);
      if (seen.has(k)) return false;
      seen.add(k);
      return true;
    });
}

/** Blatt aufnehmen bzw. ein Blatt gleichen Schlüssels durch den neuen Stand ersetzen */
export function upsertSheet(list: ReportSheet[], s: ReportSheet): ReportSheet[] {
  const n = normalizeSheet(s);
  const k = reportKey(n);
  return sortReport([...list.filter((x) => reportKey(x) !== k), n]);
}

export function removeSheet(list: ReportSheet[], key: string): ReportSheet[] {
  return list.filter((x) => reportKey(x) !== key);
}

/** gleiches Blatt mit gleichem Inhalt (Themen, Ebenen)? */
export function sameSheet(a: ReportSheet, b: ReportSheet): boolean {
  const x = normalizeSheet(a);
  const y = normalizeSheet(b);
  if (reportKey(x) !== reportKey(y)) return false;
  // Themen wirken nur auf Ansichten mit Zielen, Ebenen nur auf „Schichten“ – sonst gilt das Blatt als unverändert
  const usesGroups = x.view === 'reach' || x.view === 'routes' || x.view === 'scan';
  if (usesGroups && x.groups.join() !== y.groups.join()) return false;
  return x.view !== 'layers' || x.sheets.join() === y.sheets.join();
}

/** Stand der Bedienung als Blatt (aktuelle Ansicht mit Fortbewegung, Themen, Ebenen) */
export function sheetFromState(view: ReportView, mode: TravelMode, groups: PoiGroup[], sheets: ReportLayer[]): ReportSheet {
  return normalizeSheet({ view, mode, groups, sheets });
}

/**
 * Nächstes Ziel je Kategorie entlang des Wegenetzes (Steckbrief im Bericht): Route und das Ziel, zu dem sie führt.
 * Name und Entfernung kommen so immer vom selben Ziel – das luftliniennächste Ziel der Standortanalyse ist oft ein anderes
 * (z. B. „Palaisgarten“ 239 m Luftlinie, die kürzeste Route führt aber zum „Palaispark“).
 */
export function networkNearest(map: Pick<SiteMap, 'pois' | 'reach'> | null | undefined, mode: TravelMode = 'walk'): Map<PoiCategory, { route: MapRoute; poi?: MapPoi }> {
  const out = new Map<PoiCategory, { route: MapRoute; poi?: MapPoi }>();
  if (!map) return out;
  const byId = new Map(map.pois.map((p) => [p.id, p]));
  for (const r of map.reach[mode].routes) {
    const prev = out.get(r.category);
    // je Kategorie die kürzeste Route (der Server liefert eine je Kategorie; doppelt vorsichtshalber die kürzere)
    if (!prev || r.length < prev.route.length) out.set(r.category, { route: r, poi: byId.get(r.poiId) });
  }
  return out;
}
