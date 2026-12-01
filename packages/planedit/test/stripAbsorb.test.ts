// Flurstreifen aufnehmen (Nutzer 29.11.2026, Staging Neustadt Haus 1, Abschnitt 2): Wohnungstür vom Stichflur an die untere
// Treppenhauswand verlegt, danach die Wand der Wohnküche auf die Treppenhauswand gezogen – die Wohnküche reicht bis ans Treppenhaus,
// der Flur behält eine Querwand mit Tür.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { applyPlanOps, type FpVariant, type PlanOp } from '../src/index.js';
import { stripAbsorbPlan, type StripAbsorbPlan } from '../src/planStripAbsorb.js';
import { wallChain, wallMoveRange } from '../src/planWall.js';
import { faceAt, graphAndFaces } from '../src/planGraph/faces.js';

const V = JSON.parse(readFileSync(new URL('../../../apps/web/src/lib/workspace/__fixtures__/planModel-neustadt-stichflur.json', import.meta.url), 'utf8')) as FpVariant;
/** Bearbeitung auf Staging: Flurwand verschoben, Wohnungstür auf die Treppenhauswand w8 */
const PRIOR: PlanOp[] = [{ op: 'wall.move', id: 'w16', delta: 0.8879, line: true }, { op: 'door.rehost', id: 'd8', wallId: 'w8', t: 0.894 }];
let n = 0;
const newId = (seed: string): string => `t${(n++).toString(36)}${seed.length}`;

const roomAt = (ops: readonly PlanOp[], p: [number, number]) => {
  const res = applyPlanOps(V, ops);
  const part = res.parts!.find((x) => x.rooms.some((r) => r.unitId === 'u2'))!;
  const { faces } = graphAndFaces(part.walls as never);
  const f = faceAt(faces, p as never)!;
  return { room: part.rooms.find((r) => r.unitId && faceAt(faces, r.at as never) === f)!, area: f.area, part, res };
};

describe('stripAbsorbPlan', () => {
  it('Wand der Wohnküche bis an die Treppenhauswand: Querwand mit Tür, Flurwand fort, Wohnküche über die ganze Tiefe', () => {
    const before = roomAt(PRIOR, [15.725, 9.95]);
    expect(before.room.type).toBe('WOHNKUECHE');
    // nach links (Richtung Treppenhaus, x kleiner) bis auf die Kernwand: Achsabstand 1,75 m
    const c = wallChain(before.part, 'w29', { line: true })!;
    // Richtung Treppenhaus = −x, längs der Normalen der Wand
    const r = stripAbsorbPlan(V, PRIOR, 'w29', -1.7 * c.n[0], newId) as StripAbsorbPlan;
    expect('ops' in r, JSON.stringify(r)).toBe(true);
    expect(r.ops.map((o) => o.op)).toEqual(['wall.draw', 'wall.remove']);
    const draw = r.ops[0] as Extract<PlanOp, { op: 'wall.draw' }>;
    expect(draw.door).toBe(true);
    // Querwand in der Flucht der Wand Wohnküche | Schlafen (y = 7,1) von der Kernwand (x = 11,875) bis zur Raumseite (x = 13,625)
    expect([draw.a, draw.b]).toEqual([[11.875, 7.1], [13.625, 7.1]]);
    const after = roomAt([...PRIOR, ...r.ops], [15.725, 9.95]);
    expect(after.res.skipped).toBe(0);
    expect(after.room.type).toBe('WOHNKUECHE');
    expect(after.area).toBeGreaterThan(before.area + 9);
    // die Wohnküche reicht bis an die Treppenhauswand
    expect(roomAt([...PRIOR, ...r.ops], [12.4, 10]).room.id).toBe(after.room.id);
    // der verbleibende Flur erschließt sie über die neue Tür
    const doorId = `${draw.id}.d`;
    const d = after.part.doors.find((x) => x.id === doorId)!;
    expect(d).toBeTruthy();
    expect(new Set(d.rooms)).toEqual(new Set([after.room.id, roomAt([...PRIOR, ...r.ops], [12.875, 4.725]).room.id]));
    // die bisherige Tür Flur → Wohnküche entfällt mit ihrer Wand
    expect(after.part.doors.some((x) => x.id === 'd10')).toBe(false);
  });

  it('nur bis kurz vor die Treppenhauswand gezogen: noch keine Absicht', () => {
    const part = applyPlanOps(V, PRIOR).parts![0]!;
    const c = wallChain(part, 'w29', { line: true })!;
    const [lo, hi] = wallMoveRange(part, c);
    const toCore = -c.n[0] > 0 ? hi : lo;
    const r = stripAbsorbPlan(V, PRIOR, 'w29', toCore, newId);
    expect('reason' in r && r.reason).toBe('nostrip');
  });

  it('Wohnungstür noch am Streifen (auf der Treppenhauswand neben der Wohnküche): abgelehnt mit Grund', () => {
    // Ausgangsfassung: die Wohnungstür sitzt noch auf der Kernwand w13 am Stichflur
    const prior: PlanOp[] = [PRIOR[0]!];
    expect(applyPlanOps(V, prior).skipped).toBe(0);
    const c = wallChain(applyPlanOps(V, prior).parts![0]!, 'w29', { line: true })!;
    const r = stripAbsorbPlan(V, prior, 'w29', -1.7 * c.n[0], newId);
    expect('reason' in r && r.reason).toBe('entrance');
  });
});
