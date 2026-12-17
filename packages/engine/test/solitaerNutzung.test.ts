/**
 * Solitär für Büro, Hotel und Wohnheim (Nutzer 15.12.2026: „Solitär nicht zwingend ein Vieleck. Auch ein großer Würfel mit Innenhof /
 * Lichthof kann ein Solitär sein“): die Bauform Solitär liefert bei diesen Nutzungen einen Würfel mit Lichthof mit Grundrissen der
 * Nutzung (Skelettbau bzw. Zimmermodule) – nicht das Wohn-Vieleck ohne Grundrisse. Wohnen bleibt beim Vieleck.
 */
import { describe, expect, it } from 'vitest';
import { generateOnParcel } from '../src/index.js';
import { lodgingBlockLayouts } from '../src/lodgingRooms.js';
import { officeBlockLayouts } from '../src/officeRooms.js';
import { lodgingFindings, officeFindings } from '../src/uses.js';
import { makeZone } from './helpers.js';

const Z = [{ x: -60, y: -45 }, { x: 60, y: -45 }, { x: 60, y: 45 }, { x: -60, y: 45 }];
const TY = ['pointHouseBuildings', 'slabBuildings', 'lShapedBuildings', 'uShapedBuildings', 'oShapedBuildings'];
const gen = (use: string) =>
  generateOnParcel({ generativeZone: makeZone(Z), inputs: { targetFloorAreaRatio: 1.6, averageNumberOfFloorsMin: 4, averageNumberOfFloorsMax: 6, maxHeight: 100, use, ...Object.fromEntries(TY.map((t) => [t, false])), solitaireBuildings: true, autoTypology: false }, plotraObjects: [], seed: 3 } as never) as unknown as { plotraObjects: any[]; messages: { message: string }[] };

describe('Solitär mit Lichthof (Büro, Hotel, Wohnheim)', () => {
  for (const use of ['office', 'hotel', 'student'])
    it(use, () => {
      const r = gen(use);
      const bs = r.plotraObjects.filter((o) => o.type === 'building');
      expect(bs.length).toBe(1);
      const b = bs[0];
      expect(b.detailing.type).toBe('detailed');
      expect(r.messages.some((m) => /cube with a light court/.test(m.message))).toBe(true);
      // Hof: Geschossfläche deutlich kleiner als das umschreibende Rechteck (Würfel mit Lichthof, nicht voll)
      const pts = b.detailing.meshDatas.filter((m: any) => m.properties.type === 'GFA' && m.properties.floorIndex === 1).flatMap((m: any) => { const p = m.mesh.positions; const o = []; for (let i = 0; i < p.length; i += 3) o.push({ x: p[i], y: p[i + 1] }); return o; });
      const bx = Math.max(...pts.map((p: any) => p.x)) - Math.min(...pts.map((p: any) => p.x)), by = Math.max(...pts.map((p: any) => p.y)) - Math.min(...pts.map((p: any) => p.y));
      const gfa1 = b.detailing.meshDatas.filter((m: any) => m.properties.type === 'GFA' && m.properties.floorIndex === 1).reduce((s2: number, m: any) => s2 + (m.properties.grossFloorArea ?? m.properties.grossInternalArea ?? 0), 0);
      if (gfa1 > 0) expect(gfa1).toBeLessThan(0.85 * bx * by);
      expect(Math.min(bx, by)).toBeGreaterThan(40);
      const lays = use === 'office' ? officeBlockLayouts(b.detailing.meshDatas, 1) : lodgingBlockLayouts(b.detailing.meshDatas, 1);
      const rooms = [...lays.values()].reduce((s, L) => s + L.rooms.length, 0);
      const cores = [...lays.values()].reduce((s, L) => s + ((L as { coreFits?: unknown[] }).coreFits?.length ?? 0), 0);
      // Büro: Open Space als Vorgabe (Nutzer 17.12.2026) – wenige große Räume statt Zellen
      expect(rooms).toBeGreaterThan(use === 'office' ? 40 : 80);
      expect(cores).toBeGreaterThanOrEqual(4);
      // Rettungswege: Treppen der Nachbarhälfte des Rings zählen über die Fuge
      expect(officeFindings(bs).filter((f) => f.kind === 'route')).toEqual([]);
      expect(lodgingFindings(bs).filter((f) => f.kind === 'route' || f.kind === 'stairs')).toEqual([]);
    });
  it('Wohnen bleibt beim Vieleck', () => {
    const bs = gen('residential').plotraObjects.filter((o) => o.type === 'building');
    expect(bs.length).toBe(1);
    expect(bs[0].detailing.type).toBe('basic');
  });
});

// Hochhaus-Solitär (Dok. 121 K8): bei hoher Dichte und ≥ 9 Geschossen auch der massive Turm mit Zentralkern – Ring einbündig, zwei
// Hochhauskern-Hälften, Flure an den Ecken offen
const genTower = (use: string) =>
  generateOnParcel({ generativeZone: makeZone([{ x: -32, y: -32 }, { x: 32, y: -32 }, { x: 32, y: 32 }, { x: -32, y: 32 }]), inputs: { targetFloorAreaRatio: 4.5, averageNumberOfFloorsMin: 12, averageNumberOfFloorsMax: 16, maxHeight: 100, use, ...Object.fromEntries(TY.map((t) => [t, false])), solitaireBuildings: true, autoTypology: false }, plotraObjects: [], seed: 3 } as never) as unknown as { plotraObjects: any[]; messages: { message: string }[] };
describe('Hochhaus-Solitär mit Zentralkern', () => {
  for (const use of ['office', 'hotel'])
    it(use, () => {
      const r = genTower(use);
      const bs = r.plotraObjects.filter((o) => o.type === 'building');
      expect(bs.length).toBe(1);
      const b = bs[0];
      expect(b.detailing.type).toBe('detailed');
      if (process.env.K8LOG) console.log(use, r.messages.map((m) => m.message).join(' | '), b.properties.centralCore);
      expect(b.properties.centralCore).toBe(true);
      expect(r.messages.some((m) => /high-rise with a central core/.test(m.message))).toBe(true);
      const lays = use === 'office' ? officeBlockLayouts(b.detailing.meshDatas, 3) : lodgingBlockLayouts(b.detailing.meshDatas, 3);
      const fits = [...lays.values()].flatMap((L) => (L as { coreFits?: { pattern: string }[] }).coreFits ?? []);
      expect(fits.filter((f) => f.pattern === 'hochhaus').length).toBe(2);
      for (const L of lays.values()) expect(L.findings.filter((f) => f.kind !== 'asrMove')).toEqual([]);
    });
});
