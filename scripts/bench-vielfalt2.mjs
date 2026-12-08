// Prüflauf Typologievielfalt (Dok. 66): Grundrisse je Abschnitt für Mickten (alle Typologien, Seeds 1–6), Rechteck/Trapez/Dreieck
// (Seeds 1–4) und eine Zeilenschar – mit seed + variation 0.12. Lädt engine/floorplan aus dem dist DIESES Worktrees (relativ),
// nicht über node_modules (Symlink aufs Hauptrepo). Aufruf: node scripts/bench-vielfalt.mjs --name=neu [--dry] [--case=…] [--fallback]
import { mkdirSync, writeFileSync } from 'node:fs';
import * as engine from '../packages/engine/dist/index.js';
import * as layout from '../packages/engine/dist/layout.js';
import { blocksOfBuilding, blockToGenInputs, generate, newCaches, resetDeriveMemo } from '../packages/floorplan/dist/index.js';

const { generateOnParcel } = engine;
const arg = (k, d) => {
  const a = process.argv.find((x) => x.startsWith(`--${k}=`));
  return a ? a.slice(k.length + 3) : d;
};
const name = arg('name', 'vielfalt');
const onlyCase = arg('case');
const dry = process.argv.includes('--dry');
const fallback = process.argv.includes('--fallback');
const maxPartsPerBlock = Number(arg('maxPartsPerBlock', '99'));
console.log(`engine: ${new URL('../packages/engine/dist/index.js', import.meta.url).pathname}  cornerCapZones=${typeof layout.cornerCapZones}`);

const rect = (w, h) => [{ x: -w / 2, y: -h / 2 }, { x: w / 2, y: -h / 2 }, { x: w / 2, y: h / 2 }, { x: -w / 2, y: h / 2 }];
const makeZone = (polygon, rotation = 0, id = 'zone-test-1', position = { x: 0, y: 0 }) => ({
  id, type: 'zone', footprint: { type: 'polygon', polygon }, transformation: { position, rotation },
  properties: { isLocked: true, isVisible: true, type: 'generative-zone', name: 'Generative zone 1' },
});
const MICKTEN = [{ x: -27.107, y: 34.319 }, { x: -37.224, y: -10.967 }, { x: -42.533, y: -34.319 }, { x: 42.533, y: -34.314 }, { x: 36.225, y: -27.237 }, { x: 16.581, y: -3.075 }, { x: -22.091, y: 29.995 }];
const NONE = { pointHouseBuildings: false, slabBuildings: false, lShapedBuildings: false, uShapedBuildings: false, oShapedBuildings: false };
const ALL4 = { ...NONE, slabBuildings: true, lShapedBuildings: true, uShapedBuildings: true, oShapedBuildings: true };
const SB = { enabled: true, factor: 0.4, minDepth: 3, exemptAngleDeg: 75, overlapSameBuilding: true };
const micktenZone = () => { const z = makeZone(MICKTEN, 18.12, 'mickten', { x: -7.33, y: 10.835 }); z.properties.streetHalfWidths = [10.7, 20, 12.8, 0, 0, 0, 0]; return z; };
const matrixBase = { targetFloorAreaRatio: 1.6, averageNumberOfFloorsMin: 4, averageNumberOfFloorsMax: 7, maxHeight: 100, laubengang: false, setbackRules: SB };
const CASES = [
  ...[1, 2, 3, 4, 5, 6].map((seed) => ({ name: `mickten-s${seed}`, zone: micktenZone, seed, inputs: { targetFloorAreaRatio: 1.6, averageNumberOfFloorsMin: 5, averageNumberOfFloorsMax: 7, maxHeight: 100, laubengang: true, setbackRules: SB, ...ALL4 } })),
  ...[
    ['rechteck', [{ x: -50, y: -40 }, { x: 50, y: -40 }, { x: 50, y: 40 }, { x: -50, y: 40 }]],
    ['trapez', [{ x: -60, y: -40 }, { x: 60, y: -40 }, { x: 35, y: 40 }, { x: -45, y: 40 }]],
    ['dreieck', [{ x: -60, y: -50 }, { x: 70, y: -50 }, { x: -50, y: 60 }]],
  ].flatMap(([n, Z]) => [1, 2, 3, 4].map((seed) => ({ name: `${n}-s${seed}`, zone: () => makeZone(Z, 0, n), seed, inputs: { ...matrixBase, ...ALL4 } }))),
  // Standardmodus (keine Typologie gewählt), Rechteck/Trapez/Dreieck: mit Abstandsflächen (GFZ 1,6 wie vielfaltMatrix) und ohne (GFZ 2,2)
  ...[
    ['rechteck', [{ x: -50, y: -40 }, { x: 50, y: -40 }, { x: 50, y: 40 }, { x: -50, y: 40 }]],
    ['trapez', [{ x: -60, y: -40 }, { x: 60, y: -40 }, { x: 35, y: 40 }, { x: -45, y: 40 }]],
    ['dreieck', [{ x: -60, y: -50 }, { x: 70, y: -50 }, { x: -50, y: 60 }]],
  ].flatMap(([n, Z]) => [
    ...[1, 2, 3, 4].map((seed) => ({ name: `std-mitAbst-${n}-s${seed}`, zone: () => makeZone(Z, 0, n), seed, inputs: { ...matrixBase, ...NONE } })),
    ...[1, 2, 3, 4].map((seed) => ({ name: `std-ohneAbst22-${n}-s${seed}`, zone: () => makeZone(Z, 0, n), seed, inputs: { ...matrixBase, targetFloorAreaRatio: 2.2, setbackRules: { ...SB, enabled: false }, ...NONE } })),
  ]),
  // L-Grundstück ohne Abstandsflächen GFZ 2,2, alle vier Typologien (wie vielfaltMatrix)
  ...[1, 2, 3, 4].map((seed) => ({ name: `L-ohneAbst22-s${seed}`, zone: () => makeZone([{ x: -55, y: -50 }, { x: 55, y: -50 }, { x: 55, y: -5 }, { x: -5, y: -5 }, { x: -5, y: 50 }, { x: -55, y: 50 }], 0, 'L'), seed, inputs: { ...matrixBase, targetFloorAreaRatio: 2.2, setbackRules: { ...SB, enabled: false }, ...ALL4 } })),
  ...[1, 2].map((seed) => ({ name: `zeilen60x90-s${seed}`, zone: () => makeZone(rect(60, 90)), seed, inputs: { ...NONE, slabBuildings: true, setbackRules: { enabled: false } } })),
];

const outDir = new URL('../packages/floorplan/out/bench/', import.meta.url);
mkdirSync(outDir, { recursive: true });
const recs = [];
const flush = () => writeFileSync(new URL(`${name}.json`, outDir), JSON.stringify(recs, null, 1));
const L = (cl) => cl.slice(1).reduce((s, p, i) => s + Math.hypot(p.x - cl[i].x, p.y - cl[i].y), 0);
const r1 = (x) => Math.round(x * 10) / 10;

function runGeom(block, settings) {
  const g = blockToGenInputs(block, { state: 'SN', effort: 'normal', ...settings });
  if (g.ok === false) return { ok: false, conform: false, ms: 0, parts: 0, skipped: g.reason_de, msgs: [] };
  let ok = true, conform = true; const msgs = []; const hard = [];
  const t0 = performance.now();
  for (const part of g.parts.slice(0, maxPartsPerBlock)) {
    resetDeriveMemo();
    const r = generate({ ...part.input, pipeline: 'v2' }, { caches: newCaches() });
    if (!r.variants.length) { ok = false; msgs.push(...(r.precheck?.fatal ?? []).map((x) => `PRE ${x.ruleId}: ${x.message_de}`).slice(0, 3), ...new Set(r.rejections.map((x) => `${x.ruleId}: ${x.message_de}`).slice(0, 4))); }
    else if (!r.variants.some((v) => v.report.hard.length === 0)) { conform = false; hard.push(...r.variants[0].report.hard.map((f) => f.ruleId)); }
  }
  return { ok, conform: ok && conform, ms: Math.round(performance.now() - t0), parts: g.parts.length, msgs: [...new Set(msgs)], hard: [...new Set(hard)] };
}

const T0 = performance.now();
for (const c of CASES) {
  if (onlyCase && !c.name.startsWith(onlyCase)) continue;
  const res = generateOnParcel({ generativeZone: c.zone(), inputs: c.inputs, plotraObjects: [], seed: c.seed, variation: 0.12 });
  const bs = res.plotraObjects.filter((o) => o.type === 'building');
  const desc = bs.map((b) => `${b.footprint.points.length}P${b.footprint.closed ? 'z' : ''}/${(b.detailing.blocks ?? []).length}A`).join(' ');
  console.log(`## ${c.name}: ${bs.length} Gebäude [${desc}]  ${res.messages.map((m) => m.message).filter((m) => /violat|Verstoß/.test(m)).join(';')}`);
  for (let bi = 0; bi < bs.length; bi++) {
    const b = bs[bi];
    const blocks = blocksOfBuilding(b);
    const shape = { pts: b.footprint.points.length, closed: !!b.footprint.closed, width: b.footprint.width, segs: b.footprint.points.slice(1).map((p, i) => r1(Math.hypot(p.x - b.footprint.points[i].x, p.y - b.footprint.points[i].y))) };
    for (let k = 0; k < blocks.length; k++) {
      const bl = blocks[k];
      const det = b.detailing.blocks?.[k] ?? {};
      const base = { case: c.name, building: bi, block: k, shape, typologyId: det.typologyId, floors: det.numberOfFloors, clPts: bl.centerline.length, len: r1(L(bl.centerline)), teilung: !!bl.teilung };
      if (dry) {
        const g = blockToGenInputs(bl, { state: 'SN', effort: 'normal' });
        recs.push({ ...base, parts: g.ok === false ? 0 : g.parts.length, skipped: g.ok === false ? g.reason_de : undefined });
        console.log(`  g${bi} b${k} ${det.typologyId} L=${base.len} cl${base.clPts} parts ${recs.at(-1).parts}${recs.at(-1).skipped ? ' SKIP ' + recs.at(-1).skipped : ''}`);
        flush();
        continue;
      }
      let rec;
      try {
        const tries = [];
        let geom = bl;
        tries.push({ how: 'Teilung', ...runGeom(geom, {}) });
        if (fallback) {
          for (let j = 1; j <= 4 && !tries.at(-1).conform && geom.teilung?.alt; j++) { geom = { ...geom, teilung: geom.teilung.alt }; tries.push({ how: `Ersatz ${j}`, ...runGeom(geom, {}) }); }
          if (!tries.at(-1).ok && bl.centerline.length >= 3) tries.push({ how: 'Ecke geteilt', ...runGeom(geom, { splitCorners: 'all' }) });
        }
        const fin = tries.find((t) => t.conform) ?? tries.find((t) => t.ok) ?? tries.at(-1);
        rec = { ...base, ok: fin.ok, conform: fin.conform, final: fin.how, ms: tries.reduce((s, t) => s + t.ms, 0), tries };
      } catch (e) { rec = { ...base, ok: false, conform: false, error: String(e).slice(0, 300), ms: 0 }; }
      recs.push(rec); flush();
      const f = rec.tries?.[0];
      console.log(`  g${bi} b${k} ${String(det.typologyId).padEnd(14)} L=${base.len} cl${base.clPts} ${rec.error ? 'FEHLER ' + rec.error : rec.conform ? 'konform' : rec.ok ? 'NICHT KONFORM ' + (f?.hard ?? []).join(',') : 'OHNE VARIANTE ' + (f?.skipped ?? f?.msgs?.join(' | ') ?? '')} ${rec.final ?? ''} ${rec.ms} ms parts ${f?.parts ?? '-'}`);
    }
  }
}
if (!dry) {
  const groups = {};
  for (const r of recs) { const k = r.case.replace(/-s\d+$/, ''); (groups[k] ??= []).push(r); }
  for (const [k, rs] of Object.entries(groups)) console.log(`SUMME ${k.padEnd(12)} Abschnitte ${rs.length}  konform ${rs.filter((r) => r.conform).length}  nicht konform ${rs.filter((r) => r.ok && !r.conform).length}  ohne Variante ${rs.filter((r) => !r.ok).length}  ${Math.round(rs.reduce((s, r) => s + r.ms, 0) / 1000)} s`);
}
console.log(`GESAMT ${Math.round((performance.now() - T0) / 1000)} s`);
