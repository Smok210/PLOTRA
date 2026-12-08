import type { SizeSpec, UnitPattern } from '@/model';
import { C2_WK, C3_WK, C4_WK } from './contracts';
import { S, room, split, voidRule } from './dsl';

/**
 * Typologien aus Referenzen (Nutzer 05.12.2026: „weitere Wohnungsgrundrisse, aus Referenzen im Internet abgeleitet“). Eigene
 * Muster nach den beschriebenen Ordnungsprinzipien, keine kopierten Pläne. Sie zielen auf Felder, in denen die Sonde
 * (Zwei-/Dreispänner 36 × 12,5, 48 × 11, 40 × 14 m) nur Zonen-Layouts fand:
 *  - Dreispänner-Endwohnung neben dem Kern (Kerbe an der Tagfassade, Eingang an ihrer Flanke),
 *  - einseitige Wohnung an der Mittelflur-Seite des Kerns (flach und breit, Eingang an der Rückwand),
 *  - 4 Zi im Zweispänner-Kopf bei 14 m Gebäudetiefe (Kerbe an der Rückfassade, Eingang am Podest).
 *
 * Quellen der Prinzipien:
 *  - P. Faller, Der Wohnungsgrundriss (1920–1990), zusammengefasst in TU Graz, „Entwicklung des Wohnungsgrundrisses im
 *    Geschoßbau“ (iw.tugraz.at, Wohnbau-Tetris): Durchwohnen Berlin-Haselhorst 1929 (Küche, Essplatz und Bad an einem
 *    Strang, Wohnbereich durchgebunden), Gropius Dammerstock 1929 (Nebenräume zum Gang, Aufenthaltsräume zur Fassade),
 *    Esslingen Kornhalde 1967–70 (Bad, WC und Küche als Installationsblock frei im Raum, ringsum Erschließung),
 *    Grundrisstypologie „Installationsräume als Kernzone“.
 *  - architektieren.ch, „Klassisch vs. moderner Grundriss“: besetzte Mitte mit dem Bad als Kern.
 *  - Wohnfonds Wien, SMART-Wohnbauprogramm: kompakte 2 Zi (≈ 55 m²) aus Wohnküche, Schlafzimmer, Bad und Abstellraum.
 * Bis zur Bürofreigabe nur mit der Option „Datenmuster (ungeprüft, Vorschau)“ aktiv (HAND_PREVIEW).
 */

const MODES: UnitPattern['modes'] = ['standard', 'BF', 'R'];
/** Kerbe des Treppenkerns (Breite des Podests/Laufs) */
const NOTCH: SizeSpec = { min: 0.9, pref: 2.125, max: 3.6 };
const SOURCE_FALLER = 'Faller, Der Wohnungsgrundriss (Zusammenfassung TU Graz, Wohnbau-Tetris)';

/**
 * Durchwohnen am Kern, 2 Zi (Haselhorst-Prinzip auf die Dreispänner-Endwohnung übertragen): Pattern-Rahmen S = Tagfassade
 * neben der Kerbe, die Kerbe liegt an der Tagfassade auf der Eingangsseite, der Eingang an ihrer Flanke dahinter.
 *  - Bein an der Tagfassade: Kerbe | Wohnküche über die Tiefe des Kerns (am Schacht der Kernwand);
 *  - Dielenband an der Kernkante über die ganze Breite: Diele am Eingang | Abstellraum;
 *  - Rückband: Schlafen | Tageslichtbad an der Rückfassade.
 */
export const TYP_2ZI_KERN_DURCH_A: UnitPattern = {
  id: 'TYP-2Zi-KERN_DURCH-a',
  label_de: '2 Zi neben dem Treppenkern: Wohnküche über die Tiefe des Kerns an der Tagfassade, Dielenband an der Kernkante, Schlafen und Tageslichtbad an der Rückfassade',
  family: 'DURCHWOHNEN',
  unitTypes: ['2Zi'],
  typologies: ['Dreispaenner', 'Zweispaenner', 'Vierspaenner'],
  slotKinds: [],
  modes: MODES,
  requires: 'ctx.dual && ctx.voids == 1 && ctx.width >= 5.8 && ctx.width <= 7.6 && ctx.depth >= 10.5 && ctx.depth <= 12.6',
  axiom: 'U',
  rules: [
    split('U', 'across', 'fixed', [['LEG', { min: 5.5, pref: 6.8, max: 7.4 }], ['DB', { min: 1.25, pref: 1.4, max: 1.75 }], ['BACK', S.rest(3.2)]], 'Bein neben der Kerbe an der Tagfassade, Dielenband an der Kernkante, Rückband', ['C-H1', 'C-S9']),
    split('LEG', 'along', 'mirrorable', [['VN', NOTCH], ['WK', S.rest(3.6)]], 'Kerbe des Treppenkerns | Wohnküche an der Tagfassade', ['C-S9']),
    split('DB', 'along', 'mirrorable', [['D', S.rest(1.6)], ['AB', { min: 0.9, pref: 1.125, max: 1.5 }]], 'Diele am Eingang über die Breite, Abstellraum am Ende (B-09)', ['C-H1', 'B-09']),
    split('BACK', 'along', 'mirrorable', [['SL', S.rest(3.2)], ['BA', { min: 1.9, pref: 2.25, max: 2.75 }]], 'Schlafen | Tageslichtbad an der Rückfassade (D-05, C-H8)', ['D-05', 'C-H8']),
    voidRule('VN'),
    room('D', 'DIELE', 'd', 'Diele an der Kernkante', ['C-H1']),
    room('WK', 'WOHNKUECHE', 'k+e+w', 'Wohnküche an der Tagfassade über die Tiefe des Kerns', ['C-S9']),
    room('SL', 'SCHLAFEN', 's', 'Schlafen an der Rückfassade (D-05)', ['D-05']),
    room('BA', 'BAD', 'b', 'Tageslichtbad an der Rückfassade (C-H8)', ['C-H8']),
    room('AB', 'ABSTELL', 'a', 'Abstellraum am Ende des Dielenbands (B-09)', ['B-09']),
  ],
  contract: C2_WK,
  prior: 0.03,
  refs: ['C-H1', 'C-S9', 'D-05', 'C-H8', 'B-09'],
  source_de: `${SOURCE_FALLER}: Durchwohnen Berlin-Haselhorst 1929; übertragen auf die Dreispänner-Endwohnung neben dem Kern`,
};

/**
 * Durchwohnen am Kern, 3 Zi: wie TYP-2Zi-KERN_DURCH-a. Hinter der Wohnküche liegen ein schmaler Essplatz an der Kernkante
 * (bindet die Wohnküche an die Diele) und das Bad bis an die Außenwand am Schacht; im Dielenband Diele, Abstellraum und die
 * Schrankzone des Schlafens (L), im Rückband Zimmer über der Kerbe und Schlafen. Gemessen (Feld 7,1 × 11,8 m): ein Bad über
 * die ganze Beinbreite trennte die Wohnküche von der Diele, und im 3,25–3,75 m tiefen Rückband passten Schlafen und Zimmer
 * nur mit dem Arm des Schlafens im Dielenband. Teurer als die Zonen-Layouts dieses Felds – als Alternative gedacht.
 */
export const TYP_3ZI_KERN_DURCH_A: UnitPattern = {
  id: 'TYP-3Zi-KERN_DURCH-a',
  label_de: '3 Zi neben dem Treppenkern: Wohnküche an der Tagfassade mit Essplatz bis zur Diele, Bad am Schacht der Außenwand, Dielenband mit Abstellraum, Zimmer und Schlafen (L mit Schrankzone) an der Rückfassade',
  family: 'DURCHWOHNEN',
  unitTypes: ['3Zi'],
  typologies: ['Dreispaenner', 'Zweispaenner', 'Vierspaenner'],
  slotKinds: [],
  modes: MODES,
  requires: 'ctx.dual && ctx.voids == 1 && ctx.width >= 6.6 && ctx.width <= 8.4 && ctx.depth >= 10.5 && ctx.depth <= 12.6',
  axiom: 'U',
  rules: [
    split('U', 'across', 'fixed', [['LEG', { min: 5.5, pref: 6.8, max: 7.4 }], ['DB', { min: 1.25, pref: 1.4, max: 1.75 }], ['BACK', S.rest(3.0)]], 'Bein neben der Kerbe an der Tagfassade, Dielenband an der Kernkante, Rückband', ['C-H1', 'C-S9']),
    split('LEG', 'along', 'fixed', [['VN', NOTCH], ['LC', S.rest(3.6)]], 'Kerbe des Treppenkerns | Spalte an der Tagfassade', ['C-S9']),
    split('LC', 'across', 'fixed', [['WK', S.rest(3.6)], ['REAR', { min: 1.9, pref: 2.25, max: 2.75 }]], 'Wohnküche an der Tagfassade, dahinter Essplatz und Bad', ['C-S9', 'C-H8']),
    split('REAR', 'along', 'fixed', [['WKA', { min: 1.0, pref: 1.25, max: 1.6 }], ['BA', S.rest(1.9)]], 'Essplatz der Wohnküche an der Kernkante bis zur Diele | Bad bis an die Außenwand am Schacht (C-H8)', ['C-H1', 'C-H8']),
    split('DB', 'along', 'fixed', [['D', S.rest(1.6)], ['AB', { min: 0.9, pref: 1.125, max: 1.5 }], ['SLA', { min: 1.2, pref: 1.8, max: 2.6 }]], 'Diele am Eingang, Abstellraum, Ankleidearm des Schlafens an der Außenwand (B-09)', ['C-H1', 'B-09']),
    split('BACK', 'along', 'fixed', [['Z1', { min: 2.75, pref: 3.1, max: 3.6 }], ['SL', S.rest(3.0)]], 'Zimmer über der Kerbe | Schlafen an der Rückfassade (D-05)', ['D-05']),
    voidRule('VN'),
    room('D', 'DIELE', 'd', 'Diele an der Kernkante', ['C-H1']),
    room('WK', 'WOHNKUECHE', 'k+e+w', 'Wohnküche an der Tagfassade', ['C-S9']),
    room('WKA', 'WOHNKUECHE', 'k+e+w', 'Essplatz der Wohnküche, an die Diele angebunden'),
    room('SL', 'SCHLAFEN', 's', 'Schlafen an der Rückfassade (D-05)', ['D-05']),
    room('SLA', 'SCHLAFEN', 's', 'Arm des Schlafens im Dielenband (Schrankzone)'),
    room('Z1', 'ZIMMER', 'z1', 'Zimmer an der Rückfassade'),
    room('BA', 'BAD', 'b', 'Bad am Schacht hinter der Wohnküche (C-H8)', ['C-H8']),
    room('AB', 'ABSTELL', 'a', 'Abstellraum im Dielenband (B-09)', ['B-09']),
  ],
  contract: C3_WK,
  prior: 0.03,
  refs: ['C-H1', 'C-S9', 'D-05', 'C-H8', 'B-09'],
  source_de: `${SOURCE_FALLER}: Durchwohnen Berlin-Haselhorst 1929 (Küche und Bad an einem Strang); übertragen auf die Dreispänner-Endwohnung`,
};

/**
 * Zeilentyp, 2 Zi einseitig (Gropius Dammerstock 1929, SMART-Wohnung Typ B): alle Aufenthaltsräume an der Fassade, alle
 * Nebenräume als Zeile an der Gangwand. Pattern-Rahmen: S = Fassade, Eingang an der Rückwand N.
 *  - Fassadenband: Schlafen | Wohnküche;
 *  - Gangzeile: Bad am Schacht | Diele am Eingang (an Schlafen und Wohnküche) | Abstellraum | Kochnische der Wohnküche.
 */
export const TYP_2ZI_ZEILE_A: UnitPattern = {
  id: 'TYP-2Zi-ZEILE-a',
  label_de: '2 Zi einseitig als Zeile: Schlafen und Wohnküche an der Fassade, an der Gangwand Bad, Diele, Abstellraum und die Kochnische der Wohnküche',
  family: 'EINSEITIG',
  unitTypes: ['2Zi'],
  typologies: ['Dreispaenner', 'Vierspaenner', 'Mittelgang', 'Laubengang'],
  slotKinds: [],
  modes: MODES,
  requires: "!ctx.dual && ctx.entrySide == 'N' && ctx.width >= 9.5 && ctx.width <= 13.0 && ctx.depth >= 4.8 && ctx.depth <= 6.4",
  axiom: 'U',
  rules: [
    split('U', 'across', 'fixed', [['FRONT', S.rest(3.4)], ['ROW', { min: 1.5, pref: 1.875, max: 2.4 }]], 'Aufenthaltsräume an der Fassade, Nebenraumzeile an der Gangwand', ['C-S9', 'C-H1']),
    split('FRONT', 'along', 'mirrorable', [['SL', { min: 3.0, pref: 3.5, max: 4.2 }], ['WK', S.rest(4.5)]], 'Schlafen | Wohnküche an der Fassade (C-S9, D-05)', ['C-S9', 'D-05']),
    split('ROW', 'along', 'mirrorable', [['BA', { min: 1.9, pref: 2.25, max: 2.75 }], ['D', { min: 1.8, pref: 2.5, max: 3.4 }], ['AB', { min: 0.9, pref: 1.125, max: 1.6 }], ['KN', S.rest(1.5)]], 'Gangzeile: Bad am Schacht, Diele am Eingang, Abstellraum, Kochnische (C-H8, B-09)', ['C-H8', 'C-H1', 'B-09']),
    room('D', 'DIELE', 'd', 'Diele am Eingang an der Gangwand', ['C-H1']),
    room('WK', 'WOHNKUECHE', 'k+e+w', 'Wohnküche an der Fassade', ['C-S9']),
    room('KN', 'WOHNKUECHE', 'k+e+w', 'Kochnische der Wohnküche an der Gangwand'),
    room('SL', 'SCHLAFEN', 's', 'Schlafen an der Fassade (D-05)', ['D-05']),
    room('BA', 'BAD', 'b', 'Bad an der Gangwand am Schacht (C-H8)', ['C-H8']),
    room('AB', 'ABSTELL', 'a', 'Abstellraum an der Diele (B-09)', ['B-09']),
  ],
  contract: C2_WK,
  prior: 0.03,
  refs: ['C-S9', 'C-H1', 'C-H8', 'D-05', 'B-09'],
  source_de: `${SOURCE_FALLER}: Gropius Dammerstock 1929 (Nebenräume zum Gang); Wohnfonds Wien, SMART-Wohnung Typ B`,
};

/**
 * Installationskern, 4 Zi (Esslingen Kornhalde 1967–70; „besetzte Mitte“ mit dem Bad als Kern): Bad, WC und Abstellraum als
 * Block um den Schacht in der Mitte, Diele und Flur umfassen ihn als U. Pattern-Rahmen: S = Tagfassade, Kerbe des Kerns an
 * der Rückfassade auf der Eingangsseite, Eingang an ihrer Unterkante.
 *  - Tagband: Wohnküche (an der Diele) | Zimmer (am Flur);
 *  - Mittelzone: Diele unter der Kerbe | Kern (WC an der Diele, Bad am Schacht, Abstellraum; dahinter der Flurgang) | Flur;
 *  - Rückband: Kerbe | Zimmer | Schlafen, beide am Flurgang.
 */
export const TYP_4ZI_KERN_A: UnitPattern = {
  id: 'TYP-4Zi-KERN-a',
  label_de: '4 Zi mit Installationskern in der Mitte: Bad, WC und Abstellraum als Block, Diele und Flur umfassen ihn, Wohnküche und Zimmer an der Tagfassade, Zimmer und Schlafen an der Rückfassade',
  family: 'RING',
  unitTypes: ['4Zi'],
  typologies: ['Zweispaenner', 'Dreispaenner', 'Einspaenner'],
  slotKinds: [],
  modes: MODES,
  requires: 'ctx.dual && ctx.voids == 1 && ctx.width >= 8.8 && ctx.width <= 11.0 && ctx.depth >= 12.0 && ctx.depth <= 14.5',
  axiom: 'U',
  rules: [
    // Tiefen und Breiten so begrenzt, dass das Zimmer unter 16,9 m² und der Flur (Gang + Spalte) unter 12,1 m² bleibt
    split('U', 'across', 'fixed', [['DAY', { min: 4.2, pref: 4.6, max: 4.9 }], ['MID', { min: 2.8, pref: 3.4, max: 3.9 }], ['NIGHT', S.rest(3.4)]], 'Tagband, Mittelzone mit dem Kern, Rückband neben der Kerbe', ['C-S9', 'C-H1']),
    split('DAY', 'along', 'mirrorable', [['WK', S.rest(4.4)], ['Z1', { min: 3.0, pref: 3.25, max: 3.4 }]], 'Wohnküche an der Diele | Zimmer am Flur (C-S9)', ['C-S9']),
    split('MID', 'along', 'mirrorable', [['D', { min: 1.6, pref: 2.0, max: 2.6 }], ['CORE', S.rest(4.0)], ['FLC', { min: 1.1, pref: 1.2, max: 1.35 }]], 'Diele unter der Kerbe | Installationskern | Flur', ['C-H1', 'C-H8']),
    split('CORE', 'across', 'fixed', [['BLOCK', { min: 2.1, pref: 2.5, max: 2.8 }], ['FLP', S.rest(1.0)]], 'Block aus Nassräumen, dahinter der Flurgang zwischen Diele und Flur', ['C-H8', 'C-H1']),
    split('BLOCK', 'along', 'mirrorable', [['WC', { min: 1.3, pref: 1.5, max: 1.9 }], ['BA', S.rest(2.2)], ['AB', { min: 0.9, pref: 1.25, max: 2.2 }]], 'WC an der Diele, Bad am Schacht, Abstellraum am Flur (C-H9, C-H8, B-09)', ['C-H9', 'C-H8', 'B-09']),
    split('NIGHT', 'along', 'mirrorable', [['VN', NOTCH], ['Z2', { min: 2.8, pref: 3.2, max: 3.35 }], ['SL', S.rest(3.2)]], 'Kerbe | Zimmer | Schlafen an der Rückfassade (D-05)', ['D-05']),
    voidRule('VN'),
    room('D', 'DIELE', 'd', 'Diele unter der Kerbe am Eingang', ['C-H1']),
    room('FLP', 'FLUR', 'fl', 'Flurgang hinter dem Kern, offen zur Diele'),
    room('FLC', 'FLUR', 'fl', 'Flur an der anderen Seite des Kerns'),
    room('WK', 'WOHNKUECHE', 'k+e+w', 'Wohnküche an der Tagfassade', ['C-S9']),
    room('Z1', 'ZIMMER', 'z1', 'Zimmer an der Tagfassade'),
    room('Z2', 'ZIMMER', 'z2', 'Zimmer an der Rückfassade'),
    room('SL', 'SCHLAFEN', 's', 'Schlafen an der Rückfassade (D-05)', ['D-05']),
    room('BA', 'BAD', 'b', 'Bad im Kern am Schacht (C-H8)', ['C-H8']),
    room('WC', 'WC', 'wc', 'WC im Kern an der Diele (C-H9)', ['C-H9']),
    room('AB', 'ABSTELL', 'a', 'Abstellraum im Kern am Flur (B-09)', ['B-09']),
  ],
  contract: C4_WK,
  prior: 0.03,
  refs: ['C-H1', 'C-H8', 'C-H9', 'C-S9', 'D-05', 'B-09'],
  source_de: `${SOURCE_FALLER}: Esslingen Kornhalde 1967–70 (Installationsblock frei im Raum); architektieren.ch (Bad als Kern in der Mitte)`,
};

export const TYPOLOGIE_PATTERNS: readonly UnitPattern[] = [TYP_2ZI_KERN_DURCH_A, TYP_3ZI_KERN_DURCH_A, TYP_2ZI_ZEILE_A, TYP_4ZI_KERN_A];
