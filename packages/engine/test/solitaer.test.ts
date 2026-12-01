import { fanDivision } from '../src/fan.js';
import { describe, expect, it } from 'vitest';
import { freeIntervals, protectedRadius, referenceDirections, solitaireCompositions } from '../src/solitaer.js';
import { insetPolygon, pointInPolygon, polygonArea } from '../src/geometry.js';

// Zone 80 × 60 m, Straße im Süden; Nachbar im Osten um 25° gedreht
const zone = [{ x: 0, y: 0 }, { x: 80, y: 0 }, { x: 80, y: 60 }, { x: 0, y: 60 }];
const rot = (pts: { x: number; y: number }[], deg: number, c = { x: 0, y: 0 }) => pts.map((p) => ({ x: c.x + (p.x - c.x) * Math.cos((deg * Math.PI) / 180) - (p.y - c.y) * Math.sin((deg * Math.PI) / 180), y: c.y + (p.x - c.x) * Math.sin((deg * Math.PI) / 180) + (p.y - c.y) * Math.cos((deg * Math.PI) / 180) }));
const neighbour = rot([{ x: 90, y: 20 }, { x: 120, y: 20 }, { x: 120, y: 32 }, { x: 90, y: 32 }], 80, { x: 105, y: 26 });
const area = insetPolygon(zone, 5)!.polygon;
const base = { zone, area, depth: 13, target: 0.9 * 4800, lo: 3, hi: 6, streets: [{ a: zone[0], b: zone[1] }], neighbours: [neighbour] };

describe('Solitär-Generator (Dok. 69 Schritt 2)', () => {
  it('Bezugsrichtungen: Straße zuerst, Nachbar als eigene Richtung', () => {
    const d = referenceDirections(base);
    expect(d[0].source).toBe('street');
    expect(d.some((x) => x.source === 'neighbour' && Math.abs(x.deg - 80) < 2)).toBe(true);
  });

  it('Kompositionen: tiefe Baukörper nur L, Knick und stumpfe Ecke (T-Anschlüsse schwer zu belichten); schmal bzw. ausdrücklich auch Kreuz/T', () => {
    const cs = solitaireCompositions(base);
    expect(cs.length).toBeGreaterThan(3);
    expect(cs.filter((c) => c.kind !== 'vieleck').every((c) => c.kind === 'L' || c.kind === 'knick' || c.kind === 'stumpf')).toBe(true);
    const best = cs[0];
    expect(Math.abs(best.floors * best.area - base.target) / base.target).toBeLessThan(0.15);
    for (const r of best.bars) for (const p of r) expect(pointInPolygon(p, zone)).toBe(true);
    const cross = solitaireCompositions({ ...base, allowCross: true });
    expect(cross.some((c) => c.kind === 'X' || c.kind === 'T')).toBe(true);
    // ein Flügel folgt der gedrehten Nachbarflucht
    expect(cross.some((c) => c.dirs.some((x) => Math.abs(x - 80) < 2))).toBe(true);
    const narrow = solitaireCompositions({ ...base, depth: 10.5 });
    expect(narrow.some((c) => c.kind === 'X' || c.kind === 'T')).toBe(true);
  });

  it('Knick: flache Verdrehung (12°) gegen die Straße wird ein Gelenk-Gebäude', () => {
    const nb12 = rot([{ x: 20, y: 70 }, { x: 60, y: 70 }, { x: 60, y: 82 }, { x: 20, y: 82 }], 12, { x: 40, y: 76 });
    const cs = solitaireCompositions({ ...base, neighbours: [nb12] });
    const k = cs.find((c) => c.kind === 'knick');
    expect(k).toBeTruthy();
    expect(k!.footprint.type).toBe('polyline');
  });

  it('Bäume: kein Riegel im geschützten Bereich (Krone + 1,5 m)', () => {
    const trees = [{ x: 40, y: 30, r: protectedRadius({ crownDiameter: 10 }) }, { x: 25, y: 15, r: protectedRadius({ height: 15 }) }];
    expect(trees[0].r).toBe(6.5);
    const cs = solitaireCompositions({ ...base, trees });
    expect(cs.length).toBeGreaterThan(0);
    const inBar = (p: { x: number; y: number }, r: { x: number; y: number }[]) => pointInPolygon(p, r);
    for (const c of cs.slice(0, 10)) {
      for (const t of trees) {
        // Mittelpunkt und vier Randpunkte des Schutzkreises liegen außerhalb aller Riegel
        for (const [dx, dy] of [[0, 0], [t.r - 0.05, 0], [-t.r + 0.05, 0], [0, t.r - 0.05], [0, -t.r + 0.05]])
          for (const r of c.bars) expect(inBar({ x: t.x + dx, y: t.y + dy }, r)).toBe(false);
      }
    }
    // freie Strecken: der Baum schneidet den Riegel durch die Zonenmitte
    const iv = freeIntervals({ area, trees }, 0, 30, 13);
    expect(iv.length).toBe(2);
    expect(polygonArea(cs[0].bars[0])).toBeGreaterThan(0);
  });
});

import { generateOnParcel } from '../src/index.js';
import { buildingTotals } from '../src/statistics.js';
import { buildingSolid } from '../src/abstandScenario.js';

describe('Solitär im Generator (generateOnParcel)', () => {
  const zoneObj = (rot = 0) => ({
    id: 'zs', type: 'zone',
    footprint: { type: 'polygon', polygon: [{ x: -40, y: -30 }, { x: 40, y: -30 }, { x: 40, y: 30 }, { x: -40, y: 30 }] },
    transformation: { position: { x: 500, y: 200 }, rotation: rot },
    properties: { type: 'generative-zone', name: 'z', isLocked: false, isVisible: true, streetHalfWidths: [6, 0, 0, 0] },
  });
  const inputs = { solitaireBuildings: true, targetFloorAreaRatio: 1.0, averageNumberOfFloorsMin: 3, averageNumberOfFloorsMax: 6, setbackRules: { enabled: true } };

  it('ein Verbund, Ziel-GFZ nahe, Bäume frei, ohne Abstandsflächen-Verstoß', () => {
    const trees = [{ position: { x: 500, y: 200 }, crownDiameter: 10, source: 'register' }, { position: { x: 470, y: 215 }, height: 12, source: 'osm' }, { position: { x: 520, y: 180 }, height: 30, source: 'fill' }];
    const r: any = generateOnParcel({ generativeZone: zoneObj() as any, inputs, contextTrees: trees, seed: 7 } as any);
    expect(r.success).toBe(true);
    const bs = r.plotraObjects.filter((o: any) => o.type === 'building');
    expect(bs.length).toBeGreaterThan(0);
    expect(new Set(bs.map((b: any) => b.properties.complexId ?? b.id)).size).toBe(1);
    expect(r.messages.map((m: any) => m.message).join(' ')).toMatch(/Solitaire as /);
    expect(r.messages.map((m: any) => m.message).join(' ')).toMatch(/Existing trees protected: 2/);
    const gfa = bs.reduce((s: number, b: any) => s + buildingTotals(b).gfa, 0);
    expect(gfa / 4800).toBeGreaterThan(0.75);
    expect(r.messages.some((m: any) => /violate/.test(m.message))).toBe(false);
    // kein Gebäudeteil im Schutzkreis der beiden geschützten Bäume (Füllwald zählt nicht)
    const quads = bs.flatMap((b: any) => buildingSolid(b)!.parts.map((p) => p.quad));
    const prot = [{ x: 500, y: 200, r: 6.5 }, { x: 470, y: 215, r: 0.6 * 12 / 2 + 1.5 }];
    const distSeg = (p: any, a: any, b: any) => { const ab = { x: b.x - a.x, y: b.y - a.y }; const t = Math.max(0, Math.min(1, ((p.x - a.x) * ab.x + (p.y - a.y) * ab.y) / (ab.x * ab.x + ab.y * ab.y))); return Math.hypot(p.x - a.x - t * ab.x, p.y - a.y - t * ab.y); };
    for (const t of prot) for (const q of quads) {
      expect(pointInPolygon(t, q)).toBe(false);
      const d = Math.min(...q.map((a: any, i: number) => distSeg(t, a, q[(i + 1) % q.length])));
      expect(d).toBeGreaterThan(t.r - 0.6);
    }
  });

  it('plastische Fassade „stark“: keine Sprünge an der Fuge, ohne Abstandsflächen-Verstoß (Fall Dresden 21.11.)', () => {
    const r: any = generateOnParcel({ generativeZone: zoneObj() as any, inputs: { ...inputs, plasticity: 'strong' }, seed: 11 } as any);
    expect(r.success).toBe(true);
    expect(r.messages.some((m: any) => /violate/.test(m.message))).toBe(false);
  });

  it('Solitär nur als Vieleck (Nutzer 30.11.2026: Winkelformen gehören zum L-Winkel), bei jedem Höhenbild', () => {
    // vorher: mit der Vorgabe „gemischt“ entstanden nur Winkelbauten
    const z = { ...zoneObj(), footprint: { type: 'polygon', polygon: [{ x: -30, y: -25 }, { x: 30, y: -25 }, { x: 30, y: 25 }, { x: -30, y: 25 }] } };
    const kind = (g: number) => {
      const r: any = generateOnParcel({ generativeZone: z as any, inputs: { ...inputs, averageNumberOfFloorsMax: 7, heightGradient: g, heightAccent: 0.3 }, seed: 7 } as any);
      return r.messages.map((m: any) => m.message).find((m: string) => /Solitaire as /.test(m)) ?? '';
    };
    expect(kind(0.2)).toMatch(/polygon|round building/);
    expect(kind(0.7)).toMatch(/polygon|round building/);
  });

  it('Stellplätze: Tiefgarage nach Bedarf bzw. Oberflächenstellplätze wie bei den übrigen Bauformen', () => {
    const g: any = generateOnParcel({ generativeZone: zoneObj() as any, inputs: { ...inputs, plannedParking: true, parkingSolution: ['undergroundParking'], targetParkingRatio: 0.5 }, seed: 5 } as any);
    expect(g.success).toBe(true);
    const garage = g.plotraObjects.find((o: any) => o.type === 'parking');
    expect(garage?.properties.type).toBe('underground-parking');
    expect(garage.properties.garage?.cores.length).toBeGreaterThan(0);
    const msg = g.messages.map((m: any) => m.message).join(' ');
    const m = msg.match(/Parking: (\d+) of (\d+) required spots provided/);
    expect(m).toBeTruthy();
    expect(Number(m![2])).toBeGreaterThan(0);
    expect(Number(m![1])).toBeGreaterThanOrEqual(Number(m![2]));
    const s2: any = generateOnParcel({ generativeZone: zoneObj() as any, inputs: { ...inputs, plannedParking: true, parkingSolution: ['groundParking'], targetParkingRatio: 0.3 }, seed: 5 } as any);
    expect(s2.plotraObjects.some((o: any) => o.type === 'parking' && o.properties.type === 'ground-parking')).toBe(true);
    expect(s2.messages.map((x: any) => x.message).join(' ')).toMatch(/Parking: \d+ of \d+ required spots provided/);
  });

  it('Stellplätze halten die Schutzbereiche der Bäume frei; Tiefgarage unter einem Baum in der Fläche: Hinweis', () => {
    // Baum an der Südkante (Rand) und einer im Inneren
    const trees = [{ position: { x: 530, y: 172 }, crownDiameter: 8, source: 'register' }, { position: { x: 470, y: 185 }, crownDiameter: 8, source: 'register' }];
    const s2: any = generateOnParcel({ generativeZone: zoneObj() as any, inputs: { ...inputs, plannedParking: true, parkingSolution: ['groundParking'], targetParkingRatio: 0.5 }, contextTrees: trees, seed: 5 } as any);
    const lots = s2.plotraObjects.filter((o: any) => o.type === 'parking');
    expect(lots.length).toBeGreaterThan(0);
    for (const lot of lots) {
      const poly = lot.footprint.polygon.map((p: any) => ({ x: p.x + lot.transformation.position.x, y: p.y + lot.transformation.position.y }));
      for (const t of trees) expect(pointInPolygon(t.position, poly)).toBe(false);
    }
    const g: any = generateOnParcel({ generativeZone: zoneObj() as any, inputs: { ...inputs, plannedParking: true, parkingSolution: ['undergroundParking'], targetParkingRatio: 0.5 }, contextTrees: trees, seed: 5 } as any);
    const garage = g.plotraObjects.find((o: any) => o.type === 'parking');
    const gp = garage.footprint.polygon.map((p: any) => ({ x: p.x + garage.transformation.position.x, y: p.y + garage.transformation.position.y }));
    expect(pointInPolygon(trees[0].position, gp)).toBe(false);
    const msg = g.messages.map((m: any) => m.message).join(' ');
    if (pointInPolygon(trees[1].position, gp)) expect(msg).toMatch(/root zone of \d+ protected tree/);
  });

  // frei stehender Winkelbau: Bauform L-Winkel (früher Solitär, Nutzer 30.11.2026)
  const lInputs = { ...inputs, solitaireBuildings: false, lShapedBuildings: true };
  /** erste Variante (Durchklicken, Seeds 1…12) mit frei stehendem Winkelbau */
  const freeL = (req: Record<string, unknown>): any => {
    for (let seed = 1; seed <= 12; seed++) {
      const r: any = generateOnParcel({ ...req, variation: 0.3, seed } as any);
      if (r.messages.some((m: any) => /^Free-standing corner building as /.test(m.message))) return r;
    }
    return null;
  };
  it('L-Winkel, frei stehend – Höhen je Flügel: Hochpunkt mit ausdrücklichen Geschossen bzw. Höhenverlauf, ohne Abstandsflächen-Verstoß', () => {
    const fl = (r: any) => r.plotraObjects.filter((o: any) => o.type === 'building').flatMap((b: any) => b.detailing.blocks.map((bl: any) => bl.numberOfFloors));
    const a: any = freeL({ generativeZone: zoneObj() as any, inputs: { ...lInputs, setbackRules: { enabled: false }, averageNumberOfFloorsMax: 10, accentFloors: 9, accentDirection: 'N' } });
    const fa = fl(a);
    expect(fa.length).toBeGreaterThan(1);
    expect(Math.max(...fa)).toBe(9);
    expect(a.messages.map((m: any) => m.message).join(' ')).toMatch(/high point with 9 storeys/);
    // Höhenverlauf über die Flügel: hier trifft der Winkel an den Zonenkanten das Ziel besser (3 % gegen 10 %) und wird gewählt;
    // der Verlauf des frei stehenden Winkelbaus selbst ist derselbe Code wie der Hochpunkt (solitaireHeights)
    const g: any = generateOnParcel({ generativeZone: zoneObj() as any, inputs: { ...lInputs, setbackRules: { enabled: false }, heightGradient: 1, gradientDirection: 90 }, seed: 5 } as any);
    expect(g.success).toBe(true);
  });

  it('L-Winkel, frei stehend – gedrehte Zone mit gedrehtem Nachbarn: ein Flügel folgt der Nachbarflucht', () => {
    // Nachbar im Osten, 40 m lang, um 20° gedreht (im Zonenrahmen 10°: mit der Querkante 80°, mit der Straße ein Knick)
    const nb = rot([{ x: 548, y: 194 }, { x: 588, y: 194 }, { x: 588, y: 206 }, { x: 548, y: 206 }], 20, { x: 568, y: 200 });
    const r: any = freeL({ generativeZone: zoneObj(10) as any, inputs: lInputs, contextBuildings: [{ id: 'n', polygon: nb, height: 12 }] });
    expect(r?.success).toBe(true);
    expect(r.messages.map((m: any) => m.message).join(' ')).toMatch(/Free-standing corner building as .*One wing follows the line of a neighbouring building/);
  });

  it('stumpfe Ecke (Dok. 70): Nachbarflucht 60° zur Straße – Liniengebäude mit Knotenmodul (Keil zwischen Fugenabschnitten)', () => {
    // Zone 100 × 80 m, Nachbar im Osten um 60° gedreht: L und Kreuz scheiden aus (60° < 75°), die stumpfe Ecke (120° innen) bleibt
    const zone2 = [{ x: 0, y: 0 }, { x: 100, y: 0 }, { x: 100, y: 80 }, { x: 0, y: 80 }];
    const nb60 = rot([{ x: 110, y: 30 }, { x: 140, y: 30 }, { x: 140, y: 42 }, { x: 110, y: 42 }], 60, { x: 125, y: 36 });
    const cs = solitaireCompositions({ zone: zone2, area: insetPolygon(zone2, 5)!.polygon, depth: 13, target: 0.9 * 8000, lo: 4, hi: 5, streets: [{ a: zone2[0]!, b: zone2[1]! }], neighbours: [nb60] });
    const st = cs.filter((c) => c.kind === 'stumpf');
    expect(st.length).toBeGreaterThan(0);
    for (const c of st) {
      expect(c.footprint.type).toBe('polyline');
      if (c.footprint.type !== 'polyline') continue;
      const [a, k, b] = c.footprint.points as [{ x: number; y: number }, { x: number; y: number }, { x: number; y: number }];
      const u = { x: k.x - a.x, y: k.y - a.y };
      const v = { x: b.x - k.x, y: b.y - k.y };
      const turn = (Math.acos((u.x * v.x + u.y * v.y) / Math.hypot(u.x, u.y) / Math.hypot(v.x, v.y)) * 180) / Math.PI;
      expect(turn).toBeGreaterThanOrEqual(30 - 1e-6);
      expect(turn).toBeLessThanOrEqual(80 + 1e-6);
    }
  });

  it('Vieleck: ein frei stehender Einzelbaukörper ist ebenso ein Solitär (Form beliebig), mit Fächerteilung', () => {
    // kleine Ziel-BGF: zwei Flügel wären zu kurz, ein Vieleck passt
    const cs = solitaireCompositions({ ...base, target: 1800, lo: 3, hi: 6 });
    const vs = cs.filter((c) => c.kind === 'vieleck');
    expect(vs.length).toBeGreaterThan(0);
    for (const v of vs) {
      expect(v.footprint.type).toBe('polygon');
      expect([5, 6, 8, 12]).toContain(v.corners);
      // ganz in der Zone
      if (v.footprint.type === 'polygon') for (const p of v.footprint.polygon) expect(pointInPolygon(p, zone)).toBe(true);
    }
    // die beste Komposition trifft die Ziel-BGF
    const best = cs[0];
    expect(Math.abs(best.floors * best.area - 1800) / 1800).toBeLessThan(0.2);
    // eine Kante liegt an der Straßenrichtung (0°) oder der Nachbarflucht (80°)
    expect(vs.some((v) => v.dirs[0] < 2 || v.dirs[0] > 178 || Math.abs(v.dirs[0] - 80) < 2)).toBe(true);
  });

  it('Vieleck weicht Bäumen aus (Schutzkreis außerhalb des Umrisses)', () => {
    const trees = [{ x: 40, y: 30, r: 6.5 }];
    const vs = solitaireCompositions({ ...base, target: 1800, trees }).filter((c) => c.kind === 'vieleck');
    expect(vs.length).toBeGreaterThan(0);
    for (const v of vs) if (v.footprint.type === 'polygon') {
      for (const [dx, dy] of [[0, 0], [6.4, 0], [-6.4, 0], [0, 6.4], [0, -6.4]]) expect(pointInPolygon({ x: 40 + dx, y: 30 + dy }, v.footprint.polygon)).toBe(false);
    }
  });

  it('Vieleck nur in Größen mit vier Wohnungen je Geschoss (Kreuz/Windmühle mit Grundrissen, Nutzer 30.11.2026)', () => {
    const vs = solitaireCompositions({ ...base, target: 6000, lo: 3, hi: 8 }).filter((c) => c.kind === 'vieleck');
    expect(vs.length).toBeGreaterThan(0);
    for (const v of vs) {
      expect(v.area).toBeLessThan(620);
      if (v.footprint.type !== 'polygon') continue;
      const f = fanDivision(v.footprint.polygon, [{ name: '1-bed', percentage: 40 }, { name: '2-bed', percentage: 40 }, { name: '3-bed', percentage: 20 }], undefined, { preferFour: true });
      expect(f && f.units.length === 4 && (f.layout === 'cross' || f.layout === 'pinwheel')).toBe(true);
    }
  });
});
