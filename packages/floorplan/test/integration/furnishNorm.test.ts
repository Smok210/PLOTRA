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
import { generate, newCaches, resetDeriveMemo, resultToDTO, IDENTITY_FRAME } from '@/host';
import rulesJson from '@/data/rules.json';

const load = (name: string) => JSON.parse(readFileSync(fileURLToPath(new URL(`../fixtures/streifen/${name}.input.json`, import.meta.url)), 'utf8'));

describe('Möblierung ohne Normfehler', () => {
  for (const name of ['block70-b0', 'block70-b1', 'zeilen-g1b2']) {
    it(name, () => {
      resetDeriveMemo();
      const j = load(name);
      const r = generate({ ...(j.input ?? j), pipeline: 'v2' }, { caches: newCaches() });
      const v = resultToDTO(r, IDENTITY_FRAME, { buildingId: 'b', blockIndex: 0, attribution: null, maxVariants: 1 }).variants[0]!;
      const part = v.model![0]! as unknown as CPart;
      const errors = checkClearances(part).filter((f) => f.severity === 'error');
      expect(errors.map((f) => `${f.code} ${f.message_de}`)).toEqual([]);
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

  it('Regelwerk des Generators und Normwerte stimmen überein (Bett, Bewegungsfläche vor der Küchenzeile)', () => {
    const dims = (rulesJson as unknown as { dimensions: { bed: { double: number[]; single: number[] }; kitchenWorkStripDepth: number } }).dimensions;
    expect(dims.bed.double[1]).toBeCloseTo(STELLMASSE.bett.laenge, 3);
    expect(dims.bed.single[1]).toBeCloseTo(STELLMASSE.bett.laenge, 3);
    expect(dims.kitchenWorkStripDepth).toBeCloseTo(CLEARANCES['kuechenzeile']!.zones[0]!.rule.standard.min, 3);
  });
});
