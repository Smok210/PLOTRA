#!/usr/bin/env node
// Brücke Pipeline → App (datensaetze-integration §2.6, AP-9): zertifiziert externe Wohnungsgraphen
// (`bkgh-unit-graph/1`, eine JSON-Zeile je Wohnung) mit dem echten TypeScript-Code der App (src/graph, src/rules)
// und schreibt je Eingabezeile ein Urteil (`bkgh-cert-verdict/1`, JSONL) in derselben Reihenfolge.
//
// Aufruf:
//   node scripts/certify-external.mjs <eingabe.jsonl|-> <ausgabe.jsonl|-> [--state SN|BY] [--mode standard|BF|R]
//        [--funding SN|BY|free|…] [--no-nearest] [--allow-pass-through] [--template-variants aus|vorlagen|sonderloesungen]
//        [--strict] [--log <laufprotokoll.json>]
//  - --template-variants: Option „Vorlagenvarianten“ (RFC 013): bindet auch an die Instanzen der Vorlagenvarianten;
//    ein exakter Treffer auf eine Varianteninstanz wird gegen die Variantenvorlage geprüft (binding.variant).
//  - --allow-pass-through: Option „Durchgangszimmer vermeiden“ aus (RFC 011 D2): C-H3 verwirft Durchgangs-
//    Individualräume nicht (außer Förder-„muss“, BY WFB 2023); Bad/WC bleiben hart.
//
//  - Der TypeScript-Code wird über die Vite-Modul-Pipeline geladen (devDependency `vite`, bereits gepinnt; keine
//    neue Abhängigkeit). Es läuft also exakt der Code aus src/ – kein Refit, kein Build-Schritt.
//  - Determinismus: Ausgabe nur aus der Eingabe und dem Regelprofil (stableStringify, sortierte Schlüssel, keine
//    Zeitstempel). Laufzeit und Zähler stehen getrennt im Laufprotokoll (--log) bzw. auf stderr.
//  - Exit-Code 0; 1 mit --strict, wenn eine Zeile ungültig war; 2 bei Aufruf-/E/A-Fehlern.
import { createHash } from 'node:crypto';
import { createReadStream, createWriteStream, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';

const appDir = resolve(dirname(fileURLToPath(import.meta.url)), '..');

const USAGE = `Aufruf: node scripts/certify-external.mjs <eingabe.jsonl|-> <ausgabe.jsonl|-> [--state SN|BY] [--mode standard|BF|R] [--funding <id>] [--no-nearest] [--allow-pass-through] [--template-variants aus|vorlagen|sonderloesungen] [--strict] [--log <datei.json>]`;

function fail(msg) {
  process.stderr.write(`certify-external: ${msg}\n${USAGE}\n`);
  process.exit(2);
}

function parseArgs(argv) {
  const o = { input: null, output: null, state: 'SN', mode: 'standard', funding: null, nearest: true, allowPassThrough: false, templateVariants: 'aus', strict: false, log: null };
  const pos = [];
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    const val = () => {
      const v = argv[++i];
      if (v === undefined) fail(`Wert fehlt für ${a}`);
      return v;
    };
    if (a === '--state') o.state = val();
    else if (a === '--mode') o.mode = val();
    else if (a === '--funding') o.funding = val();
    else if (a === '--no-nearest') o.nearest = false;
    else if (a === '--allow-pass-through') o.allowPassThrough = true;
    else if (a === '--template-variants') o.templateVariants = val();
    else if (a === '--strict') o.strict = true;
    else if (a === '--log') o.log = val();
    else if (a === '-h' || a === '--help') {
      process.stdout.write(`${USAGE}\n`);
      process.exit(0);
    } else if (a.startsWith('--')) fail(`unbekannte Option ${a}`);
    else pos.push(a);
  }
  if (pos.length !== 2) fail('genau zwei Pfade erwartet (Eingabe, Ausgabe)');
  [o.input, o.output] = pos;
  if (!['SN', 'BY'].includes(o.state)) fail(`--state ${o.state}: erlaubt sind SN, BY`);
  if (!['standard', 'BF', 'R'].includes(o.mode)) fail(`--mode ${o.mode}: erlaubt sind standard, BF, R`);
  if (!['aus', 'vorlagen', 'sonderloesungen'].includes(o.templateVariants)) fail(`--template-variants ${o.templateVariants}: erlaubt sind aus, vorlagen, sonderloesungen`);
  o.funding ??= o.state;
  return o;
}

/** Loads the app's TS barrels through Vite's SSR module loader (no bundle, no extra dependency). */
async function loadApp() {
  const { createServer } = await import('vite');
  const server = await createServer({
    configFile: false,
    root: appDir,
    logLevel: 'error',
    resolve: { alias: { '@': resolve(appDir, 'src') } },
    server: { middlewareMode: true, hmr: false, watch: null, ws: false },
    appType: 'custom',
    optimizeDeps: { noDiscovery: true, include: [] },
  });
  try {
    const graph = await server.ssrLoadModule('/src/graph/index.ts');
    const rules = await server.ssrLoadModule('/src/rules/index.ts');
    const core = await server.ssrLoadModule('/src/core/index.ts');
    return { graph, rules, core, close: () => server.close() };
  } catch (e) {
    await server.close();
    throw e;
  }
}

async function main() {
  const o = parseArgs(process.argv.slice(2));
  const t0 = process.hrtime.bigint();
  const app = await loadApp();
  let exitCode = 0;
  try {
    const data = app.rules.loadBundledData();
    const profile = app.rules.resolveProfile(data.rules, data.stateProfiles, { state: o.state, funding: o.funding, mode: o.mode });
    const P = app.rules.profileView(profile);
    const certifier = app.graph.makeExternalCertifier(data.rules, P, { nearest: o.nearest, avoidPassThrough: !o.allowPassThrough, templateVariants: o.templateVariants });

    const input = o.input === '-' ? process.stdin : createReadStream(resolve(o.input), { encoding: 'utf8' });
    const out = o.output === '-' ? process.stdout : createWriteStream(resolve(o.output), { encoding: 'utf8' });
    const inHash = createHash('sha256');
    const outHash = createHash('sha256');
    const counts = { lines: 0, empty: 0, invalid: 0, graphPass: 0, graphFail: 0, bindingExact: 0, bindingAmbiguous: 0, bindingNone: 0 };
    const byRule = {};

    const rl = createInterface({ input, crlfDelay: Infinity });
    let lineNo = 0;
    for await (const raw of rl) {
      lineNo++;
      inHash.update(raw + '\n');
      const text = raw.trim();
      if (!text) {
        counts.empty++;
        continue;
      }
      counts.lines++;
      const v = certifier.certifyLine(text, lineNo);
      if (!v.valid) counts.invalid++;
      else if (v.graphPass) counts.graphPass++;
      else counts.graphFail++;
      if (v.binding) counts[`binding${v.binding.status[0].toUpperCase()}${v.binding.status.slice(1)}`]++;
      for (const r of v.ruleIds) byRule[r] = (byRule[r] ?? 0) + 1;
      const line = app.core.stableStringify(v) + '\n';
      outHash.update(line);
      if (!out.write(line)) await new Promise((res) => out.once('drain', res));
    }
    if (out !== process.stdout) await new Promise((res, rej) => out.end((err) => (err ? rej(err) : res())));

    const runLog = {
      tool: 'app/scripts/certify-external.mjs',
      profile: { state: o.state, mode: o.mode, funding: o.funding, profileHash: P.data.hash, rulesVersion: data.rules.meta.version },
      options: { nearest: o.nearest, allowPassThrough: o.allowPassThrough, strict: o.strict, ...(o.templateVariants !== 'aus' ? { templateVariants: o.templateVariants } : {}) },
      instances: certifier.instanceCounts(),
      input: { path: o.input, sha256: inHash.digest('hex') },
      output: { path: o.output, sha256: outHash.digest('hex') },
      counts,
      violationsByRule: Object.fromEntries(Object.keys(byRule).sort().map((k) => [k, byRule[k]])),
      // Laufzeit nur im Protokoll, nie in den Urteilen (Determinismus)
      durationMs: Number((process.hrtime.bigint() - t0) / 1_000_000n),
    };
    if (o.log) writeFileSync(resolve(o.log), JSON.stringify(runLog, null, 2) + '\n');
    process.stderr.write(
      `certify-external: ${counts.lines} Graphen, gültig ${counts.lines - counts.invalid}, graphPass ${counts.graphPass}, ` +
        `nicht bestanden ${counts.graphFail}, ungültig ${counts.invalid}; Bindung exakt ${counts.bindingExact}, ` +
        `mehrdeutig ${counts.bindingAmbiguous}, keine ${counts.bindingNone} (${runLog.durationMs} ms)\n`,
    );
    if (o.strict && counts.invalid > 0) exitCode = 1;
  } finally {
    await app.close();
  }
  process.exitCode = exitCode;
}

main().catch((e) => {
  process.stderr.write(`certify-external: ${e instanceof Error ? (e.stack ?? e.message) : String(e)}\n`);
  process.exit(2);
});
