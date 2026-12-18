// Zuverlässigkeit des Editors (Nutzer 18.12.2026: „In vielen Fällen lassen sich Wände oder Raumecken nicht zuverlässig verschieben.
// Auch neue Wände lassen sich nicht zuverlässig zeichnen und rasten nicht immer ein.“): je Testgrundriss jede Raumecke, jede
// Innenwand und je Raum eine Wand quer hindurch – wie die Oberfläche (PlanSheet.svelte) sie erzeugt – und gezählt, was abgelehnt wird.
// Bericht: SWEEP=1 npx vitest run src/lib/workspace/editSweep.test.ts

import { describe, expect, it } from 'vitest';
import { faceAt, graphAndFaces } from '@plotra/planedit/planGraph/faces';
import { applyPlanOps, dtoRoomOf, type PlanOp } from './planEdit';
import { cornerEnd, lastReason, orthoNodeOps, snapNodeDrag } from './planDrawBind';
import { snapGeometry, snapWallDrag } from './planSnapBind';
import { DrawMode, type DrawEnv } from './planDrawMode.svelte';
import { DEFAULT_SNAP } from './planSnapSettings';
import { graphCapable } from './planGraphOps';
import { isEditableWall, toLocal, wallChain } from './planWall';
import type { SnapKind } from './planSnap';
import { fixture } from './__fixtures__/fixture';
import type { FpModel, FpVariant } from './floorPlanDto';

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
