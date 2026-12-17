// Steckbrief einer Haltestelle im Standort-Plan (Klick auf einen Haltestellenpunkt, Ansichten „Netz & Struktur“ und Ebene „ÖPNV“):
// welche Linien dort abfahren und in welchem Takt. Die Punkte im Plan stammen seit Revision 6 aus der Fahrplandatei (ersatzweise,
// ohne Fahrplan im Umkreis, aus OpenStreetMap), die Abfahrten aus der Fahrplandatei (gtfs.ts, werktags 7–9 Uhr am Stichtag).
// Zuordnung: GTFS-Stationen bis MATCH_RADIUS_M um den Punkt; gleicher Name zählt vor kurzer Entfernung, ohne passenden Namen nur
// eine Station bis UNNAMED_MATCH_M. Liegen mehrere Stationen gleichen Namens beieinander (Bus- und Straßenbahnsteig als getrennte
// Stationen), werden sie zusammengefasst – je Fahrt eine Abfahrt.
//
// Takt: die Datei kennt keine Fahrtrichtung. Abfahrten je Stunde zählen beide Richtungen; der Takt je Richtung ist die Hälfte
// davon (an Endhaltestellen fährt eine Linie nur in eine Richtung – dort ist er so etwas zu lang angegeben). Orientierend.
import { gtfsDepartures, gtfsInfo, gtfsStationsAround, GTFS_SOURCE_NAME, GTFS_WINDOW_HOURS, TRANSIT_MODES, type GtfsStation, type TransitMode } from './gtfs.js';
import type { LonLat } from './types.js';

/** so weit darf die GTFS-Station vom angeklickten OSM-Punkt liegen (m) */
export const MATCH_RADIUS_M = 250;
/**
 * Ohne passenden Namen gilt eine Station nur so nah am Punkt als dieselbe Haltestelle (m). Sonst zeigte ein OSM-Halt, den der
 * Fahrplan nicht kennt (nur bei Umleitungen bedient), die Abfahrten der nächsten anderen Station.
 */
export const UNNAMED_MATCH_M = 40;
/** Stationen gleichen Namens bis zu diesem Abstand gehören zur selben Haltestelle (m) */
const SAME_NAME_M = 300;

export interface TransitStopLine {
  /** Liniennummer bzw. -name aus dem Fahrplan */
  name: string;
  mode: TransitMode;
  /** Abfahrten je Stunde, beide Richtungen (werktags 7–9 Uhr) */
  perHour: number;
  /** Takt je Richtung in Minuten (gerundet), null bei weniger als einer Fahrt je Richtung und Stunde */
  everyMin: number | null;
}

export interface TransitStopInfo {
  /** Name im Fahrplan */
  name: string | null;
  /** Abstand der Fahrplan-Station zum angeklickten Punkt (m) */
  distM: number;
  lines: TransitStopLine[];
  /** alle Abfahrten je Stunde (beide Richtungen) */
  perHour: number;
  /** Abfahrten am ganzen Stichtag */
  day: number;
  window: string;
  refDate: string;
  source: string;
}

const plain = (s: string | undefined | null): string =>
  (s ?? '')
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/ß/g, 'ss')
    .replace(/str\b\.?/g, 'strasse')
    .replace(/\bhbf\b/g, 'hauptbahnhof')
    .replace(/\bbf\b/g, 'bahnhof')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();

/** Ähnlichkeit zweier Haltestellennamen 0–1 (Anteil gemeinsamer Wörter am kürzeren Namen; Ortsvorsatz „Dresden,“ stört nicht) */
export function nameScore(a: string | undefined | null, b: string | undefined | null): number {
  const wa = new Set(plain(a).split(' ').filter((w) => w.length > 1));
  const wb = new Set(plain(b).split(' ').filter((w) => w.length > 1));
  if (!wa.size || !wb.size) return 0;
  let common = 0;
  for (const w of wa) if (wb.has(w)) common++;
  return common / Math.min(wa.size, wb.size);
}

function distM(a: LonLat, b: LonLat): number {
  const kx = 111_195 * Math.cos((((a[1] + b[1]) / 2) * Math.PI) / 180);
  return Math.hypot((a[0] - b[0]) * kx, (a[1] - b[1]) * 111_195);
}

const MODE_ORDER: Record<TransitMode, number> = { rail: 0, subway: 1, tram: 2, bus: 3, other: 4 };
/** Liniennamen natürlich sortieren (S1 < S2 < S10, 3 < 61) */
const byLine = (a: TransitStopLine, b: TransitStopLine) => MODE_ORDER[a.mode] - MODE_ORDER[b.mode] || a.name.localeCompare(b.name, 'de', { numeric: true });

/**
 * Linien und Takt an der Haltestelle am Punkt `at` (OSM-Name `name` zum Abgleich). null ohne Fahrplandatei; `info: null`, wenn in
 * MATCH_RADIUS_M keine Station mit Abfahrten am Stichtag liegt.
 */
export function transitStopInfo(gtfsFile: string, at: LonLat, name?: string): { info: TransitStopInfo | null } | null {
  const meta = gtfsInfo(gtfsFile);
  if (!meta) return null;
  const around = (gtfsStationsAround(gtfsFile, at, SAME_NAME_M + MATCH_RADIUS_M) ?? []).map((s) => ({ s, d: distM(at, [s.lon, s.lat]), n: nameScore(name, s.name) }));
  // mit Namen: gleichnamige Station im Radius oder irgendeine ganz nah am Punkt; ohne Namen: die nächste im Radius
  const near = around.filter((x) => x.d <= MATCH_RADIUS_M && (!name || x.n >= 0.5 || x.d <= UNNAMED_MATCH_M));
  if (!near.length) return { info: null };
  // gleicher Name zuerst (ab der Hälfte gemeinsamer Wörter), dann die nächste
  const best = near.reduce((p, c) => {
    const pn = p.n >= 0.5 ? 1 : 0;
    const cn = c.n >= 0.5 ? 1 : 0;
    return cn > pn || (cn === pn && c.d < p.d) ? c : p;
  });
  const group: GtfsStation[] = around.filter((x) => x.s.id === best.s.id || (best.s.name && x.s.name === best.s.name && distM([best.s.lon, best.s.lat], [x.s.lon, x.s.lat]) <= SAME_NAME_M)).map((x) => x.s);
  const deps = gtfsDepartures(gtfsFile, group.map((s) => s.id));
  const byName = new Map<string, { name: string; mode: TransitMode; n: number }>();
  for (const d of deps) {
    const lineName = d.line?.trim() || '–';
    const key = `${d.mode}|${lineName}`;
    const cur = byName.get(key) ?? { name: lineName, mode: d.mode, n: 0 };
    cur.n++;
    byName.set(key, cur);
  }
  const lines: TransitStopLine[] = [...byName.values()]
    .map((l) => {
      const perHour = l.n / GTFS_WINDOW_HOURS;
      const perDir = perHour / 2;
      return { name: l.name, mode: TRANSIT_MODES.includes(l.mode) ? l.mode : 'other', perHour: Math.round(perHour * 10) / 10, everyMin: perDir >= 1 ? Math.round(60 / perDir) : null };
    })
    .sort(byLine);
  return {
    info: {
      name: best.s.name ?? null,
      distM: Math.round(best.d),
      lines,
      perHour: Math.round((deps.length / GTFS_WINDOW_HOURS) * 10) / 10,
      day: group.reduce((s, g) => s + g.day, 0),
      window: '7–9',
      refDate: meta.refDate,
      source: GTFS_SOURCE_NAME
    }
  };
}
