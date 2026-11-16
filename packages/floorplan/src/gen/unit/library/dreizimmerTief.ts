import type { SizeSpec, UnitPattern } from '@/model';
import { C3_WK, C3_WK_FL_DB } from './contracts';
import { S, anchor, choice, room, split, voidRule } from './dsl';

/**
 * 3 Zi in den tiefen Feldern der geraden Abschnitte bei 14 m Gebäudetiefe (Prüfstand Ecksituationen 13.11.2026, Fall
 * d-O-90-70x70-t14, Blöcke ohne Knick): Felder von 12,5–13,6 m Tiefe zwischen Fassade vorn und hinten (seit 16.11.2026 ab
 * 12,0 m, Leipziger 1, s. Z2_3ZI_TIEF_A). Die Zonensuche
 * füllte die ganze Tiefe mit einer 37-m²-Wohnküche (Fenster nur an einer 4,4 m langen Fassade → LBO-FENSTER) und zog die
 * Diele als 0,45–0,58 m schmalen Streifen durch die Wohnung (EV-PASSAGE). Hier liegen die Nebenräume (Diele, Bad,
 * Abstellraum) in der unbelichteten Mittelzone (Büroregel 11.11.2026), die Aufenthaltsräume bleiben ≤ 6 m tief.
 * Rahmen wie Z2-4Zi-TIEF_SCHMAL-a: S = Tagseite, Eingang an der Wand W (Treppenpodest), `along` = parallel zur Fassade.
 * Tür-Topologie C3_WK: die Diele berührt Wohnküche, Schlafen, Zimmer, Bad und Abstellraum.
 */

const MID_H: SizeSpec = { min: 2.6, pref: 3.0, max: 3.6 };
/** Kerbe des Längskerns im L-Feld (Treppe + Aufzug längs: 3,125 m, an der Tagfassade) */
const NOTCH_W: SizeSpec = { min: 2.9, pref: 3.125, max: 3.4 };

/**
 * Durchgesteckte 3 Zi im 6,5–7,6 m breiten, 12,0–13,6 m tiefen Feld neben dem Treppenkern: Mittelzone am Eingang
 * (Diele | Bad über Abstellraum), davor und dahinter je ein Band; ein Band trägt die Wohnküche über die volle Breite, das
 * andere Zimmer | Schlafen (welches vorn liegt, entscheidet die Lage des Eingangs, Wahl durch die Suche).
 * Ab 12,0 m (bis 15.11.2026 ab 12,5 m): Leipziger 1, Zweispänner-Kopf 6,9 × 12,3 m – ohne das Muster plante die Zonen-Suche
 * eine 3 m breite Mittelzone mit Diele 12,9 m² und einem 6,5-m²-Abstellraum an der Giebelfassade (Nutzer 15.11.2026:
 * Diele ≤ 12 m²); mit dem Muster Diele ≈ 11 m² (gemessen 16.11.2026). Im Nachbarblock B3 (gleicher Kopf, Bad an der
 * Giebelwand, deshalb Tageslichtbad mit eigenem Schacht) gewann trotz des Musters die Zonen-Suche (Diele 12,9 m²): der
 * Schachtplan „Schacht am Bad“ fiel weg, weil die Suche das Bad vom neuen Schacht wegschob und der Nachbar seinen Schacht
 * in die Ecke zwischen Diele und Zimmer bekam (behoben in engine/constraints seatInteriorShaft – nur ein Tageslichtbad,
 * höchstens einen Rasterschritt neben dem Schacht – und gen/pipeline: ist jedes Geschoss des Schachtplans unbrauchbar,
 * wird er einmal wiederholt, die anderen Wohnungen behalten ihre Schächte; Goldens unverändert; Tests
 * dreizimmerTief.test.ts, engine/constraints.shaft.test.ts und test/integration/leipziger1Kopf.test.ts).
 */
export const Z2_3ZI_TIEF_A: UnitPattern = {
  id: 'Z2-3Zi-TIEF-a',
  label_de: '3 Zi im sehr tiefen Feld, durchgesteckt: Wohnküche und Zimmer | Schlafen je an einer Fassade, Diele, Bad und Abstellraum in der Mittelzone',
  family: 'DIELE_MITTELZONE',
  unitTypes: ['3Zi'],
  typologies: ['Zweispaenner', 'Dreispaenner', 'Vierspaenner', 'Einspaenner'],
  slotKinds: ['dual'],
  modes: ['standard', 'BF', 'R'],
  requires: "ctx.dual && (ctx.entrySide == 'W' || ctx.entrySide == 'E') && ctx.width >= 6.5 && ctx.width <= 7.6 && ctx.depth >= 12.0 && ctx.depth <= 13.6",
  axiom: 'U',
  rules: [
    choice('U', [['UA', 0], ['UB', 0]], 'Wohnküchenband auf der ersten oder zweiten Seite der Mittelzone'),
    anchor('UA', 'entry', 'MID', S.rest(0), MID_H, ['RAW', 'RAS'], 'Mittelzone am Eingang, quer durch die Wohnung (C-H1, D-01)', ['C-H1', 'D-01', 'A-12']),
    anchor('UB', 'entry', 'MID', S.rest(0), MID_H, ['RBS', 'RBW'], 'Mittelzone am Eingang, quer durch die Wohnung (C-H1, D-01)', ['C-H1', 'D-01', 'A-12']),
    choice('RAW', [['WK', 0]], 'Wohnküche über die volle Breite'),
    choice('RBW', [['WK', 0]], 'Wohnküche über die volle Breite'),
    choice('RAS', [['NB', 0]], 'Band Zimmer | Schlafen'),
    choice('RBS', [['NB', 0]], 'Band Zimmer | Schlafen'),
    split('NB', 'along', 'fixed', [['Z1', { min: 2.6, pref: 2.9, max: 3.4 }], ['SL', S.rest(3.2)]], 'Zimmer an der Diele | Schlafen (D-05)', ['D-05']),
    split('MID', 'along', 'fixed', [['D', { min: 3.6, pref: 4.0, max: 4.8 }], ['WET', S.rest(2.4)]], 'Mittelzone: Diele am Eingang (berührt Wohnküche und beide Zimmer), Nasszeile', ['C-H1', 'C-H8']),
    split('WET', 'across', 'fixed', [['BA', { min: 1.9, pref: 2.1, max: 3.0 }], ['AB', S.rest(1.0)]], 'Bad über Abstellraum an der Diele (C-H8, B-09)', ['C-H8', 'B-09']),
    room('D', 'DIELE', 'd', 'Diele am Eingang', ['C-H1']),
    room('WK', 'WOHNKUECHE', 'k+e+w', 'Wohnküche an der Fassade', ['C-S9']),
    room('SL', 'SCHLAFEN', 's', 'Schlafen an der Fassade', ['D-05']),
    room('Z1', 'ZIMMER', 'z1', 'Zimmer an der Fassade'),
    room('BA', 'BAD', 'b', 'Bad an der Diele (C-H8)', ['C-H8']),
    room('AB', 'ABSTELL', 'a', 'Abstellraum an der Diele (B-09)', ['B-09']),
  ],
  contract: C3_WK,
  prior: 0.02,
  refs: ['C-H1', 'C-H8', 'C-S9', 'D-05', 'B-09'],
  source_de: 'Prüfstand Ecksituationen 13.11.2026 (3 Zi im 6,5–7,6 m breiten, 12,5–13,6 m tiefen Feld bei 14 m Gebäudetiefe; Büroregel 11.11.2026: Nebenräume in der unbelichteten Mittelzone); ab 12,0 m Tiefe seit 16.11.2026 (Leipziger 1, Zweispänner-Kopf 6,9 × 12,3 m)',
};

/**
 * 3 Zi im L-Feld am Längskern (Feldart Ll, 8,6–9,3 × 12,5–13,6 m): die Kerbe des Kerns liegt an der Tagfassade (3,125 m ×
 * ≈ 8,9 m), der Eingang an ihrer Flanke. Musterrahmen: Kerbe unten links, Tagfassade S neben der Kerbe (≈ 6 m), Rückfassade
 * N über die volle Breite (≈ 9 m), die Wand E gegenüber der Kerbe ist blind (Giebel/Brandwand).
 *  - Tagband (Tiefe ≤ 4,65 m, damit die Mittelzone den Eingang berührt): Kerbe | Wohnküche an der Tagfassade;
 *  - linke Spalte über der Kerbe: Zimmer an der Rückfassade (3,125 m breit);
 *  - rechte Spalte: Mittelzone (unbelichtet) mit Diele am Eingang und Bad über Abstellraum, darüber an der Rückfassade
 *    ein Flur (≥ 1,1 m, offen zur Diele) zwischen Zimmer und Schlafen, Schlafen daneben.
 * Warum der Flur: das Rückband ist durch die Kerbe ≈ 4,4 m tief; Zimmer (≤ 17 m²) und Schlafen (≤ 21 m²) füllen
 * zusammen nur ≈ 8,8 m der 9,15 m Breite, und ein Zimmer neben der Kerbe braucht 1,125 m Türkontakt zur Diele
 * (Zimmer ≥ 4,25 m → über der Höchstfläche). Als Flur (nicht Dielenarm), weil die Diele sonst über
 * max(1,5 × Richtwert, 0,6 × Wohnküche) läge (Entwurfsflag „Diele zu groß“). Gemessen am Fall d-O-90-70x70-t14 (13.11.2026).
 */
export const Z2_3ZI_TIEF_LL_A: UnitPattern = {
  id: 'Z2-3Zi-TIEF_LL-a',
  label_de: '3 Zi im L-Feld am Längskern bei 14 m Tiefe: Wohnküche an der Tagfassade neben der Kerbe, Diele, Bad und Abstellraum in der Mittelzone, Zimmer und Schlafen an der Rückfassade beiderseits eines Flurs zur Rückfassade',
  family: 'DIELE_MITTELZONE',
  unitTypes: ['3Zi'],
  typologies: ['Zweispaenner', 'Dreispaenner', 'Vierspaenner', 'Einspaenner'],
  slotKinds: ['L'],
  modes: ['standard', 'BF', 'R'],
  requires: "ctx.kind == 'L' && ctx.voids == 1 && ctx.entrySide == 'W' && ctx.width >= 8.6 && ctx.width <= 9.3 && ctx.depth >= 12.5 && ctx.depth <= 13.6",
  axiom: 'U',
  rules: [
    split('U', 'across', 'fixed', [['DAY', { min: 4.0, pref: 4.5, max: 4.65 }], ['LOW', S.rest(8.0)]], 'Tagband neben der Kerbe (Tiefe so, dass die Mittelzone den Eingang berührt), darüber Mittelzone und Rückband', ['C-H1', 'C-S9']),
    split('DAY', 'along', 'fixed', [['VD', NOTCH_W], ['WK', S.rest(4.0)]], 'Kerbe des Längskerns | Wohnküche an der Tagfassade', ['C-S9']),
    split('LOW', 'along', 'fixed', [['LC', NOTCH_W], ['RC', S.rest(4.8)]], 'Spalte über der Kerbe | Spalte mit Mittelzone und Schlafen', ['A-12']),
    split('LC', 'across', 'fixed', [['VM', S.rest(3.4)], ['Z1', { min: 4.0, pref: 4.425, max: 4.8 }]], 'Kerbe | Zimmer an der Rückfassade', ['D-05']),
    split('RC', 'across', 'fixed', [['MIDM', S.rest(3.4)], ['BR', { min: 4.0, pref: 4.425, max: 4.8 }]], 'Mittelzone mit Diele und Nasszeile | Rückband mit Dielenarm und Schlafen', ['C-H1', 'A-12']),
    split('MIDM', 'along', 'fixed', [['D', { min: 2.6, pref: 3.2, max: 3.8 }], ['WET', S.rest(2.4)]], 'Diele am Eingang, Nasszeile', ['C-H1', 'C-H8']),
    split('WET', 'across', 'fixed', [['BA', { min: 1.9, pref: 2.1, max: 2.4 }], ['AB', S.rest(1.0)]], 'Bad über Abstellraum an der Diele (C-H8, B-09)', ['C-H8', 'B-09']),
    split('BR', 'along', 'fixed', [['FL', S.rest(1.1)], ['SL', { min: 3.6, pref: 4.6, max: 4.85 }]], 'Flur zur Rückfassade (Türen zu Zimmer und Schlafen, Fenster am Flurende) | Schlafen (D-05)', ['C-H1', 'D-05']),
    voidRule('VD'),
    voidRule('VM'),
    room('D', 'DIELE', 'd', 'Diele am Eingang', ['C-H1']),
    room('FL', 'FLUR', 'fl', 'Flur zwischen Zimmer und Schlafen, offen zur Diele', ['C-H1']),
    room('WK', 'WOHNKUECHE', 'k+e+w', 'Wohnküche an der Tagfassade', ['C-S9']),
    room('SL', 'SCHLAFEN', 's', 'Schlafen an der Rückfassade', ['D-05']),
    room('Z1', 'ZIMMER', 'z1', 'Zimmer an der Rückfassade über der Kerbe'),
    room('BA', 'BAD', 'b', 'Bad an der Diele (C-H8)', ['C-H8']),
    room('AB', 'ABSTELL', 'a', 'Abstellraum an der Diele (B-09)', ['B-09']),
  ],
  contract: C3_WK_FL_DB,
  prior: 0.02,
  refs: ['C-H1', 'C-H8', 'C-S9', 'D-05', 'B-09'],
  source_de: 'Prüfstand Ecksituationen 13.11.2026 (3 Zi im L-Feld am Längskern, 9,15 × 13,3 m bei 14 m Gebäudetiefe; Büroregel 11.11.2026: Nebenräume in der unbelichteten Mittelzone)',
};

export const DREIZIMMER_TIEF_PATTERNS: readonly UnitPattern[] = [Z2_3ZI_TIEF_A, Z2_3ZI_TIEF_LL_A];
