// Küchenzeile an einem Ende verlängern bzw. kürzen (planFurnitureResize.ts): stufenlos auf 1 cm, mit Umschalt aufs Modulmaß, festes
// Gegenende, Grenzen an Wand, Tür und niedrigem Fenster, Bewegungsfläche wächst mit, Server rechnet dasselbe.

import { describe, expect, it } from 'vitest';
import { clearanceZones } from '@plotra/engine/clearances';
import { fixture } from './__fixtures__/fixture';
import { loadServer, parityDiff } from './__fixtures__/serverParity';
import { applyPlanOps, furnitureRect, type PlanOp } from './planEdit';
import { furnitureEnds, resizable, resizeAt, resizeTo } from './planFurnitureResize';
import { furnitureShapes } from './planFurniture';
import type { FpModel, FpModelFurniture, FpModelPt, FpVariant } from './floorPlanDto';

const server = await loadServer();
const base = fixture('planModel-zeile-neustadt');
const partOf = (v: FpVariant): FpModel => (v.model as FpModel[])[0]!;
const roomsOf = (v: FpVariant) => v.units.flatMap((u) => u.rooms.map((r) => r.polygon));
const part = partOf(base);
const rooms = roomsOf(base);
// Küchenzeile m4: an der Trennwand w21 (x = 6,25), 2,70 m lang von y = 1,35 bis 4,05; unten die Außenwand (Fläche y = 0,35), oben die
// Innenwand w29 (Fläche y = 6,10)
const m4 = part.furniture.find((x) => x.id === 'm4')!;
/** Ausdehnung längs y (die Zeile steht senkrecht) */
const span = (p: FpModel, f: FpModelFurniture): [number, number] => { const r = furnitureRect(p, f)!; const ys = r.map((q) => q[1]); return [Math.min(...ys), Math.max(...ys)]; };
const near = (a: number, b: number, eps = 0.002) => expect(Math.abs(a - b)).toBeLessThan(eps);

describe('Schrank am Ende ziehen (Nutzer 11.12.2026)', () => {
  it('Schrank von 1,00 auf 1,50 m, mit Umschalt auf 0,50 m-Schritte, nicht unter 0,50 m', () => {
    const w0: FpModelFurniture = { ...m4, id: 'sx', type: 'kleiderschrank', w: 1, d: 0.6 };
    const p: FpModel = { ...part, furniture: [...part.furniture.filter((x) => x.id !== 'm4'), w0] };
    const r = resizeTo(p, w0, 1, 1.5)!;
    near(r.w, 1.5);
    expect(r.op).toMatchObject({ op: 'furniture.swap', id: 'sx', type: 'kleiderschrank' });
    expect(resizeTo(p, w0, 1, 1.37, { module: true })!.w).toBeCloseTo(1.5, 3);
    expect(resizeTo(p, w0, 0, 0.2)).toMatchObject({ w: 0.5, limited: 'min' });
  });
});

describe('Küchenzeile am Ende ziehen', () => {
  it('Möbel mit Bezugswand (seit 13.12.2026 alle Katalogmöbel außer Waschmaschine und Stellplatz)', () => {
    expect(resizable(m4)).toBe(true);
    expect(resizable({ ...m4, type: 'sofa' })).toBe(true);
    expect(resizable({ ...m4, type: 'waschmaschine' })).toBe(false);
    expect(resizable({ ...m4, type: 'kochinsel' })).toBe(true);
    // Schränke ebenso (Nutzer 11.12.2026)
    expect(resizable({ ...m4, type: 'kleiderschrank' })).toBe(true);
    expect(resizable({ ...m4, type: 'einbauschrank' })).toBe(true);
    expect(resizable({ ...m4, refWallId: null })).toBe(false);
  });

  it('verlängern auf 2,87 m am oberen Ende: unteres Ende bleibt, Operation ist ein Tausch mit gleicher Art', () => {
    const r = resizeTo(part, m4, 1, 2.87, { rooms })!;
    expect(r.w).toBe(2.87);
    expect(r.limited).toBeNull();
    expect(r.op).toMatchObject({ op: 'furniture.swap', id: 'm4', type: 'kuechenzeile', w: 2.87, d: 0.6, rotation: m4.rotation, refWallId: 'w21' });
    const res = applyPlanOps(base, [r.op]);
    expect(res.skipped).toBe(0);
    const f = partOf(res.variant).furniture.find((x) => x.id === 'm4')!;
    const [y0, y1] = span(partOf(res.variant), f);
    near(y0, 1.35);
    near(y1, 4.22);
    expect(f.roomId).toBe('r4');
  });

  it('am unteren Ende über den Zeiger: Länge auf 1 cm gerundet, oberes Ende bleibt', () => {
    const ends = furnitureEnds(part, m4)!;
    // Zeiger 0,173 m unter dem unteren Ende (und seitlich daneben: zählt nur die Lage längs der Zeile)
    const q: FpModelPt = [ends[0][0] - 0.4, ends[0][1] - 0.173];
    const r = resizeAt(part, m4, 0, q, { rooms })!;
    expect(r.w).toBe(2.87);
    const [y0, y1] = span(part, r.f);
    near(y0, 1.18);
    near(y1, 4.05);
  });

  it('kürzen bis zur Mindestlänge 1,20 m', () => {
    const r = resizeTo(part, m4, 1, 2.05, { rooms })!;
    expect(r.w).toBe(2.05);
    near(span(part, r.f)[0], 1.35);
    const m = resizeTo(part, m4, 1, 0.4, { rooms })!;
    expect(m.w).toBe(1.2);
    expect(m.limited).toBe('min');
  });

  it('mit Umschalt aufs Modulmaß 0,30 m (Katalogmaße liegen darauf)', () => {
    expect(resizeTo(part, m4, 1, 2.87, { rooms, module: true })!.w).toBe(3);
    expect(resizeTo(part, m4, 1, 3.2, { rooms, module: true })!.w).toBe(3.3);
    expect(resizeTo(part, m4, 1, 0.5, { rooms, module: true })!.w).toBe(1.2);
  });

  it('Grenze an der Wand: oben bis zur Innenwand, unten bis zur Außenwand', () => {
    const up = resizeTo(part, m4, 1, 8, { rooms })!;
    expect(up.limited).toBe('max');
    near(span(part, up.f)[1], 6.1, 0.011);
    expect(span(part, up.f)[1]).toBeLessThanOrEqual(6.1 + 1e-6);
    const down = resizeTo(part, m4, 0, 8, { rooms })!;
    near(span(part, down.f)[0], 0.35, 0.011);
    expect(span(part, down.f)[0]).toBeGreaterThanOrEqual(0.35 - 1e-6);
    // auch ohne Raumpolygone (Wandbänder sind hart)
    near(span(part, resizeTo(part, m4, 1, 8)!.f)[1], 6.1, 0.011);
  });

  it('Grenze an einer Tür: Schwenkbereich und 0,10 m Leibungsabstand bleiben frei', () => {
    // Tür in der Innenwand w29 (y = 6,15) über dem Zeilenende, 0,885 m breit, Mitte bei x = 5,475
    const v = applyPlanOps(base, [{ op: 'door.add', id: 'nd1', wallId: 'w29', t: 1.6, width: 0.885 }]).variant;
    const p = partOf(v);
    const f = p.furniture.find((x) => x.id === 'm4')!;
    const r = resizeTo(p, f, 1, 8, { rooms: roomsOf(v) })!;
    expect(r.limited).toBe('max');
    // Schwenkbereich bis y = 6,10 − 0,885 = 5,215
    near(span(p, r.f)[1], 5.215, 0.011);
    expect(span(p, r.f)[1]).toBeLessThanOrEqual(5.215 + 1e-6);
  });

  it('Grenze an einem Fenster mit Brüstung unter der Arbeitshöhe, nicht bei 0,90 m', () => {
    const win = (sill: number): FpModel => ({ ...part, windows: [...part.windows, { id: 'fx', wallId: 'w1', t: 5.825 - 0.175, width: 1, height: 1.3, sill, roomId: 'r4', frenchDoor: false }] });
    const low = win(0.5), high = win(0.9);
    near(span(low, resizeTo(low, m4, 0, 8, { rooms })!.f)[0], 0.45, 0.011);
    near(span(high, resizeTo(high, m4, 0, 8, { rooms })!.f)[0], 0.35, 0.011);
  });

  it('ein schon berührtes Hindernis sperrt das Ziehen nicht', () => {
    const p: FpModel = { ...part, furniture: part.furniture.map((x) => (x.id === 'm4' ? x : x)).concat([{ id: 'zz', type: 'sessel', roomId: 'r4', refWallId: 'w21', t: 3.6, offset: 0.125, rotation: 90, w: 0.8, d: 0.8 }]) };
    const r = resizeTo(p, m4, 0, 3, { rooms })!;
    expect(r.w).toBe(3);
  });

  it('Bewegungsfläche vor der Zeile wächst mit der Länge, Prüfung wie bisher', () => {
    const len = (v: FpVariant): number => {
      const z = clearanceZones(partOf(v), 'm4').find((x) => x.edge === 'front') ?? clearanceZones(partOf(v), 'm4')[0]!;
      const ys = z.ring.map((q) => q[1]);
      return Math.max(...ys) - Math.min(...ys);
    };
    const r = resizeTo(part, m4, 1, 2.87, { rooms })!;
    const after = applyPlanOps(base, [r.op]).variant;
    near(len(base), 2.7);
    near(len(after), 2.87);
  });

  it('Symbol: Spüle am Anfang, Kochfeld ab 1,20 m, ohne Überschneidung', () => {
    for (const w of [1.2, 1.45, 2.1, 2.87]) {
      const s = furnitureShapes('kuechenzeile', w, 0.6);
      expect(s.length).toBe(6);
      const xsHob = s.slice(2).flatMap((x) => x.p.map((q) => q[0]));
      const xsSink = s[1]!.p.map((q) => q[0]);
      expect(Math.min(...xsHob)).toBeGreaterThan(Math.max(...xsSink));
      expect(Math.max(...xsHob)).toBeLessThan(w / 2);
    }
  });

  it('Server rechnet dasselbe (auch mit Katalogmaß und mehrfachem Ziehen)', () => {
    const r1 = resizeTo(part, m4, 1, 2.87, { rooms })!;
    const p1 = partOf(applyPlanOps(base, [r1.op]).variant);
    const r2 = resizeTo(p1, p1.furniture.find((x) => x.id === 'm4')!, 0, 3.31, { rooms })!;
    const m15 = part.furniture.find((x) => x.id === 'm15')!;
    const catalog: PlanOp = { op: 'furniture.swap', id: 'm15', type: 'kuechenzeile', w: 3.3, d: 0.6, t: m15.t + 0.3, offset: m15.offset, rotation: m15.rotation, refWallId: m15.refWallId };
    for (const ops of [[r1.op], [r1.op, r2.op], [catalog, r1.op], [{ op: 'door.add', id: 'nd1', wallId: 'w29', t: 1.6, width: 0.885 } as PlanOp, r1.op]]) {
      expect(parityDiff(server.mod, base, ops).diff, JSON.stringify(ops)).toBeNull();
    }
    expect(server.mod.replayPlanEdit(base, [r1.op, r2.op]).skipped).toBe(0);
  }, 60_000);
});

describe('alle Möbel in der Länge ziehen (Nutzer 13.12.2026)', () => {
  it('jedes Katalogmöbel außer Waschmaschine und Stellplatz ist ziehbar; Bett wechselt bei 1,40 m zum Doppelbett', async () => {
    const { FURNITURE_CATALOG } = await import('./planFurniture');
    const { RESIZABLE } = await import('./planFurnitureResize');
    const missing = [...new Set(FURNITURE_CATALOG.map((e) => e.type))].filter((t) => !RESIZABLE[t] && t !== 'waschmaschine' && t !== 'STELLPLATZ');
    expect(missing).toEqual([]);
    const bed = part.furniture.find((x) => x.type === 'bett-einzel' || x.type === 'bett-doppel');
    if (!bed) return;
    for (const end of [0, 1] as const) {
      const r = resizeTo(part, { ...bed, type: 'bett-einzel', w: 0.9 }, end, 1.6);
      if (r && r.w >= 1.4) { expect(r.op.op === 'furniture.swap' && r.op.type).toBe('bett-doppel'); return; }
    }
  });
});
