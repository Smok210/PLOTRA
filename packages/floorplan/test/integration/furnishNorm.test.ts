/**
 * Möblierung nach Normabständen (Dok. 58, Nutzerentscheid 18.11.2026): Generator und Editor messen mit denselben Werten
 * (@plotra/engine/clearances). Die generierten Pläne der Streifen-Eingaben (Blockrand 70 × 70 m, Zeilen der Bench) haben nach
 * checkClearances keine Fehler: Esstisch nur an den Stuhlseiten mit Stuhlzone + 0,30/0,70 m, Küchenzeile 1,20 m frei und 0,10 m
 * von der Türleibung, Bad mit Seitenabständen und Türaufschlag über höchstens der Hälfte einer Bewegungsfläche (VDI 6000-1 9.2).
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { checkClearances, CLEARANCES, STELLMASSE, type CPart } from '@plotra/engine/clearances';
import { generateOnParcel } from '@plotra/engine';
import { blocksOfBuilding, blockToGenInputs, generate, newCaches, resetDeriveMemo, resultToDTO, IDENTITY_FRAME } from '@/host';
import rulesJson from '@/data/rules.json';

const load = (name: string) => JSON.parse(readFileSync(fileURLToPath(new URL(`../fixtures/streifen/${name}.input.json`, import.meta.url)), 'utf8'));

describe('Möblierung ohne Normfehler', () => {
  for (const name of ['block70-b0', 'block70-b1', 'zeilen-g1b2']) {
    it(name, () => {
      resetDeriveMemo();
      const j = load(name);
      const r = generate({ ...(j.input ?? j), pipeline: 'v2' }, { caches: newCaches() });
      const vs = resultToDTO(r, IDENTITY_FRAME, { buildingId: 'b', blockIndex: 0, attribution: null }).variants;
      // alle ausgelieferten Varianten, nicht nur die oberste
      for (const [i, w] of vs.entries()) {
        const errors = checkClearances(w.model![0]! as unknown as CPart).filter((f) => f.severity === 'error');
        expect(errors.map((f) => `v${i + 1} ${f.code} ${f.message_de}`)).toEqual([]);
      }
      const part = vs[0]!.model![0]! as unknown as CPart;
      const types = new Set(part.furniture.map((f) => f.type));
      for (const t of ['esstisch', 'stuhl', 'kuechenzeile', 'wc', 'bett-doppel', 'kleiderschrank']) expect(types.has(t), t).toBe(true);
      // jedes Bad hat Dusche oder Wanne, jedes WC ein Becken
      for (const room of part.rooms.filter((x) => x.type === 'BAD' || x.type === 'WC')) {
        const inRoom = part.furniture.filter((f) => f.roomId === room.id).map((f) => f.type);
        if (room.type === 'BAD') expect(inRoom.some((t) => t === 'dusche' || t === 'badewanne'), `${room.id} ${inRoom}`).toBe(true);
        expect(inRoom.some((t) => t === 'waschtisch' || t === 'handwaschbecken'), `${room.id} ${inRoom}`).toBe(true);
      }
      // Stellflächen wie der Katalog: Esstische 0,80 m tief, Waschtisch 0,55 m tief
      for (const f of part.furniture.filter((x) => x.type === 'esstisch')) expect(Math.min(f.w, f.d)).toBeCloseTo(STELLMASSE.esstisch.tiefe, 3);
      for (const f of part.furniture.filter((x) => x.type === 'waschtisch')) expect(f.d).toBeCloseTo(STELLMASSE.waschtisch[1], 3);
    });
  }

  // 19.11.2026: Einbauschränke (Nischenproben) – an der Außenecke einer Badwand (Eckwürfel nicht in der Nettofläche), Rückseite an der
  // Wand mit offener Gegenseite (Endnische, offene Abstellnische), nicht im Aufschlag der Wohnungstür (Flügel über 0,90 m hinaus)
  it('Laubengang 100 × 30 m, Tiefe 10 m: Einbauschränke ohne Normfehler in allen Varianten', () => {
    const half = { w: 50, h: 15 };
    const polygon = [{ x: -half.w, y: -half.h }, { x: half.w, y: -half.h }, { x: half.w, y: half.h }, { x: -half.w, y: half.h }];
    const zone = { id: 'zone-test-1', type: 'zone', footprint: { type: 'polygon', polygon }, transformation: { position: { x: 0, y: 0 }, rotation: 0 }, properties: { isLocked: true, isVisible: true, type: 'generative-zone', name: 'Generative zone 1' } };
    const inputs = { slabBuildings: true, lShapedBuildings: false, uShapedBuildings: false, oShapedBuildings: false, pointHouseBuildings: false, slabDepth: 10, laubengang: true };
    const res = generateOnParcel({ generativeZone: zone as never, inputs: inputs as never, plotraObjects: [], seed: 1 });
    const b = res.plotraObjects.filter((o) => o.type === 'building')[1]!;
    const g = blockToGenInputs(blocksOfBuilding(b as never)[0]!, { state: 'SN', effort: 'normal' });
    if (!g.ok) throw new Error(g.reason_de);
    resetDeriveMemo();
    const r = generate({ ...g.parts[0]!.input, pipeline: 'v2' }, { caches: newCaches() });
    const vs = resultToDTO(r, IDENTITY_FRAME, { buildingId: 'b', blockIndex: 0, attribution: null }).variants;
    expect(vs.length).toBeGreaterThan(1);
    let cupboards = 0;
    for (const [i, v] of vs.entries()) {
      const part = v.model![0]! as unknown as CPart;
      cupboards += part.furniture.filter((f) => f.type === 'einbauschrank').length;
      const errors = checkClearances(part).filter((f) => f.severity === 'error');
      expect(errors.map((f) => `v${i + 1} ${f.code} ${f.id} ${f.message_de}`)).toEqual([]);
    }
    // Schrankmöbel nur im Eingangsbereich (Nutzer 23.11.2026, Dok. 69 §20): am Laubengang ist an der Wohnungstür oft kein Platz –
    // geprüft wird, dass vorhandene Einbauschränke ohne Normfehler stehen
    expect(cupboards).toBeGreaterThanOrEqual(0);
  }, 300_000);

  // 28.11.2026 (Leipziger 1, Bauteil 1): Zweispänner 25,4 × 13 m mit Aufzug – im langen, schmalen Bad steht die Dusche quer am
  // Raumende über die ganze Breite; wo die Stirnwand das nicht zulässt (Schacht, Tür), bleibt die Dusche an der Längswand –
  // nie ein Bad nur mit WC und Waschtisch
  it('Zweispänner 25,4 × 13 m: jedes Bad mit Dusche oder Wanne, Dusche quer im schmalen Bad, Objekte an einer Wand', () => {
    const block = { centerline: [{ x: 0, y: 0 }, { x: 25.375, y: 0 }], width: 13, numberOfFloors: 4, firstFloorHeight: 4, floorHeight: 3 };
    const g = blockToGenInputs(block as never, { state: 'SN', effort: 'normal' });
    if (!g.ok) throw new Error(g.reason_de);
    resetDeriveMemo();
    const r = generate({ ...g.parts[0]!.input, pipeline: 'v2' }, { caches: newCaches() });
    const vs = resultToDTO(r, IDENTITY_FRAME, { buildingId: 'b', blockIndex: 0, attribution: null }).variants;
    expect(vs.length).toBeGreaterThan(0);
    let quer = 0;
    for (const [i, v] of vs.entries()) {
      const part = v.model![0]! as unknown as CPart;
      // Bewegungsflächen frei (Normprüfung des Editors, auch der Türaufschlag über höchstens der Hälfte)
      const errors = checkClearances(part).filter((f) => f.severity === 'error');
      expect(errors.map((f) => `v${i + 1} ${f.code} ${f.message_de}`)).toEqual([]);
      for (const room of part.rooms.filter((x) => x.type === 'BAD')) {
        const inRoom = part.furniture.filter((f) => f.roomId === room.id);
        const wet = inRoom.find((f) => f.type === 'dusche' || f.type === 'badewanne');
        expect(wet, `v${i + 1} ${room.id}: ${inRoom.map((f) => f.type)}`).toBeDefined();
        if (wet?.type === 'dusche' && Math.max(wet.w, wet.d) > 1.2) quer++;
        // Installationswand (Nutzer 28.11.2026): im Schlauchbad (Dusche quer am Ende) WC und Waschtisch an derselben Längswand;
        // annähernd quadratische Bäder, in denen keine Wand neben der Dusche beide aufnimmt, dürfen ausweichen
        const wc = inRoom.find((f) => f.type === 'wc');
        const basin = inRoom.find((f) => f.type === 'waschtisch' || f.type === 'handwaschbecken');
        const schlauch = wet?.type === 'dusche' && Math.max(wet.w, wet.d) > 1.2;
        if (schlauch && wc && basin) expect(wc.refWallId, `v${i + 1} ${room.id}: WC und Waschtisch an verschiedenen Wänden`).toBe(basin.refWallId);
      }
    }
    expect(quer).toBeGreaterThan(0);
  });

  it('Regelwerk des Generators und Normwerte stimmen überein (Bett, Bewegungsfläche vor der Küchenzeile)', () => {
    const dims = (rulesJson as unknown as { dimensions: { bed: { double: number[]; single: number[] }; kitchenWorkStripDepth: number } }).dimensions;
    expect(dims.bed.double[1]).toBeCloseTo(STELLMASSE.bett.laenge, 3);
    expect(dims.bed.single[1]).toBeCloseTo(STELLMASSE.bett.laenge, 3);
    expect(dims.kitchenWorkStripDepth).toBeCloseTo(CLEARANCES['kuechenzeile']!.zones[0]!.rule.standard.min, 3);
  });
});
