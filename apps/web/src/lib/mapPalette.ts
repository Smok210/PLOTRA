import { PAL } from './palette.gen';

/**
 * Eine Farbquelle für alle Kartengrundlagen: die Mapbox-Grundkarte der 3D-Szene (vectorBasemap.ts, eingebauter Stil), die
 * Mapbox-Studio-Vorlage mapbox/plotra-terrain.style.json (Repo-Wurzel; ein Test prüft, dass sie dieselben Werte trägt) und
 * der 2D-Plan des Standort-Tools (LocationMap setzt die Werte als --map-* am Plan, A3-Blatt und Schichten lesen sie von dort).
 *
 * Farbe Stufe 4 (25.11.2026, Markenpalette): Land Frost 25 %, Wiese/Sport Fog 50 %, Parks/Wald Fog 75 %, Wasser French Gray
 * mit Steel als Uferlinie, Straßen und Gebäude weiß. Sunrise trägt nur das Grundstück. Gleiche Werte wie der gehostete
 * Studio-Stil (veröffentlicht 25.11.2026).
 */
export const MAP_PALETTE = {
  /** Grund */
  ground: PAL.frost25,
  /** Straßen und Wege */
  road: PAL.white,
  path: PAL.white,
  /** feine Kante unter den weißen Straßen im 2D-Plan (Mapbox braucht sie nicht: dort liegen keine Gebäude daneben) */
  roadEdge: PAL.fog50,
  /** Parks, Wald */
  green: PAL.fog75,
  /** Wiese, Sportplatz, Landwirtschaft */
  greenLight: PAL.fog50,
  /** sonstige Flächen: Bahn, Sand, Schule, Krankenhaus */
  area: PAL.fog10,
  rail: PAL.fog25,
  sand: PAL.fog10,
  /** Wasser: French Gray, dunkler als Grün */
  water: PAL.frenchgray100,
  /** Uferlinie im 2D-Plan, Flüsse als Linie */
  waterEdge: PAL.steel,
  /** Gebäude im 2D-Plan: weiß wie die Umgebungsgebäude der 3D-Szene, mit Haarlinie (Nutzerentscheid 19.11.) */
  building: PAL.white,
  buildingLine: PAL.fog75
} as const;