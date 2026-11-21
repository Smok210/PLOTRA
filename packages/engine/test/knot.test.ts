import { describe, expect, it } from 'vitest';
import { DEFAULT_UNIT_DISTRIBUTION, regenerateBuilding } from '../src/index.js';
import { FUGE_ID, KEIL_CORE_W, KEIL_E_2ZI, KEIL_E_MIN, KEIL_ID, keilExtension, keilGeomAt, keilPt, polyArea } from '../src/knot.js';
import { dist } from '../src/geometry.js';

/** Winkel aus zwei Schenkeln (m), Tiefe 13 m, Innenwinkel `deg` am Knick im Ursprung */
function winkel(deg: number, leg = 30, depth = 13) {
  const t = ((180 - deg) * Math.PI) / 180;
  const pts = [{ x: -leg, y: 0 }, { x: 0, y: 0 }, { x: leg * Math.cos(t), y: leg * Math.sin(t) }];
  return {
    id: `kn${deg}`, type: 'building', footprint: { type: 'polyline', points: pts, width: depth },
    detailing: { type: 'basic', floors: Array.from({ length: 5 }, (_, i) => ({ height: i === 0 ? 3.5 : 3, functionId: 'apartments' })), niaToGfaRatio: 0.8 },
    transformation: { position: { x: 0, y: 0 }, rotation: 0 }, targets: { targetUnitDistribution: structuredClone(DEFAULT_UNIT_DISTRIBUTION) }, properties: { isLocked: false, isVisible: true },
  };
}
const detailed = (deg: number, leg = 30): any =>
  (regenerateBuilding({ building: winkel(deg, leg) as never, blockPlanGenerationParamsList: [{ blockIndex: 0, isStartGable: true, isEndGable: true }], options: { changedParameter: 'unit_mix' } } as never) as any).plotraObjects[0];

describe('Knotenmodul „Kern im Keil“ (Dok. 70)', () => {
  it('stumpfe Ecken 100–150°: Flügel – Fugenabschnitt – Keil – Fugenabschnitt – Flügel; rechtwinklige und flache Ecken unverändert', () => {
    for (const deg of [100, 120, 135, 150]) {
      const ids = detailed(deg).detailing.blocks.map((b: any) => b.typologyId);
      expect(ids.indexOf(KEIL_ID), `${deg}°`).toBeGreaterThan(0);
      const k = ids.indexOf(KEIL_ID);
      expect(ids[k - 1]).toBe(FUGE_ID);
      expect(ids[k + 1]).toBe(FUGE_ID);
      expect(ids).toHaveLength(5);
    }
    for (const deg of [90, 95, 165]) {
      const ids = detailed(deg).detailing.blocks.map((b: any) => b.typologyId);
      expect(ids, `${deg}°`).not.toContain(KEIL_ID);
    }
  });

  it('Keil: polygonales Treppenhaus an der Innenecke, Eckwohnung rechtwinklig zu Flügel B, Fuß unter dem Podest an Fugenwohnung A', () => {
    for (const deg of [120, 135]) {
      const b = detailed(deg);
      const blocks = b.detailing.blocks;
      const k = blocks.findIndex((x: any) => x.typologyId === KEIL_ID);
      const keil = blocks[k];
      // Abschnitte stoßen lückenlos aneinander
      for (let i = 0; i + 1 < blocks.length; i++) expect(dist(blocks[i].centerline.at(-1), blocks[i + 1].centerline[0])).toBeLessThan(1e-6);
      const t = keil.teilung;
      expect(t.cores).toHaveLength(1);
      expect(t.fields).toHaveLength(1);
      expect(t.knot.kind).toBe('keil');
      // Eckwohnung mindestens KEIL_E_MIN; Keil = Eckwohnung + Schacht + Podest-Verlängerung + Querkern (Rahmen B) + Fuß
      expect(polyArea(t.knot.E)).toBeGreaterThanOrEqual(KEIL_E_MIN - 1e-6);
      const fuge = blocks[k - 1].teilung;
      expect(fuge.knot.kind).toBe('fuge');
      const footArea = fuge.fields[0].rects.length > 1 ? polyArea(fuge.fields[0].rects[1]) : 0;
      const core = t.knot.coreW * t.knot.coreD;
      const parts = polyArea(t.knot.E) + polyArea(t.knot.shaft) + core + footArea;
      expect(parts).toBeCloseTo(polyArea(t.knot.keil), 0);
      // Umriss der Zeichnung ohne den Fuß
      expect(polyArea(t.knot.net)).toBeCloseTo(polyArea(t.knot.keil) - footArea, 1);
      for (const fi of [k - 1, k + 1]) {
        const f = blocks[fi].teilung;
        expect(f.cores).toHaveLength(0);
        expect(f.externalCores).toHaveLength(1);
        expect(f.fields).toHaveLength(1);
        const e = f.externalCores[0].external;
        // Anlage am Treppenhaus, lang genug für eine Wohnungstür
        expect(dist(e.a, e.b)).toBeGreaterThanOrEqual(1.25 - 1e-6);
      }
    }
  });

  it('Kennzahlen: Grundfläche des Gebäudes = Fläche der Abschnitte (Keil als Drachenviereck)', () => {
    const b = detailed(120);
    const gfa = b.detailing.meshDatas.filter((m: any) => m.properties.type === 'block-volume').reduce((s: number, m: any) => s + m.properties.footprintArea, 0);
    // Winkel 2 × 30 m, 13 m tief: Mittellinie 60 m × 13 m (der Keil schließt bündig an die Flügel an)
    expect(gfa).toBeCloseTo(60 * 13, -1);
  });

  it('Geometrie: Verlängerung nach Winkel, kompaktes Treppenhaus (Block + Schacht), Block zur Eckwohnung verschoben, alle Winkel 100–150°', () => {
    const dA = { x: 1, y: 0 };
    const dir = (deg: number) => ({ x: Math.cos(((180 - deg) * Math.PI) / 180), y: Math.sin(((180 - deg) * Math.PI) / 180) });
    let last = -1;
    for (const deg of [100, 110, 120, 135, 150]) {
      const s = keilExtension(dA, dir(deg), 13, 5.5);
      expect(s, `${deg}°`).not.toBeNull();
      expect(s!).toBeGreaterThan(last);
      last = s!;
      const g = keilGeomAt({ x: 0, y: 0 }, dA, dir(deg), 13, s!, 5.5)!;
      // Treppenhaus höchstens 36 m² (Block 5,125 × 5,5 m + Schacht), Wand unter der Podestecke P2
      expect(KEIL_CORE_W * 5.5 + polyArea(g.shaft)).toBeLessThanOrEqual(36);
      // Block rutscht zur Eckwohnung, solange sie 2 Zi bleibt
      if (g.slide > 0) expect(polyArea(g.E)).toBeGreaterThanOrEqual(KEIL_E_2ZI - 1e-6);
      expect(g.footX).toBeCloseTo(g.P2.x, 6);
      expect(polyArea(g.E)).toBeGreaterThanOrEqual(KEIL_E_MIN - 1e-6);
      // Innenecke Pi = (0, w) im Rahmen A liegt auf beiden Innenfassaden
      expect(keilPt(g, { x: 0, y: 13 }).y).toBeCloseTo(6.5, 6);
    }
  });
});
