/**
 * Planzeichnung einpassen (Dok. 75 §5): Rechenkern auf einem gezeichneten Blatt mit bekannter Lage, Maßstab aus dem Plankopf,
 * Meridiankonvergenz, Vorschlag des Baugebiets am Grundstück.
 */
import { describe, expect, it } from 'vitest';
import { boundaryPoints, coarsen, distanceField, fittingRegion, gridConvergence, locate, locateTrusted, metresPerPoint, parseScale, toGround, toSheet, type Pt, type Raster } from '../src/lib/site/bplanLocate.js';
import { distanceToRing, parseInspireParcelLines, placeProposal, suggestZone, type PlaceDeps } from '../src/lib/site/bplanPlace.js';
import type { BplanReadResult } from '../src/lib/site/bplanRead.js';

/** unregelmäßige „Flurstücke“: Linienzüge in Metern um den Ursprung */
function parcels(): Pt[][] {
  const out: Pt[][] = [];
  const xs = [-120, -83, -51, -14, 22, 49, 87, 120];
  const ys = [-110, -64, -31, 9, 38, 77, 110];
  for (let i = 0; i < xs.length - 1; i++) {
    for (let j = 0; j < ys.length - 1; j++) {
      // jede Zelle leicht anders geschnitten, damit das Muster nicht periodisch ist
      const jx = ((i * 7 + j * 13) % 9) - 4;
      const jy = ((i * 5 + j * 11) % 7) - 3;
      out.push([[xs[i], ys[j]], [xs[i + 1] + jx, ys[j]], [xs[i + 1], ys[j + 1] + jy], [xs[i], ys[j + 1]], [xs[i], ys[j]]]);
    }
  }
  return out;
}
const sample = (lines: Pt[][], step: number): Pt[] => lines.flatMap((l) => l.slice(0, -1).flatMap((a, i) => {
  const b = l[i + 1];
  const n = Math.max(1, Math.round(Math.hypot(b[0] - a[0], b[1] - a[1]) / step));
  return Array.from({ length: n }, (_, k): Pt => [a[0] + ((b[0] - a[0]) * k) / n, a[1] + ((b[1] - a[1]) * k) / n]);
}));

/** Blatt zeichnen: die Linien liegen bei (ox, oy), dazu Störlinien (Legende) am Rand */
function sheet(pl: { ox: number; oy: number; rot: number; k: number }, res = 0.5, w = 900, h = 700): Raster {
  const data = new Uint8Array(w * h);
  for (const p of sample(parcels(), 0.2)) {
    const [sx, sy] = toSheet(p, pl);
    const x = Math.round(sx / res);
    const y = Math.round(sy / res);
    if (x >= 0 && y >= 0 && x < w && y < h) data[y * w + x] = 1;
  }
  for (let y = 40; y < h - 40; y += 23) for (let x = w - 160; x < w - 20; x++) data[y * w + x] = 1;
  return { w, h, res, data };
}

describe('Hilfen', () => {
  it('Maßstab aus dem Plankopf', () => {
    expect(parseScale('1:500')).toBe(500);
    expect(parseScale('M 1 : 1 000')).toBe(1000);
    expect(parseScale('Maßstab 1:1.000')).toBe(1000);
    expect(parseScale('1:20 000')).toBeNull();
    expect(parseScale(null)).toBeNull();
    expect(metresPerPoint(500)).toBeCloseTo(0.1764, 3);
  });
  it('Meridiankonvergenz: Dresden östlich von 15° negativ gezählt, also rund +1° Drehung; Hamburg rund −0,8°', () => {
    expect(gridConvergence([13.74, 51.05])).toBeCloseTo(0.98, 1);
    expect(gridConvergence([10.0, 53.55])).toBeCloseTo(-0.8, 1);
    expect(gridConvergence([15, 51])).toBeCloseTo(0, 5);
  });
  it('hin und zurück', () => {
    const pl = { ox: 210.5, oy: 160.25, rot: 0.9, k: 1.005 };
    const g = toGround(toSheet([37.2, -18.4], pl), pl);
    expect(g[0]).toBeCloseTo(37.2, 6);
    expect(g[1]).toBeCloseTo(-18.4, 6);
  });
  it('Abstandsfeld und Vergröbern', () => {
    const r: Raster = { w: 5, h: 1, res: 1, data: Uint8Array.from([1, 0, 0, 0, 0]) };
    expect([...distanceField(r)]).toEqual([0, 1, 2, 3, 4]);
    expect([...coarsen({ w: 4, h: 2, res: 1, data: Uint8Array.from([0, 0, 0, 1, 0, 0, 0, 0]) }, 2).data]).toEqual([0, 1]);
  });
});

describe('locate', () => {
  const pts = sample(parcels(), 1);
  it('findet die Lage auf dem Blatt auf einen halben Meter, mit Drehung', () => {
    const truth = { ox: 205.5, oy: 171, rot: 1.0, k: 1 };
    const r = locate(sheet(truth), pts, { rot: 1.0 })!;
    expect(Math.hypot(r.ox - truth.ox, r.oy - truth.oy)).toBeLessThan(0.6);
    expect(r.onEdge).toBeGreaterThan(0.8);
    expect(locateTrusted(r)).toBe(true);
  });
  it('ohne passende Linien nicht belastbar', () => {
    const empty: Raster = { w: 900, h: 700, res: 0.5, data: new Uint8Array(900 * 700) };
    for (let y = 30; y < 670; y += 17) for (let x = 30; x < 870; x++) empty.data[y * 900 + x] = 1;
    expect(locateTrusted(locate(empty, pts))).toBe(false);
    expect(locate(sheet({ ox: 200, oy: 170, rot: 0, k: 1 }), pts.slice(0, 10))).toBeNull();
  });
  it('Grenzpunkte: gemeinsame Kanten nur einmal, nur im Umkreis', () => {
    const o: [number, number] = [13.74, 51.05];
    const d = 0.0005;
    const sq = (x: number): [number, number][] => [[o[0] + x, o[1]], [o[0] + x + d, o[1]], [o[0] + x + d, o[1] + d], [o[0] + x, o[1] + d], [o[0] + x, o[1]]];
    const one = boundaryPoints([sq(0)], o, 500).length;
    const two = boundaryPoints([sq(0), sq(d)], o, 500).length;
    expect(two).toBeLessThan(one * 2 - 20);
    expect(boundaryPoints([sq(0.1)], o, 500)).toHaveLength(0);
  });
});

describe('Teilblatt einer Collage', () => {
  /** großes Netz unregelmäßiger Grenzen, ±300 m */
  const big = (): Pt[][] => {
    const out: Pt[][] = [];
    for (let i = -8; i < 8; i++) for (let j = -8; j < 8; j++) {
      const x = i * 37 + ((i * 7 + j * 3) % 5) * 2;
      const y = j * 37 + ((i * 3 + j * 11) % 7) * 2;
      out.push([[x, y], [x + 31 + ((i + j) % 3) * 3, y], [x + 33, y + 29 + ((i * j) % 4) * 2], [x, y + 30], [x, y]]);
    }
    return out;
  };
  const truth = { ox: 160, oy: 180, rot: 0, k: 1 };
  /**
   * Blatt 700 × 450 m; rechts von x = cut liegt das Netz versetzt (anderes Teilblatt), ohne cut ist das Blatt aus einem Stück.
   * seam: Klebekante als durchgehende Linie bei cut (wie bei gescannten Collagen)
   */
  const draw = (cut?: number, seamLine = true): Raster => {
    const w = 1400, h = 900, res = 0.5;
    const data = new Uint8Array(w * h);
    for (const p of sample(big(), 0.2)) {
      const [sx, sy] = toSheet(p, truth);
      const shifted = cut !== undefined && sx >= cut;
      const x = Math.round((sx + (shifted ? 23 : 0)) / res);
      const y = Math.round((sy + (shifted ? 17 : 0)) / res);
      if (x >= 0 && y >= 0 && x < w && y < h && (!shifted || x * res >= cut!)) data[y * w + x] = 1;
    }
    if (cut !== undefined && seamLine) for (let y = 0; y < h; y++) data[y * w + Math.round(cut / res)] = 1;
    return { w, h, res, data };
  };
  const pts = sample(big(), 2);
  it('ein Blatt aus einem Stück: kein Ausschnitt', () => {
    expect(fittingRegion(draw(), truth, pts)).toBeNull();
  });
  it('Collage: nur das Teilblatt am Grundstück', () => {
    const r = fittingRegion(draw(250), truth, pts)!;
    expect(r).not.toBeNull();
    // das Grundstück (160, 180) liegt im Ausschnitt, das versetzte Teilblatt rechts von 250 m höchstens mit dem Rand
    expect(r.x).toBeLessThanOrEqual(160);
    expect(r.x + r.w).toBeGreaterThan(200);
    expect(r.x + r.w).toBeLessThanOrEqual(255);
    // ohne Klebekante oben und unten: volle Blatthöhe
    expect(r.y).toBe(0);
    expect(r.h).toBe(450);
  });
  it('ohne Klebekante bleibt das ganze Blatt (alter Plan, nur teils veraltet)', () => {
    expect(fittingRegion(draw(250, false), truth, pts)).toBeNull();
  });
});

describe('Baugebiet am Grundstück', () => {
  const plot: Pt[] = [[0, 0], [30, 0], [30, 20], [0, 20]];
  it('Abstand zum Ring, innen 0', () => {
    expect(distanceToRing([10, 10], plot)).toBe(0);
    expect(distanceToRing([40, 10], plot)).toBeCloseTo(10);
  });
  it('nächste Lage; mehrdeutig, wenn eine zweite ähnlich nah ist; keine, wenn alle weit weg sind', () => {
    expect(suggestZone([[200, 0], [15, 10], null], plot)).toEqual({ index: 1, distance: 0, ambiguous: false });
    expect(suggestZone([[40, 10], [15, 35]], plot)).toMatchObject({ index: 0, distance: 10, ambiguous: true });
    expect(suggestZone([[40, 10], [15, 55]], plot)).toMatchObject({ index: 0, distance: 10, ambiguous: false });
    expect(suggestZone([[15, 10], [20, 12]], plot)?.ambiguous).toBe(true);
    expect(suggestZone([[300, 0]], plot)).toBeNull();
    expect(suggestZone([null], plot)).toBeNull();
  });
});

describe('placeProposal', () => {
  const origin: [number, number] = [13.74, 51.05];
  const truth = { ox: 205.5, oy: 171, rot: 0, k: 1 };
  const scale = 500;
  const mpp = metresPerPoint(scale);
  // Lageangaben: Baugebiet A auf dem Grundstück (Ursprung), B 150 m östlich
  const at = (e: number, n: number) => {
    const [sx, sy] = toSheet([e, n], truth);
    return { file: 0, page: 1, x: sx / mpp, y: sy / mpp };
  };
  const proposal = (scaleText: string | undefined): BplanReadResult => ({
    record: { zones: [{ id: 'a', name: 'WA 1', origin: 'read', confirmed: false }, { id: 'b', name: 'WA 2', origin: 'read', confirmed: false }] },
    evidence: ['', ''],
    anchors: [at(150, 0), at(5, 5)],
    remarks: '',
    scale: scaleText,
    model: 'test',
    usage: { input: 0, output: 0, images: 0 },
  });
  const M = 111_320;
  const ll = (p: Pt): [number, number] => [origin[0] + p[0] / (M * Math.cos((origin[1] * Math.PI) / 180)), origin[1] + p[1] / M];
  const deps: PlaceDeps = {
    parcelRings: async () => parcels().map((l) => l.map(ll)),
    // Blatt nach geografisch Nord gezeichnet, deshalb ohne die Konvergenz der Suche: das Ergebnis muss sie ausgleichen
    pageEdges: async () => ({ raster: sheet({ ...truth, rot: gridConvergence(origin) }, 0.25, 1800, 1400), size: { w: 450 / mpp, h: 350 / mpp } }),
  };
  const files = [{ name: 'plan.pdf', mime: 'application/pdf', data: Buffer.from('x') }];
  const plot: [number, number][] = [ll([-10, -10]), ll([20, -10]), ll([20, 15]), ll([-10, 15])];

  it('passt ein und schlägt das Baugebiet am Grundstück vor', async () => {
    const r = await placeProposal({ proposal: proposal('1:500'), files, fileIds: ['f1'], plot, origin, deps });
    expect(r.trusted).toBe(true);
    expect(r.georef).toMatchObject({ fileId: 'f1', page: 1, scale: 500 });
    expect(r.suggestion).toEqual({ index: 1, distance: 0, ambiguous: false });
  });
  it('ohne Maßstab, ohne Lageangaben, ohne Flurstücke: kein Vorschlag, mit Grund', async () => {
    expect(await placeProposal({ proposal: proposal(undefined), files, fileIds: ['f1'], plot, origin, deps })).toEqual({ trusted: false, reason: 'no-scale' });
    expect(await placeProposal({ proposal: { ...proposal('1:500'), anchors: [null, null] }, files, fileIds: ['f1'], plot, origin, deps })).toEqual({ trusted: false, reason: 'no-anchors' });
    expect(await placeProposal({ proposal: proposal('1:500'), files, fileIds: ['f1'], plot, origin, deps: { ...deps, parcelRings: async () => [] } })).toEqual({ trusted: false, reason: 'no-parcels' });
    const blank = await placeProposal({ proposal: proposal('1:500'), files, fileIds: ['f1'], plot, origin, deps: { ...deps, pageEdges: async () => ({ raster: { w: 1800, h: 1400, res: 0.25, data: new Uint8Array(1800 * 1400) }, size: { w: 1, h: 1 } }) } });
    expect(blank.trusted).toBe(false);
  });
});

describe('Hamburger Flurstücke', () => {
  it('liest Grenzstücke und dreht Breite/Länge in Länge/Breite', () => {
    const gml = '<a><gml:posList>53.6042 10.1602 53.6043 10.1603</gml:posList><gml:posList srsDimension="2">53.6 10.1</gml:posList><gml:posList>53.61 10.11 53.62 10.12 53.63 10.13</gml:posList></a>';
    expect(parseInspireParcelLines(gml)).toEqual([[[10.1602, 53.6042], [10.1603, 53.6043]], [[10.11, 53.61], [10.12, 53.62], [10.13, 53.63]]]);
  });
});
