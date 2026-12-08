import type { SizeSpec, UnitPattern } from '@/model';
import { C4_WK_DZ } from './contracts';
import { S, anchor, choice, room, split } from './dsl';

/**
 * Durchgesteckte 4-Zi-Wohnung im sehr tiefen, schmalen Feld neben dem Treppenkern (Gebäudetiefe 14 m: Feld 6,3–7,6 m
 * breit, 12,5–13,6 m tief; Prüfstand Ecksituationen 13.11.2026, gerade Abschnitte von O-Blöcken mit 14 m Tiefe).
 * Z2-4Zi-MITTELZONE-a deckt nur 12,0–12,5 m Tiefe und braucht im Mittelband ≥ 7,3 m Breite (Diele 3,9 | Flur | Nasszeile);
 * die Eingangs-/Nebenspalten ihrer Alternative C brauchen ≥ 7,9 m. Hier ein schlankeres Mittelband für 6,3–7,6 m.
 * Rahmen des Musters wie dort: S = Tagseite, der Eingang an der Wand W, `along` = parallel zur Fassade; die Wand
 * gegenüber dem Eingang ist blind (Brand-/Giebelwand), belichtet wird nur vorn und hinten.
 *
 * Zonenaufbau (quer zur Tiefe, von der Fassade): Band mit zwei Räumen | Mittelzone am Eingang | Band mit zwei Räumen.
 *  - Mittelzone (Tiefe 3,0–3,6 m, am Eingang verankert, unbelichtet): Diele am Eingang mit WC an der Kernwand und
 *    Dielenarm (L-förmig), Flur, Nasszeile (Bad über Abstellraum);
 *  - ein Band trägt Zimmer | Wohnküche (Wohnküche ≥ 20 m² brutto-netto, Seitenverhältnis ≤ 1,8), das andere Zimmer |
 *    Schlafen; welches vorn liegt, entscheidet die Lage des Eingangs (Wahl durch die Suche);
 *  - Türen nach C4_WK_DZ: Diele zu beiden Zimmern an der Eingangswand, zur Wohnküche (über den Dielenarm) und zum WC;
 *    Flur (offen zur Diele) zu Schlafen, Bad und Abstellraum.
 * Der Schacht liegt je nach Nachbarfeld bis über 3 m neben dem Eingang; das WC rückt per Spiegelung an die Schachtseite,
 * erreicht er das Mittelband nicht, bleibt die Schachtnähe eine Kostengröße (Bad/WC mit eigenem Schacht, C-H8).
 */

const MID_H: SizeSpec = { min: 3.0, pref: 3.3, max: 3.6 };
const WC_W: SizeSpec = { min: 1.5, pref: 1.5, max: 1.9 };

export const Z2_4ZI_TIEF_SCHMAL_A: UnitPattern = {
  id: 'Z2-4Zi-TIEF_SCHMAL-a',
  label_de: '4 Zi im sehr tiefen, schmalen Feld: je Fassade zwei Räume, Diele, Flur, Bad, WC und Abstellraum in der Mittelzone',
  family: 'DIELE_MITTELZONE',
  unitTypes: ['4Zi'],
  typologies: ['Zweispaenner', 'Dreispaenner', 'Vierspaenner', 'Einspaenner'],
  slotKinds: ['dual'],
  modes: ['standard', 'BF', 'R'],
  requires: "ctx.dual && (ctx.entrySide == 'W' || ctx.entrySide == 'E') && ctx.width >= 6.85 && ctx.width <= 7.6 && ctx.depth >= 12.5 && ctx.depth <= 13.6",
  axiom: 'U',
  rules: [
    choice('U', [['UA', 0], ['UB', 0]], 'Wohnküchenband auf der ersten oder zweiten Seite der Mittelzone'),
    anchor('UA', 'entry', 'MID', S.rest(0), MID_H, ['RAW', 'RAS'], 'Mittelzone am Eingang, quer durch die Wohnung (C-H1, D-01)', ['C-H1', 'D-01', 'A-12']),
    anchor('UB', 'entry', 'MID', S.rest(0), MID_H, ['RBS', 'RBW'], 'Mittelzone am Eingang, quer durch die Wohnung (C-H1, D-01)', ['C-H1', 'D-01', 'A-12']),
    choice('RAW', [['BWK', 0]], 'Band Zimmer | Wohnküche'),
    choice('RBW', [['BWK', 0]], 'Band Zimmer | Wohnküche'),
    choice('RAS', [['BSZ', 0]], 'Band Zimmer | Schlafen'),
    choice('RBS', [['BSZ', 0]], 'Band Zimmer | Schlafen'),
    split('BWK', 'along', 'fixed', [['Z2', { min: 2.6, pref: 2.7, max: 3.4 }], ['WK', S.rest(3.6)]], 'Zimmer | Wohnküche (C-S9, D-05)', ['C-S9', 'D-05']),
    split('BSZ', 'along', 'fixed', [['Z1', { min: 2.6, pref: 2.9, max: 3.6 }], ['SL', S.rest(3.4)]], 'Zimmer | Schlafen (D-05)', ['D-05']),
    split('MID', 'along', 'fixed', [['ENT', { min: 3.4, pref: 3.6, max: 4.4 }], ['FL', { min: 1.1, pref: 1.2, max: 1.8 }], ['WET', S.rest(1.8)]], 'Mittelzone: Diele (berührt beide Zimmer und die Wohnküche), Flur, Nasszeile', ['C-H1', 'C-H3', 'C-H8']),
    split('ENT', 'across', 'mirrorable', [['D', S.rest(1.5)], ['NP', { min: 1.5, pref: 1.6, max: 1.9 }]], 'Diele am Eingang, Dielenarm und WC an der Kernwand (Schacht)', ['C-H1', 'C-H9']),
    split('NP', 'along', 'fixed', [['WC', WC_W], ['DA', S.rest(1.0)]], 'WC an der Kernwand, Dielenarm zu Zimmer und Wohnküche', ['C-H9', 'C-H1']),
    split('WET', 'across', 'mirrorable', [['BA', S.rest(1.8)], ['AB', { min: 1.0, pref: 1.1, max: 1.6 }]], 'Bad und Abstellraum am Flur, der Abstellraum wahlweise am Flurende (EV-FLUR-STICH; C-H8, B-09)', ['C-H8', 'B-09']),
    room('D', 'DIELE', 'd', 'Diele am Eingang', ['C-H1']),
    room('DA', 'DIELE', 'd', 'Dielenarm zur Wohnküche (L-förmige Diele)', ['C-H1']),
    room('FL', 'FLUR', 'fl', 'Flur in der Mittelzone zu allen Zimmern', ['C-H3']),
    room('WC', 'WC', 'wc', 'separates WC an der Diele (C-H9)', ['C-H9']),
    room('BA', 'BAD', 'b', 'Bad am Flur (C-H8)', ['C-H8']),
    room('AB', 'ABSTELL', 'a', 'Abstellraum am Flur (B-09)', ['B-09']),
    room('WK', 'WOHNKUECHE', 'k+e+w', 'Wohnküche an der Fassade', ['C-S9']),
    room('SL', 'SCHLAFEN', 's', 'Schlafen an der Fassade', ['D-05']),
    room('Z1', 'ZIMMER', 'z1', 'Zimmer an der Fassade'),
    room('Z2', 'ZIMMER', 'z2', 'Zimmer an der Fassade'),
  ],
  contract: C4_WK_DZ,
  prior: 0.02,
  refs: ['C-H1', 'C-H3', 'C-H8', 'C-H9', 'C-S9', 'D-05'],
  source_de: 'Prüfstand Ecksituationen 13.11.2026 (4 Zi im 6,3–7,6 m breiten, 12,5–13,6 m tiefen Feld bei 14 m Gebäudetiefe; Büroregel 11.11.2026: Nebenräume in der unbelichteten Mittelzone)',
};
