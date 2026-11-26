import { PAL } from '../palette.gen';

/**
 * Raumarten im Grundriss (Stufe 5, 25.11.2026, Schimmer-Pastelle + Weave-Warmgrau): Wohnen/Essen Mint, Küche Kupfer hell
 * (einziger warmer Raum), Schlafen Lavendel hell, Bad/WC Graublau hell, Flur/Diele Spring Wood, Abstellraum Eggshell,
 * Balkon/Loggia/Terrasse Grün hell. Kern Graphite 25 % (schraffiert Graphite 50 %), Wände Graphite.
 * Gilt für detaillierte Grundrisse (Raumtyp-Codes) und Vorschau-Grundrisse.
 */
export const ROOM_FILL: Record<string, string> = {
  // Codes der detaillierten Grundrisse
  WOHNEN: PAL.roomLiving, ESSEN: PAL.roomLiving, WOHNKUECHE: PAL.roomLiving, KUECHE: PAL.roomKitchen,
  SCHLAFEN: PAL.roomSleeping, ZIMMER: PAL.roomSleeping,
  BAD: PAL.roomBath, WC: PAL.roomBath, WCC: PAL.roomBath, WCD: PAL.roomBath, WCW: PAL.roomBath,
  DIELE: PAL.roomHall, DIELE_MITTELZONE: PAL.roomHall, FLUR: PAL.roomHall,
  ABSTELL: PAL.roomStorage, HWR: PAL.roomStorage, FREISITZ: PAL.roomOutdoor,
  // Vorschau-Grundrisse (RoomKind)
  living: PAL.roomLiving, kitchen: PAL.roomKitchen, bed: PAL.roomSleeping, bath: PAL.roomBath, wc: PAL.roomBath,
  hall: PAL.roomHall, storage: PAL.roomStorage, balcony: PAL.roomOutdoor, loggia: PAL.roomOutdoor, freisitz: PAL.roomOutdoor
};
export const CORE_FILL = PAL.graphite10; // 26.11.: heller (vorher Graphite 25)
export const CORE_HATCH = PAL.graphite25;

export function roomFill(kind: string | null | undefined): string {
  return (kind && ROOM_FILL[kind]) || PAL.white;
}
