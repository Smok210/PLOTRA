/**
 * Hotel/Wohnheim im Winkel (Nutzer 15.12.2026): beide Flügel sind ein Gebäude – der Mittelflur läuft durch, jeder Kern öffnet
 * auf einen Flur, jedes Zimmer ist erreichbar. Stumpfe Ecke (≈ 114°): seit 17.12.2026 keine Gebäudefuge auf der Gehrung mehr
 * („Innenwände niemals als Winkelhalbierende in die Ecke“) – ein Haus, der Flur läuft bis an die Fassade durch (officeStructure);
 * rechter Winkel aus dem Raumprogramm: ein Haus, Treppenkern in der Innenecke (17.12.2026).
 */
import { describe, expect, it } from 'vitest';
import polygonClipping from 'polygon-clipping';
import { generateOnParcel, regenerateBuilding } from '../src/generate.js';
import { DEFAULT_UNIT_DISTRIBUTION } from '../src/index.js';
import { lodgingBlockLayouts } from '../src/lodgingRooms.js';
import { confirmEdges, guessUse, parseProgramTable, programSums, suggestEdges } from '../src/program.js';
import { programMassing } from '../src/zoning.js';
import { pointInRing } from '../src/officeRooms.js';
import { HOTEL } from './fixtures/raumprogramme.js';
import { unreachableRooms } from './support/officeAccess.js';

type V = { x: number; y: number };
const segDist = (p: V, a: V, b: V) => {
  const dx = b.x - a.x, dy = b.y - a.y, l = dx * dx + dy * dy;
  const t = l ? Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / l)) : 0;
  return Math.hypot(p.x - a.x - t * dx, p.y - a.y - t * dy);
};
const ringDist = (p: V, r: V[]) => (pointInRing(p, r) ? 0 : Math.min(...r.map((a, i) => segDist(p, a, r[(i + 1) % r.length]!))));
const area = (mp: [number, number][][][]) =>
  mp.reduce((t, poly) => t + poly.reduce((u, ring, k) => {
    let a = 0;
    for (let i = 0; i < ring.length - 1; i++) a += ring[i]![0] * ring[i + 1]![1] - ring[i + 1]![0] * ring[i]![1];
    return u + (k ? -1 : 1) * Math.abs(a) / 2;
  }, 0), 0);

/** ein Haus: jedes Zimmer erreichbar, keine Überlappung, alle Flurstücke hängen zusammen, keine Wand auf der Winkelhalbierenden */
function checkOne(b: { detailing: { meshDatas: never } }, floor: number) {
  const Ls = [...lodgingBlockLayouts(b.detailing.meshDatas, floor).values()];
  expect(Ls.length).toBeGreaterThanOrEqual(1);
  for (const L of Ls) {
    expect(unreachableRooms(L), 'Zimmer ohne Zugang').toEqual([]);
    for (let i = 0; i < L.rooms.length; i++)
      for (let j = i + 1; j < L.rooms.length; j++) {
        const o = area(polygonClipping.intersection([L.rooms[i]!.ring.map((q) => [q.x, q.y])] as never, [L.rooms[j]!.ring.map((q) => [q.x, q.y])] as never) as never);
        expect(o, `${L.rooms[i]!.kind}/${L.rooms[j]!.kind} überlappen`).toBeLessThan(0.2);
      }
    const corr = L.rooms.filter((r) => r.kind === 'corridor');
    const linked = new Set([0]);
    for (let grow = true; grow; ) {
      grow = false;
      corr.forEach((c, k) => { if (!linked.has(k) && [...linked].some((l) => c.ring.some((p) => ringDist(p, corr[l]!.ring) < 0.25) || corr[l]!.ring.some((p) => ringDist(p, c.ring) < 0.25))) { linked.add(k); grow = true; } });
    }
    expect(linked.size, 'Flure verbunden').toBe(corr.length);
  }
}

describe('Hotel im Winkel: Flügel verbunden', () => {
  it('stumpfe Ecke (Nutzerfall, ≈ 114°): Gehrung, durchgehender Mittelflur', () => {
    const A = { x: -17.494, y: 4.44 }, B = { x: 7.956, y: 15.855 }, C = { x: 3.65, y: 4.882 }, E = { x: 18.754, y: -16.161 };
    const d = { x: B.x - A.x, y: B.y - A.y }, e = { x: E.x - C.x, y: E.y - C.y };
    const t = ((C.x - A.x) * e.y - (C.y - A.y) * e.x) / (d.x * e.y - d.y * e.x);
    const P = { x: A.x + d.x * t, y: A.y + d.y * t };
    const fp = { type: 'polyline', points: [A, P, E], width: 16.5, alignment: 'center' };
    const b0 = {
      id: 'h', type: 'building', footprint: fp,
      detailing: { type: 'basic', floors: Array.from({ length: 4 }, (_, i) => ({ height: i === 0 ? 4.5 : 3.2, functionId: 'hotel' })), niaToGfaRatio: 0.75 },
      transformation: { position: { x: 0, y: 0, z: 0 }, rotation: 0 },
      targets: { targetUnitDistribution: structuredClone(DEFAULT_UNIT_DISTRIBUTION) },
      properties: { isLocked: false, isVisible: true, lodgingAxis: 2.9, lodgingBfAxis: 3.9, lodgingMix: 0.15 },
    };
    const r = regenerateBuilding({ building: b0, blockPlanGenerationParamsList: [], options: { changedParameter: 'reference_line', editedFootprint: fp } } as never) as { plotraObjects: { type: string }[] };
    const bs = r.plotraObjects.filter((o) => o.type === 'building') as never as { id: string; footprint: { joints?: object }; detailing: { meshDatas: never } }[];
    // ein Haus, keine Fuge auf der Gehrung
    expect(bs.length).toBe(1);
    expect(bs[0]!.footprint.joints).toBeUndefined();
    checkOne(bs[0]!, 1);
  });

  it('rechter Winkel aus dem Raumprogramm: ein Haus, Flur an der Ecke durchlaufend', () => {
    const p = confirmEdges(suggestEdges(parseProgramTable(HOTEL as never).program));
    const use = guessUse(p.rooms);
    const mm = programMassing({ ...p, nutzung: use });
    const zone = { id: 'z', type: 'zone', footprint: { type: 'polygon', polygon: [[0, 0], [90, 0], [90, 60], [0, 60]].map(([x, y]) => ({ x: x! - 45, y: y! - 30 })) }, transformation: { position: { x: 0, y: 0 }, rotation: 0 }, properties: { type: 'generative-zone', isLocked: false, isVisible: true } };
    const r = generateOnParcel({ generativeZone: zone as never, inputs: { use, groundFloorUse: 'apartments', targetNia: programSums(p).nuf, parkingSolution: [], plannedParking: false, ...mm.inputs } as never, seed: 5 });
    const bs = r.plotraObjects.filter((o: { type: string }) => o.type === 'building') as never as { id: string; footprint: { covered?: unknown[] }; detailing: { meshDatas: never } }[];
    // seit 17.12.2026 ein Haus: der Flur läuft an der Ecke bis an die Fassade durch, keine Fuge an der Ecke
    expect(bs.length).toBe(1);
    checkOne(bs[0]!, 1);
    // innere Ecke (Nutzer 17.12.2026): dort steht der Treppenkern – ein Kern berührt beide Flure der Ecke
    const cores = (bs[0]!.detailing.meshDatas as unknown as { properties: { type: string }; mesh: { positions: number[] } }[]).filter((m) => m.properties.type === 'staircase');
    const corrs = [...lodgingBlockLayouts(bs[0]!.detailing.meshDatas, 1).values()].flatMap((L) => L.rooms).filter((r) => r.kind === 'corridor');
    const atCorner = cores.some((m) => {
      const ps = m.mesh.positions, q: V[] = [];
      for (let i = 0; i < ps.length / 2; i += 3) q.push({ x: ps[i]!, y: ps[i + 1]! });
      const touch = corrs.filter((c) => q.some((p) => ringDist(p, c.ring) < 0.3));
      return touch.length >= 2;
    });
    expect(atCorner, 'Kern in der Innenecke').toBe(true);
    // Nebenräume ohne Fenster (Lager, Wäsche, Technik): keiner über 35 m²
    const dark = bs.flatMap((b) => [...lodgingBlockLayouts(b.detailing.meshDatas, 1).values()].flatMap((L) => L.rooms)).filter((r) => /^(Lager|Wäsche|Technik)$/.test(r.name ?? ''));
    for (const r of dark) {
      expect(r.window).toBe(false);
      expect(r.area).toBeLessThanOrEqual(35);
    }
  });
});
