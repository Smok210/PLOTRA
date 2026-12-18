import type { SizeSpec, UnitPattern } from '@/model';
import { C3_WK_GIEBELFLUR } from './contracts';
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
  label_de: '3 Zi Dreispänner-L-Endwohnung: kurze Diele am Podest mit Bad, Wohnküche als Verteiler, kurzer Querflur zu Zimmer und Schlafen am Giebel',
  family: 'KOPF',
  unitTypes: ['3Zi'],
  // Zweispänner: Staffelgeschoss über dem Dreispänner (zwei Wohnungen am selben Kern)
  typologies: ['Dreispaenner', 'Vierspaenner', 'Zweispaenner'],
  slotKinds: ['L'],
  modes: ['standard', 'R'],
  requires: "ctx.kind == 'L' && ctx.voids == 1 && ctx.entrySide == 'W' && ctx.width >= 8.5 && ctx.width <= 11.0 && ctx.depth >= 10.0 && ctx.depth <= 12.75",
  axiom: 'U',
  rules: [
    split('U', 'along', 'fixed', [['LEFT', LEFT_W], ['GAB', S.rest(3.25)]], 'Spalte neben der Kerbe | Giebelspalte über die ganze Tiefe', ['C-H1']),
    split('LEFT', 'across', 'fixed', [['VN', S.rest(3.0)], ['LF', BAND]], 'Kerbe (Mittelwohnung) an der Tagseite, dahinter das Band an der Rückfassade', ['C-S9']),
    voidRule('VN'),
    split('LF', 'across', 'fixed', [['RB', REAR], ['WK', S.rest(3.25)]], 'Diele, Bad und Küchennische an der Kerbe, Wohnküche an der Rückfassade', ['C-S9', 'C-H1']),
    split('RB', 'along', 'fixed', [['D', DIELE_W], ['BA', BAD_W], ['WKR', S.rest(1.5)]], 'kurze Diele am Podest, Bad an der Diele, Küchennische der Wohnküche bis an die Giebelspalte (Schacht gemeinsam)', ['C-H1', 'C-H8']),
    split('GAB', 'across', 'fixed', [['SL', S.rest(3.0)], ['FL', FL_D], ['Z1', Z1_D]], 'Schlafen an der Tagseite, kurzer Querflur an der Küchennische, Zimmer an der Rückfassade (D-05)', ['D-05', 'C-H3']),
    room('D', 'DIELE', 'd', 'kurze Diele am Podest zu Wohnküche und Bad', ['C-H1']),
    room('WK', 'WOHNKUECHE', 'k+e+w', 'Wohnküche an der Rückfassade (Verteiler)', ['C-S9']),
    room('WKR', 'WOHNKUECHE', 'k+e+w', 'Küchennische der Wohnküche hinter dem Essplatz', ['C-S9']),
    room('FL', 'FLUR', 'fl', 'kurzer Querflur von der Wohnküche zu Zimmer und Schlafen', ['C-H3']),
    room('Z1', 'ZIMMER', 'z1', 'Zimmer an der Rückfassade am Giebel'),
    room('BA', 'BAD', 'b', 'Bad an der Diele, Schacht mit der Küchennische (C-H8)', ['C-H8']),
    room('SL', 'SCHLAFEN', 's', 'Schlafen an der Tagseite am Giebel', ['D-05']),
  ],
  contract: C3_WK_GIEBELFLUR,
  prior: 0.02,
  refs: ['C-H1', 'C-H3', 'C-H8', 'C-S9', 'D-05'],
  source_de: 'Nutzer 18.12.2026 (Dreispänner 12,5 m, L-Endwohnung: Wohnküche als Verteiler statt Diele bis an den Giebel)',
};

export const L_ENDE_WK_PATTERNS: readonly UnitPattern[] = [Z3_3ZI_ENDE_WK];
