// Besonnung verbessern (Vorbild Planimetric „Improve sunlight“): Gebäude bzw. Abschnitte detaillierter Gebäude, die Wohnungen
// anderer Baukörper unter 1,5 h Sonne am 21. März (DIN EN 17037, Mindestwert) verschatten, werden je Runde um ein Geschoss
// abgesenkt (höchstens 6 Runden, nicht unter 3 Geschosse; Rechnung: improveSunlight in @plotra/engine/sun). Das Ergebnis ist
// ein Vorschlag (vorher/nachher, BGF-Verlust); übernommen wird er über ws.applyFloorChanges als ein Rückgängig-Schritt.
import { improveSunlight, type SunImproveGroup, type SunImproveResult, type SunImproveUnit, type SunPrism } from '@plotra/engine/sun';
import { stackParts } from '@plotra/engine/stack';
import type { BuildingObject, PlotraObject, Point2 } from '../types';
import { blockPolygon, centroid, footprintPolygon, pointInPolygon, polygonArea, transformPoints } from '../util/geo';
import { buildingFloors, buildingHeight } from './statistics';
import { collectUnits, computeUnitSun, unitSunShare } from './unitSun';
import { replaceZoneObjects, type GenerationVariant } from './variantHistory';

/** Ziel einer Absenkung: Gebäude, bei detaillierten Gebäuden der Abschnitt (Block) */
export interface FloorTarget {
  buildingId: string;
  /** Index des Blocks; null = ganzes Gebäude (einfaches Volumen) */
  blockIndex: number | null;
}
/** neue Geschosszahl eines Gebäudes bzw. Abschnitts */
export interface FloorChange extends FloorTarget {
  floors: number;
}

export interface SunGroups {
  groups: SunImproveGroup[];
  /** nicht veränderbare Prismen: gesperrte Gebäude und Geschossstapel */
  fixed: SunPrism[];
  targets: Map<string, FloorTarget>;
  /** Blockgrundrisse (Welt) detaillierter Gebäude, für die Zuordnung der Wohnungen */
  blocks: Map<string, { id: string; polygon: Point2[] }[]>;
}

const groupId = (buildingId: string, blockIndex: number | null) => (blockIndex === null ? buildingId : `${buildingId}#b${blockIndex}`);

/**
 * Sichtbare Gebäude als absenkbare Baukörper (wie scenarioPrisms: Blöcke detaillierter Gebäude einzeln). Gesperrte Gebäude
 * und Geschossstapel mit Auskragungen (Dok. 68) bleiben fest – sie werfen Schatten, werden aber nicht verändert.
 */
export function sunGroups(objects: readonly PlotraObject[]): SunGroups {
  const groups: SunImproveGroup[] = [];
  const fixed: SunPrism[] = [];
  const targets = new Map<string, FloorTarget>();
  const blocks = new Map<string, { id: string; polygon: Point2[] }[]>();
  for (const o of objects) {
    if (o.type !== 'building' || o.properties?.isVisible === false) continue;
    const b = o as BuildingObject;
    const d = b.detailing;
    const st = stackParts(b as any);
    if (st && st.parts.some((p) => p.modified)) {
      for (const p of st.parts) fixed.push({ polygon: transformPoints(p.polygon, b.transformation), height: p.z1, ...(p.z0 > 0 ? { base: p.z0 } : {}) });
      continue;
    }
    const locked = !!b.properties?.isLocked;
    if (d.type === 'detailed' && d.blocks.length && b.footprint.type === 'polyline') {
      const list: { id: string; polygon: Point2[] }[] = [];
      d.blocks.forEach((bl, i) => {
        const polygon = transformPoints(blockPolygon(bl, (b.footprint as { width: number }).width), b.transformation);
        const height = bl.firstFloorHeight + Math.max(0, bl.numberOfFloors - 1) * bl.floorHeight;
        const id = groupId(b.id, i);
        list.push({ id, polygon });
        if (locked) return void fixed.push({ polygon, height });
        groups.push({ id, prisms: [{ polygon, height }], floors: bl.numberOfFloors, floorHeight: bl.floorHeight, floorArea: polygonArea(polygon) });
        targets.set(id, { buildingId: b.id, blockIndex: i });
      });
      blocks.set(b.id, list);
      continue;
    }
    const polygon = transformPoints(footprintPolygon(b.footprint), b.transformation);
    const height = buildingHeight(b);
    if (locked || polygon.length < 3 || !(height > 0)) {
      if (polygon.length >= 3 && height > 0) fixed.push({ polygon, height });
      continue;
    }
    const floors = buildingFloors(b);
    const floorHeight = d.type === 'basic' ? (d.floors[d.floors.length - 1]?.height ?? 3) : d.type === 'volume' ? height / Math.max(1, floors) : 3;
    groups.push({ id: b.id, prisms: [{ polygon, height }], floors, floorHeight, floorArea: polygonArea(polygon) });
    targets.set(b.id, { buildingId: b.id, blockIndex: null });
  }
  return { groups, fixed, targets, blocks };
}

/** Wohnungen mit Baukörper: Block, der die Mitte des Wohnungsgrundrisses enthält, sonst das Gebäude */
export function groupUnits(units: readonly { id: string; ring: readonly Point2[]; floorZ: number }[], g: Pick<SunGroups, 'blocks'>): SunImproveUnit[] {
  return units.map((u) => {
    const buildingId = u.id.slice(0, u.id.lastIndexOf('#'));
    const c = centroid([...u.ring]);
    const bl = g.blocks.get(buildingId)?.find((x) => pointInPolygon(c, x.polygon));
    return { ...u, group: bl?.id ?? buildingId };
  });
}

export interface SunProposal {
  result: SunImproveResult;
  changes: FloorChange[];
}

/** Vorschlag gegen Szenario und Umgebung (am 21. März); null ohne Wohnungen */
export function proposeSunImprovement(
  objects: readonly PlotraObject[],
  context: readonly { polygon: Point2[]; height: number }[],
  lonLat: [number, number],
  opts: { maxRounds?: number; minFloors?: number } = {}
): SunProposal | null {
  const g = sunGroups(objects);
  const units = groupUnits(collectUnits(objects), g);
  if (!units.length) return null;
  const ctx: SunPrism[] = context.filter((c) => c.polygon.length >= 3 && c.height > 0).map((c) => ({ polygon: c.polygon, height: c.height }));
  const [lon, lat] = lonLat;
  const result = improveSunlight(units, g.groups, [...g.fixed, ...ctx], { lat, lon, year: new Date().getFullYear(), ...opts });
  return { result, changes: sunChanges(result, g.targets) };
}

/** Ergebnis der Engine → Änderungen je Gebäude/Abschnitt */
export function sunChanges(result: Pick<SunImproveResult, 'changes'>, targets: ReadonlyMap<string, FloorTarget>): FloorChange[] {
  return result.changes.flatMap((c) => {
    const tg = targets.get(c.id);
    return tg ? [{ ...tg, floors: c.to }] : [];
  });
}

/**
 * Neue Geschosszahl an einem einfachen Gebäude (basic: oberste Geschosse entfallen; volume: Höhe anteilig). Detaillierte
 * Gebäude ändert der Aufrufer über die Neuberechnung (Abschnitte, Wohnungen); hier unverändert zurück.
 */
export function withFloors(b: BuildingObject, floors: number): BuildingObject {
  const d = b.detailing;
  if (d.type === 'basic') return { ...b, detailing: { ...d, floors: d.floors.slice(0, Math.max(1, floors)) } };
  if (d.type === 'volume') {
    const n = buildingFloors(b);
    return { ...b, detailing: { ...d, height: (d.height / Math.max(1, n)) * Math.max(1, floors) } };
  }
  return b;
}

/** Anteil in ganzen Prozent */
export const sharePct = (share: number): number => Math.round(share * 100);

// ---------------------------------------------------------------------------------------------------------------------
// Varianten nach Besonnung (Planimetric „Rearrange for sunlight“, hier als Rangfolge der vorhandenen Generierungen)
// ---------------------------------------------------------------------------------------------------------------------

/** Varianten mit höchstens so viel weniger BGF als die größte gelten als „gleich dicht“ (5 %) */
export const SUN_VARIANT_GFA_TOLERANCE = 0.05;

/**
 * Anteil der Wohnungen ≥ 1,5 h (ganze %) je Variante der Zone, jede eingesetzt in den heutigen Bestand (ohne Umgebung: sie wirkt
 * auf alle Varianten gleich); null, wenn die Variante keine Wohnungen hat (nur Volumen).
 */
export function variantSunShares(base: readonly PlotraObject[], variants: readonly Pick<GenerationVariant, 'objects'>[], zonePoly: Point2[], lonLat: [number, number]): (number | null)[] {
  return variants.map((v) => {
    const r = computeUnitSun(replaceZoneObjects([...base], v.objects, zonePoly), [], lonLat);
    return r.count ? unitSunShare(r) : null;
  });
}

/**
 * Beste Variante nach Besonnung bei gleicher Dichte: unter den Varianten, deren BGF höchstens `tol` unter der größten liegt, die
 * mit dem höchsten Anteil (bei Gleichstand die mit mehr BGF, dann die neuere). -1, wenn keine Variante bewertet ist.
 */
export function bestSunVariant(variants: readonly Pick<GenerationVariant, 'gfa'>[], shares: readonly (number | null)[], tol = SUN_VARIANT_GFA_TOLERANCE): number {
  const maxGfa = Math.max(0, ...variants.map((v, i) => (shares[i] !== null && shares[i] !== undefined ? (v.gfa ?? 0) : 0)));
  let best = -1;
  variants.forEach((v, i) => {
    const s = shares[i];
    if (s === null || s === undefined || (v.gfa ?? 0) < maxGfa * (1 - tol) - 1e-9) return;
    if (best < 0) return void (best = i);
    const b = shares[best]!;
    if (s > b || (s === b && (v.gfa ?? 0) > (variants[best]!.gfa ?? 0))) best = i;
  });
  return best;
}
