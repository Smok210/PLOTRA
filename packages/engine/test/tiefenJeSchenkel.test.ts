/**
 * Tiefe je Schenkel (Nutzer 14.11.2026): Baukörper mit verschieden tiefen Seiten – L-Winkel 12/14 m, Blockrand mit 14 m tiefem Süd-
 * und Ostschenkel und 12 m tiefem Nord- und Westschenkel, rechtwinklig und mit 84°/96°-Ecken. Geprüft werden der Umriss (Gehrung ohne
 * Versatz, keine Überlappung, keine Lücke), die Eckteilung (regelkonform, flacherer Schenkel als erster), der Erhalt der Tiefen beim
 * Bearbeiten und der Laubengang-Schalter je Seite.
 */
import { describe, expect, it } from 'vitest';
import polygonClipping from 'polygon-clipping';
import { buildingSolid, createDetailedBuilding, regenerateBuilding } from '../src/index.js';
import { offsetPolyline } from '../src/geometry.js';
import { cornerPairOk, segmentRun } from '../src/segmentation.js';
import { planBlock } from '../src/floorplan.js';
import { GENERIC_ID, getVariant } from '../src/typologies.js';
import { DEFAULT_BLOCK_PLAN_CONFIG } from '../src/defaults.js';
import { isLaubengangId } from '../src/typologies.js';
import type { Building, DetailedDetailing, Point2, PolylineFootprint } from '../src/types.js';

type Ring = [number, number][];
const DIST = { targetDistribution: [{ name: 'Studio', percentage: 10 }, { name: '1-bed', percentage: 30 }, { name: '2-bed', percentage: 40 }, { name: '3-bed', percentage: 20 }] } as never;

function create(points: Point2[], width: number, widths: number[] | undefined, closed: boolean, extra: Partial<PolylineFootprint> = {}): Building {
  const r = createDetailedBuilding({
    footprint: { type: 'polyline', points, width, alignment: 'center', ...(widths ? { widths } : {}), ...extra },
    transformation: { position: { x: 0, y: 0 }, rotation: 0 },
    buildingSpecification: {
      targetUnitDistribution: DIST,
      blockPlanConfig: DEFAULT_BLOCK_PLAN_CONFIG,
      startIsGable: !closed,
      endIsGable: !closed,
      numberOfFloors: 5,
      firstFloorHeight: 4,
      floorHeight: 3,
      isClosed: closed,
    },
    seed: 7,
  });
  expect(r.success).toBe(true);
  return r.plotraObjects[0] as Building;
}

const blocksOf = (b: Building) => (b.detailing as DetailedDetailing).blocks;
const areaOf = (ring: Ring): number => Math.abs(ring.reduce((s, p, i) => { const q = ring[(i + 1) % ring.length]!; return s + p[0] * q[1] - q[0] * p[1]; }, 0)) / 2;

/** Grundflächen der Baukörper (Unterseite jeder Box des block-volume-Meshes) in Weltkoordinaten (Gebäude ohne Drehung) */
function volumeQuads(b: Building): Ring[] {
  const out: Ring[] = [];
  for (const m of (b.detailing as DetailedDetailing).meshDatas ?? []) {
    if (m.properties.type !== 'block-volume') continue;
    const p = m.mesh.positions;
    for (let k = 0; k + 24 <= p.length; k += 24) out.push([0, 1, 2, 3].map((i) => [p[k + 3 * i]! + b.transformation.position.x, p[k + 3 * i + 1]! + b.transformation.position.y]) as Ring);
  }
  return out;
}

/** Soll-Umriss: Mittellinie ± halbe Tiefe je Seite, an den Knicken Schnitt der Versatzlinien (Gehrung) */
function mitredArea(points: Point2[], widths: number[], closed: boolean): number {
  const left = offsetPolyline(points, widths.map((w) => w / 2));
  const right = offsetPolyline(points, widths.map((w) => -w / 2));
  if (closed) return Math.abs(areaOf(left.slice(0, -1).map((p) => [p.x, p.y])) - areaOf(right.slice(0, -1).map((p) => [p.x, p.y])));
  return areaOf([...left, ...right.reverse()].map((p) => [p.x, p.y]));
}

function expectCleanOutline(b: Building, points: Point2[], widths: number[], closed: boolean): void {
  const quads = volumeQuads(b);
  const sum = quads.reduce((s, q) => s + areaOf(q), 0);
  const polys = quads.map((q) => [q]) as unknown as Parameters<typeof polygonClipping.union>;
  const union = polygonClipping.union(...polys) as unknown as Ring[][];
  const unionArea = union.reduce((s, poly) => s + areaOf(poly[0]!) - poly.slice(1).reduce((t, h) => t + areaOf(h), 0), 0);
  const want = mitredArea(points, widths, closed);
  // keine Überlappung (Summe = Vereinigung) und keine Lücke/kein Versatz (Vereinigung = Gehrungsumriss)
  expect(Math.abs(sum - unionArea)).toBeLessThan(0.05);
  expect(Math.abs(unionArea - want)).toBeLessThan(0.05);
}

/** rote Ampel 'Ecke' = Rückfall-Teilung mit verletzten Eckregeln */
const eckeRed = (bl: ReturnType<typeof blocksOf>[number]) => bl.teilung?.fields.filter((f) => f.fit?.kind === 'Ecke').length ?? 0;

/**
 * Jeder Abschnitt hat eine Teilung; Ecken zwischen verschieden tiefen Schenkeln sind regelkonform geteilt. Gleich tiefe Ecken sind
 * nicht schlechter als im Ring mit einheitlicher Tiefe (`uniform`: Anzahl roter Eckfelder dort, Tiefe → Anzahl).
 */
function expectCornersRuleConform(b: Building, uniform?: Map<number, number>): void {
  for (const bl of blocksOf(b)) {
    expect(bl.teilung, `${bl.typologyId} ohne Teilung`).toBeTruthy();
    const ws = bl.widths;
    if (bl.centerline.length === 3 && (!ws || ws[0] === ws[1]) && uniform) continue;
    expect(eckeRed(bl)).toBe(0);
  }
  if (!uniform) return;
  const fpw = (b.footprint as PolylineFootprint).width;
  const reds = new Map<number, number>();
  for (const bl of blocksOf(b)) if (bl.centerline.length === 3 && (!bl.widths || bl.widths[0] === bl.widths[1])) reds.set(bl.widths?.[0] ?? fpw, (reds.get(bl.widths?.[0] ?? fpw) ?? 0) + eckeRed(bl));
  for (const [w, n] of reds) expect(n).toBeLessThanOrEqual(uniform.get(w) ?? 0);
}

const rad = (deg: number) => (deg * Math.PI) / 180;
const L_PTS: Point2[] = [{ x: 0, y: 0 }, { x: 40, y: 0 }, { x: 40, y: 35 }];
const RING = (deg: number): Point2[] => {
  const e = { x: 58 * Math.cos(rad(deg)), y: 58 * Math.sin(rad(deg)) };
  return [{ x: 0, y: 0 }, { x: 72, y: 0 }, { x: 72 + e.x, y: e.y }, { x: e.x, y: e.y }, { x: 0, y: 0 }];
};

describe('Tiefe je Schenkel', () => {
  it('L-Winkel 12/14 m: Gehrung ohne Versatz, Eckteilung regelkonform, Tiefen an Footprint und Abschnitten', () => {
    const b = create(L_PTS, 12, [12, 14], false);
    expect((b.footprint as PolylineFootprint).widths).toEqual([12, 14]);
    expectCleanOutline(b, L_PTS, [12, 14], false);
    expectCornersRuleConform(b);
    const corner = blocksOf(b).find((bl) => bl.centerline.length === 3)!;
    // flacherer Schenkel zuerst (Kern), der tiefere als zweiter Arm
    expect(corner.widths).toEqual([12, 14]);
    // gerade Abschnitte des 14-m-Schenkels tragen ihre Tiefe, die des 12-m-Schenkels nicht (= footprint.width)
    const straight = blocksOf(b).filter((bl) => bl.centerline.length === 2);
    expect(straight.some((bl) => bl.widths?.[0] === 14)).toBe(true);
    expect(straight.every((bl) => !bl.widths || bl.widths[0] === 14)).toBe(true);
  });

  it('L-Winkel 14/12 m: die Ecke dreht um, der 12-m-Schenkel wird ihr erster', () => {
    const b = create(L_PTS, 14, [14, 12], false);
    expectCleanOutline(b, L_PTS, [14, 12], false);
    expectCornersRuleConform(b);
    const corner = blocksOf(b).find((bl) => bl.centerline.length === 3)!;
    expect(corner.widths).toEqual([12, 14]);
    // umgekehrt orientiert: die Mittellinie beginnt auf dem zweiten Footprint-Segment (x = 40)
    expect(corner.centerline[0]!.x).toBeCloseTo(40, 3);
  });

  for (const deg of [90, 84, 96]) {
    it(`Blockrand mit zwei Tiefen (Süd/Ost 14 m, Nord/West 12 m), Ecken ${deg}°/${180 - deg}°: Umriss sauber, alle Abschnitte geteilt`, () => {
      const pts = RING(deg);
      const ws = [14, 14, 12, 12];
      const b = create(pts, 12, ws, true);
      expect((b.footprint as PolylineFootprint).widths).toEqual(ws);
      expectCleanOutline(b, pts, ws, true);
      // Vergleich: rote Eckfelder gleich tiefer Ecken im Ring mit einheitlicher Tiefe (bekannte Lücken der Eck-Matrix, z. B. 14 m / 84°)
      const uniform = new Map<number, number>();
      for (const w of [12, 14]) uniform.set(w, blocksOf(create(pts, w, undefined, true)).filter((bl) => bl.centerline.length === 3).reduce((s, bl) => s + eckeRed(bl), 0));
      expectCornersRuleConform(b, uniform);
      const corners = blocksOf(b).filter((bl) => bl.centerline.length === 3);
      expect(corners).toHaveLength(4);
      const mixed = corners.filter((bl) => bl.widths && bl.widths[0] !== bl.widths[1]);
      expect(mixed).toHaveLength(2);
      for (const c of mixed) expect(c.widths).toEqual([12, 14]);
    });
  }

  it('einheitliche Tiefe: ohne Liste und mit gleichen Werten dasselbe Ergebnis, keine Tiefen an den Abschnitten', () => {
    const pts = RING(90);
    const a = create(pts, 13, undefined, true);
    const b = create(pts, 13, [13, 13, 13, 13], true);
    expect((b.footprint as PolylineFootprint).widths).toBeUndefined();
    expect(blocksOf(b).every((bl) => bl.widths === undefined)).toBe(true);
    expect(JSON.stringify(blocksOf(b))).toBe(JSON.stringify(blocksOf(a)));
  });

  it('Segmentierung: gleichwertige Schenkel – Band vor dem Kern und zweiter Arm so lang wie in der gleich tiefen Ecke', () => {
    // Ring mit langen Seiten (die Schenkel bleiben beim Sollmaß), Tiefen abwechselnd 12/14 m
    const ring = [{ x: 0, y: 0 }, { x: 70, y: 0 }, { x: 70, y: 70 }, { x: 0, y: 70 }];
    const d = (p: Point2, q: Point2) => Math.hypot(q.x - p.x, q.y - p.y);
    const legs = (w: number) => {
      const c = segmentRun(ring, true, w, DEFAULT_BLOCK_PLAN_CONFIG)!.find((x) => x.corner)!;
      return [d(c.centerline[0]!, c.centerline[1]!), d(c.centerline[1]!, c.centerline[2]!)] as const;
    };
    const u12 = legs(12);
    const u14 = legs(14);
    const mix = segmentRun(ring, true, 12, DEFAULT_BLOCK_PLAN_CONFIG, undefined, { widths: [12, 14, 12, 14] })!;
    const corners = mix.filter((x) => x.corner);
    expect(corners).toHaveLength(4);
    for (const c of corners) {
      expect(c.widths).toEqual([12, 14]);
      const L1 = d(c.centerline[0]!, c.centerline[1]!);
      const L2 = d(c.centerline[1]!, c.centerline[2]!);
      // Band vor dem Eckquadrat (erster Schenkel minus halbe Tiefe des zweiten) wie in der 12-m-Ecke, Arm (zweiter Schenkel minus
      // halbe Tiefe des ersten) wie in der 14-m-Ecke
      expect(L1 - 7).toBeCloseTo(u12[0] - 6, 6);
      expect(L2 - 6).toBeCloseTo(u14[1] - 7, 6);
    }
  });

  it('Bearbeiten: Tiefen bleiben bei Mix-Änderung, beim Verschieben eines Punkts und beim Einfügen eines Punkts; eine neue Gesamttiefe setzt sie zurück', () => {
    const b = create(RING(90), 12, [14, 14, 12, 12], true);
    const mixed = regenerateBuilding({ building: b, options: { changedParameter: 'unit_mix', targetUnitDistribution: DIST } }).plotraObjects[0] as Building;
    expect((mixed.footprint as PolylineFootprint).widths).toEqual([14, 14, 12, 12]);
    expect(blocksOf(mixed).filter((bl) => bl.widths).length).toBe(blocksOf(b).filter((bl) => bl.widths).length);

    const fp = b.footprint as PolylineFootprint;
    const moved = { ...fp, points: fp.points.map((p, i) => (i === 2 ? { x: p.x + 2, y: p.y } : { ...p })) };
    const r1 = regenerateBuilding({ building: b, options: { editedFootprint: moved, changedParameter: 'reference_line' } }).plotraObjects[0] as Building;
    expect((r1.footprint as PolylineFootprint).widths).toEqual([14, 14, 12, 12]);

    // Punkt auf der Südseite eingefügt, die App kopiert die alte Liste mit: die neue Seite erbt die Tiefe der Südseite
    const ins = { ...fp, points: [fp.points[0]!, { x: (fp.points[0]!.x + fp.points[1]!.x) / 2, y: fp.points[0]!.y }, ...fp.points.slice(1)] };
    const r2 = regenerateBuilding({ building: b, options: { editedFootprint: ins, changedParameter: 'reference_line' } }).plotraObjects[0] as Building;
    expect((r2.footprint as PolylineFootprint).widths).toEqual([14, 14, 14, 12, 12]);

    const flat = { ...fp, width: 13 };
    delete (flat as { widths?: number[] }).widths;
    const r3 = regenerateBuilding({ building: { ...b, footprint: flat }, options: { changedParameter: 'width' } }).plotraObjects[0] as Building;
    expect((r3.footprint as PolylineFootprint).widths).toBeUndefined();
    expect(blocksOf(r3).every((bl) => bl.widths === undefined)).toBe(true);
  });

  it('Bezugslinie an der Fassade (alignment left): die Fassade bleibt liegen, jede Seite rückt um ihre halbe Tiefe', () => {
    const r = createDetailedBuilding({
      footprint: { type: 'polyline', points: L_PTS, width: 12, widths: [12, 14], alignment: 'left' },
      transformation: { position: { x: 0, y: 0 }, rotation: 0 },
      buildingSpecification: { targetUnitDistribution: DIST, blockPlanConfig: DEFAULT_BLOCK_PLAN_CONFIG, startIsGable: true, endIsGable: true, numberOfFloors: 4, firstFloorHeight: 4, floorHeight: 3, isClosed: false },
    });
    const b = r.plotraObjects[0] as Building;
    // Mittellinie des ersten Schenkels 6 m rechts der Bezugslinie (y = −6), die des zweiten 7 m rechts (x = 47)
    const pos = b.transformation.position;
    const all = blocksOf(b).flatMap((bl) => bl.centerline.map((p) => ({ x: p.x + pos.x, y: p.y + pos.y })));
    expect(all.some((p) => Math.abs(p.y + 6) < 1e-6)).toBe(true);
    expect(all.some((p) => Math.abs(p.x - 47) < 1e-6)).toBe(true);
    expect(all.every((p) => Math.abs(p.y + 6) < 1e-6 || Math.abs(p.x - 47) < 1e-6)).toBe(true);
  });

  it('Laubengang je Seite: nur die 10,5 m tiefe Seite mit Laubengang, abschaltbar je Seite', () => {
    const pts = [{ x: 0, y: 0 }, { x: 62, y: 0 }, { x: 62, y: 45 }];
    const on = create(pts, 10.5, [10.5, 13], false, { laubengang: [true, null] });
    const straight = blocksOf(on).filter((bl) => bl.centerline.length === 2);
    const onSide0 = straight.filter((bl) => Math.abs(bl.centerline[0]!.y - bl.centerline[1]!.y) < 1e-6);
    const onSide1 = straight.filter((bl) => Math.abs(bl.centerline[0]!.x - bl.centerline[1]!.x) < 1e-6);
    expect(onSide0.length).toBeGreaterThan(0);
    expect(onSide0.every((bl) => isLaubengangId(bl.typologyId))).toBe(true);
    expect(onSide1.some((bl) => isLaubengangId(bl.typologyId))).toBe(false);
    expect((on.footprint as PolylineFootprint).laubengang).toEqual([true, null]);
    const off = create(pts, 10.5, [10.5, 13], false, { laubengang: [false, null] });
    expect(blocksOf(off).some((bl) => isLaubengangId(bl.typologyId))).toBe(false);
  });

  it('Abstandsflächen: die Fassaden der Abstandsflächen-Geometrie liegen auf dem Baukörper, jede Seite mit ihrer Tiefe', () => {
    // Ring 80 × 62 m, Süd 14, Ost 13, Nord 12, West 13 m (Standardtiefe 13 m): früher rechnete buildingSolid mit der Standardtiefe
    const pts = [{ x: 0, y: 0 }, { x: 80, y: 0 }, { x: 80, y: 62 }, { x: 0, y: 62 }, { x: 0, y: 0 }];
    const b = create(pts, 13, [14, 13, 12, 13], true);
    const solid = buildingSolid(b)!;
    const sp = solid.parts.flatMap((q) => q.quad);
    const vp = volumeQuads(b).flat();
    const ext = (xs: number[]) => [Math.min(...xs), Math.max(...xs)];
    const [sy0, sy1] = ext(sp.map((p) => p.y));
    const [vy0, vy1] = ext(vp.map((p) => p[1]!));
    expect(sy0).toBeCloseTo(-7, 6);
    expect(sy1).toBeCloseTo(68, 6);
    expect(sy0).toBeCloseTo(vy0, 6);
    expect(sy1).toBeCloseTo(vy1, 6);
    // Fläche der Abstandsflächen-Teile = Gehrungsumriss mit der Tiefe je Seite (keine Überlappung, keine Lücke)
    const union = polygonClipping.union(...(solid.parts.map((q) => [q.quad.map((p) => [p.x, p.y] as [number, number])] as [number, number][][]) as [Parameters<typeof polygonClipping.union>[0], ...Parameters<typeof polygonClipping.union>[0][]]));
    const uArea = union.reduce((s, poly) => s + areaOf(poly[0]!) - poly.slice(1).reduce((t, h) => t + areaOf(h), 0), 0);
    expect(uArea).toBeCloseTo(mitredArea(pts, [14, 13, 12, 13], true), 3);
    // ohne Detaillierung (Volumen aus dem Footprint) dieselben Fassaden
    const vol: Building = { ...b, detailing: { type: 'volume', height: 15 } as never };
    const vy = buildingSolid(vol)!.parts.flatMap((q) => q.quad.map((p) => p.y));
    expect(Math.min(...vy)).toBeCloseTo(-7, 6);
    expect(Math.max(...vy)).toBeCloseTo(68, 6);
  });

  it('Laubengang je Seite bleibt beim Bearbeiten stabil: eine automatische Seite schaltet nicht auf Laubengang um', () => {
    const pts = [{ x: 0, y: 0 }, { x: 62, y: 0 }, { x: 62, y: 45 }];
    const b = create(pts, 11.5, [10.5, 11.5], false, { laubengang: [true, null] });
    const side1 = (x: Building) => {
      const pos = x.transformation.position;
      return blocksOf(x).filter((bl) => bl.centerline.length === 2 && Math.abs(bl.centerline[0]!.x - bl.centerline[1]!.x) < 1e-6 && Math.abs(bl.centerline[0]!.x + pos.x - 62) < 1);
    };
    expect(side1(b).length).toBeGreaterThan(0);
    expect(side1(b).some((bl) => isLaubengangId(bl.typologyId))).toBe(false);
    const fp = structuredClone(b.footprint) as PolylineFootprint;
    fp.points[2] = { x: fp.points[2]!.x, y: fp.points[2]!.y + 1 };
    const r = regenerateBuilding({ building: b, options: { editedFootprint: fp, changedParameter: 'reference_line' } }).plotraObjects[0] as Building;
    expect((r.footprint as PolylineFootprint).laubengang).toEqual([true, null]);
    expect(side1(r).length).toBeGreaterThan(0);
    expect(side1(r).some((bl) => isLaubengangId(bl.typologyId))).toBe(false);
    // die Laubengang-Seite bleibt Laubengang
    const side0 = blocksOf(r).filter((bl) => bl.centerline.length === 2 && Math.abs(bl.centerline[0]!.y - bl.centerline[1]!.y) < 1e-6);
    expect(side0.length).toBeGreaterThan(0);
    expect(side0.every((bl) => isLaubengangId(bl.typologyId))).toBe(true);
  });

  it('Laubengang ohne Schalter (ältere Gebäude): bleibt nur auf der Seite, auf der er lag', () => {
    const pts = [{ x: 0, y: 0 }, { x: 62, y: 0 }, { x: 62, y: 45 }];
    // ohne Liste: 10,5-m-Seite automatisch Laubengang, 11,5-m-Seite Spänner
    const b = create(pts, 11.5, [10.5, 11.5], false);
    const lgOn = (x: Building, horizontal: boolean) =>
      blocksOf(x).filter((bl) => bl.centerline.length === 2 && (Math.abs(bl.centerline[0]![horizontal ? 'y' : 'x'] - bl.centerline[1]![horizontal ? 'y' : 'x']) < 1e-6)).map((bl) => isLaubengangId(bl.typologyId));
    expect(lgOn(b, true).every(Boolean)).toBe(true);
    expect(lgOn(b, false).some(Boolean)).toBe(false);
    const fp = structuredClone(b.footprint) as PolylineFootprint;
    fp.points[2] = { x: fp.points[2]!.x, y: fp.points[2]!.y + 1 };
    const r = regenerateBuilding({ building: b, options: { editedFootprint: fp, changedParameter: 'reference_line' } }).plotraObjects[0] as Building;
    expect(lgOn(r, true).every(Boolean)).toBe(true);
    expect(lgOn(r, false).some(Boolean)).toBe(false);
  });

  it('Ecke zwischen verschieden tiefen Schenkeln: Ersatzteilung für den Server, regelkonform und mit anderen Feldern', () => {
    const deg = 96;
    const rad = (deg * Math.PI) / 180;
    const e = { x: 62 * Math.cos(rad), y: 62 * Math.sin(rad) };
    const pts = [{ x: 0, y: 0 }, { x: 80, y: 0 }, { x: 80 + e.x, y: e.y }, { x: e.x, y: e.y }, { x: 0, y: 0 }];
    const b = create(pts, 13, [14, 13, 12, 13], true);
    const corners = blocksOf(b).filter((bl) => bl.centerline.length === 3);
    const two = corners.filter((bl) => bl.widths && Math.abs(bl.widths[0]! - bl.widths[1]!) > 1e-6);
    expect(two.length).toBe(4);
    const withAlt = two.filter((bl) => bl.teilung?.alt);
    expect(withAlt.length).toBeGreaterThan(0);
    for (const bl of withAlt) expect(JSON.stringify(bl.teilung!.alt!.fields)).not.toBe(JSON.stringify(bl.teilung!.fields));
    // gleich tiefe Ecken: eine Ersatzteilung hat höchstens dieselben Felder je eine Stufe kleiner (Nutzer 13.12.2026: Ecken ohne Ersatz
    // blieben bei „Wohnungen passen nicht“ ohne Grundriss), nie größere Wohnungen
    const u = create(pts, 13, undefined, true);
    const ORDER = ['Studio', '1-bed', '2-bed', '3-bed', '4-bed'];
    for (const bl of blocksOf(u).filter((x) => x.centerline.length === 3)) {
      // nur die Ersatzteilung mit denselben Feldern (die Kette enthält seit 13.12.2026 auch andere Aufteilungen derselben Ecke)
      let alt = bl.teilung?.alt;
      while (alt && JSON.stringify(alt.fields.map((f) => f.rects)) !== JSON.stringify(bl.teilung!.fields.map((f) => f.rects))) alt = alt.alt;
      if (!alt || alt.fields.length !== bl.teilung!.fields.length) continue;
      alt.fields.forEach((f, i) => expect(ORDER.indexOf(f.unitType)).toBeLessThanOrEqual(ORDER.indexOf(bl.teilung!.fields[i]!.unitType)));
    }
  });

  it('Segmentierung: kurze tiefe Seite zwischen zwei Ecken – ihr langer Schenkel bleibt der erste (mit dem Kern)', () => {
    // 13 m tiefe Seite von 32,7 m zwischen zwei Ecken, die anderen Seiten 12 m (wie Leipziger 1): der Rest passt auf keine Weise ins
    // Fenster; als zweiter Schenkel (flacherer zuerst) läge der lange Schenkel 4,4 m darüber, als erster 0,5 m
    const pts = [{ x: 0, y: 0 }, { x: 32.7, y: 0 }, { x: 32.7, y: 60 }, { x: 0, y: 60 }];
    const segs = segmentRun(pts, true, 13, DEFAULT_BLOCK_PLAN_CONFIG, { start: false, end: false }, { widths: [13, 12, 13, 12] })!;
    const corners = segs.filter((s) => s.corner);
    expect(corners).toHaveLength(4);
    const d = (a: Point2, b: Point2) => Math.hypot(a.x - b.x, a.y - b.y);
    for (const c of corners) {
      const [a, p, b] = c.centerline as [Point2, Point2, Point2];
      expect(c.widths).toEqual([13, 12]);
      expect(d(a, p)).toBeGreaterThan(d(p, b));
    }
    // passt die flachere Richtung ins Fenster, gilt sie weiter (Seite 34 m: Schenkel beim Sollmaß, alle Paare regelkonform)
    const ok = segmentRun([{ x: 0, y: 0 }, { x: 34, y: 0 }, { x: 34, y: 60 }, { x: 0, y: 60 }], true, 13, DEFAULT_BLOCK_PLAN_CONFIG, { start: false, end: false }, { widths: [13, 12, 13, 12] })!;
    for (const c of ok.filter((s) => s.corner)) {
      const [a, p, b] = c.centerline as [Point2, Point2, Point2];
      const [wf, wsec] = c.widths as [number, number];
      expect(wf).toBe(12);
      expect(cornerPairOk(wf, d(a, p) + (wf - wsec) / 2, d(p, b) - (wf - wsec) / 2, wsec)).toBe(true);
    }
  });

  it('Bearbeiten ohne Geometrieänderung: Tiefen am Footprint, mit denen die Abschnitte nicht zugeschnitten sind, werden angewendet', () => {
    const b = create(RING(90), 13, undefined, true);
    const fp = { ...(b.footprint as PolylineFootprint), widths: [12, 14, 12, 14] };
    const r = regenerateBuilding({ building: { ...b, footprint: fp }, options: { targetUnitDistribution: DIST } }).plotraObjects[0] as Building;
    expect((r.footprint as PolylineFootprint).widths).toEqual([12, 14, 12, 14]);
    expect(blocksOf(r).some((bl) => bl.widths?.includes(14))).toBe(true);
    // stimmig zugeschnitten: ein zweiter Lauf ändert die Abschnitte nicht
    const r2 = regenerateBuilding({ building: r, options: { targetUnitDistribution: DIST } }).plotraObjects[0] as Building;
    expect(blocksOf(r2).map((bl) => bl.centerline)).toEqual(blocksOf(r).map((bl) => bl.centerline));
    // einheitliche Tiefe: die Abschnitte bleiben wie sie sind (keine neue Segmentierung)
    const u = regenerateBuilding({ building: b, options: { targetUnitDistribution: DIST } }).plotraObjects[0] as Building;
    expect(blocksOf(u).map((bl) => bl.centerline)).toEqual(blocksOf(b).map((bl) => bl.centerline));
  });

  it('Eckteilung mit ausgeschlossener Feldaufteilung: eine andere Aufteilung oder keine regelkonforme', () => {
    const b = create(RING(90), 12, [14, 14, 12, 12], true);
    const bl = blocksOf(b).find((x) => x.centerline.length === 3 && x.widths && x.widths[0] !== x.widths[1])!;
    const v = getVariant(bl.typologyId, bl.variantId);
    const base = {
      centerline: bl.centerline, width: bl.widths![0]!, widths: bl.widths, typologyId: bl.typologyId, variantId: bl.variantId, units: v.units,
      numberOfFloors: bl.numberOfFloors, firstFloorHeight: 4, floorHeight: 3, floorFunctionIds: bl.floorFunctionIds, startGable: false, endGable: false,
      blockIndex: 0, buildingId: 'b', cfg: DEFAULT_BLOCK_PLAN_CONFIG, flipped: bl.isFlipped ?? undefined,
    };
    const p0 = planBlock(base);
    expect(p0.cornerSig).toBeTruthy();
    const p1 = planBlock({ ...base, excludeCorner: [p0.cornerSig!] });
    if (p1.cornerSig) expect(p1.cornerSig).not.toBe(p0.cornerSig);
    else expect(p1.cornerViolations).toBeGreaterThan(0);
    // ohne Ausschluss unverändert (Zwischenspeicher der Eckteilung)
    expect(planBlock(base).cornerSig).toBe(p0.cornerSig);
  });
});

describe('Tiefe je Schenkel und Laubengang (Zusammenführung 15.11.2026)', () => {
  const CFG = DEFAULT_BLOCK_PLAN_CONFIG;
  const sq = [{ x: 0, y: 0 }, { x: 70, y: 0 }, { x: 70, y: 70 }, { x: 0, y: 70 }];

  it('eine Tiefe als Liste: dieselbe Segmentierung wie ohne Liste (Stoß-Ecken, Galerieseite je Arm), Tiefen an allen Abschnitten', () => {
    const plain = segmentRun(sq, true, 10, CFG, undefined, { laubengang: true })!;
    const list = segmentRun(sq, true, 12, CFG, undefined, { laubengang: [true, true, true, true], widths: [10, 10, 10, 10] })!;
    const strip = (x: typeof plain) => x.map((b) => ({ cl: b.centerline, t: b.typologyId, g: b.courtGallery, o: b.lgArmBOuter, s: b.startGable, e: b.endGable }));
    expect(strip(list)).toEqual(strip(plain));
    // Stoß-Ecken unter 11 m: nur gerade Laubengang-Abschnitte, jeder mit der Tiefe 10 m
    expect(list.every((b) => !b.corner && isLaubengangId(b.typologyId) && b.laubengang === true)).toBe(true);
    expect(list.every((b) => b.widths.length === b.centerline.length - 1 && b.widths.every((w) => w === 10))).toBe(true);
  });

  it('verschieden tiefe Laubengang-Seiten: kein Stoß und kein Laubengang-Eckabschnitt, Ecken Spänner bzw. generisch, Laubengang in den geraden Abschnitten', () => {
    // unter 11 m (10/9,5 m): generische Ecken; ab 11 m (11,5/12 m): Spänner-Eckmodule
    for (const ws of [[10, 9.5, 10, 9.5], [11.5, 12, 11.5, 12]]) {
      const segs = segmentRun(sq, true, ws[0]!, CFG, undefined, { laubengang: true, widths: ws })!;
      expect(segs, ws.join('/')).not.toBeNull();
      const corners = segs.filter((b) => b.corner);
      expect(corners).toHaveLength(4);
      for (const c of corners) {
        expect(isLaubengangId(c.typologyId)).toBe(false);
        expect(c.lgArmBOuter).toBeUndefined();
        expect([...c.widths].sort()).toEqual([...new Set(ws)].sort());
      }
      const straight = segs.filter((b) => !b.corner);
      expect(straight.length).toBeGreaterThan(0);
      expect(straight.some((b) => isLaubengangId(b.typologyId))).toBe(true);
      for (const b of straight) {
        expect(b.widths).toHaveLength(1);
        expect(b.startGable || b.endGable).toBe(false);
        if (isLaubengangId(b.typologyId)) expect(b.laubengang).toBe(true);
      }
    }
  });

  it('Gebäude mit verschieden tiefen Laubengang-Seiten: jeder Abschnitt hat eine Teilung, Laubengang-Abschnitte mit Galerie nach ihrer Tiefe', () => {
    for (const [w, ws] of [[10, [10, 9.5, 10, 9.5]], [11.5, [11.5, 12, 11.5, 12]]] as const) {
      const pts = [...sq, sq[0]!];
      const b = create(pts, w, [...ws], true, { laubengang: [true, true, true, true] });
      expect((b.footprint as PolylineFootprint).widths).toEqual([...ws]);
      let lg = 0;
      for (const bl of blocksOf(b)) {
        // unter 11 m sind die Ecken generisch (freie Suche, keine Teilung der Engine), alle übrigen Abschnitte haben eine
        if (bl.typologyId !== GENERIC_ID) expect(bl.teilung, `${w}: ${bl.typologyId}`).toBeTruthy();
        if (bl.teilung?.access !== 'laubengang') continue;
        lg++;
        expect(bl.centerline).toHaveLength(2);
        const d = bl.widths?.[0] ?? w;
        // Galerie an der Fassade des eigenen Abschnitts (Tiefe d): ein Galeriepunkt liegt d/2 von der Mittellinie
        const [a, c] = bl.centerline as [Point2, Point2];
        const len = Math.hypot(c.x - a.x, c.y - a.y);
        const nrm = { x: -(c.y - a.y) / len, y: (c.x - a.x) / len };
        const off = bl.teilung.galleries![0]!.rect.map((q) => Math.abs((q.x - a.x) * nrm.x + (q.y - a.y) * nrm.y));
        expect(Math.max(...off)).toBeCloseTo(d / 2 - CFG.outerWallThickness, 6);
        // Rückfallebene in der Kette: die Galerie ohne Kerne und Felder (Regel LG-6; ohne grüne Teilung als erste Stufe)
        const chain = [];
        for (let t: typeof bl.teilung | undefined = bl.teilung; t; t = t.alt) chain.push(t);
        expect(chain.some((t) => t.fields.length === 0 && t.cores.length === 0)).toBe(true);
        expect(chain.some((t) => t.fields.length > 0)).toBe(true);
      }
      expect(lg, String(w)).toBeGreaterThan(0);
      expectCleanOutline(b, pts, [...ws], true);
    }
  });

  it('Laubengang-Eckabschnitt mit verschieden tiefen Armen (z. B. von Hand): Galerie, Kern und Ampel je Arm nach dessen Tiefe', () => {
    const cl = [{ x: 0, y: 30 }, { x: 0, y: 0 }, { x: 30, y: 0 }];
    const base = {
      centerline: cl, width: 10.5, typologyId: 'LG5_corner', variantId: '8', units: ['Studio', '1-bed', '2-bed', '1-bed', 'Studio'] as never, numberOfFloors: 5,
      firstFloorHeight: 4, floorHeight: 3, floorFunctionIds: ['commercial', 'apartments', 'apartments', 'apartments', 'apartments'],
      startGable: false, endGable: false, blockIndex: 0, buildingId: 'b', cfg: CFG,
    };
    const same = planBlock(base).teilung!;
    const two = planBlock({ ...base, widths: [10.5, 9.5] }).teilung!;
    expect(two.access).toBe('laubengang');
    expect(two.galleries).toHaveLength(2);
    expect(two.cores).toHaveLength(2);
    expect(two.fields.length).toBe(same.fields.length);
    // zweiter Arm (y = 0): Hofseite bei y > 0, Galerie bis an seine eigene Innenkante (9,5 / 2 − Außenwand)
    const t = CFG.outerWallThickness;
    const gB = two.galleries![1]!.rect.map((q) => q.y);
    expect(Math.max(...gB)).toBeCloseTo(9.5 / 2 - t, 6);
    expect(Math.max(...same.galleries![1]!.rect.map((q) => q.y))).toBeCloseTo(10.5 / 2 - t, 6);
    // erster Arm (x = 0) unverändert an seiner Innenkante
    expect(Math.max(...two.galleries![0]!.rect.map((q) => q.x))).toBeCloseTo(10.5 / 2 - t, 6);
    // Ampel je Feld gemessen (Galerie-Messung), Feldtiefe im zweiten Arm nach dessen Tiefe
    for (const f of two.fields) expect(f.fit?.kind).toBe('gallery');
    const depths = new Set(two.fields.map((f) => (f.fit as { depthM?: number }).depthM));
    expect(depths.size).toBe(2);
  });
});
