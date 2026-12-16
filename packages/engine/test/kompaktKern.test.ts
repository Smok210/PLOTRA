// Kompakte Vielecke Ø 24–34 m für Büro, Hotel, Wohnheim (Dok. 121 §17.12, dritte Paritätsprüfung 16.12.2026): Ring um einen Zentralkern
// statt eines Riegels quer durch den Umriss; Messung wie lichthofGeometrie
import { describe, expect, it } from 'vitest';
import { regenerateBuilding } from '../src/generate.js';
import { DEFAULT_UNIT_DISTRIBUTION } from '../src/index.js';
import { officeBlockLayouts } from '../src/officeRooms.js';
import { lodgingBlockLayouts } from '../src/lodgingRooms.js';
import { insetPolygon } from '../src/geometry.js';
import { officeFanLayouts } from '../src/officeFan.js';
const polyArea = (q: P[]) => Math.abs(q.reduce((t, p, i) => { const n = q[(i + 1) % q.length]!; return t + p.x * n.y - n.x * p.y; }, 0)) / 2;

type P = { x: number; y: number };
const R = (pts: number[][]) => pts.map(([x, y]) => ({ x: x!, y: y! }));
const inside = (p: P, ring: P[]) => { let c = false; for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) { const a = ring[i]!, b = ring[j]!; if ((a.y > p.y) !== (b.y > p.y) && p.x < ((b.x - a.x) * (p.y - a.y)) / (b.y - a.y) + a.x) c = !c; } return c; };
function measure(form: { poly: P[]; floors: number }, use: string) {
  const b0 = { id: 'b', type: 'building', footprint: { type: 'polygon', polygon: form.poly }, detailing: { type: 'basic', floors: Array.from({ length: form.floors }, (_, i) => ({ height: i === 0 ? 4.5 : use === 'office' ? 3.5 : 3.0, functionId: use })), niaToGfaRatio: 0.75 }, transformation: { position: { x: 0, y: 0, z: 0 }, rotation: 0 }, targets: { targetUnitDistribution: structuredClone(DEFAULT_UNIT_DISTRIBUTION) }, properties: { isLocked: false, isVisible: true } };
  const r = regenerateBuilding({ building: b0, blockPlanGenerationParamsList: [], options: { changedParameter: 'reference_line', editedFootprint: { type: 'polygon', polygon: form.poly } } } as never) as unknown as { plotraObjects: any[] };
  let gfa = 0, nia = 0, units = 0, unitArea = 0, rooms = 0, furnished = 0, simple = 0, cellDesks = 0, cabinets = 0, beds = 0, wardrobes = 0;
  const findings: string[] = [];
  for (const b of r.plotraObjects.filter((o) => o.type === 'building')) {
    // Knoten der Y-Form/Dreieckspitze (generate.ts, part.kind 'hub'): Eingangshalle ohne Einheiten, wie beim Wohnen gewollt
    // Büro-Punkthaus (officeFan.ts, 16.12.2026): kleine kompakte Bürovielecke unter 700 m² als vier Büroeinheiten um den Mittelkern
    if (b.detailing.type === 'basic' && b.detailing.fan?.layout && use === 'office') {
      gfa += polyArea(b.footprint.polygon);
      for (const [, L] of officeFanLayouts(b.detailing.fan)) {
        const main = L.rooms.filter((x) => !['corridor', 'wc', 'storage', 'reserve', 'copy', 'service'].includes(x.kind) && !(x as { plain?: boolean }).plain);
        rooms += main.length;
        furnished += main.filter((x) => L.furniture.some((m) => inside(m.at, x.ring))).length;
        units += L.workplaces;
        nia += L.rooms.reduce((t, x) => t + x.area, 0);
        for (const x of L.findings) findings.push(x.kind);
      }
      continue;
    }
    if (b.detailing.type !== 'detailed') { if (!b.properties?.hub) simple++; continue; }
    const md = b.detailing.meshDatas, fl = 2;
    for (const m of md) if (m.properties.floorIndex === fl) { if (m.properties.type === 'GFA') gfa += m.properties.grossFloorArea ?? 0; if (m.properties.type === 'NIA') nia += m.properties.netInternalArea ?? 0; }
    if (use === 'apartments') { for (const m of md) if (m.properties.floorIndex === fl && m.properties.type === 'apartment') { units++; unitArea += m.properties.netInternalArea; } continue; }
    for (const [, L] of use === 'office' ? officeBlockLayouts(md, fl) : lodgingBlockLayouts(md, fl)) {
      const main = L.rooms.filter((x) => !['corridor', 'wc', 'storage', 'reserve', 'copy', 'service'].includes(x.kind) && !(x as { plain?: boolean }).plain);
      rooms += main.length;
      furnished += main.filter((x) => L.furniture.some((m) => inside(m.at, x.ring))).length;
      if (use === 'office') units += L.workplaces;
      // Zellenbüros: Aktenschrank je Arbeitsplatz (Dok. 121 §15.Ω, 15.12.2026)
      for (const c of L.rooms.filter((x) => x.kind === 'single' || x.kind === 'double')) {
        cellDesks += L.furniture.filter((m) => m.type === 'schreibtisch' && inside(m.at, c.ring)).length;
        cabinets += L.furniture.filter((m) => m.type === 'sideboard' && inside(m.at, c.ring)).length;
      }
      // Hotel/Wohnheim: Schrank in jedem Zimmer (Kleiderschrank im Zimmer oder Garderobe im Vorraum derselben Einheit)
      if (use !== 'office') for (const g of L.rooms.filter((x) => x.kind === 'guest' || x.kind === 'student')) {
        beds++;
        const unitRings = L.rooms.filter((x) => x.unit === g.unit).map((x) => x.ring);
        if (L.furniture.some((m) => m.type === 'kleiderschrank' && unitRings.some((rg) => inside(m.at, rg)))) wardrobes++;
      }
      if (use !== 'office') units += L.rooms.filter((x) => x.kind === 'guest' || x.kind === 'student').length;
      // asrMove (Bewegungsfläche) ist ein weicher Hinweis, der beim Wohnen keine Entsprechung im Generator hat
      for (const x of L.findings) if (x.kind !== 'asrMove') { findings.push(x.kind); if (process.env.FD) console.log('FD', x.kind, JSON.stringify(x.at), L.rooms[x.room]?.kind, L.rooms[x.room]?.unit, Math.round(L.rooms[x.room]?.area ?? 0), 'cores', JSON.stringify(L.rooms.filter((q) => q.kind === 'corridor').length)); }
    }
  }
  const fps = r.plotraObjects.filter((o) => o.type === 'building').map((b) => b.footprint);
  return { fps, eff: gfa ? (use === 'apartments' ? unitArea : nia) / gfa : 0, gfa, units, rooms, furnished, simple, findings, cellDesks, cabinets, beds, wardrobes };
}

const area = (p: P[]) => Math.abs(p.reduce((t, a, i) => { const b = p[(i + 1) % p.length]!; return t + a.x * b.y - b.x * a.y; }, 0) / 2);
const ngon = (n: number, r: number, o = 0) => Array.from({ length: n }, (_, i) => ({ x: r * Math.cos((2 * Math.PI * i) / n + o), y: r * Math.sin((2 * Math.PI * i) / n + o) }));
const SH: Record<string, P[]> = {
  Achteck24: ngon(8, 12 / Math.cos(Math.PI / 8), Math.PI / 8),
  Achteck30: ngon(8, 15 / Math.cos(Math.PI / 8), Math.PI / 8),
  Sechseck32: ngon(6, 16),
  Rund28: ngon(32, 14),
  Rund34: ngon(32, 17),
};
// Kompakte Vielecke Ø 28–34 m (dritte Paritätsprüfung 16.12.2026: ein Riegel quer plante nur rund 60 %): Ring um einen Zentralkern
describe('Kompakte Vielecke mit Zentralkern', () => {
  for (const [n, poly] of Object.entries(SH))
    for (const use of ['office', 'hotel', 'student'])
      it(`${n} · ${use}`, () => {
        const m = measure({ poly, floors: 5 }, use);
        expect(m.gfa / area(poly), 'geplant').toBeGreaterThan(0.8);
        expect(m.findings, 'Befunde').toEqual([]);
        expect(m.furnished, 'möbliert').toBe(m.rooms);
        expect(m.simple).toBe(0);
      }, 120_000);
});
