/**
 * Dok. 53, Etappe E0: Prüfregeln auf dem ausgelieferten DTO (host/dtoChecks.ts) an Mickten (Staging-Projekt, Nutzer-
 * Screenshots 6–9 vom 16.11.2026) und Leipziger 1 B0. Eingaben wie sie der Server je Block baut (blockToGenInputs, mit
 * Knickdaten); erzeugt aus uebergabe_2026-11-15/daten/staging-anderes-projekt/objs-mickten-b{0,1}.json.
 *
 *  b0-k0  Bild 6: Schlauch der Wohnküche neben der Diele (Generator, Stand 00ba8b5) – mit 30244ce behoben
 *  b0-k1  Bild 9: schiefe Ecke Δ −7,4°, Diele wird Keil/Streifen, Möbel/Balkon/Türen verzerrt (Rückdrehen) – mit E3 (Bauteilmodell) behoben
 *  b0-k6  Bild 8: schiefe Ecke Δ −3,0°, WC und Diele trapezförmig, Diele schmaler als 1,25 m (Rückdrehen)
 *  b0-k8  Bild 7: Streifen des Bads unter der Diele (Generator) – behoben 17.11.2026 (Netto-Streifenprüfung, Stich-Kürzung)
 *  b1-k2  Schlauch der Wohnküche (Generator) – offen: ohne ihn bliebe nur eine Diele von 18 m² (Wohnküche im Schenkel des L-Felds)
 *  b1-k3  Dielenarm 1,0 m zur Schlafzimmertür, Bad-Streifen (Generator) – behoben 17.11.2026
 *
 * „vor“ = rechtwinkliger Generatorplan (placeDTO ohne Knick), „nach“ = ausgeliefert (placeDTO mit Knick). Die Ist-Zahlen
 * dürfen nur sinken; offene Zielzustände stehen als it.fails (E3 bzw. Zonen-Suche).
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
/**
 * Ist nach Dok. 53 E1/E3 (Bauteile starr, Stufen der Lagenwahl, Bauteilmodell), ausgeliefertes DTO: TUER, WAND, STREIFEN, RECHTWINKLIG,
 * TRAPEZ; null = keine Variante ausgeliefert. b0-k6: Stufe 2 (Diele 2,7–3° trapezförmig, als Befund im Bericht). b0-k1: Stufe 4
 * (Bauteilmodell, E3, 17.11.2026; vorher Stufe 3 mit 2/6/2/7/3). B0 k8 und B1 k3 nach der Netto-Streifenprüfung der Zonen-Suche.
 * E0 (17.11.2026, 5e9e871): b0-k1 2/6/2/7/3, b0-k6 4/12/1/6/3, leipziger1-b0 0/2/0/16/1.
 */
const IST: Record<string, [number, number, number, number, number] | null> = {
  'b0-k0': [0, 0, 0, 0, 0],
  'b0-k1': [0, 0, 0, 0, 0],
  'b0-k6': [0, 0, 0, 0, 1],
  'b0-k8': [0, 0, 0, 0, 0],
  'b1-k2': [0, 0, 1, 0, 0],
  'b1-k3': [0, 0, 0, 0, 0],
  'leipziger1-b0': [0, 0, 0, 0, 0],
};
const RULES: DtoRuleId[] = ['TUER', 'WAND', 'STREIFEN', 'RECHTWINKLIG', 'TRAPEZ'];

type Measured = { vor: ReturnType<typeof checkPlanDTO>; nach: ReturnType<typeof checkPlanDTO> | null; notice: string | null; stage2: boolean; stage: number | null };
const memo = new Map<string, Measured>();
function measure(name: string): Measured {
  const hit = memo.get(name);
  if (hit) return hit;
  const f = fx(CASES[name]!);
  const skew = f.skew?.length ? f.skew : undefined;
  const run = (accept: ReturnType<typeof skewAcceptor>) => {
    resetDeriveMemo();
    const res = generate({ ...f.input, pipeline: 'v2' } as never, { caches: newCaches(), ...(accept ? { accept } : {}) } as never);
    return resultToDTO(res, IDENTITY_FRAME, { buildingId: '', blockIndex: 0, attribution: null, maxVariants: 1 });
  };
  // „vor“: rechtwinkliger Generatorplan ohne Auswahl nach dem Zurückdrehen; „nach“: wie der Server (skewAcceptor, placeDTO mit Knick)
  const accept = skewAcceptor(f.frame, skew);
  const rawRect = run(null);
  const raw = accept ? run(accept) : rawRect;
  const vor = placeDTO<FloorPlanDTO>(rawRect, f.frame).variants[0];
  const placed = placeDTO<FloorPlanDTO>(raw, f.frame, skew);
  const nach = placed.variants[0];
  expect(vor, `${name}: kein rechtwinkliger Plan`).toBeTruthy();
  const stage2 = !!nach?.findings.some((f) => /Stufe 2/.test(f.title));
  const out = { vor: checkPlanDTO(vor!), nach: nach ? checkPlanDTO(nach) : null, notice: placed.notice_de, stage2, stage: nach?.skewStage ?? null };
  memo.set(name, out);
  return out;
}
const fmt = (vs: ReturnType<typeof checkPlanDTO>) => vs.map((x) => `${x.rule}/${x.code} ${x.where}: ${x.detail}`).join('\n');
const only = (vs: ReturnType<typeof checkPlanDTO>, ...rules: DtoRuleId[]) => vs.filter((x) => rules.includes(x.rule));

describe('Mickten/Leipziger 1: Prüfregeln auf dem ausgelieferten DTO (Dok. 53 E0/E1)', () => {
  it('Ist-Zahlen je Regel werden nicht schlechter; ohne Plan nur mit SKEW-UNSAFE', () => {
    const worse: string[] = [];
    for (const name of Object.keys(CASES)) {
      const m = measure(name);
      const ist = IST[name];
      if (!m.nach) {
        if (ist) worse.push(`${name}: kein Plan (${m.notice})`);
        continue;
      }
      const c = countByRule(m.nach);
      RULES.forEach((r, i) => { if (c[r] > (ist?.[i] ?? 0)) worse.push(`${name} ${r}: ${c[r]} > ${ist?.[i] ?? 0}`); });
    }
    expect(worse, worse.join('\n')).toEqual([]);
  }, 1_200_000);

  it('Ursache Bild 8/9 (E0): der rechtwinklige Generatorplan hat weder Streifen noch Trapez-Nebenräume – sie entstanden beim Rückdrehen', () => {
    for (const name of ['b0-k1', 'b0-k6', 'leipziger1-b0']) {
      const { vor } = measure(name);
      expect(vor, `${name} vor dem Rückdrehen\n${fmt(vor)}`).toEqual([]);
    }
  }, 1_200_000);

  it('Bild 6 (B0 k0, ohne Knick): kein Wohnküchen-Schlauch mehr (30244ce), alle Regeln eingehalten', () => {
    const { nach } = measure('b0-k0');
    expect(nach, fmt(nach ?? [])).toEqual([]);
  }, 600_000);

  // ---- E1: was ausgeliefert wird, hält alle Regeln; Mickten B0 k1/k6 lassen sich mit den Grundrissen des Generators nicht starr
  // zurückdrehen (Ketten aus Diele/WC/Abstell/Bad zwischen beiden Schenkeln, Flächenverlust des spitzen Gelenks über 10 %) und werden
  // als SKEW-UNSAFE gemeldet statt verzerrt ausgeliefert
  it('E3: Bild 9 (B0 k1) mit Plan aus Stufe 4 (Bauteilmodell statt Übergang Stufe 3)', () => {
    const { nach, stage } = measure('b0-k1');
    expect(nach, 'kein Plan').toBeTruthy();
    expect(stage).toBe(4);
  }, 600_000);
  it('Ziel E1: Bild 8 (B0 k6) mit Plan; Stufe 2: nur die Diele trapezförmig (Befund), sonst keine Verstöße', () => {
    const { nach, stage2 } = measure('b0-k6');
    expect(nach, 'kein Plan').toBeTruthy();
    expect(nach!.filter((x) => !(x.rule === 'TRAPEZ' && (x.code === 'DIELE' || x.code === 'FLUR'))), fmt(nach!)).toEqual([]);
    if (nach!.some((x) => x.rule === 'TRAPEZ')) expect(stage2).toBe(true);
  }, 600_000);
  it('Ziel E1: Leipziger 1 B0 ohne Verstöße (Möbel/Balkon starr, WC rechtwinklig)', () => {
    const { nach } = measure('leipziger1-b0');
    expect(nach, 'kein Plan').toBeTruthy();
    expect(nach, fmt(nach ?? [])).toEqual([]);
    expect(measure('leipziger1-b0').stage).toBe(1);
  }, 600_000);
  it('Ziel E3: Bild 9 (B0 k1) mit regelsicherem Plan (Bauteilmodell)', () => {
    expect(measure('b0-k1').nach).toEqual([]);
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
