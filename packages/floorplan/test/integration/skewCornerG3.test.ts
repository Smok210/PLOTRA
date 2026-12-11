/**
 * Dok. 56 G3: Ecken der Stufen 1 und 2 – das zurückgedrehte Bauteilmodell ist an jedem Knoten geschlossen, Keile sind Bauteile,
 * und an der Gebäudefuge folgt das Modell der Zeichnung.
 *
 * Fall (Staging 18.11.2026, Szenario 6afdc80f…, Block 2, Innenecke 84,3°, Cache-Eintrag 08b635a931b0): in Stufe 1 setzte das Rückdrehen
 * jede Wand starr in ihre Lage, ohne die Knoten wieder zu verbinden. Die Wand Wohnen/Diele (w28, Lage B) endete 14,6 cm neben dem Knoten
 * Bad/Wohnen/Diele (w27/w30, Lage A), die Kernwand w9 3,5 cm neben w11/w14 – Löcher im Modell. Block 3 (90°, keine Stufe): an der
 * Gebäudefuge halbierte Außenwände waren im Modell voll stark.
 * Die Pläne stammen aus dem Cache (rechtwinklige Fassung, Variante 1) und werden hier nur platziert (placeDTO), nicht neu erzeugt.
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { modelToBuilding, placeDTO, type BlockFrame, type FloorPlanDTO, type FloorPlanModelDTO, type PtM, type SkewBend } from '@/host';
import { modelClosureIssues, modelRoomFaces, rectifyModel, type SkewedVariantLike } from '@/host/model';

type Fx = { frame: BlockFrame; skew: SkewBend[]; dto: FloorPlanDTO };
const fx = (p: string): Fx => JSON.parse(readFileSync(fileURLToPath(new URL(`../fixtures/g3/${p}`, import.meta.url)), 'utf8'));
const segDist = (q: PtM, a: PtM, b: PtM): number => {
  const ex = b.x - a.x, ey = b.y - a.y, l2 = ex * ex + ey * ey;
  const t = l2 > 0 ? Math.max(0, Math.min(1, ((q.x - a.x) * ex + (q.y - a.y) * ey) / l2)) : 0;
  return Math.hypot(q.x - a.x - ex * t, q.y - a.y - ey * t);
};
const W = (md: FloorPlanModelDTO, id: string) => {
  const w = md.walls.find((x) => x.id === id)!;
  return { ...w, A: modelToBuilding(md.frame, w.a), B: modelToBuilding(md.frame, w.b) };
};
/** Wandenden, die im rechtwinkligen Modell an einer Wand lagen und im zurückgedrehten mehr als 1 cm daneben (Lücke in m) */
function wallGaps(md: FloorPlanModelDTO, ref: FloorPlanModelDTO): { id: string; gap: number }[] {
  const out: { id: string; gap: number }[] = [];
  ref.walls.forEach((w, i) => {
    for (const end of ['a', 'b'] as const) {
      const e0 = modelToBuilding(ref.frame, w[end]);
      let had = false, gap = Infinity;
      ref.walls.forEach((o, j) => {
        if (j === i) return;
        const d0 = segDist(e0, modelToBuilding(ref.frame, o.a), modelToBuilding(ref.frame, o.b));
        if (d0 > o.thickness / 2 + 0.005) return;
        had = true;
        const n = md.walls[j]!;
        gap = Math.min(gap, segDist(modelToBuilding(md.frame, md.walls[i]![end]), modelToBuilding(md.frame, n.a), modelToBuilding(md.frame, n.b)) - Math.max(d0, o.thickness / 2));
      });
      if (had && gap > 0.01) out.push({ id: `${w.id}.${end}`, gap });
    }
  });
  return out;
}

// Block 2: der Plan im Cache (Stand 18.11.2026) hat einen Trapezkern; seit dem 11.12.2026 sind Ecktreppenhäuser rechtwinklig (Nutzer: „Alle
// Ecktreppenhäuser komplett rechtwinklig und einwandig zeichnen“) – dieser Plan lässt sich so nicht mehr in Stufe 1 platzieren, der
// Generator erzeugt dafür neue Pläne. Die Prüfungen an Block 2 ruhen, bis ein neuer Plan als Fixture vorliegt.
describe('Dok. 56 G3: geschlossenes Modell an schiefen Ecken (Stufen 1/2)', () => {
  const f = fx('block2-ecke-84grad.json');
  const rect = placeDTO<FloorPlanDTO>(f.dto, f.frame);
  const placed = placeDTO<FloorPlanDTO>(f.dto, f.frame, f.skew);

  it.skip('Block 2 (84,3°): Stufe 1, Modell im Gebäuderahmen, keine Wandlücke über 1 cm, jeder Raum geschlossen', () => {
    const v = placed.variants[0]!;
    expect(v.skewStage).toBe(1);
    const md = v.model![0]!;
    const ref = rect.variants.find((x) => x.key === v.key)!.model![0]!;
    expect(md.skew?.rectified).toBe(false);
    // vorher: w28.b 14,6 cm, w9.a 3,5 cm neben ihrem Knoten
    expect(wallGaps(md, ref)).toEqual([]);
    expect(modelClosureIssues(md, ref)).toEqual([]);
    // Knoten Bad/Wohnen/Diele: w28 (Lage B) endet auf der Achse von w30 (Lage A), w30 reicht bis dorthin
    const w28 = W(md, 'w28'), w30 = W(md, 'w30'), w27 = W(md, 'w27');
    expect(segDist(w28.B, w30.A, w30.B)).toBeLessThan(0.002);
    expect(segDist(w27.A, w30.A, w30.B)).toBeLessThan(0.002);
    // Kernknoten: w9 endet auf w14
    const w9 = W(md, 'w9'), w14 = W(md, 'w14');
    expect(segDist(w9.A, w14.A, w14.B)).toBeLessThan(0.002);
  });

  it.skip('Block 2: Türen und Fenster bleiben in ihrer Wand, Wände wie im Plan', () => {
    const v = placed.variants[0]!;
    const md = v.model![0]!;
    const bad: string[] = [];
    for (const o of [...md.doors, ...md.windows]) {
      const w = md.walls.find((x) => x.id === o.wallId)!;
      const l = Math.hypot(w.b[0] - w.a[0], w.b[1] - w.a[1]);
      if (o.t - o.width / 2 < -0.02 || o.t + o.width / 2 > l + 0.02) bad.push(`${o.id} auf ${w.id}: ${o.t} ± ${o.width / 2} bei Länge ${l.toFixed(3)}`);
    }
    expect(bad).toEqual([]);
    const d = (p: PtM, q: PtM) => Math.hypot(p.x - q.x, p.y - q.y);
    for (const w of md.walls) {
      if (!(w.thickness > 0)) continue;
      const a = { x: w.a[0], y: w.a[1] }, b = { x: w.b[0], y: w.b[1] };
      expect(v.walls.some((x) => (d(x.a, a) < 0.002 && d(x.b, b) < 0.002) || (d(x.a, b) < 0.002 && d(x.b, a) < 0.002)), `Wand ${w.id}`).toBe(true);
    }
  });

  it.skip('Block 2: Keile der Nebenräume sind Vorsatzschalen im Modell, die Zeichnung verweist auf sie', () => {
    const v = placed.variants[0]!;
    const md = v.model![0]!;
    const wedges = (v.drawing ?? []).filter((x) => x.art === 'vorsatz');
    expect(wedges.length).toBeGreaterThan(0);
    expect(md.linings?.length).toBe(wedges.length);
    const ids = new Set(md.walls.map((w) => w.id));
    const rooms = new Map(md.rooms.map((r) => [r.id, r]));
    for (const [i, l] of md.linings!.entries()) {
      expect(wedges[i]!.e).toBe(l.id);
      expect(l.wallId && ids.has(l.wallId)).toBe(true);
      expect(rooms.get(l.roomId ?? '')?.type).toBe('DIELE');
      expect(l.areaM2).toBeGreaterThan(0);
    }
  });

  it.skip('Block 2: Raumflächen aus dem Modell (Fläche zwischen den Wänden, ohne Vorsatzschalen)', () => {
    const md = placed.variants[0]!.model![0]!;
    const faces = modelRoomFaces(md);
    for (const r of md.rooms) {
      if (r.unitId === null) continue;
      const fa = faces.get(r.id);
      expect(fa, r.id).toBeTruthy();
      // Modellfläche = Fläche zwischen den Wänden abzüglich der Vorsatzschalen (soweit sie in der Fläche liegen)
      const lin = (md.linings ?? []).filter((l) => l.roomId === r.id).reduce((t, l) => t + l.areaM2, 0);
      expect(r.areaM2, `${r.id} ${r.type}`).toBeLessThanOrEqual(fa!.areaM2 + 1e-6);
      expect(r.areaM2, `${r.id} ${r.type}`).toBeGreaterThanOrEqual(fa!.areaM2 - lin - 1e-6);
      if (!lin) expect(r.areaM2).toBeCloseTo(fa!.areaM2, 3);
    }
    // Ausgleichsraum Wohnen/Kochen/Essen: 35,65 m² rechtwinklig, rund 41 m² zurückgedreht
    const wohnen = md.rooms.find((r) => r.id === 'r10')!;
    expect(wohnen.areaM2).toBeGreaterThan(40.5);
    expect(wohnen.areaM2).toBeLessThan(41.5);
  });

  it('Lochprüfung: offene Knoten werden erkannt, rectifyModel liefert dann kein Modell im Gebäuderahmen', () => {
    // zwei Räume nebeneinander: Außenwände ringsum, Trennwand in der Mitte
    const wall = (id: string, a: [number, number], b: [number, number], thickness = 0.2) => ({ id, a, b, thickness, kind: 'innen' as const, tragend: false });
    const md: FloorPlanModelDTO = {
      frame: { o: { x: 0, y: 0 }, ox: { x: 100, y: 0 }, oy: { x: 0, y: 100 } },
      walls: [wall('w1', [0, 0], [8, 0]), wall('w2', [8, 0], [8, 4]), wall('w3', [8, 4], [0, 4]), wall('w4', [0, 4], [0, 0]), wall('w5', [4, 0], [4, 4])],
      doors: [], windows: [], furniture: [], balconies: [],
      rooms: [
        { id: 'r1', type: 'ZIMMER', unitId: 'u1', wallIds: ['w1', 'w3', 'w4', 'w5'], at: [2, 2], areaM2: 0 },
        { id: 'r2', type: 'ZIMMER', unitId: 'u1', wallIds: ['w1', 'w2', 'w3', 'w5'], at: [6, 2], areaM2: 0 },
      ],
    };
    expect(modelClosureIssues(md, md)).toEqual([]);
    const faces = modelRoomFaces(md);
    expect(faces.get('r1')!.areaM2).toBeCloseTo(3.8 * 3.8, 2);
    // Trennwand 40 cm zu kurz: Lücke, beide Räume in einer Fläche
    const gap: FloorPlanModelDTO = { ...md, walls: md.walls.map((w) => (w.id === 'w5' ? { ...w, b: [4, 3.5] as [number, number] } : w)) };
    const issues = modelClosureIssues(gap, md);
    expect(issues.some((x) => x.includes('w5'))).toBe(true);
    expect(issues.some((x) => x.includes('ohne Wand dazwischen'))).toBe(true);
    // Lücke unter 1 cm: geschlossen
    const tiny: FloorPlanModelDTO = { ...md, walls: md.walls.map((w) => (w.id === 'w5' ? { ...w, b: [4, 3.896] as [number, number] } : w)) };
    expect(modelClosureIssues(tiny, md)).toEqual([]);
    // rectifyModel: der zurückgedrehte Plan hat die Lücke → kein Modell im Gebäuderahmen
    const seg = (w: { a: [number, number]; b: [number, number] }) => ({ a: { x: w.a[0], y: w.a[1] }, b: { x: w.b[0], y: w.b[1] } });
    const v = (walls: FloorPlanModelDTO['walls']): SkewedVariantLike => ({ walls: walls.map(seg), doors: [], windows: [], drawing: [], units: [], circulation: [] });
    expect(rectifyModel(md, v(md.walls), v(md.walls))).not.toBeNull();
    expect(rectifyModel(md, v(md.walls), v(gap.walls))).toBeNull();
  });
});

describe('Dok. 56 G3: Modell an der Gebäudefuge wie die Zeichnung', () => {
  it('Block 3: halbierte Außenwände an der Fuge mit gezeichneter Stärke und Achse, keine Wand reicht über die Fuge', () => {
    const f = fx('block3-gebaeudefuge.json');
    expect(f.frame.cuts?.length).toBeGreaterThan(0);
    const placed = placeDTO<FloorPlanDTO>(f.dto, f.frame);
    const v = placed.variants[0]!;
    const md = v.model![0]!;
    expect(modelClosureIssues(md)).toEqual([]);
    const bad: string[] = [];
    let alongCut = 0;
    for (const w of md.walls) {
      if (!(w.thickness > 0)) continue;
      const A = modelToBuilding(md.frame, w.a), B = modelToBuilding(md.frame, w.b);
      const L = Math.hypot(B.x - A.x, B.y - A.y);
      const e = { x: (B.x - A.x) / L, y: (B.y - A.y) / L };
      for (const c of f.frame.cuts!) {
        const fq = (q: PtM) => (q.x - c.p.x) * c.n.x + (q.y - c.p.y) * c.n.y;
        const par = Math.abs(e.x * c.n.x + e.y * c.n.y) < 0.2;
        // Achse diesseits; längs der Fuge auch der Wandkörper (Achse + Stärke/2 ≤ Fuge)
        const reach = Math.max(fq(A), fq(B)) + (par ? w.thickness / 2 : 0);
        if (reach > 0.016) bad.push(`${w.id} reicht ${reach.toFixed(3)} m über die Fuge`);
        if (par && Math.max(fq(A), fq(B)) > -0.3) {
          alongCut++;
          // gezeichnete Stücke dieser Wand: quer zur Achse wie das Modell (± 2 cm)
          for (const d of (v.drawing ?? []).filter((x) => x.e === w.id && x.k === 'poly')) {
            const ns = d.p.map((q) => (q.x - A.x) * -e.y + (q.y - A.y) * e.x);
            if (Math.min(...ns) < -w.thickness / 2 - 0.02 || Math.max(...ns) > w.thickness / 2 + 0.02) bad.push(`${w.id}: Zeichnung quer ${Math.min(...ns).toFixed(3)}…${Math.max(...ns).toFixed(3)}, Modell ±${(w.thickness / 2).toFixed(3)}`);
          }
        }
      }
    }
    expect(alongCut).toBeGreaterThanOrEqual(2);
    expect(bad).toEqual([]);
  });
});
