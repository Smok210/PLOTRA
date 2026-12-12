// Wegenetz aus Wunschlinien (Nutzer 12.12.2026, Dok. 120): statt eines Wegs rings um die Häuser entsteht das Netz aus
// den Wegen, die Bewohner wirklich gehen – Haustür → Straße, Straße → Straße quer übers Grundstück, Haustür → Hofplatz.
// Jeder Weg sucht die billigste Führung: neuer Boden kostet 1 je Meter, ein schon gelegter Weg nur ρ. Damit bündeln sich
// die Wege von selbst (Helbing u. a. 1997: Trampelpfade als „Netz des kleinsten Umwegs“). ρ ist zugleich der Umweg, den
// jemand in Kauf nimmt (Weglänge ≤ direkt / ρ; 0,77 ≙ 30 %), und der Winkel, in dem ein Weg in einen anderen mündet
// (cos θ = ρ; 0,77 ≙ 40°). Reine Funktion, kein Zufall: gleiche Lage ergibt gleiche Wege.
import { Clipper, EndType, FillRule, JoinType, type PathD, type PathsD } from 'clipper2-ts';
import type { Point2 } from '../types';

export interface NetworkDoor {
  /** Tür auf der Fassade */
  door: Point2;
  /** Ende des Stichs vor der Tür (Grünstreifen + halbe Wegbreite vor der Fassade) */
  out: Point2;
  /** Punkt auf der Straßenkante, wenn der Stich geradeaus und frei zur Straße kommt */
  gate: Point2 | null;
}
export interface NetworkInput {
  plot: Point2[];
  /** Gebäude (vereinigt) */
  buildings: PathsD;
  /** Flächen ohne Wege (Parks) */
  blocked: PathsD;
  doors: NetworkDoor[];
  /** Grundstückskanten an einer Straße */
  streets: [Point2, Point2][];
  fringe: number;
  /** Breite der Hauptwege (Tür → Straße, Durchwegung) */
  main: number;
  /** Breite der Nebenwege (zum Hofplatz, zu den übrigen Straßen) */
  side: number;
}
export interface NetworkSegment {
  a: Point2;
  b: Point2;
  width: number;
  /** wie viele Wunschlinien hier laufen (gewichtet) */
  use: number;
}
export interface NetworkResult {
  paved: PathsD;
  segments: NetworkSegment[];
  places: { c: Point2; r: number }[];
}

/** Umwegbereitschaft je Art des Wegs: täglicher Weg zur Straße, Durchwegung, Hofplatz, übrige Straßen */
const RHO = { street: 0.77, through: 0.7, place: 0.6, other: 0.55 };
/** einen neuen Zugang an der Straße öffnen kostet so viel wie diese Meter Weg: Zugänge werden geteilt */
const GATE_COST = 8;
/** Hofplatz erst ab diesem freien Radius (m); Platzradius 3–5 m */
const PLACE_FREE = 9;
const PLACE_EDGE = 0.6;
/** Zwickel zwischen zwei Wegen bis zu dieser Weite ausrunden (m) */
const FILLET = 1.5;
/** Stützpunkte auf gelegten Wegen (m): dort können spätere Wege einmünden */
const SAMPLE = 2.5;
/** mögliche Zugänge an der Straße (m) */
const GATE_STEP = 3;

const PREC = 3;
const toPath = (r: Point2[]): PathD => r.map((p) => ({ x: p.x, y: p.y }));
const union = (a: PathsD) => Clipper.unionD(a, [], FillRule.NonZero, PREC);
const diff = (a: PathsD, b: PathsD) => (a.length && b.length ? Clipper.differenceD(a, b, FillRule.NonZero, PREC) : a);
const round = (a: PathsD, d: number) => (a.length ? Clipper.inflatePathsD(a, d, JoinType.Round, EndType.Polygon, 2, PREC, 0.08) : []);
const dist = (a: Point2, b: Point2) => Math.hypot(a.x - b.x, a.y - b.y);

function closestOnSegment(p: Point2, a: Point2, b: Point2): Point2 {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const l2 = dx * dx + dy * dy;
  const t = l2 > 0 ? Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / l2)) : 0;
  return { x: a.x + t * dx, y: a.y + t * dy };
}

/** begehbare Fläche als Kantenliste: Sichtprüfung und Punkt-in-Fläche (gerade/ungerade über alle Ringe) */
class Domain {
  private e: Float64Array;
  private n: number;
  constructor(paths: PathsD) {
    let n = 0;
    for (const p of paths) n += p.length;
    this.e = new Float64Array(n * 4);
    let k = 0;
    for (const p of paths)
      for (let i = 0; i < p.length; i++) {
        const a = p[i];
        const b = p[(i + 1) % p.length];
        this.e[k++] = a.x;
        this.e[k++] = a.y;
        this.e[k++] = b.x;
        this.e[k++] = b.y;
      }
    this.n = n;
  }
  inside(p: Point2): boolean {
    let c = false;
    const e = this.e;
    for (let i = 0; i < this.n * 4; i += 4) {
      const ay = e[i + 1], by = e[i + 3];
      if (ay > p.y !== by > p.y && p.x < ((e[i + 2] - e[i]) * (p.y - ay)) / (by - ay) + e[i]) c = !c;
    }
    return c;
  }
  /** Abstand zum Rand */
  clearance(p: Point2): number {
    let d = Infinity;
    const e = this.e;
    for (let i = 0; i < this.n * 4; i += 4) {
      const q = closestOnSegment(p, { x: e[i], y: e[i + 1] }, { x: e[i + 2], y: e[i + 3] });
      d = Math.min(d, dist(p, q));
    }
    return d;
  }
  /** Strecke p–q liegt ganz in der Fläche */
  sees(p: Point2, q: Point2): boolean {
    const e = this.e;
    const minX = Math.min(p.x, q.x), maxX = Math.max(p.x, q.x), minY = Math.min(p.y, q.y), maxY = Math.max(p.y, q.y);
    const dx = q.x - p.x, dy = q.y - p.y;
    for (let i = 0; i < this.n * 4; i += 4) {
      const ax = e[i], ay = e[i + 1], bx = e[i + 2], by = e[i + 3];
      if ((ax < minX && bx < minX) || (ax > maxX && bx > maxX) || (ay < minY && by < minY) || (ay > maxY && by > maxY)) continue;
      const d1 = dx * (ay - p.y) - dy * (ax - p.x);
      const d2 = dx * (by - p.y) - dy * (bx - p.x);
      if (d1 > 0 === d2 > 0) continue;
      const ex = bx - ax, ey = by - ay;
      const d3 = ex * (p.y - ay) - ey * (p.x - ax);
      const d4 = ex * (q.y - ay) - ey * (q.x - ax);
      if (d3 > 0 !== d4 > 0) return false;
    }
    return this.inside({ x: (p.x + q.x) / 2, y: (p.y + q.y) / 2 });
  }
}

interface Edge {
  to: number;
  len: number;
  /** gelegter Weg: Nutzung und ob ein Hauptweg darüber läuft; `pub` = Gehweg an der Straße (kein eigener Belag) */
  trail: { use: number; main: boolean; pub?: boolean } | null;
}

class Graph {
  pts: Point2[] = [];
  adj: Edge[][] = [];
  /** Zugänge an der Straße: Wege enden dort, weiter geht es nur über den Gehweg */
  gate = new Set<number>();
  usedGate = new Set<number>();
  constructor(private dom: Domain) {}
  /** Gehweg zwischen zwei Zugängen */
  sidewalk(a: number, b: number, len: number) {
    for (const [u, v] of [[a, b], [b, a]] as const) {
      this.adj[u] = this.adj[u].filter((e) => e.to !== v);
      this.adj[u].push({ to: v, len, trail: { use: 0, main: false, pub: true } });
    }
  }
  /** Knoten mit Sichtkanten zu allen bisherigen */
  add(p: Point2): number {
    const i = this.pts.length;
    this.pts.push(p);
    this.adj.push([]);
    for (let j = 0; j < i; j++) {
      const q = this.pts[j];
      if (this.dom.sees(p, q)) {
        const len = dist(p, q);
        this.adj[i].push({ to: j, len, trail: null });
        this.adj[j].push({ to: i, len, trail: null });
      }
    }
    return i;
  }
  private edge(a: number, b: number): Edge | undefined {
    return this.adj[a].find((e) => e.to === b);
  }
  /** Weg a–b legen (oder verstärken) */
  pave(a: number, b: number, use: number, main: boolean) {
    for (const [u, v] of [[a, b], [b, a]] as const) {
      let e = this.edge(u, v);
      if (!e) {
        e = { to: v, len: dist(this.pts[u], this.pts[v]), trail: null };
        this.adj[u].push(e);
      }
      if (e.trail) {
        e.trail.use += use;
        e.trail.main ||= main;
      } else e.trail = { use, main };
    }
  }
  /** billigste Führung von `from` zu einem der Ziele; gelegte Wege kosten ρ je Meter */
  route(from: number, targets: Set<number>, rho: number): { path: number[]; cost: number; len: number } | null {
    const n = this.pts.length;
    // letzter Platz: gedachtes Ziel hinter allen Zielen (ein noch nicht geöffneter Zugang kostet GATE_COST)
    const SINK = n;
    const cost = new Float64Array(n + 1).fill(Infinity);
    const prev = new Int32Array(n + 1).fill(-1);
    const done = new Uint8Array(n + 1);
    cost[from] = 0;
    for (;;) {
      let u = -1;
      let best = Infinity;
      for (let i = 0; i <= n; i++)
        if (!done[i] && cost[i] < best) {
          best = cost[i];
          u = i;
        }
      if (u < 0) return null;
      if (u === SINK) {
        u = prev[SINK];
        best = cost[u];
        const path = [u];
        let len = 0;
        for (let v = u; prev[v] >= 0; v = prev[v]) {
          len += dist(this.pts[v], this.pts[prev[v]]);
          path.push(prev[v]);
        }
        return { path: path.reverse(), cost: best, len };
      }
      done[u] = 1;
      if (targets.has(u) && u !== from) {
        const c = best + (this.gate.has(u) && !this.usedGate.has(u) ? GATE_COST : 0);
        if (c < cost[SINK]) {
          cost[SINK] = c;
          prev[SINK] = u;
        }
      }
      const uGate = this.gate.has(u);
      for (const e of this.adj[u]) {
        // wer an der Straße angekommen ist, bleibt auf dem Gehweg: kein Abkürzen über die Grundstücksecke
        if (uGate && !e.trail?.pub && (u !== from || this.gate.has(e.to))) continue;
        const c = best + e.len * (e.trail ? rho : 1);
        if (c < cost[e.to] - 1e-9) {
          cost[e.to] = c;
          prev[e.to] = u;
        }
      }
    }
  }
  /** Führung als Weg legen: neue Strecken bekommen Stützpunkte, an denen spätere Wege einmünden können */
  lay(path: number[], use: number, main: boolean) {
    for (let k = 1; k < path.length; k++) {
      const a = path[k - 1];
      const b = path[k];
      const e = this.edge(a, b);
      if (e?.trail?.pub) continue;
      if (this.gate.has(a) !== this.gate.has(b)) this.usedGate.add(this.gate.has(a) ? a : b);
      if (e?.trail) {
        this.pave(a, b, use, main);
        continue;
      }
      const pa = this.pts[a];
      const pb = this.pts[b];
      const n = Math.max(1, Math.round(dist(pa, pb) / SAMPLE));
      let last = a;
      for (let i = 1; i < n; i++) {
        const s = this.add({ x: pa.x + ((pb.x - pa.x) * i) / n, y: pa.y + ((pb.y - pa.y) * i) / n });
        this.pave(last, s, use, main);
        last = s;
      }
      this.pave(last, b, use, main);
    }
  }
}

/** Mitte des größten freien Kreises (Raster 2 m) */
function heart(dom: Domain, plot: Point2[], doors: Point2[]): { c: Point2; r: number } | null {
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const p of plot) {
    minX = Math.min(minX, p.x); minY = Math.min(minY, p.y); maxX = Math.max(maxX, p.x); maxY = Math.max(maxY, p.y);
  }
  const step = Math.max(2, Math.sqrt(((maxX - minX) * (maxY - minY)) / 4000));
  const all: { c: Point2; r: number }[] = [];
  let rMax = 0;
  for (let y = minY + step / 2; y < maxY; y += step)
    for (let x = minX + step / 2; x < maxX; x += step) {
      const c = { x, y };
      if (!dom.inside(c)) continue;
      const r = dom.clearance(c);
      all.push({ c, r });
      rMax = Math.max(rMax, r);
    }
  if (rMax < PLACE_FREE) return null;
  // nicht in die Mitte: der Platz rückt nach Norden (Sonne von Süden, der Rasen bleibt am Stück), solange dort noch
  // PLACE_EDGE des größten Kreises frei ist – aber nicht weiter von den Haustüren weg, als er dabei an Sonne gewinnt
  const need = Math.max(PLACE_FREE * 0.75, rMax * PLACE_EDGE);
  let best: { c: Point2; r: number } | null = null;
  let bs = -Infinity;
  for (const a of all) {
    if (a.r < need) continue;
    const far = doors.reduce((sum, d) => sum + dist(a.c, d), 0) / Math.max(1, doors.length);
    const score = a.c.y * 0.6 - far + a.r * 1e-3;
    if (score > bs + 1e-9) {
      bs = score;
      best = a;
    }
  }
  return best;
}

export function pathNetwork(inp: NetworkInput): NetworkResult {
  const empty: NetworkResult = { paved: [], segments: [], places: [] };
  if (!inp.doors.length) return empty;
  const half = inp.main / 2;
  const plotPath: PathsD = [toPath(inp.plot)];
  // begehbar: Grundstück ohne Häuser samt Grünstreifen (Wegachse hält Grünstreifen + halbe Breite Abstand) und ohne Parks
  const keepOff = union([...round(inp.buildings, inp.fringe + half), ...round(inp.blocked, half)]);
  const free = Clipper.simplifyPathsD(diff(round(plotPath, -half), keepOff), 0.05, true);
  if (!free.length) return empty;
  // Prüffläche 5 cm größer: Punkte auf dem Rand (Türstiche, Hausecken) gelten als innen
  const dom = new Domain(round(free, 0.05));
  const g = new Graph(dom);

  // Knoten 1: Ecken, um die ein Weg knicken kann (einspringende Ecken der freien Fläche)
  for (const p of free)
    for (let i = 0; i < p.length; i++) {
      const a = p[(i + p.length - 1) % p.length], b = p[i], c = p[(i + 1) % p.length];
      if ((b.x - a.x) * (c.y - b.y) - (b.y - a.y) * (c.x - b.x) < -1e-9) g.add({ x: b.x, y: b.y });
    }
  // Knoten 2: Zugänge an der Straße, alle 3 m, je Straßenkante
  const inset = half + 0.02;
  const centre = inp.plot.reduce((s, p) => ({ x: s.x + p.x / inp.plot.length, y: s.y + p.y / inp.plot.length }), { x: 0, y: 0 });
  const gateOf = new Map<number, { edge: number; onStreet: Point2; t: number }>();
  const gates: Set<number>[] = inp.streets.map(() => new Set<number>());
  inp.streets.forEach(([a, b], ei) => {
    const L = dist(a, b);
    if (L < 1) return;
    const u = { x: (b.x - a.x) / L, y: (b.y - a.y) / L };
    let nrm = { x: -u.y, y: u.x };
    if ((centre.x - a.x) * nrm.x + (centre.y - a.y) * nrm.y < 0) nrm = { x: -nrm.x, y: -nrm.y };
    const n = Math.max(1, Math.round(L / GATE_STEP));
    for (let k = 0; k < n; k++) {
      const t = ((k + 0.5) / n) * L;
      const on = { x: a.x + u.x * t, y: a.y + u.y * t };
      const p = { x: on.x + nrm.x * inset, y: on.y + nrm.y * inset };
      if (!dom.inside(p)) continue;
      const id = g.add(p);
      gateOf.set(id, { edge: ei, onStreet: on, t });
      gates[ei].add(id);
      g.gate.add(id);
    }
  });
  const allGates = new Set<number>([...gateOf.keys()]);

  // Knoten 3: Türen. Der Stich geradeaus zur Straße (Haustür an der Straßenseite) ist schon ein Weg.
  const stubs: PathsD = [];
  const strip = (line: Point2[], w: number, end: EndType) => Clipper.inflatePathsD([toPath(line)], w / 2, JoinType.Round, end, 2, PREC, 0.08);
  const doorNodes: number[] = [];
  const direct = new Set<number>();
  for (const d of inp.doors) {
    stubs.push(...strip([d.door, d.out], inp.main, EndType.Butt));
    if (!dom.inside(d.out)) {
      // Stich endet nicht im Freien (enge Lage): bleibt ein Stich
      if (d.gate) stubs.push(...strip([d.out, d.gate], inp.main, EndType.Butt));
      continue;
    }
    const id = g.add(d.out);
    doorNodes.push(id);
    if (d.gate) {
      const L = dist(d.out, d.gate);
      const end = L > inset ? { x: d.gate.x + ((d.out.x - d.gate.x) * inset) / L, y: d.gate.y + ((d.out.y - d.gate.y) * inset) / L } : d.out;
      stubs.push(...strip([end, d.gate], inp.main, EndType.Butt));
      const gid = g.add(end);
      // gehört zur nächstgelegenen Straßenkante
      let ei = 0, ed = Infinity;
      inp.streets.forEach(([a, b], i) => {
        const dd = dist(d.gate!, closestOnSegment(d.gate!, a, b));
        if (dd < ed) {
          ed = dd;
          ei = i;
        }
      });
      gateOf.set(gid, { edge: ei, onStreet: d.gate, t: dist(inp.streets[ei][0], d.gate) });
      gates[ei]?.add(gid);
      allGates.add(gid);
      g.gate.add(gid);
      g.lay([id, gid], 3, true);
      direct.add(id);
    }
  }

  // Gehwege: Zugänge derselben Straßenkante der Reihe nach, über gemeinsame Ecken hinweg zur nächsten Straßenkante.
  // Wer die Straße erreicht hat, geht außen weiter; ein Weg übers Grundstück entsteht nur, wenn er das abkürzt.
  const order = gates.map((set, ei) => [...set].sort((x, y) => gateOf.get(x)!.t - gateOf.get(y)!.t));
  for (const o of order) for (let k = 1; k < o.length; k++) g.sidewalk(o[k - 1], o[k], dist(gateOf.get(o[k - 1])!.onStreet, gateOf.get(o[k])!.onStreet));
  for (let i = 0; i < order.length; i++)
    for (let j = i + 1; j < order.length; j++) {
      if (!order[i].length || !order[j].length) continue;
      for (const [pi, ai] of [[inp.streets[i][0], order[i][0]], [inp.streets[i][1], order[i][order[i].length - 1]]] as const)
        for (const [pj, aj] of [[inp.streets[j][0], order[j][0]], [inp.streets[j][1], order[j][order[j].length - 1]]] as const)
          if (dist(pi, pj) < 0.5) g.sidewalk(ai, aj, dist(gateOf.get(ai)!.onStreet, pi) + dist(pj, gateOf.get(aj)!.onStreet));
    }
  const usedGates = g.usedGate;
  const take = (r: { path: number[] } | null, use: number, main: boolean) => {
    if (r) g.lay(r.path, use, main);
  };
  /** Wege einer Art: erst die langen (sie werden die Rücken, an die sich die kurzen hängen) */
  const run = (jobs: { from: number; to: Set<number> }[], rho: number, use: number, main: boolean) => {
    const sized = jobs.map((j) => ({ j, len: g.route(j.from, j.to, 1)?.len ?? -1 })).filter((x) => x.len >= 0);
    sized.sort((a, b) => b.len - a.len);
    for (const { j } of sized) take(g.route(j.from, j.to, rho), use, main);
  };

  // A  Haustür → nächste Straße
  run(doorNodes.filter((d) => !direct.has(d)).map((from) => ({ from, to: allGates })), RHO.street, 3, true);

  // B  Durchwegung: Straße → Straße, je Paar nicht benachbarter Straßenkanten von Kantenmitte zu Kantenmitte. Der Gehweg
  //    außen herum zählt als gelegter Weg: quer übers Grundstück geht es nur, wenn das kürzer ist als ρ × außen herum.
  const mids = inp.streets.map(([a, b], ei) => {
    const L = dist(a, b);
    let best = -1, bd = Infinity;
    for (const id of gates[ei]) {
      const d = Math.abs(gateOf.get(id)!.t - L / 2);
      if (d < bd) {
        bd = d;
        best = id;
      }
    }
    return L >= 20 && bd < L / 4 ? best : -1;
  });
  const through: { from: number; to: Set<number> }[] = [];
  for (let i = 0; i < mids.length; i++)
    for (let j = i + 1; j < mids.length; j++) {
      if (mids[i] < 0 || mids[j] < 0) continue;
      const [a0, a1] = inp.streets[i];
      const [b0, b1] = inp.streets[j];
      if ([a0, a1].some((p) => [b0, b1].some((q) => dist(p, q) < 0.5))) continue;
      through.push({ from: mids[i], to: new Set([mids[j]]) });
    }
  run(through, RHO.through, 2, true);

  // C  Hofplatz: Mitte des größten freien Raums, Ziel aller Türen
  const places: { c: Point2; r: number }[] = [];
  const h = heart(dom, inp.plot, inp.doors.map((d) => d.out));
  if (h) {
    const id = g.add(h.c);
    const before = g.pts.length;
    run(doorNodes.map((from) => ({ from, to: new Set([id]) })), RHO.place, 1, false);
    if (g.adj[id].some((e) => e.trail) || g.pts.length > before) places.push({ c: h.c, r: Math.max(3, Math.min(5, h.r - 4)) });
  }

  // D  Haustür → jede weitere Straße (Nebenweg, großer Umweg zulässig)
  const others: { from: number; to: Set<number> }[] = [];
  for (const from of doorNodes) for (const set of gates) if (set.size) others.push({ from, to: set });
  run(others, RHO.other, 1, false);

  // Geometrie: Wege als Bänder mit runden Enden, Zugänge bis zur Straßenkante, Platz, Zwickel ausgerundet
  const segments: NetworkSegment[] = [];
  const bands: PathsD = [];
  g.adj.forEach((list, a) => {
    for (const e of list) {
      if (!e.trail || e.trail.pub || e.to < a) continue;
      const width = e.trail.main ? inp.main : inp.side;
      segments.push({ a: g.pts[a], b: g.pts[e.to], width, use: e.trail.use });
      bands.push(...strip([g.pts[a], g.pts[e.to]], width, EndType.Round));
    }
  });
  for (const id of usedGates) {
    const gt = gateOf.get(id)!;
    const p = g.pts[id];
    const L = dist(p, gt.onStreet) || 1;
    const past = { x: gt.onStreet.x + ((gt.onStreet.x - p.x) / L) * 0.3, y: gt.onStreet.y + ((gt.onStreet.y - p.y) / L) * 0.3 };
    const w = g.adj[id].some((e) => e.trail?.main && !e.trail.pub) ? inp.main : inp.side;
    bands.push(...strip([p, past], w, EndType.Butt));
  }
  for (const pl of places) bands.push(Clipper.ellipseD({ x: pl.c.x, y: pl.c.y }, pl.r, pl.r, 32));
  const net = round(round(union(bands), FILLET), -FILLET);
  const paved = Clipper.intersectD(diff(union([...net, ...stubs]), inp.buildings), plotPath, FillRule.NonZero, PREC);
  return { paved, segments, places };
}
