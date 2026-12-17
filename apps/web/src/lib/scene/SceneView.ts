// Three.js-Szene des Arbeitsbereichs. Koordinaten: lokal (x Ost, y Nord, z oben) → three (x, z, −y).
import * as THREE from 'three';
import polygonClipping from 'polygon-clipping';
import { GoogleTiles, clipLikeTiles, type ClipAreas, type PhotorealSource } from './googleTiles';
import { GROUND_CLASS_COLORS, renderGroundClassMap } from './vectorBasemap';
import { baseHeight, drape, type HeightFn } from './relief';
import { contourStep, contourUniforms, installContours, nearestContour } from './contours';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { groundParkingLayout, plannedGarageLevels } from '../workspace/parkingLayout';
import { parkingLayout } from '@plotra/engine/parking';
import { Line2 } from 'three/examples/jsm/lines/Line2.js';
import { LineGeometry } from 'three/examples/jsm/lines/LineGeometry.js';
import { LineMaterial } from 'three/examples/jsm/lines/LineMaterial.js';
import { LineSegments2 } from 'three/examples/jsm/lines/LineSegments2.js';
import { LineSegmentsGeometry } from 'three/examples/jsm/lines/LineSegmentsGeometry.js';
import type { BuildingFunction, BuildingObject, ContextBuildingNormalized, ContextTreeNormalized, PlotraObject, MeshData, Point2 } from '../types';
import { buildingDetailOf } from '../types';
import { scenarioTrees, type PlacedTree } from '../workspace/vegetation';
import { outdoorPlans, type OutdoorPoly } from '../workspace/outdoor';
import { blockPolygon, footprintDepths, footprintPolygon, offsetPolyline, polylineToPolygon, rotationToRad, isClockwise, transformPoints } from '../util/geo';
import { formatNumber } from '../util/math';
import { roofCaps, roofGeometry } from './roofs';
import { POLYGON_ROOF_OVERHANG, initSkeletonRoofs, polygonRoofGeometry } from './skeletonRoof';
import { unitSunColor, unitSunKey } from '../workspace/unitSun';
import { crossesBox, cutToBox } from './cutToBox';
import { stackParts } from '@plotra/engine/stack';
import { fanMatches } from '@plotra/engine/fan';
import { staffelFanBuilding } from '@plotra/engine/staffel';
import { buildingHeight } from '../workspace/statistics';
import { boxCount, dropSeamSegments, meshOutline } from './unitOutline';
import { pointInRing, type Ring } from '../workspace/floorPlan';
import { FACADE_LINES, FACADE_OUTLINE, FACADE_WARN, cleanOutline, facesOf, volumeFaces, type FacadeMeshes } from './facade3d';
import { matOf } from './facadeDesign';
import { maskLegend } from './renderMask';
import { PartLegend, outlineSource, partOfFacadeMat, patternOf, type PartEntry, type PartMapInput } from './renderParts';
import { bodyPartMaterial, exactColour, patternMaterial } from './renderPartsGl';
import { SceneAO, aoIntensity, aoRadius } from './sceneAO';
import { ballTreeDims, ballTreeGeometry, ensureGrainAxis, spongeCrownGeometry, treeShapeFor, withWoodGrain, type TreeShape } from './modelMaterial';

import { heightClassColor } from '../workspace/heightClasses';
import { PAL, PALN, palA } from '../palette.gen';
import { ExplodeView } from './explodeView';
import { buildingStoreyLevels, type StoreyLevels } from './explode';
import { captureInterior, type InteriorShot } from './interiorCapture';
import { buildStreetFurniture, type StreetItem } from './streetFurniture';
import type { InteriorTarget } from './interiorScene';
import { ILLUSTRATIVE_THEME, MINIMAL_THEME, PRESENTATION_THEME } from './displayStyles';
import type { ModelStyle } from '../mapPalette';
import { cadScale, isCadOverlay } from '../cad/cadOverlay';
import { isModelOverlay, loadModel, loadedModel, modelEdges, modelScale, type LoadedModel } from './modelImport';
export const COLORS = {
  // Stufe 5 (25.11.2026): Himmel ruhig Weave-Grün 25 % → Weiß, Gelände Weave-Grün 25 %, Sockel 50 %, Auswahl Indigo
  background: PALN.mapGreen25,
  terrain: PALN.mapGreen25,
  terrainSide: PALN.mapGreen50, // Sockelseiten Weave-Grün 50 % (Arbeitsmodell)
  building: PALN.white,
  // Umgebungsgebäude weiß wie die eigenen (Nutzer 11.11.2026); Abgrenzung über die dunklere Kontur (contextEdge)
  context: PALN.white,
  // Auswahl (22.11.2026, Farbsystem Lavendel): gewählter Entwurf flächig Lavendel 200, Dach Lavendel 100, Kante Violett 500
  selected: PALN.white,
  hovered: PALN.frost25,
  selectedHovered: PALN.frost25,
  invalid: PALN.graphite100, // Fehler: Graphite (Orange gehört den Wohnungen)
  edge: PALN.graphite75,
  /**
   * contour lines of the context buildings at device-pixel resolution: ≈ 3 device px
   * (1.5 CSS px) wide incl. anti-aliasing, core 172 on facades of 195–200 → #adacab as 1 px fat line (1-device-px lines were too
   * thin/pale, #8f8d8a at 1.2 px too dark – user review)
   */
  // Nutzer 11.11.2026: Konturen der Umgebung dunkler (Referenz) – vorher #c9cecb
  contextEdge: PALN.fog75, // grey-400 (17.11.: Grau aus Dunkelgrün statt neutralem Grau)
  /** selected context building: blue contour only, the volume keeps its colour */
  contextSelectedEdge: PALN.graphite100, // Auswahl Graphite (Stufe 5)
  /** hovered context building contour: a clear lilac (Nutzer 11.11.2026: das bisherige #eeeeee war zu hell) */
  contextHoverEdge: PALN.fog150, // Mouseover: derselbe Grünstich wie die ruhende Kontur (fog75), zwei Stufen dunkler; Auswahl Graphite
  generative: PALN.parcel100, // Stufe 5: Zone/Grundstück Lavendel (Nutzer 25.11.)
  /** generative zone fill: #b8b8b8 at 20 % opacity over the ground */
  generativeFill: PALN.parcel25,
  statistics: PALN.graphite75,
  siteBoundary: PALN.parcel100,
  /** Grundstücksfläche und Kontur des angewählten Grundstücks bzw. der Zone (sceneTheme) */
  siteFill: PALN.petrol10 as number,
  siteSelected: PALN.siteSelect as number,
  /**
   * Abstandsflächen (Nutzer 17.11.2026: hoben sich in Violett kaum vom Grundstück ab, dessen Grenze und Zonen ebenfalls violett
   * sind); 18.11.2026 statt Gelborange dunkelgrüne Schraffur (Variante B), Bestand grau. Siehe SETBACK_STYLE.
   */
  setback: PALN.sage800, // Nutzer 18.11.2026: dunkle Schraffur (Lageplan-Konvention); Datenfarben 02.12.2026: Salbei 800
  setbackLine: PALN.sage800,
  setbackExisting: PALN.graphite25,
  parking: PALN.fog75,
  /** ground parking surface */
  asphalt: PALN.graphite25,
  road: PALN.graphite75,
  /**
   * Grünräume in PLOTRA-Farben (Nutzer 21.11.2026: die warmen Gelbgrüns wirkten fremd): dieselben Stufen wie die Karte
   * (mapPalette: Parks green-150, Wege weiß) – Park und Rasen der Außenanlagen green-150, Parkkante green-300,
   * Wegebelag weiß wie die Wege der Grundkarte; die Bäume (green-200) heben sich durch ihre Schattierung ab.
   */
  park: PALN.fog50,
  outdoorGreen: PALN.fog50,
  outdoorPaved: PALN.white,
  parkLine: PALN.fog75,
  /** Fang- und Ausrichtungshilfen: ein UI-Zustand, also Violett (17.11.; vorher Rot, das nur für Fehler steht) */
  guide: PALN.graphite100,
  /**
   * Bäume (Designsystem D, 17.11.2026): Salbei-hell statt des kräftigeren Mint – Bäume sind Bestand und Landschaft, sie
   * sollen hinter dem Geplanten zurücktreten; Stamm im kühlen Grau statt Braun (kein dritter Farbton)
   */
  tree: PALN.mapGreen, // Baumkronen Weave-Grün; Schattenseite über das Licht
  trunk: PALN.graphite50
};

/**
 * Farbmodus der Szene (Farbkonzept B „Ganz neutral, Petrol nur Zustand“, 26.11.2026). Geplante Baukörper bleiben in beiden
 * Modi weiß mit Graphitkanten; Petrol trägt nur den Zustand (Auswahlumriss). Im Dunkelmodus: Himmel und Gelände im
 * Grundton der dunklen Karte (MAP_PALETTE_DARK.ground #161A1B), Umgebungsgebäude hellgrau statt weiß – so bleibt das Geplante
 * das Hellste im Bild –, Konturen dunkler als ihre Flächen, Bäume ein gedämpftes Grün, Schatten schwarz und kräftiger
 * (auf dunklem Grund trägt ein 16-%-Graphitschatten nicht). setTheme() schreibt diese Werte in COLORS / sceneTheme und baut
 * die betroffenen Objekte neu.
 */
const PETROL = 0x3e7c80;
/**
 * Ahorn #E2C597 als Lambert-Grundfarbe: Himmel und Sonne heben eine Dachfläche ≈ 1,35× (linear) – mit #E2C597 selbst lag die
 * Draufsicht bei #FFE1AD (zu gelb). #C5AB84 zeigt oben ≈ #E2C597, Sonnen- und Schattenseite dunkler (gemessen 26.11.2026).
 * Umgebung: zusätzlich ÷1,05 (contextMaterial hebt seine Farbe um 5 %).
 */
const MAPLE_LIT = '#C5AB84';
const MAPLE_LIT_CONTEXT = 0xc1a781;
const SCENE_LIGHT = {
  dark: false,
  /** Himmel oben (Verlauf zum Horizont in der Bodenfarbe) */
  skyTop: PAL.white,
  /** Horizont / Grund jenseits der Karte */
  horizon: PAL.mapGreen25,
  background: PALN.mapGreen25,
  terrain: PALN.mapGreen25,
  terrainSide: PALN.mapGreen50,
  context: PALN.white,
  contextEdge: PALN.fog75,
  contextSelectedEdge: PETROL,
  contextHoverEdge: PALN.fog150,
  tree: PALN.mapGreen,
  trunk: PALN.graphite50,
  /** Außenanlagen und Freiflächen auf der Karte: Wege wie die Straßen der Karte, Grün wie ihre Parks */
  outdoorPaved: PALN.white,
  outdoorGreen: PALN.fog50,
  park: PALN.fog50,
  parkLine: PALN.fog75,
  asphalt: PALN.graphite25,
  /** Grundstück und generative Zone (Nutzer 26.11.: Petrol, angewählt Blau) */
  siteBoundary: PALN.petrol100,
  generative: PALN.petrol100,
  siteFill: PALN.petrol10,
  siteSelected: PALN.siteSelect,
  /** Auswahlumriss der Baukörper: Petrol (Zustand), Überfahren Graphite 50 */
  lineSel: PETROL,
  lineSelHov: PETROL,
  lineHov: PALN.graphite50,
  /** Schlagschatten auf der Karte, Kontaktschatten, weicher Schatten unter dem Geländeblock */
  shadowColor: PALN.graphite100,
  shadowOpacity: 0.16,
  contactShadowOpacity: 0.12,
  slabShadowOpacity: 0.13,
  /**
   * Geplante Baukörper (Modellart „Karte“, 26.11.2026): Ahorn statt Weiß – Wand und Dach derselbe Holzton, die Seiten werden
   * allein durch das Licht dunkler (Lambert wie die übrigen Baukörper). Auswahl behält das Volumen, Zustand trägt der Umriss.
   */
  planWall: MAPLE_LIT as string,
  planRoof: MAPLE_LIT as string,
  /** Faktor auf die Deckkraft der ruhenden Linien der geplanten Baukörper (LINE_STYLES) */
  planEdgeScale: 1,
  /** Geschoss-, Abschnitts- und Wohnungslinien der geplanten Baukörper (Konzeptmodell: aus, Nutzer 26.11.) */
  planDetailLines: true as boolean,
  /** Kantenfarbe der geplanten Baukörper (Karte: Neubau Ahorn → dunkles Holz statt Graphit, Nutzer 26.11.) */
  planLine: 0x6b5232 as number,
  /** Deckkraft der ruhenden Kontur der Umgebungsgebäude (0: keine Kanten, die Form kommt aus dem Licht) */
  contextEdgeOpacity: 1,
  /** Faktor auf das Himmelslicht (Studiolicht der Modelle) */
  hemiScale: 1,
  /** Bäume zeigen (Darstellung „Minimal“: nur die Baukörper) */
  trees: true as boolean
};
const SCENE_DARK: typeof SCENE_LIGHT = {
  dark: true,
  skyTop: '#252C2E',
  horizon: '#161A1B',
  background: 0x161a1b,
  terrain: 0x161a1b,
  terrainSide: 0x2a3033,
  context: 0x868d90,
  contextEdge: 0x5f6669,
  contextSelectedEdge: PETROL, // auch im Dunkeln das kräftige Petrol: die Konturen liegen auf weißen bzw. grauen Fassaden
  contextHoverEdge: 0xc8cbcc,
  tree: 0x5e7a68,
  trunk: 0x5f6669,
  outdoorPaved: 0x2c3335,
  outdoorGreen: 0x2a3a31,
  park: 0x2a3a31,
  parkLine: 0x3e5046,
  asphalt: 0x3a4245,
  // Petrol und Blau eine Stufe heller, damit sie auf dem dunklen Grund stehen
  siteBoundary: 0x7fb8ba,
  generative: 0x7fb8ba,
  siteFill: 0x1c2d2f,
  siteSelected: 0x6ea0e8,
  lineSel: PETROL, // auch im Dunkeln das kräftige Petrol: die Konturen liegen auf weißen bzw. grauen Fassaden
  lineSelHov: PETROL, // auch im Dunkeln das kräftige Petrol: die Konturen liegen auf weißen bzw. grauen Fassaden
  lineHov: PALN.graphite50,
  shadowColor: 0x000000,
  shadowOpacity: 0.34,
  contactShadowOpacity: 0.3,
  slabShadowOpacity: 0.4,
  planWall: MAPLE_LIT,
  planRoof: MAPLE_LIT,
  planEdgeScale: 1,
  /** Geschoss-, Abschnitts- und Wohnungslinien der geplanten Baukörper (Konzeptmodell: aus, Nutzer 26.11.) */
  planDetailLines: true as boolean,
  /** Kantenfarbe der geplanten Baukörper (Karte: Neubau Ahorn → dunkles Holz statt Graphit, Nutzer 26.11.) */
  planLine: 0x6b5232 as number,
  contextEdgeOpacity: 1,
  hemiScale: 1,
  trees: true as boolean
};

/**
 * Modellart der Szene (Stufe 1, 26.11.2026): Farben, Platte und Licht wie bei physischen Architekturmodellen. „Karte“ ist das
 * heutige Bild (hell/dunkel), die Modelle legen ihre Werte über den hellen Stand – die Platte samt Gebäuden bleibt auch im
 * Dunkelmodus ein helles Modell, nur Himmel und Umgebung werden dunkel (wie Fotos weißer Modelle auf Schwarz).
 * Farbmodi (Nutzung, Wohnungsgrößen, Höhen) färben die geplanten Baukörper weiterhin darüber.
 */
export type { ModelStyle };
export type ModelTrees = 'natural' | 'white';
type SceneTheme = typeof SCENE_LIGHT;
/** Studiolicht der Modelle: etwas mehr Himmelslicht, weichere Schatten */
const STUDIO: Partial<SceneTheme> = { hemiScale: 1.15, shadowOpacity: 0.11, contactShadowOpacity: 0.09, slabShadowOpacity: 0.1, shadowColor: PALN.graphite100 };
/** Naturholz der Bäume (Weiß- und Holzmodell) und weiße Bäume (Weißmodell, Option „Bäume: Weiß“) */
const TREE_NATURAL = { tree: 0xe4d2a6, trunk: 0xcdb78a };
const TREE_WHITE = { tree: 0xf2f2ee, trunk: 0xe2e2dd };
const MODEL_THEMES: Record<Exclude<ModelStyle, 'map'>, Partial<SceneTheme>> = {
  white: {
    ...STUDIO,
    skyTop: '#EFEFEC',
    horizon: '#F7F7F5',
    background: 0xf7f7f5,
    terrain: 0xf7f7f5,
    terrainSide: 0xf2f2ee,
    context: 0xffffff,
    contextEdgeOpacity: 0,
    outdoorPaved: 0xecece8,
    outdoorGreen: 0xf0f0ec,
    park: 0xf0f0ec,
    parkLine: 0xe2e2dd,
    planWall: '#FFFFFF',
    planRoof: '#FFFFFF',
    planEdgeScale: 0.5,
    planLine: PALN.graphite100,
    ...TREE_NATURAL
  },
  wood: {
    ...STUDIO,
    skyTop: '#F8F6F1',
    horizon: '#F4F1EB',
    background: 0xf4f1eb,
    terrain: 0xe2d0ae,
    terrainSide: 0xd8c4a0,
    context: MAPLE_LIT_CONTEXT,
    contextEdgeOpacity: 0,
    outdoorPaved: 0xeadcc0,
    outdoorGreen: 0xd9c59f,
    park: 0xd9c59f,
    parkLine: 0xc9b48d,
    planWall: '#FFFFFF',
    planRoof: '#FFFFFF',
    planEdgeScale: 0.7,
    planLine: PALN.graphite100,
    ...TREE_NATURAL
  },
  concept: {
    ...STUDIO,
    skyTop: '#EFEFEC',
    horizon: '#F7F7F5',
    background: 0xf7f7f5,
    terrain: 0xf7f7f5,
    terrainSide: 0xf2f2ee,
    context: 0xffffff,
    contextEdgeOpacity: 0,
    outdoorPaved: 0xdfe0dc,
    outdoorGreen: 0xf0f0ec,
    park: 0xf0f0ec,
    parkLine: 0xe2e2dd,
    planWall: '#FFFFFF',
    planRoof: '#FFFFFF',
    planEdgeScale: 0.8,
    planDetailLines: false,
    planLine: PALN.graphite100,
    tree: 0x4f6b5a,
    trunk: 0x5f6669
  },
  // Darstellungsarten nach Planimetric (displayStyles.ts)
  illustrative: { ...STUDIO, ...ILLUSTRATIVE_THEME },
  minimal: { ...STUDIO, ...MINIMAL_THEME },
  presentation: { ...STUDIO, ...PRESENTATION_THEME }
};
/** Modelle im Dunkelmodus: nur Himmel und Grund jenseits der Platte dunkel */
const MODEL_DARK_SKY: Partial<SceneTheme> = { dark: true, skyTop: '#16191A', horizon: '#111314', background: 0x111314 };
/** Karte (hell): Bäume gedämpftes Blaugrün statt Weave-Grün (26.11.2026) */
const MAP_LIGHT: Partial<SceneTheme> = { tree: 0x6f8c84, trunk: 0x5f6669 };

/** gewählte Modellart (modulweit wie sceneTheme; setModelStyle) */
const modelState: { style: ModelStyle; trees: ModelTrees; detail: boolean } = { style: 'map', trees: 'natural', detail: false };

/** Szenenfarben aus Farbmodus × Modellart */
function composeTheme(dark: boolean, style: ModelStyle, trees: ModelTrees): SceneTheme {
  const t: SceneTheme =
    style === 'map'
      ? { ...(dark ? SCENE_DARK : SCENE_LIGHT), ...(dark ? {} : MAP_LIGHT) }
      : { ...SCENE_LIGHT, ...MODEL_THEMES[style], ...(style === 'white' && trees === 'white' ? TREE_WHITE : style === 'presentation' ? (trees === 'white' ? TREE_WHITE : TREE_NATURAL) : {}), ...(dark ? MODEL_DARK_SKY : {}) };
  // Auswahl ohne eigene Farbe (Nutzer 26.11.: Petrol passt nicht zu jedem Material): Kantenfarbe des Baukörpers, kräftigerer Strich
  t.lineSel = t.lineSelHov = t.lineHov = t.planLine;
  // Bestandsgebäude: neutrale Grautöne in drei Stufen (ruhend fog75 → Mouseover fog150 → Auswahl Graphite); im Dunkeln hell
  // (Mouseover #C8CBCC, Auswahl #E6E8E8 – vorher beide gleich)
  t.contextSelectedEdge = dark && style === 'map' ? 0xe6e8e8 : PALN.graphite100;
  return t;
}

/** wirksame Szenenfarben (veränderlich: setTheme, setModelStyle) */
export const sceneTheme = { ...SCENE_LIGHT };
/** Farbmodus (mit der gewählten Modellart) in sceneTheme und die betroffenen COLORS-Einträge schreiben */
function applySceneTheme(dark: boolean) {
  const t = composeTheme(dark, modelState.style, modelState.trees);
  Object.assign(sceneTheme, t);
  COLORS.background = t.background;
  COLORS.terrain = t.terrain;
  COLORS.terrainSide = t.terrainSide;
  COLORS.context = t.context;
  COLORS.contextEdge = t.contextEdge;
  COLORS.contextSelectedEdge = t.contextSelectedEdge;
  COLORS.contextHoverEdge = t.contextHoverEdge;
  COLORS.tree = t.tree;
  COLORS.trunk = t.trunk;
  COLORS.outdoorPaved = t.outdoorPaved;
  COLORS.outdoorGreen = t.outdoorGreen;
  COLORS.park = t.park;
  COLORS.parkLine = t.parkLine;
  COLORS.asphalt = t.asphalt;
  COLORS.siteBoundary = t.siteBoundary;
  COLORS.generative = t.generative;
  COLORS.generativeFill = t.siteFill;
  COLORS.siteFill = t.siteFill;
  COLORS.siteSelected = t.siteSelected;
}
applySceneTheme(false);

export type ColorBy = 'none' | 'function' | 'unit' | 'heights' | 'unitSun';
export type ViewMode = '3d' | '2d';

/**
 * Licht (Nutzer 11.11.2026: Dach am hellsten, Lichtseite zweithellste, Schattenseite am dunkelsten): viel Himmelslicht
 * von oben, wenig Sonne – so bleibt die Abstufung auch bei weißen Gebäuden sichtbar. Vorher (Umgebung 0,4π, Himmel
 * 0,7π, Sonne 0,6π) übersteuerte die Lichtseite wie das Dach.
 */
const SUN_INTENSITY = 0.7 * Math.PI;
const AMBIENT_INTENSITY = 0.16 * Math.PI;
const HEMI_INTENSITY = 0.7 * Math.PI;
/** Deckkraft der blassen Karte außerhalb des Projektbereichs (beim Reinzoomen auf 0 ausgeblendet) */
const SURROUND_OPACITY = 0.5;
/** parcel colours from the UI palette: boundaries grey-500, hover green-300, selection green-400 (generative zone tone) */
const PARCEL_LINE = PALN.graphite50;
const PARCEL_HOVER = PALN.parcel25;
const PARCEL_SELECTED = PALN.siteSelect;
/** Festsetzungen nach Planzeichenverordnung: Baugrenze blau, Baulinie rot, Geltungsbereich dunkel, Straßenbegrenzung grün */
const FEST_BOUNDARY = PALN.blue800;
const FEST_LINE = PALN.fehler;
const FEST_SCOPE = PALN.graphite100;
const FEST_STREET = PALN.sage600;
const FEST_ZONE = PALN.graphite75;
/** staircase cores in the colour modes – very light grey instead of rgb(240) (user request) */
export const STAIRCASE_COLOR = PAL.graphite25;
/** Laubengang (Galerie): Erschließungsfläche, heller als der Kern, nicht als Wohnung gefärbt */
export const GALLERY_COLOR = PAL.fog25;
/*
 * Farbe der geplanten Baukörper je Modellart (sceneTheme.planWall/planRoof: Karte Ahorn, Modelle weiß). Die Auswahl behält das
 * Volumen; den Zustand trägt der Umriss (sceneTheme.lineSel, Petrol).
 */
const planWall = () => sceneTheme.planWall;
/** Brauner Linienton der Karte (zum Ahorn der Baukörper) */
const MAP_PLAN_LINE = 0x6b5232;
/**
 * Linienfarbe eines Baukörpers: weiße Gebäude bekommen in der Karte Petrol statt des braunen Tons, der zum Holz gehört
 * (Nutzer 12.12.2026); die Modellarten behalten ihre Linienfarbe.
 */
/** Auswahlkontur: weiße Gebäude tragen Petrol schon als Kontur – ihre Auswahl ist blau (Nutzer 12.12.2026) */
const selLineOf = (grp: THREE.Object3D): number => (grp.userData.plainWhite && sceneTheme.planLine === MAP_PLAN_LINE ? PALN.blue800 : sceneTheme.lineSel);
/**
 * Mouseover-Kontur: weiße Gebäude bleiben in ihrem Petrol und bekommen nur den kräftigeren Strich – sonst sprang die Kontur beim
 * Überfahren auf den braunen Ton der Holzgebäude (Nutzer 12.12.2026). Drei Zustände: Petrol fein → Petrol kräftig → Blau kräftig.
 */
const hovLineOf = (grp: THREE.Object3D): number => (grp.userData.plainWhite && sceneTheme.planLine === MAP_PLAN_LINE ? PALN.petrol100 : sceneTheme.lineHov);
const planLineOf = (grp: THREE.Object3D): number => (grp.userData.plainWhite && sceneTheme.planLine === MAP_PLAN_LINE ? PALN.petrol100 : sceneTheme.planLine);
const planRoof = () => sceneTheme.planRoof;
const SEL_CORE = PAL.fog50; // Treppenhaus der Auswahl: Frost soft (Redesign 25.11.)
const SHADOW_MAP = 4096;
/**
 * Linien der Baukörper und Fassaden: kleiner Abstand zur Kamera hin gegen Z-Flimmern. Seit die Wandschicht ihre Kanten
 * selbst auf der Außenseite zeichnet (26.11.), genügen 20 cm (Attikakante bleibt sichtbar); 0,6 m ließ Linien an Ecken und Vorsprüngen durch
 * davorliegende Flächen scheinen und sich überschneiden.
 */
const LINE_DEPTH_BIAS_M = 0.2;

/** NN height-label pill styles per source ("Höhen" display mode) – brand violet for buildings, green for terrain */
type HeightLabelVariant = 'building' | 'section' | 'terrain' | 'context';
const HEIGHT_LABEL_STYLES: Record<HeightLabelVariant, { bg: string; border: string; text: string }> = {
  building: { bg: PAL.white, border: PAL.graphite100, text: PAL.graphite100 },
  section: { bg: PAL.white, border: PAL.fog100, text: PAL.graphite100 },
  terrain: { bg: PAL.frost50, border: PAL.fog75, text: PAL.graphite100 },
  context: { bg: PAL.fog10, border: PAL.fog50, text: PAL.graphite75 }
};

/** line styles: edge & detail edge 1.5 px @ 0.12, block division 1.5 px @ 0.3, unit division 1 px @ 0.18 */
type LineStyleKey = 'edge' | 'detailEdge' | 'blockDivision' | 'unitDivision';
const LINE_STYLES: Record<LineStyleKey, { width: number; opacity: number }> = {
  // Stufe 5 (Nutzer 25.11.): Geschosslinien verschwanden beim Hineinzoomen (Ursache: Verdeckung durch die Wandschicht, siehe
  // towardCamera); Deckkraft leicht angehoben, Bildschirmbreite bleibt konstant.
  // 26.11.: feiner (von weitem wirkten die Kanten sehr dick); beim Herauszoomen zusätzlich dünner (LINE_ZOOM)
  edge: { width: 1, opacity: 0.55 },
  detailEdge: { width: 0.8, opacity: 0.3 },
  blockDivision: { width: 1, opacity: 0.45 },
  unitDivision: { width: 0.75, opacity: 0.25 }
};
interface LineDataLike {
  properties?: { type?: string; blockIndex?: number };
  shared?: boolean;
  polylines?: number[][];
}
/** apartment-size palette (Studio, 1-bed, 2-bed, 3-bed, 4-bed; unknown/Generic) */
export const DEFAULT_UNIT_TYPE_ORDER = ['Studio', '1-bed', '2-bed', '3-bed', '4-bed'];
// apartment-size ramp (yellow → green → petrol: Studio #fafa6e, 1bd #95dd7d,
// 2bd #3fb58f, 3bd #008d8c, 4bd #1c6373), slightly adapted: the studio yellow is a little deeper so it reads on the light
// ground and roofs, the 3-bed teal a touch lighter so it stays apart from the 4-bed petrol in the shade
/**
 * Darstellung der Abstandsflächen (setSetbackAreas) – eine Quelle für Szene und Legende (lib/workspace/legends.ts).
 * Nutzer 18.11.2026 (Variante B): frei = dunkelgrüne Schraffur mit durchgezogener Kante, Bestand (Umgebungsgebäude) graue
 * Schraffur mit gestrichelter Kante, Konflikt (außerhalb des Grundstücks oder überlappend) rot flächig und kräftiger.
 * `hatch`: Deckkraft der Schraffurlinien, `fillOpacity`: Hauch der Fläche darunter.
 */
export const SETBACK_STYLE = {
  free: { fill: COLORS.setback, line: COLORS.setbackLine, fillOpacity: 0.06, hatch: 0.45, lineOpacity: 0.9, lineWidth: 1.2, dashed: true },
  existing: { fill: COLORS.setbackExisting, line: COLORS.setbackExisting, fillOpacity: 0, hatch: 0.5, lineOpacity: 0.8, lineWidth: 1, dashed: true },
  conflict: { fill: PALN.orange500, line: PALN.orange500, fillOpacity: 0.22, hatch: 0, lineOpacity: 0.95, lineWidth: 2, dashed: false },
  /** Hinweis, kein Verstoß (Nutzer 20.11.2026): Fläche reicht über die Straßenmitte – ocker schraffiert, gestrichelt */
  street: { fill: PALN.graphite75, line: PALN.graphite75, fillOpacity: 0.08, hatch: 0.55, lineOpacity: 0.95, lineWidth: 1.4, dashed: true },
  /** Nutzer 17.12.2026: der Teil jenseits der Straßenmitte flächig markiert, die Straßenmitte als Linie – die Überlagerung wird sichtbar */
  streetPart: { fill: PALN.indigo100, line: PALN.indigo100, fillOpacity: 0.32, hatch: 0, lineOpacity: 1, lineWidth: 1.8, dashed: false },
  streetMiddle: { fill: PALN.indigo100, line: PALN.indigo100, fillOpacity: 0, hatch: 0, lineOpacity: 0.95, lineWidth: 1.8, dashed: true }
} as const;

/** Schraffur der Abstandsflächen: Linien „/“ im Abstand von HATCH_M Metern (UV der ShapeGeometry = Weltmeter) */
const HATCH_M = 1.5;
const hatchTextures = new Map<string, THREE.Texture>();
function hatchTexture(color: number, lineAlpha: number, fillAlpha: number): THREE.Texture | null {
  if (typeof document === 'undefined') return null;
  const key = `${color}:${lineAlpha}:${fillAlpha}`;
  const hit = hatchTextures.get(key);
  if (hit) return hit;
  const n = 64;
  const c = document.createElement('canvas');
  c.width = c.height = n;
  const ctx = c.getContext('2d');
  if (!ctx) return null;
  const r = (color >> 16) & 255, g = (color >> 8) & 255, b = color & 255;
  if (fillAlpha > 0) {
    ctx.fillStyle = `rgba(${r},${g},${b},${fillAlpha})`;
    ctx.fillRect(0, 0, n, n);
  }
  ctx.strokeStyle = `rgba(${r},${g},${b},${lineAlpha})`;
  ctx.lineWidth = 3;
  // Diagonale samt Eckstücken, damit die Kachel nahtlos wiederholt
  for (const o of [-n, 0, n]) {
    ctx.beginPath();
    ctx.moveTo(o, n);
    ctx.lineTo(o + n, 0);
    ctx.stroke();
  }
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.repeat.set(1 / HATCH_M, 1 / HATCH_M);
  t.anisotropy = 4;
  t.colorSpace = THREE.SRGBColorSpace;
  hatchTextures.set(key, t);
  return t;
}

export const UNIT_TYPE_COLORS = [PAL.apt1, PAL.apt2, PAL.apt3, PAL.apt4, PAL.apt5]; // Stufe 5: Orange (Sunrise 10 … 100 %), hell → kräftig (1-Zi. … 5-Zi.), Nutzer 25.11.
export const UNIT_TYPE_GENERIC = PAL.fog25;
/** colour by index in the project's area-span list (cyclic), unknown / "Generic" grey */
/** Schriftfarbe auf der Wohnungsfarbe: immer Graphite (Orange-Folge, Nutzer 25.11.) */
export function unitTypeInk(name: string | null | undefined, order: string[] = DEFAULT_UNIT_TYPE_ORDER) {
  void name;
  void order;
  return PAL.graphite100; // Stufe 5: Wohnungen in Orange, Schrift überall Graphite
}
export function unitTypeColor(name: string | null | undefined, order: string[] = DEFAULT_UNIT_TYPE_ORDER) {
  if (!name || name === 'Generic') return UNIT_TYPE_GENERIC;
  const i = order.indexOf(name);
  return i === -1 ? UNIT_TYPE_GENERIC : UNIT_TYPE_COLORS[i % UNIT_TYPE_COLORS.length];
}

export interface ObjectRenderOptions {
  selectedId: string | null;
  /** weitere ausgewählte Objekte (ganz gewählter Gebäudeverbund, Dok. 69) – gleich hervorgehoben wie selectedId */
  selectedIds?: Set<string>;
  hoverId: string | null;
  colorBy: ColorBy;
  functions: BuildingFunction[];
  hiddenTypes?: Set<string>;
  /** unit-type order of the project's unit distribution settings (`areaSpans[].name`) – colour index for apartment sizes */
  unitTypeNames?: string[];
  /** Besonnung je Wohnung (Färbung 'unitSun', lib/workspace/unitSun.ts): Stunden je unitSunKey; fehlt = noch nicht gerechnet */
  unitSun?: Map<string, number>;
  /** Baukörper weiß statt in der Farbe der Modellart (Nutzer 12.12.2026, für alle Gebäude) */
  buildingWhite?: boolean;
  /** Wohnungsteilung als feine Linie zeigen (Vorgabe an) */
  showDivision?: boolean;
}

export const toV3 = (x: number, y: number, z = 0) => new THREE.Vector3(x, z, -y);

/** Baum im Render-Capture (Dok. 115 Stufe C): Kennzahl der Baumkarte, Besitzer, Fuß/Krone im Bild (0…1), Weltfuß (three) und Höhe in m */
export interface RenderTree {
  key: number;
  id: string | null;
  kind: 'scenario' | 'context' | 'street';
  type?: string;
  foot: { x: number; y: number };
  top: { x: number; y: number };
  world: { x: number; y: number; z: number };
  height: number;
}

/** direct-manipulation handle of the selected object (world x/y, z above ground) */
export interface EditHandle {
  /** staffel: Wand eines Staffelgeschosses (Tiefe ziehen, Nutzer 17.12.2026); die Fläche reicht von faceBottom bis faceTop */
  kind: 'height' | 'section' | 'vertex' | 'wall' | 'ramp' | 'staffel';
  /** wall push/pull (context buildings): the wall edge (local metres) and its outward normal */
  wall?: { a: { x: number; y: number }; b: { x: number; y: number }; n: { x: number; y: number } };
  at: { x: number; y: number };
  z: number;
  /** scenario object or context building */
  objectId?: string;
  contextId?: string;
  /** section (block) index or footprint vertex index */
  index?: number;
  /** wall faces: height of the face top above ground (the face spans 0 … faceTop) */
  faceTop?: number;
  /** staffel faces: height of the face bottom above ground */
  faceBottom?: number;
}

/**
 * LoD2 surfaces (planar 3D polygons, local x/y/z) → non-indexed triangle geometry: each polygon is projected onto
 * the plane of its dominant normal axis and triangulated (earcut via ShapeUtils).
 */
export function surfacesGeometry(surfaces: { pts: { x: number; y: number; z: number }[] }[]): THREE.BufferGeometry | null {
  const pos: number[] = [];
  for (const s of surfaces) {
    const P = s.pts;
    if (P.length < 3) continue;
    // Newell normal
    let nx = 0;
    let ny = 0;
    let nz = 0;
    for (let i = 0; i < P.length; i++) {
      const a = P[i];
      const b = P[(i + 1) % P.length];
      nx += (a.y - b.y) * (a.z + b.z);
      ny += (a.z - b.z) * (a.x + b.x);
      nz += (a.x - b.x) * (a.y + b.y);
    }
    const ax = Math.abs(nx);
    const ay = Math.abs(ny);
    const az = Math.abs(nz);
    if (ax + ay + az < 1e-9) continue;
    const proj = (p: { x: number; y: number; z: number }) =>
      az >= ax && az >= ay ? new THREE.Vector2(p.x, p.y) : ax >= ay ? new THREE.Vector2(p.y, p.z) : new THREE.Vector2(p.z, p.x);
    const contour = P.map(proj);
    let tris: number[][];
    try {
      tris = THREE.ShapeUtils.triangulateShape(contour, []);
    } catch {
      continue;
    }
    for (const t of tris) {
      // keep the winding of the outward (Newell) normal so back-face culling keeps the walls
      const [a, b, c] = t.map((k) => P[k]);
      const cx = (b.y - a.y) * (c.z - a.z) - (b.z - a.z) * (c.y - a.y);
      const cy = (b.z - a.z) * (c.x - a.x) - (b.x - a.x) * (c.z - a.z);
      const cz = (b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x);
      const order = cx * nx + cy * ny + cz * nz >= 0 ? [a, b, c] : [a, c, b];
      for (const q of order) pos.push(q.x, q.z, -q.y);
    }
  }
  if (!pos.length) return null;
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.computeVertexNormals();
  return g;
}

/**
 * Contact shadow: a soft ring on the ground around a footprint, darkest at the wall and fading outwards – gives the
 * buildings plasticity. Exactly the Hektar settings (Nutzer 11.11.2026): two bands over 2,5 m (mid at 0,35·width),
 * vertex alpha 1 → 0,45 → 0, lifted 0,08 m; the darkness comes from the material (black at 12 % opacity), so the wide
 * ring reads as a faint, soft AO instead of a heavy pad. Vertex colours (white, alpha only).
 */
export function contactShadowGeometry(polys: Point2[][], width = 2.5, alpha = 1, y = 0.08): THREE.BufferGeometry | null {
  const pos: number[] = [];
  const col: number[] = [];
  // offset a ring outward by `d` (miter-joined); negative keeps it inside (courtyard side)
  const ringAt = (P: Point2[], d: number) =>
    P.map((p, i) => {
      const n = P.length;
      const a = P[(i - 1 + n) % n];
      const b = P[(i + 1) % n];
      const n1 = { x: p.y - a.y, y: -(p.x - a.x) };
      const n2 = { x: b.y - p.y, y: -(b.x - p.x) };
      const l1 = Math.hypot(n1.x, n1.y) || 1;
      const l2 = Math.hypot(n2.x, n2.y) || 1;
      let nx = n1.x / l1 + n2.x / l2;
      let ny = n1.y / l1 + n2.y / l2;
      const ln = Math.hypot(nx, ny) || 1;
      nx /= ln;
      ny /= ln;
      const miter = 1 / Math.max(0.5, nx * (n1.x / l1) + ny * (n1.y / l1));
      return { x: p.x + nx * d * miter, y: p.y + ny * d * miter };
    });
  for (const raw of polys) {
    if (raw.length < 3) continue;
    const P = isClockwise(raw) ? [...raw].reverse() : raw; // CCW → outward = right-hand normal
    const n = P.length;
    // 0,45·width darkest band, then the tail to width → a soft, concentrated foot shadow
    const mid = ringAt(P, width * 0.35); // Hektar: sZ = 0,35
    const out = ringAt(P, width);
    const band = (A: Point2[], aA: number, B: Point2[], aB: number) => {
      for (let i = 0; i < n; i++) {
        const j = (i + 1) % n;
        const quad = [
          [A[i], aA],
          [B[i], aB],
          [B[j], aB],
          [A[j], aA]
        ] as [Point2, number][];
        for (const k of [0, 1, 2, 0, 2, 3]) {
          const [q, a] = quad[k];
          pos.push(q.x, y, -q.y);
          col.push(1, 1, 1, a); // weiß; die Dunkelheit kommt aus dem Material (schwarz, 12 % Deckkraft)
        }
      }
    };
    band(P, alpha, mid, alpha * 0.45); // Hektar: oot = 0,45
    band(mid, alpha * 0.45, out, 0);
  }
  if (!pos.length) return null;
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('color', new THREE.Float32BufferAttribute(col, 4));
  return g;
}

/** Strecke a–b auf ein Rechteck zuschneiden (Liang–Barsky); null = ganz außerhalb, ohne Rechteck unverändert */
export function clipSegment(a: Point2, b: Point2, box: { x0: number; x1: number; y0: number; y1: number } | null): [Point2, Point2] | null {
  if (!box) return [a, b];
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  let t0 = 0;
  let t1 = 1;
  for (const [p, q] of [
    [-dx, a.x - box.x0],
    [dx, box.x1 - a.x],
    [-dy, a.y - box.y0],
    [dy, box.y1 - a.y]
  ]) {
    if (p === 0) {
      if (q < 0) return null;
      continue;
    }
    const r = q / p;
    if (p < 0) {
      if (r > t1) return null;
      if (r > t0) t0 = r;
    } else {
      if (r < t0) return null;
      if (r < t1) t1 = r;
    }
  }
  if (t1 - t0 < 1e-9) return null;
  return [
    { x: a.x + dx * t0, y: a.y + dy * t0 },
    { x: a.x + dx * t1, y: a.y + dy * t1 }
  ];
}

/**
 * Hangschattierung des 3D-Geländes (22.11.2026): Die Kartentextur ist unbeleuchtet (genaue Stilfarben), dadurch las
 * sich das Relief nur an der Kante. Hektar zeichnet sein Gelände beleuchtet, Hänge bekommen Licht und Schatten. Hier
 * stattdessen eine klassische Schummerung als Eckpunktfarbe: Licht aus Nordwesten unter 45°, ebene Flächen bleiben
 * genau in der Stilfarbe (Faktor 1), Hänge zum Licht heller, abgewandte dunkler.
 */
function shadeRelief(g: THREE.BufferGeometry, mat: THREE.MeshBasicMaterial) {
  const n = g.getAttribute('normal');
  if (!n) return;
  // lokale Ebene vor der Drehung: x Ost, y Nord, z oben
  const L = new THREE.Vector3(-0.5, 0.5, Math.SQRT1_2).normalize();
  // 04.12.2026: 1,6 → 0,75 und engere Grenzen – mit Höhenlinien trägt die Schummerung nur noch die Großform (Hektar:
  // helles, ruhiges Gelände; vorher wirkte jeder Buckel des DGM1 wie ein Fleck)
  const STRENGTH = 0.75;
  const col = new Float32Array(n.count * 3);
  for (let i = 0; i < n.count; i++) {
    const d = n.getX(i) * L.x + n.getY(i) * L.y + n.getZ(i) * L.z;
    const v = Math.min(1.06, Math.max(0.84, 1 + (d / L.z - 1) * STRENGTH));
    col[i * 3] = col[i * 3 + 1] = col[i * 3 + 2] = v;
  }
  g.setAttribute('color', new THREE.BufferAttribute(col, 3));
  mat.vertexColors = true;
  mat.needsUpdate = true;
}

function contactShadowMesh(g: THREE.BufferGeometry): THREE.Mesh {
  // Hektar-Material: schwarz, 12 % Deckkraft, polygonOffset – eine feine, weiche AO statt eines schweren Flecks
  const m = new THREE.Mesh(g, new THREE.MeshBasicMaterial({ color: sceneTheme.shadowColor, opacity: sceneTheme.contactShadowOpacity, vertexColors: true, transparent: true, depthWrite: false, side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -1 }));
  m.userData.category = 'contact-shadow';
  m.raycast = () => {}; // never picked
  m.renderOrder = 1;
  return m;
}

/** Polygon (lokal) → extrudierte Geometrie (three-Koordinaten), Basis base, Höhe h. */
/** Ring grob um `d` nach außen (vom Schwerpunkt weg) – für Hervorhebungen, die nicht mit der Fassade flimmern sollen */
function offsetRing(poly: Point2[], d: number): Point2[] {
  const c = poly.reduce((a, p) => ({ x: a.x + p.x / poly.length, y: a.y + p.y / poly.length }), { x: 0, y: 0 });
  return poly.map((p) => {
    const l = Math.hypot(p.x - c.x, p.y - c.y) || 1;
    return { x: p.x + ((p.x - c.x) / l) * d, y: p.y + ((p.y - c.y) / l) * d };
  });
}

export function extrude(poly: Point2[], h: number, base = 0): THREE.BufferGeometry | null {
  if (poly.length < 3 || h <= 0) return null;
  const pts = isClockwise(poly) ? [...poly].reverse() : poly;
  const shape = new THREE.Shape(pts.map((p) => new THREE.Vector2(p.x, p.y)));
  const g = new THREE.ExtrudeGeometry(shape, { depth: h, bevelEnabled: false });
  g.rotateX(-Math.PI / 2);
  if (base) g.translate(0, base, 0);
  return g;
}

function flatShape(poly: Point2[], y: number): THREE.BufferGeometry | null {
  if (poly.length < 3) return null;
  const pts = isClockwise(poly) ? [...poly].reverse() : poly;
  const g = new THREE.ShapeGeometry(new THREE.Shape(pts.map((p) => new THREE.Vector2(p.x, p.y))));
  g.rotateX(-Math.PI / 2);
  g.translate(0, y, 0);
  return g;
}

function lineLoop(poly: Point2[], y: number, color: number, dashed = false, closed = true): THREE.Line {
  const pts = poly.map((p) => toV3(p.x, p.y, y));
  if (closed && pts.length) pts.push(pts[0].clone());
  const g = new THREE.BufferGeometry().setFromPoints(pts);
  const m = dashed ? new THREE.LineDashedMaterial({ color, dashSize: 2, gapSize: 1.2 }) : new THREE.LineBasicMaterial({ color });
  const l = new THREE.Line(g, m);
  if (dashed) l.computeLineDistances();
  return l;
}

/** MeshData (z oben, gebäudelokal) → three-Geometrie. */
function meshDataGeometry(md: MeshData): THREE.BufferGeometry | null {
  const m = md.mesh;
  if (!m?.positions?.length) return null;
  const pos = new Float32Array(m.positions.length);
  for (let i = 0; i < m.positions.length; i += 3) {
    pos[i] = m.positions[i];
    pos[i + 1] = m.positions[i + 2];
    pos[i + 2] = -m.positions[i + 1];
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  if (m.indices?.length) g.setIndex(m.indices);
  g.computeVertexNormals();
  return g;
}

/**
 * Quader-Netz der Engine (mehrere Teilrechtecke, z. B. L-Wohnung oder Eckabschnitt) als EIN Prisma über dem vereinigten
 * Umriss – ohne Innenflächen an den Fugen (Nutzer 13.11.2026 „Konturen bei L-Wohnungen nicht erzeugen"). Nur für Netze
 * aus mehreren Quadern; null, wenn der Umriss nicht sauber bestimmt werden kann (dann bleibt das Original-Netz).
 */
function outlinePrism(md: MeshData): { geometry: THREE.BufferGeometry; rings: Ring[] } | null {
  const m = md.mesh;
  if (!m?.positions?.length || !m.indices?.length || boxCount(m.positions) < 2) return null;
  const o = meshOutline(m.positions, m.indices);
  if (!o || o.zmax - o.zmin <= 1e-3) return null;
  const area = (r: Ring) => r.reduce((s, p, i) => s + p[0] * r[(i + 1) % r.length][1] - r[(i + 1) % r.length][0] * p[1], 0) / 2;
  const outers = o.rings.filter((r) => area(r) > 0);
  const holes = o.rings.filter((r) => area(r) < 0);
  if (!outers.length) return null;
  const shapes = outers.map((r) => {
    const sh = new THREE.Shape(r.map(([x, y]) => new THREE.Vector2(x, y)));
    for (const h of holes) if (pointInRing(h[0], r)) sh.holes.push(new THREE.Path(h.map(([x, y]) => new THREE.Vector2(x, y))));
    return sh;
  });
  const g = new THREE.ExtrudeGeometry(shapes, { depth: o.zmax - o.zmin, bevelEnabled: false });
  g.rotateX(-Math.PI / 2);
  g.translate(0, o.zmin, 0);
  return { geometry: g, rings: o.rings };
}

function disposeObject(o: THREE.Object3D) {
  o.traverse((c) => {
    // importierte 3D-Modelle: Geometrie und Material gehören dem Ladespeicher (modelImport.ts), nicht der Gruppe
    if (c.userData.sharedModel) return;
    const any = c as THREE.Mesh;
    any.geometry?.dispose?.();
    const mat = any.material as THREE.Material | THREE.Material[] | undefined;
    if (Array.isArray(mat)) mat.forEach((m) => m.dispose());
    else mat?.dispose?.();
  });
}

/**
 * Flache Objekte unter dem Cursor: Parkflächen, Parks und Straßen liegen auf einer Zone und sind kleiner als sie – sie gehen
 * der Zone vor, auch wenn deren Fläche darüber gezeichnet ist. Sonst wäre ein Parkplatz auf dem (gesperrten) Grundstück nicht
 * mehr anwählbar (Nutzer 20.11.2026).
 */
/** Körper beim Anwählen: Gebäude und importierte 3D-Modelle liegen vor flachen Objekten (Zonen, Pläne, Zeichnungen) */
function isSolidHit(o: THREE.Object3D): boolean {
  const c = String(o.userData.category ?? '');
  return c.startsWith('building') || c === 'model-overlay';
}

/** senkrechtes Prisma über einem Viereck (Szene: y oben, z = −y des Plans) – unsichtbarer Auswahlkörper */
function prismGeometry(corners: readonly { x: number; y: number }[], y0: number, y1: number): THREE.BufferGeometry {
  const n = corners.length;
  const pos: number[] = [];
  for (const y of [y0, y1]) for (const c of corners) pos.push(c.x, y, -c.y);
  const idx: number[] = [];
  for (let i = 1; i + 1 < n; i++) idx.push(0, i, i + 1, n, n + i, n + i + 1);
  for (let i = 0; i < n; i++) {
    const j = (i + 1) % n;
    idx.push(i, j, n + j, i, n + j, n + i);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(pos), 3));
  g.setIndex(idx);
  return g;
}

function flatHit<T extends { object: THREE.Object3D }>(hits: T[]): T | undefined {
  return hits.find((h) => h.object.userData.category !== 'zone') ?? hits[0];
}

export class SceneView {
  container: HTMLElement;
  renderer: THREE.WebGLRenderer;
  scene = new THREE.Scene();
  perspective: THREE.PerspectiveCamera;
  ortho: THREE.OrthographicCamera;
  camera: THREE.Camera;
  controls: OrbitControls;
  viewMode: ViewMode = '3d';

  ground = new THREE.Group();
  /** blasse Karte außerhalb des Projektbereichs (Nutzer 11.11.2026, wie bei Spacio) */
  surround = new THREE.Group();
  context = new THREE.Group();
  /** Brückendecks aus amtlichem DOM/DGM und OSM (nur mit Relief, absolute Höhen – kein Auflegen) */
  bridges = new THREE.Group();
  objects = new THREE.Group();
  overlay = new THREE.Group();
  /** cadastral parcels of the parcel picker (outlines, hover and selection fills) */
  parcelGroup = new THREE.Group();
  /** Abstandsflächen layer */
  setbackGroup = new THREE.Group();
  analysis = new THREE.Group();
  /** Farbsaum der Fassaden nach Lärm bzw. Besonnung (Panel „Umwelt“, Dok. 49) */
  envBands = new THREE.Group();
  /** Fassade aus dem Grundriss (Darstellungsoption „Fassade“): Fenster, Türen, Balkone je Gebäude (facade3d.ts) */
  facades = new THREE.Group();
  private facadeKeys = new Map<string, string>();
  /** Stärke der Wandschicht je Gebäude (für geneigte Dächer, die bis an ihre Außenseite reichen) */
  private facadeReveal = new Map<string, number>();
  /** NN height labels ("Höhen" display mode): roof, terrain and neighbour heights above sea level */
  private heightLabels = new THREE.Group();

  sun: THREE.DirectionalLight;
  hemi: THREE.HemisphereLight;
  ambient: THREE.AmbientLight;
  private groundMaterial: THREE.MeshLambertMaterial | null = null;

  /**
   * colour around the ground texture (scene background, ground without texture): the style's background colour, so a
   * colour changed in Mapbox Studio continues beyond the map extent (null = built-in default)
   */
  setSurroundColor(css: string | null) {
    const c = new THREE.Color(COLORS.background);
    if (css) {
      try {
        c.setStyle(css, THREE.SRGBColorSpace);
      } catch {
        /* keep default */
      }
    }
    this.scene.background = SceneView.skyTexture('#' + c.getHexString(THREE.SRGBColorSpace));
    this.dirty = true;
  }

  // ---------------- Farbmodus (hell/dunkel) ----------------
  private themeDark = false;
  /** helles Kartenbild (Kartenmodell) für die Isometrie, wenn der Boden gerade anders gezeichnet ist – dunkel, Luftbild, Straßenkarte, Modellplatte (null: Boden ist schon die helle Karte) */
  private isoGround: HTMLCanvasElement | null = null;

  /**
   * Farbmodus der Szene (Farbkonzept B). Himmel, Gelände, Sockel und Schatten werden umgefärbt, Umgebung und Szenario-Objekte
   * (Bäume, Auswahlumriss) mit den letzten Daten neu aufgebaut. Das Kartenbild selbst liefert der Aufrufer neu (setGround mit
   * renderVectorBasemap(…, dark)).
   */
  setTheme(dark: boolean) {
    // sceneTheme/COLORS sind modulweit: eine neue Szene (Seitenwechsel in der App) kann noch die Farben des vorigen Modus
    // vorfinden (Nutzer 26.11.: nach Wechsel dunkel → hell blieben Himmel, Umgebung und Außenkarte dunkel) – deshalb auch
    // gegen den wirksamen Stand prüfen, nicht nur gegen den eigenen
    if (dark === this.themeDark && sceneTheme.dark === dark) return;
    this.themeDark = dark;
    applySceneTheme(dark);
    this.refreshTheme();
  }

  get dark() {
    return this.themeDark;
  }

  /**
   * Modellart der Szene (Karte, Weiß-, Holz-, Konzeptmodell) und Bäume im Weißmodell. Legt die Werte der Modellart über den
   * Farbmodus (composeTheme) und baut wie setTheme die betroffenen Objekte neu. Das Kartenbild mit der Platte der Modellart
   * liefert der Aufrufer (renderVectorBasemap(…, dark, style)).
   */
  setModelStyle(style: ModelStyle, opts: { trees?: ModelTrees; detail?: boolean } = {}) {
    const trees = opts.trees ?? modelState.trees;
    const detail = opts.detail ?? modelState.detail;
    if (style === modelState.style && trees === modelState.trees && detail === modelState.detail && sceneTheme.dark === this.themeDark) return;
    const detailOnly = detail !== modelState.detail && style === modelState.style && trees === modelState.trees && sceneTheme.dark === this.themeDark;
    modelState.style = style;
    modelState.trees = trees;
    modelState.detail = detail;
    applySceneTheme(this.themeDark);
    this.refreshTheme();
    // Nur die Materialstruktur umgeschaltet: Boden wie beim Wechsel von Modellart/Farbmodus nach den Objekten neu anlegen. Die
    // Außenanlagen (renderOrder 0, depthWrite aus) werden sonst je nach Materialreihenfolge über oder unter dem Kartenbild
    // gezeichnet – ohne das sähe „aus“ nach dem Umschalten nicht genau wie vorher aus. Das Kartenbild liefert der Aufrufer
    // ggf. neu (replaceGroundTexture).
    if (detailOnly && this.lastGround) this.setGround(this.lastGround.w, this.lastGround.h, this.lastGround.texture, this.lastGround.center);
  }

  get modelStyle(): ModelStyle {
    return modelState.style;
  }

  /** Materialstruktur (Stufe 3): Holzmaserung, Modellbäume – aus = Bild wie vor Stufe 3 */
  get modelDetail(): boolean {
    return modelState.detail;
  }

  /**
   * Kartenbild des Projektbodens austauschen, ohne das Gelände neu zu bauen (Modellplatte: Straßengravur folgt der Sonne).
   * Ohne Kartenbild im Boden geschieht nichts.
   */
  replaceGroundTexture(texture: HTMLCanvasElement) {
    const plane = this.ground.children.find((o) => (o as THREE.Mesh).isMesh && ((o as THREE.Mesh).material as THREE.MeshBasicMaterial).map) as THREE.Mesh | undefined;
    const mat = plane?.material as THREE.MeshBasicMaterial | undefined;
    if (!mat?.map || !this.lastGround) return;
    const tex = new THREE.CanvasTexture(texture);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.anisotropy = this.renderer.capabilities.getMaxAnisotropy();
    mat.map.dispose();
    mat.map = tex;
    if (this.isoGround === this.lastGround.texture) this.isoGround = texture;
    this.lastGround.texture = texture;
    this.dirty = true;
  }

  /** helles Kartenbild für captureIso im Dunkelmodus (siehe isoGround) */
  setIsoGround(canvas: HTMLCanvasElement | null) {
    this.isoGround = canvas;
  }

  /** Farben des aktuellen sceneTheme auf die bestehende Szene anwenden */
  private refreshTheme() {
    this.scene.background = SceneView.skyTexture(sceneTheme.horizon);
    // neutrale Wandschichten folgen der Modellart (die Fassaden-Meshes werden nicht neu aufgebaut)
    this.facades.traverse((o) => {
      const m = o as THREE.Mesh;
      if (m.isMesh && m.userData.plainFacade) m.material = SceneView.plainFacadeMaterial(String(m.userData.facadeMat ?? ''));
    });
    this.hemi.intensity = HEMI_INTENSITY * sceneTheme.hemiScale;
    this.updateGroundExposure();
    for (const m of this.plinthMats) (m as THREE.MeshLambertMaterial).color.setHex(COLORS.terrainSide);
    this.ground.traverse((o) => {
      const m = (o as THREE.Mesh).material;
      if (m instanceof THREE.ShadowMaterial) {
        m.color.setHex(sceneTheme.shadowColor);
        m.opacity = sceneTheme.shadowOpacity;
      }
    });
    if (this.slabShadow) (this.slabShadow.mesh.material as THREE.MeshBasicMaterial).opacity = -1; // erzwingt den Abgleich in updateSurroundFade
    if (this.lastContext) this.setContext(...this.lastContext);
    if (this.lastObjects) this.setObjects(this.lastObjects.objects, this.lastObjects.opts);
    this.updateSurroundFade();
    this.dirty = true;
  }

  private static skyCache = new Map<string, THREE.Texture>();
  /**
   * Himmel (Stufe 5, ruhig): oben Weiß, zum Horizont die Bodenfarbe (Weave-Grün 25 %) – der Boden läuft jenseits der Karte
   * ohne Kante in den Himmel über. Bildschirmfester Hintergrund (CanvasTexture).
   */
  static skyTexture(ground: string): THREE.Texture | THREE.Color {
    const top = sceneTheme.skyTop;
    const have = SceneView.skyCache.get(top + ground);
    if (have) return have;
    if (typeof document === 'undefined') return new THREE.Color(ground);
    const cv = document.createElement('canvas');
    cv.width = 4;
    cv.height = 256;
    const g = cv.getContext('2d');
    if (!g) return new THREE.Color(ground);
    const lg = g.createLinearGradient(0, 0, 0, 256);
    lg.addColorStop(0, top);
    lg.addColorStop(0.6, ground);
    lg.addColorStop(1, ground);
    g.fillStyle = lg;
    g.fillRect(0, 0, 4, 256);
    const t = new THREE.CanvasTexture(cv);
    t.colorSpace = THREE.SRGBColorSpace;
    SceneView.skyCache.set(top + ground, t);
    return t;
  }
  extent = { w: 600, h: 600 };
  extentCenter: Point2 = { x: 0, y: 0 };
  private raycaster = new THREE.Raycaster();
  private groundPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);
  private dirty = true;
  private raf = 0;
  /**
   * Szene verdeckt (Grundrissblatt liegt deckend darüber): nichts zeichnen. Sonst rechnete jede Vorschau im Grundriss-Editor
   * (Bauteile ändern das Modell, `dirty`) ein volles 3D-Bild samt Relief mit – ~3 ms je Zugschritt, unsichtbar (Messung 14.12.2026)
   */
  private suspended = false;
  setSuspended(on: boolean): void {
    if (this.suspended === on) return;
    this.suspended = on;
    // beim Aufdecken einmal neu zeichnen (Änderungen während der Pause)
    if (!on) this.dirty = true;
  }
  private ro: ResizeObserver;
  onCameraChange?: () => void;
  objectGroups = new Map<string, THREE.Group>();
  contextMeshes: THREE.Mesh[] = [];
  private contextIndex: { start: number; id: string; height: number; area: number }[] = [];

  constructor(container: HTMLElement) {
    this.container = container;
    this.renderer = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true, alpha: false });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    // Schattenkarte (4096², PCF weich) nur neu zeichnen, wenn sich die Szene ändert – nicht bei reinen Kamerafahrten: die Sonne
    // hängt am Grundstück, nicht an der Kamera (Laufzeit 14.12.2026: die Karte war bei jedem Bild der Drehung ein zweiter Durchgang)
    this.renderer.shadowMap.autoUpdate = false;
    this.renderer.shadowMap.needsUpdate = true;
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    // Umgebungsgebäude werden an der Kante des Ausschnitts abgeschnitten (cutPlanes, wie Hektar)
    this.renderer.localClippingEnabled = true;
    if (import.meta.env.DEV) (window as unknown as { __plotraView?: SceneView }).__plotraView = this;
    this.renderer.domElement.className = 'scene-canvas';
    container.appendChild(this.renderer.domElement);
    // Straight-Skeleton-Dächer (WASM) laden; sobald bereit, Gebäude mit Dach neu aufbauen
    void initSkeletonRoofs().then((ok) => {
      if (ok && this.lastObjects) this.setObjects(this.lastObjects.objects, this.lastObjects.opts);
    });

    this.scene.background = SceneView.skyTexture(sceneTheme.horizon);
    const w = container.clientWidth || 800;
    const h = container.clientHeight || 600;
    this.perspective = new THREE.PerspectiveCamera(35, w / h, 1, 20000);
    this.perspective.position.set(420, 480, 520);
    this.ortho = new THREE.OrthographicCamera(-w / 2, w / 2, h / 2, -h / 2, -5000, 5000);
    this.camera = this.perspective;

    // Stufe 4 (25.11.2026): Weiß bleibt weiß – Himmel weiß, Boden Frost 25 %; Dach ≈ #FFFFFF, Sonnenwand ≈ #F2F4F3, Schattenwand ≈ #DDE2E0
    this.ambient = new THREE.AmbientLight(PALN.frost50, AMBIENT_INTENSITY);
    this.hemi = new THREE.HemisphereLight(PALN.white, PALN.frost100, HEMI_INTENSITY * sceneTheme.hemiScale);
    this.scene.add(this.ambient, this.hemi);
    this.sun = new THREE.DirectionalLight(PALN.white, SUN_INTENSITY);
    this.sun.position.set(-300, 500, 200);
    this.sun.shadow.mapSize.set(SHADOW_MAP, SHADOW_MAP);
    this.sun.shadow.bias = 0;
    // weichere Schattenkanten (Nutzer 11.11.2026: diffuser/realistischer wie in der Referenz) – PCFSoft-Radius
    this.sun.shadow.radius = 6;
    this.sun.castShadow = true;
    this.scene.add(this.sun, this.sun.target);
    this.surround.userData.noAO = true; // Außenkarte: liegt unter der Platte, verdeckt nichts
    this.scene.add(this.surround, this.ground, this.context, this.bridges, this.objects, this.overlay, this.analysis, this.envBands, this.facades, this.parcelGroup, this.setbackGroup);
    this.heightLabels.visible = false;
    this.scene.add(this.heightLabels);

    this.controls = this.makeControls(this.perspective);
    this.ro = new ResizeObserver(() => this.resize());
    this.ro.observe(container);
    this.resize();
    const loop = () => {
      this.raf = requestAnimationFrame(loop);
      if (this.suspended) return;
      let changed = this.walk ? this.walkStep() : this.controls.update();
      if (this.applyTwoPoint()) changed = true;
      if (this.explodeView.step(this.explodeRoots())) this.dirty = true;
      if (changed || this.dirty) {
        this.fitNearPlane();
        this.updateSurroundFade();
      }
      if (this.google && this.google.update(this.camera, this.renderer)) this.dirty = true;
      if (this.relief) this.reliefPass();
      if (this.heightLabels.visible && (changed || this.heightLabelsDirty)) {
        this.heightLabelsDirty = false;
        this.layoutHeightLabels();
      }
      if (changed || this.dirty) this.layoutCornerPoints();
      if (this.dirty || changed) {
        // reine Kamerabewegung: Schattenkarte behalten; jede Szenenänderung (invalidate) zeichnet sie neu
        const cameraOnly = changed && !this.dirty;
        this.dirty = false;
        // volle Linienbreite bis 120 m Abstand, darüber bis 700 m auf die Hälfte
        const dist = this.camera.position.distanceTo(this.controls.target);
        SceneView.LINE_ZOOM.value = Math.min(1, Math.max(0.5, 1 - ((dist - 120) / 580) * 0.5));
        if (changed) this.lastMotion = performance.now();
        this.renderFrame(this.camera, changed, cameraOnly);
      } else if (this.aoPending && performance.now() - this.lastMotion > SceneView.AO_IDLE_MS) {
        // Kamera steht wieder: einmal mit Eckverschattung nachzeichnen
        this.renderFrame(this.camera, false);
      }
    };
    loop();
  }

  /**
   * Nahebene mit dem Kameraabstand mitführen (Nutzer 11.12.2026: „Die 3D-Szene flackert total“): mit fest 1 m war ein Schritt
   * im Tiefenpuffer bei 1,5 km Abstand ≈ 13 cm – mehr als die 5 cm zwischen Boden, Kartenebenen und Schattenebene. Auf
   * Apple-GPUs kämpften sie dann kachelweise (Rechteckflecken, die jedes Bild woanders liegen). 1 % des Abstands bleibt weit
   * unter der Bodenfreiheit der Kamera (≥ 11 % bei der flachsten Neigung); nah bleibt es bei 1 m, das Gehen setzt eigene Werte.
   */
  private fitNearPlane() {
    if (this.walk || this.camera !== this.perspective) return;
    const cam = this.perspective;
    const near = Math.min(40, Math.max(1, cam.position.distanceTo(this.controls.target) * 0.01));
    if (Math.abs(near - cam.near) < cam.near * 0.02) return;
    cam.near = near;
    cam.updateProjectionMatrix();
  }

  private makeControls(cam: THREE.Camera) {
    const c = new OrbitControls(cam, this.renderer.domElement);
    c.enableDamping = true;
    c.dampingFactor = 0.12;
    c.screenSpacePanning = false;
    c.maxPolarAngle = Math.PI / 2.15;
    c.minDistance = 30;
    c.maxDistance = 4000;
    c.zoomToCursor = true;
    // Rechts-Ziehen = Orbit, Mitte/Leertaste = Pan, Scroll = Zoom; Links-Ziehen = Pan (Modifier → Orbit)
    c.mouseButtons = { LEFT: THREE.MOUSE.PAN, MIDDLE: THREE.MOUSE.PAN, RIGHT: THREE.MOUSE.ROTATE };
    c.touches = { ONE: THREE.TOUCH.PAN, TWO: THREE.TOUCH.DOLLY_ROTATE };
    c.addEventListener('change', () => {
      this.dirty = true;
      this.onCameraChange?.();
    });
    return c;
  }

  invalidate() {
    this.dirty = true;
  }

  // ---------------- Eckverschattung (Umgebungsverdeckung, sceneAO.ts) ----------------
  private ao: SceneAO | null = null;
  /** Eckverschattung an/aus (Entwicklung/Leistung: __plotraView.aoEnabled = false) */
  aoEnabled = true;
  /** auch während Kamerafahrten rechnen (sonst erst, wenn die Kamera steht – AO_IDLE_MS danach) */
  aoWhileMoving = true;
  private aoPending = false;
  private lastMotion = 0;
  static AO_IDLE_MS = 120;
  /** Dauer der letzten Bilder in ms (CPU-Seite: render + AO), für Messungen im Entwicklungsmodus */
  frameTimes: number[] = [];

  /** Bild zeichnen: Szene, dann (je nach Modellart) die Eckverschattung darüber */
  private renderFrame(cam: THREE.Camera, moving = false, cameraOnly = false) {
    const t0 = performance.now();
    if (!cameraOnly) this.renderer.shadowMap.needsUpdate = true;
    this.renderer.render(this.scene, cam);
    const k = this.aoEnabled ? aoIntensity(modelState.style, sceneTheme.dark) : 0;
    if (k > 0 && (this.aoWhileMoving || !moving)) {
      this.ao ??= new SceneAO(this.scene, cam);
      const o = cam as THREE.OrthographicCamera;
      // Parallelkamera: Bildbreite als Abstandsmaß
      const dist = o.isOrthographicCamera ? ((o.right - o.left) / o.zoom) * 0.8 : cam.position.distanceTo(this.controls.target);
      this.ao.apply(this.renderer, this.scene, cam, { intensity: k, radius: aoRadius(dist), clip: this.cutPlanes });
      this.aoPending = false;
    } else this.aoPending = k > 0;
    if (import.meta.env.DEV) {
      this.frameTimes.push(performance.now() - t0);
      if (this.frameTimes.length > 240) this.frameTimes.shift();
    }
  }

  /** fat-line materials (zone outlines) need the canvas resolution */
  private fatLineMaterials = new Set<LineMaterial>();

  /** Closed polyline with a real pixel width (WebGL lines are always 1 px) – used for zone outlines (≈ 2 px). */
  fatLoop(poly: Point2[], y: number, color: number, widthPx = 2, dashed = false, closed = true) {
    const pts: number[] = [];
    for (const p of closed ? [...poly, poly[0]] : poly) pts.push(p.x, y, -p.y);
    const g = new LineGeometry();
    g.setPositions(pts);
    const m = new LineMaterial({ color, linewidth: widthPx, dashed, dashSize: 2, gapSize: 1.5, worldUnits: false });
    m.onBeforeCompile = (shader) => SceneView.zoomScaled(shader);
    m.customProgramCacheKey = () => 'zoom';
    m.resolution.set(this.container.clientWidth || 800, this.container.clientHeight || 600);
    this.fatLineMaterials.add(m);
    m.addEventListener('dispose', () => this.fatLineMaterials.delete(m));
    const line = new Line2(g, m);
    if (dashed) line.computeLineDistances();
    return line;
  }

  // ---------------- Abstandsflächen ----------------
  /** Setback areas on the ground: dark-green hatch where free, red where they leave the plot or overlap. null clears. */
  /** `existing`: areas of context (neighbour) buildings – grey hatch with a dashed edge; red when in conflict */
  private lastSetbacks: { polygon: Point2[]; ok: boolean; existing?: boolean; notes?: string[]; streetParts?: Point2[][] }[] | null = null;
  /** `streetMiddles`: Linie der Straßenmitte vor den Straßenkanten (Linienstücke) */
  setSetbackAreas(areas: { polygon: Point2[]; ok: boolean; existing?: boolean; notes?: string[]; streetParts?: Point2[][] }[] | null, streetMiddles?: [Point2, Point2][] | null) {
    this.lastSetbacks = areas;
    disposeObject(this.setbackGroup);
    this.setbackGroup.clear();
    const fatLines = (segs: number[], st: { line: number; lineWidth: number; lineOpacity: number; dashed: boolean }, dash: [number, number], order: number) => {
      const lg = new LineSegmentsGeometry();
      lg.setPositions(segs);
      const lm = new LineMaterial({ color: st.line, linewidth: st.lineWidth, transparent: true, opacity: st.lineOpacity, depthWrite: false, dashed: st.dashed, dashSize: dash[0], gapSize: dash[1] });
      lm.resolution.set(this.container.clientWidth || 800, this.container.clientHeight || 600);
      this.fatLineMaterials.add(lm);
      lm.addEventListener('dispose', () => this.fatLineMaterials.delete(lm));
      const line = new LineSegments2(lg, lm);
      if (st.dashed) line.computeLineDistances();
      line.renderOrder = order;
      this.setbackGroup.add(line);
    };
    // Straßenmitte und die Teile der Flächen dahinter (Hinweis „über die Straßenmitte“)
    if (areas?.length && streetMiddles?.length) {
      const y = 0.25;
      fatLines(streetMiddles.flatMap(([a, b]) => [a.x, y, -a.y, b.x, y, -b.y]), SETBACK_STYLE.streetMiddle, [3, 1.2], 7);
    }
    const parts = (areas ?? []).filter((a) => a.ok && !a.existing).flatMap((a) => a.streetParts ?? []).filter((q) => q.length >= 3);
    if (parts.length) {
      const y = 0.24;
      const st = SETBACK_STYLE.streetPart;
      const geos = parts.map((q) => {
        const g = new THREE.ShapeGeometry(new THREE.Shape(q.map((p) => new THREE.Vector2(p.x, p.y))));
        g.rotateX(-Math.PI / 2);
        g.translate(0, y, 0);
        return g;
      });
      const fill = new THREE.Mesh(geos.length === 1 ? geos[0] : mergeGeometries(geos), new THREE.MeshBasicMaterial({ color: st.fill, transparent: true, opacity: st.fillOpacity, depthWrite: false, side: THREE.DoubleSide }));
      fill.renderOrder = 5;
      this.setbackGroup.add(fill);
      fatLines(parts.flatMap((q) => q.flatMap((p, i) => { const r = q[(i + 1) % q.length]; return [p.x, y + 0.01, -p.y, r.x, y + 0.01, -r.y]; })), st, [1, 1], 6);
    }
    if (areas?.length) {
      const y = 0.22;
      // Hinweis „über die Straßenmitte“: eigene Fläche ohne Verstoß, aber mit Notiz
      const isStreet = (a: { ok: boolean; existing?: boolean; notes?: string[] }) => a.ok && !a.existing && !!a.notes?.includes('street');
      for (const [ok, existing, street] of [
        [true, true, false],
        [true, false, false],
        [true, false, true],
        [false, true, false],
        [false, false, false]
      ] as [boolean, boolean, boolean][]) {
        const list = areas.filter((a) => a.ok === ok && !!a.existing === existing && isStreet(a) === street);
        if (!list.length) continue;
        const geos: THREE.BufferGeometry[] = [];
        const segs: number[] = [];
        for (const a of list) {
          const g = new THREE.ShapeGeometry(new THREE.Shape(a.polygon.map((p) => new THREE.Vector2(p.x, p.y))));
          g.rotateX(-Math.PI / 2);
          g.translate(0, y, 0);
          geos.push(g);
          a.polygon.forEach((p, i) => {
            const q = a.polygon[(i + 1) % a.polygon.length];
            segs.push(p.x, y + 0.01, -p.y, q.x, y + 0.01, -q.y);
          });
        }
        const merged = geos.length === 1 ? geos[0] : mergeGeometries(geos);
        // halbtransparente Fläche mit klarer Kante: Gebäude, Grundstücksgrenze und Beschriftung bleiben lesbar; Konflikte rot und kräftiger
        const st = !ok ? SETBACK_STYLE.conflict : existing ? SETBACK_STYLE.existing : street ? SETBACK_STYLE.street : SETBACK_STYLE.free;
        const map = st.hatch > 0 ? hatchTexture(st.fill, st.hatch, st.fillOpacity) : null;
        const mat = map
          ? new THREE.MeshBasicMaterial({ map, transparent: true, depthWrite: false, side: THREE.DoubleSide })
          : new THREE.MeshBasicMaterial({ color: st.fill, transparent: true, opacity: st.fillOpacity, depthWrite: false, side: THREE.DoubleSide });
        const fill = new THREE.Mesh(merged, mat);
        fill.renderOrder = ok ? 4 : 5;
        this.setbackGroup.add(fill);
        const lg = new LineSegmentsGeometry();
        lg.setPositions(segs);
        const lm = new LineMaterial({ color: st.line, linewidth: st.lineWidth, transparent: true, opacity: st.lineOpacity, depthWrite: false, dashed: st.dashed, dashSize: 0.9, gapSize: 0.6 });
        lm.resolution.set(this.container.clientWidth || 800, this.container.clientHeight || 600);
        this.fatLineMaterials.add(lm);
        lm.addEventListener('dispose', () => this.fatLineMaterials.delete(lm));
        const line = new LineSegments2(lg, lm);
        if (st.dashed) line.computeLineDistances();
        line.renderOrder = ok ? 4 : 6;
        this.setbackGroup.add(line);
      }
    }
    this.dirty = true;
  }

  // ---------------- Zeichnerische Festsetzungen (XPlanung, Dok. 121 §6) ----------------
  /** Baugrenzen, Baulinien, überbaubare Flächen, Baugebiete und Geltungsbereiche auf dem Gelände; Farben nach Planzeichenverordnung */
  festGroup = new THREE.Group();
  setFestsetzungen(items: { kind: string; polygons: Point2[][][]; lines: Point2[][] }[] | null) {
    disposeObject(this.festGroup);
    this.festGroup.clear();
    if (!this.festGroup.parent) {
      this.scene.add(this.festGroup);
      this.drapedRoots.push(this.festGroup);
    }
    if (items?.length) {
      const { w: ew, h: eh } = this.extent;
      const ec = this.extentCenter;
      const box = ew > 1 && eh > 1 ? { x0: ec.x - ew / 2, x1: ec.x + ew / 2, y0: ec.y - eh / 2, y1: ec.y + eh / 2 } : null;
      const inBox = (ring: Point2[]) => !box || ring.some((p) => p.x >= box.x0 && p.x <= box.x1 && p.y >= box.y0 && p.y <= box.y1);
      // Reihenfolge = Zeichenfolge: Flächen unten, Baulinie oben
      const STYLE: Record<string, { y: number; color: number; width: number; opacity: number; dash?: [number, number]; fill?: number }> = {
        buildable: { y: 0.24, color: FEST_BOUNDARY, width: 0, opacity: 0, fill: 0.14 },
        zone: { y: 0.26, color: FEST_ZONE, width: 1.6, opacity: 0.8, dash: [0.5, 0.9] },
        street: { y: 0.27, color: FEST_STREET, width: 1.6, opacity: 0.9 },
        scope: { y: 0.28, color: FEST_SCOPE, width: 3, opacity: 0.7, dash: [3, 1.5] },
        boundary: { y: 0.3, color: FEST_BOUNDARY, width: 2.2, opacity: 0.95, dash: [2.5, 0.8] },
        line: { y: 0.32, color: FEST_LINE, width: 2.6, opacity: 0.95, dash: [2.5, 0.8] },
      };
      for (const [kind, st] of Object.entries(STYLE)) {
        const list = items.filter((f) => f.kind === kind);
        if (!list.length) continue;
        if (st.fill) {
          const geos: THREE.BufferGeometry[] = [];
          for (const f of list)
            for (const poly of f.polygons) {
              if (!poly[0] || !inBox(poly[0])) continue;
              const shape = new THREE.Shape(poly[0].map((q) => new THREE.Vector2(q.x, q.y)));
              for (const hole of poly.slice(1)) shape.holes.push(new THREE.Path(hole.map((q) => new THREE.Vector2(q.x, q.y))));
              const g = new THREE.ShapeGeometry(shape);
              g.rotateX(-Math.PI / 2);
              g.translate(0, st.y, 0);
              geos.push(g);
            }
          if (geos.length) {
            const mesh = new THREE.Mesh(geos.length === 1 ? geos[0] : mergeGeometries(geos), new THREE.MeshBasicMaterial({ color: st.color, transparent: true, opacity: st.fill, depthWrite: false, side: THREE.DoubleSide, clippingPlanes: this.cutPlanes }));
            mesh.renderOrder = 4;
            this.festGroup.add(mesh);
          }
        }
        if (!st.width) continue;
        const segs: number[] = [];
        const add = (pts: Point2[], closed: boolean) => {
          const n = closed ? pts.length : pts.length - 1;
          for (let i = 0; i < n; i++) {
            const c = clipSegment(pts[i], pts[(i + 1) % pts.length], box);
            if (c) segs.push(c[0].x, st.y, -c[0].y, c[1].x, st.y, -c[1].y);
          }
        };
        for (const f of list) {
          for (const poly of f.polygons) for (const ring of poly) add(ring, true);
          for (const l of f.lines) add(l, false);
        }
        if (!segs.length) continue;
        const lg = new LineSegmentsGeometry();
        lg.setPositions(segs);
        const lm = new LineMaterial({ color: st.color, linewidth: st.width, transparent: true, opacity: st.opacity, depthWrite: false, dashed: !!st.dash, dashSize: st.dash?.[0] ?? 1, gapSize: st.dash?.[1] ?? 1 });
        lm.clippingPlanes = this.cutPlanes;
        lm.resolution.set(this.container.clientWidth || 800, this.container.clientHeight || 600);
        this.fatLineMaterials.add(lm);
        lm.addEventListener('dispose', () => this.fatLineMaterials.delete(lm));
        const line = new LineSegments2(lg, lm);
        if (st.dash) {
          line.computeLineDistances();
          // nach dem Auflegen aufs Gelände sind die Teilstücke verdichtet: Strichlängen neu rechnen (reliefPass)
          line.userData.redash = true;
        }
        line.renderOrder = kind === 'line' ? 8 : 6;
        this.festGroup.add(line);
      }
    }
    this.dirty = true;
  }

  // ---------------- Generator-Suche (Nutzer 28.11.2026) ----------------
  private genGroup = new THREE.Group();
  /**
   * Eine geprüfte Anordnung der Generator-Suche als Baukörper zeigen: halbtransparent, grün = Abstandsflächen eingehalten,
   * rot = verletzt, grau = nach der Bewertung aussortiert; `final` = die gewählte (kräftiger). null entfernt sie.
   */
  setGenCandidate(c: { buildings: { quads: Point2[][]; height: number }[]; violations: number; final?: boolean } | null) {
    disposeObject(this.genGroup);
    this.genGroup.clear();
    if (!this.genGroup.parent) this.scene.add(this.genGroup);
    if (c) {
      const color = c.final ? 0x3f7d5c : c.violations > 0 ? 0xc0533f : c.violations < 0 ? 0x9aa1a8 : 0x5f9e7a;
      const geos: THREE.BufferGeometry[] = [];
      const segs: number[] = [];
      for (const b of c.buildings) {
        for (const q of b.quads) {
          if (q.length < 3) continue;
          const cx = q.reduce((a, p) => a + p.x, 0) / q.length;
          const cy = q.reduce((a, p) => a + p.y, 0) / q.length;
          const base = this.relief ? this.relief(cx, cy) : 0;
          const g = new THREE.ExtrudeGeometry(new THREE.Shape(q.map((p) => new THREE.Vector2(p.x, p.y))), { depth: b.height, bevelEnabled: false });
          g.rotateX(-Math.PI / 2);
          g.translate(0, base, 0);
          geos.push(g);
          // Kanten unten und oben, senkrechte Ecken
          q.forEach((p, i) => {
            const n = q[(i + 1) % q.length];
            for (const h of [base, base + b.height]) segs.push(p.x, h, -p.y, n.x, h, -n.y);
            segs.push(p.x, base, -p.y, p.x, base + b.height, -p.y);
          });
        }
      }
      if (geos.length) {
        const merged = geos.length === 1 ? geos[0] : mergeGeometries(geos);
        const mesh = new THREE.Mesh(merged, new THREE.MeshLambertMaterial({ color, transparent: true, opacity: c.final ? 0.78 : 0.42, depthWrite: c.final ?? false }));
        mesh.renderOrder = 7;
        this.genGroup.add(mesh);
        const lg = new LineSegmentsGeometry();
        lg.setPositions(segs);
        const lm = new LineMaterial({ color, linewidth: c.final ? 2 : 1.2, transparent: true, opacity: 0.9, depthWrite: false });
        lm.resolution.set(this.container.clientWidth || 800, this.container.clientHeight || 600);
        this.fatLineMaterials.add(lm);
        lm.addEventListener('dispose', () => this.fatLineMaterials.delete(lm));
        const line = new LineSegments2(lg, lm);
        line.renderOrder = 8;
        this.genGroup.add(line);
      }
    }
    this.dirty = true;
  }

  // ---------------- Flurstücke (parcel picker) ----------------
  private parcelOutlineKey = '';
  private parcelOutline: THREE.Object3D | null = null;
  /**
   * Draw all parcels as thin grey outlines on the ground; hovered parcel light green, selected parcels in the
   * generative-zone green with a 2.5 px outline. null removes everything.
   */
  private lastParcels: Parameters<SceneView['setParcels']>[0] = null;
  setParcels(state: { parcels: { id: string; polygons: Point2[][][] }[]; selectedIds: string[]; hoverId: string | null } | null) {
    this.lastParcels = state;
    const y = 0.3;
    if (!state) {
      disposeObject(this.parcelGroup);
      this.parcelGroup.clear();
      this.parcelOutline = null;
      this.parcelOutlineKey = '';
      this.dirty = true;
      return;
    }
    // Flurstücke enden an der Kante des Geländeblocks (Nutzer 04.12.2026): Linien auf den Ausschnitt zuschneiden
    const { w: ew, h: eh } = this.extent;
    const ec = this.extentCenter;
    const box = ew > 1 && eh > 1 ? { x0: ec.x - ew / 2, x1: ec.x + ew / 2, y0: ec.y - eh / 2, y1: ec.y + eh / 2 } : null;
    const key = state.parcels.length + ':' + (state.parcels[0]?.id ?? '') + (box ? `|${box.x0},${box.y0},${box.x1},${box.y1}` : '');
    if (key !== this.parcelOutlineKey) {
      disposeObject(this.parcelGroup);
      this.parcelGroup.clear();
      const segs: number[] = [];
      for (const p of state.parcels)
        for (const poly of p.polygons)
          for (const ring of poly)
            for (let i = 0; i < ring.length; i++) {
              const s0 = clipSegment(ring[i], ring[(i + 1) % ring.length], box);
              if (s0) segs.push(s0[0].x, y, -s0[0].y, s0[1].x, y, -s0[1].y);
            }
      const g = new LineSegmentsGeometry();
      g.setPositions(segs);
      const m = new LineMaterial({ color: PARCEL_LINE, linewidth: 1, transparent: true, opacity: 0.45, depthWrite: false });
      m.clippingPlanes = this.cutPlanes;
      m.resolution.set(this.container.clientWidth || 800, this.container.clientHeight || 600);
      this.fatLineMaterials.add(m);
      m.addEventListener('dispose', () => this.fatLineMaterials.delete(m));
      const outline = new LineSegments2(g, m);
      outline.renderOrder = 6;
      this.parcelGroup.add(outline);
      this.parcelOutline = outline;
      this.parcelOutlineKey = key;
    }
    // highlight layer (rebuilt on every change – a handful of parcels)
    for (const c of [...this.parcelGroup.children]) {
      if (c === this.parcelOutline) continue;
      this.parcelGroup.remove(c);
      disposeObject(c);
    }
    const byId = new Map(state.parcels.map((p) => [p.id, p]));
    const fill = (p: { polygons: Point2[][][] }, color: number, opacity: number) => {
      for (const poly of p.polygons) {
        const shape = new THREE.Shape(poly[0].map((q) => new THREE.Vector2(q.x, q.y)));
        for (const h of poly.slice(1)) shape.holes.push(new THREE.Path(h.map((q) => new THREE.Vector2(q.x, q.y))));
        const geo = new THREE.ShapeGeometry(shape);
        geo.rotateX(-Math.PI / 2);
        geo.translate(0, y - 0.05, 0);
        const mesh = new THREE.Mesh(geo, new THREE.MeshBasicMaterial({ color, transparent: true, opacity, depthWrite: false, side: THREE.DoubleSide, clippingPlanes: this.cutPlanes }));
        mesh.renderOrder = 5;
        this.parcelGroup.add(mesh);
      }
    };
    const hover = state.hoverId && !state.selectedIds.includes(state.hoverId) ? byId.get(state.hoverId) : undefined;
    if (hover) fill(hover, PARCEL_HOVER, 0.22);
    for (const id of state.selectedIds) {
      const p = byId.get(id);
      if (!p) continue;
      fill(p, PARCEL_SELECTED, 0.25);
      for (const poly of p.polygons) {
        const l = this.fatLoop(poly[0], y + 0.02, PARCEL_SELECTED, 2.5);
        (l.material as THREE.Material).clippingPlanes = this.cutPlanes;
        l.renderOrder = 7;
        this.parcelGroup.add(l);
      }
    }
    this.dirty = true;
  }

  resize() {
    const w = this.container.clientWidth;
    const h = this.container.clientHeight;
    if (!w || !h) return;
    for (const m of this.fatLineMaterials) m.resolution.set(w, h);
    this.renderer.setSize(w, h, false);
    this.renderer.domElement.style.width = '100%';
    this.renderer.domElement.style.height = '100%';
    this.perspective.aspect = w / h;
    this.perspective.updateProjectionMatrix();
    this.updateOrthoFrustum();
    this.dirty = true;
  }

  private updateOrthoFrustum() {
    const w = this.container.clientWidth || 1;
    const h = this.container.clientHeight || 1;
    const span = Math.max(this.extent.w, this.extent.h) * 1.15;
    const aspect = w / h;
    const halfH = aspect > 1 ? span / 2 : span / 2 / aspect;
    this.ortho.left = -halfH * aspect;
    this.ortho.right = halfH * aspect;
    this.ortho.top = halfH;
    this.ortho.bottom = -halfH;
    this.ortho.updateProjectionMatrix();
  }

  /**
   * Kamera auf Ausgangsansicht, schräg aus Südosten: die Standardsonne (15 Uhr, aus Westsüdwest) fällt dann von vorn
   * links ein – beleuchtete und verschattete Fassaden wechseln sich ab.
   * (Aus Südwesten stand die Sonne im Rücken, alle sichtbaren Fassaden waren hell und die Szene wirkte flau.)
   */
  resetView() {
    const d = Math.max(this.extent.w, this.extent.h);
    const c = toV3(this.extentCenter.x, this.extentCenter.y, 0);
    this.perspective.position.set(c.x + d * 0.55, d * 0.62, c.z + d * 0.7);
    this.controls.target.copy(c);
    this.controls.update();
    this.dirty = true;
  }

  setViewMode(mode: ViewMode) {
    if (mode === this.viewMode) return;
    this.viewMode = mode;
    // Treppenhaus-Kontur nur im 2D-/Grundrissmodus zeigen (im 3D nur der graue Block)
    this.objects.traverse((o) => {
      if (o.userData?.shaftWallLine) o.visible = mode === '2d';
    });
    const target = this.controls.target.clone();
    this.controls.dispose();
    if (mode === '2d') {
      this.updateOrthoFrustum();
      this.ortho.position.set(target.x, 1000, target.z + 0.001);
      this.ortho.zoom = 1;
      this.ortho.updateProjectionMatrix();
      this.camera = this.ortho;
      this.controls = this.makeControls(this.ortho);
      this.controls.enableRotate = false;
      this.controls.minZoom = 0.3;
      this.controls.maxZoom = 12;
    } else {
      this.camera = this.perspective;
      this.controls = this.makeControls(this.perspective);
    }
    this.controls.target.copy(target);
    this.controls.update();
    this.dirty = true;
  }

  // ---------------- pedestrian perspective ----------------
  /** eye height above ground (m) */
  /** Augenhöhe der Fußgängerperspektive über Gelände (m) */
  eye = 1.6;
  setEyeHeight(m: number) {
    this.eye = Math.max(0.5, Math.min(3, m));
    if (this.walk) {
      const p = this.perspective.position;
      p.y = this.eye + this.heightAt({ x: p.x, y: -p.z });
      this.applyWalkView();
    }
    this.dirty = true;
  }

  /**
   * 2-Fluchtpunkt-Perspektive: die Kamera bleibt waagerecht (senkrechte Kanten stehen senkrecht), der Bildausschnitt wird wie beim
   * Shift-Objektiv verschoben, damit das Ziel an derselben Bildstelle bleibt. Bei steilem Blick (> 50°) gilt die normale Perspektive.
   */
  twoPoint = false;
  private shiftOn = false;
  /**
   * Verschiebung des Bildausschnitts (Höhe des Ziels über der Kamera / waagerechter Abstand). Sie gehört zur Projektion selbst:
   * jede Neuberechnung der Projektion (Bildaufnahme für die KI-Visualisierung, PNG-Export, Präsentationsblätter, Größenänderung)
   * behält sie. Vorher setzte nur die Bildschleife sie; die Aufnahmen rechneten die Projektion neu und zeigten die waagerechte
   * Kamera ohne Verschiebung – das Gebäude rutschte aus dem Bild (Nutzer 29.11.2026).
   */
  private shiftK = 0;
  private shiftPatched = false;
  setTwoPoint(on: boolean) {
    this.twoPoint = on;
    this.dirty = true;
  }
  private patchShift() {
    if (this.shiftPatched) return;
    this.shiftPatched = true;
    const cam = this.perspective;
    const base = cam.updateProjectionMatrix.bind(cam);
    cam.updateProjectionMatrix = () => {
      base();
      if (!this.shiftK) return;
      // ndc.y = f·y/d − m9: um f·k verschieben; gilt auch mit setViewOffset (f ist dann das des Ausschnitts)
      const e = cam.projectionMatrix.elements;
      e[9] = e[9]! + e[5]! * this.shiftK;
      cam.projectionMatrixInverse.copy(cam.projectionMatrix).invert();
    };
  }
  private applyTwoPoint(): boolean {
    const cam = this.perspective;
    // Fußgängerperspektive: korrigiert immer selbst (applyWalkView)
    if (this.walk) {
      this.shiftOn = false;
      return false;
    }
    const active = this.twoPoint && this.camera === cam;
    const off = () => {
      if (!this.shiftOn) return false;
      this.shiftOn = false;
      this.shiftK = 0;
      cam.lookAt(this.controls.target);
      cam.updateProjectionMatrix();
      return true;
    };
    if (!active) return off();
    const t = this.controls.target;
    const dx = t.x - cam.position.x, dz = t.z - cam.position.z, dy = t.y - cam.position.y;
    const d = Math.hypot(dx, dz);
    if (d < 1e-3 || Math.atan2(-dy, d) > (50 * Math.PI) / 180) return off();
    this.patchShift();
    cam.lookAt(cam.position.x + dx, cam.position.y, cam.position.z + dz);
    cam.updateMatrixWorld();
    // Ziel in der Bildmitte (Kamera waagerecht, dy = Höhe des Ziels über der Kamera)
    this.shiftK = dy / d;
    cam.updateProjectionMatrix();
    const was = this.shiftOn;
    this.shiftOn = true;
    return !was;
  }
  private walk: {
    yaw: number;
    pitch: number;
    keys: Set<string>;
    last: number;
    saved: { pos: THREE.Vector3; target: THREE.Vector3; fov: number; near: number };
  } | null = null;

  get walking() {
    return !!this.walk;
  }

  /** stand at `at` (ground, scenario metres) at eye height, looking towards `lookAt` (else along the current view) */
  startWalk(at: Point2, lookAt?: Point2, pitch = 0.05) {
    if (this.viewMode !== '3d') this.setViewMode('3d');
    const cam = this.perspective;
    const saved = { pos: cam.position.clone(), target: this.controls.target.clone(), fov: cam.fov, near: cam.near };
    const look = lookAt ?? (() => {
      const t = this.controls.target;
      return { x: t.x, y: -t.z };
    })();
    let yaw = Math.atan2(look.y - at.y, look.x - at.x);
    if (Math.hypot(look.x - at.x, look.y - at.y) < 1) {
      const d = new THREE.Vector3();
      cam.getWorldDirection(d);
      yaw = Math.atan2(-d.z, d.x);
    }
    this.controls.enabled = false;
    cam.fov = Math.max(this.fovDeg, 60); // eye level: at least a natural 60° view
    cam.near = 0.1;
    cam.updateProjectionMatrix();
    cam.position.copy(toV3(at.x, at.y, this.eye + this.heightAt(at)));
    this.walk = { yaw, pitch, keys: new Set(), last: performance.now(), saved };
    this.applyWalkView();
  }

  stopWalk() {
    if (!this.walk) return;
    const cam = this.perspective;
    const { saved } = this.walk;
    this.walk = null;
    this.shiftK = 0;
    cam.fov = saved.fov;
    cam.near = saved.near;
    cam.updateProjectionMatrix();
    cam.position.copy(saved.pos);
    this.controls.target.copy(saved.target);
    this.controls.enabled = true;
    this.controls.update();
    this.dirty = true;
  }

  /** look around: screen pixels dragged */
  walkLook(dx: number, dy: number) {
    if (!this.walk) return;
    this.walk.yaw += dx * 0.004;
    // ±60°: weiter oben bzw. unten würde das verschobene Bild (stürzende Linien korrigiert) zu stark gedehnt
    this.walk.pitch = Math.max(-1.05, Math.min(1.05, this.walk.pitch + dy * 0.004));
    this.applyWalkView();
  }

  /** walking keys (W/A/S/D, arrows, Shift = faster) */
  walkKey(key: string, down: boolean): boolean {
    if (!this.walk) return false;
    const k = key.length === 1 ? key.toLowerCase() : key;
    if (!['w', 'a', 's', 'd', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Shift'].includes(k)) return false;
    if (down) this.walk.keys.add(k);
    else this.walk.keys.delete(k);
    this.walk.last = performance.now();
    return true;
  }

  /** step forward/back (m), e.g. from the mouse wheel */
  walkStep(dist?: number): boolean {
    const w = this.walk;
    if (!w) return false;
    const now = performance.now();
    const dt = Math.min(0.1, (now - w.last) / 1000);
    w.last = now;
    let f = 0;
    let r = 0;
    if (dist !== undefined) f = dist;
    else {
      const speed = (w.keys.has('Shift') ? 5 : 1.6) * dt; // walking ≈ 1.6 m/s, Shift ≈ 5 m/s
      if (w.keys.has('w') || w.keys.has('ArrowUp')) f += speed;
      if (w.keys.has('s') || w.keys.has('ArrowDown')) f -= speed;
      if (w.keys.has('d')) r += speed;
      if (w.keys.has('a')) r -= speed;
      if (w.keys.has('ArrowLeft')) w.yaw += 1.5 * dt;
      if (w.keys.has('ArrowRight')) w.yaw -= 1.5 * dt;
      if (!f && !r && !w.keys.has('ArrowLeft') && !w.keys.has('ArrowRight')) return false;
    }
    // scenario frame: x east, y north; three: (x, h, −y)
    const fx = Math.cos(w.yaw);
    const fy = Math.sin(w.yaw);
    const p = this.perspective.position;
    const x = p.x + fx * f + fy * r;
    const y = -p.z + fy * f - fx * r;
    p.set(x, this.eye + this.heightAt({ x, y }), -y);
    this.applyWalkView();
    return true;
  }

  /**
   * Fußgängerperspektive immer mit 2-Fluchtpunkt-Korrektur (Nutzer 29.11.2026): die Kamera bleibt waagerecht, der Blick nach oben
   * oder unten verschiebt nur den Bildausschnitt wie ein Shift-Objektiv – senkrechte Kanten bleiben bei jeder Blickhöhe senkrecht,
   * die Bildmitte zeigt in die gewählte Richtung.
   */
  private applyWalkView() {
    const w = this.walk!;
    const cam = this.perspective;
    this.patchShift();
    const dir = new THREE.Vector3(Math.cos(w.yaw), 0, -Math.sin(w.yaw));
    cam.lookAt(cam.position.clone().add(dir));
    cam.updateMatrixWorld();
    this.shiftK = Math.tan(w.pitch);
    cam.updateProjectionMatrix();
    this.dirty = true;
  }

  /** Drehung der Nordnadel in Grad (0 = Norden oben, im Uhrzeigersinn). */
  get azimuthDeg() {
    return (this.controls.getAzimuthalAngle() * 180) / Math.PI;
  }

  /** Norden oben. Klick: 320 ms mit Ausklang (1 − (1 − k)³); Taste N und reduzierte Bewegung: `instant` springt (02.12.2026). */
  northUp(instant = false) {
    const t = this.controls.target;
    const cam = this.camera;
    const offset = cam.position.clone().sub(t);
    const r = Math.hypot(offset.x, offset.z);
    const start = Math.atan2(offset.x, offset.z);
    const t0 = performance.now();
    const sofort = instant || (typeof matchMedia !== 'undefined' && matchMedia('(prefers-reduced-motion: reduce)').matches);
    const step = () => {
      const k = sofort ? 1 : Math.min(1, (performance.now() - t0) / 320);
      const a = start * Math.pow(1 - k, 3);
      cam.position.set(t.x + Math.sin(a) * r, cam.position.y, t.z + Math.cos(a) * r);
      cam.lookAt(t);
      this.controls.update();
      this.dirty = true;
      if (k < 1) requestAnimationFrame(step);
    };
    step();
  }

  rotateCamera(deltaAzimuthRad: number, deltaPolarRad = 0) {
    const t = this.controls.target;
    const offset = this.camera.position.clone().sub(t);
    const sph = new THREE.Spherical().setFromVector3(offset);
    sph.theta += deltaAzimuthRad;
    sph.phi = Math.max(0.05, Math.min(this.controls.maxPolarAngle, sph.phi + deltaPolarRad));
    offset.setFromSpherical(sph);
    this.camera.position.copy(t).add(offset);
    this.camera.lookAt(t);
    this.controls.update();
    this.dirty = true;
  }

  // ---------------- camera settings ----------------
  /** vertical field of view of the perspective camera (°) */
  fovDeg = 35;
  setFov(deg: number) {
    this.fovDeg = Math.max(10, Math.min(100, deg));
    this.perspective.fov = this.fovDeg;
    this.perspective.updateProjectionMatrix();
    this.dirty = true;
  }

  /** camera tilt: angle from the vertical (0° = straight down, 90° = horizontal), keeping direction and distance */
  setTilt(deg: number) {
    if (this.walk) return;
    const t = this.controls.target;
    const offset = this.camera.position.clone().sub(t);
    const sph = new THREE.Spherical().setFromVector3(offset);
    sph.phi = Math.max(0.01, Math.min(this.controls.maxPolarAngle, (deg * Math.PI) / 180));
    offset.setFromSpherical(sph);
    this.camera.position.copy(t).add(offset);
    this.camera.lookAt(t);
    this.controls.update();
    this.dirty = true;
  }

  /** current tilt from the vertical (°) */
  get tiltDeg() {
    const offset = this.camera.position.clone().sub(this.controls.target);
    return (new THREE.Spherical().setFromVector3(offset).phi * 180) / Math.PI;
  }

  /** zoom towards the target (f < 1 closer, f > 1 farther) */
  zoomCamera(f: number) {
    if (this.walk) return;
    if (this.camera === this.ortho) {
      this.ortho.zoom = Math.max(this.controls.minZoom ?? 0.1, Math.min(this.controls.maxZoom ?? 50, this.ortho.zoom / f));
      this.ortho.updateProjectionMatrix();
    } else {
      const t = this.controls.target;
      const offset = this.camera.position.clone().sub(t);
      const len = Math.max(this.controls.minDistance || 5, Math.min(this.controls.maxDistance || 5000, offset.length() * f));
      this.camera.position.copy(t).add(offset.setLength(len));
    }
    this.controls.update();
    this.dirty = true;
  }

  /** pan the view by a share of the viewing distance (dx right, dy forward) */
  panCamera(dx: number, dy: number) {
    if (this.walk) return;
    const t = this.controls.target;
    const dist = this.camera === this.ortho ? 200 / this.ortho.zoom : this.camera.position.distanceTo(t);
    const fwd = new THREE.Vector3();
    this.camera.getWorldDirection(fwd);
    fwd.y = 0;
    if (fwd.lengthSq() < 1e-6) fwd.set(0, 0, -1).applyQuaternion(this.camera.quaternion).setY(0);
    fwd.normalize();
    const right = new THREE.Vector3(-fwd.z, 0, fwd.x);
    const step = dist * 0.08;
    const d = right.multiplyScalar(dx * step).add(fwd.multiplyScalar(dy * step));
    this.camera.position.add(d);
    t.add(d);
    this.controls.update();
    this.dirty = true;
  }

  // ---------------- Boden ----------------
  // ---------------- 3D terrain relief ----------------
  /** height above the reference point (m) at a scenario position; null = flat ground */
  relief: HeightFn | null = null;
  /** terrain base of solids (object / context id → lift in m) */
  private reliefBase = new Map<string, number>();
  /**
   * Absolute elevation of the scenario reference point above sea level (NN), in m, from the elevation model (DEM).
   * The relief heights are measured from this datum, so absolute NN = reliefDatum + (relief height / base lift).
   * null when no absolute datum is available (relief off) – heights are then shown relative to the local ground.
   */
  private reliefDatum: number | null = null;
  /** further groups whose children are draped (map layers) */
  drapedRoots: THREE.Object3D[] = [];
  private lastGround: { w: number; h: number; texture: HTMLCanvasElement | null; center: Point2 } | null = null;

  /** switch the relief on/off (recreates ground, objects, context and setback areas on it) */
  setRelief(h: HeightFn | null) {
    if (h === this.relief) return;
    this.relief = h;
    this.reliefBase.clear();
    // dauerhafte Ebenen (Kartenebenen) auf die flache Lage zurücksetzen; das neue Relief legt sie im nächsten Bild wieder auf
    for (const root of this.drapedRoots)
      root.traverse((o) => {
        const g = (o as THREE.Mesh).geometry as THREE.BufferGeometry | undefined;
        if (g?.userData.flatPos) {
          (g.getAttribute('position').array as Float32Array).set(g.userData.flatPos);
          g.getAttribute('position').needsUpdate = true;
          g.userData.draped = false;
          g.computeBoundingSphere();
        }
        o.userData.reliefDone = false;
      });
    if (this.lastGround) this.setGround(this.lastGround.w, this.lastGround.h, this.lastGround.texture, this.lastGround.center);
    if (this.lastObjects) this.setObjects(this.lastObjects.objects, this.lastObjects.opts);
    if (this.lastContext) this.setContext(...this.lastContext);
    if (this.lastSetbacks) this.setSetbackAreas(this.lastSetbacks);
    this.dirty = true;
  }

  /** Maschenweite des Geländenetzes in m (feiner bei amtlichem DGM1) */
  reliefMesh = 4;

  // ---------------- Höhenlinien (contours.ts) ----------------
  private contourU = contourUniforms();
  private contoursOn = true;
  /**
   * Geländevorschau beim Ziehen einer Geländemodellierung (Hektar: Höhe live ziehen): nur die Bodennetze werden neu
   * angehoben (Höhe, Normalen, Schummerung) – Gebäude, Bäume und aufgelegte Flächen folgen erst beim Übernehmen
   * (setRelief). null = zurück auf das aktuelle Relief.
   */
  previewGround(fn: HeightFn | null) {
    const h = fn ?? this.relief;
    const lg = this.lastGround;
    if (!h || !lg) return;
    for (const c of this.ground.children) {
      const m = c as THREE.Mesh;
      const g = m.geometry as THREE.PlaneGeometry | undefined;
      if (!m.isMesh || !g || g.type !== 'PlaneGeometry' || !(g.parameters?.widthSegments > 1)) continue;
      const pos = g.getAttribute('position');
      for (let i = 0; i < pos.count; i++) pos.setZ(i, h(lg.center.x + pos.getX(i), lg.center.y + pos.getY(i)));
      pos.needsUpdate = true;
      g.computeVertexNormals();
      g.computeBoundingSphere();
      const mat = m.material as THREE.MeshBasicMaterial;
      if (mat.map && g.getAttribute('color')) shadeRelief(g, mat);
    }
    this.dirty = true;
  }

  clearContourHover() {
    if (this.contourU.uContourHover.value === -1e9) return;
    this.contourU.uContourHover.value = -1e9;
    this.dirty = true;
  }

  /** Höhenlinien auf dem 3D-Gelände ein/aus */
  setContours(on: boolean) {
    this.contoursOn = on;
    this.contourU.uContourOn.value = on && this.relief ? 1 : 0;
    if (!on) this.contourU.uContourHover.value = -1e9;
    this.dirty = true;
  }
  /** Abstand der Höhenlinien in m (0 = keine Linien, z. B. ohne Relief) */
  get contourInterval(): number {
    return this.relief && this.contoursOn ? this.contourU.uContourInterval.value : 0;
  }
  /**
   * Höhenlinie unter dem Mauszeiger (Hektar: Linie hervorheben, Höhe anzeigen). Gibt die absolute Höhe der nächsten Linie
   * zurück, wenn der Zeiger nahe genug an ihr liegt (≤ ¼ Linienabstand), sonst null; hebt sie zugleich hervor.
   */
  hoverContour(clientX: number, clientY: number): { level: number; abs: boolean } | null {
    const iv = this.contourInterval;
    let level: number | null = null;
    if (iv > 0) {
      const p = this.groundPoint(clientX, clientY);
      if (p) {
        const H = this.heightAt(p) + (this.reliefDatum ?? 0);
        const n = nearestContour(H, iv);
        if (Math.abs(H - n) <= iv * 0.25) level = n;
      }
    }
    const v = level ?? -1e9;
    if (this.contourU.uContourHover.value !== v) {
      this.contourU.uContourHover.value = v;
      this.dirty = true;
    }
    return level == null ? null : { level, abs: this.reliefDatum != null };
  }

  /** Brückendecks ersetzen (null = keine) */
  setBridges(grp: THREE.Group | null) {
    disposeObject(this.bridges);
    this.bridges.clear();
    if (grp) {
      grp.traverse((o) => {
        const m = (o as THREE.Mesh).material as THREE.Material | undefined;
        if (m) m.clippingPlanes = this.cutPlanes;
      });
      this.bridges.add(grp);
    }
    this.texturizeBridges();
    this.dirty = true;
  }

  /** Bodenbild (Karte/Luftbild) des Ausschnitts – bisher auch auf den Deckoberseiten, seit 04.12.2026 nicht mehr */
  private groundTex: { tex: THREE.Texture; x0: number; y0: number; w: number; h: number } | null = null;
  /**
   * Brücken in der Bildsprache der Umgebungsgebäude (Nutzer 04.12.2026: „fallen stark raus“): Körper in der Gebäudefarbe,
   * Fahrbahn in der Farbe der Wege, dünne Kanten wie die Gebäude. Kein Kartenbild auf der Oberseite – das zeigte Gleise und
   * Wasser darunter verzerrt und dunkel. Nach jedem Wechsel von Farbmodus oder Modellart neu (über setGround).
   */
  private texturizeBridges() {
    const edges: THREE.Object3D[] = [];
    this.bridges.traverse((o) => {
      if (o.userData.bridgeEdge) edges.push(o);
    });
    for (const e of edges) {
      e.removeFromParent();
      disposeObject(e);
    }
    const meshes: THREE.Mesh[] = [];
    this.bridges.traverse((o) => {
      const m = o as THREE.Mesh;
      if (m.isMesh) meshes.push(m);
    });
    for (const m of meshes) {
      const old = m.material as THREE.Material;
      const top = !!m.userData.deckTop;
      m.material = new THREE.MeshLambertMaterial({ color: top ? COLORS.outdoorPaved : COLORS.context, side: THREE.DoubleSide, clippingPlanes: this.cutPlanes });
      old.dispose();
      if (top || sceneTheme.contextEdgeOpacity <= 0) continue;
      const eg = new THREE.EdgesGeometry(m.geometry, 35);
      const line = new THREE.LineSegments(
        eg,
        new THREE.LineBasicMaterial({ color: COLORS.contextEdge, transparent: true, opacity: sceneTheme.contextEdgeOpacity, clippingPlanes: this.cutPlanes })
      );
      line.userData.bridgeEdge = true;
      line.raycast = () => {};
      m.parent?.add(line);
    }
  }

  /** terrain height (0 without relief) */
  heightAt(p: Point2): number {
    return this.relief ? this.relief(p.x, p.y) : 0;
  }

  /** Sockelhöhe eines Körpers, sofern er schon auf dem Gelände steht (undefined: ohne Relief oder noch nicht aufgelegt) */
  liftOf(id: string): number | undefined {
    return this.relief ? this.reliefBase.get(id) : undefined;
  }

  /** base lift of a building / context building (0 without relief) */
  baseOf(id: string | undefined): number {
    return id ? this.reliefBase.get(id) ?? 0 : 0;
  }

  /** puts every newly built child of the scene groups on the terrain once */
  private reliefPass() {
    const h = this.relief!;
    let any = false;
    for (const root of [this.objects, this.context, this.setbackGroup, this.parcelGroup, this.analysis, this.envBands, this.facades, this.overlay, this.hoverGroup, ...this.drapedRoots]) {
      for (const c of root.children) {
        if (c.userData.reliefDone) continue;
        c.userData.reliefDone = true;
        any = true;
        const solidId = c.userData.isBuilding ? c.userData.objectId : c.userData.contextId ?? c.userData.solidOf;
        if (c.userData.isBuilding || c.userData.contextId) {
          const base = baseHeight(c, h, c.userData.isBuilding ? 'max' : 'min');
          c.position.y += base;
          this.reliefBase.set(String(solidId), base);
          if (c.userData.isBuilding) this.addPlinthSkirt(c, h, base);
          // Kontaktschatten und Bodenkontur folgen dem Gelände Punkt für Punkt statt der Gebäudebasis (wie Hektar):
          // sonst lagen sie am Hang unter dem Boden
          const follow: THREE.Object3D[] = [];
          c.traverse((o) => {
            if (o.userData.category === 'contact-shadow' || o.userData.category === 'ground-contour') follow.push(o);
          });
          for (const o of follow) {
            drape(o, (x, y) => h(x, y) - base, 0);
            o.visible = true;
          }
        } else if (c.userData.solidOf) {
          c.position.y += this.baseOf(String(c.userData.solidOf));
        } else if (c.userData.isModel) {
          // importiertes 3D-Modell als Ganzes anheben – nicht Punkt für Punkt auflegen (verbog die geteilte Geometrie und hob das
          // Modell in die Luft, Nutzer 03.12.2026)
          const base = this.modelBase(c);
          c.position.y += base;
          this.reliefBase.set(String(c.userData.objectId), base);
        } else {
          drape(c, h, 0.03);
          if (c.userData.redash) (c as LineSegments2).computeLineDistances();
        }
      }
    }
    if (any) this.dirty = true;
  }

  /**
   * Sockel eines geplanten Gebäudes am Hang (Nutzer 30.11.2026): die Gebäudebasis liegt auf dem höchsten Geländepunkt; wo das
   * Gelände tiefer liegt, läuft eine Wand vom Erdgeschoss bis zum Gelände (Sichtbeton) – das Gebäude schwebt nicht.
   */
  private addPlinthSkirt(c: THREE.Object3D, h: HeightFn, base: number) {
    const b = this.lastObjects?.objects.find((o) => o.id === c.userData.objectId);
    if (!b || b.type !== 'building') return;
    const ring = footprintPolygon((b as BuildingObject).footprint);
    if (ring.length < 3) return;
    c.updateWorldMatrix(true, false);
    const w = new THREE.Vector3();
    const depthAt = (p: { x: number; y: number }) => {
      w.set(p.x, 0, -p.y);
      c.localToWorld(w);
      return h(w.x, -w.z) - base;
    };
    const pos: number[] = [];
    let any = false;
    const STEP = 1.0;
    for (let i = 0; i < ring.length; i++) {
      const p = ring[i]!, q = ring[(i + 1) % ring.length]!;
      const L = Math.hypot(q.x - p.x, q.y - p.y);
      const k = Math.max(1, Math.ceil(L / STEP));
      for (let j = 0; j < k; j++) {
        const a = { x: p.x + ((q.x - p.x) * j) / k, y: p.y + ((q.y - p.y) * j) / k };
        const e = { x: p.x + ((q.x - p.x) * (j + 1)) / k, y: p.y + ((q.y - p.y) * (j + 1)) / k };
        const da = Math.min(0, depthAt(a)) - 0.05, de = Math.min(0, depthAt(e)) - 0.05;
        if (da > -0.1 && de > -0.1) continue;
        any = true;
        // Viereck von der Geländelinie bis zur Basis (y = 0), etwas hinter die Wandflucht, damit keine Fuge flackert
        pos.push(a.x, da, -a.y, e.x, de, -e.y, e.x, 0, -e.y, a.x, da, -a.y, e.x, 0, -e.y, a.x, 0, -a.y);
      }
    }
    if (!any) return;
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.computeVertexNormals();
    const m = new THREE.Mesh(g, new THREE.MeshLambertMaterial({ color: matOf('concrete').color, side: THREE.DoubleSide }));
    m.userData.category = 'building-plinth';
    m.userData.noBase = true;
    m.castShadow = true;
    m.receiveShadow = true;
    c.add(m);
  }

  /** absolute elevation of the reference point above sea level (NN); null = no datum (heights shown relative) */
  setReliefDatum(nn: number | null) {
    if (nn === this.reliefDatum) return;
    this.reliefDatum = nn;
    this.contourU.uContourDatum.value = nn ?? 0;
    this.updateHeightLabels();
  }

  // ---------------- "Höhen" display mode: NN height labels ----------------
  private heightLabelsDirty = false;

  /** terrain base of a building group: the cached relief lift, or computed on the fly (relief applied lazily) */
  private buildingBase(id: string, grp: THREE.Object3D): number {
    if (!this.relief) return 0;
    const cached = this.reliefBase.get(id);
    return cached ?? baseHeight(grp, this.relief, 'max');
  }

  /**
   * Rebuild the NN height labels. Active only in the "heights" display mode. Labels, over NN when a datum is known:
   *  · each building's roof (per section when sections differ in height)
   *  · the terrain at a few reference points
   *  · the neighbour / context buildings' roofs
   * Heights are absolute (above sea level) when the relief and its datum are available, otherwise relative to the
   * local ground (0) – the UI states the assumption.
   */
  /** Umgebungsbebauung in der Darstellung „Höhen“ nach Höhe färben (Nutzer 02.12.2026), sonst das eigene Material zurück */
  private static contextHeightMats = new Map<string, THREE.MeshLambertMaterial>();
  private tintContextByHeight(on: boolean) {
    for (const [id, grp] of this.contextGroups) {
      const h = this.contextInfo.get(id)?.height ?? 0;
      grp.traverse((o) => {
        const m = o as THREE.Mesh;
        if (!m.isMesh || m.userData.category !== 'context') return;
        if (on) {
          if (!m.userData.vorHoehe) m.userData.vorHoehe = m.material;
          const c = heightClassColor(h);
          let mat = SceneView.contextHeightMats.get(c);
          if (!mat) SceneView.contextHeightMats.set(c, (mat = new THREE.MeshLambertMaterial({ color: new THREE.Color(c), clippingPlanes: this.cutPlanes })));
          m.material = mat;
        } else if (m.userData.vorHoehe) {
          m.material = m.userData.vorHoehe as THREE.Material;
          delete m.userData.vorHoehe;
        }
      });
    }
    this.dirty = true;
  }

  private updateHeightLabels() {
    this.heightLabels.children.forEach((c) => ((c as THREE.Sprite).material as THREE.SpriteMaterial)?.map?.dispose());
    disposeObject(this.heightLabels);
    this.heightLabels.clear();
    const colorBy = this.lastObjects?.opts.colorBy;
    this.heightLabels.visible = colorBy === 'heights';
    this.tintContextByHeight(colorBy === 'heights');
    if (colorBy !== 'heights') {
      this.dirty = true;
      return;
    }
    const datum = this.reliefDatum;
    const abs = this.relief != null && datum != null; // absolute NN available
    const fmt = (v: number) => (abs ? `+${formatNumber(v, 2)}` : `${formatNumber(v, 2)} m`);
    const add = (world: THREE.Vector3, text: string, variant: HeightLabelVariant, prio: number) => {
      const sp = this.heightLabelSprite(text, variant);
      sp.position.copy(world);
      sp.userData.prio = prio;
      this.heightLabels.add(sp);
    };

    // own buildings: roof height over NN, per section when they differ
    for (const o of this.lastObjects?.objects ?? []) {
      if (o.type !== 'building' || o.properties?.isVisible === false) continue;
      const grp = this.objectGroups.get(o.id);
      if (!grp) continue;
      grp.updateWorldMatrix(true, false);
      const base = this.buildingBase(o.id, grp);
      const d = o.detailing;
      const blocks = d.type === 'detailed' ? d.blocks : [];
      const tops = blocks.map((bl) => (bl.zOffset ?? 0) + (bl.numberOfFloors > 0 ? bl.firstFloorHeight + (bl.numberOfFloors - 1) * bl.floorHeight : 0));
      const perSection = blocks.length > 1 && Math.max(...tops) - Math.min(...tops) > 0.5;
      if (perSection) {
        blocks.forEach((bl, i) => {
          if (!bl.centerline.length) return;
          const cx = bl.centerline.reduce((s, p) => s + p.x, 0) / bl.centerline.length;
          const cy = bl.centerline.reduce((s, p) => s + p.y, 0) / bl.centerline.length;
          const w = grp.localToWorld(toV3(cx, cy, 0));
          w.y = base + tops[i];
          add(w, fmt(base + tops[i] + (datum ?? 0)), 'section', 1);
        });
      } else {
        const poly = footprintPolygon(o.footprint);
        const cx = poly.reduce((s, p) => s + p.x, 0) / poly.length;
        const cy = poly.reduce((s, p) => s + p.y, 0) / poly.length;
        const top = buildingHeight(o);
        const w = grp.localToWorld(toV3(cx, cy, 0));
        w.y = base + top;
        add(w, fmt(base + top + (datum ?? 0)), 'building', 0);
      }
    }

    // terrain reference points (absolute NN only; on flat ground every point is 0)
    if (abs) {
      const { w, h } = this.extent;
      const c = this.extentCenter;
      const pts: Point2[] = [
        c,
        { x: c.x - w / 4, y: c.y - h / 4 },
        { x: c.x + w / 4, y: c.y - h / 4 },
        { x: c.x - w / 4, y: c.y + h / 4 },
        { x: c.x + w / 4, y: c.y + h / 4 }
      ];
      for (const p of pts) {
        const g = this.heightAt(p);
        add(toV3(p.x, p.y, g), fmt(g + (datum ?? 0)), 'terrain', 2);
      }
    }

    // neighbour / context buildings: roof height over NN
    for (const [id, info] of this.contextInfo) {
      const grp = this.contextGroups.get(id);
      if (!grp || !grp.visible || info.height <= 0.01) continue;
      const box = new THREE.Box3();
      grp.traverse((m) => {
        const mesh = m as THREE.Mesh;
        if (mesh.isMesh && mesh.userData.category === 'context') box.expandByObject(mesh);
      });
      if (box.isEmpty()) continue;
      const c = box.getCenter(new THREE.Vector3());
      const base = this.buildingBase(id, grp);
      add(new THREE.Vector3(c.x, base + info.height, c.z), fmt(base + info.height + (datum ?? 0)), 'context', 3);
    }

    this.heightLabelsDirty = true;
    this.layoutHeightLabels();
    this.dirty = true;
  }

  /** project a world point to canvas pixels; visible = in front of the camera and within the viewport */
  private projectWorld(v: THREE.Vector3): { x: number; y: number; visible: boolean } {
    const p = v.clone().project(this.camera);
    const r = this.renderer.domElement.getBoundingClientRect();
    return { x: ((p.x + 1) / 2) * r.width, y: ((1 - p.y) / 2) * r.height, visible: p.z > -1 && p.z < 1 && p.x >= -1.05 && p.x <= 1.05 && p.y >= -1.05 && p.y <= 1.05 };
  }

  // Grenzpunkte (Designsystem D): an den Ecken von Grundstücksgrenze und generativer Zone, konstante Bildschirmgröße
  private cornerPoints: THREE.Sprite[] = [];
  private layoutCornerPoints() {
    if (!this.cornerPoints.length) return;
    const root = (o: THREE.Object3D) => {
      while (o.parent) o = o.parent;
      return o;
    };
    this.cornerPoints = this.cornerPoints.filter((sp) => root(sp) === this.scene);
    // Verdeckung über den Tiefentest; damit der Ring nicht im Boden steckt, hebt er sich um seinen Radius entlang der
    // Senkrechten, soweit die Bildschirm-Oben-Richtung nach oben zeigt (Draufsicht: 0, flacher Blick: voller Radius)
    const h = this.renderer.domElement.clientHeight || 600;
    const camPos = this.camera.getWorldPosition(new THREE.Vector3());
    const w = new THREE.Vector3();
    for (const sp of this.cornerPoints) {
      const px = sp.userData.px as number;
      const sc = this.spriteScaleForPx(px);
      sp.scale.set(sc, sc, 1);
      const base = sp.userData.base as THREE.Vector3;
      sp.position.copy(base);
      let perPx: number;
      if (this.camera instanceof THREE.PerspectiveCamera) {
        sp.parent!.localToWorld(w.copy(base));
        perPx = (2 * w.distanceTo(camPos) * Math.tan(THREE.MathUtils.degToRad(this.camera.fov) / 2)) / h;
      } else {
        const o = this.camera as THREE.OrthographicCamera;
        perPx = (o.top - o.bottom) / (h * o.zoom);
      }
      // zur Kamera hin statt nach oben versetzen (Nutzer 22.11.2026: Punkte schwebten über der Linie): auf dem Bildschirm
      // bleibt der Ring genau auf der Ecke, steckt aber nicht im Boden oder in der Linie
      sp.parent!.localToWorld(w.copy(base));
      const toCam = camPos.clone().sub(w).normalize().multiplyScalar((px / 2) * perPx + 0.05);
      sp.parent!.worldToLocal(w.add(toCam));
      sp.position.copy(w);
    }
  }

  private addCornerPoints(grp: THREE.Group, poly: Point2[], y: number, kind: 'grenzpunkt' | 'eckpunkt' = 'grenzpunkt') {
    const tex = SceneView.markerTexture(kind);
    const ring = poly.length > 1 && poly[0].x === poly[poly.length - 1].x && poly[0].y === poly[poly.length - 1].y ? poly.slice(0, -1) : poly;
    for (const p of ring) {
      const sp = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, depthTest: true, depthWrite: false, sizeAttenuation: false, transparent: true }));
      // 12 px Sprite → Ringgriff ≈ 10 px Außendurchmesser mit ≈ 2 px violettem Ring (Textur: Radius 21 + Strich 10 von 64)
      sp.userData.px = 12;
      sp.userData.category = 'zone-corner';
      const sc = this.spriteScaleForPx(12);
      sp.scale.set(sc, sc, 1);
      sp.userData.base = toV3(p.x, p.y, y + 0.1);
      sp.position.copy(sp.userData.base);
      sp.renderOrder = 3;
      grp.add(sp);
      this.cornerPoints.push(sp);
    }
  }

  /** keep the NN labels at a constant on-screen size and hide ones that would overlap (buildings win over context) */
  private layoutHeightLabels() {
    const items = [...this.heightLabels.children] as THREE.Sprite[];
    items.sort((a, b) => (a.userData.prio ?? 0) - (b.userData.prio ?? 0));
    const kept: { x: number; y: number }[] = [];
    const MINX = 58;
    const MINY = 18;
    for (const sp of items) {
      const s = this.projectWorld(sp.position);
      if (!s.visible) {
        sp.visible = false;
        continue;
      }
      const clash = kept.some((k) => Math.abs(k.x - s.x) < MINX && Math.abs(k.y - s.y) < MINY);
      sp.visible = !clash;
      if (clash) continue;
      kept.push(s);
      const sc = this.spriteScaleForPx(sp.userData.px as number);
      sp.scale.set(sc * (sp.userData.aspect as number), sc, 1);
    }
  }

  /** a rounded-pill text sprite (constant on-screen size) for an NN height label */
  private heightLabelSprite(text: string, variant: HeightLabelVariant): THREE.Sprite {
    const style = HEIGHT_LABEL_STYLES[variant];
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const fs = 26;
    const padX = 13;
    const padY = 7;
    // Canvas kennt keine CSS-Variablen: Schrift direkt nennen. Höhen sind Werte → Geist Mono Variable 500 (Website-Sprache 18.11.)
    const font = `500 ${fs}px 'Geist Variable', Geist, sans-serif`; // Werte seit 27.11.2026 in Geist statt Geist Mono
    const measure = document.createElement('canvas').getContext('2d')!;
    measure.font = font;
    const tw = Math.ceil(measure.measureText(text).width);
    const cw = tw + padX * 2;
    const ch = fs + padY * 2;
    const canvas = document.createElement('canvas');
    canvas.width = Math.ceil(cw * dpr);
    canvas.height = Math.ceil(ch * dpr);
    const g = canvas.getContext('2d')!;
    g.scale(dpr, dpr);
    // Marke statt Pille: Radius ≈ 4 px bei der dargestellten Höhe von 22 px (Wertmarke der Website)
    const r = 8;
    g.beginPath();
    g.moveTo(r, 0);
    g.arcTo(cw, 0, cw, ch, r);
    g.arcTo(cw, ch, 0, ch, r);
    g.arcTo(0, ch, 0, 0, r);
    g.arcTo(0, 0, cw, 0, r);
    g.closePath();
    g.fillStyle = style.bg;
    g.fill();
    g.lineWidth = 2;
    g.strokeStyle = style.border;
    g.stroke();
    g.font = font;
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.fillStyle = style.text;
    g.fillText(text, cw / 2, ch / 2 + 1);
    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.anisotropy = this.renderer.capabilities.getMaxAnisotropy();
    const mat = new THREE.SpriteMaterial({ map: tex, depthTest: false, depthWrite: false, transparent: true, sizeAttenuation: false });
    const sp = new THREE.Sprite(mat);
    sp.renderOrder = 30;
    sp.raycast = () => {};
    sp.userData.px = 22;
    sp.userData.aspect = cw / ch;
    return sp;
  }

  setGround(w: number, h: number, texture: HTMLCanvasElement | null, center: Point2 = { x: 0, y: 0 }) {
    this.lastGround = { w, h, texture, center };
    disposeObject(this.ground);
    this.ground.clear();
    const extentChanged = this.extent.w !== w || this.extent.h !== h || this.extentCenter.x !== center.x || this.extentCenter.y !== center.y;
    this.extent = { w, h };
    this.extentCenter = center;
    this.updateCutPlanes();
    if (extentChanged) {
      // Loch der Außenkarte und Zuschnitt der Umgebungsgebäude hängen am Ausschnitt
      if (this.lastSurround) this.setSurround(...this.lastSurround);
      if (this.lastContext) this.setContext(...this.lastContext);
      if (this.lastParcels) this.setParcels(this.lastParcels);
    }
    this.ground.position.copy(toV3(center.x, center.y, 0));
    let mat: THREE.Material;
    if (texture) {
      // the map texture is shown unlit, i.e. exactly in the style colours (a lit texture with an exposure correction
      // drifted ~4 % too bright and took the sun's tint); shadows come from a ShadowMaterial layer just above it
      const tex = new THREE.CanvasTexture(texture);
      tex.colorSpace = THREE.SRGBColorSpace;
      tex.anisotropy = this.renderer.capabilities.getMaxAnisotropy();
      mat = new THREE.MeshBasicMaterial({ map: tex });
      this.groundMaterial = null;
      this.groundTex = { tex, x0: center.x - w / 2, y0: center.y - h / 2, w, h };
    } else {
      const lambert = new THREE.MeshLambertMaterial({ color: COLORS.terrain });
      this.groundMaterial = lambert;
      this.groundTex = null;
      mat = lambert;
      this.updateGroundExposure();
    }
    // relief: a grid displaced by the terrain heights (PlaneGeometry local z → world up after the −90° turn)
    const relief = this.relief;
    const groundGeo = () => {
      if (!relief) return new THREE.PlaneGeometry(w, h);
      const cap = this.reliefMesh < 4 ? 640 : 220;
      const sx = Math.max(2, Math.min(cap, Math.round(w / this.reliefMesh)));
      const sy = Math.max(2, Math.min(cap, Math.round(h / this.reliefMesh)));
      const g = new THREE.PlaneGeometry(w, h, sx, sy);
      const pos = g.getAttribute('position');
      for (let i = 0; i < pos.count; i++) pos.setZ(i, relief(center.x + pos.getX(i), center.y + pos.getY(i)));
      pos.needsUpdate = true;
      g.computeVertexNormals();
      return g;
    };
    const plane = new THREE.Mesh(groundGeo(), mat);
    this.texturizeBridges();
    if (relief && texture) shadeRelief(plane.geometry, mat as THREE.MeshBasicMaterial);
    if (relief) {
      // Höhenlinien: Abstand nach dem Höhenunterschied im Ausschnitt
      const pz = plane.geometry.getAttribute('position');
      let zlo = Infinity, zhi = -Infinity;
      for (let i = 0; i < pz.count; i++) {
        const z = pz.getZ(i);
        if (z < zlo) zlo = z;
        if (z > zhi) zhi = z;
      }
      this.contourU.uContourInterval.value = contourStep(zhi - zlo);
      this.contourU.uContourDatum.value = this.reliefDatum ?? 0;
      this.contourU.uContourOn.value = this.contoursOn ? 1 : 0;
      installContours(mat as THREE.MeshBasicMaterial | THREE.MeshLambertMaterial, this.contourU);
    } else this.contourU.uContourOn.value = 0;
    // tiefster Punkt des Geländes → Außenkarte darunter legen
    {
      const pos = plane.geometry.getAttribute('position');
      let lo = 0;
      if (relief) for (let i = 0; i < pos.count; i++) lo = Math.min(lo, pos.getZ(i));
      this.reliefMin = lo;
      for (const c of this.surround.children) c.position.y = this.surroundY();
    }
    plane.rotation.x = -Math.PI / 2;
    plane.receiveShadow = true;
    plane.userData.category = 'ground';
    this.ground.add(plane);
    if (texture) {
      // cast shadows on the ground: ≈ ground × 0.78 in the shadow (rgb 197 on 253)
      // polygonOffset: die Schattenebene gewinnt immer gegen das Kartenbild – sonst fehlt der Schatten auf dem
      // verschobenen 3D-Gelände (Nutzer 11.11.2026: „Sobald 3D Gelände an ist, fehlt der Schatten komplett“)
      const shadow = new THREE.Mesh(groundGeo(), new THREE.ShadowMaterial({ color: sceneTheme.shadowColor, opacity: sceneTheme.shadowOpacity, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2, depthWrite: false }));
      shadow.rotation.x = -Math.PI / 2;
      shadow.position.y = relief ? 0.05 : 0.01;
      shadow.receiveShadow = true;
      shadow.userData.category = 'ground';
      this.ground.add(shadow);
    }
    // Gelände-Sockel (Schnittkante): wird umgekehrt zur Außenkarte ein-/ausgeblendet – sichtbar beim Blick auf das
    // Modell, weg sobald die blasse Karte erscheint (Nutzer 11.11.2026)
    this.plinthMats = [];
    const plinthMat = () => {
      const m = new THREE.MeshLambertMaterial({ color: COLORS.terrainSide, side: THREE.DoubleSide, transparent: true });
      this.plinthMats.push(m);
      return m;
    };
    const thickness = Math.max(12, Math.min(w, h) * 0.04);
    let slabBottom = -thickness - 0.05;
    if (!relief) {
      const slab = new THREE.Mesh(new THREE.BoxGeometry(w, thickness, h), plinthMat());
      slab.position.y = -thickness / 2 - 0.05;
      slab.userData.category = 'ground';
      this.ground.add(slab);
    } else {
      // plinth with the terrain cut on its sides (like a site model): walls from the terrain edge down to a common base
      const n = 120;
      const edge: Point2[] = [];
      for (let i = 0; i < n; i++) edge.push({ x: -w / 2 + (w * i) / n, y: -h / 2 });
      for (let i = 0; i < n; i++) edge.push({ x: w / 2, y: -h / 2 + (h * i) / n });
      for (let i = 0; i < n; i++) edge.push({ x: w / 2 - (w * i) / n, y: h / 2 });
      for (let i = 0; i < n; i++) edge.push({ x: -w / 2, y: h / 2 - (h * i) / n });
      const tops = edge.map((p) => relief(center.x + p.x, center.y + p.y));
      const bottom = Math.min(...tops) - thickness;
      const pos: number[] = [];
      edge.forEach((p, i) => {
        const q = edge[(i + 1) % edge.length];
        const t0 = tops[i];
        const t1 = tops[(i + 1) % edge.length];
        const A = [p.x, t0, -p.y];
        const B = [q.x, t1, -q.y];
        const C = [q.x, bottom, -q.y];
        const D = [p.x, bottom, -p.y];
        pos.push(...A, ...D, ...C, ...A, ...C, ...B);
      });
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
      g.computeVertexNormals();
      const skirt = new THREE.Mesh(g, plinthMat());
      skirt.userData.category = 'ground';
      this.ground.add(skirt);
      const floor = new THREE.Mesh(new THREE.PlaneGeometry(w, h), plinthMat());
      floor.rotation.x = Math.PI / 2;
      floor.position.y = bottom;
      floor.userData.category = 'ground';
      this.ground.add(floor);
      slabBottom = bottom;
    }
    this.ground.add(this.slabDropShadow(w, h, slabBottom));
    this.sun.shadow.camera.left = -w * 0.75;
    this.sun.shadow.camera.right = w * 0.75;
    this.sun.shadow.camera.top = h * 0.75;
    this.sun.shadow.camera.bottom = -h * 0.75;
    this.sun.shadow.camera.far = 6000;
    // normalBias = 1.5 shadow-map texels
    this.sun.shadow.normalBias = ((2 * Math.max(w, h) * 0.75) / SHADOW_MAP) * 1.5;
    this.sun.shadow.camera.updateProjectionMatrix();
    this.sun.target.position.copy(toV3(center.x, center.y, 0));
    this.updateOrthoFrustum();
    this.dirty = true;
  }

  /**
   * Blasse Karte außerhalb des Projektbereichs (Nutzer 11.11.2026, wie bei Spacio): eine große, halbdurchsichtige
   * Karten-Ebene knapp unter dem Projektpad. Der scharfe Projektboden (setGround) liegt darüber und verdeckt die
   * Mitte; ringsum erscheint die Umgebung blass bis zum Horizont.
   */
  private lastSurround: [number, number, HTMLCanvasElement | null, Point2] | null = null;
  setSurround(w: number, h: number, texture: HTMLCanvasElement | null, center: Point2 = { x: 0, y: 0 }) {
    this.lastSurround = [w, h, texture, center];
    disposeObject(this.surround);
    this.surround.clear();
    if (texture) {
      const tex = new THREE.CanvasTexture(texture);
      tex.colorSpace = THREE.SRGBColorSpace;
      tex.anisotropy = this.renderer.capabilities.getMaxAnisotropy();
      const mat = new THREE.MeshBasicMaterial({ map: tex, transparent: true, opacity: SURROUND_OPACITY, depthWrite: false });
      // mit Loch in Größe des Projektbodens (22.11.2026): vorher lag die Außenkarte 12 cm unter dem ganzen Boden durch
      // und flimmerte beim Rauszoomen mit ihm (zu geringe Tiefengenauigkeit für den Abstand)
      const outer = new THREE.Shape([
        new THREE.Vector2(-w / 2, -h / 2),
        new THREE.Vector2(w / 2, -h / 2),
        new THREE.Vector2(w / 2, h / 2),
        new THREE.Vector2(-w / 2, h / 2)
      ]);
      const pw = this.extent.w;
      const ph = this.extent.h;
      if (pw > 1 && ph > 1 && pw < w && ph < h) {
        const ox = this.extentCenter.x - center.x;
        const oy = this.extentCenter.y - center.y;
        outer.holes.push(
          new THREE.Path([new THREE.Vector2(ox - pw / 2, oy - ph / 2), new THREE.Vector2(ox - pw / 2, oy + ph / 2), new THREE.Vector2(ox + pw / 2, oy + ph / 2), new THREE.Vector2(ox + pw / 2, oy - ph / 2)])
        );
      }
      const geo = new THREE.ShapeGeometry(outer);
      const gp = geo.getAttribute('position');
      const uv = new Float32Array(gp.count * 2);
      for (let i = 0; i < gp.count; i++) {
        uv[i * 2] = (gp.getX(i) + w / 2) / w;
        uv[i * 2 + 1] = (gp.getY(i) + h / 2) / h;
      }
      geo.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
      const plane = new THREE.Mesh(geo, mat);
      plane.rotation.x = -Math.PI / 2;
      plane.position.copy(toV3(center.x, center.y, this.surroundY()));
      plane.renderOrder = -1;
      plane.raycast = () => {};
      plane.userData.category = 'surround';
      this.surround.add(plane);
      this.surroundMat = mat;
    } else this.surroundMat = null;
    this.updateSurroundFade();
    this.dirty = true;
  }

  private surroundMat: THREE.MeshBasicMaterial | null = null;
  /** tiefste Geländehöhe im Projektboden (3D-Gelände), sonst 0 – die Außenkarte liegt knapp darunter */
  private reliefMin = 0;
  /** Höhe der Außenkarte: unter dem tiefsten Punkt des Projektbodens, sonst schneidet sie das Gelände und scheint durch */
  private surroundY() {
    return Math.min(0, this.reliefMin) - 0.12;
  }
  /**
   * Schnittebenen an der Kante des Ausschnitts, 0,25 m nach innen (22.11.2026, wie Hektars cutBounds): Umgebungsgebäude,
   * die über die Kante ragen, enden bündig mit dem Geländeblock. Die Gebäude selbst werden geometrisch zugeschnitten
   * (cutToBox, mit geschlossener Schnittfläche); die Ebenen schneiden nur noch die flachen Kontaktschatten.
   */
  private cutPlanes = [new THREE.Plane(), new THREE.Plane(), new THREE.Plane(), new THREE.Plane()];
  /** Ausschnitt 0,25 m nach innen in Weltkoordinaten; null solange kein Gelände gesetzt ist */
  private cutBox() {
    const { w, h } = this.extent;
    if (!(w > 1 && h > 1)) return null;
    const I = 0.25;
    const c = this.extentCenter;
    return { xMin: c.x - w / 2 + I, xMax: c.x + w / 2 - I, zMin: -(c.y + h / 2) + I, zMax: -(c.y - h / 2) - I };
  }
  private updateCutPlanes() {
    const I = 0.25;
    const { w, h } = this.extent;
    const c = this.extentCenter;
    const [xMin, xMax, yMin, yMax] = [c.x - w / 2 + I, c.x + w / 2 - I, c.y - h / 2 + I, c.y + h / 2 - I];
    // Welt: x = x, z = −y (toV3); behalten wird n·p + d ≥ 0
    this.cutPlanes[0].set(new THREE.Vector3(1, 0, 0), -xMin);
    this.cutPlanes[1].set(new THREE.Vector3(-1, 0, 0), xMax);
    this.cutPlanes[2].set(new THREE.Vector3(0, 0, -1), -yMin); // y ≥ yMin ⇔ −z ≥ yMin
    this.cutPlanes[3].set(new THREE.Vector3(0, 0, 1), yMax); // y ≤ yMax ⇔ z ≥ −yMax
    this.dirty = true;
  }
  /** Sockel-/Schnittkanten-Materialien des Geländes (umgekehrt zur Außenkarte eingeblendet) */
  private plinthMats: THREE.Material[] = [];
  private slabShadow: { mesh: THREE.Mesh; under: number } | null = null;
  /**
   * Weicher Schlagschatten unter dem Geländeblock (22.11.2026, wie Hektars „slab drop shadow“): eine Ebene 7 % je Seite
   * größer als der Block, 0,5 m unter der Sockelunterkante, Deckkraft 0,13; im Bild ein Alpha-Verlauf (1 − d/r)² von der
   * Blockkante nach außen. Blendet wie der Sockel aus, sobald die blasse Umgebungskarte erscheint (Nutzer 22.11.2026).
   */
  private slabDropShadow(w: number, h: number, bottom: number) {
    const MARGIN = 0.07;
    const N = 256;
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = N;
    const ctx = canvas.getContext('2d');
    if (ctx) {
      const r = (MARGIN / (1 + 2 * MARGIN)) * N;
      const img = ctx.createImageData(N, N);
      for (let y = 0; y < N; y++)
        for (let x = 0; x < N; x++) {
          const dx = Math.max(r - x, x - (N - 1 - r), 0);
          const dy = Math.max(r - y, y - (N - 1 - r), 0);
          const a = Math.max(0, 1 - Math.hypot(dx, dy) / r);
          const i = (y * N + x) * 4;
          img.data[i] = 0x0c;
          img.data[i + 1] = 0x24;
          img.data[i + 2] = 0x1d; // Tiefgrün statt Schwarz: Schatten im Farbton der Marke
          img.data[i + 3] = Math.round(255 * a * a);
        }
      ctx.putImageData(img, 0, 0);
    }
    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = THREE.SRGBColorSpace;
    const mat = new THREE.MeshBasicMaterial({ map: tex, transparent: true, opacity: sceneTheme.slabShadowOpacity, depthWrite: false });
    const m = new THREE.Mesh(new THREE.PlaneGeometry(w * (1 + 2 * MARGIN), h * (1 + 2 * MARGIN)), mat);
    m.rotation.x = -Math.PI / 2;
    m.position.y = bottom - 0.5;
    this.slabShadow = { mesh: m, under: bottom - 0.5 };
    m.renderOrder = -1;
    m.raycast = () => {};
    return m;
  }
  /**
   * Außenkarte beim Reinzoomen ausblenden (Nutzer 11.11.2026, wie bei Spacio): sonst schneidet die flache Karten-
   * Ebene das 3D-Gelände. Blendet sehr früh aus – beim Blick auf das ganze Modell (≈ 1,15·Plattenseite) ist die
   * Umgebung schon leer; die Karte erscheint erst beim weiten Rauszoomen (voll ab ≈ 2,4·Plattenseite, weg ab ≈ 1,3).
   */
  private updateSurroundFade() {
    const span = Math.max(this.extent.w, this.extent.h, 1);
    const near = span * 1.3;
    const far = span * 2.4;
    // 2D (Draufsicht): sichtbare Höhe des Ausschnitts statt Kameraabstand. Vorher stand hier fest `far` – im 2D lag die
    // blasse Außenkarte mit ihren groben Gebäudeumrissen damit auch beim Reinzoomen voll da und schien überall durch,
    // wo das 3D-Gelände tiefer als der Bezugspunkt liegt (Nutzer 20.11.2026, „verpixelte 2D-Gebäude“).
    const dist =
      this.camera instanceof THREE.OrthographicCamera
        ? (this.camera.top - this.camera.bottom) / Math.max(1e-6, this.camera.zoom)
        : this.camera.position.distanceTo(this.controls.target);
    const t = Math.min(1, Math.max(0, (dist - near) / Math.max(1, far - near)));
    this.updateEdgeLook(dist, span);
    const mat = this.surroundMat;
    if (mat) {
      const op = SURROUND_OPACITY * t;
      if (Math.abs(op - mat.opacity) > 0.004) {
        mat.opacity = op;
        this.surround.visible = op > 0.01;
        this.dirty = true;
      }
    }
    // Schnittkante umgekehrt: voll sichtbar beim Modellblick (t = 0), weg sobald die Karte erscheint (t → 1)
    const pop = 1 - t;
    const ss = this.slabShadow;
    if (ss) {
      // blendet mit dem Sockel aus, sobald die Außenkarte erscheint (auf ihr überlagerten sich die Ebenen und flimmerten)
      const m = ss.mesh.material as THREE.MeshBasicMaterial;
      const op = sceneTheme.slabShadowOpacity * pop;
      if (Math.abs(op - m.opacity) > 0.002) {
        m.opacity = op;
        ss.mesh.visible = op > 0.004;
        this.dirty = true;
      }
    }
    for (const pm of this.plinthMats) {
      const m = pm as THREE.MeshLambertMaterial;
      if (Math.abs(pop - m.opacity) > 0.004) {
        m.opacity = pop;
        m.visible = pop > 0.01; // ganz ausblenden: unsichtbar, aber tiefenschreibend störte er die Außenkarte
        this.dirty = true;
      }
    }
  }

  // ---------------- Kontext ----------------
  /** one group per Mapbox building (per mapboxBuildingId) */
  private contextGroups = new Map<string, THREE.Group>();
  private contextInfo = new Map<string, { height: number; area: number }>();
  private contextState: { selectedId: string | null; hoverId: string | null } = { selectedId: null, hoverId: null };

  private lastContext: Parameters<SceneView['setContext']> | null = null;
  setContext(buildings: ContextBuildingNormalized[], trees: ContextTreeNormalized[], opts: { previewHiddenId?: string | null; previewHiddenTreeId?: string | null } = {}) {
    this.lastContext = [buildings, trees, opts];
    disposeObject(this.context);
    this.context.clear();
    this.contextMeshes = [];
    this.contextIndex = [];
    this.contextGroups.clear();
    this.contextInfo.clear();
    const byBuilding = new Map<string, ContextBuildingNormalized[]>();
    for (const b of buildings) {
      const key = b.buildingId ?? b.id;
      if (!byBuilding.has(key)) byBuilding.set(key, []);
      byBuilding.get(key)!.push(b);
    }
    for (const [id, parts] of byBuilding) {
      const hidden = parts[0].hidden;
      const ghost = hidden && opts.previewHiddenId === id;
      if (hidden && !ghost) continue;
      const geos: THREE.BufferGeometry[] = [];
      let area = 0;
      let height = 0;
      for (const p of parts) {
        height = Math.max(height, p.height);
        let a2 = 0;
        for (let i = 0; i < p.polygon.length; i++) {
          const a = p.polygon[i];
          const c = p.polygon[(i + 1) % p.polygon.length];
          a2 += a.x * c.y - c.x * a.y;
        }
        area += Math.abs(a2) / 2;
        if (p.surfaces?.length) {
          const g1 = surfacesGeometry(p.surfaces);
          if (g1) geos.push(g1);
          continue;
        }
        if (p.height - p.base <= 0.01) continue;
        const g0 = extrude(p.polygon, p.height - p.base, p.base);
        if (!g0) continue;
        geos.push(g0.index ? g0.toNonIndexed() : g0);
      }
      this.contextInfo.set(id, { height, area });
      if (!geos.length) continue;
      // LoD2 surfaces have no uv, extruded parts do: mergeGeometries needs identical attributes → drop uv then
      if (geos.length > 1 && geos.some((g) => !g.getAttribute('uv'))) geos.forEach((g) => g.deleteAttribute('uv'));
      let merged = geos.length === 1 ? geos[0] : mergeGeometries(geos, false);
      if (geos.length > 1) geos.forEach((g) => g.dispose());
      if (!merged) continue;
      // an der Kante des Ausschnitts abschneiden, Schnittfläche geschlossen (wie Hektar)
      const box = this.cutBox();
      if (box && crossesBox(merged, box)) {
        const cutGeo = cutToBox(merged, box);
        merged.dispose();
        if (!cutGeo) continue;
        merged = cutGeo;
      }
      const grp = new THREE.Group();
      grp.userData.contextId = id;
      const mat = ghost
        ? new THREE.MeshLambertMaterial({ color: COLORS.context, transparent: true, opacity: 0.35, depthWrite: false })
        : new THREE.MeshLambertMaterial({ color: COLORS.context });
      // context roofs should render ~#fefefe in top view; our lights give ~96 % → brighten the base colour
      mat.color.multiplyScalar(1.05);
      // Materialstruktur (Stufe 3): Bestand aus Ahorn im Holzmodell mit Holzmaserung
      if (!ghost && modelState.detail && modelState.style === 'wood') {
        withWoodGrain(mat);
        ensureGrainAxis(merged);
      }
      if (!ghost) {
        const cs = contactShadowGeometry(parts.filter((p) => p.base <= 0.5 && p.polygon.length >= 3).map((p) => p.polygon));
        if (cs) {
          const csm = contactShadowMesh(cs);
          (csm.material as THREE.Material).clippingPlanes = this.cutPlanes;
          grp.add(csm);
        }
        // Bodenkontur (wie Hektars groundContour): Umriss der Grundfläche 15 cm über dem Gelände, nur mit 3D-Gelände –
        // am Hang liegt die Unterkante des Gebäudes sonst im Boden und die Kontur fehlt
        const seg: number[] = [];
        for (const p of parts) {
          if (p.base > 0.5 || p.polygon.length < 3) continue;
          p.polygon.forEach((a, i) => {
            const b = p.polygon[(i + 1) % p.polygon.length];
            seg.push(a.x, 0.15, -a.y, b.x, 0.15, -b.y);
          });
        }
        if (seg.length) {
          const cg = new LineSegmentsGeometry();
          cg.setPositions(seg);
          const cm = new LineMaterial({ color: COLORS.contextEdge, linewidth: this.contextEdgeWidth(), transparent: true, opacity: this.edgeLook.op, clippingPlanes: this.cutPlanes });
          cm.resolution.set(this.container.clientWidth || 800, this.container.clientHeight || 600);
          this.fatLineMaterials.add(cm);
          cm.addEventListener('dispose', () => this.fatLineMaterials.delete(cm));
          const contour = new LineSegments2(cg, cm);
          contour.userData.category = 'ground-contour';
          contour.raycast = () => {};
          contour.visible = false; // eingeblendet beim Auflegen auf das Gelände (reliefPass)
          grp.add(contour);
        }
      }
      mat.userData.baseScale = 1.05;
      const mesh = new THREE.Mesh(merged, mat);
      mesh.castShadow = !ghost;
      mesh.receiveShadow = true;
      mesh.userData.category = 'context';
      mesh.userData.contextId = id;
      grp.add(mesh);
      // contours as fat lines (1-device-pixel lines look pale on high-DPI screens)
      const eg = new THREE.EdgesGeometry(merged, 25);
      const lg = new LineSegmentsGeometry();
      lg.setPositions(eg.getAttribute('position').array as Float32Array);
      eg.dispose();
      // Nutzer 11.11.2026: Kontur der Bestandsgebäude dünner (Hektar als Vorlage, dort feine Linien); Breite siehe contextEdgeWidth
      const lm = new LineMaterial({ color: COLORS.contextEdge, linewidth: this.contextEdgeWidth(), transparent: true, opacity: ghost ? this.edgeLook.op / 2 : this.edgeLook.op });
      lm.userData.ghost = ghost;
      lm.resolution.set(this.container.clientWidth || 800, this.container.clientHeight || 600);
      lm.polygonOffset = true;
      lm.polygonOffsetFactor = -2;
      lm.polygonOffsetUnits = -2;
      this.fatLineMaterials.add(lm);
      lm.addEventListener('dispose', () => this.fatLineMaterials.delete(lm));
      const edges = new LineSegments2(lg, lm);
      edges.userData.category = 'context-edge';
      edges.raycast = () => {};
      grp.add(edges);
      this.context.add(grp);
      this.contextGroups.set(id, grp);
      if (!ghost) this.contextMeshes.push(mesh);
    }
    this.contextTreeMesh = null;
    const shownTrees = trees.filter((t) => !t.hidden || t.id === opts.previewHiddenTreeId);
    if (shownTrees.length)
      this.context.add(
        this.treeInstances(
          shownTrees.map((t) => ({ pos: t.position, h: t.height, crown: t.crownDiameter, id: t.id, ghost: !!t.hidden })),
          'context-tree'
        )
      );
    this.applyContextHighlight();
    if (this.undergroundOn) this.applyGhost();
    this.updateHeightLabels();
    this.dirty = true;
  }

  /**
   * Ruhende Kontur der Umgebungsgebäude in CSS-Pixeln (LineMaterial-Auflösung = CSS-Größe der Zeichenfläche).
   * Nutzer 13.11.2026 „Konturen Umgebungsgebäude weniger dick": 0,55 CSS-px statt 1 (die 0,7 aus dem Aufbau wurden
   * bisher von applyContextHighlight wieder auf 1 gesetzt). Die Breite bleibt bildschirmfest (Linie verschwindet beim
   * Herauszoomen nicht), aber nie unter einem Gerätepixel – dünnere Linien zerfallen in Lücken.
   */
  /**
   * Kontur der Umgebungsgebäude (22.11.2026, wie Hektar): 1,5 px breit, aber nur 14 % Deckkraft in Tiefgrün – wirkt
   * deutlich feiner als die frühere deckende graugrüne Haarlinie und bleibt trotzdem auf jedem Bildschirm gleichmäßig.
   */
  private contextEdgeWidth() {
    return this.edgeLook.w;
  }
  /** Breite/Deckkraft der Umgebungskonturen in Ruhe, abhängig vom Kameraabstand (updateSurroundFade) */
  private edgeLook = { w: 1.2, op: sceneTheme.contextEdgeOpacity };
  private updateEdgeLook(dist: number, span: number) {
    // nah (≤ 0,3 · Ausschnitt) 1,2 px, weit (≥ 1,6 · Ausschnitt) 0,5 px – rausgezoomt sonst ein dichtes Liniennetz
    const t = Math.min(1, Math.max(0, (dist - span * 0.3) / (span * 1.3)));
    const w = 1.2 - 0.7 * t;
    const op = sceneTheme.contextEdgeOpacity; // Deckkraft bleibt (Modellart: ohne Kanten 0) (Nutzer 22.11.2026), nur die Breite nimmt ab
    if (Math.abs(w - this.edgeLook.w) < 0.03 && Math.abs(op - this.edgeLook.op) < 0.003) return;
    this.edgeLook = { w, op };
    const { selectedId, hoverId } = this.contextState;
    for (const [id, g] of this.contextGroups) {
      if (id === selectedId || id === hoverId) continue;
      g.traverse((o) => {
        if (o.userData.category !== 'context-edge' && o.userData.category !== 'ground-contour') return;
        const m = (o as LineSegments2).material as LineMaterial;
        m.linewidth = w;
        m.opacity = m.userData.ghost ? op / 2 : op;
        // Modellart ohne Kanten: unsichtbare Linien nicht zeichnen (LineMaterial schreibt sonst Tiefe)
        if (o.userData.category === 'context-edge') o.visible = op > 0;
      });
    }
    this.dirty = true;
  }

  /** Selection/hover tint of context buildings (selected/hovered line + highlight). */
  setContextHighlight(selectedId: string | null, hoverId: string | null) {
    this.contextState = { selectedId, hoverId };
    this.applyContextHighlight();
  }

  private applyContextHighlight() {
    const { selectedId, hoverId } = this.contextState;
    for (const [id, g] of this.contextGroups) {
      const sel = id === selectedId;
      const hov = id === hoverId;
      g.traverse((o) => {
        if (o.userData.category === 'context-edge') {
          // selection / hover only as a blue contour, the volume stays white
          const m = (o as LineSegments2).material as LineMaterial;
          m.color.setHex(sel && hov ? COLORS.contextSelectedEdge : sel ? COLORS.contextSelectedEdge : hov ? COLORS.contextHoverEdge : COLORS.contextEdge);
          m.opacity = sel || hov ? 1 : this.edgeLook.op;
          o.visible = sel || hov || this.edgeLook.op > 0;
          m.linewidth = sel ? 2.4 : hov ? 2 : this.contextEdgeWidth();
          o.renderOrder = sel || hov ? 4 : 0;
        }
      });
    }
    this.dirty = true;
  }

  /**
   * Own tree model (scaled to height / base height, random
   * rotation per id): rounded crown of overlapping low-poly blobs + slim trunk, unit size (height 1, crown Ø 1).
   */
  private static treeModel: { crown: THREE.BufferGeometry; trunk: THREE.BufferGeometry } | null = null;
  private static getTreeModel() {
    if (SceneView.treeModel) return SceneView.treeModel;
    const blobs: THREE.BufferGeometry[] = [];
    const parts: [number, number, number, number][] = [
      // x, y (height), z, radius – crown between ~0.3 and 1.0 of the height
      [0, 0.62, 0, 0.36],
      [0.17, 0.52, 0.08, 0.27],
      [-0.15, 0.55, -0.1, 0.28],
      [0.04, 0.8, -0.06, 0.25],
      [-0.06, 0.45, 0.17, 0.24]
    ];
    for (const [x, y, z, r] of parts) {
      const g = new THREE.IcosahedronGeometry(r, 1);
      g.translate(x, y, z);
      blobs.push(g.toNonIndexed());
      g.dispose();
    }
    const crown = mergeGeometries(blobs, false)!;
    blobs.forEach((g) => g.dispose());
    crown.computeVertexNormals();
    const trunk = new THREE.CylinderGeometry(0.035, 0.05, 0.5, 6);
    trunk.translate(0, 0.25, 0);
    SceneView.treeModel = { crown, trunk };
    return SceneView.treeModel;
  }
  /** Baumgeometrien der Materialstruktur (Stufe 3): Kugel auf Stab, Schwammkrone (Stamm wie der Laubbaum) – einmal erzeugt */
  private static shapeModels = new Map<TreeShape, { crown: THREE.BufferGeometry; trunk: THREE.BufferGeometry }>();
  private static getShapeModel(shape: TreeShape) {
    if (shape === 'leafy') return SceneView.getTreeModel();
    let m = SceneView.shapeModels.get(shape);
    if (!m) {
      m = shape === 'ball' ? ballTreeGeometry() : { crown: spongeCrownGeometry(), trunk: SceneView.getTreeModel().trunk };
      SceneView.shapeModels.set(shape, m);
    }
    return m;
  }

  private static hashAngle(id: string) {
    let h = 2166136261;
    for (let i = 0; i < id.length; i++) h = Math.imul(h ^ id.charCodeAt(i), 16777619);
    return ((h >>> 0) / 0xffffffff) * Math.PI * 2;
  }

  private treeInstances(list: { pos: Point2; h: number; crown?: number; id?: string; ghost?: boolean }[], category: string, hl?: { selectedId?: string | null; hoverId?: string | null; seed?: (i: number) => string }): THREE.Group {
    const g = new THREE.Group();
    // Materialstruktur (Stufe 3): Baumform der Modellart (Karte und Schalter aus: Laubbaum wie bisher)
    const shape = treeShapeFor(modelState.style, modelState.detail);
    const { crown, trunk } = SceneView.getShapeModel(shape);
    // Holzkugel: glatt, mit leichtem Glanz (nur Schattierung)
    const crownMat = shape === 'ball' ? new THREE.MeshPhongMaterial({ color: PALN.white, shininess: 28, specular: 0x262626 }) : new THREE.MeshLambertMaterial({ color: PALN.white });
    const ci = new THREE.InstancedMesh(crown, crownMat, list.length);
    const ti = new THREE.InstancedMesh(trunk, new THREE.MeshLambertMaterial({ color: COLORS.trunk }), list.length);
    const m = new THREE.Matrix4();
    const mt = new THREE.Matrix4();
    const q = new THREE.Quaternion();
    const up = new THREE.Vector3(0, 1, 0);
    const base = new THREE.Color(COLORS.tree);
    const ghost = new THREE.Color(PALN.fog50);
    // Auswahl/Hover als Violettschimmer (UI-Zustandsfarbe) auf dem Baumgrün – das fast weiße Auswahl-Lila der Gebäude verschwand auf dem hellen Boden
    const selC = base.clone().lerp(new THREE.Color(COLORS.contextSelectedEdge), 0.5);
    const hovC = base.clone().lerp(new THREE.Color(COLORS.contextHoverEdge), 0.35);
    list.forEach((t, i) => {
      const h = Math.max(2, t.h);
      const d = Math.max(1.5, t.crown ?? h * 0.6);
      // Drehung je Standort (mehrere Bäume eines Parks teilen die id)
      q.setFromAxisAngle(up, SceneView.hashAngle(hl?.seed ? hl.seed(i) : (t.id ?? `${t.pos.x},${t.pos.y}`)));
      if (shape === 'ball') {
        // Kugel bleibt rund (gleichmäßig skaliert), der Stab trägt sie bis in die Mitte
        const b = ballTreeDims(h, d);
        m.compose(toV3(t.pos.x, t.pos.y, b.crownY), q, new THREE.Vector3(b.D, b.D, b.D));
        mt.compose(toV3(t.pos.x, t.pos.y, 0), q, new THREE.Vector3(b.stickR * 2, b.stickH, b.stickR * 2));
      } else {
        m.compose(toV3(t.pos.x, t.pos.y, 0), q, new THREE.Vector3(d, h, d));
        mt.copy(m);
      }
      ci.setMatrixAt(i, m);
      ti.setMatrixAt(i, mt);
      ci.setColorAt(i, t.ghost ? ghost : hl && t.id && t.id === hl.selectedId ? selC : hl && t.id && t.id === hl.hoverId ? hovC : base);
    });
    ci.instanceMatrix.needsUpdate = true;
    if (ci.instanceColor) ci.instanceColor.needsUpdate = true;
    ci.castShadow = true;
    ti.castShadow = true;
    ci.receiveShadow = true;
    ci.userData.category = category;
    ti.userData.category = category;
    // Bäume nicht in die Umgebungsverdeckung (Nutzer 27.11.): die Kugelkronen dicht über dem Grund warfen dort je nach
    // Modellart (Stärke 0,6 … 1) unterschiedlich dunkle, fleckige Höfe – der Sonnenschatten bleibt der einzige Baumschatten.
    ci.userData.noAO = true;
    ti.userData.noAO = true;
    // … aber ihre Pixel von der Verdeckung ausnehmen, sonst scheint die der Gebäude dahinter durch die Kronen (Nutzer 27.11.)
    ci.userData.aoMask = true;
    ti.userData.aoMask = true;
    ci.userData.treeIds = list.map((t) => t.id ?? '');
    g.add(ci, ti);
    // Darstellung „Minimal“ (displayStyles.ts): keine Bäume, auch nicht wählbar; die Vorschau beim Pflanzen bleibt
    if (!sceneTheme.trees && category !== 'tree-preview') {
      g.visible = false;
      return g;
    }
    if (category === 'context-tree') this.contextTreeMesh = ci;
    if (category === 'tree') this.scenarioTreeMesh = ci;
    return g;
  }

  /** context tree instanced crown mesh (picking + highlight) */
  private contextTreeMesh: THREE.InstancedMesh | null = null;
  /** Bäume des Szenarios (Generator, Einzelbäume, Baumreihen, Parks): Treffer wählt das zugehörige Objekt */
  private scenarioTreeMesh: THREE.InstancedMesh | null = null;
  /** Park-Verteilung hängt an allen Objekten (Ausweichen): nur neu rechnen, wenn sich die Objektliste ändert */
  private treeCache: { objects: PlotraObject[]; hidden: string; trees: PlacedTree[] } | null = null;
  private outdoorPlotIds = new Set<string>();
  /** Vorschau der Bäume beim Zeichnen (Vegetation) */
  private vegPreview = new THREE.Group();
  setVegetationPreview(list: PlacedTree[]) {
    disposeObject(this.vegPreview);
    this.vegPreview.clear();
    if (!this.vegPreview.parent) this.scene.add(this.vegPreview);
    if (list.length) {
      const g = this.treeInstances(list.map((t) => ({ ...t, ghost: true })), 'tree-preview', { seed: (i) => `p${i}` });
      if (this.relief) drape(g, this.relief);
      this.vegPreview.add(g);
    }
    this.dirty = true;
  }

  pickTree(clientX: number, clientY: number): string | null {
    if (!this.context.visible || !this.contextTreeMesh) return null;
    this.raycaster.setFromCamera(this.ndc(clientX, clientY), this.camera);
    const hit = this.raycaster.intersectObject(this.contextTreeMesh, false)[0];
    if (!hit || hit.instanceId == null) return null;
    return (this.contextTreeMesh.userData.treeIds as string[])[hit.instanceId] || null;
  }

  setTreeHighlight(selectedId: string | null, hoverId: string | null) {
    const mesh = this.contextTreeMesh;
    if (!mesh) return;
    const ids = mesh.userData.treeIds as string[];
    const base = new THREE.Color(COLORS.tree);
    const c = new THREE.Color();
    ids.forEach((id, i) => {
      if (id === selectedId && id === hoverId) c.setHex(COLORS.selectedHovered);
      else if (id === selectedId) c.setHex(COLORS.selected);
      else if (id === hoverId) c.setHex(COLORS.hovered);
      else {
        mesh.getColorAt(i, c);
        if (c.getHex() === COLORS.selected || c.getHex() === COLORS.hovered || c.getHex() === COLORS.selectedHovered) c.copy(base);
      }
      mesh.setColorAt(i, c);
    });
    if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
    this.dirty = true;
  }

  // ---------------- Szenario-Objekte ----------------
  private lastObjects: { objects: PlotraObject[]; opts: ObjectRenderOptions } | null = null;
  /** Stunden je Wohnung der Färbung „Besonnung je Wohnung“ */
  private unitSunHours: Map<string, number> | null = null;
  private imageTextures = new Map<string, THREE.Texture | 'loading' | 'error'>();
  /** Stack positions of draped image overlays (shared stack with map layers). */
  private drapeOrder = new Map<string, number>();
  onImageOverlayError?: (url: string) => void;

  /** Baukörperfarbe für alle Gebäude (null: wie bisher nach `properties.darstellung`) und Sichtbarkeit der Wohnungsteilung */
  private buildingWhite: boolean | null = null;
  private showDivision = true;
  setObjects(objects: PlotraObject[], opts: ObjectRenderOptions) {
    this.lastObjects = { objects, opts };
    // Einfärbungen „Wohnungsgrößen“/„Gebäudenutzung“ (Nutzer 25.11.): ohne Dach und Wandschicht – Blick in das oberste Geschoss
    this.facades.visible = opts.colorBy !== 'unit' && opts.colorBy !== 'function' && opts.colorBy !== 'unitSun' && opts.colorBy !== 'heights';
    this.unitSunHours = opts.unitSun ?? null;
    this.buildingWhite = opts.buildingWhite ?? null;
    this.showDivision = opts.showDivision !== false;
    disposeObject(this.objects);
    this.objects.clear();
    this.objectGroups.clear();
    this.hovered = null;
    const fnColor = new Map(opts.functions.map((f) => [f.id, f.color]));
    // Grundstücke mit Außenanlage: Zonenfüllung zurücknehmen, sonst färbt das Violett den Rasen graublau
    this.outdoorPlotIds = new Set(outdoorPlans(objects).filter((p) => p.stats.buildingArea > 0).map((p) => p.plotId));
    for (const o of objects) {
      if (o.properties?.isVisible === false) continue;
      if (opts.hiddenTypes?.has(o.type)) continue;
      if (o.type === 'tree') continue;
      const grp = new THREE.Group();
      grp.userData.objectId = o.id;
      grp.position.copy(toV3(o.transformation.position.x, o.transformation.position.y, 0));
      grp.rotation.y = rotationToRad(o.transformation.rotation);
      const sel = o.id === opts.selectedId || !!opts.selectedIds?.has(o.id);
      const hov = o.id === opts.hoverId;
      if (o.type === 'building') {
        grp.userData.isBuilding = true;
        this.buildBuilding(grp, o, sel, hov, opts.colorBy, fnColor, opts.unitTypeNames);
        if (opts.colorBy === 'heights') this.tintByHeight(grp);
      }
      else if (o.type === 'imageOverlay') this.buildImageOverlay(grp, o, sel, hov);
      else if (o.type === 'cadOverlay') this.buildCadOverlay(grp, o, sel, hov);
      else if (o.type === 'modelOverlay') this.buildModelOverlay(grp, o, sel, hov);
      else if (o.type === 'treeRow') this.buildTreeRow(grp, o, sel, hov);
      else this.buildFlat(grp, o, sel, hov);
      this.objects.add(grp);
      this.objectGroups.set(o.id, grp);
      // Deckung des geneigten Dachs aus der Gestaltung auch nach dem Neuaufbau des Baukörpers
      const pt = this.pitchedTints.get(o.id);
      if (pt) this.tintPitchedRoof(o.id, pt);
    }
    this.scenarioTreeMesh = null;
    const hiddenKey = [...(opts.hiddenTypes ?? [])].sort().join(',');
    if (this.treeCache?.objects !== objects || this.treeCache.hidden !== hiddenKey) this.treeCache = { objects, hidden: hiddenKey, trees: scenarioTrees(objects, { hiddenTypes: opts.hiddenTypes }) };
    const trees = this.treeCache.trees;
    this.addOutdoor(objects);
    if (trees.length) this.objects.add(this.treeInstances(trees, 'tree', { selectedId: opts.selectedId, hoverId: opts.hoverId, seed: (i) => `${trees[i].id}:${Math.round(trees[i].pos.x * 10)},${Math.round(trees[i].pos.y * 10)}` }));
    // Holzmaserung: Längsachse je Dach-/Wandgeometrie (Faserrichtung auf den Dächern)
    if (modelState.detail)
      this.objects.traverse((o) => {
        const mesh = o as THREE.Mesh;
        if (mesh.isMesh && !Array.isArray(mesh.material) && mesh.material?.userData.woodGrain) ensureGrainAxis(mesh.geometry);
      });
    if (this.undergroundOn) {
      this.buildGarages(objects);
      this.applyGhost();
    }
    this.updateHeightLabels();
    this.explodeLevels.clear();
    this.explodeView.invalidate();
    // gewählte Geschosse (Dok. 121 N0b) sitzen in der Gebäudegruppe und gehen mit dem Neuaufbau verloren
    if (this.floorHighlight) this.drawFloorHighlight();
    if (this.roofDraft) this.drawRoofDraft();
    this.dirty = true;
  }

  // ---------------- Volumen auf dem Dach zeichnen (Dok. 121 §14.4) ----------------
  private roofDraft: { objectId: string; points: Point2[]; cursor: Point2 | null; z0: number; z1: number; closed: boolean } | null = null;

  /** Punkt unter dem Mauszeiger auf der waagerechten Ebene in Höhe `z` des Gebäudes (lokale Planmeter des Gebäudes) */
  buildingPlanePoint(clientX: number, clientY: number, objectId: string, z: number): Point2 | null {
    const g = this.objectGroups.get(objectId);
    if (!g) return null;
    this.raycaster.setFromCamera(this.ndc(clientX, clientY), this.camera);
    const inv = g.matrixWorld.clone().invert();
    const ray = this.raycaster.ray.clone().applyMatrix4(inv);
    const v = new THREE.Vector3();
    if (!ray.intersectPlane(new THREE.Plane(new THREE.Vector3(0, 1, 0), -z), v)) return null;
    return { x: v.x, y: -v.z };
  }

  /** lokaler Planpunkt des Gebäudes → Bildschirm (für Fangen und Beschriftung) */
  buildingPointToScreen(objectId: string, p: Point2, z: number): { x: number; y: number } | null {
    const g = this.objectGroups.get(objectId);
    if (!g) return null;
    const w = g.localToWorld(new THREE.Vector3(p.x, z, -p.y)).project(this.camera);
    const r = this.renderer.domElement.getBoundingClientRect();
    return { x: r.left + ((w.x + 1) / 2) * r.width, y: r.top + ((1 - w.y) / 2) * r.height };
  }

  /** Vorschau des aufgesetzten Volumens: Linienzug der Punkte (+ Cursor) und ab drei Punkten der Körper; null räumt ab */
  setRoofDraft(d: { objectId: string; points: Point2[]; cursor: Point2 | null; z0: number; z1: number; closed: boolean } | null) {
    if (JSON.stringify(d) === JSON.stringify(this.roofDraft)) return;
    this.clearRoofDraft();
    this.roofDraft = d;
    if (d) this.drawRoofDraft();
    this.dirty = true;
  }

  private clearRoofDraft() {
    for (const g of this.objectGroups.values())
      for (const c of g.children.filter((x) => x.userData.roofDraft)) {
        g.remove(c);
        disposeObject(c);
      }
  }

  private drawRoofDraft() {
    const d = this.roofDraft;
    const g = d ? this.objectGroups.get(d.objectId) : undefined;
    if (!d || !g) return;
    const pts = d.cursor && !d.closed ? [...d.points, d.cursor] : d.points;
    const edges: number[] = [];
    const y = d.z0 + 0.03;
    for (let i = 1; i < pts.length; i++) edges.push(pts[i - 1].x, y, -pts[i - 1].y, pts[i].x, y, -pts[i].y);
    if (pts.length >= 3) {
      const geo = extrude(pts, Math.max(0.1, d.z1 - d.z0), d.z0);
      if (geo) {
        const m = new THREE.Mesh(geo, new THREE.MeshBasicMaterial({ color: sceneTheme.lineSel, transparent: true, opacity: 0.25, depthWrite: false }));
        m.userData.roofDraft = true;
        m.renderOrder = 6;
        g.add(m);
        SceneView.edgeSegments(geo.index ? geo.toNonIndexed() : geo, edges);
      }
    }
    if (edges.length) {
      const l = this.lineSegments(edges, 'edge');
      const mat = (l as LineSegments2).material as LineMaterial;
      mat.color.setHex(sceneTheme.lineSel);
      mat.linewidth = this.selLineWidth(true);
      mat.opacity = 1;
      mat.depthTest = false;
      l.renderOrder = 7;
      l.userData.roofDraft = true;
      g.add(l);
    }
  }

  // ---------------- Geschosse wählen (Dok. 121 §5a, N0b) ----------------
  private floorHighlight: { objectId: string; boxes: { polygon: Point2[]; z0: number; z1: number }[] } | null = null;

  /**
   * Treffer am Gebäude `objectId` unter dem Mauszeiger: Abschnitt (null bei einfachen Gebäuden) und Höhe über der Gebäudeunterkante
   * (lokale Höhe der Gebäudegruppe); null ohne Treffer
   */
  pickFloorHit(clientX: number, clientY: number, objectId: string): { blockIndex: number | null; z: number } | null {
    const g = this.objectGroups.get(objectId);
    if (!g) return null;
    this.raycaster.setFromCamera(this.ndc(clientX, clientY), this.camera);
    const meshes: THREE.Object3D[] = [];
    g.traverse((o) => {
      if ((o as THREE.Mesh).isMesh && o.visible && String(o.userData.category ?? '').startsWith('building') && !o.userData.floorHighlight) meshes.push(o);
    });
    const hit = this.raycaster.intersectObjects(meshes, false)[0];
    if (!hit) return null;
    const local = g.worldToLocal(hit.point.clone());
    // knapp unter der getroffenen Fläche messen: ein Treffer auf der Decke gehört zum Geschoss darunter
    return { blockIndex: typeof hit.object.userData.blockIndex === 'number' ? (hit.object.userData.blockIndex as number) : null, z: local.y - 0.05 };
  }

  /** gewählte Geschosse hervorheben (Umriss und Höhenlage in lokalen Koordinaten des Gebäudes); null räumt ab */
  setFloorHighlight(h: { objectId: string; boxes: { polygon: Point2[]; z0: number; z1: number }[] } | null) {
    const same = JSON.stringify(h) === JSON.stringify(this.floorHighlight);
    if (same) return;
    this.clearFloorHighlight();
    this.floorHighlight = h;
    if (h) this.drawFloorHighlight();
    this.dirty = true;
  }

  private clearFloorHighlight() {
    for (const g of this.objectGroups.values())
      for (const c of g.children.filter((x) => x.userData.floorHighlight)) {
        g.remove(c);
        disposeObject(c);
      }
  }

  private drawFloorHighlight() {
    const h = this.floorHighlight;
    const g = h ? this.objectGroups.get(h.objectId) : undefined;
    if (!h || !g) return;
    const edges: number[] = [];
    for (const b of h.boxes) {
      // etwas größer als der Baukörper, damit die Fläche nicht mit der Fassade flimmert
      const geo = extrude(offsetRing(b.polygon, 0.12), Math.max(0.05, b.z1 - b.z0 - 0.04), b.z0 + 0.02);
      if (!geo) continue;
      const m = new THREE.Mesh(geo, new THREE.MeshBasicMaterial({ color: sceneTheme.lineSel, transparent: true, opacity: 0.28, depthWrite: false }));
      m.userData.floorHighlight = true;
      m.renderOrder = 5;
      g.add(m);
      SceneView.edgeSegments(geo.index ? geo.toNonIndexed() : geo, edges);
    }
    if (edges.length) {
      const l = this.lineSegments(edges, 'edge');
      const mat = (l as LineSegments2).material as LineMaterial;
      mat.color.setHex(sceneTheme.lineSel);
      mat.linewidth = this.selLineWidth(true);
      mat.opacity = 1;
      l.userData.floorHighlight = true;
      g.add(l);
    }
  }

  // ---------------- Explosionsaxonometrie (explode.ts, explodeView.ts) ----------------
  /** Geschossgrenzen je Gebäude (bis zum nächsten setObjects) */
  private explodeLevels = new Map<string, Map<number, StoreyLevels>>();
  private explodeView = new ExplodeView((id) => {
    let lv = this.explodeLevels.get(id);
    if (!lv) {
      const b = this.lastObjects?.objects.find((o) => o.id === id);
      if (b?.type !== 'building') return undefined;
      lv = buildingStoreyLevels(b);
      this.explodeLevels.set(id, lv);
    }
    return lv;
  });
  private *explodeRoots(): Iterable<THREE.Object3D> {
    for (const g of this.objectGroups.values()) if (g.userData.isBuilding) yield g;
    yield* this.facades.children;
  }
  /**
   * Explosionsaxonometrie an/aus und Ebenenabstand (m je Geschoss): jedes Geschoss der eigenen Gebäude samt Wohnungen,
   * Wandschicht und Kanten wird um Geschossindex × Abstand angehoben, das Dach sitzt auf dem obersten Geschoss. Gleitet
   * zum neuen Abstand; Auswahl trifft die angehobenen Teile (Griffe der Direktbearbeitung bleiben auf Grundhöhe).
   */
  setExplode(on: boolean, spacing: number) {
    this.explodeView.set(on ? spacing : 0);
    this.dirty = true;
  }
  get exploded(): boolean {
    return this.explodeView.active;
  }

  // ---------------- Google Photorealistic 3D Tiles ----------------
  private google: GoogleTiles | null = null;
  /** switch the Google 3D tiles on/off; while on, the base map ground and the context buildings are hidden */
  setGoogleTiles(on: boolean, source: PhotorealSource | null, ref: [number, number] | null, onNote: (s: string) => void) {
    if (on && !this.google && source && ref) {
      const g = new GoogleTiles(
        source,
        ref,
        () => {
          this.dirty = true;
          // on an error the base map stays visible
          this.ground.visible = !!g.error;
          onNote(g.error ? g.error : g.attributions());
        },
        (x, y) => this.relief?.(x, y) ?? 0
      );
      this.google = g;
      this.scene.add(g.root, g.fill);
      g.setClip(this.googleClip);
    } else if (!on && this.google) {
      this.google.dispose();
      this.google = null;
      onNote('');
    }
    this.ground.visible = !on;
    this.dirty = true;
  }

  private googleClip: ClipAreas = { cut: [] };
  /** Ausschnitt des Google-Mesh: Zonen mit Neubau minus stehen bleibender Bestand plus eigene/ausgeblendete Gebäude */
  setGoogleClip(areas: ClipAreas) {
    this.googleClip = areas;
    this.google?.setClip(areas);
  }

  /**
   * Wartet, bis die Google-3D-Kacheln der aktuellen Ansicht geladen sind (für Aufnahmen wie das KI-Rendering).
   * true = Google 3D ist an und ohne Fehler geladen; false = aus, Fehler oder Zeit abgelaufen mit noch ladenden Kacheln.
   */
  async waitForGoogleTiles(maxMs = 15_000): Promise<boolean> {
    const g = this.google;
    if (!g) return false;
    const until = performance.now() + maxMs;
    // Kacheln selbst anstoßen: in einem Hintergrund-Tab pausiert der Browser die Render-Schleife, update() liefe nie, `loading` bliebe
    // falsch und das Capture hätte keinen Hintergrund (Probe 21.11.). Mindestens drei Runden, dann bis nichts mehr lädt.
    const tick = () => {
      g.update(this.camera, this.renderer);
      this.dirty = true;
    };
    for (let i = 0; i < 3; i++) {
      tick();
      await new Promise((r) => setTimeout(r, 200));
    }
    while (this.google === g && !g.error && g.loading && performance.now() < until) {
      tick();
      await new Promise((r) => setTimeout(r, 200));
    }
    return this.google === g && !g.error && !g.loading;
  }

  // ---------------- underground view ----------------
  private undergroundOn = false;
  /** basement level shown (1 = upper basement) */
  private undergroundLevel = 1;
  private garageGroup = new THREE.Group();
  /** depth of the garage level below ground (m) */
  private static readonly GARAGE_DEPTH = 3;

  /** show the planned underground garages; everything above ground becomes translucent */
  setUnderground(on: boolean, objects: PlotraObject[], level = 1) {
    this.undergroundOn = on;
    this.undergroundLevel = Math.max(1, Math.round(level));
    if (!this.garageGroup.parent) this.scene.add(this.garageGroup);
    if (on) this.buildGarages(objects);
    else {
      disposeObject(this.garageGroup);
      this.garageGroup.clear();
    }
    this.applyGhost();
    this.dirty = true;
  }

  /** translucent ground, buildings and context while the underground view is on (previous materials kept in userData) */
  private applyGhost() {
    const on = this.undergroundOn;
    // own buildings are hidden (only their outline on the ground is drawn with the garages), so the garage stays readable
    for (const g of this.objects.children) if (g.userData.isBuilding) g.visible = !on;
    for (const root of [this.ground, this.objects, this.context]) {
      root.traverse((o) => {
        const m = (o as THREE.Mesh).material as THREE.Material | THREE.Material[] | undefined;
        if (!m || Array.isArray(m)) return;
        const u = m.userData as { ghost?: { transparent: boolean; opacity: number; depthWrite: boolean } };
        if (on) {
          if (!u.ghost) u.ghost = { transparent: m.transparent, opacity: m.opacity, depthWrite: m.depthWrite };
          m.transparent = true;
          // lines (building edges, floor lines) fade further so the garage below stays readable
          const isLine = (m as LineMaterial).isLineMaterial || (o as THREE.LineSegments).isLineSegments;
          m.opacity = isLine ? u.ghost.opacity * (root === this.context ? 0.12 : 0.25) : Math.min(u.ghost.opacity, root === this.ground ? 0.18 : root === this.context ? 0.06 : 0.12);
          m.depthWrite = false;
          m.needsUpdate = true;
        } else if (u.ghost) {
          m.transparent = u.ghost.transparent;
          m.opacity = u.ghost.opacity;
          m.depthWrite = u.ghost.depthWrite;
          m.needsUpdate = true;
          delete u.ghost;
        }
      });
    }
  }

  private buildGarages(objects: PlotraObject[]) {
    disposeObject(this.garageGroup);
    this.garageGroup.clear();
    const D = SceneView.GARAGE_DEPTH;
    // simplified buildings: one outline per building on the ground (sections merged, no divisions; courtyards kept)
    {
      const seg: number[] = [];
      const ring = (q: Point2[]) => q.forEach((a, i) => { const b = q[(i + 1) % q.length]; seg.push(a.x, 0.06, -a.y, b.x, 0.06, -b.y); });
      for (const o of objects) {
        if (o.type !== 'building' || o.properties?.isVisible === false) continue;
        const d = o.detailing;
        const quads: Point2[][] = [];
        for (const m of d.type === 'detailed' ? d.meshDatas ?? [] : []) {
          if (m.properties?.type !== 'block-volume') continue;
          const q = m.mesh?.positions ?? [];
          for (let k = 0; k + 11 < q.length; k += 24) quads.push(transformPoints([0, 1, 2, 3].map((j) => ({ x: q[k + j * 3], y: q[k + j * 3 + 1] })), o.transformation));
        }
        if (!quads.length) {
          const fp = footprintPolygon(o.footprint);
          if (fp.length >= 3) quads.push(transformPoints(fp, o.transformation));
        }
        if (!quads.length) continue;
        // sections abut (or overlap at mitred joins): grown by 2 cm so touching sections merge, then the union
        const grown = quads.map((q) => {
          const c = q.reduce((a, p) => ({ x: a.x + p.x / q.length, y: a.y + p.y / q.length }), { x: 0, y: 0 });
          return [q.map((p) => {
            const dx = p.x - c.x, dy = p.y - c.y, l = Math.hypot(dx, dy) || 1;
            return [p.x + (dx / l) * 0.02, p.y + (dy / l) * 0.02] as [number, number];
          })];
        });
        let merged: [number, number][][][];
        try {
          merged = polygonClipping.union(grown[0] as any, ...(grown.slice(1) as any)) as any;
        } catch {
          merged = grown as any;
        }
        for (const pg of merged) for (const r of pg) ring(r.slice(0, r.length > 1 && r[0][0] === r[r.length - 1][0] && r[0][1] === r[r.length - 1][1] ? -1 : undefined).map(([x, y]) => ({ x, y })));
      }
      if (seg.length) {
        const g = new LineSegmentsGeometry();
        g.setPositions(seg);
        const lm = new LineMaterial({ color: PALN.graphite75, linewidth: 1.5, transparent: true, opacity: 0.7 });
        lm.resolution.set(this.container.clientWidth || 800, this.container.clientHeight || 600);
        this.fatLineMaterials.add(lm);
        lm.addEventListener('dispose', () => this.fatLineMaterials.delete(lm));
        const l = new LineSegments2(g, lm);
        l.raycast = () => {};
        this.garageGroup.add(l);
      }
    }
    for (const o of objects) {
      if (o.type !== 'parking' || o.properties.type === 'ground-parking' || o.properties.isVisible === false) continue;
      const t = o.transformation;
      const world = transformPoints(o.footprint.polygon, t);
      const p = o.properties;
      const levels = Math.max(1, Math.round(Number(p.numberOfStoreys ?? 1)));
      // the chosen basement level (a garage with fewer levels shows its lowest one)
      const k = Math.min(this.undergroundLevel, levels);
      const y = -k * D;
      const garage = p.garage;
      const toW = (q: Point2[]) => transformPoints(q, t);
      // slab of the shown level; the other levels only as outlines
      const slab = flatShape(world, y);
      if (slab) {
        const m = new THREE.Mesh(slab, new THREE.MeshLambertMaterial({ color: PALN.graphite50, side: THREE.DoubleSide }));
        m.raycast = () => {};
        this.garageGroup.add(m);
      }
      const seg: number[] = [];
      const line = (a: Point2, b: Point2, h: number) => seg.push(a.x, h, -a.y, b.x, h, -b.y);
      // spots: the planned garage layout (only valid spots: clear of cores, ramp zones and each other); a garage without a
      // plan (drawn by hand) shows the ground parking layout of its polygon as before
      if (garage) {
        // 1st basement without the cellar zone of the buildings above (its rooms as outlines), deeper levels in full
        const gl = plannedGarageLevels(o, objects);
        for (const s of (k === 1 ? gl?.first : gl?.rest)?.spots ?? []) {
          line(s[0], s[3], y + 0.04);
          line(s[1], s[2], y + 0.04);
          line(s[3], s[2], y + 0.04);
        }
        if (k === 1) for (const r of gl?.obstacles ?? []) r.forEach((a, i) => line(a, r[(i + 1) % r.length], y + 0.04));
      } else {
        const layout = parkingLayout(world, { spotAngle: p.spotAngle, spotWidth: p.spotWidth, spotDepth: p.spotDepth, aisleWidth: p.aisleWidth, maxSpotsPerRow: p.maxSpotsPerRow });
        for (const [a, b] of [...layout.markings, ...layout.hatching]) line(a, b, y + 0.04);
      }
      for (let j = 1; j <= levels; j++) world.forEach((a, i) => line(a, world[(i + 1) % world.length], -j * D + 0.05));
      if (seg.length) {
        const g = new LineSegmentsGeometry();
        g.setPositions(seg);
        const lm = new LineMaterial({ color: PALN.white, linewidth: 1, transparent: true, opacity: 0.95 });
        lm.resolution.set(this.container.clientWidth || 800, this.container.clientHeight || 600);
        this.fatLineMaterials.add(lm);
        lm.addEventListener('dispose', () => this.fatLineMaterials.delete(lm));
        const l = new LineSegments2(g, lm);
        l.raycast = () => {};
        this.garageGroup.add(l);
      }
      // cores from the shown level up to the ground (both sides: visible from every direction)
      const coreMat = new THREE.MeshLambertMaterial({ color: PALN.graphite75, side: THREE.DoubleSide });
      for (const core of garage?.cores ?? []) {
        const g = extrude(toW(core), k * D - 0.02, y + 0.01);
        if (!g) continue;
        const m = new THREE.Mesh(g, coreMat);
        m.raycast = () => {};
        this.garageGroup.add(m);
      }
      // ramp of the shown level: from the level above (the ground for B1) down to it – stacked in the same place
      if (garage?.ramp && garage.ramp.length === 4) {
        const r = toW(garage.ramp);
        const top = -(k - 1) * D + 0.05;
        const v3 = [toV3(r[0].x, r[0].y, top), toV3(r[1].x, r[1].y, top), toV3(r[2].x, r[2].y, y + 0.05), toV3(r[3].x, r[3].y, y + 0.05)];
        const g = new THREE.BufferGeometry().setFromPoints([v3[0], v3[1], v3[2], v3[0], v3[2], v3[3]]);
        g.computeVertexNormals();
        const m = new THREE.Mesh(g, new THREE.MeshLambertMaterial({ color: PALN.fog50, side: THREE.DoubleSide }));
        m.raycast = () => {};
        this.garageGroup.add(m);
      }
    }
  }

  /** Wandmaterial importierter Modelle: wie die Baukörper, aber beidseitig (OBJ/IFC-Flächen sind oft verkehrt herum orientiert) */
  private static modelWalls = new Map<string, THREE.Material>();
  private static modelWall() {
    const base = SceneView.lambert(planWall());
    let m = SceneView.modelWalls.get(base.uuid);
    if (!m) {
      m = base.clone();
      m.side = THREE.DoubleSide;
      // flache Flächen: geglättete Normalen der Datei ließen die Dreiecke durchscheinen (Nutzer 03.12.2026)
      (m as THREE.MeshLambertMaterial).flatShading = true;
      SceneView.modelWalls.set(base.uuid, m);
    }
    return m;
  }

  // ---------------- Gebäude (block volume + detail lines) ----------------
  /** shared Lambert materials, flat shading */
  private static buildingMats = new Map<string, THREE.Material>();
  private static lambert(color: string | number) {
    // Materialstruktur (Stufe 3): Ahorn der geplanten Baukörper (Modellart Karte) mit Holzmaserung – eigenes Material, damit
    // der Schalter das alte Material unverändert zurückgibt
    const grain = modelState.detail && modelState.style === 'map' && color === MAPLE_LIT;
    const key = `${grain ? 'lw' : 'l'}:${color}`;
    let m = SceneView.buildingMats.get(key);
    if (!m) {
      // Flächen leicht nach hinten versetzen: die Linien (LineMaterial, bildschirmbreite Quads) liegen auf der Fassade und
      // wurden bei naher, streifender Ansicht teilweise von der eigenen Wand verdeckt
      const lm = new THREE.MeshLambertMaterial({ color: new THREE.Color(color), flatShading: true, side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: 1, polygonOffsetUnits: 2 });
      m = grain ? withWoodGrain(lm) : lm;
      SceneView.buildingMats.set(key, m);
    }
    return m;
  }
  /**
   * Konzeptmodell (Nutzer 26.11.): waagrechte Kanten, die doppelt vorkommen (Oberkante eines Geschosses = Unterkante des
   * nächsten bei Geschossstapeln), sind Geschossfugen, keine Körperkanten – sie entfallen. Rücksprünge bleiben (ungleich lang).
   */
  private static withoutFloorJoints(segs: number[]): number[] {
    const key = (i: number) => {
      const a = [segs[i]!, segs[i + 1]!, segs[i + 2]!].map((v) => v.toFixed(2)).join(',');
      const b = [segs[i + 3]!, segs[i + 4]!, segs[i + 5]!].map((v) => v.toFixed(2)).join(',');
      return a < b ? a + '|' + b : b + '|' + a;
    };
    const count = new Map<string, number>();
    for (let i = 0; i + 5 < segs.length; i += 6) count.set(key(i), (count.get(key(i)) ?? 0) + 1);
    const out: number[] = [];
    for (let i = 0; i + 5 < segs.length; i += 6) {
      const flat = Math.abs(segs[i + 1]! - segs[i + 4]!) < 1e-3;
      if (flat && (count.get(key(i)) ?? 0) > 1) continue;
      out.push(segs[i]!, segs[i + 1]!, segs[i + 2]!, segs[i + 3]!, segs[i + 4]!, segs[i + 5]!);
    }
    return out;
  }

  /** Mittelpunkt eines meshData im Grundriss (Mittel der Eckpunkte) */
  private static meshCentroid(md: MeshData): { x: number; y: number } {
    const p = md.mesh?.positions ?? [];
    let x = 0, y = 0, n = 0;
    for (let i = 0; i + 2 < p.length; i += 3) {
      x += p[i]!;
      y += p[i + 1]!;
      n++;
    }
    return n ? { x: x / n, y: y / n } : { x: 0, y: 0 };
  }

  /** staircase core in the regular view: light grey (selected: lavender), pulled in front of the coplanar roof */
  private static coreMaterial(selected = false) {
    const key = selected ? 'core-sel' : 'core';
    let m = SceneView.buildingMats.get(key);
    if (!m) {
      m = new THREE.MeshLambertMaterial({ color: new THREE.Color(selected ? SEL_CORE : STAIRCASE_COLOR), flatShading: true, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -4 });
      SceneView.buildingMats.set(key, m);
    }
    return m;
  }
  /** invisible but shadow-casting block volume */
  /** ungeschattete Fläche im exakten Farbwert (Einfärbungen), leicht nach hinten versetzt wie lambert() */
  private static flat(color: number) {
    const key = `f:${color}`;
    let m = SceneView.buildingMats.get(key);
    if (!m) {
      m = new THREE.MeshBasicMaterial({ color, side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: 1, polygonOffsetUnits: 2 });
      SceneView.buildingMats.set(key, m);
    }
    return m;
  }
  private static shadowCaster() {
    let m = SceneView.buildingMats.get('shadow');
    if (!m) {
      m = new THREE.MeshBasicMaterial({ colorWrite: false, depthWrite: false });
      SceneView.buildingMats.set('shadow', m);
    }
    return m;
  }

  /**
   * Linien um `meters` zur Kamera ziehen (im Blickraum, vor der Projektion). Grund (Nutzer 25.11.): Die Geschosslinien liegen auf
   * dem Baukörper, die Wandschicht „Fassade aus dem Grundriss“ steht aber außen davor (Außenwand bis 50 cm). Aus der Ferne
   * schimmerten die Linien durch (geringe Tiefenauflösung), beim Hineinzoomen verdeckte die Wandschicht sie vollständig.
   * polygonOffset hilft bei den bildschirmbreiten Linien-Quads nicht über diese Distanz.
   */
  private static towardCamera(m: LineMaterial, meters: number) {
    m.onBeforeCompile = (shader) => {
      SceneView.zoomScaled(shader);
      shader.vertexShader = shader.vertexShader.replace(
        'vec4 end = modelViewMatrix * vec4( instanceEnd, 1.0 );',
        `vec4 end = modelViewMatrix * vec4( instanceEnd, 1.0 );
        if ( isPerspectiveMatrix( projectionMatrix ) ) {
          start.xyz -= normalize( start.xyz ) * min( ${meters.toFixed(2)}, 0.5 * length( start.xyz ) );
          end.xyz -= normalize( end.xyz ) * min( ${meters.toFixed(2)}, 0.5 * length( end.xyz ) );
        } else {
          start.z += ${meters.toFixed(2)};
          end.z += ${meters.toFixed(2)};
        }`
      );
    };
    m.customProgramCacheKey = () => `toward-camera-${meters}-zoom`;
  }

  /**
   * Linienbreite mit dem Abstand (Nutzer 26.11.: von weit weg wirkten die Kanten sehr dick): gemeinsamer Faktor LINE_ZOOM, je
   * Bild aus dem Kameraabstand gesetzt (render-Schleife). Wirkt auf alle Fettlinien der Baukörper, Wandschicht und Zonen.
   */
  static readonly LINE_ZOOM = { value: 1 };
  private static zoomScaled(shader: { uniforms: Record<string, { value: unknown }>; vertexShader: string }) {
    shader.uniforms.lineZoom = SceneView.LINE_ZOOM;
    shader.vertexShader = 'uniform float lineZoom;\n' + shader.vertexShader.replace('offset *= linewidth;', 'offset *= linewidth * lineZoom;');
  }

  private lineSegments(segments: number[], style: LineStyleKey, shared = false, bias = LINE_DEPTH_BIAS_M) {
    const g = new LineSegmentsGeometry();
    g.setPositions(segments);
    const st = LINE_STYLES[style];
    const m = new LineMaterial({ color: sceneTheme.planLine, linewidth: st.width, transparent: true, opacity: st.opacity * sceneTheme.planEdgeScale, depthWrite: false });
    m.resolution.set(this.container.clientWidth || 800, this.container.clientHeight || 600);
    // small camera-space depth bias so lines win against their faces
    m.polygonOffset = true;
    m.polygonOffsetFactor = -2;
    m.polygonOffsetUnits = -2;
    SceneView.towardCamera(m, bias);
    this.fatLineMaterials.add(m);
    m.addEventListener('dispose', () => this.fatLineMaterials.delete(m));
    const l = new LineSegments2(g, m);
    l.userData.lineStyle = style;
    l.userData.shared = shared;
    l.userData.category = 'building-line';
    l.renderOrder = 3;
    return l;
  }

  /** resting / hovered / selected look: lines change; the volume turns violet only when selected */
  private applyBuildingLineState(grp: THREE.Object3D, sel: boolean, hov: boolean) {
    grp.userData.lineActive = sel || hov;
    grp.userData.lineSel = sel;
    grp.userData.lineHov = hov;
    const facade = this.hasVisibleFacade(grp);
    // PLOTRA: Bei Auswahl wird der Baukörper selbst violett (Wände Flieder hell, Dach eine Stufe kräftiger).
    // Die Materialien sind je Farbe geteilt, deshalb wird das Material getauscht und nicht umgefärbt.
    // einfaches Gebäude (Nutzer 01.12.2026): in jeder Modellart weiß
    const white = !!grp.userData.plainWhite;
    const wall = SceneView.lambert(white ? '#FFFFFF' : planWall());
    const roof = SceneView.lambert(white ? '#FFFFFF' : planRoof());
    const core = SceneView.coreMaterial();
    grp.traverse((o) => {
      const mesh = o as THREE.Mesh;
      if (!mesh.isMesh || Array.isArray(mesh.material)) return;
      const base = (mesh.userData.baseMat as THREE.Material | undefined) ?? mesh.material;
      if (base !== wall && base !== roof && base !== core) return;
      mesh.userData.baseMat = base;
      // Treppenhaus färbt sich mit (22.11.2026): eine Stufe kräftiger als die Fassade, damit der Kern lesbar bleibt
      mesh.material = sel ? (base === core ? SceneView.coreMaterial(true) : (base === wall ? wall : roof)) : base;
    });
    grp.traverse((o) => {
      const style = o.userData.lineStyle as LineStyleKey | undefined;
      if (!style) return;
      const m = (o as LineSegments2).material as LineMaterial;
      const st = LINE_STYLES[style];
      // Stufe 5: Auswahl nur am Umriss (Kantenstil „edge“); Detail-, Abschnitts- und Wohnungslinien bleiben ruhig
      if (facade && SceneView.coveredByFacade(o)) {
        // Wandschicht sichtbar: sie zeichnet alle Kanten selbst (auch den Auswahlumriss, styleFacadeOutline)
        o.visible = false;
      } else if (!this.showDivision && (style === 'unitDivision' || style === 'blockDivision')) {
        // Wohnungsteilung ausgeschaltet (Nutzer 12.12.2026)
        o.visible = false;
      } else if (!sceneTheme.planDetailLines && style !== 'edge' && !o.userData.pitchedRoof) {
        // Konzeptmodell: Baukörper wie aus Schaum geschnitten, ohne Geschoss- und Wohnungslinien
        o.visible = false;
      } else if ((sel || hov) && style === 'edge') {
        m.color.setHex(sel ? selLineOf(grp) : hovLineOf(grp));
        m.linewidth = this.selLineWidth(sel);
        m.opacity = 1;
        o.visible = true;
      } else if (sel || hov) {
        m.color.setHex(planLineOf(grp));
        m.linewidth = st.width;
        m.opacity = Math.max(st.opacity, 0.3) * sceneTheme.planEdgeScale;
        o.visible = true;
      } else {
        m.color.setHex(planLineOf(grp));
        m.linewidth = st.width;
        m.opacity = st.opacity * sceneTheme.planEdgeScale;
        o.visible = !o.userData.shared && !(SceneView.coveredByFacade(o) && this.hasVisibleFacade(grp));
      }
    });
    this.styleFacadeOutline(grp);
    this.applySectionFocus(grp, sel);
    this.dirty = true;
  }

  /** Breite des Auswahlumrisses (Nutzer 26.11.: etwas dünner); auf eingefärbten Baukörpern eine Spur kräftiger */
  private selLineWidth(sel: boolean) {
    const tinted = !!this.lastObjects && this.lastObjects.opts.colorBy !== 'none' && this.lastObjects.opts.colorBy !== 'heights';
    // Auswahl über die Strichstärke (gleiche Farbe wie die Kanten), Überfahren eine Stufe darunter
    return tinted && sel ? 2.25 : sel ? 2 : 1.5;
  }

  /** Umrisskanten der Wandschicht im Zustand des Gebäudes (ruhend, Hover, Auswahl) */
  private styleFacadeOutline(grp: THREE.Object3D) {
    const id = grp.userData.objectId as string | undefined;
    if (!id) return;
    const sel = !!grp.userData.lineSel, hov = !!grp.userData.lineHov;
    const st = LINE_STYLES.edge;
    for (const f of this.facades.children) {
      if (f.userData.solidOf !== id) continue;
      for (const o of f.children) {
        if (o.userData.category !== 'facade-outline') continue;
        const m = (o as LineSegments2).material as LineMaterial;
        m.color.setHex(sel ? selLineOf(grp) : hov ? hovLineOf(grp) : planLineOf(grp));
        m.linewidth = sel || hov ? this.selLineWidth(sel) : st.width;
        m.opacity = sel || hov ? 1 : st.opacity * sceneTheme.planEdgeScale;
      }
    }
  }

  // ---------------- angewählter Hausabschnitt ----------------
  private sectionFocus: { objectId: string; index: number } | null = null;

  /** Hausabschnitt `index` des Gebäudes hervorheben (null: keiner); ohne Neuaufbau der Geometrie */
  setSectionFocus(objectId: string | null, index: number | null) {
    const next = objectId && index !== null ? { objectId, index } : null;
    const prev = this.sectionFocus;
    if (prev?.objectId === next?.objectId && prev?.index === next?.index) return;
    this.sectionFocus = next;
    for (const id of new Set([prev?.objectId, next?.objectId])) {
      const g = id ? this.objectGroups.get(id) : undefined;
      if (g?.userData.isBuilding) this.applySectionFocus(g, !!g.userData.selected);
    }
    this.dirty = true;
  }

  /** Abschnitt (blockIndex) des Gebäudes `objectId` unter dem Mauszeiger, null ohne Treffer */
  pickBlock(clientX: number, clientY: number, objectId: string): number | null {
    const g = this.objectGroups.get(objectId);
    if (!g) return null;
    this.raycaster.setFromCamera(this.ndc(clientX, clientY), this.camera);
    const meshes: THREE.Object3D[] = [];
    g.traverse((o) => {
      if ((o as THREE.Mesh).isMesh && o.visible && typeof o.userData.blockIndex === 'number') meshes.push(o);
    });
    const hit = this.raycaster.intersectObjects(meshes, false)[0];
    return hit ? (hit.object.userData.blockIndex as number) : null;
  }

  /**
   * Gewähltes Gebäude mit angewähltem Abschnitt: nur dieser Abschnitt bleibt violett (die übrigen zeigen das ruhende
   * Material), dazu eine kräftige Kantenlinie um den Abschnitt – auch in den Farbmodi (Funktion, Wohnungsgröße).
   */
  private applySectionFocus(grp: THREE.Object3D, sel: boolean) {
    grp.userData.selected = sel;
    for (const old of grp.children.filter((c) => c.userData.sectionFocusLine)) {
      grp.remove(old);
      disposeObject(old);
    }
    const f = this.sectionFocus;
    const k = f && sel && f.objectId === grp.userData.objectId ? f.index : null;
    const edges: number[] = [];
    grp.traverse((o) => {
      const mesh = o as THREE.Mesh;
      if (!mesh.isMesh || typeof mesh.userData.blockIndex !== 'number') return;
      const base = mesh.userData.baseMat as THREE.Material | undefined;
      if (k !== null && base && mesh.userData.blockIndex !== k) mesh.material = base;
      if (k !== null && mesh.userData.blockIndex === k && (mesh.userData.category === 'building' || mesh.userData.category === 'building-roof'))
        SceneView.edgeSegments(mesh.geometry, edges);
    });
    if (edges.length) {
      const l = this.lineSegments(edges, 'edge');
      const m = (l as LineSegments2).material as LineMaterial;
      m.color.setHex(selLineOf(grp));
      m.linewidth = this.selLineWidth(true);
      m.opacity = 1;
      l.userData.lineStyle = undefined;
      l.userData.sectionFocusLine = true;
      l.renderOrder = 4;
      l.raycast = () => {};
      grp.add(l);
    }
  }

  /** local [x, y, z] polyline → three segment pairs (x, z, −y) */
  private static polylineSegments(pl: number[], out: number[]) {
    for (let i = 0; i + 5 < pl.length; i += 3) out.push(pl[i], pl[i + 2], -pl[i + 1], pl[i + 3], pl[i + 5], -pl[i + 4]);
  }

  private static edgeSegments(g: THREE.BufferGeometry, out: number[]) {
    const e = new THREE.EdgesGeometry(g, 20);
    const a = e.getAttribute('position');
    for (let i = 0; i < a.count; i++) out.push(a.getX(i), a.getY(i), a.getZ(i));
    e.dispose();
  }

  /**
   * Darstellung „Höhen“ (Datenfarben 02.12.2026): färbt den Baukörper nach seiner Höhe über Gelände, je Abschnitt (blockIndex) die
   * höchste Oberkante – sonst würde jedes Geschoss eigen gefärbt. Läuft direkt nach buildBuilding, solange die Gruppe noch auf
   * Höhe 0 steht (Geländeanpassung kommt später); die NN-Zahlen (updateHeightLabels) bleiben zusätzlich.
   */
  private tintByHeight(grp: THREE.Group) {
    grp.updateMatrixWorld(true);
    const box = new THREE.Box3();
    const tops = new Map<number | 'alle', number>();
    const meshes: THREE.Mesh[] = [];
    let hoechste = 0;
    grp.traverse((o) => {
      const m = o as THREE.Mesh;
      const cat = String(m.userData?.category ?? '');
      if (!m.isMesh || !cat.startsWith('building') || cat === 'building-plinth') return;
      box.setFromObject(m);
      const key = (m.userData.blockIndex as number | undefined) ?? 'alle';
      tops.set(key, Math.max(tops.get(key) ?? 0, box.max.y));
      hoechste = Math.max(hoechste, box.max.y);
      meshes.push(m);
    });
    for (const m of meshes) {
      const top = tops.get((m.userData.blockIndex as number | undefined) ?? 'alle') ?? hoechste;
      m.material = SceneView.lambert(heightClassColor(top));
    }
  }

  private buildBuilding(grp: THREE.Group, b: BuildingObject, sel: boolean, hov: boolean, colorBy: ColorBy, fnColor: Map<string, string>, unitOrder?: string[]) {
    // the "heights" display mode leaves the massing in the neutral (white) look and only adds NN labels
    if (colorBy === 'heights') colorBy = 'none';
    // einfaches Gebäude (Nutzer 01.12.2026): weißer Baukörper auch in der Karte (dort sonst Ahorn), Wohnungsteilung als feine Linie
    const plainWhite = this.buildingWhite ?? buildingDetailOf(b) === 'einfach';
    grp.userData.plainWhite = plainWhite;
    const planWall = () => (plainWhite ? '#FFFFFF' : sceneTheme.planWall);
    const planRoof = () => (plainWhite ? '#FFFFFF' : sceneTheme.planRoof);
    const fnColorOf = (fid?: string) => fnColor.get(fid ?? '') ?? (fid === 'commercial' ? PAL.useRetail : fid === 'apartments' ? PAL.useResidential : PAL.useTechnical);
    // Einfärbungen (Wohnungsgrößen, Nutzung): Flächen ungeschattet im exakten Tokenwert – Oberseite = Seite (Nutzer 25.11.)
    const tinted = colorBy === 'unit' || colorBy === 'function' || colorBy === 'unitSun';
    // Besonnung je Wohnung: Schlüssel = Index des Volumens in meshDatas (wie collectUnits)
    const sunOf = (md: MeshData) => {
      const det = b.detailing;
      return unitSunColor(this.unitSunHours?.get(unitSunKey(b.id, det.type === 'detailed' ? (det.meshDatas?.indexOf(md) ?? -1) : -1)));
    };
    const addMesh = (g: THREE.BufferGeometry, mat: THREE.Material, category = 'building', shadow = true) => {
      if (tinted && (mat as THREE.MeshLambertMaterial).isMeshLambertMaterial && category !== 'building-roof')
        mat = SceneView.flat((mat as THREE.MeshLambertMaterial).color.getHex());
      const mesh = new THREE.Mesh(g, mat);
      mesh.castShadow = shadow;
      mesh.receiveShadow = true;
      mesh.userData.category = category;
      mesh.userData.objectId = b.id;
      mesh.userData.noTint = true; // hover/selection only changes the lines
      grp.add(mesh);
      return mesh;
    };
    const edgeSegs: number[] = [];
    const d = b.detailing;
    // Geschossstapel (Dok. 68): Teile mit eigenem Umriss; je Hausabschnitt das erste veränderte Geschoss (−1 = ganzes Gebäude)
    const st = stackParts(b as any);
    const fmOf = (bi: number | undefined | null): number | undefined => st?.firstModified.get(bi ?? -1);
    const stackCut = (bi: number): number => Math.min(...(st?.parts.filter((p) => p.blockIndex === bi && p.modified).map((p) => p.z0) ?? [Infinity]));
    const topModified = (bi: number | null): boolean => {
      if (!st) return false;
      const ps = st.parts.filter((p) => p.blockIndex === bi);
      const top = ps.reduce((m, p) => (p.floorTo > (m?.floorTo ?? -1) ? p : m), undefined as (typeof ps)[number] | undefined);
      return !!top?.modified;
    };
    /** Teile eines Abschnitts (bi; null = ganzes Gebäude) geschossweise extrudieren */
    const stackFloors = (bi: number | null, onlyModified: boolean, put: (g: THREE.BufferGeometry | null, floor: number) => void) => {
      for (const p of st?.parts ?? []) {
        if (p.blockIndex !== bi || (onlyModified && !p.modified)) continue;
        let z = p.z0;
        p.floorHeights.forEach((h, i) => {
          put(extrude(p.polygon, h, z), p.floorFrom + i);
          z += h;
        });
      }
    };
    {
      // contact shadow at the foot of the facades (local coordinates of the building group)
      const fp = footprintPolygon(b.footprint);
      const closedRing = b.footprint.type === 'polyline' && b.footprint.points.length > 3 && Math.hypot(b.footprint.points[0].x - b.footprint.points[b.footprint.points.length - 1].x, b.footprint.points[0].y - b.footprint.points[b.footprint.points.length - 1].y) < 0.05;
      let cs: THREE.BufferGeometry | null = null;
      if (closedRing && b.footprint.type === 'polyline') {
        // ring (O): outer wall shades outwards, the courtyard wall into the courtyard (negative width = inwards)
        const f = b.footprint;
        const al = f.alignment ?? 'center';
        const lD = al === 'center' ? f.width / 2 : al === 'left' ? 0 : f.width;
        const rD = lD - f.width;
        const a = offsetPolyline(f.points, lD).slice(0, -1);
        const c = offsetPolyline(f.points, rD).slice(0, -1);
        const area = (q: Point2[]) => Math.abs(q.reduce((s2, p, i) => s2 + p.x * q[(i + 1) % q.length].y - q[(i + 1) % q.length].x * p.y, 0));
        const [outer, inner] = area(a) >= area(c) ? [a, c] : [c, a];
        const g1 = contactShadowGeometry([outer]);
        const g2 = contactShadowGeometry([inner], -0.9);
        cs = g1 && g2 ? mergeGeometries([g1, g2], false) : g1 ?? g2;
      } else if (fp.length >= 3) cs = contactShadowGeometry([fp]);
      if (cs) grp.add(contactShadowMesh(cs));
    }
    if (d.type === 'detailed' && d.meshDatas?.length) {
      const volumes = d.meshDatas.filter((m) => m.properties?.type === 'block-volume');
      // vereinigter Umriss je Hausabschnitt: Eckabschnitte bestehen aus einem Quader je Streifen – ohne Vereinigung
      // liefen Kanten über die Streifenfuge quer durch die Eckwohnung (Nutzer 13.11.2026)
      const outlineOf = new Map<number, Ring[]>();
      for (const md of volumes) {
        if (fmOf(md.properties?.blockIndex ?? 0) !== undefined) continue; // gestapelter Abschnitt: geschossweise unten
        const prism = outlinePrism(md);
        const g = prism?.geometry ?? meshDataGeometry(md);
        if (!g) continue;
        if (prism) outlineOf.set(md.properties?.blockIndex ?? 0, prism.rings);
        SceneView.edgeSegments(g, edgeSegs);
        addMesh(g, colorBy === 'none' ? SceneView.lambert(planWall()) : SceneView.shadowCaster(), 'building', true).userData.blockIndex = md.properties?.blockIndex;
      }
      if (st?.firstModified.size) {
        // gestapelte Abschnitte: unveränderte Geschosse am Abschnittsumriss, veränderte mit ihrem Umriss (ohne Wohnungen)
        for (const bi of st.firstModified.keys()) {
          stackFloors(bi, false, (g) => {
            if (!g) return;
            const geo = g.index ? g.toNonIndexed() : g;
            SceneView.edgeSegments(geo, edgeSegs);
            addMesh(geo, colorBy === 'none' ? SceneView.lambert(planWall()) : SceneView.shadowCaster(), 'building', true).userData.blockIndex = bi;
          });
          // Staffelgeschoss mit eigenem Grundriss (Dok. 118): dessen Wohnungen zeichnet die Schleife unten, kein weißer Block darüber
          const planned = new Set(d.meshDatas.filter((m) => m.properties?.stackPlan && m.properties.type === 'apartment' && ((m.properties.blockIndex ?? 0) === bi || m.properties.stackCovers?.includes(bi))).map((m) => m.properties.floorIndex));
          if (colorBy !== 'none' && !st.rotation)
            stackFloors(bi, true, (g, f) => {
              if (g && !planned.has(f)) addMesh(g, SceneView.lambert(PAL.white), 'building-unit', true).userData.blockIndex = bi;
            });
        }
      }
      // Treppenhaus (Nutzer 26.11.2026): unterscheidet sich in Farbe und Höhe nicht mehr vom Baukörper – im Standard kein
      // eigener grauer Kern auf dem Dach (vorher hellgrau, mit Tiefenversatz vor die Dachfläche gezogen)
      if (colorBy !== 'none') {
        // function / unit-size mode: unit volumes become visible (layers BuildingFunction / UnitType)
        for (const md of d.meshDatas) {
          const t = md.properties?.type;
          const fmu = fmOf(md.properties?.blockIndex ?? 0);
          const fl = md.properties?.floorIndex ?? -1;
          if (fmu !== undefined && fl >= fmu && !md.properties?.stackPlan) {
            // verändertes Geschoss: keine Wohnungen – außer bei reiner Drehung (Dok. 68 Stufe 6): das Regelgeschoss, gedreht; und außer
            // den Wohnungen eines Staffelgrundrisses (Dok. 118, `stackPlan`), die wie die übrigen gezeichnet werden
            if (!st?.rotation || t === 'staircase') continue;
            const deg = st.rotation.angle(fl);
            const a = (deg * Math.PI) / 180;
            const pv = st.rotation.pivot;
            const pos = md.mesh?.positions;
            if (!pos) continue;
            const rp = [...pos];
            for (let i = 0; i + 2 < rp.length; i += 3) {
              const dx = rp[i] - pv.x;
              const dy = rp[i + 1] - pv.y;
              rp[i] = pv.x + dx * Math.cos(a) - dy * Math.sin(a);
              rp[i + 1] = pv.y + dx * Math.sin(a) + dy * Math.cos(a);
            }
            const rmd = { ...md, mesh: { ...md.mesh!, positions: rp } } as MeshData;
            const g2 = (t !== 'gallery' ? outlinePrism(rmd)?.geometry : null) ?? meshDataGeometry(rmd);
            if (!g2) continue;
            let c2 = t === 'gallery' ? GALLERY_COLOR : PAL.white; // Farbmodi: Neutrales weiß wie bisher (über jeder Modellart)
            if (colorBy === 'function') {
              const bl = d.blocks[md.properties.blockIndex ?? 0];
              c2 = fnColorOf(bl?.floorFunctionIds?.[fl] ?? (t === 'commercial' ? 'commercial' : 'apartments'));
            } else if (colorBy === 'unit' && t === 'apartment') c2 = unitTypeColor(md.properties.unitTypeName, unitOrder);
            else if (colorBy === 'unitSun' && t === 'apartment') c2 = sunOf(md);
            addMesh(g2, SceneView.lambert(c2), 'building-unit', true).userData.blockIndex = md.properties?.blockIndex;
            continue;
          }
          if (t === 'gallery') {
            const gg = meshDataGeometry(md);
            if (gg) addMesh(gg, SceneView.lambert(GALLERY_COLOR), 'building-unit', true).userData.blockIndex = md.properties?.blockIndex;
            continue;
          }
          if (t === 'room') {
            // Beherbergung (Dok. 121 N1): Zimmer in der Nutzungsfarbe, barrierefreie Zimmer dunkler, Etagenoffice/Lobby hell;
            // Büro (N2): Arbeitszone in der Nutzungsfarbe, Mittelzone heller, Flur fast weiß
            const gr = outlinePrism(md)?.geometry ?? meshDataGeometry(md);
            if (!gr) continue;
            const kind = md.properties.unitTypeName;
            let cr: string = PAL.white;
            if (colorBy === 'function' || colorBy === 'unit') {
              const base = new THREE.Color(fnColorOf(md.properties.useId ?? 'hotel'));
              if (kind === 'Room-BF') base.lerp(new THREE.Color(0x000000), 0.28);
              else if (kind === 'Service' || kind === 'Lobby' || kind === 'Middle') base.lerp(new THREE.Color(0xffffff), 0.55);
              else if (kind === 'Corridor') base.lerp(new THREE.Color(0xffffff), 0.8);
              cr = '#' + base.getHexString();
            }
            addMesh(gr, SceneView.lambert(cr), 'building-unit', true).userData.blockIndex = md.properties?.blockIndex;
            continue;
          }
          if (t !== 'apartment' && t !== 'commercial' && t !== 'staircase') continue;
          // L-Wohnungen (mehrere Teilrechtecke) als ein Prisma: keine Fugen zwischen den Teilrechtecken
          const g = (t !== 'staircase' ? outlinePrism(md)?.geometry : null) ?? meshDataGeometry(md);
          if (!g) continue;
          // Treppenhaus wie die Wohnungen des Geschosses (Nutzer 26.11.2026): bei Nutzung in der Nutzungsfarbe, sonst neutral weiß
          let color: string = PAL.white;
          if (colorBy === 'function') {
            const bl = d.blocks[md.properties.blockIndex ?? 0];
            // Treppenhaus (floorIndex −1, über alle Geschosse): Nutzung des obersten Geschosses, nicht die Wohnfarbe
            const fi = md.properties.floorIndex ?? 0;
            const ids = bl?.floorFunctionIds;
            color = fnColorOf((fi >= 0 ? ids?.[fi] : ids?.[ids.length - 1]) ?? (t === 'commercial' ? 'commercial' : 'apartments'));
          } else if (colorBy === 'unit' && t === 'apartment') color = unitTypeColor(md.properties.unitTypeName, unitOrder);
          else if (colorBy === 'unitSun' && t === 'apartment') color = sunOf(md);
          else if (colorBy === 'unit' && t === 'staircase') {
            // Treppenhaus in der Farbe der nächstgelegenen Wohnung (kein heller Fleck zwischen den Wohnungen). Der Kern ist ein Körper
            // über alle Geschosse; sichtbar ist seine Oberseite → Wohnungen des obersten Geschosses im selben Abschnitt
            const c0 = SceneView.meshCentroid(md);
            const bi0 = md.properties?.blockIndex ?? 0;
            let topFloor = -1;
            for (const o2 of d.meshDatas) if (o2.properties?.type === 'apartment' && (o2.properties.blockIndex ?? 0) === bi0) topFloor = Math.max(topFloor, o2.properties.floorIndex ?? -1);
            const sameFloor = md.properties?.floorIndex;
            let best: { d: number; name?: string } | null = null;
            for (const o2 of d.meshDatas) {
              if (o2.properties?.type !== 'apartment' || (o2.properties.blockIndex ?? 0) !== bi0) continue;
              if ((o2.properties.floorIndex ?? -1) !== (sameFloor ?? topFloor)) continue;
              const c1 = SceneView.meshCentroid(o2);
              const dd = (c1.x - c0.x) ** 2 + (c1.y - c0.y) ** 2;
              if (!best || dd < best.d) best = { d: dd, name: o2.properties.unitTypeName };
            }
            if (best) color = unitTypeColor(best.name, unitOrder);
          }
          addMesh(g, SceneView.lambert(color), 'building-unit', true).userData.blockIndex = md.properties?.blockIndex;
        }
      }
      // detail lines (lineDatas → line styles)
      const byStyle: Record<LineStyleKey, { normal: number[]; shared: number[] }> = {
        edge: { normal: sceneTheme.planDetailLines ? edgeSegs : SceneView.withoutFloorJoints(edgeSegs), shared: [] },
        detailEdge: { normal: [], shared: [] },
        blockDivision: { normal: [], shared: [] },
        unitDivision: { normal: [], shared: [] }
      };
      // Treppenhaus-Kontur (shaft-wall) kommt in ein eigenes Objekt: nur im 2D-/Grundrissmodus sichtbar, im 3D zeigt das
      // Treppenhaus nur den grauen Block ohne Kontur (Nutzer 11.11.2026).
      const shaftSegs: number[] = [];
      for (const ld of (d.lineDatas ?? []) as LineDataLike[]) {
        const t = ld.properties?.type;
        if (t === 'shaft-wall') {
          for (const pl of ld.polylines ?? []) SceneView.polylineSegments(pl, shaftSegs);
          continue;
        }
        // Abschnittsumriss der Engine weglassen: den Umriss zeichnen die Volumenkanten (edge), die auch Vor- und Rücksprünge der
        // Plastizität kennen – sonst doppelte, versetzte Linien (Nutzer 26.11.)
        if (t === 'block-outline') continue;
        const style: LineStyleKey = t === 'block-separating-wall' ? 'blockDivision' : t === 'floor-slab' ? 'detailEdge' : 'unitDivision';
        const target = ld.shared ? byStyle[style].shared : byStyle[style].normal;
        const ldBlock = ld.properties?.blockIndex ?? 0;
        if (fmOf(ldBlock) !== undefined) {
          // gestapelter Abschnitt: Linien nur bis zum ersten veränderten Geschoss (Umriss und Decken zeichnen die Teile)
          if (style === 'detailEdge') continue;
          const cut = stackCut(ldBlock) + 0.01;
          const segs: number[] = [];
          for (const pl of ld.polylines ?? []) SceneView.polylineSegments(pl, segs);
          for (let i = 0; i + 5 < segs.length; i += 6) if (segs[i + 1] <= cut && segs[i + 4] <= cut) target.push(...segs.slice(i, i + 6));
          continue;
        }
        const rings = style === 'detailEdge' ? outlineOf.get(ldBlock) : undefined;
        if (rings) {
          // Streifenumrisse und Deckenkanten: Kanten über die Streifenfuge im Inneren entfallen
          const segs: number[] = [];
          for (const pl of ld.polylines ?? []) SceneView.polylineSegments(pl, segs);
          for (const v of dropSeamSegments(segs, rings)) target.push(v);
        } else for (const pl of ld.polylines ?? []) SceneView.polylineSegments(pl, target);
      }
      // Dachrand der Baukörperlinien getrennt halten: steht die Wandschicht mit Attika, zeichnet sie den Dachrand selbst
      const de = byStyle.detailEdge.normal;
      let topY = -Infinity;
      for (let i = 1; i < de.length; i += 3) topY = Math.max(topY, de[i]!);
      const roofRim: number[] = [];
      const rest: number[] = [];
      for (let i = 0; i + 5 < de.length; i += 6) (de[i + 1]! > topY - 0.05 && de[i + 4]! > topY - 0.05 ? roofRim : rest).push(...de.slice(i, i + 6));
      byStyle.detailEdge.normal = rest;
      for (const key of Object.keys(byStyle) as LineStyleKey[]) {
        if (byStyle[key].normal.length) grp.add(this.lineSegments(byStyle[key].normal, key));
        if (byStyle[key].shared.length) grp.add(this.lineSegments(byStyle[key].shared, key, true));
      }
      if (roofRim.length) {
        const rim = this.lineSegments(roofRim, 'detailEdge');
        rim.userData.roofRim = true;
        grp.add(rim);
      }
      if (shaftSegs.length) {
        const shaftLine = this.lineSegments(shaftSegs, 'unitDivision');
        shaftLine.userData.shaftWallLine = true;
        shaftLine.visible = this.viewMode === '2d';
        grp.add(shaftLine);
      }
    } else {
      // basic / volume / detailed-without-meshes: per-floor (basic) or single volume, white unless coloured by function
      const color = (fid?: string) => (colorBy === 'function' ? fnColorOf(fid) : colorBy === 'none' ? planWall() : PAL.white);
      let curBlock: number | undefined;
      const add = (g: THREE.BufferGeometry | null, fid?: string) => {
        if (!g) return;
        const geo = g.index ? g.toNonIndexed() : g;
        SceneView.edgeSegments(geo, edgeSegs);
        addMesh(geo, SceneView.lambert(color(fid))).userData.blockIndex = curBlock;
      };
      const fan = d.type === 'basic' && b.footprint.type === 'polygon' && fanMatches(d.fan as any, b.footprint.polygon) ? d.fan : undefined;
      if (fan?.units.length && d.type === 'basic') {
        // Vieleck-Punkthaus (Dok. 68 §5.3): Kern durch alle Geschosse; im Farbmodus die Fächer je Wohngeschoss (bei reiner Drehung gedreht)
        const H = d.floors.reduce((s2, f) => s2 + f.height, 0);
        // Kern nur in den Farbmodi als Füllung zwischen den Fächern: gleiche Höhe und Farbe wie der Baukörper (Nutzer 26.11.)
        const cg = colorBy !== 'none' ? extrude(fan.core, H, 0) : null;
        if (cg) addMesh(cg, SceneView.lambert(colorBy === 'function' ? fnColorOf('apartments') : PAL.white), 'building-unit', true);
        const base = footprintPolygon(b.footprint);
        // Staffelgeschoss mit eigener Fächerteilung (Dok. 118): dessen Wohnungen im Farbmodus
        const sfb = st && !st.rotation ? staffelFanBuilding(b as never) : null;
        const sfan = sfb && !sfb.skipped.length && sfb.building.detailing.type === 'basic' ? sfb.building.detailing.fan : undefined;
        const fanSegs: number[] = [];
        const fanSeen = new Set<string>();
        let z = 0;
        d.floors.forEach((f, k) => {
          const part = st?.parts.find((p) => k >= p.floorFrom && k <= p.floorTo);
          const sfOn = !!sfan && sfb!.floors.includes(k);
          const modified = !!part?.modified && !st?.rotation && !sfOn;
          const deg = st?.rotation ? st.rotation.angle(k) : 0;
          const rot = (q: Point2): Point2 => {
            if (!deg) return q;
            const a = (deg * Math.PI) / 180;
            const pv = st!.rotation!.pivot;
            const dx = q.x - pv.x;
            const dy = q.y - pv.y;
            return { x: pv.x + dx * Math.cos(a) - dy * Math.sin(a), y: pv.y + dx * Math.sin(a) + dy * Math.cos(a) };
          };
          const slab = part ? part.polygon : base;
          if (colorBy !== 'none' && f.functionId === 'apartments' && !modified) {
            const edgeG = extrude(slab, f.height, z);
            if (edgeG) SceneView.edgeSegments(edgeG.index ? edgeG.toNonIndexed() : edgeG, edgeSegs);
            for (const u of sfOn ? sfan!.units : fan.units) {
              const g = extrude(u.polygon.map(rot), f.height, z);
              if (!g) continue;
              const color = colorBy === 'unit' ? unitTypeColor(u.unitType, unitOrder) : fnColorOf(f.functionId);
              addMesh(g, SceneView.lambert(color), 'building-unit', true);
            }
          } else {
            add(extrude(slab, f.height, z), f.functionId);
            // frei gezeichnetes Punkthaus (Nutzer 12.12.2026): Wohnungsteilung als feine Linie wie bei Liniengebäuden – Trennlinien
            // auf der Decke jedes Wohngeschosses (sichtbar auf dem Dach) und senkrecht an der Fassade
            if (f.functionId === 'apartments' && !modified) {
              const onEdge = (q: Point2): boolean => slab.some((a, i) => {
                const c = slab[(i + 1) % slab.length]!;
                const L = Math.hypot(c.x - a.x, c.y - a.y) || 1;
                const t = ((q.x - a.x) * (c.x - a.x) + (q.y - a.y) * (c.y - a.y)) / (L * L);
                return t > -0.01 && t < 1.01 && Math.abs((q.x - a.x) * (c.y - a.y) - (q.y - a.y) * (c.x - a.x)) / L < 0.05;
              });
              const key = (a: Point2, c: Point2): string => {
                const k1 = `${a.x.toFixed(2)},${a.y.toFixed(2)}`, k2 = `${c.x.toFixed(2)},${c.y.toFixed(2)}`;
                return k1 < k2 ? `${k1}|${k2}|${k}` : `${k2}|${k1}|${k}`;
              };
              const top = z + f.height;
              for (const ring of [...fan.units.map((u) => u.polygon.map(rot)), fan.core.map(rot)]) {
                ring.forEach((a, i) => {
                  const c = ring[(i + 1) % ring.length]!;
                  const ea = onEdge(a), ec = onEdge(c);
                  if (ea && !fanSeen.has(`v${a.x.toFixed(2)},${a.y.toFixed(2)},${k}`)) {
                    fanSeen.add(`v${a.x.toFixed(2)},${a.y.toFixed(2)},${k}`);
                    fanSegs.push(a.x, z, -a.y, a.x, top, -a.y);
                  }
                  // Kante auf dem Umriss: zeichnet schon die Baukörperkante
                  if (ea && ec && onEdge({ x: (a.x + c.x) / 2, y: (a.y + c.y) / 2 })) return;
                  const kk = key(a, c);
                  if (fanSeen.has(kk)) return;
                  fanSeen.add(kk);
                  fanSegs.push(a.x, top, -a.y, c.x, top, -c.y);
                });
              }
            }
          }
          z += f.height;
        });
        if (fanSegs.length) grp.add(this.lineSegments(fanSegs, 'unitDivision'));
      } else if (st) {
        // Geschossstapel: jedes Geschoss mit seinem Umriss
        if (d.type === 'detailed') {
          for (const [bi, bl] of d.blocks.entries()) {
            curBlock = bi;
            stackFloors(bi, false, (g, f) => add(g, bl.floorFunctionIds?.[f]));
          }
        } else stackFloors(null, false, (g, f) => add(g, d.type === 'basic' ? d.floors[f]?.functionId : d.functionId));
      } else if (d.type === 'detailed' && d.blocks.length) {
        const width = b.footprint.type === 'polyline' ? b.footprint.width : 13;
        for (const [bi, bl] of d.blocks.entries()) {
          curBlock = bi;
          const poly = blockPolygon(bl, width);
          // Gewerbe im EG ohne Vorsprünge der plastischen Fassade (Engine applyRelief, Nutzer 11.12.2026)
          const poly0 = bl.floorFunctionIds?.[0] === 'commercial' && bl.relief?.length ? blockPolygon({ ...bl, relief: undefined }, width) : poly;
          let z = bl.zOffset ?? 0;
          for (let f = 0; f < bl.numberOfFloors; f++) {
            const h = f === 0 ? bl.firstFloorHeight : bl.floorHeight;
            add(extrude(f === 0 ? poly0 : poly, h, z), bl.floorFunctionIds?.[f]);
            z += h;
          }
        }
      } else {
        const poly = footprintPolygon(b.footprint);
        if (d.type === 'basic') {
          let z = 0;
          for (const f of d.floors) {
            add(extrude(poly, f.height, z), f.functionId);
            z += f.height;
          }
        } else add(extrude(poly, buildingHeight(b) || 3, 0), d.type === 'volume' ? d.functionId : undefined);
      }
      if (edgeSegs.length) grp.add(this.lineSegments(sceneTheme.planDetailLines ? edgeSegs : SceneView.withoutFloorJoints(edgeSegs), 'edge'));
    }
    // roofs (visualisation only; count for the Abstandsflächen)
    // Geneigte Dächer zeichnet die Wandschicht nicht: First, Grate und Ortgänge bleiben auch bei sichtbarer Wandschicht (Nutzer
    // 26.11.). Die Traufe (waagrecht auf der Traufhöhe dieses Abschnitts) zeichnet dann die Oberkante der Wandschicht weiter außen.
    // Je Abschnitt trennen: der First eines niedrigen Abschnitts kann auf der Traufhöhe eines höheren liegen.
    const roofEdges: number[] = [];
    const eaveEdges: number[] = [];
    const splitEave = (g: THREE.BufferGeometry, top: number) => {
      const segs: number[] = [];
      SceneView.edgeSegments(g, segs);
      for (let i = 0; i + 5 < segs.length; i += 6)
        (Math.abs(segs[i + 1]! - top) < 0.05 && Math.abs(segs[i + 4]! - top) < 0.05 ? eaveEdges : roofEdges).push(...segs.slice(i, i + 6));
    };
    const roofColor = colorBy === 'none' ? planRoof() : PAL.frost10; // Farbmodi: Dach wie bisher
    const fp = b.footprint;
    // Einfärbungen (Wohnungsgrößen, Nutzung): Dächer ausblenden (Blick in das oberste Geschoss)
    // Konzeptmodell (Nutzer 26.11.): Dachformen bleiben sichtbar – in der Nutzungsfarbe des obersten Geschosses, wie ein
    // Schaummodell; in den übrigen Farbmodi weiter ohne Dach (Blick ins oberste Geschoss)
    const conceptRoofs = tinted && colorBy === 'function' && modelState.style === 'concept';
    if (fp.type === 'polyline' && (!tinted || conceptRoofs)) {
      if (d.type === 'detailed') {
        const tops = d.blocks.map((bl) => (bl.zOffset ?? 0) + (bl.numberOfFloors > 0 ? bl.firstFloorHeight + (bl.numberOfFloors - 1) * bl.floorHeight : 0));
        // gable walls only where the roof does not run on into the next section (free end, other storeys or roof)
        const caps = roofCaps(d.blocks.map((bl, bi) => ({ centerline: bl.centerline, roof: bl.roof, top: tops[bi] })));
        d.blocks.forEach((bl, bi) => {
          if (!bl.roof || bl.roof.type === 'flat' || topModified(bi)) return; // verändertes oberstes Geschoss: Flachdach
          const g = roofGeometry(bl.centerline, bl.widths?.length ? bl.widths : fp.width, tops[bi], bl.roof, caps[bi].start, caps[bi].end);
          if (!g) return;
          splitEave(g, tops[bi]!);
          const rc = conceptRoofs ? fnColorOf(bl.floorFunctionIds?.[bl.numberOfFloors - 1]) : roofColor;
          const rm = addMesh(g, SceneView.lambert(rc), 'building-roof');
          rm.userData.blockIndex = bi;
          rm.userData.roofTop = tops[bi]!;
        });
      } else if (d.roof && d.roof.type !== 'flat' && !topModified(null)) {
        // Tiefe je Schenkel: jede Seite rückt um ihre halbe Tiefe, das Dach hat je Seite deren Tiefe
        const ds = footprintDepths(fp);
        const half = typeof ds === 'number' ? ds / 2 : ds.map((x) => x / 2);
        const neg = typeof half === 'number' ? -half : half.map((x) => -x);
        const c = fp.alignment === 'left' ? offsetPolyline(fp.points, neg) : fp.alignment === 'right' ? offsetPolyline(fp.points, half) : fp.points;
        const g = roofGeometry(c, ds, buildingHeight(b) || 3, d.roof);
        if (g) {
          splitEave(g, buildingHeight(b) || 3);
          addMesh(g, SceneView.lambert(conceptRoofs ? fnColorOf('apartments') : roofColor), 'building-roof');
        }
      }
    } else if (fp.type === 'polygon' && (!tinted || conceptRoofs) && d.type !== 'detailed' && d.roof && d.roof.type !== 'flat' && !topModified(null)) {
      // freie Polygone (Punkthaus, Solitär): Walm/Sattel/Pult per Straight Skeleton mit Dachüberstand (skeletonRoof.ts, Dok. 85 §2)
      const top = buildingHeight(b) || 3;
      const g = polygonRoofGeometry(footprintPolygon(fp), top, d.roof);
      if (g) {
        splitEave(g, top - POLYGON_ROOF_OVERHANG * Math.tan((Math.min(75, Math.max(3, d.roof.angle)) * Math.PI) / 180));
        addMesh(g, SceneView.lambert(conceptRoofs ? fnColorOf('apartments') : roofColor), 'building-roof');
      }
    }
    if (roofEdges.length) {
      // auf der Dachfläche selbst: wenige Zentimeter genügen; Kanten innerhalb einer anstoßenden Wandschicht bleiben verdeckt
      const rl = this.lineSegments(roofEdges, 'edge', false, 0.03);
      rl.userData.pitchedRoof = true;
      grp.add(rl);
    }
    if (eaveEdges.length) {
      const el = this.lineSegments(eaveEdges, 'edge');
      el.userData.roofRim = true;
      el.userData.roofEave = true;
      grp.add(el);
    }
    grp.userData.roofGrown = 0;
    this.growRoofs(grp);
    this.applyBuildingLineState(grp, sel, hov);
  }

  /**
   * Außenanlagen (outdoor.ts): Grün und befestigte Flächen als Bodenbemalung unter Zonen, Parks und Stellplätzen.
   * Nicht anwählbar (keine objectId) – ein Klick trifft die Zone darunter, deren Panel die Einstellungen trägt.
   */
  private addOutdoor(objects: PlotraObject[]) {
    const plans = outdoorPlans(objects);
    if (!plans.length) return;
    const g = new THREE.Group();
    g.userData.category = 'outdoor';
    const mat = (color: number) => new THREE.MeshBasicMaterial({ color, depthWrite: false, side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: -1 });
    const paved = mat(COLORS.outdoorPaved);
    const green = mat(COLORS.outdoorGreen);
    const add = (list: OutdoorPoly[], m: THREE.Material, y: number, order: number) => {
      for (const p of list) {
        if (p.outer.length < 3) continue;
        const ccw = (r: Point2[]) => (isClockwise(r) ? [...r].reverse() : r);
        const shape = new THREE.Shape(ccw(p.outer).map((q) => new THREE.Vector2(q.x, q.y)));
        for (const h of p.holes) if (h.length >= 3) shape.holes.push(new THREE.Path([...ccw(h)].reverse().map((q) => new THREE.Vector2(q.x, q.y))));
        const geo = new THREE.ShapeGeometry(shape);
        geo.rotateX(-Math.PI / 2);
        geo.translate(0, y, 0);
        const mesh = new THREE.Mesh(geo, m);
        mesh.userData.category = 'outdoor';
        mesh.userData.noTint = true;
        mesh.renderOrder = order;
        g.add(mesh);
      }
    };
    for (const pl of plans) {
      add(pl.paved, paved, 0.03, 0);
      add(pl.green, green, 0.05, 0);
    }
    this.objects.add(g);
  }

  /** Baumreihe: die Bäume zeichnet treeInstances; hier nur die Linie (bei Auswahl/Hover) und eine unsichtbare Trefferfläche */
  private buildTreeRow(grp: THREE.Group, o: PlotraObject, sel: boolean, hov: boolean) {
    if (o.type !== 'treeRow' || o.footprint.type !== 'polyline') return;
    const band = footprintPolygon(o.footprint);
    const fill = band.length >= 3 ? flatShape(band, 0.1) : null;
    if (fill) {
      const m = new THREE.Mesh(fill, new THREE.MeshBasicMaterial({ transparent: true, opacity: sel ? 0.14 : hov ? 0.08 : 0, color: COLORS.contextSelectedEdge, depthWrite: false, side: THREE.DoubleSide }));
      m.userData.category = 'treeRow';
      m.userData.objectId = o.id;
      m.userData.noTint = true;
      m.renderOrder = 1;
      grp.add(m);
    }
    if (sel || hov) {
      const pts = o.footprint.points;
      const pos: number[] = [];
      for (let i = 1; i < pts.length; i++) pos.push(pts[i - 1].x, 0.2, -pts[i - 1].y, pts[i].x, 0.2, -pts[i].y);
      const lg = new THREE.BufferGeometry();
      lg.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
      const l = new THREE.LineSegments(lg, new THREE.LineBasicMaterial({ color: sel ? COLORS.contextSelectedEdge : COLORS.contextHoverEdge }));
      l.userData.category = 'treeRow';
      l.renderOrder = 2;
      grp.add(l);
    }
  }

  private buildFlat(grp: THREE.Group, o: PlotraObject, sel: boolean, hov: boolean) {
    if (!('footprint' in o) || !o.footprint) return;
    const poly = footprintPolygon(o.footprint);
    const hl = sel ? COLORS.selected : hov ? COLORS.hovered : null;
    let fillColor: number = COLORS.generativeFill;
    let fillOpacity = 0.2;
    let line = COLORS.generative;
    let dashed = false;
    let y = 0.15;
    let category = 'zone';
    if (o.type === 'zone') {
      const t = o.properties.type;
      if (t === 'statistics-zone') {
        fillColor = line = COLORS.statistics;
        fillOpacity = 0.08;
      } else if (t === 'site-boundary') {
        // Grundstück (Stufe 5): Linie Lavendel, Fläche Lavendel 25 % mit Transparenz
        fillColor = COLORS.siteFill;
        line = COLORS.siteBoundary;
        fillOpacity = 0.55;
        dashed = false;
      } else if (t === 'google-clip') {
        // Ausblendfläche Google 3D: grau gestrichelt, kaum Fläche (darunter liegt die ebene Bodenfläche des Ausschnitts)
        fillColor = line = COLORS.setbackExisting;
        fillOpacity = 0.05;
        dashed = true;
        y = 0.4;
      }
    } else if (o.type === 'parking') {
      const ground = o.properties.type === 'ground-parking';
      // ground parking: asphalt (rgb(112,109,106)) with white markings, see below
      fillColor = line = ground ? COLORS.asphalt : COLORS.parking;
      fillOpacity = ground ? 1 : 0.25;
      dashed = o.properties.type !== 'ground-parking';
      y = 0.1;
      category = 'parking';
    } else if (o.type === 'road') {
      fillColor = PALN.white;
      fillOpacity = 1;
      line = COLORS.road;
      y = 0.08;
      category = 'road';
    } else if (o.type === 'park') {
      // Rasen in green-150 mit Kante green-300 (vorher fast weiß und durchscheinend – auf dem hellen Boden unsichtbar)
      fillColor = COLORS.park;
      fillOpacity = 1;
      line = COLORS.parkLine;
      y = 0.12;
      category = 'park';
    } else if (o.type === 'terrainMod') {
      // Geländemodellierung (Hektar): blaue Fläche auf dem Plateau, gewählt kräftiger
      fillColor = COLORS.siteSelected;
      fillOpacity = 0.12;
      line = COLORS.siteSelected;
      y = 0.15;
      category = 'terrain-mod';
    }
    if (o.type === 'zone' && this.outdoorPlotIds.has(o.id)) fillOpacity = 0.03;
    const zoneish = o.type === 'zone' || o.type === 'terrainMod';
    const keepFill = o.type === 'parking' || o.type === 'park';
    const fill = flatShape(poly, y);
    if (fill) {
      const m = new THREE.Mesh(
        fill,
        // selected zones: #286bff at ~40 %, other highlights as before
        new THREE.MeshBasicMaterial({
          // Parkflächen behalten Farbe und Deckkraft (Asphalt mit weißer Markierung bleibt lesbar); Auswahl zeigt die Kontur
          color: o.type === 'terrainMod' ? COLORS.siteSelected : zoneish && sel ? COLORS.selectedHovered : keepFill ? fillColor : (hl ?? fillColor),
          transparent: true,
          opacity: o.type === 'terrainMod' ? (sel ? 0.32 : hl ? 0.22 : 0.12) : zoneish && sel ? (this.outdoorPlotIds.has(o.id) ? 0.14 : 0.4) : hl && !keepFill ? (this.outdoorPlotIds.has(o.id) ? 0.1 : 0.3) : Math.max(fillOpacity, 0.02),
          depthWrite: false,
          side: THREE.DoubleSide
        })
      );
      m.userData.category = category;
      m.userData.objectId = o.id;
      m.userData.noTint = (zoneish && sel) || keepFill;
      m.renderOrder = 1;
      grp.add(m);
    }
    // Kontur bleibt bei Auswahl sichtbar (Nutzer 22.11.2026): gewählt Violett 500 und etwas kräftiger, Hover Lavendel –
    // vorher wurde sie auf Lavendel 100 umgefärbt und verschwand auf der Auswahlfläche
    // Grundstück und Zonen: angewählt Blau (Nutzer 26.11.), sonst Petrol; übrige Flächen wie die Auswahl der Szene
    const zoneLike = (o.type === 'zone' && o.properties.type !== 'statistics-zone' && o.properties.type !== 'google-clip') || o.type === 'terrainMod';
    const hlLine = sel ? (zoneLike ? COLORS.siteSelected : COLORS.contextSelectedEdge) : COLORS.contextHoverEdge;
    const l =
      zoneish
        ? this.fatLoop(poly, y + 0.05, hl ? hlLine : line, sel ? 2 : 1.25, dashed && !sel) // 26.11.: feiner
        : keepFill && hl
          ? this.fatLoop(poly, y + 0.05, hlLine, 1.5, false)
          : lineLoop(poly, y + 0.05, hl ? hlLine : line, dashed);
    l.userData.category = category;
    l.renderOrder = 2;
    grp.add(l);
    // Grenzpunkte an den Ecken nur bei Auswahl (Nutzer 17.11.2026), nicht an Statistikzonen
    if (o.type === 'zone' && o.properties.type !== 'statistics-zone' && sel) this.addCornerPoints(grp, poly, y);
    // Geländemodellierung (Hektar): Ecken als weiße Punkte mit blauem Ring im Blau der Fläche
    if (o.type === 'terrainMod' && sel) this.addCornerPoints(grp, poly, y, 'eckpunkt');
    // selected zone: vertex handles (white circle, blue ring)
    // selected zone: its corners are drawn as edit handles (setHandles, draggable)
    if (o.type === 'parking' && o.properties.type === 'ground-parking') this.addParkingMarkings(grp, o, y);
  }

  /** markings and hatching of a ground parking (layout from the engine, world → group-local) */
  private addParkingMarkings(grp: THREE.Group, o: PlotraObject, y: number) {
    const l = groundParkingLayout(o);
    if (!l.markings.length && !l.hatching.length) return;
    const t = o.transformation;
    const r = -rotationToRad(t.rotation);
    const cos = Math.cos(r);
    const sin = Math.sin(r);
    const local = (p: { x: number; y: number }) => {
      const x = p.x - t.position.x;
      const z = p.y - t.position.y;
      return toV3(x * cos - z * sin, x * sin + z * cos, y + 0.04);
    };
    const pts: number[] = [];
    for (const [a, b] of [...l.markings, ...l.hatching]) {
      const A = local(a);
      const B = local(b);
      pts.push(A.x, A.y, A.z, B.x, B.y, B.z);
    }
    const g = new LineSegmentsGeometry();
    g.setPositions(pts);
    const m = new LineMaterial({ color: PALN.white, linewidth: 1, transparent: true, opacity: 0.95, depthWrite: false });
    m.resolution.set(this.container.clientWidth || 800, this.container.clientHeight || 600);
    this.fatLineMaterials.add(m);
    m.addEventListener('dispose', () => this.fatLineMaterials.delete(m));
    const lines = new LineSegments2(g, m);
    lines.userData.category = 'parking-markings';
    lines.raycast = () => {};
    lines.renderOrder = 3;
    grp.add(lines);
  }

  // ---------------- Bild-Overlays (Uploads) ----------------
  private imageTexture(url: string): THREE.Texture | null {
    const t = this.imageTextures.get(url);
    if (t && t !== 'loading' && t !== 'error') return t;
    if (!t) {
      this.imageTextures.set(url, 'loading');
      new THREE.TextureLoader().setCrossOrigin('anonymous').load(
        url,
        (tex) => {
          tex.colorSpace = THREE.SRGBColorSpace;
          tex.anisotropy = this.renderer.capabilities.getMaxAnisotropy();
          this.imageTextures.set(url, tex);
          if (this.lastObjects) this.setObjects(this.lastObjects.objects, this.lastObjects.opts);
        },
        undefined,
        () => {
          this.imageTextures.set(url, 'error');
          this.onImageOverlayError?.(url);
        }
      );
    }
    return null;
  }

  /**
   * Quad (first 4 footprint corners NW, NE, SE, SW) draped 0.05 m above the terrain, unlit textured
   * material with polygonOffset −4, no depth write; outline only when hovered/selected.
   */
  private buildImageOverlay(grp: THREE.Group, o: PlotraObject, sel: boolean, hov: boolean) {
    const p = o.properties as Record<string, any>;
    const corners = 'footprint' in o && o.footprint?.type === 'polygon' ? o.footprint.polygon.slice(0, 4) : [];
    if (corners.length < 4 || !p.imageUrl) return;
    const tex = this.imageTexture(String(p.imageUrl));
    const [a, b, c, d] = corners;
    const y = 0.05;
    const pos = new Float32Array([a.x, y, -a.y, b.x, y, -b.y, c.x, y, -c.y, d.x, y, -d.y]);
    const uv = new Float32Array([0, 1, 1, 1, 1, 0, 0, 0]);
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    geo.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
    geo.setIndex([0, 3, 2, 0, 2, 1]);
    geo.computeVertexNormals();
    const mat = new THREE.MeshBasicMaterial({
      map: tex,
      color: tex ? PALN.white : PALN.fog25,
      transparent: true,
      opacity: typeof p.opacity === 'number' ? p.opacity : 1,
      polygonOffset: true,
      polygonOffsetFactor: -4,
      polygonOffsetUnits: -4,
      depthWrite: false,
      side: THREE.DoubleSide
    });
    const mesh = new THREE.Mesh(geo, mat);
    mesh.userData.category = 'image-overlay';
    mesh.userData.objectId = o.id;
    mesh.userData.noTint = true;
    mesh.renderOrder = 1 + (this.drapeOrder.get(o.id) ?? 0);
    grp.add(mesh);
    if (sel || hov) {
      const l = lineLoop(corners, y + 0.05, sel && hov ? sceneTheme.lineSelHov : sel ? sceneTheme.lineSel : sceneTheme.lineHov, false);
      l.userData.category = 'image-overlay-outline';
      l.renderOrder = 50;
      grp.add(l);
    }
  }

  /**
   * Importierte Zeichnung (DXF/KML/KMZ): Linien je sichtbarer Ebene in der Ebenenfarbe, 0,06 m über dem Gelände; zum Anklicken
   * ein unsichtbares Rechteck knapp über dem Boden (unter Zonen und Plänen), Umriss nur bei Auswahl/Hover.
   */
  private buildCadOverlay(grp: THREE.Group, o: PlotraObject, sel: boolean, hov: boolean) {
    if (!isCadOverlay(o)) return;
    const cad = o.properties.cad;
    const corners = o.footprint.polygon.slice(0, 4);
    if (corners.length < 4 || !cad?.paths) return;
    const s = cadScale(o);
    const y = 0.06;
    const opacity = typeof o.properties.opacity === 'number' ? o.properties.opacity : 1;
    const byLayer = new Map<number, number[]>();
    for (const q of cad.paths) {
      if (cad.layers[q.l]?.v === false) continue;
      let seg = byLayer.get(q.l);
      if (!seg) byLayer.set(q.l, (seg = []));
      const p = q.p;
      const n = p.length / 2;
      for (let k = 0; k + 1 < n + (q.c ? 1 : 0); k++) {
        const j = (k + 1) % n;
        seg.push(p[2 * k] * s, y, -p[2 * k + 1] * s, p[2 * j] * s, y, -p[2 * j + 1] * s);
      }
    }
    for (const [l, seg] of byLayer) {
      if (!seg.length) continue;
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(seg), 3));
      const color = new THREE.Color(cad.layers[l]?.c ?? '#333333');
      const lines = new THREE.LineSegments(geo, new THREE.LineBasicMaterial({ color, transparent: opacity < 1, opacity, depthWrite: false }));
      lines.raycast = () => {};
      lines.renderOrder = 4;
      lines.userData.category = 'cad-overlay';
      lines.userData.objectId = o.id;
      lines.userData.noTint = true;
      grp.add(lines);
    }
    const [a, b, c, d] = corners;
    const py = 0.02;
    const pick = new THREE.BufferGeometry();
    pick.setAttribute('position', new THREE.BufferAttribute(new Float32Array([a.x, py, -a.y, b.x, py, -b.y, c.x, py, -c.y, d.x, py, -d.y]), 3));
    pick.setIndex([0, 3, 2, 0, 2, 1]);
    const hit = new THREE.Mesh(pick, new THREE.MeshBasicMaterial({ visible: false, side: THREE.DoubleSide }));
    hit.userData.category = 'cad-overlay';
    hit.userData.objectId = o.id;
    hit.userData.noTint = true;
    grp.add(hit);
    if (sel || hov) {
      const l = lineLoop(corners, y + 0.05, sel && hov ? sceneTheme.lineSelHov : sel ? sceneTheme.lineSel : sceneTheme.lineHov, false);
      l.userData.category = 'cad-overlay-outline';
      l.renderOrder = 50;
      grp.add(l);
    }
  }

  /**
   * Importiertes 3D-Modell (IFC/OBJ, Nutzer 01.12.2026): das geladene Modell (geteilte Geometrie) in die Gruppe, skaliert über die
   * Breite des Umrisses; noch nicht geladen → laden und nachreichen, solange die Gruppe noch aktuell ist. Auswahl wie bei
   * Zeichnungen über den Umriss am Boden; Klicks auf das Modell selbst wählen es ebenfalls.
   */
  private buildModelOverlay(grp: THREE.Group, o: PlotraObject, sel: boolean, hov: boolean) {
    if (!isModelOverlay(o)) return;
    const m = o.properties.model;
    grp.userData.isModel = true;
    const attach = (lm: LoadedModel) => {
      const inst = lm.root.clone();
      const s = modelScale(o);
      inst.scale.setScalar(s);
      inst.position.y = m.elevation ?? 0;
      // wie die generierten Baukörper (Nutzer 03.12.2026): Wandfarbe der Modellart, Kanten als Linien; Glas bleibt durchsichtig
      const wall = SceneView.modelWall();
      inst.traverse((x) => {
        x.userData.objectId = o.id;
        x.userData.category = 'model-overlay';
        x.userData.noTint = true;
        x.userData.sharedModel = true;
        const mesh = x as THREE.Mesh;
        if (!mesh.isMesh) return;
        if (!(mesh.material as THREE.Material).transparent) mesh.material = wall;
        // Auswahl über die Grundfläche (unten): große IFC-Modelle hätten sonst bei jeder Mausbewegung Millionen Dreiecke zu prüfen
        mesh.raycast = () => {};
      });
      const edges = modelEdges(lm);
      if (edges) {
        const l = this.lineSegments(Array.from(edges), 'edge');
        l.userData.objectId = o.id;
        l.raycast = () => {};
        inst.add(l);
      }
      grp.add(inst);
      // Auswahl über einen unsichtbaren Körper in voller Höhe (Nutzer 03.12.2026): die Grundfläche allein lag auf der Höhe eines
      // Plans darunter, der dann gewann; der Körper ist billig zu prüfen, auch bei großen Modellen
      const corners = o.footprint.polygon.slice(0, 4);
      if (corners.length === 4) {
        const top = (m.elevation ?? 0) + lm.size.y * s;
        const box = new THREE.Mesh(prismGeometry(corners, 0.02, Math.max(0.5, top)), new THREE.MeshBasicMaterial({ visible: false, side: THREE.DoubleSide }));
        box.userData.category = 'model-overlay';
        box.userData.objectId = o.id;
        box.userData.noTint = true;
        grp.add(box);
      }
      this.applyModelLineState(grp, sel, hov);
    };
    const ready = loadedModel(m);
    if (ready) attach(ready);
    else
      void loadModel(m)
        .then((r) => {
          if (this.objectGroups.get(o.id) !== grp) return;
          attach(r);
          this.dirty = true;
        })
        .catch((e) => console.error('3D model could not be loaded', e));
    const corners = o.footprint.polygon.slice(0, 4);
    if (corners.length < 4) return;
    const [a, b, c, d] = corners;
    const py = 0.02;
    const pick = new THREE.BufferGeometry();
    pick.setAttribute('position', new THREE.BufferAttribute(new Float32Array([a.x, py, -a.y, b.x, py, -b.y, c.x, py, -c.y, d.x, py, -d.y]), 3));
    pick.setIndex([0, 3, 2, 0, 2, 1]);
    const hit = new THREE.Mesh(pick, new THREE.MeshBasicMaterial({ visible: false, side: THREE.DoubleSide }));
    hit.userData.category = 'model-overlay';
    hit.userData.objectId = o.id;
    hit.userData.noTint = true;
    grp.add(hit);
    if (sel || hov) {
      const l = lineLoop(corners, 0.11, sel && hov ? sceneTheme.lineSelHov : sel ? sceneTheme.lineSel : sceneTheme.lineHov, false);
      l.userData.category = 'cad-overlay-outline';
      l.renderOrder = 50;
      grp.add(l);
    }
  }

  /** Kanten eines importierten Modells im Zustand ruhend / überfahren / gewählt – wie der Umriss der Baukörper */
  private applyModelLineState(grp: THREE.Object3D, sel: boolean, hov: boolean) {
    const st = LINE_STYLES.edge;
    grp.traverse((o) => {
      if (o.userData.lineStyle !== 'edge') return;
      const m = (o as LineSegments2).material as LineMaterial;
      if (sel || hov) {
        m.color.setHex(sel ? selLineOf(grp) : hovLineOf(grp));
        m.linewidth = this.selLineWidth(sel);
        m.opacity = 1;
      } else {
        m.color.setHex(planLineOf(grp));
        m.linewidth = st.width;
        m.opacity = st.opacity * sceneTheme.planEdgeScale;
      }
    });
    this.dirty = true;
  }

  /** Geländehöhe unter einem importierten Modell: höchster Punkt an den Ecken der Grundfläche (wie geplante Gebäude) */
  private modelBase(grp: THREE.Object3D): number {
    const h = this.relief;
    const o = this.lastObjects?.objects.find((x) => x.id === grp.userData.objectId);
    if (!h || !o || !isModelOverlay(o)) return 0;
    grp.updateWorldMatrix(true, false);
    const w = new THREE.Vector3();
    let best = -Infinity;
    for (const p of o.footprint.polygon) {
      w.set(p.x, 0, -p.y);
      grp.localToWorld(w);
      best = Math.max(best, h(w.x, -w.z));
    }
    return Number.isFinite(best) ? best : 0;
  }

  /** Set live opacity of an image overlay without recreating it. */
  setImageOverlayOpacity(id: string, opacity: number) {
    this.objectGroups.get(id)?.traverse((m) => {
      if (m.userData.category === 'image-overlay') ((m as THREE.Mesh).material as THREE.MeshBasicMaterial).opacity = opacity;
    });
    this.dirty = true;
  }

  setDrapeOrder(order: Map<string, number>) {
    this.drapeOrder = order;
    for (const [id, g] of this.objectGroups) {
      g.traverse((m) => {
        if (m.userData.category === 'image-overlay') m.renderOrder = 1 + (order.get(id) ?? 0);
      });
    }
    this.dirty = true;
  }

  /** Orbit target in local metres (view centre, used to place uploads). */
  getTargetLocal(): Point2 {
    const t = this.controls.target;
    return { x: t.x, y: -t.z };
  }

  /** Blick auf einen Punkt (lokale Meter) verschieben, Abstand und Richtung bleiben (z. B. georeferenziertes 3D-Modell) */
  focusPoint(p: Point2) {
    const t = this.controls.target;
    const d = new THREE.Vector3(p.x - t.x, 0, -p.y - t.z);
    t.add(d);
    this.camera.position.add(d);
    this.controls.update();
    this.dirty = true;
  }

  private hovered: string | null = null;
  /** Hover-Hervorhebung ohne Neuaufbau der Geometrie. */
  setHover(id: string | null, selectedId: string | null) {
    if (id === this.hovered) return;
    const apply = (oid: string | null, on: boolean) => {
      if (!oid) return;
      const g = this.objectGroups.get(oid);
      if (g?.userData.isBuilding) {
        this.applyBuildingLineState(g, oid === selectedId, on);
        return;
      }
      if (g?.userData.isModel) {
        this.applyModelLineState(g, oid === selectedId, on);
        return;
      }
      g?.traverse((o) => {
        const m = (o as THREE.Mesh).material as THREE.MeshLambertMaterial | THREE.MeshBasicMaterial | undefined;
        if (!m || !('color' in m) || o.userData.category === 'building-edge' || o.userData.noTint || (o as THREE.Sprite).isSprite) return;
        // Konturen nicht aufhellen (Nutzer 22.11.2026: Grundstückskontur verschwand, solange die Maus nach dem Klick
        // noch darüber stand): gewählt bleibt Violett, nur überfahren wird sie Lavendel
        const isLine = (m as unknown as { isLineMaterial?: boolean }).isLineMaterial || (m as unknown as { isLineBasicMaterial?: boolean }).isLineBasicMaterial;
        if (isLine && on && oid === selectedId) return;
        if (on) {
          if (o.userData.baseColor === undefined) o.userData.baseColor = m.color.getHex();
          m.color.setHex(isLine ? COLORS.contextHoverEdge : oid === selectedId ? COLORS.selectedHovered : COLORS.hovered);
        } else if (o.userData.baseColor !== undefined) {
          m.color.setHex(o.userData.baseColor);
          delete o.userData.baseColor;
        }
      });
    };
    apply(this.hovered, false);
    this.hovered = id;
    apply(id, true);
    this.dirty = true;
  }

  /** Temporäre Transformation während Verschieben/Drehen (ohne Neuaufbau). */
  previewTransform(id: string, pos: Point2, rotationDeg: number) {
    const g = this.objectGroups.get(id);
    if (!g) return;
    g.position.copy(toV3(pos.x, pos.y, 0));
    g.rotation.y = rotationToRad(rotationDeg);
    // relief: solids follow the terrain while they are moved (otherwise they float or sink until the drop)
    if (this.relief && g.userData.isBuilding) {
      const base = baseHeight(g, this.relief, 'max');
      g.position.y = base;
      this.reliefBase.set(id, base);
    } else if (this.relief && g.userData.isModel) {
      const base = this.modelBase(g);
      g.position.y = base;
      this.reliefBase.set(id, base);
    } else if (this.relief) g.position.y = 0;
    // Fassade aus dem Grundriss geht mit
    for (const f of this.facades.children) {
      if (f.userData.solidOf !== id) continue;
      f.position.set(g.position.x, g.position.y, g.position.z);
      f.rotation.y = g.rotation.y;
    }
    this.dirty = true;
  }

  // ---------------- Picking ----------------
  private ndc(clientX: number, clientY: number) {
    const r = this.renderer.domElement.getBoundingClientRect();
    return new THREE.Vector2(((clientX - r.left) / r.width) * 2 - 1, -((clientY - r.top) / r.height) * 2 + 1);
  }

  pick(clientX: number, clientY: number): string | null {
    this.raycaster.setFromCamera(this.ndc(clientX, clientY), this.camera);
    const meshes: THREE.Object3D[] = [];
    this.objects.traverse((o) => {
      if ((o as THREE.Mesh).isMesh && o.userData.objectId) meshes.push(o);
    });
    const hits = this.raycaster.intersectObjects(meshes, false);
    // Gebäude vor Flächen bevorzugen
    const b = hits.find((h) => isSolidHit(h.object));
    const tr = this.pickScenarioTree();
    if (tr && (!b || tr.d < b.distance)) return tr.id;
    return (b ?? flatHit(hits))?.object.userData.objectId ?? null;
  }

  /** Baum des Szenarios unter dem Strahl (Raycaster schon gesetzt): id des Objekts, zu dem er gehört */
  private pickScenarioTree(): { id: string; d: number } | null {
    const mesh = this.scenarioTreeMesh;
    if (!mesh || !mesh.visible) return null;
    const t = this.raycaster.intersectObject(mesh, false)[0];
    const id = t && t.instanceId != null ? (mesh.userData.treeIds as string[])[t.instanceId] : null;
    return id ? { id, d: t.distance } : null;
  }

  /**
   * Everything under the cursor with a fixed priority: solid things (scenario buildings, context buildings, context
   * trees – the nearest one wins) lie in front of flat scenario objects (zones, parks, parking, roads), so buildings
   * standing on a site/zone stay selectable. Flat objects are only returned when no solid thing is hit.
   */
  pickAny(clientX: number, clientY: number, opts: { context: boolean }): { kind: 'object' | 'context' | 'tree'; id: string } | null {
    this.raycaster.setFromCamera(this.ndc(clientX, clientY), this.camera);
    const meshes: THREE.Object3D[] = [];
    this.objects.traverse((o) => {
      if ((o as THREE.Mesh).isMesh && o.userData.objectId && o.visible) meshes.push(o);
    });
    const objectHits = this.raycaster.intersectObjects(meshes, false);
    let best: { kind: 'object' | 'context' | 'tree'; id: string; d: number } | null = null;
    const consider = (kind: 'object' | 'context' | 'tree', id: string | undefined | null, d: number) => {
      if (id && (!best || d < best.d)) best = { kind, id, d };
    };
    const solidObject = objectHits.find((h) => isSolidHit(h.object));
    if (solidObject) consider('object', solidObject.object.userData.objectId, solidObject.distance);
    const treeHit = this.pickScenarioTree();
    if (treeHit) consider('object', treeHit.id, treeHit.d);
    if (opts.context && this.context.visible) {
      const c = this.contextMeshes.length ? this.raycaster.intersectObjects(this.contextMeshes, false)[0] : undefined;
      if (c) consider('context', c.object.userData.contextId as string, c.distance);
      if (this.contextTreeMesh) {
        const t = this.raycaster.intersectObject(this.contextTreeMesh, false)[0];
        if (t && t.instanceId != null) consider('tree', (this.contextTreeMesh.userData.treeIds as string[])[t.instanceId], t.distance);
      }
    }
    if (best) return { kind: (best as { kind: 'object' | 'context' | 'tree' }).kind, id: (best as { id: string }).id };
    const flat = flatHit(objectHits);
    return flat ? { kind: 'object', id: flat.object.userData.objectId } : null;
  }

  /** Kontextgebäude unter dem Cursor (für „Context building · Map-based“). */
  pickContext(clientX: number, clientY: number): { id: string; height: number; area: number } | null {
    if (!this.context.visible || !this.contextMeshes.length) return null;
    this.raycaster.setFromCamera(this.ndc(clientX, clientY), this.camera);
    const hit = this.raycaster.intersectObjects(this.contextMeshes, false)[0];
    const id = hit?.object.userData.contextId as string | undefined;
    if (!id) return null;
    const info = this.contextInfo.get(id);
    return { id, height: info?.height ?? 0, area: info?.area ?? 0 };
  }

  /** Punkt unter dem Zeiger auf der waagrechten Ebene `z` m über dem Gelände des Objekts `id` (Staffelgeschoss ziehen) */
  planePoint(clientX: number, clientY: number, z: number, id?: string): Point2 | null {
    this.raycaster.setFromCamera(this.ndc(clientX, clientY), this.camera);
    const plane = new THREE.Plane(new THREE.Vector3(0, 1, 0), -(this.baseOf(id) + z));
    const v = new THREE.Vector3();
    if (!this.raycaster.ray.intersectPlane(plane, v)) return null;
    return { x: v.x, y: -v.z };
  }

  groundPoint(clientX: number, clientY: number): Point2 | null {
    this.raycaster.setFromCamera(this.ndc(clientX, clientY), this.camera);
    if (this.relief) {
      const plane = this.ground.children[0];
      const hit = plane ? this.raycaster.intersectObject(plane, false)[0] : undefined;
      if (hit) return { x: hit.point.x, y: -hit.point.z };
    }
    const v = new THREE.Vector3();
    if (!this.raycaster.ray.intersectPlane(this.groundPlane, v)) return null;
    return { x: v.x, y: -v.z };
  }

  /**
   * Plan position of what is visible under the cursor: the first hit on a (context or scenario) building, projected
   * vertically onto the ground, otherwise the ground point. Used by the parcel picker so clicking a building picks
   * the parcel it stands on, not the one behind it.
   */
  surfacePoint(clientX: number, clientY: number): Point2 | null {
    this.raycaster.setFromCamera(this.ndc(clientX, clientY), this.camera);
    const targets: THREE.Object3D[] = [];
    if (this.context.visible) targets.push(...this.contextMeshes);
    targets.push(this.objects);
    const hit = this.raycaster.intersectObjects(targets, true).find((h) => (h.object as THREE.Mesh).isMesh && h.object.visible && h.point.y > 0.5);
    if (hit) return { x: hit.point.x, y: -hit.point.z };
    return this.groundPoint(clientX, clientY);
  }

  /** wie toScreen, aber null für Punkte hinter der Kamera bzw. außerhalb des Sichtkegels (Overlays wie die Standortziele) */
  toScreenVisible(p: Point2, z = 0): { x: number; y: number } | null {
    const v = toV3(p.x, p.y, z + this.heightAt(p)).project(this.camera);
    if (v.z < -1 || v.z > 1 || Math.abs(v.x) > 1.1 || Math.abs(v.y) > 1.1) return null;
    const r = this.renderer.domElement.getBoundingClientRect();
    return { x: r.left + ((v.x + 1) / 2) * r.width, y: r.top + ((1 - v.y) / 2) * r.height };
  }

  toScreen(p: Point2, z = 0): { x: number; y: number } {
    const v = toV3(p.x, p.y, z + this.heightAt(p)).project(this.camera);
    const r = this.renderer.domElement.getBoundingClientRect();
    return { x: r.left + ((v.x + 1) / 2) * r.width, y: r.top + ((1 - v.y) / 2) * r.height };
  }

  // ---------------- Farbsaum Umwelt ----------------
  /**
   * Farbsaum je Fassadenseite (gebäude-lokale Kanten mit Außennormale): ein Streifen auf dem Gelände vor der Fassade und
   * ein Sockelband an der Fassade. Steht mit dem Gebäude auf dem Gelände (solidOf); nicht wählbar.
   */
  /** Farbsaum der Fassaden (Umwelt, Dok. 49): Streifen und Sockellinien gebäude-lokal, mit Gehrung (environment.facadeStrips) */
  setFacadeBands(items: { id: string; position: Point2; rotation: number; bands: { color: string; ground: [Point2, Point2, Point2, Point2]; plinth: [Point2, Point2] }[] }[]) {
    disposeObject(this.envBands);
    this.envBands.clear();
    const quad = (p: THREE.Vector3[]) => {
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.Float32BufferAttribute(p.flatMap((v) => [v.x, v.y, v.z]), 3));
      g.setIndex([0, 1, 2, 0, 2, 3]);
      return g;
    };
    for (const it of items) {
      if (!it.bands.length) continue;
      const grp = new THREE.Group();
      grp.position.copy(toV3(it.position.x, it.position.y, 0));
      grp.rotation.y = rotationToRad(it.rotation);
      grp.userData.solidOf = it.id;
      grp.userData.category = 'analysis-env';
      const byColor = new Map<string, THREE.BufferGeometry[]>();
      for (const b of it.bands) {
        const [a0, b0, b1, a1] = b.ground;
        const ground = quad([toV3(a0.x, a0.y, 0.06), toV3(b0.x, b0.y, 0.06), toV3(b1.x, b1.y, 0.06), toV3(a1.x, a1.y, 0.06)]);
        const [pa, pb] = b.plinth;
        const plinth = quad([toV3(pa.x, pa.y, 0), toV3(pb.x, pb.y, 0), toV3(pb.x, pb.y, 1.2), toV3(pa.x, pa.y, 1.2)]);
        const list = byColor.get(b.color) ?? [];
        list.push(ground, plinth);
        byColor.set(b.color, list);
      }
      for (const [color, geoms] of byColor) {
        const g = mergeGeometries(geoms);
        geoms.forEach((x) => x.dispose());
        if (!g) continue;
        const m = new THREE.Mesh(g, new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.85, side: THREE.DoubleSide, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2 }));
        m.userData.category = 'analysis-env';
        m.renderOrder = 4;
        grp.add(m);
      }
      this.envBands.add(grp);
    }
    this.dirty = true;
  }

  /** Dachflächen (Kategorie building-roof) eines Gebäudes in einer Deckung färben bzw. zurücksetzen; die Materialkarte liest `facadeMat` */
  private pitchedTints = new Map<string, string>();
  private tintPitchedRoof(id: string, mat: string | undefined) {
    if (mat) this.pitchedTints.set(id, mat);
    else this.pitchedTints.delete(id);
    const og = this.objectGroups.get(id);
    if (!og) return;
    og.traverse((o) => {
      const m = o as THREE.Mesh;
      if (!m.isMesh || o.userData.category !== 'building-roof') return;
      if (o.userData.baseRoofMat === undefined) o.userData.baseRoofMat = m.material;
      if (mat) {
        m.material = SceneView.facadeMaterial(mat);
        o.userData.facadeMat = mat;
        o.userData.pitchedTint = true;
      } else if (o.userData.pitchedTint) {
        m.material = o.userData.baseRoofMat as THREE.Material;
        delete o.userData.facadeMat;
        o.userData.pitchedTint = false;
      }
    });
    this.dirty = true;
  }
  private static facadeMats: Record<string, THREE.Material> = {};
  /** Materialien der Fassade aus der Materialliste (facadeDesign): Glas mit Glanzlicht, Brüstungsglas durchscheinend, sonst matt */
  /** Schlüssel des weißen Materials für Wand und Dach nicht gestalteter Gebäude */
  private static readonly PLAIN = '__plain';
  /** neutrale Wandschicht/Dachfläche: Material des Baukörpers der aktuellen Modellart (Karte: Ahorn mit Maserung, sonst Weiß) */
  private static plainFacadeMaterial(k: string): THREE.Material {
    return SceneView.lambert(k.startsWith('roof_') ? sceneTheme.planRoof : sceneTheme.planWall);
  }
  private static facadeMaterial(k: string): THREE.Material {
    const have = SceneView.facadeMats[k];
    if (have) return have;
    // Gebäude ohne eigene Gestaltung: Wand und Dach weiß wie der Baukörper (Nutzer 23.11.2026: Gebäude bleiben weiß)
    if (k === SceneView.PLAIN) return (SceneView.facadeMats[k] = new THREE.MeshLambertMaterial({ color: COLORS.building, flatShading: true }));
    // zu wenig Tageslicht (Dok. 76 §21): kräftiges Rot, unabhängig vom Licht
    if (k === FACADE_WARN) return (SceneView.facadeMats[k] = new THREE.MeshBasicMaterial({ color: PAL.graphite100 }));
    const def = matOf(k);
    const m: THREE.Material =
      def.look === 'glass' ? new THREE.MeshPhongMaterial({ color: new THREE.Color(def.color), specular: new THREE.Color(PAL.fog50), shininess: 60, flatShading: true })
      : def.look === 'clear' ? new THREE.MeshLambertMaterial({ color: new THREE.Color(def.color), transparent: true, opacity: 0.38, depthWrite: false, side: THREE.DoubleSide })
      : new THREE.MeshLambertMaterial({ color: new THREE.Color(def.color), flatShading: true });
    SceneView.facadeMats[k] = m;
    return m;
  }

  /**
   * Fassade aus dem Grundriss je Gebäude (Dreiecke je Material, gebäudelokal). Unveränderte Gebäude (gleicher `key`) behalten ihre
   * Meshes, nur Lage und Drehung werden nachgeführt. Steht mit dem Gebäude auf dem Gelände (solidOf); nicht wählbar.
   */
  /** Gebäude mit sichtbarer Wandschicht: deren Umrisskanten zeichnet die Wandschicht selbst (facade-line) */
  /** Linien, die eine sichtbare Wandschicht verdecken bzw. selbst zeichnet: Umriss, Dachrand und Wohnungsteilung auf dem Dach */
  private static coveredByFacade(o: THREE.Object3D) {
    const st = o.userData.lineStyle as LineStyleKey | undefined;
    if (o.userData.pitchedRoof) return false;
    return st === 'edge' || st === 'detailEdge' || st === 'blockDivision' || st === 'unitDivision' || !!o.userData.roofRim;
  }
  private hasVisibleFacade(grp: THREE.Object3D) {
    const id = grp.userData.objectId as string | undefined;
    return !!id && this.facades.visible && this.facades.children.some((c) => c.userData.solidOf === id);
  }
  /**
   * Doppelte Kanten vermeiden (Nutzer 25.11.: doppelte senkrechte Linien, dunkle Linie innen an der Attika): Die Umrisskanten
   * des Baukörpers liegen bis zu 50 cm hinter der Wandschicht; wo eine Wandschicht steht, zeichnet nur sie die Kanten.
   * Auswahl und Hover zeigen den Umriss weiterhin.
   */
  /**
   * Geneigte Dächer der Abschnitte bis an die Außenseite der Wandschicht (Nutzer 26.11.: „Dächer treffen nicht die äußerste
   * Schicht“). Punkte des Dachs auf dem freien Umriss des Abschnitts (Traufe, Giebel) rücken waagrecht um die Stärke der
   * Wandschicht nach außen (an Ecken auf Gehrung); First und Grate im Inneren bleiben. Kanten zu einem gleich hohen oder höheren
   * Abschnitt bleiben stehen. Die Dachlinien werden aus der neuen Form gebildet.
   */
  private growRoofs(grp: THREE.Object3D) {
    const id = grp.userData.objectId as string | undefined;
    if (!id || !grp.userData.isBuilding) return;
    const T = this.hasVisibleFacade(grp) ? (this.facadeReveal.get(id) ?? 0) : 0;
    if ((grp.userData.roofGrown ?? 0) === T) return;
    const roofs: THREE.Mesh[] = [];
    grp.traverse((o) => {
      if ((o as THREE.Mesh).isMesh && o.userData.category === 'building-roof' && typeof o.userData.roofTop === 'number') roofs.push(o as THREE.Mesh);
    });
    if (!roofs.length) return;
    const obj = this.lastObjects?.objects.find((o) => o.id === id) as BuildingObject | undefined;
    const d = obj?.detailing;
    if (!d || d.type !== 'detailed') return;
    grp.userData.roofGrown = T;
    // Umrisse und Traufhöhen der Abschnitte (gebäudelokal, Grundriss x/y; three: x, Höhe, −y)
    const blocks = d.blocks.map((bl, bi) => {
      const edges = cleanOutline(volumeFaces(d.meshDatas, bi));
      const top = (bl.zOffset ?? 0) + (bl.numberOfFloors > 0 ? bl.firstFloorHeight + (bl.numberOfFloors - 1) * bl.floorHeight : 0);
      return { edges, faces: facesOf(edges), top };
    });
    const inside = (q: { x: number; y: number }, edges: readonly [{ x: number; y: number }, { x: number; y: number }][]) => {
      let c = false;
      for (const [a, b] of edges) if (a.y > q.y !== b.y > q.y && q.x < ((b.x - a.x) * (q.y - a.y)) / (b.y - a.y) + a.x) c = !c;
      return c;
    };
    const segs: number[] = [], eave: number[] = [];
    for (const mesh of roofs) {
      const bi = mesh.userData.blockIndex as number;
      const blk = blocks[bi];
      const pos = mesh.geometry.getAttribute('position') as THREE.BufferAttribute;
      const base = (mesh.userData.roofBase as Float32Array | undefined) ?? (mesh.userData.roofBase = Float32Array.from(pos.array as ArrayLike<number>));
      const arr = pos.array as Float32Array;
      arr.set(base);
      if (blk && T > 0) {
        // freie Flächen: keine gleich hohe oder höhere Nachbarschaft dahinter
        const free = blk.faces.filter((f) => {
          const m = { x: (f.a.x + f.b.x) / 2 + f.n.x * 0.05, y: (f.a.y + f.b.y) / 2 + f.n.y * 0.05 };
          return !blocks.some((o, oi) => oi !== bi && o.top >= blk.top - 0.05 && inside(m, o.edges));
        });
        for (let k = 0; k < pos.count; k++) {
          const p = { x: base[k * 3]!, y: -base[k * 3 + 2]! };
          const on = free.filter((f) => {
            const rx = p.x - f.a.x, ry = p.y - f.a.y;
            const t = rx * f.u.x + ry * f.u.y;
            return t > -1e-3 && t < f.L + 1e-3 && Math.abs(rx * f.n.x + ry * f.n.y) < 1e-3;
          });
          if (!on.length) continue;
          let mx = on[0]!.n.x * T, my = on[0]!.n.y * T;
          if (on.length >= 2) {
            const n1 = on[0]!.n, n2 = on[1]!.n, c = 1 + n1.x * n2.x + n1.y * n2.y;
            if (c > 1e-3) {
              mx = ((n1.x + n2.x) * T) / c;
              my = ((n1.y + n2.y) * T) / c;
            }
          }
          arr[k * 3] = p.x + mx;
          arr[k * 3 + 2] = -(p.y + my);
        }
      }
      pos.needsUpdate = true;
      mesh.geometry.computeVertexNormals();
      mesh.geometry.computeBoundingBox();
      mesh.geometry.computeBoundingSphere();
      const e: number[] = [];
      SceneView.edgeSegments(mesh.geometry, e);
      const top = mesh.userData.roofTop as number;
      for (let i = 0; i + 5 < e.length; i += 6) (Math.abs(e[i + 1]! - top) < 0.05 && Math.abs(e[i + 4]! - top) < 0.05 ? eave : segs).push(...e.slice(i, i + 6));
    }
    for (const old of grp.children.filter((c) => c.userData.pitchedRoof || c.userData.roofEave)) {
      grp.remove(old);
      disposeObject(old);
    }
    if (segs.length) {
      const rl = this.lineSegments(segs, 'edge', false, 0.03);
      rl.userData.pitchedRoof = true;
      grp.add(rl);
    }
    if (eave.length) {
      const el = this.lineSegments(eave, 'edge');
      el.userData.roofRim = true;
      el.userData.roofEave = true;
      grp.add(el);
    }
    if (grp.userData.reliefDone !== undefined) grp.userData.reliefDone = false;
    this.dirty = true;
  }

  private syncFacadeEdges() {
    for (const grp of this.objectGroups.values()) {
      if (!grp.userData.isBuilding) continue;
      this.growRoofs(grp);
      if (grp.userData.lineActive) {
        this.applyBuildingLineState(grp, !!grp.userData.lineSel, !!grp.userData.lineHov);
        continue;
      }
      const hide = this.hasVisibleFacade(grp);
      grp.traverse((o) => {
        if (o.userData.category === 'building-line' && !o.userData.shaftWallLine && SceneView.coveredByFacade(o))
          o.visible = !o.userData.shared && !hide && (sceneTheme.planDetailLines || o.userData.lineStyle === 'edge' || !!o.userData.pitchedRoof);
      });
    }
    this.dirty = true;
  }

  setFacades(items: { id: string; key: string; position: Point2; rotation: number; meshes: FacadeMeshes | null; wall?: string; walls?: readonly string[]; designed?: boolean; reveal?: number; /** Deckung des geneigten Dachs aus der Gestaltung */ pitched?: string }[]) {
    const keep = new Set<string>();
    // geneigte Dächer gestalteter Gebäude in der Deckung der Gestaltung (passend zur Fassade); sonst wie der Baukörper
    for (const it of items) this.tintPitchedRoof(it.id, it.meshes ? it.pitched : undefined);
    this.facadeReveal.clear();
    for (const it of items) {
      if (it.meshes && it.reveal) this.facadeReveal.set(it.id, it.reveal);
      if (!it.meshes) continue;
      keep.add(it.id);
      let grp = this.facades.children.find((c) => c.userData.solidOf === it.id) as THREE.Group | undefined;
      if (grp && this.facadeKeys.get(it.id) !== it.key) {
        this.facades.remove(grp);
        disposeObject(grp);
        grp = undefined;
      }
      if (!grp) {
        grp = new THREE.Group();
        grp.userData.solidOf = it.id;
        grp.userData.category = 'facade';
        // eigene Gestaltung: beim Render-Capture bleiben die Materialien des Gebäudes (sonst färbt das Render-Panel die Wand)
        grp.userData.designed = !!it.designed;
        for (const k of Object.keys(it.meshes)) {
          const tri = it.meshes[k]!;
          if (!tri.length) continue;
          if (k === FACADE_LINES || k === FACADE_OUTLINE) {
            const l = this.lineSegments(tri, 'edge');
            l.userData.category = k === FACADE_OUTLINE ? 'facade-outline' : 'facade-line';
            l.raycast = () => {};
            grp.add(l);
            continue;
          }
          const look = matOf(k).look;
          const g = new THREE.BufferGeometry();
          g.setAttribute('position', new THREE.Float32BufferAttribute(tri, 3));
          g.computeVertexNormals();
          // Wand und Dach: Kanten kommen aus den Fassadenlinien (die Wand besteht aus vielen Feldern)
          const isWall = it.walls ? it.walls.includes(k) : k === it.wall;
          // ohne eigene Gestaltung bleibt das Gebäude weiß: Wandschicht, Attika und Dachfläche im Weiß des Baukörpers
          const plain = !it.designed && (isWall || k.startsWith('roof_'));
          // neutrale Wandschicht in Farbe und Material des Baukörpers der Modellart (Nutzer 26.11.: auf der Karte überdeckte sie den
          // Ahorn-Neubau weiß); Maserung braucht die Faserrichtung je Ecke – Wände senkrecht (Shader), Dächer längs x
          if (plain) g.setAttribute('grainAxis', new THREE.Float32BufferAttribute(new Float32Array((tri.length / 3) * 2).map((_, i) => (i % 2 === 0 ? 1 : 0)), 2));
          const mesh = new THREE.Mesh(g, plain ? SceneView.plainFacadeMaterial(k) : SceneView.facadeMaterial(k));
          mesh.userData.plainFacade = plain;
          mesh.castShadow = look === 'opaque' && k !== 'recess';
          mesh.receiveShadow = look !== 'clear';
          mesh.userData.category = 'facade';
          mesh.userData.facadeWall = isWall;
          mesh.userData.facadeMat = k;
          mesh.userData.noEdges = isWall || k.startsWith('roof_');
          mesh.raycast = () => {};
          if (look === 'clear') mesh.renderOrder = 3;
          grp.add(mesh);
        }
        this.facades.add(grp);
        this.facadeKeys.set(it.id, it.key);
        const og = this.objectGroups.get(it.id);
        if (og) this.styleFacadeOutline(og);
      }
      grp.position.copy(toV3(it.position.x, it.position.y, 0));
      grp.rotation.y = rotationToRad(it.rotation);
      // Gelände: wie das Gebäude (reliefPass setzt die Höhe beim nächsten Durchlauf)
      grp.userData.reliefDone = false;
    }
    for (const c of [...this.facades.children]) {
      if (keep.has(String(c.userData.solidOf))) continue;
      this.facades.remove(c);
      disposeObject(c);
      this.facadeKeys.delete(String(c.userData.solidOf));
    }
    this.syncFacadeEdges();
    this.explodeView.invalidate();
    this.dirty = true;
  }

  // ---------------- Overlay (Zeichenwerkzeuge) ----------------
  clearOverlay() {
    disposeObject(this.overlay);
    this.overlay.clear();
    this.dirty = true;
  }

  // ---- draw-tool markers (marker styles: Vertex, Hover, Snapped, Closing + ClosingHalo) ----
  private static markerTextures = new Map<string, THREE.Texture>();
  private static markerTexture(kind: 'vertex' | 'hover' | 'snapped' | 'closing' | 'halo' | 'height' | 'section' | 'push' | 'grenzpunkt' | 'eckpunkt') {
    const cached = SceneView.markerTextures.get(kind);
    if (cached) return cached;
    const size = 64;
    const c = document.createElement('canvas');
    c.width = c.height = size;
    const g = c.getContext('2d')!;
    const mid = size / 2;
    const blue = PAL.graphite100;
    if (kind === 'push') {
      // Schiebegriff an Wänden (Staffelgeschoss, Umgebungsgebäude): wie der Höhengriff, Doppelpfeil waagrecht
      g.fillStyle = PAL.white;
      g.beginPath();
      g.arc(mid, mid, mid - 3, 0, Math.PI * 2);
      g.fill();
      g.strokeStyle = blue;
      g.lineWidth = 4;
      g.stroke();
      g.fillStyle = blue;
      for (const dir of [1, -1]) {
        g.beginPath();
        g.moveTo(mid + dir * 22, mid);
        g.lineTo(mid + dir * 9, mid - 11);
        g.lineTo(mid + dir * 9, mid + 11);
        g.closePath();
        g.fill();
      }
      g.fillRect(mid - 10, mid - 3.5, 20, 7);
    } else if (kind === 'height' || kind === 'section') {
      // height handle (blue double arrow on the roof of the selected building); sections: smaller, lighter
      g.fillStyle = PAL.white;
      g.beginPath();
      g.arc(mid, mid, mid - 3, 0, Math.PI * 2);
      g.fill();
      g.strokeStyle = kind === 'height' ? blue : PAL.fog100;
      g.lineWidth = 4;
      g.stroke();
      g.fillStyle = kind === 'height' ? blue : PAL.fog100;
      const arrow = (dir: 1 | -1) => {
        g.beginPath();
        g.moveTo(mid, mid - dir * 22);
        g.lineTo(mid - 11, mid - dir * 9);
        g.lineTo(mid + 11, mid - dir * 9);
        g.closePath();
        g.fill();
      };
      arrow(1);
      arrow(-1);
      g.fillRect(mid - 3.5, mid - 10, 7, 20);
    } else if (kind === 'grenzpunkt' || kind === 'eckpunkt') {
      // Grenzpunkt = Ringgriff des Website-Auswahlrahmens: weißer Kreis mit violettem Ring; Eckpunkt (Geländemodellierung)
      // mit dem Blau der gewählten Fläche
      g.fillStyle = PAL.white;
      g.beginPath();
      g.arc(mid, mid, 21, 0, Math.PI * 2);
      g.fill();
      g.strokeStyle = kind === 'eckpunkt' ? PAL.siteSelect : PAL.graphite100;
      g.lineWidth = 10;
      g.stroke();
    } else if (kind === 'halo') {
      g.fillStyle = palA('graphite100', 0.18);
      g.beginPath();
      g.arc(mid, mid, mid - 2, 0, Math.PI * 2);
      g.fill();
      g.strokeStyle = palA('graphite100', 0.9);
      g.lineWidth = 4;
      g.stroke();
    } else {
      g.fillStyle = kind === 'snapped' ? blue : PAL.white;
      g.beginPath();
      g.arc(mid, mid, mid - 8, 0, Math.PI * 2);
      g.fill();
      g.strokeStyle = kind === 'closing' ? PAL.graphite100 : blue;
      g.lineWidth = kind === 'closing' ? 12 : 9;
      g.stroke();
    }
    const tex = new THREE.CanvasTexture(c);
    tex.colorSpace = THREE.SRGBColorSpace;
    SceneView.markerTextures.set(kind, tex);
    return tex;
  }

  /** sprite scale for a constant on-screen diameter in CSS pixels (sizeAttenuation = false) */
  private spriteScaleForPx(px: number) {
    const h = this.renderer.domElement.clientHeight || 600;
    if (this.camera instanceof THREE.PerspectiveCamera) return (2 * px) / (this.camera.projectionMatrix.elements[5] * h);
    const o = this.camera as THREE.OrthographicCamera;
    return (px * (o.top - o.bottom)) / (h * o.zoom);
  }

  // ---------------- edit handles (height arrows, section arrows, footprint corners) ----------------
  private handleGroup = new THREE.Group();
  private handles: EditHandle[] = [];

  /** show the handles of the selected object (world coordinates, z = height above ground) */
  setHandles(handles: EditHandle[]) {
    if (!this.handleGroup.parent) this.scene.add(this.handleGroup);
    if (!this.hoverGroup.parent) this.scene.add(this.hoverGroup);
    disposeObject(this.handleGroup);
    this.handleGroup.clear();
    this.clearHover();
    this.handles = handles;
    // nothing is drawn until the pointer comes near: arrows and corners appear close to it, faces under it (updateHover)
    this.dirty = true;
  }

  // hover feedback for the hidden grips: one corner point near the pointer, or the face under it (tinted, with an arrow)
  private hoverGroup = new THREE.Group();
  private hoverKey = '';
  private clearHover() {
    if (!this.hoverGroup.children.length) return;
    disposeObject(this.hoverGroup);
    this.hoverGroup.clear();
    this.hoverKey = '';
    this.dirty = true;
  }

  /** corner handle within `px` screen pixels of the pointer */
  private vertexNear(clientX: number, clientY: number, px: number): EditHandle | null {
    let best: EditHandle | null = null;
    let bestD = px;
    for (const h of this.handles) {
      if (h.kind !== 'vertex') continue;
      const s = this.toScreen(h.at, h.z);
      const d = Math.hypot(s.x - clientX, s.y - clientY);
      if (d < bestD) {
        bestD = d;
        best = h;
      }
    }
    return best;
  }

  /** wall face under the pointer (front faces only, nearest) and the hit point */
  private faceAt(clientX: number, clientY: number): { h: EditHandle; p: THREE.Vector3 } | null {
    const ray = new THREE.Raycaster();
    ray.setFromCamera(this.ndc(clientX, clientY), this.camera);
    let best: { h: EditHandle; p: THREE.Vector3; d: number } | null = null;
    let bestSt: { h: EditHandle; p: THREE.Vector3; d: number } | null = null;
    for (const h of this.handles) {
      if ((h.kind !== 'wall' && h.kind !== 'staffel') || !h.wall) continue;
      const { a, b, n } = h.wall;
      const N = new THREE.Vector3(n.x, 0, -n.y);
      if (ray.ray.direction.dot(N) >= 0) continue; // back face
      const base = this.baseOf(h.objectId ?? h.contextId);
      const A = toV3(a.x, a.y, 0);
      const plane = new THREE.Plane().setFromNormalAndCoplanarPoint(N, A);
      const hit = new THREE.Vector3();
      if (!ray.ray.intersectPlane(plane, hit)) continue;
      const L = Math.hypot(b.x - a.x, b.y - a.y);
      const t = ((hit.x - a.x) * (b.x - a.x) + (-hit.z - a.y) * (b.y - a.y)) / Math.max(L, 1e-9);
      const top = h.faceTop ?? h.z * 2;
      const bottom = h.faceBottom ?? 0;
      if (t < 0 || t > L || hit.y < base + bottom || hit.y > base + top) continue;
      const d = hit.distanceTo(ray.ray.origin);
      // das Staffelgeschoss steht hinter der Fassadenebene darunter, die bis zur Abschnittsoberkante reicht: es geht vor
      if (h.kind === 'staffel') {
        if (!bestSt || d < bestSt.d) bestSt = { h, p: hit, d };
      } else if (!best || d < best.d) best = { h, p: hit, d };
    }
    const win = bestSt ?? best;
    return win ? { h: win.h, p: win.p } : null;
  }

  /** pointer moved (no drag): show the corner near it or tint the face under it with a push/pull arrow */
  updateHover(clientX: number, clientY: number) {
    if (!this.hoverGroup.parent) this.scene.add(this.hoverGroup);
    // height / section arrows and the ramp grip within 70 px of the pointer
    const arrows = this.handles.filter((h) => {
      if (h.kind === 'vertex' || h.kind === 'wall' || h.kind === 'staffel') return false;
      const s = this.toScreen(h.at, h.z);
      return Math.hypot(s.x - clientX, s.y - clientY) < 70;
    });
    const v = this.vertexNear(clientX, clientY, 28);
    const f = v ? null : this.faceAt(clientX, clientY);
    const key = [
      ...arrows.map((h) => `${h.kind}:${h.index ?? ''}`),
      v ? `v:${v.objectId ?? v.contextId}:${v.index}` : '',
      f ? `f:${f.h.objectId ?? f.h.contextId}:${f.h.index ?? ''}:${f.h.wall!.a.x.toFixed(2)},${f.h.wall!.a.y.toFixed(2)},${f.h.wall!.b.x.toFixed(2)}` : '',
    ].join('|');
    if (key === this.hoverKey) {
      for (const c of this.hoverGroup.children) if (c.userData.pushDir) this.orientPush(c as THREE.Sprite);
      return;
    }
    this.clearHover();
    this.hoverKey = key;
    for (const h of arrows) {
      const kind = h.kind === 'ramp' ? 'vertex' : h.kind === 'section' ? 'section' : 'height';
      const sp = this.marker(h.at, kind, h.kind === 'ramp' ? 13 : h.kind === 'section' ? 20 : 26);
      sp.position.copy(toV3(h.at.x, h.at.y, h.z));
      this.hoverGroup.add(sp);
    }
    if (v) {
      const sp = this.marker(v.at, 'vertex', 11);
      sp.position.copy(toV3(v.at.x, v.at.y, v.z));
      this.hoverGroup.add(sp);
    }
    if (f) {
      const { a, b, n } = f.h.wall!;
      const top = f.h.faceTop ?? f.h.z * 2;
      const bot = f.h.faceBottom ?? 0;
      const o = 0.06; // just in front of the facade
      const q = [toV3(a.x + n.x * o, a.y + n.y * o, bot), toV3(b.x + n.x * o, b.y + n.y * o, bot), toV3(b.x + n.x * o, b.y + n.y * o, top), toV3(a.x + n.x * o, a.y + n.y * o, top)];
      const g = new THREE.BufferGeometry().setFromPoints([q[0], q[1], q[2], q[0], q[2], q[3]]);
      const m = new THREE.Mesh(g, new THREE.MeshBasicMaterial({ color: PALN.fog100, transparent: true, opacity: 0.45, side: THREE.DoubleSide, depthWrite: false, depthTest: false }));
      m.raycast = () => {};
      m.renderOrder = 5;
      m.userData.solidOf = f.h.objectId ?? f.h.contextId;
      this.hoverGroup.add(m);
      // Schiebegriff (Nutzer 17.12.2026: Pfeil viel zu groß, im PLOTRA-Stil): bildschirmfester Kreis wie der Höhengriff,
      // Doppelpfeil zur Wandnormalen gedreht – statt zweier ArrowHelper mit 2,5–6 m Länge
      const cx = (a.x + b.x) / 2 + n.x * o;
      const cy = (a.y + b.y) / 2 + n.y * o;
      const sp = this.marker({ x: cx, y: cy }, 'push', 26);
      sp.position.copy(toV3(cx, cy, (bot + top) / 2));
      sp.userData.solidOf = f.h.objectId ?? f.h.contextId;
      sp.userData.pushDir = { at: { x: cx, y: cy }, z: (bot + top) / 2, n };
      this.orientPush(sp);
      this.hoverGroup.add(sp);
    }
    this.dirty = true;
  }

  /** Schiebegriff zur Wandnormalen auf dem Bildschirm drehen (Doppelpfeil der Textur liegt waagrecht) */
  private orientPush(sp: THREE.Sprite) {
    const d = sp.userData.pushDir as { at: Point2; z: number; n: Point2 } | undefined;
    if (!d) return;
    const p0 = this.toScreen(d.at, d.z);
    const p1 = this.toScreen({ x: d.at.x + d.n.x, y: d.at.y + d.n.y }, d.z);
    (sp.material as THREE.SpriteMaterial).rotation = -Math.atan2(p1.y - p0.y, p1.x - p0.x);
    this.dirty = true;
  }

  /** hide the hover feedback (e.g. while dragging) */
  hideHover() {
    this.clearHover();
  }

  // Höhengriff der Geländemodellierung beim Ziehen (07.12.2026, Hektar): Doppelpfeil auf der neuen Höhe und eine dünne rote
  // Lotlinie durch den Griff, oben durchgezogen, unten gestrichelt, beide über die Szene hinaus. Eigene Gruppe außerhalb
  // von reliefPass: die Höhe ist absolut (Szenen-y), das Relief wird während des Ziehens nur als Vorschau angehoben.
  private plumbGroup = new THREE.Group();
  /**
   * Höhengriff + Lotlinie bei `at` auf der absoluten Höhe `y` (m über dem Bezugspunkt, wie die Höhenfunktion) zeigen;
   * `at` null = entfernen. Gibt die Bildschirmlage des Griffs zurück (für das Höhen-Schild daneben).
   */
  previewPlumb(at: Point2 | null, y = 0): { x: number; y: number } | null {
    if (!this.plumbGroup.parent) this.scene.add(this.plumbGroup);
    disposeObject(this.plumbGroup);
    this.plumbGroup.clear();
    this.dirty = true;
    if (!at) return null;
    const reach = 2000;
    const mk = (y0: number, y1: number, dashed: boolean) => {
      const g = new THREE.BufferGeometry().setFromPoints([toV3(at.x, at.y, y0), toV3(at.x, at.y, y1)]);
      const mat = dashed
        ? new THREE.LineDashedMaterial({ color: PALN.fehler, dashSize: 1, gapSize: 0.7, transparent: true, opacity: 0.9, depthTest: false })
        : new THREE.LineBasicMaterial({ color: PALN.fehler, transparent: true, opacity: 0.9, depthTest: false });
      const l = new THREE.Line(g, mat);
      if (dashed) l.computeLineDistances();
      l.renderOrder = 998;
      l.raycast = () => {};
      this.plumbGroup.add(l);
    };
    mk(y, y + reach, false);
    mk(y - reach, y, true);
    const sp = this.marker(at, 'height', 26);
    sp.position.copy(toV3(at.x, at.y, y));
    this.plumbGroup.add(sp);
    const v = toV3(at.x, at.y, y).project(this.camera);
    const r = this.renderer.domElement.getBoundingClientRect();
    return { x: r.left + ((v.x + 1) / 2) * r.width, y: r.top + ((1 - v.y) / 2) * r.height };
  }

  /** handle under the pointer: arrows and the ramp by their marker, then a corner nearby, then the face under the pointer */
  handleAt(clientX: number, clientY: number): EditHandle | null {
    let best: EditHandle | null = null;
    let bestD = Infinity;
    for (const h of this.handles) {
      if (h.kind === 'vertex' || h.kind === 'wall' || h.kind === 'staffel') continue;
      const s = this.toScreen(h.at, h.z);
      const rad = h.kind === 'ramp' ? 10 : h.kind === 'section' ? 13 : 16;
      const d = Math.hypot(s.x - clientX, s.y - clientY);
      if (d <= rad && d < bestD) {
        bestD = d;
        best = h;
      }
    }
    if (best) return best;
    const v = this.vertexNear(clientX, clientY, 12);
    if (v) return v;
    return this.faceAt(clientX, clientY)?.h ?? null;
  }

  /** height (m) under the pointer on a vertical axis through `at` (plane facing the camera) */
  heightOnAxis(clientX: number, clientY: number, at: Point2): number | null {
    const ray = new THREE.Raycaster();
    ray.setFromCamera(this.ndc(clientX, clientY), this.camera);
    const p = toV3(at.x, at.y, this.heightAt(at));
    const dir = new THREE.Vector3();
    this.camera.getWorldDirection(dir);
    const n = new THREE.Vector3(dir.x, 0, dir.z);
    if (n.lengthSq() < 1e-6) return null; // looking straight down: no vertical plane
    n.normalize();
    const plane = new THREE.Plane().setFromNormalAndCoplanarPoint(n, p);
    const hit = new THREE.Vector3();
    return ray.ray.intersectPlane(plane, hit) ? hit.y - this.heightAt(at) : null;
  }

  /** live height preview: scale a scenario building (or one of its sections) / a context building vertically */
  previewHeightScale(target: { objectId?: string; contextId?: string; blockIndex?: number }, factor: number | null) {
    const f = factor ?? 1;
    if (target.contextId) {
      const g = this.contextGroups.get(target.contextId);
      if (g) g.scale.y = f;
    } else if (target.objectId) {
      const g = this.objectGroups.get(target.objectId);
      if (!g) return;
      if (target.blockIndex === undefined) g.scale.y = f;
      else
        g.traverse((o) => {
          if (o.userData.blockIndex === target.blockIndex) o.scale.y = f;
          // floor/unit lines are merged per building: hidden while one section is previewed
          if (o.userData.category === 'building-line' || o.userData.category === 'building-roof') o.visible = factor === null;
        });
    }
    this.dirty = true;
  }

  /** live offset of a context building while it is dragged (null = back) */
  previewContextOffset(contextId: string, d: Point2 | null) {
    const g = this.contextGroups.get(contextId);
    if (!g) return;
    g.position.copy(d ? toV3(d.x, d.y, 0) : new THREE.Vector3());
    this.dirty = true;
  }

  /** Umriss eines Staffelgeschosses beim Ziehen der Tiefe, auf seiner Höhe `z` über dem Gelände des Gebäudes `id` */
  previewStaffel(polys: Point2[][] | null, z = 0, id?: string) {
    this.clearOverlay();
    if (!polys?.length) return;
    const y = this.baseOf(id) + z + 0.08;
    for (const q of polys) if (q.length >= 3) this.overlay.add(this.fatLoop(q, y, PALN.graphite100, 2.5, false));
    this.dirty = true;
  }

  /** outline of an edited footprint while a corner is dragged (world coordinates, null = clear) */
  previewOutline(poly: Point2[] | null, closed = true, snap?: { p: Point2; snapped: boolean; guides: { from: Point2; to: Point2 }[] }, more: Point2[][] = []) {
    this.clearOverlay();
    if (!poly || poly.length < 2) return;
    for (const q of more) if (q.length >= 3) this.overlay.add(this.fatLoop(q, 0.35, PALN.graphite100, 2, false));
    if (snap) {
      // snap feedback like the draw tool: guide lines (red) and the snapped corner
      for (const g of snap.guides) {
        const lg = new THREE.BufferGeometry().setFromPoints([toV3(g.from.x, g.from.y, 0.4), toV3(g.to.x, g.to.y, 0.4)]);
        this.overlay.add(new THREE.Line(lg, new THREE.LineBasicMaterial({ color: COLORS.guide, transparent: true, opacity: 0.8 })));
      }
      this.overlay.add(this.marker(snap.p, snap.snapped ? 'snapped' : 'vertex', 13));
    }
    const l = this.fatLoop(closed ? poly : poly, 0.35, PALN.graphite100, 2, false);
    if (!closed) {
      // open centre line: fatLoop closes the ring → draw it as a line instead
      disposeObject(l);
      const pts: number[] = [];
      for (const p of poly) pts.push(p.x, 0.35, -p.y);
      const g = new LineGeometry();
      g.setPositions(pts);
      const m = new LineMaterial({ color: PALN.graphite100, linewidth: 2 });
      m.resolution.set(this.container.clientWidth || 800, this.container.clientHeight || 600);
      this.overlay.add(new Line2(g, m));
    } else this.overlay.add(l);
    this.dirty = true;
  }

  private marker(p: Point2, kind: 'vertex' | 'hover' | 'snapped' | 'closing' | 'halo' | 'height' | 'section' | 'push', px: number) {
    const sp = new THREE.Sprite(new THREE.SpriteMaterial({ map: SceneView.markerTexture(kind), depthTest: false, sizeAttenuation: false, transparent: true }));
    const sc = this.spriteScaleForPx(px);
    sp.scale.set(sc, sc, 1);
    sp.position.copy(toV3(p.x, p.y, 0.4));
    sp.renderOrder = kind === 'halo' ? 998 : 999;
    return sp;
  }

  drawPreview(
    points: Point2[],
    cursor: Point2 | null,
    polygon: Point2[] | null,
    extrudeHeight = 0,
    closed = false,
    opts: {
      zone?: boolean;
      /** Parkplatz: Asphalt mit Stellplatzmarkierung schon beim Aufspannen (Nutzer 01.12.2026) */
      parking?: boolean;
      /** Geländemodellierung: Vorschau im Blau der fertigen Fläche */
      terrain?: boolean;
      closing?: boolean;
      finishing?: boolean;
      snapped?: boolean;
      guide?: { from: Point2; to: Point2 } | null;
      rightAngle?: { prev: Point2; corner: Point2; next: Point2 } | null;
    } = {}
  ) {
    this.clearOverlay();
    // preview line: vertices + hover point; closed back to the first vertex once a polygon exists
    const pts = cursor && !opts.closing && !opts.finishing ? [...points, cursor] : [...points];
    const closeLine = closed || (opts.zone ? pts.length >= 3 : !!opts.closing);
    // Flächen (Zonen, Geländemodellierung): kräftige Linie in der Farbe der fertigen Fläche ab dem zweiten Punkt – die helle
    // 1-px-Linie verschwand auf dem hellen Gelände, die Form war erst nach dem Schließen zu sehen (Nutzer 05.12.2026)
    const zoneColor = opts.terrain ? COLORS.siteSelected : COLORS.generative;
    if (pts.length >= 2) {
      const l = opts.zone ? this.fatLoop(pts, 0.3, zoneColor, 2, false, closeLine) : lineLoop(pts, 0.3, COLORS.selectedHovered, false, closeLine);
      (l.material as THREE.Material).depthTest = false;
      l.renderOrder = 997;
      this.overlay.add(l);
    }
    // snap guide (dashed) from the last vertex
    if (opts.guide) {
      const g = lineLoop([opts.guide.from, opts.guide.to], 0.3, COLORS.selectedHovered, true, false);
      (g.material as THREE.LineBasicMaterial).depthTest = false;
      this.overlay.add(g);
    }
    if (polygon && polygon.length >= 3) {
      if (extrudeHeight > 0) {
        const g = extrude(polygon, extrudeHeight);
        if (g) {
          const m = new THREE.Mesh(g, new THREE.MeshLambertMaterial({ color: COLORS.hovered, transparent: true, opacity: 0.85 }));
          this.overlay.add(m);
          this.overlay.add(new THREE.LineSegments(new THREE.EdgesGeometry(g), new THREE.LineBasicMaterial({ color: COLORS.selectedHovered })));
        }
      } else if (opts.parking) this.addParkingPreview(polygon);
      else {
        const f = flatShape(polygon, 0.25);
        // zone preview uses the generative-zone fill (mint, #b8b8b8 @ 20 %); buildings the selection blue
        if (f) {
          const m = new THREE.Mesh(
            f,
            new THREE.MeshBasicMaterial({
              color: opts.zone ? zoneColor : COLORS.selected,
              transparent: true,
              opacity: opts.terrain ? 0.22 : opts.zone ? 0.14 : 0.35,
              depthWrite: false,
              // Flächen liegen flach zwischen ihren Ecken: am Hang deckte das Gelände sie sonst zu
              depthTest: !opts.zone,
              side: THREE.DoubleSide
            })
          );
          if (opts.zone) m.renderOrder = 995;
          this.overlay.add(m);
        }
      }
    }
    // markers: closing (first vertex) / finishing (last vertex) get the halo, others plain vertices
    const special = opts.closing ? 0 : opts.finishing ? points.length - 1 : -1;
    points.forEach((p, i) => {
      if (i === special) {
        this.overlay.add(this.marker(p, 'halo', 30));
        this.overlay.add(this.marker(p, 'closing', 15));
      } else this.overlay.add(this.marker(p, 'vertex', 11));
    });
    if (cursor && !opts.closing && !opts.finishing) this.overlay.add(this.marker(cursor, opts.snapped ? 'snapped' : 'hover', 9));
    // right-angle marker at the last vertex: small square, ~12 px on screen
    if (opts.rightAngle) {
      const { prev, corner, next } = opts.rightAngle;
      const a = this.toScreen(corner);
      const b = this.toScreen(next);
      const worldPerPx = Math.hypot(next.x - corner.x, next.y - corner.y) / Math.max(1, Math.hypot(b.x - a.x, b.y - a.y));
      const size = 12 * worldPerPx;
      const unit = (p: Point2) => {
        const dx = p.x - corner.x;
        const dy = p.y - corner.y;
        const l = Math.hypot(dx, dy) || 1;
        return { x: dx / l, y: dy / l };
      };
      const u = unit(prev);
      const v = unit(next);
      const p1 = { x: corner.x + u.x * size, y: corner.y + u.y * size };
      const p2 = { x: p1.x + v.x * size, y: p1.y + v.y * size };
      const p3 = { x: corner.x + v.x * size, y: corner.y + v.y * size };
      const sq = lineLoop([p1, p2, p3], 0.35, COLORS.selectedHovered, false, false);
      (sq.material as THREE.LineBasicMaterial).depthTest = false;
      sq.renderOrder = 998;
      this.overlay.add(sq);
    }
    // vertical guide only while drawing buildings (height reference)
    if (cursor && !opts.zone) {
      const g = new THREE.BufferGeometry().setFromPoints([toV3(cursor.x, cursor.y, 0), toV3(cursor.x, cursor.y, 400)]);
      this.overlay.add(new THREE.Line(g, new THREE.LineBasicMaterial({ color: COLORS.guide, transparent: true, opacity: 0.6 })));
    }
    this.dirty = true;
  }

  /** Vorschau eines Parkplatzes beim Zeichnen: Asphalt und weiße Markierung mit den Vorgaben, die das neue Objekt bekommt */
  private addParkingPreview(polygon: Point2[]) {
    const f = flatShape(polygon, 0.25);
    if (f) {
      const m = new THREE.Mesh(f, new THREE.MeshBasicMaterial({ color: COLORS.asphalt, transparent: true, opacity: 0.85, depthWrite: false, side: THREE.DoubleSide }));
      m.renderOrder = 995;
      this.overlay.add(m);
    }
    const l = parkingLayout(polygon, {});
    const segs = [...l.markings, ...l.hatching];
    if (!segs.length) return;
    const pts: number[] = [];
    for (const [a, b] of segs) pts.push(a.x, 0.29, -a.y, b.x, 0.29, -b.y);
    const g = new LineSegmentsGeometry();
    g.setPositions(pts);
    const mat = new LineMaterial({ color: PALN.white, linewidth: 1, transparent: true, opacity: 0.95, depthWrite: false });
    mat.resolution.set(this.container.clientWidth || 800, this.container.clientHeight || 600);
    const lines = new LineSegments2(g, mat);
    lines.raycast = () => {};
    lines.renderOrder = 996;
    this.overlay.add(lines);
  }

  // ---------------- Sonne ----------------
  /**
   * Sun direction (ENU unit vector): n = 4·zenith/π − 1, intensity 0.6π·min(1, 1 − n/4),
   * colour blended from white towards #f7f2eb by |n|. Shadows are always on; `shadows=false`
   * only for a sun below the horizon.
   */
  setSun(dirENU: { x: number; y: number; z: number }, shadows = true) {
    const d = Math.max(this.extent.w, this.extent.h) * 1.2;
    const c = this.sun.target.position;
    const up = Math.max(dirENU.z, 0.02);
    this.sun.position.set(c.x + dirENU.x * d, up * d, c.z - dirENU.y * d);
    const len = Math.hypot(dirENU.x, dirENU.y, dirENU.z) || 1;
    const n = 4 * (Math.acos(dirENU.z / len) / Math.PI) - 1;
    this.sun.intensity = dirENU.z > 0 ? SUN_INTENSITY * Math.min(1, 1 - n / 4) : 0.05 * SUN_INTENSITY;
    const w = Math.min(1, Math.abs(n));
    const tint = new THREE.Color(PALN.fog10);
    this.sun.color.setRGB(1 + (tint.r - 1) * w, 1 + (tint.g - 1) * w, 1 + (tint.b - 1) * w, THREE.SRGBColorSpace);
    this.sun.castShadow = shadows && dirENU.z > 0;
    this.sunUp = Math.max(0, dirENU.z / len);
    this.updateGroundExposure();
    this.dirty = true;
  }
  private sunUp = 0.7;

  /**
   * Kräftigere, schärfere Schlagschatten für die Aufnahmen der Besonnungsstudie (die Szene zeichnet sie bewusst weich und
   * hell): Schattenebene des Bodens mindestens 40 % deckend, kleiner PCF-Radius. Gibt die Rücksetzung zurück.
   */
  studyShadows(): () => void {
    const radius = this.sun.shadow.radius;
    const mats: [THREE.ShadowMaterial, number][] = [];
    this.ground.traverse((o) => {
      const m = (o as THREE.Mesh).material;
      if (m && (m as THREE.ShadowMaterial).isShadowMaterial) mats.push([m as THREE.ShadowMaterial, (m as THREE.ShadowMaterial).opacity]);
    });
    this.sun.shadow.radius = 2;
    for (const [m, o] of mats) m.opacity = Math.max(o, 0.4);
    this.dirty = true;
    return () => {
      this.sun.shadow.radius = radius;
      for (const [m, o] of mats) m.opacity = o;
      this.dirty = true;
    };
  }

  /** Sonnenstand sichern und zurücksetzen – für die Aufnahmen der Besonnungsstudie, die die Sonne nacheinander stellt */
  saveSun(): () => void {
    const pos = this.sun.position.clone();
    const color = this.sun.color.clone();
    const { intensity, castShadow } = this.sun;
    const up = this.sunUp;
    return () => {
      this.sun.position.copy(pos);
      this.sun.color.copy(color);
      this.sun.intensity = intensity;
      this.sun.castShadow = castShadow;
      this.sunUp = up;
      this.updateGroundExposure();
      this.dirty = true;
    };
  }

  /**
   * The base map is drawn as texture on a lit ground: scale so an unshadowed flat ground shows the style colours
   * (top view: ground #fdf9f5 / roads #fff).
   */
  private updateGroundExposure() {
    if (!this.groundMaterial) return;
    const sky = this.hemi.color.r; // linear
    const lit = this.ambient.intensity / Math.PI + (this.hemi.intensity / Math.PI) * sky + (this.sun.intensity / Math.PI) * this.sunUp * this.sun.color.r;
    // Ersatzgelände ohne Kartenbild: Frost 25 % so belichten, dass es unbeschattet wieder Frost 25 % zeigt (Stufe 4)
    this.groundMaterial.color.set(COLORS.terrain).multiplyScalar(Math.min(1.25, 1 / Math.max(0.3, lit)));
    this.dirty = true;
  }

  // ---------------- Export / Capture ----------------
  /**
   * Bild der Szene. Mit Breite und Höhe in diesem Format; `cover` (Besonnungsstudie, Nutzer 03.12.2026: „auch die Zoomstufe
   * übernehmen“) zeigt dabei die Bildmitte im selben Maßstab wie auf dem Bildschirm – ein breiteres Format beschneidet oben und
   * unten, statt mehr Umgebung zu zeigen; ohne `cover` bleibt die Bildhöhe gleich (wie bisher).
   */
  capturePNG(width?: number, height?: number, mime: 'image/png' | 'image/jpeg' = 'image/png', quality?: number, cover = false): string {
    if (width && height) {
      const prev = new THREE.Vector2();
      this.renderer.getSize(prev);
      const a0 = (this.container.clientWidth || prev.x || 1) / (this.container.clientHeight || prev.y || 1);
      const a1 = width / height;
      const fov = this.perspective.fov;
      this.renderer.setSize(width, height, false);
      if (this.camera === this.perspective) {
        this.perspective.aspect = a1;
        // gleiche Bildbreite wie auf dem Bildschirm, wenn das Format breiter ist (senkrechter Winkel kleiner)
        if (cover && a1 > a0) this.perspective.fov = (2 * Math.atan(Math.tan((fov * Math.PI) / 360) * (a0 / a1)) * 180) / Math.PI;
        this.perspective.updateProjectionMatrix();
      } else if (cover && this.camera === this.ortho) {
        const o = this.ortho;
        const cx = (o.left + o.right) / 2, cy = (o.top + o.bottom) / 2;
        let hw = (o.right - o.left) / 2, hh = (o.top - o.bottom) / 2;
        if (a1 > a0) hh = hw / a1;
        else hw = hh * a1;
        o.left = cx - hw;
        o.right = cx + hw;
        o.top = cy + hh;
        o.bottom = cy - hh;
        o.updateProjectionMatrix();
      }
      this.renderFrame(this.camera);
      const url = this.renderer.domElement.toDataURL(mime, quality);
      this.perspective.fov = fov;
      this.renderer.setSize(prev.x, prev.y, false);
      this.resize();
      return url;
    }
    this.renderFrame(this.camera);
    return this.renderer.domElement.toDataURL(mime, quality);
  }

  /**
   * Bild des sichtbaren Ausschnitts (Besonnungsstudie, Nutzer 03.12.2026: „Zoomstufe / Ausschnitt des 3D übernehmen“): `area`
   * ist der frei sichtbare Teil des Canvas in CSS-px (ohne den Streifen unter den Panels). Das Zielformat wird mittig in diesen
   * Teil gelegt und im Bildschirmmaßstab aufgenommen – das Bild zeigt, was man sieht, beschnitten nur auf das Format.
   */
  captureArea(width: number, height: number, area: { x: number; y: number; w: number; h: number } | null, mime: 'image/png' | 'image/jpeg' = 'image/jpeg', quality?: number): string {
    const css = new THREE.Vector2();
    this.renderer.getSize(css);
    const cw0 = this.container.clientWidth || css.x || 1;
    const ch0 = this.container.clientHeight || css.y || 1;
    const a = area && area.w > 8 && area.h > 8 ? area : { x: 0, y: 0, w: cw0, h: ch0 };
    const target = width / height;
    const w = Math.min(a.w, a.h * target);
    const h = w / target;
    const crop = { x: a.x + (a.w - w) / 2, y: a.y + (a.h - h) / 2, w, h };
    const cam = this.camera as THREE.PerspectiveCamera | THREE.OrthographicCamera;
    this.renderer.setSize(width, height, false);
    if (cam === this.perspective) this.perspective.aspect = cw0 / ch0;
    cam.setViewOffset(cw0, ch0, crop.x, crop.y, crop.w, crop.h);
    try {
      this.renderFrame(cam);
      return this.renderer.domElement.toDataURL(mime, quality);
    } finally {
      cam.clearViewOffset();
      this.renderer.setSize(css.x, css.y, false);
      this.resize();
    }
  }

  /** Farbcodiertes Segmentierungsbild für /render/image (Kategorie → Flachfarbe). */
  captureColorCoded(width = 1024, height = 768): string {
    const palette: Record<string, number> = {
      building: PALN.sunrise100,
      'building-edge': PALN.sunrise100,
      context: PALN.steel,
      ground: PALN.graphite50,
      road: PALN.graphite75,
      park: PALN.sunrise100,
      parking: PALN.sunrise75,
      zone: PALN.graphite50,
      tree: PALN.sunrise100,
      'context-tree': PALN.sunrise100
    };
    const swapped: [THREE.Mesh | THREE.Line, THREE.Material | THREE.Material[]][] = [];
    const hidden: THREE.Object3D[] = [];
    this.scene.traverse((o) => {
      const m = o as THREE.Mesh;
      if (!m.material) return;
      const cat = o.userData.category as string | undefined;
      if (!cat || cat === 'zone' || cat === 'zone-corner' || cat.startsWith('analysis')) {
        if (o.visible) {
          hidden.push(o);
          o.visible = false;
        }
        return;
      }
      swapped.push([m, m.material]);
      m.material = (o as THREE.Line).isLine ? new THREE.LineBasicMaterial({ color: palette[cat] ?? PALN.graphite50 }) : new THREE.MeshBasicMaterial({ color: palette[cat] ?? PALN.graphite50 });
    });
    const bg = this.scene.background;
    this.scene.background = new THREE.Color(PALN.white);
    const url = this.capturePNG(width, height);
    this.scene.background = bg;
    for (const [m, mat] of swapped) {
      (m.material as THREE.Material).dispose();
      m.material = mat;
    }
    hidden.forEach((o) => (o.visible = true));
    this.dirty = true;
    return url;
  }

  /**
   * Render-Capture für die KI-Visualisierung (Dok. 64 Stufe 1): dieselbe Kamera, aber ohne Werkzeuge, Zonen, Analysen und Auswahl,
   * die geplanten Gebäude in der Grundfarbe des gewählten Fassadenmaterials, Nachbarn hellgrau, Kanten dunkel, Himmel hell.
   * Sonne, Schatten, Gelände und – falls an – Fassade aus dem Grundriss und Google 3D bleiben. Dazu eine Linienzeichnung derselben
   * Ansicht (Kanten der geplanten Gebäude und ihrer Fassaden dunkel auf weiß) für die Treueprüfung auf dem Server.
   * Breite/Höhe = gewünschtes Seitenverhältnis bei `longSide` Pixeln an der langen Kante.
   */
  /**
   * Innenansicht (Dok. 115 Stufe D): Raum aus dem Grundriss als eigene Szene; der Ausblick hinter den Fenstern ist diese Szene, mit
   * derselben Kamera aufgenommen, ohne das eigene Gebäude, Overlays und Beschriftungen.
   */
  captureInterior(target: InteriorTarget, viewIndex: number, width: number, height: number): InteriorShot | null {
    // eigene Innenraumszene mit eigenen Lichtern: deren Schatten immer frisch zeichnen (Schattenkarte sonst nur bei Szenenänderung)
    const sm = this.renderer.shadowMap;
    sm.autoUpdate = true;
    try {
      return this.captureInteriorShot(target, viewIndex, width, height);
    } finally {
      sm.autoUpdate = false;
      sm.needsUpdate = true;
      this.dirty = true;
    }
  }

  private captureInteriorShot(target: InteriorTarget, viewIndex: number, width: number, height: number): InteriorShot | null {
    return captureInterior(this.renderer, target, viewIndex, width, height, (cam) => {
      const hidden: THREE.Object3D[] = [];
      const hide = (o: THREE.Object3D | undefined) => {
        if (o?.visible) (o.visible = false), hidden.push(o);
      };
      for (const g of [this.overlay, this.hoverGroup, this.analysis, this.envBands, this.setbackGroup, this.parcelGroup, this.heightLabels, ...this.drapedRoots]) hide(g);
      hide(this.objectGroups.get(target.buildingId));
      this.scene.traverse((o) => {
        if ((o as THREE.Sprite).isSprite || (o as THREE.Points).isPoints) hide(o);
      });
      try {
        this.renderer.setRenderTarget(null);
        this.renderer.render(this.scene, cam);
        const c = document.createElement('canvas');
        c.width = width;
        c.height = height;
        c.getContext('2d')!.drawImage(this.renderer.domElement, 0, 0, width, height);
        return c;
      } catch {
        return null;
      } finally {
        for (const o of hidden) o.visible = true;
      }
    });
  }

  captureForRender(opts: {
    width: number;
    height: number;
    buildingColor: string;
    /** Material je Gebäude: Farbe je Objekt-ID (sonst buildingColor) */
    buildingColors?: Record<string, string>;
    crop?: { x: number; y: number; w: number; h: number };
    /** Materialkarte (Dok. 76 §15): Materialien in Wunschreihenfolge; die im Bild vorhandenen gehen als Legende an den Server */
    maskMaterials?: readonly string[];
    /** Bauteilkarte (Dok. 115): Wand- und Dachmaterial je geplantem Gebäude */
    parts?: PartMapInput;
    /** Strukturmuster der Wand je Gebäude (Material-Kennung `panel:…`/`design:…`, Dok. 115 §3.1.5); gestaltete Fassaden aus ihrem Material */
    buildingPatterns?: Record<string, string | null>;
    /** Ebenen (Dok. 115 Stufe B): zusätzlich dieselbe Ansicht ohne die geplanten Gebäude (und, bei Google 3D, mit den LoD2-Nachbarn) */
    environment?: boolean;
    /** verschiebbare Bäume (Dok. 115 Stufe C): Baumkarte, Ansicht ohne Bäume (für die Schatten), Bäume mit Bildposition, Kamera */
    trees?: boolean;
    /** Stadtmöbel (Stufe D §6.1, Fußgänger): nur für die Aufnahme in der Szene, im Bild verschiebbar wie die Bäume */
    streetFurniture?: StreetItem[];
    /** Dok. 117 E8: Geschosskarte der geplanten Gebäude (Bauablauf, Schnitt) */
    floors?: boolean;
    /** Bodenkarte (Ebenen, Nutzer 16.12.): vorher prepareGroundClasses() aufrufen */
    groundClasses?: boolean;
    /** Dok. 117 E5: Gehwegpunkte (Szenario) → Weltpunkte auf dem Gelände zum Beleben */
    walk?: Point2[];
  }): {
    image: string;
    /** Geschosskarte: Rot = Gebäude + 1, Grün = Geschoss ab 1 (255 = Dach), Blau = 77 */
    floorMap?: string;
    /** Bodenkarte: Bodenarten in Kennfarben (GROUND_CLASS_COLORS), Gebäude schwarz */
    groundMap?: string;
    walkPoints?: number[][];
    /** Sonnenstand der Szene (Azimut ab Nord im Uhrzeigersinn, Höhe) für Tag bis Nacht */
    sun?: { azimuthDeg: number; elevationDeg: number };
    lines: string;
    positions: Record<string, { x: number; y: number }>;
    /** Quelle der Grenzlinienkarte (Kennfarben, Fenster usw. in Wandfarbe) */
    mask?: string;
    maskLegend: string[];
    /** Bauteilkarte als PNG-Data-URL mit Legende; geht nur an den Server, nie ans Modell */
    partMap?: string;
    partLegend?: PartEntry[];
    /** Umgebung ohne geplante Gebäude, sonst wie das Bild */
    environment?: string;
    /** nur bei Google 3D: Umgebung als Modell (LoD2-Nachbarn weiß, ohne Google) – Grundlage der Umgebungsplatte */
    environmentModel?: string;
    /** Baumkarte: jede Krone samt Stamm in einer Kennfarbe, alles andere schwarz (verdeckt) */
    treeMap?: string;
    /** dieselbe Ansicht wie das Bild, nur ohne Bäume (Schattenvergleich) */
    withoutTrees?: string;
    trees?: RenderTree[];
    /** Projektion der Aufnahme (Spalten, Weltkoordinaten → Clip), für das Verschieben im Bild */
    viewProj?: number[];
  } {
    const { width, height } = opts;
    // Ausschnitt des Canvas (CSS-px), z. B. ohne den Bereich unter dem Seitenpanel; sonst das ganze Canvas
    let onProject: (() => void) | undefined;
    let lastViewProj: number[] | undefined;
    const shoot = () => {
      this.renderer.shadowMap.needsUpdate = true;
      const css = new THREE.Vector2();
      this.renderer.getSize(css);
      const crop = opts.crop ?? { x: 0, y: 0, w: css.x, h: css.y };
      const cam = this.camera as THREE.PerspectiveCamera | THREE.OrthographicCamera;
      const prevAspect = this.perspective.aspect;
      const ratio = this.renderer.getPixelRatio();
      this.renderer.setPixelRatio(1);
      this.renderer.setSize(width, height, false);
      if (cam === this.perspective) this.perspective.aspect = css.x / css.y;
      cam.setViewOffset(css.x, css.y, crop.x, crop.y, crop.w, crop.h);
      onProject?.();
      this.renderer.render(this.scene, this.camera);
      lastViewProj = new THREE.Matrix4().multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse).toArray();
      const url = this.renderer.domElement.toDataURL('image/png');
      cam.clearViewOffset();
      this.perspective.aspect = prevAspect;
      this.perspective.updateProjectionMatrix();
      this.renderer.setPixelRatio(ratio);
      this.renderer.setSize(css.x, css.y, false);
      return url;
    };
    const hideCats = new Set(['zone', 'zone-corner', 'image-overlay', 'image-overlay-outline', 'cad-overlay', 'cad-overlay-outline']);
    const hidden: THREE.Object3D[] = [];
    const hide = (o: THREE.Object3D) => {
      if (o.visible) {
        o.visible = false;
        hidden.push(o);
      }
    };
    for (const g of [this.overlay, this.hoverGroup, this.analysis, this.envBands, this.setbackGroup, this.parcelGroup, ...this.drapedRoots]) hide(g);
    const swapped: [THREE.Mesh | THREE.Line, THREE.Material | THREE.Material[]][] = [];
    const temp: THREE.Material[] = [];
    const swap = (o: THREE.Mesh | THREE.Line, m: THREE.Material) => {
      swapped.push([o, o.material]);
      temp.push(m);
      o.material = m;
    };
    const restoreMaterials = () => {
      for (const [o, m] of swapped.splice(0)) o.material = m;
      for (const m of temp.splice(0)) m.dispose();
    };
    const bg = this.scene.background;
    const building = new THREE.MeshLambertMaterial({ color: new THREE.Color(opts.buildingColor) });
    const context = new THREE.MeshLambertMaterial({ color: new THREE.Color(PAL.white) });
    temp.push(building, context);
    const byColor = new Map<string, THREE.Material>();
    const colored = (c: string) => {
      let m = byColor.get(c);
      if (!m) {
        m = new THREE.MeshLambertMaterial({ color: new THREE.Color(c) });
        byColor.set(c, m);
        temp.push(m);
      }
      return m;
    };
    // Strukturmuster (Dok. 115): Kopie des Materials mit Fugen in der Materialfarbe; Kopien je Grundmaterial und Muster
    const patternedMats = new Map<string, THREE.Material>();
    const patterned = (base: THREE.Material, ref: string | null | undefined): THREE.Material => {
      const p = patternOf(ref);
      if (!p || !(base as THREE.MeshLambertMaterial).isMeshLambertMaterial) return base;
      const key = `${base.uuid}|${ref}`;
      let m = patternedMats.get(key);
      if (!m) {
        m = patternMaterial(base as THREE.MeshLambertMaterial, p);
        patternedMats.set(key, m);
        temp.push(m);
      }
      return m;
    };
    // Bildposition je Gebäude (Mitte der Hülle, −1…1 im zugeschnittenen Bild; y nach unten = vorn) für den Prompt
    const positions: Record<string, { x: number; y: number }> = {};
    onProject = () => {
      this.camera.updateMatrixWorld();
      const boxes = new Map<string, THREE.Box3>();
      this.objects.traverse((o) => {
        const id = o.userData.objectId as string | undefined;
        if (!id || o.userData.category !== 'building' || !(o as THREE.Mesh).isMesh) return;
        const b = new THREE.Box3().setFromObject(o);
        const have = boxes.get(id);
        boxes.set(id, have ? have.union(b) : b);
      });
      for (const [id, b] of boxes) {
        const v = b.getCenter(new THREE.Vector3()).project(this.camera);
        if (Math.abs(v.x) <= 1.2 && Math.abs(v.y) <= 1.2 && v.z < 1) positions[id] = { x: Math.round(v.x * 100) / 100, y: Math.round(-v.y * 100) / 100 };
      }
    };
    const extraRoot = new THREE.Group();
    const extras = opts.streetFurniture?.length ? buildStreetFurniture(opts.streetFurniture, (p) => this.heightAt(p)) : [];
    if (extras.length) {
      extras.forEach((g) => extraRoot.add(g));
      this.scene.add(extraRoot);
    }
    try {
      // 1) Bild fürs Modell; `withoutPlanned`: die geplanten Gebäude samt Fassade fehlen (Umgebung für die Ebenen, Dok. 115 Stufe B)
      const plannedHidden: THREE.Object3D[] = [];
      const modelLook = (withoutPlanned: boolean) => this.scene.traverse((o) => {
        const cat = o.userData.category as string | undefined;
        if (!cat) return;
        if (hideCats.has(cat) || cat.startsWith('analysis')) return hide(o);
        if (withoutPlanned && (cat.startsWith('building') || cat.startsWith('facade'))) {
          if (o.visible) (o.visible = false), plannedHidden.push(o);
          return;
        }
        const m = o as THREE.Mesh & THREE.Line;
        if (!m.material) return;
        const fat = (m.material as LineMaterial).isLineMaterial ? (m.material as LineMaterial) : null;
        if (fat) {
          // dicke Linien (LineSegments2): Breite gilt in Pixeln der Auflösung → auf die Capture-Größe setzen
          const c = fat.clone();
          c.resolution.set(width, height);
          if (cat.startsWith('building') || (cat === 'facade-line' || cat === 'facade-outline')) c.color.set(PALN.graphite100);
          swap(m, c);
        } else if (m.isLine) {
          if (cat.startsWith('building')) swap(m, new THREE.LineBasicMaterial({ color: PALN.graphite100 }));
          else if (cat === 'context-edge') swap(m, new THREE.LineBasicMaterial({ color: PALN.graphite50 }));
        } else if (m.isMesh && cat === 'building') {
          swapped.push([m, m.material]);
          const oid = String(o.userData.objectId ?? '');
          const own = opts.buildingColors?.[oid];
          m.material = patterned(own ? colored(own) : building, opts.buildingPatterns?.[oid]);
        } else if (m.isMesh && cat === 'facade' && m.userData.facadeWall && !m.parent?.userData.designed) {
          // Wandschicht ohne eigene Gestaltung: Material aus dem Render-Panel wie der Baukörper
          swapped.push([m, m.material]);
          const sid = String(m.parent?.userData.solidOf ?? '');
          const own = opts.buildingColors?.[sid];
          m.material = patterned(own ? colored(own) : building, opts.buildingPatterns?.[sid]);
        } else if (opts.buildingPatterns && m.isMesh && cat === 'facade' && m.parent?.userData.designed && !Array.isArray(m.material) && patternOf(`design:${m.userData.facadeMat}`)) {
          // gestaltete Fassade: eigenes Material bleibt, bekommt nur die Fugen
          swapped.push([m, m.material]);
          m.material = patterned(m.material, `design:${m.userData.facadeMat}`);
        } else if (m.isMesh && cat === 'context') {
          swapped.push([m, m.material]);
          m.material = context;
        } else if (m.isMesh && (cat === 'ground' || cat === 'surround') && 'color' in (m.material as THREE.MeshLambertMaterial)) {
          // Kartenboden etwas abdunkeln und ins Grüngraue ziehen: das gleißende Weiß las das Modell als „Modellbau“ (Vergleich 20.11.)
          const c = (m.material as THREE.MeshLambertMaterial).clone();
          c.color.multiply(new THREE.Color(0.86, 0.9, 0.84));
          swap(m, c);
        } else if (m.isMesh && (cat === 'road' || cat === 'park' || cat === 'parking')) {
          swap(m, new THREE.MeshLambertMaterial({ color: new THREE.Color(cat === 'road' ? PAL.graphite50 : cat === 'park' ? PAL.sunrise100 : PAL.graphite50) }));
        }
      });
      modelLook(false);
      this.scene.background = new THREE.Color(PAL.fog25);
      const image = shoot();
      const viewProj = lastViewProj;
      // 1a) dieselbe Ansicht ohne Bäume (Stufe C): Vergleich mit dem Bild ergibt die Baumschatten
      let withoutTrees: string | undefined;
      const treeMeshes: THREE.InstancedMesh[] = [];
      if (opts.trees) {
        this.scene.traverse((o) => {
          const cat = o.userData.category as string | undefined;
          if ((o as THREE.InstancedMesh).isInstancedMesh && o.visible && (cat === 'tree' || cat === 'context-tree')) treeMeshes.push(o as THREE.InstancedMesh);
        });
        if (treeMeshes.length || extras.length) {
          treeMeshes.forEach((m) => (m.visible = false));
          extraRoot.visible = false;
          try {
            withoutTrees = shoot();
          } finally {
            treeMeshes.forEach((m) => (m.visible = true));
            extraRoot.visible = true;
          }
        }
      }
      onProject = undefined;
      restoreMaterials();

      // 1b) Bauteilkarte (Dok. 115 Stufe A): exakte Kennfarbe je Gebäude × Bauteil × Material; daraus auch die Grenzlinienkarte.
      // Gleich nach dem Capture, solange Bäume und Google 3D noch sichtbar sind und verdecken wie im Bild
      let mask: string | undefined;
      let partMap: string | undefined;
      let partLegend: PartEntry[] | undefined;
      if (opts.parts) {
        const res = this.capturePartMap(width, height, opts.crop, opts.parts);
        if (res) {
          partMap = res.map;
          partLegend = res.legend;
          mask = res.outline;
        }
      }

      // 1b'') Geschosskarte (Dok. 117 E8), ebenfalls mit allen Verdeckern
      const floorMap = opts.floors ? (this.captureFloorMap(width, height, opts.crop) ?? undefined) : undefined;
      const groundMap = opts.groundClasses ? (this.captureGroundClassMap(width, height, opts.crop) ?? undefined) : undefined;
      const walkPoints = opts.walk?.slice(0, 300).map((p) => [p.x, this.heightAt(p), -p.y]);
      const sunDir = this.sun.position.clone().sub(this.sun.target.position).normalize();
      const sun = { azimuthDeg: ((Math.atan2(sunDir.x, -sunDir.z) * 180) / Math.PI + 360) % 360, elevationDeg: (Math.asin(sunDir.y) * 180) / Math.PI };

      // 1b') Baumkarte (Stufe C), solange Gebäude und Google 3D noch verdecken wie im Bild
      let treeMap: string | undefined;
      let trees: RenderTree[] | undefined;
      if (opts.trees && withoutTrees && viewProj) {
        const res = this.captureTreeMap(width, height, opts.crop, treeMeshes, viewProj, extras);
        if (res) ({ map: treeMap, trees } = res);
        if (!treeMap) withoutTrees = undefined;
      }

      // 1c) Umgebung ohne geplante Gebäude (Dok. 115 Stufe B): gleiche Kamera und Darstellung; mit Google 3D zusätzlich das Modell der
      // Umgebung (LoD2-Nachbarn weiß, Google aus) – daraus rechnet der Server die Platte, die Google-Ansicht dient nur als Vorlage
      let environment: string | undefined;
      let environmentModel: string | undefined;
      if (opts.environment) {
        const unhide = () => plannedHidden.splice(0).forEach((o) => (o.visible = true));
        try {
          modelLook(true);
          this.scene.background = new THREE.Color(PAL.fog25);
          environment = shoot();
          restoreMaterials();
          unhide();
          const g = this.google;
          if (g && g.root.visible && this.contextMeshes.length) {
            const ctxVisible = this.context.visible;
            g.root.visible = false;
            g.fill.visible = false;
            this.context.visible = true;
            try {
              modelLook(true);
              environmentModel = shoot();
            } finally {
              restoreMaterials();
              unhide();
              g.root.visible = true;
              g.fill.visible = true;
              this.context.visible = ctxVisible;
            }
          }
        } finally {
          restoreMaterials();
          unhide();
        }
      }

      // 2) Linienzeichnung: alles weiß, Kanten der geplanten Gebäude (samt Fassade) schwarz, Nachbarkanten hellgrau (zählen nicht)
      const white = new THREE.MeshBasicMaterial({ color: PALN.white, polygonOffset: true, polygonOffsetFactor: 1, polygonOffsetUnits: 1 });
      temp.push(white);
      const added: THREE.Object3D[] = [];
      if (this.google) {
        hide(this.google.root);
        hide(this.google.fill);
      }
      this.scene.traverse((o) => {
        const m = o as THREE.Mesh & THREE.Line;
        if (!m.material || !o.visible) return;
        const cat = (o.userData.category as string | undefined) ?? '';
        if ((o as THREE.InstancedMesh).isInstancedMesh) return hide(o); // Bäume u. Ä.: Instanzfarben färbten das Weiß ein
        const fat = (m.material as LineMaterial).isLineMaterial ? (m.material as LineMaterial) : null;
        if (fat) {
          const c = fat.clone();
          c.resolution.set(width, height);
          c.color.set(cat.startsWith('building') || (cat === 'facade-line' || cat === 'facade-outline') ? PALN.graphite100 : PALN.fog75);
          c.opacity = 1;
          c.linewidth = Math.max(1.5, fat.linewidth);
          swap(m, c);
        } else if (m.isLine) {
          swap(m, new THREE.LineBasicMaterial({ color: cat.startsWith('building') ? PALN.graphite100 : PALN.fog75 }));
        } else if (m.isMesh) {
          swapped.push([m, m.material]);
          m.material = white;
          if (cat === 'facade' && m.geometry && !m.userData.noEdges) {
            const e = new THREE.LineSegments(new THREE.EdgesGeometry(m.geometry, 30), new THREE.LineBasicMaterial({ color: PALN.graphite100 }));
            m.add(e);
            added.push(e);
          }
        }
      });
      this.scene.background = new THREE.Color(PALN.white);
      const lines = shoot();
      for (const e of added) {
        e.parent?.remove(e);
        disposeObject(e);
      }
      restoreMaterials();

      // 3) Materialien der gestalteten Gebäude (Legende fürs Prompt der älteren Karte: welche Materialien sind im Bild)
      let legend: string[] = [];
      if (opts.maskMaterials?.length) {
        const present = new Set<string>();
        this.facades.traverse((o) => {
          if ((o as THREE.Mesh).isMesh && o.parent?.userData.designed && typeof o.userData.facadeMat === 'string') present.add(o.userData.facadeMat);
        });
        this.objects.traverse((o) => {
          if ((o as THREE.Mesh).isMesh && o.userData.pitchedTint && typeof o.userData.facadeMat === 'string') present.add(o.userData.facadeMat);
        });
        legend = maskLegend(opts.maskMaterials, present);
      }
      return { image, lines, positions, mask, maskLegend: legend, partMap, partLegend, environment, environmentModel, treeMap, withoutTrees, trees, viewProj: treeMap || walkPoints ? viewProj : undefined, floorMap, groundMap, walkPoints, sun };
    } finally {
      restoreMaterials();
      this.scene.background = bg;
      hidden.forEach((o) => (o.visible = true));
      if (extras.length) {
        this.scene.remove(extraRoot);
        disposeObject(extraRoot);
      }
      this.resize();
      this.dirty = true;
    }
  }

  /**
   * Baumkarte (Dok. 115 Stufe C): Kronen und Stämme jeder Baum-Instanz in einer eigenen Kennfarbe (Baum k → rgb((k+1)>>8, (k+1)&255, 200)),
   * alles andere schwarz und verdeckend, ohne Glättung und Licht wie die Bauteilkarte. Dazu je Baum Fuß- und Kronenpunkt im Bild
   * (0…1), Weltfuß und Höhe; Bäume außerhalb des Bildes fehlen. null ohne Baum im Bild.
   */
  private captureTreeMap(
    width: number,
    height: number,
    crop: { x: number; y: number; w: number; h: number } | undefined,
    meshes: THREE.InstancedMesh[],
    viewProj: number[],
    extras: THREE.Group[] = [],
  ): { map: string; trees: RenderTree[] } | null {
    const vp = new THREE.Matrix4().fromArray(viewProj);
    const toImg = (v: THREE.Vector3) => {
      const p = v.clone().applyMatrix4(vp);
      return { x: (p.x + 1) / 2, y: (1 - p.y) / 2, z: p.z };
    };
    const trees: RenderTree[] = [];
    const colours = new Map<THREE.InstancedMesh, THREE.Color[]>();
    const m4 = new THREE.Matrix4();
    let k = 0;
    // nur Kronen (tragen die Baum-IDs); die Stämme haben dieselbe Kategorie und folgen ihrer Krone
    for (const ci of meshes.filter((m) => m.userData.treeIds)) {
      const ids = (ci.userData.treeIds as string[] | undefined) ?? [];
      const ti = ci.parent?.children.find((c) => c !== ci && (c as THREE.InstancedMesh).isInstancedMesh) as THREE.InstancedMesh | undefined;
      ci.geometry.computeBoundingBox();
      const list: THREE.Color[] = [];
      for (let i = 0; i < ci.count; i++) {
        k++;
        list.push(exactColour(`#${(((k >> 8) & 255) << 16 | (k & 255) << 8 | 200).toString(16).padStart(6, '0')}`));
        (ti ?? ci).getMatrixAt(i, m4);
        const foot = new THREE.Vector3().setFromMatrixPosition(m4.premultiply((ti ?? ci).matrixWorld));
        ci.getMatrixAt(i, m4);
        const box = ci.geometry.boundingBox!.clone().applyMatrix4(m4.premultiply(ci.matrixWorld));
        const f = toImg(foot);
        const top = toImg(new THREE.Vector3(foot.x, box.max.y, foot.z));
        if (f.z > 1 || f.x < -0.1 || f.x > 1.1 || top.y > 1.1 || f.y < -0.1) continue;
        trees.push({
          key: k,
          id: ids[i] || null,
          kind: ci.userData.category === 'context-tree' ? 'context' : 'scenario',
          foot: { x: f.x, y: f.y },
          top: { x: top.x, y: top.y },
          world: { x: foot.x, y: foot.y, z: foot.z },
          height: box.max.y - foot.y,
        });
      }
      colours.set(ci, list);
    }
    // Stadtmöbel (Stufe D): je Stück eine Kennfarbe, Fuß und Höhe aus der Gruppe
    const extraColour = new Map<THREE.Group, THREE.Color>();
    for (const g of extras) {
      k++;
      const foot = g.userData.foot as THREE.Vector3;
      const h = g.userData.height as number;
      const f = toImg(foot);
      const top = toImg(foot.clone().setY(foot.y + h));
      if (f.z > 1 || f.x < -0.1 || f.x > 1.1 || top.y > 1.1 || f.y < -0.1) continue;
      extraColour.set(g, exactColour(`#${(((k >> 8) & 255) << 16 | (k & 255) << 8 | 200).toString(16).padStart(6, '0')}`));
      trees.push({ key: k, id: g.userData.streetItem, kind: 'street', type: g.userData.type, foot: { x: f.x, y: f.y }, top: { x: top.x, y: top.y }, world: { x: foot.x, y: foot.y, z: foot.z }, height: h });
    }
    if (!trees.length) return null;
    // Instanzfarben vorübergehend ersetzen; Stämme bekommen die Farbe ihrer Krone
    const saved: [THREE.InstancedMesh, THREE.InstancedBufferAttribute | null][] = [];
    const swapped: [THREE.Mesh, THREE.Material | THREE.Material[]][] = [];
    const extraMats: THREE.Material[] = [];
    const hidden: THREE.Object3D[] = [];
    const black = new THREE.MeshBasicMaterial({ color: 0x000000, toneMapped: false, fog: false, side: THREE.DoubleSide });
    const ident = new THREE.MeshBasicMaterial({ color: 0xffffff, toneMapped: false, fog: false });
    const bg = this.scene.background;
    const fog = this.scene.fog;
    const css = new THREE.Vector2();
    this.renderer.getSize(css);
    const view = crop ?? { x: 0, y: 0, w: css.x, h: css.y };
    const cam = this.camera as THREE.PerspectiveCamera | THREE.OrthographicCamera;
    const prevAspect = this.perspective.aspect;
    const prevTarget = this.renderer.getRenderTarget();
    const rt = new THREE.WebGLRenderTarget(width, height, { samples: 0, depthBuffer: true });
    try {
      for (const [ci, list] of colours) {
        const ti = ci.parent?.children.find((c) => c !== ci && (c as THREE.InstancedMesh).isInstancedMesh) as THREE.InstancedMesh | undefined;
        for (const mesh of ti ? [ci, ti] : [ci]) {
          // eine Gruppe kann mehrere Kronen haben: jede Instanzfarbe nur einmal sichern, sonst stellt der zweite Eintrag die
          // Kennfarben wieder her (blaue Bäume in Umgebungsansicht, Platte und Szene, 16.12.)
          if (!saved.some(([x]) => x === mesh)) saved.push([mesh, mesh.instanceColor]);
          mesh.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(mesh.count * 3), 3);
          list.forEach((c, i) => mesh.setColorAt(i, c));
          if (mesh.material !== ident) swapped.push([mesh, mesh.material]);
          mesh.material = ident;
        }
      }
      const extraMeshes = new Set<THREE.Object3D>();
      for (const [g, colour] of extraColour) {
        const mat = new THREE.MeshBasicMaterial({ color: colour, toneMapped: false, fog: false, side: THREE.DoubleSide });
        extraMats.push(mat);
        g.traverse((o) => {
          const m = o as THREE.Mesh;
          if (!m.isMesh) return;
          swapped.push([m, m.material]);
          m.material = mat;
          extraMeshes.add(m);
        });
      }
      this.scene.traverse((o) => {
        if (!o.visible || extraMeshes.has(o)) return;
        const m = o as THREE.Mesh & THREE.Line;
        if ((o as THREE.Sprite).isSprite || (o as THREE.Points).isPoints || m.isLine || (m.material && (m.material as LineMaterial).isLineMaterial)) {
          o.visible = false;
          hidden.push(o);
          return;
        }
        if (!m.isMesh || !m.material || m.material === ident) return;
        swapped.push([m, m.material]);
        m.material = this.isTileMesh(o) ? this.tileOccluder(THREE.DoubleSide) : black;
      });
      this.scene.background = new THREE.Color(0, 0, 0);
      this.scene.fog = null;
      if (cam === this.perspective) this.perspective.aspect = css.x / css.y;
      cam.setViewOffset(css.x, css.y, view.x, view.y, view.w, view.h);
      this.renderer.setRenderTarget(rt);
      this.renderer.render(this.scene, this.camera);
      const buf = new Uint8Array(width * height * 4);
      this.renderer.readRenderTargetPixels(rt, 0, 0, width, height, buf);
      const px = new Uint8ClampedArray(buf.length);
      const row = width * 4;
      for (let y = 0; y < height; y++) px.set(buf.subarray((height - 1 - y) * row, (height - y) * row), y * row);
      for (let i = 3; i < px.length; i += 4) px[i] = 255;
      const c = document.createElement('canvas');
      c.width = width;
      c.height = height;
      c.getContext('2d')!.putImageData(new ImageData(px, width, height), 0, 0);
      return { map: c.toDataURL('image/png'), trees };
    } finally {
      this.renderer.setRenderTarget(prevTarget);
      rt.dispose();
      cam.clearViewOffset();
      this.perspective.aspect = prevAspect;
      this.perspective.updateProjectionMatrix();
      for (const [o, m] of swapped) o.material = m;
      for (const [mesh, attr] of saved) {
        mesh.instanceColor = attr;
        if (attr) attr.needsUpdate = true;
      }
      hidden.forEach((o) => (o.visible = true));
      black.dispose();
      ident.dispose();
      for (const m of extraMats) m.dispose();
      this.scene.background = bg;
      this.scene.fog = fog;
    }
  }

  /**
   * Bauteilkarte (Dok. 115 Stufe A): gleiche Kamera und gleicher Ausschnitt wie das Capture, aber in ein Ziel ohne Kantenglättung
   * gerendert und ohne Licht, Nebel und Tonwerte – jede Fläche eines geplanten Gebäudes hat genau die Kennfarbe ihres Eintrags
   * (Gebäude × Bauteil × Material), alles andere ist schwarz und verdeckt trotzdem (Bäume, Umgebung, Gelände). Baukörper ohne
   * Wandschicht: senkrechte Flächen = Wand, waagerechte = Dach. Durchsichtiges Brüstungsglas fehlt, damit die Wand dahinter zählt.
   * Rückgabe: Karte, Legende und die Quelle der Grenzlinienkarte; null ohne Eintrag.
   */
  /**
   * Geschosskarte (Dok. 117 E8): geplante Gebäude je Geschoss in einer Kennfarbe (Rot = Gebäude + 1, Grün = Geschoss ab 1, Dach 255,
   * Blau 77), alles andere schwarz und verdeckend. Geschossgrenzen wie bei der Explosionsaxonometrie (Geometrie-y des Meshes).
   */
  private captureFloorMap(width: number, height: number, crop: { x: number; y: number; w: number; h: number } | undefined): string | null {
    const black = new THREE.MeshBasicMaterial({ color: 0x000000, toneMapped: false, fog: false, side: THREE.DoubleSide });
    const temp: THREE.Material[] = [black];
    const swapped: [THREE.Mesh, THREE.Material | THREE.Material[]][] = [];
    const hidden: THREE.Object3D[] = [];
    const hide = (o: THREE.Object3D) => {
      if (o.visible) {
        o.visible = false;
        hidden.push(o);
      }
    };
    const own = new Map<THREE.Object3D, { id: string; index: number }>();
    let index = 0;
    const indexOf = new Map<string, number>();
    for (const r of this.explodeRoots()) {
      const id = (r.userData.isBuilding ? r.userData.objectId : r.userData.solidOf) as string | undefined;
      if (!id) continue;
      if (!indexOf.has(id)) indexOf.set(id, Math.min(254, ++index));
      r.traverse((o) => {
        if ((o as THREE.Mesh).isMesh) own.set(o, { id, index: indexOf.get(id)! });
      });
    }
    if (!own.size) return null;
    const mats = new Map<string, THREE.Material>();
    const storeyMat = (b: number, lv: StoreyLevels, roof: boolean) => {
      const key = `${b}|${roof}|${lv.base}|${lv.z.join(',')}`;
      let m = mats.get(key);
      if (!m) {
        const z = new Float32Array(48);
        lv.z.slice(0, 48).forEach((v, i) => (z[i] = v));
        m = new THREE.ShaderMaterial({
          uniforms: { uZ: { value: z }, uN: { value: Math.min(47, lv.z.length - 1) }, uB: { value: b / 255 }, uRoof: { value: roof ? 1 : 0 }, uBase: { value: lv.base } },
          vertexShader: 'varying float vY; void main() { vY = position.y; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
          fragmentShader: `uniform float uZ[48]; uniform int uN; uniform float uB; uniform float uRoof; uniform float uBase; varying float vY;
            void main() {
              float s = 255.0;
              if (uRoof < 0.5) {
                s = 1.0;
                for (int i = 1; i < 48; i++) { if (i >= uN) break; if (vY >= uZ[i] - 0.02) s = float(i) + 1.0; }
                s = clamp(s + uBase, 1.0, 254.0);
              }
              gl_FragColor = vec4(uB, s / 255.0, 77.0 / 255.0, 1.0);
            }`,
          side: THREE.DoubleSide,
          fog: false
        });
        mats.set(key, m);
        temp.push(m);
      }
      return m;
    };
    const bg = this.scene.background;
    const fog = this.scene.fog;
    const css = new THREE.Vector2();
    this.renderer.getSize(css);
    const view = crop ?? { x: 0, y: 0, w: css.x, h: css.y };
    const cam = this.camera as THREE.PerspectiveCamera | THREE.OrthographicCamera;
    const prevAspect = this.perspective.aspect;
    const prevTarget = this.renderer.getRenderTarget();
    const rt = new THREE.WebGLRenderTarget(width, height, { samples: 0, depthBuffer: true });
    try {
      this.scene.traverse((o) => {
        if (!o.visible) return;
        const m = o as THREE.Mesh & THREE.Line;
        if ((o as THREE.Sprite).isSprite || (o as THREE.Points).isPoints || m.isLine || (m.material && (m.material as LineMaterial).isLineMaterial)) return hide(o);
        if (!m.isMesh || !m.material) return;
        if (o.userData.category === 'contact-shadow') return hide(o);
        let mat: THREE.Material = this.isTileMesh(o) ? this.tileOccluder(THREE.DoubleSide) : black;
        const ow = own.get(o);
        if (ow) {
          let lvs = this.explodeLevels.get(ow.id);
          if (!lvs) {
            const b = this.lastObjects?.objects.find((x) => x.id === ow.id);
            if (b?.type === 'building') {
              lvs = buildingStoreyLevels(b);
              this.explodeLevels.set(ow.id, lvs);
            }
          }
          const lv = lvs?.get(o.userData.blockIndex ?? -1) ?? lvs?.get(-1);
          if (lv) mat = storeyMat(ow.index, lv, o.userData.category === 'building-roof');
        }
        swapped.push([m, m.material]);
        m.material = mat;
      });
      this.scene.background = new THREE.Color(0, 0, 0);
      this.scene.fog = null;
      if (cam === this.perspective) this.perspective.aspect = css.x / css.y;
      cam.setViewOffset(css.x, css.y, view.x, view.y, view.w, view.h);
      this.renderer.setRenderTarget(rt);
      this.renderer.render(this.scene, this.camera);
      const buf = new Uint8Array(width * height * 4);
      this.renderer.readRenderTargetPixels(rt, 0, 0, width, height, buf);
      const px = new Uint8ClampedArray(buf.length);
      const row = width * 4;
      for (let y = 0; y < height; y++) px.set(buf.subarray((height - 1 - y) * row, (height - y) * row), y * row);
      const c = document.createElement('canvas');
      c.width = width;
      c.height = height;
      c.getContext('2d')!.putImageData(new ImageData(px, width, height), 0, 0);
      return c.toDataURL('image/png');
    } finally {
      this.renderer.setRenderTarget(prevTarget);
      rt.dispose();
      cam.clearViewOffset();
      this.perspective.aspect = prevAspect;
      this.perspective.updateProjectionMatrix();
      for (const [o, m] of swapped) o.material = m;
      for (const m of temp) m.dispose();
      hidden.forEach((o) => (o.visible = true));
      this.scene.background = bg;
      this.scene.fog = fog;
    }
  }

  /** Ausschnitt des Kartenbilds (w, s, e, n), vom Viewport gesetzt: daraus die Bodenkarte fürs Rendern */
  groundBounds: [number, number, number, number] | null = null;
  private groundClass: { key: string; tex: THREE.Texture } | null = null;
  /**
   * Bodenkarte vorbereiten (Nutzer 16.12.: Gleise wurden zu Straßen): Kartenbild in Kennfarben je Bodenart für denselben Ausschnitt
   * und dieselbe Auflösung wie der Boden, zwischengespeichert. false ohne Kartenbild, Token oder bei Fehler.
   */
  async prepareGroundClasses(): Promise<boolean> {
    const b = this.groundBounds;
    const img = this.groundTex?.tex.image as { width?: number; height?: number } | undefined;
    if (!b || !img?.width || !img.height) return false;
    const w = Math.min(4096, img.width);
    const h = Math.min(4096, Math.round((img.height * w) / img.width));
    const key = `${b.join(',')}|${w}x${h}`;
    if (this.groundClass?.key === key) return true;
    const canvas = await renderGroundClassMap(b, w, h).catch(() => null);
    if (!canvas) return false;
    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.magFilter = THREE.NearestFilter;
    tex.minFilter = THREE.NearestFilter;
    tex.generateMipmaps = false;
    this.groundClass?.tex.dispose();
    this.groundClass = { key, tex };
    return true;
  }

  /**
   * Bodenkarte aus der Render-Kamera: Boden in den Kennfarben (GROUND_CLASS_COLORS), Bäume Türkis, alles andere schwarz und verdeckend.
   * Ohne Google 3D, mit den LoD2-Nachbarn (die Kacheln verdecken den Boden sonst ganz). null ohne vorbereitete Bodenkarte.
   */
  private captureGroundClassMap(width: number, height: number, crop: { x: number; y: number; w: number; h: number } | undefined): string | null {
    if (!this.groundClass) return null;
    const plane = this.ground.children.find((o) => (o as THREE.Mesh).isMesh && ((o as THREE.Mesh).material as THREE.MeshBasicMaterial).map) as THREE.Mesh | undefined;
    if (!plane) return null;
    const black = new THREE.MeshBasicMaterial({ color: 0x000000, toneMapped: false, fog: false, side: THREE.DoubleSide });
    const groundMat = new THREE.MeshBasicMaterial({ map: this.groundClass.tex, toneMapped: false, fog: false });
    const treeMat = new THREE.MeshBasicMaterial({ color: new THREE.Color(GROUND_CLASS_COLORS.tree), toneMapped: false, fog: false, side: THREE.DoubleSide });
    const temp: THREE.Material[] = [black, groundMat, treeMat];
    const swapped: [THREE.Mesh, THREE.Material | THREE.Material[]][] = [];
    const hidden: THREE.Object3D[] = [];
    const hide = (o: THREE.Object3D) => {
      if (o.visible) {
        o.visible = false;
        hidden.push(o);
      }
    };
    const shown: [THREE.Object3D, boolean][] = [];
    const show = (o: THREE.Object3D | undefined, v: boolean) => {
      if (!o) return;
      shown.push([o, o.visible]);
      o.visible = v;
    };
    const bg = this.scene.background;
    const fog = this.scene.fog;
    const css = new THREE.Vector2();
    this.renderer.getSize(css);
    const view = crop ?? { x: 0, y: 0, w: css.x, h: css.y };
    const cam = this.camera as THREE.PerspectiveCamera | THREE.OrthographicCamera;
    const prevAspect = this.perspective.aspect;
    const prevTarget = this.renderer.getRenderTarget();
    const rt = new THREE.WebGLRenderTarget(width, height, { samples: 0, depthBuffer: true });
    try {
      show(this.google?.root, false);
      show(this.google?.fill, false);
      show(this.ground, true);
      show(this.context, true);
      // Planungs-Überlagerungen (Flurstücke, Abstandsflächen, Analysen) sind kein Boden
      for (const g of [this.overlay, this.parcelGroup, this.setbackGroup, this.analysis, this.envBands]) show(g, false);
      const flat = new Map<string, THREE.MeshBasicMaterial>();
      const flatOf = (hex: string) => {
        let f = flat.get(hex);
        if (!f) {
          f = new THREE.MeshBasicMaterial({ color: new THREE.Color(hex), toneMapped: false, fog: false, side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -1 });
          flat.set(hex, f);
          temp.push(f);
        }
        return f;
      };
      // gezeichnete Flächen des Szenarios in ihrer Bodenart
      const drawn: Record<string, string> = { road: GROUND_CLASS_COLORS.road, park: GROUND_CLASS_COLORS.green, parking: GROUND_CLASS_COLORS.parking };
      this.scene.traverse((o) => {
        if (!o.visible) return;
        const m = o as THREE.Mesh & THREE.Line;
        if ((o as THREE.Sprite).isSprite || (o as THREE.Points).isPoints || m.isLine || (m.material && (m.material as LineMaterial).isLineMaterial)) return hide(o);
        if (!m.isMesh || !m.material) return;
        const cat = (o.userData.category as string | undefined) ?? '';
        if (o === plane) {
          swapped.push([m, m.material]);
          m.material = groundMat;
          return;
        }
        if (o.parent === this.ground || cat === 'contact-shadow' || cat === 'surround' || o.parent === this.surround) return hide(o);
        swapped.push([m, m.material]);
        m.material = cat === 'tree' || cat === 'context-tree' ? treeMat : drawn[cat] ? flatOf(drawn[cat]!) : black;
      });
      this.scene.background = new THREE.Color(0, 0, 0);
      this.scene.fog = null;
      if (cam === this.perspective) this.perspective.aspect = css.x / css.y;
      cam.setViewOffset(css.x, css.y, view.x, view.y, view.w, view.h);
      this.renderer.setRenderTarget(rt);
      this.renderer.render(this.scene, this.camera);
      const buf = new Uint8Array(width * height * 4);
      this.renderer.readRenderTargetPixels(rt, 0, 0, width, height, buf);
      const px = new Uint8ClampedArray(buf.length);
      const row = width * 4;
      for (let y = 0; y < height; y++) px.set(buf.subarray((height - 1 - y) * row, (height - y) * row), y * row);
      for (let i = 3; i < px.length; i += 4) px[i] = 255;
      const c = document.createElement('canvas');
      c.width = width;
      c.height = height;
      c.getContext('2d')!.putImageData(new ImageData(px, width, height), 0, 0);
      return c.toDataURL('image/png');
    } finally {
      this.renderer.setRenderTarget(prevTarget);
      rt.dispose();
      cam.clearViewOffset();
      this.perspective.aspect = prevAspect;
      this.perspective.updateProjectionMatrix();
      for (const [o, m] of swapped) o.material = m;
      for (const m of temp) m.dispose();
      hidden.forEach((o) => (o.visible = true));
      for (const [o, v] of shown.reverse()) o.visible = v;
      this.scene.background = bg;
      this.scene.fog = fog;
    }
  }

  /** Schwarzer Verdecker für Karten-Durchgänge; auf Google-3D-Kacheln mit deren Ausschnitt (abgerissener Bestand fehlt wie im Bild) */
  private tileOccluders = new Map<THREE.Side, THREE.MeshBasicMaterial>();
  private isTileMesh(o: THREE.Object3D): boolean {
    const root = this.google?.root;
    if (!root) return false;
    for (let x: THREE.Object3D | null = o; x; x = x.parent) if (x === root) return true;
    return false;
  }
  private tileOccluder(side: THREE.Side): THREE.MeshBasicMaterial {
    let m = this.tileOccluders.get(side);
    if (!m) {
      m = clipLikeTiles(new THREE.MeshBasicMaterial({ color: 0x000000, toneMapped: false, fog: false, side }));
      this.tileOccluders.set(side, m);
    }
    return m;
  }

  private capturePartMap(
    width: number,
    height: number,
    crop: { x: number; y: number; w: number; h: number } | undefined,
    input: PartMapInput,
  ): { map: string; legend: PartEntry[]; outline: string } | null {
    const legend = new PartLegend();
    const exact = new Map<number, THREE.Material>();
    const temp: THREE.Material[] = [];
    const linear = exactColour;
    const flat = (i: number, side: THREE.Side) => {
      const key = i * 4 + side;
      let m = exact.get(key);
      if (!m) {
        m = new THREE.MeshBasicMaterial({ color: i < 0 ? new THREE.Color(0, 0, 0) : linear(legend.entries[i]!.colour), toneMapped: false, side, fog: false });
        exact.set(key, m);
        temp.push(m);
      }
      return m;
    };
    // Baukörper: Wand/Dach nach der Flächenneigung (Ableitung der Weltposition, das Mesh braucht keine Normalen)
    const bodyMats = new Map<string, THREE.Material>();
    const body = (wall: number, roof: number) => {
      const key = `${wall}|${roof}`;
      let m = bodyMats.get(key);
      if (!m) {
        const col = (i: number) => (i < 0 ? new THREE.Color(0, 0, 0) : linear(legend.entries[i]!.colour));
        m = bodyPartMaterial(col(wall), col(roof));
        bodyMats.set(key, m);
        temp.push(m);
      }
      return m;
    };
    const ownerOf = (o: THREE.Object3D): string | null => {
      for (let x: THREE.Object3D | null = o; x; x = x.parent) {
        if (x.userData.solidOf !== undefined) return String(x.userData.solidOf);
        if (x.userData.objectId !== undefined) return String(x.userData.objectId);
      }
      return null;
    };
    const swapped: [THREE.Mesh, THREE.Material | THREE.Material[]][] = [];
    const hidden: THREE.Object3D[] = [];
    const hide = (o: THREE.Object3D) => {
      if (o.visible) {
        o.visible = false;
        hidden.push(o);
      }
    };
    const bg = this.scene.background;
    const fog = this.scene.fog;
    const css = new THREE.Vector2();
    this.renderer.getSize(css);
    const view = crop ?? { x: 0, y: 0, w: css.x, h: css.y };
    const cam = this.camera as THREE.PerspectiveCamera | THREE.OrthographicCamera;
    const prevAspect = this.perspective.aspect;
    const prevTarget = this.renderer.getRenderTarget();
    const rt = new THREE.WebGLRenderTarget(width, height, { samples: 0, depthBuffer: true });
    try {
      this.scene.traverse((o) => {
        if (!o.visible) return;
        const m = o as THREE.Mesh & THREE.Line;
        if ((o as THREE.Sprite).isSprite || (o as THREE.Points).isPoints || m.isLine || (m.material && (m.material as LineMaterial).isLineMaterial)) return hide(o);
        if (!m.isMesh || !m.material) return;
        const cat = (o.userData.category as string | undefined) ?? '';
        const side = (Array.isArray(m.material) ? m.material[0]?.side : m.material.side) ?? THREE.FrontSide;
        const id = cat === 'building' || cat === 'building-roof' || cat === 'facade' ? ownerOf(o) : null;
        const b = id ? input.buildings[id] : undefined;
        let mat: THREE.Material = this.isTileMesh(o) ? this.tileOccluder(side) : flat(-1, side);
        if (id && b) {
          if (cat === 'building') {
            const wall = b.wall ? legend.add(id, 'walls', b.wall) : -1;
            const roof = b.roof ? legend.add(id, 'roof', b.roof) : -1;
            mat = body(wall, roof);
          } else if (cat === 'building-roof') {
            const ref = o.userData.pitchedTint && typeof o.userData.facadeMat === 'string' ? `design:${o.userData.facadeMat}` : b.pitchedRoof;
            if (ref) mat = flat(legend.add(id, 'roof', ref), side);
          } else {
            const k = String(o.userData.facadeMat ?? '');
            const isWall = !!o.userData.facadeWall;
            const designed = !!o.parent?.userData.designed;
            const part = partOfFacadeMat(k, isWall);
            if (k === 'railGlass') return hide(o);
            let ref: string | null = null;
            if (part === 'walls' && !designed) ref = b.wall;
            else if (part === 'roof' && !designed) ref = b.roof;
            else if (part === 'frames' && !designed && input.skipPlainFrames) ref = null;
            else if (part) ref = `design:${k}`;
            if (part && ref) mat = flat(legend.add(id, part, ref), side);
          }
        }
        swapped.push([m, m.material]);
        m.material = mat;
      });
      if (!legend.entries.length) return null;
      this.scene.background = new THREE.Color(0, 0, 0);
      this.scene.fog = null;
      if (cam === this.perspective) this.perspective.aspect = css.x / css.y;
      cam.setViewOffset(css.x, css.y, view.x, view.y, view.w, view.h);
      this.renderer.setRenderTarget(rt);
      this.renderer.render(this.scene, this.camera);
      const buf = new Uint8Array(width * height * 4);
      this.renderer.readRenderTargetPixels(rt, 0, 0, width, height, buf);
      // WebGL liest von unten nach oben
      const px = new Uint8ClampedArray(buf.length);
      const row = width * 4;
      for (let y = 0; y < height; y++) px.set(buf.subarray((height - 1 - y) * row, (height - y) * row), y * row);
      const toUrl = (data: Uint8ClampedArray) => {
        const c = document.createElement('canvas');
        c.width = width;
        c.height = height;
        const g = c.getContext('2d')!;
        g.putImageData(new ImageData(data, width, height), 0, 0);
        return c.toDataURL('image/png');
      };
      return { map: toUrl(px), legend: legend.entries, outline: toUrl(outlineSource(px, legend.entries)) };
    } finally {
      this.renderer.setRenderTarget(prevTarget);
      rt.dispose();
      cam.clearViewOffset();
      this.perspective.aspect = prevAspect;
      this.perspective.updateProjectionMatrix();
      for (const [o, m] of swapped) o.material = m;
      for (const m of temp) m.dispose();
      hidden.forEach((o) => (o.visible = true));
      this.scene.background = bg;
      this.scene.fog = fog;
    }
  }

  /**
   * Isometrie für die Projektübersicht: eigene Parallelkamera schräg aus Südosten (Azimut 45°, Neigung 35°), gerahmt auf die
   * geplanten Gebäude. Szene wie im Arbeitsbereich (weiße Baukörper mit Graphitkanten, Umgebung im hellen Kartenstil), aber ohne
   * Werkzeuge, Zonen, Analysen, Auswahl und Google-3D; Hintergrund Frost. Die Arbeitskamera bleibt unberührt.
   * Ohne geplante Gebäude null. Rückgabe: JPEG-Data-URL.
   */
  captureIso(width = 1200, height = 900): string | null {
    // Übersichtsbilder in einer Bildsprache (Nutzer 30.11.): Gebäude immer weiß im Weißmodell auf heller Karte (nicht in der gerade gewählten
    // Färbung des Arbeitsbereichs), ohne Auswahl und ohne Fassadenstruktur (Ziegel, Putz …). Danach alles wie vorher.
    // Stil geändert → ISO_STYLE im Server (routes/project.ts) erhöhen, dann zeigt die Übersicht ältere Bilder nicht mehr.
    // Gelände flach (Nutzer 30.11.: in der Übersicht ohne Relief): Boden, Gebäude und Umgebung ohne Höhenmodell, Brückendecks aus
    const relief = this.relief;
    const bridgesVisible = this.bridges.visible;
    if (relief) this.setRelief(null);
    this.bridges.visible = false;
    const prev = this.lastObjects;
    const facadesVisible = this.facades.visible;
    const recolor = !!prev && (prev.opts.colorBy !== 'none' || !!prev.opts.selectedId || !!prev.opts.selectedIds?.size || !!prev.opts.hoverId);
    if (prev && recolor) this.setObjects(prev.objects, { ...prev.opts, colorBy: 'none', selectedId: null, selectedIds: undefined, hoverId: null, unitSun: undefined });
    this.facades.visible = false;
    try {
      return this.captureIsoUniform(width, height);
    } finally {
      if (prev && recolor) this.setObjects(prev.objects, prev.opts);
      this.facades.visible = facadesVisible;
      this.bridges.visible = bridgesVisible;
      if (relief) this.setRelief(relief);
    }
  }

  /**
   * Besonnungsstudie immer in der Standard-Kartenansicht (Nutzer 17.12.2026): für die Dauer von `fn` Kartenmodell im hellen
   * Farbmodus und als Boden das helle Kartenbild (isoGround, sonst liegt es schon im Boden), danach Modellart, Bäume,
   * Materialstruktur und Boden wie vorher. Kamera und Sonne bleiben dem Aufrufer.
   */
  async withStandardMap<T>(fn: () => Promise<T>): Promise<T> {
    const prev = { style: modelState.style, trees: modelState.trees, detail: modelState.detail };
    const plane = this.ground.children.find((o) => (o as THREE.Mesh).isMesh && ((o as THREE.Mesh).material as THREE.MeshBasicMaterial).map) as THREE.Mesh | undefined;
    const mat = plane?.material as THREE.MeshBasicMaterial | undefined;
    const swap = !!mat && !!this.isoGround;
    if (prev.style === 'map' && !swap && !this.themeDark) return fn();
    modelState.style = 'map';
    modelState.trees = 'natural';
    modelState.detail = false;
    applySceneTheme(false);
    this.refreshTheme();
    const prevMap = mat?.map ?? null;
    let tex: THREE.CanvasTexture | null = null;
    if (mat && swap) {
      tex = new THREE.CanvasTexture(this.isoGround!);
      tex.colorSpace = THREE.SRGBColorSpace;
      tex.anisotropy = this.renderer.capabilities.getMaxAnisotropy();
      mat.map = tex;
      mat.needsUpdate = true;
    }
    const surroundVisible = this.surround.visible;
    if (swap) this.surround.visible = false;
    try {
      return await fn();
    } finally {
      this.surround.visible = surroundVisible;
      if (mat && swap) {
        mat.map = prevMap;
        mat.needsUpdate = true;
      }
      tex?.dispose();
      modelState.style = prev.style;
      modelState.trees = prev.trees;
      modelState.detail = prev.detail;
      applySceneTheme(this.themeDark);
      this.refreshTheme();
      this.renderFrame(this.camera);
    }
  }

  private captureIsoUniform(width: number, height: number): string | null {
    // Baukörper weiß: nur das Weißmodell zeichnet geplante Gebäude weiß (Kartenmodell: Ahorn). Boden immer die helle Karte – liegt sie
    // nicht schon im Boden (Dunkelmodus, Luftbild, Straßenkarte, Modellplatte), liefert der Arbeitsbereich sie als isoGround.
    // (immer über den Umweg: die Kanten der Aufnahme weichen vom Weißmodell des Arbeitsbereichs ab)
    // Bäume weiß, ohne Materialstruktur (Holzmaserung) – das ganze Modell in einem Weiß (Nutzer 30.11.)
    const prevStyle = modelState.style;
    const prevTrees = modelState.trees;
    const prevDetail = modelState.detail;
    modelState.style = 'white';
    modelState.trees = 'white';
    modelState.detail = false;
    applySceneTheme(false);
    // Weiß auf heller Karte war zu blass (Nutzer 30.11.): Kanten der geplanten Baukörper in voller Stärke, Umgebung mit leisen Kanten
    Object.assign(sceneTheme, { planEdgeScale: 1, contextEdgeOpacity: 0.45 });
    this.refreshTheme();
    const plane = this.ground.children.find((o) => (o as THREE.Mesh).isMesh && ((o as THREE.Mesh).material as THREE.MeshBasicMaterial).map) as THREE.Mesh | undefined;
    const mat = plane?.material as THREE.MeshBasicMaterial | undefined;
    const prevMap = mat?.map ?? null;
    let isoTex: THREE.CanvasTexture | null = null;
    // ohne isoGround ist der Boden schon die helle Karte (hell, Kartenmodell); im Dunkelmodus ohne Bild das helle Ersatzgelände
    const swap = !!mat && (!!this.isoGround || this.themeDark);
    if (mat && swap) {
      if (this.isoGround) {
        isoTex = new THREE.CanvasTexture(this.isoGround);
        isoTex.colorSpace = THREE.SRGBColorSpace;
        mat.map = isoTex;
      } else {
        mat.map = null;
        mat.color.setHex(COLORS.terrain);
      }
      mat.needsUpdate = true;
    }
    const surroundVisible = this.surround.visible;
    this.surround.visible = false;
    try {
      return this.captureIsoScene(width, height);
    } finally {
      this.surround.visible = surroundVisible;
      if (mat && swap) {
        mat.map = prevMap;
        mat.color.setHex(0xffffff);
        mat.needsUpdate = true;
      }
      isoTex?.dispose();
      modelState.style = prevStyle;
      modelState.trees = prevTrees;
      modelState.detail = prevDetail;
      applySceneTheme(this.themeDark);
      this.refreshTheme();
      this.renderFrame(this.camera);
    }
  }

  private captureIsoScene(width: number, height: number): string | null {
    // Rahmen über die ganzen Gebäudegruppen (Wände, Dächer, Staffel- und Aufbauten) – nur die Wandflächen schnitten hohe Teile oben ab
    const box = new THREE.Box3();
    for (const g of this.objectGroups.values()) if (g.userData.isBuilding && g.visible) box.expandByObject(g);
    if (box.isEmpty()) return null;
    // Kamera: Blickrichtung aus Südosten (+x = Osten, +z = Süden), Abstand groß genug für jedes Gelände
    const el = (35 * Math.PI) / 180;
    const dir = new THREE.Vector3(1, Math.tan(el) * Math.SQRT2, 1).normalize();
    const center = box.getCenter(new THREE.Vector3());
    const cam = new THREE.OrthographicCamera(-1, 1, 1, -1, 1, 20000);
    cam.position.copy(center).addScaledVector(dir, 5000);
    cam.up.set(0, 1, 0);
    cam.lookAt(center);
    cam.updateMatrixWorld();
    // Rahmen: Ecken der Gebäudebox in Kamerakoordinaten, mit Rand und Mindestausschnitt, im Seitenverhältnis des Bildes
    let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
    for (const cx of [box.min.x, box.max.x])
      for (const cy of [box.min.y, box.max.y])
        for (const cz of [box.min.z, box.max.z]) {
          const v = new THREE.Vector3(cx, cy, cz).applyMatrix4(cam.matrixWorldInverse);
          x0 = Math.min(x0, v.x);
          x1 = Math.max(x1, v.x);
          y0 = Math.min(y0, v.y);
          y1 = Math.max(y1, v.y);
        }
    const aspect = width / height;
    let halfW = Math.max(40, ((x1 - x0) / 2) * 1.35);
    let halfH = Math.max(30, ((y1 - y0) / 2) * 1.35);
    if (halfW / halfH > aspect) halfH = halfW / aspect;
    else halfW = halfH * aspect;
    const mx = (x0 + x1) / 2, my = (y0 + y1) / 2;
    cam.left = mx - halfW;
    cam.right = mx + halfW;
    cam.top = my + halfH;
    cam.bottom = my - halfH;
    cam.updateProjectionMatrix();

    // Ausblenden: Werkzeuge, Zonen, Analysen, Hover; Auswahl der Gebäude auf Ruhezustand
    const hidden: THREE.Object3D[] = [];
    const hide = (o: THREE.Object3D) => {
      if (o.visible) {
        o.visible = false;
        hidden.push(o);
      }
    };
    for (const g of [this.overlay, this.hoverGroup, this.analysis, this.envBands, this.setbackGroup, this.parcelGroup, this.heightLabels, ...this.drapedRoots]) hide(g);
    if (this.google) {
      hide(this.google.root);
      hide(this.google.fill);
    }
    const hideCats = new Set(['zone', 'zone-corner', 'image-overlay', 'image-overlay-outline', 'cad-overlay', 'cad-overlay-outline']);
    const lineRes: [LineMaterial, number, number][] = [];
    this.scene.traverse((o) => {
      const cat = o.userData.category as string | undefined;
      if (cat && (hideCats.has(cat) || cat.startsWith('analysis'))) return hide(o);
      // dicke Linien: Breite in Pixeln der Auflösung → auf das Bild beziehen (etwas kräftiger, das Bild wird verkleinert gezeigt)
      const m = (o as THREE.Mesh).material as LineMaterial | undefined;
      if (m && !Array.isArray(m) && m.isLineMaterial) {
        lineRes.push([m, m.resolution.x, m.resolution.y]);
        m.resolution.set(width / 1.5, height / 1.5);
      }
    });
    const active: [THREE.Object3D, boolean, boolean][] = [];
    for (const g of this.objectGroups.values()) {
      if (!g.userData.isBuilding || !g.userData.lineActive) continue;
      active.push([g, !!g.userData.lineSel, !!g.userData.lineHov]);
      this.applyBuildingLineState(g, false, false);
    }
    const bg = this.scene.background;
    this.scene.background = new THREE.Color(PAL.frost10);
    const ratio = this.renderer.getPixelRatio();
    try {
      this.renderer.setPixelRatio(1);
      this.renderer.setSize(width, height, false);
      // mit Eckverschattung wie im Arbeitsbereich
      this.renderFrame(cam);
      return this.renderer.domElement.toDataURL('image/jpeg', 0.88);
    } finally {
      this.scene.background = bg;
      for (const [m, x, y] of lineRes) m.resolution.set(x, y);
      for (const [g, sel, hov] of active) this.applyBuildingLineState(g, sel, hov);
      hidden.forEach((o) => (o.visible = true));
      this.renderer.setPixelRatio(ratio);
      this.resize();
      // sofort wieder die Arbeitsansicht zeichnen, damit das Canvas nie das Iso-Bild zeigt
      this.renderFrame(this.camera);
    }
  }

  /** Standpunkt der Kamera im Szenario (m) */
  eyePoint(): Point2 {
    return { x: this.camera.position.x, y: -this.camera.position.z };
  }

  /** Kamera als Ansicht (Szenenmeter, three.js y oben): Orbit mit Ziel, Fußgänger mit Blickwinkeln (gespeicherte Ansichten) */
  cameraPose(): CameraPose {
    const cam = this.perspective;
    const r = (v: THREE.Vector3) => [v.x, v.y, v.z].map((n) => Math.round(n * 1000) / 1000);
    return {
      pos: r(cam.position),
      target: r(this.controls.target),
      fov: this.walk ? cam.fov : this.fovDeg,
      ...(this.walk ? { walk: { yaw: this.walk.yaw, pitch: this.walk.pitch } } : {})
    };
  }

  /** Ansicht wiederherstellen; gibt zurück, ob danach der Fußgänger aktiv ist (Store-Schalter nachziehen) */
  setCameraPose(p: CameraPose): boolean {
    if (this.viewMode !== '3d') this.setViewMode('3d');
    const cam = this.perspective;
    const [x, y, z] = p.pos;
    if (p.walk) {
      if (!this.walk) this.startWalk({ x, y: -z });
      const w = this.walk!;
      w.yaw = p.walk.yaw;
      w.pitch = p.walk.pitch;
      cam.fov = p.fov;
      cam.updateProjectionMatrix();
      cam.position.set(x, y, z);
      this.applyWalkView();
      return true;
    }
    if (this.walk) this.stopWalk();
    this.setFov(p.fov);
    cam.position.set(x, y, z);
    this.controls.target.set(p.target[0], p.target[1], p.target[2]);
    cam.lookAt(this.controls.target);
    this.controls.update();
    this.dirty = true;
    return false;
  }

  /** gleiche Ansicht? (Toleranz in Metern und Grad – für festgehaltene Umgebungen) */
  static samePose(a: CameraPose, b: CameraPose, tolM = 0.05): boolean {
    const d = (u: number[], v: number[]) => Math.hypot(u[0] - v[0], u[1] - v[1], u[2] - v[2]);
    if (!!a.walk !== !!b.walk || Math.abs(a.fov - b.fov) > 0.2 || d(a.pos, b.pos) > tolM) return false;
    if (a.walk && b.walk) return Math.abs(a.walk.yaw - b.walk.yaw) < 0.002 && Math.abs(a.walk.pitch - b.walk.pitch) < 0.002;
    // Blickrichtung statt Zielpunkt (Ziel darf auf der Sichtlinie wandern)
    const dir = (q: CameraPose) => {
      const v = [q.target[0] - q.pos[0], q.target[1] - q.pos[1], q.target[2] - q.pos[2]];
      const l = Math.hypot(v[0], v[1], v[2]) || 1;
      return v.map((n) => n / l);
    };
    const da = dir(a);
    const db = dir(b);
    return da[0] * db[0] + da[1] * db[1] + da[2] * db[2] > Math.cos((0.1 * Math.PI) / 180);
  }

  cameraParams() {
    const t = this.controls.target;
    const off = this.camera.position.clone().sub(t);
    const heading = ((Math.atan2(-off.x, off.z) * 180) / Math.PI + 360) % 360;
    const pitch = (Math.atan2(off.y, Math.hypot(off.x, off.z)) * 180) / Math.PI;
    return { cameraHeadingDeg: Math.round(heading), cameraPitchDeg: Math.round(Math.max(0, Math.min(90, pitch))), cameraHeightM: Math.round(this.camera.position.y) };
  }

  dispose() {
    cancelAnimationFrame(this.raf);
    this.ro.disconnect();
    this.controls.dispose();
    for (const g of [this.ground, this.context, this.objects, this.overlay, this.analysis, this.envBands, this.facades]) disposeObject(g);
    this.ao?.dispose();
    this.renderer.dispose();
    this.renderer.domElement.remove();
  }
}

/** gespeicherte Kamera (Render-Ansichten, festgehaltene Umgebung); `format` = Bildrahmen des Render-Panels */
export interface CameraPose {
  pos: number[];
  target: number[];
  fov: number;
  walk?: { yaw: number; pitch: number };
  format?: string;
}
