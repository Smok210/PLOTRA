import { describe, expect, it } from 'vitest';
import { contourInterval, contourSegments, engraveCoverage, engravingParams, lightTravel, smoothHeights, ROAD_DEPTH_M } from './modelPlate';
import { aoIntensity, aoRadius, aoSize } from './sceneAO';

describe('Höhenschichten: Abstand', () => {
  it('1 m unter 15 m, 2 m bis 60 m, darüber 5 m', () => {
    expect(contourInterval(0)).toBe(1);
    expect(contourInterval(13.4)).toBe(1);
    expect(contourInterval(14.99)).toBe(1);
    expect(contourInterval(15)).toBe(2);
    expect(contourInterval(60)).toBe(2);
    expect(contourInterval(60.1)).toBe(5);
    expect(contourInterval(250)).toBe(5);
    expect(contourInterval(Number.NaN)).toBe(1);
  });
});

describe('Höhenschichten: Segmente', () => {
  it('schiefe Ebene h = x: senkrechte Linien bei ganzen Metern, talwärts nach Westen', () => {
    const w = 5;
    const h = 3;
    const hs = new Float32Array(w * h);
    for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) hs[j * w + i] = i + 0.5;
    const segs = contourSegments(hs, w, h, 1, 10, 10);
    // Höhen 1, 2, 3, 4 je 2 Zellreihen
    expect(segs.length / 6).toBe(8);
    for (let s = 0; s < segs.length; s += 6) {
      expect(segs[s]).toBeCloseTo(segs[s + 2]); // senkrecht
      // Höhe L liegt bei Rasterpunkt i = L − 0,5 → Pixel (i + 0,5)·10 = L·10
      expect(Math.round(segs[s]) % 10).toBe(0);
      expect(segs[s + 4]).toBeCloseTo(-1);
      expect(segs[s + 5]).toBeCloseTo(0);
    }
  });

  it('Kuppe: geschlossener Ring, Normalen zeigen nach außen (talwärts)', () => {
    const n = 21;
    const hs = new Float32Array(n * n);
    for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) hs[j * n + i] = 9.7 - Math.hypot(i - 10, j - 10) * 0.5;
    const segs = contourSegments(hs, n, n, 2);
    expect(segs.length).toBeGreaterThan(0);
    for (let s = 0; s < segs.length; s += 6) {
      const mx = (segs[s] + segs[s + 2]) / 2 - 10.5;
      const my = (segs[s + 1] + segs[s + 3]) / 2 - 10.5;
      expect(mx * segs[s + 4] + my * segs[s + 5]).toBeGreaterThan(0);
    }
  });

  it('ebenes Gelände ergibt keine Linien', () => {
    expect(contourSegments(new Float32Array(16).fill(104.2), 4, 4, 1).length).toBe(0);
  });

  it('Glättung erhält eine Ebene', () => {
    const hs = new Float32Array(9).fill(7);
    expect(Array.from(smoothHeights(hs, 3, 3))).toEqual(Array(9).fill(7));
  });
});

describe('Straßengravur', () => {
  it('Licht aus Nordwesten fällt nach Südosten (Pixel +x, +y)', () => {
    const t = lightTravel({ x: -1, y: 1 });
    expect(t.x).toBeCloseTo(Math.SQRT1_2);
    expect(t.y).toBeCloseTo(Math.SQRT1_2);
    // Sonne aus Südwesten (Nachmittag) → Licht fällt nach Nordosten (+x, −y)
    const sw = lightTravel({ x: -0.6, y: -0.8 });
    expect(sw.x).toBeCloseTo(0.6);
    expect(sw.y).toBeCloseTo(-0.8);
    // Zenit: Modelllicht von links oben
    expect(lightTravel({ x: 0, y: 0 }).x).toBeCloseTo(Math.SQRT1_2);
  });

  it('Kantenbreite = Straßentiefe in Pixeln, Licht gegen die Lichtrichtung', () => {
    const p = engravingParams(8, { x: 1, y: 0 }, 'white');
    expect(p.shadowDx).toBeCloseTo(ROAD_DEPTH_M * 8);
    expect(p.shadowDy).toBeCloseTo(0);
    expect(p.lightDx).toBeLessThan(0);
    expect(p.blur).toBeGreaterThan(0);
    // grobe Textur: mindestens 1,5 px
    expect(Math.hypot(engravingParams(1, { x: 0, y: 1 }, 'wood').shadowDx, engravingParams(1, { x: 0, y: 1 }, 'wood').shadowDy)).toBeCloseTo(1.5);
    // Karte: keine Gravur
    const m = engravingParams(8, { x: 1, y: 0 }, 'map');
    expect(m.shadowAlpha + m.lightAlpha + m.floorDarken + m.edgeAlpha).toBe(0);
  });

  it('Deckung: Schatten an der Kante zum Licht, Licht an der Gegenkante, nichts auf der Platte', () => {
    // Pixel in der Straße, Nachbar zum Licht hin ist Platte → Schatten
    expect(engraveCoverage(1, 0, 1).shadow).toBe(1);
    expect(engraveCoverage(1, 0, 1).light).toBe(0);
    // Gegenkante
    expect(engraveCoverage(1, 1, 0).light).toBe(1);
    // Mitte der Straße: nur Grund, kein Saum
    expect(engraveCoverage(1, 1, 1, 1)).toEqual({ shadow: 0, light: 0, floor: 1, edge: 0 });
    // Platte
    expect(engraveCoverage(0, 0, 0, 0.4)).toEqual({ shadow: 0, light: 0, floor: 0, edge: 0 });
  });
});

describe('Eckverschattung', () => {
  it('Modelle kräftiger als die Karte, dunkle Karte am schwächsten', () => {
    expect(aoIntensity('white', false)).toBeGreaterThan(aoIntensity('map', false));
    expect(aoIntensity('map', true)).toBeLessThan(aoIntensity('map', false));
    expect(aoIntensity('wood', true)).toBe(aoIntensity('wood', false));
  });
  it('Radius folgt dem Abstand, begrenzt', () => {
    expect(aoRadius(10)).toBe(2.5);
    expect(aoRadius(160)).toBeCloseTo(5.12);
    expect(aoRadius(5000)).toBe(14);
  });
  it('halbe Auflösung der Zeichenfläche', () => {
    expect(aoSize(2048, 1384)).toEqual([1024, 692]);
    expect(aoSize(1, 1)).toEqual([1, 1]);
  });
});
