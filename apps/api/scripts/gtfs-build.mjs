#!/usr/bin/env node
// Fahrplandatei für den ÖPNV-Takt des Eignungsprofils (gtfs.sqlite, Dok. 60 Stufe 3) von Hand (neu) aufbauen. Im Betrieb plant der
// API-Prozess das selbst (fehlt die Datei: sofort, sonst wöchentlich nachts, GTFS_AUTO); dieses Skript ist für den ersten Lauf und
// zur Fehlersuche.
//   docker compose exec -T api node apps/api/scripts/gtfs-build.mjs [--force] [--url=<zip-url>] [--zip=<lokale-datei.zip>]
import { loadConfig } from '../dist/config.js';
import { buildGtfsDb, gtfsDbPath, gtfsInfo } from '../dist/lib/site/gtfs.js';

const arg = (name) => process.argv.find((a) => a.startsWith(`--${name}=`))?.slice(name.length + 3);
const cfg = loadConfig();
const res = await buildGtfsDb(cfg, { force: process.argv.includes('--force'), url: arg('url'), zip: arg('zip') });
console.log(JSON.stringify(res));
console.log(gtfsDbPath(cfg), JSON.stringify(gtfsInfo(gtfsDbPath(cfg))));
