import { describe, expect, it } from 'vitest';
import {
  applyEdits,
  basePaths,
  bboxFlat,
  chaikinRing,
  circlesPath,
  cleanIsoRings,
  cullPins,
  declutter,
  mergeParallel,
  pinBox,
  ringArea,
  smoothOutline,
  truncateLabel,
  fitView,
  flatPath,
  formatDetour,
  formatMetres,
  formatRoute,
  formatScale,
  isoBounds,
  isoProject,
  layerClipRings,
  lodTolerance,
  niceScale,
  placeLabels,
  pointAlong,
  pointInRing,
  poisInReach,
  ringPointAt,
  routeFor,
  airCounts,
  airDist,
  inAirRing,
  ringLabel,
  axisTier,
  lineTouchesArea,
  networkEmphasis,
  isoLabelItems,
  overlapArea,
  wrapText,
  textWidth,
  boxesOverlap,
  simplifyFlat,
  smoothPath
} from './siteMapDraw';
import { sampleSiteMap } from './__fixtures__/siteMap.sample';
import { EMPTY_EDITS } from './siteMapTypes';

const fmt = (v: number, d: number) => v.toFixed(d).replace('.', ',');

describe('flatPath', () => {
  it('dreht y und skaliert', () => {
    expect(flatPath([0, 0, 10, 5], false)).toBe('M0 0L10 -5');
    expect(flatPath([0, 0, 10, 5, 0, 5], true, 2)).toBe('M0 0L20 -10L0 -10Z');
  });
  it('rundet auf 0,1 und ignoriert zu kurze Folgen', () => {
    expect(flatPath([1.234, -2.345, 3, 4], false)).toBe('M1.2 2.3L3 -4');
    expect(flatPath([1, 2], false)).toBe('');
  });
  it('Kreise als ein Pfad', () => {
    expect(circlesPath([0, 0, 10, 10], 2)).toMatch(/^M-2 0a2 2 0 1 0 4 0a2 2 0 1 0 -4 0M8 -10/);
  });
  it('glatte Linie beginnt und endet an den Punkten', () => {
    const d = smoothPath([0, 0, 10, 0, 20, 10]);
    expect(d.startsWith('M0 0C')).toBe(true);
    expect(d.endsWith('20 -10')).toBe(true);
  });
});

describe('simplifyFlat', () => {
  it('entfernt Punkte auf einer Geraden', () => {
    expect(simplifyFlat([0, 0, 1, 0.01, 2, 0, 3, 0], 0.1)).toEqual([0, 0, 3, 0]);
  });
  it('behält Knicke über der Toleranz', () => {
    expect(simplifyFlat([0, 0, 5, 5, 10, 0], 1)).toEqual([0, 0, 5, 5, 10, 0]);
  });
  it('Ringe behalten mindestens drei Punkte', () => {
    const sq = [0, 0, 10, 0, 10, 10, 0, 10, 0, 0.1];
    const s = simplifyFlat(sq, 0.5, true);
    expect(s.length).toBeGreaterThanOrEqual(6);
  });
});

describe('Geometrie', () => {
  it('bbox und Einpassen', () => {
    const b = bboxFlat([[-100, -50, 100, 50]])!;
    expect(b).toEqual({ x: -100, y: -50, w: 200, h: 100 });
    const v = fitView(b, 440, 240, 20);
    expect(v.k).toBeCloseTo(2);
    // Mitte (0,0) landet in der Bildmitte
    expect(v.tx).toBe(220);
    expect(v.ty).toBe(120);
  });
  it('Punkt am Ring in Richtung', () => {
    const ring = [100, 0, 0, 100, -100, 0, 0, -100];
    expect(ringPointAt(ring, Math.PI / 2)).toEqual([0, 100]);
    expect(ringPointAt(ring, 0)).toEqual([100, 0]);
  });
  it('Punkt entlang einer Linie', () => {
    const r = pointAlong([0, 0, 10, 0, 10, 10], 0.75);
    expect(r.at[0]).toBeCloseTo(10);
    expect(r.at[1]).toBeCloseTo(5);
    expect(r.angle).toBeCloseTo(Math.PI / 2);
  });
  it('Punkt im Ring', () => {
    expect(pointInRing(5, 5, [0, 0, 10, 0, 10, 10, 0, 10])).toBe(true);
    expect(pointInRing(15, 5, [0, 0, 10, 0, 10, 10, 0, 10])).toBe(false);
  });
});

describe('Isometrie', () => {
  it('Ursprung liegt am Ankerpunkt, Ebenen versetzt um gap', () => {
    expect(isoProject([0, 0], 1, 0, 100, [50, 60])).toEqual([50, 60]);
    expect(isoProject([0, 0], 1, 2, 100, [50, 60])).toEqual([50, 260]);
  });
  it('Ost nach rechts unten, Nord nach rechts oben', () => {
    const e = isoProject([10, 0], 1, 0, 0);
    const n = isoProject([0, 10], 1, 0, 0);
    expect(e[0]).toBeGreaterThan(0);
    expect(e[1]).toBeGreaterThan(0);
    expect(n[0]).toBeGreaterThan(0);
    expect(n[1]).toBeLessThan(0);
  });
  it('Rahmen umfasst alle Ebenen', () => {
    const ring = [100, 0, 0, 100, -100, 0, 0, -100];
    const b = isoBounds(ring, 3, 1, 50);
    expect(b.h).toBeCloseTo(100 + 100, 0);
  });
});

describe('placeLabels', () => {
  it('weicht Überlappungen aus', () => {
    const items = [
      { id: 'a', x: 100, y: 100, w: 60, h: 12 },
      { id: 'b', x: 102, y: 101, w: 60, h: 12 }
    ];
    const out = placeLabels(items);
    expect(out).toHaveLength(2);
    const [a, b] = out;
    expect(a.box.x < b.box.x + b.box.w && b.box.x < a.box.x + a.box.w && a.box.y < b.box.y + b.box.h && b.box.y < a.box.y + a.box.h).toBe(false);
  });
  it('respektiert Hindernisse, Rahmen und Priorität', () => {
    const items = [
      { id: 'low', x: 100, y: 100, w: 40, h: 10, prio: 5, candidates: [{ dx: 0, dy: 0, anchor: 'start' as const }] },
      { id: 'high', x: 100, y: 100, w: 40, h: 10, prio: 1, candidates: [{ dx: 0, dy: 0, anchor: 'start' as const }] }
    ];
    expect(placeLabels(items).map((p) => p.id)).toEqual(['high']);
    expect(placeLabels([items[1]], [{ x: 90, y: 80, w: 100, h: 40 }])).toHaveLength(0);
    expect(placeLabels([items[1]], [], { x: 0, y: 0, w: 120, h: 200 })).toHaveLength(0);
    expect(placeLabels([{ ...items[1], force: true }], [{ x: 90, y: 80, w: 100, h: 40 }])).toHaveLength(1);
  });
  it('entzerrt Pins', () => {
    expect(declutter([[0, 0], [5, 0], [30, 0], [31, 0]], 20)).toEqual([0, 2]);
    expect(declutter([[0, 0], [5, 0]], 20, (i) => i === 1)).toEqual([0, 1]);
  });
});

describe('Maßstab und Zahlen', () => {
  it('runde Maßstabslängen', () => {
    expect(niceScale(0.5, 100).m).toBe(200);
    expect(niceScale(1, 100).m).toBe(100);
    expect(niceScale(0.1, 100).m).toBe(1000);
    expect(niceScale(0.3, 100).m).toBe(250);
    expect([1, 2, 2.5, 5]).toContain(niceScale(0.0123, 80).m / Math.pow(10, Math.floor(Math.log10(niceScale(0.0123, 80).m))));
    const s = niceScale(0.37, 100, 140);
    expect(s.px).toBeLessThanOrEqual(140);
  });
  it('Zahlenformate wie im Mockup', () => {
    expect(formatMetres(483, fmt)).toBe('480 m');
    expect(formatMetres(1260, fmt)).toBe('1,3 km');
    expect(formatRoute(6.2, 483, fmt)).toBe('6 min · 480 m');
    expect(formatRoute(0.3, 20, fmt)).toBe('1 min · 20 m');
    expect(formatDetour(1.27, fmt)).toBe('1,3×');
    expect(formatScale(200, fmt)).toBe('200 m');
    expect(formatScale(1000, fmt)).toBe('1 km');
  });
  it('Detailstufe in Zweierpotenzen', () => {
    expect(lodTolerance(10)).toBe(0.25);
    expect(lodTolerance(0.2)).toBe(2);
    expect(lodTolerance(0.001)).toBe(8);
  });
});

describe('mit Beispielplan', () => {
  const map = sampleSiteMap();
  it('Beispielplan ist plausibel', () => {
    expect(map.base.buildings.length).toBeGreaterThan(1000);
    expect(map.reach.walk.isochrones.map((i) => i.minutes)).toEqual([5, 10, 15]);
    expect(map.reach.bike.isochrones.map((i) => i.minutes)).toEqual([2, 4, 6]);
    expect(map.reach.walk.routes.length).toBeGreaterThan(10);
    for (const r of map.reach.walk.routes) expect(r.detour).toBeGreaterThanOrEqual(1);
    // Grundstück um den Ursprung
    const b = bboxFlat([map.base.plot])!;
    expect(Math.abs(b.x + b.w / 2)).toBeLessThan(60);
    expect(Math.abs(b.y + b.h / 2)).toBeLessThan(60);
  });
  it('Schwarzplan: ein Pfad je Klasse, zwischengespeichert, gröber bei kleinem Maßstab', () => {
    const a = basePaths(map.base, 0.5);
    expect(basePaths(map.base, 0.5)).toBe(a);
    expect(a.buildings.length).toBeGreaterThan(1000);
    expect(a.streets.map((s) => s.cls)).toContain('primary');
    const c = basePaths(map.base, 8);
    expect(c.buildings.length).toBeLessThanOrEqual(a.buildings.length);
  });
  it('Ziele in Reichweite und Luftlinien-Zählung', () => {
    const r = poisInReach(map.pois, map.reach.walk, ['education']);
    expect(r.every((p) => p.group === 'education')).toBe(true);
    for (let i = 1; i < r.length; i++) expect(map.reach.walk.poiNet[r[i].id]).toBeGreaterThanOrEqual(map.reach.walk.poiNet[r[i - 1].id]);
    const all = airCounts(map.pois, ['education', 'supply']);
    expect(all.education[0]).toBeLessThanOrEqual(all.education[1]);
    expect(all.education[1]).toBeLessThanOrEqual(all.education[2]);
    expect(Object.keys(airCounts(map.pois, ['education']))).toEqual(['education']);
  });
  it('Ringbeschriftung im Nordosten außen am Ring, Fläche umschließt die Grundlinie', () => {
    const l = ringLabel(500, 0.4, '500 m');
    expect(l.x).toBeCloseTo(500 * 0.4 * Math.SQRT1_2 + 4);
    expect(l.y).toBeCloseTo(-500 * 0.4 * Math.SQRT1_2 - 4);
    expect(l.box.x).toBeLessThan(l.x);
    expect(l.box.y).toBeLessThan(l.y);
    expect(l.box.y + l.box.h).toBeGreaterThan(l.y);
  });
  it('Änderungen des Nutzers', () => {
    const ax = map.structure.axes[0];
    const gz = map.structure.corridors[0];
    const e = applyEdits(map.structure, { ...EMPTY_EDITS, hidden: [ax.id], moved: { [gz.id]: [0, 0, 1, 1] } });
    expect(e.axes.find((a) => a.id === ax.id)).toBeUndefined();
    expect(e.corridors.find((c) => c.id === gz.id)!.pts).toEqual([0, 0, 1, 1]);
  });
  it('Schichten schneiden auf die 10-Minuten-Fläche', () => {
    const clip = layerClipRings(map.reach);
    expect(clip).toHaveLength(1);
    expect(clip[0].length).toBe(288);
    // zwischengespeichert je Isochrone
    expect(layerClipRings(map.reach)).toBe(clip);
    expect(layerClipRings(undefined)[0].length).toBe(128);
  });
});

describe('routeFor', () => {
  it('nächstes Ziel aus routes, übrige aus paths mit Minuten und Umweg', () => {
    const m = sampleSiteMap({ seed: 3 });
    const reach = m.reach.walk;
    const first = reach.routes[0]!;
    const poi = m.pois.find((p) => p.id === first.poiId)!;
    expect(routeFor(reach, poi)).toBe(first);
    const other = m.pois.find((p) => p.air > 50 && !reach.routes.some((r) => r.poiId === p.id))!;
    const withPath = { ...reach, poiNet: { ...reach.poiNet, [other.id]: 480 }, paths: { [other.id]: [0, 0, 100, 0, 100, 200] } };
    const r = routeFor(withPath, other)!;
    expect(r).toMatchObject({ poiId: other.id, length: 480, minutes: 6, category: other.category });
    expect(r.detour).toBeGreaterThanOrEqual(1);
    expect(routeFor({ ...reach, paths: undefined }, other)).toBeUndefined();
  });
});

const circle = (r: number, n = 64, cx = 0, cy = 0) => {
  const c: number[] = [];
  for (let i = 0; i < n; i++) c.push(cx + Math.cos((i / n) * 2 * Math.PI) * r, cy + Math.sin((i / n) * 2 * Math.PI) * r);
  return c;
};

describe('cullPins', () => {
  it('keine zwei vollen Pins überlappen; verdrängte werden Punkte', () => {
    const pts: [number, number][] = [
      [0, 0],
      [10, 0],
      [40, 0],
      [41, 5],
      [200, 0]
    ];
    const r = cullPins(pts);
    expect(r.pins).toEqual([0, 2, 4]);
    for (const a of r.pins)
      for (const b of r.pins) {
        if (a >= b) continue;
        const A = pinBox(...pts[a]);
        const B = pinBox(...pts[b]);
        expect(A.x + A.w <= B.x || B.x + B.w <= A.x || A.y + A.h <= B.y || B.y + B.h <= A.y).toBe(true);
      }
    // Punkte unter vollen Pins entfallen (1 liegt unter Pin 0), 3 liegt unterhalb der Spitze von Pin 2 und bleibt
    expect(r.dots).toEqual([3]);
  });
  it('erzwungene Pins, belegte Flächen, Ausschnitt und Höchstzahl', () => {
    const pts: [number, number][] = [
      [0, 0],
      [5, 0],
      [100, 0],
      [300, 0],
      [600, 0]
    ];
    expect(cullPins(pts, { keep: (i) => i === 1 }).pins).toEqual([1, 2, 3, 4]);
    expect(cullPins(pts, { reserved: [{ x: 90, y: -40, w: 30, h: 50 }] }).pins).toEqual([0, 3, 4]);
    expect(cullPins(pts, { view: { x: -50, y: -100, w: 400, h: 200 } }).pins).toEqual([0, 2, 3]);
    expect(cullPins(pts, { max: 2 }).pins).toEqual([0, 2]);
  });
  it('pinnable: nur zugelassene Ziele werden Pin, alle anderen Punkte (auch mit freiem Platz)', () => {
    const pts: [number, number][] = [
      [0, 0],
      [100, 0],
      [300, 0],
      [600, 0]
    ];
    const r = cullPins(pts, { pinnable: (i) => i === 1 || i === 3 });
    expect(r.pins).toEqual([1, 3]);
    expect(r.dots).toEqual([0, 2]);
    // erzwungene (keep) stehen immer, auch wenn sie nicht zugelassen wären
    expect(cullPins(pts, { pinnable: () => false, keep: (i) => i === 2 }).pins).toEqual([2]);
  });
  it('erzwungene Pins, die sich treffen, rücken seitlich statt zu überlappen', () => {
    const pts: [number, number][] = [
      [0, 0],
      [3, 0],
      [6, 2]
    ];
    const r = cullPins(pts, { keep: () => true });
    expect(r.pins).toEqual([0, 1, 2]);
    expect(r.shift.has(0)).toBe(false);
    const boxes = r.pins.map((i) => {
      const s = r.shift.get(i) ?? [0, 0];
      return pinBox(pts[i][0] + s[0], pts[i][1] + s[1]);
    });
    for (let i = 0; i < boxes.length; i++)
      for (let j = i + 1; j < boxes.length; j++) {
        const A = boxes[i];
        const B = boxes[j];
        expect(A.x + A.w <= B.x || B.x + B.w <= A.x || A.y + A.h <= B.y || B.y + B.h <= A.y).toBe(true);
      }
  });
  it('mehr Platz beim Hineinzoomen → mehr Pins', () => {
    const at: [number, number][] = Array.from({ length: 40 }, (_, i) => [(i % 8) * 30, Math.floor(i / 8) * 30]);
    const few = cullPins(at.map(([x, y]) => [x * 0.5, y * 0.5])).pins.length;
    const many = cullPins(at.map(([x, y]) => [x * 2, y * 2])).pins.length;
    expect(many).toBeGreaterThan(few);
    expect(many).toBe(40);
  });
});

describe('Ringe aufräumen und glätten', () => {
  it('Chaikin verdoppelt die Punkte und behält den Umlaufsinn', () => {
    const sq = [0, 0, 100, 0, 100, 100, 0, 100];
    const c = chaikinRing(sq, 1);
    expect(c.length).toBe(16);
    expect(Math.sign(ringArea(c))).toBe(Math.sign(ringArea(sq)));
  });
  it('kleine Inseln und Löcher entfallen, große bleiben', () => {
    const big = circle(500);
    const island = circle(20, 16, 800, 0); // ≈ 1.250 m²
    const smallHole = circle(30, 16, 100, 0).reverse(); // ≈ 2.800 m²
    const bigHole = circle(80, 16, -200, 0); // ≈ 20.000 m²
    const out = cleanIsoRings([big, island, smallHole, bigHole], 3000, 5000, 0);
    expect(out).toHaveLength(2);
    expect(out[0]).toBe(big);
    expect(out[1]).toBe(bigHole);
  });
  it('glatter Umriss: Finger entlang einer Straße verschwinden, Kreis bleibt Kreis', () => {
    const ring = circle(800, 180);
    const round = smoothOutline([ring]);
    for (let i = 0; i < round.length; i += 2) expect(Math.hypot(round[i], round[i + 1])).toBeCloseTo(800, -1);
    // schmaler Finger nach Westen bis 1.400 m (etwa 40 m breit)
    const finger = [...ring];
    const west = 90; // Punkt bei 180°
    finger.splice(2 * west, 2, -800, 20, -1400, 20, -1400, -20, -800, -20);
    const sm = smoothOutline([finger]);
    let minX = Infinity;
    for (let i = 0; i < sm.length; i += 2) minX = Math.min(minX, sm[i]);
    expect(minX).toBeGreaterThan(-900);
  });
});

describe('Linien bündeln und Beschriftung kürzen', () => {
  it('parallele Gleise im Abstand < 25 m werden eine Linie', () => {
    const a = [0, 0, 1000, 0];
    const b = [0, 12, 1000, 12];
    const c = [0, 200, 1000, 200];
    const d = [0, 5, 400, 5, 400, 600]; // nur zum Teil parallel
    expect(mergeParallel([a, b, c, d])).toEqual([0, 2, 3]);
  });
  it('lange Namen gekürzt mit Auslassungszeichen', () => {
    expect(truncateLabel('Elbe')).toBe('Elbe');
    const t = truncateLabel('Innerer Neustädter Friedhof – Kleingartenverein Fortschritt I - Gartenfreunde');
    expect(t.length).toBeLessThanOrEqual(28);
    expect(t.endsWith('…')).toBe(true);
    expect(t.startsWith('Innerer Neustädter')).toBe(true);
  });
  it('erzwungene Beschriftung bleibt im Rahmen, wenn möglich', () => {
    const bounds = { x: 0, y: 0, w: 100, h: 100 };
    const pl = placeLabels(
      [
        {
          id: 'a',
          x: 95,
          y: 50,
          w: 40,
          h: 12,
          force: true,
          candidates: [
            { dx: 5, dy: 0, anchor: 'start' },
            { dx: -5, dy: 0, anchor: 'end' }
          ]
        }
      ],
      [{ x: 0, y: 0, w: 100, h: 100 }],
      bounds
    );
    expect(pl[0].anchor).toBe('end');
  });
});

describe('Luftlinien-Ringe: ein Maß für Ringe und Zählung', () => {
  const poi = (id: string, at: [number, number], air: number, group: 'education' | 'supply' = 'education') =>
    ({ id, at, air, group, category: 'school', name: id }) as unknown as Parameters<typeof airDist>[0] & { id: string; air: number; group: 'education' };
  it('zählt nach Abstand zum Schwerpunkt (Ringmitte), nicht zum Grundstücksrand', () => {
    // nah am Rand, aber außerhalb des 250-m-Kreises um die Mitte → nicht im ersten Ring
    const a = poi('a', [0, 260], 210);
    // weit vom Rand gemessen (großes Grundstück wäre umgekehrt), im Kreis → im ersten Ring
    const b = poi('b', [150, 150], 260);
    expect(airDist(a)).toBeCloseTo(260);
    expect(inAirRing(a, 250)).toBe(false);
    expect(inAirRing(b, 250)).toBe(true);
    const c = airCounts([a, b] as never, ['education']);
    expect(c.education).toEqual([1, 2, 2]);
  });
  it('Beispielplan: jedes gezählte Ziel liegt innerhalb seines gezeichneten Kreises', () => {
    const map = sampleSiteMap();
    const c = airCounts(map.pois, ['education', 'supply', 'mobility', 'leisure', 'green']);
    for (const [k, r] of [250, 500, 1000].entries()) {
      const inCircle = map.pois.filter((p) => Math.hypot(p.at[0], p.at[1]) <= r).length;
      const counted = Object.values(c).reduce((s, v) => s + v[k], 0);
      expect(counted).toBe(inCircle);
    }
  });
});

describe('Netz & Struktur: Gewichtung', () => {
  const ax = (id: string, cls: 'motorway' | 'primary' | 'secondary' | 'tertiary', pts: number[]) => ({ id, cls, pts, cutStart: true, cutEnd: true });
  const area = [[-500, -500, 500, -500, 500, 500, -500, 500]];
  it('Linie berührt Fläche auch zwischen weit entfernten Stützpunkten', () => {
    expect(lineTouchesArea([-2000, 0, 2000, 0], area)).toBe(true);
    expect(lineTouchesArea([-2000, 900, 2000, 900], area)).toBe(false);
    expect(lineTouchesArea([-2000, 0, 2000, 0], [])).toBe(false);
  });
  it('Stufen: Hauptachsen kräftig, Nebenachsen nach Lage, Erschließung erst beim Hineinzoomen', () => {
    expect(axisTier(ax('p', 'primary', [2000, 2000, 3000, 3000]), { area })).toBe('major');
    expect(axisTier(ax('s1', 'secondary', [-2000, 0, 2000, 0]), { area })).toBe('major');
    expect(axisTier(ax('s2', 'secondary', [-2000, 900, 2000, 900]), { area })).toBe('minor');
    expect(axisTier(ax('t', 'tertiary', [0, 0, 100, 0]), { area })).toBe('hidden');
    expect(axisTier(ax('t', 'tertiary', [0, 0, 100, 0]), { area, zoom: 1.6 })).toBe('minor');
    expect(axisTier(ax('t', 'tertiary', [0, 0, 100, 0]), { area, keep: (id) => id === 't' })).toBe('minor');
  });
  it('Knoten nur im Nahbereich, Namen nur für die nächsten Haltestellen (je Name einmal), kräftige Achsen oben', () => {
    const e = networkEmphasis(
      {
        nodes: [
          { id: 'n1', at: [100, 100], degree: 4 },
          { id: 'n2', at: [900, 0], degree: 3 }
        ],
        transit: {
          lines: [],
          stops: [
            { id: 'a', at: [50, 0], kind: 'tram', name: 'Markt' },
            { id: 'b', at: [60, 0], kind: 'tram', name: 'Markt' },
            { id: 'c', at: [200, 0], kind: 'bus', name: 'Schule' },
            { id: 'd', at: [300, 0], kind: 'tram' },
            { id: 'e', at: [400, 0], kind: 'tram', name: 'Bahnhof' },
            { id: 'f', at: [500, 0], kind: 'tram', name: 'Park' }
          ]
        }
      },
      [ax('p', 'primary', [-2000, 0, 2000, 0]), ax('s', 'secondary', [-2000, 900, 2000, 900]), ax('t', 'tertiary', [0, 0, 10, 0])],
      { area }
    );
    expect(e.nodes.map((n) => n.id)).toEqual(['n1']);
    expect([...e.stopLabels]).toEqual(['a', 'c', 'e']);
    expect(e.axes.map((a) => [a.a.id, a.tier])).toEqual([
      ['s', 'minor'],
      ['p', 'major']
    ]);
  });
  it('Beispielplan: deutlich weniger kräftige Achsen als Achsen insgesamt', () => {
    const map = sampleSiteMap();
    const e = networkEmphasis(map.structure, map.structure.axes, { area: layerClipRings(map.reach) });
    const major = e.axes.filter((a) => a.tier === 'major');
    expect(major.length).toBeGreaterThan(0);
    expect(major.length * 2).toBeLessThanOrEqual(map.structure.axes.length);
    expect(e.axes.some((a) => a.a.cls === 'tertiary')).toBe(false);
    expect(e.axes.every((a) => a.tier === 'major' || a.a.cls !== 'primary')).toBe(true);
    expect(e.nodes.every((n) => Math.hypot(n.at[0], n.at[1]) <= 800)).toBe(true);
  });
});

describe('Minutenbeschriftung weicht Pins', () => {
  it('belegte Vorzugsstelle → nächste freie Stelle entlang des Rings, ohne Überlappung', () => {
    const ring: number[] = [];
    for (let i = 0; i < 72; i++) ring.push(Math.cos((i * Math.PI) / 36) * 400, Math.sin((i * Math.PI) / 36) * 400);
    const items = isoLabelItems([{ minutes: 5, rings: [ring] }] as never, 0.5);
    const free = placeLabels(items, []);
    // Pin genau auf die Vorzugsstelle setzen
    const pin = pinBox(free[0].box.x + 10, free[0].box.y + 20);
    const moved = placeLabels(items, [pin]);
    expect(moved).toHaveLength(1);
    expect(boxesOverlap(moved[0].box, pin)).toBe(false);
  });
  it('kleiner Ring ganz von Pins umstellt: Beschriftung steht, der erzwungene Pin weicht aus (5-min-Fall)', () => {
    const ring: number[] = [];
    for (let i = 0; i < 72; i++) ring.push(Math.cos((i * Math.PI) / 36) * 60, Math.sin((i * Math.PI) / 36) * 60);
    const items = isoLabelItems([{ minutes: 5, rings: [ring] }] as never, 1);
    // erzwungene Pins dicht an jeder Kandidatenstelle (an der Linie und außerhalb)
    const pts: [number, number][] = [];
    for (const c of items[0].candidates!) pts.push([c.dx + 14, c.dy + 20]);
    const soft = pts.map(([x, y]) => pinBox(x, y));
    expect(soft.length).toBeGreaterThan(0);
    const lab = placeLabels(items, [], undefined, soft);
    expect(lab).toHaveLength(1);
    // ein einzelner erzwungener Pin genau auf der Beschriftung rückt seitlich und lässt die Zahl frei
    const on: [number, number] = [lab[0].box.x + 10, lab[0].box.y + 25];
    const r = cullPins([on], { keep: () => true, hard: [lab[0].box] });
    const s = r.shift.get(0);
    expect(s).toBeDefined();
    expect(boxesOverlap(pinBox(on[0] + s![0], on[1] + s![1]), lab[0].box, 2)).toBe(false);
  });
  it('weiche Hindernisse werden gemieden, solange eine Stelle frei ist', () => {
    const items = [{ id: 'a', x: 0, y: 0, w: 20, h: 10, candidates: [{ dx: 0, dy: 0, anchor: 'start' as const }, { dx: 100, dy: 0, anchor: 'start' as const }] }];
    expect(placeLabels(items, [], undefined, [{ x: -5, y: -15, w: 30, h: 20 }])[0].x).toBe(100);
    // beide Stellen weich belegt → erste Stelle trotzdem (nicht erzwungen nötig)
    expect(placeLabels(items, [], undefined, [{ x: -5, y: -15, w: 140, h: 20 }])[0].x).toBe(0);
  });
  it('erzwungen ohne freie Stelle: die Stelle mit der kleinsten Überdeckung, nicht die erste', () => {
    const items = [
      {
        id: 's',
        x: 0,
        y: 0,
        w: 40,
        h: 12,
        force: true,
        candidates: [
          { dx: 0, dy: 0, anchor: 'start' as const },
          { dx: 100, dy: 0, anchor: 'start' as const }
        ]
      }
    ];
    // erste Stelle ganz verdeckt, zweite nur am Rand gestreift
    const obs = [
      { x: -10, y: -20, w: 60, h: 30 },
      { x: 135, y: -20, w: 30, h: 30 }
    ];
    const pl = placeLabels(items, obs);
    expect(pl).toHaveLength(1);
    expect(pl[0].x).toBe(100);
    expect(overlapArea(obs[1], pl[0].box)).toBeGreaterThan(0);
  });
  it('erzwungener Pin auf der Minutenbeschriftung rückt auch dann, wenn nur Plätze neben anderen Pins frei sind', () => {
    const lab = { x: -5, y: -25, w: 10, h: 10 };
    // alle Ausweichstellen schon von erzwungenen Pins belegt, der letzte Pin steht genau auf der Zahl
    const shifts: [number, number][] = [
      [27, 0], [-27, 0], [54, 0], [-54, 0], [0, -34], [27, -34], [-27, -34],
      [81, 0], [-81, 0], [54, -34], [-54, -34], [0, -68], [27, -68], [-27, -68]
    ];
    const pts: [number, number][] = [...shifts, [0, 0]];
    const last = pts.length - 1;
    const r = cullPins(pts, { keep: () => true, hard: [lab] });
    const s = r.shift.get(last);
    expect(s).toBeDefined();
    expect(boxesOverlap(pinBox(s![0], s![1]), lab, 2)).toBe(false);
  });
  it('Minutenbeschriftung: Breite nach Geist Mono Variable 12 px', () => {
    const ring = [100, 0, 0, 100, -100, 0, 0, -100];
    const it = isoLabelItems([{ minutes: 10, rings: [ring] }] as never, 1)[0];
    expect(it.w).toBeCloseTo(textWidth('10 min', 12, true));
    expect(it.w).toBeCloseTo(6 * 12 * 0.6);
  });
  it('Punkte entfallen unter belegten Flächen', () => {
    const r = cullPins(
      [
        [0, 0],
        [100, 100]
      ],
      { reserved: [{ x: 90, y: 90, w: 20, h: 20 }, { x: -12, y: -31, w: 24, h: 32 }] }
    );
    expect(r.pins).toEqual([]);
    expect(r.dots).toEqual([]);
  });
});

describe('wrapText', () => {
  it('bricht an Leerzeichen um, nie zwischen Zahl und Einheit (geschütztes Leerzeichen)', () => {
    const l = wrapText('Wohnen 27\u00a0%, Gewerbe 20\u00a0% im Umkreis von 500 m', 170, 12);
    expect(l).toEqual(['Wohnen 27\u00a0%, Gewerbe 20\u00a0%', 'im Umkreis von 500 m']);
    for (const x of l) expect(textWidth(x, 12)).toBeLessThanOrEqual(170);
  });
  it('höchstens maxLines Zeilen, die letzte gekürzt', () => {
    const l = wrapText('eins zwei drei vier fünf sechs sieben acht neun zehn', 60, 12, 2);
    expect(l).toHaveLength(2);
    expect(l[1].endsWith('…')).toBe(true);
  });
});

describe('areaPath – Löcher', () => {
  it('Löcher laufen gegen den Außenring (nonzero lässt sie frei), winzige entfallen', async () => {
    const { areaPath, ringArea } = await import('./siteMapDraw');
    const outer = [0, 0, 40, 0, 40, 40, 0, 40];
    const holeSame = [10, 10, 30, 10, 30, 30, 10, 30];
    const tiny = [1, 1, 1.2, 1, 1.2, 1.2, 1, 1.2];
    const d = areaPath(outer, [holeSame, tiny], 0.5);
    const subs = d.split('M').filter(Boolean);
    expect(subs).toHaveLength(2);
    const nums = (sp: string) => sp.match(/-?\d+(\.\d+)?/g)!.map(Number);
    // flatPath dreht y: Vorzeichen vergleichen genügt
    expect(Math.sign(ringArea(nums(subs[0]!)))).not.toBe(Math.sign(ringArea(nums(subs[1]!))));
    expect(areaPath(outer, undefined, 0.5)).toBe(subs.length ? 'M' + subs[0] : '');
  });
});
