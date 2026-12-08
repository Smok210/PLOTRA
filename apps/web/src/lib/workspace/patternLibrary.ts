// Grundrissbibliothek: Musterverzeichnis unseres Grundrissgenerators (GET /api/floor-plan-library, nur Lesen) –
// Suche, Filter nach Wohnungstyp und Feldart, Eingangspfeil und gemeinsamer Maßstab der Beispielgrundrisse (Raumfarben:
// roomColors.ts, wie im Grundriss).
import type { Bounds } from './planThumbs';

export type CatalogRect = [number, number, number, number];
export interface PatternPreview {
  field: { w: number; d: number; variant: string; label_de: string };
  rooms: { type: string; rects: CatalogRect[] }[];
  voids: CatalogRect[];
  shafts: CatalogRect[];
  /** Wohnungseingang: Mitte der Tür auf der Außenkante (m), Richtung ins Innere (Einheitsvektor) */
  entry?: { x: number; y: number; dx: number; dy: number };
}
export interface CatalogPattern {
  id: string;
  label_de: string;
  family: string;
  unitTypes: string[];
  slotKinds: string[];
  typologies: string[];
  modes: string[];
  requires: string;
  source_de: string | null;
  freisitz: 'loggia' | null;
  kitchenVariants: string[];
  preview: PatternPreview | null;
}
export interface PatternCatalog {
  schema: string;
  libraryVersion: string;
  handLibraryVersion: string;
  previewsVersion: string | null;
  patterns: CatalogPattern[];
}

/** Eigenes Wohnungsmuster des Büros (API /unit-patterns, Assistent design_unit_pattern) */
export interface OfficePattern {
  id: string;
  label: string;
  unitType: string;
  status: 'draft' | 'active' | 'off';
  slotKinds: string[];
  typologies: string[];
  family: string | null;
  projectId: string | null;
  createdAt: string;
  updatedAt: string;
  bench: {
    passes: boolean;
    derived: number;
    applicable: number;
    widths: [number, number] | null;
    depths: [number, number] | null;
    byVariant: { variant: string; label_de: string; applicable: number; derived: number }[];
    reasons: string[];
    rooms: { type: string; tag: string; areaM2: number }[];
    diagnosis?: unknown;
  };
  preview: PatternPreview | null;
}

/** Eigenes Muster als Eintrag des Verzeichnisses (gleiche Darstellung wie die Muster des Generators) */
export function officeAsCatalog(p: OfficePattern): CatalogPattern {
  return { id: p.id, label_de: p.label, family: p.family ?? 'GENERIC', unitTypes: [p.unitType], slotKinds: p.slotKinds, typologies: p.typologies, modes: [], requires: '', source_de: null, freisitz: null, kitchenVariants: [], preview: p.preview };
}

export interface PatternFilter {
  query: string;
  /** '1Zi' … '5Zi' oder null = alle */
  unitType: string | null;
  /** Feldart ('dual', 'single', 'L', …) oder null = alle */
  slotKind: string | null;
}

/** Normalisierung für die Suche: klein, ohne Akzente, ß → ss */
const norm = (s: string) =>
  s
    .toLowerCase()
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/ß/g, 'ss');

/** Muster nach Wohnungstyp, Feldart und Suchtext (alle Wörter müssen in Kennung, Beschreibung oder Herkunft vorkommen) */
export function filterPatterns(list: CatalogPattern[], f: PatternFilter): CatalogPattern[] {
  const words = norm(f.query).split(/\s+/).filter(Boolean);
  return list.filter((p) => {
    if (f.unitType && !p.unitTypes.includes(f.unitType)) return false;
    // Muster ohne Feldart gelten für alle Feldarten
    if (f.slotKind && p.slotKinds.length && !p.slotKinds.includes(f.slotKind)) return false;
    if (!words.length) return true;
    const hay = norm(`${p.id} ${p.label_de} ${p.source_de ?? ''} ${p.family} ${p.typologies.join(' ')}`);
    return words.every((w) => hay.includes(w));
  });
}

/** Anzahl Muster je Wohnungstyp (Filter-Chips) */
export function countByUnitType(list: CatalogPattern[]): Record<string, number> {
  const out: Record<string, number> = {};
  for (const p of list) for (const u of p.unitTypes) out[u] = (out[u] ?? 0) + 1;
  return out;
}

/** Länge des Eingangspfeils vor der Wohnungstür (m) */
export const ENTRY_ARROW_M = 1.5;

/**
 * Eingangspfeil eines Beispielgrundrisses (SVG, y nach oben negativ): Schaft von außen bis kurz vor die Wand, Spitze auf
 * der Wand an der Wohnungstür. Längen in Metern.
 */
export function entryArrow(e: NonNullable<PatternPreview['entry']>, len = ENTRY_ARROW_M, head = 0.6, half = 0.38): { shaft: string; head: string } {
  const px = -e.dy, py = e.dx; // quer zur Pfeilrichtung
  const P = (x: number, y: number) => `${+x.toFixed(3)} ${+(-y).toFixed(3)}`;
  const bx = e.x - e.dx * head, by = e.y - e.dy * head;
  return {
    shaft: `M${P(e.x - e.dx * len, e.y - e.dy * len)}L${P(bx, by)}`,
    head: `M${P(e.x, e.y)}L${P(bx + px * half, by + py * half)}L${P(bx - px * half, by - py * half)}Z`
  };
}

/** Ausdehnung eines Beispielgrundrisses (Feld) in Metern */
// mit dem Eingangspfeil vor der Tür (ENTRY_ARROW_M), damit er im gemeinsamen Rahmen nicht abgeschnitten wird
export function previewBounds(p: PatternPreview): Bounds {
  const b = { minX: 0, minY: 0, maxX: p.field.w, maxY: p.field.d };
  if (!p.entry) return b;
  const tx = p.entry.x - p.entry.dx * ENTRY_ARROW_M, ty = p.entry.y - p.entry.dy * ENTRY_ARROW_M;
  return { minX: Math.min(b.minX, tx), minY: Math.min(b.minY, ty), maxX: Math.max(b.maxX, tx), maxY: Math.max(b.maxY, ty) };
}

/** Fläche (m², auf Wandachsen) eines Raums aus Rechtecken */
export const roomArea = (rects: CatalogRect[]) => rects.reduce((s, [x0, y0, x1, y1]) => s + (x1 - x0) * (y1 - y0), 0);
