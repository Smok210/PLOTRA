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

const FONT_OVERRIDE = {
  // Borna-Schriftdateien sind nicht verfügbar → DM Sans als Fallback vorne.
  'font.family.brand': '"DM Sans", Avenir, Helvetica, Arial, sans-serif',
  'font.family.sans': '"DM Sans", ui-sans-serif, system-ui, -apple-system, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif'
};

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
