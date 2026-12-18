import type { CertifiedInstance, ContractBinding, DeriveResult, GenBudget, LibraryCertification, BoxSide, ProfileView, ProjectOptions, Rejection, SlotContext, UnitDerivation, UnitPattern } from '@/model';
import { aggregateRejections, byKey, DIELE_MAX_M2, hashHex, mulberry32, rejection, resolveProjectOptions, roundScore, stableSortBy, trace } from '@/core';
import { newRunEnv, runPattern, selectAndPolish, STRIP_TERM, type Cand } from './engine/derive';
import { circNetM2 } from './engine/strips';
import { dropFlagged, flagsOf, type Fx2Rule } from './engine/design';
export { FX2 } from './engine/design';
import { alignHintsOf, alignKey } from './engine/align';
import { frameOf } from './engine/frame';
import { OWN_SHAFT } from './engine/intents';
import { Lru } from './engine/memo';
import { unitParams, type CompactOptions } from './engine/params';
import { genericDerive } from './generic';
import { streifenMemoTag, streifenMild, withSkewStrict, zoneDerive } from './zones';
import { hasLoggia, loggiaSituation } from './loggiaTrigger';
import { AUTO_KINDS, contractKitchenKind, kitchenAccepts, kitchenKindOf, kitchenRank, kochnischeBelow, type KitchenKind } from './kitchen';
import { LIBRARY_VERSION } from './library';
import { ASPECT_SEVERE } from '@/rules';

import { stichLast, trimStich } from './stich';
import { SKEW_CHAIN_COST, SKEW_CHAIN_TERM } from './skewJoint';
import { wohnflurVariant } from './wohnflur';
import { loggiaCutVariant } from './loggiaCut';
import { strategyDerive } from './strategies';

export {
  activeLibrary, customPatternsKey, buildDataPatterns, candidateReviewHash, DATA_PATTERNS, HAND_LIBRARY, HAND_LIBRARY_VERSION, HAND_PREVIEW, LIBRARY, LIBRARY_PREVIEW, LIBRARY_VERSION, PatternDataError, PHASE_D_LIBRARY, WOHNFLUR_LIBRARY,
  type DataPatternSet, type PatternCandidate,
} from './library';
export { compileGuard, type CompiledGuard, type GuardEnv } from './engine/guards';
export { flexSolve, type FlexKid, type FlexSolution } from './engine/flex';
export { minExtents, patternErrors } from './engine/extents';
export { anchorPlacements } from './engine/anchor';
export { roomGeomCost, type RoomCost } from './engine/roomCost';
export { intentsRealisable, OWN_SHAFT } from './engine/intents';
export { alignCost, alignHintsOf, mapHints, withAlignHints, type AlignHint } from './engine/align';
export { buildConstraints } from './engine/constraints';
export { repairContacts } from './engine/repair';
export { typeOfTag } from './engine/tags';
export { polish } from './polish';
export { stichCuts, trimStich } from './stich';
export { wohnflurVariant } from './wohnflur';
export { passageQueryOf, unitPassage } from './engine/passage';
export { runProbes, furnitureCost, type ProbeRoom } from './probes';
export { genericDerive, genericPattern, instanceIntents } from './generic';
export { searchDerive } from './search';
export { streifenMemoTag, withStreifenMild, zoneDerive, type ZoneSearchHint } from './zones';
export { SKEW_CHAIN_COST, SKEW_CHAIN_TERM } from './skewJoint';
export { STRATEGY_SEARCH_SHARE, STRATEGY_SEARCH_SHARE_FIRST, strategyDerive, type StrategyDeriveResult } from './strategies';
export { AUTO_KINDS, KITCHEN_ALONG, contractKitchenKind, diverseByKind, kitchenAccepts, kitchenKindOf, kitchenRank, type KitchenKind } from './kitchen';
export { kitchenVariant, kitchenVariants } from './library/kitchenVariants';
// RFC 014 U4 (WP-E9): fixed layouts from outside the grammar (gen/reference) through the same repair/evaluation/polish
export { deriveFixedLayout, designFlagCount, type FixedLayoutSpec, type FixedPiece } from './fixedLayout';

let RESULT_CACHE = new WeakMap<readonly UnitPattern[], Lru<DeriveResult>>();

/**
 * Drops the module-level deriveUnit memo (per worker, keyed by the library). For tests that need truly cold runs:
 * PipelineCaches (newCaches) do not cover this memo, so a "cold" generateSync after another run in the same process
 * was warm (Fixer round 1: G4/SN 0,6 s warm vs ≈ 20 s cold).
 */
export function resetDeriveMemo(): void {
  RESULT_CACHE = new WeakMap();
}
const FALLBACK_INSTANCES = 3;
/** Fixer 2 (Phase C): share of the search budget of the zone search after flagged pattern layouts */
const DESIGN_FALLBACK_SHARE = 0.5;
/** The layout has a rectangular room above ASPECT_SEVERE × maxAspectHard on its axis box (the report's design-hard B2-ASPECT). */
/** Zonen-Ableitung mit Raumstreifen (zones.ts evaluate, Terme livingStrip / roomStrip) */
function hasZoneStrip(d: UnitDerivation): boolean {
  return d.costTerms['livingStrip'] !== undefined || d.costTerms['roomStrip'] !== undefined;
}

function severeAspect(d: UnitDerivation, P: ProfileView): boolean {
  return d.rooms.some((r) => {
    if (r.rects.length !== 1 || r.tag.includes('+') || (r.mergedTags?.length ?? 0) > 1) return false;
    const hard = P.room(r.type).maxAspectHard;
    if (typeof hard !== 'number' || !(hard > 0)) return false;
    const q = r.rects[0] as { x0: number; y0: number; x1: number; y1: number };
    const w = q.x1 - q.x0;
    const h = q.y1 - q.y0;
    return Math.max(w, h) / Math.max(1, Math.min(w, h)) > hard * ASPECT_SEVERE + 1e-9;
  });
}
/** RFC 017 § 11: share of the zone-search budget for the Loggiaband beside pattern layouts without loggia (only the loggia pass; ANNAHME, run time – G9-SN finds no band at 0,25 or 0,5, measured 05.11.2026) */
const LOGGIA_BESIDE_SHARE = 0.25;
/** Nutzer 13.12.2026: unit depth (mm) from which the loggia cut is offered – 14-m-Gebäude (Wohnungstiefe ≈ 13,3 m) */
const LOGGIA_CUT_FROM_MM = 13000;
/** Dreispänner-Mitte nach Büroskizze (library/einseitig.ts): its slots also get the zone search (variety) */
const MITTE_ID = 'Z3-2Zi-MITTE-a';
const DESIGN_FLAG_DE: Record<Fx2Rule, string> = {
  wetDay: 'Bad/WC/HWR an der Tagfassade',
  badKerbe: 'Bad aus der Ecke des Schlafraums geschnitten',
  hwrKerbe: 'HWR aus der Ecke des Schlafraums geschnitten',
  dieleOverLiving: 'Diele mindestens so groß wie Wohnen',
  diele: 'Diele zu groß gegenüber Wohnen',
  hier: 'Zimmer größer als Schlafen oder Schlafraum über 1,35 × Richtwert',
  hwr: 'HWR über 7 m² oder länger als 3 : 1',
};
/** D4 kitchen-mode fallback (zone search with the other kitchen forms): share of the search budget (Fixer round 2) */
const KITCHEN_FALLBACK_SHARE = 0.5;
/**
 * RFC 013: search budget share of the zone search over the template-variant instances (option „Vorlagenvarianten“ on,
 * only for slots without any layout from the base instances; split evenly over the variants) and the most layouts it
 * returns per context (at most one per variant).
 */
const VARIANT_SEARCH_SHARE = 0.5;
const VARIANT_DERIVATIONS_MAX = 3;
/** schiefe Ecke: Budget-Anteil der Zonen-Suche, wenn alle Grundrisse eines Gelenk-Felds eine Kette aus Nebenräumen haben */
const SKEW_SEARCH_SHARE = 1;

/** Context fingerprint without toFloor / slotId (the result must not depend on them). */
function ctxKey(ctx: SlotContext): string {
  const { toFloor: _t, slotId: _s, ...rest } = ctx;
  return hashHex(rest);
}

function applicable(p: UnitPattern, ctx: SlotContext): boolean {
  return (
    p.unitTypes.includes(ctx.unitType) &&
    (p.typologies.length === 0 || p.typologies.includes(ctx.typology)) &&
    (p.slotKinds.length === 0 || p.slotKinds.includes(ctx.kind)) &&
    (p.modes.length === 0 || p.modes.includes(ctx.mode))
  );
}

const PERPENDICULAR: Record<string, readonly string[]> = { S: ['W', 'E'], N: ['W', 'E'], W: ['S', 'N'], E: ['S', 'N'] };

/**
 * Corner slot (two perpendicular facades, no gallery): the same context with the day side on the other facade
 * (Phase D). Null for every other slot – a Zweispänner slot with opposite facades keeps its day side.
 */
function altDayContext(ctx: SlotContext): SlotContext | null {
  if (ctx.galleryFacadeSide || ctx.daySide === ctx.nightSide || !PERPENDICULAR[ctx.daySide]?.includes(ctx.nightSide)) return null;
  const sides = new Set(ctx.labels.filter((l) => l.kind === 'FACADE' && l.side).map((l) => l.side));
  if (!sides.has(ctx.nightSide)) return null;
  return { ...ctx, daySide: ctx.nightSide, nightSide: ctx.daySide };
}

function bindingOf(cert: LibraryCertification, p: UnitPattern): ContractBinding | undefined {
  return cert.bindings.find((b) => b.patternId === p.id && b.template === p.contract.template);
}

/**
 * Fallback instances: certified instances of the unit type accepted by the kitchen mode (RFC 011, D4), the
 * preferred kitchen kinds first ('auto': separable bay, closed kitchen, then Essküche / Wohnküche), then graphSoft.
 */
function fallbackInstances(cert: LibraryCertification, ctx: SlotContext, opts: ProjectOptions, below: number): CertifiedInstance[] {
  const mode = opts.kitchenMode;
  const kind = new Map<string, KitchenKind>();
  const inst = (cert.instancesByType[ctx.unitType] ?? []).filter((i) => {
    const k = kitchenKindOf(i.nodes, i.accessEdges);
    kind.set(i.id, k);
    return kitchenAccepts(mode, k, ctx.rooms, below);
  });
  const rank = (i: CertifiedInstance) => kitchenRank(mode, kind.get(i.id) ?? 'none', ctx.rooms, below);
  // D1 (RFC 011 §2.4): option on ⇒ instances with a storage room first; off ⇒ those without it first
  const store = (i: CertifiedInstance) => (i.nodes.some((n) => n.type === 'ABSTELL') === opts.storage.enabled ? 0 : 1);
  const sorted = stableSortBy(inst, (a, b) => store(a) - store(b) || rank(a) - rank(b) || b.graphSoft - a.graphSoft, byKey((i) => i.id));
  // 'auto': the best instance of each preferred kitchen kind first
  if (mode !== 'auto' || ctx.rooms < below) return sorted.slice(0, FALLBACK_INSTANCES);
  const firsts = AUTO_KINDS.map((k) => sorted.find((i) => kind.get(i.id) === k)).filter((i): i is CertifiedInstance => i !== undefined);
  return [...firsts, ...sorted.filter((i) => !firsts.includes(i))].slice(0, FALLBACK_INSTANCES);
}

/** Extra places per slot for further derivable patterns (RFC 021). [ANNAHME BKG-H] */
export const PATTERN_EXTRA = 2;

/**
 * Derives up to budget.derivationsPerContext unit layouts for a slot context (module-contracts §4.7,
 * architektur-generator §4.9–4.12). Output is in the canonical frame of ctx.cacheKey. The result depends only on
 * (ctx without toFloor/slotId, lib, cert, P, budget, resolved options) and is memoised per worker.
 * `options` (RFC 011): the RESOLVED project options (core.resolveProjectOptions(input.options)); absent = defaults.
 * They size the storage room / HWR (D1) and are part of the memo key.
 */
/** RFC 023 § 6a: id prefix of the deep-Laubengang 3-Zi pattern (no fallback cascade where it is applicable). */
const LG_TIEF_3ZI_PREFIX = 'LG-3Zi-TIEF-';
/** … only on fields at least this deep (the 11-m Laubengang G3 keeps its fallback search: golden ranks 2/3 changed). */
const LG_TIEF_3ZI_NO_FALLBACK_FROM_MM = 11250;

export function deriveUnit(ctx: SlotContext, lib: readonly UnitPattern[], cert: LibraryCertification, P: ProfileView, budget: GenBudget, options?: ProjectOptions): DeriveResult {
  const opts = options ?? resolveProjectOptions(undefined);
  let cache = RESULT_CACHE.get(lib);
  if (!cache) {
    cache = new Lru<DeriveResult>(512);
    RESULT_CACHE.set(lib, cache);
  }
  const key = hashHex([ctxKey(ctx), alignKey(ctx), cert.profileHash, P.data.hash, hashHex(cert.bindings), budget, LIBRARY_VERSION, opts]) + streifenMemoTag();
  const hit = cache.get(key);
  if (hit) return hit;
  let res = deriveUncached(ctx, lib, cert, P, budget, opts);
  // Nutzer 03.11.2026 (Vierspänner G1, kleine 2 Zi): a small unit (1–2 Zi, ≤ SMALL_UNIT_NO_STORE_M2) that has no
  // layout with a storage room of its own gets one with a smaller storage room or none – Keller und Nische count
  // (D1 storage balance in the report)
  if (!res.derivations.length && opts.storage.enabled && (ctx.unitType === '1Zi' || ctx.unitType === '2Zi') && ctx.targetArea <= SMALL_UNIT_NO_STORE_M2) {
    const small = deriveUncached(ctx, lib, cert, P, budget, { ...opts, storage: { ...opts.storage, enabled: false } });
    if (small.derivations.length) {
      for (const d of small.derivations) d.trace.unshift(trace('fallback', 'STORAGE_SMALL_UNIT', `Kleine Wohnung (${ctx.unitType}, ≈ ${Math.round(ctx.targetArea)} m²): kein Grundriss mit eigenem Abstellraum – kleinerer oder kein Abstellraum, Keller und Nische zählen`, ['D1']));
      res = { ...small, rejections: aggregateRejections([...res.rejections, ...small.rejections]) };
    }
  }
  // Nutzer 03.11.2026 („kleinere 2 Zi zulassen, 1 Zi als Option“): a small single-aspect 2 Zi without any layout gets a
  // compact stage – Schlafen down to the tolerance area, Wohnküche at the rules.json minimum, no storage room of its own
  // required (pattern VS-2Zi-KOMPAKT-a); the 1-Zi partition of the same field stays a variant of its own
  if (!res.derivations.length && ctx.unitType === '2Zi' && ctx.kind === 'single' && ctx.targetArea <= SMALL_UNIT_NO_STORE_M2) {
    const compactOpts: CompactOptions = { ...opts, storage: { ...opts.storage, enabled: false }, compactSmallUnit: true };
    const small = deriveUncached(ctx, lib, cert, P, budget, compactOpts);
    if (small.derivations.length) {
      for (const d of small.derivations) d.trace.unshift(trace('fallback', 'COMPACT_SMALL_UNIT', `Kleine einseitige 2 Zi (≈ ${Math.round(ctx.targetArea)} m²): kompakte Stufe – Schlafen bis zur Toleranzfläche, Wohnküche ab Regelminimum, kleiner oder kein Abstellraum`, ['B2-MINAREA', 'D1']));
      res = { ...small, rejections: aggregateRejections([...res.rejections, ...small.rejections]) };
    }
  }
  res = preferOwn(res, lib, opts);
  cache.set(key, res);
  return res;
}

const OPPOSITE: Record<string, BoxSide> = { S: 'N', N: 'S', W: 'E', E: 'W' };

/**
 * Grundrisse aus eigenen Mustern mit einer anderen Fassade als Tagseite (Dok. 131 §17): je Fassade des Felds (ohne Laubengang)
 * ein Durchgang mit eigenem Arbeitsbudget; die Grundrisse liegen wie alle im kanonischen Rahmen des Felds.
 */
function ownTurnedDerivations(ctx: SlotContext, own: readonly UnitPattern[], cert: LibraryCertification, params: ReturnType<typeof unitParams>, P: ProfileView, budget: GenBudget): UnitDerivation[] {
  if (!own.length) return [];
  const sides = [...new Set(ctx.labels.filter((l) => l.kind === 'FACADE' && l.side && l.side !== ctx.galleryFacadeSide).map((l) => l.side as BoxSide))].filter((s) => s !== ctx.daySide);
  const facade = new Set(ctx.labels.filter((l) => l.kind === 'FACADE' && l.side).map((l) => l.side));
  const out: UnitDerivation[] = [];
  const done = new Set<string>();
  for (const day of sides) {
    const todo = own.filter((p) => !done.has(p.id));
    if (!todo.length) break;
    const night: BoxSide = facade.has(OPPOSITE[day] as BoxSide) ? (OPPOSITE[day] as BoxSide) : ctx.daySide;
    const alt: SlotContext = { ...ctx, daySide: day, nightSide: night };
    const env = newRunEnv(frameOf(alt, 'pattern'), params, P, budget);
    const cands: Cand[] = [];
    for (const p of todo) {
      const b = bindingOf(cert, p);
      if (!b || !b.ok || !b.instanceId) continue;
      for (const c of runPattern({ pattern: p, instanceId: b.instanceId, synthesizer: 'pattern' }, env)) cands.push(c);
    }
    const ok = cands.filter((c) => c.terms[OWN_SHAFT] === undefined);
    // Tageslichtbad mit eigenem Schacht: vorläufiger Grundriss wie im Hauptdurchgang (die Pipeline legt den Schacht nach)
    const prov = ok.length ? [] : cands.filter((c) => c.terms[OWN_SHAFT] !== undefined);
    if (!ok.length && !prov.length) continue;
    const use = ok.length ? ok : prov;
    for (const c of use) done.add(c.spec.pattern.id);
    const ds = selectAndPolish(use, Math.max(1, new Set(use.map((c) => c.spec.pattern.id)).size), env, alt);
    for (const d of ds) {
      d.trace.unshift(trace('derive', 'OWN_PATTERN_TURNED', `Eigenes Muster mit der Fassade ${day} als Tagseite abgeleitet (im Plan lag die Tagseite an einer anderen Fassade)`, ['Dok. 131'], { daySide: day }));
      out.push({ ...d, id: `${d.id}:tag${day}${ok.length ? '' : `:${OWN_SHAFT}`}` });
    }
  }
  return out;
}

/** Vorsprung der eigenen Muster in der Versuchsreihenfolge eines Felds (größer als jede Spanne der eingebauten Zuschläge) */
const OWN_FIRST = 10;
/** Zuschlag, ab dem ein eigenes Muster seinen Vorrang im Feld verliert (Grundwert eines Musters aus einem Plan, Dok. 131) */
export const OWN_PRIOR_BASE = 0.05;
/** Abstand, um den ein eigenes Muster vor dem besten anderen Grundriss des Felds liegt */
const OWN_LEAD = 0.01;

/**
 * Eigene Muster des Büros gehen vor (Dok. 131 §17): ist ein eigenes Muster im Feld regelkonform ableitbar, liegt sein Grundriss
 * knapp vor dem besten anderen des Felds – die Bürovorgabe schlägt die eingebauten Muster und die Zonen-Suche, auch wenn
 * deren Entwurfskosten etwas niedriger sind (Lang Whg. 2/4/5: 3,08 gegen 1,42, 18,96 gegen 17,10). Das Lernen wirkt über den
 * Zuschlag: ein oft stark bearbeitetes Muster (Zuschlag über dem Grundwert) fällt um die Differenz zurück.
 */
export function preferOwn(res: DeriveResult, lib: readonly UnitPattern[], opts: ProjectOptions): DeriveResult {
  const own = new Set((opts.customPatterns ?? []).map((p) => p.id));
  if (!own.size || !res.derivations.some((d) => own.has(d.patternId))) return res;
  const others = res.derivations.filter((d) => !own.has(d.patternId) && !d.id.endsWith(`:${OWN_SHAFT}`));
  if (!others.length) return res;
  const best = Math.min(...others.map((d) => d.cost));
  const prior = new Map(lib.map((p) => [p.id, p.prior]));
  const derivations = res.derivations.map((d) => {
    if (!own.has(d.patternId)) return d;
    const cost = roundScore(Math.min(d.cost, best - OWN_LEAD) + Math.max(0, (prior.get(d.patternId) ?? OWN_PRIOR_BASE) - OWN_PRIOR_BASE));
    if (cost >= d.cost) return d;
    return { ...d, cost, costTerms: { ...d.costTerms, ownPattern: roundScore(cost - d.cost) }, trace: [...d.trace, trace('derive', 'OWN_PATTERN', `Eigenes Muster ${d.patternId} vor den eingebauten Mustern (Bürovorgabe)`, ['Dok. 131'])] };
  });
  derivations.sort((a, b) => a.cost - b.cost || Number(own.has(b.patternId)) - Number(own.has(a.patternId)) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  return { ...res, derivations };
}

/** Small units (m², slot target) that may do without a storage room of their own (Nutzer 03.11.2026) [ANNAHME BKG-H]. */
export const SMALL_UNIT_NO_STORE_M2 = 60;

/**
 * Ableitung eines Felds; Grundrisse aus eigenen Mustern (Dok. 131 §17) bleiben dabei, auch wenn die weichen Nachfilter (schlanke
 * Diele, Streifen, Seitenverhältnis, Zonen-Ersatz) sie sonst gegen eingebaute Grundrisse oder die Zonen-Suche tauschen.
 */
function deriveUncached(ctx: SlotContext, lib: readonly UnitPattern[], cert: LibraryCertification, P: ProfileView, budget: GenBudget, opts: ProjectOptions): DeriveResult {
  const own: UnitDerivation[] = [];
  const res = deriveCore(ctx, lib, cert, P, budget, opts, own);
  const have = new Set(res.derivations.map((d) => d.id));
  const missing = own.filter((d) => !have.has(d.id));
  if (!missing.length) return res;
  return { ...res, derivations: [...res.derivations, ...missing].sort((a, b) => a.cost - b.cost || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0)) };
}

function deriveCore(ctx: SlotContext, lib: readonly UnitPattern[], cert: LibraryCertification, P: ProfileView, budget: GenBudget, opts: ProjectOptions, ownSink: UnitDerivation[]): DeriveResult {
  const f = frameOf(ctx, 'pattern');
  const params = unitParams(P, opts);
  const env = newRunEnv(f, params, P, budget);
  const rng = mulberry32(ctx.seed);
  const below = kochnischeBelow(P);
  // RFC 013: template-variant instances (option „Vorlagenvarianten“) only go through the additional variant search at
  // the end – the regular GENERIC/zone fallbacks see the base instances exactly as with the option off
  const variantInst = (cert.instancesByType[ctx.unitType] ?? []).filter((i) => i.variant);
  const headWc = ctx.staffel ? variantInst.filter((i) => i.variant?.id === 'gaeste-wc') : [];
  const baseCert: LibraryCertification = variantInst.length
    ? { ...cert, instancesByType: { ...cert.instancesByType, [ctx.unitType]: (cert.instancesByType[ctx.unitType] ?? []).filter((i) => !i.variant) }, ...(headWc.length ? { headWcInstances: headWc } : {}) }
    : cert;
  // D4 (RFC 011): kitchen mode filters the patterns by the kitchen of their contract; 'auto' tries the kitchen of
  // its own (closed / separable bay) before the merged kitchens
  const kindOfPattern = new Map(lib.map((p) => [p.id, contractKitchenKind(p.contract)]));
  // RFC 017: option „Freisitz“ – 'balkon' drops the patterns with a loggia leaf; 'loggia' ranks the patterns without
  // one behind them (+0,5) wherever a loggia pattern applies to the slot
  // RFC 017 § 11: the loggia is examined and preferred (a) on the option, (b) in deep units – the loggia shortens the
  // lit depth (Nutzer 04.11.2026: Zeilen > 14–15 m; SD v3: loggia share rises from 5 % below 12 m to 17–21 % above 18 m),
  // (c) when the slot's area allotment exceeds the office target of its type – the loggia takes the surplus out of the
  // Wohnfläche (25 % WoFlV) instead of oversizing the rooms
  // (shared with the zone search – loggiaTrigger.ts; the zone search builds the Loggiaband, ES-TD07)
  const lo = loggiaSituation(ctx, f.D, opts);
  const loggiaHere = lo.wanted && lib.some((p) => p.freisitz === 'loggia' && applicable(p, ctx));
  const loggiaPenalty = lo.penalty;
  const freisitzRank = (p: UnitPattern): number => (loggiaHere && p.freisitz !== 'loggia' ? loggiaPenalty : 0);
  const loggiaWhy = lo.why;
  const ownIds = new Set((opts.customPatterns ?? []).map((p) => p.id));
  const pats = lib
    .filter((p) => applicable(p, ctx) && (opts.freisitz !== 'balkon' || p.freisitz !== 'loggia') && kitchenAccepts(opts.kitchenMode, kindOfPattern.get(p.id) ?? 'none', ctx.rooms, below))
    // eigene Muster des Büros zuerst (Dok. 131 §17): das Arbeitsbudget des Felds war sonst oft verbraucht, bevor ein eigenes
    // Muster an die Reihe kam (Riegel Whg. 1/3: Platz 14–19 von 23, nie versucht)
    .map((p) => ({ p, k: (ownIds.has(p.id) ? -OWN_FIRST : 0) + p.prior + freisitzRank(p) + 0.1 * kitchenRank(opts.kitchenMode, kindOfPattern.get(p.id) ?? 'none', ctx.rooms, below) + rng.uniform(-0.05, 0.05) }))
    .sort((a, b) => a.k - b.k || (a.p.id < b.p.id ? -1 : a.p.id > b.p.id ? 1 : 0))
    .map((x) => x.p);
  const cands: Cand[] = [];
  let unbound = 0;
  for (const p of pats) {
    if (env.work.exhausted) {
      env.stats.budgetExhausted = true;
      break;
    }
    const b = bindingOf(cert, p);
    if (!b || !b.ok || !b.instanceId) {
      unbound++;
      continue;
    }
    for (const c of runPattern({ pattern: p, instanceId: b.instanceId, synthesizer: 'pattern' }, env)) cands.push(c);
  }
  if (unbound) env.rejections.push(rejection('contract', ctx.cacheKey, 'CONTRACT', `${unbound} Muster ohne gültige Vertragsbindung übersprungen`, { count: unbound }));
  // Dok. 131 §17: eigene Muster ohne Ableitung im Feld auch mit jeder anderen Fassade als Tagseite – der Generator legt die
  // Tagseite nach der Sonne, die Wohnung im Plan zeigt sie oft an eine andere Fassade (Kopfwohnung mit langer Giebelwand,
  // zweiseitige Wohnung um 180° gedreht: Winkel Whg. 1/2/5/7)
  const ownTurned = ownIds.size ? ownTurnedDerivations(ctx, pats.filter((p) => ownIds.has(p.id) && !cands.some((c) => c.spec.pattern.id === p.id)), cert, params, P, budget) : [];
  // the trigger is part of the explanation of every pattern layout of the slot (RFC 017 § 11)
  const loggiaTrace = loggiaHere ? trace('derive', 'LOGGIA_TRIGGER', `Loggia untersucht: ${loggiaWhy}; Muster ohne Loggia +${loggiaPenalty.toFixed(2).replace('.', ',')}`, ['RFC 017', 'B-10']) : null;
  const diversity = opts.kitchenMode === 'auto' && ctx.rooms >= below
    ? { kindOf: (c: Cand) => kindOfPattern.get(c.spec.pattern.id) ?? 'none', kinds: AUTO_KINDS }
    : undefined;
  // Phase D (integration B/C): corner slots whose patterns fail with the best facade as day side get a second pass
  // with the other (perpendicular) facade as day side, before any fallback. The patterns are relative to the day
  // side; in a corner unit the same design move (e.g. PH-4Zi-ECK-b: bedrooms along one facade, Wohnküche on the
  // other) often only fits one of the two orientations because the core notch lies along one party wall.
  let selEnv = env;
  let selCtx = ctx;
  let swapped = false;
  const alt = cands.length ? null : altDayContext(ctx);
  if (alt) {
    const envB = newRunEnv(frameOf(alt, 'pattern'), params, P, budget, env.work);
    for (const p of pats) {
      if (envB.work.exhausted) break;
      const b = bindingOf(cert, p);
      if (!b || !b.ok || !b.instanceId) continue;
      for (const c of runPattern({ pattern: p, instanceId: b.instanceId, synthesizer: 'pattern' }, envB)) cands.push(c);
    }
    env.stats.patternsTried += envB.stats.patternsTried;
    env.stats.repairNodes += envB.stats.repairNodes;
    env.stats.memoHits += envB.stats.memoHits;
    env.rejections.push(...envB.rejections);
    if (cands.length) {
      selEnv = envB;
      selCtx = alt;
      swapped = true;
    }
  }
  // Fixer 2 (Phase C, engine/design.ts): pattern layouts with a design flag (Diele vs Wohnen, room hierarchy, wet
  // rooms on the day facade, HWR) go whenever a pattern layout without it exists
  // Bürovorgabe 02.11.2026 (Tageslichtbad mit eigenem Schacht): provisional layouts (OWN_SHAFT – the bath waits for the
  // shaft of its own that only the wet-led floor plan gives it) take no place of a regular layout and suppress no
  // fallback; the best one is offered in addition (gen/pipeline uses it to seed the wet-led plan, never in a floor)
  const provCands = dropFlagged(cands.filter((c) => c.terms[OWN_SHAFT] !== undefined), (c) => c.terms);
  const patCands = dropFlagged(cands.filter((c) => c.terms[OWN_SHAFT] === undefined && !ownIds.has(c.spec.pattern.id)), (c) => c.terms);
  // eigene Muster (Dok. 131 §17): ohne die weiche Entwurfsauslese und ohne Platzgrenze – je eigenem Muster sein bester Grundriss
  const ownCands = cands.filter((c) => c.terms[OWN_SHAFT] === undefined && ownIds.has(c.spec.pattern.id));
  // RFC 021 (Nutzer 04.11.2026 „Ja, antreten lassen“): with more derivable patterns than places, up to PATTERN_EXTRA more
  // places, so that every pattern's best layout (e.g. En Suite, Ankleide beside the cheaper KERBE variants) reaches the
  // floor and is weighed there by S – the per-unit design cost alone decided before
  const nPat = new Set(patCands.map((c) => c.spec.pattern.id.replace(/-k[gn]$/, ''))).size;
  const nSel = Math.max(1, budget.derivationsPerContext, Math.min(nPat, budget.derivationsPerContext + PATTERN_EXTRA));
  const loggiaBias = loggiaHere ? (c: Cand) => (c.spec.pattern.freisitz === 'loggia' ? 0 : loggiaPenalty) : undefined;
  let derivations: UnitDerivation[] = patCands.length ? selectAndPolish(patCands, nSel, selEnv, selCtx, diversity, loggiaBias) : [];
  if (ownCands.length) ownSink.push(...selectAndPolish(ownCands, new Set(ownCands.map((c) => c.spec.pattern.id)).size, selEnv, selCtx));
  ownSink.push(...ownTurned);
  if (ownSink.length) derivations = [...derivations, ...ownSink].sort((a, b) => a.cost - b.cost || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  if (loggiaTrace) {
    for (const d of derivations) {
      d.trace.unshift(loggiaTrace);
      // the preference reaches the floor assembly through the derivation cost (term 'loggiaWanted')
      if (lib.find((p) => p.id === d.patternId)?.freisitz !== 'loggia') {
        d.cost = roundScore(d.cost + loggiaPenalty);
        d.costTerms = { ...d.costTerms, loggiaWanted: roundScore(loggiaPenalty) };
      }
    }
    derivations.sort((a, b) => a.cost - b.cost || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  }
  if (swapped) for (const d of derivations) d.trace.unshift(trace('derive', 'ALT_DAY_SIDE', 'Eckwohnung: Muster mit der zweiten Fassade als Tagseite abgeleitet (mit der besten Fassade als Tagseite kein Muster ableitbar)', ['C-S9', 'Phase D'], { daySide: alt!.daySide }));
  // Wandfluchten (gen/pipeline alignDerived): a context with neighbour lines is derived with its patterns only – the
  // zone search and the fallbacks of the regular derivation are not repeated; the best provisional layout (own shaft)
  // is added, so that a bath moved onto a neighbour line can seed the wet-led plan (the shaft follows)
  if (alignHintsOf(ctx).length) {
    const prov = provCands.length ? selectAndPolish(provCands, Math.max(1, budget.derivationsPerContext), selEnv, selCtx).map((d) => ({ ...d, id: `${d.id}:${OWN_SHAFT}` })) : [];
    return { derivations: stichLast([...derivations, ...prov].map((d) => trimStich(d, ctx, params)), ctx, params), rejections: aggregateRejections(env.rejections), stats: statsOf(env) };
  }
  // … and when every pattern layout has a Diele at least as large as the living room, the zone search (half budget)
  // may find one without (lexicographic as above); otherwise the pattern layouts stay. Only for this flag: with the
  // other flags (incl. the Diele cap) the zone search replaced too many hand-pattern units (fallback share 75 → 90–95 %
  // and ≈ +100 ms per 3-Zi context, measured in this round)
  if (derivations.length && patCands.every((c) => flagsOf(c.terms).includes('dieleOverLiving'))) {
    const z = zoneDerive(ctx, baseCert, P, budget, undefined, opts, undefined, DESIGN_FALLBACK_SHARE);
    if (z.derivations.length) {
      const kept = new Set(dropFlagged([...derivations, ...z.derivations], (d) => d.costTerms));
      if (!derivations.some((d) => kept.has(d))) {
        const why = flagsOf(derivations[0]?.costTerms).map((k) => DESIGN_FLAG_DE[k]).join(', ');
        derivations = z.derivations.filter((d) => kept.has(d));
        const replaced = patCands.map((c) => c.spec.pattern.id).filter((x, i, a) => a.indexOf(x) === i).sort().join(',');
        for (const d of derivations) d.trace.unshift(trace('fallback', 'DESIGN_FALLBACK', `Muster nur mit Entwurfsabweichung (${why}) – Zonen-Suche mit besserem Raumprogramm (${pats.length} Muster geprüft)`, ['architektur-generator §4.12', 'Phase C Fixer 2'], { patterns: replaced }));
      }
    }
  }
  // Nutzer 14.11.2026 („Dielen von 13–21 m²“): Diele + Flur zusammen über CIRC_UNIT_MAX_AXIS der Wohnfläche (Achsmaß) – solche
  // Muster-Grundrisse fallen weg, wenn der Kontext Muster darunter hat (keine Zonen-Suche als Ersatz: sie verdrängte im
  // Golden-Vergleich gute Handmuster, PH-4Zi-ECK-b, LG-2Zi-DS-a)
  if (derivations.length) {
    const lean = derivations.filter((d) => !circOverUnit(d));
    if (lean.length && lean.length < derivations.length) derivations = lean;
  }
  // Nutzer 17.11.2026 („keine schmalen, langen Raumfortsätze in irgendeinem Raum“, Prüfregel STREIFEN): Muster-Grundrisse mit
  // einem Raumteil schmaler als 1,25 m netto (engine/derive Term `strip`) fallen weg, wenn das Feld Muster-Grundrisse ohne hat;
  // hat es keine, sucht die Zonen-Suche (halbes Budget, Streifen dort bis Stufe 2 zurückgestellt) und ersetzt sie, wo sie einen
  // Grundriss ohne Streifen findet (zeilen g0 b1: Z2-2Zi-STREIFEN_TIEF-a mit 1,03 m breitem Eingangsstreifen neben dem Kern)
  if (derivations.length && !streifenMild()) {
    const clean = derivations.filter((d) => d.costTerms[STRIP_TERM] === undefined);
    if (clean.length && clean.length < derivations.length) derivations = clean;
    else if (!clean.length) {
      const z = zoneDerive(ctx, baseCert, P, budget, undefined, opts, undefined, DESIGN_FALLBACK_SHARE);
      // … ohne die Wohnung zu verschlechtern: hatte ein Muster-Grundriss einen Abstellraum, muss der Ersatz einen haben
      const store = (d: UnitDerivation) => d.rooms.some((r) => r.type === 'ABSTELL');
      const needStore = derivations.some(store);
      const zc = z.derivations.filter((d) => !hasZoneStrip(d) && (!needStore || store(d)));
      if (zc.length) {
        derivations = zc;
        for (const d of derivations) d.trace.unshift(trace('fallback', 'STRIP_FALLBACK', `Muster nur mit Raumstreifen schmaler als 1,25 m – Zonen-Suche (${pats.length} Muster geprüft)`, ['EV-AUFENTHALT-STREIFEN', 'Dok. 53']));
      }
    }
    // Nutzervorgabe „Dielen höchstens 12 m²“: Muster-Grundrisse mit Diele und Flur darüber fallen weg, wenn das Feld welche darunter
    // hat (die Ableitung bewertet die Fläche im Polish mit Kosten, Term dieleMax)
    const fc = frameOf(ctx, 'canon');
    const lean = derivations.filter((d) => circNetM2(d.rooms, fc, params) <= DIELE_MAX_M2);
    if (lean.length && lean.length < derivations.length) derivations = lean;
  }
  // Nutzer 18.12.2026 (Neustadt Abschnitt 5 oben, 3-Zi-Ecke mit 23,8 m² Diele bis zur Fassade: „Verkehrsfläche immer so gering
  // wie möglich, Wohnküche immer so groß wie möglich. Flure nie bis zur Fassade führen“): haben ALLE Muster-Grundrisse zu viel
  // Verkehrsfläche (über DIELE_MAX_M2 netto oder über CIRC_UNIT_MAX_AXIS der Wohnfläche), sucht die Zonen-Suche (halbes Budget)
  // und ersetzt sie durch ihre Grundrisse mit weniger Verkehrsfläche
  if (derivations.length) {
    const fc = frameOf(ctx, 'canon');
    const circOf = (d: UnitDerivation) => circNetM2(d.rooms, fc, params);
    if (derivations.every((d) => circOverUnit(d) || circOf(d) > DIELE_MAX_M2)) {
      const z = zoneDerive(ctx, baseCert, P, budget, undefined, opts, undefined, DESIGN_FALLBACK_SHARE);
      const best = Math.min(...derivations.map(circOf));
      // nur Ersatz, der die Grenzen einhält (kein Raumstreifen, Diele unter DIELE_MAX_M2 und CIRC_UNIT_MAX_AXIS)
      const lean = z.derivations.filter((d) => circOf(d) < best && circOf(d) <= DIELE_MAX_M2 && !circOverUnit(d) && !hasZoneStrip(d));
      if (lean.length) {
        derivations = lean;
        for (const d of derivations) d.trace.unshift(trace('fallback', 'CIRC_FALLBACK', `Muster nur mit zu viel Verkehrsfläche (${best.toFixed(1)} m²) – Zonen-Suche mit kleinerer Diele (${pats.length} Muster geprüft)`, ['Nutzer 18.12.2026', 'EV-CIRC']));
      }
    }
  }
  // B2-ASPECT (Prüfstand 12.11.2026, Riegel/schiefer Block): maxAspectHard is only a cost in the pattern engine
  // (term 'aspectHard'), the report rejects a rectangular room above ASPECT_SEVERE × maxAspectHard as design-hard (G = 0,
  // e.g. the 4,8 × 1,15 m Abstellraum of Z2-3Zi-KERN-a in a 7-m field). When EVERY layout of the slot has such a room,
  // the zone search (half budget; it enforces the hard proportion in every tier) runs and replaces them wherever it
  // finds a layout without; else they stay. (Milder cases – between the limit and the severe limit – are only a
  // weighted deviation „Proportion“ and keep the pattern layouts.)
  if (derivations.length && derivations.every((d) => severeAspect(d, P))) {
    const z = zoneDerive(ctx, baseCert, P, budget, undefined, opts, undefined, DESIGN_FALLBACK_SHARE);
    const clean = z.derivations.filter((d) => !severeAspect(d, P));
    if (clean.length) {
      derivations = clean;
      for (const d of derivations) d.trace.unshift(trace('fallback', 'ASPECT_FALLBACK', `Muster nur mit zu langem Raum (Seitenverhältnis über maxAspectHard) – Zonen-Suche (${pats.length} Muster geprüft)`, ['B2-ASPECT', 'AP-4']));
    }
  }
  // RFC 017 E1: where only Z3-2Zi-MITTE-a derives (Dreispänner-Mitte, one layout family), the zone search runs beside it
  // (half budget) – without it the floors of G4-BY lost their variety (4 → 2 variants); the pattern layouts stay first
  // RFC 017 § 11: with the loggia trigger the best loggia layout of the family stays beside the first layout (on a
  // middle slot with shaft bites on both party walls Z3-2Zi-MITTE-a was cheaper than -LO and the loggia middle left the
  // slot list – no floor could carry it)
  if (derivations.length && derivations.every((d) => d.patternId.startsWith(MITTE_ID))) {
    const z = zoneDerive(ctx, baseCert, P, budget, undefined, opts, undefined, DESIGN_FALLBACK_SHARE);
    const cap = Math.max(1, budget.derivationsPerContext);
    if (z.derivations.length) {
      const head = derivations.slice(0, Math.max(1, cap - z.derivations.length));
      if (loggiaHere) {
        // the best loggia layout and the best layout without one both stay (a floor may still refuse the loggia one)
        for (const d of [derivations.find(hasLoggia), derivations.find((x) => !hasLoggia(x))]) if (d && !head.includes(d)) head.push(d);
      }
      derivations = [...head, ...z.derivations].slice(0, Math.max(cap, head.length));
    }
  }
  // Option „Freisitz: Loggia“ (NUTZER 04.11.2026): like 'balkon' drops the loggia patterns, 'loggia' drops the layouts
  // without one wherever a loggia pattern derives – the deviation ZIEL-FREISITZ alone lost on G1-BY against S (a 2-Zi
  // middle with balcony scored 0,450 against 0,384, four Wandflucht misses of the loggia middle); where no loggia
  // pattern derives the layouts stay and carry the deviation
  // RFC 017 § 11 Loggiaband (ES-TD07): where the loggia is wanted and no loggia pattern derives (e.g. Z2-4Zi-ENDE-a on
  // the 15-m-deep G9 slots, 121 m² for 4 Zi), the zone search runs beside the pattern layouts (half budget) and its
  // best layout with a Loggiaband joins them – the floor ranking decides (Nutzer 04.11.2026: „die Loggia ist immer,
  // mindestens als Option, zu untersuchen“)
  if (lo.wanted && derivations.length && !derivations.some(hasLoggia) && !alignHintsOf(ctx).length) {
    const z = zoneDerive(ctx, baseCert, P, budget, undefined, opts, undefined, LOGGIA_BESIDE_SHARE, undefined, true);
    const band = z.derivations.find(hasLoggia);
    if (band) {
      band.trace.unshift(trace('derive', 'LOGGIA_BAND_BESIDE', `Loggiaband aus der Zonen-Suche neben den Mustern ohne Loggia (${loggiaWhy})`, ['RFC 017 § 11', 'ES-TD07']));
      const cap = Math.max(1, budget.derivationsPerContext);
      derivations = [...derivations.slice(0, Math.max(1, cap - 1)), band];
    }
  }
  if (opts.freisitz === 'loggia' && derivations.some(hasLoggia)) {
    derivations = derivations.filter(hasLoggia);
  }
  // RFC 023 § 6a (run time): a 3-Zi field of the deep Laubengang (LG-3Zi-TIEF-a applicable) without a pattern layout –
  // e.g. behind the podium of the stair tower, where Diele and Küche miss the gallery facade – gets no fallback cascade
  // (GENERIC, zone search, variant search): their layouts ignore the column logic of the sketch, and the cascade on
  // every such field took the 36 × 14 m Riegel from 5 s to 65 s (measured 05.11.2026); the partition takes another width
  if (!derivations.length && f.D >= LG_TIEF_3ZI_NO_FALLBACK_FROM_MM && pats.some((p) => p.id.startsWith(LG_TIEF_3ZI_PREFIX))) {
    env.rejections.push(rejection('derive', ctx.cacheKey, 'LG-TIEF-3ZI', 'Laubengang tief 3 Zi: Muster nicht ableitbar – keine Ersatzsuche (RFC 023 § 6a)'));
    return { derivations: [], rejections: aggregateRejections(env.rejections), stats: statsOf(env) };
  }
  if (!derivations.length) {
    const tried: Rejection[] = [];
    for (const inst of fallbackInstances(baseCert, ctx, opts, below)) {
      const g = genericDerive(ctx, inst, P, budget, opts);
      if ('stage' in g) tried.push(g);
      else {
        g.trace.unshift(trace('fallback', 'NO_PATTERN', `Kein Muster ableitbar – GENERIC-Fallback (${pats.length} Muster geprüft)`, ['architektur-generator §4.12'], { patterns: pats.length }));
        derivations = [g];
        break;
      }
    }
    env.rejections.push(...tried);
  }
  if (!derivations.length) {
    // Such-Fallback (§4.12 Nr. 2): bounded zone search over the certified instances
    let z = zoneDerive(ctx, baseCert, P, budget, undefined, opts);
    if (!z.derivations.length && opts.kitchenMode !== 'auto' && ctx.rooms >= below) {
      // D4: the chosen kitchen form does not fit the slot – any other kitchen form (the report shows EV-KUECHE-*)
      // instead of a unit without layout
      // (only the kitchen kinds the chosen mode does not accept – the others were searched just now)
      // Fixer round 2 (run time, review): the fallback gets half the search budget of its own – it runs exactly on the
      // slots where the first search exhausted every tier (G1/BY job 0 took 1,3–1,7 × the default time)
      const zf = zoneDerive(ctx, baseCert, P, budget, undefined, { ...opts, kitchenMode: 'auto' }, opts.kitchenMode, KITCHEN_FALLBACK_SHARE);
      for (const d of zf.derivations) d.trace.unshift(trace('fallback', 'KITCHEN_MODE_FALLBACK', `Küchenmodus „${opts.kitchenMode === 'geschlossen' ? 'geschlossene Küche' : 'Wohnküche (abtrennbar)'}“ in diesem Wohnungsfeld nicht realisierbar – andere Küchenform`, ['RFC 011 D4', 'EV-KUECHE-ZONE', 'EV-KUECHE-GESCHLOSSEN']));
      if (zf.derivations.length) z = { derivations: zf.derivations, rejections: [...z.rejections, ...zf.rejections] };
    }
    if (z.derivations.length) {
      for (const d of z.derivations) d.trace.unshift(trace('fallback', 'NO_PATTERN', `Kein Muster und kein GENERIC-Ergebnis – Zonen-Suche (${pats.length} Muster geprüft)`, ['architektur-generator §4.12'], { patterns: pats.length }));
      derivations = z.derivations;
    }
    env.rejections.push(...z.rejections);
  }
  // RFC 013: with the option „Vorlagenvarianten“ the certified instances contain template variants (variant
  // topologies, Sonderlösungen). No hand pattern realises them yet; a bounded zone search over the variant instances
  // runs only when the base instances gave no layout at all (last fallback before an empty slot). Offering them beside
  // regular layouts needs the score to weigh the deviations first (RFC 013 §6: in a probe the assembly preferred a
  // cheaper variant layout that then failed EV-WC-MAX on the floor and displaced every valid plan). A layout of a
  // variant instance names the variant and – for a Sonderlösung – its deviations from the Regelwerk conventions.
  // Option off ⇒ no variant instances ⇒ nothing changes.
  if (!derivations.length && variantInst.length) {
    // one search per variant (in the order of the certification: 'vorlage' first), the best layout of each, so that
    // the selection sees different design moves instead of the cheapest variant only
    const groups = new Map<string, CertifiedInstance[]>();
    for (const i of variantInst) groups.set(i.variant!.id, [...(groups.get(i.variant!.id) ?? []), i]);
    const share = VARIANT_SEARCH_SHARE / groups.size;
    for (const xs of groups.values()) {
      if (derivations.length >= VARIANT_DERIVATIONS_MAX) break;
      const vCert: LibraryCertification = { ...cert, instancesByType: { ...cert.instancesByType, [ctx.unitType]: xs } };
      const vz = zoneDerive(ctx, vCert, P, budget, undefined, opts, undefined, share);
      derivations.push(...vz.derivations.slice(0, 1));
      env.rejections.push(...vz.rejections);
    }
    const variantOf = new Map(variantInst.map((i) => [i.id, i.variant]));
    for (const d of derivations) {
      const v = variantOf.get(d.instanceId);
      if (!v) continue;
      const dev = v.status === 'sonderloesung' && v.deviations_de.length ? ` – Sonderlösung, Abweichungen: ${v.deviations_de.join('; ')}` : '';
      d.trace.unshift(trace('fallback', 'TEMPLATE_VARIANT', `Kein Grundriss aus den Standardvorlagen – Vorlagenvariante „${v.label_de}“${dev}`, ['RFC 013', 'Regelwerk C4'], { variant: v.id, status: v.status }));
    }
  }
  // schiefe Ecke (gen/unit/skewJoint.ts, Koordinator 17.11.2026): haben alle Grundrisse des Felds eine Kette aus Bad, WC oder
  // Abstell quer zur Lagengrenze (Rückdrehen nur in Stufe 3), sucht die Zonen-Suche (volles Budget, Ketten vor der Bewertung
  // übergangen) mit; ihre Grundrisse mit
  // kürzerer Kette kommen vor die übrigen – die bisherigen bleiben (kein Planverlust), die Kosten entscheiden im Geschoss
  if (ctx.skew && derivations.length && derivations.every((d) => (d.costTerms[SKEW_CHAIN_TERM] ?? 0) > SKEW_CHAIN_COST + 1e-9)) {
    const worst = Math.min(...derivations.map((d) => d.costTerms[SKEW_CHAIN_TERM] ?? 0));
    const z = withSkewStrict(() => zoneDerive(ctx, baseCert, P, budget, undefined, opts, undefined, SKEW_SEARCH_SHARE));
    env.rejections.push(...z.rejections);
    let better = z.derivations.filter((d) => (d.costTerms[SKEW_CHAIN_TERM] ?? 0) < worst - 1e-9);
    if (!better.length && opts.storage.enabled) {
      // … auch mit den Instanzen ohne Abstellraum (weniger Nebenräume am Gelenk; EV-STORAGE meldet den fehlenden Raum)
      const zs = withSkewStrict(() => zoneDerive(ctx, baseCert, P, budget, undefined, { ...opts, storage: { ...opts.storage, enabled: false } }, undefined, SKEW_SEARCH_SHARE));
      env.rejections.push(...zs.rejections);
      better = zs.derivations.filter((d) => (d.costTerms[SKEW_CHAIN_TERM] ?? 0) < worst - 1e-9);
    }
    if (better.length) {
      for (const d of better) d.trace.unshift(trace('derive', 'SKEW_CHAIN', 'Schiefe Ecke: Zonen-Suche ohne Kette aus Nebenräumen quer zur Lagengrenze (starres Rückdrehen)', ['Dok. 53 E1']));
      derivations = [...better, ...derivations].slice(0, Math.max(derivations.length, budget.derivationsPerContext) + better.length);
    }
  }
  // RFC 015 (strategie-engine §6.2): option „Entwurfsstrategien“ – situation, strategy plan and the layouts of the
  // strategies' zone hints; strategies add candidates and replace none: pattern layouts keep their place, layouts of
  // the fallbacks (GENERIC / zone search) go behind the strategy layouts. Option 'aus' ⇒ not called.
  if (opts.strategies !== 'aus') {
    const sd = strategyDerive(ctx, cert, P, budget, opts, derivations);
    env.rejections.push(...sd.rejections);
    if (sd.derivations.length) {
      const fallbackOnly = derivations.every((d) => d.synthesizer === 'generic' || d.synthesizer === 'search');
      derivations = fallbackOnly ? [...sd.derivations, ...derivations] : [...derivations, ...sd.derivations];
    }
  }
  // RFC 014 (U3b) Wohnflur / Essdiele: with the template variant 'wohnflur' certified (option „Vorlagenvarianten“),
  // each layout whose Diele runs from the entrance to the night corridor along the day room is offered a second time
  // with that Diele part given to the day room and the Flur entered from there (directly after its base layout)
  if (variantInst.some((i) => i.variant?.id === 'wohnflur')) {
    const withWf: UnitDerivation[] = [];
    for (const d of derivations) {
      withWf.push(d);
      const wf = wohnflurVariant(d, ctx, cert, params);
      if (wf) withWf.push(wf);
    }
    derivations = withWf.slice(0, Math.max(derivations.length, budget.derivationsPerContext));
  }
  // Nutzer 13.12.2026 (Loggien bei tiefen Baukörpern, „ab 14 oder 15 m Tiefe … direkt über den Generator“): in slots from
  // LOGGIA_CUT_FROM_MM unit depth (14-m-Gebäude) each layout without loggia is offered with a loggia cut into the living
  // room at the day facade (loggiaCut.ts), directly before its base layout; the floor score decides
  if (opts.freisitz !== 'balkon' && f.D >= LOGGIA_CUT_FROM_MM) {
    const withCut: UnitDerivation[] = [];
    for (const d of derivations) {
      const lc = loggiaCutVariant(d, ctx, params);
      if (lc) withCut.push(lc);
      withCut.push(d);
    }
    derivations = withCut;
  }
  if (provCands.length) {
    // within the context budget: the provisional layout takes the place of the last regular one when the list is full
    const cap = Math.max(1, budget.derivationsPerContext);
    for (const d of selectAndPolish(provCands, 1, selEnv, selCtx)) derivations = [...derivations.slice(0, cap - 1), { ...d, id: `${d.id}:${OWN_SHAFT}` }];
  }
  // RFC 014 (U3b) STICH_KUERZEN: every corridor ends at its last door, the freed end goes to the last room
  derivations = stichLast(derivations.map((d) => trimStich(d, ctx, params)), ctx, params);
  return {
    derivations,
    rejections: aggregateRejections(env.rejections),
    stats: statsOf(env),
  };
}

function statsOf(env: ReturnType<typeof newRunEnv>): DeriveResult['stats'] {
  return {
    expansions: env.work.used,
    memoHits: env.stats.memoHits,
    patternsTried: env.stats.patternsTried,
    repairNodes: env.stats.repairNodes,
    budgetExhausted: env.stats.budgetExhausted,
  };
}

/** Nutzer 14.11.2026: Anteil Diele + Flur an der Wohnfläche (Achsmaße), ab dem ein Grundriss nur ohne Alternative bleibt */
export const CIRC_UNIT_MAX_AXIS = 0.18;
const CIRC_UNIT_FLOOR_AXIS_M2 = 9;
function circOverUnit(d: UnitDerivation): boolean {
  let circ = 0;
  let total = 0;
  for (const r of d.rooms) {
    const a = r.rects.reduce((t, q) => t + (q.x1 - q.x0) * (q.y1 - q.y0), 0);
    if (r.type === 'FREISITZ' || r.type === 'SCHACHT') continue;
    total += a;
    if (r.type === 'DIELE' || r.type === 'FLUR') circ += a;
  }
  return circ > Math.max(CIRC_UNIT_FLOOR_AXIS_M2 * 1e6, CIRC_UNIT_MAX_AXIS * total);
}
