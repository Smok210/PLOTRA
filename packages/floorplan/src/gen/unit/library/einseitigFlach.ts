import type { GRule, SizeSpec, SymbolId, UnitPattern } from '@/model';
import { C3_WK_FL, C3_WK_FL_AFL, C3_WK_FL_DB } from './contracts';
import { S, room, split } from './dsl';

/**
 * Einseitige 3-Zi-Wohnung im FLACHEN Feld vor dem Treppenkern (Büroskizze 12.11.2026, Vierspänner Ost-West, Abschnitt
 * zwischen zwei Brandwänden; Dreispänner/Vierspänner mit Mittelwand, Feldtiefe 5,6–6,75 m, Feldbreite ≈ 10,5–13 m).
 * Musterrahmen: S = Tagfassade (y = 0), Eingang vom Podest an der Rückseite (N).
 *
 * Zonen (across von der Fassade): Raumzeile an der Fassade (Tiefe ≈ 4,5–4,9 m) und ein schmaler Streifen an der Rückwand
 * (1,75 m Achsmaß: Bad lichte Breite 1,5 m). Alle Aufenthaltsräume haben Fassade; die Wohnküche liegt am Eingang, das Schlafen am
 * weitesten davon. Der Streifen trägt Diele (am Eingang), Flur (offen zur Diele, Türen zu Schlafen, Zimmer, Bad) und das Bad.
 *
 *  - A (Vertrag C3_WK_FL, wörtlich die Skizze): Streifen Abstellraum | Diele | Flur | Bad – das Bad am Wohnungsende in Flurbreite.
 *  - B (Vertrag C3_WK_FL_DB): Streifen Bad | Diele | Flur, das Bad sitzt am Eingangsende am Schacht des Treppenkerns (der
 *    Schacht der Mittelzone liegt bei flachen Feldern an der Brandwand in halber Tiefe, ein Bad in Flurbreite am Ende des
 *    Streifens erreicht ihn nicht); der Abstellraum liegt als Nische über der Diele (Kontakt ≥ 1,0 m) in der L-förmigen
 *    Wohnküche. Mindestflächen (Schlafen 14, Zimmer 10, Wohnküche 20,86 m² netto) bestimmen die Mindestbreite (≈ 11 m).
 */

const MODES: UnitPattern['modes'] = ['standard', 'BF', 'R'];
/**
 * Eingang an der Rückseite UND flaches Feld (Achstiefe ≤ 7,75 m, im Musterrahmen gemessen). Bis 13.11.2026 ≤ 6,75 m; mit dem
 * flacheren Kern (Geschoss 3,0 m, Podest 1,50 m) ist das Band vor dem Kern 6,8–7,8 m tief – die Spange an der Rückwand
 * wächst dann mit (BACK_D), statt dass Zimmer bis an den Kern laufen (Nutzer 13.11.2026).
 */
const FLACH_REQ = "ctx.entrySide == 'N' && ctx.depth <= 7.75";

/** Raumzeile an der Fassade und Streifen an der Rückwand (Bad lichte Breite ≥ 1,5 m ⇒ Achsmaß 1,75 m: der Prüfer verlangt 1,68 m). */
const FRONT_D: SizeSpec = S.rest(4.0);
const BACK_D: SizeSpec = { min: 1.75, pref: 1.75, max: 2.5 };

const LEAVES: GRule[] = [
  room('D', 'DIELE', 'd', 'Diele am Eingang (C-H1)', ['C-H1']),
  room('FL', 'FLUR', 'fl', 'Flur entlang der Rückwand zu Schlafen, Zimmer und Bad (C-H1)', ['C-H1']),
  room('WK', 'WOHNKUECHE', 'k+e+w', 'Wohnküche an der Fassade nahe am Eingang (C-S9)', ['C-S9']),
  room('WKC', 'WOHNKUECHE', 'k+e+w', 'Wohnküche über der Abstellnische (Teil des L)', ['C-S9']),
  room('SL', 'SCHLAFEN', 's', 'Schlafen an der Fassade, am weitesten vom Eingang (C-H6)', ['C-H6']),
  room('Z1', 'ZIMMER', 'z1', 'Zimmer an der Fassade (C-H6)', ['C-H6']),
  room('BA', 'BAD', 'b', 'Bad (C-H8)', ['C-H8']),
  room('AB', 'ABSTELL', 'a', 'Abstellraum (B-09)', ['B-09']),
];

/** Abstellnische 1,125 × 1,125 m Achsmaß (fest, die Politur lässt sie stehen; netto ≈ 1,05 m²): der Rest gehört der Wohnküche. */
const AB_NISCHE: SizeSpec = { min: 1.125, pref: 1.125, max: 1.125 };
const SL_W: SizeSpec = { min: 3.125, pref: 3.125, max: 3.75 };
const Z1_W: SizeSpec = { min: 2.625, pref: 2.625, max: 3.0 };

export const Z3_3ZI_FLACH_A: UnitPattern = {
  id: 'Z3-3Zi-FLACH-a',
  label_de: '3 Zi einseitig flach: Schlafen | Zimmer | Wohnküche an der Fassade, Streifen Abstellraum | Diele | Flur | Bad an der Rückwand',
  family: 'EINSEITIG',
  unitTypes: ['3Zi'],
  typologies: ['Dreispaenner', 'Vierspaenner', 'Mittelgang'],
  // nur einseitige Felder vor dem Kern: ein schmales durchgestecktes Feld (6,3 × 12,3 m) erfüllt im gedrehten
  // Musterrahmen dieselbe Tiefenbedingung, hätte die Raumzeile aber an der Trennwand (Messung 12.11.2026: LBO-FENSTER)
  slotKinds: ['single', 'corner'],
  modes: MODES,
  requires: FLACH_REQ,
  axiom: 'U',
  rules: [
    split('U', 'across', 'fixed', [['FRONT', FRONT_D], ['BACK', BACK_D]], 'Raumzeile an der Fassade, Streifen an der Rückwand (C-H6, C-H1)', ['C-H6', 'C-H1']),
    split('FRONT', 'along', 'mirrorable', [['SL', SL_W], ['Z1', Z1_W], ['WK', S.rest(4.5)]], 'Schlafen, Zimmer, Wohnküche in einer Reihe an der Fassade (C-H6)', ['C-H6']),
    split('BACK', 'along', 'mirrorable', [['AB', { min: 1.0, pref: 1.25, max: 1.75 }], ['D', { min: 2.25, pref: 2.5, max: 3.0 }], ['FL', S.rest(1.5)], ['BA', { min: 2.875, pref: 3.0, max: 3.25 }]], 'Abstellraum, Diele am Eingang, Flur bis zum Wohnungsende, Bad am Ende (C-H1, C-H8)', ['C-H1', 'C-H8']),
    ...LEAVES,
  ],
  contract: C3_WK_FL,
  prior: 0,
  refs: ['C-H1', 'C-H6', 'C-H8'],
  source_de: 'Büroskizze 12.11.2026 (Vierspänner Ost-West, Abschnitt zwischen Brandwänden)',
};

/** Variante B in einer Spiegelung (`x`: Wohnküche am Ostende); Symbole mit Suffix, Blätter gemeinsam. */
function flachB(x: boolean): GRule[] {
  const f = x ? 'FRONTX' : 'FRONT';
  const k = x ? 'WKBX' : 'WKB';
  const n = x ? 'WKNX' : 'WKN';
  const b = x ? 'BACKX' : 'BACK';
  const ord = <T,>(l: T[]): T[] => (x ? [...l].reverse() : l);
  return [
    split('U', 'across', 'fixed', [[f, FRONT_D], [b, BACK_D]], 'Raumzeile an der Fassade, Streifen an der Rückwand (C-H6, C-H1)', ['C-H6', 'C-H1'], { id: `U:${x ? 'r' : 'l'}` }),
    split(f, 'along', 'fixed', ord<[SymbolId, SizeSpec]>([[k, S.rest(4.75)], ['Z1', Z1_W], ['SL', SL_W]]), 'Wohnküche am Eingang, Zimmer, Schlafen am weitesten entfernt (C-H6)', ['C-H6']),
    split(k, 'along', 'fixed', ord<[SymbolId, SizeSpec]>([['WK', S.rest(3.1)], [n, { min: 1.125, pref: 1.125, max: 1.75 }]]), 'Wohnküche mit Nische für den Abstellraum über der Diele', ['C-S9']),
    split(n, 'across', 'fixed', [['WKC', S.rest(1.0)], ['AB', AB_NISCHE]], 'Wohnküche über Abstellnische (Kontakt Abstellraum–Diele)', ['C-S9', 'B-09']),
    split(b, 'along', 'fixed', ord<[SymbolId, SizeSpec]>([['BA', { min: 2.875, pref: 3.0, max: 3.25 }], ['D', { min: 2.25, pref: 2.5, max: 3.0 }], ['FL', S.rest(2.0)]]), 'Bad am Schacht des Treppenkerns, Diele am Eingang, Flur bis zum Wohnungsende (C-H1, C-H8)', ['C-H1', 'C-H8']),
  ];
}

export const Z3_3ZI_FLACH_B: UnitPattern = {
  ...Z3_3ZI_FLACH_A,
  id: 'Z3-3Zi-FLACH-b',
  label_de: '3 Zi einseitig flach: Wohnküche (L mit Abstellnische) | Zimmer | Schlafen an der Fassade, Streifen Bad | Diele | Flur an der Rückwand',
  rules: [...flachB(false), ...flachB(true), ...LEAVES],
  contract: C3_WK_FL_DB,
};

/** Variante C in einer Spiegelung: Abstellraum am Flurende unter dem Schlafen statt Nische an der Wohnküche */
function flachC(x: boolean): GRule[] {
  const f = x ? 'FRONTX' : 'FRONT';
  const b = x ? 'BACKX' : 'BACK';
  const ord = <T,>(l: T[]): T[] => (x ? [...l].reverse() : l);
  return [
    split('U', 'across', 'fixed', [[f, FRONT_D], [b, BACK_D]], 'Raumzeile an der Fassade, Streifen an der Rückwand (C-H6, C-H1)', ['C-H6', 'C-H1'], { id: `U:${x ? 'r' : 'l'}` }),
    split(f, 'along', 'fixed', ord<[SymbolId, SizeSpec]>([['WK', S.rest(4.75)], ['Z1', Z1_W], ['SL', SL_W]]), 'Wohnküche am Eingang, Zimmer, Schlafen am weitesten entfernt (C-H6)', ['C-H6']),
    split(b, 'along', 'fixed', ord<[SymbolId, SizeSpec]>([['BA', { min: 2.875, pref: 3.0, max: 3.25 }], ['D', { min: 2.25, pref: 2.5, max: 3.0 }], ['FL', S.rest(2.0)], ['AB', { min: 1.0, pref: 1.5, max: 2.75 }]]), 'Bad am Schacht des Treppenkerns, Diele am Eingang, Flur zu Zimmer und Schlafen, Abstellraum am Flurende (C-H1, C-H8, B-09, EV-FLUR-STICH)', ['C-H1', 'C-H8', 'B-09']),
  ];
}

/**
 * Nutzer 14.11.2026 (Staging-U, Band vor dem Eckkern 13,2 × 6,1 m): bei FLACH-b lief der Flur 2,25 m über die letzte Tür hinaus,
 * die Kürzung durfte das Schlafen nicht über die harte Höchstfläche wachsen lassen – hier schließt der Abstellraum den Flur ab.
 */
export const Z3_3ZI_FLACH_C: UnitPattern = {
  ...Z3_3ZI_FLACH_A,
  id: 'Z3-3Zi-FLACH-c',
  label_de: '3 Zi einseitig flach: Wohnküche | Zimmer | Schlafen an der Fassade, Streifen Bad | Diele | Flur | Abstellraum an der Rückwand',
  rules: [...flachC(false), ...flachC(true), ...LEAVES],
  contract: C3_WK_FL_AFL,
};
