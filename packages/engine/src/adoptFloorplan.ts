/**
 * Grundriss → 3D und Kennzahlen (Prüfung 15.11.2026, Laubengang: „Grundriss und 3D/Kennzahlen müssen dieselbe Teilung zeigen“).
 *
 * Der Grundriss-Dienst rechnet je Block eine Kette von Teilungen: die Teilung der Engine, Ersatzteilungen (Teilung.alt, andere
 * Wohnungsfolge) und zuletzt die freie Suche an derselben Galerie. Plant erst eine spätere Stufe, weicht der Grundriss von der
 * Teilung ab, aus der die Engine Wohnungs- und Kernvolumen gebaut hat (trapez-t10 B3: Grundriss 3 × 1 Zi und 3 × 2 Zi, 3D 4 × 1 Zi,
 * 1 × 2 Zi und 1 × 3 Zi; leip-t11.5 B7: 3 statt 2 Wohnungen). `adoptFloorplan` übernimmt die Wohnungen (und bei der freien Suche die
 * Kerne) des gewählten Grundrisses in die Volumen des Blocks: Wohnungen je Wohngeschoss als Prismen der Grundriss-Umrisse, Typ aus
 * der Zimmerzahl, NIA aus der Wohnfläche des Grundrisses (WoFlV, `woflvM2`; ohne Angabe die Umrissfläche), GIA aus der Umrissfläche.
 * Die Bruttofläche des Blockvolumens (Geschossfläche × Geschosse) hängt nicht an der Wohnungsteilung und bleibt; die NIA von Geschoss
 * und Block folgt den übernommenen Wohnungen. Die Teilung selbst bleibt unverändert – sie ist die Eingabe des Grundriss-Dienstes und
 * bestimmt dessen Cache-Schlüssel; ein erneuter Auftrag liefert so denselben Grundriss. `Block.floorplanKey` merkt, welcher
 * Grundriss übernommen ist; jede Neuberechnung des Baukörpers (regenerateBuilding) baut die Volumen wieder aus der Teilung.
 */
import { round, type V } from './geometry.js';
import type { Block, Building, ComputeResult, DetailedDetailing, LineData, Mesh, MeshData } from './types.js';

/** Zimmerzahl des Grundrisses → Wohnungstyp der Engine (wie packages/floorplan host/adapter.ts ZI_TO_ENGINE_UNIT) */
export const ZI_TO_UNIT_TYPE: Record<string, string> = { '1Zi': 'Studio', '2Zi': '1-bed', '3Zi': '2-bed', '4Zi': '3-bed', '5Zi': '4-bed' };

export interface AdoptFloorplanBlock {
  blockIndex: number;
  /** Kennung des übernommenen Grundrisses (z. B. Variantenschlüssel), landet in Block.floorplanKey */
  key: string;
  /** Wohnungen eines Wohngeschosses, gebäude-lokale Meter (derselbe Rahmen wie meshDatas) */
  units: {
    unitType: string; polygon: V[]; /** Wohnfläche nach WoFlV (m²) aus dem Grundriss; ohne Angabe die Umrissfläche */ woflvM2?: number;
    /** Grundfläche der Freisitze (Balkone und Loggien, m²): BGF Sonderfall (DIN 277, nicht allseitig umschlossen) */ openM2?: number;
    /** davon Loggien im Umriss des Baukörpers (m²): zählen nicht zur BGF Regelfall */ recessM2?: number;
  }[];
  /** Treppenräume des Grundrisses, je Kern die Punkte von Treppe, Podest und Aufzug (Volumen = konvexe Hülle); nur wenn sie von den
   * Kernen der Teilung abweichen (freie Suche) */
  cores?: V[][];
  /**
   * Staffelgeschoss (Dok. 118): die Wohnungen gelten nur in diesen Geschossen (Volumen mit `stackPlan`, Block.staffelPlanKey); die
   * übrigen Geschosse und die Kerne bleiben. Ohne Angabe: alle Wohngeschosse außer denen eines schon übernommenen Staffelgrundrisses.
   */
  floors?: number[];
  /** Staffelgeschoss: weitere Abschnitte ohne eigenen Kern, deren Staffelgeschoss in diesem Grundriss liegt (Engine staffelBlocks `covers`) */
  covers?: number[];
}

export interface AdoptFloorplanRequest {
  building: Building;
  blocks: AdoptFloorplanBlock[];
}

export function adoptFloorplan(req: AdoptFloorplanRequest): ComputeResult {
  const b = req.building;
  if (b.detailing?.type !== 'detailed') return { plotraObjects: [b], messages: [{ message: 'Only detailed buildings can take a floor plan.' }], success: false };
  const det = b.detailing as DetailedDetailing;
  let meshes = [...(det.meshDatas ?? [])];
  let lines = [...(det.lineDatas ?? [])];
  const blocks: Block[] = det.blocks.map((bl) => ({ ...bl }));
  const messages: { message: string }[] = [];
  for (const a of req.blocks) {
    const bl = blocks[a.blockIndex];
    const units = a.units.filter((u) => u.polygon.length >= 3 && Math.abs(signedArea(u.polygon)) > 0.5);
    if (!bl || !units.length) {
      messages.push({ message: `Block ${a.blockIndex}: no floor plan units to adopt.` });
      continue;
    }
    // Staffelgeschoss (Dok. 118): nur dessen Geschosse; Regelgeschoss: alle Wohngeschosse ohne die eines Staffelgrundrisses
    const only = a.floors ? new Set(a.floors) : null;
    const staffelFloors = new Set(meshes.filter((m) => m.properties.blockIndex === a.blockIndex && m.properties.stackPlan && m.properties.type === 'apartment').map((m) => m.properties.floorIndex));
    const mine = (m: MeshData): boolean =>
      m.properties.blockIndex === a.blockIndex && m.properties.type === 'apartment' && (only ? only.has(m.properties.floorIndex) : !m.properties.stackPlan && !staffelFloors.has(m.properties.floorIndex));
    const apts = meshes.filter(mine);
    if (!apts.length) {
      messages.push({ message: `Block ${a.blockIndex}: no apartment floors.` });
      continue;
    }
    // Wohngeschosse mit ihrer Höhenlage (aus den bisherigen Wohnungsvolumen)
    const floors = new Map<number, { z0: number; z1: number; nia: number }>();
    for (const m of apts) {
      const f = m.properties.floorIndex;
      const z = zRange(m.mesh);
      const cur = floors.get(f) ?? { z0: Infinity, z1: -Infinity, nia: 0 };
      floors.set(f, { z0: Math.min(cur.z0, z[0]), z1: Math.max(cur.z1, z[1]), nia: cur.nia + m.properties.netInternalArea });
    }
    const tmpl = apts[0]!.properties;
    const areas = units.map((u) => Math.abs(signedArea(u.polygon)));
    const nias = units.map((u, i) => (u.woflvM2 !== undefined && u.woflvM2 > 0 ? u.woflvM2 : areas[i]!));
    const niaFloor = nias.reduce((s, x) => s + x, 0);
    const fresh: MeshData[] = [];
    const wallLines: number[][] = [];
    for (const [f, fl] of [...floors.entries()].sort((x, y) => x[0] - y[0])) {
      units.forEach((u, ui) => {
        const mesh: Mesh = { positions: [], indices: [] };
        pushPrism(mesh, u.polygon, fl.z0, fl.z1);
        fresh.push({
          properties: { ...tmpl, type: 'apartment', netInternalArea: round(nias[ui]!, 3), grossInternalArea: round(areas[ui]!, 3), openArea: round(u.openM2 ?? 0, 3), recessArea: round(u.recessM2 ?? 0, 3), floorIndex: f, unitIndex: ui, unitTypeName: ZI_TO_UNIT_TYPE[u.unitType] ?? u.unitType, ...(only ? { stackPlan: true } : {}), ...(only && a.covers?.length ? { stackCovers: [...a.covers] } : {}) },
          mesh,
        });
        const ring = ccw(u.polygon);
        wallLines.push([...ring, ring[0]!].flatMap((p) => [round(p.x), round(p.y), round(fl.z1)]));
      });
    }
    const delta = [...floors.values()].reduce((s, fl) => s + niaFloor - fl.nia, 0);
    meshes = meshes
      .filter((m) => !mine(m))
      .map((m) => {
        if (m.properties.blockIndex !== a.blockIndex) return m;
        if (m.properties.type === 'NIA' && floors.has(m.properties.floorIndex)) {
          const fl = floors.get(m.properties.floorIndex)!;
          return { ...m, properties: { ...m.properties, netInternalArea: round(m.properties.netInternalArea - fl.nia + niaFloor, 3) } };
        }
        if (m.properties.type === 'block-volume') return { ...m, properties: { ...m.properties, netInternalArea: round(m.properties.netInternalArea + delta, 3) } };
        return m;
      });
    // Kerne der freien Suche: Treppenraum-Volumen über die ganze Höhe des Blocks (das Staffelgeschoss behält die Kerne darunter)
    if (a.cores?.length && !only) {
      const stairs = meshes.filter((m) => m.properties.blockIndex === a.blockIndex && m.properties.type === 'staircase');
      const zs = stairs.length ? stairs.map((m) => zRange(m.mesh)) : [[Math.min(...[...floors.values()].map((x) => x.z0)), Math.max(...[...floors.values()].map((x) => x.z1))]];
      const z0 = Math.min(...zs.map((z) => z[0]!));
      const z1 = Math.max(...zs.map((z) => z[1]!));
      const st = stairs[0]?.properties ?? { ...tmpl, floorIndex: -1, unitIndex: -1, unitTypeName: null };
      const n = Math.max(1, floors.size);
      meshes = meshes.filter((m) => !(m.properties.blockIndex === a.blockIndex && m.properties.type === 'staircase'));
      for (const c of a.cores.map(convexHull).filter((c) => c.length >= 3)) {
        const mesh: Mesh = { positions: [], indices: [] };
        pushPrism(mesh, c, z0, z1);
        const ar = Math.abs(signedArea(c));
        meshes.push({ properties: { ...st, type: 'staircase', grossInternalArea: round(ar * n, 3), footprintArea: round(ar, 3), netInternalArea: 0, floorIndex: -1, unitIndex: -1, unitTypeName: null }, mesh });
      }
    }
    meshes.push(...fresh);
    // Wohnungstrennwände: Umrisse der übernommenen Wohnungen
    // (Staffelgeschoss: nur dessen eigene Trennwände; Regelgeschoss: alle außer denen des Staffelgeschosses)
    const myLines = (l: LineData): boolean => l.properties.blockIndex === a.blockIndex && l.properties.type === 'unit-separating-wall' && !!l.properties.stackPlan === !!only;
    const proto = (det.lineDatas ?? []).find((l) => l.properties.blockIndex === a.blockIndex && l.properties.type === 'unit-separating-wall');
    lines = lines.filter((l) => !myLines(l));
    // Regelgeschoss nach einem Staffelgrundriss: dessen Geschosse tragen schon eigene Trennwände (oben übersprungen)
    const wall: LineData = { properties: { type: 'unit-separating-wall', wallThickness: proto?.properties.wallThickness ?? 0.2, buildingId: tmpl.buildingId, blockIndex: a.blockIndex, ...(only ? { stackPlan: true } : {}) }, shared: false, polylines: wallLines };
    lines.push(wall);
    blocks[a.blockIndex] = only ? { ...bl, staffelPlanKey: a.key } : { ...bl, floorplanKey: a.key };
    if (only) for (const j of a.covers ?? []) if (blocks[j]) blocks[j] = { ...blocks[j]!, staffelPlanKey: a.key };
  }
  const out: Building = { ...b, detailing: { ...det, blocks, meshDatas: meshes, lineDatas: lines } };
  return { plotraObjects: [out], messages, success: true };
}

function signedArea(p: readonly V[]): number {
  let s = 0;
  for (let i = 0; i < p.length; i++) {
    const a = p[i]!;
    const c = p[(i + 1) % p.length]!;
    s += a.x * c.y - c.x * a.y;
  }
  return s / 2;
}

/** gegen den Uhrzeigersinn, ohne doppelten Endpunkt und ohne doppelte Nachbarpunkte */
function ccw(p: readonly V[]): V[] {
  const q: V[] = [];
  for (const v of p) if (!q.length || Math.hypot(v.x - q[q.length - 1]!.x, v.y - q[q.length - 1]!.y) > 1e-6) q.push(v);
  if (q.length > 1 && Math.hypot(q[0]!.x - q[q.length - 1]!.x, q[0]!.y - q[q.length - 1]!.y) <= 1e-6) q.pop();
  return signedArea(q) < 0 ? q.reverse() : q;
}

/** konvexe Hülle (Monotone Chain), gegen den Uhrzeigersinn */
export function convexHull(pts: readonly V[]): V[] {
  const p = [...pts].sort((a, b) => a.x - b.x || a.y - b.y);
  if (p.length < 3) return p;
  const cross = (o: V, a: V, b: V) => (a.x - o.x) * (b.y - o.y) - (a.y - o.y) * (b.x - o.x);
  const lower: V[] = [];
  for (const q of p) {
    while (lower.length >= 2 && cross(lower[lower.length - 2]!, lower[lower.length - 1]!, q) <= 1e-12) lower.pop();
    lower.push(q);
  }
  const upper: V[] = [];
  for (const q of [...p].reverse()) {
    while (upper.length >= 2 && cross(upper[upper.length - 2]!, upper[upper.length - 1]!, q) <= 1e-12) upper.pop();
    upper.push(q);
  }
  return [...lower.slice(0, -1), ...upper.slice(0, -1)];
}

function zRange(m: Mesh): [number, number] {
  let z0 = Infinity;
  let z1 = -Infinity;
  for (let i = 2; i < m.positions.length; i += 3) {
    z0 = Math.min(z0, m.positions[i]!);
    z1 = Math.max(z1, m.positions[i]!);
  }
  return [z0, z1];
}

/** Dreiecke eines einfachen Polygons gegen den Uhrzeigersinn (Ohrenschneiden), Indizes in `p` */
export function triangulate(p: readonly V[]): [number, number, number][] {
  const idx = p.map((_, i) => i);
  const tris: [number, number, number][] = [];
  const cross = (a: V, b: V, c: V) => (b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x);
  const inside = (q: V, a: V, b: V, c: V) => cross(a, b, q) >= -1e-12 && cross(b, c, q) >= -1e-12 && cross(c, a, q) >= -1e-12;
  let guard = 0;
  while (idx.length > 3 && guard++ < 10000) {
    let cut = false;
    for (let k = 0; k < idx.length; k++) {
      const i0 = idx[(k - 1 + idx.length) % idx.length]!;
      const i1 = idx[k]!;
      const i2 = idx[(k + 1) % idx.length]!;
      const a = p[i0]!;
      const b = p[i1]!;
      const c = p[i2]!;
      if (cross(a, b, c) <= 1e-12) continue;
      if (idx.some((j) => j !== i0 && j !== i1 && j !== i2 && inside(p[j]!, a, b, c))) continue;
      tris.push([i0, i1, i2]);
      idx.splice(k, 1);
      cut = true;
      break;
    }
    // entartete Reste (kollineare Punkte): Fächer
    if (!cut) {
      for (let k = 1; k + 1 < idx.length; k++) tris.push([idx[0]!, idx[k]!, idx[k + 1]!]);
      return tris;
    }
  }
  if (idx.length === 3) tris.push([idx[0]!, idx[1]!, idx[2]!]);
  return tris;
}

/** senkrechtes Prisma über einem einfachen Polygon (Boden, Deckel, Seitenflächen nach außen) */
export function pushPrism(mesh: Mesh, poly: readonly V[], z0: number, z1: number): void {
  const p = ccw(poly);
  if (p.length < 3 || z1 - z0 < 1e-6) return;
  const n = p.length;
  const base = mesh.positions.length / 3;
  for (const z of [z0, z1]) for (const c of p) mesh.positions.push(round(c.x), round(c.y), round(z));
  for (const [a, b, c] of triangulate(p)) {
    mesh.indices.push(base + c, base + b, base + a); // Boden nach unten
    mesh.indices.push(base + n + a, base + n + b, base + n + c); // Deckel nach oben
  }
  for (let i = 0; i < n; i++) {
    const j = (i + 1) % n;
    mesh.indices.push(base + i, base + j, base + n + j, base + i, base + n + j, base + n + i);
  }
}
