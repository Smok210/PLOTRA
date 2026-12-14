// Nutzermeldung 22.11. (Neustadt, Flurstück 848/a, Haus 1, Wohnung 1): Diele und Flur sind in der Variante ein Polygon, im Modell zwei
// Räume mit offener Grenze (w49, nur eine Seite benannt). Folgen: Wände um die Diele ließen sich nicht löschen, Flur, Bad, Abstellraum
// und Schlafen galten als „von der Wohnungstür aus nicht erreichbar“. Fixture: Ausgangsfassung und gespeicherte Operationen.
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { applyPlanOps, checkPlanEdit, reachableRooms, type PlanOp } from './planEdit';
import { parseFpModel, type FpVariant } from './floorPlanDto';
import { mergeSharedRooms } from '@plotra/planedit/planSharedRooms';
import { fixture } from './__fixtures__/fixture';

const fx = JSON.parse(readFileSync(new URL('./__fixtures__/planEdit-848a-diele-flur.json', import.meta.url), 'utf8')) as { base: FpVariant; ops: PlanOp[] };
const area = (p: readonly { x: number; y: number }[]): number => Math.abs(p.reduce((s, a, i) => { const b = p[(i + 1) % p.length]!; return s + a.x * b.y - b.x * a.y; }, 0)) / 2;
const areas = (v: FpVariant): string[] => v.units[0]!.rooms.map((r) => `${r.label}=${area(r.polygon).toFixed(2)}`);

describe('Räume mit gemeinsamem Polygon (planSharedRooms.ts)', () => {
  it('Diele und Flur werden ein Raum, die offene Grenze eine Naht; alle Räume erreichbar', () => {
    const parts = JSON.parse(JSON.stringify(parseFpModel(fx.base))) as NonNullable<ReturnType<typeof parseFpModel>>;
    // bis 14.12.2026: Flur abgeschnitten (w49 nur einseitig benannt); seitdem trägt parseFpModel die zweite Seite aus der Geometrie nach
    expect(parts[0]!.walls.find((w) => w.id === 'w49')).toMatchObject({ roomLeft: 'r3', roomRight: 'r5' });
    expect(reachableRooms(parts[0]!)?.has('r5')).toBe(true);
    const alias = mergeSharedRooms(parts, fx.base.units);
    expect(alias.get('r5')).toBe('r3');
    expect(parts[0]!.rooms.some((r) => r.id === 'r5')).toBe(false);
    expect(parts[0]!.walls.find((w) => w.id === 'w49~naht')).toMatchObject({ roomLeft: 'r3', roomRight: 'r3' });
    const reached = reachableRooms(parts[0]!)!;
    expect(parts[0]!.rooms.filter((r) => r.unitId && !reached.has(r.id))).toEqual([]);
  });
  it('gespeicherte Bearbeitung rechnet unverändert: nichts übersprungen, Flächen wie vorher, kein Befund „nicht erreichbar“', () => {
    const res = applyPlanOps(fx.base, fx.ops);
    expect(res.skipped).toBe(0);
    expect(areas(res.variant)).toEqual(['Bad=4.39', 'Diele=9.55', 'Wohnen/Kochen/Essen=33.20', 'Schlafen=16.64', 'Zimmer=13.67', 'Zimmer=18.11']);
    expect(checkPlanEdit(res, fx.ops).filter((x) => x.code === 'RAUM-ZUGANG')).toEqual([]);
  });
  it('die Wände um Diele und Nische lassen sich löschen (vorher mismatch/absorb)', () => {
    for (const id of ['w15', 'w18', 'w21', 'w22', 'w29']) {
      const res = applyPlanOps(fx.base, [...fx.ops, { op: 'wall.remove', id }]);
      expect(res.skipped, id).toBe(0);
      const sum = res.variant.units[0]!.rooms.reduce((s, r) => s + area(r.polygon), 0);
      expect(sum, id).toBeGreaterThan(95.5);
      expect(sum, id).toBeLessThan(95.9);
    }
  });
  // Fuzz nach dem Merge der Kernwände (22.11.): an w43 stößt oben nur die Naht Diele/Flur an – sie darf dem verschobenen Einzelstück
  // keinen Halt geben (T-Stoß auf der Naht öffnete die Diele zur Wohnküche, Grund topology)
  it('Gebäudefuge: Einzelstück neben einer Naht verschieben wird nicht übersprungen', () => {
    const b = fixture('planModel-g3-block3-gebaeudefuge');
    expect(applyPlanOps(b, [{ op: 'wall.move', id: 'w43', delta: 0.25 }]).skipped).toBe(0);
    expect(applyPlanOps(b, [{ op: 'wall.draw', id: 'ndy7dt8w', a: [18.5421, 12.625], b: [21.5367, 14.5623], door: false } as PlanOp, { op: 'wall.move', id: 'w43', delta: 0.25 }]).skipped).toBe(0);
  });
});
