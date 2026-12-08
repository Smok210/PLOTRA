/**
 * Musterverzeichnis für die Bibliotheksansicht der Web-App (nur Lesen): die Grundmuster der Standardbibliothek mit
 * Kennung, Beschreibung, Wohnungstyp, Feldarten, Anwendungsbereich und – falls vorhanden – einem Beispielgrundriss
 * aus src/data/derived/pattern-previews.json (erzeugt von test/review/pattern-previews.test.ts). Küchenvarianten
 * (-kn/-kg) erscheinen nicht einzeln, sondern als Eigenschaft ihres Grundmusters. Grammatikregeln und Verträge werden
 * nicht ausgeliefert.
 */
import type { UnitPattern } from '@/model';
import { activeLibrary, HAND_LIBRARY_VERSION, LIBRARY_VERSION } from '@/gen/unit';
import { defaultProjectOptions } from '@/core';
import previewsFile from '@/data/derived/pattern-previews.json';

export type CatalogRect = [number, number, number, number];
export interface PatternPreview {
  /** Prüffeld der Ableitung: Breite × Tiefe in Metern, Feldart */
  field: { w: number; d: number; variant: string; label_de: string };
  /** Räume auf Wandachsen, Meter, feldlokal (Tagseite unten) */
  rooms: { type: string; rects: CatalogRect[] }[];
  voids: CatalogRect[];
  shafts: CatalogRect[];
  /** Wohnungseingang: Mitte der Tür auf der Außenkante (m), Richtung ins Innere der Wohnung (Einheitsvektor) */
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
  /** Küchenvarianten des Musters ('kn' = Küchennische, 'kg' = geschlossene Küche) */
  kitchenVariants: string[];
  preview: PatternPreview | null;
}
export interface PatternCatalog {
  schema: 'plotra-pattern-catalog/1';
  libraryVersion: string;
  handLibraryVersion: string;
  /** Bibliotheksstand der Beispielgrundrisse; ≠ handLibraryVersion → Vorschauen veraltet */
  previewsVersion: string | null;
  patterns: CatalogPattern[];
}

const KITCHEN = /-(k[ng])$/;
let cached: PatternCatalog | null = null;

export function patternCatalog(): PatternCatalog {
  if (cached) return cached;
  const file = previewsFile as unknown as { library?: string; previews?: Record<string, PatternPreview> };
  const previews = file.previews ?? {};
  const lib: readonly UnitPattern[] = activeLibrary(defaultProjectOptions());
  const kitchen = new Map<string, string[]>();
  for (const p of lib) {
    const m = KITCHEN.exec(p.id);
    if (m) {
      const base = p.id.slice(0, -m[0].length);
      kitchen.set(base, [...(kitchen.get(base) ?? []), m[1]!]);
    }
  }
  const patterns = lib
    .filter((p) => !KITCHEN.test(p.id))
    .map<CatalogPattern>((p) => ({
      id: p.id,
      label_de: p.label_de,
      family: p.family,
      unitTypes: [...p.unitTypes],
      slotKinds: [...p.slotKinds],
      typologies: [...p.typologies],
      modes: [...p.modes],
      requires: p.requires,
      source_de: p.source_de ?? null,
      freisitz: p.freisitz ?? null,
      kitchenVariants: kitchen.get(p.id) ?? [],
      preview: previews[p.id] ?? null,
    }));
  cached = { schema: 'plotra-pattern-catalog/1', libraryVersion: LIBRARY_VERSION, handLibraryVersion: HAND_LIBRARY_VERSION, previewsVersion: file.library ?? null, patterns };
  return cached;
}
