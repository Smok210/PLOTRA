import type { UnitPattern } from '@/model';
import { C3_WK, C3_WK_FL, C3_WK_FL_DB, C3_WK_NOA, C4_WK } from './contracts';
import { S, room, split } from './dsl';

/**
 * Eckwohnungen (Punkthaus, Kopf- und Eckslots): Aufenthaltsräume an Tag- und Seitenfassade, Wohnen über Eck,
 * Diele und Nassräume an der Kernseite. Eigene Entwürfe nach Regelwerk C-S9, C-H1, C-H3.
 */

const TYPO: UnitPattern['typologies'] = ['Punkthaus', 'Zweispaenner', 'Dreispaenner', 'Vierspaenner', 'Einspaenner', 'Laubengang'];
const KINDS: UnitPattern['slotKinds'] = ['corner', 'point', 'head', 'L', 'dual'];
const MODES: UnitPattern['modes'] = ['standard', 'BF', 'R'];

export const PH_3ZI_ECK_A: UnitPattern = {
  id: 'PH-3Zi-ECK-a',
  label_de: '3 Zi über Eck: Wohnküche und Schlafräume an der Tagfassade, Flur davor, L-förmige Diele zur Kernseite',
  family: 'PUNKT_ECK',
  unitTypes: ['3Zi'],
  typologies: TYPO,
  slotKinds: KINDS,
  modes: MODES,
  requires: 'ctx.facades >= 2',
  axiom: 'U',
  rules: [
    split('U', 'across', 'fixed', [['FRONT', { min: 3.8, pref: 4.4, max: 5.4 }], ['MIDB', { min: 1.2, pref: 1.4, max: 2.2 }], ['BACK', S.rest(2.4)]], 'Drei Bänder: Tag – Flur – Kernseite', ['A-12']),
    split('FRONT', 'along', 'mirrorable', [['Z1', S.zimmer()], ['SL', S.schlafen()], ['WK', S.rest(3.125)]], 'Aufenthaltsräume an der Tagfassade, Wohnküche über Eck (C-S9)', ['C-H6', 'C-S9']),
    split('MIDB', 'along', 'mirrorable', [['FL', S.rest(1.1)], ['DM', { min: 1.6, pref: 2.2, max: 3.0 }]], 'Flur vor den Schlafräumen, Diele vor der Wohnküche', ['C-H3']),
    split('BACK', 'along', 'mirrorable', [['BA', S.bad()], ['AB', S.abstell()], ['DB', S.rest(1.4)]], 'Bad am Flur, Abstell und Diele am Eingang', ['C-H8', 'C-H1']),
    room('DM', 'DIELE', 'd', 'Diele (Teil vor der Wohnküche)', ['C-H1']),
    room('DB', 'DIELE', 'd', 'Diele (Teil am Eingang)', ['C-H1']),
    room('FL', 'FLUR', 'fl', 'Flur'),
    room('WK', 'WOHNKUECHE', 'k+e+w', 'Wohnküche über Eck', ['C-S9']),
    room('SL', 'SCHLAFEN', 's', 'Schlafen'),
    room('Z1', 'ZIMMER', 'z1', 'Zimmer'),
    room('BA', 'BAD', 'b', 'Bad (C-H8)', ['C-H8']),
    room('AB', 'ABSTELL', 'a', 'Abstellraum (B-09)', ['B-09']),
  ],
  contract: C3_WK_FL,
  prior: 0,
  refs: ['C-S9', 'C-H1', 'C-H3'],
  source_de: 'BKG-H Entwurfsmuster (eigene Ableitung aus dem Regelwerk)',
};

/**
 * Dok. 81 §22 (Nutzer 26.11.2026 zum Punkthaus 24 × 24 m: „Wohnküchen größer, Schlafen rechteckig, Flur kürzen in den Eckwohnungen“):
 * 3 Zi im Band vor dem Flurring, Ecke mit zwei Fassaden. Wohnküche rechteckig über die ganze Tiefe in der Ecke, Zimmer und Schlafen
 * rechteckig an der Tagfassade, dahinter kurze Diele am Eingang (Ring) und Bad.
 */
export const PH_3ZI_BAND_A: UnitPattern = {
  id: 'PH-3Zi-BAND-a',
  label_de: '3 Zi im Band am Flurring: Wohnküche über Eck und ganze Tiefe, Zimmer und Schlafen rechteckig, kurze Diele mit Bad am Eingang',
  family: 'PUNKT_ECK',
  unitTypes: ['3Zi'],
  // nur der Ring um den festen Innenkern (Punkthaus-Hochhaus, Skelett-Typologie Vierspänner) – nicht Laubengang- und Spänner-Ecken
  typologies: ['Vierspaenner'],
  slotKinds: KINDS,
  modes: MODES,
  requires: 'ctx.facades >= 2 && ctx.width >= 10',
  axiom: 'U',
  rules: [
    split('U', 'along', 'mirrorable', [['WK', { min: 4.4, pref: 5.0, max: 6.4 }], ['MID', { min: 2.5, pref: 2.9, max: 3.4 }], ['END', S.rest(3.4)]], 'Spalten: Wohnküche in der Ecke über die ganze Tiefe, Zimmer, Schlafen', ['C-S9', 'C-H6']),
    split('MID', 'across', 'fixed', [['Z1', { min: 3.6, pref: 4.2, max: 4.8 }], ['DI1', S.rest(1.3)]], 'Zimmer an der Tagfassade, Diele dahinter', ['C-H1']),
    split('END', 'across', 'fixed', [['SL', { min: 3.6, pref: 4.2, max: 4.8 }], ['BK', S.rest(1.3)]], 'Schlafen an der Tagfassade, Diele und Bad dahinter', ['C-H8']),
    split('BK', 'along', 'mirrorable', [['DI2', { min: 0.9, pref: 1.1, max: 1.6 }], ['BA', S.rest(1.875)]], 'Diele bis vor das Schlafen, Bad am Ende', ['C-H8']),
    room('WK', 'WOHNKUECHE', 'k+e+w', 'Wohnküche über Eck und ganze Tiefe', ['C-S9']),
    room('Z1', 'ZIMMER', 'z1', 'Zimmer'),
    room('SL', 'SCHLAFEN', 's', 'Schlafen'),
    room('DI1', 'DIELE', 'd', 'Diele am Eingang', ['C-H1']),
    room('DI2', 'DIELE', 'd', 'Diele vor dem Schlafen', ['C-H1']),
    room('BA', 'BAD', 'b', 'Bad (C-H8)', ['C-H8']),
  ],
  contract: C3_WK_NOA,
  prior: 0,
  refs: ['C-S9', 'C-H1'],
  source_de: 'Nutzerhinweis 26.11.2026 (Dok. 81 §22), eigene Ableitung',
};

export const PH_4ZI_ECK_A: UnitPattern = {
  id: 'PH-4Zi-ECK-a',
  label_de: '4 Zi über Eck: Wohnküche an der Tagfassade, Flur in der Mitte, L-förmige Diele zur Kernseite',
  family: 'PUNKT_ECK',
  unitTypes: ['4Zi'],
  typologies: TYPO,
  slotKinds: KINDS,
  modes: MODES,
  requires: 'ctx.facades >= 2 && ctx.width >= 10',
  axiom: 'U',
  rules: [
    split('U', 'across', 'fixed', [['FRONT', { min: 3.8, pref: 4.4, max: 5.4 }], ['MIDB', { min: 1.2, pref: 1.4, max: 2.2 }], ['BACK', S.rest(2.6)]], 'Drei Bänder: Tag – Flur – Kernseite', ['A-12']),
    split('FRONT', 'along', 'mirrorable', [['Z1', S.zimmer()], ['SL', S.schlafen()], ['WK', S.rest(3.125)]], 'Aufenthaltsräume an der Tagfassade', ['C-H6', 'C-S9']),
    split('MIDB', 'along', 'mirrorable', [['FL', S.rest(1.1)], ['DM', { min: 1.6, pref: 2.2, max: 3.0 }]], 'Flur vor den Zimmern, Diele vor der Wohnküche', ['C-H3']),
    split('BACK', 'along', 'mirrorable', [['Z2', { min: 2.8, pref: 3.2, max: 4.0 }], ['BA', S.bad()], ['WCC', { min: 1.375, pref: 1.5, max: 2.0 }], ['DB', S.rest(1.4)]], 'Zimmer an der Seitenfassade, Nassräume am Flur, Diele am Eingang', ['C-H8', 'C-H9']),
    // D3 (RFC 011): WC ≤ 3,8 m² – Abstellraum at the Flur (door fl–a), compact WC behind it beside the Diele (d–wc)
    split('WCC', 'across', 'fixed', [['AB', S.rest(0.9)], ['WC', { min: 1.6, pref: 2.0, max: 2.6 }]], 'Abstellraum am Flur, WC kompakt dahinter an der Diele (D3)', ['EV-WC-MAX', 'C-H9']),
    room('DM', 'DIELE', 'd', 'Diele (Teil vor der Wohnküche)', ['C-H1']),
    room('DB', 'DIELE', 'd', 'Diele (Teil am Eingang)', ['C-H1']),
    room('FL', 'FLUR', 'fl', 'Flur'),
    room('WK', 'WOHNKUECHE', 'k+e+w', 'Wohnküche über Eck', ['C-S9']),
    room('SL', 'SCHLAFEN', 's', 'Schlafen'),
    room('Z1', 'ZIMMER', 'z1', 'Zimmer'),
    room('Z2', 'ZIMMER', 'z2', 'Zimmer an der Seitenfassade'),
    room('BA', 'BAD', 'b', 'Bad (C-H8)', ['C-H8']),
    room('WC', 'WC', 'wc', 'separates WC (C-H9)', ['C-H9']),
    room('AB', 'ABSTELL', 'a', 'Abstellraum (B-09)', ['B-09']),
  ],
  contract: C4_WK,
  prior: 0,
  refs: ['C-S9', 'C-H3', 'C-H9'],
  source_de: 'BKG-H Entwurfsmuster (eigene Ableitung aus dem Regelwerk)',
};

/**
 * Eckwohnung neben dem Eckkern (RFC 018 §4.6, Nutzer 03.11.2026: Eingang oben am Podest, kurze Diele am Kern,
 * Wohnküche am Eingang, Zimmer über Wohnküche/Wohnflur): Gelenkspalte mit Fassaden an zwei Seiten, Eingang an einem
 * Ende der Kernseite. Am anderen Ende Zimmer und Schlafen an der Fassade, davor ein Flurband; am Eingangsende die
 * Wohnküche an der Längsfassade, daneben ein Dielenstreifen und an der Kernseite Bad, Abstellraum und die Diele an der
 * Wohnungstür. Die Wohnflur-Variante (gen/unit/wohnflur.ts) gibt den Dielenstreifen an die Wohnküche – dann bleibt nur
 * die Diele an der Tür, der Flur wird über die Wohnküche erreicht.
 */
export const EK_3ZI_SPALTE_A: UnitPattern = {
  id: 'EK-3Zi-SPALTE-a',
  label_de: '3 Zi Eckwohnung neben dem Eckkern: Wohnküche am Eingang, Zimmer und Schlafen am anderen Ende, Bad und Abstellraum am Kern',
  family: 'PUNKT_ECK',
  unitTypes: ['3Zi'],
  typologies: ['Punkthaus'],
  slotKinds: ['corner'],
  modes: MODES,
  requires: 'ctx.facades >= 2',
  axiom: 'U',
  rules: [
    split('U', 'across', 'mirrorable', [['END', { min: 3.375, pref: 4.0, max: 4.75 }], ['FL', { min: 1.25, pref: 1.25, max: 1.5 }], ['HEAD', S.rest(4.5)]], 'Zimmerende – Flur – Eingangsende', ['A-12', 'C-H3']),
    split('END', 'along', 'mirrorable', [['Z1', S.zimmer()], ['SL', S.rest(2.875)]], 'Zimmer und Schlafen an der Fassade am Flur', ['C-H6']),
    split('HEAD', 'along', 'mirrorable', [['CS', { min: 1.875, pref: 2.375, max: 3.0 }], ['DVC', { min: 1.25, pref: 1.25, max: 1.5 }], ['WK', S.rest(3.3)]], 'Nebenräume am Kern, Dielenstreifen, Wohnküche an der Längsfassade', ['C-S9', 'C-H1']),
    split('CS', 'across', 'mirrorable', [['BA', { min: 2.25, pref: 2.75, max: 3.5 }], ['DT', S.rest(1.5)]], 'Bad unter der Diele an der Wohnungstür', ['C-H8', 'C-H1']),
    // the Dielenstreifen keeps a piece at the Wohnungstür (DVT, beside DT): the Diele then touches the Wohnküche even when
    // the Wohnflur variant gives the lower piece (DV) to the Wohnküche
    split('DVC', 'across', 'mirrorable', [['DV', { min: 1.5, pref: 2.5, max: 4.5 }], ['DVT', S.rest(1.25)], ['AB', { min: 1.0, pref: 1.25, max: 2.0 }]], 'Dielenstreifen zum Flur, Dielenteil an der Wohnungstür, Abstellraum am Kopf', ['C-H1', 'B-09']),
    room('DV', 'DIELE', 'd', 'Diele (Streifen zum Flur, Wohnflur-Variante: Teil der Wohnküche)', ['C-H1']),
    room('DVT', 'DIELE', 'd', 'Diele (Teil an der Wohnungstür vor der Wohnküche)', ['C-H1']),
    room('DT', 'DIELE', 'd', 'Diele an der Wohnungstür', ['C-H1']),
    room('FL', 'FLUR', 'fl', 'Flur vor Zimmer und Schlafen'),
    room('WK', 'WOHNKUECHE', 'k+e+w', 'Wohnküche am Eingang', ['C-S9']),
    room('SL', 'SCHLAFEN', 's', 'Schlafen'),
    room('Z1', 'ZIMMER', 'z1', 'Zimmer'),
    room('BA', 'BAD', 'b', 'Bad (C-H8)', ['C-H8']),
    room('AB', 'ABSTELL', 'a', 'Abstellraum (B-09)', ['B-09']),
  ],
  contract: C3_WK_FL_DB,
  prior: 0,
  refs: ['C-S9', 'C-H1', 'C-H3'],
  source_de: 'BKG-H Entwurfsmuster nach Skizze des Nutzers (Eckkern, 03.11.2026)',
};

/**
 * Eckwohnung neben dem Eckkern mit Eingang auf halber Höhe (RFC 018 §4.6, Nutzer 03.11.2026 „die andere Lösung“:
 * Podest mittig an der Eckwohnung, der Laubengang läuft über dem Kern ins Gelenk): Diele als Querband am Eingang mit
 * Tageslichtbad am Fassadenende, Zimmer und Schlafen an der Stirnfassade auf der einen Seite, Wohnküche an der
 * Längsfassade und Abstellraum am Kern auf der anderen. Diele als Verteiler ohne Flur (C-H1).
 */
export const EK_3ZI_MITTE_A: UnitPattern = {
  id: 'EK-3Zi-MITTE-a',
  label_de: '3 Zi Eckwohnung neben dem Eckkern, Eingang mittig: Dielenband mit Tageslichtbad, Zimmer an der Stirnfassade, Wohnküche an der Längsfassade',
  family: 'PUNKT_ECK',
  unitTypes: ['3Zi'],
  typologies: ['Punkthaus'],
  slotKinds: ['corner'],
  modes: MODES,
  requires: 'ctx.facades >= 2',
  axiom: 'U',
  rules: [
    split('U', 'across', 'mirrorable', [['ROOMS', { min: 4.25, pref: 5.0, max: 6.5 }], ['MID', { min: 1.5, pref: 1.625, max: 2.125 }], ['DAY', S.rest(3.6)]], 'Zimmer – Dielenband am Eingang – Wohnküche (C-H1)', ['C-H1']),
    split('MID', 'along', 'mirrorable', [['D', S.rest(3.0)], ['BA', { min: 2.25, pref: 2.375, max: 2.625 }]], 'Diele am Eingang, Tageslichtbad am Fassadenende (C-H8)', ['C-H1', 'C-H8']),
    split('ROOMS', 'along', 'mirrorable', [['Z1', S.zimmer()], ['SL', S.rest(2.875)]], 'Zimmer und Schlafen an der Fassade an der Diele', ['C-H6']),
    split('DAY', 'along', 'mirrorable', [['AB', { min: 1.5, pref: 1.75, max: 2.125 }], ['WK', S.rest(3.6)]], 'Abstellraum am Kern, Wohnküche an der Längsfassade', ['B-09', 'C-S9']),
    room('D', 'DIELE', 'd', 'Diele (Verteiler)', ['C-H1']),
    room('WK', 'WOHNKUECHE', 'k+e+w', 'Wohnküche', ['C-S9']),
    room('SL', 'SCHLAFEN', 's', 'Schlafen'),
    room('Z1', 'ZIMMER', 'z1', 'Zimmer'),
    room('BA', 'BAD', 'b', 'Tageslichtbad (C-H8)', ['C-H8']),
    room('AB', 'ABSTELL', 'a', 'Abstellraum (B-09)', ['B-09']),
  ],
  contract: C3_WK,
  prior: 0,
  refs: ['C-S9', 'C-H1'],
  source_de: 'BKG-H Entwurfsmuster nach Vorgabe des Nutzers (Eckkern, Podest mittig, 03.11.2026)',
};

/**
 * Eckwohnung neben dem Eckkern, Eingang in der oberen Hälfte der Kernseite (V3, Nutzer 03.11.2026 „überdimensionierte
 * Verkehrsfläche reduzieren“): Zimmer und Schlafen an der Stirnfassade, darüber ein kurzes Dielenband mit dem
 * Tageslichtbad an der Längsfassade, am Kern ein Dielenstück bis zur Wohnungstür mit dem Abstellraum darüber, daneben
 * die Wohnküche an der Längsfassade. Diele als Verteiler, kein Flur.
 */
export const EK_3ZI_MITTE_B: UnitPattern = {
  id: 'EK-3Zi-MITTE-b',
  label_de: '3 Zi Eckwohnung neben dem Eckkern, Eingang am Kern: Zimmer an der Stirnfassade, Dielenband mit Tageslichtbad, Wohnküche an der Längsfassade',
  family: 'PUNKT_ECK',
  unitTypes: ['3Zi'],
  typologies: ['Punkthaus'],
  slotKinds: ['corner'],
  modes: MODES,
  requires: 'ctx.facades >= 2',
  axiom: 'U',
  rules: [
    split('U', 'across', 'fixed', [['ROOMS', { min: 4.25, pref: 4.625, max: 5.25 }], ['MID', { min: 1.25, pref: 1.375, max: 1.625 }], ['TOP', S.rest(4.5)]], 'Zimmer – Dielenband – Wohnküche', ['C-H1']),
    split('ROOMS', 'along', 'fixed', [['Z1', S.zimmer()], ['SL', S.rest(2.875)]], 'Zimmer und Schlafen an der Stirnfassade', ['C-H6']),
    split('MID', 'along', 'fixed', [['D1', S.rest(3.5)], ['BA', { min: 2.25, pref: 2.5, max: 2.875 }]], 'Dielenband, Tageslichtbad an der Längsfassade', ['C-H1', 'C-H8']),
    split('TOP', 'along', 'fixed', [['DC', { min: 1.5, pref: 1.75, max: 2.0 }], ['WK', S.rest(3.6)]], 'Dielenstück am Kern, Wohnküche an der Längsfassade', ['C-H1', 'C-S9']),
    split('DC', 'across', 'fixed', [['D2', { min: 2.0, pref: 2.75, max: 3.5 }], ['AB', S.rest(1.25)]], 'Diele bis zur Wohnungstür, Abstellraum darüber', ['C-H1', 'B-09']),
    room('D1', 'DIELE', 'd', 'Dielenband', ['C-H1']),
    room('D2', 'DIELE', 'd', 'Diele an der Wohnungstür', ['C-H1']),
    room('WK', 'WOHNKUECHE', 'k+e+w', 'Wohnküche an der Längsfassade', ['C-S9']),
    room('SL', 'SCHLAFEN', 's', 'Schlafen'),
    room('Z1', 'ZIMMER', 'z1', 'Zimmer'),
    room('BA', 'BAD', 'b', 'Tageslichtbad (C-H8)', ['C-H8']),
    room('AB', 'ABSTELL', 'a', 'Abstellraum (B-09)', ['B-09']),
  ],
  contract: C3_WK,
  prior: 0,
  refs: ['C-S9', 'C-H1'],
  source_de: 'BKG-H Entwurfsmuster (Eckkern, Eingang am Kern, 03.11.2026)',
};
