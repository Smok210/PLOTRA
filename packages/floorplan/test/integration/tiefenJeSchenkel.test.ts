/**
 * Tiefe je Schenkel (Nutzer 14.11.2026) Ende zu Ende: Blockrand 72 × 58 m mit 14 m tiefem Süd- und Ostschenkel und 12 m tiefem Nord-
 * und Westschenkel aus der Engine (createDetailedBuilding) wird wie vom Server geplant (blocksOfBuilding → blockToGenInputs → generate
 * mit skewAcceptor → placeDTO) – mit den Rückfallebenen des Servers in dessen Reihenfolge (planServer). Rechtwinklig und 84°/96°
 * (die beiden Ecken zwischen verschieden tiefen Schenkeln schief, rektifiziert mit zwei Tiefen): jeder Abschnitt des Rings bekommt
 * einen regelkonformen Grundriss. Ring 80 × 62 m mit vier verschiedenen Ecken (Süd 14, Ost 13, Nord 12, West 13 m) bei 96°/84°
 * ebenso.
 */
import { describe, expect, it } from 'vitest';
// @ts-ignore – Workspace-Paket ohne Typ-Abhängigkeit in diesem Paket
import { createDetailedBuilding } from '@plotra/engine';
import { blockToGenInputs, blocksOfBuilding, generate, newCaches, resultToDTO, placeDTO, IDENTITY_FRAME, skewAcceptor } from '@/host';

const rad = (d: number) => (d * Math.PI) / 180;
function ring(deg: number, lx = 72, ly = 58, width = 12, widths = [14, 14, 12, 12]): any {
  const e = { x: ly * Math.cos(rad(deg)), y: ly * Math.sin(rad(deg)) };
  const points = [{ x: 0, y: 0 }, { x: lx, y: 0 }, { x: lx + e.x, y: e.y }, { x: e.x, y: e.y }, { x: 0, y: 0 }];
  const r = createDetailedBuilding({
    footprint: { type: 'polyline', points, width, widths, alignment: 'center' },
    transformation: { position: { x: 0, y: 0 }, rotation: 0 },
    buildingSpecification: {
      targetUnitDistribution: { targetDistribution: [{ name: 'Studio', percentage: 10 }, { name: '1-bed', percentage: 30 }, { name: '2-bed', percentage: 40 }, { name: '3-bed', percentage: 20 }] },
      startIsGable: false, endIsGable: false, numberOfFloors: 5, firstFloorHeight: 4, floorHeight: 3, isClosed: true,
    },
  });
  return r.plotraObjects[0];
}

/** ein Planungslauf wie im Server: je Teilstück generieren, nur sicher zurückdrehbare Kandidaten */
function planOnce(blk: any, ki: number, split: boolean): { delivered: boolean; conform: boolean; why: string } {
  const g = blockToGenInputs(blk, { state: 'SN', effort: 'normal', ...(split ? { splitCorners: 'all' as const } : {}) });
  if (!g.ok) return { delivered: false, conform: false, why: g.reason_de };
  let conform = true;
  for (const p of g.parts) {
    const accept = skewAcceptor(p.frame, p.skew);
    const res = generate(p.input, { caches: newCaches(), ...(accept ? { accept } : {}) } as any);
    const dto = placeDTO(resultToDTO(res, IDENTITY_FRAME, { buildingId: 'b', blockIndex: ki, attribution: null, maxVariants: 5 }), p.frame, p.skew);
    const v = dto.variants[0];
    if (!v) return { delivered: false, conform: false, why: String((dto as any).notice_de ?? '') };
    if (!v.conform) conform = false;
  }
  return { delivered: true, conform, why: conform ? '' : 'nicht konform' };
}

/**
 * Rückfallebenen wie im Server (apps/api/src/lib/floorplans.ts): erst die gewählte Teilung; nur wenn sie gar keine Variante
 * liefert, die Ersatzteilungen der Engine der Reihe nach (teilung.alt, alt.alt …, höchstens drei); liefert auch die letzte keine und ist es keine SKEW-UNSAFE-Meldung, eine Ecke an
 * den Knicken geteilt. Verlangt wird, dass die ausgelieferte erste Variante konform ist.
 */
function planServer(blk: any, ki: number): { ok: boolean; why: string } {
  let geom = blk;
  let r = planOnce(geom, ki, false);
  for (let n = 0; n < 3 && !r.delivered && geom.teilung?.alt; n++) {
    geom = { ...geom, teilung: geom.teilung.alt };
    r = planOnce(geom, ki, false);
  }
  if (!r.delivered && !r.why.startsWith('SKEW-UNSAFE') && geom.centerline.length >= 3) r = planOnce(geom, ki, true);
  return { ok: r.delivered && r.conform, why: r.delivered && r.conform ? '' : `B${ki}: ${r.why}` };
}

describe('Tiefe je Schenkel: Blockrand mit zwei Tiefen', () => {
  it('rechtwinklig: alle zwölf Abschnitte konform', () => {
    const b = ring(90);
    const geoms = blocksOfBuilding(b);
    expect(geoms).toHaveLength(12);
    expect(geoms.filter((g) => g.widths && g.widths.length === 2 && g.widths[0] !== g.widths[1])).toHaveLength(2);
    const bad = geoms.map((g, i) => planServer(g, i)).filter((r) => !r.ok).map((r) => r.why);
    expect(bad).toEqual([]);
  }, 1_200_000);

  it('84°/96°: die Ecken zwischen verschieden tiefen Schenkeln werden rektifiziert; der ganze Ring wird konform geplant', () => {
    const b = ring(84);
    const geoms = blocksOfBuilding(b);
    const mixed = geoms.map((g, i) => ({ g, i })).filter(({ g }) => g.widths && g.widths.length === 2 && g.widths[0] !== g.widths[1]);
    expect(mixed).toHaveLength(2);
    for (const { g } of mixed) {
      const r = blockToGenInputs(g, { state: 'SN' });
      expect(r.ok && r.skewed).toBe(true);
    }
    const bad = geoms.map((g, i) => planServer(g, i)).filter((r) => !r.ok).map((r) => r.why);
    expect(bad).toEqual([]);
  }, 1_800_000);

  it('Ring 80 × 62 m mit Süd 14, Ost 13, Nord 12, West 13 m bei 96°/84°: alle Abschnitte konform (mit Ersatzteilung wie der Server)', () => {
    const b = ring(96, 80, 62, 13, [14, 13, 12, 13]);
    const geoms = blocksOfBuilding(b);
    expect(geoms).toHaveLength(14);
    expect(geoms.filter((g) => g.widths && g.widths.length === 2 && g.widths[0] !== g.widths[1])).toHaveLength(4);
    const bad = geoms.map((g, i) => planServer(g, i)).filter((r) => !r.ok).map((r) => r.why);
    expect(bad).toEqual([]);
  }, 1_800_000);
});
