#!/usr/bin/env node
// FTO F7 (design/architektur-generator.md §8.3): Test „keine Plan-ID/Koordinate im Bundle“ – läuft nach `vite build`
// (npm run build) über dist/assets/*.js, *.mjs, *.css, *.json und *.map. Phase C Fixer 2.
//
// ABBRUCH (Exit 1), wenn das Bundle enthält:
//   1. eine 32-stellige Hex-Id (Wohnungs-/Flächen-Id aus SD v3 / 3C-SD),
//   2. WKT-Geometrie (POLYGON(…), MULTIPOLYGON(…), LINESTRING(…), POINT(…)),
//   3. Id-Felder einzelner Pläne mit Wert: plan_id, site_id, apartment_id, unit_id, floor_id, area_id, building_id
//      (auch ohne „_id“: plan, site, apartment, building) als Schlüssel mit Zahl, Hex- oder Text-Wert, z. B.
//      `"plan_id": 7995`, `site:1608`, `apartment_id:"9f52…"`. Die Spaltennamen in erklärender Prosa der Priors
//      („Vertreter = kleinste floor_id“) sind keine Ids und bleiben erlaubt,
//   4. eine Id, die in den internen Mining-Belegen steht (datapipeline/out/internal/mining/cluster-members.json und
//      units-mined.jsonl, nie ausgeliefert): Vergleich über SHA-256 der Tokens, die internen Ids selbst bleiben
//      außerhalb des Repos und erscheinen nie in einer Meldung. Fehlen die internen Dateien (z. B. CI ohne Daten),
//      entfällt nur diese Teilprüfung (Hinweis).
//
// RFC 014 U4 (Referenzmodus, NUR interner Testgenerator): die interne Referenzbibliothek
// (dist/assets/reference-library-*.json, Schema bkgh-reference-library/1, internalOnly) wird nicht geprüft, sondern
// GEMELDET – sie enthält Standort-Ids und Grundrissgeometrie und darf nur im internen Testbuild liegen. Mit --public
// (künftiger öffentlicher Build) BRICHT das Skript AB, sobald sie oder der Ladepfad des Referenzmodus im Bundle ist.
//
// Aufruf: node scripts/check-bundle.mjs [--dist <pfad>] [--internal <pfad>] [--public]
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

function argValue(name) {
  const i = process.argv.indexOf(name);
  return i >= 0 && process.argv[i + 1] ? resolve(process.argv[i + 1]) : null;
}

const appDir = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const distDir = argValue('--dist') ?? resolve(appDir, 'dist');
const internalDir = argValue('--internal') ?? resolve(appDir, '../datapipeline/out/internal/mining');

const SCAN_EXT = /\.(js|mjs|cjs|css|json|map|html|txt)$/i;
const HEX32 = /(?<![0-9a-f])[0-9a-f]{32}(?![0-9a-f])/gi;
const WKT = /\b(?:MULTIPOLYGON|POLYGON|LINESTRING|POINT)\s*\(\s*\(?\s*-?\d/g;
/** an id field with a value: key (quoted or not) followed by ':' or '=' and a number, hex or quoted value */
const ID_KEYVAL = /(?<![A-Za-z0-9_$])["']?(?:(?:plan|site|apartment|unit|floor|area|building)_ids?|plan|site|apartment|building)["']?\s*[:=]\s*(?:\[\s*)?["']?(?:\d{2,}|[0-9a-f]{8,})/gi;
const sha = (s) => createHash('sha256').update(s).digest('hex');

function files(dir) {
  const out = [];
  if (!existsSync(dir)) return out;
  for (const n of readdirSync(dir).sort()) {
    const p = join(dir, n);
    if (statSync(p).isDirectory()) out.push(...files(p));
    else if (SCAN_EXT.test(n)) out.push(p);
  }
  return out;
}

/** SHA-256 of the internal evidence ids (32-hex apartment ids, area/node ids such as r909682); null if unavailable */
function internalIdHashes() {
  const srcs = ['cluster-members.json', 'units-mined.jsonl'].map((f) => join(internalDir, f)).filter((p) => existsSync(p));
  if (!srcs.length) return null;
  const set = new Set();
  const take = (v) => {
    if (typeof v === 'string') {
      if (/^[0-9a-f]{32}$/i.test(v) || /^r\d{5,}$/.test(v)) set.add(sha(v.toLowerCase()));
    } else if (Array.isArray(v)) v.forEach(take);
    else if (v && typeof v === 'object') for (const x of Object.values(v)) take(x);
  };
  for (const p of srcs) {
    const txt = readFileSync(p, 'utf8');
    if (p.endsWith('.jsonl')) {
      for (const line of txt.split('\n')) {
        if (!line.trim()) continue;
        const o = JSON.parse(line);
        take([o.unit, o.apartment_id, o.area_id, o.pieces]);
      }
    } else take(JSON.parse(txt));
  }
  return set;
}

function main() {
  const assets = files(join(distDir, 'assets'));
  const top = existsSync(distDir) ? readdirSync(distDir).filter((n) => SCAN_EXT.test(n)).map((n) => join(distDir, n)) : [];
  const all = [...top, ...assets];
  if (!all.length) {
    console.error(`check-bundle: ABBRUCH – kein Build in ${distDir} (erst vite build)`);
    process.exit(1);
  }
  const internal = internalIdHashes();
  const findings = [];
  const publicBuild = process.argv.includes('--public');
  const referenceFiles = [];
  for (const p of all) {
    const rel = relative(distDir, p);
    const txt = readFileSync(p, 'utf8');
    // RFC 014 U4: the internal reference library (asset of the worker) is reported, not scanned
    if (/reference-library[^/]*\.json$/.test(p) || (txt.includes('"bkgh-reference-library/1"') && txt.includes('"internalOnly":true'))) {
      referenceFiles.push(rel);
      if (publicBuild) findings.push(`${rel}: interne Referenzbibliothek (Referenzmodus, RFC 014 U4) im öffentlichen Build`);
      continue;
    }
    if (publicBuild && txt.includes('data/internal/reference-library')) findings.push(`${rel}: Ladepfad der internen Referenzbibliothek im öffentlichen Build`);
    for (const m of txt.matchAll(HEX32)) findings.push(`${rel}: 32-stellige Hex-Id an Position ${m.index}`);
    for (const m of txt.matchAll(WKT)) findings.push(`${rel}: WKT-Geometrie „${m[0]}…“ an Position ${m.index}`);
    for (const m of txt.matchAll(ID_KEYVAL)) findings.push(`${rel}: Id-Feld mit Wert „${m[0].slice(0, 40)}“ an Position ${m.index}`);
    if (internal) {
      const seen = new Set();
      for (const m of txt.matchAll(/[A-Za-z0-9]{6,}/g)) {
        const t = m[0].toLowerCase();
        if (seen.has(t)) continue;
        seen.add(t);
        if (internal.has(sha(t))) findings.push(`${rel}: Id aus den internen Mining-Belegen an Position ${m.index} (Wert nicht ausgegeben)`);
      }
    }
  }
  if (findings.length) {
    console.error(`check-bundle: ABBRUCH – das Bundle enthält Plan-Ids oder Geometrie (FTO F7, P1/P3):\n  ${findings.slice(0, 20).join('\n  ')}${findings.length > 20 ? `\n  … und ${findings.length - 20} weitere` : ''}`);
    process.exit(1);
  }
  if (referenceFiles.length) console.log(`check-bundle: HINWEIS – interne Referenzbibliothek im Bundle (NUR interner Testgenerator, nie veröffentlichen): ${referenceFiles.join(', ')}`);
  console.log(`check-bundle: ${all.length - referenceFiles.length} Datei(en) in ${relative(appDir, distDir) || distDir} ohne Plan-Ids, WKT und Id-Felder` +
    (internal ? `; ${internal.size} interne Beleg-Ids per Hash geprüft` : '; interne Mining-Belege nicht vorhanden – Hash-Vergleich entfällt'));
}

main();
