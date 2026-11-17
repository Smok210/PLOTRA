/**
 * Dok. 53, Etappe E0: Prüfregeln auf dem ausgelieferten DTO (host/dtoChecks.ts) an Mickten (Staging-Projekt, Nutzer-
 * Screenshots 6–9 vom 16.11.2026) und Leipziger 1 B0. Eingaben wie sie der Server je Block baut (blockToGenInputs, mit
 * Knickdaten); erzeugt aus uebergabe_2026-11-15/daten/staging-anderes-projekt/objs-mickten-b{0,1}.json.
 *
 *  b0-k0  Bild 6: Schlauch der Wohnküche neben der Diele (Generator, Stand 00ba8b5) – mit 30244ce behoben
 *  b0-k1  Bild 9: schiefe Ecke Δ −7,4°, Diele wird Keil/Streifen, Möbel/Balkon/Türen verzerrt (Rückdrehen)
 *  b0-k6  Bild 8: schiefe Ecke Δ −3,0°, WC und Diele trapezförmig, Diele schmaler als 1,25 m (Rückdrehen)
 *  b0-k8  Bild 7: Streifen des Bads unter der Diele (Generator) – behoben 17.11.2026 (Netto-Streifenprüfung, Stich-Kürzung)
 *  b1-k2  Schlauch der Wohnküche (Generator) – offen: ohne ihn bliebe nur eine Diele von 18 m² (Wohnküche im Schenkel des L-Felds)
 *  b1-k3  Dielenarm 1,0 m zur Schlafzimmertür, Bad-Streifen (Generator) – behoben 17.11.2026
 *
 * „vor“ = rechtwinkliger Generatorplan (placeDTO ohne Knick), „nach“ = ausgeliefert (placeDTO mit Knick). Die Ist-Zahlen
 * dürfen nur sinken; die Zielzustände stehen als it.fails und werden mit E1 (Rückdrehen) bzw. der Zonen-Suche umgedreht.
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { checkPlanDTO, countByRule, generate, newCaches, placeDTO, resetDeriveMemo, resultToDTO, IDENTITY_FRAME, skewAcceptor, type DtoRuleId, type FloorPlanDTO, type SkewBend } from '@/host';
import type { BlockFrame } from '@/host';

type Fx = { input: Record<string, unknown>; frame: BlockFrame; skew: SkewBend[] };
const fx = (p: string): Fx => JSON.parse(readFileSync(fileURLToPath(new URL(`../fixtures/${p}`, import.meta.url)), 'utf8'));
const CASES: Record<string, string> = {
  'b0-k0': 'mickten/mickten-b0-k0.skew.json',
  'b0-k1': 'mickten/mickten-b0-k1.skew.json',
  'b0-k6': 'mickten/mickten-b0-k6.skew.json',
  'b0-k8': 'mickten/mickten-b0-k8.skew.json',
  'b1-k2': 'mickten/mickten-b1-k2.skew.json',
  'b1-k3': 'mickten/mickten-b1-k3.skew.json',
  'leipziger1-b0': 'leipziger1/leipziger1-b0.skew.json',
};
/** Ist 17.11.2026 (Basis 5e9e871; B0 k8 und B1 k3 nach der Netto-Streifenprüfung der Zonen-Suche), ausgeliefertes DTO: TUER, WAND, STREIFEN, RECHTWINKLIG, TRAPEZ */
const IST: Record<string, [number, number, number, number, number]> = {
  'b0-k0': [0, 0, 0, 0, 0],
  'b0-k1': [2, 6, 2, 7, 3],
  'b0-k6': [4, 12, 1, 6, 3],
  'b0-k8': [0, 0, 0, 0, 0],
  'b1-k2': [0, 0, 1, 0, 0],
  'b1-k3': [0, 0, 0, 0, 0],
  'leipziger1-b0': [0, 2, 0, 16, 1],
};
const RULES: DtoRuleId[] = ['TUER', 'WAND', 'STREIFEN', 'RECHTWINKLIG', 'TRAPEZ'];

const memo = new Map<string, { vor: ReturnType<typeof checkPlanDTO>; nach: ReturnType<typeof checkPlanDTO> }>();
function measure(name: string) {
  const hit = memo.get(name);
  if (hit) return hit;
  const f = fx(CASES[name]!);
  resetDeriveMemo();
  const skew = f.skew?.length ? f.skew : undefined;
  const accept = skewAcceptor(f.frame, skew);
  const res = generate({ ...f.input, pipeline: 'v2' } as never, { caches: newCaches(), ...(accept ? { accept } : {}) } as never);
  const raw = resultToDTO(res, IDENTITY_FRAME, { buildingId: '', blockIndex: 0, attribution: null, maxVariants: 1 });
  const vor = placeDTO<FloorPlanDTO>(raw, f.frame).variants[0];
  const nach = placeDTO<FloorPlanDTO>(raw, f.frame, skew).variants[0];
  expect(vor && nach, `${name}: kein Plan`).toBeTruthy();
  const out = { vor: checkPlanDTO(vor!), nach: checkPlanDTO(nach!) };
  memo.set(name, out);
  return out;
}
const fmt = (vs: ReturnType<typeof checkPlanDTO>) => vs.map((x) => `${x.rule}/${x.code} ${x.where}: ${x.detail}`).join('\n');
const only = (vs: ReturnType<typeof checkPlanDTO>, ...rules: DtoRuleId[]) => vs.filter((x) => rules.includes(x.rule));

describe('Mickten/Leipziger 1: Prüfregeln auf dem ausgelieferten DTO (Dok. 53 E0)', () => {
  it('Ist-Zahlen je Regel werden nicht schlechter', () => {
    const worse: string[] = [];
    for (const name of Object.keys(CASES)) {
      const c = countByRule(measure(name).nach);
      RULES.forEach((r, i) => { if (c[r] > IST[name]![i]!) worse.push(`${name} ${r}: ${c[r]} > ${IST[name]![i]}`); });
    }
    expect(worse, worse.join('\n')).toEqual([]);
  }, 600_000);

  it('Ursache Bild 8/9: der rechtwinklige Generatorplan hat weder Streifen noch Trapez-Nebenräume – sie entstehen beim Rückdrehen', () => {
    for (const name of ['b0-k1', 'b0-k6', 'leipziger1-b0']) {
      const { vor, nach } = measure(name);
      expect(vor, `${name} vor dem Rückdrehen\n${fmt(vor)}`).toEqual([]);
      expect(only(nach, 'TRAPEZ').length, name).toBeGreaterThan(0);
    }
    expect(only(measure('b0-k1').nach, 'STREIFEN').length).toBeGreaterThan(0);
    expect(only(measure('b0-k6').nach, 'STREIFEN').length).toBeGreaterThan(0);
  }, 600_000);

  it('Bild 6 (B0 k0, ohne Knick): kein Wohnküchen-Schlauch mehr (30244ce), alle Regeln eingehalten', () => {
    const { nach } = measure('b0-k0');
    expect(nach, fmt(nach)).toEqual([]);
  }, 600_000);

  // ---- Zielzustände (E1 bzw. Zonen-Suche): heute verletzt
  it.fails('Ziel E1: Bild 9 (B0 k1) ohne Verstöße', () => {
    const { nach } = measure('b0-k1');
    expect(nach, fmt(nach)).toEqual([]);
  }, 600_000);
  it.fails('Ziel E1: Bild 8 (B0 k6) ohne Verstöße', () => {
    const { nach } = measure('b0-k6');
    expect(nach, fmt(nach)).toEqual([]);
  }, 600_000);
  it.fails('Ziel E1: Leipziger 1 B0 ohne Verstöße (Möbel/Balkon starr, WC rechtwinklig)', () => {
    const { nach } = measure('leipziger1-b0');
    expect(nach, fmt(nach)).toEqual([]);
  }, 600_000);
  it('Generator: Bild 7 (B0 k8) ohne Bad-Streifen unter der Diele', () => {
    const { vor } = measure('b0-k8');
    expect(only(vor, 'STREIFEN'), fmt(vor)).toEqual([]);
  }, 600_000);
  it('Generator: B1 k3 ohne Dielenarm schmaler als 1,25 m und ohne Bad-Streifen', () => {
    const { vor } = measure('b1-k3');
    expect(only(vor, 'STREIFEN'), fmt(vor)).toEqual([]);
  }, 600_000);
  // offen: die Wohnküche liegt im Schenkel des L-Felds weit vom Eingang; ohne den Schlauch entlang des Gangs findet die Zonen-Suche nur
  // einen Grundriss mit 2,45 m tiefer Diele von 18 m² (Kosten 15,0 gegen 11,9) – Nachbarn dürfen nicht schlechter werden
  it.fails('Ziel Generator: B1 k2 ohne Wohnküchen-Schlauch', () => {
    const { vor } = measure('b1-k2');
    expect(only(vor, 'STREIFEN'), fmt(vor)).toEqual([]);
  }, 600_000);
});
