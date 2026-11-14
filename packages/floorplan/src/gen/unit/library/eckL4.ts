import type { SizeSpec, UnitPattern } from '@/model';
import { C4_WK_DZA } from './contracts';
import { S, room, split, voidRule } from './dsl';

/**
 * 4 Zi im großen Eck-L-Feld (Nutzer 14.11.2026: „4-Zi-Eckmuster“; Fall „Leipziger 1“ B2, L-Feld 12,15 × 8,15 m mit
 * Podestkerbe 5,6 × 2,25 m, bisher als 3 Zi mit 18–21-m²-Diele geplant). Flaches Band: die Fassade läuft über die ganze
 * Breite, die Stirnfassade über die ganze Tiefe, die Kerbe liegt hinten am anderen Ende.
 *
 * Musterrahmen: S = Fassade des Bands, E bzw. W = Stirnfassade (mirrorable), hinten die Trennwand mit der Kerbe. Zonen:
 *  - vorn an der Fassade: Zimmer | Zimmer | Wohnküche (zur Stirn hin, Ecke mit zwei Fassaden);
 *  - hinten über der Kerbe ein Gang: WC am Ende | Diele am Eingang (Eingang an der Kerbe);
 *  - hinten in der Mitte: Dielenstück zur Wohnküche | Flur, darunter Abstellraum | Bad (am Schacht der Trennwand);
 *  - hinten an der Stirnfassade: Schlafen.
 * Türen nach C4_WK_DZA: Diele zu beiden Zimmern, Wohnküche, WC und Abstellraum, offen zum Flur; Flur zu Schlafen und Bad.
 * Diele + Flur ≈ 13–14 % der Wohnfläche. Der Gang zu Bad und Schlafen ist höchstens 1,8 m breit und läuft in der Flucht der Diele
 * weiter (Nutzer 14.11.2026, Leipziger 1 B0/B1: bei tiefer Kerbe 3,25 m wurde er 2,25–2,5 m breit, Diele + Flur 15–17 m²); die
 * übrige Tiefe hinter der Kerbe geht an Bad und Abstellraum (bis 3,3 m tief, je ein Rechteck).
 */

const FRONT: SizeSpec = { min: 3.9, pref: 4.2, max: 5.2 };
const ZI: SizeSpec = { min: 2.45, pref: 2.8, max: 3.3 };
const NOTCH: SizeSpec = { min: 3.0, pref: 5.6, max: 7.2 };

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
    split('BK', 'along', 'mirrorable', [['VC', NOTCH], ['MID', { min: 2.5, pref: 3.0, max: 3.6 }], ['SL', S.rest(3.1)]], 'Kerbe mit Gang darüber | Nebenräume | Schlafen an der Stirnfassade', ['C-H1', 'D-05']),
    split('VC', 'across', 'fixed', [['SPV', S.rest(1.6)], ['VN', { min: 0.9, pref: 2.25, max: 3.4 }]], 'Gang über der Kerbe', ['C-H1']),
    split('SPV', 'along', 'mirrorable', [['WC', { min: 1.3, pref: 1.4, max: 1.7 }], ['D', S.rest(2.6)]], 'WC am Gangende | Diele am Eingang', ['C-H1', 'C-H9']),
    split('MID', 'across', 'fixed', [['SPM', { min: 1.2, pref: 1.4, max: 1.8 }], ['WET', S.rest(1.8)]], 'Gang in der Flucht der Diele (höchstens 1,8 m) | Nassspalte an der Trennwand nimmt die übrige Tiefe', ['C-H8']),
    split('SPM', 'along', 'fixed', [['D2', { min: 0.9, pref: 1.0, max: 1.4 }], ['FL', S.rest(1.2)]], 'Dielenstück zur Wohnküche | Flur', ['C-H1']),
    split('WET', 'along', 'fixed', [['AB', { min: 0.8, pref: 1.0, max: 1.3 }], ['BA', S.rest(1.65)]], 'Abstellraum an der Diele | Bad am Flur', ['C-H8', 'B-09']),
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
