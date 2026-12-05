#!/usr/bin/env node
// Baut @plotra/floorplan als ein ESM-Bundle für Node (dist/index.js) – ohne Vite.
// - löst den Pfad-Alias `@/` auf, bettet JSON-Daten ein und lädt `?raw`-Importe als Text
// - keine Source-Maps und keine Kommentare im Bundle (Server-Code, wird nie an Browser ausgeliefert)
// - die interne Referenzbibliothek (src/data/internal) wird nie eingebettet (Abbruch, falls doch referenziert)
import { build } from 'esbuild';
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const src = resolve(root, 'src');

/** `@/x` → src/x; `…?raw` → Datei als String */
const plugin = {
  name: 'plotra-floorplan',
  setup(b) {
    b.onResolve({ filter: /^@\// }, async (args) => {
      const raw = args.path.endsWith('?raw');
      const p = args.path.replace(/^@\//, '').replace(/\?raw$/, '');
      if (raw) return { path: resolve(src, p), namespace: 'raw' };
      const r = await b.resolve(`./${p}`, { resolveDir: src, kind: args.kind });
      return r;
    });
    // Normwerte der Möblierung (Dok. 58): eine Quelle mit Editor und Server-Prüfung, ins Bundle eingebettet (kein Laufzeit-Import)
    b.onResolve({ filter: /^@plotra\/engine\/clearances$/ }, () => ({ path: resolve(root, '../engine/src/clearances.ts') }));
    b.onResolve({ filter: /\?raw$/ }, (args) => ({ path: resolve(args.resolveDir, args.path.replace(/\?raw$/, '')), namespace: 'raw' }));
    b.onLoad({ filter: /.*/, namespace: 'raw' }, async (args) => ({ contents: await readFile(args.path, 'utf8'), loader: 'text' }));
  },
};

const common = {
  absWorkingDir: root,
  entryPoints: { index: resolve(src, 'host/index.ts'), worker: resolve(src, 'worker/node.worker.ts'), alternatives: resolve(src, 'host/alternatives.worker.ts') },
  outdir: resolve(root, 'dist'),
  bundle: true,
  platform: 'node',
  format: 'esm',
  target: 'node24',
  packages: 'external',
  sourcemap: false,
  legalComments: 'none',
  minifySyntax: true,
  minifyWhitespace: true,
  metafile: true,
  logLevel: 'warning',
  plugins: [plugin],
};

// Durchlauf 1: nur Analyse (nichts schreiben) → Hash über alle gebündelten Quelldateien (ohne node_modules)
const pass1 = await build({ ...common, write: false, define: { __FLOORPLAN_BUILD_HASH__: '"pending"' } });
const hashFiles = Object.keys(pass1.metafile.inputs)
  .filter((p) => !p.includes('node_modules'))
  .sort();
const hasher = createHash('sha256');
for (const key of hashFiles) {
  const file = resolve(root, key.startsWith('raw:') ? key.slice(4) : key);
  hasher.update(key + '\0');
  hasher.update(await readFile(file));
  hasher.update('\0');
}
const buildHash = hasher.digest('hex').slice(0, 16);

// Durchlauf 2: schreibt dist mit eingebettetem Hash
const result = await build({ ...common, define: { __FLOORPLAN_BUILD_HASH__: JSON.stringify(buildHash) } });

const inputs = Object.keys(result.metafile.inputs);
const internal = inputs.filter((p) => p.includes('data/internal'));
if (internal.length) {
  console.error(`build: interne Daten im Bundle – Abbruch:\n  ${internal.join('\n  ')}`);
  process.exit(1);
}
const bytes = Object.values(result.metafile.outputs).reduce((s, o) => s + o.bytes, 0);
console.log(`build: dist/index.js + dist/worker.js + dist/alternatives.js (${(bytes / 1024).toFixed(0)} kB, ${inputs.length} Quelldateien) · Quell-Hash ${buildHash}`);
