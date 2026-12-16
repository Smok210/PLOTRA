import { describe, expect, it } from 'vitest';
import { generateOnParcel } from '../src/generate.js';
import { planHallSite, type HallKind, type HallInputs } from '../src/halls.js';
import { clipPolygon, ensureCCW, polygonArea, pointInPolygonTol, type V } from '../src/geometry.js';
import { buildingTotals } from '../src/statistics.js';
import { useOf } from '../src/uses.js';
import type { Building, Zone } from '../src/types.js';

/** Prüfstand Hallen-Nutzungen (Dok. 121 §15 N7): Halle, Hof, Tore, Aggregate auf dem Grundstück; Höfe frei; Kennzahl ±5 % */
const rect = (w: number, h: number): V[] => [{ x: 0, y: 0 }, { x: w, y: 0 }, { x: w, y: h }, { x: 0, y: h }];
const trapez = (w: number, h: number): V[] => [{ x: 0, y: 0 }, { x: w, y: 0 }, { x: w * 0.85, y: h }, { x: w * 0.1, y: h * 0.9 }];
const zoneOf = (poly: V[], streetEdge = 0): Zone =>
  ({
    id: 'z',
    type: 'zone',
    footprint: { type: 'polygon', polygon: poly },
    transformation: { position: { x: 1000, y: 2000 }, rotation: 17 },
    properties: { type: 'generative-zone', isLocked: false, isVisible: true, streetHalfWidths: poly.map((_, i) => (i === streetEdge ? 8 : 0)) },
  }) as unknown as Zone;

const overlap = (a: V[], b: V[]) => {
  const c = clipPolygon(ensureCCW(a), ensureCCW(b));
  return c.length >= 3 ? polygonArea(c) : 0;
};

const CASES: { name: string; kind: HallKind; hall: HallInputs; poly: V[]; lead: string; target: number }[] = [
  { name: 'Rechenzentrum 5 MW', kind: 'datacenter', hall: { target: 5 }, poly: rect(120, 110), lead: 'itPower', target: 5 },
  { name: 'Rechenzentrum 20 MW', kind: 'datacenter', hall: { target: 20 }, poly: rect(200, 170), lead: 'itPower', target: 20 },
  { name: 'Rechenzentrum 50 MW', kind: 'datacenter', hall: { target: 50 }, poly: rect(260, 230), lead: 'itPower', target: 50 },
  { name: 'Rechenzentrum 20 MW, Trapez', kind: 'datacenter', hall: { target: 20 }, poly: trapez(240, 200), lead: 'itPower', target: 20 },
  { name: 'Logistik 10.000 m²', kind: 'logistics', hall: { target: 10000 }, poly: rect(190, 160), lead: 'hallArea', target: 10000 },
  { name: 'Logistik 30.000 m²', kind: 'logistics', hall: { target: 30000 }, poly: rect(320, 230), lead: 'hallArea', target: 30000 },
  { name: 'Logistik 10.000 m² Cross-Dock', kind: 'logistics', hall: { target: 10000, docking: 'cross' }, poly: rect(200, 200), lead: 'hallArea', target: 10000 },
  { name: 'Logistik 10.000 m², Trapez', kind: 'logistics', hall: { target: 10000 }, poly: trapez(230, 190), lead: 'hallArea', target: 10000 },
  { name: 'Fachmarkt 1.500 m² VK', kind: 'retail', hall: { target: 1500 }, poly: rect(90, 100), lead: 'salesArea', target: 1500 },
];

describe('Prüfstand Hallen (Dok. 121 N7)', () => {
  for (const c of CASES) {
    it(`${c.name}: alles auf dem Grundstück, Höfe frei, Leitgröße ±5 %`, () => {
      const r = generateOnParcel({ generativeZone: zoneOf(c.poly), inputs: { use: c.kind, hall: c.hall }, seed: 1 });
      expect(r.success).toBe(true);
      // Szenario → Zonenkoordinaten zurück, damit „auf dem Grundstück“ gegen das Zonenpolygon geprüft wird
      const z = zoneOf(c.poly).transformation;
      const toLocal = (p: V): V => {
        const dx = p.x - z.position.x, dy = p.y - z.position.y, a = (-z.rotation * Math.PI) / 180;
        return { x: dx * Math.cos(a) - dy * Math.sin(a), y: dx * Math.sin(a) + dy * Math.cos(a) };
      };
      const shapes = r.plotraObjects.map((o) => {
        const fp = (o as { footprint: { polygon: V[] } }).footprint.polygon;
        const pos = o.transformation.position;
        return { o, poly: fp.map((p) => toLocal({ x: p.x + pos.x, y: p.y + pos.y })) };
      });
      for (const s of shapes) for (const p of s.poly) expect(pointInPolygonTol(p, c.poly, 0.1), `${s.o.type} außerhalb`).toBe(true);
      const halls = shapes.filter((s) => s.o.type === 'building' && (s.o as Building).detailing.type === 'basic' && ((s.o as Building).detailing as { floors: { functionId: string }[] }).floors[0]!.functionId === c.kind);
      expect(halls.length).toBe(1);
      const yards = shapes.filter((s) => s.o.type === 'road');
      expect(yards.length).toBeGreaterThan(0);
      // Höfe frei: keine Überdeckung mit Gebäuden, Aggregaten, Parkplätzen
      for (const y of yards) for (const s of shapes) if (s.o.type !== 'road') expect(overlap(y.poly, s.poly), `${s.o.type} im Hof`).toBeLessThan(0.5);
      // Gebäude, Aggregate, Parkplätze überschneiden sich nicht
      const solid = shapes.filter((s) => s.o.type !== 'road');
      for (let i = 0; i < solid.length; i++) for (let j = i + 1; j < solid.length; j++) expect(overlap(solid[i]!.poly, solid[j]!.poly)).toBeLessThan(0.5);
      // Hof an der Straße (Kante 0 bei y = 0): ein Hof berührt sie
      expect(yards.some((y) => y.poly.some((p) => Math.abs(p.y) < 0.5))).toBe(true);
      // Kennzahl der Halle gegen die Leitgröße
      const b = halls[0]!.o as Building;
      const t = buildingTotals(b);
      const p = useOf(c.kind)!;
      const v = p.compute(t.nia, t.gfa, p.params, 1)[c.lead]!;
      expect(Math.abs(v / c.target - 1), `${c.lead} ${v}`).toBeLessThanOrEqual(0.05);
      if (c.kind === 'logistics') {
        // Lkw-Hof mindestens 35 m tief vor den Toren
        const plan = planHallSite(c.poly, c.kind, c.hall, [{ a: c.poly[0]!, b: c.poly[1]! }]).plan!;
        expect(plan.pieces.filter((q) => q.kind === 'yard').every((q) => q.h >= 35)).toBe(true);
        expect(plan.leads.docks).toBeGreaterThanOrEqual(Math.round(c.target / 1000));
      }
      if (c.kind === 'datacenter') {
        const gensets = shapes.filter((s) => s.o.type === 'building' && ((s.o as Building).detailing as { floors: { functionId: string }[] }).floors[0]!.functionId === 'technical');
        expect(gensets.length).toBe(Math.ceil((c.target * 1.3) / 2.5 - 1e-9) + 1);
      }
      if (c.kind !== 'datacenter') expect(r.plotraObjects.some((o) => o.type === 'parking')).toBe(true);
    });
  }

  it('zu kleines Grundstück: Meldung mit erreichter Leitgröße', () => {
    const r = generateOnParcel({ generativeZone: zoneOf(rect(100, 90)), inputs: { use: 'datacenter', hall: { target: 50 } }, seed: 1 });
    expect(r.success).toBe(true);
    expect(r.messages.some((m) => /^Target not reached: [\d.]+ of 50\.0 MW IT fit on the plot\.$/.test(m.message))).toBe(true);
  });

  it('Bestandsgebäude in der Zone: Halle, Hof und Parkplatz halten Abstand', () => {
    const poly = rect(240, 200);
    const bestand = [{ x: 200, y: 150 }, { x: 230, y: 150 }, { x: 230, y: 190 }, { x: 200, y: 190 }];
    const site = planHallSite(poly, 'logistics', { target: 10000 }, [{ a: poly[0]!, b: poly[1]! }], [bestand]);
    expect(site.ok).toBe(true);
    for (const q of site.pieces) expect(overlap(q.quad, bestand), q.kind).toBeLessThan(0.5);
    expect(Math.abs(site.plan!.reached / 10000 - 1)).toBeLessThanOrEqual(0.05);
  });

  it('kleines Rechenzentrum (2 MW) auf kleinem Grundstück trifft die Leitgröße', () => {
    const site = planHallSite(rect(70, 70), 'datacenter', { target: 2 }, []);
    expect(site.ok).toBe(true);
    expect(Math.abs(site.plan!.reached / 2 - 1)).toBeLessThanOrEqual(0.05);
  });

  it('Ladenzeile: Wohnungsgenerator wie bisher', () => {
    const r = generateOnParcel({ generativeZone: zoneOf(rect(90, 60)), inputs: { use: 'retail', hall: { retailForm: 'row' } }, seed: 1 });
    expect(r.plotraObjects.some((o) => o.type === 'road')).toBe(false);
  });
});
