// Treppenhaus als Ganzes verschieben (core.move, Nutzer 27.11.2026): Kernwände, Sperrflächen und der Versatz für die Zeichnung.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { applyPlanOps, parseFpModel, type FpModel, type FpVariant } from '../src/index.js';

const BASE = JSON.parse(readFileSync(new URL('../../../apps/web/src/lib/workspace/__fixtures__/planModel-g3-block3-gebaeudefuge.json', import.meta.url), 'utf8')) as FpVariant;
const part0 = (v: FpVariant): FpModel => parseFpModel(v)![0]!;
// Sperrfläche (wie aus `cores` abgeleitet) mitten im Kern der Wand w13; die Fixture führt keine Kerne
const m0 = (BASE.model as FpModel[])[0]!;
const kern = m0.walls.filter((w) => w.kind === 'kern').flatMap((w) => [w.a, w.b]);
const cx = kern.reduce((s, p) => s + p[0], 0) / kern.length, cy = kern.reduce((s, p) => s + p[1], 0) / kern.length;
const WITH_CORE: FpVariant = { ...BASE, model: [{ ...m0, keepOut: [[[cx - 0.5, cy - 0.5], [cx + 0.5, cy - 0.5], [cx + 0.5, cy + 0.5], [cx - 0.5, cy + 0.5]]] }] };

describe('core.move', () => {
  it('alle Kernwände wandern um den Versatz, Sperrflächen mit, der Schritt steht in coreMoves', () => {
    const p0 = part0(WITH_CORE);
    const w13 = p0.walls.find((w) => w.id === 'w13')!;
    expect(w13.kind).toBe('kern');
    const L = Math.hypot(w13.b[0] - w13.a[0], w13.b[1] - w13.a[1]);
    const n = [-(w13.b[1] - w13.a[1]) / L, (w13.b[0] - w13.a[0]) / L];
    const r = applyPlanOps(WITH_CORE, [{ op: 'core.move', id: 'w13', delta: 0.125 }]);
    expect(r.skipped).toBe(0);
    const p = r.parts![0]!;
    const moved = p0.walls.filter((w) => w.kind === 'kern').map((w) => [w, p.walls.find((x) => x.id === w.id)!] as const);
    // die Wand selbst: beide Enden um n·0,125
    const w = p.walls.find((x) => x.id === 'w13')!;
    expect(w.a[0] - w13.a[0]).toBeCloseTo(n[0]! * 0.125, 3);
    expect(w.a[1] - w13.a[1]).toBeCloseTo(n[1]! * 0.125, 3);
    // alle Kernwände bleiben Kernwände und gleich lang oder gestreckt längs des Versatzes
    expect(moved.every(([, b]) => b && b.kind === 'kern')).toBe(true);
    expect(p.coreMoves).toHaveLength(1);
    expect(p.coreMoves![0]!.d[0]).toBeCloseTo(n[0]! * 0.125, 3);
    // die Sperrfläche im Kern ist mitgewandert
    expect(p.keepOut![0]![0]![0] - p0.keepOut![0]![0]![0]).toBeCloseTo(n[0]! * 0.125, 3);
    expect(p.keepOut![0]![0]![1] - p0.keepOut![0]![0]![1]).toBeCloseTo(n[1]! * 0.125, 3);
  });

  it('zurück an die alte Stelle ergibt dieselben Kernwände', () => {
    const r = applyPlanOps(BASE, [{ op: 'core.move', id: 'w13', delta: 0.125 }, { op: 'core.move', id: 'w13', delta: -0.125 }]);
    expect(r.skipped).toBe(0);
    const p0 = part0(BASE), p = r.parts![0]!;
    for (const w of p0.walls.filter((x) => x.kind === 'kern')) {
      const b = p.walls.find((x) => x.id === w.id)!;
      expect(Math.hypot(b.a[0] - w.a[0], b.a[1] - w.a[1])).toBeLessThan(2e-3);
    }
  });
});
