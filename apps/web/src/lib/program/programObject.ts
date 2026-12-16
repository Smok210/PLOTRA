// Raumprogramm als Objekt der Variante (Dok. 121 N4): anlegen, ersetzen, bearbeiten (jede Änderung ein Rückgängig-Schritt), Bilanz gegen
// den Baukörper. Höchstens ein Programm je Variante.
import { useOf, useRows } from '@plotra/engine/uses';
import type { Program } from '@plotra/engine/program';
import type { PlotraObject, ProgramObject } from '../types';
import { uid } from '../util/math';

/** Ausschnitt der Arbeitsfläche, den die Programm-Bausteine brauchen */
export interface ProgramHost {
  objects: PlotraObject[];
  readOnly?: boolean;
  add(objs: PlotraObject[]): void;
  update(id: string, fn: (o: PlotraObject) => PlotraObject, opts?: { record?: boolean; save?: boolean }): void;
  remove(id: string): void;
  stats?: { buildings: { buildingId: string; gfa: number; nia: number; units?: number }[] };
}

export const programObjectOf = (objects: readonly PlotraObject[]): ProgramObject | null => (objects.find((o) => o.type === 'program') as ProgramObject | undefined) ?? null;

/** Programm übernehmen: ersetzt ein vorhandenes (ein Rückgängig-Schritt) oder legt es an */
export function applyProgram(ws: ProgramHost, program: Program, name: string): string {
  const cur = programObjectOf(ws.objects);
  if (cur) {
    ws.update(cur.id, (o) => ({ ...o, properties: { ...o.properties, name, program } }) as PlotraObject);
    return cur.id;
  }
  const obj: ProgramObject = { id: uid(), type: 'program', transformation: { position: { x: 0, y: 0 }, rotation: 0 }, properties: { isLocked: false, isVisible: true, name, program } };
  ws.add([obj]);
  return obj.id;
}

/** Programm ändern; `record: false` für Zwischenstände beim Ziehen (der letzte Stand wird mit record gespeichert) */
export function editProgram(ws: ProgramHost, fn: (p: Program) => Program, opts: { record?: boolean; save?: boolean } = {}): void {
  const cur = programObjectOf(ws.objects);
  if (!cur || ws.readOnly) return;
  const next = fn(cur.properties.program);
  if (next === cur.properties.program) return;
  ws.update(cur.id, (o) => ({ ...o, properties: { ...o.properties, program: next } }) as PlotraObject, opts);
}

/**
 * Ist-NUF des Baukörpers für die Bilanz: Gebäude mit Geschossen der Programmnutzung (anteilig), sonst die NUF aller Gebäude.
 * `basis` sagt, welche Zahl gilt.
 */
export function istNufFor(ws: ProgramHost, nutzung: string): { nuf: number; basis: 'use' | 'all' | 'none' } {
  const list = (ws.stats?.buildings ?? [])
    .map((s) => ({ s, b: ws.objects.find((o) => o.id === s.buildingId && o.type === 'building') }))
    .filter((x) => !!x.b)
    .map(({ s, b }) => ({ building: b as never, gfa: s.gfa, nia: s.nia, units: s.units }));
  if (!list.length) return { nuf: 0, basis: 'none' };
  const rows = useRows(list);
  const own = rows.find((r) => r.use === nutzung);
  if (own && own.nia > 0) return { nuf: own.nia, basis: 'use' };
  return { nuf: list.reduce((s, x) => s + x.nia, 0), basis: 'all' };
}

export const useName = (id: string) => useOf(id)?.name ?? id;
