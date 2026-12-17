<script lang="ts">
  import { pickParcel } from '../lib/workspace/parcels.svelte';
  import { festsetzungen } from '../lib/workspace/festsetzungen.svelte';
  import { projectLoad } from '../lib/workspace/projectLoad.svelte';
  // 3D-Viewport: SceneView, Kontext, Bodentextur, Auswahl, Zeichnen, Verschieben/Drehen, Sonne/Analyse.
  import { nextSectionOnClick, sectionFocus } from '../lib/workspace/sectionFocus.svelte';
  import { onMount, onDestroy, untrack } from 'svelte';
  import { plan } from '../lib/workspace/planState.svelte';
  import ReglerSpur from '../components/ui/ReglerSpur.svelte';
  import { SceneView, type EditHandle } from '../lib/scene/SceneView';
  import { buildingHeight } from '../lib/workspace/statistics';
  import { basicFloors } from '../lib/workspace/factory';
  import { footprintDepths, polylineToPolygon } from '../lib/util/geo';
  import { snapDraggedCorner } from '../lib/scene/snap';
  import { pushPointOnWall } from '../lib/workspace/contextBuildings.svelte';
  import { axisRect, sectionAxis, sectionOutline, sectionWalls } from '../lib/workspace/sectionFaces';
  import { pointInPolygon } from '../lib/util/geo';
  import type { BuildingObject, ParkingObject, TerrainModObject, ZoneObject } from '../lib/types';
  import { buildingDetailOf } from '../lib/types';
  import { garageLayout, garageSizeProps } from '@plotra/engine/garage';
  import { followRamp, rampSiteOf } from '../lib/workspace/garageRamp';
  import { stackOps, stackParts, type StackOp } from '@plotra/engine/stack';
  import { streetEdgesOf } from '../lib/workspace/parkingLayout';
  import { streetViewpoint } from '../lib/workspace/streetView';
  import { PHOTOREAL_SOURCE } from '../lib/config';
  import { composeGroundTexture } from '../lib/scene/mapTiles';
  import { loadOrthoTexture } from '../lib/scene/orthoTexture';
  import { loadBridgeDecks, loadOfficialDem } from '../lib/scene/officialDem';
  import { buildBridgeDecks } from '../lib/scene/bridgeDecks';
  import { loadDem, overlayTerrain, type TerrainMode } from '../lib/scene/terrain';
  import { computeAnalysis, drawAnalysis, isAnalysisMode, type AnalysisLayer, type AnalysisMode } from '../lib/scene/terrainAnalysis';
  import type { GeoBounds, LonLat } from '../lib/analysis/geoGrid';
  import { blurHeights, demSampler, type HeightFn } from '../lib/scene/relief';
  import { applyTerrainMods, massBalance, meanHeightIn, type TerrainMod } from '../lib/scene/terrainMod';
  import { basemapPixelsPerMeter, renderModelBasemap, renderVectorBasemap } from '../lib/scene/vectorBasemap';
  import { drawContours, drawPaperGrain, engraveRoads, engravingParams, lightTravel } from '../lib/scene/modelPlate';
  import type { Dem } from '../lib/scene/terrain';
  import { SceneLayers } from '../lib/scene/layers/sceneLayers.svelte';
  import { ReferenceSync, cornerScale, isImageOverlay, overlayCorners, overlaySize, scaleOverlay, type ImageOverlayObject } from '../lib/scene/layers/imageOverlays';
  import { notify } from '../lib/stores/ui';
  import { t } from '../lib/i18n/index.svelte';
  import { fetchMapboxBuildings, normalizeContextBuildings, normalizeContextTrees } from '../lib/scene/contextData';
  import { drawSurroundFootprints } from '../lib/scene/surroundFootprints';
  import { DrawTool, type DrawResult } from '../lib/scene/drawTool';
  import { joinDrawnBuilding } from '../lib/workspace/joinBuildings';
  import { buildAnalysisOverlay } from '../lib/scene/sunAnalysis';
  import { buildSolarOverlay, pickSolarFace } from '../lib/scene/solarOverlay';
  import { solarState } from '../lib/workspace/solarState.svelte';
  import { toggleSolarFace } from '../lib/workspace/solarSettings';
  import { computeUnitSun } from '../lib/workspace/unitSun';
  import { environmentData } from '../lib/workspace/environmentData.svelte';
  import { facadeStrips } from '../lib/workspace/environment';
  import { buildingFacade, simpleFacade, type FacadeMeshes } from '../lib/scene/facade3d';
  import { atticWindowsRoof } from '../lib/scene/attic';
  import { skeletonRoofsReady } from '../lib/scene/skeletonRoof';
  import { resolveDesign, wallMats, type FacadeDesign } from '../lib/scene/facadeDesign';
  import { facadeContextOf } from '../lib/workspace/facadeContext';
  import { guardLawOf } from '../lib/workspace/guardLaw';
  import { daylightLawOf, dimRoomKeys } from '../lib/workspace/daylightLaw';
  import { detailedPlans } from '../lib/workspace/detailedPlans.svelte';
  import { effectivePlans } from '../lib/workspace/effectivePlans.svelte';
  import { officeFacadePlans } from '../lib/workspace/officeFacadePlans.svelte';
  import { planKey } from '../lib/workspace/adoptPlan';
  import { getWorkspace } from '../lib/workspace/context';
  import { createFromDraw } from '../lib/workspace/factory';
  import { crownFor, parkTrees, pointsAlong, vegetationObstacles, type PlacedTree } from '../lib/workspace/vegetation';
  import { projectApi, shareApi } from '../lib/api/endpoints';
  import { lonLatToLocal, localToLonLat, centroid, footprintPolygon, transformPoints, blockPolygon } from '../lib/util/geo';
  import { sunPosition, sunDirectionENU, localTimeToUTC } from '../lib/solar';
  import type { ContextBuildingNormalized, Point2 } from '../lib/types';
  import MeasureOverlay from './MeasureOverlay.svelte';
  import PlanScaleOverlay from './PlanScaleOverlay.svelte';
  import { planFitter } from '../lib/workspace/planFit.svelte';
  import { cadWorldPaths, closedPathAt, isCadOverlay, type CadOverlayObject } from '../lib/cad/cadOverlay';
  import { isModelOverlay } from '../lib/scene/modelImport';
  import { cadTools } from '../lib/cad/cadTools.svelte';
  import PlanBriefCard from './PlanBriefCard.svelte';
  import { planBrief } from '../lib/workspace/planBrief.svelte';
  import SiteMapScene from './location/SiteMapScene.svelte';
  import { siteMap } from '../lib/workspace/siteMap.svelte';
  import { moveTarget, normalizeDeg, parseAngle, parseLength, typedKey } from '../lib/scene/numericEntry';
  import { formatNumber } from '../lib/util/math';
  import { complexCenter, complexIdOf } from '../lib/workspace/complexes';
  import { IsoSnapshot } from '../lib/workspace/isoSnapshot';
  import { theme } from '../lib/stores/theme.svelte';
  import { mapPaletteFor, type ModelStyle } from '../lib/mapPalette';
  import { queryClient, qk } from '../lib/query';
  import { garageTick } from '../lib/engine/garageJobs.svelte';
  import { floorAt, floorSlots, nextFloorSelection, roofOf, type FloorSelection } from '../lib/workspace/floorUse';
  import { toast as uiToast } from '../lib/stores/ui';
  import { useDrag, USE_MIME, endUseDrag } from '../lib/workspace/useDrag.svelte';
  import { floorUsesOf, useOf } from '@plotra/engine/uses';
  import { isOfficeBuilding, lodgingFacadeOf, lodgingWindowsOf } from '../lib/scene/officeFacade';
  import { OFFICE_DEFAULT_ORDER } from '../lib/scene/facadeOrders';

  interface Props {
    onContextLoaded?: (b: ContextBuildingNormalized[]) => void;
    onContextSelect?: (c: { id: string; height: number; area: number } | null) => void;
  }
  let { onContextLoaded, onContextSelect }: Props = $props();


  const ws = getWorkspace();
  let host: HTMLDivElement | undefined = $state();
  let view: SceneView | null = null;
  /** Grundrissblatt deckt die Szene ab: 3D pausiert (SceneView.setSuspended) */
  let viewReady = $state(false);
  $effect(() => { const covered = ws.step === 'plans' && !!plan.sheet; if (viewReady) view?.setSuspended(covered); });
  let draw: DrawTool | null = null;
  let contextBuildings: ContextBuildingNormalized[] = [];
  let boundsKey = '';
  /** Boden-Signatur ohne Farbmodus (nur der Modus geändert → altes Kartenbild bis zum neuen stehen lassen) und Lauf-Nummer */
  let groundSig = '';
  let groundSeq = 0;
  /**
   * Modellplatte (Modellarten Stufe 2): unbearbeitetes Kartenbild, Straßenmaske und Höhenmodell der zuletzt gezeichneten
   * Platte – bei einem Sonnenwechsel wird nur die Gravur neu gerechnet (Schatten der Straßenkanten folgt der Sonne).
   */
  let plateSrc: { seq: number; base: HTMLCanvasElement; mask: HTMLCanvasElement | null; dem: Dem | null; model: ModelStyle; ppm: number; terrainMode: TerrainMode; sunKey: string; detail: boolean } | null = null;
  let plateTimer: ReturnType<typeof setTimeout> | undefined;
  /** Bodenbild ohne abgeleitete Analyse (TWI, HAND, Wärme, Blau-Grün): darauf wird die Analyse gelegt, sobald sie fertig ist */
  let groundBase: { seq: number; canvas: HTMLCanvasElement } | null = null;
  /** zuletzt gerechnete Geländeanalyse; gilt für Modus und Grenzen (boundsKey), nicht für einen Bodenlauf */
  let analysis: { key: string; mode: AnalysisMode; bounds: GeoBounds; sig: string; layer: AnalysisLayer } | null = null;
  /** Signatur der zuletzt angeforderten Analyse (ältere Ergebnisse verfallen) */
  let analysisWanted = '';
  let down: { x: number; y: number; t: number } | null = null;
  let drag: { id: string; start: Point2; pos: Point2; rot: number; center: Point2; startAngle: number } | null = null;
  // Verschieben/Drehen mit Bezugspunkt (Nutzer 11.11.2026, wie im CAD): Verschieben = Basispunkt, dann Zielpunkt;
  // Drehen = Drehpunkt, Bezugsrichtung, Zielrichtung. Jeder Punkt rastet an Ecken/Kanten ein (Alt: frei), Shift beim
  // Drehen: 15°-Schritte.
  // Zahleneingabe (Nutzer-ToDo 13.11.2026): nach dem Basispunkt einen Abstand in m bzw. beim Drehen einen Winkel in °
  // eintippen, Enter bestätigt (typed = Eingabepuffer, cursor = letzter Zeigerpunkt = Richtung beim Verschieben).
  // parts: Ausgangslage aller bewegten Objekte (ganz gewählter Gebäudeverbund, Dok. 69: alle Teile; sonst nur das gewählte)
  let xf = $state<{ id: string; pos: Point2; rot: number; parts: { id: string; pos: Point2; rot: number }[]; base?: Point2; pivot?: Point2; refAngle?: number; cursor?: Point2; typed?: string } | null>(null);
  let xfLast: PointerEvent | null = null;
  let measure: MeasureOverlay | undefined = $state();
  let planScale: PlanScaleOverlay | undefined = $state();
  // Einmess-Modus endet mit dem Werkzeug „Messen“
  $effect(() => {
    if (ws.tool !== 'measure' && planFitter.calibrating) untrack(() => (planFitter.calibrating = null));
  });
  const xfHint = $derived(
    !xf && ws.transformMode === 'none'
      ? null
      : ws.transformMode === 'move'
        ? xf?.base
          ? t('Move: click the target point, or type a distance in m and press Enter (Alt: no snapping, Esc: cancel)')
          : t('Move: click the base point, e.g. a corner')
        : ws.transformMode === 'rotate'
          ? !xf?.pivot
            ? t('Rotate: click the pivot point, e.g. a corner – or type an angle in ° and press Enter')
            : xf.refAngle === undefined
              ? t('Rotate: click a point of the reference direction, or type an angle in ° and press Enter')
              : t('Rotate: click the new direction, or type an angle in ° and press Enter (Shift: 15° steps, Esc: cancel)')
          : null
  );
  // direct editing – handle being dragged (height / section / corner) and context building being moved
  let handleDrag: { h: EditHandle; value: number | null; vertex: Point2 | null; ramp?: Point2[] | null; z0?: number | null } | null = null;
  let ctxMove: { id: number; start: Point2; d: Point2 } | null = null;
  let editLabel = $state<{ x: number; y: number; text: string } | null>(null);

  // ---- Gelände: Glättung, Geländemodellierung, Höhenlinien (04.12.2026, nach Hektar) ----
  const smoothCache = new WeakMap<Dem, Dem>();
  function smoothedDem(d: Dem): Dem {
    let s = smoothCache.get(d);
    if (!s) {
      s = { ...d, heights: blurHeights(d.heights, d.width, d.height, 2.5 / Math.max(0.25, d.mx)) };
      smoothCache.set(d, s);
    }
    return s;
  }
  /** Bestandsgelände (Höhe über dem Bezugspunkt), ohne Geländemodellierung; null ohne 3D-Gelände */
  let baseRelief: HeightFn | null = null;
  /** Geländemodellierungen der Szene als Rechenflächen (Plateauhöhe relativ zum Bezugspunkt) */
  function terrainMods(objs = ws.objects, datum = ws.terrainDatum): (TerrainMod & { id: string })[] {
    if (datum == null) return [];
    return objs
      .filter((o): o is TerrainModObject => o.type === 'terrainMod' && o.properties.isVisible !== false && o.footprint?.type === 'polygon')
      .map((o) => ({
        id: o.id,
        polygon: transformPoints(o.footprint.polygon, o.transformation),
        z: o.properties.level - datum,
        slope: o.properties.slope,
        mode: o.properties.mode,
        profile: o.properties.profile ?? 'straight',
        width: o.properties.width
      }));
  }
  /** Relief der Szene = Bestand mit allen Geländemodellierungen; dazu die Massenbilanz je Fläche */
  function applyRelief() {
    if (!view || !baseRelief) return;
    const mods = terrainMods();
    view.setContours(untrack(() => ws.showContours));
    view.setRelief(mods.length ? applyTerrainMods(baseRelief, mods) : baseRelief);
    const bal: typeof ws.terrainBalance = {};
    mods.forEach((m, i) => (bal[m.id] = massBalance(applyTerrainMods(baseRelief!, mods.slice(0, i)), m)));
    ws.terrainBalance = bal;
  }
  // nur neu aufbauen, wenn sich eine Geländemodellierung geändert hat (nicht bei jedem anderen Objekt)
  let terrainKey = '';
  $effect(() => {
    const key = JSON.stringify(terrainMods(ws.objects, ws.terrainDatum));
    if (key === terrainKey) return;
    terrainKey = key;
    untrack(() => applyRelief());
  });
  $effect(() => {
    const on = ws.showContours;
    view?.setContours(on);
  });
  /** Höhenlinie unter dem Mauszeiger (Auswahlwerkzeug, über freiem Gelände) */
  let contourLabel = $state<{ x: number; y: number; text: string } | null>(null);
  let hoverRaf = 0;

  onMount(() => {
    if (!host) return;
    view = new SceneView(host);
    view.setTheme(theme.dark);
    view.setModelStyle(ws.modelStyle, { trees: ws.modelTrees, detail: ws.modelDetail });
    view.onCameraChange = () => (ws.compassDeg = view!.azimuthDeg);
    ws.view = view;
    viewReady = true;
    projectLoad.done('scene');
    if (import.meta.env.DEV) Object.assign(window, { __plotraView: view, __plotraWs: ws });
    // pedestrian view: key release and the mouse wheel (steps forward/back)
    const up = (e: KeyboardEvent) => {
      if (view?.walking) view.walkKey(e.key, false);
    };
    const wheel = (e: WheelEvent) => {
      if (!view?.walking) return;
      e.preventDefault();
      e.stopPropagation();
      view.walkStep(-Math.sign(e.deltaY) * 1.5);
    };
    window.addEventListener('keyup', up);
    host.addEventListener('wheel', wheel, { passive: false, capture: true });
    return () => {
      window.removeEventListener('keyup', up);
      host?.removeEventListener('wheel', wheel, { capture: true } as EventListenerOptions);
    };
  });

  // camera field of view (View options)
  $effect(() => {
    const f = ws.cameraFov;
    untrack(() => view?.setFov(f));
  });
  $effect(() => {
    const e = ws.eyeHeight, tp = ws.twoPoint;
    untrack(() => {
      view?.setEyeHeight(e);
      view?.setTwoPoint(tp);
    });
  });

  // Explosionsaxonometrie (explodeView.ts): Geschosse um Index × Ebenenabstand anheben, gleitend
  $effect(() => {
    const on = ws.explode, sp = ws.explodeSpacing;
    untrack(() => view?.setExplode(on, sp));
  });

  // pedestrian view off (toolbar button, Esc) → back to the previous camera
  $effect(() => {
    const m = ws.walkMode;
    if (m === 'off' && view?.walking) untrack(() => view?.stopWalk());
  });
  onDestroy(() => {
    clearTimeout(plateTimer);
    void ws.contextBuildings.flush();
    void ws.contextTrees.flush();
    void ws.referenceSync?.flush();
    ws.referenceSync = null;
    ws.sceneLayers?.dispose();
    ws.sceneLayers = null;
    draw?.dispose();
    view?.dispose();
    ws.view = null;
  });

  // ---- Isometrie für die Projektübersicht: nach dem Öffnen und nach dem Speichern (gedrosselt, im Leerlauf) ----
  const canStoreIso = () => !ws.readOnly && !ws.shareToken && !!ws.project?.userPermissions?.includes('UPDATE:PROJECT');
  const iso = new IsoSnapshot({
    capture: () => view?.captureIso() ?? null,
    upload: async (image) => {
      await projectApi.saveIsoImage(ws.projectId, image);
      void queryClient.invalidateQueries({ queryKey: qk.projects });
    },
    ready: () => !!view && canStoreIso() && !projectLoad.open && ws.saveState === 'saved' && !view.walking && document.visibilityState === 'visible'
  });
  onDestroy(() => iso.dispose());
  // Nur nach echtem Speichern aufnehmen: hat das Projekt beim Öffnen schon ein Übersichtsbild (der Server liefert nur Bilder im
  // aktuellen Stil), wird ohne Änderung nicht neu aufgenommen – die Aufnahme legt das Gelände ab und wieder auf und blockierte nach dem
  // Öffnen ≈ 0,3 s den Hauptthread (Messung 14.12.2026), auch wenn nur die Objektliste neu zugewiesen wurde.
  let isoTrack: { projectId: string; saved: boolean } | null = null;
  $effect(() => {
    // gespeicherter Stand (auch direkt nach dem Laden) bzw. geänderte Objekte → Aufnahme nach der Ruhezeit
    const state = ws.saveState;
    void ws.objects;
    untrack(() => {
      if (isoTrack?.projectId !== ws.projectId) isoTrack = { projectId: ws.projectId, saved: false };
      if (state !== 'saved') {
        isoTrack.saved = true;
        return;
      }
      if (projectLoad.open || !ws.project) return;
      if (!isoTrack.saved && ws.project.isoImage) return;
      if (canStoreIso()) iso.schedule();
    });
  });

  // Farbmodus der Szene (Farbkonzept B): Himmel, Gelände, Umgebung, Auswahlumriss; das Kartenbild baut der Boden-Effekt neu
  $effect(() => {
    const dark = theme.dark;
    untrack(() => view?.setTheme(dark));
  });
  // Modellart (Karte, Weiß-, Holz-, Konzeptmodell): Farben, Licht, Bäume; die Platte zeichnet der Boden-Effekt neu
  $effect(() => {
    const model = ws.modelStyle;
    const trees = ws.modelTrees;
    const detail = ws.modelDetail;
    untrack(() => {
      view?.setModelStyle(model, { trees, detail });
      // Materialstruktur umgeschaltet: nur die Platte neu zusammensetzen (Kartenbild und Höhenmodell bleiben)
      const src = plateSrc;
      if (view && src && src.detail !== detail && src.seq === groundSeq) {
        src.detail = detail;
        view.replaceGroundTexture(composePlate(src, sunENU()));
      }
    });
  });

  // ---- Boden + Kontext (einmal pro Projekt/Bounds) ----
  $effect(() => {
    const dark = theme.dark;
    const model = ws.modelStyle;
    const p = ws.project;
    const ref = ws.referencePoint;
    const style = ws.basemap;
    const terrainMode = ws.terrainMode;
    const relief3d = ws.terrain3d;
    if (!view || !p?.contextBounds || p.contextBounds.length !== 4) {
      // Projekt ohne Projektgebiet: Karte und Umgebung fallen im Ladebild weg
      if (view && p) untrack(() => (projectLoad.skip('ground'), projectLoad.skip('context')));
      return;
    }
    const b = p.contextBounds as [number, number, number, number];
    const min = lonLatToLocal(b[0], b[1], ref);
    const max = lonLatToLocal(b[2], b[3], ref);
    const w = max.x - min.x;
    const h = max.y - min.y;
    const center = { x: (min.x + max.x) / 2, y: (min.y + max.y) / 2 };
    const key = b.join(',') + ref.join(',');
    const first = key !== boundsKey;
    boundsKey = key;
    const sig = `${key}|${style}|${terrainMode}|${relief3d}`;
    const themeOnly = sig === groundSig;
    groundSig = sig;
    const seq = ++groundSeq;
    if (!themeOnly) view.setGround(w, h, null, center);
    if (first) view.resetView();
    untrack(() => {
      if (!view) return;
      if (!ws.sceneLayers && ref[0] !== 0) {
        const layers = new SceneLayers(view, ws.projectId, () => ws.referencePoint, !!ws.shareToken, {
          get: () => ws.objects.filter(isImageOverlay) as ImageOverlayObject[],
          setStackIndices: (m) =>
            ws.commit(
              ws.objects.map((o) => (m.has(o.id) ? ({ ...o, properties: { ...o.properties, stackIndex: m.get(o.id) } } as typeof o) : o)),
              { record: false }
            )
        });
        ws.referenceSync = new ReferenceSync(() => ws.referencePoint, !ws.shareToken && !ws.readOnly);
        view.onImageOverlayError = () => notify.error(t('Failed to load image from URL'));
        ws.sceneLayers = layers;
        void layers.initialize();
      }
      ws.sceneLayers?.setTerrain({ key, w, h, center, bounds: b });
    });
    // base map: vector-rendered terrain texture; satellite / street map as raster tiles
    const ppm = basemapPixelsPerMeter(w, h);
    // Modellarten (Stufe 2): Kartenbild mit Straßenmaske für die vertieften Straßen; Höhenschichten im Holz- und Weißmodell
    // amtliches Luftbild (DOP) wie Satellit behandeln; ohne Dienst oder bei Fehlern bleibt das Mapbox-Satellitenbild
    const aerial = style === 'satellite' || style === 'ortho';
    const plate = model !== 'map' && !aerial && style !== 'streets';
    let mask: HTMLCanvasElement | null = null;
    // gelesen (nicht untrack): kommt das Verzeichnis nach dem ersten Bild, wird der Boden mit dem Luftbild neu aufgebaut
    const orthoOk = style === 'ortho' && !ws.shareToken && ws.orthoServices.length > 0;
    if (style !== 'ortho' || !orthoOk) untrack(() => (ws.orthoShown = null));
    const tex =
      orthoOk
        ? loadOrthoTexture(ws.projectId, 'site').then((o) => {
            if (seq === groundSeq) ws.orthoShown = o?.service ?? null;
            return o?.canvas ?? composeGroundTexture(b, 'mapbox/satellite-v9', 7168);
          })
        : aerial
        ? composeGroundTexture(b, 'mapbox/satellite-v9', 7168) // pure aerial imagery without labels, high resolution
        : style === 'streets'
          ? composeGroundTexture(b, 'mapbox/streets-v12', 6144)
          : plate
            ? renderModelBasemap(b, Math.round(w * ppm), Math.round(h * ppm), model).then((r) => ((mask = r?.mask ?? null), r?.canvas ?? null))
            : renderVectorBasemap(b, Math.round(w * ppm), Math.round(h * ppm), dark, model);
    // terrain analysis (elevation / slope) over the base map; the DEM is cached per bounds
    const wantDem = terrainMode !== 'none' || relief3d;
    if (wantDem) untrack(() => (ws.terrainLoading = true));
    const coarseDem = wantDem || (plate && (model === 'wood' || model === 'white' || model === 'presentation')) ? loadDem(b) : Promise.resolve(null);
    // 3D-Gelände: amtliches DGM1 (Dämme, Einschnitte, Unterführungen) wo verfügbar, sonst die groben Terrain-Tiles
    const fineDem = relief3d && !ws.shareToken ? loadOfficialDem(ws.projectId) : Promise.resolve(null);
    const dem = Promise.all([coarseDem, fineDem]).then(([c, f]) => (relief3d && f ? f : c));
    untrack(() => projectLoad.start('ground'));
    void Promise.allSettled([tex, dem]).then(() => projectLoad.done('ground'));
    if (import.meta.env.DEV) {
      const t0 = Date.now();
      void Promise.resolve(tex).then((c) => console.info(`[Ladebild] Kartentextur nach ${Date.now() - t0} ms`, !!c));
      void dem.then((d) => console.info(`[Ladebild] Höhenmodell nach ${Date.now() - t0} ms`, !!d));
    }
    void Promise.all([tex, dem]).then(([canvas, d]) => {
      if (!view || boundsKey !== key || seq !== groundSeq) return;
      ws.terrainLoading = false;
      if (d && wantDem) ws.terrainDem = d;
      // 3D terrain: heights relative to the reference point (the scenario origin stays at 0)
      if (relief3d && d) {
        // DGM1 für die Darstellung weichzeichnen (σ 2,5 m): Meter-Rauschen und Flecken weg, Dämme und Hänge bleiben
        const sample = demSampler('resolutionM' in d ? smoothedDem(d) : d);
        const h0 = sample(ref[0], ref[1]);
        // h0 is the reference point's absolute elevation above sea level (NN) from the DEM: the datum for height labels
        view.setReliefDatum(h0);
        const fine = 'resolutionM' in d;
        view.reliefMesh = fine ? 1.5 : 4;
        view.setBridges(null);
        if (fine) {
          const pid = ws.projectId;
          void loadBridgeDecks(pid).then((decks) => {
            if (!view || seq !== groundSeq || !decks.length) return;
            view.setBridges(buildBridgeDecks(decks, ref, h0));
            if (import.meta.env.DEV) console.info(`[Gelände] DGM1 ${d.width}×${d.height}, ${decks.length} Brückendecks`);
          });
        }
        // Bezugspunkt einmal als schlichte Zahlen (ref kann reaktiver Zustand sein: jeder Zugriff über den Proxy) – die Funktion läuft
        // für jeden Eckpunkt beim Auflegen auf das Gelände (≈ 0,2 s beim Laden, Messung 14.12.2026); Rechnung wie localToLonLat
        const [lon0, lat0] = localToLonLat({ x: 0, y: 0 }, [ref[0], ref[1]]);
        const [lonE, latN] = localToLonLat({ x: 1, y: 1 }, [ref[0], ref[1]]);
        const dLon = lonE - lon0, dLat = latN - lat0;
        baseRelief = (x, y) => sample(lon0 + x * dLon, lat0 + y * dLat) - h0;
        ws.terrainDatum = h0;
        applyRelief();
        // Sonnenanalyse auf flachem Boden gerechnet → passt nicht mehr zum Gelände, neu rechnen lassen
        if (ws.analysis && !ws.analysis.terrain) ws.analysis = null;
      } else {
        view.setReliefDatum(null);
        view.setBridges(null);
        view.reliefMesh = 4;
        baseRelief = null;
        ws.terrainDatum = null;
        view.setRelief(null);
        if (ws.analysis?.terrain) ws.analysis = null;
      }
      let ground = canvas;
      plateSrc = null;
      if (canvas && plate) {
        const sun = untrack(sunENU);
        plateSrc = { seq, base: canvas, mask, dem: d, model, ppm, terrainMode, sunKey: plateSunKey(sun), detail: untrack(() => ws.modelDetail) };
        ground = composePlate(plateSrc, sun);
      } else if (canvas && d && terrainMode !== 'none') ground = overlayTerrain(canvas, d, terrainMode);
      if (ground && !plate) {
        groundBase = { seq, canvas: ground };
        ground = withAnalysis(ground);
      }
      if (ground) {
        view.groundBounds = b;
        view.setGround(w, h, ground, center);
      }
      // Isometrie der Projektübersicht ist immer die helle Karte im Kartenmodell (eine Bildsprache für alle Projekte, Nutzer 30.11.):
      // weicht der Boden davon ab (dunkel, Luftbild, Straßenkarte, Modellplatte), das helle Kartenbild zusätzlich bereithalten
      view.setIsoGround(null);
      if (dark || aerial || style === 'streets' || model !== 'map')
        void renderVectorBasemap(b, Math.round(w * ppm), Math.round(h * ppm), false).then((c) => {
          if (view && seq === groundSeq) view.setIsoGround(c);
        });
    });
    // Karte außerhalb des Projektbereichs blass einblenden (Nutzer 11.11.2026, wie bei Spacio): großer Karten-
    // Ausschnitt (je Seite +4·Breite → 9× Breite) als eigene, halbdurchsichtige Ebene um das Pad, damit beim
    // Rauszoomen weit die Umgebung sichtbar bleibt. Unabhängig vom Hauptboden geladen (hält die Szene nicht auf).
    // Die Außenkarte zeigt zusätzlich die Gebäudeumrisse als 2D-Flächen (19.11.2026, surroundFootprints.ts): außerhalb
    // des 3D-Ausschnitts gibt es keine Umgebungsgebäude. Nur in der Standardkarte – Straßenkarte und Satellit zeigen sie selbst.
    const EXP = 4;
    const dx = (b[2] - b[0]) * EXP;
    const dy = (b[3] - b[1]) * EXP;
    const sb: [number, number, number, number] = [b[0] - dx, b[1] - dy, b[2] + dx, b[3] + dy];
    const sw = w * (1 + 2 * EXP);
    const sh = h * (1 + 2 * EXP);
    const sppm = basemapPixelsPerMeter(sw, sh);
    const stex =
      orthoOk
        ? loadOrthoTexture(ws.projectId, 'surround').then((o) => o?.canvas ?? composeGroundTexture(sb, 'mapbox/satellite-v9', 4096))
        : aerial
        ? composeGroundTexture(sb, 'mapbox/satellite-v9', 4096)
        : style === 'streets'
          ? composeGroundTexture(sb, 'mapbox/streets-v12', 4096)
          : // Außenkarte: hell in der Farbe der Modellart, dunkel immer die dunkle Karte (das Modell steht im Dunkeln)
            renderVectorBasemap(sb, Math.min(4096, Math.round(sw * sppm)), Math.min(4096, Math.round(sh * sppm)), dark, dark ? 'map' : model).then((c) =>
              c ? drawSurroundFootprints(c, sb, mapPaletteFor(dark ? 'map' : model, dark)) : c
            );
    void Promise.resolve(stex).then((c) => {
      if (view && boundsKey === key && seq === groundSeq && c) view.setSurround(sw, sh, c, center);
    });
    if (first) {
      // amtliche Luftbilder für das Projektgebiet (nur Verzeichnis, kein Bildabruf); Freigaben nutzen das Mapbox-Satellitenbild
      untrack(() => {
        if (!ws.shareToken && ws.projectId)
          void projectApi
            .orthoServices(ws.projectId)
            .then((r) => {
              if (boundsKey === key) ws.orthoServices = Array.isArray(r?.services) ? (r.services as typeof ws.orthoServices) : [];
            })
            .catch(() => undefined);
      });
      untrack(() => projectLoad.start('context'));
      // „Umgebung“ ist erst fertig, wenn die Gebäude in der Szene stehen (Nutzer 22.11.2026: nach dem Ladebild müssen
      // Karte, Bäume und Gebäude sofort sichtbar sein) – das meldet der Darstellungs-Effekt; ohne Gebäude hier
      void loadContext(b, ref)
        .catch(() => false)
        .then((waitingForLod2) => {
          if (!waitingForLod2 && !ws.contextBuildings.entities.length && !contextBuildings.length) projectLoad.done('context');
        });
    }
  });

  let contextTrees: ReturnType<typeof normalizeContextTrees> = [];
  let contextEditable = $state(false);
  let contextHoverId = $state<string | null>(null);
  let treeHoverId = $state<string | null>(null);

  /** trees are computed in the background on first load (slow sources) – fetch them once they are ready */
  async function pollContextTrees() {
    await pollContext();
    // der Server holt nichts mehr nach und es stehen keine Gebäude in der Szene: das Ladebild nicht länger aufhalten
    if (view && !ws.contextBuildings.entities.length && !contextBuildings.length) projectLoad.done('context');
  }
  async function pollContext() {
    // anfangs häufiger nachfragen (Bäume sind oft nach wenigen Sekunden fertig), danach alle 3 s; große LoD2-Kacheln
    // (bis 160 MB) oder langsame Landesdienste brauchen beim ersten Abruf mehrere Minuten
    let errors = 0;
    for (let i = 0; i < 100; i++) {
      await new Promise((r) => setTimeout(r, i < 3 ? 1000 : 3000));
      if (!view) return;
      try {
        const ctx: any = await projectApi.context(ws.projectId);
        const trees = ctx?.context?.trees ?? [];
        if (Array.isArray(trees) && trees.length && !ws.contextTrees.entities.length) ws.contextTrees.load(trees);
        // LoD2 model of the state replaced the context buildings: load them once ready
        const blds = ctx?.context?.buildings ?? [];
        if (Array.isArray(ctx?.buildingAttribution)) ws.contextBuildings.attribution = ctx.buildingAttribution;
        // LoD2 ersetzt die Mapbox-Gebäude (amtliches Modell des Landes), danach füllen OSM- und Overture-Gebäude die Lücken: jeweils einmal nachladen
        const count = (list: { source?: string }[], src: string) => list.filter((x) => x?.source === src).length;
        // LoD2 sofort zeigen, sobald es da ist (nicht erst nach dem Overture-Lückenfüller, Nutzer 01.12.2026); ebenso den Mapbox-Rückfall,
        // falls LoD2 ausblieb und noch gar nichts zu sehen ist
        const firstLod2 = blds.some((x: any) => x?.source === 'lod2') && !ws.contextBuildings.entities.some((x) => x.source === 'lod2');
        const firstAny = blds.length > 0 && !ws.contextBuildings.entities.length;
        if (
          Array.isArray(blds) &&
          (firstLod2 || firstAny || (!ctx?.buildingsPending && (count(blds, 'osm') > count(ws.contextBuildings.entities, 'osm') || count(blds, 'overture') > count(ws.contextBuildings.entities, 'overture'))))
        ) {
          ws.contextBuildings.load(blds);
          contextEditable = !ws.shareToken && !ws.readOnly;
        }
        if (!ctx?.treesPending && !ctx?.buildingsPending) return;
        errors = 0;
      } catch {
        // einzelne Fehler (Netz, Neustart des Servers) nicht als Ende werten
        if (++errors >= 5) return;
      }
    }
  }

  /** lädt Gebäude und Bäume der Umgebung; true = das amtliche LoD2-Modell wird noch geholt (Ladebild wartet darauf) */
  async function loadContext(b: [number, number, number, number], ref: [number, number]): Promise<boolean> {
    let raw: unknown[] = [];
    let lod2Pending = false;
    try {
      const ctx: any = ws.shareToken ? (await shareApi.sharedProject(ws.shareToken))?.context : await projectApi.context(ws.projectId);
      raw = ctx?.context?.buildings ?? ctx?.contextBuildings ?? ctx?.buildings ?? [];
      ws.contextBuildings.attribution = Array.isArray(ctx?.buildingAttribution) ? ctx.buildingAttribution : [];
      ws.contextTrees.load(ctx?.context?.trees ?? ctx?.contextTrees ?? ctx?.trees ?? []);
      contextTrees = normalizeContextTrees(ws.contextTrees.entities, ref);
      lod2Pending = !!ctx?.buildingsPending && !ws.shareToken;
      if ((ctx?.treesPending || ctx?.buildingsPending) && !ws.shareToken) void pollContextTrees();
    } catch {
      /* Kontext optional */
    }
    if (Array.isArray(raw) && raw.length) {
      ws.contextBuildings.load(raw);
      contextEditable = !ws.shareToken && !ws.readOnly;
    } else if (lod2Pending) {
      // amtliches LoD2-Modell wird noch geholt: kein Mapbox-Ersatz (LoD1) zeigen, nur Gelände und Karte; die Gebäude kommen über
      // pollContextTrees bzw. die Meldung „contextBuildingsUpdated“. Das Ladebild wartet darauf (Nutzer 01.12.2026: Projekt öffnete
      // ohne Bäume und Umgebung) – „Umgebung“ meldet der Darstellungs-Effekt fertig, sobald Gebäude in der Szene stehen; bleibt
      // LoD2 länger aus, gibt die Obergrenze in projectLoad den Arbeitsbereich frei, dann mit Hinweis. Die Obergrenze ist hier
      // die lange (Nutzer 04.12.2026: die Szene soll erst öffnen, wenn die Gebäude geladen sind); meldet der Server, dass nichts
      // mehr kommt, gibt pollContextTrees das Ladebild frei
      projectLoad.extend();
      const iv = setInterval(() => {
        if (!view || ws.contextBuildings.entities.length || contextBuildings.length) return clearInterval(iv);
        if (!projectLoad.open) {
          clearInterval(iv);
          notify.info(t('The 3D model of the surroundings is loading and will appear shortly.'));
        }
      }, 500);
      return true;
    } else {
      // fallback without stored context (e.g. no Mapbox token on the server): read-only buildings from vector tiles
      const fallback = await fetchMapboxBuildings(b, ref);
      contextBuildings = fallback;
      ws.contextCounts = { buildings: fallback.length, trees: contextTrees.length };
      view?.setContext(fallback, contextTrees);
      projectLoad.done('context');
      onContextLoaded?.(fallback);
    }
    return false;
  }

  // ---- Kontextgebäude + Bäume: Darstellung aus den Stores (Höhenvorschau, Ausblenden-Vorschau) ----
  $effect(() => {
    const store = ws.contextBuildings;
    const entities = store.entities;
    const preview = store.heightPreview;
    const hiddenPreview = store.hiddenPreviewId;
    const trees = ws.contextTrees.entities;
    const treePreview = ws.contextTrees.hiddenPreviewId;
    const ref = ws.referencePoint;
    if (!view || (!entities.length && !trees.length)) return;
    const shown = preview
      ? entities.map((e) => (e.mapboxBuildingId === preview.id ? { ...e, heightDelta: preview.height - Math.max(0, ...e.parts.map((p) => p.height)) } : e))
      : entities;
    const list = normalizeContextBuildings(shown, ref);
    contextTrees = normalizeContextTrees(trees, ref);
    untrack(() => {
      view?.setContext(list, contextTrees, { previewHiddenId: hiddenPreview === null ? null : String(hiddenPreview), previewHiddenTreeId: treePreview });
      if (list.length) projectLoad.done('context');
      view?.setTreeHighlight(ws.contextTrees.selectedId, null);
      const visible = list.filter((x) => !x.hidden);
      contextBuildings = visible;
      ws.contextCounts = { buildings: entities.length, trees: trees.length };
      onContextLoaded?.(visible);
    });
  });

  $effect(() => {
    const sel = ws.contextBuildings.selectedId;
    view?.setContextHighlight(sel === null ? null : String(sel), contextHoverId);
  });
  $effect(() => {
    view?.setTreeHighlight(ws.contextTrees.selectedId, treeHoverId);
  });

  // ---- Szenario-Objekte ----
  $effect(() => {
    if (!view) return;
    view.setObjects(ws.objects, {
      selectedId: ws.selectedId,
      selectedIds: ws.selectedComplex.length ? new Set(ws.selectedComplex.map((p) => p.id)) : undefined,
      hoverId: null,
      colorBy: ws.sceneColorBy,
      unitTypeNames: ws.unitAreaSpans.map((a) => a.name),
      functions: ws.buildingFunctions,
      hiddenTypes: new Set(ws.hiddenTypes),
      unitSun: ws.sceneColorBy === 'unitSun' ? ws.unitSun?.hours : undefined,
      buildingWhite: ws.buildingColor === 'white',
      showDivision: ws.showDivision
    });
  });

  // Besonnung je Wohnung (Dok. 85 §4): rechnet, solange die Färbung aktiv ist, nach jeder Änderung neu (kurz entprellt)
  let unitSunTimer: ReturnType<typeof setTimeout> | null = null;
  $effect(() => {
    if (ws.sceneColorBy !== 'unitSun') return;
    const objects = ws.objects;
    const ref = ws.referencePoint;
    const withContext = ws.showContext;
    if (unitSunTimer) clearTimeout(unitSunTimer);
    ws.unitSunRunning = true;
    unitSunTimer = setTimeout(() => {
      try {
        ws.unitSun = computeUnitSun(objects, withContext ? contextBuildings : [], ref);
      } finally {
        ws.unitSunRunning = false;
      }
    }, 250);
    return () => {
      if (unitSunTimer) clearTimeout(unitSunTimer);
    };
  });

  $effect(() => {
    view?.setHover(ws.hoverId, ws.selectedId);
  });
  // angewählter Hausabschnitt (sectionFocus): Hervorhebung im gewählten Gebäude
  $effect(() => {
    void ws.objects;
    const id = ws.selectedId;
    view?.setSectionFocus(id, sectionFocus.of(id));
  });

  // ---- Farbsaum der Fassaden nach Lärm bzw. Besonnung (Panel „Umwelt“) ----
  $effect(() => {
    if (!view) return;
    // nur in Grundrisse und Auswerten, wie die Legende (SceneLegend) – sonst blieben Farben ohne Erklärung stehen
    const bandStep = ws.step === 'plans' || ws.step === 'review';
    const mode = bandStep ? environmentData.bandMode : 'off';
    const items =
      mode === 'off'
        ? []
        : ws.objects
            .filter((o): o is BuildingObject => o.type === 'building' && o.detailing.type === 'detailed' && o.properties?.isVisible !== false)
            .map((b) => ({ id: b.id, position: b.transformation.position, rotation: b.transformation.rotation, bands: facadeStrips(b, environmentData.of(b), mode) }));
    view.setFacadeBands(items);
    view.invalidate();
  });

  // ---- Fassade aus dem Grundriss (Darstellungsoption „Fassade“): Fenster, Türen, Balkone der wirksamen Grundrisse ----
  const facadeCache = new Map<string, FacadeMeshes | null>();
  $effect(() => {
    if (!view) return;
    const on = ws.showFacade && ws.viewMode === '3d';
    const items: { id: string; key: string; position: Point2; rotation: number; meshes: FacadeMeshes | null; wall?: string; walls?: string[]; designed?: boolean; reveal?: number }[] = [];
    let withPlans = 0;
    for (const o of ws.objects) {
      if (o.type !== 'building' || o.properties?.isVisible === false) continue;
      const d = o.detailing;
      const plans = d.type === 'detailed' ? effectivePlans(o) : [];
      if (plans.length) withPlans++;
      // einfaches Gebäude (Nutzer 01.12.2026): nie mit Fassade – weißer Baukörper, Wohnungsteilung als feine Linie bleibt sichtbar
      if (!on || buildingDetailOf(o) === 'einfach') continue;
      const designJson = JSON.stringify(o.properties?.facadeDesign ?? null);
      // Bürobau (Dok. 121): ohne eigene Wahl Glasfassade im 1,35-m-Modul, Achsraster als Glasfelder
      const office = isOfficeBuilding(o);
      const lodging = office ? null : lodgingFacadeOf(o);
      // Büro/Hotel/Wohnheim: Fenster aus dem Grundriss des Regelgeschosses (samt Bearbeitung), wie beim Wohnen
      const fPlans = (office || lodging) && d.type === 'detailed' && !plans.length ? officeFacadePlans(o, ws.objects) : plans;
      const design = resolveDesign(o.properties?.facadeDesign as FacadeDesign | undefined, office ? OFFICE_DEFAULT_ORDER : null);
      // Färbung des Baukörpers (Wohnungen, Sonne …): ohne Wandschicht, damit die Farben sichtbar bleiben
      const skin = ws.sceneColorBy === 'none';
      // Lage zur Straße und Lärm nur, wenn die Gestaltung sie nutzt (Bereich Straße/Hof, Schallschutz-Regel)
      const fc = design.scopes.street || design.scopes.court || design.noise ? facadeContextOf(o, ws.objects, environmentData.of(o)) : null;
      // (Schallschutz gilt ohne eigene Angabe selbsttätig – die Lage wird also fast immer gebraucht)
      // zu wenig Tageslicht (Dok. 76 §21): nur auf Wunsch aus der einfachen Ansicht des Fassaden-Editors
      const dim = ws.facadeDaylightMarks && plans.length ? dimRoomKeys(plans, daylightLawOf(detailedPlans.law?.land ?? null)) : null;
      const dimKey = dim && dim.size ? '!' + [...dim].map(([bi, set]) => bi + ':' + [...set].sort().join(',')).join(';') : '';
      // Absturzsicherung nach Landesrecht (Dok. 94 §4)
      const guard = guardLawOf(detailedPlans.law?.land ?? null);
      const tail = guard.law + dimKey + '#' + JSON.stringify(o.properties?.stack ?? null) + '@' + (o.transformation.rotation ?? 0) + '~' + designJson + (skin ? 's' : 'f') + (fc ? '^' + fc.key : '') + (skeletonRoofsReady() ? 'k' : '');
      let key: string;
      if (d.type === 'detailed') {
        // Schlüssel: gewählte Pläne samt Bearbeitungsstand, die Geschosse der Abschnitte, das Volumen (auch Plastizität: Vor- und
        // Rücksprünge, sonst blieb die alte Wandschicht stehen – Nutzer 26.11.) und die Gestaltung
        key = fPlans.map((p) => planKey(p.plan, p.variant, p.editKey)).join('|') + '#' +
          d.blocks.map((bl) => [bl.numberOfFloors, bl.firstFloorHeight, bl.floorHeight, bl.zOffset ?? 0, (bl.floorFunctionIds ?? []).join(','), bl.floorplanKey ?? '', JSON.stringify(bl.roof ?? null), JSON.stringify(bl.centerline), JSON.stringify((bl as { widths?: unknown }).widths ?? null), JSON.stringify((bl as { relief?: unknown }).relief ?? null)].join('/')).join(';') +
          tail + '~' + (d.meshDatas?.length ?? 0);
      } else {
        key = d.type + '#' + JSON.stringify(o.footprint) + '#' + (d.type === 'basic' ? d.floors.map((f) => f.height).join(',') : d.height) + '#' + JSON.stringify(d.roof ?? null) + tail;
      }
      let meshes = facadeCache.get(`${o.id}@${key}`);
      if (meshes === undefined) {
        const st = stackParts(o as any);
        if (d.type === 'detailed') {
          meshes = buildingFacade(d.blocks, fPlans, d.meshDatas, { seed: o.id, floorsOf: st ? (bi) => st.firstModified.get(bi) : undefined, parts: st?.parts, design, skin, office, ...(lodging ? { lodging, lodgingWindows: lodgingWindowsOf(d.meshDatas) } : {}), rotation: o.transformation.rotation ?? 0, context: { ...fc?.context, guard }, dimRooms: dim ? (bi) => dim.get(bi) : undefined, attic: (bi) => atticWindowsRoof(o, bi) });
        } else {
          // einfaches Volumen: Wandschicht und Dach aus Umriss und Geschosshöhen (wie stackParts: Volumen in 3-m-Geschossen)
          const n = d.type === 'volume' ? Math.max(1, Math.round(d.height / 3)) : 0;
          const heights = d.type === 'basic' ? d.floors.map((f) => f.height) : Array.from({ length: n }, (_, i) => (i < n - 1 ? 3 : Math.max(0.5, d.height - 3 * (n - 1))));
          meshes = simpleFacade(footprintPolygon(o.footprint), heights, !d.roof || d.roof.type === 'flat', { seed: o.id, parts: st?.parts, design, skin, office, ...(lodging ? { lodging } : {}), rotation: o.transformation.rotation ?? 0, context: { ...fc?.context, guard }, attic: (bi) => atticWindowsRoof(o, bi) });
        }
        facadeCache.set(`${o.id}@${key}`, meshes);
        if (facadeCache.size > 200) facadeCache.delete(facadeCache.keys().next().value!);
      }
      items.push({ id: o.id, key, position: o.transformation.position, rotation: o.transformation.rotation, meshes, wall: design.wall, walls: wallMats(design), designed: !!o.properties?.facadeDesign, reveal: skin ? design.reveal : 0, ...(o.properties?.facadeDesign && skin ? { pitched: design.pitchedRoof } : {}) });
    }
    untrack(() => {
      view?.setFacades(items);
      ws.facadeCount = withPlans;
    });
  });

  // ---- Uploads (image overlays): persist changes + shared stack order with map layers ----
  $effect(() => {
    const objs = ws.objects;
    const layers = ws.sceneLayers;
    void layers?.imported;
    untrack(() => {
      ws.referenceSync?.observe(objs);
      layers?.applyStack();
    });
  });

  $effect(() => {
    if (!view) return;
    // Google 3D ersetzt die Kontextgebäude – außer es meldet einen Fehler („Google 3D: …“), dann bleibt der Kontext sichtbar
    const googleShown = ws.showGoogle3d && !ws.google3dNote.startsWith('Google 3D');
    view.context.visible = ws.showContext && !googleShown;
    view.invalidate();
  });

  // ---- Google Photorealistic 3D Tiles: own key, instead of base map and context buildings ----
  $effect(() => {
    const on = ws.showGoogle3d;
    const ref = ws.referencePoint;
    if (!view) return;
    untrack(() => view?.setGoogleTiles(on, PHOTOREAL_SOURCE, ref ?? null, (s) => (ws.google3dNote = s)));
  });

  // Google 3D zeigt den heutigen Bestand (Nutzer 20.11.2026). Es folgt der Sichtbarkeit in unserem Modell:
  // Zonen mit Neubau werden ausgeschnitten, eingeblendete Bestandsgebäude darin bleiben stehen (der Generator baut um
  // sie herum), ausgeblendete Bestandsgebäude und die eigenen Gebäude werden immer ausgeschnitten.
  $effect(() => {
    // Abhängigkeiten zuerst lesen: `view` ist nicht reaktiv – ein früher Abbruch davor ließ den Effekt nie wieder laufen
    const on = ws.showGoogle3d;
    const objs = ws.objects;
    const entities = ws.contextBuildings.entities;
    const ref = ws.referencePoint;
    if (!view || !on) return;
    const buildings = objs.filter((o) => o.type === 'building' && o.properties?.isVisible !== false && 'footprint' in o && o.footprint);
    const footprints = buildings.map((o) => transformPoints(footprintPolygon((o as any).footprint), o.transformation)).filter((p) => p.length >= 3);
    const cut: Point2[][] = [];
    for (const z of objs) {
      if (z.type !== 'zone' || (z.properties as any)?.type !== 'generative-zone' || z.properties?.isVisible === false) continue;
      const poly = transformPoints((z as any).footprint.polygon, z.transformation);
      if (footprints.some((f) => pointInPolygon(centroid(f), poly))) cut.push(poly);
    }
    const context = entities.length && ref[0] ? normalizeContextBuildings(entities, ref).filter((c) => c.polygon.length >= 3) : [];
    const keep = context.filter((c) => !c.hidden && cut.some((z) => pointInPolygon(centroid(c.polygon), z))).map((c) => c.polygon);
    const hidden = context.filter((c) => c.hidden).map((c) => c.polygon);
    // Ausblendflächen (Zonentyp google-clip): immer ausgeschnitten
    const drawn = objs
      .filter((o) => o.type === 'zone' && (o.properties as any)?.type === 'google-clip' && o.properties?.isVisible !== false)
      .map((o) => transformPoints((o as any).footprint.polygon, o.transformation));
    untrack(() => view?.setGoogleClip({ cut, keep, over: [...footprints, ...hidden, ...drawn] }));
  });

  $effect(() => {
    view?.setViewMode(ws.viewMode);
  });

  // ---- Sonne / Schatten ----
  /** Sonnenrichtung der Szene (ENU): shadows always on; without the sun panel the sun stands at 15 June 15:00 local time (southern hemisphere 15 December) */
  function sunENU() {
    const s = ws.sun;
    const [lon, lat] = ws.referencePoint;
    const year = new Date().getFullYear();
    const custom = s.active && s.mode === 'shadows';
    const month = custom ? s.month : lat < 0 ? 11 : 5;
    const day = custom ? s.day : 15;
    const minutes = custom ? s.minutes : 15 * 60;
    const pos = sunPosition(localTimeToUTC(year, month, day, minutes, lon), lat, lon);
    return sunDirectionENU(pos);
  }
  /** Sonnenrichtung in der Ebene, auf 5° gerundet: ändert sie sich, wird die Straßengravur der Platte neu gerechnet */
  const plateSunKey = (s: { x: number; y: number }) => String(Math.round((Math.atan2(s.x, s.y) * 180) / Math.PI / 5) * 5);
  /** Modellplatte zusammensetzen (wie composePlateBase) und eine fertige abgeleitete Geländeanalyse darüberlegen */
  function composePlate(src: NonNullable<typeof plateSrc>, sun: { x: number; y: number }): HTMLCanvasElement {
    const c = composePlateBase(src, sun);
    groundBase = { seq: src.seq, canvas: c };
    return withAnalysis(c);
  }
  /** abgeleitete Geländeanalyse über das Bodenbild, wenn sie zu Modus und Grenzen passt */
  function withAnalysis(c: HTMLCanvasElement): HTMLCanvasElement {
    const mode = untrack(() => ws.terrainMode);
    return analysis && analysis.mode === mode && analysis.key === boundsKey ? drawAnalysis(c, analysis.bounds, analysis.layer) : c;
  }
  /** Analyse fertig (oder entfallen): Bodenbild des aktuellen Laufs neu belegen, ohne Karte und Höhenmodell neu zu laden */
  function refreshGroundAnalysis() {
    if (view && groundBase && groundBase.seq === groundSeq) view.replaceGroundTexture(withAnalysis(groundBase.canvas));
  }
  /** Modellplatte zusammensetzen: Höhenschichten, vertiefte Straßen (Licht aus der Sonnenrichtung), ggf. Geländeanalyse darüber */
  function composePlateBase(src: NonNullable<typeof plateSrc>, sun: { x: number; y: number }): HTMLCanvasElement {
    const c = document.createElement('canvas');
    c.width = src.base.width;
    c.height = src.base.height;
    c.getContext('2d')!.drawImage(src.base, 0, 0);
    const t0 = performance.now();
    const info = src.dem ? drawContours(c, src.dem, src.model) : null;
    if (src.mask) engraveRoads(c, src.mask, engravingParams(src.ppm, lightTravel(sun), src.model));
    // Materialstruktur (Stufe 3): Finnpappe/Birke bzw. Papierkorn über Platte und Straßengrund
    // Illustrativ (displayStyles.ts): das Papier gehört zur Darstellung, auch ohne Materialstruktur
    if (src.detail || src.model === 'illustrative') drawPaperGrain(c, src.model);
    if (import.meta.env.DEV) {
      console.info(`[Modellplatte] ${src.model} ${c.width}×${c.height} px, ${src.ppm.toFixed(2)} px/m, ${Math.round(performance.now() - t0)} ms`, info ?? 'ohne Höhenschichten', src.mask ? 'Straßen vertieft' : 'ohne Straßenmaske');
      Object.assign(window, { __plotraPlate: { ...info, ppm: src.ppm, model: src.model, width: c.width, height: c.height, mask: !!src.mask, ms: performance.now() - t0 } });
    }
    return src.dem && src.terrainMode !== 'none' ? overlayTerrain(c, src.dem, src.terrainMode) : c;
  }

  $effect(() => {
    if (!view) return;
    const sun = sunENU();
    view.setSun(sun, true);
    // Straßengravur der Modellplatte folgt der Sonne (gedrosselt: der Schieberegler der Sonnenstudie feuert laufend)
    const src = untrack(() => plateSrc);
    if (src && src.sunKey !== plateSunKey(sun)) {
      clearTimeout(plateTimer);
      plateTimer = setTimeout(() => {
        if (!view || plateSrc !== src || src.seq !== groundSeq) return;
        const now = untrack(sunENU);
        src.sunKey = plateSunKey(now);
        const c = composePlate(src, now);
        view.replaceGroundTexture(c);
      }, 350);
    }
  });

  // ---- Abgeleitete Geländeanalyse (TWI, HAND, Oberflächenwärme, Blau-grünes Gerüst) ----
  // Rechnet im Browser (lib/scene/terrainAnalysis.ts); Höhenmodell und Landbedeckung sind zwischengespeichert. Wärme und
  // Blau-Grün beziehen die eigenen Gebäude ein: nach einer Änderung kurz warten, dann nur die Analyse neu rechnen.
  $effect(() => {
    const mode = ws.terrainMode;
    const p = ws.project;
    const ref = ws.referencePoint;
    const pid = ws.projectId;
    if (!isAnalysisMode(mode) || !p?.contextBounds || p.contextBounds.length !== 4 || !pid) {
      analysisWanted = '';
      untrack(() => (ws.terrainAnalysis = null));
      return;
    }
    const b = p.contextBounds as GeoBounds;
    const key = b.join(',') + ref.join(',');
    const objs = ws.objects;
    const toLL = (pts: Point2[]): LonLat[] => pts.map((q) => localToLonLat(q, ref));
    const planned =
      mode === 'heat' || mode === 'bluegreen'
        ? objs
            .filter((o) => o.type === 'building' && o.properties?.isVisible !== false)
            .map((o) => toLL(transformPoints(footprintPolygon((o as BuildingObject).footprint), o.transformation)))
            .filter((r) => r.length >= 3)
        : [];
    const zones = objs.filter((o): o is ZoneObject => o.type === 'zone');
    const sites = zones.filter((z) => (z.properties as { type?: string } | undefined)?.type === 'site-boundary');
    const plot = (sites.length ? sites : zones.filter((z) => (z.properties as { type?: string } | undefined)?.type === 'generative-zone'))[0];
    const site = plot ? toLL(transformPoints(footprintPolygon(plot.footprint), plot.transformation)) : null;
    const r6 = (r: LonLat[]) => r.map(([a, c]) => `${a.toFixed(6)},${c.toFixed(6)}`).join(';');
    const sig = [mode, key, pid, planned.map(r6).join('|'), site ? r6(site) : ''].join('#');
    analysisWanted = sig;
    if (analysis?.sig === sig) return;
    untrack(() => {
      if (ws.terrainAnalysis?.mode !== mode || ws.terrainAnalysis.status === 'error') ws.terrainAnalysis = { mode, status: 'loading' };
    });
    const delay = analysis && analysis.mode === mode && analysis.key === key ? 700 : 0;
    const timer = setTimeout(() => {
      void computeAnalysis(mode, { bounds: b, projectId: pid, planned, site }).then((r) => {
        if (analysisWanted !== sig) return;
        if (!r.ok) {
          analysis = null;
          ws.terrainAnalysis = { mode, status: 'error', reason: r.reason };
        } else {
          analysis = { key, mode, bounds: b, sig, layer: r.layer };
          ws.terrainAnalysis = { mode, status: 'done', summary: r.layer.summary, sources: r.layer.sources };
        }
        refreshGroundAnalysis();
      });
    }, delay);
    return () => clearTimeout(timer);
  });

  // ---- Analyse-Overlay ----
  $effect(() => {
    if (!view) return;
    const res = ws.analysis;
    const filter = ws.analysisFilter;
    // Solar (Dok. 129 §4): Dachflächen nach Ertrag, solange der Reiter offen ist
    const solar = solarState.active ? solarState.view : null;
    view.analysis.clear();
    if (res) view.analysis.add(buildAnalysisOverlay(res, filter, res.terrain ?? null));
    if (solar) for (const g of buildSolarOverlay(solar)) view.analysis.add(g);
    view.invalidate();
  });

  // ---- Zeichenwerkzeug ----
  $effect(() => {
    const tool = ws.tool;
    const mode = ws.buildingMode;
    const zone = ws.zoneTool;
    if (!view) return;
    draw?.dispose();
    draw = null;
    ws.drawSnapshot = null;
    if ((tool !== 'building' && tool !== 'zone') || ws.readOnly || ws.parcelMode) return;
    // Baumreihe zeichnet eine Linie wie die Straße, Einzelbaum setzt per Klick
    const kind = tool === 'building' ? 'building' : zone === 'road' || zone === 'tree-row' ? 'road' : zone === 'tree' ? 'point' : 'zone';
    draw = new DrawTool(
      view,
      kind,
      mode,
      (snap) => (ws.drawSnapshot = snap),
      (r) => complete(r),
      (m) => ws.setBuildingMode(m)
    );
    // snap to corners/edges of existing objects and visible context buildings (snapping service)
    draw.getSnapGeometry = (near) => snapGeometry(undefined, near);
    if (tool === 'zone' && (zone === 'park' || zone === 'tree-row' || zone === 'tree')) draw.onPreview = (pts) => view?.setVegetationPreview(vegetationPreview(zone, pts));
    draw.parking = tool === 'zone' && zone === 'parking';
    draw.terrain = tool === 'zone' && zone === 'terrain';
    draw.alignment = untrack(() => ws.drawAlignment);
    draw.onAlignmentChange = (a) => ws.setDrawAlignment(a);
    draw.width = untrack(() => ws.drawWidth);
    draw.onWidthChange = (w) => ws.setDrawWidth(w);
  });
  $effect(() => {
    const a = ws.drawAlignment;
    draw?.setAlignment(a);
  });
  $effect(() => {
    const w = ws.drawWidth;
    draw?.setWidth(w);
  });

  // ---- underground view: planned garages, everything above ground translucent ----
  /** deepest basement level of all underground garages (level selector) */
  const garageLevels = $derived(
    Math.max(
      1,
      ...ws.objects.filter((o) => o.type === 'parking' && o.properties.type !== 'ground-parking' && o.properties.isVisible !== false).map((o) => Math.max(1, Math.round(Number((o as ParkingObject).properties.numberOfStoreys ?? 1))))
    )
  );
  const hasGarage = $derived(ws.objects.some((o) => o.type === 'parking' && o.properties.type !== 'ground-parking'));
  $effect(() => {
    const on = ws.undergroundView;
    const objs = ws.objects;
    const level = Math.min(ws.undergroundLevel, garageLevels);
    // Tiefgaragen aus dem Hintergrund (garageJobs.svelte.ts): fertige Garage neu zeichnen
    garageTick();
    if (!view) return;
    untrack(() => view?.setUnderground(on, objs, level));
  });

  // ---- Generator-Suche (Nutzer 28.11.2026): die gerade gezeigte Anordnung bzw. die angesehene Alternative als Baukörper
  $effect(() => {
    const p = ws.genPlayback;
    // eine fertig durchgerechnete Alternative steht als echter Entwurf da (keine Baukörper der Suche darüber)
    const e = p?.entry ?? (ws.genPeekReal ? null : ws.genPeek);
    if (!view) return;
    untrack(() => view?.setGenCandidate(e ? { buildings: e.buildings, violations: e.violations, final: p ? p.done : true } : null));
  });

  // ---- Abstandsflächen: recompute 400 ms after the last change while switched on, and always in Baukörper/Auswerten,
  // so the panels can say whether the variant complies even when the areas are hidden in the scene ----
  let setbackTimer: ReturnType<typeof setTimeout> | undefined;
  $effect(() => {
    const on = ws.showSetbacks || ws.step === 'design' || ws.step === 'review';
    void ws.objects;
    void ws.contextBuildings.entities; // neighbours throw Abstandsflächen too
    clearTimeout(setbackTimer);
    if (!on) return;
    setbackTimer = setTimeout(() => void ws.refreshSetbacks(), 400);
  });
  $effect(() => {
    if (!view) return;
    const s = ws.setbacks;
    // Grenzbebauung: Wände auf der Nachbargrenze haben keine Fläche (Hinweis 'boundary') – nicht zeichnen
    const on = ws.showSetbacks && s && !ws.genPlayback && !ws.genPeek;
    view.setSetbackAreas(on ? [...s.areas.filter((a) => !a.notes?.includes('boundary')), ...(s.context ?? []).map((a) => ({ ...a, existing: true }))] : null, on ? (s.streetMiddles ?? null) : null);
  });

  // ---- Flurstücke: shown while picking parcels or when "Parcel boundaries" is switched on (View options) ----
  $effect(() => {
    if (!view) return;
    const picking = ws.parcelMode;
    const visible = picking || ws.showParcels;
    const p = ws.project;
    const ref = ws.referencePoint;
    if (!picking) untrack(() => ws.parcels.clear());
    if (!visible) {
      untrack(() => view?.setParcels(null));
      return;
    }
    if (p?.contextBounds?.length === 4 && ref[0] !== 0) void ws.parcels.load(p.contextBounds as [number, number, number, number], ref);
  });
  $effect(() => {
    if (!view || !(ws.parcelMode || ws.showParcels)) return;
    const parcels = ws.parcels.parcels;
    // hover and selection only while picking; otherwise plain boundaries
    const selectedIds = ws.parcelMode ? ws.parcels.selectedIds : [];
    const hoverId = ws.parcelMode ? ws.parcels.hoverId : null;
    view.setParcels(parcels.length ? { parcels, selectedIds, hoverId } : null);
  });

  // ---- Zeichnerische Festsetzungen aus XPlanung (Dok. 121): wo ein Dienst sie führt, von selbst geladen und gezeigt ----
  $effect(() => {
    const id = ws.projectId;
    const ref = ws.referencePoint;
    const sc = ws.evaluationId || null;
    if (!view || !id || ref[0] === 0 || !ws.showFestsetzungen) return;
    untrack(() => void festsetzungen.load(id, ref, sc));
  });
  $effect(() => {
    if (!view) return;
    const items = festsetzungen.items;
    view.setFestsetzungen(ws.showFestsetzungen && items.length && !ws.genPlayback && !ws.genPeek ? items : null);
  });
  onDestroy(() => festsetzungen.clear());

  /*
   * Fangen an importierten Plänen (Nutzer 01.12.2026): Eckpunkte und Linien der platzierten PDF-Pläne (Vektordaten vom Server,
   * /reference/:id/plan-info) und der CAD-Zeichnungen. Je Plan einmal ins Gelände gerechnet und gemerkt (Schlüssel: Lage der Ecken
   * bzw. Zeichnung); beim Zeichnen nur die Punkte im Umkreis des Zeigers, weil ein Plan zehntausende Punkte bringen kann.
   */
  const PLAN_SNAP_REACH = 40;
  const planSnapCache = new Map<string, { key: string; points: Point2[]; segments: [Point2, Point2][] }>();
  function planSnapOf(o: ImageOverlayObject | CadOverlayObject): { points: Point2[]; segments: [Point2, Point2][] } | null {
    if (isCadOverlay(o)) {
      const key = JSON.stringify(o.transformation) + '|' + JSON.stringify(o.properties.cad.layers.map((l) => l.v)) + '|' + o.properties.cad.paths.length + '|' + JSON.stringify((o.properties.cad as { scale?: unknown }).scale ?? null);
      const hit = planSnapCache.get(o.id);
      if (hit?.key === key) return hit;
      const points: Point2[] = [];
      const segments: [Point2, Point2][] = [];
      for (const q of cadWorldPaths(o)) {
        q.pts.forEach((p, i) => {
          points.push(p);
          const nx = q.pts[i + 1] ?? (q.closed ? q.pts[0] : undefined);
          if (nx) segments.push([p, nx]);
        });
      }
      const v = { key, points, segments };
      planSnapCache.set(o.id, v);
      return v;
    }
    if (!(o.id in planFitter.info)) {
      void untrack(() => planFitter.loadInfo(o.id));
      return null;
    }
    const info = planFitter.info[o.id];
    if (!info || (!info.snap?.length && !info.lines?.length)) return null;
    const [nw, ne, , sw] = overlayCorners(o);
    const key = [nw, ne, sw].map((p) => p.x.toFixed(3) + ',' + p.y.toFixed(3)).join(';') + '|' + info.snap.length + '|' + (info.lines?.length ?? 0);
    const hit = planSnapCache.get(o.id);
    if (hit?.key === key) return hit;
    const w = (u: number, v: number): Point2 => ({ x: nw.x + u * (ne.x - nw.x) + v * (sw.x - nw.x), y: nw.y + u * (ne.y - nw.y) + v * (sw.y - nw.y) });
    const points: Point2[] = [];
    for (let k = 0; k + 1 < info.snap.length; k += 2) points.push(w(info.snap[k], info.snap[k + 1]));
    const segments: [Point2, Point2][] = [];
    for (const l of info.lines ?? []) {
      for (let k = 0; k + 3 < l.length; k += 2) segments.push([w(l[k], l[k + 1]), w(l[k + 2], l[k + 3])]);
    }
    const v = { key, points, segments };
    planSnapCache.set(o.id, v);
    return v;
  }

  function snapGeometry(exclude?: string | string[], near?: Point2) {
    const skip = new Set(exclude === undefined ? [] : Array.isArray(exclude) ? exclude : [exclude]);
    const points: Point2[] = [];
    const segments: [Point2, Point2][] = [];
    const addRing = (ring: Point2[]) => {
      if (ring.length < 2) return;
      ring.forEach((p, i) => {
        points.push(p);
        segments.push([p, ring[(i + 1) % ring.length]]);
      });
    };
    for (const o of ws.objects) {
      if (skip.has(o.id) || o.properties?.isVisible === false || !('footprint' in o) || !o.footprint) continue;
      if (o.type !== 'building' && o.type !== 'zone' && o.type !== 'parking' && o.type !== 'park') continue;
      addRing(transformPoints(footprintPolygon(o.footprint), o.transformation));
    }
    // importierte Pläne (PDF, CAD): nur in der Nähe des Zeigers
    if (near) {
      const r = PLAN_SNAP_REACH;
      const inReach = (p: Point2) => Math.abs(p.x - near.x) <= r && Math.abs(p.y - near.y) <= r;
      for (const o of ws.objects) {
        if (skip.has(o.id) || o.properties?.isVisible === false || !(isImageOverlay(o) || isCadOverlay(o))) continue;
        const g = planSnapOf(o as ImageOverlayObject | CadOverlayObject);
        if (!g) continue;
        for (const p of g.points) if (inReach(p)) points.push(p);
        // Linie über den Umkreis hinweg (lange Wand): Rechteck der Linie schneidet das Fangquadrat
        for (const sg of g.segments) {
          const [a, b] = sg;
          if (Math.max(a.x, b.x) < near.x - r || Math.min(a.x, b.x) > near.x + r || Math.max(a.y, b.y) < near.y - r || Math.min(a.y, b.y) > near.y + r) continue;
          segments.push(sg);
        }
      }
    }
    // building lines: facades (≥ 6 m) of the visible surrounding buildings
    const alignLines: [Point2, Point2][] = [];
    if (ws.showContext)
      for (const b of contextBuildings) {
        if (b.hidden) continue;
        addRing(b.polygon);
        b.polygon.forEach((p, i) => {
          const q = b.polygon[(i + 1) % b.polygon.length];
          if (Math.hypot(q.x - p.x, q.y - p.y) >= 6) alignLines.push([p, q]);
        });
      }
    return { points, segments, alignLines };
  }

  /** Bäume, die beim Zeichnen schon zu sehen sind (Werte aus dem Vegetations-Panel) */
  function vegetationPreview(zone: 'park' | 'tree-row' | 'tree', pts: Point2[]): PlacedTree[] {
    const d = ws.vegetationDefaults;
    if (zone === 'tree') {
      const p = pts[pts.length - 1];
      return p ? [{ pos: p, h: d.tree.height, crown: d.tree.crown, id: 'preview' }] : [];
    }
    if (zone === 'tree-row') return pts.length >= 2 ? pointsAlong(pts, d.row.spacing).map((pos) => ({ pos, h: d.row.height, crown: crownFor(d.row.height), id: 'preview' })) : [];
    if (pts.length < 3) return [];
    const park = {
      id: 'preview',
      type: 'park' as const,
      footprint: { type: 'polygon' as const, polygon: pts },
      transformation: { position: { x: 0, y: 0 }, rotation: 0 },
      properties: { isLocked: false, isVisible: true, name: '', treeSpacing: d.park.spacing, treeHeight: d.park.height, heightVariation: d.park.variation, edgeDistance: d.park.edge, seed: d.park.seed }
    };
    return parkTrees(park, vegetationObstacles(ws.objects));
  }

  function complete(r: DrawResult) {
    // a line building drawn from / to an open end of another line building joins it (L, U, ring)
    if (r.kind === 'building' && r.mode === 'polyline') {
      const j = joinDrawnBuilding(r, ws.objects);
      if (j) {
        ws.lastTool = ws.tool;
        ws.setTool('select');
        ws.selectedId = j.building.id;
        void ws.applyJoin(j);
        return;
      }
    }
    // neue Gebäude mit der Hauptnutzung der Variante (Dok. 132 §4), nicht immer Wohnen
    const obj = createFromDraw(r, ws.zoneTool, ws.objects, ws.vegetationDefaults, ws.scenarioUse);
    // Geländemodellierung: Plateau auf mittlerer Geländehöhe der Fläche (Abtrag ≈ Auftrag), in m ü. NN
    if (obj.type === 'terrainMod' && r.kind === 'zone') {
      const h = view?.relief ?? null;
      const datum = ws.terrainDatum ?? 0;
      obj.properties.level = Math.round(((h ? meanHeightIn(h, r.polygon) : 0) + datum) * 10) / 10;
    }
    // Darstellung aus der Unterleiste (Nutzer 01.12.2026): einfach = weiß mit Wohnungsteilung, detailliert = Fassade und Material
    if (obj.type === 'building') {
      const detail = ws.drawDetail;
      obj.properties = { ...obj.properties, darstellung: detail, ...(detail === 'detailliert' ? { facadeDesign: ws.designForNewBuilding(obj.transformation.position) } : {}) };
      if (detail === 'detailliert' && !ws.showFacade) ws.setShowFacade(true);
    }
    ws.add([obj]);
    // Einzelbäume: das Werkzeug bleibt aktiv, jeder Klick setzt einen weiteren Baum (Esc beendet)
    if (r.kind === 'point') return;
    ws.lastTool = ws.tool;
    ws.setTool('select');
    ws.selectedId = obj.id;
    // Dok. 63: ein gezeichnetes Liniengebäude bekommt sofort Abschnitte, Kerne und Wohnungen (wie Hektars „Detailed building“)
    // Nutzer 30.11.2026: auch ein frei gezeichnetes Polygon (Taste P) wird geteilt
    if (obj.type === 'building' && (obj.footprint.type === 'polyline' || obj.footprint.type === 'polygon')) {
      // gezeichnet an/in ein bestehendes Gebäude (Riegel in einer O-Form, Anbau an eine Fassade): Rückfrage „verbinden?“
      ws.offerMerge(obj.id);
      // Nutzer 11.12.2026: das neue Gebäude bekommt gleich Grundrisse (nach der Teilung; wartet eine Rückfrage, nach der Antwort)
      ws.markFreshDrawn(obj.id);
      void ws.divideDrawn(obj as BuildingObject).then((ok) => (ok ? ws.planFresh([obj.id]) : undefined));
    }
  }

  /** „Als Grundstücksgrenze übernehmen“: geschlossener Linienzug der Zeichnung unter dem Klick → neue Grundstücksgrenze */
  function pickCadOutline(e: MouseEvent) {
    const id = cadTools.outlinePick;
    cadTools.outlinePick = null;
    const o = ws.objects.find((x) => x.id === id);
    const g = view?.groundPoint(e.clientX, e.clientY);
    if (!o || !isCadOverlay(o) || !g) return;
    const ring = closedPathAt(o, g);
    if (!ring) {
      notify.info(t('No closed outline of the drawing at this point.'));
      return;
    }
    const zone = createFromDraw({ kind: 'zone', polygon: ring }, 'site-boundary', ws.objects, ws.vegetationDefaults);
    ws.add([zone]);
    ws.selectedId = zone.id;
    notify.success(t('Site boundary created from the drawing.'));
  }

  export function handleKey(e: KeyboardEvent): boolean {
    if (cadTools.outlinePick && e.key === 'Escape') {
      cadTools.outlinePick = null;
      return true;
    }
    if (ws.walkMode !== 'off') {
      if (e.key === 'Escape') {
        ws.walkMode = 'off';
        return true;
      }
      if (view?.walking && view.walkKey(e.key, true)) return true;
    }
    if ((handleDrag || ctxMove) && e.key === 'Escape') {
      cancelEdit();
      return true;
    }
    if (planFitter.calibrating && planScale?.keydown(e)) return true;
    if (measure?.keydown(e)) return true;
    if (xfKey(e)) return true;
    return draw?.keydown(e) ?? false;
  }
  export function cancelDraw() {
    if (draw && (draw.points.length || draw.phase === 'height')) {
      draw.reset();
      return true;
    }
    return false;
  }

  // ---- Pointer ----
  function objCenter(id: string): Point2 | null {
    const o = ws.objects.find((x) => x.id === id);
    if (!o) return null;
    return 'footprint' in o && o.footprint ? centroid(transformPoints(footprintPolygon(o.footprint), o.transformation)) : o.transformation.position;
  }

  // ---- direct editing: handles of the selection ----
  const toLocal = (p: Point2, tr: { position: Point2; rotation: number }) => {
    const r = (-(tr.rotation ?? 0) * Math.PI) / 180;
    const x = p.x - tr.position.x;
    const y = p.y - tr.position.y;
    return { x: +(x * Math.cos(r) - y * Math.sin(r)).toFixed(3), y: +(x * Math.sin(r) + y * Math.cos(r)).toFixed(3) };
  };
  /** point halfway along a polyline */
  function midAlong(pts: Point2[]): Point2 {
    const L = pts.slice(1).reduce((s, p, i) => s + Math.hypot(p.x - pts[i].x, p.y - pts[i].y), 0);
    let acc = 0;
    for (let i = 1; i < pts.length; i++) {
      const l = Math.hypot(pts[i].x - pts[i - 1].x, pts[i].y - pts[i - 1].y);
      if (acc + l >= L / 2 && l > 0) {
        const t = (L / 2 - acc) / l;
        return { x: pts[i - 1].x + (pts[i].x - pts[i - 1].x) * t, y: pts[i - 1].y + (pts[i].y - pts[i - 1].y) * t };
      }
      acc += l;
    }
    return pts[0];
  }
  const blockTop = (bl: { zOffset?: number; firstFloorHeight: number; floorHeight: number; numberOfFloors: number }) =>
    (bl.zOffset ?? 0) + (bl.numberOfFloors > 0 ? bl.firstFloorHeight + (bl.numberOfFloors - 1) * bl.floorHeight : 0);
  const isClosedPts = (p: Point2[]) => p.length > 3 && Math.hypot(p[0].x - p[p.length - 1].x, p[0].y - p[p.length - 1].y) < 0.05;

  function handlesFor(): EditHandle[] {
    const hs: EditHandle[] = [];
    if (ws.tool !== 'select' || ws.transformMode !== 'none' || ws.readOnly || ws.parcelMode) return hs;
    const sel = ws.selected;
    if (sel && !sel.properties?.isLocked && 'footprint' in sel && sel.footprint) {
      if (sel.type === 'building') {
        const b = sel as BuildingObject;
        const fp = b.footprint;
        const d = b.detailing;
        // whole building: on the longest section / the footprint
        const ref =
          d.type === 'detailed' && d.blocks.length
            ? transformPoints(midAlongBlock(d.blocks), b.transformation)[0]
            : fp.type === 'polyline'
              ? transformPoints([midAlong(fp.points)], b.transformation)[0]
              : centroid(transformPoints(footprintPolygon(fp), b.transformation));
        hs.push({ kind: 'height', at: ref, z: buildingHeight(b) + 2.5, objectId: b.id });
        if (d.type === 'detailed' && d.blocks.length >= 2)
          d.blocks.forEach((bl, k) => {
            const at = transformPoints([midAlong(bl.centerline)], b.transformation)[0];
            hs.push({ kind: 'section', at, z: blockTop(bl) + 1, objectId: b.id, index: k });
          });
        // push/pull grips on every outer face of every section (the section becomes a rectangular building of its own)
        if (d.type === 'detailed')
          d.blocks.forEach((bl, k) => {
            for (const w of sectionWalls(b, k)) hs.push({ kind: 'wall', at: w.mid, z: Math.max(1, blockTop(bl) / 2), faceTop: blockTop(bl), objectId: b.id, index: k, wall: { a: w.a, b: w.b, n: w.n } });
          });
        // Staffelgeschoss: die zurückgesetzten Wände ziehen = Tiefe des Rücksprungs ändern (Nutzer 17.12.2026)
        for (const f of staffelFaces(b)) hs.push({ kind: 'staffel', at: { x: (f.a.x + f.b.x) / 2, y: (f.a.y + f.b.y) / 2 }, z: (f.z0 + f.z1) / 2, faceBottom: f.z0, faceTop: f.z1, objectId: b.id, index: f.k, wall: { a: f.a, b: f.b, n: f.n } });
        const pts = fp.type === 'polyline' ? fp.points : fp.polygon;
        const n = fp.type === 'polyline' && isClosedPts(pts) ? pts.length - 1 : pts.length;
        transformPoints(pts.slice(0, n), b.transformation).forEach((p, i) => hs.push({ kind: 'vertex', at: p, z: 0.4, objectId: b.id, index: i }));
      } else if (sel.type === 'parking' && (sel as ParkingObject).properties.garage?.ramp) {
        // planned garage: grip on the ramp entrance (wall side), drag along the garage edge
        const r = transformPoints((sel as ParkingObject).properties.garage!.ramp!, sel.transformation);
        hs.push({ kind: 'ramp', at: { x: (r[0].x + r[1].x) / 2, y: (r[0].y + r[1].y) / 2 }, z: 0.4, objectId: sel.id });
      } else if (isImageOverlay(sel) || isCadOverlay(sel) || isModelOverlay(sel)) {
        // hochgeladener Plan bzw. importierte Zeichnung: Eckgriffe skalieren (gegenüberliegende Ecke bleibt stehen)
        overlayCorners(sel as ImageOverlayObject).forEach((p, i) => hs.push({ kind: 'vertex', at: p, z: 0.4, objectId: sel.id, index: i }));
      } else if (sel.type === 'zone') {
        const z = sel as ZoneObject;
        transformPoints(z.footprint.polygon, z.transformation).forEach((p, i) => hs.push({ kind: 'vertex', at: p, z: 0.4, objectId: z.id, index: i }));
      } else if (sel.type === 'terrainMod') {
        // Geländemodellierung: Ecken verschieben, Höhenpfeil in der Mitte (Hektar) – nur mit 3D-Gelände
        const poly = transformPoints((sel as TerrainModObject).footprint.polygon, sel.transformation);
        poly.forEach((p, i) => hs.push({ kind: 'vertex', at: p, z: 0.4, objectId: sel.id, index: i }));
        if (ws.terrainDatum != null) hs.push({ kind: 'height', at: centroid(poly), z: 1.2, objectId: sel.id });
      } else if ((sel.type === 'parking' && (sel as ParkingObject).properties.type === 'ground-parking') || sel.type === 'park') {
        // Parkplatz und Park (Nutzer 01.12.2026): Ecken nach dem Zeichnen weiter verschiebbar wie bei Zonen
        if (sel.footprint.type === 'polygon')
          transformPoints(sel.footprint.polygon, sel.transformation).forEach((p, i) => hs.push({ kind: 'vertex', at: p, z: 0.4, objectId: sel.id, index: i }));
      }
    } else if (ws.contextBuildings.selectedId !== null && contextEditable) {
      const cid = String(ws.contextBuildings.selectedId);
      const parts = contextBuildings.filter((p) => (p.buildingId ?? p.id) === cid);
      if (parts.length) {
        const big = parts.reduce((a, b) => (Math.abs(area(b.polygon)) > Math.abs(area(a.polygon)) ? b : a));
        hs.push({ kind: 'height', at: centroid(big.polygon), z: Math.max(...parts.map((p) => p.height)) + 2.5, contextId: cid });
        // push/pull grips in the middle of every outer wall (walls between parts are skipped)
        for (const part of parts) {
          const P = part.polygon;
          const ccw = area(P) > 0;
          P.forEach((a, i) => {
            const b = P[(i + 1) % P.length];
            const L = Math.hypot(b.x - a.x, b.y - a.y);
            if (L < 2) return;
            const n = ccw ? { x: (b.y - a.y) / L, y: -(b.x - a.x) / L } : { x: -(b.y - a.y) / L, y: (b.x - a.x) / L };
            const m = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
            const probe = { x: m.x + n.x * 0.4, y: m.y + n.y * 0.4 };
            if (parts.some((o) => o !== part && pointInPolygon(probe, o.polygon))) return;
            hs.push({ kind: 'wall', at: m, z: Math.max(1, part.height / 2), faceTop: part.height, contextId: cid, wall: { a, b, n } });
          });
        }
      }
    }
    return hs;
  }
  type StaffelOp = Extract<StackOp, { type: 'staffel' }> & { blocks?: number[] };
  /** Staffel, die für Abschnitt k gilt (je Abschnitt aus dem Generator oder für das ganze Gebäude); k = −1 ohne Abschnitte */
  function staffelOpFor(b: BuildingObject, k: number): StaffelOp | undefined {
    return (stackOps(b as any) as StackOp[]).find((o): o is StaffelOp => o.type === 'staffel' && (!(o as StaffelOp).blocks?.length || (o as StaffelOp).blocks!.includes(k)));
  }
  /** Stapel mit geänderter Tiefe der Staffel von Abschnitt k */
  function stackWithStaffelDepth(b: BuildingObject, k: number, depth: number): StackOp[] {
    // stackOps liefert je Aufruf neue Objekte: die Staffel über ihre Stelle in derselben Liste finden
    const ops = stackOps(b as any) as StackOp[];
    const i = ops.findIndex((o) => o.type === 'staffel' && (!(o as StaffelOp).blocks?.length || (o as StaffelOp).blocks!.includes(k)));
    return ops.map((o, j) => (j === i ? { ...o, depth } : o));
  }
  /** zurückgesetzte Wände der Staffelgeschosse (Welt): Kanten des Staffelumrisses, die nicht auf dem Umriss darunter liegen */
  function staffelFaces(b: BuildingObject): { k: number; a: Point2; b: Point2; n: Point2; z0: number; z1: number }[] {
    const ops = stackOps(b as any);
    // nur reine Staffeln: mit Rücksprung oder Auskragung wären die veränderten Teile nicht eindeutig zuzuordnen
    if (!ops.length || ops.some((o) => o.type !== 'staffel')) return [];
    const sp = stackParts(b as any);
    if (!sp) return [];
    const out: { k: number; a: Point2; b: Point2; n: Point2; z0: number; z1: number }[] = [];
    const segDist = (p: Point2, a: Point2, c: Point2) => {
      const dx = c.x - a.x;
      const dy = c.y - a.y;
      const L2 = dx * dx + dy * dy;
      const t = L2 > 1e-12 ? Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / L2)) : 0;
      return Math.hypot(p.x - a.x - t * dx, p.y - a.y - t * dy);
    };
    for (const up of sp.parts) {
      if (!up.modified) continue;
      const k = up.blockIndex ?? -1;
      if (!staffelOpFor(b, k)) continue;
      const low = sp.parts.filter((p) => p.blockIndex === up.blockIndex && !p.modified);
      if (!low.length) continue;
      const W = transformPoints(up.polygon, b.transformation);
      const lows = low.map((p) => transformPoints(p.polygon, b.transformation));
      const ccw = area(W) > 0;
      W.forEach((a, i) => {
        const c = W[(i + 1) % W.length];
        const L = Math.hypot(c.x - a.x, c.y - a.y);
        if (L < 1) return;
        const m = { x: (a.x + c.x) / 2, y: (a.y + c.y) / 2 };
        // bündige Kante (steht auf der Fassade darunter) oder Fuge zum Nachbarabschnitt: kein Griff
        if (lows.some((P) => P.some((p, j) => segDist(m, p, P[(j + 1) % P.length]) < 0.05))) return;
        const n = ccw ? { x: (c.y - a.y) / L, y: -(c.x - a.x) / L } : { x: -(c.y - a.y) / L, y: (c.x - a.x) / L };
        out.push({ k, a, b: c, n, z0: up.z0, z1: up.z1 });
      });
    }
    return out;
  }
  /** the rectangle a section becomes when face `wall` is pushed by `off` metres (null without a section outline) */
  function pushedSectionRect(b: BuildingObject, k: number, wall: { a: Point2; b: Point2; n: Point2 }, off: number): Point2[] | null {
    const P = sectionOutline(b, k);
    if (!P) return null;
    const moved = P.map((pt) => pushPointOnWall(pt, wall, off) ?? pt);
    return axisRect(moved, sectionAxis(b, k));
  }
  const area = (q: Point2[]) => q.reduce((s, p, i) => s + p.x * q[(i + 1) % q.length].y - q[(i + 1) % q.length].x * p.y, 0) / 2;
  /** middle of the longest section's centreline (local) */
  function midAlongBlock(blocks: { centerline: Point2[] }[]): Point2[] {
    const len = (pts: Point2[]) => pts.slice(1).reduce((s, p, i) => s + Math.hypot(p.x - pts[i].x, p.y - pts[i].y), 0);
    const longest = blocks.reduce((a, b) => (len(b.centerline) > len(a.centerline) ? b : a));
    return [midAlong(longest.centerline)];
  }
  $effect(() => {
    void ws.selected;
    void ws.objects;
    void ws.tool;
    void ws.transformMode;
    void ws.contextBuildings.selectedId;
    void ws.contextBuildings.entities;
    if (!view) return;
    const hs = handlesFor();
    untrack(() => view?.setHandles(hs));
  });

  function floorsLabel(n: number, h: number) {
    return t('{n} storeys · {h} m', { n, h: h.toFixed(1) });
  }
  /** Nutzung des obersten Geschosses (eines Abschnitts): neue Geschosse am Höhengriff übernehmen sie (Dok. 121 §14.2) */
  function topUse(b: BuildingObject, blockIndex?: number): string {
    const fl = floorUsesOf(b as never).filter((f) => blockIndex === undefined || f.blockIndex === blockIndex);
    return fl.reduce((a, f) => (f.floor >= a.floor ? f : a), fl[0] ?? { use: 'apartments', floor: 0 }).use;
  }
  /** Zusatz „+2 Büro“ bzw. „−1 Hotel“ zur Höhenbeschriftung */
  function useDelta(b: BuildingObject, delta: number, blockIndex?: number): string {
    if (!delta) return '';
    const id = topUse(b, blockIndex);
    const name = ws.buildingFunctions.find((f) => f.id === id)?.name ?? id;
    return ` · ${delta > 0 ? '+' : '−'}${Math.abs(delta)} ${t(name)}`;
  }
  /** Geschosshöhe der Nutzung (Profil), sonst die vorhandene */
  const useFloorHeight = (id: string, fallback: number) => useOf(id)?.floorHeight.regular ?? fallback;

  let terrainRaf = 0;
  const fmtM3 = (v: number) => formatNumber(Math.round(v / 10) * 10, 0);
  /**
   * Plateauhöhe ziehen: Gelände live anheben/absenken (Hektar). Der Doppelpfeil wandert mit der Höhe, eine rote Lotlinie
   * läuft durch ihn (07.12.2026); das Schild neben dem Griff zeigt die Höhe ü. NN und die Massen.
   */
  function dragTerrain(e: PointerEvent, o: TerrainModObject, z: number) {
    if (!view || !handleDrag || !baseRelief || ws.terrainDatum == null) return;
    const z0 = handleDrag.z0 ?? z;
    const level = Math.round((o.properties.level + (z - z0)) * 10) / 10;
    if (handleDrag.value === level) return;
    handleDrag.value = level;
    const datum = ws.terrainDatum;
    const mods = terrainMods().map((m) => (m.id === o.id ? { ...m, z: level - datum } : m));
    const i = mods.findIndex((m) => m.id === o.id);
    const x = e.clientX;
    const y = e.clientY;
    const at = handleDrag.h.at;
    cancelAnimationFrame(terrainRaf);
    terrainRaf = requestAnimationFrame(() => {
      if (!view || !baseRelief || !handleDrag) return;
      const after = applyTerrainMods(baseRelief, mods);
      view.previewGround(after);
      const grip = view.previewPlumb(at, after(at.x, at.y) + 1.2);
      const b = i >= 0 ? massBalance(applyTerrainMods(baseRelief, mods.slice(0, i)), mods[i], 2) : null;
      editLabel = {
        x: grip?.x ?? x,
        y: grip?.y ?? y,
        text: t('{h} m a.s.l.', { h: formatNumber(level, 1) }) + (b ? ` · ${t('Cut {v} m³', { v: fmtM3(b.cut) })} · ${t('Fill {v} m³', { v: fmtM3(b.fill) })}` : '')
      };
    });
  }

  /** live preview while a handle is dragged; returns the value to commit (storeys / height / –) */
  function dragHandle(e: PointerEvent) {
    if (!view || !handleDrag) return;
    const h = handleDrag.h;
    if (h.kind === 'staffel' && h.wall && h.objectId) {
      const p = view.planePoint(e.clientX, e.clientY, h.faceBottom ?? 0, h.objectId);
      const p0 = handleDrag.vertex;
      const b = ws.objects.find((x) => x.id === h.objectId) as BuildingObject | undefined;
      const op = b ? staffelOpFor(b, h.index ?? -1) : undefined;
      if (!p || !p0 || !b || !op) return;
      // nach außen ziehen = weniger Rücksprung; 0,5 … 8 m wie im Gebäudefeld
      const off = (p.x - p0.x) * h.wall.n.x + (p.y - p0.y) * h.wall.n.y;
      const depth = Math.max(0.5, Math.min(8, Math.round((op.depth - off) * 10) / 10));
      handleDrag.value = depth;
      const sp = stackParts({ ...b, properties: { ...b.properties, stack: stackWithStaffelDepth(b, h.index ?? -1, depth) } } as any);
      const bi = (h.index ?? -1) < 0 ? null : h.index;
      view.previewStaffel((sp?.parts ?? []).filter((q) => q.modified && q.blockIndex === bi).map((q) => transformPoints(q.polygon, b.transformation)), h.faceBottom ?? 0, b.id);
      editLabel = { x: e.clientX, y: e.clientY, text: t('Top floor set back {d} m', { d: formatNumber(depth, 1) }) };
      return;
    }
    if (h.kind === 'wall' && h.wall && h.objectId) {
      const p = view.groundPoint(e.clientX, e.clientY);
      const p0 = handleDrag.vertex;
      const b = ws.objects.find((x) => x.id === h.objectId) as BuildingObject | undefined;
      if (!p || !p0 || !b) return;
      const off = Math.round(((p.x - p0.x) * h.wall.n.x + (p.y - p0.y) * h.wall.n.y) * 10) / 10;
      handleDrag.value = off;
      const rect = pushedSectionRect(b, h.index!, h.wall, off);
      handleDrag.ramp = rect;
      if (rect) {
        view.previewOutline(rect, true);
        const L = Math.hypot(rect[1].x - rect[0].x, rect[1].y - rect[0].y);
        const D = Math.hypot(rect[2].x - rect[1].x, rect[2].y - rect[1].y);
        editLabel = { x: e.clientX, y: e.clientY, text: `${off > 0 ? '+' : ''}${off.toFixed(1)} m · ${L.toFixed(1)} × ${D.toFixed(1)} m` };
      }
      return;
    }
    if (h.kind === 'wall' && h.wall && h.contextId) {
      const p = view.groundPoint(e.clientX, e.clientY);
      const p0 = handleDrag.vertex;
      if (!p || !p0) return;
      const off = Math.round(((p.x - p0.x) * h.wall.n.x + (p.y - p0.y) * h.wall.n.y) * 10) / 10;
      handleDrag.value = off;
      const parts = contextBuildings.filter((q) => (q.buildingId ?? q.id) === h.contextId);
      const moved = parts.map((q) => q.polygon.map((pt) => pushPointOnWall(pt, h.wall!, off) ?? pt));
      view.previewOutline(moved[0] ?? null, true, undefined, moved.slice(1));
      editLabel = { x: e.clientX, y: e.clientY, text: `${off > 0 ? '+' : ''}${off.toFixed(1)} m` };
      return;
    }
    if (h.kind === 'ramp') {
      const p = view.groundPoint(e.clientX, e.clientY);
      const o = ws.objects.find((x) => x.id === h.objectId) as ParkingObject | undefined;
      if (!p || !o?.properties.garage) return;
      const pr = o.properties;
      const outline = transformPoints(o.footprint.polygon, o.transformation);
      // Treppenräume aus den Grundrissen (garageRamp.ts); quer oder längs an der Wand, je nach Zeigerlage (rampFollow)
      const site = rampSiteOf(o, ws.objects);
      if (!site) return;
      const cores = site.cores;
      const fr = followRamp(site, p);
      if (!fr) return;
      const ramp = fr.ramp;
      // Zufahrt nur aus dem Straßenraum: die Einfahrt muss an einer Straßenkante der Zone liegen
      const problem = fr.problem;
      handleDrag.ramp = problem ? null : ramp;
      view.previewOutline(ramp, true, { p: { x: (ramp[0].x + ramp[1].x) / 2, y: (ramp[0].y + ramp[1].y) / 2 }, snapped: !problem, guides: [] });
      const n = problem ? 0 : garageLayout(outline, cores, ramp, { ...garageSizeProps(pr), arrangement: pr.garage?.arrangement ?? null, land: pr.garage?.land ?? null, maxSpotsPerRow: pr.maxSpotsPerRow ?? null, spotAngle: pr.garage?.angle ?? null }).spots.length;
      editLabel = {
        x: e.clientX,
        y: e.clientY,
        text: problem === 'core' ? t('Ramp collides with a core') : problem === 'street' ? t('The ramp must start at a street, not at a neighbouring plot') : problem ? t('Ramp leaves the garage') : t('{n} spots per level', { n })
      };
      return;
    }
    if (h.kind === 'vertex') {
      const raw = view.groundPoint(e.clientX, e.clientY);
      if (!raw) return;
      const o = ws.liveOriginal(h.objectId!) ?? ws.objects.find((x) => x.id === h.objectId);
      if (o && (isImageOverlay(o) || isCadOverlay(o) || isModelOverlay(o))) {
        const io = o as ImageOverlayObject;
        const { f, anchor } = cornerScale(io, h.index!, raw);
        const n = { ...io, ...scaleOverlay(io, f, anchor) } as ImageOverlayObject;
        handleDrag.vertex = raw;
        view.previewOutline(overlayCorners(n), true);
        editLabel = { x: e.clientX, y: e.clientY, text: t('Width {w} m', { w: formatNumber(overlaySize(n).width, 0) }) };
        return;
      }
      if (!o || !('footprint' in o) || !o.footprint) return;
      const line = o.footprint.type === 'polyline';
      const all = transformPoints(line ? (o.footprint as any).points : (o.footprint as any).polygon, o.transformation);
      const ring = line ? isClosedPts(all) : true;
      const base = line && ring ? all.slice(0, -1) : all;
      const n = base.length;
      const i = h.index!;
      const at = (k: number): Point2 | undefined => (ring ? base[((k % n) + n) % n] : base[k]);
      const neighbours: { at: Point2; beyond?: Point2 }[] = [];
      for (const [a, b] of [
        [at(i - 1), at(i - 2)],
        [at(i + 1), at(i + 2)]
      ])
        if (a && (!ring || n >= 3)) neighbours.push({ at: a, beyond: b && b !== base[i] ? b : undefined });
      const px = (q: Point2) => {
        const s2 = view!.toScreen(q);
        return Math.hypot(s2.x - e.clientX, s2.y - e.clientY);
      };
      // Alt held: free placement without snapping
      const s = e.altKey ? { p: raw, kind: null, guides: [] } : snapDraggedCorner(raw, px, snapGeometry(o.id, raw), neighbours, base[i]);
      const p = s.p;
      handleDrag.vertex = p;
      const snapFb = { p, snapped: s.kind !== null, guides: s.guides };
      if (line) {
        const fp = o.footprint as any;
        const w = [...all];
        w[i] = p;
        if (ring && i === 0) w[w.length - 1] = p;
        // Tiefe je Schenkel: Vorschau mit der Tiefe jeder Seite
        view.previewOutline(polylineToPolygon(w, footprintDepths({ ...fp, points: w }), fp.alignment ?? 'center'), true, snapFb);
        // Live-Grundriss (Dok. 121 §17): Ringe und Liniengebäude teilen sich beim Ziehen laufend neu
        if (o.type === 'building' && !e.shiftKey) {
          const pts = fp.points.map((q: Point2) => ({ ...q }));
          pts[i] = toLocal(p, o.transformation);
          if (ring && i === 0) pts[pts.length - 1] = { ...pts[i] };
          ws.liveReshape(o as BuildingObject, { ...fp, points: pts });
        }
        // Dok. 63: Gebäudelänge beim Ziehen eines Endpunkts (in Achsrichtung rastet der Punkt auf der Verlängerung ein)
        if (o.type === 'building' && !ring && (i === 0 || i === n - 1)) {
          const L = w.slice(1).reduce((acc, q, k) => acc + Math.hypot(q.x - w[k].x, q.y - w[k].y), 0);
          editLabel = { x: e.clientX, y: e.clientY, text: t('Length {l} m', { l: formatNumber(L, 1) }) };
          return;
        }
      } else {
        const w = [...all];
        w[i] = p;
        view.previewOutline(w, true, snapFb);
        if (o.type === 'building' && !e.shiftKey) {
          const poly = (o.footprint as any).polygon.map((q: Point2) => ({ ...q }));
          poly[i] = toLocal(p, o.transformation);
          ws.liveReshape(o as BuildingObject, { ...(o.footprint as any), polygon: poly });
        }
      }
      editLabel = null;
      return;
    }
    const z = view.heightOnAxis(e.clientX, e.clientY, h.at);
    if (z === null) return;
    const tm = h.objectId ? ws.objects.find((x) => x.id === h.objectId) : undefined;
    if (tm?.type === 'terrainMod') {
      dragTerrain(e, tm as TerrainModObject, z);
      return;
    }
    const top = z - (h.kind === 'section' ? 1 : 2.5);
    if (h.contextId) {
      const parts = contextBuildings.filter((p) => (p.buildingId ?? p.id) === h.contextId);
      const orig = Math.max(1, ...parts.map((p) => p.height));
      const nh = Math.max(1, Math.round(top * 2) / 2);
      handleDrag.value = nh;
      view.previewHeightScale({ contextId: h.contextId }, nh / orig);
      editLabel = { x: e.clientX, y: e.clientY, text: t('{h} m', { h: nh.toFixed(1) }) };
      return;
    }
    const b = ws.objects.find((x) => x.id === h.objectId) as BuildingObject | undefined;
    if (!b) return;
    const d = b.detailing;
    if (h.kind === 'section' && d.type === 'detailed') {
      const bl = d.blocks[h.index!];
      const n = Math.max(1, Math.min(40, bl.numberOfFloors + Math.round((top - blockTop(bl)) / bl.floorHeight)));
      handleDrag.value = n;
      const nt = blockTop({ ...bl, numberOfFloors: n });
      view.previewHeightScale({ objectId: b.id, blockIndex: h.index }, nt / Math.max(0.1, blockTop(bl)));
      editLabel = { x: e.clientX, y: e.clientY, text: floorsLabel(n, nt) + useDelta(b, n - bl.numberOfFloors, h.index) };
      return;
    }
    // whole building: storeys from the height (basic / detailed: all sections shift by the same number of storeys)
    const H = buildingHeight(b);
    // rastet je Geschosshöhe der Nutzung des obersten Geschosses (einfache Gebäude, Volumen); detaillierte haben eine Höhe je Abschnitt
    const fh = d.type === 'detailed' ? d.blocks[0]?.floorHeight ?? 3 : d.type === 'basic' ? useFloorHeight(topUse(b), d.floors[1]?.height ?? d.floors[0]?.height ?? 3) : useFloorHeight(topUse(b), 3);
    const delta = Math.round((top - H) / fh);
    const nH = Math.max(fh, H + delta * fh);
    handleDrag.value = delta;
    view.previewHeightScale({ objectId: b.id }, nH / Math.max(0.1, H));
    const nTop = d.type === 'detailed' ? Math.max(...d.blocks.map((x) => Math.max(1, x.numberOfFloors + delta))) : d.type === 'basic' ? Math.max(1, d.floors.length + delta) : 0;
    editLabel = { x: e.clientX, y: e.clientY, text: (d.type === 'volume' ? t('{h} m', { h: nH.toFixed(1) }) : floorsLabel(nTop, nH)) + useDelta(b, delta) };
  }

  async function commitHandle() {
    if (!view || !handleDrag) return;
    const { h, value, vertex } = handleDrag;
    const handleDrag_ramp = handleDrag.ramp ?? null;
    handleDrag = null;
    editLabel = null;
    view.controls.enabled = true;
    if (h.kind === 'staffel') {
      view.previewOutline(null);
      const b = ws.objects.find((x) => x.id === h.objectId) as BuildingObject | undefined;
      const op = b ? staffelOpFor(b, h.index ?? -1) : undefined;
      if (!b || !op || value == null || Math.abs(value - op.depth) < 0.05) return;
      const next = stackWithStaffelDepth(b, h.index ?? -1, value);
      ws.update(b.id, (o) => {
        ((o as BuildingObject).properties as Record<string, unknown>).stack = next;
        return o;
      });
      return;
    }
    if (h.kind === 'wall') {
      view.previewOutline(null);
      if (h.wall && h.contextId && value) ws.contextBuildings.pushWall(Number(h.contextId), h.wall, value, ws.referencePoint);
      if (h.wall && h.objectId && value && handleDrag_ramp) {
        const b = ws.objects.find((x) => x.id === h.objectId) as BuildingObject | undefined;
        if (b) await ws.sectionToTower(b, h.index!, handleDrag_ramp);
      }
      return;
    }
    if (h.kind === 'height' && h.objectId && ws.objects.find((x) => x.id === h.objectId)?.type === 'terrainMod') {
      cancelAnimationFrame(terrainRaf);
      view.previewPlumb(null);
      if (value == null) {
        view.previewGround(null);
        return;
      }
      ws.update(h.objectId, (x) => {
        const q = x as TerrainModObject;
        q.properties = { ...q.properties, level: value };
        return q;
      });
      return;
    }
    if (h.kind === 'ramp') {
      view.previewOutline(null);
      const ramp = handleDrag_ramp;
      const o = ws.objects.find((x) => x.id === h.objectId) as ParkingObject | undefined;
      if (!ramp || !o?.properties.garage) return;
      const tr = o.transformation;
      const rel = ramp.map((q) => toLocal(q, tr));
      ws.update(o.id, (x) => {
        const q = x as ParkingObject;
        q.properties = { ...q.properties, garage: { ...q.properties.garage!, ramp: rel } };
        return q;
      });
      return;
    }
    if (h.kind === 'vertex') {
      view.previewOutline(null);
      ws.liveReshapeEnd();
      if (!vertex) return;
      const o = ws.objects.find((x) => x.id === h.objectId);
      if (o && (isImageOverlay(o) || isCadOverlay(o) || isModelOverlay(o))) {
        const { f, anchor } = cornerScale(o as ImageOverlayObject, h.index!, vertex);
        ws.update(o.id, (x) => ({ ...x, ...scaleOverlay(x as ImageOverlayObject, f, anchor) }) as typeof x);
        return;
      }
      if (!o || !('footprint' in o) || !o.footprint) return;
      const loc = toLocal(vertex, o.transformation);
      if (o.footprint.type === 'polyline') {
        const closed = isClosedPts(o.footprint.points);
        const pts = o.footprint.points.map((p) => ({ ...p }));
        pts[h.index!] = loc;
        if (closed && h.index === 0) pts[pts.length - 1] = { ...loc };
        const fp = { ...o.footprint, points: pts };
        // Dok. 63: detaillierte Gebäude über die ganze Länge neu teilen (zu kurz → einfaches Volumen), einfache danach teilen
        if (o.type === 'building') {
          await ws.resizeLine(o as BuildingObject, fp as BuildingObject['footprint']);
          // berührt das Gebäude jetzt ein anderes (Block weitergezogen, Ecke angesetzt): Rückfrage „verbinden?“
          ws.offerMerge(o.id);
        } else ws.update(o.id, (x) => ({ ...x, footprint: fp }) as typeof x);
      } else {
        const poly = o.footprint.polygon.map((p) => ({ ...p }));
        poly[h.index!] = loc;
        ws.update(o.id, (x) => ({ ...x, footprint: { ...(x as any).footprint, polygon: poly } }) as typeof x);
        // Polygon-Gebäude nach dem Verschieben einer Ecke neu teilen (Fächerteilung passte sonst nicht mehr zum Umriss)
        const nb = ws.objects.find((x) => x.id === o.id) as BuildingObject | undefined;
        if (nb?.type === 'building' && nb.detailing.type === 'basic' && !(nb.properties as Record<string, unknown>)?.plainVolume && !ws.outlineEdit) await ws.divideDrawn(nb);
        if (nb?.type === 'building') ws.offerMerge(nb.id);
      }
      return;
    }
    if (h.contextId) {
      view.previewHeightScale({ contextId: h.contextId }, null);
      if (value !== null) ws.contextBuildings.setHeight(Number(h.contextId), value);
      return;
    }
    const b = ws.objects.find((x) => x.id === h.objectId) as BuildingObject | undefined;
    view.previewHeightScale({ objectId: h.objectId, blockIndex: h.kind === 'section' ? h.index : undefined }, null);
    if (!b || value === null) return;
    const d = b.detailing;
    if (h.kind === 'section' && d.type === 'detailed') {
      if (value === d.blocks[h.index!].numberOfFloors) return;
      const nb = JSON.parse(JSON.stringify(b)) as BuildingObject;
      (nb.detailing as any).blocks[h.index!].numberOfFloors = value;
      await ws.regenerateBuilding(nb, { changedParameter: 'floors' });
      return;
    }
    if (value === 0) return;
    if (d.type === 'detailed') {
      const nb = JSON.parse(JSON.stringify(b)) as BuildingObject;
      (nb.detailing as any).blocks.forEach((bl: any) => (bl.numberOfFloors = Math.max(1, bl.numberOfFloors + value)));
      await ws.regenerateBuilding(nb, { changedParameter: 'floors' });
    } else if (d.type === 'basic') {
      const n = Math.max(1, d.floors.length + value);
      // vorhandene Geschosse behalten (mit ihrer Nutzung); neue wiederholen das oberste mit der Geschosshöhe seiner Nutzung
      const last = d.floors[d.floors.length - 1];
      const use = last?.functionId ?? 'apartments';
      const fh = useFloorHeight(use, d.floors[1]?.height ?? 2.7);
      const floors = n <= d.floors.length ? d.floors.slice(0, n) : [...d.floors, ...Array.from({ length: n - d.floors.length }, () => ({ ...(last ?? basicFloors(1)[0]), height: fh, functionId: use }))];
      ws.update(b.id, (o) => {
        const x = o as BuildingObject;
        x.detailing = { ...(x.detailing as any), floors: floors.map((f) => ({ ...f })) };
        return x;
      });
    } else {
      const fh = useFloorHeight(topUse(b), 3);
      ws.update(b.id, (o) => {
        const x = o as BuildingObject;
        (x.detailing as any).height = Math.max(fh, buildingHeight(b) + value * fh);
        return x;
      });
    }
  }

  function cancelEdit() {
    if (!view) return;
    if (handleDrag) {
      const h = handleDrag.h;
      if (h.kind === 'vertex' || h.kind === 'wall' || h.kind === 'ramp' || h.kind === 'staffel') { view.previewOutline(null); ws.liveReshapeEnd(); }
      else if (h.kind === 'height' && h.objectId && ws.objects.find((x) => x.id === h.objectId)?.type === 'terrainMod') {
        // Geländemodellierung: Vorschau verwerfen (Gelände, Griff, Lotlinie)
        cancelAnimationFrame(terrainRaf);
        view.previewGround(null);
        view.previewPlumb(null);
        editLabel = null;
      } else view.previewHeightScale({ objectId: h.objectId, contextId: h.contextId, blockIndex: h.kind === 'section' ? h.index : undefined }, null);
      handleDrag = null;
    }
    if (ctxMove) {
      view.previewContextOffset(String(ctxMove.id), null);
      ctxMove = null;
    }
    editLabel = null;
    view.controls.enabled = true;
  }

  let lookFrom: { x: number; y: number } | null = null;
  /** Läuft in der Capture-Phase am Container, also VOR den OrbitControls am Canvas. Vorher startete OrbitControls beim
   *  Greifen eines Griffs schon das Drehen, verlor danach das pointerup (Capture lag am Container) und blieb im
   *  Drehzustand hängen: jede weitere Mausbewegung drehte die Sicht, statt die Kante zu ziehen. */
  function onPointerDown(e: PointerEvent) {
    down = { x: e.clientX, y: e.clientY, t: performance.now() };
    if (view?.walking) {
      lookFrom = { x: e.clientX, y: e.clientY };
      (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
      return;
    }
    if (!view || e.button !== 0 || ws.readOnly) return;
    // Volumen auf dem Dach zeichnen: Klicks zählen erst beim Loslassen (Ziehen dreht die Ansicht)
    if (ws.roofDraw) return;
    // grab an edit handle (height arrow, section arrow, footprint corner)
    if (ws.tool === 'select' && ws.transformMode === 'none') {
      const h = view.handleAt(e.clientX, e.clientY);
      if (h) {
        handleDrag = { h, value: null, vertex: h.kind === 'wall' ? view.groundPoint(e.clientX, e.clientY) : h.kind === 'staffel' ? view.planePoint(e.clientX, e.clientY, h.faceBottom ?? 0, h.objectId) : null };
        if (h.kind === 'height' && h.objectId && ws.objects.find((x) => x.id === h.objectId)?.type === 'terrainMod') handleDrag.z0 = view.heightOnAxis(e.clientX, e.clientY, h.at);
        view.hideHover();
        view.controls.enabled = false;
        (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
        return;
      }
      // drag the selected context building to move it
      const cid = ws.contextBuildings.selectedId;
      if (cid !== null && contextEditable) {
        const hit = view.pickAny(e.clientX, e.clientY, { context: true });
        const p = view.groundPoint(e.clientX, e.clientY);
        if (hit?.kind === 'context' && hit.id === String(cid) && p) {
          ctxMove = { id: cid, start: p, d: { x: 0, y: 0 } };
          view.controls.enabled = false;
          (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
          return;
        }
      }
    }
    // transform modes work with clicks (see xf) – the camera stays free between the clicks
  }

  /** snapped ground point for the transform clicks; `exclude`: the moving object itself (target point) */
  function xfPoint(e: PointerEvent | MouseEvent, exclude?: string[]) {
    if (!view) return null;
    const raw = view.groundPoint(e.clientX, e.clientY);
    if (!raw) return null;
    if (e.altKey) return { p: raw, snapped: false, guides: [] as { from: Point2; to: Point2 }[] };
    const px = (q: Point2) => {
      const s2 = view!.toScreen(q);
      return Math.hypot(s2.x - e.clientX, s2.y - e.clientY);
    };
    const s = snapDraggedCorner(raw, px, snapGeometry(exclude, raw), []);
    return { p: s.p, snapped: s.kind !== null, guides: s.guides };
  }
  const angleTo = (c: Point2, p: Point2) => Math.atan2(p.y - c.y, p.x - c.x);
  function xfDeg(e: PointerEvent | MouseEvent, x: { pivot: Point2; refAngle: number }, p: Point2) {
    let deg = ((angleTo(x.pivot, p) - x.refAngle) * 180) / Math.PI;
    if (e.shiftKey) deg = Math.round(deg / 15) * 15;
    return deg;
  }
  /** Ausgangslage für Verschieben/Drehen: alle Teile eines ganz gewählten Verbunds bzw. das gewählte Objekt */
  function xfStart(sel: NonNullable<typeof ws.selected>): Xf {
    const parts = ws.transformIds
      .map((id) => ws.objects.find((o) => o.id === id))
      .filter((o): o is NonNullable<typeof o> => !!o)
      .map((o) => ({ id: o.id, pos: { ...o.transformation.position }, rot: o.transformation.rotation ?? 0 }));
    return { id: sel.id, pos: { ...sel.transformation.position }, rot: sel.transformation.rotation ?? 0, parts };
  }
  /** Vorschau: alle bewegten Teile um (dx, dy) verschoben */
  function xfPreviewMove(x: Xf, dx: number, dy: number) {
    for (const q of x.parts) view?.previewTransform(q.id, { x: q.pos.x + dx, y: q.pos.y + dy }, q.rot);
  }
  /** Vorschau: alle bewegten Teile gemeinsam um `pivot` gedreht */
  function xfPreviewRotate(x: Xf, pivot: Point2, deg: number) {
    for (const q of x.parts) {
      const r = rotateAbout(q.pos, pivot, deg, q.rot);
      view?.previewTransform(q.id, r.pos, r.rot);
    }
  }
  /** Drehpunkt ohne eigenen Klick: Mitte des Verbunds bzw. des Objekts */
  function xfCenter(x: Xf): Point2 | null {
    return x.parts.length > 1 && ws.selectedComplex.length ? complexCenter(ws.selectedComplex) : objCenter(x.id);
  }
  const xfIds = (x: Xf) => x.parts.map((q) => q.id);
  function xfCancel() {
    if (xf && view) for (const q of xf.parts) view.previewTransform(q.id, q.pos, q.rot);
    xf = null;
    xfLast = null;
    editLabel = null;
    view?.previewOutline(null);
  }
  type Xf = NonNullable<typeof xf>;
  /** Zielpunkt beim Verschieben: eingetippter Abstand in Zeigerrichtung, sonst der Zeigerpunkt selbst */
  function xfTarget(x: Xf & { base: Point2 }, cursor: Point2): Point2 {
    const d = x.typed ? parseLength(x.typed) : null;
    return (d !== null && moveTarget(x.base, cursor, d)) || cursor;
  }
  /** eingetippter Winkel (°) oder null */
  const xfTypedDeg = (x: Xf) => (x.typed ? parseAngle(x.typed) : null);
  // Verbund (Dok. 69): moveSelection/rotateSelection wirken auf alle Teile gemeinsam, ein Undo-Schritt
  function xfApplyMove(x: Xf, pos: Point2) {
    xf = null;
    view?.previewOutline(null);
    ws.moveSelection(pos.x - x.pos.x, pos.y - x.pos.y);
    if (!ws.selectedComplex.length) ws.offerMerge(ws.selectedId);
    ws.transformMode = 'none';
  }
  function xfApplyRotate(x: Xf, pivot: Point2, deg: number) {
    xf = null;
    view?.previewOutline(null);
    ws.rotateSelection(pivot, deg);
    if (!ws.selectedComplex.length) ws.offerMerge(ws.selectedId);
    ws.transformMode = 'none';
  }
  /** Tasten im Verschieben/Drehen: Ziffern → Eingabepuffer, Enter bestätigt; true = verbraucht */
  function xfKey(e: KeyboardEvent): boolean {
    const sel = ws.selected;
    if (!view || ws.tool !== 'select' || ws.transformMode === 'none' || !sel || ws.selectionLocked) return false;
    if (e.metaKey || e.ctrlKey || e.altKey) return false;
    const cur: Xf = xf ?? xfStart(sel);
    if (e.key === 'Enter') {
      // Enter ohne gültige Eingabe tut nichts (und wechselt nicht ins zuletzt benutzte Zeichenwerkzeug)
      if (ws.transformMode === 'move') {
        const d = cur.typed ? parseLength(cur.typed) : null;
        const tgt = d !== null && cur.base && cur.cursor ? moveTarget(cur.base, cur.cursor, d) : null;
        if (tgt && cur.base) xfApplyMove(cur, { x: cur.pos.x + tgt.x - cur.base.x, y: cur.pos.y + tgt.y - cur.base.y });
      } else {
        const deg = xfTypedDeg(cur);
        const pivot = cur.pivot ?? xfCenter(cur);
        if (deg !== null && pivot) xfApplyRotate(cur, pivot, deg);
      }
      return true;
    }
    const nb = typedKey(cur.typed ?? '', e.key);
    if (nb === null) return false;
    xf = { ...cur, typed: nb };
    if (xfLast) xfMove(xfLast);
    else if (ws.transformMode === 'rotate') {
      // ohne Zeigerbewegung: Vorschau der Drehung um Drehpunkt bzw. Mitte
      const deg = xfTypedDeg(xf);
      const pivot = xf.pivot ?? xfCenter(xf);
      if (pivot) xfPreviewRotate(xf, pivot, deg ?? 0);
    }
    return true;
  }
  /** Beschriftung am Zeiger: Abstand bzw. Winkel, beim Tippen der Eingabepuffer */
  function xfLabel(e: PointerEvent | MouseEvent, value: string, unit: string, typed?: string) {
    const u = unit === '°' ? '°' : ` ${unit}`; // Grad ohne Leerzeichen
    editLabel = { x: e.clientX, y: e.clientY, text: typed ? `${typed}${u} ↵` : `${value}${u}` };
  }
  // a new mode or another selection starts the transform afresh
  $effect(() => {
    void ws.transformMode;
    void ws.selectedId;
    untrack(() => xfCancel());
  });
  /** click in a transform mode: next point; true = handled */
  function xfClick(e: PointerEvent): boolean {
    const sel = ws.selected;
    if (!view || ws.tool !== 'select' || ws.transformMode === 'none' || !sel || ws.selectionLocked) return false;
    const cur = xf ?? xfStart(sel);
    if (ws.transformMode === 'move') {
      if (!cur.base) {
        const q = xfPoint(e);
        if (q) xf = { ...cur, base: q.p };
        return true;
      }
      const q = xfPoint(e, xfIds(cur));
      if (!q) return true;
      const tgt = xfTarget({ ...cur, base: cur.base }, q.p);
      xfApplyMove(cur, { x: cur.pos.x + tgt.x - cur.base.x, y: cur.pos.y + tgt.y - cur.base.y });
      return true;
    }
    const q = xfPoint(e);
    if (!q) return true;
    if (!cur.pivot) xf = { ...cur, pivot: q.p };
    else if (cur.refAngle === undefined) {
      if (Math.hypot(q.p.x - cur.pivot.x, q.p.y - cur.pivot.y) > 0.2) xf = { ...cur, refAngle: angleTo(cur.pivot, q.p) };
    } else xfApplyRotate(cur, cur.pivot, xfTypedDeg(cur) ?? xfDeg(e, { pivot: cur.pivot, refAngle: cur.refAngle }, q.p));
    return true;
  }
  function xfMove(e: PointerEvent) {
    if (!view || ws.transformMode === 'none' || !ws.selected) return false;
    const x = xf;
    xfLast = e;
    if (ws.transformMode === 'move') {
      const q = xfPoint(e, x?.base ? xfIds(x) : undefined);
      if (!q) return true;
      const fb = { p: q.p, snapped: q.snapped, guides: q.guides };
      if (x?.base) {
        const tgt = xfTarget({ ...x, base: x.base }, q.p);
        xf = { ...x, cursor: q.p };
        xfPreviewMove(x, tgt.x - x.base.x, tgt.y - x.base.y);
        view.previewOutline([x.base, tgt], false, fb);
        xfLabel(e, formatNumber(Math.hypot(tgt.x - x.base.x, tgt.y - x.base.y), 2), 'm', x.typed);
      } else view.previewOutline([q.p, q.p], false, fb);
      return true;
    }
    const q = xfPoint(e);
    if (!q) return true;
    const fb = { p: q.p, snapped: q.snapped, guides: q.guides };
    const typedDeg = x ? xfTypedDeg(x) : null;
    if (x && x.typed) {
      // eingetippter Winkel: Vorschau um den Drehpunkt (vor dem ersten Klick um die Mitte)
      const pivot = x.pivot ?? xfCenter(x);
      if (pivot) xfPreviewRotate(x, pivot, typedDeg ?? 0);
      view.previewOutline(x.pivot ? [x.pivot, q.p] : [q.p, q.p], false, fb);
      xfLabel(e, '', '°', x.typed);
    } else if (!x?.pivot) {
      view.previewOutline([q.p, q.p], false, fb);
      editLabel = null;
    } else if (x.refAngle === undefined) {
      view.previewOutline([x.pivot, q.p], false, fb);
      editLabel = null;
    } else {
      const deg = xfDeg(e, { pivot: x.pivot, refAngle: x.refAngle }, q.p);
      xfPreviewRotate(x, x.pivot, deg);
      const L = Math.hypot(q.p.x - x.pivot.x, q.p.y - x.pivot.y);
      const ref = { x: x.pivot.x + Math.cos(x.refAngle) * L, y: x.pivot.y + Math.sin(x.refAngle) * L };
      view.previewOutline([ref, x.pivot, q.p], false, fb);
      // Gradanzeige: aktueller Drehwinkel, gegen den Uhrzeigersinn positiv
      xfLabel(e, formatNumber(normalizeDeg(deg), 1), '°');
    }
    return true;
  }

  function onPointerMove(e: PointerEvent) {
    if (!view) return;
    if (ws.roofDraw) {
      roofMove(e);
      return;
    }
    if (view.walking) {
      if (lookFrom) {
        view.walkLook(e.clientX - lookFrom.x, e.clientY - lookFrom.y);
        lookFrom = { x: e.clientX, y: e.clientY };
      }
      return;
    }
    if (handleDrag) {
      dragHandle(e);
      return;
    }
    if (ctxMove) {
      const p = view.groundPoint(e.clientX, e.clientY);
      if (p && down && Math.hypot(e.clientX - down.x, e.clientY - down.y) > 4) {
        ctxMove.d = { x: p.x - ctxMove.start.x, y: p.y - ctxMove.start.y };
        view.previewContextOffset(String(ctxMove.id), ctxMove.d);
      }
      return;
    }
    if (ws.tool === 'select' && ws.transformMode !== 'none' && !down && xfMove(e)) return;
    if (drag) {
      const p = view.groundPoint(e.clientX, e.clientY);
      if (!p) return;
      if (ws.transformMode === 'move') {
        view.previewTransform(drag.id, { x: drag.pos.x + p.x - drag.start.x, y: drag.pos.y + p.y - drag.start.y }, drag.rot);
      } else {
        const a = Math.atan2(p.y - drag.center.y, p.x - drag.center.x);
        const deg = ((a - drag.startAngle) * 180) / Math.PI;
        const { pos, rot } = rotateAbout(drag.pos, drag.center, deg, drag.rot);
        view.previewTransform(drag.id, pos, rot);
      }
      return;
    }
    if (ws.parcelMode) {
      if (down) return;
      cancelAnimationFrame(hoverRaf);
      hoverRaf = requestAnimationFrame(() => {
        const g = view?.surfacePoint(e.clientX, e.clientY);
        const hit = g ? pickParcel(ws.parcels.parcels, g) : null;
        if ((hit?.id ?? null) !== ws.parcels.hoverId) ws.parcels.hoverId = hit?.id ?? null;
      });
      return;
    }
    if (draw) {
      draw.pointerMove(e);
      return;
    }
    if (ws.tool === 'select' && !down) {
      cancelAnimationFrame(hoverRaf);
      hoverRaf = requestAnimationFrame(() => {
        // buildings and trees lie in front of flat objects (zones/sites), so they stay hoverable on a site
        const hit = view?.pickAny(e.clientX, e.clientY, { context: contextEditable }) ?? null;
        const id = hit?.kind === 'object' ? hit.id : null;
        if (id !== ws.hoverId) ws.hoverId = id;
        const tid = hit?.kind === 'tree' ? hit.id : null;
        if (tid !== treeHoverId) treeHoverId = tid;
        const cid = hit?.kind === 'context' ? hit.id : null;
        if (cid !== contextHoverId) contextHoverId = cid;
        // Höhenlinie unter dem Zeiger hervorheben und ihre Höhe zeigen (Hektar), nur über freiem Gelände
        const ct = !hit && view && !ws.readOnly ? view.hoverContour(e.clientX, e.clientY) : null;
        if (!ct) view?.clearContourHover();
        contourLabel = ct ? { x: e.clientX, y: e.clientY, text: ct.abs ? t('{h} m a.s.l.', { h: formatNumber(ct.level, ct.level % 1 ? 1 : 0) }) : formatNumber(ct.level, 0) } : null;
        // grips of the selection appear only near the pointer: arrows, a corner, or the face under it (tinted + arrow)
        view?.updateHover(e.clientX, e.clientY);
      });
    }
  }

  function rotateAbout(pos: Point2, c: Point2, deg: number, rot: number) {
    const r = (deg * Math.PI) / 180;
    const dx = pos.x - c.x;
    const dy = pos.y - c.y;
    return { pos: { x: c.x + dx * Math.cos(r) - dy * Math.sin(r), y: c.y + dx * Math.sin(r) + dy * Math.cos(r) }, rot: rot + deg };
  }

  function onPointerUp(e: PointerEvent) {
    if (!view) return;
    if (view.walking) {
      lookFrom = null;
      down = null;
      return;
    }
    if (ws.roofDraw) {
      const moved = down ? Math.hypot(e.clientX - down.x, e.clientY - down.y) : 99;
      down = null;
      if (moved <= 5 && e.button === 0) roofClick(e);
      return;
    }
    if (ws.walkMode === 'placing') {
      const moved = down ? Math.hypot(e.clientX - down.x, e.clientY - down.y) : 99;
      down = null;
      if (moved > 5) return; // orbiting to find the spot
      const p = view.groundPoint(e.clientX, e.clientY);
      if (p) {
        view.hideHover();
        view.startWalk(p);
        ws.walkMode = 'on';
      }
      return;
    }
    if (handleDrag) {
      // Antippen einer Fassade des gewählten Gebäudes (Push/Pull-Griff ohne Bewegung) ist ein gewöhnlicher Klick:
      // er fällt durch zur Auswahl unten (→ Hausabschnitt unter dem Mauszeiger). Vorher verschluckte der Griff jeden
      // Klick auf die Fassaden, ein Abschnitt ließ sich im Viewport nicht anwählen.
      const tap = (handleDrag.h.kind === 'wall' || handleDrag.h.kind === 'staffel') && !!handleDrag.h.objectId && (down ? Math.hypot(e.clientX - down.x, e.clientY - down.y) : 99) <= 5;
      if (!tap) {
        down = null;
        void commitHandle();
        return;
      }
      handleDrag = null;
      editLabel = null;
      view.controls.enabled = true;
      view.previewOutline(null);
    }
    if (ctxMove) {
      const m = ctxMove;
      ctxMove = null;
      view.controls.enabled = true;
      view.previewContextOffset(String(m.id), null);
      if (Math.hypot(m.d.x, m.d.y) > 0.05) {
        down = null;
        ws.contextBuildings.translate(m.id, m.d.x, m.d.y, ws.referencePoint[1]);
        return;
      }
      // no movement: an ordinary click (selection) below
    }
    if (drag) {
      const p = view.groundPoint(e.clientX, e.clientY);
      const d = drag;
      drag = null;
      view.controls.enabled = true;
      if (p) {
        if (ws.transformMode === 'move') {
          const pos = { x: d.pos.x + p.x - d.start.x, y: d.pos.y + p.y - d.start.y };
          ws.update(d.id, (o) => ({ ...o, transformation: { ...o.transformation, position: { ...o.transformation.position, ...pos } } }) as typeof o);
        } else {
          const a = Math.atan2(p.y - d.center.y, p.x - d.center.x);
          const { pos, rot } = rotateAbout(d.pos, d.center, ((a - d.startAngle) * 180) / Math.PI, d.rot);
          ws.update(d.id, (o) => ({ ...o, transformation: { ...o.transformation, position: { ...o.transformation.position, ...pos }, rotation: +rot.toFixed(3) } }) as typeof o);
        }
      }
      // Antippen einer schon gewählten Planzeichnung (ohne Bewegung): Steckbrief der Planfläche darunter
      if (down && Math.hypot(e.clientX - down.x, e.clientY - down.y) <= 5 && ws.selected && isImageOverlay(ws.selected)) showPlanBrief(e, true);
      down = null;
      return;
    }
    const moved = down ? Math.hypot(e.clientX - down.x, e.clientY - down.y) : 99;
    down = null;
    if (moved > 5 || e.button !== 0) return;
    if (xfClick(e)) return;
    if (cadTools.outlinePick) {
      pickCadOutline(e);
      return;
    }
    if (ws.parcelMode) {
      const g = view.surfacePoint(e.clientX, e.clientY);
      const hit = g ? pickParcel(ws.parcels.parcels, g) : null;
      if (hit) ws.parcels.click(hit.id);
      return;
    }
    if (draw) {
      draw.click(e);
      return;
    }
    // Solar-Reiter offen: Klick auf eine Dachfläche schaltet sie aus oder ein (einzige Handbewegung, Dok. 129 §4)
    if (ws.tool === 'select' && solarState.active && solarState.view) {
      const face = pickSolarFace(view.analysis, view.camera, view.renderer.domElement, e.clientX, e.clientY);
      if (face) {
        toggleSolarFace(ws.evaluationId, face);
        return;
      }
    }
    if (ws.tool === 'select') {
      // buildings and trees in front of zones/sites: a context building standing on the site stays selectable
      // underground view: a click inside an underground garage selects the garage (not the zone or building above it)
      const gp = ws.undergroundView ? view.groundPoint(e.clientX, e.clientY) : null;
      const garageHit = gp
        ? ws.objects.find((o) => o.type === 'parking' && o.properties.type !== 'ground-parking' && o.properties.isVisible !== false && pointInPolygon(gp, transformPoints(o.footprint.polygon, o.transformation)))
        : undefined;
      const hit = garageHit ? { kind: 'object' as const, id: garageHit.id } : contextEditable ? view.pickAny(e.clientX, e.clientY, { context: true }) : null;
      const prevSelectedId = ws.selectedId;
      const wasComplex = ws.selectedComplex.length > 0;
      ws.selectedId = garageHit ? garageHit.id : contextEditable ? (hit?.kind === 'object' ? hit.id : null) : view.pick(e.clientX, e.clientY);
      // Farbmodus Nutzung (Dok. 121 N0b): Klick auf das gewählte Gebäude wählt das Geschoss, Umschalt+Klick einen Bereich
      if (pickFloor(e, prevSelectedId)) return;
      ws.floorSelection = null;
      pickSection(e, prevSelectedId);
      // Verbundauswahl endet beim Klick auf ein Objekt außerhalb des Verbunds (ein Teil desselben Verbunds behält sie)
      if (ws.complexSelectionId && (!wasComplex || complexIdOf(ws.selected) !== ws.complexSelectionId)) ws.selectPartOnly();
      if (!ws.selectedId) {
        ws.transformMode = 'none';
        const tree = contextEditable ? (hit?.kind === 'tree' ? hit.id : null) : null;
        ws.contextTrees.select(tree);
        const c = contextEditable ? (hit?.kind === 'context' ? { id: hit.id, height: 0, area: 0 } : null) : view.pickContext(e.clientX, e.clientY);
        ws.contextBuildings.select(c && contextEditable ? Number(c.id) : null);
        // legacy read-only panel only for buildings without stored context (no editing possible)
        onContextSelect?.(contextEditable ? null : c);
        // Steckbrief des Bebauungsplans, wenn der Klick eine Fläche der eingeblendeten Planebene trifft (Dok. 75 §22)
        showPlanBrief(e, !tree && !c);
      } else {
        // eine eigene Planzeichnung liegt flach unter der Planebene: der Klick wählt sie und trifft zugleich die Planfläche
        showPlanBrief(e, !!ws.selected && isImageOverlay(ws.selected));
        ws.contextBuildings.select(null);
        ws.contextTrees.select(null);
        onContextSelect?.(null);
      }
    }
  }

  /** Steckbrief am Klickpunkt: nur bei eingeblendeter Planebene; er klappt auf, wenn der Klick eine ihrer Planflächen trifft */
  function showPlanBrief(e: PointerEvent, free: boolean) {
    const layers = free ? planLayersShown() : [];
    const ground = layers.length && view ? view.groundPoint(e.clientX, e.clientY) : null;
    planBrief.close();
    if (!ground) return;
    const [lon, lat] = localToLonLat(ground, ws.referencePoint);
    if (ws.projectId) void planBrief.show(ws.projectId, e.clientX, e.clientY, lon, lat, layers);
  }

  /** sichtbar eingeblendete Kartenebenen der Gruppe „Planung“ (Katalogkennungen) */
  function planLayersShown(): string[] {
    const layers = ws.sceneLayers;
    // die Gruppe steht nicht bei jeder gespeicherten Ebene dabei: Planebenen zusätzlich an der Kennung erkennen
    return layers ? layers.imported.filter((l) => (l.group === 'planning' || /bplan/.test(l.layerId)) && layers.getState(l.projectLayerId).visible).map((l) => l.layerId) : [];
  }

  /**
   * Geschoss wählen (Dok. 121 §5a): im Farbmodus Nutzung wählt der erste Klick das Gebäude, jeder weitere das Geschoss unter dem
   * Mauszeiger; Umschalt erweitert zum Bereich. true = Klick verarbeitet.
   */
  function pickFloor(e: PointerEvent, prevSelectedId: string | null): boolean {
    const sel = ws.selected;
    if (ws.sceneColorBy !== 'function' || !view || sel?.type !== 'building' || prevSelectedId !== sel.id) return false;
    const h = view.pickFloorHit(e.clientX, e.clientY, sel.id);
    if (!h) return false;
    const det = sel.detailing.type === 'detailed';
    const slot = floorAt(sel, det ? (h.blockIndex ?? 0) : null, h.z);
    if (!slot) return false;
    ws.floorSelection = nextFloorSelection(ws.floorSelection, { buildingId: sel.id, blockIndex: slot.blockIndex, floor: slot.floor }, e.shiftKey);
    return true;
  }

  // Nutzung aus der Legende ziehen (Dok. 121 §14.2): Ziel unter dem Mauszeiger ist ein Geschoss; liegt es in der gewählten
  // Geschossauswahl, gilt die ganze Auswahl
  let dropTarget = $state<FloorSelection | null>(null);
  function floorUnder(e: DragEvent): FloorSelection | null {
    if (!view) return null;
    const id = view.pick(e.clientX, e.clientY);
    const b = id ? ws.objects.find((o) => o.id === id) : undefined;
    if (b?.type !== 'building' || b.properties?.isLocked) return null;
    const h = view.pickFloorHit(e.clientX, e.clientY, b.id);
    if (!h) return null;
    const slot = floorAt(b, b.detailing.type === 'detailed' ? (h.blockIndex ?? 0) : null, h.z);
    if (!slot) return null;
    const sel = ws.floorSelection;
    if (sel && sel.buildingId === b.id && sel.blockIndex === slot.blockIndex && sel.floors.includes(slot.floor)) return sel;
    return { buildingId: b.id, blockIndex: slot.blockIndex, floors: [slot.floor] };
  }
  function onUseDragOver(e: DragEvent) {
    if (!useDrag.use && !e.dataTransfer?.types.includes(USE_MIME)) return;
    e.preventDefault();
    if (e.dataTransfer) e.dataTransfer.dropEffect = 'copy';
    const next = floorUnder(e);
    if (JSON.stringify(next) !== JSON.stringify(dropTarget)) dropTarget = next;
  }
  async function onUseDrop(e: DragEvent) {
    const use = e.dataTransfer?.getData(USE_MIME) || useDrag.use;
    if (!use) return;
    e.preventDefault();
    const target = floorUnder(e);
    dropTarget = null;
    endUseDrag();
    if (!target) return;
    ws.selectedId = target.buildingId;
    await ws.setFloorUse(target.buildingId, target.blockIndex, target.floors, use);
  }

  // gewählte Geschosse in der Szene hervorheben (Umriss des Abschnitts bzw. Gebäudes in der Höhe jedes Geschosses)
  $effect(() => {
    const f = dropTarget ?? ws.selectedFloors;
    const b = f ? ws.objects.find((o) => o.id === f.buildingId) : undefined;
    if (!view) return;
    if (!f || b?.type !== 'building') {
      view.setFloorHighlight(null);
      return;
    }
    const bl = b.detailing.type === 'detailed' && f.blockIndex !== null ? b.detailing.blocks[f.blockIndex] : undefined;
    const fpW = b.footprint.type === 'polyline' ? b.footprint.width : 13;
    const polygon = bl ? blockPolygon(bl, fpW) : footprintPolygon(b.footprint);
    const slots = floorSlots(b, f.blockIndex);
    // gestapelte Geschosse (aufgesetztes Volumen, Staffel): Umriss des Stapelteils
    const st = stackParts(b as never);
    const outlineAt = (k: number) => st?.parts.find((p) => p.blockIndex === (b.detailing.type === 'detailed' ? f.blockIndex : null) && k >= p.floorFrom && k <= p.floorTo)?.polygon ?? polygon;
    view.setFloorHighlight({ objectId: b.id, boxes: slots.filter((s) => f.floors.includes(s.floor)).map((s) => ({ polygon: outlineAt(s.floor), z0: s.z0, z1: s.z1 })) });
  });

  /** zweiter Klick auf ein gewähltes Gebäude wählt den Hausabschnitt unter dem Mauszeiger (sectionFocus) */
  function pickSection(e: PointerEvent, prevSelectedId: string | null) {
    const sel = ws.selected;
    const blocks = sel?.type === 'building' && sel.detailing.type === 'detailed' ? sel.detailing.blocks.length : 0;
    const k = nextSectionOnClick({ prevSelectedId, clickedId: ws.selectedId, hitBlock: sel && view ? view.pickBlock(e.clientX, e.clientY, sel.id) : null, blockCount: blocks });
    sectionFocus.set(ws.selectedId, k);
  }

  function onDblClick() {
    if (ws.roofDraw) {
      void roofFinish();
      return;
    }
    draw?.dblclick();
  }

  // ---------------- Volumen auf dem Dach (Dok. 121 §14.4) ----------------
  let roofPts = $state<Point2[]>([]);
  let roofCursor = $state<Point2 | null>(null);
  const roofTarget = $derived.by(() => {
    const r = ws.roofDraw;
    const b = r ? ws.objects.find((o) => o.id === r.buildingId) : undefined;
    if (!r || b?.type !== 'building') return null;
    const roof = roofOf(b as BuildingObject, r.blockIndex);
    if (!roof) return null;
    const d = b.detailing;
    // neue Geschosse: Regelhöhe des Abschnitts (detailliert) bzw. Geschosshöhe der Nutzung
    const fh = d.type === 'detailed' ? (d.blocks[r.blockIndex ?? 0]?.floorHeight ?? 3) : useFloorHeight(r.use, 3);
    return { b: b as BuildingObject, roof, fh, r };
  });
  /** Fangen: Dachecken, erster Punkt (schließt), Dachkanten; Umschalt: Winkel in 45°-Schritten zur ersten Dachkante */
  function roofSnap(e: { clientX: number; clientY: number; shiftKey: boolean }): { p: Point2; closes: boolean } | null {
    const tg = roofTarget;
    if (!tg || !view) return null;
    const id = tg.b.id;
    const raw = view.buildingPlanePoint(e.clientX, e.clientY, id, tg.roof.z);
    if (!raw) return null;
    const near = (q: Point2) => {
      const s = view!.buildingPointToScreen(id, q, tg.roof.z);
      return s ? Math.hypot(s.x - e.clientX, s.y - e.clientY) <= 12 : false;
    };
    if (roofPts.length >= 3 && near(roofPts[0]!)) return { p: roofPts[0]!, closes: true };
    const poly = tg.roof.polygon;
    for (const q of poly) if (near(q)) return { p: { ...q }, closes: false };
    let p = raw;
    const last = roofPts[roofPts.length - 1];
    if (e.shiftKey && last) {
      const a0 = Math.atan2(poly[1]!.y - poly[0]!.y, poly[1]!.x - poly[0]!.x);
      const len = Math.hypot(raw.x - last.x, raw.y - last.y);
      const ang = Math.round((Math.atan2(raw.y - last.y, raw.x - last.x) - a0) / (Math.PI / 4)) * (Math.PI / 4) + a0;
      p = { x: last.x + Math.cos(ang) * len, y: last.y + Math.sin(ang) * len };
    } else {
      for (let i = 0; i < poly.length; i++) {
        const a = poly[i]!;
        const c = poly[(i + 1) % poly.length]!;
        const dx = c.x - a.x;
        const dy = c.y - a.y;
        const L2 = dx * dx + dy * dy || 1;
        const u = Math.max(0, Math.min(1, ((raw.x - a.x) * dx + (raw.y - a.y) * dy) / L2));
        const q = { x: a.x + u * dx, y: a.y + u * dy };
        if (near(q)) {
          p = q;
          break;
        }
      }
    }
    return { p: { x: Math.round(p.x * 100) / 100, y: Math.round(p.y * 100) / 100 }, closes: false };
  }
  function roofLabel(x: number, y: number) {
    const tg = roofTarget;
    if (!tg) return;
    const pts = roofCursor ? [...roofPts, roofCursor] : roofPts;
    const area = pts.length >= 3 ? Math.abs(pts.reduce((s, p, i) => s + p.x * pts[(i + 1) % pts.length]!.y - pts[(i + 1) % pts.length]!.x * p.y, 0)) / 2 : 0;
    const name = ws.buildingFunctions.find((f) => f.id === tg.r.use)?.name ?? tg.r.use;
    editLabel = { x, y, text: `+${tg.r.floors} ${t(name)}${area > 0 ? ` · ${formatNumber(area, 0)} m²` : ''}` };
  }
  function roofMove(e: PointerEvent) {
    const s = roofSnap(e);
    roofCursor = s?.p ?? null;
    roofLabel(e.clientX, e.clientY);
  }
  function roofClick(e: PointerEvent) {
    const s = roofSnap(e);
    if (!s) return;
    if (s.closes) {
      void roofFinish();
      return;
    }
    const last = roofPts[roofPts.length - 1];
    if (last && Math.hypot(last.x - s.p.x, last.y - s.p.y) < 0.05) return;
    roofPts = [...roofPts, s.p];
  }
  function roofCancel() {
    ws.roofDraw = null;
  }
  async function roofFinish() {
    const tg = roofTarget;
    const pts = roofPts;
    if (!tg || pts.length < 3) return;
    ws.roofDraw = null;
    const r = await ws.addRoofVolume(tg.b.id, tg.r.blockIndex, pts, tg.r.floors, tg.r.use);
    if (!r.ok)
      uiToast(
        'warning',
        t('Roof volume not added'),
        r.reason === 'outside' ? t('Draw the outline on the roof of the building (at least 4 m² on the roof).') : r.reason === 'tooHigh' ? t('The building would get more than 40 floors.') : t('Plain volumes have one use; divide the building first.')
      );
    else {
      if (ws.sceneColorBy !== 'function') ws.colorBy = 'function';
      ws.selectedId = tg.b.id;
      ws.floorSelection = { buildingId: tg.b.id, blockIndex: tg.b.detailing.type === 'detailed' ? (tg.r.blockIndex ?? 0) : null, floors: Array.from({ length: r.floorTo - r.floorFrom + 1 }, (_, k) => r.floorFrom + k) };
    }
  }
  // Zustand beim Start/Ende des Modus zurücksetzen, Vorschau zeichnen
  $effect(() => {
    if (!ws.roofDraw) {
      roofPts = [];
      roofCursor = null;
      editLabel = null;
      view?.setRoofDraft(null);
    }
  });
  $effect(() => {
    const tg = roofTarget;
    if (!view || !tg) return;
    view.setRoofDraft({ objectId: tg.b.id, points: $state.snapshot(roofPts), cursor: roofCursor ? { ...roofCursor } : null, z0: tg.roof.z, z1: tg.roof.z + tg.r.floors * tg.fh, closed: false });
  });
  // Tasten im Zeichenmodus (vor den Tasten des Arbeitsbereichs): Enter fertig, Esc abbrechen, Rücktaste letzter Punkt, ↑/↓ Geschosse
  $effect(() => {
    if (!ws.roofDraw) return;
    const onKey = (e: KeyboardEvent) => {
      const r = ws.roofDraw;
      if (!r) return;
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
      let used = true;
      if (e.key === 'Escape') roofCancel();
      else if (e.key === 'Enter') void roofFinish();
      else if (e.key === 'Backspace' || e.key === 'Delete') roofPts = roofPts.slice(0, -1);
      else if (e.key === 'ArrowUp') ws.roofDraw = { ...r, floors: Math.min(20, r.floors + 1) };
      else if (e.key === 'ArrowDown') ws.roofDraw = { ...r, floors: Math.max(1, r.floors - 1) };
      else used = false;
      if (used) {
        e.preventDefault();
        e.stopImmediatePropagation();
      }
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  });

  // Straßenansicht (Dok. 76 §21): Standpunkt auf Augenhöhe in der Straße vor dem Gebäude, Blick auf das Gebäude
  $effect(() => {
    const id = ws.streetViewOf;
    if (!id || !view) return;
    untrack(() => {
      ws.streetViewOf = null;
      const o = ws.objects.find((x) => x.id === id);
      if (!o || o.type !== 'building') return;
      const ring = transformPoints(footprintPolygon(o.footprint), o.transformation);
      if (ring.length < 3) return;
      const d = o.detailing;
      const height = d.type === 'detailed' ? Math.max(0, ...d.blocks.map((bl) => (bl.zOffset ?? 0) + bl.firstFloorHeight + Math.max(0, bl.numberOfFloors - 1) * bl.floorHeight)) : d.type === 'basic' ? d.floors.reduce((a, f) => a + f.height, 0) : d.height;
      const { at, look, pitch } = streetViewpoint(ring, streetEdgesOf(ws.objects), height);
      view!.hideHover();
      view!.startWalk(at, look, pitch);
      ws.walkMode = 'on';
    });
  });
</script>

<div
  class="scene-canvas-container"
  class:drawing={ws.tool !== 'select' || ws.walkMode === 'placing'}
  class:moving={ws.transformMode !== 'none'}
  class:hovering={!!ws.hoverId || !!contextHoverId || !!treeHoverId}
  bind:this={host}
  onpointerdowncapture={onPointerDown}
  onpointermove={onPointerMove}
  onpointerup={onPointerUp}
  onpointerleave={() => {
    cancelAnimationFrame(hoverRaf);
    view?.hideHover();
    ws.hoverId = null;
    ws.parcels.hoverId = null;
    treeHoverId = null;
    contextHoverId = null;
    contourLabel = null;
    view?.clearContourHover();
  }}
  ondblclick={onDblClick}
  ondragover={onUseDragOver}
  ondragleave={() => (dropTarget = null)}
  ondrop={onUseDrop}
  oncontextmenu={(e) => e.preventDefault()}
  role="application"
  aria-label={t('3D scene. Use the toolbar to select, draw buildings and zones.')}
></div>
{#if ws.undergroundView && hasGarage && garageLevels > 1}
  <div class="levels" role="radiogroup" aria-label={t('Basement level')}>
    {#each Array.from({ length: garageLevels }, (_, k) => k + 1) as k (k)}
      <button role="radio" aria-checked={Math.min(ws.undergroundLevel, garageLevels) === k} class:on={Math.min(ws.undergroundLevel, garageLevels) === k} onclick={() => (ws.undergroundLevel = k)}>{t('B{n}', { n: k })}</button>
    {/each}
  </div>
{/if}
{#if cadTools.outlinePick}
  <div class="walk-hint">{t('Click inside a closed outline of the drawing (Esc: cancel).')}</div>
{:else if xfHint}
  <div class="walk-hint">{xfHint}</div>
{/if}
<!-- Standort-Tool: Reichweiten und Wege aus dem Analyseplan („In 3D zeigen“) – nur im Schritt „Baukörper“ (dorthin führt
     die Übergabe, dort wird der Plan auch nachgeladen; in „Standort“ liegt der Plan davor, in den Auswertungen stört es) -->
{#if siteMap.scene.on && siteMap.map && siteMap.projectId === ws.projectId && ws.step === 'design' && host && ws.view}
  <SiteMapScene {host} view={ws.view} referencePoint={ws.referencePoint} />
{/if}
{#if ws.tool === 'measure' && host && ws.view}
  {#if planFitter.calibrating}
    <!-- Plan über Referenzlängen skalieren (Werkzeug „Messen“ im Einmess-Modus) -->
    <PlanScaleOverlay bind:this={planScale} {host} view={ws.view} overlayId={planFitter.calibrating} {snapGeometry} contextBuildings={() => contextBuildings} />
  {:else}
    <MeasureOverlay bind:this={measure} {host} view={ws.view} {snapGeometry} />
  {/if}
{/if}
{#if ws.walkMode === 'placing'}
  <div class="walk-hint">{t('Pedestrian view: click a spot on the ground to stand there.')}</div>
{/if}
<!-- Fußgänger: Tasten und Augenhöhe stehen immer da, solange man läuft (Dok. 74 Stufe 2: kein Kamera-Menü mehr) -->
{#if ws.walkMode === 'on' || ws.showNavHelp}
  <div class="nav-help" aria-label={t('Navigation keys')}>
    {#if ws.walkMode === 'on'}
      <div class="eye">
        <span id="eye-hoehe">{t('Eye height')}</span>
        <ReglerSpur value={[ws.eyeHeight]} min={0.5} max={3} step={0.05} labelledby="eye-hoehe" valueText={(v) => `${formatNumber(v, 2)} m`} oninput={([v]) => ws.setEyeHeight(v)} />
        <span class="eye-val">{formatNumber(ws.eyeHeight, 2)} m</span>
      </div>
      <span><kbd>{t('Drag')}</kbd> {t('Look around')}</span>
      <span><kbd>W</kbd><kbd>A</kbd><kbd>S</kbd><kbd>D</kbd> / <kbd>↑</kbd><kbd>↓</kbd> {t('Walk')}</span>
      <span><kbd>←</kbd><kbd>→</kbd> {t('Turn')}</span>
      <span><kbd>Shift</kbd> {t('Faster')}</span>
      <span><kbd>{t('Wheel')}</kbd> {t('Step')}</span>
      <span><kbd>Esc</kbd> {t('End')}</span>
    {:else}
      <span><kbd>{t('Right drag')}</kbd> {t('Orbit')}</span>
      <span><kbd>{t('Left drag')}</kbd> {t('Pan')}</span>
      <span><kbd>{t('Wheel')}</kbd> <kbd>+</kbd><kbd>−</kbd> {t('Zoom')}</span>
      <span><kbd>←</kbd><kbd>→</kbd> {t('Rotate')}</span>
      <span><kbd>↑</kbd><kbd>↓</kbd> {t('Tilt')}</span>
      <span><kbd>Shift</kbd>+<kbd>←↑→↓</kbd> {t('Pan')}</span>
      <span><kbd>N</kbd> {t('North up')}</span>
      <span><kbd>H</kbd> {t('Home view')}</span>
    {/if}
    {#if ws.walkMode === 'on'}
      <button class="nav-close" aria-label={t('End pedestrian view')} onclick={() => (ws.walkMode = 'off')}>×</button>
    {:else}
      <button class="nav-close" aria-label={t('Hide navigation keys')} onclick={() => ws.setShowNavHelp(false)}>×</button>
    {/if}
  </div>
{/if}
{#if ws.showGoogle3d && ws.google3dNote}
  <div class="google-attr" class:err={ws.google3dNote.startsWith('Google 3D')}>{ws.google3dNote.startsWith('Google') ? t(ws.google3dNote) : `Google · ${ws.google3dNote}`}</div>
{/if}
<PlanBriefCard />
{#if contourLabel && !editLabel}
  <div class="edit-label contour-label" style:left="{contourLabel.x + 14}px" style:top="{contourLabel.y - 22}px">{contourLabel.text}</div>
{/if}
{#if editLabel}
  <div class="edit-label" style:left="{editLabel.x + 16}px" style:top="{editLabel.y - 10}px">{editLabel.text}</div>
{/if}

<style>
  .scene-canvas-container {
    position: absolute;
    inset: 0;
    overflow: hidden;
    touch-action: none;
    background: var(--grey-100);
  }
  .drawing {
    cursor: crosshair;
  }
  .edit-label {
    position: fixed;
    z-index: 10000;
    pointer-events: none;
    background: var(--white);
    color: var(--grey-700);
    border-radius: var(--r-marke);
    box-shadow: var(--shadow-md);
    padding: 2px 8px;
    font-size: var(--fs-xs);
    font-variant-numeric: tabular-nums;
  }
  .moving {
    cursor: move;
  }
  /* über der Werkzeugzeile, mittig in der freien Szene; links Platz für den Legendenknopf (14 + 32 + 12 px), schrumpft
     und bricht um statt unter Panels oder Leisten zu laufen (02.12.2026) */
  .nav-help {
    position: absolute;
    left: calc(var(--ws-left, 0px) + 58px);
    right: calc(var(--ws-right, 0px) + 62px); /* rechts frei für die Werkzeugschiene (14 + 36 + 12 px) */
    bottom: var(--ws-unten, 64px);
    width: fit-content;
    margin-inline: auto;
    z-index: 24;
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 0.25rem 0.75rem;
    max-width: min(46rem, calc(var(--ws-frei, 100%) - 120px));
    background: color-mix(in srgb, var(--white) 90%, transparent);
    border-radius: var(--r-panel);
    box-shadow: var(--shadow-sm);
    padding: 0.35rem 1.6rem 0.35rem 0.6rem;
    font-size: var(--ui-fs-1);
    color: var(--grey-700);
  }
  /* offene Legendenkarte (248 px breit, über ihrem Knopf): rechts daneben bleiben */
  :global(.viewport:has(.scene-legend > .card)) .nav-help {
    left: calc(var(--ws-left, 0px) + 274px);
  }
  :global(.viewport:has(> .dock.more):has(.scene-legend > .card)) .nav-help {
    left: calc(var(--ws-left, 0px) + 322px);
  }
  /* Grundrissblatt deckt die Szene: Tasten der Szene gelten dort nicht */
  :global(.viewport:has(> .sheet)) .nav-help {
    display: none;
  }
  .nav-help span {
    white-space: nowrap;
  }
  .eye {
    display: inline-flex;
    align-items: center;
    gap: 8px;
    white-space: nowrap;
  }
  .eye > :global(.regler) {
    width: 90px;
  }
  .eye-val {
    font: var(--p-gewicht-betont) var(--p-schrift-11)/1 var(--font-family-mono);
    color: var(--tinte);
  }
  .nav-help kbd {
    display: inline-block;
    min-width: 1.2em;
    text-align: center;
    font-family: var(--font-mono, ui-monospace, monospace);
    font-size: 10px;
    background: var(--grey-100);
    border: 1px solid var(--grey-300);
    border-bottom-width: 2px;
    border-radius: calc(var(--p-radius-bedien) / 2);
    padding: 0 2px;
    margin-right: 1px;
  }
  .nav-close {
    position: absolute;
    right: 0.35rem;
    top: 0.15rem;
    font-size: var(--p-schrift-13);
    color: var(--grey-500);
  }
  .walk-hint {
    position: absolute;
    left: var(--ws-mitte, 50%);
    max-width: calc(var(--ws-frei, 100%) - 32px);
    overflow: hidden;
    text-overflow: ellipsis;
    top: 0.75rem;
    transform: translateX(-50%);
    z-index: 6;
    background: var(--grey-700);
    color: var(--white);
    font-size: var(--fs-xs);
    padding: 0.35rem 0.75rem;
    border-radius: var(--r-panel);
    box-shadow: var(--shadow-md);
    pointer-events: none;
    white-space: nowrap;
  }
  .google-attr {
    position: absolute;
    left: 0.5rem;
    bottom: 0.4rem;
    z-index: 5;
    max-width: 60%;
    font-size: 10px;
    color: var(--grey-700);
    background: color-mix(in srgb, var(--white) 75%, transparent);
    padding: 1px 6px;
    border-radius: var(--r-marke);
    pointer-events: none;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .google-attr.err {
    color: var(--ui-danger);
    white-space: normal;
  }
  .levels {
    position: absolute;
    left: 50%;
    top: 0.75rem;
    transform: translateX(-50%);
    z-index: 5;
    display: flex;
    gap: 2px;
    padding: 2px;
    background: var(--white);
    border-radius: var(--r-panel);
    box-shadow: var(--shadow-md);
  }
  .levels button {
    font-size: var(--fs-xs);
    padding: 0.3rem 0.6rem;
    border-radius: var(--r-knopf-s);
    color: var(--grey-600);
    font-variant-numeric: tabular-nums;
  }
  .levels button.on {
    background: var(--grey-700);
    color: var(--white);
  }
  .hovering {
    cursor: pointer;
  }
  .scene-canvas-container :global(canvas) {
    display: block;
    outline: none;
  }
</style>
