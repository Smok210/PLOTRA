/**
 * Staffelgeschosse im Generator (Dok. 126): statt einem Abschnitt wegen der Abstandsflächen ein Geschoss zu nehmen, springt sein
 * oberstes Geschoss auf der verletzten Seite zurück. Messung 17.12.2026: 80 × 25 m GFZ 1,81 → 2,19, 40 × 30 m 1,54 → 1,82.
 */
import { describe, expect, it } from 'vitest';
import { buildingSolid, checkSetbacks, DEFAULT_SETBACK_RULES, stackOps, stackParts } from '../src/index.js';
import { staffelFixedSides } from '../src/stack.js';
import { staffelBlocks } from '../src/staffel.js';
import { staffelUnitAreas } from '../src/statistics.js';
import { rect, run, worldZone } from './helpers.js';

const SB = { setbackRules: { enabled: true, factor: 0.4, minDepth: 3, exemptAngleDeg: 75 } };
const NARROW = { ...SB, targetFloorAreaRatio: 2.5, averageNumberOfFloorsMin: 3, averageNumberOfFloorsMax: 6, maxHeight: 30 };

describe('Staffelgeschosse im Generator', () => {
  const off = run(rect(80, 25), { ...NARROW, autoStaffel: false }, { seed: 1 });
  const on = run(rect(80, 25), NARROW, { seed: 1 });

  it('mehr BGF als ohne Staffel, ohne Abstandsflächen-Verstoß', () => {
    expect(on.far).toBeGreaterThan(off.far + 0.2);
    const v = checkSetbacks(on.buildings.map((b) => buildingSolid(b)!).filter(Boolean), worldZone(on.zone), { ...DEFAULT_SETBACK_RULES, enabled: true }).violations;
    expect(v).toBe(0);
    expect(on.result.messages.some((m) => /Staffelgeschoss/.test(m.message))).toBe(true);
  });

  it('Staffel je Abschnitt (blocks), nur das oberste Geschoss, mindestens 1,50 m, mit Grundriss', () => {
    const ops = on.buildings.flatMap((b) => stackOps(b));
    expect(ops.length).toBeGreaterThan(0);
    for (const o of ops) {
      expect(o.type).toBe('staffel');
      if (o.type !== 'staffel') continue;
      expect(o.floors).toBe(1);
      expect(o.depth).toBeGreaterThanOrEqual(1.5);
      expect(o.blocks?.length).toBe(1);
      expect(o.sides?.length).toBeGreaterThan(0);
    }
    for (const b of on.buildings.filter((x) => stackOps(x).length)) {
      const s = staffelBlocks(b)!;
      expect(s.skipped.filter((x) => x.reason !== 'no-staffel')).toEqual([]);
      expect(s.blocks.length).toBe(stackOps(b).length);
      // Abschnitte ohne eigene Staffel bleiben unverändert
      const modified = new Set(stackParts(b)!.parts.filter((p) => p.modified).map((p) => p.blockIndex));
      const withOp = new Set(stackOps(b).flatMap((o) => (o.type === 'staffel' ? o.blocks ?? [] : [])));
      expect([...modified].every((k) => withOp.has(k!))).toBe(true);
    }
  });

  it('keine Staffel auf einer Seite, die im Staffelgeschoss bündig bleibt (Kernseite)', () => {
    for (const r of [on, run(rect(100, 60), { ...SB, targetFloorAreaRatio: 2.5, averageNumberOfFloorsMin: 3, averageNumberOfFloorsMax: 7, maxHeight: 30 }, { seed: 1 })])
      for (const b of r.buildings)
        for (const o of stackOps(b)) {
          if (o.type !== 'staffel' || !o.blocks) continue;
          const fixed = staffelFixedSides(b, o.blocks[0], o.depth);
          // mindestens eine Seite springt wirklich zurück
          expect(o.sides?.some((x) => !fixed.includes(x))).toBe(true);
        }
  });

  it('nie schlechter als ohne Staffel (Rückfall), Trapez 70 × 45', () => {
    const trap = [{ x: 0, y: 0 }, { x: 70, y: 0 }, { x: 55, y: 45 }, { x: 5, y: 40 }];
    const inp = { ...SB, targetFloorAreaRatio: 2.8, averageNumberOfFloorsMin: 3, averageNumberOfFloorsMax: 7, maxHeight: 30 };
    const a = run(trap, { ...inp, autoStaffel: false }, { seed: 1 });
    const b = run(trap, inp, { seed: 1 });
    expect(b.far).toBeGreaterThanOrEqual(a.far - 0.005);
  });

  it('Wohnungen im Staffelgeschoss zählen (Statistik und Stellplatzbedarf), nicht null und nicht wie ein volles Geschoss', () => {
    const withSt = on.buildings.filter((b) => stackOps(b).length);
    const staffelUnits = withSt.reduce((a, b) => a + staffelUnitAreas(b, (b.detailing as { meshDatas?: never[] }).meshDatas ?? []).length, 0);
    expect(staffelUnits).toBeGreaterThan(0);
    // je Staffel-Abschnitt so viele Wohnungen wie seine Staffel-Teilung Felder hat
    const fields = withSt.reduce((a, b) => a + staffelBlocks(b)!.blocks.reduce((t, s) => t + s.teilung.fields.length * s.floors.length, 0), 0);
    expect(staffelUnits).toBe(fields);
    // Statistik: Regelgeschosse ohne das gestapelte Geschoss plus die Staffel-Wohnungen
    const meshUnits = on.buildings.reduce((a, b) => a + ((b.detailing as { meshDatas?: { properties: { type: string } }[] }).meshDatas ?? []).filter((m) => m.properties.type === 'apartment').length, 0);
    const apts = on.stat('NUMBER_OF_APTS')!;
    expect(apts).toBeLessThan(meshUnits + staffelUnits);
    expect(apts).toBeGreaterThan(meshUnits - fields);
    expect(on.stat('AVERAGE_UNIT_SIZE')!).toBeGreaterThan(40);
  });

  it('ohne Schalter keine Staffel', () => {
    expect(off.buildings.some((b) => stackOps(b).length)).toBe(false);
  });

  // Dok. 130 Stufe 1 (Nutzer 17.12.2026: „fehlen Grundrissmuster für Staffelgeschosse an Ecken“): an der schiefen Ecke (Trapez 103°)
  // schnitt die Engine die Felder des zweiten Schenkels und die Gehrungs-Vierecke weg – zwei Studios auf 41 % der Fläche
  it('schiefe Ecke mit Rücksprung: drei Felder über die ganze Staffelplatte', () => {
    const t = run([{ x: 0, y: 0 }, { x: 70, y: 0 }, { x: 55, y: 45 }, { x: 5, y: 40 }], { ...SB, averageNumberOfFloorsMin: 3, averageNumberOfFloorsMax: 7, maxHeight: 25, targetFloorAreaRatio: 2.8 }, { seed: 1 });
    let corners = 0;
    for (const b of t.buildings.filter((x) => stackOps(x).length)) {
      for (const sb of staffelBlocks(b)?.blocks ?? []) {
        if (sb.mode !== 'poly' || !sb.plate) continue;
        corners++;
        const area = (r: { x: number; y: number }[]) => Math.abs(r.reduce((a, p, i) => { const q = r[(i + 1) % r.length]!; return a + p.x * q.y - q.x * p.y; }, 0) / 2);
        const covered = sb.teilung.fields.reduce((a, f) => a + f.rects.reduce((x, q) => x + area(q), 0), 0) + sb.teilung.cores.reduce((a, k) => a + area(k.rect), 0);
        expect(sb.teilung.fields.length).toBeGreaterThanOrEqual(3);
        expect(covered / area(sb.plate)).toBeGreaterThan(0.8);
      }
    }
    expect(corners).toBeGreaterThan(0);
  });
});
