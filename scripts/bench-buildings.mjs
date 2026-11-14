import { mkdirSync, writeFileSync } from 'node:fs';
import { generateOnParcel } from '@plotra/engine';
import { blocksOfBuilding, blockToGenInputs, generate, newCaches, resetDeriveMemo, stageTimer } from '@plotra/floorplan';

const arg = (k, d) => {
  const a = process.argv.find((x) => x.startsWith(`--${k}=`));
  return a ? a.slice(k.length + 3) : d;
};
const onlyCase = arg('case');
const only = arg('only');
const name = arg('name', 'bench');
const maxParts = Number(arg('maxParts', '6'));

const rect = (w, h) => [{ x: -w / 2, y: -h / 2 }, { x: w / 2, y: -h / 2 }, { x: w / 2, y: h / 2 }, { x: -w / 2, y: h / 2 }];
const makeZone = (polygon, rotation = 0, id = 'zone-test-1', position = { x: 0, y: 0 }) => ({
  id,
  type: 'zone',
  footprint: { type: 'polygon', polygon },
  transformation: { position, rotation },
  properties: { isLocked: true, isVisible: true, type: 'generative-zone', name: 'Generative zone 1' },
});

const CASES = [
  { name: 'riegel', polygon: rect(80, 30), inputs: { typology: 'single-row' } },
  { name: 'zeilen', polygon: rect(80, 60), inputs: { typology: 'parallel' } },
  { name: 'block', polygon: rect(70, 70), inputs: { typology: 'perimeter' } },
  { name: 'schief', polygon: [{ x: -35, y: -30 }, { x: 35, y: -35 }, { x: 30, y: 35 }, { x: -32, y: 28 }], inputs: { typology: 'perimeter' } },
  // Laubengang (14.11.2026): Riegel mit Laubengang-Option, Tiefen 10,5 und 11,5 m – nur mit --lg (bzw. --case=lg-…)
  ...[[60, 20], [80, 30]].flatMap(([w, h]) => [10.5, 11.5].map((d) => ({
    name: `lg-${w}x${h}-t${d}`, polygon: rect(w, h), lg: true,
    inputs: { slabBuildings: true, lShapedBuildings: false, uShapedBuildings: false, oShapedBuildings: false, pointHouseBuildings: false, slabDepth: d, laubengang: true },
  }))),
  // Schalter ohne eigene Tiefe (Standard 13 m): die Engine nimmt die Laubengangtiefe 10,5 m
  { name: 'lg-80x30-standardtiefe', polygon: rect(80, 30), lg: true, inputs: { slabBuildings: true, lShapedBuildings: false, uShapedBuildings: false, oShapedBuildings: false, pointHouseBuildings: false, laubengang: true } },
  // Laubengang Ende-zu-Ende: Riegel verschiedener Längen und Tiefen 9,5–12 m, L-Winkel, Blockrand (Ecken), schiefer Blockrand
  ...[[45, 20, 9.5], [100, 30, 10], [120, 30, 11], [70, 25, 12]].map(([w, h, d]) => ({
    name: `lg-${w}x${h}-t${d}`, polygon: rect(w, h), lg: true,
    inputs: { slabBuildings: true, lShapedBuildings: false, uShapedBuildings: false, oShapedBuildings: false, pointHouseBuildings: false, slabDepth: d, laubengang: true },
  })),
  ...[10.5, 11.5].map((d) => ({
    name: `lg-L-t${d}`, polygon: [{ x: -30, y: -30 }, { x: 30, y: -30 }, { x: 30, y: -15 }, { x: -15, y: -15 }, { x: -15, y: 30 }, { x: -30, y: 30 }], lg: true,
    inputs: { slabBuildings: false, lShapedBuildings: true, uShapedBuildings: false, oShapedBuildings: false, pointHouseBuildings: false, lDepth: d, laubengang: true },
  })),
  ...[10.5, 12].map((d) => ({
    name: `lg-block-t${d}`, polygon: rect(70, 70), lg: true,
    inputs: { slabBuildings: false, lShapedBuildings: false, uShapedBuildings: false, oShapedBuildings: true, pointHouseBuildings: false, oDepth: d, laubengang: true },
  })),
  { name: 'lg-schief', polygon: [{ x: -35, y: -30 }, { x: 35, y: -35 }, { x: 30, y: 35 }, { x: -32, y: 28 }], lg: true, inputs: { typology: 'perimeter', oDepth: 11, laubengang: true } },
];

const pipelines = only ? [only] : ['legacy', 'v2'];
const outDir = new URL('../packages/floorplan/out/bench/', import.meta.url);
mkdirSync(outDir, { recursive: true });
const outFile = new URL(`${name}.json`, outDir);
const records = [];
const flush = () => writeFileSync(outFile, JSON.stringify(records, null, 1));

const lgOnly = process.argv.includes('--lg');
for (const c of CASES) {
  if (onlyCase && c.name !== onlyCase) continue;
  if (!onlyCase && !!c.lg !== lgOnly) continue;
  const zone = makeZone(c.polygon);
  const result = generateOnParcel({ generativeZone: zone, inputs: c.inputs, plotraObjects: [], seed: 1 });
  const buildings = result.plotraObjects.filter((o) => o.type === 'building');
  let measured = 0;
  for (let bIndex = 0; bIndex < buildings.length; bIndex++) {
    const blocks = blocksOfBuilding(buildings[bIndex]);
    for (let blockIndex = 0; blockIndex < blocks.length; blockIndex++) {
      const g = blockToGenInputs(blocks[blockIndex], { state: 'SN', effort: 'normal' });
      if (g.ok === false) {
        records.push({ case: c.name, building: bIndex, block: blockIndex, skipped: g.reason_de });
        flush();
        continue;
      }
      for (let p = 0; p < g.parts.length; p++) {
        if (measured >= maxParts) break;
        measured++;
        const part = g.parts[p];
        for (const pipeline of pipelines) {
          let rec;
          try {
            resetDeriveMemo();
            const timer = stageTimer();
            const t0 = performance.now();
            if (process.env.BENCH_DUMP) (await import('node:fs')).writeFileSync(`${process.env.BENCH_DUMP}.${c.name}.${bIndex}.${blockIndex}.${p}.json`, JSON.stringify(part.input));
            const r = generate({ ...part.input, pipeline }, { caches: newCaches(), timer });
            const wallMs = Math.round(performance.now() - t0);
            const top = r.variants[0];
            rec = {
              case: c.name, building: bIndex, block: blockIndex, part: p, pipeline,
              fields: part.input.anchoredDivision?.fields.length ?? 0,
              fieldTypes: (part.input.anchoredDivision?.fields ?? []).map((f) => f.unitType),
              fixedCores: part.input.fixedCores?.length ?? 0,
              wallMs,
              variants: r.variants.length,
              conform: r.variants.filter((v) => v.report.hard.length === 0).length,
              topScore: top ? Math.round(top.score.S * 1000) / 1000 : null,
              topHard: top ? top.report.hard.map((f) => f.ruleId) : [],
              topUnits: top ? top.floor.units.map((u) => `${u.unitType}:${u.synthesizer}`) : [],
              topFallbackShare: top ? top.floor.units.filter((u) => u.synthesizer === 'generic' || u.synthesizer === 'search').length / Math.max(1, top.floor.units.length) : null,
              anchorFallback: r.rejections.some((x) => x.ruleId === 'ANCHOR-FALLBACK'),
              noPlan: r.rejections.filter((x) => /^(FIELD-NO-PLAN|ANCHOR-)/.test(x.ruleId) && x.ruleId !== 'ANCHOR-FALLBACK').map((x) => x.message_de),
              precheckOk: r.precheck.ok,
              stats: { partitions: r.stats.partitions, unitContexts: r.stats.unitContexts, cacheHits: r.stats.cacheHits, derivations: r.stats.derivations, fallbackDerivations: r.stats.fallbackDerivations, candidates: r.stats.candidates },
              ms: Object.fromEntries(Object.entries(timer.ms).map(([k, v]) => [k, Math.round(v)]).sort(([a], [b]) => a.localeCompare(b))),
              derives: timer.calls['S7.derive'] ?? 0,
            };
          } catch (e) {
            rec = { case: c.name, building: bIndex, block: blockIndex, part: p, pipeline, error: String(e) };
          }
          records.push(rec);
          flush();
          if (rec.error) console.log(`${rec.case} g${rec.building} b${rec.block} p${rec.part} ${pipeline.padEnd(6)} FEHLER ${rec.error}`);
          else console.log(`${rec.case} g${rec.building} b${rec.block} p${rec.part} ${pipeline.padEnd(6)} ${rec.wallMs} ms  Var ${rec.variants} (konform ${rec.conform})  S ${rec.topScore}  hart ${rec.topHard.join(',') || '-'}  Felder ${rec.fields}  Rückfall ${rec.anchorFallback}  derive ${rec.derives}${rec.noPlan?.length ? '  ' + rec.noPlan.join(' ; ') : ''}`);
        }
      }
    }
  }
}

for (const pipeline of pipelines) {
  const rs = records.filter((r) => r.pipeline === pipeline && !r.error);
  const scored = rs.filter((r) => r.topScore !== null);
  const mean = scored.length ? Math.round((scored.reduce((s, r) => s + r.topScore, 0) / scored.length) * 1000) / 1000 : null;
  console.log(`SUMME ${pipeline.padEnd(6)} wallMs ${rs.reduce((s, r) => s + r.wallMs, 0)}  Teilstücke ${rs.length}  mit Varianten ${rs.filter((r) => r.variants > 0).length}  konform ${rs.filter((r) => r.conform > 0).length}  Mittel topScore ${mean}`);
}
