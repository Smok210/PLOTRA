// Erzeugt src/styles/tokens.css aus src/styles/tokens.json (W3C Design Tokens).
// Jeder Token wird als CSS-Custom-Property ausgegeben: bevorzugt der CSS-Name
// ($extensions.plotra.cssVar), zusätzlich ein systematischer Name (--color-semantic-primary …).
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const src = join(here, '../src/styles/tokens.json');
const out = join(here, '../src/styles/tokens.css');
const tokens = JSON.parse(readFileSync(src, 'utf8'));

const flat = new Map(); // path -> token
function walk(node, path) {
  if (node && typeof node === 'object' && !Array.isArray(node)) {
    if ('$value' in node) {
      flat.set(path.join('.'), node);
      return;
    }
    for (const [k, v] of Object.entries(node)) {
      if (k.startsWith('$')) continue;
      walk(v, [...path, k]);
    }
  }
}
walk(tokens, []);

// Schriften kommen aus tokens.json (Geist Variable / Geist Mono Variable, selbst ausgeliefert über @fontsource)
const FONT_OVERRIDE = {};

function resolve(value, depth = 0) {
  if (typeof value === 'string') {
    const m = value.match(/^\{(.+)\}$/);
    if (m && depth < 10) {
      const ref = flat.get(m[1]);
      if (ref) return resolve(ref.$value, depth + 1);
    }
    return value.replace(/\{([^}]+)\}/g, (_, p) => {
      const ref = flat.get(p);
      return ref ? String(resolve(ref.$value, depth + 1)) : `{${p}}`;
    });
  }
  return value;
}

function toCss(path, token) {
  if (FONT_OVERRIDE[path]) return FONT_OVERRIDE[path];
  const v = resolve(token.$value);
  const type = token.$type;
  if (Array.isArray(v)) {
    if (type === 'cubicBezier') return `cubic-bezier(${v.join(', ')})`;
    if (type === 'fontFamily') return v.map((f) => (/\s/.test(f) && !f.startsWith('"') ? `"${f}"` : f)).join(', ');
    if (type === 'shadow' || (v[0] && typeof v[0] === 'object' && 'offsetX' in v[0])) {
      return v
        .map((s) => `${s.inset ? 'inset ' : ''}${s.offsetX} ${s.offsetY} ${s.blur} ${s.spread ?? '0px'} ${resolve(s.color)}`)
        .join(', ');
    }
    return v.join(', ');
  }
  if (v && typeof v === 'object') {
    if ('duration' in v) {
      const tf = resolve(v.timingFunction);
      const tfCss = Array.isArray(tf) ? `cubic-bezier(${tf.join(', ')})` : tf;
      return `${resolve(v.duration)} ${tfCss} ${resolve(v.delay ?? '0ms')}`;
    }
    return JSON.stringify(v);
  }
  return String(v);
}

const lines = [];
const seen = new Set();
for (const [path, token] of flat) {
  const css = toCss(path, token);
  const sys = '--' + path.replace(/\./g, '-');
  if (!seen.has(sys)) {
    lines.push(`  ${sys}: ${css};`);
    seen.add(sys);
  }
  const cssName = token.$extensions?.plotra?.cssVar;
  if (cssName && typeof cssName === 'string' && cssName.startsWith('--') && !seen.has(cssName)) {
    lines.push(`  ${cssName}: ${css};`);
    seen.add(cssName);
  }
}

const header = '/* AUTOGENERIERT aus tokens.json – nicht von Hand bearbeiten (npm run gen:tokens) */\n';
writeFileSync(out, `${header}:root {\n${lines.join('\n')}\n}\n`);
console.log(`tokens.css: ${lines.length} Custom Properties`);

// Markenpalette zusätzlich als TypeScript für Szene (three.js), Karte (Mapbox) und SVG-Export: eine Quelle, zwei Ausgaben.
const brand = tokens.color?.brand ?? {};
const keys = Object.keys(brand).filter((k) => !k.startsWith('$'));
const tsOut = join(here, '../src/lib/palette.gen.ts');
const ts = [
  '// AUTOGENERIERT aus src/styles/tokens.json (color.brand) – nicht von Hand bearbeiten (npm run gen:tokens)',
  '// Die einzigen Farbwerte der App. CSS nutzt die gleichnamigen Custom Properties (z. B. --frost-50).',
  'const HEX = {',
  ...keys.map((k) => `  ${k}: '${brand[k].$value}',`),
  '} as const;',
  'export type PalKey = keyof typeof HEX;',
  'export const PAL: Readonly<Record<PalKey, string>> = HEX;',
  '/** Zahlenform für three.js */',
  'export const PALN: Readonly<Record<PalKey, number>> = {',
  ...keys.map((k) => `  ${k}: 0x${brand[k].$value.slice(1).toLowerCase()},`),
  '};',
  '/** Palettenfarbe mit Deckkraft als rgba()-Zeichenkette (Canvas, Mapbox, SVG) */',
  'export function palA(key: PalKey, alpha: number): string {',
  '  const h = PAL[key];',
  '  const n = parseInt(h.slice(1), 16);',
  '  return `rgba(${(n >> 16) & 255}, ${(n >> 8) & 255}, ${n & 255}, ${alpha})`;',
  '}',
  '/** Palettenfarbe als [r, g, b] (0–255) */',
  'export function palRgb(key: PalKey): [number, number, number] {',
  '  const n = parseInt(PAL[key].slice(1), 16);',
  '  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];',
  '}',
  ''
].join('\n');
writeFileSync(tsOut, ts);
console.log(`palette.gen.ts: ${keys.length} Farben`);
