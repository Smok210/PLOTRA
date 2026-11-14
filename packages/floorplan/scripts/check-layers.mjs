#!/usr/bin/env node
// Prüft Importschichten und Determinismus-Konventionen (module-contracts §0.2, §0.5). Läuft in CI (npm run lint).
//
//  L0 model · L1 core · L2 geom · L2.5 site (RFC 026: Grundstück, Baurecht, Abstandsflächen, Projektdatei) ·
//  L3 graph, rules/{loader,schemas,paramMap,profile,severity,report}
//  L3.5 gen/strategy (RFC 015: Strategie-Engine, benutzt von gen/unit und gen/floor)
//  L4 rules/{registry,checks,evaluate}, gen/floor, gen/unit, gen/massing (RFC 026) · L4.5 gen/reference (RFC 014 U4: nutzt gen/unit) ·
//  L5 gen/assemble, gen/detail, score
//  L6 gen/pipeline, export · L7 worker · L8 host (Server-Einstieg, Daten laden; PLOTRA) / ui
//
// Regeln:
//  1. Ein Modul importiert nur Module niedrigerer Schicht (innerhalb des eigenen Moduls frei).
//  2. Fremde Module nur über ihr Barrel (`@/geom`, nicht `@/geom/rect`; relativ ebenso).
//  3. Zusatzverbote: graph ↛ rules; score ↛ rules, gen; export ↛ gen, rules, graph, score;
//     ui nur model, core, export, worker, site, gen/massing (RFC 026); rules-Basisdateien (L3) nur model, core.
//  4. clipper2 nur in src/geom/clip.ts; three/@react-three nur in src/ui/view3d/.
//  5. Math.random verboten; Date.now/performance.now/new Date() nur in core/budget.ts, worker/, ui/ (und Tests).
//  6. test/fixtures/** hängt nicht von gen/score/worker/export/ui ab.
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

// optional argument: app root to check (used by tests with a synthetic tree)
const appDir = process.argv[2] ? resolve(process.argv[2]) : resolve(dirname(fileURLToPath(import.meta.url)), '..');
const srcDir = join(appDir, 'src');

const LAYER = {
  model: 0, core: 1, geom: 2, site: 2.5, graph: 3, rules: 3, 'gen/strategy': 3.5, 'gen/floor': 4, 'gen/unit': 4, 'gen/massing': 4, 'gen/reference': 4.5,
  'gen/assemble': 5, 'gen/detail': 5, score: 5, 'gen/pipeline': 6, export: 6, worker: 7, ui: 8, host: 8, data: 0,
};
const RULES_BASE = new Set(['loader', 'schemas', 'paramMap', 'profile', 'severity', 'report']);
/** Paare (importer → importiertes Modul), die trotz Schicht erlaubt bzw. verboten sind. */
const EXTRA_FORBIDDEN = {
  graph: ['rules'],
  score: ['rules', 'gen/strategy', 'gen/floor', 'gen/unit', 'gen/reference', 'gen/assemble', 'gen/detail', 'gen/pipeline'],
  export: ['gen/strategy', 'gen/floor', 'gen/unit', 'gen/reference', 'gen/assemble', 'gen/detail', 'gen/pipeline', 'rules', 'graph', 'score'],
};
const UI_ALLOWED = new Set(['model', 'core', 'export', 'worker', 'ui', 'data', 'site', 'gen/massing']);
/** Gleiche Schicht, aber ausdrücklich erlaubt (gleicher Owner A6, gerichtete Abhängigkeit). */
const SAME_LAYER_ALLOWED = new Set(['gen/detail->gen/assemble', 'gen/detail->score']);

function walk(dir, out = []) {
  let entries;
  try {
    entries = readdirSync(dir);
  } catch {
    return out;
  }
  for (const e of entries.sort()) {
    if (e === 'node_modules' || e === 'data') continue;
    const p = join(dir, e);
    const st = statSync(p);
    if (st.isDirectory()) walk(p, out);
    else if (/\.(ts|tsx|mts)$/.test(e) && !e.endsWith('.d.ts')) out.push(p);
  }
  return out;
}

/** Modul-Id und Unterpfad zu einem Pfad relativ zu src/ (POSIX). */
function moduleOf(relPosix) {
  if (relPosix === 'main.tsx') return { mod: 'ui', sub: 'main.tsx' };
  const parts = relPosix.split('/');
  if (parts[0] === 'gen') {
    if (parts[1] === 'pipeline.ts' || parts[1] === 'pipeline') return { mod: 'gen/pipeline', sub: parts.slice(2).join('/') };
    if (parts.length === 2) return { mod: `gen/${parts[1].replace(/\.tsx?$/, '')}`, sub: '' };
    return { mod: `gen/${parts[1]}`, sub: parts.slice(2).join('/') };
  }
  return { mod: parts[0].replace(/\.tsx?$/, ''), sub: parts.slice(1).join('/') };
}

function isBarrelSub(sub) {
  return sub === '' || sub === 'index' || sub === 'index.ts' || sub === 'index.tsx' || sub === 'index.js';
}

/** Entfernt Kommentare (Block und Zeile), ohne Strings zu zerstören (grob, reicht für Import-Erkennung). */
function stripComments(code) {
  let out = '';
  let i = 0;
  let inStr = null;
  while (i < code.length) {
    const c = code[i];
    const n = code[i + 1];
    if (inStr) {
      out += c;
      if (c === '\\') {
        out += n ?? '';
        i += 2;
        continue;
      }
      if (c === inStr) inStr = null;
      i++;
      continue;
    }
    if (c === '"' || c === "'" || c === '`') {
      inStr = c;
      out += c;
      i++;
      continue;
    }
    if (c === '/' && n === '*') {
      const end = code.indexOf('*/', i + 2);
      const chunk = code.slice(i, end < 0 ? code.length : end + 2);
      out += chunk.replace(/[^\n]/g, ' ');
      i = end < 0 ? code.length : end + 2;
      continue;
    }
    if (c === '/' && n === '/') {
      const end = code.indexOf('\n', i);
      i = end < 0 ? code.length : end;
      continue;
    }
    out += c;
    i++;
  }
  return out;
}

const IMPORT_RE = /(?:^|[\s;}])(?:import|export)\s+(?:type\s+)?(?:[^'"`;]*?\s+from\s+)?['"]([^'"]+)['"]|import\(\s*['"]([^'"]+)['"]\s*\)/g;

function lineOf(code, idx) {
  let l = 1;
  for (let i = 0; i < idx; i++) if (code.charCodeAt(i) === 10) l++;
  return l;
}

const violations = [];
const report = (file, line, msg) => violations.push(`${relative(appDir, file).split(sep).join('/')}:${line}  ${msg}`);

function resolveTarget(file, spec) {
  if (spec.startsWith('@/')) return spec.slice(2);
  if (spec.startsWith('.')) {
    const abs = resolve(dirname(file), spec);
    const rel = relative(srcDir, abs).split(sep).join('/');
    if (rel.startsWith('..')) return null; // außerhalb von src (z. B. test/)
    return rel;
  }
  return null; // Paket
}

function checkFile(file, { inSrc }) {
  const raw = readFileSync(file, 'utf8');
  const code = stripComments(raw);
  const relPosix = relative(inSrc ? srcDir : appDir, file).split(sep).join('/');
  const isTest = /\.(test|spec|bench|prop\.test)\.tsx?$/.test(file) || !inSrc;
  const from = inSrc ? moduleOf(relPosix) : null;

  for (const m of code.matchAll(IMPORT_RE)) {
    const spec = m[1] ?? m[2];
    if (!spec) continue;
    const line = lineOf(code, m.index ?? 0);

    // Paketregeln
    if (/^clipper2-(ts|js)(\/|$)/.test(spec) && relPosix !== 'geom/clip.ts') {
      report(file, line, `'${spec}' darf nur in src/geom/clip.ts importiert werden`);
    }
    if (/^(three(\/|$)|@react-three\/)/.test(spec) && !(inSrc && relPosix.startsWith('ui/view3d/'))) {
      report(file, line, `'${spec}' darf nur in src/ui/view3d/ importiert werden`);
    }

    const target = resolveTarget(file, spec);
    if (target === null) continue;
    const to = moduleOf(target);
    if (!(to.mod in LAYER)) continue;

    if (!inSrc) {
      // test/fixtures: keine Generatorabhängigkeit
      if (relPosix.startsWith('test/fixtures/') && ['gen/floor', 'gen/unit', 'gen/assemble', 'gen/detail', 'gen/pipeline', 'score', 'worker', 'export', 'ui'].includes(to.mod)) {
        report(file, line, `Builder dürfen nicht von '${to.mod}' abhängen (module-contracts §0.4)`);
      }
      if (to.mod !== 'data' && to.mod !== 'model' && !isBarrelSub(to.sub) && relPosix.startsWith('test/fixtures/')) {
        report(file, line, `Deep-Import '${spec}' – nur über das Barrel von '${to.mod}' importieren`);
      }
      continue;
    }

    if (to.mod === from.mod) continue; // innerhalb des Moduls frei

    // Barrel-Pflicht (Daten-JSON ausgenommen)
    if (to.mod !== 'data' && !isBarrelSub(to.sub)) {
      report(file, line, `Deep-Import '${spec}' – fremde Module nur über ihr Barrel importieren`);
    }

    if (from.mod === 'ui') {
      if (!UI_ALLOWED.has(to.mod)) report(file, line, `ui darf '${to.mod}' nicht importieren (nur model, core, export, worker, site, gen/massing)`);
      continue;
    }
    if ((EXTRA_FORBIDDEN[from.mod] ?? []).includes(to.mod)) {
      report(file, line, `'${from.mod}' darf '${to.mod}' nicht importieren`);
      continue;
    }
    if (from.mod === 'rules' && RULES_BASE.has(from.sub.split('/')[0].replace(/\.tsx?$/, '')) && !['model', 'core', 'data'].includes(to.mod)) {
      report(file, line, `rules/${from.sub} (L3) darf nur model und core importieren, nicht '${to.mod}'`);
      continue;
    }
    let fromLayer = LAYER[from.mod];
    if (from.mod === 'rules' && !RULES_BASE.has(from.sub.split('/')[0].replace(/\.tsx?$/, ''))) fromLayer = 4;
    const toLayer = LAYER[to.mod];
    if (toLayer >= fromLayer && !SAME_LAYER_ALLOWED.has(`${from.mod}->${to.mod}`)) {
      report(file, line, `Schichtverletzung: ${from.mod} (L${fromLayer}) importiert ${to.mod} (L${toLayer})`);
    }
  }

  // Determinismus
  if (inSrc) {
    if (/\bMath\s*\.\s*random\b/.test(code)) report(file, lineOf(code, code.search(/\bMath\s*\.\s*random\b/)), 'Math.random ist verboten – core/rng benutzen');
    const timeAllowed = isTest || relPosix === 'core/budget.ts' || relPosix.startsWith('worker/') || from.mod === 'ui' || from.mod === 'host';
    const timeRe = /\bDate\s*\.\s*now\b|\bperformance\s*\.\s*now\b|\bnew\s+Date\s*\(/;
    if (!timeAllowed && timeRe.test(code)) {
      report(file, lineOf(code, code.search(timeRe)), 'Zeitabhängigkeit (Date/performance.now) nur in core/budget.ts und worker/ erlaubt');
    }
  }
}

const srcFiles = walk(srcDir);
for (const f of srcFiles) checkFile(f, { inSrc: true });
for (const f of walk(join(appDir, 'test'))) checkFile(f, { inSrc: false });

if (violations.length) {
  console.error(`check-layers: ${violations.length} Verstoß/Verstöße`);
  for (const v of violations) console.error('  ' + v);
  process.exit(1);
}
console.log(`check-layers: ok (${srcFiles.length} Dateien in src/ geprüft)`);
