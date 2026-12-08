import { readFileSync, writeFileSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const here = dirname(fileURLToPath(import.meta.url));
const srcDir = join(here, '..', 'packages', 'floorplan', 'out', 'sectionAtlas');
const src = join(srcDir, 'all.json');
const dst = join(here, '..', 'packages', 'engine', 'src', 'sectionAtlas.ts');

const TYPE = { '1Zi': 'Studio', '2Zi': '1-bed', '3Zi': '2-bed', '4Zi': '3-bed', '5Zi': '4-bed' };
// 'Ll' = L-Feld am Längskern (Zweispänner): andere Grenzen als am Querkern (Messung 12.11.2026: 3 Zi ab 8,1 statt 7,5 m)
const KINDS = ['dual', 'head', 'L', 'Ll', 'single', 'corner'];
// Tiefe feiner als die Breite rastern: 6,0 / 6,3 / 6,55 m verhalten sich verschieden
const bucketD = (x) => Math.round((Math.round(x / 0.25) * 0.25) * 1000) / 1000;
const TYPES = ['Studio', '1-bed', '2-bed', '3-bed', '4-bed'];
// eine Zelle gilt als planbar, wenn mindestens 90 % ihrer gemessenen Felder einen Grundriss haben (Randzellen mit 80 %
// enthielten Felder ohne Grundriss, Vergleichslauf 12.11.2026)
const OK_MIN = 0.9;
const bucket = (x) => Math.round((Math.round(x / 0.625) * 0.625) * 1000) / 1000;

// Shards je Gebäudetiefe (sections-w<W>-<i>-of-<n>.json, Messung mit BKG_ATLAS_WIDTH) zu all.json mergen
const shardFiles = readdirSync(srcDir).filter((f) => /^sections-w[\d.]+-\d+-of-\d+\.json$/.test(f)).sort();
if (!shardFiles.length) throw new Error('keine Shard-Dateien sections-w*-*.json in ' + srcDir);
const all = shardFiles.flatMap((f) => JSON.parse(readFileSync(join(srcDir, f), 'utf8')));
writeFileSync(src, JSON.stringify(all));
const widths = [...new Set(all.map((r) => r.W))].sort((a, b) => a - b);
console.log(`Shards: ${shardFiles.length}, Datensätze: ${all.length}, Tiefen: ${widths.join(', ')}`);
const WMIN = Math.min(...widths), WMAX = Math.max(...widths);
const cells = new Map();
let nFields = 0;
for (const rec of all) {
  if (!Array.isArray(rec.fields)) continue;
  for (const f of rec.fields) {
    nFields++;
    const t = TYPE[f.type];
    if (!t) continue;
    const kind = f.kind === 'L' && rec.coreW < 4 ? 'Ll' : f.kind;
    const key = [kind, t, bucketD(f.d), bucket(f.w)].join('|');
    const c = cells.get(key) || { kind, t, d: bucketD(f.d), w: bucket(f.w), n: 0, ok: 0 };
    c.n++;
    if (f.ok) c.ok++;
    cells.set(key, c);
  }
}
const valid = [...cells.values()].filter((c) => c.n >= 3);
const fmt = (a) => '[' + a.join(', ') + ']';
// gemessener Bereich mit 0,5 m Rand (Feld-Tiefen verhalten sich zwischen den Messtiefen stetig)
const WIDTH_LO = WMIN - 0.5, WIDTH_HI = WMAX + 0.5;
let out = `// ERZEUGT von scripts/section-atlas-to-engine.mjs aus packages/floorplan/out/sectionAtlas/all.json – nicht von Hand ändern.
// Machbarkeit des Grundrissgenerators auf echten Engine-Abschnitten (Gebäudetiefen ${widths.join(', ')} m): je Feldart, Wohnungstyp und
// Feldtiefe die Fassadenbreiten (m, Raster 0,625), bei denen ein Grundriss gefunden wird (ok) bzw. nicht (bad).
import type { UnitType } from './typologies.js';

export type SectionKind = 'dual' | 'head' | 'L' | 'Ll' | 'single' | 'corner';
export interface SectionAtlasRow { depth: number; ok: number[]; bad: number[] }
export const SECTION_ATLAS_GRID = 0.625;
/** Gebäudetiefen (m), für die die Messung gilt */
export const SECTION_ATLAS_WIDTH: [number, number] = [${WIDTH_LO}, ${WIDTH_HI}];
export const SECTION_ATLAS: Record<SectionKind, Partial<Record<UnitType, SectionAtlasRow[]>>> = {
`;
for (const k of KINDS) {
  out += `  ${k}: {\n`;
  for (const t of TYPES) {
    const cs = valid.filter((c) => c.kind === k && c.t === t);
    if (!cs.length) continue;
    const depths = [...new Set(cs.map((c) => c.d))].sort((a, b) => a - b);
    const rows = depths.map((d) => {
      const r = cs.filter((c) => c.d === d).sort((a, b) => a.w - b.w);
      const ok = r.filter((c) => c.ok / c.n >= OK_MIN).map((c) => c.w);
      const bad = r.filter((c) => c.ok / c.n < OK_MIN).map((c) => c.w);
      return `{ depth: ${d}, ok: ${fmt(ok)}, bad: ${fmt(bad)} }`;
    });
    const key = t.includes('-') ? `'${t}'` : t;
    out += `    ${key}: [${rows.join(', ')}],\n`;
  }
  out += `  },\n`;
}
out += `};\n`;
writeFileSync(dst, out);
console.log(`Felder: ${nFields}, Zellen: ${valid.length}`);
