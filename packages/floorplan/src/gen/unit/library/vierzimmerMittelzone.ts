import type { GRule, SizeSpec, UnitPattern } from '@/model';
import { C4_WK_DZ } from './contracts';
import { S, anchor, choice, room, split } from './dsl';

/**
 * Durchgesteckte 4-Zi-Wohnung im tiefen, schmalen Feld neben dem Treppenkern (Büroregel 11.11.2026: „je Fassade zwei
 * Räume nebeneinander, die Nebenräume in der unbelichteten Mittelzone“). Feld 7,4–9,4 m breit, 12,0–12,5 m tief
 * (Gebäudetiefe 13 m), Seiteneingang am Treppenpodest (Seite zum Kern, Eingang in Feldmitte bis kernseitig), Fassade vorn
 * (Tagseite S) und hinten (N), als Kopfwohnung zusätzlich an der Stirnseite. Rahmen des Musters: S = Tagseite, der
 * Eingang an der Wand W (der Rahmen spiegelt das Feld so), `along` = parallel zur Fassade.
 *
 * Gemeinsame Grammatik: vorn zwei Räume (Zimmer | Schlafen), hinten zwei Räume (Zimmer | Wohnküche), dazwischen die
 * unbelichtete Mittelzone mit Diele am Eingang (L-förmig mit Dielenarm), Flur, Bad, WC und Abstellraum. Die Wohnküche
 * (≥ 24,5 m² netto für 4 Zi) liegt hinten im tiefen Band (≈ 5,3–5,6 m); im flachen vorderen Band (≈ 3,8 m) wäre sie
 * > 5,8 m breit, das Feld müsste ≥ 8,3 m messen. Türen nach C4_WK_DZ: Diele zu beiden Zimmern an der Eingangswand, zur
 * Wohnküche (über den Dielenarm) und zum WC; Flur (offen zur Diele) zu Schlafen, Bad und Abstellraum.
 * Zwei Alternativen (Wahl durch die Suche, Absichten und Schachtkosten):
 *  - A: Mittelband quer über die ganze Breite (Tiefe 3,0–3,6 m), am Eingang verankert: Diele mit WC an der Kernwand |
 *    Flur | Nassspalte (Bad über Abstellraum). Das WC berührt den Schacht, wenn dieser noch im Mittelband liegt;
 *  - C: Spalten – Eingangsspalte (Zimmer | Diele mit WC | Zimmer, das hintere Zimmer fest 3,7 m tief, damit die Diele samt
 *    WC bis 8,6 m reicht und den Schacht hinter dem Mittelband berührt) und Nebenspalte (Schlafen | Flur und Nassspalte |
 *    Wohnküche). Schmalstes Feld ≈ 7,9 m (Eingangsspalte ≥ 3,3 m, Nebenspalte ≥ 4,6 m).
 */

const MID_H: SizeSpec = { min: 3.0, pref: 3.25, max: 3.6 };
/** WC-Breite an der Kernwand: lichte Fläche ≥ 2,0 m² (Mindestfläche), höchstens 3,8 m² (EV-WC-MAX). */
const WC_W: SizeSpec = { min: 1.5, pref: 1.5, max: 1.9 };

/**
 * Rest des Mittelbandes: das tiefe Band (≥ 4,7 m) trägt Zimmer | Wohnküche, das flache Zimmer | Schlafen – unabhängig davon,
 * ob es an der Tagseite S oder an der Rückseite liegt (Eingang in der vorderen oder hinteren Feldhälfte, Kern gespiegelt).
 */
function deepShallow(lhs: string): GRule[] {
  return [
    split(lhs, 'along', 'fixed', [['BACKA', S.rest(0)]], 'tiefes Band', ['C-S9'], { guard: 'box.h >= 4.7', id: `${lhs}:deep` }),
    split(lhs, 'along', 'fixed', [['FRONT', S.rest(0)]], 'flaches Band', ['D-05'], { guard: 'box.h < 4.7', id: `${lhs}:shallow` }),
  ];
}

/**
 * Alternative A (Mittelband): das Mittelband quer durch die Wohnung am Eingang verankert; Schacht in Reichweite der
 * Mittelzone → WC an der Kernwand an der Rückseite der Diele (Dielenarm daneben).
 */
function bandAlternative(): GRule[] {
  return [
    anchor('UA', 'entry', 'MIDA', S.rest(0), MID_H, ['RAA', 'RBA'], 'Mittelzone am Eingang, quer durch die Wohnung (C-H1, D-01)', ['C-H1', 'D-01', 'A-12']),
    ...deepShallow('RAA'),
    ...deepShallow('RBA'),
    split('MIDA', 'along', 'fixed', [['ENT', { min: 3.9, pref: 4.1, max: 5.0 }], ['FL', { min: 1.4, pref: 1.6, max: 2.4 }], ['WET', S.rest(2.0)]], 'Mittelzone: Diele (berührt beide Zimmer und die Wohnküche), Flur, Nassspalte', ['C-H1', 'C-H3', 'C-H8']),
    split('BACKA', 'along', 'fixed', [['Z2', { min: 2.9, pref: 3.0, max: 3.5 }], ['WK', S.rest(4.8)]], 'Hinten: Zimmer | Wohnküche (D-05)', ['C-S9', 'D-05']),
    split('FRONT', 'along', 'fixed', [['Z1', { min: 2.9, pref: 3.2, max: 4.0 }], ['SL', S.rest(3.9)]], 'Vorn: Zimmer | Schlafen (D-05)', ['D-05']),
  ];
}

/**
 * Alternative C (Spalten): Schacht hinter dem Mittelband (weiter als die Mittelzone reicht) → die Eingangsspalte
 * (Zimmer | Diele mit WC und Dielenarm | Zimmer) ist so tief, dass das WC den Schacht an der Kernwand berührt; die
 * Nebenspalte (Schlafen | Flur und Nassspalte | Wohnküche) hat das Mittelband nur dort. Die Diele berührt beide Zimmer, das
 * WC und – über den Dielenarm – die Wohnküche, der Flur Schlafen, Bad und Abstellraum.
 */
function columnAlternative(x: 'C'): GRule[] {
  // beide Zimmer der Eingangsspalte fest 3,6 m tief: die Diele (5,1 m) reicht an beiden Enden bis an die Schachtlage
  // (Kern vorn oder hinten, Feld gespiegelt); die Teilung der Nebenspalte fluchtet mit ihr (Wandfluchten)
  const z2: SizeSpec = { min: 3.6, pref: 3.6, max: 3.6 };
  const wcol: SizeSpec = { min: 2.8, pref: 3.3, max: 3.9 };
  return [
    split(`U${x}`, 'along', 'fixed', [[`WCOL${x}`, wcol], [`ECOL${x}`, S.rest(4.6)]], 'Eingangsspalte | Nebenspalte', ['C-H1']),
    split(`WCOL${x}`, 'across', 'mirrorable', [['Z1', z2], ['ENT', S.rest(3.6)], ['Z2', z2]], 'Eingangsspalte: Zimmer vorn, Diele mit WC in der Mitte, Zimmer hinten', ['C-H1', 'D-05']),
    split(`ECOL${x}`, 'across', 'mirrorable', [['SL', { min: 3.4, pref: 3.6, max: 4.8 }], [`EMID${x}`, { min: 2.6, pref: 3.0, max: 3.6 }], ['WK', S.rest(5.0)]], 'Nebenspalte: Schlafen vorn, Flur und Nassspalte, Wohnküche hinten (C-S9)', ['C-S9', 'D-05']),
    split(`EMID${x}`, 'along', 'fixed', [['FL', { min: 1.4, pref: 1.6, max: 2.4 }], ['WET', S.rest(2.0)]], 'Flur an der Diele, Nassspalte daneben', ['C-H3', 'C-H8']),
  ];
}

export const Z2_4ZI_MITTELZONE_A: UnitPattern = {
  id: 'Z2-4Zi-MITTELZONE-a',
  label_de: '4 Zi im tiefen Feld: je Fassade zwei Räume, Diele, Flur, Bad, WC und Abstellraum in der Mittelzone',
  family: 'DIELE_MITTELZONE',
  unitTypes: ['4Zi'],
  typologies: ['Zweispaenner', 'Dreispaenner', 'Vierspaenner', 'Einspaenner'],
  slotKinds: ['dual', 'head'],
  modes: ['standard', 'BF', 'R'],
  requires: "ctx.dual && (ctx.entrySide == 'W' || ctx.entrySide == 'E') && ctx.width < 9.4 && ctx.depth >= 12 && ctx.depth <= 12.5",
  axiom: 'U',
  rules: [
    choice('U', [['UA', 0], ['UC', 0]], 'Mittelband oder Spalten – je nach Lage von Eingang und Schacht'),
    ...bandAlternative(),
    ...columnAlternative('C'),
    split('ENT', 'across', 'mirrorable', [['D', S.rest(1.5)], ['NP', { min: 1.5, pref: 1.6, max: 1.9 }]], 'Diele am Eingang, Dielenarm und WC an der Kernwand (Schacht)', ['C-H1', 'C-H9']),
    split('NP', 'along', 'fixed', [['WC', WC_W], ['DA', S.rest(1.0)]], 'WC an der Kernwand, Dielenarm zu Zimmer und Wohnküche', ['C-H9', 'C-H1']),
    split('WET', 'across', 'fixed', [['BA', S.rest(1.8)], ['AB', { min: 1.0, pref: 1.1, max: 1.6 }]], 'Bad und Abstellraum am Flur (C-H8, B-09)', ['C-H8', 'B-09']),
    room('D', 'DIELE', 'd', 'Diele am Eingang', ['C-H1']),
    room('DA', 'DIELE', 'd', 'Dielenarm zur Wohnküche (L-förmige Diele)', ['C-H1']),
    room('FL', 'FLUR', 'fl', 'Flur in der Mittelzone zu allen Zimmern', ['C-H3']),
    room('WC', 'WC', 'wc', 'separates WC an der Diele (C-H9)', ['C-H9']),
    room('BA', 'BAD', 'b', 'Bad am Flur (C-H8)', ['C-H8']),
    room('AB', 'ABSTELL', 'a', 'Abstellraum am Flur (B-09)', ['B-09']),
    room('WK', 'WOHNKUECHE', 'k+e+w', 'Wohnküche an der Fassade', ['C-S9']),
    room('SL', 'SCHLAFEN', 's', 'Schlafen an der Vorderseite', ['D-05']),
    room('Z1', 'ZIMMER', 'z1', 'Zimmer an der Vorderseite'),
    room('Z2', 'ZIMMER', 'z2', 'Zimmer an der Rückseite'),
  ],
  contract: C4_WK_DZ,
  prior: 0.02,
  refs: ['C-H1', 'C-H3', 'C-H8', 'C-H9', 'C-S9', 'D-05'],
  source_de: 'Büroregel 11.11.2026 (tiefes Mittelfeld: zwei Räume je Fassade, Nebenräume in der unbelichteten Mittelzone)',
};
