/**
 * Nutzung je Geschoss (Dok. 121 §5a, N0b): Geschosse eines Gebäudes mit Höhenlage und Nutzung, Geschoss unter einer Höhe,
 * Zuweisen einer Nutzung an Geschosse. Rein rechnend – die Szene liefert die Trefferhöhe, der Store wendet die Änderung an.
 */
import type { BuildingObject, Point2 } from '../types';

export interface FloorSlot {
  /** Hausabschnitt (detailliert) oder null */
  blockIndex: number | null;
  floor: number;
  z0: number;
  z1: number;
  use: string;
}

/** Auswahl von Geschossen eines Gebäudes (Klick, Umschalt+Klick erweitert) */
export interface FloorSelection {
  buildingId: string;
  blockIndex: number | null;
  floors: number[];
}

/** Nutzungen aller Geschosse eines Abschnitts wie die Engine (adjustFloorFunctions): fehlende wiederholen das letzte, über Gewerbe Wohnen */
export function fullFloorIds(ids: readonly string[] | undefined, n: number): string[] {
  const out: string[] = [];
  const last = ids?.length ? ids[ids.length - 1]! : undefined;
  for (let k = 0; k < Math.max(1, n); k++) out.push(ids?.[k] ?? (!last ? (k === 0 ? 'commercial' : 'apartments') : last === 'commercial' ? 'apartments' : last));
  return out;
}

/** Geschosse eines Gebäudes (Abschnitt `blockIndex` oder alle) mit Höhe über Gebäudeunterkante */
export function floorSlots(b: BuildingObject, blockIndex: number | null = null): FloorSlot[] {
  const d = b.detailing;
  const out: FloorSlot[] = [];
  if (d.type === 'detailed') {
    d.blocks.forEach((bl, i) => {
      if (blockIndex !== null && blockIndex !== i) return;
      const ids = fullFloorIds(bl.floorFunctionIds, bl.numberOfFloors);
      let z = bl.zOffset ?? 0;
      for (let k = 0; k < bl.numberOfFloors; k++) {
        const h = k === 0 ? bl.firstFloorHeight : bl.floorHeight;
        out.push({ blockIndex: i, floor: k, z0: z, z1: z + h, use: ids[k]! });
        z += h;
      }
    });
    return out;
  }
  if (d.type === 'basic') {
    let z = 0;
    d.floors.forEach((f, k) => {
      out.push({ blockIndex: null, floor: k, z0: z, z1: z + f.height, use: f.functionId ?? 'apartments' });
      z += f.height;
    });
    return out;
  }
  const n = Math.max(1, Math.round(d.height / 3));
  const h = d.height / n;
  for (let k = 0; k < n; k++) out.push({ blockIndex: null, floor: k, z0: k * h, z1: (k + 1) * h, use: d.functionId ?? 'apartments' });
  return out;
}

/** Geschoss unter der Höhe `z` (über Gebäudeunterkante); unterhalb das erste, oberhalb das oberste */
export function floorAt(b: BuildingObject, blockIndex: number | null, z: number): FloorSlot | null {
  const s = floorSlots(b, b.detailing.type === 'detailed' ? (blockIndex ?? 0) : null);
  if (!s.length) return null;
  return s.find((f) => z >= f.z0 - 1e-6 && z < f.z1) ?? (z < s[0]!.z0 ? s[0]! : s[s.length - 1]!);
}

/** Auswahl nach einem Klick: ohne Umschalt nur dieses Geschoss, mit Umschalt der Bereich vom zuletzt gewählten (gleicher Abschnitt) */
export function nextFloorSelection(prev: FloorSelection | null, hit: { buildingId: string; blockIndex: number | null; floor: number }, extend: boolean): FloorSelection {
  if (extend && prev && prev.buildingId === hit.buildingId && prev.blockIndex === hit.blockIndex && prev.floors.length) {
    const anchor = prev.floors[0]!;
    const lo = Math.min(anchor, hit.floor);
    const hi = Math.max(anchor, hit.floor);
    const range = Array.from({ length: hi - lo + 1 }, (_, i) => lo + i);
    // Anker vorn behalten, damit weiteres Umschalt+Klicken vom selben Geschoss aus aufspannt
    return { ...hit, floors: [anchor, ...range.filter((f) => f !== anchor)] };
  }
  return { buildingId: hit.buildingId, blockIndex: hit.blockIndex, floors: [hit.floor] };
}

/**
 * Nutzung zuweisen (verändert `b`): Geschosse `floors` (null = alle) des Abschnitts `blockIndex` (null = alle Abschnitte).
 * Gibt zurück, ob sich etwas geändert hat.
 */
export function applyFloorUse(b: BuildingObject, blockIndex: number | null, floors: readonly number[] | null, use: string): boolean {
  const d = b.detailing;
  let changed = false;
  if (d.type === 'detailed') {
    d.blocks.forEach((bl, i) => {
      if (blockIndex !== null && blockIndex !== i) return;
      const ids = fullFloorIds(bl.floorFunctionIds, bl.numberOfFloors);
      ids.forEach((u, k) => {
        if ((floors === null || floors.includes(k)) && u !== use) {
          ids[k] = use;
          changed = true;
        }
      });
      bl.floorFunctionIds = ids;
    });
    return changed;
  }
  if (d.type === 'basic') {
    d.floors = d.floors.map((f, k) => {
      if ((floors !== null && !floors.includes(k)) || f.functionId === use) return f;
      changed = true;
      return { ...f, functionId: use };
    });
    return changed;
  }
  if (d.functionId !== use) {
    d.functionId = use;
    return true;
  }
  return false;
}

/**
 * Hauptnutzung eines Gebäudes (Dok. 132 §4): häufigste Nutzung der Obergeschosse aller Abschnitte, bei eingeschossigen die des EG;
 * fehlt = Wohnen
 */
export function mainUseOf(b: BuildingObject): string {
  const slots = floorSlots(b);
  const upper = slots.filter((s) => s.floor > 0);
  const pool = upper.length ? upper : slots;
  const n = new Map<string, number>();
  for (const s of pool) n.set(s.use, (n.get(s.use) ?? 0) + (s.z1 - s.z0));
  let best = 'apartments';
  let bw = -1;
  for (const [u, w] of n) if (w > bw) { best = u; bw = w; }
  return best;
}

/** Nutzung des Erdgeschosses (erster Abschnitt bzw. einfaches Gebäude); fehlt = Gewerbe wie in der Engine */
export function groundUseOf(b: BuildingObject): string {
  return floorSlots(b).find((s) => s.floor === 0)?.use ?? 'commercial';
}

/** Nutzungen eines Gebäudes von unten nach oben zusammengefasst, z. B. „EG Gewerbe · 1.–4. OG Wohnen“ (Schlüssel für die Anzeige) */
export function useRuns(slots: readonly FloorSlot[]): { use: string; from: number; to: number }[] {
  const runs: { use: string; from: number; to: number }[] = [];
  for (const s of slots) {
    const r = runs[runs.length - 1];
    if (r && r.use === s.use && r.to === s.floor - 1) r.to = s.floor;
    else runs.push({ use: s.use, from: s.floor, to: s.floor });
  }
  return runs;
}

// Volumen auf dem Dach (Dok. 121 §14.4): Logik in der Engine, damit App und KI-Befehl (apps/api useTools.ts) gleich rechnen
import { roofOf as roofOfEngine, applyRoofVolume as applyRoofVolumeEngine, type RoofVolumeResult } from '@plotra/engine/uses';
export type { RoofVolumeResult };
export const roofOf = (b: BuildingObject, blockIndex: number | null): { polygon: Point2[]; z: number } | null => roofOfEngine(b as never, blockIndex);
export const applyRoofVolume = (b: BuildingObject, blockIndex: number | null, drawn: readonly Point2[], floors: number, use: string): RoofVolumeResult =>
  applyRoofVolumeEngine(b as never, blockIndex, drawn, floors, use);
