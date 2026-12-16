// Abschnittsnummern der EG- und UG-Bearbeitung (groundFloorModel.ts, basementModel.ts): EG_BLOCK + Abschnitt bzw. UG_BLOCK + Ebene − 1,
// gespeichert wie die Abschnitte des Regelgeschosses (floorplan_edits.block_index), aber nie Teil von dessen Plänen
export const EG_BLOCK = 1000;
export const UG_BLOCK = 2000;
/** Bearbeitung des EG oder UG (kein Abschnitt des Regelgeschosses) */
export const isGroundBlock = (blockIndex: number): boolean => blockIndex >= EG_BLOCK && blockIndex < STAFFEL_BLOCK;
export const isBasementBlock = (blockIndex: number): boolean => blockIndex >= UG_BLOCK && blockIndex < STAFFEL_BLOCK;
/**
 * Staffelgeschoss eines Abschnitts (Dok. 118): STAFFEL_BLOCK + Abschnitt – eigener Grundriss des Dienstes im selben Auftrag (Engine
 * staffel.ts); gehört nicht zu den Plänen des Regelgeschosses
 */
export const STAFFEL_BLOCK = 3000;
export const isStaffelBlock = (blockIndex: number): boolean => blockIndex >= STAFFEL_BLOCK && blockIndex < STAFFEL_BLOCK + 1000;
/** Bürogeschoss eines Abschnitts (Dok. 121 N3, officeFloorModel.ts): OFFICE_BLOCK + Abschnitt – aus dem Zonenplan abgeleitet, gilt für
 * alle Bürogeschosse des Abschnitts */
export const OFFICE_BLOCK = 4000;
/**
 * Büro-/Beherbergungsgeschoss mit eigenem Grundriss (16.12.2026): Erdgeschoss (Foyer, Lobby, Wohnheim-Eingang), Staffelgeschoss/Rücksprung
 * und Geschosse des Raumprogramms weichen vom Regelgeschoss ab – ihre Bearbeitung gilt nur für dieses Geschoss:
 * OFFICE_FLOOR_BLOCK + Geschoss × 100 + Abschnitt (Geschoss < 50, Abschnitt < 100)
 */
export const OFFICE_FLOOR_BLOCK = 5000;
export const isOfficeBlock = (blockIndex: number): boolean => blockIndex >= OFFICE_BLOCK && blockIndex < OFFICE_FLOOR_BLOCK + 5000;
/** Abschnitt des Gebäudes zu einer Büro-Abschnittsnummer */
export const officeSourceBlock = (blockIndex: number): number => (blockIndex < OFFICE_FLOOR_BLOCK ? blockIndex - OFFICE_BLOCK : (blockIndex - OFFICE_FLOOR_BLOCK) % 100);
/** Abschnittsnummer der Büro-Bearbeitung: Regelgeschoss (alle gleichen Geschosse) oder ein abweichendes Geschoss */
export const officeBlockIndex = (bi: number, floor: number, own: boolean): number => (own && bi < 100 && floor >= 0 && floor < 50 ? OFFICE_FLOOR_BLOCK + floor * 100 + bi : OFFICE_BLOCK + bi);
