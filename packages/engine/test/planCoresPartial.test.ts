// Nutzer 04.12.2026: ein Hausabschnitt ohne Grundriss verlor in der Tiefgarage sein Treppenhaus samt Schleuse und Kellern – die
// Treppenräume aus den Grundrissen der anderen Abschnitte ersetzten alle Kerne unter dem Haus
import { describe, expect, it } from 'vitest';
import { basementBase, garageCoresOf, garagesUnder, localOf, worldOf } from '../src/basement.js';
import { generateOnParcel } from '../src/generate.js';
import type { Building, Parking, PlotraObject } from '../src/types.js';
import { makeZone } from './helpers.js';

describe('Treppenräume aus dem Grundriss für einen Teil der Abschnitte', () => {
  it('der Kern eines Abschnitts ohne Grundriss bleibt in der Tiefgarage', () => {
    const zone = makeZone([{ x: 0, y: 0 }, { x: 80, y: 0 }, { x: 80, y: 60 }, { x: 0, y: 60 }]);
    const res = generateOnParcel({ generativeZone: zone, inputs: { plannedParking: true, parkingSolution: ['undergroundParking'], targetParkingRatio: 1, maxUndergroundLevels: 2, setbackRules: { enabled: false } } as never, plotraObjects: [], seed: 7 });
    const objs = res.plotraObjects as unknown as PlotraObject[];
    const g = objs.find((o): o is Parking => o.type === 'parking' && (o as Parking).properties.type === 'underground-parking')!;
    expect(g).toBeTruthy();
    const all = garageCoresOf(g, objs as never);
    const cen = (k: { x: number; y: number }[]) => ({ x: k.reduce((s, p) => s + p.x, 0) / k.length, y: k.reduce((s, p) => s + p.y, 0) / k.length });
    // ein Haus mit mindestens zwei Kernen über der Garage
    let done = false;
    for (const b of objs.filter((o): o is Building => o.type === 'building' && o.detailing.type === 'detailed')) {
      const base = basementBase(b.detailing.type === 'detailed' ? (b.detailing as { meshDatas?: never }).meshDatas : undefined);
      if (!base || !garagesUnder(b as never, base.outline, objs as never).some((x) => x.o.id === g.id)) continue;
      const w = worldOf(b as never);
      const foot = base.outline.map((r) => r.map(([x, y]) => w({ x, y })));
      const inside = (p: { x: number; y: number }) => foot.some((r) => { let c = false; for (let i = 0, j = r.length - 1; i < r.length; j = i++) if ((r[i]!.y > p.y) !== (r[j]!.y > p.y) && p.x < ((r[j]!.x - r[i]!.x) * (p.y - r[i]!.y)) / (r[j]!.y - r[i]!.y) + r[i]!.x) c = !c; return c; });
      const under = all.filter((k) => inside(cen(k)));
      if (under.length < 2) continue;
      // Grundrisse für alle Abschnitte außer dem letzten: deren Treppenräume leicht verlegt
      const loc = localOf(b as never);
      (b.properties as { planCores?: unknown }).planCores = under.slice(0, -1).map((k) => k.map((p) => loc({ x: p.x + 0.5, y: p.y + 0.5 })));
      const after = garageCoresOf(g, objs as never);
      expect(after.length).toBe(all.length);
      const last = cen(under[under.length - 1]!);
      expect(after.some((k) => Math.hypot(cen(k).x - last.x, cen(k).y - last.y) < 1e-6)).toBe(true);
      done = true;
      break;
    }
    expect(done).toBe(true);
  });
});
