import type { UnitPattern } from '@/model';
import { C1_WK_NOA } from './contracts';
import { room, split } from './dsl';

/**
 * Innenkern in der tiefen Wohnzeile (Nutzer 18.12.2026: „16,5 m Tiefe Wohnzeilen sollten eigentlich immer mit innenliegendem
 * Treppenkern oder Mittelflur organisiert sein“; Dok. 133 Muster IK-4): Kleinwohnung vor bzw. hinter dem Kern – ein flaches,
 * einseitiges Feld (≈ 6,5–9 m breit, 4,8–5,5 m tief), Eingang an der Rückwand (Kern, Rahmen N). Ein Streifen aus Diele und Bad an der
 * Rückwand ließe dem Wohnraum nur ≈ 2,6 m Tiefe (Messung 18.12.2026); deshalb eine Spalte über die ganze Tiefe: Diele am Eingang,
 * Bad zur Fassade (mit Fenster), daneben der Wohn-Schlafraum mit Kochnische über die volle Tiefe.
 */
const MODES: UnitPattern['modes'] = ['standard', 'BF', 'R'];

export const IK_1ZI_SPALTE_A: UnitPattern = {
  id: 'IK-1Zi-SPALTE-a',
  label_de: '1 Zi vor dem Innenkern: Spalte aus Diele und Bad über die Tiefe, Wohn-Schlafraum mit Kochnische daneben',
  family: 'EINSEITIG',
  unitTypes: ['1Zi'],
  typologies: [],
  slotKinds: [],
  modes: MODES,
  requires: "ctx.entrySide == 'N' && ctx.depth <= 6.25",
  axiom: 'U',
  rules: [
    split('U', 'along', 'mirrorable', [['COL', { min: 2.25, pref: 2.5, max: 3.2 }], ['W1', { min: 3.6, rest: true }]], 'Spalte aus Diele und Bad neben dem Wohnraum (C-H1, C-H6)', ['C-H1', 'C-H6']),
    split('COL', 'across', 'fixed', [['BA', { min: 2.0, pref: 2.3, max: 2.7 }], ['D', { min: 2.2, rest: true }]], 'Bad zur Fassade, Diele über die Spaltenbreite am Eingang (C-H1, C-H8)', ['C-H1', 'C-H8']),
    room('D', 'DIELE', 'd', 'Diele am Eingang (C-H1)', ['C-H1']),
    room('W1', 'WOHNEN', 'k+w', 'Wohn-Schlafraum mit Kochnische an der Fassade', ['C-S9']),
    room('BA', 'BAD', 'b', 'Bad (C-H8)', ['C-H8']),
  ],
  contract: C1_WK_NOA,
  prior: 0.02,
  refs: ['C-H1', 'C-H6'],
  source_de: 'PLOTRA Dok. 133 (Recherche Innenkern, 18.12.2026)',
};
