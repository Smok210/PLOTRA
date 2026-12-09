// Abschnittsnummer der EG-Bearbeitung (groundFloorModel.ts): EG_BLOCK + Abschnitt, gespeichert wie die Abschnitte des Regelgeschosses
// (floorplan_edits.block_index), aber nie Teil von dessen Plänen
export const EG_BLOCK = 1000;
export const isGroundBlock = (blockIndex: number): boolean => blockIndex >= EG_BLOCK;
