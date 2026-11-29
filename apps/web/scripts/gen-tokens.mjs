// Erzeugt src/styles/tokens.css aus src/styles/tokens.json (W3C Design Tokens) und der Markenpalette
// packages/marke/marke.json (gemeinsam mit der Website; color.brand und deren dunkle Werte stehen nur dort).
// Jeder Token wird als CSS-Custom-Property ausgegeben: bevorzugt der CSS-Name
// ($extensions.plotra.cssVar), zusätzlich ein systematischer Name (--color-semantic-primary …).
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const src = join(here, '../src/styles/tokens.json');
const out = join(here, '../src/styles/tokens.css');
const tokens = JSON.parse(readFileSync(src, 'utf8'));
const marke = JSON.parse(readFileSync(join(here, '../../../packages/marke/marke.json'), 'utf8'));
// Markenpalette vorn in color einsetzen, ihre dunklen Werte vorn in dark
if (tokens.color?.brand) throw new Error('tokens.json: color.brand gehört nach packages/marke/marke.json');
tokens.color = { brand: marke.color.brand, ...tokens.color };
const { $description: _markeDarkInfo, ...markeDark } = marke.dark ?? {};
tokens.dark = { ...markeDark, ...tokens.dark };

const flat = new Map(); // path -> token
function walk(node, path) {
  if (node && typeof node === 'object' && !Array.isArray(node)) {
    if ('$value' in node) {
      flat.set(path.join('.'), node);
      return;
    }
    for (const [k, v] of Object.entries(node)) {
      if (k.startsWith('$')) continue;
      if (path.length === 0 && k === 'dark') continue; // dunkler Modus: eigene Überschreibungen, siehe unten
      walk(v, [...path, k]);
    }
  }
}
walk(tokens, []);

// Schriften kommen aus tokens.json (Geist Variable / Geist Mono Variable, selbst ausgeliefert über @fontsource)
const FONT_OVERRIDE = {};

// Dunkler Modus (Farbkonzept B): `dark` in tokens.json ordnet Token-Pfaden (z. B. "color.brand.graphite100") neue Werte zu.
// Alle Tokens werden mit diesen Überschreibungen noch einmal aufgelöst; jede Custom Property, deren Wert sich ändert, landet
// in :root[data-theme="dark"]. So schalten Marken-Variablen und aufgelöste Aliase (--text-color …) gemeinsam um.
const darkOverrides = Object.entries(tokens.dark ?? {}).filter(([k]) => !k.startsWith('$'));
for (const [p] of darkOverrides) if (!flat.has(p)) throw new Error(`dark: unbekannter Token-Pfad ${p}`);
const darkFlat = new Map(flat);
for (const [p, v] of darkOverrides) darkFlat.set(p, { ...flat.get(p), $value: v });

let table = flat; // aktuell aufgelöste Tabelle (hell oder dunkel)

function resolve(value, depth = 0) {
  if (typeof value === 'string') {
    const m = value.match(/^\{(.+)\}$/);
    if (m && depth < 10) {
      const ref = table.get(m[1]);
      if (ref) return resolve(ref.$value, depth + 1);
    }
    return value.replace(/\{([^}]+)\}/g, (_, p) => {
      const ref = table.get(p);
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

/** Liste [name, wert] aller Custom Properties für die aktuelle Tabelle */
function emit() {
  const decl = [];
  const seen = new Set();
  for (const [path, token] of table) {
    const css = toCss(path, token);
    const sys = '--' + path.replace(/\./g, '-');
    if (!seen.has(sys)) {
      decl.push([sys, css]);
      seen.add(sys);
    }
    const cssName = token.$extensions?.plotra?.cssVar;
    if (cssName && typeof cssName === 'string' && cssName.startsWith('--') && !seen.has(cssName)) {
      decl.push([cssName, css]);
      seen.add(cssName);
    }
  }
  return decl;
}

table = flat;
const light = emit();
table = darkFlat;
const darkAll = new Map(emit());
table = flat;
const dark = light.filter(([n, v]) => darkAll.get(n) !== v).map(([n]) => [n, darkAll.get(n)]);

const header = '/* AUTOGENERIERT aus tokens.json – nicht von Hand bearbeiten (npm run gen:tokens) */\n';
const block = (decl) => decl.map(([n, v]) => `  ${n}: ${v};`).join('\n');
// [data-theme="light"] erlaubt helle Inseln im dunklen Modus (Planblätter, Bericht, Druck und Export bleiben hell).
writeFileSync(
  out,
  `${header}:root,\n[data-theme="light"] {\n${block(light)}\n  color-scheme: light;\n}\n\n` +
    `/* Dunkler Modus (Farbkonzept B): dieselben Namen, dunkle Werte */\n:root[data-theme="dark"],\n[data-theme="dark"] {\n${block(dark)}\n  color-scheme: dark;\n}\n`
);
console.log(`tokens.css: ${light.length} Custom Properties, ${dark.length} im dunklen Modus`);

// Markenpalette zusätzlich als TypeScript für Szene (three.js), Karte (Mapbox) und SVG-Export: eine Quelle, zwei Ausgaben.
const brand = tokens.color?.brand ?? {};
const keys = Object.keys(brand).filter((k) => !k.startsWith('$'));
const tsOut = join(here, '../src/lib/palette.gen.ts');
const ts = [
  '// AUTOGENERIERT aus packages/marke/marke.json (color.brand) – nicht von Hand bearbeiten (npm run gen:tokens)',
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
  '/** Markenfarben im dunklen Modus (aus tokens.json `dark`); nicht überschriebene Farben wie hell */',
  'export const PAL_DARK: Readonly<Record<PalKey, string>> = {',
  '  ...HEX,',
  ...darkOverrides.filter(([p]) => p.startsWith('color.brand.')).map(([p, v]) => `  ${p.slice(12)}: '${v}',`),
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
