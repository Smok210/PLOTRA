/**
 * Selbstblockade des Baukörper-Generators (19.11.2026, Cotta, Flurstück 536 + Zufahrtsstreifen): mit Abstandsflächen
 * blieb die Zone fast leer, obwohl Platz war. Drei Ursachen, je ein Test:
 *  1. die 6 m breite Ausbuchtung der Zone (Zufahrt) ließ das Einrücken entarten → removeEars
 *  2. Punkthäuser wurden nur gierig von den Ecken her gesetzt → Reihen-Packung
 *  3. je Höhenstufe wurde nur das bestbewertete Layout geprüft, und zwar mit überstehenden Rechtecken statt der
 *     gehrten Baukörper → Phantomverstöße an schiefen Ecken verwarfen das größte Layout
 * Neustadt, Flurstück 848/a +2 (20.11.2026):
 *  4. eine Wand genau auf der Straßenkante bekam einen Phantomverstoß in Grundstücksgröße (abstand.ts outsideArea)
 *  5. bei einem Konflikt wurde das ganze Gebäude um ein Geschoss gesenkt statt nur der betroffene Abschnitt
 */
import { describe, expect, it } from 'vitest';
import { polygonArea, polygonInside, removeEars, type V } from '../src/geometry.js';
import { computeStatistics, generateOnParcel, scenarioSetbackCheck } from '../src/index.js';
import { DEFAULT_SETBACK_RULES, checkSetbacks } from '../src/abstand.js';
import type { Building } from '../src/types.js';
import { makeZone, run } from './helpers.js';

// Zone in Zonenkoordinaten: rund 137 × 53 m, links abgeschrägt, oben eine 6 × 6 m große Ausbuchtung (Zufahrt zur Straße)
const COTTA: V[] = [
  { x: -68.446, y: 26.563 },
  { x: -68.539, y: -26.59 },
  { x: 63.03, y: -26.602 },
  { x: 68.539, y: 13.122 },
  { x: 16.845, y: 16.657 },
  { x: 17.202, y: 22.436 },
  { x: 11.19, y: 22.829 },
  { x: 10.793, y: 16.726 },
  { x: -36.319, y: 19.398 },
  { x: -42.373, y: 26.602 },
];
const SETBACKS = { setbackRules: { enabled: true, factor: 0.4, minDepth: 3, exemptAngleDeg: 75 } };
const ONLY_POINT = { pointHouseBuildings: true, slabBuildings: false, lShapedBuildings: false, uShapedBuildings: false, oShapedBuildings: false };
const ALL = { pointHouseBuildings: true, slabBuildings: true, lShapedBuildings: true, uShapedBuildings: true, oShapedBuildings: true };
const FIVE = { averageNumberOfFloorsMin: 5, averageNumberOfFloorsMax: 5, maxHeight: 20, targetFloorAreaRatio: 2.1 };

describe('Selbstblockade des Generators', () => {
  it('removeEars schneidet die schmale Ausbuchtung ab, bleibt in der Zone und lässt breite Flügel stehen', () => {
    const cut = removeEars(COTTA, 15);
    expect(cut.length).toBe(8);
    expect(polygonInside(cut, COTTA, 0.01)).toBe(true);
    expect(polygonArea(COTTA) - polygonArea(cut)).toBeLessThan(60);
    // L-förmige Zone: der 20 m breite Flügel ist keine Ausbuchtung
    const L: V[] = [{ x: 0, y: 0 }, { x: 60, y: 0 }, { x: 60, y: 20 }, { x: 20, y: 20 }, { x: 20, y: 50 }, { x: 0, y: 50 }];
    expect(removeEars(L, 15).length).toBe(6);
    // Rechteck: unverändert
    expect(removeEars([{ x: 0, y: 0 }, { x: 40, y: 0 }, { x: 40, y: 30 }, { x: 0, y: 30 }], 15).length).toBe(4);
  });

  it('Punkthäuser, 5 Geschosse: vier Häuser statt zwei, und die Meldung nennt Typologie und Geschosse als Grund', () => {
    const r = run(COTTA, { ...SETBACKS, ...ONLY_POINT, ...FIVE }, { rotation: 68.87 });
    expect(r.buildings.length).toBe(4);
    expect(r.far).toBeGreaterThan(1.05);
    const msgs = r.result.messages.map((m) => m.message);
    expect(msgs.some((m) => /still violate/.test(m))).toBe(false);
    expect(msgs.some((m) => /^The target FAR cannot be reached with the selected typologies and storeys on this zone: about [\d.]+ without Abstandsflächen, [\d.]+ with them\.$/.test(m))).toBe(true);
  });

  it('alle Typologien, 5 Geschosse: das große U ohne Abstandsflächen-Verstoß (vorher GFZ 1,4 mit Verstößen)', () => {
    const r = run(COTTA, { ...SETBACKS, ...ALL, ...FIVE }, { rotation: 68.87 });
    expect(r.result.messages.some((m) => /still violate/.test(m.message))).toBe(false);
    expect(r.far).toBeGreaterThan(1.55);
  });

  it('Überbauung wirkt, sobald das Ziel erreichbar ist: wenig → weniger Grundfläche und mehr Geschosse', () => {
    const band = { ...SETBACKS, ...ALL, averageNumberOfFloorsMin: 3, averageNumberOfFloorsMax: 7, maxHeight: 25, targetFloorAreaRatio: 1.5, contextHeights: false };
    const low = run(COTTA, { ...band, coverage: 0 }, { rotation: 68.87 });
    const high = run(COTTA, { ...band, coverage: 1 }, { rotation: 68.87 });
    const maxFloors = (x: typeof low) => Math.max(...x.buildings.flatMap((b) => (b.detailing.type === 'detailed' ? b.detailing.blocks.map((bl) => bl.numberOfFloors) : [0])));
    expect(maxFloors(low)).toBeGreaterThan(maxFloors(high));
    for (const x of [low, high]) expect(Math.abs(x.far - 1.5)).toBeLessThan(0.15);
  });

  it('Tiefgarage: kein Abbruch der Generierung, wenn polygon-clipping an fast gleichen Punkten scheitert („Unable to find segment … in SweepLine tree“)', () => {
    const inputs = { ...SETBACKS, pointHouseBuildings: false, slabBuildings: false, lShapedBuildings: false, uShapedBuildings: false, oShapedBuildings: false, averageNumberOfFloorsMin: 5, averageNumberOfFloorsMax: 5, maxHeight: 20, targetFloorAreaRatio: 1.4, plannedParking: true, parkingSolution: ['undergroundParking' as const], targetParkingRatio: 1 };
    let garages = 0;
    for (let seed = 1; seed <= 12; seed++) {
      const zone = makeZone(COTTA, 68.87);
      const r = generateOnParcel({ generativeZone: zone, inputs, plotraObjects: [], seed: seed * 7919, variation: 0.12 });
      expect(r.success).toBe(true);
      if (r.plotraObjects.some((o) => o.type === 'parking')) garages++;
    }
    expect(garages).toBeGreaterThanOrEqual(10);
  });

  // Neustadt, Flurstück 848/a +2 (20.11.2026): rund 46 × 78 m, links leicht schräg, Straßen an sechs von sieben Kanten
  const NEUSTADT: V[] = [
    { x: -17.137, y: 38.871 },
    { x: -21.563, y: -0.888 },
    { x: -23.726, y: -24.823 },
    { x: -25.047, y: -38.871 },
    { x: 24.997, y: -38.869 },
    { x: 25.047, y: -10.525 },
    { x: 24.788, y: 37.53 },
  ];
  const neustadt = (inputs: Record<string, unknown>) => {
    const z0 = makeZone(NEUSTADT, 35.52);
    const zone = { ...z0, properties: { ...z0.properties, streetHalfWidths: [8.3, 8.3, 8.4, 8.4, 20, 12.2, 0] } } as typeof z0;
    const result = generateOnParcel({ generativeZone: zone, inputs: { ...SETBACKS, ...inputs }, plotraObjects: [] });
    const buildings = result.plotraObjects.filter((o): o is Building => o.type === 'building');
    const far = computeStatistics(result.plotraObjects, polygonArea(NEUSTADT)).find((x) => x.name === 'FLOOR_AREA_RATIO')?.value ?? 0;
    const floors = buildings.flatMap((b) => (b.detailing.type === 'detailed' ? b.detailing.blocks.map((bl) => bl.numberOfFloors) : []));
    return { zone, result, buildings, far, floors };
  };

  it('Wand auf der Straßenkante: kein Phantomverstoß in Grundstücksgröße (Streifen ohne Fläche als Schnittmaske)', () => {
    // Riegel genau auf der unteren Straßenkante des Neustadt-Grundstücks (5 m von beiden Ecken), 13 m tief, 19 m hoch.
    // Vorher: „plot“-Verstoß über 3.566 m² (= ganze Grundstücksfläche) an der Giebelwand.
    const streets = NEUSTADT.map((a, i) => ({ a, b: NEUSTADT[(i + 1) % NEUSTADT.length], half: [8.3, 8.3, 8.4, 8.4, 20, 12.2, 0][i] })).filter((x) => x.half > 0);
    const a = NEUSTADT[3];
    const e = NEUSTADT[4];
    const L = Math.hypot(e.x - a.x, e.y - a.y);
    const d = { x: (e.x - a.x) / L, y: (e.y - a.y) / L };
    const at = (t: number, w: number): V => ({ x: a.x + d.x * t - d.y * w, y: a.y + d.y * t + d.x * w });
    const bar = { id: 'a', parts: [{ quad: [at(5, 0), at(45, 0), at(45, 13), at(5, 13)], height: 19 }] };
    const c = checkSetbacks([bar], { polygon: NEUSTADT, streets }, { ...DEFAULT_SETBACK_RULES, streets });
    expect(c.violations).toBe(0);
    for (const x of c.areas) expect(x.conflictArea).toBeLessThan(1);
  });

  it('Neustadt, Ziel 3,5 bei 5–7 Geschossen: Abschnitte einzeln abgesenkt und aufgestockt statt das ganze Gebäude (vorher GFZ 3,0 mit Meldung)', () => {
    const r = neustadt({ targetFloorAreaRatio: 3.5, averageNumberOfFloorsMin: 5, averageNumberOfFloorsMax: 7 });
    expect(r.far).toBeGreaterThanOrEqual(3.5 * 0.95);
    expect(r.result.messages.some((m) => /target FAR|still violate/.test(m.message))).toBe(false);
    expect(Math.min(...r.floors)).toBeGreaterThanOrEqual(5);
    expect(Math.max(...r.floors)).toBeLessThanOrEqual(7);
    expect(scenarioSetbackCheck([...r.buildings, r.zone]).violations).toBe(0);
  });

  it('Neustadt, Ziel 3 bei 5–7 Geschossen: Ziel erreicht, Abstandsflächen frei', () => {
    const r = neustadt({ targetFloorAreaRatio: 3, averageNumberOfFloorsMin: 5, averageNumberOfFloorsMax: 7 });
    expect(Math.abs(r.far - 3)).toBeLessThan(0.15);
    expect(scenarioSetbackCheck([...r.buildings, r.zone]).violations).toBe(0);
  });

  // Regler (20.11.2026): „Überbauung“ ging nicht in die Ziehung der Variante ein, der Hochpunkt entstand nur, wo sich
  // sonst nichts ändern musste. Jeder Lauf mit eigenem Seed und Variation wie in der App.
  const runs = (inputs: Record<string, unknown>, n = 6) =>
    Array.from({ length: n }, (_, s) => {
      const z0 = makeZone(NEUSTADT, 35.52);
      const zone = { ...z0, properties: { ...z0.properties, streetHalfWidths: [8.3, 8.3, 8.4, 8.4, 20, 12.2, 0] } } as typeof z0;
      const result = generateOnParcel({ generativeZone: zone, inputs: { ...SETBACKS, ...inputs }, plotraObjects: [], seed: (s + 1) * 104729, variation: 0.12 });
      const buildings = result.plotraObjects.filter((o): o is Building => o.type === 'building');
      const stat = (name: string) => computeStatistics(result.plotraObjects, polygonArea(NEUSTADT)).find((x) => x.name === name)?.value ?? 0;
      const floors = buildings.flatMap((b) => (b.detailing.type === 'detailed' ? b.detailing.blocks.map((bl) => bl.numberOfFloors) : []));
      const footprint = buildings.reduce((a, b) => a + (b.detailing.type === 'detailed' ? b.detailing.blocks.reduce((t, bl) => t + bl.centerline.slice(1).reduce((l, p, j) => l + Math.hypot(p.x - bl.centerline[j].x, p.y - bl.centerline[j].y), 0) * (b.footprint as { width: number }).width, 0) : 0), 0);
      return { zone, result, buildings, floors, far: stat('FLOOR_AREA_RATIO'), grz: footprint / polygonArea(NEUSTADT) };
    });
  const mean = (xs: number[]) => xs.reduce((a, b) => a + b, 0) / xs.length;

  it('Überbauung, Ziel erreichbar (GFZ 3, 5–12 G): wenig → schlank und hoch, viel → flächig und niedrig, Ziel bleibt', () => {
    const low = runs({ targetFloorAreaRatio: 3, averageNumberOfFloorsMin: 5, averageNumberOfFloorsMax: 12, coverage: 0, heightAccent: 0 });
    const high = runs({ targetFloorAreaRatio: 3, averageNumberOfFloorsMin: 5, averageNumberOfFloorsMax: 12, coverage: 1, heightAccent: 0 });
    expect(mean(high.map((r) => r.grz))).toBeGreaterThan(mean(low.map((r) => r.grz)) + 0.2);
    expect(mean(low.map((r) => Math.max(...r.floors)))).toBeGreaterThan(mean(high.map((r) => Math.max(...r.floors))) + 3);
    for (const r of [...low, ...high]) {
      // bei „viel“ darf der flächige Block mit den Mindestgeschossen das Ziel um bis zu 10 % übertreffen
      expect(Math.abs(r.far - 3)).toBeLessThan(0.35);
      expect(scenarioSetbackCheck([...r.buildings, r.zone]).violations).toBe(0);
    }
  });

  it('Überbauung, Ziel bewusst zu hoch (GFZ 4, 5–9 G): bei „viel“ der flächige Block statt des U mit durchgehend 9 Geschossen', () => {
    const low = runs({ targetFloorAreaRatio: 4, averageNumberOfFloorsMin: 5, averageNumberOfFloorsMax: 9, coverage: 0, heightAccent: 0 }, 3);
    const high = runs({ targetFloorAreaRatio: 4, averageNumberOfFloorsMin: 5, averageNumberOfFloorsMax: 9, coverage: 1, heightAccent: 0 }, 3);
    expect(mean(high.map((r) => r.grz))).toBeGreaterThan(mean(low.map((r) => r.grz)) + 0.1);
    expect(mean(high.map((r) => mean(r.floors)))).toBeLessThan(mean(low.map((r) => mean(r.floors))) - 1.5);
    // der Tausch kostet höchstens ein Viertel der Fläche des Maximums
    expect(mean(high.map((r) => r.far))).toBeGreaterThan(0.75 * mean(low.map((r) => r.far)));
    for (const r of [...low, ...high]) expect(scenarioSetbackCheck([...r.buildings, r.zone]).violations).toBe(0);
  });

  it('Höhenakzent (GFZ 2,5, 4–7 G): ohne keiner, bei voller Stärke in den meisten Läufen ein Hochpunkt; Fläche und Abstandsflächen bleiben', () => {
    const base = { targetFloorAreaRatio: 2.5, averageNumberOfFloorsMin: 4, averageNumberOfFloorsMax: 7 };
    const highPoint = (r: ReturnType<typeof runs>[number]) => r.result.messages.some((m) => /High point/.test(m.message));
    const none = runs({ ...base, heightAccent: 0 }, 8);
    const full = runs({ ...base, heightAccent: 1 }, 8);
    expect(none.filter(highPoint).length).toBe(0);
    expect(full.filter(highPoint).length).toBeGreaterThanOrEqual(5);
    for (const r of full) {
      expect(Math.abs(r.far - 2.5)).toBeLessThan(0.3);
      expect(Math.max(...r.floors)).toBeLessThanOrEqual(7);
      expect(scenarioSetbackCheck([...r.buildings, r.zone]).violations).toBe(0);
    }
  });
});

describe('Mickten, Flurstück 323/5 (20.11.2026): Zeilen und L trotz kurzer Knicke an der Nachbarkante', () => {
  // Dreieck mit Straßen im Westen und Süden; die Schräge zum Nachbarn hat zwei kurze Knicke (9,5 m und 6,6 m), die beim
  // Einrücken verschwinden. Vorher galt dann der ganze Ring als ungültig → nur Punkthäuser + „passt nicht“. Die
  // Straßenecke hat 77°: seit 21.11.2026 ein L (Grundriss-Seite: floorplan test/integration/spitzeEcke.test.ts).
  const Z: V[] = [{ x: -27.107, y: 34.319 }, { x: -37.224, y: -10.967 }, { x: -42.533, y: -34.319 }, { x: 42.533, y: -34.314 }, { x: 36.225, y: -27.237 }, { x: 16.581, y: -3.075 }, { x: -22.091, y: 29.995 }];
  const zone = () => {
    const z = makeZone(Z, 18.12, 'mickten', { x: -7.33, y: 10.835 });
    Object.assign(z.properties, { streetHalfWidths: [10.7, 20, 12.8, 0, 0, 0, 0] });
    return z;
  };
  const NONE = { pointHouseBuildings: false, slabBuildings: false, lShapedBuildings: false, uShapedBuildings: false, oShapedBuildings: false };
  const base = { targetFloorAreaRatio: 1.6, averageNumberOfFloorsMin: 5, averageNumberOfFloorsMax: 7, maxHeight: 100, laubengang: true, setbackRules: { enabled: true, factor: 0.4, minDepth: 3, exemptAngleDeg: 75, overlapSameBuilding: true } };
  const gen = (typ: object) => {
    const r = generateOnParcel({ generativeZone: zone(), inputs: { ...base, ...NONE, ...typ }, plotraObjects: [], seed: 1 });
    return { r, bs: r.plotraObjects.filter((o): o is Building => o.type === 'building'), msgs: r.messages.map((m) => m.message) };
  };

  it('nur L: L an der 77°-Straßenecke, Eckabschnitt mit Schenkelzuschlag und eigener Eckteilung (spitze Ecken seit 21.11.2026)', () => {
    for (const laubengang of [true, false]) {
      const { bs } = gen({ lShapedBuildings: true, laubengang });
      const l = bs.find((b) => (b.footprint as { points: V[] }).points.length === 3);
      expect(l, `L (Laubengang ${laubengang})`).toBeTruthy();
      const blocks = (l!.detailing as { blocks: { centerline: V[]; teilung?: { fields: { unitType: string; rects: V[][] }[] } }[] }).blocks;
      for (const bl of blocks) expect(bl.teilung, 'Abschnitt ohne Teilung').toBeTruthy();
      const corner = blocks.find((bl) => bl.centerline.length === 3)!;
      expect(corner).toBeTruthy();
      // Spänner: keine Rückfall-Teilung mit Zwergfeld (vorher 2-Zi-Feld mit 35 m², das Eckmodul war rechtwinklig gerechnet zu kurz)
      if (!laubengang) for (const f of corner.teilung!.fields) if (f.unitType !== 'Studio') expect(f.rects.reduce((s, r) => s + polygonArea(r), 0)).toBeGreaterThan(45);
    }
  });

  it('nur Zeilen: Zeilen statt Punkthäuser, keine Meldung', () => {
    const { bs, msgs } = gen({ slabBuildings: true });
    expect(msgs.some((m) => /do not fit this zone/.test(m))).toBe(false);
    expect(bs.length).toBeGreaterThan(0);
    for (const b of bs) expect((b.footprint as { points: V[] }).points.length).toBe(2);
  });
});
