// Tiefgarage zonenweise (Nutzerskizze 08.12.2026): erst die festen Teile (Umriss, Kerne, Rampe), dann Fahrgassen und Stellplätze,
// alles Übrige ist EINE Nebenraumzone je zusammenhängender Fläche – erst danach wird sie in Nutzungen geteilt. So bleiben keine
// Löcher und Reststreifen.
//
// Gerechnet wird in einem Raster im Rahmen der Reihen (u längs, v quer), dessen Linien genau auf den Kanten der achsparallelen Teile
// liegen (Stellplätze, Gassen) und dazwischen höchstens CELL_MAX breit sind. Jede Zelle hat eine Klasse (Mittelpunkt): außen, Kern,
// Rampe, Stellplatz, Fahrfläche oder Zone. Die Umrisse der Zonen entstehen aus den Zellen (rechtwinklig zur Fahrfläche) und werden mit
// Umriss, Kernen und Rampe genau geschnitten – an schrägen Wänden folgen sie der Wand.
import polygonClipping, { type MultiPolygon, type Polygon } from 'polygon-clipping';
import { ensureCCW, pointInPolygon, polygonArea, rotate, type V } from './geometry.js';

type P = [number, number];

/** größte Zellbreite (m) zwischen zwei Kantenlinien */
const CELL_MAX = 0.5;
/** schmaler als das (m) ist eine Zonenfläche kein Raum: sie wird Fahrfläche, wenn sie daran grenzt */
export const ZONE_MIN_W = 1.5;
/** Zone so weit (m) vor einem Kern bleibt Zone, auch wenn sie eine Gasse einengt (Platz für die Schleuse) */
const AIRLOCK_KEEP_M = 3;
/** Zonenstücke ohne Wand, Kern oder Rampe daneben bis zu dieser Fläche (m²) werden Fahrfläche */
const ISLAND_MAX_M2 = 30;
/** freier Boden neben einer Gasse vor einem Platz (m), wo sie an die Zone stößt */
const LANE_CLEAR_M = 1.3;
/** Fahrzeugtest: Spiel der halben Gassenbreite gegen das Raster (halbe Zelle und etwas) */
const VEH_TOL_M = 0.3;
/** halbe Breite des schmalen Fahrzeugs (m, Prüfstand 2 × 1,3 m abzüglich Rasterspiel) */
const VEH_R2 = 1.25;
/** Zonenflächen unter dieser Größe (m²) ohne Nachbarzone werden Fahrfläche (Nutzer 08.12.2026: keine Kleinstflächen unter etwa 2 m²) */
export const ZONE_MIN_M2 = 2;

/** Zellklassen */
export const Cls = { Out: 0, Core: 1, Ramp: 2, Spot: 3, Need: 4, Drive: 5, Zone: 6, Airlock: 7 } as const;

export interface ZoneGrid {
  /** Rahmen (Grad): lokal = rotate(welt, -frame) */
  frame: number;
  us: number[];
  vs: number[];
  nu: number;
  nv: number;
  cls: Uint8Array;
  /** Index des Stellplatzes je Zelle (Cls.Spot), sonst -1 */
  spot: Int32Array;
}

export interface ZoneInput {
  outline: V[];
  cores: V[][];
  ramp: V[] | null;
  spots: V[][];
  drives: V[][];
  /** Rahmen der Reihen (Grad) */
  frame: number;
  /** volle Gasse vor einem Stellplatz (m) */
  fullAisle: (s: V[]) => number;
  /** Gassenbreite (m) – An- und Abfahrt der Rampe */
  aisle: number;
  /**
   * Plätze hinter einer zu langen Sackgasse, wenn diese Rechtecke (Welt) Hindernisse sind (garageDeadEnds) – die Zone darf keinen
   * Rundweg schließen, den das Layout über freien Boden hatte
   */
  farOf?: (obstacles: V[][]) => number;
  /** Stellplätze dürfen dem Fahrweg weichen (`blockers`) */
  spotsMayYield?: boolean;
}

export interface ZonePlan {
  grid: ZoneGrid;
  /** Fahrfläche (Weltkoordinaten): Gassen vor den Plätzen, verbindende Fahrgassen, Abfahrt der Rampe */
  floor: V[][];
  /** Nebenraumzone je zusammenhängender Fläche (Weltkoordinaten, gegen den Uhrzeigersinn, ohne Löcher: Löcher sind Kerne) */
  zones: V[][];
  /** Abfahrt vor der Mündung der Rampe (Weltkoordinaten), frei von Räumen */
  mouth: V[] | null;
  /** vom Fahrzeug (volle Gassenbreite) überstrichene Fläche von der Rampe bis vor die Plätze (Weltkoordinaten) */
  reach: V[][];
  /** halbe Breite des Fahrzeugtests (m) */
  vehicleR: number;
  /** Stellplätze (Index in `spots`), die dem Fahrweg im Weg stehen: ohne sie neu planen */
  blockers: number[];
  /**
   * Fahrzeugtest auf dem aktuellen Raster (`grid.cls`, auch nach späteren Änderungen): erreicht das Fahrzeug weiter jeden Platz, den es
   * nach der Zonenplanung erreichte (je Platz die Gasse vor seiner Einfahrt)? `skip`: entfallene Plätze
   */
  reachOk: (skip?: Set<number>) => boolean;
  /** Plätze (Index in `spots`), die das Fahrzeug von der Rampe aus nicht erreicht */
  unreached: () => number[];
}

const toP = (v: V): P => [v.x, v.y];
const toV = (p: P): V => ({ x: p[0], y: p[1] });
const closeR = (r: V[]): P[] => [...r.map(toP), toP(r[0]!)];
const openR = (r: P[]): V[] => r.slice(0, -1).map(toV);

export function mpArea(m: MultiPolygon): number {
  return m.reduce((s, pg) => s + pg.reduce((a, r, i) => a + (i ? -1 : 1) * polygonArea(openR(r as P[])), 0), 0);
}

export function clipOp(kind: 'union' | 'difference' | 'intersection', a: MultiPolygon, b: MultiPolygon): MultiPolygon {
  if (!a.length) return kind === 'union' ? b : [];
  if (!b.length) return kind === 'intersection' ? [] : a;
  const run = (x: MultiPolygon, y: MultiPolygon): MultiPolygon => polygonClipping[kind](x as never, y as never) as MultiPolygon;
  try {
    return run(a, b);
  } catch {
    // fast deckungsgleiche Kanten: auf mm gerundet noch einmal
    const r = (m: MultiPolygon) => m.map((pg) => pg.map((ring) => ring.map(([x, y]) => [Math.round(x * 1000) / 1000, Math.round(y * 1000) / 1000]))) as MultiPolygon;
    try {
      return run(r(a), r(b));
    } catch {
      return kind === 'intersection' ? [] : a;
    }
  }
}
export const mpOf = (rings: V[][]): MultiPolygon => {
  const ok = rings.filter((r) => r.length >= 3 && polygonArea(r) > 1e-6).map((r) => [closeR(ensureCCW(r))] as Polygon);
  if (!ok.length) return [];
  try {
    return polygonClipping.union(ok[0]!, ...ok.slice(1)) as MultiPolygon;
  } catch {
    return ok as MultiPolygon;
  }
};
/** Außenringe einer Mehrfachfläche (Weltkoordinaten); Löcher fallen weg */
export const outerRings = (m: MultiPolygon): V[][] => m.map((pg) => ensureCCW(openR(pg[0] as P[])));

/** Rechteck im lokalen Rahmen → Welt */
const rectW = (frame: number, u0: number, u1: number, v0: number, v1: number): V[] => [
  { x: u0, y: v0 },
  { x: u1, y: v0 },
  { x: u1, y: v1 },
  { x: u0, y: v1 },
].map((p) => rotate(p, frame));

/** Rand einer Zellmenge als Ringe (lokal, rechtwinklig; Außenringe gegen, Löcher im Uhrzeigersinn) */
export function traceCells(g: { us: number[]; vs: number[]; nu: number; nv: number }, inSet: (i: number, j: number) => boolean): P[][] {
  const { us, vs, nu, nv } = g;
  const at = (i: number, j: number) => i >= 0 && j >= 0 && i < nu && j < nv && inSet(i, j);
  // gerichtete Randkanten (Zelle links der Kante): Knoten als Gitterpunkt (i, j)
  const next = new Map<number, number[]>();
  const key = (i: number, j: number) => i * (nv + 2) + j;
  const addE = (a: number, b: number) => {
    const l = next.get(a);
    if (l) l.push(b);
    else next.set(a, [b]);
  };
  for (let i = 0; i < nu; i++)
    for (let j = 0; j < nv; j++) {
      if (!at(i, j)) continue;
      if (!at(i, j - 1)) addE(key(i, j), key(i + 1, j)); // unten, nach rechts
      if (!at(i + 1, j)) addE(key(i + 1, j), key(i + 1, j + 1)); // rechts, nach oben
      if (!at(i, j + 1)) addE(key(i + 1, j + 1), key(i, j + 1)); // oben, nach links
      if (!at(i - 1, j)) addE(key(i, j + 1), key(i, j)); // links, nach unten
    }
  const rings: P[][] = [];
  const pt = (k: number): P => [us[Math.floor(k / (nv + 2))]!, vs[k % (nv + 2)]!];
  for (const [start] of next) {
    let l = next.get(start);
    while (l && l.length) {
      const ring: number[] = [start];
      let cur = l.pop()!;
      let prev = start;
      while (cur !== start) {
        ring.push(cur);
        const outs = next.get(cur)!;
        // an Berührpunkten (zwei Ausgänge) rechts abbiegen: Ringe bleiben einfach
        let pick = outs.length - 1;
        if (outs.length > 1) {
          const [pi, pj] = [Math.floor(prev / (nv + 2)), prev % (nv + 2)], [ci, cj] = [Math.floor(cur / (nv + 2)), cur % (nv + 2)];
          const din = [ci - pi, cj - pj];
          let best = -Infinity;
          outs.forEach((o, k) => {
            const d = [Math.floor(o / (nv + 2)) - ci, (o % (nv + 2)) - cj];
            const turn = din[0]! * d[1]! - din[1]! * d[0]!; // > 0 links
            const sc = -turn;
            if (sc > best) { best = sc; pick = k; }
          });
        }
        const nx = outs.splice(pick, 1)[0]!;
        prev = cur;
        cur = nx;
      }
      // Punkte auf einer Geraden entfernen
      const pts = ring.map(pt);
      const out: P[] = [];
      for (let k = 0; k < pts.length; k++) {
        const a = pts[(k + pts.length - 1) % pts.length]!, b = pts[k]!, c = pts[(k + 1) % pts.length]!;
        if (Math.abs((b[0] - a[0]) * (c[1] - b[1]) - (b[1] - a[1]) * (c[0] - b[0])) > 1e-9) out.push(b);
      }
      if (out.length >= 4) rings.push(out);
      l = next.get(start);
    }
  }
  return rings;
}

/** Ringe (lokal, Außen- und Lochringe gemischt) zu einer Mehrfachfläche */
function ringsToMP(rings: P[][]): MultiPolygon {
  const sa = (r: P[]) => r.reduce((s, p, i) => { const q = r[(i + 1) % r.length]!; return s + p[0] * q[1] - q[0] * p[1]; }, 0) / 2;
  const outer = rings.filter((r) => sa(r) > 0);
  const holes = rings.filter((r) => sa(r) < 0);
  const inR = (p: P, r: P[]) => pointInPolygon(toV(p), r.map(toV));
  const out: MultiPolygon = outer.map((r) => [[...r, r[0]!]] as Polygon);
  for (const h of holes) {
    // ein Punkt knapp innerhalb des Lochs (Mitte der ersten Kante, nach rechts versetzt)
    const a = h[0]!, b = h[1]!;
    const L = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
    const m: P = [(a[0] + b[0]) / 2 + ((b[1] - a[1]) / L) * 1e-4, (a[1] + b[1]) / 2 - ((b[0] - a[0]) / L) * 1e-4];
    const k = outer.findIndex((r) => inR(m, r));
    if (k >= 0) out[k]!.push([...h, h[0]!]);
  }
  return out;
}

const uniq = (xs: number[], tol = 0.03): number[] => {
  const s = [...xs].sort((a, b) => a - b);
  const out: number[] = [];
  for (const x of s) if (!out.length || x - out[out.length - 1]! > tol) out.push(x);
  return out;
};
const refine = (xs: number[]): number[] => {
  const out: number[] = [];
  for (let k = 0; k < xs.length; k++) {
    out.push(xs[k]!);
    if (k + 1 < xs.length) {
      const d = xs[k + 1]! - xs[k]!;
      const n = Math.ceil(d / CELL_MAX - 1e-9);
      for (let m = 1; m < n; m++) out.push(xs[k]! + (d * m) / n);
    }
  }
  return out;
};

/**
 * Abfahrt vor der Mündung der Rampe (wie die Prüfung ug.rampMouth): Gassenbreite × 6,5 m vor ramp[2]–ramp[3], mittig oder bündig mit
 * einer Rampenkante – die Lage mit der kleinsten Fläche außerhalb der Garage.
 */
export function rampMouth(ramp: V[], aisle: number, outline: V[], len = 6.5): V[] {
  const r = ramp;
  const e0 = { x: (r[0]!.x + r[1]!.x) / 2, y: (r[0]!.y + r[1]!.y) / 2 }, e1 = { x: (r[2]!.x + r[3]!.x) / 2, y: (r[2]!.y + r[3]!.y) / 2 };
  const L = Math.hypot(e1.x - e0.x, e1.y - e0.y) || 1;
  const u = { x: (e1.x - e0.x) / L, y: (e1.y - e0.y) / L }, n = { x: -u.y, y: u.x };
  const rw = Math.hypot(r[3]!.x - r[2]!.x, r[3]!.y - r[2]!.y);
  const w = Math.max(rw, aisle);
  const at = (k: number, t: number): V => ({ x: e1.x + u.x * k + n.x * t, y: e1.y + u.y * k + n.y * t });
  const O = mpOf([outline]);
  let best: { q: V[]; out: number } | null = null;
  for (const sh of [0, -(w - rw) / 2, (w - rw) / 2]) {
    const q = [at(0, sh - w / 2), at(0, sh + w / 2), at(len, sh + w / 2), at(len, sh - w / 2)];
    const out = mpArea(clipOp('difference', mpOf([q]), O));
    if (!best || out < best.out - 1e-3) best = { q, out };
  }
  return best!.q;
}

/** Zonenplan: Fahrfläche aus Gassen und Verbindungen, alles Übrige außer Kernen, Rampe und Plätzen ist Zone */
export function planZones(inp: ZoneInput): ZonePlan {
  const { frame } = inp;
  const loc = (q: V[]) => q.map((p) => rotate(p, -frame));
  const O = loc(ensureCCW(inp.outline));
  const K = inp.cores.map(loc);
  const R = inp.ramp ? loc(inp.ramp) : null;
  const S = inp.spots.map(loc);
  // Gasse vor jedem Platz in voller Tiefe (die Einfahrt ist die Kante 0–1)
  const lanesW = inp.spots.map((s) => {
    const a = inp.fullAisle(s);
    const f = { x: s[0]!.x - s[3]!.x, y: s[0]!.y - s[3]!.y };
    const L = Math.hypot(f.x, f.y) || 1;
    const n = { x: (f.x / L) * a, y: (f.y / L) * a };
    return [s[0]!, s[1]!, { x: s[1]!.x + n.x, y: s[1]!.y + n.y }, { x: s[0]!.x + n.x, y: s[0]!.y + n.y }];
  });
  const lanes = lanesW.map(loc);
  const mouthW = inp.ramp && inp.ramp.length === 4 ? rampMouth(inp.ramp, inp.aisle, inp.outline) : null;
  const mouth = mouthW ? loc(mouthW) : null;
  const D = inp.drives.map(loc);
  const bb = (q: V[]) => ({ u0: Math.min(...q.map((p) => p.x)), u1: Math.max(...q.map((p) => p.x)), v0: Math.min(...q.map((p) => p.y)), v1: Math.max(...q.map((p) => p.y)) });
  const ob = bb(O);
  const cu: number[] = [ob.u0, ob.u1], cv: number[] = [ob.v0, ob.v1];
  for (const q of [O, ...K, ...(R ? [R] : []), ...S, ...lanes, ...D, ...(mouth ? [mouth] : [])]) {
    // achsparallele Kanten als Rasterlinien; schräge Teile über ihr Begrenzungsrechteck
    q.forEach((a, i) => {
      const b = q[(i + 1) % q.length]!;
      if (Math.abs(a.x - b.x) < 0.01) cu.push((a.x + b.x) / 2);
      if (Math.abs(a.y - b.y) < 0.01) cv.push((a.y + b.y) / 2);
    });
    const r = bb(q);
    cu.push(r.u0, r.u1);
    cv.push(r.v0, r.v1);
  }
  const clampU = (x: number) => Math.min(ob.u1, Math.max(ob.u0, x)), clampV = (x: number) => Math.min(ob.v1, Math.max(ob.v0, x));
  const us = refine(uniq(cu.map(clampU))), vs = refine(uniq(cv.map(clampV)));
  const nu = us.length - 1, nv = vs.length - 1;
  const cls = new Uint8Array(nu * nv);
  const spot = new Int32Array(nu * nv).fill(-1);
  const driveOf: number[][] = Array.from({ length: nu * nv }, () => []);
  /** Gasse (Index des Platzes) einer Gassenzelle, -1 sonst */
  const laneOf = new Int32Array(nu * nv).fill(-1);
  const idx = (i: number, j: number) => i * nv + j;
  const lbs = (qs: V[][]) => qs.map((q) => ({ q, ...bb(q) }));
  const kB = lbs(K), sB = lbs(S), lB = lbs(lanes), dB = lbs(D), rB = R ? lbs([R]) : [], mB = mouth ? lbs([mouth]) : [];
  const hit = (p: V, list: { q: V[]; u0: number; u1: number; v0: number; v1: number }[]) => list.findIndex((b) => p.x >= b.u0 && p.x <= b.u1 && p.y >= b.v0 && p.y <= b.v1 && pointInPolygon(p, b.q));
  for (let i = 0; i < nu; i++)
    for (let j = 0; j < nv; j++) {
      const p = { x: (us[i]! + us[i + 1]!) / 2, y: (vs[j]! + vs[j + 1]!) / 2 };
      const k = idx(i, j);
      if (!pointInPolygon(p, O)) { cls[k] = Cls.Out; continue; }
      if (hit(p, kB) >= 0) { cls[k] = Cls.Core; continue; }
      if (hit(p, rB) >= 0) { cls[k] = Cls.Ramp; continue; }
      const s = hit(p, sB);
      if (s >= 0) { cls[k] = Cls.Spot; spot[k] = s; continue; }
      const ln = hit(p, lB);
      if (ln >= 0 || hit(p, mB) >= 0) { cls[k] = Cls.Need; laneOf[k] = ln; continue; }
      const ds: number[] = [];
      dB.forEach((b, n) => { if (p.x >= b.u0 && p.x <= b.u1 && p.y >= b.v0 && p.y <= b.v1 && pointInPolygon(p, b.q)) ds.push(n); });
      if (ds.length) { cls[k] = Cls.Drive; driveOf[k] = ds; continue; }
      cls[k] = Cls.Zone;
    }
  const grid: ZoneGrid = { frame, us, vs, nu, nv, cls, spot };
  const N4 = (k: number): number[] => {
    const i = Math.floor(k / nv), j = k % nv;
    const out: number[] = [];
    if (i > 0) out.push(k - nv);
    if (i + 1 < nu) out.push(k + nv);
    if (j > 0) out.push(k - 1);
    if (j + 1 < nv) out.push(k + 1);
    return out;
  };
  const isFloor = (c: number) => c === Cls.Need || c === Cls.Drive;
  /** alle Gassenzellen vom Mündungsbereich (bzw. der ersten Gasse) aus über Fahrfläche erreichbar? */
  const needCells: number[] = [];
  for (let k = 0; k < cls.length; k++) if (cls[k] === Cls.Need) needCells.push(k);
  const seed = (() => {
    if (mouth) {
      const mb = bb(mouth);
      for (let k = 0; k < cls.length; k++) {
        if (cls[k] !== Cls.Need) continue;
        const i = Math.floor(k / nv), j = k % nv;
        const p = { x: (us[i]! + us[i + 1]!) / 2, y: (vs[j]! + vs[j + 1]!) / 2 };
        if (p.x >= mb.u0 && p.x <= mb.u1 && p.y >= mb.v0 && p.y <= mb.v1 && pointInPolygon(p, mouth)) return k;
      }
    }
    return needCells[0] ?? -1;
  })();
  /**
   * Fahrzeugtest (Nutzer 08.12.2026: „von der Rampe muss ein Auto ungehindert bis zu jedem Stellplatz fahren“): Boden um die halbe
   * Gassenbreite verkleinert (Quadrat, Präfixsummen über die Hindernisse) – eine Zelle ist befahrbar, wenn im Umkreis VEH_R nur
   * Fahrfläche liegt; ein Durchschlupf schmaler als die Gasse zählt nicht
   */
  // Breite: Gasse vor den Plätzen in voller Tiefe (sie ist Cls.Need und nie Zone); zwischen Rampe und Gassen mindestens die Breite
  // der Rampe (Kern und Rampe stehen fest – an ihnen vorbei fährt das Fahrzeug so breit, wie es aus der Rampe kommt)
  const minLane = Math.min(inp.aisle, ...inp.spots.map((sp) => inp.fullAisle(sp)));
  const rampW = R && R.length === 4 ? Math.min(Math.hypot(R[1]!.x - R[0]!.x, R[1]!.y - R[0]!.y), Math.hypot(R[2]!.x - R[1]!.x, R[2]!.y - R[1]!.y)) : minLane;
  const VEH_R = Math.max(1.25, Math.min(minLane, rampW) / 2 - VEH_TOL_M);
  const lowerU = (x: number) => { let a = 0, b = nu; while (a < b) { const m = (a + b) >> 1; if (us[m + 1]! <= x) a = m + 1; else b = m; } return a; };
  const lowerV = (x: number) => { let a = 0, b = nv; while (a < b) { const m = (a + b) >> 1; if (vs[m + 1]! <= x) a = m + 1; else b = m; } return a; };
  const upperU = (x: number) => { let a = -1, b = nu - 1; while (a < b) { const m = (a + b + 1) >> 1; if (us[m]! < x) a = m; else b = m - 1; } return a; };
  const upperV = (x: number) => { let a = -1, b = nv - 1; while (a < b) { const m = (a + b + 1) >> 1; if (vs[m]! < x) a = m; else b = m - 1; } return a; };
  /** Fenster (Zellbereich) des Fahrzeugs je Zelle und Randabstand für die halbe Breite r */
  const winOf = (r: number) => {
    const w = new Int32Array(nu * nv * 4), e = new Uint8Array(nu * nv);
    for (let i = 0; i < nu; i++)
      for (let j = 0; j < nv; j++) {
        const cu = (us[i]! + us[i + 1]!) / 2, cv = (vs[j]! + vs[j + 1]!) / 2, k = idx(i, j) * 4;
        w[k] = lowerU(cu - r + 1e-9); w[k + 1] = upperU(cu + r - 1e-9); w[k + 2] = lowerV(cv - r + 1e-9); w[k + 3] = upperV(cv + r - 1e-9);
        e[idx(i, j)] = cu - us[0]! >= r && us[nu]! - cu >= r && cv - vs[0]! >= r && vs[nv]! - cv >= r ? 1 : 0;
      }
    return { w, e };
  };
  const W1 = winOf(VEH_R);
  /** zweites, schmales Fahrzeug (Prüfstand: 2 × 1,3 m) für Plätze, die schon das Layout nicht in voller Gassenbreite anbindet */
  let W2: { w: Int32Array; e: Uint8Array } | null = null;
  /** befahrbare Zellen (Mittelpunkt des Fahrzeugs) */
  const clearMask = (blocks: (c: number) => boolean = (c) => !isFloor(c), WW: { w: Int32Array; e: Uint8Array } = W1): Uint8Array => {
    const S = new Int32Array((nu + 1) * (nv + 1));
    for (let i = 0; i < nu; i++) for (let j = 0; j < nv; j++) S[(i + 1) * (nv + 1) + j + 1] = (blocks(cls[idx(i, j)]!) ? 1 : 0) + S[i * (nv + 1) + j + 1]! + S[(i + 1) * (nv + 1) + j]! - S[i * (nv + 1) + j]!;
    const out = new Uint8Array(nu * nv);
    const ww = WW.w, ee = WW.e;
    for (let k = 0; k < out.length; k++) {
      if (!ee[k] || blocks(cls[k]!)) continue;
      const a0 = ww[k * 4]!, a1 = ww[k * 4 + 1]!, b0 = ww[k * 4 + 2]!, b1 = ww[k * 4 + 3]!;
      const sum = S[(a1 + 1) * (nv + 1) + b1 + 1]! - S[a0 * (nv + 1) + b1 + 1]! - S[(a1 + 1) * (nv + 1) + b0]! + S[a0 * (nv + 1) + b0]!;
      if (sum === 0) out[k] = 1;
    }
    return out;
  };
  const mouthCells: number[] = [];
  if (mouth) {
    const mb = bb(mouth);
    for (let k = 0; k < cls.length; k++) {
      if (!isFloor(cls[k]!)) continue;
      const i = Math.floor(k / nv), j = k % nv;
      const p = { x: (us[i]! + us[i + 1]!) / 2, y: (vs[j]! + vs[j + 1]!) / 2 };
      if (p.x >= mb.u0 && p.x <= mb.u1 && p.y >= mb.v0 && p.y <= mb.v1 && pointInPolygon(p, mouth)) mouthCells.push(k);
    }
  }
  /** vom Mündungsbereich für das Fahrzeug erreichte Zellen (Mittelpunkte) */
  const reachSet = (WW: { w: Int32Array; e: Uint8Array } = W1): Uint8Array => {
    const ok = clearMask(undefined, WW);
    // die Abfahrt vor der Mündung ist frei gehalten: dort fährt das Fahrzeug aus der Rampe, auch wo die Wand schräg zum Raster läuft
    for (const k of mouthCells) if (isFloor(cls[k]!)) ok[k] = 1;
    const seen = new Uint8Array(cls.length);
    let st = mouthCells.filter((k) => ok[k]);
    if (!st.length && seed >= 0) st = needCells.filter((k) => ok[k] && laneOf[k]! < 0);
    if (!st.length && !mouthCells.length) { const f0 = needCells.find((k) => ok[k]); if (f0 !== undefined) st = [f0]; }
    for (const k of st) seen[k] = 1;
    while (st.length) {
      const k = st.pop()!;
      for (const m of N4(k)) if (!seen[m] && ok[m]) { seen[m] = 1; st.push(m); }
    }
    return seen;
  };
  // Erreichbarkeit je Stellplatz (nicht je Gasse): das Fahrzeug muss mit seiner Mitte in die Gasse genau vor diesem Platz kommen (die
  // Zellen im Rechteck vor seiner Einfahrt) – eine Gasse, die ein Raum zerschneidet, lässt die Plätze dahinter unerreicht
  const laneCells: number[][] = lB.map(() => []);
  for (let k = 0; k < cls.length; k++) {
    if (cls[k] !== Cls.Need) continue;
    const i = Math.floor(k / nv), j = k % nv;
    const p = { x: (us[i]! + us[i + 1]!) / 2, y: (vs[j]! + vs[j + 1]!) / 2 };
    lB.forEach((b, n) => { if (p.x >= b.u0 && p.x <= b.u1 && p.y >= b.v0 && p.y <= b.v1 && pointInPolygon(p, b.q)) laneCells[n]!.push(k); });
  }
  /** Plätze, vor deren Einfahrt das Fahrzeug kommt */
  const reachedLanes = (seen: Uint8Array): Set<number> => {
    const out = new Set<number>();
    laneCells.forEach((cs, n) => { if (cs.some((k) => seen[k])) out.add(n); });
    return out;
  };
  const allLanes = laneCells.map((cs, n) => (cs.length ? n : -1)).filter((n) => n >= 0);
  /** Plätze, die das volle (base1) bzw. das schmale Fahrzeug (base2) erreicht – sie müssen erreichbar bleiben */
  let base1 = new Set<number>(), base2 = new Set<number>();
  const fixBase = () => {
    base1 = seed < 0 ? new Set() : reachedLanes(reachSet());
    base2 = new Set();
    if (seed < 0 || allLanes.every((n) => base1.has(n))) return;
    W2 ??= winOf(VEH_R2);
    for (const n of reachedLanes(reachSet(W2))) if (!base1.has(n)) base2.add(n);
  };
  /** jeder Platz, den das Fahrzeug erreichte, ist weiter erreichbar (je Platz, nicht nur die Anzahl) */
  const reachOk = (skip?: Set<number>): boolean => {
    if (seed < 0) return true;
    const r1 = reachedLanes(reachSet());
    for (const n of base1) if (!r1.has(n) && !skip?.has(n)) return false;
    if (!base2.size) return true;
    const r2 = reachedLanes(reachSet(W2!));
    for (const n of base2) if (!r2.has(n) && !skip?.has(n)) return false;
    return true;
  };
  // Fahrgassen ohne Aufgabe (Sackenden ohne Plätze, Wendeflächen an leeren Wänden) werden Zone – nur, solange jede Gasse vor einem
  // Platz von der Rampe aus erreichbar bleibt (größte zuerst)
  const nearSet = new Set<number>();
  /** Stellplätze, die dem Fahrweg von der Rampe zu anderen Plätzen im Weg stehen */
  const blockers = new Set<number>();
  /** Stellplätze dürfen dem Fahrweg weichen (sonst nur Zone) */
  const spotsMayYield = inp.spotsMayYield ?? false;
  // Rangierraum an den Gassenenden (Prüfstand: Fahrzeug 2 × 1,3 m breit): Zone bis LANE_CLEAR_M neben einer Gasse vor einem Platz
  // bleibt Boden – sonst stieße ein Raum bündig an die Gasse, und der letzte Platz einer Reihe wäre nicht mehr anfahrbar
  {
    const isNeed = (i: number, j: number) => i >= 0 && j >= 0 && i < nu && j < nv && cls[idx(i, j)] === Cls.Need;
    const near: number[] = [];
    for (let i = 0; i < nu; i++)
      for (let j = 0; j < nv; j++) {
        if (cls[idx(i, j)] !== Cls.Zone) continue;
        const cu = (us[i]! + us[i + 1]!) / 2, cv = (vs[j]! + vs[j + 1]!) / 2;
        let hit = false;
        for (const [di, dj] of [[1, 0], [-1, 0], [0, 1], [0, -1]] as const) {
          for (let a = i + di, b = j + dj; !hit && a >= 0 && b >= 0 && a < nu && b < nv; a += di, b += dj) {
            const d = di ? Math.abs((di > 0 ? us[a]! : us[a + 1]!) - cu) : Math.abs((dj > 0 ? vs[b]! : vs[b + 1]!) - cv);
            if (d > LANE_CLEAR_M) break;
            if (isNeed(a, b)) hit = true;
            else if (cls[idx(a, b)] !== Cls.Zone) break;
          }
          if (hit) break;
        }
        if (hit) near.push(idx(i, j));
      }
    for (const k of near) { cls[k] = Cls.Drive; nearSet.add(k); }
  }
  // Gassen, die das Layout über freien Boden ohne eigene Fahrgasse anbindet (Querverbindung an einer Wand): der kürzeste Weg durch die
  // Zone wird Fahrfläche in Gassenbreite – sonst schnitten die Räume der Zone diese Gassen ab
  if (seed >= 0) {
    const cen = (k: number): V => ({ x: (us[Math.floor(k / nv)]! + us[Math.floor(k / nv) + 1]!) / 2, y: (vs[k % nv]! + vs[(k % nv) + 1]!) / 2 });
    /** Plätze, deren Gasse ein Weg durch die Zone nicht anbindet (feste Hindernisse): kein Ziel mehr */
    const hopeless = new Set<number>();
    const cellLanes = new Map<number, number[]>();
    laneCells.forEach((cs, n) => { for (const k of cs) { const l = cellLanes.get(k); if (l) l.push(n); else cellLanes.set(k, [n]); } });
    // erst das volle Fahrzeug; Plätze, die es auch mit einem Weg durch die Zone nicht erreicht (Rampe, Kern oder Wand engen fest ein),
    // dann mit dem schmalen Fahrzeug – nur durch Zellen, an denen es an den festen Hindernissen vorbeikommt
    const hopeless2 = new Set<number>();
    for (const ph of [1, 2] as const)
    for (let it = 0; it < 40; it++) {
      if (ph === 2) W2 ??= winOf(VEH_R2);
      const gone = ph === 1 ? hopeless : hopeless2;
      // Fahrzeugtest: jede Gasse vor einem Platz in voller Gassenbreite von der Rampe aus
      const seen = ph === 1 ? reachSet() : reachSet(W2!);
      const rl = reachedLanes(seen);
      if (allLanes.every((n) => rl.has(n) || gone.has(n))) break;
      // Dijkstra (Zellmitten) vom erreichten Teil durch Zone und Boden bis zur ersten nicht erreichten Gassenzelle
      const dist = new Float64Array(cls.length).fill(Infinity), prev = new Int32Array(cls.length).fill(-1);
      const heap: [number, number][] = [];
      const push = (d: number, k: number) => {
        heap.push([d, k]);
        for (let i = heap.length - 1; i > 0; ) { const q = (i - 1) >> 1; if (heap[q]![0] <= heap[i]![0]) break; [heap[q], heap[i]] = [heap[i]!, heap[q]!]; i = q; }
      };
      const pop = (): [number, number] => {
        const top = heap[0]!, last = heap.pop()!;
        if (heap.length) {
          heap[0] = last;
          for (let i = 0; ; ) { const l = 2 * i + 1, r = l + 1; let m = i; if (l < heap.length && heap[l]![0] < heap[m]![0]) m = l; if (r < heap.length && heap[r]![0] < heap[m]![0]) m = r; if (m === i) break; [heap[m], heap[i]] = [heap[i]!, heap[m]!]; i = m; }
        }
        return top;
      };
      for (let k = 0; k < cls.length; k++) if (seen[k]) { dist[k] = 0; push(0, k); }
      const fixedOk = clearMask((c) => c === Cls.Core || c === Cls.Ramp || c === Cls.Out || c === Cls.Spot, ph === 1 ? W1 : W2!);
      let goal = -1;
      while (heap.length) {
        const [d, k] = pop();
        if (d > dist[k]!) continue;
        if (cls[k] === Cls.Need && cellLanes.get(k)?.some((n) => !rl.has(n) && !gone.has(n))) { goal = k; break; }
        const pk = cen(k);
        for (const m of N4(k)) {
          const c = cls[m]!;
          if (c !== Cls.Zone && !(c === Cls.Spot && spotsMayYield) && !isFloor(c)) continue;
          if (ph === 2 && !fixedOk[m]) continue;
          const pm = cen(m);
          // durch Stellplätze nur, wo es anders nicht geht (sie weichen dann dem Fahrweg); wo Kern, Rampe oder Wand näher als die halbe
          // Fahrzeugbreite stehen, nur zur Not (der Weg hielte sich sonst an die Kernwand, und die Schneise wäre zu schmal)
          const nd = d + Math.hypot(pm.x - pk.x, pm.y - pk.y) * (c === Cls.Zone ? 1 : c === Cls.Spot ? 20 : 0.2) * (fixedOk[m] ? 1 : 10);
          if (nd < dist[m]! - 1e-9) { dist[m] = nd; prev[m] = k; push(nd, m); }
        }
      }
      if (goal < 0) break;
      const path: V[] = [];
      for (let k = goal; k >= 0 && !seen[k]; k = prev[k]!) path.push(cen(k));
      const half = inp.aisle / 2;
      const nb = blockers.size;
      let carvedN = 0;
      for (let k = 0; k < cls.length; k++) {
        if (cls[k] !== Cls.Zone && cls[k] !== Cls.Spot) continue;
        const p = cen(k);
        if (!path.some((q) => Math.abs(q.x - p.x) <= half && Math.abs(q.y - p.y) <= half)) continue;
        if (cls[k] === Cls.Zone) { cls[k] = Cls.Drive; carvedN++; }
        else if (spotsMayYield && spot[k]! >= 0 && path.some((q) => Math.abs(q.x - p.x) <= VEH_R + VEH_TOL_M && Math.abs(q.y - p.y) <= VEH_R + VEH_TOL_M)) blockers.add(spot[k]!);
      }
      // ein Stellplatz im Fahrweg: die Zone wird ohne ihn neu geplant (planZones mit den übrigen Plätzen), ein Weg nur einmal
      if (blockers.size === nb && (!path.length || !carvedN)) for (const n of cellLanes.get(goal) ?? []) gone.add(n);
    }
  }
  /**
   * Performance 09.12.2026: Rechtecke der Zone und ihr Sackgassenwert (inp.farOf) hängen nur von der Menge der Zonenzellen ab – je
   * Zustand einmal gerechnet (die Versuche unten prüfen denselben Zustand oft mehrfach, z. B. nach dem Zurücknehmen eines Versuchs)
   */
  const zoneMemo = new Map<string, { rects: V[][]; far?: number }>();
  const zoneState = (): { rects: V[][]; far?: number } => {
    const codes: number[] = [];
    let acc = 0, nb = 0;
    for (let k = 0; k < cls.length; k++) {
      acc = (acc << 1) | (cls[k] === Cls.Zone ? 1 : 0);
      if (++nb === 15) { codes.push(acc); acc = 0; nb = 0; }
    }
    codes.push(acc, nb);
    let key = '';
    for (let t = 0; t < codes.length; t += 4096) key += String.fromCharCode(...codes.slice(t, t + 4096));
    let e = zoneMemo.get(key);
    if (!e) {
      const free = new Uint8Array(cls.length);
      for (let k = 0; k < cls.length; k++) if (cls[k] === Cls.Zone) free[k] = 1;
      e = { rects: runRects(grid, free).map((b) => gridRectW(grid, b.i0, b.i1, b.j0, b.j1)) };
      zoneMemo.set(key, e);
    }
    return e;
  };
  /** inp.farOf der aktuellen Zone (gemerkt) */
  const farZ = (): number => {
    const e = zoneState();
    if (e.far === undefined) e.far = inp.farOf!(e.rects);
    return e.far;
  };
  // (ist schon mit allen Gassen nicht jede erreichbar, darf keine erreichbare verloren gehen – je Platz)
  fixBase();
  // Plätze hinter zu langen Sackgassen vor dem Umwidmen der Gassen (am Ende des Saumschritts geprüft) und die umgewidmeten Gassen
  const fDrop = inp.farOf && D.length ? farZ() : 0;
  const dropLog: number[][] = [];
  const order = D.map((_, n) => n).sort((a, b) => (dB[b]!.u1 - dB[b]!.u0) * (dB[b]!.v1 - dB[b]!.v0) - (dB[a]!.u1 - dB[a]!.u0) * (dB[a]!.v1 - dB[a]!.v0));
  const dropped = new Set<number>();
  for (const n of order) {
    const cells: number[] = [];
    for (let k = 0; k < cls.length; k++) if (cls[k] === Cls.Drive && driveOf[k]!.includes(n) && driveOf[k]!.every((m) => m === n || dropped.has(m))) cells.push(k);
    if (!cells.length) { dropped.add(n); continue; }
    // eine Gasse, die an zwei getrennten Stellen an die übrige Fahrfläche stößt, ist eine Durchfahrt (Rundweg) und bleibt – ohne sie
    // entstünden Sackgassen
    {
      const cs = new Set(cells);
      const touch = new Set<number>();
      for (const k of cells) for (const m of N4(k)) if (!cs.has(m) && isFloor(cls[m]!)) touch.add(m);
      let groups = 0;
      const seenT = new Set<number>();
      for (const t of touch) {
        if (seenT.has(t)) continue;
        groups++;
        const st = [t];
        seenT.add(t);
        while (st.length) {
          const k = st.pop()!;
          // Nachbarn längs des Rands (auch über Eck)
          const i = Math.floor(k / nv), j = k % nv;
          for (const [a, b] of [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [1, -1], [-1, 1], [-1, -1]] as const) {
            const i2 = i + a, j2 = j + b;
            if (i2 < 0 || j2 < 0 || i2 >= nu || j2 >= nv) continue;
            const m = idx(i2, j2);
            if (touch.has(m) && !seenT.has(m)) { seenT.add(m); st.push(m); }
          }
        }
      }
      if (groups >= 2) continue;
    }
    for (const k of cells) cls[k] = Cls.Zone;
    if (reachOk()) { dropped.add(n); dropLog.push(cells); }
    else for (const k of cells) cls[k] = Cls.Drive;
  }
  // Zone neben den Gassen (Prüfstand: jeder Platz erreichbar, Sackgassen höchstens DEAD_END_MAX_M): engt die Zone eine Verbindungsgasse
  // ein oder schließt sie einen Rundweg, den das Layout über freien Boden hatte, wird Zone neben den Gassen wieder Fahrfläche – erst
  // überall ein Saum (1, 2, 3 m), dann je Gasse so viel zurück, wie ohne Verlust geht; reicht das nicht, der kürzeste Weg durch die Zone
  if (inp.farOf) {
    const cen = (k: number): V => ({ x: (us[Math.floor(k / nv)]! + us[Math.floor(k / nv) + 1]!) / 2, y: (vs[k % nv]! + vs[(k % nv) + 1]!) / 2 });
    const f0 = inp.farOf([]);
    let f = farZ();
    if (f > f0) {
      // Verbindungsgassen (Cls.Drive) als Stücke
      const driveComps: number[][] = [];
      const seen = new Uint8Array(cls.length);
      for (let k0 = 0; k0 < cls.length; k0++) {
        if (cls[k0] !== Cls.Drive || seen[k0]) continue;
        const cc = [k0];
        seen[k0] = 1;
        for (let t = 0; t < cc.length; t++) for (const m of N4(cc[t]!)) if (cls[m] === Cls.Drive && !seen[m]) { seen[m] = 1; cc.push(m); }
        driveComps.push(cc);
      }
      const near = (cells: number[], r: number, pool: (k: number) => boolean): number[] => {
        if (!cells.length) return [];
        const ds = cells.map(cen);
        const u0 = Math.min(...ds.map((q) => q.x)) - r, u1 = Math.max(...ds.map((q) => q.x)) + r, v0 = Math.min(...ds.map((q) => q.y)) - r, v1 = Math.max(...ds.map((q) => q.y)) + r;
        const out: number[] = [];
        for (let k = 0; k < cls.length; k++) {
          if (!pool(k)) continue;
          const p = cen(k);
          if (p.x < u0 || p.x > u1 || p.y < v0 || p.y > v1) continue;
          if (ds.some((q) => Math.abs(q.x - p.x) <= r && Math.abs(q.y - p.y) <= r)) out.push(k);
        }
        return out;
      };
      // Zone vor den Kernen bleibt (dort liegen die Schleusen)
      const coreCells: number[] = [];
      for (let k = 0; k < cls.length; k++) if (cls[k] === Cls.Core) coreCells.push(k);
      const prot = new Uint8Array(cls.length);
      for (const k of near(coreCells, AIRLOCK_KEEP_M, (x) => cls[x] === Cls.Zone)) prot[k] = 1;
      const isZone = (k: number) => cls[k] === Cls.Zone && !prot[k];
      const allDrive = driveComps.flat();
      let carved = new Set<number>();
      for (const r of [1, 2, 3]) {
        const c = near(allDrive, r, (k) => isZone(k) || carved.has(k));
        for (const k of c) cls[k] = Cls.Drive;
        const fc = farZ();
        if (fc < f) { f = fc; carved = new Set(c); }
        for (const k of c) if (!carved.has(k)) cls[k] = Cls.Zone;
        if (f <= f0) break;
      }
      // je Verbindungsgasse den Saum zurückgeben, wo es ohne Verlust geht (außen zuerst)
      if (carved.size)
        for (const dc of driveComps)
          for (const r of [2, 1, 0]) {
            const keep = new Set(near(dc, r, (k) => carved.has(k)));
            const back = near(dc, 3, (k) => carved.has(k)).filter((k) => !keep.has(k));
            if (!back.length) continue;
            for (const k of back) cls[k] = Cls.Zone;
            const fc = farZ();
            if (fc <= f) { for (const k of back) carved.delete(k); f = fc; }
            else { for (const k of back) cls[k] = Cls.Drive; break; }
          }
      // kürzeste Wege durch die Zone zwischen zwei Stellen der Fahrfläche (Rundweg), so lange einer hilft
      // (zuletzt auch durch die Zone vor den Kernen: ein Rundweg, der nur dort vorbeiführt, wiegt schwerer als der Platz für die Schleuse –
      // sie findet eine andere Lage oder den Rückfall)
      let carvable = isZone;
      for (let it = 0; it < 6 && f > f0; it++) {
        if (it === 4) carvable = (k: number) => cls[k] === Cls.Zone;
        const comp = new Int32Array(cls.length).fill(-1);
        const paths: number[][] = [];
        let nc = 0;
        for (let k0 = 0; k0 < cls.length; k0++) {
          if (cls[k0] !== Cls.Zone || comp[k0]! >= 0) continue;
          const cells = [k0];
          comp[k0] = nc;
          for (let t = 0; t < cells.length; t++) for (const m of N4(cells[t]!)) if (cls[m] === Cls.Zone && comp[m]! < 0) { comp[m] = nc; cells.push(m); }
          nc++;
          const edge = new Set(cells.filter((k) => N4(k).some((m) => isFloor(cls[m]!))));
          const group = new Map<number, number>();
          let ng = 0;
          for (const e of edge) {
            if (group.has(e)) continue;
            const st = [e];
            group.set(e, ng);
            while (st.length) {
              const k = st.pop()!;
              const i = Math.floor(k / nv), j = k % nv;
              for (const [a, b] of [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [1, -1], [-1, 1], [-1, -1]] as const) {
                const i2 = i + a, j2 = j + b;
                if (i2 < 0 || j2 < 0 || i2 >= nu || j2 >= nv) continue;
                const m = idx(i2, j2);
                if (edge.has(m) && !group.has(m)) { group.set(m, ng); st.push(m); }
              }
            }
            ng++;
          }
          for (let gi = 0; gi < ng && ng >= 2 && paths.length < 12; gi++) {
            const dist = new Map<number, number>(), prev = new Map<number, number>();
            const open: [number, number][] = [];
            for (const [k, g0] of group) if (g0 === gi) { dist.set(k, 0); open.push([0, k]); }
            let goal = -1;
            while (open.length) {
              open.sort((x, y) => y[0] - x[0]);
              const [d, k] = open.pop()!;
              if (d > dist.get(k)! + 1e-9) continue;
              const gk = group.get(k);
              if (gk !== undefined && gk !== gi) { goal = k; break; }
              const pk = cen(k);
              for (const m of N4(k)) {
                if (comp[m] !== comp[k0]) continue;
                const pm = cen(m);
                const nd = d + Math.hypot(pm.x - pk.x, pm.y - pk.y);
                if (nd < (dist.get(m) ?? Infinity) - 1e-9) { dist.set(m, nd); prev.set(m, k); open.push([nd, m]); }
              }
            }
            if (goal < 0 || dist.get(goal)! > 30) continue;
            const path: number[] = [];
            for (let k: number | undefined = goal; k !== undefined; k = prev.get(k)) path.push(k);
            paths.push(path);
          }
        }
        let best: { f: number; cells: number[] } | null = null;
        for (const path of paths) {
          const carve = near(path, inp.aisle / 2, carvable);
          for (const k of carve) cls[k] = Cls.Drive;
          const fc = farZ();
          for (const k of carve) cls[k] = Cls.Zone;
          if (fc < f && (!best || fc < best.f || (fc === best.f && carve.length < best.cells.length))) best = { f: fc, cells: carve };
        }
        if (!best) { if (it < 4) { it = 3; continue; } break; }
        for (const k of best.cells) cls[k] = Cls.Drive;
        f = best.f;
      }
    }
  }
  // bleibt danach eine Sackgasse länger als vor dem Umwidmen der Gassen (der Saum öffnete den Rundweg nicht wieder, z. B. an Kernen, wo die
  // Zone für die Schleusen bleibt), wird eine umgewidmete Gasse wieder Fahrfläche, die das allein behebt (Prüfstand: Plätze hinter
  // DEAD_END_MAX_M)
  if (inp.farOf && dropLog.length) {
    let f = farZ();
    for (const cells of [...dropLog].sort((a, b) => b.length - a.length)) {
      if (f <= fDrop) break;
      const back = cells.filter((k) => cls[k] === Cls.Zone);
      if (!back.length) continue;
      for (const k of back) cls[k] = Cls.Drive;
      // nur eine Gasse, die den Rundweg ganz wieder schließt (ein halber Erfolg ließe nur Boden ohne Aufgabe zurück)
      const fc = farZ();
      if (fc <= fDrop) f = fc;
      else for (const k of back) cls[k] = Cls.Zone;
    }
  }
  // Fahrweg (Nutzer 08.12.2026): was das Fahrzeug von der Rampe bis vor die Plätze überstreicht, ist Gasse (kein Raum darf hinein);
  // Fahrfläche außerhalb davon dient keinem Platz – sie wird Zone (Nutzer: „Fläche ohne Stellplätze zwischen den Treppenräumen“),
  // außer dem Rangierraum an den Gassenenden und solange keine Sackgasse zu lang wird
  const swept = (): Uint8Array => {
    const out = new Uint8Array(cls.length);
    for (const WW of base2.size ? [W1, W2!] : [W1]) {
      const seen = reachSet(WW), ww = WW.w;
      const S2 = new Int32Array((nu + 1) * (nv + 1));
      for (let i = 0; i < nu; i++) for (let j = 0; j < nv; j++) S2[(i + 1) * (nv + 1) + j + 1] = seen[idx(i, j)]! + S2[i * (nv + 1) + j + 1]! + S2[(i + 1) * (nv + 1) + j]! - S2[i * (nv + 1) + j]!;
      for (let k = 0; k < cls.length; k++) {
        if (!isFloor(cls[k]!)) continue;
        const a0 = ww[k * 4]!, a1 = ww[k * 4 + 1]!, b0 = ww[k * 4 + 2]!, b1 = ww[k * 4 + 3]!;
        if (S2[(a1 + 1) * (nv + 1) + b1 + 1]! - S2[a0 * (nv + 1) + b1 + 1]! - S2[(a1 + 1) * (nv + 1) + b0]! + S2[a0 * (nv + 1) + b0]! > 0) out[k] = 1;
      }
    }
    return out;
  };
  if (seed >= 0) {
    let sw = swept();
    // Fahrfläche in Rechtecken (größte zuerst): ein Rechteck, ohne das das Fahrzeug weiter jede Gasse erreicht, wird Zone
    const freeD = new Uint8Array(cls.length);
    for (let k = 0; k < cls.length; k++) if (cls[k] === Cls.Drive && !nearSet.has(k)) freeD[k] = 1;
    const allB = rectBlocks(grid, freeD, new Uint8Array(cls.length));
    void sw;
    // ein Rundweg, den die Plätze brauchen (Sackgassen höchstens DEAD_END_MAX_M), bleibt Gasse
    let fNow = inp.farOf && allB.length ? farZ() : 0;
    /** Zellen zur Zone, wenn das Fahrzeug jede Gasse weiter erreicht und keine Sackgasse länger wird; sonst zurück */
    const tryZone = (cc: number[]): boolean => {
      if (!cc.length) return false;
      for (const k of cc) cls[k] = Cls.Zone;
      if (!reachOk()) { for (const k of cc) cls[k] = Cls.Drive; return false; }
      const fc = inp.farOf ? farZ() : 0;
      if (fc <= fNow) { fNow = fc; return true; }
      for (const k of cc) cls[k] = Cls.Drive;
      return false;
    };
    // jedes Rechteck ganz; geht das nicht (Wendefläche am Gassenende, Rundweg), von einer freien Seite her in Scheiben quer zur
    // Richtung so weit, wie es geht (Stichgassen zwischen den Kernen bis an die Wand: Nutzer 08.12.2026, die Gasse läuft als Ring vor
    // den Kernen) – die Wendefläche am Gassenende bleibt Gasse
    for (const bl of [...allB].sort((x, y) => y.area - x.area)) {
      if (bl.area < 0.25) continue;
      if (tryZone(bl.cells.filter((k) => cls[k] === Cls.Drive))) continue;
      let box = { i0: bl.i0, i1: bl.i1, j0: bl.j0, j1: bl.j1 };
      const inBox = (k: number, b2: typeof box) => { const i = Math.floor(k / nv), j = k % nv; return i >= b2.i0 && i <= b2.i1 && j >= b2.j0 && j <= b2.j1; };
      for (let guard = 0; guard < 4; guard++) {
        let best: { cells: number[]; area: number; box: typeof box } | null = null;
        for (const dir of [0, 1, 2, 3]) {
          const n = dir < 2 ? box.i1 - box.i0 + 1 : box.j1 - box.j0 + 1;
          if (n < 2) continue;
          /** die ersten t Scheiben von der Seite `dir` */
          const part = (t: number) => (dir === 0 ? { ...box, i1: box.i0 + t - 1 } : dir === 1 ? { ...box, i0: box.i1 - t + 1 } : dir === 2 ? { ...box, j1: box.j0 + t - 1 } : { ...box, j0: box.j1 - t + 1 });
          const cellsOf = (t: number) => bl.cells.filter((k) => cls[k] === Cls.Drive && inBox(k, part(t)));
          const ok = (t: number) => { const cc = cellsOf(t), f1 = fNow; if (!tryZone(cc)) return false; for (const k of cc) cls[k] = Cls.Drive; fNow = f1; return true; };
          let lo = 0, hi = n - 1;
          while (lo < hi) { const m = (lo + hi + 1) >> 1; if (ok(m)) lo = m; else hi = m - 1; }
          if (!lo) continue;
          const cc = cellsOf(lo);
          const area = cc.reduce((s0, k) => s0 + (us[Math.floor(k / nv) + 1]! - us[Math.floor(k / nv)]!) * (vs[(k % nv) + 1]! - vs[k % nv]!), 0);
          if (!best || area > best.area) {
            const rest = dir === 0 ? { ...box, i0: box.i0 + lo } : dir === 1 ? { ...box, i1: box.i1 - lo } : dir === 2 ? { ...box, j0: box.j0 + lo } : { ...box, j1: box.j1 - lo };
            best = { cells: cc, area, box: rest };
          }
        }
        if (!best || best.area < 0.25 || !tryZone(best.cells)) break;
        box = best.box;
      }
    }
    sw = swept();
    for (let k = 0; k < cls.length; k++) if (cls[k] === Cls.Drive && sw[k]) cls[k] = Cls.Need;
  }
  // schmale Zonenstreifen (unter ZONE_MIN_W) an der Fahrfläche werden Fahrfläche: Lauflänge der Zone durch die Zelle in u und v
  const w = (i: number) => us[i + 1]! - us[i]!, h = (j: number) => vs[j + 1]! - vs[j]!;
  for (let pass = 0; pass < 3; pass++) {
    const runU = new Float64Array(cls.length), runV = new Float64Array(cls.length);
    for (let j = 0; j < nv; j++)
      for (let i = 0; i < nu; ) {
        if (cls[idx(i, j)] !== Cls.Zone) { i++; continue; }
        let e = i, L = 0;
        while (e < nu && cls[idx(e, j)] === Cls.Zone) { L += w(e); e++; }
        for (let x = i; x < e; x++) runU[idx(x, j)] = L;
        i = e;
      }
    for (let i = 0; i < nu; i++)
      for (let j = 0; j < nv; ) {
        if (cls[idx(i, j)] !== Cls.Zone) { j++; continue; }
        let e = j, L = 0;
        while (e < nv && cls[idx(i, e)] === Cls.Zone) { L += h(e); e++; }
        for (let y = j; y < e; y++) runV[idx(i, y)] = L;
        j = e;
      }
    let changed = false;
    for (let k = 0; k < cls.length; k++) {
      if (cls[k] !== Cls.Zone || Math.min(runU[k]!, runV[k]!) >= ZONE_MIN_W - 1e-6) continue;
      if (N4(k).some((m) => isFloor(cls[m]!))) { cls[k] = Cls.Drive; changed = true; }
    }
    if (!changed) break;
  }
  // kleine Zonenstücke (unter ZONE_MIN_M2) an der Fahrfläche: Fahrfläche
  {
    const comp = new Int32Array(cls.length).fill(-1);
    let c = 0;
    for (let k = 0; k < cls.length; k++) {
      if (cls[k] !== Cls.Zone || comp[k]! >= 0) continue;
      const cells = [k];
      comp[k] = c;
      for (let t = 0; t < cells.length; t++) for (const m of N4(cells[t]!)) if (cls[m] === Cls.Zone && comp[m]! < 0) { comp[m] = c; cells.push(m); }
      const area = cells.reduce((s, x) => s + w(Math.floor(x / nv)) * h(x % nv), 0);
      if (area < ZONE_MIN_M2 && cells.some((x) => N4(x).some((m) => isFloor(cls[m]!)))) for (const x of cells) cls[x] = Cls.Drive;
      // Insel (Prüfung ug.roomInAisle): ein Stück, das weder Wand noch Kern noch Rampe berührt, stünde als Raum mitten in der Fahrfläche
      else if (area < ISLAND_MAX_M2 && !cells.some((x) => N4(x).some((m) => cls[m] === Cls.Out || cls[m] === Cls.Core || cls[m] === Cls.Ramp)) && cells.length === cells.filter((x) => N4(x).length === 4).length)
        for (const x of cells) cls[x] = Cls.Drive;
      c++;
    }
  }
  // Front der Zone gerade (Prüfung ug.roomInDrive: keine Nische zur Fahrfläche): Boden in einer einspringenden Ecke der Zone (Zone an zwei
  // Seiten über Eck) wird Zone, solange das Fahrzeug jede Gasse erreicht, keine Gasse vor einem Platz betroffen ist und keine Sackgasse
  // länger wird – die Stufen, die der Fahrweg an den Ecken des Rings lässt, füllen sich so zu geraden Kanten
  if (seed >= 0) {
    let fq = inp.farOf ? farZ() : 0;
    const bad = new Uint8Array(cls.length);
    const isZ = (i: number, j: number) => i >= 0 && j >= 0 && i < nu && j < nv && cls[idx(i, j)] === Cls.Zone;
    for (let it = 0; it < 60; it++) {
      const cand: number[] = [];
      for (let i = 0; i < nu; i++)
        for (let j = 0; j < nv; j++) {
          const k = idx(i, j);
          if (bad[k] || !isFloor(cls[k]!) || laneOf[k]! >= 0 || mouthCells.includes(k)) continue;
          if ((isZ(i - 1, j) || isZ(i + 1, j)) && (isZ(i, j - 1) || isZ(i, j + 1))) cand.push(k);
        }
      if (!cand.length) break;
      const prev = cand.map((k) => cls[k]!);
      for (const k of cand) cls[k] = Cls.Zone;
      const okAll = reachOk() && (!inp.farOf || farZ() <= fq);
      if (okAll) continue;
      cand.forEach((k, n) => (cls[k] = prev[n]!));
      // einzeln
      let any = false;
      cand.forEach((k, n) => {
        cls[k] = Cls.Zone;
        if (reachOk() && (!inp.farOf || farZ() <= fq)) any = true;
        else { cls[k] = prev[n]!; bad[k] = 1; }
      });
      if (!any) break;
    }
    void fq;
    // was so nicht gerade wird, gibt die Zone her: die kürzere Seite der Stufe wird Boden (die Kante rückt eine Zellreihe zurück)
    for (let it = 0; it < 80; it++) {
      let did = false;
      for (let i = 0; i < nu && !did; i++)
        for (let j = 0; j < nv && !did; j++) {
          const k = idx(i, j);
          if (!isFloor(cls[k]!)) continue;
          for (const di of [-1, 1]) {
            for (const dj of [-1, 1]) {
              if (did || !isZ(i + di, j) || !isZ(i, j + dj)) continue;
              const fl = (a: number, b: number) => a >= 0 && b >= 0 && a < nu && b < nv && isFloor(cls[idx(a, b)]!);
              // senkrechter Schenkel (Spalte i + di ab Zeile j weg von der Ecke), waagrechter (Zeile j + dj ab Spalte i weg)
              const vert: number[] = [], hor: number[] = [];
              for (let b = j; isZ(i + di, b) && fl(i, b); b -= dj) vert.push(idx(i + di, b));
              for (let a = i; isZ(a, j + dj) && fl(a, j); a -= di) hor.push(idx(a, j + dj));
              const len = (cs: number[], alongV: boolean) => cs.reduce((s0, c) => s0 + (alongV ? vs[(c % nv) + 1]! - vs[c % nv]! : us[Math.floor(c / nv) + 1]! - us[Math.floor(c / nv)]!), 0);
              const lv = len(vert, true), lh = len(hor, false);
              const cut = lv <= lh ? vert : hor;
              if (!cut.length || Math.min(lv, lh) > 3) continue;
              for (const c of cut) cls[c] = Cls.Drive;
              did = true;
            }
          }
        }
      if (!did) break;
    }
  }
  // Umrisse: Zone samt der Hindernisse (Kern, Rampe, außen), genau geschnitten
  const toWmp = (m: MultiPolygon): MultiPolygon => m.map((pg) => pg.map((r) => r.map(([x, y]) => { const q = rotate({ x, y }, frame); return [q.x, q.y]; }))) as MultiPolygon;
  const zSet = traceCells(grid, (i, j) => { const c = cls[idx(i, j)]!; return c === Cls.Zone || c === Cls.Core || c === Cls.Ramp || c === Cls.Out; });
  let zone = toWmp(ringsToMP(zSet));
  zone = clipOp('intersection', zone, mpOf([inp.outline]));
  zone = clipOp('difference', zone, mpOf([...inp.cores, ...(inp.ramp ? [inp.ramp] : []), ...inp.spots]));
  const floorMP = clipOp('intersection', toWmp(ringsToMP(traceCells(grid, (i, j) => isFloor(cls[idx(i, j)]!)))), mpOf([inp.outline]));
  const zones = zone.filter((pg) => mpArea([pg]) >= 0.05).map((pg) => ensureCCW(openR(pg[0] as P[])));
  // Fahrweg des Fahrzeugs (Boden um die halbe Gassenbreite verkleinert, erreichte Mitten) zur Darstellung
  const swF = seed >= 0 ? swept() : null;
  const reachMP = swF ? clipOp('intersection', toWmp(ringsToMP(traceCells(grid, (i, j) => swF[idx(i, j)] === 1))), mpOf([inp.outline])) : [];
  return { grid, floor: outerRings(floorMP), zones, mouth: mouthW, reach: outerRings(reachMP), vehicleR: VEH_R, blockers: [...blockers], reachOk, unreached: () => {
    if (seed < 0) return [];
    const r = reachedLanes(reachSet());
    if (W2) for (const n of reachedLanes(reachSet(W2))) r.add(n);
    return S.map((_, n) => n).filter((n) => !r.has(n));
  } };
}

/** Weltkoordinaten eines Rasterrechtecks */
export const gridRectW = (g: ZoneGrid, i0: number, i1: number, j0: number, j1: number): V[] => rectW(g.frame, g.us[i0]!, g.us[i1 + 1]!, g.vs[j0]!, g.vs[j1 + 1]!);

/** Zelle (Index) unter einem Weltpunkt, -1 außerhalb des Rasters */
export function cellAt(g: ZoneGrid, p: V): number {
  const q = rotate(p, -g.frame);
  const find = (xs: number[], x: number) => {
    if (x < xs[0]! || x > xs[xs.length - 1]!) return -1;
    let lo = 0, hi = xs.length - 2;
    while (lo < hi) {
      const m = (lo + hi + 1) >> 1;
      if (xs[m]! <= x) lo = m;
      else hi = m - 1;
    }
    return lo;
  };
  const i = find(g.us, q.x), j = find(g.vs, q.y);
  return i < 0 || j < 0 ? -1 : i * g.nv + j;
}
/** Mittelpunkt einer Zelle (Welt) */
/** Zellmitten je Raster (Welt), einmal gerechnet – dieselben Werte wie rotate() je Aufruf (Performance 09.12.2026) */
const midsOf = new WeakMap<ZoneGrid, Float64Array>();
export const cellMid = (g: ZoneGrid, k: number): V => {
  let m = midsOf.get(g);
  if (!m) {
    m = new Float64Array(g.nu * g.nv * 2);
    for (let i = 0; i < g.nu; i++)
      for (let j = 0; j < g.nv; j++) {
        const q = rotate({ x: (g.us[i]! + g.us[i + 1]!) / 2, y: (g.vs[j]! + g.vs[j + 1]!) / 2 }, g.frame);
        m[(i * g.nv + j) * 2] = q.x;
        m[(i * g.nv + j) * 2 + 1] = q.y;
      }
    midsOf.set(g, m);
  }
  return { x: m[k * 2]!, y: m[k * 2 + 1]! };
};
export const cellArea = (g: ZoneGrid, k: number): number => {
  const i = Math.floor(k / g.nv), j = k % g.nv;
  return (g.us[i + 1]! - g.us[i]!) * (g.vs[j + 1]! - g.vs[j]!);
};
/** Nachbarzellen (4) mit der Länge der gemeinsamen Kante */
export function neighbours(g: ZoneGrid, k: number): [number, number][] {
  const i = Math.floor(k / g.nv), j = k % g.nv;
  const out: [number, number][] = [];
  const w = g.us[i + 1]! - g.us[i]!, h = g.vs[j + 1]! - g.vs[j]!;
  if (i > 0) out.push([k - g.nv, h]);
  if (i + 1 < g.nu) out.push([k + g.nv, h]);
  if (j > 0) out.push([k - 1, w]);
  if (j + 1 < g.nv) out.push([k + 1, w]);
  return out;
}

export interface GBlock {
  i0: number;
  i1: number;
  j0: number;
  j1: number;
  /** Zonenzellen des Blocks */
  cells: number[];
  /** Saumzellen (außen, Kern, Rampe), die das Rechteck mitnimmt – genau abgeschnitten */
  extra: number[];
  area: number;
}

/**
 * Zonenzellen (`free`) in Rechtecke des Rasters zerlegen, gierig das größte zuerst (Fläche der Zonenzellen); `wild` Zellen (Saum an
 * schrägen Wänden und gedrehten Kernen) dürfen mit hinein, sie werden später genau abgeschnitten.
 *
 * Schnell und ergebnisgleich mit rectBlocksRef (Performance 09.12.2026): ein Rechteck liegt immer ganz in einer Zusammenhangskomponente
 * der freien Zellen, und das Histogramm einer Komponente hängt nur von ihren eigenen Zellen ab. Das größte Rechteck wird daher je
 * Komponente einmal gesucht und nur für die Komponente neu, in die das gewählte Rechteck schneidet. Gleichstand wie im vollen Durchlauf:
 * das zuerst gefundene (Zeile i, dann Spalte j des Abräumens) gewinnt.
 */
export function rectBlocks(g: ZoneGrid, free: Uint8Array, wild: Uint8Array): GBlock[] {
  for (let k = 0; k < wild.length; k++) if (wild[k]) return rectBlocksAll(g, free, wild);
  return rectBlocksMemo(g, free);
}

/**
 * Zonenzellen als Rechtecke in einem Durchgang (Performance 11.12.2026): Läufe je Rasterstreifen, gleiche Läufe benachbarter Streifen
 * zusammengefasst. Für inp.farOf zählt nur die Fläche der Zone (Hindernisse im Erreichbarkeitsraster) – die gierige Zerlegung in
 * größte Rechtecke (rectBlocks) war dort zu teuer (Fall 11 des Korpus: ein Fünftel der Zeit)
 */
export function runRects(g: ZoneGrid, free: Uint8Array): { i0: number; i1: number; j0: number; j1: number }[] {
  const { nu, nv } = g;
  const at = (i: number, j: number) => free[i * nv + j]!;
  const out: { i0: number; i1: number; j0: number; j1: number }[] = [];
  let open = new Map<number, { i0: number; j0: number; j1: number }>();
  for (let i = 0; i <= nu; i++) {
    const next = new Map<number, { i0: number; j0: number; j1: number }>();
    if (i < nu)
      for (let j = 0; j < nv; ) {
        if (!at(i, j)) { j++; continue; }
        let e = j;
        while (e + 1 < nv && at(i, e + 1)) e++;
        const key = j * (nv + 1) + e;
        const prev = open.get(key);
        next.set(key, prev ?? { i0: i, j0: j, j1: e });
        if (prev) open.delete(key);
        j = e + 1;
      }
    for (const r of open.values()) out.push({ i0: r.i0, i1: i - 1, j0: r.j0, j1: r.j1 });
    open = next;
  }
  return out;
}

/** nur die Lage der Rechtecke von rectBlocks (ohne Saumzellen; Zellen und Fläche bleiben leer) */
export const rectBoxes = (g: ZoneGrid, free: Uint8Array): GBlock[] => rectBlocksMemo(g, free, true);

/**
 * Größtes Rechteck je Komponente, gemerkt (Performance 11.12.2026: in Fall 11 des Korpus 11 114 Aufrufe, 52 s; 97,5 % der Komponenten
 * kamen schon einmal genau so vor). Die Rechtecke einer Komponente hängen nur von ihren eigenen Zellen ab (siehe rectBlocksAll); die
 * Folge je Komponente wird gemerkt und die Folgen nach derselben Regel gemischt (größte Fläche, bei Gleichstand der kleinere Schlüssel) –
 * Ergebnis wie rectBlocksAll. Ein Treffer gilt nur bei Zelle für Zelle gleicher Komponente. Nur ohne Saumzellen (`wild`).
 */
interface RBest { i0: number; i1: number; j0: number; j1: number; a: number; key: number }
const rbMemo = new Map<string, { cells: Int32Array; seq: RBest[] }[]>();
let rbMemoN = 0;
const RB_MEMO_MAX = 6_000_000;
const rbSig = new WeakMap<ZoneGrid, number>();
/** Rasterlage → kurze Nummer (der Schlüssel je Komponente bleibt kurz) */
const rbSigIds = new Map<string, number>();
let rbSigNext = 0;
function rectBlocksMemo(g: ZoneGrid, free: Uint8Array, boxesOnly = false): GBlock[] {
  const { nu, nv, us, vs } = g;
  const N = nu * nv;
  let sig = rbSig.get(g);
  if (sig === undefined) {
    const s = `${nu},${nv}|${us.join(',')}|${vs.join(',')}`;
    sig = rbSigIds.get(s);
    // Nummern werden nie wiederverwendet (ein geleerter Speicher führt nur zu neuen Nummern)
    if (sig === undefined) { if (rbSigIds.size > 10000) rbSigIds.clear(); sig = ++rbSigNext; rbSigIds.set(s, sig); }
    rbSig.set(g, sig);
  }
  const compOf = new Int32Array(N).fill(-1);
  const used = new Uint8Array(N);
  const hgt = new Float64Array(nv + 1), cnt = new Int32Array(nv + 1);
  const st = new Int32Array(nv + 2);
  interface Comp { cells: number[]; ci0: number; ci1: number; cj0: number; cj1: number; best: RBest | null }
  const comps: (Comp | null)[] = [];
  const okAt = (k: number) => !used[k] && free[k];
  // wie in rectBlocksAll
  const bestOf = (id: number, c: Comp): RBest | null => {
    let best: RBest | null = null;
    const { ci0, ci1, cj0, cj1 } = c;
    for (let j = cj0; j <= cj1; j++) { hgt[j] = 0; cnt[j] = 0; }
    for (let i = ci0; i <= ci1; i++) {
      const du = us[i + 1]! - us[i]!;
      for (let j = cj0; j <= cj1; j++) {
        if (compOf[i * nv + j] === id) { hgt[j] += du; cnt[j]++; } else { hgt[j] = 0; cnt[j] = 0; }
      }
      let sp = 0;
      for (let j = cj0; j <= cj1 + 1; j++) {
        const cur = j <= cj1 ? hgt[j]! : 0;
        while (sp && hgt[st[sp - 1]!]! >= cur) {
          const top = st[--sp]!;
          const H = hgt[top]!;
          const lo = sp ? st[sp - 1]! + 1 : cj0;
          const W = vs[j]! - vs[lo]!;
          if (H > 0 && H * W > (best?.a ?? 0)) best = { i0: i - cnt[top]! + 1, i1: i, j0: lo, j1: j - 1, a: H * W, key: i * (nv + 2) + j };
        }
        if (j <= cj1) st[sp++] = j;
      }
    }
    return best;
  };
  /** neue Komponenten aus den Zellen von `cand`; ihre Nummern */
  const flood = (cand: Iterable<number>, withBest: boolean): number[] => {
    const ids: number[] = [];
    for (const k0 of cand) {
      if (compOf[k0]! >= 0 || !okAt(k0)) continue;
      const id = comps.length;
      const cells = [k0];
      compOf[k0] = id;
      let ci0 = nu, ci1 = -1, cj0 = nv, cj1 = -1;
      for (let t = 0; t < cells.length; t++) {
        const k = cells[t]!;
        const i = Math.floor(k / nv), j = k - i * nv;
        if (i < ci0) ci0 = i;
        if (i > ci1) ci1 = i;
        if (j < cj0) cj0 = j;
        if (j > cj1) cj1 = j;
        if (i > 0 && compOf[k - nv]! < 0 && okAt(k - nv)) { compOf[k - nv] = id; cells.push(k - nv); }
        if (i + 1 < nu && compOf[k + nv]! < 0 && okAt(k + nv)) { compOf[k + nv] = id; cells.push(k + nv); }
        if (j > 0 && compOf[k - 1]! < 0 && okAt(k - 1)) { compOf[k - 1] = id; cells.push(k - 1); }
        if (j + 1 < nv && compOf[k + 1]! < 0 && okAt(k + 1)) { compOf[k + 1] = id; cells.push(k + 1); }
      }
      const c: Comp = { cells, ci0, ci1, cj0, cj1, best: null };
      comps.push(c);
      if (withBest) c.best = bestOf(id, c);
      ids.push(id);
    }
    return ids;
  };
  /** gierige Folge einer Komponente (rectBlocksAll auf ihre Zellen beschränkt) */
  const seqOf = (id0: number): RBest[] => {
    const c0 = comps[id0]!;
    c0.best = bestOf(id0, c0);
    const fam = [id0];
    const seq: RBest[] = [];
    for (;;) {
      let bi = -1;
      let best: RBest | null = null;
      for (const n of fam) {
        const b = comps[n]?.best;
        if (b && (!best || b.a > best.a || (b.a === best.a && b.key < best.key))) { best = b; bi = n; }
      }
      if (!best) break;
      seq.push(best);
      for (let i = best.i0; i <= best.i1; i++) for (let j = best.j0; j <= best.j1; j++) used[i * nv + j] = 1;
      const hitC = comps[bi]!;
      comps[bi] = null;
      for (const k of hitC.cells) compOf[k] = -1;
      fam.push(...flood(hitC.cells, true));
    }
    return seq;
  };
  const all: number[] = [];
  for (let k = 0; k < N; k++) if (free[k]) all.push(k);
  if (!all.length) return [];
  const roots = flood(all, false);
  const seqs: RBest[][] = [];
  for (const id of roots) {
    const cells = comps[id]!.cells;
    let h1 = 0x811c9dc5, h2 = 7;
    for (const k of cells) { h1 = Math.imul(h1 ^ k, 0x01000193); h2 = (Math.imul(h2, 31) + k) | 0; }
    const key = `${sig}|${cells.length}:${h1}:${h2}`;
    const list = rbMemo.get(key);
    let hit: RBest[] | null = null;
    if (list) for (const e of list) if (e.cells.length === cells.length && e.cells.every((v, i) => v === cells[i])) { hit = e.seq; break; }
    if (hit) {
      // die Zellen dieser Komponente sind damit verbraucht
      for (const k of cells) used[k] = 1;
      seqs.push(hit);
      continue;
    }
    const seq = seqOf(id);
    const ent = { cells: Int32Array.from(cells), seq };
    if (list) list.push(ent);
    else rbMemo.set(key, [ent]);
    rbMemoN += cells.length;
    while (rbMemoN > RB_MEMO_MAX && rbMemo.size > 1) {
      const k0 = rbMemo.keys().next().value!;
      for (const e of rbMemo.get(k0)!) rbMemoN -= e.cells.length;
      rbMemo.delete(k0);
    }
    seqs.push(seq);
  }
  // mischen wie die Auswahl über alle Komponenten in rectBlocksAll (höchstens 4000 Rechtecke)
  const out: GBlock[] = [];
  const pos = seqs.map(() => 0);
  for (let iter = 0; iter < 4000; iter++) {
    let bi = -1;
    let best: RBest | null = null;
    for (let n = 0; n < seqs.length; n++) {
      const b = seqs[n]![pos[n]!];
      if (b && (!best || b.a > best.a || (b.a === best.a && b.key < best.key))) { best = b; bi = n; }
    }
    if (!best) break;
    pos[bi]!++;
    if (boxesOnly) { out.push({ i0: best.i0, i1: best.i1, j0: best.j0, j1: best.j1, cells: [], extra: [], area: 0 }); continue; }
    const cells: number[] = [];
    let area = 0;
    for (let i = best.i0; i <= best.i1; i++)
      for (let j = best.j0; j <= best.j1; j++) {
        const k = i * nv + j;
        cells.push(k);
        area += cellArea(g, k);
      }
    out.push({ i0: best.i0, i1: best.i1, j0: best.j0, j1: best.j1, cells, extra: [], area });
  }
  return out;
}

function rectBlocksAll(g: ZoneGrid, free: Uint8Array, wild: Uint8Array): GBlock[] {
  const { nu, nv, us, vs } = g;
  const N = nu * nv;
  const used = new Uint8Array(N);
  const okAt = (k: number) => !used[k] && (free[k] || wild[k]);
  const out: GBlock[] = [];
  let left = 0;
  for (let k = 0; k < free.length; k++) if (free[k]) left++;
  if (!left) return out;
  /** Komponente je Zelle (-1 = keine) */
  const compOf = new Int32Array(N).fill(-1);
  interface Best { i0: number; i1: number; j0: number; j1: number; a: number; key: number }
  interface Comp { cells: number[]; ci0: number; ci1: number; cj0: number; cj1: number; best: Best | null }
  const comps: (Comp | null)[] = [];
  const hgt = new Float64Array(nv + 1), cnt = new Int32Array(nv + 1);
  const st = new Int32Array(nv + 2);
  /** größtes Rechteck einer Komponente – derselbe Histogrammdurchlauf wie rectBlocksRef, nur über ihr Begrenzungsrechteck */
  const bestOf = (id: number, c: Comp): Best | null => {
    let best: Best | null = null;
    const { ci0, ci1, cj0, cj1 } = c;
    for (let j = cj0; j <= cj1; j++) { hgt[j] = 0; cnt[j] = 0; }
    for (let i = ci0; i <= ci1; i++) {
      const du = us[i + 1]! - us[i]!;
      for (let j = cj0; j <= cj1; j++) {
        if (compOf[i * nv + j] === id) { hgt[j] += du; cnt[j]++; } else { hgt[j] = 0; cnt[j] = 0; }
      }
      let sp = 0;
      for (let j = cj0; j <= cj1 + 1; j++) {
        const cur = j <= cj1 ? hgt[j]! : 0;
        while (sp && hgt[st[sp - 1]!]! >= cur) {
          const top = st[--sp]!;
          const H = hgt[top]!;
          const lo = sp ? st[sp - 1]! + 1 : cj0;
          const W = vs[j]! - vs[lo]!;
          if (H > 0 && H * W > (best?.a ?? 0)) best = { i0: i - cnt[top]! + 1, i1: i, j0: lo, j1: j - 1, a: H * W, key: i * (nv + 2) + j };
        }
        if (j <= cj1) st[sp++] = j;
      }
    }
    return best;
  };
  /** neue Komponenten aus den freien Zellen von `cand` (noch ohne Komponente) */
  const flood = (cand: Iterable<number>) => {
    for (const k0 of cand) {
      if (compOf[k0]! >= 0 || !okAt(k0)) continue;
      const id = comps.length;
      const cells = [k0];
      compOf[k0] = id;
      let ci0 = nu, ci1 = -1, cj0 = nv, cj1 = -1;
      for (let t = 0; t < cells.length; t++) {
        const k = cells[t]!;
        const i = Math.floor(k / nv), j = k - i * nv;
        if (i < ci0) ci0 = i;
        if (i > ci1) ci1 = i;
        if (j < cj0) cj0 = j;
        if (j > cj1) cj1 = j;
        if (i > 0 && compOf[k - nv]! < 0 && okAt(k - nv)) { compOf[k - nv] = id; cells.push(k - nv); }
        if (i + 1 < nu && compOf[k + nv]! < 0 && okAt(k + nv)) { compOf[k + nv] = id; cells.push(k + nv); }
        if (j > 0 && compOf[k - 1]! < 0 && okAt(k - 1)) { compOf[k - 1] = id; cells.push(k - 1); }
        if (j + 1 < nv && compOf[k + 1]! < 0 && okAt(k + 1)) { compOf[k + 1] = id; cells.push(k + 1); }
      }
      const c: Comp = { cells, ci0, ci1, cj0, cj1, best: null };
      comps.push(c);
      c.best = bestOf(id, c);
    }
  };
  const all: number[] = [];
  for (let k = 0; k < N; k++) if (free[k] || wild[k]) all.push(k);
  flood(all);
  for (let iter = 0; left > 0 && iter < 4000; iter++) {
    let bi = -1;
    let best: Best | null = null;
    for (let n = 0; n < comps.length; n++) {
      const b = comps[n]?.best;
      if (b && (!best || b.a > best.a || (b.a === best.a && b.key < best.key))) { best = b; bi = n; }
    }
    if (!best) break;
    const cells: number[] = [], extra: number[] = [];
    let area = 0;
    for (let i = best.i0; i <= best.i1; i++)
      for (let j = best.j0; j <= best.j1; j++) {
        const k = i * nv + j;
        if (free[k]) { cells.push(k); area += cellArea(g, k); left--; } else extra.push(k);
        used[k] = 1;
      }
    if (cells.length) out.push({ i0: best.i0, i1: best.i1, j0: best.j0, j1: best.j1, cells, extra, area });
    // die getroffene Komponente zerfällt in neue (nur sie)
    const hitC = comps[bi]!;
    comps[bi] = null;
    for (const k of hitC.cells) compOf[k] = -1;
    flood(hitC.cells);
  }
  return out;
}

/** Bezugsfassung von rectBlocks (voller Histogrammdurchlauf je Rechteck), nur für den Gleichheitstest */
export function rectBlocksRef(g: ZoneGrid, free: Uint8Array, wild: Uint8Array): GBlock[] {
  const { nu, nv, us, vs } = g;
  const used = new Uint8Array(nu * nv);
  const ok = (k: number) => !used[k] && (free[k] || wild[k]);
  const out: GBlock[] = [];
  let left = 0;
  for (let k = 0; k < free.length; k++) if (free[k]) left++;
  const hgt = new Float64Array(nv), cnt = new Int32Array(nv);
  for (let iter = 0; left > 0 && iter < 4000; iter++) {
    let best: { i0: number; i1: number; j0: number; j1: number; a: number } | null = null;
    // Histogramm über i (Spalten), Höhe in u-Richtung: Zeilen j, Breite in v
    hgt.fill(0);
    cnt.fill(0);
    for (let i = 0; i < nu; i++) {
      for (let j = 0; j < nv; j++) {
        const k = i * nv + j;
        if (ok(k)) { hgt[j] += us[i + 1]! - us[i]!; cnt[j]++; } else { hgt[j] = 0; cnt[j] = 0; }
      }
      const st: number[] = [];
      for (let j = 0; j <= nv; j++) {
        const cur = j < nv ? hgt[j]! : 0;
        let start = j;
        while (st.length && hgt[st[st.length - 1]!]! >= cur) {
          const top = st.pop()!;
          const H = hgt[top]!;
          const lo = st.length ? st[st.length - 1]! + 1 : 0;
          const W = vs[j]! - vs[lo]!;
          if (H > 0 && H * W > (best?.a ?? 0)) best = { i0: i - cnt[top]! + 1, i1: i, j0: lo, j1: j - 1, a: H * W };
          start = top;
        }
        void start;
        st.push(j);
      }
    }
    if (!best) break;
    const cells: number[] = [], extra: number[] = [];
    let area = 0;
    for (let i = best.i0; i <= best.i1; i++)
      for (let j = best.j0; j <= best.j1; j++) {
        const k = i * nv + j;
        if (free[k]) { cells.push(k); area += cellArea(g, k); left--; } else extra.push(k);
        used[k] = 1;
      }
    if (cells.length) out.push({ i0: best.i0, i1: best.i1, j0: best.j0, j1: best.j1, cells, extra, area });
  }
  return out;
}

/**
 * Umriss einer Zellmenge (Welt), genau geschnitten: ∩ Umriss − Hindernisse. Mehrere Teile: der größte (die übrigen sind Splitter am
 * Rand der Hindernisse).
 */
export function cellsPolygon(g: ZoneGrid, cells: Iterable<number>, outline: V[], minus: V[][]): V[] | null {
  const set = new Set(cells);
  const rings = traceCells(g, (i, j) => set.has(i * g.nv + j));
  let mp = ringsToMP(rings).map((pg) => pg.map((r) => r.map(([x, y]) => { const q = rotate({ x, y }, g.frame); return [q.x, q.y]; }))) as MultiPolygon;
  mp = clipOp('intersection', mp, mpOf([outline]));
  // einzeln abziehen (nur, was sich überschneiden kann): ein Fehler der Bibliothek trifft so nur ein Teil
  const bb = (pts: number[][]) => [Math.min(...pts.map((p) => p[0]!)), Math.min(...pts.map((p) => p[1]!)), Math.max(...pts.map((p) => p[0]!)), Math.max(...pts.map((p) => p[1]!))];
  for (const q of minus) {
    if (!mp.length) break;
    const a = bb(mp.flatMap((pg) => pg[0] as number[][])), b = bb(q.map((v) => [v.x, v.y]));
    if (a[0]! > b[2]! || b[0]! > a[2]! || a[1]! > b[3]! || b[1]! > a[3]!) continue;
    mp = clipOp('difference', mp, mpOf([q]));
  }
  let best: V[] | null = null, ba = 0;
  for (const pg0 of mp) {
    // ein Loch (Kern, Schleuse, um die die Zone ganz herumläuft) kann ein Raumumriss nicht tragen: ein schmaler Schnitt (10 cm) vom Loch
    // zum Rand auf dem kürzesten Weg im Raster öffnet es – sonst nähme der Außenring das Loch mit
    let pg: Polygon = pg0;
    for (let guard = 0; guard < 6 && pg.length > 1; guard++) {
      const hole = openR(pg[1] as P[]);
      const c = hole.reduce((a, v) => ({ x: a.x + v.x / hole.length, y: a.y + v.y / hole.length }), { x: 0, y: 0 });
      const outer = openR(pg[0] as P[]);
      let cut: V[] | null = null, cl = Infinity;
      for (const ang of [0, 90, 180, 270]) {
        const d = rotate({ x: 1, y: 0 }, g.frame + ang), nn = { x: -d.y, y: d.x };
        // Austritt aus dem Loch und Eintritt in den Außenrand längs des Strahls
        const hits = (r: V[]) => r.map((a, i) => { const b = r[(i + 1) % r.length]!; const ex = b.x - a.x, ey = b.y - a.y, den = d.x * ey - d.y * ex; if (Math.abs(den) < 1e-12) return Infinity; const t = ((a.x - c.x) * ey - (a.y - c.y) * ex) / den, u = ((a.x - c.x) * d.y - (a.y - c.y) * d.x) / den; return t > 0 && u >= 0 && u <= 1 ? t : Infinity; });
        const tH = Math.max(...hits(hole).filter(Number.isFinite), 0), tO = Math.min(...hits(outer));
        if (!Number.isFinite(tO) || tO - tH >= cl) continue;
        cl = tO - tH;
        const L = tO + 0.2, w = 0.05;
        cut = [{ x: c.x - nn.x * w, y: c.y - nn.y * w }, { x: c.x + d.x * L - nn.x * w, y: c.y + d.y * L - nn.y * w }, { x: c.x + d.x * L + nn.x * w, y: c.y + d.y * L + nn.y * w }, { x: c.x + nn.x * w, y: c.y + nn.y * w }];
      }
      if (!cut) break;
      const parts = clipOp('difference', [pg], mpOf([cut]));
      const big = [...parts].sort((x, y) => mpArea([y]) - mpArea([x]))[0];
      if (!big || big.length >= pg.length) break;
      pg = big;
    }
    const r = openR(pg[0] as P[]);
    const a = mpArea([pg]);
    if (a > ba) { ba = a; best = ensureCCW(r); }
  }
  return best;
}
