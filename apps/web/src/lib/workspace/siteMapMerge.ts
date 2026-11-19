// Standort-Tool: gleichzeitige Bearbeitung im Browser – Drei-Wege-Zusammenführung der Änderungen (gleiche Regeln wie der
// Server in apps/api/src/lib/site/siteMap.ts mergeEdits) und ein Rückgängig-Verlauf, der Änderungen anderer Bearbeiter
// übernimmt, statt sie beim Zurücknehmen wieder zu löschen.
import type { Flat, SiteMapEdits } from './siteMapTypes';

type LonLat = [number, number];
/** Erdradius und lokaler Rahmen wie api/src/lib/site/geo.ts localFrame – sonst landeten umgerechnete Punkte anders als beim Server */
const EARTH_R = 6371008.8;
const DEG = Math.PI / 180;

/** gleicher Bezugspunkt (beide fehlend zählt als gleich) */
export function sameOrigin(a: LonLat | null | undefined, b: LonLat | null | undefined): boolean {
  if (!a || !b) return !a && !b;
  return Math.abs(a[0] - b[0]) < 1e-9 && Math.abs(a[1] - b[1]) < 1e-9;
}

function reframePts(pts: Flat, from: LonLat, to: LonLat): Flat {
  const kxa = DEG * EARTH_R * Math.cos(from[1] * DEG), kxb = DEG * EARTH_R * Math.cos(to[1] * DEG), ky = DEG * EARTH_R;
  const out: Flat = new Array(pts.length);
  for (let i = 0; i + 1 < pts.length; i += 2) {
    const lon = from[0] + pts[i]! / kxa, lat = from[1] + pts[i + 1]! / ky;
    out[i] = Math.round((lon - to[0]) * kxb * 10) / 10;
    out[i + 1] = Math.round((lat - to[1]) * ky * 10) / 10;
  }
  return out;
}

/**
 * Skizzen und verschobene Elemente aus dem Rahmen `from` in den Rahmen `to` umrechnen (gleicher Ort der Stadt) – wie der Server
 * in apps/api/src/lib/site/siteMap.ts reframeEdits. Gleicher Bezugspunkt: unverändert (dasselbe Objekt).
 */
export function reframeEdits(e: SiteMapEdits, from: LonLat, to: LonLat): SiteMapEdits {
  if (sameOrigin(from, to)) return e;
  return {
    ...e,
    moved: Object.fromEntries(Object.entries(e.moved).map(([k, v]) => [k, reframePts(v, from, to)])),
    sketches: e.sketches.map((s) => ({ ...s, pts: reframePts(s.pts, from, to) })),
  };
}

/** tiefe Gleichheit für JSON-Werte (Reihenfolge der Schlüssel egal, undefined zählt als fehlend) */
function same(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (a === null || b === null || typeof a !== 'object' || typeof b !== 'object') return false;
  if (Array.isArray(a) !== Array.isArray(b)) return false;
  if (Array.isArray(a)) {
    const bb = b as unknown[];
    return a.length === bb.length && a.every((v, i) => same(v, bb[i]));
  }
  const ra = a as Record<string, unknown>, rb = b as Record<string, unknown>;
  const ka = Object.keys(ra).filter((k) => ra[k] !== undefined);
  const kb = Object.keys(rb).filter((k) => rb[k] !== undefined);
  return ka.length === kb.length && ka.every((k) => same(ra[k], rb[k]));
}

/** Änderungen inhaltlich gleich? (Reihenfolge der Schlüssel egal) */
export function editsEqual(a: SiteMapEdits, b: SiteMapEdits): boolean {
  return same(a, b);
}

/**
 * Drei-Wege-Zusammenführung je Element: `mine` entstand aus `base`, inzwischen gilt `theirs`. Was `mine` gegenüber `base`
 * geändert hat (neu, geändert, gelöscht – Skizzen und Verschiebungen je id, Ausblendungen je id, Berichtsblätter als Ganzes),
 * gewinnt; alles andere kommt aus `theirs`. Muss dieselben Regeln haben wie mergeEdits auf dem Server.
 */
export function mergeEdits(base: SiteMapEdits, theirs: SiteMapEdits, mine: SiteMapEdits): SiteMapEdits {
  const baseHidden = new Set(base.hidden), mineHidden = new Set(mine.hidden);
  const hidden = theirs.hidden.filter((id) => !(baseHidden.has(id) && !mineHidden.has(id)));
  for (const id of mine.hidden) if (!baseHidden.has(id) && !hidden.includes(id)) hidden.push(id);

  const moved: Record<string, Flat> = {};
  for (const k of new Set([...Object.keys(theirs.moved), ...Object.keys(mine.moved), ...Object.keys(base.moved)])) {
    const v = same(mine.moved[k], base.moved[k]) ? theirs.moved[k] : mine.moved[k];
    if (v) moved[k] = v;
  }

  const byId = <T extends { id: string }>(l: T[]) => new Map(l.map((x) => [x.id, x]));
  const bS = byId(base.sketches), mS = byId(mine.sketches), tS = byId(theirs.sketches);
  const pick = (id: string) => (same(mS.get(id), bS.get(id)) ? tS.get(id) : mS.get(id));
  const sketches: SiteMapEdits['sketches'] = [];
  const seen = new Set<string>();
  for (const s of [...theirs.sketches, ...mine.sketches]) {
    if (seen.has(s.id)) continue;
    seen.add(s.id);
    const v = pick(s.id);
    if (v) sketches.push(v);
  }

  const report = same(mine.report, base.report) ? theirs.report : mine.report;
  return { hidden, moved, sketches, ...(report ? { report } : {}) };
}

/**
 * Rückgängig-Verlauf für die Änderungen am Plan (Skizzen, Ausblenden, Verschieben). Speichert ganze Stände – die Änderungen
 * sind klein. Kommt ein Stand eines anderen Bearbeiters an (Ereignis, zusammengeführte Antwort, neu geladen), zieht
 * `rebase(from, to)` dessen Änderungen in jeden gemerkten Stand nach: Zurücknehmen nimmt dann nur die eigene Änderung zurück
 * und löscht nicht nebenbei die Skizze des anderen (der PUT beruht auf der neuesten Fassung und würde sonst überschreiben).
 */
export class SyncedEditHistory {
  private past: SiteMapEdits[] = [];
  private future: SiteMapEdits[] = [];
  constructor(private limit = 50) {}
  /** Stand VOR einer Änderung merken */
  push(before: SiteMapEdits, after: SiteMapEdits) {
    if (editsEqual(before, after)) return;
    this.past.push(before);
    if (this.past.length > this.limit) this.past.shift();
    this.future = [];
  }
  undo(current: SiteMapEdits): SiteMapEdits | null {
    const prev = this.past.pop();
    if (!prev) return null;
    this.future.push(current);
    return prev;
  }
  redo(current: SiteMapEdits): SiteMapEdits | null {
    const next = this.future.pop();
    if (!next) return null;
    this.past.push(current);
    return next;
  }
  /** jeden gemerkten Stand umformen (z. B. in den Rahmen eines neuen Bezugspunkts umrechnen) */
  map(fn: (e: SiteMapEdits) => SiteMapEdits) {
    this.past = this.past.map(fn);
    this.future = this.future.map(fn);
  }
  /**
   * Fremde Änderung übernehmen: der gezeigte Stand springt von `from` auf `to`. Jeder gemerkte Stand bekommt dieselbe Änderung
   * (was `to` gegenüber `from` anders hat, gewinnt). Schritte, die dadurch nichts mehr bewirken, fallen weg.
   */
  rebase(from: SiteMapEdits, to: SiteMapEdits) {
    if (editsEqual(from, to)) return;
    const apply = (s: SiteMapEdits) => mergeEdits(from, s, to);
    // Vergangenheit: vom ältesten zum jüngsten, jeder Stand muss sich vom nächsten (zuletzt: dem gezeigten) unterscheiden
    const past = this.past.map(apply);
    const keptPast: SiteMapEdits[] = [];
    for (let i = 0; i < past.length; i++) {
      const next = i + 1 < past.length ? past[i + 1]! : to;
      if (!editsEqual(past[i]!, next)) keptPast.push(past[i]!);
    }
    // Zukunft liegt als Stapel vor (zuletzt gemerkter Stand = nächster Wiederholen-Schritt)
    const future = this.future.map(apply);
    const keptFuture: SiteMapEdits[] = [];
    for (let i = future.length - 1; i >= 0; i--) {
      const prev = keptFuture.length ? keptFuture[keptFuture.length - 1]! : to;
      if (!editsEqual(future[i]!, prev)) keptFuture.push(future[i]!);
    }
    this.past = keptPast;
    this.future = keptFuture.reverse();
  }
  get canUndo() {
    return this.past.length > 0;
  }
  get canRedo() {
    return this.future.length > 0;
  }
  clear() {
    this.past = [];
    this.future = [];
  }
}
