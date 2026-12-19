// Zuverlässigkeit des Editors (Nutzer 18.12.2026: „In vielen Fällen lassen sich Wände oder Raumecken nicht zuverlässig verschieben.
// Auch neue Wände lassen sich nicht zuverlässig zeichnen und rasten nicht immer ein.“): je Testgrundriss jede Raumecke, jede
// Innenwand und je Raum eine Wand quer hindurch – wie die Oberfläche (PlanSheet.svelte) sie erzeugt – und gezählt, was abgelehnt wird.
// Bericht: SWEEP=1 npx vitest run src/lib/workspace/editSweep.test.ts

import { describe, expect, it } from 'vitest';
import { faceAt, graphAndFaces } from '@plotra/planedit/planGraph/faces';
import { applyPlanOps, checkPlanEdit, dtoRoomOf, furnitureBack, furnitureRect, type PlanOp } from './planEdit';
import { clampWindowT, wallJoints, wallStretch, windowPartner } from './planOpening';
import { wallRaster } from '@plotra/planedit/planRaster';
import { isRecess } from '@plotra/planedit/planBalcony';
import { rasterSpecFor, snapWindowDrag } from './facadeRaster';
import { cornerEnd, lastReason, orthoNodeOps, snapNodeDrag } from './planDrawBind';
import { clampDoorDrag, doorDragOp, snapFurnitureDrag, snapGeometry, snapOpeningDrag, snapWallDrag } from './planSnapBind';
import { DrawMode, type DrawEnv } from './planDrawMode.svelte';
import { DEFAULT_SNAP } from './planSnapSettings';
import { graphCapable } from './planGraphOps';
import { isEditableWall, toLocal, wallChain } from './planWall';
import type { SnapKind } from './planSnap';
import { fixture } from './__fixtures__/fixture';
import { fpWallPoint, type FpModel, type FpVariant } from './floorPlanDto';

const ALL = ['planModel-staging-848a', 'planModel-zeile-neustadt', 'planModel-zeile-haus2', 'planModel-cotta', 'planModel-laubengang', 'planModel-neustadt-stichflur', 'planModel-hochhaus-punkthaus', 'planModel-hochhaus-kochnische', 'planModel-g3-block2-ecke-84grad', 'planModel-g3-block3-gebaeudefuge', 'planModel-alt-diele', 'planModel-stufe3'];
// Regelfall: sechs verschiedene Grundrisse (gerade, Kern an der Fassade, Stichflur, 84°-Ecke, schiefe Stufe 3); SWEEP_ALL=1 alle
const FIX = process.env.SWEEP_ALL ? ALL : ['planModel-staging-848a', 'planModel-zeile-haus2', 'planModel-cotta', 'planModel-neustadt-stichflur', 'planModel-g3-block2-ecke-84grad', 'planModel-stufe3'];
const SNAP = { kinds: new Set<SnapKind>(DEFAULT_SNAP.kinds), scale: Number(process.env.SWEEP_SCALE ?? 0.02) };
const tally = (m: Record<string, number>, k: string) => (m[k] = (m[k] ?? 0) + 1);

interface Stat { total: number; ok: number; why: Record<string, number>; ex: string[] }
const st = (): Stat => ({ total: 0, ok: 0, why: {}, ex: [] });
const report: Record<string, { corners: Stat; walls: Stat; draw: Stat }> = {};

/** Raumecke ziehen wie PlanSheet (roomHandles → nodeGrab → orthoNodeOps bzw. node.move) */
function cornerTry(v: FpVariant, part: FpModel, p: readonly number[], d: [number, number], s: Stat, where: string): void {
  const best = cornerEnd(part, p);
  s.total++;
  if (!best) { tally(s.why, 'kein Wandende'); s.ex.push(`${where} kein Wandende an ${p.map((x) => x.toFixed(3))}`); return; }
  if (!best.end.movable) { tally(s.why, 'fest'); return; }
  const geom = snapGeometry(part, v.units, { walls: new Set([best.wallId]) });
  const q: [number, number] = [best.end.p[0] + d[0], best.end.p[1] + d[1]];
  const r = snapNodeDrag({ geom, end: best.end, wallId: best.wallId }, q, SNAP);
  const ortho = orthoNodeOps(part, best.wallId, best.end, r.to);
  const ops: PlanOp[] = ortho?.length ? ortho : r.op ? [r.op] : [];
  if (!ops.length) { tally(s.why, 'keine Bewegung'); s.ex.push(`${where} keine Bewegung (Fang ${r.snap.kind})`); return; }
  const res = applyPlanOps(v, ops);
  if (res.skipped) {
    const k = lastReason(ops.at(-1)!, part, v);
    tally(s.why, k);
    s.ex.push(`${where} ${k} ${JSON.stringify(ops)}`);
    return;
  }
  s.ok++;
}

for (const name of FIX) {
  describe(name, () => {
    const v = fixture(name);
    const rep = (report[name] = { corners: st(), walls: st(), draw: st() });
    it('Ecken, Wände, Zeichnen', { timeout: 180_000 }, () => {
      for (const part of (applyPlanOps(v, []).parts ?? []) as FpModel[]) {
        if (!graphCapable(part, v.units)) { tally(rep.corners.why, 'locked (Teilstück)'); continue; }
        const { faces } = graphAndFaces(part.walls as never);
        const geomAll = snapGeometry(part, v.units);
        for (const room of part.rooms.filter((r) => r.unitId)) {
          const f = faceAt(faces, room.at as never);
          if (!f) { tally(rep.corners.why, 'Raum ohne Fläche'); continue; }
          // Ecken: 30 cm in beide Achsrichtungen; zuverlässig, wenn mind. eine Richtung geht
          for (const p of f.axis) {
            const s0 = st();
            for (const d of [[0.3, 0], [-0.3, 0], [0, 0.3], [0, -0.3]] as [number, number][]) cornerTry(v, part, p as number[], d, s0, room.id);
            rep.corners.total++;
            if (s0.ok) rep.corners.ok++;
            else {
              const k = Object.entries(s0.why).sort((a, b) => b[1] - a[1])[0]?.[0] ?? '?';
              tally(rep.corners.why, k);
              if (k !== 'fest' && rep.corners.ex.length < 12 && s0.ex[0]) rep.corners.ex.push(s0.ex[0]);
            }
          }
          // Quer zeichnen: von Wand zu Wand durch den Schildpunkt, waagrecht und senkrecht (zwei Klicks mit Fang)
          const hit = dtoRoomOf(v, part, room.id);
          if (!hit) continue;
          const L = hit.room.polygon.map((q) => toLocal(part.frame, q));
          // Richtung der längsten Raumkante und rechtwinklig dazu, durch den Schildpunkt bis an die Raumkanten (4 cm davor)
          let u: [number, number] = [1, 0], bl = 0;
          for (let i = 0; i < L.length; i++) {
            const A = L[i]!, B = L[(i + 1) % L.length]!, l = Math.hypot(B[0] - A[0], B[1] - A[1]);
            if (l > bl) { bl = l; u = [(B[0] - A[0]) / l, (B[1] - A[1]) / l]; }
          }
          const c: [number, number] = [room.at[0], room.at[1]];
          const span = (d: [number, number]): [number, number][] | null => {
            const ts: number[] = [];
            for (let i = 0; i < L.length; i++) {
              const A = L[i]!, B = L[(i + 1) % L.length]!, e: [number, number] = [B[0] - A[0], B[1] - A[1]];
              const den = d[0] * e[1] - d[1] * e[0];
              if (Math.abs(den) < 1e-9) continue;
              const t = ((A[0] - c[0]) * e[1] - (A[1] - c[1]) * e[0]) / den, r = ((A[0] - c[0]) * d[1] - (A[1] - c[1]) * d[0]) / den;
              if (r >= 0 && r <= 1) ts.push(t);
            }
            const lo = Math.max(...ts.filter((t) => t < 0)), hi = Math.min(...ts.filter((t) => t > 0));
            if (!Number.isFinite(lo) || !Number.isFinite(hi)) return null;
            return [[c[0] + d[0] * (lo + 0.04), c[1] + d[1] * (lo + 0.04)], [c[0] + d[0] * (hi - 0.04), c[1] + d[1] * (hi - 0.04)]];
          };
          const env: DrawEnv = { blockIndex: 0, part, base: v, ops: [], geom: geomAll, view: { a: 1, b: 0, c: 0, d: 1 }, idOf: (k) => `sw${k}` };
          const lines = [span(u), span([-u[1], u[0]])].filter((x): x is [number, number][] => !!x);
          for (const [a, b] of lines) {
            if (Math.hypot(b![0] - a![0], b![1] - a![1]) < 1.2) continue;
            const dm = new DrawMode();
            dm.setTool('wall');
            dm.door = false;
            rep.draw.total++;
            dm.click(env, a!, SNAP);
            const first = dm.state?.pts[0];
            dm.pointer(env, b!, SNAP);
            const why = dm.reason;
            const second = dm.state?.pts.at(-1);
            const c = dm.click(env, b!, SNAP) ?? dm.enter();
            if (c && c.ops.length && applyPlanOps(v, c.ops).skipped === 0) { rep.draw.ok++; continue; }
            const k = why ?? (c ? 'übersprungen' : 'kein Zug');
            tally(rep.draw.why, k);
            if (rep.draw.ex.length < 12) rep.draw.ex.push(`${room.id} ${k} a=${a!.map((x) => x.toFixed(2))}→${first?.map((x) => x.toFixed(3))} b=${b!.map((x) => x.toFixed(2))}→${second?.map((x) => x.toFixed(3))} Fang ${dm.snap?.kind}`);
          }
        }
        // Wände: jede bearbeitbare Wand 30 cm in beide Richtungen
        for (const w of part.walls) {
          if (!isEditableWall(w) || w.kind === 'virtuell') continue;
          const chain = wallChain(part, w.id);
          rep.walls.total++;
          if (!chain) { tally(rep.walls.why, 'keine Kette'); continue; }
          const geom = snapGeometry(part, v.units, { walls: new Set([w.id]) });
          const p0: [number, number] = [(w.a[0] + w.b[0]) / 2, (w.a[1] + w.b[1]) / 2];
          let ok = false;
          const whys: string[] = [];
          for (const s of [0.3, -0.3]) {
            const r = snapWallDrag({ part, chain, geom, p0 }, [p0[0] + chain.n[0] * s, p0[1] + chain.n[1] * s], SNAP);
            if (Math.abs(r.delta) < 1e-6) { whys.push('Bereich 0'); continue; }
            const op: PlanOp = { op: 'wall.move', id: w.id, delta: r.delta, ...(chain.line ? { line: true } : {}) };
            if (applyPlanOps(v, [op]).skipped) whys.push(lastReason(op, part, v));
            else ok = true;
          }
          if (ok) rep.walls.ok++;
          else { tally(rep.walls.why, whys[0] ?? '?'); if (rep.walls.ex.length < 12) rep.walls.ex.push(`${w.id} (${w.kind}) ${whys.join('/')}`); }
        }
      }
      expect(rep.corners.total + rep.walls.total).toBeGreaterThan(0);
      // Stand 18.12.2026: jede Ecke außer den festen Gebäudeecken zieht, jede Wand zieht, jede Wand quer durch einen Raum lässt sich
      // zeichnen (je höchstens ein Ausreißer, Ablehnungen der Prüfung an Kern und Treppe)
      const fixed = rep.corners.why['fest'] ?? 0;
      expect(rep.corners.ok, `Ecken ${JSON.stringify(rep.corners.why)}\n${rep.corners.ex.join('\n')}`).toBeGreaterThanOrEqual(rep.corners.total - fixed - 1);
      expect(rep.walls.ok, `Wände ${JSON.stringify(rep.walls.why)}\n${rep.walls.ex.join('\n')}`).toBeGreaterThanOrEqual(rep.walls.total - 2);
      expect(rep.draw.ok, `Zeichnen ${JSON.stringify(rep.draw.why)}\n${rep.draw.ex.join('\n')}`).toBeGreaterThanOrEqual(rep.draw.total - 1);
    });
  });
}

describe('Bericht', () => {
  it('ausgeben', () => {
    if (!process.env.SWEEP) return;
    for (const [n, r] of Object.entries(report)) {
      const f = (s: Stat) => `${s.ok}/${s.total} ${JSON.stringify(s.why)}`;
      console.log(`\n== ${n}\n Ecken ${f(r.corners)}\n Wände ${f(r.walls)}\n Zeichnen ${f(r.draw)}\n  ${[...r.corners.ex, ...r.walls.ex, ...r.draw.ex].join('\n  ')}`);
    }
  });
});

// Öffnungen (Nutzer 19.12.2026: „Öffnungen (Türen, Fenster) verschieben ebenso überprüfen“): jede Tür und jedes Fenster wie
// PlanSheet (editMove: Fenster auf dem Fassadenraster, Türen mit Fang + clampDoorT) um ±0,3 m und ±1 m längs der Wand gezogen.
// Gezählt: rührt sich nicht, neue Befunde der Prüfung (TUER-*, FENSTER-*), Öffnung in einer anstoßenden Wand bzw. in einem anderen Raum.
const OPEN_DELTAS = [0.3, -0.3, 1, -1];
// anstoßende Wand zwischen den Wandenden in der Öffnung (an den Enden gilt der Pfeiler ab Achsende, wie im Generator)
const inJointOf = (part: FpModel, wallId: string, t: number, width: number): boolean => {
  const w = part.walls.find((x) => x.id === wallId)!, len = Math.hypot(w.b[0] - w.a[0], w.b[1] - w.a[1]);
  return wallJoints(part, wallId).some((j) => j.lo > 0.01 && j.hi < len - 0.01 && t + width / 2 > j.lo + 0.005 && t - width / 2 < j.hi - 0.005);
};
const reportOpen: Record<string, { doors: Stat; windows: Stat }> = {};
for (const name of FIX) {
  describe(`${name} Öffnungen`, () => {
    const v = fixture(name);
    const rep = (reportOpen[name] = { doors: st(), windows: st() });
    it('Türen und Fenster ziehen', { timeout: 180_000 }, () => {
      const base = applyPlanOps(v, []);
      const codesOf = (ops: PlanOp[], id: string): string[] => checkPlanEdit(applyPlanOps(v, ops), ops).filter((i) => i.id === id).map((i) => i.code);
      for (const part of (base.parts ?? []) as FpModel[]) {
        const geom = snapGeometry(part, v.units);
        const inJoint = (wallId: string, t: number, width: number): boolean => inJointOf(part, wallId, t, width);
        for (const d of part.doors) {
          if (d.kind === 'freisitz') continue;
          const w = part.walls.find((x) => x.id === d.wallId);
          if (!w) continue;
          const st0 = wallStretch(part, d.wallId, d.t);
          rep.doors.total++;
          const whys: string[] = [];
          let ok = 0;
          // längs der Wand ±0,3/±1 m, dazu ±2,5 m (über anstoßende Wände hinaus bzw. um die Ecke, Nutzer 19.12.2026)
          for (const dt of [...OPEN_DELTAS, 2.5, -2.5]) {
            const tRaw = d.t + dt;
            let op: PlanOp;
            if (w.kind === 'aussen') {
              const wr = wallRaster(part, w.id, rasterSpecFor(undefined, 0, part, w.id));
              const want = wr ? wr.origin + Math.round((tRaw - wr.origin) / wr.minor) * wr.minor : tRaw;
              op = { op: 'door.move', id: d.id, t: clampDoorDrag(part, d, Math.round(want * 1000) / 1000) };
            } else {
              const len = Math.hypot(w.b[0] - w.a[0], w.b[1] - w.a[1]);
              const q = fpWallPoint(w, tRaw, 0) as [number, number];
              // über das Wandende hinaus: um die Ecke (Zeiger 0,6 m quer zur Wand neben dem Ende)
              if (tRaw < 0 || tRaw > len) { const e = fpWallPoint(w, Math.max(0, Math.min(len, tRaw)), Math.abs(dt) > 2 ? 0.6 : -0.6); q[0] = e[0]; q[1] = e[1]; }
              op = doorDragOp(part, d, geom, q, tRaw, SNAP).op;
            }
            if (op.op === 'door.move' && Math.abs(op.t - d.t) < 0.0005) { whys.push('steht'); continue; }
            const ops: PlanOp[] = [op];
            const res = applyPlanOps(v, ops);
            if (res.skipped) { whys.push(`abgelehnt ${op.op}`); continue; }
            const nd = res.parts!.flatMap((p) => p.doors).find((x) => x.id === d.id)!;
            const np = res.parts!.find((p) => p.doors.includes(nd))!;
            if (inJointOf(np, nd.wallId, nd.t, nd.width)) { whys.push('in Querwand'); continue; }
            if (op.op === 'door.move' && st0 && (op.t < st0[0] || op.t > st0[1])) { whys.push('anderer Raum'); continue; }
            if (op.op === 'door.rehost') rep.doors.why['umgesetzt'] = (rep.doors.why['umgesetzt'] ?? 0) + 1;
            // Zugang (RAUM-ZUGANG/-DURCHGANG) darf sich beim Umsetzen ändern: das meldet die Prüfung als Hinweis
            const before = new Set(codesOf([], d.id));
            const neu = codesOf(ops, d.id).filter((c) => !before.has(c));
            if (neu.length) { whys.push(neu.join('+')); continue; }
            ok++;
          }
          const bad = whys.filter((x) => x !== 'steht');
          let lo = 0, hi = Math.hypot(w.b[0] - w.a[0], w.b[1] - w.a[1]);
          const len = hi;
          for (const j of wallJoints(part, d.wallId)) {
            if (j.lo <= 0.01 || j.hi >= len - 0.01) continue;
            if (j.at <= d.t) lo = Math.max(lo, j.hi); else hi = Math.min(hi, j.lo);
          }
          if (!ok && !bad.length && hi - lo - d.width < 0.25) { tally(rep.doors.why, 'füllt Abschnitt'); continue; }
          if (ok && !bad.length) rep.doors.ok++;
          else { const k = bad[0] ?? 'steht'; tally(rep.doors.why, k); if (rep.doors.ex.length < 12) rep.doors.ex.push(`${d.id} (${d.kind}, ${w.kind}) t=${d.t.toFixed(3)} ${whys.join('/')}`); }
        }
        for (const f of part.windows) {
          rep.windows.total++;
          const partner = windowPartner(part, f);
          const inLoggia = part.balconies.some((b) => isRecess(b) && b.facadeWallId === f.wallId && Math.abs(b.t - f.t) <= b.width / 2);
          const whys: string[] = [];
          let ok = 0;
          for (const dt of OPEN_DELTAS) {
            const tRaw = f.t + dt;
            let t: number | null;
            if (inLoggia) {
              const r = snapOpeningDrag({ part, wallId: f.wallId, width: f.width, geom, t0: f.t, exclude: new Set(partner ? [f.id, partner.id] : [f.id]) }, tRaw, SNAP);
              t = clampWindowT(part, f, r.t);
            } else t = snapWindowDrag(part, f, tRaw, rasterSpecFor(undefined, 0, part, f.wallId));
            if (t === null || Math.abs(t - f.t) < 0.0005) { whys.push(t === null ? 'null' : 'steht'); continue; }
            const ops: PlanOp[] = [{ op: 'window.move', id: f.id, t }];
            if (applyPlanOps(v, ops).skipped) { whys.push('abgelehnt'); continue; }
            if (inJoint(f.wallId, t, f.width)) { whys.push('in Querwand'); continue; }
            const before = new Set(codesOf([], f.id));
            const neu = codesOf(ops, f.id).filter((c) => !before.has(c));
            if (neu.length) { whys.push(neu.join('+')); continue; }
            ok++;
          }
          const bad = whys.filter((x) => x !== 'steht' && x !== 'null');
          if (ok && !bad.length) rep.windows.ok++;
          else { const k = bad[0] ?? whys[0] ?? '?'; tally(rep.windows.why, k); if (rep.windows.ex.length < 12) rep.windows.ex.push(`${f.id} t=${f.t.toFixed(3)} w=${f.width} ${whys.join('/')}`); }
        }
      }
      if (process.env.SWEEP) console.log(name, JSON.stringify({ doors: { ...rep.doors, ex: undefined }, windows: { ...rep.windows, ex: undefined } }), '\n' + [...rep.doors.ex, ...rep.windows.ex].join('\n'));
      expect(rep.doors.total + rep.windows.total).toBeGreaterThan(0);
      // Stand 19.12.2026: keine Öffnung endet in einer Querwand, in einem anderen Raum oder mit neuem Befund; fest stehen nur Türen, die
      // ihren Wandabschnitt ausfüllen, und Fenster ohne andere Rasterlage (Balkontür im Balkon, Fenster breiter als der Balkon)
      const wrong = (m: Record<string, number>) => Object.keys(m).filter((k) => k !== 'steht' && k !== 'null' && k !== 'füllt Abschnitt' && k !== 'umgesetzt');
      expect(wrong(rep.doors.why), `Türen ${JSON.stringify(rep.doors.why)}\n${rep.doors.ex.join('\n')}`).toEqual([]);
      expect(wrong(rep.windows.why), `Fenster ${JSON.stringify(rep.windows.why)}\n${rep.windows.ex.join('\n')}`).toEqual([]);
      expect(rep.doors.ok, `Türen ${JSON.stringify(rep.doors.why)}\n${rep.doors.ex.join('\n')}`).toBe(rep.doors.total - (rep.doors.why['füllt Abschnitt'] ?? 0));
      // über Wände hinaus bzw. um die Ecke: in jedem Plan setzen Türen um
      expect(rep.doors.why['umgesetzt'] ?? 0, 'keine Tür über eine Wand hinweg umgesetzt').toBeGreaterThan(0);
    });
  });
}

// Möbel (Nutzer 19.12.2026: „Möbel verschieben ebenso überprüfen“): jedes Hauptmöbel wie PlanSheet (editMove: snapFurnitureDrag mit
// der zuletzt gezeigten Lage als Ausgang) in Zeigerschritten von 5 cm 0,3 m bzw. 1 m nach links, rechts, oben und unten gezogen.
// Gezählt: rührt sich in keiner Richtung, abgelehnt, steht danach außerhalb der Räume (MOEBEL-AUSSERHALB), bleibt weit hinter dem Zeiger.
const reportFurn: Record<string, Stat & { lag: number }> = {};
for (const name of FIX) {
  describe(`${name} Möbel`, () => {
    const v = fixture(name);
    const rep = (reportFurn[name] = { ...st(), lag: 0 });
    it('Möbel ziehen', { timeout: 180_000 }, () => {
      const base = applyPlanOps(v, []);
      const rooms = v.units.flatMap((u) => u.rooms.map((r) => r.polygon));
      for (const part of (base.parts ?? []) as FpModel[]) {
        const geom = snapGeometry(part, v.units);
        for (const f of part.furniture) {
          if (f.group !== undefined && f.group !== f.id) continue;
          const back0 = furnitureBack(part, f);
          if (!back0) continue;
          rep.total++;
          const whys: string[] = [];
          let moved = 0;
          const mid = (p: FpModel, id: string): [number, number] => { const r = furnitureRect(p, p.furniture.find((x) => x.id === id)!)!; return [(r[0]![0] + r[2]![0]) / 2, (r[0]![1] + r[2]![1]) / 2]; };
          const c00 = mid(part, f.id);
          // stand es schon vorher außerhalb der Räume (Generator), zählt das nicht gegen das Ziehen
          const same: PlanOp = { op: 'furniture.move', id: f.id, t: f.t, offset: f.offset, rotation: f.rotation, refWallId: f.refWallId };
          const outBefore = checkPlanEdit(applyPlanOps(v, [same]), [same]).some((i) => i.id === f.id && i.code === 'MOEBEL-AUSSERHALB');
          for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]] as [number, number][]) {
            for (const dist of [0.3, 1]) {
              let op: PlanOp | null = null;
              const n = Math.round(dist / 0.05);
              let along = 0;
              for (let k = 1; k <= n; k++) {
                const cur = op?.op === 'furniture.move' ? { ...f, t: op.t, offset: op.offset, rotation: op.rotation, refWallId: op.refWallId ?? f.refWallId } : f;
                const ptr: [number, number] = [back0[0] + dx * 0.05 * k, back0[1] + dy * 0.05 * k];
                const r = snapFurnitureDrag({ part, f, geom, rooms, back0 }, cur, ptr, f.rotation, SNAP);
                op = { op: 'furniture.move', id: f.id, t: r.pl.t, offset: r.pl.offset, rotation: r.pl.rotation, refWallId: r.pl.refWallId };
                // Rücksprung: die Mitte weicht mehr als 0,2 m gegen die Zugrichtung zurück (kleiner: Fang vor dem Zeiger löst sich, Möbel
                // dreht von der Querwand zurück an seine Wand)
                const c = mid({ ...part, furniture: part.furniture.map((x) => (x.id === f.id ? { ...x, t: r.pl.t, offset: r.pl.offset, rotation: r.pl.rotation, refWallId: r.pl.refWallId } : x)) }, f.id);
                const a = (c[0] - c00[0]) * dx + (c[1] - c00[1]) * dy;
                if (a < along - 0.2 && !whys.includes('Rücksprung')) whys.push('Rücksprung');
                along = Math.max(along, a);
              }
              if (!op || op.op !== 'furniture.move') continue;
              const res = applyPlanOps(v, [op]);
              if (res.skipped) { whys.push('abgelehnt'); continue; }
              const np = res.parts!.find((p) => p.furniture.some((x) => x.id === f.id))!;
              const c = mid(np, f.id);
              const got = Math.hypot(c[0] - c00[0], c[1] - c00[1]);
              const codes = checkPlanEdit(res, [op]).filter((i) => i.id === f.id).map((i) => i.code);
              if (codes.includes('MOEBEL-AUSSERHALB') && !outBefore) { whys.push('außerhalb'); continue; }
              if (got >= 0.1) moved++;
              if (dist === 1 && got > 0.05 && got < 0.5) rep.lag++;
            }
          }
          const bad = whys.filter((x) => x !== 'steht');
          if (moved && !bad.length) rep.ok++;
          else { const k = bad[0] ?? 'steht'; tally(rep.why, k); if (rep.ex.length < 14) rep.ex.push(`${f.id} ${f.type} ${f.w}x${f.d} room=${f.roomId} ${moved ? '' : 'steht '}${whys.join('/')}`); }
        }
      }
      // Stand 19.12.2026: jedes Möbel bewegt sich, keines springt gegen die Zugrichtung zurück oder landet außerhalb der Räume
      if (!process.env.SWEEP) expect(rep.ok, `Möbel ${JSON.stringify(rep.why)}\n${rep.ex.join('\n')}`).toBe(rep.total);
      if (process.env.SWEEP) console.log(name, 'Möbel', JSON.stringify({ total: rep.total, ok: rep.ok, why: rep.why, lag: rep.lag }), '\n' + rep.ex.join('\n'));
      expect(rep.total).toBeGreaterThan(0);
    });
  });
}
