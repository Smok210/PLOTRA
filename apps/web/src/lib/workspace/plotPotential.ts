// Grundstücks-Steckbrief (Nutzer 17.12.2026): Überschlag des Baupotenzials, bevor ein Baukörper steht. Mit Bebauungsplan aus den
// Festsetzungen (GRZ, GFZ, Vollgeschosse), sonst aus dem Rahmen der Umgebung (§ 34 BauGB: mittlere Geschosszahl im Baublock und
// gegenüber, GRZ wie im allgemeinen Wohngebiet angenommen). Nur eine Schätzung für die Entscheidung, ob sich das Grundstück lohnt –
// die genauen Werte liefert erst der Generator.

/** GRZ, wenn weder Plan noch Umgebung sie angeben (Obergrenze allgemeines Wohngebiet, § 17 BauNVO) */
export const ASSUMED_GRZ = 0.4;
/** m² BGF je Wohnung (Spanne für „≈ a–b WE“); Mitte wie die Schätzung der engeren Wahl (1/90) */
export const GFA_PER_UNIT_MIN = 80;
export const GFA_PER_UNIT_MAX = 100;

export interface PotentialZone {
  name?: string;
  grz?: number;
  gfz?: number;
  storeys?: number;
}

export interface PotentialSurroundings {
  storeysMedian?: number;
  storeysMin?: number;
  storeysMax?: number;
}

export interface PlotPotential {
  /** bplan: aus den Festsetzungen · surroundings: aus der Umgebung (§ 34) */
  basis: 'bplan' | 'surroundings';
  /** zulässige Grundfläche (m²) */
  footprint: number;
  /** Geschossfläche (m²) */
  gfa: number;
  grz: number;
  gfz: number;
  storeys?: number;
  /** Wohnungen, Spanne */
  units: [number, number];
  /** angenommene (nicht festgesetzte) Werte */
  assumed: ('grz' | 'storeys')[];
}

const pos = (v: number | undefined): v is number => typeof v === 'number' && Number.isFinite(v) && v > 0;

function units(gfa: number): [number, number] {
  const lo = Math.floor(gfa / GFA_PER_UNIT_MAX);
  const hi = Math.max(lo, Math.round(gfa / GFA_PER_UNIT_MIN));
  return [lo, hi];
}

/**
 * Überschlag für ein Grundstück der Fläche `area` (m²). Gibt null zurück, wenn sich keine Geschossfläche ableiten lässt
 * (Bebauungsplan ohne GFZ und Geschosse, Umgebung ohne Geschossangaben).
 */
export function plotPotential(area: number, zone: PotentialZone | null | undefined, around: PotentialSurroundings | null | undefined): PlotPotential | null {
  if (!pos(area)) return null;
  if (zone) {
    const assumed: PlotPotential['assumed'] = [];
    let storeys = pos(zone.storeys) ? zone.storeys : undefined;
    let grz = zone.grz;
    if (!pos(grz)) {
      grz = pos(zone.gfz) && storeys ? Math.min(1, zone.gfz / storeys) : ASSUMED_GRZ;
      if (!(pos(zone.gfz) && storeys)) assumed.push('grz');
    }
    let gfa: number;
    if (pos(zone.gfz)) gfa = area * zone.gfz;
    else {
      if (!storeys && pos(around?.storeysMedian)) {
        storeys = Math.round(around.storeysMedian);
        assumed.push('storeys');
      }
      if (!storeys) return null;
      gfa = area * grz * storeys;
    }
    const footprint = area * grz;
    return { basis: 'bplan', footprint, gfa, grz, gfz: gfa / area, ...(storeys ? { storeys } : {}), units: units(gfa), assumed };
  }
  if (!pos(around?.storeysMedian)) return null;
  const storeys = Math.max(1, Math.round(around.storeysMedian));
  const footprint = area * ASSUMED_GRZ;
  const gfa = footprint * storeys;
  return { basis: 'surroundings', footprint, gfa, grz: ASSUMED_GRZ, gfz: gfa / area, storeys, units: units(gfa), assumed: ['grz'] };
}

/** Geschosshöhe für die Umrechnung Gebäudehöhe → Geschosse bei Umgebungsgebäuden ohne Geschossangabe (m) */
export const STOREY_HEIGHT_M = 3;
/** Umkreis um das Grundstück, in dem Umgebungsgebäude zählen (m, wie der Vergleichsraum der Standortanalyse) */
export const AROUND_RADIUS_M = 100;

/**
 * Rückfall, wenn der Standort-Plan keine Geschosszahlen liefert: Geschosse der geladenen Umgebungsgebäude (LoD2/Overture) aus ihrer
 * Höhe, je Gebäude der höchste Teil, Gebäude im Grundstück und Kleinstbauten (< 30 m², < 3 m) ausgenommen.
 */
export function storeysFromContext(
  plot: { x: number; y: number }[],
  parts: { buildingId?: string; id: string; polygon: { x: number; y: number }[]; height: number }[]
): PotentialSurroundings | null {
  if (plot.length < 3) return null;
  const cx = plot.reduce((s, p) => s + p.x, 0) / plot.length;
  const cy = plot.reduce((s, p) => s + p.y, 0) / plot.length;
  const reach = Math.max(...plot.map((p) => Math.hypot(p.x - cx, p.y - cy))) + AROUND_RADIUS_M;
  const inside = (x: number, y: number) => {
    let c = false;
    for (let i = 0, j = plot.length - 1; i < plot.length; j = i++) {
      const a = plot[i];
      const b = plot[j];
      if (a.y > y !== b.y > y && x < ((b.x - a.x) * (y - a.y)) / (b.y - a.y) + a.x) c = !c;
    }
    return c;
  };
  const best = new Map<string, number>();
  for (const p of parts) {
    const q = p.polygon;
    if (q.length < 3 || !(p.height >= 3)) continue;
    let a = 0;
    for (let i = 0; i < q.length; i++) a += q[i].x * q[(i + 1) % q.length].y - q[(i + 1) % q.length].x * q[i].y;
    if (Math.abs(a) / 2 < 30) continue;
    const bx = q.reduce((s, r) => s + r.x, 0) / q.length;
    const by = q.reduce((s, r) => s + r.y, 0) / q.length;
    if (Math.hypot(bx - cx, by - cy) > reach || inside(bx, by)) continue;
    const key = p.buildingId ?? p.id;
    best.set(key, Math.max(best.get(key) ?? 0, p.height));
  }
  const levels = [...best.values()].map((h) => Math.max(1, Math.round(h / STOREY_HEIGHT_M))).sort((x, y) => x - y);
  if (!levels.length) return null;
  const mid = levels.length >> 1;
  const median = levels.length % 2 ? levels[mid] : (levels[mid - 1] + levels[mid]) / 2;
  return { storeysMin: levels[0], storeysMax: levels[levels.length - 1], storeysMedian: median };
}
