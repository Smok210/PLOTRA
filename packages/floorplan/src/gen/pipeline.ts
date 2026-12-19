/**
 * Stage composition S0–S19 (module-contracts §4.9, architektur-generator §3, §4.19, §7.3). Owner: A7.
 *
 *  prepare()        S0 profile · S1 plate · S2 precheck · S3 skeletons            (worker 0, broadcast)
 *  solveSkeleton()  S4–S18 for ONE skeleton (one worker job)                     (any worker)
 *  finalizeResult() merge in jobKey order + S19 selection                         (orchestrator / generateSync)
 *  generateSync()   reference runner: one thread, same results as the pool (§7 determinism guarantee 1)
 *
 * Determinism: no clock, no Math.random. Context seeds come from the contexts themselves (deriveSeed(input.seed,
 * cacheKey), set by gen/floor), so a memo hit is bit-identical to a recomputation. Results of different jobs are
 * only combined in finalizeResult(), sorted by jobKey. Time only enters through the injected SafetyBrake.
 */
import type {
  Candidate, DecisionPath, DeriveResult, DetailedFloor, FloorAssembly, FloorGraph, FloorPlan, GenInput, GenResult, GenStats, Id,
  LibraryCertification, PreparedGeneration, ProjectOptions, Rejection, ResolvedProfileData, ShaftPlan, Skeleton, SkeletonJobResult, SlotPartition,
  TraceStep, Typology, Unit, UnitGraphs, UnitMetrics, Variant, WorkerInitData,
  UnitTypeKey, Mode, ProfileView,
} from '@/model';
import {
  InvariantError, aggregateRejections, byKey, hash64Hex, hashHex, m2, makeId, rejection, resolveBudget, resolveProjectOptions, shaftSeated,
  roundScore, safetyBrake, stableSortBy, trace, withRelaxation, NO_TIMER, type SafetyBrake, type StageTimer,
} from '@/core';
import { areaMm2, bboxOf, fluchtNearMisses, invertT, partyWallLines } from '@/geom';
import { evaluateRules, profileView, resolveProfile, resolveProfileForInput } from '@/rules';
import { attachUnitGraphs, buildFloorGraph, certifyLibrary, escapeDistances } from '@/graph';
import {
  addOwnWetShafts, analysePlate, buildSlotContexts, calibrateKNet, canonicalizeContext, enumerateSkeletons, partitionFromFields, partitionSkeleton, planShafts, planShaftsAtWet, slotBanKey,
  precheck, projectAnchor,
} from '@/gen/floor';
import { activeLibrary, customPatternsKey, alignCost, deriveUnit, FX2, mapHints, OWN_SHAFT, SKEW_CHAIN_COST, SKEW_CHAIN_TERM, streifenMemoTag, withAlignHints, withStreifenMild, type AlignHint } from '@/gen/unit';
import { deriveReference, referenceMemoTag, withReferences } from '@/gen/reference';

/** test hook: truly cold runs also need the module-level deriveUnit memo dropped (gen/unit) */
export { resetDeriveMemo } from '@/gen/unit';
import { assembleFloor, canonicalToFloor, toFloorFrame, type DerivedSlot } from '@/gen/assemble';
import { detailFloor } from '@/gen/detail';
import { computeMetrics, resolveWeights, scoreVariant, selectVariants, SKEW_TRACE, type SelectOptions } from '@/score';

/**
 * Innentiefe der Ecke (mm), über der die Eckteilung der Engine keine belichteten Wohnungen mehr findet: bis 15 m Gebäudetiefe (innen 14,3 m)
 * wächst der Eckkern mit der Tiefe (engine ECK_BAND_MAX), ab 16 m (innen 15,3 m) scheitern die durchgesteckten Schenkelwohnungen an der
 * Fensterregel der Eckteilung (zwei Fassadenenden für 15 m Tiefe). Messung 13.12.2026.
 */
const DEEP_CORNER_MM = 14_800;

// =====================================================================================================================
// caches
// =====================================================================================================================

export interface PipelineCaches {
  /**
   * key = deriveMemoKey(): SlotContext.cacheKey (contains the profile subset hash) + budget hash + context seed –
   * everything deriveUnit reads, so a warm cache never changes a result (§7 guarantee 2).
   */
  derive: Map<string, DeriveResult>;
  /** key = profile hash */
  library: Map<string, LibraryCertification>;
}

/**
 * Upper bound of the per-worker derive memo (review round 2: the memo key contains the seed and the budget hash,
 * so every new seed / outline / effort added a full set of entries – ≈ 1,5 MB per G4 run and worker, never freed).
 * A cache hit is bit-identical to recomputation, so eviction never changes a result.
 */
export const DERIVE_MEMO_MAX = 2000;

/** Map with least-recently-used eviction above `max` entries (get() refreshes an entry). */
export class BoundedMap<K, V> extends Map<K, V> {
  constructor(readonly max: number) {
    super();
  }

  override get(k: K): V | undefined {
    if (!super.has(k)) return undefined;
    const v = super.get(k) as V;
    super.delete(k);
    super.set(k, v);
    return v;
  }

  override set(k: K, v: V): this {
    if (super.has(k)) super.delete(k);
    super.set(k, v);
    while (this.size > this.max) {
      const oldest = this.keys().next();
      if (oldest.done) break;
      super.delete(oldest.value);
    }
    return this;
  }
}

/** Ausweichtyp je Wohnungstyp, wenn ein Feld der vorgegebenen Teilung keinen Grundriss findet (Nutzer 28.11.2026) */
const TYPE_FALLBACK: Partial<Record<string, UnitTypeKey>> = { '5Zi': '4Zi', '4Zi': '3Zi' };
/**
 * Staffelgeschoss mit der Teilung des Regelgeschosses (Slot.patternIds, Nutzer 18.12.2026, Neustadt Abschnitt 5: 3-Zi-Ecke im RG, das
 * zurückgesetzte Feld darüber 6,65 statt 8,15 m tief): dieselben Grenzen mit einem Zimmer weniger, bevor das Staffelgeschoss auf eine
 * freie Teilung ausweicht (Bäder nicht mehr über den Bädern)
 */
const STAFFEL_TYPE_FALLBACK: Partial<Record<string, UnitTypeKey>> = { '3Zi': '2Zi', '2Zi': '1Zi' };

export function newCaches(): PipelineCaches {
  return { derive: new BoundedMap<string, DeriveResult>(DERIVE_MEMO_MAX), library: new BoundedMap<string, LibraryCertification>(8) };
}

/**
 * Library certification for a profile, memoised per profile hash and – RFC 011 §2.4 – the option „Durchgangszimmer
 * vermeiden“ (off ⇒ instances with pass-through individual rooms are certified too), RFC 012 „Datenmuster“ and
 * RFC 013 „Vorlagenvarianten“ (S7/S8, once per worker and key).
 */
export function libraryFor(init: WorkerInitData, profile: ResolvedProfileData, caches: PipelineCaches, options?: ProjectOptions): LibraryCertification {
  const relaxed = options?.avoidPassThrough === false;
  // RFC 012: the option „Datenmuster (ungeprüft, Vorschau)“ certifies the library with the mined candidates
  const preview = options?.dataPatternsPreview === true;
  // RFC 013: the option „Vorlagenvarianten“ adds the instances of the enabled template variants ('aus' ≡ absent)
  const tv = options?.templateVariants !== undefined && options.templateVariants !== 'aus' ? options.templateVariants : undefined;
  // eigene Muster des Büros (Nutzer 29.11.2026): andere Bibliothek, andere Zertifizierung
  const cp = customPatternsKey(options?.customPatterns);
  const key = `${profile.hash}${relaxed ? '|pt' : ''}${preview ? '|dp' : ''}${tv ? `|tv:${tv}` : ''}${cp ? `|cp:${cp}` : ''}`;
  const hit = caches.library.get(key);
  if (hit) return hit;
  const lib = certifyLibrary(activeLibrary(options), init.rules, profileView(profile), {
    ...(relaxed ? { avoidPassThrough: false } : {}),
    ...(tv ? { templateVariants: tv } : {}),
  });
  caches.library.set(key, lib);
  return lib;
}

/** Authoring errors of the pattern library against the default profile (SN, standard) – worker init. */
export function initLibraryErrors(init: WorkerInitData, caches: PipelineCaches): Rejection[] {
  const profile = resolveProfile(init.rules, init.stateProfiles, { state: 'SN', funding: 'SN', mode: 'standard' });
  return libraryFor(init, profile, caches).errors;
}

/**
 * Memo key of one deriveUnit call: the context key alone is not enough, because the derivation also depends on the
 * budget (derivationsPerContext, maxExpansionsPerContext, maxRepairNodes, maxPolishSweeps) and on the context seed
 * (deriveSeed(input.seed, cacheKey)). Worker caches survive generate() calls with a different effort or seed.
 */
export function deriveMemoKey(cacheKey: string, budget: PreparedGeneration['budget'], seed: number, options?: ProjectOptions): string {
  // RFC 011: the RESOLVED options enter the key (absent ≡ explicit defaults ⇒ same key)
  return `${cacheKey}|${hashHex([budget])}|${seed}|${hashHex([options ?? resolveProjectOptions(undefined)])}`;
}

// =====================================================================================================================
// S0–S3
// =====================================================================================================================

/** S0–S3: profile, plate, precheck, skeletons. precheck.ok = false ⇒ no skeletons (the result explains why). */
export function prepare(input: GenInput, init: WorkerInitData, token: number, timer: StageTimer = NO_TIMER): PreparedGeneration {
  const profile = timer.time('S0.profile', () => resolveProfileForInput(init, input));
  const P = profileView(profile);
  const budget = resolveBudget(input.effort, input.budgetOverride);
  const plate = timer.time('S1.plate', () => analysePlate(input, P));
  const pre = timer.time('S2.precheck', () => precheck(plate, input, P));
  // Dok. 41: mit Teilung erfindet der Generator nie einen Kern – ein Teilstück ohne Kern der Teilung bleibt ungeplant
  if (input.noFreeFallback && input.anchoredDivision && !input.fixedCores?.length) {
    const rej = rejection('skeleton', 'anchoredDivision', 'ANCHOR-NO-CORE', input.anchoredDivision.fields.length
      ? 'Teilstück ohne Treppenkern der Teilung (Kern liegt im abgeschnittenen Stück der schiefen Ecke) – nicht geplant'
      : 'Teilstück ohne Wohnungen der Teilung – nicht geplant');
    return { token, input, inputHash: hashHex(input), budget, profile, plate, precheck: pre, skeletons: [], rejections: [rej] };
  }
  let skeletons: Skeleton[] = [];
  let rejections: Rejection[] = [];
  if (pre.ok) {
    // Konzept Schritt 2b (Generator verankern): with an anchored division the generator plans only WITHIN the given
    // division. The cores arrive via input.fixedCores, which enumerateSkeletons already anchors (plate.fixedCoresLocal →
    // skeleton position 'fixed'). partitionSkeleton then restricts the party walls to the field boundaries (±tolMm) and
    // pins the type per field (solveSkeleton passes PartitionOptions.anchor). Without an anchored division the behaviour
    // is unchanged (free search over the full skeleton budget).
    const r = timer.time('S3.skeletons', () => enumerateSkeletons(plate, pre, P, input, budget));
    rejections = r.rejections;
    if (input.anchoredDivision) {
      // Robustness (staging 11.11.2026, „0/0 Grundgerüste untersucht“): the single best skeleton by upperBound is not
      // necessarily the one the given division can be laid onto. Keep the best skeleton (highest upperBound) whose fields
      // project onto its arms (projectAnchor ≠ null) AND whose anchored Segment-DP actually yields a partition (walls
      // within ±tol, one field per slot) – so there is exactly one anchored Grundgerüst (no free search), but a workable
      // one. If none works, the free-search fallback (generateSync) takes over.
      const div = input.anchoredDivision;
      // anchorDeviate = true is a superset of the hard-pinned partitioning (every type may stand in, at a penalty), so a
      // skeleton that can host the division either exactly or via a benannte Abweichung passes this one check.
      // Dok. 41 Schritt 1d: mit pipeline 'v2' zuerst das Skelett, das die Felder der Teilung unverändert als Slots trägt
      // (Typologie nach Feldern je Kern: 2 → Zweispänner, 3 → Dreispänner, sonst Vierspänner; danach jedes andere)
      const fromFields = input.pipeline === 'v2' ? timer.time('S3.anchorSelect', () => {
        const perCore = Math.round(div.fields.length / Math.max(1, input.fixedCores?.length ?? 1));
        // Laubengang der Teilung: Galerie als Fassaden-Tag (Adapter) – dann trägt nur das Laubengang-Skelett die Felder
        const gallery = plate.facades.some((fc) => fc.tags.includes('gallery'));
        // Mittelgang der Teilung (Dok. 63): nur das Giebelspänner-Gerüst (Flur in der Tiefenmitte) trägt ihre Felder
        const want = div.access === 'Mittelgang' ? 'Mittelgang' : gallery ? 'Laubengang' : perCore <= 2 ? 'Zweispaenner' : perCore === 3 ? 'Dreispaenner' : 'Vierspaenner';
        const matches = (sk: Skeleton) => Object.values(sk.typologyByArm).every((t) => t === want);
        const ordered = [...r.skeletons.filter(matches), ...r.skeletons.filter((sk) => !matches(sk))];
        return ordered.find((sk) => partitionFromFields(sk, plate, P, input.mix, div).partitions.length > 0);
      }) : undefined;
      const compatible = fromFields ?? timer.time('S3.anchorSelect', () => r.skeletons.find((sk) =>
        projectAnchor(sk, plate, P, div) !== null &&
        partitionSkeleton(sk, plate, P, input.mix, { K: budget.maxPartitionsPerSkeleton, pass: 1, anchor: div, anchorDeviate: true }).partitions.length > 0));
      skeletons = compatible ? [compatible] : [];
      if (!compatible && r.skeletons.length) {
        // Ecke tiefer als rund 14 m (Messung 13.12.2026, Dok. 119 Nachtrag 3): die Engine findet dort keine Teilung mit Eingängen am
        // Podest/Stichflur – die Wohnung vor dem Kern wäre über 8 m tief mit nur einer Fassade (Fensterfläche < 1/8) – und schickt die
        // alte Teilung, die kein Grundgerüst trägt. Der Grund gehört in die Meldung, sonst sucht der Nutzer den Fehler bei den Feldern.
        // Tiefe am Eckquadrat ablesen (die Arme eines Eckabschnitts sind kurze Stummel, ihre Längsachse liegt quer)
        const deepCorner = Math.max(0, ...plate.joints.map((j) => Math.min(j.rect.x1 - j.rect.x0, j.rect.y1 - j.rect.y0)));
        const deepHint = deepCorner > DEEP_CORNER_MM
          ? ` Die Ecke ist innen ${(deepCorner / 1000).toFixed(1).replace('.', ',')} m tief: Die Wohnungen an der Ecke bekämen zu wenig Fensterfläche. Bis 15 m Gebäudetiefe plant PLOTRA die Ecke.`
          : '';
        rejections = [...rejections, rejection('skeleton', 'anchoredDivision', 'ANCHOR-INCOMPATIBLE', input.noFreeFallback
          ? `Kein Grundgerüst trägt die Teilung dieses Abschnitts (Kern oder Felder passen nicht zum Umriss) – nicht geplant.${deepHint}`
          : 'Kein Grundgerüst trägt die verankerte Teilung (keine Aufteilung innerhalb der Felder ±tol) – freie Suche als Rückfall')];
      }
    } else {
      skeletons = r.skeletons;
    }
  }
  return { token, input, inputHash: hashHex(input), budget, profile, plate, precheck: pre, skeletons, rejections };
}

/**
 * Job keys of all skeletons, in skeleton order: 'sk/<skeleton.key>' (duplicates get '#<n>').
 * Used identically by generateSync and the orchestrator so that merging is independent of the runner.
 */
export function jobKeys(prep: PreparedGeneration): string[] {
  const seen = new Map<string, number>();
  return prep.skeletons.map((sk) => {
    const base = `sk/${sk.key}`;
    const n = seen.get(base) ?? 0;
    seen.set(base, n + 1);
    return n === 0 ? base : `${base}#${n}`;
  });
}

export function jobKeyOf(prep: PreparedGeneration, skeletonId: Id): string {
  const i = prep.skeletons.findIndex((s) => s.id === skeletonId);
  if (i < 0) throw new InvariantError(`Skelett ${skeletonId} nicht in der vorbereiteten Generierung`);
  return jobKeys(prep)[i] as string;
}

// =====================================================================================================================
// S4–S18 for one skeleton
// =====================================================================================================================

const KNET_DEVIATION = 0.05;
/** circulation share (Diele + Flur axis area / unit axis area) of a placed unit */
function circShareOf(rooms: readonly { type: string; rects: readonly { x0: number; y0: number; x1: number; y1: number }[] }[]): number {
  const a = (r: (typeof rooms)[number]) => r.rects.reduce((s, q) => s + (q.x1 - q.x0) * (q.y1 - q.y0), 0);
  const total = rooms.reduce((s, r) => s + a(r), 0);
  return total > 0 ? rooms.filter((r) => r.type === 'DIELE' || r.type === 'FLUR').reduce((s, r) => s + a(r), 0) / total : 0;
}
/**
 * A unit re-derived around a moved shaft may not turn into a corridor plan: its circulation share stays below
 * max(WET_CIRC_MAX, base share + WET_CIRC_GROWTH). 0,25 = s_circ p90 band of the benchmark; at 0,20 / +0 most BY
 * wet plans of G2/G3 were lost (their default units already have 0,17–0,26). [ANNAHME BKG-H, round 2]
 */
const WET_CIRC_MAX = 0.25;
const WET_CIRC_GROWTH = 0.1;

/**
 * true if every slot served by a shaft that is not in `base` has a Bad or WC touching that shaft (≤ 250 mm) and did
 * not grow its circulation beyond max(WET_CIRC_MAX, base share + WET_CIRC_GROWTH) – a 30,7-m² Diele (share 0,31) in
 * G5/BY 'wohnkueche' bought the bath at the shaft (round 2).
 */
function movedShaftsUsed(asm: FloorAssembly, base: ShaftPlan, basePlaced: FloorAssembly['placed']): boolean {
  const key = (r: { x0: number; y0: number; x1: number; y1: number }) => `${r.x0},${r.y0},${r.x1},${r.y1}`;
  const old = new Set(base.shafts.map((s) => key(s.rect)));
  const gap = (a: { x0: number; y0: number; x1: number; y1: number }, b: typeof a) =>
    Math.max(0, b.x0 - a.x1, a.x0 - b.x1) + Math.max(0, b.y0 - a.y1, a.y0 - b.y1);
  for (const sh of asm.shaftPlan.shafts) {
    if (old.has(key(sh.rect))) continue;
    for (const id of sh.servesSlotIds) {
      const p = asm.placed.find((x) => x.slotId === id);
      if (!p) continue;
      const wet = p.roomsLocal.filter((r) => r.type === 'BAD' || r.type === 'WC').flatMap((r) => r.rects);
      if (!wet.some((q) => gap(q, sh.rect) <= 250)) return false;
      if (!shaftSeated(sh.rect, p.roomsLocal)) return false;
      const was = basePlaced.find((x) => x.slotId === id);
      if (circShareOf(p.roomsLocal) > Math.max(WET_CIRC_MAX, (was ? circShareOf(was.roomsLocal) : 0) + WET_CIRC_GROWTH) + 1e-9) return false;
    }
  }
  return true;
}

/** an assembly with a unit whose Tageslichtbad waits for a shaft of its own (gen/unit OWN_SHAFT) */
function hasOwnShaft(asm: FloorAssembly): boolean {
  return asm.placed.some((p) => isProvisional(p.derivation));
}

function isProvisional(d: { costTerms: Record<string, number> }): boolean {
  return d.costTerms[OWN_SHAFT] !== undefined;
}

/** Wall lines of the neighbours at the shared walls of `slotId` (floor frame, geom/fluchten.ts). */
function neighbourLines(part: SlotPartition, slotId: Id, placed: readonly FloorAssembly['placed'][number][]): AlignHint[] {
  const slot = part.slots.find((s) => s.id === slotId);
  if (!slot) return [];
  return partyWallLines(slot.rects, placed.filter((q) => q.slotId !== slotId).flatMap((q) => q.roomsLocal.flatMap((r) => r.rects)));
}

/** sweeps of the wall-line refinement (each slot against the current choice of its neighbours) */
const ALIGN_SWEEPS = 1;
/** deterministic work cap of the wall-line refinement per partition pass [ANNAHME BKG-H] */
const ALIGN_MAX_PARTITIONS = 12;

/**
 * Wandfluchten über Wohnungsgrenzen (Nutzer 03.11.2026): starting from the best assembly, every slot is derived once
 * more against the wall lines of its neighbours (gen/unit align.ts: snap + cost term 'align'); all derivations of the
 * slot – the regular ones and the aligned ones – then carry the misalignment against these lines in their cost, and
 * the floor beam chooses again. Without neighbour lines or new derivations the input is returned unchanged.
 */
function alignDerived(
  asm: FloorAssembly, part: SlotPartition, derived: readonly DerivedSlot[], derive: (ctx: DerivedSlot['ctx'], patternIds: ReadonlySet<string>) => DeriveResult | null,
): DerivedSlot[] | null {
  const cur = new Map(asm.placed.map((p) => [p.slotId, p]));
  const aug = new Map<Id, DeriveResult['derivations']>();
  for (let sweep = 0; sweep < ALIGN_SWEEPS; sweep++) {
    let changed = false;
    for (const d of derived) {
      const slot = part.slots.find((x) => x.id === d.ctx.slotId);
      const now = cur.get(d.ctx.slotId);
      if (!slot || !now || !d.result.derivations.length) continue;
      const lines = neighbourLines(part, slot.id, [...cur.values()]);
      // only a unit that ends beside a neighbour line is derived again (work: one extra derivation per such slot)
      if (!lines.length || !fluchtNearMisses(now.roomsLocal.flatMap((r) => r.rects), lines, bboxOf(slot.rects))) continue;
      const toCanon = invertT(canonicalToFloor(d.ctx));
      // again with the patterns of the slot's derivations only (zone search and fallbacks are not repeated)
      const res = derive(withAlignHints(canonicalizeContext(d.ctx), mapHints(toCanon, lines)), new Set(d.result.derivations.map((x) => x.patternId)));
      if (!res) continue;
      const box = bboxOf(slot.rects);
      // aligned derivations get ids of their own (derive ids count per context); equal geometry of the same pattern is
      // dropped (copies of a pattern keep their own derivation, so ties between them stay as without hints)
      const keyOf = (x: DeriveResult['derivations'][number]) => `${x.patternId}|${hashHex(x.rooms)}`;
      const seen = new Set<string>(d.result.derivations.map(keyOf));
      const fresh = res.derivations.filter((x) => !isProvisional(x) && !seen.has(keyOf(x)) && seen.add(keyOf(x)) !== undefined)
        .map((x) => ({ ...x, id: makeId('der', x.id, 'flucht', hashHex(x.rooms)) }));
      const all = [...d.result.derivations, ...fresh];
      const adjusted = all.map((x) => {
        const ac = roundScore(alignCost(toFloorFrame(x, d.ctx).flatMap((r) => r.rects), lines, box));
        return { ...x, cost: roundScore(x.cost - (x.costTerms['align'] ?? 0) + ac), costTerms: { ...x.costTerms, align: ac } };
      });
      aug.set(slot.id, adjusted);
      // ties keep the derivation order of gen/unit (stable sort; copies of a pattern stay behind/before as derived)
      const best = [...adjusted].sort((a, b) => a.cost - b.cost)[0];
      if (best && best.id !== now.derivation.id) {
        cur.set(slot.id, { ...now, derivation: best, roomsLocal: toFloorFrame(best, d.ctx) });
        changed = true;
      }
    }
    if (!changed) break;
  }
  if (!aug.size) return null;
  return derived.map((d) => {
    const a = aug.get(d.ctx.slotId);
    return a ? { ...d, result: { ...d.result, derivations: a } } : d;
  });
}

/** Wandfluchten: re-derivations without a pinned bath shaft per partition (work cap, the safety brake must not hit) */
const ALIGN_FREE_MAX = 2;

/** wet-led shaft plans per partition: first plan from the default plan, then follow the moved baths once more */
const WET_ROUNDS = 2;
/**
 * Deterministic cap on the wet-led plans of one partition (Fixer round 1, review Phase B): the default and the
 * access-end plan each start a chain (WET_ROUNDS) and a chain may retry with kept slots – without a cap the work of
 * one skeleton job grew until the wall-clock safety brake cut it, so the variants depended on machine speed and
 * worker count. 3 = one chain with its follow-up round and one retry. [ANNAHME BKG-H]
 */
const MAX_WET_PLANS = 3;

function emptyStats(): Required<Pick<GenStats, 'partitions' | 'unitContexts' | 'cacheHits' | 'expansions' | 'repairNodes' | 'derivations' | 'fallbackDerivations' | 'candidates'>> {
  return { partitions: 0, unitContexts: 0, cacheHits: 0, expansions: 0, repairNodes: 0, derivations: 0, fallbackDerivations: 0, candidates: 0 };
}

function typologyOfSlot(sk: Skeleton, armId: Id | null): Typology | undefined {
  if (armId !== null && sk.typologyByArm[armId]) return sk.typologyByArm[armId];
  const keys = Object.keys(sk.typologyByArm).sort();
  return keys.length ? sk.typologyByArm[keys[0] as string] : undefined;
}

/** true if any common key of the two k_net tables differs by more than 5 % (S13). */
function kNetDeviates(used: Record<string, number>, calibrated: Record<string, number>): boolean {
  for (const k of Object.keys(calibrated).sort()) {
    const a = used[k];
    const b = calibrated[k];
    if (a === undefined || b === undefined || a <= 0) continue;
    if (Math.abs(b - a) / a > KNET_DEVIATION) return true;
  }
  return false;
}

/**
 * S4–S18 for one skeleton (binding order: module-contracts §4.9). Throws InvariantError if a realised access
 * graph differs from its certified instance (GED ≠ 0) – that is a programming error, not a finding.
 */
/** Retry rounds of the partitioning with failed slot × type combinations banned (solveSkeleton). */
const BAN_ROUNDS = 4;

export function solveSkeleton(
  prep: PreparedGeneration, init: WorkerInitData, skeletonId: Id, caches: PipelineCaches, brake: SafetyBrake, timer: StageTimer = NO_TIMER,
): SkeletonJobResult {
  const jobKey = jobKeyOf(prep, skeletonId);
  const sk = prep.skeletons.find((s) => s.id === skeletonId) as Skeleton;
  const input = prep.input;
  // Konzept Schritt 2b: plan only within the anchored division (party walls on the field boundaries ±tolMm, type pinned
  // per field); passed into every partitionSkeleton call via PartitionOptions.anchor. Undefined ⇒ free partitioning.
  const anchor = input.anchoredDivision;
  // Dok. 41 Phase 1: das Grundgerüst ist fix – genau eine Aufteilung innerhalb der Felder (siehe GenInput.pipeline)
  const strict = input.pipeline === 'v2' && anchor !== undefined;
  const P = profileView(prep.profile);
  const budget = prep.budget;
  const plate = prep.plate;
  const options = resolveProjectOptions(input.options);
  const lib = timer.time('S0.library', () => libraryFor(init, prep.profile, caches, options));
  // Slots im Modus R (rollstuhlgerechte Wohnungen im BF-Geschoss, context.ts rSlotIds): eigenes Profil und Bibliothek
  let modeR: { P: ProfileView; lib: LibraryCertification } | null = null;
  const forCtx = (c: { mode: Mode }): { P: ProfileView; lib: LibraryCertification } => {
    if (c.mode === P.mode) return { P, lib };
    if (!modeR) {
      const prof = resolveProfileForInput(init, { ...input, mode: c.mode });
      modeR = { P: profileView(prof), lib: libraryFor(init, prof, caches, options) };
    }
    return modeR;
  };
  const weights = resolveWeights(init.rules, input.preset, input.weightsOverride);
  const stats = emptyStats();
  const rejections: Rejection[] = [];
  const candidates: Candidate[] = [];
  const seenIds = new Set<Id>();
  const kNetSamples: Parameters<typeof calibrateKNet>[0] = [];
  let aborted = false;

  // C-H8 reach of Bad/WC (mm): beyond it a wet room gets a shaft of its own (addOwnWetShafts)
  const reachWC = Math.round(P.get('design.shaftMaxDist').WC * 1000);
  // slot geometry × type without any layout (slotBanKey): banned in the retry partitioning below
  const failedSlots = new Set<string>();
  const runPartitions = (parts: SlotPartition[], pass: 1 | 2): void => {
    // Wandfluchten: the refinement runs on the first ALIGN_MAX_PARTITIONS partitions of a pass (DP order = cost order)
    let aligned = 0;
    for (const part of parts) {
      stats.partitions++;
      // shaft plans: the default plan, plus the access-end plan when it differs (Laubengang/Mittelgang, D5)
      const sp0 = timer.time('S5.shafts', () => planShafts(part, sk, plate, P));
      const spA = timer.time('S5.shafts', () => planShafts(part, sk, plate, P, 'access'));
      const plans: ShaftPlan[] = spA.id === sp0.id ? [sp0] : [sp0, spA];
      const basePlans = plans.length;
      let freed = 0;
      const wetInfo = new Map<Id, { base: ShaftPlan; placed: FloorAssembly['placed']; keep: Set<Id>; depth: number; own?: true }>();
      const customIds = new Set((options.customPatterns ?? []).map((p) => p.id));
      const upgradeOnly = new Set(options.upgradeOnlyPatterns ?? []);
      for (let pi = 0; pi < plans.length; pi++) {
        // safety brake also between the shaft plans of a partition (Fixer round 1: it was only checked after all plans)
        if (pi > 0 && brake.hit()) {
          aborted = true;
          break;
        }
        const sp = plans[pi] as ShaftPlan;
        const ctxs = timer.time('S6.contexts', () => buildSlotContexts(part, sk, sp, plate, P.track('slotContext'), input.seed));
        const derived: DerivedSlot[] = [];
        // Fixer round 1 (G1 < 5 s): a default / access-end plan with a slot without any layout cannot be assembled –
        // the remaining slots are not derived (≈ 80 % of the work of G1 job 0 went into such partitions). Wet-led
        // plans derive every slot: their failing slots decide the retry with kept shafts (`keep` below).
        const stopOnFail = !wetInfo.has(sp.id);
        let failed = false;
        for (let c of ctxs) {
          if (failed && stopOnFail) break;
          stats.unitContexts++;
          // RFC 014 U4: the key carries the reference library version when the reference mode is on
          // Staffelgeschoss (Nutzer 17.12.2026: „Also der unten“): das Feld plant zuerst nur mit den Mustern der Wohnung darunter
          const hint = part.slots.find((x) => x.id === c.slotId)?.patternIds;
          const memoKey = deriveMemoKey(c.cacheKey, budget, c.seed, options) + referenceMemoTag(options) + streifenMemoTag() + (hint?.length ? `|unten:${hint.join(',')}` : '');
          const hit = caches.derive.get(memoKey);
          let result: DeriveResult;
          if (hit) {
            stats.cacheHits++;
            result = hit;
          } else {
            const cc = canonicalizeContext(c);
            const m = forCtx(cc);
            const below = hint?.length ? activeLibrary(options).filter((p) => hint.includes(p.id)) : [];
            const rBelow = below.length ? timer.time('S7.derive', () => deriveUnit(cc, below, m.lib, m.P, budget, options)) : null;
            result = rBelow?.derivations.length ? rBelow : timer.time('S7.derive', () => deriveUnit(cc, activeLibrary(options), m.lib, m.P, budget, options));
            // RFC 014 U4 (Referenzmodus, interner Testgenerator): adapted Swiss reference units compete with the
            // pattern/zone layouts of the slot (no library loaded or option off ⇒ result unchanged)
            if (options.referenceMode) result = withReferences(result, deriveReference(cc, lib, P, budget, options, init.rules.referenceMode));
            caches.derive.set(memoKey, result);
            stats.expansions += result.stats.expansions;
            stats.repairNodes += result.stats.repairNodes;
          }
          // Ausweichtyp (Nutzer 28.11.2026, Leipziger 1 Hochpunkt: 4-Zi-Eckfeld 12,53 × 9,15 m ohne Grundriss, das ganze Bauteil blieb
          // leer): findet ein Feld der vorgegebenen Teilung für seinen Wohnungstyp keinen Grundriss, wird es mit einem Zimmer weniger
          // geplant – die Teilung bleibt, das Bauteil bekommt einen vollständigen Grundriss; der Bericht nennt die Abweichung
          // eingebaute Muster für angehobene Felder (Nutzer 30.11.2026) nur dort – in allen anderen Slots verworfen
          const notRaised = (r: DeriveResult): DeriveResult => {
            if (!upgradeOnly.size || !r.derivations.some((d) => upgradeOnly.has(d.patternId))) return r;
            const s0 = part.slots.find((x) => x.id === c.slotId);
            return s0?.fallbackType && s0.unitType !== s0.fallbackType ? r : { ...r, derivations: r.derivations.filter((d) => !upgradeOnly.has(d.patternId)) };
          };
          result = notRaised(result);
          // zweite Podestkante (Nutzer 18.12.2026, Slot.entryAlt): der Eingang an der Innenecke eines L-Felds hat keinen Grundriss im
          // verlangten Typ – erst mit der bisherigen Kante planen, dann den Typ verkleinern
          const slE = part.slots.find((x) => x.id === c.slotId);
          if (!result.derivations.length && slE?.entryAlt && slE.unitType === c.unitType) {
            const e0 = slE.entry;
            slE.entry = slE.entryAlt;
            const cx = buildSlotContexts(part, sk, sp, plate, P.track('slotContext'), input.seed).find((x) => x.slotId === c.slotId);
            const rx = cx ? notRaised(timer.time('S7.derive', () => deriveUnit(canonicalizeContext(cx), activeLibrary(options), forCtx(cx).lib, forCtx(cx).P, budget, options))) : null;
            if (cx && rx?.derivations.length) {
              rejections.push(...result.rejections);
              result = rx;
              c = cx;
              delete slE.entryAlt;
            } else slE.entry = e0;
          }
          const fromBelow = !!hint?.length || !!part.slots.find((x) => x.id === c.slotId)?.below;
          const down = TYPE_FALLBACK[c.unitType] ?? (fromBelow ? STAFFEL_TYPE_FALLBACK[c.unitType] : undefined);
          if (!result.derivations.length && down && input.anchoredDivision) {
            const sl = part.slots.find((x) => x.id === c.slotId);
            if (sl && sl.unitType === c.unitType) {
              const old = sl.unitType;
              sl.unitType = down;
              const cx = buildSlotContexts(part, sk, sp, plate, P.track('slotContext'), input.seed).find((x) => x.slotId === c.slotId);
              const rx = cx ? timer.time('S7.derive', () => deriveUnit(canonicalizeContext(cx), activeLibrary(options), forCtx(cx).lib, forCtx(cx).P, budget, options)) : null;
              if (cx && rx && rx.derivations.length) {
                rejections.push(...result.rejections);
                rejections.push(rejection('assemble', `${part.id}|${sl.id}`, 'FIELD-TYPE-FALLBACK', `Wohnung ${sl.index + 1}: ${old.replace('Zi', ' Zi')} im Feld nicht planbar – als ${down.replace('Zi', ' Zi')} geplant`, { measured: sl.index + 1 }));
                result = rx;
                c = cx;
              } else sl.unitType = old;
            }
          }
          // angehobenes Feld der Teilung (Nutzer 29.11.2026: flaches Endfeld am Flurring, 2 Zi nur mit einem eigenen Muster des Büros):
          // nur Grundrisse aus eigenen Mustern – ohne einen solchen der alte Typ (eingebaute Muster und Zonenplan des größeren Typs
          // passen nicht ins Feld)
          const slUp = part.slots.find((x) => x.id === c.slotId);
          if (slUp?.fallbackType && slUp.unitType !== slUp.fallbackType && slUp.unitType === c.unitType) {
            const own = result.derivations.filter((d) => customIds.has(d.patternId));
            if (own.length) result = { ...result, derivations: own };
            else {
              const old = slUp.unitType;
              slUp.unitType = slUp.fallbackType;
              const cx = buildSlotContexts(part, sk, sp, plate, P.track('slotContext'), input.seed).find((x) => x.slotId === c.slotId);
              const rx = cx ? timer.time('S7.derive', () => deriveUnit(canonicalizeContext(cx), activeLibrary(options), forCtx(cx).lib, forCtx(cx).P, budget, options)) : null;
              if (cx && rx) {
                rejections.push(...result.rejections);
                result = rx;
                c = cx;
              } else slUp.unitType = old;
            }
          }
          // rollstuhlgerechter Slot (Modus R) ohne Grundriss: im Modus des Geschosses planen – die Variante bleibt erhalten,
          // LBO-BARRIEREFREI nennt den Nachweis der rollstuhlgerechten Wohnung dann als offen
          if (!result.derivations.length && c.mode !== P.mode) {
            const cb = { ...c, mode: P.mode };
            const keyB = `${memoKey}|modeFallback`;
            const hitB = caches.derive.get(keyB);
            const rb = hitB ?? timer.time('S7.derive', () => deriveUnit(canonicalizeContext(cb), activeLibrary(options), lib, P, budget, options));
            if (!hitB) caches.derive.set(keyB, rb);
            const rbx = notRaised(rb);
            if (rbx.derivations.length) {
              rejections.push(...result.rejections);
              result = rbx;
              c = cb;
            }
          }
          // rejections are reported on hits too, so that counts do not depend on cache warmth (worker count)
          rejections.push(...result.rejections);
          stats.derivations += result.derivations.length;
          stats.fallbackDerivations += result.derivations.filter((d) => d.synthesizer === 'generic' || d.synthesizer === 'search').length;
          derived.push({ ctx: c, result });
          if (!result.derivations.length) failed = true;
        }
        // Bürovorgabe 02.11.2026 (Tageslichtbad mit eigenem Schacht): provisional layouts (OWN_SHAFT, the bath waits for a
        // shaft of its own, C-H8 'shaftReach' would fail) never take part in a final floor – they only seed the wet-led plan
        const clean = derived.map((d) => (d.result.derivations.some(isProvisional) ? { ...d, result: { ...d.result, derivations: d.result.derivations.filter((x) => !isProvisional(x)) } } : d));
        const cleanFailed = failed || clean.some((d) => d.result.derivations.length === 0);
        const asms = cleanFailed ? [] : timer.time('S14.assemble', () => assembleFloor(sk, part, sp, plate, clean, P, budget));
        // Wandfluchten über Wohnungsgrenzen: the best assembly is refined against the neighbours' wall lines
        const alignedSlots = asms[0] && aligned < ALIGN_MAX_PARTITIONS ? alignDerived(asms[0], part, clean, (cc, ids) => {
          const pats = activeLibrary(options).filter((p) => ids.has(p.id));
          return pats.length ? timer.time('S7.derive', () => deriveUnit(cc, pats, forCtx(cc).lib, forCtx(cc).P, budget, options)) : null;
        }) : null;
        if (alignedSlots) aligned++;
        // the aligned assemblies lead; the assemblies without the refinement stay behind them (variety: the floor beam of
        // the aligned slots may drop combinations the default beam kept, e.g. a copy of a pattern with an equal layout)
        const sigOf = (a: FloorAssembly) => a.placed.map((p) => p.derivation.id).join('|');
        const asmsA = alignedSlots ? (() => {
          const al = timer.time('S14.assemble', () => assembleFloor(sk, part, sp, plate, alignedSlots, P, budget));
          const seenA = new Set(al.map(sigOf));
          return [...al, ...asms.filter((a) => !seenA.has(sigOf(a)))];
        })() : asms;
        // wet-led shaft plans (D5 "Bad am Schacht", the shaft follows the bath): from the best assembly of the default
        // (and access-end) plan every bath that misses its shaft gets one; the units are derived again around it and compete with the
        // default plan. Followed once more (WET_ROUNDS); slots without a layout around a new shaft keep the base one.
        const failing = clean.filter((d) => d.result.derivations.length === 0).map((d) => d.ctx.slotId);
        const info = wetInfo.get(sp.id);
        const follow = (base: ShaftPlan, placed: FloorAssembly['placed'], depth: number, keep: Set<Id> = new Set(), own = false, retry = false): void => {
          // deterministic work cap (Fixer round 1): at most MAX_WET_PLANS wet-led re-derivations per partition (the retry
          // of a Tageslichtbad plan below may add one more)
          if (plans.length - basePlans >= MAX_WET_PLANS + (retry ? 1 : 0)) return;
          const spW = timer.time('S5.shafts', () => planShaftsAtWet(part, sk, base, placed, keep));
          if (spW && !plans.some((q) => q.id === spW.id)) {
            plans.push(spW);
            wetInfo.set(spW.id, own ? { base, placed, keep, depth, own } : { base, placed, keep, depth });
          }
        };
        // the shafts follow the aligned assembly (Wandfluchten): a bath or WC moved onto a neighbour line gets its shaft there
        const lead = asmsA[0] ?? asms[0];
        if (!info && lead) follow(sp, lead.placed, 1); // default and access-end plan
        else if (info && lead && info.depth < WET_ROUNDS) follow(sp, lead.placed, info.depth + 1);
        else if (info && !asms.length) {
          const keep = new Set([...info.keep, ...failing]);
          if (keep.size > info.keep.size) follow(info.base, info.placed, info.depth, keep);
        }
        // the best assembly with a provisional unit is followed as well: only the wet-led plan gives its Tageslichtbad
        // the shaft of its own (planShaftsAtWet); the units are then derived around it like every wet-led plan
        if (!failed && (!info || info.depth < WET_ROUNDS) && derived.some((d) => d.result.derivations.some(isProvisional))) {
          const own = timer.time('S14.assemble', () => assembleFloor(sk, part, sp, plate, derived, P, budget)).find(hasOwnShaft);
          if (own) follow(sp, own.placed, info ? info.depth + 1 : 1, new Set(), true);
        }
        // Wandfluchten (Nutzer 03.11.2026 „Fluchten vor Mix“, the shaft follows): a unit that still ends beside a
        // neighbour line because its own bath shaft (kind 'unit', serving only it) pins the wet rooms is derived again
        // without that shaft; the wet-led plan then gives the aligned bath a shaft of its own
        // (work: at most ALIGN_FREE_MAX re-derivations per partition)
        if (alignedSlots && asmsA[0] && (!info || info.depth < WET_ROUNDS)) {
          const lead0 = asmsA[0];
          for (const d of alignedSlots) {
            const id = d.ctx.slotId;
            const slot = part.slots.find((x) => x.id === id);
            const now = lead0.placed.find((x) => x.slotId === id);
            if (!slot || !now) continue;
            const lines = neighbourLines(part, id, lead0.placed);
            const box = bboxOf(slot.rects);
            if (!lines.length || !fluchtNearMisses(now.roomsLocal.flatMap((r) => r.rects), lines, box)) continue;
            const pinned = sp.shafts.filter((sh) => sh.kind === 'unit' && sh.servesSlotIds.length === 1 && sh.servesSlotIds[0] === id);
            if (!pinned.length || freed >= ALIGN_FREE_MAX) continue;
            freed++;
            const spX: ShaftPlan = { ...sp, id: makeId(sp.id, 'frei', id), shafts: sp.shafts.filter((sh) => !pinned.includes(sh)) };
            const cX = timer.time('S6.contexts', () => buildSlotContexts(part, sk, spX, plate, P.track('slotContext'), input.seed)).find((c) => c.slotId === id);
            if (!cX) continue;
            const ids = new Set(d.result.derivations.map((x) => x.patternId));
            const pats = activeLibrary(options).filter((q) => ids.has(q.id));
            if (!pats.length) continue;
            const res = timer.time('S7.derive', () => deriveUnit(withAlignHints(canonicalizeContext(cX), mapHints(invertT(canonicalToFloor(cX)), lines)), pats, forCtx(cX).lib, forCtx(cX).P, budget, options));
            const best = res.derivations
              .map((x) => ({ x, rooms: toFloorFrame(x, cX) }))
              .map((y) => ({ ...y, miss: fluchtNearMisses(y.rooms.flatMap((r) => r.rects), lines, box) }))
              .sort((a, b) => a.miss - b.miss || a.x.cost - b.x.cost || (a.x.id < b.x.id ? -1 : a.x.id > b.x.id ? 1 : 0))[0];
            if (!best || best.miss >= fluchtNearMisses(now.roomsLocal.flatMap((r) => r.rects), lines, box)) continue;
            follow(spX, lead0.placed.map((q) => (q.slotId === id ? { ...q, derivation: best.x, roomsLocal: best.rooms } : q)), info ? info.depth + 1 : 1);
          }
        }
        // Schacht aus dem Bad (Nutzer 18.12.2026: „Sie sollte eigentlich immer einfach aus der Position des Bades entstehen.
        // Das Regelgeschoss legt die Position fest.“): a unit whose Bad is cut out of the corner of a Schlafraum only
        // because its shaft sits there (badKerbe) is derived again without the shafts serving it alone; the wet-led plan
        // then puts the shaft into the free bath. The Staffel and the other floors take the shafts from this floor.
        const leadK = asmsA[0];
        if (leadK && (!info || info.depth < WET_ROUNDS)) {
          for (const now of leadK.placed) {
            if (now.derivation.costTerms[`${FX2}badKerbe`] === undefined || freed >= ALIGN_FREE_MAX) continue;
            const id = now.slotId;
            // shafts of this unit, a pair shaft too (the wet-led plan gives the neighbour's bath its shaft back)
            const pinned = sp.shafts.filter((sh) => sh.servesSlotIds.includes(id) && sh.kind !== 'fixed');
            if (!pinned.length) continue;
            freed++;
            const spX: ShaftPlan = { ...sp, id: makeId(sp.id, 'badfrei', id), shafts: sp.shafts.filter((sh) => !pinned.includes(sh)) };
            const cX = timer.time('S6.contexts', () => buildSlotContexts(part, sk, spX, plate, P.track('slotContext'), input.seed)).find((c) => c.slotId === id);
            if (!cX) continue;
            const cc = canonicalizeContext(cX);
            const res = timer.time('S7.derive', () => deriveUnit(cc, activeLibrary(options), forCtx(cc).lib, forCtx(cc).P, budget, options));
            const best = res.derivations
              .filter((x) => x.costTerms[`${FX2}badKerbe`] === undefined && x.rooms.some((r) => r.type === 'BAD'))
              .sort((a, b) => a.cost - b.cost || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))[0];
            if (!best) continue;
            // only this unit gets a new shaft (in its bath); every other unit keeps the shafts of the default plan
            const othersK = new Set(leadK.placed.filter((q) => q.slotId !== id).map((q) => q.slotId));
            follow(sp, leadK.placed.map((q) => (q.slotId === id ? { ...q, derivation: best, roomsLocal: toFloorFrame(best, cX) } : q)), info ? info.depth + 1 : 1, othersK);
          }
        }
        if (asms.length === 0) {
          const empty = derived.filter((d) => d.result.derivations.length === 0).map((d) => d.ctx.slotId);
          for (const id of empty) {
            const sl = part.slots.find((x) => x.id === id);
            if (sl) failedSlots.add(slotBanKey(sl.unitType, sl.rects));
            // Dok. 41: je Wohnung ohne Grundriss eine benannte Ablehnung (die Oberfläche zeigt sie statt eines Rückfalls)
            if (sl && strict) {
              const wM = (sl.bbox.x1 - sl.bbox.x0) / 1000;
              const dM = (sl.bbox.y1 - sl.bbox.y0) / 1000;
              rejections.push(rejection('assemble', `${part.id}|${sl.id}`, 'FIELD-NO-PLAN', `Wohnung ${sl.index + 1} (${sl.unitType.replace('Zi', ' Zi')}, ${wM.toFixed(2).replace('.', ',')} × ${dM.toFixed(2).replace('.', ',')} m): kein Grundriss gefunden`, { measured: sl.index + 1 }));
            }
          }
          rejections.push(rejection('assemble', part.id, 'ASSEMBLE', empty.length
            ? `Keine vollständige Geschossbelegung: ${empty.length} Wohnung(en) ohne zulässigen Grundriss`
            : 'Keine vollständige Geschossbelegung gefunden', { measured: empty.length }));
        }
        // a wet-led plan is only kept where its moved shafts are used: every unit with a new shaft has its Bad/WC at
        // it (otherwise the unit would carry a dead shaft, and the golden wetAtShaft check fails – G5, round 2) and
        // did not become a corridor plan (WET_CIRC_MAX)
        const usable = info ? asmsA.filter((asm) => movedShaftsUsed(asm, info.base, info.placed)) : asmsA;
        // Zweig dielen (16.11.2026, Leipziger 1 B3): a plan for a Tageslichtbad whose floors are all unusable (the same plan
        // moved a neighbour's bath shaft into the corner between Diele and Zimmer, movedShaftsUsed) is retried once with
        // only the Tageslichtbad getting a shaft – the other units keep theirs. Only as a retry (one plan beyond MAX_WET_PLANS):
        // as the first plan it shifted the goldens (G1/G2/G4/G11: more zone-search units, larger Diele + Flur in G4)
        if (info?.own && !info.keep.size && !usable.length) {
          const others = new Set(info.placed.filter((p) => !isProvisional(p.derivation)).map((p) => p.slotId));
          if (others.size) follow(info.base, info.placed, info.depth, others, false, true);
        }
        for (const asm0 of usable) {
          // Nutzer 03.11.2026: a Bad/WC off the shafts gets a shaft of its own (the layout stays, the bath goes round it)
          const own = timer.time('S5.shafts', () => addOwnWetShafts(part, sk, asm0.shaftPlan, asm0.placed, reachWC));
          const asm: FloorAssembly = own
            ? { ...asm0, shaftPlan: own.shaftPlan, placed: asm0.placed.map((p) => ({ ...p, roomsLocal: own.roomsBySlot.get(p.slotId) ?? p.roomsLocal })), trace: [...asm0.trace, ...own.shaftPlan.trace.slice(-1)] }
            : asm0;
          // RFC 014 U4: a floor with an adapted reference unit (layout from outside the grammar) that cannot be detailed
          // with GED = 0 is dropped with a rejection instead of failing the job; without reference units unchanged
          const withRef = asm.placed.some((p) => p.derivation.patternId.startsWith('REF:'));
          let detailed: { df: DetailedFloor; ug: Record<Id, UnitGraphs>; fg: FloorGraph; esc: ReturnType<typeof escapeDistances> };
          try {
            const df = timer.time('S15.detail', () => detailFloor(asm, lib, P));
            const ug = timer.time('S16.graphs', () => attachUnitGraphs(df, P));
            const fg = timer.time('S16.graphs', () => buildFloorGraph(df));
            const esc = timer.time('S16.graphs', () => escapeDistances(df, fg));
            for (const u of df.units) {
              const g = ug[u.id];
              if (!g || !g.fidelity.equalToCertified) {
                throw new InvariantError(
                  `GED ≠ 0: Wohnung ${u.id} (${u.patternId}) weicht von der zertifizierten Instanz ab` +
                    (g ? ` – fehlend [${g.fidelity.missingEdges.join(', ')}], zusätzlich [${g.fidelity.extraEdges.join(', ')}]` : ' – kein Graph'),
                );
              }
            }
            detailed = { df, ug, fg, esc };
          } catch (e) {
            if (!(e instanceof InvariantError)) throw e;
            if (withRef) {
              rejections.push(rejection('detail', part.id, 'REFERENCE', `Geschoss mit Wohnung nach Schweizer Vorbild nicht detaillierbar – verworfen (${e.message})`));
              continue;
            }
            // Integrator round 1 (Phase E): a floor whose detailing realises another access graph than the certified
            // instance (GED ≠ 0, e.g. Refit Kopfbau NB-kopf-4091) is dropped with a rejection instead of aborting the
            // whole run – the cause stays visible in the rejections (root cause open: door realisation in gen/detail)
            if (!/Zugangsgraph|GED ≠ 0/.test(e.message)) throw e;
            rejections.push(rejection('detail', part.id, 'GED0', `Geschoss nicht detaillierbar (Zugangsgraph ≠ zertifizierte Instanz) – verworfen (${e.message})`));
            continue;
          }
          const { df, ug, fg, esc } = detailed;
          const report = timer.time('S17.rules', () => evaluateRules({ input, plate, precheck: prep.precheck, floor: df, unitGraphs: ug, floorGraph: fg, escape: esc }, P));
          const m = timer.time('S18.score', () => computeMetrics({ input, plate, floor: df, unitGraphs: ug, floorGraph: fg, escape: esc, pairTerms: asm.pairTerms }, P));
          const sc = timer.time('S18.score', () => scoreVariant(m, report, weights, input.preset, input.exploration, asm.pairTerms, input.groupWeightsOverride));
          const floor = composeFloorPlan(df, ug, m.units, fg);
          const decisionPath: DecisionPath = {
            skeletonKey: sk.key,
            partitionId: part.id,
            shaftPlanId: asm.shaftPlan.id,
            perSlot: asm.placed.map((p) => {
              const ctx = asm.contexts.find((c) => c.slotId === p.slotId);
              return {
                slotId: p.slotId, cacheKey: ctx?.cacheKey ?? '', patternId: p.derivation.patternId, instanceId: p.derivation.instanceId,
                derivationId: p.derivation.id, synthesizer: p.derivation.synthesizer,
              };
            }),
          };
          const id = makeId('var', hashHex(decisionPath));
          if (seenIds.has(id)) continue;
          seenIds.add(id);
          const fallbackUnits = df.units.filter((u) => u.synthesizer === 'generic' || u.synthesizer === 'search').length;
          // schiefe Ecke (gen/unit/skewJoint.ts): Ketten aus Bad/WC/Abstell quer zur Lagengrenze im Geschoss (Vorrang in S19)
          const skewStrict = plate.skewJointsLocal?.length ? asm.placed.reduce((n, p) => n + ((p.derivation.costTerms[SKEW_CHAIN_TERM] ?? 0) > SKEW_CHAIN_COST + 1e-9 ? 1 : 0), 0) : 0;
          const steps: TraceStep[] = [
            ...sk.trace, ...part.trace, ...sp.trace, ...asm.trace,
            ...(plate.skewJointsLocal?.length ? [trace('score', SKEW_TRACE, `Schiefe Ecke: ${skewStrict} Wohnung(en) mit Kette aus Bad/WC/Abstell quer zur Lagengrenze`, ['Dok. 53 E1'], { skewStrict })] : []),
            trace('score', 'CANDIDATE_SCORED', `Kandidat aus Skelett ${sk.key}, Partition ${part.id} (Pass ${pass}): S = ${roundScore(sc.S).toFixed(3).replace('.', ',')}`, ['E2'], {
              pass, units: df.units.length, fallbackUnits, hard: report.hard.length, warnings: report.warnings.length,
            }),
          ];
          const variant: Candidate['variant'] = {
            id,
            seed: input.seed,
            state: input.state,
            inputHash: prep.inputHash,
            profileHash: prep.profile.hash,
            // Leistung: der Ergebnis-Hash wird erst für die ausgewählten Varianten berechnet (withResultHash)
            resultHash: '',
            decisionPath,
            floor,
            metrics: m.floor,
            score: sc,
            report,
            trace: steps,
            flags: { fallbackUnits, exploration: sc.G < 1 },
          };
          candidates.push({ variant });
          stats.candidates++;
          if (pass === 1) {
            for (const u of df.units) {
              const slot = part.slots.find((s) => s.id === u.slotId);
              const um = m.units[u.id];
              const typology = slot ? typologyOfSlot(sk, slot.armId) : undefined;
              if (!slot || !um || !typology) continue;
              kNetSamples.push({ typology, unitType: u.unitType, axisAreaM2: m2(slot.rects.reduce((a, r) => a + areaMm2(r), 0)), woflvM2: um.woflv });
            }
          }
        }
      }
      if (brake.hit()) {
        aborted = true;
        break;
      }
    }
  };

  const K = strict ? 1 : budget.maxPartitionsPerSkeleton;
  // Dok. 41 Schritt 1d: mit pipeline 'v2' die Felder der Teilung unverändert als Slots; nur wenn das nicht geht, die Wandsuche
  const pFields = strict && anchor ? timer.time('S4.partition', () => partitionFromFields(sk, plate, P, input.mix, anchor)) : null;
  const p1 = pFields && pFields.partitions.length > 0 ? pFields : timer.time('S4.partition', () => partitionSkeleton(sk, plate, P, input.mix, { K, pass: 1, anchor }));
  if (pFields && !pFields.partitions.length) rejections.push(...pFields.rejections);
  rejections.push(...p1.rejections);
  const strictRejMark = rejections.length;
  runPartitions(p1.partitions, 1);
  // Nutzer 02.11.2026 („Mix noch nicht festgelegt, die Größe entscheidet“): without „Mix strikt“ a second pass lets every
  // type compete by slot area and office targets; it adds the partitions the mix pass did not have (same partition budget)
  if (!aborted && !options.mixStrict && !strict) {
    const seenP = new Set(p1.partitions.map((x) => x.id));
    const pf = timer.time('S4.partition', () => partitionSkeleton(sk, plate, P, input.mix, { K, pass: 1, freeTypes: true, anchor }));
    runPartitions(pf.partitions.filter((x) => !seenP.has(x.id)), 1);
  }

  // Prüfung 16.11.2026 (Blockrand 70 B0): fand die strenge Schlauch-Regel der Zonen-Suche (EV-AUFENTHALT-STREIFEN) für dieses
  // Skelett keine Belegung, werden dieselben Partitionen einmal mit der milden Regel abgeleitet (Schlauch als Kosten und
  // Befund), bevor die Teilung abweicht – sonst gewann eine andere Skelettvariante mit anderer Schachtlage (4-Zi Diele + Flur
  // 14,6 statt 12,8 m², 2-Zi Wohnküche 40,1 m² und 3-Zi ohne Abstellraum). Lieber ein Befund als ein schlechterer Plan. Die
  // Ablehnungen „ohne Grundriss“ des strengen Laufs entfallen dann (die Wohnungen haben einen Grundriss)
  if (!aborted && candidates.length === 0 && p1.partitions.length > 0) {
    const mark = rejections.length;
    withStreifenMild(() => runPartitions(p1.partitions, 1));
    if (candidates.length > 0) {
      const rest = rejections.splice(strictRejMark);
      rejections.push(...rest.filter((r, i) => i >= mark - strictRejMark || r.ruleId !== 'FIELD-NO-PLAN'));
    }
  }

  // Konzept Schritt 3 (benannte Abweichung): the hard-pinned anchored passes found nothing – a field's pinned type does
  // not fit. Retry the anchored partitioning once with type deviations allowed (anchorDeviate): the DP keeps the walls
  // within ±tol and the pinned type wherever feasible, and only changes the type of an otherwise-impossible field. Each
  // such change is reported per field (toPartition → ANCHOR_TYPE_DEVIATION, carried into the variant trace).
  if (!aborted && anchor && candidates.length === 0) {
    const pd = timer.time('S4.partition', () => partitionSkeleton(sk, plate, P, input.mix, { K, pass: 1, anchor, anchorDeviate: true }));
    rejections.push(...pd.rejections);
    const seenD = new Set(pd.partitions.map((x) => x.id));
    runPartitions(pd.partitions, 1);
    if (!options.mixStrict && !strict && candidates.length === 0) {
      const pdf = timer.time('S4.partition', () => partitionSkeleton(sk, plate, P, input.mix, { K, pass: 1, freeTypes: true, anchor, anchorDeviate: true }));
      runPartitions(pdf.partitions.filter((x) => !seenD.has(x.id)), 1);
    }
  }

  // no partition could be assembled: partition again without the slot × type combinations that had no layout (at most
  // twice; e.g. G4 with lift cores – a 4 Zi beside the wider core fails, the same slot as 3 Zi derives)
  for (let round = 0; round < BAN_ROUNDS && !strict && !aborted && candidates.length === 0 && failedSlots.size > 0; round++) {
    const before = failedSlots.size;
    const pb = timer.time('S4.partition', () => partitionSkeleton(sk, plate, P, input.mix, { K, pass: 1, freeTypes: !options.mixStrict, ban: new Set(failedSlots), anchor }));
    if (!pb.partitions.length) break;
    runPartitions(pb.partitions, 1);
    if (failedSlots.size === before) break;
  }

  // S13: k_net calibration ⇒ Segment-DP pass 2 (once)
  if (!aborted && !strict && kNetSamples.length > 0 && p1.partitions.length > 0) {
    const used = p1.partitions[0]!.kNet;
    const calibrated = calibrateKNet(kNetSamples);
    if (kNetDeviates(used, calibrated)) {
      const p2 = timer.time('S4.partition', () => partitionSkeleton(sk, plate, P, input.mix, { K, pass: 2, kNet: calibrated, anchor }));
      rejections.push(...p2.rejections);
      runPartitions(p2.partitions, 2);
    }
  }

  if (aborted) {
    for (const c of candidates) c.variant.flags = { ...c.variant.flags, aborted: true };
  }
  return {
    token: prep.token,
    jobKey,
    candidates,
    rejections: aggregateRejections(rejections),
    stats: { ...stats, safetyBrakeHit: aborted, skippedSkeletons: [] },
  };
}

// =====================================================================================================================
// composition, merge, selection
// =====================================================================================================================

/** DetailedFloor + graphs + metrics + floor graph ⇒ FloorPlan (S16/S18 results attached to the units). */
export function composeFloorPlan(df: DetailedFloor, graphs: Record<Id, UnitGraphs>, metrics: Record<Id, UnitMetrics>, fg: FloorGraph): FloorPlan {
  const { instanceByUnit: _instances, ...rest } = df;
  void _instances;
  const units: Unit[] = df.units.map((u) => {
    const g = graphs[u.id];
    const mt = metrics[u.id];
    if (!g) throw new InvariantError(`composeFloorPlan: Graphen für Wohnung ${u.id} fehlen`);
    if (!mt) throw new InvariantError(`composeFloorPlan: Kennzahlen für Wohnung ${u.id} fehlen`);
    return { ...u, graphs: g, metrics: mt };
  });
  return { ...rest, units, floorGraph: fg };
}

/** S19 options derived from the input (architektur-generator §4.18). */
export function selectOptionsFor(input: GenInput): SelectOptions {
  const n = Math.max(1, Math.trunc(input.nVariants));
  const requestedTypes = [...new Set(input.mix.filter((m) => m.share > 0).map((m) => m.unitType))].sort();
  // RFC 017 § 11: the option „Freisitz: Loggia“ reaches the ranking (deviation ZIEL-FREISITZ for balconies)
  return { n, lambda: 0.35, exploration: input.exploration, paretoMax: 4, nicheCap: Math.ceil(n / 3), requestedTypes, freisitz: resolveProjectOptions(input.options).freisitz };
}

/**
 * Host-Filter (siehe GenerateSyncOptions.accept). Optional `preferred`: unter den zugelassenen Kandidaten die bevorzugten (schiefe Ecke:
 * zurückgedreht ohne Stufe 3 „Übergang“, Nutzer 17.12.2026: „Wände bei Winkeln, die nicht 90° sind, merkwürdig verzerrt“). Gibt es
 * mindestens einen bevorzugten Kandidaten, kommen nur diese in die Auswahl; sonst alle zugelassenen wie bisher (kein Planverlust).
 */
export type CandidateFilter = ((v: Candidate['variant']) => boolean | string) & { preferred?: (v: Candidate['variant']) => boolean };

export interface FinalizeOptions {
  token: number;
  done: boolean;
  elapsedMs?: number;
  /** jobs that failed (internal error) or were never run */
  skippedSkeletons?: string[];
  /** Ergebnis-Hashes der ausgewählten Varianten berechnen (Standard); der Pool rechnet sie erst an den vollständigen
   *  Varianten nach dem Abruf aus den Workern (die Kandidaten im Hauptthread sind gekürzt) */
  hashes?: boolean;
  /**
   * Host-Filter vor der Auswahl (S19): nur Kandidaten, für die er true liefert, kommen in die Auswahl. Der Kern kennt keine
   * Host-Daten – der Host (z. B. Sicherheitsprüfung nach dem Zurückdrehen schiefer Ecken, host/index.ts skewAcceptor) reicht
   * sie als Callback herein. true = zulassen; false oder ein Text (Grund, deutsch) = ablehnen. Bleibt kein berechtigter
   * Kandidat übrig, ist das Ergebnis leer (mit Ablehnung 'SKEW-UNSAFE' samt Gründen): die Lockerungsleiter versucht dann
   * andere Läufe, und der Host meldet die Ablehnung, wenn auch diese keinen sicheren Kandidaten liefern.
   */
  accept?: CandidateFilter;
}

/** resultHash über Grundriss und Prüfbericht (golden determinism); nur für ausgewählte Varianten berechnet. */
export function withResultHash<T extends Variant>(v: T): T {
  return v.resultHash ? v : { ...v, resultHash: hash64Hex({ floor: v.floor, report: v.report }) };
}

/**
 * Wendet den Host-Filter auf die auswählbaren Kandidaten an (dieselbe Zulassung wie selectVariants: G = 1, bei Exploration
 * G > 0). Sicher nachrückende Alternativen ersetzen so verworfene. Ohne einen akzeptierten Kandidaten: leerer Pool und eine
 * Ablehnung 'SKEW-UNSAFE' mit den (höchstens drei verschiedenen) Gründen.
 */
function acceptedCandidates(cands: readonly Candidate[], accept: CandidateFilter, exploration: boolean): { pool: readonly Candidate[]; rejected: Rejection[] } {
  const eligible = (c: Candidate): boolean => (exploration ? c.variant.score.G > 0 : c.variant.score.G === 1);
  const ok = new Set<Candidate>();
  const reasons = new Set<string>();
  let any = false;
  for (const c of cands) {
    if (!eligible(c)) continue;
    any = true;
    const v = accept(c.variant);
    if (v === true) ok.add(c);
    else if (typeof v === 'string') reasons.add(v);
  }
  if (ok.size > 0 && accept.preferred) {
    // nur bevorzugte zugelassene Kandidaten, wenn es welche gibt (die übrigen zugelassenen fallen weg; nicht auswählbare bleiben im Pool)
    const pref = [...ok].filter((c) => accept.preferred!(c.variant));
    if (pref.length > 0 && pref.length < ok.size) {
      const keep = new Set(pref);
      return { pool: cands.filter((c) => !eligible(c) || keep.has(c)), rejected: [] };
    }
  }
  if (!any || ok.size > 0) return { pool: cands.filter((c) => !eligible(c) || ok.has(c)), rejected: [] };
  const msg = `Kein Kandidat lässt sich regelsicher zurückdrehen${reasons.size ? ` (${[...reasons].sort().slice(0, 3).join('; ')})` : ''}.`;
  return { pool: [], rejected: [rejection('select', 'host-accept', 'SKEW-UNSAFE', msg, { measured: cands.filter(eligible).length })] };
}

const NUMERIC_STATS = ['partitions', 'unitContexts', 'cacheHits', 'expansions', 'repairNodes', 'derivations', 'fallbackDerivations'] as const;

/**
 * Merges job results in jobKey order (input order does not matter) and selects the variants (S19).
 * Identical for generateSync and the worker pool (§7 guarantees 1 and 3).
 */
export function finalizeResult(prep: PreparedGeneration, results: readonly SkeletonJobResult[], lib: LibraryCertification | null, o: FinalizeOptions): GenResult {
  const sorted = stableSortBy([...results], byKey((r) => r.jobKey));
  const seen = new Set<Id>();
  const cands: Candidate[] = [];
  for (const r of sorted) {
    for (const c of r.candidates) {
      if (seen.has(c.variant.id)) continue;
      seen.add(c.variant.id);
      cands.push(c);
    }
  }
  const selOpts = selectOptionsFor(prep.input);
  const filtered = prep.precheck.ok && o.accept ? acceptedCandidates(cands, o.accept, selOpts.exploration === true) : { pool: cands, rejected: [] as Rejection[] };
  // Eckkern mit Laubengängen (Nutzer 29.11.2026: „die letzte Wohnung geht über die volle Tiefe und der Laubengang ist nur halb so
  // lang“): unter den regelkonformen Plänen die mit den meisten verkürzten Galerien (Skelett „|Ende …“) – kein Gang am Giebel, den
  // niemand braucht; ohne solche Pläne wie bisher
  let pool = filtered.pool;
  if (prep.input.accessPreference === 'eckkernLaubengang') {
    const ends = (c: Candidate): number => (c.variant.decisionPath?.skeletonKey ?? '').split('|Ende').length - 1;
    const conform = pool.filter((c) => c.variant.score.G === 1);
    const most = Math.max(0, ...conform.map(ends));
    if (most > 0) pool = conform.filter((c) => ends(c) === most);
  }
  const variants: Variant[] = prep.precheck.ok && pool.length > 0 ? selectVariants(pool, selOpts) : [];
  const stats: GenStats = {
    elapsedMs: o.elapsedMs ?? 0,
    skeletons: prep.skeletons.length,
    partitions: 0, unitContexts: 0, cacheHits: 0, expansions: 0, repairNodes: 0, derivations: 0, fallbackDerivations: 0,
    candidates: cands.length,
    safetyBrakeHit: sorted.some((r) => r.stats.safetyBrakeHit === true),
    skippedSkeletons: [...new Set([...(o.skippedSkeletons ?? []), ...sorted.flatMap((r) => r.stats.skippedSkeletons ?? [])])].sort(),
  };
  for (const r of sorted) for (const k of NUMERIC_STATS) stats[k] += r.stats[k] ?? 0;
  // Fixer round 1: when the safety brake fired or a skeleton was skipped, EVERY variant is marked aborted – the
  // selection then depends on timing (module-contracts §7 holds only for runs without the brake)
  const truncated = stats.safetyBrakeHit === true || (stats.skippedSkeletons?.length ?? 0) > 0;
  const hashed = o.hashes === false ? variants : variants.map(withResultHash);
  const outVariants = truncated ? hashed.map((v) => ({ ...v, flags: { ...v.flags, aborted: true } })) : hashed;
  return {
    token: o.token,
    done: o.done,
    variants: outVariants,
    precheck: prep.precheck,
    rejections: aggregateRejections([...prep.rejections, ...sorted.flatMap((r) => r.rejections), ...filtered.rejected]),
    profile: { id: prep.profile.id, hash: prep.profile.hash, gaps: prep.profile.gaps, warnings_de: prep.profile.warnings_de },
    library: lib ? { coverage: lib.coverage, errors: lib.errors } : { coverage: [], errors: [] },
    stats,
  };
}

export interface GenerateSyncOptions {
  token?: number;
  caches?: PipelineCaches;
  /** default: never fires (reference runs are fully deterministic); the orchestrator passes a timed brake */
  brake?: SafetyBrake;
  /** brake per skeleton job (created when the job starts; inline runner: core.jobSafetyBrake); wins over `brake` */
  brakeFor?: (skeletonId: Id) => SafetyBrake;
  /** Zeitmessung je Stufe (Diagnose/Benchmark; beeinflusst kein Ergebnis) */
  timer?: StageTimer;
  /** Host-Filter der Kandidaten vor der Auswahl (siehe FinalizeOptions.accept) */
  accept?: CandidateFilter;
}

/** Reference runner: one thread, same results as the worker pool. */
export function generateSync(input: GenInput, init: WorkerInitData, opts: GenerateSyncOptions = {}): GenResult {
  // Lockerungsleiter (core/relax): no run ends without a result while a low-priority parameter can still be relaxed
  const r = withRelaxation(input, (i) => generateOnce(i, init, opts));
  // Konzept Schritt 1 (Rückfall auf freie Suche, nicht verhandelbar): only AFTER the relaxation ladder has been exhausted
  // on the anchored input (so legitimate anchored/exploration variants are never pre-empted) and it still has no variant
  // (precheck passed ⇒ a free result is possible), re-run WITHOUT the anchored division and return those, marked. The
  // result is never empty solely because anchoredDivision was set, and the free search is itself relaxed if it needs to be.
  if (input.anchoredDivision && !input.noFreeFallback && r.precheck.ok && r.variants.length === 0) {
    const free = withRelaxation({ ...input, anchoredDivision: undefined }, (i) => generateOnce(i, init, opts));
    if (free.variants.length > 0) return markAnchorFallback(free, 'Grundgerüst/Teilung oder Grundrisse der Felder auch nach Lockerung nicht lösbar');
  }
  return r;
}

/**
 * Konzept Schritt 1 (Rückfall auf freie Suche, nicht verhandelbar): a result reached WITH an anchored division never has
 * fewer variants than the free search would. When anchoring yields none – skeleton synthesis, precheck or partitions
 * failing under the division – the free-search variants are returned and marked (rejection 'ANCHOR-FALLBACK' + a trace
 * step per variant) so the caller sees that anchoring did not take. The result is never empty solely because
 * anchoredDivision was set.
 */
export function markAnchorFallback(free: GenResult, reason_de: string): GenResult {
  const msg = `Verankerte Teilung ohne Ergebnis – freie Suche als Rückfall: ${reason_de}`;
  const step = trace('fallback', 'ANCHOR_FALLBACK', msg, ['Schritt 1']);
  return {
    ...free,
    rejections: aggregateRejections([...free.rejections, rejection('fallback', 'anchoredDivision', 'ANCHOR-FALLBACK', msg, { measured: free.variants.length })]),
    variants: free.variants.map((v) => ({ ...v, trace: [...v.trace, step], flags: { ...v.flags } })),
    profile: { ...free.profile, warnings_de: [...free.profile.warnings_de, msg] },
  };
}

function generateOnce(input: GenInput, init: WorkerInitData, opts: GenerateSyncOptions = {}): GenResult {
  const token = opts.token ?? 0;
  const caches = opts.caches ?? newCaches();
  const brake = opts.brake ?? safetyBrake(Number.POSITIVE_INFINITY);
  const timer = opts.timer ?? NO_TIMER;
  const prep = prepare(input, init, token, timer);
  const lib = libraryFor(init, prep.profile, caches);
  const results: SkeletonJobResult[] = [];
  for (const sk of prep.skeletons) results.push(solveSkeleton(prep, init, sk.id, caches, opts.brakeFor ? opts.brakeFor(sk.id) : brake, timer));
  return timer.time('S19.select', () => finalizeResult(prep, results, lib, { token, done: true, ...(opts.accept ? { accept: opts.accept } : {}) }));
}
