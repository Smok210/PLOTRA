import type { GRule, SymbolId, UnitPattern } from '@/model';
import { C2_KE_W, C3_HUB, C3_KN_HUB, C3_WK, C3_WK_ZWK, C3_WK_ANKLEIDE, C3_WK_ENSUITE, C4_FLUR, C5_FLUR } from './contracts';
import { LOGGIA_DEPTH_FIXED, S, STACK, anchor, circZone, room, split, voidRule } from './dsl';

/**
 * Durchgesteckte Wohnungen an zwei gegenüberliegenden Fassaden (Zweispänner u. ä.). Pattern frame: S = Tagseite,
 * along = parallel zur Tagfassade. Eigene Entwürfe nach Regelwerk A-12, C-H1, C-S9, D-01 – keine kopierten Pläne.
 */

const TYPO: UnitPattern['typologies'] = ['Zweispaenner', 'Einspaenner', 'Dreispaenner', 'Vierspaenner', 'Mittelgang', 'Punkthaus'];
const KINDS: UnitPattern['slotKinds'] = ['dual', 'corner', 'head', 'L'];
const MODES: UnitPattern['modes'] = ['standard', 'BF', 'R'];
const SIDE_ENTRY = "ctx.dual && (ctx.entrySide == 'W' || ctx.entrySide == 'E')";

/** Remainder of an anchored band: the piece at the day facade becomes `front`, the other one `back`. */
export function sided(lhs: SymbolId, front: SymbolId, back: SymbolId): GRule[] {
  return [
    split(lhs, 'along', 'fixed', [[front, S.rest(0)]], 'Teil an der Tagseite', ['C-S9'], { guard: "box.touches('S')", id: `${lhs}:front` }),
    split(lhs, 'along', 'fixed', [[back, S.rest(0)]], 'Teil an der Rückseite', ['D-05'], { guard: "!box.touches('S')", id: `${lhs}:back` }),
  ];
}

/** Middle band anchored at a side entry; remainders become day band (S) and night band (N). */
function midBandAxiom(mid: SymbolId, day: SymbolId, night: SymbolId, h = S.midBand()): GRule[] {
  return [
    anchor('U', 'entry', mid, S.rest(0), h, ['RA', 'RB'], 'Mittelzone am Eingang: Diele als Verteiler (C-H1, D-01)', ['C-H1', 'D-01', 'A-12']),
    ...sided('RA', day, night),
    ...sided('RB', day, night),
  ];
}

const leaves = {
  d: room('D', 'DIELE', 'd', 'Diele'),
  /** Dielenarm (second leaf of an L-shaped Diele, same tag 'd') in front of a compact WC (D3) */
  da: room('DA', 'DIELE', 'd', 'Dielenarm vor dem WC (L-förmige Diele)'),
  w: room('W', 'WOHNEN', 'w', 'Wohnen an der Tagseite (C-S9)', ['C-S9']),
  ke: room('KE', 'KUECHE', 'k+e', 'Kochen/Essen offen zum Wohnen (D-07)', ['D-07']),
  wk: room('WK', 'WOHNKUECHE', 'k+e+w', 'Wohnküche an der Fassade', ['C-S9']),
  s: room('SL', 'SCHLAFEN', 's', 'Schlafen zur ruhigen Seite (D-05)', ['D-05']),
  z1: room('Z1', 'ZIMMER', 'z1', 'Zimmer'),
  z2: room('Z2', 'ZIMMER', 'z2', 'Zimmer'),
  z3: room('Z3', 'ZIMMER', 'z3', 'Zimmer'),
  b: room('BA', 'BAD', 'b', 'Bad am Schacht (C-H8)', ['C-H8']),
  wc: room('WC', 'WC', 'wc', 'separates WC (C-H9)', ['C-H9']),
  a: room('AB', 'ABSTELL', 'a', 'Abstellraum (B-09)', ['B-09']),
  fl: room('FL', 'FLUR', 'fl', 'Nachtflur'),
};

export const Z2_2ZI_DIELE_A: UnitPattern = {
  id: 'Z2-2Zi-DIELE-a',
  label_de: '2 Zi, Diele in der Mittelzone, Wohnen zur Tagseite, Schlafen zur Rückseite',
  family: 'DIELE_MITTELZONE',
  unitTypes: ['2Zi'],
  typologies: TYPO,
  slotKinds: KINDS,
  modes: MODES,
  requires: SIDE_ENTRY,
  axiom: 'U',
  rules: [
    ...midBandAxiom('MID', 'DAY', 'NIGHT'),
    split('DAY', 'along', 'mirrorable', [['W', S.rest(3.125)], ['KE', S.kuecheEssen()]], 'Tagesband: Wohnen + Kochen/Essen (C-S9, D-07)', ['C-S9', 'D-07']),
    split('NIGHT', 'along', 'mirrorable', [['SL', S.rest(3.0)], ['AB', S.abstell()]], 'Nachtband: Schlafen, Abstell an der Diele', ['D-05', 'B-09']),
    ...circZone('MID', 'D', [{ sym: 'BA', along: S.bad(), stack: STACK.bad }], 'Mittelzone: Diele und Bad (C-H1, C-H8)'),
    leaves.d, leaves.w, leaves.ke, leaves.s, leaves.b, leaves.a,
  ],
  contract: C2_KE_W,
  prior: 0,
  refs: ['C-H1', 'D-01', 'A-12', 'C-S9'],
  source_de: 'BKG-H Entwurfsmuster (eigene Ableitung aus dem Regelwerk)',
};

export const Z2_3ZI_DIELE_MZ_A: UnitPattern = {
  id: 'Z2-3Zi-DIELE_MZ-a',
  label_de: '3 Zi, Diele als Verteiler in der Mittelzone, Bad und Abstell an der Diele',
  family: 'DIELE_MITTELZONE',
  unitTypes: ['3Zi'],
  typologies: TYPO,
  slotKinds: KINDS,
  modes: MODES,
  requires: SIDE_ENTRY,
  axiom: 'U',
  rules: [
    ...midBandAxiom('MID', 'DAY', 'NIGHT'),
    split('DAY', 'along', 'mirrorable', [['W', S.rest(3.125)], ['KE', S.kuecheEssen()]], 'Tagesband: Wohnen + Kochen/Essen (C-S9)', ['C-S9', 'D-07']),
    split('NIGHT', 'along', 'mirrorable', [['SL', S.schlafen()], ['Z1', S.zimmer()], ['AB', S.abstell()]], 'Nachtband: Schlafen + Zimmer (D-05), Abstell an der Diele', ['D-05', 'B-09']),
    ...circZone('MID', 'D', [{ sym: 'BA', along: S.bad(), stack: STACK.bad }], 'Mittelzone: Diele und Bad (C-H1, C-H8)'),
    leaves.d, leaves.w, leaves.ke, leaves.s, leaves.z1, leaves.b, leaves.a,
  ],
  contract: C3_HUB,
  prior: 0,
  refs: ['C-H1', 'D-01', 'A-12'],
  source_de: 'BKG-H Entwurfsmuster (eigene Ableitung aus dem Regelwerk)',
};

export const Z2_3ZI_KERN_A: UnitPattern = {
  id: 'Z2-3Zi-KERN-a',
  label_de: '3 Zi, Sanitärkern (Bad) am Schacht neben der Wohnungstür, L-förmige Diele in der Mittelzone',
  family: 'DIELE_MITTELZONE',
  unitTypes: ['3Zi'],
  typologies: TYPO,
  slotKinds: KINDS,
  modes: MODES,
  requires: SIDE_ENTRY,
  axiom: 'U',
  rules: [
    ...midBandAxiom('MID', 'DAY', 'NIGHT'),
    split('DAY', 'along', 'mirrorable', [['W', S.rest(3.125)], ['KE', S.kuecheEssen()]], 'Tagesband (C-S9)', ['C-S9']),
    split('NIGHT', 'along', 'mirrorable', [['SL', S.schlafen()], ['Z1', S.zimmer()], ['AB', S.abstell()]], 'Nachtband (D-05)', ['D-05']),
    split('MID', 'along', 'mirrorable', [['D', S.rest(1.5)], ['KC', { min: 1.875, pref: 2.375, max: 3.0 }]], 'Mittelzone: Diele und Sanitärkern am Eingang', ['C-H1', 'C-H8']),
    split('KC', 'across', 'mirrorable', [['DK', { min: 1.25, pref: 1.5, max: 2.0 }], ['BA', S.rest(1.875)]], 'Sanitärkern: Bad am Schacht, Dielenteil an der Wohnungstür (C-H8, C-H1)', ['C-H8', 'C-H1']),
    room('DK', 'DIELE', 'd', 'Diele (Teil an der Wohnungstür)', ['C-H1']),
    leaves.d, leaves.w, leaves.ke, leaves.s, leaves.z1, leaves.b, leaves.a,
  ],
  contract: C3_HUB,
  prior: 0.05,
  refs: ['C-H8', 'C-H1'],
  source_de: 'BKG-H Entwurfsmuster (eigene Ableitung aus dem Regelwerk)',
};

export const Z2_3ZI_DURCH_A: UnitPattern = {
  id: 'Z2-3Zi-DURCH-a',
  label_de: '3 Zi, durchgesteckter Tagesstreifen über die volle Tiefe, Nachtspalte mit Diele',
  family: 'DURCHWOHNEN',
  unitTypes: ['3Zi'],
  typologies: TYPO,
  slotKinds: KINDS,
  modes: MODES,
  requires: 'ctx.dual && ctx.width >= 9',
  axiom: 'U',
  rules: [
    split('U', 'along', 'mirrorable', [['NIGHTC', { min: 6.0, rest: true }], ['DAYC', { min: 4.2, pref: 4.8, max: 6.0, snap: 'axis' }]], 'Tagesstreifen über volle Tiefe (A-12)', ['A-12']),
    split('DAYC', 'across', 'fixed', [['W', S.rest(4.0)], ['KE', { min: 3.2, pref: 4.0, max: 5.0 }]], 'Wohnen zur Tagseite, Kochen/Essen zur Rückseite (C-S9)', ['C-S9']),
    anchor('NIGHTC', 'entry', 'D', S.rest(0), { min: 1.4, pref: 1.8, max: 2.6 }, ['NA', 'NB'], 'Diele quer durch die Nachtspalte (C-H1)', ['C-H1', 'D-01']),
    ...sided('NA', 'SL', 'NBAND'),
    ...sided('NB', 'SL', 'NBAND'),
    split('NBAND', 'along', 'mirrorable', [['Z1', S.rest(2.6)], ['BA', S.bad()], ['AB', S.abstell()]], 'Zimmer, Bad und Abstell an der Diele', ['C-H3', 'C-H8']),
    leaves.d, leaves.w, leaves.ke, leaves.s, leaves.z1, leaves.b, leaves.a,
  ],
  contract: C3_HUB,
  prior: 0.05,
  refs: ['A-12', 'C-S9', 'C-H1'],
  source_de: 'BKG-H Entwurfsmuster (architektur-generator §4.9 Beispiel)',
};

/**
 * Nutzer 04.11.2026 (Kalibrierung Paar 4, Doppel-Zweispänner G2): „Bad und HWR tauschen. Tageslichtbad besser als
 * innenliegendes Bad. Zimmer rechteckig. Der kleine Anhang nahe Eingang wird der Diele als Garderobe zugeschlagen.“
 * Zweispänner whose stair core sits as a notch in the unit's back corner, entry at the notch's front edge (the side-entry
 * patterns do not apply there, so the zone search planned it with an inner bath and an L-shaped Zimmer). Pattern frame:
 * notch at x low / back (N), party wall at x low, gable (end units) at x high.
 *  - Nachtband: Kerbe | Tageslichtbad an der Rückfassade neben dem Treppenhaus | Schlafen in der Ecke
 *  - Mittelzone: Diele über die Breite bis zur Trennwand (Garderobe unter dem Treppenhaus) | HWR/Abstellraum innen
 *  - Tagband: Zimmer als Rechteck an der Trennwand | Wohnküche
 */
export const Z2_3ZI_KERBE_A: UnitPattern = {
  id: 'Z2-3Zi-KERBE-a',
  label_de: '3 Zi am Treppenhaus in der Ecke: Tageslichtbad neben dem Treppenhaus, Diele mit Garderobe, Zimmer rechteckig',
  family: 'DIELE_MITTELZONE',
  unitTypes: ['3Zi'],
  typologies: ['Zweispaenner'],
  slotKinds: ['dual', 'head'],
  modes: MODES,
  // depth ≤ 12,5 m: the bands are made for ≈ 12-m Riegel – on the 16-m G9 the day band became 8,4 m deep (Zimmer 25,8 m²)
  requires: "ctx.dual && ctx.entrySide == 'N' && ctx.depth >= 11 && ctx.depth <= 12.5 && ctx.width >= 6.5 && ctx.width <= 8.5",
  axiom: 'U',
  rules: [
    // the night band snaps to the underside of the stair core (entry line); the Mittelzone below it has a fixed depth, so
    // Diele, Wohnküche and Zimmer share one line in every unit of both houses (Nutzer 04.11.2026: „Höhen der beiden Häuser
    // variieren leicht … WK rechts minimal tiefer als beim linken Haus“)
    split('U', 'across', 'fixed', [['LOWER', S.rest(6.0)], ['NIGHT', { min: 5.0, pref: 5.0, max: 5.0 }]], 'Unterer Teil bis zur Unterkante des Treppenhauses (Eingang), Nachtband in der Tiefe des Treppenhauses (5,0 m)', ['D-05', 'C-H1']),
    split('LOWER', 'across', 'fixed', [['DAY', S.rest(4.5)], ['MID', { min: 1.625, pref: 1.625, max: 1.625 }]], 'Tagband, Mittelzone fest 1,625 m unter dem Treppenhaus (Bewegungsfläche vor der Wohnungstür)', ['D-05', 'C-H1']),
    // the notch column snaps to the void edge; two preferred widths cover the core halves of the Zweispänner
    ...[2.125, 2.25].map((w, i) => split('NIGHT', 'along', 'fixed', [['VN', { min: 1.5, pref: w, max: 3.0 }], ['BA', { min: 1.5, pref: 1.75, max: 2.0 }], ['SL', S.rest(3.0)]], 'Nachtband: Treppenhaus, Tageslichtbad daneben, Schlafen in der Ecke', ['D-05', 'C-H8'], { id: `NIGHT:split${i}` })),
    // Nutzer 04.11.2026: „Bad kann auch gekürzt werden, um dort eine Garderobe davor einzurichten“ – the bath column split
    // into a Garderobe (Dielenarm at the Diele) and a shorter Tageslichtbad at the facade; competes with the full-depth bath
    ...[2.125, 2.25].map((w, i) => split('NIGHT', 'along', 'fixed', [['VN', { min: 1.5, pref: w, max: 3.0 }], ['BC', { min: 1.5, pref: 1.75, max: 2.0 }], ['SL', S.rest(3.0)]], 'Nachtband: Treppenhaus, Garderobe mit Bad dahinter, Schlafen in der Ecke', ['D-05', 'C-H8'], { id: `NIGHT:gard${i}` })),
    split('BC', 'across', 'fixed', [['DG', { min: 1.625, pref: 2.0, max: 2.25 }], ['BA', S.rest(2.5)]], 'Garderobe an der Diele, gekürztes Tageslichtbad an der Fassade', ['C-H1', 'C-H8']),
    room('DG', 'DIELE', 'd', 'Garderobe vor dem Bad (Dielenarm)', ['C-H1']),
    voidRule('VN'),
    split('MID', 'along', 'fixed', [['D', S.rest(4.0)], ['AB', { min: 1.25, pref: 1.75, max: 2.25 }]], 'Mittelzone: Diele bis zur Trennwand (Garderobe unter dem Treppenhaus), HWR/Abstellraum innen', ['C-H1', 'B-09']),
    split('DAY', 'along', 'fixed', [['Z1', { min: 2.625, pref: 2.75, max: 3.125 }], ['WK', S.rest(3.6)]], 'Tagband: Zimmer als Rechteck an der Trennwand, Wohnküche', ['C-S9']),
    room('D', 'DIELE', 'd', 'Diele mit Garderobe unter dem Treppenhaus', ['C-H1']),
    room('AB', 'ABSTELL', 'a', 'HWR/Abstellraum innen an der Diele (B-09)', ['B-09']),
    room('BA', 'BAD', 'b', 'Tageslichtbad an der Fassade neben dem Treppenhaus (eigener Schacht)', ['C-H8']),
    room('SL', 'SCHLAFEN', 's', 'Schlafen in der Ecke (D-05)', ['D-05']),
    room('Z1', 'ZIMMER', 'z1', 'Zimmer als Rechteck an der Trennwand'),
    room('WK', 'WOHNKUECHE', 'k+e+w', 'Wohnküche an der Tagseite', ['C-S9']),
  ],
  contract: C3_WK,
  prior: 0.05,
  refs: ['C-H1', 'C-H8', 'D-05'],
  source_de: 'BKG-H Entwurfsmuster nach Nutzerkorrektur (Kalibrierung 04.11.2026, Paar 4)',
};

/**
 * Variant of Z2-3Zi-KERBE-a with the kitchen as a separable Küchenzeile in the Mittelzone (where KERBE-a has the HWR),
 * open to Wohnen/Essen below: the Wohnküche beside the Zimmer is only ≈ 4,2 m wide, too narrow for a kitchen column at the
 * facade (kitchenVariants) and for sofa + TV wall + Essplatz in one room (B-05, EV-KUECHE-ZONE in every unit, G2-BY
 * 04.11.2026). Wohnen/Essen takes the whole width beside the Zimmer; storage in the cellar/niches (D1, Nutzer 04.11.2026).
 */
export const Z2_3ZI_KERBE_B: UnitPattern = {
  ...Z2_3ZI_KERBE_A,
  id: 'Z2-3Zi-KERBE-b',
  label_de: '3 Zi am Treppenhaus in der Ecke, Küchenzeile in der Mittelzone offen zum Wohnen/Essen, Wohnen/Essen über die Breite',
  rules: [
    ...Z2_3ZI_KERBE_A.rules.filter((r) => !['DAY', 'WK', 'MID', 'AB'].includes(r.lhs)),
    split('MID', 'along', 'fixed', [['D', S.rest(4.0)], ['K', { min: 2.0, pref: 2.4, max: 2.875 }]], 'Mittelzone: Diele bis zur Trennwand (Garderobe), Küchenzeile offen zum Wohnen/Essen (D4)', ['C-H1', 'D-07']),
    split('DAY', 'along', 'fixed', [['Z1', { min: 2.625, pref: 2.75, max: 3.125 }], ['EW', S.rest(4.0)]], 'Tagband: Zimmer als Rechteck an der Trennwand, Wohnen/Essen über die Breite', ['C-S9']),
    room('EW', 'WOHNEN', 'e+w', 'Wohnen/Essen an der Fassade (Sofa, TV-Wand, Essplatz)', ['C-S9']),
    room('K', 'KUECHE', 'k', 'Küchenzeile in der Mittelzone, offen zum Wohnen/Essen (abtrennbar)', ['D-07']),
  ],
  contract: C3_KN_HUB,
  prior: 0.05,
  source_de: 'BKG-H Entwurfsmuster nach Nutzerkorrektur (Kalibrierung 04.11.2026, Paar 4), Küchenzeile in der Mittelzone',
};

/** Night-band split of the KERBE patterns: notch column snapped to the void edge, `col` beside it, Schlafen in the corner. */
const kerbeNight = (col: SymbolId, w: { min: number; pref: number; max: number }, why: string, tag: string): GRule[] =>
  [2.125, 2.25].map((v, i) => split('NIGHT', 'along', 'fixed', [['VN', { min: 1.5, pref: v, max: 3.0 }], [col, w], ['SL', S.rest(3.0)]], why, ['D-05', 'C-H8'], { id: `NIGHT:${tag}${i}` }));
const KERBE_KEEP = (drop: readonly string[]) => Z2_3ZI_KERBE_A.rules.filter((r) => !drop.includes(r.lhs));

/**
 * RFC 021 (Nutzer 04.11.2026: „zwei Bäder hintereinander (En Suite an der Fassade)“): the column beside the stair core
 * holds the bath at the Diele (inside) and the en-suite bath of the Schlafen at the facade, one shaft for both.
 */
export const Z2_3ZI_KERBE_C: UnitPattern = {
  ...Z2_3ZI_KERBE_A,
  id: 'Z2-3Zi-KERBE-c',
  label_de: '3 Zi am Treppenhaus in der Ecke: zwei Bäder hintereinander (Bad an der Diele, En-Suite-Bad an der Fassade)',
  rules: [
    ...KERBE_KEEP(['NIGHT', 'BC', 'DG', 'BA']),
    ...kerbeNight('BC2', { min: 1.875, pref: 2.0, max: 2.125 }, 'Nachtband: Treppenhaus, zwei Bäder hintereinander, Schlafen in der Ecke', 'ens'),
    split('BC2', 'across', 'fixed', [['BI', { min: 2.375, pref: 2.5, max: 2.625 }], ['BE', S.rest(2.375)]], 'Bad an der Diele, En-Suite-Bad an der Fassade (gemeinsamer Strang)', ['C-H8']),
    room('BI', 'BAD', 'b', 'Bad an der Diele (innenliegend, Strang mit dem En-Suite-Bad)', ['C-H8']),
    room('BE', 'BAD', 'b2', 'En-Suite-Bad an der Fassade, Tür vom Schlafen', ['C-H8']),
  ],
  contract: C3_WK_ENSUITE,
  prior: 0.1,
  source_de: 'BKG-H Entwurfsmuster nach Nutzervorschlag (04.11.2026): zwei Bäder hintereinander',
};

/**
 * RFC 021 (Nutzer 04.11.2026: „Bad und HWR wieder getauscht. Dann teilen sich Bad und Wohnküche einen Schacht, HWR zum
 * Flur über die halbe Tiefe und der Teil dahinter wird die Ankleide vom Schlafen“).
 */
export const Z2_3ZI_KERBE_D: UnitPattern = {
  ...Z2_3ZI_KERBE_A,
  id: 'Z2-3Zi-KERBE-d',
  label_de: '3 Zi am Treppenhaus in der Ecke: Bad in der Mittelzone am Schacht der Wohnküche, HWR an der Diele, Ankleide am Schlafen',
  rules: [
    ...KERBE_KEEP(['NIGHT', 'BC', 'DG', 'BA', 'MID', 'AB']),
    ...kerbeNight('HC', { min: 1.5, pref: 1.75, max: 2.0 }, 'Nachtband: Treppenhaus, HWR und Ankleide hintereinander, Schlafen in der Ecke', 'ak'),
    split('HC', 'across', 'fixed', [['HA', { min: 1.5, pref: 2.25, max: 2.75 }], ['AK', S.rest(1.75)]], 'HWR zur Diele über die halbe Tiefe, Ankleide dahinter zum Schlafen', ['B-09']),
    split('MID', 'along', 'fixed', [['D', S.rest(4.0)], ['BA', { min: 2.625, pref: 2.625, max: 2.875 }]], 'Mittelzone: Diele bis zur Trennwand, Bad am Schacht der Wohnküche (≥ 2,625 m breit, damit es in die feste Mittelzone passt)', ['C-H1', 'C-H8']),
    room('HA', 'ABSTELL', 'a', 'HWR/Abstellraum an der Diele (B-09)', ['B-09']),
    room('AK', 'ABSTELL', 'ak', 'Ankleide, Tür vom Schlafen (RFC 021)'),
    room('BA', 'BAD', 'b', 'Bad in der Mittelzone, Strang mit der Küche der Wohnküche', ['C-H8']),
  ],
  contract: C3_WK_ANKLEIDE,
  prior: 0.1,
  source_de: 'BKG-H Entwurfsmuster nach Nutzervorschlag (04.11.2026): Bad am Küchenschacht, HWR und Ankleide',
};

/** Loggia column between the night column and the living room (RFC 017 § 11, „Raumtrenner“): ≈ 2,5 axes wide, 2,0–3,0 m deep. */
const LOGGIA_COL_RT = { min: 2.5, pref: 3.0, max: 3.5 };
/** common fixed loggia depth (dsl.ts) */
const LOGGIA_DEPTH_RT = LOGGIA_DEPTH_FIXED;

/**
 * RFC 017 § 11 – Loggia als Raumtrenner (SD v3: 40 % der Loggien liegen zwischen zwei Aufenthaltsräumen, am häufigsten
 * Schlafen + Wohnen): wie Z2-3Zi-DURCH-a, aber an der Tagseite sitzt zwischen dem Schlafen der Nachtspalte und dem
 * Wohnen eine eingeschnittene Loggia; der Rest der Loggia-Spalte gehört zum Wohnen (L). Beide Räume bekommen Fenster
 * in die Loggia, die Fenstertür liegt am Wohnen (C3_HUB door w–f). Für tiefe Einheiten (≥ 12 m; der Auslöser in
 * gen/unit index.ts bevorzugt die Loggia ab 14 m Tiefe) – die Loggia verkürzt die belichtete Tiefe des Wohnens.
 */
export const Z2_3ZI_DURCH_A_LO: UnitPattern = {
  ...Z2_3ZI_DURCH_A,
  id: 'Z2-3Zi-DURCH-a-LO',
  label_de: '3 Zi durchgesteckt, Loggia als Raumtrenner zwischen Schlafen und Wohnen an der Tagseite',
  requires: 'ctx.dual && ctx.width >= 12.5 && ctx.depth >= 12',
  rules: [
    ...Z2_3ZI_DURCH_A.rules.filter((r) => r.lhs !== 'DAYC' && r.lhs !== 'U'),
    // the day column carries the loggia column (3,0–3,5 m) beside the living room (≥ 4,0 m)
    split('U', 'along', 'mirrorable', [['NIGHTC', { min: 6.0, rest: true }], ['DAYC', { min: 6.5, pref: 7.5, max: 9.0, snap: 'axis' }]], 'Tagesstreifen mit Loggia-Spalte über volle Tiefe (A-12)', ['A-12']),
    split('DAYC', 'across', 'fixed', [['DAYS', S.rest(4.0)], ['KE', { min: 3.2, pref: 4.0, max: 5.0 }]], 'Tagband mit Loggia und Wohnen zur Tagseite, Kochen/Essen zur Rückseite (C-S9)', ['C-S9']),
    // the loggia column lies at the side of the night column: the day column touching the east edge of the slot has the
    // night column to its west (loggia first), the one touching the west edge has it to its east (loggia last)
    split('DAYS', 'along', 'fixed', [['LOGC', LOGGIA_COL_RT], ['W', S.rest(4.0)]], 'Loggia zwischen Schlafen und Wohnen, Wohnen daneben', ['B-10', 'C-S9'], { guard: "box.touches('E')", id: 'DAYS:east' }),
    split('DAYS', 'along', 'fixed', [['W', S.rest(4.0)], ['LOGC', LOGGIA_COL_RT]], 'Wohnen, Loggia zwischen Wohnen und Schlafen', ['B-10', 'C-S9'], { guard: "!box.touches('E')", id: 'DAYS:west' }),
    split('LOGC', 'across', 'fixed', [['LO', LOGGIA_DEPTH_RT], ['WB', S.rest(1.0)]], 'Loggia an der Tagseite, Wohnen dahinter (Teil des L)', ['B-10']),
    room('LO', 'FREISITZ', 'f', 'Loggia als Raumtrenner zwischen Schlafen und Wohnen (B-10)', ['B-10']),
    room('WB', 'WOHNEN', 'w', 'Wohnen hinter der Loggia (Teil des L)', ['C-S9']),
  ],
  freisitz: 'loggia',
  prior: 0.05,
};

export const Z2_3ZI_WK_A: UnitPattern = {
  id: 'Z2-3Zi-WK-a',
  label_de: '3 Zi, Wohnküche an der Tagfassade, Diele in der Mittelzone',
  family: 'DIELE_MITTELZONE',
  unitTypes: ['3Zi'],
  typologies: TYPO,
  slotKinds: KINDS,
  modes: MODES,
  requires: `${SIDE_ENTRY} && ctx.width <= 9.5`,
  axiom: 'U',
  rules: [
    ...midBandAxiom('MID', 'DAY', 'NIGHT'),
    split('DAY', 'along', 'fixed', [['WK', S.rest(3.125)]], 'Wohnküche über die Tagfassade (C-S9)', ['C-S9']),
    split('NIGHT', 'along', 'mirrorable', [['SL', S.schlafen()], ['Z1', S.zimmer()], ['AB', S.abstell()]], 'Nachtband (D-05)', ['D-05']),
    ...circZone('MID', 'D', [{ sym: 'BA', along: S.bad(), stack: STACK.bad }], 'Mittelzone'),
    leaves.d, leaves.wk, leaves.s, leaves.z1, leaves.b, leaves.a,
  ],
  contract: C3_WK,
  prior: 0.1,
  refs: ['C-S9', 'C-H1'],
  source_de: 'BKG-H Entwurfsmuster (eigene Ableitung aus dem Regelwerk)',
};

// Nutzer 19.12.2026 (lange, schmale Flure vermeiden): Z2-3Zi-WK-a läuft mit der Diele durch die ganze Mittelzone (5–5,5 m bis
// zum fernen Schlafen). Hier bleibt die Diele am Eingang kurz: Schlafen und Bad an der Diele, das Zimmer geht von der Wohnküche ab,
// deren Kochnische den Rest der Mittelzone einnimmt (kein Abstellraum: keine zertifizierte Instanz mit Abstell an der Wohnküche).
export const Z2_3ZI_WK_B: UnitPattern = {
  id: 'Z2-3Zi-WK-b',
  label_de: '3 Zi, kurze Diele am Eingang, Zimmer von der Wohnküche, Kochnische in der Mittelzone',
  family: 'DIELE_MITTELZONE',
  unitTypes: ['3Zi'],
  typologies: TYPO,
  slotKinds: KINDS,
  modes: MODES,
  requires: `${SIDE_ENTRY} && ctx.width <= 9.5`,
  axiom: 'U',
  rules: [
    ...midBandAxiom('MID', 'DAY', 'NIGHT'),
    split('DAY', 'along', 'fixed', [['WK', S.rest(3.125)]], 'Wohnküche über die Tagfassade (C-S9)', ['C-S9']),
    split('NIGHT', 'along', 'mirrorable', [['SL', S.schlafen()], ['Z1', S.zimmer()]], 'Schlafen an der Diele, Zimmer an der Kochnische', ['D-05']),
    anchor('MID', 'entry', 'D', { min: 1.5, pref: 2.0, max: 2.5 }, S.rest(0), ['MX'], 'kurze Diele am Eingang (Nutzer 19.12.2026)', ['C-H1']),
    split('MX', 'along', 'mirrorable', [['BA', S.bad()], ['WKR', S.rest(1.75)]], 'Bad an der Diele, Kochnische der Wohnküche dahinter', ['C-H8', 'C-S9']),
    room('WKR', 'WOHNKUECHE', 'k+e+w', 'Kochnische der Wohnküche in der Mittelzone', ['C-S9']),
    leaves.d, leaves.wk, leaves.s, leaves.z1, leaves.b,
  ],
  contract: C3_WK_ZWK,
  prior: 0.1,
  refs: ['C-S9', 'C-H1'],
  source_de: 'eigene Ableitung (Nutzer 19.12.2026: kurze Diele, Wohnküche als Verteiler)',
};

export const Z2_3ZI_SCHALT_A: UnitPattern = {
  id: 'Z2-3Zi-SCHALT-a',
  label_de: '3 Zi, Zimmer als Schaltzimmer an der Wohnungstrennwand, direkt von der Diele',
  family: 'DIELE_MITTELZONE',
  unitTypes: ['3Zi'],
  typologies: TYPO,
  slotKinds: KINDS,
  modes: MODES,
  requires: SIDE_ENTRY,
  axiom: 'U',
  rules: [
    ...midBandAxiom('MID', 'DAY', 'NIGHT'),
    split('DAY', 'along', 'mirrorable', [['W', S.rest(3.125)], ['KE', S.kuecheEssen()]], 'Tagesband (C-S9)', ['C-S9']),
    anchor('NIGHT', 'party', 'Z1', { min: 2.6, pref: 3.0, max: 3.8 }, S.rest(0), ['NR'], 'Schaltzimmer an der Trennwand (später zuschaltbar)', ['D-05']),
    split('NR', 'along', 'mirrorable', [['SL', S.rest(3.0)], ['AB', S.abstell()]], 'Schlafen, Abstell an der Diele', ['D-05']),
    ...circZone('MID', 'D', [{ sym: 'BA', along: S.bad(), stack: STACK.bad }], 'Mittelzone'),
    leaves.d, leaves.w, leaves.ke, leaves.s, leaves.z1, leaves.b, leaves.a,
  ],
  contract: C3_HUB,
  prior: 0.1,
  refs: ['C-H1', 'D-05'],
  source_de: 'BKG-H Entwurfsmuster (Schaltzimmer-Prinzip, eigene Ableitung)',
};

/**
 * Nachtflur: Verteilerband am Eingang = Diele (am Eingang) + Flur. Unter der Diele Wohnen, unter dem Flur Kochen/Essen,
 * Abstell und Bad; über der Diele das WC, über dem Flur die Schlafräume.
 */
function nachtflurRules(night: [SymbolId, ReturnType<typeof S.zimmer>][]): GRule[] {
  return [
    ...midBandAxiom('MID', 'DAY', 'NIGHT', { min: 1.4, pref: 1.8, max: 2.8 }),
    split('MID', 'along', 'mirrorable', [['D', { min: 1.8, pref: 2.4, max: 3.4 }], ['FL', S.rest(1.1)]], 'Diele am Eingang, Nachtflur (C-H1, C-H3)', ['C-H1', 'C-H3']),
    split('DAY', 'along', 'mirrorable', [['W', S.rest(3.125)], ['KE', S.kuecheEssen()], ['AB', S.abstell()], ['BA', S.bad()]], 'Tagseite: Wohnen unter der Diele, Bad und Abstell am Flur', ['C-S9', 'C-H8'], { id: 'DAY:split:a' }),
    split('DAY', 'along', 'mirrorable', [['W', S.rest(3.125)], ['KE', S.kuecheEssen()], ['BA', S.bad()], ['AB', S.abstell()]], 'Tagseite: Wohnen unter der Diele, Bad näher am Schacht', ['C-S9', 'C-H8'], { id: 'DAY:split:b', cost: 0.02 }),
    split('NIGHT', 'along', 'mirrorable', [['WCC', { min: 1.375, pref: 1.375, max: 1.5 }], ...night], 'Rückseite: WC an der Diele, Schlafräume am Flur (D-05, C-H9)', ['D-05', 'C-H9']),
    // D3 (RFC 011): the WC never takes the whole night-band depth (≤ 3,8 m²) – Dielenarm at the middle zone, WC behind
    // it at the facade (window); the Diele becomes L-shaped
    split('WCC', 'across', 'fixed', [['DA', S.rest(0.9)], ['WC', { min: 1.5, pref: 1.625, max: 1.75 }]], 'WC kompakt hinter einem Dielenarm (D3: höchstens 3,8 m²)', ['EV-WC-MAX', 'C-H9']),
  ];
}

export const Z2_4ZI_NACHTFLUR_A: UnitPattern = {
  id: 'Z2-4Zi-NACHTFLUR-a',
  label_de: '4 Zi, Diele mit WC am Eingang, Nachtflur vor drei Schlafräumen, Bad am Flur',
  family: 'NACHTFLUR',
  unitTypes: ['4Zi'],
  typologies: TYPO,
  slotKinds: KINDS,
  modes: MODES,
  requires: SIDE_ENTRY,
  axiom: 'U',
  rules: [
    ...nachtflurRules([
      ['SL', S.schlafen()],
      ['Z1', S.zimmer()],
      ['Z2', S.zimmer()],
    ]),
    leaves.d, leaves.w, leaves.ke, leaves.s, leaves.z1, leaves.z2, leaves.b, leaves.wc, leaves.da, leaves.a, leaves.fl,
  ],
  contract: C4_FLUR,
  prior: 0,
  refs: ['C-H3', 'C-H9', 'D-01'],
  source_de: 'BKG-H Entwurfsmuster (eigene Ableitung aus dem Regelwerk)',
};

/**
 * Phase C Fixer 2 (review „noch kein 4 Zi“, PHASE-C §3): 4 Zi with one bedroom in the deep day band. The G1 end slot
 * (12,15 × 12,30 m, entrance 7,3–8,8 m behind the day facade) has a night band of ≈ 3,8 m depth and 10,8 m length –
 * too short for WC + Schlafen + 2 Zimmer (Z2-4Zi-NACHTFLUR-a needs ≈ 11,1 m). Here one bedroom sits at the day
 * facade at the end of the Nachtflur – the Schlafen, so that it stays the largest night room in the deep day band –, the
 * Bad moves into the night band next to the WC (towards the shaft at the entrance side) and the Abstellraum closes the
 * Flur in the middle zone. Same contract C4_FLUR (doors from the Flur).
 */
export const Z2_4ZI_TAGZIMMER_A: UnitPattern = {
  id: 'Z2-4Zi-TAGZIMMER-a',
  label_de: '4 Zi, Diele mit WC am Eingang, Nachtflur bis zur Tagseite, Schlafen an der Tagfassade',
  family: 'NACHTFLUR',
  unitTypes: ['4Zi'],
  typologies: TYPO,
  slotKinds: KINDS,
  modes: MODES,
  requires: SIDE_ENTRY,
  axiom: 'U',
  rules: [
    ...midBandAxiom('MID', 'DAY', 'NIGHT', { min: 1.4, pref: 1.8, max: 2.8 }),
    split('MID', 'along', 'mirrorable', [['D', { min: 1.8, pref: 2.4, max: 3.4 }], ['FL', S.rest(1.1)], ['AB', S.abstell()]], 'Diele am Eingang, Nachtflur, Abstellraum am Flurende (C-H1, C-H3, B-09)', ['C-H1', 'C-H3', 'B-09']),
    // the day band is deep (up to ≈ 7 m in G1): the Schlafen (main bedroom, the largest night room) sits there and
    // stays narrow; the two Zimmer share the night band (room hierarchy, Fixer 2); Wohnen takes the rest
    split('DAY', 'along', 'mirrorable', [['W', S.rest(3.125)], ['KE', S.kuecheEssen()], ['SL', { min: 2.75, pref: 2.875, max: 3.125 }]], 'Tagseite: Wohnen unter der Diele, Kochen/Essen, Schlafen am Flurende (C-S9)', ['C-S9', 'D-07']),
    split('NIGHT', 'along', 'mirrorable', [['WCC', { min: 1.375, pref: 1.375, max: 1.5 }], ['BA', S.bad()], ['Z1', S.zimmer()], ['Z2', S.zimmer()]], 'Rückseite: WC und Bad an der Diele (Schacht), Zimmer am Flur (D-05, C-H8, C-H9)', ['D-05', 'C-H8', 'C-H9']),
    split('WCC', 'across', 'fixed', [['DA', S.rest(0.9)], ['WC', { min: 1.5, pref: 1.625, max: 1.75 }]], 'WC kompakt hinter einem Dielenarm (D3: höchstens 3,8 m²)', ['EV-WC-MAX', 'C-H9']),
    leaves.d, leaves.w, leaves.ke, leaves.s, leaves.z1, leaves.z2, leaves.b, leaves.wc, leaves.da, leaves.a, leaves.fl,
  ],
  contract: C4_FLUR,
  prior: 0.02,
  refs: ['C-H3', 'C-H8', 'C-H9', 'D-01'],
  source_de: 'BKG-H Entwurfsmuster (eigene Ableitung aus dem Regelwerk)',
};

export const Z2_5ZI_NACHTFLUR_A: UnitPattern = {
  id: 'Z2-5Zi-NACHTFLUR-a',
  label_de: '5 Zi, Diele mit WC, Nachtflur vor vier Schlafräumen',
  family: 'NACHTFLUR',
  unitTypes: ['5Zi'],
  typologies: TYPO,
  slotKinds: KINDS,
  modes: MODES,
  requires: `${SIDE_ENTRY} && ctx.width >= 12`,
  axiom: 'U',
  rules: [
    ...nachtflurRules([
      ['SL', S.schlafen()],
      ['Z1', S.zimmer()],
      ['Z2', S.zimmer()],
      ['Z3', S.zimmer()],
    ]),
    leaves.d, leaves.w, leaves.ke, leaves.s, leaves.z1, leaves.z2, leaves.z3, leaves.b, leaves.wc, leaves.da, leaves.a, leaves.fl,
  ],
  contract: C5_FLUR,
  prior: 0,
  refs: ['C-H3', 'C-H9'],
  source_de: 'BKG-H Entwurfsmuster (eigene Ableitung aus dem Regelwerk)',
};
