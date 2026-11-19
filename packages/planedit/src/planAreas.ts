// Raumflächen aus dem Bauteilmodell (Dok. 56 G3): ab DTO 31 rechnet der Generator die Fläche eines Modellraums aus dem geschlossenen
// Modell (Wandkörper, ohne Vorsatzschalen). Die Raumpolygone der Variante (units[].rooms) sind unverändert und schließen an schiefen
// Ecken den Keil der Vorsatzschale mit ein (Beispiel 848/a Block 2: Wohnen Modell 41,05 m², Polygon 42,06 m²). Maßgeblich ist das Modell:
// Beschriftung, Wohnfläche der Wohnung und Kennzahlen der Variante folgen ihm. Gilt nur, wo ein Polygon genau einem Modellraum entspricht
// (zwei Modellräume in einem Polygon, z. B. Diele + Flur, bleiben unverändert). Idempotent.

import { fpModelToBuilding, parseFpModel, type FpVariant, type PtM } from './floorPlanDto.js';

const r2 = (n: number): number => Math.round(n * 100) / 100;

function inRing(p: PtM, ring: readonly PtM[]): boolean {
  let c = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const a = ring[i]!, b = ring[j]!;
    if (a.y > p.y !== b.y > p.y && p.x < ((b.x - a.x) * (p.y - a.y)) / (b.y - a.y) + a.x) c = !c;
  }
  return c;
}

/** Variante mit Raumflächen aus dem Modell (unverändert ohne Modell bzw. ohne Abweichung) */
export function withModelAreas<V extends Pick<FpVariant, 'units' | 'model'> & { metrics?: FpVariant['metrics'] }>(v: V): V {
  const parts = parseFpModel(v);
  if (!parts || !Array.isArray(v.units)) return v;
  const pts = parts.flatMap((p) => p.rooms.filter((r) => r.unitId && r.areaM2 > 0).map((r) => ({ at: fpModelToBuilding(p.frame, r.at), area: r.areaM2 })));
  let total = 0;
  let changed = false;
  const units = v.units.map((u) => {
    let d = 0;
    const rooms = u.rooms.map((r) => {
      if (r.polygon.length < 3) return r;
      const hits = pts.filter((m) => inRing(m.at, r.polygon));
      if (hits.length !== 1) return r;
      const a = r2(hits[0]!.area);
      if (Math.abs(a - r.areaM2) < 0.005) return r;
      d += a - r.areaM2;
      return { ...r, areaM2: a };
    });
    if (rooms.every((r, i) => r === u.rooms[i])) return u;
    changed = true;
    total += d;
    return { ...u, rooms, woflvM2: r2(u.woflvM2 + d) };
  });
  if (!changed) return v;
  const m = v.metrics;
  const metrics = m ? { ...m, wohnflaecheM2: r2(m.wohnflaecheM2 + total), effizienz: m.wohnflaecheM2 > 0 ? Math.round(m.effizienz * ((m.wohnflaecheM2 + total) / m.wohnflaecheM2) * 10000) / 10000 : m.effizienz } : m;
  return { ...v, units, ...(m ? { metrics } : {}) };
}
