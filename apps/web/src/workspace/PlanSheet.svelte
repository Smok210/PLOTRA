<script lang="ts">
  import { unitRooms } from '../components/ui/Glyph.svelte';
  import { PAL, PAL_DARK } from '../lib/palette.gen';
  import { theme } from '../lib/stores/theme.svelte';
  import { flushSync, untrack } from 'svelte';
  import { sheetView } from '../lib/workspace/panZoom.svelte';
  import { floorPlanEntries, floorPlanEnv } from '../lib/export/dxfPlan';
  import { makeZip } from '../lib/export/zip';
  import { downloadBlob, safeName } from '../lib/scene/exporters';
  // Plan-Blatt über der Szene im Schritt „Grundrisse“ (Redesign 2026-11-09, Plan-Editor-Layout).
  // Zeichnet das gewählte Geschoss aus der Wohnungsteilung der Engine; Raumzonierung Stufe 1 (lib/workspace/floorPlan).
  import Icon from '../components/ui/Icon.svelte';
  import IconButton from '../components/ui/IconButton.svelte';
  import Button from '../components/ui/Button.svelte';
  import { garageEdgeAt, movedGarageOutline } from '../lib/workspace/garageOutline';
  import { alignRampPart, bendLength, rampCoverFrom, rampLaneMarks, rampOutline, rampSections } from '../lib/workspace/rampCover';
  import { RAMP_SLOPE } from '@plotra/engine/garage';
  import Select from '../components/ui/Select.svelte';
  import NumberStepper from '../components/ui/NumberStepper.svelte';
  import DivisionEditLayer from './DivisionEditLayer.svelte';
  import { commitTeilung, editableBlocks, hasUserDivision, mergeUnits, setUnitType, splitUnit, withoutUserDivisions } from '../lib/workspace/divisionEdit';
  import { notify } from '../lib/stores/ui';
  import Checkbox from '../components/ui/Checkbox.svelte';
  import { tooltip } from '../lib/actions/tooltip';
  import Modal from '../components/ui/Modal.svelte';
  import { getWorkspace } from '../lib/workspace/context';
  import { objectLabel } from '../lib/workspace/factory';
  import { roman } from '../lib/workspace/sitePlan';
  import { extractFloor, stackChangedBlocks, hasPlanDivision, labelPoint, pinwheelFan, roomSchema, ringArea, unitFloors, type Ring } from '../lib/workspace/floorPlan';
  import { plan } from '../lib/workspace/planState.svelte';
  import { detailedPlans } from '../lib/workspace/detailedPlans.svelte';
  import { effectivePlans, plansOnFloor } from '../lib/workspace/effectivePlans.svelte';
  import PlanEditStatus from './PlanEditStatus.svelte';
  import { ZI_TO_UNIT } from '../lib/workspace/floorPlanDto';
  import DetailedPlanLayer from './DetailedPlanLayer.svelte';
  import Toggle from '../components/ui/Toggle.svelte';
  import { planFocus, type PlanFocusItem } from '../lib/workspace/planFocus.svelte';
  import { agentAsk } from '../lib/workspace/agentAsk.svelte';
  import PlanSelection from './PlanSelection.svelte';
  import PlanEditFindings from './PlanEditFindings.svelte';
  import SavePatternDialog from './SavePatternDialog.svelte';
  import { isAdminUser } from '../lib/api/admin';
  import { unitPatternApi } from '../lib/api/endpoints';
  import { user } from '../lib/stores/session';
  import { environmentData } from '../lib/workspace/environmentData.svelte';
  import { facadeBandQuads, originLabel } from '../lib/workspace/environment';
  import { bandLegend } from '../lib/workspace/legends';
  import { unitTypeColor, unitTypeInk } from '../lib/scene/SceneView';
  import { roomFill } from '../lib/workspace/roomColors';
  import { formatLength, formatNumber } from '../lib/util/math';
  import { roomLabelBaselines, roomLabelLayout } from '../lib/workspace/planRoomLabel';
  import type { BuildingObject, ParkingObject, ZoneObject } from '../lib/types';
  import { rotationToRad } from '../lib/util/geo';
  import { autoViewAngle, houseViewAngle, viewTf } from '../lib/workspace/planOrientation';
  import { overviewFrameRings, sheetFrame } from '../lib/workspace/sheetFrame';
  import { EG_BLOCK, groundPlansOf, isGroundBlock, upperCoreOp } from '../lib/workspace/groundFloorModel';
  import { isBasementBlock } from '../lib/workspace/basementModel';
  import { STAFFEL_BLOCK, isStaffelBlock } from '../lib/workspace/groundBlock';
  import { garageOwner, ugPlansOf } from '../lib/workspace/planSpots.svelte';
  import { floorName } from '../lib/workspace/floorName';
  import { blockFloors } from '../lib/scene/facade3d';
  import { t } from '../lib/i18n/index.svelte';
  import { issueKey, planEditor, planEditKey } from '../lib/workspace/planEditor.svelte';
  import SheetViewControls from './SheetViewControls.svelte';
  import { planEditApiFor } from '../lib/workspace/planEditApi';
  import { applyPlanOps, dtoRoomOf, freeDoorT, furnitureBack, partOfDoor, partOfFurniture, partOfRoom, placeFurniture, rotateFurniture, toModel, type PlanIssue, type PlanOp } from '../lib/workspace/planEdit';
  import { fpModelToBuilding, parseFpModel, type FpModel, type FpModelDoor, type FpModelFurniture, type FpModelPt, type FpModelWall, type FpModelWindow, type FpUnit, type FpModelBalcony } from '../lib/workspace/floorPlanDto';
  import { applyBalconyOp, balconyPolygon, clampBalconyT, isRecess, LOGGIA_DEPTH_M, LOGGIA_MIN_RECESS_M, loggiaCorner, loggiaFloorArea, loggiaProject, loggiaResize, loggiaShift, snapLoggia, wallOutside, type BalconyOp } from '@plotra/planedit/planBalcony';
  import { LOGGIA_PULL_IN_M } from '../lib/workspace/facadeEditModel';
  import type { LoggiaEdge } from '../lib/workspace/loggiaDraw';
  /** Loggia in der Tiefe verschieben: ab diesem Versatz quer zur Fassade (m) */
  const LOGGIA_SHIFT_M = 0.15;
  import { editableParts } from '@plotra/planedit/planSharedRooms';
  import { WALL_GRID_M, isEditableWall, roomDepths, toLocal, wallChain, wallCollapses, wallMoveRange, type WallChain, type WallCollapse } from '../lib/workspace/planWall';
  import { NEW_DOOR } from '../lib/workspace/planRoomEdit';
  import { canAddWallAny as canAddWall, isOpenBoundary, isRemovableWall, roomRemoval, wallTrimRange } from '../lib/workspace/planGraphOps';
  import { WET_TYPES } from '../lib/workspace/planRoomMove';
  import { FURNITURE_CATALOG, addPlacement, catalogFor, editId, entryOf, familyOf, modelIds, swapOptions, swapPlacement, type CatalogEntry } from '../lib/workspace/planFurniture';
  import { furnishRoom, refurnishRoom, suggestRoomType, FURNISH_PROGRAMMES } from '../lib/workspace/planFurnish';
  import { autoFinish } from '../lib/workspace/planComplete';
  import { RESIZABLE, furnitureEnds, resizable, resizeAt, resizeTo } from '../lib/workspace/planFurnitureResize';
  import { SHORTEN_TO_WALL, foldKitchen, kitchenShapeOf, kitchenShapeOps, shortenToWall, type KitchenShape } from '../lib/workspace/planKitchenFold';
  import { DOOR_WIDTHS, HABITABLE, WINDOW_AXIS_M, WINDOW_MIN_HEIGHT_M, WINDOW_RATIO, clampOpeningT, clampWindowT, placeNewWindow, roomDaylight, snapWindowT, snapWindowWidthOkta, stepWindowT, stepWindowWidthOkta, windowPartner, windowWidthChoices } from '../lib/workspace/planOpening';
  import { liveDims } from '../lib/workspace/planLiveDims';
  import { LOCK_TEXT, wallLock, type LockReason } from '../lib/workspace/planLock';
  import PlanLiveDims from './PlanLiveDims.svelte';
  import PlanRoomDragLayer from './PlanRoomDragLayer.svelte';
  import { roomAtModelPoint, roomDragPlan, roomDragStep, roomDragWiden, roomDragTarget, tidyFurniture, type NewId, type RoomDragShape, type RoomMoveCand, type RoomMoveCandidates } from '../lib/workspace/planRoomDrag';
  import PlanClearanceLayer from './PlanClearanceLayer.svelte';
  import GarageMarksLayer from './GarageMarksLayer.svelte';
  import RampEditLayer from './RampEditLayer.svelte';
  import { rampBendOf, rampToLocal } from '../lib/workspace/garageRamp';
  import GroundFloorLayer from './GroundFloorLayer.svelte';
  import { alignRoomPolygons } from '@plotra/planedit/planGraph/align';
  import { groundFloorOf, hasGroundFloorPlan } from '../lib/workspace/groundFloorOf';
  import { outerWallThickness as wallOf } from '../lib/workspace/outerWall';
  import { normalizeContextBuildings } from '../lib/scene/contextData';
  import { worldOf as worldOfObj } from '@plotra/engine/basement';
  import { clearanceShapes } from '../lib/workspace/planClearanceView';
  import PlanSnapLayer from './PlanSnapLayer.svelte';
  import PlanRasterLayer from './PlanRasterLayer.svelte';
  import { rasterSpecFor, rasterTicks, snapWindowDrag } from '../lib/workspace/facadeRaster';
  import type { FacadeDesign } from '../lib/scene/facadeDesign';
  import { snapSpanRaster, snapToRaster, stepWindowRaster, wallRaster } from '@plotra/planedit/planRaster';
  import PlanSnapBar from './PlanSnapBar.svelte';
  import PlanDimInput from './PlanDimInput.svelte';
  import { DIM_OPEN_KEY, dimKey } from '../lib/workspace/planDimKeys';
  import PlanRotateLayer from './PlanRotateLayer.svelte';
  import { RotateMode, rotateHandleOf } from '../lib/workspace/planRotateMode.svelte';
  import { furnitureSubject } from '../lib/workspace/planRotateBind';
  // E3: Zeichenwerkzeuge, Knotengriffe, Wände drehen (Dok. 57)
  import PlanToolBar from './PlanToolBar.svelte';
  import PlanDrawLayer from './PlanDrawLayer.svelte';
  import PlanRoomHandles from './PlanRoomHandles.svelte';
  import { roomMoveOps, wallPushPlan } from '@plotra/planedit/planRoomPush';
  import { stripAbsorbPlan, type StripAbsorbPlan } from '@plotra/planedit/planStripAbsorb';
  import { faceAt as faceAtRoom, faceContains as faceContainsRoom, graphAndFaces as graphAndFacesRoom } from '@plotra/planedit/planGraph/faces';
  import { DrawMode, type DrawCommit, type DrawEnv } from '../lib/workspace/planDrawMode.svelte';
  import { DRAW_TOOLS, drawPreview, type DrawTool } from '../lib/workspace/planDraw';
  import { DRAW_REASON_TEXT, DRAW_THICKNESSES, DRAW_THICKNESS_RANGE, drawWhy, inTrimBand, lastReason, partHit, snapNodeDrag, orthoNodeOps, snapWallTrim, wallEnds, cornerEnd, wallRotateSubject, type DrawReason, type TrimDragCtx, type WallEnd } from '../lib/workspace/planDrawBind';
  import { graphCapable } from '../lib/workspace/planGraphOps';
  import { graphFailureText } from '../lib/planGraph/reasons';
  import type { SnapKind, SnapResult } from '../lib/workspace/planSnap';
  import { loadSnapSettings, saveSnapSettings } from '../lib/workspace/planSnapSettings';
  import { evalExpr } from '../lib/workspace/planExpr';
  import { clampDoorDrag, doorDragOp, furnitureDims, furnitureFromDims, modelScale, openingDims, openingTFromDim, snapFurnitureDrag, snapGeometry, snapOpeningDrag, snapWallDrag, snapWallInsertDrag, viewMapOf, wallAddDims, wallAddFromDims, wallDeltaFromDim, wallDims, type DimField, type SnapGeom, type SnapOpts, type ViewMap } from '../lib/workspace/planSnapBind';
  import type { FpVariant, PtM } from '../lib/workspace/floorPlanDto';
  import { garagesPending } from '../lib/engine/garageJobs.svelte';

  const ws = getWorkspace();
  const building = $derived(ws.objects.find((o) => o.id === plan.buildingId && o.type === 'building') as BuildingObject | undefined);
  // während der Berechnung zeigen Abschnitte mit übernommenem Grundriss wieder ihre Teilung (sonst nur dort Wände, Kern passt nicht)
  const fp = $derived(building ? extractFloor(building, plan.floor, detailedPlans.running(building.id) ? ws.divisionMeshes.get(building.id) : null) : null);
  const order = $derived(ws.unitAreaSpans.map((a) => a.name));
  // Übersicht aller Häuser (Nutzer 11.11.2026: mit drei Baukörpern irritiert ein einzelnes Haus) – genordet, in der
  // echten Lage, je Haus das gewählte Geschoss (oder sein nächstes Wohngeschoss); ein Klick öffnet das Haus
  const allBuildings = $derived(ws.objects.filter((o): o is BuildingObject => o.type === 'building' && hasPlanDivision(o as BuildingObject)));
  const overview = $derived(!building && allBuildings.length > 1);
  // Gemeinsame Arbeitsfläche (Nutzer 11.12.2026): eine Blattdrehung für alle Häuser und Geschosse – automatisch zum Bildschirmrand,
  // genordet oder ein fester Winkel (plan.viewDeg); das gewählte Haus wird nicht mehr für sich eingedreht, die übrigen Häuser liegen
  // daneben in ihrer echten Lage
  const planHouses = $derived(building && !allBuildings.some((b) => b.id === building.id) ? [...allBuildings, building] : allBuildings);
  const autoTheta = $derived(autoViewAngle(planHouses.map((b) => ({ ring: sheetFrame(b, ws.objects).angleRing, rotation: b.transformation.rotation }))));
  const theta = $derived(plan.viewDeg !== null ? (plan.viewDeg * Math.PI) / 180 : autoTheta);
  /** Welt → Blatt; im Einzelhaus liegt der Ursprung im gewählten Haus (dessen Gebäudekoordinaten bleiben die des Editors) */
  const toSheet = $derived(viewTf(theta, building ? building.transformation.position : { x: 0, y: 0 }));
  /** Welt-Ring → Pfad auf dem Blatt */
  const pathOf = (r: readonly (readonly [number, number])[]) => r.map(([x, y], i) => `${i ? 'L' : 'M'}${x.toFixed(3)} ${y.toFixed(3)}`).join(' ') + 'Z';
  /**
   * Grundstück, Umgebung (Nachbargebäude) und Rampen der Tiefgaragen – einmal für das ganze Blatt in Blattkoordinaten (früher nur im
   * EG-Blatt eines Hauses; Nutzer 11.12.2026: „Man sieht im EG nicht immer die Umgebung, Rampen …“). Rampen nur im EG.
   */
  const siteLayer = $derived.by(() => {
    if (plan.floor < 0) return null;
    const tf = toSheet;
    const zones = ws.objects.filter((o): o is ZoneObject => o.type === 'zone');
    const sb = zones.filter((z) => z.properties.type === 'site-boundary');
    const zs = sb.length ? sb : zones.filter((z) => z.properties.type === 'generative-zone');
    const site = zs.map((z) => { const w = worldOfObj(z as never); return z.footprint.polygon.map((q) => { const v = w(q); return tf(v.x, v.y); }); });
    const context = ws.referencePoint ? normalizeContextBuildings(ws.contextBuildings.entities, ws.referencePoint).filter((c) => !c.hidden && c.polygon.length >= 3).map((c) => c.polygon.map((q) => tf(q.x, q.y))) : [];
    // Hausumrisse auf dem Blatt: liegt der hintere Rampenteil darunter, ist er überbaut
    const houseRings = plan.floor !== 0 ? [] : planHouses.flatMap((b) => { const hf = houseTf(b); return sheetFrame(b, ws.objects).rings.map((r) => r.map(([x, y]) => hf(x, y))); });
    const inSheetRing = (q: [number, number], r: [number, number][]) => { let c = false; for (let i = 0, j = r.length - 1; i < r.length; j = i++) { const a = r[i]!, e = r[j]!; if (a[1] > q[1] !== e[1] > q[1] && q[0] < ((e[0] - a[0]) * (q[1] - a[1])) / (e[1] - a[1]) + a[0]) c = !c; } return c; };
    const houseWorld = plan.floor !== 0 ? [] : planHouses.flatMap((b) => { const hw = worldOfObj(b as never); return sheetFrame(b, ws.objects).rings.map((r) => r.map(([x, y]) => { const v = hw({ x, y }); return [v.x, v.y] as [number, number]; })); });
    const ramps = plan.floor !== 0 ? [] : ws.objects.flatMap((o) => {
      if (o.type !== 'parking') return [];
      const pr = (o as ParkingObject).properties;
      const r = pr.garage?.ramp;
      if (!r || r.length !== 4 || pr.isVisible === false) return [];
      const w0 = worldOfObj(o as never);
      // parallel zur Außenwand des Hauses gedreht wie im EG/UG (alignRampPart, Nutzer 16.12.2026): Garagenkoordinaten → Welt → ausgerichtet
      const al = alignRampPart({ ramp: r.map((q) => { const v = w0(q); return [v.x, v.y] as [number, number]; }), bend: rampBendOf(pr.garage)?.map((q) => { const v = w0(q); return [v.x, v.y] as [number, number]; }) ?? null }, houseWorld);
      const ring = al.ramp.map(([x, y]) => tf(x, y));
      const mid = (p: [number, number], q: [number, number]): [number, number] => [(p[0] + q[0]) / 2, (p[1] + q[1]) / 2];
      const top = mid(ring[0]!, ring[1]!), low = mid(ring[2]!, ring[3]!);
      const L = Math.hypot(low[0] - top[0], low[1] - top[1]) || 1;
      const u: [number, number] = [(low[0] - top[0]) / L, (low[1] - top[1]) / L];
      // offen bis zum Deckenbeginn, dahinter unter einem Haus überbaut und gestrichelt (rampCover.ts, Nutzer 13.12.2026)
      const bend = al.bend ? al.bend.map(([x, y]) => tf(x, y)) : null;
      const sec = rampSections(ring, 1 / RAMP_SLOPE, Math.max(0, rampCoverFrom() - (bend ? bendLength(bend) : 0)));
      const cm = sec.cut ? mid(sec.cut[0], sec.cut[1]) : null;
      const cl = sec.covered && cm ? mid(cm, mid(sec.covered[2]!, sec.covered[3]!)) : null;
      const under = !!cl && houseRings.some((h) => inSheetRing(cl, h));
      const openL = under && sec.cut ? Math.hypot(sec.cut[0][0] - ring[0]![0], sec.cut[0][1] - ring[0]![1]) : L;
      void openL;
      // Mittellinie und Pfeile in Weltkoordinaten (Rechtsverkehr), dann aufs Blatt
      const mk = rampLaneMarks(al);
      const toS = (ps: [number, number][]) => ps.map(([x, y]) => tf(x, y));
      const lanes = { centre: toS(mk.centre), twoLane: mk.twoLane, arrows: mk.arrows.map((a) => ({ shaft: toS(a.shaft), head: pathOf(toS(a.head)) })) };
      return [{ bend, outline: bend && !under ? rampOutline(ring, bend) : null, lanes, ring: under ? (sec.open as [number, number][]) : ring, covered: under ? (sec.covered as [number, number][]) : null, cut: under ? (sec.cut as [[number, number], [number, number]]) : null, coverLabel: under ? cl : null, label: under && cm ? mid(top, cm) : mid(top, low) }];
    });
    return { site, context, ramps };
  });
  /** Gebäudekoordinaten eines Hauses → Blatt */
  const houseTf = (b: BuildingObject): Tf => {
    const pos = b.transformation.position;
    const r = rotationToRad(b.transformation.rotation);
    const c = Math.cos(r), sn = Math.sin(r);
    const w = toSheet;
    return (x, y) => w(x * c - y * sn + pos.x, x * sn + y * c + pos.y);
  };
  /**
   * Abgeleitetes EG mit Gewerbe, das der Editor nicht kennt (groundFloorOf, sonst das eigene EG-Blatt): auf dem gemeinsamen Blatt als
   * Ebene je Haus (GroundFloorLayer, Nutzer 11.12.2026: „Nur noch alle Häuser zeigen … das verhindert die unterschiedlichen Anzeigemodi“)
   */
  const egLand = $derived(detailedPlans.overrides.state === 'MBO' ? null : (detailedPlans.overrides.state ?? detailedPlans.law?.land ?? null));
  const egLayerOf = (b: BuildingObject) => {
    if (plan.floor !== 0 || detailedPlans.running(b.id)) return null;
    const pl = effectivePlans(b);
    if (!hasGroundFloorPlan(b, pl) || groundPlansOf(b, ws.objects, pl)) return null;
    const gp = groundFloorOf(b, ws.objects, pl, egLand);
    return gp ? { gp, plans: pl, wallT: wallOf(pl) } : null;
  };
  /** das gewählte Haus zeichnet der Editor (Grundriss, EG oder UG als Bauteilmodell); sonst liegt es wie die übrigen Häuser auf dem Blatt */
  const selfMain = $derived(!!building && !!fp && (plan.floor >= 0 || !!ugPlansOf(building, ws.objects, -plan.floor)) && !egLayerOf(building));
  /** Häuser neben dem gewählten (bzw. alle in der Übersicht) */
  const otherHouses = $derived(selfMain ? allBuildings.filter((b) => b.id !== building!.id) : allBuildings);
  /** Haus unter dem Zeiger (Übersicht): nur dessen Name wird eingeblendet */
  let hoverHouse = $state<string | null>(null);
  type Tf = (x: number, y: number) => [number, number];
  /** EG-Varianten als Einträge des Blatts (wie die Grundrisse der Obergeschosse) */
  const groundItems = (buildingId: string, vs: { blockIndex: number; variant: FpVariant }[]) => vs.map((x) => ({ blockIndex: x.blockIndex, plan: { schema: 'plotra-floorplan/1' as const, buildingId, blockIndex: x.blockIndex, variants: [x.variant], notice_de: null, attribution: null }, variant: x.variant, frozenOnly: false }));
  const houses = $derived.by(() => {
    if (plan.floor < 0) return [];
    return otherHouses.map((b) => {
      const fl = unitFloors(b);
      const eg = egLayerOf(b);
      const busy = detailedPlans.running(b.id);
      const g = plan.floor === 0 && !busy && !eg ? groundPlansOf(b, ws.objects, effectivePlans(b)) : null;
      // EG eines Hauses ohne Wohnungen im EG (Gewerbe): immer das EG, nie das Obergeschoss (Browserprüfung 11.12.2026)
      const f = fl.includes(plan.floor) || g || eg ? plan.floor : (fl[Math.min(1, fl.length - 1)] ?? 0);
      const tf = houseTf(b);
      const hf = extractFloor(b, f, busy ? ws.divisionMeshes.get(b.id) : null);
      // EG mit Gewerbe wie im Einzelhaus (Nutzer 10.12.2026: „Bei Alle Häuser sehe ich das Obergeschoss statt Erdgeschoss“); während
      // der Berechnung die vorläufigen Grundrisse wie im Einzelhaus, auch wenn das EG selbst keine Wohnungen hat
      const det = eg ? [] : g ? groundItems(b.id, g.variants) : busy ? detailedPlans.previews(b) : !hf || !hf.units.length ? [] : plansOnFloor(b, f);
      return { b, fp: hf, tf, det, busy, eg, gp: g?.gp ?? null, done: new Set(det.map((x) => x.blockIndex)) };
    });
  });
  /**
   * UG in der Übersicht (Nutzer 10.12.2026: „im UG Alle Häuser ohne Wände und mit schwarzen Kernen“): je Haus sein bearbeitbarer
   * UG-Grundriss wie im Einzelhaus, mit Bearbeitungen; eine gemeinsame Tiefgarage nur einmal – aus dem Haus, das sie führt (dessen
   * Plan enthält die Räume und Kerne der übrigen Häuser darüber)
   */
  const ugHouses = $derived.by(() => {
    if (plan.floor >= 0) return [];
    // Einzelhaus: Häuser derselben Tiefgarage zeigt schon dessen Plan (Räume und Kerne darüber)
    const gid = (b: BuildingObject) => garageOwner(b, ws.objects)?.id ?? b.id;
    const list = !selfMain ? otherHouses : otherHouses.filter((b) => !building || gid(b) !== gid(building));
    const out = list.flatMap((b) => {
      // übrige Häuser einer gemeinsamen Garage: nur innerhalb ihres eigenen Umrisses (ihre Nebenräume und Kerne), darüber gezeichnet
      const clip = !!garageOwner(b, ws.objects);
      const u = ugPlansOf(b, ws.objects, -plan.floor);
      if (!u) return [];
      const tf = houseTf(b);
      const vs = u.variants.map((x) => { const cm = planEditor.committed(b.id, x.blockIndex); return cm?.res.parts ? { blockIndex: x.blockIndex, variant: cm.res.variant } : x; });
      return [{ b, tf, lv: u.lv, det: groundItems(b.id, vs), clip: clip ? u.lv.above.map((r) => dTf(r, tf)).join(' ') : null }];
    });
    return [...out.filter((h) => !h.clip), ...out.filter((h) => h.clip)];
  });
  const dTf = (r: Ring, tf: Tf) => r.map(([x, y], i) => { const [X, Y] = tf(x, y); return `${i ? 'L' : 'M'}${X.toFixed(3)} ${Y.toFixed(3)}`; }).join(' ') + 'Z';
  function openHouse(id: string) {
    plan.buildingId = id;
    plan.unitKey = null;
    if (ws.selectedId !== id) ws.selectedId = null;
  }
  // Wahl eines Hauses (im Plan oder in der Seitenleiste) dreht das Blatt an dieses Haus, zum Bildschirmrand ausgerichtet; ohne Wahl
  // wieder die automatische Ausrichtung (Nutzer 11.12.2026: „Durch Klicken auf einzelne Gebäude wird der Plan entsprechend gedreht“)
  let turnedFor: string | null | undefined = undefined;
  $effect(() => {
    const b = building;
    const id = b?.id ?? null;
    untrack(() => {
      if (turnedFor === undefined) { turnedFor = id; return; }
      if (turnedFor === id) return;
      turnedFor = id;
      if (!b) { plan.viewDeg = null; return; }
      const ring = sheetFrame(b, ws.objects).angleRing;
      if (!ring) return;
      const deg = (houseViewAngle(ring, b.transformation.rotation) * 180) / Math.PI;
      plan.viewDeg = Math.round((((deg % 360) + 540) % 360 - 180) * 10) / 10;
    });
  });
  /** Berechnung der Grundrisse läuft für dieses Gebäude */
  const calculating = $derived(!!building && detailedPlans.running(building.id));
  const fpJob = $derived(building ? (detailedPlans.entries[building.id]?.job ?? null) : null);
  /** detaillierte Grundrisse (Server); während der Berechnung die vorläufig beste Variante je Abschnitt */
  const hasUnits = $derived(!!building && !!fp && fp.units.length > 0);
  /**
   * Erdgeschoss mit Gewerbe als bearbeitbarer Grundriss (Nutzer 09.12.2026: „wie die Obergeschosse“): je Abschnitt eine Variante aus
   * dem EG-Plan im Rahmen des Regelgeschosses (groundFloorModel.ts), Abschnittsnummer EG_BLOCK + Abschnitt
   */
  const ground = $derived.by(() => {
    if (!building || plan.floor > 0 || calculating) return null;
    if (plan.floor < 0) {
      // UG (basementModel.ts, Nutzer 10.12.2026): 1. UG als Grundriss; Stellplätze und Rampe zeichnet das Blatt zusätzlich
      // gemeinsame Tiefgarage: die Stellplätze führt das erste Haus über ihr, hier nur gezeichnet (planSpots.svelte.ts)
      const u = ugPlansOf(building, ws.objects, -plan.floor);
      return u ? { gp: null, lv: u.lv, owner: u.owner, plans: groundItems(building.id, u.variants) } : null;
    }
    const g = groundPlansOf(building, ws.objects, effectivePlans(building));
    return g ? { gp: g.gp, lv: null, owner: null, plans: groundItems(building.id, g.variants) } : null;
  });
  /** UG-Ebene: Rampe (nicht bearbeitbar) */
  const groundLv = $derived(ground?.lv ?? null);
  /** UG in einer gemeinsamen Tiefgarage: Haus, das die Stellplätze führt (sonst null) */
  const spotOwner = $derived(ground?.owner ?? null);
  const groundPlans = $derived(ground?.plans ?? null);
  /** EG-Plan: Stützen, Achsen und Briefkästen zeichnet das Blatt zusätzlich (wie das EG-Blatt) */
  const groundGp = $derived(ground?.gp ?? null);
  /** UG: Umriss des 1. Obergeschosses gestrichelt einblenden (Nutzer 13.12.2026: „im UG die Obergeschosse gestrichelt einblenden“;
   * 16.12.2026: nur der Gebäudeumriss, nicht jede Wand) – Höfe bleiben als eigene Ringe */
  let showUpper = $state(true);
  const upperPaths = $derived.by(() => {
    if (!groundLv || !showUpper || !building) return [];
    let up: ReturnType<typeof extractFloor> = null;
    try { up = extractFloor(building, 1); } catch { up = null; }
    return (up?.outline ?? []).filter((r) => r.length >= 3).map((r) => d(r));
  });
  /** EG: Garagen des 1. UG, deren Rampe sich hier ziehen lässt (Nutzer 13.12.2026: „Sogar die Rampe sollte sich bearbeiten lassen und der
   * UG-Grundriss daraufhin anpassen“) – commitRamp plant das UG neu */
  const egGarages = $derived(groundGp && building && !ws.readOnly ? (ugPlansOf(building, ws.objects, 1)?.lv.garages.filter((g) => !!g.ramp) ?? []) : []);
  /** EG-Abschnitte ohne bearbeitbares Modell (schiefe Ecke): als gesperrte Ebene gezeichnet, die übrigen bearbeitet der Editor */
  const groundRest = $derived.by(() => {
    if (!groundGp || !groundPlans || !building) return null;
    const have = new Set(groundPlans.map((g) => g.blockIndex - EG_BLOCK));
    const blocks = groundGp.blocks.filter((b) => b.blockIndex !== undefined && !have.has(b.blockIndex));
    if (!blocks.length) return null;
    const pl = effectivePlans(building);
    return { gp: { ...groundGp, blocks }, plans: pl, wallT: wallOf(pl) };
  });
  /** Abschnitt des Gebäudes zu einer Abschnittsnummer des Editors (EG: EG_BLOCK + Abschnitt) */
  const srcBlock = (bi: number) => (isStaffelBlock(bi) ? bi - STAFFEL_BLOCK : isBasementBlock(bi) ? -1 : isGroundBlock(bi) ? bi - EG_BLOCK : bi);
  /** während der Berechnung: fertige Abschnitte + vorläufig beste Variante der laufenden; danach die gewählten */
  const regular = $derived(!hasUnits || !building ? [] : calculating ? detailedPlans.previews(building) : plansOnFloor(building, plan.floor, false).map((x) => ({ blockIndex: x.blockIndex, plan: x.plan, variant: x.base, frozenOnly: x.frozenOnly })));
  // EG: Abschnitte ohne Gewerbe (Wohnungen im EG) zeigen den Regelgrundriss wie bisher – sonst stünde dort nur die Vorschau der
  // Wohnungsumrisse neben den Gewerbeabschnitten (Browserprüfung 10.12.)
  const detailed = $derived(groundPlans ? (groundGp ? [...groundPlans, ...regular.filter((x) => !groundPlans.some((g) => srcBlock(g.blockIndex) === x.blockIndex))] : groundPlans) : regular);
  /** Darstellung: 'final' (Ergebnis), 'interim' (Berechnung läuft), 'massing' (nur Umrisse) */
  const mode = $derived(calculating ? (detailed.length ? 'interim' : 'massing') : detailed.length ? 'final' : 'massing');
  // ---- Bearbeiten (Dok. 52 E0/E1): Möbel, Türen und Raumnamen; angezeigt wird Ausgangsfassung + Bearbeitungen ----
  $effect(() => {
    void planEditor.connect(ws.projectId, ws.evaluationId, planEditApiFor(ws.shareToken), ws.readOnly || !!ws.shareToken);
  });
  let editing = $state(false);
  /** Abschnitt, auf den Rückgängig/Zurücksetzen wirken (zuletzt angefasst) */
  let editBlock = $state<number | null>(null);
  /** je Abschnitt: berechneter Plan oder – mit Bearbeitung – die bearbeitete Fassung */
  const shown = $derived(detailed.map((x) => {
    const live = building && mode === 'final' ? planEditor.shown(building.id, x.blockIndex) : null;
    // Raumgrenzen auf den Modellwänden auch beim Bearbeiten (Nutzer 13.12.2026: „Die Wände auf den Raumgrenzen bei verzerrten /
    // gedrehten Grundrissen hat noch nicht geklappt“ – alignRoomPolygons lief nur in effectivePlans, nicht auf dem Ergebnis des Editors)
    return live && 'res' in live && live.res.parts ? { ...x, variant: alignRoomPolygons(live.res.variant), live } : { ...x, live: null };
  }));
  // gespeicherte Bearbeitung ohne geladene Ausgangsfassung: nachladen
  $effect(() => {
    if (!building || mode !== 'final') return;
    for (const x of detailed) { const s = planEditor.shown(building.id, x.blockIndex); if (s && 'pending' in s) void planEditor.ensureBase(building.id, x.blockIndex); }
  });
  const editMap = $derived(Object.fromEntries(shown.flatMap((x) => (x.live ? [[x.blockIndex, { base: x.live.base, edit: { parts: x.live.res.parts!, touchedWalls: x.live.res.touchedWalls, removed: x.live.res.removed } }]] : []))));
  // abgehakte Befunde (planEditor.dismissed) erscheinen weder in der Hinweiszeile noch als Hervorhebung
  const issues = $derived(shown.flatMap((x) => (building ? (x.live?.issues ?? []).filter((i) => !planEditor.isDismissed(building.id, x.blockIndex, issueKey(i))).map((i) => ({ ...i, blockIndex: x.blockIndex })) : [])));
  // Hinweise (Bewegungsfläche unter der Empfehlung) markieren kein Bauteil
  const flagged = $derived(new Set([...issues.filter((i) => i.severity !== 'hint').map((i) => i.id), ...(building ? planEditor.checkIds(building.id) : [])]));
  /**
   * Windmühlen-Punkthaus (Dok. 69 §13): seit 11.12.2026 bearbeitbar wie jeder Abschnitt (Nutzer: Grundriss-Editor für alle Typologien) –
   * das Setzen legt das Bauteilmodell in den Gebäuderahmen (windmill.ts armModelToBuilding). Ältere Ergebnisse mit rechtwinkligem Modell
   * bleiben gesperrt (Sperrgrund 'pinwheel': neu berechnen)
   */
  const pinwheel = $derived(!!building && !!pinwheelFan(building));
  // (Staffelgeschoss, Dok. 118: vorerst nur zur Ansicht)
  const canEdit = $derived(mode === 'final' && !!building && selfMain && !ws.readOnly && shown.some((x) => parseFpModel(x.variant)?.every((p) => !p.skew?.rectified)));
  // Bearbeitbarkeit fällt kurz weg, solange das UG auf seine Tiefgarage wartet (Garagen rechnen im Hintergrund, garageJobs.svelte.ts):
  // dann pausiert der Modus und setzt danach wieder ein (plan.editing bleibt) – Nutzer 11.12.2026: „Räume im UG lassen sich nicht
  // verschieben“; beendet wird er beim Hauswechsel, im Nur-Lesen oder ohne Plan
  $effect(() => {
    if (canEdit || !editing) return;
    if (plan.floor < 0 && garagesPending() && !ws.readOnly) {
      editing = false;
      grab = null; rasterFb = null;
      tool = null;
      draw.setTool(null);
    } else stopEditing();
  });
  /** gesperrte Ansicht (E0): warum „Plan bearbeiten“ hier nicht geht – Übersicht, Geschoss ohne Wohnungen (Gewerbe), nur Stufe-3-Pläne */
  const viewLock = $derived.by((): LockReason | null => {
    if (canEdit || ws.readOnly) return null;
    if (!selfMain) return 'overview';
    if (pinwheel && mode === 'final' && shown.length && shown.every((x) => parseFpModel(x.variant)?.some((p) => p.skew?.rectified))) return 'pinwheel';
    if (!groundPlans && fp && fp.units.length > 0 && fp.units.every((u) => u.type === 'Commercial')) return 'commercial';
    if (mode === 'final' && building && shown.length && shown.every((x) => parseFpModel(x.variant)?.some((p) => p.skew?.rectified))) return 'stage3-all';
    return null;
  });
  /** Hinweis zu einem gesperrten Bauteil bzw. zur gesperrten Ansicht: beim Überfahren am Zeiger, beim Klicken in der Leiste */
  // Gründe aus dem Wandgraphen (nicht aus der Zeichengeometrie): genauer Satz aus planGraph/reasons, sonst der allgemeine
  const GRAPH_REASONS: ReadonlySet<DrawReason> = new Set<DrawReason>(['outside', 'vanish', 'sliver', 'units', 'other']);
  let lockTip = $state<{ reason: LockReason; x: number; y: number } | null>(null);
  let lockNote = $state<LockReason | null>(null);
  let sheetEl = $state<HTMLElement | null>(null);
  const lockAt = (e: { target: EventTarget | null }): LockReason | null => (((e.target as Element | null)?.closest?.('[data-fp-lock]') as HTMLElement | SVGElement | null)?.dataset.fpLock as LockReason | undefined) ?? null;
  function showLockTip(reason: LockReason | null, clientX: number, clientY: number) {
    if (!reason || !sheetEl) { lockTip = null; return; }
    const r = sheetEl.getBoundingClientRect();
    lockTip = { reason, x: clientX - r.left, y: clientY - r.top };
  }
  // Klick-Hinweis verschwindet mit der nächsten Auswahl
  $effect(() => { if (planEditor.selection) lockNote = null; });
  const activeBlock = $derived(editBlock ?? shown[0]?.blockIndex ?? null);

  // ---- Händische Wohnungsteilung (Nutzer 03.12.2026): Grenzen und Eckpunkte ziehen, Wohnungen teilen, zusammenlegen, Typ setzen ----
  // nur in Abschnitten ohne angezeigten Grundriss (schematische Ansicht); jede Änderung ist ein Rückgängig-Schritt des Arbeitsbereichs
  let dividing = $state(false);
  let mergeFrom = $state<string | null>(null);
  // nicht in einem Geschoss, das der Stapel verändert (Staffelgeschoss): dort stünde die Teilung des Regelgeschosses über dem
  // zurückgesetzten Umriss (Browserprüfung 12.12.2026) – bearbeitet wird sie in einem Regelgeschoss, die Staffelteilung folgt ihr
  const stackChanged = $derived(building && selfMain ? stackChangedBlocks(building, plan.floor) : null);
  const divisionBlocks = $derived(building && selfMain && !groundPlans ? editableBlocks(building).filter((k) => !stackChanged?.has(k) && !detailed.some((x) => x.blockIndex === k)) : []);
  const canDivide = $derived(!ws.readOnly && !editing && divisionBlocks.length > 0);
  $effect(() => { if (!canDivide && dividing) { dividing = false; mergeFrom = null; } });
  /** Werkzeug Schnittlinie der händischen Teilung (Nutzer 12.12.2026) */
  let cutting = $state(false);
  $effect(() => { if (!dividing && cutting) cutting = false; });
  const selUnit = $derived.by(() => {
    if (!dividing || !plan.unitKey) return null;
    const [k, i] = plan.unitKey.split(':').map(Number);
    if (!divisionBlocks.includes(k!)) return null;
    const u = fp?.units.find((x) => x.key === plan.unitKey);
    return u ? { blockIndex: k!, unitIndex: i!, type: u.type } : null;
  });
  const DIVISION_ERROR: Record<string, string> = {
    'too-small': 'The unit is too small to split.',
    'not-adjacent': 'Only neighbouring units can be merged.',
    'not-rectangular': 'This unit cannot be split here.',
    'too-narrow': 'A unit would become narrower than 1.5 m.',
    overlap: 'The boundary would run into a core or another unit.',
    'no-boundary': 'This boundary cannot be moved.',
    split: 'A unit would be split into two pieces.',
    'not-found': 'This unit cannot be edited.'
  };
  const divisionError = (reason: string) => notify.error(t(DIVISION_ERROR[reason] ?? DIVISION_ERROR['not-found']!));
  function applyDivision(res: ReturnType<typeof splitUnit>, select?: string) {
    if ('error' in res) {
      if (res.error !== 'nothing') divisionError(res.error);
      return;
    }
    if (!building) return;
    const id = building.id;
    ws.update(id, () => res.building);
    if (select !== undefined) plan.unitKey = select;
  }
  function commitDivision(k: number, teilung: Parameters<typeof commitTeilung>[2]) {
    if (!building) return;
    const nb = commitTeilung(building, k, teilung);
    ws.update(building.id, () => nb);
  }
  // Zusammenlegen: die zweite angeklickte Wohnung desselben Abschnitts
  $effect(() => {
    const key = plan.unitKey;
    if (!mergeFrom || !key || key === mergeFrom || !building) return;
    const [ka, ia] = mergeFrom.split(':').map(Number);
    const [kb, ib] = key.split(':').map(Number);
    mergeFrom = null;
    if (ka !== kb) { divisionError('not-adjacent'); return; }
    applyDivision(mergeUnits(building, ka!, Math.min(ia!, ib!), Math.max(ia!, ib!)), `${ka}:${Math.min(ia!, ib!)}`);
  });
  const UNIT_TYPE_OPTIONS = ['Studio', '1-bed', '2-bed', '3-bed', '4-bed'] as const;
  async function resetDivision() {
    if (!building) return;
    dividing = false;
    await ws.regenerateBuilding(withoutUserDivisions(building), { changedParameter: 'detailing' });
  }
  const activeEntry = $derived(building && activeBlock !== null ? planEditor.entry(building.id, activeBlock) : undefined);
  /** Altplan: Räume, deren Fläche der letzte Schritt aus den Wänden neu berechnet hat (Basisabweichung) – sachlicher Hinweis, kein Fehler */
  const baseNotes = $derived(building && activeBlock !== null && activeEntry?.ops.length ? planEditor.baseNotes(building.id, activeBlock) : []);
  const baseNoteText = (n: { label: string | null; delta: number }): string => {
    const delta = `${n.delta > 0 ? '+' : ''}${formatNumber(n.delta, 2)}`;
    return n.label ? t('Area of {room} recalculated from the walls ({delta} m² compared with the calculated plan).', { room: n.label, delta }) : t('Area of the room recalculated from the walls ({delta} m² compared with the calculated plan).', { delta });
  };
  /** Türen, Fenster und Möbel, die der letzte Schritt automatisch nachgeführt hat (planAdjust.ts, planCarry.ts, planFit.ts) – gedämpfter Hinweis wie baseNotes */
  const adjustNotes = $derived(building && activeBlock !== null && activeEntry?.ops.length ? planEditor.adjustNotes(building.id, activeBlock) : []);
  const adjustNoteText = (a: { kind: 'door' | 'window' | 'furniture' | 'wall'; change: 'moved' | 'resized' | 'added' | 'removed' | 'rearranged' | 'flipped' | 'reversed'; delta?: number; from?: number; to?: number; count?: number; newRoom: boolean }): string => {
    const m = (x: number | undefined) => formatNumber(Math.abs(x ?? 0), 2);
    if (a.kind === 'wall') return t('Leftover wall pieces removed: {n}.', { n: a.count ?? 0 });
    if (a.kind === 'furniture') return a.change === 'rearranged' ? t('Furniture rearranged: {n}.', { n: a.count ?? 0 }) : t('Furniture moved along with the wall: {n}.', { n: a.count ?? 0 });
    if (a.kind === 'door' && a.change === 'flipped') return t('Door hinge switched.');
    if (a.kind === 'door' && a.change === 'reversed') return t('Door now opens into the other room.');
    if (a.kind === 'door' && a.change === 'removed') return t('Door removed with the wall piece.');
    if (a.kind === 'door') return a.change === 'resized' ? t('Door narrowed ({from} → {to} m).', { from: m(a.from), to: m(a.to) }) : t('Door moved by {d} m.', { d: m(a.delta) });
    if (a.change === 'resized') return t('Window adjusted ({from} → {to} m).', { from: m(a.from), to: m(a.to) });
    if (a.change === 'added') return a.newRoom ? t('Window added in the new room.') : t('Window added for daylight.');
    if (a.change === 'removed') return t('Window removed – it no longer fits.');
    return t('Window moved by {d} m.', { d: m(a.delta) });
  };
  const anyEdited = $derived(!!building && shown.some((x) => planEditor.edited(building.id, x.blockIndex)));
  /** Raumpolygone eines Abschnitts, wie er gerade gezeigt wird (Grenze für Möbel) */
  const roomPolys = (blockIndex: number) => (shown.find((x) => x.blockIndex === blockIndex)?.variant.units ?? []).flatMap((u) => u.rooms.map((r) => r.polygon));
  /** Modell eines Abschnitts, wie es gerade gezeigt wird */
  const partsOf = (blockIndex: number): FpModel[] | null => { const it = shown.find((x) => x.blockIndex === blockIndex); return it ? (it.live?.res.parts ?? editableParts(it.variant)) : null; };
  const sel = $derived.by(() => {
    const s = planEditor.selection;
    if (!s || !building || !editing) return null;
    const blockIndex = shown.find((x) => planEditKey(building.id, x.blockIndex) === s.key)?.blockIndex;
    const parts = blockIndex === undefined ? null : partsOf(blockIndex);
    if (!parts || blockIndex === undefined) return null;
    if (s.kind === 'balcony') {
      // Balkon bzw. Loggia (Nutzer 13.12.2026): gewählt wie ein Raum, Rahmen und Marke in DetailedPlanLayer
      const part = parts.find((p) => p.balconies.some((b) => b.id === s.id));
      const b = part?.balconies.find((x) => x.id === s.id);
      return part && b ? { kind: 'balcony' as const, blockIndex, part, b } : null;
    }
    if (s.kind === 'furniture') { const part = partOfFurniture(parts, s.id); const f = part?.furniture.find((x) => x.id === s.id); return part && f ? { kind: 'furniture' as const, blockIndex, part, f } : null; }
    if (s.kind === 'door') {
      const part = partOfDoor(parts, s.id);
      const d = part?.doors.find((x) => x.id === s.id);
      if (!part || !d) return null;
      // Katalogbreiten, die an dieser Stelle passen (schmaler passt immer)
      const widths = DOOR_WIDTHS.map((w) => ({ w, ok: w <= d.width + 1e-6 || clampOpeningT(part, d.wallId, w, d.t, new Set([d.id])) !== null }));
      return { kind: 'door' as const, blockIndex, part, d, widths };
    }
    if (s.kind === 'window') {
      const part = parts.find((p) => p.windows.some((f) => f.id === s.id));
      const f = part?.windows.find((x) => x.id === s.id);
      if (!part || !f) return null;
      const room = f.roomId ? part.rooms.find((r) => r.id === f.roomId) : undefined;
      const light = room && HABITABLE.has(room.type) ? roomDaylight(part, room.id) : null;
      return { kind: 'window' as const, blockIndex, part, f, partner: windowPartner(part, f), light };
    }
    if (s.kind === 'wall') {
      const part = parts.find((p) => p.walls.some((w) => w.id === s.id));
      const wall = part?.walls.find((w) => w.id === s.id);
      // ganze Wandlinie (Stücke, die nur durch seitlich anstoßende Wände getrennt sind), wo der Wandgraph rechnet; Alt beim Ziehen: nur das Stück
      const chain = part ? wallChain(part, s.id, { line: graphOk(blockIndex, part) }) : null;
      const it = shown.find((x) => x.blockIndex === blockIndex)!;
      if (!part || !wall) return null;
      const dep = chain ? roomDepths(part, it.variant.units, s.id) : { left: null, right: null };
      const side = (x: { roomId: string; depth: number } | null) => { if (!x) return null; const hit = dtoRoomOf(it.variant, part, x.roomId); return { depth: x.depth, label: hit?.room.label ?? '' }; };
      // Tür: an der zuletzt angeklickten Stelle der Wand, sonst in der Mitte – nur Innenwände, nur mit Platz für Tür und Pfeiler
      const len = Math.hypot(wall.b[0] - wall.a[0], wall.b[1] - wall.a[1]);
      const doorT = wall.kind === 'innen' ? freeDoorT(part, wall.id, NEW_DOOR.width, lastPick?.id === wall.id ? lastPick.t : len / 2) : null;
      return { kind: 'wall' as const, blockIndex, part, id: s.id, wall, chain, removable: isRemovableWall(part, s.id) || isOpenBoundary(part, s.id), doorT, left: side(dep.left), right: side(dep.right) };
    }
    const part = partOfRoom(parts, s.id);
    const it = shown.find((x) => x.blockIndex === blockIndex)!;
    // Treppenhaus: nur die Griffe (Raum verschieben = Kern verschieben), kein Name, keine Raumaktionen
    const mr = part?.rooms.find((r) => r.id === s.id);
    if (part && mr && !mr.unitId) return { kind: 'room' as const, common: true, blockIndex, part, units: it.variant.units, id: s.id, room: { label: t('Stairwell'), type: mr.type, areaM2: mr.areaM2, polygon: [] as PtM[] }, windowSpot: null, removal: null, into: null, intoOptions: [] as { into: string; label: string; ops: PlanOp[] }[], moves: { source: s.id, candidates: [], reason: 'nounit' } as unknown as RoomMoveCandidates };
    const hit = part ? dtoRoomOf(it.variant, part, s.id) : null;
    // neues Fenster: in einer Außenwand des Raums, nahe der zuletzt angeklickten Stelle
    const windowSpot = part && hit ? placeNewWindow(part, it.variant.units, s.id, lastRoomPoint?.roomId === s.id ? lastRoomPoint.q : null) : null;
    // Raum löschen: mit dem Nachbarn derselben Wohnung verschmelzen, mit dem er die längste löschbare Wand teilt
    // auch mit Nachbarn, mit denen er nur ein Stück einer Wand teilt (Wand am Anschluss kürzen); mehrere Nachbarn: Auswahl
    // Nutzer 29.11.2026: nicht ins Bad, solange ein anderer Nachbar in Frage kommt (Kochnische löschen → Wohnen wird größer, nicht das Bad)
    const removal = part && hit ? roomRemoval(part, s.id, { partial: true, avoid: WET_TYPES }) : null;
    const nameOf = (id: string) => dtoRoomOf(it.variant, part!, id)?.room.label ?? '';
    const into = removal && 'into' in removal ? nameOf(removal.into) : null;
    const intoOptions = removal && 'options' in removal && removal.options && removal.options.length > 1 ? removal.options.map((o) => ({ into: o.into, label: nameOf(o.into), ops: o.ops })) : [];
    // Raum tauschen bzw. versetzen (planRoomDrag.ts): Ziele in derselben Wohnung
    const base = baseOf(blockIndex);
    const moves = part && hit && base ? roomDragPlan(base, planEditor.entry(building.id, blockIndex)?.ops ?? [], part, it.variant.units, s.id) : null;
    return part && hit && moves ? { kind: 'room' as const, common: false, blockIndex, part, units: it.variant.units, id: s.id, room: hit.room, windowSpot, removal, into, intoOptions, moves } : null;
  });
  /** Live-Maße zur gerade gezogenen Operation (Wand: lichte Tiefen, Möbel: Wandabstände, Tür/Fenster: Pfeiler) */
  const dims = $derived.by(() => {
    const pv = planEditor.preview;
    if (!editing || !pv || !building) return [];
    const it = shown.find((x) => planEditKey(building.id, x.blockIndex) === pv.key);
    const parts = it?.live?.res.parts;
    return it && parts ? liveDims(parts, it.variant.units, pv.op) : [];
  });
  /** Text eines Befunds der Bearbeitung: Bewegungsflächen mit Maß und Fundstelle, sonst je Regel */
  const issueText = (i: PlanIssue): string => (i.text ? t(i.text, i.params) : t(ISSUE_TEXT[i.code] ?? i.message_de));
  const RES_TYPES: [string, string][] = [['WOHNEN', 'Room type · living room'], ['WOHNKUECHE', 'Room type · living room with kitchen'], ['KUECHE', 'Room type · kitchen'], ['ESSEN', 'Room type · dining'], ['SCHLAFEN', 'Room type · bedroom'], ['ZIMMER', 'Room type · room'], ['BAD', 'Room type · bathroom'], ['WC', 'Room type · WC'], ['DIELE', 'Room type · hall'], ['FLUR', 'Room type · corridor'], ['ABSTELL', 'Room type · storage'], ['HWR', 'Room type · utility room']];
  // UG (Tiefgarage): Nebenräume der Garage statt Wohnräume (Nutzer 13.12.2026: „bei Neuabtrennungen sollten keine Raumarten von
  // Wohnnutzungen erscheinen sondern Nebenräume der Tiefgarage“)
  const UG_TYPES: [string, string][] = [['NEBENRAUM', 'Room type · ancillary room'], ['KELLER', 'Room type · cellar'], ['KELLERABTEIL', 'Room type · cellar compartment'], ['FAHRRAD', 'Room type · bicycle room'], ['MUELL', 'Room type · waste room'], ['TECHNIK', 'Room type · technical room'], ['HEIZUNG', 'Room type · heating room'], ['HAUSANSCHLUSS', 'Room type · service connection'], ['FLUR', 'Room type · corridor'], ['GARAGE', 'Room type · parking garage'], ['SONSTIGES', 'Room type · other']];
  const ROOM_TYPES = $derived(groundLv ? UG_TYPES : RES_TYPES);
  const MOD_KEY = typeof navigator !== 'undefined' && /Mac/.test(navigator.platform) ? '⌘' : 'Ctrl';
  const ISSUE_TEXT: Record<string, string> = { 'MOEBEL-AUSSERHALB': 'The furniture extends beyond its room.', 'TUER-PFEILER': 'No pier is left between the door and the next opening.', 'TUER-AUSSERHALB': 'The door is too close to the end of the wall.', 'RAUM-ZUGANG': 'The room cannot be reached from the apartment door.', 'RAUM-DURCHGANG': 'The room can only be reached through another room.', 'FENSTER-PFEILER': 'No pier is left between the window and the next opening.', 'FENSTER-AUSSERHALB': 'The window is too close to the end of the wall or to a wall.', 'RAUM-FENSTER': 'The habitable room has no window.', 'RAUM-BELICHTUNG': 'The window area is less than one eighth of the floor area.', 'FENSTER-GALERIE': 'A bedroom window faces the access gallery.', 'RAUM-RETTUNGSFENSTER': 'The apartment no longer has a rescue window of the required size.' };
  function startEditing() {
    editing = true;
    plan.editing = true;
    plan.unitKey = null;
  }
  // Plan-Blatt geschlossen (Schrittwechsel, 3D): Bearbeitungsmodus endet, sonst blieben Workspace-Tasten gesperrt
  $effect(() => () => { if (editing) void planEditor.flush(); plan.editing = false; });
  // Hinweis „nicht möglich“ verschwindet mit der nächsten Auswahl
  $effect(() => {
    void planEditor.selection;
    untrack(() => { const r = planEditor.rejected; if (r && Date.now() - r.at > 400) planEditor.rejected = null; });
  });
  // Bearbeiten anfordern aus dem Panel links (Editor-Karte)
  $effect(() => { if (plan.editing && !editing && canEdit) startEditing(); });
  function stopEditing() {
    // Fertig mitten im Zug: gesetzte Wandabschnitte bleiben
    if (draw.busy) commitDraw(draw.keep());
    editing = false;
    plan.editing = false;
    grab = null; rasterFb = null;
    lockNote = null;
    lockTip = null;
    tool = null;
    dim = null;
    snapFb = null;
    rotMode.cancel();
    draw.setTool(null);
    draw.clearGuides();
    nodeGrab = null;
    endGrab = null;
    previewReason = null;
    planEditor.setPreview('', 0, null);
    planEditor.selection = null;
    void planEditor.flush();
  }
  function pushOp(blockIndex: number, op: PlanOp): boolean {
    if (!building) return false;
    // EG: Kernwände gehören zum Treppenhaus aller Geschosse (Nutzer 13.12.2026) – die Verschiebung gilt dem Regelgeschoss darüber,
    // EG und UG leiten sich neu ab und übernehmen ihre Bearbeitungen ohne Rückfrage (wie nach dem Verschieben der Rampe)
    if (isGroundBlock(blockIndex) && groundGp) {
      const eg = groundPlans?.find((g) => g.blockIndex === blockIndex)?.variant;
      const ub = blockIndex - EG_BLOCK;
      const up = effectivePlans(building).find((x) => x.blockIndex === ub);
      const upOp = eg && up ? upperCoreOp(eg, up.variant, op) : undefined;
      if (upOp !== undefined) {
        if (!upOp || !up) { planEditor.rejected = { key: planEditKey(building.id, blockIndex), op: op.op, at: Date.now() }; return false; }
        planEditor.begin(building.id, ub, up.base);
        if (!planEditor.push(building.id, ub, upOp)) { planEditor.rejected = { key: planEditKey(building.id, blockIndex), op: op.op, at: Date.now() }; return false; }
        planEditor.rampMoved(building.id);
        editBlock = blockIndex;
        return true;
      }
    }
    editBlock = blockIndex;
    return planEditor.push(building.id, blockIndex, op);
  }
  function rotateSel() {
    if (sel?.kind !== 'furniture') return;
    const r = rotateFurniture(sel.part, sel.f, 90, roomPolys(sel.blockIndex));
    if (!r) { noteRoom(t('No room to rotate the furniture here.')); return; }
    pushOp(sel.blockIndex, { op: 'furniture.move', id: sel.f.id, t: r.t, offset: r.offset, rotation: r.rotation, refWallId: r.refWallId });
  }
  // ---- Drehmodus (Klick – Bewegen – Klick, Winkelfang parallel zur Umgebung): planRotateMode.svelte.ts ----
  const rotMode = new RotateMode();
  const rotMods = (e: { altKey: boolean; shiftKey: boolean }) => ({ kinds: new Set(snapOn ? snapKinds : []), altKey: e.altKey, shiftKey: e.shiftKey });
  /** Drehgriff am gewählten Möbel (18 px vor der Vorderkante) */
  const rotHandle = () => (editing && !rotMode.active && sel?.kind === 'furniture' && sel.f.refWallId && !dragging ? rotateHandleOf(sel.part, sel.f, (px * 18) / modelScale(sel.part.frame)) : null);
  /** Grund, warum die laufende Vorschau (Knoten ziehen, Wand drehen) nicht greift; null = greift */
  let previewReason = $state<DrawReason | null>(null);
  function startRotate(pickPivot: boolean, start: FpModelPt | null = null): boolean {
    if (sel?.kind === 'wall') return startWallRotate();
    if (sel?.kind !== 'furniture' || !sel.f.refWallId) return false;
    const subject = furnitureSubject(sel.part, sel.f, roomPolys(sel.blockIndex));
    if (!subject) return false;
    dim = null;
    snapFb = null;
    rotMode.minR = (px * 12) / modelScale(sel.part.frame);
    return rotMode.start({ blockIndex: sel.blockIndex, part: sel.part, f: sel.f, view: viewOf(sel.part), subject }, { pickPivot, start });
  }
  /** E3: gewählte Wand um ein Ende drehen (das andere Ende als node.move); Drehpunkt = das angeschlossene Ende, B wechselt */
  function startWallRotate(): boolean {
    if (sel?.kind !== 'wall' || !building) return false;
    if (!graphOk(sel.blockIndex, sel.part)) { lockReason = 'locked'; return false; }
    const ends = wallEnds(sel.part, sel.id);
    if (!ends) return false;
    // Drehpunkt: ein festes bzw. angeschlossenes Ende, damit das freie wandern kann
    const pivotEnd: 0 | 1 = !ends[1].movable ? 1 : !ends[0].movable ? 0 : ends[0].host || !ends[1].host ? 0 : 1;
    const subject = wallRotateSubject(sel.part, sel.id, pivotEnd) ?? wallRotateSubject(sel.part, sel.id, pivotEnd === 0 ? 1 : 0);
    if (!subject) { lockReason = 'fixed'; return false; }
    const item = detailed.find((x) => x.blockIndex === sel.blockIndex);
    if (item) planEditor.begin(building.id, sel.blockIndex, item.variant);
    dim = null;
    snapFb = null;
    rotMode.minR = (px * 12) / modelScale(sel.part.frame);
    return rotMode.start({ blockIndex: sel.blockIndex, part: sel.part, view: viewOf(sel.part), subject, wallId: sel.id });
  }
  function rotPreview(op: PlanOp | null) {
    const tg = rotMode.target;
    if (!building || !tg) return;
    planEditor.setPreview(building.id, tg.blockIndex, op);
    previewReason = op && tg.wallId ? (previewRejected(tg.blockIndex) ? lastReason(op, tg.part, baseOf(tg.blockIndex)) : null) : null;
    const fb = rotMode.feedback();
    snapFb = fb?.kind ? { kind: fb.kind, marker: fb.marker, guides: fb.guides } : null;
    dim = dim?.editing ? dim : { blockIndex: tg.blockIndex, fields: rotMode.fields(), texts: [], active: 0, changed: 0, editing: false, x: lastPtr.x, y: lastPtr.y, apply: () => null };
  }
  function cancelRotate() {
    const tg = rotMode.target;
    previewReason = null;
    rotMode.cancel();
    snapFb = null;
    dim = null;
    if (building && tg) planEditor.setPreview(building.id, tg.blockIndex, null);
  }
  /** Maßeingabe im Drehmodus: Winkel bzw. Drehung eintippen */
  function dimOfRotate(): Pick<DimSession, 'blockIndex' | 'fields' | 'apply' | 'done'> | null {
    const tg = rotMode.target;
    if (!tg) return null;
    return {
      blockIndex: tg.blockIndex, fields: rotMode.fields(),
      apply: (vals, i) => rotMode.typed(i === 0 ? 'angle' : 'rotate', vals[i]!),
      done: () => { rotMode.cancel(); snapFb = null; previewReason = null; }
    };
  }
  // ---- E3: Zeichenwerkzeuge (planDrawMode.svelte.ts), Knotengriffe, Prüfung der Vorschau ----
  const draw = new DrawMode();
  /** freie Eingabe der Wandstärke gewählt (auch bei einem Wert aus der Liste) */
  let freeThickness = $state(false);
  /** Grund aus einer Aktion, die gar nicht erst beginnt (z. B. Drehen auf gesperrtem Plan) – bis zur nächsten Auswahl */
  let lockReason = $state<DrawReason | null>(null);
  $effect(() => { void planEditor.selection; untrack(() => (lockReason = null)); });
  /** Ausgangsfassung eines Abschnitts (eingefroren bzw. berechnet) */
  const baseOf = (blockIndex: number): FpVariant | undefined => (building ? planEditor.entry(building.id, blockIndex)?.base : undefined) ?? detailed.find((x) => x.blockIndex === blockIndex)?.variant;
  /** gibt der Wandgraph das Teilstück wieder? (sonst sind Zeichnen, Knoten und Drehen von Wänden gesperrt – schiefe Ecken) */
  const graphMemo = new WeakMap<object, Map<string, boolean>>();
  function graphOk(blockIndex: number, part: FpModel): boolean {
    const base = baseOf(blockIndex);
    if (!base) return false;
    const bp = (parseFpModel(base) ?? []).find((p) => p.walls[0]?.id === part.walls[0]?.id) ?? part;
    // Modell im rechtwinkligen Rahmen einer schiefen Ecke (ältere Stufe-3-Pläne): Griffe träfen die Struktur hinter der Zeichnung
    if (bp.skew?.rectified) return false;
    let m = graphMemo.get(base);
    if (!m) { m = new Map(); graphMemo.set(base, m); }
    const k = bp.walls[0]?.id ?? '';
    if (!m.has(k)) m.set(k, graphCapable(bp, base.units));
    return m.get(k)!;
  }
  /** greift die Vorschau-Operation nicht (mehr übersprungene Operationen als ohne sie)? */
  function previewRejected(blockIndex: number): boolean {
    if (!building || !planEditor.preview) return false;
    const s = planEditor.shown(building.id, blockIndex);
    if (!s || !('res' in s)) return false;
    return s.res.skipped > (planEditor.committed(building.id, blockIndex)?.res.skipped ?? 0);
  }
  /** Umgebung zum Zeichnen an der Zeigerstelle: Teilstück unter dem Zeiger (Raum vor Wandnähe), während eines Zugs das begonnene */
  const drawGeomCache = new WeakMap<object, SnapGeom>();
  function drawEnvAt(clientX: number, clientY: number): DrawEnv | null {
    if (!building) return null;
    let best: { blockIndex: number; part: FpModel; variant: FpVariant; hit: number } | null = null;
    for (const it of shown) {
      if (draw.env && it.blockIndex !== draw.env.blockIndex) continue;
      const parts = partsOf(it.blockIndex);
      for (const part of parts ?? []) {
        if (draw.env && part.walls[0]?.id !== draw.env.part.walls[0]?.id) continue;
        const q = modelPoint(part, clientX, clientY);
        const hit = q ? partHit(part, it.variant.units, q) : 0;
        if (hit && (!best || hit > best.hit)) best = { blockIndex: it.blockIndex, part, variant: it.variant, hit };
      }
    }
    if (!best && draw.env) return draw.env;
    if (!best) return null;
    const b = best;
    const base = baseOf(b.blockIndex);
    if (!base) return null;
    let geom = drawGeomCache.get(b.part);
    if (!geom) { geom = snapGeometry(b.part, b.variant.units); drawGeomCache.set(b.part, geom); }
    return {
      blockIndex: b.blockIndex, part: b.part, base, ops: planEditor.entry(building.id, b.blockIndex)?.ops ?? [], geom, view: viewOf(b.part),
      idOf: (k) => newId(b.blockIndex, 'nw', `draw:${k}`)
    };
  }
  /** Werkzeug wählen (Leiste bzw. Kürzel); Auswahl, Drehen und „Wand einfügen“ enden */
  function selectDrawTool(t: DrawTool | null) {
    if (rotMode.active) cancelRotate();
    if (tool) cancelTool();
    if (building && draw.env) planEditor.setPreview(building.id, draw.env.blockIndex, null);
    // Werkzeugwechsel mitten im Zug: gesetzte Wandabschnitte bleiben
    if (draw.busy) commitDraw(draw.keep());
    draw.setTool(t);
    dim = null;
    snapFb = null;
    if (t) planEditor.selection = null;
  }
  /** fertiger Zug: als ein Schritt übernehmen, der neue Raum (falls einer entstand) ist gewählt */
  function commitDraw(c: DrawCommit | null) {
    dim = null;
    snapFb = null;
    if (!c || !building) return;
    const item = detailed.find((x) => x.blockIndex === c.blockIndex);
    if (item) planEditor.begin(building.id, c.blockIndex, item.variant);
    editBlock = c.blockIndex;
    if (!planEditor.pushGroup(building.id, c.blockIndex, withAuto(c.blockIndex, c.ops, true), c.kind)) return;
    const parts = partsOf(c.blockIndex) ?? [];
    const ids = new Set(c.ops.map((o) => o.id));
    const room = parts.flatMap((p) => p.rooms).find((r) => ids.has(r.id.replace(/\.r\d*$/, '')) && /\.r\d*$/.test(r.id));
    if (room) planEditor.selection = { key: planEditKey(building.id, c.blockIndex), kind: 'room', id: room.id };
  }
  /** Vorschau des Zugs fürs Blatt: Wandbänder, Hilfs-/Messlinie, Schließlinie, Rechteckumriss (gebäudelokal) */
  const drawLines = $derived.by(() => {
    const s = draw.state, e = draw.env;
    if (!s || !e || !editing) return [];
    const B = (p: readonly [number, number]) => fpModelToBuilding(e.part.frame, [p[0], p[1]]);
    const pv = drawPreview(s);
    const out: { a: PtM; b: PtM; dashed?: boolean }[] = [];
    if (s.tool === 'guide' || s.tool === 'measure') for (const x of pv.rubber) out.push({ a: B(x[0]), b: B(x[1]), dashed: s.tool === 'guide' });
    if (s.tool === 'rect') for (const x of [...pv.rubber, ...pv.placed]) out.push({ a: B(x[0]), b: B(x[1]) });
    if (pv.closing) out.push({ a: B(pv.closing[0]), b: B(pv.closing[1]), dashed: true });
    return out;
  });
  /** Hinweis je Werkzeug und Schritt (Hinweiszeile oben) */
  const drawHint = $derived.by(() => {
    const s = draw.state;
    if (!s) return '';
    const n = s.pts.length;
    if (s.tool === 'wall') return n ? `${t('Click the next point or type length and angle. Enter or double-click finishes, Backspace removes the last point, Esc cancels.')} ${t('Shift: straight, at right angles.')}` : t('Click the start point of the wall. Snaps to wall ends, axes and faces; angles are free in 0.1° steps.');
    if (s.tool === 'polygon') return n ? t('Click the next corner; click the start point or press Enter to close. Backspace removes the last point, Esc cancels.') : t('Click the first corner of the room.');
    if (s.tool === 'rect') return n === 0 ? t('Click the first corner of an edge – at any angle, e.g. parallel to the facade.') : n === 1 ? t('Click the second corner of the edge or type length and angle.') : t('Click or type the depth of the rectangle.');
    if (s.tool === 'guide') return n ? t('Click a second point. The line only helps snapping and is not saved.') : t('Click the first point of the construction line.');
    return n ? t('Click the second point.') : t('Click the first point to measure.');
  });
  // ---- Knotengriffe der gewählten Wand (E3): Enden ziehen → node.move, T-Stoß gleitet auf seiner Wand ----
  const nodeHandles = $derived.by(() => {
    if (!editing || sel?.kind !== 'wall' || rotMode.active || draw.active || tool || dragging) return null;
    if (!graphOk(sel.blockIndex, sel.part)) return null;
    const B = (p: readonly [number, number]) => fpModelToBuilding(sel.part.frame, [p[0], p[1]]);
    // Mehrfachauswahl (Umschalt + Klick): Griffe an allen Knoten der gewählten Wände; ein Knoten zieht allein (node.move), die
    // Verbindungen bleiben – die Wände selbst ziehen gemeinsam (nodes.move)
    const ids = multiIds(sel.blockIndex);
    if (ids.length > 1) {
      const ends: WallEnd[] = [], wallIds: string[] = [];
      for (const id of ids) for (const e of wallEnds(sel.part, id) ?? []) {
        if (ends.some((x) => Math.hypot(x.p[0] - e.p[0], x.p[1] - e.p[1]) < 0.005)) continue;
        ends.push(e); wallIds.push(id);
      }
      return { ends, wallIds, trims: ends.map(() => null), handles: ends.map((e) => ({ at: B(e.p), movable: e.movable, tJoint: !!e.host })), mid: null };
    }
    const ends = wallEnds(sel.part, sel.id);
    if (!ends) return null;
    // Wand kürzen bzw. verlängern (wall.trim): Spielraum je Ende – auch an einem sonst festen Ende (Außen-, Kernwand) lässt sich kürzen
    const trims = (['a', 'b'] as const).map((k) => { const r = wallTrimRange(sel.part, sel.id, k); return r && r.max - r.min > 1e-3 ? r : null; });
    return { ends: [...ends], wallIds: [sel.id, sel.id], trims, handles: ends.map((e, i) => ({ at: B(e.p), movable: e.movable || !!trims[i], tJoint: !!e.host, ...(trims[i] ? { trim: e.movable ? ('both' as const) : ('only' as const) } : {}) })), mid: sel.chain ? B([(ends[0].p[0] + ends[1].p[0]) / 2, (ends[0].p[1] + ends[1].p[1]) / 2]) : null };
  });
  // ---- Kurznamen im Plan und Plan-Kontext für den Assistenten (Dok. 113): dieselben Kennungen, die der Assistent liest und nennt ----
  /** gewählte Bauteile eines Abschnitts (Mehrfachauswahl oder einzeln) */
  const chosen = $derived.by((): { blockIndex: number; kind: PlanFocusItem['kind']; ids: string[] } | null => {
    const s = planEditor.selection;
    // Balkone kennt der Assistent nicht als Bauteil
    if (!s || !building || !editing || s.kind === 'balcony') return null;
    const blockIndex = shown.find((x) => planEditKey(building.id, x.blockIndex) === s.key)?.blockIndex;
    if (blockIndex === undefined) return null;
    const ids = multi && multi.blockIndex === blockIndex && multi.kind === s.kind && multi.ids.includes(s.id) ? multi.ids : [s.id];
    return { blockIndex, kind: s.kind, ids };
  });
  /** Beschriftung eines gewählten Bauteils für den Assistenten (Raumname und Wohnung, Wandart) */
  function focusLabel(blockIndex: number, kind: PlanFocusItem['kind'], id: string): string | undefined {
    const it = shown.find((x) => x.blockIndex === blockIndex);
    const parts = partsOf(blockIndex);
    if (!it || !parts) return undefined;
    if (kind === 'room') {
      const part = parts.find((p) => p.rooms.some((r) => r.id === id));
      const r = part?.rooms.find((x) => x.id === id);
      const hit = part ? dtoRoomOf(it.variant, part, id) : null;
      return [hit?.room.label, r?.unitId ? `W${r.unitId.replace(/^u/i, '')}` : null].filter(Boolean).join(', ') || undefined;
    }
    if (kind === 'wall') {
      const w = parts.flatMap((p) => p.walls).find((x) => x.id === id);
      return w ? ({ innen: 'inner wall', trenn: 'party wall', kern: 'core wall', aussen: 'outer wall', schacht: 'shaft wall' } as Record<string, string>)[w.kind] : undefined;
    }
    if (kind === 'furniture') return parts.flatMap((p) => p.furniture).find((x) => x.id === id)?.type;
    return undefined;
  }
  // offener Abschnitt und Auswahl → Chat (gelesen beim Senden)
  $effect(() => {
    const b = building;
    const bi = chosen?.blockIndex ?? activeBlock;
    if (!b || bi === null || bi === undefined || mode !== 'final') { planFocus.current = null; return; }
    const it = shown.find((x) => x.blockIndex === bi);
    const variantKey = planEditor.entry(b.id, bi)?.variantKey ?? (it?.variant as { key?: string } | undefined)?.key;
    const selection = chosen ? chosen.ids.slice(0, 40).map((id) => ({ kind: chosen.kind, id, ...(untrack(() => focusLabel(chosen.blockIndex, chosen.kind, id)) ? { label: untrack(() => focusLabel(chosen.blockIndex, chosen.kind, id)) } : {}) })) : [];
    planFocus.current = { buildingId: b.id, blockIndex: bi, ...(variantKey ? { variantKey } : {}), selection };
  });
  $effect(() => () => { planFocus.current = null; });
  /** „Assistent fragen“ aus dem Plan: Chat öffnen, Auswahl geht als Plan-Kontext mit */
  function askAssistant() {
    agentAsk.ask('');
  }

  // ---- Mehrfachauswahl (Nutzer 28.11.2026 Wände mit Umschalt + Klick; 9.12.2026 auch Räume und Möbel, mit ⌘/Strg + Klick): gewählte
  // Wände gemeinsam ziehen bzw. mit den Pfeiltasten verschieben, Möbel ebenso, Räume zusammenlegen; Entf löscht alles Gewählte ----
  type MultiKind = 'wall' | 'room' | 'furniture';
  let multi = $state<{ blockIndex: number; kind: MultiKind; ids: string[] } | null>(null);
  /** gewählte Bauteile einer Art im Abschnitt (mindestens die eine Auswahl; leer ohne Mehrfachauswahl) */
  function multiIds(blockIndex: number, kind: MultiKind = 'wall'): string[] {
    const s = planEditor.selection;
    if (!multi || multi.blockIndex !== blockIndex || multi.kind !== kind || s?.kind !== kind || !multi.ids.includes(s.id)) return [];
    return multi.ids;
  }
  /** Bauteil zur Mehrfachauswahl hinzufügen bzw. aus ihr nehmen (⌘/Strg bzw. Umschalt + Klick); eine andere Art beginnt neu */
  function toggleMulti(blockIndex: number, kind: MultiKind, id: string) {
    if (!building) return;
    const key = planEditKey(building.id, blockIndex);
    const s = planEditor.selection;
    const cur = multiIds(blockIndex, kind).length ? multiIds(blockIndex, kind) : s?.kind === kind && s.key === key ? [s.id] : [];
    const ids = cur.includes(id) ? cur.filter((x) => x !== id) : [...cur, id];
    multi = ids.length ? { blockIndex, kind, ids } : null;
    planEditor.selection = ids.length ? { key, kind, id: ids[ids.length - 1]! } : null;
  }
  // Auswahl wechselt auf etwas anderes: Mehrfachauswahl endet
  $effect(() => {
    const s = planEditor.selection;
    untrack(() => { if (multi && (s?.kind !== multi.kind || !multi.ids.includes(s.id))) multi = null; });
  });
  /** Knoten (Modellpunkte) der gewählten Wände */
  function multiPoints(part: FpModel, ids: readonly string[]): FpModelPt[] {
    const out: FpModelPt[] = [];
    for (const id of ids) for (const e of wallEnds(part, id) ?? []) if (!out.some((q) => Math.hypot(q[0] - e.p[0], q[1] - e.p[1]) < 0.005)) out.push([e.p[0], e.p[1]]);
    return out;
  }
  /** gezogene Mehrfachauswahl */
  let multiGrab = $state<{ blockIndex: number; part: FpModel; pts: FpModelPt[]; p0: FpModelPt; x: number; y: number; moved: boolean; op: PlanOp | null; d: FpModelPt } | null>(null);
  /** Versatz der Mehrfachauswahl als Operation (1 cm genau) */
  const multiOp = (blockIndex: number, pts: FpModelPt[], d: FpModelPt): PlanOp => ({ op: 'nodes.move', id: newId(blockIndex, 'nm', `nodes:${pts.length}`), pts: pts.map((q) => [q[0], q[1]] as [number, number]), d: [Math.round(d[0] * 10000) / 10000, Math.round(d[1] * 10000) / 10000] });
  /** Pfeiltasten: Mehrfachauswahl um ein Raster (Shift 1 cm) in Tastenrichtung auf dem Blatt */
  function nudgeMulti(key: string, fine: boolean): boolean {
    if (sel?.kind !== 'wall') return false;
    const ids = multiIds(sel.blockIndex);
    if (ids.length < 2) return false;
    const v = screenStep(sel.part, key, fine ? NUDGE_FINE_M : WALL_GRID_M);
    if (!v) return false;
    const pts = multiPoints(sel.part, ids);
    if (!pushOp(sel.blockIndex, multiOp(sel.blockIndex, pts, v))) lockReason = lastReason({ op: 'nodes.move', id: '', pts: [], d: v }, sel.part, baseOf(sel.blockIndex));
    return true;
  }
  /** Modellvektor der Länge `step`, dessen Bild auf dem Blatt in Richtung der Pfeiltaste zeigt */
  function screenStep(part: FpModel, key: string, step: number): FpModelPt | null {
    const vx = key === 'ArrowLeft' ? -1 : key === 'ArrowRight' ? 1 : 0, vy = key === 'ArrowUp' ? -1 : key === 'ArrowDown' ? 1 : 0;
    const scr = (p: FpModelPt) => { const b = fpModelToBuilding(part.frame, p); return rot(b.x, b.y); };
    const o = scr([0, 0]), ex = scr([1, 0]), ey = scr([0, 1]);
    const ax: FpModelPt = [ex[0] - o[0], ex[1] - o[1]], ay: FpModelPt = [ey[0] - o[0], ey[1] - o[1]];
    const det = ax[0] * ay[1] - ay[0] * ax[1];
    if (Math.abs(det) < 1e-9) return null;
    const mx = (vx * ay[1] - ay[0] * vy) / det, my = (ax[0] * vy - vx * ax[1]) / det;
    const ml = Math.hypot(mx, my) || 1;
    return [(mx / ml) * step, (my / ml) * step];
  }
  // ---- Knickpunkt (Nutzer 28.11.2026): Doppelklick auf die gewählte Wand bzw. Knopf teilt sie (wall.split); der neue Knoten hat Griffe ----
  /** Lage des Knickpunkts auf der gewählten Wand (m ab a): Zeiger bzw. zuletzt angeklickte Stelle bzw. Mitte, mit Abstand zu den Enden */
  function bendT(w: FpModelWall, q: FpModelPt | null): number | null {
    const len = Math.hypot(w.b[0] - w.a[0], w.b[1] - w.a[1]);
    if (len < 0.3) return null;
    // Zeiger nur, wenn er an der Wand liegt (Taste K mit dem Zeiger irgendwo: zuletzt angeklickte Stelle bzw. Mitte)
    const near = q && Math.abs(((q[0] - w.a[0]) * -(w.b[1] - w.a[1]) + (q[1] - w.a[1]) * (w.b[0] - w.a[0])) / len) <= w.thickness / 2 + 0.6;
    const t0 = q && near ? ((q[0] - w.a[0]) * (w.b[0] - w.a[0]) + (q[1] - w.a[1]) * (w.b[1] - w.a[1])) / len : lastPick?.id === w.id ? lastPick.t : len / 2;
    return Math.round(Math.max(0.1, Math.min(len - 0.1, t0)) * 1000) / 1000;
  }
  /** liegt der Zeiger auf der gewählten Wand? (Doppelklick: wegen der Zeigererfassung zielt das Ereignis auf den Container) */
  function onWall(clientX: number, clientY: number): boolean {
    if (sel?.kind !== 'wall') return false;
    const q = modelPoint(sel.part, clientX, clientY);
    if (!q) return false;
    const w = sel.wall, len = Math.hypot(w.b[0] - w.a[0], w.b[1] - w.a[1]);
    if (!(len > 0)) return false;
    const t = ((q[0] - w.a[0]) * (w.b[0] - w.a[0]) + (q[1] - w.a[1]) * (w.b[1] - w.a[1])) / len;
    const off = Math.abs(((q[0] - w.a[0]) * -(w.b[1] - w.a[1]) + (q[1] - w.a[1]) * (w.b[0] - w.a[0])) / len);
    return t > 0 && t < len && off <= w.thickness / 2 + (px * 6) / modelScale(sel.part.frame);
  }
  function insertBend(clientX?: number, clientY?: number): boolean {
    if (sel?.kind !== 'wall' || !building) return false;
    if (!graphOk(sel.blockIndex, sel.part)) { lockReason = 'locked'; return false; }
    const q = clientX !== undefined && clientY !== undefined ? modelPoint(sel.part, clientX, clientY) : null;
    const at = bendT(sel.wall, q);
    if (at === null) { lockReason = 'short'; return false; }
    const item = detailed.find((x) => x.blockIndex === sel.blockIndex);
    if (item) planEditor.begin(building.id, sel.blockIndex, item.variant);
    const id = sel.id, blockIndex = sel.blockIndex;
    if (!pushOp(blockIndex, { op: 'wall.split', id, t: at })) { lockReason = lastReason({ op: 'wall.split', id, t: at }, sel.part, baseOf(blockIndex)); return false; }
    // erstes Teilstück wählen: sein Ende am Knick ist ein Griff
    planEditor.selection = { key: planEditKey(building.id, blockIndex), kind: 'wall', id: `${id}.1` };
    noteRoom(t('Bend point added – drag its handle to angle the wall.'));
    return true;
  }
  // ---- Raum bearbeiten (Nutzer 27.11.2026): Ecken verzerren, Wandmitten verschieben parallel, Mitte verschiebt den Raum ----
  const roomHandles = $derived.by(() => {
    if (!editing || sel?.kind !== 'room' || rotMode.active || draw.active || tool || dragging) return null;
    if (!graphOk(sel.blockIndex, sel.part)) return null;
    // EG/UG: das Treppenhaus läuft durch alle Geschosse und bleibt fest (Kernwände fixed bzw. außen)
    if (sel.common && isGroundBlock(sel.blockIndex)) return null;
    const part = sel.part;
    const r = part.rooms.find((x) => x.id === sel.id);
    if (!r) return null;
    const f = faceAtRoom(graphAndFacesRoom(part.walls as never).faces, r.at as never);
    if (!f || f.axis.length < 3) return null;
    const B = (p: readonly number[]) => fpModelToBuilding(part.frame, [p[0]!, p[1]!]);
    const near = (a: readonly number[], b: readonly number[], tol = 0.03) => Math.hypot(a[0]! - b[0]!, a[1]! - b[1]!) <= tol;
    const corners = f.axis.map((p) => {
      const best = cornerEnd(part, p);
      return { at: B(p), movable: !!best?.end.movable, wallId: best?.wallId ?? null, end: best?.end ?? null };
    });
    const edges: { at: PtM; wallId: string; angle: number }[] = [];
    for (let i = 0; i < f.axis.length; i++) {
      const a = f.axis[i]!, b = f.axis[(i + 1) % f.axis.length]!;
      if (Math.hypot(b[0] - a[0], b[1] - a[1]) < 0.4) continue;
      const m: [number, number] = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
      const w = part.walls.find((x) => {
        // Trennlinie zwischen zwei Räumen (offene Grenze) greifbar wie eine Wand (Nutzer 14.12.2026: Räume daran ließen sich nicht verzerren)
        if (!f.wallIds.includes(x.id) || (x.kind === 'virtuell' ? !isEditableWall(x) : x.thickness <= 0)) return false;
        const ex = x.b[0] - x.a[0], ey = x.b[1] - x.a[1], L = Math.hypot(ex, ey);
        if (!(L > 0)) return false;
        const tt = ((m[0] - x.a[0]) * ex + (m[1] - x.a[1]) * ey) / L, off = Math.abs((-(m[0] - x.a[0]) * ey + (m[1] - x.a[1]) * ex) / L);
        return off < 0.02 && tt > 0 && tt < L;
      });
      if (!w || !wallChain(part, w.id)) continue;
      const sa = rot(B(a).x, B(a).y), sb = rot(B(b).x, B(b).y);
      edges.push({ at: B(m), wallId: w.id, angle: (Math.atan2(sb[1] - sa[1], sb[0] - sa[0]) * 180) / Math.PI });
    }
    return { blockIndex: sel.blockIndex, part, roomId: sel.id, corners, edges, centre: B(r.at) };
  });
  /** Mitte des Raums gezogen: alle Wände des Raums wandern mit (planRoomPush.ts roomMoveOps), eine Gruppe beim Loslassen */
  /** Wand ziehen: welche Versätze sich anwenden lassen (Einrasten statt Ablehnen bei Reststücken) */
  const wallFitMemo = new Map<string, number | boolean>();
  let roomGrab = $state<{ blockIndex: number; part: FpModel; roomId: string; p0: FpModelPt; x: number; y: number; moved: boolean; ops: PlanOp[]; v: FpModelPt } | null>(null);
  /**
   * Raum samt Wänden verschieben (Nutzer 11.12.2026: „Es sollte trotzdem eine Funktion geben um alles zu verschieben und Wände
   * mitzurutschen. zB auch auf dem + Symbol aber mit gedrückter Alt- oder Cmd-Taste“): Alt/⌘ am Mittelgriff bzw. Alt auf der Fläche;
   * das Treppenhaus (Raum ohne Wohnung) zieht immer so – es tauscht mit keinem Raum
   */
  function startRoomGrab(blockIndex: number, roomId: string, e: PointerEvent): boolean {
    if (!building) return false;
    const item = detailed.find((x) => x.blockIndex === blockIndex);
    const part = (partsOf(blockIndex) ?? []).find((p) => p.rooms.some((r) => r.id === roomId));
    const p0 = part ? modelPoint(part, e.clientX, e.clientY) : null;
    if (!item || !part || !p0) return false;
    planEditor.begin(building.id, blockIndex, item.variant);
    editBlock = blockIndex;
    planEditor.selection = { key: planEditKey(building.id, blockIndex), kind: 'room', id: roomId };
    roomGrab = { blockIndex, part, roomId, p0, x: e.clientX, y: e.clientY, moved: false, ops: [], v: [0, 0] };
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    return true;
  }
  const isStairRoom = (blockIndex: number, roomId: string): boolean => {
    const r = (partsOf(blockIndex) ?? []).flatMap((p) => p.rooms).find((x) => x.id === roomId);
    return !!r && !r.unitId;
  };
  let nodeGrab = $state<{ blockIndex: number; part: FpModel; wallId: string; end: WallEnd; trim: TrimDragCtx | null; geom: SnapGeom; op: PlanOp | null; /** rechtwinklige Ecke: Wände parallel verschieben statt den Knoten (orthoNodeOps) */ ops?: PlanOp[] | null; to: FpModelPt; x: number; y: number; moved: boolean } | null>(null);
  // ---- Endgriffe der gewählten Küchenzeile bzw. Kochinsel: Länge stufenlos ziehen, das andere Ende bleibt (planFurnitureResize.ts) ----
  const furnEnds = $derived.by(() => {
    const s = sel;
    if (!editing || s?.kind !== 'furniture' || !resizable(s.f) || rotMode.active || draw.active || tool || dragging) return null;
    const ends = furnitureEnds(s.part, s.f);
    return ends ? ends.map((p) => fpModelToBuilding(s.part.frame, p)) : null;
  });
  let endGrab = $state<{ blockIndex: number; part: FpModel; f: FpModelFurniture; end: 0 | 1; rooms: PtM[][]; op: PlanOp | null; pre?: PlanOp[]; w: number; limited: 'min' | 'max' | null; x: number; y: number; moved: boolean } | null>(null);
  /** Maßeingabe der Länge beim Ziehen am Ende: freie Werte (auf 1 cm), Grenzen wie beim Ziehen */
  const dimOfEnd = (g: NonNullable<typeof endGrab>): Pick<DimSession, 'blockIndex' | 'fields' | 'apply'> => ({
    blockIndex: g.blockIndex, fields: [{ key: 'length', unit: 'm', value: g.w }],
    apply: (vals) => { const r = resizeTo(g.part, g.f, g.end, vals[0]!, { rooms: g.rooms }); return r && Math.abs(r.w - g.f.w) >= 0.0005 ? r.op : null; }
  });
  /** Achse der gezogenen bzw. gedrehten Wand (gebäudelokal), rot wenn abgelehnt */
  const wallAxisFb = $derived.by(() => {
    if (nodeGrab?.moved) {
      const B = (p: readonly [number, number]) => fpModelToBuilding(nodeGrab!.part.frame, [p[0], p[1]]);
      return { a: B(nodeGrab.end.other), b: B(nodeGrab.to), bad: !!previewReason };
    }
    const fb = rotMode.target?.wallId ? rotMode.feedback() : null;
    return fb?.end ? { a: fb.pivot, b: fb.end, bad: !!previewReason } : null;
  });
  /** Möbel duplizieren (⌘/Strg + D): gleiche Art und Größe, freie Lage im selben Raum nahe dem Original */
  function duplicateSel() {
    if (sel?.kind !== 'furniture' || !building || !familyOf(sel.f.type) || (sel.f.group !== undefined && sel.f.group !== sel.f.id)) return;
    const it = shown.find((x) => x.blockIndex === sel.blockIndex);
    const room = it ? dtoRoomOf(it.live?.res.variant ?? it.variant, sel.part, sel.f.roomId) : null;
    const back = furnitureBack(sel.part, sel.f);
    if (!room || !back) return;
    const pl = addPlacement(sel.part, room.room.polygon, back, sel.f.w, sel.f.d, sel.f.type);
    if (!pl) return;
    const id = newId(sel.blockIndex, 'nf', `furniture:dup:${sel.f.id}`);
    pushOp(sel.blockIndex, { op: 'furniture.add', id, type: sel.f.type, w: sel.f.w, d: sel.f.d, t: pl.t, offset: pl.offset, rotation: pl.rotation, refWallId: pl.refWallId });
    planEditor.selection = { key: planEditKey(building.id, sel.blockIndex), kind: 'furniture', id };
  }
  function removeSel() {
    if (sel?.kind !== 'furniture') return;
    pushOp(sel.blockIndex, { op: 'furniture.remove', id: sel.f.id });
    planEditor.selection = null;
  }
  function flipHinge() {
    if (sel?.kind === 'door') pushOp(sel.blockIndex, { op: 'door.flip', id: sel.d.id, hinge: sel.d.hinge === 'a' ? 'b' : 'a' });
  }
  function flipSwing() {
    if (sel?.kind !== 'door') return;
    const other = sel.d.rooms[0] === sel.d.swingInto ? sel.d.rooms[1] : sel.d.rooms[0];
    pushOp(sel.blockIndex, { op: 'door.flip', id: sel.d.id, swingInto: other });
  }
  function renameRoom(label: string) {
    const v = label.trim().slice(0, 80);
    if (sel?.kind === 'room' && v && v !== sel.room.label) pushOp(sel.blockIndex, { op: 'room.rename', id: sel.id, label: v });
  }
  function retypeRoom(type: string) {
    const key = ROOM_TYPES.find(([ty]) => ty === type)?.[1];
    if (!(sel?.kind === 'room' && key && type !== sel.room.type) || !building) return;
    const bi = sel.blockIndex;
    const rename: PlanOp = { op: 'room.rename', id: sel.id, type, label: t(key).replace(/^.*· /, '') };
    // neue Raumart = neue Einrichtung (Nutzerziel 10.12.2026): die beste geprüfte Standardeinrichtung ersetzt die bisherigen Möbel;
    // Raumarten ohne Möbelprogramm (Flur, Abstellraum) werden geräumt. Danach Tür und Belichtung (withAuto)
    const it = shown.find((x) => x.blockIndex === bi);
    const room = !sel.common && it ? dtoRoomOf(it.live?.res.variant ?? it.variant, sel.part, sel.id) : null;
    let furn: PlanOp[] = [];
    if (room && !sel.common) {
      const r = refurnishRoom(sel.part, room.room.polygon, sel.id, type, (k) => newId(bi, 'nf', `furniture:std:${sel.id}:${k}`));
      if (r) furn = r.all;
      else if (!FURNISH_PROGRAMMES[type]) {
        const inRoom = sel.part.furniture.filter((f) => f.roomId === sel.id);
        furn = inRoom.filter((f) => f.group === undefined || f.group === f.id || !inRoom.some((m) => m.id === f.group)).map((f): PlanOp => ({ op: 'furniture.remove', id: f.id }));
      }
    }
    editBlock = bi;
    planEditor.pushGroup(building.id, bi, withAuto(bi, [rename, ...furn]), 'furnish');
  }
  /** Räume, die „Raum neu einrichten“ erfasst: die Mehrfachauswahl (⌘/Strg + Klick, Nutzer 13.12.2026) bzw. der gewählte Raum – nur
   *  Räume mit Möbelprogramm ihrer Raumart */
  const refurnishIds = $derived.by((): string[] => {
    if (sel?.kind !== 'room' || sel.common) return [];
    const ids = multiIds(sel.blockIndex, 'room');
    const parts = partsOf(sel.blockIndex) ?? [];
    return (ids.length > 1 ? ids : [sel.id]).filter((id) => {
      const part = partOfRoom(parts, id);
      const room = part?.rooms.find((r) => r.id === id);
      return !!room && !!FURNISH_PROGRAMMES[room.type];
    });
  });
  /** Raum neu einrichten (planFurnish.ts): Möbel der Räume durch die beste geprüfte Standardeinrichtung ihrer Raumart ersetzen, ein Schritt */
  function refurnishSel() {
    if (sel?.kind !== 'room' || sel.common || !building) return;
    const bi = sel.blockIndex;
    const it = shown.find((x) => x.blockIndex === bi);
    const parts = partsOf(bi);
    if (!it || !parts) return;
    const variant = it.live?.res.variant ?? it.variant;
    const ops: PlanOp[] = [];
    let done = 0, failed = 0, errors = 0;
    for (const id of refurnishIds) {
      const part = partOfRoom(parts, id);
      const type = part?.rooms.find((r) => r.id === id)?.type;
      const room = part ? dtoRoomOf(variant, part, id) : null;
      const r = part && type && room ? refurnishRoom(part, room.room.polygon, id, type, (k) => newId(bi, 'nf', `furniture:re:${id}:${k}`)) : null;
      if (!r) { failed++; continue; }
      ops.push(...r.all);
      done++;
      errors += r.errors;
    }
    if (!done) { noteRoom(refurnishIds.length > 1 ? t('No standard furnishing fits these rooms.') : t('No standard furnishing fits this room.')); return; }
    editBlock = bi;
    if (!planEditor.pushGroup(building.id, bi, ops, 'furnish')) return;
    if (refurnishIds.length > 1) noteRoom(t('Refurnished {n} rooms.', { n: done }) + (failed ? ' ' + t('{n} room(s) without a fitting standard furnishing.', { n: failed }) : '') + (errors ? ' ' + t('{n} clearance(s) remain short.', { n: errors }) : ''));
    else noteRoom(errors ? t('Furnished with the best arrangement found; {n} clearance(s) remain short.', { n: errors }) : t('Furnished with the best arrangement found.'));
  }
  /** Raumart-Vorschlag eines leeren Raums (planFurnish.ts suggestRoomType): nur, wenn er von der jetzigen Art abweicht */
  const suggested = $derived.by(() => {
    if (groundLv || sel?.kind !== 'room' || sel.common || sel.part.furniture.some((f) => f.roomId === sel.id)) return null;
    const ty = suggestRoomType(sel.part, sel.id);
    return ty && ty !== sel.room.type ? ROOM_TYPES.find(([x]) => x === ty) ?? null : null;
  });
  /** Möbel ordnen (planRoomDrag.ts tidyFurniture): Möbel mit Abstandsfehlern im Abschnitt an die beste Lage im eigenen Raum, ein Schritt */
  function tidyBlock() {
    if (!building || activeBlock === null) return;
    const bi = activeBlock;
    const it = shown.find((x) => x.blockIndex === bi);
    const parts = partsOf(bi);
    if (!it || !parts) return;
    const units = (it.live?.res.variant ?? it.variant).units;
    const only = sel?.kind === 'room' && sel.blockIndex === bi ? new Set([sel.id]) : undefined;
    let fixed = 0, left = 0;
    const ops: PlanOp[] = [];
    for (const part of parts) { const r = tidyFurniture(part, units, only); ops.push(...r.ops); fixed += r.fixed; left += r.left; }
    if (!ops.length) { noteRoom(left ? t('No better spot found for the furniture with findings.') : t('No furniture with clearance findings.')); return; }
    editBlock = bi;
    if (!planEditor.pushGroup(building.id, bi, ops, 'tidy')) return;
    noteRoom(left ? t('{a} piece(s) of furniture rearranged; {b} still with findings.', { a: fixed, b: left }) : t('{a} piece(s) of furniture rearranged.', { a: fixed }));
  }
  // ---- E2b/E2c: Wände löschen und einfügen, Türen setzen und entfernen, Möbel aus dem Katalog ----
  /** neue Kennung, eindeutig im Abschnitt (deterministisch aus Art, Bezug und Zahl der bisherigen Schritte) */
  function newId(blockIndex: number, prefix: string, seed: string): string {
    const ids = modelIds(partsOf(blockIndex) ?? []);
    const n = building ? (planEditor.entry(building.id, blockIndex)?.ops.length ?? 0) : 0;
    return editId(prefix, `${seed}:${n}`, (id) => ids.has(id) || ids.has(`${id}.r`) || ids.has(`${id}.d`));
  }
  /** Name einer Raumart in der Sprache der Oberfläche */
  const roomTypeLabel = (type: string): string => { const k = ROOM_TYPES.find(([ty]) => ty === type)?.[1]; return k ? t(k).replace(/^.*· /, '') : type; };
  /**
   * Automatik (Nutzerziel 10.12.2026, planComplete.ts autoFinish): an die Operationen eines Schritts die Vervollständigung der berührten
   * Räume anhängen – Raumart neuer Räume, Tür, Belichtung, Einrichtung, Möbel ordnen. Ein Rückgängig-Schritt; Fehler der Automatik
   * lassen den Schritt selbst unberührt.
   */
  function withAuto(bi: number, ops: readonly PlanOp[], retypeNew = false): PlanOp[] {
    const base = building ? baseOf(bi) : null;
    if (!building || !base || !ops.length) return [...ops];
    // UG (Nutzer 13.12.2026: „nach dem Zeichnen als Bad vorgeschlagen und möbliert“): keine Wohnungsautomatik – neue Räume bleiben
    // Nebenraum, nichts wird eingerichtet, die Stellplätze (Bauteile wie Möbel) bleiben, wo sie sind
    if (groundLv) return [...ops];
    try {
      const prev = planEditor.entry(building.id, bi)?.ops ?? [];
      return [...ops, ...autoFinish(base, prev, ops, { newId: (prefix, seed) => newId(bi, prefix, `auto:${seed}`), labelOf: roomTypeLabel, retypeNew })];
    } catch (err) {
      console.warn('autoFinish', err);
      return [...ops];
    }
  }
  function removeWallSel() {
    if (sel?.kind !== 'wall' || !sel.removable) return;
    // Wandreste, die danach nichts mehr trennen und nichts tragen, gehen mit (Statuszeile meldet sie)
    editBlock = sel.blockIndex;
    const ops = withAuto(sel.blockIndex, [{ op: 'wall.remove', id: sel.id, clean: true }]);
    if (building) planEditor.pushGroup(building.id, sel.blockIndex, ops, ops.length > 1 ? 'room' : undefined);
    planEditor.selection = null;
  }
  /** Raum löschen: alle löschbaren Wände zum gewählten Nachbarn als ein Rückgängig-Schritt; der größere Raum bleibt mit seiner Art */
  function removeRoomSel(into?: string) {
    if (sel?.kind !== 'room' || !building || !sel.removal || !('walls' in sel.removal)) return;
    // Nachbar aus der Auswahl (sonst der mit der längsten gemeinsamen Grenze); Wandstücke werden gekürzt (wall.trim), ganze Wände gelöscht
    const ops = (into ? sel.intoOptions.find((o) => o.into === into)?.ops : undefined) ?? sel.removal.ops ?? sel.removal.walls.map((id): PlanOp => ({ op: 'wall.remove', id, clean: true }));
    if (planEditor.pushGroup(building.id, sel.blockIndex, withAuto(sel.blockIndex, ops.map((o) => ({ ...o }) as PlanOp)), 'room')) planEditor.selection = null;
  }
  // ---- Mehrfachauswahl: löschen, Räume zusammenlegen, Möbel gemeinsam verschieben (Nutzer 9.12.2026) ----
  /** gewählte Möbel gemeinsam ziehen */
  let furnGroupGrab = $state<{ blockIndex: number; part: FpModel; ids: string[]; p0: FpModelPt; x: number; y: number; moved: boolean; ops: PlanOp[]; d: FpModelPt } | null>(null);
  /** Möbel um den Modellvektor d versetzen: je Möbel an seiner Wand neu verankert (wie Ziehen eines einzelnen) */
  function furnitureShiftOps(blockIndex: number, part: FpModel, ids: readonly string[], d: FpModelPt): PlanOp[] {
    if (Math.hypot(d[0], d[1]) < 0.005) return [];
    const rooms = roomPolys(blockIndex);
    return ids.flatMap((id): PlanOp[] => {
      const f = part.furniture.find((x) => x.id === id);
      const back = f ? furnitureBack(part, f) : null;
      if (!f || !back) return [];
      const pl = placeFurniture(part, f, [back[0] + d[0], back[1] + d[1]], f.rotation, { rooms });
      return [{ op: 'furniture.move', id, t: pl.t, offset: pl.offset, rotation: pl.rotation, refWallId: pl.refWallId }];
    });
  }
  /** Pfeiltasten: gewählte Möbel gemeinsam um ein Raster (Umschalt 1 cm) */
  function nudgeFurnitureMulti(key: string, fine: boolean): boolean {
    if (sel?.kind !== 'furniture' || !building) return false;
    const ids = multiIds(sel.blockIndex, 'furniture');
    if (ids.length < 2) return false;
    const v = screenStep(sel.part, key, fine ? NUDGE_FINE_M : WALL_GRID_M);
    const ops = v ? furnitureShiftOps(sel.blockIndex, sel.part, ids, v) : [];
    if (ops.length) planEditor.pushGroup(building.id, sel.blockIndex, ops);
    return true;
  }
  /**
   * Räume zusammenlegen: nacheinander je zwei benachbarte gewählte Räume über ihre gemeinsamen Wände verbinden (wie „Raum löschen“ zum
   * gewählten Nachbarn, roomRemoval mit Wandstücken), bis einer übrig ist; der größere Raum bleibt jeweils mit seiner Art. null, wenn
   * keine zwei der Räume eine löschbare Wand teilen.
   */
  function mergeRoomOps(blockIndex: number, ids: readonly string[]): { ops: PlanOp[]; left: number } | null {
    const base = baseOf(blockIndex);
    if (!building || !base) return null;
    const prior = planEditor.entry(building.id, blockIndex)?.ops ?? [];
    let acc: PlanOp[] = [];
    for (let guard = 0; guard < ids.length + 2; guard++) {
      const res = applyPlanOps(base, [...prior, ...acc]);
      const parts = res.parts ?? editableParts(res.variant) ?? [];
      const alive = ids.filter((id) => partOfRoom(parts, id));
      if (alive.length <= 1) return acc.length ? { ops: acc, left: 0 } : null;
      let step: PlanOp[] | null = null;
      for (const a of alive) {
        const part = partOfRoom(parts, a)!;
        const rm = roomRemoval(part, a, { partial: true });
        if (!('into' in rm)) continue;
        const options = rm.options ?? [{ into: rm.into, ops: rm.ops ?? rm.walls.map((id): PlanOp => ({ op: 'wall.remove', id, clean: true })) }];
        const o = options.find((x) => x.into !== a && alive.includes(x.into));
        if (o) { step = o.ops.map((x) => ({ ...x }) as PlanOp); break; }
      }
      if (!step) return acc.length ? { ops: acc, left: alive.length - 1 } : null;
      const next = [...acc, ...step];
      if (applyPlanOps(base, [...prior, ...next]).skipped > res.skipped) return acc.length ? { ops: acc, left: alive.length - 1 } : null;
      acc = next;
    }
    return acc.length ? { ops: acc, left: 0 } : null;
  }
  function mergeRoomsSel() {
    if (sel?.kind !== 'room' || !building) return;
    const ids = multiIds(sel.blockIndex, 'room');
    if (ids.length < 2) return;
    const r = mergeRoomOps(sel.blockIndex, ids);
    if (!r) { noteRoom(t('Only neighbouring rooms of the same apartment can be joined.')); return; }
    const bi = sel.blockIndex;
    if (!planEditor.pushGroup(building.id, bi, withAuto(bi, r.ops), 'merge')) return;
    multi = null;
    // der übrig gebliebene Raum ist gewählt
    const now = partsOf(bi) ?? [];
    const keep = ids.find((id) => partOfRoom(now, id));
    planEditor.selection = keep ? { key: planEditKey(building.id, bi), kind: 'room', id: keep } : null;
    noteRoom(r.left ? t('Rooms joined; {n} of them share no wall with the others and stay separate.', { n: r.left }) : t('Rooms joined.'));
  }
  /**
   * Entf bei Mehrfachauswahl: alle gewählten Möbel, löschbaren Wände bzw. Räume (jeder mit seinem Nachbarn verbunden) als ein Schritt.
   * false ohne Mehrfachauswahl.
   */
  function removeMultiSel(): boolean {
    if (!sel || !building || (sel.kind !== 'room' && sel.kind !== 'furniture' && sel.kind !== 'wall')) return false;
    const bi = sel.blockIndex;
    const ids = multiIds(bi, sel.kind);
    if (ids.length < 2) return false;
    let ops: PlanOp[] = [];
    if (sel.kind === 'furniture') ops = ids.map((id): PlanOp => ({ op: 'furniture.remove', id }));
    else if (sel.kind === 'wall') ops = ids.filter((id) => isRemovableWall(sel.part, id) || isOpenBoundary(sel.part, id)).map((id): PlanOp => ({ op: 'wall.remove', id, clean: true }));
    else {
      // Räume nacheinander löschen: jeder geht im Nachbarn mit der längsten löschbaren Wand auf (nicht ins Bad, solange es anders geht)
      const base = baseOf(bi);
      if (!base) return true;
      const prior = planEditor.entry(building.id, bi)?.ops ?? [];
      for (const id of ids) {
        const res = applyPlanOps(base, [...prior, ...ops]);
        const parts = res.parts ?? editableParts(res.variant) ?? [];
        const part = partOfRoom(parts, id);
        if (!part) continue;
        const rm = roomRemoval(part, id, { partial: true, avoid: WET_TYPES });
        if (!('into' in rm)) continue;
        const step = (rm.ops ?? rm.walls.map((w): PlanOp => ({ op: 'wall.remove', id: w, clean: true }))).map((x) => ({ ...x }) as PlanOp);
        if (applyPlanOps(base, [...prior, ...ops, ...step]).skipped > res.skipped) continue;
        ops = [...ops, ...step];
      }
    }
    if (!ops.length) { noteRoom(t('None of the selected items can be deleted.')); return true; }
    if (planEditor.pushGroup(building.id, bi, sel.kind === 'room' ? withAuto(bi, ops) : ops, sel.kind === 'room' ? 'room' : undefined)) { multi = null; planEditor.selection = null; }
    return true;
  }
  // ---- Raum ziehen: tauschen bzw. versetzen (planRoomDrag.ts, Nutzerwunsch 20.11.) ----
  /** gedrückt halten (ms), bis ein nicht gewählter Raum am Zeiger hängt; ein gewählter Raum zieht gleich (ab ROOM_DRAG_PX) */
  const ROOM_HOLD_MS = 350;
  /** Weg (px), ab dem ein gewählter Raum gezogen wird – darunter ist es ein Klick */
  const ROOM_DRAG_PX = 6;
  let roomPress: { blockIndex: number; roomId: string; x: number; y: number; armed: boolean; timer: ReturnType<typeof setTimeout> | null } | null = null;
  let roomDrag = $state<{ blockIndex: number; part: FpModel; units: FpUnit[]; plan: RoomMoveCandidates; hover: RoomMoveCand | null; /** Griffpunkt und Zeiger (Modell): der Raum läuft als Rechteck mit */ at0: FpModelPt | null; at: FpModelPt | null; /** Räume, für die das Verbreitern schon gerechnet ist */ widened: Set<string> } | null>(null);
  /** Rückmeldung nach dem Tauschen bzw. Versetzen (Statuszeile, verschwindet nach ein paar Sekunden) */
  let roomNote = $state<string | null>(null);
  let roomNoteTimer: ReturnType<typeof setTimeout> | null = null;
  function noteRoom(text: string) {
    roomNote = text;
    if (roomNoteTimer) clearTimeout(roomNoteTimer);
    roomNoteTimer = setTimeout(() => (roomNote = null), 5000);
  }
  /** Raum einer Wohnung unter dem Zeiger */
  /** Raum ohne Wohnung (Treppenhaus, Podest) an einem Modellpunkt: Fläche des Wandgraphen, in der sein Schildpunkt liegt */
  function commonRoomAt(part: FpModel, q: FpModelPt): string | null {
    const common = part.rooms.filter((r) => !r.unitId);
    if (!common.length) return null;
    const faces = graphAndFacesRoom(part.walls as never).faces;
    for (const r of common) {
      const f = faceAtRoom(faces, r.at as never);
      if (f && faceContainsRoom(f, q as never)) return r.id;
    }
    return null;
  }
  function roomUnder(clientX: number, clientY: number): { blockIndex: number; roomId: string } | null {
    for (const it of shown) {
      for (const part of partsOf(it.blockIndex) ?? []) {
        const q = modelPoint(part, clientX, clientY);
        const id = q ? roomAtModelPoint(part, it.variant.units, q) : null;
        if (id) return { blockIndex: it.blockIndex, roomId: id };
      }
    }
    return null;
  }
  /** Zeiger am Schild eines Raums (Schwerpunkt seines Polygons, wo Name und Fläche stehen; ± 34 px)? */
  function nearRoomLabel(hit: { blockIndex: number; roomId: string }, clientX: number, clientY: number): boolean {
    const it = shown.find((x) => x.blockIndex === hit.blockIndex);
    const part = it ? partOfRoom(partsOf(hit.blockIndex) ?? [], hit.roomId) : null;
    const poly = it && part ? dtoRoomOf(it.variant, part, hit.roomId)?.room.polygon : null;
    const p = toPlan(clientX, clientY);
    if (!poly?.length || !p) return false;
    let a = 0, cx = 0, cy = 0;
    for (let i = 0; i < poly.length; i++) {
      const q = poly[i]!, r = poly[(i + 1) % poly.length]!;
      const k = q.x * r.y - r.x * q.y;
      a += k; cx += (q.x + r.x) * k; cy += (q.y + r.y) * k;
    }
    if (Math.abs(a) < 1e-9) return false;
    const [X, Y] = rot(cx / (3 * a), cy / (3 * a));
    return Math.hypot(p.x - X, p.y - Y) <= 34 * px;
  }
  /** warum es für den Raum kein Ziel gibt */
  const roomMoveReasonText = (plan: RoomMoveCandidates): string =>
    plan.reason === 'nounit' ? t('The room is not part of an apartment.')
    : plan.reason === 'nograph' ? t(DRAW_REASON_TEXT.locked)
    : plan.reason === 'entrance' ? t('The room with the apartment entrance stays in place; no other room fits for a swap.')
    : plan.reason === 'blocked' ? t('Its area cannot go to the neighbouring room – other rooms are reached through it.')
    : t('No other place in the apartment fits this room.');
  /** Ziehen beginnen: Raum wählen, Ziele rechnen; ohne Ziel nur der Grund in der Statuszeile */
  function startRoomDrag(blockIndex: number, roomId: string, x?: number, y?: number): boolean {
    const item = detailed.find((x) => x.blockIndex === blockIndex);
    if (!building || !item) return false;
    planEditor.begin(building.id, blockIndex, item.variant);
    const part = partOfRoom(partsOf(blockIndex) ?? [], roomId);
    const units = shown.find((x) => x.blockIndex === blockIndex)?.variant.units;
    if (!part || !units) return false;
    planEditor.selection = { key: planEditKey(building.id, blockIndex), kind: 'room', id: roomId };
    editBlock = blockIndex;
    const base = baseOf(blockIndex);
    if (!base) return false;
    const plan = roomDragPlan(base, planEditor.entry(building.id, blockIndex)?.ops ?? [], part, units, roomId);
    // ohne vorab gerechnete Ziele trotzdem ziehen: über einem Raum der Wohnung wird beim Ziehen gerechnet (Tausch mit Fläche,
    // Verbreitern – roomDragWiden); nur ohne andere Räume in der Wohnung gibt es nichts zu tun
    const mates = part.rooms.some((r) => r.id !== roomId && r.unitId && r.unitId === part.rooms.find((x) => x.id === roomId)?.unitId);
    if (!plan.candidates.length && !mates) { noteRoom(roomMoveReasonText(plan)); return false; }
    const at0 = x !== undefined && y !== undefined ? modelPoint(part, x, y) : null;
    roomDrag = { blockIndex, part, units, plan, hover: null, at0, at: at0, widened: new Set() };
    dragging = true;
    return true;
  }
  function roomDragAt(clientX: number, clientY: number) {
    if (!roomDrag) return;
    const q = modelPoint(roomDrag.part, clientX, clientY);
    // Raum unter dem Zeiger ohne Lage: einmal rechnen, ob er sich dafür verbreitern lässt (Wand in einen Nachbarn)
    let plan = roomDrag.plan;
    const T = q ? roomAtModelPoint(roomDrag.part, roomDrag.units, q) : null;
    if (T && T !== plan.source && !roomDrag.widened.has(T) && !plan.candidates.some((c) => c.target === T)) {
      roomDrag.widened.add(T);
      const base = baseOf(roomDrag.blockIndex);
      const extra = base && building ? roomDragWiden(base, planEditor.entry(building.id, roomDrag.blockIndex)?.ops ?? [], roomDrag.part, roomDrag.units, plan, T) : [];
      if (extra.length) plan = { ...plan, candidates: [...plan.candidates, ...extra] };
    }
    const hover = q ? roomDragTarget(plan, roomDrag.part, roomDrag.units, q) : null;
    roomDrag = { ...roomDrag, plan, hover, at: q ?? roomDrag.at };
  }
  /** Tauschen bzw. Versetzen als ein Rückgängig-Schritt; danach ist der gezogene Raum an seiner neuen Stelle gewählt */
  function applyRoomCand(blockIndex: number, part: FpModel, units: FpUnit[], plan: RoomMoveCandidates, cand: RoomMoveCand) {
    const base = baseOf(blockIndex);
    if (!building || !base) return;
    const entry = planEditor.entry(building.id, blockIndex);
    const ids = new Map<string, string>();
    const idOf: NewId = (kind, k) => ids.get(`${kind}${k}`) ?? ids.set(`${kind}${k}`, newId(blockIndex, kind === 'wall' ? 'nw' : 'nf', `room:${plan.source}:${cand.target}:${kind}:${k}`)).get(`${kind}${k}`)!;
    const step = roomDragStep(base, entry?.ops ?? [], part, units, plan, cand, idOf);
    const ops = step.ops;
    if (!ops.length) return;
    editBlock = blockIndex;
    if (!planEditor.pushGroup(building.id, blockIndex, withAuto(blockIndex, ops), cand.kind === 'swap' ? 'roomswap' : 'roommove')) return;
    const now = partsOf(blockIndex) ?? [];
    const id = cand.kind === 'swap' ? cand.target : cand.walls.map((_, k) => `${idOf('wall', k)}.r`).find((x) => now.some((p) => p.rooms.some((r) => r.id === x)));
    planEditor.selection = id ? { key: planEditKey(building.id, blockIndex), kind: 'room', id } : null;
    const far = cand.notes.includes('shaft');
    const done = cand.kind === 'swap' ? (step.shafts ? t('Rooms swapped – the shaft moves with the bathroom on all floors.') : far ? t('Rooms swapped – the bathroom is now away from the existing pipes.') : t('Rooms swapped.')) : far ? t('Room moved – the bathroom is now away from the existing pipes.') : t('Room moved.');
    // Möbel ohne freien Platz im anderen Raum bleiben stehen (nie gelöscht)
    // Konfliktlage (Nutzerentscheidung 20.11.): ausgeführt, die Begründung in der Statuszeile, die Befunde wie üblich
    const why = conflictText(cand, part, units);
    if (why) noteRoom(t('Room moved – {why}. Please rearrange or remove the furniture.', { why }));
    else if (cand.notes.includes('small')) noteRoom(t('Room moved – {room} is now smaller than its minimum area.', { room: dtoRoomOf({ units }, part, cand.target)?.room.label ?? '' }));
    else noteRoom(step.left ? `${done} ${t('{n} pieces of furniture could not be taken along and remain at their old place.', { n: step.left })}` : done);
  }
  /** Auswahl in der Leiste (Tastatur): Tausch bzw. Lage nach Index in den Kandidaten des gewählten Raums */
  function pickRoomCand(value: string) {
    if (sel?.kind !== 'room') return;
    const c = sel.moves.candidates[Number(value)];
    if (c) applyRoomCand(sel.blockIndex, sel.part, sel.units, sel.moves, c);
  }
  /** Beschriftung eines Ziels in der Leiste */
  /** Möbel nach Art (Begründung einer Konfliktlage) */
  const FURNITURE_NAME: Record<string, string> = { 'bett-doppel': 'Double bed', 'bett-einzel': 'Single bed', kleiderschrank: 'Wardrobe', einbauschrank: 'Built-in cupboard', schreibtisch: 'Desk', esstisch: 'Dining table', stuhl: 'Chair', sofa: 'Sofa', sessel: 'Armchair', couchtisch: 'Coffee table', kuechenzeile: 'Kitchen run', kochinsel: 'Kitchen island', wc: 'WC', waschtisch: 'Washbasin', handwaschbecken: 'Hand basin', dusche: 'Shower', badewanne: 'Bathtub', waschmaschine: 'Washing machine' };
  const furnitureName = (type: string): string => t(FURNITURE_NAME[type] ?? 'Furniture');
  /** Begründung einer Konfliktlage: das erste Möbel (der schwerste Grund), weitere als Zahl */
  function conflictText(c: RoomMoveCand, part: FpModel, units: FpUnit[]): string | null {
    if (c.kind !== 'move' || !c.conflict?.length) return null;
    const x = c.conflict[0]!;
    const f = furnitureName(x.type), room = dtoRoomOf({ units }, part, c.target)?.room.label ?? '';
    const why = x.why === 'noroom' ? t('{f} no longer fits into {room}', { f, room })
      : x.why === 'door' ? t('{f} stands in front of the new door', { f })
      : x.why === 'wall' ? t('{f} reaches into the new wall', { f })
      : t('{f} lacks clearance', { f });
    return c.conflict.length > 1 ? `${why} (+${c.conflict.length - 1})` : why;
  }
  function roomCandText(c: RoomMoveCand, part: FpModel, units: FpUnit[]): string {
    const b0 = roomCandBase(c, part, units);
    const base = c.notes.includes('small') ? t('{text} (leaves {room} too small)', { text: b0, room: dtoRoomOf({ units }, part, c.target)?.room.label ?? '' }) : b0;
    const why = conflictText(c, part, units);
    return why ? t('{text} – with conflict: {why}', { text: base, why }) : base;
  }
  function roomCandBase(c: RoomMoveCand, part: FpModel, units: FpUnit[]): string {
    const room = dtoRoomOf({ units }, part, c.target)?.room.label ?? '';
    if (c.kind === 'swap') return c.notes.includes('shaft') ? t('{room} (away from the pipes)', { room }) : room;
    const area = formatNumber(c.area, 1);
    const next = c.next ? (dtoRoomOf({ units }, part, c.next)?.room.label ?? null) : null;
    if (next) return c.walls.length === 1 ? t('{room} · across the end next to {next}, {area} m²', { room, next, area }) : t('{room} · in the corner next to {next}, {area} m²', { room, next, area });
    return c.walls.length === 1 ? t('{room} · across the end, {area} m²', { room, area }) : t('{room} · in the corner, {area} m²', { room, area });
  }
  /** Vorschau beim Ziehen: Quelle, alle Lagen gestrichelt, das Ziel unter dem Zeiger hervorgehoben */
  const roomDragShapes = $derived.by((): RoomDragShape[] => {
    const d = roomDrag;
    if (!d) return [];
    const B = (p: FpModelPt) => fpModelToBuilding(d.part.frame, p);
    const roomOf = (id: string) => dtoRoomOf({ units: d.units }, d.part, id)?.room;
    const out: RoomDragShape[] = [];
    const src = roomOf(d.plan.source);
    if (src) out.push({ ring: src.polygon, kind: 'source', active: false });
    // der Raum am Zeiger (Rechteck bzw. Umriss der Quelle, um den Zeigerweg verschoben)
    if (src && d.at0 && d.at && Math.hypot(d.at[0] - d.at0[0], d.at[1] - d.at0[1]) > 0.05) {
      const a = B(d.at0), b = B(d.at), dx = b.x - a.x, dy = b.y - a.y;
      out.push({ ring: src.polygon.map((p) => ({ x: p.x + dx, y: p.y + dy })), kind: 'ghost', active: false });
    }
    for (const c of d.plan.candidates) {
      const active = d.hover === c;
      if (c.kind === 'move') { const why = conflictText(c, d.part, d.units); out.push({ ring: c.rect.map(B), kind: 'move', active, label: `${formatNumber(c.area, 1)} m²`, ...(why ? { conflict: why } : {}) }); }
      else if (active) { const r = roomOf(c.target); if (r) out.push({ ring: r.polygon, kind: 'swap', active, label: t('Swap with {room}', { room: r.label }) }); }
    }
    return out;
  });
  /** Grund, warum sich der Raum nicht löschen lässt */
  const roomRemovalText = (r: { reason: 'nounit' | 'noneighbor' }): string => (r.reason === 'nounit' ? t('The room is not part of an apartment.') : t('The room shares no removable wall with another room of the apartment.'));
  /** gewählte Wandlinie (beim Ziehen die gegriffene Kette: mit Alt nur das Stück) – hervorgehoben */
  const selectedLine = $derived.by(() => {
    void dragging; // `grab` ist kein Zustand: beim Ziehen neu lesen
    if (sel?.kind === 'wall' && multiIds(sel.blockIndex).length > 1) return new Set(multiIds(sel.blockIndex));
    // Räume bzw. Möbel der Mehrfachauswahl (DetailedPlanLayer hebt sie wie die gewählte hervor)
    if ((sel?.kind === 'room' || sel?.kind === 'furniture') && multiIds(sel.blockIndex, sel.kind).length > 1) return new Set(multiIds(sel.blockIndex, sel.kind));
    const c = grab?.kind === 'wall' ? grab.chain : sel?.kind === 'wall' ? sel.chain : null;
    return c?.line ? new Set(c.ids) : null;
  });
  /** Wand verschieben: mit der ganzen Wandlinie, wenn die Kette eine ist (planWall.ts wallChain `line`) */
  const wallMoveOp = (id: string, delta: number, chain: WallChain): PlanOp => ({ op: 'wall.move', id, delta, ...(chain.line ? { line: true } : {}) });
  /** Wand über eine kurze Querwand mit Tür hinaus geschoben (wallCollapses): Tür gedreht in die Wand setzen oder löschen (Nutzer 9.12.2026) */
  let collapseMode = $state<'rotate' | 'remove'>('rotate');
  /** Kernwand gewählt: ganzes Treppenhaus verschieben (Nutzer 27.11.2026, Operation core.move) statt nur der Wand */
  let coreMode = $state(false);
  const coreOn = () => coreMode && sel?.kind === 'wall' && sel.wall.kind === 'kern';
  function addDoorSel() {
    if (sel?.kind !== 'wall' || sel.doorT === null || !building) return;
    const id = newId(sel.blockIndex, 'nd', `door:${sel.id}`);
    pushOp(sel.blockIndex, { op: 'door.add', id, wallId: sel.id, t: sel.doorT });
    planEditor.selection = { key: planEditKey(building.id, sel.blockIndex), kind: 'door', id };
  }
  function removeDoorSel() {
    if (sel?.kind !== 'door' || sel.d.kind !== 'innen') return;
    pushOp(sel.blockIndex, { op: 'door.remove', id: sel.d.id });
    planEditor.selection = null;
  }
  // ---- Fenster und Türen (planOpening.ts) ----
  function setDoorWidth(value: string) {
    const w = Number(value);
    if (sel?.kind !== 'door' || !Number.isFinite(w) || Math.abs(w - sel.d.width) < 1e-6) return;
    pushOp(sel.blockIndex, { op: 'door.set', id: sel.d.id, width: w });
  }
  function toggleSliding() {
    if (sel?.kind !== 'door' || sel.d.kind !== 'innen') return;
    pushOp(sel.blockIndex, { op: 'door.set', id: sel.d.id, swing: sel.d.swing === 'sliding' ? 'in' : 'sliding' });
  }
  /** Fensterbreite: zwei Stellen, Okta-Breiten mit drei (1,01 / 1,135 m) */
  const fmtW = (w: number): string => formatNumber(w, Math.abs(w * 100 - Math.round(w * 100)) < 1e-6 ? 2 : 3);
  /** Hinweis an der Breiteneingabe, wenn sie auf eine Okta-Breite gerundet wurde */
  let widthNote = $state<{ id: string; text: string } | null>(null);
  /**
   * neue Fensterbreite (Okta-Rohbaubreite wie im Generator); die Mitte bleibt bzw. rückt auf die nächste Lage nach der Regel
   * (Achsraster, Pfeiler); rückte sie dafür weiter als eine Achse, nur so wenig wie nötig (wie bisher)
   */
  function resizeWindowTo(width: number): void {
    if (sel?.kind !== 'window' || Math.abs(width - sel.f.width) < 1e-6) return;
    let t = snapWindowT(sel.part, sel.f, sel.f.t, width);
    if (t === null || Math.abs(t - sel.f.t) > WINDOW_AXIS_M + 1e-6) t = clampWindowT(sel.part, sel.f, sel.f.t, width);
    if (t !== null) pushOp(sel.blockIndex, { op: 'window.resize', id: sel.f.id, width, t });
  }
  /** Maßeingabe der Breite: auf die nächste Okta-Breite, mit Hinweis, wenn gerundet */
  function setWindowWidth(value: string) {
    const v = Number(value.replace(',', '.'));
    if (sel?.kind !== 'window' || !Number.isFinite(v)) return;
    const width = snapWindowWidthOkta(v, windowWidthChoices(sel.f));
    widthNote = Math.abs(width - v) > 0.0005 ? { id: sel.f.id, text: t('Rounded to the window size {w} m', { w: fmtW(width) }) } : null;
    resizeWindowTo(width);
  }
  /** Schmaler/Breiter: nächste Okta-Breite in der Richtung (Altpläne: zuerst auf die nächste Okta-Breite) */
  const nextWindowWidth = (f: FpModelWindow, dir: 1 | -1): number | null => stepWindowWidthOkta(f.width, dir, windowWidthChoices(f));
  function stepWindowWidth(dir: 1 | -1) {
    if (sel?.kind !== 'window') return;
    const w = nextWindowWidth(sel.f, dir);
    widthNote = null;
    if (w !== null) resizeWindowTo(w);
  }
  function toggleFrenchDoor() {
    if (sel?.kind !== 'window' || sel.partner) return;
    pushOp(sel.blockIndex, { op: 'window.set', id: sel.f.id, frenchDoor: !sel.f.frenchDoor });
  }
  function setSill(value: string) {
    const v = Number(value.replace(',', '.'));
    if (sel?.kind !== 'window' || sel.partner || !Number.isFinite(v)) return;
    const sill = Math.round(Math.max(0, Math.min(sel.f.sill + sel.f.height - WINDOW_MIN_HEIGHT_M, v)) * 100) / 100;
    if (Math.abs(sill - sel.f.sill) >= 0.005) pushOp(sel.blockIndex, { op: 'window.set', id: sel.f.id, sill });
  }
  function removeWindowSel() {
    if (sel?.kind !== 'window' || sel.partner) return;
    pushOp(sel.blockIndex, { op: 'window.remove', id: sel.f.id });
    planEditor.selection = null;
  }
  /** Innenansicht des gewählten Raums rendern (Dok. 115 Stufe D): Raum, Geschosshöhe und Lage ans Render-Panel */
  // Als Muster speichern (Dok. 131 Stufe 3): die Wohnung des gewählten Raums, bearbeitete Fassung und berechneter Plan
  let patternDlg = $state<{ after: FpVariant; before: FpVariant | null; unitIndex: number; unitLabel: string } | null>(null);
  let patternOpen = $state(false);
  let patternAdmin = $state(false);
  function savePatternSel() {
    if (sel?.kind !== 'room' || sel.common || !building) return;
    const it = shown.find((x) => x.blockIndex === sel.blockIndex);
    const hit = it ? dtoRoomOf(it.variant, sel.part, sel.id) : null;
    const u = it && hit ? it.variant.units[hit.ui] : undefined;
    if (!it || !u) return;
    const base = baseOf(sel.blockIndex) ?? null;
    patternDlg = { after: it.variant, before: base && base !== it.variant ? base : null, unitIndex: u.index, unitLabel: `${t(u.unitType)} · ${formatNumber(u.woflvM2, 1)} m² · ${floorName(plan.floor)}` };
    patternOpen = true;
    void isAdminUser($user?.email).then((a) => (patternAdmin = a));
  }
  // Herkunft (Dok. 131 Stufe 4): die Wohnung des gewählten Raums stammt aus einem eigenen bzw. allgemeinen Bibliotheksmuster
  // (Ausgangsfassung units[].pattern); Bezeichnung aus der Grundrissbibliothek des Büros
  let patternNames = $state<Record<string, string> | null>(null);
  const selPattern = $derived.by((): { id: string; label: string } | null => {
    if (sel?.kind !== 'room' || sel.common) return null;
    const it = shown.find((x) => x.blockIndex === sel.blockIndex);
    const hit = it ? dtoRoomOf(it.variant, sel.part, sel.id) : null;
    const u = it && hit ? it.variant.units[hit.ui] : undefined;
    if (!it || !u) return null;
    const id = (baseOf(sel.blockIndex) ?? it.variant).units.find((x) => x.index === u.index)?.pattern ?? u.pattern;
    return id ? { id, label: patternNames?.[id] ?? id } : null;
  });
  $effect(() => {
    if (!selPattern || patternNames) return;
    patternNames = {};
    unitPatternApi
      .list()
      .then((r) => (patternNames = Object.fromEntries([...r.patterns, ...(r.general ?? [])].map((p) => [p.id, p.label]))))
      .catch(() => {});
  });
  function renderInteriorSel() {
    if (sel?.kind !== 'room' || sel.common || !building || plan.floor < 0) return;
    const bi = srcBlock(sel.blockIndex);
    const blocks = ((building as any).detailing?.blocks ?? []) as Parameters<typeof blockFloors>[0][];
    const bl = blocks[Math.max(0, bi)] ?? blocks[0];
    const fl = (bl ? blockFloors(bl) : [])[plan.floor] ?? { z: plan.floor * 3, h: 3 };
    ws.interior = {
      buildingId: building.id,
      title: `${sel.room.label} · ${formatNumber(sel.room.areaM2, 1)} m² · ${floorName(plan.floor)}`,
      roomType: sel.room.type,
      roomLabel: sel.room.label,
      areaM2: sel.room.areaM2,
      part: sel.part,
      roomId: sel.id,
      floorY: fl.z,
      storeyH: fl.h,
      floorIndex: plan.floor,
      transformation: { position: { x: building.transformation.position.x, y: building.transformation.position.y }, rotation: building.transformation.rotation },
      blockIndex: sel.blockIndex
    };
    ws.interiorView = 0;
    ws.renderRequest++;
  }
  function addWindowSel() {
    if (sel?.kind !== 'room' || !sel.windowSpot || !building) return;
    const id = newId(sel.blockIndex, 'nfw', `window:${sel.id}`);
    pushOp(sel.blockIndex, { op: 'window.add', id, wallId: sel.windowSpot.wallId, t: sel.windowSpot.t, width: sel.windowSpot.width });
    planEditor.selection = { key: planEditKey(building.id, sel.blockIndex), kind: 'window', id };
  }
  /** feiner Schritt der Pfeiltasten mit Umschalt (E1) */
  const NUDGE_FINE_M = 0.01;
  /** Pfeiltasten: gewählte Wand um ein Raster (62,5 mm; Shift fein: 1 cm, E1) senkrecht zu ihr verschieben, in Richtung der Taste auf dem Blatt */
  function nudgeWall(key: string, fine: boolean): boolean {
    if (sel?.kind !== 'wall' || !sel.chain) return false;
    const vx = key === 'ArrowLeft' ? -1 : key === 'ArrowRight' ? 1 : 0, vy = key === 'ArrowUp' ? -1 : key === 'ArrowDown' ? 1 : 0;
    const w = sel.wall, n = sel.chain.n;
    const m: FpModelPt = [(w.a[0] + w.b[0]) / 2, (w.a[1] + w.b[1]) / 2];
    const b0 = fpModelToBuilding(sel.part.frame, m), b1 = fpModelToBuilding(sel.part.frame, [m[0] + n[0], m[1] + n[1]]);
    const s0 = rot(b0.x, b0.y), s1 = rot(b1.x, b1.y);
    const l = Math.hypot(s1[0] - s0[0], s1[1] - s0[1]) || 1;
    const dot = ((s1[0] - s0[0]) * vx + (s1[1] - s0[1]) * vy) / l;
    // Taste längs der Wand: nichts zu tun (das Blatt verschiebt sich dann wie sonst)
    if (Math.abs(dot) < 0.35) return false;
    if (coreOn()) {
      pushOp(sel.blockIndex, { op: 'core.move', id: sel.id, delta: Math.sign(dot) * (fine ? NUDGE_FINE_M : WALL_GRID_M) });
      return true;
    }
    const [lo, hi] = wallMoveRange(sel.part, sel.chain);
    const delta = Math.round(Math.max(lo, Math.min(hi, Math.sign(dot) * (fine ? NUDGE_FINE_M : WALL_GRID_M))) * 10000) / 10000;
    if (Math.abs(delta) >= 0.0005) pushOp(sel.blockIndex, wallMoveOp(sel.id, delta, sel.chain));
    return true;
  }
  /**
   * Pfeiltasten für Möbel (frei, dann gefangen wie beim Ziehen), Türen und Fenster (längs ihrer Wand): ein Raster (62,5 mm), mit
   * Umschalt fein (1 cm) (E1). Die Richtung ist die Bildschirmrichtung der Taste, umgerechnet in den Modellrahmen.
   */
  function nudgeSel(key: string, fine: boolean): boolean {
    if (!sel || (sel.kind !== 'furniture' && sel.kind !== 'door' && sel.kind !== 'window')) return false;
    const vx = key === 'ArrowLeft' ? -1 : key === 'ArrowRight' ? 1 : 0, vy = key === 'ArrowUp' ? -1 : key === 'ArrowDown' ? 1 : 0;
    const frame = sel.part.frame;
    // Bildschirmrichtung je Modellachse: Bild von (0,0)→(1,0) und (0,0)→(0,1)
    const scr = (p: FpModelPt) => { const b = fpModelToBuilding(frame, p); return rot(b.x, b.y); };
    const o = scr([0, 0]), ex = scr([1, 0]), ey = scr([0, 1]);
    const ax: FpModelPt = [ex[0] - o[0], ex[1] - o[1]], ay: FpModelPt = [ey[0] - o[0], ey[1] - o[1]];
    // Modellvektor, dessen Bild in Tastenrichtung zeigt (2×2 invertieren)
    const det = ax[0] * ay[1] - ay[0] * ax[1];
    if (Math.abs(det) < 1e-9) return false;
    let mx = (vx * ay[1] - ay[0] * vy) / det, my = (ax[0] * vy - vx * ax[1]) / det;
    const ml = Math.hypot(mx, my) || 1;
    const step = fine ? NUDGE_FINE_M : WALL_GRID_M;
    mx = (mx / ml) * step; my = (my / ml) * step;
    if (sel.kind === 'furniture') {
      const back = furnitureBack(sel.part, sel.f);
      if (!back) return true;
      const pl = placeFurniture(sel.part, sel.f, [back[0] + mx, back[1] + my], sel.f.rotation, { rooms: roomPolys(sel.blockIndex) });
      pushOp(sel.blockIndex, { op: 'furniture.move', id: sel.f.id, t: pl.t, offset: pl.offset, rotation: pl.rotation, refWallId: pl.refWallId });
      return true;
    }
    const wallId = sel.kind === 'door' ? sel.d.wallId : sel.f.wallId;
    const w = sel.part.walls.find((x) => x.id === wallId);
    if (!w) return true;
    const len = Math.hypot(w.b[0] - w.a[0], w.b[1] - w.a[1]) || 1;
    const along = (mx * (w.b[0] - w.a[0]) + my * (w.b[1] - w.a[1])) / len;
    // Taste quer zur Wand: nichts zu tun
    if (Math.abs(along) < step * 0.35) return true;
    const dt = Math.sign(along) * step;
    if (sel.kind === 'door') {
      const t = clampDoorDrag(sel.part, sel.d, sel.d.t + dt);
      if (Math.abs(t - sel.d.t) >= 0.0005) pushOp(sel.blockIndex, { op: 'door.move', id: sel.d.id, t });
    } else {
      // Fenster: zur nächsten Linie des untergeordneten Fassadenrasters der Seite (Umschalt: Feinraster 0,125 m)
      const spec = building ? rasterSpecFor(building.properties?.facadeDesign as FacadeDesign | undefined, building.transformation.rotation ?? 0, sel.part, sel.f.wallId) : null;
      const t = (!fine && spec ? stepWindowRaster(sel.part, sel.f, along > 0 ? 1 : -1, spec) : null) ?? stepWindowT(sel.part, sel.f, along > 0 ? 1 : -1, fine);
      if (t !== null && Math.abs(t - sel.f.t) >= 0.0005) pushOp(sel.blockIndex, { op: 'window.move', id: sel.f.id, t });
    }
    return true;
  }
  /** Werkzeug „Wand einfügen“: Raum, Richtung (Grad im Modellrahmen), mit Tür; die Wand folgt dem Zeiger, ein Klick setzt sie */
  let tool = $state<{ blockIndex: number; roomId: string; angle: number; door: boolean; id: string } | null>(null);
  let lastToolPoint: { x: number; y: number } | null = null;
  function startWallTool() {
    if (sel?.kind !== 'room') return;
    // quer zur längsten Raumkante: der Raum wird in seiner Länge geteilt
    const frame = sel.part.frame;
    const L = sel.room.polygon.map((p) => toLocal(frame, p));
    let best = 0, deg = 0;
    for (let i = 0; i < L.length; i++) {
      const a = L[i]!, b = L[(i + 1) % L.length]!;
      const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
      if (len > best) { best = len; deg = (Math.atan2(b[1] - a[1], b[0] - a[0]) * 180) / Math.PI; }
    }
    lastToolPoint = null;
    tool = { blockIndex: sel.blockIndex, roomId: sel.id, angle: Math.round(((((deg + 90) % 180) + 180) % 180) * 1000) / 1000, door: true, id: newId(sel.blockIndex, 'nw', `wall:${sel.id}`) };
  }
  function cancelTool() {
    if (tool && building) planEditor.setPreview(building.id, tool.blockIndex, null);
    tool = null;
    snapFb = null;
    dim = null;
  }
  function turnTool() {
    if (!tool) return;
    tool = { ...tool, angle: (tool.angle + 90) % 180 };
    if (lastToolPoint) toolAt(lastToolPoint.x, lastToolPoint.y);
  }
  function setToolDoor(door: boolean) {
    if (!tool) return;
    tool = { ...tool, door };
    if (lastToolPoint) toolAt(lastToolPoint.x, lastToolPoint.y);
  }
  /** Wand-Operation an der Zeigerstelle (gefangen) oder null, wenn sie dort nicht passt */
  function toolOp(clientX: number, clientY: number, mods: { shiftKey: boolean; altKey: boolean } = { shiftKey: false, altKey: false }): PlanOp | null {
    const tl = tool;
    if (!tl || !building) return null;
    // ohne Vorschau rechnen: sonst steht die einzufügende Wand schon im Modell und der Raum lässt sich nicht mehr teilen
    // (Browsertest 17.11.: der Klick setzte nichts)
    planEditor.setPreview(building.id, tl.blockIndex, null);
    const parts = partsOf(tl.blockIndex);
    const part = parts ? partOfRoom(parts, tl.roomId) : undefined;
    const it = shown.find((x) => x.blockIndex === tl.blockIndex);
    const q = part ? modelPoint(part, clientX, clientY) : null;
    if (!part || !it || !q) return null;
    // E1: Achse bzw. Flächen der neuen Wand gefangen (Endpunkte, Mitten, Fluchten, sonst Raster ab der näheren Raumkante)
    const r = snapWallInsertDrag({ part, units: it.variant.units, roomId: tl.roomId, angle: tl.angle, geom: toolGeom(tl.blockIndex, part, it.variant) }, q, snapOpts(part, mods));
    toolSnap = { part, r: r.snap };
    const p = r.p;
    if (!p) return null;
    const spec = { id: tl.id, roomId: tl.roomId, p, angle: tl.angle, door: tl.door };
    return canAddWall(part, it.variant.units, spec) ? { op: 'wall.add', ...spec } : null;
  }
  function toolAt(clientX: number, clientY: number, mods?: { shiftKey: boolean; altKey: boolean }) {
    if (!tool || !building) return;
    lastToolPoint = { x: clientX, y: clientY };
    toolSnap = null;
    planEditor.setPreview(building.id, tool.blockIndex, toolOp(clientX, clientY, mods));
    const ts = toolSnap as { part: FpModel; r: SnapResult } | null;
    showSnap(ts?.part ?? null, ts?.r ?? null);
  }
  /** Fang beim Wandeinfügen: Geometrie je Abschnitt und Stand einmal (der Zeiger bewegt sich oft) */
  let toolGeomCache: { key: string; variant: FpVariant; geom: SnapGeom } | null = null;
  let toolSnap: { part: FpModel; r: SnapResult } | null = null;
  function toolGeom(blockIndex: number, part: FpModel, variant: FpVariant): SnapGeom {
    const key = `${blockIndex}`;
    if (toolGeomCache?.key === key && toolGeomCache.variant === variant) return toolGeomCache.geom;
    const geom = snapGeometry(part, variant.units);
    toolGeomCache = { key, variant, geom };
    return geom;
  }
  function toolPlace(clientX: number, clientY: number, mods?: { shiftKey: boolean; altKey: boolean }) {
    const tl = tool;
    if (!tl || !building) return;
    snapFb = null;
    const op = toolOp(clientX, clientY, mods);
    if (!op || op.op !== 'wall.add') return;
    tool = null;
    pushOp(tl.blockIndex, op);
    // der neue Raum ist gewählt: Typ und Name gleich anpassen
    planEditor.selection = { key: planEditKey(building.id, tl.blockIndex), kind: 'room', id: `${op.id}.r` };
  }
  /** zuletzt angeklickte Stelle auf einer Wand (dort entsteht eine neue Tür) bzw. in einem Raum (dort entstehen neue Möbel) */
  let lastPick: { id: string; t: number } | null = null;
  let lastRoomPoint: { roomId: string; q: FpModelPt } | null = null;
  function addFurniture(key: string) {
    const e = FURNITURE_CATALOG.find((x) => x.key === key);
    if (sel?.kind !== 'room' || !e || !building) return;
    const roomId = sel.id;
    const c = lastRoomPoint?.roomId === roomId ? lastRoomPoint.q : (sel.part.rooms.find((r) => r.id === roomId)?.at ?? null);
    const pl = c ? addPlacement(sel.part, sel.room.polygon, c, e.w, e.d, e.type) : null;
    if (!pl) return;
    const id = newId(sel.blockIndex, 'nf', `furniture:${e.key}:${roomId}`);
    pushOp(sel.blockIndex, { op: 'furniture.add', id, type: e.type, w: e.w, d: e.d, t: pl.t, offset: pl.offset, rotation: pl.rotation, refWallId: pl.refWallId });
    planEditor.selection = { key: planEditKey(building.id, sel.blockIndex), kind: 'furniture', id };
  }
  function swapFurniture(key: string) {
    const e = FURNITURE_CATALOG.find((x) => x.key === key);
    if (sel?.kind !== 'furniture' || !e) return;
    // längere Küchenzeile, die an ihrer Wand nicht Platz hat: knickt in die Ecke ab (planKitchenFold.ts)
    const back = e.type === 'kuechenzeile' && sel.f.type === 'kuechenzeile' && e.w > sel.f.w ? furnitureBack(sel.part, sel.f) : null;
    if (back && building) {
      const bi = sel.blockIndex, fid = sel.f.id;
      const fold = foldKitchen(sel.part, { ...sel.f, w: e.w, d: e.d }, back, sel.f.rotation, { rooms: roomPolys(bi), newId: (k) => newId(bi, 'm', `fold:${fid}:${k}`) });
      if (fold) { editBlock = bi; planEditor.pushGroup(building.id, bi, fold.ops); return; }
    }
    const pl = swapPlacement(sel.part, sel.f, e.w, e.d);
    if (pl) pushOp(sel.blockIndex, { op: 'furniture.swap', id: sel.f.id, type: e.type, w: e.w, d: e.d, t: pl.t, offset: pl.offset, rotation: pl.rotation, refWallId: pl.refWallId });
  }
  /** Küchenform wählen (Nutzer 13.12.2026): Zeile, L- oder U-Küche; Hinweis, wenn in keiner Ecke ein Schenkel Platz hat */
  let shapeNote = $state<{ id: string; text: string } | null>(null);
  function setKitchenShape(v: string) {
    if (sel?.kind !== 'furniture' || !building || (v !== 'I' && v !== 'L' && v !== 'U')) return;
    const bi = sel.blockIndex, fid = sel.f.id;
    const ops = kitchenShapeOps(sel.part, sel.f, v as KitchenShape, { rooms: roomPolys(bi), newId: (k) => newId(bi, 'm', `shape:${fid}:${v}:${k}`) });
    if (!ops) { shapeNote = { id: fid, text: t('No free corner for this kitchen shape.') }; return; }
    shapeNote = null;
    editBlock = bi;
    planEditor.pushGroup(building.id, bi, ops);
  }
  const entryName = (e: CatalogEntry) => t(e.name, e.values ? Object.fromEntries(Object.entries(e.values).map(([k, v]) => [k, String(v)])) : undefined);

  /** Maßeingabe: neue lichte Tiefe des Raums links (+1) bzw. rechts (−1) der Wand → Versatz (ohne Raster, begrenzt) */
  function setDepth(side: 1 | -1, value: string) {
    if (sel?.kind !== 'wall' || !sel.chain) return;
    const now = side === 1 ? sel.left : sel.right;
    const v = Number(value.replace(',', '.'));
    if (!now || !Number.isFinite(v)) return;
    // links tiefer = Wand wandert nach rechts (gegen die Normale)
    const raw = -side * (v - now.depth);
    if (coreOn()) {
      const d = Math.round(raw * 1000) / 1000;
      if (Math.abs(d) >= 0.0005) pushOp(sel.blockIndex, { op: 'core.move', id: sel.id, delta: d });
      return;
    }
    const [lo, hi] = wallMoveRange(sel.part, sel.chain);
    const delta = Math.round(Math.max(lo, Math.min(hi, raw)) * 1000) / 1000;
    if (Math.abs(delta) >= 0.0005) pushOp(sel.blockIndex, wallMoveOp(sel.id, delta, sel.chain));
  }
  /** Verwerfen fragt im App-Dialog nach (kein nativer confirm: im eingebetteten Browser unsichtbar, sieht fremd aus) */
  let confirmReset = $state(false);
  function resetEdits() {
    if (!building || activeBlock === null) return;
    confirmReset = true;
  }
  async function doReset() {
    confirmReset = false;
    if (!building || activeBlock === null) return;
    await planEditor.reset(building.id, activeBlock);
  }

  /** Wohnungsumrisse aus dem Baukörper – allein als Vorschau (Nutzer 11.11.2026: keine Raumzonierung), unter einem
   *  Ergebnis als Hintergrund für Abschnitte, die noch nichts haben */
  const zoned = $derived.by(() => {
    if (!fp) return [];
    const done = new Set(detailed.map((x) => srcBlock(x.blockIndex)));
    // Abschnitte mit Grundriss ohne Umriss-Unterlage (sonst schiene sie durch Tür- und Fensteröffnungen)
    return fp.units.filter((u) => !done.has(u.blockIndex)).map((u) => ({ u, s: null as ReturnType<typeof roomSchema> | null }));
  });
  /** Farbsaum der Fassaden nach Lärm bzw. Besonnung (Panel „Umwelt“), gebäude-lokal wie der Umriss */
  // Farbsaum als Vierecke mit Gehrung (Nutzer 04.12.2026: Ecken ohne Ausbisse): Kontur 0,15–1,65 m, Farbe 0,3–1,5 m vor der Fassade
  const envBands = $derived(building ? facadeBandQuads(building, environmentData.of(building), environmentData.bandMode, 0.3, 1.5) : []);
  const envEdges = $derived(building ? facadeBandQuads(building, environmentData.of(building), environmentData.bandMode, 0.15, 1.65) : []);
  /** Legende der farbigen Fassadenränder (02.12.2026): vorher nur per Maus-Hinweis an der Linie erklärt */
  const envLegend = $derived(envBands.length ? bandLegend(environmentData.bandMode) : null);
  const hasNoFit = $derived(houses.some((h) => (h.fp?.units ?? []).some((u) => u.fit && !u.fit.ok)) || (selfMain && (fp?.units ?? []).some((u) => u.fit && !u.fit.ok)));
  const legendTypesRaw = $derived([...new Set([...houses.flatMap((h) => (h.det.length ? h.det.flatMap((x) => x.variant.units.filter((u) => !u.name).map((u) => ZI_TO_UNIT[u.unitType])) : (h.fp?.units ?? []).map((u) => u.type))), ...(!selfMain ? [] : detailed.length ? detailed.flatMap((x) => x.variant.units.filter((u) => !u.name).map((u) => ZI_TO_UNIT[u.unitType])) : (fp?.units ?? []).map((u) => u.type))])]);

  /** Legende nach Zimmerzahl geordnet (nicht in Auftrittsreihenfolge) */
  const legendTypes = $derived([...legendTypesRaw].sort((a, b) => unitRooms(a) - unitRooms(b)));

  // plan rotated north-up: an outline edge runs horizontally, north at most 45° off up (planOrientation.ts)
  /** zoom factor of the sheet (1 = whole plan) */
  let zoom = $state(1);

  // gemeinsamer Rahmen aller Geschosse und des UG (sheetFrame.ts): das Gebäude bleibt beim Geschosswechsel an seiner Stelle
  const frame = $derived(building ? sheetFrame(building, ws.objects) : null);
  // Blattwinkel in Gebäudeachsen: gemeinsame Drehung minus Hausdrehung
  const ang = $derived(building ? theta - rotationToRad(building.transformation.rotation) : 0);
  const rot = (x: number, y: number): [number, number] => {
    const c = Math.cos(-ang), s = Math.sin(-ang);
    return [x * c - y * s, -(x * s + y * c)];
  };
  /** Blatt → gebäudelokal (Umkehrung von rot) */
  const unrot = (X: number, Y: number): { x: number; y: number } => {
    const c = Math.cos(-ang), s = Math.sin(-ang);
    return { x: X * c - Y * s, y: -X * s - Y * c };
  };
  const d = (r: Ring) => r.map(([x, y], i) => { const [X, Y] = rot(x, y); return `${i ? 'L' : 'M'}${X.toFixed(3)} ${Y.toFixed(3)}`; }).join(' ') + 'Z';
  /** Grundfläche einer Wohnung exakt wie im 3D-Modell (Dreiecke der Unterseite, ein Pfad) */
  const tp = (tris: [number, number][][]) => tris.map((tr) => d(tr)).join(' ');
  const rp = (rings: Ring[]) => rings.map((r) => d(r)).join(' ');
  /**
   * Rechen-Animation (Nutzer 23.11.2026: „soll nach Rechnen aussehen, nicht den Grundriss überblenden“): in jeder Wohnung, deren
   * Abschnitt noch keinen Zwischenstand hat, ziehen sich nacheinander Probewände längs und quer zur Wohnung, halten kurz und
   * verblassen – wie ein Löser, der Teilungen ausprobiert. Lage je Wohnung fest (aus dem Schlüssel), Takt versetzt.
   */
  type TrialLine = { x1: number; y1: number; x2: number; y2: number; len: number; delay: number };
  /** Probewände einer Wohnung im Blatt (tf: gebäudelokal → Blatt) – Einzelhaus wie Übersicht „Alle Häuser“ */
  function trialLines(r: Ring, key: string, ui: number, tf: Tf): TrialLine[] {
    if (r.length < 3) return [];
    const hash = (str: string, i: number) => {
      let h = 2166136261 ^ i;
      for (let k = 0; k < str.length; k++) h = Math.imul(h ^ str.charCodeAt(k), 16777619);
      return ((h >>> 0) % 1000) / 1000;
    };
    // Richtung der Wohnung: längste Kante
    let ex = 1, ey = 0, best = 0;
    for (let i = 0; i < r.length; i++) {
      const [ax, ay] = r[i]!, [bx, by] = r[(i + 1) % r.length]!;
      const l = Math.hypot(bx - ax, by - ay);
      if (l > best) { best = l; ex = (bx - ax) / l; ey = (by - ay) / l; }
    }
    const nx = -ey, ny = ex;
    let e0 = Infinity, e1 = -Infinity, n0 = Infinity, n1 = -Infinity;
    for (const [x, y] of r) {
      const pe = x * ex + y * ey, pn = x * nx + y * ny;
      e0 = Math.min(e0, pe); e1 = Math.max(e1, pe); n0 = Math.min(n0, pn); n1 = Math.max(n1, pn);
    }
    const lines: TrialLine[] = [];
    for (let i = 0; i < 5; i++) {
      const f = 0.22 + 0.56 * hash(key, i);
      const across = i % 2 === 0;
      // quer: Linie bei e = const über die ganze Tiefe; längs: bei n = const über die ganze Länge (Clip schneidet auf die Wohnung)
      const [pa, pb] = across
        ? [[e0 + f * (e1 - e0), n0 - 1], [e0 + f * (e1 - e0), n1 + 1]]
        : [[e0 - 1, n0 + f * (n1 - n0)], [e1 + 1, n0 + f * (n1 - n0)]];
      const A = tf(pa[0]! * ex + pa[1]! * nx, pa[0]! * ey + pa[1]! * ny);
      const B = tf(pb[0]! * ex + pb[1]! * nx, pb[0]! * ey + pb[1]! * ny);
      lines.push({ x1: A[0], y1: A[1], x2: B[0], y2: B[1], len: Math.hypot(B[0] - A[0], B[1] - A[1]), delay: ((ui * 0.37 + i * 0.62) % 3.1) });
    }
    return lines;
  }
  const trials = $derived.by(() => {
    const out = new Map<string, TrialLine[]>();
    if (!calculating || !fp) return out;
    zoned.forEach(({ u }, ui) => { const ls = trialLines(u.ring, u.key, ui, rot); if (ls.length) out.set(u.key, ls); });
    return out;
  });
  const clipId = `plan-clip-${Math.random().toString(36).slice(2, 8)}`;
  const centroid = (r: Ring): [number, number] => {
    let a = 0, cx = 0, cy = 0;
    for (let i = 0; i < r.length; i++) {
      const [x0, y0] = r[i];
      const [x1, y1] = r[(i + 1) % r.length];
      const f = x0 * y1 - x1 * y0;
      a += f;
      cx += (x0 + x1) * f;
      cy += (y0 + y1) * f;
    }
    return a ? rot(cx / (3 * a), cy / (3 * a)) : rot(r[0][0], r[0][1]);
  };
  const box = $derived.by(() => {
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    // derselbe Ausschnitt in allen Geschossen samt EG und UG (sheetFrame.ts overviewFrameRings, Nutzer 09.12.2026); im Einzelhaus
    // mit den übrigen Häusern (gemeinsame Arbeitsfläche, Nutzer 11.12.2026)
    for (const r of overviewFrameRings(otherHouses, ws.objects))
      for (const [x, y] of r) {
        const [X, Y] = toSheet(x, y);
        minX = Math.min(minX, X); minY = Math.min(minY, Y); maxX = Math.max(maxX, X); maxY = Math.max(maxY, Y);
      }
    if (!selfMain) return { minX, minY, maxX, maxY };
    const own = ownBox;
    return { minX: Math.min(minX, own.minX), minY: Math.min(minY, own.minY), maxX: Math.max(maxX, own.maxX), maxY: Math.max(maxY, own.maxY) };
  });
  /** Rahmen des gewählten Hauses auf dem Blatt (Ausschnitt beim Öffnen) */
  const ownBox = $derived.by(() => {
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    for (const r of [...(frame?.rings ?? []), ...(fp?.outline ?? []), ...(fp?.units.map((u) => u.ring) ?? []), ...(fp?.cores ?? [])])
      for (const [x, y] of r) {
        const [X, Y] = rot(x, y);
        minX = Math.min(minX, X); minY = Math.min(minY, Y); maxX = Math.max(maxX, X); maxY = Math.max(maxY, Y);
      }
    return { minX, minY, maxX, maxY };
  });
  /** full sheet: plan plus margin and room for the scale bar */
  const base = $derived.by(() => {
    if (!Number.isFinite(box.minX)) return { x: 0, y: 0, w: 10, h: 10 };
    const { minX, minY, maxX, maxY } = box;
    const pad = Math.max(maxX - minX, maxY - minY) * 0.05 + 1.5;
    return { x: minX - pad, y: minY - pad, w: maxX - minX + 2 * pad, h: maxY - minY + 2 * pad + 3 };
  });
  const baseVb = $derived(`${base.x} ${base.y} ${base.w} ${base.h}`);

  // ---- zoom and pan (view only; the export always takes the full sheet) ----
  /** engster Ausschnitt (m Blattbreite): CAD-Genauigkeit bis auf den Millimeter (Nutzer 14.12.2026: „nicht weit genug reinzoomen“; bei 20 cm misst 1 mm ~5 px);
   *  vorher fest 16-fach – bei einem 150-m-Blatt endete das bei ~9 m Bildbreite */
  const MIN_VIEW_M = 0.2;
  const MAX_ZOOM = $derived(Math.max(16, base.w / MIN_VIEW_M));
  /** top-left corner of the visible window in plan units (null = whole sheet) */
  let origin = $state<{ x: number; y: number } | null>(null);
  const win = $derived({ x: origin?.x ?? base.x, y: origin?.y ?? base.y, w: base.w / zoom, h: base.h / zoom });
  const vb = $derived(`${win.x} ${win.y} ${win.w} ${win.h}`);
  /** Blatt-Einheiten je Bildschirmpixel (Ringgriffe und Wertmarke des Auswahlrahmens bleiben gleich groß) */
  let canvasW = $state(0);
  let canvasH = $state(0);
  const px = $derived(canvasW > 40 && canvasH > 40 ? 1 / Math.min((canvasW - 36) / win.w, (canvasH - 36) / win.h) : win.w / 800);
  let dragging = $state(false);
  /** Bewegungsflächen (Dok. 58): gewähltes Möbel, beim Ziehen auch die Flächen benachbarter Möbel */
  const clearance = $derived(editing && sel?.kind === 'furniture' ? clearanceShapes(sel.part, sel.f.id, planEditor.clearanceMode, dragging) : []);

  function fit() {
    zoom = 1;
    origin = null;
  }
  // Ausschnitt wie im zuletzt gezeigten Geschoss (gleiches Blatt, auch EG und UG): kein Sprung beim Geschosswechsel (Nutzer
  // 08.12.2026); ein anderes Haus (oder die Übersicht) hat ein anderes Blatt und beginnt mit dem ganzen Plan
  $effect(() => {
    const k = baseVb;
    untrack(() => {
      if (sheetView.base === k) {
        zoom = sheetView.zoom;
        origin = sheetView.origin;
      } else fit();
    });
  });
  $effect(() => {
    if (!Number.isFinite(box.minX)) return;
    sheetView.base = baseVb;
    sheetView.zoom = zoom;
    sheetView.origin = origin;
  });

  /** screen point → plan units (respects the letterboxing of preserveAspectRatio) */
  /** gewählte Außenwand des UG auf einer Kante der Tiefgarage: verschiebbar über die Garage (garageOutline.ts) */
  const ugEdge = $derived.by(() => {
    if (!groundLv || !building || !ws || sel?.kind !== 'wall' || sel.wall.kind !== 'aussen') return null;
    const f = sel.part.frame, k = 1 / 100;
    const B = (p: readonly number[]) => ({ x: f.o.x + ((f.ox.x - f.o.x) * p[0]! + (f.oy.x - f.o.x) * p[1]!) * k, y: f.o.y + ((f.ox.y - f.o.y) * p[0]! + (f.oy.y - f.o.y) * p[1]!) * k });
    return garageEdgeAt(building, ws.objects, B(sel.wall.a), B(sel.wall.b), sel.wall.thickness / 2 + 0.1);
  });
  /**
   * Außenwand des UG ziehen (Nutzer 13.12.2026: „Die Außenwände im UG sollten sich anpassen lassen, damit auch im Nachhinein die Größe der
   * Tiefgarage und die Lage der Rampe verändert werden können“): Zug quer zur Wand, beim Loslassen auf 5 cm gerundet über die Garage
   */
  let ugDrag = $state<{ part: FpModel; wall: FpModelWall; p0: FpModelPt; n: [number, number]; delta: number; moved: boolean } | null>(null);
  function startUgDrag(part: FpModel, w: FpModelWall, p0: FpModelPt): void {
    const L = Math.hypot(w.b[0] - w.a[0], w.b[1] - w.a[1]) || 1;
    let n: [number, number] = [-(w.b[1] - w.a[1]) / L, (w.b[0] - w.a[0]) / L];
    // außen: die Seite ohne Raum (Mitte der Wand + Normale außerhalb des Achsrings der Außenwände)
    const ring = part.walls.filter((x) => /^w\d+$/.test(x.id)).map((x) => [x.a[0], x.a[1]] as [number, number]);
    const m: [number, number] = [(w.a[0] + w.b[0]) / 2 + n[0] * 0.5, (w.a[1] + w.b[1]) / 2 + n[1] * 0.5];
    let inside = false;
    for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) { const a = ring[i]!, b = ring[j]!; if (a[1] > m[1] !== b[1] > m[1] && m[0] < ((b[0] - a[0]) * (m[1] - a[1])) / (b[1] - a[1]) + a[0]) inside = !inside; }
    if (inside) n = [-n[0], -n[1]];
    ugDrag = { part, wall: w, p0, n, delta: 0, moved: false };
  }
  const ugDragLine = $derived.by(() => {
    const g = ugDrag;
    if (!g || !g.moved) return null;
    const B = (p: readonly [number, number]) => { const b = fpModelToBuilding(g.part.frame, [p[0], p[1]]); return rot(b.x, b.y); };
    const sh = (p: readonly number[]): [number, number] => [p[0]! + g.n[0] * g.delta, p[1]! + g.n[1] * g.delta];
    const a = B(sh(g.wall.a)), b = B(sh(g.wall.b));
    return { a, b, mid: [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2] as [number, number], text: `${g.delta >= 0 ? '+' : '−'}${formatLength(Math.abs(g.delta))} m` };
  });
  /** Außenwand des UG um `delta` m nach außen (negativ: innen); Stellplätze, Rampe und Räume rechnen neu (Bearbeitungen gehen mit) */
  function moveUgOuterWall(delta: number) {
    const e = ugEdge;
    if (!e || !building || !Number.isFinite(delta) || Math.abs(delta) < 0.005) return;
    const o = ws.objects.find((x) => x.id === e.parkingId) as ParkingObject | undefined;
    const poly = o ? movedGarageOutline(o, e.index, delta) : null;
    if (!o || !poly) { noteRoom(t('The outer wall cannot be moved that far.')); return; }
    ws.update(o.id, (x) => ({ ...x, footprint: { type: 'polygon', polygon: poly } }) as typeof x);
    planEditor.rampMoved(building.id);
  }
  /** Rampe aus dem UG-Editor (Welt) an der Garage speichern – mit Rückgängig */
  function commitRamp(parkingId: string, ramp: { x: number; y: number }[], bend: { x: number; y: number }[] | null = null) {
    ws.update(parkingId, (x) => {
      const q = x as ParkingObject;
      // Stellplatzordnung (Nutzer 13.12.2026: nach dem Verschieben „automatische Neuberechnung der Stellplätze und Stellplatzordnung“):
      // eine fest gewählte Aufstellung und der Hinweis der Generierung gelten für die alte Rampe – zurück auf „Automatisch“, die Engine
      // wählt die Aufstellung mit den meisten Plätzen für die neue Lage
      const { arrangement: _a, hint: _h, ...g } = q.properties.garage! as typeof q.properties.garage & { arrangement?: unknown; hint?: unknown };
      return { ...q, properties: { ...q.properties, garage: { ...g, ramp: rampToLocal(q, ramp), rampBend: bend ? rampToLocal(q, bend) : null } } } as typeof x;
    });
    if (building) planEditor.rampMoved(building.id);
  }
  function toPlan(clientX: number, clientY: number): { x: number; y: number } | null {
    const m = svgEl?.getScreenCTM();
    if (!m || !svgEl) return null;
    const p = new DOMPoint(clientX, clientY).matrixTransform(m.inverse());
    return { x: p.x, y: p.y };
  }
  function clampOrigin(o: { x: number; y: number }, k: number) {
    // keep at least a third of the sheet in view
    const w = base.w / k, h = base.h / k;
    return {
      x: Math.min(base.x + base.w - w / 3, Math.max(base.x - (2 * w) / 3, o.x)),
      y: Math.min(base.y + base.h - h / 3, Math.max(base.y - (2 * h) / 3, o.y))
    };
  }
  function zoomAt(factor: number, clientX?: number, clientY?: number) {
    const k = Math.min(MAX_ZOOM, Math.max(1, zoom * factor));
    if (k === zoom) return;
    if (k === 1) return fit();
    const r = svgEl?.getBoundingClientRect();
    const p = toPlan(clientX ?? (r ? r.left + r.width / 2 : 0), clientY ?? (r ? r.top + r.height / 2 : 0)) ?? { x: win.x + win.w / 2, y: win.y + win.h / 2 };
    const f = k / zoom;
    origin = clampOrigin({ x: p.x - (p.x - win.x) / f, y: p.y - (p.y - win.y) / f }, k);
    zoom = k;
  }
  /** wheel needs a non-passive listener to keep the page from scrolling */
  function wheelZoom(node: HTMLElement) {
    // Ereignisse eines Bilds zusammenfassen (Trackpad und Safari liefern mehrere je Bild; jedes einzeln rechnete das Blatt neu)
    let pend: { f: number; x: number; y: number } | null = null;
    let raf = 0;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      const step = e.deltaMode === 1 ? e.deltaY * 16 : e.deltaY;
      // pinch on a trackpad arrives as ctrl+wheel with small deltas
      const f = Math.exp(-step * (e.ctrlKey ? 0.01 : 0.0018));
      pend = { f: (pend?.f ?? 1) * f, x: e.clientX, y: e.clientY };
      if (!raf) raf = requestAnimationFrame(() => { raf = 0; const p = pend; pend = null; if (p) zoomAt(p.f, p.x, p.y); });
    };
    node.addEventListener('wheel', onWheel, { passive: false });
    return { destroy: () => { node.removeEventListener('wheel', onWheel); if (raf) cancelAnimationFrame(raf); } };
  }
  // ---- Bearbeiten: Bauteil greifen und ziehen ----
  // E1: je Ziehvorgang die Kandidatengeometrie des Fangs (einmal beim Greifen) und die Variante vor dem Ziehen (Maßeingabe)
  type GrabCommon = { id: string; blockIndex: number; part: FpModel; variant: FpVariant; geom: SnapGeom; x: number; y: number; moved: boolean; op: PlanOp | null; pre?: PlanOp[]; pushRaw?: number; absorb?: StripAbsorbPlan; absorbMemo?: { raw: number; plan: StripAbsorbPlan | null }; collapse?: WallCollapse; collapseMemo?: Map<string, boolean> };
  type Grab =
    | (GrabCommon & { kind: 'furniture'; f: FpModelFurniture; back0: FpModelPt; p0: FpModelPt })
    | (GrabCommon & { kind: 'door'; d: FpModelDoor; s0: number })
    | (GrabCommon & { kind: 'window'; f: FpModelWindow; s0: number })
    | (GrabCommon & { kind: 'wall'; chain: WallChain; p0: FpModelPt })
    | (GrabCommon & { kind: 'balcony'; b: FpModelBalcony; w: FpModelWall; p0: FpModelPt; blocked?: boolean; /** Wand der eingezogenen Loggia: Rückwand → Tiefe, Seitenwand → Breite, hintere Ecke → schräg */ edge?: LoggiaEdge });
  let grab: Grab | null = null;
  /** Balkon bzw. Loggia verschieben wie einen Raum (Nutzer 13.12.2026): Quelle, Fläche am Zeiger, Endlage gestrichelt; das Modell
   *  ändert sich erst beim Loslassen */
  let balconyDragShapes = $state<RoomDragShape[]>([]);
  function balconyShapes(g: Extract<Grab, { kind: 'balcony' }>, q: FpModelPt): RoomDragShape[] {
    const src = balconyPolygon(g.part, g.b);
    if (!src) return [];
    const B = (p: FpModelPt) => fpModelToBuilding(g.part.frame, p);
    const a = B(g.p0), z = B(q), dx = z.x - a.x, dy = z.y - a.y;
    const out: RoomDragShape[] = [{ ring: src, kind: 'source', active: false }, { ring: src.map((p) => ({ x: p.x + dx, y: p.y + dy })), kind: 'ghost', active: false }];
    if (g.op) {
      const parts = [structuredClone($state.snapshot(g.part)) as FpModel];
      if (applyBalconyOp(parts, g.op as BalconyOp, new Set())) {
        const nb = parts[0]!.balconies.find((x) => x.id === g.id);
        const ring = nb ? balconyPolygon(parts[0]!, nb) : null;
        if (nb && ring) out.push({ ring, kind: 'move', active: true, label: `${t(nb.kind === 'loggia' ? 'Loggia' : 'Balcony')} ${formatNumber(isRecess(nb) ? loggiaFloorArea(nb) : nb.width * nb.depth, 1)} m²` });
      }
    }
    return out;
  }

  // ---- E1: Fang und Maßeingabe (Dok. 57) ----
  const snapInit = loadSnapSettings();
  let snapOn = $state(snapInit.on);
  let snapKinds = $state<SnapKind[]>(snapInit.kinds);
  function toggleSnapKind(k: SnapKind) {
    snapKinds = snapKinds.includes(k) ? snapKinds.filter((x) => x !== k) : [...snapKinds, k];
    if (!snapOn) snapOn = true;
    saveSnapSettings({ on: snapOn, kinds: snapKinds });
  }
  function toggleSnap() {
    snapOn = !snapOn;
    saveSnapSettings({ on: snapOn, kinds: snapKinds });
  }
  /** Fang-Einstellungen für einen Ziehschritt: Fangradius in Bildschirmpixeln (über `px`), Shift = nur Raster, Alt = frei */
  const snapOpts = (part: FpModel, e: { shiftKey: boolean; altKey: boolean }): SnapOpts => ({ kinds: new Set(snapOn ? snapKinds : []), scale: px / modelScale(part.frame), objectOff: e.shiftKey, free: e.altKey });
  /** sichtbare Rückmeldung des Fangs (gebäudelokal) */
  /** Fassadenraster der gezogenen Fensterwand (gebäudelokal) */
  let rasterFb = $state<{ wallId: string; ticks: { a: PtM; b: PtM; kind: 'minor' | 'major' | 'centre' }[] } | null>(null);
  let snapFb = $state<{ kind: SnapKind | null; marker: PtM | null; guides: { a: PtM; b: PtM; kind: SnapKind }[] } | null>(null);
  function showSnap(part: FpModel | null, r: SnapResult | null) {
    if (!part || !r || !r.kind || (r.kind === 'grid' && !r.guides.length)) { snapFb = null; return; }
    const B = (p: readonly [number, number]): PtM => fpModelToBuilding(part.frame, [p[0], p[1]]);
    snapFb = { kind: r.kind, marker: r.marker ? B(r.marker) : null, guides: r.guides.map((g) => ({ a: B(g.a), b: B(g.b), kind: g.kind })) };
  }
  /** Modellrahmen → Ansicht (für Winkel und links/rechts in der Maßeingabe) */
  const viewOf = (part: FpModel): ViewMap => viewMapOf((p) => { const b = fpModelToBuilding(part.frame, p); return rot(b.x, b.y); });
  /** letzte Zeigerlage über dem Blatt (Pixel im Blatt): dort erscheint die Maßeingabe */
  let canvasEl = $state<HTMLElement | null>(null);
  let lastPtr = { x: 120, y: 120, cx: 0, cy: 0 };
  function notePtr(e: { clientX: number; clientY: number }) {
    const r = canvasEl?.getBoundingClientRect();
    if (r) lastPtr = { x: e.clientX - r.left, y: e.clientY - r.top, cx: e.clientX, cy: e.clientY };
  }
  /** Maßeingabe: Felder, Eingabetexte, aktives Feld; `apply` rechnet aus den Werten (und dem zuletzt geänderten Feld) die Operation */
  type DimSession = { blockIndex: number; fields: DimField[]; texts: (string | null)[]; active: number; changed: number; editing: boolean; x: number; y: number; apply: (vals: number[], changed: number) => PlanOp | null; done?: (op: PlanOp) => void; /** E3 Zeichnen: Werte setzen einen Punkt statt einer Operation */ custom?: { preview: (vals: number[]) => void; commit: (vals: number[]) => void } };
  let dim = $state<DimSession | null>(null);
  const roomLabelOf = (variant: FpVariant, part: FpModel) => (roomId: string) => dtoRoomOf(variant, part, roomId)?.room.label ?? '';
  /** Vorzeichen der Zugrichtung (Versatz in der Maßeingabe zählt in Zugrichtung) */
  const signOf = (x: number): 1 | -1 => (x < 0 ? -1 : 1);
  /** Sitzung der Maßeingabe zu einem Bauteil: Stand vor dem Ziehen (`part`, `variant`), aktuelle Operation `op` (Vorschau) */
  function dimFor(c: { kind: 'wall'; blockIndex: number; part: FpModel; variant: FpVariant; id: string; chain: WallChain } | { kind: 'furniture'; blockIndex: number; part: FpModel; variant: FpVariant; f: FpModelFurniture } | { kind: 'door'; blockIndex: number; part: FpModel; d: FpModelDoor } | { kind: 'window'; blockIndex: number; part: FpModel; f: FpModelWindow }, op: PlanOp | null): Pick<DimSession, 'blockIndex' | 'fields' | 'apply'> | null {
    const view = viewOf(c.part);
    if (c.kind === 'wall') {
      const delta = op?.op === 'wall.move' ? op.delta : 0;
      const sg = signOf(delta);
      const fields = wallDims(c.part, c.variant.units, c.chain, delta, roomLabelOf(c.variant, c.part)).map((f) => (f.key === 'offset' ? { ...f, value: Math.abs(f.value) } : f));
      return {
        blockIndex: c.blockIndex, fields,
        apply: (vals, i) => {
          const f = fields[i]!;
          const d = wallDeltaFromDim(c.part, c.variant.units, c.chain, f.key, f.key === 'offset' ? vals[i]! * sg : vals[i]!);
          return Math.abs(d) >= 0.0005 ? wallMoveOp(c.id, d, c.chain) : null;
        }
      };
    }
    if (c.kind === 'furniture') {
      const back0 = furnitureBack(c.part, c.f);
      if (!back0) return null;
      const now = op && (op.op === 'furniture.move') ? { back: furnitureBack(c.part, { ...c.f, t: op.t, offset: op.offset, rotation: op.rotation, refWallId: op.refWallId ?? c.f.refWallId }) ?? back0, rotation: op.rotation } : { back: back0, rotation: c.f.rotation };
      const fields = furnitureDims(view, back0, c.f, now);
      const rooms = (c.variant.units ?? []).flatMap((u) => u.rooms.map((r) => r.polygon));
      return {
        blockIndex: c.blockIndex, fields,
        apply: (vals) => {
          const pl = furnitureFromDims(c.part, c.f, rooms, view, { length: vals[0]!, direction: vals[1]!, rotate: vals[2]! });
          return pl ? { op: 'furniture.move', id: c.f.id, t: pl.t, offset: pl.offset, rotation: pl.rotation, refWallId: pl.refWallId } : null;
        }
      };
    }
    const o = c.kind === 'door' ? c.d : c.f;
    const partner = c.kind === 'window' ? windowPartner(c.part, c.f) : null;
    const ex = new Set(partner ? [o.id, partner.id] : [o.id]);
    const tNow = op && (op.op === 'door.move' || op.op === 'window.move') ? op.t : o.t;
    const sg = signOf(tNow - o.t);
    const fields = openingDims(c.part, o.wallId, o.t, tNow, o.width, ex, view).map((f) => (f.key === 'offset' ? { ...f, value: Math.abs(f.value) } : f));
    return {
      blockIndex: c.blockIndex, fields,
      apply: (vals, i) => {
        const f = fields[i]!;
        const raw = openingTFromDim(c.part, o.wallId, o.t, o.width, ex, view, f.key, f.key === 'offset' ? vals[i]! * sg : vals[i]!);
        if (raw === null) return null;
        if (c.kind === 'door') { const t = clampDoorDrag(c.part, c.d, raw); return Math.abs(t - c.d.t) >= 0.0005 ? { op: 'door.move', id: c.d.id, t } : null; }
        const t = clampWindowT(c.part, c.f, raw);
        return t !== null && Math.abs(t - c.f.t) >= 0.0005 ? { op: 'window.move', id: c.f.id, t } : null;
      }
    };
  }
  /** Maßeingabe zum laufenden Ziehen (nur Anzeige) */
  function dimOfGrab(g: Grab): Pick<DimSession, 'blockIndex' | 'fields' | 'apply'> | null {
    if (g.kind === 'balcony') return null;
    if (g.kind === 'wall') return dimFor({ kind: 'wall', blockIndex: g.blockIndex, part: g.part, variant: g.variant, id: g.id, chain: g.chain }, g.op);
    if (g.kind === 'furniture') return dimFor({ kind: 'furniture', blockIndex: g.blockIndex, part: g.part, variant: g.variant, f: g.f }, g.op);
    if (g.kind === 'door') return g.op?.op === 'door.rehost' ? null : dimFor({ kind: 'door', blockIndex: g.blockIndex, part: g.part, d: g.d }, g.op);
    return dimFor({ kind: 'window', blockIndex: g.blockIndex, part: g.part, f: g.f }, g.op);
  }
  /** Maßeingabe zum Werkzeug „Wand einfügen“ an der letzten Zeigerstelle */
  function dimOfTool(): Pick<DimSession, 'blockIndex' | 'fields' | 'apply' | 'done'> | null {
    const tl = tool;
    if (!tl || !building || !lastToolPoint) return null;
    planEditor.setPreview(building.id, tl.blockIndex, null);
    const parts = partsOf(tl.blockIndex);
    const part = parts ? partOfRoom(parts, tl.roomId) : undefined;
    const it = shown.find((x) => x.blockIndex === tl.blockIndex);
    const q = part ? modelPoint(part, lastToolPoint.x, lastToolPoint.y) : null;
    if (!part || !it || !q) return null;
    const view = viewOf(part);
    const ctx = { part, units: it.variant.units, roomId: tl.roomId, angle: tl.angle };
    const p = toolOp(lastToolPoint.x, lastToolPoint.y);
    const d = wallAddDims(ctx, p?.op === 'wall.add' ? p.p : q, view);
    if (!d) return null;
    const units = it.variant.units;
    return {
      blockIndex: tl.blockIndex, fields: d.fields,
      apply: (vals) => {
        const r = wallAddFromDims(ctx, q, view, d.ref, vals[0]!, vals[1]!);
        if (!r.p) return null;
        const spec = { id: tl.id, roomId: tl.roomId, p: r.p, angle: r.angle, door: tl.door };
        return canAddWall(part, units, spec) ? { op: 'wall.add', ...spec } : null;
      },
      done: (op) => {
        tool = null;
        if (building && op.op === 'wall.add') planEditor.selection = { key: planEditKey(building.id, tl.blockIndex), kind: 'room', id: `${op.id}.r` };
      }
    };
  }
  /** Maßeingabe zur Auswahl (ohne Ziehen) */
  function dimOfSel(): Pick<DimSession, 'blockIndex' | 'fields' | 'apply'> | null {
    const s = sel;
    if (!s) return null;
    const it = shown.find((x) => x.blockIndex === s.blockIndex);
    if (!it) return null;
    if (s.kind === 'wall') return s.chain ? dimFor({ kind: 'wall', blockIndex: s.blockIndex, part: s.part, variant: it.variant, id: s.id, chain: s.chain }, null) : null;
    if (s.kind === 'furniture') return dimFor({ kind: 'furniture', blockIndex: s.blockIndex, part: s.part, variant: it.variant, f: s.f }, null);
    if (s.kind === 'door') return s.d.kind === 'freisitz' ? null : dimFor({ kind: 'door', blockIndex: s.blockIndex, part: s.part, d: s.d }, null);
    if (s.kind === 'window') return dimFor({ kind: 'window', blockIndex: s.blockIndex, part: s.part, f: s.f }, null);
    return null;
  }
  /** Maßeingabe öffnen (Zahl getippt bzw. Tab): beim Ziehen endet das Ziehen, die Vorschau bleibt bis Enter/Esc */
  function openDim(initial: string | null): boolean {
    if (!building) return false;
    let base: Pick<DimSession, 'blockIndex' | 'fields' | 'apply' | 'done'> | null = null;
    if (endGrab?.moved) {
      base = dimOfEnd(endGrab);
      endGrab = null;
      dragging = false;
      moved = true;
    } else if (grab?.moved) {
      base = dimOfGrab(grab);
      if (!base) return false;
      grab = null; rasterFb = null;
      dragging = false;
      moved = true;
    } else if (rotMode.active) base = dimOfRotate();
    else if (draw.active) {
      const fields = draw.fields();
      const e = draw.env;
      if (!fields.length || !e) return false;
      snapFb = null;
      dim = { blockIndex: e.blockIndex, fields, texts: fields.map((_, i) => (i === 0 && initial !== null ? initial : null)), active: 0, changed: 0, editing: true, x: lastPtr.x, y: lastPtr.y, apply: () => null,
        custom: { preview: (vals) => draw.typedPreview(vals), commit: (vals) => { const p = draw.pointFromDims(vals); if (p) commitDraw(draw.place(p)); } } };
      if (initial !== null) dimPreview();
      focusDim();
      return true;
    } else if (tool) base = dimOfTool();
    else base = dimOfSel();
    if (!base || !base.fields.length) return false;
    snapFb = null;
    dim = { ...base, texts: base.fields.map((_, i) => (i === 0 && initial !== null ? initial : null)), active: 0, changed: 0, editing: true, x: lastPtr.x, y: lastPtr.y };
    if (initial !== null) dimPreview();
    focusDim();
    return true;
  }
  /**
   * Eingabefeld sofort zeigen und fokussieren (PlanDimInput fokussiert in seinem Effekt): sonst landen schnell getippte Folgezeichen
   * noch auf dem Plan – Texteingaben ohne Tastenereignis (Automatik, Eingabehilfen) gingen dabei ganz verloren (Browsertest 19.11.)
   */
  function focusDim() {
    try { flushSync(); } catch { /* läuft schon ein Flush: der Effekt fokussiert gleich danach */ }
  }
  // Winkel frei auf 0,1° (Nutzer 18.11.), Längen auf den Millimeter
  const dimValues = (d: DimSession): (number | null)[] => d.fields.map((f, i) => {
    const s = d.texts[i];
    const v = s === null || s === undefined ? f.value : evalExpr(s, { length: f.unit === 'm' });
    return v === null ? null : f.unit === '°' ? Math.round(v * 10) / 10 : Math.round(v * 1000) / 1000;
  });
  function dimPreview(): PlanOp | null {
    const d = dim;
    if (!d || !building) return null;
    const vals = dimValues(d);
    if (vals.some((v) => v === null)) return null;
    if (d.custom) { d.custom.preview(vals as number[]); return null; }
    const op = d.apply(vals as number[], d.changed);
    planEditor.setPreview(building.id, d.blockIndex, op);
    return op;
  }
  function dimInput(i: number, text: string) {
    if (!dim) return;
    const texts = [...dim.texts];
    texts[i] = text;
    dim = { ...dim, texts, changed: i };
    dimPreview();
  }
  function dimCommit() {
    const d = dim;
    if (!d || !building) return;
    if (d.custom) {
      const vals = dimValues(d);
      dim = null;
      if (!vals.some((v) => v === null)) d.custom.commit(vals as number[]);
      canvasEl?.focus();
      return;
    }
    const op = dimPreview();
    dim = null;
    if (!op) { planEditor.setPreview(building.id, d.blockIndex, null); return; }
    pushOp(d.blockIndex, op);
    d.done?.(op);
    canvasEl?.focus();
  }
  function dimCancel() {
    const d = dim;
    dim = null;
    if (d && building) planEditor.setPreview(building.id, d.blockIndex, null);
    if (tool && lastToolPoint) toolAt(lastToolPoint.x, lastToolPoint.y);
    canvasEl?.focus();
  }
  // Auswahl wechselt bzw. Bearbeitung endet: offene Maßeingabe schließen
  $effect(() => {
    void planEditor.selection;
    void editing;
    untrack(() => { if (dim?.editing && !tool && !draw.active) dimCancel(); });
  });
  const modelPoint = (part: FpModel, clientX: number, clientY: number): FpModelPt | null => {
    const p = toPlan(clientX, clientY);
    return p ? toModel(part.frame, unrot(p.x, p.y)) : null;
  };
  /** Lage längs der Wandachse einer Tür bzw. eines Fensters (m ab a) */
  const alongWall = (part: FpModel, d: Pick<FpModelDoor, 'wallId'>, q: FpModelPt): number => {
    const w = part.walls.find((x) => x.id === d.wallId)!;
    const l = Math.hypot(w.b[0] - w.a[0], w.b[1] - w.a[1]) || 1;
    return ((q[0] - w.a[0]) * (w.b[0] - w.a[0]) + (q[1] - w.a[1]) * (w.b[1] - w.a[1])) / l;
  };
  function editDown(e: PointerEvent): boolean {
    if (!editing || !building || e.button !== 0) return false;
    // E3 Zeichnen: der Klick setzt einen Punkt, er greift nichts
    if (draw.active) {
      if (!dim?.editing) {
        const env = drawEnvAt(e.clientX, e.clientY);
        const q = env ? modelPoint(env.part, e.clientX, e.clientY) : null;
        if (env && q) { commitDraw(draw.click(env, q, snapOpts(env.part, e))); showSnap(env.part, draw.snap); }
      }
      moved = true;
      return true;
    }
    // Wand einfügen: der Klick setzt die Wand, er greift nichts
    if (tool) { if (!dim?.editing) toolPlace(e.clientX, e.clientY, e); moved = true; return true; }
    // Drehmodus: Klick setzt den Drehpunkt bzw. übernimmt; Klick auf den Drehgriff startet ihn
    if (rotMode.active && rotMode.target) {
      const q = modelPoint(rotMode.target.part, e.clientX, e.clientY);
      if (q && !dim?.editing) { const tg = rotMode.target; const r = rotMode.click(q, rotMods(e)); if (r.done) { snapFb = null; dim = null; if (r.commit) { const bad = tg.wallId ? previewReason : null; previewReason = null; if (bad) { lockReason = bad; planEditor.setPreview(building.id, tg.blockIndex, null); } else pushOp(tg.blockIndex, r.commit); } else if (building) planEditor.setPreview(building.id, tg.blockIndex, null); } else rotPreview(null); }
      moved = true;
      return true;
    }
    // Raum bearbeiten: Ecke (wie ein Wandende, node.move) bzw. Mitte (ganzen Raum verschieben)
    const cornerEl = (e.target as Element | null)?.closest?.('[data-fp-corner]') as SVGElement | null;
    if (cornerEl && roomHandles) {
      const c = roomHandles.corners[Number(cornerEl.dataset.fpCorner)];
      const item = detailed.find((x) => x.blockIndex === roomHandles.blockIndex);
      if (!c?.end || !c.wallId || !c.end.movable || !item) return true;
      planEditor.begin(building.id, roomHandles.blockIndex, item.variant);
      const variant = shown.find((x) => x.blockIndex === roomHandles.blockIndex)?.variant ?? item.variant;
      nodeGrab = { blockIndex: roomHandles.blockIndex, part: roomHandles.part, wallId: c.wallId, end: c.end, trim: null, geom: snapGeometry(roomHandles.part, variant.units, { walls: new Set([c.wallId]) }), op: null, to: c.end.p, x: e.clientX, y: e.clientY, moved: false };
      editBlock = roomHandles.blockIndex;
      (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
      return true;
    }
    if ((e.target as Element | null)?.closest?.('[data-fp-roomc]') && roomHandles) {
      if ((e.altKey || e.metaKey || isStairRoom(roomHandles.blockIndex, roomHandles.roomId)) && startRoomGrab(roomHandles.blockIndex, roomHandles.roomId, e)) return true;
      // Nutzer 11.12.2026: „Es sollte sich einfach als Rechteck überall hinziehen lassen und gestrichelt anzeigen, wo es einrasten würde“ –
      // der Griff in der Mitte zieht den Raum wie die Raumfläche (Tauschen/Versetzen), statt seine Wände samt Wohnungstrennwand zu schieben
      roomPress = { blockIndex: roomHandles.blockIndex, roomId: roomHandles.roomId, x: e.clientX, y: e.clientY, armed: true, timer: null };
      (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
      return true;
    }
    // E3 Knotengriff der gewählten Wand
    const nodeEl = (e.target as Element | null)?.closest?.('[data-fp-node]') as SVGElement | null;
    if (nodeEl && sel?.kind === 'wall' && nodeHandles) {
      const k = Number(nodeEl.dataset.fpNode);
      const end = nodeHandles.ends[k];
      const range = nodeHandles.trims[k] ?? null;
      const item = detailed.find((x) => x.blockIndex === sel.blockIndex);
      if (!end || (!end.movable && !range) || !item) return true;
      planEditor.begin(building.id, sel.blockIndex, item.variant);
      const variant = shown.find((x) => x.blockIndex === sel.blockIndex)?.variant ?? item.variant;
      const wid = nodeHandles.wallIds[k] ?? sel.id;
      nodeGrab = { blockIndex: sel.blockIndex, part: sel.part, wallId: wid, end, trim: range ? { wallId: sel.id, end: k === 0 ? 'a' : 'b', range } : null, geom: snapGeometry(sel.part, variant.units, { walls: new Set([wid]) }), op: null, to: end.p, x: e.clientX, y: e.clientY, moved: false };
      editBlock = sel.blockIndex;
      (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
      return true;
    }
    // Endgriff der gewählten Küchenzeile
    const endEl = (e.target as Element | null)?.closest?.('[data-fp-fend]') as SVGElement | null;
    if (endEl && sel?.kind === 'furniture' && furnEnds) {
      const item = detailed.find((x) => x.blockIndex === sel.blockIndex);
      if (!item) return true;
      planEditor.begin(building.id, sel.blockIndex, item.variant);
      endGrab = { blockIndex: sel.blockIndex, part: sel.part, f: sel.f, end: endEl.dataset.fpFend === '0' ? 0 : 1, rooms: roomPolys(sel.blockIndex), op: null, w: sel.f.w, limited: null, x: e.clientX, y: e.clientY, moved: false };
      editBlock = sel.blockIndex;
      dim = null;
      (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
      return true;
    }
    if ((e.target as Element | null)?.closest?.('[data-fp-rot]') && sel?.kind === 'furniture') {
      const q = modelPoint(sel.part, e.clientX, e.clientY);
      startRotate(false, q);
      moved = true;
      return true;
    }
    const el = (e.target as Element | null)?.closest?.('[data-fp-kind]') as SVGElement | null;
    if (!el) {
      // Raumfläche: der gewählte Raum zieht gleich (ab ein paar Pixeln), ein anderer nach kurzem Gedrückthalten – sonst verschiebt
      // Ziehen die Ansicht wie bisher; ein Klick wählt den Raum (editClick)
      const hit = roomUnder(e.clientX, e.clientY);
      if (!hit) return false;
      if ((e.altKey || isStairRoom(hit.blockIndex, hit.roomId)) && startRoomGrab(hit.blockIndex, hit.roomId, e)) return true;
      // gewählter Raum oder Griff am Schild (Name und Fläche in der Raummitte, Nutzer 9.12.2026: „das Bad in der Mitte anfassen und auf
      // den Abstellraum ziehen“): zieht gleich, ohne Gedrückthalten; Ctrl/⌘/Umschalt: Mehrfachauswahl (Klick), kein Ziehen
      const multiKey = e.metaKey || e.ctrlKey || e.shiftKey;
      const own = !multiKey && ((sel?.kind === 'room' && sel.id === hit.roomId && sel.blockIndex === hit.blockIndex) || nearRoomLabel(hit, e.clientX, e.clientY));
      const target = e.currentTarget as HTMLElement, pid = e.pointerId;
      const hold = (): void => {
        const rp = roomPress;
        if (!rp || rp.armed || moved) return;
        rp.armed = true;
        rp.timer = null;
        press = null;
        try { target.setPointerCapture(pid); } catch { /* Zeiger schon losgelassen */ }
        if (startRoomDrag(rp.blockIndex, rp.roomId, rp.x, rp.y)) roomDragAt(rp.x, rp.y);
        moved = true;
      };
      roomPress = { ...hit, x: e.clientX, y: e.clientY, armed: own, timer: own || multiKey ? null : setTimeout(hold, ROOM_HOLD_MS) };
      if (!own) return false;
      target.setPointerCapture(pid);
      return true;
    }
    const kind = el.dataset.fpKind as 'furniture' | 'door' | 'wall' | 'window' | 'balcony' | 'loggiaWall';
    const id = el.dataset.fp ?? '';
    const blockIndex = Number(el.dataset.block);
    const item = detailed.find((x) => x.blockIndex === blockIndex);
    if (!item || !id) return false;
    // erste Bearbeitung dieses Abschnitts: die berechnete Variante wird als Ausgangsfassung eingefroren
    planEditor.begin(building.id, blockIndex, item.variant);
    const parts = planEditor.entry(building.id, blockIndex)?.base ? (partsOf(blockIndex) ?? null) : null;
    if (!parts) return true;
    editBlock = blockIndex;
    dim = null;
    // Variante vor dem Ziehen (Raumpolygone für Fang und Maßeingabe)
    const variant = shown.find((x) => x.blockIndex === blockIndex)?.variant ?? item.variant;
    if (kind === 'furniture' && (e.metaKey || e.ctrlKey || e.shiftKey)) {
      // ⌘/Strg bzw. Umschalt + Klick: Möbel zur Mehrfachauswahl hinzufügen bzw. aus ihr nehmen
      toggleMulti(blockIndex, 'furniture', id);
      moved = true;
      return true;
    } else if (kind === 'furniture' && multiIds(blockIndex, 'furniture').includes(id) && multiIds(blockIndex, 'furniture').length > 1) {
      // gewählte Möbel gemeinsam ziehen
      const part = partOfFurniture(parts, id);
      const p0 = part ? modelPoint(part, e.clientX, e.clientY) : null;
      if (!part || !p0) return true;
      furnGroupGrab = { blockIndex, part, ids: multiIds(blockIndex, 'furniture'), p0, x: e.clientX, y: e.clientY, moved: false, ops: [], d: [0, 0] };
    } else if (kind === 'furniture') {
      const part = partOfFurniture(parts, id);
      const f = part?.furniture.find((x) => x.id === id);
      const back = part && f ? furnitureBack(part, f) : null;
      const p0 = part ? modelPoint(part, e.clientX, e.clientY) : null;
      if (!part || !f || !back || !p0) return true;
      planEditor.selection = { key: planEditKey(building.id, blockIndex), kind, id };
      grab = { kind, id, blockIndex, part, variant, geom: snapGeometry(part, variant.units), f, back0: back, p0, x: e.clientX, y: e.clientY, moved: false, op: null };
    } else if (kind === 'wall' && (e.shiftKey || e.metaKey || e.ctrlKey)) {
      // Umschalt bzw. ⌘/Strg + Klick: Wand zur Mehrfachauswahl hinzufügen bzw. aus ihr nehmen
      toggleMulti(blockIndex, 'wall', id);
      moved = true;
      return true;
    } else if (kind === 'wall' && multiIds(blockIndex).includes(id) && multiIds(blockIndex).length > 1) {
      // Mehrfachauswahl gemeinsam ziehen (nodes.move)
      const part = parts.find((p) => p.walls.some((w) => w.id === id));
      const p0 = part ? modelPoint(part, e.clientX, e.clientY) : null;
      if (!part || !p0) return true;
      multiGrab = { blockIndex, part, pts: multiPoints(part, multiIds(blockIndex)), p0, x: e.clientX, y: e.clientY, moved: false, op: null, d: [0, 0] };
    } else if (kind === 'wall') {
      const part = parts.find((p) => p.walls.some((w) => w.id === id));
      const w = part?.walls.find((x) => x.id === id);
      // ganze Wandlinie; mit Alt beim Greifen nur das angeklickte Stück
      const chain = part ? wallChain(part, id, { line: !e.altKey && graphOk(blockIndex, part) }) : null;
      const p0 = part ? modelPoint(part, e.clientX, e.clientY) : null;
      if (!part || !w || !p0) return true;
      planEditor.selection = { key: planEditKey(building.id, blockIndex), kind, id };
      const l = Math.hypot(w.b[0] - w.a[0], w.b[1] - w.a[1]) || 1;
      lastPick = { id, t: ((p0[0] - w.a[0]) * (w.b[0] - w.a[0]) + (p0[1] - w.a[1]) * (w.b[1] - w.a[1])) / l };
      // nicht verschiebbar (gesperrte Kette), aber vielleicht löschbar: nur wählen; Außenwand des UG: nur wählen (Verschieben über die
      // Garage in der Leiste)
      if (w.kind === 'aussen' && groundLv) { startUgDrag(part, w, p0); (e.currentTarget as HTMLElement | null)?.setPointerCapture?.(e.pointerId); return true; }
      if (!chain || w.kind === 'aussen') return true;
      grab = { kind, id, blockIndex, part, variant, geom: snapGeometry(part, variant.units, { chain }), chain, p0, x: e.clientX, y: e.clientY, moved: false, op: null };
    } else if (kind === 'window') {
      const part = parts.find((p) => p.windows.some((f) => f.id === id));
      const f = part?.windows.find((x) => x.id === id);
      const p0 = part ? modelPoint(part, e.clientX, e.clientY) : null;
      if (!part || !f || !p0) return true;
      planEditor.selection = { key: planEditKey(building.id, blockIndex), kind, id };
      grab = { kind, id, blockIndex, part, variant, geom: snapGeometry(part, variant.units), f, s0: alongWall(part, f, p0), x: e.clientX, y: e.clientY, moved: false, op: null };
    } else if (kind === 'balcony' || kind === 'loggiaWall') {
      // Balkon bzw. eingezogene Loggia (Nutzer 13.12.2026): in die Wohnung ziehen → Loggia, hinaus → Balkon, längs → verschieben
      const part = parts.find((p) => p.balconies.some((b) => b.id === id));
      const b = part?.balconies.find((x) => x.id === id);
      const w = b?.facadeWallId ? part?.walls.find((x) => x.id === b.facadeWallId) : undefined;
      const p0 = part ? modelPoint(part, e.clientX, e.clientY) : null;
      if (!part || !b || !w || !p0) return true;
      planEditor.selection = { key: planEditKey(building.id, blockIndex), kind: 'balcony', id };
      // Wand der Loggia (Nutzer 13.12.2026: „wie andere Räume auch“): Rückwand bzw. Seitenwand ziehen
      const edge = kind === 'loggiaWall' && isRecess(b) ? (el.dataset.fpEdge as LoggiaEdge | undefined) : undefined;
      grab = { kind: 'balcony', id, blockIndex, part, variant, geom: snapGeometry(part, variant.units), b, w, p0, x: e.clientX, y: e.clientY, moved: false, op: null, ...(edge ? { edge } : {}) };
    } else {
      const part = partOfDoor(parts, id);
      const d = part?.doors.find((x) => x.id === id);
      const p0 = part ? modelPoint(part, e.clientX, e.clientY) : null;
      if (!part || !d || d.kind === 'freisitz' || !p0) return true;
      planEditor.selection = { key: planEditKey(building.id, blockIndex), kind, id };
      grab = { kind, id, blockIndex, part, variant, geom: snapGeometry(part, variant.units), d, s0: alongWall(part, d, p0), x: e.clientX, y: e.clientY, moved: false, op: null };
    }
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    return true;
  }
  /** kleinste Zeigerbewegung (m im Modellrahmen), ab der beim Ziehen neu gerechnet wird: ein Bildschirmpixel, 1 mm … `cap` */
  const moveEps = (part: FpModel, cap: number): number => Math.max(0.001, Math.min(cap, px / modelScale(part.frame)));
  function editMove(e: PointerEvent): boolean {
    notePtr(e);
    if (ugDrag) {
      const q = modelPoint(ugDrag.part, e.clientX, e.clientY);
      if (q) {
        const d = (q[0] - ugDrag.p0[0]) * ugDrag.n[0] + (q[1] - ugDrag.p0[1]) * ugDrag.n[1];
        ugDrag.delta = Math.round(d * 20) / 20;
        if (Math.abs(d) > 0.05) ugDrag.moved = true;
      }
      return true;
    }
    if (roomPress && editing) {
      if (roomDrag) { roomDragAt(e.clientX, e.clientY); return true; }
      const far = Math.hypot(e.clientX - roomPress.x, e.clientY - roomPress.y);
      if (roomPress.armed) {
        if (far < ROOM_DRAG_PX) return true;
        if (!startRoomDrag(roomPress.blockIndex, roomPress.roomId, roomPress.x, roomPress.y)) { roomPress = null; return true; }
        moved = true;
        roomDragAt(e.clientX, e.clientY);
        return true;
      }
      // anderer Raum, vor Ablauf der Haltezeit bewegt: Ansicht verschieben
      if (far >= 4) { if (roomPress.timer) clearTimeout(roomPress.timer); roomPress = null; }
      return false;
    }
    if (dim?.editing) return true;
    if (draw.active && editing) {
      const env = drawEnvAt(e.clientX, e.clientY);
      const q = env ? modelPoint(env.part, e.clientX, e.clientY) : null;
      if (env && q) {
        draw.pointer(env, q, snapOpts(env.part, e));
        showSnap(env.part, draw.snap);
        const f = draw.busy ? draw.fields() : [];
        dim = f.length ? { blockIndex: env.blockIndex, fields: f, texts: [], active: 0, changed: 0, editing: false, x: lastPtr.x, y: lastPtr.y, apply: () => null } : null;
      }
      return true;
    }
    if (roomGrab && building) {
      const rg = roomGrab;
      if (!rg.moved && Math.hypot(e.clientX - rg.x, e.clientY - rg.y) < 4) return true;
      const q = modelPoint(rg.part, e.clientX, e.clientY);
      const base = baseOf(rg.blockIndex);
      if (!q || !base) return true;
      // auf 1 mm, neu gerechnet erst ab einem Bildschirmpixel (höchstens 1 cm) Unterschied (jede Rechnung wendet die Bearbeitung mehrmals an)
      const v: FpModelPt = [Math.round((q[0] - rg.p0[0]) * 1000) / 1000, Math.round((q[1] - rg.p0[1]) * 1000) / 1000];
      dragging = true;
      if (rg.moved && Math.hypot(v[0] - rg.v[0], v[1] - rg.v[1]) < moveEps(rg.part, 0.01)) return true;
      const ops = roomMoveOps(base, planEditor.entry(building.id, rg.blockIndex)?.ops ?? [], rg.roomId, v);
      roomGrab = { ...rg, moved: true, ops, v };
      planEditor.setPreview(building.id, rg.blockIndex, ops[ops.length - 1] ?? null, ops.slice(0, -1));
      return true;
    }
    if (furnGroupGrab && building) {
      const fg = furnGroupGrab;
      if (!fg.moved && Math.hypot(e.clientX - fg.x, e.clientY - fg.y) < 4) return true;
      const q = modelPoint(fg.part, e.clientX, e.clientY);
      if (!q) return true;
      let d: FpModelPt = [Math.round((q[0] - fg.p0[0]) * 1000) / 1000, Math.round((q[1] - fg.p0[1]) * 1000) / 1000];
      if (e.shiftKey) d = Math.abs(d[0]) >= Math.abs(d[1]) ? [d[0], 0] : [0, d[1]];
      dragging = true;
      if (fg.moved && Math.hypot(d[0] - fg.d[0], d[1] - fg.d[1]) < moveEps(fg.part, 0.005)) return true;
      const ops = furnitureShiftOps(fg.blockIndex, fg.part, fg.ids, d);
      furnGroupGrab = { ...fg, moved: true, ops, d };
      planEditor.setPreview(building.id, fg.blockIndex, ops[ops.length - 1] ?? null, ops.slice(0, -1));
      return true;
    }
    if (multiGrab && building) {
      const mg = multiGrab;
      if (!mg.moved && Math.hypot(e.clientX - mg.x, e.clientY - mg.y) < 4) return true;
      const q = modelPoint(mg.part, e.clientX, e.clientY);
      if (!q) return true;
      // auf 1 mm; Umschalt: nur längs der stärkeren Achse des Modellrahmens
      let d: FpModelPt = [Math.round((q[0] - mg.p0[0]) * 1000) / 1000, Math.round((q[1] - mg.p0[1]) * 1000) / 1000];
      if (e.shiftKey) d = Math.abs(d[0]) >= Math.abs(d[1]) ? [d[0], 0] : [0, d[1]];
      dragging = true;
      if (mg.moved && Math.hypot(d[0] - mg.d[0], d[1] - mg.d[1]) < moveEps(mg.part, 0.005)) return true;
      const op = Math.hypot(d[0], d[1]) < 0.0005 ? null : multiOp(mg.blockIndex, mg.pts, d);
      multiGrab = { ...mg, moved: true, op, d };
      planEditor.setPreview(building.id, mg.blockIndex, op);
      previewReason = op && previewRejected(mg.blockIndex) ? lastReason(op, mg.part, baseOf(mg.blockIndex)) : null;
      dim = { blockIndex: mg.blockIndex, fields: [{ key: 'length', unit: 'm', value: Math.round(Math.hypot(d[0], d[1]) * 1000) / 1000 }], texts: [], active: 0, changed: 0, editing: false, x: lastPtr.x, y: lastPtr.y, apply: () => null };
      return true;
    }
    if (nodeGrab && building) {
      const ng = nodeGrab;
      if (!ng.moved && Math.hypot(e.clientX - ng.x, e.clientY - ng.y) < 4) return true;
      const q = modelPoint(ng.part, e.clientX, e.clientY);
      if (!q) return true;
      const so = snapOpts(ng.part, e);
      // längs der Achse (im Band um sie) bzw. an einem festen Ende: kürzen bzw. verlängern (wall.trim); sonst das Ende frei verschieben
      if (ng.trim && (!ng.end.movable || inTrimBand(ng.trim.range, q, so.scale))) {
        const r = snapWallTrim(ng.trim, q, so);
        nodeGrab = { ...ng, moved: true, op: r.op, to: r.to };
        dragging = true;
        showSnap(ng.part, r.snap);
        planEditor.setPreview(building.id, ng.blockIndex, r.op);
        previewReason = r.op && previewRejected(ng.blockIndex) ? lastReason(r.op, ng.part, baseOf(ng.blockIndex)) : null;
        dim = { blockIndex: ng.blockIndex, fields: [{ key: 'length', unit: 'm', value: Math.round(r.len * 1000) / 1000 }], texts: [], active: 0, changed: 0, editing: false, x: lastPtr.x, y: lastPtr.y, apply: () => null };
        return true;
      }
      if (!ng.end.movable && !ng.end.host) return true;
      const r = snapNodeDrag({ geom: ng.geom, end: ng.end, wallId: ng.wallId }, q, so);
      // rechtwinklige Ecke: Wände bleiben gerade (parallel verschoben); Alt zieht den Knoten frei
      const ortho = e.altKey ? null : orthoNodeOps(ng.part, ng.wallId, ng.end, r.to);
      // keine Wand zum Mitschieben (z. B. Ecke an einer Trennlinie): frei ziehen statt stehen bleiben
      if (ortho?.length) {
        nodeGrab = { ...ng, moved: true, op: null, ops: ortho, to: r.to };
        dragging = true;
        showSnap(ng.part, r.snap);
        planEditor.setPreview(building.id, ng.blockIndex, ortho.at(-1) ?? null, ortho.slice(0, -1));
        previewReason = ortho.length && previewRejected(ng.blockIndex) ? lastReason(ortho.at(-1)!, ng.part, baseOf(ng.blockIndex)) : null;
        return true;
      }
      if (!ng.end.movable) return true;
      nodeGrab = { ...ng, moved: true, op: r.op, ops: null, to: r.to };
      dragging = true;
      showSnap(ng.part, r.snap);
      planEditor.setPreview(building.id, ng.blockIndex, r.op);
      previewReason = r.op && previewRejected(ng.blockIndex) ? lastReason(r.op, ng.part, baseOf(ng.blockIndex)) : null;
      const len = Math.hypot(r.to[0] - ng.end.other[0], r.to[1] - ng.end.other[1]);
      const v: FpModelPt = [r.to[0] - ng.end.other[0], r.to[1] - ng.end.other[1]];
      const view = viewOf(ng.part);
      const deg = ((Math.round(((Math.atan2(view.c * v[0] + view.d * v[1], view.a * v[0] + view.b * v[1]) * 180) / Math.PI) * 10) / 10) % 360 + 360) % 360;
      dim = { blockIndex: ng.blockIndex, fields: [{ key: 'length', unit: 'm', value: Math.round(len * 1000) / 1000 }, { key: 'angle', unit: '°', value: deg }], texts: [], active: 0, changed: 0, editing: false, x: lastPtr.x, y: lastPtr.y, apply: () => null };
      return true;
    }
    if (endGrab && building) {
      const eg = endGrab;
      if (!eg.moved && Math.hypot(e.clientX - eg.x, e.clientY - eg.y) < 4) return true;
      const q = modelPoint(eg.part, e.clientX, e.clientY);
      if (!q) return true;
      // stufenlos auf 1 cm, mit Umschalt auf das Modulmaß
      const r = resizeAt(eg.part, eg.f, eg.end, q, { rooms: eg.rooms, module: e.shiftKey });
      let op = r && Math.abs(r.w - eg.f.w) >= 0.0005 ? r.op : null;
      let pre: PlanOp[] | undefined;
      let limited = r?.limited ?? null;
      // Küchenzeile über die Ecke hinaus gezogen: der Rest knickt an der Querwand ab (L-/U-Küche, planKitchenFold.ts)
      const back = eg.f.type === 'kuechenzeile' && limited === 'max' && r ? furnitureBack(eg.part, eg.f) : null;
      if (back && r) {
        const rad = (eg.f.rotation * Math.PI) / 180, u: FpModelPt = [Math.cos(rad), Math.sin(rad)], sg = eg.end === 1 ? 1 : -1;
        const fixed: FpModelPt = [back[0] - sg * u[0] * (eg.f.w / 2), back[1] - sg * u[1] * (eg.f.w / 2)];
        const want = Math.round(sg * ((q[0] - fixed[0]) * u[0] + (q[1] - fixed[1]) * u[1]) * 1000) / 1000;
        const bi = eg.blockIndex;
        // das feste Ende bleibt: die Zeile reicht bis zum Hindernis am gezogenen Ende, nur dort knickt der Rest ab
        const fold = want > r.w + 0.3 ? foldKitchen(eg.part, { ...eg.f, w: want }, back, eg.f.rotation, { rooms: eg.rooms, newId: (k) => newId(bi, 'm', `fold:${eg.f.id}:${k}`), grow: { main: r.f, end: eg.end } }) : null;
        if (fold) { op = fold.ops[fold.ops.length - 1]!; pre = fold.ops.slice(0, -1); limited = null; }
      }
      const g = { ...eg, moved: true, op, pre, w: r?.w ?? eg.f.w, limited };
      endGrab = g;
      dragging = true;
      snapFb = null;
      planEditor.setPreview(building.id, g.blockIndex, op, pre);
      dim = { ...dimOfEnd(g), texts: [], active: 0, changed: 0, editing: false, x: lastPtr.x, y: lastPtr.y };
      return true;
    }
    if (tool && editing) { toolAt(e.clientX, e.clientY, e); return true; }
    if (rotMode.active && rotMode.target && editing) { const q = modelPoint(rotMode.target.part, e.clientX, e.clientY); if (q) rotPreview(rotMode.move(q, rotMods(e))); return true; }
    if (editing && !grab) showLockTip(lockAt(e), e.clientX, e.clientY);
    else if (lockTip) lockTip = null;
    if (!grab || !building) return false;
    if (!grab.moved && Math.hypot(e.clientX - grab.x, e.clientY - grab.y) < 4) return true;
    const q = modelPoint(grab.part, e.clientX, e.clientY);
    if (!q) return true;
    grab.moved = true;
    dragging = true;
    const so = snapOpts(grab.part, e);
    let snap: SnapResult | null = null;
    if (grab.kind === 'furniture') {
      // beim Ziehen (E0): an Querwänden bzw. umgedreht an der Wand davor ausrichten, Wandbänder und Raumgrenze sind hart
      // Weg ab der zuletzt gezeigten Lage: durch eine Tür in den Nachbarraum ja, durch die Wand nein
      // E1: vorher Ecken/Mitten des Möbels an Raumecken, Wandmitten, Fluchten, Winkeln vom Start bzw. am Raster fangen
      const cur = grab.op?.op === 'furniture.move' || (grab.op?.op === 'furniture.swap' && grab.op.id === grab.id) ? { ...grab.f, t: grab.op.t, offset: grab.op.offset, rotation: grab.op.rotation, refWallId: grab.op.refWallId ?? grab.f.refWallId } : grab.f;
      const r = snapFurnitureDrag({ part: grab.part, f: grab.f, geom: grab.geom, rooms: roomPolys(grab.blockIndex), back0: grab.back0 }, cur, [grab.back0[0] + q[0] - grab.p0[0], grab.back0[1] + q[1] - grab.p0[1]], grab.f.rotation, so);
      const pl = r.pl;
      snap = r.snap;
      grab.op = { op: 'furniture.move', id: grab.id, t: pl.t, offset: pl.offset, rotation: pl.rotation, refWallId: pl.refWallId };
      grab.pre = undefined;
      // Küchenzeile, die an der Zeigerlage nicht ganz an die Wand passt: knickt in die Ecke ab (L-/U-Küche, planKitchenFold.ts)
      if (grab.f.type === 'kuechenzeile') {
        const bi = grab.blockIndex;
        // Zeigerlage der Rückseite gehört zur Drehung beim Greifen (die gezeigte Lage kann an eine Querwand gedreht sein)
        const fold = foldKitchen(grab.part, grab.f, [grab.back0[0] + q[0] - grab.p0[0], grab.back0[1] + q[1] - grab.p0[1]], grab.f.rotation, { rooms: roomPolys(bi), newId: (k) => newId(bi, 'm', `fold:${grab!.id}:${k}`) });
        if (fold) { grab.op = fold.ops[fold.ops.length - 1]!; grab.pre = fold.ops.slice(0, -1); }
      } else if (SHORTEN_TO_WALL.has(grab.f.type)) {
        // Schrank an zu kurzer Wand: auf die freie Länge gekürzt (Kleiderschrank ganze Türen), statt überzustehen bzw. davor zu bleiben
        const sh = shortenToWall(grab.part, grab.f, [grab.back0[0] + q[0] - grab.p0[0], grab.back0[1] + q[1] - grab.p0[1]], grab.f.rotation, { rooms: roomPolys(grab.blockIndex) });
        if (sh) grab.op = sh.op;
      }
    } else if (grab.kind === 'wall') {
      // senkrecht zur Wand: Anteil der Zeigerbewegung längs der Normalen, gefangen (E1: Achse/Flächen an Endpunkten, Mitten, Fluchten, sonst Raster)
      const r = snapWallDrag({ part: grab.part, chain: grab.chain, geom: grab.geom, p0: grab.p0 }, q, so);
      snap = r.snap;
      grab.op = Math.abs(r.delta) < 1e-6 ? null : wallMoveOp(grab.id, r.delta, grab.chain);
      grab.pre = undefined;
      // knapp neben einer anderen Flucht bliebe ein Wandstück unter 5 cm (abgelehnt, Nutzer 11.12.2026: „Woran liegt das, dass die Wände
      // nicht in eine Achse geschoben werden können?“): die Wand rastet an der nächsten Lage ein, die geht – nur beim Ziehen geprüft
      if (grab.op && !so.free && graphOk(grab.blockIndex, grab.part)) {
        const g = grab;
        const b0 = baseOf(g.blockIndex);
        const prior = planEditor.entry(building.id, g.blockIndex)?.ops ?? [];
        if (b0) {
          const key = (d: number) => `${g.id}|${prior.length}|${d}`;
          const sk0 = Number(wallFitMemo.get(key(NaN)) ?? applyPlanOps(b0, prior).skipped);
          wallFitMemo.set(key(NaN), sk0);
          const fits = (d: number): boolean => {
            const k = key(d);
            if (!wallFitMemo.has(k)) { if (wallFitMemo.size > 400) wallFitMemo.clear(); wallFitMemo.set(k, applyPlanOps(b0, [...prior, wallMoveOp(g.id, d, g.chain)]).skipped === sk0); }
            return wallFitMemo.get(k) === true;
          };
          if (!fits(r.delta)) {
            let alt: number | null = null;
            for (let k = 1; k <= 12 && alt === null; k++) for (const sg of [-1, 1]) { const d2 = Math.round((r.delta + sg * k * 0.005) * 10000) / 10000; if (Math.abs(d2) > 1e-6 && fits(d2)) { alt = d2; break; } }
            if (alt !== null) grab.op = wallMoveOp(g.id, alt, g.chain);
          }
        }
      }
      // über den Spielraum hinaus gezogen: die Wand davor schiebt sich mit, soweit deren Mindestmaße es zulassen (planRoomPush.ts)
      const n = grab.chain.n;
      const raw = Math.round(((q[0] - grab.p0[0]) * n[0] + (q[1] - grab.p0[1]) * n[1]) * 1000) / 1000;
      const base = baseOf(grab.blockIndex);
      // bis in die Flucht einer Nachbarwand gezogen, eine kurze angeschlossene Wand (mit Tür) dazwischen (Nutzer 9.12.2026): die Wand
      // rastet dort ein, die kurze Wand entfällt, ihre Tür wird gedreht in die Wand gesetzt bzw. entfällt (Leiste: collapseMode)
      const hadCollapse = !!grab.collapse;
      grab.collapse = undefined;
      if (base && Math.abs(raw) > Math.abs(r.delta) + 0.02 && graphOk(grab.blockIndex, grab.part)) {
        const g = grab;
        const prior = planEditor.entry(building.id, g.blockIndex)?.ops ?? [];
        const memo = (g.collapseMemo ??= new Map());
        const works = (c: WallCollapse): boolean => {
          const k = `${c.delta}:${collapseMode}`;
          if (!memo.has(k)) memo.set(k, applyPlanOps(base, [...prior, { ...wallMoveOp(g.id, c.delta, g.chain), collapse: collapseMode } as PlanOp]).skipped === applyPlanOps(base, prior).skipped);
          return memo.get(k)!;
        };
        const c = wallCollapses(g.part, g.chain)
          .filter((x) => Math.sign(x.delta) === Math.sign(raw) && Math.abs(raw) >= Math.abs(x.delta) - 0.25 && Math.abs(raw) <= Math.abs(x.delta) + 0.6)
          .sort((a, b) => Math.abs(a.delta - raw) - Math.abs(b.delta - raw))
          .find(works);
        if (c) {
          grab.collapse = c;
          grab.op = { ...wallMoveOp(g.id, c.delta, g.chain), collapse: collapseMode } as PlanOp;
          grab.pre = undefined;
          snap = null;
          if (!hadCollapse) noteRoom(c.doors.length ? (collapseMode === 'rotate' ? t('Release to align the wall: the short wall between goes, its door turns into this wall.') : t('Release to align the wall: the short wall between goes with its door.')) : t('Release to align the wall: the short wall between goes.'));
        }
      }
      if (!grab.collapse && base && Math.abs(raw) > Math.abs(r.delta) + 0.02 && graphOk(grab.blockIndex, grab.part)) {
        const plan = Math.abs((grab.pushRaw ?? NaN) - raw) < 0.01 && grab.pre ? null : wallPushPlan(base, planEditor.entry(building.id, grab.blockIndex)?.ops ?? [], grab.id, raw, { line: grab.chain.line });
        if (plan && plan.ops.length > 1) { grab.op = plan.ops[plan.ops.length - 1]!; grab.pre = plan.ops.slice(0, -1); grab.pushRaw = raw; }
      }
      // bis auf eine feste Wand (Treppenhaus) gezogen, dazwischen nur ein Flurstreifen (Nutzer 29.11.2026): der Raum nimmt den Streifen
      // auf – Querwand mit Tür zum übrigen Flur, Raumwand fort (planStripAbsorb.ts); Vorschau, beim Loslassen ein Schritt
      const hadAbsorb = !!grab.absorb;
      grab.absorb = undefined;
      // (vor dem Mitschieben: ein schmaler Streifen vor der Wand wird aufgenommen, statt die Wand dahinter zu verschieben)
      if (!grab.collapse && base && Math.abs(raw) > Math.abs(r.delta) + 0.02 && graphOk(grab.blockIndex, grab.part)) {
        const m = grab.absorbMemo;
        // neu rechnen, wenn die Richtung wechselt bzw. (ohne Plan) die Wand ein Stück weiter gezogen ist
        const plan = m && Math.sign(m.raw) === Math.sign(raw) && (m.plan || Math.abs(raw) - Math.abs(m.raw) < 0.05) ? m.plan : (() => {
          const g = grab;
          const res = stripAbsorbPlan(base, planEditor.entry(building!.id, g.blockIndex)?.ops ?? [], g.id, raw, (seed) => newId(g.blockIndex, 'nw', seed));
          return 'ops' in res ? res : null;
        })();
        if (!m || m.plan !== plan || Math.abs(raw) > Math.abs(m.raw)) grab.absorbMemo = { raw, plan };
        if (plan) {
          grab.absorb = plan;
          grab.op = plan.ops[plan.ops.length - 1]!;
          grab.pre = plan.ops.slice(0, -1);
          snap = null;
          if (!hadAbsorb) noteRoom(plan.sliver ? t('Release to add the narrow strip of the {from} to the {into}.', { from: plan.fromLabel, into: plan.intoLabel }) : t('Release to add the {from} to the {into}: a wall with a door closes off the rest of the hallway.', { from: plan.fromLabel, into: plan.intoLabel }));
        }
      }
    } else if (grab.kind === 'balcony') {
      const { b, w } = grab;
      const dx = w.b[0] - w.a[0], dy = w.b[1] - w.a[1], l = Math.hypot(dx, dy) || 1;
      const ex = dx / l, ey = dy / l;
      const mx = q[0] - grab.p0[0], my = q[1] - grab.p0[1];
      // Versatz längs der Wand und nach innen (Normale links von a→b, Innenseite = Gegenseite von wallOutside)
      const along = mx * ex + my * ey;
      const inward = -wallOutside(grab.part, w) * (mx * -ey + my * ex);
      // Fassadenraster der Seite (Nutzer 13.12.2026: auch bei Balkonen und Loggien eingeblendet, die Kanten rasten ein); Alt: frei
      const spec = rasterSpecFor(building.properties?.facadeDesign as FacadeDesign | undefined, building.transformation.rotation ?? 0, grab.part, w.id);
      const wr = so.free ? null : wallRaster(grab.part, w.id, spec);
      const across = grab.edge === 'back' || grab.edge === 'front';
      if (!across && (!rasterFb || rasterFb.wallId !== w.id)) rasterFb = { wallId: w.id, ticks: rasterTicks(grab.part, w.id, spec) };
      const want = wr && !grab.edge ? snapSpanRaster(wr, b.t + along, b.width) : b.t + along;
      grab.blocked = false;
      if (grab.edge === 'ca' || grab.edge === 'cb') {
        // hintere Ecke ziehen → schräge Loggia (Nutzer 13.12.2026: „Eckpunkte … ziehen, um sie schräg zu machen“)
        const r = loggiaCorner(grab.part, b, grab.edge === 'ca' ? 'a' : 'b', along, inward);
        const same = r && (r.skew ?? [0, 0, 0, 0]).every((x, i) => Math.abs(x - (b.skew?.[i] ?? 0)) < 1e-4);
        grab.op = r && !same ? { op: 'balcony.set', id: grab.id, kind: 'loggia', ...r } : null;
        grab.blocked = !r;
      } else if (grab.edge) {
        // Rückwand nach innen → tiefer; Seitenwand längs der Fassade → breiter bzw. schmaler (Raster, Raumseiten, Grenzen: loggiaResize)
        // Vorderkante nach außen → Auskragung (Teil-Loggia)
        const r = loggiaResize(grab.part, b, grab.edge, grab.edge === 'back' ? inward : grab.edge === 'front' ? -inward : along, wr && !across ? (x) => snapToRaster(wr, x) : undefined);
        grab.op = !r || (Math.abs(r.depth - b.depth) < 0.001 && Math.abs(r.width - b.width) < 0.001 && Math.abs(r.t - b.t) < 0.001 && Math.abs(r.project - loggiaProject(b)) < 0.001) ? null : { op: 'balcony.set', id: grab.id, kind: 'loggia', ...r };
      } else if (!isRecess(b) && inward > LOGGIA_PULL_IN_M) {
        const sn = snapLoggia(grab.part, b, want, Math.max(b.depth, LOGGIA_DEPTH_M));
        grab.op = sn ? { op: 'balcony.set', id: grab.id, kind: 'loggia', t: sn.t, width: sn.width, depth: sn.depth, project: sn.project } : null;
        grab.blocked = !sn;
      } else if (isRecess(b) && Math.abs(inward) > LOGGIA_SHIFT_M && Math.abs(inward) > Math.abs(along)) {
        // in der Tiefe verschieben (Nutzer 13.12.2026): Einschnitt und Auskragung wandern gemeinsam; ganz hinaus → Balkon
        const r = loggiaShift(grab.part, b, inward);
        if (r) grab.op = Math.abs(r.depth - b.depth) < 0.001 ? null : { op: 'balcony.set', id: grab.id, kind: 'loggia', ...r };
        else grab.op = inward < 0 && b.depth + inward < LOGGIA_MIN_RECESS_M ? { op: 'balcony.set', id: grab.id, kind: 'balcony', t: b.t } : null;
      } else {
        const tt = clampBalconyT(grab.part, b, want);
        grab.op = tt === null || Math.abs(tt - b.t) < 0.001 ? null : { op: 'balcony.move', id: grab.id, t: tt };
      }
    } else if (grab.kind === 'window') {
      const partner = windowPartner(grab.part, grab.f);
      // Mitte auf dem Achsraster der Fassade nach der Generatorregel (Alt: frei wie bisher, mit den Fängen)
      const tRaw = grab.f.t + alongWall(grab.part, grab.f, q) - grab.s0;
      let t: number | null;
      // Fenstertür in der Rückwand einer eingezogenen Loggia: kein Fassadenraster (die Rückwand ist keine Fassade), frei mit den Fängen
      const gf = grab.f;
      const inLoggia = grab.part.balconies.some((b) => isRecess(b) && b.facadeWallId === gf.wallId && Math.abs(b.t - gf.t) <= b.width / 2);
      if (so.free || inLoggia) {
        const r = snapOpeningDrag({ part: grab.part, wallId: grab.f.wallId, width: grab.f.width, geom: grab.geom, t0: grab.f.t, exclude: new Set(partner ? [grab.f.id, partner.id] : [grab.f.id]) }, tRaw, so);
        snap = r.snap;
        t = clampWindowT(grab.part, grab.f, r.t);
      } else {
        // Fassadenraster der Seite (Nutzer 13.12.2026): einblenden und die Mitte auf dem untergeordneten Raster einrasten
        const spec = rasterSpecFor(building.properties?.facadeDesign as FacadeDesign | undefined, building.transformation.rotation ?? 0, grab.part, grab.f.wallId);
        t = snapWindowDrag(grab.part, grab.f, tRaw, spec);
        if (!rasterFb || rasterFb.wallId !== grab.f.wallId) rasterFb = { wallId: grab.f.wallId, ticks: rasterTicks(grab.part, grab.f.wallId, spec) };
      }
      grab.op = t === null || Math.abs(t - grab.f.t) < 0.0005 ? null : { op: 'window.move', id: grab.id, t };
    } else {
      // weit weg von der eigenen Wand: auf eine andere Wand eines der beiden Räume (Innentüren) bzw. Wohnungstür auf eine andere Wand zwischen Diele und Treppenhaus
      {
        const tRaw = grab.d.t + alongWall(grab.part, grab.d, q) - grab.s0;
        const dWall = grab.d.wallId;
        const dw = grab.part.walls.find((w) => w.id === dWall);
        if (dw?.kind === 'aussen' && !so.free) {
          // Tür in der Außenwand (EG: Eingänge, Ladentüren; Nutzer 13.12.2026): wie Fenster auf dem Fassadenraster der Seite
          const spec = rasterSpecFor(building.properties?.facadeDesign as FacadeDesign | undefined, building.transformation.rotation ?? 0, grab.part, dw.id);
          const wr = wallRaster(grab.part, dw.id, spec);
          const want = wr ? wr.origin + Math.round((tRaw - wr.origin) / wr.minor) * wr.minor : tRaw;
          grab.op = { op: 'door.move', id: grab.id, t: clampDoorDrag(grab.part, grab.d, Math.round(want * 1000) / 1000) };
          if (!rasterFb || rasterFb.wallId !== dw.id) rasterFb = { wallId: dw.id, ticks: rasterTicks(grab.part, dw.id, spec) };
        } else {
          // längs der Wand; weiter über eine anstoßende Wand hinweg oder um die Ecke: umsetzen (Nutzer 19.12.2026)
          const r = doorDragOp(grab.part, grab.d, grab.geom, q, tRaw, so);
          snap = r.snap;
          grab.op = r.op;
        }
      }
    }
    showSnap(grab.part, snap);
    if (grab.kind === 'balcony' && !grab.edge) {
      // verschieben: Endlage gestrichelt statt Vorschau im Modell (wie Räume)
      balconyDragShapes = balconyShapes(grab, q);
      planEditor.setPreview(building.id, grab.blockIndex, null);
    } else planEditor.setPreview(building.id, grab.blockIndex, grab.op, grab.pre);
    // Live-Werte am Zeiger (Versatz, Tiefen, Länge, Winkel, Pfeiler); eine Zahl macht daraus die Eingabe
    const live = dimOfGrab(grab);
    dim = live && live.fields.length ? { ...live, texts: [], active: 0, changed: 0, editing: false, x: lastPtr.x, y: lastPtr.y } : null;
    return true;
  }
  function editUp(): boolean {
    if (ugDrag) {
      const g = ugDrag;
      ugDrag = null;
      if (g.moved && Math.abs(g.delta) >= 0.05 && ugEdge) moveUgOuterWall(g.delta);
      moved = true;
      return true;
    }
    if (roomPress) {
      const rp = roomPress;
      roomPress = null;
      if (rp.timer) clearTimeout(rp.timer);
      if (roomDrag) {
        const d = roomDrag;
        roomDrag = null;
        dragging = false;
        if (d.hover) applyRoomCand(d.blockIndex, d.part, d.units, d.plan, d.hover);
        else if (!d.plan.candidates.length) noteRoom(roomMoveReasonText(d.plan));
        moved = true;
        return true;
      }
      if (rp.armed) return true;
    }
    if (roomGrab && building) {
      const rg = roomGrab;
      roomGrab = null;
      dragging = false;
      if (rg.moved && rg.ops.length) { editBlock = rg.blockIndex; if (!planEditor.pushGroup(building.id, rg.blockIndex, rg.ops)) planEditor.setPreview(building.id, rg.blockIndex, null); }
      else planEditor.setPreview(building.id, rg.blockIndex, null);
      moved = true;
      return true;
    }
    if (furnGroupGrab && building) {
      const fg = furnGroupGrab;
      furnGroupGrab = null;
      dragging = false;
      if (fg.moved && fg.ops.length) {
        if (!planEditor.pushGroup(building.id, fg.blockIndex, fg.ops)) planEditor.setPreview(building.id, fg.blockIndex, null);
      } else planEditor.setPreview(building.id, fg.blockIndex, null);
      moved = true;
      return true;
    }
    if (multiGrab && building) {
      const mg = multiGrab;
      multiGrab = null;
      dragging = false;
      dim = null;
      const bad = previewReason;
      previewReason = null;
      if (mg.moved && mg.op && !bad) pushOp(mg.blockIndex, mg.op);
      else planEditor.setPreview(building.id, mg.blockIndex, null);
      if (bad) lockReason = bad;
      moved = true;
      return true;
    }
    if (nodeGrab && building) {
      const ng = nodeGrab;
      nodeGrab = null;
      dragging = false;
      snapFb = null;
      dim = null;
      const bad = previewReason;
      previewReason = null;
      if (ng.moved && ng.ops?.length && !bad) planEditor.pushGroup(building.id, ng.blockIndex, ng.ops, ng.ops.length > 1 ? 'room' : undefined);
      else if (ng.moved && ng.op && !bad) pushOp(ng.blockIndex, ng.op);
      else planEditor.setPreview(building.id, ng.blockIndex, null);
      if (bad) lockReason = bad;
      moved = true;
      return true;
    }
    if (endGrab && building) {
      const eg = endGrab;
      endGrab = null;
      dragging = false;
      if (dim && !dim.editing) dim = null;
      if (eg.moved && eg.op && eg.pre?.length) { editBlock = eg.blockIndex; planEditor.pushGroup(building.id, eg.blockIndex, [...eg.pre, eg.op]); }
      else if (eg.moved && eg.op) pushOp(eg.blockIndex, eg.op);
      else planEditor.setPreview(building.id, eg.blockIndex, null);
      moved = true;
      return true;
    }
    if (!grab || !building) return false;
    const g = grab;
    grab = null; rasterFb = null; balconyDragShapes = [];
    dragging = false;
    snapFb = null;
    if (dim && !dim.editing) dim = null;
    if (g.kind === 'balcony' && g.moved && !g.op) {
      planEditor.setPreview(building.id, g.blockIndex, null);
      if (g.blocked) noteRoom(t('No room for a loggia here: the room behind is too narrow.'));
      return true;
    }
    if (g.moved && g.op && g.absorb) {
      editBlock = g.blockIndex;
      if (planEditor.pushGroup(building.id, g.blockIndex, [...(g.pre ?? []), g.op], 'absorb')) noteRoom(t('{into} now reaches the wall ({area} m²); the {from} keeps a door to it.', { into: g.absorb.intoLabel, from: g.absorb.fromLabel, area: formatNumber(g.absorb.areaM2, 1) }));
    } else if (g.moved && g.op && g.pre?.length) { editBlock = g.blockIndex; planEditor.pushGroup(building.id, g.blockIndex, [...g.pre, g.op]); }
    else if (g.moved && g.op && g.collapse) {
      const c = g.collapse;
      if (pushOp(g.blockIndex, g.op) && c.doors.length && collapseMode === 'rotate') {
        // gedrehte Tür: hat sie in der Wand Platz gefunden?
        const now = partsOf(g.blockIndex) ?? [];
        const kept = c.doors.filter((id) => now.some((p) => p.doors.some((d) => d.id === id)));
        noteRoom(kept.length === c.doors.length ? t('Wall aligned; the door now sits in this wall.') : t('Wall aligned; there was no room for the door in this wall, it was removed.'));
      } else if (c.doors.length) noteRoom(t('Wall aligned; the short wall and its door were removed.'));
    }
    else if (g.moved && g.op) pushOp(g.blockIndex, g.op);
    else planEditor.setPreview(building.id, g.blockIndex, null);
    // der folgende Klick gehört zum Bauteil: wegen der Zeigererfassung zielt er auf den Container und würde sonst in
    // editClick den Raum darunter wählen (Auswahl des Möbels ginge verloren)
    moved = true;
    return true;
  }
  /** Klick neben ein Bauteil: Raum wählen (zum Umbenennen) oder Auswahl aufheben */
  function editClick(e: MouseEvent) {
    if (!editing || !building || draw.active) return;
    if ((e.target as Element | null)?.closest?.('[data-fp-kind]')) return;
    const p = toPlan(e.clientX, e.clientY);
    if (!p) return;
    const b = unrot(p.x, p.y);
    const inRing = (ring: { x: number; y: number }[]) => { let c = false; for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) { const a = ring[i], q = ring[j]; if (a.y > b.y !== q.y > b.y && b.x < ((q.x - a.x) * (b.y - a.y)) / (q.y - a.y) + a.x) c = !c; } return c; };
    for (const it of shown) {
      const parts = partsOf(it.blockIndex);
      if (!parts) continue;
      for (const part of parts) for (const r of part.rooms) {
        const hit = r.unitId ? dtoRoomOf(it.variant, part, r.id) : null;
        if (hit && inRing(hit.room.polygon)) {
          planEditor.begin(building.id, it.blockIndex, detailed.find((x) => x.blockIndex === it.blockIndex)!.variant);
          // ⌘/Strg bzw. Umschalt + Klick: Raum zur Mehrfachauswahl (Räume zusammenlegen bzw. löschen)
          if (e.metaKey || e.ctrlKey || e.shiftKey) { toggleMulti(it.blockIndex, 'room', r.id); editBlock = it.blockIndex; return; }
          planEditor.selection = { key: planEditKey(building.id, it.blockIndex), kind: 'room', id: r.id };
          lastRoomPoint = { roomId: r.id, q: toModel(part.frame, b) };
          editBlock = it.blockIndex;
          return;
        }
      }
    }
    // Treppenhaus (Raum ohne Wohnung, ohne Polygon der Variante): über die Fläche des Wandgraphen (Nutzer 27.11.2026)
    for (const it of shown) {
      for (const part of partsOf(it.blockIndex) ?? []) {
        const id = commonRoomAt(part, toModel(part.frame, b));
        if (!id) continue;
        planEditor.begin(building.id, it.blockIndex, detailed.find((x) => x.blockIndex === it.blockIndex)!.variant);
        planEditor.selection = { key: planEditKey(building.id, it.blockIndex), kind: 'room', id };
        editBlock = it.blockIndex;
        return;
      }
    }
    planEditor.selection = null;
    // gesperrtes Bauteil bzw. gesperrter Abschnitt angeklickt: Grund in der Leiste
    lockNote = lockAt(e);
  }

  let press: { x: number; y: number; ox: number; oy: number; id: number } | null = null;
  let moved = false;
  function onPointerDown(e: PointerEvent) {
    moved = false;
    if (editDown(e)) { press = null; return; }
    if (e.button !== 0 && e.button !== 1) return;
    press = { x: e.clientX, y: e.clientY, ox: win.x, oy: win.y, id: e.pointerId };
    moved = false;
  }
  function onPointerMove(e: PointerEvent) {
    if (editMove(e)) return;
    if (!press || e.pointerId !== press.id) return;
    const dx = e.clientX - press.x, dy = e.clientY - press.y;
    if (!moved && Math.hypot(dx, dy) < 4) return;
    if (!moved) {
      moved = true;
      dragging = true;
      (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    }
    const s = svgEl?.getScreenCTM()?.a ?? 1;
    origin = clampOrigin({ x: press.ox - dx / s, y: press.oy - dy / s }, zoom);
  }
  function onPointerUp(e: PointerEvent) {
    if (editUp()) return;
    if (press && e.pointerId === press.id) {
      press = null;
      dragging = false;
    }
  }
  /** a drag must not select the unit under the cursor */
  function swallowDragClick(e: MouseEvent) {
    if (moved) {
      e.stopPropagation();
      e.preventDefault();
      moved = false;
    }
  }
  function onKey(e: KeyboardEvent) {
    if (editing && building && activeBlock !== null) {
      if (roomDrag && e.key === 'Escape') { roomDrag = null; roomPress = null; dragging = false; e.preventDefault(); return; }
      const z = e.key.toLowerCase() === 'z' && (e.metaKey || e.ctrlKey);
      if (z && e.shiftKey) { planEditor.redo(building.id, activeBlock); e.preventDefault(); return; }
      if (z) { planEditor.undo(building.id, activeBlock); e.preventDefault(); return; }
      // offene Maßeingabe, Fokus noch nicht im Feld (schnelles Tippen gleich nach der ersten Ziffer): Tasten gehen ins Feld, Enter übernimmt
      // die getippten Werte – sonst öffnete jede Ziffer die Eingabe neu und Enter schloss den Wandzug ohne sie ab (planDimKeys.ts)
      if (dim?.editing && !(e.target instanceof HTMLInputElement)) {
        const r = dimKey({ texts: dim.texts, active: dim.active }, e);
        if (r.kind !== 'ignore') {
          e.preventDefault();
          if (r.kind === 'commit') dimCommit();
          else if (r.kind === 'cancel') dimCancel();
          else { const changed = r.texts[r.active] !== dim.texts[r.active] ? r.active : dim.changed; dim = { ...dim, texts: r.texts, active: r.active, changed }; dimPreview(); }
          return;
        }
      }
      // E1: Maßeingabe – eine Zahl (bzw. Tab) beim Ziehen, mit gewähltem Bauteil oder beim Wandeinfügen öffnet die Eingabe am Zeiger
      if (!e.metaKey && !e.ctrlKey && !e.altKey && (DIM_OPEN_KEY.test(e.key) || (e.key === 'Tab' && !e.shiftKey)) && openDim(e.key === 'Tab' ? null : e.key)) { e.preventDefault(); return; }
      // E3 Zeichnen: Enter/Rücktaste/Esc im Werkzeug
      if (draw.active && !e.metaKey && !e.ctrlKey) {
        if (e.key === 'Enter') { commitDraw(draw.enter()); e.preventDefault(); return; }
        if (e.key === 'Backspace' || e.key === 'Delete') { draw.back(); dim = null; e.preventDefault(); return; }
        if (e.key === 'Escape') { if (draw.busy) commitDraw(draw.keep()); else selectDrawTool(null); dim = null; snapFb = null; e.preventDefault(); return; }
      }
      // Werkzeuge per Kürzel (V Auswahl, W Wand, N Rechteck, P Polygon, L Hilfslinie, D Messen)
      if (!e.metaKey && !e.ctrlKey && !e.altKey && !e.shiftKey && !grab && !nodeGrab && !endGrab && !rotMode.active) {
        const d = DRAW_TOOLS.find((x) => x.key === e.key.toUpperCase());
        if (d && (d.tool !== null || draw.active)) { selectDrawTool(d.tool); e.preventDefault(); return; }
      }
      if (e.key === 'Escape') {
        // Ziehen abbrechen: die Vorschau entfällt, das Bauteil bleibt gewählt
        if (roomGrab) { const rg = roomGrab; roomGrab = null; dragging = false; moved = true; planEditor.setPreview(building.id, rg.blockIndex, null); }
        if (furnGroupGrab) { const fg = furnGroupGrab; furnGroupGrab = null; dragging = false; moved = true; planEditor.setPreview(building.id, fg.blockIndex, null); }
        if (multiGrab) { const mg = multiGrab; multiGrab = null; dragging = false; moved = true; dim = null; previewReason = null; planEditor.setPreview(building.id, mg.blockIndex, null); }
        else if (nodeGrab) { const ng = nodeGrab; nodeGrab = null; dragging = false; moved = true; snapFb = null; dim = null; previewReason = null; planEditor.setPreview(building.id, ng.blockIndex, null); }
        else if (grab) { const g = grab; grab = null; rasterFb = null; balconyDragShapes = []; dragging = false; moved = true; snapFb = null; dim = null; planEditor.setPreview(building.id, g.blockIndex, null); }
        else if (endGrab) { const eg = endGrab; endGrab = null; dragging = false; moved = true; dim = null; planEditor.setPreview(building.id, eg.blockIndex, null); }
        else if (rotMode.active) cancelRotate();
        else if (tool) cancelTool();
        else planEditor.selection = null;
        e.preventDefault();
        return;
      }
      // Drehmodus: R dreht um 90° weiter, B wählt den Drehpunkt neu, Enter übernimmt
      if (rotMode.active && !e.metaKey && !e.ctrlKey) {
        const k = e.key.toLowerCase();
        if (k === 'r') { rotPreview(rotMode.step(90)); e.preventDefault(); return; }
        if (k === 'b') { rotMode.pickPivot(); rotPreview(null); e.preventDefault(); return; }
        if (e.key === 'Enter') { const tg = rotMode.target; const op = rotMode.op(); const bad = tg?.wallId ? previewReason : null; rotMode.cancel(); snapFb = null; dim = null; previewReason = null; if (bad && tg) { lockReason = bad; planEditor.setPreview(building.id, tg.blockIndex, null); } else if (tg && op) pushOp(tg.blockIndex, op); e.preventDefault(); return; }
      }
      if (tool) {
        if (e.key.toLowerCase() === 'r') { turnTool(); e.preventDefault(); return; }
      } else {
        // Entf löscht, was gewählt ist: Möbel, Wand (zwischen Räumen derselben Wohnung), Innentür, Fenster oder Raum (mit dem Nachbarn
        // verbunden) – bei Mehrfachauswahl alle gewählten als ein Schritt (Nutzer 9.12.2026)
        if ((e.key === 'Delete' || e.key === 'Backspace') && sel && !(sel.kind === 'room' && sel.common)) {
          if (removeMultiSel()) { e.preventDefault(); return; }
          if (sel.kind === 'room') removeRoomSel();
          else if (sel.kind === 'furniture') removeSel();
          else if (sel.kind === 'wall') removeWallSel();
          else if (sel.kind === 'door') removeDoorSel();
          else if (sel.kind === 'window') removeWindowSel();
          e.preventDefault();
          return;
        }
        // R: Drehmodus (Winkel folgt dem Zeiger, Klick übernimmt); Umschalt+R: 90° wie bisher
        if (e.key.toLowerCase() === 'r' && !e.metaKey && !e.ctrlKey && sel?.kind === 'furniture') { if (e.shiftKey) rotateSel(); else startRotate(false); e.preventDefault(); return; }
        if (e.key.toLowerCase() === 'r' && !e.metaKey && !e.ctrlKey && !e.shiftKey && sel?.kind === 'wall') { startWallRotate(); e.preventDefault(); return; }
        if (e.key.toLowerCase() === 'd' && (e.metaKey || e.ctrlKey) && sel?.kind === 'furniture') { duplicateSel(); e.preventDefault(); return; }
        if (e.key.toLowerCase() === 'k' && !e.metaKey && !e.ctrlKey && !e.shiftKey && sel?.kind === 'wall') { insertBend(lastPtr.cx, lastPtr.cy); e.preventDefault(); return; }
        if (e.key.startsWith('Arrow') && (nudgeFurnitureMulti(e.key, e.shiftKey) || nudgeMulti(e.key, e.shiftKey) || nudgeWall(e.key, e.shiftKey) || nudgeSel(e.key, e.shiftKey))) { e.preventDefault(); return; }
      }
    }
    const step = win.w * 0.12;
    if (e.key === '+' || e.key === '=') zoomAt(1.4);
    else if (e.key === '-') zoomAt(1 / 1.4);
    else if (e.key === '0') fit();
    else if (e.key.startsWith('Arrow') && zoom > 1) {
      const dx = e.key === 'ArrowLeft' ? -step : e.key === 'ArrowRight' ? step : 0;
      const dy = e.key === 'ArrowUp' ? -step : e.key === 'ArrowDown' ? step : 0;
      origin = clampOrigin({ x: win.x + dx, y: win.y + dy }, zoom);
    } else return;
    e.preventDefault();
  }

  /** Bearbeitungsmodus: Tasten auch ohne Fokus im Plan (Fokus auf Leiste, Panel o. Ä.); Eingabefelder behalten ihre Tasten */
  function onWindowKey(e: KeyboardEvent) {
    if (!editing) return;
    const el = e.target as HTMLElement | null;
    if (el && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.tagName === 'SELECT' || el.isContentEditable)) return;
    if (el?.closest?.('.canvas')) return; // dort fängt onKey selbst
    if (document.querySelector('[role="dialog"][aria-modal="true"]')) return;
    onKey(e);
  }

  /** north on the sheet (degrees, clockwise from up) = gemeinsame Blattdrehung */
  const north = $derived((theta * 180) / Math.PI);
  // Ausrichtung (Nutzer 11.12.2026): Nordpfeil-Klick nordet (nochmals: zurück zum Bildschirmrand), Drehen nach Winkel
  let turnOpen = $state(false);
  const setViewDeg = (v: number | null) => {
    plan.viewDeg = v === null ? null : Math.round((((v % 360) + 540) % 360 - 180) * 10) / 10;
  };
  const toggleNorth = () => setViewDeg(plan.viewDeg === 0 ? null : 0);
  const scaleBar = $derived(Number.isFinite(box.minX) ? { x: box.minX, y: box.maxY + 1.8 } : null);
  // eine Schriftgröße für alle Häuser (gemeinsame Arbeitsfläche): Maßstab eines Hauses, nicht des ganzen Blatts
  const fs0 = $derived(Number.isFinite(box.minX) ? Math.max(0.5, Math.min(1.2, (box.maxX - box.minX) / 36)) : 0.8);
  /** lettering grows slower than the plan, so zooming in makes room for labels */
  // … bis 16-fach; darüber bleibt sie am Bildschirm gleich groß (CAD-Zoom bis 0,2 m Bildbreite, die Schrift wüchse sonst über die Räume)
  const FS_ZOOM_CAP = 16;
  // Zoom für die Schrift in Achtel-Oktaven gestuft: sonst setzte jeder Mausradschritt alle Raumbeschriftungen neu (roomLabelLayout)
  const fsZoom = $derived(Math.pow(2, Math.round(Math.log2(zoom) * 8) / 8));
  const fs = $derived(fsZoom <= FS_ZOOM_CAP ? fs0 / Math.pow(fsZoom, 0.6) : (fs0 / Math.pow(FS_ZOOM_CAP, 0.6)) * (FS_ZOOM_CAP / fsZoom));
  /** Beschriftung der übrigen Häuser: wie im Einzelhaus (Übersicht: Maßstab eines Hauses, nicht des ganzen Blatts) */
  const ctxFs = $derived(fs);
  /** width and height of a ring on the sheet */
  const span = (r: Ring): [number, number] => {
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    for (const [x, y] of r) {
      const [X, Y] = rot(x, y);
      minX = Math.min(minX, X); minY = Math.min(minY, Y); maxX = Math.max(maxX, X); maxY = Math.max(maxY, Y);
    }
    return [maxX - minX, maxY - minY];
  };
  /** a label is drawn only where it fits its room (Geist ≈ 0.54 em per character) */
  const fits = (text: string, size: number, r: Ring, lines = 1) => {
    const [w, h] = span(r);
    return text.length * size * 0.54 + size * 0.6 <= w && lines * size * 1.3 <= h;
  };
  const floorLabel = floorName;
  const WET = new Set(['bath', 'wc']);

  let svgEl: SVGSVGElement | undefined = $state();
  async function exportDxf() {
    if (!building) return;
    const b = building;
    const env = await floorPlanEnv();
    // eine DXF-Datei je Geschoss (Nutzer 15.12.2026: in Vectorworks je Geschoss eine Konstruktionsebene)
    const prefix = `${safeName(objectLabel(b))}-${safeName(t('Floor plans'))}`;
    downloadBlob(new Blob([makeZip(floorPlanEntries(b, prefix, { label: (x) => t(x), env })) as BlobPart], { type: 'application/zip' }), `${prefix}-DXF.zip`);
  }
  /**
   * Schema im dunklen Modus (Nutzer 07.12.2026, „wie im How-to“ der Website): Wohnungsflächen durchscheinend auf dunklem Grund,
   * helle Kanten und Schrift. Detaillierte Grundrisse bleiben Papier. Die SVG-Ausgabe ist immer hell (`paper`).
   */
  let paper = $state(false);
  const dk = $derived(theme.dark && !paper);
  const SK = $derived(dk ? PAL_DARK : PAL);
  const unitOp = $derived(dk ? 0.4 : 1);
  function exportSvg() {
    if (!svgEl) return;
    flushSync(() => (paper = true));
    const clone = svgEl.cloneNode(true) as SVGSVGElement;
    paper = false;
    clone.setAttribute('xmlns', 'http://www.w3.org/2000/svg');
    clone.setAttribute('viewBox', baseVb);
    // der Auswahlrahmen gehört zur Bedienung, nicht in die Planausgabe
    clone.querySelectorAll('.plan-sel').forEach((n) => n.remove());
    const blob = new Blob([new XMLSerializer().serializeToString(clone)], { type: 'image/svg+xml' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `${(building ? objectLabel(building) : 'plan').replace(/[^\w-]+/g, '_')}_${floorLabel(plan.floor).replace(/\W+/g, '')}.svg`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  }
  /** Raum-Aktionen „…“ (tauschen, versetzen, löschen und verbinden) aufgeklappt – Dok. 74 §12 */
  let roomMore = $state(false);
</script>

<svelte:window onkeydown={onWindowKey} />

{#if allBuildings.length || (fp && building)}
  <section bind:this={sheetEl} class="sheet" class:with-panel={ws.panelOpen} class:with-inspector={!!ws.selected} aria-label={t('Floor plan')}>
    {#if lockTip}<div id="plan-lock-tip" class="lock-tip" role="tooltip" style:left="{Math.max(8, Math.min(lockTip.x + 14, (sheetEl?.clientWidth ?? 9999) - 300))}px" style:top="{lockTip.y + 14}px">{t(LOCK_TEXT[lockTip.reason])}</div>{/if}
    <header class="bar">
      <Icon name="step-plans" size={16} />
      {#if overview || !building}
        <span class="title">{t('All houses')}</span>
        <span class="floor">{floorLabel(plan.floor)}</span>
        {#if houses.some((h) => h.busy)}
          <span class="mode mode-interim busy"><span class="pulse" aria-hidden="true"></span>{t('Calculating floor plans …')}</span>
        {/if}
      {:else}
        <!-- Nutzer 12.12.2026: keine Ansicht je Haus mehr – ein Blatt für alle, die Wahl eines Hauses dreht nur den Plan -->
        <span class="title">{allBuildings.length > 1 ? t('All houses') : objectLabel(building)}</span>
        <span class="floor">{floorLabel(plan.floor)}</span>
        <span class="mode mode-{mode}" class:busy={calculating}>
          {#if calculating}<span class="pulse" aria-hidden="true"></span>{/if}
          {calculating ? (fpJob?.status === 'queued' ? t('Waiting for a free calculation slot …') : t('Calculating floor plans …')) : mode === 'final' ? t('Floor plan') : t('Preview: unit outlines')}
        </span>
      {/if}
      <span class="spacer"></span>
      {#if groundLv}<span class="room-colors"><Toggle checked={showUpper} label={t('Upper floor dashed')} onchange={(v) => (showUpper = v)} /></span>{/if}
      <span class="room-colors"><Toggle checked={plan.layers.roomColors} label={t('Room colours')} onchange={(v) => plan.setRoomColors(v)} /></span>
      <span class="legend">
        {#each legendTypes as ty (ty)}
          <span class="lg"><span class="lg-sw" style:background={unitTypeColor(ty, order)} aria-hidden="true"></span>{t(ty)}</span>
        {/each}
        {#if hasNoFit}
          <span class="lg"><svg width="18" height="12" aria-hidden="true"><rect x="1" y="1" width="16" height="10" fill={PAL.graphite100} fill-opacity="0.08" stroke={PAL.graphite100} stroke-width="1.4" stroke-dasharray="4 2" /></svg>{t('not plannable')}</span>
        {/if}
      </span>
      {#if anyEdited && !editing}<span class="edited-tag">{t('Edited')}</span>{/if}
      {#if canDivide}
        {#if dividing && building && divisionBlocks.some((k) => hasUserDivision(building, k))}<Button size="small" variant="ghost" icon="refresh" onclick={resetDivision}>{t('Automatic division')}</Button>{/if}
        <Button size="small" variant={dividing ? 'primary' : 'secondary'} icon={dividing ? 'check' : 'division'} onclick={() => { dividing = !dividing; mergeFrom = null; }} data-testid="division-edit-toggle">{dividing ? t('Done') : t('Edit division')}</Button>
      {/if}
      {#if plan.floor < 0 && garagesPending()}<span class="garage-wait" role="status">{t('Planning underground garage …')}</span>{/if}
      {#if canEdit && !editing}<span title={t('Edit floor plan')}><Button size="small" variant="primary" icon="pencil" onclick={startEditing}>{t('Edit plan')}</Button></span>{/if}
      {#if viewLock && !editing}
        <!-- gesperrte Ansicht: Knopf ausgegraut, der Grund beim Überfahren bzw. Anklicken -->
        <!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
        <span class="edit-locked" title={t(LOCK_TEXT[viewLock])} onpointerenter={(e) => showLockTip(viewLock, e.clientX, e.clientY + 18)} onpointerleave={() => (lockTip = null)} onclick={(e) => showLockTip(viewLock, e.clientX, e.clientY + 18)}><Button size="small" variant="secondary" icon="pencil" disabled aria-describedby="plan-lock-tip">{t('Edit plan')}</Button></span>
      {/if}
      <IconButton size="small" icon="download" label={t('Export floor as SVG')} placement="bottom" onclick={exportSvg} />
      {#if selfMain}<IconButton size="small" icon="cad" label={t('Export all floors as DXF (CAD)')} placement="bottom" onclick={exportDxf} />{/if}
      <IconButton size="small" icon="cube" label={t('Show 3D model')} placement="bottom" onclick={() => plan.setSheet(false)} />
    </header>
    <!-- svelte-ignore a11y_no_noninteractive_tabindex, a11y_no_noninteractive_element_interactions -->
    <!-- Planfläche bleibt Papier: auch im dunklen Modus hell (Farbkonzept B) -->
    <div
      class="canvas"
      data-theme="light"
      bind:this={canvasEl}
      bind:clientWidth={canvasW}
      bind:clientHeight={canvasH}
      class:dragging
      class:editing
      class:zoomed={zoom > 1}
      role="application"
      aria-label={t('Floor plan, zoom with the mouse wheel, drag to move')}
      tabindex="0"
      use:wheelZoom
      onpointerdown={onPointerDown}
      onpointermove={onPointerMove}
      onpointerup={onPointerUp}
      onpointercancel={onPointerUp}
      onpointerleave={() => (lockTip = null)}
      onclickcapture={swallowDragClick}
      onclick={editClick}
      ondblclick={(e) => (editing ? (draw.active ? commitDraw(draw.enter()) : onWall(e.clientX, e.clientY) && insertBend(e.clientX, e.clientY)) : zoom > 1 ? fit() : zoomAt(2.5, e.clientX, e.clientY))}
      onkeydown={onKey}
    >
      <svg bind:this={svgEl} class:calculating viewBox={vb} preserveAspectRatio="xMidYMid meet" role="img" aria-label={t('Floor plan')} font-family="Geist Variable, Geist, sans-serif">
        <defs>
          <!-- Dachaufsicht unter einem zurückgesetzten Geschoss (Dachterrasse): helle Fläche mit weiter Schraffur -->
          <pattern id="roof-hatch" width="1.2" height="1.2" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
            <rect width="1.2" height="1.2" fill={SK.fog25} />
            <line x1="0" y1="0" x2="0" y2="1.2" stroke={dk ? PAL_DARK.fog100 : PAL.graphite25} stroke-width="0.06" />
          </pattern>
          <pattern id="core-hatch" width="0.6" height="0.6" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
            <!-- Treppenkern heller (Nutzer 26.11.) -->
            <rect width="0.6" height="0.6" fill={SK.fog25} />
            <line x1="0" y1="0" x2="0" y2="0.6" stroke={dk ? PAL_DARK.fog100 : PAL.graphite25} stroke-width="0.12" />
          </pattern>
        </defs>
        {#snippet ugOthers()}
          {#each ugHouses as h (h.b.id)}
            <!-- svelte-ignore a11y_click_events_have_key_events -->
            {#if h.clip}<clipPath id="{clipId}-ug-{h.b.id.replace(/[^0-9a-z]/gi, '-')}"><path d={h.clip} /></clipPath>{/if}
            <g class="house" role="button" tabindex="0" aria-label={objectLabel(h.b)} clip-path={h.clip ? `url(#${clipId}-ug-${h.b.id.replace(/[^0-9a-z]/gi, '-')})` : undefined} onclick={() => openHouse(h.b.id)} onkeydown={(e) => e.key === 'Enter' && openHouse(h.b.id)}>
              <DetailedPlanLayer items={h.det} tf={h.tf} fs={ctxFs} labels={plan.layers.labels} roomColors={plan.layers.roomColors} {order} selectedKey={null} onselect={() => openHouse(h.b.id)} />
              <GarageMarksLayer garages={h.lv.garages} tf={h.tf} ink={SK.graphite100} fill={SK.fog10} />
            </g>
          {/each}
        {/snippet}
        {#snippet upperOthers()}
          {#each houses as h, hi (h.b.id)}
            {#if h.eg}
              <!-- svelte-ignore a11y_click_events_have_key_events -->
              <g class="house" role="button" tabindex="0" aria-label={objectLabel(h.b)} onclick={() => openHouse(h.b.id)} onkeydown={(e) => e.key === 'Enter' && openHouse(h.b.id)}>
                <GroundFloorLayer gp={h.eg.gp} plans={h.eg.plans} wallT={h.eg.wallT} tf={h.tf} fs={ctxFs} labels={plan.layers.labels} roomColors={plan.layers.roomColors} hatch="core-hatch" />
              </g>
            {:else if h.fp}
              {@const hfp = h.fp}
              <!-- svelte-ignore a11y_click_events_have_key_events -->
              <g class="house" role="button" tabindex="0" aria-label={objectLabel(h.b)} onclick={() => openHouse(h.b.id)} onkeydown={(e) => e.key === 'Enter' && openHouse(h.b.id)} onmouseenter={() => (hoverHouse = h.b.id)} onmouseleave={() => hoverHouse === h.b.id && (hoverHouse = null)} onfocus={() => (hoverHouse = h.b.id)} onblur={() => hoverHouse === h.b.id && (hoverHouse = null)}>
                <!-- Dachaufsicht wie beim gewählten Haus (Nutzer 12.12.2026: „die Dachaufsicht ist nur in der Ansicht des jeweiligen Gebäudes sichtbar“) -->
                {#each hfp.roofs ?? [] as r, i (i)}<path class="roof-below" d={dTf(r, h.tf)} fill="url(#roof-hatch)" stroke={SK.graphite100} stroke-width="0.8" vector-effect="non-scaling-stroke" pointer-events="none"><title>{t('Roof terrace')}</title></path>{/each}
                <!-- niedrigere Hausteile ohne dieses Geschoss: schlichte Dachaufsicht ohne Kerne (Nutzer 17.12.2026) -->
                {#each hfp.lowerRoofs ?? [] as r, i (i)}<path class="roof-lower" d={dTf(r.ring, h.tf)} fill={SK.fog10} stroke={SK.graphite100} stroke-width="0.8" vector-effect="non-scaling-stroke" pointer-events="none"><title>{t('Roof')} {roman(r.top + 1)}</title></path>{/each}
                <path d={hfp.outline.map((r) => dTf(r, h.tf)).join(' ')} fill={SK.white} fill-rule="evenodd" stroke={SK.graphite100} stroke-width="1.6" vector-effect="non-scaling-stroke" />
                {#each hfp.units.filter((u) => !h.done.has(u.blockIndex)) as u, ui (u.key)}
                  <path d={u.rings.map((r) => dTf(r, h.tf)).join(' ')} fill={unitTypeColor(u.type, order)} fill-opacity={unitOp} stroke={SK.graphite100} stroke-width="0.8" vector-effect="non-scaling-stroke" />
                  {#if h.busy}
                    <!-- Rechen-Animation wie im Einzelhaus (Nutzer 10.12.2026: auch in „Alle Häuser“) -->
                    {@const cid = `${clipId}-${h.b.id.replace(/[^0-9a-z]/gi, '-')}-${u.key.replace(/[^0-9a-z]/gi, '-')}`}
                    <clipPath id={cid}><path d={u.rings.map((r) => dTf(r, h.tf)).join(' ')} /></clipPath>
                    <g class="trial" clip-path="url(#{cid})" pointer-events="none" aria-hidden="true">
                      {#each trialLines(u.ring, u.key, hi * 7 + ui, h.tf) as ln, k (k)}
                        <line x1={ln.x1} y1={ln.y1} x2={ln.x2} y2={ln.y2} stroke-width={px * 1.6} style:--len={ln.len} style:animation-delay="{ln.delay.toFixed(2)}s" />
                      {/each}
                    </g>
                  {/if}
                  {#if u.fit && !u.fit.ok}
                    <path class="nofit" d={u.rings.map((r) => dTf(r, h.tf)).join(' ')} fill={PAL.graphite100} fill-opacity="0.08" stroke={PAL.graphite100} stroke-width="1.6" stroke-dasharray="5 3" vector-effect="non-scaling-stroke" pointer-events="none" />
                  {/if}
                {/each}
                {#if h.det.length}
                  <DetailedPlanLayer items={h.det} tf={h.tf} fs={ctxFs} labels={plan.layers.labels} roomColors={plan.layers.roomColors} {order} selectedKey={null} onselect={() => openHouse(h.b.id)} />
                  {#if h.gp}
                    <!-- EG: Stützen und Briefkästen wie beim gewählten Haus -->
                    <g pointer-events="none">
                      {#each h.gp.blocks as gb, gi (gi)}
                        {#each gb.columns as r, i (i)}<path d={dTf(r, h.tf)} fill={SK.white} stroke={SK.graphite100} stroke-width="0.8" vector-effect="non-scaling-stroke" />{/each}
                        {#each gb.mailboxes as m, i (i)}<path d={dTf(m.ring, h.tf)} fill={SK.graphite50} stroke={SK.graphite100} stroke-width="0.6" vector-effect="non-scaling-stroke" />{/each}
                      {/each}
                    </g>
                  {/if}
                {:else}
                  {#each hfp.cores as r, i (i)}
                    <path d={dTf(r, h.tf)} fill="url(#core-hatch)" stroke={SK.graphite100} stroke-width="1" vector-effect="non-scaling-stroke" />
                  {/each}
                {/if}
                <path class="house-hit" d={hfp.outline.map((r) => dTf(r, h.tf)).join(' ')} fill="transparent" stroke="transparent" stroke-width="2" vector-effect="non-scaling-stroke" />
              </g>
            {/if}
          {/each}
          <!-- Hausname nur beim Darüberfahren bzw. Fokus (Nutzer 03.12.2026: verdeckt sonst die Grundrisse) -->
          {#each houses as h (h.b.id)}
            {#if h.fp?.outline[0] && hoverHouse === h.b.id}
              {@const c = h.tf(...labelPoint(h.fp.outline[0]))}
              <g class="house-label" pointer-events="none">
                <rect x={c[0] - fs * 2.6} y={c[1] - fs * 0.95} width={fs * 5.2} height={fs * 1.45} rx={fs * 0.35} fill={PAL.graphite100} fill-opacity="0.86" />
                <text x={c[0]} y={c[1] + fs * 0.12} font-size={fs * 0.85} text-anchor="middle" fill={PAL.white} font-weight="600">{objectLabel(h.b)}</text>
              </g>
            {/if}
          {/each}
        {/snippet}
        <!-- Grundstück, Umgebung und Rampen einmal für alle Häuser (EG, wie bisher das EG-Blatt) -->
        {#if siteLayer}
          {#each siteLayer.context as r, i (i)}<path d={pathOf(r)} fill={SK.fog25} stroke={SK.graphite50} stroke-width="0.6" vector-effect="non-scaling-stroke" pointer-events="none" />{/each}
          {#each siteLayer.site as r, i (i)}<path d={pathOf(r)} fill="none" stroke={SK.graphite100} stroke-width="1.6" stroke-dasharray="10 3 2 3" vector-effect="non-scaling-stroke" pointer-events="none" />{/each}
        {/if}
        <!-- alle Häuser auf derselben Arbeitsfläche (Nutzer 11.12.2026), ein Klick wählt das Haus und dreht das Blatt dazu -->
        {#if plan.floor < 0}{@render ugOthers()}{:else}{@render upperOthers()}{/if}
        <!-- Rampe der Tiefgarage: unter dem Plan; mit EG-Grundriss darüber, sonst verdecken Wände und Räume sie (Nutzer 16.12.2026) -->
        {#snippet rampLayer()}
          {#each siteLayer?.ramps ?? [] as rm, i (i)}
            <g pointer-events="none">
              {#if rm.outline}
                <!-- Bogen und gerades Stück als eine Fläche, ohne Stoßkante (Nutzer 13.12.2026) -->
                <path d={pathOf(rm.outline)} fill={SK.fog10} stroke={SK.graphite100} stroke-width="1" vector-effect="non-scaling-stroke"><title>{t('Curved ramp')}</title></path>
              {:else}
                {#if rm.bend}
                  <path d={pathOf(rm.bend)} fill={SK.fog10} stroke={SK.graphite100} stroke-width="1" vector-effect="non-scaling-stroke"><title>{t('Curved ramp')}</title></path>
                {/if}
                <path d={pathOf(rm.ring)} fill={SK.fog10} stroke={SK.graphite100} stroke-width="1" vector-effect="non-scaling-stroke"><title>{t('Garage ramp')}</title></path>
              {/if}
              <path d={rm.lanes.centre.map((p, k) => `${k ? 'L' : 'M'}${p[0].toFixed(3)} ${p[1].toFixed(3)}`).join(' ')} fill="none" stroke={SK.graphite75} stroke-width="0.9" stroke-dasharray={rm.lanes.twoLane ? '6 4' : '10 3 2 3'} vector-effect="non-scaling-stroke" />
              {#each rm.lanes.arrows as a, k (k)}
                {#if a.shaft.length}<path d={a.shaft.map((p, j) => `${j ? 'L' : 'M'}${p[0].toFixed(3)} ${p[1].toFixed(3)}`).join(' ')} fill="none" stroke={SK.graphite100} stroke-width="0.6" stroke-opacity="0.35" vector-effect="non-scaling-stroke" />{/if}
                <path d={a.head} fill={SK.graphite100} fill-opacity="0.35" stroke="none" />
              {/each}
              {#if rm.covered && rm.cut && rm.coverLabel}
                <path d={pathOf(rm.covered)} fill="none" stroke={SK.graphite100} stroke-width="1" stroke-dasharray="6 3" vector-effect="non-scaling-stroke"><title>{t('Garage ramp below the ground-floor slab (clear height 2.10 m)')}</title></path>
                <line x1={rm.cut[0][0]} y1={rm.cut[0][1]} x2={rm.cut[1][0]} y2={rm.cut[1][1]} stroke={SK.graphite100} stroke-width="1.6" vector-effect="non-scaling-stroke" />
                <text x={rm.coverLabel[0]} y={rm.coverLabel[1]} font-size={fs * 0.5} text-anchor="middle" fill={SK.graphite50} paint-order="stroke" stroke={SK.white} stroke-width={fs * 0.2}>{t('Ramp covered')}</text>
              {/if}
              <text x={rm.label[0]} y={rm.label[1]} font-size={fs * 0.6} text-anchor="middle" fill={SK.graphite100} paint-order="stroke" stroke={SK.white} stroke-width={fs * 0.2}>{t('Garage ramp')}</text>
            </g>
          {/each}
        {/snippet}
        {#if siteLayer && !groundGp}{@render rampLayer()}{/if}
        {#if fp && selfMain}
        <!-- Wände weiß mit dunkler Kontur: ein Gebäudeumriss (Höfe als Löcher), Wohnungen mit Kontur darauf (Nutzer 11.11.2026) -->
        <!-- Stufe 5: Graphite-Kante um den Sonnen-/Lärmstreifen, damit er sich von orangen Wohnungen abhebt -->
        {#each envEdges as eb, i (i)}<path d={d(eb.quad.map((q) => [q.x, q.y] as [number, number]))} fill={PAL.graphite100} stroke="none" pointer-events="none" />{/each}
        {#each envBands as eb, i (i)}
          <path class="env-band" d={d(eb.quad.map((q) => [q.x, q.y] as [number, number]))} fill={eb.color} stroke={eb.color} stroke-width="0.4" vector-effect="non-scaling-stroke"><title>{originLabel(eb.origin, environmentData.bandMode === 'sun' ? 'sun' : 'noise')}</title></path>
        {/each}
        <!-- Dachaufsicht des Geschosses darunter (Nutzer 12.12.2026): neben dem zurückgesetzten Geschoss bleibt die Dachterrasse sichtbar -->
        {#each fp.roofs ?? [] as r, i (i)}<path class="roof-below" d={d(r)} fill="url(#roof-hatch)" stroke={SK.graphite100} stroke-width="0.8" vector-effect="non-scaling-stroke" pointer-events="none"><title>{t('Roof terrace')}</title></path>{/each}
        <!-- niedrigere Hausteile ohne dieses Geschoss: schlichte Dachaufsicht ohne Kerne (Nutzer 17.12.2026) -->
        {#each fp.lowerRoofs ?? [] as r, i (i)}<path class="roof-lower" d={d(r.ring)} fill={SK.fog10} stroke={SK.graphite100} stroke-width="0.8" vector-effect="non-scaling-stroke" pointer-events="none"><title>{t('Roof')} {roman(r.top + 1)}</title></path>{/each}
        {#each (fp.lowerRoofs ?? []).filter((r) => r.label) as r, i (i)}
          {@const c = rot(...r.label!)}
          <text class="roof-level" x={c[0]} y={c[1]} font-size={fs * 0.7} text-anchor="middle" fill={SK.graphite75} pointer-events="none">{roman(r.top + 1)}</text>
        {/each}
        <path d={rp(fp.outline)} fill={SK.white} fill-rule="evenodd" stroke={SK.graphite100} stroke-width="1.6" vector-effect="non-scaling-stroke" />
        {#each zoned as { u, s } (u.key)}
          <g class="unit" class:sel={plan.unitKey === u.key} class:nofit={u.fit && !u.fit.ok} role="button" tabindex="0" aria-label={`${t(u.type)} ${formatNumber(u.nia, 0)} m²${u.fit && !u.fit.ok ? `, ${t('not plannable')}` : ''}`} onclick={() => (plan.unitKey = plan.unitKey === u.key ? null : u.key)} onkeydown={(e) => e.key === 'Enter' && (plan.unitKey = u.key)}>
            <path d={u.rings.length === 1 ? d(u.ring) : tp(u.tris)} fill={SK.white} stroke="none" />
            <path d={u.rings.length === 1 ? d(u.ring) : tp(u.tris)} fill={unitTypeColor(u.type, order)} fill-opacity={unitOp} stroke="none" />
            {#if u.fit && !u.fit.ok}
              <path d={u.rings.length === 1 ? d(u.ring) : tp(u.tris)} fill={PAL.graphite100} fill-opacity="0.08" stroke="none" pointer-events="none" />
              <path d={rp(u.rings)} fill="none" stroke={PAL.graphite100} stroke-width="1.6" stroke-dasharray="5 3" vector-effect="non-scaling-stroke" pointer-events="none" />
            {/if}
            {#if s}
              {#each s.rooms as rm, k (k)}
                <path d={d(rm.ring)} fill={plan.layers.roomColors ? roomFill(rm.kind) : dk ? 'none' : PAL.white} stroke={rm.ok ? SK.graphite75 : SK.graphite100} stroke-width={rm.ok ? 0.8 : 1.4} stroke-dasharray={rm.ok ? undefined : '4 2'} vector-effect="non-scaling-stroke" />
                {#if plan.layers.labels}
                  {@const c = centroid(rm.ring)}
                  {@const area = `${formatNumber(rm.area, 1)} m²`}
                  {@const lay = roomLabelLayout(t(rm.label), undefined, area, (text, size, lines) => fits(text, size, rm.ring, lines), { name: fs * 0.72, area: fs * 0.62 })}
                  {#if lay}
                    {@const y = roomLabelBaselines(lay)}
                    {#each lay.lines as ln, j (j)}
                      <text x={c[0]} y={c[1] + y.names[j]} font-size={lay.size} text-anchor="middle" fill={SK.graphite100}>{ln}</text>
                    {/each}
                    <text x={c[0]} y={c[1] + y.area} font-size={lay.areaSize} text-anchor="middle" fill={SK.graphite75}>{area}</text>
                  {/if}
                {/if}
              {/each}
            {:else}
              <!-- auch neben fertigen Grundrissen: Abschnitte ohne Grundriss zeigen weiter Typ und Fläche (Nutzer 23.11.2026) -->
              {@const c = rot(...labelPoint(u.ring))}
              <text x={c[0]} y={c[1]} font-size={fs * 0.85} text-anchor="middle" fill={dk ? PAL_DARK.graphite100 : unitTypeInk(u.type, order)} font-weight="600">{t(u.type)}</text>
              <text x={c[0]} y={c[1] + fs * 1.05} font-size={fs * 0.7} text-anchor="middle" fill={dk ? PAL_DARK.graphite75 : unitTypeInk(u.type, order)}>{formatNumber(u.nia, 0)} m²</text>
            {/if}
            {#if trials.get(u.key)}
              {@const cid = `${clipId}-${u.key.replace(/[^0-9a-z]/gi, '-')}`}
              <clipPath id={cid}><path d={u.rings.length === 1 ? d(u.ring) : tp(u.tris)} /></clipPath>
              <g class="trial" clip-path="url(#{cid})" pointer-events="none" aria-hidden="true">
                {#each trials.get(u.key)! as ln, k (k)}
                  <line x1={ln.x1} y1={ln.y1} x2={ln.x2} y2={ln.y2} stroke-width={px * 1.6} style:--len={ln.len} style:animation-delay="{ln.delay.toFixed(2)}s" />
                {/each}
              </g>
            {/if}
            <path d={rp(u.rings)} fill="none" stroke={SK.graphite100} stroke-width="1" vector-effect="non-scaling-stroke" pointer-events="none" />
            <path class="unit-outline" d={rp(u.rings)} fill="none" stroke="transparent" stroke-width="1.4" vector-effect="non-scaling-stroke" />
          </g>
        {/each}
        {#if detailed.length}
          <g class="detailed-wrap" class:interim={mode === 'interim'}>
            <DetailedPlanLayer items={shown} tf={rot} {fs} {px} ugOuter={!!groundLv} labels={plan.layers.labels} roomColors={plan.layers.roomColors} {order} selectedKey={editing ? null : plan.unitKey} onselect={(k) => (plan.unitKey = k)} edits={editMap} {editing} selectedFp={editing ? (planEditor.selection?.id ?? null) : null} selectedBlock={editing && planEditor.selection ? (sel?.blockIndex ?? -1) : null} selectedLine={editing ? selectedLine : null} {flagged} />
            {#if siteLayer && groundGp}{@render rampLayer()}{/if}
            {#if upperPaths.length}
              <g class="upper-dashed" pointer-events="none">
                {#each upperPaths as pd, i (i)}<path d={pd} fill="none" stroke={SK.graphite75} stroke-width="0.7" stroke-dasharray="5 4" vector-effect="non-scaling-stroke" />{/each}
              </g>
            {/if}
            {#if groundLv}
              <!-- UG: Rampe, Fahrpfeile, Stützen (nicht bearbeitbar; die Stellplätze sind Bauteile des Modells, basementModel.ts) -->
              <GarageMarksLayer garages={groundLv.garages} tf={rot} ink={SK.graphite100} fill={SK.fog10} />
              {#if editing && building && !ws.readOnly}
                <!-- Rampe ziehen (Nutzer 11.12.2026: „Mache die Rampe beweglich … im Editor“) -->
                <RampEditLayer {building} objects={ws.objects} garages={groundLv.garages} {rot} {unrot} {toPlan} {px} {fs} oncommit={commitRamp} />
              {/if}
            {/if}
            {#if editing && egGarages.length && building}
              <RampEditLayer {building} objects={ws.objects} garages={egGarages} {rot} {unrot} {toPlan} {px} {fs} oncommit={commitRamp} />
            {/if}
            {#if groundRest}
              <!-- EG-Abschnitte mit schiefer Ecke: nur Anzeige, Klick nennt den Grund -->
              <g data-fp-lock="stage3"><GroundFloorLayer gp={groundRest.gp} plans={groundRest.plans} wallT={groundRest.wallT} tf={rot} {fs} labels={plan.layers.labels} roomColors={plan.layers.roomColors} hatch="core-hatch" /></g>
            {/if}
            {#if groundGp}
              <!-- EG: Stützen und Briefkästen wie im EG-Blatt (nicht bearbeitbar; ohne Zeigerereignisse, der Editor greift durch) -->
              <g pointer-events="none">
                {#each groundGp.blocks as gb, gi (gi)}
                  {#each gb.columns as r, i (i)}<path d={d(r)} fill={SK.white} stroke={SK.graphite100} stroke-width="0.8" vector-effect="non-scaling-stroke" />{/each}
                  {#each gb.mailboxes as m, i (i)}<path d={d(m.ring)} fill={SK.graphite50} stroke={SK.graphite100} stroke-width="0.6" vector-effect="non-scaling-stroke"><title>{t('Mailboxes')}: {m.columns * 5}</title></path>{/each}
                {/each}
              </g>
            {/if}
            {#if clearance.length}<PlanClearanceLayer shapes={clearance} tf={rot} {px} />{/if}
            {#if dims.length}<PlanLiveDims {dims} tf={rot} {fs} />{/if}
            {#if roomDragShapes.length}<PlanRoomDragLayer shapes={roomDragShapes} tf={rot} {fs} />{/if}
            {#if balconyDragShapes.length}<PlanRoomDragLayer shapes={balconyDragShapes} tf={rot} {fs} />{/if}
            {#if editing && (rotHandle() || rotMode.active || furnEnds)}<PlanRotateLayer handle={rotHandle()} ends={furnEnds} rotating={rotMode.feedback()} tf={rot} {px} />{/if}
            {#if roomHandles}<PlanRoomHandles blockIndex={roomHandles.blockIndex} corners={roomHandles.corners} edges={roomHandles.edges} centre={roomHandles.centre} tf={rot} {px} />{/if}
            {#if editing}<PlanDrawLayer pieces={draw.pieces} lines={drawLines} guides={draw.guides.filter((g) => shown.some((x) => x.blockIndex === g.blockIndex))} measure={draw.measure} handles={nodeHandles?.handles ?? []} mid={nodeHandles?.mid ?? null} wallId={nodeHandles && sel?.kind === 'wall' ? sel.id : null} blockIndex={nodeHandles && sel?.kind === 'wall' ? sel.blockIndex : null} axis={wallAxisFb} tf={rot} {px} />{/if}
            {#if editing && rasterFb}<PlanRasterLayer ticks={rasterFb.ticks} tf={rot} />{/if}
            {#if ugDragLine}
              <g pointer-events="none">
                <line x1={ugDragLine.a[0]} y1={ugDragLine.a[1]} x2={ugDragLine.b[0]} y2={ugDragLine.b[1]} stroke={SK.graphite100} stroke-width="2" stroke-dasharray="6 3" vector-effect="non-scaling-stroke" />
                <text x={ugDragLine.mid[0]} y={ugDragLine.mid[1]} font-size={fs * 0.7} text-anchor="middle" fill={SK.graphite100} paint-order="stroke" stroke={SK.white} stroke-width={fs * 0.25}>{ugDragLine.text}</text>
              </g>
            {/if}
            {#if editing && snapFb}<PlanSnapLayer kind={snapFb.kind} marker={snapFb.marker} guides={snapFb.guides} tf={rot} {px} />{/if}
          </g>
          <!-- Kerne der Abschnitte ohne Grundriss (ihre Wohnungsumrisse liegen als Unterlage darunter) -->
          {#each fp.cores as r, i (i)}
            {#if (!groundLv || !groundLv.coreDraw.length) && fp.coreBlocks && !detailed.some((x) => srcBlock(x.blockIndex) === fp.coreBlocks![i])}
              <path d={d(r)} fill="url(#core-hatch)" stroke={SK.graphite100} stroke-width="1.2" vector-effect="non-scaling-stroke" />
            {/if}
          {/each}
        {:else}
          {#each fp.galleries ?? [] as r, i (i)}
            <path d={d(r)} fill={SK.fog10} stroke={SK.graphite100} stroke-width="0.6" vector-effect="non-scaling-stroke" />
          {/each}
          {#each fp.cores as r, i (i)}
            <path d={d(r)} fill="url(#core-hatch)" stroke={SK.graphite100} stroke-width="1.2" vector-effect="non-scaling-stroke" />
          {/each}
        {/if}
        <!-- Auswahlrahmen der Wohnung zuletzt, damit Kerne und Laubengänge nicht darüber liegen -->
        {#each zoned as { u } (u.key)}
          {#if plan.unitKey === u.key}
            <PlanSelection rings={u.rings.map((r) => r.map(([x, y]) => rot(x, y)))} name={t(u.type)} value={`${formatNumber(u.nia, 0)} m²`} {px} />
          {/if}
        {/each}
        <!-- Teilung bearbeiten über dem Auswahlrahmen: Griffe, Vorschau und Warnung liegen nicht unter dem Schild „1-Zi. · 37 m²“
             (Nutzer 13.12.2026) -->
        {#if dividing && building && divisionBlocks.length}
          <DivisionEditLayer {building} blocks={divisionBlocks} {rot} {unrot} {toPlan} {px} {fs} oncommit={commitDivision} onerror={divisionError} {cutting} oncut={(k, teilung) => { commitDivision(k, teilung); cutting = false; }} />
        {/if}
        {/if}
        {#if scaleBar}
          <g class="export-scale" transform="translate({scaleBar.x} {scaleBar.y})">
            <rect width="5" height="0.35" fill={PAL.graphite100} />
            <rect x="5" width="5" height="0.35" fill="none" stroke={PAL.graphite100} stroke-width="0.08" />
            <text x="0" y="1.4" font-size={fs0 * 0.65} fill={PAL.graphite75}>0</text>
            <text x="10" y="1.4" font-size={fs0 * 0.65} fill={PAL.graphite75} text-anchor="middle">10 m</text>
          </g>
        {/if}
      </svg>
      {#if dividing && building}
        <div class="edit-stack">
          <!-- svelte-ignore a11y_no_static_element_interactions -->
          <div class="edit-bar division-bar" data-testid="division-bar" onpointerdown={(e) => e.stopPropagation()} onclick={(e) => e.stopPropagation()} ondblclick={(e) => e.stopPropagation()} onkeydown={(e) => e.stopPropagation()}>
            {#if cutting}
              <span class="wall-label">{t('Drag from a point on the outline of a unit to another point on it. Corners and right angles snap; hold Alt for 1 cm steps.')}</span>
              <Button size="small" variant="ghost" onclick={() => (cutting = false)}>{t('Cancel')}</Button>
            {:else if mergeFrom}
              <span class="wall-label">{t('Click the neighbouring unit to merge with.')}</span>
              <Button size="small" variant="ghost" onclick={() => (mergeFrom = null)}>{t('Cancel')}</Button>
            {:else if selUnit}
              <div class="sel"><Select size="small" ariaLabel={t('Unit type')} value={selUnit.type} options={UNIT_TYPE_OPTIONS.map((u) => ({ value: u, label: t(u) }))} onchange={(v) => applyDivision(setUnitType(building!, selUnit!.blockIndex, selUnit!.unitIndex, v as (typeof UNIT_TYPE_OPTIONS)[number]))} /></div>
              <Button size="small" variant="secondary" icon="mode-subdivide" onclick={() => applyDivision(splitUnit(building!, selUnit!.blockIndex, selUnit!.unitIndex), plan.unitKey ?? undefined)} data-testid="division-split">{t('Split unit')}</Button>
              <Button size="small" variant="secondary" icon="mode-whole" onclick={() => (mergeFrom = plan.unitKey)} data-testid="division-merge">{t('Merge with neighbour')}</Button>
              <Button size="small" variant="secondary" icon="guide-line" onclick={() => (cutting = true)} data-testid="division-cut">{t('Cut line')}</Button>
            {:else}
              <span class="wall-label">{t('Drag boundaries or corner points. Select a unit to split, merge or retype it.')}</span>
              <Button size="small" variant="secondary" icon="guide-line" onclick={() => (cutting = true)} data-testid="division-cut">{t('Cut line')}</Button>
            {/if}
          </div>
        </div>
      {/if}
      {#if editing && building && activeBlock !== null}
        <!-- Leiste und Befundliste übereinander gestapelt: eine zweizeilige Leiste schiebt die Liste nach unten -->
        <div class="edit-stack">
        <!-- svelte-ignore a11y_no_static_element_interactions -->
        <div class="edit-bar" onpointerdown={(e) => e.stopPropagation()} onclick={(e) => e.stopPropagation()} ondblclick={(e) => e.stopPropagation()} onkeydown={(e) => e.stopPropagation()}>
          <IconButton size="small" icon="undo" label={t('Undo')} placement="bottom" disabled={!planEditor.canUndo(building.id, activeBlock)} onclick={() => planEditor.undo(building!.id, activeBlock!)} />
          <IconButton size="small" icon="redo" label={t('Redo')} placement="bottom" disabled={!planEditor.canRedo(building.id, activeBlock)} onclick={() => planEditor.redo(building!.id, activeBlock!)} />
          <IconButton size="small" icon="layout" label={t('Arrange furniture')} description={sel?.kind === 'room' ? t('Moves furniture with clearance findings in this room to the best free spot') : t('Moves furniture with clearance findings to the best free spot in its room')} placement="bottom" onclick={tidyBlock} />
          {#if !ws.readOnly}<IconButton size="small" icon="plotra" label={t('Ask the assistant')} description={chosen ? t('About the selection in the plan') : t('About this floor plan')} placement="bottom" onclick={askAssistant} />{/if}
          <span class="sep"></span>
          {#if draw.active}
            {@const dt = DRAW_TOOLS.find((x) => x.tool === draw.tool)}
            <span class="wall-label">{dt ? t(dt.label) : ''}</span>
            {#if draw.wallTool}
              {@const preset = !freeThickness && DRAW_THICKNESSES.some((th) => Math.abs(th - draw.thickness) < 1e-6)}
              <div class="sel" use:tooltip={t('Wall thickness')}><Select stretch size="small" ariaLabel={t('Wall thickness')} value={preset ? String(draw.thickness) : 'free'} options={[...DRAW_THICKNESSES.map((th) => ({ value: String(th), label: `${formatNumber(th * 100, th * 100 === Math.round(th * 100) ? 0 : 1)} cm` })), { value: 'free', label: t('Custom') }]} onchange={(v) => { if (v === 'free') freeThickness = true; else { freeThickness = false; draw.thickness = Number(v); } }} /></div>
              {#if !preset}<span class="thick-free"><NumberStepper size="sm" value={Math.round(draw.thickness * 1000) / 10} min={DRAW_THICKNESS_RANGE.min * 100} max={DRAW_THICKNESS_RANGE.max * 100} step={0.5} decimals={1} label={t('Wall thickness (cm)')} onchange={(n) => { draw.thickness = n / 100; }} /></span>{/if}
              <span use:tooltip={t('Insert a door into the longest new wall')}><Checkbox checked={draw.door} label={t('With door')} onchange={(v) => { draw.door = v; }} /></span>
            {/if}
            {#if draw.wallTool && draw.env && !graphOk(draw.env.blockIndex, draw.env.part)}
              <span class="hint lock" role="status" title={t(DRAW_REASON_TEXT.locked)}>{t(DRAW_REASON_TEXT.locked)}</span>
            {:else if draw.reason}
              {@const why = (GRAPH_REASONS.has(draw.reason) && graphFailureText(t, drawWhy)) || t(DRAW_REASON_TEXT[draw.reason])}
              <span class="hint bad" role="status" title={why}>{why}</span>
            {:else if draw.tool === 'measure' && draw.measure && !draw.busy}
              <span class="hint" role="status">{t('Distance {d} m', { d: formatNumber(draw.measure.length, 3) })}</span>
            {:else}
              <span class="hint" title={drawHint}>{drawHint}</span>
            {/if}
            <IconButton size="small" icon="x" label={draw.busy ? t('Cancel') : t('Select')} description="Esc" placement="bottom" onclick={() => (draw.busy ? commitDraw(draw.keep()) : selectDrawTool(null))} />
          {:else if tool}
            <span class="wall-label">{t('Add wall')}</span>
            <IconButton size="small" icon="rotate" label={t('Turn wall direction')} description="R" placement="bottom" onclick={turnTool} />
            <span use:tooltip={t('Insert a door into the new wall')}><Checkbox checked={tool.door} label={t('With door')} onchange={(v) => setToolDoor(v)} /></span>
            <span class="hint" title={t('Click in the room to place the wall or type the distance. R turns it, Esc cancels.')}>{t('Click in the room to place the wall or type the distance. R turns it, Esc cancels.')}</span>
            <IconButton size="small" icon="x" label={t('Cancel')} description="Esc" placement="bottom" onclick={cancelTool} />
          {:else if rotMode.active}
            <span class="wall-label">{t('Rotate')}</span>
            <IconButton size="small" icon="point" label={rotMode.target?.wallId ? t('Other end as pivot') : t('Choose pivot point')} description="B" pressed={rotMode.state?.phase === 'pivot'} placement="bottom" onclick={() => { rotMode.pickPivot(); rotPreview(null); }} />
            {#if previewReason}
              <span class="hint bad" role="status">{t(DRAW_REASON_TEXT[previewReason])}</span>
            {:else if rotMode.target?.wallId}
              <span class="hint" title={t('Move to rotate the wall about its end, click to apply. Snaps parallel or square to walls and the facade nearby. Type an angle; B other end as pivot, Alt free, Esc cancels.')}>{t('Move to rotate the wall about its end, click to apply. Snaps parallel or square to walls and the facade nearby. Type an angle; B other end as pivot, Alt free, Esc cancels.')}</span>
            {:else}
            <span class="hint" title={t('Move to rotate, click to apply. Snaps parallel to walls and furniture nearby. Type a number for an exact angle; B pivot point, R +90°, Alt free, Esc cancels.')}>{rotMode.state?.phase === 'pivot' ? t('Click the pivot point.') : t('Move to rotate, click to apply. Snaps parallel to walls and furniture nearby. Type a number for an exact angle; B pivot point, R +90°, Alt free, Esc cancels.')}</span>
            {/if}
            <IconButton size="small" icon="x" label={t('Cancel')} description="Esc" placement="bottom" onclick={cancelRotate} />
          {:else if (sel?.kind === 'room' || sel?.kind === 'furniture') && multiIds(sel.blockIndex, sel.kind).length > 1}
            <!-- Mehrfachauswahl (⌘/Strg + Klick, Nutzer 9.12.2026) -->
            {@const n = multiIds(sel.blockIndex, sel.kind).length}
            <span class="wall-label">{sel.kind === 'room' ? t('{n} rooms selected', { n }) : t('{n} pieces of furniture selected', { n })}</span>
            {#if sel.kind === 'room'}<Button size="small" variant="secondary" onclick={mergeRoomsSel}>{t('Join rooms')}</Button>{/if}
            {#if sel.kind === 'room' && refurnishIds.length}<IconButton size="small" icon="furniture" label={t('Refurnish {n} rooms', { n: refurnishIds.length })} description={t('Replaces the furniture of the selected rooms with the best checked standard furnishing for each room type')} placement="bottom" onclick={refurnishSel} />{/if}
            <IconButton size="small" icon="trash" label={t('Delete')} description={sel.kind === 'room' ? t('Each room is joined with its neighbour · Del') : t('Del')} placement="bottom" onclick={() => removeMultiSel()} />
            <span class="hint">{sel.kind === 'room' ? t('⌘ + click adds or removes rooms. Join rooms removes the walls between them.') : t('⌘ + click adds or removes furniture. Drag or use the arrow keys to move all of them.')}</span>
          {:else if sel?.kind === 'furniture'}
            {@const opts = sel.f.group === undefined || sel.f.group === sel.f.id ? swapOptions(sel.f) : []}
            {@const cur = entryOf(sel.f)}
            <IconButton size="small" icon="rotate" label={t('Rotate')} description={t('R · click, move, click')} placement="bottom" onclick={() => startRotate(false)} />
            <IconButton size="small" icon="refresh" label={t('Rotate 90°')} description={t('Shift + R')} placement="bottom" onclick={rotateSel} />
            {#if familyOf(sel.f.type) && (sel.f.group === undefined || sel.f.group === sel.f.id)}<IconButton size="small" icon="copy" label={t('Duplicate')} description={`${MOD_KEY} + D`} placement="bottom" onclick={duplicateSel} />{/if}
            <IconButton size="small" icon="trash" label={t('Remove furniture')} description={t('Del key')} placement="bottom" onclick={removeSel} />
            {#if opts.length > 1}
              <div class="sel" use:tooltip={t('Replace with …')}><Select stretch size="small" ariaLabel={t('Replace with …')} value={cur?.key ?? ''} placeholder={t('Replace with …')} options={opts.map((o) => ({ value: o.key, label: entryName(o) }))} onchange={(v) => swapFurniture(v)} /></div>
            {/if}
            {#if sel.f.type === 'kuechenzeile'}
              {@const shape = kitchenShapeOf(sel.part, sel.f)}
              <div class="sel" use:tooltip={t('Kitchen shape')}><Select stretch size="small" ariaLabel={t('Kitchen shape')} value={shape ?? ''} options={[{ value: 'I', label: t('Single-run kitchen') }, { value: 'L', label: t('L-shaped kitchen') }, { value: 'U', label: t('U-shaped kitchen') }]} onchange={(v) => setKitchenShape(v)} /></div>
              {#if shapeNote && shapeNote.id === sel.f.id}<span class="hint" role="status">{shapeNote.text}</span>{/if}
            {/if}
            {#if endGrab?.limited === 'max'}<span class="hint" role="status">{t('The run stops at the next wall, door, low window or piece of furniture.')}</span>
            {:else if endGrab?.limited === 'min'}<span class="hint" role="status">{t('The minimum length is {n} m.', { n: formatNumber(RESIZABLE[endGrab.f.type]?.min ?? 0, 2) })}</span>
            {:else if furnEnds || endGrab}<span class="hint" title={t('Drag an end to lengthen or shorten it to any length (1 cm steps; Shift snaps to the module), the other end stays. Type a number while dragging for an exact length.')}>{t('Drag an end to change the length (Shift: {n} cm steps), the middle to move it.', { n: String(Math.round((RESIZABLE[(endGrab?.f ?? sel.f).type]?.step ?? 0.3) * 100)) })}</span>
            {:else}<span class="hint" title={t('Drag to move or type a value. R rotates freely, Del removes.')}>{t('Drag to move or type a value. R rotates freely, Del removes.')}</span>{/if}
          {:else if sel?.kind === 'door'}
            <IconButton size="small" icon="swap" label={t('Flip hinge side')} placement="bottom" onclick={flipHinge} />
            <IconButton size="small" icon="refresh" label={t('Flip swing side')} placement="bottom" onclick={flipSwing} />
            {#if sel.d.kind === 'innen' || sel.d.kind === 'wohnungseingang'}
              <div class="sel" use:tooltip={t('Door width (structural opening, DIN 18100)')}><Select stretch size="small" ariaLabel={t('Door width (structural opening, DIN 18100)')} value={String(sel.d.width)} options={[...(!DOOR_WIDTHS.some((w) => Math.abs(w - sel.d.width) < 1e-6) ? [{ value: String(sel.d.width), label: `${formatNumber(sel.d.width * 100, 1)} cm` }] : []), ...sel.widths.map((o) => ({ value: String(o.w), label: `${formatNumber(o.w * 100, Number.isInteger(Math.round(o.w * 1000) / 10) ? 0 : 1)} cm (${t('clear')} ${formatNumber((o.w - 0.075) * 100, 1)} cm)`, disabled: !o.ok }))]} onchange={(v) => setDoorWidth(v)} /></div>
            {/if}
            {#if sel.d.kind === 'innen'}
              <IconButton size="small" icon="arrow-right" label={sel.d.swing === 'sliding' ? t('Make it a hinged door') : t('Make it a sliding door')} pressed={sel.d.swing === 'sliding'} placement="bottom" onclick={toggleSliding} />
              <IconButton size="small" icon="trash" label={t('Remove door')} description={t('Del key')} placement="bottom" onclick={removeDoorSel} />
              <span class="hint" title={t('Drag along the wall to move the door, or onto another wall of its room. Del removes it.')}>{t('Drag along the wall to move the door, or onto another wall of its room. Del removes it.')}</span>
            {/if}
          {:else if sel?.kind === 'window'}
            <span class="wall-label">{sel.f.frenchDoor ? t('French window') : t('Window')}</span>
            {@const narrower = nextWindowWidth(sel.f, -1)}
            {@const wider = nextWindowWidth(sel.f, 1)}
            {@const sizes = windowWidthChoices(sel.f)}
            <IconButton size="small" icon="minus" label={narrower === null ? t('Narrower') : t('Narrower ({w} m)', { w: fmtW(narrower) })} description={narrower === null ? t('Already the smallest window size') : undefined} placement="bottom" disabled={narrower === null} onclick={() => stepWindowWidth(-1)} />
            {#key `${sel.f.id}:${sel.f.width}`}
              <label class="depth" title={t('Window width (structural opening), window sizes as in the calculated plan')}>{t('Width')}
                <input type="number" step="any" min={sizes[0]} max={sizes[sizes.length - 1]} value={sel.f.width.toFixed(3)} aria-label={t('Window width in m')} onchange={(e) => setWindowWidth(e.currentTarget.value)} onkeydown={(e) => e.key === 'Enter' && e.currentTarget.blur()} />
                m</label>
            {/key}
            <IconButton size="small" icon="plus" label={wider === null ? t('Wider') : t('Wider ({w} m)', { w: fmtW(wider) })} description={wider === null ? t('Already the largest window size') : undefined} placement="bottom" disabled={wider === null} onclick={() => stepWindowWidth(1)} />
            {#if widthNote && widthNote.id === sel.f.id}<span class="hint" role="status">{widthNote.text}</span>{/if}
            <IconButton size="small" icon="facade" label={sel.f.frenchDoor ? t('Make it a window with parapet') : t('Make it a French window')} description={sel.partner ? t('The balcony door stays floor-level') : undefined} pressed={sel.f.frenchDoor} disabled={!!sel.partner} placement="bottom" onclick={toggleFrenchDoor} />
            {#key `${sel.f.id}:${sel.f.sill}`}
              <label class="depth" title={t('Sill height above the floor')}>{t('Sill')}
                <input type="number" step="0.05" min="0" max={(sel.f.sill + sel.f.height - WINDOW_MIN_HEIGHT_M).toFixed(2)} value={sel.f.sill.toFixed(2)} disabled={sel.f.frenchDoor || !!sel.partner} aria-label={t('Sill height in m')} onchange={(e) => setSill(e.currentTarget.value)} onkeydown={(e) => e.key === 'Enter' && e.currentTarget.blur()} />
                m</label>
            {/key}
            <IconButton size="small" icon="trash" label={t('Remove window')} description={sel.partner ? t('The balcony door stays') : t('Del key')} disabled={!!sel.partner} placement="bottom" onclick={removeWindowSel} />
            {#if sel.light}
              <span class="hint light" class:warn={sel.light.ratio < WINDOW_RATIO} title={t('Window area (structural opening) relative to the floor area of the room; at least one eighth')}>{t('Daylight {pct} %', { pct: formatNumber(sel.light.ratio * 100, 0) })}</span>
            {/if}
            <span class="hint" title={t('Drag along the facade to move the window. Del removes it.')}>{t('Drag along the facade to move the window. Del removes it.')}</span>
          {:else if sel?.kind === 'wall'}
            {@const nMulti = multiIds(sel.blockIndex).length}
            <span class="wall-label">{nMulti > 1 ? t('{n} walls selected', { n: nMulti }) : sel.wall.kind === 'trenn' ? (groundLv || groundGp ? t('Partition wall') : t('Party wall')) : sel.wall.kind === 'kern' ? t('Stairwell wall') : sel.wall.kind === 'schacht' ? t('Shaft wall') : sel.wall.kind === 'virtuell' ? t('Open room boundary') : t('Interior wall')}</span>
            {#if !groundLv && !groundGp && (sel.wall.kind === 'trenn' || sel.wall.kind === 'kern')}<span class="division" title={t('Moving this wall changes the floor areas of both units and the key figures.')}>{t('Changes the unit division')}</span>{/if}
            {#if sel.wall.kind === 'kern'}<span use:tooltip={t('Stair, landing, lift and all core walls move together; the room depth next to it or the arrow keys move the whole core.')}><Checkbox bind:checked={coreMode} label={t('Whole stairwell')} /></span>{/if}
            {#if sel.removable}<IconButton size="small" icon="trash" label={t('Delete wall')} description={t('Del key')} placement="bottom" onclick={removeWallSel} />{/if}
            {#if nMulti < 2 && (sel.wall.kind === 'innen' || sel.wall.kind === 'trenn' || sel.wall.kind === 'kern' || sel.wall.kind === 'schacht')}<IconButton size="small" icon="rotate" label={t('Rotate wall')} description={t('R · click, move, click')} placement="bottom" onclick={startWallRotate} />{/if}
            {#if nMulti < 2 && sel.wall.kind !== 'virtuell'}<IconButton size="small" icon="point" label={t('Add bend point')} description={t('K or double-click on the wall')} placement="bottom" onclick={() => insertBend()} />{/if}
            {#if sel.wall.kind === 'innen'}<IconButton size="small" icon="plus" label={t('Add door')} description={sel.doorT === null ? t('No room for a door on this wall') : undefined} placement="bottom" disabled={sel.doorT === null} onclick={addDoorSel} />{/if}
            {#each [[1, sel.left], [-1, sel.right]] as [side, x] (side)}
              {#if x && typeof x === 'object'}
                {#key `${sel.id}:${x.depth}`}
                  <label class="depth">{x.label}
                    <input type="number" step="0.001" min="0" value={x.depth.toFixed(3)} aria-label={t('Clear depth of {room} in m', { room: x.label })} onchange={(e) => setDepth(side as 1 | -1, e.currentTarget.value)} onkeydown={(e) => e.key === 'Enter' && e.currentTarget.blur()} />
                    m</label>
                {/key}
              {/if}
            {/each}
            {@const wl = wallLock(sel.part, sel.wall)}
            {#if lockReason}<span class="hint bad" role="status">{t(DRAW_REASON_TEXT[lockReason])}</span>
            {:else if previewReason && (multiGrab || nodeGrab)}<span class="hint bad" role="status">{t(DRAW_REASON_TEXT[previewReason])}</span>
            {:else if nMulti > 1}<span class="hint">{t('Drag one of the walls to move all selected walls together; the joints stay connected. Drag a handle to move one joint. Shift + click adds or removes walls.')}</span>
            {:else if nodeHandles && (wl === 'schacht' || wl === 'kern' || wl === 'chain' || wl === 'clear')}<span class="hint">{t('Drag an end handle to reshape the wall; double-click the wall (or K) adds a bend point. Shift + click selects several walls.')}</span>
            {:else if wl && !ugEdge}<span class="hint lock" title={t(LOCK_TEXT[wl])}>{t(LOCK_TEXT[wl])}</span>
            {:else if nodeHandles}<span class="hint">{t('Drag an end handle along the wall to shorten or lengthen it (it snaps to junctions), sideways to turn the wall; drag the middle or the wall to move it. R rotates it about an end.')}</span>
            {:else if !graphOk(sel.blockIndex, sel.part)}<span class="hint lock" title={t(DRAW_REASON_TEXT.locked)}>{t(DRAW_REASON_TEXT.locked)}</span>
            {:else if sel.chain}<span class="hint">{sel.removable ? t('Drag the wall, type a value or use the arrow keys (62.5 mm, Shift: 1 cm). Del deletes it.') : t('Drag the wall, type a value or use the arrow keys (62.5 mm, Shift: 1 cm).')}</span>{/if}
            {#if sel.chain && wallCollapses(sel.part, sel.chain).some((c) => c.doors.length)}
              <!-- Wand über eine kurze Querwand mit Tür hinaus schieben: was mit der Tür geschieht (Nutzer 9.12.2026) -->
              <div class="sel" use:tooltip={t('Drag the wall past the short wall with the door to align it with the next wall. The door then turns into this wall or is removed.')}><Select size="small" ariaLabel={t('Door when the short wall goes')} value={collapseMode} options={[{ value: 'rotate', label: t('Turn door into the wall') }, { value: 'remove', label: t('Remove door') }]} onchange={(v) => (collapseMode = v === 'remove' ? 'remove' : 'rotate')} /></div>
            {/if}
            {#if ugEdge}
              <span class="hint">{t('Garage outer wall: drag it or use the buttons; parking spaces, ramp and rooms follow.')}</span>
              <IconButton size="small" icon="minus" label={t('Move outer wall inward by 0.5 m')} placement="bottom" onclick={() => moveUgOuterWall(-0.5)} />
              <IconButton size="small" icon="plus" label={t('Move outer wall outward by 0.5 m')} placement="bottom" onclick={() => moveUgOuterWall(0.5)} />
              <label class="depth">{t('Move by')}
                <input type="number" step="0.05" value="0.00" aria-label={t('Move the garage outer wall outward by m (negative: inward)')} onchange={(e) => { moveUgOuterWall(Number(e.currentTarget.value.replace(',', '.'))); e.currentTarget.value = '0.00'; }} onkeydown={(e) => e.key === 'Enter' && e.currentTarget.blur()} />
                m</label>
            {/if}
            {#if sel.chain?.line && !wl && !lockReason}<span class="hint" title={t('The whole straight wall line moves; walls joining from the side lengthen or shorten. Hold Alt when grabbing to move only this piece.')}>{t('Whole wall line · Alt: this piece only')}</span>{/if}
          {:else if sel?.kind === 'room' && sel.common}
            <span class="wall-label">{t('Stairwell')}</span>
            <span class="hint">{isGroundBlock(sel.blockIndex) ? t('The stairwell runs through all floors: select a stairwell wall to move it on all floors.') : t('Drag the cross in the middle to move the whole stairwell with stair, landing and lift; drag a wall bar to move that wall.')}</span>
          {:else if sel?.kind === 'room'}
            {#key sel.id}
              <input class="room-name" type="text" maxlength="80" value={sel.room.label} title={t('Room name')} aria-label={t('Room name')} onchange={(e) => renameRoom(e.currentTarget.value)} onkeydown={(e) => e.key === 'Enter' && e.currentTarget.blur()} />
            {/key}
            <div class="sel" use:tooltip={t('Room type')}><Select stretch size="small" ariaLabel={t('Room type')} value={sel.room.type} options={[...(!ROOM_TYPES.some(([ty]) => ty === sel.room.type) ? [{ value: sel.room.type, label: sel.room.label }] : []), ...ROOM_TYPES.map(([ty, key]) => ({ value: ty, label: t(key).replace(/^.*· /, '') }))]} onchange={(v) => retypeRoom(v)} /></div>
            {#if suggested}<span use:tooltip={t('Suggested from area, windows and the rooms the apartment still lacks; furnishes the room as well')}><Button size="small" variant="secondary" icon="furniture" onclick={() => retypeRoom(suggested[0])}>{t('Make it: {type}', { type: t(suggested[1]).replace(/^.*· /, '') })}</Button></span>{/if}
            {#if FURNISH_PROGRAMMES[sel.room.type] && sel.part.furniture.some((f) => f.roomId === sel.id)}<IconButton size="small" icon="furniture" label={t('Refurnish room')} description={t('Replaces the furniture with the best checked standard furnishing for this room type')} placement="bottom" onclick={refurnishSel} />{/if}
            <IconButton size="small" icon="polyline" label={t('Add wall')} description={t('Divides the room with a new interior wall')} placement="bottom" onclick={startWallTool} />
            <IconButton size="small" icon="facade" label={t('Add window')} description={sel.windowSpot ? t('In an exterior wall of the room, near the last click') : t('No room for a window on the exterior walls of this room')} disabled={!sel.windowSpot} placement="bottom" onclick={addWindowSel} />
            <IconButton size="small" icon="image" label={t('Render interior view')} description={plan.floor < 0 ? t('Not available in the basement') : t('AI image of this room from inside, with the real view out of the windows')} disabled={plan.floor < 0} placement="bottom" onclick={renderInteriorSel} />
            {#if selPattern}<span class="from-pattern" use:tooltip={t('This apartment was planned from a pattern of your floor plan library. Keeping it unchanged tells PLOTRA the pattern works; heavy edits make PLOTRA use it less.')}>{t('From pattern: {name}', { name: selPattern.label })}</span>{/if}
            {#if !groundLv && !groundGp && !ws.readOnly}<IconButton size="small" icon="layout" label={t('Save apartment as pattern')} description={t('PLOTRA learns the layout of this apartment and can use it in other projects')} placement="bottom" onclick={savePatternSel} />{/if}
            <!-- seltene Raum-Aktionen (tauschen, versetzen, löschen und verbinden) hinter „…“ (Dok. 74 §12) -->
            <IconButton size="small" icon="more" label={t('More room actions')} description={t('Swap, move, delete and join')} selected={roomMore} pressed={roomMore} placement="bottom" onclick={() => (roomMore = !roomMore)} />
            {#if roomMore}
            {#key `${sel.id}:${activeEntry?.ops.length ?? 0}`}
              {@const swaps = sel.moves.candidates.map((c, i) => ({ c, i })).filter((x) => x.c.kind === 'swap')}
              {@const spots = sel.moves.candidates.map((c, i) => ({ c, i })).filter((x) => x.c.kind === 'move')}
              {@const why = roomMoveReasonText(sel.moves)}
              <div class="sel" use:tooltip={swaps.length ? t('Swap type, name and furniture with another room of the apartment; the walls stay. Or drag the room onto the other one.') : why}><Select stretch size="small" ariaLabel={t('Swap room with …')} value="" placeholder={t('Swap room with …')} disabled={!swaps.length} options={swaps.map((x) => ({ value: String(x.i), label: roomCandText(x.c, sel.part, sel.units) }))} onchange={(v) => pickRoomCand(v)} /></div>
              <!-- gleiche Beschriftung (zwei Ecken desselben Raums): durchgezählt -->
              <div class="sel" use:tooltip={spots.length ? t('Move the room to another place in the apartment with about the same area; its old area goes to the neighbouring room. Or hold the room and drag it there.') : (sel.moves.reason ? why : t('No other place in the apartment fits this room.'))}><Select stretch size="small" ariaLabel={t('Move room …')} value="" placeholder={t('Move room …')} disabled={!spots.length} options={spots.map((x) => { const text = roomCandText(x.c, sel.part, sel.units); const same = spots.filter((y) => roomCandText(y.c, sel.part, sel.units) === text); return { value: String(x.i), label: same.length > 1 ? `${text} (${same.indexOf(x) + 1})` : text }; })} onchange={(v) => pickRoomCand(v)} /></div>
            {/key}
            {/if}
            {#if sel.removal}<IconButton size="small" icon="trash" label={t('Delete room')} description={'reason' in sel.removal ? roomRemovalText(sel.removal) : sel.into ? t('Joins it with {room}; the larger room keeps its type', { room: sel.into }) : t('Joins it with the neighbouring room; the larger room keeps its type')} disabled={'reason' in sel.removal} placement="bottom" onclick={() => removeRoomSel()} />{/if}
            {#if roomMore && sel.intoOptions.length > 1}
              {#key `${sel.id}:${activeEntry?.ops.length ?? 0}`}
                <div class="sel" use:tooltip={t('Delete room and join it with …')}><Select stretch size="small" ariaLabel={t('Delete room and join it with …')} value="" placeholder={t('Delete room and join it with …')} options={sel.intoOptions.map((o, i) => ({ value: o.into, label: i === 0 ? t('{room} (longest shared wall)', { room: o.label }) : o.label }))} onchange={(v) => removeRoomSel(v)} /></div>
              {/key}
            {/if}
            {#key `${sel.id}:${activeEntry?.ops.length ?? 0}`}
              <div class="sel" use:tooltip={t('Add furniture …')}><Select stretch size="small" ariaLabel={t('Add furniture …')} value="" placeholder={t('Add furniture …')} options={catalogFor(!!groundLv).map((o) => ({ value: o.key, label: entryName(o) }))} onchange={(v) => addFurniture(v)} /></div>
            {/key}
          {:else if lockNote}
            <span class="hint lock" role="status" title={t(LOCK_TEXT[lockNote])}>{t(LOCK_TEXT[lockNote])}</span>
          {:else}
            <span class="hint" title={t('Click furniture, a door, a window or a wall to edit it. Click a room to rename it, divide it or add furniture or windows.')}>{t('Click furniture, a door, a window or a wall to edit it. Click a room to rename it, divide it or add furniture or windows.')}</span>
          {/if}

          <span class="grow"></span>
          {#if planEditor.rejected && building && planEditor.rejected.key === planEditKey(building.id, activeBlock)}<span class="warn" role="status">{t('This change is not possible here.')}</span>{/if}
          {#if roomNote}<span class="hint" role="status">{roomNote}</span>{/if}
          <span use:tooltip={t('Check clearance zones for barrier-free use (DIN 18040-2)')}><Checkbox checked={planEditor.clearanceMode !== 'standard'} label={t('Barrier-free')} onchange={(v) => planEditor.setClearanceMode(v ? 'BF' : 'standard')} /></span>
          {#if baseNotes.length}<span class="warn soft" role="status" title={baseNotes.map(baseNoteText).join(' · ')}>{baseNoteText(baseNotes[0]!)}{baseNotes.length > 1 ? ` (+${baseNotes.length - 1})` : ''}</span>{/if}
          {#if adjustNotes.length}<span class="warn soft" role="status" title={adjustNotes.map(adjustNoteText).join(' · ')}>{adjustNoteText(adjustNotes[0]!)}{adjustNotes.length > 1 ? ` (+${adjustNotes.length - 1})` : ''}</span>{/if}
          {#if issues.length}<span class="warn" class:soft={issues[0].severity === 'hint'} class:err={issues[0].severity === 'error'} title={issues.map(issueText).join(' · ')}>{issueText(issues[0])}{issues.length > 1 ? ` (+${issues.length - 1})` : ''}</span><IconButton size="small" icon="check" label={t('Dismiss finding')} placement="bottom" onclick={() => building && planEditor.dismiss(building.id, issues[0]!.blockIndex, issueKey(issues[0]!))} />{/if}
          <span class="state" class:err={activeEntry?.save === 'error'}>{activeEntry?.save === 'saving' || activeEntry?.save === 'dirty' ? t('Saving …') : activeEntry?.save === 'error' ? (activeEntry.error === 'conflict' ? t('Not saved – someone else edited this section. Reload the page.') : activeEntry.error === 'skipped' ? t('Not saved – the server could not apply the last step. Undo it and try again.') : activeEntry.error === 'replay-time' || activeEntry.error === 'replay-ops' ? t('Not saved – the edit has become too large to check. Reset part of it.') : t('Not saved')) : activeEntry?.save === 'saved' ? t('Saved') : ''}</span>
          {#if activeEntry && (activeEntry.ops.length || activeEntry.revision > 0)}<IconButton size="small" icon="eraser" label={t('Reset edits')} placement="bottom" onclick={resetEdits} />{/if}
          <Button variant="primary" size="small" onclick={stopEditing}>{t('Done')}</Button>
        </div>
        <PlanEditFindings buildingId={building.id} blocks={shown.map((x) => x.blockIndex)} />
        </div>
      {/if}
      {#if editing && dim}
        <PlanDimInput fields={dim.fields} texts={dim.texts} active={dim.active} editing={dim.editing} x={dim.x} y={dim.y} boxW={canvasW} boxH={canvasH} oninput={dimInput} onactive={(i) => dim && (dim = { ...dim, active: i })} oncommit={dimCommit} oncancel={dimCancel} />
      {/if}
      {#if editing}<PlanToolBar tool={draw.tool} guides={draw.guides.length} onselect={selectDrawTool} onclearguides={() => draw.clearGuides()} />{/if}
      {#if editing}<PlanSnapBar on={snapOn} kinds={snapKinds} ontoggle={toggleSnapKind} onmaster={toggleSnap} />{/if}
      {#if building && selfMain && mode === 'final'}<PlanEditStatus {building} readOnly={ws.readOnly} ground={groundPlans ? groundPlans.map((g) => ({ blockIndex: g.blockIndex, variant: g.variant })) : null} />{/if}
      <div class="orient">
        <button class="north" type="button" title={plan.viewDeg === 0 ? t('Align with screen edge') : t('Align north')} aria-label={plan.viewDeg === 0 ? t('Align with screen edge') : t('Align north')} aria-pressed={plan.viewDeg === 0} onclick={toggleNorth}>
          <svg viewBox="0 0 24 24" width="30" height="30" style:transform="rotate({north}deg)" aria-hidden="true">
            <path d="M12 3 17.5 19 12 15.6 6.5 19Z" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linejoin="round" />
            <path d="M12 3 12 15.6 6.5 19Z" fill="currentColor" />
          </svg>
          <span>N</span>
        </button>
        <IconButton size="small" icon="rotate" label={t('Rotate plan')} pressed={turnOpen} placement="left" onclick={() => (turnOpen = !turnOpen)} />
        {#if turnOpen}
          <div class="turn" role="group" aria-label={t('Rotate plan')}>
            <label class="turn-deg"><input type="number" step="1" value={Math.round(north)} aria-label={t('Plan rotation in degrees')} onchange={(e) => { const v = Number(e.currentTarget.value.replace(',', '.')); if (Number.isFinite(v)) setViewDeg(v); }} onkeydown={(e) => e.key === 'Enter' && e.currentTarget.blur()} />°</label>
            <IconButton size="small" icon="refresh" label={t('Rotate 90°')} placement="left" onclick={() => setViewDeg(north + 90)} />
            <IconButton size="small" icon="fit" label={t('Align with screen edge')} pressed={plan.viewDeg === null} placement="left" onclick={() => setViewDeg(null)} />
            <IconButton size="small" icon="north" label={t('Align north')} pressed={plan.viewDeg === 0} placement="left" onclick={() => setViewDeg(0)} />
            {#if building}<IconButton size="small" icon="building" label={t('Align with this house')} placement="left" onclick={() => setViewDeg((houseViewAngle(frame?.angleRing ?? fp?.outline[0], building.transformation.rotation) * 180) / Math.PI)} />{/if}
          </div>
        {/if}
      </div>
      {#if envLegend}
        <!-- Legende der farbigen Fassadenränder (02.12.2026): schwebend unten links, damit sie auch bei schmalem Blatt
             sichtbar bleibt (die Kopfzeilen-Legende weicht dort); vorher nur per Maus-Hinweis an der Linie erklärt -->
        <div class="band-legend" class:over-scale={!!scaleBar} role="group" aria-label={envLegend.name}>
          <span class="bl-titel">{envLegend.name}</span>
          {#if envLegend.title}<span class="bl-sub">{envLegend.title}</span>{/if}
          <ul>
            {#each envLegend.entries as e (e.label)}
              <li><span class="bl-sw" style:background={e.color} aria-hidden="true"></span>{e.label}{#if e.detail}<span class="bl-sub"> {e.detail}</span>{/if}</li>
            {/each}
          </ul>
        </div>
      {/if}
      <!-- svelte-ignore a11y_no_static_element_interactions -->
      {#if scaleBar}<SheetViewControls pz={{ zoom, px, zoomAt, fit }} scaleOnly />{/if}
      <div class="zoom" onpointerdown={(e) => e.stopPropagation()} ondblclick={(e) => e.stopPropagation()}>
        <IconButton size="small" icon="minus" label={t('Zoom out')} placement="top" disabled={zoom <= 1} onclick={() => zoomAt(1 / 1.5)} />
        <button class="pct" type="button" onclick={fit} title={t('Fit plan to sheet')}>{formatNumber(Math.round(zoom * 100), 0)} %</button>
        <IconButton size="small" icon="plus" label={t('Zoom in')} placement="top" disabled={zoom >= MAX_ZOOM} onclick={() => zoomAt(1.5)} />
        <span class="sep"></span>
        <IconButton size="small" icon="fit" label={t('Fit plan to sheet')} placement="top" disabled={zoom === 1} onclick={fit} />
      </div>
    </div>
  </section>
{/if}

<Modal bind:open={confirmReset} title={t('Discard edits')} width="26rem">
  <p>{t('Discard all edits of this section and return to the calculated plan?')}</p>
  {#snippet footer()}
    <Button onclick={() => (confirmReset = false)}>{t('Cancel')}</Button>
    <Button variant="danger" onclick={doReset}>{t('Discard')}</Button>
  {/snippet}
</Modal>

{#if patternDlg}
  <SavePatternDialog bind:open={patternOpen} after={patternDlg.after} before={patternDlg.before} unitIndex={patternDlg.unitIndex} unitLabel={patternDlg.unitLabel} projectId={ws.projectId ?? null} land={egLand ?? undefined} admin={patternAdmin} />
{/if}

<style>
  /* Website-Sprache (18.11.2026): Planblatt als Fläche mit Haarlinie, Radius 12 und Schwebeschatten; Kopfleiste
     wie `.gr-plan__leiste` (44 px, weiß, Titel 13/600, Geschoss Geist 500 gedämpft), Grund #F8F8F8, Zoomleiste als
     Schwebeleiste, Auswahl im Plan = Auswahlrahmen (PlanSelection). */
  .mode {
    display: inline-flex;
    align-items: center;
    gap: 8px;
    font-size: var(--fs-wert);
    color: var(--tinte-2);
    white-space: nowrap;
  }
  .back {
    display: inline-flex;
    align-items: center;
    gap: 2px;
    height: var(--h-bedien);
    padding: 0 10px 0 6px;
    border-radius: var(--p-radius-bedien);
    border: 1px solid var(--linie-knopf);
    background: var(--white);
    color: var(--tinte);
    font-size: var(--fs-wert);
    font-weight: var(--p-gewicht-betont);
    white-space: nowrap;
    transition: border-color var(--p-dauer-bedien) var(--p-kurve-aus);
  }
  @media (hover: hover) and (pointer: fine) {
  .back:hover {
    border-color: var(--tinte);
  }
}
  .back:focus-visible {
    outline: 2px solid var(--fokus);
    outline-offset: 2px;
  }
  .house {
    cursor: pointer;
    outline: none;
  }
  .house:focus-visible .house-hit {
    stroke: var(--v-500);
    stroke-width: 2;
    fill: color-mix(in srgb, var(--graphite-100) 5%, transparent);
  }
  @media (hover: hover) and (pointer: fine) {
  .house:hover .house-hit {
    stroke: var(--v-500);
    stroke-width: 2;
    fill: color-mix(in srgb, var(--graphite-100) 5%, transparent);
  }
}
  /* Darstellungsart als schlichter Text; nur der Zwischenstand trägt die Zustandsfarbe */
  .mode-interim {
    color: var(--v-500);
  }
  .pulse {
    width: 8px;
    height: 8px;
    border-radius: 50%;
    background: var(--v-500);
    animation: pulse 1.2s ease-in-out infinite;
  }
  @keyframes pulse {
    0%, 100% { opacity: 0.35; transform: scale(0.8); }
    50% { opacity: 1; transform: scale(1.15); }
  }
  /* während der Berechnung: Probewände ziehen sich durch die Wohnungen (Rechen-Animation, kein Überblenden) */
  .trial line {
    stroke: var(--v-500);
    stroke-linecap: round;
    stroke-dasharray: var(--len) var(--len);
    stroke-dashoffset: var(--len);
    opacity: 0;
    animation: trial 3.1s cubic-bezier(0.45, 0, 0.2, 1) infinite;
  }
  @keyframes trial {
    0% { stroke-dashoffset: var(--len); opacity: 0.9; }
    32% { stroke-dashoffset: 0; opacity: 0.9; }
    55% { stroke-dashoffset: 0; opacity: 0.55; }
    75%, 100% { stroke-dashoffset: 0; opacity: 0; }
  }
  .detailed-wrap.interim {
    opacity: 0.82;
  }
  @media (prefers-reduced-motion: reduce) {
    .pulse { animation: none; }
    .trial line { animation: none; stroke-dashoffset: 0; opacity: 0.35; }
  }
  /* Blatt füllt die Szene ganz (Nutzer 30.11.: vorher schien die 3D-Szene links und unten durch); Szenen-Werkzeuge sind dann aus */
  .sheet {
    position: absolute;
    top: 0;
    right: 0;
    bottom: 0;
    left: 0;
    z-index: 19;
    display: flex;
    flex-direction: column;
    overflow: hidden;
    background: var(--white);
    border-left: 1px solid var(--hairline);
  }
  @media (prefers-reduced-motion: no-preference) {
    .sheet {
      animation: sheet-in var(--p-dauer-wechsel) var(--p-kurve-aus) both;
    }
  }
  /* Panel eingeklappt: oben links steht der Schritt-Chip zum Öffnen (Workspace .panel-reopen, 36 px) –
     das Blatt beginnt darunter, damit er Haus und Geschoss im Kopf nicht verdeckt */
  .sheet:not(.with-panel) {
    top: 52px;
  }
  /* Panel ist angedockt: das Blatt beginnt rechts daneben */
  /* links beginnt das Blatt hinter allem, was die Szene links belegt (Panel, Fassaden-Panel; --ws-left misst Workspace) */
  .sheet {
    left: var(--ws-left, 0px);
  }
  .sheet.with-inspector {
    right: var(--ws-right, 272px);
  }
  .bar {
    display: flex;
    align-items: center;
    gap: 8px;
    container-type: inline-size;
    white-space: nowrap;
    padding: 0 8px 0 16px;
    border-bottom: 1px solid var(--fog);
    background: var(--white);
    color: var(--tinte-2);
    min-height: 44px;
    flex: none;
  }
  .title {
    font-size: var(--fs-ui);
    font-weight: var(--p-gewicht-betont);
    color: var(--tinte);
    white-space: nowrap;
  }
  /* Geschoss in Geist 500 gedämpft wie im Geschoss-Segment des Panels (Mono setzt „1. OG“ zu breit) */
  .floor {
    font-size: var(--fs-ui);
    font-weight: var(--p-gewicht-betont);
    color: var(--tinte-2);
    font-variant-numeric: tabular-nums;
    white-space: nowrap;
  }
  .spacer {
    flex: 1;
  }
  .room-colors {
    display: inline-flex;
    flex: none;
    margin-right: 12px;
    font-size: var(--ui-fs-1);
  }
  .legend {
    display: flex;
    gap: 12px;
    margin-right: 8px;
    min-width: 0;
    overflow: hidden;
    font-size: var(--ui-fs-1);
    color: var(--tinte-2);
  }
  .lg {
    display: inline-flex;
    align-items: center;
    gap: 4px;
    white-space: nowrap;
  }
  /* Fassadenränder: schwebender Kasten unten links (Flächenradius, wie die Zoomleiste) */
  .band-legend {
    position: absolute;
    left: 12px;
    bottom: 12px;
    display: flex;
    flex-direction: column;
    gap: 4px;
    max-width: 220px;
    padding: 12px;
    background: var(--white);
    border-radius: var(--p-radius-flaeche);
    box-shadow: var(--ui-float-shadow);
    font-size: var(--ui-fs-1);
    line-height: var(--p-zeile-klein);
    color: var(--tinte);
    cursor: default;
  }
  /* über der Maßstabsleiste am unteren Rand (SheetViewControls: 14 px Abstand + rund 20 px hoch), nicht auf ihr (Nutzer 05.12.2026) */
  .band-legend.over-scale {
    bottom: 48px;
  }
  .band-legend ul {
    display: flex;
    flex-direction: column;
    gap: 4px;
    margin: 4px 0 0;
    padding: 0;
    list-style: none;
  }
  .band-legend li {
    display: flex;
    align-items: center;
    gap: 8px;
  }
  .bl-titel {
    font-weight: var(--p-gewicht-betont);
  }
  .bl-sub {
    color: var(--tinte-2);
  }
  .bl-sw {
    width: 16px;
    height: 4px;
    flex: none;
  }
  .canvas {
    flex: 1;
    min-height: 0;
    position: relative;
    padding: 16px;
    background: var(--flaeche-plan);
    cursor: grab;
    touch-action: none;
    outline: none;
    user-select: none;
  }
  .canvas.dragging {
    cursor: grabbing;
  }
  .canvas:focus-visible {
    box-shadow: inset 0 0 0 2px var(--zustand);
  }
  .orient {
    position: absolute;
    top: 10px;
    right: 12px;
    display: grid;
    justify-items: center;
    gap: 4px;
  }
  .north {
    display: grid;
    justify-items: center;
    padding: 4px;
    border: 0;
    border-radius: var(--r-bedien, 8px);
    background: none;
    color: var(--tinte-2);
    font: var(--p-gewicht-betont) var(--p-schrift-11)/1 var(--font-family-mono);
    cursor: pointer;
  }
  .north:hover,
  .north:focus-visible {
    color: var(--tinte-1, currentColor);
    background: var(--white);
    box-shadow: var(--ui-float-shadow);
  }
  .north svg {
    transition: transform 0.2s ease;
  }
  .turn {
    display: grid;
    justify-items: center;
    gap: 2px;
    padding: 4px;
    background: var(--white);
    border-radius: var(--r-panel);
    box-shadow: var(--ui-float-shadow);
  }
  .turn-deg {
    display: flex;
    align-items: center;
    gap: 1px;
    font: var(--p-schrift-12, 12px)/1 var(--font-family-mono);
    color: var(--tinte-2);
  }
  .turn-deg input {
    width: 44px;
    height: 26px;
    padding: 0 4px;
    border: 1px solid var(--kante, #ddd);
    border-radius: 6px;
    font: inherit;
    text-align: right;
  }
  /* Zoom als Schwebeleiste (Radius 10, Haarlinie + Schwebeschatten), Prozent als Wert */
  .zoom {
    position: absolute;
    right: 12px;
    bottom: 12px;
    /* sehr schmales Blatt (Panel, Assistent und Inspektor offen): umbrechen statt am Blattrand abgeschnitten zu werden */
    max-width: calc(100% - 24px);
    display: flex;
    flex-wrap: wrap;
    justify-content: flex-end;
    align-items: center;
    gap: 2px;
    padding: 4px;
    background: var(--white);
    border-radius: var(--r-panel);
    box-shadow: var(--ui-float-shadow);
    cursor: default;
  }
  .pct {
    min-width: 52px;
    height: var(--h-bedien);
    border: 0;
    background: none;
    border-radius: var(--r-knopf-s);
    font: var(--p-gewicht-betont) var(--p-schrift-12) var(--font-family-mono);
    font-variant-numeric: tabular-nums;
    color: var(--tinte);
    cursor: pointer;
    transition: background-color var(--p-dauer-bedien) var(--p-kurve-aus);
  }
  @media (hover: hover) and (pointer: fine) {
  .pct:hover {
    background: var(--hover);
  }
}
  .pct:focus-visible {
    outline: 2px solid var(--fokus);
    outline-offset: 2px;
  }
  .sep {
    width: 1px;
    height: 18px;
    background: var(--linie);
    margin: 0 4px;
  }
  /* Maßstabsleiste im Blatt nur für den Export; auf dem Bildschirm am Rand (SheetViewControls, Nutzer 04.12.2026) */
  .export-scale {
    display: none;
  }
  .canvas svg {
    width: 100%;
    height: 100%;
    display: block;
  }
  .unit {
    cursor: pointer;
    outline: none;
  }
  /* Hover: 5 % Violett innen, Kante Flieder; die Auswahl selbst zeichnet PlanSelection */
  .unit:focus-visible .unit-outline {
    stroke: var(--v-300);
    stroke-width: 1.5;
    fill: color-mix(in srgb, var(--graphite-100) 5%, transparent);
  }
  @media (hover: hover) and (pointer: fine) {
  .unit:hover .unit-outline {
    stroke: var(--v-300);
    stroke-width: 1.5;
    fill: color-mix(in srgb, var(--graphite-100) 5%, transparent);
  }
}
  @keyframes sheet-in {
    from {
      opacity: 0;
      transform: translateY(6px);
    }
  }
  /* schmales Blatt (Panel links offen): Legende und Darstellungsart weichen, Titel, Geschoss und Bearbeiten bleiben lesbar */
  @container (max-width: 640px) {
    .legend,
    .mode {
      display: none;
    }
  }
  @container (max-width: 470px) {
    .back {
      display: none;
    }
  }
  /* „Bearbeitet“ ist kein Verstoß: schlichter Text statt Warnmarke */
  .edited-tag {
    font-size: var(--ui-fs-1);
    color: var(--tinte-2);
    white-space: nowrap;
  }
  .canvas.editing {
    cursor: default;
  }
  /* Hinweis zu gesperrten Bauteilen und Ansichten (E0): klein, sachlich, folgt dem Zeiger */
  .lock-tip {
    position: absolute;
    z-index: 30;
    max-width: 280px;
    padding: 8px 8px;
    border-radius: var(--r-knopf-s);
    background: var(--ui-tooltip-bg, var(--graphite-100));
    color: var(--ui-tooltip-text, var(--white));
    font-size: var(--p-schrift-12);
    line-height: var(--p-zeile-klein);
    pointer-events: none;
    box-shadow: 0 2px 8px color-mix(in srgb, var(--shadow-ink) 18%, transparent);
  }
  .garage-wait {
    font-size: var(--ui-fs-1);
    color: var(--tinte-2);
    white-space: nowrap;
  }
  .edit-locked {
    display: inline-flex;
    cursor: help;
  }
  .edit-locked :global(button) {
    pointer-events: none;
  }
  .edit-bar .hint.lock {
    color: var(--ui-warn-text);
  }
  /* E3: abgelehnter Abschnitt bzw. Knoten – Grund in Rot */
  .edit-bar .hint.bad {
    color: var(--graphite-100);
  }
  .edit-stack {
    position: absolute;
    left: 12px;
    right: 12px;
    top: 12px;
    max-height: calc(100% - 80px);
    display: flex;
    flex-direction: column;
    align-items: flex-start;
    gap: 8px;
    z-index: 3;
    pointer-events: none;
  }
  .edit-stack > :global(*) {
    pointer-events: auto;
  }
  .edit-bar {
    align-self: stretch;
    display: flex;
    align-items: center;
    gap: 8px;
    min-height: 40px;
    padding: 4px 8px;
    border-radius: var(--r-panel);
    background: var(--white);
    box-shadow: var(--ui-float-shadow);
    font-size: var(--ui-fs-1);
    z-index: 3;
    flex-wrap: wrap;
  }
  .edit-bar .sep {
    width: 1px;
    align-self: stretch;
    background: var(--linie);
    margin: 4px 2px;
  }
  .edit-bar .grow {
    flex: 1 1 8px;
  }
  .edit-bar .hint,
  .edit-bar .state {
    color: var(--tinte-2);
  }
  /* Bedienhinweis: füllt den Rest der Zeile und kürzt, statt „Fertig“ in eine zweite Zeile zu schieben (Browsertest 18.11.) */
  .edit-bar .hint:not(.light) {
    flex: 1 1 0;
    min-width: 80px;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .edit-bar .state.err,
  .edit-bar .warn {
    color: var(--ui-warn-text);
  }
  .edit-bar .warn {
    flex: 1 1 0;
    min-width: 60px;
    max-width: 320px;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  /* Bewegungsflächen (Dok. 58): Fehler rot wie die Konflikte im Plan, Hinweise gedämpft */
  .edit-bar .warn.err {
    color: var(--ui-danger);
  }
  .edit-bar .warn.soft {
    color: var(--ui-text-2);
  }
  .edit-bar .light.warn {
    flex: none;
    max-width: none;
  }
  /* Auswahlfelder der Leiste (Select) füllen ihren Wrapper, 32 hoch */
  .edit-bar .sel {
    min-width: 0;
  }
  .edit-bar .room-name {
    height: var(--h-bedien);
    padding: 0 8px;
    border: 1px solid var(--linie);
    border-radius: var(--p-radius-bedien);
    background: var(--white);
    font: inherit;
    color: inherit;
    min-width: 0;
    width: 150px;
  }
  .edit-bar .room-name:focus {
    border-color: var(--zustand);
    outline: 2px solid var(--fokus);
    outline-offset: 2px;
  }
  .edit-bar .wall-label {
    color: var(--ui-text-2);
    white-space: nowrap;
  }
  .edit-bar .from-pattern {
    max-width: 22ch;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    color: var(--ui-text-2);
  }
  .edit-bar .division {
    padding: 2px 8px;
    border-radius: var(--r-marke);
    background: var(--ui-warn-soft);
    color: var(--ui-warn);
    font-weight: var(--p-gewicht-betont);
    white-space: nowrap;
  }
  .edit-bar .depth {
    display: inline-flex;
    align-items: center;
    gap: 4px;
    white-space: nowrap;
  }
  .edit-bar .depth input {
    width: 64px;
    height: var(--h-bedien);
    padding: 0 6px;
    border: 1px solid var(--ui-line);
    border-radius: var(--ui-r-sm);
    background: var(--ui-surface);
    font: inherit;
    color: inherit;
    text-align: right;
  }
  .lg-sw {
    width: 12px;
    height: 12px;
    border: 1px solid color-mix(in srgb, var(--graphite-100) 18%, transparent);
    flex-shrink: 0;
  }
</style>
