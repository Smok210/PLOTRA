import { PAL } from '../palette.gen';

/**
 * Raumarten im Grundriss (30.11.2026): Tagräume warm (Wohnen/Essen Sand, Küche Aprikose), Nachträume und Nassräume kühl
 * (Schlafen Flieder, Bad/WC Wasserblau), Erschließung und Nebenräume neutral (Flur/Diele fast weiß, Abstellraum/HWR Stein),
 * Balkon/Loggia/Terrasse Blattgrün. Geprüft auf Abstand auch bei Rot-Grün-Schwäche. Kern Graphite 10 %, Wände Graphite.
 * Gilt für detaillierte Grundrisse (Raumtyp-Codes) und Vorschau-Grundrisse.
 */
export const ROOM_FILL: Record<string, string> = {
  // Codes der detaillierten Grundrisse
  WOHNEN: PAL.roomLiving, ESSEN: PAL.roomLiving, WOHNKUECHE: PAL.roomLiving, KUECHE: PAL.roomKitchen,
  SCHLAFEN: PAL.roomSleeping, ZIMMER: PAL.roomSleeping, GASTZIMMER: PAL.roomSleeping,
  BAD: PAL.roomBath, WC: PAL.roomBath, WCC: PAL.roomBath, WCD: PAL.roomBath, WCW: PAL.roomBath,
  DIELE: PAL.roomHall, DIELE_MITTELZONE: PAL.roomHall, FLUR: PAL.roomHall,
  ABSTELL: PAL.roomStorage, HWR: PAL.roomStorage, FREISITZ: PAL.roomOutdoor,
  // Büro und Beherbergung (Dok. 121, 15.12.2026): Arbeitsräume wie Tagräume, Besprechung/Foyer/Frühstück wie Wohnen, Teeküche wie Küche
  BUERO: PAL.roomLiving, KOMBIZONE: PAL.roomLiving, BESPRECHUNG: PAL.roomKitchen, FOYER: PAL.roomKitchen, TEEKUECHE: PAL.roomKitchen,
  COPY: PAL.roomStorage, NEBENRAUM: PAL.roomStorage,
  // Vorschau-Grundrisse (RoomKind)
  living: PAL.roomLiving, kitchen: PAL.roomKitchen, bed: PAL.roomSleeping, bath: PAL.roomBath, wc: PAL.roomBath,
  hall: PAL.roomHall, storage: PAL.roomStorage, balcony: PAL.roomOutdoor, loggia: PAL.roomOutdoor, freisitz: PAL.roomOutdoor
};
export const CORE_FILL = PAL.graphite10; // 26.11.: heller (vorher Graphite 25)
export const CORE_HATCH = PAL.graphite25;

export function roomFill(kind: string | null | undefined): string {
  return (kind && ROOM_FILL[kind]) || PAL.white;
}

/**
 * Legende nach Raumart (Bericht, Nutzer 17.12.2026: „Legenden passen sich an“): Gruppen in der Reihenfolge Tag-, Nacht-, Nass-,
 * Erschließungs-, Neben- und Außenräume; Schlüssel sind die englischen i18n-Texte, `codes` die Raumtypen der Grundrisse.
 */
export const ROOM_LEGEND: { label: string; fill: string; codes: string[] }[] = [
  { label: 'Living / dining', fill: PAL.roomLiving, codes: ['WOHNEN', 'ESSEN', 'WOHNKUECHE', 'living'] },
  { label: 'Kitchen', fill: PAL.roomKitchen, codes: ['KUECHE', 'kitchen'] },
  { label: 'Bedroom', fill: PAL.roomSleeping, codes: ['SCHLAFEN', 'ZIMMER', 'bed'] },
  { label: 'Bath / WC', fill: PAL.roomBath, codes: ['BAD', 'WC', 'WCC', 'WCD', 'WCW', 'bath', 'wc'] },
  { label: 'Hall / corridor', fill: PAL.roomHall, codes: ['DIELE', 'DIELE_MITTELZONE', 'FLUR', 'hall'] },
  { label: 'Storage / utility', fill: PAL.roomStorage, codes: ['ABSTELL', 'HWR', 'storage'] },
  { label: 'Balcony / loggia', fill: PAL.roomOutdoor, codes: ['FREISITZ', 'balcony', 'loggia', 'freisitz'] }
];
