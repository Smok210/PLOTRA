#!/usr/bin/env node
// Kopiert die Regeldaten und die auslieferbaren Datensatz-Ableitungen nach src/data/ (module-contracts §1,
// datensaetze-integration §2.4, AP-3).
//
//  1. research/rules.json und research/state-profiles.json → src/data/ (wie bisher).
//  2. research/derived/manifest.json lesen; jedes Artefakt mit pathBase 'manifest' und shippable = true wird nach
//     src/data/derived/ kopiert – aber nur, wenn es das Lizenz-Gate besteht:
//       licence ∈ {CC-BY-4.0, proprietary-own}, source ≠ MSD, tdmIntermediate ≠ true, Pflicht-Attribution bei CC BY,
//       SHA-256 der Datei = Manifest, und (bei JSON) der Kopf der Datei sagt dasselbe wie das Manifest.
//     Verstößt ein als auslieferbar markiertes Artefakt dagegen (z. B. CC BY-SA oder MSD), BRICHT das Skript AB
//     (Exit 1, nichts wird geschrieben). Nicht auslieferbare Artefakte werden übersprungen.
//  3. Fehlende Artefakte (kein research/derived/, kein Manifest, Datei fehlt) sind erlaubt: Die App fällt dann auf die
//     eingebauten Werte zurück. Dateien in src/data/derived/, die nicht (mehr) ausgeliefert werden, werden entfernt.
//  4. src/data/data-hash.json hält die SHA-256 aller kopierten Dateien und vermerkt, ob die Ableitungen mit einem
//     anderen Stand von rules.json/state-profiles.json erzeugt wurden (`derivedInputsStale`, nur Warnung).
//  5. Datenmuster (RFC 012, AP-8): pattern-candidates.json (Mining, über das Manifest) bekommt zusätzlich das
//     Inhalts-Gate P1/P3 (n ≥ 10 verschiedene Belege aus ≥ 3 Sites, Vertrag aus ≥ 10 gebundenen Belegen aus ≥ 3 Sites,
//     strikte Feldliste, keine Koordinaten/Rechtecke/WKT/Einzelplan-Ids, nie MSD). Das Gate hängt an Dateiname bzw.
//     Artefaktart, nicht an der Schema-Version.
//     research/patterns-accepted.json (Freigaben des Büros, 'bkgh-patterns-accepted/1', proprietary-own, optional) wird
//     nach src/data/ kopiert, wenn es das Gate besteht: Kopf, je Eintrag genau {id, decision, reviewer, date, note,
//     contentHash}, Freigabe nur mit Prüfer/in und Datum, jede Id ist ein Kandidat der ausgelieferten Kandidatendatei
//     und hat dort die App-Prüfung bestanden, und contentHash ist der Inhalts-Hash des geprüften Kandidaten (eine neu
//     geminte Grammatik mit gleicher Id erbt keine Freigabe). Sonst ABBRUCH.
//  6. Fixer 1 (Phase C): Quellen über eine Positivliste {SDv3, 3CSD, own} (Teilquellen 'A+B', ohne Groß-/Kleinschreibung),
//     nur bekannte Schemas mit Endung .json/.txt, und jede auslieferbare Datei (auch Text) wird auf Einzelplan-Ids
//     (32-stellige Hex-Ids, plan_id …), WKT und Koordinatenfelder durchsucht.
//  7. Fixer 2 (Phase C): strikte Feldliste auch auf oberster Ebene der Kandidatendatei; Ganzzahl-Quadrupel
//     (Plan-Rechtecke) sind in jeder auslieferbaren JSON-Datei verboten (Positivliste je Schema: QUAD_ALLOW);
//     die nackten Schlüssel plan, site, apartment, unit, building, floor, area, r und layout(s) ebenso.
//
//  8. RFC 014 U4 (WP-E9) – interner Kanal, NUR mit --internal: research/derived/reference-library.json.gz
//     (Referenzbibliothek des Referenzmodus, `bkgh-reference-library/1`, internalOnly, nicht im Manifest) wird entpackt
//     nach src/data/internal/reference-library.json. Das Lizenz-/Id-Gate der Schritte 2–7 gilt für diesen Kanal nicht
//     (die Datei enthält Standort-Ids und Grundrissgeometrie – nur interner Testgenerator); geprüft werden Schema und
//     internalOnly. Ohne --internal wird src/data/internal/ entfernt (öffentlicher Stand ohne Referenzbibliothek).
//
//  9. RFC 015 (Strategie-Engine) – interner Testgenerator: research/derived/entwurfsstrategien.json
//     ('bkgh-design-strategies/1', Version ≥ 2, nicht im Manifest, Kopf shippable = false) wird als STRIKTE PROJEKTION nach
//     src/data/derived/entwurfsstrategien.json geschrieben: nur die Felder, die die App braucht (Bedingungen, Prioren,
//     Texte, Operatornamen, Evidenz-Zählungen), ohne Studienbezug (Kritik Recht R5: evidenz.studien, studiertEinheiten,
//     qualitaet_de, kritik, Bausteinverweise). Gate: Schema, Lizenz CC BY 4.0, Quelle in der Positivliste, Attribution,
//     und der Inhalts-Scan der Schritte 6/7 (keine Ids, kein WKT, keine Koordinaten-/Plan-Schlüssel, keine Quadrupel).
//     Der Projektionskopf trägt internalTest = true und die SHA-256 der Quelle (check-data-sync prüft sie). Vor einer
//     Veröffentlichung: Freigabe je Strategie (strategien-accepted.json, strategie-engine §10) statt dieses Kanals.
//
// Schreibt nur bei Änderung. Aufruf: node scripts/copy-data.mjs [--internal] [--research-dir <pfad>] [--data-dir <pfad>]
// (die Optionen dienen den Tests in src/rules/copyData.test.ts).
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { basename, dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { gunzipSync } from 'node:zlib';

const LICENCE_ALLOWLIST = ['CC-BY-4.0', 'proprietary-own'];
/** Positivliste der Quellen (normalisiert: Großbuchstaben); alles andere – MSD, 'msd', 'SDv3+MSD', unbekannt – bricht ab */
const SOURCE_ALLOWLIST = ['SDV3', '3CSD', 'OWN'];
const SOURCE_ALLOWLIST_DE = 'SDv3, 3CSD, own';
/** bekannte auslieferbare Schemas und ihre Dateiendung (unbekanntes Schema oder andere Endung ⇒ ABBRUCH) */
const SHIPPABLE_SCHEMAS = {
  'bkgh-priors/2': '.json',
  'bkgh-access-priors/2': '.json',
  'bkgh-floor-priors/1': '.json',
  'bkgh-pattern-candidates/1': '.json',
  'bkgh-attribution/1': '.txt',
};
const BASE_FILES = ['rules.json', 'state-profiles.json'];
/** optional office files in research/ (RFC 012): copied to src/data/ after their own gate */
const ACCEPTED_FILE = 'patterns-accepted.json';
const CANDIDATES_FILE = 'pattern-candidates.json';
const DECISIONS = ['freigegeben', 'abgelehnt', 'zurueckgestellt'];
/** keys that would carry plan geometry or the identity of a single source plan (datensaetze-integration §1.2.3 P1/P3);
 *  checked in every shippable JSON file ('point' alone is a slot kind in the priors, hence only 'points') */
const FORBIDDEN_KEY = /^(x|y|x0|y0|x1|y1|xy|coords?|coordinates|points|vertices|polygons?|geometry|geom|wkt|bbox|rects?|r|trees?|layouts?|_units?|plan|site|apartment|unit|building|floor|area|planids?|plan_ids?|siteids?|site_ids?|unitids?|unit_ids?|apartmentids?|apartment_ids?|floorids?|floor_ids?|areaids?|area_ids?|buildingids?|building_ids?|memberids?|member_ids?)$/i;
/** Fixer 2: strict top-level keys of bkgh-pattern-candidates/1 (= gen/unit/library/dataSchemas.ts CANDIDATES_TOP_KEYS) */
const CANDIDATES_TOP_KEYS = ['attribution_de', 'candidates', 'counts', 'dataSources', 'guardrails_de', 'licence', 'method_de', 'pipeline', 'prelim', 'review', 'schema', 'shippable', 'source', 'tdmIntermediate'];
/** Fixer 2: integer quadruples ([x0, y0, x1, y1]) are plan rectangles – forbidden in every shippable JSON except at
 *  these paths per schema (regex over the JSON path; the candidates' grammar rules carry sizes, never quadruples of
 *  plan coordinates, and are checked by candidatesGate) */
const QUAD_ALLOW = {
  'bkgh-priors/2': [],
  'bkgh-access-priors/2': [],
  'bkgh-floor-priors/1': [],
  'bkgh-pattern-candidates/1': [/^\$\.candidates\[\d+\]\.pattern\.rules(\[|$)/],
};
/** in a mining candidate additionally: single points and the pipeline's internal evidence fields (members, units) */
const CANDIDATE_FORBIDDEN_KEY = /^(point|_?units?|_?members?)$/i;
/** single-plan ids in values or text: 32-hex apartment/area ids (SD v3), id column names */
const ID_VALUE = /\b[0-9a-f]{32}\b/i;
const ID_TOKEN = /\b(plan|site|unit|apartment|floor|area|building)_ids?\b/i;
const WKT = /\b(POLYGON|MULTIPOLYGON|LINESTRING|POINT)\s*\(/;
/** strict field lists of the candidate envelope (P1/P3: anything else could carry plan data) */
const CANDIDATE_KEYS = ['appCheck', 'binding', 'classes', 'clusterId', 'entrySide', 'facadeConfig', 'id', 'level', 'maxSiteShare', 'n', 'nDistinct', 'pattern', 'priorityClass', 'shareOfZi', 'sites', 'slicing', 'stats', 'wlHash'];
const BINDING_KEYS = ['boundN', 'boundSites', 'contractFrom', 'instanceId', 'membersBoundShare', 'profile', 'template'];
const STATS_KEYS = ['bedroomFreisitzDoorShare', 'contractLevelRuleShare', 'depthM', 'geometrySourceShare', 'graphPassShareBY', 'kitchenOpenShare', 'netAreaM2', 'normalisationShare', 'notchShare', 'slotKindShares', 'typology', 'wetAtShaftShare', 'widthM'];
const PATTERN_KEYS = ['axiom', 'contract', 'family', 'id', 'label_de', 'modes', 'prior', 'refs', 'requires', 'rules', 'slotKinds', 'source_de', 'typologies', 'unitTypes'];
const SITE_SHARE_MAX = 0.4;

function argValue(name) {
  const i = process.argv.indexOf(name);
  return i >= 0 && process.argv[i + 1] ? resolve(process.argv[i + 1]) : null;
}

const appDir = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const researchDir = argValue('--research-dir') ?? resolve(appDir, '../research');
const dataDir = argValue('--data-dir') ?? resolve(appDir, 'src/data');
const derivedSrc = resolve(researchDir, 'derived');
const derivedDst = resolve(dataDir, 'derived');

const sha256 = (buf) => createHash('sha256').update(buf).digest('hex');
const isRecord = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);

class GateError extends Error {}

/** Sources of an artefact, normalised ('3CSD+SDv3' → ['3CSD', 'SDV3']). */
const sourcesOf = (s) => String(s ?? '').split('+').map((x) => x.trim().toUpperCase());
/** true if every part of the source is on the allowlist (and there is at least one) */
const sourceOk = (s) => typeof s === 'string' && s.trim() !== '' && sourcesOf(s).every((x) => SOURCE_ALLOWLIST.includes(x));

/** Is this artefact the mining candidates file (by file name or artefact kind, never by schema version alone)? */
const isCandidatesArtefact = (entry, head) =>
  basename(String(entry.path)) === CANDIDATES_FILE || entry.kind === 'pattern_candidates' ||
  String(entry.schema ?? '').startsWith('bkgh-pattern-candidates/') || String(head?.schema ?? '').startsWith('bkgh-pattern-candidates/');

/** Forbidden-key / id / WKT scan of a parsed JSON value. Returns paths of findings. */
function scanJson(v, path, keyRe, out) {
  if (Array.isArray(v)) v.forEach((x, i) => scanJson(x, `${path}[${i}]`, keyRe, out));
  else if (isRecord(v)) {
    for (const [k, x] of Object.entries(v)) {
      if (FORBIDDEN_KEY.test(k) || (keyRe && keyRe.test(k)) || ID_VALUE.test(k)) out.push(`${path}.${k}`);
      scanJson(x, `${path}.${k}`, keyRe, out);
    }
  } else if (typeof v === 'string') {
    if (WKT.test(v)) out.push(`${path} (WKT)`);
    if (ID_VALUE.test(v)) out.push(`${path} (Einzelplan-Id)`);
  }
  return out;
}

/** Paths of integer quadruples (plan rectangles) in a parsed JSON value, except paths matching `allow`. */
function quadPaths(v, path, allow, out) {
  if (allow.some((re) => re.test(path))) return out;
  if (Array.isArray(v)) {
    if (v.length === 4 && v.every((x) => Number.isInteger(x))) out.push(`${path} (Rechteck)`);
    v.forEach((x, i) => quadPaths(x, `${path}[${i}]`, allow, out));
  } else if (isRecord(v)) for (const [k, x] of Object.entries(v)) quadPaths(x, `${path}.${k}`, allow, out);
  return out;
}

/** Gate for one manifest entry marked shippable (§2.4 Nr. 1). Throws GateError with a German reason. */
function gate(entry, buf) {
  const where = `Artefakt ${entry.path}`;
  if (!LICENCE_ALLOWLIST.includes(entry.licence)) throw new GateError(`${where}: Lizenz ${entry.licence} ist nicht auslieferbar (erlaubt: ${LICENCE_ALLOWLIST.join(', ')})`);
  if (!sourceOk(entry.source)) throw new GateError(`${where}: Quelle ${entry.source} darf nicht ausgeliefert werden (erlaubt: ${SOURCE_ALLOWLIST_DE})`);
  const ext = /\.[^.]+$/.exec(String(entry.path))?.[0]?.toLowerCase() ?? '';
  const wantExt = Object.prototype.hasOwnProperty.call(SHIPPABLE_SCHEMAS, entry.schema) ? SHIPPABLE_SCHEMAS[entry.schema] : null;
  if (!wantExt) throw new GateError(`${where}: unbekanntes Schema ${entry.schema} – nur bekannte Artefakte sind auslieferbar (${Object.keys(SHIPPABLE_SCHEMAS).join(', ')})`);
  if (ext !== wantExt) throw new GateError(`${where}: Endung ${ext || '(keine)'} passt nicht zum Schema ${entry.schema} (erwartet ${wantExt})`);
  if (entry.tdmIntermediate === true) throw new GateError(`${where}: TDM-Zwischenstand (§ 44b UrhG) darf nicht ausgeliefert werden`);
  if (entry.licence === 'CC-BY-4.0' && !(typeof entry.attribution_de === 'string' && entry.attribution_de.trim())) {
    throw new GateError(`${where}: CC BY 4.0 ohne Pflicht-Attribution (attribution_de)`);
  }
  const got = sha256(buf);
  if (entry.sha256 !== got) throw new GateError(`${where}: SHA-256 ${got.slice(0, 12)}… passt nicht zum Manifest (${String(entry.sha256).slice(0, 12)}…) – datapipeline: cli.py verify`);
  if (ext === '.json') {
    let head;
    try {
      head = JSON.parse(buf.toString('utf8'));
    } catch {
      throw new GateError(`${where}: kein gültiges JSON`);
    }
    if (!isRecord(head)) throw new GateError(`${where}: JSON-Objekt erwartet`);
    if (head.shippable !== true) throw new GateError(`${where}: Dateikopf shippable = ${head.shippable} widerspricht dem Manifest`);
    if (!LICENCE_ALLOWLIST.includes(head.licence)) throw new GateError(`${where}: Dateikopf Lizenz ${head.licence} ist nicht auslieferbar`);
    if (!sourceOk(head.source)) throw new GateError(`${where}: Dateikopf Quelle ${head.source} darf nicht ausgeliefert werden (erlaubt: ${SOURCE_ALLOWLIST_DE})`);
    if (head.tdmIntermediate === true) throw new GateError(`${where}: Dateikopf tdmIntermediate = true`);
    if (head.licence !== entry.licence || head.source !== entry.source || head.schema !== entry.schema) {
      throw new GateError(`${where}: Dateikopf (${head.schema}, ${head.licence}, ${head.source}) widerspricht dem Manifest (${entry.schema}, ${entry.licence}, ${entry.source})`);
    }
    if (isCandidatesArtefact(entry, head)) {
      if (head.schema !== 'bkgh-pattern-candidates/1') throw new GateError(`${where}: Kandidatendatei mit unbekanntem Schema ${head.schema}`);
      candidatesGate(where, head);
    }
    // every shippable JSON: no coordinates, rectangles, slicing trees, single-plan ids or WKT anywhere (P1/P3)
    const bad = scanJson(head, '$', null, []);
    bad.push(...quadPaths(head, '$', QUAD_ALLOW[head.schema] ?? [], []));
    if (bad.length) throw new GateError(`${where}: enthält Plangeometrie oder Einzelplan-Ids (P1/P3): ${bad.slice(0, 3).join(', ')}`);
  } else {
    if (isCandidatesArtefact(entry, null)) throw new GateError(`${where}: Kandidatendatei muss JSON sein`);
    // text artefacts (ATTRIBUTION.txt): same content scan on the raw text
    const txt = buf.toString('utf8');
    const hits = [ID_VALUE.exec(txt)?.[0], ID_TOKEN.exec(txt)?.[0], WKT.exec(txt)?.[0]].filter(Boolean);
    if (hits.length) throw new GateError(`${where}: Text enthält Plangeometrie oder Einzelplan-Ids (P1/P3): ${hits.slice(0, 3).join(', ')}`);
  }
}

/** Content hash of a candidate as reviewed by the office (RFC 012 §7, Fixer 1) – identical to
 *  gen/unit/library/dataSchemas.ts candidateReviewHash(): hash64Hex (FNV-1a, two lanes) of the canonical JSON of
 *  {id, n, nDistinct, sites, maxSiteShare, binding, stats, pattern}. */
function candidateReviewHash(c) {
  const pick = { id: c.id, n: c.n, nDistinct: c.nDistinct, sites: c.sites, maxSiteShare: c.maxSiteShare, binding: c.binding, stats: c.stats, pattern: c.pattern };
  const s = stableStringify(pick);
  return hex8(fnv1a32(s, 0x811c9dc5)) + hex8(fnv1a32(s, 0x050c5d1f));
}

/** core/hash.ts stableStringify (plain JSON values only) */
function stableStringify(v) {
  if (v === undefined) return 'null';
  if (v === null || typeof v !== 'object') {
    if (typeof v === 'number') {
      if (!Number.isFinite(v)) throw new GateError(`nicht endliche Zahl ${v}`);
      return v === 0 ? '0' : String(v);
    }
    return JSON.stringify(v);
  }
  if (Array.isArray(v)) return `[${v.map((x) => stableStringify(x)).join(',')}]`;
  const keys = Object.keys(v).sort().filter((k) => v[k] !== undefined);
  return `{${keys.map((k) => `${JSON.stringify(k)}:${stableStringify(v[k])}`).join(',')}}`;
}

/** core/hash.ts fnv1a32 over UTF-8 */
function fnv1a32(str, seed) {
  let h = seed >>> 0;
  for (const b of Buffer.from(str, 'utf8')) h = Math.imul(h ^ b, 0x01000193);
  return h >>> 0;
}
const hex8 = (n) => (n >>> 0).toString(16).padStart(8, '0');

const keysOutside = (o, allowed) => (isRecord(o) ? Object.keys(o).filter((k) => !allowed.includes(k)) : []);

/** Content gate of the mining candidates (P1/P3): aggregation and no plan geometry / single-plan ids. */
function candidatesGate(where, head) {
  if (!sourceOk(head.source)) throw new GateError(`${where}: Quelle ${head.source} enthält eine nicht erlaubte Quelle (MSD?)`);
  if (!Array.isArray(head.candidates)) throw new GateError(`${where}: Feld candidates fehlt`);
  const extraTop = keysOutside(head, CANDIDATES_TOP_KEYS);
  if (extraTop.length) throw new GateError(`${where}: unbekannte Felder auf oberster Ebene (P1/P3, strikte Feldliste): ${extraTop.slice(0, 5).join(', ')}`);
  for (const c of head.candidates) {
    const id = isRecord(c) ? c.id : '?';
    if (!isRecord(c) || !Number.isInteger(c.n) || !Number.isInteger(c.sites)) throw new GateError(`${where}: Kandidat ${id} ohne n/sites`);
    if (c.n < 10 || c.sites < 3) throw new GateError(`${where}: Kandidat ${id} unter P1 (n = ${c.n}, Sites = ${c.sites}; verlangt n ≥ 10 aus ≥ 3 Sites)`);
    if (!Number.isInteger(c.nDistinct) || c.nDistinct < 10 || c.nDistinct < c.n) throw new GateError(`${where}: Kandidat ${id} unter P1 (verschiedene Wohnungen nDistinct = ${c.nDistinct}; verlangt ≥ 10)`);
    if (typeof c.maxSiteShare !== 'number' || c.maxSiteShare > SITE_SHARE_MAX + 1e-6) throw new GateError(`${where}: Kandidat ${id} unter P1 (größter Site-Anteil ${c.maxSiteShare}; verlangt ≤ ${SITE_SHARE_MAX})`);
    const b = isRecord(c.binding) ? c.binding : {};
    if (!Number.isInteger(b.boundN) || !Number.isInteger(b.boundSites) || b.boundN < 10 || b.boundSites < 3) {
      throw new GateError(`${where}: Kandidat ${id}: Vertrag nicht P1-belegt (gebundene Belege ${b.boundN} aus ${b.boundSites} Sites; verlangt ≥ 10 aus ≥ 3)`);
    }
    const bad = scanJson(c, id, CANDIDATE_FORBIDDEN_KEY, []);
    // integer quadruples outside the grammar rules look like plan rectangles [x0, y0, x1, y1]
    const rects = [];
    const walkRect = (v, path) => {
      if (Array.isArray(v)) {
        if (v.length === 4 && v.every((x) => Number.isInteger(x))) rects.push(path);
        v.forEach((x, i) => walkRect(x, `${path}[${i}]`));
      } else if (isRecord(v)) for (const [k, x] of Object.entries(v)) if (!(path === `${id}.pattern` && k === 'rules')) walkRect(x, `${path}.${k}`);
    };
    walkRect(c, id);
    bad.push(...rects.map((r) => `${r} (Rechteck)`));
    if (bad.length) throw new GateError(`${where}: Kandidat ${id} enthält Plangeometrie oder Einzelplan-Ids (P1/P3): ${bad.slice(0, 3).join(', ')}`);
    const extra = [
      ...keysOutside(c, CANDIDATE_KEYS),
      ...keysOutside(c.binding, BINDING_KEYS).map((k) => `binding.${k}`),
      ...keysOutside(c.stats, STATS_KEYS).map((k) => `stats.${k}`),
      ...keysOutside(c.pattern, PATTERN_KEYS).map((k) => `pattern.${k}`),
    ];
    if (extra.length) throw new GateError(`${where}: Kandidat ${id} hat unbekannte Felder (P1/P3, strikte Feldliste): ${extra.slice(0, 5).join(', ')}`);
  }
}

/**
 * Gate of the office decisions research/patterns-accepted.json (RFC 012). `candidates` = the shipped candidates file
 * (parsed) or null. Throws GateError with a German reason.
 */
function acceptedGate(buf, candidates, log) {
  const where = `research/${ACCEPTED_FILE}`;
  let head;
  try {
    head = JSON.parse(buf.toString('utf8'));
  } catch {
    throw new GateError(`${where}: kein gültiges JSON`);
  }
  if (!isRecord(head)) throw new GateError(`${where}: JSON-Objekt erwartet`);
  if (head.schema !== 'bkgh-patterns-accepted/1') throw new GateError(`${where}: Schema ${head.schema} (erwartet bkgh-patterns-accepted/1)`);
  if (head.licence !== 'proprietary-own' || !LICENCE_ALLOWLIST.includes(head.licence)) throw new GateError(`${where}: Lizenz ${head.licence} (erwartet proprietary-own)`);
  if (head.source !== 'own') throw new GateError(`${where}: Quelle ${head.source} (erwartet own)`);
  if (head.shippable !== true) throw new GateError(`${where}: shippable = ${head.shippable}`);
  if (head.tdmIntermediate === true) throw new GateError(`${where}: tdmIntermediate = true`);
  if (!Array.isArray(head.decisions)) throw new GateError(`${where}: Feld decisions fehlt`);
  const byId = new Map((candidates?.candidates ?? []).filter(isRecord).map((c) => [c.id, c]));
  const seen = new Set();
  for (const d of head.decisions) {
    if (!isRecord(d)) throw new GateError(`${where}: Eintrag ist kein Objekt`);
    const keys = Object.keys(d).sort().join(',');
    if (keys !== 'contentHash,date,decision,id,note,reviewer') throw new GateError(`${where}: Eintrag ${d.id ?? '?'} braucht genau die Felder id, decision, reviewer, date, note, contentHash (hat ${keys})`);
    if (typeof d.id !== 'string' || !d.id) throw new GateError(`${where}: Eintrag ohne id`);
    if (seen.has(d.id)) throw new GateError(`${where}: Entscheidung zu ${d.id} doppelt`);
    seen.add(d.id);
    if (!DECISIONS.includes(d.decision)) throw new GateError(`${where}: ${d.id}: decision ${d.decision} (erlaubt: ${DECISIONS.join(', ')})`);
    for (const k of ['reviewer', 'date', 'note']) if (typeof d[k] !== 'string') throw new GateError(`${where}: ${d.id}: ${k} muss Text sein`);
    if (d.date && !/^\d{4}-\d{2}-\d{2}$/.test(d.date)) throw new GateError(`${where}: ${d.id}: Datum ${d.date} nicht im Format JJJJ-MM-TT`);
    if (d.decision === 'freigegeben' && (!d.reviewer.trim() || !d.date)) throw new GateError(`${where}: Freigabe von ${d.id} ohne Prüfer/in oder Datum (§1.2.2 Stufe 3)`);
    const c = byId.get(d.id);
    if (!c) throw new GateError(`${where}: ${d.id} ist kein Kandidat in der ausgelieferten ${CANDIDATES_FILE}`);
    if (d.decision === 'freigegeben' && !(isRecord(c.appCheck) && c.appCheck.ok === true)) throw new GateError(`${where}: ${d.id} hat die App-Prüfung (Vertragsbindung) nicht bestanden – keine Freigabe möglich`);
    if (typeof d.contentHash !== 'string') throw new GateError(`${where}: ${d.id}: contentHash muss Text sein`);
    const now = candidateReviewHash(c);
    if (d.contentHash !== now) {
      if (d.decision === 'freigegeben') {
        throw new GateError(`${where}: ${d.id}: Inhalt des Kandidaten hat sich seit der Freigabe geändert (contentHash ${d.contentHash || '(leer)'} ≠ ${now}) – Kandidat neu prüfen (Prüfbogen) und neu freigeben`);
      }
      log?.push(`WARNUNG: ${ACCEPTED_FILE}: ${d.id} (${d.decision}) bezieht sich auf einen anderen Inhalt (contentHash ${d.contentHash || '(leer)'} ≠ ${now}) – die App behandelt den Kandidaten als ungeprüft`);
    }
  }
}

/** Plans the derived copy: [{name, buf, entry}] or throws GateError. Missing manifest/files ⇒ fewer entries. */
function planDerived(log) {
  const manifestPath = resolve(derivedSrc, 'manifest.json');
  if (!existsSync(manifestPath)) {
    log.push('kein research/derived/manifest.json – Ableitungen werden nicht ausgeliefert (App nutzt eingebaute Werte)');
    return { items: [], manifest: null };
  }
  let manifest;
  try {
    manifest = JSON.parse(readFileSync(manifestPath, 'utf8'));
  } catch {
    throw new GateError('research/derived/manifest.json ist kein gültiges JSON');
  }
  if (!isRecord(manifest) || !Array.isArray(manifest.artifacts)) throw new GateError('research/derived/manifest.json: Feld artifacts fehlt');
  const items = [];
  const names = new Set();
  const entries = [...manifest.artifacts].filter(isRecord).sort((a, b) => (String(a.path) < String(b.path) ? -1 : String(a.path) > String(b.path) ? 1 : 0));
  for (const entry of entries) {
    if (entry.pathBase !== 'manifest') continue; // Zwischenstände außerhalb von research/derived (nie ausgeliefert)
    if (entry.shippable !== true) {
      log.push(`übersprungen (nicht auslieferbar): ${entry.path} [${entry.licence}, ${entry.source}]`);
      continue;
    }
    const src = resolve(derivedSrc, entry.path);
    if (!src.startsWith(derivedSrc + '/') || entry.path.includes('/')) {
      throw new GateError(`Artefakt ${entry.path}: nur Dateien direkt in research/derived/ sind auslieferbar`);
    }
    if (!existsSync(src)) {
      log.push(`fehlt (erlaubt, App nutzt eingebaute Werte): ${entry.path}`);
      continue;
    }
    const buf = readFileSync(src);
    gate(entry, buf);
    const name = basename(entry.path);
    if (names.has(name)) throw new GateError(`Artefakt ${name} doppelt im Manifest`);
    names.add(name);
    items.push({ name, buf, entry });
  }
  return { items, manifest };
}

/** 9. RFC 015: strategy catalogue → strict projection for the internal test build (null if the file is absent). */
const STRATEGIES_FILE = 'entwurfsstrategien.json';
const STRATEGY_TOP = ['schema', 'version', 'stand', 'licence', 'source', 'attribution_de', 'guardrails_de', 'bedingungsSprache', 'features', 'regelklassen', 'familien', 'counts', 'priorRegel_de', 'ordnungen_de'];
const STRATEGY_KEYS = ['id', 'familie', 'name_de', 'kurz_de', 'modus', 'prior', 'p_konform', 'gruppe', 'ordnung', 'bedingung_de', 'bedingung', 'zug_de', 'nutzen_de', 'abwaegung', 'evidenz', 'operator', 'kombinierbar', 'status', 'wm_de', 'bf', 'nachpass', 'ersetzt', 'varianten'];
const STRATEGY_EVIDENCE_KEYS = ['nWhg', 'nSites', 'basis_de', 'hinweis_de', 'unabhaengigNachEntwurf'];
const STRATEGY_OPERATOR_KEYS = ['art', 'ops', 'skizze', 'benoetigt', 'geschoss_de'];
const ANTI_KEYS = ['id', 'name_de', 'erkennung_de', 'warum_de', 'stattdessen', 'umsetzung', 'klasse', 'status'];
const pick = (o, keys) => Object.fromEntries(keys.filter((k) => isRecord(o) && o[k] !== undefined).map((k) => [k, o[k]]));

function planStrategies() {
  const src = resolve(derivedSrc, STRATEGIES_FILE);
  if (!existsSync(src)) return null;
  const where = `research/derived/${STRATEGIES_FILE}`;
  const buf = readFileSync(src);
  let head;
  try {
    head = JSON.parse(buf.toString('utf8'));
  } catch {
    throw new GateError(`${where}: kein gültiges JSON`);
  }
  if (!isRecord(head) || head.schema !== 'bkgh-design-strategies/1') throw new GateError(`${where}: Schema ${head?.schema} (erwartet bkgh-design-strategies/1)`);
  if (!(Number.isInteger(head.version) && head.version >= 2)) throw new GateError(`${where}: Version ${head.version} (erwartet ≥ 2, Katalog v2 RFC 014)`);
  if (head.licence !== 'CC-BY-4.0') throw new GateError(`${where}: Lizenz ${head.licence} (erwartet CC-BY-4.0)`);
  if (!sourceOk(head.source)) throw new GateError(`${where}: Quelle ${head.source} darf nicht ausgeliefert werden (erlaubt: ${SOURCE_ALLOWLIST_DE})`);
  if (head.tdmIntermediate === true) throw new GateError(`${where}: TDM-Zwischenstand`);
  if (!(typeof head.attribution_de === 'string' && head.attribution_de.trim())) throw new GateError(`${where}: CC BY 4.0 ohne Pflicht-Attribution`);
  if (!Array.isArray(head.strategien) || !Array.isArray(head.vermeiden)) throw new GateError(`${where}: strategien/vermeiden fehlen`);
  const proj = {
    ...pick(head, STRATEGY_TOP),
    shippable: false,
    internalTest: true,
    tdmIntermediate: false,
    projection_de: 'Projektion für den internen Testgenerator (RFC 015, scripts/copy-data.mjs Schritt 9): ohne Studienbezug (Kritik Recht R5); vor einer Veröffentlichung Freigabe je Strategie.',
    sourceSha256: sha256(buf),
    strategien: head.strategien.map((x) => {
      const o = pick(x, STRATEGY_KEYS);
      if (isRecord(x.evidenz)) o.evidenz = pick(x.evidenz, STRATEGY_EVIDENCE_KEYS);
      if (isRecord(x.operator)) o.operator = pick(x.operator, STRATEGY_OPERATOR_KEYS);
      return o;
    }),
    vermeiden: head.vermeiden.map((x) => pick(x, ANTI_KEYS)),
  };
  const bad = scanJson(proj, '$', /^(studien|studiertEinheiten|beispiel.*)$/i, []);
  bad.push(...quadPaths(proj, '$', [], []));
  if (bad.length) throw new GateError(`${where}: enthält Plangeometrie, Einzelplan-Ids oder Studienverweise (P1/P3, R5): ${bad.slice(0, 3).join(', ')}`);
  return { name: STRATEGIES_FILE, buf: Buffer.from(JSON.stringify(proj) + '\n', 'utf8'), sourceSha256: proj.sourceSha256, schema: head.schema, licence: head.licence, source: head.source };
}

function writeIfChanged(dst, buf) {
  if (existsSync(dst) && readFileSync(dst).equals(buf)) return 0;
  writeFileSync(dst, buf);
  return 1;
}

function main() {
  const log = [];
  // 1. plan everything first: a gate violation must not leave a half-written src/data
  const base = BASE_FILES.map((f) => {
    const buf = readFileSync(resolve(researchDir, f));
    JSON.parse(buf.toString('utf8')); // fail fast on invalid JSON
    return { name: f, buf };
  });
  let plan;
  let accepted = null;
  let strategies;
  try {
    plan = planDerived(log);
    strategies = planStrategies();
    const accSrc = resolve(researchDir, ACCEPTED_FILE);
    if (existsSync(accSrc)) {
      const buf = readFileSync(accSrc);
      const cand = plan.items.find((i) => i.name === CANDIDATES_FILE);
      acceptedGate(buf, cand ? JSON.parse(cand.buf.toString('utf8')) : null, log);
      accepted = buf;
    }
  } catch (e) {
    if (e instanceof GateError) {
      console.error(`copy-data: ABBRUCH – ${e.message}`);
      console.error('copy-data: Lizenz-Gate (datensaetze-integration §2.4): ausgeliefert wird nur CC BY 4.0 / eigene Daten, nie MSD oder CC BY-SA.');
      process.exit(1);
    }
    throw e;
  }

  // 2. write
  mkdirSync(dataDir, { recursive: true });
  let changed = 0;
  const hashes = {};
  for (const { name, buf } of base) {
    hashes[name] = sha256(buf);
    changed += writeIfChanged(resolve(dataDir, name), buf);
  }
  const accDst = resolve(dataDir, ACCEPTED_FILE);
  if (accepted) {
    hashes[ACCEPTED_FILE] = sha256(accepted);
    changed += writeIfChanged(accDst, accepted);
  } else if (existsSync(accDst)) {
    rmSync(accDst);
    log.push(`entfernt (keine research/${ACCEPTED_FILE}): src/data/${ACCEPTED_FILE}`);
    changed++;
  }
  mkdirSync(derivedDst, { recursive: true });
  const derived = {};
  for (const { name, buf, entry } of plan.items) {
    changed += writeIfChanged(resolve(derivedDst, name), buf);
    derived[name] = { sha256: sha256(buf), schema: entry.schema ?? null, licence: entry.licence, source: entry.source };
  }
  if (strategies && !derived[strategies.name]) {
    changed += writeIfChanged(resolve(derivedDst, strategies.name), strategies.buf);
    derived[strategies.name] = { sha256: sha256(strategies.buf), schema: strategies.schema, licence: strategies.licence, source: strategies.source, internalTest: true, sourceSha256: strategies.sourceSha256 };
  }
  for (const f of readdirSync(derivedDst).sort()) {
    const p = resolve(derivedDst, f);
    if (!derived[f] && statSync(p).isFile()) {
      rmSync(p);
      log.push(`entfernt (nicht mehr ausgeliefert): src/data/derived/${f}`);
      changed++;
    }
  }

  // 3. staleness of the derived artefacts against the current rule data (warning only)
  const stale = [];
  const used = isRecord(plan.manifest?.pipeline) && isRecord(plan.manifest.pipeline.projectDataSha256) ? plan.manifest.pipeline.projectDataSha256 : null;
  if (used && plan.items.length) for (const f of BASE_FILES) if (typeof used[f] === 'string' && used[f] !== hashes[f]) stale.push(f);
  if (stale.length) log.push(`WARNUNG: Ableitungen wurden mit einem anderen Stand von ${stale.join(', ')} erzeugt – datapipeline neu laufen lassen (cli.py priors)`);

  const hashFile = resolve(dataDir, 'data-hash.json');
  const hashJson = JSON.stringify({
    generatedBy: 'scripts/copy-data.mjs',
    note: 'generiert – nicht editieren',
    sha256: hashes,
    derived,
    derivedInputsStale: stale,
  }, null, 2) + '\n';
  changed += writeIfChanged(hashFile, Buffer.from(hashJson, 'utf8'));
  for (const l of log) console.log(`copy-data: ${l}`);
  const shipped = Object.keys(derived);
  console.log(`copy-data: ${[...BASE_FILES, ...(accepted ? [ACCEPTED_FILE] : [])].join(', ')}${shipped.length ? `, derived/{${shipped.join(', ')}}` : ''} → src/data/ (${changed ? `${changed} Datei(en) aktualisiert` : 'unverändert'})`);
}

/** 8. interner Kanal (RFC 014 U4): Referenzbibliothek entpacken bzw. ohne --internal entfernen. */
function copyInternal(enabled) {
  const dstDir = resolve(dataDir, 'internal');
  const dst = resolve(dstDir, 'reference-library.json');
  if (!enabled) {
    if (existsSync(dst)) {
      rmSync(dst);
      console.log('copy-data: entfernt (ohne --internal): src/data/internal/reference-library.json');
    }
    return;
  }
  const src = resolve(researchDir, 'derived', 'reference-library.json.gz');
  if (!existsSync(src)) {
    console.log('copy-data --internal: research/derived/reference-library.json.gz fehlt – Referenzmodus ohne Bibliothek (datapipeline: make reference-library)');
    return;
  }
  const buf = gunzipSync(readFileSync(src));
  const head = JSON.parse(buf.toString('utf8'));
  if (!isRecord(head) || head.schema !== 'bkgh-reference-library/1' || head.internalOnly !== true) {
    console.error('copy-data --internal: ABBRUCH – reference-library.json.gz ist keine interne Referenzbibliothek (Schema/internalOnly)');
    process.exit(1);
  }
  mkdirSync(dstDir, { recursive: true });
  const changed = writeIfChanged(dst, buf);
  console.log(`copy-data --internal: Referenzbibliothek (${Array.isArray(head.units) ? head.units.length : 0} Wohnungen, NUR interner Testgenerator) → src/data/internal/ (${changed ? 'aktualisiert' : 'unverändert'})`);
}

main();
copyInternal(process.argv.includes('--internal'));
