/**
 * Eine Farbquelle für alle Kartengrundlagen (19.11.2026): die Mapbox-Grundkarte der 3D-Szene (vectorBasemap.ts, eingebauter
 * Stil), die Mapbox-Studio-Vorlage mapbox/plotra-terrain.style.json (Repo-Wurzel; ein Test prüft, dass sie dieselben Werte
 * trägt) und der 2D-Plan des Standort-Tools (LocationMap setzt die Werte als --map-* am Plan, A3-Blatt und Schichten lesen
 * sie von dort).
 *
 * Redesign 25.11.2026 (Lovable, farblos): Graustufen – Siedlung/Wiese Frost #EEEEEE, Grün und Wald #DEDEDE, Wasser #D5D5D5
 * (dunkler als das Grün, damit es als Barriere lesbar bleibt), weiße Straßen und Gebäude. Farbe trägt nur das Grundstück.
 */
export const MAP_PALETTE = {
  /** Grund */
  ground: '#f4f4f4',
  /** Straßen und Wege */
  road: '#ffffff',
  path: '#ffffff',
  /** feine Kante unter den weißen Straßen im 2D-Plan (Mapbox braucht sie nicht: dort liegen keine Gebäude daneben) */
  roadEdge: '#dedede',
  /** Parks, Wald */
  green: '#dedede',
  /** Wiese, Sportplatz, Landwirtschaft */
  greenLight: '#eeeeee',
  /** sonstige Flächen: Bahn, Sand, Schule, Krankenhaus */
  area: '#f0f0f0',
  rail: '#f0f0f0',
  sand: '#f0f0f0',
  /** Wasser: mittleres Grau, dunkler als Grün */
  water: '#d5d5d5',
  /** Uferlinie im 2D-Plan, Flüsse als Linie */
  waterEdge: '#b8b8b8',
  /** Gebäude im 2D-Plan: weiß wie die Umgebungsgebäude der 3D-Szene, mit Haarlinie (Nutzerentscheid 19.11.) */
  building: '#ffffff',
  buildingLine: '#bdbdbd'
} as const;
