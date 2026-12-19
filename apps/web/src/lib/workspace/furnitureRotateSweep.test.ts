// Messung (Nutzer 19.12.2026: „Möbel drehen ebenso überprüfen“): jedes Möbel viermal um 90° gedreht (Umschalt+R, rotateFurniture mit den
// Raumpolygonen). Erwartet: genau 90° je Schritt, ganz im Raum (sonst zum nächsten Platz gerückt bzw. nicht gedreht), nie weiter als
// seine Länge von der Ausgangslage. Viermal gedreht steht es nicht immer wieder am Start (Wandfang und Wandband rücken es je Schritt).
import { expect, it } from 'vitest';
import { applyPlanOps, checkPlanEdit, rotateFurniture, furnitureRect, type PlanOp } from './planEdit';
import { fixture } from './__fixtures__/fixture';
import type { FpModel } from './floorPlanDto';
const NAMES = ['planModel-staging-848a', 'planModel-zeile-haus2', 'planModel-cotta', 'planModel-neustadt-stichflur', 'planModel-g3-block2-ecke-84grad', 'planModel-stufe3', 'planModel-hochhaus-punkthaus', 'planModel-laubengang', 'planModel-alt-diele'];
const nd = (a: number) => ((a % 360) + 360) % 360;
it('Möbel um 90° drehen: im Raum, nah an der Lage', { timeout: 900_000 }, () => {
  const tot: Record<string, number> = {};
  const ex: string[] = [];
  const t = (k: string) => (tot[k] = (tot[k] ?? 0) + 1);
  for (const name of NAMES) {
    const v = fixture(name);
    const res0 = applyPlanOps(v, []);
    for (const part0 of res0.parts as FpModel[]) {
      for (const f0 of part0.furniture) {
        if (f0.group !== undefined && f0.group !== f0.id) continue;
        const same: PlanOp = { op: 'furniture.move', id: f0.id, t: f0.t, offset: f0.offset, rotation: f0.rotation, refWallId: f0.refWallId };
        const before = new Set(checkPlanEdit(applyPlanOps(v, [same]), [same]).filter((i) => i.id === f0.id).map((i) => i.code));
        const mid = (p: FpModel, id: string) => { const r = furnitureRect(p, p.furniture.find((x) => x.id === id)!)!; return [(r[0]![0] + r[2]![0]) / 2, (r[0]![1] + r[2]![1]) / 2]; };
        const c0 = mid(part0, f0.id);
        let ops: PlanOp[] = [];
        let part = part0;
        for (let k = 1; k <= 4; k++) {
          const f = part.furniture.find((x) => x.id === f0.id)!;
          const r = rotateFurniture(part, f, 90, v.units.flatMap((u) => u.rooms.map((x) => x.polygon)));
          t('Drehungen');
          if (!r) { t('kein Platz'); break; }
          const op: PlanOp = { op: 'furniture.move', id: f0.id, t: r.t, offset: r.offset, rotation: r.rotation, refWallId: r.refWallId };
          const res = applyPlanOps(v, [...ops, op]);
          if (res.skipped) { t('abgelehnt'); ex.push(`${name} ${f0.id} ${f0.type} k=${k} abgelehnt`); break; }
          ops = [...ops, op];
          part = (res.parts as FpModel[]).find((p) => p.furniture.some((x) => x.id === f0.id))!;
          const nf = part.furniture.find((x) => x.id === f0.id)!;
          const dRot = Math.abs(((nd(nf.rotation) - nd(f.rotation + 90) + 540) % 360) - 180);
          if (dRot > 1) { t('nicht 90° gedreht'); ex.push(`${name} ${f0.id} ${f0.type} k=${k} rot ${f.rotation}→${nf.rotation}`); }
          const c = mid(part, f0.id);
          const moved = Math.hypot(c[0] - c0[0], c[1] - c0[1]);
          if (moved > Math.max(f0.w, f0.d)) { t('weit gewandert'); ex.push(`${name} ${f0.id} ${f0.type} k=${k} Mitte ${moved.toFixed(2)} m`); }
          const codes = checkPlanEdit(res, [op]).filter((i) => i.id === f0.id && !before.has(i.code)).map((i) => i.code);
          if (codes.includes('MOEBEL-AUSSERHALB')) { t('außerhalb'); ex.push(`${name} ${f0.id} ${f0.type} w=${f0.w} k=${k} außerhalb`); }
        }
        const fe = part.furniture.find((x) => x.id === f0.id)!;
        const c4 = mid(part, f0.id);
        if (ops.length === 4) { if (Math.hypot(c4[0] - c0[0], c4[1] - c0[1]) > 0.05 || Math.abs(((nd(fe.rotation) - nd(f0.rotation) + 540) % 360) - 180) > 1) { t('4× nicht zurück'); ex.push(`${name} ${f0.id} ${f0.type} 4× Mitte ${Math.hypot(c4[0] - c0[0], c4[1] - c0[1]).toFixed(2)}`); } else t('4× zurück'); }
      }
    }
  }
  if (process.env.SWEEP) console.log('SUMME', JSON.stringify(tot), '\n' + ex.filter((x) => !/4×/.test(x)).slice(0, 60).join('\n'));
  expect(tot['außerhalb'] ?? 0).toBe(0);
  expect(tot['weit gewandert'] ?? 0).toBe(0);
  expect(tot['nicht 90° gedreht'] ?? 0).toBe(0);
  expect(tot['abgelehnt'] ?? 0).toBe(0);
  expect(tot['kein Platz'] ?? 0).toBeLessThanOrEqual(12);
});
