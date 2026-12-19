// Messung (Nutzer 19.12.2026: „Automatische Ausrichtung, Drehung und Anpassung der Länge entsprechend der Positionen prüfen“): jedes Möbel,
// das an einer Wand steht, wird wie in der Oberfläche in 5-cm-Schritten an jede andere Wand seines Raums gezogen (Mitte dorthin, wo sie
// an der Zielwand stünde). Erwartet: es steht danach an der Zielwand (bzw. einem Stück derselben Flucht) und ist in den Raum gedreht;
// eine Küchenzeile, die dort nicht ganz Platz hat, knickt in die Ecke ab bzw. füllt gekürzt die freie Strecke (planKitchenFold.ts).
// Befunde an der neuen Lage (Tür zugestellt, Stellfläche) sind die Entscheidung des Ziehenden und werden nur gezählt (SWEEP=1).
import { expect, it } from 'vitest';
import { fpWallPoint } from './floorPlanDto';
import { applyPlanOps, checkPlanEdit, furnitureRect, furnitureBack, type PlanOp } from './planEdit';
import { snapFurnitureDrag, snapGeometry } from './planSnapBind';
import { SHORTEN_TO_WALL, foldKitchen, shortenToWall } from './planKitchenFold';
import { toLocal } from './planWall';
import { DEFAULT_SNAP } from './planSnapSettings';
import { fixture } from './__fixtures__/fixture';
import type { SnapKind } from './planSnap';
import type { FpModel } from './floorPlanDto';
const SNAP = { kinds: new Set<SnapKind>(DEFAULT_SNAP.kinds), scale: 0.02 };
const NAMES = ['planModel-staging-848a', 'planModel-zeile-haus2', 'planModel-cotta', 'planModel-neustadt-stichflur', 'planModel-g3-block2-ecke-84grad', 'planModel-stufe3', 'planModel-hochhaus-punkthaus', 'planModel-laubengang'];
const nd = (a: number) => ((a % 360) + 360) % 360;
it('Möbel an andere Wände ziehen: Ausrichtung, Drehung, Länge', { timeout: 900_000 }, () => {
  const tot: Record<string, number> = {};
  const ex: string[] = [];
  const t = (k: string) => (tot[k] = (tot[k] ?? 0) + 1);
  for (const name of NAMES) {
    const v = fixture(name);
    const rooms = v.units.flatMap((u) => u.rooms.map((r) => r.polygon));
    const res0 = applyPlanOps(v, []);
    for (const part of res0.parts as FpModel[]) {
      const geom = snapGeometry(part, v.units);
      const mid = (p: FpModel, id: string) => { const r = furnitureRect(p, p.furniture.find((x) => x.id === id)!)!; return [(r[0]![0] + r[2]![0]) / 2, (r[0]![1] + r[2]![1]) / 2] as [number, number]; };
      for (const f of part.furniture) {
        if ((f.group !== undefined && f.group !== f.id) || !f.refWallId) continue;
        const w0 = part.walls.find((w) => w.id === f.refWallId);
        if (!w0 || Math.abs(Math.abs(f.offset) - w0.thickness / 2) > 0.02) continue; // nur Möbel, die an der Wand stehen
        const room = v.units.flatMap((u) => u.rooms).find((r) => r.polygon.length >= 3 && (() => { const m = mid(part, f.id); const L = r.polygon.map((q) => toLocal(part.frame, q)); let c = false; for (let i = 0, j = L.length - 1; i < L.length; j = i++) { const a = L[i]!, b = L[j]!; if ((a[1] > m[1]) !== (b[1] > m[1]) && m[0] < ((b[0] - a[0]) * (m[1] - a[1])) / (b[1] - a[1]) + a[0]) c = !c; } return c; })());
        if (!room) continue;
        const L = room.polygon.map((q) => toLocal(part.frame, q));
        let area = 0; for (let i = 0; i < L.length; i++) { const a = L[i]!, b = L[(i + 1) % L.length]!; area += a[0] * b[1] - b[0] * a[1]; }
        const back0 = furnitureBack(part, f)!;
        for (let i = 0; i < L.length; i++) {
          const A = L[i]!, B = L[(i + 1) % L.length]!;
          const len = Math.hypot(B[0] - A[0], B[1] - A[1]);
          if (len < 0.8) continue;
          const e = [(B[0] - A[0]) / len, (B[1] - A[1]) / len];
          const n: [number, number] = area > 0 ? [-e[1]!, e[0]!] : [e[1]!, -e[0]!]; // nach innen
          const M: [number, number] = [(A[0] + B[0]) / 2 + n[0] * 0.02, (A[1] + B[1]) / 2 + n[1] * 0.02];
          // feste Wand unter der Kante?
          const wall = part.walls.find((w) => { if (w.kind === 'virtuell' || !(w.thickness > 0)) return false; const wl = Math.hypot(w.b[0] - w.a[0], w.b[1] - w.a[1]); const ux = (w.b[0] - w.a[0]) / wl, uy = (w.b[1] - w.a[1]) / wl; const dx = M[0] - w.a[0], dy = M[1] - w.a[1]; const tt = dx * ux + dy * uy; return tt > 0 && tt < wl && Math.abs(-dx * uy + dy * ux) < w.thickness / 2 + 0.06 && Math.abs(ux * e[0]! + uy * e[1]!) > 0.95; });
          if (!wall) continue;
          if (Math.hypot(M[0] - back0[0], M[1] - back0[1]) < 0.3) continue; // eigene Lage
          const rotWant = nd((Math.atan2(-n[0], n[1]) * 180) / Math.PI);
          // ziehen in 5-cm-Schritten
          // Mitte dorthin, wo sie an der Zielwand stünde; der Zeiger verschiebt das Möbel mit seiner bisherigen Drehung
          const c0 = mid(part, f.id);
          const C: [number, number] = [M[0] + n[0] * (f.d / 2 - 0.02), M[1] + n[1] * (f.d / 2 - 0.02)];
          const T: [number, number] = [back0[0] + C[0] - c0[0], back0[1] + C[1] - c0[1]];
          const steps = Math.ceil(Math.hypot(T[0] - back0[0], T[1] - back0[1]) / 0.05);
          let op: PlanOp | null = null;
          for (let k = 1; k <= steps; k++) {
            const cur = op?.op === 'furniture.move' ? { ...f, t: op.t, offset: op.offset, rotation: op.rotation, refWallId: op.refWallId ?? f.refWallId } : f;
            const ptr: [number, number] = [back0[0] + ((T[0] - back0[0]) * k) / steps, back0[1] + ((T[1] - back0[1]) * k) / steps];
            const r = snapFurnitureDrag({ part, f, geom, rooms, back0 }, cur, ptr, f.rotation, SNAP);
            op = { op: 'furniture.move', id: f.id, t: r.pl.t, offset: r.pl.offset, rotation: r.pl.rotation, refWallId: r.pl.refWallId };
          }
          if (!op || op.op !== 'furniture.move') continue;
          t('Züge');
          const res = applyPlanOps(v, [op]);
          const np = res.parts!.find((p) => p.furniture.some((x) => x.id === f.id))!;
          const nf = np.furniture.find((x) => x.id === f.id)!;
          // an der Zielwand oder an einem Stück derselben Flucht (Wand läuft am Stoß weiter)
          const rw = np.walls.find((x) => x.id === nf.refWallId);
          const onLine = (x: typeof wall) => { const wl = Math.hypot(x.b[0] - x.a[0], x.b[1] - x.a[1]); const ux = (x.b[0] - x.a[0]) / wl, uy = (x.b[1] - x.a[1]) / wl; return Math.abs(ux * e[0]! + uy * e[1]!) > 0.995 && Math.abs(-(M[0] - x.a[0]) * uy + (M[1] - x.a[1]) * ux) < x.thickness / 2 + 0.06; };
          const atWall = !!rw && (rw.id === wall.id || onLine(rw)) && Math.abs(Math.abs(nf.offset) - rw.thickness / 2) < 0.02;
          const rotOk = Math.abs(((nd(nf.rotation) - rotWant + 540) % 360) - 180) < 1;
          const tag = `${name} ${f.id} ${f.type} w=${f.w} Kante ${len.toFixed(2)}`;
          // Schrank, der dort nicht ganz Platz hat: gekürzt (wie PlanSheet beim Ziehen)
          if (SHORTEN_TO_WALL.has(f.type)) {
            const sh = shortenToWall(part, f, T, f.rotation, { rooms });
            if (sh) {
              const r2 = applyPlanOps(v, [sh.op]);
              if (r2.skipped) { t('Schrank Kürzen abgelehnt'); ex.push(`${tag} Kürzen abgelehnt`); continue; }
              const p2 = r2.parts!.find((p) => p.furniture.some((x) => x.id === f.id))!;
              const g = p2.furniture.find((x) => x.id === f.id)!;
              const gw = p2.walls.find((x) => x.id === g.refWallId);
              const okW = !!gw && Math.abs(Math.abs(g.offset) - gw.thickness / 2) < 0.02 && Math.abs(((nd(g.rotation) - rotWant + 540) % 360) - 180) < 1;
              const s0: PlanOp = { op: 'furniture.move', id: f.id, t: f.t, offset: f.offset, rotation: f.rotation, refWallId: f.refWallId };
              const b0 = new Set(checkPlanEdit(applyPlanOps(v, [s0]), [s0]).filter((i) => i.id === f.id).map((i) => i.code));
              const h2 = checkPlanEdit(r2, [sh.op]).filter((i) => i.id === f.id && !b0.has(i.code) && (i.code === 'MOEBEL-TUER' || i.code === 'MOEBEL-AUSSERHALB')).map((i) => i.code);
              // kein Fenster verstellt
              const wr = furnitureRect(p2, g)!;
              const winHit = p2.windows.some((wi) => { const ww = p2.walls.find((x) => x.id === wi.wallId); if (!ww) return false; const h = ww.thickness / 2; const pts = [-1, 1].flatMap((sa) => [-1, 1].map((so) => fpWallPoint(ww, wi.t + (sa * wi.width) / 2 - sa * 0.01, so * (h + 0.05)))); const minX = Math.min(...pts.map((q) => q[0])), maxX = Math.max(...pts.map((q) => q[0])), minY = Math.min(...pts.map((q) => q[1])), maxY = Math.max(...pts.map((q) => q[1])); const rx = wr.map((q) => q[0]), ry = wr.map((q) => q[1]); return Math.min(...rx) < maxX && Math.max(...rx) > minX && Math.min(...ry) < maxY && Math.max(...ry) > minY; });
              // nur achsparallele Wände (Rechteckprüfung)
              if (winHit) { const gwA = p2.walls.find((x) => x.id === g.refWallId)!; const ax = Math.abs(gwA.b[0] - gwA.a[0]) < 1e-6 || Math.abs(gwA.b[1] - gwA.a[1]) < 1e-6; if (ax) { t('… vor Fenster'); ex.push(`${tag} gekürzt/gerückt steht vor Fenster`); } }
              t(sh.op.op === 'furniture.swap' ? 'Schrank gekürzt' : 'Schrank neben Hindernis gerückt');
              if (!okW) { t('… gekürzt, nicht an der Zielwand'); ex.push(`${tag} gekürzt auf ${g.w} nicht an Zielwand ref=${g.refWallId} rot=${g.rotation}`); }
              if (h2.length) { t('… gekürzt, steht über'); ex.push(`${tag} gekürzt auf ${g.w}: ${h2.join('+')}`); }
              continue;
            }
          }
          // Befunde, die das Möbel an der neuen Lage auslöst und vorher nicht hatte (Tür zugestellt, außerhalb, auf anderem Möbel)
          const same: PlanOp = { op: 'furniture.move', id: f.id, t: f.t, offset: f.offset, rotation: f.rotation, refWallId: f.refWallId };
          const before = new Set(checkPlanEdit(applyPlanOps(v, [same]), [same]).filter((i) => i.id === f.id).map((i) => i.code));
          const hard = checkPlanEdit(res, [op]).filter((i) => i.id === f.id && !before.has(i.code) && (i.code === 'MOEBEL-TUER' || i.code === 'MOEBEL-AUSSERHALB' || i.code === 'MOEBEL-STELLFLAECHE')).map((i) => i.code);
          if (hard.length) {
            if (f.type === 'kuechenzeile') {
              const fold = foldKitchen(part, f, T, f.rotation, { rooms, newId: (k) => `zz${k}` });
              if (fold && !applyPlanOps(v, fold.ops).skipped) {
                const r2 = applyPlanOps(v, fold.ops);
                const ids = new Set([f.id, ...fold.legs.map((l) => l.id)]);
                const h2 = checkPlanEdit(r2, fold.ops).filter((i) => ids.has(i.id) && !before.has(i.code) && (i.code === 'MOEBEL-TUER' || i.code === 'MOEBEL-AUSSERHALB')).map((i) => i.code);
                t(fold.legs.length ? 'Küche knickt' : 'Küche gekürzt');
                if (h2.length) { t('… steht trotzdem über'); ex.push(`${tag} nach Knick/Kürzen ${h2.join('+')} legs=${fold.legs.length} main=${fold.main.w.toFixed(2)}`); }
                continue;
              }
              t('Küche steht über, knickt nicht'); if (ex.length < 2000) ex.push(`${tag} Küche ${hard.join('+')} ref=${nf.refWallId} rot=${nf.rotation.toFixed(0)} fold=${fold ? 'abgelehnt' : 'null'}`); continue;
            }
            t(`steht über (${f.type})`); if (ex.length < 2000) ex.push(`${tag} ${hard.join('+')} atWall=${atWall}`); continue;
          }
          if (!atWall && f.type === 'kuechenzeile') {
            const fold = foldKitchen(part, f, T, f.rotation, { rooms, newId: (k) => `zz${k}` });
            if (fold && !applyPlanOps(v, fold.ops).skipped) { t(fold.legs.length ? 'Küche knickt (kurze Wand)' : 'Küche gekürzt (kurze Wand)'); continue; }
          }
          if (!atWall) { t('nicht an der Zielwand'); if (ex.length < 2000) ex.push(`${tag} nicht an Zielwand ref=${nf.refWallId} off=${nf.offset.toFixed(3)} rot=${nf.rotation.toFixed(0)} want ${wall.id} rot ${rotWant.toFixed(0)}`); continue; }
          if (!rotOk) { t('falsch gedreht'); if (ex.length < 2000) ex.push(`${tag} gedreht ${nf.rotation.toFixed(1)} statt ${rotWant.toFixed(1)}`); continue; }
          t('richtig');
        }
      }
    }
  }
  if (process.env.SWEEP) console.log('SUMME', JSON.stringify(tot), '\n' + ex.join('\n'));
  // Stand 19.12.2026: nie falsch gedreht; jede Küchenzeile kommt an die Wand, knickt ab oder wird gekürzt; übrige Möbel, die nicht an
  // die Zielwand kommen, sind länger als die Wand bzw. Tische/Sofas vor kurzen Wänden (7 von über 1000)
  expect(tot['falsch gedreht'] ?? 0).toBe(0);
  expect(ex.filter((x) => / kuechenzeile .*nicht an Zielwand/.test(x))).toEqual([]);
  expect(tot['nicht an der Zielwand'] ?? 0).toBeLessThanOrEqual(7);
  expect((tot['richtig'] ?? 0) + (tot['Schrank neben Hindernis gerückt'] ?? 0)).toBeGreaterThan(400);
  expect(tot['Schrank gekürzt'] ?? 0).toBeGreaterThan(5);
  expect(tot['… gekürzt, nicht an der Zielwand'] ?? 0).toBe(0);
  expect(tot['… gekürzt, steht über'] ?? 0).toBe(0);
  expect(tot['Schrank Kürzen abgelehnt'] ?? 0).toBe(0);
  expect(tot['… vor Fenster'] ?? 0).toBe(0);
  expect((tot['Küche knickt'] ?? 0) + (tot['Küche knickt (kurze Wand)'] ?? 0)).toBeGreaterThan(10);
});
