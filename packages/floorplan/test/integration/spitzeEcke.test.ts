/**
 * Spitze L-Ecken (21.11.2026, Mickten Flurstück 323/5): die Zone ist ein Dreieck mit Straßen im Westen und Süden, die Straßenecke hat
 * 77°. Mit L-Ecken ab 70° (5af9361) entstand dort ein L, dessen Ecke keinen Grundriss bekam – der Host teilte Knicke über 12° neben
 * 90° in zwei gerade Stücke (Laubengang-Eckabschnitt: A-16, feste Kerne an zwei Armen), und das Spänner-Eckmodul war rechtwinklig
 * gerechnet um je 1,7 m zu kurz (Eckteilung fiel auf die alte Teilung mit einer 2-Zi in 35 m² zurück). Seitdem: Rückdrehen bis 21°
 * (host/skew.ts MAX_SKEW_DEG), Schenkelzuschlag spitzer Spänner-Ecken (Engine segmentation.ts acuteLegExtra) und die Prüfung
 * „rechtwinklig genug“ der Eckteilung in der rektifizierten Fassung (Engine floorplan.ts layoutCorner).
 *
 * Ende zu Ende wie der Server (generateOnParcel → blocksOfBuilding → Rückfallkette serverChain.ts): der Eckabschnitt des L wird
 * schief rektifiziert (nicht geteilt) und bekommt einen regelkonformen Grundriss – Mickten mit und ohne Laubengang, dazu eine
 * Dreieckszone mit 70°-Ecke (Grenze von layout.ts canJoin).
 */
import { describe, expect, it } from 'vitest';
// @ts-ignore – Workspace-Paket ohne Typ-Abhängigkeit in diesem Paket
import { generateOnParcel } from '@plotra/engine';
import { blockToGenInputs, blocksOfBuilding } from '@/host';
import { planServerChain } from './serverChain';

type V = { x: number; y: number };
const zone = (polygon: V[], rotation: number, position: V, halfWidths: number[]): any => ({
  id: 'spitz',
  type: 'zone',
  footprint: { type: 'polygon', polygon },
  transformation: { position, rotation },
  properties: { isLocked: true, isVisible: true, type: 'generative-zone', name: 'Generative zone 1', streetHalfWidths: halfWidths },
});
const ONLY_L = { pointHouseBuildings: false, slabBuildings: false, lShapedBuildings: true, uShapedBuildings: false, oShapedBuildings: false };
const BASE = { targetFloorAreaRatio: 1.6, averageNumberOfFloorsMin: 5, averageNumberOfFloorsMax: 7, maxHeight: 100 };

const MICKTEN: V[] = [{ x: -27.107, y: 34.319 }, { x: -37.224, y: -10.967 }, { x: -42.533, y: -34.319 }, { x: 42.533, y: -34.314 }, { x: 36.225, y: -27.237 }, { x: 16.581, y: -3.075 }, { x: -22.091, y: 29.995 }];
const micktenZone = () => zone(MICKTEN, 18.12, { x: -7.33, y: 10.835 }, [10.7, 20, 12.8, 0, 0, 0, 0]);
const SETBACK = { setbackRules: { enabled: true, factor: 0.4, minDepth: 3, exemptAngleDeg: 75, overlapSameBuilding: true } };

function triangleZone(deg: number): any {
  const a = (deg * Math.PI) / 180;
  const K = { x: -40, y: -34 };
  return zone([{ x: K.x + 62 * Math.cos(a), y: K.y + 62 * Math.sin(a) }, K, { x: K.x + 60, y: K.y }], 18.12, { x: 0, y: 0 }, [10.7, 12.8, 0]);
}

/** Innenwinkel an der Ecke einer Mittellinie mit drei Punkten (Grad) */
function cornerDeg(cl: V[]): number {
  const [a, k, b] = cl as [V, V, V];
  const u = { x: a.x - k.x, y: a.y - k.y };
  const w = { x: b.x - k.x, y: b.y - k.y };
  return (Math.acos((u.x * w.x + u.y * w.y) / (Math.hypot(u.x, u.y) * Math.hypot(w.x, w.y))) * 180) / Math.PI;
}

/** das L der Zone, sein Eckabschnitt und dessen Plan über die Rückfallkette des Servers */
function planCorner(z: any, inputs: Record<string, unknown>) {
  const r = generateOnParcel({ generativeZone: z, inputs: { ...BASE, ...ONLY_L, ...inputs }, plotraObjects: [], seed: 1 });
  const l: any = r.plotraObjects.find((o: any) => o.type === 'building' && o.footprint.points.length === 3);
  expect(l, 'L-Baukörper').toBeTruthy();
  const geoms = blocksOfBuilding(l);
  const ki = geoms.findIndex((g) => g.centerline.length === 3);
  expect(ki).toBeGreaterThanOrEqual(0);
  const g = geoms[ki]!;
  const deg = cornerDeg(g.centerline as V[]);
  const gi = blockToGenInputs(g, { state: 'SN' });
  const chain = planServerChain(g, ki);
  return { g, deg, gi, chain, why: chain.runs.map((x) => `${x.stage}: ${x.notice.slice(0, 140)}`).join(' | ') };
}

describe('spitze L-Ecken: Teilung und Grundriss', () => {
  it('Mickten, Spänner (13 m): Eckabschnitt an der 77°-Ecke rektifiziert, Felder in Planungsgröße, regelkonformer Grundriss', () => {
    const { g, deg, gi, chain, why } = planCorner(micktenZone(), { ...SETBACK, laubengang: false });
    expect(deg).toBeGreaterThan(75);
    expect(deg).toBeLessThan(79);
    expect(gi.ok && gi.skewed).toBe(true);
    // keine Rückfall-Teilung mit Zwergfeld (vorher 2-Zi in 35 m²)
    const area = (r: V[]) => Math.abs(r.reduce((s, p, i) => s + p.x * r[(i + 1) % r.length]!.y - r[(i + 1) % r.length]!.x * p.y, 0)) / 2;
    for (const f of g.teilung!.fields) if (f.unitType !== 'Studio') expect(f.rects.reduce((s, r) => s + area(r as V[]), 0), f.unitType).toBeGreaterThan(45);
    expect(chain.conform, why).toBe(true);
  }, 1_200_000);

  it('Mickten, Laubengang (10,5 m): Laubengang-Eckabschnitt als schiefer Stoß, regelkonformer Grundriss', () => {
    const { g, gi, chain, why } = planCorner(micktenZone(), { ...SETBACK, laubengang: true });
    expect(g.teilung?.access).toBe('laubengang');
    expect(gi.ok && gi.skewed && !gi.split).toBe(true);
    expect(chain.conform, why).toBe(true);
  }, 1_200_000);

  it('Dreieck mit 70°-Ecke, Spänner: Eckabschnitt rektifiziert und regelkonform geplant', () => {
    const { deg, gi, chain, why } = planCorner(triangleZone(70), { laubengang: false });
    expect(deg).toBeGreaterThan(69);
    expect(deg).toBeLessThan(72);
    expect(gi.ok && gi.skewed).toBe(true);
    expect(chain.conform, why).toBe(true);
  }, 1_200_000);
});
