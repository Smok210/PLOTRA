import type { UnitPattern } from '@/model';
import { C2_WK, C3_WK, C3_WK_AZ, C3_WK_WOHNFLUR } from './contracts';
import { S, room, split } from './dsl';

/**
 * RFC 022 Giebelspänner – Nord-Eckwohnung (Zimmerreihe 6 m tief entlang der Nordfassade, Giebel als zweite Fassade,
 * Eingang am kernseitigen Ende des Flurs). Nutzer 04.11.2026: „G9-BY und Dielen“ – die Zonen-Suche legte eine Diele über
 * die ganze Wohnungslänge (≈ 18 m²). Hier: am Kern Diele, Abstellraum und Tageslichtbad; in der Mitte die Wohnküche als
 * Verteiler (Bürovorgabe; Vorlagenvariante 'wohnflur'); ein kurzer Flur innen an der Flurseite zu Schlafen (Nordfassade)
 * und Zimmer am Giebel (über die volle Tiefe, Tür in der Stirnseite).
 *
 * Musterrahmen: along = x (Flurseite 0 → Nordfassade), across = y (Giebel 0 → Kern).
 */
export const MG_3ZI_NORD_A: UnitPattern = {
  id: 'MG-3Zi-NORD-a',
  label_de: '3 Zi Nord-Eckwohnung (Giebelspänner): Diele und Tageslichtbad am Kern, Wohnküche als Verteiler, Zimmer und Schlafen am Giebel',
  family: 'PUNKT_ECK',
  unitTypes: ['3Zi'],
  typologies: ['Mittelgang'],
  slotKinds: ['corner'],
  modes: ['standard', 'BF', 'R'],
  requires: 'ctx.facades >= 2',
  axiom: 'U',
  rules: [
    split('U', 'across', 'fixed', [['Z1', { min: 3.0, pref: 3.25, max: 3.75 }], ['NR', { min: 3.25, pref: 3.75, max: 4.25 }], ['WK', S.rest(4.25)], ['ENT', { min: 2.25, pref: 2.5, max: 2.875 }]], 'Bänder vom Giebel zum Kern: Zimmer am Giebel – Schlafen – Wohnküche – Eingang', ['C-H3']),
    // Nutzer 04.11.2026: „Nacht-Trakt spiegeln, unbelichteten Flur nicht an die Fassade legen, Fassade für Schlafzimmer
    // nutzen“ – Flur innen an der Flurseite, er endet an der Stirnseite des Zimmers am Giebel
    split('NR', 'along', 'fixed', [['FL', { min: 1.125, pref: 1.25, max: 1.375 }], ['SL', S.rest(3.5)]], 'Flur innen, Schlafen an der Nordfassade', ['C-H3', 'C-H6']),
    split('ENT', 'along', 'fixed', [['DE', { min: 2.25, pref: 2.5, max: 2.75 }], ['NB', S.rest(2.5)]], 'Diele am Eingang, Nassraum zur Fassade', ['C-H1', 'C-H8']),
    split('NB', 'across', 'fixed', [['AB', { min: 1.0, pref: 1.25, max: 1.75 }], ['BA', S.rest(1.875)]], 'Abstellraum zur Wohnküche, Tageslichtbad am Kern', ['C-H8', 'B-09']),
    room('DE', 'DIELE', 'd', 'Diele am Eingang (C-H1)', ['C-H1']),
    room('FL', 'FLUR', 'fl', 'Flur vor den Schlafräumen'),
    room('WK', 'WOHNKUECHE', 'k+e+w', 'Wohnküche an der Nordfassade'),
    room('SL', 'SCHLAFEN', 's', 'Schlafen an der Nordfassade'),
    room('Z1', 'ZIMMER', 'z1', 'Zimmer am Giebel über die volle Tiefe (Giebel- und Nordfenster)'),
    room('BA', 'BAD', 'b', 'Tageslichtbad (C-H8)', ['C-H8']),
    room('AB', 'ABSTELL', 'a', 'Abstellraum (B-09)', ['B-09']),
  ],
  contract: C3_WK_WOHNFLUR,
  prior: 0,
  refs: ['C-H1', 'C-H3', 'C-H8', 'RFC-022'],
  source_de: 'BKG-H Entwurfsmuster nach Vorgabe des Nutzers (Giebelspänner, Wohnküche als Verteiler, 04.11.2026)',
};

/**
 * RFC 022 Giebelspänner – Süd-Eckwohnungen nach Nutzerskizze (04.11.2026: „Wohnungen im Süd-Osten und -Westen stark
 * verbastelt mit zu viel VF“). Wohnungstür an der Stirnseite des Flurendes; eine schmale Diele quer zur Fassade
 * erschließt alle Räume; das Bad liegt innen unter dem Flurende, kein L-Raum.
 *
 * Nutzer 04.11.2026 („Eckwohnungen unten größer, Flur kürzer, Wohnungstrennwand gerade nach oben“): die Wohnung ist ein
 * Rechteck bis an die Nordwohnung, der Flur endet an ihrer Trennwand; das Stück im Flurband wird Dielenkopf.
 *
 * Musterrahmen: along = x (Kernseite mit dem Dielenkopf oben → Giebel), across = y (Südfassade → Trennwand zur
 * Nordwohnung).
 */
/** Dielenkopf in the corridor band (the unit's party wall runs straight on to the north band, Nutzer 04.11.2026) */
const DT_H = { min: 1.625, pref: 1.75, max: 1.875 };
/** fixed Diele column width, so that the cuts of the two bands line up */
const DC_W = { min: 1.375, pref: 1.375, max: 1.375 };
const Z_S = { min: 4.0, pref: 4.25, max: 4.5 };
/** gable column (3 Zi) and Wohnküche column (2 Zi); the core-side column with the corridor end takes the rest */
const L_COL = { min: 4.5, pref: 5.375, max: 6.5 };
const W_COL = { min: 3.5, pref: 4.0, max: 5.0 };

export const MG_3ZI_SUED_A: UnitPattern = {
  id: 'MG-3Zi-SUED-a',
  label_de: '3 Zi Süd-Eckwohnung (Giebelspänner): Eingang am Flurende, schmale Diele quer, Zimmer an der Südfassade, Wohnküche und Schlafen am Giebel, Bad innen unter dem Flurende',
  family: 'PUNKT_ECK',
  unitTypes: ['3Zi'],
  typologies: ['Mittelgang'],
  slotKinds: ['corner'],
  modes: ['standard', 'BF', 'R'],
  requires: 'ctx.facades >= 2',
  axiom: 'U',
  rules: [
    split('U', 'along', 'fixed', [['A1', S.rest(3.75)], ['L', L_COL]], 'Innenteil am Flurende – Giebelspalte', ['C-H1']),
    split('L', 'across', 'fixed', [['WK', { min: 5.25, pref: 5.5, max: 5.75 }], ['SL', S.rest(3.0)]], 'Wohnküche über Eck an Süd- und Giebelfassade, Schlafen am Giebel', ['C-S9', 'C-H6']),
    split('A1', 'across', 'fixed', [['Z1', Z_S], ['UP', S.rest(4.0)]], 'Zimmer an der Südfassade, darüber Diele und Nassraum', ['C-H6']),
    split('UP', 'across', 'fixed', [['UL', S.rest(2.75)], ['DT', DT_H]], 'Dielenkopf an der Wohnungstür im Flurband über die ganze Innenspalte, darunter Nassraum und Dielenarm', ['C-H1']),
    split('UL', 'along', 'fixed', [['RU', S.rest(2.25)], ['D', DC_W]], 'Nassraum innen, Dielenarm quer zur Fassade bis zum Zimmer', ['C-H1']),
    split('RU', 'across', 'fixed', [['AB', { min: 1.0, pref: 1.25, max: 1.5 }], ['BA', S.rest(1.75)]], 'Abstellraum und Bad innen unter dem Dielenkopf', ['C-H8', 'B-09']),
    room('D', 'DIELE', 'd', 'Diele quer zur Fassade vom Flurende (C-H1)', ['C-H1']),
    room('DT', 'DIELE', 'd', 'Dielenkopf an der Wohnungstür in der Stirnseite des Flurs (C-H1)', ['C-H1']),
    room('Z1', 'ZIMMER', 'z1', 'Zimmer an der Südfassade'),
    room('WK', 'WOHNKUECHE', 'k+e+w', 'Wohnküche über Eck', ['C-S9']),
    room('SL', 'SCHLAFEN', 's', 'Schlafen am Giebel'),
    room('BA', 'BAD', 'b', 'Bad innen unter dem Flurende (C-H8)', ['C-H8']),
    room('AB', 'ABSTELL', 'a', 'Abstellraum innen (B-09)', ['B-09']),
  ],
  contract: C3_WK,
  prior: 0,
  refs: ['C-H1', 'C-S9', 'RFC-022'],
  source_de: 'BKG-H Entwurfsmuster nach Skizze des Nutzers (Giebelspänner Süd-Ecke, 04.11.2026)',
};

export const MG_2ZI_SUED_A: UnitPattern = {
  id: 'MG-2Zi-SUED-a',
  label_de: '2 Zi Süd-Eckwohnung (Giebelspänner): Wohnküche am Giebel über die volle Tiefe, Schlafen an der Südfassade, Diele am Flurende, Bad innen',
  family: 'PUNKT_ECK',
  unitTypes: ['2Zi'],
  typologies: ['Mittelgang'],
  slotKinds: ['corner'],
  modes: ['standard', 'BF', 'R'],
  requires: 'ctx.facades >= 2',
  axiom: 'U',
  rules: [
    split('U', 'along', 'fixed', [['A1', S.rest(3.75)], ['WK', W_COL]], 'Innenteil am Flurende – Wohnküche am Giebel über die volle Tiefe', ['C-S9']),
    split('A1', 'across', 'fixed', [['SL', Z_S], ['UP', S.rest(4.0)]], 'Schlafen an der Südfassade, darüber Diele und Nassraum', ['C-H6']),
    split('UP', 'across', 'fixed', [['UL', S.rest(2.75)], ['DT', DT_H]], 'Dielenkopf an der Wohnungstür im Flurband über die ganze Innenspalte, darunter Nassraum und Dielenarm', ['C-H1']),
    split('UL', 'along', 'fixed', [['RU', S.rest(2.25)], ['D', DC_W]], 'Nassraum innen, Dielenarm zum Schlafen', ['C-H1']),
    split('RU', 'across', 'fixed', [['AB', { min: 1.0, pref: 1.25, max: 1.5 }], ['BA', S.rest(1.75)]], 'Abstellraum und Bad innen unter dem Dielenkopf', ['C-H8', 'B-09']),
    room('D', 'DIELE', 'd', 'Diele vom Flurende (C-H1)', ['C-H1']),
    room('DT', 'DIELE', 'd', 'Dielenkopf an der Wohnungstür in der Stirnseite des Flurs (C-H1)', ['C-H1']),
    room('WK', 'WOHNKUECHE', 'k+e+w', 'Wohnküche am Giebel über die volle Tiefe', ['C-S9']),
    room('SL', 'SCHLAFEN', 's', 'Schlafen an der Südfassade'),
    room('BA', 'BAD', 'b', 'Bad innen (C-H8)', ['C-H8']),
    room('AB', 'ABSTELL', 'a', 'Abstellraum innen (B-09)', ['B-09']),
  ],
  contract: C2_WK,
  prior: 0,
  refs: ['C-H1', 'C-S9', 'RFC-022'],
  source_de: 'BKG-H Entwurfsmuster nach Skizze des Nutzers (Giebelspänner Süd-Ecke, 04.11.2026)',
};

/**
 * RFC 022 Giebelspänner – Nord-Eckwohnung nach Nutzerskizze (05.11.2026): „Bisher orientierten sich die Wohnküchen der
 * Nordwohnungen ausschließlich einseitig nach Norden, auch der Freisitz. Die übrigen Zimmer sind so verteilt, dass die
 * Wohnküche L-förmig ist und sich zweiseitig orientiert; der Freisitz zeigt nach Osten bzw. Westen.“ Raumfolge (Nutzer):
 * Eingang → Diele → Bad und Schlafen (Nachtband am Kern) → Wohnküche → Zimmer am Giebel (Arbeitszimmer, ohne eigenen
 * Flur). Wohnungsgrenzen wie MG-3Zi-NORD-a. Giebelspalte: Wohnen in der Ecke Nord/Giebel (Freisitz am Giebel), darunter das
 * Zimmer; daneben Küche an der Nordfassade und Essen innen (Wohnküche als L); dann das Tageslichtbad an der Nordfassade
 * neben der Küche (gemeinsamer Schacht) über der Diele; am Kern Schlafen an der Nordfassade über dem Abstellraum.
 *
 * Musterrahmen: along = x (Flurseite 0 → Nordfassade), across = y (Giebel 0 → Kern).
 */
export const MG_3ZI_NORD_C: UnitPattern = {
  id: 'MG-3Zi-NORD-c',
  label_de: '3 Zi Nord-Eckwohnung (Giebelspänner): Wohnküche als L über Eck an Nord- und Giebelfassade, Freisitz am Giebel, Zimmer an der Wohnküche, Schlafen und Bad an der Diele',
  family: 'PUNKT_ECK',
  unitTypes: ['3Zi'],
  typologies: ['Mittelgang'],
  slotKinds: ['corner'],
  modes: ['standard', 'BF', 'R'],
  requires: 'ctx.facades >= 2',
  axiom: 'U',
  rules: [
    // Nutzer 05.11.2026: „Wenn du das Bad schon als Tageslichtbad ausbildest, kannst du es mit dem Schlafen tauschen, um
    // sich den Schacht mit der Küche zu teilen“ – Bad an der Nordfassade neben der Küche, Schlafen am Kern; „Bad größer,
    // Diele kleiner, damit die Küchenzeile an der Schachtwand zum Bad länger sein kann“ – das Bad reicht tief ins Haus;
    // „Größe nicht nach dem Schacht wählen, Schacht flexibel“ – Schlafen-Spalte fest; harte Höchstfläche (Nutzer 05.11.2026,
    // Spanne + 15 %): Wohnküche ≤ ≈ 42 m², der Rest geht an Schlafen (4,0 m) und Zimmer (2,875 m tief); Badspalte ≤ 2,5 m (Bad ≤ Spanne + 50 %)
    split('U', 'across', 'fixed', [['C1', { min: 4.0, pref: 4.5, max: 5.25 }], ['C2', S.rest(3.0)], ['C3', { min: 2.25, pref: 2.5, max: 2.5 }], ['C4', { min: 4.0, pref: 4.0, max: 4.0 }]], 'Giebelspalte – Wohnküchenspalte – Bad über der Diele – Schlafen am Kern', ['C-S9', 'C-H8']),
    split('C1', 'along', 'fixed', [['Z1', { min: 2.875, pref: 2.875, max: 2.875 }], ['W', S.rest(3.125)]], 'Zimmer am Giebel, Wohnen in der Ecke Nord/Giebel (Giebelfront für den Freisitz)', ['C-S9']),
    split('C2', 'along', 'fixed', [['E', S.rest(1.5)], ['K', { min: 2.75, pref: 3.0, max: 3.5 }]], 'Essen innen, Küche an der Nordfassade (Wohnküche als L)', ['C-S9']),
    split('C3', 'along', 'fixed', [['D', { min: 2.5, pref: 2.5, max: 2.5 }], ['BA', S.rest(3.25)]], 'Diele am Flur des Hauses, Tageslichtbad an der Nordfassade neben der Küche (gemeinsamer Schacht)', ['C-H1', 'C-H8']),
    split('C4', 'along', 'fixed', [['AB', { min: 1.5, pref: 1.5, max: 1.5 }], ['SN', S.rest(3.75)]], 'Abstellraum am Flur des Hauses, Schlafen an der Nordfassade am Kern', ['B-09', 'C-H6']),
    room('W', 'WOHNKUECHE', 'k+e+w', 'Wohnen in der Ecke Nord/Giebel (Freisitz am Giebel)', ['C-S9']),
    room('K', 'WOHNKUECHE', 'k+e+w', 'Küche an der Nordfassade', ['C-S9']),
    room('E', 'WOHNKUECHE', 'k+e+w', 'Essen innen – Wohnküche als L, Verteiler zum Zimmer', ['C-S9']),
    room('Z1', 'ZIMMER', 'z1', 'Zimmer am Giebel an der Wohnküche (Arbeitszimmer, ohne Flur)'),
    room('SN', 'SCHLAFEN', 's', 'Schlafen an der Nordfassade am Kern, an der Diele (Nachtband)'),
    room('D', 'DIELE', 'd', 'Diele (C-H1)', ['C-H1']),
    room('BA', 'BAD', 'b', 'Tageslichtbad an der Nordfassade neben der Küche, Schacht mit der Küche (C-H8)', ['C-H8']),
    room('AB', 'ABSTELL', 'a', 'Abstellraum innen (B-09)', ['B-09']),
  ],
  contract: C3_WK_AZ,
  prior: 0,
  refs: ['C-H1', 'C-S9', 'RFC-022'],
  source_de: 'BKG-H Entwurfsmuster nach Skizze des Nutzers (Giebelspänner, Wohnküche über Eck, 05.11.2026)',
};

/**
 * Giebelwohnung am Mittelflur, Eingang an der Längsseite (Nutzer 18.12.2026 zu den Mittelflur-Zeilen: „Lange Flure bei den
 * Giebelwohnungen vermeiden. Wohnküche über gesamte Breite ziehen oder andere Lösung finden“). Die Zonen-Suche legte die
 * Wohnküche als L um den HWR oder schob das Bad hinein, die Diele lief 7 m quer durch die Wohnung. Hier: Wohnküche als
 * Rechteck über die volle Tiefe (am Giebel: zweiseitig belichtet), daneben Schlafen an der Fassade und am Flur eine kurze
 * Diele mit Bad und Abstellraum gestapelt; die Diele grenzt an Wohnküche, Schlafen, Bad und Abstell.
 *
 * Musterrahmen wie die einseitigen Muster: along = Wohnungsbreite, across von der Fassade (0) zum Flur (Eingang N).
 */
export const MF_2ZI_GIEBEL_A: UnitPattern = {
  id: 'MF-2Zi-GIEBEL-a',
  label_de: '2 Zi Giebelwohnung am Mittelflur: Wohnküche über die volle Tiefe, Schlafen an der Fassade, kurze Diele mit Bad und Abstell am Flur',
  family: 'EINSEITIG',
  unitTypes: ['2Zi'],
  typologies: ['Mittelgang'],
  slotKinds: [],
  modes: ['standard', 'BF', 'R'],
  requires: "ctx.entrySide == 'N'",
  axiom: 'U',
  rules: [
    split('U', 'along', 'mirrorable', [['WK', { min: 3.25, pref: 4.25, max: 5.5 }], ['R', S.rest(3.25)]], 'Wohnküche über die volle Tiefe an einem Ende (am Giebel zweiseitig belichtet)', ['C-S9']),
    split('R', 'across', 'fixed', [['SL', { min: 3.375, pref: 3.75, max: 4.5 }], ['BACK', S.rest(2.75)]], 'Schlafen an der Fassade, Diele und Nassräume am Flur', ['C-H6', 'C-H1']),
    split('BACK', 'along', 'mirrorable', [['D', { min: 1.375, pref: 1.5, max: 2.25 }], ['ST', S.rest(1.75)]], 'Kurze Diele am Eingang, Bad und Abstell daneben gestapelt (C-H1, C-H8)', ['C-H1', 'C-H8']),
    split('ST', 'across', 'fixed', [['BA', { min: 1.75, pref: 2.0, max: 2.5 }], ['AB', S.rest(0.75)]], 'Bad zum Schlafen, Abstellraum am Flur', ['C-H8', 'B-09']),
    room('D', 'DIELE', 'd', 'Kurze Diele am Eingang (C-H1)', ['C-H1']),
    room('WK', 'WOHNKUECHE', 'k+e+w', 'Wohnküche als Rechteck über die volle Tiefe', ['C-S9']),
    room('SL', 'SCHLAFEN', 's', 'Schlafen an der Fassade (C-H6)', ['C-H6']),
    room('BA', 'BAD', 'b', 'Bad an der Diele (C-H8)', ['C-H8']),
    room('AB', 'ABSTELL', 'a', 'Abstellraum am Flur (B-09)', ['B-09']),
  ],
  contract: C2_WK,
  prior: 0,
  refs: ['C-H1', 'C-S9'],
  source_de: 'PLOTRA Dok. 133 (Mittelflur-Giebelwohnung, Nutzer 18.12.2026)',
};
