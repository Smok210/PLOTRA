/**
 * Tiefe je Schenkel (Nutzer 14.11.2026) Ende zu Ende: Blockrand 72 × 58 m mit 14 m tiefem Süd- und Ostschenkel und 12 m tiefem Nord-
 * und Westschenkel aus der Engine (createDetailedBuilding) wird wie vom Server geplant (blocksOfBuilding → blockToGenInputs → generate
 * mit skewAcceptor → placeDTO). Rechtwinklig: jeder Abschnitt bekommt einen regelkonformen Grundriss. 84°/96°: die beiden Ecken
 * zwischen verschieden tiefen Schenkeln (schief, rektifiziert mit zwei Tiefen) ebenso.
 */
import { describe, expect, it } from 'vitest';
// @ts-ignore – Workspace-Paket ohne Typ-Abhängigkeit in diesem Paket
import { createDetailedBuilding } from '@plotra/engine';
import { blockToGenInputs, blocksOfBuilding, generate, newCaches, resultToDTO, placeDTO, IDENTITY_FRAME, skewAcceptor } from '@/host';

const rad = (d: number) => (d * Math.PI) / 180;
function ring(deg: number): any {
  const e = { x: 58 * Math.cos(rad(deg)), y: 58 * Math.sin(rad(deg)) };
  const points = [{ x: 0, y: 0 }, { x: 72, y: 0 }, { x: 72 + e.x, y: e.y }, { x: e.x, y: e.y }, { x: 0, y: 0 }];
  const r = createDetailedBuilding({
    footprint: { type: 'polyline', points, width: 12, widths: [14, 14, 12, 12], alignment: 'center' },
    transformation: { position: { x: 0, y: 0 }, rotation: 0 },
    buildingSpecification: {
      targetUnitDistribution: { targetDistribution: [{ name: 'Studio', percentage: 10 }, { name: '1-bed', percentage: 30 }, { name: '2-bed', percentage: 40 }, { name: '3-bed', percentage: 20 }] },
      startIsGable: false, endIsGable: false, numberOfFloors: 5, firstFloorHeight: 4, floorHeight: 3, isClosed: true,
    },
  });
  return r.plotraObjects[0];
}

/** wie der Server: je Teilstück generieren, nur sicher zurückdrehbare Kandidaten, erste Variante muss konform sein */
function planConform(blk: any, ki: number): { ok: boolean; why: string } {
  const g = blockToGenInputs(blk, { state: 'SN', effort: 'normal' });
  if (!g.ok) return { ok: false, why: g.reason_de };
  for (const p of g.parts) {
    const accept = skewAcceptor(p.frame, p.skew);
    const res = generate(p.input, { caches: newCaches(), ...(accept ? { accept } : {}) } as any);
    const dto = placeDTO(resultToDTO(res, IDENTITY_FRAME, { buildingId: 'b', blockIndex: ki, attribution: null, maxVariants: 1 }), p.frame, p.skew);
    const v = dto.variants[0];
    if (!v) return { ok: false, why: `B${ki}: ${(dto as any).notice_de}` };
    if (!v.conform) return { ok: false, why: `B${ki}: nicht konform` };
  }
  return { ok: true, why: '' };
}

describe('Tiefe je Schenkel: Blockrand mit zwei Tiefen', () => {
  it('rechtwinklig: alle zwölf Abschnitte konform', () => {
    const b = ring(90);
    const geoms = blocksOfBuilding(b);
    expect(geoms).toHaveLength(12);
    expect(geoms.filter((g) => g.widths && g.widths.length === 2 && g.widths[0] !== g.widths[1])).toHaveLength(2);
    const bad = geoms.map((g, i) => planConform(g, i)).filter((r) => !r.ok).map((r) => r.why);
    expect(bad).toEqual([]);
  }, 1_200_000);

  it('84°/96°: die Ecken zwischen verschieden tiefen Schenkeln werden rektifiziert und konform geplant', () => {
    const b = ring(84);
    const geoms = blocksOfBuilding(b);
    const mixed = geoms.map((g, i) => ({ g, i })).filter(({ g }) => g.widths && g.widths.length === 2 && g.widths[0] !== g.widths[1]);
    expect(mixed).toHaveLength(2);
    for (const { g } of mixed) {
      const r = blockToGenInputs(g, { state: 'SN' });
      expect(r.ok && r.skewed).toBe(true);
    }
    const bad = mixed.map(({ g, i }) => planConform(g, i)).filter((r) => !r.ok).map((r) => r.why);
    expect(bad).toEqual([]);
  }, 1_200_000);
});
