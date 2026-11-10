import type { GRule, SizeSpec, UnitPattern } from '@/model';
import { C2_LG_TIEF, C2_LG_WK, C3_LG_KERN, C3_LG_TIEF, C4_LG_ENDE } from './contracts';
import { LOGGIA_DEPTH_FIXED, S, room, split, voidRule } from './dsl';

/**
 * Laubengang tief (RFC 023, Nutzerskizze 05.11.2026; Nachbesserung „gerade Rechtecke ohne Vorsprünge“, „2-Zi-Wohnungen
 * mit 75 m² zu groß“). Die Wohnungen bestehen aus Spalten über die Tiefe:
 *  - Nachtspalte: Küche am Gang · Bad über die ganze Spaltenbreite (innen, am selben Schacht wie die Küche) ·
 *    Abstellraum neben dem kurzen Nachtflur · Schlafen am Garten;
 *  - Tagspalte: Diele am Gang · Essen/Wohnen durchgesteckt · Loggia am Garten. Die Diele führt nur in die Wohnküche,
 *    der Nachtflur geht von Essen/Wohnen ab und erschließt Bad, Abstellraum und Schlafen (Nutzer 05.11.2026: „Bad
 *    breiter … von der Diele aus nur in die Wohnküche … Bad vom verkürzten Nachtflur“);
 *  - Giebelspalte der Endwohnung: als einzige in den Galeriestreifen ausgeschoben (die Galerie endet davor) – Zimmer
 *    im Galeriestreifen (Fenster Nord und Giebel) · Flur mit WC · Zimmer am Garten hinter der Eckloggia.
 * Jeder Raum ist ein Rechteck (Diele und Flur getrennte Räume). Schlafräume nie zum Gang (C-H7). Spaltenbreiten an den
 * Mindestmaßen (Schlafen ≥ 14 m² bei Proportion ≤ 1,7; Wohnen lichte Breite ≥ 3,0 m), damit die 2 Zi bei 12,5 m Tiefe
 * unter dem Bürozielwert bleibt (≈ 66–68 m² bei 6,375 m statt 78 m² bei 7,65 m).
 *
 * Musterrahmen: S = Garten (Tagseite), Galerie an N; `across`-Splits zählen von S nach N.
 */

const MODES: UnitPattern['modes'] = ['standard', 'BF', 'R'];
/** Mittelwohnung: Eingang von der Galerie (N), Tiefe unter dem Gang 11,25–13,75 m. */
const MID_REQ = "ctx.gallery && ctx.entrySide == 'N' && ctx.depth >= 10.75 && ctx.depth <= 13.75 && ctx.width >= 6.5 && ctx.width <= 7.25";
/** Endwohnung: L-Feld (Galerie als Leerstelle über Nacht- und Tagspalte), Eingang von der Galerie, Giebelspalte voll tief. */
const END_REQ = "ctx.voids >= 1 && ctx.entrySide == 'N' && ctx.depth >= 12.25 && ctx.depth <= 15.25 && ctx.width >= 9.125 && ctx.width <= 10.75";

/** Nachtspalte: Schlafen lichte Breite ≥ 2,75 m im Detail (3,0 m Achsmaß gaben 2,70 m, gemessen 05.11.2026). */
const NIGHT_W = { min: 3.125, pref: 3.125, max: 3.375 };
/** Tagspalte: Wohnen lichte Breite ≥ 3,0 m. */
const DAY_W = { min: 3.375, pref: 3.375, max: 3.75 };
/** Flur neben dem Bad: Achsmaß 1,25 m (lichte Breite ≈ 1,15 m, Bürozielwert 1,10–1,25 m), fest. */
const FL_W = { min: 1.25, pref: 1.25, max: 1.25 };
/** Diele am Gang: Garderobe, freie Fläche 1,40 × 1,70 m. */
const D_DEPTH = { min: 2.0, pref: 2.0, max: 2.0 };
/** Schlafen am Garten (Proportion ≤ 1,7 bei 3,0 m Spaltenbreite). */
const S_DEPTH = { min: 5.125, pref: 5.125, max: 5.25 };
/** Schlafen der 3 Zi (Diele statt Küche in der Nachtspalte: Tiefe frei für ≥ 14 m² bei 3,125 m Spaltenbreite). */
const S3_DEPTH = { min: 5.0, pref: 5.0, max: 5.25 };
/** Bad innen unter der Diele über die ganze Breite der Nachtspalte (≈ 3,0 × 2,0 m lichte Maße), Tür zum Nachtflur. */
const BA_DEPTH = { min: 2.0, pref: 2.125, max: 2.375 };
/** Galeriestreifen über Nacht- und Tagspalte der Endwohnung (Leerstelle, Galeriebreite). */
const GALLERY_STRIP = { min: 1.5, pref: 1.5, max: 1.5 };

const ENTRY_LEAVES: GRule[] = [
  room('D', 'DIELE', 'd', 'Diele am Laubengang (Garderobe, C-H1)', ['C-H1']),
  room('FL', 'FLUR', 'fl', 'Nachtflur von Essen/Wohnen neben dem Abstellraum, zwischen Bad und Schlafen'),
  room('BA', 'BAD', 'b', 'Bad innen über die ganze Breite der Nachtspalte, vom Nachtflur (C-H8)', ['C-H8']),
  room('AB', 'ABSTELL', 'a', 'Abstellraum/HWR innen in der Mittelzone (B-09)', ['B-09']),
  room('SL', 'SCHLAFEN', 's', 'Schlafen am Garten, abgewandt vom Gang (C-H7)', ['C-H7']),
  room('K', 'KUECHE', 'k', 'Küche am Laubengang, offen zu Essen/Wohnen (D4), am Schacht', ['D-07', 'A-08']),
  room('EW', 'WOHNEN', 'e+w', 'Essen/Wohnen durchgesteckt bis zur Loggia (C-S9)', ['C-S9']),
  room('LO', 'FREISITZ', 'f', 'Loggia vor dem Wohnen am Garten (B-10, RFC 017)', ['B-10']),
];

/** Küche am Gang in der Nachtspalte (über dem Bad, gemeinsamer Schacht): 1,25 m tiefer als die Diele daneben, damit sie
 * über 1,25 m offen an Essen/Wohnen grenzt; fest (Höchstfläche 4 Zi ≈ 10,3 m²). */
const KN_DEPTH = { min: 2.875, pref: 3.125, max: 3.25 };

/**
 * Nachtspalte (Symbol `nc`): Schlafen · Abstellraum neben dem kurzen Nachtflur · Bad (ganze Breite) · am Gang die Küche
 * (`top` 'K', 2 Zi und Endwohnung: Küche und Bad am selben Schacht, die Diele liegt in der Tagspalte) oder die Diele
 * (`top` 'D', 3 Zi). Der Nachtflur liegt an der Seite der Wohnspalte (`flE`: Wohnspalte östlich) und beginnt an
 * Essen/Wohnen. Optional die Leerstelle für den Galeriestreifen.
 */
function nightColumn(nc: string, flE: boolean, gallery: boolean, top: 'K' | 'D' = 'K'): GRule[] {
  const kids: [string, SizeSpec][] = [['SL', top === 'K' ? S_DEPTH : S3_DEPTH], [`${nc}M`, S.rest(1.5)], ['BA', BA_DEPTH], top === 'K' ? ['K', KN_DEPTH] : ['D', D_DEPTH]];
  if (gallery) kids.push([`${nc}V`, GALLERY_STRIP]);
  const mid: [string, SizeSpec][] = flE ? [['AB', S.rest(1.625)], ['FL', FL_W]] : [['FL', FL_W], ['AB', S.rest(1.625)]];
  return [
    split(nc, 'across', 'fixed', kids, 'Schlafen am Garten, Abstellraum und Bad innen, Küche bzw. Diele am Gang (A-08, C-H7)', ['A-08', 'C-H7', 'C-H8'], { id: `${nc}:split` }),
    split(`${nc}M`, 'along', 'fixed', mid, 'Abstellraum an der Trennwand, kurzer Nachtflur an der Wohnspalte', ['C-H1', 'B-09'], { id: `${nc}M:split` }),
    ...(gallery ? [voidRule(`${nc}V`)] : []),
  ];
}

/** Tagspalte (Symbol `dc`): Loggia · Essen/Wohnen · Diele am Gang (+ Leerstelle Galeriestreifen); `loggia` false: Loggia im Band. */
function dayColumn(dc: string, loggia: boolean, gallery: boolean): GRule[] {
  const kids: [string, SizeSpec][] = loggia ? [['LO', LOGGIA_DEPTH_FIXED], ['EW', S.rest(5.0)], ['D', D_DEPTH]] : [['EW', S.rest(5.0)], ['D', D_DEPTH]];
  if (gallery) kids.push([`${dc}V`, GALLERY_STRIP]);
  return [
    split(dc, 'across', 'fixed', kids, 'Diele am Gang nur zu Essen/Wohnen, Essen/Wohnen durchgesteckt, Loggia am Garten (C-S9, B-10)', ['C-S9', 'B-10', 'C-H1'], { id: `${dc}:split` }),
    ...(gallery ? [voidRule(`${dc}V`)] : []),
  ];
}

/** 2 Zi Mittelwohnung: Nachtspalte und Tagspalte, beide Spiegelbilder als feste Alternativen. */
export const LG_2ZI_TIEF_C: UnitPattern = {
  id: 'LG-2Zi-TIEF-c',
  label_de: '2 Zi Laubengang tief: Küche am Gang über dem breiten Bad, Abstellraum am kurzen Nachtflur, Schlafen am Garten; Diele am Gang nur zu Essen/Wohnen (durchgesteckt, Loggia)',
  family: 'LAUBENGANG',
  unitTypes: ['2Zi'],
  typologies: ['Laubengang'],
  slotKinds: [],
  modes: MODES,
  requires: MID_REQ,
  axiom: 'U',
  rules: [
    split('U', 'along', 'fixed', [['NC', NIGHT_W], ['DC', DAY_W]], 'Nachtspalte, Tagspalte östlich (Nutzerskizze)', ['A-08', 'C-H7'], { id: 'U:l' }),
    split('U', 'along', 'fixed', [['DCX', DAY_W], ['NCX', NIGHT_W]], 'Tagspalte, Nachtspalte östlich (gespiegelt)', ['A-08', 'C-H7'], { id: 'U:r' }),
    ...nightColumn('NC', true, false),
    ...nightColumn('NCX', false, false),
    ...dayColumn('DC', true, false),
    ...dayColumn('DCX', true, false),
    ...ENTRY_LEAVES,
  ],
  contract: C2_LG_TIEF,
  freisitz: 'loggia',
  prior: 0,
  refs: ['C-H7', 'A-08', 'C-H1', 'B-10', 'RFC-023'],
  source_de: 'BKG-H Entwurfsmuster nach Nutzerskizze (Laubengang tief, 05.11.2026)',
};

/** 3-Zi-Mittelwohnung: Breite (Nachtspalte + Wohnspalte + Zimmerspalte), Tiefe wie die 2 Zi. */
const MID3_REQ = "ctx.gallery && ctx.entrySide == 'N' && ctx.depth >= 10.75 && ctx.depth <= 13.75 && ctx.width >= 8.875 && ctx.width <= 9.875";
/** Zimmerspalte der 3 Zi: Zimmer lichte Breite ≥ 2,40 m. */
const ZC_W = { min: 2.625, pref: 2.75, max: 3.0 };
/** Zimmer hinter der Loggia (Arbeitszimmer an der Wohnküche). */
const Z3_DEPTH = { min: 4.5, pref: 4.5, max: 4.875 };
/** Küche am Gang in der Zimmerspalte (Höchstfläche 3 Zi ≈ 13,9 m²). */
const K3_DEPTH = { min: 3.25, pref: 3.5, max: 3.75 };

/**
 * 3 Zi Mittelwohnung (RFC 023 § 7 Nr. 1, Nutzer 05.11.2026 „Ja, 3 Zi bauen“): Nachtspalte wie die 2 Zi (Diele, Bad über
 * die Spaltenbreite, Abstellraum am kurzen Nachtflur, Schlafen am Garten); daneben Essen/Wohnen durchgesteckt vom Gang bis
 * zur Loggia (die Diele öffnet nur dorthin); außen die Zimmerspalte: Küche am Gang (offen zu Essen/Wohnen), Vorrat/HWR
 * an der Küche, Zimmer am Garten hinter der Loggia (Arbeitszimmer an der Wohnküche, ohne eigenen Flur). Loggia als Band
 * vor Wohnen und Zimmer.
 */
function mid3Rules(west: boolean): GRule[] {
  const sfx = west ? 'L' : 'R';
  const nc = `N3${sfx}`;
  const rest = `R3${sfx}`;
  const up = `P3${sfx}`;
  const zc = `Z3${sfx}`;
  const top: [string, SizeSpec][] = west ? [[nc, NIGHT_W], [rest, S.rest(5.75)]] : [[rest, S.rest(5.75)], [nc, NIGHT_W]];
  const upKids: [string, SizeSpec][] = west ? [['EW', DAY_W], [zc, ZC_W]] : [[zc, ZC_W], ['EW', DAY_W]];
  return [
    split('U', 'along', 'fixed', top, 'Nachtspalte und Wohn-/Zimmerbereich', ['A-08', 'RFC-023'], { id: `U:${sfx}` }),
    ...nightColumn(nc, west, false, 'D'),
    split(rest, 'across', 'fixed', [['LOB', LOGGIA_DEPTH_FIXED], [up, S.rest(8.0)]], 'Loggia als Band vor Wohnen und Zimmer (B-10)', ['B-10'], { id: `${rest}:split` }),
    split(up, 'along', 'fixed', upKids, 'Essen/Wohnen durchgesteckt an der Nachtspalte, Zimmerspalte außen', ['C-S9'], { id: `${up}:split` }),
    split(zc, 'across', 'fixed', [['Z1', Z3_DEPTH], ['A2', S.rest(1.5)], ['K', K3_DEPTH]], 'Zimmer am Garten, Vorrat/HWR, Küche am Gang', ['C-H7', 'A-08', 'D-07'], { id: `${zc}:split` }),
  ];
}

export const LG_3ZI_TIEF_A: UnitPattern = {
  id: 'LG-3Zi-TIEF-a',
  label_de: '3 Zi Laubengang tief: Nachtspalte wie die 2 Zi, Essen/Wohnen durchgesteckt (Diele nur dorthin), Zimmerspalte mit Küche am Gang, Vorrat und Zimmer hinter der Loggia',
  family: 'LAUBENGANG',
  unitTypes: ['3Zi'],
  typologies: ['Laubengang'],
  slotKinds: [],
  modes: MODES,
  requires: MID3_REQ,
  axiom: 'U',
  rules: [
    ...mid3Rules(true),
    ...mid3Rules(false),
    ...ENTRY_LEAVES.filter((r) => r.lhs !== 'LO'),
    room('LOB', 'FREISITZ', 'f', 'Loggia vor Wohnen und Zimmer (B-10, RFC 017)', ['B-10']),
    room('Z1', 'ZIMMER', 'z1', 'Zimmer am Garten hinter der Loggia, an der Wohnküche (Arbeitszimmer ohne eigenen Flur)'),
    room('A2', 'ABSTELL', 'a2', 'Vorrat/HWR an der Küche (innen)', ['B-09']),
  ],
  contract: C3_LG_TIEF,
  freisitz: 'loggia',
  prior: 0,
  refs: ['C-H7', 'A-08', 'C-H1', 'B-10', 'RFC-023'],
  source_de: 'BKG-H Entwurfsmuster nach Nutzerskizze (Laubengang tief, 3 Zi, 05.11.2026)',
};

/** Giebelspalte der Endwohnung: Breite (Zimmer lichte Breite ≥ 2,40 m, Proportion ≤ 1,9). */
const GABLE_W = { min: 2.75, pref: 3.0, max: 3.25 };
/** Zimmer im Galeriestreifen bzw. am Garten hinter der Loggia. */
const Z_DEPTH = { min: 4.0, pref: 4.5, max: 5.0 };
/** Flur + WC zwischen den beiden Zimmern der Giebelspalte (WC ≤ 3,8 m², lichte Breite ≥ 1,20 m). */
const GM_DEPTH = { min: 2.0, pref: 2.125, max: 2.25 };

/**
 * 4 Zi Endwohnung (Nutzerskizze: D/B/S · K/E/W · S/B/S): Nachtspalte und Tagspalte wie die Mittelwohnung unter dem Gang,
 * die Giebelspalte reicht über die volle Tiefe; Eckloggia als Band vor Wohnen und Gartenzimmer. Die Giebelspalte liegt
 * an der Giebelseite des L-Felds (Leerstelle = Galeriestreifen über Nacht- und Tagspalte).
 */
function endRules(west: boolean): GRule[] {
  const sfx = west ? 'W' : 'E';
  const U = 'U';
  const nc = `N${sfx}`;
  const rest = `R${sfx}`;
  const up = `P${sfx}`;
  const dc = `D${sfx}`;
  const gc = `G${sfx}`;
  // west: gable column at the west edge (W), then day, then night; east: night, day, gable column
  const top: [string, SizeSpec][] = west ? [[rest, S.rest(6.0)], [nc, NIGHT_W]] : [[nc, NIGHT_W], [rest, S.rest(6.0)]];
  const upKids: [string, SizeSpec][] = west ? [[gc, GABLE_W], [dc, DAY_W]] : [[dc, DAY_W], [gc, GABLE_W]];
  return [
    split(U, 'along', 'fixed', top, 'Nachtspalte und Tag-/Giebelbereich (Nutzerskizze)', ['A-08', 'RFC-023'], { id: `U:${sfx}` }),
    ...nightColumn(nc, !west, true),
    split(rest, 'across', 'fixed', [['LOB', LOGGIA_DEPTH_FIXED], [up, S.rest(10.0)]], 'Eckloggia als Band vor Wohnen und Gartenzimmer (B-10)', ['B-10'], { id: `${rest}:split` }),
    split(up, 'along', 'fixed', upKids, 'Tagspalte und Giebelspalte', ['C-S9'], { id: `${up}:split` }),
    ...dayColumn(dc, false, true),
    split(gc, 'across', 'fixed', [['Z2', Z_DEPTH], [`${gc}M`, GM_DEPTH], ['Z1', S.rest(4.25)]], 'Zimmer am Garten, Flur mit WC, Zimmer im Galeriestreifen (Fenster Nord und Giebel)', ['C-H7', 'RFC-023'], { id: `${gc}:split` }),
    split(`${gc}M`, 'along', 'fixed', west ? [['WC', S.rest(1.375)], ['FL2', FL_W]] : [['FL2', FL_W], ['WC', S.rest(1.375)]], 'Flur an der Wohnküche, WC am Giebel', ['C-H9', 'C-H3'], { id: `${gc}M:split` }),
  ];
}

export const LG_4ZI_TIEF_ENDE_B: UnitPattern = {
  id: 'LG-4Zi-TIEF-ENDE-b',
  label_de: '4 Zi Laubengang tief, Endwohnung: Nacht- und Tagspalte wie die 2 Zi, Giebelspalte in den Galeriestreifen ausgeschoben (Zimmer Nord, Flur mit WC, Zimmer Garten), Eckloggia',
  family: 'LAUBENGANG',
  unitTypes: ['4Zi'],
  typologies: ['Laubengang'],
  slotKinds: [],
  modes: MODES,
  requires: END_REQ,
  axiom: 'U',
  rules: [
    // both orientations as alternatives: only the one whose Leerstellen meet the gallery strip of the slot derives
    ...endRules(true),
    ...endRules(false),
    ...ENTRY_LEAVES.filter((r) => r.lhs !== 'LO'),
    room('LOB', 'FREISITZ', 'f', 'Eckloggia vor Wohnen und Gartenzimmer (B-10, RFC 017)', ['B-10']),
    room('FL2', 'FLUR', 'fl2', 'Flur der Giebelspalte von Essen/Wohnen (Wohnküche als Verteiler)'),
    room('WC', 'WC', 'wc', 'WC am Giebel (C-H9)', ['C-H9']),
    room('Z1', 'ZIMMER', 'z1', 'Zimmer im Galeriestreifen (ausgeschoben, Fenster Nord und Giebel)'),
    room('Z2', 'ZIMMER', 'z2', 'Zimmer am Garten hinter der Eckloggia'),
  ],
  contract: C4_LG_ENDE,
  freisitz: 'loggia',
  prior: 0,
  refs: ['C-H7', 'A-08', 'C-H1', 'B-10', 'RFC-023'],
  source_de: 'BKG-H Entwurfsmuster nach Nutzerskizze (Laubengang tief, Endwohnung, 05.11.2026)',
};

/** 4-Zi-Mittelwohnung: Nachtspalte + Tagspalte + Zimmerspalte (Breite 9,25–10,5 m), Tiefe wie die 2 Zi. */
const MID4_REQ = "ctx.gallery && ctx.entrySide == 'N' && ctx.depth >= 10.75 && ctx.depth <= 13.75 && ctx.width >= 9.25 && ctx.width <= 10.5";
/** Zimmer am Garten der 4-Zi-Mitte (an der Fassade, keine Loggia davor). */
const Z4G_DEPTH = { min: 4.0, pref: 4.5, max: 5.0 };
/** Flur + WC (bzw. zweites Bad) zwischen den Zimmern der 4-Zi-Mitte. */
const GM4_DEPTH = { min: 2.0, pref: 2.25, max: 2.75 };

/**
 * 4 Zi Mittelwohnung (Nutzer 06.11.2026: „Variante, bei der die 4-Zi-Wohnung auch in der Mitte entsteht, indem das
 * untere Zimmer bis an die Fassade rutscht, das WC rutscht mit“): Nacht- und Tagspalte wie die 2 Zi (Loggia nur vor
 * Essen/Wohnen), daneben die Zimmerspalte der Endwohnung nach unten verschoben – Zimmer am Garten an der Fassade, Flur mit
 * WC von Essen/Wohnen, Zimmer am Gang mit Aussparung des Laubengangs vor dem Fenster (RFC 023 R7, Luftraum, der Gang
 * weicht nach außen aus; gen/detail/galleryRecess.ts).
 */
function mid4Rules(west: boolean): GRule[] {
  const sfx = west ? 'L' : 'R';
  const nc = `N4${sfx}`;
  const rest = `R4${sfx}`;
  const dc = `D4${sfx}`;
  const gc = `G4${sfx}`;
  // west: Zimmerspalte at the west edge, day column, night column east; east: mirrored
  const top: [string, SizeSpec][] = west ? [[rest, S.rest(6.0)], [nc, NIGHT_W]] : [[nc, NIGHT_W], [rest, S.rest(6.0)]];
  const restKids: [string, SizeSpec][] = west ? [[gc, GABLE_W], [dc, DAY_W]] : [[dc, DAY_W], [gc, GABLE_W]];
  return [
    split('U', 'along', 'fixed', top, 'Nachtspalte und Tag-/Zimmerbereich', ['A-08', 'RFC-023'], { id: `U:${sfx}` }),
    ...nightColumn(nc, !west, false),
    split(rest, 'along', 'fixed', restKids, 'Tagspalte und Zimmerspalte', ['C-S9'], { id: `${rest}:split` }),
    ...dayColumn(dc, true, false),
    split(gc, 'across', 'fixed', [['Z2', Z4G_DEPTH], [`${gc}M`, GM4_DEPTH], ['Z1', S.rest(4.0)]], 'Zimmer am Garten an der Fassade, Flur mit WC, Zimmer am Gang mit Aussparung (R7)', ['C-H7', 'RFC-023'], { id: `${gc}:split` }),
    split(`${gc}M`, 'along', 'fixed', west ? [['WC', S.rest(1.375)], ['FL2', FL_W]] : [['FL2', FL_W], ['WC', S.rest(1.375)]], 'Flur an Essen/Wohnen, WC außen', ['C-H9', 'C-H3'], { id: `${gc}M:split` }),
  ];
}

export const LG_4ZI_TIEF_MITTE_A: UnitPattern = {
  id: 'LG-4Zi-TIEF-MITTE-a',
  label_de: '4 Zi Laubengang tief, Mitte: Nacht- und Tagspalte wie die 2 Zi, Zimmerspalte mit Zimmer am Garten, Flur mit WC und Zimmer am Gang hinter einer Aussparung des Laubengangs',
  family: 'LAUBENGANG',
  unitTypes: ['4Zi'],
  typologies: ['Laubengang'],
  slotKinds: [],
  modes: MODES,
  requires: MID4_REQ,
  axiom: 'U',
  rules: [
    ...mid4Rules(true),
    ...mid4Rules(false),
    ...ENTRY_LEAVES,
    room('FL2', 'FLUR', 'fl2', 'Flur der Zimmerspalte von Essen/Wohnen (Wohnküche als Verteiler)'),
    room('WC', 'WC', 'wc', 'WC bzw. zweites Bad zwischen den Zimmern (C-H9)', ['C-H9']),
    room('Z1', 'ZIMMER', 'z1', 'Zimmer am Gang, Fenster hinter der Aussparung des Laubengangs (RFC 023 R7)'),
    room('Z2', 'ZIMMER', 'z2', 'Zimmer am Garten an der Fassade'),
  ],
  contract: C4_LG_ENDE,
  freisitz: 'loggia',
  prior: 0,
  refs: ['C-H7', 'A-08', 'C-H1', 'B-10', 'RFC-023'],
  source_de: 'BKG-H Entwurfsmuster nach Nutzerangabe (Laubengang tief, 4 Zi Mitte, 06.11.2026)',
};

/** Endwohnung neben dem Treppenkern: L-Feld (Leerstelle = Treppe in der Giebelspalte), Körper wie die 2 Zi. */
const ENDK_REQ = "ctx.voids >= 1 && ctx.entrySide == 'N' && ctx.depth >= 10.75 && ctx.depth <= 13.75 && ctx.width >= 8.75 && ctx.width <= 10.75";
/** Giebelspalte unter der Treppe: Breite des Treppenkerns. */
const GABLE_K_W = { min: 2.25, pref: 2.75, max: 3.75 };
/** Treppe (Leerstelle) in der Giebelspalte unter dem Galeriestreifen. */
const CORE_VOID = { min: 2.0, pref: 3.5, max: 6.0 };

/**
 * 3 Zi Endwohnung neben dem Treppenkern (RFC 024 § 6 Nr. 2, Skizze 06.11.2026: „zwei Treppenkerne an den Enden an Stelle
 * der Zimmer“): Nacht- und Tagspalte wie die 2 Zi, die Giebelspalte unter der Treppe trägt Zimmer am Garten (hinter der
 * Eckloggia) und HWR/Vorrat innen unter der Treppe, beide von Essen/Wohnen.
 */
function endKRules(west: boolean): GRule[] {
  const sfx = west ? 'W' : 'E';
  const nc = `NK${sfx}`;
  const rest = `RK${sfx}`;
  const up = `PK${sfx}`;
  const dc = `DK${sfx}`;
  const gc = `GK${sfx}`;
  const top: [string, SizeSpec][] = west ? [[rest, S.rest(5.5)], [nc, NIGHT_W]] : [[nc, NIGHT_W], [rest, S.rest(5.5)]];
  const upKids: [string, SizeSpec][] = west ? [[gc, GABLE_K_W], [dc, DAY_W]] : [[dc, DAY_W], [gc, GABLE_K_W]];
  return [
    split('U', 'along', 'fixed', top, 'Nachtspalte und Tag-/Giebelbereich neben dem Treppenkern', ['A-08', 'RFC-024'], { id: `U:K${sfx}` }),
    ...nightColumn(nc, !west, false),
    split(rest, 'across', 'fixed', [['LOB', LOGGIA_DEPTH_FIXED], [up, S.rest(8.0)]], 'Eckloggia als Band vor Wohnen und Zimmer (B-10)', ['B-10'], { id: `${rest}:split` }),
    split(up, 'along', 'fixed', upKids, 'Tagspalte und Giebelspalte unter der Treppe', ['C-S9'], { id: `${up}:split` }),
    ...dayColumn(dc, false, false),
    split(gc, 'across', 'fixed', [['Z1', Z_DEPTH], ['A2', S.rest(1.5)], [`${gc}V`, CORE_VOID]], 'Zimmer am Garten, HWR innen, Treppe am Gang (Leerstelle)', ['C-H7', 'RFC-024'], { id: `${gc}:split` }),
    voidRule(`${gc}V`),
  ];
}

export const LG_3ZI_TIEF_ENDE_K: UnitPattern = {
  id: 'LG-3Zi-TIEF-ENDE-K',
  label_de: '3 Zi Laubengang tief, Endwohnung neben dem Treppenkern: Nacht- und Tagspalte wie die 2 Zi, Zimmer und HWR in der Giebelspalte unter der Treppe, Eckloggia',
  family: 'LAUBENGANG',
  unitTypes: ['3Zi'],
  typologies: ['Laubengang'],
  slotKinds: [],
  modes: MODES,
  requires: ENDK_REQ,
  axiom: 'U',
  rules: [
    ...endKRules(true),
    ...endKRules(false),
    ...ENTRY_LEAVES.filter((r) => r.lhs !== 'LO'),
    room('LOB', 'FREISITZ', 'f', 'Eckloggia vor Wohnen und Zimmer (B-10, RFC 017)', ['B-10']),
    room('Z1', 'ZIMMER', 'z1', 'Zimmer am Garten hinter der Eckloggia, von Essen/Wohnen (Arbeitszimmer)'),
    room('A2', 'ABSTELL', 'a2', 'HWR/Vorrat innen unter der Treppe, von Essen/Wohnen', ['B-09']),
  ],
  contract: C3_LG_KERN,
  freisitz: 'loggia',
  prior: 0,
  refs: ['C-H7', 'A-08', 'C-H1', 'B-10', 'RFC-024'],
  source_de: 'BKG-H Entwurfsmuster nach Nutzerskizze (Laubengang tief, Treppenkerne an den Enden, 06.11.2026)',
};

/** 2 Zi um den Treppenkern im Baukörper: L-Feld (Leerstelle = Treppe/Aufzug am Gang), Breite Kern + Tagspalte. */
const KERN_REQ = "ctx.voids >= 1 && ctx.gallery && ctx.entrySide == 'N' && ctx.depth >= 10.75 && ctx.depth <= 13.75 && ctx.width >= 7.5 && ctx.width <= 11.0";
/** Tagspalte neben dem Kern: Diele und Küche am Gang nebeneinander. */
const DAYK_W = { min: 3.5, pref: 4.0, max: 4.75 };
const TOPK_DEPTH = { min: 2.25, pref: 2.5, max: 3.0 };
const DK_W = { min: 1.5, pref: 1.75, max: 2.25 };
/** Schlafen über dem Kern (Kernbreite ≈ 4,4 m: Tiefe kleiner als in der Nachtspalte, Höchstfläche). */
const SLK_DEPTH = { min: 3.75, pref: 4.25, max: 4.5 };
const ABK_W = { min: 1.25, pref: 1.5, max: 1.75 };

/**
 * 2 Zi um den Treppenkern im Baukörper (RFC 024 § 6 Nr. 3, Skizze 06.11.2026: „Treppe in den Baukörper integriert,
 * gekoppelt mit dem Aufzug, in der Mitte“; Skizze: S · AB · B über dem Kern, WK daneben): über dem Kern Schlafen am Garten, darunter der Nachtflur über die
 * Kernbreite und Bad + Abstellraum am Kern; daneben die Tagspalte: Diele und Küche am Gang, Essen/Wohnen durchgesteckt,
 * Loggia. Die Diele führt nur zu Essen/Wohnen, der Nachtflur geht von dort ab.
 */
function kernRules(west: boolean): GRule[] {
  const sfx = west ? 'W' : 'E';
  const dc = `DC${sfx}`;
  const kc = `KC${sfx}`;
  const top = `TK${sfx}`;
  const wr = `WR${sfx}`;
  return [
    split('U', 'along', 'fixed', west ? [[dc, DAYK_W], [kc, S.rest(4.0)]] : [[kc, S.rest(4.0)], [dc, DAYK_W]], 'Tagspalte und Spalte über dem Kern', ['A-08', 'RFC-024'], { id: `U:C${sfx}` }),
    split(dc, 'across', 'fixed', [['LO', LOGGIA_DEPTH_FIXED], ['EW', S.rest(5.0)], [top, TOPK_DEPTH]], 'Loggia, Essen/Wohnen durchgesteckt, Diele und Küche am Gang', ['C-S9', 'B-10'], { id: `${dc}:split` }),
    split(top, 'along', 'fixed', west ? [['K', S.rest(1.8)], ['D', DK_W]] : [['D', DK_W], ['K', S.rest(1.8)]], 'Küche und Diele am Gang', ['C-H1', 'D-07'], { id: `${top}:split` }),
    split(kc, 'across', 'fixed', [['SL', SLK_DEPTH], [wr, S.rest(3.5)], [`${kc}V`, S.rest(2.0)]], 'Schlafen am Garten über dem Kern, Nachtflur mit Bad und Abstellraum, Treppe/Aufzug am Gang', ['C-H7', 'RFC-024'], { id: `${kc}:split` }),
    split(wr, 'along', 'fixed', west ? [['FL', FL_W], [`${wr}R`, S.rest(2.0)]] : [[`${wr}R`, S.rest(2.0)], ['FL', FL_W]], 'Kurzer Nachtflur an Essen/Wohnen, daneben Abstellraum und Bad', ['C-H1', 'C-H8'], { id: `${wr}:split` }),
    split(`${wr}R`, 'across', 'fixed', [['AB', ABK_W], ['BA', S.rest(2.0)]], 'Abstellraum unter dem Schlafen, Bad am Kern (Schacht mit der Küche)', ['B-09', 'C-H8'], { id: `${wr}R:split` }),
    voidRule(`${kc}V`),
  ];
}

export const LG_2ZI_TIEF_KERN_A: UnitPattern = {
  id: 'LG-2Zi-TIEF-KERN-a',
  label_de: '2 Zi Laubengang tief um den Treppenkern im Baukörper: Schlafen über dem Kern, Nachtflur mit Bad und Abstellraum, Tagspalte mit Diele, Küche, Essen/Wohnen und Loggia',
  family: 'LAUBENGANG',
  unitTypes: ['2Zi'],
  typologies: ['Laubengang'],
  slotKinds: [],
  modes: MODES,
  requires: KERN_REQ,
  axiom: 'U',
  rules: [
    ...kernRules(true),
    ...kernRules(false),
    ...ENTRY_LEAVES,
  ],
  contract: C2_LG_TIEF,
  freisitz: 'loggia',
  prior: 0,
  refs: ['C-H7', 'A-08', 'C-H1', 'B-10', 'RFC-024'],
  source_de: 'BKG-H Entwurfsmuster nach Nutzerskizze (Laubengang tief, Treppe mit Aufzug im Baukörper, 06.11.2026)',
};

/** Kernwohnung nach Skizze 2: Breite einer 2 Zi (Treppe unter der Zimmerachse, Aufzug in der Dielenachse). */
const KERNB_REQ = "ctx.voids >= 1 && ctx.gallery && ctx.entrySide == 'N' && ctx.depth >= 10.75 && ctx.depth <= 13.75 && ctx.width >= 6.25 && ctx.width <= 7.375";
/** Kernreihe am Gang: Tiefe des Kerns (Treppe mit Aufzug) unter dem Galeriestreifen. */
const CORE_ROW = { min: 2.5, pref: 3.5, max: 4.5 };
/** Schlafen der Kernwohnung (Zimmerachse breiter als in der Nachtspalte, dafür flacher). */
const SLB_DEPTH = { min: 4.375, pref: 4.625, max: 5.125 };
/** Wohnachse der Kernwohnung: breiter als die Tagspalte, weil Kern, Loggia und Küche die Tiefe von Essen/Wohnen nehmen
 *  (Wohnen ≥ 14 m²). */
const WB_W = { min: 3.25, pref: 3.625, max: 4.25 };
/** Diele neben dem Kern (Aufzug in der Dielenachse). */
const DB_W = { min: 1.75, pref: 2.125, max: 2.875 };

/**
 * 2 Zi um den Treppenkern nach Nutzerskizze 06.11.2026 (Nutzer: „Nur die Treppe befindet sich in der Zimmerachse. Der
 * Aufzug rutscht bereits in die Dielenachse, wodurch die Diele schmaler wird“): am Gang die schmale Diele neben dem Kern
 * (Treppe + Aufzug); Zimmerachse mit Schlafen am Garten, Abstellraum am kurzen Nachtflur und Bad über der Treppe;
 * Wohnachse mit Loggia und Wohnküche (WK) bis zur Diele, Küchenzeile an der Wand zum Bad (gemeinsamer Schacht).
 */
function kernBRules(west: boolean): GRule[] {
  const sfx = west ? 'W' : 'E';
  const wc = `WB${sfx}`;
  const zc = `ZB${sfx}`;
  const zm = `MB${sfx}`;
  const wl = `LB${sfx}`;
  // west: Wohnachse (Diele + Aufzug am Gang) west, Zimmerachse (Treppe am Gang) east
  return [
    split('U', 'along', 'fixed', west ? [[wc, WB_W], [zc, S.rest(3.125)]] : [[zc, S.rest(3.125)], [wc, WB_W]], 'Wohnachse und Zimmerachse', ['A-08', 'RFC-024'], { id: `U:B${sfx}` }),
    split(wc, 'across', 'fixed', [['LO', LOGGIA_DEPTH_FIXED], ['WK', S.rest(4.5)], [wl, CORE_ROW]], 'Loggia, Wohnküche, Diele und Aufzug am Gang', ['C-S9', 'B-10'], { id: `${wc}:split` }),
    split(wl, 'along', 'fixed', west ? [['D', DB_W], [`${wl}V`, S.rest(0.375)]] : [[`${wl}V`, S.rest(0.375)], ['D', DB_W]], 'Schmale Diele neben dem Aufzug', ['C-H1'], { id: `${wl}:split` }),
    voidRule(`${wl}V`),
    split(zc, 'across', 'fixed', [['SL', SLB_DEPTH], [zm, S.rest(1.375)], ['BA', BA_DEPTH], [`${zc}V`, CORE_ROW]], 'Schlafen am Garten, Nachtflur mit Abstellraum, Bad über der Treppe, Treppe am Gang', ['C-H7', 'C-H8'], { id: `${zc}:split` }),
    voidRule(`${zc}V`),
    split(zm, 'along', 'fixed', west ? [['FL', FL_W], ['AB', S.rest(1.25)]] : [['AB', S.rest(1.25)], ['FL', FL_W]], 'Kurzer Nachtflur an Essen/Wohnen, Abstellraum', ['C-H1', 'B-09'], { id: `${zm}:split` }),
  ];
}

export const LG_2ZI_TIEF_KERN_B: UnitPattern = {
  id: 'LG-2Zi-TIEF-KERN-b',
  label_de: '2 Zi Laubengang tief am Treppenkern im Baukörper (Skizze): Treppe unter der Zimmerachse, Aufzug neben der schmalen Diele, Bad über der Treppe, Küche über dem Aufzug',
  family: 'LAUBENGANG',
  unitTypes: ['2Zi'],
  typologies: ['Laubengang'],
  slotKinds: [],
  modes: MODES,
  requires: KERNB_REQ,
  axiom: 'U',
  rules: [
    ...kernBRules(true),
    ...kernBRules(false),
    ...ENTRY_LEAVES.filter((r) => r.lhs !== 'K' && r.lhs !== 'EW'),
    room('WK', 'WOHNKUECHE', 'k+e+w', 'Wohnküche durchgesteckt von der Loggia bis zur Diele, Küchenzeile an der Wand zum Bad (Schacht)', ['C-S9', 'D-07']),
  ],
  contract: C2_LG_WK,
  freisitz: 'loggia',
  prior: 0,
  refs: ['C-H7', 'A-08', 'C-H1', 'B-10', 'RFC-024'],
  source_de: 'BKG-H Entwurfsmuster nach Nutzerskizze (Laubengang tief, Kernwohnung, 06.11.2026)',
};

/** Muster der Laubengang-tief-Reihe (RFC 023); beide binden an Vorlagenvarianten im Code (graph/variants CODE_VARIANTS). */
export const LG_TIEF_PATTERNS: readonly UnitPattern[] = [];
export const LG_TIEF_WOHNFLUR_PATTERNS: readonly UnitPattern[] = [LG_2ZI_TIEF_C, LG_3ZI_TIEF_A, LG_4ZI_TIEF_MITTE_A, LG_4ZI_TIEF_ENDE_B, LG_3ZI_TIEF_ENDE_K, LG_2ZI_TIEF_KERN_A, LG_2ZI_TIEF_KERN_B];
