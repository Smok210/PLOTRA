// Testfixtures des Grundriss-Editors: Variante aus __fixtures__/<name>.json; ältere Fixtures ohne Wohnungen (Stufen 2/4, gerade)
// bekommen Raumpolygone aus dem Modell (Rahmen minus Wandbänder) – für Fuzz und Wandgraph-Tests.

import { readFileSync } from 'node:fs';
import polygonClipping, { type Ring } from 'polygon-clipping';
import { fpModelToBuilding, type FpModel, type FpModelPt, type FpUnit, type FpVariant, type PtM } from '../floorPlanDto';
import { polyArea } from '../planWall';

const raw = (name: string): Record<string, unknown> => JSON.parse(readFileSync(new URL(`./${name}.json`, import.meta.url), 'utf8')) as Record<string, unknown>;

/** Raumpolygone aus dem Modell: Rahmen minus Wandbänder; Wohnungen nach unitId der Modellräume */
export function synthUnits(part: FpModel): FpUnit[] {
  const B = (p: FpModelPt) => fpModelToBuilding(part.frame, p);
  const bands: Ring[][] = [];
  for (const w of part.walls) {
    const dx = w.b[0] - w.a[0], dy = w.b[1] - w.a[1], len = Math.hypot(dx, dy);
    if (!(len > 0)) continue;
    const ex = dx / len, ey = dy / len;
    const h = Math.max(w.thickness, 0.002) / 2;
    const k = w.thickness / 2; // Enden um die halbe Stärke verlängert (Ecken geschlossen)
    const pts: FpModelPt[] = [[-k, -h], [len + k, -h], [len + k, h], [-k, h]].map(([t, o]) => [w.a[0] + ex * t! - ey * o!, w.a[1] + ey * t! + ex * o!]);
    bands.push([pts.map((p) => { const q = B(p); return [q.x, q.y] as [number, number]; })]);
  }
  const xs = bands.flatMap((b) => b[0]!.map((p) => p[0])), ys = bands.flatMap((b) => b[0]!.map((p) => p[1]));
  const box: Ring = [[Math.min(...xs) - 5, Math.min(...ys) - 5], [Math.max(...xs) + 5, Math.min(...ys) - 5], [Math.max(...xs) + 5, Math.max(...ys) + 5], [Math.min(...xs) - 5, Math.max(...ys) + 5]];
  // Stücke außer dem Rahmen selbst (er umschließt das Gebäude, seine Löcher zählen hier nicht)
  const pieces = polygonClipping.difference([box], ...bands)
    .filter((pg) => !pg[0]!.some(([x, y]) => x === box[0]![0] || y === box[0]![1] || x === box[2]![0] || y === box[2]![1]))
    .map((pg) => pg[0]!.slice(0, -1).map(([x, y]) => ({ x: Math.round(x * 1000) / 1000, y: Math.round(y * 1000) / 1000 })));
  const inRing = (p: PtM, ring: readonly PtM[]) => {
    let c = false;
    for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
      const a = ring[i]!, b = ring[j]!;
      if (a.y > p.y !== b.y > p.y && p.x < ((b.x - a.x) * (p.y - a.y)) / (b.y - a.y) + a.x) c = !c;
    }
    return c;
  };
  // nur Stücke mit genau einem Schildpunkt (sonst fehlt im Modell eine Wand – solche Räume bleiben ohne Polygon)
  const owner = new Map<number, string[]>();
  for (const r of part.rooms) {
    if (!r.unitId) continue;
    const i = pieces.findIndex((pc) => inRing(B(r.at), pc));
    if (i >= 0) owner.set(i, [...(owner.get(i) ?? []), r.id]);
  }
  const byUnit = new Map<string, FpUnit['rooms']>();
  for (const [i, ids] of owner) {
    if (ids.length !== 1) continue;
    const r = part.rooms.find((x) => x.id === ids[0])!;
    const polygon = simplify(pieces[i]!, 0.008);
    // Modellfläche passend zum nachgebildeten Polygon (sonst unterscheidet sich ein unberührter Raum von einem hin- und zurückgeschobenen)
    r.areaM2 = Math.round(polyArea(polygon) * 1000) / 1000;
    if (!byUnit.has(r.unitId!)) byUnit.set(r.unitId!, []);
    byUnit.get(r.unitId!)!.push({ type: r.type, label: r.type, areaM2: Math.round(polyArea(polygon) * 100) / 100, polygon });
  }
  return [...byUnit.entries()].map(([id, rooms], k) => ({
    index: Number(id.replace(/\D/g, '')) || k + 1, unitType: '2Zi', persons: 2, polygon: [], freisitze: [], rooms,
    woflvM2: Math.round(rooms.reduce((s, r) => s + r.areaM2, 0) * 100) / 100
  }));
}

/** Ecken entfernen, die weniger als `tol` von der Verbindung ihrer Nachbarn abweichen (Kerben schiefer Wandanschlüsse) */
export function simplify(poly: PtM[], tol: number): PtM[] {
  const out = [...poly];
  for (let changed = true; changed && out.length > 3;) {
    changed = false;
    for (let i = 0; i < out.length && out.length > 3; i++) {
      const a = out[(i - 1 + out.length) % out.length]!, p = out[i]!, b = out[(i + 1) % out.length]!;
      const l = Math.hypot(b.x - a.x, b.y - a.y);
      const d = l > 1e-9 ? Math.abs((b.x - a.x) * (p.y - a.y) - (b.y - a.y) * (p.x - a.x)) / l : Math.hypot(p.x - a.x, p.y - a.y);
      if (d < tol) { out.splice(i, 1); changed = true; }
    }
  }
  return out;
}

export function fixture(name: string): FpVariant {
  const v = raw(name) as unknown as FpVariant;
  const model = (Array.isArray(v.model) ? v.model : [v.model]) as FpModel[];
  const units = Array.isArray(v.units) ? v.units : model.flatMap(synthUnits);
  const defaults = {
    key: name, rank: 0, aborted: false, outline: [], walls: [], doors: [], windows: [], cores: [], shafts: [], circulation: [],
    metrics: { bgfM2: 0, wohnflaecheM2: units.reduce((s, u) => s + u.woflvM2, 0), effizienz: 0.8, wohnungen: units.length, mix: {} }, grade: 'A', findings: [], conform: true
  };
  return Object.assign(defaults, v, { units, model }) as unknown as FpVariant;
}

