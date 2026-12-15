// Tabellen-Export (CSV, Semikolon + BOM, öffnet in Excel) zur Weiterbearbeitung: Gebäudeliste und Wohnungsliste.
import type { BuildingObject, PlotraObject } from '../types';
import type { ScenarioStatistics } from '../workspace/statistics';
import { extractFloor, unitFloors } from '../workspace/floorPlan';
import { officePlansOf } from '../workspace/officeFloorModel';
import { programPlanOf } from '../program/programPlan';

const esc = (v: string) => (/[;"\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v);
export const toCSV = (lines: (string | number)[][]) => '﻿' + lines.map((l) => l.map((v) => esc(String(v))).join(';')).join('\r\n');
/** decimal comma for German Excel is left to the reader's locale: plain dot, two decimals */
const r2 = (v: number) => Math.round(v * 100) / 100;

export interface TableLabels {
  building: string;
  floors: string;
  gfa: string;
  nia: string;
  units: string;
  floor: string;
  unit: string;
  type: string;
  groundFloor: string;
  /** translated unit type */
  unitType: (name: string) => string;
}

/** one row per building: floors, areas, units */
export function buildingsTable(stats: Pick<ScenarioStatistics, 'buildings'>, L: TableLabels): (string | number)[][] {
  const lines: (string | number)[][] = [[L.building, L.floors, `${L.gfa} [m²]`, `${L.nia} [m²]`, L.units]];
  stats.buildings.forEach((b, i) => lines.push([`${L.building} ${i + 1}`, b.floors, r2(b.gfa), r2(b.nia), b.units]));
  return lines;
}
export function buildingsCSV(stats: Pick<ScenarioStatistics, 'buildings'>, L: TableLabels): string {
  return toCSV(buildingsTable(stats, L));
}

export interface UnitRow {
  building: number;
  floor: number;
  unit: number;
  type: string;
  nia: number;
  gfa: number;
}

/** every apartment of every detailed building, in the order building → floor → unit */
export function unitRows(objects: PlotraObject[]): UnitRow[] {
  const rows: UnitRow[] = [];
  let n = 0;
  for (const o of objects) {
    if (o.type !== 'building') continue;
    n++;
    const b = o as BuildingObject;
    for (const f of unitFloors(b)) {
      const fp = extractFloor(b, f);
      if (!fp) continue;
      fp.units.forEach((u, i) => rows.push({ building: n, floor: f, unit: i + 1, type: u.type, nia: u.nia, gfa: u.gfa }));
    }
  }
  return rows;
}

export function unitsTable(objects: PlotraObject[], L: TableLabels): (string | number)[][] {
  const lines: (string | number)[][] = [[L.building, L.floor, L.unit, L.type, `${L.nia} [m²]`, `${L.gfa} [m²]`]];
  for (const r of unitRows(objects)) lines.push([`${L.building} ${r.building}`, r.floor === 0 ? L.groundFloor : r.floor, r.unit, L.unitType(r.type), r2(r.nia), r2(r.gfa)]);
  return lines;
}
export function unitsCSV(objects: PlotraObject[], L: TableLabels): string {
  return toCSV(unitsTable(objects, L));
}

/** Raum eines Büro-, Hotel- oder Wohnheimgeschosses (Dok. 121, Parität Wohnungsliste): Mieteinheit bzw. Zimmer, Raum, Fläche */
export interface RoomRow {
  building: number;
  floor: number;
  unit: string;
  room: string;
  /** Arbeitsplätze der Einheit (nur in der ersten Zeile der Einheit) */
  workplaces: number | null;
  area: number;
}

/** Räume aller Büro- und Beherbergungsgeschosse (Generator- bzw. Raumprogramm-Grundrisse) */
export function roomRows(objects: PlotraObject[]): RoomRow[] {
  const rows: RoomRow[] = [];
  const plan = programPlanOf(objects);
  let n = 0;
  for (const o of objects) {
    if (o.type !== 'building') continue;
    n++;
    const b = o as BuildingObject;
    if (b.detailing.type !== 'detailed') continue;
    const md = (b.detailing.meshDatas ?? []) as unknown as { properties: { floorIndex?: number } }[];
    const floors = [...new Set(md.map((m) => m.properties.floorIndex).filter((f): f is number => typeof f === 'number' && f >= 0))].sort((a, c) => a - c);
    for (const floor of floors) {
      for (const { variant } of officePlansOf(b, floor, plan, objects) ?? [])
        for (const u of variant.units)
          u.rooms.forEach((r, i) => rows.push({ building: n, floor, unit: u.name ?? String(u.index), room: r.label || r.type, workplaces: i === 0 && u.persons > 0 ? u.persons : null, area: r.areaM2 }));
    }
  }
  return rows;
}
