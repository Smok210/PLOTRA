import type { UnitPattern } from '@/model';
import type { GRule, SymbolId } from '@/model';
import { C1_WK, C2_KE_W, C2_WK, C3_HUB, C3_WK, C3_WK_NOA } from './contracts';
import { LOGGIA_DEPTH_FIXED, S, STACK, anchor, circZone, room, split } from './dsl';

/**
 * Einseitig orientierte Wohnungen (Dreispänner-Mitte, Laubengang): alle Aufenthaltsräume an der Tagfassade (C-H6),
 * Diele und Nassräume in der rückwärtigen Zone am Eingang. Laubengang: keine Schlafraumfenster zur Galerie (C-H7).
 */

const MODES: UnitPattern['modes'] = ['standard', 'BF', 'R'];
const BACK_ENTRY = "ctx.entrySide == 'N'";

const leaves = {
  d: room('D', 'DIELE', 'd', 'Diele am Eingang (C-H1)', ['C-H1']),
  w: room('W', 'WOHNEN', 'w', 'Wohnen an der Tagfassade (C-S9)', ['C-S9']),
  ke: room('KE', 'KUECHE', 'k+e', 'Kochen/Essen'),
  wk: room('WK', 'WOHNKUECHE', 'k+e+w', 'Wohnküche an der Fassade', ['C-S9']),
  s: room('SL', 'SCHLAFEN', 's', 'Schlafen an der Tagfassade (C-H6)', ['C-H6']),
  z1: room('Z1', 'ZIMMER', 'z1', 'Zimmer an der Tagfassade (C-H6)', ['C-H6']),
  b: room('BA', 'BAD', 'b', 'Bad (C-H8)', ['C-H8']),
  a: room('AB', 'ABSTELL', 'a', 'Abstellraum (B-09)', ['B-09']),
  w1: room('W1', 'WOHNEN', 'k+w', 'Wohn-Schlafraum mit Kochnische', ['C-S9']),
  dc: room('DC', 'DIELE', 'd', 'Diele (Gang vor den Aufenthaltsräumen)', ['C-H1']),
};

/**
 * T-förmige Diele: Gang (DC) entlang der Vorderzeile, Dielenarm (D) bis zur Wohnungstür, Bad und Abstell
 * beiderseits des Arms an der Galerie. Alle Räume grenzen an die Diele (C-H1, C-H3).
 */
function dieleT(lhs: SymbolId): GRule[] {
  return [
    split(lhs, 'across', 'fixed', [['DC', { min: 1.5, pref: 1.5, max: 1.875 }], [`${lhs}_R`, S.rest(1.875)]], 'Dielengang vor den Aufenthaltsräumen', ['C-H1']),
    anchor(`${lhs}_R`, 'entry', 'D', { min: 1.25, pref: 1.625, max: 2.5 }, S.rest(0), ['BA', 'AB'], 'Dielenarm bis zur Wohnungstür, Bad und Abstell beidseitig (C-H1, C-H8)', ['C-H1', 'C-H8'], { id: `${lhs}_R:ba` }),
    anchor(`${lhs}_R`, 'entry', 'D', { min: 1.25, pref: 1.625, max: 2.5 }, S.rest(0), ['AB', 'BA'], 'Dielenarm bis zur Wohnungstür, Abstell und Bad beidseitig', ['C-H1', 'C-H8'], { id: `${lhs}_R:ab` }),
    anchor(`${lhs}_R`, 'entry', 'D', { min: 1.25, pref: 1.625, max: 2.5 }, S.rest(0), [`${lhs}_W`], 'Dielenarm an der Ecke, Bad und Abstell daneben', ['C-H1', 'C-H8'], { id: `${lhs}_R:one` }),
    split(`${lhs}_W`, 'along', 'mirrorable', [['AB', S.abstell()], ['BA', S.rest(1.875)]], 'Abstell und Bad', ['C-H8']),
  ];
}

export const LG_1ZI_A: UnitPattern = {
  id: 'LG-1Zi-a',
  label_de: '1 Zi, Wohn-Schlafraum mit Kochnische an der Tagfassade, Diele und Bad am Eingang',
  family: 'LAUBENGANG',
  unitTypes: ['1Zi'],
  typologies: [],
  slotKinds: [],
  modes: MODES,
  requires: BACK_ENTRY,
  axiom: 'U',
  rules: [
    anchor('U', 'entry', 'BACK', S.rest(0), { min: 1.8, pref: 2.4, max: 3.6 }, ['W1'], 'Rückwärtige Zone am Eingang (C-H1)', ['C-H1']),
...circZone('BACK', 'D', [{ sym: 'BA', along: S.bad(), stack: STACK.bad }, { sym: 'AB', along: S.abstell(), stack: STACK.abstell }], 'Diele am Eingang mit Bad und Abstell (C-H1, C-H8)'),
    leaves.d, leaves.w1, leaves.b, leaves.a,
  ],
  contract: C1_WK,
  prior: 0,
  refs: ['C-H1', 'C-H6'],
  source_de: 'BKG-H Entwurfsmuster (eigene Ableitung aus dem Regelwerk)',
};

export const Z3_2ZI_EINSEITIG_A: UnitPattern = {
  id: 'Z3-2Zi-EINSEITIG-a',
  label_de: '2 Zi einseitig: Schlafen, Wohnen und Kochen/Essen an der Tagfassade, T-förmige Diele mit Bad und Abstell rückwärtig',
  family: 'EINSEITIG',
  unitTypes: ['2Zi'],
  typologies: ['Dreispaenner', 'Vierspaenner', 'Mittelgang', 'Zweispaenner', 'Einspaenner'],
  slotKinds: [],
  modes: MODES,
  requires: BACK_ENTRY,
  axiom: 'U',
  rules: [
    anchor('U', 'entry', 'BACK', S.rest(0), { min: 3.375, pref: 3.625, max: 4.5 }, ['FRONT'], 'Rückwärtige Zone am Eingang (C-H1)', ['C-H1', 'A-05']),
    // Kochen/Essen ist mit dem Essplatz ein Aufenthaltsraum (§ 47 SächsBO / Art. 45 BayBO): ebenfalls an die Fassade
    split('FRONT', 'along', 'mirrorable', [['SL', S.schlafen()], ['W', S.rest(3.125)], ['KE', S.kuecheEssen()]], 'Aufenthaltsräume an der Tagfassade (C-H6, A-05)', ['C-H6', 'A-05', 'D-07']),
    ...dieleT('BACK'),
    leaves.d, leaves.dc, leaves.w, leaves.ke, leaves.s, leaves.b, leaves.a,
  ],
  contract: C2_KE_W,
  prior: 0,
  refs: ['A-05', 'D-04', 'C-H6'],
  source_de: 'BKG-H Entwurfsmuster (eigene Ableitung aus dem Regelwerk)',
};

/**
 * Dreispänner-Mitte als 2 Zi (RFC 017 E1, Büroskizze 02.11.2026): Wohnküche und Schlafen an der Tagfassade, dahinter
 * eine flache Nebenraumzeile in der Tiefe der Nebenräume der Endwohnungen – Bad, Diele unter dem Podest, Abstellraum/HWR.
 * Ohne Dielengang: die Diele unter dem Podest erschließt Wohnküche und Schlafen direkt, so bleibt die Tagzone tief
 * genug für ein Schlafzimmer (bei 7,3 m Slottiefe ließ der Dielengang von Z3-2Zi-EINSEITIG-a nur ≈ 3,7 m).
 */
export const Z3_2ZI_MITTE_A: UnitPattern = {
  id: 'Z3-2Zi-MITTE-a',
  label_de: '2 Zi Dreispänner-Mitte: Wohnküche und Schlafen an der Tagfassade, Bad, Diele unter dem Podest und Abstellraum in einer Zeile',
  family: 'EINSEITIG',
  unitTypes: ['2Zi'],
  typologies: ['Dreispaenner', 'Vierspaenner', 'Mittelgang'],
  slotKinds: [],
  modes: MODES,
  // Nutzer 19.12.2026: ab 10 m Feldbreite nahm die Diele den Rest der Nebenraumzeile (4–5 m) – dort Z3-2Zi-MITTE-c
  requires: `${BACK_ENTRY} && ctx.width < 10.0`,
  axiom: 'U',
  rules: [
    anchor('U', 'entry', 'BACK', S.rest(0), { min: 2.0, pref: 2.375, max: 2.875 }, ['FRONT'], 'Nebenraumzeile am Eingang in der Tiefe der Nebenräume der Endwohnungen', ['C-H1', 'A-05']),
    split('FRONT', 'along', 'mirrorable', [['WK', S.rest(3.6)], ['SL', S.schlafen()]], 'Wohnküche und Schlafen an der Tagfassade, beide von der Diele (C-H6)', ['C-H6', 'C-S9']),
    anchor('BACK', 'entry', 'D', { min: 1.5, pref: 2.25, max: 3.0 }, S.rest(0), ['BA', 'AB'], 'Diele unter dem Podest, Bad und Abstellraum beiderseits (C-H1, C-H8)', ['C-H1', 'C-H8'], { id: 'BACK:ba' }),
    anchor('BACK', 'entry', 'D', { min: 1.5, pref: 2.25, max: 3.0 }, S.rest(0), ['AB', 'BA'], 'Diele unter dem Podest, Abstellraum und Bad beiderseits', ['C-H1', 'C-H8'], { id: 'BACK:ab' }),
    leaves.d, leaves.wk, leaves.s, leaves.b, leaves.a,
  ],
  contract: C2_WK,
  prior: 0,
  refs: ['A-05', 'D-04', 'C-H6'],
  source_de: 'BKG-H Entwurfsmuster (eigene Ableitung aus dem Regelwerk)',
};

/**
 * Dreispänner-Mitte in breiten Feldern (Nutzer 19.12.2026, Ziel „lange, schmale, innenliegende Flure vermeiden … besonders
 * bei dem Riegel die flache Nordwohnung“): in Z3-2Zi-MITTE-a nahm die Diele den ganzen Rest der Nebenraumzeile zwischen
 * Bad und Abstellraum (≈ 10,9 m breites Feld: Diele 4,0–5,0 m). Hier bleibt die Diele kurz unter dem Podest, neben dem
 * schmalen Abstellraum reicht die Wohnküche mit ihrer Kochnische bis an die Nebenraumzeile (Wohnküche so groß wie möglich).
 */
export const Z3_2ZI_MITTE_C: UnitPattern = {
  ...Z3_2ZI_MITTE_A,
  id: 'Z3-2Zi-MITTE-c',
  label_de: '2 Zi Dreispänner-Mitte (breit): kurze Diele unter dem Podest, Bad und Abstellraum daneben, Kochnische der Wohnküche in der Nebenraumzeile',
  requires: `${BACK_ENTRY} && ctx.width >= 9.5`,
  rules: [
    ...Z3_2ZI_MITTE_A.rules.filter((r) => r.lhs !== 'BACK'),
    anchor('BACK', 'entry', 'D', { min: 1.5, pref: 2.25, max: 3.0 }, S.rest(0), ['BA', 'XL'], 'kurze Diele unter dem Podest, Bad auf der einen Seite', ['C-H1', 'C-H8'], { id: 'BACK:ba' }),
    anchor('BACK', 'entry', 'D', { min: 1.5, pref: 2.25, max: 3.0 }, S.rest(0), ['XR', 'BA'], 'kurze Diele unter dem Podest, Bad auf der anderen Seite', ['C-H1', 'C-H8'], { id: 'BACK:ab' }),
    split('XR', 'along', 'fixed', [['AB', { min: 1.25, pref: 1.5, max: 2.0 }], ['WKR', S.rest(1.75)]], 'Abstellraum an der Diele, Kochnische der Wohnküche dahinter (C-S9)', ['B-09', 'C-S9']),
    split('XL', 'along', 'fixed', [['WKR', S.rest(1.75)], ['AB', { min: 1.25, pref: 1.5, max: 2.0 }]], 'Kochnische der Wohnküche, Abstellraum an der Diele (C-S9)', ['B-09', 'C-S9']),
    room('WKR', 'WOHNKUECHE', 'k+e+w', 'Kochnische der Wohnküche in der Nebenraumzeile', ['C-S9']),
  ],
};

/** RFC 017 § 11 (Nutzerskizze 04.11.2026): loggia at the day facade beside the Schlafen, 2,25–3,0 m wide (depth: LOGGIA_DEPTH_FIXED). */
const LOGGIA_MITTE = { min: 2.25, pref: 2.5, max: 3.0 };

/**
 * RFC 017 § 11 (Nutzerskizze 04.11.2026, Dreispänner-Mitte „auf alle drei Wohnungen angewendet“): an der Tagfassade
 * Schlafen | Loggia | Küchenzeile, die Wohnküche dahinter umschließt Loggia und Küchenzeile als L und liegt an der
 * Diele; das Schlafen läuft wie im Stammmuster über die ganze Tiefe bis an die Diele. Die Loggia ist ein Raumtrenner:
 * Schlafen und Wohnküche bekommen Fenster in die Loggia, die Fenstertür liegt an der Wohnküche (C2_WK door k+e+w–f).
 * Passt ab 7,125 m Breite (Schlafen 3,125 + Loggia 2,25 + Küchenzeile 1,75); Nebenraumzeile wie im Stammmuster. Die
 * 4 + 2 + 4-Mitte von G1-BY ist 6,25–6,9 m breit: dort braucht die Skizze ein flacheres Schlafen (≈ 2,9 × 4,9 m) mit
 * einem Dielenarm an seiner Nordseite – offen (RFC 017 § 8 Nr. 8).
 */
export const Z3_2ZI_MITTE_A_LO: UnitPattern = {
  ...Z3_2ZI_MITTE_A,
  id: 'Z3-2Zi-MITTE-a-LO',
  label_de: '2 Zi Dreispänner-Mitte: Schlafen, Loggia als Raumtrenner und Küchenzeile an der Tagfassade, Wohnküche dahinter an der Diele',
  requires: `${BACK_ENTRY} && ctx.width >= 7.125`,
  rules: [
    ...Z3_2ZI_MITTE_A.rules.filter((r) => r.lhs !== 'FRONT' && r.lhs !== 'WK'),
    // Schlafen 3,25 m wide (3,125–3,5): ≈ 17 m² over the full depth instead of 20 m² (B2-MAXAREA) and within the hard
    // aspect limit at 5,3 m depth (3,0 m tipped B2-ASPECT); the surplus goes to the Wohnküche
    split('FRONT', 'along', 'mirrorable', [['SL', { min: 3.125, pref: 3.25, max: 3.5 }], ['RIGHT', S.rest(4.0)]], 'Schlafen über die ganze Tiefe an der Diele, Wohnküche mit Loggia und Küchenzeile daneben (C-H6)', ['C-H6', 'C-S9']),
    // the body behind the loggia keeps its clear depth against the loggia wall (an outer wall, engine inset half the
    // outer wall – roomCost.sideInset): 3,125 m axis gave 2,90 m < 3,00 m in gen/detail (B2-MINWIDTH hard) before
    // NUTZER 04.11.2026 („alle Loggien gleich tief, Wohnküche tiefer“): fixed common loggia depth, the body behind takes the rest
    split('RIGHT', 'across', 'fixed', [['DAYR', LOGGIA_DEPTH_FIXED], ['WKN', S.rest(3.0)]], 'Loggia und Küchenzeile an der Tagfassade, Wohnküche dahinter bis an die Diele', ['B-10', 'C-S9']),
    // the loggia lies beside the Schlafen: the right part touching the east edge of the slot has the Schlafen to its
    // west (loggia first), the one touching the west edge has it to its east (loggia last)
    split('DAYR', 'along', 'fixed', [['LO', LOGGIA_MITTE], ['WKS', S.rest(1.75)]], 'Loggia neben dem Schlafen, Küchenzeile daneben', ['B-10'], { guard: "box.touches('E')", id: 'DAYR:east' }),
    split('DAYR', 'along', 'fixed', [['WKS', S.rest(1.75)], ['LO', LOGGIA_MITTE]], 'Küchenzeile, Loggia neben dem Schlafen', ['B-10'], { guard: "!box.touches('E')", id: 'DAYR:west' }),
    room('LO', 'FREISITZ', 'f', 'Loggia als Raumtrenner zwischen Schlafen und Wohnküche (B-10)', ['B-10']),
    room('WKS', 'WOHNKUECHE', 'k+e+w', 'Küchenzeile an der Tagfassade neben der Loggia (Teil der Wohnküche)', ['C-S9']),
    room('WKN', 'WOHNKUECHE', 'k+e+w', 'Wohnküche hinter Loggia und Küchenzeile, an der Diele (Teil des L)', ['C-S9']),
  ],
  freisitz: 'loggia',
  prior: 0,
};

export const LG_2ZI_A: UnitPattern = {
  id: 'LG-2Zi-a',
  label_de: '2 Zi am Laubengang: Wohnküche und Schlafen zur Tagseite, Dielengang mit Bad und Abstell zur Galerie',
  family: 'LAUBENGANG',
  unitTypes: ['2Zi'],
  typologies: ['Laubengang', 'Dreispaenner', 'Vierspaenner', 'Mittelgang'],
  slotKinds: [],
  modes: MODES,
  requires: BACK_ENTRY,
  axiom: 'U',
  rules: [
    anchor('U', 'entry', 'BACK', S.rest(0), { min: 3.375, pref: 3.625, max: 4.5 }, ['FRONT'], 'Zone an der Galerie (C-H1, C-H7)', ['C-H1', 'C-H7']),
    split('FRONT', 'along', 'mirrorable', [['WK', S.rest(3.125)], ['SL', S.schlafen()]], 'Wohnküche und Schlafen an der Tagfassade (C-H7)', ['C-H7', 'C-S9']),
    ...dieleT('BACK'),
    leaves.d, leaves.dc, leaves.wk, leaves.s, leaves.b, leaves.a,
  ],
  contract: C2_WK,
  prior: 0,
  refs: ['C-H7', 'C-H1'],
  source_de: 'BKG-H Entwurfsmuster (eigene Ableitung aus dem Regelwerk)',
};

export const LG_3ZI_A: UnitPattern = {
  id: 'LG-3Zi-a',
  label_de: '3 Zi am Laubengang: Wohnküche und Schlafräume zur Tagseite, T-förmige Diele mit Bad und Abstell zur Galerie',
  family: 'LAUBENGANG',
  unitTypes: ['3Zi'],
  typologies: ['Laubengang', 'Dreispaenner', 'Vierspaenner', 'Mittelgang'],
  slotKinds: [],
  modes: MODES,
  requires: BACK_ENTRY,
  axiom: 'U',
  rules: [
    anchor('U', 'entry', 'BACK', S.rest(0), { min: 3.375, pref: 3.625, max: 4.5 }, ['FRONT'], 'Zone an der Galerie (C-H1, C-H7)', ['C-H1', 'C-H7']),
    split('FRONT', 'along', 'mirrorable', [['WK', S.rest(3.125)], ['SL', S.schlafen()], ['Z1', S.zimmer()]], 'Aufenthaltsräume zur Tagseite (C-H7)', ['C-H7']),
    ...dieleT('BACK'),
    leaves.d, leaves.dc, leaves.wk, leaves.s, leaves.z1, leaves.b, leaves.a,
  ],
  contract: C3_WK,
  prior: 0,
  refs: ['C-H7', 'C-H1'],
  source_de: 'BKG-H Entwurfsmuster (eigene Ableitung aus dem Regelwerk)',
};

/**
 * Nutzer 03.11.2026 (Vierspänner G1, „kleinere 2 Zi zulassen“): kompakte einseitige 2 Zi am Podest für schmale
 * Mittelfelder (≈ 7 × 7,3 m) – Schlafen und Wohnküche an der Fassade, flache Rückzone (2,25–2,875 m) mit einer Diele am
 * Eingang, die bis an Schlafen und Wohnküche reicht, Bad und kleiner Abstellraum daneben (Keller/Nische zählen, D1).
 */
const KOMPAKT_DIELE = { min: 2.25, pref: 2.75, max: 3.25 };
export const VS_2ZI_KOMPAKT_A: UnitPattern = {
  id: 'VS-2Zi-KOMPAKT-a',
  label_de: '2 Zi kompakt einseitig: Schlafen und Wohnküche an der Fassade, breite Diele am Eingang mit Bad und kleinem Abstellraum',
  family: 'EINSEITIG',
  unitTypes: ['2Zi'],
  typologies: ['Vierspaenner', 'Dreispaenner', 'Mittelgang', 'Laubengang'],
  slotKinds: [],
  modes: ['standard'],
  requires: BACK_ENTRY,
  axiom: 'U',
  rules: [
    anchor('U', 'entry', 'BACK', S.rest(0), { min: 2.25, pref: 2.5, max: 2.875 }, ['FRONT'], 'Flache Rückzone am Eingang', ['C-H1']),
    split('FRONT', 'along', 'mirrorable', [['SL', { min: 2.75, pref: 2.875, max: 3.375 }], ['WK', S.rest(3.125)]], 'Schlafen und Wohnküche an der Tagfassade (C-H6)', ['C-H6', 'C-S9']),
    anchor('BACK', 'entry', 'D', KOMPAKT_DIELE, S.rest(0), ['BR'], 'Diele an der Ecke am Eingang', ['C-H1'], { id: 'BACK:one' }),
    anchor('BACK', 'entry', 'D', KOMPAKT_DIELE, S.rest(0), ['AB', 'BA'], 'Diele am Eingang zwischen Abstell und Bad', ['C-H1', 'C-H8'], { id: 'BACK:ab' }),
    anchor('BACK', 'entry', 'D', KOMPAKT_DIELE, S.rest(0), ['BA', 'AB'], 'Diele am Eingang zwischen Bad und Abstell', ['C-H1', 'C-H8'], { id: 'BACK:ba' }),
    split('BR', 'along', 'mirrorable', [['BA', S.rest(1.875)], ['AB', { min: 0.75, pref: 1.0, max: 1.75 }]], 'Bad und kleiner Abstellraum', ['C-H8', 'B-09']),
    leaves.d, leaves.wk, leaves.s, leaves.b, leaves.a,
  ],
  contract: C2_WK,
  prior: 0,
  refs: ['A-05', 'D-04', 'C-H6'],
  source_de: 'BKG-H Entwurfsmuster nach Referenz des Nutzers (Vierspänner, 03.11.2026)',
};

/**
 * Durchgesteckte Laubengangwohnung (Nutzer 03.11.2026): Küche und Bad an der Galerie, Abstellraum in der unbelichteten
 * Mittelzone, Wohnen und Schlafräume zur Tagseite. Zwei Spalten: Kochen/Essen an der Galerie über dem Wohnen (offen,
 * Küchenvarianten über kitchenVariants); daneben Diele am Eingang und Tageslichtbad an der Galerie, darunter ein
 * Dielengang mit Abstellraum (Mittelzone) vor den Schlafräumen. Schlafraumfenster nur zur Tagseite (C-H7).
 */
const DS_RULES = (night: GRule): GRule[] => [
  split('U', 'along', 'mirrorable', [['CA', { min: 3.375, pref: 3.875, max: 4.75 }], ['CB', S.rest(3.0)]], 'Spalte Kochen/Wohnen und Spalte Diele/Nassraum/Schlafen', ['C-H7']),
  split('CA', 'across', 'fixed', [['W', S.rest(3.6)], ['KE', { min: 2.5, pref: 3.0, max: 3.625 }]], 'Kochen/Essen an der Galerie, Wohnen zur Tagseite (C-S9)', ['C-S9']),
  split('CB', 'across', 'fixed', [['NIGHT', S.rest(3.0)], ['MB', { min: 1.25, pref: 1.375, max: 2.0 }], ['NB', { min: 2.25, pref: 2.5, max: 3.25 }]], 'Schlafräume zur Tagseite, Mittelzone, Nassraum an der Galerie', ['C-H7']),
  anchor('NB', 'entry', 'D', { min: 1.25, pref: 1.5, max: 2.25 }, S.rest(0), ['BA'], 'Diele am Eingang, Tageslichtbad an der Galerie (C-H1, C-H8)', ['C-H1', 'C-H8'], { id: 'NB:one' }),
  // Wohnungstür mitten in der Galeriezone: die Diele läuft bis zur Spalte Kochen/Wohnen weiter (DX, Teil der Diele)
  anchor('NB', 'entry', 'D', { min: 1.25, pref: 1.5, max: 2.25 }, S.rest(0), ['DX', 'BA'], 'Diele am Eingang bis zur Wohnspalte, Tageslichtbad an der Galerie', ['C-H1', 'C-H8'], { id: 'NB:dx' }),
  anchor('NB', 'entry', 'D', { min: 1.25, pref: 1.5, max: 2.25 }, S.rest(0), ['BA', 'DX'], 'Tageslichtbad an der Galerie, Diele am Eingang bis zur Wohnspalte', ['C-H1', 'C-H8'], { id: 'NB:xd' }),
  room('DX', 'DIELE', 'd', 'Diele (Teil zur Wohnspalte)', ['C-H1']),
  split('MB', 'along', 'mirrorable', [['DC', S.rest(1.25)], ['AB', { min: 0.75, pref: 1.25, max: 2.0 }]], 'Dielengang vor den Schlafräumen, Abstellraum in der Mittelzone (B-09)', ['C-H1', 'B-09']),
  night,
];

export const LG_2ZI_DS_A: UnitPattern = {
  id: 'LG-2Zi-DS-a',
  label_de: '2 Zi durchgesteckt am Laubengang: Küche und Bad an der Galerie, Abstellraum in der Mittelzone, Wohnen und Schlafen zur Tagseite',
  family: 'LAUBENGANG',
  unitTypes: ['2Zi'],
  typologies: ['Laubengang'],
  slotKinds: [],
  modes: MODES,
  // RFC 023: deeper slots take the Laubengang-tief patterns (Nebenraumzone innen, Rechteckräume)
  requires: `${BACK_ENTRY} && ctx.depth <= 10.5`,
  axiom: 'U',
  rules: [
    ...DS_RULES(room('NIGHT', 'SCHLAFEN', 's', 'Schlafen zur Tagseite (C-H7)', ['C-H7'])),
    leaves.d, leaves.dc, leaves.w, leaves.ke, leaves.b, leaves.a,
  ],
  contract: C2_KE_W,
  prior: 0,
  refs: ['C-H7', 'C-H1'],
  source_de: 'BKG-H Entwurfsmuster nach Vorgabe des Nutzers (durchgesteckter Laubengang, 03.11.2026)',
};

export const LG_3ZI_DS_A: UnitPattern = {
  id: 'LG-3Zi-DS-a',
  label_de: '3 Zi durchgesteckt am Laubengang: Küche und Bad an der Galerie, Abstellraum in der Mittelzone, Wohnen und zwei Schlafräume zur Tagseite',
  family: 'LAUBENGANG',
  unitTypes: ['3Zi'],
  typologies: ['Laubengang'],
  slotKinds: [],
  modes: MODES,
  // RFC 023: deeper slots take the Laubengang-tief patterns (Nebenraumzone innen, Rechteckräume)
  requires: `${BACK_ENTRY} && ctx.depth <= 10.5`,
  axiom: 'U',
  rules: [
    ...DS_RULES(split('NIGHT', 'along', 'mirrorable', [['SL', S.schlafen()], ['Z1', S.zimmer()]], 'Schlafen und Zimmer zur Tagseite am Dielengang (C-H7)', ['C-H7'])),
    leaves.d, leaves.dc, leaves.w, leaves.ke, leaves.s, leaves.z1, leaves.b, leaves.a,
  ],
  contract: C3_HUB,
  prior: 0,
  refs: ['C-H7', 'C-H1'],
  source_de: 'BKG-H Entwurfsmuster nach Vorgabe des Nutzers (durchgesteckter Laubengang, 03.11.2026)',
};

/**
 * Südwohnung am gedrehten Eckkern (RFC 018 §4.6 `gangi`, Nutzer 03.11.2026 „selbst entwerfen“): L-Feld aus dem Streifen
 * unter dem Kern und dem ersten Feld des Laubengangarms, Eingang vom Podest mitten an der Kernseite. Wohnküche unter
 * dem Kern an der Südfassade, im Ostteil Schlafen an der Südfassade, darüber die Diele am Podest, daneben Bad und
 * Abstellraum zum Laubengang.
 */
export const EK_2ZI_SUED_A: UnitPattern = {
  id: 'EK-2Zi-SUED-a',
  label_de: '2 Zi am Eckkern: Wohnküche unter dem Kern, Schlafen an der Südfassade, Diele am Podest, Bad und Abstellraum zum Laubengang',
  family: 'LAUBENGANG',
  unitTypes: ['2Zi'],
  typologies: ['Laubengang'],
  slotKinds: ['L'],
  modes: MODES,
  requires: 'ctx.facades >= 1',
  axiom: 'U',
  rules: [
    // both mirror images as fixed alternatives (a mirrorable beam kept only the mirrored orders, which do not derive)
    split('U', 'along', 'fixed', [['WK', { min: 3.75, pref: 5.0, max: 5.0 }], ['B', S.rest(3.2)]], 'Wohnküche unter dem Kern, Ostteil am Laubengang', ['C-S9'], { id: 'U:l' }),
    split('U', 'along', 'fixed', [['BX', S.rest(3.2)], ['WK', { min: 3.75, pref: 5.0, max: 5.0 }]], 'Ostteil am Laubengang, Wohnküche unter dem Kern', ['C-S9'], { id: 'U:r' }),
    split('B', 'across', 'fixed', [['SL', { min: 4.375, pref: 4.625, max: 4.875 }], ['BU', S.rest(4.0)]], 'Schlafen an der Südfassade, Nebenräume zum Laubengang', ['C-H7']),
    split('BX', 'across', 'fixed', [['SL', { min: 4.375, pref: 4.625, max: 4.875 }], ['BUX', S.rest(4.0)]], 'Schlafen an der Südfassade, Nebenräume zum Laubengang', ['C-H7']),
    split('BU', 'along', 'fixed', [['D', { min: 1.375, pref: 1.5, max: 1.75 }], ['BR', S.rest(1.875)]], 'Diele am Podest, Bad und Abstellraum daneben', ['C-H1']),
    split('BUX', 'along', 'fixed', [['BR', S.rest(1.875)], ['D', { min: 1.375, pref: 1.5, max: 1.75 }]], 'Bad und Abstellraum, Diele am Podest', ['C-H1']),
    split('BR', 'across', 'fixed', [['BA', { min: 2.25, pref: 2.5, max: 2.875 }], ['AB', S.rest(1.0)]], 'Bad an der Diele, Abstellraum zum Laubengang', ['C-H8', 'B-09']),
    leaves.d, leaves.wk, leaves.s, leaves.b, leaves.a,
  ],
  contract: C2_WK,
  prior: 0,
  refs: ['C-H1', 'C-H7'],
  source_de: 'BKG-H Entwurfsmuster (Eckkern, Südwohnung vom Podest, 03.11.2026)',
};

/**
 * Wohnung am Kernstreifen neben dem Eckkern (RFC 018 §4.6, Nutzer 03.11.2026 „überdimensionierte Verkehrsfläche
 * reduzieren“): L-Feld aus dem Streifen unter dem Kern und dem ersten Feld des Arms (Fassaden Süd und Nord),
 * Eingang am Podest an der oberen Ecke des Streifens. Wohnküche unter dem Kern an der Südfassade, darüber ein
 * schmales Dielenband zum Armfeld; dort Zimmer an der Südfassade, Schlafen an der Nordfassade, dazwischen das
 * Dielenende mit dem Bad. Abstellraum im Keller (D1).
 */
const STREIFEN_RULES = (u: string, b: string, bm: string, mirrored: boolean): GRule[] => [
  split('U', 'along', 'fixed', mirrored ? [[b, S.rest(3.4)], [u, { min: 3.75, pref: 5.0, max: 5.0 }]] : [[u, { min: 3.75, pref: 5.0, max: 5.0 }], [b, S.rest(3.4)]], 'Wohnküche und Dielenband unter dem Kern, Armfeld mit den Schlafräumen', ['C-S9'], { id: `U:${mirrored ? 'r' : 'l'}` }),
  split(u, 'across', 'fixed', [['WK', { min: 5.5, pref: 6.0, max: 6.25 }], ['DA', S.rest(1.25)]], 'Wohnküche an der Südfassade, Dielenband am Podest', ['C-S9', 'C-H1']),
  split(b, 'across', 'fixed', [['Z1', { min: 4.5, pref: 4.75, max: 5.25 }], [bm, { min: 1.875, pref: 2.125, max: 2.5 }], ['SL', S.rest(3.0)]], 'Zimmer Süd, Dielenende mit Bad, Schlafen Nord', ['C-H6']),
  split(bm, 'along', 'fixed', mirrored ? [['BA', S.rest(2.25)], ['DB', { min: 1.25, pref: 1.375, max: 1.625 }]] : [['DB', { min: 1.25, pref: 1.375, max: 1.625 }], ['BA', S.rest(2.25)]], 'Dielenende, Bad daneben', ['C-H1', 'C-H8']),
];
export const EK_3ZI_STREIFEN_A: UnitPattern = {
  id: 'EK-3Zi-STREIFEN-a',
  label_de: '3 Zi am Eckkern: Wohnküche unter dem Kern, Dielenband zum Armfeld, Zimmer Süd, Schlafen Nord, Bad am Dielenende',
  family: 'EINSEITIG',
  unitTypes: ['3Zi'],
  typologies: ['Zweispaenner', 'Dreispaenner', 'Vierspaenner'],
  slotKinds: ['L'],
  modes: MODES,
  requires: 'ctx.facades >= 2',
  axiom: 'U',
  rules: [
    ...STREIFEN_RULES('A', 'B', 'BM', false),
    ...STREIFEN_RULES('AX', 'BX', 'BMX', true).filter((r) => r.lhs !== 'U' || r.id === 'U:r'),
    room('DA', 'DIELE', 'd', 'Dielenband am Podest', ['C-H1']),
    room('DB', 'DIELE', 'd', 'Dielenende zwischen den Schlafräumen', ['C-H1']),
    room('WK', 'WOHNKUECHE', 'k+e+w', 'Wohnküche unter dem Kern an der Südfassade', ['C-S9']),
    room('Z1', 'ZIMMER', 'z1', 'Zimmer an der Südfassade', ['C-H6']),
    room('SL', 'SCHLAFEN', 's', 'Schlafen an der Nordfassade', ['C-H6']),
    room('BA', 'BAD', 'b', 'Bad am Dielenende (C-H8)', ['C-H8']),
  ],
  contract: C3_WK_NOA,
  prior: 0,
  refs: ['C-H1', 'C-H6'],
  source_de: 'BKG-H Entwurfsmuster (Eckkern, Wohnung am Kernstreifen, 03.11.2026)',
};
