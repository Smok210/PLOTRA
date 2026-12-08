/**
 * Laubengang-Atlas (14.11.2026): echte Laubengang-Abschnitte der Baukörper-Engine (Familien LG3–LG6 × Varianten × Längen ×
 * Tiefen × Geschosse) – je Feld, ob der Generator ein Raumlayout ableitet. Feldarten: 'M' Mitte, 'G' am Giebel, 'L' mit dem
 * Stück hinter dem Laubengangkern, 'GL' beides. Reine Messung, läuft nur mit BKG_LG_ATLAS=1.
 * Optional: BKG_ATLAS_SHARD (i/n), BKG_LG_DEPTHS (z. B. "10.5,11.5"), BKG_LG_FLOORS (z. B. "4,6"), BKG_LG_STEP (m, Standard 1,25).
 * BKG_LG_FULL=1: zusätzlich der volle Lauf (generate) je Abschnitt – je Feld `full`: true (in einer regelkonformen Variante),
 * false (ohne Grundriss bzw. Träger eines harten Befunds), null (nicht beurteilbar, weil ein anderes Feld scheiterte).
 * Ausgabe out/lgAtlas/lg-<i>-of-<n>.json.
 */
import { describe, expect, it } from 'vitest';
import { mkdirSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
// @ts-ignore – Workspace-Paket ohne Typ-Abhängigkeit in diesem Paket
import { DEFAULT_BLOCK_PLAN_CONFIG, FAMILIES, getVariants, planBlock } from '@plotra/engine';
import { blockToGenInputs, generate, initData } from '@/host';
import { libraryFor, newCaches, prepare } from '@/gen/pipeline';
import { buildSlotContexts, canonicalizeContext, partitionFromFields, planShafts } from '@/gen/floor';
import { activeLibrary, deriveUnit } from '@/gen/unit';
import { resolveProjectOptions } from '@/core';
import { profileView } from '@/rules';

const CFG = DEFAULT_BLOCK_PLAN_CONFIG;
const [SHARD_I, SHARD_N] = (process.env.BKG_ATLAS_SHARD ?? '0/1').split('/').map(Number) as [number, number];
const DEPTHS = (process.env.BKG_LG_DEPTHS ?? '10.5,11.5').split(',').map(Number);
const FLOORS = (process.env.BKG_LG_FLOORS ?? '4,6').split(',').map(Number);
const STEP = Number(process.env.BKG_LG_STEP ?? 1.25);
const FULL = process.env.BKG_LG_FULL === '1';

describe.skipIf(process.env.BKG_LG_ATLAS !== '1')('lgAtlas', () => {
  it('Laubengang-Atlas', () => {
    const records: Record<string, unknown>[] = [];
    const caches = newCaches();
    const memo = new Map<string, { ok: boolean; pat: string | null; why: string | null }>();
    let k = 0;
    for (const fam of (FAMILIES as any[]).filter((f) => f.laubengang && !f.corner)) {
      const seen = new Set<string>();
      for (const v of getVariants(fam.id) as any[]) {
        const uk = v.units.join(',');
        if (seen.has(uk)) continue;
        seen.add(uk);
        const [L0, L1] = fam.ranges[0].L as [number, number];
        for (const W of DEPTHS) for (const floors of FLOORS) for (let L = L0; L <= L1 + 1e-9; L += STEP) {
          const idx = k++;
          if (idx % SHARD_N !== SHARD_I) continue;
          const base = { fam: fam.id, units: v.units, L, W, floors };
          const cl = [{ x: 0, y: 0 }, { x: L, y: 0 }];
          const plan = planBlock({
            centerline: cl, width: W, typologyId: v.typologyId, variantId: v.variantId, units: v.units, numberOfFloors: floors,
            firstFloorHeight: 3, floorHeight: 3, floorFunctionIds: Array(floors).fill('apartments'), startGable: true, endGable: true, blockIndex: 0, buildingId: 'lg', cfg: CFG, flipped: true,
          });
          if (!plan.teilung) continue;
          const a = blockToGenInputs({ centerline: cl, width: W, numberOfFloors: floors, firstFloorHeight: 3, floorHeight: 3, buildingRotationDeg: 0, teilung: plan.teilung } as never, { state: 'SN', effort: 'normal' });
          if (!a.ok) { records.push({ ...base, skipped: a.reason_de }); continue; }
          const input = a.parts[0]!.input;
          const prep = prepare(input, initData(), 1);
          const sk = prep.skeletons[0];
          if (!sk) { records.push({ ...base, skipped: prep.rejections.map((r: any) => r.ruleId).join(',') }); continue; }
          const P = profileView(prep.profile);
          const pr = partitionFromFields(sk, prep.plate, P, input.mix, input.anchoredDivision!);
          const part = pr.partitions[0];
          if (!part) { records.push({ ...base, skipped: pr.rejections[0]?.message_de }); continue; }
          const opts = resolveProjectOptions(input.options);
          const lib = libraryFor(initData(), prep.profile, caches, opts);
          const sp = planShafts(part, sk, prep.plate, P);
          const ctxs = buildSlotContexts(part, sk, sp, prep.plate, P.track('slotContext'), input.seed);
          const xMin = Math.min(...input.outline.outer.map((p: any) => p.x)) + 350;
          const xMax = Math.max(...input.outline.outer.map((p: any) => p.x)) - 350;
          const fields = ctxs.map((c: any) => {
            const slot: any = part.slots.find((s: any) => s.id === c.slotId);
            let m = memo.get(c.cacheKey);
            if (!m) {
              const r = deriveUnit(canonicalizeContext(c), activeLibrary(opts), lib, P, prep.budget, opts);
              const top = [...r.rejections].sort((x: any, y: any) => (y.count ?? 1) - (x.count ?? 1))[0];
              m = { ok: r.derivations.length > 0, pat: r.derivations[0]?.patternId ?? null, why: r.derivations.length ? null : top ? String(top.message_de).slice(0, 120) : null };
              memo.set(c.cacheKey, m);
            }
            const gable = slot.rects.some((r: any) => r.x0 <= xMin + 1 || r.x1 >= xMax - 1);
            const pos = (gable ? 'G' : '') + (slot.rects.length > 1 ? 'L' : '') || 'M';
            // Breite an der Galerie (Wohnungsstreifen) und Gesamtbreite
            const band = slot.rects.reduce((mx: number, r: any) => Math.max(mx, (r.y1 - r.y0) > 6000 ? r.x1 - r.x0 : 0), 0) / 1000;
            return { type: slot.unitType, pos, w: (slot.bbox.x1 - slot.bbox.x0) / 1000, band, d: (slot.bbox.y1 - slot.bbox.y0) / 1000, ok: m.ok, pat: m.pat, why: m.why };
          });
          let conform: boolean | null = null;
          if (FULL) {
            // voller Lauf: welche Felder tragen den Misserfolg (ohne Grundriss, Träger eines harten Befunds)?
            const r = generate(input, { caches });
            const top = r.variants.find((v: any) => v.report.hard.length === 0);
            conform = !!top;
            const bad = new Set<number>();
            for (const x of r.rejections) if (x.ruleId === 'FIELD-NO-PLAN' && typeof x.measured === 'number') bad.add(x.measured - 1);
            const v0 = r.variants[0];
            if (!top && v0) {
              for (const f of v0.report.hard) {
                v0.floor.units.forEach((u: any, ui: number) => {
                  if ((f.elementIds ?? []).includes(u.id) || (f.elementIds ?? []).some((e: string) => u.rooms.some((rm: any) => rm.id === e))) bad.add(Number(String(u.slotId).split(':').pop()) || ui);
                });
              }
            }
            fields.forEach((f: any, i: number) => { f.full = conform ? true : bad.has(i) ? false : bad.size ? null : false; });
          }
          records.push({ ...base, fields, allOk: fields.every((f: any) => f.ok), ...(FULL ? { conform } : {}) });
        }
      }
    }
    const dir = new URL('../../out/lgAtlas/', import.meta.url);
    mkdirSync(dir, { recursive: true });
    writeFileSync(fileURLToPath(new URL(`lg-${SHARD_I}-of-${SHARD_N}.json`, dir)), JSON.stringify(records));
    console.log(`lgAtlas: ${records.length} Abschnitte, ${records.filter((r: any) => r.allOk).length} allOk, ${memo.size} Kontexte`);
    expect(records.length).toBeGreaterThan(0);
  }, 7_200_000);
});
