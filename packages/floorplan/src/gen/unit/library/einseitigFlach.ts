import type { GRule, SizeSpec, SymbolId, UnitPattern } from '@/model';
import { C3_WK_FL, C3_WK_FL_DB } from './contracts';
import { S, room, split } from './dsl';
import { kitchenVariant } from './kitchenVariants';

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
  // Nutzer 14.11.2026 („zu lange Flure statt Zimmer am Ende des Flurs“): bis 7,0 m Feldtiefe plant FLACH-d kompakter (Schlafen über
  // die ganze Tiefe, Flur endet an seiner Tür); FLACH-b nur in tieferen Bändern, wo das Schlafen über die ganze Tiefe zu groß würde
  requires: "ctx.entrySide == 'N' && ctx.depth > 7.0 && ctx.depth <= 7.75",
  label_de: '3 Zi einseitig flach: Wohnküche (L mit Abstellnische) | Zimmer | Schlafen an der Fassade, Streifen Bad | Diele | Flur an der Rückwand',
  rules: [...flachB(false), ...flachB(true), ...LEAVES],
  contract: C3_WK_FL_DB,
};


/** Variante D in einer Spiegelung: Schlafen am Wohnungsende über die ganze Tiefe, der Flur endet an seiner Tür */
function flachD(x: boolean): GRule[] {
  const m = x ? 'MAINX' : 'MAIN';
  const f = x ? 'FRONTX' : 'FRONT';
  const k = x ? 'WKBX' : 'WKB';
  const n = x ? 'WKNX' : 'WKN';
  const b = x ? 'BACKX' : 'BACK';
  const ord = <T,>(l: T[]): T[] => (x ? [...l].reverse() : l);
  return [
    split('U', 'along', 'fixed', ord<[SymbolId, SizeSpec]>([[m, S.rest(8.0)], ['SL', { min: 3.0, pref: 3.125, max: 3.5 }]]), 'Wohnteil mit Rückstreifen, Schlafen am Wohnungsende über die ganze Tiefe (C-H6)', ['C-H6'], { id: `U:${x ? 'r' : 'l'}` }),
    split(m, 'across', 'fixed', [[f, FRONT_D], [b, BACK_D]], 'Raumzeile an der Fassade, Streifen an der Rückwand (C-H6, C-H1)', ['C-H6', 'C-H1']),
    split(f, 'along', 'fixed', ord<[SymbolId, SizeSpec]>([[k, S.rest(4.75)], ['Z1', Z1_W]]), 'Wohnküche am Eingang, Zimmer daneben (C-H6)', ['C-H6']),
    split(k, 'along', 'fixed', ord<[SymbolId, SizeSpec]>([['WK', S.rest(3.1)], [n, { min: 1.125, pref: 1.125, max: 1.75 }]]), 'Wohnküche mit Nische für den Abstellraum über der Diele', ['C-S9']),
    split(n, 'across', 'fixed', [['WKC', S.rest(1.0)], ['AB', AB_NISCHE]], 'Wohnküche über Abstellnische (Kontakt Abstellraum–Diele)', ['C-S9', 'B-09']),
    split(b, 'along', 'fixed', ord<[SymbolId, SizeSpec]>([['BA', { min: 2.875, pref: 3.0, max: 3.25 }], ['D', { min: 2.25, pref: 2.5, max: 3.0 }], ['FL', S.rest(2.0)]]), 'Bad am Schacht, Diele am Eingang, Flur bis zur Tür des Schlafens (C-H1, C-H8, EV-FLUR-STICH)', ['C-H1', 'C-H8']),
  ];
}

/**
 * Nutzer 14.11.2026 (Staging-U, Band vor dem Eckkern 13,2 × 6,1 m): bei FLACH-b lief der Flur unter dem Schlafen 2,3–2,6 m über
 * die letzte Tür hinaus (EV-FLUR-STICH), und die Kürzung darf das Schlafen nicht über die harte Höchstfläche wachsen lassen. Hier
 * reicht das Schlafen über die ganze Tiefe (3,1 × 6,1 m ≈ 19 m² < 21 m²) und der Flur endet an seiner Tür.
 */
export const Z3_3ZI_FLACH_D: UnitPattern = {
  ...Z3_3ZI_FLACH_A,
  id: 'Z3-3Zi-FLACH-d',
  label_de: '3 Zi einseitig flach: Wohnküche (L mit Abstellnische) | Zimmer an der Fassade, Bad | Diele | Flur dahinter, Schlafen am Ende über die ganze Tiefe',
  requires: "ctx.entrySide == 'N' && ctx.depth <= 7.0",
  rules: [...flachD(false), ...flachD(true), ...LEAVES],
  contract: C3_WK_FL_DB,
  // vor FLACH-b: dessen Flur läuft unter dem Schlafen über die letzte Tür hinaus
  prior: 0.05,
};

/**
 * Gang der Variante E (Diele und Flur an der Rückwand) fest 1,625 m Achsmaß: netto ≈ 1,45 m ≥ Dielen-Mindestbreite 1,40 m
 * (Freifläche 1,40 × 1,70 m an der Wohnungstür). Fest, damit die Politur die Mehrfläche nicht wieder in den Gang schiebt.
 */
const GANG_E: SizeSpec = { min: 1.625, pref: 1.625, max: 1.625 };

type KitchenKind = 'bay' | 'closed';
/** Zimmer der Variante E: mit dem schmalen Gang ist die Raumzeile ≈ 4,9 m tief – unter 2,75 m Breite würde das Zimmer zu schlank (B2-ASPECT). */
const Z1_E: SizeSpec = { min: 2.75, pref: 3.0, max: 3.5 };

/**
 * Variante E in einer Spiegelung: wie D (Schlafen am Ende über die ganze Tiefe, Abstellnische an der Diele), das Bad steht
 * aber in einer eigenen Spalte am Eingangsende und ist tiefer als der Gang (bis zur Flucht der Abstellnische). Vor dem Bad
 * liegt an der Fassade ein Teil der Wohnküche bzw. in den Küchenvarianten die Küche über die Bandtiefe.
 */
function flachE(x: boolean): GRule[] {
  const m = x ? 'MAINX' : 'MAIN';
  const c = x ? 'KCOLX' : 'KCOL';
  const r = x ? 'RESTX' : 'REST';
  const f = x ? 'FRONTX' : 'FRONT';
  const k = x ? 'WKBX' : 'WKB';
  const n = x ? 'WKNX' : 'WKN';
  const b = x ? 'BACKX' : 'BACK';
  const ord = <T,>(l: T[]): T[] => (x ? [...l].reverse() : l);
  return [
    split('U', 'along', 'fixed', ord<[SymbolId, SizeSpec]>([[m, S.rest(8.0)], ['SL', { min: 3.0, pref: 3.125, max: 3.5 }]]), 'Wohnteil, Schlafen am Wohnungsende über die ganze Tiefe (C-H6)', ['C-H6'], { id: `U:${x ? 'r' : 'l'}` }),
    split(m, 'along', 'fixed', ord<[SymbolId, SizeSpec]>([[c, { min: 2.0, pref: 2.0, max: 2.5 }], [r, S.rest(5.5)]]), 'Badspalte am Eingangsende, daneben Raumzeile und Gang (C-H8)', ['C-H8']),
    split(c, 'across', 'fixed', [['WKV', S.rest(3.25)], ['BA', { min: 2.25, pref: 2.75, max: 3.0 }]], 'Wohnküche bzw. Küche an der Fassade, Bad an der Rückwand, tiefer als der Gang', ['C-S9', 'C-H8']),
    split(r, 'across', 'fixed', [[f, FRONT_D], [b, GANG_E]], 'Raumzeile an der Fassade, schmaler Gang an der Rückwand (C-H6, C-H1)', ['C-H6', 'C-H1']),
    split(f, 'along', 'fixed', ord<[SymbolId, SizeSpec]>([[k, S.rest(3.0)], ['Z1', Z1_E]]), 'Wohnküche am Eingang, Zimmer daneben (C-H6)', ['C-H6']),
    split(k, 'along', 'fixed', ord<[SymbolId, SizeSpec]>([['WK', S.rest(3.25)], [n, { min: 1.125, pref: 1.125, max: 1.75 }]]), 'Wohnküche mit Nische für den Abstellraum an der Diele', ['C-S9']),
    split(n, 'across', 'fixed', [['WKC', S.rest(1.0)], ['AB', AB_NISCHE]], 'Wohnküche über Abstellnische (Kontakt Abstellraum–Diele)', ['C-S9', 'B-09']),
    // Diele und Flur sind ein offener Gang (der Plan führt sie als eine Diele): die Grenze folgt der Abstellnische
    split(b, 'along', 'fixed', ord<[SymbolId, SizeSpec]>([['D', { min: 2.0, pref: 4.5, max: 6.0 }], ['FL', S.rest(1.0)]]), 'Diele am Eingang, Flur bis zur Tür des Schlafens (C-H1, EV-FLUR-STICH)', ['C-H1']),
  ];
}

/**
 * Einsatzbereich von E, ausdrücklich statt nur über die Mindestmaße (Prüfstand patternLabEinseitig, 16.11.2026):
 *  - Breite ≥ 12,25 m: die Grammatik braucht mindestens Schlafen 3,0 + Badspalte 2,0 + Wohnküche 3,25 + Nische 1,125 +
 *    Zimmer 2,75 = 12,125 m; mit den Mindestflächen leitet E erst ab 12,375 m ab (bei 12,0–12,25 m keine Ableitung).
 *    Darunter bleibt D: bei Tiefe 6,55 m und Breite 11,875/12,0/12,125/12,25 m Diele + Flur 11,5/11,7/12,0/12,2 m² Achsmaß,
 *    netto 10,1/10,3/10,5/10,7 m² (Richtwert ≤ 12 m² netto eingehalten).
 *  - Tiefe ≤ 6,6 m: die Raumzeile an der Fassade wird höchstens 4,925 m tief; in tieferen Feldern (6,8 m gemessen) wuchs
 *    der Gang auf 1,875 m und Diele + Flur auf 13,8–14,5 m² Achsmaß – mehr als bei A (12,3–12,9 m²). Dort gelten A/B/D wie
 *    vor dem Muster.
 */
const FLACH_E_REQ = "ctx.entrySide == 'N' && ctx.depth <= 6.6 && ctx.width >= 12.25";

/**
 * Nutzer 15.11.2026 („keine 20-m²-Dielen“, Leipziger 1: Z3-3Zi-FLACH-d mit Diele + Flur 14,1/15,2 m² in Feldern 12,5/13,3 ×
 * 6,5 m): bei D bestimmt das Bad die Tiefe des ganzen Rückstreifens – am Eingang bleiben neben der Wohnungstür nur
 * ≈ 2,4 m Badlänge, das Bad braucht deshalb ≈ 2,1 m Tiefe, und Diele + Flur werden über 6–7 m Länge ebenso tief. Hier steht
 * das Bad in einer eigenen Spalte (2,0 × 2,75 m), der Gang bleibt 1,625 m und die Fläche geht in Wohnküche und Zimmer.
 */
export const Z3_3ZI_FLACH_E: UnitPattern = {
  ...Z3_3ZI_FLACH_A,
  id: 'Z3-3Zi-FLACH-e',
  label_de: '3 Zi einseitig flach: Bad in eigener Spalte am Eingang, schmaler Gang Diele | Flur an der Rückwand, Wohnküche | Zimmer an der Fassade, Schlafen am Ende über die ganze Tiefe',
  requires: FLACH_E_REQ,
  rules: [...flachE(false), ...flachE(true), ...LEAVES, room('WKV', 'WOHNKUECHE', 'k+e+w', 'Wohnküche vor dem Bad (Teil des Wohnraums)', ['C-S9'])],
  contract: C3_WK_FL_DB,
  // vor D: gleiche Raumfolge, kompakter Gang
  prior: 0,
};

/**
 * Küchenvarianten von E von Hand (kitchenVariants.ts NO_VARIANT): die Küche liegt vor dem Bad über die Bandtiefe (2,0–2,5 m
 * breit, Fenster zur Fassade), Wohnen/Essen ist der Rest der Wohnküche (L um die Abstellnische). Die automatische Variante
 * schnitte die Küche aus der Hauptfläche der Wohnküche und fände neben Nische und Zimmer keinen Platz.
 *
 * Fachlich knapp, Freigabe durch den Architekten offen (Prüfung 16.11.2026, Leipziger 1 B0/B1): die Küche ist 2,0 m
 * Achsmaß breit, netto ≈ 1,85 m – eine einzeilige Küche braucht 0,60 m Stellfläche + 1,20 m Bewegungsfläche = 1,80 m.
 * In -kg ist die Küche nur über Wohnen/Essen erreichbar (geschlossene Küche am Essplatz, keine Tür zur Diele). Das Bad
 * hält mit 3,8–4,0 m² genau die Bürovorgabe (BAD.minArea 3,8 m²), die Abstellnischen haben 1,1–1,7 m². Eine breitere
 * Badspalte (2,25 m) hebt die Mindestbreite von E auf 12,375 m Grammatik und schließt B0 (12,525 m) praktisch aus.
 */
function flachEKitchen(kind: KitchenKind): UnitPattern {
  const v = kitchenVariant(Z3_3ZI_FLACH_E, kind);
  if (!v) throw new Error('Z3-3Zi-FLACH-e: keine Küchenvariante');
  const why = kind === 'bay' ? 'Küchennische an der Fassade vor dem Bad, offen zum Wohnen/Essen (D4)' : 'Küche an der Fassade vor dem Bad, Tür zum Wohnen/Essen (D4)';
  const leaves = LEAVES.map((r) => (r.lhs === 'WK' || r.lhs === 'WKC' ? room(r.lhs, 'WOHNEN', 'e+w', r.lhs === 'WK' ? 'Wohnen/Essen an der Fassade (C-S9)' : 'Wohnen/Essen über der Abstellnische (Teil des L)', ['C-S9']) : r));
  return { ...v, rules: [...flachE(false), ...flachE(true), ...leaves, room('WKV', 'KUECHE', 'k', why, ['D-07'])] };
}

export const Z3_3ZI_FLACH_E_KN: UnitPattern = flachEKitchen('bay');
export const Z3_3ZI_FLACH_E_KG: UnitPattern = flachEKitchen('closed');
