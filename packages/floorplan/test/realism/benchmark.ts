/**
 * Kennzahlen des Realismus-Benchmarks (datensaetze-integration §1.4, AP-10): generierte Wohnungen gegen die
 * SD-v3-Priors. Reine Funktionen über `UnitSample`s und den Referenzdateien; Testcode, nicht im Bundle.
 *
 * Referenzen je Raumtyp t und Zimmerzahl z:
 *  - „CH“: `priors.json rooms.<t>.<z>.areaM2` (Schweizer Rohwerte, nur P1-Zellen mit n ≥ 10 aus ≥ 3 Sites).
 *  - „DE“: dieselbe Verteilung, multiplikativ so verschoben, dass ihr Median das zweistufige DE-Ziel trifft
 *    (`deScaling.ts`, Formel §1.1 Nr. 2): Faktor = target_DE(t, z) / area_p50_CH(t, z) (ANNAHME: die Form der
 *    Verteilung bleibt, nur die Lage wird skaliert). Nur für Typen im DE-Raumprogramm der Vorlage
 *    (SCHLAFEN, ZIMMER, WOHNEN, KUECHE, DIELE, FLUR ab 4 Zi, BAD, WC ab 4 Zi, ABSTELL); sonst nur CH.
 *  - Küchen (KUECHE, KOCHNISCHE): nur geschlossene Küchen, wie die Priors (K3).
 *  - SCHLAFEN: Hauptschlafraum (`nightRooms.<z>.main`, größter Nachtraum ohne die 14-m²-Schwelle der Typ-Abbildung),
 *    nicht die SCHLAFEN-Zelle (dort nur Räume ≥ 14 m², nach unten abgeschnitten; Kritik AP-2, Befund 2).
 * Gepoolte Werte je Typ (über alle Zi) vergleichen gegen die Mischung der Zi-Referenzen, gewichtet mit der Zahl der
 * generierten Räume je Zi.
 */
import type { TypedGraph } from '@/graph';
import { nearestByGed } from '@/graph';
import {
  type MixtureCdf, type Quantiles, cdfFromQuantiles, cdfLeft, censorAt, ksDistance, mixture, outsideP10P90, sampleQuantiles, scaleQuantiles, wasserstein1,
} from './stats';
import { type ScalingResult, programmeFromTemplate, programmeMinArea, scaleFromPriors } from './deScaling';
import type { CanonicalGraph, ReferenceSet, RoomCell, ZiKey } from './reference';
import type { UnitSample } from './extract';

export const BASELINE_SCHEMA = 'bkgh-realism-baseline/1' as const;

/** Raumtypen im Bericht (Reihenfolge der Tabellen). */
export const ROOM_TYPES = ['WOHNEN', 'WOHNKUECHE', 'ESSEN', 'KUECHE', 'KOCHNISCHE', 'SCHLAFEN', 'ZIMMER', 'DIELE', 'FLUR', 'BAD', 'WC', 'ABSTELL'] as const;
/** Typen mit D_KS-Ziel ≤ 0,25 (§1.4). */
export const KS_TARGET_TYPES = ['ZIMMER', 'SCHLAFEN', 'WOHNEN', 'KUECHE', 'BAD', 'DIELE'] as const;

/**
 * Ziele aus §1.4, vom Büro am 30.10.2026 bestätigt (D5: D_KS ≤ 0,25 je Typ, Bad am Schacht ≥ 65 % auf
 * Raumpolygon-Basis, Grundrate SCHLAFEN/ZIMMER am Schacht ≤ 25 %, Fallback ≤ 15 % als M4-Ziel; D3: WC ≤ 3,8 m²);
 * hier nur gemeldet, nicht erzwungen.
 */
export const TARGETS = {
  ksMax: 0.25,
  gedSimilarityMedianMin: 0.8,
  bathAtShaftMin: 0.65,
  baseRateMax: 0.25,
  wcMaxM2: 3.8,
  circMedian: [0.1, 0.14] as [number, number],
  circP90Max: 0.2,
  fallbackMax: 0.15,
  ch3ViolationMax: 0,
  topPatterns: 50,
  /** D1: gezählte Abstellfläche ≥ dieser Anteil des Projektziels (rules.json storage.warnBelowShare) */
  storageWarnShare: 0.8,
} as const;

const CLOSED_KITCHEN: ReadonlySet<string> = new Set(['KUECHE', 'KOCHNISCHE']);
const BASE_RATE_TYPES: ReadonlySet<string> = new Set(['ZIMMER', 'SCHLAFEN']);

/** Profilangaben je Land, die die DE-Skalierung braucht (aus rules.json und dem aufgelösten Profil). */
export interface StateContext {
  state: string;
  /** effektive Mindestfläche je Raumtyp (P.room(t).effMinArea) */
  minArea: Record<string, number>;
  /** maxAspect je Raumtyp (P.room(t).maxAspect), null = keine Grenze */
  maxAspect: Record<string, number | null>;
  /** rules.json unitSizes.defaultTarget: Zi → [min, max, target] */
  defaultTarget: Record<string, [number, number, number]>;
  /** rules.json unitTemplates[<z>Zi].rooms */
  templateRooms: Record<string, string[]>;
}

export interface CaseRun {
  caseId: string;
  state: string;
  precheckOk: boolean;
  variants: number;
  /** Wohnungen in allen ausgewählten Varianten bzw. in den Top-3 */
  unitsAll: number;
  fallbackUnitsAll: number;
  unitsTop: number;
  fallbackUnitsTop: number;
  synthesizersTop: Record<string, number>;
  unitTypesTop: Record<string, number>;
  /** Mix-Erfüllung der Rang-1-Variante (%) */
  mixPctTop1: number | null;
}

// --------------------------------------------------------------------------------------------- Hilfen

export const r4 = (x: number | null | undefined): number | null => {
  if (x === null || x === undefined || !Number.isFinite(x)) return null;
  const v = Math.round(x * 1e4) / 1e4;
  return v === 0 ? 0 : v;
};

function roundQ(q: Quantiles | null): Quantiles | null {
  if (!q) return null;
  return { n: q.n, p10: r4(q.p10) as number, p25: r4(q.p25) as number, p50: r4(q.p50) as number, p75: r4(q.p75) as number, p90: r4(q.p90) as number };
}

const share = (xs: readonly boolean[]): number | null => (xs.length ? xs.filter(Boolean).length / xs.length : null);

function countBy(xs: readonly string[]): Record<string, number> {
  const m: Record<string, number> = {};
  for (const x of [...xs].sort()) m[x] = (m[x] ?? 0) + 1;
  return m;
}

const ziKey = (z: number): ZiKey => String(z) as ZiKey;

// --------------------------------------------------------------------------------------------- DE-Skalierung

export interface DeScalingInfo {
  zi: number;
  netDeM2: number;
  remainderM2: number;
  overshootM2: number;
  targets: Record<string, number>;
  minBinding: string[];
}

/** DE-Ziele je Zi für ein Land. */
export function deScalings(ref: ReferenceSet, ctx: StateContext): Record<string, ScalingResult> {
  const out: Record<string, ScalingResult> = {};
  for (let z = 1; z <= 5; z++) {
    const tpl = ctx.templateRooms[String(z)];
    const dt = ctx.defaultTarget[String(z)];
    if (!tpl || !dt) continue;
    out[String(z)] = scaleFromPriors(ref.priors, z, programmeFromTemplate(tpl), dt[2], programmeMinArea(tpl, ctx.minArea));
  }
  return out;
}

/** Faktor target_DE / area_p50_CH für Typ t bei z Zimmern; null, wenn t nicht im DE-Programm ist. */
export function deFactor(scaling: ScalingResult | undefined, cell: RoomCell | undefined, t: string): number | null {
  const tgt = scaling?.rooms[t]?.targetM2;
  if (tgt === undefined || !cell || !(cell.areaM2.p50 > 0)) return null;
  return tgt / cell.areaM2.p50;
}

// --------------------------------------------------------------------------------------------- Raumflächen

export interface DistCompare {
  n: number;
  gen: Quantiles | null;
  ref: Quantiles | null;
  ks: number | null;
  w1: number | null;
  below: number | null;
  above: number | null;
  outside: number | null;
  /**
   * Nur mit Mindestfläche (DE-Flächenvergleich, Fixer-Runde 1): `ks`/`w1` gegen die an der Mindestfläche
   * abgeschnittene Referenz (stats.censorAt), `ksUncensored` gegen die rein skalierte Referenz und `ksFloor` = Masse
   * der skalierten Referenz unter der Mindestfläche – die Untergrenze, die `ksUncensored` nie unterschreiten kann.
   */
  ksUncensored?: number | null;
  ksFloor?: number | null;
}

function compare(parts: { sample: number[]; q: Quantiles; min?: number }[]): DistCompare {
  const all = parts.flatMap((p) => p.sample);
  const used = parts.filter((p) => p.sample.length > 0);
  if (!all.length || !used.length) return { n: all.length, gen: roundQ(sampleQuantiles(all)), ref: null, ks: null, w1: null, below: null, above: null, outside: null };
  const mix: MixtureCdf = mixture(used.map((p) => ({ cdf: cdfFromQuantiles(p.q), w: p.sample.length })));
  const censored = used.some((p) => p.min !== undefined);
  const cmix: MixtureCdf = censored
    ? mixture(used.map((p) => ({ cdf: p.min !== undefined ? censorAt(cdfFromQuantiles(p.q), p.min) : cdfFromQuantiles(p.q), w: p.sample.length })))
    : mix;
  const out = outsideP10P90(used);
  const res: DistCompare = {
    n: all.length,
    gen: roundQ(sampleQuantiles(all)),
    ref: used.length === 1 ? roundQ(used[0]!.q) : null,
    ks: r4(ksDistance(all, cmix)),
    w1: r4(wasserstein1(all, cmix)),
    below: r4(out?.below),
    above: r4(out?.above),
    outside: r4(out?.outside),
  };
  if (censored) {
    const wSum = used.reduce((a, p) => a + p.sample.length, 0);
    res.ksUncensored = r4(ksDistance(all, mix));
    res.ksFloor = r4(used.reduce((a, p) => a + (p.min !== undefined ? cdfLeft(cdfFromQuantiles(p.q), p.min) : 0) * p.sample.length, 0) / wSum);
  }
  return res;
}

export interface RoomCellResult {
  zi: number;
  /** Zahl der generierten Räume (Küchen: nur geschlossene) */
  n: number;
  /** offene Küchen, die beim Flächenvergleich ausgelassen wurden */
  openKitchensExcluded: number;
  refN: number | null;
  refSites: number | null;
  areaCH: DistCompare | null;
  areaDE: (DistCompare & { factor: number; targetM2: number }) | null;
  aspect: DistCompare | null;
  /** Anteil über maxAspect des Profils (generiert) */
  aspectOverMax: number | null;
  /** Anteil der Breiten unter widthM.p10 der Referenz */
  widthBelowRefP10: number | null;
  genAreaOnly: Quantiles | null;
  /**
   * Nur WOHNKUECHE (kein Prior: SD v3 zeichnet offene Küchen getrennt): Vergleich mit der Summe der Ziele von WOHNEN
   * und KUECHE (DE zweistufig bzw. CH-Mediane, KUECHE geschlossen) – grober Plausibilitätswert, ANNAHME.
   */
  sumWohnenKueche?: { deTargetM2: number | null; chP50M2: number | null; genP50OverDe: number | null };
  note_de?: string;
}

export interface RoomTypeResult {
  type: string;
  n: number;
  byZi: RoomCellResult[];
  pooled: { areaCH: DistCompare | null; areaDE: DistCompare | null; aspect: DistCompare | null; aspectOverMax: number | null; ksTargetMet: boolean | null };
}

function roomResults(samples: readonly UnitSample[], ref: ReferenceSet, ctx: StateContext, scal: Record<string, ScalingResult>): RoomTypeResult[] {
  const out: RoomTypeResult[] = [];
  for (const t of ROOM_TYPES) {
    const byZi: RoomCellResult[] = [];
    const poolCH: { sample: number[]; q: Quantiles }[] = [];
    const poolDE: { sample: number[]; q: Quantiles; min?: number }[] = [];
    const poolAsp: { sample: number[]; q: Quantiles }[] = [];
    const overMax: boolean[] = [];
    let nType = 0;
    for (let z = 1; z <= 5; z++) {
      const rooms = samples.filter((u) => u.zi === z).flatMap((u) => u.rooms.filter((r) => r.type === t));
      if (!rooms.length) continue;
      const used = CLOSED_KITCHEN.has(t) ? rooms.filter((r) => r.kitchenOpen === false) : rooms;
      const openEx = rooms.length - used.length;
      nType += used.length;
      const cell = t === 'SCHLAFEN' ? (ref.priors.nightRooms?.[ziKey(z)]?.main ?? ref.priors.rooms[t]?.[ziKey(z)]) : ref.priors.rooms[t]?.[ziKey(z)];
      const maxA = ctx.maxAspect[t] ?? null;
      const over = maxA === null ? [] : used.map((r) => r.aspect > maxA + 1e-9);
      overMax.push(...over);
      const areas = used.map((r) => r.areaM2);
      if (!cell) {
        const gq = roundQ(sampleQuantiles(areas));
        let sum: RoomCellResult['sumWohnenKueche'];
        if (t === 'WOHNKUECHE') {
          const sc = scal[String(z)]?.rooms;
          const de = sc?.WOHNEN && sc.KUECHE ? sc.WOHNEN.targetM2 + sc.KUECHE.targetM2 : null;
          const w = ref.priors.rooms.WOHNEN?.[ziKey(z)]?.areaM2.p50;
          const k = ref.priors.rooms.KUECHE?.[ziKey(z)]?.areaM2.p50;
          sum = { deTargetM2: r4(de), chP50M2: r4(w !== undefined && k !== undefined ? w + k : null), genP50OverDe: r4(de && gq ? gq.p50 / de : null) };
        }
        byZi.push({
          zi: z, n: used.length, openKitchensExcluded: openEx, refN: null, refSites: null, areaCH: null, areaDE: null, aspect: null,
          aspectOverMax: r4(share(over)), widthBelowRefP10: null, genAreaOnly: gq, ...(sum ? { sumWohnenKueche: sum } : {}),
          note_de: t === 'WOHNKUECHE'
            ? 'kein Prior: SD v3 zeichnet offene Küchen als eigene Fläche; Vergleich nur mit Σ Ziel WOHNEN + KUECHE'
            : 'kein Prior (Typ nicht in den Priors oder Zelle nach P1 unterdrückt)',
        });
        continue;
      }
      const f = deFactor(scal[String(z)], cell, t);
      const ch = compare([{ sample: areas, q: cell.areaM2 }]);
      const asp = compare([{ sample: used.map((r) => r.aspect), q: cell.aspect }]);
      let de: RoomCellResult['areaDE'] = null;
      if (f !== null && areas.length) {
        const qDe = scaleQuantiles(cell.areaM2, f);
        // Fixer round 1: the DE reference is cut off at the DE minimum area (generated rooms never go below it)
        const minA = ctx.minArea[t];
        const cut = minA !== undefined && minA > 0 ? { min: minA } : {};
        de = { ...compare([{ sample: areas, q: qDe, ...cut }]), ref: roundQ(qDe), factor: r4(f) as number, targetM2: r4(cell.areaM2.p50 * f) as number };
        poolDE.push({ sample: areas, q: qDe, ...cut });
      }
      if (areas.length) {
        poolCH.push({ sample: areas, q: cell.areaM2 });
        poolAsp.push({ sample: used.map((r) => r.aspect), q: cell.aspect });
      }
      byZi.push({
        zi: z, n: used.length, openKitchensExcluded: openEx, refN: cell.n, refSites: cell.sites,
        areaCH: areas.length ? ch : null, areaDE: de, aspect: areas.length ? asp : null, aspectOverMax: r4(share(over)),
        widthBelowRefP10: r4(share(used.map((r) => r.widthM < cell.widthM.p10))), genAreaOnly: null,
      });
    }
    if (!byZi.length) continue;
    const pDE = poolDE.length ? compare(poolDE) : null;
    const pCH = poolCH.length ? compare(poolCH) : null;
    const isTarget = (KS_TARGET_TYPES as readonly string[]).includes(t);
    const ksRef = pDE ?? pCH;
    out.push({
      type: t,
      n: nType,
      byZi,
      pooled: {
        areaCH: pCH,
        areaDE: pDE,
        aspect: poolAsp.length ? compare(poolAsp) : null,
        aspectOverMax: r4(share(overMax)),
        ksTargetMet: isTarget && ksRef?.ks !== null && ksRef?.ks !== undefined ? ksRef.ks <= TARGETS.ksMax : null,
      },
    });
  }
  return out;
}

// --------------------------------------------------------------------------------------------- Wohnungsebene

export interface UnitZiResult {
  zi: number;
  n: number;
  circShare: DistCompare & { appCircRatioMedian: number | null };
  netM2: DistCompare & { netDeM2: number | null };
  /** ref: Anteile der Priors; null = Kategorie nach P1 unterdrückt (in „andere“) */
  kitchenLiving: { n: number; gen: Record<'open' | 'door' | 'none', number | null>; ref: Record<'open' | 'door' | 'none', number | null> };
  /** Vergleichsform: zusammengelegte Wohnküche zählt als 'open' (ANNAHME) */
  kitchenLivingNorm: { n: number; gen: Record<'open' | 'door' | 'none', number | null> };
}

function refShares(c: { shares: Partial<Record<string, number>> } | null): Record<'open' | 'door' | 'none', number | null> {
  return { open: c?.shares.open ?? null, door: c?.shares.door ?? null, none: c?.shares.none ?? null };
}

function unitResults(samples: readonly UnitSample[], ref: ReferenceSet, scal: Record<string, ScalingResult>) {
  const byZi: UnitZiResult[] = [];
  const poolCirc: { sample: number[]; q: Quantiles }[] = [];
  for (let z = 1; z <= 5; z++) {
    const us = samples.filter((u) => u.zi === z);
    if (!us.length) continue;
    const cell = ref.priors.units[ziKey(z)];
    const circ = us.map((u) => u.circShare);
    poolCirc.push({ sample: circ, q: cell.circShare });
    const kl = us.map((u) => u.kitchenLiving).filter((x): x is 'open' | 'door' | 'none' => x !== null);
    const kn = us.map((u) => u.kitchenLivingNorm).filter((x): x is 'open' | 'door' | 'none' => x !== null);
    const dist = (xs: readonly string[]) => ({ open: r4(share(xs.map((k) => k === 'open'))), door: r4(share(xs.map((k) => k === 'door'))), none: r4(share(xs.map((k) => k === 'none'))) });
    const appMed = sampleQuantiles(us.map((u) => u.appCircRatio))?.p50 ?? null;
    byZi.push({
      zi: z,
      n: us.length,
      circShare: { ...compare([{ sample: circ, q: cell.circShare }]), appCircRatioMedian: r4(appMed) },
      netM2: { ...compare([{ sample: us.map((u) => u.netM2), q: cell.netM2 }]), netDeM2: r4(scal[String(z)]?.netDeM2) },
      kitchenLiving: { n: kl.length, gen: dist(kl), ref: refShares(cell.kitchenLiving) },
      kitchenLivingNorm: { n: kn.length, gen: dist(kn) },
    });
  }
  const pooled = poolCirc.length ? compare(poolCirc) : null;
  const med = pooled?.gen?.p50 ?? null;
  const p90 = pooled?.gen?.p90 ?? null;
  return {
    byZi,
    circPooled: pooled,
    circTargetMet: med === null || p90 === null ? null : med >= TARGETS.circMedian[0] && med <= TARGETS.circMedian[1] && p90 <= TARGETS.circP90Max,
  };
}

// --------------------------------------------------------------------------------------------- Nassräume

/**
 * Schachtnähe mit gleichem Nenner wie die Priors (Kritik AP-2, Befund 1): `…Share` über alle Räume des Typs
 * (Raum ohne Schacht ≥ Mindestgröße im Geschoss = nicht am Schacht), `…GivenShaft` nur Räume auf Geschossen mit
 * passendem Schacht. Der Generator plant Schächte immer mit; das Ziel wird deshalb am bedingten Wert gemessen.
 */
export interface WetResult {
  key: 'BAD' | 'WC' | 'KUECHE';
  types: string[];
  /** alle Räume des Typs */
  n: number;
  /** davon mit Schacht ≥ Mindestgröße im Geschoss */
  nGivenShaft: number;
  genAtShaftShare: number | null;
  genAtShaftShareGivenShaft: number | null;
  refAtShaftShareRoomPolygon: number;
  refAtShaftShareRoomPolygonGivenShaft: number;
  refAtShaftShareSanitary: number;
  refAtShaftShareSanitaryGivenShaft: number;
  distM: DistCompare;
}

function wetResults(samples: readonly UnitSample[], ref: ReferenceSet) {
  const rooms = samples.flatMap((u) => u.rooms);
  const thr = ref.priors.wet.BAD.atShaftThresholdM;
  const wet: WetResult[] = (['BAD', 'WC', 'KUECHE'] as const).map((k) => {
    const cell = ref.priors.wet[k];
    const all = rooms.filter((r) => cell.types.includes(r.type));
    const ds = all.filter((r) => r.shaftDistM !== null).map((r) => r.shaftDistM as number);
    return {
      key: k,
      types: [...cell.types],
      n: all.length,
      nGivenShaft: ds.length,
      genAtShaftShare: r4(share(all.map((r) => r.shaftDistM !== null && r.shaftDistM <= thr + 1e-9))),
      genAtShaftShareGivenShaft: r4(share(ds.map((d) => d <= thr + 1e-9))),
      refAtShaftShareRoomPolygon: cell.roomPolygon.atShaftShare,
      refAtShaftShareRoomPolygonGivenShaft: cell.roomPolygon.atShaftShareGivenShaft,
      refAtShaftShareSanitary: cell.atShaftShare,
      refAtShaftShareSanitaryGivenShaft: cell.atShaftShareGivenShaft,
      distM: compare([{ sample: ds, q: cell.roomPolygon.distM }]),
    };
  });
  const baseAll = rooms.filter((r) => BASE_RATE_TYPES.has(r.type));
  const base = baseAll.filter((r) => r.shaftDistM !== null).map((r) => (r.shaftDistM as number) <= thr + 1e-9);
  const app = samples.map((u) => u.appShaftDistBadM).filter((x): x is number => x !== null);
  const bad = wet[0]!;
  return {
    thresholdM: thr,
    shaftMinAreaM2: ref.priors.wet.BAD.shaftMinAreaM2,
    wet,
    baseRate: {
      types: [...BASE_RATE_TYPES].sort(),
      n: baseAll.length,
      nGivenShaft: base.length,
      gen: r4(share(baseAll.map((r) => r.shaftDistM !== null && r.shaftDistM <= thr + 1e-9))),
      genGivenShaft: r4(share(base)),
      ref: ref.priors.wet.BAD.baseRateShare,
      refGivenShaft: ref.priors.wet.BAD.baseRateShareGivenShaft,
    },
    appC_H8Bad: { n: app.length, atShaftShare: r4(share(app.map((d) => d <= thr + 1e-9))), distM: roundQ(sampleQuantiles(app)) },
    /** Ziel am bedingten Wert (Geschosse mit Schacht ≥ Mindestgröße), vgl. Referenz atShaftShareGivenShaft */
    bathTargetMet: bad.genAtShaftShareGivenShaft === null ? null : bad.genAtShaftShareGivenShaft >= TARGETS.bathAtShaftMin,
    /** D5: Grundrate am bedingten Wert (Geschosse mit Schacht), wie das Bad */
    baseTargetMet: base.length ? (share(base) as number) <= TARGETS.baseRateMax : null,
  };
}

// --------------------------------------------------------------------------------------------- Zugangsgraphen

const typedOf = (g: CanonicalGraph): TypedGraph => ({ nodes: g.nodes.map((n) => ({ id: n.id, type: n.type })), edges: g.edges.map((e) => ({ a: e.a, b: e.b, kind: e.kind })) });

export interface NearestInfo {
  similarity: number;
  ged: number;
  exact: boolean;
  wlHash: string;
  share: number;
}

/** Welche Form des generierten Graphen verglichen wird: wie erzeugt oder Vergleichsform (offene Küche geteilt). */
export type GraphForm = 'raw' | 'norm';

const graphOf = (u: UnitSample, f: GraphForm) => (f === 'raw' ? { g: u.graph, h: u.wlHash } : { g: u.graphNorm, h: u.wlHashNorm });

/** GED zum nächsten häufigen Referenzmuster gleicher Zi (Memo je Zi und WL-Hash). */
export function makeNearest(ref: ReferenceSet): (zi: number, wlHash: string, g: TypedGraph) => NearestInfo | null {
  const refs: Partial<Record<ZiKey, { g: TypedGraph; wlHash: string; share: number }[]>> = {};
  for (const z of Object.keys(ref.access.patterns) as ZiKey[]) {
    refs[z] = ref.access.patterns[z].map((p) => ({ g: typedOf(p.canonical), wlHash: p.wlHash, share: p.share }));
  }
  const memo = new Map<string, NearestInfo | null>();
  return (zi, wlHash, g) => {
    const key = `${zi}|${wlHash}`;
    if (memo.has(key)) return memo.get(key) ?? null;
    const list = refs[ziKey(zi)] ?? [];
    const res = nearestByGed(g, list.map((x) => x.g));
    const info = res ? { similarity: res.similarity, ged: res.ged, exact: res.exact, wlHash: list[res.index]!.wlHash, share: list[res.index]!.share } : null;
    memo.set(key, info);
    return info;
  };
}

export interface GraphZiResult {
  zi: number;
  n: number;
  distinctHashes: number;
  refPatterns: number;
  /** WL-Hash unter den Top-50 (nach Anteil) der Referenz gleicher Zi */
  coverageTop50: number | null;
  /** WL-Hash unter allen P1-Mustern der Referenz */
  coverageAll: number | null;
  /** Anteil realer SD-v3-Wohnungen in P1-Mustern (Vergleich) */
  refInPatternsShare: number;
  gedSimilarity: Quantiles | null;
  gedMedian: number | null;
  gedSimilarityAtLeast08: number | null;
  allExact: boolean;
  nearestTop: { wlHash: string; count: number; refShare: number }[];
}

export type Nearest = ReturnType<typeof makeNearest>;

function graphResults(samples: readonly UnitSample[], ref: ReferenceSet, nearest: Nearest, form: GraphForm) {
  const byZi: GraphZiResult[] = [];
  const allSims: number[] = [];
  const cov50: boolean[] = [];
  const covAll: boolean[] = [];
  for (let z = 1; z <= 5; z++) {
    const us = samples.filter((u) => u.zi === z);
    if (!us.length) continue;
    const pats = [...(ref.access.patterns[ziKey(z)] ?? [])].sort((a, b) => b.share - a.share || (a.wlHash < b.wlHash ? -1 : 1));
    const top = new Set(pats.slice(0, TARGETS.topPatterns).map((p) => p.wlHash));
    const any = new Set(pats.map((p) => p.wlHash));
    const gs = us.map((u) => graphOf(u, form));
    const near = gs.map((x) => nearest(z, x.h, x.g)).filter((x): x is NearestInfo => x !== null);
    const sims = near.map((x) => x.similarity);
    allSims.push(...sims);
    const c50 = gs.map((x) => top.has(x.h));
    const cAll = gs.map((x) => any.has(x.h));
    cov50.push(...c50);
    covAll.push(...cAll);
    const nt = countBy(near.map((x) => x.wlHash));
    const shareOf = new Map(pats.map((p) => [p.wlHash, p.share]));
    byZi.push({
      zi: z,
      n: us.length,
      distinctHashes: new Set(gs.map((x) => x.h)).size,
      refPatterns: pats.length,
      coverageTop50: r4(share(c50)),
      coverageAll: r4(share(cAll)),
      refInPatternsShare: ref.access.coverage[ziKey(z)]?.inPatternsShare ?? 0,
      gedSimilarity: roundQ(sampleQuantiles(sims)),
      gedMedian: r4(sampleQuantiles(near.map((x) => x.ged))?.p50),
      gedSimilarityAtLeast08: r4(share(sims.map((s) => s >= 0.8 - 1e-9))),
      allExact: near.every((x) => x.exact),
      nearestTop: Object.entries(nt)
        .map(([wlHash, count]) => ({ wlHash, count, refShare: shareOf.get(wlHash) ?? 0 }))
        .sort((a, b) => b.count - a.count || (a.wlHash < b.wlHash ? -1 : 1))
        .slice(0, 3),
    });
  }
  const q = roundQ(sampleQuantiles(allSims));
  return {
    form,
    byZi,
    pooled: { n: allSims.length, gedSimilarity: q, coverageTop50: r4(share(cov50)), coverageAll: r4(share(covAll)) },
    gedTargetMet: q === null ? null : q.p50 >= TARGETS.gedSimilarityMedianMin,
  };
}

// --------------------------------------------------------------------------------------------- Gesamt

/** D1: Abstellbilanz der Stichprobe (nur Wohnungen mit Bilanz, d. h. Option an). */
export function storageResults(samples: readonly UnitSample[]) {
  const b = samples.map((u) => u.storage).filter((x): x is NonNullable<UnitSample['storage']> => x !== null);
  const q = (xs: number[]) => {
    const v = [...xs].sort((x, y) => x - y);
    return v.length ? { p10: r4(v[Math.floor(0.1 * (v.length - 1))] as number), p50: r4(v[Math.floor(0.5 * (v.length - 1))] as number), p90: r4(v[Math.floor(0.9 * (v.length - 1))] as number) } : null;
  };
  const sh = (f: (x: (typeof b)[number]) => boolean) => (b.length ? r4(b.filter(f).length / b.length) : null);
  return {
    n: b.length,
    countedM2: q(b.map((x) => x.countedM2)),
    targetM2: b.length ? r4(Math.max(...b.map((x) => x.targetM2))) : null,
    meetsWarnShare: sh((x) => x.countedM2 + 1e-9 >= TARGETS.storageWarnShare * x.targetM2),
    meetsTargetShare: sh((x) => x.countedM2 + 1e-9 >= x.targetM2),
    separateRoomShare: sh((x) => x.roomM2 + x.hwrM2 > 0),
    hwrShare: sh((x) => x.hwrM2 > 0),
    nicheShare: sh((x) => x.nicheM2 > 0),
  };
}

export function stateBaseline(samples: readonly UnitSample[], cases: readonly CaseRun[], ref: ReferenceSet, ctx: StateContext, nearest: Nearest) {
  const scal = deScalings(ref, ctx);
  const fbAll = cases.reduce((a, c) => a + c.fallbackUnitsAll, 0);
  const nAll = cases.reduce((a, c) => a + c.unitsAll, 0);
  const fbTop = cases.reduce((a, c) => a + c.fallbackUnitsTop, 0);
  const nTop = cases.reduce((a, c) => a + c.unitsTop, 0);
  const ch3 = samples.map((u) => !u.ch3Ok);
  return {
    state: ctx.state,
    units: samples.length,
    uniqueUnits: new Set(samples.map((u) => `${u.caseId}|${u.derivationId}`)).size,
    unitTypes: countBy(samples.map((u) => u.unitType)),
    deScaling: Object.fromEntries(Object.entries(scal).map(([z, s]) => [z, {
      zi: s.zi, netDeM2: r4(s.netDeM2), remainderM2: r4(s.remainderM2), overshootM2: r4(s.overshootM2),
      targets: Object.fromEntries(Object.entries(s.rooms).map(([k, v]) => [k, r4(v.targetM2)])),
      minBinding: Object.values(s.rooms).filter((v) => v.minBinding).map((v) => v.key).sort(),
    }])),
    fallback: {
      shareAllSelected: r4(nAll ? fbAll / nAll : 0),
      shareTop3: r4(nTop ? fbTop / nTop : 0),
      targetMax: TARGETS.fallbackMax,
      targetMet: nAll ? fbAll / nAll <= TARGETS.fallbackMax : null,
      synthesizersTop3: countBy(samples.map((u) => u.synthesizer)),
    },
    ch3: { violationShare: r4(share(ch3)), targetMet: share(ch3) === null ? null : (share(ch3) as number) <= TARGETS.ch3ViolationMax },
    /** D3: größtes WC (Netto) der Stichprobe gegen die harte Höchstfläche; ohne WC nicht geprüft (null, Fixer-Runde 2) */
    wc: (() => {
      const a = samples.flatMap((u) => u.rooms.filter((r) => r.type === 'WC').map((r) => r.areaM2));
      return { n: a.length, maxM2: a.length ? r4(Math.max(...a)) : null, targetMet: a.length ? a.every((x) => x <= TARGETS.wcMaxM2 + 1e-9) : null };
    })(),
    /** D1 (RFC 011 §6 AP-10): Abstellbilanz je Wohnung (gezählt gegen das Projektziel), Fixer-Runde 2 */
    storage: storageResults(samples),
    rooms: roomResults(samples, ref, ctx, scal),
    unit: unitResults(samples, ref, scal),
    wet: wetResults(samples, ref),
    /** Vergleichsform (offene Küche als eigener Knoten) – Hauptwert */
    graphs: graphResults(samples, ref, nearest, 'norm'),
    /** Graphen wie erzeugt (WOHNKUECHE als ein Knoten) */
    graphsRaw: graphResults(samples, ref, nearest, 'raw'),
  };
}

export type StateBaseline = ReturnType<typeof stateBaseline>;

/** Schlüssel sortiert, Zahlen auf 4 Nachkommastellen (für byte-gleiche Dateien). */
export function canonicalJson(v: unknown): string {
  const norm = (x: unknown): unknown => {
    if (Array.isArray(x)) return x.map(norm);
    if (x && typeof x === 'object') {
      const o = x as Record<string, unknown>;
      return Object.fromEntries(Object.keys(o).sort().filter((k) => o[k] !== undefined).map((k) => [k, norm(o[k])]));
    }
    if (typeof x === 'number') return r4(x);
    return x;
  };
  return `${JSON.stringify(norm(v), null, 1)}\n`;
}
