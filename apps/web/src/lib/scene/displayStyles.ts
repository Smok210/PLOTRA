// Darstellungsarten nach Planimetric (27.11.2026): „Illustrativ“, „Minimal“ und „Präsentation“ als weitere Modellarten neben
// Karte, Weiß, Holz und Konzept. Sie überschreiben dieselben Szenenwerte wie MODEL_THEMES (SceneView.composeTheme), die
// Platte kommt aus mapPalette.ts (MAP_PALETTE_ILLUSTRATIVE …), die Eckverschattung aus sceneAO.aoIntensity. Keine eigene
// Nachbearbeitung: nur Farben, Kanten, Licht und Schatten – Bildschirm, PNG-Export und Berichtsblätter zeigen dasselbe.
import { PALN } from '../palette.gen';

/**
 * Illustrativ: weich und pastellig wie ein Aquarell – Papiergrund (Platte mit Papierkorn), cremefarbene Baukörper mit
 * zartem Terrakotta-Dach, farbige Kanten (Tintenblau statt Graphit), viel Himmelslicht (flache, helle Schattierung), leichte
 * Schatten und hellgrüne Bäume.
 */
export const ILLUSTRATIVE_THEME = {
  hemiScale: 1.45,
  shadowOpacity: 0.08,
  contactShadowOpacity: 0.06,
  slabShadowOpacity: 0.07,
  shadowColor: 0x4a5f86,
  skyTop: '#F4F1EA',
  horizon: '#F6F1E6',
  background: 0xf6f1e6,
  terrain: 0xf3ecdd,
  terrainSide: 0xe9dfca,
  context: 0xfbf8f2,
  contextEdge: 0x8aa0c0,
  contextEdgeOpacity: 0.55,
  outdoorPaved: 0xf8f3e8,
  outdoorGreen: 0xdfe9cf,
  park: 0xdfe9cf,
  parkLine: 0xc5d6b0,
  planWall: '#FFF4E2',
  planRoof: '#F4D6C4',
  planEdgeScale: 1,
  planLine: 0x3f5f8f,
  tree: 0xbcd6a8,
  trunk: 0xb9a888,
  trees: true
};

/**
 * Minimal: nur die Baukörper – Weiß auf Weiß mit dünnen dunklen Kanten, Umgebung weiß mit feiner Kontur, keine Bäume,
 * keine Schatten, keine Eckverschattung, kein Papierkorn.
 */
export const MINIMAL_THEME = {
  hemiScale: 1.5,
  shadowOpacity: 0,
  contactShadowOpacity: 0,
  slabShadowOpacity: 0,
  shadowColor: PALN.graphite100,
  skyTop: '#FFFFFF',
  horizon: '#FFFFFF',
  background: 0xffffff,
  terrain: 0xffffff,
  terrainSide: 0xf4f4f4,
  context: 0xffffff,
  contextEdge: PALN.graphite75,
  contextEdgeOpacity: 0.45,
  outdoorPaved: 0xfafafa,
  outdoorGreen: 0xffffff,
  park: 0xffffff,
  parkLine: 0xe4e4e4,
  planWall: '#FFFFFF',
  planRoof: '#FFFFFF',
  planEdgeScale: 1.1,
  planLine: PALN.graphite100,
  tree: 0xffffff,
  trunk: 0xffffff,
  trees: false
};

/**
 * Präsentation (Wettbewerbsblatt): Weißmodell mit klaren dunklen Kanten, kräftige Eckverschattung (GTAO wie bei den
 * Modellen), weiche, etwas deutlichere Schatten, neutraler hellgrauer Himmel, Umgebung weiß mit zarter Kontur.
 */
export const PRESENTATION_THEME = {
  hemiScale: 1.1,
  shadowOpacity: 0.17,
  contactShadowOpacity: 0.13,
  slabShadowOpacity: 0.12,
  shadowColor: PALN.graphite100,
  skyTop: '#E9EBEC',
  horizon: '#F6F6F5',
  background: 0xf6f6f5,
  terrain: 0xf6f6f5,
  terrainSide: 0xe8e9e7,
  context: 0xffffff,
  contextEdge: PALN.graphite25,
  contextEdgeOpacity: 0.6,
  outdoorPaved: 0xededea,
  outdoorGreen: 0xeef0ec,
  park: 0xeef0ec,
  parkLine: 0xdcdedb,
  planWall: '#FFFFFF',
  planRoof: '#FFFFFF',
  planEdgeScale: 1.25,
  planLine: PALN.graphite100,
  tree: 0xe6e8e3,
  trunk: 0xc8cbcc,
  trees: true
};

/** Farbproben der Auswahlzeilen (ViewToolbar) */
export const DISPLAY_SWATCHES = {
  illustrative: ['#FFF4E2', '#F4D6C4', '#3F5F8F'],
  minimal: ['#FFFFFF', '#FFFFFF', '#22292B'],
  presentation: ['#FFFFFF', '#E9EBEC', '#22292B']
} as const;
