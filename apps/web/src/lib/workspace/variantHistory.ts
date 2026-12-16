// Variantenverlauf (Dok. 66 P5): je generativer Zone die letzten Generierungen mit Seed, Kurzkennzahlen und den
// eingesetzten Objekten – nur im Speicher, zum Wiederherstellen ohne erneute Serverrechnung (vgl. Spacio, Dok. 65 §3.1).
import type { Footprint, PlotraObject, Point2 } from '../types';
import { centroid, footprintPolygon, pointInPolygon, transformPoints } from '../util/geo';
import { t } from '../i18n/index.svelte';
import { formatNumber } from '../util/math';

export const VARIANT_HISTORY_LIMIT = 8;
/** von einer Generierung eingesetzte Objekttypen (wie mergeGenerated sie ersetzt) */
/** 'road': nur vom Generator angelegte Höfe der Hallen (properties.generated, Dok. 121 N7) */
export const GENERATED_TYPES = ['building', 'parking', 'tree', 'road'];

export type ShapeKind = 'ring' | 'u' | 'l' | 'row' | 'block';
export type ShapeCounts = Record<ShapeKind, number>;

export interface GenerationVariant {
  /** laufende Nummer der Generierung in dieser Zone (1, 2, …) */
  nr: number;
  /** Zeitpunkt (ms seit 1970) */
  at: number;
  seed: number;
  buildings: number;
  shapes: ShapeCounts;
  gfa?: number;
  far?: number;
  /** eingesetzte Gebäude, Stellplätze und Bäume dieser Generierung (unverändert, Objekte sind unveränderlich) */
  objects: PlotraObject[];
}

/** neueste zuerst, je Zone getrennt */
export type VariantHistory = Record<string, GenerationVariant[]>;

/** Form aus der Mittellinie: 2 Punkte = Zeile, 3 = L, 4+ = U, geschlossen = Ring; Polygon = Block */
export function footprintShape(fp: Footprint | undefined): ShapeKind {
  if (!fp || fp.type !== 'polyline') return 'block';
  const p = fp.points ?? [];
  const closed = p.length > 3 && Math.hypot(p[0].x - p[p.length - 1].x, p[0].y - p[p.length - 1].y) < 0.01;
  if (closed) return 'ring';
  if (p.length <= 2) return 'row';
  return p.length === 3 ? 'l' : 'u';
}

export function shapeCounts(objects: PlotraObject[]): ShapeCounts {
  const c: ShapeCounts = { ring: 0, u: 0, l: 0, row: 0, block: 0 };
  for (const o of objects) if (o.type === 'building') c[footprintShape(o.footprint)]++;
  return c;
}

/** Kurztext der Formen, z. B. „U + 2 Zeilen“ */
export function shapeSummary(c: ShapeCounts): string {
  const parts: string[] = [];
  if (c.ring) parts.push(c.ring === 1 ? t('Ring') : t('{n} rings', { n: c.ring }));
  if (c.u) parts.push(c.u === 1 ? 'U' : `${c.u} U`);
  if (c.l) parts.push(c.l === 1 ? 'L' : `${c.l} L`);
  if (c.row) parts.push(c.row === 1 ? t('Row') : t('{n} rows', { n: c.row }));
  if (c.block) parts.push(c.block === 1 ? t('Block') : t('{n} blocks', { n: c.block }));
  return parts.join(' + ') || '–';
}

export function formatFar(far: number | undefined): string {
  return far === undefined || !Number.isFinite(far) ? '–' : formatNumber(far, 2);
}

/** Generierung vorn anfügen, höchstens VARIANT_HISTORY_LIMIT je Zone; gibt einen neuen Verlauf zurück */
export function pushVariant(history: VariantHistory, zoneId: string, v: Omit<GenerationVariant, 'nr'>, limit = VARIANT_HISTORY_LIMIT): VariantHistory {
  const list = history[zoneId] ?? [];
  // laufende Nummer je Zone bleibt stehen, auch wenn ältere Einträge herausfallen
  return { ...history, [zoneId]: [{ ...v, nr: (list[0]?.nr ?? 0) + 1 }, ...list].slice(0, limit) };
}

/**
 * Index der aktuell eingesetzten Variante: alle ihre Objekte stehen unverändert im Bestand (gleiche Objekte, nicht nur
 * gleiche ids – nach einer Bearbeitung gilt die Variante nicht mehr als eingesetzt); sonst -1
 */
export function currentVariantIndex(list: GenerationVariant[] | undefined, objects: PlotraObject[]): number {
  if (!list?.length) return -1;
  const present = new Set(objects);
  return list.findIndex((v) => v.objects.length > 0 && v.objects.every((o) => present.has(o)));
}

export function inZone(o: PlotraObject, zonePoly: Point2[]): boolean {
  const c = 'footprint' in o && o.footprint ? centroid(transformPoints(footprintPolygon(o.footprint), o.transformation)) : o.transformation.position;
  return pointInPolygon(c, zonePoly);
}

/**
 * Objekte einer Generierung in den Bestand einsetzen: ersetzt alle nicht gesperrten Gebäude, Stellplätze und Bäume,
 * deren Mitte in der Zone liegt („Generating replaces all existing buildings on this zone“), und Objekte gleicher id.
 */
export function replaceZoneObjects(base: PlotraObject[], added: PlotraObject[], zonePoly: Point2[]): PlotraObject[] {
  const addedIds = new Set(added.map((o) => o.id));
  const keep = base.filter((o) => {
    if (addedIds.has(o.id)) return false;
    // selbst gesetzte Einzelbäume (Vegetation) gehören nicht zur Generierung und bleiben stehen
    // gezeichnete Parkplätze ebenso (Nutzer 01.12.2026) – der Generator hält ihre Fläche frei
    if (!GENERATED_TYPES.includes(o.type) || o.properties?.isLocked || (o.type === 'tree' && o.properties?.planted === true) || (o.type === 'parking' && o.properties?.drawn === true) || (o.type === 'road' && o.properties?.generated !== true)) return true;
    return !inZone(o, zonePoly);
  });
  return [...keep, ...added];
}
