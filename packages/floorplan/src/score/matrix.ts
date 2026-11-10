/**
 * RFC 020 – geschärfte Bewertungsmatrix (Nutzer 04.11.2026). Floor figures measured on the detailed floor and stored in
 * FloorMetrics.reportOnly (keys M_*); score.ts composes the six groups from them. Principle: areas belong to
 * Verkehrsfläche, costs to Wirtschaftlichkeit (no double counting of the stair core).
 * All thresholds are [ANNAHME BKG-H], to be calibrated on the golden floors against the office's judgement.
 */
import type { DetailedFloor, Rect, Room, RoomType, UnitMetrics, UnitTypeKey, Vec2, Wall } from '@/model';
import { roundScore } from '@/core';
import { sharedLength } from '@/geom';
import { clamp01 } from './terms';
import { DIELE_TARGET_M2, UNIT_DEVIATION_M2 } from './deviations';

/** reportOnly keys (raw figures and 0..1 scores). */
export const M = {
  vfTotal: 'M_vfGesamtProWF', sVfTotal: 'M_sVfGesamt', sDiele: 'M_sDiele',
  sLit: 'M_sBelichtung', sAspect: 'M_sZweiseitig',
  ngfBgf: 'M_ngfBgf', sNgf: 'M_sNgf', wetPer100: 'M_nassraeumeJe100', sWet: 'M_sNassraeume',
  sRoomTarget: 'M_sRaumgroessen', sHierarchy: 'M_sHierarchie',
  shaftClusters: 'M_schaechteJeWE', sShaftCount: 'M_sSchaechte',
  sUnitTarget: 'M_sWohnungsgroesse', sRect: 'M_sRechteck',
  mixGiven: 'M_mixAngegeben',
} as const;

/**
 * Verkehrsfläche gesamt (Nutzer: „Fairerweise müsste der Anteil am Treppenhaus auch als VF/WF mitgerechnet werden. Im EG
 * sind Treppenräume durch die Eingänge meist noch größer“): (VF in den Wohnungen + Treppenraum/Laubengang des Geschosses
 * + EG-Zuschlag je Kern / Geschosse) / WF. Full ≤ 16 %, zero ≥ 26 %.
 */
export const EG_SURCHARGE_M2 = 10;
export const VF_TOTAL_FULL = 0.16;
export const VF_TOTAL_ZERO = 0.26;
/** EG-Zuschlag der Erschließungskosten je Kern (€, Eingang, Windfang, Briefkästen), umgelegt auf die Geschosse. */
export const EG_COST_PER_CORE = 15_000;

/** Diele against the office target (≤ 6 m² up to 3 Zi, ≤ 8 m² from 4 Zi): full at target, zero at twice the target. */
export function sDiele(dieleM2: number, unitType: UnitTypeKey): number {
  const t = (Number.parseInt(unitType, 10) || 1) <= 3 ? DIELE_TARGET_M2.small : DIELE_TARGET_M2.large;
  return dieleM2 <= t ? 1 : clamp01((2 * t - dieleM2) / t);
}

/**
 * Belichtung (Nutzer: „bis 4 m von der Fassade gut belichtet, 4–6 m ausreichend, > 6 m schlecht, innenliegende Flure,
 * Bäder oder andere Räume unbelichtet“): 25-cm raster per room, distance to the nearest window of the same room.
 * ≤ 4 m ⇒ 1, ≤ 6 m ⇒ 0,6, beyond ⇒ 0,2, no window ⇒ 0; weighted by room type (an inner bath at a shared shaft is accepted
 * by the office, so it weighs little; storage rooms need no light).
 */
export const LIT_STEP_MM = 250;
export const LIT_BANDS = { good: 4000, ok: 6000, okValue: 0.6, poorValue: 0.2 } as const;
export const LIT_ROOM_WEIGHT: Readonly<Partial<Record<RoomType, number>>> = {
  WOHNEN: 1, WOHNKUECHE: 1, ESSEN: 1, KUECHE: 1, KOCHNISCHE: 1, SCHLAFEN: 1, ZIMMER: 1, SCHALTZIMMER: 1,
  BAD: 0.3, WC: 0.3, DIELE: 0.3, FLUR: 0.3, ABSTELL: 0,
};

function segDist(p: Vec2, a: Vec2, b: Vec2): number {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const l2 = dx * dx + dy * dy;
  const t = l2 > 0 ? Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / l2)) : 0;
  return Math.hypot(p.x - (a.x + t * dx), p.y - (a.y + t * dy));
}

/** Lit share of one unit (0..1) and the weighted area it was measured on. */
export function unitLight(rooms: readonly Room[], windows: readonly { roomId: string; center: Vec2; roughWidth: number; wallId: string }[], walls: ReadonlyMap<string, Wall>): { s: number; w: number } {
  let num = 0;
  let den = 0;
  for (const r of rooms) {
    const wt = LIT_ROOM_WEIGHT[r.type] ?? 0;
    if (!wt) continue;
    const segs = windows.filter((w) => w.roomId === r.id).map((w) => {
      const wall = walls.get(w.wallId);
      const ux = wall ? Math.sign(wall.b.x - wall.a.x) : 1;
      const uy = wall ? Math.sign(wall.b.y - wall.a.y) : 0;
      const h = w.roughWidth / 2;
      return [{ x: w.center.x - ux * h, y: w.center.y - uy * h }, { x: w.center.x + ux * h, y: w.center.y + uy * h }] as const;
    });
    for (const q of r.axisRects) {
      for (let x = q.x0 + LIT_STEP_MM / 2; x < q.x1; x += LIT_STEP_MM) {
        for (let y = q.y0 + LIT_STEP_MM / 2; y < q.y1; y += LIT_STEP_MM) {
          let d = Number.POSITIVE_INFINITY;
          for (const [a, b] of segs) d = Math.min(d, segDist({ x, y }, a, b));
          const f = d <= LIT_BANDS.good ? 1 : d <= LIT_BANDS.ok ? LIT_BANDS.okValue : Number.isFinite(d) ? LIT_BANDS.poorValue : 0;
          num += wt * f;
          den += wt;
        }
      }
    }
  }
  return { s: den > 0 ? num / den : 1, w: den };
}

/** Zweiseitigkeit: durchgesteckt 1, über Eck 0,75, einseitig nach Süd/West (Azimut 135°–270°) 0,4, einseitig Nord/Ost 0. */
export function sZweiseitig(aspectDeltaDeg: number, azimuths: readonly number[]): number {
  if (aspectDeltaDeg >= 150) return 1;
  if (aspectDeltaDeg >= 60) return 0.75;
  return azimuths.some((a) => a >= 135 && a <= 270) ? 0.4 : 0;
}

/** NGF/BGF (Konstruktionsfläche, no circulation): full ≥ 0,88, zero ≤ 0,80. */
export function sNgf(ngfBgf: number): number {
  return clamp01((ngfBgf - 0.8) / 0.08);
}

/** Bäder und WCs je 100 m² WF (Kosten der Nasszellen): full ≤ 1,6, zero ≥ 3,2. */
export function sNassraeume(per100: number): number {
  return clamp01((3.2 - per100) / 1.6);
}

/**
 * Büro-Zielwerte der Raumgrößen (m²) with tolerance: inside 1; below linear to 0 at 0,8 · lo; above linear to 0 at
 * 1,5 · hi (Nutzer: zu große Zimmer sind das kleinere Problem). Office rules (CLAUDE.md): Bad ≥ 3,8 m², WC ≤ 3,8 m².
 */
export const ROOM_TARGET_M2: Readonly<Partial<Record<RoomType, readonly [number, number]>>> = {
  // Bad up to 8 m²: a Tageslichtbad with washing machine beside the stair core (Kalibrierung 04.11.2026, Paar 4) is regular
  SCHLAFEN: [14, 18], ZIMMER: [11, 14], SCHALTZIMMER: [11, 14], BAD: [3.8, 8], WC: [1.5, 3.8],
};
export function sRoomTarget(type: RoomType, area: number): number | null {
  const b = ROOM_TARGET_M2[type];
  if (!b) return null;
  const [lo, hi] = b;
  if (area < lo) return clamp01((area - 0.8 * lo) / (0.2 * lo));
  if (area > hi) return clamp01((1.5 * hi - area) / (0.5 * hi));
  return 1;
}

/**
 * Wohnungsgröße gegen den Zielwert des Büros: full up to the target, zero at target + 15 % (Kalibrierung 04.11.2026,
 * Paar 1: 108/67/93 m² against 105/65/85 m² – „Wohnungsgrößen alle zu groß“; the target is an upper limit).
 */
export const UNIT_TARGET_ZERO = 0.15;
export function sUnitTarget(unitType: UnitTypeKey, woflv: number): number {
  const t = UNIT_DEVIATION_M2[unitType];
  if (t === undefined) return 1;
  return woflv <= t ? 1 : clamp01(((1 + UNIT_TARGET_ZERO) * t - woflv) / (UNIT_TARGET_ZERO * t));
}

/**
 * Schächte je Wohnung (Nutzer: „Grenzen zwei Räume, die einen Schacht benötigen, aneinander = 1 Schacht für beide“):
 * clusters of wet rooms (Bad, WC, Küche/Kochnische, the kitchen bay of a Wohnküche) joined by a shared wall. 1 ⇒ 1,
 * each further cluster − 0,4.
 */
export function wetClusters(rooms: readonly Room[]): number {
  const wet: Rect[][] = [];
  for (const r of rooms) {
    if (r.type === 'BAD' || r.type === 'WC' || r.type === 'KUECHE' || r.type === 'KOCHNISCHE') wet.push(r.axisRects);
    else if (r.type === 'WOHNKUECHE') {
      const bay = (r.bays ?? []).filter((b) => b.tag === 'k' || b.type === 'KUECHE' || b.type === 'KOCHNISCHE').map((b) => b.rect);
      wet.push(bay.length ? bay : r.axisRects);
    }
  }
  const parent = wet.map((_, i) => i);
  const find = (i: number): number => (parent[i] === i ? i : (parent[i] = find(parent[i] as number)));
  for (let i = 0; i < wet.length; i++) {
    for (let j = i + 1; j < wet.length; j++) {
      if ((wet[i] as Rect[]).some((a) => (wet[j] as Rect[]).some((b) => sharedLength(a, b) > 0))) parent[find(i)] = find(j);
    }
  }
  return new Set(wet.map((_, i) => find(i))).size;
}
export function sShaftCount(clusters: number): number {
  return clusters <= 1 ? 1 : clamp01(1 - 0.4 * (clusters - 1));
}

/**
 * Rechteckige Räume (Nutzer 04.11.2026: „Alle Räume möglichst rechteckförmig stärker gewichten. L-förmige Räume nur,
 * wenn beide Schenkel eine ausreichende Nutzbarkeit versprechen“): rectangle 1; an L whose pieces are all at least
 * L_LEG_MIN wide 0,5 (Diele/Flur: pieces ≥ 1,1 m); otherwise 0. Area-weighted over the rooms (not Freisitz/Schacht).
 */
export const L_LEG_MIN = 2400;
export function roomShape(r: Room): number {
  const rs = r.axisRects;
  if (rs.length <= 1) return 1;
  const x0 = Math.min(...rs.map((q) => q.x0));
  const x1 = Math.max(...rs.map((q) => q.x1));
  const y0 = Math.min(...rs.map((q) => q.y0));
  const y1 = Math.max(...rs.map((q) => q.y1));
  const area = rs.reduce((a, q) => a + (q.x1 - q.x0) * (q.y1 - q.y0), 0);
  if (area >= 0.98 * (x1 - x0) * (y1 - y0)) return 1;
  const leg = r.type === 'DIELE' || r.type === 'FLUR' ? 1100 : L_LEG_MIN;
  return rs.every((q) => Math.min(q.x1 - q.x0, q.y1 - q.y0) >= leg) ? 0.5 : 0;
}

/** Raumhierarchie: the largest living room is at least as large as the largest bedroom. */
export function hierarchyOk(rooms: readonly Room[]): boolean {
  const living = Math.max(0, ...rooms.filter((r) => r.type === 'WOHNEN' || r.type === 'WOHNKUECHE' || r.type === 'ESSEN').map((r) => r.areaNet));
  const bed = Math.max(0, ...rooms.filter((r) => r.type === 'SCHLAFEN' || r.type === 'ZIMMER').map((r) => r.areaNet));
  return living >= bed;
}

/** All RFC 020 floor figures (reportOnly entries). */
export function matrixFigures(
  floor: DetailedFloor, units: Readonly<Record<string, UnitMetrics>>, o: { wfTotal: number; aVF: number; ngf: number; bgf: number; storeys: number; mixGiven: boolean },
): Record<string, number> {
  const walls = new Map<string, Wall>([...floor.walls, ...floor.units.flatMap((u) => u.walls)].map((w) => [w.id, w]));
  let unitCirc = 0;
  let wfW = 0;
  const acc = { diele: 0, lit: 0, aspect: 0, hier: 0, unitTarget: 0, shaft: 0 };
  let litW = 0;
  let wet = 0;
  let clusters = 0;
  let roomNum = 0;
  let roomDen = 0;
  let shapeNum = 0;
  let shapeDen = 0;
  for (const u of floor.units) {
    const m = units[u.id];
    if (!m) continue;
    const w = m.woflv;
    wfW += w;
    unitCirc += m.circulationArea;
    acc.diele += w * sDiele(u.rooms.filter((r) => r.type === 'DIELE').reduce((a, r) => a + r.areaNet, 0), u.unitType);
    const lt = unitLight(u.rooms, u.windows, walls);
    acc.lit += lt.s * w;
    litW += w;
    const az = u.windows.filter((x) => u.rooms.some((r) => r.id === x.roomId && r.habitable)).map((x) => x.azimuth);
    acc.aspect += w * sZweiseitig(m.aspectDeltaDeg, az);
    acc.hier += w * (hierarchyOk(u.rooms) ? 1 : 0);
    acc.unitTarget += w * sUnitTarget(u.unitType, m.woflv);
    const c = wetClusters(u.rooms);
    clusters += c;
    acc.shaft += w * sShaftCount(c);
    wet += u.rooms.filter((r) => r.type === 'BAD' || r.type === 'WC').length;
    for (const r of u.rooms) {
      if (r.type !== 'FREISITZ' && r.type !== 'SCHACHT') {
        shapeNum += roomShape(r) * r.areaNet;
        shapeDen += r.areaNet;
      }
      const s = sRoomTarget(r.type, r.areaNet);
      if (s === null) continue;
      roomNum += s * r.areaNet;
      roomDen += r.areaNet;
    }
  }
  const mean = (x: number) => (wfW > 0 ? roundScore(x / wfW) : 1);
  const egShare = (EG_SURCHARGE_M2 * floor.cores.length) / Math.max(1, o.storeys);
  const vfTotal = o.wfTotal > 0 ? roundScore((unitCirc + o.aVF + egShare) / o.wfTotal) : 0;
  const ngfBgf = o.bgf > 0 ? roundScore(o.ngf / o.bgf) : 0;
  const wetPer100 = o.wfTotal > 0 ? roundScore((100 * wet) / o.wfTotal) : 0;
  const n = Math.max(1, floor.units.length);
  return {
    [M.vfTotal]: vfTotal,
    [M.sVfTotal]: roundScore(clamp01((VF_TOTAL_ZERO - vfTotal) / (VF_TOTAL_ZERO - VF_TOTAL_FULL))),
    [M.sDiele]: mean(acc.diele),
    [M.sLit]: litW > 0 ? roundScore(acc.lit / litW) : 1,
    [M.sAspect]: mean(acc.aspect),
    [M.ngfBgf]: ngfBgf,
    [M.sNgf]: roundScore(sNgf(ngfBgf)),
    [M.wetPer100]: wetPer100,
    [M.sWet]: roundScore(sNassraeume(wetPer100)),
    [M.sRoomTarget]: roomDen > 0 ? roundScore(roomNum / roomDen) : 1,
    [M.sHierarchy]: mean(acc.hier),
    [M.shaftClusters]: roundScore(clusters / n),
    [M.sShaftCount]: mean(acc.shaft),
    [M.sUnitTarget]: mean(acc.unitTarget),
    [M.sRect]: shapeDen > 0 ? roundScore(shapeNum / shapeDen) : 1,
    [M.mixGiven]: o.mixGiven ? 1 : 0,
  };
}
