/**
 * Messskript zum Bericht `app/out/erschliessung-G1/BERICHT.md` (alternative Erschließungsformen für den Riegel G1).
 * Läuft nur mit BKG_ERSCHL=1 (schreibt nach app/out/erschliessung-G1/), sonst übersprungen – kein Golden-Einfluss.
 * Je Fall: generateSync mit eingeschränkter Typologie bzw. abgewandeltem Umriss; ausgegeben werden die gewählten
 * Varianten (Typologie, Kernzahl, Wohnungen, Flächen, Verkehrsanteil) und die Verwerfungen der Skelettstufe.
 */
import { describe, expect, it } from 'vitest';
import { mkdirSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import type { GenInput, StateId, Typology, WorkerInitData } from '@/model';
import { buildDrawModel, toSvgString } from '@/export';
import { profileView, resolveProfileForInput } from '@/rules';
import { buildCoreBaustein } from '@/gen/floor/coreBaustein';
import { makeGenInput, makeRulesJson, makeStateProfiles } from '../fixtures/builders';

const RUN = process.env.BKG_ERSCHL === '1';
const OUT = fileURLToPath(new URL('../../out/erschliessung-G1/', import.meta.url));
const INIT: WorkerInitData = { rules: makeRulesJson(), stateProfiles: makeStateProfiles() };

const poly = (pts: [number, number][]) => ({ outer: pts.map(([x, y]) => ({ x, y })), holes: [] });

/** fester Treppenhauskern 2,75 × 5,00 m an der Nordfassade (Plan-Koordinaten), x0 = linke Kante */
const core = (id: string, x0: number) => ({ id, kind: 'stair' as const, polygon: poly([[x0, 8000], [x0 + 2750, 8000], [x0 + 2750, 13000], [x0, 13000]]) });

interface Case { id: string; state: StateId; patch: (g: GenInput) => GenInput }

const CASES: Case[] = [];
for (const state of ['SN', 'BY'] as StateId[]) {
  const t = (ts: Typology[]) => (g: GenInput): GenInput => ({ ...g, typologies: ts });
  CASES.push(
    { id: 'auto', state, patch: (g) => g },
    { id: 'Z2', state, patch: t(['Zweispaenner']) },
    { id: 'Z3', state, patch: t(['Dreispaenner']) },
    { id: 'LG-13m', state, patch: t(['Laubengang']) },
    { id: 'LG-13m-galerie', state, patch: (g) => ({ ...g, typologies: ['Laubengang'], facadeTags: [{ edgeIndex: 2, tags: ['gallery'] }] }) },
    // Näherung „Laubengang mit Außentreppe“: Galerie (1,50 m) im Umriss, Wohnungstiefe 10,0 m
    { id: 'LG-11.5m-galerie', state, patch: (g) => ({ ...g, outline: poly([[0, 0], [25000, 0], [25000, 11500], [0, 11500]]), typologies: ['Laubengang'], facadeTags: [{ edgeIndex: 2, tags: ['gallery'] }] }) },
    { id: 'Z2-3G', state, patch: (g) => ({ ...g, typologies: ['Zweispaenner'], building: { ...g.building, storeys: 3, topFloorFFL: 6000 } }) },
    { id: 'Z3-3G', state, patch: (g) => ({ ...g, typologies: ['Dreispaenner'], building: { ...g.building, storeys: 3, topFloorFFL: 6000 } }) },
    { id: 'Z3-mix24', state, patch: (g) => ({ ...g, typologies: ['Dreispaenner'], mix: [{ unitType: '2Zi', share: 0.34 }, { unitType: '4Zi', share: 0.66 }] }) },
    { id: 'Z2-2K', state, patch: (g) => ({ ...g, typologies: ['Zweispaenner'], fixedCores: [core('k1', 5000), core('k2', 17250)] }) },
    { id: 'Z2-2K-mix23', state, patch: (g) => ({ ...g, typologies: ['Zweispaenner'], fixedCores: [core('k1', 5000), core('k2', 17250)], mix: [{ unitType: '2Zi', share: 0.5 }, { unitType: '3Zi', share: 0.5 }] }) },
    { id: 'LG-11.5m-galerie-mix23', state, patch: (g) => ({ ...g, outline: poly([[0, 0], [25000, 0], [25000, 11500], [0, 11500]]), typologies: ['Laubengang'], facadeTags: [{ edgeIndex: 2, tags: ['gallery'] }], mix: [{ unitType: '2Zi', share: 0.5 }, { unitType: '3Zi', share: 0.5 }] }) },
    { id: 'Z3-mix234', state, patch: (g) => ({ ...g, typologies: ['Dreispaenner'], mix: [{ unitType: '2Zi', share: 0.34 }, { unitType: '3Zi', share: 0.33 }, { unitType: '4Zi', share: 0.33 }] }) },
  );
}

describe.skipIf(!RUN)('Erschließung G1 (Bericht)', () => {
  it('Kernbausteine je Land und Geschossigkeit', () => {
    const rows: unknown[] = [];
    for (const state of ['SN', 'BY'] as StateId[]) {
      for (const storeys of [3, 4, 5]) {
        const g = makeGenInput('G1-Z2-25x13', state);
        const b = { ...g.building, storeys, topFloorFFL: (storeys - 1) * 3000 };
        const P = profileView(resolveProfileForInput(INIT, { ...g, building: b }));
        for (const kind of ['stair2', 'stair2+lift', 'stair2+liftInEye', 'stairLaubengang'] as const) {
          const cb = buildCoreBaustein(kind, P, b, 'standard');
          rows.push({ state, storeys, kind, w: cb.w, d: cb.d, areaM2: +(cb.w * cb.d / 1e6).toFixed(2), lift: !!cb.lift, landing: cb.landing, needsFacade: cb.needsFacade });
        }
        rows.push({ state, storeys, liftRequiredAboveM: P.get('law.elevator.requiredAbove'), topFloorFFL: b.topFloorFFL });
      }
    }
    mkdirSync(OUT, { recursive: true });
    writeFileSync(`${OUT}kerne.json`, JSON.stringify(rows, null, 1));
  });

  for (const c of CASES) {
    it(`${c.id} ${c.state}`, async () => {
      const { generateSync } = await import('@/gen/pipeline');
      const input = c.patch(makeGenInput('G1-Z2-25x13', c.state));
      const r = generateSync(input, INIT);
      mkdirSync(OUT, { recursive: true });
      const vs = r.variants.map((v) => {
        const typ = v.decisionPath.skeletonKey.split('|')[0];
        return {
          rank: v.rank, typology: typ, key: v.decisionPath.skeletonKey, cores: v.floor.cores.length,
          coreKinds: v.floor.cores.map((k) => k.placement.baustein.kind), S: +v.score.S.toFixed(3),
          units: v.floor.units.map((u) => ({ type: u.unitType, woflv: +u.metrics.woflv.toFixed(1), circ: +u.metrics.circulationArea.toFixed(1), circRatio: +u.metrics.circRatio.toFixed(3), org: u.organisationClass, synth: u.synthesizer, pattern: u.patternId })),
          aVF: +v.metrics.aVF.toFixed(1), aVF_gF: +v.metrics.aVF_gF.toFixed(3), eff: +v.metrics.eff.toFixed(3), bgf: +v.metrics.bgf.toFixed(1), wfTotal: +v.metrics.wfTotal.toFixed(1),
          mixPct: +v.metrics.mixPct.toFixed(1), fallback: v.flags.fallbackUnits, sonder: v.sonderloesung ? v.sonderloesung.label_de : false,
          hardFails: v.report.hard.map((x) => x.ruleId), warns: v.report.warnings.map((x) => x.ruleId),
        };
      });
      const rej = r.rejections.filter((x) => x.stage === 'skeleton' || x.stage === 'precheck').map((x) => ({ key: x.key, rule: x.ruleId, msg: x.message_de, n: x.count }));
      const pre = { fatal: r.precheck.fatal, warnings: r.precheck.warnings, suggested: r.precheck.suggestedTypologies, lift: r.precheck.liftRequired };
      writeFileSync(`${OUT}${c.id}-${c.state}.json`, JSON.stringify({ case: c.id, state: c.state, pre, variants: vs, rejections: rej }, null, 1));
      // Renderings: je Typologie × Kernzahl die beste Variante
      const seen = new Set<string>();
      for (const v of r.variants) {
        const k = `${v.decisionPath.skeletonKey.split('|')[0]}-${v.floor.cores.length}K`;
        if (seen.has(k)) continue;
        seen.add(k);
        const dm = buildDrawModel(v, { frame: 'plan', includeFurniture: true, includeGraphs: false, includeAxisGrid: false, labels: true });
        writeFileSync(`${OUT}${c.id}-${c.state}-${k}.svg`, toSvgString(dm, { theme: 'light', pxPerM: 40 }));
      }
      expect(true).toBe(true);
    }, 300_000);
  }
});
