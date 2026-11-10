/**
 * RFC 023 Laubengang tief – Messlauf (nur mit BKG_LGT=1): tiefe Riegel mit Galerie im Umriss (Nordseite) und G9 ohne
 * Galerie-Kennung. Schreibt je Fall JSON-Zusammenfassung und SVG von Rang 1 (und bis zu zwei weiteren Rängen mit
 * Laubengang) nach app/out/rfc023/.
 */
import { describe, it } from 'vitest';
import { mkdirSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import type { DrawPrimitive, GenInput, MixTarget, Polygon, Variant, WorkerInitData } from '@/model';
import { MODEL_SCHEMA_VERSION } from '@/model';
import { buildDrawModel, toSvgString } from '@/export';
import { escapeDistances } from '@/graph';
import { makeRulesJson, makeStateProfiles } from '../fixtures/builders';
import { rareGoldenCase } from '../golden/rare-fixtures';

const RUN = process.env.BKG_LGT === '1';
const OUT = fileURLToPath(new URL('../../out/rfc023/', import.meta.url));
const INIT: WorkerInitData = { rules: makeRulesJson(), stateProfiles: makeStateProfiles() };
const ONLY = process.env.BKG_LGT_CASE;

const mm = (m: number): number => Math.round(m * 1000);
const poly = (pts: readonly (readonly [number, number])[]): Polygon => ({ outer: pts.map(([x, y]) => ({ x: mm(x), y: mm(y) })) });
const mix = (...xs: [MixTarget['unitType'], number][]): MixTarget[] => xs.map(([unitType, share]) => ({ unitType, share }));

function bar(state: 'SN' | 'BY', L: number, D: number, m: MixTarget[], gallery: boolean, storeys = 4): GenInput {
  const g: GenInput = {
    schemaVersion: MODEL_SCHEMA_VERSION,
    outline: poly([[0, 0], [L, 0], [L, D], [0, D]]),
    northDeg: 0,
    state,
    funding: state,
    mode: 'standard',
    building: { storeys, storeyHeight: 3000, slabThickness: 250, topFloorFFL: (storeys - 1) * 3000 },
    mix: m,
    preset: 'Default',
    nVariants: 15,
    seed: 20261030,
    effort: 'normal',
    exploration: false,
  };
  if (gallery) g.facadeTags = [{ edgeIndex: 2, tags: ['gallery'] }];
  return g;
}

interface Case { id: string; input: () => GenInput }
const MIX = mix(['2Zi', 0.5], ['3Zi', 0.2], ['4Zi', 0.3]);
const CASES: Case[] = [
  { id: 'LGT-36x14-SN', input: () => bar('SN', 36, 14, MIX, true) },
  { id: 'LGT-48x14-SN', input: () => bar('SN', 48, 14, MIX, true) },
  { id: 'LGT-48x14-SN-2u4', input: () => bar('SN', 48, 14, mix(['2Zi', 0.5], ['4Zi', 0.5]), true) },
  { id: 'LGT-48x14-SN-4zi', input: () => ({ ...bar('SN', 48, 14, mix(['2Zi', 0.5], ['4Zi', 0.5]), true), exploration: true }) },
  { id: 'LGT-36x14-SN-baulich', input: () => ({ ...bar('SN', 36, 14, MIX, true), options: { secondEscape: 'baulich' } }) },
  { id: 'LGT-36x14-BY-baulich', input: () => ({ ...bar('BY', 36, 14, MIX, true), options: { secondEscape: 'baulich' } }) },
  { id: 'G1-Z2-SN-baulich', input: () => ({ ...bar('SN', 25, 13, mix(['2Zi', 0.5], ['3Zi', 0.5]), false), options: { secondEscape: 'baulich' } }) },
  { id: 'LGT-48x14-SN-baulich', input: () => ({ ...bar('SN', 48, 14, MIX, true), options: { secondEscape: 'baulich' }, exploration: true }) },
  { id: 'LGT-36x14-SN-baulich-x', input: () => ({ ...bar('SN', 36, 14, MIX, true), options: { secondEscape: 'baulich' }, exploration: true }) },
  { id: 'LGT-36x14-SN-x', input: () => ({ ...bar('SN', 36, 14, MIX, true), exploration: true }) },
  { id: 'LGT-48x14-SN-enden', input: () => ({ ...bar('SN', 48, 14, MIX, true), options: { secondEscape: 'baulich' }, exploration: true }) },
  { id: 'LGT-36x14-SN-2u4', input: () => bar('SN', 36, 14, mix(['2Zi', 0.6], ['4Zi', 0.4]), true) },
  { id: 'LGT-36x16-SN', input: () => bar('SN', 36, 16, MIX, true) },
  { id: 'LGT-36x14-BY', input: () => bar('BY', 36, 14, MIX, true) },
  { id: 'LGT-36x14-SN-nurLG', input: () => ({ ...bar('SN', 36, 14, MIX, false), typologies: ['Laubengang'] }) },
  { id: 'G9-SN', input: () => rareGoldenCase('G9-TIEF-36x16', 'SN').input },
  { id: 'G9-SN-nurLG', input: () => ({ ...rareGoldenCase('G9-TIEF-36x16', 'SN').input, typologies: ['Laubengang'] }) },
];

function svgOf(v: Variant): string {
  const graph = process.env.BKG_LGT_GRAPH === '1';
  const dm = buildDrawModel(v, { frame: 'plan', includeFurniture: false, includeGraphs: false, includeAxisGrid: false, labels: true });
  // RFC 024 (Nutzer 06.11.2026: „zeichnerisch über die Graphen prüfen“): measured escape route per unit with its length
  if (graph) {
    const tpl = dm.primitives.find((p) => p.style === 'label') as DrawPrimitive | undefined;
    for (const m of escapeDistances(v.floor as unknown as Parameters<typeof escapeDistances>[0], v.floor.floorGraph)) {
      if (m.path.length < 2 || !tpl) continue;
      const pts = m.path.map((q) => ({ ...q }));
      dm.primitives.push({ ...tpl, style: 'graphAccess', kind: 'polyline', pts, text: undefined, elementId: `escape:${m.unitId}` } as DrawPrimitive);
      dm.primitives.push({ ...tpl, pts: [{ x: pts[0]!.x, y: pts[0]!.y + 900 }], text: `RW ${(m.distance / 1000).toFixed(1).replace('.', ',')} m`, elementId: `escape-label:${m.unitId}` } as DrawPrimitive);
    }
  }
  return toSvgString(dm, { theme: 'light', pxPerM: 40 });
}

function summary(v: Variant) {
  return {
    rank: v.rank, S: +v.score.S.toFixed(3), key: v.decisionPath.skeletonKey, typology: v.floor.floorGraph.typology,
    units: v.floor.units.map((u) => ({
      id: u.id, type: u.unitType, pattern: u.patternId, synth: u.synthesizer, woflv: +u.metrics.woflv.toFixed(1),
      rooms: u.rooms.map((r) => `${r.type} ${(r.areaNet).toFixed(1)}`).join(' | '),
    })),
    escape: escapeDistances(v.floor as unknown as Parameters<typeof escapeDistances>[0], v.floor.floorGraph).map((e) => {
      let eu = 0;
      for (let i = 1; i < e.path.length; i++) eu += Math.hypot(e.path[i]!.x - e.path[i - 1]!.x, e.path[i]!.y - e.path[i - 1]!.y);
      const u = v.floor.units.find((x) => x.id === e.unitId)!;
      const door = u.doors.find((d) => d.id === u.entranceDoorId)!.center;
      const xs = u.rooms.flatMap((r) => r.axisRects.flatMap((q) => [q.x0, q.x1]));
      const stairs = v.floor.cores.filter((k) => k.placement.baustein.kind !== 'liftOutside').map((k) => Math.round((k.landing.x0 + k.landing.x1) / 2));
      return `${e.unitId} Rechtwinklig ${(e.distance / 1000).toFixed(2)} | gezeichnet ${(eu / 1000).toFixed(2)} | Wohnung x ${Math.min(...xs)}–${Math.max(...xs)} Tür x ${Math.round(door.x)} Treppen x ${stairs.join(',')} | Weg ${e.path.map((q) => `${Math.round(q.x / 100) / 10},${Math.round(q.y / 100) / 10}`).join(' ')}`;
    }),
    rw2: [...v.report.passed, ...v.report.hard].filter((f) => f.ruleId === 'LBO-2RW').map((f) => `${f.status} ${f.message_de.slice(0, 120)}`).slice(0, 6),
    hard: v.report.hard.map((f) => `${f.ruleId}: ${f.message_de.slice(0, 140)}`), dev: (v.sonderloesung?.deviations ?? []).map((d) => d.ruleId),
  };
}

describe.skipIf(!RUN)('RFC 023 Laubengang tief – Messlauf', () => {
  for (const c of CASES) {
    if (ONLY && c.id !== ONLY) continue;
    it(c.id, async () => {
      const { generateSync, resetDeriveMemo, prepare, jobKeys, solveSkeleton, finalizeResult, libraryFor, newCaches } = await import('@/gen/pipeline');
      const { safetyBrake } = await import('@/core');
      resetDeriveMemo();
      const keys = jobKeys(prepare(c.input(), INIT, 0));
      const t0 = Date.now();
      // BKG_LGT_SK: only skeletons whose key contains this text (e.g. „Enden-Kerne“)
      const only = process.env.BKG_LGT_SK;
      const r = only ? (() => {
        const pl = prepare(c.input(), INIT, 0);
        const sks = pl.skeletons.filter((x) => x.key.includes(only));
        const prep2 = { ...pl, skeletons: sks };
        const caches = newCaches();
        const res = sks.map((x) => solveSkeleton(prep2, INIT, x.id, caches, safetyBrake(Number.POSITIVE_INFINITY)));
        return finalizeResult(prep2, res, libraryFor(INIT, pl.profile, caches), { token: 0, done: true });
      })() : generateSync(c.input(), INIT);
      const ms = Date.now() - t0;
      mkdirSync(OUT, { recursive: true });
      const lg = r.variants.filter((v) => v.floor.floorGraph.typology === 'Laubengang');
      const out = {
        case: c.id, ms, variants: r.variants.length, laubengang: lg.length, skeletons: keys,
        top5: r.variants.slice(0, 5).map(summary),
        lgTop: lg.slice(0, 3).map(summary),
        rejections: r.rejections.slice(0, 12).map((x) => `${x.ruleId} ×${x.count}: ${x.message_de.slice(0, 140)}`),
        lgRejections: r.rejections.filter((x) => /Laubengang|LG-|Galerie/.test(x.message_de)).slice(0, 12).map((x) => `${x.ruleId} ×${x.count}: ${x.message_de.slice(0, 160)}`),
        endenRejections: r.rejections.filter((x) => /Enden|LGK|ENDE-K/.test(`${x.key} ${x.message_de}`)).map((x) => `${x.ruleId} ×${x.count} [${x.key}]: ${x.message_de.slice(0, 200)}`),
        tiefRejections: r.rejections.filter((x) => /TIEF/.test(x.message_de)).map((x) => `${x.ruleId} ×${x.count} [${x.key}]: ${x.message_de.slice(0, 200)}`),
      };
      writeFileSync(`${OUT}${c.id}.json`, JSON.stringify(out, null, 1));
      const v = r.variants[0];
      if (v) writeFileSync(`${OUT}${c.id}-rang1.svg`, svgOf(v));
      lg.slice(0, 2).forEach((x, i) => writeFileSync(`${OUT}${c.id}-lg${i + 1}.svg`, svgOf(x)));
      // RFC 023 § 7 Nr. 1: best variant with a 3-Zi Laubengang-tief unit
      const v3 = r.variants.find((x) => x.floor.units.some((u) => u.patternId === 'LG-3Zi-TIEF-a'));
      if (v3) writeFileSync(`${OUT}${c.id}-3zi.svg`, svgOf(v3));
      // RFC 024 § 6: best variant per core kind
      for (const kind of [...new Set(r.variants.flatMap((x) => x.floor.cores.map((k) => k.placement.baustein.kind)))]) {
        const vk = r.variants.find((x) => x.floor.cores.some((k) => k.placement.baustein.kind === kind));
        if (vk) writeFileSync(`${OUT}${c.id}-kern-${kind.replace(/\+/g, '_')}.svg`, svgOf(vk));
      }
      const v4 = r.variants.find((x) => x.floor.units.some((u) => u.patternId === 'LG-4Zi-TIEF-MITTE-a'));
      if (v4) writeFileSync(`${OUT}${c.id}-4zi-mitte.svg`, svgOf(v4));
    }, 600_000);
  }
});
