import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { applyTeilungVolumes, moveTeilungBoundaries, type Teilung } from '../src/index.js';
import { bottomTriangles, boundaryRings } from '../src/basement.js';
import type { Building, DetailedDetailing } from '../src/types.js';

// Neustadt 848/a (App-Testvorlage): Abschnitte mit schiefen Ecken
const fixture = JSON.parse(readFileSync(new URL('../../../apps/web/src/lib/workspace/__fixtures__/neustadt-848a-eg-ug.json', import.meta.url), 'utf8')) as { objects: Building[] };
const house = (id: string) => fixture.objects.find((o) => o.id.startsWith(id))!;
const area = (r: [number, number][]) => Math.abs(r.reduce((s, p, i) => { const q = r[(i + 1) % r.length]!; return s + p[0] * q[1] - q[0] * p[1]; }, 0) / 2);
/** Wohnungen eines Abschnitts im untersten Wohngeschoss: Umrissfläche und Wohnfläche je Wohnung */
function units(b: Building, k: number) {
  const ms = ((b.detailing as DetailedDetailing).meshDatas ?? []).filter((m) => m.properties.blockIndex === k && m.properties.type === 'apartment');
  const f0 = Math.min(...ms.map((m) => m.properties.floorIndex ?? 0));
  return ms.filter((m) => (m.properties.floorIndex ?? 0) === f0).map((m) => ({ rings: boundaryRings(bottomTriangles(m.mesh.positions, m.mesh.indices)), nia: m.properties.netInternalArea }));
}
function move(b: Building, k: number, edge: [string, string], offset: number): Building {
  const t = (b.detailing as DetailedDetailing).blocks[k]!.teilung as Teilung;
  const [fa, fb] = edge.map((id) => t.fields.find((f) => f.id === id)!);
  // gemeinsame Kante der beiden Felder: erste Kachelkante von fa, die auf einer Kante von fb liegt
  let seg: { a: { x: number; y: number }; b: { x: number; y: number } } | null = null;
  for (const r of fa!.rects) for (let i = 0; i < r.length && !seg; i++) {
    const a = r[i]!, c = r[(i + 1) % r.length]!;
    if (fb!.rects.some((q) => q.some((p) => Math.hypot(p.x - a.x, p.y - a.y) < 0.05 || Math.hypot(p.x - c.x, p.y - c.y) < 0.05) && q.some((p, j) => { const n = q[(j + 1) % q.length]!; return Math.hypot(p.x - c.x, p.y - c.y) < 0.05 && Math.hypot(n.x - a.x, n.y - a.y) < 0.05; }))) seg = { a, b: c };
  }
  const r = moveTeilungBoundaries(t, [{ ...seg!, offset }], { minWidth: 1.5, tol: 0.35 });
  expect(r.moved.length).toBeGreaterThan(0);
  const blocks = (b.detailing as DetailedDetailing).blocks.map((x, i) => (i === k ? { ...x, teilung: r.teilung } : x));
  return applyTeilungVolumes({ ...b, detailing: { ...(b.detailing as DetailedDetailing), blocks } } as Building, k);
}

describe('Wohnungsformen beim Bearbeiten der Teilung', () => {
  it('schiefe Ecke: unbeteiligte Wohnung behält Form und Fläche, die Summe bleibt', () => {
    const b0 = house('5f46ce61');
    const before = units(b0, 1);
    const after = units(move(b0, 1, ['f0', 'f1'], 1), 1);
    expect(after.length).toBe(before.length);
    // f2 (dritte Wohnung) unverändert
    const sig = (u: { rings: [number, number][][] }) => u.rings.map((r) => r.map((p) => p.map((v) => v.toFixed(2)).join(',')).sort().join(' ')).join('|');
    expect(after.map(sig)).toContain(sig(before[2]!));
    const sum = (us: typeof before) => us.reduce((s, u) => s + u.rings.reduce((t, r) => t + area(r), 0), 0);
    expect(Math.abs(sum(after) - sum(before))).toBeLessThan(0.5);
    const nia = (us: typeof before) => us.reduce((s, u) => s + u.nia, 0);
    expect(Math.abs(nia(after) - nia(before))).toBeLessThan(0.5);
  });
});
