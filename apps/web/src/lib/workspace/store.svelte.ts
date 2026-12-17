// Zustand des Szenario-Arbeitsbereichs: Objekte, Auswahl, Werkzeuge, Undo/Redo, Autosave (Debounce 1 s,
// expectedChecksum, 409/461-Behandlung), Compute-Aufrufe.
import { planSpotDelta } from './planSpots.svelte';
import { garagesIdle, garagesRunning } from '../engine/garageJobs.svelte';
import { schemeDesign, withSchemeDesign } from './facadeScheme';
import { designOfStyle, siteFacts, suggestStyles } from './facadeSuggest';
import { detailedPlans } from './detailedPlans.svelte';
import { setbackLawOf } from './setbackLaw';
import { highRiseLawOf } from './highRiseLaw';
import { previewCompute, warmupLocalEngine } from '../engine/localEngine';
import { ContextBuildingsStore, type Command } from './contextBuildings.svelte';
import { buildingToContext } from './buildingToContext';
import { ParcelPicker, combineStreetHalves, orientedZoneFrame, streetHalfWidths, streetHalfWidthsFromRoads, streetNamesFromRoads } from './parcels.svelte';
import { mergeStreetEdges } from './streetEdges';
import { basicFloors, createFromDraw, objectLabel, registerBuildingNumbering } from './factory';
import { officeAccessVariants } from './accessVariants.svelte';
import { PARK_DEFAULTS, ROW_DEFAULTS, TREE_DEFAULTS, type ParkSettings, type RowSettings, type TreeSettings } from './vegetation';
import type { JoinResult } from './joinBuildings';
import { mergeCluster, planMerge, planMergeAll, planSelfClose, touchingBuildings, type MergePlan } from './mergeBuildings';
import type { AdoptBlock } from './adoptPlan';
import { DIVISION_MESH_TYPES } from './floorPlan';
import { ContextTreesStore } from './contextTrees.svelte';
import { projectLoad } from './projectLoad.svelte';
import type { SceneLayers } from '../scene/layers/sceneLayers.svelte';
import type { ReferenceSync } from '../scene/layers/imageOverlays';
import type {
  BuildingObject,
  Evaluation,
  GenerateOnParcelInputs,
  GlobalInputs,
  PlotraObject,
  Project,
  ZoneObject,
  ZoneType,
  BuildingFunction,
  Point2,
  Alignment,
  ComputeResult,
  GenTrace,
  GenTraceEntry,
  GenRequest,
  BuildingDetail
} from '../types';
import { computeApi, evaluationApi, projectApi, type ContextSolidJson, type SetbackCheckJson } from '../api/endpoints';
import { fetchMapboxRoads, normalizeContextBuildings, normalizeContextTrees } from '../scene/contextData';
import { ApiError, Status } from '../api/http';
import { computeScenarioStatistics, type ScenarioStatistics } from './statistics';
import { useOf } from '@plotra/engine/uses';
import { applyFloorUse, applyRoofVolume, floorSlots, groundUseOf, mainUseOf, type FloorSelection, type RoofVolumeResult } from './floorUse';
import { GENERATED_TYPES, inZone, pushVariant, replaceZoneObjects, shapeCounts, type VariantHistory } from './variantHistory';
import { deepClone } from '../util/math';
import { withFloors, type FloorChange } from './sunImprove';
import { centroid, footprintPolygon, pointInPolygon, transformPoints } from '../util/geo';
import { orphanedGarages } from './garageOrphans';
import { DEFAULT_GLOBAL_INPUTS, DEFAULT_BUILDING_FUNCTIONS, normalizeFunctionColors, mergeBuildingFunctions } from '../defaults';
import { DEFAULT_UNIT_DISTRIBUTION } from '../far';
import { complexIdOf, complexPartsOf, mergeComplex, moveObjects, partsOfComplex, replaceParts, rotateObjects } from './complexes';
import { notify, openUpgrade, storage, toast } from '../stores/ui';
import { t, tServer } from '../i18n/index.svelte';
import { floorPlansAllowed, spendCredits, storePendingSave, planType } from '../stores/session';
import { scenarioPrismsBody } from '../scene/scenarioPrisms';
import { hasPlanDivision } from './floorPlan';
import { get } from 'svelte/store';
import type { ColorBy, ModelStyle, ModelTrees, SceneView } from '../scene/SceneView';
import { EXPLODE_DEFAULT, EXPLODE_MAX, EXPLODE_MIN } from '../scene/explode';
import type { AnalysisResult } from '../scene/sunAnalysis';
import type { UnitSunResult } from './unitSun';
import { carryOverrides, noiseEnvironmentOf } from './environment';
import { environmentData } from './environmentData.svelte';
import type { DrawSnapshot } from '../scene/drawTool';
import type { Dem, TerrainMode } from '../scene/terrain';
import type { AnalysisMode, AnalysisSummary } from '../scene/terrainAnalysis';
import { isStep, projectStepKey } from '../modes/startView';
import { legacyToMigrate, parseGeneratorTargets, restoreGeneratorInputs, savedZoneInputs, type GeneratorTargets, type LegacyZoneInputs } from '../modes/generatorPresets';

/** Modellarten im Menü (Karte, Holz, Konzept, Weißmodell); ältere gemerkte Werte werden aufs Weißmodell abgebildet */
function normalizeModelStyle(v: string): ModelStyle {
  return v === 'map' || v === 'wood' || v === 'concept' || v === 'presentation' ? v : v === 'white' || v === 'illustrative' || v === 'minimal' ? 'presentation' : 'map';
}

/** Stand der abgeleiteten Geländeanalyse für Menü und Legende */
export interface TerrainAnalysisState {
  mode: AnalysisMode;
  status: 'loading' | 'done' | 'error';
  reason?: 'disabled' | 'nodata' | 'failed';
  summary?: AnalysisSummary | null;
  sources?: { name: string; attribution: string }[];
}

export type SunMode = 'shadows' | 'sun' | 'vsc';
export interface SunSettings {
  mode: SunMode;
  active: boolean;
  month: number;
  day: number;
  minutes: number;
  from: number;
  to: number;
}
export function defaultSun(): SunSettings {
  const d = new Date();
  return { mode: 'shadows', active: false, month: d.getMonth(), day: d.getDate(), minutes: 15 * 60, from: 6 * 60, to: 18 * 60 };
}

/** 'measure': Messwerkzeug (Strecken im Viewport, Werkzeugkasten Bearbeiten) */
export type Tool = 'select' | 'building' | 'zone' | 'measure';
/** workflow step of the workspace (redesign 2026-11-09): orders panels and tools, never hides data */
/** 'location' (Standort-Tool, Dok. 59, 18.11.2026): eigener Schritt zwischen Grundstück und Baukörper */
/** `visualize`: eigenes Werkzeug neben der Schrittleiste (KI-Visualisierung, 11.12.2026), ohne Nummer und Ziffertaste */
/** 'program' (Dok. 121 N4): Raumprogramm und Organigramm, nur mit geladenem Programm in der Leiste (zwischen Standort und Baukörper) */
export type Step = 'site' | 'location' | 'program' | 'design' | 'plans' | 'review' | 'visualize';
/** Reihenfolge der Schrittleiste (Tasten 1–5) */
export const STEPS: Step[] = ['site', 'location', 'design', 'plans', 'review'];
export type BuildingMode = 'polyline' | 'polygon';
export type ZoneTool = ZoneType | 'parking' | 'road' | 'terrain' | VegetationTool;
/** Vegetation (21.11.2026): Fläche mit Zufallsbäumen, Baumreihe entlang einer Linie, Einzelbaum per Klick */
export type VegetationTool = 'park' | 'tree-row' | 'tree';
export const VEGETATION_TOOLS: VegetationTool[] = ['park', 'tree-row', 'tree'];
export const isVegetationTool = (z: ZoneTool): z is VegetationTool => (VEGETATION_TOOLS as string[]).includes(z);
export type SaveState = 'saved' | 'dirty' | 'saving' | 'failed' | 'blocked' | 'offline';

const UNDO_LIMIT = 50;

/** Felder, die nicht persistiert werden (Server entfernt sie ebenfalls). */
function persistable(objects: PlotraObject[]): PlotraObject[] {
  return objects.map((o) => {
    if (o.type === 'building' && o.detailing.type === 'detailed' && (o.detailing.meshDatas || o.detailing.lineDatas || o.detailing.blocks.some((bl) => bl.floorplanKey || bl.staffelPlanKey))) {
      const { meshDatas: _m, lineDatas: _l, ...rest } = o.detailing;
      // übernommener Grundriss (floorplanKey, im Staffelgeschoss staffelPlanKey) gilt nur für die Volumen dieser Sitzung – sie werden
      // beim Laden aus der Teilung neu gebaut. Blieb staffelPlanKey gespeichert, galt das Staffelgeschoss nach dem Neuladen als
      // übernommen: Wohnungen und Flächen stammten aus der Teilung statt aus dem Grundriss (Demo Dresden: 355 statt 441 m²)
      const blocks = rest.blocks.map(({ floorplanKey: _k, staffelPlanKey: _s, ...bl }) => bl);
      return { ...o, detailing: { ...rest, blocks } } as PlotraObject;
    }
    return o;
  });
}

/** Grundkarte: Standard (Vektor), Satellit (Mapbox), Straßenkarte, amtliches Luftbild (DOP über die API) */
export type Basemap = 'standard' | 'satellite' | 'streets' | 'ortho';
export interface OrthoServiceInfo {
  id: string;
  label: string;
  attribution: string;
  license: string;
  resolutionM: number;
}

export class WorkspaceStore {
  projectId: string;
  evaluationId = $state('');
  readOnly = $state(false);
  shareToken: string | null = null;

  project = $state<Project | null>(null);
  evaluation = $state<Evaluation | null>(null);
  objects = $state.raw<PlotraObject[]>([]);
  loading = $state(true);
  loadError = $state<string | null>(null);

  selectedId = $state<string | null>(null);
  hoverId = $state<string | null>(null);
  // je Projekt gemerkter Schritt (Arbeitsmodi, lib/modes/startView.ts), sonst der zuletzt allgemein gewählte; beim ersten Öffnen
  // eines Projekts setzt Workspace.svelte die Startansicht des Modus
  step = $state<Step>('design');
  /** left step panel open (collapsed state persisted) */
  panelOpen = $state<boolean>(storage.get<boolean>('stepPanelOpen', true));
  setPanelOpen(v: boolean) {
    this.panelOpen = v;
    storage.set('stepPanelOpen', v);
  }
  setStep(s: Step, open = true) {
    this.step = s;
    storage.set('workspaceStep', s);
    storage.set(projectStepKey(this.projectId), s);
    if (open) this.setPanelOpen(true);
  }
  tool = $state<Tool>('select');
  lastTool = $state<Tool>('building');
  buildingMode = $state<BuildingMode>(storage.get<BuildingMode>('footprintGeometryMode', 'polyline'));
  /** facade alignment of the line tool, chosen before drawing (also ←/↑/→ while drawing) */
  drawAlignment = $state<Alignment>(storage.get<Alignment>('drawAlignment', 'center'));
  /** Baukörpertiefe des Linienwerkzeugs (m), vor dem Zeichnen wählbar (Nutzer 11.12.2026); Zahl tippen ändert sie auch */
  drawWidth = $state<number>(storage.get<number>('drawWidth', 12));
  zoneTool = $state<ZoneTool>('generative-zone');
  /** polygon zones: draw by hand or pick cadastral parcels */
  zoneSource = $state<'draw' | 'parcels'>('draw');
  parcels = new ParcelPicker();
  /** parcel picker active: zone tool for a polygon zone type with source "parcels" */
  parcelMode = $derived(this.tool === 'zone' && this.zoneTool !== 'road' && this.zoneTool !== 'tree-row' && this.zoneTool !== 'tree' && this.zoneSource === 'parcels' && !this.readOnly);
  /** zuletzt gewähltes Vegetationswerkzeug und die Werte für das nächste gezeichnete Objekt (gemerkt) */
  vegetationTool = $state<VegetationTool>(storage.get<VegetationTool>('vegetationTool', 'park'));
  vegetationDefaults = $state<{ park: ParkSettings; row: RowSettings; tree: TreeSettings }>({
    park: { ...PARK_DEFAULTS, ...storage.get<Partial<ParkSettings>>('vegParkDefaults', {}), seed: 1 },
    row: { ...ROW_DEFAULTS, ...storage.get<Partial<RowSettings>>('vegRowDefaults', {}) },
    tree: { ...TREE_DEFAULTS, ...storage.get<Partial<TreeSettings>>('vegTreeDefaults', {}) }
  });
  setVegetationTool(v: VegetationTool) {
    this.vegetationTool = v;
    storage.set('vegetationTool', v);
  }
  setVegetationDefault<K extends 'park' | 'row' | 'tree'>(kind: K, patch: Partial<{ park: ParkSettings; row: RowSettings; tree: TreeSettings }[K]>) {
    const next = { ...this.vegetationDefaults[kind], ...patch };
    this.vegetationDefaults = { ...this.vegetationDefaults, [kind]: next };
    storage.set(kind === 'park' ? 'vegParkDefaults' : kind === 'row' ? 'vegRowDefaults' : 'vegTreeDefaults', next);
  }
  transformMode = $state<'none' | 'move' | 'rotate'>('none');

  saveState = $state<SaveState>('saved');
  lastError = $state<string | null>(null);
  canUndo = $state(false);
  canRedo = $state(false);
  computing = $state<string | null>(null);

  // ---- Ansicht / Analyse (geteilt zwischen Viewport und Panels) ----
  view = $state.raw<SceneView | null>(null);
  /** Map layers draped onto the terrain. */
  sceneLayers = $state.raw<SceneLayers | null>(null);
  /** Upload modal (opened from top bar and Layers panel). */
  uploadOpen = $state(false);
  referenceSync: ReferenceSync | null = null;
  /** „Colour buildings by“ – local view state, not persisted */
  colorBy = $state<ColorBy>('none');
  /** Besonnung je Wohnung (Färbung 'unitSun', Dok. 85 §4): Ergebnis der letzten Rechnung; null = nicht gerechnet */
  unitSun = $state.raw<UnitSunResult | null>(null);
  unitSunRunning = $state(false);
  /**
   * Modellart der 3D-Szene (Stufe 1, 26.11.2026): 'map' = Karte (heutiges Bild, Neubau in Ahorn), 'white' = Weißmodell,
   * 'wood' = Holzmodell (Finnpappe, Bestand Ahorn, Neubau weiß), 'concept' = Konzeptmodell (Neubau nach Nutzung). Pro Browser gemerkt.
   */
  // Nutzer 29.11.2026: Weiß, Illustrativ und Minimal entfallen – gemerkte Werte zeigen das Weißmodell ('presentation')
  modelStyle = $state<ModelStyle>(normalizeModelStyle(storage.get<string>('modelStyle', 'map')));
  /** Bäume im Weißmodell: Naturholz oder weiß */
  modelTrees = $state<ModelTrees>(storage.get<ModelTrees>('modelTrees', 'natural'));
  setModelStyle(v: ModelStyle) {
    this.modelStyle = v;
    storage.set('modelStyle', v);
  }
  setModelTrees(v: ModelTrees) {
    this.modelTrees = v;
    storage.set('modelTrees', v);
  }
  /**
   * Baukörper in 3D (Nutzer 12.12.2026): für alle Gebäude gleich – gezeichnet, frei gezeichnet oder generiert. Farbe „weiß“ oder
   * „Holz“ (Farbe der Modellart), Wohnungsteilung als feine Linie ein oder aus. Pro Browser gemerkt.
   */
  buildingColor = $state<'white' | 'wood'>(storage.get<'white' | 'wood'>('buildingColor', 'white'));
  showDivision = $state<boolean>(storage.get('showDivision', true));
  setBuildingColor(v: 'white' | 'wood') {
    this.buildingColor = v;
    storage.set('buildingColor', v);
  }
  setShowDivision(v: boolean) {
    this.showDivision = v;
    storage.set('showDivision', v);
  }
  /**
   * Materialstruktur der Modelle (Stufe 3, 26.11.2026): Holzmaserung auf Ahorn, Finnpappe-/Papierstruktur der Platte, Modellbäume
   * (Holzkugeln, Schwammkronen). Aus = Bild wie vor Stufe 3. Pro Browser gemerkt, Standard an.
   */
  modelDetail = $state<boolean>(storage.get<boolean>('modelDetail', true));
  setModelDetail(v: boolean) {
    this.modelDetail = v;
    storage.set('modelDetail', v);
  }
  /** Färbung, die die Szene zeigt: das Konzeptmodell färbt Neubauten ohne eigene Wahl nach Nutzung (ws.colorBy bleibt unberührt) */
  get sceneColorBy(): ColorBy {
    return this.modelStyle === 'concept' && this.colorBy === 'none' ? 'function' : this.colorBy;
  }
  /**
   * Fassade aus dem Grundriss (Schalter in „Darstellung“, mit jeder Färbung kombinierbar): Häuser mit detailliertem Grundriss zeigen
   * Fenster, Türen und Balkone. Standard aus (Nutzer 26.11.2026: Gebäude standardmäßig weiß ohne Fassade; vorher an). Neuer
   * Speicherschlüssel, damit der frühere Standard „an“ nicht weiterwirkt.
   */
  showFacade = $state<boolean>(storage.get('showFacade.v2', false));
  /** Fenster von Aufenthaltsräumen unter dem Mindestwert der Belichtung im 3D rot markieren (Dok. 76 §21) */
  facadeDaylightMarks = $state(false);
  /**
   * Erscheinungsbild beim ersten Generieren (Dok. 76 §21): 'site' = Stil passend zum Ort, 'none' = weißes Modell, sonst eine
   * Stilkennung. Vorgabe weiß (Entscheidung des Nutzers 23.11.). Gilt nur, solange noch kein Gebäude eine Gestaltung hat; danach übernehmen neue Gebäude die vorhandene.
   */
  facadeOnGenerate = $state<string>(storage.get<string>('facadeOnGenerate', 'none'));
  setFacadeOnGenerate(v: string) {
    this.facadeOnGenerate = v;
    storage.set('facadeOnGenerate', v);
  }
  /** Gestaltung für die ersten generierten Gebäude einer Zone; null, wenn schon ein Gebäude gestaltet ist oder „weißes Modell“ */
  firstFacadeDesign(zone: ZoneObject): Record<string, unknown> | null {
    const pref = this.facadeOnGenerate;
    if (pref === 'none' || this.objects.some((o) => o.type === 'building' && (o.properties as Record<string, unknown> | undefined)?.facadeDesign)) return null;
    const ring = this.zonePolygon(zone);
    const at = ring.length ? centroid(ring) : zone.transformation.position;
    const id = pref === 'site' ? (suggestStyles(siteFacts(at, this.contextSolids(), detailedPlans.law?.land ?? null))[0]?.id ?? 'render') : pref;
    return designOfStyle(id) as Record<string, unknown>;
  }
  /**
   * Darstellung neu gezeichneter Gebäude (Nutzer 01.12.2026): „einfach“ = weißer Baukörper ohne Fassade, Wohnungsteilung als feine
   * Linie (wie Hektar); „detailliert“ = mit Fassade und Material. Gemerkt je Browser; je Gebäude in `properties.darstellung`.
   */
  drawDetail = $state<BuildingDetail>(storage.get<BuildingDetail>('drawDetail', 'einfach'));
  setDrawDetail(v: BuildingDetail) {
    this.drawDetail = v;
    storage.set('drawDetail', v);
  }
  /** Gestaltung für ein neues detailliertes Gebäude: die der übrigen gestalteten Gebäude, sonst der Stil passend zum Ort */
  designForNewBuilding(at: Point2): Record<string, unknown> {
    const other = this.objects.find((o) => o.type === 'building' && (o.properties as Record<string, unknown> | undefined)?.facadeDesign);
    if (other) return structuredClone($state.snapshot((other.properties as Record<string, unknown>).facadeDesign)) as Record<string, unknown>;
    const pref = this.facadeOnGenerate;
    const id = pref === 'none' || pref === 'site' ? (suggestStyles(siteFacts(at, this.contextSolids(), detailedPlans.law?.land ?? null))[0]?.id ?? 'render') : pref;
    return designOfStyle(id) as Record<string, unknown>;
  }
  /** Darstellung eines Gebäudes umschalten; „detailliert“ bringt eine Gestaltung mit und schaltet die Fassade sichtbar */
  setBuildingDetail(id: string, v: BuildingDetail) {
    const o = this.objects.find((x) => x.id === id);
    if (!o || o.type !== 'building') return;
    const design = v === 'detailliert' && !(o.properties as Record<string, unknown>).facadeDesign ? this.designForNewBuilding(o.transformation.position) : null;
    this.update(id, (b) => ({ ...b, properties: { ...b.properties, darstellung: v, ...(design ? { facadeDesign: design } : {}) } }) as PlotraObject);
    if (v === 'detailliert' && !this.showFacade) this.setShowFacade(true);
  }
  /** Fassade gestalten (Fenstersymbole, Dok. 76): Editor über der Szene offen */
  facadeEditorOpen = $state(false);
  /** Präsentieren (02.12.2026): Hinweise, Kennzahlen, Legenden und Assistent über der Szene ausgeblendet; nicht gespeichert */
  presenting = $state(false);
  /** Letzte Eingabe war eine Taste (02.12.2026): per Taste Ausgelöstes springt ohne Bewegung; pointerdown setzt zurück */
  lastInputKeyboard = $state(false);
  setShowFacade(v: boolean) {
    this.showFacade = v;
    storage.set('showFacade.v2', v);
  }
  viewMode = $state<'3d' | '2d'>('3d');
  showContext = $state(true);
  /** Gebäude mit detailliertem Grundriss (für die Darstellung „Fassade“) */
  facadeCount = $state(0);
  /** cadastral parcel boundaries on the ground (View options → "Parcel boundaries"), remembered per browser */
  showParcels = $state<boolean>(storage.get('showParcelBoundaries', false));
  /** zeichnerische Festsetzungen aus XPlanung (Baugrenzen, Baulinien …) auf dem Gelände (Dok. 121) */
  showFestsetzungen = $state<boolean>(storage.get('showFestsetzungen', true));
  /** map display: base map style and terrain analysis overlay */
  basemap = $state<Basemap>(storage.get('basemapStyle', 'standard'));
  /** amtliche Luftbilder (DOP) für das Projektgebiet, beste zuerst (GET /project/:id/ortho); leer = Auswahl „Amtliches Luftbild“ fehlt */
  orthoServices = $state.raw<OrthoServiceInfo[]>([]);
  /** Dienst des gerade gezeigten Luftbilds (Quellenvermerk), null solange keins geladen ist */
  orthoShown = $state.raw<OrthoServiceInfo | null>(null);
  terrainMode = $state<TerrainMode>(storage.get('terrainMode', 'none'));
  /** camera field of view (°) and the on-screen navigation keys */
  cameraFov = $state<number>(storage.get('cameraFov', 35));
  showNavHelp = $state<boolean>(storage.get('showNavKeys', false));
  setCameraFov(v: number) {
    this.cameraFov = v;
    storage.set('cameraFov', v);
  }
  /** Augenhöhe der Fußgängerperspektive (m) und 2-Fluchtpunkt-Perspektive */
  eyeHeight = $state<number>(storage.get('eyeHeight', 1.6));
  twoPoint = $state<boolean>(storage.get('twoPoint', false));
  setEyeHeight(v: number) {
    this.eyeHeight = v;
    storage.set('eyeHeight', v);
  }
  setTwoPoint(v: boolean) {
    this.twoPoint = v;
    storage.set('twoPoint', v);
  }
  /** Explosionsaxonometrie (Taste X) und Ebenenabstand in m je Geschoss (explode.ts) */
  explode = $state<boolean>(false);
  explodeSpacing = $state<number>(storage.get('explodeSpacing', EXPLODE_DEFAULT));
  setExplode(v: boolean) {
    this.explode = v;
  }
  setExplodeSpacing(v: number) {
    this.explodeSpacing = Math.min(EXPLODE_MAX, Math.max(EXPLODE_MIN, v));
    storage.set('explodeSpacing', this.explodeSpacing);
  }
  setShowNavHelp(v: boolean) {
    this.showNavHelp = v;
    storage.set('showNavKeys', v);
  }
  /** real terrain in 3D (relief from the elevation model; objects stand on it) */
  // 22.11.2026 standardmäßig an (wie Hektar, Gelände als 3D-Netz); neuer Schlüssel, damit ein früheres „aus“ nicht greift
  terrain3d = $state<boolean>(storage.get('terrain3d.v2', true));
  setTerrain3d(v: boolean) {
    this.terrain3d = v;
    storage.set('terrain3d.v2', v);
  }
  /** Höhenlinien auf dem 3D-Gelände (04.12.2026, wie Hektar) */
  showContours = $state<boolean>(storage.get('showContours', true));
  setShowContours(v: boolean) {
    this.showContours = v;
    storage.set('showContours', v);
  }
  /** Massenbilanz je Geländemodellierung (vom Viewport gerechnet, m³), id → Abtrag/Auftrag/Plateaufläche */
  terrainBalance = $state.raw<Record<string, { cut: number; fill: number; net: number; area: number; footprint: number; perimeter: number }>>({});
  /** absolute Höhe (m ü. NN) des Bezugspunkts der Szene; null ohne 3D-Gelände */
  terrainDatum = $state<number | null>(null);
  /** elevation model of the context area (set by the viewport once loaded) */
  terrainDem = $state.raw<Dem | null>(null);
  terrainLoading = $state(false);
  /** abgeleitete Geländeanalyse (TWI, HAND, Wärme, Blau-Grün; vom Viewport gesetzt): Stand, Werte am Grundstück, Quellen */
  terrainAnalysis = $state.raw<TerrainAnalysisState | null>(null);
  /** Abstandsflächen layer: setback areas of all buildings, red where they violate § 6 */
  showSetbacks = $state<boolean>(storage.get('showSetbackAreas', false));
  /** underground view (planned garages; above ground translucent) */
  undergroundView = $state<boolean>(false);
  /** Google Photorealistic 3D Tiles instead of the base map and context buildings */
  showGoogle3d = $state<boolean>(false);
  /** pedestrian perspective – 'placing' waits for a click on the ground, 'on' = walking */
  walkMode = $state<'off' | 'placing' | 'on'>('off');
  /** Straßenansicht eines Gebäudes anfordern (Dok. 76 §21); der Viewport stellt die Kamera und setzt es zurück */
  streetViewOf = $state<string | null>(null);
  /** Render-Panel öffnen (aus dem Fassaden-Editor, Dok. 76 §21) */
  renderRequest = $state(0);
  /** Innenansicht (Dok. 115 Stufe D): Raum aus dem Grundriss, den das Render-Panel aufnimmt; null = Außenansicht */
  interior = $state.raw<import('../scene/interiorScene').InteriorTarget | null>(null);
  /** gewählter Standpunkt im Raum (Index der Standpunkte, beste zuerst) */
  interiorView = $state(0);
  /** attribution / error text of the Google 3D tiles (shown in the viewport) */
  google3dNote = $state<string>('');
  /** basement level shown in the underground view (1 = upper basement) */
  undergroundLevel = $state<number>(1);
  /**
   * user setting: setback areas of one building may overlap; buildings on a shared underground garage count
   * as one building. Used by the setback layer and by the generator (zone inputs).
   */
  setbackOverlap = $state<boolean>(storage.get('setbackOverlapSameBuilding', false));
  setSetbackOverlap(v: boolean) {
    this.setbackOverlap = v;
    storage.set('setbackOverlapSameBuilding', v);
    if (this.showSetbacks || this.step === 'design' || this.step === 'review') void this.refreshSetbacks();
  }
  /** user setting (Dok. 68 §5.5): Vorbauten nach Landesrecht bei den Abstandsflächen außer Betracht lassen (Standard aus) */
  setbackProjections = $state<boolean>(storage.get('setbackProjections', false));
  setSetbackProjections(v: boolean) {
    this.setbackProjections = v;
    storage.set('setbackProjections', v);
    if (this.showSetbacks || this.step === 'design' || this.step === 'review') void this.refreshSetbacks();
  }
  setbacks = $state.raw<SetbackCheckJson | null>(null);
  setbacksLoading = $state(false);
  showContextTrees = $state(true);
  hiddenTypes = $state<string[]>([]);
  contextCounts = $state({ buildings: 0, trees: 0 });
  sun = $state<SunSettings>(defaultSun());
  analysis = $state.raw<AnalysisResult | null>(null);
  analysisRunning = $state(false);
  analysisFilter = $state<[number, number]>([0, 1]);
  drawSnapshot = $state<DrawSnapshot | null>(null);
  compassDeg = $state(0);

  /** history: scenario snapshots or commands (context-building edits) */
  private undoStack: (PlotraObject[] | Command)[] = [];
  private redoStack: (PlotraObject[] | Command)[] = [];
  /** project-level context buildings (selection + edits) */
  contextBuildings: ContextBuildingsStore;
  /** project-level context trees */
  contextTrees: ContextTreesStore;
  private saveTimer: ReturnType<typeof setTimeout> | undefined;
  private saving = false;
  private pendingAfterSave = false;

  globalInputs = $derived<GlobalInputs>({
    blockPlanConfig: {
      ...DEFAULT_GLOBAL_INPUTS.blockPlanConfig,
      ...(this.evaluation?.config?.blockPlanConfig ?? {}),
      // Dok. 81 Phase G: Weg C (zwei Treppenräume bis 30 m) nur in Ländern, deren Hochhausrichtlinie ihn kennt – die Engine teilt dann
      // Hochhaus-Mittelgänge in lange Abschnitte mit zwei Treppenräumen
      ...(highRiseLawOf(detailedPlans.overrides.state === 'MBO' ? null : (detailedPlans.overrides.state ?? detailedPlans.law?.land ?? null)).twoStairsUpTo !== null ? { hochhausWegC: true } : {}),
      // Erschließungsvarianten des Büros (Nutzer 29.11.2026): freigegebene wählt die Teilung neben den eingebauten Haustypen
      ...(officeAccessVariants.active.length ? { customFamilies: [...officeAccessVariants.active] } : {})
    },
    parkingConfig: { ...DEFAULT_GLOBAL_INPUTS.parkingConfig, ...(this.evaluation?.config?.parkingConfig ?? {}) }
  });
  stats = $derived<ScenarioStatistics>(computeScenarioStatistics(this.objects, Number(this.globalInputs.blockPlanConfig.outerWallThickness ?? 0.5), (id) => { const b = this.objects.find((o) => o.id === id); return b?.type === 'building' ? planSpotDelta(b as BuildingObject, this.objects) : 0; }));
  selected = $derived<PlotraObject | null>(this.objects.find((o) => o.id === this.selectedId) ?? null);
  /**
   * Gebäudeverbund (Dok. 69): complexId des ganz ausgewählten Verbunds. Gilt nur, solange das gewählte Gebäude zu ihm gehört
   * (Klick auf ein anderes Objekt hebt die Verbundauswahl auf, siehe selectedComplex).
   */
  complexSelectionId = $state<string | null>(null);
  /** Teile des Verbunds, zu dem das gewählte Gebäude gehört (mindestens zwei, sonst leer) */
  selectedComplexParts = $derived<BuildingObject[]>(complexPartsOf(this.objects, this.selectedId));
  /** ganz ausgewählter Verbund: alle Teile (Verschieben, Drehen, Löschen wirken auf sie), sonst leer */
  selectedComplex = $derived<BuildingObject[]>(
    this.complexSelectionId && complexIdOf(this.selected) === this.complexSelectionId ? this.selectedComplexParts : []
  );
  /** Auswahl lässt sich nicht verschieben/drehen: gesperrt bzw. ein Teil des gewählten Verbunds gesperrt */
  selectionLocked = $derived<boolean>(!this.selected || !!this.selected.properties?.isLocked || this.selectedComplex.some((p) => p.properties?.isLocked));
  /** offene Rückfrage beim Löschen eines Verbundteils (ComplexDeleteDialog) */
  deleteAsk = $state<{ id: string; complexId: string; parts: number } | null>(null);
  /**
   * laufende Bearbeitung des Verbund-Umrisses: das vereinigte Polygon-Gebäude `id` und der Stand vor dem Vereinigen
   * (`before`, liegt auch auf dem Undo-Stapel – daran wird die Bearbeitung zu einem Undo-Schritt zusammengefasst)
   */
  outlineEdit = $state.raw<{ id: string; complexId: string; before: PlotraObject[] } | null>(null);
  buildingFunctions = $derived<BuildingFunction[]>(
    mergeBuildingFunctions(normalizeFunctionColors(this.project?.buildingFunctions?.length ? this.project.buildingFunctions : DEFAULT_BUILDING_FUNCTIONS))
  );
  /** project unit distribution settings → area spans (order = colour index for „Apartment sizes“) */
  unitAreaSpans = $derived<{ name: string; areaSpan?: { t0: number; t1: number } }[]>(
    ((this.project as any)?.unitDistributionSettings?.areaSpans as { name: string; areaSpan?: { t0: number; t1: number } }[] | undefined) ?? [
      { name: 'Studio', areaSpan: { t0: 20, t1: 35 } },
      { name: '1-bed', areaSpan: { t0: 35, t1: 50 } },
      { name: '2-bed', areaSpan: { t0: 50, t1: 75 } },
      { name: '3-bed', areaSpan: { t0: 75, t1: 95 } },
      { name: '4-bed', areaSpan: { t0: 95, t1: 130 } }
    ]
  );
  referencePoint = $derived<[number, number]>(
    (this.evaluation?.referencePoint as [number, number]) ??
      ((this.project as any)?.referencePoint as [number, number]) ?? [0, 0]
  );

  constructor(projectId: string, evaluationId: string) {
    this.projectId = projectId;
    const remembered = storage.get<string | null>(projectStepKey(projectId), null) ?? storage.get<string>('workspaceStep', 'design');
    this.step = isStep(remembered) ? remembered : 'design';
    this.contextBuildings = new ContextBuildingsStore(projectId, (cmd) => this.recordCommand(cmd), false);
    this.contextTrees = new ContextTreesStore(projectId, (cmd) => this.recordCommand(cmd));
    this.evaluationId = evaluationId;
    registerBuildingNumbering((id) => this.objects.filter((o) => o.type === 'building').findIndex((o) => o.id === id) + 1);
  }

  // ---------------- Laden ----------------
  async load(evaluationId = this.evaluationId) {
    this.loading = true;
    this.loadError = null;
    // Variantenverlauf gilt nur für die geladene Variante (Projektwechsel = neuer Store)
    if (evaluationId !== this.evaluation?._id) this.variantHistory = {};
    this.evaluationId = evaluationId;
    try {
      // Ladebild (projectLoad): Projekt und Variante melden sich einzeln fertig
      void officeAccessVariants.load();
      const [project, evaluation] = await Promise.all([
        (this.project?._id === this.projectId ? Promise.resolve(this.project) : projectApi.get(this.projectId)).then((p) => (projectLoad.done('project'), p)),
        evaluationApi.get(evaluationId).then((e) => (projectLoad.done('scenario'), e))
      ]);
      this.project = project;
      projectLoad.name = project.name ?? '';
      this.applyEvaluation(evaluation);
      projectLoad.start('scene');
      storage.set('lastScenarioByProject', { ...storage.get<Record<string, string>>('lastScenarioByProject', {}), [this.projectId]: evaluationId });
    } catch (e) {
      this.loadError = tServer((e as Error).message) || t('Could not load the scenario.');
      if ((e as ApiError).status === Status.UpgradeEvaluationFailed) this.loadError = t('Scenario is outdated. Please create a new one or contact support.');
      projectLoad.cancel();
    } finally {
      this.loading = false;
    }
  }

  /**
   * Projekt still neu holen (Ereignis „projectUpdated“: Name, Freigaben, Nutzungen). Die Arbeitsfläche bleibt stehen – ein volles
   * `load()` hängt Szene, Panels und den laufenden Chat aus (Live-Test 28.11.2026: der Assistent verlor seine erste Antwort).
   */
  async refreshProject() {
    try {
      const project = await projectApi.get(this.projectId);
      if (project?._id === this.projectId) this.project = project;
    } catch {
      /* nächstes Ereignis holt es */
    }
  }

  /**
   * Sichtbarer Bestand, der zur Hälfte oder mehr auf der Zone steht (Nutzer 28.11.2026: an der Leipziger Str. 1 muss er vor dem
   * Block weg). Anteil über ein Raster von höchstens 1 m; Ergebnis nach Grundfläche absteigend.
   */
  existingOnZone(zone: PlotraObject): { id: number; height: number; area: number }[] {
    if (!this.referencePoint[0] || zone.type !== 'zone') return [];
    const ring = transformPoints(footprintPolygon(zone.footprint), zone.transformation);
    if (ring.length < 3) return [];
    const zx = ring.map((p) => p.x);
    const zy = ring.map((p) => p.y);
    const groups = new Map<string, { polys: Point2[][]; height: number }>();
    for (const c of normalizeContextBuildings(this.contextBuildings.entities, this.referencePoint)) {
      if (c.hidden || c.polygon.length < 3 || !c.buildingId) continue;
      const g = groups.get(c.buildingId) ?? { polys: [], height: 0 };
      g.polys.push(c.polygon);
      g.height = Math.max(g.height, c.height);
      groups.set(c.buildingId, g);
    }
    const out: { id: number; height: number; area: number }[] = [];
    for (const [bid, g] of groups) {
      const pts = g.polys.flat();
      const xs = pts.map((p) => p.x);
      const ys = pts.map((p) => p.y);
      const [x0, x1, y0, y1] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
      if (x1 < Math.min(...zx) || x0 > Math.max(...zx) || y1 < Math.min(...zy) || y0 > Math.max(...zy)) continue;
      const step = Math.max(0.5, Math.min(1, Math.sqrt(((x1 - x0) * (y1 - y0)) / 400)));
      let n = 0;
      let k = 0;
      for (let x = x0 + step / 2; x < x1; x += step)
        for (let y = y0 + step / 2; y < y1; y += step) {
          const q = { x, y };
          if (!g.polys.some((poly) => pointInPolygon(q, poly))) continue;
          n++;
          if (pointInPolygon(q, ring)) k++;
        }
      if (n && k / n >= 0.5 && Number.isFinite(Number(bid))) out.push({ id: Number(bid), height: Math.round(g.height * 10) / 10, area: Math.round(n * step * step) });
    }
    return out.sort((a, b) => b.area - a.area);
  }

  /** Kontextgebäude neu holen (Bestand vom Assistenten abgerissen): sonst überschriebe das nächste Speichern der Liste den Abriss */
  async reloadContextBuildings() {
    try {
      const ctx: any = await projectApi.context(this.projectId);
      const raw = ctx?.context?.buildings ?? ctx?.contextBuildings ?? [];
      if (Array.isArray(raw) && raw.length) this.contextBuildings.load(raw);
    } catch {
      /* nächstes Laden holt es */
    }
  }

  applyEvaluation(evaluation: Evaluation) {
    this.evaluation = evaluation;
    this.generatorTargets = parseGeneratorTargets(evaluation.generatorTargets);
    this.objects = Array.isArray(evaluation.plotraObjects) ? evaluation.plotraObjects : [];
    this.undoStack = [];
    this.redoStack = [];
    this.syncUndoFlags();
    this.selectedId = null;
    this.complexSelectionId = null;
    this.outlineEdit = null;
    this.deleteAsk = null;
    this.saveState = 'saved';
    void this.hydrateMeshes();
    if (!this.readOnly) warmupLocalEngine();
    void this.migrateGeneratorTargets();
  }

  // ---------------- Generator-Ziele (Arbeitsmodi Stufe 3) ----------------
  /** Ziele je generativer Zone, an der Variante auf dem Server (`evaluation.generatorTargets`) */
  generatorTargets = $state.raw<GeneratorTargets | null>(null);

  private legacyTargets(): LegacyZoneInputs[] {
    const v = storage.get<unknown>('buildableAreasInputs', []);
    return Array.isArray(v) ? (v as LegacyZoneInputs[]) : [];
  }

  /** Eingaben einer Zone: gespeichert (Server, sonst alter Browserwert) oder die Voreinstellung des Arbeitsmodus (neue Generierung) */
  generatorInputsFor(zoneId: string, profile?: string | null) {
    return restoreGeneratorInputs(zoneId, { server: this.generatorTargets, legacy: this.legacyTargets(), mode: this.project?.effectiveMode, profile });
  }

  /** Ziele aller Zonen für Kennzahlen und Bericht (siteTargets): Server; alte Browserwerte nur, solange der Server keine hat */
  get savedZoneInputs() {
    return savedZoneInputs(this.generatorTargets, this.legacyTargets(), this.evaluationId);
  }

  /** Ziele einer Zone speichern (Server; der Browserwert wird für Teile mitgeschrieben, die ihn noch lesen) */
  async saveGeneratorTargets(zoneId: string, inputs: GenerateOnParcelInputs, preset?: string) {
    storage.set('buildableAreasInputs', [{ inputs, parcelId: zoneId, evaluationId: this.evaluationId }, ...this.legacyTargets().filter((e) => e?.parcelId !== zoneId)].slice(0, 100));
    const prev = this.generatorTargets;
    this.generatorTargets = { ...(prev?.use ? { use: prev.use } : {}), zones: { ...(prev?.zones ?? {}), [zoneId]: { inputs, ...(preset ? { preset } : {}), updatedAt: new Date().toISOString() } } };
    if (this.readOnly || this.shareToken) return;
    try {
      const res = await evaluationApi.saveGeneratorTargets(this.evaluationId, { zoneId, inputs: inputs as unknown as Record<string, unknown>, ...(preset ? { preset } : {}) });
      this.generatorTargets = parseGeneratorTargets(res?.generatorTargets) ?? this.generatorTargets;
    } catch (e) {
      console.warn('[generator] Ziele nicht gespeichert', e);
    }
  }

  // ---------------- Nutzung je Geschoss (Dok. 121 §5a, N0b) ----------------
  /** gewählte Geschosse (Klick auf ein gewähltes Gebäude im Farbmodus Nutzung); gilt nur, solange das Gebäude gewählt ist */
  floorSelection = $state.raw<FloorSelection | null>(null);
  /** Nutzungsmenü der Auswahlleiste offen (Taste N) */
  useMenuOpen = $state(false);
  /** gewählte Geschosse des gewählten Gebäudes, sonst null */
  get selectedFloors(): FloorSelection | null {
    const f = this.floorSelection;
    return f && f.buildingId === this.selectedId ? f : null;
  }

  /**
   * Nutzung zuweisen (Planbefehl setFloorUse): Geschosse `floors` (null = alle) des Abschnitts `blockIndex` (null = alle).
   * Detaillierte Gebäude werden neu geteilt (Geschosse ohne Wohnungen als eine Fläche), einfache und Volumen direkt geändert.
   * Ein Undo-Schritt je Zuweisung.
   */
  async setFloorUse(buildingId: string, blockIndex: number | null, floors: number[] | null, use: string): Promise<boolean> {
    const o = this.objects.find((x) => x.id === buildingId);
    if (!o || o.type !== 'building' || o.properties?.isLocked || this.readOnly) return false;
    const b = deepClone($state.snapshot(o) as BuildingObject);
    if (!applyFloorUse(b, blockIndex, floors, use)) return false;
    if (b.detailing.type === 'detailed') return this.regenerateBuilding(b, { changedParameter: 'floors' });
    this.update(buildingId, () => b);
    return true;
  }

  /**
   * Hauptnutzung eines Gebäudes setzen (Dok. 132 §4): alle Obergeschosse aller Abschnitte; das EG folgt, wenn es die bisherige
   * Hauptnutzung hatte (sonst bleibt z. B. Gewerbe im EG). Geschosshöhen nach dem Profil der neuen Nutzung (Wohnen behält die
   * Höhen). Detaillierte Gebäude werden neu geteilt – mit dem Kern der neuen Nutzung in allen Geschossen gleich.
   */
  async setMainUse(buildingId: string, use: string): Promise<boolean> {
    const o = this.objects.find((x) => x.id === buildingId);
    if (!o || o.type !== 'building' || o.properties?.isLocked || this.readOnly) return false;
    const b = deepClone($state.snapshot(o) as BuildingObject);
    const prev = mainUseOf(b);
    if (prev === use) return false;
    const eg = groundUseOf(b);
    const slots = floorSlots(b);
    const single = !slots.some((x) => x.floor > 0);
    applyFloorUse(b, null, slots.filter((x) => x.floor > 0).map((x) => x.floor).filter((f, i, a) => a.indexOf(f) === i), use);
    if (single || eg === prev) applyFloorUse(b, null, [0], use === 'apartments' && !single ? 'apartments' : use);
    const p = use === 'apartments' ? null : useOf(use);
    if (p) {
      const d = b.detailing;
      if (d.type === 'detailed') d.blocks.forEach((bl) => { bl.floorHeight = p.floorHeight.regular; if (single || eg === prev) bl.firstFloorHeight = p.floorHeight.ground; });
      else if (d.type === 'basic') d.floors = d.floors.map((f, k) => (k > 0 ? { ...f, height: p.floorHeight.regular } : single || eg === prev ? { ...f, height: p.floorHeight.ground } : f));
    }
    if (b.detailing.type === 'detailed') return this.regenerateBuilding(b, { changedParameter: 'floors' });
    this.update(buildingId, () => b);
    return true;
  }

  /** Volumen auf dem Dach (Dok. 121 §14.4): Zeichenmodus, gezeichnet in Viewport.svelte */
  roofDraw = $state<{ buildingId: string; blockIndex: number | null; floors: number; use: string } | null>(null);

  /** Zeichnen auf dem Dach starten: Abschnitt (sonst der höchste), Nutzung des obersten Geschosses, zwei Geschosse */
  startRoofDraw(buildingId: string, blockIndex: number | null = null) {
    const o = this.objects.find((x) => x.id === buildingId);
    if (!o || o.type !== 'building' || o.properties?.isLocked || this.readOnly) return;
    const d = (o as BuildingObject).detailing;
    let bi: number | null = null;
    let use = 'apartments';
    if (d.type === 'detailed') {
      bi = blockIndex ?? d.blocks.reduce((m, bl, i) => (bl.numberOfFloors > (d.blocks[m]?.numberOfFloors ?? -1) ? i : m), 0);
      const bl = d.blocks[bi];
      use = bl?.floorFunctionIds?.[bl.numberOfFloors - 1] ?? bl?.floorFunctionIds?.[bl.floorFunctionIds.length - 1] ?? 'apartments';
    } else if (d.type === 'basic') use = d.floors[d.floors.length - 1]?.functionId ?? 'apartments';
    else return;
    this.useMenuOpen = false;
    this.roofDraw = { buildingId, blockIndex: bi, floors: 2, use };
  }

  /** aufgesetztes Volumen anlegen (Planbefehl addRoofVolume); ein Undo-Schritt. Rückgabe: Grund bei Fehlschlag */
  async addRoofVolume(buildingId: string, blockIndex: number | null, drawn: Point2[], floors: number, use: string): Promise<RoofVolumeResult> {
    const o = this.objects.find((x) => x.id === buildingId);
    if (!o || o.type !== 'building' || o.properties?.isLocked || this.readOnly) return { ok: false, reason: 'outside' };
    const b = deepClone($state.snapshot(o) as BuildingObject);
    const r = applyRoofVolume(b, blockIndex, drawn, floors, use);
    if (!r.ok) return r;
    if (b.detailing.type === 'detailed') await this.regenerateBuilding(b, { changedParameter: 'floors' });
    else this.update(buildingId, () => b);
    return r;
  }

  /** Hauptnutzung der Variante (Dok. 121 §5): fehlt = noch nicht gefragt (Wohnen) */
  get scenarioUse(): string | undefined {
    return this.generatorTargets?.use;
  }

  /** Hauptnutzung der Variante setzen (Szenario-Knopf, Zeile „Was soll entstehen?“, Planbefehl setScenarioUse) */
  async setScenarioUse(use: string | null) {
    const prev = this.generatorTargets;
    this.generatorTargets = { zones: prev?.zones ?? {}, ...(use ? { use } : {}) };
    if (this.readOnly || this.shareToken) return;
    try {
      const res = await evaluationApi.saveGeneratorTargets(this.evaluationId, { use });
      this.generatorTargets = parseGeneratorTargets(res?.generatorTargets) ?? this.generatorTargets;
    } catch (e) {
      console.warn('[nutzung] Hauptnutzung nicht gespeichert', e);
    }
  }

  /** einmalige Übernahme der alten Browserwerte dieser Variante auf den Server */
  private async migrateGeneratorTargets() {
    if (this.readOnly || this.shareToken || !this.evaluationId) return;
    const zoneIds = this.objects.filter((o) => o.type === 'zone' && o.properties.type === 'generative-zone').map((o) => o.id);
    const todo = legacyToMigrate(this.generatorTargets, this.legacyTargets(), this.evaluationId, zoneIds);
    if (!Object.keys(todo).length) return;
    const evaluationId = this.evaluationId;
    try {
      const res = await evaluationApi.saveGeneratorTargets(evaluationId, { zones: todo as Record<string, { inputs: Record<string, unknown> }> });
      if (evaluationId === this.evaluationId) this.generatorTargets = parseGeneratorTargets(res?.generatorTargets) ?? this.generatorTargets;
    } catch (e) {
      console.warn('[generator] Übernahme der Browser-Ziele fehlgeschlagen', e);
    }
  }

  async reloadEvaluation(reason?: 'save-conflict' | 'remote') {
    try {
      const ev = await evaluationApi.get(this.evaluationId);
      this.applyEvaluation(ev);
      // Rangliste nach einer Änderung des Assistenten: Zahlen der gewählten Anordnung aus dem gespeicherten Entwurf
      if (this.genAlternatives) this.syncChosenFigures(this.genAlternatives.zoneId);
      if (reason === 'save-conflict') toast('warning', t('Scenario updated elsewhere'), t('Your change was replaced by a newer save'));
      else if (reason === 'remote') toast('info', t('Scenario updated elsewhere'), t('The latest version has been loaded.'));
    } catch (e) {
      notify.error(tServer((e as Error).message));
    }
  }

  /** Detaillierte Gebäude ohne meshDatas (vom Server beim Speichern entfernt) im Hintergrund neu berechnen lassen. */
  async hydrateMeshes() {
    if (this.readOnly) return;
    const missing = this.objects.filter(
      (o): o is BuildingObject => o.type === 'building' && o.detailing.type === 'detailed' && !o.detailing.meshDatas?.length && o.footprint.type === 'polyline'
    );
    const queue = [...missing];
    const worker = async () => {
      for (let b = queue.shift(); b; b = queue.shift()) {
        try {
          const res = await computeApi.regenerateBuilding({
            projectId: this.projectId,
            building: b,
            blockPlanGenerationParamsList: this.gableParams(b),
            userProjectDefaults: this.globalInputs,
            options: { targetUnitDistribution: b.targets?.targetUnitDistribution }
          });
          const nb = res.plotraObjects?.find((o) => o.type === 'building') as BuildingObject | undefined;
          if (nb && nb.detailing.type === 'detailed' && nb.detailing.meshDatas?.length) {
            const id = b.id;
            this.objects = this.objects.map((o) =>
              o.id === id && o.type === 'building' && o.detailing.type === 'detailed'
                ? // Volumen frisch aus der Teilung: kein Grundriss ist übernommen – auch nicht, wenn ein älterer Stand den Schlüssel gespeichert hat
                  ({ ...o, detailing: { ...o.detailing, blocks: o.detailing.blocks.map(({ floorplanKey: _k, staffelPlanKey: _s, ...bl }) => bl), meshDatas: (nb.detailing as any).meshDatas, lineDatas: (nb.detailing as any).lineDatas } } as PlotraObject)
                : o
            );
          }
        } catch {
          /* Näherung bleibt */
        }
      }
    };
    await Promise.all([worker(), worker(), worker()]);
  }

  // ---------------- Änderungen, Undo/Redo ----------------
  private syncUndoFlags() {
    this.canUndo = this.undoStack.length > 0;
    this.canRedo = this.redoStack.length > 0;
  }

  /** Objektliste ersetzen; record=true legt Undo-Schritt an und triggert Autosave. */
  commit(next: PlotraObject[], opts: { record?: boolean; save?: boolean } = {}) {
    if (this.readOnly) return;
    if (opts.record !== false) {
      this.undoStack.push(this.objects);
      if (this.undoStack.length > UNDO_LIMIT) this.undoStack.shift();
      this.redoStack = [];
      this.syncUndoFlags();
    }
    this.objects = next;
    if (opts.save !== false) this.scheduleSave();
  }

  update(id: string, fn: (o: PlotraObject) => PlotraObject, opts: { record?: boolean; save?: boolean } = {}) {
    this.commit(
      this.objects.map((o) => (o.id === id ? fn(deepClone(o)) : o)),
      opts
    );
  }

  add(objs: PlotraObject[]) {
    if (this.objects.length + objs.length > 1000) {
      notify.error(t('A scenario can contain at most 1000 objects.'));
      return;
    }
    this.commit([...this.objects, ...objs]);
  }

  remove(id: string) {
    const o = this.objects.find((x) => x.id === id);
    if (!o || o.properties?.isLocked) return;
    // mit dem letzten Gebäude auf einer Tiefgarage geht die Garage mit (Nutzer 14.12.2026) – derselbe Undo-Schritt
    const ids = new Set([id, ...orphanedGarages(this.objects, new Set([id]))]);
    this.commit(this.objects.filter((x) => !ids.has(x.id)));
    if (this.selectedId && ids.has(this.selectedId)) this.selectedId = null;
  }

  // ---------------- Gebäudeverbund (Dok. 69) ----------------
  /** ganzen Verbund des Gebäudes `id` auswählen (das Gebäude bleibt das gewählte Teil); false ohne Verbund */
  selectComplex(id: string | null = this.selectedId): boolean {
    const parts = complexPartsOf(this.objects, id);
    if (!id || !parts.length) return false;
    this.selectedId = id;
    this.complexSelectionId = complexIdOf(parts[0]);
    return true;
  }
  /** zurück zur Auswahl des einen Teils */
  selectPartOnly() {
    this.complexSelectionId = null;
  }

  /** Objekte, auf die Verschieben/Drehen der Auswahl wirkt: alle Teile des gewählten Verbunds bzw. das gewählte Objekt */
  get transformIds(): string[] {
    if (this.selectedComplex.length) return this.selectedComplex.map((p) => p.id);
    return this.selectedId ? [this.selectedId] : [];
  }

  /** Auswahl (ganzer Verbund bzw. ein Objekt) um (dx, dy) verschieben – ein Undo-Schritt */
  moveSelection(dx: number, dy: number) {
    const ids = this.transformIds;
    if (!ids.length || this.selectionLocked || (Math.abs(dx) < 1e-9 && Math.abs(dy) < 1e-9)) return;
    this.commit(moveObjects(this.objects, ids, dx, dy));
  }

  /** Auswahl (ganzer Verbund bzw. ein Objekt) um `pivot` drehen – alle Teile gemeinsam, ein Undo-Schritt */
  rotateSelection(pivot: Point2, deg: number) {
    const ids = this.transformIds;
    if (!ids.length || this.selectionLocked || Math.abs(deg) < 1e-9) return;
    this.commit(rotateObjects(this.objects, ids, pivot, deg));
  }

  /** alle (nicht gesperrten) Teile des Verbunds löschen – ein Undo-Schritt */
  removeComplex(cid: string) {
    const ids = new Set(partsOfComplex(this.objects, cid).filter((p) => !p.properties?.isLocked).map((p) => p.id));
    if (!ids.size) return;
    for (const g of orphanedGarages(this.objects, ids)) ids.add(g);
    this.commit(this.objects.filter((o) => !ids.has(o.id)));
    if (this.selectedId && ids.has(this.selectedId)) this.selectedId = null;
    this.complexSelectionId = null;
    if (this.outlineEdit && ids.has(this.outlineEdit.id)) this.outlineEdit = null;
  }

  /**
   * Löschen aus Werkzeugleiste und Entf-Taste: ein ganz gewählter Verbund wird ganz gelöscht; ein einzelnes Teil eines
   * Verbunds fragt zuerst nach (deleteAsk → ComplexDeleteDialog); alles andere wie remove().
   */
  requestRemove(id: string) {
    const o = this.objects.find((x) => x.id === id);
    if (!o || o.properties?.isLocked || this.readOnly) return;
    if (this.selectedComplex.some((p) => p.id === id)) {
      this.removeComplex(this.complexSelectionId!);
      return;
    }
    const parts = complexPartsOf(this.objects, id);
    if (parts.length > 1) {
      this.deleteAsk = { id, complexId: complexIdOf(o)!, parts: parts.length };
      return;
    }
    if (this.outlineEdit?.id === id) this.outlineEdit = null;
    this.remove(id);
  }
  /** Antwort auf die Rückfrage: 'all' = ganzer Verbund, 'part' = nur dieses Teil, sonst abbrechen */
  answerDelete(choice: 'all' | 'part' | 'cancel') {
    const ask = this.deleteAsk;
    this.deleteAsk = null;
    if (!ask || choice === 'cancel') return;
    if (choice === 'all') this.removeComplex(ask.complexId);
    else this.remove(ask.id);
  }

  /**
   * „Umriss des Verbunds bearbeiten“: die Teile zu einem Polygon-Gebäude vereinigen, dessen Ecken der Nutzer zieht.
   * finishComplexOutline() zerlegt es über regenerateBuilding (Engine, Zerlegungszweig) neu; die ganze Bearbeitung ist danach
   * ein Undo-Schritt. false, wenn die Teile kein zusammenhängendes Polygon ergeben (Meldung).
   */
  startComplexOutline(id: string | null = this.selectedId): boolean {
    if (this.readOnly || this.outlineEdit) return false;
    const parts = complexPartsOf(this.objects, id);
    if (parts.length < 2) return false;
    if (parts.some((p) => p.properties?.isLocked)) {
      notify.info(t('Unlock all parts of the building complex to edit its outline.'));
      return false;
    }
    const m = mergeComplex(parts);
    if (!m.ok) {
      notify.error(
        m.reason === 'hole'
          ? t('The parts enclose a courtyard; such an outline cannot be edited as one polygon.')
          : t('The parts of this building complex do not form one connected outline.')
      );
      return false;
    }
    const before = this.objects;
    this.commit(replaceParts(this.objects, parts, m.building));
    this.outlineEdit = { id: m.building.id, complexId: complexIdOf(m.building)!, before };
    this.complexSelectionId = null;
    this.transformMode = 'none';
    this.selectedId = m.building.id;
    return true;
  }

  // ---------------- Baukörper verschmelzen (Nutzer 30.11.2026, mergeBuildings.ts) ----------------
  /** offene Rückfrage nach einer Bearbeitung: bearbeitetes Gebäude berührt `otherId` (null: es schließt sich selbst zum Ring) */
  /** all: Anzahl der Baukörper, wenn das Gebäude mehrere andere überlappt bzw. berührt (alle zu einem verschmelzen, Nutzer 11.12.2026) */
  mergeAsk = $state.raw<{ id: string; otherId: string | null; name: string; kind: MergePlan['kind']; closed: boolean; all?: number } | null>(null);

  /** Verschmelzen von `id` mit dem berührten Gebäude planen (erstes, das sich verbinden lässt); null = nichts zu tun */
  private mergePlanFor(id: string, otherId?: string | null): { plan: MergePlan; other: BuildingObject | null } | null {
    const a = this.objects.find((o) => o.id === id);
    if (!a || a.type !== 'building' || a.properties?.isLocked) return null;
    if (otherId === null) {
      const self = planSelfClose(a);
      return self ? { plan: self, other: null } : null;
    }
    const others = touchingBuildings(this.objects, id).filter((b) => otherId === undefined || b.id === otherId);
    for (const b of others) {
      const plan = planMerge(a, b);
      if (plan.kind !== 'none') return { plan, other: b };
      // Vereinigung mit Hof (Riegel schließt eine U-Form): Verbund aus zwei hoffreien Teilen
      if (plan.reason === 'hole') {
        const cut = planMergeAll([a, b]);
        if (cut.kind !== 'none') return { plan: cut, other: b };
      }
    }
    if (otherId === undefined) {
      const self = planSelfClose(a);
      if (self) return { plan: self, other: null };
    }
    return null;
  }

  /**
   * Nach einer Bearbeitung (Ecke, Länge, Verschieben, Drehen): berührt das Gebäude ein anderes, fragt eine Leiste in der Szene, ob
   * beide eins werden sollen. Nicht verbindbare Berührungen (Hof ohne Linienform, zu spitzer Stoß) melden sich einmal.
   */
  offerMerge(id: string | null) {
    if (!id || this.readOnly || this.outlineEdit) return;
    // mehrere Baukörper übereinander: alle zu einem
    const cluster = mergeCluster(this.objects, id);
    if (cluster.length >= 3 && planMergeAll(cluster).kind !== 'none') {
      this.mergeAsk = { id, otherId: null, name: '', kind: 'union', closed: false, all: cluster.length };
      return;
    }
    const found = this.mergePlanFor(id);
    if (found) {
      this.mergeAsk = { id, otherId: found.other?.id ?? null, name: found.other ? objectLabel(found.other) : '', kind: found.plan.kind, closed: !!found.plan.closed };
      return;
    }
    this.mergeAsk = null;
    const a = this.objects.find((o) => o.id === id);
    const b = touchingBuildings(this.objects, id)[0];
    if (a?.type === 'building' && b) {
      const why = planMerge(a, b);
      if (why.kind === 'none' && (why.reason === 'hole' || why.reason === 'angle'))
        notify.info(why.reason === 'hole' ? t('These buildings would enclose a courtyard that cannot be formed from their outlines; they stay separate.') : t('These buildings meet at too sharp an angle to be joined; they stay separate.'));
    }
  }

  /** verbindbares Nachbargebäude des gewählten (für den Knopf „Verbinden“ in den Eigenschaften) */
  get mergeCandidate(): { otherId: string | null; name: string } | null {
    const id = this.selectedId;
    if (!id || this.readOnly || this.outlineEdit) return null;
    const found = this.mergePlanFor(id);
    return found ? { otherId: found.other?.id ?? null, name: found.other ? objectLabel(found.other) : '' } : null;
  }

  /**
   * Neu gezeichnete Gebäude bekommen gleich Grundrisse (Nutzer 11.12.2026): nach der Wohnungsteilung startet die Berechnung wie
   * „Grundrisse berechnen“ (Kosten je Gebäude). Wartet eine Rückfrage zum Verschmelzen, erst nach der Antwort – dann für das Ergebnis.
   * Ohne Tarif mit Grundrissen, im Nur-Lesen oder ohne Wohnungsteilung passiert nichts.
   */
  private freshDrawn = new Set<string>();
  markFreshDrawn(id: string) {
    this.freshDrawn.add(id);
  }
  /** Grundrisse für frisch gezeichnete Gebäude unter `ids` starten (die übrigen ids bleiben unberührt) */
  async planFresh(ids: string[], force = false) {
    const todo = ids.filter((id) => force || this.freshDrawn.has(id));
    for (const id of ids) this.freshDrawn.delete(id);
    if (this.readOnly || !todo.length || !get(floorPlansAllowed)) return;
    // erst mit dem Landesrecht des Standorts rechnen (sonst Musterbauordnung: der Plan galt nach dem Neuladen als veraltet – 11.12.2026)
    for (let i = 0; i < 50 && (detailedPlans.detecting || detailedPlans.law === null); i++) await new Promise((r) => setTimeout(r, 200));
    for (const id of todo) {
      if (this.mergeAsk?.id === id) {
        this.freshDrawn.add(id);
        continue;
      }
      const b = this.objects.find((o) => o.id === id);
      if (!b || b.type !== 'building' || !hasPlanDivision(b) || detailedPlans.running(b.id) || detailedPlans.isCurrent(b)) continue;
      void detailedPlans.start(this.projectId, b, 'normal', scenarioPrismsBody(this.objects, b.id), {
        adopt: (nb) => this.update(b.id, () => nb),
        current: () => this.objects.find((o) => o.id === b.id) as BuildingObject | undefined,
        userProjectDefaults: this.globalInputs
      });
    }
  }

  /** gewähltes Gebäude überlappt bzw. berührt mehrere andere: alle zu einem verschmelzen (Knopf in den Auswahlaktionen) */
  get mergeAllCandidate(): { n: number } | null {
    const id = this.selectedId;
    if (!id || this.readOnly || this.outlineEdit) return null;
    const c = mergeCluster(this.objects, id);
    return c.length >= 3 ? { n: c.length } : null;
  }

  async answerMerge(yes: boolean) {
    const ask = this.mergeAsk;
    this.mergeAsk = null;
    if (yes && ask) await (ask.all ? this.mergeAll(ask.id) : this.mergeWith(ask.id, ask.otherId));
    // getrennt gelassen (oder Verschmelzen misslungen): das frisch gezeichnete Gebäude bekommt jetzt seine Grundrisse
    if (ask && this.freshDrawn.has(ask.id)) void this.planFresh([ask.id]);
  }

  /** `id` mit allen Baukörpern verschmelzen, die es (auch über andere) überlappen oder berühren – ein Undo-Schritt */
  async mergeAll(id: string): Promise<boolean> {
    if (this.readOnly) return false;
    const parts = mergeCluster(this.objects, id);
    const plan = planMergeAll(parts);
    if (plan.kind === 'none') {
      notify.info(plan.reason === 'hole' ? t('These buildings would enclose a courtyard that cannot be formed from their outlines; they stay separate.') : t('These buildings cannot be merged into one.'));
      return false;
    }
    return this.applyMergePlan(plan, id);
  }

  /**
   * `id` mit `otherId` verschmelzen (Plan neu gegen den aktuellen Stand) und die Ergebnisse neu teilen – ein Undo-Schritt.
   * Linie: ein Liniengebäude (Ring); Stoß: Verbund mit Fugen; sonst ein Polygon-Gebäude, das die Engine teilt oder zerlegt.
   */
  async mergeWith(id: string, otherId: string | null): Promise<boolean> {
    if (this.readOnly) return false;
    const found = this.mergePlanFor(id, otherId);
    if (!found) return false;
    return this.applyMergePlan(found.plan, id);
  }

  private async applyMergePlan(plan: MergePlan, id: string): Promise<boolean> {
    const before = this.objects;
    const upd = new Map(plan.update.map((b) => [b.id, b]));
    const rm = new Set(plan.removeIds);
    this.commit(this.objects.filter((o) => !rm.has(o.id)).map((o) => upd.get(o.id) ?? o));
    for (const u of plan.update) {
      const cur = this.objects.find((o) => o.id === u.id) as BuildingObject | undefined;
      if (!cur) continue;
      if (cur.detailing.type === 'detailed')
        await this.regenerateBuilding(cur, { changedParameter: 'reference_line', editedFootprint: cur.footprint, targetUnitDistribution: cur.targets?.targetUnitDistribution }, { quiet: true });
      else await this.divideDrawn(cur);
    }
    this.squashSince(before, true);
    this.selectedId = plan.update[0]?.id ?? id;
    // ein frisch gezeichnetes Gebäude ging im Ergebnis auf: Grundrisse für das verschmolzene Gebäude
    if ([...plan.update.map((b) => b.id), ...plan.removeIds, id].some((x) => this.freshDrawn.has(x))) {
      for (const x of plan.removeIds) this.freshDrawn.delete(x);
      void this.planFresh(plan.update.map((b) => b.id), true);
    }
    notify.success(plan.kind === 'joint' ? t('The buildings were joined into a building complex.') : plan.closed ? t('The building was closed into a ring.') : t('The buildings were joined into one.'));
    return true;
  }

  /** Undo-Einträge seit dem Vereinigen zu einem zusammenfassen (keep = Eintrag `before` bleibt, sonst entfällt auch er) */
  private squashSince(before: PlotraObject[], keep: boolean) {
    const i = this.undoStack.lastIndexOf(before);
    if (i < 0) return;
    this.undoStack = this.undoStack.slice(0, keep ? i + 1 : i);
    this.redoStack = [];
    this.syncUndoFlags();
  }

  /** bearbeiteten Umriss neu zerlegen (Engine) und die Bearbeitung beenden; bei Fehlern bleibt sie offen */
  async finishComplexOutline(): Promise<boolean> {
    const e = this.outlineEdit;
    const b = e ? (this.objects.find((o) => o.id === e.id) as BuildingObject | undefined) : undefined;
    if (!e || !b) {
      this.outlineEdit = null;
      return false;
    }
    const ok = await this.regenerateBuilding(b, { changedParameter: 'reference_line', editedFootprint: b.footprint });
    if (!ok) return false;
    this.squashSince(e.before, true);
    this.outlineEdit = null;
    // die neuen Teile bleiben gemeinsam ausgewählt
    if (!this.selectComplex(e.id)) this.complexSelectionId = null;
    return true;
  }

  /** Bearbeitung des Umrisses verwerfen: die Teile wie vorher, ohne Undo-Eintrag */
  cancelComplexOutline() {
    const e = this.outlineEdit;
    if (!e) return;
    this.outlineEdit = null;
    this.squashSince(e.before, false);
    this.objects = e.before;
    this.scheduleSave();
    if (this.objects.some((o) => o.id === e.id)) this.selectComplex(e.id);
  }

  /** Record a command (already executed) in the shared undo history. */
  /**
   * Gezeichnetes Gebäude in ein Umgebungsgebäude umwandeln (Nutzer 03.12.2026): Baukörper als Teile eines selbst angelegten
   * Umgebungsgebäudes (buildingToContext), das Gebäude verlässt die Planung. Ein Rückgängig-Schritt für beides.
   */
  convertToContext(id: string): boolean {
    if (this.readOnly) return false;
    const b = this.objects.find((o) => o.id === id && o.type === 'building') as BuildingObject | undefined;
    if (!b) return false;
    const entity = buildingToContext(b, this.referencePoint, this.contextBuildings.nextUserId());
    if (!entity) return false;
    const before = this.objects;
    const after = before.filter((o) => o.id !== id);
    const apply = (objs: PlotraObject[], add: boolean) => {
      this.objects = objs;
      if (add) this.contextBuildings.insertQuiet(entity);
      else this.contextBuildings.removeQuiet(entity.mapboxBuildingId);
      this.scheduleSave();
    };
    apply(after, true);
    if (this.selectedId === id) this.selectedId = null;
    this.showContext = true;
    this.contextBuildings.select(entity.mapboxBuildingId);
    this.recordCommand({ title: t('Convert to context building'), redo: () => apply(after, true), undo: () => apply(before, false) });
    return true;
  }

  recordCommand(cmd: Command) {
    if (this.readOnly) return;
    this.undoStack.push(cmd);
    if (this.undoStack.length > UNDO_LIMIT) this.undoStack.shift();
    this.redoStack = [];
    this.syncUndoFlags();
  }

  undo() {
    const prev = this.undoStack.pop();
    if (!prev) return;
    if (!Array.isArray(prev)) {
      prev.undo();
      this.redoStack.push(prev);
      this.syncUndoFlags();
      return;
    }
    this.redoStack.push(this.objects);
    this.objects = prev;
    // Undo über das Vereinigen hinaus beendet die Bearbeitung des Verbund-Umrisses
    if (this.outlineEdit && !this.undoStack.includes(this.outlineEdit.before)) this.outlineEdit = null;
    this.syncUndoFlags();
    this.scheduleSave();
  }
  redo() {
    const next = this.redoStack.pop();
    if (!next) return;
    if (!Array.isArray(next)) {
      next.redo();
      this.undoStack.push(next);
      this.syncUndoFlags();
      return;
    }
    this.undoStack.push(this.objects);
    this.objects = next;
    this.syncUndoFlags();
    this.scheduleSave();
  }

  // ---------------- Autosave ----------------
  scheduleSave() {
    if (this.readOnly) return;
    this.saveState = 'dirty';
    clearTimeout(this.saveTimer);
    this.saveTimer = setTimeout(() => void this.flush(), 1000);
  }

  saveBody(extra: Record<string, unknown> = {}) {
    return {
      plotraObjects: persistable(this.objects),
      globalInputs: this.globalInputs,
      expectedChecksum: this.evaluation?.checksum,
      statistics: { areas: this.stats.areas, ratios: this.stats.ratios, quantities: this.stats.quantities, buildings: this.stats.buildings, statisticsZones: this.stats.statisticsZones },
      ...extra
    };
  }

  /**
   * Kennzahlen nachtragen, ohne dass sich Objekte geändert haben (bearbeitete Stellplätze im UG-Grundriss): der Server legt sie bei
   * gleicher Prüfsumme ohne Credits ab, damit Übersicht und Vergleich anderer Varianten sie zeigen
   */
  async saveStatistics(): Promise<void> {
    if (this.readOnly || this.saving || this.saveState === 'dirty' || !this.evaluation) return;
    void this.stats;
    if (garagesRunning()) await garagesIdle();
    const body = this.saveBody();
    try {
      await evaluationApi.save(this.evaluationId, body);
      if (this.evaluation) this.evaluation = { ...this.evaluation, statisticsRaw: body.statistics } as typeof this.evaluation;
    } catch {
      /* beim nächsten Speichern */
    }
  }

  async flush(): Promise<void> {
    if (this.readOnly) return;
    clearTimeout(this.saveTimer);
    if (this.saving) {
      this.pendingAfterSave = true;
      return;
    }
    if (typeof navigator !== 'undefined' && !navigator.onLine) {
      this.saveState = 'offline';
      return;
    }
    this.saving = true;
    this.saveState = 'saving';
    // Kennzahlen erst mit fertig geplanten Tiefgaragen speichern (Garagen rechnen im Hintergrund, garageJobs.svelte.ts): Statistik
    // lesen stößt fehlende Garagen an, dann auf sie warten
    for (let i = 0; i < 3; i++) {
      void this.stats;
      if (!garagesRunning()) break;
      await garagesIdle();
    }
    const body = this.saveBody();
    try {
      const res = await evaluationApi.save(this.evaluationId, body);
      if (this.evaluation) this.evaluation = { ...this.evaluation, checksum: res?.checksum ?? this.evaluation.checksum, statistics: res?.statistics, updatedAt: res?.updatedAt };
      spendCredits(1);
      this.saveState = this.pendingAfterSave ? 'dirty' : 'saved';
      this.lastError = null;
    } catch (e) {
      const err = e as ApiError;
      if (err.status === 409) {
        this.saving = false;
        this.pendingAfterSave = false;
        await this.reloadEvaluation('save-conflict');
        return;
      } else if (err.status === Status.RequiresPlanUpgrade) {
        this.saveState = 'blocked';
        openUpgrade(this.creditTrigger());
      } else if (err.status === 401) {
        storePendingSave(this.evaluationId, body);
        this.saveState = 'failed';
      } else {
        this.saveState = 'failed';
        this.lastError = tServer(err.message);
      }
    } finally {
      this.saving = false;
    }
    if (this.pendingAfterSave) {
      this.pendingAfterSave = false;
      await this.flush();
    }
  }

  creditTrigger() {
    const p = get(planType);
    return p === 'PRO' || p === 'STUDIO' || p === 'ENTERPRISE' ? 'credit_cap_pro' : p === 'TRIAL' ? 'credit_cap_trial' : 'credit_cap_free';
  }

  // ---------------- Szenario-Operationen ----------------
  async rename(name: string): Promise<boolean> {
    const n = name.trim();
    if (!this.evaluation || n === this.evaluation.name) return true;
    if (!n || n.length > 100 || /:\/\/|[<>{}]/.test(n)) {
      notify.error(t('Names can be 1 to 100 characters without special characters.'));
      return false;
    }
    const prev = this.evaluation.name;
    this.evaluation = { ...this.evaluation, name: n };
    try {
      await evaluationApi.rename(this.evaluationId, n);
      return true;
    } catch (e) {
      this.evaluation = { ...this.evaluation, name: prev };
      notify.error(tServer((e as Error).message));
      return false;
    }
  }

  /** weitere Variante: übernimmt Grundstück, generative Zonen (gleiche IDs → gleiche Generator-Eingaben) und Einstellungen */
  async createVariant(): Promise<Evaluation | null> {
    try {
      await this.flush();
      // der Server kopiert den gespeicherten Stand: laufende Speicherung (inkl. Nachzügler) abwarten, höchstens 10 s
      for (let i = 0; i < 100 && (this.saving || this.pendingAfterSave); i++) await new Promise((r) => setTimeout(r, 100));
      return await evaluationApi.create(this.projectId, { fromEvaluationId: this.evaluationId });
    } catch (e) {
      const err = e as ApiError;
      if (err.status === Status.RequiresPlanUpgrade) openUpgrade(this.creditTrigger());
      else notify.error(tServer(err.message));
      return null;
    }
  }

  async duplicate(): Promise<Evaluation | null> {
    try {
      await this.flush();
      const res = await evaluationApi.save(this.evaluationId, { ...this.saveBody(), duplicate: true, expectedChecksum: undefined });
      spendCredits(1);
      return res;
    } catch (e) {
      const err = e as ApiError;
      if (err.status === Status.RequiresPlanUpgrade) openUpgrade(this.creditTrigger());
      else notify.error(tServer(err.message));
      return null;
    }
  }

  // ---------------- Compute ----------------
  /**
   * apply a join of a drawn building with existing ones (see joinBuildings.ts). Buildings with floor plans are
   * re-planned along the joined centreline (corners, ring); one undo step. Without floor plans the volume is joined.
   */
  async applyJoin(j: JoinResult): Promise<boolean> {
    const hostId = j.building.id;
    const swallowed = this.objects.filter((o) => j.removeIds.includes(o.id));
    let joined: BuildingObject = j.building;
    const detailed = joined.detailing.type === 'detailed' || swallowed.some((o) => o.type === 'building' && o.detailing.type === 'detailed');
    if (detailed) {
      this.computing = 'building';
      try {
        const res = await computeApi.regenerateBuilding({
          projectId: this.projectId,
          building: persistable([joined])[0] as BuildingObject,
          blockPlanGenerationParamsList: [],
          userProjectDefaults: this.globalInputs,
          options: { targetUnitDistribution: joined.targets?.targetUnitDistribution, editedFootprint: joined.footprint, changedParameter: 'reference_line' }
        });
        const nb = res.success ? (res.plotraObjects.find((o) => o.type === 'building') as BuildingObject | undefined) : undefined;
        if (nb) joined = { ...nb, id: hostId };
        else {
          // no floor plan possible (too short …): keep the joined volume with the storeys of the host
          const d = joined.detailing as any;
          const n = d.blocks?.length ? Math.max(...d.blocks.map((b: any) => b.numberOfFloors)) : 4;
          joined = { ...joined, detailing: { type: 'basic', floors: basicFloors(n, mainUseOf(joined), groundUseOf(joined)), niaToGfaRatio: 0.8 } };
          notify.info(tServer(res.messages?.[0]?.message) || t('Could not regenerate the building.'));
        }
      } catch (e) {
        const err = e as ApiError;
        if (err.status === Status.RequiresPlanUpgrade) openUpgrade(this.creditTrigger());
        else notify.error(tServer(err.message));
        return false;
      } finally {
        this.computing = null;
      }
    }
    this.commit(this.objects.filter((o) => !j.removeIds.includes(o.id)).map((o) => (o.id === hostId ? joined : o)));
    notify.info(j.closed ? t('The building was closed into a ring.') : t('The new building was joined with the existing one.'));
    // weitergezeichnetes Liniengebäude (L, U, Ring): Grundrisse wie für ein neu gezeichnetes
    void this.planFresh([hostId], true);
    return true;
  }

  /**
   * Live-Grundriss beim Ziehen einer Ecke (Dok. 121 §17, Nutzer 15.12.2026: adaptive schematische Grundrisse wie im Finch-Video): die
   * Browser-Engine teilt den Baukörper mit dem gezogenen Umriss laufend neu – Lichthof, Kerne, Einheiten folgen der Hand. Immer nur
   * eine Rechnung zugleich, danach die neueste Lage; ohne Undo-Schritt und ohne Speichern. liveReshapeEnd stellt den Ausgangsstand her,
   * danach rechnet das Loslassen wie bisher endgültig.
   */
  private live: { before: PlotraObject[]; busy: boolean; next: { b: BuildingObject; fp: BuildingObject['footprint'] } | null; key: string } | null = null;

  /** Gebäude vor Beginn des Live-Ziehens (der Griff rechnet mit dem Ausgangsumriss, nicht mit der Vorschau) */
  liveOriginal(id: string): PlotraObject | undefined {
    return this.live?.before.find((o) => o.id === id);
  }

  liveReshape(b: BuildingObject, fp: BuildingObject['footprint']) {
    if (this.readOnly || b.properties?.isLocked) return;
    // nur, was das Loslassen auch neu teilt: detaillierte Liniengebäude und Ringe, einfache gezeichnete Umrisse (nicht „nur Volumen“)
    const ok = fp.type === 'polyline' ? b.detailing.type === 'detailed' : fp.type === 'polygon' && b.detailing.type === 'basic' && !(b.properties as Record<string, unknown>)?.plainVolume;
    if (!ok) return;
    this.live ??= { before: this.objects, busy: false, next: null, key: '' };
    const key = JSON.stringify(fp);
    if (key === this.live.key) return;
    this.live.key = key;
    this.live.next = { b, fp };
    if (!this.live.busy) void this.liveRun(this.live);
  }

  private async liveRun(L: NonNullable<typeof this.live>) {
    L.busy = true;
    while (this.live === L && L.next) {
      const { b, fp } = L.next;
      L.next = null;
      const cand = { ...b, footprint: fp } as BuildingObject;
      const noiseEnv = noiseEnvironmentOf(environmentData.of(b));
      const r = await previewCompute('regenerateBuilding', {
        projectId: this.projectId,
        building: persistable([cand])[0] as BuildingObject,
        blockPlanGenerationParamsList: this.gableParams(b),
        userProjectDefaults: this.globalInputs,
        options: { targetUnitDistribution: b.targets?.targetUnitDistribution, changedParameter: 'reference_line', editedFootprint: fp },
        ...(noiseEnv ? { environment: noiseEnv } : {})
      }).catch(() => null);
      if (this.live !== L) break;
      const parts = r?.success ? (r.plotraObjects.filter((o) => o.type === 'building') as BuildingObject[]) : [];
      // abgelehnt oder nicht teilbar: der Ausgangsstand bleibt sichtbar, der Umriss zeigt die Lage
      if (!parts.length) { this.objects = L.before; continue; }
      const ids = new Set(parts.slice(1).map((p) => p.id));
      this.objects = L.before.filter((o) => !ids.has(o.id)).flatMap((o) => (o.id === b.id ? [carryOverrides(b, { ...parts[0]!, id: b.id }), ...parts.slice(1)] : [o]));
    }
    L.busy = false;
  }

  liveReshapeEnd() {
    const L = this.live;
    if (!L) return;
    this.live = null;
    this.objects = L.before;
  }

  gableParams(b: BuildingObject) {
    const blocks = b.detailing.type === 'detailed' ? b.detailing.blocks : [];
    return (blocks.length ? blocks : [null]).map((_, i, arr) => ({ buildingId: b.id, blockIndex: i, isStartGable: i === 0, isEndGable: i === arr.length - 1 }));
  }

  async regenerateBuilding(b: BuildingObject, options: Record<string, unknown>, opts: { quiet?: boolean; onRejected?: (res: ComputeResult) => void } = {}): Promise<boolean> {
    this.computing = 'building';
    const before = this.objects;
    const noiseEnv = noiseEnvironmentOf(environmentData.of(b));
    const req = {
      projectId: this.projectId,
      building: persistable([b])[0] as BuildingObject,
      blockPlanGenerationParamsList: this.gableParams(b),
      userProjectDefaults: this.globalInputs,
      options: { targetUnitDistribution: b.targets?.targetUnitDistribution, ...options },
      // Regel UMW-L12: geladene Lärmwerte des Umweltdienstes für die Teilung (Vorschau und Server teilen wie die Grundrisse)
      ...(noiseEnv ? { environment: noiseEnv } : {})
    };
    // sofortige Vorschau im Browser; das Server-Ergebnis ersetzt sie (ohne eigenen Undo-Schritt)
    // Zerlegung (Dok. 69): ein verzweigtes Polygon kommt als mehrere Gebäude eines Verbunds zurück – das erste ersetzt das Original
    const withParts = (objs: PlotraObject[], res: { plotraObjects: PlotraObject[] }): PlotraObject[] | null => {
      const parts = res.plotraObjects.filter((o) => o.type === 'building') as BuildingObject[];
      if (!parts.length) return null;
      const ids = new Set(parts.slice(1).map((p) => p.id));
      return objs.filter((o) => !ids.has(o.id)).flatMap((o) => (o.id === b.id ? [carryOverrides(b, { ...parts[0]!, id: b.id }), ...parts.slice(1)] : [o]));
    };
    const preview = this.startPreview('regenerateBuilding', req, (r) => withParts(before, r));
    try {
      const res = await computeApi.regenerateBuilding(req);
      preview.settle(before, res);
      if (!res.success) {
        if (!opts.quiet) notify.error(tServer(res.messages?.[0]?.message) || t('Could not regenerate the building.'));
        opts.onRejected?.(res);
        return false;
      }
      // eigene Umwelt-Korrekturen je Fassadenseite (Panel „Umwelt“) bleiben bei gleicher Blockzahl erhalten
      const next = withParts(this.objects, res);
      if (next) this.commit(next);
      return true;
    } catch (e) {
      preview.settle(before);
      const err = e as ApiError;
      if (err.status === Status.RequiresPlanUpgrade) openUpgrade(this.creditTrigger());
      else notify.error(tServer(err.message));
      return false;
    } finally {
      this.computing = null;
    }
  }

  /**
   * Gebäude von der Engine neu rechnen lassen, ohne das Ergebnis zu übernehmen (Besonnung verbessern: Teilung nach den Sonnenstunden
   * je Blockseite, Block.sunSides – gleiche Abschnitte, Typologien und Varianten). null, wenn die Rechnung scheitert oder das
   * Gebäude dabei in mehrere Teile zerfiele.
   */
  async previewRegenerate(b: BuildingObject, options: Record<string, unknown> = {}): Promise<BuildingObject | null> {
    const noiseEnv = noiseEnvironmentOf(environmentData.of(b));
    try {
      const res = await computeApi.regenerateBuilding({
        projectId: this.projectId,
        building: persistable([b])[0] as BuildingObject,
        blockPlanGenerationParamsList: this.gableParams(b),
        userProjectDefaults: this.globalInputs,
        options: { targetUnitDistribution: b.targets?.targetUnitDistribution, ...options },
        ...(noiseEnv ? { environment: noiseEnv } : {})
      });
      const parts = res.success ? (res.plotraObjects.filter((o) => o.type === 'building') as BuildingObject[]) : [];
      return parts.length === 1 ? carryOverrides(b, { ...parts[0]!, id: b.id }) : null;
    } catch {
      return null;
    }
  }

  /**
   * Vorschlag von „Besonnung verbessern“ übernehmen: neu geteilte Gebäude einsetzen (sofern sie seit dem Vorschlag unverändert
   * sind), dann die Geschosse absenken – zusammen ein Rückgängig-Schritt. false, wenn eine Neuberechnung scheitert.
   */
  async applySunImprovement(redivided: readonly BuildingObject[], changes: readonly FloorChange[]): Promise<boolean> {
    if (this.readOnly || (!redivided.length && !changes.length)) return false;
    const before = this.objects;
    const byId = new Map(redivided.filter((b) => !(this.objects.find((o) => o.id === b.id) as BuildingObject | undefined)?.properties?.isLocked).map((b) => [b.id, b]));
    if (byId.size) this.commit(this.objects.map((o) => byId.get(o.id) ?? o));
    const ok = changes.length ? await this.applyFloorChanges(changes) : true;
    this.squashSince(before, true);
    return ok;
  }

  /**
   * Geschosszahlen mehrerer Gebäude bzw. Abschnitte ändern (Besonnung verbessern): einfache Gebäude direkt, detaillierte über die
   * Neuberechnung (Abschnitte, Wohnungen) – zusammen ein Rückgängig-Schritt. false, wenn eine Neuberechnung scheitert (die übrigen
   * Änderungen bleiben dann stehen und lassen sich ebenfalls in einem Schritt zurücknehmen).
   */
  async applyFloorChanges(changes: readonly FloorChange[]): Promise<boolean> {
    if (this.readOnly || !changes.length) return false;
    const before = this.objects;
    const byBuilding = new Map<string, FloorChange[]>();
    for (const c of changes) byBuilding.set(c.buildingId, [...(byBuilding.get(c.buildingId) ?? []), c]);
    const simple = new Map<string, number>();
    const detailed: BuildingObject[] = [];
    for (const [id, list] of byBuilding) {
      const b = this.objects.find((o) => o.id === id) as BuildingObject | undefined;
      if (!b || b.properties?.isLocked) continue;
      if (b.detailing.type === 'detailed') {
        const nb = deepClone(b);
        const blocks = (nb.detailing as { blocks: { numberOfFloors: number }[] }).blocks;
        for (const c of list) if (c.blockIndex !== null && blocks[c.blockIndex]) blocks[c.blockIndex]!.numberOfFloors = c.floors;
        detailed.push(nb);
      } else simple.set(id, Math.min(...list.map((c) => c.floors)));
    }
    if (simple.size) this.commit(this.objects.map((o) => (simple.has(o.id) ? withFloors(o as BuildingObject, simple.get(o.id)!) : o)));
    let ok = true;
    for (const b of detailed) if (!(await this.regenerateBuilding(b, { changedParameter: 'floors' }))) ok = false;
    this.squashSince(before, true);
    return ok;
  }

  /**
   * Gezeichnetes Liniengebäude sofort teilen (Dok. 63, wie Hektars „Detailed building“): Abschnitte, Kerne und Wohnungen über die
   * Engine-Teilung, die der Grundrissgenerator als feste Vorgabe übernimmt; Geschosse, Höhen und Nutzungen bleiben (Engine
   * basicAsBlockTemplate). Zu kurze oder zu flache Linien bleiben ein einfaches Volumen, mit Hinweis statt Fehlermeldung.
   */
  async divideDrawn(b: BuildingObject): Promise<boolean> {
    if (this.readOnly || b.detailing.type !== 'basic') return false;
    // frei gezeichnetes Polygon (Nutzer 30.11.2026: bekam keine Wohnungsteilung): die Engine macht aus riegelartigen Umrissen ein
    // Liniengebäude, aus kompakten eine Fächerteilung um einen Mittelkern und zerlegt verzweigte in Teile eines Verbunds
    if (b.footprint.type === 'polygon') {
      let why = '';
      const ok = await this.regenerateBuilding(b, { changedParameter: 'reference_line', editedFootprint: b.footprint, targetUnitDistribution: b.targets?.targetUnitDistribution }, { quiet: true, onRejected: (res) => (why = res.messages?.[0]?.message ?? '') });
      // Grund der Engine, wenn sie ihn nennt (zu tief und zu langgestreckt für ein Punkthaus, Nutzer 30.11.2026), sonst allgemein
      if (!ok && this.objects.some((o) => o.id === b.id))
        notify.info(/18\.5 m/.test(why) ? tServer(why) : t('This outline cannot be divided into units yet and stays a massing. Simplify or widen it to divide it.'), t('No unit division'));
      return ok;
    }
    if (b.footprint.type !== 'polyline') return false;
    const ok = await this.regenerateBuilding(b, { changedParameter: 'unit_mix', targetUnitDistribution: b.targets?.targetUnitDistribution }, { quiet: true });
    if (!ok && this.objects.some((o) => o.id === b.id))
      notify.info(t('The building is too short or too shallow for a unit division and stays a plain volume. Lengthen it to divide it.'), t('No unit division'));
    return ok;
  }

  /**
   * Länge eines Liniengebäudes geändert (Feld „Länge“ oder Endpunkt in der Szene gezogen, Dok. 63). Detaillierte Gebäude werden über
   * die ganze neue Länge neu geteilt. Ist die Linie dafür zu kurz, gilt die neue Länge als einfaches Volumen mit den Geschossen und
   * Höhen des Gebäudes (wie beim Zeichnen) – vorher blieb das Gebäude mit Fehlermeldung stehen, die Vorschau zeigte aber schon den
   * neuen Umriss über den alten Abschnitten (Nutzer 21.11.2026). Einfache Volumen werden nach der Änderung geteilt, außer die
   * Typengrundrisse wurden ausdrücklich entfernt.
   */
  async resizeLine(b: BuildingObject, fp: BuildingObject['footprint']): Promise<boolean> {
    if (this.readOnly || fp.type !== 'polyline') return false;
    // Teil eines Verbunds (Nutzer 12.12.2026: nach dem Kürzen eines Teils blieb ein 13,5 m kurzer Abschnitt mit drei Wohnungen
    // neben dem unveränderten Rest): der ganze Baukörper wird mit dem neuen Umriss neu zerlegt und geteilt, nicht nur das eine Teil
    const cparts = complexPartsOf(this.objects, b.id);
    if (cparts.length > 1 && !cparts.some((p) => p.properties?.isLocked)) {
      const m = mergeComplex(cparts.map((p) => (p.id === b.id ? ({ ...b, footprint: fp } as BuildingObject) : p)));
      if (m.ok) {
        const before = this.objects;
        this.commit(replaceParts(this.objects, cparts, m.building));
        const ok = await this.regenerateBuilding(m.building, { changedParameter: 'reference_line', editedFootprint: m.building.footprint, targetUnitDistribution: m.building.targets?.targetUnitDistribution }, { quiet: true });
        if (ok) {
          this.squashSince(before, true);
          if (this.objects.some((o) => o.id === m.building.id)) this.selectedId = m.building.id;
          return true;
        }
        // als Ganzes nicht teilbar: Teile wie vorher, weiter mit dem einen Teil
        this.squashSince(before, false);
        this.objects = before;
      }
    }
    if (b.detailing.type === 'detailed') {
      let rejected = false;
      const ok = await this.regenerateBuilding({ ...b, footprint: fp }, { changedParameter: 'reference_line', editedFootprint: fp }, { quiet: true, onRejected: () => (rejected = true) });
      if (ok || !rejected) return ok;
      const blocks = b.detailing.blocks ?? [];
      const top = blocks.length ? blocks.reduce((m, x) => (x.numberOfFloors > m.numberOfFloors ? x : m), blocks[0]!) : null;
      const n = top?.numberOfFloors ?? 4;
      const uses = top?.floorFunctionIds ?? [];
      const floors = basicFloors(n).map((f, i) => ({
        height: i === 0 ? (top?.firstFloorHeight ?? f.height) : (top?.floorHeight ?? f.height),
        functionId: uses[i] ?? uses[uses.length - 1] ?? f.functionId
      }));
      this.update(b.id, (o) => {
        const x = o as BuildingObject;
        x.footprint = fp;
        x.detailing = { type: 'basic', floors, niaToGfaRatio: 0.8, ...(top?.roof ? { roof: top.roof } : {}) } as BuildingObject['detailing'];
        return x;
      });
      notify.info(t('The building is too short or too shallow for a unit division and stays a plain volume. Lengthen it to divide it.'), t('No unit division'));
      return false;
    }
    this.update(b.id, (o) => ({ ...o, footprint: fp }) as typeof o);
    const nb = this.objects.find((x) => x.id === b.id) as BuildingObject | undefined;
    if (nb?.type === 'building' && nb.detailing.type === 'basic' && !(nb.properties as Record<string, unknown>)?.plainVolume) return this.divideDrawn(nb);
    return true;
  }

  /**
   * Wohnungen (und bei der freien Suche die Kerne) der gewählten detaillierten Grundrisse in 3D und Kennzahlen übernehmen (Engine
   * adoptFloorplan): die Volumen zeigen danach dieselbe Teilung wie der Grundriss. Rein abgeleitet, ohne Undo-Schritt; die Teilung
   * (Eingabe des Grundriss-Dienstes) bleibt. Ändert sich der Baukörper inzwischen, wird nichts übernommen.
   */
  async adoptFloorplan(b: BuildingObject, blocks: AdoptBlock[]): Promise<boolean> {
    if (this.readOnly || !blocks.length) return false;
    if (this.adopting.has(b.id)) {
      // neuer Stand während einer laufenden Übernahme: danach noch einmal (sonst blieb 3D beim alten Stand – Nutzer 11.12.2026)
      this.adoptMissed.add(b.id);
      return false;
    }
    this.adopting.add(b.id);
    let stale = false;
    try {
      const r = await previewCompute('adoptFloorplan', { building: b, blocks });
      const nb = r?.success ? (r.plotraObjects.find((o) => o.type === 'building') as BuildingObject | undefined) : undefined;
      if (!nb) return false;
      if (this.objects.find((o) => o.id === b.id) !== b) {
        stale = true;
        return false;
      }
      // Teilungsvolumen der erstmals übernommenen Abschnitte merken: der Plan zeigt sie während einer neuen Berechnung (extractFloor)
      if (b.detailing.type === 'detailed') {
        const fresh = blocks.map((x) => x.blockIndex).filter((k) => b.detailing.type === 'detailed' && !b.detailing.blocks[k]?.floorplanKey);
        if (fresh.length) {
          const m = new Map(this.divisionMeshes.get(b.id) ?? []);
          for (const k of fresh) m.set(k, (b.detailing.meshDatas ?? []).filter((x) => x.properties?.blockIndex === k && DIVISION_MESH_TYPES.has(String(x.properties?.type))));
          this.divisionMeshes.set(b.id, m);
        }
      }
      this.commit(this.objects.map((o) => (o.id === b.id ? { ...nb, id: b.id } : o)), { record: false, save: false });
      return true;
    } finally {
      this.adopting.delete(b.id);
      // verworfen (Baukörper inzwischen geändert) oder übersprungen: die Übernahme mit dem aktuellen Stand neu anstoßen
      if (stale || this.adoptMissed.delete(b.id)) this.adoptRetry++;
    }
  }
  /** Gebäude, deren Grundriss-Übernahme gerade läuft (kein zweiter Auftrag für denselben Stand) */
  private adopting = new Set<string>();
  /** während einer laufenden Übernahme angefragt: nach ihr erneut prüfen */
  private adoptMissed = new Set<string>();
  /** Zähler: die Übernahme-Prüfung (Workspace) läuft erneut, wenn ein Auftrag verworfen wurde */
  adoptRetry = $state(0);
  /** je Gebäude und Abschnitt: Wohnungs- und Kernvolumen der Teilung, bevor adoptFloorplan sie ersetzt hat (nur diese Sitzung) */
  readonly divisionMeshes = new Map<string, Map<number, unknown[]>>();

  /** turn section k of a detailed building into its own rectangular building (rect = world rectangle) */
  async sectionToTower(b: BuildingObject, k: number, rect?: Point2[]): Promise<boolean> {
    this.computing = 'building';
    try {
      const res = await computeApi.sectionToTower({ projectId: this.projectId, building: persistable([b])[0] as BuildingObject, sectionIndex: k, rect });
      if (!res.success || !res.plotraObjects?.length) {
        notify.error(tServer(res.messages?.[0]?.message) || t('Could not regenerate the building.'));
        return false;
      }
      const i = this.objects.findIndex((o) => o.id === b.id);
      if (i < 0) return false;
      this.commit([...this.objects.slice(0, i), ...res.plotraObjects, ...this.objects.slice(i + 1)]);
      if (res.messages?.length) notify.info(res.messages.map((m) => tServer(m.message)).join(' '));
      return true;
    } catch (e) {
      notify.error(tServer((e as ApiError).message));
      return false;
    } finally {
      this.computing = null;
    }
  }

  zonePolygon(z: ZoneObject) {
    return transformPoints(footprintPolygon(z.footprint), z.transformation);
  }

  /**
   * Vorschau aus der Browser-Engine: zeigt das lokale Ergebnis sofort (ohne Undo-Schritt, ohne Speichern), solange
   * die Server-Antwort aussteht. settle(before) stellt vor dem Übernehmen des Server-Ergebnisses den Ausgangsstand her.
   */
  private startPreview(name: 'generateOnParcel' | 'regenerateBuilding', payload: unknown, toObjects: (r: ComputeResult) => PlotraObject[] | null) {
    let settled = false;
    let applied = false;
    let local: ComputeResult | null = null;
    const t0 = performance.now();
    void previewCompute(name, payload).then((r) => {
      local = r;
      // abgelehnte Ergebnisse nicht zeigen: die Engine gibt dann das eingereichte Gebäude zurück (z. B. neuer Umriss mit den alten
      // Abschnitten, wenn eine Linie zu kurz wird) – das sah aus wie eine Teilung, die der Längenänderung nicht folgt (21.11.2026)
      if (settled || !r || !r.success) return;
      const next = toObjects(r);
      if (!next) return;
      this.objects = next;
      applied = true;
      console.debug(`[vorschau] ${name}: Browser ${Math.round(performance.now() - t0)} ms`);
    });
    return {
      settle: (before: PlotraObject[], server?: ComputeResult) => {
        settled = true;
        const same = local && server ? JSON.stringify(local.plotraObjects) === JSON.stringify(server.plotraObjects) : null;
        console.debug(`[vorschau] ${name}: Server ${Math.round(performance.now() - t0)} ms${applied ? '' : ' (keine Vorschau)'}${same === null ? '' : same ? ', identisch' : ', ABWEICHEND'}`);
        if (applied) this.objects = before;
      }
    };
  }

  /** Ergebnis einer Generierung in den Bestand einsetzen („ersetzt alle Gebäude auf dieser Zone“) */
  private mergeGenerated(res: ComputeResult, zone: ZoneObject, base: PlotraObject[]): PlotraObject[] {
    const poly = this.zonePolygon(zone);
    const returnedIds = new Set(res.plotraObjects.map((o) => o.id));
    // Erscheinungsbild des Entwurfs (Dok. 76 §18): tragen alle Gebäude dieselbe Fassadengestaltung, bekommen die neuen sie auch
    // erstes Generieren (Dok. 76 §21): noch kein Gebäude gestaltet – Stil passend zum Ort bzw. gewählter Stil
    const scheme = schemeDesign(this.objects) ?? this.firstFacadeDesign(zone);
    const known = new Set(this.objects.map((o) => o.id));
    const fresh = new Set(res.plotraObjects.filter((o) => o.type === 'building' && !known.has(o.id)).map((o) => o.id));
    if (returnedIds.has(zone.id)) return withSchemeDesign(res.plotraObjects, fresh, scheme);
    return withSchemeDesign(replaceZoneObjects(base, res.plotraObjects, poly), fresh, scheme);
  }

  // ---------------- Variantenverlauf (Dok. 66 P5) ----------------
  /** je Zone die letzten Generierungen (neueste zuerst), nur im Speicher; beim Wechsel der Variante/des Projekts leer */
  variantHistory = $state.raw<VariantHistory>({});

  /**
   * erfolgreiche Generierung merken: Seed, Kurzkennzahlen und die eingesetzten Objekte – die vom Server gelieferten Gebäude,
   * Stellplätze und Bäume (nach id; nicht über die Zonenmitte, die bei U/L in konkaven Zonen außerhalb liegen kann, und
   * nicht über Referenzvergleich, den nebenher ersetzte Objekte anderer Zonen täuschen, Review 21.11.2026). Liefert der
   * Server das ganze Szenario (enthält die Zone), zählen nur Objekte mit Mitte in der Zone.
   */
  private rememberVariant(zone: ZoneObject, seed: number, res: ComputeResult) {
    const whole = res.plotraObjects.some((o) => o.id === zone.id);
    const poly = this.zonePolygon(zone);
    const ids = new Set(res.plotraObjects.filter((o) => GENERATED_TYPES.includes(o.type) && (!whole || inZone(o, poly))).map((o) => o.id));
    const objects = this.objects.filter((o) => ids.has(o.id));
    if (!objects.length) return;
    const zs = this.stats.statisticsZones.find((s) => s.zoneId === zone.id);
    this.variantHistory = pushVariant(this.variantHistory, zone.id, {
      at: Date.now(),
      seed,
      buildings: objects.filter((o) => o.type === 'building').length,
      shapes: shapeCounts(objects),
      gfa: zs?.areas.grossFloorArea,
      far: zs?.ratios.floorAreaRatio,
      objects
    });
  }

  /**
   * gemerkte Generierung wieder einsetzen – wie nach dem Generieren (Undo-Schritt, Speichern), ohne Serverrechnung. Vorher
   * fallen alle Objekte früherer Generierungen dieser Zone weg (auch solche mit Mitte außerhalb der Zone).
   */
  restoreVariant(zoneId: string, index: number): boolean {
    const list = this.variantHistory[zoneId];
    const v = list?.[index];
    const zone = this.objects.find((o): o is ZoneObject => o.id === zoneId && o.type === 'zone');
    if (!v || !zone || this.readOnly) return false;
    const generated = new Set(list.flatMap((x) => x.objects.map((o) => o.id)));
    const locked = new Set(this.objects.filter((o) => o.properties?.isLocked).map((o) => o.id));
    const base = this.objects.filter((o) => !generated.has(o.id) || locked.has(o.id));
    // gesperrte Gebäude bleiben, wie sie jetzt sind: ihre gemerkte Fassung wird nicht eingesetzt (Review 21.11.2026)
    const restore = v.objects.filter((o) => !locked.has(o.id));
    this.commit(this.mergeGenerated({ plotraObjects: restore, messages: [], success: true }, zone, base));
    return true;
  }

  /**
   * Angebot je Zone (Dok. 125 Stufe 3): ohne Typologiewahl zeigt jeder Klick die nächste Lösung – Ensemble 1, Einzeltypologie,
   * Ensemble 2, Ensemble 3 (die Engine zählt die Plätze und fängt von vorn an). Neue Eingaben oder eine geänderte Zone beginnen bei 1.
   */
  private offers = new Map<string, { key: string; n: number }>();
  private withOffer(zone: ZoneObject, inputs: GenerateOnParcelInputs): GenerateOnParcelInputs {
    const pick = ['pointHouseBuildings', 'slabBuildings', 'lShapedBuildings', 'uShapedBuildings', 'oShapedBuildings', 'solitaireBuildings'] as const;
    // eine gespeicherte Angebotsnummer (Zonenziele aus einem früheren Klick) zählt nicht – sonst bliebe jeder Klick beim selben Angebot
    // (Nutzer 16.12.2026: „bleibt bei einer stehen“); die Nummer vergibt nur diese Methode
    const { ensembleVariant: _old, ...rest } = inputs as GenerateOnParcelInputs & { ensembleVariant?: number };
    inputs = rest as GenerateOnParcelInputs;
    const i = inputs as GenerateOnParcelInputs & { targetNia?: number; targetGfa?: number; keepFloors?: boolean };
    if (pick.some((k) => !!i[k]) || i.targetNia || i.targetGfa || i.keepFloors) return inputs;
    const key = JSON.stringify([this.zonePolygon(zone), inputs]);
    const prev = this.offers.get(zone.id);
    const n = prev && prev.key === key ? prev.n + 1 : 1;
    this.offers.set(zone.id, { key, n });
    return { ...inputs, ensembleVariant: n } as GenerateOnParcelInputs;
  }

  async generateOnParcel(zone: ZoneObject, inputsIn: GenerateOnParcelInputs, preset?: string): Promise<boolean> {
    this.peekAlternative(null);
    const inputs = this.withOffer(zone, inputsIn);
    this.computing = 'generate';
    const body = {
      generativeZone: zone,
      inputs: inputs.setbackRules ? { ...inputs, setbackRules: { ...inputs.setbackRules, overlapSameBuilding: this.setbackOverlap } } : inputs,
      plotraObjects: persistable(this.objects),
      globalInputs: this.globalInputs,
      // neighbours: their Abstandsflächen are kept free, building lines and heights are taken up
      contextBuildings: this.contextSolids(),
      // Bestandsbäume (Dok. 69 Schritt 2): geschützt, wenn der Schalter an ist; nur nahe der Zone
      contextTrees: inputs.protectTrees === false ? [] : this.contextTreesNear(zone),
      // every click a new variant (layouts within 12 % of the best score)
      variantSeed: Math.floor(Math.random() * 2 ** 31),
      variation: 0.12,
      // Tiefgarage als eigener Schritt (22.11.2026): die Gebäude kommen sofort, die Garage danach (planGarageAfter)
      deferGarage: true,
      // Spur der Suche: die geprüften Anordnungen werden vor dem Ergebnis in 3D gezeigt (Nutzer 28.11.2026)
      trace: true
    };
    // Browser (Worker) und Server rechnen dieselbe Engine mit denselben Eingaben (der Server ergänzt Szenario, Projekt, Bezugspunkt,
    // Seed) → dasselbe Ergebnis. Es gilt, wer zuerst fertig ist – meist der Browser; dann wird die Serveranfrage abgebrochen
    // (22.11.2026: Baukörper rechnen offen im Browser, Nutzerentscheid; der Server bleibt Rückfall ohne Worker)
    const t0 = performance.now();
    const ctrl = new AbortController();
    const local = previewCompute('generateOnParcel', { ...body, evaluationId: this.evaluationId, projectId: this.projectId, referencePoint: this.referencePoint, seed: body.variantSeed }).then((r) =>
      r ? { res: r, from: 'Browser' } : null
    );
    const server = computeApi.generateOnParcel(this.evaluationId, body, ctrl.signal).then((r) => ({ res: r, from: 'Server' }));
    try {
      const first = (await Promise.race([local, server.catch(() => null)])) ?? (await local) ?? (await server);
      if (first.from === 'Browser') ctrl.abort();
      else server.catch(() => undefined);
      console.debug(`[vorschau] generateOnParcel: ${first.from} ${Math.round(performance.now() - t0)} ms`);
      const res = first.res;
      if (!res.success && !res.plotraObjects?.length) {
        notify.error(tServer(res.messages?.[0]?.message) || t('This zone is too small for automatic generation.'));
        return false;
      }
      // Suche zeigen: die geprüften Anordnungen nacheinander in 3D, zuletzt die gewählte (Nutzer 28.11.2026)
      const trace = res.trace?.find((x) => x.zoneId === zone.id) ?? res.trace?.[0];
      if (trace?.entries.length) await this.playTrace(trace, zone, inputs.targetParkingRatio ?? 0, inputs.setbackRules?.enabled === true);
      // „Generating will replace all existing buildings on this zone.“
      this.commit(this.mergeGenerated(res, zone, this.objects));
      this.genPlayback = null;
      const request: GenRequest = { inputs: body.inputs, seed: body.variantSeed, variation: body.variation, contextBuildings: body.contextBuildings, contextTrees: body.contextTrees };
      this.setAlternatives(trace ? this.alternativesOf(trace, zone, request, preset) : null);
      this.syncChosenFigures(zone.id);
      if (!this.readOnly) this.rememberVariant(zone, body.variantSeed, res);
      if (res.garageJobs?.length && !this.readOnly) void this.planGarageAfter(zone, body.variantSeed, res);
      // Ziele an der Variante (Server) – Projektübersicht „GRZ / GFZ gegen Ziel“, andere Geräte und Bearbeiter
      void this.saveGeneratorTargets(zone.id, { ...inputs, ensembleVariant: undefined } as GenerateOnParcelInputs, preset);
      if (res.messages?.length) notify.info(res.messages.map((m) => tServer(m.message)).join(' '));
      return true;
    } catch (e) {
      const err = e as ApiError;
      if (err.status === Status.RequiresPlanUpgrade) openUpgrade(this.creditTrigger());
      else notify.error(tServer(err.message));
      return false;
    } finally {
      this.computing = null;
      this.genPlayback = null;
    }
  }

  // ---------------- Generator-Suche sichtbar (Nutzer 28.11.2026) ----------------
  /**
   * gerade gezeigte Anordnung der Suche: die Szene zeigt sie als Baukörper, die Kennzahlen oben rechnen mit (Wohnungen, NUF und
   * Stellplätze geschätzt), der Zähler läuft bis zur Zahl der geprüften Anordnungen. null = keine Suche zu sehen
   */
  genPlayback = $state.raw<{ zoneId: string; siteArea: number; entry: GenTraceEntry; tested: number; total: number; spotsPerUnit: number; niaRatio: number; unitsPerGfa: number; done: boolean; setbacksChecked: boolean } | null>(null);
  /** engere Wahl der letzten Generierung je Bauform (Rangliste), übernehmbar als eigene Variante */
  genAlternatives = $state.raw<{ zoneId: string; siteArea: number; request: GenRequest; preset?: string; tested: number; entries: GenTraceEntry[]; niaRatio: number; unitsPerGfa: number } | null>(null);
  /** im Hintergrund durchgerechnete Alternativen (Form → Ergebnis der Engine), gehören zu `genAlternatives` */
  private altResults = new Map<string, { res: ComputeResult; zone: string }>();
  private zoneKey(zone: ZoneObject) {
    return JSON.stringify(this.zonePolygon(zone));
  }
  private altToken = 0;
  /** Anordnung der Rangliste als Vorschau in der Szene („Ansehen“) */
  genPeek = $state.raw<GenTraceEntry | null>(null);
  /** die angesehene Alternative ist fertig durchgerechnet und steht als echter Entwurf in der Szene (Kennzahlen genau) */
  genPeekReal = $state(false);
  private peekBase: PlotraObject[] | null = null;
  /**
   * Alternative ansehen: ist sie im Hintergrund schon fertig erzeugt, steht sie als echter Entwurf in der Szene (mit Grundrissen,
   * die Kennzahlen oben sind genau); sonst als Baukörper der Suche. null zeigt wieder den Entwurf.
   */
  peekAlternative(entry: GenTraceEntry | null) {
    const alt = this.genAlternatives;
    const zone = alt && this.objects.find((o): o is ZoneObject => o.id === alt.zoneId && o.type === 'zone');
    if (entry && zone && !this.genPlayback) {
      if (!this.peekBase) this.peekBase = this.objects;
      const ready = this.altResults.get(entry.form);
      const real = !!ready && ready.zone === this.zoneKey(zone);
      this.objects = real ? this.mergeGenerated(ready.res, zone, this.peekBase) : replaceZoneObjects(this.peekBase, [], this.zonePolygon(zone));
      this.genPeekReal = real;
      this.genPeek = entry;
    } else {
      if (this.peekBase) this.objects = this.peekBase;
      this.peekBase = null;
      this.genPeek = null;
      this.genPeekReal = false;
    }
  }
  private skipPlayback = false;
  skipGenPlayback() {
    this.skipPlayback = true;
  }

  /**
   * Spur abspielen: die vorhandenen Gebäude der Zone sind solange ausgeblendet, jede Anordnung steht kurz in der Szene, die
   * gewählte zuletzt. Höchstens ~4,5 s; mit „Überspringen“ oder reduzierter Bewegung sofort zum Ergebnis.
   */
  private async playTrace(trace: GenTrace, zone: ZoneObject, spotsPerUnit: number, setbacksChecked: boolean) {
    const chosen = trace.entries.find((e) => e.chosen);
    const seq = [...trace.entries.filter((e) => !e.chosen), ...(chosen ? [chosen] : [])];
    if (!seq.length) return;
    const reduce = typeof matchMedia !== 'undefined' && matchMedia('(prefers-reduced-motion: reduce)').matches;
    const totalMs = reduce ? 0 : Math.min(4500, Math.max(1800, seq.length * 40));
    const dt = totalMs / seq.length;
    // Schätzung für Wohnungen und NUF während der Suche: Verhältnisse des bisherigen Entwurfs, sonst übliche Werte
    const { niaRatio, unitsPerGfa } = this.estimateRatios();
    const before = this.objects;
    const hidden = replaceZoneObjects(before, [], this.zonePolygon(zone));
    this.objects = hidden;
    this.skipPlayback = false;
    const frame = (entry: GenTraceEntry, i: number, done = false) =>
      (this.genPlayback = { zoneId: zone.id, siteArea: trace.zoneArea, entry, tested: Math.max(1, Math.round(((i + 1) / seq.length) * trace.tested)), total: trace.tested, spotsPerUnit, niaRatio, unitsPerGfa, done, setbacksChecked });
    try {
      for (let i = 0; i < seq.length - 1 && dt > 0 && !this.skipPlayback; i++) {
        frame(seq[i], i);
        await new Promise((r) => setTimeout(r, dt));
      }
      frame(seq[seq.length - 1], seq.length - 1, true);
      if (dt > 0 && !this.skipPlayback) await new Promise((r) => setTimeout(r, 700));
    } finally {
      // nur zurücksetzen, wenn inzwischen nichts anderes die Objekte ersetzt hat (Neuladen nach einer Änderung des Assistenten)
      if (this.objects === hidden) this.objects = before;
    }
  }

  /** läuft gerade eine Wiedergabe des Assistenten: Neuladen der Variante wartet darauf (sonst bricht die Szene die Suche ab) */
  genPlaying: Promise<void> | null = null;
  /**
   * Suche des Assistenten zeigen (Ereignis „genTrace“ aus dem Chat): wie beim Generieren – Anordnungen in 3D, Kennzahlen,
   * danach die engere Wahl. Mehrere Aufrufe nacheinander.
   */
  playAgentTrace(e: { evaluationId: string; trace: GenTrace; inputs: GenerateOnParcelInputs; seed: number; variation?: number; contextBuildings?: GenRequest['contextBuildings']; contextTrees?: unknown[] }): Promise<void> {
    const run = async () => {
      if (e.evaluationId !== this.evaluationId) return;
      const zone = this.objects.find((o): o is ZoneObject => o.id === e.trace.zoneId && o.type === 'zone');
      if (!zone) return;
      this.peekAlternative(null);
      await this.playTrace(e.trace, zone, e.inputs.targetParkingRatio ?? 0, e.inputs.setbackRules?.enabled === true);
      this.genPlayback = null;
      // dieselben Eingaben wie auf dem Server (Nachbargebäude, Bäume, Variation): sonst gibt es die Alternativen im Browser nicht
      const request: GenRequest = { inputs: e.inputs, seed: e.seed, variation: e.variation ?? 0, contextBuildings: e.contextBuildings ?? this.contextSolids(), contextTrees: e.contextTrees ?? [] };
      // der Server hat den Entwurf schon eingesetzt; die Kennzahlen der gewählten kommen nach dem Neuladen (syncChosenFigures)
      this.setAlternatives(this.alternativesOf(e.trace, zone, request));
    };
    const p = (this.genPlaying ?? Promise.resolve()).then(run, run).finally(() => {
      if (this.genPlaying === p) this.genPlaying = null;
    });
    this.genPlaying = p;
    return p;
  }

  /** Kennzahlen der gewählten Anordnung in der Rangliste durch die des eingesetzten Entwurfs ersetzen (nach Höhenstaffel genau) */
  private syncChosenFigures(zoneId: string) {
    const alt = this.genAlternatives;
    const zs = this.stats.statisticsZones.find((z) => z.zoneId === zoneId);
    const gfa = zs?.areas.grossFloorArea;
    if (!alt || !gfa) return;
    const units = zs?.quantities.numberOfUnits;
    this.genAlternatives = { ...alt, entries: alt.entries.map((e) => (e.chosen ? { ...e, gfa: Math.round(gfa), exact: true, pending: false, ...(units ? { units } : {}) } : e)) };
  }

  /** Schätzung für Anordnungen ohne Grundrisse: NUF/BGF und Wohnungen je m² BGF des vorhandenen Entwurfs, sonst übliche Werte */
  private estimateRatios(): { niaRatio: number; unitsPerGfa: number } {
    const a = this.stats.areas;
    const q = this.stats.quantities;
    const niaRatio = a.grossFloorArea > 0 && a.netInternalArea > 0 ? a.netInternalArea / a.grossFloorArea : 0.78;
    const unitsPerGfa = a.grossFloorArea > 0 && q.numberOfUnits > 0 ? q.numberOfUnits / a.grossFloorArea : 1 / 90;
    return { niaRatio, unitsPerGfa };
  }

  /** Rangliste: je Bauform-Kombination die beste der engeren Wahl (Rang aus der Engine), die gewählte zuerst */
  private alternativesOf(trace: GenTrace, zone: ZoneObject, request: GenRequest, preset?: string) {
    const ranked = trace.entries.filter((e) => e.rank !== undefined).sort((a, b) => Number(!!b.chosen) - Number(!!a.chosen) || (a.rank ?? 0) - (b.rank ?? 0));
    if (ranked.length < 2) return null;
    // Schätzwerte aus dem eben erzeugten Entwurf, eingefroren (sonst ändern sie sich mit der Vorschau)
    const { niaRatio, unitsPerGfa } = this.estimateRatios();
    const entries = ranked.slice(0, 4).map((e) => (e.chosen ? e : { ...e, pending: true }));
    return { zoneId: zone.id, siteArea: trace.zoneArea, request, preset, tested: trace.tested, entries, niaRatio, unitsPerGfa };
  }

  /** neue engere Wahl setzen; ihre Alternativen werden danach im Hintergrund fertig durchgerechnet (refineAlternatives) */
  private setAlternatives(alt: NonNullable<typeof this.genAlternatives> | null) {
    this.altResults = new Map();
    const token = ++this.altToken;
    this.genAlternatives = alt;
    if (alt && !this.readOnly) void this.refineAlternatives(token);
  }

  /** eine Anordnung der engeren Wahl mit genau den Eingaben der Suche erzeugen (Browser, sonst Server) */
  private async pickResult(zone: ZoneObject, request: GenRequest, form: string, serverFallback: boolean): Promise<ComputeResult | null> {
    const body = {
      generativeZone: zone,
      // die engere Wahl ist eine Anordnung der bisherigen Suche, kein Ensemble-Angebot (Dok. 125 Stufe 3)
      inputs: { ...request.inputs, ensembleVariant: undefined },
      plotraObjects: persistable(this.objects),
      globalInputs: this.globalInputs,
      contextBuildings: request.contextBuildings,
      contextTrees: request.contextTrees,
      variantSeed: request.seed,
      variation: request.variation,
      deferGarage: true,
      pickForm: form
    };
    const local = await previewCompute('generateOnParcel', { ...body, evaluationId: this.evaluationId, projectId: this.projectId, referencePoint: this.referencePoint, seed: request.seed });
    return local ?? (serverFallback ? await computeApi.generateOnParcel(this.evaluationId, body) : null);
  }

  /**
   * Kennzahlen der Alternativen genau machen (statt der Werte aus der Suche): jede Alternative wird im Hintergrund fertig erzeugt –
   * mit Höhenstaffel und Grundrissen – und BGF und Wohnungen daraus abgelesen. Das Ergebnis wird gemerkt: „Hier übernehmen“ setzt
   * dann genau das Gezeigte ein. Nur im Browser (Worker); bricht ab, sobald eine neue Suche die engere Wahl ersetzt.
   */
  private async refineAlternatives(token: number) {
    const live = () => token === this.altToken && !!this.genAlternatives;
    const mark = (form: string, patch: Partial<GenTraceEntry>) => {
      const alt = this.genAlternatives;
      if (alt && live()) this.genAlternatives = { ...alt, entries: alt.entries.map((e) => (e.form === form ? { ...e, ...patch } : e)) };
    };
    // erst nach der Wiedergabe und der Tiefgarage des gewählten Entwurfs (der Worker rechnet eins nach dem anderen)
    await new Promise((r) => setTimeout(r, 300));
    for (const e of this.genAlternatives?.entries ?? []) {
      const alt = this.genAlternatives;
      if (!alt || !live()) return;
      if (e.chosen || !e.pending) continue;
      const zone = this.objects.find((o): o is ZoneObject => o.id === alt.zoneId && o.type === 'zone');
      if (!zone) return;
      let res: ComputeResult | null = null;
      try {
        res = await this.pickResult(zone, alt.request, e.form, false);
      } catch {
        res = null;
      }
      if (!live()) return;
      if (!res) {
        // kein Worker: die Werte der Suche bleiben (geschätzt)
        mark(e.form, { pending: false });
        continue;
      }
      if (res.picked === false || !res.success || !res.plotraObjects?.length) {
        mark(e.form, { pending: false, unavailable: true });
        continue;
      }
      // Tiefgarage gleich mitplanen: Vorschau und Liste zeigen die Stellplätze, „Hier übernehmen“ setzt alles auf einmal ein
      if (res.garageJobs?.length) {
        const g = await previewCompute('planDeferredGarage', { garageJobs: res.garageJobs, plotraObjects: res.plotraObjects }).catch(() => null);
        if (!live()) return;
        if (g?.success && g.plotraObjects?.length) res = { ...res, plotraObjects: [...res.plotraObjects, ...g.plotraObjects], garageJobs: undefined, messages: [...(res.messages ?? []), ...(g.messages ?? [])] };
      }
      this.altResults.set(e.form, { res, zone: this.zoneKey(zone) });
      const zs = computeScenarioStatistics(this.mergeGenerated(res, zone, this.objects), Number(this.globalInputs.blockPlanConfig.outerWallThickness ?? 0.5)).statisticsZones.find((z) => z.zoneId === zone.id);
      const gfa = zs?.areas.grossFloorArea;
      const units = zs?.quantities.numberOfUnits;
      mark(e.form, gfa ? { pending: false, exact: true, gfa: Math.round(gfa), ...(units ? { units } : {}) } : { pending: false });
    }
  }

  /**
   * Alternative der Rangliste hier übernehmen: dieselbe Suche (gleiche Eingaben, gleicher Seed) mit `pickForm` – ergibt genau diese
   * Anordnung, mit Grundrissen und Tiefgarage. Rückgängig wie jede Generierung.
   */
  async applyAlternative(entry: GenTraceEntry): Promise<boolean> {
    const alt = this.genAlternatives;
    if (!alt) return false;
    this.peekAlternative(null);
    // der bisher gewählte Entwurf steht noch in der Szene: seine echten Zahlen (mit Tiefgarage) bleiben an seiner Zeile
    // (Staging-Test 28.11.2026: nach dem Wechsel stand dort ein Stand von vor der Tiefgarage, 97 statt 100 Wohnungen)
    const was = this.stats.statisticsZones.find((z) => z.zoneId === alt.zoneId);
    // im Hintergrund schon erzeugt und die Zone seither unverändert: genau das Gezeigte einsetzen, ohne neue Rechnung
    const zone = this.objects.find((o): o is ZoneObject => o.id === alt.zoneId && o.type === 'zone');
    const ready = this.altResults.get(entry.form);
    const ok = await this.runPick({ zoneId: alt.zoneId, form: entry.form, request: alt.request }, ready && zone && ready.zone === this.zoneKey(zone) ? ready.res : undefined);
    if (ok) {
      this.genAlternatives = {
        ...alt,
        entries: alt.entries.map((e) => ({
          ...e,
          ...(e.chosen && was?.areas.grossFloorArea ? { gfa: Math.round(was.areas.grossFloorArea), units: was.quantities.numberOfUnits, exact: true } : {}),
          chosen: e.form === entry.form
        }))
      };
      this.syncChosenFigures(alt.zoneId);
    }
    this.genPeek = null;
    return ok;
  }

  /**
   * Alternative als eigene Variante: die offene Variante wird kopiert, die App wechselt hinein und erzeugt dort die Alternative
   * (Auftrag in sessionStorage, `takePendingPick` nach dem Laden). Der bisherige Entwurf bleibt unverändert.
   */
  async alternativeAsVariant(entry: GenTraceEntry): Promise<string | null> {
    const alt = this.genAlternatives;
    if (!alt || this.readOnly) return null;
    this.peekAlternative(null);
    const ev = await this.duplicate();
    const id = (ev as { _id?: string } | null)?._id;
    if (!id) return null;
    try {
      sessionStorage.setItem(`plotra.altPick.${id}`, JSON.stringify({ zoneId: alt.zoneId, form: entry.form, request: alt.request, at: Date.now() }));
    } catch {
      /* ohne Speicher: die Kopie zeigt den bisherigen Entwurf */
    }
    return id;
  }

  /** nach dem Laden einer Variante: gemerkte Alternative erzeugen (alternativeAsVariant) */
  async takePendingPick(): Promise<void> {
    const key = `plotra.altPick.${this.evaluationId}`;
    let pick: { zoneId: string; form: string; request: GenRequest; at?: number } | null = null;
    try {
      pick = JSON.parse(sessionStorage.getItem(key) ?? 'null');
      sessionStorage.removeItem(key);
    } catch {
      pick = null;
    }
    // die Eingaben der Suche (mit ihren Nachbargebäuden) reisen mit: kein Warten auf die Umgebung der neuen Variante
    if (!pick?.request || Date.now() - (pick.at ?? 0) > 10 * 60_000) return;
    await this.runPick(pick);
  }

  /**
   * Alternative einsetzen: das im Hintergrund durchgerechnete Ergebnis, sonst neu mit genau den Eingaben der Suche. Gibt es die
   * Anordnung nicht mehr (`picked` false), bleibt der Entwurf, wie er ist – sonst stünde statt der gewählten die beste da.
   */
  private async runPick(pick: { zoneId: string; form: string; request: GenRequest }, ready?: ComputeResult): Promise<boolean> {
    const zone = this.objects.find((o): o is ZoneObject => o.id === pick.zoneId && o.type === 'zone');
    if (!zone || this.readOnly) return false;
    this.computing = 'generate';
    try {
      const res = ready ?? (await this.pickResult(zone, pick.request, pick.form, true));
      if (!res) return false;
      if (res.picked === false) {
        notify.info(t('This arrangement can no longer be generated with the current surroundings; the design stays as it is.'));
        return false;
      }
      if (!res.success || !res.plotraObjects?.length) return false;
      this.commit(this.mergeGenerated(res, zone, this.objects));
      if (res.garageJobs?.length) void this.planGarageAfter(zone, pick.request.seed, res);
      if (res.messages?.length) notify.info(res.messages.map((m) => tServer(m.message)).join(' '));
      return true;
    } catch (e) {
      notify.error(tServer((e as Error).message));
      return false;
    } finally {
      this.computing = null;
    }
  }

  // ---------------- Tiefgarage nach dem Generieren (22.11.2026) ----------------
  /** Zonen, deren Tiefgarage gerade geplant wird (Zonen-id → Auftragsnummer); eine neue Generierung verwirft die alte */
  garagePending = $state<Record<string, number>>({});
  private garageSeq = 0;

  /**
   * Tiefgarage zu einer frischen Generierung planen – wie bei Spacio ein eigener Schritt nach den Gebäuden: Browser (Worker) und
   * Server rechnen, das erste Ergebnis gilt; es kommt ohne eigenen Rückgängig-Schritt dazu (gehört zur Generierung). Verworfen, wenn inzwischen neu generiert wurde oder die Gebäude nicht mehr da sind (Rückgängig, Löschen).
   */
  private async planGarageAfter(zone: ZoneObject, seed: number, res: ComputeResult) {
    const jobs = res.garageJobs ?? [];
    const token = ++this.garageSeq;
    this.garagePending = { ...this.garagePending, [zone.id]: token };
    const ids = new Set(res.plotraObjects.map((o) => o.id));
    const buildingIds = jobs.flatMap((j) => j.buildingIds ?? []);
    // vollständig (mit Treppenhaus-Meshes – sie werden die Garagenkerne), nur die Objekte dieser Generierung
    const body = { garageJobs: jobs, plotraObjects: $state.snapshot(this.objects.filter((o) => ids.has(o.id))) as PlotraObject[] };
    const alive = () => this.garagePending[zone.id] === token && buildingIds.every((id) => this.objects.some((o) => o.id === id));
    const t0 = performance.now();
    // Browser (Worker) und Server rechnen dieselbe Engine desselben Stands deterministisch; es gilt, wer zuerst fertig ist – meist der
    // Browser (der Server rechnet etwa achtmal langsamer), dann wird die Serveranfrage abgebrochen. Ohne Worker bleibt der Server.
    const ctrl = new AbortController();
    const local = previewCompute('planDeferredGarage', body).then((r) => (r?.success && r.plotraObjects?.length ? { r, from: 'Browser' } : null));
    const server = computeApi
      .planGarage(this.evaluationId, body, ctrl.signal)
      .then((r) => ({ r, from: 'Server' }))
      .catch(() => null);
    try {
      const first = (await Promise.race([local, server])) ?? (await local) ?? (await server);
      if (!first) throw new Error('garage');
      if (first.from === 'Browser') ctrl.abort();
      console.debug(`[vorschau] Tiefgarage: ${first.from} ${Math.round(performance.now() - t0)} ms`);
      if (!alive()) return;
      const g = first.r;
      this.commit([...this.objects, ...g.plotraObjects], { record: false });
      // der gemerkten Variante die Garage mitgeben (Variantenverlauf setzt sie wieder ein)
      const list = this.variantHistory[zone.id];
      if (list?.[0]?.seed === seed && g.plotraObjects.length)
        this.variantHistory = { ...this.variantHistory, [zone.id]: [{ ...list[0], objects: [...list[0].objects, ...g.plotraObjects] }, ...list.slice(1)] };
      if (g.messages?.length) notify.info(g.messages.map((m) => tServer(m.message)).join(' '));
    } catch {
      if (alive()) notify.error(t('The underground garage could not be planned.'));
    } finally {
      if (this.garagePending[zone.id] === token) {
        const { [zone.id]: _drop, ...rest } = this.garagePending;
        void _drop;
        this.garagePending = rest;
      }
    }
  }

  /**
   * Parcel picker → zone of the current zone type from the union of the selected parcels, rotated so its longest
   * edge runs along the zone's x axis ("Orient site"; the generator lays buildings out in the zone frame).
   */
  createZoneFromParcels() {
    const ring = this.parcels.outline();
    const zone = this.addZoneFromRing(ring, this.zoneTool);
    if (!zone) return;
    this.parcels.clear();
    this.lastTool = this.tool;
    this.setTool('select');
    this.selectedId = zone.id;
  }

  /** Zone of the given type from a world (local metres) ring, oriented along its longest edge. */
  addZoneFromRing(ring: Point2[], zoneTool: ZoneTool, name?: string): PlotraObject | null {
    if (ring.length < 3) return null;
    const frame = orientedZoneFrame(ring);
    const obj = createFromDraw({ kind: 'zone', polygon: ring }, zoneTool, this.objects);
    if (!('footprint' in obj) || obj.footprint?.type !== 'polygon') return null;
    const zone = {
      ...obj,
      footprint: { type: 'polygon' as const, polygon: frame.polygon },
      transformation: { ...obj.transformation, position: frame.position, rotation: frame.rotation },
      properties: { ...obj.properties, ...(name ? { name } : {}) }
    } as PlotraObject;
    this.add([zone]);
    return zone;
  }

  /**
   * Classify the zone's edges as street / neighbour plot from the cadastral parcels (Saxony) and store the half street
   * widths on the zone (`streetHalfWidths`). Abstandsflächen may reach the street middle, not a neighbour plot.
   * Returns the (possibly updated) zone; unchanged when no parcel data is available.
   * Abgeleitete Daten: ohne `persist` nur im Arbeitsstand, gespeichert erst mit der nächsten echten Änderung – sonst löste schon
   * das Öffnen eines Projekts (Abstandsflächen rechnen neu) eine Speicherung aus, die einen Credit kostet (Nutzer 30.11.2026).
   */
  async ensureStreetEdges(zone: ZoneObject, opts: { persist?: boolean } = {}): Promise<ZoneObject> {
    const b = this.project?.contextBounds;
    const ref = this.referencePoint;
    const ring = transformPoints(footprintPolygon(zone.footprint), zone.transformation);
    const n = ring.length;
    const pr = zone.properties;
    // automatisch: Kataster (ALKIS-Verkehrsflächen, Sachsen) und Straßenachsen (überall); ohne Daten die letzte Erkennung
    let auto: number[] | undefined = pr.streetHalfWidthsAuto?.length === n ? pr.streetHalfWidthsAuto : !pr.streetEdges?.some((v) => v !== null) && pr.streetHalfWidths?.length === n ? pr.streetHalfWidths : undefined;
    let names: (string | null)[] | undefined = pr.streetNames?.length === n ? pr.streetNames : undefined;
    if (b && b.length === 4 && ref[0]) {
      const [, roads] = await Promise.all([this.parcels.load(b as [number, number, number, number], ref), fetchMapboxRoads(b as [number, number, number, number], ref)]);
      const parcels = this.parcels.status === 'ready' ? this.parcels.parcels : [];
      if (parcels.length || roads.length) auto = combineStreetHalves(ring, parcels.length ? streetHalfWidths(ring, parcels) : null, streetHalfWidthsFromRoads(ring, roads), parcels);
      if (roads.length) names = streetNamesFromRoads(ring, roads);
    }
    // von Hand gesetzte Kanten gehen vor (Nutzer 26.11.2026)
    const halves = mergeStreetEdges(auto, pr.streetEdges, n);
    const same = (x: number[] | undefined, y: number[] | undefined) => (!x && !y) || (!!x && !!y && x.length === y.length && x.every((h, i) => Math.abs(h - y[i]) < 0.05));
    const sameNames = JSON.stringify(pr.streetNames ?? null) === JSON.stringify(names ?? null);
    if (same(pr.streetHalfWidths, halves) && same(pr.streetHalfWidthsAuto, auto) && sameNames) return zone;
    this.update(zone.id, (o) => ({ ...o, properties: { ...o.properties, streetHalfWidths: halves, ...(auto ? { streetHalfWidthsAuto: auto } : {}), ...(names ? { streetNames: names } : {}) } }) as PlotraObject, { record: false, save: !!opts.persist });
    return (this.objects.find((o) => o.id === zone.id) as ZoneObject) ?? zone;
  }

  /** Kante i eines Grundstücks/Baufelds von Hand: null = automatisch, 0 = Nachbargrundstück, > 0 = Straße (halbe Breite, m) */
  setStreetEdge(zoneId: string, i: number, value: number | null) {
    const z = this.objects.find((o) => o.id === zoneId);
    if (!z || z.type !== 'zone') return;
    const n = footprintPolygon(z.footprint).length;
    const manual = Array.from({ length: n }, (_, k) => (z.properties.streetEdges?.length === n ? (z.properties.streetEdges[k] ?? null) : null));
    manual[i] = value;
    const auto = z.properties.streetHalfWidthsAuto;
    const halves = mergeStreetEdges(auto, manual, n);
    this.update(zoneId, (o) => ({ ...o, properties: { ...o.properties, streetEdges: manual.some((v) => v !== null) ? manual : undefined, streetHalfWidths: halves } }) as PlotraObject);
  }

  setShowSetbacks(v: boolean) {
    this.showSetbacks = v;
    storage.set('showSetbackAreas', v);
    // Das Ergebnis bleibt: die Prüfung läuft in Baukörper und Auswerten auch bei ausgeblendeten Flächen (Viewport)
  }

  /**
   * Vor der ersten Nachricht an den Assistenten (Projektbeschreibung, Dok. 88): Straßenkanten und -namen der Grundstücke
   * bestimmen und speichern, damit der Agent auf dem Server sie kennt („Ecke Wilsdruffer Straße“). Höchstens ~6 s.
   */
  async prepareForAgent(): Promise<void> {
    if (this.readOnly) return;
    const work = (async () => {
      for (let k = 0; k < 40 && !this.evaluation; k++) await new Promise((r) => setTimeout(r, 100));
      for (const z of this.objects) {
        if (z.type !== 'zone' || (z.properties?.type !== 'site-boundary' && z.properties?.type !== 'generative-zone')) continue;
        try {
          // der Agent auf dem Server liest die gespeicherten Straßennamen: hier bewusst speichern
          await this.ensureStreetEdges(z as ZoneObject, { persist: true });
        } catch {
          /* ohne Kartendaten */
        }
      }
      if (this.saveState === 'dirty') await this.flush();
    })();
    await Promise.race([work, new Promise((r) => setTimeout(r, 6000))]);
  }

  private setbackCtrl: AbortController | null = null;
  /** Recompute the setback areas (called debounced by the viewport while the layer is on). */
  async refreshSetbacks() {
    this.setbackCtrl?.abort();
    const ctrl = new AbortController();
    this.setbackCtrl = ctrl;
    this.setbacksLoading = true;
    try {
      // Straßenkanten jedes Grundstücks bzw. Baufelds bestimmen (Kataster + Straßenachsen; zwischengespeichert): eine Fläche
      // darf bis zur Straßenmitte reichen (Nutzer 26.11.2026: bisher nur beim Generieren ermittelt, sonst galt die Straße
      // als Nachbargrundstück)
      for (const z of this.objects) {
        if (ctrl.signal.aborted) return;
        if (z.type !== 'zone' || (z.properties?.type !== 'site-boundary' && z.properties?.type !== 'generative-zone')) continue;
        try {
          await this.ensureStreetEdges(z as ZoneObject);
        } catch {
          /* ohne Kataster/Straßen: Kanten wie gespeichert */
        }
      }
      if (ctrl.signal.aborted) return;
      const objects = this.objects.filter((o) => o.type === 'building' || o.type === 'zone');
      // Tiefe nach dem Landesrecht des Standorts (Faktor, Mindestmaß, MV feste Tiefe je Gebäudeklasse); ohne Land MBO
      const law = setbackLawOf(detailedPlans.law?.land ?? null);
      const res = await computeApi.setbackCheck(
        $state.snapshot(objects) as PlotraObject[],
        {
          factor: law.factor, minDepth: law.minDepth, ...(law.depthByGK ? { depthByGK: law.depthByGK } : {}),
          ...(this.setbackOverlap ? { overlapSameBuilding: true } : {}), ...(this.setbackProjections ? { projections: true, land: detailedPlans.law?.land ?? null } : {}),
        },
        ctrl.signal,
        this.contextSolids()
      );
      if (!ctrl.signal.aborted) this.setbacks = res;
    } catch {
      if (!ctrl.signal.aborted) this.setbacks = null;
    } finally {
      if (!ctrl.signal.aborted) this.setbacksLoading = false;
    }
  }

  /**
   * Sichtbare Bestandsbäume nahe einer Zone (lokale Meter) mit Kronendurchmesser, Höhe und Quelle – für den Baumschutz des
   * Generators. Ausgeblendete Bäume gelten als entfernt.
   */
  contextTreesNear(zone: ZoneObject, reach = 25): { id: string; position: Point2; height: number; crownDiameter?: number; source?: string }[] {
    const raw = this.contextTrees.entities;
    if (!raw.length || !this.referencePoint[0]) return [];
    const ring = transformPoints(footprintPolygon(zone.footprint), zone.transformation);
    const xs = ring.map((p) => p.x);
    const ys = ring.map((p) => p.y);
    const [x0, x1, y0, y1] = [Math.min(...xs) - reach, Math.max(...xs) + reach, Math.min(...ys) - reach, Math.max(...ys) + reach];
    return normalizeContextTrees(raw, this.referencePoint)
      .map((t, i) => ({ t, source: raw[i]?.source }))
      .filter(({ t }) => !t.hidden && t.position.x >= x0 && t.position.x <= x1 && t.position.y >= y0 && t.position.y <= y1)
      .map(({ t, source }) => ({ id: t.id, position: { x: t.position.x, y: t.position.y }, height: t.height, ...(t.crownDiameter ? { crownDiameter: t.crownDiameter } : {}), ...(source ? { source } : {}) }));
  }

  /**
   * Visible context (neighbour) buildings as solids for the Abstandsflächen: footprint in local metres and the wall
   * height H. LoD2 buildings: eaves height + ⅓ of the roof height (pitch < 70°, like our own roofs); others: their
   * height (map data, roof shape unknown).
   */
  contextSolids(): ContextSolidJson[] {
    if (!this.contextBuildings.entities.length || !this.referencePoint[0]) return [];
    return normalizeContextBuildings(this.contextBuildings.entities, this.referencePoint)
      .filter((c) => !c.hidden && c.polygon.length >= 3 && c.height > 0.5)
      .map((c) => {
        let h = c.height; // top edge above ground (also for parts with a raised base)
        const roofPts = (c.surfaces ?? []).filter((s) => s.roof).flatMap((s) => s.pts);
        if (roofPts.length) {
          const eaves = Math.min(...roofPts.map((p) => p.z));
          const ridge = Math.max(...roofPts.map((p) => p.z));
          if (ridge > eaves + 0.3) h = eaves + (ridge - eaves) / 3;
        }
        return { id: c.id, polygon: c.polygon.map((p) => ({ x: p.x, y: p.y })), height: Math.max(0, h) };
      });
  }

  setBasemap(v: Basemap) {
    this.basemap = v;
    storage.set('basemapStyle', v);
  }
  setTerrainMode(v: TerrainMode) {
    this.terrainMode = v;
    storage.set('terrainMode', v);
  }

  /**
   * Target unit mix of the scenario: the generation targets stored on the detailed buildings, weighted by their unit
   * count (buildings of different zones may have different targets); default mix without buildings.
   */
  get mixTarget(): { name: string; percentage: number }[] {
    const acc = new Map<string, number>();
    let weight = 0;
    for (const o of this.objects) {
      if (o.type !== 'building' || o.detailing.type !== 'detailed') continue;
      const dist = o.targets?.targetUnitDistribution?.targetDistribution;
      if (!dist?.length) continue;
      const w = Math.max(1, this.stats.buildings.find((b) => b.buildingId === o.id)?.units ?? 1);
      // raw percentages (not normalised), so editing one share does not rescale the others
      for (const e of dist) acc.set(e.name, (acc.get(e.name) ?? 0) + w * Math.max(0, e.percentage));
      weight += w;
    }
    if (!weight) return DEFAULT_UNIT_DISTRIBUTION.map((e) => ({ ...e }));
    return [...acc].map(([name, v]) => ({ name, percentage: Math.round((10 * v) / weight) / 10 }));
  }

  /**
   * Set the target unit mix of the scenario: all detailed buildings AND the saved generator targets of every zone –
   * one target mix for Kennzahlen, optimiser and the next Generate (Dok. 74 §6.3). Recorded for undo, no regeneration.
   */
  setMixTarget(dist: { name: string; percentage: number }[]) {
    const target = { targetDistribution: dist.map((e) => ({ name: e.name, percentage: Math.max(0, Math.round(e.percentage)) })) };
    if (this.objects.some((o) => o.type === 'building' && o.detailing.type === 'detailed' && !o.properties?.isLocked))
      this.commit(
        this.objects.map((o) =>
          o.type === 'building' && o.detailing.type === 'detailed' && !o.properties?.isLocked ? ({ ...o, targets: { ...(o.targets ?? {}), targetUnitDistribution: target } } as PlotraObject) : o
        )
      );
    for (const [zoneId, z] of Object.entries(this.generatorTargets?.zones ?? {})) {
      if (!z?.inputs) continue;
      void this.saveGeneratorTargets(zoneId, { ...(z.inputs as GenerateOnParcelInputs), targetUnitDistribution: target }, z.preset);
    }
  }

  /** "Optimize unit mix": choose unit variants per block towards the target mix (engine mixOptimizer). */
  async optimizeUnitMix(): Promise<boolean> {
    const target = this.mixTarget;
    const optimisable = (o: PlotraObject) => o.type === 'building' && o.detailing.type === 'detailed' && !o.properties?.isLocked && o.properties?.isVisible !== false;
    const buildings = this.objects.filter(optimisable);
    if (!buildings.length) {
      notify.info(t('There are no buildings with unit plans to optimise.'));
      return false;
    }
    // units of the other buildings count towards the mix but stay unchanged
    const fixed = computeScenarioStatistics(this.objects.filter((o) => !optimisable(o))).quantities.unitsByType;
    this.computing = 'building';
    try {
      const res = await computeApi.optimizeUnitMix({
        projectId: this.projectId,
        buildings: persistable(buildings),
        targetUnitDistribution: { targetDistribution: target },
        userProjectDefaults: this.globalInputs,
        fixedCounts: fixed
      });
      if (!res.success) {
        notify.error(tServer(res.messages?.[0]?.message) || t('The unit mix could not be optimised.'));
        return false;
      }
      if (!res.changedBlocks) {
        notify.info(t('The unit mix is already as close to the target as the buildings allow ({p} %).', { p: Math.round(res.complianceAfter * 100) }));
        return true;
      }
      const byId = new Map(res.plotraObjects.map((o) => [o.id, o]));
      this.commit(this.objects.map((o) => byId.get(o.id) ?? o));
      notify.success(t('Unit mix compliance {a} % → {b} % ({n} building sections changed).', { a: Math.round(res.complianceBefore * 100), b: Math.round(res.complianceAfter * 100), n: res.changedBlocks }));
      return true;
    } catch (e) {
      const err = e as ApiError;
      if (err.status === Status.RequiresPlanUpgrade) openUpgrade(this.creditTrigger());
      else notify.error(tServer(err.message));
      return false;
    } finally {
      this.computing = null;
    }
  }

  setShowParcels(v: boolean) {
    this.showParcels = v;
    storage.set('showParcelBoundaries', v);
  }

  setShowFestsetzungen(v: boolean) {
    this.showFestsetzungen = v;
    storage.set('showFestsetzungen', v);
  }

  setTool(t: Tool) {
    this.tool = t;
    this.transformMode = 'none';
  }
  setBuildingMode(m: BuildingMode) {
    this.buildingMode = m;
    storage.set('footprintGeometryMode', m);
  }
  setDrawAlignment(a: Alignment) {
    this.drawAlignment = a;
    storage.set('drawAlignment', a);
  }
  setDrawWidth(w: number) {
    if (!Number.isFinite(w)) return;
    const v = Math.max(3, Math.min(60, Math.round(w * 10) / 10));
    this.drawWidth = v;
    storage.set('drawWidth', v);
  }
}
