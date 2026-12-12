import { describe, expect, it } from 'vitest';
import { polygonToLine, lineOutline, rasterIou } from '../src/polygonLine.js';
import { isBigPointBlock, isDeepPointBlock } from '../src/typologies.js';
import { regenerateBuilding } from '../src/generate.js';
import { DEFAULT_UNIT_DISTRIBUTION } from '../src/index.js';

const P = (a: number[][]) => a.map(([x, y]) => ({ x: x!, y: y! }));
const building = (poly: { x: number; y: number }[]) => ({
  id: 'ff',
  type: 'building',
  footprint: { type: 'polygon', polygon: poly },
  detailing: { type: 'basic', floors: Array.from({ length: 5 }, (_, i) => ({ height: i === 0 ? 3.5 : 3, functionId: 'apartments' })), niaToGfaRatio: 0.8 },
  transformation: { position: { x: 0, y: 0, z: 0 }, rotation: 0 },
  targets: { targetUnitDistribution: structuredClone(DEFAULT_UNIT_DISTRIBUTION) },
  properties: { isLocked: false, isVisible: true },
});
const regen = (poly: { x: number; y: number }[]) =>
  regenerateBuilding({ building: building(poly), blockPlanGenerationParamsList: [], options: { changedParameter: 'reference_line', editedFootprint: { type: 'polygon', polygon: poly } } } as never) as unknown as { success: boolean; plotraObjects: any[] };

describe('Freiformen (Nutzer 11.12.2026)', () => {
  it('Trapez und Parallelogramm: Linie mit schrägem Giebel (gableMitre), Umriss deckt', () => {
    const trapez = P([[0, 0], [40, 0], [33, 14], [7, 14]]);
    const t = polygonToLine(trapez)!;
    expect(t.footprint.points).toHaveLength(2);
    expect(Math.abs(t.footprint.gableMitre!.start!)).toBeCloseTo(26.6, 0);
    expect(Math.abs(t.footprint.gableMitre!.end!)).toBeCloseTo(26.6, 0);
    expect(rasterIou(trapez, lineOutline(t.footprint))).toBeGreaterThan(0.98);
    const par = P([[0, 0], [45, 0], [45 + 14 / Math.tan(Math.PI / 3), 14], [14 / Math.tan(Math.PI / 3), 14]]);
    const p = polygonToLine(par)!;
    expect(p.iou).toBeGreaterThan(0.98);
    expect(Math.abs(p.footprint.gableMitre!.start!)).toBeCloseTo(30, 0);
  });

  it('Rechteck: kein schräger Giebel', () => {
    expect(polygonToLine(P([[0, 0], [40, 0], [40, 13], [0, 13]]))!.footprint.gableMitre).toBeUndefined();
  });

  it('Trapez wird geteilt, die Abschnitte an den Enden tragen die Gehrung', () => {
    const r = regen(P([[0, 0], [40, 0], [33, 14], [7, 14]]));
    expect(r.success).toBe(true);
    const b = r.plotraObjects.find((o) => o.type === 'building');
    expect(b.detailing.type).toBe('detailed');
    expect(b.footprint.gableMitre).toBeDefined();
  });

  it('versetzte Riegel mit kurzem Steg: Verbund statt „zu kurz“', () => {
    const r = regen(P([[0, 0], [30, 0], [30, 20], [55, 20], [55, 33.5], [16.5, 33.5], [16.5, 13.5], [0, 13.5]]));
    expect(r.success).toBe(true);
    const bs = r.plotraObjects.filter((o) => o.type === 'building');
    expect(bs.length).toBeGreaterThan(1);
    expect(bs.every((b) => b.detailing.type === 'detailed')).toBe(true);
  });

  it('großes Punkthaus: Grenzen', () => {
    expect(isBigPointBlock(22, 32)).toBe(true);
    expect(isBigPointBlock(24, 24)).toBe(true);
    expect(isBigPointBlock(20, 20)).toBe(false); // tiefes Punkthaus mit vier Feldern
    expect(isDeepPointBlock(20, 20)).toBe(true);
    expect(isBigPointBlock(16, 30)).toBe(false); // Spänner-Tiefe
    expect(isBigPointBlock(22, 60)).toBe(false); // zu lang
  });

  it('Rechteck 32 × 22: großes Punkthaus mit Flurring statt Fächer ohne Grundrisse', () => {
    const r = regen(P([[0, 0], [32, 0], [32, 22], [0, 22]]));
    expect(r.success).toBe(true);
    const b = r.plotraObjects.find((o) => o.type === 'building');
    expect(b.detailing.type).toBe('detailed');
    expect(b.detailing.blocks).toHaveLength(1);
    const t = b.detailing.blocks[0].teilung;
    expect(t.access).toBe('flur');
    expect(t.corridors.length).toBe(3);
    expect(t.fields.length).toBeGreaterThanOrEqual(6);
  });

  it('Keil 12 → 20 m: gestufte Abschnitte, Schnitt verdeckt', () => {
    const r = regen(P([[0, -6], [50, -10], [50, 10], [0, 6]]));
    expect(r.success).toBe(true);
    const bs = r.plotraObjects.filter((o) => o.type === 'building');
    expect(bs.length).toBeGreaterThanOrEqual(2);
    expect(bs.every((b) => b.detailing.type === 'detailed')).toBe(true);
    expect(bs[0].footprint.width).toBeLessThan(bs[bs.length - 1].footprint.width);
    expect(bs[0].footprint.covered).toHaveLength(1);
  });

  it('Y mit 120°: drei Riegel und ein Knoten ohne Wohnungen', () => {
    const c = Math.cos(Math.PI / 6);
    const s = Math.sin(Math.PI / 6);
    const Y = P([[6.5, 28], [-6.5, 28], [-6.5, 3.75], [-6.5 - 21 * c, 3.75 - 21 * s], [-21 * c, -7.5 - 21 * s], [0, -7.5], [21 * c, -7.5 - 21 * s], [6.5 + 21 * c, 3.75 - 21 * s], [6.5, 3.75]]);
    const r = regen(Y);
    expect(r.success).toBe(true);
    const bs = r.plotraObjects.filter((o) => o.type === 'building');
    expect(bs.filter((b) => b.detailing.type === 'detailed')).toHaveLength(3);
    expect(bs.filter((b) => b.properties.hub)).toHaveLength(1);
  });

  it('Quadrat 30 × 30 und Achteck Ø 30: Zeilenpaar mit Gasse statt Fächer ohne Grundrisse', () => {
    for (const poly of [P([[0, 0], [30, 0], [30, 30], [0, 30]]), P([[15, 6.2], [6.2, 15], [-6.2, 15], [-15, 6.2], [-15, -6.2], [-6.2, -15], [6.2, -15], [15, -6.2]])]) {
      const r = regen(poly);
      expect(r.success).toBe(true);
      const bs = r.plotraObjects.filter((o) => o.type === 'building');
      expect(bs).toHaveLength(2);
      expect(bs.every((b) => b.detailing.type === 'detailed')).toBe(true);
    }
  });

  it('Riegel mit schrägem Kopf (Darmstadt): Riegel und Kopf bleiben ein Gebäude – der Riegel läuft als Winkel um den Hof des Kopfs', () => {
    const r = regen(P([[-1, 3.7], [-8.3, -38.4], [5, -40.7], [12.3, 1.4], [16, 22.9], [1.5, 33.9], [-13.2, 18.6]]));
    expect(r.success).toBe(true);
    const bs = r.plotraObjects.filter((o) => o.type === 'building');
    expect(bs.every((b) => b.detailing.type === 'detailed')).toBe(true);
    // Nutzer 12.12.2026: der Winkel im Kopf stand mit Lücke neben dem Riegel („der Baukörper wurde geteilt“)
    expect(bs).toHaveLength(1);
    const pts = bs[0]!.footprint.points;
    expect(pts).toHaveLength(3);
    expect(Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y)).toBeGreaterThan(55);
  });

  it('Winkel mit stumpfem Knick (Darmstadt): als Ganzes nicht teilbar – am flachen Knick auf Gehrung in zwei Teile mit Fuge', () => {
    const fp = { type: 'polyline', points: P([[15.1, 25.4], [-10.9, 1.4], [-0.7, -8], [15.3, -10.7]]), width: 13.5, alignment: 'center' };
    const b = { ...building([]), footprint: fp };
    const r = regenerateBuilding({ building: b, blockPlanGenerationParamsList: [], options: {} } as never) as unknown as { success: boolean; plotraObjects: any[] };
    expect(r.success).toBe(true);
    const bs = r.plotraObjects.filter((o) => o.type === 'building');
    expect(bs).toHaveLength(2);
    expect(bs.every((x) => x.detailing.type === 'detailed' && x.properties.complexId === 'ff')).toBe(true);
    expect(bs[0].footprint.joints.end).toBeCloseTo(bs[1].footprint.joints.start, 5);
    // die Teile decken den Umriss der Linie
    const area = (q: { x: number; y: number }[]) => Math.abs(q.reduce((s0, p0, i) => s0 + p0.x * q[(i + 1) % q.length]!.y - q[(i + 1) % q.length]!.x * p0.y, 0) / 2);
    expect(area(lineOutline(bs[0].footprint)) + area(lineOutline(bs[1].footprint))).toBeCloseTo(area(lineOutline(fp as never)), 0);
  });

  it('Dreieck 30 m: Riegel mit schrägen Giebeln an der längsten Seite, Spitze als Knoten ohne Wohnungen', () => {
    const r0 = 17.3;
    const tri = [0, 1, 2].map((i) => ({ x: r0 * Math.cos(Math.PI / 2 + (2 * Math.PI * i) / 3), y: r0 * Math.sin(Math.PI / 2 + (2 * Math.PI * i) / 3) }));
    const r = regen(tri);
    expect(r.success).toBe(true);
    const bs = r.plotraObjects.filter((o) => o.type === 'building');
    expect(bs.filter((b) => b.detailing.type === 'detailed')).toHaveLength(1);
    expect(bs.filter((b) => b.properties.hub)).toHaveLength(1);
  });

  it('Winkel 135°: auf Gehrung in zwei Flügel geteilt, der Schnitt verdeckt', () => {
    const r = regen(P([[0, 0], [35, 0], [35 + 23.3, 23.3], [35 + 23.3 - 9.55, 23.3 + 9.55], [35 - 5.6, 13.5], [0, 13.5]]));
    expect(r.success).toBe(true);
    const bs = r.plotraObjects.filter((o) => o.type === 'building');
    expect(bs).toHaveLength(2);
    expect(bs.every((b) => b.detailing.type === 'detailed' && b.footprint.points.length === 2 && b.footprint.covered?.length === 1)).toBe(true);
  });
  it('großes Fünfeck (Inkreis Ø 30 m): Riegel an einer Kante + Punkthaus mit Kreuzteilung, der Schnitt verdeckt', () => {
    const R = 15 / Math.cos(Math.PI / 5);
    const r = regen(Array.from({ length: 5 }, (_, i) => ({ x: R * Math.cos(Math.PI / 2 + (2 * Math.PI * i) / 5), y: R * Math.sin(Math.PI / 2 + (2 * Math.PI * i) / 5) })));
    expect(r.success).toBe(true);
    const bs = r.plotraObjects.filter((o) => o.type === 'building');
    const lines = bs.filter((b) => b.detailing.type === 'detailed');
    expect(lines).toHaveLength(1);
    expect(lines[0].footprint.covered?.length).toBe(1);
    expect(bs.filter((b) => b.detailing.fan?.layout)).toHaveLength(1);
    expect(new Set(bs.map((b) => b.properties.complexId)).size).toBe(1);
  });

  it('Dreieck 40 m: zwei Riegel hintereinander, die Spitze als Knoten', () => {
    const r0 = 23.1;
    const r = regen([0, 1, 2].map((i) => ({ x: r0 * Math.cos(Math.PI / 2 + (2 * Math.PI * i) / 3), y: r0 * Math.sin(Math.PI / 2 + (2 * Math.PI * i) / 3) })));
    expect(r.success).toBe(true);
    const bs = r.plotraObjects.filter((o) => o.type === 'building');
    expect(bs.filter((b) => b.detailing.type === 'detailed')).toHaveLength(2);
    expect(bs.filter((b) => b.properties.hub)).toHaveLength(1);
  });
  it('kleines Quadrat 16 × 16 m und Rundbau Ø 18 m: Kreuzteilung mit vier 1-Zimmer-Wohnungen', () => {
    for (const poly of [P([[-8, -8], [8, -8], [8, 8], [-8, 8]]), Array.from({ length: 24 }, (_, i) => ({ x: 9 * Math.cos((2 * Math.PI * i) / 24), y: 9 * Math.sin((2 * Math.PI * i) / 24) }))]) {
      const r = regen(poly);
      expect(r.success).toBe(true);
      const bs = r.plotraObjects.filter((o) => o.type === 'building');
      expect(bs).toHaveLength(1);
      expect(bs[0].detailing.fan?.layout).toBe('cross');
      expect(bs[0].detailing.fan?.units).toHaveLength(4);
    }
  });

  it('Quadrat 18 × 18 m bleibt Punkthaus aus der Linie; Rechteck 34 × 24 m: Zeilenpaar statt Flurring mit 14 m langen Eckwohnungen', () => {
    const q = regen(P([[-9, -9], [9, -9], [9, 9], [-9, 9]])).plotraObjects.filter((o) => o.type === 'building');
    expect(q).toHaveLength(1);
    expect(q[0].detailing.type).toBe('detailed');
    const r = regen(P([[-17, -12], [17, -12], [17, 12], [-17, 12]])).plotraObjects.filter((o) => o.type === 'building');
    expect(r).toHaveLength(2);
    expect(r.every((b) => b.detailing.type === 'detailed' && b.footprint.points.length === 2)).toBe(true);
  });
});
