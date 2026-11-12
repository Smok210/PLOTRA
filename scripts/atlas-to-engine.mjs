import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const atlasDir = join(here, '..', 'packages', 'floorplan', 'out', 'atlas');
const outFile = join(here, '..', 'packages', 'engine', 'src', 'feasibilityAtlas.ts');

const TYPE_MAP = { '1Zi': 'Studio', '2Zi': '1-bed', '3Zi': '2-bed', '4Zi': '3-bed', '5Zi': '4-bed' };
const VARIANTS = ['dual', 'head', 'L-dual', 'L-head', 'corner', 'single'];
const TYPES = ['Studio', '1-bed', '2-bed', '3-bed', '4-bed'];

const files = readdirSync(atlasDir).filter((f) => /^atlas-.*-of-.*\.json$/.test(f)).sort();
const cells = new Map(); // key variant|type|d|w -> ok
let records = 0;
for (const f of files) {
  const arr = JSON.parse(readFileSync(join(atlasDir, f), 'utf8'));
  for (const r of arr) {
    records++;
    const type = TYPE_MAP[r.unitType];
    if (!type || !VARIANTS.includes(r.variant)) continue;
    const key = `${r.variant}|${type}|${r.dMm}|${r.wMm}`;
    cells.set(key, (cells.get(key) || false) || r.ok === true);
  }
}

// (variant, type) -> Map(dMm -> {min,max})
const agg = new Map();
for (const [key, ok] of cells) {
  const [variant, type, d, w] = key.split('|');
  const k = `${variant}|${type}`;
  if (!agg.has(k)) agg.set(k, new Map());
  const m = agg.get(k);
  const dm = Number(d);
  if (!m.has(dm)) m.set(dm, { min: null, max: null });
  if (ok) {
    const e = m.get(dm);
    const wm = Number(w);
    if (e.min === null || wm < e.min) e.min = wm;
    if (e.max === null || wm > e.max) e.max = wm;
  }
}

const num = (mm) => String(mm / 1000);
let out = `// ERZEUGT von scripts/atlas-to-engine.mjs aus packages/floorplan/out/atlas – nicht von Hand ändern.
// Vergröberte Machbarkeit des Grundrissgenerators: je Feldart, Wohnungstyp und Feldtiefe die kleinste und größte
// Fassadenbreite (m), bei der ein Grundriss ableitbar ist (null = in keiner Breite). Raster der Messung: 0,625 m.
import type { UnitType } from './typologies.js';

export type AtlasKind = 'dual' | 'head' | 'L-dual' | 'L-head' | 'corner' | 'single';
export interface AtlasRow { depth: number; range: [min: number, max: number] | null }
export const ATLAS_GRID = 0.625;
export const FEASIBILITY_ATLAS: Record<AtlasKind, Record<UnitType, AtlasRow[]>> = {
`;
for (const v of VARIANTS) {
  const vk = /^[A-Za-z_]\w*$/.test(v) ? v : `'${v}'`;
  out += `  ${vk}: {\n`;
  for (const t of TYPES) {
    const tk = /^[A-Za-z_]\w*$/.test(t) ? t : `'${t}'`;
    const m = agg.get(`${v}|${t}`);
    const rows = m ? [...m.entries()].sort((a, b) => a[0] - b[0]) : [];
    out += `    ${tk}: [\n`;
    for (const [d, e] of rows) {
      const range = e.min === null ? 'null' : `[${num(e.min)}, ${num(e.max)}]`;
      out += `      { depth: ${num(d)}, range: ${range} },\n`;
    }
    out += `    ],\n`;
  }
  out += `  },\n`;
}
out += `};\n`;
writeFileSync(outFile, out);
console.log(`Datensätze gelesen: ${records}, Zellen: ${cells.size}`);
