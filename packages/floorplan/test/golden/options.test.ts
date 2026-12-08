/**
 * Golden option cases (RFC 011, user decisions D1–D4; Phase B integration round 1). The default golden matrix runs
 * with DEFAULT_PROJECT_OPTIONS; these cases switch one option each on a golden floor and check that the option
 * reaches the generator (pipeline → deriveUnit → memo key) and the report, and that every selected variant still
 * passes the golden invariants. Result hashes are not pinned here (the default matrix pins them).
 */
import { describe, expect, it } from 'vitest';
import type { GenInput, GenResult, ProjectOptionsInput, Room, Unit, Variant, WorkerInitData } from '@/model';
import { makeProfileView, makeRulesJson, makeStateProfiles } from '../fixtures/builders';
import { PIPELINE_READY } from '../integration/ready';
import { goldenCase } from './fixtures';
import { checkVariant, doorSwingOverlaps } from './invariants';
import { GOLDEN_TIMEOUT_MS } from './timeout';

const INIT: WorkerInitData = { rules: makeRulesJson(), stateProfiles: makeStateProfiles() };

async function run(id: Parameters<typeof goldenCase>[0], state: 'SN' | 'BY', options?: ProjectOptionsInput): Promise<{ r: GenResult; input: GenInput }> {
  const { generateSync } = await import('@/gen/pipeline');
  const c = goldenCase(id, state);
  const input: GenInput = options ? { ...c.input, options } : c.input;
  return { r: generateSync(input, INIT), input };
}

/** golden invariant violations of a variant (empty = all pass) */
function invariantsOk(v: Variant, id: Parameters<typeof goldenCase>[0], state: 'SN' | 'BY'): ReturnType<typeof checkVariant> {
  const c = goldenCase(id, state);
  // Phase C Fixer 2: noDoorSwingOverlap in every option case (kitchenMode variants included)
  const swings = doorSwingOverlaps(v).map((d) => ({ invariant: 'noOverlap' as const, variantId: v.id, unitId: d.unitId, detail: `noDoorSwingOverlap: ${d.detail}` }));
  return [...checkVariant(v, c.expect.invariants, makeProfileView(state), INIT.rules), ...swings];
}

const kitchens = (u: Unit): Room[] => u.rooms.filter((r) => r.type === 'KUECHE');
const hasDoor = (u: Unit, roomId: string): boolean => u.doors.some((d) => d.kind === 'interior' && d.between.includes(roomId));
const count = (vs: Variant[], type: Room['type']): number => vs.slice(0, 3).reduce((n, v) => n + v.floor.units.reduce((m, u) => m + u.rooms.filter((r) => r.type === type).length, 0), 0);

describe.skipIf(!PIPELINE_READY)('golden option cases (RFC 011)', () => {
  it('D4 G1 · SN – Küche „geschlossen“: geschlossene Küchen mit Tür, Invarianten, eigener Cache-Schlüssel', async () => {
    const base = await run('G1-Z2-25x13', 'SN');
    const { r } = await run('G1-Z2-25x13', 'SN', { kitchenMode: 'geschlossen' });
    expect(r.variants.length).toBeGreaterThanOrEqual(1);
    for (const v of r.variants) expect(invariantsOk(v, 'G1-Z2-25x13', 'SN').map((x) => JSON.stringify(x).slice(0, 300)), v.id).toEqual([]);
    const closed = r.variants[0]!.floor.units.flatMap((u) => kitchens(u).filter((k) => hasDoor(u, k.id)));
    expect(closed.length, 'Rang 1 hat mindestens eine geschlossene Küche mit Tür').toBeGreaterThan(0);
    expect(r.variants.map((v) => v.resultHash)).not.toEqual(base.r.variants.map((v) => v.resultHash));
  }, GOLDEN_TIMEOUT_MS);

  it('D4 G5 · BY – „Wohnküche“: jede Küche offen zum Wohn-/Essbereich (keine geschlossene Küche), Invarianten', async () => {
    const { r } = await run('G5-PH-22x22', 'BY', { kitchenMode: 'wohnkueche' });
    expect(r.variants.length).toBeGreaterThanOrEqual(1);
    for (const v of r.variants) {
      expect(invariantsOk(v, 'G5-PH-22x22', 'BY').map((x) => JSON.stringify(x).slice(0, 300)), v.id).toEqual([]);
      // a kitchen of its own is a separable bay: open to Essen/Wohnen (a second door to the Diele is allowed)
      for (const u of v.floor.units) for (const k of kitchens(u)) {
        const day = new Set(u.rooms.filter((r) => r.type === 'WOHNEN' || r.type === 'ESSEN' || r.type === 'WOHNKUECHE').map((r) => r.id));
        expect(u.openings.some((o) => o.between.includes(k.id) && o.between.some((x) => day.has(x))), `${v.id}/${u.id}: ${k.id} offen`).toBe(true);
      }
    }
  }, GOLDEN_TIMEOUT_MS);

  it('D1 G3 · SN – Abstellraum an/aus: an ⇒ Bilanz und EV-STORAGE je Wohnung; aus ⇒ weder Bilanz noch EV-STORAGE', async () => {
    // D1: "separate Räume schaden nie" – with the option off the generator may still plan a storage room (patterns
    // contain one); the option decides whether the target is checked and the storage room is preferred
    const on = await run('G3-LG-40x11', 'SN', { storage: { enabled: true } });
    const off = await run('G3-LG-40x11', 'SN', { storage: { enabled: false } });
    expect(on.r.variants.length).toBeGreaterThanOrEqual(1);
    expect(off.r.variants.length).toBeGreaterThanOrEqual(1);
    for (const v of [...on.r.variants, ...off.r.variants]) expect(invariantsOk(v, 'G3-LG-40x11', 'SN').map((x) => JSON.stringify(x).slice(0, 300)), v.id).toEqual([]);
    const v1 = on.r.variants[0]!;
    for (const u of v1.floor.units) expect(u.metrics.storage, `${u.id}: Abstellbilanz`).toBeDefined();
    expect(count(on.r.variants, 'ABSTELL')).toBeGreaterThan(0);
    const ev = (v: Variant) => [...v.report.hard, ...v.report.warnings, ...v.report.info, ...v.report.passed].filter((f) => f.ruleId === 'EV-STORAGE');
    expect(ev(v1).length, 'EV-STORAGE geprüft').toBeGreaterThan(0);
    const v0 = off.r.variants[0]!;
    for (const u of v0.floor.units) expect(u.metrics.storage, `${u.id}: Option aus ⇒ keine Bilanz`).toBeUndefined();
    // option off: a shortfall is reported as info only (severityCap), never as a warning
    expect(ev(v0).filter((f) => f.status === 'fail' && f.severity !== 'info').map((f) => f.message_de), 'Option aus ⇒ EV-STORAGE nur Hinweis').toEqual([]);
    // Fixer round 1 (D1): the ABSTELL node is optional – with the option off the instances without storage room
    // come first, so fewer storage rooms are drawn than with the option on
    // RFC 019/020 (Nutzer 04.11.2026: „Weniger Abstellräume ist nicht schlimm. Abstellräume müssen nicht per se geplant
    // werden, sondern vor allem, wenn sie sich geometrisch ergeben“): the number of storage rooms in the list is no
    // quality criterion – no count comparison between option on and off
    void count(off.r.variants, 'ABSTELL');
    // every room drawn as separate storage room („Abstellraum“/„HWR“) has a door and a usable width; open alcoves and
    // narrow spaces are labelled as niche / cupboard and counted as niche (storageNiche probe of their own room)
    for (const v of [...on.r.variants.slice(0, 3), ...off.r.variants.slice(0, 3)]) for (const u of v.floor.units) {
      for (const a of u.rooms.filter((x) => x.type === 'ABSTELL')) {
        const niche = u.probes.some((p) => p.kind === 'storageNiche' && p.roomId === a.id);
        // Fixer 2: a large open alcove is a „Dielennische (offen)“ (no door, no storage credit: niche probe without area)
        if (niche) expect(['Abstellnische', 'Einbauschrank', 'Dielennische (offen)'], `${v.id}/${a.id}`).toContain(a.label_de);
        else {
          // Fixer 2 type limits: a room with a door deeper than an Einbauschrank (0,65 m) is an Abstellraum
          expect(hasDoor(u, a.id), `${v.id}/${a.id} ${a.label_de}: Tür`).toBe(true);
          expect(a.minWidth, `${v.id}/${a.id} ${a.label_de}: Breite`).toBeGreaterThan(650);
        }
      }
    }
  }, GOLDEN_TIMEOUT_MS);

  it('D1 G1 · SN – HWR „bevorzugt“: das HWR trägt die Bezeichnung „HWR“, EV-HWR prüft es (Gerätefläche, Wasseranschluss)', async () => {
    const { r } = await run('G1-Z2-25x13', 'SN', { storage: { hwr: 'prefer' } });
    expect(r.variants.length).toBeGreaterThanOrEqual(1);
    const hwrs = r.variants.flatMap((v) => v.floor.units.flatMap((u) => u.rooms.filter((x) => x.variant === 'HWR').map((x) => ({ v, u, x }))));
    expect(hwrs.length, 'mindestens ein HWR in den Varianten').toBeGreaterThan(0);
    for (const { v, x } of hwrs) {
      expect(x.label_de).toBe('HWR');
      const f = [...v.report.hard, ...v.report.warnings, ...v.report.info, ...v.report.passed].filter((y) => y.ruleId === 'EV-HWR' && y.elementIds.includes(x.id));
      expect(f.length, `${v.id}/${x.id}: EV-HWR geprüft`).toBeGreaterThan(0);
    }
    for (const v of r.variants) expect(invariantsOk(v, 'G1-Z2-25x13', 'SN').map((y) => JSON.stringify(y).slice(0, 300)), v.id).toEqual([]);
  }, GOLDEN_TIMEOUT_MS);

  it('D2 G1 · SN – „Durchgangszimmer vermeiden“ aus: C-H3 nie hart für Individualräume, Invarianten', async () => {
    const { r } = await run('G1-Z2-25x13', 'SN', { avoidPassThrough: false });
    expect(r.variants.length).toBeGreaterThanOrEqual(1);
    for (const v of r.variants) {
      expect(invariantsOk(v, 'G1-Z2-25x13', 'SN').map((x) => JSON.stringify(x).slice(0, 300)), v.id).toEqual([]);
      expect(v.report.hard.filter((f) => f.ruleId === 'C-H3').map((f) => f.message_de), v.id).toEqual([]);
    }
  }, GOLDEN_TIMEOUT_MS);

  it('D5 G2 · SN – Schacht folgt dem Bad: jede Wohnung hat einen eigenen Schacht, ≥ 65 % der Bäder der Top-3 am Schacht, Invarianten', async () => {
    // Phase B round 2: wet-led shaft plans (gen/floor planShaftsAtWet) compete with the default plan in the ranking
    const { r } = await run('G2-Z3-30x12.5', 'SN');
    expect(r.variants.length).toBeGreaterThanOrEqual(3);
    const gap = (a: { x0: number; y0: number; x1: number; y1: number }, b: typeof a) =>
      Math.max(0, b.x0 - a.x1, a.x0 - b.x1) + Math.max(0, b.y0 - a.y1, a.y0 - b.y1);
    let baths = 0;
    let atShaft = 0;
    for (const v of r.variants.slice(0, 3)) {
      expect(invariantsOk(v, 'G2-Z3-30x12.5', 'SN').map((x) => JSON.stringify(x).slice(0, 300)), v.id).toEqual([]);
      const shafts = new Map(v.floor.shafts.map((s) => [s.id, s.rect]));
      for (const u of v.floor.units) {
        expect(u.shaftIds.length, `${v.id}/${u.id}: eigener Schacht`).toBeGreaterThan(0);
        const own = u.shaftIds.map((id) => shafts.get(id)!);
        for (const b of u.rooms.filter((x) => x.type === 'BAD')) {
          baths++;
          if (b.axisRects.some((q) => own.some((s) => gap(q, s) <= 250))) atShaft++;
        }
      }
    }
    expect(atShaft / baths, `${atShaft}/${baths} Bäder am Schacht`).toBeGreaterThanOrEqual(0.65);
    expect(r.variants[0]!.trace.some((t) => t.code === 'SHAFT_PLAN_WET' || t.code === 'SHAFT_PLAN')).toBe(true);
  }, GOLDEN_TIMEOUT_MS);

  it('D3 alle Fälle der Optionen: kein WC über 3,8 m² und keine WC-Breite unter 1,20 m (übersprungen, solange kein WC erzeugt wird)', async (ctx) => {
    // Fixer round 2 (review): the golden plates yield no 4-Zi unit (AP-5: no 4-Zi derivation in the oversized slots,
    // also not with a 4-Zi-only mix), so no WC is generated – the test reports itself as skipped instead of passing
    // on zero rooms. The limits are covered by the zone search (EV-WC-MAX hard) and src/rules/checks/options.test.ts.
    let n = 0;
    for (const [id, st, o] of [['G1-Z2-25x13', 'SN', { kitchenMode: 'geschlossen' }], ['G2-Z3-30x12.5', 'SN', undefined]] as const) {
      const { r } = await run(id, st, o);
      for (const v of r.variants) for (const u of v.floor.units) for (const w of u.rooms.filter((x) => x.type === 'WC')) {
        n++;
        expect(w.areaNet, `${id}/${v.id}/${w.id} Fläche`).toBeLessThanOrEqual(3.8 + 1e-9);
        expect(w.minWidth, `${id}/${v.id}/${w.id} Breite`).toBeGreaterThanOrEqual(1200 - 1);
      }
    }
    if (n === 0) ctx.skip('kein WC in den Varianten (4-Zi-Ableitung fehlt, AP-5) – D3 nur regelseitig geprüft');
  }, GOLDEN_TIMEOUT_MS);

  it('D2 G1 · SN – Balkontür am Schlafzimmer macht es nicht zum Durchgangszimmer (erzeugtes Geschoss)', async () => {
    // Fixer round 2 (review): the generator attaches the Freisitz to the living room only (template edge w–f); the
    // bedroom balcony door is added to the access graph of the generated rank-1 floor and C-H3 is evaluated on it
    const { generateSync } = await import('@/gen/pipeline');
    const { RULES, makeFinding, profileView, resolveProfileForInput, loadBundledData } = await import('@/rules');
    const c = goldenCase('G1-Z2-25x13', 'SN');
    const r = generateSync(c.input, INIT);
    const v = r.variants[0]!;
    const P = profileView(resolveProfileForInput(loadBundledData(), c.input));
    const rule = RULES.find((x) => x.id === 'C-H3')!;
    const unitGraphs = Object.fromEntries(v.floor.units.map((u) => [u.id, structuredClone(u.graphs)]));
    let added = 0;
    for (const u of v.floor.units) {
      const fs = u.freisitz[0];
      const bed = u.rooms.find((x) => x.type === 'SCHLAFEN');
      if (!fs || !bed) continue;
      unitGraphs[u.id]!.access.edges.push({ id: `ge:test:${bed.id}:${fs.id}`, a: bed.id, b: fs.id, kind: 'door', path: [] });
      added++;
    }
    expect(added, 'Schlafzimmer mit Balkontür').toBeGreaterThan(0);
    const ri = { input: c.input, plate: null as never, floor: v.floor as never, precheck: null as never, unitGraphs, floorGraph: v.floor.floorGraph, escape: [] };
    const out = rule.check(ri, P).map((o) => makeFinding(rule, P, o));
    expect(out.length).toBeGreaterThan(0);
    expect(out.filter((f) => f.status === 'fail').map((f) => f.message_de)).toEqual([]);
  }, GOLDEN_TIMEOUT_MS);
});
