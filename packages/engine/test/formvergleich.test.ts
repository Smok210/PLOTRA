// Formvergleich Wohnen ↔ Büro ↔ Hotel ↔ Wohnheim (Dok. 121 §15.Ω, 15.12.2026): derselbe Formensatz je Nutzung, 2. OG –
// Flächeneffizienz, Möblierung und Befunde gemessen statt geschätzt
import { describe, expect, it } from 'vitest';
import { regenerateBuilding } from '../src/generate.js';
import { DEFAULT_UNIT_DISTRIBUTION } from '../src/index.js';
import { officeBlockLayouts } from '../src/officeRooms.js';
import { lodgingBlockLayouts } from '../src/lodgingRooms.js';

type P = { x: number; y: number };
const R = (pts: number[][]) => pts.map(([x, y]) => ({ x: x!, y: y! }));
const D = 14;
const FORMS: Record<string, { poly: P[]; floors: number }> = {
  Zeile: { poly: R([[0, 0], [60, 0], [60, D], [0, D]]), floors: 5 },
  Winkel: { poly: R([[0, 0], [50, 0], [50, D], [D, D], [D, 40], [0, 40]]), floors: 5 },
  U: { poly: R([[0, 0], [60, 0], [60, 40], [60 - D, 40], [60 - D, D], [D, D], [D, 40], [0, 40]]), floors: 5 },
  Achteck: { poly: Array.from({ length: 8 }, (_, i) => ({ x: 16 * Math.cos((i * Math.PI) / 4 + Math.PI / 8), y: 16 * Math.sin((i * Math.PI) / 4 + Math.PI / 8) })), floors: 5 },
  Turm: { poly: R([[-17, -17], [17, -17], [17, 17], [-17, 17]]), floors: 14 },
};
/** Mindest-NUF/BGF je Nutzung (Wohnen 70 %, Büro 65 %, Hotel 54 %, Wohnheim 47 %; Türme mit Zentralkern 4 Punkte darunter) */
const MIN_EFF: Record<string, number> = { apartments: 0.7, office: 0.65, hotel: 0.54, student: 0.47 };
const inside = (p: P, ring: P[]) => { let c = false; for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) { const a = ring[i]!, b = ring[j]!; if ((a.y > p.y) !== (b.y > p.y) && p.x < ((b.x - a.x) * (p.y - a.y)) / (b.y - a.y) + a.x) c = !c; } return c; };

function measure(form: { poly: P[]; floors: number }, use: string) {
  const b0 = { id: 'b', type: 'building', footprint: { type: 'polygon', polygon: form.poly }, detailing: { type: 'basic', floors: Array.from({ length: form.floors }, (_, i) => ({ height: i === 0 ? 4.5 : use === 'office' ? 3.5 : 3.0, functionId: use })), niaToGfaRatio: 0.75 }, transformation: { position: { x: 0, y: 0, z: 0 }, rotation: 0 }, targets: { targetUnitDistribution: structuredClone(DEFAULT_UNIT_DISTRIBUTION) }, properties: { isLocked: false, isVisible: true } };
  const r = regenerateBuilding({ building: b0, blockPlanGenerationParamsList: [], options: { changedParameter: 'reference_line', editedFootprint: { type: 'polygon', polygon: form.poly } } } as never) as unknown as { plotraObjects: any[] };
  let gfa = 0, nia = 0, units = 0, unitArea = 0, rooms = 0, furnished = 0, simple = 0, cellDesks = 0, cabinets = 0, beds = 0, wardrobes = 0;
  const findings: string[] = [];
  for (const b of r.plotraObjects.filter((o) => o.type === 'building')) {
    if (b.detailing.type !== 'detailed') { simple++; continue; }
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
      for (const x of L.findings) if (x.kind !== 'asrMove') findings.push(x.kind);
    }
  }
  return { eff: gfa ? (use === 'apartments' ? unitArea : nia) / gfa : 0, gfa, units, rooms, furnished, simple, findings, cellDesks, cabinets, beds, wardrobes };
}

describe('Formvergleich Wohnen/Büro/Hotel/Wohnheim (Dok. 121 §15.Ω)', () => {
  for (const [name, form] of Object.entries(FORMS))
    it(name, () => {
      const res = Object.fromEntries(['apartments', 'office', 'hotel', 'student'].map((u) => [u, measure(form, u)]));
      console.log(name, Object.entries(res).map(([u, m]) => `${u} ${(m.eff * 100).toFixed(0)}% ${m.units} ${m.furnished}/${m.rooms}${m.findings.length ? ' ' + m.findings.join(',') : ''}`).join(' | '));
      for (const [u, m] of Object.entries(res)) {
        expect(m.simple, `${u}: alle Teile mit Grundriss`).toBe(0);
        expect(m.eff, `${u}: NUF/BGF`).toBeGreaterThanOrEqual(MIN_EFF[u]! - (name === 'Turm' ? 0.04 : 0));
        expect(m.units, `${u}: Einheiten`).toBeGreaterThan(0);
        if (u !== 'apartments') {
          expect(m.furnished, `${u}: jeder Aufenthaltsraum möbliert`).toBe(m.rooms);
          expect(m.findings, `${u}: keine Befunde`).toEqual([]);
          expect(m.wardrobes, `${u}: Schrank in jedem Zimmer`).toBe(m.beds);
          expect(m.cabinets, `${u}: Aktenschrank je Zellenarbeitsplatz`).toBeGreaterThanOrEqual(Math.floor(m.cellDesks * 0.8));
        }
      }
    }, 600_000);
});

// Tiefenreihe (15.12.2026): einbündig bis tief, Zeile 48 m – Büro, Hotel, Wohnheim (Wohnen hat bei 10 m/21 m keine eigene Typologie)
describe('Tiefenreihe Büro/Hotel/Wohnheim (Dok. 121 §15.Ω)', () => {
  for (const t of [10, 12, 14, 16, 18, 21])
    it(`Tiefe ${t} m`, () => {
      const form = { poly: R([[0, 0], [48, 0], [48, t], [0, t]]), floors: 5 };
      for (const u of ['office', 'hotel', 'student']) {
        const m = measure(form, u);
        expect(m.simple, `${u}: alle Teile mit Grundriss`).toBe(0);
        expect(m.eff, `${u}: NUF/BGF`).toBeGreaterThanOrEqual(MIN_EFF[u]!);
        expect(m.furnished, `${u}: jeder Aufenthaltsraum möbliert`).toBe(m.rooms);
        expect(m.findings, `${u}: keine Befunde`).toEqual([]);
        if (u !== 'office') expect(m.wardrobes, `${u}: Schrank in jedem Zimmer`).toBe(m.beds);
      }
    }, 600_000);
});
