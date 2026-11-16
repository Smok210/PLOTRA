/**
 * Prüfungen Besonnung und Tageslicht aus der Sonnenrechnung (Dok. 49, Paket U2, rules/environment.sun.ts). Alle Prüfungen werten
 * nur Fassaden mit Werten der Sonnenrechnung (FacadeEdge.sunMeasured); ohne solche Werte liefern sie nichts (Rückfall UMW-B3).
 * Fassaden ohne Fenster (Tag noWindows) und Galerieseiten zählen nicht. Werte orientierend, ersetzen kein Gutachten.
 */
import type { DetailedUnit, FacadeEdge, Room, RuleInput, UnitNodeType } from '@/model';
import {
  FAMILY_MIN_ROOMS, LARGE_LIVING_M2, SOUTH_WEST_SECTOR_DEG, SUN_DIN_REC_H, SUN_JAN_MIN_H, SUN_MIN_H, SUN_TARGET_H, VSC_GOOD_PCT, VSC_LOW_PCT,
  WEST_SECTOR_DEG,
} from '../environment.sun';
import type { CheckFn, RuleOutcome } from './types';
import { SLEEPING, isHabitable, roomCount, roomHasType, sortedRooms, sortedUnits, windowsOfRoom } from './util';

const ORIENT = ' (orientierend, ersetzt kein Gutachten)';
/** Wohnräume für den Familienteil von UMW-B6 */
const LIVING: ReadonlySet<UnitNodeType> = new Set<UnitNodeType>(['WOHNEN', 'WOHNKUECHE']);
const fmtH = (h: number) => `${h.toLocaleString('de-DE', { maximumFractionDigits: 1 })} h`;
const fmtPct = (v: number) => `${v.toLocaleString('de-DE', { maximumFractionDigits: 1 })} %`;

interface SunView {
  byId: Map<string, FacadeEdge>;
  usable: (id: string) => boolean;
}

/** Sicht der Sonnenrechnung; null ohne gemessene Fassade im Geschoss */
function sunView(ri: RuleInput): SunView | null {
  if (!ri.plate.facades.some((f) => f.sunMeasured)) return null;
  const byId = new Map<string, FacadeEdge>(ri.plate.facades.map((f) => [f.id, f]));
  const usable = (id: string): boolean => {
    const f = byId.get(id);
    return !!f && !f.tags.includes('noWindows') && !f.tags.includes('gallery');
  };
  return { byId, usable };
}

/** Fenster-Fassaden eines Raums (ohne Brandwand und Galerie) */
const roomFacades = (r: Room, v: SunView): FacadeEdge[] => r.facadeIds.filter(v.usable).map((id) => v.byId.get(id)!);

/** Gemessene Fassaden in Umrisskanten-Reihenfolge, je Kante einmal */
function measuredEdges(ri: RuleInput): FacadeEdge[] {
  const seen = new Set<number>();
  const out: FacadeEdge[] = [];
  for (const f of [...ri.plate.facades].sort((a, b) => a.sourceEdgeIndex - b.sourceEdgeIndex || (a.id < b.id ? -1 : 1))) {
    if (!f.sunMeasured || f.tags.includes('noWindows') || seen.has(f.sourceEdgeIndex)) continue;
    seen.add(f.sourceEdgeIndex);
    out.push(f);
  }
  return out;
}

function inSector(az: number, sector: readonly [number, number]): boolean {
  const a = ((az % 360) + 360) % 360;
  return a >= sector[0] && a <= sector[1];
}

/** UMW-B5: Werte der Sonnenrechnung je Fassade (Hinweis). */
export const umwB5: CheckFn = (ri) =>
  measuredEdges(ri).map((f) => ({
    status: 'pass' as const,
    message_de: `Fassade ${f.sourceEdgeIndex + 1} (${Math.round(f.outwardAzimuth)}°): ${fmtH(f.sunHours)} Sonne am 21.3.${typeof f.sunHours17Jan === 'number' ? `, ${fmtH(f.sunHours17Jan)} am 17.1.` : ''}${typeof f.vscPct === 'number' ? `, VSC ${fmtPct(f.vscPct)}` : ''} – ungünstigstes Wohngeschoss${ORIENT}.`,
    elementIds: [f.id],
    measured: f.sunHours,
    unit: 'h' as const,
    idSuffix: `e${f.sourceEdgeIndex}`,
  }));

/** Bester besonnter Aufenthaltsraum einer Wohnung (nur Räume mit Fenster); `living` = nur Wohnräume (Wohnen/Wohnküche) */
function bestRoom(u: DetailedUnit, v: SunView, living = false): { room: Room; h: number; jan: number | null } | null {
  let best: { room: Room; h: number; jan: number | null } | null = null;
  for (const r of sortedRooms(u)) {
    if (!isHabitable(u, r) || !windowsOfRoom(u, r.id).some((w) => !w.onGallery)) continue;
    if (living && !roomHasType(u, r, LIVING)) continue;
    for (const f of roomFacades(r, v)) {
      if (!best || f.sunHours > best.h) best = { room: r, h: f.sunHours, jan: f.sunHours17Jan ?? null };
    }
  }
  return best;
}

/**
 * UMW-B6: mindestens ein Aufenthaltsraum je Wohnung mit ≥ 1,5 h am 21.3.; Familienwohnungen (ab 3 Zimmern) zusätzlich ein
 * Wohnraum (Wohnen/Wohnküche) mit ≥ 1,5 h. Stunden = Besonnungsdauer nach DIN 5034-1, 3.6 (Sonne ≥ 6°).
 */
export const umwB6: CheckFn = (ri) => {
  const v = sunView(ri);
  if (!v) return [];
  const out: RuleOutcome[] = [];
  for (const u of sortedUnits(ri)) {
    const b = bestRoom(u, v);
    if (!b) continue;
    const name = u.unitType.replace('Zi', ' Zi');
    const unitFacades = new Set(u.rooms.flatMap((r) => roomFacades(r, v)));
    const sunny = [...unitFacades].filter((f) => f.sunHours >= SUN_MIN_H);
    if (roomCount(u.unitType) >= FAMILY_MIN_ROOMS) out.push(...familyOutcome(u, v, name, sunny));
    if (b.h >= SUN_MIN_H) {
      const jan = b.jan !== null && b.jan < SUN_JAN_MIN_H ? `; am 17.1. nur ${fmtH(b.jan)} (DIN 5034-1: 1 h)` : '';
      const lvl = b.h >= SUN_DIN_REC_H ? 'Ziel 3 h (DIN EN 17037) und Empfehlung 4 h (DIN 5034-1) erreicht' : b.h >= SUN_TARGET_H ? 'Ziel 3 h erreicht, unter der Empfehlung 4 h der DIN 5034-1' : 'Stufe „gering“ (Ziel 3 h, DIN 5034-1 empfiehlt 4 h)';
      out.push({ status: 'pass', message_de: `${name}: ${b.room.label_de} mit ${fmtH(b.h)} Sonne am 21.3., ${lvl}${jan}${ORIENT}.`, elementIds: [u.id, b.room.id], measured: b.h, required: SUN_MIN_H, unit: 'h', idSuffix: u.id });
      continue;
    }
    // Hat die Wohnung eine besonntere Fassade, an der kein Aufenthaltsraum liegt? Dann ist die Raumlage die Ursache
    if (sunny.length) {
      out.push({
        status: 'fail',
        message_de: `${name}: kein Aufenthaltsraum mit 1,5 h Sonne am 21.3. (bester ${b.room.label_de} ${fmtH(b.h)}), obwohl die Wohnung eine Fassade mit ${fmtH(Math.max(...sunny.map((f) => f.sunHours)))} hat – Aufenthaltsraum dorthin legen${ORIENT}.`,
        elementIds: [u.id, b.room.id], measured: b.h, required: SUN_MIN_H, unit: 'h', idSuffix: u.id,
      });
    } else {
      out.push({
        status: 'fail',
        message_de: `${name}: keine Fassade der Wohnung erreicht 1,5 h Sonne am 21.3. (beste ${fmtH(b.h)}) – Verschattung durch Umgebung oder eigene Baukörper, Lage im Baukörper prüfen${ORIENT}.`,
        elementIds: [u.id], measured: b.h, required: SUN_MIN_H, unit: 'h', idSuffix: u.id, severityCap: 'info',
      });
    }
  }
  return out;
};

/** UMW-B6, Familienteil: Wohnraum einer Wohnung ab 3 Zimmern mit ≥ 1,5 h (eigenes Ergebnis, idSuffix `<unit>-wohnen`). */
function familyOutcome(u: DetailedUnit, v: SunView, name: string, sunny: readonly FacadeEdge[]): RuleOutcome[] {
  const b = bestRoom(u, v, true);
  if (!b) return [];
  const base = { measured: b.h, required: SUN_MIN_H, unit: 'h' as const, idSuffix: `${u.id}-wohnen` };
  if (b.h >= SUN_MIN_H) {
    return [{ ...base, status: 'pass', message_de: `${name} (Familienwohnung): ${b.room.label_de} mit ${fmtH(b.h)} Sonne am 21.3.${ORIENT}.`, elementIds: [u.id, b.room.id] }];
  }
  if (sunny.length) {
    return [{
      ...base, status: 'fail', elementIds: [u.id, b.room.id],
      message_de: `${name} (Familienwohnung): ${b.room.label_de} nur ${fmtH(b.h)} Sonne am 21.3., obwohl die Wohnung eine Fassade mit ${fmtH(Math.max(...sunny.map((f) => f.sunHours)))} hat – Wohnraum dorthin legen${ORIENT}.`,
    }];
  }
  return [{
    ...base, status: 'fail', severityCap: 'info', elementIds: [u.id],
    message_de: `${name} (Familienwohnung): keine Fassade der Wohnung erreicht 1,5 h Sonne am 21.3. – auch der Wohnraum bleibt ohne Sonne; Befund der Lage${ORIENT}.`,
  }];
}

/** UMW-B7: VSC je Fassade. */
export const umwB7: CheckFn = (ri) => {
  const out: RuleOutcome[] = [];
  for (const f of measuredEdges(ri)) {
    if (typeof f.vscPct !== 'number') continue;
    const base = { elementIds: [f.id], measured: f.vscPct, unit: '' as const, idSuffix: `e${f.sourceEdgeIndex}` };
    if (f.vscPct < VSC_LOW_PCT) {
      out.push({ ...base, status: 'fail', required: VSC_LOW_PCT, message_de: `Fassade ${f.sourceEdgeIndex + 1}: VSC ${fmtPct(f.vscPct)} – stark verbaut; Aufenthaltsräume hier höchstens 5 m tief (im Grundriss als Kosten berücksichtigt), breitere Fensterachsen, im EG keine Schlafräume (Regelgeschoss: nicht im Grundriss geprüft)${ORIENT}.` });
    } else if (f.vscPct < VSC_GOOD_PCT) {
      out.push({ ...base, status: 'fail', required: VSC_GOOD_PCT, severityCap: 'info', message_de: `Fassade ${f.sourceEdgeIndex + 1}: VSC ${fmtPct(f.vscPct)} – eingeschränktes Himmelslicht; größere Fenster bzw. Raumtiefe ≤ 5 m empfohlen${ORIENT}.` });
    } else {
      out.push({ ...base, status: 'pass', required: VSC_GOOD_PCT, message_de: `Fassade ${f.sourceEdgeIndex + 1}: VSC ${fmtPct(f.vscPct)} – gutes Himmelslicht${ORIENT}.` });
    }
  }
  return out;
};

/** UMW-B8: Schlafraum nur nach Westen; großer Wohnraum nach Süden/Westen (Hinweise). */
export const umwB8: CheckFn = (ri) => {
  const v = sunView(ri);
  if (!v) return [];
  const out: RuleOutcome[] = [];
  for (const u of sortedUnits(ri)) {
    for (const r of sortedRooms(u)) {
      const fs = roomFacades(r, v);
      if (!fs.length) continue;
      if (SLEEPING.has(r.type) && fs.every((f) => inSector(f.outwardAzimuth, WEST_SECTOR_DEG))) {
        out.push({ status: 'fail', severityCap: 'info', message_de: `${r.label_de} nur nach Westen – sommerliche Überwärmung, besonders im obersten Geschoss; außenliegenden Sonnenschutz vorsehen (DIN 4108-2).`, elementIds: [r.id], idSuffix: r.id });
      } else if ((r.type === 'WOHNEN' || r.type === 'WOHNKUECHE') && r.areaNet >= LARGE_LIVING_M2 && fs.some((f) => inSector(f.outwardAzimuth, SOUTH_WEST_SECTOR_DEG) && f.sunHours >= SUN_TARGET_H)) {
        out.push({ status: 'fail', severityCap: 'info', message_de: `${r.label_de} (${Math.round(r.areaNet)} m²) nach Süden/Westen besonnt – außenliegenden Sonnenschutz vorsehen (DIN 4108-2).`, elementIds: [r.id], idSuffix: r.id });
      }
    }
  }
  return out;
};

export const SUN_CHECKS: Readonly<Record<string, CheckFn>> = {
  'UMW-B5': umwB5,
  'UMW-B6': umwB6,
  'UMW-B7': umwB7,
  'UMW-B8': umwB8,
};
