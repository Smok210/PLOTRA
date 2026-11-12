/**
 * Riegel-Endwohnung (Nutzer 02.11.2026, aus „Variante A“ und den Büroskizzen; Muster Z2-5Zi-ENDE-c): auf der
 * Golden-Platte G1 (SN, nur 5 Zi) entstehen beide Endwohnungen aus dem Muster, ohne Gesetzesverstoß und mit allen
 * Golden-Invarianten (u. a. shaftReach, noDurchgangszimmer). Zielwerte: Flur lichte Breite 1,10–1,25 m (+ 0,10 m
 * Toleranz); Schlafen ≤ 22 m², nicht bis zur Südseite und ein Rechteck; Wohnen/Essen ein Rechteck (keine Innenecke);
 * das Zimmer am Flurende übernimmt das Flurstück (Rechteck); Abstellraum nicht an der Fassade; WC und Küche am Schacht
 * des Treppenhauses; drei Zimmer.
 *
 * G1-BY: bekannte Lücke – dort wird der Endslot von der Stirnseite der Kerbe erschlossen (Wohnungstür in der
 * Unterkante der Kerbe statt in der Kerbenflanke); das Muster verlangt den Seiteneingang (requires SIDE_ENTRY).
 */
import { describe, expect, it } from 'vitest';
import type { GenInput, UnitTypeKey, WorkerInitData } from '@/model';
import { makeProfileView, makeRulesJson, makeStateProfiles } from '../fixtures/builders';
import { ALL_INVARIANTS, goldenCase } from '../golden/fixtures';
import { checkVariant } from '../golden/invariants';
import { NOT_READY_REASON, PIPELINE_READY } from './ready';

const INIT: WorkerInitData = { rules: makeRulesJson(), stateProfiles: makeStateProfiles() };
// the Riegel end pattern is drawn for the Zweispänner core without lift – tested without the office lift rule (RFC 017 E3)
const only5Zi = (input: GenInput): GenInput => ({ ...input, mix: [{ unitType: '5Zi' as UnitTypeKey, share: 1 }], options: { ...input.options, liftFromStoreys: null } });
const PATTERN = 'Z2-5Zi-ENDE-c';
/** RFC 017: the loggia variant (Wohnen as L around the Eckloggia) counts as the pattern; its Wohnen is no rectangle */
const isPattern = (id: string) => id === PATTERN || id === `${PATTERN}-LO`;
/** a room is a rectangle up to a shaft or pier notch: its axis rects fill ≥ 95 % of their bounding box */
const rectangular = (rs: readonly { x0: number; y0: number; x1: number; y1: number }[]): boolean => {
  const a = rs.reduce((s, q) => s + (q.x1 - q.x0) * (q.y1 - q.y0), 0);
  const bb = (Math.max(...rs.map((q) => q.x1)) - Math.min(...rs.map((q) => q.x0))) * (Math.max(...rs.map((q) => q.y1)) - Math.min(...rs.map((q) => q.y0)));
  return a >= 0.95 * bb;
};

describe.skipIf(!PIPELINE_READY)('Riegel-Endwohnung (G1 SN, 5 Zi)', () => {
  it.skip('BEKANNTE LÜCKE (harte Höchstfläche 05.11.2026, Z2-5Zi-ENDE-c; Dok. 41): beide Endwohnungen aus dem Muster: Flurbreite, Schlafen und Wohnen als Rechtecke, Abstellraum innen, drei Zimmer', async () => {
    const { generateSync } = await import('@/gen/pipeline');
    const r = generateSync(only5Zi(goldenCase('G1-Z2-25x13', 'SN').input), INIT);
    const v = r.variants.find((x) => x.floor.units.filter((u) => isPattern(u.patternId)).length === 2);
    expect(v, 'Variante mit zwei Endwohnungen nach dem Muster').toBeDefined();
    if (!v) return;
    const P = makeProfileView('SN');
    expect(v.report.hard.filter((f) => f.basis === 'statute').map((f) => f.ruleId)).toEqual([]);
    expect(checkVariant(v, ALL_INVARIANTS, P, INIT.rules)).toEqual([]);
    for (const u of v.floor.units.filter((x) => isPattern(x.patternId))) {
      const of = (t: string) => u.rooms.filter((x) => x.type === t);
      const loggia = u.patternId.endsWith('-LO');
      for (const fl of of('FLUR')) {
        expect(fl.minWidth, `${u.id} Flur`).toBeGreaterThanOrEqual(1100);
        expect(fl.minWidth, `${u.id} Flur`).toBeLessThanOrEqual(1350);
      }
      for (const t of ['SCHLAFEN', 'ZIMMER', ...(loggia ? [] : ['WOHNEN'])]) for (const x of of(t)) expect(rectangular(x.axisRects), `${u.id} ${t} ein Rechteck`).toBe(true);
      for (const x of of('SCHLAFEN')) expect(x.areaNet, `${u.id} Schlafen`).toBeLessThanOrEqual(22);
      // WC am Schacht des Treppenhauses, die Küche teilt ihn (Spüle ≤ 2 m)
      for (const x of of('WC')) expect(u.metrics.shaftDistances[x.id] ?? 0, `${u.id} WC`).toBeLessThanOrEqual(1000);
      for (const x of of('KUECHE')) expect(u.metrics.shaftDistances[x.id] ?? 0, `${u.id} Küche`).toBeLessThanOrEqual(2000);
      for (const a of of('ABSTELL')) expect(a.facadeLength, `${u.id} Abstellraum an der Fassade`).toBe(0);
      expect(of('ZIMMER').length).toBe(3);
    }
    expect(v.report.hard.filter((f) => f.ruleId === 'C-H3').map((f) => f.message_de)).toEqual([]);
  }, 120_000);

  it('Dreispänner 4 + 2 + 4 (G1 BY, Erkundung): Endwohnungen Z3-4Zi-ENDE-a, 2-Zi-Mitte, Rechtecke, Proportionen', async () => {
    const { generateSync } = await import('@/gen/pipeline');
    // generated; without exploration the selection drops it while a variant without severe deviation exists – the
    // circulation share (≈ 14,5 %, Dielenarm instead of a Wohnküche arm) is the open trade-off (CLAUDE.md, Stand)
    const r = generateSync({ ...goldenCase('G1-Z2-25x13', 'BY').input, nVariants: 30, exploration: true }, INIT);
    // RFC 017: the loggia variant (Z3-4Zi-ENDE-a-LO, L-shaped Wohnküche around the Eckloggia) counts as the pattern; its
    // Wohnküche is no rectangle (the loggia details are checked in eckloggia.test.ts)
    const base = (id: string) => /^Z3-4Zi-ENDE-a(-k[ng]|-LO)?$/.test(id);
    const v = r.variants.find((x) => x.floor.units.filter((u) => base(u.patternId)).length === 2 && x.floor.units.some((u) => u.unitType === '2Zi'));
    expect(v, 'Variante 4 + 2 + 4 mit zwei Dreispänner-Endwohnungen').toBeDefined();
    if (!v) return;
    expect(v.report.hard.filter((f) => f.basis === 'statute').map((f) => f.ruleId)).toEqual([]);
    expect(checkVariant(v, ALL_INVARIANTS, makeProfileView('BY'), INIT.rules)).toEqual([]);
    for (const u of v.floor.units.filter((x) => base(x.patternId))) {
      // Zielwert 4 Zi ≤ 105 m² (+ 2 m² Toleranz)
      expect(u.rooms.reduce((a, x) => a + x.areaNet, 0), `${u.id} Fläche`).toBeLessThanOrEqual(107);
      const loggia = u.patternId.endsWith('-LO');
      for (const x of u.rooms.filter((q) => ['SCHLAFEN', 'ZIMMER', ...(loggia ? [] : ['WOHNKUECHE'])].includes(q.type))) expect(rectangular(x.axisRects), `${u.id} ${x.type} ein Rechteck`).toBe(true);
      for (const x of u.rooms.filter((q) => q.type === 'SCHLAFEN' || q.type === 'ZIMMER')) {
        const r0 = x.axisRects[0]!;
        const w = r0.x1 - r0.x0;
        const h = r0.y1 - r0.y0;
        expect(Math.max(w, h) / Math.min(w, h), `${u.id} ${x.type} Proportion`).toBeLessThanOrEqual(1.9);
      }
    }
  }, 180_000);
});

if (!PIPELINE_READY) describe.skip(`Riegel-Endwohnung: ${NOT_READY_REASON}`, () => {});
