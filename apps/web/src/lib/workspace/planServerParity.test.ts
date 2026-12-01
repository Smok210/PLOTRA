// Gleichlauf Browser ↔ Server (Dok. 57 E4): für jede Fixture in __fixtures__ ergibt das Nachrechnen auf dem Server (packages/planedit
// aus dist, gespeicherte Ausgangsfassung als kanonisches JSON, zusammengefasste Operationen) dasselbe wie der Editor im Browser.
// Die Zufallsfolgen prüft planFuzz.test.ts (am Ende jeder Folge derselbe Vergleich).

import { describe, expect, it } from 'vitest';
import { readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { fixture } from './__fixtures__/fixture';
import { loadServer, parityDiff } from './__fixtures__/serverParity';
import { furnitureBack, type PlanOp } from './planEdit';
import { isEditableWall } from './planWall';
import type { FpVariant } from './floorPlanDto';

const server = await loadServer();
const NAMES = readdirSync(fileURLToPath(new URL('./__fixtures__/', import.meta.url))).filter((f) => /^planModel-.*\.json$/.test(f)).map((f) => f.replace(/\.json$/, ''));

/** einfache, je Fixture abgeleitete Folge: Raum umbenennen, Möbel verschieben/entfernen, Innenwand verschieben, Wand quer durch einen Raum */
function genericOps(v: FpVariant): PlanOp[] {
  const part = (v.model as import('./floorPlanDto').FpModel[])[0]!;
  const ops: PlanOp[] = [];
  const room = part.rooms.find((r) => r.unitId && r.type === 'WOHNEN') ?? part.rooms.find((r) => r.unitId);
  if (room) ops.push({ op: 'room.set', id: room.id, label: 'Arbeiten', type: 'ZIMMER' });
  const f = part.furniture.find((x) => x.refWallId && (x.group === undefined || x.group === x.id) && furnitureBack(part, x));
  if (f) ops.push({ op: 'furniture.move', id: f.id, t: f.t + 0.2, offset: f.offset, rotation: f.rotation, refWallId: f.refWallId });
  const w = part.walls.find((x) => x.kind === 'innen' && isEditableWall(x));
  if (w) ops.push({ op: 'wall.move', id: w.id, delta: 0.1 });
  const big = part.rooms.filter((r) => r.unitId && r.areaM2 > 12).sort((a, b) => b.areaM2 - a.areaM2)[0];
  // frei stehende Wand im größten Raum (beide Enden frei; der Wandgraph nimmt sie an, wo der Plan ihn trägt)
  if (big) ops.push({ op: 'wall.draw', id: 'nwp1', a: [big.at[0] + 0.3, big.at[1] - 1.2], b: [big.at[0] + 0.3, big.at[1] + 1.2] });
  const g = part.furniture.find((x) => x.id !== f?.id && (x.group === undefined || x.group === x.id));
  if (g) ops.push({ op: 'furniture.remove', id: g.id });
  return ops;
}

describe('Server rechnet wie der Browser (alle Fixtures)', () => {
  it('Fixtures vorhanden, Server-Weg aus dist', () => {
    expect(NAMES.length).toBeGreaterThanOrEqual(9);
    expect(server.from).toBe('dist');
  });
  for (const name of NAMES) {
    it(`${name}: Ausgangsfassung, jede Teilfolge und die ganze Folge`, () => {
      const base = fixture(name);
      expect(parityDiff(server.mod, base, []).diff).toBeNull();
      const ops = genericOps(base);
      // die Folge greift (sonst prüfte der Vergleich nur die Ausgangsfassung)
      if (ops.length) expect(server.mod.replayPlanEdit(base, ops).skipped, `${name} ${JSON.stringify(ops)}`).toBeLessThan(ops.length);
      for (let k = 1; k <= ops.length; k++) expect(parityDiff(server.mod, base, ops.slice(0, k)).diff, `${name} ${JSON.stringify(ops.slice(0, k))}`).toBeNull();
    }, 60_000);
  }
  it('Folgen aus den Fuzz-Regressionen (18.11.)', () => {
    const seqs: [string, PlanOp[]][] = [
      ['planModel-zeile-neustadt', [{ op: 'wall.move', id: 'w33', delta: -1.5 }]],
      ['planModel-gerade', [{ op: 'wall.move', id: 'w30', delta: -0.15 }]],
      ['planModel-zeile-haus2', [{ op: 'wall.remove', id: 'w26' }, { op: 'wall.remove', id: 'w27' }, { op: 'wall.move', id: 'w29', delta: -0.25 }]],
      ['planModel-zeile-haus2', [{ op: 'wall.add', id: 'nwgcpu8l', roomId: 'r19', p: [31.2644, 3.2999], angle: 0.003, door: true }, { op: 'wall.move', id: 'w52', delta: -0.25 }]],
      ['planModel-stufe4', [{ op: 'wall.move', id: 'w21', delta: 0.2831 }, { op: 'wall.move', id: 'w21', delta: -1.1875 }, { op: 'wall.move', id: 'w21', delta: 1.2375 }]],
      ['planModel-gerade', [{ op: 'wall.move', id: 'w35', delta: 0.267 }, { op: 'wall.remove', id: 'w34' }]]
    ];
    for (const [name, ops] of seqs) expect(parityDiff(server.mod, fixture(name), ops).diff, `${name} ${JSON.stringify(ops)}`).toBeNull();
  });
  it('Fensteroperationen aus Altplänen (0,25-m-Raster, Lagen außerhalb des Achsrasters) rechnet der Server unverändert nach', () => {
    const ops: PlanOp[] = [
      { op: 'window.resize', id: 'f3', width: 1.25, t: 4.945 },
      { op: 'window.move', id: 'f3', t: 5 },
      { op: 'window.resize', id: 'f2', width: 1.5 },
      { op: 'window.move', id: 'f6', t: 7.1 },
      { op: 'window.add', id: 'nf1', wallId: 'w1', t: 13.3, width: 0.75 }
    ];
    const base = fixture('planModel-zeile-neustadt');
    const res = server.mod.replayPlanEdit(base, ops);
    expect(res.skipped).toBe(0);
    for (let k = 1; k <= ops.length; k++) expect(parityDiff(server.mod, base, ops.slice(0, k)).diff, JSON.stringify(ops.slice(0, k))).toBeNull();
  });
});
