/**
 * Assembly of Building objects (blocks + meshDatas) from centrelines.
 */
import { coreContact, planBlock, type PlanBlockResult, type Teilung } from './floorplan.js';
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
  /** Laubengang unter 11 m: Galerie an der Hofseite (true) oder Straßenseite (false), aus der Segmentierung (Regel LG-7) */
  courtGallery?: boolean;
  /** Laubengang-Eckabschnitt: Galerie des zweiten Arms an der Außenseite der Drehung (Regel LG-7a, segmentation.ts); wird als
   * `isFlipped` des Blocks gespeichert */
  lgArmBOuter?: boolean;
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
export function chooseCoreSide(centerline: V[], buildingPoints: V[], rotationDeg = 0, courtyardHint?: V, opts: { gallery?: boolean; courtGallery?: boolean } = {}): boolean {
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
    if (isClosed(buildingPoints)) courtW = 1.5;
    // Laubengang im Blockrand und im Winkel (Regel LG-1): die Galerie liegt in JEDEM Flügel auf derselben Seite – sonst wechselt
    // sie an den Ecken die Seite und die Galerien zweier Flügel treffen sich nie. Nordlage zählt hier nicht.
    //  - ab 11 m Tiefe (Ecken als Spänner-Eckmodul): an der Straßenseite (A-08, Nutzer 14.11.2026 „Schlafräume an den
    //    straßenabgewandten Seiten“) – Wohnen und Schlafen ruhig zum Hof; Abwägung am Südflügel: Lärm vor Besonnung, die
    //    Wohnräume liegen dort nach Norden zum Hof, die Küchen an der Galerie nach Süden.
    //  - unter 11 m (Laubengang-Ecken als Stoß, Regel LG-2): je Arm aus der Segmentierung (opts.courtGallery, Regel LG-7
    //    segmentation.ts assignGalleries): Lärm und Besonnung je Arm abgewogen, der an einer Stoß-Ecke durchlaufende Arm hat die
    //    Galerie zum Hof (seine Eckwohnung braucht Straße und Giebel als Fensterseiten); im Rechteck-Blockrand liegen damit die
    //    Galerien des Nord- und Südflügels an der Straße. Laubengang-Eckabschnitte binden ebenso (Regel LG-7a, Galerie des zweiten
    //    Arms über `lgArmBOuter`). Ohne Angabe aus der Segmentierung (Baukörper von Hand): zum Hof.
    if (opts.gallery) return opts.courtGallery ? courtLeft > 0 : courtLeft < 0;
  } else if (courtyardHint) {
    const h = sub(courtyardHint, mid);
    const side = leftLocal.x * h.x + leftLocal.y * h.y;
    if (Math.abs(side) > 1e-6) courtLeft = side > 0 ? 1 : -1;
  }
  // Laubengang am freien Riegel (Regel LG-1, A-08): Galerie zur Nordseite und weg vom Grundstücksinneren (Wohnen zum Garten)
  if (opts.gallery) courtLeft = -courtLeft;
  const scoreLeft = leftWorld.y + courtW * (courtLeft > 0 ? 1 : 0);
  const scoreRight = -leftWorld.y + courtW * (courtLeft < 0 ? 1 : 0);
  return scoreLeft > scoreRight + 1e-9; // true → core on the left (+y) facade = flipped
}

/**
 * Ersatzteilungen einer Laubengang-Ecke mit anderer Wohnungsfolge (Regel LG-6a). Mit der Teilung selbst und der freien Suche am Ende
 * bleibt die Kette im Rahmen des Servers (apps/api MAX_ALT = 4 Ersatzstufen).
 */
export const LG_CORNER_ALTS = 3;

/**
 * Laubengang-Teilung ohne Kerne und Felder (Regel LG-6): nur die Galerien. Der Adapter markiert damit die Galerieseite, verankert
 * aber nichts – der Generator sucht frei mit Kernen im Umriss. Letzte Rückfallebene einer Laubengang-Teilung (Teilung.alt).
 */
export function galleryOnly(t: Teilung): Teilung {
  return { schema: t.schema, revision: t.revision, cores: [], fields: [], typologyId: t.typologyId, variantId: t.variantId, access: 'laubengang', galleries: t.galleries };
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
    let lgAltPick: (() => { typologyId: string; variantId: string; units: UnitType[] }[]) | null = null;
    // Laubengang-Eckabschnitt: `flipped` legt die Galerie des zweiten Arms an die Außenseite der Drehung (Regel LG-7a; der erste Arm
    // hat sie immer an der Innenseite, floorplan.ts); ohne Angabe beide an der Innenseite
    const lgCornerBlock = !!bs.corner && isLaubengangId(bs.typologyId);
    const flipped = lgCornerBlock ? (bs.lgArmBOuter ?? bs.isFlipped ?? false) : bs.isFlipped ?? chooseCoreSide(centerline, spec.points.map(rel), spec.rotation ?? 0, spec.courtyardHint ? rel(spec.courtyardHint) : undefined, { gallery: isLaubengangId(bs.typologyId), courtGallery: bs.courtGallery ?? spec.width < THROUGH_MIN_DEPTH - 1e-6 });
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
        const otherCorner = bs.corner && !fam.laubengang
          ? CORNER_IDS.filter((id) => id !== v.typologyId && getFamily(id)).flatMap((id) => rankVariants(id, avail, floors - 1, counter, shares, { length, width: spec.width, cfg: spec.cfg }))
          : [];
        // Laubengang: alle Varianten aller Laubengang-Familien (die Ampel je Feld entscheidet – die Mix-Reihung allein wählt sonst
        // 3-Zi-Wohnungen, die an der Galerie nicht planbar sind), auch außerhalb der gemessenen Abschnittslänge: ein 30-m-Riegel bei
        // 11 m Tiefe ist mitunter nur mit drei Wohnungen planbar, LG3 ist aber auf 19–28 m gemessen
        // (Laubengang-Ecke: nur die Laubengang-Eckfamilien)
        const lgCtx = { width: spec.width, length, startGable: bs.startGable, endGable: bs.endGable, corner: !!bs.corner, laubengang: true };
        const otherLg = fam.laubengang
          ? FAMILIES.filter((f) => f.laubengang && !!f.corner === !!bs.corner && f.id !== v.typologyId)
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
        const { pick } = choose(false);
        // Laubengang bleibt Laubengang (Regel LG-5, Prüfung 15.11.2026): kein Wechsel auf den Spänner, wenn keine Variante lauter
        // planbare Felder hat – die Rückfallebenen der Teilung (andere Wohnungsfolge, dann freie Suche an derselben Galerie, siehe
        // unten) sichern den Grundriss, und 3D, Kennzahlen und Grundriss zeigen dieselbe Erschließung
        altPick = bs.corner && !fam.laubengang ? () => choose(true).pick : null;
        // Laubengang: Ersatzteilung mit einer anderen planbaren Wohnungsfolge an derselben Galerie (Rückfallebene des Servers,
        // wenn der Generator die erste Teilung nicht plant – z. B. je nach Himmelsrichtung andere Muster)
        // Laubengang-Ecken (Regel LG-6a, Prüfung 15.11.2026: schiefe Ecken bei 10 m): bis zu LG_CORNER_ALTS Ersatzteilungen mit je
        // anderer Wohnungsfolge und lauter planbaren Feldern – die Ampel misst gerade Felder; an der schiefen Ecke scheiterte der
        // Generator mitunter an einem grünen Eckfeld (3-Zi-Feld 9,8 × 7,8 m mit Schräge, Diele über die letzte Tür hinaus), und mit nur
        // einer Ersatzteilung fiel die Ecke auf die freie Suche mit fast nur 1-Zi-Wohnungen
        if (isLaubengangId(pick.typologyId)) {
          const seen = new Set([pick.units.join(',')]);
          const lgList = candidates.filter((c) => isLaubengangId(c.typologyId));
          lgAltPick = () => {
            const out: { typologyId: string; variantId: string; units: UnitType[] }[] = [];
            for (let i = 0; i < (bs.corner ? LG_CORNER_ALTS : 1); i++) {
              const r = choose(false, lgList, flipped, (c) => seen.has(c.units.join(',')));
              if (r.bad !== 0) break;
              seen.add(r.pick.units.join(','));
              out.push(r.pick);
            }
            return out;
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
    if (lgAltPick && plan.teilung?.access === 'laubengang' && !plan.teilung.alt) {
      let last = plan.teilung;
      const seenFields = new Set([JSON.stringify(plan.teilung.fields)]);
      for (const a of lgAltPick()) {
        const alt = planBlock({
          centerline, width: spec.width, typologyId: a.typologyId, variantId: a.variantId, units: a.units, numberOfFloors: floors,
          firstFloorHeight: spec.firstFloorHeight, floorHeight: spec.floorHeight, floorFunctionIds, startGable: bs.startGable, endGable: bs.endGable,
          blockIndex: index, buildingId: spec.id, cfg: spec.cfg, zOffset: bs.zOffset ?? 0, flipped, covered: bs.covered,
        }).teilung;
        if (!alt || seenFields.has(JSON.stringify(alt.fields))) continue;
        seenFields.add(JSON.stringify(alt.fields));
        last.alt = alt;
        last = alt;
      }
    }
    // letzte Rückfallebene jeder Laubengang-Teilung (Regel LG-6): dieselbe Galerie ohne Kerne und Felder – der Generator sucht dann
    // frei an der markierten Galerieseite (Kerne im Umriss); so bleibt kein Laubengang-Abschnitt ohne Grundriss (Prüfung 15.11.2026:
    // Riegel 30 × 11 m mit 6 Geschossen, L-Winkel 11,5 m, schiefer Blockrand – die verankerten Teilungen planten dort nicht)
    if (plan.teilung?.access === 'laubengang' && plan.teilung.galleries?.length) {
      // hat keine Laubengang-Teilung lauter planbare Felder (Ampel), rechnet der Server zuerst die freie Suche an der Galerie und
      // erst danach die verankerte Teilung: deren aussichtsloser Versuch kostete 4–6 min je Block (Prüfung 15.11.2026, kurze Riegel
      // 15–17 m). 3D und Kennzahlen bleiben bei der Teilung der Engine, die Galerie ist dieselbe.
      // Laubengang-Eckabschnitte (schiefe und zur Straße drehende Ecken, Regel LG-2) wie gerade Abschnitte: der Host-Adapter plant die
      // verankerte Eckteilung als Stoß zweier gerader Teilstücke (Regel LG-2c, packages/floorplan host/adapter.ts
      // laubengangCornerParts) in Sekunden mit dem Mix der Teilung – die freie Suche über Eck brauchte 96–111 s und lieferte fast nur
      // 1-Zi-Wohnungen (Prüfung 15.11.2026). Eine Ersatzteilung gibt es nur mit lauter planbaren Feldern, sie kommt vor der freien Suche.
      const red = teilungInfeasibleFields({ teilung: plan.teilung, centerline, width: spec.width, outerWallThickness: spec.cfg.outerWallThickness, startGable: !!bs.startGable, endGable: !!bs.endGable }) > 0;
      if (red && !plan.teilung.alt) plan.teilung = { ...galleryOnly(plan.teilung), alt: plan.teilung };
      else {
        let last = plan.teilung;
        while (last.alt) last = last.alt;
        last.alt = galleryOnly(plan.teilung);
      }
    }
    // Eckmodule: die Typen ergeben sich aus den Feldflächen (Regel B) – der Zähler der Wohnungsverteilung folgt dem Plan
    // (Laubengang mit der freien Suche zuerst: die Felder stehen in der Ersatzteilung dahinter)
    const fieldsOf = plan.teilung?.fields.length ? plan.teilung : plan.teilung?.alt;
    if (bs.corner && fieldsOf && bs.typologyId !== GENERIC_ID && fam) {
      for (const u of units) counter[u] -= Math.max(0, floors - 1);
      for (const f of fieldsOf.fields) counter[f.unitType as UnitType] += Math.max(0, floors - 1);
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
    ...(b.courtGallery !== undefined ? { courtGallery: b.courtGallery } : {}),
    ...(b.lgArmBOuter !== undefined ? { lgArmBOuter: b.lgArmBOuter } : {}),
  }));
}
