import { describe, expect, it } from 'vitest';
import type { BuildingObject } from '../types';
import fx from './__fixtures__/darmstadtHaus3.json';
import { applyTeilungVolumes, regenerateBuilding, ringMinWidth } from '@plotra/engine';
import { commitTeilung, cutSnap, cutUnit, previewCut, splitUnit, divisionSegments, divisionVertices, offsetAcross, previewMoves, retypeOutOfRange, snapDivision, vertexMoves } from './divisionEdit';

const R = (x0: number, y0: number, x1: number, y1: number) => [{ x: x0, y: y0 }, { x: x1, y: y0 }, { x: x1, y: y1 }, { x: x0, y: y1 }];
// drei Wohnungen: a 0–6, b 6–12 (unten), c oben über a und b, mit 0,5 m Streifen (Eckabschnitt) zwischen unten und oben
const building = (): BuildingObject =>
  ({
    id: 'b',
    type: 'building',
    footprint: { type: 'polyline', points: [], width: 10 },
    transformation: { position: { x: 0, y: 0 }, rotation: 0 },
    properties: {},
    detailing: {
      type: 'detailed',
      facadeAlignment: 'center',
      blocks: [
        {
          centerline: [{ x: 0, y: 5 }, { x: 12, y: 5 }],
          teilung: {
            schema: 'plotra-teilung/1',
            revision: 1,
            cores: [],
            fields: [
              { id: 'a', coreId: '', unitType: '1-bed', rects: [R(0, 0, 6, 8)], nominalAreaM2: 60 },
              { id: 'b', coreId: '', unitType: '1-bed', rects: [R(6, 0, 12, 8)], nominalAreaM2: 60 },
              { id: 'c', coreId: '', unitType: '3-bed', rects: [R(0, 8.5, 12, 14)], nominalAreaM2: 88 }
            ],
            typologyId: 't',
            variantId: '1'
          }
        }
      ]
    }
  }) as unknown as BuildingObject;

describe('Wohnungsteilung bearbeiten', () => {
  it('findet Grenzen zwischen Wohnungen, auch über einen schmalen Streifen (in dessen Mitte)', () => {
    const segs = divisionSegments(building(), 0);
    const ab = segs.find((s) => s.fields.join() === 'a,b')!;
    expect(ab).toBeDefined();
    expect([ab.a.x, ab.b.x]).toEqual([6, 6]);
    expect([Math.min(ab.a.y, ab.b.y), Math.max(ab.a.y, ab.b.y)]).toEqual([0, 8]);
    const ac = segs.find((s) => s.fields.join() === 'a,c')!;
    expect(ac.a.y).toBeCloseTo(8.25, 6);
    expect(segs.find((s) => s.fields.join() === 'b,c')).toBeDefined();
    // Eckpunkte: Enden der Grenzen, auf 1 cm zusammengefasst
    const vs = divisionVertices(segs);
    expect(vs.some((v) => v.segments.length >= 2)).toBe(true);
  });

  it('Grenze a|b verschieben: Vorschau mit neuen Breiten, zu schmal wird abgelehnt', () => {
    const b = building();
    const ab = divisionSegments(b, 0).find((s) => s.fields.join() === 'a,b')!;
    const off = offsetAcross(ab, { x: 1, y: 0 });
    const r = previewMoves(b, 0, [{ a: ab.a, b: ab.b, offset: off }]);
    if ('error' in r) throw new Error(r.error);
    const xs = (id: string) => r.teilung.fields.find((f) => f.id === id)!.rects.flat().map((p) => p.x);
    expect(Math.max(...xs('a'))).toBe(7);
    expect(Math.min(...xs('b'))).toBe(7);
    // b behielte 0,5 m: über die Fläche (Überstreichen) zu klein
    expect(previewMoves(b, 0, [{ a: ab.a, b: ab.b, offset: offsetAcross(ab, { x: 5.5, y: 0 }) }])).toEqual({ error: 'too-small' });
  });

  it('Grenze über dem Streifen verschieben: beide Kanten springen auf die neue Linie', () => {
    const b = building();
    const ac = divisionSegments(b, 0).find((s) => s.fields.join() === 'a,c')!;
    const r = previewMoves(b, 0, [{ a: ac.a, b: ac.b, offset: offsetAcross(ac, { x: 0, y: 1 }) }]);
    if ('error' in r) throw new Error(r.error);
    const ys = (id: string) => r.teilung.fields.find((f) => f.id === id)!.rects.map((q) => [Math.min(...q.map((p) => p.y)), Math.max(...q.map((p) => p.y))]);
    expect(ys('a')).toEqual([[0, 9.25]]);
    // c: nur das Stück über a wandert (an den Enden der Grenze geteilt)
    expect(ys('c').some(([y0]) => Math.abs(y0! - 9.25) < 1e-6)).toBe(true);
  });

  it('L-Wohnung am Kern (Nutzer 9.12.2026): Grenze über das schmale Stück hinaus bis an den Kern und weiter', () => {
    const b = building();
    const t = (b.detailing as unknown as { blocks: { teilung: { cores: unknown[]; fields: { id: string; rects: unknown[] }[] } }[] }).blocks[0]!.teilung;
    // a mit schmalem Streifen 6–7 × 4–8 neben einem Kern 6–9 × 0–4, b daneben 7–12 × 4–8 und 9–12 × 0–4
    t.cores = [{ id: 'k', rect: R(6, 0, 9, 4), kind: 'stair' }];
    t.fields[0]!.rects = [R(0, 0, 6, 8), R(6, 4, 7, 8)];
    t.fields[1]!.rects = [R(7, 4, 12, 8), R(9, 0, 12, 4)];
    const ab = divisionSegments(b, 0).find((s) => s.fields.join() === 'a,b' && Math.abs(s.a.x - 7) < 1e-6)!;
    expect(ab).toBeDefined();
    const go = (dx: number) => previewMoves(b, 0, [{ a: ab.a, b: ab.b, offset: offsetAcross(ab, { x: dx, y: 0 }) }]);
    const xs = (r: ReturnType<typeof go>, id: string) => ('error' in r ? [] : r.teilung.fields.find((f) => f.id === id)!.rects.flat().map((p) => p.x));
    const toCore = go(-1);
    expect('error' in toCore).toBe(false);
    expect(Math.min(...xs(toCore, 'b'))).toBe(6);
    const beyond = go(-3);
    expect('error' in beyond).toBe(false);
    expect(Math.min(...xs(beyond, 'b'))).toBe(4);
    expect(Math.max(...xs(beyond, 'a'))).toBe(6);
  });

  it('Eckpunkt: jede Grenze wandert um ihren Anteil quer zu ihr', () => {
    const segs = divisionSegments(building(), 0);
    const v = divisionVertices(segs).find((x) => x.segments.length >= 2)!;
    const moves = vertexMoves(v, segs, { x: 0.5, y: 0 });
    expect(moves.length).toBe(v.segments.length);
    expect(moves.some((m) => Math.abs(Math.abs(m.offset) - 0.5) < 1e-9)).toBe(true);
  });

  it('verschobene Wohnung außerhalb der Spanne ihres Typs bekommt den Typ nach Fläche', () => {
    const t = (building().detailing as any).blocks[0].teilung;
    // a: 6 × 8 = 48 m² brutto × 0,95 ≈ 46 m² – als 1-bed (52–70) zu klein → Studio; c (66 m² × 0,95) bleibt nicht 3-bed
    const r = retypeOutOfRange(t, ['a', 'c'], 0.95);
    expect(r.fields.find((f: any) => f.id === 'a')!.unitType).toBe('Studio');
    expect(r.fields.find((f: any) => f.id === 'b')!.unitType).toBe('1-bed');
    expect(r.fields.find((f: any) => f.id === 'c')!.unitType).toBe('1-bed');
    // innerhalb der Spanne bleibt der Typ
    expect(retypeOutOfRange(t, ['b'], 1.2)).toBe(t);
  });

  it('Raster 12,5 cm, mit Alt 1 cm', () => {
    expect(snapDivision(0.33)).toBe(0.375);
    expect(snapDivision(0.333, true)).toBeCloseTo(0.33, 9);
  });

  // Eckabschnitt (Nutzer 12.12.2026): Wohnung mit schrägen Kacheln – Grenze verschieben, teilen und Schnittlinie gehen trotzdem
  const corner = (): BuildingObject => {
    const b = building() as unknown as { detailing: { blocks: { teilung: { fields: { id: string; rects: { x: number; y: number }[][]; unitType: string; coreId: string; nominalAreaM2: number }[] } }[] } };
    b.detailing.blocks[0]!.teilung.fields = [
      { id: 'a', coreId: '', unitType: '2-bed', rects: [[{ x: 0, y: 0 }, { x: 8, y: 0 }, { x: 10, y: 9 }, { x: 0, y: 9 }]], nominalAreaM2: 80 },
      { id: 'b', coreId: '', unitType: '4-bed', rects: [[{ x: 8, y: 0 }, { x: 24, y: 0 }, { x: 22, y: 9 }, { x: 10, y: 9 }]], nominalAreaM2: 126 }
    ];
    return b as unknown as BuildingObject;
  };

  it('schräge Grenze am Eckabschnitt lässt sich verschieben', () => {
    const b = corner();
    const seg = divisionSegments(b, 0)[0]!;
    expect(seg).toBeTruthy();
    const r = previewMoves(b, 0, [{ a: seg.a, b: seg.b, offset: 1 }]);
    const back = previewMoves(b, 0, [{ a: seg.a, b: seg.b, offset: -1 }]);
    expect('error' in back, JSON.stringify(back).slice(0, 200)).toBe(false);
    expect('error' in r, JSON.stringify(r).slice(0, 200)).toBe(false);
  });

  it('Wohnung mit schrägen Kacheln teilen und per Schnittlinie schneiden', () => {
    const b = corner();
    const r = splitUnit(b, 0, 1);
    expect('error' in r, JSON.stringify(r).slice(0, 200)).toBe(false);
    if (!('error' in r)) expect(r.teilung.fields).toHaveLength(3);
    // Schnittlinie von Kontur zu Kontur der Wohnung b (unten y = 0, oben y = 9)
    const c = cutUnit(b, 0, 1, { x: 16, y: 0 }, { x: 16, y: 9 });
    expect('error' in c, JSON.stringify(c).slice(0, 200)).toBe(false);
    if (!('error' in c)) expect(c.teilung.fields).toHaveLength(3);
    // an der schrägen Kante entlang bliebe ein Keil unter 12 m² – abgelehnt
    expect(cutUnit(b, 0, 1, { x: 8.2, y: 0 }, { x: 10.2, y: 9 })).toHaveProperty('error');
  });

  // Darmstadt Bezirk 5, Haus 3, 1. OG (staging, Nutzer 13.12.2026): Eckwohnung 4-Zi aus zwei schiefen Kacheln; `after` ist der Stand
  // nach der früheren Teilung mit Keilen
  const haus3 = () => JSON.parse(JSON.stringify(fx.before)) as BuildingObject;
  const haus3after = () => JSON.parse(JSON.stringify(fx.after)) as BuildingObject;
  const fields = (b: BuildingObject) => (b as unknown as { detailing: { blocks: { teilung: { fields: { id: string; rects: { x: number; y: number }[][] }[] } }[] } }).detailing.blocks[0]!.teilung.fields;

  it('Haus 3: „Wohnung teilen“ liefert zwei saubere Teile ohne Streifen', () => {
    const r = splitUnit(haus3(), 0, 0);
    if ('error' in r) throw new Error(r.error);
    const parts = r.teilung.fields.filter((f) => f.id.startsWith('f0'));
    expect(parts).toHaveLength(2);
    for (const f of parts) for (const ring of f.rects) expect(ringMinWidth(ring)).toBeGreaterThan(2.2);
  });

  it('Haus 3: jede Grenze und jeder Eckpunkt lässt sich verschieben – vor und nach der früheren Teilung', () => {
    const split = splitUnit(haus3(), 0, 0);
    if ('error' in split) throw new Error(split.error);
    for (const b of [haus3(), split.building, haus3after()]) {
      const segs = divisionSegments(b, 0);
      for (const s of segs)
        for (const off of [0.125, 0.25, 0.5, 1, -0.125, -0.25, -0.5, -1]) {
          const r = previewMoves(b, 0, [{ a: s.a, b: s.b, offset: off }]);
          // „lässt sich nicht verschieben“ nie; nach der alten Teilung darf ein Keil höchstens „in zwei Stücke“ melden
          expect('error' in r ? r.error : 'ok', `${s.fields.join('|')} ${off}`).not.toBe('no-boundary');
        }
      for (const v of divisionVertices(segs))
        for (const d of [{ x: 0.5, y: 0 }, { x: -0.5, y: 0 }, { x: 0, y: 0.5 }, { x: 0, y: -0.5 }]) {
          const r = previewMoves(b, 0, vertexMoves(v, segs, d));
          expect('error' in r ? r.error : 'ok').not.toBe('no-boundary');
        }
    }
    // nach der neuen Teilung gelingt jede dieser Verschiebungen
    const segs = divisionSegments(split.building, 0);
    for (const s of segs)
      for (const off of [0.125, -0.125, 1, -1]) expect('error' in previewMoves(split.building, 0, [{ a: s.a, b: s.b, offset: off }])).toBe(false);
  });

  it('Schnittlinie rastet ein: Eckpunkt, rechtwinklig zur Anfangskante, sonst Kantenpunkt auf 12,5 cm', () => {
    const b = haus3();
    // nahe der Ecke (5.323, -5.912) der Eckwohnung: Eckpunkt
    const v = cutSnap(b, [0], { x: 5.2, y: -5.85 }, 0.3)!;
    expect(v.kind).toBe('vertex');
    expect(v.p).toEqual({ x: 5.323, y: -5.912 });
    // ohne Eckpunkt im Fangradius: Punkt auf der Unterkante von f0, 12,5 cm vom nächsten Eckpunkt aus gerastet
    const a = cutSnap(b, [0], { x: 1.5, y: -5.2 }, 0.3)!;
    expect(a.kind).toBe('edge');
    expect(a.unitIndex).toBe(0);
    const d = Math.min(Math.hypot(a.p.x + 2.56, a.p.y + 4.556), Math.hypot(a.p.x - 5.323, a.p.y + 5.912));
    expect(Math.abs(d / 0.125 - Math.round(d / 0.125))).toBeLessThan(1e-6);
    // Ende nahe der Senkrechten auf der Oberkante der Kachel: rastet rechtwinklig ein
    const el = Math.hypot(a.edge[1].x - a.edge[0].x, a.edge[1].y - a.edge[0].y);
    const u = { x: (a.edge[1].x - a.edge[0].x) / el, y: (a.edge[1].y - a.edge[0].y) / el };
    const guess = { x: a.p.x - u.y * 5.3, y: a.p.y + u.x * 5.3 };
    const e = cutSnap(b, [0], { x: guess.x + 0.12, y: guess.y }, 0.3, a)!;
    expect(e.kind).toBe('square');
    const ang = Math.abs(((e.p.x - a.p.x) * u.x + (e.p.y - a.p.y) * u.y) / Math.hypot(e.p.x - a.p.x, e.p.y - a.p.y));
    expect(ang).toBeLessThan(1e-4);
    // weit weg von der Kontur: das Ende liegt trotzdem auf ihr
    const far = cutSnap(b, [0], { x: 20, y: 20 }, 0.3, a)!;
    expect(far).toBeTruthy();
    // Vorschau und Übernahme: nur die getroffene Kachel wird geteilt, keine schmalen Stücke
    const pv = previewCut(b, 0, 0, a.p, e.p);
    if ('error' in pv) throw new Error(pv.error);
    for (const f of pv.teilung.fields.filter((f) => pv.fields.includes(f.id))) for (const ring of f.rects) expect(ringMinWidth(ring)).toBeGreaterThan(2);
    const c = cutUnit(b, 0, 0, a.p, e.p);
    expect('error' in c).toBe(false);
    expect(fields(b)).toHaveLength(3);
  });

  it('Haus 3 mit Volumen: nach dem Ziehen der Grenze über die Fuge folgen die Wohnungsvolumen (nicht nur die Typen)', () => {
    const res = regenerateBuilding({ building: haus3(), options: {} } as never);
    let b = res.plotraObjects!.find((o) => o.type === 'building') as unknown as BuildingObject;
    (b as unknown as { detailing: { blocks: { teilung: unknown }[] } }).detailing.blocks[0]!.teilung = JSON.parse(JSON.stringify((fx.before as unknown as { detailing: { blocks: { teilung: unknown }[] } }).detailing.blocks[0]!.teilung));
    b = applyTeilungVolumes(b as never, 0) as unknown as BuildingObject;
    const nia = (x: BuildingObject) =>
      ((x.detailing as unknown as { meshDatas: { properties: { type: string; blockIndex: number; floorIndex: number; netInternalArea: number } }[] }).meshDatas ?? [])
        .filter((m) => m.properties.type === 'apartment' && m.properties.blockIndex === 0 && m.properties.floorIndex === 1)
        .map((m) => m.properties.netInternalArea);
    const sp = splitUnit(b, 0, 0);
    if ('error' in sp) throw new Error(sp.error);
    const [a0, b0] = nia(sp.building);
    const seg = divisionSegments(sp.building, 0).find((s) => s.fields.join() === 'f0,f0.2')!;
    for (const off of [2, -2]) {
      const p = previewMoves(sp.building, 0, [{ a: seg.a, b: seg.b, offset: off }]);
      if ('error' in p) throw new Error(p.error);
      const [a1, b1] = nia(commitTeilung(sp.building, 0, p.teilung));
      // rund 2 m × 8 m wechseln die Wohnung, die Summe bleibt
      expect(Math.abs(a1! - a0!), `${off}`).toBeGreaterThan(10);
      expect(a1! + b1!).toBeCloseTo(a0! + b0!, 0);
    }
  });
});
