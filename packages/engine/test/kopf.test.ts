// Kopf-Komposition (Dok. 121 K2, Nutzer 14.12.2026: „polygonales Punkthaus an der Spitze und zwei Zeilen oder Winkelbauten“)
import { describe, expect, it } from 'vitest';
import { scenarioSetbackCheck } from '../src/abstandScenario.js';
import { generateOnParcel } from '../src/generate.js';
import { pointInPolygon } from '../src/geometry.js';
import { makeZone, rect } from './helpers.js';
import type { Building } from '../src/types.js';

// Viereck mit 52°-Spitze bei (0, 0): Südkante Nachbar, die übrigen an Straßen (Darmstadt-ähnlich)
const tipZone = (() => {
  const z = makeZone([{ x: 0, y: 0 }, { x: 90, y: 0 }, { x: 95, y: 60 }, { x: 67.7, y: 86.7 }]);
  return { ...z, properties: { ...z.properties, streetHalfWidths: [0, 6, 10, 6] } } as typeof z;
})();
const inputs = { setbackRules: { enabled: true }, targetFloorAreaRatio: 1.6, averageNumberOfFloorsMin: 4, averageNumberOfFloorsMax: 7 };
const world = (b: Building) => {
  const fp = b.footprint as { type: string; polygon?: { x: number; y: number }[] };
  const p = b.transformation.position;
  return (fp.polygon ?? []).map((q) => ({ x: q.x + p.x, y: q.y + p.y }));
};

describe('Kopf an der spitzen Ecke', () => {
  const r = generateOnParcel({ generativeZone: tipZone, inputs, plotraObjects: [], deferGarage: true });
  const bs = r.plotraObjects.filter((o): o is Building => o.type === 'building');
  const head = bs.find((b) => b.footprint.type === 'polygon');
  it('Vieleck mit Höchstzahl der Geschosse in der Spitze, dahinter weitere Gebäude', () => {
    expect(r.messages.some((m) => /^Head building: a polygonal point house with 7 storeys marks the 52° tip/.test(m.message))).toBe(true);
    expect(head).toBeDefined();
    expect(bs.length).toBeGreaterThan(1);
    // der Kopf liegt näher an der Spitze als alle übrigen
    const d = (b: Building) => Math.hypot(b.transformation.position.x, b.transformation.position.y);
    expect(bs.every((b) => b === head || d(b) > d(head!))).toBe(true);
    // der Rest bleibt unter dem Hochpunkt
    const floors = (b: Building) => (b.detailing as { floors?: unknown[] }).floors?.length ?? 0;
    expect(bs.filter((b) => b !== head).every((b) => floors(b) < floors(head!))).toBe(true);
  });
  it('ohne Abstandsflächen-Verstoß, eine gemeinsame Tiefgarage, kein Baum im Kopf', () => {
    expect(scenarioSetbackCheck([...bs, tipZone]).violations).toBe(0);
    expect(r.garageJobs?.length ?? 0).toBeLessThanOrEqual(1);
    const poly = world(head!);
    expect(r.plotraObjects.filter((o) => o.type === 'tree').every((t) => !pointInPolygon(t.transformation.position, poly))).toBe(true);
  });
  it('gleiches Ergebnis beim zweiten Lauf (Kopf gemerkt)', () => {
    const r2 = generateOnParcel({ generativeZone: tipZone, inputs, plotraObjects: [], deferGarage: true });
    expect(r2.plotraObjects.filter((o) => o.type === 'building').map((b) => JSON.stringify(b.footprint))).toEqual(bs.map((b) => JSON.stringify(b.footprint)));
  });
});

describe('gekappte Spitze an der Straße (Darmstadt „Nordspitze“, Nutzer 14.12.2026)', () => {
  // spitze 42°-Ecke bei (0, 0) am Nachbarn; oben eine 18-m-Kappe an der Straße, deren Nachbarkanten unter 38° zusammenlaufen
  const z = makeZone([{ x: 0, y: 0 }, { x: 95, y: 25 }, { x: 88, y: 105 }, { x: 70, y: 108 }]);
  const zone = { ...z, properties: { ...z.properties, streetHalfWidths: [0, 6, 10, 6] } } as typeof z;
  it('der Kopf steht an der Kappe mit drei Straßenkanten, nicht in der spitzeren Ecke am Nachbarn', () => {
    const r = generateOnParcel({ generativeZone: zone, inputs, plotraObjects: [] });
    expect(r.messages.some((m) => /^Head building: .* marks the 38° tip/.test(m.message))).toBe(true);
    const head = r.plotraObjects.find((o): o is Building => o.type === 'building' && o.footprint.type === 'polygon');
    expect(head!.transformation.position.y).toBeGreaterThan(70);
    // Kanten parallel zu den Fluchten der Spitze (beide Schenkel und die Kappe), Nutzer 14.12.2026
    const poly = world(head!);
    const dirs = poly.map((p, i) => { const q = poly[(i + 1) % poly.length]; return Math.atan2(q.y - p.y, q.x - p.x); });
    const parallel = (a: { x: number; y: number }, b: { x: number; y: number }) => {
      const t = Math.atan2(b.y - a.y, b.x - a.x);
      return dirs.some((d) => Math.abs(Math.sin(d - t)) < 0.01);
    };
    expect(parallel({ x: 95, y: 25 }, { x: 88, y: 105 })).toBe(true);
    expect(parallel({ x: 88, y: 105 }, { x: 70, y: 108 })).toBe(true);
    expect(parallel({ x: 70, y: 108 }, { x: 0, y: 0 })).toBe(true);
    const bs = r.plotraObjects.filter((o): o is Building => o.type === 'building');
    expect(scenarioSetbackCheck([...bs, zone]).violations).toBe(0);
  });
  it('dahinter zwei frei stehende Winkel (Referenz Darmstadt: Straßenwinkel und Eckwinkel), keine Zielmeldung eines einzelnen Winkels', () => {
    const r = generateOnParcel({ generativeZone: zone, inputs: { ...inputs, targetFloorAreaRatio: 2 }, plotraObjects: [], deferGarage: true });
    expect(r.messages.some((m) => m.message === 'Behind it, free-standing corner buildings follow the street lines.')).toBe(true);
    expect(r.messages.some((m) => /^Free-standing corner building|^The corner building reaches/.test(m.message))).toBe(false);
    const bs = r.plotraObjects.filter((o): o is Building => o.type === 'building');
    const wings = bs.filter((b) => b.footprint.type === 'polyline' && (b.footprint as { points: unknown[] }).points.length === 3);
    expect(wings.length).toBe(2);
    expect(scenarioSetbackCheck([...bs, zone]).violations).toBe(0);
  });
});

describe('kein Kopf', () => {
  it('im Rechteck', () => {
    const r = generateOnParcel({ generativeZone: makeZone(rect(90, 60)), inputs, plotraObjects: [] });
    expect(r.messages.some((m) => /^Head building/.test(m.message))).toBe(false);
  });
  it('bei gewählten Zeilen ohne Punkthäuser (die Wahl gilt)', () => {
    const r = generateOnParcel({ generativeZone: tipZone, inputs: { ...inputs, slabBuildings: true }, plotraObjects: [] });
    expect(r.messages.some((m) => /^Head building/.test(m.message))).toBe(false);
  });
  it('bei gewähltem Solitär', () => {
    const r = generateOnParcel({ generativeZone: tipZone, inputs: { ...inputs, solitaireBuildings: true }, plotraObjects: [] });
    expect(r.messages.some((m) => /^Head building/.test(m.message))).toBe(false);
  });
});
