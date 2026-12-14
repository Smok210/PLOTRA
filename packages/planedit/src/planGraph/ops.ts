// Wandgraph (Dok. 57 E2): Grundoperationen auf dem Graphen. Alle verändern den übergebenen Graphen (Aufrufer arbeitet auf einer
// Kopie, cloneGraph) und geben null zurück, wenn die Operation hier nicht möglich ist.
//
//   node.move   Knoten verschieben; ein T-Knoten bleibt auf seiner durchlaufenden Wand. Wände am Knoten drehen bzw. strecken sich.
//   wall.add    Wand von a nach b (beliebiger Winkel); Enden fangen an Knoten bzw. an Wandachsen (T-Stoß), sonst freies Ende.
//   wall.remove Wand entfernen; Knoten ohne Wand entfallen.
//   wall.split  Wand an einem Punkt in zwei teilen (w12 → w12.1, w12.2).
//   chain.move  Kette gleichgerichteter Wände parallel verschieben (bisheriges „Wand verschieben“).
//
// Angeschlossene Wände folgen: Ein Knoten, der auf der Achse einer geänderten Wand lag (T-Stoß), wandert auf die neue Achse – längs
// seiner eigenen Wand (sie wird länger bzw. kürzer, ihr Winkel bleibt).

import { add, cross, dist, dot, lineX, mul, onSeg, segX, sub, unit, type Pt } from './geom.js';
import { addNode, hostOf, nodeNear, pruneNodes, wallAxis, wallsAt, type GWall, type GWallKind, type WallGraph } from './graph.js';
import { arrange, isSeam, type ArrEdge } from './faces.js';

const ON_AXIS_M = 0.002;
/**
 * Wandarten, die eine Operation nicht verändert (sie folgen nicht, Kettenenden gleiten auf ihnen). Ausnahme: eine verschobene Kette
 * derselben Art (Kernwand, 22.11.) – dort strecken bzw. kürzen sich die angrenzenden Kernwände (lockedFor)
 */
export const LOCKED: ReadonlySet<GWallKind> = new Set(['aussen', 'kern', 'schacht', 'bruestung']);
/** für eine Kette der Art `chainKind` gesperrt? */
const lockedFor = (chainKind: GWallKind, kind: GWallKind): boolean => LOCKED.has(kind) && !(kind === 'kern' && chainKind === 'kern');
/** kürzeste Wand (Achse), die eine Operation übrig lassen darf */
export const MIN_WALL_M = 0.05;

type Axes = Map<string, { A: Pt; B: Pt }>;

/**
 * Grund, warum die letzte Grundoperation nicht möglich war (Kennung für planGraph/reasons.ts): cross (kreuzt eine tragende oder
 * Außenwand), overlap (liegt auf einer Wand), flat (Anschluss unter MIN_JOINT_DEG), inwall (freies Ende in einer Wand), short (zu kurz),
 * slide (Anschluss gleitet über das Wandende), range (Kette hat keinen Halt), split (Teilungspunkt zu nah am Ende)
 */
export let opFailure: string | null = null;
const no = (why: string): false => { opFailure = why; return false; };
export function clearOpFailure(): void { opFailure = null; }
/** Grund wiederherstellen (planEdit.ts: Zwischenstand aus dem Speicher) */
export function restoreOpFailure(why: string | null): void { opFailure = why; }
const snapshot = (g: WallGraph): Axes => new Map([...g.walls.values()].map((w) => { const ax = wallAxis(g, w); return [w.id, { A: ax.A, B: ax.B }]; }));

/** Knoten, die im Inneren der (alten) Achse einer Wand liegen */
function nodesOnAxis(g: WallGraph, w: GWall, ax: { A: Pt; B: Pt }): string[] {
  const out: string[] = [];
  for (const n of g.nodes.values()) {
    if (n.id === w.a || n.id === w.b) continue;
    const l = onSeg(ax.A, ax.B, n.p);
    if (Math.abs(l.off) <= ON_AXIS_M && l.t > ON_AXIS_M && l.t < l.len - ON_AXIS_M) out.push(n.id);
  }
  return out;
}

/**
 * Angeschlossene Knoten nachführen: Wände, deren Achse sich gegenüber `before` geändert hat, nehmen ihre T-Knoten mit. Der Knoten
 * wandert längs seiner eigenen Wand auf die neue Achse (ohne nicht gleichgerichtete eigene Wand: Lot). Mehrere Runden, weil
 * nachgeführte Wände wiederum Anschlüsse haben können. `fixed`: Knoten, die die Operation selbst gesetzt hat.
 */
function follow(g: WallGraph, before: Axes, fixed: ReadonlySet<string>): void {
  const done = new Set<string>(fixed);
  for (let round = 0; round < 4; round++) {
    let moved = false;
    for (const w of g.walls.values()) {
      const old = before.get(w.id);
      if (!old) continue;
      const ax = wallAxis(g, w);
      if (dist(old.A, ax.A) < 1e-9 && dist(old.B, ax.B) < 1e-9) continue;
      for (const nid of nodesOnAxis(g, w, old)) {
        if (done.has(nid)) continue;
        const n = g.nodes.get(nid)!;
        let to: Pt | null = null;
        for (const x of wallsAt(g, nid)) {
          const far = g.nodes.get(x.a === nid ? x.b : x.a)!.p;
          const d = unit(sub(n.p, far));
          if (Math.abs(cross(d, ax.d)) < 0.2) continue;
          to = lineX(far, d, ax.A, ax.d);
          if (to) break;
        }
        if (!to) { const l = onSeg(ax.A, ax.B, n.p); to = add(ax.A, mul(ax.d, l.t)); }
        n.p = [to[0], to[1]];
        done.add(nid);
        moved = true;
      }
    }
    if (!moved) break;
    // nächste Runde: Bezug sind die Achsen nach dieser Runde für die eben nachgeführten Wände
  }
}

/** Knoten an derselben Stelle zusammenlegen (ein Kettenende kehrt auf seinen alten Knoten zurück, ein T-Knoten erreicht das Ende) */
export function weld(g: WallGraph, tol = 0.001): void {
  const list = [...g.nodes.values()];
  for (let i = 0; i < list.length; i++) {
    const a = list[i]!;
    if (!g.nodes.has(a.id)) continue;
    for (let j = i + 1; j < list.length; j++) {
      const b = list[j]!;
      if (!g.nodes.has(b.id) || dist(a.p, b.p) > tol) continue;
      for (const w of g.walls.values()) { if (w.a === b.id) w.a = a.id; if (w.b === b.id) w.b = a.id; }
      g.nodes.delete(b.id);
    }
  }
  for (const [id, w] of [...g.walls]) if (w.a === w.b) g.walls.delete(id);
}

/** keine Wand kürzer als MIN_WALL_M, kein Knoten doppelt */
function valid(g: WallGraph): boolean {
  weld(g);
  for (const w of g.walls.values()) if (wallAxis(g, w).len < MIN_WALL_M) return no('short');
  return true;
}

/** Knoten verschieben (T-Knoten bleiben auf ihrer durchlaufenden Wand) */
export function moveNode(g: WallGraph, nodeId: string, to: Pt): boolean {
  const n = g.nodes.get(nodeId);
  if (!n || !to.every(Number.isFinite)) return false;
  const before = snapshot(g);
  const host = hostOf(g, nodeId);
  let p = to;
  if (host) {
    const ax = wallAxis(g, host);
    const l = onSeg(ax.A, ax.B, to);
    if (l.t <= MIN_WALL_M || l.t >= l.len - MIN_WALL_M) return no('slide');
    p = add(ax.A, mul(ax.d, l.t));
  }
  n.p = [p[0], p[1]];
  follow(g, before, new Set([nodeId]));
  return valid(g);
}

/**
 * Ziel eines Knotens beim gemeinsamen Verschieben: ein T-Knoten auf einer Wand, die nicht ganz mitwandert, bleibt auf ihr – dort, wo
 * die verschobene Wand (anderes Ende unter den verschobenen Knoten, Richtung bleibt) ihre Achse schneidet, sonst das Lot. null, wenn
 * er dabei über das Ende der Trägerwand gleiten müsste. Ohne Trägerwand: `to`.
 */
export function slideOnHost(g: WallGraph, id: string, to: Pt, moves: ReadonlyMap<string, Pt>): Pt | null {
  const host = hostOf(g, id);
  if (!host || (moves.has(host.a) && moves.has(host.b))) return to;
  const ax = wallAxis(g, host);
  const at = g.nodes.get(id)!.p;
  let p: Pt | null = null;
  for (const w of wallsAt(g, id)) {
    const far = w.a === id ? w.b : w.a;
    const ft = moves.get(far);
    if (!ft) continue;
    const dir = unit(sub(at, g.nodes.get(far)!.p));
    if (Math.abs(cross(dir, ax.d)) < 0.2) continue;
    p = lineX(ft, dir, ax.A, ax.d);
    if (p) break;
  }
  const l = onSeg(ax.A, ax.B, p ?? to);
  if (l.t <= MIN_WALL_M || l.t >= l.len - MIN_WALL_M) return null;
  return add(ax.A, mul(ax.d, l.t));
}

/**
 * Mehrere Knoten zugleich verschieben (Mehrfachauswahl, planGraphOps.ts graphMoveNodes). Ein T-Knoten gleitet auf seiner
 * durchlaufenden Wand – außer diese wandert selbst ganz mit (beide Enden verschoben). Angeschlossene Knoten folgen (follow).
 */
export function moveNodes(g: WallGraph, moves: ReadonlyMap<string, Pt>): boolean {
  const before = snapshot(g);
  const targets = new Map<string, Pt>();
  for (const [id, to] of moves) {
    if (!g.nodes.has(id) || !to.every(Number.isFinite)) return no('invalid');
    const p = slideOnHost(g, id, to, moves);
    if (!p) return no('slide');
    targets.set(id, p);
  }
  for (const [id, p] of targets) g.nodes.get(id)!.p = [p[0], p[1]];
  follow(g, before, new Set(targets.keys()));
  return valid(g);
}

/**
 * Kette gleichgerichteter Wände (`ids`, auf einer Geraden) um `delta` längs `n` verschieben. Kettenenden:
 * - freies Ende: wandert mit;
 * - Ende an Wänden auf einer Geraden ℓ bzw. T-Stoß auf einer durchlaufenden Wand: wandert auf ℓ (die Wände dort strecken sich);
 * - Ende, an dem eine stehen bleibende gleichgerichtete Wand weiterläuft: neuer Knoten auf ℓ, die Querwand führt bis dorthin
 *   (wird nur verlängert, nie gekürzt) – es entsteht ein Versatz.
 */
export function moveChain(g: WallGraph, ids: readonly string[], n: Pt, delta: number): boolean {
  const chain = ids.map((id) => g.walls.get(id)).filter((w): w is GWall => !!w);
  if (!chain.length || !Number.isFinite(delta)) return false;
  if (Math.abs(delta) < 1e-9) return true;
  const before = snapshot(g);
  const inChain = new Set(chain.map((w) => w.id));
  const count = new Map<string, number>();
  for (const w of chain) for (const k of [w.a, w.b]) count.set(k, (count.get(k) ?? 0) + 1);
  const ref = wallAxis(g, chain[0]!);
  const dir = ref.d;
  const kind = chain[0]!.kind;
  const shift = mul(n, delta);
  const newLineP = add(ref.A, shift);
  const fixed = new Set<string>();
  // Endknoten zuerst bestimmen (vor dem Verschieben)
  const plans: { nid: string; to: Pt; rewire?: { wallId: string; end: 'a' | 'b' }; extend?: { wallId: string; end: 'a' | 'b' }; stub?: { from: string; like: string } }[] = [];
  for (const [nid, c] of count) {
    const node = g.nodes.get(nid)!;
    if (c >= 2) {
      // innerer Knoten; stoßen dort Wände von der Seite an (ganze Wandlinie, planWall.ts wallChain `line`) und laufen sie in einer
      // Richtung, gleitet er längs dieser auf die neue Gerade (schräge Anschlüsse behalten ihren Winkel), sonst senkrecht
      const side = wallsAt(g, nid).filter((x) => !inChain.has(x.id)).map((x) => { const ax = wallAxis(g, x); return x.a === nid ? ax.d : mul(ax.d, -1); });
      const d0 = side[0];
      const to = d0 && Math.abs(cross(d0, dir)) >= 0.2 && side.every((d) => Math.abs(cross(d, d0)) < 1e-3) ? lineX(node.p, d0, newLineP, dir) : null;
      plans.push({ nid, to: to ?? add(node.p, shift) });
      continue;
    }
    // Nähte (planSharedRooms.ts) trennen keine Fläche: nie Halt für ein Kettenende (sonst T-Stoß auf der Naht, Lücke zwischen Räumen)
    const others = wallsAt(g, nid).filter((x) => !inChain.has(x.id) && !isSeam(x.id));
    const host = hostOf(g, nid);
    const lines: { w: GWall; d: Pt; through: boolean }[] = [];
    for (const x of others) { const ax = wallAxis(g, x); lines.push({ w: x, d: x.a === nid ? ax.d : mul(ax.d, -1), through: false }); }
    if (host) lines.push({ w: host, d: wallAxis(g, host).d, through: true });
    const cross_ = lines.filter((l) => Math.abs(cross(l.d, dir)) >= 0.2);
    const colinear = lines.filter((l) => Math.abs(cross(l.d, dir)) < 0.2);
    if (!cross_.length) {
      if (colinear.length) return no('range'); // nur gleichgerichtete Fortsetzung ohne Querwand: kein Halt
      plans.push({ nid, to: add(node.p, shift) });
      continue;
    }
    const q = cross_[0]!;
    const to = lineX(node.p, q.d, newLineP, dir);
    if (!to) return no('range');
    // T-Knoten, der über das Ende seiner durchlaufenden Wand hinaus wandert: die Wand folgt (ihr Ende geht mit, der alte Endknoten
    // liegt dann auf ihr)
    if (host && !others.length) {
      const hx = wallAxis(g, host);
      const l = onSeg(hx.A, hx.B, to);
      if (l.t < -ON_AXIS_M || l.t > l.len + ON_AXIS_M) {
        if (lockedFor(kind, host.kind)) return no('range');
        plans.push({ nid, to, extend: { wallId: host.id, end: l.t < 0 ? 'a' : 'b' } });
        continue;
      }
    }
    // gesperrte Wand am Knoten (Kern, Außenwand): sie bleibt, das Kettenende wandert auf ihr (T-Stoß); an einer Kernkette folgen
    // die Kernwände an den Ecken (sie strecken bzw. kürzen sich)
    const locked = others.some((x) => lockedFor(kind, x.kind));
    // würde eine Wand am Knoten über einen Anschluss hinweg gekürzt (T-Knoten zwischen altem und neuem Ende), bleibt sie stehen und
    // das Kettenende wird ein T-Stoß auf ihr
    const passes = others.some((x) => {
      if (Math.abs(cross(unit(sub(g.nodes.get(x.a === nid ? x.b : x.a)!.p, node.p)), dir)) < 0.2) return false;
      const far = g.nodes.get(x.a === nid ? x.b : x.a)!.p;
      const reach = dist(node.p, to);
      if (dot(sub(to, node.p), sub(far, node.p)) <= 0) return false; // wird länger
      for (const m of g.nodes.values()) {
        if (m.id === nid || m.id === x.a || m.id === x.b) continue;
        const l = onSeg(node.p, far, m.p);
        if (Math.abs(l.off) <= ON_AXIS_M && l.t > ON_AXIS_M && l.t <= reach + ON_AXIS_M) return true;
      }
      return false;
    });
    if (!colinear.length && !locked && !passes) { plans.push({ nid, to }); continue; }
    // stehen bleibende Fortsetzung: Kettenende auf einen neuen Knoten; liegt er auf einer Querwand am Knoten, ist er ein T-Stoß
    // auf ihr, sonst wird eine Querwand bis dorthin verlängert
    const chainWall = chain.find((w) => w.a === nid || w.b === nid)!;
    const toward = unit(sub(to, node.p));
    const onCross = cross_.find((l) => !l.through && dot(l.d, toward) > 0.5 && wallAxis(g, l.w).len > dist(node.p, to) + MIN_WALL_M)
      ?? cross_.find((l) => l.through);
    if (onCross) { plans.push({ nid: '', to, rewire: { wallId: chainWall.id, end: chainWall.a === nid ? 'a' : 'b' } }); continue; }
    const ext = cross_.find((l) => !l.through && dot(l.d, toward) < -0.5 && !lockedFor(kind, l.w.kind));
    // Kernecke (planWall.ts cornerExtends): der Kern bleibt, ein neues Stück der Kette führt von der Ecke bis zum neuen Ende
    if (!ext && (chainWall.kind === 'innen' || chainWall.kind === 'trenn') && cross_.some((l) => !l.through && dot(l.d, toward) < -0.5 && l.w.kind === 'kern')) {
      plans.push({ nid: '', to, rewire: { wallId: chainWall.id, end: chainWall.a === nid ? 'a' : 'b' }, stub: { from: nid, like: chainWall.id } });
      continue;
    }
    if (!ext) return no('range');
    // Ecke einer Wohnungstrennwand, die Kette eine Innenwand: die Trennwand nicht in die Wohnung verlängern, sondern ein neues Stück
    // Innenwand von der Ecke bis zum neuen Kettenende (planWall.ts cornerExtends)
    if (ext.w.kind === 'trenn' && chainWall.kind === 'innen') {
      plans.push({ nid: '', to, rewire: { wallId: chainWall.id, end: chainWall.a === nid ? 'a' : 'b' }, stub: { from: nid, like: chainWall.id } });
      continue;
    }
    plans.push({ nid: '', to, rewire: { wallId: chainWall.id, end: chainWall.a === nid ? 'a' : 'b' }, extend: { wallId: ext.w.id, end: ext.w.a === nid ? 'a' : 'b' } });
  }
  for (const p of plans) {
    if (p.rewire) {
      const nn = addNode(g, p.to);
      const cw = g.walls.get(p.rewire.wallId)!;
      cw[p.rewire.end] = nn.id;
      if (p.extend) { const ew = g.walls.get(p.extend.wallId)!; ew[p.extend.end] = nn.id; }
      if (p.stub) {
        const like = g.walls.get(p.stub.like)!;
        let id = `${like.id}.e`;
        for (let k = 2; g.walls.has(id); k++) id = `${like.id}.e${k}`;
        g.walls.set(id, { id, a: p.stub.from, b: nn.id, thickness: like.thickness, kind: like.kind, tragend: false, origin: like.origin, trimA: 0, trimB: 0, ...(like.unitId ? { unitId: like.unitId } : {}) });
        fixed.add(p.stub.from);
      }
      fixed.add(nn.id);
    } else {
      g.nodes.get(p.nid)!.p = [p.to[0], p.to[1]];
      if (p.extend) { const ew = g.walls.get(p.extend.wallId)!; ew[p.extend.end] = p.nid; }
      fixed.add(p.nid);
    }
  }
  follow(g, before, fixed);
  return valid(g);
}

/** Wand entfernen; offene Raumgrenzen (Stärke 0), die danach frei enden, entfallen mit (sie trennen nichts mehr) */
export function removeWall(g: WallGraph, id: string): boolean {
  if (!g.walls.delete(id)) return false;
  for (let changed = true; changed;) {
    changed = false;
    pruneNodes(g);
    for (const w of [...g.walls.values()]) {
      if (w.thickness > 0 || w.kind !== 'virtuell') continue;
      const free = [w.a, w.b].some((nid) => wallsAt(g, nid).length === 1 && !hostOf(g, nid));
      if (free) { g.walls.delete(w.id); changed = true; }
    }
    if (!changed) changed = trimOpenBridge(g);
  }
  return true;
}

/**
 * Stück einer offenen Raumgrenze (Stärke 0), das nichts mehr trennt: Brücke der Anordnung (dieselbe Fläche auf beiden Seiten – die
 * Grenze hängt nach dem Verbinden nur noch an einer Wand, z. B. Diele und Bad zusammengelegt, die offene Grenze zur Küche endet an
 * einer frei stehenden Wand). Liegt es am Ende der Grenze, endet sie am nächsten Anschluss (T-Knoten); ist es die ganze Grenze,
 * entfällt sie. Sonst liefe der Umlauf auf ihrer Achse hin und zurück – ein Polygon mit Schlitz ohne Breite. Ein Stück zwischen zwei
 * Anschlüssen bleibt (selten; der Umlauf entwirrt es, faces.ts). Eine Änderung je Aufruf.
 */
function trimOpenBridge(g: WallGraph): boolean {
  const arr = arrange(g);
  const nodeAt = new Map<number, string>();
  for (const [id, i] of arr.nodeIdx) nodeAt.set(i, id);
  const adj = new Map<number, ArrEdge[]>();
  for (const e of arr.edges) for (const k of [e.u, e.v]) adj.set(k, [...(adj.get(k) ?? []), e]);
  const bridge = (e: ArrEdge): boolean => {
    const seen = new Set([e.u]);
    const todo = [e.u];
    while (todo.length) {
      const k = todo.pop()!;
      for (const x of adj.get(k) ?? []) {
        if (x === e) continue;
        const o = x.u === k ? x.v : x.u;
        if (o === e.v) return false;
        if (!seen.has(o)) { seen.add(o); todo.push(o); }
      }
    }
    return true;
  };
  for (const e of arr.edges) {
    const w = g.walls.get(e.wallId);
    if (!w || w.kind !== 'virtuell' || w.thickness > 0) continue;
    const nu = nodeAt.get(e.u), nv = nodeAt.get(e.v);
    const ends = [w.a, w.b];
    const uEnd = !!nu && ends.includes(nu), vEnd = !!nv && ends.includes(nv);
    if (!uEnd && !vEnd) continue;
    if (!bridge(e)) continue;
    if (uEnd && vEnd) { g.walls.delete(w.id); pruneNodes(g); return true; }
    // Ende → nächster Anschluss: die Grenze endet dort (nur an einem Knoten, nicht an einer bloßen Kreuzung)
    const end = uEnd ? nu! : nv!, to = uEnd ? nv : nu;
    if (!to) continue;
    if (w.a === end) w.a = to; else w.b = to;
    pruneNodes(g);
    return true;
  }
  return false;
}

/** Wand an Punkt p (auf der Achse) teilen: `id.1` von a bis p, `id.2` von p bis b; Herkunft bleibt, Eltern-ID = id */
export function splitWall(g: WallGraph, id: string, p: Pt): { first: GWall; second: GWall } | null {
  const w = g.walls.get(id);
  if (!w) return null;
  const ax = wallAxis(g, w);
  const l = onSeg(ax.A, ax.B, p);
  if (l.t < MIN_WALL_M || l.t > l.len - MIN_WALL_M) { opFailure = 'split'; return null; }
  // am Anschluss einer anderen Wand (Raute): deren Knoten (sonst lägen zwei Knoten übereinander – die Fläche wäre eingeschnürt)
  const at = add(ax.A, mul(ax.d, l.t));
  const joint = [...g.nodes.values()].find((n) => n.id !== w.a && n.id !== w.b && dist(n.p, at) <= ON_AXIS_M);
  const nn = joint ?? addNode(g, at);
  // genau auf der Achse (nicht auf 0,1 mm gerundet): die Teile bleiben gleichgerichtet, die Flächen daneben unverändert
  if (!joint) nn.p = at;
  const first: GWall = { ...w, id: `${id}.1`, b: nn.id, trimB: 0, parent: id };
  const second: GWall = { ...w, id: `${id}.2`, a: nn.id, trimA: 0, parent: id };
  if (g.walls.has(first.id) || g.walls.has(second.id)) return null;
  g.walls.delete(id);
  g.walls.set(first.id, first);
  g.walls.set(second.id, second);
  return { first, second };
}

/** kleinster Winkel zwischen einer neuen Wand und der Wand, an der sie anschließt */
export const MIN_JOINT_DEG = 15;

/** Wandarten, an deren Fläche (nicht Achse) eine neue Wand endet – wie der Generator */
const FACE_END: ReadonlySet<GWallKind> = new Set(['aussen', 'kern', 'schacht', 'bruestung']);
/** Wandarten, die eine neue Wand nicht kreuzen darf */
const NO_CROSS: ReadonlySet<GWallKind> = new Set(['aussen', 'trenn', 'kern', 'schacht', 'bruestung']);

export interface AddWallSpec { id: string; a: Pt; b: Pt; thickness: number; kind?: GWallKind; unitId?: string; parent?: string }
/** wie ein Ende gefangen wurde */
export type EndSnap = { kind: 'node'; nodeId: string } | { kind: 'wall'; wallId: string } | { kind: 'free' };

/**
 * Fang eines Wandendes: an einem Knoten (≤ nodeTol – gröberer Fang ist Sache der Oberfläche, planSnap.ts), sonst am Achsschnitt der gezeichneten Geraden mit einer Wand, deren Körper (± tol)
 * das Ende berührt, sonst frei.
 */
export function snapEnd(g: WallGraph, p: Pt, dir: Pt, tol = 0.05, nodeTol = 0.01): { p: Pt; snap: EndSnap; host?: GWall } {
  const n = nodeNear(g, p, nodeTol);
  if (n) return { p: n.p, snap: { kind: 'node', nodeId: n.id } };
  let best: { p: Pt; host: GWall } | null = null, bd = Infinity;
  for (const w of g.walls.values()) {
    const ax = wallAxis(g, w);
    const l = onSeg(ax.A, ax.B, p);
    const h = w.thickness / 2;
    if (Math.abs(l.off) > h + tol || l.t < -h - tol || l.t > l.len + h + tol) continue;
    let X: Pt | null = Math.abs(cross(dir, ax.d)) >= 0.05 ? lineX(p, dir, ax.A, ax.d) : null;
    // fast gleichgerichtet: der Achsschnitt läge weit weg – dann das Lot
    if (!X || dist(X, p) > 2 * (h + tol)) X = add(ax.A, mul(ax.d, l.t));
    const lx = onSeg(ax.A, ax.B, X);
    // im Eckblock (über das Wandende hinaus, im Körper): an den Endknoten
    if (lx.t < 0 || lx.t > lx.len) {
      const end = lx.t < 0 ? w.a : w.b;
      const ep = g.nodes.get(end)!.p;
      if (dist(ep, p) > h * Math.SQRT2 + tol + 0.01) continue;
      const d = dist(ep, p);
      if (d < bd) { bd = d; best = { p: ep, host: w }; }
      continue;
    }
    const d = dist(X, p);
    if (d < bd) { bd = d; best = { p: X, host: w }; }
  }
  if (best) {
    // (fast) auf einem Knoten der Wand: dort
    const k = nodeNear(g, best.p, Math.max(nodeTol, 1e-6));
    if (k) return { p: k.p, snap: { kind: 'node', nodeId: k.id } };
    return { p: best.p, snap: { kind: 'wall', wallId: best.host.id }, host: best.host };
  }
  return { p, snap: { kind: 'free' } };
}

/** so nah (m quer) an einer offenen Raumgrenze gilt eine gezeichnete Wand als Wand auf dieser Grenze */
const OPEN_REPLACE_M = 0.15;

/**
 * Wand auf einer offenen Raumgrenze (virtuelle Wand der Stärke 0, Wohnen | Kochnische, Diele | Wohnküche): Liegt die gezeichnete Wand
 * gleichgerichtet höchstens OPEN_REPLACE_M neben ihr und überdeckt sie ein Stück, entfällt dieses Stück der Grenze – die Wand tritt an
 * seine Stelle (die Enden auf die Grenze gelegt, damit die übrigen Stücke an der Wand anschließen). Ohne solche Grenze unverändert.
 */
function replaceOpenBoundary(g: WallGraph, spec: AddWallSpec): AddWallSpec {
  const L = dist(spec.a, spec.b);
  if (!(L > MIN_WALL_M)) return spec;
  const d = unit(sub(spec.b, spec.a));
  let out = spec;
  for (const w of [...g.walls.values()]) {
    if (w.kind !== 'virtuell' || w.thickness > 0) continue;
    const ax = wallAxis(g, w);
    // bis gut 5° schräg: Altpläne legen die Grenze im Graphen schräg zum Wandknoten (planModel-alt-diele w30)
    if (!(ax.len > MIN_WALL_M) || Math.abs(cross(d, ax.d)) > 0.1) continue;
    const la = onSeg(ax.A, ax.B, out.a), lb = onSeg(ax.A, ax.B, out.b);
    if (Math.abs(la.off) > OPEN_REPLACE_M || Math.abs(lb.off) > OPEN_REPLACE_M) continue;
    const t0 = Math.max(0, Math.min(la.t, lb.t)), t1 = Math.min(ax.len, Math.max(la.t, lb.t));
    if (t1 - t0 < 0.1) continue;
    // Enden auf die Achse der Grenze; bis 0,6 m darüber hinaus (bis in die anschließende Wand gezogen) an ihr Ende
    const clampT = (t: number): number => (t < 0 && t > -0.6 ? 0 : t > ax.len && t < ax.len + 0.6 ? ax.len : t);
    out = { ...out, a: add(ax.A, mul(ax.d, clampT(la.t))), b: add(ax.A, mul(ax.d, clampT(lb.t))) };
    const keep: [string, string][] = [];
    const P0 = t0 > MIN_WALL_M ? addNode(g, add(ax.A, mul(ax.d, t0))).id : null;
    const P1 = t1 < ax.len - MIN_WALL_M ? addNode(g, add(ax.A, mul(ax.d, t1))).id : null;
    if (P0) keep.push([w.a, P0]);
    if (P1) keep.push([P1, w.b]);
    g.walls.delete(w.id);
    keep.forEach(([a, b], k) => {
      let id = `${w.id}.${k + 1}`;
      while (g.walls.has(id)) id = `${id}'`;
      g.walls.set(id, { ...w, id, a, b, parent: w.id, trimA: a === w.a ? w.trimA : 0, trimB: b === w.b ? w.trimB : 0 });
    });
    pruneNodes(g);
  }
  return out;
}

/**
 * Neue Wand (Herkunft Nutzer) von a nach b. Die Enden fangen (snapEnd); an Außen-, Kern- und Schachtwänden endet der Wandkörper an
 * der Fläche, an Innen- und Trennwänden an der Achse. Sie darf keine Außen-, Trenn-, Kern- oder Schachtwand kreuzen.
 */
export function addWall(g: WallGraph, spec: AddWallSpec): { wall: GWall; snaps: [EndSnap, EndSnap] } | null {
  if (g.walls.has(spec.id) || ![...spec.a, ...spec.b].every(Number.isFinite) || !(spec.thickness >= 0)) return null;
  // auf einer offenen Raumgrenze gezeichnet (Diele | Wohnküche nur als Linie, Nutzer 9.12.2026): die Wand ersetzt das überdeckte Stück
  if (spec.thickness > 0 && (spec.kind ?? 'innen') === 'innen') spec = replaceOpenBoundary(g, spec);
  const d = unit(sub(spec.b, spec.a));
  const ea = snapEnd(g, spec.a, d), eb = snapEnd(g, spec.b, d);
  if (dist(ea.p, eb.p) < MIN_WALL_M * 2) { opFailure = 'short'; return null; }
  if (ea.snap.kind === 'node' && eb.snap.kind === 'node' && ea.snap.nodeId === eb.snap.nodeId) { opFailure = 'short'; return null; }
  // keine gesperrte Wand kreuzen, keine bestehende Wand überdecken
  for (const w of g.walls.values()) {
    const ax = wallAxis(g, w);
    if (NO_CROSS.has(w.kind) && segX(ea.p, eb.p, ax.A, ax.B, 0.01)) { opFailure = `cross:${w.kind}`; return null; }
    const la = onSeg(ax.A, ax.B, ea.p), lb = onSeg(ax.A, ax.B, eb.p);
    if (Math.abs(la.off) < 0.01 && Math.abs(lb.off) < 0.01 && Math.min(la.t, lb.t) < ax.len - 0.01 && Math.max(la.t, lb.t) > 0.01) { opFailure = 'overlap'; return null; }
  }
  // spitzer Anschluss (unter MIN_JOINT_DEG an die Wand bzw. an eine Wand am Knoten): ergäbe einen Keil ohne Breite
  const dd0 = unit(sub(eb.p, ea.p));
  const tooFlat = (e: typeof ea): boolean => {
    const others = e.snap.kind === 'wall' ? [g.walls.get(e.snap.wallId)!] : e.snap.kind === 'node' ? wallsAt(g, e.snap.nodeId) : [];
    return others.some((w) => Math.abs(cross(dd0, wallAxis(g, w).d)) < Math.sin((MIN_JOINT_DEG * Math.PI) / 180) && (e.snap.kind === 'wall' || dot(dd0, wallAxis(g, w).d) * (w.a === (e.snap as { nodeId: string }).nodeId ? 1 : -1) * (e === ea ? 1 : -1) > 0));
  };
  if (tooFlat(ea) || tooFlat(eb)) { opFailure = 'flat'; return null; }
  // ein freies Ende darf nicht im Körper einer Wand liegen
  for (const e of [ea, eb]) {
    if (e.snap.kind !== 'free') continue;
    for (const w of g.walls.values()) { const ax = wallAxis(g, w); const l = onSeg(ax.A, ax.B, e.p); if (Math.abs(l.off) < w.thickness / 2 + spec.thickness / 2 && l.t > -w.thickness / 2 && l.t < l.len + w.thickness / 2) { opFailure = 'inwall'; return null; } }
  }
  const na = ea.snap.kind === 'node' ? g.nodes.get(ea.snap.nodeId)! : addNode(g, ea.p);
  const nb = eb.snap.kind === 'node' ? g.nodes.get(eb.snap.nodeId)! : addNode(g, eb.p);
  const dd = unit(sub(nb.p, na.p));
  const trim = (host: GWall | undefined): number => {
    if (!host || !FACE_END.has(host.kind)) return 0;
    const s = Math.abs(cross(dd, wallAxis(g, host).d));
    return s > 0.05 ? host.thickness / 2 / s : 0;
  };
  const wall: GWall = {
    id: spec.id, a: na.id, b: nb.id, thickness: spec.thickness, kind: spec.kind ?? 'innen', tragend: false, origin: 'nutzer',
    trimA: trim(ea.host), trimB: trim(eb.host),
    ...(spec.parent ? { parent: spec.parent } : {}),
    ...(spec.unitId ? { unitId: spec.unitId } : {})
  };
  if (wall.trimA + wall.trimB > dist(na.p, nb.p) - MIN_WALL_M) { opFailure = 'short'; return null; }
  g.walls.set(wall.id, wall);
  return { wall, snaps: [ea.snap, eb.snap] };
}

// ---- Wand kürzen bzw. verlängern (Nutzerbefund Cotta 20.11.: Abstellraum zur Wohnküche schlagen) ----

/** kürzeste Wand, auf die „Wand kürzen“ frei (ohne Anschluss) kürzen darf */
export const TRIM_MIN_M = 0.3;

/** Anschluss bzw. Halt längs einer Wand, gemessen vom stehen bleibenden Ende (m) */
export interface TrimStop { len: number; kind: 'joint' | 'wall' | 'end'; p: Pt }
/** Spielraum für „Wand kürzen“ an einem Ende: Länge jetzt, kürzeste und längste Länge, Haltepunkte (Rauten, nächste Wand) */
export interface TrimRange { len: number; min: number; max: number; stops: TrimStop[]; free: boolean; keep: Pt; dir: Pt }

/** Enden einer Wand: stehen bleibender Knoten K, gezogener Knoten M, Richtung K → M */
function trimEnds(g: WallGraph, w: GWall, end: 'a' | 'b'): { K: string; M: string; u: Pt; L: number } {
  const K = end === 'a' ? w.b : w.a, M = end === 'a' ? w.a : w.b;
  const pk = g.nodes.get(K)!.p, pm = g.nodes.get(M)!.p;
  return { K, M, u: unit(sub(pm, pk)), L: dist(pk, pm) };
}

/** Knoten im Inneren der Achse (T-Stöße anderer Wände, Rauten der Oberfläche): Abstand vom Ende K */
function jointsOn(g: WallGraph, w: GWall, K: string): { len: number; id: string }[] {
  const ax = wallAxis(g, w);
  const pk = g.nodes.get(K)!.p;
  return nodesOnAxis(g, w, ax).map((id) => ({ id, len: dist(pk, g.nodes.get(id)!.p) })).sort((x, y) => x.len - y.len);
}

/** erste Wand auf dem Strahl über das freie Ende M hinaus: Abstand von K und Punkt auf ihrer Achse */
function firstHit(g: WallGraph, w: GWall, K: string, M: string, u: Pt, L: number): { len: number; p: Pt; host: GWall | null; node: string | null } | null {
  const pk = g.nodes.get(K)!.p;
  let best: { len: number; p: Pt; host: GWall | null; node: string | null } | null = null;
  for (const x of g.walls.values()) {
    if (x.id === w.id) continue;
    const ax = wallAxis(g, x);
    if (Math.abs(cross(u, ax.d)) < 0.05) continue;
    const X = lineX(pk, u, ax.A, ax.d);
    if (!X) continue;
    const s = dot(sub(X, pk), u);
    const l = onSeg(ax.A, ax.B, X);
    if (s <= L + 1e-6 || l.t < -ON_AXIS_M || l.t > l.len + ON_AXIS_M) continue;
    if (best && s >= best.len) continue;
    const atEnd = l.t <= ON_AXIS_M ? x.a : l.t >= l.len - ON_AXIS_M ? x.b : null;
    best = { len: s, p: atEnd ? g.nodes.get(atEnd)!.p : X, host: atEnd ? null : x, node: atEnd };
  }
  // ein Knoten auf dem Strahl ohne Wand quer dazu (gleichgerichtete Fortsetzung): dort endet die Verlängerung ebenso
  for (const n of g.nodes.values()) {
    if (n.id === M || n.id === K) continue;
    const l = onSeg(pk, add(pk, u), n.p);
    if (Math.abs(l.off) > ON_AXIS_M || l.t <= L + 1e-6) continue;
    if (!best || l.t < best.len - 1e-6) best = { len: l.t, p: n.p, host: null, node: n.id };
  }
  return best;
}

/**
 * Spielraum für „Wand kürzen“: Kürzen bis zum nächsten Anschluss (Raute) vom gezogenen Ende aus bzw. ohne Anschluss bis TRIM_MIN_M;
 * Verlängern nur an einem freien Ende, bis zur nächsten Wand. null, wenn es die Wand nicht gibt.
 */
export function trimRange(g: WallGraph, id: string, end: 'a' | 'b'): TrimRange | null {
  const w = g.walls.get(id);
  if (!w) return null;
  const { K, M, u, L } = trimEnds(g, w, end);
  const joints = jointsOn(g, w, K);
  const free = wallsAt(g, M).length === 1 && !hostOf(g, M);
  const stops: TrimStop[] = joints.map((j) => ({ len: j.len, kind: 'joint' as const, p: g.nodes.get(j.id)!.p }));
  stops.push({ len: L, kind: 'end', p: g.nodes.get(M)!.p });
  let max = L;
  if (free) {
    const hit = firstHit(g, w, K, M, u, L);
    if (hit) { max = hit.len; stops.push({ len: hit.len, kind: 'wall', p: hit.p }); }
  }
  const min = joints.length ? joints[joints.length - 1]!.len : Math.min(L, TRIM_MIN_M);
  return { len: L, min, max, stops, free, keep: g.nodes.get(K)!.p, dir: u };
}

/**
 * Wand kürzen bzw. verlängern: das Ende `end` rückt längs der Achse, bis die Wand `len` lang ist (Achse von Knoten zu Knoten); das
 * andere Ende bleibt. Kürzen löst die Wand vom bisherigen Knoten (die Wände dort bleiben) und endet am Anschluss an dieser Stelle
 * (Raute) bzw. frei; über einen Anschluss hinweg nicht (`passes`). Verlängern nur an einem freien Ende, höchstens bis zur nächsten
 * Wand (dort T-Stoß bzw. Knoten; an Außen-, Kern- und Schachtwänden endet der Körper an der Fläche).
 */
export function trimWall(g: WallGraph, id: string, end: 'a' | 'b', len: number): boolean {
  const w = g.walls.get(id);
  if (!w || !Number.isFinite(len)) return false;
  const { K, M, u, L } = trimEnds(g, w, end);
  if (Math.abs(len - L) < 1e-4) return true;
  if (len < MIN_WALL_M) return no('short');
  const pk = g.nodes.get(K)!.p;
  const P = add(pk, mul(u, len));
  const trimKey = end === 'a' ? 'trimA' : 'trimB';
  if (len < L) {
    const joints = jointsOn(g, w, K);
    if (joints.some((j) => j.len > len + ON_AXIS_M && j.len < L - ON_AXIS_M)) return no('passes');
    const at = joints.find((j) => Math.abs(j.len - len) <= ON_AXIS_M);
    let nid: string;
    if (at) nid = at.id;
    else {
      const nn = addNode(g, P);
      nn.p = [P[0], P[1]];
      nid = nn.id;
    }
    w[end] = nid;
    w[trimKey] = 0;
    pruneNodes(g);
    return valid(g);
  }
  // verlängern: nur ein freies Ende
  if (wallsAt(g, M).length !== 1 || hostOf(g, M)) return no('joint');
  const hit = firstHit(g, w, K, M, u, L);
  if (hit && len > hit.len + 0.01) return no('cross');
  const m = g.nodes.get(M)!;
  if (hit && Math.abs(len - hit.len) <= 0.01) {
    if (hit.node) { w[end] = hit.node; g.nodes.delete(M); }
    else m.p = [hit.p[0], hit.p[1]];
    const host = hit.host;
    const s = host ? Math.abs(cross(u, wallAxis(g, host).d)) : 0;
    w[trimKey] = host && FACE_END.has(host.kind) && s > 0.05 ? host.thickness / 2 / s : 0;
    return valid(g);
  }
  // freies Ende: nicht im Körper einer Wand
  for (const x of g.walls.values()) {
    if (x.id === w.id) continue;
    const ax = wallAxis(g, x);
    const l = onSeg(ax.A, ax.B, P);
    if (Math.abs(l.off) < x.thickness / 2 + w.thickness / 2 && l.t > -x.thickness / 2 && l.t < l.len + x.thickness / 2) return no('inwall');
  }
  m.p = [P[0], P[1]];
  w[trimKey] = 0;
  return valid(g);
}

/**
 * Knoten um `d` verschieben (Treppenhaus als Ganzes, planGraphOps.ts graphMoveCore). T-Knoten auf bewegten Wänden folgen (follow):
 * Wände, die quer an eine verschobene Kernwand stoßen, strecken bzw. kürzen sich.
 */
export function translateNodes(g: WallGraph, ids: ReadonlySet<string>, d: Pt): boolean {
  if (!d.every(Number.isFinite)) return false;
  const before = snapshot(g);
  for (const id of ids) {
    const n = g.nodes.get(id);
    if (!n) return no('invalid');
    n.p = [n.p[0] + d[0], n.p[1] + d[1]];
  }
  follow(g, before, ids);
  return valid(g);
}
