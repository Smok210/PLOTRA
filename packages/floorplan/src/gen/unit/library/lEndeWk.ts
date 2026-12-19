import type { SizeSpec, UnitPattern } from '@/model';
import { C3_WK_GIEBELFLUR, C3_WK_GIEBELFLUR_A, C4_WK_AZ } from './contracts';
import { S, room, split, voidRule } from './dsl';

/**
 * 3 Zi Dreispänner-L-Endwohnung mit der Wohnküche als Verteiler (Nutzer 18.12.2026: „lange, schmale, innenliegende Flure
 * vermeiden (bei allen Wohnungen)“ → „Ja, Muster mit Wohnküche an der Rückfassade bauen“). Im 12,5-m-Dreispänner liegt die
 * Wohnungstür am Podest hinter dem vorderen Band; die Zonen-Suche führte die Diele von dort 7 m bis an den Giebel.
 *
 * Musterrahmen (gemessen 18.12.2026): S = Tagseite, die Kerbe (Mittelwohnung) liegt unten links an der Tagseite, das Band
 * an der Rückfassade N läuft über die ganze Breite, Eingang an der Wand W (Podest) an der Kerbe, der Giebel E über die
 * ganze Tiefe.
 *  - linke Spalte über der Kerbe: an der Kerbe eine kurze Diele, das Bad und die Küchennische der Wohnküche bis an die
 *    Giebelspalte (Bad und Küche am selben Schacht), die Wohnküche an der Rückfassade;
 *  - Giebelspalte: Schlafen an der Tagseite, ein kurzer Querflur an der Küchennische, Zimmer an der Rückfassade.
 * Türen nach C3_WK_GIEBELFLUR (Vorlagenvariante 'wohnflur': das Bad bleibt an der Diele): Diele zu Wohnküche und Bad, von
 * der Wohnküche der Flur, Zimmer und Schlafen am Flur (Schlafräume bleiben Endräume, C-H3 Wohnflur).
 */

const LEFT_W: SizeSpec = { min: 4.5, pref: 6.0, max: 7.5 };
const BAND: SizeSpec = { min: 4.5, pref: 6.0, max: 7.0 };
const REAR: SizeSpec = { min: 1.75, pref: 2.0, max: 2.5 };
const DIELE_W: SizeSpec = { min: 1.5, pref: 1.75, max: 2.25 };
const BAD_W: SizeSpec = { min: 1.875, pref: 2.25, max: 2.75 };
const Z1_D: SizeSpec = { min: 3.5, pref: 4.25, max: 4.5 };
const FL_D: SizeSpec = { min: 1.25, pref: 1.375, max: 1.625 };

export const Z3_3ZI_ENDE_WK: UnitPattern = {
  id: 'Z3-3Zi-ENDE-WK',
  label_de:
    '3 Zi Dreispänner-L-Endwohnung: kurze Diele am Podest mit Bad, Wohnküche als Verteiler, kurzer Querflur zu Zimmer und Schlafen am Giebel',
  family: 'KOPF',
  unitTypes: ['3Zi'],
  // Zweispänner: Staffelgeschoss über dem Dreispänner (zwei Wohnungen am selben Kern)
  typologies: ['Dreispaenner', 'Vierspaenner', 'Zweispaenner'],
  slotKinds: ['L'],
  modes: ['standard', 'R'],
  requires:
    "ctx.kind == 'L' && ctx.voids == 1 && ctx.entrySide == 'W' && ctx.width >= 8.5 && ctx.width <= 11.0 && ctx.depth >= 10.0 && ctx.depth <= 12.75",
  axiom: 'U',
  rules: [
    split(
      'U',
      'along',
      'fixed',
      [
        ['LEFT', LEFT_W],
        ['GAB', S.rest(3.25)],
      ],
      'Spalte neben der Kerbe | Giebelspalte über die ganze Tiefe',
      ['C-H1'],
    ),
    split(
      'LEFT',
      'across',
      'fixed',
      [
        ['VN', S.rest(3.0)],
        ['LF', BAND],
      ],
      'Kerbe (Mittelwohnung) an der Tagseite, dahinter das Band an der Rückfassade',
      ['C-S9'],
    ),
    voidRule('VN'),
    split(
      'LF',
      'across',
      'fixed',
      [
        ['RB', REAR],
        ['WK', S.rest(3.25)],
      ],
      'Diele, Bad und Küchennische an der Kerbe, Wohnküche an der Rückfassade',
      ['C-S9', 'C-H1'],
    ),
    split(
      'RB',
      'along',
      'fixed',
      [
        ['D', DIELE_W],
        ['BA', BAD_W],
        ['WKR', S.rest(1.5)],
      ],
      'kurze Diele am Podest, Bad an der Diele, Küchennische der Wohnküche bis an die Giebelspalte (Schacht gemeinsam)',
      ['C-H1', 'C-H8'],
    ),
    split(
      'GAB',
      'across',
      'fixed',
      [
        ['SL', S.rest(3.0)],
        ['FL', FL_D],
        ['Z1', Z1_D],
      ],
      'Schlafen an der Tagseite, kurzer Querflur an der Küchennische, Zimmer an der Rückfassade (D-05)',
      ['D-05', 'C-H3'],
    ),
    room('D', 'DIELE', 'd', 'kurze Diele am Podest zu Wohnküche und Bad', ['C-H1']),
    room('WK', 'WOHNKUECHE', 'k+e+w', 'Wohnküche an der Rückfassade (Verteiler)', ['C-S9']),
    room('WKR', 'WOHNKUECHE', 'k+e+w', 'Küchennische der Wohnküche hinter dem Essplatz', ['C-S9']),
    // Nutzer 19.12.2026: der Querflur lief bis an den Giebel – Flure in Wohnungen nie bis zur Fassade; das Flurende wird
    // Ankleide des Schlafzimmers, nur wo Schlafen damit unter der Höchstfläche bleibt (sonst die Variante mit Abstellraum:
    // Z3-3Zi-ENDE-WK-A)
    split(
      'FL',
      'along',
      'mirrorable',
      [
        ['FLK', { min: 1.5, pref: 2.0, max: 2.5 }],
        ['ANK', S.rest(1.25)],
      ],
      'kurzer Querflur an der Küchennische, Flurende als Ankleide des Schlafzimmers',
      ['C-H3'],
    ),
    room('FLK', 'FLUR', 'fl', 'kurzer Querflur von der Wohnküche zu Zimmer und Schlafen', ['C-H3']),
    room('ANK', 'SCHLAFEN', 's', 'Ankleide des Schlafzimmers am Flurende (Giebel)', ['D-05']),
    room('Z1', 'ZIMMER', 'z1', 'Zimmer an der Rückfassade am Giebel'),
    room('BA', 'BAD', 'b', 'Bad an der Diele, Schacht mit der Küchennische (C-H8)', ['C-H8']),
    room('SL', 'SCHLAFEN', 's', 'Schlafen an der Tagseite am Giebel', ['D-05']),
  ],
  contract: C3_WK_GIEBELFLUR,
  prior: 0.02,
  refs: ['C-H1', 'C-H3', 'C-H8', 'C-S9', 'D-05'],
  source_de:
    'Nutzer 18.12.2026 (Dreispänner 12,5 m, L-Endwohnung: Wohnküche als Verteiler statt Diele bis an den Giebel)',
};

/**
 * Wie Z3-3Zi-ENDE-WK für große Endwohnungen (≈ 80–90 m², Giebelspalte ≈ 4,5 × 11,8 m): Schlafen, Flur und Zimmer allein ergaben
 * ein Schlafen über 21 m² und ein Zimmer über 17 m² (Messung 19.12.2026). Zwischen Schlafen und Zimmer liegt ein kurzer,
 * breiterer Vorraum von der Küchennische aus mit dem Abstellraum am Giebel; beide Zimmer bleiben in ihrer Spanne.
 */
export const Z3_3ZI_ENDE_WK_A: UnitPattern = {
  ...Z3_3ZI_ENDE_WK,
  id: 'Z3-3Zi-ENDE-WK-A',
  label_de:
    '3 Zi Dreispänner-L-Endwohnung (groß): kurze Diele am Podest mit Bad, Wohnküche als Verteiler, kurzer Vorraum mit Abstellraum zu Zimmer und Schlafen am Giebel',
  rules: [
    // ohne den Querflur der großen Variante (dort Flurende als Ankleide): hier Vorraum + Abstellraum
    ...Z3_3ZI_ENDE_WK.rules.filter((r) => !(r.rhs.kind === 'split' && (r.lhs === 'GAB' || r.lhs === 'FL')) && r.lhs !== 'FLK' && r.lhs !== 'ANK'),
    room('FL', 'FLUR', 'fl', 'kurzer Vorraum von der Wohnküche zu Zimmer, Schlafen und Abstellraum', ['C-H3']),
    split(
      'GAB',
      'across',
      'fixed',
      [
        ['SL', { min: 3.5, pref: 4.25, max: 4.75 }],
        ['FR', S.rest(1.5)],
        ['Z1', { min: 3.25, pref: 3.6, max: 3.9 }],
      ],
      'Schlafen an der Tagseite, kurzer Vorraum mit Abstellraum an der Küchennische, Zimmer an der Rückfassade (D-05)',
      ['D-05', 'C-H3'],
    ),
    split(
      'FR',
      'along',
      'fixed',
      [
        ['FL', { min: 1.5, pref: 2.0, max: 2.5 }],
        ['AB', S.rest(1.25)],
      ],
      'Vorraum an der Küchennische, Abstellraum am Giebel',
      ['C-H3'],
    ),
    room('AB', 'ABSTELL', 'a', 'Abstellraum am Vorraum'),
  ],
  contract: C3_WK_GIEBELFLUR_A,
};

/**
 * 4 Zi Staffelwohnung um den Kern (Nutzer 18.12.2026: „Ja Muster“ – Staffel über dem 12,5-m-Dreispänner, 121 m², die Diele lief
 * 7,5 m vom Podest bis an das Bad am Giebel). Musterrahmen (gemessen): S = Tagseite über die ganze Länge (≈ 18,8 m), das Südband
 * ist nur ≈ 4,3 m tief, darüber links die Kerbe (Kern und Nachbarwohnung, ≈ 11 m), rechts ein Block bis an die Nordfassade;
 * Eingang an der Wand W dieses Blocks direkt über dem Südband.
 *  - Südband: Zimmer im Westen an der Wohnküche (Arbeitszimmer), Wohnküche, Schlafen an der Giebelecke;
 *  - neben der Kerbe: Diele vom Eingang bis an das WC an der Nordfassade (keine Flurwand entlang des Kerns);
 *  - über dem Band: kurzer Flur bis an den Abstellraum am Giebel, Bad und Zimmer im Norden am Flur.
 */
const SB_D: SizeSpec = { min: 3.5, pref: 4.3, max: 5.0 };
const TL_D: SizeSpec = { min: 1.25, pref: 1.5, max: 2.0 };

export const Z2_4ZI_STAFFEL_WK: UnitPattern = {
  id: 'Z2-4Zi-STAFFEL-WK',
  label_de: '4 Zi Staffelwohnung um den Kern: Südband mit Arbeitszimmer, Wohnküche und Schlafen, Diele mit WC neben dem Kern, kurzer Flur zu Bad, Zimmer und Abstellraum',
  family: 'KOPF',
  unitTypes: ['4Zi'],
  typologies: ['Zweispaenner', 'Dreispaenner'],
  slotKinds: ['L'],
  modes: ['standard', 'R'],
  requires: "ctx.kind == 'L' && ctx.voids == 1 && ctx.entrySide == 'W' && ctx.width >= 16.0 && ctx.width <= 21.0 && ctx.depth >= 9.0 && ctx.depth <= 12.0",
  axiom: 'U',
  rules: [
    split('U', 'across', 'fixed', [['SB', SB_D], ['TOP', S.rest(4.0)]], 'Südband über die ganze Länge, dahinter Kerbe und Nordblock', ['C-S9']),
    split('SB', 'along', 'fixed', [['Z2', { min: 3.25, pref: 4.0, max: 4.5 }], ['WK', S.rest(5.0)], ['SL', { min: 4.0, pref: 4.5, max: 5.0 }]], 'Arbeitszimmer | Wohnküche | Schlafen an der Giebelecke', ['C-S9', 'D-05']),
    split('TOP', 'along', 'fixed', [['VA', S.rest(6.0)], ['LC', { min: 2.0, pref: 2.25, max: 2.25 }], ['RC', { min: 4.5, pref: 5.4, max: 6.5 }]], 'Kerbe | Spalte mit Diele und WC am Eingang | Flur, Bad, Abstellraum und Zimmer', ['C-H1']),
    split('LC', 'across', 'fixed', [['D', S.rest(3.5)], ['WC', { min: 1.5, pref: 1.6, max: 1.68 }]], 'Diele vom Eingang bis an das WC an der Nordfassade', ['C-H1', 'C-H9']),
    split('RC', 'across', 'fixed', [['TL', TL_D], ['TN', S.rest(3.0)]], 'kurzer Flur über dem Südband, Bad und Zimmer dahinter', ['C-H3']),
    split('TL', 'along', 'fixed', [['FL', S.rest(2.0)], ['AB', { min: 1.25, pref: 1.5, max: 2.0 }]], 'kurzer Flur | Abstellraum am Giebel', ['C-H3', 'B-09']),
    split('TN', 'along', 'fixed', [['BA', { min: 2.0, pref: 2.25, max: 2.75 }], ['Z1', S.rest(3.0)]], 'Bad und Zimmer am Flur', ['C-H8', 'D-05']),
    voidRule('VA'),
    room('D', 'DIELE', 'd', 'kurze Diele am Eingang', ['C-H1']),
    room('FL', 'FLUR', 'fl', 'kurzer Flur, offen zur Diele', ['C-H3']),
    room('WK', 'WOHNKUECHE', 'k+e+w', 'Wohnküche im Südband', ['C-S9']),
    room('Z2', 'ZIMMER', 'z2', 'Arbeitszimmer an der Wohnküche am Westende des Südbands'),
    room('SL', 'SCHLAFEN', 's', 'Schlafen an der Giebelecke', ['D-05']),
    room('Z1', 'ZIMMER', 'z1', 'Zimmer an der Nordfassade am Flur'),
    room('BA', 'BAD', 'b', 'Bad am Flur (C-H8)', ['C-H8']),
    room('WC', 'WC', 'wc', 'WC an der Diele mit Fenster nach Norden (C-H9)', ['C-H9']),
    room('AB', 'ABSTELL', 'a', 'Abstellraum am Flurende (B-09)', ['B-09']),
  ],
  contract: C4_WK_AZ,
  prior: 0.02,
  refs: ['C-H1', 'C-H3', 'C-H8', 'C-H9', 'C-S9', 'D-05', 'B-09'],
  source_de: 'Nutzer 18.12.2026 (Staffel über dem Dreispänner 12,5 m: kurze Diele statt 7,5 m bis an den Giebel)',
};

export const L_ENDE_WK_PATTERNS: readonly UnitPattern[] = [Z3_3ZI_ENDE_WK, Z3_3ZI_ENDE_WK_A, Z2_4ZI_STAFFEL_WK];
