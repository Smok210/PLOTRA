import { describe, expect, it } from 'vitest';
import { checkPlanDTO, countByRule, facadeDirections, narrowStrips, openingPiers } from './dtoChecks';
import type { FloorPlanVariantDTO } from './dto';

type P = { x: number; y: number };
const rect = (x0: number, y0: number, x1: number, y1: number): P[] => [{ x: x0, y: y0 }, { x: x1, y: y0 }, { x: x1, y: y1 }, { x: x0, y: y1 }];
const room = (type: string, polygon: P[]) => ({ type, label: type, areaM2: 0, polygon }) as FloorPlanVariantDTO['units'][number]['rooms'][number];
function variant(p: Partial<FloorPlanVariantDTO>): FloorPlanVariantDTO {
  return {
    key: 'k', rank: 0, aborted: false, outline: rect(0, 0, 20, 10), units: [], walls: [], doors: [], windows: [], cores: [], shafts: [],
    circulation: [], drawing: [], metrics: { bgfM2: 0, wohnflaecheM2: 0, effizienz: 0, wohnungen: 0, mix: {} }, grade: 'A', findings: [], conform: true, ...p,
  } as FloorPlanVariantDTO;
}
// Wohnungspolygon = erster Raum (die Tests A–E prüfen keine Löcher; F mit eigenem Polygon)
const unit = (rooms: ReturnType<typeof room>[], freisitze: FloorPlanVariantDTO['units'][number]['freisitze'] = [], polygon?: P[]) =>
  ({ index: 1, unitType: '2Zi', woflvM2: 0, persons: 2, polygon: polygon ?? rooms[0]?.polygon ?? rect(0, 0, 1, 1), rooms, freisitze }) as FloorPlanVariantDTO['units'][number];
/** Tür 0,885 m in einer Wand längs x bei y = 5, Angel bei x = 2, Aufschlag nach +y; `sx` schert den Bogen zur Ellipse */
function door(sx = 1): Pick<FloorPlanVariantDTO, 'doors' | 'drawing'> {
  const h = { x: 2, y: 5 }, r = 0.885;
  const arc = Array.from({ length: 10 }, (_, i) => {
    const a = (Math.PI / 2) * (i / 9);
    return { x: h.x + r * Math.cos(a) * sx, y: h.y + r * Math.sin(a) };
  });
  return {
    doors: [{ a: { x: 2, y: 5 }, b: { x: 2.885, y: 5 }, kind: 'interior', swing: 'in', hinge: 'a' }],
    drawing: [{ s: 'door', k: 'line', p: [h, { x: 2, y: 5 + r }] }, { s: 'doorSwing', k: 'line', p: arc.reverse() }],
  };
}

describe('dtoChecks', () => {
  it('rechtwinkliger Plan ohne Verstöße', () => {
    const v = variant({
      ...door(),
      units: [unit([room('DIELE', rect(0, 0, 1.4, 6)), room('BAD', rect(1.5, 0, 4, 2.4)), room('WOHNEN', rect(4, 0, 9, 5))], [{ kind: 'balcony', polygon: rect(5, -1.5, 8, 0), areaM2: 4.5 }])],
      walls: [{ a: { x: 0, y: 5 }, b: { x: 9, y: 5 }, thicknessM: 0.1, kind: 'inner' }],
    });
    v.drawing.push({ s: 'furniture', k: 'poly', p: rect(5, 1, 7, 2) });
    expect(checkPlanDTO(v)).toEqual([]);
  });
  it('A: elliptischer Aufschlag', () => {
    const vs = checkPlanDTO(variant(door(1.15)));
    expect(vs.map((x) => x.code)).toEqual(['BOGEN']);
  });
  it('B: Wand schräg zu jeder Fassade und Knick zwischen zwei Wandstücken', () => {
    const v = variant({ walls: [{ a: { x: 0, y: 5 }, b: { x: 4, y: 5 }, thicknessM: 0.1, kind: 'inner' }, { a: { x: 4, y: 5 }, b: { x: 8, y: 5.4 }, thicknessM: 0.1, kind: 'inner' }] });
    expect(checkPlanDTO(v).map((x) => x.code).sort()).toEqual(['KNICK', 'RICHTUNG']);
    expect(facadeDirections(rect(0, 0, 20, 10))).toEqual([0]);
  });
  it('C: Fortsatz schmaler als 1,25 m, Gang 1,20 m nur im Flur', () => {
    // Diele 2 × 2 m mit 1,0 m breitem Arm über 3 m
    const L = [{ x: 0, y: 0 }, { x: 2, y: 0 }, { x: 2, y: 2 }, { x: 1, y: 2 }, { x: 1, y: 5 }, { x: 0, y: 5 }];
    expect(narrowStrips(L, 1.25).pieces.map((p) => Math.round(p.areaM2 * 10) / 10)).toEqual([3]);
    expect(narrowStrips(rect(0, 0, 1.25, 4), 1.25).pieces).toEqual([]);
    const vs = checkPlanDTO(variant({ units: [unit([room('DIELE', L), room('FLUR', rect(3, 0, 4.2, 6)), room('DIELE', rect(5, 0, 6.2, 6)), room('WC', rect(7, 0, 8, 2))])] }));
    expect(vs.map((x) => `${x.code} ${x.where.split(' ')[1]}`)).toEqual(['FORTSATZ DIELE', 'SCHMAL DIELE']);
  });
  it('D: Möbel als Parallelogramm, gedrehtes Möbel, schiefer Balkon', () => {
    const v = variant({ units: [unit([room('WOHNEN', rect(0, 0, 9, 5))], [{ kind: 'balcony', polygon: [{ x: 1, y: 0 }, { x: 4, y: 0 }, { x: 4.3, y: -1.5 }, { x: 1.3, y: -1.5 }], areaM2: 4.5 }])] });
    v.drawing.push({ s: 'furniture', k: 'poly', p: [{ x: 1, y: 1 }, { x: 3, y: 1 }, { x: 3.2, y: 2 }, { x: 1.2, y: 2 }] });
    const c = Math.cos(0.05), s = Math.sin(0.05);
    v.drawing.push({ s: 'furniture', k: 'poly', p: rect(0, 0, 2, 1).map((q) => ({ x: 5 + q.x * c - q.y * s, y: 2 + q.x * s + q.y * c })) });
    expect(checkPlanDTO(v).map((x) => x.code).sort()).toEqual(['BALKON-SCHIEF', 'MOEBEL-DREHUNG', 'MOEBEL-SCHIEF']);
  });
  it('E: trapezförmiges WC, Wohnraum darf schief sein', () => {
    const trap = [{ x: 0, y: 0 }, { x: 1.2, y: 0 }, { x: 1.4, y: 2 }, { x: 0, y: 2 }];
    const wohnen = [{ x: 3, y: 0 }, { x: 7, y: 0 }, { x: 7.5, y: 4 }, { x: 3, y: 4 }];
    const vs = checkPlanDTO(variant({ units: [unit([room('WC', trap), room('WOHNEN', wohnen)])] }));
    expect(countByRule(vs)).toMatchObject({ TRAPEZ: 1, STREIFEN: 0 });
  });
  it('F: Loch zwischen Räumen (weder Raum noch Wand) – Wandkörper und Rundungsreste zählen nicht', () => {
    // Wohnung 0..9 × 0..5, zwei Räume mit 0,1-m-Wand dazwischen: lückenlos
    const ok = variant({
      units: [unit([room('WOHNEN', rect(0, 0, 4.45, 5)), room('SCHLAFEN', rect(4.55, 0, 9, 5))], [], rect(0, 0, 9, 5))],
      walls: [{ a: { x: 4.5, y: 0 }, b: { x: 4.5, y: 5 }, thicknessM: 0.1, kind: 'inner' }],
    });
    expect(checkPlanDTO(ok).filter((x) => x.rule === 'LOCH')).toEqual([]);
    // Keil 0,6 m × 5 m zwischen den Räumen ohne Wand: Loch
    const bad = variant({
      units: [unit([room('WOHNEN', rect(0, 0, 4.2, 5)), room('SCHLAFEN', [{ x: 4.8, y: 0 }, { x: 9, y: 0 }, { x: 9, y: 5 }, { x: 4.55, y: 5 }])], [], rect(0, 0, 9, 5))],
      walls: [{ a: { x: 4.5, y: 0 }, b: { x: 4.5, y: 5 }, thicknessM: 0.1, kind: 'inner' }],
    });
    const holes = checkPlanDTO(bad).filter((x) => x.rule === 'LOCH');
    expect(holes.length).toBeGreaterThan(0);
    expect(countByRule(checkPlanDTO(bad)).LOCH).toBe(holes.length);
  });
  it('F: eingezogene Loggia samt Rückwand im Wohnungspolygon ist keine Lücke (Nutzer 13.12.)', () => {
    // Wohnung 0..9 × 0..5, Loggia 0..3 × 0..1,5 an der Fassade y = 0, Rückwand 0,36 m, Raum dahinter
    const v = variant({
      units: [unit([room('WOHNEN', [{ x: 0, y: 1.86 }, { x: 3, y: 1.86 }, { x: 3, y: 0 }, { x: 9, y: 0 }, { x: 9, y: 5 }, { x: 0, y: 5 }])], [{ kind: 'loggia', polygon: rect(0, 0, 3, 1.5), areaM2: 2.25 }], rect(0, 0, 9, 5))],
    });
    expect(checkPlanDTO(v).filter((x) => x.rule === 'LOCH')).toEqual([]);
    const ohne = variant({ units: [unit([room('WOHNEN', [{ x: 0, y: 1.86 }, { x: 3, y: 1.86 }, { x: 3, y: 0 }, { x: 9, y: 0 }, { x: 9, y: 5 }, { x: 0, y: 5 }])], [], rect(0, 0, 9, 5))] });
    expect(checkPlanDTO(ohne).filter((x) => x.rule === 'LOCH').length).toBeGreaterThan(0);
  });

  it('G: Öffnungen einer Wand überlappen nicht und lassen einen Pfeiler; Freisitztür und Fenstertür zählen als eine', () => {
    const FRAME = { o: { x: 0, y: 0 }, ox: { x: 100, y: 0 }, oy: { x: 0, y: 100 } };
    const wall = { id: 'w1', a: [0, 0] as [number, number], b: [10, 0] as [number, number], thickness: 0.35, kind: 'aussen' as const, tragend: true };
    const win = (id: string, t: number, width: number) => ({ id, wallId: 'w1', t, width, height: 1.5, sill: 0.9, roomId: null, frenchDoor: false });
    const fdoor = (id: string, t: number, width: number) => ({ id, wallId: 'w1', t, width, height: 2.135, clearWidth: width - 0.075, clearHeight: 2.06, hinge: 'a' as const, swing: 'in' as const, swingInto: null, kind: 'freisitz' as const, rooms: [null, null] as [null, null] });
    const model = (windows: ReturnType<typeof win>[], doors: ReturnType<typeof fdoor>[] = []) => variant({ model: [{ frame: FRAME, walls: [wall], doors, windows, furniture: [], balconies: [], rooms: [] }] });
    const piers = (v: FloorPlanVariantDTO) => checkPlanDTO(v, { holes: false }).filter((x) => x.rule === 'PFEILER');
    // Pfeiler 0,36 m, Fenstertür deckungsgleich mit ihrer Freisitztür: in Ordnung
    expect(piers(model([win('f1', 2, 1.01), win('f2', 3.87, 2.01)], [fdoor('d1', 3.87, 2.01)]))).toEqual([]);
    // Überlappung um 6,7 cm (Mickten B0 k1 vor dem Fix): Fenster 0,195–1,205 und Fenstertür 1,138–3,148
    const over = piers(model([win('f1', 0.7, 1.01), win('f2', 2.143, 2.01)], [fdoor('d1', 2.143, 2.01)]));
    expect(over.map((x) => x.code)).toEqual(['UEBERLAPPT']);
    expect(over[0]!.detail).toContain('überlappen um 0.07 m');
    // Pfeiler 5 cm: zu schmal; 11,5 cm: in Ordnung
    expect(piers(model([win('f1', 2, 1), win('f2', 3.05, 1)])).map((x) => x.code)).toEqual(['SCHMAL']);
    expect(piers(model([win('f1', 2, 1), win('f2', 3.115, 1)]))).toEqual([]);
    // Öffnung über das Wandende hinaus
    expect(piers(model([win('f1', 9.8, 1)])).map((x) => x.code)).toEqual(['WANDENDE']);
    expect(openingPiers(model([win('f1', 2, 1), win('f2', 3.05, 1)]))[0]!.pierM).toBeCloseTo(0.05, 6);
    expect(countByRule(over).PFEILER).toBe(1);
  });
});
