#!/usr/bin/env node
// Eigene OSM-Datei für die Standortanalyse von Hand (neu) aufbauen (Dok. 56 §7). Im Betrieb plant der API-Prozess das selbst
// (wöchentlich nachts); dieses Skript ist für den ersten Lauf und zur Fehlersuche.
//   docker compose exec -T api node apps/api/scripts/osm-build.mjs [--force] [--url=<pbf-url>]
import { loadConfig } from '../dist/config.js';
import { buildOsmDb } from '../dist/lib/site/osmBuild.js';
import { osmDbInfo, osmDbPath } from '../dist/lib/site/osmDb.js';

const force = process.argv.includes('--force');
const url = process.argv.find((a) => a.startsWith('--url='))?.slice(6);
const cfg = loadConfig();
const res = await buildOsmDb(cfg, { force, url });
console.log(JSON.stringify(res));
console.log(osmDbPath(cfg), JSON.stringify(osmDbInfo(osmDbPath(cfg))));
