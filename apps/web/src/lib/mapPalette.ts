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
  /** Parks, Wald – Modellart „Karte“ (26.11.2026): eine halbe Stufe dunkler als Weave-Grün #C8D7CC */
  green: '#BFD0C4',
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

/**
 * Modellarten der 3D-Szene (Stufe 1, 26.11.2026): die Grundkarte als Modellplatte wie bei physischen Architekturmodellen.
 * Die Platte behält ihre Farben auch im Dunkelmodus (nur Himmel und Außenkarte werden dunkel). Stufe 2: Straßen vertieft
 * und Höhenschichten (scene/modelPlate.ts), weiche Eckverschattung (scene/sceneAO.ts).
 */
export type ModelStyle = 'map' | 'white' | 'wood' | 'concept' | 'illustrative' | 'minimal' | 'presentation';

/** Weißmodell: warmweiße Platte, Straßen eine Spur dunkler als Band, Grün und Wasser kaum abgesetzt */
export const MAP_PALETTE_WHITE: MapPalette = {
  ground: '#F7F7F5',
  road: '#ECECE8',
  path: '#ECECE8',
  roadEdge: '#E2E2DD',
  green: '#F0F0EC',
  greenLight: '#F0F0EC',
  area: '#F7F7F5',
  rail: '#F7F7F5',
  sand: '#F7F7F5',
  water: '#E6E8E6',
  waterEdge: '#D9DBD8',
  building: '#FFFFFF',
  buildingLine: '#E2E2DD'
};

/** Holzmodell: Platte aus Finnpappe, Straßen heller, Grün und Wasser als dunklere Pappe */
export const MAP_PALETTE_WOOD: MapPalette = {
  ground: '#E2D0AE',
  road: '#EADCC0',
  path: '#EADCC0',
  roadEdge: '#D6C29C',
  green: '#D9C59F',
  greenLight: '#D9C59F',
  area: '#E2D0AE',
  rail: '#E2D0AE',
  sand: '#E2D0AE',
  water: '#D2C6AE',
  waterEdge: '#C9B48D',
  building: '#E2C597',
  buildingLine: '#C9B48D'
};

/** Konzeptmodell: weiße Platte wie das Weißmodell, Straßen hellgraue Pappe (26.11.: deutlich heller als zuvor #B9BCB8) */
export const MAP_PALETTE_CONCEPT: MapPalette = {
  ...MAP_PALETTE_WHITE,
  road: '#DFE0DC',
  path: '#DFE0DC',
  roadEdge: '#CDCECA'
};

/** Illustrativ (27.11.2026): Papiergrund, Straßen heller als das Papier, Grün und Wasser als zarte Aquarelltöne */
export const MAP_PALETTE_ILLUSTRATIVE: MapPalette = {
  ground: '#F3ECDD',
  road: '#FBF7EE',
  path: '#FBF7EE',
  roadEdge: '#E4D9C3',
  green: '#DFE9CF',
  greenLight: '#E8EFDC',
  area: '#F3ECDD',
  rail: '#EDE5D4',
  sand: '#F1E7D2',
  water: '#D5E4EC',
  waterEdge: '#B9CCDA',
  building: '#FBF8F2',
  buildingLine: '#C9D3E2'
};

/** Minimal (27.11.2026): reines Weiß, nur die Straßenkanten als Haarlinie */
export const MAP_PALETTE_MINIMAL: MapPalette = {
  ground: '#FFFFFF',
  road: '#FFFFFF',
  path: '#FFFFFF',
  roadEdge: '#E2E2E2',
  green: '#FFFFFF',
  greenLight: '#FFFFFF',
  area: '#FFFFFF',
  rail: '#FFFFFF',
  sand: '#FFFFFF',
  water: '#F4F5F6',
  waterEdge: '#E2E4E6',
  building: '#FFFFFF',
  buildingLine: '#E2E2E2'
};

/** Präsentation (27.11.2026): neutrale hellgraue Platte, Straßen eine Stufe dunkler, Grün und Wasser kaum abgesetzt */
export const MAP_PALETTE_PRESENTATION: MapPalette = {
  ...MAP_PALETTE_WHITE,
  ground: '#F6F6F5',
  road: '#EAEAE8',
  path: '#EAEAE8',
  roadEdge: '#DADAD7',
  area: '#F6F6F5',
  rail: '#F6F6F5',
  sand: '#F6F6F5',
  green: '#EEF0EC',
  greenLight: '#EEF0EC'
};

/** Kartengrundlage zu Modellart und Farbmodus: „Karte“ folgt dem Farbmodus, die Modelle behalten ihre Platte */
export const mapPaletteFor = (style: ModelStyle, dark: boolean): MapPalette =>
  style === 'white'
    ? MAP_PALETTE_WHITE
    : style === 'wood'
      ? MAP_PALETTE_WOOD
      : style === 'concept'
        ? MAP_PALETTE_CONCEPT
        : style === 'illustrative'
          ? MAP_PALETTE_ILLUSTRATIVE
          : style === 'minimal'
            ? MAP_PALETTE_MINIMAL
            : style === 'presentation'
              ? MAP_PALETTE_PRESENTATION
              : mapPalette(dark);

/**
 * Grundkarte des Standort-Plans (Variante C, Nutzer 26.11.2026): zurückgenommen und fast neutral, damit Erreichbarkeit
 * (Petrol-Bänder), Wege und Ziele (Themenfarben) klar davor stehen. Nur der 2D-Plan; die 3D-Szene behält ihre Karte.
 */
export const MAP_PALETTE_SITE: MapPalette = {
  ground: '#F6F6F4',
  road: '#FFFFFF',
  path: '#FFFFFF',
  roadEdge: '#E4E4E0',
  green: '#E4EAE5',
  greenLight: '#ECEFEB',
  area: '#F6F6F4',
  rail: '#F6F6F4',
  sand: '#F6F6F4',
  water: '#DCE3E7',
  waterEdge: '#B9C3C8',
  building: '#EDEDEA',
  buildingLine: '#DADAD5'
};
export const MAP_PALETTE_SITE_DARK: MapPalette = {
  ground: '#141718',
  road: '#202527',
  path: '#202527',
  roadEdge: '#262B2D',
  green: '#1A221F',
  greenLight: '#171D1C',
  area: '#141718',
  rail: '#141718',
  sand: '#141718',
  water: '#141E24',
  waterEdge: '#24333C',
  building: '#1E2325',
  buildingLine: '#2B3134'
};
/** Standort-Plan zum Farbmodus */
export const siteMapPalette = (dark: boolean): MapPalette => (dark ? MAP_PALETTE_SITE_DARK : MAP_PALETTE_SITE);
