/**
 * Hotel/Wohnheim im Winkel (Nutzer 15.12.2026): beide Flügel sind ein Gebäude – der Mittelflur läuft durch, jeder Kern öffnet
 * auf einen Flur, jedes Zimmer ist erreichbar. Stumpfe Ecke (≈ 114°): Gehrung mit durchgehendem Flur; rechter Winkel aus dem
 * Raumprogramm: Stoß mit Querflur durch das Zimmerband des durchlaufenden Flügels.
 */
import { describe, expect, it } from 'vitest';
import polygonClipping from 'polygon-clipping';
import { generateOnParcel, regenerateBuilding } from '../src/generate.js';
import { DEFAULT_UNIT_DISTRIBUTION } from '../src/index.js';
import { lodgingBlockLayouts, lodgingCorridorQuads } from '../src/lodgingRooms.js';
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

function check(buildings: { id: string; detailing: { meshDatas: never } }[], floor: number) {
  const corridors: { key: string; ring: V[] }[] = [];
  let joints = 0;
  for (const b of buildings)
    for (const [bi, L] of lodgingBlockLayouts(b.detailing.meshDatas, floor, undefined, undefined, buildings.filter((o) => o !== b).flatMap((o) => lodgingCorridorQuads(o.detailing.meshDatas, floor).map((quad) => ({ quad, draw: b.id < o.id }))))) {
      // keine Außenwand quer zum Flur an der Fuge: Kantenmitte eines Flurs, hinter der der Flur des anderen Hauses liegt
      const others = buildings.filter((o) => o !== b).flatMap((o) => lodgingCorridorQuads(o.detailing.meshDatas, floor));
      for (const c of L.rooms.filter((r) => r.kind === 'corridor'))
        for (let k = 0; k < c.ring.length; k++) {
          const a = c.ring[k]!, e = c.ring[(k + 1) % c.ring.length]!, L2 = Math.hypot(e.x - a.x, e.y - a.y);
          if (L2 < 1) continue;
          const m = { x: (a.x + e.x) / 2, y: (a.y + e.y) / 2 }, n = { x: (e.y - a.y) / L2, y: -(e.x - a.x) / L2 };
          const o = [1, -1].map((sg) => ({ x: m.x + n.x * 0.35 * sg, y: m.y + n.y * 0.35 * sg })).find((q) => !pointInRing(q, c.ring))!;
          if (!others.some((q) => pointInRing(o, q))) continue;
          expect(L.walls.some((w) => w.kind === 'aussen' && segDist(m, w.a, w.b) < 0.3), `${b.id}:${bi} Außenwand quer zum Flur an der Fuge`).toBe(false);
          joints++;
        }
      expect(unreachableRooms(L), `${b.id}:${bi} Zimmer ohne Zugang`).toEqual([]);
      const corr = L.rooms.filter((r) => r.kind === 'corridor');
      for (const d of L.doors.filter((d) => d.kind === 'treppenhaus'))
        expect(Math.min(...corr.map((c) => ringDist(d.into, c.ring))), `${b.id}:${bi} Kerntür ohne Flur`).toBeLessThan(0.3);
      for (let i = 0; i < L.rooms.length; i++)
        for (let j = i + 1; j < L.rooms.length; j++) {
          const o = area(polygonClipping.intersection([L.rooms[i]!.ring.map((q) => [q.x, q.y])] as never, [L.rooms[j]!.ring.map((q) => [q.x, q.y])] as never) as never);
          expect(o, `${b.id}:${bi} ${L.rooms[i]!.kind}/${L.rooms[j]!.kind} überlappen`).toBeLessThan(0.2);
        }
      for (const c of corr) corridors.push({ key: `${b.id}:${bi}`, ring: c.ring });
    }
  // Fuge zwischen den Häusern: Flur an Flur, keine Außenwand quer zum Flur
  expect(joints, 'Flur stößt an den Flur des anderen Hauses').toBeGreaterThanOrEqual(1);
  // Flure der Flügel berühren sich: ein durchgehender Flur über die Fuge
  const keys = [...new Set(corridors.map((c) => c.key))];
  expect(keys.length).toBeGreaterThanOrEqual(2);
  const linked = new Set([keys[0]!]);
  for (let grow = true; grow; ) {
    grow = false;
    for (const k of keys)
      if (!linked.has(k) && corridors.some((a) => a.key === k && corridors.some((b) => linked.has(b.key) && (a.ring.some((p) => ringDist(p, b.ring) < 0.25) || b.ring.some((p) => ringDist(p, a.ring) < 0.25))))) {
        linked.add(k);
        grow = true;
      }
  }
  if (linked.size < keys.length) for (const k of keys) for (const k2 of keys) if (k < k2) console.log('DIST', k, k2, Math.min(...corridors.filter((a) => a.key === k).flatMap((a) => corridors.filter((b) => b.key === k2).flatMap((b) => [...a.ring.map((p) => ringDist(p, b.ring)), ...b.ring.map((p) => ringDist(p, a.ring))]))).toFixed(2));
  expect([...linked].sort(), 'Flure aller Flügel verbunden').toEqual([...keys].sort());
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
    expect(bs.length).toBe(2);
    // Gehrung: beide Flügel enden schräg an der Fuge (kein Stoß, keine verdeckte Fassade)
    expect(bs.every((b) => !(b.footprint as { covered?: unknown[] }).covered?.length)).toBe(true);
    check(bs, 1);
  });

  it('rechter Winkel aus dem Raumprogramm: Querflur durch den durchlaufenden Flügel', () => {
    const p = confirmEdges(suggestEdges(parseProgramTable(HOTEL as never).program));
    const use = guessUse(p.rooms);
    const mm = programMassing({ ...p, nutzung: use });
    const zone = { id: 'z', type: 'zone', footprint: { type: 'polygon', polygon: [[0, 0], [90, 0], [90, 60], [0, 60]].map(([x, y]) => ({ x: x! - 45, y: y! - 30 })) }, transformation: { position: { x: 0, y: 0 }, rotation: 0 }, properties: { type: 'generative-zone', isLocked: false, isVisible: true } };
    const r = generateOnParcel({ generativeZone: zone as never, inputs: { use, groundFloorUse: 'apartments', targetNia: programSums(p).nuf, parkingSolution: [], plannedParking: false, ...mm.inputs } as never, seed: 5 });
    const bs = r.plotraObjects.filter((o: { type: string }) => o.type === 'building') as never as { id: string; footprint: { covered?: unknown[] }; detailing: { meshDatas: never } }[];
    expect(bs.length).toBe(2);
    expect(bs.some((b) => b.footprint.covered?.length)).toBe(true);
    check(bs, 1);
    // verdeckte Strecke: Nebenräume ohne Fenster (Lager, Wäsche, Technik), keiner über 35 m², kein Zimmer mit Fenster zum Nachbarhaus
    const dark = bs.flatMap((b) => [...lodgingBlockLayouts(b.detailing.meshDatas, 1).values()].flatMap((L) => L.rooms)).filter((r) => /^(Lager|Wäsche|Technik)$/.test(r.name ?? ''));
    expect(dark.length).toBeGreaterThanOrEqual(2);
    for (const r of dark) {
      expect(r.window).toBe(false);
      expect(r.area).toBeLessThanOrEqual(35);
    }
  });
});
