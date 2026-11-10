#!/usr/bin/env node
// Prüft das gebaute Web-Bundle (dist/): Es darf keinen Code des Grundrissgenerators (@plotra/floorplan) enthalten.
// Fingerabdrücke = Zeichenketten, die nur im Generator vorkommen (Schemata, Regel- und Musterkennungen, Meldungen).
// Abbruch mit Exit-Code 1 bei einem Treffer. Aufruf nach `vite build`: node scripts/check-no-floorplan.mjs
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const dist = join(root, 'dist');
const FINGERPRINTS = [
  'bkgh-priors',
  'bkgh-access-priors',
  'bkgh-pattern-candidates',
  'deriveUnit',
  'segmentDP',
  'certifyLibrary',
  'Z2-4Zi-ENDE',
  'WOHNFLUR_LIBRARY',
  'Swiss Dwellings',
  'safetyBrakeHit',
];

const files = [];
const walk = (d) => {
  for (const e of readdirSync(d)) {
    const p = join(d, e);
    if (statSync(p).isDirectory()) walk(p);
    else if (/\.(js|mjs|html|css|json|map|txt)$/.test(e)) files.push(p);
  }
};
try {
  walk(dist);
} catch {
  console.error('check-no-floorplan: dist/ fehlt – erst vite build ausführen');
  process.exit(1);
}
const hits = [];
for (const f of files) {
  const s = readFileSync(f, 'utf8');
  for (const fp of FINGERPRINTS) if (s.includes(fp)) hits.push(`${relative(root, f)}: ${fp}`);
}
if (hits.length) {
  console.error(`check-no-floorplan: Generator-Code im Web-Bundle gefunden – Abbruch:\n  ${hits.join('\n  ')}`);
  process.exit(1);
}
console.log(`check-no-floorplan: ok (${files.length} Dateien geprüft, ${FINGERPRINTS.length} Fingerabdrücke)`);
