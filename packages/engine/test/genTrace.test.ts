// Generator-Suche sichtbar (Nutzer 28.11.2026): `trace` liefert die geprüften Anordnungen, `pickForm` wählt eine davon.
import { describe, expect, it } from 'vitest';
import { computeStatistics, generateOnParcel } from '../src/index.js';
import { makeZone, rect } from './helpers.js';

const base = { targetFloorAreaRatio: 1.6, averageNumberOfFloorsMin: 4, averageNumberOfFloorsMax: 6 } as any;

describe('Spur der Generator-Suche', () => {
  for (const setbacks of [false, true]) {
    it(`liefert die geprüften Anordnungen, genau eine gewählt, die engere Wahl mit Rang (Abstandsflächen ${setbacks ? 'an' : 'aus'})`, () => {
      const req = { generativeZone: makeZone(rect(80, 60)), inputs: { ...base, setbackRules: { enabled: setbacks } }, plotraObjects: [], seed: 7 };
      const plain = generateOnParcel(req);
      const traced = generateOnParcel({ ...req, trace: true });
      // die Spur ändert das Ergebnis nicht
      expect(traced.plotraObjects.filter((o) => o.type === 'building').map((o) => o.id)).toEqual(plain.plotraObjects.filter((o) => o.type === 'building').map((o) => o.id));
      expect(plain.trace).toBeUndefined();
      const t = traced.trace![0];
      expect(t.tested).toBeGreaterThanOrEqual(t.entries.length);
      expect(t.entries.length).toBeGreaterThan(3);
      expect(t.entries.length).toBeLessThanOrEqual(120);
      expect(t.entries.filter((e) => e.chosen)).toHaveLength(1);
      const ranks = t.entries.filter((e) => e.rank !== undefined).map((e) => e.rank).sort();
      expect(ranks[0]).toBe(0);
      // Baukörper in Szenariokoordinaten mit Höhe; reine Daten
      const e = t.entries[0];
      expect(e.buildings[0].quads[0].length).toBeGreaterThanOrEqual(3);
      expect(e.buildings[0].height).toBeGreaterThan(5);
      expect(JSON.parse(JSON.stringify(t))).toEqual(t);
    });
  }

  it('pickForm erzeugt genau die gewählte Alternative der engeren Wahl', () => {
    const req = { generativeZone: makeZone(rect(80, 60)), inputs: { ...base, setbackRules: { enabled: false } }, plotraObjects: [], seed: 7 };
    const t = generateOnParcel({ ...req, trace: true }).trace![0];
    const alt = t.entries.find((x) => !x.chosen && x.rank !== undefined)!;
    expect(alt).toBeDefined();
    const picked = generateOnParcel({ ...req, pickForm: alt.form });
    expect(picked.success).toBe(true);
    expect(picked.plotraObjects.filter((o) => o.type === 'building')).toHaveLength(alt.buildings.length);
    expect(picked.picked).toBe(true);
  });

  // die App übernimmt nur, was sie angezeigt hat: gibt es die Anordnung nicht (andere Nachbarn, andere Eingaben), meldet die Engine das
  it('pickForm mit unbekanntem Form-Schlüssel meldet picked = false (mit und ohne Abstandsflächen)', () => {
    for (const enabled of [false, true]) {
      const req = { generativeZone: makeZone(rect(80, 60)), inputs: { ...base, setbackRules: { enabled } }, plotraObjects: [], seed: 7 };
      const r = generateOnParcel({ ...req, pickForm: 'gibt-es-nicht' });
      expect(r.success).toBe(true);
      expect(r.picked).toBe(false);
      expect(generateOnParcel(req).picked).toBeUndefined();
    }
  });
});

// Staging-Test 28.11.2026, Leipziger Str. 1: GFZ 3,08 verlangt, nach der Höhenstaffel 3,56 erzeugt. Abschnitte neben niedrigen Nachbarn
// hängen an der Mindestgeschosszahl, die neben hohen steigen – die Staffel darf die BGF nicht über das Ziel heben.
describe('Höhenstaffel ohne Mehrfläche', () => {
  it('ohne Abstandsflächen, hohe und niedrige Nachbarn: BGF höchstens 3 % über Ziel bzw. dem Stand der Suche', () => {
    const sq = (x0: number, y0: number, w: number, h: number) => [{ x: x0, y: y0 }, { x: x0 + w, y: y0 }, { x: x0 + w, y: y0 + h }, { x: x0, y: y0 + h }];
    const contextBuildings = [
      { id: 'hoch', polygon: sq(-30, 34, 60, 14), height: 30 },
      { id: 'niedrig', polygon: sq(-30, -48, 60, 14), height: 6 },
    ];
    const zone = makeZone(rect(60, 60));
    const inputs = { targetFloorAreaRatio: 2.4, averageNumberOfFloorsMin: 5, averageNumberOfFloorsMax: 9, uShapedBuildings: true, oShapedBuildings: true, setbackRules: { enabled: false } } as any;
    const r = generateOnParcel({ generativeZone: zone, inputs, plotraObjects: [], seed: 3, contextBuildings, trace: true });
    const searched = r.trace![0].entries.find((e) => e.chosen)!.gfa;
    const T = 2.4 * r.trace![0].zoneArea;
    const gfa = computeStatistics(r.plotraObjects.filter((o) => o.type === 'building')).find((s) => s.name === 'GFA')!.value;
    expect(gfa).toBeLessThanOrEqual(Math.max(1.03 * T, searched) + 1);
  });
});

// Nutzer 16.12.2026: auch das Ensemble-Angebot zeigt vor dem Ergebnis die geprüften Figuren (nicht nur das Ergebnis)
describe('Suchspur der Ensemble-Angebote', () => {
  it('Angebot 1 und 3: viele geprüfte Ensembles, genau eines gewählt, zuletzt', async () => {
    const { generateOnParcel } = await import('../src/generate.js');
    const zone = { id: 'z', type: 'zone', footprint: { type: 'polygon', polygon: [{ x: -50, y: -35 }, { x: 50, y: -35 }, { x: 50, y: 35 }, { x: -50, y: 35 }] }, transformation: { position: { x: 0, y: 0 }, rotation: 0 }, properties: { streets: [{ a: 0, half: 10 }] } };
    for (const v of [1, 3]) {
      const res = generateOnParcel({ generativeZone: zone, inputs: { setbackRules: { enabled: true, factor: 0.4, minDepth: 3 }, targetFloorAreaRatio: 1.6, averageNumberOfFloorsMin: 3, averageNumberOfFloorsMax: 7, ensembleVariant: v }, plotraObjects: [], contextBuildings: [], seed: 0, variation: 0, deferGarage: true, trace: true } as never);
      expect(res.messages.some((m) => /urban ensemble/.test(m.message)), `Angebot ${v}`).toBe(true);
      expect(res.trace?.length).toBe(1);
      const e = res.trace![0]!.entries;
      expect(e.length).toBeGreaterThan(10);
      expect(e.filter((x) => x.chosen).length).toBe(1);
      expect(e[e.length - 1]!.chosen).toBe(true);
    }
  }, 120_000);
});
