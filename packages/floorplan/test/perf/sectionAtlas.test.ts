/**
 * Abschnitts-Atlas: für echte Hausabschnitte der Baukörper-Engine (Typologie-Varianten × Längen) messen, welche Felder
 * der Teilung der Grundrissgenerator ableiten kann. Reine Messung. Läuft nur mit BKG_SECTION_ATLAS=1.
 * Optional: BKG_ATLAS_WIDTH (Gebäudetiefe m, Standard 13; Ausgabe sections-w<W>-<i>-of-<n>.json), BKG_ATLAS_SHARD (i/n, Standard 0/1), BKG_SECTION_FILTER (Teilzeichenkette von `fam|units|L<L>|F<floors>`).
 */
import { describe, expect, it } from 'vitest';
import { mkdirSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
// @ts-ignore – Workspace-Paket ohne Typ-Abhängigkeit in diesem Paket
import { DEFAULT_BLOCK_PLAN_CONFIG, FAMILIES, getVariants, planBlock } from '@plotra/engine';
import { blockToGenInputs, initData } from '@/host';
import { libraryFor, newCaches, prepare } from '@/gen/pipeline';
import { buildSlotContexts, canonicalizeContext, enumerateSkeletons, partitionFromFields, planShafts } from '@/gen/floor';
import { activeLibrary, deriveUnit } from '@/gen/unit';
import { resolveProjectOptions } from '@/core';
import { profileView } from '@/rules';

const CFG = DEFAULT_BLOCK_PLAN_CONFIG;
const W = Number(process.env.BKG_ATLAS_WIDTH ?? 13);
const [SHARD_I, SHARD_N] = (process.env.BKG_ATLAS_SHARD ?? '0/1').split('/').map(Number) as [number, number];
const FILTER = process.env.BKG_SECTION_FILTER ?? '';

type Memo = { ok: boolean; synth: string | null; n: number; why: string | null };

describe.skipIf(process.env.BKG_SECTION_ATLAS !== '1')('sectionAtlas', () => {
  it('Abschnitts-Atlas', () => {
    const records: Record<string, unknown>[] = [];
    const caches = newCaches();
    const memo = new Map<string, Memo>();
    const seen = new Set<string>();
    let k = 0;
    let computed = 0;
    let allOkCount = 0;
    let skippedCount = 0;

    for (const fam of (FAMILIES as any[]).filter((f) => f.corner !== true)) {
      for (const v of getVariants(fam.id) as any[]) {
        const uk = v.units.join(',');
        if (seen.has(uk)) continue;
        seen.add(uk);
        for (const floors of [5, 6]) {
          for (const gables of [[false, false], [true, false]] as [boolean, boolean][]) {
            for (let i = 0; i <= 24; i++) {
              const L = Math.round((12 + i * 0.625) * 1000) / 1000;
              const idx = k++;
              if (idx % SHARD_N !== SHARD_I) continue;
              if (FILTER && !`${fam.id}|${v.units.join(',')}|L${L}|F${floors}`.includes(FILTER)) continue;
              computed++;
              const base = { k: idx, W, fam: fam.id, variant: v.variantId, units: v.units, L, floors, gables };
              const plan = planBlock({
                centerline: [{ x: 0, y: 0 }, { x: L, y: 0 }], width: W, typologyId: v.typologyId, variantId: v.variantId, units: v.units, numberOfFloors: floors,
                firstFloorHeight: 3, floorHeight: 3, floorFunctionIds: Array(floors).fill('apartments'), startGable: gables[0], endGable: gables[1], blockIndex: 0, buildingId: 'atlas', cfg: CFG,
              });
              if (!plan.teilung) { records.push({ ...base, skipped: 'keine Teilung' }); skippedCount++; continue; }
              const block = {
                centerline: [{ x: 0, y: 0 }, { x: L, y: 0 }], width: W, numberOfFloors: floors, firstFloorHeight: 3, floorHeight: 3,
                partyEnds: { start: !gables[0], end: !gables[1] }, buildingRotationDeg: 0, teilung: plan.teilung,
              };
              const a = blockToGenInputs(block as never, { state: 'SN', effort: 'normal' });
              if (!a.ok) { records.push({ ...base, skipped: a.reason_de }); skippedCount++; continue; }
              const input = a.parts[0]!.input;
              const prep = prepare(input, initData(), 1);
              const P = profileView(prep.profile);
              const all = prep.precheck.ok ? enumerateSkeletons(prep.plate, prep.precheck, P, input, prep.budget).skeletons : [];
              const order = [...prep.skeletons, ...all.filter((s: any) => !prep.skeletons.some((q: any) => q.id === s.id))];
              let chosen: any = null; let part: any = null; let fieldsFail: string | null = null;
              for (const sk of order) {
                const r = partitionFromFields(sk, prep.plate, P, input.mix, input.anchoredDivision!);
                if (r.partitions.length) { chosen = sk; part = r.partitions[0]; break; }
                fieldsFail ??= r.rejections[0]?.message_de ?? null;
              }
              if (!part) { records.push({ ...base, fieldsFail, skeletons: all.length }); skippedCount++; continue; }
              const opts = resolveProjectOptions(input.options);
              const lib = libraryFor(initData(), prep.profile, caches, opts);
              const sp = planShafts(part, chosen, prep.plate, P);
              const ctxs = buildSlotContexts(part, chosen, sp, prep.plate, P.track('slotContext'), input.seed);
              const fields = ctxs.map((c: any) => {
                const slot = part.slots.find((s: any) => s.id === c.slotId);
                let m = memo.get(c.cacheKey);
                if (!m) {
                  try {
                    const r = deriveUnit(canonicalizeContext(c), activeLibrary(opts), lib, P, prep.budget, opts);
                    const ok = r.derivations.length > 0;
                    let why: string | null = null;
                    if (!ok) {
                      const top = [...r.rejections].sort((x: any, y: any) => (y.count ?? 1) - (x.count ?? 1))[0];
                      why = top ? String(top.message_de).slice(0, 140) : null;
                    }
                    m = { ok, synth: r.derivations[0]?.synthesizer ?? null, n: r.derivations.length, why };
                  } catch (e) {
                    m = { ok: false, synth: null, n: 0, why: 'Fehler: ' + String(e).slice(0, 120) };
                  }
                  memo.set(c.cacheKey, m);
                }
                return {
                  type: slot.unitType, kind: slot.kind, typology: c.typology,
                  w: (slot.bbox.x1 - slot.bbox.x0) / 1000, d: (slot.bbox.y1 - slot.bbox.y0) / 1000,
                  area: Math.round(slot.rects.reduce((s: number, r: any) => s + (r.x1 - r.x0) * (r.y1 - r.y0), 0) / 1e4) / 100,
                  rects: slot.rects.length, entry: slot.entry.side, ok: m.ok, synth: m.synth, why: m.why,
                };
              });
              const xs = input.fixedCores![0]!.polygon.outer.map((p: any) => p.x);
              const allOk = fields.every((f: any) => f.ok);
              if (allOk) allOkCount++;
              records.push({ ...base, skeleton: chosen.key.slice(0, 60), coreW: (Math.max(...xs) - Math.min(...xs)) / 1000, fields, allOk });
              if (computed % 100 === 0) console.log(`[sectionAtlas ${SHARD_I}/${SHARD_N}] ${computed} Abschnitte gerechnet, k=${idx}, Kontexte=${memo.size}`);
            }
          }
        }
      }
    }

    const dir = new URL('../../out/sectionAtlas/', import.meta.url);
    mkdirSync(dir, { recursive: true });
    writeFileSync(fileURLToPath(new URL(`sections-w${W}-${SHARD_I}-of-${SHARD_N}.json`, dir)), JSON.stringify(records));
    console.log(`sectionAtlas: ${computed} Abschnitte gerechnet / ${allOkCount} allOk / ${skippedCount} übersprungen / ${memo.size} eindeutige Kontexte`);
    expect(records.length).toBeGreaterThan(0);
  }, 7_200_000);
});
