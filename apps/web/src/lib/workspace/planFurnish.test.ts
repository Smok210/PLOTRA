import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { applyPlanOps, dtoRoomOf, furnitureRect, rectsOverlap, type PlanOp } from './planEdit';
import { furnishRoom } from './planFurnish';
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
