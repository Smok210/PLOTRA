#!/usr/bin/env node
// Eigene OSM-Dateien für die Standortanalyse (pois.sqlite, Dok. 56 §7) und das Standort-Tool (plan.sqlite, Dok. 59) von Hand
// (neu) aufbauen. Im Betrieb plant der API-Prozess das selbst (wöchentlich nachts); dieses Skript ist für den ersten Lauf und
// zur Fehlersuche. Ein Download speist beide Dateien.
//   docker compose exec -T api node apps/api/scripts/osm-build.mjs [--force] [--url=<pbf-url>] [--plan-only | --pois-only]
//   --import-plan=<datei.geojsonseq|->  nur die Plan-Datei aus einer fertigen osmium-GeoJSON-Folge bauen (ohne Download), z. B.
//     osmium export -f geojsonseq -a type,id x.osm.pbf | node apps/api/scripts/osm-build.mjs --import-plan=- --out=/tmp/plan.sqlite
//   --import-routes=<datei.opl|->  ÖPNV-Linien (Route-Relationen) in eine fertige Plan-Datei nachtragen, z. B.
//     osmium cat -t relation -f opl,add_metadata=false plan-filtered.osm.pbf | node apps/api/scripts/osm-build.mjs --import-routes=- --out=/tmp/plan.sqlite
import fs from 'node:fs';
import { loadConfig } from '../dist/config.js';
import { buildOsmDb } from '../dist/lib/site/osmBuild.js';
import { osmDbInfo, osmDbPath } from '../dist/lib/site/osmDb.js';
import { importPlanGeojsonSeq, importPlanRoutesOpl, planDbInfo, planDbPath } from '../dist/lib/site/planDb.js';

const arg = (name) => process.argv.find((a) => a.startsWith(`--${name}=`))?.slice(name.length + 3);
const has = (name) => process.argv.includes(`--${name}`);
const cfg = loadConfig();

const importPlan = arg('import-plan');
const importRoutes = arg('import-routes');
if (importRoutes) {
  const out = arg('out') ?? planDbPath(cfg);
  const input = importRoutes === '-' ? process.stdin : fs.createReadStream(importRoutes);
  const stats = await importPlanRoutesOpl(input, out);
  console.log(JSON.stringify({ routes: stats }));
  console.log(out, JSON.stringify(planDbInfo(out)));
} else if (importPlan) {
  const out = arg('out') ?? planDbPath(cfg);
  const tmp = `${out}.new`;
  const t0 = Date.now();
  const input = importPlan === '-' ? process.stdin : fs.createReadStream(importPlan);
  const stats = await importPlanGeojsonSeq(input, tmp, { source: importPlan, lastModified: '', osmDate: arg('osm-date') ?? new Date().toISOString().slice(0, 10) });
  fs.renameSync(tmp, out);
  console.log(JSON.stringify({ stats, seconds: Math.round((Date.now() - t0) / 1000), bytes: fs.statSync(out).size }));
  console.log(out, JSON.stringify(planDbInfo(out)));
} else {
  const only = has('plan-only') ? 'plan' : has('pois-only') ? 'pois' : undefined;
  const res = await buildOsmDb(cfg, { force: has('force'), url: arg('url'), only });
  console.log(JSON.stringify(res));
  console.log(osmDbPath(cfg), JSON.stringify(osmDbInfo(osmDbPath(cfg))));
  console.log(planDbPath(cfg), JSON.stringify(planDbInfo(planDbPath(cfg))));
}
