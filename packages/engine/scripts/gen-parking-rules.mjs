// Erzeugt src/parkingRulesData.ts aus den Regeldateien in data/parking/*.json (je Datei { "rules": [ParkingRule, …] }).
// Prüft jede Regel auf Form und Plausibilität und bricht bei Fehlern ab. Aufruf: node scripts/gen-parking-rules.mjs
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const dir = path.join(root, 'data', 'parking');
const LANDS = ['BW', 'BY', 'BE', 'BB', 'HB', 'HH', 'HE', 'MV', 'NI', 'NW', 'RP', 'SL', 'SN', 'ST', 'SH', 'TH'];
const AGS_LAND = { '01': 'SH', '02': 'HH', '03': 'NI', '04': 'HB', '05': 'NW', '06': 'HE', '07': 'RP', '08': 'BW', '09': 'BY', 10: 'SL', 11: 'BE', 12: 'BB', 13: 'MV', 14: 'SN', 15: 'ST', 16: 'TH' };
const KINDS = ['publicTransport', 'mobilityConcept', 'carSharing', 'carFree', 'subsidizedHousing', 'bikeSubstitution', 'other'];
const MODES = ['bus', 'tram', 'subway', 'rail', 'other'];

const errors = [];
const num = (v) => typeof v === 'number' && Number.isFinite(v);

function checkAuto(where, a) {
  for (const c of Array.isArray(a) ? a : [a]) {
    if (!num(c.maxDistanceM) || c.maxDistanceM <= 0 || c.maxDistanceM > 2000) errors.push(`${where}: auto.maxDistanceM`);
    if (c.distance !== undefined && !['air', 'walk'].includes(c.distance)) errors.push(`${where}: auto.distance`);
    if (c.modes && (!Array.isArray(c.modes) || c.modes.some((m) => !MODES.includes(m)))) errors.push(`${where}: auto.modes`);
    if (c.minPerHour !== undefined && (!num(c.minPerHour) || c.minPerHour <= 0 || c.minPerHour > 60)) errors.push(`${where}: auto.minPerHour`);
  }
}

function checkTiers(where, tiers) {
  if (!Array.isArray(tiers)) return errors.push(`${where}: tiers fehlt`);
  let last = 0;
  tiers.forEach((t, i) => {
    if (!num(t.perUnit) || t.perUnit < 0 || t.perUnit > 5) errors.push(`${where}: tiers[${i}].perUnit`);
    if (t.maxUnitArea === null) {
      if (i !== tiers.length - 1) errors.push(`${where}: offene Stufe nicht am Ende`);
    } else if (!num(t.maxUnitArea) || t.maxUnitArea <= last) errors.push(`${where}: tiers[${i}].maxUnitArea nicht aufsteigend`);
    else last = t.maxUnitArea;
  });
  if (tiers.length && tiers[tiers.length - 1].maxUnitArea !== null) errors.push(`${where}: letzte Stufe muss offen sein (maxUnitArea null)`);
}

function check(r, file) {
  const w = `${file}:${r.id ?? '?'}`;
  if (typeof r.id !== 'string' || !/^[a-z0-9-]+$/.test(r.id)) errors.push(`${w}: id`);
  if (!['municipality', 'state'].includes(r.scope)) errors.push(`${w}: scope`);
  if (!LANDS.includes(r.land)) errors.push(`${w}: land`);
  if (r.scope === 'municipality') {
    if (!/^\d{8}$/.test(r.ags ?? '')) errors.push(`${w}: ags`);
    else if (AGS_LAND[r.ags.slice(0, 2)] !== r.land) errors.push(`${w}: ags passt nicht zum Land`);
  }
  if (typeof r.name !== 'string' || !r.name) errors.push(`${w}: name`);
  if (!r.source || typeof r.source.title !== 'string' || !r.source.title) errors.push(`${w}: source.title`);
  if (r.source?.url && !/^https:\/\//.test(r.source.url)) errors.push(`${w}: source.url`);
  if (typeof r.obligation !== 'boolean') errors.push(`${w}: obligation`);
  if (typeof r.verified !== 'boolean') errors.push(`${w}: verified`);
  if (!['ceil', 'round', 'floor'].includes(r.rounding)) errors.push(`${w}: rounding`);
  if (r.perArea) {
    if (!num(r.perArea.m2) || r.perArea.m2 <= 0 || !num(r.perArea.spots) || r.perArea.spots <= 0) errors.push(`${w}: perArea`);
    if (!Array.isArray(r.tiers)) r.tiers = [];
  } else checkTiers(w, r.tiers);
  if (!r.perArea && !r.tiers?.length) errors.push(`${w}: weder tiers noch perArea`);
  if (r.subsidized && !num(r.subsidized.perUnit) && !num(r.subsidized.factor)) errors.push(`${w}: subsidized`);
  if (r.visitorShare !== undefined && (!num(r.visitorShare) || r.visitorShare < 0 || r.visitorShare > 1)) errors.push(`${w}: visitorShare`);
  const ids = new Set();
  for (const z of r.zones ?? []) {
    if (!z.id || ids.has(`z:${z.id}`)) errors.push(`${w}: zone id ${z.id}`);
    ids.add(`z:${z.id}`);
    if (!num(z.factor) || z.factor < 0 || z.factor > 1.5) errors.push(`${w}: zone ${z.id} factor`);
    if (typeof z.label !== 'string' || !z.label) errors.push(`${w}: zone ${z.id} label`);
    if (z.auto) checkAuto(`${w}: zone ${z.id}`, z.auto);
  }
  if (!Array.isArray(r.reductions)) errors.push(`${w}: reductions`);
  for (const x of r.reductions ?? []) {
    if (!x.id || ids.has(x.id)) errors.push(`${w}: reduction id ${x.id}`);
    ids.add(x.id);
    if (!KINDS.includes(x.kind)) errors.push(`${w}: ${x.id} kind`);
    if (typeof x.label !== 'string' || !x.label) errors.push(`${w}: ${x.id} label`);
    if (typeof x.condition !== 'string') errors.push(`${w}: ${x.id} condition`);
    if (typeof x.byRight !== 'boolean') errors.push(`${w}: ${x.id} byRight`);
    const forms = [x.pct !== undefined, x.pctRange !== undefined, x.replaces !== undefined].filter(Boolean).length;
    if (forms !== 1) errors.push(`${w}: ${x.id} braucht genau eines von pct, pctRange, replaces`);
    if (x.pct !== undefined && (!num(x.pct) || x.pct <= 0 || x.pct > 100)) errors.push(`${w}: ${x.id} pct`);
    if (x.pctRange !== undefined && (!Array.isArray(x.pctRange) || x.pctRange.length !== 2 || !x.pctRange.every(num) || x.pctRange[0] < 0 || x.pctRange[1] > 100 || x.pctRange[0] > x.pctRange[1]))
      errors.push(`${w}: ${x.id} pctRange`);
    if (x.replaces !== undefined && (!num(x.replaces) || x.replaces < 1 || x.replaces > 30)) errors.push(`${w}: ${x.id} replaces`);
    if (x.auto) checkAuto(`${w}: ${x.id}`, x.auto);
  }
  for (const x of r.reductions ?? []) for (const e of x.excludes ?? []) if (!ids.has(e)) errors.push(`${w}: ${x.id} excludes unbekannt ${e}`);
  if (r.cap && (!num(r.cap.perUnit) || r.cap.perUnit < 0 || typeof r.cap.label !== 'string' || (r.cap.until && !/^\d{4}-\d{2}-\d{2}$/.test(r.cap.until)))) errors.push(`${w}: cap`);
  if (r.combine !== undefined && !['add', 'multiply', 'max'].includes(r.combine)) errors.push(`${w}: combine`);
  if (r.maxReductionPct !== undefined && (!num(r.maxReductionPct) || r.maxReductionPct <= 0 || r.maxReductionPct > 100)) errors.push(`${w}: maxReductionPct`);
}

const all = [];
const seen = new Set();
for (const f of fs.readdirSync(dir).filter((n) => n.endsWith('.json')).sort()) {
  const j = JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8'));
  for (const r of j.rules ?? []) {
    check(r, f);
    if (seen.has(r.id)) errors.push(`${f}:${r.id}: doppelte id`);
    seen.add(r.id);
    all.push(r);
  }
}
if (errors.length) {
  console.error(errors.join('\n'));
  process.exit(1);
}
// Gemeinden nach Name, dann Länder
all.sort((a, b) => (a.scope === b.scope ? a.name.localeCompare(b.name, 'de') : a.scope === 'municipality' ? -1 : 1));
const out = `// ERZEUGT von scripts/gen-parking-rules.mjs aus data/parking/*.json – nicht von Hand ändern.
// ${all.filter((r) => r.scope === 'municipality').length} Gemeinden, ${all.filter((r) => r.scope === 'state').length} Länder; am Rechtstext geprüft: ${all.filter((r) => r.verified).length}.
import type { ParkingRule } from './parkingDemand.js';

export const PARKING_RULES_DATA: readonly ParkingRule[] = ${JSON.stringify(all, null, 2)};
`;
fs.writeFileSync(path.join(root, 'src', 'parkingRulesData.ts'), out);
console.log(`parkingRulesData.ts: ${all.length} Regeln (${all.filter((r) => r.verified).length} geprüft)`);
