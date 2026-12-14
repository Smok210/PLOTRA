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
export const isOfficeBlock = (blockIndex: number): boolean => blockIndex >= OFFICE_BLOCK && blockIndex < OFFICE_BLOCK + 1000;
