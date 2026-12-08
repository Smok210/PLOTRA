// Kennzahlen der Fassade (Dok. 76 §12, Stufe 1): aus denselben Bauteilen wie das 3D (FacadeRecord aus composeFacade).
//
//  - Fassadenfläche je Himmelsrichtung: frei liegende Wandabschnitte (Rohbaumaß längs der Fläche × Geschosshöhe) plus Attika.
//  - Öffnungsfläche: die Aussparungen der Wandschicht, wie sie im 3D geschnitten sind; Fensterfläche: Rohbaumaß der verglasten
//    Öffnungen (Fenster, Fenstertüren, Balkontüren, Schaufenster, Treppenhausfenster, Hauseingang). Wohnungstüren und Loggien
//    sind Öffnungen, aber keine Fenster.
//  - Ansichtsfläche je Material: jede Öffnung wird in der Frontansicht auf einem 2-cm-Raster abgetastet; je Rasterfeld zählt das
//    äußerste Bauteil (Glas hinter dem Rahmen zählt dort als Rahmen). Bauteile außerhalb der Öffnung (Fensterbank, Faschen,
//    Läden, Markisen, Vordach) decken Wand ab. Die Summe aller Materialien ist die Fassadenfläche.
//  - Formate: Anzahl je Symbolgruppe und Format (Breite × Höhe, Rohbaumaß).

import type { PtM } from '../workspace/floorPlanDto';
import type { FacadeRecord } from './facade3d';
import { bearingOf, finishParts, inOutline, isLoud, isOutlineShape, partMat, partOutline, partsFor, resolveParts, wallFor, type PartBox, type ResolvedDesign } from './facadeDesign';
export { bearingOf };

export const COMPASS = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'] as const;
export type Compass = (typeof COMPASS)[number];

export const compassOf = (n: PtM, rotationDeg = 0): Compass => COMPASS[Math.round(bearingOf(n, rotationDeg) / 45) % 8]!;

/** verglaste Öffnungen (zählen als Fensterfläche) */
export const GLAZED_KINDS: ReadonlySet<string> = new Set(['window', 'french', 'glassDoor', 'shop', 'stair', 'entrance']);

export interface SideStats {
  compass: Compass;
  /** Fassadenfläche brutto (m²) */
  facade: number;
  /** Fensterfläche, Rohbaumaß (m²) */
  windows: number;
  /** Fensterflächenanteil (0…1) */
  share: number;
}
/** `area`: Summe der genauen Rohbauflächen (m²), nicht aus den gerundeten Maßen */
export interface FormatRow { group: string; w: number; h: number; count: number; area: number }
export interface FacadeStats {
  sides: SideStats[];
  total: { facade: number; windows: number; share: number; openings: number };
  /** Fenster an lauten Fassaden (Lärmklasse laut oder sehr laut): Anzahl und Fläche; `known` = Lärmdaten lagen vor */
  loud: { count: number; area: number; known: boolean };
  /** Ansichtsfläche je Material (m²), absteigend */
  materials: { mat: string; area: number }[];
  formats: FormatRow[];
}

/**
 * Öffnungen ohne Doppelungen: liegen zwei Öffnungen auf derselben Fläche im selben Geschoss zu mehr als der Hälfte der kleineren
 * übereinander (Grundriss mit Fenstertür und Balkontür an derselben Stelle), zählt nur die erste – das 3D schneidet dort auch nur
 * ein Loch.
 */
export function distinctOpenings(rec: FacadeRecord): FacadeRecord['openings'] {
  const out: FacadeRecord['openings'] = [];
  const span = (o: FacadeRecord['openings'][number]) => {
    const f = o.face;
    if (!f) return null;
    const s0 = (o.a.x - f.a.x) * f.u.x + (o.a.y - f.a.y) * f.u.y, s1 = s0 + (o.u.x * f.u.x + o.u.y * f.u.y) * o.L;
    return [Math.min(s0, s1), Math.max(s0, s1)] as const;
  };
  for (const o of rec.openings) {
    const so = span(o);
    const dup = so && out.some((q) => {
      if (q.face !== o.face || q.floorZ !== o.floorZ) return false;
      const sq = span(q)!;
      const w = Math.min(so[1], sq[1]) - Math.max(so[0], sq[0]), h = Math.min(o.z1, q.z1) - Math.max(o.z0, q.z0);
      return w > 0 && h > 0 && w * h > 0.5 * Math.min(o.L * (o.z1 - o.z0), q.L * (q.z1 - q.z0));
    });
    if (!dup) out.push(o);
  }
  return out;
}

const STEP = 0.02;
type Raster = { inside: Map<string, number>; outside: Map<string, number> };
const rasterCache = new Map<string, Raster>();
const symKey = new WeakMap<object, string>();

/** liegt der Punkt (Frontansicht) im Bauteil? Ellipse, Ring und Rechteck mit rundem Ausschnitt wie roundPart in facade3d.ts */
function covers(b: PartBox, x: number, z: number): boolean {
  if (x < b.x0 || x > b.x1 || z < b.z0 || z > b.z1) return false;
  const shape = b.part.shape;
  if (!shape) return true;
  if (isOutlineShape(shape)) {
    const ring = partOutline(b);
    return !!ring && inOutline(ring, x, z);
  }
  const rx = (b.x1 - b.x0) / 2, rz = (b.z1 - b.z0) / 2;
  const e = ((x - (b.x0 + rx)) / rx) ** 2 + ((z - (b.z0 + rz)) / rz) ** 2;
  if (shape === 'round') return e <= 1;
  if (shape === 'roundHole') return e > 1;
  const k = Math.max(0, 1 - (b.part.ring ?? 0.06) / Math.min(rx, rz));
  return e <= 1 && e >= k * k;
}

/**
 * Sichtbare Fläche je Material einer Öffnung B × H in der Frontansicht: innerhalb der Öffnung (ohne Bauteil: Laibung/Schatten
 * 'recess') und außerhalb (Bauteile, die vor der Wand liegen).
 */
export function openingMaterials(parts: readonly PartBox[], W: number, H: number, wall: string): Raster {
  const inside = new Map<string, number>(), outside = new Map<string, number>();
  const x0 = Math.min(0, ...parts.map((p) => p.x0)), x1 = Math.max(W, ...parts.map((p) => p.x1));
  const z0 = Math.min(0, ...parts.map((p) => p.z0)), z1 = Math.max(H, ...parts.map((p) => p.z1));
  const cell = STEP * STEP;
  // äußerstes Bauteil zuerst prüfen
  const order = [...parts].sort((p, q) => Math.max(q.y0, q.y1, q.yt0, q.yt1) - Math.max(p.y0, p.y1, p.yt0, p.yt1));
  for (let x = x0 + STEP / 2; x < x1; x += STEP) {
    for (let z = z0 + STEP / 2; z < z1; z += STEP) {
      const inOpening = x > 0 && x < W && z > 0 && z < H;
      const hit = order.find((b) => covers(b, x, z));
      if (!hit && !inOpening) continue;
      const mat = hit ? partMat(hit.part.mat, wall) : 'recess';
      const m = inOpening ? inside : outside;
      m.set(mat, (m.get(mat) ?? 0) + cell);
    }
  }
  // Rasterfehler ausgleichen: innen genau B × H
  const sum = [...inside.values()].reduce((a, v) => a + v, 0);
  if (sum > 0) for (const [k, v] of inside) inside.set(k, (v * W * H) / sum);
  return { inside, outside };
}

/** Kennzahlen einer aufgezeichneten Fassade; `rotationDeg` = Drehung des Gebäudes (für die Himmelsrichtung) */
export function facadeStats(rec: FacadeRecord, design: ResolvedDesign, rotationDeg = 0): FacadeStats {
  const side = new Map<Compass, SideStats>();
  const at = (n: PtM) => {
    const c = compassOf(n, rotationDeg);
    let s = side.get(c);
    if (!s) side.set(c, (s = { compass: c, facade: 0, windows: 0, share: 0 }));
    return s;
  };
  const mats = new Map<string, number>();
  const addMat = (k: string, v: number) => mats.set(k, (mats.get(k) ?? 0) + v);
  let facade = 0;
  // Wandfläche je Wandmaterial (Zonen und Seiten können ein eigenes haben)
  const wallM = new Map<string, number>();
  const wallAdd = (k: string, v: number) => wallM.set(k, (wallM.get(k) ?? 0) + v);
  for (const w of rec.walls) {
    const a = (w.s1 - w.s0) * (w.z1 - w.z0);
    at(w.face.n).facade += a;
    facade += a;
    wallAdd(w.mat, a);
  }
  for (const p of rec.parapets) {
    const a = (p.e1 - p.e0) * (p.z1 - p.z0);
    at(p.face.n).facade += a;
    facade += a;
    wallAdd(p.mat, a);
  }
  let windows = 0;
  const loud = { count: 0, area: 0, known: false };
  const openings = rec.cuts.reduce((s, c) => s + (c.s1 - c.s0) * (c.z1 - c.z0), 0);
  const formats = new Map<string, FormatRow>();
  for (const o of distinctOpenings(rec)) {
    // Balkon: kein Teil der Wandfläche (steht davor)
    if (o.kind === 'balcony') continue;
    const H = o.z1 - o.z0;
    const wm = wallFor(design, o.zone, o.side, o.front);
    if (o.face) wallAdd(wm, -o.L * H);
    if (o.kind === 'loggia' || !o.group) {
      if (o.face) addMat('recess', o.L * H);
      continue;
    }
    if (o.noise) loud.known = true;
    if (GLAZED_KINDS.has(o.kind) && (o.noise === 'loud' || o.noise === 'very_loud')) {
      loud.count++;
      loud.area += o.L * H;
    }
    if (GLAZED_KINDS.has(o.kind)) {
      windows += o.L * H;
      at(o.n).windows += o.L * H;
    }
    // auf ganze Zentimeter, mit kleinem Zuschlag: 1,385 m aus zwei Geschossen (Rechenrauschen) darf nicht in 1,38 und 1,39 zerfallen
    const cm = (v: number) => Math.round((v + 1e-4) * 100) / 100;
    const fw = cm(o.L), fh = cm(H);
    const fk = `${o.group}|${fw.toFixed(2)}x${fh.toFixed(2)}`;
    const f = formats.get(fk);
    if (f) { f.count++; f.area += o.L * H; }
    else formats.set(fk, { group: o.group, w: fw, h: fh, count: 1, area: o.L * H });
    const sym = finishParts(partsFor(design, o.group, o.zone, o.side, o.front, isLoud(design.noise, o.noise)), o.kind, o.L, H, design.division, o.at ?? null);
    const parts = resolveParts(sym, o.L, H, o.depth, { guard: !!o.at && !o.at.transom, sill: o.sill });
    let sk = symKey.get(sym);
    if (!sk) symKey.set(sym, (sk = JSON.stringify(sym)));
    const key = `${sk}|${wm}|${o.L.toFixed(2)}|${H.toFixed(2)}|${o.depth.toFixed(3)}|${o.guard}|${o.sill}`;
    let r = rasterCache.get(key);
    if (!r) {
      r = openingMaterials(parts, o.L, H, wm);
      rasterCache.set(key, r);
      if (rasterCache.size > 400) rasterCache.delete(rasterCache.keys().next().value!);
    }
    // ohne Fläche (keine Aussparung): auch das Innere der Öffnung deckt Wand ab
    for (const [k, v] of r.inside) addMat(k, v);
    for (const [k, v] of r.outside) {
      addMat(k, v);
      wallAdd(wm, -v);
    }
    if (!o.face) wallAdd(wm, -[...r.inside.values()].reduce((s, v) => s + v, 0));
  }
  // Gliederung deckt Wand ab
  for (const t of rec.trims) {
    let a = (t.s1 - t.s0) * (t.z1 - t.z0);
    // Lisene hinter Band, Sockel und Gesims: die Kreuzung zählt beim waagerechten Bauteil
    if (t.kind === 'pilaster') {
      for (const q of rec.trims) {
        if (q.kind === 'pilaster' || q.face !== t.face) continue;
        a -= Math.max(0, Math.min(t.s1, q.s1) - Math.max(t.s0, q.s0)) * Math.max(0, Math.min(t.z1, q.z1) - Math.max(t.z0, q.z0));
      }
      a = Math.max(0, a);
    }
    addMat(t.mat, a);
    wallAdd(t.over, -a);
  }
  // Bauteile im Wandmaterial (Brüstung, Fasche „wie die Wand“) zählen als Wand
  for (const [k, v] of wallM) addMat(k, Math.max(0, v));
  const sides = COMPASS.flatMap((c) => {
    const s = side.get(c);
    return s && s.facade > 0.01 ? [{ ...s, share: s.windows / s.facade }] : [];
  });
  return {
    sides,
    total: { facade, windows, share: facade > 0 ? windows / facade : 0, openings },
    loud,
    materials: [...mats].filter(([, v]) => v > 0.005).map(([mat, area]) => ({ mat, area })).sort((a, b) => b.area - a.area),
    formats: [...formats.values()].sort((a, b) => a.group.localeCompare(b.group) || b.count - a.count),
  };
}

/**
 * Ordnung der Fassade (Dok. 94 §7 Schritt 6, Prinzipien P1, P2, P5): an den Wohnöffnungen (Fenster, Fenstertüren, Balkontüren)
 *  - `widths`: Zahl der verschiedenen Breiten (auf ganze Zentimeter)
 *  - `minPier`: schmalster Pfeiler zwischen zwei benachbarten Öffnungen derselben Fläche im selben Geschoss (m); null ohne Nachbarn
 *  - `pierRatio`: schmalster Pfeiler im Verhältnis zur Breite der breiteren der beiden Öffnungen (P5: ≥ 0,6)
 *  - `rhythm`: Gleichmaß der Achsabstände je Fläche, 1 = alle gleich, 0 = sehr ungleich (1 − Variationskoeffizient, nach Zahl
 *    der Abstände gewichtet); null mit weniger als zwei Abständen
 */
export interface FacadeOrder { widths: number; minPier: number | null; pierRatio: number | null; rhythm: number | null; openings: number }
const ORDER_KINDS: ReadonlySet<string> = new Set(['window', 'french', 'glassDoor']);
export function facadeOrder(rec: FacadeRecord): FacadeOrder {
  const ops = distinctOpenings(rec).filter((o) => ORDER_KINDS.has(o.kind) && o.face);
  const widths = new Set(ops.map((o) => Math.round((o.L + 1e-4) * 100)));
  const along = (o: (typeof ops)[number]) => {
    const f = o.face!;
    const s = (o.a.x - f.a.x) * f.u.x + (o.a.y - f.a.y) * f.u.y;
    const dir = o.u.x * f.u.x + o.u.y * f.u.y >= 0 ? 1 : -1;
    return dir > 0 ? [s, s + o.L] as const : [s - o.L, s] as const;
  };
  // je Fläche und Geschoss nach Lage sortiert
  const rows = new Map<string, { s0: number; s1: number; L: number }[]>();
  const faceIds = new Map<object, number>();
  for (const o of ops) {
    if (!faceIds.has(o.face!)) faceIds.set(o.face!, faceIds.size);
    const k = `${faceIds.get(o.face!)}|${o.floorZ.toFixed(2)}`;
    const [s0, s1] = along(o);
    (rows.get(k) ?? rows.set(k, []).get(k)!).push({ s0, s1, L: o.L });
  }
  let minPier: number | null = null, pierRatio: number | null = null;
  let wSum = 0, rSum = 0;
  for (const r of rows.values()) {
    r.sort((a, b) => a.s0 - b.s0);
    const gaps: number[] = [];
    for (let i = 1; i < r.length; i++) {
      const p = r[i]!.s0 - r[i - 1]!.s1;
      if (p < 0.05) continue; // überlappende Öffnungen (Fenstertür und Balkontür an derselben Stelle)
      if (minPier === null || p < minPier) minPier = p;
      const q = p / Math.max(r[i]!.L, r[i - 1]!.L);
      if (pierRatio === null || q < pierRatio) pierRatio = q;
      gaps.push((r[i]!.s0 + r[i]!.s1) / 2 - (r[i - 1]!.s0 + r[i - 1]!.s1) / 2);
    }
    if (gaps.length >= 2) {
      const m = gaps.reduce((a, b) => a + b, 0) / gaps.length;
      const sd = Math.sqrt(gaps.reduce((a, b) => a + (b - m) ** 2, 0) / gaps.length);
      rSum += Math.max(0, 1 - sd / m) * gaps.length;
      wSum += gaps.length;
    }
  }
  return { widths: widths.size, minPier, pierRatio, rhythm: wSum ? rSum / wSum : null, openings: ops.length };
}

