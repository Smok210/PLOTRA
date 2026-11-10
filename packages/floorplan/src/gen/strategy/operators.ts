/**
 * Operatoren der Strategie-Engine (design/strategie-engine.md §6, Anhang B). Operatoren sind Code, keine Daten (§10):
 * der Katalog nennt sie nur (`operator.ops`); ein unbekannter Name lehnt den Katalogeintrag ab.
 *
 * Umgesetzt (Phase E, RFC 015) – Topologie über die Zonen-Suche (Instanzwahl + Realisierungsprüfung als Zonen-Hinweis):
 *   ES-TD01 Dreizonen-Querschichtung · ES-TD02 Durchwohnen · ES-TD05 Zentraldiele · ES-TD11 Querriegel (Wohnflur) ·
 *   ES-EK01 Wohnecke · ES-EK03 Kopf-Wohnraum · ES-EK04 Fensterbad an der Nebenfassade · ES-FW01 Nachtschleuse (kurzer
 *   Stichflur) · ES-TB05 Essdiele/Wohnflur · ES-ZG01 Servicezone zur Galerie.
 * Geometrie (Polygon-Slot, §6.3; wirkt, sobald gen/floor Polygon-Slots liefert – M-D1):
 *   ES-GE05 acuteStaging · ES-GE01 absorbSkew (Restzuordnung) · ES-GE06 residualToOutdoor.
 */
import type { BoxSide, CertifiedInstance, GraphInstance, OrganisationClass, Rect, RoomRect, RoomType, SlotContext, UnitDerivation } from '@/model';
import { exposedIntervals, type ResidualZone, type SlotSituation } from './situation';

/** 'anchor(ENTRY)' → 'anchor', 'segmentDP.bandwiseParty' bleibt. */
export function opBase(op: string): string {
  return op.replace(/\(.*$/, '').trim();
}

/** Operator-Vokabular (Anhang B + Katalog v2). `true` = in dieser Phase umgesetzt. */
const VOCAB: Readonly<Record<string, boolean>> = {
  bandSplit: true, anchor: true, wrapLiving: true, stripSplit: true, insertCorridor: true, placeHub: true, ringSplit: true,
  rankCorners: true, splitParallelToGable: true, facadeBudget: true, placeWetOnSecondaryFacade: true, splitCircNight: true,
  wrapAround: true, hubZone: true, privacyRank: true, wingAssign: true, acuteStaging: true, absorbSkew: true, residualToOutdoor: true,
  // Vokabular, noch nicht umgesetzt (Strategien mit nur diesen Operatoren bleiben „geprüft, nicht anwendbar“)
  addSwitchDoor: false, arcBonus: false, balconyBand: false, bands3: false, bay: false, bufferBox: false, chain: false,
  chamferCornerKitchen: false, contractRing: false, coreGapFill: false, cornerRooms: false, corridorDaylight: false,
  corridorSplit: false, coupledHinge: false, cutCourt: false, detectGrids: false, ensuiteParent: false, familyKitchen: false,
  fanCorridor: false, fillResidual: false, headSplit: false, hingeSplit: false, innerCornerFill: false, insertVestibule: false,
  jointCore: false, kitchenZone: false, livingSpine: false, loggiaInset: false, obliqueGrid: false, pinwheelSplit: false,
  placeBlock: false, radialSplit: false, reflexCorners: false, roomRow: false, secondOutdoor: false, secondWetCore: false,
  'segmentDP.bandwiseParty': false, serviceBandOnOblique: false, sizingMode: false, splitAlong: false, staggerUnits: false,
  switchRoom: false, templateVariant: false, threeBand: false, wetBlock: false, wetRow: false, wrap: false, zonesSplit: false,
};
export const OPERATOR_VOCAB: ReadonlySet<string> = new Set(Object.keys(VOCAB));
export function operatorImplemented(op: string): boolean {
  return VOCAB[opBase(op)] === true;
}

// ------------------------------------------------------------------------------------------------ Hilfen Geometrie

const DAY: ReadonlySet<RoomType> = new Set(['WOHNEN', 'WOHNKUECHE', 'ESSEN']);
const LIVING: ReadonlySet<RoomType> = new Set(['WOHNEN', 'WOHNKUECHE']);
const NIGHT: ReadonlySet<RoomType> = new Set(['SCHLAFEN', 'ZIMMER', 'SCHALTZIMMER']);
const WET: ReadonlySet<RoomType> = new Set(['BAD', 'WC']);
const SERVICE_GALLERY: ReadonlySet<RoomType> = new Set(['DIELE', 'FLUR', 'KUECHE', 'KOCHNISCHE', 'BAD', 'WC', 'ABSTELL']);
const OPP: Record<BoxSide, BoxSide> = { S: 'N', N: 'S', W: 'E', E: 'W' };

/** facade contact of a room per box side (mm): room edges on the box boundary ∩ exposed intervals (union of labels) */
export function facadeContact(room: RoomRect, ctx: Pick<SlotContext, 'box' | 'labels' | 'galleryFacadeSide'>, galleryOnly = false): Record<BoxSide, number> {
  const out: Record<BoxSide, number> = { S: 0, N: 0, W: 0, E: 0 };
  const b = ctx.box;
  const ivs = exposedIntervals(ctx, galleryOnly);
  for (const r of room.rects) {
    const edges: [BoxSide, boolean, number, number][] = [
      ['S', r.y0 <= b.y0, r.x0, r.x1], ['N', r.y1 >= b.y1, r.x0, r.x1], ['W', r.x0 <= b.x0, r.y0, r.y1], ['E', r.x1 >= b.x1, r.y0, r.y1],
    ];
    for (const [side, on, lo, hi] of edges) {
      if (!on) continue;
      for (const [a, z] of ivs[side]) out[side] += Math.max(0, Math.min(hi, z) - Math.max(lo, a));
    }
  }
  return out;
}
const total = (c: Record<BoxSide, number>) => c.S + c.N + c.W + c.E;
const areaM2 = (r: RoomRect) => r.rects.reduce((a, q) => a + (q.x1 - q.x0) * (q.y1 - q.y0), 0) / 1e6;
const centroid = (r: RoomRect): { x: number; y: number } => {
  let a = 0;
  let x = 0;
  let y = 0;
  for (const q of r.rects) {
    const w = (q.x1 - q.x0) * (q.y1 - q.y0);
    a += w;
    x += w * (q.x0 + q.x1) / 2;
    y += w * (q.y0 + q.y1) / 2;
  }
  return a > 0 ? { x: x / a, y: y / a } : { x: 0, y: 0 };
};
function bboxOf(rs: readonly Rect[]): Rect {
  return { x0: Math.min(...rs.map((r) => r.x0)), y0: Math.min(...rs.map((r) => r.y0)), x1: Math.max(...rs.map((r) => r.x1)), y1: Math.max(...rs.map((r) => r.y1)) };
}
function isLiving(r: RoomRect): boolean {
  return LIVING.has(r.type) || (r.mergedTags ?? []).includes('w');
}

// ------------------------------------------------------------------------------------------------ Organisation

/**
 * Organisationsklasse einer Zugangstopologie (rules.json organisation, RFC 014 §5.3): wohnflur > zentral > linear >
 * dezentral. Lokale Fassung für die Instanzwahl der Strategien (WP-E6 berechnet Unit.organisationClass im Graphen).
 */
export function organisationOf(inst: Pick<GraphInstance, 'nodes' | 'accessEdges'>): OrganisationClass {
  const type = new Map(inst.nodes.map((n) => [n.id, n.type] as const));
  const circ = inst.nodes.filter((n) => n.type === 'DIELE' || n.type === 'FLUR').map((n) => n.id);
  const roomIds = inst.nodes.filter((n) => n.type !== 'EXT' && n.type !== 'DIELE' && n.type !== 'FLUR' && n.type !== 'FREISITZ' && n.type !== 'SCHACHT').map((n) => n.id);
  const adj = new Map<string, string[]>();
  for (const e of inst.accessEdges) {
    adj.set(e.a, [...(adj.get(e.a) ?? []), e.b]);
    adj.set(e.b, [...(adj.get(e.b) ?? []), e.a]);
  }
  // wohnflur: a FLUR or bedroom is reachable from the entrance only through a day room
  const start = inst.nodes.find((n) => n.type === 'EXT')?.id;
  if (start) {
    const seen = new Set([start]);
    const q = [start];
    while (q.length) {
      const c = q.shift() as string;
      for (const n of adj.get(c) ?? []) {
        if (seen.has(n) || DAY.has(type.get(n) as RoomType)) continue;
        seen.add(n);
        q.push(n);
      }
    }
    if (inst.nodes.some((n) => (n.type === 'FLUR' || NIGHT.has(n.type as RoomType)) && !seen.has(n.id))) return 'wohnflur';
  }
  const doors = (c: string) => (adj.get(c) ?? []).filter((n) => roomIds.includes(n)).length;
  const nRooms = Math.max(1, roomIds.length);
  // zentral: one Diele/Halle (not a Flur) carries ≥ 75 % of the room doors
  if (circ.some((c) => type.get(c) === 'DIELE' && doors(c) >= 0.75 * nRooms)) return 'zentral';
  const fl = circ.filter((c) => type.get(c) === 'FLUR');
  const di = circ.filter((c) => type.get(c) === 'DIELE');
  if (fl.length && di.some((d) => fl.some((f) => (adj.get(d) ?? []).includes(f))) && fl.reduce((a, f) => a + doors(f), 0) >= 0.5 * nRooms) return 'linear';
  if (circ.filter((c) => doors(c) >= 2).length >= 2) return 'dezentral';
  return 'linear';
}

// ------------------------------------------------------------------------------------------------ Topologie

export interface Realisation { ok: boolean; why_de: string }
/** Zonen-Hinweis einer Topologie-Strategie (§6.2): Instanzwahl, optional Tagseite, Realisierungsprüfung. */
export interface TopologyHint {
  strategyId: string;
  /** certified instances the zone search may use (base instances; variant instances only with `variants`) */
  instances: (inst: CertifiedInstance) => boolean;
  /** template-variant instances (RFC 013, e.g. Wohnflur) are allowed */
  variants: boolean;
  /** day side for the search (corner: the second facade), null = context as is */
  daySide: BoxSide | null;
  /** realisation check on a derivation in the canonical frame of the context */
  accept: (d: UnitDerivation, inst: CertifiedInstance | undefined) => Realisation;
  /** operators of the catalogue entry realised by this hint (trace) */
  ops: string[];
}

const ok = (why_de: string): Realisation => ({ ok: true, why_de });
const no = (why_de: string): Realisation => ({ ok: false, why_de });
const hasType = (inst: GraphInstance, t: RoomType) => inst.nodes.some((n) => n.type === t);

/** a Diele may touch the facade with at most this much (entrance alcove, one door width; mm) */
const FLUR_FACADE_MAX = 1200;
/** short Stichflur of a Nachtschleuse (ES-FW01: 3–6 m², U3b) */
const SCHLEUSE_MAX_M2 = 6.5;

type HintFactory = (sit: SlotSituation, ctx: SlotContext) => TopologyHint | null;

function flurOk(d: UnitDerivation, ctx: SlotContext, maxM2: number): Realisation | null {
  const fl = d.rooms.filter((r) => r.type === 'FLUR');
  for (const f of fl) {
    // U3b: a Flur pulled to the facade is circulation without purpose – the strategies want it to end at the last door
    if (total(facadeContact(f, ctx)) > 0) return no('Flur bis an die Fassade gezogen');
    if (areaM2(f) > maxM2) return no(`Flur ${areaM2(f).toFixed(1).replace('.', ',')} m² > ${String(maxM2).replace('.', ',')} m²`);
  }
  return null;
}

const HINTS: Readonly<Record<string, HintFactory>> = {
  /** Tag | Service | Nacht quer zur Tiefe: Bad/WC und Diele ohne Fassade, Wohnen an der Tagseite, Schlafräume gegenüber */
  'ES-TD01': (sit, ctx) => {
    const day = ctx.daySide;
    if (!sit.sides.some((s) => s.side === OPP[day])) return null;
    return {
      strategyId: 'ES-TD01', instances: () => true, variants: false, daySide: null, ops: ['bandSplit', 'anchor', 'wrapLiving'],
      accept: (d) => {
        const wet = d.rooms.filter((r) => WET.has(r.type));
        if (wet.some((r) => total(facadeContact(r, ctx)) > 0)) return no('Nassraum an der Fassade');
        if (d.rooms.some((r) => r.type === 'DIELE' && total(facadeContact(r, ctx)) > FLUR_FACADE_MAX)) return no('Diele an der Fassade');
        const liv = d.rooms.filter(isLiving);
        if (!liv.length || !liv.some((r) => facadeContact(r, ctx)[day] > 0)) return no('Wohnen nicht an der Tagseite');
        const night = d.rooms.filter((r) => NIGHT.has(r.type));
        if (night.some((r) => facadeContact(r, ctx)[OPP[day]] <= 0)) return no('Schlafraum nicht an der Gegenfassade');
        return ok('Bad/WC und Diele im Mittelband, Wohnen an der Tagseite, Schlafräume an der Gegenfassade');
      },
    };
  },
  /** Wohnen reicht von Fassade zu Fassade (Durchwohnen) */
  'ES-TD02': (sit, ctx) => {
    const pairs = sit.sides.filter((s) => sit.sides.some((t) => t.side === OPP[s.side]));
    if (!pairs.length) return null;
    return {
      strategyId: 'ES-TD02', instances: () => true, variants: false, daySide: null, ops: ['stripSplit'],
      accept: (d) => {
        for (const r of d.rooms.filter(isLiving)) {
          const c = facadeContact(r, ctx);
          if (pairs.some((s) => c[s.side] >= 1500 && c[OPP[s.side]] >= 1500)) return ok('Wohnen von Fassade zu Fassade (durchgesteckt)');
        }
        return no('Wohnen nicht durchgesteckt');
      },
    };
  },
  /** Zentraldiele: Diele trägt ≥ 75 % der Raumtüren, annähernd quadratisch */
  'ES-TD05': (_sit, ctx) => ({
    strategyId: 'ES-TD05', instances: (i) => organisationOf(i) === 'zentral', variants: false, daySide: null, ops: ['placeHub', 'ringSplit'],
    accept: (d) => {
      const di = d.rooms.find((r) => r.type === 'DIELE');
      if (!di) return no('keine Diele');
      const bb = bboxOf(di.rects);
      const w = bb.x1 - bb.x0;
      const h = bb.y1 - bb.y0;
      if (Math.max(w, h) / Math.max(1, Math.min(w, h)) > 2.5) return no('Diele schlauchförmig');
      if (total(facadeContact(di, ctx)) > FLUR_FACADE_MAX) return no('Diele an der Fassade');
      return ok('Zentraldiele mit Raumkranz');
    },
  }),
  /** Querriegel: Wohnband von Fassade zu Fassade trennt Küchen-/Serviceflügel und Schlafflügel */
  'ES-TD11': (sit, ctx) => {
    const pairs = sit.sides.filter((s) => sit.sides.some((t) => t.side === OPP[s.side]));
    if (!pairs.length) return null;
    return {
      strategyId: 'ES-TD11', instances: () => true, variants: true, daySide: null, ops: ['bandSplit', 'wingAssign'],
      accept: (d) => {
        const liv = d.rooms.find((r) => {
          const c = facadeContact(r, ctx);
          return isLiving(r) && pairs.some((s) => c[s.side] > 0 && c[OPP[s.side]] > 0);
        });
        if (!liv) return no('kein Wohnband von Fassade zu Fassade');
        const lb = bboxOf(liv.rects);
        const across = pairs.some((s) => s.side === 'S' || s.side === 'N'); // band spans y ⇒ wings left/right (x)
        const pos = (r: RoomRect) => (across ? centroid(r).x : centroid(r).y);
        const [lo, hi] = across ? [lb.x0, lb.x1] : [lb.y0, lb.y1];
        const night = d.rooms.filter((r) => NIGHT.has(r.type));
        const kitchen = d.rooms.filter((r) => r.type === 'KUECHE' || r.type === 'KOCHNISCHE');
        if (!night.length) return no('keine Schlafräume');
        const left = night.every((r) => pos(r) < lo);
        const right = night.every((r) => pos(r) > hi);
        if (!left && !right) return no('Schlafräume auf beiden Seiten des Wohnbands');
        if (kitchen.length && kitchen.some((r) => (left ? pos(r) < lo : pos(r) > hi))) return no('Küche im Schlafflügel');
        return ok('Wohnband trennt Service- und Schlafflügel');
      },
    };
  },
  /** Wohnecke: Wohnen in der bestorientierten Außenecke */
  'ES-EK01': (sit, ctx) => {
    const bc = sit.bestCorner;
    if (!bc) return null;
    const [a, b] = bc.sides;
    const box = ctx.box;
    const cx = a === 'W' || b === 'W' ? box.x0 : box.x1;
    const cy = a === 'S' || b === 'S' ? box.y0 : box.y1;
    return {
      strategyId: 'ES-EK01', instances: () => true, variants: false, daySide: ctx.daySide === a || ctx.daySide === b ? null : a, ops: ['rankCorners', 'anchor'],
      accept: (d) => {
        for (const r of d.rooms.filter(isLiving)) {
          if (r.rects.some((q) => (q.x0 === cx || q.x1 === cx) && (q.y0 === cy || q.y1 === cy))) {
            const c = facadeContact(r, ctx);
            if (c[a] >= 2400 && c[b] >= 2400) return ok(`Wohnen in der Ecke ${a}/${b}`);
          }
        }
        return no('Wohnen nicht in der besten Ecke');
      },
    };
  },
  /** Kopf-Wohnraum: Wohnen am Giebel mit Fenstern in ≥ 2 Richtungen */
  'ES-EK03': (sit, ctx) => {
    const sides = sit.sides.map((s) => s.side);
    const gable = sides.find((s) => sides.includes(OPP[s]) === false && sides.filter((t) => t !== s && t !== OPP[s]).length === 2);
    if (!gable) return null;
    return {
      strategyId: 'ES-EK03', instances: () => true, variants: false, daySide: null, ops: ['anchor', 'splitParallelToGable'],
      accept: (d) => {
        for (const r of d.rooms.filter(isLiving)) {
          const c = facadeContact(r, ctx);
          const n = (['S', 'N', 'W', 'E'] as BoxSide[]).filter((s) => c[s] >= 1000).length;
          if (c[gable] >= 2400 && n >= 2) return ok(`Wohnen am Giebel (${gable}) mit ${n} Fassadenrichtungen`);
        }
        return no('Wohnen nicht am Giebel');
      },
    };
  },
  /** Fensterbad: Bad an einer Nebenfassade (nicht an der Tagseite des Wohnens) */
  'ES-EK04': (sit, ctx) => ({
    strategyId: 'ES-EK04', instances: (i) => hasType(i, 'BAD'), variants: false, daySide: null, ops: ['facadeBudget', 'placeWetOnSecondaryFacade'],
    accept: (d) => {
      void sit;
      const liv = d.rooms.filter(isLiving);
      const livSides = new Set<BoxSide>();
      for (const r of liv) {
        const c = facadeContact(r, ctx);
        for (const s of ['S', 'N', 'W', 'E'] as BoxSide[]) if (c[s] > 0) livSides.add(s);
      }
      for (const r of d.rooms.filter((x) => x.type === 'BAD')) {
        const c = facadeContact(r, ctx);
        const gal = facadeContact(r, ctx, true);
        if ((['S', 'N', 'W', 'E'] as BoxSide[]).some((s) => c[s] - gal[s] >= 900 && s !== ctx.daySide && !livSides.has(s))) return ok('Bad mit Fenster an der Nebenfassade');
      }
      return no('kein Bad an einer Nebenfassade');
    },
  }),
  /** Nachtschleuse: Diele → kurzer Flur → Schlafräume und Bad; Flur endet an der letzten Tür (U3b) */
  'ES-FW01': (_sit, ctx) => ({
    strategyId: 'ES-FW01',
    instances: (i) => {
      if (!hasType(i, 'FLUR')) return false;
      const type = new Map(i.nodes.map((n) => [n.id, n.type] as const));
      const fl = i.nodes.filter((n) => n.type === 'FLUR').map((n) => n.id);
      const nightOnFl = i.nodes.filter((n) => NIGHT.has(n.type as RoomType)).filter((n) => i.accessEdges.some((e) => (e.a === n.id && fl.includes(e.b)) || (e.b === n.id && fl.includes(e.a))));
      const livingOnFl = i.accessEdges.some((e) => (fl.includes(e.a) && LIVING.has(type.get(e.b) as RoomType)) || (fl.includes(e.b) && LIVING.has(type.get(e.a) as RoomType)));
      return nightOnFl.length >= 2 && !livingOnFl && organisationOf(i) !== 'wohnflur';
    },
    variants: false, daySide: null, ops: ['splitCircNight', 'wrapAround'],
    accept: (d) => flurOk(d, ctx, SCHLEUSE_MAX_M2) ?? ok('kurzer Nachtflur hinter der Diele, Flur endet an der letzten Tür'),
  }),
  /** Essdiele / Wohnflur: der Tagraum verteilt, Schlafräume bleiben Blätter (U3b, Vorlagenvariante wohnflur) */
  'ES-TB05': (_sit, ctx) => ({
    strategyId: 'ES-TB05', instances: (i) => organisationOf(i) === 'wohnflur', variants: true, daySide: null, ops: ['hubZone'],
    accept: (d) => flurOk(d, ctx, SCHLEUSE_MAX_M2) ?? ok('Ess-/Wohnbereich als Verteiler, kurzer Schlafflur'),
  }),
  /** Servicezone zur Galerie: an der Galerie nur Diele, Küche, Bad/WC, Abstell; nie Schlafen */
  'ES-ZG01': (sit, ctx) => {
    if (!sit.sides.some((s) => s.gallery)) return null;
    return {
      strategyId: 'ES-ZG01', instances: () => true, variants: false, daySide: null, ops: ['bandSplit', 'privacyRank'],
      accept: (d) => {
        for (const r of d.rooms) {
          if (total(facadeContact(r, ctx, true)) <= 0) continue;
          if (r.type === 'SCHLAFEN') return no('Schlafen an der Galerie');
          if (!SERVICE_GALLERY.has(r.type) && !(r.type === 'ZIMMER' && d.rooms.filter((x) => x.type === 'ZIMMER').length >= 2)) return no(`${r.type} an der Galerie`);
        }
        return ok('Servicezone an der Galerie, Wohnen und Schlafen zur freien Fassade');
      },
    };
  },
};

/** Ids of the strategies with a topology hint implementation. */
export const TOPOLOGY_STRATEGIES: readonly string[] = Object.keys(HINTS).sort();

/** Zonen-Hinweis einer Topologie-Strategie für diesen Slot (null: im Slot nicht formulierbar, z. B. keine Galerie). */
export function topologyHint(strategyId: string, sit: SlotSituation, ctx: SlotContext): TopologyHint | null {
  const f = HINTS[strategyId];
  if (!f) return null;
  return f(sit, ctx);
}

/** Checks which implemented topology strategies an existing derivation (pattern, search) already realises. */
export function realisedBy(strategyIds: readonly string[], sit: SlotSituation, ctx: SlotContext, d: UnitDerivation, inst: CertifiedInstance | undefined): { strategyId: string; why_de: string }[] {
  const out: { strategyId: string; why_de: string }[] = [];
  for (const id of strategyIds) {
    const h = topologyHint(id, sit, ctx);
    if (!h || (inst && !h.instances(inst)) || (inst?.variant && !h.variants)) continue;
    const r = h.accept(d, inst);
    if (r.ok) out.push({ strategyId: id, why_de: r.why_de });
  }
  return out;
}

// ------------------------------------------------------------------------------------------------ Geometrie (§6.3)

export interface StagingStep { label: 'TIP' | 'WEDGE' | 'KERN'; fromM: number; toM: number | null; allowed: RoomType[] }

/**
 * ES-GE05 acuteStaging: Schnitte senkrecht zur Winkelhalbierenden bei d(w) = w / (2 tan(α/2)) für w = 1,5 / 3,0 m.
 * Stufe 1 (Spitze, TIP) nur FREISITZ/SCHACHT/ABSTELL, Stufe 2 (Keil, WEDGE) nur WOHNEN/ESSEN/ABSTELL (Küche an der
 * Breitseite), Rest in den Rasterkern (Zimmer). Abstände in m auf 125 mm gerundet (aufwärts).
 */
export function acuteStaging(angleDeg: number, widthsM: readonly number[] = [1.5, 2.4, 3.0]): StagingStep[] {
  if (!(angleDeg > 0 && angleDeg < 180)) return [];
  const t = Math.tan((angleDeg * Math.PI) / 360);
  const d = (w: number) => Math.ceil((w / (2 * t)) * 8 - 1e-9) / 8;
  const w1 = widthsM[0] ?? 1.5;
  const w3 = widthsM[widthsM.length - 1] ?? 3.0;
  return [
    { label: 'TIP', fromM: 0, toM: d(w1), allowed: ['FREISITZ', 'SCHACHT', 'ABSTELL'] },
    { label: 'WEDGE', fromM: d(w1), toM: d(w3), allowed: ['WOHNEN', 'ESSEN', 'WOHNKUECHE', 'KUECHE', 'ABSTELL'] },
    { label: 'KERN', fromM: d(w3), toM: null, allowed: ['WOHNEN', 'ESSEN', 'WOHNKUECHE', 'KUECHE', 'SCHLAFEN', 'ZIMMER', 'SCHALTZIMMER', 'DIELE', 'FLUR', 'BAD', 'WC', 'ABSTELL', 'SCHACHT', 'FREISITZ', 'KOCHNISCHE'] },
  ];
}

export type ResidualTarget = { kind: 'room'; tag: string; type: RoomType } | { kind: 'FREISITZ' } | { kind: 'ABSTELL' } | { kind: 'WAND' };
export interface ResidualAssignment { residualId: string; target: ResidualTarget; cost: number; reason_de: string }

const INF = Number.POSITIVE_INFINITY;
const HABITABLE: ReadonlySet<RoomType> = new Set(['WOHNEN', 'WOHNKUECHE', 'ESSEN', 'KUECHE', 'SCHLAFEN', 'ZIMMER', 'SCHALTZIMMER']);

/** rectangularity of a residual: area / bbox area */
function rectness(r: ResidualZone): number {
  const xs = r.polygon.outer.map((p) => p.x);
  const ys = r.polygon.outer.map((p) => p.y);
  const bb = (Math.max(...xs) - Math.min(...xs)) * (Math.max(...ys) - Math.min(...ys));
  return bb > 0 ? Math.min(1, r.areaMm2 / bb) : 0;
}

/** cost(r, t) of §6.3 (ES-GE01), integer-scaled ×1000; INF = forbidden. */
export function residualCost(r: ResidualZone, t: RoomType): number {
  const a = r.areaMm2 / 1e6;
  if (HABITABLE.has(t) && r.minAngleDeg < 60) return INF;
  if ((t === 'SCHLAFEN' || t === 'ZIMMER' || t === 'SCHALTZIMMER')) return INF;
  let w: number;
  switch (t) {
    case 'WOHNEN': case 'ESSEN': case 'WOHNKUECHE': w = a >= 14 && r.inscribedWidthMm >= 3200 ? 0.4 : 1.5; break;
    case 'DIELE': case 'FLUR': w = 0.3; break;
    case 'ABSTELL': case 'SCHACHT': w = 0.1; break;
    case 'BAD': case 'WC': if (r.inscribedWidthMm < 600) return INF; w = 0.8; break;
    case 'KUECHE': case 'KOCHNISCHE': w = 1.0; break;
    default: w = 1.0;
  }
  const light = HABITABLE.has(t) ? 1 : 0;
  const facade = r.facadeEdges.length ? 1 : 0;
  return Math.round(1000 * (w * (1 - rectness(r)) + 0.5 * light * (1 - facade)) + 100 * w);
}

/** a residual touches a room if they share ≥ 300 mm of boundary (residual edge on a room rect edge) */
function touches(r: ResidualZone, room: RoomRect): boolean {
  const ring = r.polygon.outer;
  let shared = 0;
  for (let i = 0; i < ring.length; i++) {
    const a = ring[i] as { x: number; y: number };
    const b = ring[(i + 1) % ring.length] as { x: number; y: number };
    for (const q of room.rects) {
      if (a.x === b.x && (a.x === q.x0 || a.x === q.x1)) shared += Math.max(0, Math.min(Math.max(a.y, b.y), q.y1) - Math.max(Math.min(a.y, b.y), q.y0));
      if (a.y === b.y && (a.y === q.y0 || a.y === q.y1)) shared += Math.max(0, Math.min(Math.max(a.x, b.x), q.x1) - Math.max(Math.min(a.x, b.x), q.x0));
    }
  }
  return shared >= 300;
}

/** at most this share of a room's area may be added from residuals (X05: no oversized wedge room) [ANNAHME] */
const GROW_MAX_SHARE = 0.15;
const GROW_MIN_M2 = 2;

/**
 * ES-GE01/GE06 Restzuordnung (§6.3 Nachpass): jede Restzelle genau einmal an einen angrenzenden Raum, an einen
 * Freisitz (GE06: ≥ 4 m², ≥ 1,5 m tief, Fassadengewicht > 0,4, am Wohnen/an der Küche), als Abstell (≥ 0,6 m²) oder als
 * Wandverstärkung. Exakt per Aufzählung bei ≤ 8 Zellen (je Zelle die 4 günstigsten Optionen), sonst greedy; Kosten
 * ganzzahlig, Gleichstand nach Ziel-Id. Kein SCHLAFEN/ZIMMER, kein Aufenthaltsraum < 60°, Wachstum je Raum begrenzt.
 */
export function assignResiduals(residuals: readonly ResidualZone[], rooms: readonly RoomRect[]): ResidualAssignment[] {
  const opts: { t: ResidualTarget; cost: number; key: string; grow?: string; reason_de: string }[][] = residuals.map((r) => {
    const a = r.areaMm2 / 1e6;
    const o: { t: ResidualTarget; cost: number; key: string; grow?: string; reason_de: string }[] = [];
    for (const room of rooms) {
      if (!touches(r, room)) continue;
      const c = residualCost(r, room.type);
      if (c === INF) continue;
      o.push({ t: { kind: 'room', tag: room.tag, type: room.type }, cost: c, key: `1:${room.tag}`, grow: room.tag, reason_de: `${r.tag === 'spitze' ? 'Spitze' : r.tag === 'keil' ? 'Keil' : 'Restfläche'} ${a.toFixed(1).replace('.', ',')} m² → ${room.type}` });
    }
    const outdoorOk = r.facadeEdges.length > 0 && a >= 4 && r.inscribedWidthMm >= 1500 && r.facadeWeight > 0.4 && rooms.some((x) => (isLiving(x) || x.type === 'KUECHE' || x.type === 'ESSEN') && touches(r, x));
    if (outdoorOk) o.push({ t: { kind: 'FREISITZ' }, cost: 200 + Math.round(200 * (1 - rectness(r))), key: '0:FREISITZ', reason_de: `Restkeil ${a.toFixed(1).replace('.', ',')} m² → Freisitz (ES-GE06)` });
    if (a >= 0.6) o.push({ t: { kind: 'ABSTELL' }, cost: 600, key: '2:ABSTELL', reason_de: `Restfläche ${a.toFixed(1).replace('.', ',')} m² → Abstell (ES-NR02)` });
    o.push({ t: { kind: 'WAND' }, cost: 900, key: '3:WAND', reason_de: `Restfläche ${a.toFixed(2).replace('.', ',')} m² → Wandverstärkung` });
    o.sort((x, y) => x.cost - y.cost || (x.key < y.key ? -1 : x.key > y.key ? 1 : 0));
    return o.slice(0, 4);
  });
  const roomArea = new Map(rooms.map((r) => [r.tag, areaM2(r)] as const));
  const cap = (tag: string) => Math.max(GROW_MAX_SHARE * (roomArea.get(tag) ?? 0), GROW_MIN_M2);
  const feasible = (choice: number[]): boolean => {
    const grow = new Map<string, number>();
    choice.forEach((ci, ri) => {
      const g = (opts[ri] as typeof opts[number])[ci]?.grow;
      if (g) grow.set(g, (grow.get(g) ?? 0) + (residuals[ri] as ResidualZone).areaMm2 / 1e6);
    });
    return [...grow].every(([tag, a]) => a <= cap(tag) + 1e-9);
  };
  let best: number[] | null = null;
  if (residuals.length <= 8) {
    let bestCost = INF;
    const cur: number[] = [];
    const rec = (i: number, acc: number) => {
      if (acc >= bestCost) return;
      if (i === residuals.length) {
        if (feasible(cur)) {
          bestCost = acc;
          best = [...cur];
        }
        return;
      }
      const os = opts[i] as typeof opts[number];
      for (let c = 0; c < os.length; c++) {
        cur.push(c);
        rec(i + 1, acc + (os[c] as typeof os[number]).cost);
        cur.pop();
      }
    };
    rec(0, 0);
  }
  if (!best) {
    const choice: number[] = [];
    residuals.forEach((_, i) => {
      const os = opts[i] as typeof opts[number];
      let pick = os.length - 1;
      for (let c = 0; c < os.length; c++) if (feasible([...choice, c])) {
        pick = c;
        break;
      }
      choice.push(pick);
    });
    best = choice;
  }
  const chosen = best as number[];
  return residuals.map((r, i) => {
    const o = (opts[i] as typeof opts[number])[chosen[i] as number] as typeof opts[number][number];
    return { residualId: r.id, target: o.t, cost: o.cost, reason_de: o.reason_de };
  });
}
