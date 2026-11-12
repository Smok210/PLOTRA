import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const here = dirname(fileURLToPath(import.meta.url));
const src = join(here, '..', 'packages', 'floorplan', 'out', 'sectionAtlas', 'all.json');
const dst = join(here, '..', 'packages', 'engine', 'src', 'sectionAtlas.ts');

const TYPE = { '1Zi': 'Studio', '2Zi': '1-bed', '3Zi': '2-bed', '4Zi': '3-bed', '5Zi': '4-bed' };
const KINDS = ['dual', 'head', 'L', 'single', 'corner'];
const TYPES = ['Studio', '1-bed', '2-bed', '3-bed', '4-bed'];
const bucket = (x) => Math.round((Math.round(x / 0.625) * 0.625) * 1000) / 1000;

const all = JSON.parse(readFileSync(src, 'utf8'));
const cells = new Map();
let nFields = 0;
for (const rec of all) {
  if (!Array.isArray(rec.fields)) continue;
  for (const f of rec.fields) {
    nFields++;
    const t = TYPE[f.type];
    if (!t) continue;
    const key = [f.kind, t, bucket(f.d), bucket(f.w)].join('|');
    const c = cells.get(key) || { kind: f.kind, t, d: bucket(f.d), w: bucket(f.w), n: 0, ok: 0 };
    c.n++;
    if (f.ok) c.ok++;
    cells.set(key, c);
  }
}
const valid = [...cells.values()].filter((c) => c.n >= 3);
const fmt = (a) => '[' + a.join(', ') + ']';
let out = `// ERZEUGT von scripts/section-atlas-to-engine.mjs aus packages/floorplan/out/sectionAtlas/all.json – nicht von Hand ändern.
// Machbarkeit des Grundrissgenerators auf echten Engine-Abschnitten (Gebäudetiefe 13 m): je Feldart, Wohnungstyp und
// Feldtiefe die Fassadenbreiten (m, Raster 0,625), bei denen ein Grundriss gefunden wird (ok) bzw. nicht (bad).
import type { UnitType } from './typologies.js';

export type SectionKind = 'dual' | 'head' | 'L' | 'single' | 'corner';
export interface SectionAtlasRow { depth: number; ok: number[]; bad: number[] }
export const SECTION_ATLAS_GRID = 0.625;
/** Gebäudetiefen (m), für die die Messung gilt */
export const SECTION_ATLAS_WIDTH: [number, number] = [12, 14.5];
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
      const ok = r.filter((c) => c.ok / c.n >= 0.8).map((c) => c.w);
      const bad = r.filter((c) => c.ok / c.n < 0.8).map((c) => c.w);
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
