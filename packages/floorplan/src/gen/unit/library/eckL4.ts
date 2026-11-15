import type { SizeSpec, UnitPattern } from '@/model';
import { C4_WK_DZA } from './contracts';
import { S, choice, room, split, voidRule } from './dsl';

/**
 * 4 Zi im großen Eck-L-Feld (Nutzer 14.11.2026: „4-Zi-Eckmuster“; Fall „Leipziger 1“ B2, L-Feld 12,15 × 8,15 m mit
 * Podestkerbe 5,6 × 2,25 m, bisher als 3 Zi mit 18–21-m²-Diele geplant). Flaches Band: die Fassade läuft über die ganze
 * Breite, die Stirnfassade über die ganze Tiefe, die Kerbe liegt hinten am anderen Ende.
 *
 * Musterrahmen: S = Fassade des Bands, E bzw. W = Stirnfassade (mirrorable), hinten die Trennwand mit der Kerbe. Zonen:
 *  - vorn an der Fassade: Zimmer | Zimmer | Wohnküche (zur Stirn hin, Ecke mit zwei Fassaden);
 *  - hinten der Gang: WC am Ende | Diele (Eingang an der Kerbe, bis an die Wohnküche) | Flur zu Bad und Schlafen;
 *  - dahinter an der Trennwand: Kerbe | Abstellraum | Bad (am Schacht der Trennwand), je ein Rechteck;
 *  - hinten an der Stirnfassade: Schlafen.
 * Türen nach C4_WK_DZA: Diele zu beiden Zimmern, Wohnküche, WC und Abstellraum, offen zum Flur; Flur zu Schlafen und Bad.
 *
 * Gang (Nutzer 14.11.2026, Leipziger 1 B0/B1: bei tiefer Kerbe 3,25 m wurde der Gang hinter der Kerbe 2,25–2,5 m breit, bei
 * flacher Kerbe 2,25 m die Diele über der Kerbe – ein Vorraum statt eines Flurs, Diele + Flur 15–17 %), zwei Fassungen:
 *  (a) bündig (bevorzugt): ein Gang von 1,2–1,8 m über die ganze Länge in einer Flucht; Abstellraum und Bad schließen bündig
 *      an die Kernwand an und sind so tief wie die Kerbe (höchstens 3,4 m). Die übrige Tiefe geht an die Aufenthaltsräume an
 *      der Fassade. Bei flacher Kerbe wird das Bad länger (Kern- und Gangwand kosten Tiefe).
 * Bad bei tiefer Kerbe (ab 2,7 m, Prüfung 15.11.2026: in Leipziger 1 B0/B1 und allen Eck-Matrix-Fällen ein Schlauchbad
 * 1,625 × 3,25 m, genau 1 : 2, weil der Feinschliff das Bad auf die Zielfläche verkleinerte): Achsmaß fest 1,875 m (netto
 * ≈ 1,78 m ≥ Qualitätsziel 1,70 m, D3 – Wanne quer, WC und Waschtisch längs), Abstellraum 1,25–1,375 m (begehbar, ≤ 1 : 3).
 * Zweite Prüfung 15.11.2026 (Eck-Matrix, Kerbe 5,375 m statt 5,625 m wie in Leipziger 1): die Kerbkante liegt abseits des
 * Rasters, Schlafen und Nebenräume teilen die Restlänge nur in Rasterschritten – mit Bad fest 1,875 m und Abstellraum
 * ≤ 1,375 m ging die Länge nicht auf, und das schmale Rückfallbad (1,625 × 3,25 m) gewann in 20 von 24 Matrix-Abschnitten.
 * Deshalb gibt es das breite Bad in drei festen Breiten (1,875 / 2,0 / 2,125 m, die breiteren mit kleinem Aufschlag): die
 * Mehrlänge geht ins Bad statt in einen langen Abstellraum oder ein Schlauchbad. Nur wo keine davon aufgeht (Schlafen
 * sonst unter der Mindestbreite), bleibt das schmale Bad als Rückfall mit Aufschlag.
 *  (b) Nassspalte vor der Kernwand, wenn (a) Bad oder Schlafen zu klein macht (flache Kerbe um 2,25 m): Diele über der Kerbe
 *      1,4–2,0 m, Gang hinter der Kerbe höchstens 1,65 m, Bad und Abstellraum höchstens 3,3 m tief. Die Wand des Gangs zu den
 *      Aufenthaltsräumen läuft durch; an der Kernseite springt die Nassspalte um ihre Mehrtiefe vor die Kernwand.
 * Diele + Flur ≈ 12–15 % der Wohnfläche.
 */

const FRONT: SizeSpec = { min: 3.9, pref: 4.2, max: 5.2 };
const ZI: SizeSpec = { min: 2.45, pref: 2.8, max: 3.3 };
const NOTCH: SizeSpec = { min: 3.0, pref: 5.6, max: 7.2 };
const GANG: SizeSpec = { min: 1.2, pref: 1.5, max: 1.8 };
const WC: SizeSpec = { min: 1.3, pref: 1.4, max: 1.7 };
const AB: SizeSpec = { min: 0.8, pref: 1.0, max: 1.3 };
/** Bad bei tiefer Kerbe: Achsmaß 1,875 m (netto ≈ 1,78 m ≥ Qualitätsziel 1,70 m, D3: Wanne quer), bei einer Kerbkante
 *  abseits des Rasters auch 2,0 oder 2,125 m – je fest (min = max sperrt die Breite gegen den Feinschliff), die breiteren mit
 *  Aufschlag, damit 1,875 m zuerst probiert wird */
const BAD_TIEF: readonly (readonly [number, number])[] = [[1.875, 0], [2.0, 0.05], [2.125, 0.1]];
const fixedM = (m: number): SizeSpec => ({ min: m, pref: m, max: m });
/** Abstellraum daneben: begehbar 1,25 m (netto ≈ 3,6 m² bei 3,25 m Tiefe); bis 1,375 m, damit eine Kerbkante abseits des
 *  125-mm-Rasters aufgeht – ohne diese Grenze schob die Ableitung die Mehrbreite in den Abstellraum statt ins Schlafen */
const AB_TIEF: SizeSpec = { min: 1.25, pref: 1.25, max: 1.375 };
/** Aufschlag des schmalen Bads (Rückfall), damit die Suche das breite Bad zuerst probiert */
const BAD_SCHMAL_COST = 0.5;

export const EK_4ZI_L_A: UnitPattern = {
  id: 'EK-4Zi-L-a',
  label_de: '4 Zi im großen Eck-L-Feld: Zimmer | Zimmer | Wohnküche an der Fassade, Diele mit WC über der Kerbe, Flur zu Bad und Schlafen an der Stirnfassade',
  family: 'DIELE_MITTELZONE',
  unitTypes: ['4Zi'],
  typologies: [],
  slotKinds: ['L'],
  modes: ['standard'],
  requires: "ctx.kind == 'L' && ctx.voids == 1 && ctx.width >= 10.8 && ctx.width <= 14.0 && ctx.depth >= 7.4 && ctx.depth <= 9.4",
  axiom: 'U',
  rules: [
    split('U', 'across', 'fixed', [['FR', FRONT], ['BK', S.rest(3.2)]], 'Aufenthaltsräume an der Fassade, dahinter Erschließung, Nebenräume und Schlafen', ['C-H1', 'C-S9']),
    split('FR', 'along', 'mirrorable', [['Z1', ZI], ['Z2', ZI], ['WK', S.rest(5.2)]], 'Zimmer | Zimmer | Wohnküche an der Ecke (C-S9)', ['C-S9']),
    choice('BK', [['BKF', 0], ['BKS', 0]], 'Gang in einer Flucht, Nebenräume bündig an der Kernwand – oder Nassspalte vor der Kernwand (flache Kerbe)'),
    // (a) bündig: ein Gang über die ganze Länge, dahinter Kerbe | Abstellraum | Bad so tief wie die Kerbe
    split('BKF', 'along', 'mirrorable', [['VM', { min: 5.8, pref: 9.0, max: 10.8 }], ['SL', S.rest(3.1)]], 'Gang mit Kerbe und Nebenräumen | Schlafen an der Stirnfassade', ['C-H1', 'D-05']),
    split('VM', 'across', 'fixed', [['SP', GANG], ['LO', S.rest(0.9)]], 'Gang (höchstens 1,8 m) in einer Flucht über die ganze Länge | Kerbe und Nebenräume bündig an der Kernwand', ['C-H1', 'C-H8']),
    split('SP', 'along', 'fixed', [['WC', WC], ['D', S.rest(2.6)], ['FL', { min: 1.2, pref: 1.8, max: 2.4 }]], 'WC am Gangende | Diele am Eingang bis an die Wohnküche | Flur zu Bad und Schlafen', ['C-H1', 'C-H9']),
    split('LO', 'along', 'fixed', [['VN', NOTCH], ['WET', S.rest(2.45)]], 'Kerbe | Nebenräume so tief wie die Kerbe', ['C-H8']),
    ...BAD_TIEF.map(([w, cost], i) => split('WET', 'along', 'fixed', [['AB', AB_TIEF], ['BA', fixedM(w)]], `Abstellraum an der Diele | Bad am Flur, ${String(w).replace('.', ',')} m breit (Qualitätsziel D3, fest)`, ['C-H8', 'B-09'], { guard: 'box.h >= 2.7', id: i ? `WET:tief-${i}` : 'WET:tief', ...(cost ? { cost } : {}) })),
    // Rückfall, wenn keine Breite des breiten Bads aufgeht: schmales Bad (Achsmaß ≥ 1,65 m) mit Aufschlag
    split('WET', 'along', 'fixed', [['AB', AB], ['BA', S.rest(1.65)]], 'Abstellraum an der Diele | schmales Bad am Flur (Rückfall)', ['C-H8', 'B-09'], { guard: 'box.h >= 2.7', id: 'WET:tief-schmal', cost: BAD_SCHMAL_COST }),
    // flache Kerbe: Kernwand und Gangwand kosten Tiefe – das Bad wird länger, damit es netto die Mindestfläche hält
    split('WET', 'along', 'fixed', [['AB', AB], ['BA', S.rest(2.125)]], 'Abstellraum an der Diele | Bad am Flur (flache Kerbe)', ['C-H8', 'B-09'], { guard: 'box.h < 2.7', id: 'WET:flach' }),
    // (b) flache Kerbe, sonst zu kleines Bad oder Schlafen: Nassspalte bis 3,3 m tief vor der Kernwand, Diele über der Kerbe
    // höchstens 2,0 m; die Wand des Gangs zu den Aufenthaltsräumen läuft durch
    split('BKS', 'along', 'mirrorable', [['VC', NOTCH], ['MID', { min: 2.5, pref: 3.0, max: 3.6 }], ['SL', S.rest(3.1)]], 'Kerbe mit Diele darüber | Nebenräume | Schlafen an der Stirnfassade', ['C-H1', 'D-05']),
    split('VC', 'across', 'fixed', [['SPV', { min: 1.4, pref: 1.8, max: 2.0 }], ['VN', S.rest(0.9)]], 'Diele über der Kerbe höchstens 2,0 m breit', ['C-H1']),
    split('SPV', 'along', 'mirrorable', [['WC', WC], ['D', S.rest(2.6)]], 'WC am Gangende | Diele am Eingang', ['C-H1', 'C-H9']),
    split('MID', 'across', 'fixed', [['SPM', { min: 1.2, pref: 1.5, max: 1.65 }], ['WES', { min: 1.8, pref: 2.6, max: 3.3 }]], 'Gang höchstens 1,65 m (neben der breiteren Diele über der Kerbe) | Nassspalte höchstens 3,3 m tief', ['C-H8']),
    split('SPM', 'along', 'fixed', [['D2', { min: 0.9, pref: 1.0, max: 1.4 }], ['FL', S.rest(1.2)]], 'Dielenstück zur Wohnküche | Flur', ['C-H1']),
    ...BAD_TIEF.map(([w, cost], i) => split('WES', 'along', 'fixed', [['AB', AB_TIEF], ['BA', fixedM(w)]], `Abstellraum an der Diele | Bad am Flur, ${String(w).replace('.', ',')} m breit (Qualitätsziel D3, fest)`, ['C-H8', 'B-09'], { guard: 'box.h >= 2.7', id: i ? `WES:tief-${i}` : 'WES:tief', ...(cost ? { cost } : {}) })),
    split('WES', 'along', 'fixed', [['AB', AB], ['BA', S.rest(1.65)]], 'Abstellraum an der Diele | schmales Bad am Flur (Rückfall)', ['C-H8', 'B-09'], { guard: 'box.h >= 2.7', id: 'WES:tief-schmal', cost: BAD_SCHMAL_COST }),
    split('WES', 'along', 'fixed', [['AB', AB], ['BA', S.rest(1.65)]], 'Abstellraum an der Diele | Bad am Flur (flache Nassspalte, das Bad liegt quer)', ['C-H8', 'B-09'], { guard: 'box.h < 2.7', id: 'WES:flach' }),
    voidRule('VN'),
    room('D', 'DIELE', 'd', 'Diele am Eingang über der Kerbe', ['C-H1']),
    room('D2', 'DIELE', 'd', 'Dielenstück bis an die Wohnküche', ['C-H1']),
    room('FL', 'FLUR', 'fl', 'Flur zu Bad und Schlafen'),
    room('WK', 'WOHNKUECHE', 'k+e+w', 'Wohnküche an der Fassade', ['C-S9']),
    room('Z1', 'ZIMMER', 'z1', 'Zimmer an der Fassade'),
    room('Z2', 'ZIMMER', 'z2', 'Zimmer an der Fassade'),
    room('SL', 'SCHLAFEN', 's', 'Schlafen an der Stirnfassade', ['D-05']),
    room('BA', 'BAD', 'b', 'Bad am Schacht (C-H8)', ['C-H8']),
    room('WC', 'WC', 'wc', 'WC am Ende des Gangs (C-H9)', ['C-H9']),
    room('AB', 'ABSTELL', 'a', 'Abstellraum an der Diele (B-09)', ['B-09']),
  ],
  contract: C4_WK_DZA,
  prior: 0.02,
  refs: ['C-H1', 'C-H8', 'C-H9', 'C-S9', 'D-05', 'B-09'],
  source_de: 'Nutzer 14.11.2026 (4-Zi-Eckmuster; Fall Leipziger 1 B2, L-Feld 12,15 × 8,15 m, Kerbe 5,6 × 2,25 m)',
};
