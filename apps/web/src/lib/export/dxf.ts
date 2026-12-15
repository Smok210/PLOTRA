// DXF-Export des Lageplans zur Weiterbearbeitung in CAD (Lauf 2, 2026-11-10). ASCII-DXF im Format R12 (AC1009): das liest jedes
// CAD-Programm (AutoCAD, Vectorworks, ArchiCAD, Rhino, QGIS). Einheit Meter, x = Ost, y = Nord, Ursprung = Projektbezugspunkt.
// Geschlossene Polylinien je Layer, Texte als TEXT. Die Grundrisse schreibt dxfPlan.ts (R2000, mm, eine Datei je Geschoss).
import type { Point2 } from '../types';
import type { SitePlanModel, PlanLayer } from '../workspace/sitePlan';
import { labelPoint, roman } from '../workspace/sitePlan';
import { writeDxf2000, type DxfEnt, type DxfLayerDef, type Pt } from './dxfWriter';

export type DxfEntity =
  | { kind: 'polyline'; layer: string; pts: Point2[]; closed?: boolean }
  | { kind: 'circle'; layer: string; x: number; y: number; r: number }
  | { kind: 'text'; layer: string; x: number; y: number; height: number; text: string; center?: boolean };

export interface DxfLayer {
  name: string;
  /** AutoCAD colour index (1 red, 2 yellow, 3 green, 4 cyan, 5 blue, 6 magenta, 7 black/white, 8 grey) */
  color: number;
}

const num = (v: number) => (Math.round(v * 1000) / 1000).toString();
/** DXF R12 is ASCII: everything else as \U+XXXX */
export const dxfText = (s: string) =>
  s.replace(/[^\x20-\x7e]/g, (c) => `\\U+${c.charCodeAt(0).toString(16).toUpperCase().padStart(4, '0')}`);
/** layer names: letters, digits, _ and - only */
export const dxfLayerName = (s: string) =>
  s
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/ß/g, 'ss')
    .replace(/[^A-Za-z0-9_-]+/g, '_')
    .toUpperCase()
    .slice(0, 31) || 'LAYER';

export function writeDXF(entities: DxfEntity[], layers: DxfLayer[]): string {
  const o: (string | number)[] = [];
  const g = (code: number, value: string | number) => o.push(code, value);
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  const grow = (x: number, y: number) => {
    minX = Math.min(minX, x); minY = Math.min(minY, y); maxX = Math.max(maxX, x); maxY = Math.max(maxY, y);
  };
  for (const e of entities) {
    if (e.kind === 'polyline') e.pts.forEach((p) => grow(p.x, p.y));
    else if (e.kind === 'circle') { grow(e.x - e.r, e.y - e.r); grow(e.x + e.r, e.y + e.r); }
    else grow(e.x, e.y);
  }
  if (!Number.isFinite(minX)) minX = minY = maxX = maxY = 0;

  g(0, 'SECTION'); g(2, 'HEADER');
  g(9, '$ACADVER'); g(1, 'AC1009');
  g(9, '$INSBASE'); g(10, 0); g(20, 0); g(30, 0);
  g(9, '$EXTMIN'); g(10, num(minX)); g(20, num(minY)); g(30, 0);
  g(9, '$EXTMAX'); g(10, num(maxX)); g(20, num(maxY)); g(30, 0);
  g(0, 'ENDSEC');

  g(0, 'SECTION'); g(2, 'TABLES');
  g(0, 'TABLE'); g(2, 'LTYPE'); g(70, 1);
  g(0, 'LTYPE'); g(2, 'CONTINUOUS'); g(70, 64); g(3, 'Solid line'); g(72, 65); g(73, 0); g(40, 0);
  g(0, 'ENDTAB');
  const used = [...new Set(entities.map((e) => e.layer))];
  const table = [...layers.filter((l) => used.includes(l.name)), ...used.filter((n) => !layers.some((l) => l.name === n)).map((name) => ({ name, color: 7 }))];
  g(0, 'TABLE'); g(2, 'LAYER'); g(70, table.length + 1);
  g(0, 'LAYER'); g(2, '0'); g(70, 0); g(62, 7); g(6, 'CONTINUOUS');
  for (const l of table) { g(0, 'LAYER'); g(2, l.name); g(70, 0); g(62, l.color); g(6, 'CONTINUOUS'); }
  g(0, 'ENDTAB');
  g(0, 'TABLE'); g(2, 'STYLE'); g(70, 1);
  g(0, 'STYLE'); g(2, 'STANDARD'); g(70, 0); g(40, 0); g(41, 1); g(50, 0); g(71, 0); g(42, 2.5); g(3, 'txt'); g(4, '');
  g(0, 'ENDTAB');
  g(0, 'ENDSEC');

  g(0, 'SECTION'); g(2, 'ENTITIES');
  for (const e of entities) {
    if (e.kind === 'polyline') {
      if (e.pts.length < 2) continue;
      g(0, 'POLYLINE'); g(8, e.layer); g(66, 1); g(10, 0); g(20, 0); g(30, 0); g(70, e.closed === false ? 0 : 1);
      for (const p of e.pts) { g(0, 'VERTEX'); g(8, e.layer); g(10, num(p.x)); g(20, num(p.y)); g(30, 0); }
      g(0, 'SEQEND'); g(8, e.layer);
    } else if (e.kind === 'circle') {
      g(0, 'CIRCLE'); g(8, e.layer); g(10, num(e.x)); g(20, num(e.y)); g(30, 0); g(40, num(e.r));
    } else {
      g(0, 'TEXT'); g(8, e.layer); g(10, num(e.x)); g(20, num(e.y)); g(30, 0); g(40, num(e.height)); g(1, dxfText(e.text));
      if (e.center) { g(72, 1); g(73, 2); g(11, num(e.x)); g(21, num(e.y)); g(31, 0); }
    }
  }
  g(0, 'ENDSEC');
  g(0, 'EOF');
  let s = '';
  for (let i = 0; i < o.length; i += 2) s += `${String(o[i]).padStart(3, ' ')}\r\n${o[i + 1]}\r\n`;
  return s;
}

export const SITE_LAYERS: Record<PlanLayer | 'tree' | 'text' | 'street' | 'streetText' | 'parcel', DxfLayer & { weight?: number }> = {
  site: { name: 'HK_GRUNDSTUECK', color: 1 },
  zone: { name: 'HK_BAUFELD', color: 3 },
  building: { name: 'HK_GEBAEUDE', color: 7 },
  parking: { name: 'HK_STELLPLAETZE', color: 5 },
  road: { name: 'HK_VERKEHR', color: 8 },
  park: { name: 'HK_GRUEN', color: 94 },
  context: { name: 'HK_UMGEBUNG', color: 9 },
  tree: { name: 'HK_BAEUME', color: 82 },
  text: { name: 'HK_TEXT', color: 7 },
  street: { name: 'HK_STRASSENACHSE', color: 8, weight: 13 },
  streetText: { name: 'HK_STRASSENNAME', color: 8 },
  parcel: { name: 'HK_FLURSTUECKE', color: 9, weight: 13 }
};

/**
 * Umgebung aus Lageplan und Kartendaten (Weltkoordinaten in m): Szenario-Objekte, Nachbarn, Bäume, Straßenachsen mit Namen und
 * Flurstücke. Für den Lageplan und das EG der Grundrisse (Nutzer 15.12.2026: „EG mit Umgebung, Straßenlinien“).
 */
export interface SiteEnv {
  model: SitePlanModel;
  /** Straßenachsen der Karte (befahrbare Klassen) */
  roads?: readonly { line: Point2[]; name?: string }[];
  /** Flurstücke (Kataster, wo verfügbar): je Flurstück [Außenring, …Löcher] */
  parcels?: readonly { polygons: Point2[][][] }[];
  /** Nachbargebäude mitschreiben */
  context?: boolean;
}

/** Ausschnitt der Kartendaten: das Szenario mit Rand */
const MARGIN = 60;

/** Strecke a–b auf das Rechteck beschnitten (Liang–Barsky), sonst null */
function clipSeg(a: Point2, b: Point2, w: { minX: number; minY: number; maxX: number; maxY: number }): [Point2, Point2] | null {
  let t0 = 0, t1 = 1;
  const dx = b.x - a.x, dy = b.y - a.y;
  for (const [pp, q] of [[-dx, a.x - w.minX], [dx, w.maxX - a.x], [-dy, a.y - w.minY], [dy, w.maxY - a.y]] as [number, number][]) {
    if (pp === 0) { if (q < 0) return null; continue; }
    const r = q / pp;
    if (pp < 0) { if (r > t1) return null; if (r > t0) t0 = r; }
    else { if (r < t0) return null; if (r < t1) t1 = r; }
  }
  return [{ x: a.x + t0 * dx, y: a.y + t0 * dy }, { x: a.x + t1 * dx, y: a.y + t1 * dy }];
}

/**
 * Elemente der Umgebung für den R2000-Schreiber; W bildet Weltkoordinaten (m) auf die Ausgabe (mm) ab. skip: Objekte, die die Datei
 * selbst zeichnet (das Gebäude im Grundriss)
 */
export function siteEntities(env: SiteEnv, W: (p: Point2) => Pt, o: { skip?: ReadonlySet<string> } = {}): { ents: DxfEnt[]; layers: DxfLayerDef[] } {
  const L = SITE_LAYERS;
  const m = env.model;
  const ents: DxfEnt[] = [];
  const b = m.bounds;
  const win = { minX: b.minX - MARGIN, minY: b.minY - MARGIN, maxX: b.maxX + MARGIN, maxY: b.maxY + MARGIN };
  const inWin = (pts: readonly Point2[]) => pts.some((p) => p.x >= win.minX && p.x <= win.maxX && p.y >= win.minY && p.y <= win.maxY);
  // Flurstücke zuerst (unten), dann Straßenachsen, dann die Objekte
  for (const pc of env.parcels ?? [])
    for (const poly of pc.polygons)
      for (const ring of poly) if (ring.length >= 3 && inWin(ring)) ents.push({ t: 'poly', layer: L.parcel.name, pts: ring.map(W), closed: true });
  const named = new Map<string, { a: Point2; b: Point2; len: number }>();
  for (const r of env.roads ?? []) {
    let run: Point2[] = [];
    const flush = () => { if (run.length >= 2) ents.push({ t: 'poly', layer: L.street.name, pts: run.map(W), closed: false }); run = []; };
    for (let i = 0; i + 1 < r.line.length; i++) {
      const c = clipSeg(r.line[i]!, r.line[i + 1]!, win);
      if (!c) { flush(); continue; }
      const last = run[run.length - 1];
      if (!last || Math.hypot(last.x - c[0].x, last.y - c[0].y) > 1e-6) { flush(); run.push(c[0]); }
      run.push(c[1]);
      const len = Math.hypot(c[1].x - c[0].x, c[1].y - c[0].y);
      if (r.name && len > (named.get(r.name)?.len ?? 12)) named.set(r.name, { a: c[0], b: c[1], len });
    }
    flush();
  }
  // Straßenname einmal je Straße, am längsten Stück, lesbar gedreht
  for (const [name, s] of named) {
    const a = W(s.a), e = W(s.b);
    let deg = (Math.atan2(e.y - a.y, e.x - a.x) * 180) / Math.PI;
    if (deg > 90) deg -= 180;
    if (deg <= -90) deg += 180;
    ents.push({ t: 'text', layer: L.streetText.name, at: { x: (a.x + e.x) / 2, y: (a.y + e.y) / 2 }, h: 2500, text: name, rot: deg, center: true });
  }
  for (const sh of m.shapes) {
    if (sh.layer === 'context' && !env.context) continue;
    if (o.skip?.has(sh.id)) continue;
    ents.push({ t: 'poly', layer: L[sh.layer].name, pts: sh.pts.map(W), closed: true });
    if (sh.layer === 'building' && sh.floors) ents.push({ t: 'text', layer: L.text.name, at: W(labelPoint(sh.pts)), h: 2000, text: roman(sh.floors), center: true });
  }
  for (const p of m.trees) ents.push({ t: 'circle', layer: L.tree.name, c: W(p), r: 2500 });
  const used = new Set(ents.map((e) => e.layer));
  return { ents, layers: Object.values(L).filter((l) => used.has(l.name)).map((l) => ({ name: l.name, color: l.color, weight: l.weight })) };
}

/**
 * Lageplan: eine geschlossene Linie je Objekt, Geschosse als Text, Bäume als Kreise, Straßenachsen und Flurstücke aus den
 * Kartendaten. R2000 in Millimetern wie die Grundrisse, damit lagerichtige Grundrisse ohne Umrechnung darauf passen (Nutzer 15.12.2026)
 */
export function sitePlanDXF(m: SitePlanModel, opts: { context?: boolean; roads?: SiteEnv['roads']; parcels?: SiteEnv['parcels'] } = {}): string {
  const { ents, layers } = siteEntities({ model: m, roads: opts.roads, parcels: opts.parcels, context: opts.context }, (p) => ({ x: p.x * 1000, y: p.y * 1000 }));
  return writeDxf2000({ layers, ents });
}
