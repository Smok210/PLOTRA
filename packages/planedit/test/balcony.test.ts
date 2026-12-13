// Balkone verschieben und Balkon ↔ Loggia (planBalcony.ts). Fixture: Laubengang 30 × 10,5 m aus dem Generator, Balkone im Süden.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { applyPlanOps, withEditedMetrics, type FpModel, type FpVariant, type PlanOp } from '../src/index.js';
import { balconyPolygon, balconyStretch, balconyWindows, clampBalconyT, isRecess, loggiaRoomLoss, loggiaSnaps, snapLoggia } from '../src/planBalcony.js';
import { clampOpeningT, recessEdges, windowPartner } from '../src/planOpening.js';
import type { FpModelWindow } from '../src/floorPlanDto.js';

const BASE = JSON.parse(readFileSync(new URL('../../../apps/web/src/lib/workspace/__fixtures__/planModel-laubengang.json', import.meta.url), 'utf8')) as FpVariant;
const P = (BASE.model as FpModel[])[0]!;
const B0 = P.balconies.find((b) => b.kind === 'balcony' && b.facadeWallId && balconyWindows(P, b).length > 0 && loggiaSnaps(P, b).length > 0)!;
const area = (r: { x: number; y: number }[]) => Math.abs(r.reduce((s, p, i) => s + p.x * r[(i + 1) % r.length]!.y - r[(i + 1) % r.length]!.x * p.y, 0)) / 2;
const run = (ops: PlanOp[]) => { const r = applyPlanOps(BASE, ops); return { ...r, v: withEditedMetrics(r.variant, BASE), p: r.parts![0]! }; };
const unitOf = (v: FpVariant, c0: { x: number; y: number }) => v.units.find((u) => (u.freisitze ?? []).some((f) => { const c = f.polygon.reduce((s, q) => ({ x: s.x + q.x / f.polygon.length, y: s.y + q.y / f.polygon.length }), { x: 0, y: 0 }); return Math.hypot(c.x - c0.x, c.y - c0.y) < 3; }))!;
const mid = (r: { x: number; y: number }[]) => r.reduce((s, q) => ({ x: s.x + q.x / r.length, y: s.y + q.y / r.length }), { x: 0, y: 0 });

describe('Fixture', () => {
  it('hat einen Balkon mit Fenstertür und Freisitztür an einer Fassadenwand', () => {
    expect(B0).toBeTruthy();
    const f = balconyWindows(P, B0)[0]!;
    expect(f.frenchDoor).toBe(true);
    expect(windowPartner(P, f)?.kind).toBe('freisitz');
    expect(area(balconyPolygon(P, B0)!)).toBeCloseTo(B0.width * B0.depth, 2);
  });
});

describe('balcony.move', () => {
  it('Balkon, Fenstertür und Freisitztür wandern gemeinsam; der Freisitz der Wohnung folgt, die Wohnfläche bleibt', () => {
    const f0 = balconyWindows(P, B0)[0]!;
    const want = clampBalconyT(P, B0, B0.t + 0.5) ?? clampBalconyT(P, B0, B0.t - 0.5)!;
    expect(want).not.toBeNull();
    expect(Math.abs(want - B0.t)).toBeGreaterThan(0.05);
    const r = run([{ op: 'balcony.move', id: B0.id, t: want }]);
    expect(r.skipped).toBe(0);
    const b = r.p.balconies.find((x) => x.id === B0.id)!, f = r.p.windows.find((x) => x.id === f0.id)!;
    expect(b.t).toBeCloseTo(want, 3);
    expect(f.t - f0.t).toBeCloseTo(want - B0.t, 3);
    expect(windowPartner(r.p, f)).not.toBeNull();
    const u0 = unitOf(BASE, mid(balconyPolygon(P, B0)!)), u = r.v.units.find((x) => x.index === u0.index)!;
    expect(u.woflvM2).toBe(u0.woflvM2);
    const c = mid(u.freisitze[0]!.polygon), cb = mid(balconyPolygon(r.p, b)!);
    expect(Math.hypot(c.x - cb.x, c.y - cb.y)).toBeLessThan(0.01);
  });
  it('lehnt eine Lage ab, an der die Fenstertür ihren Raum verließe', () => {
    const s = balconyStretch(P, B0)!;
    expect(applyPlanOps(BASE, [{ op: 'balcony.move', id: B0.id, t: s[1] + 3 }]).skipped).toBe(1);
    expect(applyPlanOps(BASE, [{ op: 'balcony.move', id: 'gibtsnicht', t: 1 }]).skipped).toBe(1);
  });
});

describe('balcony.set: Balkon → Loggia → Balkon', () => {
  const snap = loggiaSnaps(P, B0)[0]!;
  const toLoggia: PlanOp = { op: 'balcony.set', id: B0.id, kind: 'loggia', t: snap.t, width: snap.width, depth: snap.depth };
  it('rastet an den Raumseiten ein', () => {
    const s = balconyStretch(P, B0)!;
    for (const c of loggiaSnaps(P, B0)) {
      expect(c.t - c.width / 2).toBeGreaterThanOrEqual(s[0] - 1e-3);
      expect(c.t + c.width / 2).toBeLessThanOrEqual(s[1] + 1e-3);
      expect(c.at === 'full' || Math.abs(c.t - c.width / 2 - s[0]) < 1e-3 || Math.abs(c.t + c.width / 2 - s[1]) < 1e-3).toBe(true);
    }
    expect(snapLoggia(P, B0, snap.t + 0.2)).toMatchObject({ t: snap.t });
  });
  it('Loggia: Raum kleiner, Freisitz innen, Wohnfläche = vorher − Raumverlust + Anteil Loggia − Anteil Balkon', () => {
    const r = run([toLoggia]);
    expect(r.skipped).toBe(0);
    const b = r.p.balconies.find((x) => x.id === B0.id)!;
    expect(isRecess(b)).toBe(true);
    const loss = loggiaRoomLoss(r.p, b);
    expect(loss).toBeGreaterThanOrEqual(b.width * b.depth - 0.01);
    const room0 = P.rooms.find((x) => x.id === B0.roomId)!, room = r.p.rooms.find((x) => x.id === B0.roomId)!;
    expect(room0.areaM2 - room.areaM2).toBeCloseTo(loss, 2);
    const u0 = unitOf(BASE, mid(balconyPolygon(P, B0)!)), u = r.v.units.find((x) => x.index === u0.index)!;
    expect(u.freisitze[0]).toMatchObject({ kind: 'loggia' });
    expect(area(u.freisitze[0]!.polygon)).toBeCloseTo(b.width * b.depth, 2);
    expect(u.woflvM2).toBeCloseTo(u0.woflvM2 - loss + b.areaM2 - B0.areaM2, 1);
    expect(r.v.metrics.wohnflaecheM2).toBeCloseTo(BASE.metrics.wohnflaecheM2 - loss + b.areaM2 - B0.areaM2, 1);
    // übrige Wohnungen unverändert
    for (const x of r.v.units) if (x.index !== u0.index) expect(x.woflvM2).toBe(BASE.units.find((y) => y.index === x.index)!.woflvM2);
    // Fenstertür liegt hinter der Loggia
    for (const f of balconyWindows(r.p, b)) expect(Math.abs(f.t - b.t)).toBeLessThanOrEqual(b.width / 2 - f.width / 2 + 1e-6);
  });
  it('zurück zum Balkon: Flächen wie zuvor', () => {
    const r = run([toLoggia, { op: 'balcony.set', id: B0.id, kind: 'balcony' }]);
    expect(r.skipped).toBe(0);
    const b = r.p.balconies.find((x) => x.id === B0.id)!;
    expect(b).toMatchObject({ kind: 'balcony', width: B0.width, depth: B0.depth, offset: B0.offset, areaM2: B0.areaM2 });
    expect(b.recess).toBeUndefined();
    expect(r.p.rooms.find((x) => x.id === B0.roomId)!.areaM2).toBeCloseTo(P.rooms.find((x) => x.id === B0.roomId)!.areaM2, 3);
    for (const x of r.v.units) expect(x.woflvM2).toBe(BASE.units.find((y) => y.index === x.index)!.woflvM2);
  });
  it('lehnt ab: außerhalb des Raums, zu schmal, zu tief; die Loggia lässt sich im Raum verschieben', () => {
    const s = balconyStretch(P, B0)!;
    expect(applyPlanOps(BASE, [{ ...toLoggia, t: s[1] + 2 } as PlanOp]).skipped).toBe(1);
    expect(applyPlanOps(BASE, [{ ...toLoggia, width: 0.8 } as PlanOp]).skipped).toBe(1);
    expect(applyPlanOps(BASE, [{ ...toLoggia, depth: 4 } as PlanOp]).skipped).toBe(1);
    expect(applyPlanOps(BASE, [{ op: 'balcony.set', id: B0.id, kind: 'balcony' }]).skipped).toBe(1);
    const other = loggiaSnaps(P, B0).find((c) => Math.abs(c.t - snap.t) > 0.1);
    if (other) {
      const r = run([toLoggia, { op: 'balcony.move', id: B0.id, t: other.t }]);
      expect(r.skipped).toBe(0);
      expect(r.p.balconies.find((x) => x.id === B0.id)!.t).toBeCloseTo(other.t, 3);
    }
  });
});

describe('Fenster und Loggia überlagern sich nie (Nutzer 13.12.)', () => {
  const overEdge = (p: FpModel, wallId: string) => {
    const edges = recessEdges(p, wallId);
    return p.windows.filter((f) => f.wallId === wallId && edges.some((e) => f.t + f.width / 2 > e.lo - 1e-6 && f.t - f.width / 2 < e.hi + 1e-6));
  };
  const cases = P.balconies.filter((b) => b.kind === 'balcony' && b.facadeWallId).flatMap((b) => {
    const s = balconyStretch(P, b);
    const snaps = loggiaSnaps(P, b);
    // auch frei im Raum: Mitte und Viertel des Raumabschnitts
    const free = s && snaps[0] ? [0.3, 0.5, 0.7].map((q) => snapLoggia(P, b, s[0] + q * (s[1] - s[0]))).filter((x): x is NonNullable<typeof x> => !!x) : [];
    return [...snaps, ...free].map((c) => ({ b, c }));
  });
  it('es gibt Fälle', () => expect(cases.length).toBeGreaterThan(3));
  it('nach dem Einziehen liegt kein Fenster über einer Loggiakante', () => {
    for (const { b, c } of cases) {
      const r = applyPlanOps(BASE, [{ op: 'balcony.set', id: b.id, kind: 'loggia', t: c.t, width: c.width, depth: c.depth }]);
      if (r.skipped) continue;
      expect(overEdge(r.parts![0]!, b.facadeWallId!)).toEqual([]);
    }
  });
  it('ein Fenster über der Kante rückt beim Einziehen weg; ziehen und einfügen rasten nicht über der Kante ein', () => {
    const { b, c } = cases.find(({ c }) => c.at !== 'full')!;
    const r0 = applyPlanOps(BASE, [{ op: 'balcony.set', id: b.id, kind: 'loggia', t: c.t, width: c.width, depth: c.depth }]);
    const p = r0.parts![0]!;
    const lb = p.balconies.find((x) => x.id === b.id)!;
    const edge = c.at === 'a' ? lb.t + lb.width / 2 : lb.t - lb.width / 2;
    // Fenster genau auf die Kante gesetzt, danach Loggia erneut eingezogen
    const ops: PlanOp[] = [
      { op: 'balcony.set', id: b.id, kind: 'loggia', t: c.t, width: c.width, depth: c.depth },
      { op: 'window.add', id: 'fx', wallId: b.facadeWallId!, t: edge, width: 0.885 },
      { op: 'balcony.set', id: b.id, kind: 'loggia', t: c.t, width: c.width, depth: c.depth + 0.25 }
    ];
    const r = applyPlanOps(BASE, ops);
    expect(overEdge(r.parts![0]!, b.facadeWallId!)).toEqual([]);
    const f = { id: 'fy', wallId: b.facadeWallId!, t: edge, width: 0.885, height: 1.3, sill: 0.9, roomId: lb.roomId ?? null, frenchDoor: false } as FpModelWindow;
    const t = clampOpeningT(p, f.wallId, f.width, edge, new Set([f.id]));
    if (t !== null) expect(overEdge({ ...p, windows: [...p.windows, { ...f, t }] }, f.wallId).map((x) => x.id)).not.toContain('fy');
  });
});
