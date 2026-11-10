#!/usr/bin/env node
// Baut @plotra/floorplan als ein ESM-Bundle für Node (dist/index.js) – ohne Vite.
// - löst den Pfad-Alias `@/` auf, bettet JSON-Daten ein und lädt `?raw`-Importe als Text
// - keine Source-Maps und keine Kommentare im Bundle (Server-Code, wird nie an Browser ausgeliefert)
// - die interne Referenzbibliothek (src/data/internal) wird nie eingebettet (Abbruch, falls doch referenziert)
import { build } from 'esbuild';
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
    b.onResolve({ filter: /\?raw$/ }, (args) => ({ path: resolve(args.resolveDir, args.path.replace(/\?raw$/, '')), namespace: 'raw' }));
    b.onLoad({ filter: /.*/, namespace: 'raw' }, async (args) => ({ contents: await readFile(args.path, 'utf8'), loader: 'text' }));
  },
};

const result = await build({
  entryPoints: { index: resolve(src, 'host/index.ts'), worker: resolve(src, 'worker/node.worker.ts') },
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
});

const inputs = Object.keys(result.metafile.inputs);
const internal = inputs.filter((p) => p.includes('data/internal'));
if (internal.length) {
  console.error(`build: interne Daten im Bundle – Abbruch:\n  ${internal.join('\n  ')}`);
  process.exit(1);
}
const bytes = Object.values(result.metafile.outputs).reduce((s, o) => s + o.bytes, 0);
console.log(`build: dist/index.js + dist/worker.js (${(bytes / 1024).toFixed(0)} kB, ${inputs.length} Quelldateien)`);
