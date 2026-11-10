/**
 * RFC 023 R7 (Nutzer 05./06.11.2026: „4-Zi-Wohnung auch in der Mitte, das untere Zimmer rutscht bis an die Fassade“;
 * „Die Aussparung erstmal weglassen … geht nur, wenn der Laubengang tief genug ist. Alternativ kann auch das Zimmer
 * zurückspringen. Für die schematischen Darstellungen auf beides verzichten“): rooms of these patterns/tags lie at the
 * gallery with their window on it – accepted in the schematic plan (engine facade, C-H7 pass with note, D-04 counts
 * the gallery side). Recess of gallery or room follows in the design development.
 */
export const GALLERY_RECESS_TAGS: Readonly<Record<string, readonly string[]>> = {
  'LG-4Zi-TIEF-MITTE-a': ['z1'],
};

export function isGalleryRecess(patternId: string, tag: string | undefined): boolean {
  return !!tag && (GALLERY_RECESS_TAGS[patternId]?.includes(tag) ?? false);
}
