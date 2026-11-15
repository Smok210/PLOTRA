/**
 * Tiefe je Schenkel (Nutzer 14.11.2026) Ende zu Ende: Blockrand 72 × 58 m mit 14 m tiefem Süd- und Ostschenkel und 12 m tiefem Nord-
 * und Westschenkel aus der Engine (createDetailedBuilding) wird wie vom Server geplant (blocksOfBuilding → blockToGenInputs → generate
 * mit skewAcceptor → placeDTO) – mit den Rückfallebenen des Servers in dessen Reihenfolge (serverChain.ts). Rechtwinklig und 84°/96°
 * (die beiden Ecken zwischen verschieden tiefen Schenkeln schief, rektifiziert mit zwei Tiefen): jeder Abschnitt des Rings bekommt
 * einen regelkonformen Grundriss. Ring 80 × 62 m mit vier verschiedenen Ecken (Süd 14, Ost 13, Nord 12, West 13 m) bei 96°/84°
 * ebenso. Leipziger 1 (Blockrand, kurze Seite zwischen zwei Ecken, Tiefen 13/12/13/12 m): die 84°-Ecke 13/12 m bekommt einen
 * Grundriss (Prüfbefund 15.11.2026: ohne Ersatzteilung und ohne Reserve-Rückfall blieb sie leer).
 */
import { describe, expect, it } from 'vitest';
// @ts-ignore – Workspace-Paket ohne Typ-Abhängigkeit in diesem Paket
import { createDetailedBuilding, regenerateBuilding } from '@plotra/engine';
import { blockToGenInputs, blocksOfBuilding } from '@/host';
import { planServerChain } from './serverChain';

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
    // blockPlanConfig: Standardwerte der Engine
  } as any);
  return r.plotraObjects[0];
}

/** Rückfallkette wie im Server (serverChain.ts); verlangt wird eine konforme erste Variante des ausgelieferten Plans */
function planServer(blk: any, ki: number): { ok: boolean; why: string } {
  const r = planServerChain(blk, ki);
  return { ok: r.conform, why: r.conform ? '' : `B${ki}: ${r.plan ? 'nicht konform' : r.runs.map((x) => `${x.stage}: ${x.notice.slice(0, 120)}`).join(' | ')}` };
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

  it('Leipziger 1 mit 13/12/13/12 m: die spitze Ecke 84° mit 13/12 m (kurze Seite zwischen zwei Ecken) bekommt einen konformen Grundriss', () => {
    // Abschnitte wie im Projekt gespeichert (Mittellinien, Typologie, Geschosse); die Tiefen je Seite gesetzt, die Engine schneidet neu zu
    const blocks = [
      { centerline: [{ x: 13.776, y: -22.446 }, { x: 0.455, y: -31.956 }, { x: -5.183, y: -22.105 }], typologyId: 'AF3_c_corner', numberOfFloors: 5 },
      { centerline: [{ x: 13.776, y: -22.446 }, { x: 27.097, y: -12.937 }, { x: 20.479, y: -3.716 }], typologyId: 'AF3_cm_corner', numberOfFloors: 5 },
      { centerline: [{ x: 20.479, y: -3.716 }, { x: 10.986, y: 9.51 }], typologyId: 'AF2_a', numberOfFloors: 5 },
      { centerline: [{ x: 10.986, y: 9.51 }, { x: 1.493, y: 22.735 }], typologyId: 'AF2_a', numberOfFloors: 4 },
      { centerline: [{ x: 1.493, y: 22.735 }, { x: -5.125, y: 31.956 }, { x: -15.28, y: 24.667 }], typologyId: 'AF3_c_corner', numberOfFloors: 4 },
      { centerline: [{ x: -15.28, y: 24.667 }, { x: -27.096, y: 16.186 }, { x: -21.459, y: 6.335 }], typologyId: 'AF3_cm_corner', numberOfFloors: 4 },
      { centerline: [{ x: -21.459, y: 6.335 }, { x: -13.321, y: -7.885 }], typologyId: 'AF2_a', numberOfFloors: 4 },
      { centerline: [{ x: -13.321, y: -7.885 }, { x: -5.183, y: -22.105 }], typologyId: 'AF2_a', numberOfFloors: 4 },
    ];
    const old = {
      id: 'leipziger-1', type: 'building',
      footprint: { type: 'polyline', points: [{ x: 0.455, y: -31.956 }, { x: 27.097, y: -12.937 }, { x: -5.125, y: 31.956 }, { x: -27.096, y: 16.186 }, { x: 0.455, y: -31.956 }], width: 13, widths: [13, 12, 13, 12], alignment: 'center' },
      detailing: { type: 'detailed', facadeAlignment: 'left', blocks: blocks.map((x) => ({ ...x, firstFloorHeight: 4, floorHeight: 3.2 })) },
      transformation: { position: { x: 0, y: 0, z: 0 }, rotation: 0 },
      targets: { targetUnitDistribution: { targetDistribution: [{ name: 'Studio', percentage: 0 }, { name: '1-bed', percentage: 40 }, { name: '2-bed', percentage: 40 }, { name: '3-bed', percentage: 20 }] } },
      properties: {},
    };
    const b: any = regenerateBuilding({ building: old as any, options: { targetUnitDistribution: old.targets.targetUnitDistribution }, seed: 1 }).plotraObjects[0];
    const geoms = blocksOfBuilding(b);
    // die Ecke mit spitzem Gelenk (Reserve auf die Raummaße, skewRoomMinScale) – im Projekt Abschnitt B5 an der Nordwestecke
    const acute = geoms.map((g, i) => ({ g, i })).filter(({ g }) => g.centerline.length === 3 && g.widths?.join('|') === '13|12' && (blockToGenInputs(g, { state: 'SN' }) as { reserved?: boolean }).reserved);
    expect(acute).toHaveLength(1);
    const { g, i } = acute[0]!;
    const r = planServerChain(g, i);
    expect(r.conform, r.runs.map((x) => `${x.stage}: ${x.delivered ? 'ok' : x.notice.slice(0, 120)}`).join(' | ')).toBe(true);
  }, 1_200_000);
});
