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
  familyNia,
  feasibleFamilies,
  getFamily,
  getVariant,
  targetShares,
  UNIT_SIZES,
  type UnitCounter,
  type UnitType,
} from './typologies.js';
import type { Block, BlockPlanConfig, Building, LineData, MeshData, Roof, TargetUnitDistribution } from './types.js';

export interface BlockSpec {
  /** world (evaluation-frame) centreline */
  centerline: V[];
  /** Tiefe je Segment der Mittellinie (Tiefe je Schenkel); fehlt = BuildingSpec.width */
  widths?: number[];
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
  /** Tiefe je Seite der Mittellinie (Footprint.widths, Tiefe je Schenkel); fehlt = `width` überall */
  widths?: number[];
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
export function chooseCoreSide(centerline: V[], buildingPoints: V[], rotationDeg = 0, courtyardHint?: V): boolean {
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
  } else if (courtyardHint) {
    const h = sub(courtyardHint, mid);
    const side = leftLocal.x * h.x + leftLocal.y * h.y;
    if (Math.abs(side) > 1e-6) courtLeft = side > 0 ? 1 : -1;
  }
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

/** längste Kette von Ersatzteilungen (Teilung.alt → alt.alt …); der Server versucht ebenso viele (apps/api floorplans.ts MAX_ALT) */
const MAX_ALT_CHAIN = 3;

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
    // Tiefe je Schenkel: die Tiefe des ersten Segments steuert Typologie/Variante (bei Ecken der Schenkel mit dem Kern)
    const widths = bs.widths?.length ? bs.widths.slice(0, Math.max(1, centerline.length - 1)) : undefined;
    const bw = widths?.[0] ?? spec.width;
    const ownWidths = !!widths && widths.some((x) => Math.abs(x - spec.width) > 1e-6);
    // Flächenschätzung einer Ecke mit verschieden tiefen Schenkeln: Tiefe nach Schenkellänge gewichtet
    const wEff = widths && widths.length > 1 && centerline.length === widths.length + 1
      ? (() => {
          let sl = 0;
          let sw = 0;
          for (let i = 0; i < widths.length; i++) {
            const l = dist(centerline[i], centerline[i + 1]);
            sl += l;
            sw += l * widths[i];
          }
          return sl > 0 ? sw / sl : bw;
        })()
      : bw;
    const floors = Math.max(1, Math.round(bs.numberOfFloors));
    const fam = getFamily(bs.typologyId);
    let typologyId = bs.typologyId;
    let variantId = '1';
    let units = getVariant(bs.typologyId, '1').units;
    const floorFunctionIds = adjustFloorFunctions(bs.floorFunctionIds, floors);
    let altPick: (() => { typologyId: string; variantId: string; units: UnitType[] }) | null = null;
    let altFallback: ((primary: Teilung, primarySig?: string) => Teilung[]) | null = null;
    const twoDepthCorner = !!bs.corner && !!widths && widths.some((x) => Math.abs(x - widths[0]) > 1e-6);
    // Gebäude mit Tiefe je Schenkel: auch gerade Abschnitte bekommen eine Ersatzteilung (Ring 80 × 62 m, 96°: ein 13-m-Abschnitt
    // mit der Teilung 2 Zi/1 Zi/1 Zi blieb ohne Grundriss, die nächste Variante des Mix plant)
    const altStraight = !bs.corner && !!spec.widths?.some((x) => Math.abs(x - spec.width) > 1e-6);
    const flipped = bs.isFlipped ?? chooseCoreSide(centerline, spec.points.map(rel), spec.rotation ?? 0, spec.courtyardHint ? rel(spec.courtyardHint) : undefined);
    if (bs.typologyId !== GENERIC_ID && fam) {
      if (bs.variantId) {
        const v = getVariant(bs.typologyId, bs.variantId);
        variantId = v.variantId;
        units = v.units;
      } else {
        const length = polylineLength(centerline);
        const joint =
          bs.allowFamilyChange && !bs.corner
            ? chooseTypologyForMix({ width: bw, length, startGable: bs.startGable, endGable: bs.endGable, corner: false, laubengang: !!fam.laubengang }, spec.cfg, floors - 1, counter, shares)
            : null;
        const v =
          joint ??
          chooseVariant(bs.typologyId, estimateFloorNia(length, wEff, spec.cfg, fam.spans, bs.startGable, bs.endGable, bs.corner, !!fam.laubengang), floors - 1, counter, shares, {
            length,
            width: bw,
            cfg: spec.cfg,
          });
        // Dok. 41 Schritt 1e: die besten Varianten wirklich auslegen und die erste nehmen, deren durchgesteckte Felder in
        // der gemessenen Spanne des Grundrissgenerators liegen (sonst die mit den wenigsten Feldern außerhalb)
        const vFam = getFamily(v.typologyId) ?? fam;
        const avail = estimateFloorNia(length, wEff, spec.cfg, vFam.spans, bs.startGable, bs.endGable, bs.corner, !!vFam.laubengang);
        const ranked = rankVariants(v.typologyId, avail, floors - 1, counter, shares, { length, width: bw, cfg: spec.cfg });
        // Eckmodule: alle Varianten prüfen (die Teilung ist zwischengespeichert; die Eckteilung entscheidet, ob eine Variante geht)
        // Eckmodule: auch die Varianten der anderen Eck-Typologie (AF3_c_corner / AF3_cm_corner werden beim Segmentieren nur abwechselnd
        // vergeben; AF3_cm_corner hat drei Varianten – Staging-Ring 14.11.2026: keine davon teilte die Ecke regelkonform, viele der anderen)
        const otherCorner = bs.corner
          ? CORNER_IDS.filter((id) => id !== v.typologyId && getFamily(id)).flatMap((id) => rankVariants(id, avail, floors - 1, counter, shares, { length, width: bw, cfg: spec.cfg }))
          : [];
        // Laubengang: alle Varianten aller Laubengang-Familien, die zur Abschnittslänge passen (wenige, die Ampel je Feld
        // entscheidet – die Mix-Reihung allein wählt sonst 3-Zi-Wohnungen, die an der Galerie nicht planbar sind)
        const lgCtx = { width: bw, length, startGable: bs.startGable, endGable: bs.endGable, corner: false, laubengang: true };
        const otherLg = fam.laubengang
          ? feasibleFamilies(lgCtx).filter((f) => f.id !== v.typologyId).flatMap((f) => rankVariants(f.id, familyNia(f, lgCtx, spec.cfg), floors - 1, counter, shares, { length, width: bw, cfg: spec.cfg }))
          : [];
        // gerade Abschnitte: bis 40 Varianten in der Reihenfolge des Mix (vorher 12). Die erste ohne nicht planbares Feld gewinnt –
        // dieselbe wie bisher, wenn eine der ersten zwölf planbar ist; sonst blieb ein rot markiertes Feld stehen, obwohl eine planbare
        // Variante existiert (Ring 72 × 58 m mit 14 m tiefem Südschenkel: Abschnitt 24,9 m mit 4-Zi-Feld 10,3 m ohne Grundriss)
        // Gebäude mit Tiefe je Schenkel: gerade Abschnitte auch mit den anderen Spänner-Familien dieser Länge und Tiefe (nach der eigenen
        // Familie). Die Abschnittslängen ergeben sich an Ecken zwischen verschieden tiefen Schenkeln anders als bei einheitlicher Tiefe
        // (Leipziger 1 mit 12/14 m: Abschnitt 17,0 m × 14 m als Zweispänner mit zwei 4-Zi-Feldern 9,5 × 13,3 m ohne Grundriss, der
        // Dreispänner plant)
        const spCtx = { width: bw, length, startGable: bs.startGable, endGable: bs.endGable, corner: false, laubengang: false };
        const otherSp = altStraight && !fam.laubengang
          ? feasibleFamilies(spCtx).filter((f) => f.id !== v.typologyId && !f.laubengang).flatMap((f) => rankVariants(f.id, familyNia(f, spCtx, spec.cfg), floors - 1, counter, shares, { length, width: bw, cfg: spec.cfg }).slice(0, 12))
          : [];
        const own = [v, ...ranked.filter((c) => c.variantId !== v.variantId)];
        const candidates = [...own.slice(0, otherSp.length ? 28 : own.length), ...otherCorner, ...otherLg, ...otherSp].slice(0, bs.corner || fam.laubengang ? 80 : 40);
        // Probeläufe zwischengespeichert: die Ersatzteilung (unten) und die Wahl ohne 4-Zi-Eckmuster prüfen dieselben Kandidaten
        const trials = new Map<string, ReturnType<typeof planBlock>>();
        const evalTrial = (c: (typeof candidates)[number], noL4Skew: boolean, excludeCorner?: string[]) => {
          const tk = `${c.typologyId}|${c.variantId}|${noL4Skew ? 1 : 0}${excludeCorner?.length ? '|' + excludeCorner.join('/') : ''}`;
          const trial = trials.get(tk) ?? planBlock({
            centerline, width: bw, widths, typologyId: c.typologyId, variantId: c.variantId, units: c.units, numberOfFloors: floors,
            firstFloorHeight: spec.firstFloorHeight, floorHeight: spec.floorHeight, floorFunctionIds, startGable: bs.startGable, endGable: bs.endGable,
            blockIndex: index, buildingId: spec.id, cfg: spec.cfg, zOffset: bs.zOffset ?? 0, flipped, covered: bs.covered, noL4Skew,
            ...(excludeCorner?.length ? { excludeCorner } : {}),
          });
          trials.set(tk, trial);
          // übergroße oder zu kleine Wohnungen (z. B. am Eckkern) zählen wie nicht planbare Felder
          // Wohnungen ohne Kernkontakt (z. B. vier Wohnungen in einer zu kurzen Ecke) zählen ebenso
          // Laubengang: jede Wohnung liegt an der Galerie (Eingang dort), nicht am Kern
          const noAccess = trial.teilung?.access === 'laubengang' ? 0 : trial.layout.tiles.filter((t) => t.length && coreContact(t, trial.layout.cores) < 0.99).length;
          const floor0 = trial.units[0]?.floor;
          const offBand = trial.units.filter((u) => u.floor === floor0).filter((u) => { const r = UNIT_SIZES[u.type]; return !!r && (u.area < r.min * 0.93 || u.area > r.max * 1.07); }).length;
          // hart: nicht planbare Felder, Wohnungen ohne Kern, verletzte Eckregeln; dazu Wohnungen außerhalb des Flächenbands
          const hard = (trial.teilung
            ? teilungInfeasibleFields({ teilung: trial.teilung, centerline, width: bw, outerWallThickness: spec.cfg.outerWallThickness, startGable: !!bs.startGable, endGable: !!bs.endGable })
            : 0) + noAccess + trial.cornerViolations;
          return { trial, bad: hard + offBand, hard, offBand };
        };
        const choose = (noL4Skew: boolean) => {
        let pick = v;
        let pickBad = Infinity;
        for (const c of candidates) {
          const { bad } = evalTrial(c, noL4Skew);
          if (bad < pickBad) {
            pick = c;
            pickBad = bad;
          }
          if (bad === 0) break;
        }
        return pick;
        };
        const pick = choose(false);
        altPick = bs.corner ? () => choose(true) : null;
        // Ecke zwischen verschieden tiefen Schenkeln: für ihre Teilung gibt es keine Messung (Eckprüfstand nur gleich tief). Ersatz
        // für den Server, falls die gewählte Teilung keinen Grundriss bekommt: die regelkonforme Teilung mit anderen Feldern und den
        // wenigsten mehrteiligen (L-)Feldern, danach den wenigsten Wohnungen außerhalb des Flächenbands (Ring 80 × 62 m, 84°-Ecke
        // 13/14 m: drei L-Felder ohne Grundriss, die Teilung 1 Zi/Studio/1 Zi/1 Zi mit einem L-Feld plant). Gerade Abschnitte eines
        // Gebäudes mit Tiefe je Schenkel: die nächste planbare Variante des Mix mit anderen Feldern.
        if (twoDepthCorner || (altStraight && !fam.laubengang)) {
          altFallback = (primary: Teilung, primarySig?: string) => {
            const primaryKey = JSON.stringify(primary.fields);
            const found: { t: Teilung; score: number; order: number }[] = [];
            const keys = new Set<string>([primaryKey]);
            const score = (t: Teilung, offBand: number): number => (bs.corner ? t.fields.filter((f) => f.rects.length > 1).length * 10 : 0) + offBand;
            const consider = (trial: ReturnType<typeof planBlock>, hard: number, offBand: number) => {
              if (hard !== 0 || !trial.teilung) return;
              const k = JSON.stringify(trial.teilung.fields);
              if (keys.has(k)) return;
              keys.add(k);
              found.push({ t: trial.teilung, score: score(trial.teilung, offBand), order: found.length });
            };
            // Laufzeit: nach einem Fund höchstens noch einige neue Probeläufe (die Kandidaten stehen in der Reihenfolge des Mix)
            let fresh = 0;
            for (const c of candidates) {
              if (found.length && fresh >= (bs.corner ? 16 : 8)) break;
              if (!trials.has(`${c.typologyId}|${c.variantId}|0`)) fresh++;
              const { trial, hard, offBand } = evalTrial(c, false);
              consider(trial, hard, offBand);
              // ohne L-Feld und ohne Wohnung außerhalb des Flächenbands gibt es keine bessere (spart Probeläufe)
              if (!bs.corner && found.some((f) => f.score === 0)) break;
            }
            // Ecke: die anderen Feldaufteilungen derselben Ecke (die Eckteilung leitet die Typen aus den Flächen ab – oft ergeben alle
            // Varianten dieselbe Aufteilung). Bis zu drei Runden; jede schließt die schon gefundenen aus (Leipziger 1 mit 12/14 m, 84°-Ecke:
            // die gewählte Teilung und die ohne L-Feld planen nicht, die beiden mit einem 2-Zi-L-Feld schon)
            if (bs.corner && primarySig && found.length < MAX_ALT_CHAIN) {
              const seenShares = new Set<string>();
              const distinct = candidates.filter((c) => {
                const k = c.units.map((u) => UNIT_SIZES[u].nominal).sort((a, b) => a - b).join(',');
                if (seenShares.has(k)) return false;
                seenShares.add(k);
                return true;
              }).slice(0, 4);
              const excl = [primarySig];
              for (let round = 0; round < 3 && found.length < MAX_ALT_CHAIN; round++) {
                const sigs: string[] = [];
                for (const c of distinct) {
                  const { trial, hard, offBand } = evalTrial(c, false, excl.slice());
                  if (!trial.cornerSig) continue;
                  if (!excl.includes(trial.cornerSig) && !sigs.includes(trial.cornerSig)) sigs.push(trial.cornerSig);
                  consider(trial, hard, offBand);
                }
                if (!sigs.length) break;
                excl.push(...sigs);
              }
            }
            // Kette für den Server: die besten (wenigsten L-Felder, dann Wohnungen außerhalb des Flächenbands, dann Mix-Reihenfolge)
            return found.sort((a, b) => a.score - b.score || a.order - b.order).slice(0, MAX_ALT_CHAIN).map((f) => f.t);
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
      width: bw,
      widths,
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
        centerline, width: bw, widths, typologyId: a.typologyId, variantId: a.variantId, units: a.units, numberOfFloors: floors,
        firstFloorHeight: spec.firstFloorHeight, floorHeight: spec.floorHeight, floorFunctionIds, startGable: bs.startGable, endGable: bs.endGable,
        blockIndex: index, buildingId: spec.id, cfg: spec.cfg, zOffset: bs.zOffset ?? 0, flipped, covered: bs.covered, noL4Skew: true,
      }).teilung;
      if (alt && JSON.stringify(alt.fields) !== JSON.stringify(plan.teilung.fields)) plan.teilung.alt = alt;
    }
    // Ersatzteilungen der Tiefe je Schenkel an die Kette hängen (hinter die des 4-Zi-Eckmusters), höchstens MAX_ALT_CHAIN insgesamt
    if (altFallback && plan.teilung && plan.cornerViolations === 0) {
      let tail: Teilung = plan.teilung;
      let n = 0;
      const have = new Set<string>([JSON.stringify(plan.teilung.fields)]);
      while (tail.alt && n < MAX_ALT_CHAIN) {
        tail = tail.alt;
        have.add(JSON.stringify(tail.fields));
        n++;
      }
      for (const a of altFallback(plan.teilung, plan.cornerSig)) {
        if (n >= MAX_ALT_CHAIN) break;
        if (have.has(JSON.stringify(a.fields))) continue;
        const copy: Teilung = { ...a };
        delete copy.alt;
        tail.alt = copy;
        tail = copy;
        n++;
      }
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
      ...(ownWidths ? { widths } : {}),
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
    footprint: {
      type: 'polyline',
      points: spec.points.map(rel),
      width: spec.width,
      alignment: 'center',
      ...(spec.widths?.some((x) => Math.abs(x - spec.width) > 1e-6) ? { widths: spec.widths.slice() } : {}),
    },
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
    widths: b.widths.slice(),
    typologyId: b.typologyId,
    startGable: b.startGable,
    endGable: b.endGable,
    corner: b.corner,
    numberOfFloors: floors,
    isMirrored: b.typologyId === 'AF3_cm_corner',
    allowFamilyChange,
  }));
}
