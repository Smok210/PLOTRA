import { PAL } from '../palette.gen';

/**
 * Raumarten im Grundriss (Stufe 4, 25.11.2026, Markenpalette): Wohnen/Essen Sunrise 10 %, Küche Sunrise 25 %, Schlafen
 * Frost 50 %, Bad/WC French Gray 50 %, Flur/Diele Frost 10 %, Abstellraum Fog 25 %, Balkon/Loggia/Terrasse Fog 50 %.
 * Kern Graphite 25 % (schraffiert), Wände Graphite. Gilt für detaillierte Grundrisse (Raumtyp-Codes) und Vorschau-Grundrisse.
 */
export const ROOM_FILL: Record<string, string> = {
  // Codes der detaillierten Grundrisse
  WOHNEN: PAL.sunrise10, ESSEN: PAL.sunrise10, WOHNKUECHE: PAL.sunrise10, KUECHE: PAL.sunrise25,
  SCHLAFEN: PAL.frost50, ZIMMER: PAL.frost50,
  BAD: PAL.frenchgray50, WC: PAL.frenchgray50, WCC: PAL.frenchgray50, WCD: PAL.frenchgray50, WCW: PAL.frenchgray50,
  DIELE: PAL.frost10, DIELE_MITTELZONE: PAL.frost10, FLUR: PAL.frost10,
  ABSTELL: PAL.fog25, HWR: PAL.fog25, FREISITZ: PAL.fog50,
  // Vorschau-Grundrisse (RoomKind)
  living: PAL.sunrise10, kitchen: PAL.sunrise25, bed: PAL.frost50, bath: PAL.frenchgray50, wc: PAL.frenchgray50,
  hall: PAL.frost10, storage: PAL.fog25, balcony: PAL.fog50, loggia: PAL.fog50, freisitz: PAL.fog50
};
export const CORE_FILL = PAL.graphite25;
export const CORE_HATCH = PAL.graphite50;

export function roomFill(kind: string | null | undefined): string {
  return (kind && ROOM_FILL[kind]) || PAL.white;
}
