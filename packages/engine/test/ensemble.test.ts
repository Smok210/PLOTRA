// Ensemble-Suche (Dok. 121 §9 E1–E3, R4): Rollen aus dem Lagekontext, Häuser neben Häusern ohne Überdeckung der Abstandsflächen,
// Ziel getroffen, Nutzerwahl der Typologien gilt.
import { describe, expect, it } from 'vitest';
import { depthFor, ensembleRoles, ensembleSearch, type EnsembleInput } from '../src/ensemble.js';
import { siteContext, withSite } from '../src/siteRules.js';
import { checkSetbacks, insetPolygonVar, setbackDepth, streetHalfFor } from '../src/abstand.js';
import { polygonArea, type V } from '../src/geometry.js';

const sq = (x: number, y: number, w: number, h: number): V[] => [{ x, y }, { x: x + w, y }, { x: x + w, y: y + h }, { x, y: y + h }];
const rules = { enabled: true, factor: 0.4, minDepth: 3, exemptAngleDeg: 75 };

function input(zone: V[], streets: { a: V; b: V; half: number }[], neighbours: { polygon: V[]; height: number }[] = [], allowed: EnsembleInput['allowed'] = { point: false, slab: false, L: false }): EnsembleInput {
  const site = siteContext({ zone, streets, neighbours, north: { x: 0, y: 1 }, far: 1.6, floorHeight: 3, firstFloorHeight: 3 });
  return {
    zone,
    site,
    depth: 12,
    target: 1.6 * polygonArea(zone),
    lo: 3,
    hi: 7,
    fh: { first: 3, floor: 3 },
    setback: (H) => setbackDepth(H, rules as never),
    streets,
    neighbours: neighbours.map((n) => n.polygon),
    trees: [],
    allowed,
    minKnotDeg: 75,
    areaFor: (d) => insetPolygonVar(zone, (a, b) => Math.max(1, d - streetHalfFor(a, b, streets))),
  };
}


describe('Ensemble-Suche', () => {
  const zone = sq(-50, -35, 100, 70);
  const streets = [{ a: zone[0], b: zone[1], half: 8 }];

  it('Rollen: Straßenkante, Füllung; Kopf nur an einer Spitze', () => {
    const inp = input(zone, streets);
    const roles = ensembleRoles(inp).map((r) => r.kind);
    expect(roles).toContain('street');
    expect(roles).toContain('fill');
    expect(roles).not.toContain('head');
    const tip = [{ x: 0, y: 0 }, { x: 90, y: 0 }, { x: 95, y: 60 }, { x: 67.7, y: 86.7 }];
    expect(ensembleRoles(input(tip, [{ a: tip[3], b: tip[0], half: 6 }])).map((r) => r.kind)).toContain('head');
  });

  it('Rechteck an der Straße: Ziel auf 5 %, Häuser überdecken sich nicht, halten die Abstandsflächen ein', () => {
    const inp = input(zone, streets);
    const r = withSite(inp.site, 'targets', inp.fh, () => ensembleSearch(inp));
    expect(r.ensembles.length).toBeGreaterThanOrEqual(2);
    for (const e of r.ensembles) {
      expect(Math.abs(e.gfa - inp.target) / inp.target).toBeLessThan(0.05);
      // Prüfung des Generators: Abstandsflächen frei und ohne Überdeckung (Winkel: ein Gebäude aus zwei Teilen)
      const bs = e.houses.map((h, i) => ({ id: `h${i}`, parts: h.bars.map((q) => ({ quad: q, height: 3 + (h.floors - 1) * 3 })) }));
      const chk = checkSetbacks(bs, { polygon: zone, streets }, { ...rules, streets } as never);
      expect(chk.violations).toBe(0);
      // alle Häuser in der Zone
      for (const h of e.houses) for (const q of h.bars) for (const p of q) expect(Math.abs(p.x) <= 50.01 && Math.abs(p.y) <= 35.01).toBe(true);
    }
  });

  it('Wahl der Typologien gilt: nur Zeilen', () => {
    const inp = input(zone, streets, [], { point: false, slab: true, L: false });
    const r = withSite(inp.site, 'targets', inp.fh, () => ensembleSearch(inp));
    expect(r.ensembles.length).toBeGreaterThan(0);
    for (const e of r.ensembles) for (const h of e.houses) expect(h.kind).toBe('slab');
  });

  it('Brandwand: Anbau-Rolle, Haus steht an der Grenze', () => {
    const z = sq(0, 0, 90, 60);
    const inp = input(z, [{ a: z[0], b: z[1], half: 8 }], [{ polygon: sq(-15, 0, 15, 60), height: 15 }]);
    // Kante 3 (x = 0) als Brandwand kennzeichnen
    const e = inp.site.edges.find((x) => Math.abs(x.a.x) < 0.1 && Math.abs(x.b.x) < 0.1)!;
    e.kind = 'firewall';
    inp.areaFor = (d, flush) => insetPolygonVar(z, (a, b) => (flush && Math.abs(a.x) < 0.1 && Math.abs(b.x) < 0.1 ? 0.05 : Math.max(1, d - streetHalfFor(a, b, [{ a: z[0], b: z[1], half: 8 }]))));
    expect(ensembleRoles(inp).some((r) => r.kind === 'firewall')).toBe(true);
    const r = withSite(inp.site, 'targets', inp.fh, () => ensembleSearch(inp, { keep: 8 }));
    const fw = r.ensembles.flatMap((x) => x.houses).filter((h) => h.role.kind === 'firewall');
    expect(fw.length).toBeGreaterThan(0);
    for (const h of fw) expect(Math.min(...h.bars[0].map((p) => p.x))).toBeLessThan(0.2);
  });

  it('U: Rücken an der Straße, zwei Schenkel nach innen, Hof mindestens so breit wie die Tiefe (Schärfung §11.15)', () => {
    const inp = input(zone, streets, [], { point: false, slab: false, L: false, U: true });
    const r = withSite(inp.site, 'targets', inp.fh, () => ensembleSearch(inp, { keep: 8 }));
    // liegendes U (tiefe Grundstücke, Rückgebäude an der hinteren Grenze) ist eine eigene Figur – geprüft wird das U an der Straße
    const us = r.ensembles.flatMap((x) => x.houses).filter((h) => h.kind === 'U' && !h.role.id.startsWith('liegendesU'));
    expect(us.length).toBeGreaterThan(0);
    for (const h of us) {
      expect(h.bars).toHaveLength(3);
      expect(h.points).toHaveLength(4);
      // Rücken an der Straße (y = −35 plus Rand), Schenkel nach Norden
      expect(Math.min(...h.bars[0].map((p) => p.y))).toBeLessThan(-25);
      const [l, rr] = [h.bars[1], h.bars[2]].map((q) => Math.min(...q.map((p) => p.x)));
      expect(Math.abs(rr - l) - 12).toBeGreaterThanOrEqual(12 - 0.01);
    }
  });

  it('Kopf: vorgegebener Umriss in den Fluchten der Spitze wird Kandidat', () => {
    const tip = [{ x: 0, y: 0 }, { x: 90, y: 0 }, { x: 95, y: 60 }, { x: 67.7, y: 86.7 }];
    const st = [{ a: tip[3], b: tip[0], half: 6 }, { a: tip[0], b: tip[1], half: 6 }];
    const inp = input(tip, st);
    // Fünfeck an der Spitze (0,0): zwei Kanten in den Straßenfluchten
    const head = [{ x: 10, y: 5 }, { x: 26, y: 5 }, { x: 28, y: 15 }, { x: 22, y: 22 }, { x: 14, y: 13 }];
    inp.headShapes = [head];
    // seit A9 (Kopf als Gelenk, 15.12.2026) steht der freie Kopf hinter den Winkeln – geprüft wird, dass er Kandidat ist
    const r = withSite(inp.site, 'targets', inp.fh, () => ensembleSearch(inp, { keep: 40 }));
    const heads = r.ensembles.flatMap((x) => x.houses).filter((h) => h.role.kind === 'head');
    expect(heads.some((h) => h.bars[0] === head || h.bars[0].every((p, i) => p.x === head[i].x && p.y === head[i].y))).toBe(true);
  });

  it('Tiefe nach Orientierung (Nutzer 14.12.2026): Fassaden Ost/West tiefer als Süd/Nord, je Schenkel eigene Tiefe', () => {
    const inp = input(zone, streets);
    // Norden = +y: Achse 90° (Nord–Süd, Fassaden Ost/West) tief, Achse 0° (Ost–West, Fassaden Süd/Nord) schlank
    expect(depthFor(inp, 90)).toBe(13);
    expect(depthFor(inp, 0)).toBe(11);
    expect(depthFor(inp, 45)).toBe(12);
    expect(depthFor({ ...inp, depthSpread: 0 }, 0)).toBe(12);
    const r = withSite(inp.site, 'targets', inp.fh, () => ensembleSearch(inp, { keep: 8 }));
    const multi = r.ensembles.flatMap((x) => x.houses).filter((h) => h.kind === 'L' || h.kind === 'U');
    expect(multi.length).toBeGreaterThan(0);
    for (const h of multi) {
      expect(h.widths).toHaveLength(h.bars.length);
      // rechtwinklige Schenkel im Rechteck: einer Ost–West, einer Nord–Süd
      expect(new Set(h.widths)).toEqual(new Set([11, 13]));
    }
  });

  it('Laufzeit: Rechteck unter 300 ms', () => {
    const inp = input(zone, streets);
    const t0 = performance.now();
    withSite(inp.site, 'targets', inp.fh, () => ensembleSearch(inp));
    expect(performance.now() - t0).toBeLessThan(300);
  });
});

// E4 (Dok. 121): die Ensembles als abrufbare Varianten des Generators – Grundrisse, Abstandsflächen und Ziel wie sonst
describe('Generator-Variante (ensembleVariant)', () => {
  const trapez = { id: 'z', type: 'zone', footprint: { type: 'polygon', polygon: [{ x: -60, y: -40 }, { x: 60, y: -40 }, { x: 35, y: 40 }, { x: -45, y: 40 }] }, transformation: { position: { x: 0, y: 0 }, rotation: 0 }, properties: { streetHalfWidths: [6, 0, 6, 0] } };
  const inputs = (v: number) => ({ setbackRules: { enabled: true, factor: 0.4, minDepth: 3 }, targetFloorAreaRatio: 1.6, averageNumberOfFloorsMin: 3, averageNumberOfFloorsMax: 7, ensembleVariant: v });
  // Angebot 1 und 3 = Ensemble 1 und 2 (Dok. 125 Stufe 3: Angebot 2 ist die Einzeltypologie)
  it('Ensemble 1 und 2: Gebäude mit Wohnungen, ohne Verstöße, Ziel auf 5 %, aneinanderstoßende Häuser als Komplex', async () => {
    const { generateOnParcel, buildingTotals } = await import('../src/index.js');
    for (const v of [1, 3]) {
      const res = generateOnParcel({ generativeZone: trapez, inputs: inputs(v), plotraObjects: [], contextBuildings: [], seed: 0, variation: 0, deferGarage: true } as never);
      const bs = res.plotraObjects.filter((o: { type: string }) => o.type === 'building');
      // Variante 1 ist der offene Ring (ein U, 15.12.2026): stumpfe Innenecken sind nach HBO zulässig, die Prüfung verwarf ihn früher
      expect(bs.length).toBeGreaterThan(0);
      const gfa = bs.reduce((s: number, b: never) => s + (buildingTotals(b).gfa ?? 0), 0);
      expect(Math.abs(gfa / 8000 - 1.6)).toBeLessThan(0.08);
      expect(bs.reduce((s: number, b: never) => s + (buildingTotals(b).units ?? 0), 0)).toBeGreaterThan(50);
      expect(res.messages.some((m: { message: string }) => /violate/.test(m.message))).toBe(false);
    }
  });
});

// Dok. 125 Stufe 2: die Ensemble-Suche kennt die Hauptnutzung der Zone – Tiefe nach Nutzung, Regeln nach Nutzung gewichtet, eine
// Komposition nur mit Grundrissen der Nutzung
describe('Ensemble mit Nutzung (Dok. 125 Stufe 2)', () => {
  const zone = { id: 'z', type: 'zone', footprint: { type: 'polygon', polygon: [{ x: -50, y: -35 }, { x: 50, y: -35 }, { x: 50, y: 35 }, { x: -50, y: 35 }] }, transformation: { position: { x: 0, y: 0 }, rotation: 0 }, properties: { streets: [{ a: 0, half: 10 }] } };
  const gen = async (use: string, v: number) => {
    const { generateOnParcel, buildingTotals } = await import('../src/index.js');
    const inputs = { setbackRules: { enabled: true, factor: 0.4, minDepth: 3 }, targetFloorAreaRatio: 1.6, averageNumberOfFloorsMin: 3, averageNumberOfFloorsMax: 7, use, ensembleVariant: v };
    const res = generateOnParcel({ generativeZone: zone, inputs, plotraObjects: [], contextBuildings: [], seed: 0, variation: 0, deferGarage: true } as never);
    const bs = res.plotraObjects.filter((o: { type: string }) => o.type === 'building') as never[];
    const gfa = bs.reduce((s: number, b: never) => s + (buildingTotals(b).gfa ?? 0), 0);
    return { res, bs, far: gfa / 7000 };
  };
  for (const [use, depths] of [['office', [13.5, 16.2, 18.9]], ['hotel', [16.5]], ['student', [15.5]]] as const)
    it(`${use}: Ensembles 1–3 rechtmäßig, mit Grundrissen, Tiefen der Nutzung`, async () => {
      // Angebote 1, 3, 4 = Ensemble 1–3 (Angebot 2 ist die Einzeltypologie)
      for (const v of [1, 3, 4]) {
        const { res, bs, far } = await gen(use, v);
        expect(bs.length).toBeGreaterThan(0);
        expect(res.messages.some((m: { message: string }) => /still violate/.test(m.message))).toBe(false);
        expect(Math.abs(far - 1.6)).toBeLessThan(0.08);
        for (const b of bs as { detailing: { type: string }; footprint: { type: string; width?: number } }[]) {
          expect(b.detailing.type).toBe('detailed');
          if (b.footprint.type === 'polyline') expect(depths.some((d) => Math.abs(d - b.footprint.width!) < 0.6), `${use} V${v} Tiefe ${b.footprint.width}`).toBe(true);
        }
      }
    }, 120_000);
  it('Freiraumregeln (C) für Büro auf ein Viertel, Straßenkante (B) anderthalbfach', async () => {
    const { USE_FACTORS } = await import('../src/siteRules.js');
    expect(USE_FACTORS.buero).toEqual({ B: 1.5, C: 0.25 });
    expect(USE_FACTORS.wohnen).toBeUndefined();
  });
});

// Dok. 125 Stufe 3: ohne Typologiewahl zeigt „Generieren“ der Reihe nach Ensemble 1, die Einzeltypologie, Ensemble 2, Ensemble 3
describe('Angebot ohne Typologiewahl (Dok. 125 Stufe 3)', () => {
  const zone = { id: 'z', type: 'zone', footprint: { type: 'polygon', polygon: [{ x: -50, y: -35 }, { x: 50, y: -35 }, { x: 50, y: 35 }, { x: -50, y: 35 }] }, transformation: { position: { x: 0, y: 0 }, rotation: 0 }, properties: { streets: [{ a: 0, half: 10 }] } };
  const base = { setbackRules: { enabled: true, factor: 0.4, minDepth: 3 }, targetFloorAreaRatio: 1.6, averageNumberOfFloorsMin: 3, averageNumberOfFloorsMax: 7 };
  const run = async (inputs: Record<string, unknown>) => {
    const { generateOnParcel } = await import('../src/index.js');
    const res = generateOnParcel({ generativeZone: zone, inputs, plotraObjects: [], contextBuildings: [], seed: 0, variation: 0, deferGarage: true } as never);
    return { note: res.messages.map((m: { message: string }) => m.message).find((m: string) => /^Composition /.test(m)) ?? null, n: res.plotraObjects.filter((o: { type: string }) => o.type === 'building').length };
  };
  it('Reihenfolge Ensemble, Einzeltypologie, Ensemble, Ensemble, dann von vorn', async () => {
    const notes = [];
    for (const v of [1, 2, 3, 4, 5]) notes.push((await run({ ...base, ensembleVariant: v })).note);
    expect(notes[0]).toMatch(/^Composition 1 of 4: urban ensemble/);
    expect(notes[1]).toMatch(/^Composition 2 of 4: single typology/);
    expect(notes[2]).toMatch(/^Composition 3 of 4: urban ensemble/);
    expect(notes[3]).toMatch(/^Composition 4 of 4: urban ensemble/);
    expect(notes[4]).toBe(notes[0]);
  }, 120_000);
  it('gewählte Typologie: bisherige Suche, kein Ensemble', async () => {
    const r = await run({ ...base, slabBuildings: true, ensembleVariant: 1 });
    expect(r.note).toBeNull();
    expect(r.n).toBeGreaterThan(0);
  }, 60_000);
  it('ohne Angebotsnummer (andere Aufrufer): bisherige Suche', async () => {
    expect((await run(base)).note).toBeNull();
  }, 60_000);
});
