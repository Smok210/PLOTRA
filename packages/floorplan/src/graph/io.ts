/**
 * Import und Export von Wohnungsgraphen als JSON (datensaetze-integration §2.6, §3 AP-9): Austauschformat
 * `bkgh-unit-graph/1` zwischen der Offline-Pipeline (`datapipeline/`, Python) und der App. Zertifizierung und
 * WL-Hash gibt es nur in TypeScript; die Pipeline liefert nur Graphen und übernimmt die Urteile (external.ts).
 *
 * Format (eine Wohnung = ein JSON-Objekt; in JSONL eine Zeile je Wohnung):
 *
 * ```json
 * { "schema": "bkgh-unit-graph/1", "id": "sdv3:12345", "unitType": "3Zi",
 *   "nodes": [ { "id": "ext", "type": "EXT" }, { "id": "d", "type": "DIELE", "areaM2": 6.5 },
 *              { "id": "k+e+w", "type": "WOHNKUECHE", "members": ["k", "e", "w"] }, … ],
 *   "edges": [ { "a": "ext", "b": "d", "kind": "entrance" }, { "a": "d", "b": "k+e+w", "kind": "door" }, … ],
 *   "shaftAdjacent": ["b"], "meta": { "source": "SDv3", "site_id": 42 } }
 * ```
 *
 *  - `schema` Pflicht, genau `bkgh-unit-graph/1`. Unbekannte Felder sind Fehler (strikt), Zusatzdaten nur in `meta`.
 *  - `unitType` `1Zi` … `5Zi` (Zimmerzahl nach BKG-H, bestimmt die Vorlage in rules.json `unitTemplates`).
 *  - `nodes[].type` ist ein `UnitNodeType` (design/model.ts §1): Raumtyp oder `EXT`. Genau ein `EXT`-Knoten, und
 *    zwar mit der Id `ext` (reserviert, wie in den Vorlageninstanzen).
 *  - `nodes[].members` (optional): Ids der Vorlagenknoten, die ein zusammengelegter Raum realisiert (z. B. offene
 *    Wohnküche = `["k","e","w"]`). Ohne Angabe gilt die Id an `+` geteilt (`k+e` → `["k","e"]`). Mehrere
 *    Members zählen im WL-Hash (`KUECHE*2`) und bei C-H2 (Member-Typen) wie in den Vorlageninstanzen.
 *  - `nodes[].areaM2`, `nodes[].widthM` (optional, ≥ 0): Netto-Fläche bzw. MRR-Kurzseite, nur Information
 *    (Benchmark), keine Prüfung.
 *  - `edges[].kind` `door` | `open` | `entrance`; ungerichtet. `entrance` genau dann, wenn eine Seite EXT ist.
 *    Je Knotenpaar höchstens eine Kante, keine Schleifen.
 *  - `shaftAdjacent` (optional): Knoten mit Schachtkontakt (Information; C-H8 ist Geometrie und wird hier nicht
 *    geprüft).
 *  - `meta` (optional): flache Werte (string, Zahl, bool, null), werden nicht ausgewertet.
 *
 * Export: `stringifyUnitGraph` schreibt kanonisch (Schlüssel sortiert, Knoten nach Id, Kanten nach (a, b, kind) mit
 * a < b, Zahlen auf 2 Nachkommastellen), damit zwei Läufe byte-gleiche Dateien liefern.
 */
import { z } from 'zod';
import { cmpStr, stableStringify } from '@/core';
import {
  UNIT_TYPE_KEYS,
  type AccessGraph, type GraphInstance, type GraphInstanceEdge, type GraphInstanceNode, type UnitNodeType, type UnitTypeKey,
} from '@/model';
import { instanceWlHash } from './canon';
import { accessGraphIdMap } from './certify';
import { mergePatternOf } from './expand';

export const UNIT_GRAPH_SCHEMA = 'bkgh-unit-graph/1' as const;

/** All `UnitNodeType` values (design/model.ts §1); the type check below keeps the list exhaustive. */
const UNIT_NODE_TYPES = [
  'EXT', 'WOHNEN', 'WOHNKUECHE', 'ESSEN', 'KUECHE', 'KOCHNISCHE', 'SCHLAFEN', 'ZIMMER', 'SCHALTZIMMER',
  'DIELE', 'FLUR', 'BAD', 'WC', 'ABSTELL', 'FREISITZ', 'SCHACHT',
] as const satisfies readonly UnitNodeType[];
type Missing = Exclude<UnitNodeType, (typeof UNIT_NODE_TYPES)[number]>;
const _exhaustive: Missing extends never ? true : never = true;
void _exhaustive;

const idSchema = z.string().min(1).max(64).regex(/^[A-Za-z0-9_.:#+-]+$/, 'Id: nur Buchstaben, Ziffern und _ . : # + -');
const nonNeg = z.number().finite().nonnegative();

const nodeSchema = z.strictObject({
  id: idSchema,
  type: z.enum(UNIT_NODE_TYPES),
  members: z.array(idSchema).min(1).optional(),
  areaM2: nonNeg.optional(),
  widthM: nonNeg.optional(),
});
const edgeSchema = z.strictObject({ a: idSchema, b: idSchema, kind: z.enum(['door', 'open', 'entrance']) });

/** zod schema of `bkgh-unit-graph/1` (structure only; the graph checks follow in parseUnitGraph). */
export const unitGraphJsonSchema = z.strictObject({
  schema: z.literal(UNIT_GRAPH_SCHEMA),
  id: z.string().min(1).max(200),
  unitType: z.enum(UNIT_TYPE_KEYS as unknown as [UnitTypeKey, ...UnitTypeKey[]]),
  nodes: z.array(nodeSchema).min(1).max(64),
  edges: z.array(edgeSchema).max(256),
  shaftAdjacent: z.array(idSchema).optional(),
  meta: z.record(z.string(), z.union([z.string(), z.number().finite(), z.boolean(), z.null()])).optional(),
});

export type UnitGraphJson = z.infer<typeof unitGraphJsonSchema>;

export type ParseUnitGraphResult = { ok: true; graph: UnitGraphJson } | { ok: false; errors: string[] };

function pathOf(path: readonly PropertyKey[]): string {
  if (!path.length) return '$';
  return path.map((p) => (typeof p === 'number' ? `[${p}]` : `.${String(p)}`)).join('').replace(/^\./, '');
}

/**
 * Validates `json` (already parsed) as `bkgh-unit-graph/1`: zod structure first, then graph consistency (unique
 * ids, exactly one EXT with id `ext`, known edge endpoints, no loops or parallel edges, `entrance` ⇔ EXT edge,
 * shaftAdjacent on known nodes). Errors are German, sorted, with JSON paths. Never throws.
 */
export function parseUnitGraph(json: unknown): ParseUnitGraphResult {
  const res = unitGraphJsonSchema.safeParse(json);
  if (!res.success) {
    const errors = res.error.issues.map((i) => `${pathOf(i.path)}: ${i.message}`).sort(cmpStr);
    return { ok: false, errors: [...new Set(errors)] };
  }
  const g = res.data;
  const errors: string[] = [];
  const types = new Map<string, string>();
  g.nodes.forEach((n, i) => {
    if (types.has(n.id)) errors.push(`nodes[${i}].id: doppelte Knoten-Id '${n.id}'`);
    types.set(n.id, n.type);
  });
  const ext = g.nodes.filter((n) => n.type === 'EXT');
  if (ext.length !== 1) errors.push(`nodes: genau ein Knoten vom Typ EXT erwartet (gefunden ${ext.length})`);
  else if (ext[0]?.id !== 'ext') errors.push(`nodes: der EXT-Knoten muss die Id 'ext' tragen (gefunden '${ext[0]?.id ?? ''}')`);
  g.nodes.forEach((n, i) => {
    if (n.id === 'ext' && n.type !== 'EXT') errors.push(`nodes[${i}].id: 'ext' ist für den EXT-Knoten reserviert`);
  });
  const pairs = new Set<string>();
  g.edges.forEach((e, i) => {
    const ta = types.get(e.a);
    const tb = types.get(e.b);
    if (ta === undefined) errors.push(`edges[${i}].a: unbekannter Knoten '${e.a}'`);
    if (tb === undefined) errors.push(`edges[${i}].b: unbekannter Knoten '${e.b}'`);
    if (e.a === e.b) errors.push(`edges[${i}]: Schleife an '${e.a}'`);
    const key = e.a < e.b ? `${e.a}\u0000${e.b}` : `${e.b}\u0000${e.a}`;
    if (pairs.has(key)) errors.push(`edges[${i}]: mehrere Kanten zwischen '${e.a}' und '${e.b}'`);
    pairs.add(key);
    if (ta !== undefined && tb !== undefined) {
      const touchesExt = ta === 'EXT' || tb === 'EXT';
      if (touchesExt && e.kind !== 'entrance') errors.push(`edges[${i}].kind: Kante am EXT-Knoten muss 'entrance' sein`);
      if (!touchesExt && e.kind === 'entrance') errors.push(`edges[${i}].kind: 'entrance' nur am EXT-Knoten`);
    }
  });
  (g.shaftAdjacent ?? []).forEach((id, i) => {
    if (!types.has(id)) errors.push(`shaftAdjacent[${i}]: unbekannter Knoten '${id}'`);
  });
  if (errors.length) return { ok: false, errors: [...new Set(errors)].sort(cmpStr) };
  return { ok: true, graph: g };
}

/** Members of a node: explicit list, otherwise the id split at '+' (EXT → ['ext']). */
function membersOf(n: UnitGraphJson['nodes'][number]): string[] {
  if (n.type === 'EXT') return ['ext'];
  return n.members ? [...n.members] : n.id.split('+');
}

/**
 * Validated unit graph → GraphInstance (the form `certify` and `instanceWlHash` work on). Nodes and edges are
 * sorted, `entrance` edges are oriented ext first, `id` = '<unitType>#<wlHash8>' like template instances.
 */
export function unitGraphToInstance(g: UnitGraphJson): GraphInstance {
  const nodes: GraphInstanceNode[] = g.nodes
    .map((n) => ({ id: n.id, type: n.type as UnitNodeType, members: membersOf(n) }))
    .sort((x, y) => cmpStr(x.id, y.id));
  const edges: GraphInstanceEdge[] = g.edges
    .map((e) => (e.b === 'ext' ? { a: e.b, b: e.a, kind: e.kind } : { a: e.a, b: e.b, kind: e.kind }))
    .sort((x, y) => cmpStr(x.a, y.a) || cmpStr(x.b, y.b) || cmpStr(x.kind, y.kind));
  const inst: GraphInstance = {
    id: '',
    unitType: g.unitType,
    nodes,
    accessEdges: edges,
    shaftAdjacent: [...new Set(g.shaftAdjacent ?? [])].sort(cmpStr),
    choices: { source: 'external' },
    mergePattern: mergePatternOf(nodes),
    wlHash: '',
    graphSoft: 0,
  };
  inst.wlHash = instanceWlHash(inst);
  inst.id = `${g.unitType}#${inst.wlHash.slice(0, 8)}`;
  return inst;
}

/** Optional per-node information carried along on export (keyed by instance node id). */
export interface UnitGraphNodeInfo {
  areaM2?: number;
  widthM?: number;
}

/** Fixed rounding to 0.01 (no -0) for byte-stable exports. */
function r2(x: number): number {
  const v = Math.round(x * 100) / 100;
  return v === 0 ? 0 : v;
}

/**
 * GraphInstance (template instance, contract graph or realised graph in tag space) → `bkgh-unit-graph/1`.
 * `members` is written only where it differs from the id split at '+'. Numbers are rounded to 0.01.
 */
export function unitGraphFromInstance(
  g: Pick<GraphInstance, 'unitType' | 'nodes' | 'accessEdges' | 'shaftAdjacent'>,
  id: string,
  opts: { info?: Readonly<Record<string, UnitGraphNodeInfo>>; meta?: UnitGraphJson['meta'] } = {},
): UnitGraphJson {
  const nodes = [...g.nodes]
    .sort((x, y) => cmpStr(x.id, y.id))
    .map((n) => {
      const out: UnitGraphJson['nodes'][number] = { id: n.type === 'EXT' ? 'ext' : n.id, type: n.type };
      if (n.type !== 'EXT' && n.members.join('+') !== n.id) out.members = [...n.members];
      const inf = opts.info?.[n.id];
      if (inf?.areaM2 !== undefined) out.areaM2 = r2(inf.areaM2);
      if (inf?.widthM !== undefined) out.widthM = r2(inf.widthM);
      return out;
    });
  const extIds = new Set(g.nodes.filter((n) => n.type === 'EXT').map((n) => n.id));
  const norm = (x: string) => (extIds.has(x) ? 'ext' : x);
  const edges = g.accessEdges
    .map((e) => {
      const a = norm(e.a);
      const b = norm(e.b);
      return a <= b ? { a, b, kind: e.kind } : { a: b, b: a, kind: e.kind };
    })
    .sort((x, y) => cmpStr(x.a, y.a) || cmpStr(x.b, y.b) || cmpStr(x.kind, y.kind));
  const out: UnitGraphJson = { schema: UNIT_GRAPH_SCHEMA, id, unitType: g.unitType, nodes, edges };
  if (g.shaftAdjacent.length) out.shaftAdjacent = [...new Set(g.shaftAdjacent.map(norm))].sort(cmpStr);
  if (opts.meta && Object.keys(opts.meta).length) out.meta = { ...opts.meta };
  return out;
}

/**
 * Realised access graph (graph/extract) → `bkgh-unit-graph/1` in tag space (same node ids as
 * `accessGraphToInstance`/`graphFidelity`); room areas from `GraphNode.area` (m²). Edges of kind 'adj'/'facade'
 * are dropped. Used by the realism benchmark (AP-10) to export generated units.
 */
export function unitGraphFromAccessGraph(access: AccessGraph, unitType: UnitTypeKey, id: string, meta?: UnitGraphJson['meta']): UnitGraphJson {
  const idMap = accessGraphIdMap(access);
  const nodes: GraphInstanceNode[] = [];
  const info: Record<string, UnitGraphNodeInfo> = {};
  for (const n of access.nodes) {
    const nid = idMap.get(n.id) as string;
    nodes.push({ id: nid, type: n.type as UnitNodeType, members: nid === 'ext' ? ['ext'] : nid.split('+') });
    if (n.area !== undefined) info[nid] = { areaM2: n.area };
  }
  const accessEdges: GraphInstanceEdge[] = [];
  for (const e of access.edges) {
    if (e.kind !== 'door' && e.kind !== 'open' && e.kind !== 'entrance') continue;
    const a = idMap.get(e.a);
    const b = idMap.get(e.b);
    if (a === undefined || b === undefined) continue;
    accessEdges.push({ a, b, kind: e.kind });
  }
  return unitGraphFromInstance({ unitType, nodes, accessEdges, shaftAdjacent: [] }, id, meta ? { info, meta } : { info });
}

/** Canonical JSON text of a unit graph (sorted keys; arrays as produced by the exporters). No trailing newline. */
export function stringifyUnitGraph(g: UnitGraphJson): string {
  return stableStringify(g);
}
