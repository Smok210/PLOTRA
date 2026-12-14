// Balkone verschieben und Balkon ↔ Loggia (planBalcony.ts). Fixture: Laubengang 30 × 10,5 m aus dem Generator, Balkone im Süden.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { applyPlanOps, withEditedMetrics, type FpModel, type FpVariant, type PlanOp } from '../src/index.js';
import { balconyPolygon, balconyStretch, balconyWindows, clampBalconyT, isRecess, LOGGIA_BESIDE_MIN_M, LOGGIA_HAND_CLEAR_M, LOGGIA_MIN_WIDTH_M, LOGGIA_ROOM_REST_M, loggiaMaxDepth, loggiaResize, loggiaRoomDepth, loggiaRoomLoss, loggiaSideWalls, loggiaSnaps, snapLoggia } from '../src/planBalcony.js';
import { clampOpeningT, OPENING_PIER_M, recessEdges, windowPartner } from '../src/planOpening.js';
import type { FpModelWindow } from '../src/floorPlanDto.js';
import { dtoRoomAt } from '../src/planWall.js';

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
    expect(applyPlanOps(BASE, [{ ...toLoggia, depth: 20 } as PlanOp]).skipped).toBe(1);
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
    // seitliche Loggia (von Hand schmal gezogen, bündig an Raumseite a): eine Kante liegt frei in der Fassade
    const { b, c: c0 } = cases.find(({ b }) => balconyStretch(P, b) && balconyStretch(P, b)![1] - balconyStretch(P, b)![0] > 3.2)!;
    const s0 = balconyStretch(P, b)!;
    const W = Math.max(LOGGIA_MIN_WIDTH_M, ...balconyWindows(P, b).map((f) => f.width + 2 * OPENING_PIER_M));
    const c = { t: s0[0] + W / 2, width: W, depth: c0.depth, at: 'a' as const };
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

describe('Raumgrenze folgt der Loggia (Nutzer 13.12.)', () => {
  it('nach dem Einziehen liegt die Loggia nicht mehr im Raumumriss, der Raum bleibt auffindbar', () => {
    const snap = loggiaSnaps(P, B0)[0]!;
    const r = run([{ op: 'balcony.set', id: B0.id, kind: 'loggia', t: snap.t, width: snap.width, depth: snap.depth }]);
    const b = r.p.balconies.find((x) => x.id === B0.id)!;
    const lg = mid(balconyPolygon(r.p, b)!);
    const inRing = (q: { x: number; y: number }, ring: { x: number; y: number }[]) => ring.reduce((c, a, i) => { const z = ring[(i + 1) % ring.length]!; return (a.y > q.y) !== (z.y > q.y) && q.x < ((z.x - a.x) * (q.y - a.y)) / (z.y - a.y) + a.x ? !c : c; }, false);
    expect(r.v.units.flatMap((u) => u.rooms).some((x) => x.polygon.length >= 3 && inRing(lg, x.polygon))).toBe(false);
    const room = r.p.rooms.find((x) => x.id === b.roomId)!;
    const before = BASE.units.flatMap((u) => u.rooms).find((x) => x.label && inRing(lg, x.polygon));
    expect(before).toBeDefined();
    expect(dtoRoomAt(r.v.units, r.p.frame, room.at)).not.toBeNull();
  });
});

describe('Loggia an ihren Wänden ändern wie einen Raum (Nutzer 13.12.)', () => {
  const snap = loggiaSnaps(P, B0)[0]!;
  const toLoggia: PlanOp = { op: 'balcony.set', id: B0.id, kind: 'loggia', t: snap.t, width: snap.width, depth: snap.depth };
  const L = run([toLoggia]).p;
  const b = L.balconies.find((x) => x.id === B0.id)!;
  const set = (r: { t: number; width: number; depth: number }): PlanOp => ({ op: 'balcony.set', id: b.id, kind: 'loggia', ...r });
  it('Rückwand von Hand: Tiefe auf dem Raster, so tief wie gewünscht bis kurz vor die Gegenwand', () => {
    const rd = loggiaRoomDepth(L, b)!;
    expect(rd).toBeGreaterThan(2);
    const a = loggiaResize(L, b, 'back', -0.3)!;
    expect(a.depth).toBeCloseTo(b.depth - 0.3125, 3);
    const deep = loggiaResize(L, b, 'back', 20)!;
    const w = L.walls.find((x) => x.id === b.facadeWallId)!;
    expect(deep.depth).toBeCloseTo(loggiaMaxDepth(L, b), 1);
    expect(deep.depth).toBeGreaterThan(2.5);
    // bis zur Gegenwand bleibt der Durchgang
    expect(rd + w.thickness - w.thickness - deep.depth).toBeGreaterThanOrEqual(LOGGIA_HAND_CLEAR_M - 0.07);
    for (const op of [set(a), set(deep)]) {
      const r = run([toLoggia, op]);
      expect(r.skipped).toBe(0);
      expect(r.p.balconies.find((x) => x.id === b.id)!.depth).toBeCloseTo((op as { depth: number }).depth, 3);
    }
    // Raum hinter der Loggia gewinnt beim Flacherziehen Fläche zurück
    expect(run([toLoggia, set(a)]).p.rooms.find((x) => x.id === b.roomId)!.areaM2).toBeGreaterThan(L.rooms.find((x) => x.id === b.roomId)!.areaM2);
  });
  it('Seitenwand: Breite ändern, an der Raumseite entfällt die Seitenwand, nie schmaler als 1,50 m', () => {
    // schmaler: Seitenwand a nach innen – mindestens 1,50 m, eine neue Seitenwand entsteht
    const narrow = loggiaResize(L, b, 'a', 10)!;
    const minW = Math.max(LOGGIA_MIN_WIDTH_M, ...balconyWindows(L, b).map((f) => f.width + 2 * OPENING_PIER_M));
    expect(narrow.width).toBeGreaterThanOrEqual(minW - 1e-6);
    expect(narrow.width).toBeLessThan(b.width);
    const r1 = run([toLoggia, set(narrow)]);
    expect(r1.skipped).toBe(0);
    const nb = r1.p.balconies.find((x) => x.id === b.id)!;
    expect(loggiaSideWalls(r1.p, nb)).toBe(loggiaSideWalls(L, b) + 1);
    // die Fenstertür bleibt in der Loggia
    for (const f of balconyWindows(r1.p, nb)) expect(Math.abs(f.t - nb.t)).toBeLessThanOrEqual(nb.width / 2 - f.width / 2 + 1e-6);
    // ein Stück zurück: auf dem Raster; bis kurz vor die Raumseite: rastet bündig ein, die Seitenwand entfällt
    const mid1 = loggiaResize(r1.p, nb, 'a', -0.5)!;
    expect(mid1.width).toBeCloseTo(narrow.width + 0.5, 1);
    const s = balconyStretch(r1.p, nb)!;
    const back = loggiaResize(r1.p, nb, 'a', -(nb.t - nb.width / 2 - s[0]) + 0.1)!;
    expect(back.t - back.width / 2).toBeCloseTo(s[0], 2);
    const r2 = run([toLoggia, set(narrow), set(back)]);
    expect(r2.skipped).toBe(0);
    expect(loggiaSideWalls(r2.p, r2.p.balconies.find((x) => x.id === b.id)!)).toBe(loggiaSideWalls(L, b));
  });
  it('nur eingezogene Loggien', () => expect(loggiaResize(P, B0, 'back', 0.5)).toBeNull());
});

describe('Einziehen: Maße und Lage passen zum Raum, Restflächen bleiben möblierbar (Nutzer 13.12.)', () => {
  const cases = P.balconies.filter((b) => b.kind === 'balcony' && b.facadeWallId && balconyWindows(P, b).length > 0);
  it('es gibt Fälle', () => expect(cases.length).toBeGreaterThan(2));
  it('hinter der Loggia bleiben 2,40 m Raum; daneben an der Fassade nichts oder mindestens 2,50 m', () => {
    let n = 0;
    for (const b0 of cases) {
      const s = balconyStretch(P, b0);
      if (!s) continue;
      for (const c of loggiaSnaps(P, b0)) {
        n++;
        const w = P.walls.find((x) => x.id === b0.facadeWallId)!;
        const rd = loggiaRoomDepth(P, { ...b0, t: c.t, width: c.width });
        if (rd !== null) expect(rd + w.thickness - c.depth - w.thickness).toBeGreaterThanOrEqual(LOGGIA_ROOM_REST_M - 1e-6);
        for (const beside of [c.t - c.width / 2 - s[0], s[1] - c.t - c.width / 2]) expect(beside < 0.01 || beside >= LOGGIA_BESIDE_MIN_M - 1e-6).toBe(true);
        expect(c.width).toBeGreaterThanOrEqual(LOGGIA_MIN_WIDTH_M - 1e-6);
        // freie Lage beim Ziehen hält dieselben Regeln ein
        for (const t of [s[0], (s[0] + s[1]) / 2, s[1]]) {
          const f = snapLoggia(P, b0, t)!;
          for (const beside of [f.t - f.width / 2 - s[0], s[1] - f.t - f.width / 2]) expect(beside < 0.01 || beside >= LOGGIA_BESIDE_MIN_M - 1e-6).toBe(true);
        }
      }
    }
    expect(n).toBeGreaterThan(0);
  });
});

describe('Balkon und Loggia rasten am Fassadenraster ein (Nutzer 13.12.)', () => {
  it('snapSpanRaster legt die nähere Kante auf eine Rasterlinie; loggiaResize nimmt die Rasterkante', async () => {
    const { snapSpanRaster, snapToRaster } = await import('../src/planRaster.js');
    const r = { major: 3.75, minor: 1.25, origin: 0.4, lo: 0, hi: 30 };
    const t = snapSpanRaster(r, 5.1, 2.4);
    const lo = t - 1.2, hi = t + 1.2;
    expect(Math.min(Math.abs(lo - snapToRaster(r, lo)), Math.abs(hi - snapToRaster(r, hi)))).toBeLessThan(1e-6);
    const snap = loggiaSnaps(P, B0)[0]!;
    const L = run([{ op: 'balcony.set', id: B0.id, kind: 'loggia', t: snap.t, width: snap.width, depth: snap.depth }]).p;
    const b = L.balconies.find((x) => x.id === B0.id)!;
    const res = loggiaResize(L, b, 'b', -0.5, (x) => snapToRaster(r, x));
    expect(res).not.toBeNull();
    if (res && res.t + res.width / 2 < (balconyStretch(L, b)?.[1] ?? 0) - 0.2) expect(Math.abs(res.t + res.width / 2 - snapToRaster(r, res.t + res.width / 2))).toBeLessThan(0.002);
  });
});

describe('Teil-Loggia: in der Tiefe verschieben, halb Loggia halb Balkon (Nutzer 13.12.)', () => {
  it('nach außen verschoben bleibt die Freisitztiefe, der Einschnitt wird flacher und die Platte kragt aus; zurück wieder Loggia', async () => {
    const { loggiaShift, loggiaProject, LOGGIA_MIN_RECESS_M } = await import('../src/planBalcony.js');
    const snap = loggiaSnaps(P, B0)[0]!;
    const L = run([{ op: 'balcony.set', id: B0.id, kind: 'loggia', t: snap.t, width: snap.width, depth: snap.depth }]);
    const b = L.p.balconies.find((x) => x.id === B0.id)!;
    const total = b.depth;
    const sh = loggiaShift(L.p, b, -0.75)!;
    expect(sh).not.toBeNull();
    expect(sh.depth + sh.project).toBeCloseTo(total, 3);
    expect(sh.project).toBeGreaterThan(0.5);
    const T = run([{ op: 'balcony.set', id: B0.id, kind: 'loggia', t: snap.t, width: snap.width, depth: snap.depth }, { op: 'balcony.set', id: B0.id, kind: 'loggia', ...sh }]);
    const bt = T.p.balconies.find((x) => x.id === B0.id)!;
    expect(isRecess(bt)).toBe(true);
    expect(loggiaProject(bt)).toBeCloseTo(sh.project, 3);
    // Raum hinter der Loggia wird größer (flacherer Einschnitt), der Freisitz reicht vor die Fassade
    expect(loggiaRoomLoss(T.p, bt)).toBeLessThan(loggiaRoomLoss(L.p, b) - 0.5);
    const poly = balconyPolygon(T.p, bt)!;
    const span = Math.max(...poly.map((q) => Math.hypot(q.x - poly[0]!.x, q.y - poly[0]!.y)));
    expect(span).toBeGreaterThan(Math.hypot(bt.width, total) - 0.01);
    // zu flach: kein Einschnitt mehr
    expect(loggiaShift(L.p, b, -(total - LOGGIA_MIN_RECESS_M + 0.2))).toBeNull();
    // Vorderkante zurückziehen → reine Loggia
    const back = loggiaResize(T.p, bt, 'front', -5)!;
    expect(back.project).toBe(0);
    expect(back.depth).toBeGreaterThanOrEqual(1.25 - 1e-6);
  });
  it('Vorderkante einer reinen Loggia nach außen ziehen: Auskragung, zum Balkon und zurück ohne Reste', async () => {
    const { loggiaProject } = await import('../src/planBalcony.js');
    const snap = loggiaSnaps(P, B0)[0]!;
    const L = run([{ op: 'balcony.set', id: B0.id, kind: 'loggia', t: snap.t, width: snap.width, depth: snap.depth }]);
    const b = L.p.balconies.find((x) => x.id === B0.id)!;
    const r = loggiaResize(L.p, b, 'front', 1.0)!;
    expect(r.project).toBeCloseTo(1.0, 3);
    const ops: PlanOp[] = [{ op: 'balcony.set', id: B0.id, kind: 'loggia', t: snap.t, width: snap.width, depth: snap.depth }, { op: 'balcony.set', id: B0.id, kind: 'loggia', ...r }, { op: 'balcony.set', id: B0.id, kind: 'balcony' }];
    const B = run(ops).p.balconies.find((x) => x.id === B0.id)!;
    expect(B.kind).toBe('balcony');
    expect(loggiaProject(B)).toBe(0);
    expect(B.depth).toBeCloseTo(B0.depth, 3);
  });
});

describe('Einziehen bei flachem Raum: Teil-Loggia statt nichts (Nutzer 13.12., Leipziger Westflügel)', () => {
  it('jeder Vorschlag schneidet mindestens 0,50 m ein und ist zusammen mindestens 1,25 m tief; Auskragung nur, wenn der Raum zu flach ist', async () => {
    const { LOGGIA_MIN_DEPTH_M, LOGGIA_MIN_RECESS_M, LOGGIA_MAX_PROJECT_M } = await import('../src/planBalcony.js');
    let n = 0;
    for (const b0 of P.balconies.filter((b) => b.kind === 'balcony' && b.facadeWallId)) {
      for (const c of loggiaSnaps(P, b0)) {
        n++;
        expect(c.depth).toBeGreaterThanOrEqual(LOGGIA_MIN_RECESS_M - 1e-6);
        expect(c.depth + c.project).toBeGreaterThanOrEqual(LOGGIA_MIN_DEPTH_M - 1e-6);
        expect(c.project).toBeLessThanOrEqual(LOGGIA_MAX_PROJECT_M + 1e-6);
        if (c.depth >= LOGGIA_MIN_DEPTH_M - 1e-6) expect(c.project).toBe(0);
      }
    }
    expect(n).toBeGreaterThan(0);
  });
  it('mit Auskragung angewendet: Teil-Loggia, nicht übersprungen', () => {
    const snap = loggiaSnaps(P, B0)[0]!;
    const r = run([{ op: 'balcony.set', id: B0.id, kind: 'loggia', t: snap.t, width: snap.width, depth: 0.75, project: 0.75 }]);
    expect(r.skipped).toBe(0);
    const nb = r.p.balconies.find((x) => x.id === B0.id)!;
    expect(isRecess(nb)).toBe(true);
    expect(nb.depth).toBeCloseTo(0.75, 3);
    expect(nb.project).toBeCloseTo(0.75, 3);
  });
});

describe('Schräge Loggia: Eckpunkte ziehen (Nutzer 13.12.)', () => {
  const snap = loggiaSnaps(P, B0)[0]!;
  const L = run([{ op: 'balcony.set', id: B0.id, kind: 'loggia', t: snap.t, width: snap.width, depth: snap.depth }]);
  const b = L.p.balconies.find((x) => x.id === B0.id)!;

  it('hintere Ecke tiefer und seitlich: schräg, Fläche und Freisitz folgen, zurück rechtwinklig', async () => {
    const { loggiaCorner, loggiaFloorArea, isSkewed } = await import('../src/planBalcony.js');
    const c = loggiaCorner(L.p, b, 'b', -0.5, 0.5)!;
    expect(c).not.toBeNull();
    expect(c.skew).toEqual([0, 0, -0.5, 0.5]);
    const S = run([{ op: 'balcony.set', id: B0.id, kind: 'loggia', t: snap.t, width: snap.width, depth: snap.depth }, { op: 'balcony.set', id: B0.id, kind: 'loggia', ...c }]);
    expect(S.skipped).toBe(0);
    const sb = S.p.balconies.find((x) => x.id === B0.id)!;
    expect(isSkewed(sb)).toBe(true);
    // Trapez: Breite oben w, unten w − 0,5; Tiefe links d, rechts d + 0,5
    const fl = loggiaFloorArea(sb);
    expect(fl).not.toBeCloseTo(snap.width * snap.depth, 2);
    expect(area(balconyPolygon(S.p, sb)!)).toBeCloseTo(fl, 2);
    // Freisitz der Wohnung = schräger Umriss
    const u = unitOf(S.v, mid(balconyPolygon(S.p, sb)!));
    expect(u.freisitze!.some((f) => Math.abs(area(f.polygon) - fl) < 0.05)).toBe(true);
    // zurückziehen rastet rechtwinklig ein
    const back = loggiaCorner(S.p, sb, 'b', 0.45, -0.45)!;
    expect(back.skew).toBeNull();
    const R = run([{ op: 'balcony.set', id: B0.id, kind: 'loggia', t: snap.t, width: snap.width, depth: snap.depth }, { op: 'balcony.set', id: B0.id, kind: 'loggia', ...c }, { op: 'balcony.set', id: B0.id, kind: 'loggia', ...back }]);
    expect(isSkewed(R.p.balconies.find((x) => x.id === B0.id)!)).toBe(false);
  });
  it('nicht konvex, zu flach oder Rückwand zu schmal: abgelehnt', async () => {
    const { loggiaCorner } = await import('../src/planBalcony.js');
    expect(loggiaCorner(L.p, b, 'a', 0, -(b.depth - 0.3))).toBeNull();
    expect(loggiaCorner(L.p, b, 'a', b.width - 0.5, 0)).toBeNull();
  });
  it('Seite und Rückwand ziehen behält die Schräge', async () => {
    const { loggiaCorner, loggiaResize } = await import('../src/planBalcony.js');
    const c = loggiaCorner(L.p, b, 'a', 0, 0.5)!;
    const S = run([{ op: 'balcony.set', id: B0.id, kind: 'loggia', t: snap.t, width: snap.width, depth: snap.depth }, { op: 'balcony.set', id: B0.id, kind: 'loggia', ...c }]);
    const sb = S.p.balconies.find((x) => x.id === B0.id)!;
    const r = loggiaResize(S.p, sb, 'back', 0.25)!;
    expect(r).not.toBeNull();
    const T = run([{ op: 'balcony.set', id: B0.id, kind: 'loggia', t: snap.t, width: snap.width, depth: snap.depth }, { op: 'balcony.set', id: B0.id, kind: 'loggia', ...c }, { op: 'balcony.set', id: B0.id, kind: 'loggia', ...r }]);
    expect(T.skipped).toBe(0);
    expect(T.p.balconies.find((x) => x.id === B0.id)!.skew).toEqual([0, 0.5, 0, 0]);
  });
  it('rastet genau auf der Fläche einer schrägen Wand ein, auch neben dem Raster (Nutzer 14.12.)', async () => {
    const { loggiaCorner, loggiaQuad, wallOutside } = await import('../src/planBalcony.js');
    const w = L.p.walls.find((x) => x.id === b.facadeWallId)!;
    const len = Math.hypot(w.b[0] - w.a[0], w.b[1] - w.a[1]), ex = (w.b[0] - w.a[0]) / len, ey = (w.b[1] - w.a[1]) / len;
    const out = wallOutside(L.p, w), face = (out * w.thickness) / 2;
    const M = (t: number, d: number): [number, number] => { const o = face - out * d; return [w.a[0] + ex * t - ey * o, w.a[1] + ey * t + ex * o]; };
    // Ecke b an der Trennwand zum Nachbarraum; diese Wand (Fläche ab der vorderen Ecke) 7° schräg in den Nachbarraum geneigt,
    // 12 cm stark, wie an einer schiefen Ecke
    const t1 = b.t + b.width / 2, tan = Math.tan((7 * Math.PI) / 180), T = 0.12;
    const fx = (d: number) => t1 + tan * d;
    // Fläche zur Loggia hin um den Unterschied zur Außenwand vorgerückt (Seitenwand nie nur so dick wie die Innenwand, Nutzer 14.12.):
    // die Wand steht so, dass die eingerastete Ecke auf fx liegt
    const kx = (T / 2 + (w.thickness - T)) / Math.cos((7 * Math.PI) / 180);
    const part = { ...L.p, walls: [...L.p.walls, { ...w, id: 'schraeg', kind: 'innen', thickness: T, a: M(fx(0.4) + kx, 0.4), b: M(fx(b.depth + 1) + kx, b.depth + 1) }] } as FpModel;
    // Ecke b an die Wand gezogen, knapp daneben losgelassen
    // (in der Tiefe der Loggia: weiter hinten läge die Ecke in der eingeschlossenen Innenwand zum Nachbarraum)
    const D = b.depth;
    const c = loggiaCorner(part, b, 'b', fx(D) - t1 - 0.07, 0)!;
    expect(c).not.toBeNull();
    const q = loggiaQuad({ ...b, ...c, skew: c.skew ?? undefined })[2]!;
    // Ecke liegt auf der Wandfläche (über die Raumseite an der Fassade hinaus), nicht auf dem 6,25-cm-Raster
    expect(q[0]).toBeGreaterThan(t1 + 0.2);
    expect(Math.abs(q[0] - fx(q[1]))).toBeLessThan(0.003);
    expect(q[1]).toBeCloseTo(D, 1);
    // die Gegenfläche (in der Wand) ist gesperrt
    expect(loggiaCorner(part, b, 'b', fx(D) - t1 + 2 * kx + 0.05, 0)?.skew?.[2] ?? 0).toBeLessThan(fx(D) - t1 + 0.01);
  });
});

describe('Seitenwand der Loggia nie nur Innenwandstärke (Nutzer 14.12.)', () => {
  it('bündig an einer Innenwand: eigene Seitenwand in Außenwandstärke, die die Innenwand einschließt', async () => {
    const { roomStretch, loggiaSides, loggiaSideLoss } = await import('../src/planBalcony.js');
    const { wallJoints } = await import('../src/planOpening.js');
    const w = P.walls.find((x) => x.id === B0.facadeWallId)!;
    const rs = roomStretch(P, B0)!;
    const inner = wallJoints(P, w.id).find((j) => Math.abs(j.lo - rs[1]) < 0.02)!;
    expect(inner.hi - inner.lo).toBeLessThan(w.thickness - 0.05);
    const snap = loggiaSnaps(P, B0)[0]!;
    const L = run([{ op: 'balcony.set', id: B0.id, kind: 'loggia', t: snap.t, width: snap.width, depth: snap.depth }]);
    expect(L.skipped).toBe(0);
    const b = L.p.balconies.find((x) => x.id === B0.id)!;
    const t1 = b.t + b.width / 2;
    expect(loggiaSides(L.p, b)[1]).toBe(true);
    // Seitenwand (Außenwandstärke ab der Loggiakante) endet an der Außenfläche der Innenwand: zusammen genau eine Außenwand
    expect(t1 + w.thickness).toBeCloseTo(inner.hi, 2);
    expect(loggiaSideLoss(L.p, b)[1]).toBeCloseTo(w.thickness - (inner.hi - inner.lo), 2);
    // eine ältere Bearbeitung, die bis an die Innenwand reichte, rückt beim Nachrechnen vor die eigene Seitenwand
    const old = run([{ op: 'balcony.set', id: B0.id, kind: 'loggia', t: (rs[0] + rs[1]) / 2, width: rs[1] - rs[0], depth: snap.depth }]);
    expect(old.skipped).toBe(0);
    const ob = old.p.balconies.find((x) => x.id === B0.id)!;
    expect(ob.t + ob.width / 2).toBeCloseTo(t1, 2);
  });
});
