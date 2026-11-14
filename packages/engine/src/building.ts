/**
 * Assembly of Building objects (blocks + meshDatas) from centrelines.
 */
import { coreContact, planBlock, type PlanBlockResult } from './floorplan.js';
import { bbox, dist, norm, perp, polylineLength, rotate, round, roundPt, signedArea, sub, type V } from './geometry.js';
import type { SegBlock } from './segmentation.js';
import { teilungInfeasibleFields } from './teilungCheck.js';
import {
  CORNER_IDS,
  GENERIC_ID,
  chooseTypologyForMix,
  chooseVariant,
  rankVariants,
  emptyCounter,
  estimateFloorNia,
  FAMILIES,
  familyFits,
  familyNia,
  feasibleFamilies,
  getFamily,
  getVariant,
  isLaubengangId,
  targetShares,
  THROUGH_MIN_DEPTH,
  UNIT_SIZES,
  type UnitCounter,
  type UnitType,
} from './typologies.js';
import type { Block, BlockPlanConfig, Building, LineData, MeshData, Roof, TargetUnitDistribution } from './types.js';

export interface BlockSpec {
  /** world (evaluation-frame) centreline */
  centerline: V[];
  typologyId: string;
  /** keep this variant (regenerate with unchanged mix); otherwise chosen */
  variantId?: string;
  startGable: boolean;
  endGable: boolean;
  corner: boolean;
  numberOfFloors: number;
  floorFunctionIds?: string[];
  isFlipped?: boolean | null;
  isMirrored?: boolean | null;
  zOffset?: number;
  floorsBelowLevelZero?: number;
  roof?: Roof;
  /** allow switching to another family of the same depth/length when choosing the variant */
  allowFamilyChange?: boolean;
  /** Sides covered by abutting parts up to a storey count (point tower next to a lower wing) */
  covered?: { side: 'x0' | 'x1' | 'y0' | 'y1'; floors: number }[];
}

export interface BuildingSpec {
  id: string;
  /** world centreline (closed rings repeat the first point) */
  points: V[];
  width: number;
  blocks: BlockSpec[];
  firstFloorHeight: number;
  floorHeight: number;
  targetUnitDistribution: TargetUnitDistribution;
  cfg: BlockPlanConfig;
  /** shared counter steering the unit mix across buildings */
  counter?: UnitCounter;
  /** keep given transformation position instead of the bbox centre */
  position?: V & { z?: number };
  properties?: Building['properties'];
  facadeAlignment?: 'left' | 'center' | 'right';
  /** building rotation in degrees (local → world), for the orientation of the plans */
  rotation?: number;
  /** world point inside the courtyard / plot (e.g. zone centroid) – courtyard side for straight bars */
  courtyardHint?: V;
}

/**
 * Core side per block (writes the field `isFlipped`).
 * Rule: cores sit on the shaded
 * (north) facade and – for east/west facades – on the courtyard side; the sunny / street side gets the
 * living rooms and the small unit in front of the core. Score per side: north component of the facade normal
 * + 0.5 if it faces the courtyard. Northern hemisphere assumed (no latitude in the engine).
 */
export function chooseCoreSide(centerline: V[], buildingPoints: V[], rotationDeg = 0, courtyardHint?: V, opts: { gallery?: boolean } = {}): boolean {
  // longest segment defines the block orientation
  let dir: V = { x: 1, y: 0 };
  let mid: V = centerline[0] ?? { x: 0, y: 0 };
  let best = -1;
  for (let i = 1; i < centerline.length; i++) {
    const l = dist(centerline[i - 1], centerline[i]);
    if (l > best) {
      best = l;
      dir = norm(sub(centerline[i], centerline[i - 1]));
      mid = { x: (centerline[i - 1].x + centerline[i].x) / 2, y: (centerline[i - 1].y + centerline[i].y) / 2 };
    }
  }
  const leftLocal = perp(dir);
  const leftWorld = rotate(leftLocal, rotationDeg);
  // courtyard side: interior of a bent / closed building, else towards the hint
  let courtLeft = 0;
  let courtW = 0.5;
  const pts = buildingPoints.length > 2 ? buildingPoints : [];
  const area = pts.length ? signedArea(pts) : 0;
  const len = polylineLength(buildingPoints);
  if (pts.length && Math.abs(area) > 0.02 * len * len) {
    courtLeft = area > 0 ? 1 : -1;
    // geschlossener Blockrand (Nutzer 14.11.2026, Lärm): die Außenseite liegt an der Straße – Kern und Schlafräume zum
    // ruhigen Hof, Wohnräume zur Straße; der Hof wiegt dann schwerer als die Nordlage
    if (isClosed(buildingPoints) || opts.gallery) courtW = 1.5;
  } else if (courtyardHint) {
    const h = sub(courtyardHint, mid);
    const side = leftLocal.x * h.x + leftLocal.y * h.y;
    if (Math.abs(side) > 1e-6) courtLeft = side > 0 ? 1 : -1;
  }
  // Laubengang (A-08, Nutzer 14.11.2026): die Galerie liegt zur Nord- bzw. Lärmseite – im Blockrand und Winkel zur Straße,
  // damit Wohnen und Schlafen ruhig zum Hof liegen (keine Schlafraumfenster zur Galerie, C-H7); am freien Riegel zur
  // Nordseite und weg vom Grundstücksinneren
  if (opts.gallery) courtLeft = -courtLeft;
  const scoreLeft = leftWorld.y + courtW * (courtLeft > 0 ? 1 : 0);
  const scoreRight = -leftWorld.y + courtW * (courtLeft < 0 ? 1 : 0);
  return scoreLeft > scoreRight + 1e-9; // true → core on the left (+y) facade = flipped
}

function isClosed(pts: V[]): boolean {
  return pts.length >= 4 && dist(pts[0], pts[pts.length - 1]) <= 0.5;
}

export function defaultFloorFunctions(floors: number): string[] {
  return Array.from({ length: Math.max(1, floors) }, (_, i) => (i === 0 ? 'commercial' : 'apartments'));
}

export function adjustFloorFunctions(ids: string[] | undefined, floors: number): string[] {
  if (!ids || !ids.length) return defaultFloorFunctions(floors);
  const out = ids.slice(0, Math.max(1, floors));
  while (out.length < Math.max(1, floors)) out.push(ids[ids.length - 1] === 'commercial' && out.length > 0 ? 'apartments' : ids[ids.length - 1]);
  return out;
}

export interface AssembledBuilding {
  building: Building;
  plans: PlanBlockResult[];
}

export function assembleBuilding(spec: BuildingSpec): AssembledBuilding {
  const center: V = spec.position
    ? { x: spec.position.x, y: spec.position.y }
    : (() => {
        const bb = bbox(spec.points);
        return { x: round((bb.minX + bb.maxX) / 2, 3), y: round((bb.minY + bb.maxY) / 2, 3) };
      })();
  const rel = (p: V) => roundPt(sub(p, center), 3);
  const shares = targetShares(spec.targetUnitDistribution);
  const counter = spec.counter ?? emptyCounter();
  const blocks: Block[] = [];
  const meshDatas: MeshData[] = [];
  const lineDatas: LineData[] = [];
  const plans: PlanBlockResult[] = [];
  spec.blocks.forEach((bs, index) => {
    const centerline = bs.centerline.map(rel);
    const floors = Math.max(1, Math.round(bs.numberOfFloors));
    const fam = getFamily(bs.typologyId);
    let typologyId = bs.typologyId;
    let variantId = '1';
    let units = getVariant(bs.typologyId, '1').units;
    const floorFunctionIds = adjustFloorFunctions(bs.floorFunctionIds, floors);
    let altPick: (() => { typologyId: string; variantId: string; units: UnitType[] }) | null = null;
    let lgAltPick: (() => { typologyId: string; variantId: string; units: UnitType[] } | null) | null = null;
    let spAlt: (() => { pick: { typologyId: string; variantId: string; units: UnitType[] }; flip: boolean }) | null = null;
    let flipped = bs.isFlipped ?? chooseCoreSide(centerline, spec.points.map(rel), spec.rotation ?? 0, spec.courtyardHint ? rel(spec.courtyardHint) : undefined, { gallery: isLaubengangId(bs.typologyId) });
    if (bs.typologyId !== GENERIC_ID && fam) {
      if (bs.variantId) {
        const v = getVariant(bs.typologyId, bs.variantId);
        variantId = v.variantId;
        units = v.units;
      } else {
        const length = polylineLength(centerline);
        const joint =
          bs.allowFamilyChange && !bs.corner
            ? chooseTypologyForMix({ width: spec.width, length, startGable: bs.startGable, endGable: bs.endGable, corner: false, laubengang: !!fam.laubengang }, spec.cfg, floors - 1, counter, shares)
            : null;
        const v =
          joint ??
          chooseVariant(bs.typologyId, estimateFloorNia(length, spec.width, spec.cfg, fam.spans, bs.startGable, bs.endGable, bs.corner, !!fam.laubengang), floors - 1, counter, shares, {
            length,
            width: spec.width,
            cfg: spec.cfg,
          });
        // Dok. 41 Schritt 1e: die besten Varianten wirklich auslegen und die erste nehmen, deren durchgesteckte Felder in
        // der gemessenen Spanne des Grundrissgenerators liegen (sonst die mit den wenigsten Feldern außerhalb)
        const vFam = getFamily(v.typologyId) ?? fam;
        const avail = estimateFloorNia(length, spec.width, spec.cfg, vFam.spans, bs.startGable, bs.endGable, bs.corner, !!vFam.laubengang);
        const ranked = rankVariants(v.typologyId, avail, floors - 1, counter, shares, { length, width: spec.width, cfg: spec.cfg });
        // Eckmodule: alle Varianten prüfen (die Teilung ist zwischengespeichert; die Eckteilung entscheidet, ob eine Variante geht)
        // Eckmodule: auch die Varianten der anderen Eck-Typologie (AF3_c_corner / AF3_cm_corner werden beim Segmentieren nur abwechselnd
        // vergeben; AF3_cm_corner hat drei Varianten – Staging-Ring 14.11.2026: keine davon teilte die Ecke regelkonform, viele der anderen)
        const otherCorner = bs.corner
          ? CORNER_IDS.filter((id) => id !== v.typologyId && getFamily(id)).flatMap((id) => rankVariants(id, avail, floors - 1, counter, shares, { length, width: spec.width, cfg: spec.cfg }))
          : [];
        // Laubengang: alle Varianten aller Laubengang-Familien (die Ampel je Feld entscheidet – die Mix-Reihung allein wählt sonst
        // 3-Zi-Wohnungen, die an der Galerie nicht planbar sind), auch außerhalb der gemessenen Abschnittslänge: ein 30-m-Riegel bei
        // 11 m Tiefe ist mitunter nur mit drei Wohnungen planbar, LG3 ist aber auf 19–28 m gemessen
        const lgCtx = { width: spec.width, length, startGable: bs.startGable, endGable: bs.endGable, corner: false, laubengang: true };
        const otherLg = fam.laubengang
          ? FAMILIES.filter((f) => f.laubengang && f.id !== v.typologyId)
              // gemessene Abschnittslänge zuerst, die übrigen erst danach
              .sort((a, b) => Number(!familyFits(a, lgCtx)) - Number(!familyFits(b, lgCtx))).flatMap((f) => rankVariants(f.id, familyNia(f, lgCtx, spec.cfg), floors - 1, counter, shares, { length, width: spec.width, cfg: spec.cfg }))
          : [];
        const candidates = [v, ...ranked.filter((c) => c.variantId !== v.variantId), ...otherCorner, ...otherLg].slice(0, fam.laubengang ? 120 : bs.corner ? 80 : 12);
        const choose = (noL4Skew: boolean, list = candidates, flip = flipped, skip?: (c: (typeof candidates)[number]) => boolean) => {
        let pick = v;
        let pickBad = Infinity;
        for (const c of list) {
          if (skip?.(c)) continue;
          const trial = planBlock({
            centerline, width: spec.width, typologyId: c.typologyId, variantId: c.variantId, units: c.units, numberOfFloors: floors,
            firstFloorHeight: spec.firstFloorHeight, floorHeight: spec.floorHeight, floorFunctionIds, startGable: bs.startGable, endGable: bs.endGable,
            blockIndex: index, buildingId: spec.id, cfg: spec.cfg, zOffset: bs.zOffset ?? 0, flipped: flip, covered: bs.covered, noL4Skew,
          });
          // übergroße oder zu kleine Wohnungen (z. B. am Eckkern) zählen wie nicht planbare Felder
          // Wohnungen ohne Kernkontakt (z. B. vier Wohnungen in einer zu kurzen Ecke) zählen ebenso
          // Laubengang: jede Wohnung liegt an der Galerie (Eingang dort), nicht am Kern
          const noAccess = trial.teilung?.access === 'laubengang' ? 0 : trial.layout.tiles.filter((t) => t.length && coreContact(t, trial.layout.cores) < 0.99).length;
          const floor0 = trial.units[0]?.floor;
          const offBand = trial.units.filter((u) => u.floor === floor0).filter((u) => { const r = UNIT_SIZES[u.type]; return !!r && (u.area < r.min * 0.93 || u.area > r.max * 1.07); }).length;
          const bad = (trial.teilung
            ? teilungInfeasibleFields({ teilung: trial.teilung, centerline, width: spec.width, outerWallThickness: spec.cfg.outerWallThickness, startGable: !!bs.startGable, endGable: !!bs.endGable })
            : 0) + offBand + noAccess + trial.cornerViolations;
          if (bad < pickBad) {
            pick = c;
            pickBad = bad;
          }
          if (bad === 0) break;
        }
        return { pick, bad: pickBad };
        };
        let { pick, bad } = choose(false);
        // Laubengang nur, wo die Galerie planbare Felder trägt (Nutzer 14.11.2026): hat keine Laubengang-Variante nur planbare
        // Felder (z. B. 12 m Tiefe ohne Giebel – das Kernstück hinter dem Laubengangkern ist dort nicht planbar), wechselt der
        // Abschnitt ab 11 m Tiefe auf den Spänner, wenn dieser regelkonform teilt; Kern dann wie beim Spänner zur Hofseite
        if (fam.laubengang && bad > 0 && bs.isFlipped == null && spec.width >= THROUGH_MIN_DEPTH - 1e-6) {
          const spCtx = { ...lgCtx, laubengang: false };
          const spList = feasibleFamilies(spCtx).flatMap((f) => rankVariants(f.id, familyNia(f, spCtx, spec.cfg), floors - 1, counter, shares, { length, width: spec.width, cfg: spec.cfg })).slice(0, 24);
          const spFlip = chooseCoreSide(centerline, spec.points.map(rel), spec.rotation ?? 0, spec.courtyardHint ? rel(spec.courtyardHint) : undefined);
          const sp = spList.length ? choose(false, spList, spFlip) : null;
          if (sp && sp.bad === 0) {
            // die beste Laubengang-Variante bleibt Ersatzteilung (Rückfall des Servers, falls der Spänner keinen Grundriss bekommt)
            const lgPick = pick;
            const lgFlip = flipped;
            spAlt = () => ({ pick: lgPick, flip: lgFlip });
            pick = sp.pick;
            bad = 0;
            flipped = spFlip;
          }
        }
        altPick = bs.corner ? () => choose(true).pick : null;
        // Laubengang: Ersatzteilung mit einer anderen planbaren Wohnungsfolge an derselben Galerie (Rückfallebene des Servers,
        // wenn der Generator die erste Teilung nicht plant – z. B. je nach Himmelsrichtung andere Muster)
        if (isLaubengangId(pick.typologyId)) {
          const first = pick.units.join(',');
          lgAltPick = () => {
            const r = choose(false, candidates.filter((c) => isLaubengangId(c.typologyId)), flipped, (c) => c.units.join(',') === first);
            return r.bad === 0 ? r.pick : null;
          };
        }
        typologyId = pick.typologyId;
        variantId = pick.variantId;
        units = pick.units;
      }
      for (const u of units) counter[u] += Math.max(0, floors - 1);
    } else if (!fam) {
      units = [];
    }
    const plan = planBlock({
      centerline,
      width: spec.width,
      typologyId,
      variantId,
      units,
      numberOfFloors: floors,
      firstFloorHeight: spec.firstFloorHeight,
      floorHeight: spec.floorHeight,
      floorFunctionIds,
      startGable: bs.startGable,
      endGable: bs.endGable,
      blockIndex: index,
      buildingId: spec.id,
      cfg: spec.cfg,
      zOffset: bs.zOffset ?? 0,
      flipped,
      covered: bs.covered,
    });
    // schiefe Ecke mit 4-Zi-Eckmuster (Nutzer 14.11.2026): die Teilung, die ohne das Muster gewählt würde, als Ersatz – der Server
    // rechnet sie, wenn die Ecke mit dem 4-Zi-Muster keinen Grundriss bekommt (Eck-Matrix: 88°/92° plant, 96° nicht immer)
    if (plan.skewL4 && plan.teilung) {
      const a = altPick ? altPick() : { typologyId, variantId, units };
      const alt = planBlock({
        centerline, width: spec.width, typologyId: a.typologyId, variantId: a.variantId, units: a.units, numberOfFloors: floors,
        firstFloorHeight: spec.firstFloorHeight, floorHeight: spec.floorHeight, floorFunctionIds, startGable: bs.startGable, endGable: bs.endGable,
        blockIndex: index, buildingId: spec.id, cfg: spec.cfg, zOffset: bs.zOffset ?? 0, flipped, covered: bs.covered, noL4Skew: true,
      }).teilung;
      if (alt && JSON.stringify(alt.fields) !== JSON.stringify(plan.teilung.fields)) plan.teilung.alt = alt;
    }
    if (spAlt && plan.teilung && !plan.teilung.alt) {
      const { pick: a, flip } = spAlt();
      const alt = planBlock({
        centerline, width: spec.width, typologyId: a.typologyId, variantId: a.variantId, units: a.units, numberOfFloors: floors,
        firstFloorHeight: spec.firstFloorHeight, floorHeight: spec.floorHeight, floorFunctionIds, startGable: bs.startGable, endGable: bs.endGable,
        blockIndex: index, buildingId: spec.id, cfg: spec.cfg, zOffset: bs.zOffset ?? 0, flipped: flip, covered: bs.covered,
      }).teilung;
      if (alt) plan.teilung.alt = alt;
    }
    if (lgAltPick && plan.teilung?.access === 'laubengang' && !plan.teilung.alt) {
      const a = lgAltPick();
      const alt = a
        ? planBlock({
            centerline, width: spec.width, typologyId: a.typologyId, variantId: a.variantId, units: a.units, numberOfFloors: floors,
            firstFloorHeight: spec.firstFloorHeight, floorHeight: spec.floorHeight, floorFunctionIds, startGable: bs.startGable, endGable: bs.endGable,
            blockIndex: index, buildingId: spec.id, cfg: spec.cfg, zOffset: bs.zOffset ?? 0, flipped, covered: bs.covered,
          }).teilung
        : null;
      if (alt && JSON.stringify(alt.fields) !== JSON.stringify(plan.teilung.fields)) plan.teilung.alt = alt;
    }
    // Eckmodule: die Typen ergeben sich aus den Feldflächen (Regel B) – der Zähler der Wohnungsverteilung folgt dem Plan
    if (bs.corner && plan.teilung && bs.typologyId !== GENERIC_ID && fam) {
      for (const u of units) counter[u] -= Math.max(0, floors - 1);
      for (const f of plan.teilung.fields) counter[f.unitType as UnitType] += Math.max(0, floors - 1);
    }
    plans.push(plan);
    meshDatas.push(...plan.meshDatas);
    lineDatas.push(...plan.lineDatas);
    blocks.push({
      centerline,
      typologyId,
      variantId,
      numberOfFloors: floors,
      floorsBelowLevelZero: bs.floorsBelowLevelZero ?? 0,
      firstFloorHeight: spec.firstFloorHeight,
      floorHeight: spec.floorHeight,
      isFlipped: flipped,
      isMirrored: bs.isMirrored ?? false,
      zOffset: bs.zOffset ?? 0,
      floorFunctionIds,
      roof: bs.roof ?? { type: 'flat' },
      ...(bs.covered?.length ? { coveredSides: bs.covered } : {}),
      ...(plan.teilung ? { teilung: plan.teilung } : {}),
    });
  });
  const building: Building = {
    id: spec.id,
    type: 'building',
    footprint: { type: 'polyline', points: spec.points.map(rel), width: spec.width, alignment: 'center' },
    detailing: { type: 'detailed', facadeAlignment: spec.facadeAlignment ?? 'left', blocks, meshDatas, lineDatas },
    transformation: { position: { x: center.x, y: center.y, z: spec.position?.z ?? 0 }, rotation: 0 },
    targets: { targetUnitDistribution: spec.targetUnitDistribution },
    properties: spec.properties ?? { isLocked: false, isVisible: true },
  };
  return { building, plans };
}

/** Convert segmentation output into block specs. */
export function segBlocksToSpecs(blocks: SegBlock[], floors: number, toWorld: (p: V) => V, allowFamilyChange = true): BlockSpec[] {
  return blocks.map((b) => ({
    centerline: b.centerline.map(toWorld),
    typologyId: b.typologyId,
    startGable: b.startGable,
    endGable: b.endGable,
    corner: b.corner,
    numberOfFloors: floors,
    isMirrored: b.typologyId === 'AF3_cm_corner',
    allowFamilyChange,
  }));
}
