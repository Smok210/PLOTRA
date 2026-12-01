// Nutzermeldung 22.11. (Neustadt 848/a): (1) die Wand Wohnküche/Diele, deren Ende an der Ecke der Wohnungstrennwand sitzt, ließ sich
// nicht über die Ecke hinaus schieben (das Ende musste auf der Trennwand bleiben); (2) „Wand kürzen“ ließ 12,5 cm Spalt zur Trennwand
// – dahinter blieb eine Nische ohne Raum.
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { applyPlanOps, type PlanOp } from './planEdit';
import { wallChain, wallMoveRange } from './planWall';
import { wallTrimRange } from './planGraphOps';
import { snapWallTrim } from './planDrawBind';
import type { FpVariant } from './floorPlanDto';

const load = (n: string) => JSON.parse(readFileSync(new URL(`./__fixtures__/${n}.json`, import.meta.url), 'utf8')) as { base: FpVariant; ops: PlanOp[] };

describe('Innenwand an der Ecke einer Wohnungstrennwand', () => {
  const fx = load('planEdit-848a-block5-ecke');
  const res = applyPlanOps(fx.base, fx.ops);
  const part = res.parts![0]!;
  it('w16 (Wohnküche/Diele) darf über die Ecke in die Diele wandern', () => {
    const [lo] = wallMoveRange(part, wallChain(part, 'w16', { line: true })!);
    expect(lo).toBeLessThan(-1);
  });
  it('verschoben: neues Innenwandstück von der Ecke, die Trennwand bleibt, nichts übersprungen', () => {
    const w7 = part.walls.find((w) => w.id === 'w7')!;
    const out = applyPlanOps(fx.base, [...fx.ops, { op: 'wall.move', id: 'w16', delta: -0.5, line: true }]);
    expect(out.skipped).toBe(0);
    const p = out.parts![0]!;
    expect(p.walls.find((w) => w.id === 'w7')).toMatchObject({ kind: 'trenn', a: w7.a, b: w7.b });
    const stub = p.walls.find((w) => w.id === 'w16.e')!;
    expect(stub).toMatchObject({ kind: 'innen', a: [3.875, 5.85] });
    expect(Math.hypot(stub.b[0] - stub.a[0], stub.b[1] - stub.a[1])).toBeCloseTo(0.5, 3);
  });
});

describe('Wand kürzen: kein Spalt unter der Mindestlichte', () => {
  const fx = load('planEdit-848a-diele-flur');
  const res = applyPlanOps(fx.base, fx.ops.slice(0, 1));
  const part = res.parts![0]!;
  const range = wallTrimRange(part, 'w22', 'b')!;
  const drag = (len: number) => snapWallTrim({ wallId: 'w22', end: 'b', range }, [range.keep[0] + range.dir[0] * len, range.keep[1] + range.dir[1] * len], { kinds: new Set(['grid']), scale: 0.001 } as never).len;
  it('12,5 cm Spalt (wie Schritt 2 des Nutzers) rastet wieder an der Wand ein', () => {
    expect(drag(range.len - 0.25)).toBeCloseTo(range.len, 3);
  });
  it('ein größerer Rest unter der Lichte springt auf 60 cm Lichte', () => {
    expect(drag(range.len - 0.5)).toBeCloseTo(range.len - 0.725, 3);
  });
  it('mit genug Abstand bleibt die Länge', () => {
    expect(drag(range.len - 1)).toBeCloseTo(range.len - 1, 3);
  });
  it('die gespeicherte Operation rechnet unverändert', () => {
    expect(applyPlanOps(fx.base, fx.ops.slice(0, 2)).skipped).toBe(0);
  });
});
