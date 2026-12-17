/**
 * Nutzer 17.12.2026 (Neustadt, Staffelgeschoss an der 84°-Ecke): „Ich sehe keine Grundrisse nur schematische Grundrisse, die nicht
 * korrekt an die Eckgeometrie angepasst wurden und weiße Löcher enthalten“ und „Die Position der Treppen und Aufzüge müssen in ALLEN
 * Geschossen EXAKT an der gleichen Stelle liegen“. Das Staffelgeschoss der Ecke wird wie das Regelgeschoss rechtwinklig geplant und
 * zurückgedreht (rectifyStaffel); die L-Wohnung aus drei Kacheln der Engine trägt das Eckgerüst (fewestRects). Der Kern landet
 * höchstens Zentimeter neben dem Kern darunter – den Rest rückt der Server exakt zurecht (apps/api pinCoresToBelow, ≤ 15 cm).
 */
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { blockToGenInputs } from '@/host/adapter';
import { generate, IDENTITY_FRAME, placeDTO, resultToDTO } from '@/host';

type XY = { x: number; y: number };
const fx = JSON.parse(readFileSync(new URL('../fixtures/staffelEckeNeustadt.json', import.meta.url), 'utf8')) as Record<string, { geom: never; project: never; ref: { stair: XY[]; lift?: XY[] }[] }>;
const dev = (a: XY[], b: XY[]) => Math.max(...a.map((p) => Math.min(...b.map((q) => Math.hypot(p.x - q.x, p.y - q.y)))));

describe('Staffelgeschoss an der schiefen Ecke (Neustadt)', () => {
  for (const k of ['A0', 'A1']) {
    it(`${k}: rechtwinklig gefasst, echte Grundrisse, Treppe und Aufzug höchstens 15 cm neben der Lage darunter`, () => {
      const { geom, project, ref } = fx[k]!;
      const a = blockToGenInputs(geom, project);
      expect(a.ok).toBe(true);
      if (!a.ok) return;
      expect(a.skewed).toBe(true);
      const p = a.parts[0]!;
      const res = generate(p.input);
      expect(res.variants.length).toBeGreaterThan(0);
      const dto = placeDTO(resultToDTO(res, IDENTITY_FRAME as never, { buildingId: 'b', blockIndex: 3000, attribution: null, maxVariants: 4 }) as never, p.frame, p.skew) as { variants: { cores?: { stair: XY[]; lift?: XY[] }[]; units: unknown[] }[] };
      const near = dto.variants.filter((v) => (v.cores ?? []).every((c) => ref.some((r) => dev(c.stair, r.stair) <= 0.15 && (!r.lift || (!!c.lift && dev(c.lift, r.lift) <= 0.15)))));
      expect(near.length).toBeGreaterThan(0);
      expect(near[0]!.units.length).toBeGreaterThanOrEqual(3);
    }, 900_000);
  }
});
