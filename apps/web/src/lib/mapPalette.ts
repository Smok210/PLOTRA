/**
 * Eine Farbquelle für alle Kartengrundlagen (19.11.2026): die Mapbox-Grundkarte der 3D-Szene (vectorBasemap.ts, eingebauter
 * Stil), die Mapbox-Studio-Vorlage mapbox/plotra-terrain.style.json (Repo-Wurzel; ein Test prüft, dass sie dieselben Werte
 * trägt) und der 2D-Plan des Standort-Tools (LocationMap setzt die Werte als --map-* am Plan, A3-Blatt und Schichten lesen
 * sie von dort).
 *
 * Bild wie Mapbox: kühler, leicht salbeigrüner Grund, weiße Straßen, Grün aus den Grün-Blau-Stufen, nichts Warmes.
 * Wasser blau (Nutzerentscheid 19.11.), klar vom Grün getrennt – im Plan ist Wasser eine Barriere, kein Park.
 */
export const MAP_PALETTE = {
  /** Grund (grey-100 mit Salbei) */
  ground: '#f1f6f4',
  /** Straßen und Wege */
  road: '#ffffff',
  path: '#ffffff',
  /** feine Kante unter den weißen Straßen im 2D-Plan (Mapbox braucht sie nicht: dort liegen keine Gebäude daneben) */
  roadEdge: '#d5dfdb',
  /** Parks, Wald (green-150) */
  green: '#d2e7e0',
  /** Wiese, Sportplatz, Landwirtschaft (green-100) */
  greenLight: '#e4f0ec',
  /** sonstige Flächen: Bahn, Sand, Schule, Krankenhaus (grey-150 mit Salbei) */
  area: '#e9f1ee',
  rail: '#e9f1ee',
  sand: '#e9f1ee',
  /** Wasser: helles, kühles Blau */
  water: '#c9dded',
  /** Uferlinie im 2D-Plan, Flüsse als Linie */
  waterEdge: '#93b6d3',
  /** Gebäude im 2D-Plan: weiß wie die Umgebungsgebäude der 3D-Szene, mit Haarlinie (Nutzerentscheid 19.11.) */
  building: '#ffffff',
  buildingLine: '#b4c3be',
  /** Grund, wenn die Gebäude ausgeblendet sind: etwas dunkler, damit die weißen Straßen die Blöcke klar schneiden */
  block: '#e1e9e6'
} as const;
