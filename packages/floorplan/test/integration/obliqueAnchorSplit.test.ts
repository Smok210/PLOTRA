/**
 * P2 – Leistungs- und Verankerungs-Fix für schiefe Ecken (Baukörper mit nicht-rechtwinkligen Knicken, der reale
 * Parzellenfall). Vor dem Fix ließ `splitObliqueCorners` die verankerte Teilung an jeder schiefen Ecke fallen
 * (`teilung: undefined`): jeder Abschnitt lief in die VOLLE freie Suche (≤ 12 Grundgerüste × 6 Partitionen, ~180 s –
 * die „12 Grundgerüste pro Abschnitt“, die der Nutzer sah). Dieser Test weist nach, dass die Teilung die schiefe
 * Teilung überlebt: jeder Kern/jedes Feld wird dem Teilstück seines Arms zugeordnet (Schwerpunkt-Projektion), sodass
 * jeder Abschnitt mit fixedCores + anchoredDivision verankert plant – ≈ 1 Grundgerüst statt 12.
 *
 * Gefahren über den PRODUKTIONSPFAD: createNodeGenerator / worker-orchestratorCore (wie apps/api über
 * createServerGenerator), nicht generateSync. Die Teilung ist self-consistent (je Arm aus dem Generator selbst
 * abgeleitet, exakt der Datenfluss Engine → Teilung → Adapter), nicht aus Magie-Koordinaten.
 */
import * as Comlink from 'comlink';
import { afterEach, describe, expect, it } from 'vitest';
import type { GenInput, Rect, WorkerInitData } from '@/model';
import { resolveBudget } from '@/core';
import { profileView, resolveProfileForInput } from '@/rules';
import { analysePlate, enumerateSkeletons, partitionSkeleton, precheck } from '@/gen/floor';
import { createGeneratorWith, type Generator } from '@/worker/orchestratorCore';
import { createWorkerApi } from '@/worker/api';
import { deps } from '@/worker/deps';
import {
  blockToGenInputs, planToBuilding, ZI_TO_ENGINE_UNIT,
  type AdapterResult, type BlockFrame, type BlockGeometry, type ProjectSettings, type PtM, type Teilung, type TeilungCore, type TeilungField,
} from '@/host';
import { makeRulesJson, makeStateProfiles } from '../fixtures/builders';

const INIT: WorkerInitData = { rules: makeRulesJson(), stateProfiles: makeStateProfiles() };

/** real worker API behind a same-thread MessageChannel – the production orchestrator path (vgl. anchoredFallbackPool). */
function realPoolFactory(): () => Worker {
  return () => {
    const ch = new MessageChannel();
    Comlink.expose(createWorkerApi(), ch.port1 as unknown as Comlink.Endpoint);
    return ch.port2 as unknown as Worker;
  };
}

const ARM_L = 30;          // m – Armlänge je Abschnitt (langer realer Riegel)
const W = 13;              // m – Gebäudetiefe

/**
 * Self-consistent Teilung EINES bereits geteilten Abschnitts: bestes freies Grundgerüst + beste Partition dieses
 * Abschnitts, Kerne (Grundgerüst) und Felder (Partition) in GEBÄUDE-LOKALE Meter über den Rahmen des Abschnitts
 * zurückgerechnet. So entsteht genau der Datenfluss Engine → Teilung (nur hier aus dem Generator selbst), und die
 * Teilung passt exakt auf den tatsächlichen (an der Ecke gekappten) Abschnitt – keine Magie-Koordinaten.
 */
function anchorsFromPart(input: GenInput, frame: BlockFrame, tag: string): { cores: TeilungCore[]; fields: TeilungField[] } {
  const P = profileView(resolveProfileForInput(INIT, input));
  const budget = resolveBudget(input.effort, input.budgetOverride);
  const plate = analysePlate(input, P);
  const pre = precheck(plate, input, P);
  const sk = enumerateSkeletons(plate, pre, P, input, { ...budget, maxSkeletons: 1 }).skeletons[0]!;
  expect(sk, `Grundgerüst ${tag}`).toBeTruthy();
  const part = partitionSkeleton(sk, plate, P, input.mix, { K: budget.maxPartitionsPerSkeleton, pass: 1 }).partitions[0]!;
  expect(part, `Partition ${tag}`).toBeTruthy();
  const rectToBL = (r: Rect): PtM[] => ([[r.x0, r.y0], [r.x1, r.y0], [r.x1, r.y1], [r.x0, r.y1]] as const).map(([x, y]) => planToBuilding({ x, y }, frame));
  const cores: TeilungCore[] = sk.cores.map((c, i) => ({ id: `k_${tag}_${i}`, kind: c.baustein.lift ? 'stair+lift' : 'stair', rect: rectToBL(c.rect) }));
  const fields: TeilungField[] = part.slots.map((s, i) => ({
    id: `f_${tag}_${i}`, coreId: cores[0]?.id ?? `k_${tag}_0`,
    unitType: ZI_TO_ENGINE_UNIT[s.unitType], rects: [rectToBL(s.bbox)], nominalAreaM2: 0,
  }));
  return { cores, fields };
}

/** Schiefe L (Arm1 waagerecht, Arm2 um 45° gedreht – deutlich nicht-rechtwinklig, der reale Parzellenfall), ohne Teilung. */
function obliqueBlock(): BlockGeometry {
  const A: PtM = { x: 0, y: 0 };
  const B: PtM = { x: ARM_L, y: 0 };
  const th = (45 * Math.PI) / 180;
  const C: PtM = { x: B.x + Math.cos(th) * ARM_L, y: B.y + Math.sin(th) * ARM_L };
  return { centerline: [A, B, C], width: W, numberOfFloors: 5, firstFloorHeight: 3, floorHeight: 3 };
}

/** Block + Teilung: Teilung je Abschnitt aus dem Generator abgeleitet, dann zu EINER block-weiten Teilung vereint. */
function obliqueL(): { block: BlockGeometry; project: ProjectSettings; bareParts: Extract<AdapterResult, { ok: true }>[] } {
  // pipeline 'legacy': diese Teilung ist aus dem ALTEN Grundgerüst abgeleitet (dessen Kernmaße und Slot-Hüllrechtecke);
  // der Pfad 'v2' (Standard bei vorhandener Teilung, Dok. 41) erwartet die Teilung der Engine mit dem gemeinsamen Querkern
  const project: ProjectSettings = { state: 'SN', effort: 'normal', nVariants: 6, safetyMs: 8000, mix: { '2-bed': 1, '3-bed': 1 }, pipeline: 'legacy' };
  const bare = obliqueBlock();
  const noT = blockToGenInputs(bare, project);
  if (!noT.ok) throw new Error(`Adapter (ohne Teilung) fehlgeschlagen: ${noT.reason_de}`);
  const cores: TeilungCore[] = [];
  const fields: TeilungField[] = [];
  noT.parts.forEach((p, i) => {
    const a = anchorsFromPart(p.input, p.frame, `p${i}`);
    cores.push(...a.cores);
    fields.push(...a.fields);
  });
  const teilung: Teilung = { schema: 'plotra-teilung/1', revision: 1, typologyId: 'tp', variantId: 'va', cores, fields };
  return { block: { ...bare, teilung }, project, bareParts: noT.parts };
}

const gens: Generator[] = [];
afterEach(() => { for (const g of gens.splice(0)) g.dispose(); });

describe('P2 – schiefe Ecke: Verankerung überlebt den Split (≈1 Grundgerüst statt 12)', () => {
  it('jeder Abschnitt plant verankert und schnell; freie Suche nur ohne Teilung', async () => {
    const { block, project, bareParts } = obliqueL();

    // derselbe Baukörper MIT Teilung; die Abschnitte OHNE Teilung sind schon da (bareParts)
    const withT = blockToGenInputs(block, project);
    expect(withT.ok).toBe(true);
    if (!withT.ok) return;
    const noT = { ok: true as const, parts: bareParts };
    expect(withT.split).toBe(true);                       // an der schiefen Ecke geteilt
    expect(withT.parts.length).toBe(noT.parts.length);
    expect(withT.parts.length).toBeGreaterThanOrEqual(2); // mehrteiliger Baukörper

    // Vertrag auf Eingabeebene: jeder Abschnitt trägt jetzt feste Kerne (vorher an der schiefen Ecke verworfen)
    for (const p of withT.parts) expect((p.input.fixedCores?.length ?? 0), 'fixedCores je Abschnitt').toBeGreaterThan(0);
    for (const p of withT.parts) expect((p.input.anchoredDivision?.fields.length ?? 0), 'anchoredDivision je Abschnitt').toBeGreaterThan(0);

    const g = createGeneratorWith({ init: INIT, workers: 2, workerFactory: realPoolFactory() }, async () => deps);
    gens.push(g);

    // (vorher) freie Suche je Abschnitt – der ungünstige Pfad, den die schiefe Ecke bisher erzwang
    let beforeMs = 0;
    const beforeSk: number[] = [];
    for (const p of noT.parts) {
      const t0 = performance.now();
      const r = await g.generate(p.input).result;
      beforeMs += performance.now() - t0;
      beforeSk.push(r.stats.skeletons);
      expect(r.variants.length, 'freie Suche liefert Varianten').toBeGreaterThan(0);
    }

    // (nachher) verankert je Abschnitt – erst alles sammeln, dann prüfen (Diagnose überlebt einen Fehlschlag)
    let afterMs = 0;
    const after: { sk: number; variants: number; fallback: boolean; coreOk: boolean }[] = [];
    for (const p of withT.parts) {
      const t0 = performance.now();
      const r = await g.generate(p.input).result;
      afterMs += performance.now() - t0;
      const fixedMidX = (p.input.fixedCores ?? []).map((c) => c.polygon.outer.map((q) => q.x)).map((xs) => (Math.min(...xs) + Math.max(...xs)) / 2).sort((x, y) => x - y);
      let coreOk = r.variants.length > 0;
      for (const v of r.variants) {
        const coreMidX = v.floor.cores.map((c) => (c.stairRect.x0 + c.stairRect.x1) / 2).sort((x, y) => x - y);
        if (coreMidX.length !== fixedMidX.length) coreOk = false;
        else for (let i = 0; i < coreMidX.length; i++) if (Math.abs(coreMidX[i]! - fixedMidX[i]!) >= 2500) coreOk = false;
      }
      after.push({ sk: r.stats.skeletons, variants: r.variants.length, fallback: r.rejections.some((x) => x.ruleId === 'ANCHOR-FALLBACK' || x.ruleId === 'ANCHOR-INCOMPATIBLE'), coreOk });
    }

    const afterSk = after.map((a) => a.sk);
    console.log(`[P2] Grundgerüste  vorher(frei)=${JSON.stringify(beforeSk)}  nachher(verankert)=${JSON.stringify(afterSk)}`);
    console.log(`[P2] Rückfall/Kerne je Abschnitt: ${JSON.stringify(after.map((a) => ({ sk: a.sk, var: a.variants, fallback: a.fallback, coreOk: a.coreOk })))}`);
    console.log(`[P2] Wall-clock    vorher=${beforeMs.toFixed(0)} ms (ganzer Baukörper)  nachher=${afterMs.toFixed(0)} ms  Faktor=${(beforeMs / Math.max(1, afterMs)).toFixed(1)}×`);

    for (const a of after) {
      expect(a.variants, '(c) verankert liefert Varianten').toBeGreaterThan(0); // Rückfall nie 0
      expect(a.sk, '(a) ≈1 Grundgerüst je Abschnitt, nicht 12').toBeLessThanOrEqual(2);
      expect(a.coreOk, '(d) Kerne landen an den Teilungs-Kernpositionen').toBe(true);
    }
    // (a) Kontrast: die freie Suche untersucht spürbar mehr Grundgerüste als der verankerte Pfad
    expect(Math.max(...beforeSk), '(a) freie Suche: mehr Grundgerüste').toBeGreaterThan(Math.max(...afterSk));
    // (b) Wall-clock: verankert deutlich schneller als die freie Suche über den ganzen Baukörper
    expect(afterMs, '(b) verankert schneller').toBeLessThan(beforeMs);
  }, 600_000);
});
