/**
 * RFC 014 U4 (Referenzmodus, WP-E9) – reference candidates of one slot context. INTERNAL TEST BUILD ONLY.
 *
 *   retrieve (k nearest Swiss units) → orient (D4) → rasterise + band stretch + 125-mm snap + clip to the slot
 *   (adapt.ts) → map onto a certified instance, absorb extra rooms (match.ts) → simplify to ≤ 3 rects per room →
 *   gen/unit deriveFixedLayout (contact repair incl. DE minima/caps, C-H8 shaft reach, intents, furniture probes,
 *   design flags, polish) → ≤ kAdapted derivations tagged with a TraceStep source {kind: 'reference', …, sketch}.
 *
 * The candidates then run through the normal pipeline (assembly, detail, rules, score, selection) and compete with
 * the pattern/zone layouts on the same cost and score. Legal findings stay hard downstream; deviations from office
 * rules are weighted like for every other layout. Deterministic: no randomness, stable orders, integer geometry.
 */
import type {
  CertifiedInstance, DeriveResult, GenBudget, LibraryCertification, ProfileView, ProjectOptions, ReferenceModeRules, ReferenceSketch,
  Rejection, RoomType, SlotContext, TraceSource, TraceStep, UnitDerivation,
} from '@/model';
import { aggregateRejections, fmtNum, rejection, resolveProjectOptions, roundScore, trace } from '@/core';
import { deriveFixedLayout, designFlagCount, instanceIntents, type FixedPiece } from '@/gen/unit';
import { groupRects, groupRectsMax, orientUnit, pairKey, rasterise, rowRuns, simplify, type CellGrid, type Grouped, type OrientedUnit } from './adapt';
import { referenceLibrary, type RefUnit, type ReferenceLibrary } from './library';
import { classOf, contacts, countsCompatible, entryContacts, instanceInfo, matchInstance, refCounts, repairEntrance, type MatchEnv, type RefRoomView } from './match';
import { entryLine, orientations, retrieve, slotView, type Orientation, type Retrieved } from './retrieve';

const DEFAULT_K = 8;
const DEFAULT_K_ADAPTED = 3;
/** distinct matching signatures tried per reference unit (class-compatible instances, best graphSoft first) */
const MAX_INSTANCES_SCANNED = 400;
/** matched instances evaluated per reference unit (best door agreement first) */
const MAX_INSTANCES_EVALUATED = 1;
/** polish sweeps of a reference layout (run-time budget, WP-E12) */
const MAX_POLISH = 6;
/**
 * deterministic work cap per context (WP-E12, ≤ +1,5 s per floor): exact evaluations (repair + evaluation + polish)
 * of adapted layouts; the cheap retrieval/raster/matching stages are not counted
 */
const MAX_LAYOUT_ATTEMPTS = 4;
/** prior of a reference layout: base + (1 − similarity) · span (pattern priors are 0 … 0,1) */
const PRIOR_BASE = 0.05;
const PRIOR_SPAN = 0.25;
/** adaptation cost per unit of band stretch beyond the limit and per absorbed area share */
const STRETCH_COST = 0.6;
const ABSORB_COST = 0.5;
/** room pieces: at most this many rects per room, pieces narrower than this move to a neighbour (mm) */
const MAX_RECTS = 3;
const MIN_PIECE = 600;

/** Fixer 1: minimum similarity of a retrieved Vorbild (rules.json referenceMode.minSimilarity overrides). */
export const MIN_SIMILARITY = 0.4;
/**
 * Fixer 1: fidelity limits of an adapted layout against its Vorbild (area SHARE of a room group in the unit, result /
 * Vorbild, for groups with ≥ FID_MIN_SHARE of the Vorbild): every group within [lo, hi]; Wohnen and Diele/Flur may not
 * absorb more than +25 % share nor +40 % absolute area (surplus must not end up in living room or circulation).
 */
export const FIDELITY = Object.freeze({ lo: 0.7, hi: 1.4, absorbHi: 1.25, absorbAbsHi: 1.4, minShare: 0.04 });

type FidGroup = 'wohnen' | 'schlafen' | 'diele' | 'nass';
const FID_GROUP: Partial<Record<RoomType, FidGroup>> = {
  WOHNEN: 'wohnen', WOHNKUECHE: 'wohnen', ESSEN: 'wohnen', KUECHE: 'wohnen', KOCHNISCHE: 'wohnen',
  SCHLAFEN: 'schlafen', ZIMMER: 'schlafen', SCHALTZIMMER: 'schlafen', DIELE: 'diele', FLUR: 'diele', BAD: 'nass', WC: 'nass',
};
const FID_DE: Record<FidGroup, string> = { wohnen: 'Wohnen/Kochen/Essen', schlafen: 'Schlafräume', diele: 'Diele/Flur', nass: 'Bad/WC' };
const DOOR_NORM: Partial<Record<RoomType, string>> = { WOHNKUECHE: 'WOHNEN', ESSEN: 'WOHNEN', SCHLAFEN: 'ZIMMER', SCHALTZIMMER: 'ZIMMER', FLUR: 'DIELE' };
const normT = (t: RoomType) => DOOR_NORM[t] ?? t;
const pairT = (a: string, b: string) => (a < b ? `${a}|${b}` : `${b}|${a}`);

/**
 * Fidelity of an adapted layout to its Vorbild: area changes per room group, door agreement against the Vorbild door
 * graph (by normalised room type, not against the certified instance), and a reason to reject (lost WC or closed
 * kitchen, group share outside the limits).
 */
export function fidelity(u: RefUnit, d: Pick<UnitDerivation, 'rooms' | 'intents'>): { reject_de: string | null; doorAgreement: number; areas_de: string } {
  const area = (rs: readonly { x0: number; y0: number; x1: number; y1: number }[]) => rs.reduce((a, r) => a + (r.x1 - r.x0) * (r.y1 - r.y0), 0);
  const refG = new Map<FidGroup, number>();
  const resG = new Map<FidGroup, number>();
  let refTot = 0;
  let resTot = 0;
  for (const r of u.rooms) {
    if (!r.type) continue;
    refTot += r.area;
    const g = FID_GROUP[r.type];
    if (g) refG.set(g, (refG.get(g) ?? 0) + r.area);
  }
  for (const r of d.rooms) {
    const a = area(r.rects);
    resTot += a;
    const g = FID_GROUP[r.type];
    if (g) resG.set(g, (resG.get(g) ?? 0) + a);
  }
  const refTypes = new Set(u.rooms.map((r) => r.type).filter((t): t is RoomType => !!t));
  const resTypes = new Set(d.rooms.map((r) => r.type));
  const lost: string[] = [];
  if (refTypes.has('WC') && refTypes.has('BAD') && !resTypes.has('WC')) lost.push('separates WC');
  if (refTypes.has('KUECHE') && !resTypes.has('KUECHE')) lost.push('geschlossene Küche');
  const parts: string[] = [];
  let reject: string | null = lost.length ? `Raumarten des Vorbilds gehen verloren (${lost.join(', ')})` : null;
  const scale = refTot > 0 ? resTot / refTot : 1;
  for (const g of ['wohnen', 'schlafen', 'diele', 'nass'] as const) {
    const a0 = refG.get(g) ?? 0;
    const a1 = resG.get(g) ?? 0;
    if (a0 <= 0) continue;
    const abs = a1 / a0;
    parts.push(`${FID_DE[g]} ${fmtNum(a0 / 1e6, 1)} → ${fmtNum(a1 / 1e6, 1)} m² (${abs >= 1 ? '+' : '−'}${fmtNum(Math.abs(abs - 1) * 100, 0)} %)`);
    if (reject || refTot <= 0 || a0 / refTot < FIDELITY.minShare) continue;
    const share = abs / scale;
    const hi = g === 'wohnen' || g === 'diele' ? FIDELITY.absorbHi : FIDELITY.hi;
    if (share < FIDELITY.lo || share > hi || ((g === 'wohnen' || g === 'diele') && abs > FIDELITY.absorbAbsHi)) {
      reject = `${FID_DE[g]} ${fmtNum(a0 / 1e6, 1)} → ${fmtNum(a1 / 1e6, 1)} m² weicht vom Vorbild ab (Flächenanteil ×${fmtNum(share, 2)}, zulässig ${fmtNum(FIDELITY.lo, 2)}–${fmtNum(hi, 2)})`;
    }
  }
  // doors: Vorbild door graph by normalised type vs the realised intents
  const typeOfTag = new Map<string, RoomType>();
  for (const r of d.rooms) {
    typeOfTag.set(r.tag, r.type);
    for (const t of r.mergedTags ?? []) typeOfTag.set(t, r.type);
  }
  const have = new Map<string, number>();
  for (const it of d.intents) {
    if (it.kind !== 'door' && it.kind !== 'open') continue;
    const ta = typeOfTag.get(it.a);
    const tb = typeOfTag.get(it.b);
    if (!ta || !tb || ta === tb) continue;
    const k = pairT(normT(ta), normT(tb));
    have.set(k, (have.get(k) ?? 0) + 1);
  }
  let nRef = 0;
  let hit = 0;
  for (const [a, b] of u.doors) {
    const ta = u.rooms[a]?.type;
    const tb = u.rooms[b]?.type;
    if (!ta || !tb) continue;
    nRef++;
    const k = pairT(normT(ta), normT(tb));
    const n = have.get(k) ?? 0;
    if (n > 0) {
      hit++;
      have.set(k, n - 1);
    }
  }
  return { reject_de: reject, doorAgreement: nRef ? Math.round((hit / nRef) * 1000) / 1000 : 1, areas_de: parts.join(', ') || '–' };
}

export interface ReferenceDeriveResult {
  derivations: UnitDerivation[];
  rejections: Rejection[];
  /** reference units retrieved / adapted successfully */
  retrieved: number;
  adapted: number;
}

const EMPTY_RESULT: ReferenceDeriveResult = { derivations: [], rejections: [], retrieved: 0, adapted: 0 };

function sketchOf(ou: OrientedUnit): ReferenceSketch {
  const r = (v: number) => Math.round(v);
  return {
    bbox: { x0: 0, y0: 0, x1: r(ou.W), y1: r(ou.D) },
    rooms: ou.rooms.filter((x) => x.type !== null).map((x) => ({ type: x.type as RoomType, outline: x.ring.map((p) => ({ x: r(p.x), y: r(p.y) })) })),
    entrance: { x: r(ou.entrance.x), y: r(ou.entrance.y) },
  };
}

const D4_DE = ['ungedreht', 'um 90° gedreht', 'um 180° gedreht', 'um 270° gedreht', 'gespiegelt', 'gespiegelt und um 90° gedreht', 'gespiegelt und um 180° gedreht', 'gespiegelt und um 270° gedreht'];

function pct(f: number): string {
  return `${f >= 1 ? '+' : '−'}${fmtNum(Math.abs(f - 1) * 100, 0)} %`;
}

function attribution(rules: ReferenceModeRules | undefined, u: RefUnit): string {
  const tpl = rules?.attribution_de ?? 'Vorbild: Swiss Dwellings v3 / 3C-SD (CC BY 4.0), Site {siteId}; verändert.';
  return tpl.replace('{siteId}', String(u.siteId));
}

/** Rooms of the reference as grid groups 'r<k>'. */
function refRooms(u: RefUnit, g: Grouped): RefRoomView[] {
  const area = new Map<string, number>();
  for (let j = 0; j + 1 < g.ys.length; j++) for (let i = 0; i + 1 < g.xs.length; i++) {
    const id = (g.cells[j] as string[])[i] as string;
    if (!id) continue;
    area.set(id, (area.get(id) ?? 0) + ((g.xs[i + 1] as number) - (g.xs[i] as number)) * ((g.ys[j + 1] as number) - (g.ys[j] as number)));
  }
  const out: RefRoomView[] = [];
  for (const [id, a] of [...area.entries()].sort((x, y) => (x[0] < y[0] ? -1 : 1))) {
    const t = id === CARVED_WC ? 'WC' : (u.rooms[Number(id.slice(1))]?.type ?? null);
    out.push({ id, type: t, cls: classOf(t), area: a });
  }
  return out;
}

/** grid id of a WC carved from the reference circulation (DE programme completion) */
const CARVED_WC = 'rWC';
const WC_CARVE_MIN = 1.5e6;
const WC_CARVE_MAX = 4e6;
const WC_CARVE_MIN_SIDE = 850;
/** circulation area that must remain after the carve (mm²) */
const CIRC_REST_MIN = 4e6;

/**
 * DE programme completion (RFC 014 § 6.1 "deMinima"): the DE templates of 4/5 Zi ask for a separate WC; a Swiss
 * unit with one bath and no closet gets one cell of its circulation (beside the bath preferably, not at the entry,
 * 1,5–4 m², ≥ 0,85 m wide, the rest stays connected and ≥ 4 m²) as WC. Returns the carved area or 0.
 */
function carveWc(g: Grouped, rooms: readonly RefRoomView[], entry: { side: 'S' | 'N' | 'W' | 'E'; c: number }): number {
  const circ = new Set(rooms.filter((r) => r.cls === 'C').map((r) => r.id));
  const wet = new Set(rooms.filter((r) => r.cls === 'W').map((r) => r.id));
  const H = g.ys.length - 1;
  const Wn = g.xs.length - 1;
  let best: { i: number; j: number; score: number } | null = null;
  for (let j = 0; j < H; j++) for (let i = 0; i < Wn; i++) {
    const id = (g.cells[j] as string[])[i] as string;
    if (!circ.has(id)) continue;
    const w = (g.xs[i + 1] as number) - (g.xs[i] as number);
    const h = (g.ys[j + 1] as number) - (g.ys[j] as number);
    if (w * h < WC_CARVE_MIN || w * h > WC_CARVE_MAX || Math.min(w, h) < WC_CARVE_MIN_SIDE) continue;
    const onEntry = (entry.side === 'S' && g.ys[j] === entry.c) || (entry.side === 'N' && g.ys[j + 1] === entry.c) || (entry.side === 'W' && g.xs[i] === entry.c) || (entry.side === 'E' && g.xs[i + 1] === entry.c);
    if (onEntry) continue;
    let nearWet = 0;
    let sameNb = 0;
    for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]] as const) {
      const o = (g.cells[j + dy] as string[] | undefined)?.[i + dx];
      if (o && wet.has(o)) nearWet = 1;
      if (o === id) sameNb++;
    }
    if (!sameNb) continue;
    // the circulation room must stay connected and large enough without this cell
    const rest = rooms.find((r) => r.id === id);
    if (!rest || rest.area - w * h < CIRC_REST_MIN) continue;
    (g.cells[j] as string[])[i] = CARVED_WC;
    const ok = connectedId(g, id);
    (g.cells[j] as string[])[i] = id;
    if (!ok) continue;
    const score = nearWet * 10 - Math.abs(w * h - 2.2e6) / 1e6;
    if (!best || score > best.score) best = { i, j, score };
  }
  if (!best) return 0;
  (g.cells[best.j] as string[])[best.i] = CARVED_WC;
  return ((g.xs[best.i + 1] as number) - (g.xs[best.i] as number)) * ((g.ys[best.j + 1] as number) - (g.ys[best.j] as number));
}

function connectedId(g: Grouped, id: string): boolean {
  const H = g.ys.length - 1;
  const Wn = g.xs.length - 1;
  const cells: number[] = [];
  for (let j = 0; j < H; j++) for (let i = 0; i < Wn; i++) if ((g.cells[j] as string[])[i] === id) cells.push(j * Wn + i);
  if (!cells.length) return false;
  const all = new Set(cells);
  const seen = new Set([cells[0] as number]);
  const st = [cells[0] as number];
  while (st.length) {
    const k = st.pop() as number;
    const x = k % Wn;
    const y = (k - x) / Wn;
    for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]] as const) {
      const nk = (y + dy) * Wn + (x + dx);
      if (x + dx < 0 || x + dx >= Wn || y + dy < 0 || y + dy >= H || !all.has(nk) || seen.has(nk)) continue;
      seen.add(nk);
      st.push(nk);
    }
  }
  return seen.size === all.size;
}

function groupedOf(grid: CellGrid): Grouped {
  return { xs: grid.xs, ys: grid.ys, cells: grid.labels.map((row) => row.map((l) => (l >= 0 ? `r${l}` : ''))) };
}

/** Certified instances of the slot's unit type, best graph score first (night seeds accept any night type). */
function instancesFor(cert: LibraryCertification, ctx: SlotContext): CertifiedInstance[] {
  return [...(cert.instancesByType[ctx.unitType] ?? [])].sort((a, b) => b.graphSoft - a.graphSoft || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
}

interface Attempt {
  d: UnitDerivation;
  ref: Retrieved;
}

/**
 * Reference derivations of one canonical slot context (≤ kAdapted, sorted by cost then id). Empty when the reference
 * mode is off, no library is loaded or no reference unit fits.
 */
export function deriveReference(
  ctx: SlotContext, cert: LibraryCertification, P: ProfileView, budget: GenBudget, options?: ProjectOptions, rules?: ReferenceModeRules, lib?: ReferenceLibrary | null,
): ReferenceDeriveResult {
  const opts = options ?? resolveProjectOptions(undefined);
  const L = lib === undefined ? referenceLibrary() : lib;
  if (!opts.referenceMode || !L) return EMPTY_RESULT;
  const k = typeof rules?.k === 'number' ? rules.k : DEFAULT_K;
  const kAdapted = typeof rules?.['kAdapted'] === 'number' ? (rules['kAdapted'] as number) : DEFAULT_K_ADAPTED;
  const maxStretch = rules?.adaptation?.maxStretch ?? 0.15;
  const sv = slotView(ctx);
  const minSim = typeof rules?.['minSimilarity'] === 'number' ? (rules['minSimilarity'] as number) : MIN_SIMILARITY;
  const hits = retrieve(L, sv, rules, k).filter((h) => h.similarity >= minSim);
  if (!hits.length) return { ...EMPTY_RESULT, rejections: [rejection('derive', ctx.cacheKey, 'REFERENCE', `Referenzmodus: keine Schweizer Wohnung mit ${ctx.rooms} Zi und ähnlicher Situation (Ähnlichkeit ≥ ${fmtNum(minSim * 100, 0)} %) in der Bibliothek`)] };
  const instances = instancesFor(cert, ctx);
  const rejections: Rejection[] = [];
  const attempts: Attempt[] = [];
  const entry = entryLine(ctx);
  const pBudget: GenBudget = { ...budget, maxPolishSweeps: Math.min(budget.maxPolishSweeps, MAX_POLISH) };
  const work = { layouts: 0 };
  for (const h of hits) {
    // run-time budget (WP-E12): stop once kAdapted clean reference layouts exist
    if (attempts.filter((a) => designFlagCount(a.d.costTerms) === 0).length >= kAdapted) break;
    if (work.layouts >= MAX_LAYOUT_ATTEMPTS) break;
    const res = adaptOne(ctx, h, instances, entry, P, pBudget, opts, rules, maxStretch, attempts.length, work);
    if ('stage' in res) rejections.push(res);
    else attempts.push({ d: res, ref: h });
  }
  // flagged layouts (design flags of engine/design) only when no unflagged reference layout exists
  const clean = attempts.filter((a) => designFlagCount(a.d.costTerms) === 0);
  const pool = clean.length ? clean : attempts;
  pool.sort((a, b) => roundScore(a.d.cost) - roundScore(b.d.cost) || (a.d.id < b.d.id ? -1 : a.d.id > b.d.id ? 1 : 0));
  const derivations = pool.slice(0, kAdapted).map((a) => a.d);
  // one summary rejection per context (the single reasons stay in the trace of the reference candidates): without it
  // eight reference ids per slot would crowd the list of rejected alternatives
  if (derivations.length || !rejections.length) return { derivations, rejections: [], retrieved: hits.length, adapted: attempts.length };
  const reasons = new Map<string, number>();
  for (const r of rejections) {
    const why = r.message_de.replace(/^REF:\S+ verworfen: /, '').replace(/\(.*$/, '').replace(/[0-9]+([.,][0-9]+)?/g, '#').trim();
    reasons.set(why, (reasons.get(why) ?? 0) + 1);
  }
  const top = [...reasons.entries()].sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1)).slice(0, 2).map(([k2, v]) => `${v}× ${k2}`).join('; ');
  return {
    derivations,
    rejections: [rejection('derive', ctx.cacheKey, 'REFERENCE', `Referenzmodus: keines von ${hits.length} Schweizer Vorbildern (${ctx.rooms} Zi) in diesem Wohnungsfeld anpassbar – ${top}`, { measured: 0, required: 1 })],
    retrieved: hits.length,
    adapted: 0,
  };
}

/** orientations tried per reference unit (the retrieved one first, then the other with the same entrance side) */
const MAX_ORIENTATIONS = 2;

function adaptOne(
  ctx: SlotContext, h: Retrieved, instances: readonly CertifiedInstance[], entry: { side: 'S' | 'N' | 'W' | 'E'; lo: number; hi: number; c: number },
  P: ProfileView, budget: GenBudget, opts: ProjectOptions, rules: ReferenceModeRules | undefined, maxStretch: number, index: number, work: { layouts: number },
): UnitDerivation | Rejection {
  const os = [h.orientation, ...orientations(h.unit, slotView(ctx)).filter((o) => o.d4 !== h.orientation.d4)].slice(0, MAX_ORIENTATIONS);
  let last: Rejection | null = null;
  for (const o of os) {
    const r = adaptOriented(ctx, h, o, instances, entry, P, budget, opts, rules, maxStretch, index, work);
    if (!('stage' in r)) return r;
    last ??= r;
  }
  return last as Rejection;
}

function adaptOriented(
  ctx: SlotContext, h: Retrieved, o: Orientation, instances: readonly CertifiedInstance[], entry: { side: 'S' | 'N' | 'W' | 'E'; lo: number; hi: number; c: number },
  P: ProfileView, budget: GenBudget, opts: ProjectOptions, rules: ReferenceModeRules | undefined, maxStretch: number, index: number, work: { layouts: number },
): UnitDerivation | Rejection {
  const u = h.unit;
  const key = `REF:${u.id}`;
  const ou = orientUnit(u, o);
  const grid = rasterise(ou, ctx.box, ctx.voids);
  const stretchX = grid.mx.flex;
  const stretchY = grid.my.flex;
  const over = Math.max(0, Math.abs(stretchX - 1) - maxStretch, Math.abs(stretchY - 1) - maxStretch);
  if (over > 0) return rejection('derive', key, 'REFERENCE', `${key} verworfen: Bandstreckung ${pct(stretchX)} / ${pct(stretchY)} über der Grenze ±${fmtNum(maxStretch * 100, 0)} %`);
  const g0 = groupedOf(grid);
  // C-H1: the reference Diele must reach the slot entry (repair: shortest cell path from the entry to the Diele)
  const entryRepair = u.entranceRoom >= 0 ? repairEntrance(g0, entry, `r${u.entranceRoom}`) : -1;
  if (entryRepair < 0) return rejection('derive', key, 'C-H1', `${key} verworfen: Diele des Vorbilds erreicht die Wohnungstür nicht`);
  let rooms = refRooms(u, g0);
  let counts = refCounts(rooms);
  let carvedWc = 0;
  if (counts.W === 1 && counts.S === 0 && ctx.rooms >= 4) {
    carvedWc = carveWc(g0, rooms, entry);
    if (carvedWc > 0) {
      rooms = refRooms(u, g0);
      counts = refCounts(rooms);
    }
  }
  const c = contacts(g0);
  const doorKeys = new Set(u.doors.map(([a, b]) => pairKey(`r${a}`, `r${b}`)));
  const env: MatchEnv = {
    rooms, grid: g0, pair: c.pair, entry: entryContacts(g0, entry), entryLine: entry, doors: doorKeys,
    minDoor: 1000, minOpen: 900, minEntry: 900, why: new Map(),
  };
  const matches: { inst: CertifiedInstance; m: NonNullable<ReturnType<typeof matchInstance>> }[] = [];
  let scanned = 0;
  const bySig = new Map<string, ReturnType<typeof matchInstance>>();
  for (const inst of instances) {
    const info = instanceInfo(inst);
    if (!countsCompatible(info, counts)) continue;
    let m = bySig.get(info.sig);
    if (m === undefined) {
      if (++scanned > MAX_INSTANCES_SCANNED) break;
      m = matchInstance(info, env);
      bySig.set(info.sig, m);
    }
    if (m) matches.push({ inst, m });
  }
  if (!matches.length) {
    const top = [...(env.why ?? new Map<string, number>()).entries()].sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1))[0];
    const n = (['L', 'K', 'E', 'N', 'C', 'W', 'S'] as const).map((k2) => `${k2}${counts[k2]}`).join(' ');
    return rejection('derive', key, 'C-H1', `${key} verworfen: Raumgefüge (${n}) passt zu keinem zertifizierten Zugangsgraphen (${scanned} Instanzen geprüft${top ? `; häufigster Grund: ${top[0]}` : ''})`);
  }
  matches.sort((a, b) => b.m.agreement - a.m.agreement || a.m.absorbed - b.m.absorbed || b.inst.graphSoft - a.inst.graphSoft || (a.inst.id < b.inst.id ? -1 : 1));
  let best: UnitDerivation | null = null;
  let lastRej: Rejection | null = null;
  for (const { inst, m } of matches.slice(0, MAX_INSTANCES_EVALUATED)) {
    const g: Grouped = { xs: g0.xs, ys: g0.ys, cells: m.cells.map((row) => [...row]) };
    simplify(g, MAX_RECTS, MIN_PIECE);
    const typeOf = new Map(inst.nodes.map((n) => [n.id, n.type as RoomType]));
    const tags = [...new Set(g.cells.flat().filter((x) => x !== ''))].sort();
    const merged: FixedPiece[] = [];
    const maxed: FixedPiece[] = [];
    for (const t of tags) {
      for (const r of groupRects(g, t)) merged.push({ rect: r, tag: t, type: typeOf.get(t) ?? null });
      for (const r of groupRectsMax(g, t)) maxed.push({ rect: r, tag: t, type: typeOf.get(t) ?? null });
    }
    const voids: FixedPiece[] = groupRects(g, '').map((r) => ({ rect: r, tag: '', type: null }));
    const rows: FixedPiece[] = rowRuns(g).map((p) => ({ rect: p.rect, tag: p.id, type: p.id ? (typeOf.get(p.id) ?? null) : null }));
    const similarity = h.similarity;
    const prior = PRIOR_BASE + PRIOR_SPAN * (1 - similarity) + 0.1 * (1 - m.agreement);
    const stretchCost = STRETCH_COST * Math.max(0, Math.abs(stretchX - 1) - maxStretch / 2, Math.abs(stretchY - 1) - maxStretch / 2);
    const adaptation_de = [
      `${D4_DE[o.d4]}`,
      `Bänder gestreckt: Breite ${pct(stretchX)}, Tiefe ${pct(stretchY)} (gesamt ${pct(grid.mx.overall)} / ${pct(grid.my.overall)}); Nebenräume behalten ihr Maß`,
      'auf 125-mm-Raster geschnappt, auf den Wohnungsumriss geschnitten',
      `Zugangsgraph auf die zertifizierte Instanz ${inst.id} abgebildet (Türen neu abgeleitet)`,
      ...(m.absorbed > 0 ? [`zusätzliche Räume des Vorbilds eingegliedert (${fmtNum(m.absorbed * 100, 0)} % der Fläche)`] : []),
      ...(m.split ? ['Diele des Vorbilds in Diele und Flur geteilt (DE-Vorlage mit Flur)'] : []),
      ...(carvedWc > 0 ? [`separates WC aus der Diele abgeteilt (${fmtNum(carvedWc / 1e6, 1)} m², DE-Vorlage mit WC)`] : []),
      ...(entryRepair > 0 ? [`Diele bis zur Wohnungstür verlängert (${fmtNum(entryRepair / 1000, 2)} m)`] : []),
    ];
    const source: TraceSource = {
      kind: 'reference',
      id: u.id,
      label_de: `Vorbild: Swiss Dwellings v3 / 3C-SD, Site ${u.siteId}`,
      dataset: u.dataset,
      siteId: u.siteId,
      licence: 'CC-BY-4.0',
      attribution_de: attribution(rules, u),
      adaptation_de,
      similarity,
      sketch: sketchOf(ou),
    };
    const step: TraceStep = {
      ...trace('derive', 'REFERENCE_APPLIED', `Vorbild: Swiss Dwellings v3 / 3C-SD, Site ${u.siteId} (Ähnlichkeit ${fmtNum(similarity * 100, 0)} %) – ${D4_DE[o.d4]}, Breite ${pct(stretchX)}, Tiefe ${pct(stretchY)}, Instanz ${inst.id}`, ['RFC 014 U4', 'CC BY 4.0'], {
        reference: u.id, siteId: u.siteId, similarity, d4: o.d4, instance: inst.id,
      }),
      source,
      source_de: attribution(rules, u),
    };
    work.layouts++;
    const res = deriveFixedLayout(ctx, P, budget, {
      pieceSets: [[...maxed, ...voids], [...merged, ...voids], rows],
      intents: instanceIntents(inst),
      instanceId: inst.id,
      patternId: key,
      synthesizer: 'pattern',
      prior: roundScore(prior),
      extraTerms: { refAdapt: roundScore(stretchCost + ABSORB_COST * m.absorbed) },
      trace: [step],
      index,
    }, opts);
    if ('stage' in res) {
      lastRej = res;
      continue;
    }
    // Fixer 1: fidelity to the Vorbild – the adapted layout must keep its room types and area shares, otherwise the
    // attribution would be in name only (Site 11739: Bad 3 → 21 m², WC and closed kitchen lost)
    const fid = fidelity(u, res);
    if (fid.reject_de) {
      lastRej = rejection('derive', key, 'REFERENCE', `${key} verworfen: ${fid.reject_de}`);
      continue;
    }
    const lines = [
      ...adaptation_de,
      `Türen wie im Vorbild: ${fmtNum(fid.doorAgreement * 100, 0)} % der Vorbildtüren (nach Raumart) bleiben erhalten`,
      `Flächen gegenüber dem Vorbild: ${fid.areas_de}`,
      res.repair ? `DE-Reparatur: ${res.repair.nodes} Reparaturschritte, Wände um insgesamt ${fmtNum(res.repair.movedL1 / 1000, 2)} m verschoben (Mindest-/Höchstmaße, Tür-, Eingangs- und Schachtkontakte)` : 'DE-Reparatur: keine Kontaktreparatur nötig',
    ];
    const res2: UnitDerivation = { ...res, trace: res.trace.map((t) => (t.code === 'REFERENCE_APPLIED' && t.source?.kind === 'reference' ? { ...t, source: { ...t.source, adaptation_de: lines } } : t)) };
    if (!best || res2.cost < best.cost) best = res2;
  }
  return best ?? lastRej ?? rejection('derive', key, 'REFERENCE', `${key} verworfen`);
}

/**
 * Adds the reference derivations of a context to the pattern/zone result (same cost scale; the assembly takes the
 * best TOP_PER_SLOT by cost). Without reference derivations the result is returned unchanged (identity – results
 * with the option off or without a library are bit-identical to Phase D). Flagged reference layouts are dropped when
 * the base has an unflagged layout.
 */
export function withReferences(base: DeriveResult, ref: ReferenceDeriveResult): DeriveResult {
  if (!ref.derivations.length && !ref.rejections.length) return base;
  const baseClean = base.derivations.some((d) => designFlagCount(d.costTerms) === 0);
  const refs = baseClean ? ref.derivations.filter((d) => designFlagCount(d.costTerms) === 0) : ref.derivations;
  if (!refs.length) return { ...base, rejections: aggregateRejections([...base.rejections, ...ref.rejections]) };
  const all = [...base.derivations, ...refs].sort((a, b) => roundScore(a.cost) - roundScore(b.cost) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  return { ...base, derivations: all, rejections: aggregateRejections([...base.rejections, ...ref.rejections]) };
}

/** Reference source of a unit trace (REFERENCE_APPLIED step), or null. */
export function referenceSourceOf(steps: readonly TraceStep[]): TraceSource | null {
  for (const t of steps) if (t.code === 'REFERENCE_APPLIED' && t.source?.kind === 'reference') return t.source;
  return null;
}

