import type { DoorIntent, RoomType, UnitPattern } from '@/model';

/**
 * Contract building blocks (tag convention: engine/tags.ts). Each set realises one certified instance of the
 * rules.json unitTemplates (FREISITZ 'f' is part of the contract but realised by gen/detail, not as a slot room).
 */
type Tags = UnitPattern['contract']['tags'];

const t = (tag: string, type: RoomType): { tag: string; type: RoomType } => ({ tag, type });
const door = (a: string, b: string): DoorIntent => ({ a, b, kind: 'door' });
const open = (a: string, b: string): DoorIntent => ({ a, b, kind: 'open' });
const entrance = (a: string): DoorIntent => ({ a, b: 'EXT', kind: 'entrance' });
const shaft = (a: string): DoorIntent => ({ a, b: 'SHAFT', kind: 'adjShaft' });

/** 1Zi: Diele, Wohn-Schlafraum mit Kochnische (k+w), Bad, Abstell. */
export const C1_WK: UnitPattern['contract'] = {
  template: '1Zi',
  tags: [t('d', 'DIELE'), t('k+w', 'WOHNEN'), t('b', 'BAD'), t('a', 'ABSTELL'), t('f', 'FREISITZ')] as Tags,
  intents: [entrance('d'), door('d', 'k+w'), door('d', 'b'), door('d', 'a'), door('k+w', 'f'), shaft('b'), shaft('k+w')],
};

/** 1Zi ohne Abstellraum (Kleinwohnung vor dem Innenkern, Dok. 133; Abstell im Keller): Diele, Wohn-Schlafraum mit Kochnische, Bad. */
export const C1_WK_NOA: UnitPattern['contract'] = {
  template: '1Zi',
  tags: [t('d', 'DIELE'), t('k+w', 'WOHNEN'), t('b', 'BAD'), t('f', 'FREISITZ')] as Tags,
  intents: [entrance('d'), door('d', 'k+w'), door('d', 'b'), door('k+w', 'f'), shaft('b'), shaft('k+w')],
};

/** 2Zi, Kochen+Essen offen zum Wohnen (k+e|w), Diele als Verteiler. */
export const C2_KE_W: UnitPattern['contract'] = {
  template: '2Zi',
  tags: [t('d', 'DIELE'), t('w', 'WOHNEN'), t('k+e', 'KUECHE'), t('s', 'SCHLAFEN'), t('b', 'BAD'), t('a', 'ABSTELL'), t('f', 'FREISITZ')] as Tags,
  intents: [entrance('d'), door('d', 'w'), door('d', 's'), door('d', 'b'), door('d', 'a'), open('k+e', 'w'), door('w', 'f'), shaft('b'), shaft('k+e')],
};

/** 2Zi, Wohnküche (k+e+w). */
export const C2_WK: UnitPattern['contract'] = {
  template: '2Zi',
  tags: [t('d', 'DIELE'), t('k+e+w', 'WOHNKUECHE'), t('s', 'SCHLAFEN'), t('b', 'BAD'), t('a', 'ABSTELL'), t('f', 'FREISITZ')] as Tags,
  intents: [entrance('d'), door('d', 'k+e+w'), door('d', 's'), door('d', 'b'), door('d', 'a'), door('k+e+w', 'f'), shaft('b'), shaft('k+e+w')],
};

/** 3Zi, Diele-Hub (kein Flur), k+e|w. */
export const C3_HUB: UnitPattern['contract'] = {
  template: '3Zi',
  tags: [t('d', 'DIELE'), t('w', 'WOHNEN'), t('k+e', 'KUECHE'), t('s', 'SCHLAFEN'), t('z1', 'ZIMMER'), t('b', 'BAD'), t('a', 'ABSTELL'), t('f', 'FREISITZ')] as Tags,
  intents: [entrance('d'), door('d', 'w'), door('d', 's'), door('d', 'z1'), door('d', 'b'), door('d', 'a'), open('k+e', 'w'), door('w', 'f'), shaft('b'), shaft('k+e')],
};

/** 3Zi, Diele-Hub, Wohnküche an der Fassade (k+e+w). */
export const C3_WK: UnitPattern['contract'] = {
  template: '3Zi',
  tags: [t('d', 'DIELE'), t('k+e+w', 'WOHNKUECHE'), t('s', 'SCHLAFEN'), t('z1', 'ZIMMER'), t('b', 'BAD'), t('a', 'ABSTELL'), t('f', 'FREISITZ')] as Tags,
  intents: [entrance('d'), door('d', 'k+e+w'), door('d', 's'), door('d', 'z1'), door('d', 'b'), door('d', 'a'), door('k+e+w', 'f'), shaft('b'), shaft('k+e+w')],
};

/**
 * 3Zi, kurze Diele (Nutzer 19.12.2026: lange Dielen vermeiden): Diele erschließt Wohnküche, Schlafen und Bad; das Zimmer geht
 * von der Wohnküche ab, ohne Abstellraum (Keller) – Z2-3Zi-WK-b.
 */
export const C3_WK_ZWK: UnitPattern['contract'] = {
  template: '3Zi',
  tags: [t('d', 'DIELE'), t('k+e+w', 'WOHNKUECHE'), t('s', 'SCHLAFEN'), t('z1', 'ZIMMER'), t('b', 'BAD'), t('f', 'FREISITZ')] as Tags,
  intents: [entrance('d'), door('d', 'k+e+w'), door('d', 's'), door('d', 'b'), door('k+e+w', 'z1'), door('k+e+w', 'f'), shaft('b'), shaft('k+e+w')],
};

/**
 * 3Zi, Diele-Hub, Küchenzeile als abtrennbare Nische in der Mittelzone (k offen zu e+w, D4), Wohnen/Essen an der Fassade,
 * ohne Abstellraum (Keller/Nische, D1) – Zweispänner am Treppenhaus in der Ecke (Z2-3Zi-KERBE-b, 04.11.2026).
 */
export const C3_KN_HUB: UnitPattern['contract'] = {
  template: '3Zi',
  tags: [t('d', 'DIELE'), t('e+w', 'WOHNEN'), t('k', 'KUECHE'), t('s', 'SCHLAFEN'), t('z1', 'ZIMMER'), t('b', 'BAD'), t('f', 'FREISITZ')] as Tags,
  intents: [entrance('d'), door('d', 'e+w'), open('k', 'e+w'), door('d', 's'), door('d', 'z1'), door('d', 'b'), door('e+w', 'f'), shaft('b'), shaft('k')],
};

/**
 * RFC 021 (Nutzer 04.11.2026: „zwei Bäder hintereinander, En Suite an der Fassade“): 3Zi wie C3_WK, dazu das En-Suite-Bad
 * 'b2' (graph/expand extension 'ensuite') mit Tür vom Schlafen am selben Strang.
 */
export const C3_WK_ENSUITE: UnitPattern['contract'] = {
  template: '3Zi',
  tags: [t('d', 'DIELE'), t('k+e+w', 'WOHNKUECHE'), t('s', 'SCHLAFEN'), t('z1', 'ZIMMER'), t('b', 'BAD'), t('b2', 'BAD'), t('a', 'ABSTELL'), t('f', 'FREISITZ')] as Tags,
  intents: [entrance('d'), door('d', 'k+e+w'), door('d', 's'), door('d', 'z1'), door('d', 'b'), door('d', 'a'), door('s', 'b2'), door('k+e+w', 'f'), shaft('b'), shaft('b2'), shaft('k+e+w')],
};

/**
 * RFC 021 (Nutzer 04.11.2026: „HWR zum Flur über die halbe Tiefe, der Teil dahinter wird die Ankleide vom Schlafen“):
 * 3Zi wie C3_WK, dazu die Ankleide 'ak' (graph/expand extension 'ankleide') mit Tür vom Schlafen.
 */
export const C3_WK_ANKLEIDE: UnitPattern['contract'] = {
  template: '3Zi',
  tags: [t('d', 'DIELE'), t('k+e+w', 'WOHNKUECHE'), t('s', 'SCHLAFEN'), t('z1', 'ZIMMER'), t('b', 'BAD'), t('a', 'ABSTELL'), t('ak', 'ABSTELL'), t('f', 'FREISITZ')] as Tags,
  intents: [entrance('d'), door('d', 'k+e+w'), door('d', 's'), door('d', 'z1'), door('d', 'b'), door('d', 'a'), door('s', 'ak'), door('k+e+w', 'f'), shaft('b'), shaft('k+e+w')],
};

/** 3Zi, Wohnküche (k+e+w), Flur vor den Schlafräumen (d–fl offen). */
export const C3_WK_FL: UnitPattern['contract'] = {
  template: '3Zi',
  tags: [t('d', 'DIELE'), t('fl', 'FLUR'), t('k+e+w', 'WOHNKUECHE'), t('s', 'SCHLAFEN'), t('z1', 'ZIMMER'), t('b', 'BAD'), t('a', 'ABSTELL'), t('f', 'FREISITZ')] as Tags,
  intents: [entrance('d'), door('d', 'k+e+w'), open('d', 'fl'), door('fl', 's'), door('fl', 'z1'), door('fl', 'b'), door('d', 'a'), door('k+e+w', 'f'), shaft('b'), shaft('k+e+w')],
};

/**
 * 3Zi Eckwohnung neben dem Eckkern (RFC 018 §4.6): Wohnküche, Bad und Abstellraum an der Diele, Flur nur zu den
 * Schlafräumen – die Wohnflur-Variante kann den Dielenstreifen der Wohnküche geben, ohne dass das Bad nur über die
 * Wohnküche erreichbar wird.
 */
export const C3_WK_FL_DB: UnitPattern['contract'] = {
  template: '3Zi',
  tags: [t('d', 'DIELE'), t('fl', 'FLUR'), t('k+e+w', 'WOHNKUECHE'), t('s', 'SCHLAFEN'), t('z1', 'ZIMMER'), t('b', 'BAD'), t('a', 'ABSTELL'), t('f', 'FREISITZ')] as Tags,
  intents: [entrance('d'), door('d', 'k+e+w'), open('d', 'fl'), door('fl', 's'), door('fl', 'z1'), door('d', 'b'), door('d', 'a'), door('k+e+w', 'f'), shaft('b'), shaft('k+e+w')],
};

/**
 * RFC 022 Giebelspänner (Nutzer 04.11.2026: Dielen kleiner; Bürovorgabe „Wohnküche darf als Verteiler dienen“): 3Zi wie
 * C3_WK_FL_DB, der Flur zu den Schlafräumen wird von der Wohnküche aus erschlossen (Vorlagenvariante 'wohnflur').
 */
export const C3_WK_WOHNFLUR: UnitPattern['contract'] = {
  template: '3Zi',
  tags: [t('d', 'DIELE'), t('fl', 'FLUR'), t('k+e+w', 'WOHNKUECHE'), t('s', 'SCHLAFEN'), t('z1', 'ZIMMER'), t('b', 'BAD'), t('a', 'ABSTELL'), t('f', 'FREISITZ')] as Tags,
  intents: [entrance('d'), door('d', 'k+e+w'), door('k+e+w', 'fl'), door('fl', 's'), door('fl', 'z1'), door('d', 'b'), door('d', 'a'), door('k+e+w', 'f'), shaft('b'), shaft('k+e+w')],
};

/**
 * 4 Zi Staffelwohnung um den Kern (Nutzer 18.12.2026, lEndeWk.ts): wie C4_WK, aber das Zimmer z2 am Ende des Südbands geht von
 * der Wohnküche ab (Vorlagenvariante 'arbeitszimmer'); Diele und Flur bleiben kurz.
 */
export const C4_WK_AZ: UnitPattern['contract'] = {
  template: '4Zi',
  tags: [
    t('d', 'DIELE'), t('fl', 'FLUR'), t('k+e+w', 'WOHNKUECHE'), t('s', 'SCHLAFEN'), t('z1', 'ZIMMER'), t('z2', 'ZIMMER'),
    t('b', 'BAD'), t('wc', 'WC'), t('a', 'ABSTELL'), t('f', 'FREISITZ'),
  ] as Tags,
  intents: [
    entrance('d'), door('d', 'k+e+w'), open('d', 'fl'), door('d', 'wc'), door('fl', 's'), door('fl', 'z1'), door('k+e+w', 'z2'), door('fl', 'b'),
    door('fl', 'a'), door('k+e+w', 'f'), shaft('b'), shaft('wc'), shaft('k+e+w'),
  ],
};

/**
 * Dreispänner-L-Endwohnung (Nutzer 18.12.2026, lEndeWk.ts): Diele nur zur Wohnküche, ein kurzer Flur von der Wohnküche zu
 * Zimmer und Schlafen am Giebel, das Bad an der Diele (Vorlagenvariante 'wohnflur'), ohne Abstellraum.
 */
export const C3_WK_GIEBELFLUR: UnitPattern['contract'] = {
  template: '3Zi',
  tags: [t('d', 'DIELE'), t('fl', 'FLUR'), t('k+e+w', 'WOHNKUECHE'), t('s', 'SCHLAFEN'), t('z1', 'ZIMMER'), t('b', 'BAD'), t('f', 'FREISITZ')] as Tags,
  intents: [entrance('d'), door('d', 'k+e+w'), door('k+e+w', 'fl'), door('fl', 's'), door('fl', 'z1'), door('d', 'b'), door('k+e+w', 'f'), shaft('b'), shaft('k+e+w')],
};

/**
 * Wie C3_WK_GIEBELFLUR, dazu ein Abstellraum am Querflur (Nutzer 18.12.2026, Endwohnungen über 80 m²: die Giebelspalte ist
 * für Schlafen, Flur und Zimmer allein zu tief).
 */
export const C3_WK_GIEBELFLUR_A: UnitPattern['contract'] = {
  template: '3Zi',
  tags: [t('d', 'DIELE'), t('fl', 'FLUR'), t('k+e+w', 'WOHNKUECHE'), t('s', 'SCHLAFEN'), t('z1', 'ZIMMER'), t('b', 'BAD'), t('a', 'ABSTELL'), t('f', 'FREISITZ')] as Tags,
  intents: [entrance('d'), door('d', 'k+e+w'), door('k+e+w', 'fl'), door('fl', 's'), door('fl', 'z1'), door('d', 'b'), door('fl', 'a'), door('k+e+w', 'f'), shaft('b'), shaft('k+e+w')],
};

/**
 * RFC 022 Giebelspänner (Nutzerskizze 05.11.2026: „Wohnküchen der Nordwohnungen nicht nur nach Norden“; Raumfolge
 * „Eingang → Diele → Bad und Schlafen (Nachtband) → Wohnküche → Zimmer, das Zimmer kann ein Arbeitszimmer sein und
 * braucht keinen eigenen Flur“): 3Zi, Schlafen, Bad und Abstellraum an der Diele, das Zimmer an der Wohnküche
 * (Vorlagenvariante 'wohnflur', graph/expand templateEdges).
 */
export const C3_WK_AZ: UnitPattern['contract'] = {
  template: '3Zi',
  tags: [t('d', 'DIELE'), t('k+e+w', 'WOHNKUECHE'), t('s', 'SCHLAFEN'), t('z1', 'ZIMMER'), t('b', 'BAD'), t('a', 'ABSTELL'), t('f', 'FREISITZ')] as Tags,
  intents: [entrance('d'), door('d', 'k+e+w'), door('d', 's'), door('d', 'b'), door('d', 'a'), door('k+e+w', 'z1'), door('k+e+w', 'f'), shaft('b'), shaft('k+e+w')],
};

/** 3Zi, Diele-Hub, Wohnküche, ohne Abstellraum (Keller/Nische, D1) – Wohnung am Kernstreifen (RFC 018 §4.6). */
export const C3_WK_NOA: UnitPattern['contract'] = {
  template: '3Zi',
  tags: [t('d', 'DIELE'), t('k+e+w', 'WOHNKUECHE'), t('s', 'SCHLAFEN'), t('z1', 'ZIMMER'), t('b', 'BAD'), t('f', 'FREISITZ')] as Tags,
  intents: [entrance('d'), door('d', 'k+e+w'), door('d', 's'), door('d', 'z1'), door('d', 'b'), door('k+e+w', 'f'), shaft('b'), shaft('k+e+w')],
};

/** 4Zi, Diele + Nachtflur, separates WC (C-H9), Abstell am Flur, k+e|w. */
export const C4_FLUR: UnitPattern['contract'] = {
  template: '4Zi',
  tags: [
    t('d', 'DIELE'), t('fl', 'FLUR'), t('w', 'WOHNEN'), t('k+e', 'KUECHE'), t('s', 'SCHLAFEN'), t('z1', 'ZIMMER'), t('z2', 'ZIMMER'),
    t('b', 'BAD'), t('wc', 'WC'), t('a', 'ABSTELL'), t('f', 'FREISITZ'),
  ] as Tags,
  intents: [
    entrance('d'), door('d', 'w'), open('d', 'fl'), door('d', 'wc'), door('fl', 's'), door('fl', 'z1'), door('fl', 'z2'), door('fl', 'b'),
    door('fl', 'a'), open('k+e', 'w'), door('w', 'f'), shaft('b'), shaft('wc'), shaft('k+e'),
  ],
};

/** 4Zi, Wohnküche (k+e+w), Nachtflur, Abstell am Flur. */
export const C4_WK: UnitPattern['contract'] = {
  template: '4Zi',
  tags: [
    t('d', 'DIELE'), t('fl', 'FLUR'), t('k+e+w', 'WOHNKUECHE'), t('s', 'SCHLAFEN'), t('z1', 'ZIMMER'), t('z2', 'ZIMMER'),
    t('b', 'BAD'), t('wc', 'WC'), t('a', 'ABSTELL'), t('f', 'FREISITZ'),
  ] as Tags,
  intents: [
    entrance('d'), door('d', 'k+e+w'), open('d', 'fl'), door('d', 'wc'), door('fl', 's'), door('fl', 'z1'), door('fl', 'z2'), door('fl', 'b'),
    door('fl', 'a'), door('k+e+w', 'f'), shaft('b'), shaft('wc'), shaft('k+e+w'),
  ],
};

/**
 * 4Zi wie C4_WK, die Zimmer z1 und z2 an der Diele (Diele und Flur ein offener Gang; graph/expand templateEdges, Nutzer
 * 02.11.2026, Dreispänner-Ende: Zimmer über der Kerbe am Eingang).
 */
export const C4_WK_DZ: UnitPattern['contract'] = {
  template: '4Zi',
  tags: [
    t('d', 'DIELE'), t('fl', 'FLUR'), t('k+e+w', 'WOHNKUECHE'), t('s', 'SCHLAFEN'), t('z1', 'ZIMMER'), t('z2', 'ZIMMER'),
    t('b', 'BAD'), t('wc', 'WC'), t('a', 'ABSTELL'), t('f', 'FREISITZ'),
  ] as Tags,
  intents: [
    entrance('d'), door('d', 'k+e+w'), open('d', 'fl'), door('d', 'wc'), door('fl', 's'), door('d', 'z1'), door('d', 'z2'), door('fl', 'b'),
    door('fl', 'a'), door('k+e+w', 'f'), shaft('b'), shaft('wc'), shaft('k+e+w'),
  ],
};

/**
 * RFC 023 Laubengang tief, 2 Zi (Nutzerskizze 05.11.2026; Vorlagenvariante 'laubengang-flur', graph/variants): Diele am
 * Gang, offen zum Flur neben dem innenliegenden Bad; Flur zu Schlafen, Bad, Abstellraum und Essen/Wohnen; Küche am Gang
 * offen zu Essen/Wohnen (abtrennbare Küche, D4); Loggia vor dem Wohnen.
 */
export const C2_LG_TIEF: UnitPattern['contract'] = {
  template: '2Zi',
  tags: [t('d', 'DIELE'), t('fl', 'FLUR'), t('k', 'KUECHE'), t('e+w', 'WOHNEN'), t('s', 'SCHLAFEN'), t('b', 'BAD'), t('a', 'ABSTELL'), t('f', 'FREISITZ')] as Tags,
  intents: [entrance('d'), door('d', 'e+w'), open('k', 'e+w'), door('e+w', 'fl'), door('fl', 's'), door('fl', 'b'), door('fl', 'a'), door('e+w', 'f'), shaft('b'), shaft('k')],
};

/**
 * RFC 023 Laubengang tief, 3 Zi (Nutzer 05.11.2026; Vorlagenvariante 'laubengang-3zi'): Diele nur zu Essen/Wohnen,
 * Nachtflur von dort zu Schlafen, Bad und Abstellraum; Zimmer an der Wohnküche; Vorrat/HWR an der Küche.
 */
export const C3_LG_TIEF: UnitPattern['contract'] = {
  template: '3Zi',
  tags: [
    t('d', 'DIELE'), t('fl', 'FLUR'), t('k', 'KUECHE'), t('e+w', 'WOHNEN'), t('s', 'SCHLAFEN'), t('z1', 'ZIMMER'), t('b', 'BAD'), t('a', 'ABSTELL'),
    t('a2', 'ABSTELL'), t('f', 'FREISITZ'),
  ] as Tags,
  intents: [
    entrance('d'), door('d', 'e+w'), open('k', 'e+w'), door('e+w', 'fl'), door('fl', 's'), door('fl', 'b'), door('fl', 'a'), door('e+w', 'z1'),
    door('k', 'a2'), door('e+w', 'f'), shaft('b'), shaft('k'),
  ],
};

/**
 * RFC 024 § 6 Nr. 2 (Skizze 06.11.2026, Treppenkerne an den Enden): 3 Zi Endwohnung neben dem Treppenkern – wie C3_LG_TIEF,
 * aber HWR/Vorrat von Essen/Wohnen (in der Giebelspalte unter dem Zimmer bzw. der Treppe), Vorlagenvariante
 * 'laubengang-3zi-kern'.
 */
export const C3_LG_KERN: UnitPattern['contract'] = {
  template: '3Zi',
  tags: [
    t('d', 'DIELE'), t('fl', 'FLUR'), t('k', 'KUECHE'), t('e+w', 'WOHNEN'), t('s', 'SCHLAFEN'), t('z1', 'ZIMMER'), t('b', 'BAD'), t('a', 'ABSTELL'),
    t('a2', 'ABSTELL'), t('f', 'FREISITZ'),
  ] as Tags,
  intents: [
    entrance('d'), door('d', 'e+w'), open('k', 'e+w'), door('e+w', 'fl'), door('fl', 's'), door('fl', 'b'), door('fl', 'a'), door('e+w', 'z1'),
    door('e+w', 'a2'), door('e+w', 'f'), shaft('b'), shaft('k'),
  ],
};

/**
 * RFC 024 § 6 Nr. 3 (Nutzerskizze 06.11.2026, Kernwohnung: Aufzug in der Dielenachse): 2 Zi mit Wohnküche – Diele nur
 * in die Wohnküche, von dort der kurze Nachtflur zu Schlafen, Bad und Abstellraum (Vorlagenvariante 'laubengang-flur').
 */
export const C2_LG_WK: UnitPattern['contract'] = {
  template: '2Zi',
  tags: [t('d', 'DIELE'), t('fl', 'FLUR'), t('k+e+w', 'WOHNKUECHE'), t('s', 'SCHLAFEN'), t('b', 'BAD'), t('a', 'ABSTELL'), t('f', 'FREISITZ')] as Tags,
  intents: [
    entrance('d'), door('d', 'k+e+w'), door('k+e+w', 'fl'), door('fl', 's'), door('fl', 'b'), door('fl', 'a'), door('k+e+w', 'f'),
    shaft('b'), shaft('k+e+w'),
  ],
};

/**
 * RFC 023 Laubengang tief, 4 Zi Endwohnung (Nutzerskizze 05.11.2026; Vorlagenvariante 'laubengang-ende'): wie C2_LG_TIEF
 * für Schlafen, Bad, Abstellraum und Essen/Wohnen; die Giebelspalte (Zimmer im Galeriestreifen, Zimmer am Garten, WC)
 * über den Flur 'fl2' von Essen/Wohnen (Wohnküche als Verteiler).
 */
export const C4_LG_ENDE: UnitPattern['contract'] = {
  template: '4Zi',
  tags: [
    t('d', 'DIELE'), t('fl', 'FLUR'), t('fl2', 'FLUR'), t('k', 'KUECHE'), t('e+w', 'WOHNEN'), t('s', 'SCHLAFEN'), t('z1', 'ZIMMER'), t('z2', 'ZIMMER'),
    t('b', 'BAD'), t('wc', 'WC'), t('a', 'ABSTELL'), t('f', 'FREISITZ'),
  ] as Tags,
  intents: [
    entrance('d'), door('d', 'e+w'), open('k', 'e+w'), door('e+w', 'fl'), door('fl', 's'), door('fl', 'b'), door('fl', 'a'),
    door('e+w', 'fl2'), door('fl2', 'z1'), door('fl2', 'z2'), door('fl2', 'wc'), door('e+w', 'f'), shaft('b'), shaft('wc'), shaft('k'),
  ],
};

/**
 * 4Zi wie C4_WK_DZ (Zimmer z1, z2 an der Diele) mit dem Abstellraum an der Diele wie C4_WK_DA – Eck-L-Feld mit flachem Band
 * (Nutzer 14.11.2026, EK-4Zi-L-a): Diele über der Kerbe, Zimmer davor an der Fassade, Flur zu Schlafen und Bad.
 */
export const C4_WK_DZA: UnitPattern['contract'] = {
  template: '4Zi',
  tags: [
    t('d', 'DIELE'), t('fl', 'FLUR'), t('k+e+w', 'WOHNKUECHE'), t('s', 'SCHLAFEN'), t('z1', 'ZIMMER'), t('z2', 'ZIMMER'),
    t('b', 'BAD'), t('wc', 'WC'), t('a', 'ABSTELL'), t('f', 'FREISITZ'),
  ] as Tags,
  intents: [
    entrance('d'), door('d', 'k+e+w'), open('d', 'fl'), door('d', 'wc'), door('fl', 's'), door('d', 'z1'), door('d', 'z2'), door('fl', 'b'),
    door('d', 'a'), door('k+e+w', 'f'), shaft('b'), shaft('wc'), shaft('k+e+w'),
  ],
};

/** 4Zi, Wohnküche (k+e+w), Nachtflur, Abstellraum an der Diele (Eck- und Laubengangwohnungen, Phase D). */
export const C4_WK_DA: UnitPattern['contract'] = {
  template: '4Zi',
  tags: [
    t('d', 'DIELE'), t('fl', 'FLUR'), t('k+e+w', 'WOHNKUECHE'), t('s', 'SCHLAFEN'), t('z1', 'ZIMMER'), t('z2', 'ZIMMER'),
    t('b', 'BAD'), t('wc', 'WC'), t('a', 'ABSTELL'), t('f', 'FREISITZ'),
  ] as Tags,
  intents: [
    entrance('d'), door('d', 'k+e+w'), open('d', 'fl'), door('d', 'wc'), door('fl', 's'), door('fl', 'z1'), door('fl', 'z2'), door('fl', 'b'),
    door('d', 'a'), door('k+e+w', 'f'), shaft('b'), shaft('wc'), shaft('k+e+w'),
  ],
};

/**
 * 5Zi wie C5_FLUR, das Zimmer z3 an der Diele (Diele und Flur ein offener Gang; graph/expand templateEdges, Nutzer
 * 02.11.2026, Riegel-Dreispänner: Zimmer über der Kerbe am Eingang).
 */
export const C5_FLUR_DZ: UnitPattern['contract'] = {
  template: '5Zi',
  tags: [
    t('d', 'DIELE'), t('fl', 'FLUR'), t('w', 'WOHNEN'), t('k+e', 'KUECHE'), t('s', 'SCHLAFEN'), t('z1', 'ZIMMER'), t('z2', 'ZIMMER'),
    t('z3', 'ZIMMER'), t('b', 'BAD'), t('wc', 'WC'), t('a', 'ABSTELL'), t('f', 'FREISITZ'),
  ] as Tags,
  intents: [
    entrance('d'), door('d', 'w'), open('d', 'fl'), door('d', 'wc'), door('fl', 's'), door('fl', 'z1'), door('fl', 'z2'), door('d', 'z3'),
    door('fl', 'b'), door('fl', 'a'), open('k+e', 'w'), door('w', 'f'), shaft('b'), shaft('wc'), shaft('k+e'),
  ],
};

/** 5Zi, Diele + Nachtflur, Abstell am Flur, k+e|w. */
export const C5_FLUR: UnitPattern['contract'] = {
  template: '5Zi',
  tags: [
    t('d', 'DIELE'), t('fl', 'FLUR'), t('w', 'WOHNEN'), t('k+e', 'KUECHE'), t('s', 'SCHLAFEN'), t('z1', 'ZIMMER'), t('z2', 'ZIMMER'),
    t('z3', 'ZIMMER'), t('b', 'BAD'), t('wc', 'WC'), t('a', 'ABSTELL'), t('f', 'FREISITZ'),
  ] as Tags,
  intents: [
    entrance('d'), door('d', 'w'), open('d', 'fl'), door('d', 'wc'), door('fl', 's'), door('fl', 'z1'), door('fl', 'z2'), door('fl', 'z3'),
    door('fl', 'b'), door('fl', 'a'), open('k+e', 'w'), door('w', 'f'), shaft('b'), shaft('wc'), shaft('k+e'),
  ],
};

/** 2Zi, Wohnküche (k+e+w), ohne Abstellraum (Staffelecke, Nutzer 17.12.2026: „HWR löschen“; Abstellraum im Keller, D1). */
export const C2_WK_NOA: UnitPattern['contract'] = {
  template: '2Zi',
  tags: [t('d', 'DIELE'), t('k+e+w', 'WOHNKUECHE'), t('s', 'SCHLAFEN'), t('b', 'BAD'), t('f', 'FREISITZ')] as Tags,
  intents: [entrance('d'), door('d', 'k+e+w'), door('d', 's'), door('d', 'b'), door('k+e+w', 'f'), shaft('b'), shaft('k+e+w')],
};


/**
 * 4Zi an der Staffelecke (Nutzerskizze 17.12.2026, rechte Wohnung): Zimmer im Streifen vor dem Kern von der Diele, Diele und Flur ein
 * offener Gang (wie C4_WK_DZ), ohne Abstellraum (kein HWR).
 */
export const C4_WK_STAFFEL: UnitPattern['contract'] = {
  template: '4Zi',
  tags: [
    t('d', 'DIELE'), t('fl', 'FLUR'), t('k+e+w', 'WOHNKUECHE'), t('s', 'SCHLAFEN'), t('z1', 'ZIMMER'), t('z2', 'ZIMMER'),
    t('b', 'BAD'), t('wc', 'WC'), t('f', 'FREISITZ'),
  ] as Tags,
  intents: [
    entrance('d'), door('d', 'k+e+w'), open('d', 'fl'), door('d', 'wc'), door('d', 'z1'), door('fl', 's'), door('fl', 'z2'), door('fl', 'b'),
    door('k+e+w', 'f'), shaft('b'), shaft('wc'), shaft('k+e+w'),
  ],
};

/**
 * 4 Zi Staffelecke mit Streifenzimmer an der Wohnküche (Nutzer 17.12.2026, ST-4Zi-L-AZ): z2 – die höchste Zimmernummer – öffnet
 * zur Wohnküche (Vorlagenvariante 'arbeitszimmer', Essbereich in der Wohnküche), z1 am Flur.
 */
export const C4_WK_STAFFEL_AZ: UnitPattern['contract'] = {
  template: '4Zi',
  tags: [
    t('d', 'DIELE'), t('fl', 'FLUR'), t('k+e+w', 'WOHNKUECHE'), t('s', 'SCHLAFEN'), t('z1', 'ZIMMER'), t('z2', 'ZIMMER'),
    t('b', 'BAD'), t('wc', 'WC'), t('f', 'FREISITZ'),
  ] as Tags,
  intents: [
    entrance('d'), door('d', 'k+e+w'), open('d', 'fl'), door('d', 'wc'), door('k+e+w', 'z2'), door('fl', 's'), door('fl', 'z1'), door('fl', 'b'),
    door('k+e+w', 'f'), shaft('b'), shaft('wc'), shaft('k+e+w'),
  ],
};
