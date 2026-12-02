// Schreibt aus marke.json
//   marke.css – die Markenpalette als Custom Properties, hell in :root, dunkel unter [data-theme="dark"]
//   marke.ts  – dieselben Werte als Hex für Stellen ohne CSS (SVG-Attribute, Canvas, OG-Bilder)
// Die Website kopiert beide (npm run marke); die App liest marke.json direkt (apps/web/scripts/gen-tokens.mjs).
//   node packages/marke/bauen.mjs          schreibt beide Dateien
//   node packages/marke/bauen.mjs --pruefe  bricht ab, wenn sie nicht zu marke.json passen
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const marke = JSON.parse(readFileSync(join(here, 'marke.json'), 'utf8'));
const brand = marke.color.brand;

const name = (key) => {
  const css = brand[key].$extensions?.plotra?.cssVar;
  if (!css) throw new Error(`marke.json: color.brand.${key} hat keinen cssVar`);
  return css;
};
const keys = Object.keys(brand).filter((k) => !k.startsWith('$'));

const hell = keys.map((k) => `  ${name(k)}: ${brand[k].$value};`);
const dunkel = Object.entries(marke.dark ?? {})
  .filter(([p]) => p.startsWith('color.brand.'))
  .map(([p, v]) => {
    const k = p.slice('color.brand.'.length);
    if (!brand[k]) throw new Error(`marke.json dark: unbekannte Farbe ${p}`);
    return `  ${name(k)}: ${v};`;
  });

const css =
  '/* AUTOGENERIERT aus packages/marke/marke.json – nicht von Hand bearbeiten (node packages/marke/bauen.mjs) */\n' +
  '/* Markenpalette PLOTRA, gemeinsam für App und Website. Regeln: packages/marke/DESIGN.md */\n' +
  `:root {\n${hell.join('\n')}\n}\n\n` +
  `[data-theme="dark"] {\n${dunkel.join('\n')}\n}\n`;

const ts =
  '// AUTOGENERIERT aus packages/marke/marke.json – nicht von Hand bearbeiten (node packages/marke/bauen.mjs)\n' +
  '// Markenpalette als Hex für SVG-Attribute, Canvas und OG-Bilder. In CSS immer die Custom Property (var(--graphite-100)).\n' +
  'export const MARKE = {\n' +
  keys.map((k) => `  ${k}: '${brand[k].$value}',`).join('\n') +
  '\n} as const;\nexport type MarkenFarbe = keyof typeof MARKE;\n';

// Design-System (system.json): drei Schichten roh → bedeutung → komponente, jeder Token als --p-<pfad>.
// Verweise {roh.abstand.8} → var(--p-abstand-8), {marke.graphite100} → var(--graphite-100).
// In „komponente“ sind Maße reine Zahlen (Vielfache von --p-px); komponenten.css multipliziert erst am Element
// (calc(var(--p-knopf-hoehe) * var(--p-px))), sonst würde --p-px schon auf :root aufgelöst und Szenen skalierten nicht mit.
const system = JSON.parse(readFileSync(join(here, 'system.json'), 'utf8'));
const SCHICHT_PRAEFIX = { roh: '', bedeutung: '', komponente: '' };
const varName = (pfad) => '--p-' + pfad.slice(1).join('-');
const tokens = [];
const sammle = (knoten, pfad) => {
  for (const [k, v] of Object.entries(knoten)) {
    if (k.startsWith('$')) continue;
    if (v && typeof v === 'object' && '$value' in v) tokens.push({ pfad: [...pfad, k], wert: String(v.$value), info: v.$description });
    else if (v && typeof v === 'object') sammle(v, [...pfad, k]);
  }
};
for (const schicht of Object.keys(SCHICHT_PRAEFIX)) sammle(system[schicht], [schicht]);
const bekannt = new Set(tokens.map((t) => t.pfad.join('.')));
const aufloesen = (wert, pfad) => {
  const ersetzt = wert.replace(/\{([^}]+)\}/g, (_, ref) => {
    if (ref.startsWith('marke.')) {
      const k = ref.slice(6);
      if (!brand[k]) throw new Error(`system.json ${pfad.join('.')}: unbekannte Markenfarbe ${ref}`);
      return `var(${name(k)})`;
    }
    if (!bekannt.has(ref)) throw new Error(`system.json ${pfad.join('.')}: unbekannter Verweis ${ref}`);
    return `var(${varName(ref.split('.'))})`;
  });
  return ersetzt;
};
const zeilen = [];
let gruppe = '';
for (const t of tokens) {
  const g = t.pfad.slice(0, 2).join('.');
  if (g !== gruppe) { zeilen.push(`\n  /* ${g} */`); gruppe = g; }
  zeilen.push(`  ${varName(t.pfad)}: ${aufloesen(t.wert, t.pfad)};${t.info ? ` /* ${t.info} */` : ''}`);
}
const systemCss =
  '/* AUTOGENERIERT aus packages/marke/system.json – nicht von Hand bearbeiten (node packages/marke/bauen.mjs) */\n' +
  '/* Design-System PLOTRA für App und Website: roh → bedeutung → komponente. Braucht marke.css (Markenfarben). Regeln: DESIGN.md */\n' +
  `:root {${zeilen.join('\n')}\n}\n`;

// Bewegung als Zahlen für Motion/GSAP (Website) und Svelte (App): dieselben Kurven und Dauern wie system.css
const kurveZahlen = (v) => v.match(/-?\d*\.?\d+/g).map(Number);
const ms = (v) => parseFloat(v);
const bewegungTs =
  '// Erzeugt von packages/marke/bauen.mjs aus system.json (roh.dauer, roh.kurve) – nicht von Hand ändern.\n' +
  '// Eine Bewegungsregel für App und Website (DESIGN.md „Bewegung“): Kurven als Zahlenfeld für cubic-bezier, Dauern in ms und s.\n' +
  `export const KURVE_AUS = [${kurveZahlen(system.roh.kurve.aus.$value).join(', ')}] as const;\n` +
  `export const KURVE_BEWEGUNG = [${kurveZahlen(system.roh.kurve.bewegung.$value).join(', ')}] as const;\n` +
  `export const DAUER_MS = { ${Object.entries(system.roh.dauer).filter(([k]) => !k.startsWith('$')).map(([k, v]) => `${k}: ${ms(v.$value)}`).join(', ')} } as const;\n` +
  `export const DAUER_S = { ${Object.entries(system.roh.dauer).filter(([k]) => !k.startsWith('$')).map(([k, v]) => `${k}: ${ms(v.$value) / 1000}`).join(', ')} } as const;\n`;
const dateien = [
  [join(here, 'marke.css'), css],
  [join(here, 'marke.ts'), ts],
  [join(here, 'system.css'), systemCss],
  [join(here, 'bewegung.ts'), bewegungTs]
];
if (process.argv.includes('--pruefe')) {
  for (const [ziel, inhalt] of dateien) {
    if (!existsSync(ziel) || readFileSync(ziel, 'utf8') !== inhalt) {
      console.error(`${ziel} passt nicht zu marke.json – node packages/marke/bauen.mjs ausführen`);
      process.exit(1);
    }
  }
  console.log('marke.css, marke.ts, system.css und bewegung.ts sind aktuell');
} else {
  for (const [ziel, inhalt] of dateien) writeFileSync(ziel, inhalt);
  console.log(`marke.css und marke.ts: ${hell.length} Farben, ${dunkel.length} im dunklen Modus; system.css: ${tokens.length} Tokens`);
}
