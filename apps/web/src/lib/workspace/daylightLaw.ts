// Belichtung der Aufenthaltsräume je Bundesland (Dok. 76 §12): Rohbaumaß der Fensteröffnungen im Verhältnis zur Grundfläche des
// Raums. Werte und Fundstellen aus den geltenden Bauordnungen im Referenzarchiv (Abruf 13.11.2026, „RIchtlinien Normen
// Referenzen/02 Landesbaurecht/_amtlich abgerufen 2026-11-13“), gelesen am 23.11.2026. Der Wert für SN, BY und MBO steht auch in
// @plotra/floorplan state-profiles.json (`windowAreaRatio`, gleicher Wert; daylightLaw.test.ts prüft das).
//
// Baden-Württemberg (LBO § 34 Abs. 2) und Rheinland-Pfalz (LBauO § 43 Abs. 2) verlangen ein Zehntel der Grundfläche, die übrigen
// Länder ein Achtel; Niedersachsen regelt den Anteil in § 20 Abs. 1 DVO-NBauO. Seit 29.11.2026 alle 16 Länder, gleiche Werte wie
// die Landesprofile des Generators (`windowAreaRatio`, daylightLaw.test.ts prüft alle).

import { parseFpModel, type FpModel, type FpVariant, type PtM } from './floorPlanDto';
import { HABITABLE, roomDaylight } from './planOpening';
import { dtoRoomOf } from './planEdit';
import type { LandCode } from './siteDefaults';

export interface DaylightLaw {
  /** Mindestanteil Fensterfläche (Rohbaumaß) / Grundfläche des Raums */
  ratio: number;
  /** Fundstelle */
  law: string;
  /** Wert aus der Bauordnung des Landes belegt (sonst Musterbauordnung als Näherung) */
  exact: boolean;
}

const MBO: DaylightLaw = { ratio: 1 / 8, law: 'MBO § 47 Abs. 2', exact: true };

export const DAYLIGHT_LAW: Partial<Record<LandCode, DaylightLaw>> = {
  BW: { ratio: 1 / 10, law: 'LBO BW § 34 Abs. 2', exact: true },
  BY: { ratio: 1 / 8, law: 'BayBO Art. 45 Abs. 2', exact: true },
  BE: { ratio: 1 / 8, law: 'BauO Bln § 47 Abs. 2', exact: true },
  BB: { ratio: 1 / 8, law: 'BbgBO § 47 Abs. 2', exact: true },
  HB: { ratio: 1 / 8, law: 'BremLBO § 47 Abs. 2', exact: true },
  HH: { ratio: 1 / 8, law: 'HBauO § 47 Abs. 2', exact: true },
  HE: { ratio: 1 / 8, law: 'HBO § 50 Abs. 2', exact: true },
  MV: { ratio: 1 / 8, law: 'LBauO M-V § 47 Abs. 2', exact: true },
  NI: { ratio: 1 / 8, law: 'DVO-NBauO § 20 Abs. 1', exact: true },
  NW: { ratio: 1 / 8, law: 'BauO NRW § 46 Abs. 2', exact: true },
  RP: { ratio: 1 / 10, law: 'LBauO § 43 Abs. 2', exact: true },
  SL: { ratio: 1 / 8, law: 'LBO SL § 45 Abs. 2', exact: true },
  SH: { ratio: 1 / 8, law: 'LBO SH § 47 Abs. 2', exact: true },
  SN: { ratio: 1 / 8, law: 'SächsBO § 47 Abs. 2', exact: true },
  ST: { ratio: 1 / 8, law: 'BauO LSA § 46 Abs. 2', exact: true },
  TH: { ratio: 1 / 8, law: 'ThürBO § 50 Abs. 2', exact: true }
};

/** Regel des Landes; ohne Land die MBO, für ein Land ohne belegte Fassung die MBO als Näherung (exact: false) */
export function daylightLawOf(land: string | null | undefined): DaylightLaw {
  if (!land) return MBO;
  return DAYLIGHT_LAW[land as LandCode] ?? { ...MBO, exact: false };
}

export interface RoomDaylightRow {
  /** Abschnitt (0-basiert) */
  blockIndex: number;
  /** Wohnung (1-basiert, wie im Grundriss) oder null */
  unit: number | null;
  type: string;
  label: string;
  /** Grundfläche (m², mit offen angeschlossenen Räumen) */
  area: number;
  /** Fensterfläche Rohbaumaß (m²) */
  window: number;
  ratio: number;
  ok: boolean;
  /** Fenster des Raums im 3D (FacadeOpening.room, Dok. 76 §21) */
  keys: string[];
}

const r2 = (v: number) => Math.round(v * 100) / 100;

function inRing(q: PtM, r: readonly PtM[]): boolean {
  let inside = false;
  for (let i = 0, j = r.length - 1; i < r.length; j = i++) {
    const a = r[i]!, c = r[j]!;
    if (a.y > q.y !== c.y > q.y && q.x < ((c.x - a.x) * (q.y - a.y)) / (c.y - a.y) + a.x) inside = !inside;
  }
  return inside;
}
function segDist(p: PtM, a: PtM, b: PtM): number {
  const dx = b.x - a.x, dy = b.y - a.y, l2 = dx * dx + dy * dy;
  const t = l2 > 0 ? Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / l2)) : 0;
  return Math.hypot(p.x - a.x - t * dx, p.y - a.y - t * dy);
}

/**
 * Belichtung der Aufenthaltsräume eines Grundrisses (ein Regelgeschoss). Mit Bauteilmodell wie die Prüfung im Grundriss-Editor
 * (roomDaylight: Fenster des Raums und der offen angeschlossenen Räume); ohne Modell aus den Listen der Variante (Fenster, deren
 * Mitte höchstens 35 cm vom Raumumriss entfernt liegt).
 */
export function roomDaylightRows(blockIndex: number, v: FpVariant, law: DaylightLaw): RoomDaylightRow[] {
  const out: RoomDaylightRow[] = [];
  const parts = parseFpModel(v);
  if (parts) {
    for (const [pi, part] of (parts as FpModel[]).entries()) {
      const done = new Set<string>();
      for (const r of part.rooms) {
        if (!HABITABLE.has(r.type) || done.has(r.id)) continue;
        const dl = roomDaylight(part, r.id);
        // offen verbundene Aufenthaltsräume gelten als ein Raum (Wohnen + Essen)
        const keys = [`${pi}:${r.id}`];
        for (const q of part.rooms) if (sameGroup(part, r.id, q.id)) { done.add(q.id); keys.push(`${pi}:${q.id}`); }
        const dto = dtoRoomOf(v, part, r.id);
        out.push({ blockIndex, unit: dto ? (v.units[dto.ui]?.index ?? dto.ui) + 1 : null, type: r.type, label: dto?.room.label ?? r.type, area: r2(dl.areaM2), window: r2(dl.windowM2), ratio: dl.ratio, ok: dl.windowM2 >= law.ratio * dl.areaM2 - 1e-6, keys });
      }
    }
    return out;
  }
  for (const u of v.units) {
    for (const r of u.rooms) {
      if (!HABITABLE.has(r.type) || r.polygon.length < 3) continue;
      let win = 0;
      const keys: string[] = [];
      v.windows.forEach((w, wi) => {
        const m = { x: (w.a.x + w.b.x) / 2, y: (w.a.y + w.b.y) / 2 };
        const near = r.polygon.some((p, i) => segDist(m, p, r.polygon[(i + 1) % r.polygon.length]!) < 0.35) || inRing(m, r.polygon);
        if (near) {
          win += Math.hypot(w.b.x - w.a.x, w.b.y - w.a.y) * w.heightM;
          keys.push(`w${wi}`);
        }
      });
      out.push({ blockIndex, unit: u.index + 1, type: r.type, label: r.label, area: r2(r.areaM2), window: r2(win), ratio: r.areaM2 > 0 ? win / r.areaM2 : 0, ok: win >= law.ratio * r.areaM2 - 1e-6, keys });
    }
  }
  return out;
}

/** liegen beide Räume in derselben offenen Gruppe (über virtuelle Wände verbunden)? */
function sameGroup(part: FpModel, a: string, b: string): boolean {
  if (a === b) return true;
  const seen = new Set([a]);
  const queue = [a];
  while (queue.length) {
    const r = queue.pop()!;
    for (const w of part.walls) {
      if (w.kind !== 'virtuell') continue;
      const o = w.roomLeft === r ? w.roomRight : w.roomRight === r ? w.roomLeft : undefined;
      if (!o || seen.has(o)) continue;
      if (o === b) return true;
      seen.add(o);
      queue.push(o);
    }
  }
  return false;
}

/** Räume unter dem Mindestwert je Abschnitt (Schlüssel wie FacadeOpening.room), für die Markierung im 3D (Dok. 76 §21) */
export function dimRoomKeys(plans: readonly { blockIndex: number; variant: FpVariant }[], law: DaylightLaw): Map<number, Set<string>> {
  const out = new Map<number, Set<string>>();
  for (const p of plans) {
    for (const r of roomDaylightRows(p.blockIndex, p.variant, law)) {
      if (r.ok || !r.keys.length) continue;
      const set = out.get(p.blockIndex) ?? new Set<string>();
      for (const k of r.keys) set.add(k);
      out.set(p.blockIndex, set);
    }
  }
  return out;
}
