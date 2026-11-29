/**
 * Dok. 78 G3: Punkthaus-Hochhaus Ende zu Ende wie der Server – Engine (generateOnParcel, Punkthaus 24 m, Hochhauskern K2-F2 mit
 * U-Flur, Windmühle aus Wohnungen am U-Flur) → Teilung → Generator (v2). Kernregeln HH bestehen, jede Wohnung hat ihren Eingang am Flur.
 */
import { describe, expect, it } from 'vitest';
// @ts-ignore – Workspace-Paket ohne Typ-Abhängigkeit in diesem Paket
import { generateOnParcel } from '@plotra/engine';
import { blockToGenInputs, blocksOfBuilding, generate, newCaches, resetDeriveMemo, resultToDTO } from '@/host';
import { hhBuilding, renderHH } from './hochhausHelpers';

const zone = (h: number) => ({
  id: 'zone-hh', type: 'zone',
  footprint: { type: 'polygon', polygon: [{ x: -h, y: -h }, { x: h, y: -h }, { x: h, y: h }, { x: -h, y: h }] },
  transformation: { position: { x: 0, y: 0 }, rotation: 0 },
  properties: { isLocked: true, isVisible: true, type: 'generative-zone', name: 'Generative zone 1' },
});
const inputs = (floors: number) => ({ slabBuildings: false, lShapedBuildings: false, uShapedBuildings: false, oShapedBuildings: false, pointHouseBuildings: true, averageNumberOfFloorsMin: floors, averageNumberOfFloorsMax: floors, maxHeight: 80 });

const input0Fields = (g: any): number => g.parts[0].input.anchoredDivision.fields.length;

describe('Dok. 78 G3: Punkthaus-Hochhaus (Weg B, U-Flur)', () => {
  for (const floors of [10, 14]) {
    it(`${floors} Geschosse: Hochhauskern K2-F2, Wohnungen am U-Flur am Flur`, () => {
      const result = generateOnParcel({ generativeZone: zone(25) as never, inputs: inputs(floors) as never, plotraObjects: [], seed: 1 });
      const buildings = result.plotraObjects.filter((o: { type: string }) => o.type === 'building');
      expect(buildings.length).toBeGreaterThan(0);
      const blocks = blocksOfBuilding(buildings[0] as never);
      expect(blocks.length).toBe(1);
      expect((blocks[0] as any).teilung?.access).toBe('flur');
      const g = blockToGenInputs(blocks[0]!, { state: 'SN', effort: 'normal' });
      expect(g.ok).toBe(true);
      if (!g.ok) return;
      const input = g.parts[0]!.input;
      expect(input.anchoredDivision?.access).toBe('Flur');
      resetDeriveMemo();
      const r = generate({ ...input, pipeline: 'v2' }, { caches: newCaches() });
      expect(r.precheck.hochhaus?.built).toBe(true);
      const conform = r.variants.filter((v) => v.report.hard.length === 0);
      expect(conform.length, r.rejections.slice(0, 12).map((x) => `${x.ruleId}: ${x.message_de}`).join(' ; ')).toBeGreaterThan(0);
      const v = conform[0]!;
      renderHH(`PT-24-${floors}G`, v);
      expect(v.floor.cores.every((c) => c.placement.baustein.kind === 'stairHH-flach')).toBe(true);
      expect(v.floor.units.length).toBe(input.anchoredDivision!.fields.length);
      const all = [...v.report.hard, ...v.report.warnings, ...v.report.passed];
      // Dok. 81 Phase B: Grundriss-Daten für die App tragen die Hochhausregeln mit Messwert
      const dto = resultToDTO(r, g.parts[0]!.frame as never, { buildingId: 'hh', blockIndex: 0, attribution: null });
      const hhd = dto.variants[0]!.hochhaus!;
      // Nutzer 29.11.2026: Innenwände des Kerns aus dem Kernplan – keine Wand im lichten Schacht des Feuerwehraufzugs, Wände zwischen den
      // Kernräumen (mehr als der Ring um den Kern), Restflächen als umschlossener Schacht
      const dv = dto.variants[0]!;
      const fwa = dv.cores[0]!.lift!;
      const fb = { x0: Math.min(...fwa.map((q) => q.x)), x1: Math.max(...fwa.map((q) => q.x)), y0: Math.min(...fwa.map((q) => q.y)), y1: Math.max(...fwa.map((q) => q.y)) };
      const coreWalls = dv.drawing.filter((x) => x.s === 'wallCore' && x.k === 'poly' && !x.e);
      expect(coreWalls.length).toBeGreaterThan(3);
      const centreIn = (pts: { x: number; y: number }[]) => { const cx = pts.reduce((a, q) => a + q.x, 0) / pts.length, cy = pts.reduce((a, q) => a + q.y, 0) / pts.length; return cx > fb.x0 + 0.01 && cx < fb.x1 - 0.01 && cy > fb.y0 + 0.01 && cy < fb.y1 - 0.01; };
      expect(coreWalls.filter((x) => centreIn(x.p))).toEqual([]);
      expect(hhd.route).toBe('B');
      expect(hhd.core).toBe('K2-F2');
      expect(hhd.checks.some((c) => c.id === 'HH-RW-35' && c.status === 'pass' && typeof c.measured === 'number')).toBe(true);
      // Dok. 81 Phase F: Erdgeschoss mit Foyer am Kern und den Befunden HH-EG-*
      expect(hhd.groundFloor?.units.length).toBe(1);
      expect(hhd.groundFloor?.rooms.some((x) => x.kind === 'foyer')).toBe(true);
      expect(hhd.groundFloor?.doors.some((x) => x.kind === 'feuerwehr')).toBe(true);
      // Dok. 81 Phase F, Stufe 3: Dach mit Aufbauten über dem Kern (Weg B: zwei Druckbelüftungen)
      expect(hhd.roof?.items.filter((x) => x.kind === 'aufzug').length).toBe(2);
      expect(hhd.roof!.topM).toBeGreaterThan(hhd.roof!.roofTopM);
      expect(hhd.checks.some((c) => c.id === 'HH-DACH-DRUCK')).toBe(true);
      expect(hhd.checks.filter((c) => c.id.startsWith('HH-EG-') || c.id.startsWith('HH-DACH-')).map((c) => `${c.id} ${c.status}: ${c.message}`).filter((x) => !/ pass:/.test(x))).toEqual([]);
      for (const id of ['HH-VORRAUM', 'HH-TUERABSTAND', 'HH-FWA', 'HH-FWA-VORRAUM', 'HH-AUFZUG-2', 'HH-FLUR-STICH', 'HH-FLUR-ZIEL', 'HH-FLUR-PFLICHT', 'HH-RW-35', 'HH-FWA-50', 'HH-RW-BREITE', 'HH-TUER-WOHNUNG']) expect(all.filter((f) => f.ruleId === id).every((f) => f.status === 'pass'), id).toBe(true);
    }, 900_000);
  }

  // Dok. 81 §22: Weg C im Punkthaus (bis 30 m, Land kennt ihn) – Kern K3-S mit Scherentreppenhaus im Flurring, zwei Rauchschutztüren
  for (const [floors, state] of [[10, 'SN'], [9, 'BY']] as const) {
    it(`Dok. 81 §22: ${floors} Geschosse ${state} mit Weg C – Scherentreppenhaus K3-S im Ring, kein Sprinkler`, () => {
      const result = generateOnParcel({ generativeZone: zone(25) as never, inputs: inputs(floors) as never, plotraObjects: [], seed: 1, globalInputs: { blockPlanConfig: { hochhausWegC: true } } } as never);
      const blocks = blocksOfBuilding(result.plotraObjects.find((o: { type: string }) => o.type === 'building') as never);
      expect((blocks[0] as any).teilung?.hochhausRoute).toBe('C');
      const g = blockToGenInputs(blocks[0]!, { state: state as any, effort: 'normal' });
      expect(g.ok).toBe(true);
      if (!g.ok) return;
      resetDeriveMemo();
      const r = generate({ ...g.parts[0]!.input, pipeline: 'v2' }, { caches: newCaches() });
      expect(r.precheck.hochhaus?.route).toBe('C');
      const conform = r.variants.filter((v) => v.report.hard.length === 0);
      expect(conform.length, r.rejections.slice(0, 12).map((x) => `${x.ruleId}: ${x.message_de}`).join(' ; ')).toBeGreaterThan(0);
      const v = conform[0]!;
      renderHH(`PTC-24-${floors}G-${state}`, v);
      expect(v.floor.cores.map((c) => c.placement.baustein.kind)).toEqual(['stairHH-CS']);
      expect(v.floor.cores.flatMap((c) => c.placement.baustein.hochhaus!.shaftUses)).not.toContain('sprinkler');
      expect(v.floor.cores.flatMap((c) => c.placement.baustein.hochhaus!.shaftUses)).not.toContain('druck');
      expect(v.floor.units.length).toBe(input0Fields(g));
      const all = [...v.report.hard, ...v.report.warnings, ...v.report.info, ...v.report.passed];
      const ids = ['HH-TR-30', 'HH-TR-FENSTER', 'HH-2RW-BAULICH', 'HH-RW-UNABHAENGIG', 'HH-TUERABSTAND', 'HH-FWA', 'HH-FWA-VORRAUM', 'HH-FWA-NAEHE', 'HH-AUFZUG-2', 'HH-FLUR-STICH', 'HH-FLUR-ZIEL', 'HH-FLUR-PFLICHT', 'HH-RW-35', 'HH-FWA-50', 'HH-RW-BREITE', 'HH-TUER-WOHNUNG', 'HH-W-RAUCHABSCHNITT', 'LBO-ANLEITERN', 'LBO-TREPPENRAUM-INNEN', 'LBO-TREPPE-STEIGUNG'];
      expect(all.filter((f) => ids.includes(f.ruleId) && f.status !== 'pass').map((f) => `${f.ruleId}: ${f.message_de}`)).toEqual([]);
      for (const id of ids) expect(all.some((f) => f.ruleId === id), id).toBe(true);
      expect(all.find((f) => f.ruleId === 'HH-W-RAUCHABSCHNITT')!.message_de).toMatch(/zwei Rauchschutztüren/);
      // Hinweis: Scherentreppenhaus als zwei unabhängige Rettungswege mit dem Prüfer klären (nie hart)
      expect(all.find((f) => f.ruleId === 'HH-W-SCHERE')?.status).toBe('fail');
      expect(v.report.hard.some((f) => f.ruleId === 'HH-W-SCHERE')).toBe(false);
      // Nutzer 26.11.2026: Eckwohnungen mit großer Wohnküche über die ganze Tiefe, rechteckigem Schlafen, kurzer Diele
      if (floors === 10) {
        const eck = v.floor.units.filter((u) => u.unitType === '3Zi');
        expect(eck.length).toBeGreaterThan(0);
        for (const u of eck) {
          expect(u.patternId).toBe('PH-3Zi-BAND-a');
          const area = (t: string) => u.rooms.filter((x) => x.type === t).reduce((a, x) => a + x.areaNet, 0);
          expect(area('WOHNKUECHE')).toBeGreaterThan(25);
          expect(area('DIELE')).toBeLessThan(8);
          expect(u.rooms.find((x) => x.type === 'SCHLAFEN')!.polygonNet.outer.length).toBe(4);
        }
      }
      // Erdgeschoss: je Treppenraum ein eigener Ausgang ins Freie (Nr. 4.2.5)
      const dto = resultToDTO(r, g.parts[0]!.frame as never, { buildingId: 'hh', blockIndex: 0, attribution: null });
      const hhd = dto.variants[0]!.hochhaus!;
      expect(hhd.route).toBe('C');
      expect(hhd.core).toBe('K3-S');
      expect(hhd.groundFloor?.stairExits).toEqual(['ausgang', 'ausgang']);
      expect(hhd.groundFloor?.rooms.filter((x) => x.kind === 'ausgang').length).toBe(2);
      expect(hhd.checks.find((c) => c.id === 'HH-EG-AUSGANG')?.status).toBe('pass');
    }, 900_000);
  }
  // Dok. 81 §23: Rechteckturm 28 × 24 m – Weg C mit Eckwohnungen (Ersatzteilung ohne einseitige Mittelwohnung nach Norden)
  it('Dok. 81 §23: gezeichneter Turm 28 × 24 m, 10 Geschosse SN: Weg C mit Scherentreppenhaus über die Ersatzkette', () => {
    const blocks = hhBuilding(28, 24, 10, false, false, true);
    const bl = blocks[0]!;
    let hit: any = null;
    for (let t = bl.teilung, i = 0; t && i < 4 && !hit; t = t.alt, i++) {
      const g: any = blockToGenInputs({ centerline: bl.centerline, width: 24, numberOfFloors: 10, firstFloorHeight: 3, floorHeight: 3, teilung: t, partyEnds: { start: false, end: false } } as never, { state: 'SN' as any, effort: 'normal' });
      resetDeriveMemo();
      const r = generate({ ...g.parts[0].input, pipeline: 'v2' }, { caches: newCaches() });
      const v = r.variants.find((x) => x.report.hard.length === 0);
      if (v) hit = { r, v };
    }
    expect(hit).not.toBeNull();
    expect(hit.r.precheck.hochhaus?.route).toBe('C');
    expect(hit.v.floor.cores.map((c: any) => c.placement.baustein.kind)).toEqual(['stairHH-CS']);
    expect(hit.v.floor.units.length).toBe(8);
    renderHH('PTC-28x24-10G-SN', hit.v);
  }, 900_000);

  it('Dok. 81 §22: 12 Geschosse (über 30 m) bleibt Weg B mit K2-F2', () => {
    const result = generateOnParcel({ generativeZone: zone(25) as never, inputs: inputs(12) as never, plotraObjects: [], seed: 1, globalInputs: { blockPlanConfig: { hochhausWegC: true } } } as never);
    const blocks = blocksOfBuilding(result.plotraObjects.find((o: { type: string }) => o.type === 'building') as never);
    expect((blocks[0] as any).teilung?.hochhausRoute).toBeUndefined();
    expect((blocks[0] as any).teilung?.cores.length).toBe(1);
  });

  // Dok. 81 Phase C: gezeichneter Rechteckturm (ohne „Generieren“) – ein Abschnitt, Punkthaus mit Hochhauskern, zehn Wohnungen
  it('gezeichneter Turm 32 × 22 m, 12 Geschosse: Punkthaus-Hochhaus, alle Felder planbar', () => {
    const blocks = hhBuilding(32, 22, 12, false);
    expect(blocks.length).toBe(1);
    const bl = blocks[0]!;
    expect(bl.teilung?.access).toBe('flur');
    const g: any = blockToGenInputs({ centerline: bl.centerline, width: 22, numberOfFloors: 12, firstFloorHeight: 3, floorHeight: 3, teilung: bl.teilung, partyEnds: { start: false, end: false } } as never, { state: 'SN' as any, effort: 'normal' });
    resetDeriveMemo();
    const r = generate({ ...g.parts[0].input, pipeline: 'v2' }, { caches: newCaches() });
    const conform = r.variants.filter((v) => v.report.hard.length === 0);
    expect(conform.length, r.rejections.filter((x) => /^(FIELD|ANCHOR)/.test(x.ruleId)).map((x) => x.message_de).join(' ; ')).toBeGreaterThan(0);
    expect(conform[0]!.floor.units.length).toBe(bl.teilung.fields.length);
  }, 900_000);
});
