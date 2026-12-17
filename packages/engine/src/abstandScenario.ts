/**
 * Abstandsflächen check for a whole scenario: buildings → solids (per block, with the block's
 * height), plot per building = the site boundary containing it, else the generative zone containing it.
 */
import { checkSetbacks, firewallEdges, partRoof, resolveSetbackRules, type SetbackBuilding, type SetbackCheck, type SetbackPlot, type SetbackRules } from './abstand.js';
import { blockHeight } from './floorplan.js';
import { profileRise, roofProfile } from './roofProfile.js';
import { mitredParts } from './layout.js';
import { add, centroid, offsetPolyline, pointInPolygon, rotate, segmentRect, type V } from './geometry.js';
import { blockOutline, stackParts } from './stack.js';
import { hasMitre, mitreWarp } from './mitre.js';
import type { Building, PlotraObject, Roof, Zone } from './types.js';

/**
 * Uniform estimate of the roof addition to an eaves wall H (MBO/SächsBO § 6 Abs. 4): roofs pitched below 70° count one
 * third of their height, steeper roofs fully. Roof height from the block depth (gable: ½ depth · tan α, monopitch: full
 * depth · tan α, truncated gable: capped at the cap height). Used by the generator for its height caps; the exact
 * check works per wall (abstand.ts `wallHeightProfile`: gable walls and a monopitch's high wall count fully).
 */
export function roofAddition(roof: Roof | undefined, depth: number): number {
  return roofAdditionParts(roof, depth).eaves;
}

/** Eaves addition (⅓ / full) and the full roof height D (for gable walls). */
export function roofAdditionParts(roof: Roof | undefined, depth: number): { eaves: number; full: number } {
  if (!roof || roof.type === 'flat') return { eaves: 0, full: 0 };
  const prof = roofProfile(roof, depth);
  const h = prof ? profileRise(prof) : 0;
  return { eaves: roof.angle < 70 ? h / 3 : h, full: h };
}

const toWorld = (t: { position: V; rotation?: number }) => (p: V): V => add(t.position, rotate(p, t.rotation ?? 0));

function stripQuads(center: V[], w: number | readonly number[], openStart: boolean, openEnd: boolean): V[][] {
  // exact outline pieces, mitred at the corners: rectangles extended by w/2 overshoot oblique corners and threw
  // Abstandsflächen from wall pieces that do not exist. Ends (gables and the straight joints between blocks) are cut
  // square; exposedWalls drops the shared joints.
  void openStart;
  void openEnd;
  return mitredParts(center, closedLine(center), w).map((p) => p.quad);
}

const closedLine = (pts: V[]) => pts.length > 3 && Math.hypot(pts[0].x - pts[pts.length - 1].x, pts[0].y - pts[pts.length - 1].y) < 0.05;

function centerline(points: V[], w: number | readonly number[], alignment: string): V[] {
  // Tiefe je Schenkel: bei Bezugslinie an einer Fassade rückt jede Seite um ihre halbe Tiefe (wie generate.ts centerlineFromFootprint)
  const half = typeof w === 'number' ? w / 2 : w.map((x) => x / 2);
  const neg = typeof half === 'number' ? -half : half.map((x) => -x);
  if (alignment === 'left') return offsetPolyline(points, neg);
  if (alignment === 'right') return offsetPolyline(points, half);
  return points;
}

/** Tiefe je Seite eines Footprints (fehlende/ungültige Einträge: `width`) oder die einheitliche Tiefe */
function sideWidths(fp: { points: V[]; width: number; widths?: number[] }): number | number[] {
  if (!fp.widths?.length) return fp.width;
  return Array.from({ length: Math.max(1, fp.points.length - 1) }, (_, i) => {
    const v = fp.widths![i];
    return typeof v === 'number' && v > 3 ? v : fp.width;
  });
}

/** Teilflächen je Abschnitt eines Zeilen-/Winkelgebäudes ohne Stapel (lokale Koordinaten) */
function plainBlockQuads(b: Building): V[][][] | null {
  const d = b.detailing;
  const fp = b.footprint;
  if (d.type !== 'detailed' || fp.type !== 'polyline' || !d.blocks.length) return null;
  const closed = closedLine(d.blocks.flatMap((bl) => bl.centerline));
  return d.blocks.map((bl, bi) => {
    // plastische Fassade (Dok. 68 §5.4): ein Teil mit Sprüngen; Vorsprünge können als Vorbauten außer Betracht bleiben
    if (bl.relief?.length && bl.centerline.length === 2) return [blockOutline(bl, fp.width)];
    const quads = stripQuads(bl.centerline, bl.widths?.length ? bl.widths : fp.width, !closed && bi === 0, !closed && bi === d.blocks.length - 1);
    // Gelenk (Dok. 68 §5.2): Abschnittsenden auf der Winkelhalbierenden, keine Keile an der Fuge
    const mw = hasMitre(bl.mitre) && bl.centerline.length === 2 ? mitreWarp(bl.centerline[0], bl.centerline[1], bl.mitre) : null;
    return quads.map((q) => (mw ? q.map(mw) : q));
  });
}

/** A scenario building as solids in world coordinates. */
export function buildingSolid(b: Building): SetbackBuilding | null {
  const w2 = toWorld(b.transformation);
  const d = b.detailing;
  const parts: SetbackBuilding['parts'] = [];
  const st = stackParts(b);
  if (st && st.parts.some((p) => p.modified)) {
    // Geschossstapel (Dok. 68): jeder Teil mit eigenem Umriss, Unterkante und Oberkante; ein geneigtes Dach als
    // gleichmäßiger Zuschlag auf den obersten Teil eines Abschnitts
    const roofOf = (bi: number | null): Roof | undefined => (d.type === 'detailed' ? d.blocks[bi ?? 0]?.roof : d.roof);
    const depth = b.footprint.type === 'polyline' ? b.footprint.width : 12;
    const topOf = new Map<number, number>();
    for (const p of st.parts) topOf.set(p.blockIndex ?? -1, Math.max(topOf.get(p.blockIndex ?? -1) ?? 0, p.floorTo));
    // unveränderte Teile eines Abschnitts (z. B. die Geschosse unter einer Staffel, der Knoten daneben) mit denselben Teilflächen wie
    // ohne Stapel: sonst prüft die Abstandsfläche hier andere Wände (Kerben am Knoten) als der Generator und das Gebäude ohne Stapel
    const plain = d.type === 'detailed' && b.footprint.type === 'polyline' ? plainBlockQuads(b) : null;
    for (const p of st.parts) {
      const top = p.floorTo === topOf.get(p.blockIndex ?? -1);
      const extra = top ? roofAddition(roofOf(p.blockIndex), depth) : 0;
      const same = !p.modified && p.blockIndex !== null ? plain?.[p.blockIndex] : undefined;
      const block = p.blockIndex ?? undefined;
      if (same?.length) for (const q of same) parts.push({ quad: q.map(w2), height: p.z1 + extra, base: p.z0, block });
      else parts.push({ quad: p.polygon.map(w2), height: p.z1 + extra, base: p.z0, block });
    }
    const complex = (b.properties as { complexId?: string } | undefined)?.complexId;
    return complex ? { id: b.id, parts, complex } : { id: b.id, parts };
  }
  if (b.footprint.type === 'polyline') {
    const fp = b.footprint;
    if (d.type === 'detailed' && d.blocks.length) {
      const all = d.blocks.flatMap((bl) => bl.centerline);
      const closed = closedLine(all);
      const plain = plainBlockQuads(b)!;
      d.blocks.forEach((bl, bi) => {
        const H = blockHeight(bl.numberOfFloors, bl.firstFloorHeight, bl.floorHeight) + (bl.zOffset ?? 0);
        for (const q of plain[bi]!) {
          const quad = q.map(w2);
          parts.push({ quad, height: H, roof: partRoof(bl.roof, quad) });
        }
      });
    } else {
      const H = d.type === 'basic' ? d.floors.reduce((s, f) => s + f.height, 0) : d.type === 'volume' ? d.height : 0;
      const roof = d.type !== 'detailed' ? d.roof : undefined;
      const ws = sideWidths(fp);
      const c = centerline(fp.points, ws, fp.alignment);
      const closed = closedLine(c);
      for (const q of stripQuads(c, ws, !closed, !closed)) {
        const quad = q.map(w2);
        parts.push({ quad, height: H, roof: partRoof(roof, quad) });
      }
    }
  } else {
    const H =
      d.type === 'basic'
        ? d.floors.reduce((s, f) => s + f.height, 0)
        : d.type === 'volume'
          ? d.height
          : d.blocks.reduce((m, bl) => Math.max(m, blockHeight(bl.numberOfFloors, bl.firstFloorHeight, bl.floorHeight)), 0);
    parts.push({ quad: b.footprint.polygon.map(w2), height: H });
  }
  if (!parts.length || parts.every((p) => p.height <= 0)) return null;
  const complex = (b.properties as { complexId?: string } | undefined)?.complexId;
  return complex ? { id: b.id, parts, complex } : { id: b.id, parts };
}

/** Zone as plot (world): polygon + street edges from `properties.streetHalfWidths` (one value per edge). */
const zonePlot = (z: Zone): SetbackPlot => {
  const P = z.footprint.polygon.map(toWorld(z.transformation));
  const halves = (z.properties as { streetHalfWidths?: number[] }).streetHalfWidths ?? [];
  const boundaryBuilding = !!(z.properties as { boundaryBuilding?: boolean }).boundaryBuilding;
  return { polygon: P, streets: P.map((a, i) => ({ a, b: P[(i + 1) % P.length], half: Number(halves[i]) || 0 })).filter((s) => s.half > 0), ...(boundaryBuilding ? { boundaryBuilding } : {}) };
};

/** An existing (context) building for the setback check: footprint in scenario coordinates, wall height H in m. */
export interface ContextSolid {
  id: string;
  polygon: V[];
  height: number;
}

/** Existing buildings as solids, limited to those within `reach` m of the given polygons (bounding boxes). */
export function contextSolids(context: ContextSolid[] | undefined, near: V[][], reach = 40): SetbackBuilding[] {
  if (!context?.length || !near.length) return [];
  const boxes = near.map((p) => ({ x0: Math.min(...p.map((q) => q.x)) - reach, x1: Math.max(...p.map((q) => q.x)) + reach, y0: Math.min(...p.map((q) => q.y)) - reach, y1: Math.max(...p.map((q) => q.y)) + reach }));
  return context
    .filter((c) => c.polygon?.length >= 3 && c.height > 0.5 && c.polygon.some((q) => boxes.some((b) => q.x >= b.x0 && q.x <= b.x1 && q.y >= b.y0 && q.y <= b.y1)))
    .map((c) => ({ id: `context:${c.id}`, parts: [{ quad: c.polygon, height: c.height }] }));
}

/**
 * Buildings of one complex (a block split into a point tower and the rest – they abut each other) count as one
 * building for the Abstandsflächen: their parts are merged, so the joints between them are no outer walls.
 */
export function mergeComplexes<T extends SetbackBuilding & { complex?: string }>(solids: T[]): T[] {
  const byKey = new Map<string, T>();
  const out: T[] = [];
  for (const s of solids) {
    const key = s.complex ?? s.id;
    const m = byKey.get(key);
    if (!m) {
      const c = { ...s, id: s.complex ?? s.id, parts: [...s.parts] };
      byKey.set(key, c);
      out.push(c);
    } else m.parts.push(...s.parts);
  }
  return out;
}

/** /compute/setback-check: Abstandsflächen of all visible buildings of a scenario (and of the context buildings). */
export function scenarioSetbackCheck(objects: PlotraObject[], rulesIn?: Partial<SetbackRules>, context?: ContextSolid[]): SetbackCheck & { rules: SetbackRules } {
  const rules = { ...resolveSetbackRules(rulesIn), enabled: true };
  const buildings = objects.filter((o): o is Building => o.type === 'building' && o.properties?.isVisible !== false);
  // buildings standing on the same underground garage count as one building (group = garage id)
  const garages = objects.filter((o) => o.type === 'parking' && (o as any).properties?.type !== 'ground-parking' && (o as any).footprint?.type === 'polygon') as any[];
  const garagePolys = garages.map((g) => ({ id: g.id as string, poly: (g.footprint.polygon as V[]).map(toWorld(g.transformation)) }));
  const solids = mergeComplexes(buildings.map(buildingSolid).filter((s): s is SetbackBuilding => !!s))
    .map((s) => {
      const c = centroid(s.parts.flatMap((p) => p.quad));
      const g = garagePolys.find((gp) => pointInPolygon(c, gp.poly));
      return g ? { ...s, group: `garage:${g.id}` } : s;
    });
  const zones = objects.filter((o): o is Zone => o.type === 'zone' && o.properties?.isVisible !== false);
  const sites = zones.filter((z) => z.properties.type === 'site-boundary').map(zonePlot);
  const generative = zones.filter((z) => z.properties.type === 'generative-zone').map(zonePlot);
  const byId = new Map(solids.map((s) => [s.id, s]));
  const plotOf = (id: string): SetbackPlot | null => {
    const s = byId.get(id);
    if (!s) return null;
    const c = centroid(s.parts[0].quad);
    return sites.find((p) => pointInPolygon(c, p.polygon)) ?? generative.find((p) => pointInPolygon(c, p.polygon)) ?? null;
  };
  const existing = contextSolids(context, [...sites, ...generative].map((p) => p.polygon));
  // Anbau an Brandwände der Nachbarn (Dok. 121 K1, Vorgabe): wie im Generator je Grundstück aus den Nachbarhäusern
  if (existing.length) for (const pl of [...sites, ...generative]) if (!pl.boundaryBuilding) {
    const fw = firewallEdges(pl.polygon, pl.streets, existing);
    if (fw.length) pl.boundaryEdges = fw.map(({ a, b }) => ({ a, b }));
  }
  return { ...checkSetbacks(solids, plotOf, rules, 0.5, existing), rules };
}
