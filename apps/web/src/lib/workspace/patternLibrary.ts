// Grundrissbibliothek: Musterverzeichnis unseres Grundrissgenerators (GET /api/floor-plan-library, nur Lesen) –
// Suche, Filter nach Wohnungstyp und Feldart, Raumfarben und gemeinsamer Maßstab der Beispielgrundrisse.
import type { Bounds } from './planThumbs';

export type CatalogRect = [number, number, number, number];
export interface PatternPreview {
  field: { w: number; d: number; variant: string; label_de: string };
  rooms: { type: string; rects: CatalogRect[] }[];
  voids: CatalogRect[];
  shafts: CatalogRect[];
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

/** Raumgruppe für die Farbe der Vorschau */
export function roomGroup(type: string): 'live' | 'sleep' | 'wet' | 'circ' | 'store' | 'kitchen' {
  switch (type) {
    case 'WOHNEN':
    case 'WOHNKUECHE':
    case 'ESSEN':
      return 'live';
    case 'KUECHE':
    case 'KOCHNISCHE':
      return 'kitchen';
    case 'SCHLAFEN':
    case 'ZIMMER':
    case 'SCHALTZIMMER':
      return 'sleep';
    case 'BAD':
    case 'WC':
      return 'wet';
    case 'DIELE':
    case 'FLUR':
      return 'circ';
    default:
      return 'store';
  }
}

/** Ausdehnung eines Beispielgrundrisses (Feld) in Metern */
export const previewBounds = (p: PatternPreview): Bounds => ({ minX: 0, minY: 0, maxX: p.field.w, maxY: p.field.d });

/** Fläche (m², auf Wandachsen) eines Raums aus Rechtecken */
export const roomArea = (rects: CatalogRect[]) => rects.reduce((s, [x0, y0, x1, y1]) => s + (x1 - x0) * (y1 - y0), 0);
