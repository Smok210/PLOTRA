/**
 * Prüfstand für die flachen einseitigen 3-Zi-Muster (`library/einseitigFlach.ts`, Büroskizze 12.11.2026): echte Abschnitte
 * der Baukörper-Engine (AF3_a mit drei 2-bed, AF4_a mit zwei 2-bed und zwei kleineren), Zielkontext = das 3-Zi-Feld.
 * Je Kontext: `derivePatternOnly` (Ablehnungsgründe, beste Ableitung, derivationQuality) und `deriveUnit` mit der
 * Bibliothek + Muster (eine Ableitung mit dem Muster muss unter den Ergebnissen sein). Schreibt out/patternLab/einseitig.json.
 * Schachtplan 'default' und 'access' (wie die Pipeline). Läuft nur mit BKG_PATTERN_LAB=1.
 *
 * Gemessene Grenze (Mindestflächen Schlafen 14, Zimmer 10, Wohnküche 20,86 m² netto in einer Fassadenzeile von ≈ 4,55–4,8 m
 * Tiefe): eine Ableitung mit derivationQuality.ok gibt es ab Feldbreite 11,25 m (Tiefe 6,55 m) bzw. 11,75 m (Tiefe 6,3 m).
 * Diele + Flur (16.11.2026, Achsmaß/netto): D bei Tiefe 6,55 m und 11,875–12,25 m Breite 11,5–12,2 / 10,1–10,7 m²; E ab
 * 12,375 m Breite 11,8–12,6 / 10,2–11,0 m² (E nur bis 6,6 m Tiefe, FLACH_E_REQ).
 */
import { describe, expect, it } from 'vitest';
import { mkdirSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
// @ts-ignore – Workspace-Paket ohne Typ-Abhängigkeit in diesem Paket
import { DEFAULT_BLOCK_PLAN_CONFIG, getVariants, planBlock } from '@plotra/engine';
import { blockToGenInputs, initData } from '@/host';
import { prepare } from '@/gen/pipeline';
import { buildSlotContexts, canonicalizeContext, enumerateSkeletons, partitionFromFields, planShafts } from '@/gen/floor';
import { activeLibrary, deriveUnit } from '@/gen/unit';
import { derivationQuality, derivePatternOnly } from '@/gen/unit/library/derivability';
import { contactLen, frameOf } from '@/gen/unit/engine/frame';
import { unitParams } from '@/gen/unit/engine/params';
import { Z3_3ZI_FLACH_A, Z3_3ZI_FLACH_B, Z3_3ZI_FLACH_D, Z3_3ZI_FLACH_E } from '@/gen/unit/library/einseitigFlach';
import { certifyLibrary } from '@/graph';
import { resolveProjectOptions } from '@/core';
import { profileView } from '@/rules';
import type { SlotContext, UnitDerivation, UnitPattern } from '@/model';
import { makeProfileView, makeRulesJson } from '../fixtures/builders';

const CFG = DEFAULT_BLOCK_PLAN_CONFIG;
const BLD_DEPTH = 13;
const PATTERNS: UnitPattern[] = [Z3_3ZI_FLACH_A, Z3_3ZI_FLACH_B, Z3_3ZI_FLACH_D, Z3_3ZI_FLACH_E];

interface Case { fam: string; units: string[]; floors: number; L: number }
const CASES: Case[] = [];
for (const floors of [5, 6]) for (const L of [17, 17.625, 18.25, 18.875, 19.5, 20.125, 20.75, 21.375, 21.5, 21.625, 21.75, 21.875, 22, 22.125, 22.25, 22.375, 22.5, 22.625, 22.75, 22.875, 23, 23.25, 23.5]) CASES.push({ fam: 'AF3_a', units: ['2-bed', '2-bed', '2-bed'], floors, L });
for (const units of [['1-bed', '2-bed', '2-bed', '1-bed'], ['1-bed', '2-bed', '2-bed', 'Studio'], ['Studio', '2-bed', '2-bed', 'Studio']]) {
  for (const L of [22, 24.5]) CASES.push({ fam: 'AF4_a', units, floors: 5, L });
}

/** Kleinste gemessene Breite mit einer Ableitung ohne Qualitätsmangel je Feldtiefe (m). */
const minOkWidth = (depth: number): number => (depth > 6.4 ? 11.25 : 11.75);
const LIVING = new Set(['SCHLAFEN', 'ZIMMER', 'WOHNKUECHE', 'WOHNEN']);

const round = (x: number) => Math.round(x * 1000) / 1000;
const rectOf = (r: { x0: number; y0: number; x1: number; y1: number }) => [round(r.x0 / 1000), round(r.y0 / 1000), round(r.x1 / 1000), round(r.y1 / 1000)];

describe.skipIf(process.env.BKG_PATTERN_LAB !== '1')('patternLabEinseitig', () => {
  it('flache einseitige 3 Zi: Ableitung in echten Feldern', () => {
    const opts = resolveProjectOptions(undefined);
    const records: Record<string, unknown>[] = [];
    const seen = new Set<string>();

    for (const c of CASES) {
      const variants = getVariants(c.fam) as any[];
      const v = variants.find((x) => x.units.join(',') === c.units.join(','));
      expect(v, `Variante ${c.fam}`).toBeTruthy();
      const plan = planBlock({
        centerline: [{ x: 0, y: 0 }, { x: c.L, y: 0 }], width: BLD_DEPTH, typologyId: v.typologyId, variantId: v.variantId, units: v.units, numberOfFloors: c.floors,
        firstFloorHeight: 3, floorHeight: 3, floorFunctionIds: Array(c.floors).fill('apartments'), startGable: false, endGable: false, blockIndex: 0, buildingId: 'lab', cfg: CFG,
      });
      if (!plan.teilung) { records.push({ ...c, skipped: 'keine Teilung' }); continue; }
      const block = {
        centerline: [{ x: 0, y: 0 }, { x: c.L, y: 0 }], width: BLD_DEPTH, numberOfFloors: c.floors, firstFloorHeight: 3, floorHeight: 3,
        partyEnds: { start: true, end: true }, buildingRotationDeg: 0, teilung: plan.teilung,
      };
      const a = blockToGenInputs(block as never, { state: 'SN', effort: 'normal' });
      if (!a.ok) { records.push({ ...c, skipped: a.reason_de }); continue; }
      const input = a.parts[0]!.input;
      const prep = prepare(input, initData(), 1);
      const P = profileView(prep.profile);
      const all = prep.precheck.ok ? enumerateSkeletons(prep.plate, prep.precheck, P, input, prep.budget).skeletons : [];
      const order = [...prep.skeletons, ...all.filter((s: any) => !prep.skeletons.some((q: any) => q.id === s.id))];
      let chosen: any = null; let part: any = null;
      for (const sk of order) {
        const r = partitionFromFields(sk, prep.plate, P, input.mix, input.anchoredDivision!);
        if (r.partitions.length) { chosen = sk; part = r.partitions[0]; break; }
      }
      if (!part) { records.push({ ...c, skipped: 'keine Partition' }); continue; }
      const lib = [...activeLibrary(opts), ...PATTERNS];
      const cert = certifyLibrary(lib, makeRulesJson(), P);
      for (const shaftPlan of ['default', 'access'] as const) {
      const sp = planShafts(part, chosen, prep.plate, P, shaftPlan);
      const ctxs = buildSlotContexts(part, chosen, sp, prep.plate, P.track('slotContext'), input.seed);
      for (const raw of ctxs as SlotContext[]) {
        const slot = part.slots.find((s: any) => s.id === raw.slotId);
        if (slot.unitType !== '3Zi') continue;
        const key = `${shaftPlan}|${raw.cacheKey}`;
        if (seen.has(key)) continue;
        seen.add(key);
        const ctx = canonicalizeContext(raw);
        const f = frameOf(ctx, 'pattern');
        const base = {
          fam: c.fam, units: v.units, floors: c.floors, L: c.L, shaftPlan, kind: ctx.kind, typology: ctx.typology,
          width: round(f.W / 1000), depth: round(f.D / 1000), entrySide: f.entry?.side ?? null,
          entry: f.entry ? [round(f.entry.lo / 1000), round(f.entry.hi / 1000)] : null, shafts: f.shafts.map(rectOf), shaftsCanon: frameOf(ctx, 'canon').shafts.map(rectOf), voids: f.voids.length,
        };
        const canon = frameOf(ctx, 'canon');
        const perPattern = PATTERNS.map((p) => {
          const run = derivePatternOnly(ctx, p, cert, P, prep.budget, opts);
          const quals = run.derivations.map((d) => derivationQuality(d, ctx, P, opts));
          const iOk = quals.findIndex((q) => q.ok);
          const best: UnitDerivation | undefined = run.derivations[iOk >= 0 ? iOk : 0];
          const q = best ? (quals[iOk >= 0 ? iOk : 0] as (typeof quals)[number]) : null;
          // Prüfungen der besten Ableitung: jeder Aufenthaltsraum an der Fassade, Bad ≥ 1,5 m breit, Abstellraum ≥ 1 m²
          const checks = best && q ? {
            livingOnFacade: best.rooms.filter((r) => LIVING.has(r.type)).every((r) => r.rects.some((rc) => canon.facades.some((l) => contactLen(rc, l) > 0))),
            badMinSideM: Math.min(...best.rooms.filter((r) => r.type === 'BAD').flatMap((r) => r.rects.map((rc) => Math.min(rc.x1 - rc.x0, rc.y1 - rc.y0) / 1000))),
            badNetM2: q.netM2['b'] ?? 0,
            storeNetM2: q.netM2['a'] ?? 0,
            // Diele + Flur (Achsmaß, m²): Nutzer 15.11.2026 „keine 20-m²-Dielen“, Richtwert ≤ 12 m²
            circM2: round(best.rooms.filter((r) => r.tag === 'd' || r.tag === 'fl').flatMap((r) => r.rects).reduce((t, rc) => t + ((rc.x1 - rc.x0) * (rc.y1 - rc.y0)) / 1e6, 0)),
            // netto (wie der Render) – der Richtwert 12 m² gilt für die Raumliste
            circNetM2: round((q.netM2['d'] ?? 0) + (q.netM2['fl'] ?? 0)),
          } : null;
          return {
            pattern: p.id, applicable: run.applicable, derivations: run.derivations.length, okAny: iOk >= 0, reasons: run.reasons_de, checks,
            rooms: best ? best.rooms.map((r) => ({ type: r.type, tag: r.tag, rects: r.rects.map(rectOf) })) : null,
            quality: q ? { ok: q.ok, reasons: q.reasons_de, netM2: q.netM2 } : null,
          };
        });
        const dr = deriveUnit(ctx, lib, cert, P, prep.budget, opts);
        const ownIds = new Set(PATTERNS.map((p) => p.id));
        // Küchenvarianten (-kg/-kn) zählen zum Stammmuster
        const viaEngine = dr.derivations.filter((d) => ownIds.has(d.patternId.replace(/-k[gn]$/, ''))).length;
        records.push({ ...base, key, perPattern, engine: { total: dr.derivations.length, withOwnPattern: viaEngine, patternIds: [...new Set(dr.derivations.map((d) => d.patternId))] } });
      }
      }
    }

    const dir = new URL('../../out/patternLab/', import.meta.url);
    mkdirSync(dir, { recursive: true });
    writeFileSync(fileURLToPath(new URL('einseitig.json', dir)), JSON.stringify(records, null, 1));
    for (const r of records as any[]) {
      if (!r.perPattern) { console.log(`${r.fam} L=${r.L} F=${r.floors}: ${r.skipped}`); continue; }
      const s = r.perPattern.map((p: any) => `${p.pattern.slice(-1)}:${p.applicable ? p.derivations : '-'}${p.okAny ? '*' : ''}${p.checks ? `(${p.checks.circM2}/${p.checks.circNetM2})` : ''}`).join(' ');
      console.log(`${r.fam} L=${r.L} F=${r.floors} ${r.shaftPlan} ${r.kind} W=${r.width} D=${r.depth} entry=${r.entrySide}${JSON.stringify(r.entry)} | ${s} | engine own=${r.engine.withOwnPattern}/${r.engine.total}`);
    }

    const targets = (records as any[]).filter((r) => r.perPattern && r.kind === 'single' && r.depth <= 6.75);
    expect(targets.length).toBeGreaterThan(0);
    for (const r of targets) {
      const at = `${r.width} × ${r.depth} (${r.shaftPlan})`;
      expect(r.perPattern.some((p: any) => p.applicable), `Muster anwendbar bei ${at}`).toBe(true);
      for (const p of r.perPattern as any[]) {
        if (p.applicable && !p.derivations) expect(p.reasons.length, `Ablehnungsgrund (${p.pattern}) bei ${at}`).toBeGreaterThan(0);
      }
      if (r.width >= minOkWidth(r.depth)) {
        const ok = (r.perPattern as any[]).filter((p) => p.okAny);
        expect(ok.length, `Ableitung mit derivationQuality.ok bei ${at}`).toBeGreaterThan(0);
        for (const p of ok) {
          expect(p.checks.livingOnFacade, `Aufenthaltsräume an der Fassade (${p.pattern}) bei ${at}`).toBe(true);
          expect(p.checks.badMinSideM, `Bad ≥ 1,5 m (${p.pattern}) bei ${at}`).toBeGreaterThanOrEqual(1.5);
          expect(p.checks.badNetM2, `Bad ≥ 3,8 m² (${p.pattern}) bei ${at}`).toBeGreaterThanOrEqual(3.8);
          expect(p.checks.storeNetM2, `Abstellraum ≥ 1 m² (${p.pattern}) bei ${at}`).toBeGreaterThanOrEqual(1);
        }
        expect(r.engine.withOwnPattern, `deriveUnit liefert eine Ableitung des Musters bei ${at}`).toBeGreaterThan(0);
      }
    }
  }, 1_800_000);

  it('AF4_a Varianten (Info)', () => {
    const vs = (getVariants('AF4_a') as any[]).filter((x) => x.units.length === 4 && x.units.filter((u: string) => u === '2-bed').length === 2);
    const uniq = [...new Set(vs.map((x) => x.units.join(',')))];
    const dir = new URL('../../out/patternLab/', import.meta.url);
    mkdirSync(dir, { recursive: true });
    writeFileSync(fileURLToPath(new URL('einseitig-af4-varianten.json', dir)), JSON.stringify(uniq));
    expect(uniq.length).toBeGreaterThan(0);
  });

  it('Raumparameter (Info)', () => {
    const up = unitParams(makeProfileView('SN'), resolveProjectOptions(undefined));
    const out: Record<string, unknown> = { wall: up.wall, halfParty: up.halfParty, doorInt: up.doorInt, doorEnt: up.doorEnt, shaftContact: up.shaftContact };
    for (const t of ['SCHLAFEN', 'ZIMMER', 'WOHNKUECHE', 'BAD', 'FLUR', 'DIELE', 'ABSTELL'] as const) {
      const r = up.room(t, 3);
      out[t] = { minW: r.minW, minA: r.minA / 1e6, capA: r.capA / 1e6, hardMaxA: r.hardMaxA === null ? null : r.hardMaxA / 1e6, maxAspect: r.maxAspect, maxAspectHard: r.maxAspectHard, targetA: r.targetA / 1e6 };
    }
    const dir = new URL('../../out/patternLab/', import.meta.url);
    mkdirSync(dir, { recursive: true });
    writeFileSync(fileURLToPath(new URL('einseitig-params.json', dir)), JSON.stringify(out, null, 1));
    console.log(JSON.stringify(out));
    expect(out['wall']).toBeGreaterThan(0);
  });
});
