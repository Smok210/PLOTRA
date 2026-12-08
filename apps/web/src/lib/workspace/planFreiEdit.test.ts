// Freies Verzerren im Grundriss-Editor (Nutzer 28.11.2026): Treppenhaus- und Schachtwände an einem Ende ziehen (Sperrflächen bleiben
// frei), Knickpunkt einfügen und abknicken, mehrere Wände gemeinsam verschieben (nodes.move, Verbindungen bleiben), Wandstöße bei
// jedem Winkel sauber verschnitten (Gehrung an Knick und L-Ecke, keine Lücke am T-Stoß).
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { applyPlanOps, type PlanOp } from './planEdit';
import { parseFpModel, type FpVariant, type PtM } from './floorPlanDto';
import { graphNodes } from './planGraphOps';
import { graphFailure } from '../planGraph/reasons';
import { drawFromModel } from './planModelDraw';
import { describeOps } from './planOpLabels';
import { fpModelToBuilding } from './floorPlanDto';

const load = (name: string): FpVariant => JSON.parse(readFileSync(new URL(`./__fixtures__/${name}.json`, import.meta.url), 'utf8')) as FpVariant;
const rect = (x0: number, y0: number, x1: number, y1: number): PtM[] => [{ x: x0, y: y0 }, { x: x1, y: y0 }, { x: x1, y: y1 }, { x: x0, y: y1 }];
/** Staging 848a mit Treppenhaus (wie planKernwand.test.ts): Kernwände w5/w6 (y 5,85), w10 (x 9,625), w12 (x 14,75) */
const withCore = (): FpVariant => ({ ...load('planModel-staging-848a'), cores: [{ stair: rect(10, 0.475, 12.5, 4.2), landing: rect(9.75, 4.2, 14.625, 5.5), lift: rect(12.75, 0.475, 14.625, 2.6) }], shafts: [] });
const run = (v: FpVariant, ops: PlanOp[]) => {
  const r = applyPlanOps(v, ops);
  return { r, part: parseFpModel(r.variant)![0]!, why: r.skipped ? graphFailure() : null };
};
const wall = (p: ReturnType<typeof run>['part'], id: string) => p.walls.find((w) => w.id === id)!;

describe('Treppenhauswand an einem Ende verzerren', () => {
  it('Kernknoten sind frei (keine Sperre „Kern“), die Wand wird schräg', () => {
    const v = withCore();
    expect(graphNodes(parseFpModel(v)![0]!).some((n) => n.lock === 'fixed-core')).toBe(false);
    const { r, part } = run(v, [{ op: 'node.move', id: 'w6', p: [14.75, 5.85], to: [14.75, 6.1] }]);
    expect(r.skipped).toBe(0);
    const w6 = wall(part, 'w6');
    // linkes Ende bleibt, rechtes Ende 25 cm tiefer in die Wohnung: die Wand steht schräg
    expect(w6.a[1]).toBeCloseTo(5.85, 3);
    expect(w6.b[1]).toBeGreaterThan(6.0);
    // die anschließende Seitenwand des Kerns streckt sich mit
    expect(Math.max(wall(part, 'w12').a[1], wall(part, 'w12').b[1])).toBeGreaterThan(6.0);
  });
  it('in Treppenlauf, Podest oder Aufzug hinein: abgelehnt mit Grund', () => {
    const { r, why } = run(withCore(), [{ op: 'node.move', id: 'w6', p: [14.75, 5.85], to: [14.0, 5.2] }]);
    expect(r.skipped).toBe(1);
    expect(why?.code).toBe('keepout');
  });
});

describe('Knickpunkt einfügen und abknicken', () => {
  it('Kernwand teilen und den neuen Knoten ziehen: zwei Wandstücke mit verschiedener Richtung, Fläche geschlossen', () => {
    const v = withCore();
    const { r, part } = run(v, [{ op: 'wall.split', id: 'w5', t: 2 }, { op: 'node.move', id: 'w5.1', p: [11.625, 5.85], to: [11.625, 6.05] }]);
    expect(r.skipped).toBe(0);
    const a = wall(part, 'w5.1'), b = wall(part, 'w5.2');
    const dir = (w: typeof a) => Math.atan2(w.b[1] - w.a[1], w.b[0] - w.a[0]);
    expect(Math.abs(dir(a) - dir(b))).toBeGreaterThan(0.05);
    // die Teile treffen sich am Knick (Modellpunkte bis auf die Gehrungsverlängerung)
    expect(Math.hypot(a.b[0] - b.a[0], a.b[1] - b.a[1])).toBeLessThan(0.3);
  });
});

describe('Mehrere Wände gemeinsam verschieben (nodes.move)', () => {
  const pts: [number, number][] = [[9.625, 5.85], [12.125, 5.85], [14.75, 5.85]];
  it('Kernwandlinie samt Ecken um 20 cm: alle Knoten wandern gleich, die Seitenwände strecken sich, die Trennwand bleibt angeschlossen', () => {
    const { r, part } = run(withCore(), [{ op: 'nodes.move', id: 'nm1', pts, d: [0, 0.2] }]);
    expect(r.skipped).toBe(0);
    for (const id of ['w5', 'w6']) for (const p of [wall(part, id).a, wall(part, id).b]) expect(p[1]).toBeCloseTo(6.05, 3);
    expect(Math.max(wall(part, 'w10').a[1], wall(part, 'w10').b[1])).toBeCloseTo(6.05, 3);
    // die Trennwand w11 beginnt weiter am verschobenen Knoten
    expect(Math.min(wall(part, 'w11').a[1], wall(part, 'w11').b[1])).toBeCloseTo(6.05, 3);
  });
  it('quer in den Treppenlauf: abgelehnt (Sperrfläche), nichts ändert sich', () => {
    const { r, why } = run(withCore(), [{ op: 'nodes.move', id: 'nm1', pts, d: [0.3, 0] }]);
    expect(r.skipped).toBe(1);
    expect(why?.code).toBe('keepout');
  });
  it('Punkt ohne Knoten: abgelehnt', () => {
    expect(run(withCore(), [{ op: 'nodes.move', id: 'nm1', pts: [[3.3, 3.3]], d: [0, 0.2] }]).r.skipped).toBe(1);
  });
  it('Änderungsliste nennt den Schritt', () => {
    expect(describeOps(withCore(), [{ op: 'nodes.move', id: 'nm1', pts, d: [0, 0.2] }])[0]!.text.key).toBe('Moved {n} wall ends together');
  });
});

describe('Hochhauskern: verzerren und Verschnitt der Wandstöße', () => {
  const hh = () => load('planModel-hochhaus-punkthaus');
  it('Kernwand am Ende schräg ziehen und Seitenwand abknicken (echter Hochhausgrundriss)', () => {
    const { r } = run(hh(), [
      { op: 'node.move', id: 'w16', p: [15.875, 16.75], to: [15.875, 17.4] },
      { op: 'wall.split', id: 'w21', t: 4 },
      { op: 'node.move', id: 'w21.1', p: [5.75, 11.375], to: [5.2, 11.375] }
    ]);
    expect(r.skipped).toBe(0);
    const pm = drawFromModel(hh(), { parts: r.parts, touchedWalls: r.touchedWalls, removed: r.removed } as never)!;
    // Gehrung am Knick: die beiden Stücke teilen ihre beiden Ecken am Knick (auf 1 mm)
    const ring1 = pm.walls.filter((w) => w.id === 'w21.1').map((w) => w.ring), ring2 = pm.walls.filter((w) => w.id === 'w21.2').map((w) => w.ring);
    const shared = ring1.flat().filter((p) => ring2.flat().some((q) => Math.hypot(p.x - q.x, p.y - q.y) < 0.001));
    expect(shared.length).toBeGreaterThanOrEqual(2);
    // keine Spitze: jedes Stück reicht höchstens 3 Wandstärken über die Enden seiner Modellwand hinaus (bzw. quer über ihre Fläche)
    const part = r.parts![0]!;
    let checked = 0;
    for (const w of pm.walls) {
      const mw = part.walls.find((x) => x.id === w.id);
      if (!mw) continue;
      const A = fpModelToBuilding(part.frame, mw.a), Bp = fpModelToBuilding(part.frame, mw.b);
      const L = Math.hypot(Bp.x - A.x, Bp.y - A.y);
      const ex = (Bp.x - A.x) / L, ey = (Bp.y - A.y) / L;
      for (const q of w.ring) {
        const t = (q.x - A.x) * ex + (q.y - A.y) * ey, off = Math.abs(-(q.x - A.x) * ey + (q.y - A.y) * ex);
        expect(t, w.id).toBeGreaterThan(-3 * Math.max(0.25, mw.thickness));
        expect(t, w.id).toBeLessThan(L + 3 * Math.max(0.25, mw.thickness));
        expect(off, w.id).toBeLessThan(mw.thickness / 2 + 0.3);
      }
      checked++;
    }
    expect(checked).toBeGreaterThan(20);
  });
});
