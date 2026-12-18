import type { SizeSpec, UnitPattern } from '@/model';
import { C3_WK, C3_WK_FL_DB } from './contracts';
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

/**
 * 3 Zi im L-Feld um die Kernecke, Eingang an der Innenecke (Nutzer 18.12.2026, Neustadt Abschnitt 5 oben – 3-Zi-Ecke mit 23,8 m²
 * Diele bis zur Fassade: „Eingangstür an die rechte Wand, Wohnküche über gesamte Tiefe und Flurende nicht bis zur Fassade führen.“
 * „Verkehrsfläche immer so gering wie möglich, Wohnküche immer so groß wie möglich. Flure nie bis zur Fassade führen“).
 *
 * Musterrahmen: S = Tagfassade über die ganze Breite, E = Stirnfassade; die Kerbe (Kern) liegt links hinten, der Eingang an ihrer
 * rechten Flanke (Innenecke des L). Zonen:
 *  - Spalte vor dem Kern: Wohnküche von der Fassade bis an den Kern (ganze Tiefe);
 *  - rechts davon vorn: Schlafen | Zimmer an der Tagfassade (Zimmer an der Ecke zur Stirnfassade);
 *  - rechts davon hinten: Diele am Eingang neben der Kerbe | Dielenarm bis vor das Zimmer mit dem Bad dahinter | Abstellraum an
 *    der Stirnseite – der Dielenarm endet am Abstellraum, nicht an der Fassade.
 * Türen nach C3_WK: alle Räume an der Diele.
 */
export const EK_3ZI_L_INNEN_A: UnitPattern = {
  id: 'EK-3Zi-L_INNEN-a',
  label_de: '3 Zi im L um die Kernecke: Wohnküche über die ganze Tiefe vor dem Kern, Eingang an der Innenecke, kurze Diele zu Schlafen, Zimmer, Bad und Abstellraum',
  family: 'DIELE_MITTELZONE',
  unitTypes: ['3Zi'],
  typologies: [],
  slotKinds: ['L'],
  modes: ['standard', 'BF', 'R'],
  requires: "ctx.kind == 'L' && ctx.voids == 1 && ctx.width >= 10.5 && ctx.width <= 14.5 && ctx.depth >= 6.25 && ctx.depth <= 9.5",
  axiom: 'U',
  rules: [
    split('U', 'along', 'mirrorable', [['LC', { min: 3.6, pref: 5.0, max: 6.6 }], ['RC', S.rest(5.5)]], 'Wohnküche über die ganze Tiefe vor dem Kern | Schlafräume und Diele', ['C-S9', 'C-H1']),
    split('LC', 'across', 'fixed', [['WK', S.rest(4.0)], ['VN', { min: 1.2, pref: 2.25, max: 3.6 }]], 'Wohnküche von der Fassade bis an den Kern | Kerbe', ['C-S9']),
    split('RC', 'across', 'fixed', [['F', { min: 3.4, pref: 3.9, max: 4.6 }], ['B', S.rest(2.9)]], 'Schlafräume an der Tagfassade | Diele und Nebenräume dahinter', ['C-H1', 'D-05']),
    split('F', 'along', 'mirrorable', [['SL', { min: 2.875, pref: 3.4, max: 4.2 }], ['Z1', S.rest(2.75)]], 'Schlafen und Zimmer an der Tagfassade', ['D-05']),
    split('B', 'along', 'fixed', [['DC', { min: 1.375, pref: 1.625, max: 2.25 }], ['BM', S.rest(2.2)], ['AB', { min: 0.9, pref: 1.5, max: 2.25 }]], 'Diele am Eingang neben der Kerbe | Dielenarm mit Bad | Abstellraum am Ende des Arms (B-09)', ['C-H1', 'B-09']),
    split('BM', 'across', 'fixed', [['DH', { min: 1.125, pref: 1.25, max: 1.5 }], ['BA', S.rest(1.875)]], 'Dielenarm vor den Schlafräumen | Bad dahinter (C-H8)', ['C-H1', 'C-H8']),
    voidRule('VN'),
    room('DC', 'DIELE', 'd', 'Diele am Eingang an der Innenecke', ['C-H1']),
    room('DH', 'DIELE', 'd', 'Dielenarm bis vor das Zimmer (endet innen)', ['C-H1']),
    room('WK', 'WOHNKUECHE', 'k+e+w', 'Wohnküche über die ganze Tiefe', ['C-S9']),
    room('SL', 'SCHLAFEN', 's', 'Schlafen an der Tagfassade', ['D-05']),
    room('Z1', 'ZIMMER', 'z1', 'Zimmer an der Tagfassade'),
    room('BA', 'BAD', 'b', 'Bad hinter dem Dielenarm (C-H8)', ['C-H8']),
    room('AB', 'ABSTELL', 'a', 'Abstellraum am Ende des Dielenarms (B-09)', ['B-09']),
  ],
  contract: C3_WK,
  prior: 0.02,
  refs: ['C-H1', 'C-H8', 'C-S9', 'D-05', 'B-09'],
  source_de: 'Nutzer 18.12.2026 (Neustadt Abschnitt 5, 3-Zi-L um die Kernecke 12,5 × 8,2 m: Eingang an der Innenecke, Wohnküche über die ganze Tiefe, Flur endet innen)',
};

/**
 * Staffelgeschoss über EK-3Zi-L_INNEN-a (Nutzer 18.12.2026, Neustadt Abschnitt 5: „3 Zimmer, nicht 2“): das Feld ist um die
 * Staffelung 1,5 m flacher (6,65 statt 8,15 m), die Schlafräume passen nicht mehr nebeneinander an die Tagfassade. Wohnküche wie
 * darunter vor dem Kern über die ganze Tiefe; Zimmer an der Tagfassade neben der kurzen Diele, Schlafen in der Ecke über die
 * Breite bis zum Bad; das Bad an der Wand zum Nachbarn am Schacht des Bads darunter (Schacht folgt dem Bad im Regelgeschoss);
 * ein kleiner Abstellraum neben dem Dielenarm. Die Diele endet innen vor Schlafen und Bad.
 */
export const EK_3ZI_L_STAFFEL_A: UnitPattern = {
  id: 'EK-3Zi-L_STAFFEL-a',
  label_de: '3 Zi im flachen L um die Kernecke (Staffelgeschoss): Wohnküche vor dem Kern, Zimmer an der Fassade, Schlafen in der Ecke, Bad am Schacht',
  family: 'DIELE_MITTELZONE',
  unitTypes: ['3Zi'],
  typologies: [],
  slotKinds: ['L'],
  modes: ['standard', 'BF', 'R'],
  requires: "ctx.kind == 'L' && ctx.voids == 1 && ctx.width >= 10.5 && ctx.width <= 14.5 && ctx.depth >= 6.0 && ctx.depth <= 7.5",
  axiom: 'U',
  rules: [
    split('U', 'along', 'mirrorable', [['LC', { min: 3.6, pref: 5.0, max: 6.6 }], ['RC', S.rest(5.75)]], 'Wohnküche vor dem Kern | Zimmer, Diele, Schlafen und Bad', ['C-S9', 'C-H1']),
    split('LC', 'across', 'fixed', [['WK', S.rest(3.5)], ['VN', { min: 1.2, pref: 2.25, max: 3.6 }]], 'Wohnküche von der Fassade bis an den Kern | Kerbe', ['C-S9']),
    split('RC', 'along', 'fixed', [['M', { min: 3.0, pref: 3.25, max: 3.6 }], ['T', S.rest(2.75)]], 'Zimmer und Diele neben der Wohnküche | Schlafen und Bad dahinter', ['C-H1', 'D-05']),
    split('M', 'across', 'fixed', [['Z1', { min: 2.875, pref: 3.25, max: 3.5 }], ['MD', S.rest(2.9)]], 'Zimmer an der Tagfassade | Diele', ['D-05']),
    split('MD', 'along', 'fixed', [['DB', { min: 1.25, pref: 1.5, max: 1.75 }], ['MU', S.rest(1.25)]], 'Diele am Eingang | Dielenarm mit Abstellraum', ['C-H1']),
    split('MU', 'across', 'fixed', [['DA', S.rest(1.4)], ['AB', { min: 0.75, pref: 0.9, max: 1.0 }]], 'Dielenarm vor Schlafen und Bad | Abstellraum (B-09)', ['C-H1', 'B-09']),
    split('T', 'across', 'fixed', [['SL', S.rest(3.6)], ['BA', { min: 1.9, pref: 2.0, max: 2.4 }]], 'Schlafen in der Ecke | Bad am Schacht (C-H8)', ['D-05', 'C-H8']),
    voidRule('VN'),
    room('DB', 'DIELE', 'd', 'Diele am Eingang an der Innenecke', ['C-H1']),
    room('DA', 'DIELE', 'd', 'Dielenarm bis vor Schlafen und Bad (endet innen)', ['C-H1']),
    room('WK', 'WOHNKUECHE', 'k+e+w', 'Wohnküche über die ganze Tiefe', ['C-S9']),
    room('Z1', 'ZIMMER', 'z1', 'Zimmer an der Tagfassade'),
    room('SL', 'SCHLAFEN', 's', 'Schlafen in der Ecke', ['D-05']),
    room('BA', 'BAD', 'b', 'Bad am Schacht des Bads darunter (C-H8)', ['C-H8']),
    room('AB', 'ABSTELL', 'a', 'Abstellraum neben dem Dielenarm (B-09)', ['B-09']),
  ],
  contract: C3_WK,
  prior: 0.02,
  refs: ['C-H1', 'C-H8', 'C-S9', 'D-05', 'B-09'],
  source_de: 'Nutzer 18.12.2026 (Neustadt Abschnitt 5, Staffelgeschoss über der 3-Zi-Ecke: „3 Zimmer, nicht 2“)',
};
