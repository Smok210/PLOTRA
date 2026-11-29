import { describe, expect, it } from 'vitest';
import { footprintOutline, stackParts } from '@plotra/engine';
import { buildCustomBuilding, CustomBuildingError, highRisePointTooSmall, customBuildingInput, insideWithMargin, zoneAlignment, type CustomBuildingInput } from '../src/lib/agent/customBuilding.js';

// Zone 60 × 40 m um (100, 50), nicht gedreht
const zone = {
  id: 'z1',
  type: 'zone',
  footprint: { type: 'polygon', polygon: [{ x: -30, y: -20 }, { x: 30, y: -20 }, { x: 30, y: 20 }, { x: -30, y: 20 }] },
  transformation: { position: { x: 100, y: 50 }, rotation: 0 },
  properties: { type: 'generative-zone', name: 'Zone', isLocked: true, isVisible: true },
};
const engine = { stackParts: stackParts as any, footprintOutline: footprintOutline as any };
let n = 0;
const build = (i: CustomBuildingInput, objects: Record<string, any>[] = [zone]) => buildCustomBuilding(customBuildingInput.parse(i), objects, engine, () => `b${++n}`);

describe('Gebäude aus dem Chat (Dok. 68 Stufe 2)', () => {
  it('verdrehter Turm 24 × 24 m mit 15 Geschossen in der Zonenmitte', () => {
    const r = build({ shape: { type: 'rectangle', length: 24, depth: 24 }, floors: 15, stack: [{ type: 'drehung', degPerFloor: 3 }] });
    const b = r.building;
    expect(b.footprint).toMatchObject({ type: 'polyline', width: 24 });
    expect(b.detailing.floors).toHaveLength(15);
    expect(b.detailing.floors[0]).toMatchObject({ height: 4, functionId: 'commercial' });
    expect(b.transformation.position).toEqual({ x: 100, y: 50 });
    expect(b.transformation.rotation).toBe(0);
    expect(b.properties.stack).toEqual([{ type: 'drehung', degPerFloor: 3 }]);
    expect(stackParts(b)!.parts).toHaveLength(15);
    expect(r.removed).toHaveLength(0);
  });

  // Nutzer 29.11.2026: „Warum wird ein 18 × 18 m Hochhaus geplant, wenn das Haus gar keinen Hochhauskern trägt?“
  it('Hochhaus-Turm unter 24 × 24 m wird abgelehnt (kein Hochhauskern), mit zulässiger Geschosszahl und Alternativen', () => {
    expect(() => build({ shape: { type: 'rectangle', length: 18, depth: 18 }, floors: 12, groundFloorUse: 'apartments' })).toThrow(/high-rise.*24 × 24 m.*at most 8 floors/);
    expect(() => build({ shape: { type: 'rectangle', length: 18, depth: 18 }, floors: 8, groundFloorUse: 'apartments' })).not.toThrow();
    expect(() => build({ shape: { type: 'rectangle', length: 24, depth: 24 }, floors: 12, groundFloorUse: 'apartments' })).not.toThrow();
    // Riegel im Hochhaus (Laubengang/Mittelgang) bleiben erlaubt
    expect(highRisePointTooSmall(40, 12, 12, 3, 3)).toBeNull();
    expect(highRisePointTooSmall(18, 18, 12, 3, 3)).toMatch(/top floor at 33 m/);
  });

  it('zu groß für die Zone: Fehler mit Ausdehnung von Gebäude und Zone', () => {
    expect(() => build({ shape: { type: 'rectangle', length: 70, depth: 14 }, floors: 4 })).toThrow(CustomBuildingError);
    expect(() => build({ shape: { type: 'rectangle', length: 70, depth: 14 }, floors: 4 })).toThrow(/does not fit into the zone.*zone extent.*about 80 % of the size/);
  });

  it('auch auskragende Geschosse müssen in der Zone bleiben', () => {
    expect(() => build({ shape: { type: 'rectangle', length: 56, depth: 14 }, floors: 5, stack: [{ type: 'auskragung', fromFloor: 1, depth: 3 }] })).toThrow(/does not fit into the zone/);
  });

  // Live-Test 28.11.2026 (Leipziger Straße 1, Dresden): Gebäude passte in Zonenmitte und -ausrichtung nicht, der Assistent
  // probierte Drehungen per Skript. L-förmige Zone: die Mitte liegt außerhalb der Schenkel
  it('Gebäude ohne Lage und Drehung platziert sich selbst in der Zone', () => {
    const ell = {
      ...zone,
      id: 'z2',
      footprint: { type: 'polygon', polygon: [{ x: 0, y: 0 }, { x: 60, y: 0 }, { x: 60, y: 15 }, { x: 15, y: 15 }, { x: 15, y: 60 }, { x: 0, y: 60 }] },
    };
    const r = build({ shape: { type: 'rectangle', length: 40, depth: 12 }, floors: 5 }, [ell]);
    const zp = ell.footprint.polygon.map((p) => ({ x: p.x + 100, y: p.y + 50 }));
    const tr = r.building.transformation;
    const outline = (footprintOutline(r.building.footprint) as { x: number; y: number }[]).map((p) => {
      const a = (tr.rotation * Math.PI) / 180;
      return { x: p.x * Math.cos(a) - p.y * Math.sin(a) + tr.position.x, y: p.x * Math.sin(a) + p.y * Math.cos(a) + tr.position.y };
    });
    expect(insideWithMargin(outline, zp, 0)).toBe(true);
    expect(r.notes.some((n) => /placed it automatically/.test(n))).toBe(true);
  });

  it('gegebene Lage wird höchstens 6 m verschoben, gegebene Drehung bleibt', () => {
    const r = build({ shape: { type: 'rectangle', length: 20, depth: 12 }, floors: 3, position: { east: 24, north: 0 }, rotation: 0 });
    expect(r.building.transformation.rotation).toBe(0);
    expect(r.building.transformation.position.x).toBeLessThanOrEqual(120 + 1e-6);
    expect(r.building.transformation.position.x).toBeGreaterThanOrEqual(124 - 6);
    expect(() => build({ shape: { type: 'rectangle', length: 20, depth: 12 }, floors: 3, position: { east: 40, north: 0 }, rotation: 0 })).toThrow(/fits at full size elsewhere.*leave out position\/rotation/);
  });

  it('towards N mit 3 m Rand: so weit nach Norden wie möglich', () => {
    const r = build({ shape: { type: 'rectangle', length: 30, depth: 12 }, floors: 4, towards: 'N' });
    // Zonennordkante y = 70, Gebäudehälfte 6 m, Rand 3 m → Mitte bei y ≈ 61
    expect(r.building.transformation.position.y).toBeCloseTo(61, 1);
    expect(r.building.transformation.position.x).toBeCloseTo(100, 3);
  });

  it('Überschneidung mit einem Gebäude: Fehler, mit replaceExisting ersetzt; gesperrte bleiben', () => {
    const other = { id: 'old', type: 'building', footprint: { type: 'polygon', polygon: [{ x: -5, y: -5 }, { x: 5, y: -5 }, { x: 5, y: 5 }, { x: -5, y: 5 }] }, detailing: { type: 'volume', height: 9 }, transformation: { position: { x: 100, y: 50 }, rotation: 0 }, properties: { isLocked: false, isVisible: true } };
    expect(() => build({ shape: { type: 'circle', diameter: 18 }, floors: 6 }, [zone, other])).toThrow(/overlaps the existing building old/);
    const r = build({ shape: { type: 'circle', diameter: 18 }, floors: 6, replaceExisting: true }, [zone, other]);
    expect(r.removed.map((o) => o.id)).toEqual(['old']);
    expect(() => build({ shape: { type: 'circle', diameter: 18 }, floors: 6, replaceExisting: true }, [zone, { ...other, properties: { isLocked: true, isVisible: true } }])).toThrow(/locked/);
  });

  it('Rundbau: Polygon mit 24 Ecken, Hinweis auf die Fächerteilung; L und U sind Liniengebäude', () => {
    const c = build({ shape: { type: 'circle', diameter: 20 }, floors: 8 });
    expect(c.building.footprint.type).toBe('polygon');
    expect(c.building.footprint.polygon).toHaveLength(24);
    expect(c.notes.join(' ')).toMatch(/fan division/);
    const u = build({ shape: { type: 'uShape', length: 40, width: 30, depth: 12 }, floors: 5 });
    expect(u.building.footprint).toMatchObject({ type: 'polyline', width: 12 });
    expect(u.building.footprint.points).toHaveLength(4);
    expect(() => build({ shape: { type: 'uShape', length: 20, width: 30, depth: 12 }, floors: 5 })).toThrow(/courtyard/);
  });

  it('Staffel, die ein Geschoss unter 20 m² drückt, wird abgelehnt', () => {
    expect(() => build({ shape: { type: 'rectangle', length: 8, depth: 8 }, floors: 5, stack: [{ type: 'staffel', floors: 1, depth: 2.5 }] })).toThrow(/less than 20 m²/);
  });

  it('Ausrichtung an der längsten Zonenkante, nahe Nord oben', () => {
    const tilted = [{ x: 0, y: 0 }, { x: 50, y: 10 }, { x: 45, y: 40 }, { x: -5, y: 30 }];
    expect(zoneAlignment(tilted)).toBeCloseTo(11.31, 1);
    expect(insideWithMargin([{ x: 1, y: 1 }, { x: 2, y: 1 }, { x: 2, y: 2 }], [{ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 10, y: 10 }, { x: 0, y: 10 }], 0.5)).toBe(true);
    expect(insideWithMargin([{ x: 0.2, y: 1 }, { x: 2, y: 1 }, { x: 2, y: 2 }], [{ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 10, y: 10 }, { x: 0, y: 10 }], 0.5)).toBe(false);
  });

  it('mehrere Zonen ohne zoneId: Rückfrage über Fehler', () => {
    expect(() => build({ shape: { type: 'rectangle', length: 20, depth: 12 }, floors: 3 }, [zone, { ...zone, id: 'z2' }])).toThrow(/zoneId/);
  });
});
