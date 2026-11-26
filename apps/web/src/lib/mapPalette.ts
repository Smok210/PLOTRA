import { PAL } from './palette.gen';

/**
 * Eine Farbquelle für alle Kartengrundlagen: die Mapbox-Grundkarte der 3D-Szene (vectorBasemap.ts, eingebauter Stil), die
 * Mapbox-Studio-Vorlage mapbox/plotra-terrain.style.json (Repo-Wurzel; ein Test prüft, dass sie dieselben Werte trägt) und
 * der 2D-Plan des Standort-Tools (LocationMap setzt die Werte als --map-* am Plan, A3-Blatt und Schichten lesen sie von dort).
 *
 * Farbe Stufe 5 (25.11.2026, Nutzer: „nicht bunt – nur eine Farbabstufung (grünlich) + Blau für Wasser“): Land, Siedlung,
 * Bahn und Sand Weave-Grün 25 % #F1F5F2, Wiese/Sport/Landwirtschaft 50 % #E4EBE6, Parks/Wald 100 % #C8D7CC, Wasser French Gray
 * mit Steel als Uferlinie, Straßen und Gebäude weiß. Sunrise trägt nur das Grundstück. Gleiche Werte wie der gehostete
 * Studio-Stil (veröffentlicht 25.11.2026).
 */
export const MAP_PALETTE = {
  /** Grund */
  ground: PAL.mapGreen25,
  /** Straßen und Wege */
  road: PAL.white,
  path: PAL.white,
  /** feine Kante unter den weißen Straßen im 2D-Plan (Mapbox braucht sie nicht: dort liegen keine Gebäude daneben) */
  roadEdge: PAL.mapGreen50,
  /** Parks, Wald */
  green: PAL.mapGreen,
  /** Wiese, Sportplatz, Landwirtschaft */
  greenLight: PAL.mapGreen50,
  /** sonstige Flächen: Bahn, Sand, Siedlung – wie der Grund */
  area: PAL.mapGreen25,
  rail: PAL.mapGreen25,
  sand: PAL.mapGreen25,
  /** Wasser: French Gray */
  water: PAL.frenchgray100,
  /** Uferlinie im 2D-Plan, Flüsse als Linie */
  waterEdge: PAL.steel,
  /** Gebäude im 2D-Plan: weiß wie die Umgebungsgebäude der 3D-Szene, mit Haarlinie (Nutzerentscheid 19.11.) */
  building: PAL.white,
  buildingLine: PAL.fog75
} as const;
/** Farbwerte einer Kartengrundlage (hell oder dunkel) */
export type MapPalette = { readonly [K in keyof typeof MAP_PALETTE]: string };

/**
 * Dunkle Grundkarte (Farbkonzept B „Ganz neutral, Petrol nur Zustand“, 26.11.2026): neutral, leicht kühl – wie die helle
 * Karte nur eine grünliche Stufe und Blau für Wasser. Grund, Siedlung, Bahn und Sand #161A1B, Wiese #1C2320, Parks/Wald
 * #22302A, Wasser #15212A mit Uferlinie #2B3D4A, Straßen und Wege #262C2E, Gebäude im 2D-Plan #2A3033 mit Haarlinie
 * #3A4245. Der gehostete Studio-Stil ist hell; im Dunkelmodus nutzt die 3D-Szene immer den eingebauten Stil mit diesen
 * Werten (Vorlage: mapbox/plotra-terrain-dark.style.json, ein Test hält sie gleich).
 */
export const MAP_PALETTE_DARK: MapPalette = {
  ground: '#161A1B',
  road: '#262C2E',
  path: '#262C2E',
  roadEdge: '#2C3335',
  green: '#22302A',
  greenLight: '#1C2320',
  area: '#161A1B',
  rail: '#161A1B',
  sand: '#161A1B',
  water: '#15212A',
  waterEdge: '#2B3D4A',
  building: '#2A3033',
  buildingLine: '#3A4245'
};

/** Kartengrundlage zum Farbmodus */
export const mapPalette = (dark: boolean): MapPalette => (dark ? MAP_PALETTE_DARK : MAP_PALETTE);
