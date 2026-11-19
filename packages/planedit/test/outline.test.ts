// Wohnungsumrisse an der 84°-Ecke (Dok. 57 E3, Restpunkt): die Trennwand w11 endet als T-Knoten auf der Kernwand w14, kurz vor
// der Kernecke, an der die um knapp 6° geknickte Kernwand w9 weiterläuft. Gleitet der Knoten auf w14, wird die Ecke von Wohnung 2
// an w14 geschnitten (zwei Ecken), statt mit der Wand zu wandern.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { applyPlanOps, type FpModel, type FpVariant, type PtM } from '../src/index.js';
import { toModel } from '../src/planEdit.js';
import { polyArea } from '../src/planWall.js';
import { graphAndFaces } from '../src/planGraph/faces.js';
import { minusLinings } from '../src/planGraph/match.js';

const V = JSON.parse(readFileSync(new URL('../../../apps/web/src/lib/workspace/__fixtures__/planModel-g3-block2-ecke-84grad.json', import.meta.url), 'utf8')) as FpVariant;
const P = (V.model as FpModel[])[0]!;
const NODE: [number, number] = [6.8675, -28.9693];

/** Abstand eines Punkts (Modellrahmen) von der Achse einer Wand */
const offOf = (w: { a: number[]; b: number[] }, q: number[]): number => {
  const dx = w.b[0]! - w.a[0]!, dy = w.b[1]! - w.a[1]!;
  return (-(q[0]! - w.a[0]!) * dy + (q[1]! - w.a[1]!) * dx) / Math.hypot(dx, dy);
};
const M = (q: PtM): number[] => toModel(P.frame, q) as number[];
const sum = (v: FpVariant): number => v.units.reduce((s, u) => s + polyArea(u.polygon), 0);

describe('Umriss an der 84°-Ecke', () => {
  for (const to of [[6.4675, -28.9693], [6.8675, -28.5693]] as const) {
    it(`T-Knoten von w11 gleitet auf w14 nach ${to}: Ecke an w14 geschnitten, Umrisssumme bleibt`, () => {
      const r = applyPlanOps(V, [{ op: 'node.move', id: 'w11', p: NODE, to: [to[0], to[1]] }]);
      expect(r.skipped).toBe(0);
      const walls = r.parts![0]!.walls;
      const w = (id: string) => walls.find((x) => x.id === id)!;
      const w11 = w('w11'), w14 = w('w14');
      const end = w11.b; // neues Ende auf der Achse von w14
      expect(Math.abs(offOf(w14, end))).toBeLessThan(1e-3);
      const u1 = r.variant.units.find((u) => u.index === 1)!.polygon.map(M);
      const u2 = r.variant.units.find((u) => u.index === 2)!.polygon.map(M);
      const at = (poly: number[][], q: number[]) => poly.some((x) => Math.hypot(x[0]! - q[0]!, x[1]! - q[1]!) < 0.003);
      // beide Wohnungen haben eine Ecke am neuen Wandende
      expect(at(u1, end)).toBe(true);
      expect(at(u2, end)).toBe(true);
      // Wohnung 2 läuft vom Wandende auf der Achse von w14 bis an die alte Kante zur Kernecke (Schnitt) und dort weiter wie vorher
      const i = u2.findIndex((q) => Math.hypot(q[0]! - end[0]!, q[1]! - end[1]!) < 0.003);
      const cut = u2[(i + 1) % u2.length]!;
      expect(Math.abs(offOf(w14, cut))).toBeLessThan(0.003);
      expect(Math.hypot(cut[0]! - w14.b[0]!, cut[1]! - w14.b[1]!)).toBeLessThan(0.05);
      expect(u2.length).toBe(V.units.find((u) => u.index === 2)!.polygon.length + 1);
      for (const q of u2) expect(Math.hypot(q[0]! - end[0]!, q[1]! - end[1]!) < 0.003 || q === cut || V.units.find((u) => u.index === 2)!.polygon.map(M).some((x) => Math.hypot(x[0]! - q[0]!, x[1]! - q[1]!) < 1e-6)).toBe(true);
      expect(Math.abs(sum(r.variant) - sum(V))).toBeLessThan(0.01);
      // die übrigen Wohnungen bleiben unberührt
      for (const u of r.variant.units.filter((x) => x.index > 2)) expect(u.polygon).toBe(V.units.find((x) => x.index === u.index)!.polygon);
    });
  }
});

// Diele von Wohnung 2 nach derselben Verschiebung: die Vorsatzschale v3 (Keil vor w9, begradigt die um knapp 6° geknickte Kante
// w9/w11) läuft mit ihrer Spitze auf der Achse von w9 über die Kernecke hinaus – im Ausgangsplan im Körper von w11/w14. Rückt w11
// weg, läge die Spitze frei in der Diele und schnitte sie als gut 1 m langen, bis 5 cm breiten Schlitz ein (10 Ecken). Der Keil zählt
// nur vor seiner Wandfläche: 7 echte Ecken (4 wie vorher, dazu Ende von w11 auf w14, Kernecke w14/w9, Ende des Keils auf w9).
describe('Diele an der 84°-Ecke', () => {
  /** Fläche vor der Korrektur (mit Schlitz) und Fläche des Schlitzes (Dreieck 7,013|-28,959 · 7,917|-28,374 · 7,042|-28,998) */
  const VORHER: Record<string, number> = { '6.4675,-28.9693': 5.355, '6.8675,-28.5693': 5.439 };
  const SCHLITZ = 0.0264;
  for (const to of [[6.4675, -28.9693], [6.8675, -28.5693]] as const) {
    it(`Knoten nach ${to}: Diele ohne Schlitz, nur echte Ecken`, () => {
      const r = applyPlanOps(V, [{ op: 'node.move', id: 'w11', p: NODE, to: [to[0], to[1]] }]);
      expect(r.skipped).toBe(0);
      const d = r.variant.units.find((u) => u.index === 2)!.rooms.find((x) => x.type === 'DIELE')!;
      const poly = d.polygon.map(M);
      expect(poly.length).toBe(7);
      // keine Mikro-Ecken: Kanten ≥ 5 cm, Knick an jeder Ecke ≥ 2°
      for (let i = 0; i < poly.length; i++) {
        const a = poly[(i - 1 + poly.length) % poly.length]!, p = poly[i]!, b = poly[(i + 1) % poly.length]!;
        expect(Math.hypot(b[0]! - p[0]!, b[1]! - p[1]!)).toBeGreaterThan(0.05);
        const u = [p[0]! - a[0]!, p[1]! - a[1]!], v = [b[0]! - p[0]!, b[1]! - p[1]!];
        expect(Math.abs(Math.atan2(u[0]! * v[1]! - u[1]! * v[0]!, u[0]! * v[0]! + u[1]! * v[1]!))).toBeGreaterThan((2 * Math.PI) / 180);
      }
      // Fläche: wie vorher plus der Schlitz, sonst unverändert
      expect(Math.abs(polyArea(d.polygon) - (VORHER[to.join(',')]! + SCHLITZ))).toBeLessThan(0.01);
      expect(Math.abs(d.areaM2 - polyArea(d.polygon))).toBeLessThan(0.006);
      // der Keil vor w9 zählt weiter: Ecke am Ende des Keils auf der Fläche von w9
      expect(poly.some((q) => Math.hypot(q[0]! - 6.648, q[1]! + 29.279) < 0.003)).toBe(true);
    });
  }
  it('Ausgangsplan: Beschränkung der Keile auf ihre Wand ändert keine Fläche', () => {
    const { faces } = graphAndFaces(P.walls as never);
    for (const f of faces) expect(Math.abs(minusLinings(P, f).area - minusLinings({ ...P, walls: [] }, f).area)).toBeLessThan(0.001);
  });
});
