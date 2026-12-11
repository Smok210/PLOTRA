// Abschnittsnummern der EG- und UG-Bearbeitung (groundFloorModel.ts, basementModel.ts): EG_BLOCK + Abschnitt bzw. UG_BLOCK + Ebene − 1,
// gespeichert wie die Abschnitte des Regelgeschosses (floorplan_edits.block_index), aber nie Teil von dessen Plänen
export const EG_BLOCK = 1000;
export const UG_BLOCK = 2000;
/** Bearbeitung des EG oder UG (kein Abschnitt des Regelgeschosses) */
export const isGroundBlock = (blockIndex: number): boolean => blockIndex >= EG_BLOCK;
export const isBasementBlock = (blockIndex: number): boolean => blockIndex >= UG_BLOCK;
