/**
 * Extraktion der Messgrößen aus generierten Varianten (Realismus-Benchmark AP-10, nur Testcode).
 *
 * Je Wohnung der ausgewählten Varianten: Räume (Typ, Netto-Fläche, Seitenverhältnis, lichte Breite,
 * Schachtabstand, offene Küche), Verkehrsflächenanteil, Küche–Wohnen-Verbindung, Zugangsgraph im Austauschformat
 * `bkgh-unit-graph/1` (dieselbe Abbildung wie für die SD-v3-Graphen der Pipeline, graph/io.ts) und dessen WL-Hash.
 *
 * Definitionen wie in der Pipeline (`datapipeline/bkgh_data/ingest.py`), damit generierte und reale Werte
 * vergleichbar sind (ANNAHME, wo die Geometrie verschieden vorliegt):
 *  - Netto-Fläche der Wohnung = Σ `Room.areaNet` (ohne Freisitz und Schacht); Verkehrsflächenanteil =
 *    (DIELE + FLUR) / Netto-Fläche. Das ist NICHT `UnitMetrics.circRatio` der App (die zählt Gehstreifen in
 *    Wohnräumen mit); beide werden ausgegeben.
 *  - Seitenverhältnis = lange / kurze Seite des minimalen umschließenden Rechtecks (MRR) von `polygonNet`.
 *  - Breite = `Room.minWidth` (kleinste Seite der Netto-Rechtecke ≈ Inkreisdurchmesser bei Rechtecken; die Pipeline
 *    misst den Inkreisdurchmesser, ANNAHME: gleichwertig für rechtwinklige Räume).
 *  - Schachtabstand = kleinster Abstand Raumpolygon (netto) → Schachtrechteck des Geschosses mit Fläche
 *    ≥ Mindestgröße (priors.json `wet.*.shaftMinAreaM2`, 0,30 m²). Das entspricht `wet.*.roomPolygon` der Priors;
 *    Sanitärobjekte gibt es im Generator nicht.
 *  - Küche offen ⇔ `open`-Kante zu WOHNEN/ESSEN (config/mapping.yaml `kitchen.open_if_edge_to`).
 */
import type { GenResult, GraphEdge, GraphNode, ProfileView, Room, RoomType, RulesJson, Unit, Variant, Vec2 } from '@/model';
import { type TypedGraph, type UnitGraphJson, parseUnitGraph, unitGraphFromAccessGraph, unitGraphToInstance } from '@/graph';
import { checkUnit } from '../golden/invariants';

export interface RoomSample {
  type: RoomType;
  areaM2: number;
  aspect: number;
  widthM: number;
  /** Abstand zum nächsten Schacht ≥ Mindestgröße (m); null ohne Schacht im Geschoss */
  shaftDistM: number | null;
  /** nur Küchen (KUECHE, KOCHNISCHE): offene Verbindung zu WOHNEN/ESSEN */
  kitchenOpen: boolean | null;
}

export interface UnitSample {
  caseId: string;
  state: string;
  /** Rang der Variante (1 = beste) */
  rank: number;
  variantId: string;
  unitId: string;
  unitType: string;
  zi: number;
  synthesizer: string;
  patternId: string;
  derivationId: string;
  netM2: number;
  woflvM2: number;
  circShare: number;
  appCircRatio: number;
  rooms: RoomSample[];
  /** wie Pipeline `kitchen_living`: null ohne getrennte Küche und Wohnraum */
  kitchenLiving: 'open' | 'door' | 'none' | null;
  /** dasselbe auf der Vergleichsform (zusammengelegte Wohnküche ⇒ 'open') */
  kitchenLivingNorm: 'open' | 'door' | 'none' | null;
  /** Zugangsgraph wie erzeugt (Tag-Ids, Austauschformat ohne Flächen) */
  graph: TypedGraph;
  wlHash: string;
  /** Vergleichsform: offene Küche als eigener Knoten (normaliseKitchen, ANNAHME) */
  graphNorm: TypedGraph;
  wlHashNorm: string;
  /** C-H3 (keine Durchgangszimmer) nach dem Golden-Prüfer */
  ch3Ok: boolean;
  /** C-H8-Maß der App (`UnitMetrics.shaftDistances`) für BAD, m; null ohne Wert */
  appShaftDistBadM: number | null;
  /** D1 (RFC 011 §6 AP-10): Abstellbilanz der Wohnung (`UnitMetrics.storage`, m²); null bei Option aus */
  storage: { countedM2: number; targetM2: number; roomM2: number; hwrM2: number; nicheM2: number } | null;
}

// --------------------------------------------------------------------------------------------- Geometrie (mm)

function cross(o: Vec2, a: Vec2, b: Vec2): number {
  return (a.x - o.x) * (b.y - o.y) - (a.y - o.y) * (b.x - o.x);
}

/** Konvexe Hülle (Andrew), gegen den Uhrzeigersinn, ohne kollineare Punkte. */
export function convexHull(points: readonly Vec2[]): Vec2[] {
  const p = [...points].sort((a, b) => a.x - b.x || a.y - b.y);
  if (p.length < 3) return p;
  const lower: Vec2[] = [];
  for (const q of p) {
    while (lower.length >= 2 && cross(lower[lower.length - 2]!, lower[lower.length - 1]!, q) <= 0) lower.pop();
    lower.push(q);
  }
  const upper: Vec2[] = [];
  for (let i = p.length - 1; i >= 0; i--) {
    const q = p[i]!;
    while (upper.length >= 2 && cross(upper[upper.length - 2]!, upper[upper.length - 1]!, q) <= 0) upper.pop();
    upper.push(q);
  }
  return [...lower.slice(0, -1), ...upper.slice(0, -1)];
}

/** Seiten des minimalen umschließenden Rechtecks (rotierende Kanten der Hülle): [kurz, lang]. */
export function mrrSides(points: readonly Vec2[]): [number, number] {
  const h = convexHull(points);
  if (h.length < 3) return [0, 0];
  let best: [number, number] | null = null;
  let bestArea = Infinity;
  for (let i = 0; i < h.length; i++) {
    const a = h[i]!;
    const b = h[(i + 1) % h.length]!;
    const len = Math.hypot(b.x - a.x, b.y - a.y);
    if (len === 0) continue;
    const ux = (b.x - a.x) / len;
    const uy = (b.y - a.y) / len;
    let minU = Infinity;
    let maxU = -Infinity;
    let minV = Infinity;
    let maxV = -Infinity;
    for (const q of h) {
      const u = q.x * ux + q.y * uy;
      const v = -q.x * uy + q.y * ux;
      minU = Math.min(minU, u);
      maxU = Math.max(maxU, u);
      minV = Math.min(minV, v);
      maxV = Math.max(maxV, v);
    }
    const w = maxU - minU;
    const d = maxV - minV;
    if (w * d < bestArea - 1e-6) {
      bestArea = w * d;
      best = [Math.min(w, d), Math.max(w, d)];
    }
  }
  return best ?? [0, 0];
}

function pointSegDist(p: Vec2, a: Vec2, b: Vec2): number {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const l2 = dx * dx + dy * dy;
  const t = l2 > 0 ? Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / l2)) : 0;
  return Math.hypot(p.x - (a.x + t * dx), p.y - (a.y + t * dy));
}

function segsIntersect(a: Vec2, b: Vec2, c: Vec2, d: Vec2): boolean {
  const d1 = cross(c, d, a);
  const d2 = cross(c, d, b);
  const d3 = cross(a, b, c);
  const d4 = cross(a, b, d);
  if (((d1 > 0 && d2 < 0) || (d1 < 0 && d2 > 0)) && ((d3 > 0 && d4 < 0) || (d3 < 0 && d4 > 0))) return true;
  return false;
}

function segSegDist(a: Vec2, b: Vec2, c: Vec2, d: Vec2): number {
  if (segsIntersect(a, b, c, d)) return 0;
  return Math.min(pointSegDist(a, c, d), pointSegDist(b, c, d), pointSegDist(c, a, b), pointSegDist(d, a, b));
}

function pointInRing(p: Vec2, ring: readonly Vec2[]): boolean {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const a = ring[i]!;
    const b = ring[j]!;
    if (a.y > p.y !== b.y > p.y && p.x < ((b.x - a.x) * (p.y - a.y)) / (b.y - a.y) + a.x) inside = !inside;
  }
  return inside;
}

function edgesOf(ring: readonly Vec2[]): [Vec2, Vec2][] {
  return ring.map((p, i) => [p, ring[(i + 1) % ring.length]!] as [Vec2, Vec2]);
}

/** Kleinster Abstand (mm) zwischen einem Polygon (mit Löchern) und einem achsparallelen Rechteck. */
export function polygonRectDistance(poly: { outer: Vec2[]; holes?: Vec2[][] }, r: { x0: number; y0: number; x1: number; y1: number }): number {
  const rect: Vec2[] = [{ x: r.x0, y: r.y0 }, { x: r.x1, y: r.y0 }, { x: r.x1, y: r.y1 }, { x: r.x0, y: r.y1 }];
  const c = { x: (r.x0 + r.x1) / 2, y: (r.y0 + r.y1) / 2 };
  const holes = poly.holes ?? [];
  if (pointInRing(c, poly.outer) && !holes.some((h) => pointInRing(c, h))) return 0;
  if (poly.outer.some((p) => p.x >= r.x0 && p.x <= r.x1 && p.y >= r.y0 && p.y <= r.y1)) return 0;
  let d = Infinity;
  for (const [a, b] of [...edgesOf(poly.outer), ...holes.flatMap(edgesOf)]) {
    for (const [e, f] of edgesOf(rect)) d = Math.min(d, segSegDist(a, b, e, f));
  }
  return d;
}

// --------------------------------------------------------------------------------------------- Vergleichsform

const KITCHEN_TAGS: Readonly<Record<string, 'KUECHE' | 'KOCHNISCHE'>> = { k: 'KUECHE', kn: 'KOCHNISCHE' };

/**
 * Vergleichsform eines Zugangsgraphen für die SD-v3-Muster (ANNAHME): SD v3 zeichnet eine offene Küche meist als
 * eigene Fläche (KITCHEN) mit Durchgang (`open`) zum Wohn-Ess-Raum (LIVING_DINING → WOHNEN `e+w`); WOHNKUECHE gibt
 * es dort nur für KITCHEN_DINING ≥ 14 m² und kaum als P1-Muster. Der Generator legt die Küche dagegen oft mit Wohnen
 * zusammen (`k+e+w` WOHNKUECHE, 1 Zi `k+w`). Hier wird jeder zusammengelegte Knoten mit Küchen-Member (`k`, `kn`)
 * und Wohn-Member `w` geteilt: Küchenknoten (KUECHE bzw. KOCHNISCHE) + Restknoten WOHNEN (Members = Rest, z. B.
 * `e+w` wie LIVING_DINING in der Pipeline) mit einer `open`-Kante; alle übrigen Kanten bleiben am Restknoten.
 * `k+e` (Küche mit Essplatz) bleibt wie in der Pipeline (KITCHEN_DINING) ein KUECHE-Knoten.
 */
export function normaliseKitchen(g: UnitGraphJson): UnitGraphJson {
  const nodes: UnitGraphJson['nodes'] = [];
  const edges: UnitGraphJson['edges'] = [];
  const rename = new Map<string, string>();
  const ids = new Set(g.nodes.map((n) => n.id));
  for (const n of g.nodes) {
    const members = n.type === 'EXT' ? ['ext'] : (n.members ?? n.id.split('+'));
    const kTag = members.find((m) => m in KITCHEN_TAGS);
    const rest = members.filter((m) => m !== kTag);
    if (!kTag || !rest.includes('w')) {
      nodes.push(n);
      continue;
    }
    const restId = rest.join('+');
    let kId = kTag;
    while (ids.has(kId) && kId !== n.id) kId = `${kId}_`;
    const restNode: UnitGraphJson['nodes'][number] = { id: restId, type: 'WOHNEN' };
    nodes.push(restNode, { id: kId, type: KITCHEN_TAGS[kTag] as 'KUECHE' | 'KOCHNISCHE' });
    edges.push({ a: kId < restId ? kId : restId, b: kId < restId ? restId : kId, kind: 'open' });
    rename.set(n.id, restId);
  }
  for (const e of g.edges) {
    const a = rename.get(e.a) ?? e.a;
    const b = rename.get(e.b) ?? e.b;
    edges.push(a <= b ? { a, b, kind: e.kind } : { a: b, b: a, kind: e.kind });
  }
  const cmp = (x: string, y: string) => (x < y ? -1 : x > y ? 1 : 0);
  return {
    ...g,
    nodes: nodes.sort((x, y) => cmp(x.id, y.id)),
    edges: edges.sort((x, y) => cmp(x.a, y.a) || cmp(x.b, y.b) || cmp(x.kind, y.kind)),
  };
}

const typed = (g: UnitGraphJson): TypedGraph => ({ nodes: g.nodes.map((n) => ({ id: n.id, type: n.type })), edges: g.edges.map((e) => ({ a: e.a, b: e.b, kind: e.kind })) });

/** WL-Hash eines Austauschgraphen (graph/io → canon.instanceWlHash); wirft bei ungültigem Graphen. */
export function wlHashOf(g: unknown, what: string): { json: UnitGraphJson; wlHash: string } {
  const parsed = parseUnitGraph(g);
  if (!parsed.ok) throw new Error(`${what}: Zugangsgraph ungültig: ${parsed.errors.join('; ')}`);
  return { json: parsed.graph, wlHash: unitGraphToInstance(parsed.graph).wlHash };
}

// --------------------------------------------------------------------------------------------- Extraktion

const KITCHEN: ReadonlySet<string> = new Set(['KUECHE', 'KOCHNISCHE']);
const LIVING: ReadonlySet<string> = new Set(['WOHNEN', 'ESSEN']);
const CIRC: ReadonlySet<string> = new Set(['DIELE', 'FLUR']);
const NOT_ROOM: ReadonlySet<string> = new Set(['FREISITZ', 'SCHACHT']);

const r4 = (x: number): number => {
  const v = Math.round(x * 1e4) / 1e4;
  return v === 0 ? 0 : v;
};

function nodeTypeMap(nodes: readonly GraphNode[]): Map<string, string> {
  return new Map(nodes.map((n) => [n.id, n.type as string]));
}

function kitchenOpen(room: Room, nodes: Map<string, string>, edges: readonly GraphEdge[], roomNode: Map<string, string>): boolean {
  const id = roomNode.get(room.id);
  if (id === undefined) return false;
  return edges.some((e) => e.kind === 'open' && (e.a === id || e.b === id) && LIVING.has(nodes.get(e.a === id ? e.b : e.a) ?? ''));
}

function kitchenLiving(nodes: Map<string, string>, edges: readonly { a: string; b: string; kind: string }[]): UnitSample['kitchenLiving'] {
  const ids = [...nodes.entries()];
  const kit = new Set(ids.filter(([, t]) => KITCHEN.has(t)).map(([id]) => id));
  const liv = new Set(ids.filter(([, t]) => LIVING.has(t)).map(([id]) => id));
  if (!kit.size || !liv.size) return null;
  const kinds = new Set(edges.filter((e) => (kit.has(e.a) && liv.has(e.b)) || (kit.has(e.b) && liv.has(e.a))).map((e) => e.kind));
  return kinds.has('open') ? 'open' : kinds.has('door') ? 'door' : 'none';
}

/** Messgrößen einer Wohnung. `shaftMinAreaM2` filtert die Schächte wie die Priors. */
export function sampleUnit(
  c: { caseId: string; state: string },
  v: Variant,
  rank: number,
  u: Unit,
  P: ProfileView,
  rules: RulesJson,
  shaftMinAreaM2: number,
): UnitSample {
  const shafts = v.floor.shafts.map((s) => s.rect).filter((r) => ((r.x1 - r.x0) * (r.y1 - r.y0)) / 1e6 >= shaftMinAreaM2 - 1e-9);
  const acc = u.graphs.access;
  const types = nodeTypeMap(acc.nodes);
  const roomNode = new Map<string, string>();
  for (const n of acc.nodes) if (n.roomId) roomNode.set(n.roomId, n.id);
  for (const n of acc.nodes) if (!n.roomId && types.has(n.id)) roomNode.set(n.id, n.id);
  const rooms: RoomSample[] = u.rooms
    .filter((r) => !NOT_ROOM.has(r.type))
    .map((r) => {
      const [short, long] = mrrSides(r.polygonNet.outer);
      const d = shafts.length ? Math.min(...shafts.map((s) => polygonRectDistance(r.polygonNet, s))) / 1000 : null;
      return {
        type: r.type,
        areaM2: r4(r.areaNet),
        aspect: r4(short > 0 ? long / short : 0),
        widthM: r4(r.minWidth / 1000),
        shaftDistM: d === null ? null : r4(d),
        kitchenOpen: KITCHEN.has(r.type) ? kitchenOpen(r, types, acc.edges, roomNode) : null,
      };
    })
    .sort((a, b) => (a.type < b.type ? -1 : a.type > b.type ? 1 : a.areaM2 - b.areaM2 || a.aspect - b.aspect));
  const net = u.rooms.filter((r) => !NOT_ROOM.has(r.type)).reduce((s, r) => s + r.areaNet, 0);
  const circ = u.rooms.filter((r) => CIRC.has(r.type)).reduce((s, r) => s + r.areaNet, 0);
  const tag = `${c.caseId}/${c.state} ${u.id}`;
  const raw = wlHashOf(unitGraphFromAccessGraph(acc, u.unitType, `${c.caseId}|${c.state}|${rank}|${u.id}`), tag);
  const norm = wlHashOf(normaliseKitchen(raw.json), `${tag} (Vergleichsform)`);
  const bad = u.rooms.filter((r) => r.type === 'BAD').map((r) => u.metrics.shaftDistances[r.id]).filter((x): x is number => typeof x === 'number');
  return {
    caseId: c.caseId,
    state: c.state,
    rank,
    variantId: v.id,
    unitId: u.id,
    unitType: u.unitType,
    zi: Number.parseInt(u.unitType, 10),
    synthesizer: u.synthesizer,
    patternId: u.patternId,
    derivationId: u.derivationId,
    netM2: r4(net),
    woflvM2: r4(u.metrics.woflv),
    circShare: r4(net > 0 ? circ / net : 0),
    appCircRatio: r4(u.metrics.circRatio),
    rooms,
    kitchenLiving: kitchenLiving(types, acc.edges),
    kitchenLivingNorm: kitchenLiving(new Map(norm.json.nodes.map((n) => [n.id, n.type as string])), norm.json.edges),
    graph: typed(raw.json),
    wlHash: raw.wlHash,
    graphNorm: typed(norm.json),
    wlHashNorm: norm.wlHash,
    ch3Ok: checkUnit(v, u, ['noDurchgangszimmer'], P, rules).length === 0,
    appShaftDistBadM: bad.length ? r4(Math.min(...bad) / 1000) : null,
    storage: u.metrics.storage
      ? { countedM2: r4(u.metrics.storage.countedM2), targetM2: r4(u.metrics.storage.targetM2), roomM2: r4(u.metrics.storage.roomM2), hwrM2: r4(u.metrics.storage.hwrM2), nicheM2: r4(u.metrics.storage.nicheM2) }
      : null,
  };
}

/** Alle Wohnungen der ersten `topN` Varianten eines Ergebnisses (Reihenfolge: Rang, Wohnungs-Id). */
export function sampleResult(
  c: { caseId: string; state: string },
  r: GenResult,
  topN: number,
  P: ProfileView,
  rules: RulesJson,
  shaftMinAreaM2: number,
): UnitSample[] {
  return r.variants.slice(0, topN).flatMap((v, i) =>
    [...v.floor.units].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0)).map((u) => sampleUnit(c, v, i + 1, u, P, rules, shaftMinAreaM2)));
}
