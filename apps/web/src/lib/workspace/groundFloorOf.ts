// Erdgeschoss mit Gewerbe eines Gebäudes (Dok. 96): Abschnitte mit Gewerbe im EG (floorFunctionIds[0] = 'commercial') aus ihrem
// Regelgeschoss; Nebenräume nur, soweit das Untergeschoss (Keller, Tiefgarage) sie nicht hat. Keller: `properties.cellar`
// (Vorgabe an, wie die Engine – hasCellar).
import { hasCellar } from '@plotra/engine/basement';
import type { BuildingObject, PlotraObject } from '../types';
import { basementPlan, garageRampPartsOf } from './basementPlan';
import { rampPartSections } from './rampCover';
import { cellarUnitsFromPlans } from './cellarUnits';
import type { FpVariant } from './floorPlanDto';
import type { P, Ring } from './floorPlan';
import { groundFloorPlan, type GroundFloorPlan } from './groundFloorPlan';
import { groundSources } from './groundUnrelief';
import { plansWithCoreMoves } from './coreMoves';

type Plans = readonly { blockIndex: number; variant: FpVariant }[];

/** Abschnitte mit Gewerbe im Erdgeschoss */
export function commercialGroundBlocks(b: BuildingObject): number[] {
  if (b.detailing.type !== 'detailed') return [];
  return (b.detailing.blocks ?? []).flatMap((bl, i) => (bl?.floorFunctionIds?.[0] === 'commercial' ? [i] : []));
}

/** Wohnungen des Gebäudes (alle Geschosse) aus der Teilung */
export function unitsOfBuilding(b: BuildingObject): number {
  if (b.detailing.type !== 'detailed') return 0;
  const seen = new Set<string>();
  for (const m of b.detailing.meshDatas ?? []) {
    const p = m.properties as { type?: string; floorIndex?: number; blockIndex?: number; unitIndex?: number };
    if (p.type === 'apartment') seen.add(`${p.floorIndex}:${p.blockIndex}:${p.unitIndex}`);
  }
  return seen.size;
}

export const cellarOn = (b: BuildingObject): boolean => hasCellar(b);

/**
 * Erdgeschossplan der Gewerbe-Abschnitte; null ohne Gewerbe-EG oder ohne Detailgrundriss dieser Abschnitte. Achsmaß wie die
 * Engine-Teilung (AXIS_GRID_M = 7,50 m, am Gebäude verankert); `_state` für das Achsmaß nach Land (NRW 8,00 m), sobald die
 * Engine-Teilung es kennt.
 */
export function groundFloorOf(b: BuildingObject, objects: readonly PlotraObject[], plans0: Plans, _state?: string | null): GroundFloorPlan | null {
  // Kern im Regelgeschoss verschoben: Treppe und Podest an der neuen Lage (coreMoves.ts, Nutzer 13.12.2026)
  const plans = plansWithCoreMoves(plans0);
  const blocks = new Set(commercialGroundBlocks(b));
  // EG ohne Vorsprünge der plastischen Fassade (groundUnrelief.ts, Nutzer 11.12.2026)
  const sources = groundSources(b, plans.filter((p) => blocks.has(p.blockIndex)), blocks);
  const mine = sources;
  if (!mine.length) return null;
  const bp = basementPlan(b, objects, plans);
  const ug = bp?.levels[0] ?? null;
  const units = unitsOfBuilding(b);
  const withoutStorage = cellarUnitsFromPlans(b, plans) ?? 0;
  const storageMissing = bp ? Math.max(0, bp.cellars.needed - bp.cellars.placed) : withoutStorage;
  const gp = groundFloorPlan(mine, {
    units,
    below: { technical: !!bp?.technical, bikes: !!bp && bp.bikes.placed > 0, waste: !!ug?.rooms.some((r) => r.kind === 'waste') },
    ...(bp ? { bikes: bp.bikes.spaces } : {}),
    storageMissing,
    garage: !!ug?.garages.length,
    // offene Rampenteile (bis zum Deckenbeginn): dort keine EG-Räume und keine Eingänge (Nutzer 13.12.2026)
    rampOpen: garageRampPartsOf(b, objects).flatMap((r) => rampPartSections(r).open),
  });
  return gp ? { ...gp, sources } : null;
}

/** hat das Gebäude ein Gewerbe-EG mit Detailgrundriss eines seiner Abschnitte (dann zeigt das EG-Blatt den abgeleiteten Plan) */
export function hasGroundFloorPlan(b: BuildingObject, plans: Plans): boolean {
  const blocks = new Set(commercialGroundBlocks(b));
  return blocks.size > 0 && plans.some((p) => blocks.has(p.blockIndex));
}

/**
 * Stützen der Tiefgarage aus ihrer Aufstellung (Nutzer 05.12.2026: „Stützen, die wild in der Garage rumstehen“): in der Mittellinie
 * jeder Doppelreihe (Plätze Rücken an Rücken), an jeder dritten Platzgrenze – so bleiben Fahrgassen und Plätze frei, und die Felder
 * messen drei Plätze (7,5 m). Wandreihen tragen auf der Wand. `size` = Kantenlänge der Stütze (m).
 */
export function garageColumns(spots: readonly Ring[], size = 0.3): Ring[] {
  type Edge = { a: P; b: P; s: number };
  const L = (p: P, q: P) => Math.hypot(q[0] - p[0], q[1] - p[1]);
  const mid = (p: P, q: P): P => [(p[0] + q[0]) / 2, (p[1] + q[1]) / 2];
  // je Platz die beiden kurzen Kanten (Breite), Rechtecke mit vier Ecken
  const backs: Edge[] = [];
  spots.forEach((r, s) => {
    if (r.length !== 4) return;
    const e = [0, 1, 2, 3].map((i) => ({ a: r[i]!, b: r[(i + 1) % 4]!, s }));
    const short = [...e].sort((x, y) => L(x.a, x.b) - L(y.a, y.b)).slice(0, 2);
    backs.push(...short);
  });
  // Kanten zweier Plätze, die aufeinanderliegen (Rücken an Rücken)
  const pairs: { m: P; a: P; b: P }[] = [];
  const used = new Set<number>();
  for (let i = 0; i < backs.length; i++) {
    if (used.has(i)) continue;
    const x = backs[i]!, mx = mid(x.a, x.b);
    for (let j = i + 1; j < backs.length; j++) {
      const y = backs[j]!;
      if (y.s === x.s || used.has(j)) continue;
      if (L(mx, mid(y.a, y.b)) < 0.15) {
        pairs.push({ m: mx, a: x.a, b: x.b });
        used.add(i);
        used.add(j);
        break;
      }
    }
  }
  // Reihen: gleiche Richtung und gleiche Rückenlinie; längs sortiert, zusammenhängende Läufe
  const rows = new Map<string, { t: number; m: P; u: P; n: P; w: number }[]>();
  for (const p of pairs) {
    const w = L(p.a, p.b) || 1;
    let u: P = [(p.b[0] - p.a[0]) / w, (p.b[1] - p.a[1]) / w];
    if (u[0] < -1e-6 || (Math.abs(u[0]) <= 1e-6 && u[1] < 0)) u = [-u[0], -u[1]];
    const n: P = [-u[1], u[0]];
    const off = p.m[0] * n[0] + p.m[1] * n[1];
    const key = `${Math.round(Math.atan2(u[1], u[0]) * 50)}:${Math.round(off * 5)}`;
    rows.set(key, [...(rows.get(key) ?? []), { t: p.m[0] * u[0] + p.m[1] * u[1], m: p.m, u, n, w }]);
  }
  const out: Ring[] = [];
  const h = size / 2;
  for (const row of rows.values()) {
    row.sort((x, y) => x.t - y.t);
    let run: typeof row = [];
    const flush = () => {
      // Grenzen zwischen den Plätzen des Laufs; jede dritte trägt eine Stütze (nicht an den Enden des Laufs)
      for (let k = 3; k < run.length; k += 3) {
        const p = run[k - 1]!, q = run[k]!;
        const c = mid(p.m, q.m), u = p.u, n = p.n;
        out.push([
          [c[0] - u[0] * h - n[0] * h, c[1] - u[1] * h - n[1] * h],
          [c[0] + u[0] * h - n[0] * h, c[1] + u[1] * h - n[1] * h],
          [c[0] + u[0] * h + n[0] * h, c[1] + u[1] * h + n[1] * h],
          [c[0] - u[0] * h + n[0] * h, c[1] - u[1] * h + n[1] * h],
        ]);
      }
      run = [];
    };
    for (const x of row) {
      if (run.length && x.t - run[run.length - 1]!.t > x.w * 1.2) flush();
      run.push(x);
    }
    flush();
  }
  return out;
}

/**
 * Stützen des Gewerbe-EG in der Tiefgarage (Dok. 96 Stufe 2): Stellplätze, die eine Stütze berühren (Stütze ragt in das
 * Stellplatzrechteck). Die Stellplatzreihen der Garage richtet die Engine noch nicht am Raster aus – die Zahl zeigt, wie weit
 * Garage und Raster auseinanderliegen.
 */
export function garageColumnClashes(columns: readonly Ring[], spots: readonly Ring[]): number {
  const inside = (p: P, r: Ring) => {
    let c = false;
    for (let i = 0, j = r.length - 1; i < r.length; j = i++) {
      const [xi, yi] = r[i]!, [xj, yj] = r[j]!;
      if (yi > p[1] !== yj > p[1] && p[0] < ((xj - xi) * (p[1] - yi)) / (yj - yi) + xi) c = !c;
    }
    return c;
  };
  let n = 0;
  for (const s of spots) if (columns.some((c) => c.some((q) => inside(q, s)) || inside([c.reduce((a, q) => a + q[0], 0) / c.length, c.reduce((a, q) => a + q[1], 0) / c.length], s))) n++;
  return n;
}
