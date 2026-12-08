/**
 * Prüfstand für das 4-Zi-Muster im tiefen schmalen Feld (`library/vierzimmerMittelzone.ts`, Büroregel 11.11.2026):
 * echte Abschnitte der Baukörper-Engine (AF2_a mit zwei 3-bed, AF3_a mit 3-bed + kleinen Wohnungen), Zielkontext = das
 * 4-Zi-Feld (dual/head, Tiefe ≈ 12,3 m). Je Kontext: `derivePatternOnly` (Ablehnungsgründe, beste Ableitung,
 * derivationQuality) und `deriveUnit` mit Bibliothek + Muster (eine Ableitung mit dem Muster muss dabei sein).
 * Schreibt out/patternLab/vierzimmer.json. Läuft nur mit BKG_PATTERN_LAB=1.
 */
import { describe, expect, it } from 'vitest';
import { mkdirSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
// @ts-ignore – Workspace-Paket ohne Typ-Abhängigkeit in diesem Paket
import { DEFAULT_BLOCK_PLAN_CONFIG, getVariants, planBlock } from '@plotra/engine';
import { blockToGenInputs, blocksOfBuilding, generate, initData, newCaches } from '@/host';
// @ts-ignore – Workspace-Paket ohne Typ-Abhängigkeit in diesem Paket
import { generateOnParcel } from '@plotra/engine';
import { prepare } from '@/gen/pipeline';
import { buildSlotContexts, canonicalizeContext, enumerateSkeletons, partitionFromFields, planShafts } from '@/gen/floor';
import { activeLibrary, deriveUnit } from '@/gen/unit';
import { derivationQuality, derivePatternOnly } from '@/gen/unit/library/derivability';
import { contactLen, frameOf } from '@/gen/unit/engine/frame';
import { Z2_4ZI_MITTELZONE_A } from '@/gen/unit/library/vierzimmerMittelzone';
import { certifyLibrary } from '@/graph';
import { resolveProjectOptions } from '@/core';
import { profileView } from '@/rules';
import type { Rect, SlotContext, UnitDerivation, UnitPattern } from '@/model';
import { makeRulesJson } from '../fixtures/builders';

const CFG = DEFAULT_BLOCK_PLAN_CONFIG;
const BLD_DEPTH = 13;
const PATTERN: UnitPattern = Z2_4ZI_MITTELZONE_A;
const HABITABLE = new Set(['WOHNKUECHE', 'WOHNEN', 'SCHLAFEN', 'ZIMMER']);
/** schmalstes Feld, bei dem die Abnahme eine geprüfte Ableitung verlangt (darunter: nur Messung) */
const MIN_REQUIRED_WIDTH = 7.9;

interface Case { fam: string; units: string[]; floors: number; L: number; gables: [boolean, boolean]; flipped?: boolean }
const BASE_CASES: Case[] = [];
for (const gables of [[false, false], [true, false]] as [boolean, boolean][]) {
  for (const L of [15.75, 17, 18.25, 19.5]) BASE_CASES.push({ fam: 'AF2_a', units: ['3-bed', '3-bed'], floors: 5, L, gables });
}
for (const units of [['3-bed', '1-bed', 'Studio'], ['3-bed', '1-bed', '1-bed']]) {
  for (const floors of [5, 6]) for (const L of [19.5, 20.75, 23.25]) BASE_CASES.push({ fam: 'AF3_a', units, floors, L, gables: [false, false] });
}
/** je Abschnitt: normal und gespiegelt (Kern an der anderen Fassade), 5 und 6 Geschosse (anderer Kern: Krankentragen-Aufzug) */
const CASES: Case[] = [];
for (const c of BASE_CASES) for (const floors of c.fam === 'AF2_a' ? [5, 6] : [c.floors]) for (const flipped of [false, true]) CASES.push({ ...c, floors, flipped });

const round = (x: number) => Math.round(x * 1000) / 1000;
const rectOf = (r: Rect) => [round(r.x0 / 1000), round(r.y0 / 1000), round(r.x1 / 1000), round(r.y1 / 1000)];
const roomsOf = (d: UnitDerivation) => d.rooms.map((r) => ({ type: r.type, tag: r.tag, rects: r.rects.map(rectOf) }));

describe.skipIf(process.env.BKG_PATTERN_LAB !== '1')('patternLabVierzimmer', () => {
  it('4 Zi im tiefen schmalen Feld: Ableitung in echten Abschnitten', () => {
    const opts = resolveProjectOptions(undefined);
    const records: Record<string, unknown>[] = [];
    const seen = new Set<string>();
    const lib = activeLibrary(opts).includes(PATTERN) ? activeLibrary(opts) : [...activeLibrary(opts), PATTERN];
    let cert: ReturnType<typeof certifyLibrary> | null = null;

    for (const c of CASES) {
      const variants = getVariants(c.fam) as any[];
      const v = variants.find((x) => x.units.join(',') === c.units.join(','));
      expect(v, `Variante ${c.fam} ${c.units.join(',')}`).toBeTruthy();
      const plan = planBlock({
        centerline: [{ x: 0, y: 0 }, { x: c.L, y: 0 }], width: BLD_DEPTH, typologyId: v.typologyId, variantId: v.variantId, units: v.units, numberOfFloors: c.floors,
        firstFloorHeight: 3, floorHeight: 3, floorFunctionIds: Array(c.floors).fill('apartments'), startGable: c.gables[0], endGable: c.gables[1], flipped: c.flipped, blockIndex: 0, buildingId: 'lab', cfg: CFG,
      });
      if (!plan.teilung) { records.push({ ...c, skipped: 'keine Teilung' }); continue; }
      const block = {
        centerline: [{ x: 0, y: 0 }, { x: c.L, y: 0 }], width: BLD_DEPTH, numberOfFloors: c.floors, firstFloorHeight: 3, floorHeight: 3,
        partyEnds: { start: !c.gables[0], end: !c.gables[1] }, buildingRotationDeg: 0, teilung: plan.teilung,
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
      cert ??= certifyLibrary(lib, makeRulesJson(), P);
      const sp = planShafts(part, chosen, prep.plate, P);
      const ctxs = buildSlotContexts(part, chosen, sp, prep.plate, P.track('slotContext'), input.seed);
      for (const raw of ctxs as SlotContext[]) {
        const slot = part.slots.find((s: any) => s.id === raw.slotId);
        if (slot.unitType !== '4Zi') continue;
        const key = `${raw.cacheKey}|${c.flipped ? 'f' : 'n'}${c.floors}`;
        if (seen.has(key)) continue;
        seen.add(key);
        const ctx = canonicalizeContext(raw);
        const f = frameOf(ctx, 'pattern');
        const fc = frameOf(ctx, 'canon');
        const base = {
          fam: c.fam, units: v.units, floors: c.floors, flipped: !!c.flipped, isBase: !c.flipped && !(c.fam === 'AF2_a' && c.floors === 6), L: c.L, gables: c.gables, kind: ctx.kind, typology: ctx.typology,
          width: round(f.W / 1000), depth: round(f.D / 1000), entrySide: f.entry?.side ?? null,
          entry: f.entry ? [round(f.entry.lo / 1000), round(f.entry.hi / 1000)] : null, shafts: f.shafts.map(rectOf), voids: f.voids.length,
        };
        const run = derivePatternOnly(ctx, PATTERN, cert!, P, prep.budget, opts);
        const qs = run.derivations.map((d) => derivationQuality(d, ctx, P, opts));
        const best = run.derivations[0];
        const okIdx = qs.findIndex((q) => q.ok);
        const shown = okIdx >= 0 ? run.derivations[okIdx]! : best;
        const shownQ = okIdx >= 0 ? qs[okIdx]! : qs[0];
        // Fassadenkontakt der Aufenthaltsräume (kanonischer Rahmen, wie derivationQuality) und Maße der Nebenräume
        const facade = shown
          ? shown.rooms.filter((r) => HABITABLE.has(r.type)).map((r) => ({ tag: r.tag, type: r.type, facadeM: round(r.rects.reduce((s, q) => s + fc.facades.reduce((t, l) => t + contactLen(q, l), 0), 0) / 1000) }))
          : [];
        const bath = shown?.rooms.find((r) => r.type === 'BAD');
        const bathMinSideM = bath ? round(Math.min(...bath.rects.map((q) => Math.min(q.x1 - q.x0, q.y1 - q.y0))) / 1000) : null;
        const pattern = {
          applicable: run.applicable, derivations: run.derivations.length, okAny: okIdx >= 0, okIndex: okIdx, bestIsOk: qs[0]?.ok ?? false, all: run.derivations.map((d, i) => ({ cost: round(d.cost), ok: qs[i]!.ok, reasons: qs[i]!.reasons_de, rooms: d.rooms.map((r) => `${r.tag}${JSON.stringify(r.rects.map(rectOf))}`) })), reasons: run.reasons_de,
          rooms: shown ? roomsOf(shown) : null,
          quality: shownQ ? { ok: shownQ.ok, reasons: shownQ.reasons_de, netM2: shownQ.netM2 } : null,
          facade, bathMinSideM,
        };
        const kitchen = Object.fromEntries((['kn', 'kg'] as const).map((k) => {
          const kp = lib.find((q) => q.id === `${PATTERN.id}-${k}`);
          if (!kp) return [k, null];
          const kr = derivePatternOnly(ctx, kp, cert!, P, prep.budget, opts);
          return [k, { derivations: kr.derivations.length, okAny: kr.derivations.some((d) => derivationQuality(d, ctx, P, opts).ok), reasons: kr.reasons_de.slice(0, 2) }];
        }));
        const dr = deriveUnit(ctx, lib, cert!, P, prep.budget, opts);
        const withPattern = dr.derivations.filter((d) => d.patternId === PATTERN.id).length;
        records.push({ ...base, key, pattern, kitchen, engine: { total: dr.derivations.length, withPattern, patternIds: [...new Set(dr.derivations.map((d) => d.patternId))] } });
      }
    }

    const dir = new URL('../../out/patternLab/', import.meta.url);
    mkdirSync(dir, { recursive: true });
    writeFileSync(fileURLToPath(new URL('vierzimmer.json', dir)), JSON.stringify(records, null, 1));
    for (const r of records as any[]) {
      if (!r.pattern) { console.log(`${r.fam} L=${r.L} F=${r.floors}: ${r.skipped}`); continue; }
      const p = r.pattern;
      const rooms = p.rooms ? p.rooms.map((x: any) => `${x.tag}${JSON.stringify(x.rects)}`).join(' ') : '';
      console.log(
        `${r.fam} ${r.units.join('/')} L=${r.L} F=${r.floors} g=${r.gables} ${r.kind} W=${r.width} D=${r.depth} entry=${r.entrySide}${JSON.stringify(r.entry)} shafts=${JSON.stringify(r.shafts)}` +
          ` | appl=${p.applicable} n=${p.derivations} ok=${p.okAny} q=${p.quality ? JSON.stringify(p.quality.reasons) : '-'} why=${JSON.stringify(p.reasons)} | engine own=${r.engine.withPattern}/${r.engine.total} ${rooms}`,
      );
    }

    // Zielkontexte: tiefes (12,0–12,5 m) schmales (< 9,4 m) 4-Zi-Feld mit Fassade vorn und hinten (dual) bzw. zusätzlich an der Stirnseite (head)
    const targets = (records as any[]).filter((r) => r.pattern && (r.kind === 'dual' || r.kind === 'head') && r.depth >= 12 && r.depth <= 12.5 && r.width < 9.4 && r.width >= 7.4);
    expect(targets.length).toBeGreaterThan(0);
    for (const r of targets) {
      const tag = `${r.fam} ${r.units.join('/')} L=${r.L} ${r.kind} ${r.width} × ${r.depth}`;
      expect(['W', 'E'], `Eingangsseite ${tag}`).toContain(r.entrySide);
      expect(r.pattern.applicable, `Muster anwendbar ${tag}`).toBe(true);
      if (r.width < MIN_REQUIRED_WIDTH) continue; // schmaler: nur gemessen (Bericht), keine Zusage
      expect(r.pattern.derivations, `Ableitungen ${tag}: ${JSON.stringify(r.pattern.reasons)}`).toBeGreaterThan(0);
      // Kern an der anderen Fassade (gespiegelt) bzw. 6 Geschosse (Schacht weit hinten): Ableitung zugesagt, Schachtlage des WC nur gemessen
      if (r.isBase) expect(r.pattern.okAny, `derivationQuality.ok ${tag}`).toBe(true);
      expect(r.engine.withPattern, `deriveUnit liefert Ableitung des Musters ${tag}`).toBeGreaterThan(0);
      const rooms = r.pattern.rooms as { type: string; tag: string; rects: number[][] }[];
      const types = rooms.map((x) => x.type);
      for (const t of ['BAD', 'WC', 'ABSTELL', 'DIELE', 'FLUR']) expect(types, `${t} ${tag}`).toContain(t);
      expect(rooms.filter((x) => HABITABLE.has(x.type)).length, `vier Aufenthaltsräume ${tag}`).toBe(4);
      for (const h of r.pattern.facade as { tag: string; facadeM: number }[]) expect(h.facadeM, `Fassade ${h.tag} ${tag}`).toBeGreaterThanOrEqual(1);
      if (!r.isBase) continue;
      const net = r.pattern.quality.netM2 as Record<string, number>;
      expect(net['b'], `Bad ≥ 3,8 m² ${tag}`).toBeGreaterThanOrEqual(3.8);
      expect(net['a'], `Abstellraum ≥ 1 m² ${tag}`).toBeGreaterThanOrEqual(1);
      // Bad ≥ 1,5 m lichte Breite: schmalste Seite (Achsmaß) abzüglich einer Innenwand (0,1 m)
      expect(r.pattern.bathMinSideM - 0.1, `Bad ≥ 1,5 m breit ${tag}`).toBeGreaterThanOrEqual(1.5);
    }
    // ausserhalb der Schranke (Breite ≥ 9,4 m) greift das Muster nicht: bestehende Referenzfälle bleiben unberührt
    for (const r of (records as any[]).filter((q) => q.pattern && q.width >= 9.4)) expect(r.pattern.applicable, `Schranke Breite ${r.width}`).toBe(false);
  }, 1_800_000);
});

describe.skipIf(process.env.BKG_PATTERN_LAB !== '1')('patternLabVierzimmer · echte Gebäude', () => {
  it('Fall block: Gebäude 1/Block 1 und Gebäude 0/Block 0 ohne Rückfall der verankerten Suche', () => {
    const opts = resolveProjectOptions(undefined);
    const lib = activeLibrary(opts);
    expect(lib.includes(PATTERN), 'Muster ist in der Standardbibliothek').toBe(true);
    const rect = (w: number, h: number) => [{ x: -w / 2, y: -h / 2 }, { x: w / 2, y: -h / 2 }, { x: w / 2, y: h / 2 }, { x: -w / 2, y: h / 2 }];
    const zone = { id: 'zone-test-1', type: 'zone', footprint: { type: 'polygon', polygon: rect(70, 70) }, transformation: { position: { x: 0, y: 0 }, rotation: 0 }, properties: { isLocked: true, isVisible: true, type: 'generative-zone', name: 'Generative zone 1' } };
    const result: any = generateOnParcel({ generativeZone: zone, inputs: { typology: 'perimeter' }, plotraObjects: [], seed: 1 } as any);
    const buildings = result.plotraObjects.filter((o: any) => o.type === 'building');
    const records: Record<string, unknown>[] = [];
    for (const [bi, ki] of [[1, 1], [0, 0]] as [number, number][]) {
      const g: any = blockToGenInputs(blocksOfBuilding(buildings[bi])[ki] as any, { state: 'SN', effort: 'normal' });
      expect(g.ok, `Gebäude ${bi} Block ${ki}`).not.toBe(false);
      const input = g.parts[0].input;
      // Feldkontexte der verankerten Aufteilung: Ableitung des Musters und seiner Küchenvarianten je 4-Zi-Feld
      const prep = prepare(input, initData(), 1);
      const P = profileView(prep.profile);
      const cert = certifyLibrary(lib, makeRulesJson(), P);
      const all = prep.precheck.ok ? enumerateSkeletons(prep.plate, prep.precheck, P, input, prep.budget).skeletons : [];
      const order = [...prep.skeletons, ...all.filter((s: any) => !prep.skeletons.some((q: any) => q.id === s.id))];
      const fields: Record<string, unknown>[] = [];
      for (const sk of order) {
        const r = partitionFromFields(sk, prep.plate, P, input.mix, input.anchoredDivision!);
        const part = r.partitions[0];
        if (!part) continue;
        const ctxs = buildSlotContexts(part, sk, planShafts(part, sk, prep.plate, P), prep.plate, P.track('slotContext'), input.seed);
        for (const raw of ctxs as SlotContext[]) {
          if (raw.unitType !== '4Zi') continue;
          const ctx = canonicalizeContext(raw);
          const f = frameOf(ctx, 'pattern');
          const per = Object.fromEntries(['', '-kn', '-kg'].map((suf) => {
            const q = lib.find((x) => x.id === `${PATTERN.id}${suf}`);
            if (!q) return [suf || 'basis', null];
            const run = derivePatternOnly(ctx, q, cert, P, prep.budget, opts);
            return [suf || 'basis', { applicable: run.applicable, derivations: run.derivations.length, reasons: run.reasons_de.slice(0, 2) }];
          }));
          fields.push({ skeleton: sk.key.slice(0, 60), kind: ctx.kind, width: round(f.W / 1000), depth: round(f.D / 1000), entry: f.entry ? [round(f.entry.lo / 1000), round(f.entry.hi / 1000)] : null, shafts: f.shafts.map(rectOf), per });
        }
      }
      const res: any = generate({ ...input }, { caches: newCaches() });
      const fallback = res.rejections.some((x: any) => x.ruleId === 'ANCHOR-FALLBACK');
      const top = res.variants[0];
      const rec = {
        building: bi, block: ki, fieldTypes: input.anchoredDivision.fields.map((x: any) => x.unitType),
        fallback, fallbackMessages: res.rejections.filter((x: any) => x.ruleId === 'ANCHOR-FALLBACK').map((x: any) => String(x.message_de).slice(0, 240)),
        variants: res.variants.length, hard: top ? top.report.hard.map((x: any) => `${x.ruleId}: ${String(x.message_de ?? '').slice(0, 120)}`) : null,
        patterns: top ? top.floor.units.map((u: any) => `${u.unitType}:${u.patternId}`) : [], fields,
      };
      records.push(rec);
      console.log('ECHT', JSON.stringify({ ...rec, fields: undefined }), '\n  Felder', JSON.stringify(fields.slice(0, 6)));
      expect(fallback, `Gebäude ${bi} Block ${ki}: kein ANCHOR-FALLBACK`).toBe(false);
      expect(res.variants.length, `Gebäude ${bi} Block ${ki}: Varianten`).toBeGreaterThan(0);
      expect(top.report.hard.length, `Gebäude ${bi} Block ${ki}: harte Befunde der besten Variante`).toBe(0);
      expect(rec.patterns.some((x: string) => x.includes(PATTERN.id)), `Gebäude ${bi} Block ${ki}: Wohnung nach ${PATTERN.id}`).toBe(true);
    }
    const dir = new URL('../../out/patternLab/', import.meta.url);
    mkdirSync(dir, { recursive: true });
    writeFileSync(fileURLToPath(new URL('vierzimmer-echt.json', dir)), JSON.stringify(records, null, 1));
  }, 1_800_000);
});
