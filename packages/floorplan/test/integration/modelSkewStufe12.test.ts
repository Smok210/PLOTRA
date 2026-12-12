/**
 * Dok. 53 E5: In den Stufen 1 und 2 des Ausgleichs einer schiefen Ecke liegt das Bauteilmodell im Gebäuderahmen wie die Zeichnung
 * (host/model.ts rectifyModel) – bis DTO 28 blieb es im rechtwinkligen Rahmen, das Web konnte diese Pläne nicht aus dem Modell
 * zeichnen. Fälle: Leipziger 1 B0 (Stufe 1), Mickten B0 k6 (Stufe 2).
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { generate, IDENTITY_FRAME, modelToBuilding, newCaches, placeDTO, resetDeriveMemo, resultToDTO, skewAcceptor, type BlockFrame, type FloorPlanDTO, type FloorPlanModelDTO, type PtM, type SkewBend } from '@/host';
import { modelClosureIssues, rectifyModel, type SkewedVariantLike } from '@/host/model';

type Fx = { input: Record<string, unknown>; frame: BlockFrame; skew: SkewBend[] };
const fx = (p: string): Fx => JSON.parse(readFileSync(fileURLToPath(new URL(`../fixtures/${p}`, import.meta.url)), 'utf8'));
const dist = (a: PtM, b: PtM): number => Math.hypot(a.x - b.x, a.y - b.y);
const mid = (o: { a: PtM; b: PtM }): PtM => ({ x: (o.a.x + o.b.x) / 2, y: (o.a.y + o.b.y) / 2 });

function plan(file: string): { rect: FloorPlanDTO; placed: FloorPlanDTO } {
  const f = fx(file);
  resetDeriveMemo();
  const accept = skewAcceptor(f.frame, f.skew);
  const res = generate({ ...f.input, pipeline: 'v2' } as never, { caches: newCaches(), ...(accept ? { accept } : {}) } as never);
  const raw = resultToDTO(res, IDENTITY_FRAME, { buildingId: '', blockIndex: 0, attribution: null, maxVariants: 3 });
  return { rect: placeDTO<FloorPlanDTO>(raw, f.frame), placed: placeDTO<FloorPlanDTO>(raw, f.frame, f.skew) };
}
const at = (md: FloorPlanModelDTO, wallId: string, t: number): PtM => {
  const w = md.walls.find((x) => x.id === wallId)!;
  const l = Math.hypot(w.b[0] - w.a[0], w.b[1] - w.a[1]) || 1;
  return modelToBuilding(md.frame, [w.a[0] + ((w.b[0] - w.a[0]) * t) / l, w.a[1] + ((w.b[1] - w.a[1]) * t) / l]);
};

describe('Bauteilmodell im Gebäuderahmen in Stufe 1 und 2 (Dok. 53 E5)', () => {
  for (const [file, stage] of [['leipziger1/leipziger1-b0.skew.json', 1], ['mickten/mickten-b0-k6.skew.json', 2]] as const) {
    it(`${file}: Stufe ${stage} – Wände, Türen, Fenster und Möbel des Modells liegen auf dem zurückgedrehten Plan`, () => {
      const { rect, placed } = plan(file);
      expect(placed.variants.length).toBeGreaterThan(0);
      const bad: string[] = [];
      let checked = 0;
      placed.variants.forEach((v, i) => {
        if (v.skewStage !== stage) return;
        checked++;
        const md = v.model![0]!;
        const before = rect.variants.find((x) => x.key === v.key)!.model![0]!;
        expect(md.skew?.rectified, `#${i}`).toBe(false);
        expect(md.skew?.stage).toBe(stage);
        expect(md.frame).toEqual({ o: { x: 0, y: 0 }, ox: { x: 100, y: 0 }, oy: { x: 0, y: 100 } });
        // nichts geht verloren (Möbel dürfen entfallen, wenn sie nach dem Rückdrehen nicht mehr gezeichnet sind)
        expect(md.walls.length).toBe(before.walls.length);
        expect(md.doors.length).toBe(before.doors.length);
        expect(md.windows.length).toBe(before.windows.length);
        expect(md.rooms.length).toBe(before.rooms.length);
        // Dok. 56 G3: das Modell ist geschlossen (jeder Wohnungsraum in einer eigenen Fläche, keine Wandlücke über 1 cm)
        for (const x of modelClosureIssues(md, before)) bad.push(`#${i} ${x}`);
        // jede Wand des Modells (mit Stärke) ist eine Wand des zurückgedrehten Plans
        for (const w of md.walls) {
          if (!(w.thickness > 0)) continue;
          const a = { x: w.a[0], y: w.a[1] }, b = { x: w.b[0], y: w.b[1] };
          if (!v.walls.some((x) => (dist(x.a, a) < 0.002 && dist(x.b, b) < 0.002) || (dist(x.a, b) < 0.002 && dist(x.b, a) < 0.002))) bad.push(`#${i} Wand ${w.id} nicht im Plan`);
        }
        // Türen und Fenster: Lage auf der Wand = Mitte einer Öffnung des Plans; innerhalb der Wand
        for (const [kind, list, openings] of [['Tür', md.doors, v.doors], ['Fenster', md.windows, v.windows]] as const) {
          for (const o of list) {
            const c = at(md, o.wallId, o.t);
            const near = Math.min(...openings.map((x) => dist(mid(x), c)));
            if (near > 0.03) bad.push(`#${i} ${kind} ${o.id}: ${near.toFixed(3)} m neben der Öffnung im Plan`);
            const w = md.walls.find((x) => x.id === o.wallId)!;
            const l = Math.hypot(w.b[0] - w.a[0], w.b[1] - w.a[1]);
            if (o.t - o.width / 2 < -0.02 || o.t + o.width / 2 > l + 0.02) bad.push(`#${i} ${kind} ${o.id}: außerhalb der Wand (t ${o.t}, Länge ${l.toFixed(2)})`);
          }
        }
        // Möbel: Richtung der Länge = Richtung einer Kante der gezeichneten Fläche (modulo 90°)
        for (const fu of md.furniture) {
          const poly = v.drawing!.find((d) => d.s === 'furniture' && d.e === fu.id && d.k === 'poly' && d.p.length === 4);
          if (!poly) continue;
          const dirD = ((((Math.atan2(poly.p[1]!.y - poly.p[0]!.y, poly.p[1]!.x - poly.p[0]!.x) * 180) / Math.PI) % 90) + 90) % 90;
          const dirM = ((fu.rotation % 90) + 90) % 90;
          const dev = Math.min(Math.abs(dirD - dirM), 90 - Math.abs(dirD - dirM));
          if (dev > 0.5) bad.push(`#${i} Möbel ${fu.id} ${fu.type}: Drehung ${fu.rotation}° weicht ${dev.toFixed(1)}° von der Zeichnung ab`);
        }
        // Räume: der Punkt im Raum liegt in einem Raum- oder Erschließungspolygon des Plans
        const rings = [...v.units.flatMap((u) => u.rooms.map((r) => r.polygon)), ...v.circulation.map((c) => c.polygon)];
        const inside = (q: PtM, ring: readonly PtM[]): boolean => {
          let c = false;
          for (let a = 0, b = ring.length - 1; a < ring.length; b = a++) {
            const p0 = ring[a]!, p1 = ring[b]!;
            if (p0.y > q.y !== p1.y > q.y && q.x < ((p1.x - p0.x) * (q.y - p0.y)) / (p1.y - p0.y) + p0.x) c = !c;
          }
          return c;
        };
        for (const r of md.rooms) if (!rings.some((ring) => inside({ x: r.at[0], y: r.at[1] }, ring))) bad.push(`#${i} Raum ${r.id} ${r.type}: Punkt außerhalb aller Räume`);
      });
      // Mickten seit 12.12.2026 im Bauteilmodell (Stufe 4): ohne keilförmige Wand nähme in Stufe 2 das WC den Keil auf (TRAPEZ)
      if (stage === 2 && !checked) expect(placed.variants.every((v) => v.skewStage === 4), placed.variants.map((v) => v.skewStage).join(',')).toBe(true);
      else expect(checked, `keine Variante in Stufe ${stage}: ${placed.variants.map((v) => v.skewStage).join(',')}`).toBeGreaterThan(0);
      expect(bad, bad.slice(0, 25).join('\n')).toEqual([]);
    }, 900_000);
  }

  it('rectifyModel: ohne eindeutige Zuordnung (Wandzahl ändert sich, Wand fehlt) bleibt das Modell, wie es ist', () => {
    const md: FloorPlanModelDTO = {
      frame: { o: { x: 0, y: 0 }, ox: { x: 100, y: 0 }, oy: { x: 0, y: 100 } },
      walls: [{ id: 'w1', a: [0, 0], b: [4, 0], thickness: 0.2, kind: 'innen', tragend: false }],
      doors: [{ id: 'd1', wallId: 'w1', t: 2, width: 1.01, height: 2.135, clearWidth: 0.935, clearHeight: 2.06, hinge: 'a', swing: 'in', swingInto: null, kind: 'innen', rooms: [null, null] }],
      windows: [], furniture: [], balconies: [], rooms: [],
    };
    const wall = { a: { x: 0, y: 0 }, b: { x: 4, y: 0 } };
    const door = { a: { x: 1.5, y: 0 }, b: { x: 2.5, y: 0 } };
    const v = (walls: typeof wall[], doors: typeof door[]): SkewedVariantLike => ({ walls, doors, windows: [], drawing: [], units: [], circulation: [] });
    // Wand um 90° gedreht und verschoben, Tür 0,3 m längs der Wand verschoben
    const moved = rectifyModel(md, v([wall], [door]), v([{ a: { x: 10, y: 0 }, b: { x: 10, y: 4 } }], [{ a: { x: 10, y: 1.8 }, b: { x: 10, y: 2.8 } }]))!;
    expect(moved.walls[0]!.a).toEqual([10, 0]);
    expect(moved.walls[0]!.b).toEqual([10, 4]);
    expect(moved.doors[0]!.t).toBeCloseTo(2.3, 3);
    // geteilte Wand (Stufe 3) bzw. Wand nicht im Plan: keine Überführung
    expect(rectifyModel(md, v([wall], [door]), v([wall, wall], [door]))).toBeNull();
    expect(rectifyModel(md, v([{ a: { x: 0, y: 1 }, b: { x: 4, y: 1 } }], [door]), v([wall], [door]))).toBeNull();
  });
});
