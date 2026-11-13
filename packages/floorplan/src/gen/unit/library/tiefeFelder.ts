import type { GRule, SizeSpec, UnitPattern } from '@/model';
import { C2_WK } from './contracts';
import { S, anchor, choice, room, split } from './dsl';
import { sided } from './zweispaenner';

/**
 * Muster für die schmalen, tiefen Felder der Eckteilung bei 13,5–14 m Gebäudetiefe (Prüfstand Ecksituationen
 * 12.11.2026, Gruppe d): Streifen von 4,2–5,6 m Breite und 12–14 m Tiefe zwischen Brandwand und Kernseite, Fassade an
 * beiden Schmalseiten (vorn S, hinten N), Seiteneingang vom Treppenpodest. Rahmen des Musters: S = Tagseite, der
 * Eingang an der Wand W/E, `along` = parallel zur Fassade. Bei 11,5–12,5 m Tiefe entsteht dort eine 3-Zi-Wohnung
 * (EK-3Zi-STREIFEN-a); bei 13,5–14 m weist die Teilung dem Streifen nach Fläche (50–60 m²) eine 2-Zi-Wohnung zu, die in
 * keinem Muster eine Entsprechung hatte (Z2-2Zi-DIELE-a braucht ≥ 5,75 m für Wohnen | Kochen/Essen nebeneinander).
 */

const TYPO: UnitPattern['typologies'] = ['Zweispaenner', 'Einspaenner', 'Dreispaenner', 'Vierspaenner', 'Mittelgang', 'Punkthaus'];
const KINDS: UnitPattern['slotKinds'] = ['dual', 'corner', 'head', 'L'];
const MODES: UnitPattern['modes'] = ['standard', 'BF', 'R'];
const SIDE_ENTRY = "ctx.dual && (ctx.entrySide == 'W' || ctx.entrySide == 'E')";

/**
 * Eine Spiegelvariante: Diele am Eingang links (`dLeft`) mit dem Abstellraum über der Diele (Nachtband), Bad am anderen
 * Ende der Mittelzone. Beide Spiegelbilder als feste Alternativen (ein `mirrorable`-Strahl behielt nur die Reihenfolgen
 * der ersten Wahl, Diele und Abstellraum lagen dann an den gegenüberliegenden Enden).
 */
/**
 * Teil des Nachtbands an der Diele mit dem Abstellraum: klein vorgegeben (die Kontaktreparatur sucht nur ±0,5 m um die
 * Vorzugsmaße; ein großer Vorzugswert ließ die Wohnküche unter ihre Mindestfläche fallen), höchstens 3,4 m (≈ 1 : 3)
 */
const AB_PART: SizeSpec = { min: 1.0, pref: 1.25, max: 3.4 };

function variant(x: 'A' | 'B' | 'C' | 'D', dLeft: boolean, swapped: boolean): GRule[] {
  const U = `U${x}`;
  const mid = `MID${x}`;
  const day = `DAY${x}`;
  const night = `NIGHT${x}`;
  const ra = `RA${x}`;
  const rb = `RB${x}`;
  return [
    anchor(U, 'entry', mid, S.rest(0), { min: 2.4, pref: 2.75, max: 3.5 }, [ra, rb], 'Mittelzone am Eingang: Diele als Verteiler (C-H1, D-01)', ['C-H1', 'D-01', 'A-12']),
    // swapped: the night band at the front (S side of the pattern frame), the Wohnküche at the back – for an entry in the
    // front half of the strip, where the mid band lies close to the front facade
    ...(swapped ? [...sided(ra, night, day), ...sided(rb, night, day)] : [...sided(ra, day, night), ...sided(rb, day, night)]),
    room(day, 'WOHNKUECHE', 'k+e+w', 'Wohnküche über die Streifenbreite an der Fassade (C-S9)', ['C-S9']),
    // Abstellraum höchstens 3,4 m tief an der Diele (≈ 1 : 3 bei 1,13 m Breite); der Rest seiner Spalte gehört dem Schlafen
    // (L an der Fassade). 13.11.2026: mit flacherem Kern ist das Nachtband bis 4,3 m tief, der Abstellraum wurde 1,03 × 4,20 m
    // (B2-ASPECT); breiter geht nicht, das Schlafen braucht für 14 m² die volle Restbreite
    split(night, 'across', 'fixed', swapped ? [[`${night}F`, S.rest(0.6)], [`${night}N`, AB_PART]] : [[`${night}N`, AB_PART], [`${night}F`, S.rest(0.6)]], 'Nachtband: Teil an der Diele mit Abstellraum, Fassadenteil nur Schlafen (D-05, B-09)', ['D-05', 'B-09']),
    split(`${night}N`, 'along', 'fixed', dLeft ? [['AB', S.abstell()], ['SL', S.rest(2.875)]] : [['SL', S.rest(2.875)], ['AB', S.abstell()]], 'Schlafen, Abstellraum über der Diele (D-05, B-09)', ['D-05', 'B-09']),
    room(`${night}F`, 'SCHLAFEN', 's', 'Schlafen, Fassadenteil über die Streifenbreite (L)', ['D-05']),
    split(mid, 'along', 'fixed', dLeft ? [['D', S.rest(1.4)], ['BA', S.bad()]] : [['BA', S.bad()], ['D', S.rest(1.4)]], 'Mittelzone: Diele am Eingang, Bad am Schacht (C-H1, C-H8)', ['C-H1', 'C-H8']),
  ];
}

const leaves = {
  d: room('D', 'DIELE', 'd', 'Diele'),
  s: room('SL', 'SCHLAFEN', 's', 'Schlafen an der Rückfassade (D-05)', ['D-05']),
  b: room('BA', 'BAD', 'b', 'Bad am Schacht (C-H8)', ['C-H8']),
  a: room('AB', 'ABSTELL', 'a', 'Abstellraum (B-09)', ['B-09']),
};

export const Z2_2ZI_STREIFEN_TIEF_A: UnitPattern = {
  id: 'Z2-2Zi-STREIFEN_TIEF-a',
  label_de: '2 Zi im tiefen Streifen: Wohnküche vorn, Diele und Bad in der Mittelzone, Schlafen und Abstellraum hinten',
  family: 'DIELE_MITTELZONE',
  unitTypes: ['2Zi'],
  typologies: TYPO,
  slotKinds: KINDS,
  modes: MODES,
  requires: `${SIDE_ENTRY} && ctx.width >= 3.9 && ctx.width <= 5.6 && ctx.depth >= 12`,
  axiom: 'U',
  rules: [
    choice('U', [['UA', 0], ['UB', 0], ['UC', 0.02], ['UD', 0.02]], 'Diele am Eingang links oder rechts (Spiegelbild), Wohnküche vorn oder hinten'),
    ...variant('A', true, false),
    ...variant('B', false, false),
    ...variant('C', true, true),
    ...variant('D', false, true),
    leaves.d, leaves.s, leaves.b, leaves.a,
  ],
  contract: C2_WK,
  prior: 0.02,
  refs: ['C-H1', 'D-01', 'A-12', 'C-S9'],
  source_de: 'Prüfstand Ecksituationen 12.11.2026 (tiefe Eckfelder 13,5–14 m: 2 Zi im 4–5,6 m breiten Streifen)',
};

export const TIEFE_FELDER_PATTERNS: readonly UnitPattern[] = [Z2_2ZI_STREIFEN_TIEF_A];
