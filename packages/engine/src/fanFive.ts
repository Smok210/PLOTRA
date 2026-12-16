/**
 * Fünfspänner im Fünfeck (Nutzer 15.12.2026, Darmstadt Bezirk 5: „versuche es mit fünf Wohnungen und bau den Kern entsprechend dafür
 * um“). Die Kreuzteilung legte bei Fünfecken ab Ø 30 m eine Spitze mitten auf die Fassade einer Wohnung – die Wohnung wurde fast ein
 * Dreieck, die Rechteckplatte des Grundrisses ragte Meter über die Schräge, kein Grundriss hielt (Fünfeck Ø 30 m: 2 von 5 Blöcken).
 *
 * Aufbau um den rechteckigen Kern (Windmühlen-Kern, Treppe und Aufzug; Kernrahmen [0, w] × [0, h]), alle Trennwände rechtwinklig zum Kern:
 *  - S: Streifen vor der unteren Kernseite zwischen den verlängerten Kernflanken x = 0 und x = w (Tür in der unteren Kernseite);
 *  - SW / SO: an den Kernflanken unterhalb der Trennwand y = c bzw. y = c2 (Windmühlen-Arm, Tür in der Flanke);
 *  - NW / NO: um die oberen Kernecken, getrennt durch x = d über dem Kern (Kreuz-Arm, Tür an der Ecke).
 * Gesucht werden Kern (Bauart, Größe, Lage), Drehung, Mitte und die Lagen c, c2, d. Wertung wie die Kreuzteilung (Trennwand senkrecht
 * zur Fassade, nahe der Kantenmitte, nicht auf einer Ecke, gleichmäßige Flächen) und dazu: jede Wohnung hat genau eine Fünfeckspitze.
 */
import { add, centroid, cleanPolygon, clipPolygon, dist, distToPolygonBoundary, ensureCCW, mul, pointInPolygon, polygonArea, signedArea, sub, type V } from './geometry.js';
import { coreParams, DOOR_MIN, DOOR_ZONE, pinwheelCores, transformCore, type CoreDoor, type PinwheelCoreLayout } from './pinwheelCore.js';
import { FAN_MIN_FACADE, FAN_NET_RATIO, PINWHEEL_MAX_NET, typeForArea, type FanDivision, type FanUnit } from './fan.js';

/** kleinste Wohnfläche einer Wohnung im Fünfspänner (m²); der Streifen darf kleiner sein (1 Zi) */
const FIVE_MIN_NET = 50;
const FIVE_STRIP_MIN_NET = 36;
/** Kern hält so viel Abstand zur Fassade (m) */
const CORE_CLEAR = 4;
/** Raster der Trennwandlagen am Kern (m) */
const STEP = 0.25;
/** Breite des Streifens = Länge der Kernseite: zwei Räume an der Stirnfassade (Nutzer 15.12.2026: 6 m planten keine 2 Zi) */
const STRIP_MIN_W = 7.5;
const STRIP_MAX_W = 10;

const W_CORE = 0.25;
const W_PERP = 1.2; // je Grad: Trennwände rechtwinklig auf die Außenwand (Nutzer 15.12.2026) gehen vor
const W_MID = 4;
const W_VERTEX = 8;
const W_SPREAD = 10;
const W_SPIKE = 6; // je Wohnung mit mehr oder weniger als einer Fünfeckspitze
const W_BIG = 0.5;
const BIG_NET = 100;
const W_DOOR = 1; // je m Abweichung der Tür von der Mitte ihres Kernstücks

const dot = (a: V, b: V) => a.x * b.x + a.y * b.y;

/** Fünfeck: genau fünf Ecken mit merklichem Knick (Innenwinkel < 170°), konvex */
export function fivePoints(poly: V[]): V[] | null {
  const P = ensureCCW(cleanPolygon(poly));
  const n = P.length;
  const pts: V[] = [];
  for (let i = 0; i < n; i++) {
    const a = P[(i - 1 + n) % n]!;
    const v = P[i]!;
    const b = P[(i + 1) % n]!;
    const cr = (v.x - a.x) * (b.y - v.y) - (v.y - a.y) * (b.x - v.x);
    if (cr < -1e-6) return null; // nicht konvex
    const t = Math.atan2(Math.abs(cr), dot(sub(v, a), sub(b, v))) * (180 / Math.PI);
    if (t > 10) pts.push(v);
  }
  return pts.length === 5 ? pts : null;
}

function rayHit(P: V[], p: V, d: V): { q: V; edge: number; t: number } | null {
  let best: { q: V; edge: number; t: number; s: number } | null = null;
  for (let i = 0; i < P.length; i++) {
    const a = P[i]!;
    const b = P[(i + 1) % P.length]!;
    const e = sub(b, a);
    const den = d.x * e.y - d.y * e.x;
    if (Math.abs(den) < 1e-12) continue;
    const w = sub(a, p);
    const s = (w.x * e.y - w.y * e.x) / den;
    const u = (w.x * d.y - w.y * d.x) / den;
    if (s > 1e-9 && u >= -1e-9 && u <= 1 + 1e-9 && (!best || s < best.s)) best = { q: add(p, mul(d, s)), edge: i, t: u, s };
  }
  return best ? { q: best.q, edge: best.edge, t: best.t } : null;
}

/** freie Vorraum-Stücke einer Seite im Bereich [lo, hi]: Tür (höchstens DOOR_ZONE) so nah an der Mitte des Bereichs wie möglich */
function doorIn(contacts: CoreDoor[], side: number, lo: number, hi: number): { a: number; b: number; dev: number } | null {
  let pick: { a: number; b: number; dev: number } | null = null;
  const mid = (lo + hi) / 2;
  for (const d of contacts) {
    if (d.side !== side) continue;
    const a = Math.max(d.a, lo + 0.1);
    const b = Math.min(d.b, hi - 0.1);
    if (b - a < DOOR_MIN - 1e-6) continue;
    const L = Math.min(DOOR_ZONE, b - a);
    const m = Math.max(a + L / 2, Math.min(b - L / 2, mid));
    const dev = Math.abs(m - mid);
    if (!pick || dev < pick.dev) pick = { a: m - L / 2, b: m + L / 2, dev };
  }
  return pick;
}

interface Frame5 { c: V; u: V; v: V; lay: PinwheelCoreLayout }

/** Kernrahmen → Welt: (x, y) ∈ [0, w] × [0, h] */
const W = (f: Frame5, x: number, y: number): V => add(f.c, add(mul(f.u, x - f.lay.w / 2), mul(f.v, y - f.lay.h / 2)));

const R3 = (x: number) => Math.round(x * 1000) / 1000;

function facadeOf(ring: V[], isWall: (p: V, q: V) => boolean): number {
  let s = 0;
  for (let i = 0; i < ring.length; i++) {
    const p = ring[i]!;
    const q = ring[(i + 1) % ring.length]!;
    if (!isWall(p, q)) s += dist(p, q);
  }
  return s;
}

/** Fünfspänner für ein konvexes Fünfeck; null, wenn keine Lage passt */
export function fiveDivision(poly: V[], pole: V, mix: { name: string; percentage: number }[], floorHeights?: number[]): FanDivision | null {
  const spikes = fivePoints(poly);
  if (!spikes) return null;
  const P = ensureCCW(cleanPolygon(poly));
  const params = coreParams(floorHeights ?? []);
  // Kern für fünf Türen: länglich, die lange Seite trägt den Streifen (mindestens STRIP_MIN_W breit, Tür in der Mitte – Treppe und Aufzug an
  // den Enden, Vorraum dazwischen); eine Lage je Symmetrie, die das erfüllt
  const lays: PinwheelCoreLayout[] = [];
  for (const core0 of [...pinwheelCores(params, { slack: 30, max: 400 }), ...pinwheelCores(params, { mode: 'cross', slack: 30, max: 400 })])
    for (let k = 0; k < 8; k++) {
      const lay = transformCore(core0, k);
      if (lay.w < STRIP_MIN_W || lay.w > STRIP_MAX_W) continue;
      const dS = doorIn(lay.contacts, 0, 0, lay.w);
      if (!dS || dS.dev > 0.6) continue;
      lays.push(lay);
    }
  // je Größe und Bauart höchstens ein paar Lagen (Rechenzeit): die kleinsten Kerne zuerst
  lays.sort((a, b) => a.w * a.h - b.w * b.h);
  const cores = lays.slice(0, 48);
  if (!cores.length) return null;
  // Drehungen: Kantenrichtungen (und die Senkrechten darauf), je mit vier Lagen des Streifens (Vielfache von 90°)
  const rots: number[] = [];
  for (let i = 0; i < P.length; i++) {
    const a = P[i]!;
    const b = P[(i + 1) % P.length]!;
    if (dist(a, b) < 1.5) continue;
    const base = Math.atan2(b.y - a.y, b.x - a.x);
    for (let k = 0; k < 4; k++) {
      const r = base + (k * Math.PI) / 2;
      const rn = ((r % (2 * Math.PI)) + 2 * Math.PI) % (2 * Math.PI);
      if (!rots.some((x) => Math.abs(x - rn) < 0.01 || Math.abs(Math.abs(x - rn) - 2 * Math.PI) < 0.01)) rots.push(rn);
    }
  }
  // Kern mittig: im Schwerpunkt des Fünfecks (Nutzer 15.12.2026: „Der Kern sitzt nicht mittig“) – nur kleine Verschiebungen fürs Raster
  void pole;
  const centers = [centroid(P)];
  let best: { div: FanDivision; score: number } | null = null;
  const tryAt = (f: Frame5) => {
    const r = evaluate(P, spikes, f, mix);
    if (r && (!best || r.score < best.score - 1e-9)) best = r;
  };
  for (const lay of cores)
    for (const rot of rots)
      for (const c of centers) tryAt({ c, u: { x: Math.cos(rot), y: Math.sin(rot) }, v: { x: -Math.sin(rot), y: Math.cos(rot) }, lay });
  // Kern längs der Achsen verschieben, wenn die Flächen ungleich sind
  const b0 = best as { div: FanDivision; score: number } | null;
  if (b0) {
    const u = norm2(sub(b0.div.core[1]!, b0.div.core[0]!));
    const v = { x: -u.y, y: u.x };
    const lay = (b0.div as FanDivision & { _lay?: PinwheelCoreLayout })._lay!;
    const c = b0.div.center;
    for (const dx of [-0.5, 0, 0.5]) for (const dy of [-0.5, 0, 0.5]) if (dx || dy) tryAt({ c: add(c, add(mul(u, dx), mul(v, dy))), u, v, lay });
  }
  const out = best as { div: FanDivision; score: number } | null;
  if (!out) return null;
  const { _lay, ...div } = out.div as FanDivision & { _lay?: PinwheelCoreLayout };
  void _lay;
  return div;
}

const norm2 = (a: V): V => {
  const l = Math.hypot(a.x, a.y) || 1;
  return { x: a.x / l, y: a.y / l };
};

/** Trennwand: am Kern p0 in Richtung d, gerade bis zur Fassade oder nach `s` Metern abgeknickt, dann senkrecht auf eine Fassadenkante */
interface Wall { pts: V[]; edge: number; t: number; ws: number }

/** Knick: höchstens so viel Grad, gerades Stück am Kern mindestens/höchstens (m), Knick so weit von der Fassade */
const BEND_MAX = 50;
const BEND_S = [1, 1.75, 2.5, 3.5, 4.5];
const BEND_CLEAR = 2.5;
const W_BEND = 2; // je Knick
const W_BEND_DEG = 0.12; // je Grad Knick

function wallCands(P: V[], p0: V, d: V): Wall[] {
  const out: Wall[] = [];
  const hit = rayHit(P, p0, d);
  if (!hit) return out;
  const sc = (edge: number, t: number, dev: number) => {
    const a = P[edge]!;
    const L = dist(a, P[(edge + 1) % P.length]!);
    return W_PERP * dev + W_MID * Math.abs(t - 0.5) + (Math.min(t, 1 - t) * L < 0.8 ? W_VERTEX : 0);
  };
  {
    const e = sub(P[(hit.edge + 1) % P.length]!, P[hit.edge]!);
    const dev = (Math.asin(Math.min(1, Math.abs(dot(d, e)) / Math.hypot(e.x, e.y))) * 180) / Math.PI;
    out.push({ pts: [p0, hit.q], edge: hit.edge, t: hit.t, ws: sc(hit.edge, hit.t, dev) });
    if (dev < 2) return out;
  }
  // abgeknickt: nach s Metern senkrecht auf eine Kante, deren äußere Normale höchstens BEND_MAX von d abweicht
  for (let i = 0; i < P.length; i++) {
    const a = P[i]!;
    const e = sub(P[(i + 1) % P.length]!, a);
    const L = Math.hypot(e.x, e.y);
    if (L < 3) continue;
    const n = { x: e.y / L, y: -e.x / L }; // P gegen den Uhrzeigersinn: rechts = außen
    const ang = (Math.acos(Math.max(-1, Math.min(1, dot(n, d)))) * 180) / Math.PI;
    if (ang < 2 || ang > BEND_MAX) continue;
    for (const s of BEND_S) {
      const B = add(p0, mul(d, s));
      if (!pointInPolygon(B, P) || distToPolygonBoundary(B, P) < BEND_CLEAR) continue;
      const h = rayHit(P, B, n);
      if (!h || h.edge !== i || h.t < 0.05 || h.t > 0.95) continue;
      out.push({ pts: [p0, B, h.q], edge: i, t: h.t, ws: sc(i, h.t, 0) + W_BEND + W_BEND_DEG * ang });
    }
  }
  return out;
}

/** Fassade gegen den Uhrzeigersinn von (Kante e0, t0) bis (e1, t1), ohne die Endpunkte */
function facadeWalk(P: V[], e0: number, t0: number, e1: number, t1: number): V[] {
  const out: V[] = [];
  if (e0 === e1 && t1 >= t0) return out;
  let i = (e0 + 1) % P.length;
  for (let k = 0; k <= P.length; k++) {
    out.push(P[i]!);
    if (i === e1) break;
    i = (i + 1) % P.length;
  }
  return out;
}

function segX(a: V, b: V, c: V, d: V): boolean {
  const o = (p: V, q: V, r: V) => (q.x - p.x) * (r.y - p.y) - (q.y - p.y) * (r.x - p.x);
  const d1 = o(a, b, c), d2 = o(a, b, d), d3 = o(c, d, a), d4 = o(c, d, b);
  return ((d1 > 1e-6 && d2 < -1e-6) || (d1 < -1e-6 && d2 > 1e-6)) && ((d3 > 1e-6 && d4 < -1e-6) || (d3 < -1e-6 && d4 > 1e-6));
}

function evaluate(P: V[], spikes: V[], f: Frame5, mix: { name: string; percentage: number }[]): { div: FanDivision; score: number } | null {
  const { lay, u, v } = f;
  const w = lay.w;
  const h = lay.h;
  const core = [W(f, 0, 0), W(f, w, 0), W(f, w, h), W(f, 0, h)];
  if (!core.every((q) => pointInPolygon(q, P) && distToPolygonBoundary(q, P) >= CORE_CLEAR)) return null;
  const C = lay.contacts;
  const doorS = doorIn(C, 0, 0, w);
  if (!doorS) return null;
  const best3 = <T extends Wall>(xs: T[], k = 3): T[] => xs.sort((a, b) => a.ws - b.ws).slice(0, k);
  // Streifen S: Trennwände an den unteren Kernecken nach unten
  const wA = best3(wallCands(P, W(f, 0, 0), mul(v, -1)));
  const wB = best3(wallCands(P, W(f, w, 0), mul(v, -1)));
  if (!wA.length || !wB.length) return null;
  const score0 = W_CORE * w * h + W_DOOR * doorS.dev;
  const cand = (len: number) => {
    const out: number[] = [];
    for (let t = DOOR_MIN + 0.2; t <= len - DOOR_MIN - 0.2 + 1e-9; t += STEP) out.push(Math.round(t * 1000) / 1000);
    return out;
  };
  const left = best3(cand(h).flatMap((c) => {
    const dSW = doorIn(C, 3, 0, c);
    if (!dSW) return [];
    return wallCands(P, W(f, 0, c), mul(u, -1)).map((wl) => ({ ...wl, ws: wl.ws + W_DOOR * dSW.dev, c, dSW }));
  }), 4);
  const right = best3(cand(h).flatMap((c) => {
    const dSE = doorIn(C, 1, 0, c);
    if (!dSE) return [];
    return wallCands(P, W(f, w, c), u).map((wl) => ({ ...wl, ws: wl.ws + W_DOOR * dSE.dev, c, dSE }));
  }), 4);
  const top = best3(cand(w).flatMap((d) => wallCands(P, W(f, d, h), v).map((wl) => ({ ...wl, d }))), 4);
  if (!left.length || !right.length || !top.length) return null;
  const total = Math.abs(signedArea(P)) - w * h;
  let best: { div: FanDivision; score: number } | null = null;
  // Ring zwischen zwei Wänden (gegen den Uhrzeigersinn um den Kern): Wand i hinaus, Fassade, Wand j zurück, Kernecken dazwischen
  const ring = (wi: Wall, wj: Wall, coreMid: V[]) => cleanPolygon([...wi.pts, ...facadeWalk(P, wi.edge, wi.t, wj.edge, wj.t), ...wj.pts.slice().reverse(), ...coreMid]);
  for (const A of wA)
    for (const B of wB)
      for (const L of left)
        for (const Rr of right)
          for (const T of top) {
            const dNWx = doorIn(C, 3, L.c, h);
            const dNWy = doorIn(C, 2, 0, T.d);
            const dNEy = doorIn(C, 2, T.d, w);
            const dNEx = doorIn(C, 1, Rr.c, h);
            if ((!dNWx && !dNWy) || (!dNEx && !dNEy)) continue;
            // Wände dürfen sich nicht kreuzen
            const ws = [A, B, Rr, T, L];
            let cross = false;
            for (let i = 0; i < ws.length && !cross; i++)
              for (let j = i + 1; j < ws.length && !cross; j++)
                for (let a = 0; a + 1 < ws[i]!.pts.length && !cross; a++)
                  for (let b = 0; b + 1 < ws[j]!.pts.length && !cross; b++) cross = segX(ws[i]!.pts[a]!, ws[i]!.pts[a + 1]!, ws[j]!.pts[b]!, ws[j]!.pts[b + 1]!);
            if (cross) continue;
            const rings = {
              S: ring(A, B, []),
              SE: ring(B, Rr, []),
              NE: ring(Rr, T, [W(f, w, h)]),
              NW: ring(T, L, [W(f, 0, h)]),
              SW: ring(L, A, []),
            };
            if (Object.values(rings).some((r) => r.length < 3 || signedArea(r) <= 0)) continue;
            const areas = Object.fromEntries(Object.entries(rings).map(([k, r]) => [k, signedArea(r)])) as Record<keyof typeof rings, number>;
            if (Math.abs(Object.values(areas).reduce((s, x) => s + x, 0) - total) > 0.5) continue;
            const nets = Object.fromEntries(Object.entries(areas).map(([k, a]) => [k, a * FAN_NET_RATIO])) as Record<keyof typeof rings, number>;
            if (nets.S < FIVE_STRIP_MIN_NET || [nets.SW, nets.SE, nets.NW, nets.NE].some((n) => n < FIVE_MIN_NET) || Object.values(nets).some((n) => n > PINWHEEL_MAX_NET)) continue;
            // jede Wohnung eine Spitze (nicht auf einer Trennwand)
            const ends = ws.map((x) => x.pts[x.pts.length - 1]!);
            let spikePen = 0;
            for (const r of Object.values(rings)) {
              const n = spikes.filter((s) => r.some((q) => dist(q, s) < 1e-3) && !ends.some((e) => dist(e, s) < 0.3)).length;
              spikePen += Math.abs(n - 1);
            }
            const vals = Object.values(areas);
            const mean = vals.reduce((s, x) => s + x, 0) / vals.length;
            const spread = (Math.max(...vals) - Math.min(...vals)) / mean;
            let sc = score0 + A.ws + B.ws + L.ws + Rr.ws + T.ws + W_SPIKE * spikePen + W_SPREAD * spread;
            for (const n of Object.values(nets)) sc += W_BIG * Math.max(0, n - BIG_NET);
            const nw = [dNWx && { edge: 'x' as const, d: dNWx }, dNWy && { edge: 'y' as const, d: dNWy }].filter(Boolean) as { edge: 'x' | 'y'; d: { a: number; b: number; dev: number } }[];
            const ne = [dNEy && { edge: 'y' as const, d: dNEy }, dNEx && { edge: 'x' as const, d: dNEx }].filter(Boolean) as { edge: 'x' | 'y'; d: { a: number; b: number; dev: number } }[];
            sc += W_DOOR * Math.min(...nw.map((x) => x.d.dev)) + W_DOOR * Math.min(...ne.map((x) => x.d.dev));
            if (best && sc >= best.score - 1e-9) continue;
            const bent = (x: Wall): [V, V][] => (x.pts.length > 2 ? [[x.pts[1]!, x.pts[2]!]] : []);
            const party = { S: [...bent(A), ...bent(B)], SE: [...bent(B), ...bent(Rr)], NE: [...bent(Rr), ...bent(T)], NW: [...bent(T), ...bent(L)], SW: [...bent(L), ...bent(A)] };
            best = { div: build(f, rings, areas, nets, mix, { c: L.c, c2: Rr.c, d: T.d, dS: doorS, dSW: L.dSW, dSE: Rr.dSE, nw, ne }, P, party), score: sc };
          }
  return best;
}

interface Picks {
  c: number;
  c2: number;
  d: number;
  dS: { a: number; b: number };
  dSW: { a: number; b: number };
  dSE: { a: number; b: number };
  nw: { edge: 'x' | 'y'; d: { a: number; b: number; dev: number } }[];
  ne: { edge: 'x' | 'y'; d: { a: number; b: number; dev: number } }[];
}

function build(f: Frame5, rings: Record<'S' | 'SW' | 'SE' | 'NW' | 'NE', V[]>, areas: Record<string, number>, nets: Record<string, number>, mix: { name: string; percentage: number }[], p: Picks, P: V[], party: Record<'S' | 'SW' | 'SE' | 'NW' | 'NE', [V, V][]>): FanDivision & { _lay: PinwheelCoreLayout } {
  const { lay, u, v } = f;
  const w = lay.w;
  const h = lay.h;
  const neg = (a: V) => mul(a, -1);
  // Fassade: Kanten des Rings auf dem Umriss
  const onP = (q: V) => distToPolygonBoundary(q, P) < 1e-3;
  const unit = (key: keyof typeof rings, arm: NonNullable<FanUnit['arm']>, _loc: unknown): FanUnit => {
    const ring = rings[key];
    const facade = facadeOf(ring, (a, b) => !(onP(a) && onP(b) && onP(mul(add(a, b), 0.5))));
    const pt = party[key];
    return { polygon: ensureCCW(ring), unitType: typeForArea(nets[key]!, mix), grossArea: Math.round(areas[key]! * 10) / 10, netArea: Math.round(nets[key]! * 10) / 10, facade: Math.round(facade * 10) / 10, arm: pt.length ? { ...arm, party: pt } : arm };
  };
  const frameLoc = (o: V, ex: V, ey: V) => (q: V) => ({ x: dot(sub(q, o), ex), y: dot(sub(q, o), ey) });
  // S: Ursprung untere linke Kernecke, ex längs der unteren Kernseite, ey vom Kern weg; rechts (x = w) Trennwand
  const oS = W(f, 0, 0);
  const S = unit('S', { origin: oS, ex: u, ey: neg(v), coreLen: R3(w), coreDepth: R3(h), entry: [R3(p.dS.a), R3(p.dS.b)], rightWall: true }, frameLoc(oS, u, neg(v)));
  // SW: Ursprung (0, c), ex nach unten längs der Flanke, ey nach links; Tür t = c − y
  const oSW = W(f, 0, p.c);
  const SW = unit('SW', { origin: oSW, ex: neg(v), ey: neg(u), coreLen: R3(p.c), coreDepth: R3(w), entry: [R3(p.c - p.dSW.b), R3(p.c - p.dSW.a)] }, frameLoc(oSW, neg(v), neg(u)));
  const oSE = W(f, w, p.c2);
  const SE = unit('SE', { origin: oSE, ex: neg(v), ey: u, coreLen: R3(p.c2), coreDepth: R3(w), entry: [R3(p.c2 - p.dSE.b), R3(p.c2 - p.dSE.a)] }, frameLoc(oSE, neg(v), u));
  // NW: Ursprung (d, c), ex nach links, ey nach oben; Kerbe [0, d] × [0, h − c]; Tür 'y' auf der oberen Kernseite (t = d − x), 'x' auf
  // der linken Flanke (t = y − c)
  const oNW = W(f, p.d, p.c);
  const nwDoors = p.nw.map((x) => (x.edge === 'y' ? { edge: 'y' as const, t0: R3(p.d - x.d.b), t1: R3(p.d - x.d.a) } : { edge: 'x' as const, t0: R3(x.d.a - p.c), t1: R3(x.d.b - p.c) })).sort((a, b) => a.t0 - b.t0);
  const nwSorted = p.nw.slice().sort((a, b) => a.d.dev - b.d.dev).map((x) => nwDoors.find((y) => y.edge === x.edge)!);
  const NW = unit('NW', { origin: oNW, ex: neg(u), ey: v, coreLen: R3(p.d), coreDepth: R3(h - p.c), corner: true, entryEdge: nwSorted[0]!.edge, entry: [nwSorted[0]!.t0, nwSorted[0]!.t1], entries: nwSorted }, frameLoc(oNW, neg(u), v));
  // NO: Ursprung (d, c2), ex nach rechts, ey nach oben; Kerbe [0, w − d] × [0, h − c2]; Tür 'y' oben (t = x − d), 'x' rechte Flanke (t = y − c2)
  const oNE = W(f, p.d, p.c2);
  const neDoors = p.ne.map((x) => (x.edge === 'y' ? { edge: 'y' as const, t0: R3(x.d.a - p.d), t1: R3(x.d.b - p.d) } : { edge: 'x' as const, t0: R3(x.d.a - p.c2), t1: R3(x.d.b - p.c2) }));
  const neSorted = p.ne.slice().sort((a, b) => a.d.dev - b.d.dev).map((x) => neDoors.find((y) => y.edge === x.edge)!);
  const NE = unit('NE', { origin: oNE, ex: u, ey: v, coreLen: R3(w - p.d), coreDepth: R3(h - p.c2), corner: true, entryEdge: neSorted[0]!.edge, entry: [neSorted[0]!.t0, neSorted[0]!.t1], entries: neSorted }, frameLoc(oNE, u, v));
  const L = (q: { x: number; y: number }): V => W(f, q.x, q.y);
  const coreLayout = {
    kind: lay.kind,
    stair: lay.stair.map(L),
    lift: [{ x: lay.lift.x0, y: lay.lift.y0 }, { x: lay.lift.x1, y: lay.lift.y0 }, { x: lay.lift.x1, y: lay.lift.y1 }, { x: lay.lift.x0, y: lay.lift.y1 }].map(L),
    liftDoor: [L(lay.liftDoor[0]), L(lay.liftDoor[1])] as [V, V],
    treads: lay.treads.map(([a, b]) => [L(a), L(b)] as [V, V]),
  };
  const core = [W(f, 0, 0), W(f, w, 0), W(f, w, h), W(f, 0, h)];
  // Reihenfolge im Umlauf: S, SO, NO, NW, SW
  return { core, units: [S, SE, NE, NW, SW], center: f.c, layout: 'cross', coreLayout, _lay: lay };
}
