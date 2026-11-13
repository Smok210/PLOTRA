import type { SizeSpec, UnitPattern } from '@/model';
import { C3_WK_FL_DB } from './contracts';
import { S, room, split, voidRule } from './dsl';

/**
 * 3 Zi im L-Feld der Eckteilung (Band an der Fassade + Bein neben dem Kern), Nutzer 13.11.2026: auch hier eine Spange mit
 * Nebenräumen hinter den Aufenthaltsräumen, statt dass ein Zimmer über die ganze Bandtiefe bis an den Kern läuft (mit
 * flacherem Kern – Geschoss 3,0 m, Podest 1,50 m – ist das Band 6,8 m tief: Zimmer 3,15 × 6,8 m = 20,85 m² > 17 m²).
 *
 * Musterrahmen: S = Tagfassade des Bands, E = Stirnfassade über die ganze Tiefe (Fenster des Schlafens im Bein), W =
 * Trennwand des Bands; das Bein beginnt hinter dem Band, die Kerbe (Podest des Kerns) liegt links im Bein, der Eingang an
 * ihrer Flanke. Zonen:
 *  - Band vorn: Wohnküche | Zimmer an der Fassade (Zimmer an der Ecke zur Stirnfassade);
 *  - Band hinten (Spange): Bad am Schacht der Trennwand | Dielenstück bis an die Wohnküche | Flur bis unter das Zimmer;
 *  - Bein: Kerbe | Diele am Eingang (Abstellraum dahinter) | Schlafen an der Stirnfassade.
 * Türen nach C3_WK_FL_DB: Diele zu Wohnküche, Bad, Abstellraum, offen zum Flur; Flur zu Schlafen und Zimmer.
 */

const BAND_FRONT: SizeSpec = { min: 4.2, pref: 4.8, max: 5.3 };
const NOTCH: SizeSpec = { min: 0.9, pref: 1.25, max: 3.6 };

export const EK_3ZI_L_SPANGE_A: UnitPattern = {
  id: 'EK-3Zi-L_SPANGE-a',
  label_de: '3 Zi im Eck-L-Feld: Wohnküche | Zimmer an der Fassade, Spange Bad | Diele | Flur dahinter, Diele, Abstellraum und Schlafen im Bein',
  family: 'DIELE_MITTELZONE',
  unitTypes: ['3Zi'],
  typologies: [],
  slotKinds: ['L'],
  modes: ['standard', 'BF', 'R'],
  requires: "ctx.kind == 'L' && ctx.voids == 1 && ctx.width >= 7.5 && ctx.width <= 10.5 && ctx.depth >= 9.0 && ctx.depth <= 12.5",
  axiom: 'U',
  rules: [
    split('U', 'across', 'fixed', [['BAND', { min: 6.0, pref: 6.8, max: 7.4 }], ['LEG', S.rest(2.8)]], 'Band an der Fassade, dahinter das Bein neben dem Kern', ['C-H1']),
    split('BAND', 'across', 'fixed', [['FRONT', BAND_FRONT], ['SP', S.rest(1.5)]], 'Aufenthaltsräume an der Fassade, Spange mit Nebenräumen dahinter', ['C-S9', 'C-H8']),
    split('FRONT', 'along', 'mirrorable', [['WK', S.rest(4.2)], ['Z1', { min: 2.75, pref: 3.15, max: 3.6 }]], 'Wohnküche | Zimmer an der Fassade (C-S9)', ['C-S9']),
    split('SP', 'along', 'mirrorable', [['BA', { min: 1.9, pref: 2.25, max: 2.6 }], ['DS', { min: 1.2, pref: 1.4, max: 1.8 }], ['FL', S.rest(1.2)]], 'Spange: Bad am Schacht, Dielenstück zur Wohnküche, Flur bis unter das Zimmer (C-H8)', ['C-H8', 'C-H1']),
    split('LEG', 'along', 'mirrorable', [['VN', NOTCH], ['DCOL', { min: 2.2, pref: 2.6, max: 3.2 }], ['SL', S.rest(3.6)]], 'Kerbe des Podests | Diele am Eingang | Schlafen an der Stirnfassade', ['C-H1', 'D-05']),
    split('DCOL', 'across', 'fixed', [['D', S.rest(1.6)], ['AB', { min: 0.9, pref: 1.0, max: 1.25 }]], 'Diele am Eingang, Abstellraum dahinter an der Trennwand (B-09)', ['C-H1', 'B-09']),
    room('DS', 'DIELE', 'd', 'Dielenstück in der Spange bis an die Wohnküche (L-förmige Diele)', ['C-H1']),
    voidRule('VN'),
    room('D', 'DIELE', 'd', 'Diele am Eingang', ['C-H1']),
    room('FL', 'FLUR', 'fl', 'Flur in der Spange, offen zur Diele'),
    room('WK', 'WOHNKUECHE', 'k+e+w', 'Wohnküche an der Fassade', ['C-S9']),
    room('Z1', 'ZIMMER', 'z1', 'Zimmer an der Fassade'),
    room('SL', 'SCHLAFEN', 's', 'Schlafen im Bein an der Stirnfassade', ['D-05']),
    room('BA', 'BAD', 'b', 'Bad am Schacht (C-H8)', ['C-H8']),
    room('AB', 'ABSTELL', 'a', 'Abstellraum an der Diele (B-09)', ['B-09']),
  ],
  contract: C3_WK_FL_DB,
  prior: 0.02,
  refs: ['C-H1', 'C-H8', 'C-S9', 'D-05', 'B-09'],
  source_de: 'Nutzer 13.11.2026 (Spange hinter den Aufenthaltsräumen auch im Eck-L-Feld; Matrix-Fall a-O-90-55x55, L-Feld 8,78 × 10,15 m)',
};
