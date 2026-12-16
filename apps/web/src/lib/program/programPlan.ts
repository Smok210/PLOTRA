// Raumprogramm → Grundriss (Dok. 121 §8.4, N6): Programmräume in die Zonen der Büro-Zonenpläne, nach der Stapelung des Programms.
// Ein Ergebnis je Stand von Programm und Gebäuden (zwischengespeichert), gebraucht von Grundrissen, Plansatz, Soll-Ist und XLSX.
import { planProgram, type ProgramPlanResult } from '@plotra/engine/programPlan';
import { programFloors, stackProgram } from '@plotra/engine/zoning';
import type { Program } from '@plotra/engine/program';
import type { BuildingObject, PlotraObject } from '../types';
import { programObjectOf } from './programObject';
import { lodgingProgramFit, type LodgingProgramResult } from '@plotra/engine/lodgingProgram';
import { lodgingFloorLayouts } from '../workspace/officeFloorModel';

/** Nutzungen der Geschosse eines Hauses (Baukörper: Geschosse, gerechnet: Geschossnutzungen der Abschnitte) */
const usesOf = (b: BuildingObject): string[] => {
  const d = b.detailing as { type?: string; floors?: { functionId?: string }[]; blocks?: { floorFunctionIds?: (string | null)[] }[] };
  const ids = d?.type === 'basic' ? (d.floors ?? []).map((f) => f.functionId) : (d?.blocks ?? []).flatMap((k) => k.floorFunctionIds ?? []);
  return ids.filter((x): x is string => typeof x === 'string');
};
/**
 * Gebäude des Programms: die mit der Programmnutzung (Baukörper und gerechnete Häuser); ohne solche die sichtbaren Häuser ohne
 * eigene andere Nutzung (Wohnen, Gewerbe im EG) – ein Hotelprogramm landet nie in Bürohäusern (15.12.2026: Hotelzimmer im Büro-Solitär)
 */
export function programBuildings(objects: readonly PlotraObject[], p: Program): BuildingObject[] {
  const all = objects.filter((o): o is BuildingObject => o.type === 'building' && o.properties.isVisible !== false);
  const own = all.filter((b) => usesOf(b).includes(p.nutzung));
  if (own.length) return own;
  const neutral = new Set(['apartments', 'retail', 'commercial', 'gastro', 'parking', 'technical']);
  return all.filter((b) => usesOf(b).every((u) => neutral.has(u)));
}

let last: { key: unknown[]; res: ProgramPlanResult | null } | null = null;
const same = (a: unknown[], b: unknown[]) => a.length === b.length && a.every((x, i) => x === b[i]);

/** Programm-Grundrisse der Variante; null ohne Programm oder ohne Büro-Zonenplan */
export function programPlanOf(objects: readonly PlotraObject[]): ProgramPlanResult | null {
  const po = programObjectOf(objects);
  if (!po) return null;
  const p = po.properties.program;
  const bs = programBuildings(objects, p);
  const key: unknown[] = [p, ...bs.map((b) => (b.detailing.type === 'detailed' ? b.detailing.meshDatas : b.detailing))];
  if (last && same(last.key, key)) return last.res;
  let res: ProgramPlanResult | null = null;
  try {
    const ins = bs.flatMap((b) => (b.detailing.type === 'detailed' && b.detailing.meshDatas?.length ? [{ id: b.id, meshDatas: b.detailing.meshDatas as never }] : []));
    const floors = programFloors(bs as never, p.nutzung);
    if (ins.length && floors.length && p.rooms.length) {
      const st = stackProgram(p, floors);
      const r = planProgram(p, ins, st.floorOf);
      res = r.layouts.size ? r : null;
    }
  } catch {
    res = null;
  }
  last = { key, res };
  return res;
}

let lastLodging: { key: unknown[]; res: LodgingProgramResult | null } | null = null;
/**
 * Raumprogramm Hotel/Wohnheim (16.12.2026): Soll-Ist gegen die Zimmergrundrisse der Häuser mit der Programmnutzung;
 * null ohne Programm, bei anderer Nutzung oder ohne Zimmergrundrisse
 */
export function lodgingProgramOf(objects: readonly PlotraObject[]): LodgingProgramResult | null {
  const po = programObjectOf(objects);
  if (!po) return null;
  const p = po.properties.program;
  if (p.nutzung !== 'hotel' && p.nutzung !== 'student') return null;
  const bs = programBuildings(objects, p);
  const key: unknown[] = [p, ...bs.flatMap((b) => [b.detailing.type === 'detailed' ? b.detailing.meshDatas : b.detailing, (b.properties as { lodgingMix?: unknown }).lodgingMix, (b.properties as { stack?: unknown }).stack])];
  if (lastLodging && same(lastLodging.key, key)) return lastLodging.res;
  let res: LodgingProgramResult | null = null;
  try {
    const lays = bs.flatMap((b) => lodgingFloorLayouts(b, bs).map((x) => ({ buildingId: b.id, ...x })));
    res = lays.length ? lodgingProgramFit(p, lays) : null;
  } catch {
    res = null;
  }
  lastLodging = { key, res };
  return res;
}
