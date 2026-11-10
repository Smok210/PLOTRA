import type { GRule, SymbolId, UnitPattern } from '@/model';
import { C3_WK, C4_WK, C4_WK_DA, C4_WK_DZ, C5_FLUR, C5_FLUR_DZ } from './contracts';
import { LOGGIA_DEPTH_FIXED, S, anchor, choice, room, split, voidRule } from './dsl';
import { sided } from './zweispaenner';

/**
 * Phase D (4-Zi-Handmuster, Vorschau): End-, L-Feld- und Eckwohnungen für die tiefen Kopf- und Kernslots, in denen
 * die bisherigen 4-Zi-Muster nicht ableitbar waren (G1-Endslot 12,15 × 12,30 m mit Kerbe am Kern, L-Felder von G4).
 * Eigene Entwürfe nach Regelwerk (C-H1, C-H3, C-H8, C-H9, C-S9, D-05) – abstrakte Entwurfsstrategien, keine Pläne,
 * Koordinaten oder Maßketten aus Referenzdatensätzen (§ 44b UrhG, FTO architektur-generator §8.3).
 *
 * Gemeinsame Strategie der Endwohnung („Nassgruppe an der Wohnungstür“): der Schacht steht an der Trennwand direkt
 * neben der Kerbe des Treppenhauses. Das WC sitzt am Schacht und öffnet zur Diele, das Bad liegt daneben unter dem
 * Flur (Installationswand gemeinsam), ein Dielenarm zwischen beiden führt zur Wohnküche an der Tagfassade. Das
 * Schlafen liegt am Flurende an der Tagfassade (Flurstich + Abstellraum davor), die übrigen Zimmer im Nachtband.
 *
 * Status: seit der Integration Phase D B/C Teil der Standardbibliothek (index.ts BASE, Golden-Hashes neu erzeugt);
 * die fachliche Durchsicht durch das Büro (Größen-Priors pref/max) steht noch aus.
 */

const MODES: UnitPattern['modes'] = ['standard', 'BF', 'R'];
const SIDE_ENTRY = "ctx.dual && (ctx.entrySide == 'W' || ctx.entrySide == 'E')";

/** Entry band (Diele + Flur) anchored at a side entry; remainders: day part (touching S) and night part. */
function entryBand(lhs: SymbolId, band: SymbolId, day: SymbolId, night: SymbolId): GRule[] {
  return [
    anchor(lhs, 'entry', band, S.rest(0), { min: 1.25, pref: 1.5, max: 2.0 }, [`${lhs}_RA`, `${lhs}_RB`], 'Diele-/Flurband an der Wohnungstür (C-H1, C-H3)', ['C-H1', 'C-H3']),
    ...sided(`${lhs}_RA`, day, night),
    ...sided(`${lhs}_RB`, day, night),
  ];
}

/**
 * Endwohnung eines Zweispänners (tiefer Slot ≈ 12,3 m, durchgesteckt, Seiteneingang an der Kerbe): Tagzone an der
 * besseren Fassade (Wohnküche + Schlafen über die Tagfassade), Nachtband mit zwei Zimmern, Flur dazwischen; WC am
 * Schacht neben der Wohnungstür, Bad daneben am Flur, Abstellraum am Flurstich vor dem Schlafen.
 */
export const Z2_4ZI_ENDE_A: UnitPattern = {
  id: 'Z2-4Zi-ENDE-a',
  label_de: '4 Zi Endwohnung: Nassgruppe am Schacht neben der Wohnungstür, Dielenarm zur Wohnküche, Schlafen an der Tagfassade',
  family: 'KOPF',
  unitTypes: ['4Zi'],
  typologies: ['Zweispaenner', 'Einspaenner', 'Dreispaenner', 'Vierspaenner', 'Punkthaus'],
  slotKinds: ['dual', 'head', 'corner', 'L'],
  modes: MODES,
  requires: `${SIDE_ENTRY} && ctx.depth >= 10.5 && ctx.width >= 8.5`,
  axiom: 'U',
  rules: [
    ...entryBand('U', 'HB', 'DAY', 'NIGHT'),
    split('HB', 'along', 'mirrorable', [['D', { min: 1.6, pref: 2.2, max: 3.2 }], ['FL', S.rest(1.1)]], 'Diele an der Wohnungstür, Flur zu den Schlafräumen', ['C-H1', 'C-H3']),
    split('DAY', 'along', 'mirrorable', [['WA', { min: 5.5, pref: 6.6, max: 7.6 }], ['SLC', S.rest(3.0)]], 'Tagzone: Wohnküche mit Nassgruppe, Schlafen an der Tagfassade am Flurende', ['C-S9', 'D-05']),
    split('SLC', 'across', 'fixed', [['SL', S.rest(3.4)], ['SLR', { min: 1.5, pref: 2.0, max: 2.6 }]], 'Schlafen an der Fassade, Vorbereich mit Abstellraum dahinter', ['D-05', 'B-09']),
    split('SLR', 'along', 'mirrorable', [['FS', { min: 1.1, pref: 1.25, max: 1.5 }], ['AB', S.rest(0.8)]], 'Flurstich zum Schlafen, Abstellraum daneben', ['C-H3', 'B-09']),
    room('FS', 'FLUR', 'fl', 'Flurstich vor dem Schlafen'),
    split('WA', 'across', 'fixed', [['WK', S.rest(3.6)], ['SV', { min: 1.9, pref: 2.3, max: 2.8 }]], 'Wohnküche an der Fassade, Nassgruppe dahinter (Mittelzone)', ['C-S9', 'C-H8']),
    split('SV', 'along', 'mirrorable', [['WC', { min: 1.25, pref: 1.45, max: 1.75 }], ['DS', S.rest(1.25)], ['BA', { min: 1.9, pref: 2.4, max: 3.0 }]], 'WC am Schacht, Dielenarm zur Wohnküche, Bad am Flur', ['C-H8', 'C-H9', 'C-H1']),
    split('NIGHT', 'along', 'mirrorable', [['Z1', S.zimmer()], ['Z2', S.rest(2.6)]], 'Nachtband: zwei Zimmer am Flur (D-05)', ['D-05']),
    room('D', 'DIELE', 'd', 'Diele an der Wohnungstür', ['C-H1']),
    room('DS', 'DIELE', 'd', 'Dielenarm zwischen WC und Bad zur Wohnküche', ['C-H1']),
    room('FL', 'FLUR', 'fl', 'Flur zu den Schlafräumen'),
    room('WK', 'WOHNKUECHE', 'k+e+w', 'Wohnküche an der Tagfassade', ['C-S9']),
    room('SL', 'SCHLAFEN', 's', 'Schlafen an der Tagfassade am Flurende'),
    room('Z1', 'ZIMMER', 'z1', 'Zimmer'),
    room('Z2', 'ZIMMER', 'z2', 'Zimmer'),
    room('BA', 'BAD', 'b', 'Bad am Flur, neben dem WC (C-H8)', ['C-H8']),
    room('WC', 'WC', 'wc', 'WC am Schacht (C-H9)', ['C-H9']),
    room('AB', 'ABSTELL', 'a', 'Abstellraum am Flurende (B-09)', ['B-09']),
  ],
  contract: C4_WK,
  prior: 0.02,
  refs: ['C-H1', 'C-H3', 'C-H8', 'C-H9'],
  source_de: 'BKG-H Entwurfsmuster (eigene Ableitung aus dem Regelwerk)',
};

/**
 * Eckwohnung (Punkthaus, Kopf/Ecke): Schlafräume an der Tagfassade, Schlafen über Eck, Wohnküche an der
 * Seitenfassade; Diele vom Eingang an der Kerbe zur Wohnküche, Flur hinter den Schlafräumen, Bad im inneren Winkel.
 * Topologie: im 4-Zi-Template erreichen Schlafräume und Bad nur den Flur, die Wohnküche nur die Diele. Liegt die
 * Wohnküche in der Außenecke und je ein Schlafraum an beiden Fassaden, kreuzen sich Dielenweg (Tür–Wohnküche) und
 * Flur (Schlafräume beider Flügel) – planar unmöglich. Daher: alle Schlafräume an der Tagfassade (Schlafen über
 * Eck), Wohnküche an der Seitenfassade, Diele vom Eingang an der Kerbe zur Wohnküche, Flur hinter den Schlafräumen.
 * Keine Küchenvariante (kitchenVariants NO_VARIANT): die Küchenspalte würde an der Seitenfassade das Fenster verlieren.
 */
export const PH_4ZI_ECK_B: UnitPattern = {
  id: 'PH-4Zi-ECK-b',
  label_de: '4 Zi Eckwohnung: Schlafräume an der Tagfassade, Schlafen über Eck, Wohnküche an der Seitenfassade, Diele zur Wohnküche',
  family: 'PUNKT_ECK',
  unitTypes: ['4Zi'],
  typologies: ['Punkthaus', 'Zweispaenner', 'Dreispaenner', 'Vierspaenner', 'Einspaenner'],
  slotKinds: ['corner', 'point', 'head', 'L'],
  modes: MODES,
  requires: 'ctx.facades >= 2 && ctx.width >= 9.5 && ctx.depth >= 9.5',
  axiom: 'U',
  rules: [
    split('U', 'across', 'fixed', [['SB', { min: 3.8, pref: 4.1, max: 4.8 }], ['NB', S.rest(4.5)]], 'Schlafräume an der Tagfassade, Diele/Wohnen dahinter', ['C-H6', 'D-05']),
    split('SB', 'along', 'fixed', [['Z1', { min: 3.875, pref: 4.0, max: 4.6 }], ['Z2', { min: 2.875, pref: 3.0, max: 3.6 }], ['SL', S.rest(3.4)]], 'Zimmer an der Tagfassade, Schlafen über Eck', ['C-H6', 'D-05']),
    // two complete alternatives of the back zone (each holds every tag once): WC at the Diele beside the Abstellraum
    // (shaft at the inner wall) or WC in the inner corner beside the Bad (shaft at the party wall)
    choice('NB', [['NBA', 0], ['NBB', 0.02]], 'WC an der Diele oder im inneren Winkel – je nach Schachtlage'),
    split('NBA', 'along', 'fixed', [['NWA', { min: 2.6, pref: 2.9, max: 3.4 }], ['NRA', S.rest(5.5)]], 'Nassgruppe im inneren Winkel, Diele und Wohnküche', ['C-H8', 'C-H1']),
    split('NWA', 'across', 'fixed', [['BA', S.rest(1.9)], ['DA', { min: 2.5, pref: 4.6, max: 5.5 }]], 'Bad am Flur im inneren Winkel, Dielenarm zur Wohnungstür', ['C-H8', 'C-H1']),
    split('NRA', 'across', 'fixed', [['FL', { min: 1.1, pref: 1.25, max: 1.5 }], ['URA', S.rest(3.5)]], 'Flur hinter den Schlafräumen', ['C-H3']),
    split('URA', 'along', 'fixed', [['DCA', S.rest(2.4)], ['WK', { min: 4.2, pref: 4.8, max: 5.6 }]], 'Diele, Wohnküche an der Seitenfassade', ['C-H1', 'C-S9']),
    split('DCA', 'across', 'fixed', [['D', S.rest(1.6)], ['DT', { min: 1.3, pref: 1.375, max: 2.2 }]], 'Diele, WC und Abstellraum an der Innenwand', ['C-H1', 'C-H9']),
    // the inner-wall strip may start with the landing notch of the core (wide notch over the entry): void piece first
    choice('DT', [['DT1', 0], ['DT2', 0]], 'WC und Abstellraum an der Innenwand, ggf. neben der Kerbe'),
    split('DT1', 'along', 'mirrorable', [['WC', { min: 1.25, pref: 1.5, max: 2.0 }], ['AB', S.rest(0.8)]], 'WC und Abstellraum an der Diele', ['C-H9', 'B-09']),
    split('DT2', 'along', 'fixed', [['VN', { min: 0.5, pref: 1.0, max: 2.0 }], ['WC', { min: 1.25, pref: 1.5, max: 2.0 }], ['AB', S.rest(0.8)]], 'Kerbe, WC und Abstellraum an der Diele', ['C-H9', 'B-09']),
    voidRule('VN'),
    split('NBB', 'along', 'fixed', [['NWB', { min: 2.6, pref: 2.9, max: 3.4 }], ['NRB', S.rest(5.5)]], 'Nassgruppe im inneren Winkel, Diele und Wohnküche', ['C-H8', 'C-H1']),
    split('NWB', 'across', 'fixed', [['BA', { min: 1.9, pref: 2.2, max: 2.8 }], ['WCW', { min: 1.25, pref: 1.5, max: 1.75 }], ['DA', S.rest(1.0)]], 'Bad, WC am Schacht, Dielenarm zur Wohnungstür', ['C-H8', 'C-H9', 'C-H1']),
    split('NRB', 'across', 'fixed', [['FL', { min: 1.1, pref: 1.25, max: 1.5 }], ['URB', S.rest(3.5)]], 'Flur hinter den Schlafräumen', ['C-H3']),
    split('URB', 'along', 'fixed', [['DCB', S.rest(2.4)], ['WK', { min: 4.2, pref: 4.8, max: 5.6 }]], 'Diele, Wohnküche an der Seitenfassade', ['C-H1', 'C-S9']),
    split('DCB', 'across', 'fixed', [['D', S.rest(1.6)], ['DU', { min: 1.0, pref: 1.375, max: 2.0 }]], 'Diele, Abstellraum an der Innenwand', ['B-09']),
    choice('DU', [['DU1', 0], ['DU2', 0]], 'Abstellraum an der Innenwand, ggf. neben der Kerbe'),
    split('DU1', 'along', 'fixed', [['AB', S.rest(0.8)]], 'Abstellraum an der Diele', ['B-09']),
    split('DU2', 'along', 'fixed', [['VN', { min: 0.5, pref: 1.0, max: 2.0 }], ['AB', S.rest(0.8)]], 'Kerbe, Abstellraum an der Diele', ['B-09']),
    room('D', 'DIELE', 'd', 'Diele zwischen Wohnungstür und Wohnküche', ['C-H1']),
    room('DA', 'DIELE', 'd', 'Dielenarm an der Wohnungstür', ['C-H1']),
    room('FL', 'FLUR', 'fl', 'Flur hinter den Schlafräumen'),
    room('WK', 'WOHNKUECHE', 'k+e+w', 'Wohnküche an der Seitenfassade'),
    room('SL', 'SCHLAFEN', 's', 'Schlafen über Eck'),
    room('Z1', 'ZIMMER', 'z1', 'Zimmer an der Tagfassade'),
    room('Z2', 'ZIMMER', 'z2', 'Zimmer an der Tagfassade'),
    room('BA', 'BAD', 'b', 'Bad im inneren Winkel am Flur (C-H8)', ['C-H8']),
    room('WC', 'WC', 'wc', 'WC an der Diele (C-H9)', ['C-H9']),
    room('WCW', 'WC', 'wc', 'WC am Schacht neben dem Dielenarm (C-H9)', ['C-H9']),
    room('AB', 'ABSTELL', 'a', 'Abstellraum an der Diele (B-09)', ['B-09']),
  ],
  contract: C4_WK_DA,
  prior: 0.03,
  refs: ['C-H1', 'C-H3', 'C-H8', 'C-S9'],
  source_de: 'BKG-H Entwurfsmuster (eigene Ableitung aus dem Regelwerk)',
};

/**
 * Variante der Endwohnung mit umgekehrter Raumhierarchie: Schlafen im Nachtband zur ruhigen Rückseite (D-05), das
 * Kinderzimmer am Flurende an der Tagfassade (Flurstich + Abstellraum davor). Gleiche Nassgruppe an der Wohnungstür.
 */
export const Z2_4ZI_ENDE_B: UnitPattern = {
  ...Z2_4ZI_ENDE_A,
  id: 'Z2-4Zi-ENDE-b',
  label_de: '4 Zi Endwohnung: Nassgruppe am Schacht neben der Wohnungstür, Schlafen zur Rückseite, Kinderzimmer an der Tagfassade',
  rules: [
    ...Z2_4ZI_ENDE_A.rules.filter((r) => !['SLC', 'NIGHT', 'SL', 'Z1', 'Z2'].includes(r.lhs)),
    split('SLC', 'across', 'fixed', [['Z2', S.rest(3.0)], ['SLR', { min: 1.5, pref: 2.0, max: 2.6 }]], 'Kinderzimmer an der Tagfassade, Vorbereich mit Abstellraum dahinter', ['C-S9', 'B-09']),
    split('NIGHT', 'along', 'mirrorable', [['SL', { min: 3.6, pref: 4.2, max: 5.4 }], ['Z1', S.rest(2.75)]], 'Nachtband: Schlafen zur ruhigen Rückseite, Zimmer (D-05)', ['D-05']),
    room('SL', 'SCHLAFEN', 's', 'Schlafen zur ruhigen Rückseite (D-05)', ['D-05']),
    room('Z1', 'ZIMMER', 'z1', 'Zimmer im Nachtband'),
    room('Z2', 'ZIMMER', 'z2', 'Kinderzimmer an der Tagfassade am Flurende'),
  ],
  prior: 0.03,
};

/**
 * L-Feld / Gelenk (Dreispänner-Ende neben einer großen Kerbe am Kern): wie Z2-4Zi-ENDE-a, aber die Diele läuft als
 * Dielengang über die Kerbe hinweg bis über die Nassgruppe – die Wohnungstür liegt neben der Kerbe, die Tagzone
 * beginnt erst hinter ihr. WC am Schacht an der Kerbenflanke, Dielenarm zur Wohnküche, Bad am Flur.
 */
export const Z3_4ZI_GELENK_A: UnitPattern = {
  ...Z2_4ZI_ENDE_A,
  id: 'Z3-4Zi-GELENK-a',
  label_de: '4 Zi im L-Feld: Dielengang über die Kerbe, Nassgruppe an der Kerbenflanke, Wohnküche und Schlafen an der Tagfassade',
  slotKinds: ['dual', 'head', 'corner', 'L'],
  rules: Z2_4ZI_ENDE_A.rules.map((r) =>
    r.lhs === 'HB'
      ? split('HB', 'along', 'fixed', [['D', { min: 4.6, pref: 5.6, max: 7.2 }], ['FL', S.rest(1.1)]], 'Dielengang an der Wohnungstür über die Kerbe, Flur zu den Schlafräumen', ['C-H1', 'C-H3'])
      : r.lhs === 'DAY'
        ? split('DAY', 'along', 'fixed', [['WA', { min: 5.5, pref: 6.6, max: 7.6 }], ['SLC', S.rest(3.0)]], 'Tagzone hinter der Kerbe: Wohnküche mit Nassgruppe an der Kerbenflanke, Schlafen über Eck', ['C-S9', 'D-05'])
        : r,
  ),
  prior: 0.03,
  source_de: 'BKG-H Entwurfsmuster (eigene Ableitung aus dem Regelwerk)',
};

/**
 * 5 Zi Endwohnung (Ableitung aus Z2-4Zi-ENDE-a): drei Zimmer im Nachtband, Schlafen an der Tagfassade; Wohnen unter
 * dem Dielenarm, Kochen/Essen daneben (im 5-Zi-Template ist Essen ein eigener Knoten, keine Wohnküche).
 */
export const Z2_5ZI_ENDE_A: UnitPattern = {
  ...Z2_4ZI_ENDE_A,
  id: 'Z2-5Zi-ENDE-a',
  label_de: '5 Zi Endwohnung: Nassgruppe am Schacht neben der Wohnungstür, Dielenarm zum Wohnen, Schlafen an der Tagfassade, drei Zimmer im Nachtband',
  unitTypes: ['5Zi'],
  requires: `${SIDE_ENTRY} && ctx.depth >= 10.5 && ctx.width >= 11`,
  rules: [
    ...Z2_4ZI_ENDE_A.rules.filter((r) => r.lhs !== 'NIGHT' && r.lhs !== 'WK'),
    split('WK', 'along', 'fixed', [['W', S.rest(3.6)], ['KE', S.kuecheEssen()]], 'Wohnen unter dem Dielenarm, Kochen/Essen daneben (C-S9, D-07)', ['C-S9', 'D-07']),
    room('W', 'WOHNEN', 'w', 'Wohnen an der Tagfassade', ['C-S9']),
    room('KE', 'KUECHE', 'k+e', 'Kochen/Essen offen zum Wohnen (D-07)', ['D-07']),
    split('NIGHT', 'along', 'mirrorable', [['Z1', S.zimmer()], ['Z2', S.zimmer()], ['Z3', S.rest(2.6)]], 'Nachtband: drei Zimmer am Flur (D-05)', ['D-05']),
    room('Z3', 'ZIMMER', 'z3', 'Zimmer'),
  ],
  contract: C5_FLUR,
};

/** Flur von Variante A: lichte Breite 1,15 m (Achsmaß 1,25), barrierefrei 1,275 m (1,375) – beide Flurteile gleich tief */
const FLUR_A = { min: 1.25, pref: 1.25, max: 1.25 };
const FLUR_A_BF = { min: 1.375, pref: 1.375, max: 1.375 };
const BF = "ctx.mode == 'BF'";
const NOT_BF = "ctx.mode != 'BF'";

/** Flurteil `fl` über dem Rest `low` in `lhs` (je Modus eine Regel mit fester Flurtiefe – die Teile bleiben fluchtgleich). */
function flurOver(lhs: SymbolId, low: SymbolId, fl: SymbolId, why_de: string): GRule[] {
  return [
    split(lhs, 'across', 'fixed', [[low, S.rest(1.125)], [fl, FLUR_A]], why_de, ['C-H3'], { guard: NOT_BF, id: `${lhs}:split` }),
    split(lhs, 'across', 'fixed', [[low, S.rest(1.125)], [fl, FLUR_A_BF]], `${why_de} (barrierefrei)`, ['C-H3', 'DIN 18040-2'], { guard: BF, id: `${lhs}:bf` }),
  ];
}

/**
 * Riegel-Endwohnung nach den Skizzen des Büros (02.11.2026, aus „Variante A“): 5 Zi mit drei Zimmern im Nachtband, die
 * Wohnungstür am Treppenhaus, der Flur (lichte Breite 1,15 m, barrierefrei 1,275 m) läuft von der Diele zum Giebel und
 * endet am Tageslichtbad. Das Bad steht als ein Rechteck am Giebel und ragt um seine Mehrtiefe unter die Flurflucht; das
 * Schlafen liegt darunter an Giebel und Tagfassade und erreicht den Flur mit einem Arm neben dem Bad (L-Form). An der
 * Wohnungstür unter der Kerbe des Treppenhauses: WC am Schacht, Dielenarm zu Wohnen/Essen, Abstellraum innen am Flur;
 * darunter die Küche am selben Schacht (geteilter Schacht mit dem WC) an der Tagfassade, offen zu Wohnen/Essen. Das Bad
 * bekommt einen eigenen Schacht (engine/intents.ts ownShaftBath, gen/floor planShaftsAtWet).
 *
 * Fluchtgleichheit ohne Reparatur: Bad, Flur und Diele sind je ein Rechteck. Die Badspalte am Giebel ist eine eigene
 * Spalte (Bad über dem Schlafen); die beiden Flurteile neben ihr (über dem Abstellraum, über dem Arm des Schlafens)
 * haben dieselbe feste Tiefe und hängen an derselben Oberkante (Nachtband). Die Diele liegt als eigene Zeile in der
 * Kerbenflanke (lichte Breite ≥ 1,40 m), so dass der Flur selbst schmal bleiben kann.
 */
export const Z2_5ZI_ENDE_B: UnitPattern = {
  ...Z2_5ZI_ENDE_A,
  id: 'Z2-5Zi-ENDE-b',
  label_de: '5 Zi Endwohnung: Flur endet am Tageslichtbad am Giebel, Schlafen mit Arm neben dem Bad, drei Zimmer im Nachtband, Küche und WC am Schacht des Treppenhauses',
  requires: `${SIDE_ENTRY} && ctx.depth >= 10.5 && ctx.width >= 11`,
  rules: [
    split('U', 'across', 'fixed', [['R', S.rest(5.5)], ['NIGHT', { min: 3.25, pref: 3.375, max: 3.5 }]], 'Nachtband an der Rückseite, Flur- und Tagzone davor', ['D-05']),
    split('NIGHT', 'along', 'fixed', [['Z1', { min: 2.75, pref: 3.5, max: 4.5 }], ['Z2', { min: 2.75, pref: 3.375, max: 4.5 }], ['Z3', S.rest(2.75)]], 'Nachtband: drei Zimmer am Flur (D-05)', ['D-05']),
    split('R', 'along', 'fixed', [['L', { min: 6.5, pref: 7.5, max: 8.25 }], ['RR', S.rest(4.0)]], 'Küche, Wohnen/Essen und Nebenräume an der Wohnungstür, Schlafen und Bad zum Giebel', ['C-S9', 'D-05']),
    split('L', 'across', 'fixed', [['KW', S.rest(3.6)], ['U2', { min: 3.125, pref: 3.25, max: 3.625 }]], 'Küche und Wohnen/Essen an der Tagfassade, Nebenräume und Flur dahinter', ['C-S9', 'C-H8']),
    split('KW', 'along', 'fixed', [['KE', { min: 1.875, pref: 2.25, max: 2.75 }], ['W', S.rest(3.6)]], 'Küche am Schacht des Treppenhauses, offen zu Wohnen/Essen (D-07)', ['C-H8', 'D-07']),
    split('U2', 'along', 'fixed', [['WCD', { min: 3.25, pref: 3.375, max: 3.75 }], ['C2', { min: 1.5, pref: 2.0, max: 2.5 }], ['C3', S.rest(1.0)]], 'WC und Diele an der Wohnungstür, Abstellraum am Flur, Wohnen/Essen bis an den Flur', ['C-H1', 'C-H8']),
    split('WCD', 'across', 'fixed', [['NZW', S.rest(1.625)], ['DB', { min: 1.5, pref: 1.5, max: 2.0 }]], 'WC und Dielenarm zu Wohnen/Essen, Diele an der Wohnungstür', ['C-H1', 'C-H9']),
    split('NZW', 'along', 'fixed', [['WC', { min: 1.625, pref: 1.875, max: 2.0 }], ['DS', S.rest(1.5)]], 'WC am Schacht des Treppenhauses (lichte Breite neben dem Schacht), Dielenarm zu Wohnen/Essen', ['C-H8', 'C-H9', 'C-H1']),
    // the Diele lies at the entry in the flank of the core notch (Riegel end unit: the notch above the WC is a void) or,
    // without a notch, over the whole column (costlier: the notch variant wins wherever the notch is there)
    choice('DB', [['DB2', 0], ['DB1', 2]], 'Diele an der Wohnungstür, in der Kerbenflanke oder über die ganze Spalte'),
    split('DB1', 'along', 'fixed', [['D', S.rest(1.5)]], 'Diele an der Wohnungstür über WC und Dielenarm', ['C-H1']),
    split('DB2', 'along', 'fixed', [['VN', { min: 0.5, pref: 1.375, max: 2.0 }], ['D', S.rest(1.5)]], 'Kerbe des Treppenhauses über dem WC, Diele an der Wohnungstür in der Kerbenflanke', ['C-H1']),
    voidRule('VN'),
    ...flurOver('C2', 'AB', 'FLA', 'Abstellraum innen am Flur'),
    ...flurOver('C3', 'WA', 'FLC', 'Wohnen/Essen reicht bis an den Flur'),
    split('RR', 'along', 'fixed', [['SR', S.rest(1.125)], ['RE', { min: 2.625, pref: 2.75, max: 2.875 }]], 'Arm des Schlafens am Flur, Badspalte am Giebel', ['D-05', 'A-01']),
    ...flurOver('SR', 'SLA', 'FLB', 'Arm des Schlafens neben dem Bad bis an den Flur'),
    split('RE', 'across', 'fixed', [['SLE', S.rest(2.5)], ['BA', { min: 2.0, pref: 2.125, max: 2.25 }]], 'Tageslichtbad am Giebel am Flurende, ragt unter die Flurflucht; Schlafen darunter', ['C-H8', 'A-01']),
    room('D', 'DIELE', 'd', 'Diele an der Wohnungstür', ['C-H1']),
    room('DS', 'DIELE', 'd', 'Dielenarm zwischen WC und Abstellraum zu Wohnen/Essen', ['C-H1']),
    room('FLA', 'FLUR', 'fl', 'Flur am Abstellraum'),
    room('FLB', 'FLUR', 'fl', 'Flur bis zum Tageslichtbad'),
    room('KE', 'KUECHE', 'k+e', 'Küche an der Tagfassade am Schacht des Treppenhauses, offen zu Wohnen/Essen', ['C-H8', 'D-07']),
    room('W', 'WOHNEN', 'w', 'Wohnen/Essen an der Tagfassade', ['C-S9']),
    room('WA', 'WOHNEN', 'w', 'Wohnen/Essen bis an den Flur (tiefer Raum, kleine Diele)', ['C-S9']),
    room('FLC', 'FLUR', 'fl', 'Flur an Wohnen/Essen'),
    room('SLE', 'SCHLAFEN', 's', 'Schlafen an Giebel und Tagfassade unter dem Bad'),
    room('SLA', 'SCHLAFEN', 's', 'Arm des Schlafens neben dem Bad bis an den Flur'),
    room('Z1', 'ZIMMER', 'z1', 'Zimmer'),
    room('Z2', 'ZIMMER', 'z2', 'Zimmer'),
    room('Z3', 'ZIMMER', 'z3', 'Zimmer'),
    room('BA', 'BAD', 'b', 'Tageslichtbad am Flurende an der Giebelfassade, eigener Schacht (C-H8)', ['C-H8']),
    room('WC', 'WC', 'wc', 'WC am Schacht des Treppenhauses (C-H9)', ['C-H9']),
    room('AB', 'ABSTELL', 'a', 'Abstellraum innen am Flur (B-09)', ['B-09']),
  ],
  prior: 0.02,
};

/**
 * Riegel-Endwohnung ohne durchgestecktes Schlafen (Nutzer 02.11.2026: „Schlafzimmer mit 28 qm vermeiden … die Wohnküche
 * wird größer und das Schlafzimmer geht nicht mehr bis zur Südseite durch; die innenliegende Ecke der Wohnküche
 * vermeiden“): Wohnen/Essen und Küche als Rechteck über die ganze Südfront, darüber eine Zeile mit WC am Schacht des
 * Treppenhauses, Dielenarm zu Wohnen/Essen, Bad (innenliegend, in Reichweite des Treppenhausschachts), Abstellraum
 * innen und dem Schlafen am Giebel (Fenster zum Giebel, nicht zur Südseite); der Flur läuft von der Diele zum Giebel und
 * endet am Schlafen. Drei Zimmer im Nachtband, das Zimmer über der Kerbe an der Diele (C5_FLUR_DZ).
 */
export const Z2_5ZI_ENDE_C: UnitPattern = {
  ...Z2_5ZI_ENDE_A,
  id: 'Z2-5Zi-ENDE-c',
  label_de: '5 Zi Endwohnung: Wohnen/Essen über die ganze Südfront, Schlafen am Giebel über der Tagzone, drei Zimmer im Nachtband',
  requires: `${SIDE_ENTRY} && ctx.depth >= 11 && ctx.width >= 11`,
  rules: [
    split('U', 'across', 'fixed', [['R', S.rest(6.5)], ['NIGHT', { min: 3.25, pref: 3.375, max: 3.5 }]], 'Nachtband an der Rückseite, Flur- und Tagzone davor', ['D-05']),
    split('NIGHT', 'along', 'fixed', [['Z3', { min: 2.75, pref: 3.5, max: 4.25 }], ['Z2', { min: 2.75, pref: 3.375, max: 4.0 }], ['Z1', S.rest(2.75)]], 'Nachtband: drei Zimmer, das erste über der Kerbe an der Diele (D-05)', ['D-05']),
    split('R', 'across', 'fixed', [['SB', { min: 3.75, pref: 4.25, max: 5.0 }], ['UP', S.rest(3.0)]], 'Wohnen/Essen und Küche über die ganze Südfront, Nebenräume und Schlafen dahinter', ['C-S9', 'D-05']),
    split('SB', 'along', 'fixed', [['KE', { min: 2.25, pref: 2.5, max: 3.0 }], ['W', S.rest(4.0)]], 'Küche am Schacht des Treppenhauses, offen zu Wohnen/Essen (D-07)', ['C-H8', 'D-07']),
    split('UP', 'along', 'fixed', [['WCD', { min: 3.25, pref: 3.375, max: 3.75 }], ['RS', S.rest(5.0)]], 'WC und Diele an der Wohnungstür, Nebenräume, Flur und Schlafen zum Giebel', ['C-H1', 'C-H8']),
    split('WCD', 'across', 'fixed', [['NZW', S.rest(1.625)], ['DB', { min: 1.5, pref: 1.5, max: 2.0 }]], 'WC und Dielenarm zu Wohnen/Essen, Diele an der Wohnungstür', ['C-H1', 'C-H9']),
    split('NZW', 'along', 'fixed', [['WC', { min: 1.625, pref: 1.875, max: 2.0 }], ['DS', S.rest(1.5)]], 'WC am Schacht des Treppenhauses, Dielenarm zu Wohnen/Essen', ['C-H8', 'C-H9', 'C-H1']),
    choice('DB', [['DB2', 0], ['DB1', 2]], 'Diele an der Wohnungstür, in der Kerbenflanke oder über die ganze Spalte'),
    split('DB1', 'along', 'fixed', [['D', S.rest(1.5)]], 'Diele an der Wohnungstür über WC und Dielenarm', ['C-H1']),
    split('DB2', 'along', 'fixed', [['VN', { min: 0.5, pref: 1.375, max: 2.0 }], ['D', S.rest(1.5)]], 'Kerbe des Treppenhauses über dem WC, Diele an der Wohnungstür in der Kerbenflanke', ['C-H1']),
    voidRule('VN'),
    ...flurOver('RS', 'MID', 'FL', 'Bad, Abstellraum und Schlafen am Flur'),
    split('MID', 'along', 'fixed', [['BA', { min: 1.75, pref: 2.125, max: 2.5 }], ['AB', { min: 1.25, pref: 1.75, max: 2.375 }], ['SL', S.rest(3.75)]], 'Bad in Reichweite des Treppenhausschachts, Abstellraum innen, Schlafen am Giebel', ['C-H8', 'B-09', 'D-05']),
    room('D', 'DIELE', 'd', 'Diele an der Wohnungstür', ['C-H1']),
    room('DS', 'DIELE', 'd', 'Dielenarm zwischen WC und Bad zu Wohnen/Essen', ['C-H1']),
    room('FL', 'FLUR', 'fl', 'Flur zum Giebel, endet am Schlafen'),
    room('KE', 'KUECHE', 'k+e', 'Küche am Schacht des Treppenhauses, offen zu Wohnen/Essen', ['C-H8', 'D-07']),
    room('W', 'WOHNEN', 'w', 'Wohnen/Essen über die Südfront bis zum Giebel', ['C-S9']),
    room('SL', 'SCHLAFEN', 's', 'Schlafen am Giebel über der Tagzone'),
    room('Z1', 'ZIMMER', 'z1', 'Zimmer am Giebel'),
    room('Z2', 'ZIMMER', 'z2', 'Zimmer'),
    room('Z3', 'ZIMMER', 'z3', 'Zimmer über der Kerbe an der Diele'),
    room('BA', 'BAD', 'b', 'Bad am Flur (C-H8)', ['C-H8']),
    room('WC', 'WC', 'wc', 'WC am Schacht des Treppenhauses (C-H9)', ['C-H9']),
    room('AB', 'ABSTELL', 'a', 'Abstellraum innen am Flur (B-09)', ['B-09']),
  ],
  contract: C5_FLUR_DZ,
  prior: 0.02,
};

/**
 * Dreispänner-Endwohnung nach Büroskizze 1 (02.11.2026, RFC 017 E1): 5 Zi im L-Feld neben der Dreispänner-Mitte.
 * Nachtband mit drei Zimmern, das Zimmer über der Kerbe am Eingang öffnet zur Diele (Diele und Flur ein offener Gang,
 * C5_FLUR_DZ). Die Diele liegt an der Wohnungstür über der Kerbe und reicht über WC und Wohnen; der Flur läuft zum Giebel,
 * an seinem Kopf ein schmaler Abstellraum. Nebenraumzeile in der Tiefe der Nebenräume der Mitte: WC an der Trennwand,
 * Arm der Wohnküche bis an die Diele, innenliegendes Bad am Flur. Schlafen am Giebel über die ganze Tiefe der Tagzone
 * (der unbelichtete Teil ist die Ankleide), Küche am Schacht der Trennwand, offen zu Wohnen/Essen. Die Südfront braucht
 * ≈ 7,9 m (Schlafen 3,0 + Wohnen 3,0 + Küche 1,875); die 5-Zi-Vorlage kennt keine Wohnküche.
 */
export const Z3_5ZI_ENDE_A: UnitPattern = {
  ...Z2_5ZI_ENDE_A,
  id: 'Z3-5Zi-ENDE-a',
  label_de: '5 Zi Dreispänner-Endwohnung: drei Zimmer im Nachtband, Diele über der Kerbe, Abstellraum am Flurkopf, Schlafen mit Ankleide am Giebel',
  typologies: ['Dreispaenner', 'Vierspaenner'],
  slotKinds: ['dual', 'head', 'corner', 'L'],
  requires: `${SIDE_ENTRY} && ctx.depth >= 11 && ctx.width >= 9.5`,
  rules: [
    split('U', 'across', 'fixed', [['R', S.rest(5.5)], ['NIGHT', { min: 3.25, pref: 3.5, max: 3.5 }]], 'Nachtband an der Rückseite, Flur- und Tagzone davor', ['D-05']),
    split('NIGHT', 'along', 'fixed', [['Z3', { min: 2.75, pref: 3.5, max: 4.25 }], ['Z2', { min: 2.75, pref: 3.375, max: 4.0 }], ['Z1', S.rest(2.75)]], 'Nachtband: drei Zimmer, das erste über der Kerbe an der Diele (D-05)', ['D-05']),
    split('R', 'along', 'fixed', [['FC', { min: 1.5, pref: 3.625, max: 4.0 }], ['RS', S.rest(6.0)]], 'Diele über der Kerbe an der Wohnungstür, Tagzone und Flur daneben', ['C-H1']),
    split('FC', 'across', 'fixed', [['VN', S.rest(0.5)], ['D', { min: 1.5, pref: 1.5, max: 1.75 }]], 'Kerbe (Dreispänner-Mitte), Diele an der Wohnungstür darüber', ['C-H1']),
    voidRule('VN'),
    ...flurOver('RS', 'LOWS', 'FBR', 'Tagzone und Nebenraumzeile, Flurband bis zum Giebel'),
    split('FBR', 'along', 'fixed', [['DF', { min: 1.5, pref: 2.25, max: 3.0 }], ['FL', S.rest(1.0)], ['AH', { min: 1.0, pref: 1.25, max: 1.75 }]], 'Diele über WC und Wohnen, Flur, schmaler Abstellraum am Flurkopf', ['C-H1', 'C-H3', 'B-09']),
    split('LOWS', 'along', 'fixed', [['LK', S.rest(4.875)], ['SC', { min: 3.0, pref: 3.25, max: 4.25 }]], 'Küche, Wohnen/Essen und Nebenräume, Schlafen mit Ankleide am Giebel', ['C-S9', 'D-05']),
    split('LK', 'across', 'fixed', [['KW', S.rest(3.6)], ['ROW', { min: 2.0, pref: 2.25, max: 2.5 }]], 'Küche und Wohnen/Essen an der Tagfassade, Nebenraumzeile dahinter', ['C-S9', 'C-H8']),
    split('KW', 'along', 'fixed', [['KE', { min: 2.25, pref: 2.375, max: 2.75 }], ['W', S.rest(3.0)]], 'Küche am Schacht der Trennwand, offen zu Wohnen/Essen (D-07)', ['C-H8', 'D-07']),
    split('ROW', 'along', 'fixed', [['WC', { min: 1.25, pref: 1.375, max: 1.625 }], ['WA', { min: 1.0, pref: 1.25, max: 2.0 }], ['BA', S.rest(1.75)]], 'WC an der Trennwand, Arm von Wohnen/Essen bis zur Diele, Bad am Flur', ['C-H8', 'C-H9', 'C-H1']),
    room('D', 'DIELE', 'd', 'Diele an der Wohnungstür über der Kerbe', ['C-H1']),
    room('DF', 'DIELE', 'd', 'Diele über WC und Wohnen (offener Gang zum Flur)', ['C-H1']),
    room('FL', 'FLUR', 'fl', 'Flur zum Giebel'),
    room('AH', 'ABSTELL', 'a', 'schmaler Abstellraum am Flurkopf (B-09)', ['B-09']),
    room('KE', 'KUECHE', 'k+e', 'Küche am Schacht der Trennwand, offen zu Wohnen/Essen', ['C-H8', 'D-07']),
    room('W', 'WOHNEN', 'w', 'Wohnen/Essen an der Tagfassade', ['C-S9']),
    room('WA', 'WOHNEN', 'w', 'Wohnen/Essen bis an die Diele', ['C-S9']),
    room('SC', 'SCHLAFEN', 's', 'Schlafen am Giebel, unbelichteter Teil als Ankleide'),
    room('Z1', 'ZIMMER', 'z1', 'Zimmer am Giebel'),
    room('Z2', 'ZIMMER', 'z2', 'Zimmer'),
    room('Z3', 'ZIMMER', 'z3', 'Zimmer über der Kerbe an der Diele'),
    room('BA', 'BAD', 'b', 'Bad am Flur (C-H8)', ['C-H8']),
    room('WC', 'WC', 'wc', 'WC an der Trennwand (C-H9)', ['C-H9']),
  ],
  contract: C5_FLUR_DZ,
  prior: 0.02,
};

/**
 * Dreispänner-Endwohnung als 4 Zi (Nutzer 02.11.2026: „Enden als 4 Zi“; L-Feld neben der Dreispänner-Mitte): im
 * Nachtband das Zimmer über der Kerbe (Tür zur Diele, C4_WK_DZ), ein Zimmer und das Schlafen am Giebel (Proportion
 * ≈ 1,3, das Flurende geht an das Schlafen: Tür in der Stirnseite). Wohnküche als Rechteck über die ganze Südfront
 * (keine Innenecke), dazwischen die Nebenraumzeile: WC an der Trennwand am Schacht, Dielenarm zur Wohnküche, Bad und
 * Abstellraum innen am Flur.
 */
/** Badbreite am Giebel (Z3-4Zi-ENDE-a): fest, damit Badstück im Flurband und Bad darunter fluchten. */
const BATH_END = { min: 1.875, pref: 1.875, max: 1.875 };

export const Z3_4ZI_ENDE_A: UnitPattern = {
  ...Z2_4ZI_ENDE_A,
  id: 'Z3-4Zi-ENDE-a',
  label_de: '4 Zi Dreispänner-Endwohnung: Schlafen und zwei Zimmer im Nachtband, Wohnküche über die Südfront, Nebenraumzeile mit WC, Bad und Abstellraum',
  typologies: ['Dreispaenner', 'Vierspaenner'],
  slotKinds: ['dual', 'head', 'corner', 'L'],
  requires: `${SIDE_ENTRY} && ctx.depth >= 11 && ctx.width >= 9.5`,
  rules: [
    // Linien des Nachbarn aufnehmen (Nutzer 03.11.2026: „Innenliegender Teil auf Unterkante Treppenhaus … Wohnküche 4 R
    // auf selbe Tiefe wie 2 R“): die Teilung zwischen Tagzone und Flurband rastet an der Kerbenkante (Podestunterkante)
    // ein, Flurband und Nachtband liegen darüber; die Nebenraumzeile reicht von der Wohnküche bis an diese Kante
    // two narrow depth bands (Kern 4,625 m: Podest über dem Flurband; tiefere Kerne) – the void snap puts the cut on the notch edge
    ...[4.625, 5.0].map((d, i) => split('U', 'across', 'fixed', [['LOW', S.rest(5.0)], ['UPPER', { min: d - 0.125, pref: d, max: d + 0.125 }]], 'Tagzone mit Nebenraumzeile bis zur Podestunterkante, Flurband und Nachtband darüber', ['D-05', 'C-H1'], { id: `U:split${i}` })),
    split('UPPER', 'across', 'fixed', [['BAND', FLUR_A], ['NIGHT', S.rest(3.125)]], 'Flurband in der Podestflucht, Nachtband an der Rückseite', ['C-H3', 'D-05'], { guard: NOT_BF, id: 'UPPER:split' }),
    split('UPPER', 'across', 'fixed', [['BAND', FLUR_A_BF], ['NIGHT', S.rest(3.125)]], 'Flurband in der Podestflucht, Nachtband an der Rückseite (barrierefrei)', ['C-H3', 'D-05', 'DIN 18040-2'], { guard: BF, id: 'UPPER:bf' }),
    split('NIGHT', 'along', 'fixed', [['Z2', { min: 2.75, pref: 3.25, max: 3.5 }], ['Z1', { min: 2.75, pref: 3.25, max: 4.0 }], ['SL', S.rest(4.0)]], 'Nachtband: Zimmer über der Kerbe an der Diele, Zimmer, Schlafen am Giebel (D-05)', ['D-05']),
    // Flurband: Diele über Kerbe und Nebenräumen, Flur bis zum Bad, Badstück am Giebel (fluchtgleich mit dem Bad darunter:
    // beide mit fester Breite am Giebel, zusammen ein Rechteck mit Tür in der Stirnwand)
    split('BAND', 'along', 'fixed', [['D', { min: 2.25, pref: 3.0, max: 3.5 }], ['DF', { min: 1.5, pref: 2.5, max: 3.5 }], ['FL', S.rest(1.0)], ['BAB', BATH_END]], 'Diele über Kerbe, WC und Dielenarm, Flur bis zum Bad, Bad am Giebel', ['C-H1', 'C-H3']),
    // the notch column snaps to the void edge: three preferred widths cover the notch widths of the Dreispänner partitions
    ...[2.375, 3.0, 3.625].map((w, i) => split('LOW', 'along', 'fixed', [['VN', { min: 1.5, pref: w, max: 4.0 }], ['LOWS', S.rest(6.0)]], 'Kerbe (Dreispänner-Mitte) neben Wohnküche und Nebenraumzeile', ['C-H1'], { id: `LOW:split${i}` })),
    voidRule('VN'),
    split('LOWS', 'across', 'fixed', [['WK', S.rest(3.6)], ['ROW', { min: 1.75, pref: 2.5, max: 2.75 }]], 'Wohnküche über die ganze Südfront, Nebenraumzeile dahinter bis zur Podestunterkante', ['C-S9', 'C-H8']),
    // Bad und Abstellraum getauscht (Nutzer 03.11.2026): Abstellraum innen als Rechteck, Tageslichtbad am Giebel; der
    // Dielenarm ist das größte Dielenstück (freie Fläche 1,40 × 1,70 m)
    split('ROW', 'along', 'fixed', [['WC', { min: 1.25, pref: 1.375, max: 1.625 }], ['DSA', { min: 1.75, pref: 1.875, max: 2.0 }], ['AB', S.rest(1.75)], ['BAR', BATH_END]], 'WC am Schacht, Dielenarm zur Wohnküche, Abstellraum innen, Tageslichtbad am Giebel (eigener Schacht)', ['C-H8', 'C-H9', 'C-H1', 'B-09']),
    room('D', 'DIELE', 'd', 'Diele an der Wohnungstür über der Kerbe', ['C-H1']),
    room('DF', 'DIELE', 'd', 'Diele über WC und Dielenarm (offener Gang zum Flur)', ['C-H1']),
    room('DSA', 'DIELE', 'd', 'Dielenarm zwischen WC und Abstellraum zur Wohnküche', ['C-H1']),
    room('FL', 'FLUR', 'fl', 'Flur bis zum Bad am Giebel'),
    room('WK', 'WOHNKUECHE', 'k+e+w', 'Wohnküche über die ganze Südfront, Küche am Schacht der Trennwand', ['C-S9', 'C-H8']),
    room('SL', 'SCHLAFEN', 's', 'Schlafen am Giebel im Nachtband'),
    room('Z1', 'ZIMMER', 'z1', 'Zimmer'),
    room('Z2', 'ZIMMER', 'z2', 'Zimmer über der Kerbe an der Diele'),
    room('BAR', 'BAD', 'b', 'Tageslichtbad am Giebel (eigener Schacht)', ['C-H8']),
    room('BAB', 'BAD', 'b', 'Tageslichtbad am Giebel, Stück im Flurband (Tür in der Stirnwand am Flurende)', ['C-H8', 'C-H3']),
    room('WC', 'WC', 'wc', 'WC an der Trennwand am Schacht (C-H9)', ['C-H9']),
    room('AB', 'ABSTELL', 'a', 'Abstellraum innen am Flur (B-09)', ['B-09']),
  ],
  contract: C4_WK_DZ,
  prior: 0.02,
};

/**
 * 3 Zi Dreispänner-/Vierspänner-Endwohnung (Nutzer 07.11.2026: „Der Dreispänner hat Abstellräume an der Fassade …
 * behebe alle Fehler“): bisher kamen die 2-/3-Zi-Enden aus der Zonen-Suche, deren Band aus Diele und HWR bis an den
 * Giebel lief (Abstellraum an der Fassade). Gliederung wie Z3-4Zi-ENDE-a: Nachtband und Flurband über der
 * Podestunterkante, das Schlafen am Giebel nimmt beide Bänder ein und wird zum Rechteck (Bürovorgabe: der Raum am
 * Flurende übernimmt das Flurstück, Tür in der Stirnseite). Im Nachtband das Tageslichtbad über der Kerbe am Kern und
 * ein Zimmer; darunter eine flache Nebenraumzeile mit dem Dielenarm an der Kerbe und einem kompakten Abstellraum bis zum
 * Giebel (Nutzer 07.11.2026: Abstellraum vorzugsweise innen, aber nicht auf Krampf – kein unbrauchbarer Reststreifen).
 */
export const Z3_3ZI_ENDE_A: UnitPattern = {
  id: 'Z3-3Zi-ENDE-a',
  label_de: '3 Zi Dreispänner-/Vierspänner-Endwohnung: Schlafen am Giebel über Nacht- und Flurband, Tageslichtbad und Zimmer im Nachtband, flache Nebenraumzeile mit Dielenarm und Abstellraum',
  family: 'KOPF',
  unitTypes: ['3Zi'],
  typologies: ['Dreispaenner', 'Vierspaenner'],
  slotKinds: ['dual', 'head', 'corner', 'L'],
  modes: MODES,
  requires: `${SIDE_ENTRY} && ctx.depth >= 11 && ctx.width >= 7.5`,
  axiom: 'U',
  rules: [
    ...[4.625, 5.0].map((d, i) => split('U', 'across', 'fixed', [['LOW', S.rest(5.0)], ['UPPER', { min: d - 0.125, pref: d, max: d + 0.125 }]], 'Tagzone mit Nebenraumzeile bis zur Podestunterkante, Flurband und Nachtband darüber', ['D-05', 'C-H1'], { id: `U:split${i}` })),
    split('UPPER', 'along', 'fixed', [['UIN', S.rest(4.5)], ['SL', { min: 3.125, pref: 3.5, max: 4.0 }]], 'Schlafen am Giebel über Nacht- und Flurband (Rechteck, Tür in der Stirnseite des Flurs)', ['D-05', 'C-H3']),
    split('UIN', 'across', 'fixed', [['BAND', FLUR_A], ['NIGHT', S.rest(3.0)]], 'Flurband in der Podestflucht, Nachtband an der Rückseite', ['C-H3', 'D-05'], { guard: NOT_BF, id: 'UIN:split' }),
    split('UIN', 'across', 'fixed', [['BAND', FLUR_A_BF], ['NIGHT', S.rest(3.0)]], 'Flurband in der Podestflucht, Nachtband an der Rückseite (barrierefrei)', ['C-H3', 'D-05', 'DIN 18040-2'], { guard: BF, id: 'UIN:bf' }),
    split('NIGHT', 'along', 'fixed', [['BA', { min: 1.875, pref: 2.25, max: 2.75 }], ['Z1', S.rest(2.75)]], 'Nachtband: Tageslichtbad über der Kerbe am Kern, Zimmer daneben (D-05, C-H8)', ['D-05', 'C-H8']),
    split('BAND', 'along', 'fixed', [['D', { min: 2.25, pref: 3.0, max: 3.5 }], ['DF', S.rest(1.0)]], 'Diele über der Kerbe, offener Gang bis zum Schlafen am Giebel', ['C-H1', 'C-H3']),
    ...[2.375, 3.0, 3.625].map((w, i) => split('LOW', 'along', 'fixed', [['VN', { min: 1.5, pref: w, max: 4.0 }], ['LOWS', S.rest(5.0)]], 'Kerbe (Mittelwohnung) neben Wohnküche und Nebenraumzeile', ['C-H1'], { id: `LOW:split${i}` })),
    voidRule('VN'),
    split('LOWS', 'across', 'fixed', [['WK', S.rest(3.6)], ['ROW', { min: 1.75, pref: 1.75, max: 2.0 }]], 'Wohnküche über die ganze Südfront, flache Nebenraumzeile dahinter', ['C-S9', 'C-H8']),
    split('ROW', 'along', 'fixed', [['DSA', { min: 1.75, pref: 1.875, max: 2.0 }], ['AB', S.rest(1.25)]], 'Dielenarm an der Kerbe zur Wohnküche, Abstellraum daneben bis zum Giebel (Nutzer 07.11.2026: lieber ein kompakter Abstellraum an der Fassade als ein unbrauchbarer Wohnküchenstreifen dahinter)', ['B-09', 'C-H1']),
    room('D', 'DIELE', 'd', 'Diele an der Wohnungstür über der Kerbe', ['C-H1']),
    room('DF', 'DIELE', 'd', 'Diele als offener Gang bis zum Schlafen am Giebel', ['C-H1']),
    room('DSA', 'DIELE', 'd', 'Dielenarm zur Wohnküche', ['C-H1']),
    room('WK', 'WOHNKUECHE', 'k+e+w', 'Wohnküche über die ganze Südfront', ['C-S9', 'C-H8']),
    room('SL', 'SCHLAFEN', 's', 'Schlafen am Giebel über Nacht- und Flurband'),
    room('Z1', 'ZIMMER', 'z1', 'Zimmer im Nachtband'),
    room('BA', 'BAD', 'b', 'Tageslichtbad über der Kerbe am Kern (C-H8)', ['C-H8']),
    room('AB', 'ABSTELL', 'a', 'Abstellraum innen an der Kerbe (B-09)', ['B-09']),
  ],
  contract: C3_WK,
  prior: 0.02,
  refs: ['C-H1', 'C-H3', 'C-H8', 'D-05', 'B-09'],
  source_de: 'BKG-H Entwurfsmuster (eigene Ableitung aus dem Regelwerk)',
};

/** Phase-D hand patterns (base patterns; index.ts adds their kitchen variants). */
/** Loggia column at the gable end of the day band (RFC 017): ≈ 2,5 axes wide (a narrow band, so that repair and the
 *  alignment snaps keep room to move; the B-10 oversize cost keeps polish from widening the loggia with the surplus of
 *  the day room), the loggia in front, the rest of the column joins the day room. */
const LOGGIA_COL = { min: 3.0, pref: 3.125, max: 3.375 };
/** depth of the corner loggia from the south facade: the common fixed depth (dsl.ts LOGGIA_DEPTH_FIXED) */
const LOGGIA_DEPTH = LOGGIA_DEPTH_FIXED;

/**
 * RFC 017: Eckloggia am Giebel-Süd-Eck der Dreispänner-Endwohnung. Wie Z3-4Zi-ENDE-a, aber die Wohnküche umschließt
 * eine Loggia-Spalte am Giebel (Loggia vorn mit zwei offenen Seiten, der Rest der Spalte gehört zur Wohnküche – ein
 * L-Raum, dessen Hauptrechteck die Südfront ist; die Innenecke liegt an der Loggia, nicht an der Diele). Die Loggia
 * ist ein Blatt der Grammatik (Tag 'f', Vertragskante door('k+e+w','f') wird zur Fenstertür in der Loggia-Wand).
 */
export const Z3_4ZI_ENDE_A_LO: UnitPattern = {
  ...Z3_4ZI_ENDE_A,
  id: 'Z3-4Zi-ENDE-a-LO',
  label_de: '4 Zi Dreispänner-Endwohnung mit Eckloggia am Giebel: Wohnküche um die Loggia, Nebenraumzeile mit WC, Bad und Abstellraum',
  rules: [
    ...Z3_4ZI_ENDE_A.rules.filter((r) => r.lhs !== 'WK'),
    // the south front beside the notch of the Dreispänner middle is 8,7–9,9 m: the main part keeps ≥ 4,0 m (B2 minima are checked on the union)
    split('WK', 'along', 'fixed', [['WKA', S.rest(4.0)], ['GCOL', LOGGIA_COL]], 'Wohnküche über die Südfront, Loggia-Spalte am Giebel', ['C-S9', 'B-10']),
    split('GCOL', 'across', 'fixed', [['LO', LOGGIA_DEPTH], ['WKB', S.rest(1.0)]], 'Eckloggia am Giebel-Süd-Eck, Wohnküche dahinter (L um die Loggia)', ['B-10']),
    room('WKA', 'WOHNKUECHE', 'k+e+w', 'Wohnküche über die Südfront, Küche am Schacht der Trennwand', ['C-S9', 'C-H8']),
    room('WKB', 'WOHNKUECHE', 'k+e+w', 'Wohnküche hinter der Loggia am Giebel (Teil des L)', ['C-S9']),
    room('LO', 'FREISITZ', 'f', 'Eckloggia am Giebel-Süd-Eck (zwei offene Seiten, B-10)', ['B-10']),
  ],
  freisitz: 'loggia',
  prior: 0.02,
};

/**
 * RFC 017: Eckloggia am Giebel-Süd-Eck der Riegel-Endwohnung Z2-5Zi-ENDE-c: Wohnen/Essen umschließt die Loggia-Spalte
 * am Giebel (L-Raum, Hauptrechteck an der Südfront); Küche, Nebenraumzeile, Flur und Schlafen wie im Stammmuster.
 */
export const Z2_5ZI_ENDE_C_LO: UnitPattern = {
  ...Z2_5ZI_ENDE_C,
  id: 'Z2-5Zi-ENDE-c-LO',
  label_de: '5 Zi Endwohnung mit Eckloggia am Giebel: Loggia-Streifen über die ganze Tiefe des Wohnens, Schlafen am Giebel über der Tagzone, drei Zimmer im Nachtband',
  rules: [
    ...Z2_5ZI_ENDE_C.rules.filter((r) => r.lhs !== 'W'),
    // NUTZER 04.11.2026: the loggia lies turned by 90° along the gable over the whole depth of the living room (fixed
    // depth from the gable, LOGGIA_DEPTH_FIXED) – the corner block left odd remainders of the living room beside it
    split('W', 'along', 'fixed', [['WA', S.rest(4.0)], ['LO', LOGGIA_DEPTH]], 'Wohnen/Essen über die Südfront, Loggia-Streifen am Giebel über die ganze Wohnraumtiefe', ['C-S9', 'B-10']),
    room('WA', 'WOHNEN', 'w', 'Wohnen/Essen über die Südfront', ['C-S9']),
    room('LO', 'FREISITZ', 'f', 'Eckloggia am Giebel über die ganze Tiefe des Wohnens (zwei offene Seiten, B-10)', ['B-10']),
  ],
  freisitz: 'loggia',
  prior: 0.02,
};

export const PHASE_D_PATTERNS: readonly UnitPattern[] = [Z2_4ZI_ENDE_A, Z2_4ZI_ENDE_B, Z3_4ZI_GELENK_A, PH_4ZI_ECK_B, Z2_5ZI_ENDE_A, Z2_5ZI_ENDE_C, Z3_4ZI_ENDE_A, Z3_4ZI_ENDE_A_LO, Z2_5ZI_ENDE_C_LO, Z3_3ZI_ENDE_A];
// Z3_5ZI_ENDE_A (Dreispänner-Ende 5 Zi) ist seit 02.11.2026 nicht in der Standardbibliothek: Nutzerentscheidung „Enden als
// 4 Zi“ – bei 7,2–8,4 m Südfront passen fünf Räume nicht mit guten Proportionen (Schlafen ≈ 3,3 × 7,1 m, Wohnarm)
// Z2_5ZI_ENDE_B (Tageslichtbad, Schlafen ≈ 28 m² bis zur Südseite, Wohnen mit Innenecke) ist seit 02.11.2026 nicht mehr
// in der Standardbibliothek (Nutzer: „Schlafzimmer mit 28 qm vermeiden … innenliegende Ecke der Wohnküche vermeiden“)
