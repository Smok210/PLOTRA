import type { SizeSpec, UnitPattern } from '@/model';
import { C2_WK_NOA, C3_WK_NOA, C4_WK_STAFFEL, C4_WK_STAFFEL_AZ, C4_WK_STAFFEL_AZ_AK } from './contracts';
import { S, room, split, voidRule } from './dsl';

/**
 * Staffelgeschoss an der Ecke (Nutzer 17.12.2026, Skizze Neustadt): um den Eckkern liegen drei Wohnungen. Der flache Streifen zwischen
 * Kern und Fassade (3,5–4 m) trägt keine eigene Wohnung – „Das schmale Stück zwischen Kern und Fassade werden Zimmer. Die
 * Wohnungsgrenze verläuft daher irgendwo in der Mitte des Kerns“ (Engine splitCoreStrips). Das Zimmer im Streifen ist „wahlweise von
 * der Diele aus zugänglich (rechte Wohnung der Skizze) oder von der Wohnküche als Durchgangszimmer (linke Wohnung)“. Bäder über den
 * Bädern des Regelgeschosses (feste Schächte), kein HWR.
 *
 * Musterrahmen der L-Felder: S = Fassade des Streifens, die Kerbe (Kern) links hinter dem Streifen (Spalte NCOL), der Eingang an
 * ihrer Flanke. Liegt das Podest gleich hinter dem Streifen (Neustadt), ist das Zimmer im Streifen nur von der Diele aus erreichbar:
 * die Wohnküche müsste sonst zwischen Streifen und Eingang liegen.
 */

/** Spalte über der Kerbe (Breite des Kernanteils der Wohnung) */
const NCOL: SizeSpec = { min: 2.4, pref: 3.4, max: 4.8 };
/** Raum im Streifen zwischen Kern und Fassade (Tiefe) */
const STRIP: SizeSpec = { min: 2.5, pref: 3.5, max: 4.6 };
const TYPO: UnitPattern['typologies'] = [];
const MODES: UnitPattern['modes'] = ['standard', 'BF', 'R'];
const L_REQ = "ctx.kind == 'L' && ctx.voids == 1";

/**
 * Aufschlag der Muster, deren Diele als Stummel bis vor das Streifenzimmer läuft (Nutzer 17.12.2026: teurer als die Wohnküche
 * als Durchgangszimmer). Größer als jeder Kostenunterschied zweier gültiger Lösungen derselben Ecke (Priors sonst ≤ 0,2).
 */
export const STUMMEL_PRIOR = 2.5;

/** Aufschlag „WC an der Hoffassade“ gegenüber Ankleide dort und WC am Eingang (Nutzer 19.12.2026: „WC weiter an den Eingang schieben, um an der jetzigen Stelle eine Ankleide für das Schlafzimmer zu errichten“). */
export const WC_HOF_PRIOR = 2.0;

/** Aufschlag „Flur bis zur Hoffassade“ gegenüber dem langen Zimmer am Flurende (Nutzer 17.12.2026: „Flur kürzen, indem das Zimmer länger wird“). */
export const FLUR_LANG_PRIOR = 1.0;

/**
 * 2 Zi im Riegel neben dem Kern (Skizze oben): Musterrahmen S = Straßenstirn, N = Hofstirn, Eingang an der Langseite.
 * Wohnküche zur Straße | Diele und Bad in der Mitte (über dem Bad darunter) | Schlafen zum Hof, kein HWR.
 */
export const ST_2ZI_RIEGEL_A: UnitPattern = {
  id: 'ST-2Zi-RIEGEL-a',
  label_de: '2 Zi im flachen Riegel: Wohnküche an der Straßenstirn, Diele und Bad in der Mitte, Schlafen an der Hofstirn',
  family: 'STAFFEL_ECKE',
  unitTypes: ['2Zi'],
  typologies: TYPO,
  slotKinds: ['head', 'dual', 'corner', 'single'],
  modes: MODES,
  requires: 'ctx.width <= 5.6 && ctx.depth >= 9.0',
  axiom: 'U',
  rules: [
    split('U', 'across', 'fixed', [['WK', { min: 4.0, pref: 5.0, max: 6.0 }], ['MID', { min: 2.2, pref: 2.6, max: 3.4 }], ['SL', S.rest(3.0)]], 'Wohnküche zur Straße | Diele und Bad | Schlafen zum Hof (Skizze 17.12.2026)', ['C-S9', 'C-H8']),
    split('MID', 'along', 'mirrorable', [['D', { min: 1.2, pref: 1.6, max: 2.2 }], ['BA', S.rest(1.8)]], 'Diele am Eingang, Bad daneben', ['C-H8', 'C-H1']),
    room('WK', 'WOHNKUECHE', 'k+e+w', 'Wohnküche an der Straßenstirn', ['C-S9']),
    room('SL', 'SCHLAFEN', 's', 'Schlafen an der Hofstirn'),
    room('BA', 'BAD', 'b', 'Bad in der Mitte (C-H8)', ['C-H8']),
    room('D', 'DIELE', 'd', 'Diele am Eingang', ['C-H1']),
  ],
  contract: C2_WK_NOA,
  prior: 0,
  refs: ['C-S9', 'C-H1', 'C-H8'],
  source_de: 'Nutzerskizze 17.12.2026 (Staffelecke Neustadt)',
};

/**
 * 2 Zi im Staffel-L: Schlafen im Streifen vor dem Kern (etwas über die Kernspalte hinaus, damit es 14 m² erreicht), eine
 * Dielenspalte neben der Kerbe vom Schlafen bis zum Eingang, Bad am Ende der Diele, Wohnküche über die ganze Tiefe.
 */
export const ST_2ZI_L_A: UnitPattern = {
  id: 'ST-2Zi-L-a',
  label_de: '2 Zi im Staffel-L: Schlafen im Streifen vor dem Kern, Diele vom Schlafen bis zum Eingang, Bad dahinter, Wohnküche über die ganze Tiefe',
  family: 'STAFFEL_ECKE',
  unitTypes: ['2Zi'],
  typologies: TYPO,
  slotKinds: ['L'],
  modes: MODES,
  requires: L_REQ,
  axiom: 'U',
  rules: [
    split('U', 'across', 'fixed', [['FR', STRIP], ['BK', S.rest(4.0)]], 'Streifen vor dem Kern | Teil neben dem Kern', ['C-H1']),
    split('FR', 'along', 'fixed', [['SL', { min: 4.2, pref: 4.8, max: 5.4 }], ['WKF', S.rest(2.4)]], 'Schlafen im Streifen, etwas über die Kernspalte hinaus (≥ 14 m²) | Wohnküche', ['C-H1', 'C-S9']),
    split('BK', 'along', 'fixed', [['VN', NCOL], ['DCOL', { min: 1.8, pref: 2.0, max: 2.4 }], ['WK', S.rest(3.0)]], 'Kerbe | Diele und Bad | Wohnküche', ['C-H1', 'C-S9']),
    split('DCOL', 'across', 'fixed', [['D', { min: 2.4, pref: 3.0, max: 3.8 }], ['BA', S.rest(1.9)]], 'Diele vom Schlafen bis zum Eingang, Bad am Ende', ['C-H1', 'C-H8']),
    voidRule('VN'),
    room('WKF', 'WOHNKUECHE', 'k+e+w', 'Wohnküche, Teil im Streifen', ['C-S9']),
    room('SL', 'SCHLAFEN', 's', 'Schlafen im Streifen zwischen Kern und Fassade'),
    room('WK', 'WOHNKUECHE', 'k+e+w', 'Wohnküche über die ganze Tiefe', ['C-S9']),
    room('D', 'DIELE', 'd', 'Diele an der Kerbe', ['C-H1']),
    room('BA', 'BAD', 'b', 'Bad am Ende der Diele (C-H8)', ['C-H8']),
  ],
  contract: C2_WK_NOA,
  prior: 0,
  refs: ['C-S9', 'C-H1', 'C-H8'],
  source_de: 'Nutzerskizze 17.12.2026 (Staffelecke Neustadt)',
};

/**
 * 3 Zi im Staffel-L, Zimmer im Streifen von der Diele (Skizze rechts): Diele an der Kerbe vom Zimmer bis zum Eingang, Bad an der
 * Fassade daneben (über dem Bad darunter), Dielenstück hinter dem Bad zum Schlafen am Hof, Wohnküche über die ganze Tiefe an der
 * Stirn.
 */
export const ST_3ZI_L_DZ: UnitPattern = {
  id: 'ST-3Zi-L-DZ',
  label_de: '3 Zi im Staffel-L: Zimmer im Streifen von der Diele, Bad an der Fassade, Schlafen zum Hof, Wohnküche über die ganze Tiefe',
  family: 'STAFFEL_ECKE',
  unitTypes: ['3Zi'],
  typologies: TYPO,
  slotKinds: ['L'],
  modes: MODES,
  requires: L_REQ,
  axiom: 'U',
  rules: [
    split('U', 'along', 'fixed', [['NCOL', NCOL], ['MAIN', S.rest(7.0)]], 'Spalte über der Kerbe | Wohnung neben dem Kern', ['C-H1']),
    split('NCOL', 'across', 'fixed', [['Z1', STRIP], ['VN', S.rest(0.5)]], 'Zimmer im Streifen vor dem Kern', ['C-H1']),
    split('MAIN', 'along', 'fixed', [['LP', { min: 4.4, pref: 5.2, max: 6.4 }], ['WK', S.rest(3.6)]], 'Diele, Bad und Schlafen | Wohnküche an der Stirn', ['C-S9']),
    split('LP', 'across', 'fixed', [['FRONT', { min: 4.7, pref: 4.9, max: 5.3 }], ['SL', S.rest(2.875)]], 'Diele und Bad an der Fassade des Streifens, Schlafen zum Hof', ['C-H1']),
    split('FRONT', 'along', 'fixed', [['D', { min: 1.2, pref: 1.3, max: 1.6 }], ['BX', S.rest(1.9)]], 'Diele an der Kerbe | Bad', ['C-H1']),
    split('BX', 'across', 'fixed', [['BA', { min: 2.4, pref: 3.2, max: 3.8 }], ['DX', S.rest(1.1)]], 'Bad an der Fassade, Dielenstück dahinter zum Schlafen', ['C-H8', 'C-H1']),
    voidRule('VN'),
    room('Z1', 'ZIMMER', 'z1', 'Zimmer im Streifen, von der Diele'),
    room('WK', 'WOHNKUECHE', 'k+e+w', 'Wohnküche über die ganze Tiefe', ['C-S9']),
    room('SL', 'SCHLAFEN', 's', 'Schlafen zum Hof'),
    room('D', 'DIELE', 'd', 'Diele am Eingang', ['C-H1']),
    room('DX', 'DIELE', 'd', 'Dielenstück hinter dem Bad (L-förmige Diele)', ['C-H1']),
    room('BA', 'BAD', 'b', 'Bad an der Fassade (C-H8)', ['C-H8']),
  ],
  contract: C3_WK_NOA,
  prior: 0,
  refs: ['C-S9', 'C-H1', 'C-H8'],
  source_de: 'Nutzerskizze 17.12.2026 (Staffelecke Neustadt, rechte Wohnung)',
};

/**
 * 4 Zi im Staffel-L (Skizze rechts): Zimmer im Streifen von der Diele, Diele an der Kerbe, Wohnküche an der Fassade des Streifens,
 * ein Flur quer dahinter zu WC, Bad, Schlafen und Zimmer am Hof.
 */
export const ST_4ZI_L_DZ: UnitPattern = {
  id: 'ST-4Zi-L-DZ',
  label_de: '4 Zi im Staffel-L: Zimmer im Streifen von der Diele, Wohnküche an der Straße auch vor der Diele, Dielenspalte am Kern mit WC, L-Bad am Flur, Schlafen und Zimmer am Hof',
  family: 'STAFFEL_ECKE',
  unitTypes: ['4Zi'],
  typologies: TYPO,
  slotKinds: ['L'],
  modes: MODES,
  requires: L_REQ,
  axiom: 'U',
  rules: [
    split('U', 'along', 'fixed', [['NCOL', NCOL], ['MAIN', S.rest(7.0)]], 'Spalte über der Kerbe | Wohnung neben dem Kern', ['C-H1']),
    split('NCOL', 'across', 'fixed', [['Z1', STRIP], ['VN', S.rest(0.5)]], 'Zimmer im Streifen vor dem Kern', ['C-H1']),
    split('MAIN', 'along', 'fixed', [['DCOL', { min: 1.55, pref: 1.8, max: 2.1 }], ['TR', S.rest(6.0)]], 'Dielenspalte am Kern | Wohnküche, Flur und Hofzimmer', ['C-H1']),
    split('DCOL', 'across', 'fixed', [['WKF', S.rest(1.5)], ['D', { min: 2.6, pref: 3.0, max: 3.4 }], ['WC', { min: 1.4, pref: 1.8, max: 2.0 }], ['BB', { min: 1.4, pref: 1.7, max: 2.1 }]], 'Wohnküche vor der Diele | Diele am Eingang und am Streifenzimmer | WC | Badteil am Schacht', ['C-H1', 'C-H8']),
    split('TR', 'across', 'fixed', [['WK', { min: 3.8, pref: 4.2, max: 4.6 }], ['R2', S.rest(4.0)]], 'Wohnküche an der Straße | Flur und Hofzimmer', ['C-S9']),
    split('R2', 'across', 'fixed', [['FL', { min: 1.1, pref: 1.2, max: 1.4 }], ['BACK', S.rest(3.0)]], 'Flur, offen zur Diele | Zimmer am Hof', ['C-S9']),
    split('BACK', 'along', 'fixed', [['BA', { min: 1.6, pref: 1.8, max: 2.4 }], ['SL', { min: 3.0, pref: 3.8, max: 4.8 }], ['Z2', S.rest(2.6)]], 'Bad am Flur neben der Diele | Schlafen | Zimmer am Hof', ['C-H8']),
    voidRule('VN'),
    room('Z1', 'ZIMMER', 'z1', 'Zimmer im Streifen, von der Diele'),
    room('WKF', 'WOHNKUECHE', 'k+e+w', 'Wohnküche vor der Diele an der Straße', ['C-S9']),
    room('WK', 'WOHNKUECHE', 'k+e+w', 'Wohnküche an der Straße', ['C-S9']),
    room('D', 'DIELE', 'd', 'Diele am Eingang', ['C-H1']),
    room('FL', 'FLUR', 'fl', 'Flur, offen zur Diele'),
    room('WC', 'WC', 'wc', 'WC an der Diele'),
    room('BA', 'BAD', 'b', 'Bad am Flur (C-H8)', ['C-H8']),
    room('BB', 'BAD', 'b', 'Badteil in der Dielenspalte am Schacht (L-förmiges Bad)', ['C-H8']),
    room('SL', 'SCHLAFEN', 's', 'Schlafen am Hof'),
    room('Z2', 'ZIMMER', 'z2', 'Zimmer am Hof'),
  ],
  contract: C4_WK_STAFFEL,
  // Nutzer 17.12.2026: „Ein Flurstummel, der sich in die Wohnküche schneidet, sollte immer teurer sein als die Wohnküche als
  // Durchgangszimmer“ – Rückfall nur, wenn ST-4Zi-L-AZ nicht passt (z. B. Vorlagenvarianten aus)
  prior: STUMMEL_PRIOR,
  refs: ['C-S9', 'C-H1', 'C-H8'],
  source_de: 'Nutzerskizze 17.12.2026 (Staffelecke Neustadt, rechte Wohnung)',
};

/**
 * 4 Zi im Staffel-L, Bad in der Hofzeile: wie ST-4Zi-L-DZ, aber der Schacht von unten liegt nicht am Kern, sondern im Hofteil
 * (Neustadt A0: Bad darunter zwischen den Hofzimmern) – die Dielenspalte endet mit dem WC an der Hoffassade, das Bad sitzt
 * zwischen Schlafen und Zimmer am Flur auf dem Schacht.
 */
export const ST_4ZI_L_DZ_HOF: UnitPattern = {
  id: 'ST-4Zi-L-DZ-HOF',
  label_de: '4 Zi im Staffel-L: Zimmer im Streifen von der Diele, Wohnküche an der Straße auch vor der Diele, WC am Ende der Dielenspalte, Bad zwischen Schlafen und Zimmer am Hof',
  family: 'STAFFEL_ECKE',
  unitTypes: ['4Zi'],
  typologies: TYPO,
  slotKinds: ['L'],
  modes: MODES,
  requires: L_REQ,
  axiom: 'U',
  rules: [
    split('U', 'along', 'fixed', [['NCOL', NCOL], ['MAIN', S.rest(7.0)]], 'Spalte über der Kerbe | Wohnung neben dem Kern', ['C-H1']),
    split('NCOL', 'across', 'fixed', [['Z1', STRIP], ['VN', S.rest(0.5)]], 'Zimmer im Streifen vor dem Kern', ['C-H1']),
    split('MAIN', 'along', 'fixed', [['DCOL', { min: 1.55, pref: 1.8, max: 2.1 }], ['TR', S.rest(6.0)]], 'Dielenspalte am Kern | Wohnküche, Flur und Hofzimmer', ['C-H1']),
    split('DCOL', 'across', 'fixed', [['WKF', { min: 1.5, pref: 1.9, max: 2.3 }], ['D', S.rest(3.0)], ['WC', { min: 1.4, pref: 1.8, max: 2.2 }]], 'Wohnküche vor der Diele | Diele am Eingang und am Streifenzimmer | WC an der Hoffassade', ['C-H1']),
    split('TR', 'across', 'fixed', [['WK', { min: 3.6, pref: 4.0, max: 4.6 }], ['R2', S.rest(4.0)]], 'Wohnküche an der Straße | Flur und Hofzimmer', ['C-S9']),
    split('R2', 'across', 'fixed', [['FL', { min: 1.1, pref: 1.2, max: 1.4 }], ['BACK', S.rest(3.0)]], 'Flur, offen zur Diele | Zimmer am Hof', ['C-S9']),
    split('BACK', 'along', 'fixed', [['SL', { min: 3.0, pref: 3.6, max: 4.8 }], ['BA', { min: 1.6, pref: 1.9, max: 2.4 }], ['Z2', S.rest(2.6)]], 'Schlafen | Bad am Flur über dem Bad darunter | Zimmer am Hof', ['C-H8']),
    voidRule('VN'),
    room('Z1', 'ZIMMER', 'z1', 'Zimmer im Streifen, von der Diele'),
    room('WKF', 'WOHNKUECHE', 'k+e+w', 'Wohnküche vor der Diele an der Straße', ['C-S9']),
    room('WK', 'WOHNKUECHE', 'k+e+w', 'Wohnküche an der Straße', ['C-S9']),
    room('D', 'DIELE', 'd', 'Diele am Eingang', ['C-H1']),
    room('FL', 'FLUR', 'fl', 'Flur, offen zur Diele'),
    room('WC', 'WC', 'wc', 'WC am Ende der Dielenspalte'),
    room('BA', 'BAD', 'b', 'Bad am Flur (C-H8)', ['C-H8']),
    room('SL', 'SCHLAFEN', 's', 'Schlafen am Hof'),
    room('Z2', 'ZIMMER', 'z2', 'Zimmer am Hof'),
  ],
  contract: C4_WK_STAFFEL,
  prior: STUMMEL_PRIOR + 0.2,
  refs: ['C-S9', 'C-H1', 'C-H8'],
  source_de: 'Nutzerskizze 17.12.2026 (Staffelecke Neustadt, rechte Wohnung; Bad nach Schachtlage darunter)',
};

/**
 * 4 Zi im Staffel-L mit breitem Zimmer an der Diele (Nutzer 17.12.2026 zu A0: „Wohnküche in der rechten Wohnung tiefer, dafür Zimmer
 * unten breiter und vom Flur aus zugänglich“): das Zimmer vor dem Kern läuft über die Spalte am Kern (Tiefe bis zur Kernkante) und
 * öffnet zur Diele – kein Flurstummel, kein Durchgangszimmer; die Wohnküche an der Straße wird dafür tiefer.
 */
export const ST_4ZI_L_DB: UnitPattern = {
  id: 'ST-4Zi-L-DB',
  label_de: '4 Zi im Staffel-L: breites Zimmer vor dem Kern an der Diele, tiefere Wohnküche an der Straße, Diele mit WC am Kern, Bad, Schlafen und Zimmer am Hof',
  family: 'STAFFEL_ECKE',
  unitTypes: ['4Zi'],
  typologies: TYPO,
  slotKinds: ['L'],
  modes: MODES,
  requires: L_REQ,
  axiom: 'U',
  rules: [
    split('U', 'along', 'fixed', [['FC', { min: 4.0, pref: 5.0, max: 6.6 }], ['TR', S.rest(6.0)]], 'Kern mit Diele | Wohnküche, Flur und Hofzimmer', ['C-H1']),
    split('FC', 'across', 'fixed', [['Z1', STRIP], ['BC', S.rest(4.0)]], 'breites Zimmer vor Kern und Diele | Kern und Diele', ['C-H1']),
    split('BC', 'along', 'fixed', [['VN', NCOL], ['DCOL', S.rest(1.55)]], 'Kern | Spalte am Kern', ['C-H1']),
    split('DCOL', 'across', 'fixed', [['D', S.rest(2.4)], ['WC', { min: 1.4, pref: 1.8, max: 2.2 }]], 'Diele am Eingang | WC', ['C-H1']),
    split('TR', 'across', 'fixed', [['WK', { min: 3.6, pref: 3.9, max: 4.8 }], ['R2', S.rest(4.0)]], 'tiefe Wohnküche an der Straße | Flur und Hofzimmer', ['C-S9']),
    split('R2', 'across', 'fixed', [['BAND', { min: 1.1, pref: 1.2, max: 1.4 }], ['BACK', S.rest(3.0)]], 'Diele und Flur vor der Wohnküche | Räume am Hof', ['C-S9']),
    split('BAND', 'along', 'fixed', [['DX', { min: 1.1, pref: 1.3, max: 1.8 }], ['FL', S.rest(1.5)]], 'Diele bis zur Tür der Wohnküche | Flur, offen zur Diele', ['C-S9']),
    split('BACK', 'along', 'fixed', [['SL', { min: 3.0, pref: 3.6, max: 4.8 }], ['BA', { min: 1.6, pref: 1.9, max: 2.4 }], ['Z2', S.rest(2.6)]], 'Schlafen am Flur | Bad am Flur | Zimmer am Hof', ['C-H8']),
    voidRule('VN'),
    room('Z1', 'ZIMMER', 'z1', 'breites Zimmer vor Kern und Diele, von der Diele'),
    room('WK', 'WOHNKUECHE', 'k+e+w', 'tiefe Wohnküche an der Straße', ['C-S9']),
    room('D', 'DIELE', 'd', 'Diele vom Eingang zum Flur', ['C-H1']),
    room('DX', 'DIELE', 'd', 'Diele vor der Wohnküche (Tür zur Wohnküche)', ['C-H1']),
    room('FL', 'FLUR', 'fl', 'Flur, offen zur Diele'),
    room('WC', 'WC', 'wc', 'WC an der Diele'),
    room('BA', 'BAD', 'b', 'Bad am Flur zwischen Schlafen und Zimmer (C-H8)', ['C-H8']),
    room('SL', 'SCHLAFEN', 's', 'Schlafen am Hof'),
    room('Z2', 'ZIMMER', 'z2', 'Zimmer am Hof'),
  ],
  contract: C4_WK_STAFFEL,
  prior: 0,
  refs: ['C-S9', 'C-H1', 'C-H8'],
  source_de: 'Nutzer 17.12.2026 (Staffelecke Neustadt A0: Wohnküche tiefer, Zimmer vorne breiter und von der Diele)',
};

/**
 * Nutzer 17.12.2026: „Die Zimmer zwischen Kern und Fassade über die Wohnküche erschließen statt den Flurstummeln.“ Die Wohnküche
 * läuft rechteckig an der Straße durch, auch vor der Diele; das Streifenzimmer (z2, höchste Zimmernummer) hat seine Tür zur
 * Wohnküche – Vorlagenvariante 'arbeitszimmer' (Zimmer an der Wohnküche, graph/variants.ts), daher in WOHNFLUR_LIBRARY. Die Diele
 * reicht nur vom Eingang bis zum Flur.
 */
export const ST_4ZI_L_AZ: UnitPattern = {
  id: 'ST-4Zi-L-AZ',
  label_de: '4 Zi im Staffel-L: Zimmer im Streifen von der Wohnküche, Wohnküche an der Straße durchgehend, kurze Diele am Kern mit WC und L-Bad, Schlafen und Zimmer am Hof',
  family: 'STAFFEL_ECKE',
  unitTypes: ['4Zi'],
  typologies: TYPO,
  slotKinds: ['L'],
  modes: MODES,
  requires: L_REQ,
  axiom: 'U',
  rules: [
    split('U', 'along', 'fixed', [['NCOL', NCOL], ['MAIN', S.rest(7.0)]], 'Spalte über der Kerbe | Wohnung neben dem Kern', ['C-H1']),
    split('NCOL', 'across', 'fixed', [['Z2', STRIP], ['VN', S.rest(0.5)]], 'Zimmer im Streifen vor dem Kern', ['C-H1']),
    split('MAIN', 'along', 'fixed', [['DCOL', { min: 1.55, pref: 1.8, max: 2.1 }], ['TR', S.rest(6.0)]], 'Spalte am Kern | Wohnküche, Flur und Hofzimmer', ['C-H1']),
    split('DCOL', 'across', 'fixed', [['WKF', S.rest(2.5)], ['D', { min: 1.8, pref: 2.2, max: 2.8 }], ['WC', { min: 1.4, pref: 1.8, max: 2.2 }], ['BB', { min: 1.4, pref: 1.7, max: 2.1 }]], 'Wohnküche vor der Diele | kurze Diele am Eingang | WC | Badteil am Schacht', ['C-H1', 'C-H8']),
    split('TR', 'across', 'fixed', [['WK', { min: 3.4, pref: 3.9, max: 4.6 }], ['R2', S.rest(4.0)]], 'Wohnküche an der Straße | Flur und Hofzimmer', ['C-S9']),
    // Nutzer 17.12.2026: „Flur kürzen, indem das Zimmer länger wird“ – das Zimmer am Ende läuft über die ganze Tiefe, der Flur endet an seiner Tür
    split('R2', 'along', 'fixed', [['NIGHT', S.rest(4.6)], ['Z1', { min: 2.7, pref: 2.8, max: 3.0 }]], 'Flur mit Bad und Schlafen | Zimmer am Flurende über die ganze Tiefe', []),
    split('NIGHT', 'across', 'fixed', [['FL', { min: 1.1, pref: 1.2, max: 1.4 }], ['BACK', S.rest(3.0)]], 'Flur, offen zur Diele | Räume am Hof', ['C-S9']),
    split('BACK', 'along', 'fixed', [['BA', { min: 1.5, pref: 1.6, max: 1.7 }], ['SL', S.rest(3.0)]], 'Bad am Flur | Schlafen am Hof', ['C-H8']),
    voidRule('VN'),
    room('Z2', 'ZIMMER', 'z2', 'Zimmer im Streifen, von der Wohnküche'),
    room('WKF', 'WOHNKUECHE', 'k+e+w', 'Wohnküche vor der Diele an der Straße', ['C-S9']),
    room('WK', 'WOHNKUECHE', 'k+e+w', 'Wohnküche an der Straße', ['C-S9']),
    room('D', 'DIELE', 'd', 'Diele vom Eingang zum Flur', ['C-H1']),
    room('FL', 'FLUR', 'fl', 'Flur, offen zur Diele'),
    room('WC', 'WC', 'wc', 'WC an der Diele'),
    room('BA', 'BAD', 'b', 'Bad am Flur (C-H8)', ['C-H8']),
    room('BB', 'BAD', 'b', 'Badteil in der Spalte am Schacht (L-förmiges Bad)', ['C-H8']),
    room('SL', 'SCHLAFEN', 's', 'Schlafen am Hof'),
    room('Z1', 'ZIMMER', 'z1', 'Zimmer am Hof'),
  ],
  contract: C4_WK_STAFFEL_AZ,
  prior: 0,
  refs: ['C-S9', 'C-H1', 'C-H8'],
  source_de: 'Nutzer 17.12.2026 (Staffelecke Neustadt: Streifenzimmer über die Wohnküche statt Flurstummel)',
};

/** Rückfall zu ST-4Zi-L-AZ, wo das lange Zimmer am Flurende nicht passt: Flur bis zur Hoffassade (Aufschlag FLUR_LANG_PRIOR). */
export const ST_4ZI_L_AZ_FL: UnitPattern = {
  id: 'ST-4Zi-L-AZ-FL',
  label_de: '4 Zi im Staffel-L (Flur bis zur Fassade): Zimmer im Streifen von der Wohnküche, Wohnküche an der Straße durchgehend, kurze Diele am Kern mit WC und L-Bad, Schlafen und Zimmer am Hof',
  family: 'STAFFEL_ECKE',
  unitTypes: ['4Zi'],
  typologies: TYPO,
  slotKinds: ['L'],
  modes: MODES,
  requires: L_REQ,
  axiom: 'U',
  rules: [
    split('U', 'along', 'fixed', [['NCOL', NCOL], ['MAIN', S.rest(7.0)]], 'Spalte über der Kerbe | Wohnung neben dem Kern', ['C-H1']),
    split('NCOL', 'across', 'fixed', [['Z2', STRIP], ['VN', S.rest(0.5)]], 'Zimmer im Streifen vor dem Kern', ['C-H1']),
    split('MAIN', 'along', 'fixed', [['DCOL', { min: 1.55, pref: 1.8, max: 2.1 }], ['TR', S.rest(6.0)]], 'Spalte am Kern | Wohnküche, Flur und Hofzimmer', ['C-H1']),
    split('DCOL', 'across', 'fixed', [['WKF', S.rest(2.5)], ['D', { min: 1.8, pref: 2.2, max: 2.8 }], ['WC', { min: 1.4, pref: 1.8, max: 2.2 }], ['BB', { min: 1.4, pref: 1.7, max: 2.1 }]], 'Wohnküche vor der Diele | kurze Diele am Eingang | WC | Badteil am Schacht', ['C-H1', 'C-H8']),
    split('TR', 'across', 'fixed', [['WK', { min: 3.4, pref: 3.9, max: 4.6 }], ['R2', S.rest(4.0)]], 'Wohnküche an der Straße | Flur und Hofzimmer', ['C-S9']),
    split('R2', 'across', 'fixed', [['FL', { min: 1.1, pref: 1.2, max: 1.4 }], ['BACK', S.rest(3.0)]], 'Flur, offen zur Diele | Zimmer am Hof', ['C-S9']),
    split('BACK', 'along', 'fixed', [['BA', { min: 1.5, pref: 1.6, max: 1.7 }], ['SL', { min: 3.0, pref: 3.8, max: 4.8 }], ['Z1', S.rest(2.8)]], 'Bad am Flur | Schlafen | Zimmer am Hof', ['C-H8']),
    voidRule('VN'),
    room('Z2', 'ZIMMER', 'z2', 'Zimmer im Streifen, von der Wohnküche'),
    room('WKF', 'WOHNKUECHE', 'k+e+w', 'Wohnküche vor der Diele an der Straße', ['C-S9']),
    room('WK', 'WOHNKUECHE', 'k+e+w', 'Wohnküche an der Straße', ['C-S9']),
    room('D', 'DIELE', 'd', 'Diele vom Eingang zum Flur', ['C-H1']),
    room('FL', 'FLUR', 'fl', 'Flur, offen zur Diele'),
    room('WC', 'WC', 'wc', 'WC an der Diele'),
    room('BA', 'BAD', 'b', 'Bad am Flur (C-H8)', ['C-H8']),
    room('BB', 'BAD', 'b', 'Badteil in der Spalte am Schacht (L-förmiges Bad)', ['C-H8']),
    room('SL', 'SCHLAFEN', 's', 'Schlafen am Hof'),
    room('Z1', 'ZIMMER', 'z1', 'Zimmer am Hof'),
  ],
  contract: C4_WK_STAFFEL_AZ,
  prior: FLUR_LANG_PRIOR,
  refs: ['C-S9', 'C-H1', 'C-H8'],
  source_de: 'Nutzer 17.12.2026 (Staffelecke Neustadt: Streifenzimmer über die Wohnküche statt Flurstummel)',
};

/** wie ST-4Zi-L-AZ, Bad in der Hofzeile über dem Schacht darunter (Neustadt A0), WC am Ende der Spalte an der Hoffassade. */
export const ST_4ZI_L_AZ_HOF: UnitPattern = {
  id: 'ST-4Zi-L-AZ-HOF',
  label_de: '4 Zi im Staffel-L: Zimmer im Streifen von der Wohnküche, Wohnküche an der Straße durchgehend, Diele am Kern bis zum WC an der Hoffassade, Bad zwischen Schlafen und Zimmer am Hof',
  family: 'STAFFEL_ECKE',
  unitTypes: ['4Zi'],
  typologies: TYPO,
  slotKinds: ['L'],
  modes: MODES,
  requires: L_REQ,
  axiom: 'U',
  rules: [
    split('U', 'along', 'fixed', [['NCOL', NCOL], ['MAIN', S.rest(7.0)]], 'Spalte über der Kerbe | Wohnung neben dem Kern', ['C-H1']),
    split('NCOL', 'across', 'fixed', [['Z2', STRIP], ['VN', S.rest(0.5)]], 'Zimmer im Streifen vor dem Kern', ['C-H1']),
    split('MAIN', 'along', 'fixed', [['DCOL', { min: 1.55, pref: 1.8, max: 2.1 }], ['TR', S.rest(6.0)]], 'Spalte am Kern | Wohnküche, Flur und Hofzimmer', ['C-H1']),
    split('DCOL', 'across', 'fixed', [['WKF', S.rest(2.5)], ['D', { min: 2.6, pref: 3.4, max: 4.2 }], ['WC', { min: 1.4, pref: 1.8, max: 2.2 }]], 'Wohnküche vor der Diele | Diele vom Eingang zum WC | WC an der Hoffassade', ['C-H1']),
    split('TR', 'across', 'fixed', [['WK', { min: 3.4, pref: 3.9, max: 4.6 }], ['R2', S.rest(4.0)]], 'Wohnküche an der Straße | Flur und Hofzimmer', ['C-S9']),
    // Nutzer 17.12.2026: „Flur kürzen, indem das Zimmer länger wird“ – das Zimmer am Ende läuft über die ganze Tiefe, der Flur endet an seiner Tür
    split('R2', 'along', 'fixed', [['NIGHT', S.rest(4.6)], ['Z1', { min: 2.7, pref: 2.8, max: 3.0 }]], 'Flur mit Schlafen und Bad | Zimmer am Flurende über die ganze Tiefe', []),
    split('NIGHT', 'across', 'fixed', [['FL', { min: 1.1, pref: 1.2, max: 1.4 }], ['BACK', S.rest(3.0)]], 'Flur, offen zur Diele | Räume am Hof', ['C-S9']),
    split('BACK', 'along', 'fixed', [['SL', { min: 3.0, pref: 3.6, max: 4.8 }], ['BA', S.rest(1.6)]], 'Schlafen | Bad am Flur über dem Bad darunter', ['C-H8']),
    voidRule('VN'),
    room('Z2', 'ZIMMER', 'z2', 'Zimmer im Streifen, von der Wohnküche'),
    room('WKF', 'WOHNKUECHE', 'k+e+w', 'Wohnküche vor der Diele an der Straße', ['C-S9']),
    room('WK', 'WOHNKUECHE', 'k+e+w', 'Wohnküche an der Straße', ['C-S9']),
    room('D', 'DIELE', 'd', 'Diele vom Eingang zum WC', ['C-H1']),
    room('FL', 'FLUR', 'fl', 'Flur, offen zur Diele'),
    room('WC', 'WC', 'wc', 'WC am Ende der Spalte'),
    room('BA', 'BAD', 'b', 'Bad am Flur (C-H8)', ['C-H8']),
    room('SL', 'SCHLAFEN', 's', 'Schlafen am Hof'),
    room('Z1', 'ZIMMER', 'z1', 'Zimmer am Hof'),
  ],
  contract: C4_WK_STAFFEL_AZ,
  prior: WC_HOF_PRIOR + 0.2,
  refs: ['C-S9', 'C-H1', 'C-H8'],
  source_de: 'Nutzer 17.12.2026 (Staffelecke Neustadt: Streifenzimmer über die Wohnküche, Bad nach Schachtlage darunter)',
};

/** Rückfall zu ST-4Zi-L-AZ-HOF, wo das lange Zimmer am Flurende nicht passt: Flur bis zur Hoffassade (Aufschlag FLUR_LANG_PRIOR). */
export const ST_4ZI_L_AZ_HOF_FL: UnitPattern = {
  id: 'ST-4Zi-L-AZ-HOF-FL',
  label_de: '4 Zi im Staffel-L (Flur bis zur Fassade): Zimmer im Streifen von der Wohnküche, Wohnküche an der Straße durchgehend, Diele am Kern bis zum WC an der Hoffassade, Bad zwischen Schlafen und Zimmer am Hof',
  family: 'STAFFEL_ECKE',
  unitTypes: ['4Zi'],
  typologies: TYPO,
  slotKinds: ['L'],
  modes: MODES,
  requires: L_REQ,
  axiom: 'U',
  rules: [
    split('U', 'along', 'fixed', [['NCOL', NCOL], ['MAIN', S.rest(7.0)]], 'Spalte über der Kerbe | Wohnung neben dem Kern', ['C-H1']),
    split('NCOL', 'across', 'fixed', [['Z2', STRIP], ['VN', S.rest(0.5)]], 'Zimmer im Streifen vor dem Kern', ['C-H1']),
    split('MAIN', 'along', 'fixed', [['DCOL', { min: 1.55, pref: 1.8, max: 2.1 }], ['TR', S.rest(6.0)]], 'Spalte am Kern | Wohnküche, Flur und Hofzimmer', ['C-H1']),
    split('DCOL', 'across', 'fixed', [['WKF', S.rest(2.5)], ['D', { min: 2.6, pref: 3.4, max: 4.2 }], ['WC', { min: 1.4, pref: 1.8, max: 2.2 }]], 'Wohnküche vor der Diele | Diele vom Eingang zum WC | WC an der Hoffassade', ['C-H1']),
    split('TR', 'across', 'fixed', [['WK', { min: 3.4, pref: 3.9, max: 4.6 }], ['R2', S.rest(4.0)]], 'Wohnküche an der Straße | Flur und Hofzimmer', ['C-S9']),
    split('R2', 'across', 'fixed', [['FL', { min: 1.1, pref: 1.2, max: 1.4 }], ['BACK', S.rest(3.0)]], 'Flur, offen zur Diele | Zimmer am Hof', ['C-S9']),
    split('BACK', 'along', 'fixed', [['SL', { min: 3.0, pref: 3.6, max: 4.8 }], ['BA', { min: 1.6, pref: 1.9, max: 2.4 }], ['Z1', S.rest(2.6)]], 'Schlafen | Bad am Flur über dem Bad darunter | Zimmer am Hof', ['C-H8']),
    voidRule('VN'),
    room('Z2', 'ZIMMER', 'z2', 'Zimmer im Streifen, von der Wohnküche'),
    room('WKF', 'WOHNKUECHE', 'k+e+w', 'Wohnküche vor der Diele an der Straße', ['C-S9']),
    room('WK', 'WOHNKUECHE', 'k+e+w', 'Wohnküche an der Straße', ['C-S9']),
    room('D', 'DIELE', 'd', 'Diele vom Eingang zum WC', ['C-H1']),
    room('FL', 'FLUR', 'fl', 'Flur, offen zur Diele'),
    room('WC', 'WC', 'wc', 'WC am Ende der Spalte'),
    room('BA', 'BAD', 'b', 'Bad am Flur (C-H8)', ['C-H8']),
    room('SL', 'SCHLAFEN', 's', 'Schlafen am Hof'),
    room('Z1', 'ZIMMER', 'z1', 'Zimmer am Hof'),
  ],
  contract: C4_WK_STAFFEL_AZ,
  prior: FLUR_LANG_PRIOR + WC_HOF_PRIOR + 0.2,
  refs: ['C-S9', 'C-H1', 'C-H8'],
  source_de: 'Nutzer 17.12.2026 (Staffelecke Neustadt: Streifenzimmer über die Wohnküche, Bad nach Schachtlage darunter)',
};

/**
 * wie ST-4Zi-L-AZ-HOF (Bad in der Hofzeile über dem Schacht darunter), das WC rückt an den Eingang, an seiner Stelle an der Hoffassade
 * die Ankleide mit Tür vom Schlafen (Nutzer 19.12.2026, Staffel Neustadt Abschnitt 1: „WC weiter an den Eingang schieben, um an der
 * jetzigen Stelle eine Ankleide für das Schlafzimmer zu errichten“).
 */
export const ST_4ZI_L_AZ_HOF_AK: UnitPattern = {
  id: 'ST-4Zi-L-AZ-HOF-AK',
  label_de: '4 Zi im Staffel-L: Zimmer im Streifen von der Wohnküche, Wohnküche an der Straße durchgehend, kurze Diele mit WC am Eingang, Ankleide vom Schlafen an der Hoffassade, Bad zwischen Schlafen und Zimmer am Hof',
  family: 'STAFFEL_ECKE',
  unitTypes: ['4Zi'],
  typologies: TYPO,
  slotKinds: ['L'],
  modes: MODES,
  requires: L_REQ,
  axiom: 'U',
  rules: [
    split('U', 'along', 'fixed', [['NCOL', NCOL], ['MAIN', S.rest(7.0)]], 'Spalte über der Kerbe | Wohnung neben dem Kern', ['C-H1']),
    split('NCOL', 'across', 'fixed', [['Z2', STRIP], ['VN', S.rest(0.5)]], 'Zimmer im Streifen vor dem Kern', ['C-H1']),
    split('MAIN', 'along', 'fixed', [['DCOL', { min: 1.55, pref: 1.8, max: 2.1 }], ['TR', S.rest(6.0)]], 'Spalte am Kern | Wohnküche, Flur und Hofzimmer', ['C-H1']),
    split('DCOL', 'across', 'fixed', [['WKF', S.rest(2.5)], ['D', { min: 2.0, pref: 2.4, max: 3.2 }], ['WC', { min: 1.4, pref: 1.6, max: 2.0 }], ['AK', { min: 1.4, pref: 1.8, max: 2.4 }]], 'Wohnküche vor der Diele | kurze Diele am Eingang | WC an der Diele | Ankleide an der Hoffassade', ['C-H1']),
    split('TR', 'across', 'fixed', [['WK', { min: 3.4, pref: 3.9, max: 4.6 }], ['R2', S.rest(4.0)]], 'Wohnküche an der Straße | Flur und Hofzimmer', ['C-S9']),
    split('R2', 'along', 'fixed', [['NIGHT', S.rest(4.6)], ['Z1', { min: 2.7, pref: 2.8, max: 3.0 }]], 'Flur mit Schlafen und Bad | Zimmer am Flurende über die ganze Tiefe', []),
    split('NIGHT', 'across', 'fixed', [['FL', { min: 1.1, pref: 1.2, max: 1.4 }], ['BACK', S.rest(3.0)]], 'Flur, offen zur Diele | Räume am Hof', ['C-S9']),
    split('BACK', 'along', 'fixed', [['SL', { min: 3.0, pref: 3.6, max: 4.8 }], ['BA', S.rest(1.6)]], 'Schlafen neben der Ankleide | Bad am Flur über dem Bad darunter', ['C-H8']),
    voidRule('VN'),
    room('Z2', 'ZIMMER', 'z2', 'Zimmer im Streifen, von der Wohnküche'),
    room('WKF', 'WOHNKUECHE', 'k+e+w', 'Wohnküche vor der Diele an der Straße', ['C-S9']),
    room('WK', 'WOHNKUECHE', 'k+e+w', 'Wohnküche an der Straße', ['C-S9']),
    room('D', 'DIELE', 'd', 'kurze Diele vom Eingang zum Flur', ['C-H1']),
    room('FL', 'FLUR', 'fl', 'Flur, offen zur Diele'),
    room('WC', 'WC', 'wc', 'WC an der Diele nahe dem Eingang'),
    room('AK', 'ABSTELL', 'ak', 'Ankleide, Tür vom Schlafen (RFC 021)'),
    room('BA', 'BAD', 'b', 'Bad am Flur (C-H8)', ['C-H8']),
    room('SL', 'SCHLAFEN', 's', 'Schlafen am Hof'),
    room('Z1', 'ZIMMER', 'z1', 'Zimmer am Hof'),
  ],
  contract: C4_WK_STAFFEL_AZ_AK,
  prior: 0.1,
  refs: ['C-S9', 'C-H1', 'C-H8'],
  source_de: 'Nutzer 19.12.2026 (Staffelecke Neustadt: WC an den Eingang, Ankleide am Schlafen)',
};

/** Staffelecke mit Streifenzimmer an der Wohnküche: binden an die Vorlagenvariante 'arbeitszimmer' (WOHNFLUR_LIBRARY). */
export const STAFFEL_ECKE_WOHNFLUR_PATTERNS: readonly UnitPattern[] = [ST_4ZI_L_AZ, ST_4ZI_L_AZ_HOF, ST_4ZI_L_AZ_HOF_AK, ST_4ZI_L_AZ_FL, ST_4ZI_L_AZ_HOF_FL];

export const STAFFEL_ECKE_PATTERNS: readonly UnitPattern[] = [ST_2ZI_RIEGEL_A, ST_2ZI_L_A, ST_3ZI_L_DZ, ST_4ZI_L_DZ, ST_4ZI_L_DZ_HOF, ST_4ZI_L_DB];
