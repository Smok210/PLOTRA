import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { applyPlanOps, dtoRoomOf, furnitureRect, rectsOverlap, type PlanOp } from './planEdit';
import { furnishRoom, refurnishRoom, suggestRoomType } from './planFurnish';
import { tidyFurniture } from './planRoomDrag';
import { checkClearances } from '@plotra/engine/clearances';
import type { FpVariant } from './floorPlanDto';

// Standardeinrichtung nach der Wahl der Raumart (Nutzerwunsch 10.12.2026): jeder Wohnraum des Geschosses wird geräumt und neu
// eingerichtet; die gewählte Anordnung steht ganz im Raum, ohne Überdeckung und ohne Fehler der Bewegungsflächen
const fx = JSON.parse(readFileSync(new URL('./__fixtures__/planEdit-kuechenzeile-gleiten.json', import.meta.url), 'utf8')) as { base: FpVariant; ops: PlanOp[] };

describe('Standardeinrichtung neuer Räume', () => {
  const r0 = applyPlanOps(fx.base, []);
  const part0 = r0.parts![0]!;
  const rooms = part0.rooms.filter((r) => ['SCHLAFEN', 'ZIMMER', 'BAD', 'WC', 'KUECHE', 'WOHNEN', 'WOHNKUECHE', 'ESSEN'].includes(r.type));
  it('hat Wohnräume', () => expect(rooms.length).toBeGreaterThan(3));
  for (const room of rooms) {
    it(`${room.id} ${room.type}`, () => {
      const clear: PlanOp[] = part0.furniture.filter((f) => f.roomId === room.id && (f.group === undefined || f.group === f.id)).map((f) => ({ op: 'furniture.remove', id: f.id }));
      const r1 = applyPlanOps(fx.base, clear);
      const part = r1.parts![0]!;
      const poly = dtoRoomOf(r1.variant, part, room.id)!.room.polygon;
      const t0 = performance.now();
      const res = furnishRoom(part, poly, room.type, (k) => `neu${k}`);
      const ms = performance.now() - t0;
      expect(res).not.toBeNull();
      const r2 = applyPlanOps(fx.base, [...clear, ...res!.ops]);
      expect(r2.skipped).toBe(r1.skipped);
      const p2 = r2.parts![0]!;
      const fresh = p2.furniture.filter((f) => f.id.startsWith('neu'));
      console.log(room.id, room.type, room.areaM2, `${ms.toFixed(0)} ms`, fresh.map((f) => `${f.type} ${f.w}`).join(', '), 'Fehler', res!.errors, 'fehlt', res!.missing);
      expect(fresh.every((f) => f.roomId === room.id)).toBe(true);
      const rects = fresh.map((f) => furnitureRect(p2, f)!);
      for (let i = 0; i < rects.length; i++) for (let j = i + 1; j < rects.length; j++) expect(rectsOverlap(rects[i]!, rects[j]!, 0.01)).toBe(false);
      expect(res!.missing).toBe(0);
      // Wohnräume fehlerfrei; enge Bäder und WCs höchstens zwei Abstandsfehler
      expect(res!.errors).toBeLessThanOrEqual(['BAD', 'WC'].includes(room.type) ? 2 : 0);
      const errs = checkClearances(p2, { subjects: new Set(fresh.map((f) => f.id)) }).filter((x) => x.severity === 'error');
      expect(errs.length).toBe(res!.errors);
    });
  }
});

describe('Raum neu einrichten, Raumart-Vorschlag, Möbel ordnen', () => {
  const r0 = applyPlanOps(fx.base, []);
  const part0 = r0.parts![0]!;
  it('neu einrichten ersetzt die Möbel eines Schlafzimmers und bleibt fehlerfrei', () => {
    const room = part0.rooms.find((r) => r.type === 'SCHLAFEN')!;
    const poly = dtoRoomOf(r0.variant, part0, room.id)!.room.polygon;
    const res = refurnishRoom(part0, poly, room.id, room.type, (k) => `neu${k}`)!;
    expect(res.removed).toBeGreaterThan(0);
    const r1 = applyPlanOps(fx.base, res.all);
    expect(r1.skipped).toBe(0);
    const inRoom = r1.parts![0]!.furniture.filter((f) => f.roomId === room.id);
    expect(inRoom.every((f) => f.id.startsWith('neu'))).toBe(true);
    expect(res.errors).toBe(0);
  });
  it('Vorschlag: Wohnräume nach Fläche und Fenster, ohne Fenster Abstell/Bad', () => {
    for (const r of part0.rooms.filter((x) => x.unitId)) {
      const s = suggestRoomType(part0, r.id);
      const lit = part0.windows.some((w) => w.roomId === r.id);
      // Raumfolge (11.12.2026): der Raum an der Wohnungstür bzw. ein Verteiler ohne Fenster ist Diele/Flur
      const entrance = part0.doors.some((d) => d.kind === 'wohnungseingang' && d.rooms.includes(r.id));
      if (entrance) expect(['DIELE', 'FLUR']).toContain(s);
      else if (!lit) expect(['BAD', 'WC', 'ABSTELL', 'HWR', 'DIELE', 'FLUR', null]).toContain(s);
      else if (r.areaM2 >= 8) expect(['KUECHE', 'WOHNKUECHE', 'WOHNEN', 'SCHLAFEN', 'ZIMMER']).toContain(s);
    }
  });
  it('Möbel ordnen: ein an die falsche Stelle gerücktes Bett findet eine Lage mit weniger Fehlern', () => {
    // Bett eines Schlafzimmers vor den Schrank bzw. in die Bewegungsfläche gerückt
    const room = part0.rooms.find((r) => r.type === 'SCHLAFEN')!;
    const bed = part0.furniture.find((f) => f.roomId === room.id && f.type.startsWith('bett'))!;
    const errs = (p: typeof part0) => checkClearances(p).filter((x) => x.severity === 'error').length;
    const base = errs(part0);
    let worst: { ops: PlanOp[]; e: number } | null = null;
    for (const dt of [-1.5, -1, -0.5, 0.5, 1, 1.5]) {
      const op: PlanOp = { op: 'furniture.move', id: bed.id, t: bed.t + dt, offset: bed.offset, rotation: bed.rotation, refWallId: bed.refWallId };
      const r = applyPlanOps(fx.base, [op]);
      if (r.skipped) continue;
      const e = errs(r.parts![0]!);
      if (!worst || e > worst.e) worst = { ops: [op], e };
    }
    expect(worst && worst.e).toBeGreaterThan(base);
    const r1 = applyPlanOps(fx.base, worst!.ops);
    const tidy = tidyFurniture(r1.parts![0]!, r1.variant.units);
    expect(tidy.ops.length).toBeGreaterThan(0);
    const r2 = applyPlanOps(fx.base, [...worst!.ops, ...tidy.ops]);
    expect(r2.skipped).toBe(0);
    console.log('Fehler', base, '→ verschoben', worst!.e, '→ geordnet', errs(r2.parts![0]!), tidy);
    expect(errs(r2.parts![0]!)).toBeLessThan(worst!.e);
  });
});

// Hotelzimmer (Dok. 121, 16.12.2026): eigene Raumart mit Doppelbett, Schreibtisch und Schrank statt des Wohn-Schlafzimmers
describe('Raumart Hotelzimmer', () => {
  const r0 = applyPlanOps(fx.base, []);
  const part0 = r0.parts![0]!;
  it('ein Schlafzimmer als Hotelzimmer eingerichtet: Bett und Schreibtisch, fehlerfrei', () => {
    const room = part0.rooms.filter((r) => r.type === 'SCHLAFEN').sort((a, b) => b.areaM2 - a.areaM2)[0]!;
    const poly = dtoRoomOf(r0.variant, part0, room.id)!.room.polygon;
    const res = refurnishRoom(part0, poly, room.id, 'GASTZIMMER', (k) => `neu${k}`)!;
    const r1 = applyPlanOps(fx.base, res.all);
    expect(r1.skipped).toBe(0);
    const types = r1.parts![0]!.furniture.filter((f) => f.roomId === room.id).map((f) => f.type);
    expect(types.some((t) => t.startsWith('bett'))).toBe(true);
    expect(types).toContain('schreibtisch');
    expect(res.errors).toBe(0);
  });
});
