/**
 * Checkers for the unit invariants of architektur-generator §10.2 (GoldenExpectations.invariants) and helpers used
 * by the golden and integration tests. Pure functions over Variant data; law values come from the profile.
 */
import type { GoldenExpectations, GraphNode, Id, ProfileView, Rect, RulesJson, Typology, Unit, UnitNodeType, Variant } from '@/model';
import { GRID_MM } from '@/model';
import { areaMm2, clipIntersection, intersection, polygonArea, polygonBBox, rectToPolygon, rectsUnionArea } from '@/geom';
import { swingOverlap, swingSector, type SwingSector } from '@/gen/detail/swing';
import { CIRC_DEVIATION_RATIO, ROOM_DEVIATION_M2, UNIT_DEVIATION_M2 } from '@/score/deviations';

export type InvariantId = GoldenExpectations['invariants'][number];

export interface Violation { invariant: InvariantId; variantId: Id; unitId: Id; detail: string }

const TYPOLOGIES: readonly Typology[] = ['Einspaenner', 'Zweispaenner', 'Dreispaenner', 'Vierspaenner', 'Punkthaus', 'Laubengang', 'Mittelgang'];

/** Typologies of a variant (floor graph typology, niche label, skeleton key tokens). */
export function variantTypologies(v: Variant): Set<Typology> {
  const out = new Set<Typology>();
  if (v.floor.floorGraph.typology !== 'mixed') out.add(v.floor.floorGraph.typology);
  const tokens = [v.flags.niche, v.decisionPath.skeletonKey].join('|');
  for (const t of TYPOLOGIES) if (tokens.includes(t)) out.add(t);
  return out;
}

const NIGHT: ReadonlySet<UnitNodeType> = new Set(['SCHLAFEN', 'ZIMMER', 'SCHALTZIMMER']);
/** Rooms that may legitimately be reached only through a bedroom (en-suite bath/WC, closet, loggia). */
const BEHIND_BEDROOM_OK: ReadonlySet<string> = new Set(['BAD', 'WC', 'ABSTELL', 'FREISITZ', 'SCHACHT']);

function reachable(nodes: readonly GraphNode[], edges: readonly { a: Id; b: Id }[], root: Id, without?: Id): Set<Id> {
  const adj = new Map<Id, Id[]>();
  for (const n of nodes) adj.set(n.id, []);
  for (const e of edges) {
    if (e.a === without || e.b === without) continue;
    adj.get(e.a)?.push(e.b);
    adj.get(e.b)?.push(e.a);
  }
  const seen = new Set<Id>([root]);
  const q = [root];
  while (q.length) {
    const x = q.shift() as Id;
    for (const y of adj.get(x) ?? []) if (!seen.has(y)) {
      seen.add(y);
      q.push(y);
    }
  }
  return seen;
}

const gridOk = (x: number, origin: number): boolean => (((x - origin) % GRID_MM) + GRID_MM) % GRID_MM === 0;

/** Checks one unit; returns the violated invariants with a short German/English detail. */
export function checkUnit(v: Variant, u: Unit, which: readonly InvariantId[], P: ProfileView, rules: RulesJson): Violation[] {
  const out: Violation[] = [];
  const bad = (invariant: InvariantId, detail: string) => out.push({ invariant, variantId: v.id, unitId: u.id, detail });
  const has = (i: InvariantId) => which.includes(i);
  const roomById = new Map(u.rooms.map((r) => [r.id, r]));

  if (has('GED0') && (!u.graphs.fidelity.equalToCertified || u.graphs.fidelity.ged !== 0)) {
    bad('GED0', `ged=${u.graphs.fidelity.ged} missing=[${u.graphs.fidelity.missingEdges.join(',')}] extra=[${u.graphs.fidelity.extraEdges.join(',')}]`);
  }
  const acc = u.graphs.access;
  const typeOf = new Map(acc.nodes.map((n) => [n.id, n.type]));
  if (has('noForbiddenEdge')) {
    const tpl = rules.unitTemplates[u.unitType];
    for (const e of acc.edges) {
      const ta = typeOf.get(e.a);
      const tb = typeOf.get(e.b);
      for (const [x, y] of tpl?.accessGraph.forbidden ?? []) {
        if ((ta === x && tb === y) || (ta === y && tb === x)) bad('noForbiddenEdge', `${e.a}(${ta}) – ${e.b}(${tb})`);
      }
    }
  }
  if (has('noDurchgangszimmer')) {
    const all = reachable(acc.nodes, acc.edges, acc.root);
    for (const n of acc.nodes) {
      if (!NIGHT.has(n.type as UnitNodeType)) continue;
      const rest = reachable(acc.nodes, acc.edges, acc.root, n.id);
      for (const m of acc.nodes) {
        if (m.id === n.id || !all.has(m.id) || rest.has(m.id)) continue;
        if (!BEHIND_BEDROOM_OK.has(m.type)) bad('noDurchgangszimmer', `${m.id} nur über ${n.id} erreichbar`);
      }
    }
  }
  if (has('habitableOnFacade')) {
    for (const r of u.rooms) if (r.habitable && r.facadeLength <= 0) bad('habitableOnFacade', `${r.id} ohne Fassade`);
  }
  if (has('windowRatio')) {
    const ratio = P.get('law.window.ratio');
    for (const r of u.rooms) {
      if (!r.habitable) continue;
      const a = u.windows.filter((w) => w.roomId === r.id).reduce((s, w) => s + (w.roughWidth * w.roughHeight) / 1e6, 0);
      if (a + 1e-9 < ratio * r.areaNet) bad('windowRatio', `${r.id}: ${a.toFixed(2)} m² < ${ratio} · ${r.areaNet.toFixed(2)} m²`);
    }
  }
  if (has('escape35')) {
    const max = P.mm('law.escape.maxDistance');
    if (u.metrics.maxEscapeDistance > max) bad('escape35', `${u.metrics.maxEscapeDistance} mm > ${max} mm`);
  }
  if (has('shaftReach')) {
    const sm = P.get('design.shaftMaxDist');
    for (const id of Object.keys(u.metrics.shaftDistances).sort()) {
      const d = u.metrics.shaftDistances[id] as number;
      const t = roomById.get(id)?.type;
      const lim = t === 'BAD' || t === 'WC' ? sm.WC : t === 'KUECHE' || t === 'WOHNKUECHE' || t === 'KOCHNISCHE' ? sm.sink : null;
      if (lim !== null && d > Math.round(lim * 1000)) bad('shaftReach', `${id} (${t}): ${d} mm > ${Math.round(lim * 1000)} mm`);
    }
  }
  const rects: { id: Id; r: Rect }[] = u.rooms.flatMap((r) => r.axisRects.map((x) => ({ id: r.id, r: x })));
  if (has('noOverlap')) {
    for (let i = 0; i < rects.length; i++) for (let j = i + 1; j < rects.length; j++) {
      const a = rects[i]!;
      const b = rects[j]!;
      const x = intersection(a.r, b.r);
      if (x && areaMm2(x) > 0) bad('noOverlap', `${a.id} ∩ ${b.id}`);
    }
  }
  if (has('fullCoverage')) {
    // shafts inside the unit outline: since 03.11.2026 (Nutzer „Schächte nicht mehr darstellen“) a position hint inside
    // the wet room, so the rooms cover them; a shaft still cut out (no room, no gap) is excluded as before
    const shaftArea = v.floor.shafts.reduce((a, sh) => a + clipIntersection(u.polygon, rectToPolygon(sh.rect)).reduce((b, p) => b + polygonArea(p), 0), 0);
    const full = polygonArea(u.polygon);
    // RFC 017: a loggia leaf (inside the outline) covers unit area like a room (its wall-centre rect)
    const covered = rectsUnionArea([...rects.map((x) => x.r), ...u.freisitz.filter((fs) => fs.kind === 'loggia').map((fs) => fs.axisRect ?? fs.rect)]);
    const off = (area: number) => Math.abs(covered - area) / area > 0.01;
    if (full > 0 && off(full) && off(full - shaftArea)) bad('fullCoverage', `Räume ${(covered / 1e6).toFixed(2)} m² ≠ Wohnung ${(full / 1e6).toFixed(2)} m²`);
  }
  if (has('grid125')) {
    // Generated cut lines lie on the 125 mm grid of the slot's canonical frame, whose origin is a corner of the slot
    // box (the box edges are inner wall faces, 350 mm off the plate grid). Coordinates given by the floor (unit
    // outline incl. core/shaft notches) are kept exactly. A coordinate is valid if it is on the grid measured from
    // either box edge, on the absolute LOCAL grid, or a vertex coordinate of the unit polygon.
    const bb = polygonBBox(u.polygon);
    const vx = new Set(u.polygon.outer.map((p) => p.x));
    const vy = new Set(u.polygon.outer.map((p) => p.y));
    const okX = (x: number) => vx.has(x) || gridOk(x, bb.x0) || gridOk(x, bb.x1) || gridOk(x, 0);
    const okY = (y: number) => vy.has(y) || gridOk(y, bb.y0) || gridOk(y, bb.y1) || gridOk(y, 0);
    for (const { id, r } of rects) {
      if (![r.x0, r.x1].every(okX) || ![r.y0, r.y1].every(okY)) bad('grid125', `${id}: (${r.x0},${r.y0})–(${r.x1},${r.y1})`);
    }
  }
  return out;
}

/** All violations of a variant (every unit, every listed invariant; escape also on floor level). */
export function checkVariant(v: Variant, which: readonly InvariantId[], P: ProfileView, rules: RulesJson): Violation[] {
  const out = v.floor.units.flatMap((u) => checkUnit(v, u, which, P, rules));
  if (which.includes('escape35')) {
    for (const e of v.metrics.escape) if (e.status !== 'ok') out.push({ invariant: 'escape35', variantId: v.id, unitId: e.unitId, detail: `Fluchtweg ${e.maxDistance} mm` });
  }
  return out;
}

/** Share of units realised by GENERIC/search over all selected variants. */
export function fallbackShare(vs: readonly Variant[]): number {
  const units = vs.reduce((a, v) => a + v.floor.units.length, 0);
  const fb = vs.reduce((a, v) => a + v.floor.units.filter((u) => u.synthesizer === 'generic' || u.synthesizer === 'search').length, 0);
  return units === 0 ? 0 : fb / units;
}

/** All findings of a report, flattened. */
export function allFindings(v: Variant) {
  const r = v.report;
  return [...r.hard, ...r.warnings, ...r.info, ...r.notCheckable, ...r.passed];
}

/** Floor graph connectivity: every UNIT node reachable from the first STAIR/OUTSIDE node. */
export function floorGraphConnected(v: Variant): boolean {
  const g = v.floor.floorGraph;
  const root = g.nodes.find((n) => n.type === 'OUTSIDE') ?? g.nodes.find((n) => n.type === 'STAIR');
  if (!root) return false;
  const seen = reachable(g.nodes, g.edges, root.id);
  return g.nodes.filter((n) => n.type === 'UNIT').every((n) => seen.has(n.id));
}

// ---------------------------------------------------------------------------------------------------------------------
// review round 1: door backing and wet rooms at the shaft (test-side invariants; GoldenExpectations.invariants is a
// model union, so these run as GoldenExtra checks with known-gap gating – fixtures.ts)
// ---------------------------------------------------------------------------------------------------------------------

/** Sampling distance of the swing zone on both sides of an interior door (mm). */
export const DOOR_SAMPLE_MM = 400;

/**
 * doorBacked: 400 mm on both sides of every interior door centre lie inside one of the two rooms the door connects
 * (no door straight into a stair landing, a wall or a 50-mm sliver).
 */
export function unbackedDoors(v: Variant): { unitId: Id; doorId: Id; detail: string }[] {
  const out: { unitId: Id; doorId: Id; detail: string }[] = [];
  const inR = (r: Rect, x: number, y: number) => x > r.x0 && x < r.x1 && y > r.y0 && y < r.y1;
  for (const u of v.floor.units) {
    const byId = new Map(u.rooms.map((r) => [r.id, r]));
    for (const d of u.doors) {
      if (d.kind !== 'interior') continue;
      const wall = u.walls.find((w) => w.id === d.wallId) ?? v.floor.walls.find((w) => w.id === d.wallId);
      if (!wall) continue;
      const vertical = wall.a.x === wall.b.x;
      const s = DOOR_SAMPLE_MM;
      const pts: [number, number][] = vertical ? [[d.center.x - s, d.center.y], [d.center.x + s, d.center.y]] : [[d.center.x, d.center.y - s], [d.center.x, d.center.y + s]];
      const rooms = d.between.map((id) => byId.get(id)).filter((r): r is NonNullable<typeof r> => !!r);
      // a room is the UNION of its axis rects: a sample on the seam between two pieces of the same room (L-rooms,
      // rooms carved by a shaft void) is inside, so test the four diagonal 1-mm neighbours instead of the point
      const inRoom = (x: number, y: number) => rooms.some((r) =>
        [[-1, -1], [1, -1], [-1, 1], [1, 1]].every(([dx, dy]) => r.axisRects.some((q) => inR(q, x + (dx as number), y + (dy as number)))));
      const bad = pts.filter(([x, y]) => !inRoom(x, y));
      if (bad.length) out.push({ unitId: u.id, doorId: d.id, detail: `${d.between.join('/')} @ ${d.center.x},${d.center.y}` });
    }
  }
  return out;
}

/**
 * noDoorSwingOverlap (Phase C Fixer 2): no two door leaves of a unit sweep the same floor area (quarter discs as drawn,
 * 9 × 9 samples; entrance, interior and Freisitz doors; sliding doors have no swing).
 */
export function doorSwingOverlaps(v: Variant): { unitId: Id; detail: string }[] {
  const out: { unitId: Id; detail: string }[] = [];
  const wallById = new Map([...v.floor.walls, ...v.floor.units.flatMap((u) => u.walls)].map((w) => [w.id, w]));
  for (const u of v.floor.units) {
    const rects = new Map(u.rooms.map((r) => [r.id, r.axisRects]));
    const secs = u.doors.map((d) => swingSector(d, wallById.get(d.wallId), rects.get(d.swingInto))).filter((x): x is SwingSector => !!x);
    for (let i = 0; i < secs.length; i++) for (let j = i + 1; j < secs.length; j++) {
      const a = secs[i]!;
      const b = secs[j]!;
      const n = Math.max(swingOverlap(a, b), swingOverlap(b, a));
      if (n > 0) out.push({ unitId: u.id, detail: `${a.doorId} ∩ ${b.doorId} (${n}/81 Stichproben)` });
    }
  }
  return out;
}

/** wetAtShaft: units with shafts whose Bad/WC shares no wall with any of them (axis gap > 250 mm). */
export function wetNotAtShaft(v: Variant): Id[] {
  const shafts = new Map(v.floor.shafts.map((s) => [s.id, s.rect]));
  const gap = (a: Rect, b: Rect) => Math.max(0, b.x0 - a.x1, a.x0 - b.x1) + Math.max(0, b.y0 - a.y1, a.y0 - b.y1);
  return v.floor.units.filter((u) => {
    const own = u.shaftIds.map((id) => shafts.get(id)).filter((r): r is Rect => !!r);
    const wet = u.rooms.filter((r) => r.type === 'BAD' || r.type === 'WC');
    if (!own.length || !wet.length) return false;
    return !wet.some((r) => r.axisRects.some((q) => own.some((s) => gap(q, s) <= 250)));
  }).map((u) => u.id);
}

/**
 * Fixer round 2 (review, wall order „nie die Fassade“): unit shafts moved into a bath (kind 'unit', planShaftsAtWet)
 * never stand within one outer wall of the facade (axis gap to a facade edge ≤ the outer wall thickness).
 */
export function unitShaftsOnFacade(v: Variant): Id[] {
  const tOuter = Math.max(300, ...v.floor.walls.filter((w) => w.kind === 'outer').map((w) => w.thickness));
  const segGap = (r: Rect, a: { x: number; y: number }, b: { x: number; y: number }) => {
    const s = { x0: Math.min(a.x, b.x), y0: Math.min(a.y, b.y), x1: Math.max(a.x, b.x), y1: Math.max(a.y, b.y) };
    return Math.max(0, s.x0 - r.x1, r.x0 - s.x1) + Math.max(0, s.y0 - r.y1, r.y0 - s.y1);
  };
  return v.floor.shafts
    .filter((sh) => sh.kind === 'unit' && v.floor.facades.some((f) => segGap(sh.rect, f.seg.a, f.seg.b) <= tOuter))
    .map((sh) => sh.id);
}

/**
 * Fixer 1 (Review Phase E): a variant WITHOUT Sonderlösung has no room above ROOM_DEVIATION_M2 (e.g. Schlafen ≤ 25 m²),
 * no unit above UNIT_DEVIATION_M2 (e.g. 2 Zi ≤ 90 m²) and no unit circulation share above CIRC_DEVIATION_RATIO; a
 * variant that has one is a Sonderlösung that lists it.
 */
export function plausibilityViolations(v: Variant): string[] {
  const out: string[] = [];
  const listed = new Set((v.sonderloesung?.deviations ?? []).map((d) => `${d.ruleId}|${d.unitId ?? ''}|${d.roomId ?? ''}`));
  for (const u of v.floor.units) {
    const nwf = u.rooms.reduce((a, r) => a + r.areaNet, 0);
    const ucap = UNIT_DEVIATION_M2[u.unitType];
    if (ucap !== undefined && nwf > ucap && !listed.has(`ENTWURF-WOHNUNGSGROESSE|${u.id}|`)) out.push(`${v.id}/${u.id}: ${u.unitType} ${nwf.toFixed(1)} m² > ${ucap} ohne Sonderlösung`);
    if (u.unitType !== '1Zi' && u.metrics.circRatio > CIRC_DEVIATION_RATIO && !listed.has(`ENTWURF-ERSCHLIESSUNG|${u.id}|`)) out.push(`${v.id}/${u.id}: Erschließung ${(u.metrics.circRatio * 100).toFixed(0)} % ohne Sonderlösung`);
    for (const r of u.rooms) {
      const cap = ROOM_DEVIATION_M2[r.type];
      if (cap !== undefined && r.areaNet > cap && !listed.has(`ENTWURF-RAUMGROESSE|${u.id}|${r.id}`)) out.push(`${v.id}/${r.id}: ${r.type} ${r.areaNet.toFixed(1)} m² > ${cap} ohne Sonderlösung`);
    }
  }
  return out;
}
