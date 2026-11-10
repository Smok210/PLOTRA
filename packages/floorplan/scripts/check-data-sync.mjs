#!/usr/bin/env node
// Prüft, dass die ausgelieferten Daten in src/data/ dem Stand in research/ entsprechen (Fixer-Runde 1, Review
// Phase B): typecheck/test/golden laufen gegen src/data, der Build kopiert vorher neu (vor Build und Dev-Server → copy-data).
// Weichen beide ab, prüfen die Tests andere Daten, als ausgeliefert werden.
//
//  1. SHA-256 von src/data/rules.json und state-profiles.json = research/… und = data-hash.json.
//  2. Für jedes auslieferbare Artefakt des Manifests (pathBase 'manifest', shippable): SHA-256 von
//     src/data/derived/<path> = Manifest = data-hash.json.
//  3. data-hash.json `derivedInputsStale` ist leer (die Ableitungen wurden mit den aktuellen Regeldaten erzeugt).
//  4. RFC 012: research/patterns-accepted.json (Freigaben des Büros, optional) = src/data/… = data-hash.json.
//  5. RFC 015: research/derived/entwurfsstrategien.json (Strategiekatalog, optional) ⇔ Projektion
//     src/data/derived/entwurfsstrategien.json: data-hash.json nennt die SHA-256 der Projektion und der Quelle.
//
// Fehlt research/derived/manifest.json, werden nur die Regeldaten geprüft (frischer Checkout ohne Pipeline-Lauf).
// Abhilfe bei Fehlern: `node scripts/copy-data.mjs`; bei (3) zuerst die datapipeline (`make priors`).
// Exit 0 = synchron, 1 = Abweichung. Aufruf: node scripts/check-data-sync.mjs [--research-dir <p>] [--data-dir <p>]
import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

function argValue(name) {
  const i = process.argv.indexOf(name);
  return i >= 0 && process.argv[i + 1] ? resolve(process.argv[i + 1]) : null;
}

const appDir = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const researchDir = argValue('--research-dir') ?? resolve(appDir, '../research');
const dataDir = argValue('--data-dir') ?? resolve(appDir, 'src/data');
const sha = (p) => createHash('sha256').update(readFileSync(p)).digest('hex');
const short = (h) => (typeof h === 'string' ? `${h.slice(0, 12)}…` : String(h));

const errors = [];
const hashFile = resolve(dataDir, 'data-hash.json');
const dataHash = existsSync(hashFile) ? JSON.parse(readFileSync(hashFile, 'utf8')) : null;
if (!dataHash) errors.push('src/data/data-hash.json fehlt');

for (const f of ['rules.json', 'state-profiles.json']) {
  const src = resolve(researchDir, f);
  const dst = resolve(dataDir, f);
  if (!existsSync(src) || !existsSync(dst)) {
    errors.push(`${f}: fehlt in ${existsSync(src) ? 'src/data' : 'research'}`);
    continue;
  }
  const a = sha(src);
  const b = sha(dst);
  if (a !== b) errors.push(`${f}: src/data ${short(b)} ≠ research ${short(a)}`);
  if (dataHash && dataHash.sha256?.[f] !== b) errors.push(`${f}: data-hash.json ${short(dataHash.sha256?.[f])} ≠ Datei ${short(b)}`);
}

// RFC 012: optional office decisions research/patterns-accepted.json ≡ src/data/patterns-accepted.json
{
  const f = 'patterns-accepted.json';
  const src = resolve(researchDir, f);
  const dst = resolve(dataDir, f);
  if (existsSync(src) !== existsSync(dst)) errors.push(`${f}: ${existsSync(src) ? 'fehlt in src/data' : 'in src/data, aber nicht (mehr) in research'}`);
  else if (existsSync(src)) {
    const a = sha(src);
    const b = sha(dst);
    if (a !== b) errors.push(`${f}: src/data ${short(b)} ≠ research ${short(a)}`);
    if (dataHash && dataHash.sha256?.[f] !== b) errors.push(`${f}: data-hash.json ${short(dataHash.sha256?.[f])} ≠ Datei ${short(b)}`);
  }
}

const manifestPath = resolve(researchDir, 'derived', 'manifest.json');
if (existsSync(manifestPath)) {
  const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'));
  for (const e of manifest.artifacts ?? []) {
    if (e.pathBase !== 'manifest' || e.shippable !== true) continue;
    const dst = resolve(dataDir, 'derived', e.path);
    if (!existsSync(dst)) {
      errors.push(`derived/${e.path}: fehlt in src/data/derived`);
      continue;
    }
    const got = sha(dst);
    if (got !== e.sha256) errors.push(`derived/${e.path}: src/data ${short(got)} ≠ Manifest ${short(e.sha256)}`);
    const rec = dataHash?.derived?.[e.path]?.sha256;
    if (dataHash && rec !== got) errors.push(`derived/${e.path}: data-hash.json ${short(rec)} ≠ Datei ${short(got)}`);
  }
  const stale = dataHash?.derivedInputsStale ?? [];
  if (stale.length) errors.push(`Ableitungen mit anderem Stand von ${stale.join(', ')} erzeugt (derivedInputsStale) – datapipeline: make priors`);
}

// RFC 015: strategy catalogue projection (copy-data step 9)
{
  const f = 'entwurfsstrategien.json';
  const src = resolve(researchDir, 'derived', f);
  const dst = resolve(dataDir, 'derived', f);
  if (existsSync(src) !== existsSync(dst)) errors.push(`derived/${f}: ${existsSync(src) ? 'Projektion fehlt in src/data/derived' : 'in src/data/derived, aber nicht (mehr) in research/derived'}`);
  else if (existsSync(src)) {
    const rec = dataHash?.derived?.[f];
    if (dataHash && rec?.sha256 !== sha(dst)) errors.push(`derived/${f}: data-hash.json ${short(rec?.sha256)} ≠ Projektion ${short(sha(dst))}`);
    if (dataHash && rec?.sourceSha256 !== sha(src)) errors.push(`derived/${f}: Projektion aus ${short(rec?.sourceSha256)}, research ${short(sha(src))}`);
  }
}

if (errors.length) {
  process.stderr.write(`check-data-sync: src/data weicht von research/ ab:\n  - ${errors.join('\n  - ')}\nAbhilfe: node scripts/copy-data.mjs (bei derivedInputsStale zuerst datapipeline make priors)\n`);
  process.exit(1);
}
process.stdout.write('check-data-sync: src/data entspricht research/ (Regeldaten und ausgelieferte Ableitungen)\n');
