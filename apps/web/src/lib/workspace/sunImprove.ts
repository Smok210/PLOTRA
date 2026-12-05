// Besonnung verbessern (Vorbild Planimetric „Improve sunlight“): Gebäude bzw. Abschnitte detaillierter Gebäude, die Wohnungen
// anderer Baukörper unter 1,5 h Sonne am 21. März (DIN EN 17037, Mindestwert) verschatten, werden je Runde um ein Geschoss
// abgesenkt (höchstens 6 Runden, nicht unter 3 Geschosse; Rechnung: improveSunlight in @plotra/engine/sun). Das Ergebnis ist
// ein Vorschlag (vorher/nachher, BGF-Verlust); übernommen wird er über ws.applySunImprovement als ein Rückgängig-Schritt.
// Davor (Nutzer 05.12.2026: „sollte nicht nur die Höhe der Gebäude verändern, sondern auch die Wohnungsteilung“; reine Nordwohnungen,
// auch in der Innenecke eines Blocks): Sonnenstunden je Blockseite gegen Szenario und Umgebung (sideSunOfBlocks), die Engine teilt
// Abschnitte mit einer dunklen und einer hellen Längsseite neu (Regel BES-T1, packages/engine sunDivision.ts: Kern an die dunkle
// Seite, keine Eckwohnung nur zum dunklen Hof) – ohne Flächenverlust. Abgesenkt wird nur, was danach noch verschattet ist.
import { EN17037_SUN_LEVELS, facadeSun, improveSunlight, type FacadeProbe, type SunImproveGroup, type SunImproveResult, type SunImproveUnit, type SunPrism } from '@plotra/engine/sun';
import { stackParts } from '@plotra/engine/stack';
import type { BuildingObject, PlotraObject, Point2 } from '../types';
import { blockPolygon, centroid, footprintPolygon, pointInPolygon, polygonArea, transformPoints } from '../util/geo';
import { buildingFloors, buildingHeight } from './statistics';
import { collectUnits, computeUnitSun, unitSunShare } from './unitSun';
import { scenarioPrisms } from '../scene/scenarioPrisms';
import { replaceZoneObjects, type GenerationVariant } from './variantHistory';

/** Ziel einer Absenkung: Gebäude, bei detaillierten Gebäuden der Abschnitt (Block) */
export interface FloorTarget {
  buildingId: string;
  /** Index des Blocks; null = ganzes Gebäude (einfaches Volumen) */
  blockIndex: number | null;
}
/** neue Geschosszahl eines Gebäudes bzw. Abschnitts */
export interface FloorChange extends FloorTarget {
  floors: number;
}

export interface SunGroups {
  groups: SunImproveGroup[];
  /** nicht veränderbare Prismen: gesperrte Gebäude und Geschossstapel */
  fixed: SunPrism[];
  targets: Map<string, FloorTarget>;
  /** Blockgrundrisse (Welt) detaillierter Gebäude, für die Zuordnung der Wohnungen */
  blocks: Map<string, { id: string; polygon: Point2[] }[]>;
}

const groupId = (buildingId: string, blockIndex: number | null) => (blockIndex === null ? buildingId : `${buildingId}#b${blockIndex}`);

/**
 * Sichtbare Gebäude als absenkbare Baukörper (wie scenarioPrisms: Blöcke detaillierter Gebäude einzeln). Gesperrte Gebäude
 * und Geschossstapel mit Auskragungen (Dok. 68) bleiben fest – sie werfen Schatten, werden aber nicht verändert.
 */
export function sunGroups(objects: readonly PlotraObject[]): SunGroups {
  const groups: SunImproveGroup[] = [];
  const fixed: SunPrism[] = [];
  const targets = new Map<string, FloorTarget>();
  const blocks = new Map<string, { id: string; polygon: Point2[] }[]>();
  for (const o of objects) {
    if (o.type !== 'building' || o.properties?.isVisible === false) continue;
    const b = o as BuildingObject;
    const d = b.detailing;
    const st = stackParts(b as any);
    if (st && st.parts.some((p) => p.modified)) {
      for (const p of st.parts) fixed.push({ polygon: transformPoints(p.polygon, b.transformation), height: p.z1, ...(p.z0 > 0 ? { base: p.z0 } : {}) });
      continue;
    }
    const locked = !!b.properties?.isLocked;
    if (d.type === 'detailed' && d.blocks.length && b.footprint.type === 'polyline') {
      const list: { id: string; polygon: Point2[] }[] = [];
      d.blocks.forEach((bl, i) => {
        const polygon = transformPoints(blockPolygon(bl, (b.footprint as { width: number }).width), b.transformation);
        const height = bl.firstFloorHeight + Math.max(0, bl.numberOfFloors - 1) * bl.floorHeight;
        const id = groupId(b.id, i);
        list.push({ id, polygon });
        if (locked) return void fixed.push({ polygon, height });
        groups.push({ id, prisms: [{ polygon, height }], floors: bl.numberOfFloors, floorHeight: bl.floorHeight, floorArea: polygonArea(polygon) });
        targets.set(id, { buildingId: b.id, blockIndex: i });
      });
      blocks.set(b.id, list);
      continue;
    }
    const polygon = transformPoints(footprintPolygon(b.footprint), b.transformation);
    const height = buildingHeight(b);
    if (locked || polygon.length < 3 || !(height > 0)) {
      if (polygon.length >= 3 && height > 0) fixed.push({ polygon, height });
      continue;
    }
    const floors = buildingFloors(b);
    const floorHeight = d.type === 'basic' ? (d.floors[d.floors.length - 1]?.height ?? 3) : d.type === 'volume' ? height / Math.max(1, floors) : 3;
    groups.push({ id: b.id, prisms: [{ polygon, height }], floors, floorHeight, floorArea: polygonArea(polygon) });
    targets.set(b.id, { buildingId: b.id, blockIndex: null });
  }
  return { groups, fixed, targets, blocks };
}

/** Wohnungen mit Baukörper: Block, der die Mitte des Wohnungsgrundrisses enthält, sonst das Gebäude */
export function groupUnits(units: readonly { id: string; ring: readonly Point2[]; floorZ: number }[], g: Pick<SunGroups, 'blocks'>): SunImproveUnit[] {
  return units.map((u) => {
    const buildingId = u.id.slice(0, u.id.lastIndexOf('#'));
    const c = centroid([...u.ring]);
    const bl = g.blocks.get(buildingId)?.find((x) => pointInPolygon(c, x.polygon));
    return { ...u, group: bl?.id ?? buildingId };
  });
}

// ---------------------------------------------------------------------------------------------------------------------
// Teilung nach Besonnung (Regel BES-T1): Sonnenstunden je Blockseite, Neuteilung über die Engine
// ---------------------------------------------------------------------------------------------------------------------

/** Sonnenstunden am 21. März je Blockseite (Engine Block.sunSides: links/rechts der Mittellinie, Anfang/Ende = Giebel) */
export interface SunSides {
  left?: number;
  right?: number;
  start?: number;
  end?: number;
}
type SunSide = keyof SunSides;
type SunBlock = BuildingObject['detailing'] extends infer D ? (D extends { type: 'detailed'; blocks: (infer B)[] } ? B & { sunSides?: SunSides; teilung?: { sun?: { dark?: 'left' | 'right'; darkOnly?: number }; user?: unknown } } : never) : never;

/** Blöcke eines detaillierten Liniengebäudes (sonst leer) */
const sunBlocks = (b: BuildingObject): SunBlock[] => (b.detailing.type === 'detailed' && b.footprint.type === 'polyline' ? (b.detailing.blocks as SunBlock[]) : []);

/**
 * Dunkle Längsseite eines Blocks für die Teilung (wie blockSunPlan der Engine, sunDivision.ts): eine Seite unter 1,5 h, die andere
 * darüber; null, wenn Werte fehlen oder beide Seiten gleich liegen.
 */
export function darkSide(s: SunSides | undefined): 'left' | 'right' | null {
  if (!s || typeof s.left !== 'number' || typeof s.right !== 'number') return null;
  const dl = s.left < EN17037_SUN_LEVELS.min - 1e-9;
  const dr = s.right < EN17037_SUN_LEVELS.min - 1e-9;
  return dl === dr ? null : dl ? 'left' : 'right';
}

/** Gebäude, dessen Teilung die Engine nach Besonnung ändern darf: detailliert, nicht gesperrt, kein Eckkern mit Laubengängen */
function redividable(b: BuildingObject): boolean {
  return sunBlocks(b).length > 0 && !b.properties?.isLocked && !(b.footprint as { eckkern?: boolean }).eckkern;
}

const median = (xs: number[]): number => {
  const a = [...xs].sort((x, y) => x - y);
  const m = a.length >> 1;
  return a.length % 2 ? a[m]! : (a[m - 1]! + a[m]!) / 2;
};

/**
 * Mögliche Sonnenstunden am 21. März (Sonne ≥ 6°, wie die Besonnung je Wohnung) je Blockseite der Gebäude `ids` gegen alle Prismen:
 * Fassadenabschnitte aus Mittellinie und Tiefe je Segment (links = Linksnormale der Laufrichtung, wie der Umweltdienst), Proben in
 * Brüstungshöhe jedes Geschosses; je Geschoss das längengewichtete Mittel der Seite, als Wert der Median über die Geschosse (die
 * Teilung gilt für alle Geschosse). Seiten ohne freie Probe (angebauter Giebel) fehlen.
 */
export function sideSunOfBlocks(objects: readonly PlotraObject[], ids: ReadonlySet<string>, prisms: readonly SunPrism[], lonLat: [number, number]): Map<string, SunSides[]> {
  const probes: FacadeProbe[] = [];
  const meta: { id: string; block: number; side: SunSide; len: number }[] = [];
  for (const o of objects) {
    if (o.type !== 'building' || !ids.has(o.id)) continue;
    const b = o as BuildingObject;
    sunBlocks(b).forEach((bl, block) => {
      const cl = bl.centerline;
      if (cl.length < 2) return;
      const heights = Array.from({ length: Math.max(1, bl.numberOfFloors) }, (_, k) => (k === 0 ? 0 : bl.firstFloorHeight + (k - 1) * bl.floorHeight) + 1.2);
      const wOf = (i: number) => bl.widths?.[i] ?? bl.widths?.[0] ?? (b.footprint as { width: number }).width;
      const push = (side: SunSide, a: Point2, c: Point2, n: Point2) => {
        const [wa, wc, wn] = transformPoints([a, c, { x: a.x + n.x, y: a.y + n.y }], b.transformation);
        probes.push({ a: wa!, b: wc!, outward: { x: wn!.x - wa!.x, y: wn!.y - wa!.y }, heights });
        meta.push({ id: b.id, block, side, len: Math.hypot(c.x - a.x, c.y - a.y) });
      };
      const dirOf = (i: number) => {
        const l = Math.hypot(cl[i + 1]!.x - cl[i]!.x, cl[i + 1]!.y - cl[i]!.y) || 1;
        return { x: (cl[i + 1]!.x - cl[i]!.x) / l, y: (cl[i + 1]!.y - cl[i]!.y) / l };
      };
      for (let i = 0; i + 1 < cl.length; i++) {
        const d = dirOf(i);
        const n = { x: -d.y, y: d.x };
        const h = wOf(i) / 2;
        push('left', { x: cl[i]!.x + n.x * h, y: cl[i]!.y + n.y * h }, { x: cl[i + 1]!.x + n.x * h, y: cl[i + 1]!.y + n.y * h }, n);
        push('right', { x: cl[i]!.x - n.x * h, y: cl[i]!.y - n.y * h }, { x: cl[i + 1]!.x - n.x * h, y: cl[i + 1]!.y - n.y * h }, { x: -n.x, y: -n.y });
      }
      const gable = (side: 'start' | 'end', p: Point2, d: Point2, w: number) => {
        const n = { x: -d.y, y: d.x };
        push(side, { x: p.x - (n.x * w) / 2, y: p.y - (n.y * w) / 2 }, { x: p.x + (n.x * w) / 2, y: p.y + (n.y * w) / 2 }, side === 'end' ? d : { x: -d.x, y: -d.y });
      };
      gable('start', cl[0]!, dirOf(0), wOf(0));
      gable('end', cl[cl.length - 1]!, dirOf(cl.length - 2), wOf(cl.length - 2));
    });
  }
  const out = new Map<string, SunSides[]>();
  if (!probes.length) return out;
  const [lon, lat] = lonLat;
  const res = facadeSun(probes, prisms, { lat, lon, year: new Date().getFullYear(), vsc: false });
  // je Gebäude/Block/Seite und Geschoss (z): Summe Stunden × Länge und Länge
  const acc = new Map<string, Map<number, [number, number]>>();
  res.forEach((floors, i) => {
    const m = meta[i]!;
    const key = `${m.id}|${m.block}|${m.side}`;
    const byZ = acc.get(key) ?? new Map<number, [number, number]>();
    for (const f of floors) {
      const cur = byZ.get(f.z) ?? [0, 0];
      byZ.set(f.z, [cur[0] + f.hours21MarDin * m.len, cur[1] + m.len]);
    }
    acc.set(key, byZ);
  });
  for (const [key, byZ] of acc) {
    if (!byZ.size) continue;
    const [id, block, side] = key.split('|') as [string, string, SunSide];
    const list = out.get(id) ?? [];
    const k = Number(block);
    list[k] = { ...(list[k] ?? {}), [side]: Math.round(median([...byZ.values()].map(([s, l]) => s / l)) * 20) / 20 };
    out.set(id, list);
  }
  return out;
}

/**
 * Gebäude mit den Sonnenstunden je Blockseite (Block.sunSides) – null, wenn kein Abschnitt neu zu teilen ist: geteilt wird nur, wo
 * die dunkle Seite eine andere ist als die, nach der die Teilung schon entstand (Teilung.sun.dark), nie an händisch geteilten
 * Abschnitten (Teilung.user) oder solchen mit übernommenem Grundriss (floorplanKey).
 */
export function withSunSides(b: BuildingObject, sides: readonly (SunSides | undefined)[]): BuildingObject | null {
  const blocks = sunBlocks(b);
  if (!blocks.length || blocks.some((bl) => bl.floorplanKey)) return null;
  let changed = false;
  const next = blocks.map((bl, i) => {
    const s = sides[i];
    if (!s || bl.teilung?.user) return bl;
    if (darkSide(s) !== (bl.teilung?.sun?.dark ?? null)) changed = true;
    return { ...bl, sunSides: s };
  });
  return changed ? ({ ...b, detailing: { ...b.detailing, blocks: next } } as BuildingObject) : null;
}

/** Wohnungen unter dem Mindestwert und Anteil darüber (ganze %), je Gebäude die Zahl darunter */
function sunState(objects: readonly PlotraObject[], context: readonly { polygon: Point2[]; height: number }[], lonLat: [number, number]) {
  const r = computeUnitSun(objects, context, lonLat);
  const failBy = new Map<string, number>();
  let ok = 0;
  for (const [key, h] of r.hours) {
    if (h >= EN17037_SUN_LEVELS.min) ok++;
    else {
      const id = key.slice(0, key.lastIndexOf('#'));
      failBy.set(id, (failBy.get(id) ?? 0) + 1);
    }
  }
  return { count: r.count, ok, share: r.count ? ok / r.count : 0, failBy };
}

export interface SunProposal {
  /** `before`: Stand vor dem Werkzeug; `after`: nach Neuteilung und Absenkung */
  result: SunImproveResult;
  changes: FloorChange[];
  /** neu geteilte Gebäude (Regel BES-T1), wie sie die Engine geliefert hat; leer, wenn die Teilung nichts verbessert */
  redivided: BuildingObject[];
  /** Stand nach der Neuteilung allein (ohne Absenkung); fehlt ohne Neuteilung */
  divided?: { count: number; ok: number; share: number };
}

export interface SunProposalOptions {
  maxRounds?: number;
  minFloors?: number;
  /**
   * Gebäude mit Block.sunSides von der Engine neu teilen lassen (ohne es zu übernehmen); null, wenn das scheitert. Ohne Angabe
   * bleibt die Teilung, wie sie ist (nur Absenkung).
   */
  redivide?: (b: BuildingObject) => Promise<BuildingObject | null>;
}

/**
 * Vorschlag gegen Szenario und Umgebung (am 21. März); null ohne Wohnungen. Zuerst die Teilung (Gebäude mit Wohnungen unter 1,5 h,
 * je Gebäude nur übernommen, wenn der Anteil der Wohnungen ≥ 1,5 h im Szenario steigt), dann die Absenkung auf dem neu geteilten
 * Stand.
 */
export async function proposeSunImprovement(
  objects: readonly PlotraObject[],
  context: readonly { polygon: Point2[]; height: number }[],
  lonLat: [number, number],
  opts: SunProposalOptions = {}
): Promise<SunProposal | null> {
  const ctx: SunPrism[] = context.filter((c) => c.polygon.length >= 3 && c.height > 0).map((c) => ({ polygon: c.polygon, height: c.height }));
  const start = sunState(objects, context, lonLat);
  if (!start.count) return null;
  let cur: readonly PlotraObject[] = objects;
  let state = start;
  const redivided: BuildingObject[] = [];
  if (opts.redivide) {
    const ids = new Set(objects.filter((o) => o.type === 'building' && o.properties?.isVisible !== false && (start.failBy.get(o.id) ?? 0) > 0 && redividable(o as BuildingObject)).map((o) => o.id));
    const sides = ids.size ? sideSunOfBlocks(objects, ids, [...scenarioPrisms(objects), ...ctx], lonLat) : new Map<string, SunSides[]>();
    for (const id of ids) {
      const b = objects.find((o) => o.id === id) as BuildingObject;
      const req = withSunSides(b, sides.get(id) ?? []);
      const nb = req ? await opts.redivide(req) : null;
      if (!nb) continue;
      const trial = cur.map((o) => (o.id === id ? nb : o));
      const st = sunState(trial, context, lonLat);
      if (st.share <= state.share + 1e-9) continue;
      cur = trial;
      state = st;
      redivided.push(nb);
    }
  }
  const g = sunGroups(cur);
  const units = groupUnits(collectUnits(cur), g);
  const [lon, lat] = lonLat;
  const lowered = improveSunlight(units, g.groups, [...g.fixed, ...ctx], { lat, lon, year: new Date().getFullYear(), ...(opts.maxRounds !== undefined ? { maxRounds: opts.maxRounds } : {}), ...(opts.minFloors !== undefined ? { minFloors: opts.minFloors } : {}) });
  const before = { count: start.count, ok: start.ok, share: start.share };
  return {
    result: { ...lowered, before },
    changes: sunChanges(lowered, g.targets),
    redivided,
    ...(redivided.length ? { divided: { count: state.count, ok: state.ok, share: state.share } } : {})
  };
}

/** Ergebnis der Engine → Änderungen je Gebäude/Abschnitt */
export function sunChanges(result: Pick<SunImproveResult, 'changes'>, targets: ReadonlyMap<string, FloorTarget>): FloorChange[] {
  return result.changes.flatMap((c) => {
    const tg = targets.get(c.id);
    return tg ? [{ ...tg, floors: c.to }] : [];
  });
}

/**
 * Neue Geschosszahl an einem einfachen Gebäude (basic: oberste Geschosse entfallen; volume: Höhe anteilig). Detaillierte
 * Gebäude ändert der Aufrufer über die Neuberechnung (Abschnitte, Wohnungen); hier unverändert zurück.
 */
export function withFloors(b: BuildingObject, floors: number): BuildingObject {
  const d = b.detailing;
  if (d.type === 'basic') return { ...b, detailing: { ...d, floors: d.floors.slice(0, Math.max(1, floors)) } };
  if (d.type === 'volume') {
    const n = buildingFloors(b);
    return { ...b, detailing: { ...d, height: (d.height / Math.max(1, n)) * Math.max(1, floors) } };
  }
  return b;
}

/** Anteil in ganzen Prozent */
export const sharePct = (share: number): number => Math.round(share * 100);

// ---------------------------------------------------------------------------------------------------------------------
// Varianten nach Besonnung (Planimetric „Rearrange for sunlight“, hier als Rangfolge der vorhandenen Generierungen)
// ---------------------------------------------------------------------------------------------------------------------

/** Varianten mit höchstens so viel weniger BGF als die größte gelten als „gleich dicht“ (5 %) */
export const SUN_VARIANT_GFA_TOLERANCE = 0.05;

/**
 * Anteil der Wohnungen ≥ 1,5 h (ganze %) je Variante der Zone, jede eingesetzt in den heutigen Bestand (ohne Umgebung: sie wirkt
 * auf alle Varianten gleich); null, wenn die Variante keine Wohnungen hat (nur Volumen).
 */
export function variantSunShares(base: readonly PlotraObject[], variants: readonly Pick<GenerationVariant, 'objects'>[], zonePoly: Point2[], lonLat: [number, number]): (number | null)[] {
  return variants.map((v) => {
    const r = computeUnitSun(replaceZoneObjects([...base], v.objects, zonePoly), [], lonLat);
    return r.count ? unitSunShare(r) : null;
  });
}

/**
 * Beste Variante nach Besonnung bei gleicher Dichte: unter den Varianten, deren BGF höchstens `tol` unter der größten liegt, die
 * mit dem höchsten Anteil (bei Gleichstand die mit mehr BGF, dann die neuere). -1, wenn keine Variante bewertet ist.
 */
export function bestSunVariant(variants: readonly Pick<GenerationVariant, 'gfa'>[], shares: readonly (number | null)[], tol = SUN_VARIANT_GFA_TOLERANCE): number {
  const maxGfa = Math.max(0, ...variants.map((v, i) => (shares[i] !== null && shares[i] !== undefined ? (v.gfa ?? 0) : 0)));
  let best = -1;
  variants.forEach((v, i) => {
    const s = shares[i];
    if (s === null || s === undefined || (v.gfa ?? 0) < maxGfa * (1 - tol) - 1e-9) return;
    if (best < 0) return void (best = i);
    const b = shares[best]!;
    if (s > b || (s === b && (v.gfa ?? 0) > (variants[best]!.gfa ?? 0))) best = i;
  });
  return best;
}
