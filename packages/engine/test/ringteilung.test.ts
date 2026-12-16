/**
 * Ringteilung (Dok. 124, 16.12.2026): Hotel-/Wohnheim-Vielecke mit Zentralkern als lückenlose Zerlegung statt zusammengesetzter Riegel
 * (Nutzer: „Lücken und Löcher an den Ecken … aus mehreren Riegeln zusammengebastelt“).
 */
import { describe, expect, it } from 'vitest';
import polygonClipping from 'polygon-clipping';
import { regenerateBuilding } from '../src/generate.js';
import { DEFAULT_UNIT_DISTRIBUTION } from '../src/index.js';
import { lodgingBlockLayouts } from '../src/lodgingRooms.js';
import { boxQuads } from '../src/officeRooms.js';

type P = { x: number; y: number };
const mm = (r: readonly P[]): [number, number][][] => [r.map((q) => [q.x, q.y] as [number, number])];
const area = (r: readonly P[]) => Math.abs(r.reduce((s, p, i) => { const q = r[(i + 1) % r.length]!; return s + p.x * q.y - q.x * p.y; }, 0)) / 2;
const ccw = (r: P[]) => (r.reduce((t, a, i) => { const b = r[(i + 1) % r.length]!; return t + a.x * b.y - b.x * a.y; }, 0) < 0 ? [...r].reverse() : r);
const FORMS: Record<string, P[]> = {
  'Fünfeck 454 m²': [{ x: 16.2, y: 4.1 }, { x: 5.7, y: 13 }, { x: -10.3, y: 9.5 }, { x: -8.1, y: -8.2 }, { x: 4.3, y: -13.1 }],
  'Fünfeck spitz 479 m²': [{"x":13,"y":-1.1},{"x":1.3,"y":10.5},{"x":-13.7,"y":12.4},{"x":-13.7,"y":-13.8},{"x":5.3,"y":-8.8}],
};
function building(poly: P[], use: string) {
  const p = ccw(poly);
  const b0 = { id: 'b', type: 'building', footprint: { type: 'polygon', polygon: p }, detailing: { type: 'basic', floors: Array.from({ length: 5 }, (_, i) => ({ height: i === 0 ? 4.5 : 3.0, functionId: use })), niaToGfaRatio: 0.75 }, transformation: { position: { x: 0, y: 0, z: 0 }, rotation: 0 }, targets: { targetUnitDistribution: structuredClone(DEFAULT_UNIT_DISTRIBUTION) }, properties: { isLocked: false, isVisible: true } };
  const r = regenerateBuilding({ building: b0, blockPlanGenerationParamsList: [], options: { changedParameter: 'reference_line', editedFootprint: { type: 'polygon', polygon: p } } } as never) as { plotraObjects: { detailing: { type: string; meshDatas: never[] } }[] };
  return r.plotraObjects.find((o) => o.detailing?.type === 'detailed')!;
}

describe('Ringteilung Vieleck mit Zentralkern', () => {
  for (const [name, poly] of Object.entries(FORMS))
    for (const use of ['hotel', 'student'] as const)
      it(`${name} ${use}`, () => {
        const b = building(poly, use);
        const lays = lodgingBlockLayouts(b.detailing.meshDatas, 2);
        // ein Grundriss für das ganze Geschoss, keine Befunde
        expect(lays.size).toBe(1);
        const L = [...lays.values()][0]!;
        expect(L.findings).toEqual([]);
        // keine Überdeckung von Räumen
        // (polygon-clipping scheitert gelegentlich an fast kollinearen Kanten: dann mit gerundeten Koordinaten)
        const inter = (A: readonly P[], B: readonly P[]) => {
          for (const k of [0, 1e3, 1e2]) {
            const rr = (r: readonly P[]): [number, number][][] => [r.map((q) => (k ? [Math.round(q.x * k) / k, Math.round(q.y * k) / k] : [q.x, q.y]) as [number, number])];
            try { return polygonClipping.intersection(rr(A), rr(B)); } catch { /* nächste Rundung */ }
          }
          throw new Error('Schnitt nicht berechenbar');
        };
        let ov = 0;
        for (let i = 0; i < L.rooms.length; i++)
          for (let j = i + 1; j < L.rooms.length; j++)
            for (const p of inter(L.rooms[i]!.ring, L.rooms[j]!.ring)) ov += area(p[0]!.slice(0, -1).map(([x, y]) => ({ x, y })));
        expect(ov).toBeLessThan(0.05);
        // lückenlos: Räume + Kern füllen den Umriss (konvexe Hülle der Räume = Fassade)
        const pts = L.rooms.flatMap((r) => r.ring).sort((p, q) => p.x - q.x || p.y - q.y);
        const half = (ps: P[]) => ps.reduce<P[]>((h, p) => { while (h.length >= 2 && (h[h.length - 1]!.x - h[h.length - 2]!.x) * (p.y - h[h.length - 2]!.y) - (h[h.length - 1]!.y - h[h.length - 2]!.y) * (p.x - h[h.length - 2]!.x) <= 0) h.pop(); h.push(p); return h; }, []);
        const hull0 = [...half(pts).slice(0, -1), ...half([...pts].reverse()).slice(0, -1)];
        // Punkte auf einer Fassadenkante (Rundung) sind keine Ecken
        const hull = hull0.filter((q, k) => { const a = hull0[(k + hull0.length - 1) % hull0.length]!, c = hull0[(k + 1) % hull0.length]!; return Math.abs((c.x - a.x) * (q.y - a.y) - (c.y - a.y) * (q.x - a.x)) / Math.hypot(c.x - a.x, c.y - a.y) > 0.01; });
        // Kern = konvexe Hülle der Treppenhaus-Körper im Zentralkern; ohne Überdeckung heißt Räume + Kern = Umriss: keine Lücke
        const coreP = (b.detailing.meshDatas as { properties: { type: string; floorIndex?: number; centralCore?: boolean }; mesh: { positions: number[] } }[]).filter((m) => m.properties.type === 'staircase' && m.properties.centralCore).flatMap((m) => boxQuads(m.mesh.positions).flat()).sort((p, q) => p.x - q.x || p.y - q.y);
        const coreHull = [...half(coreP).slice(0, -1), ...half([...coreP].reverse()).slice(0, -1)];
        const sum = L.rooms.reduce((t, r) => t + area(r.ring), 0);
        expect(Math.abs(sum + area(coreHull) - area(hull))).toBeLessThan(0.1);
        // Innenwände treffen rechtwinklig auf die Fassade, keine Wand läuft in eine Gebäudeecke (Nutzer 16.12.2026)
        const onF = (q: P) => hull.findIndex((a, k) => { const c = hull[(k + 1) % hull.length]!, e = { x: c.x - a.x, y: c.y - a.y }, Lh = Math.hypot(e.x, e.y); const t = ((q.x - a.x) * e.x + (q.y - a.y) * e.y) / (Lh * Lh); return t > -1e-3 && t < 1 + 1e-3 && Math.abs(e.x * (q.y - a.y) - e.y * (q.x - a.x)) / Lh < 0.01; });
        for (const r of L.rooms)
          r.ring.forEach((a, k) => {
            const c = r.ring[(k + 1) % r.ring.length]!, fa = onF(a), fc = onF(c);
            if ((fa < 0) === (fc < 0)) return;
            const q = fa >= 0 ? a : c, fi = fa >= 0 ? fa : fc, h0 = hull[fi]!, h1 = hull[(fi + 1) % hull.length]!;
            const isCorner = hull.some((h) => Math.hypot(h.x - q.x, h.y - q.y) < 0.01);
            expect(isCorner, 'Wand in die Gebäudeecke').toBe(false);
            const w = { x: c.x - a.x, y: c.y - a.y }, e = { x: h1.x - h0.x, y: h1.y - h0.y };
            expect(Math.abs(w.x * e.x + w.y * e.y) / (Math.hypot(w.x, w.y) * Math.hypot(e.x, e.y)), 'rechtwinklig zur Fassade').toBeLessThan(0.02);
          });
        // Kernzone (Nutzer 16.12.2026): kein Vorraum-Restfeld, Nebenräume mit Tür
        expect(L.rooms.some((r) => r.name === 'Vorraum'), 'kein Vorraum-Restfeld').toBe(false);
        for (const r of L.rooms.filter((x) => x.kind === 'storage')) {
          const onRing = (p: P) => r.ring.some((a, k) => { const c = r.ring[(k + 1) % r.ring.length]!, e = { x: c.x - a.x, y: c.y - a.y }, Le = Math.hypot(e.x, e.y); const t = ((p.x - a.x) * e.x + (p.y - a.y) * e.y) / (Le * Le); return t > 0 && t < 1 && Math.abs(e.x * (p.y - a.y) - e.y * (p.x - a.x)) / Le < 0.05; });
          expect(L.doors.some((d) => onRing(d.at)), `${r.name} mit Tür`).toBe(true);
          // kein Versprung zwischen Kern und Nebenraum: liegt ein Eckpunkt auf einer Kernkante, ist er eine Kernecke
          for (const q of r.ring) {
            const onCoreEdge = coreHull.some((a, k) => { const c = coreHull[(k + 1) % coreHull.length]!, e = { x: c.x - a.x, y: c.y - a.y }, Le = Math.hypot(e.x, e.y); const t = ((q.x - a.x) * e.x + (q.y - a.y) * e.y) / (Le * Le); return t > 0.01 && t < 0.99 && Math.abs(e.x * (q.y - a.y) - e.y * (q.x - a.x)) / Le < 0.02; });
            expect(onCoreEdge, `${r.name}: Versprung am Kern`).toBe(false);
          }
        }
        // Flur zusammenhängend, jedes Zimmer mit eigenem Bad
        const corr = L.rooms.filter((r) => r.kind === 'corridor');
        expect(polygonClipping.union(...corr.map((r) => mm(r.ring))).length, 'Flur zusammenhängend').toBe(1);
        const guests = L.rooms.filter((r) => r.kind === 'guest' || r.kind === 'student');
        expect(guests.length).toBeGreaterThanOrEqual(11);
        for (const g of guests) expect(L.rooms.some((r) => r.kind === 'bath' && r.unit === g.unit)).toBe(true);
      });
});
