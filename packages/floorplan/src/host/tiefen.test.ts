/**
 * Tiefe je Schenkel im Host-Adapter (Nutzer 14.11.2026): Umriss mit Gehrung je Segmenttiefe, Teilstücke an schiefen Ecken mit ihrer
 * Tiefe, Rektifizierung schiefer Ecken mit zwei Tiefen (Innenecke = Schnitt der Innenfassaden, Gelenk 2h × 2hB).
 */
import { describe, expect, it } from 'vitest';
import { blockToGenInput, blockToGenInputs, blockDepths, blocksOfBuilding, splitObliqueCorners, type BlockGeometry } from './adapter';
import { rectifyBends, skewRoomMinScale } from './skew';
import { planCirculationShare, type FloorPlanDTO } from './dto';

const block = (centerline: { x: number; y: number }[], extra: Partial<BlockGeometry> = {}): BlockGeometry => ({
  centerline,
  width: 12,
  numberOfFloors: 5,
  firstFloorHeight: 4,
  floorHeight: 3,
  ...extra,
});
const SN = { state: 'SN' as const };

describe('Tiefe je Schenkel (Host)', () => {
  it('L-Winkel 12/14 m: Umriss als Gehrung der beiden Tiefen, ohne Versatz an der Ecke', () => {
    const r = blockToGenInput(block([{ x: 0, y: 0 }, { x: 20, y: 0 }, { x: 20, y: 15 }], { widths: [12, 14] }), SN);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    // gebäudelokal: erster Schenkel y ∈ [−6, 6], zweiter x ∈ [13, 27]; Außenecke (27, −6), Innenecke (13, 6)
    const pts = r.outlineM.map((p) => `${p.x},${p.y}`);
    expect(pts).toEqual(expect.arrayContaining(['0,-6', '27,-6', '27,15', '13,15', '13,6', '0,6']));
    expect(r.outlineM).toHaveLength(6);
  });

  it('einheitliche Tiefe: Liste mit gleichen Werten ergibt denselben Umriss wie ohne Liste', () => {
    const cl = [{ x: 0, y: 0 }, { x: 20, y: 0 }, { x: 20, y: 15 }];
    const a = blockToGenInput(block(cl), SN);
    const b = blockToGenInput(block(cl, { widths: [12, 12] }), SN);
    expect(a.ok && b.ok && b.input.outline).toEqual(a.ok && a.input.outline);
  });

  it('blocksOfBuilding: Block.widths wird durchgereicht, sonst footprint.width', () => {
    const geoms = blocksOfBuilding({
      footprint: { type: 'polyline', width: 12, points: [{ x: 0, y: 0 }, { x: 20, y: 0 }, { x: 20, y: 30 }] },
      detailing: {
        type: 'detailed',
        blocks: [
          { centerline: [{ x: 0, y: 0 }, { x: 20, y: 0 }, { x: 20, y: 12 }], widths: [12, 14], numberOfFloors: 5, firstFloorHeight: 4, floorHeight: 3 },
          { centerline: [{ x: 20, y: 12 }, { x: 20, y: 30 }], widths: [14], numberOfFloors: 5, firstFloorHeight: 4, floorHeight: 3 },
        ],
      },
    });
    expect(geoms.map((g) => [g.width, g.widths])).toEqual([[12, [12, 14]], [14, [14]]]);
    expect(blockDepths(geoms[0]!)).toEqual([12, 14]);
  });

  it('schiefe Ecke geteilt: Teilstücke tragen die Tiefe ihres Schenkels, Trennung an der Innenecke beider Innenfassaden', () => {
    const a = (30 * Math.PI) / 180;
    const cl = [{ x: 0, y: 0 }, { x: 20, y: 0 }, { x: 20 + 20 * Math.cos(Math.PI / 2 + a), y: 20 * Math.sin(Math.PI / 2 + a) }];
    const parts = splitObliqueCorners(block(cl, { widths: [12, 14] }), true);
    expect(parts).toHaveLength(2);
    expect(parts.map((p) => p.widths)).toEqual([[12], [14]]);
    expect(parts.map((p) => p.width)).toEqual([12, 14]);
  });

  it('schiefe Ecke 96° mit zwei Tiefen wird rektifiziert (nicht geteilt): Drehpunkt ist die echte Innenecke', () => {
    const turn = (84 * Math.PI) / 180; // Drehung der Mittellinie 84° → Innenwinkel 96°
    const cl = [{ x: 0, y: 0 }, { x: 20, y: 0 }, { x: 20 + 15 * Math.cos(turn), y: 15 * Math.sin(turn) }];
    const r = rectifyBends(block(cl, { widths: [12, 14] }));
    expect(r).not.toBeNull();
    const b = r!.bends[0]!;
    expect(b.h).toBe(6);
    expect(b.hB).toBe(7);
    // P liegt auf der Innenfassade des ersten (y = 6) und der des zweiten Schenkels (Abstand 7 von dessen Mittellinie)
    expect(b.P.y).toBeCloseTo(6, 3);
    const d = { x: Math.cos(turn), y: Math.sin(turn) };
    const dist = Math.abs((b.P.x - 20) * d.y - (b.P.y - 0) * d.x);
    expect(dist).toBeCloseTo(7, 2);
    const g = blockToGenInputs(block(cl, { widths: [12, 14] }), SN);
    expect(g.ok && g.skewed).toBe(true);
    expect(skewRoomMinScale(r!.bends)).toBeGreaterThanOrEqual(1);
  });

  it('Raumreserve im stauchenden Gelenk: mit zwei Tiefen stärker als mit einer (höchstens 1,2), gleich tiefe Ecken wie bisher', () => {
    // Drehung 84° → Innenwinkel 96°: das Gelenk staucht (Ring 80 × 62 m, Ecke 13/14 m: Wohnküche sonst 18,4 statt 20 m²)
    const turn = (84 * Math.PI) / 180;
    const cl = [{ x: 0, y: 0 }, { x: 20, y: 0 }, { x: 20 + 15 * Math.cos(turn), y: 15 * Math.sin(turn) }];
    const one = rectifyBends(block(cl, { width: 13 }))!;
    const two = rectifyBends(block(cl, { widths: [13, 14] }))!;
    const k1 = skewRoomMinScale(one.bends);
    const k2 = skewRoomMinScale(two.bends);
    expect(k1).toBeGreaterThan(1);
    expect(k1).toBeLessThanOrEqual(1.12);
    expect(k2).toBeGreaterThan(k1);
    expect(k2).toBeLessThanOrEqual(1.2);
  });

  it('Rückfall ohne Reserve (skewReserve: false): spitzes Gelenk ohne skewRoomMinScale, Standard mit; Regelprüfung bleibt Sache des Aufrufers', () => {
    const turn = (84 * Math.PI) / 180;
    const cl = [{ x: 0, y: 0 }, { x: 20, y: 0 }, { x: 20 + 15 * Math.cos(turn), y: 15 * Math.sin(turn) }];
    const withRes = blockToGenInputs(block(cl, { widths: [13, 14] }), SN);
    const noRes = blockToGenInputs(block(cl, { widths: [13, 14] }), { ...SN, skewReserve: false });
    expect(withRes.ok && noRes.ok).toBe(true);
    if (!withRes.ok || !noRes.ok) return;
    expect(withRes.reserved).toBe(true);
    expect((withRes.parts[0]!.input.options as { skewRoomMinScale?: number } | undefined)?.skewRoomMinScale).toBeGreaterThan(1);
    expect(noRes.reserved).toBeUndefined();
    expect((noRes.parts[0]!.input.options as { skewRoomMinScale?: number } | undefined)?.skewRoomMinScale).toBeUndefined();
    // dieselbe Rektifizierung (gleiche Knickdaten, nur die Reserve fehlt)
    expect(noRes.skewed).toBe(true);
    expect(noRes.parts[0]!.skew).toEqual(withRes.parts[0]!.skew);
    // stumpfes Gelenk (wächst): keine Reserve, also auch kein Rückfall nötig
    const obtuse = [{ x: 0, y: 0 }, { x: 20, y: 0 }, { x: 20 - 15 * Math.cos(turn), y: 15 * Math.sin(turn) }];
    const o = blockToGenInputs(block(obtuse, { width: 13 }), SN);
    expect(o.ok && o.skewed).toBe(true);
    expect(o.ok && o.reserved).toBeFalsy();
  });

  it('Erschließungsanteil: größter Anteil von Diele + Flur an der Wohnfläche über die Wohnungen der ersten Variante', () => {
    const unit = (woflvM2: number, rooms: [string, number][]) => ({ woflvM2, rooms: rooms.map(([type, areaM2]) => ({ type, areaM2 })) });
    const plan = { variants: [{ units: [unit(80, [['DIELE', 8], ['WOHNEN', 30]]), unit(100, [['DIELE', 12], ['FLUR', 9], ['BAD', 5]])] }, { units: [unit(50, [['DIELE', 40]])] }] } as unknown as FloorPlanDTO;
    expect(planCirculationShare(plan)).toBe(0.21);
    expect(planCirculationShare({ variants: [] } as unknown as FloorPlanDTO)).toBe(0);
  });
});
