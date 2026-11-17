#!/usr/bin/env node
// Windtabelle der API (apps/api/src/lib/environment/windTable.json): Anteil der Jahresstunden je Windrichtung für die
// Messstationen des Deutschen Wetterdienstes, einmal erzeugt und im Repo mitgeliefert. Zur Laufzeit fragt die API keinen
// fremden Dienst und überträgt keine Projektkoordinaten; sie nimmt die Station(en) in der Nähe des Bezugspunkts (wind.ts).
//
// Quelle (amtlich, offene Daten):
//   Deutscher Wetterdienst, Climate Data Center – „Stärkewindrosen der Jahresstunden in % aus Stationsmessungen für
//   Deutschland in ca. 10 m Höhe“, Datensatz-ID urn:x-wmo:md:de.dwd.cdc::derivgermany-techn-multi_annual-windroses
//   https://opendata.dwd.de/climate_environment/CDC/derived_germany/techn/multi_annual/windroses/
//   Dateien p10y_station_id_<Id>_01.01.<Jahr>-31.12.<Jahr>.zip (letzte zehn Jahre, je Station in Zeiträume ohne
//   Stationsverlegung, mit einheitlichem Messverfahren und einheitlicher Geberhöhe geteilt; Datenbestand ≥ 90 % je Bezugsjahr,
//   Beschreibung BESCHREIBUNG_derivgermany-techn-multi_annual-windroses_de.pdf). Jede Zip enthält die Stundenmittel
//   (MESS_DATUM; F = Geschwindigkeit m/s, skalar gemittelt; D = Richtung in Grad, vektoriell gemittelt, 10°-Schritte) und das
//   Bild der Windrose. Stationsliste: STATIONSLISTE_Staerkewindrosen_v<Version>.txt (Name, Id, Breite, Länge, Höhe).
// Lizenz: Creative Commons BY 4.0 (https://opendata.dwd.de/climate_environment/CDC/Nutzungsbedingungen_German.pdf, Stand Mai
//   2024; https://www.dwd.de/copyright). Quellenvermerk nach den Vorgaben des DWD (§ 7 DWD-Gesetz,
//   https://www.dwd.de/DE/service/rechtliche_hinweise/vorlagen_quellenangabe.html): unverändert „Quelle: Deutscher
//   Wetterdienst“; bei Bearbeitung ein Veränderungshinweis der Form „Datenbasis: Deutscher Wetterdienst, …“ – hier verdichtet,
//   daher ATTRIBUTION unten.
//
// Aufruf:  node scripts/build-wind-table.mjs <Rohdatenverzeichnis> [--offline]
//   Lädt Stationsliste und die benötigten Zips in das Rohdatenverzeichnis (außerhalb des Repos; vorhandene Dateien werden
//   nicht erneut geladen), rechnet und schreibt die Tabelle. --offline: nichts laden, nur rechnen. Die Rohdaten werden nur als
//   Daten gelesen. Abruf mit neutralem Client-Namen, zwei Verbindungen gleichzeitig.
//
// Verfahren je Station:
//   - Zeitraum: der jüngste p10y-Zeitraum mit mindestens MIN_YEARS vollen Jahren (einheitliche Reihe laut DWD). Hat eine Station
//     keinen solchen (der DWD führt u. a. Hamburg-Fuhlsbüttel und München-Flughafen nicht in den letzten zehn Jahren), der
//     jüngste Zeitraum der Gesamtreihe (station_id_<Id>_….zip) mit mindestens MIN_YEARS Jahren, der MIN_END_YEAR oder später
//     endet – die Richtungsverteilung eines Orts ändert sich über zwei Jahrzehnte wenig, eine nahe ältere Reihe ist besser als
//     eine ferne neue; der Zeitraum steht in der Tabelle und in der Anzeige. Stationen ohne einen solchen Zeitraum fallen weg.
//     Zeiträume werden nicht zusammengelegt (dazwischen liegt eine Verlegung oder ein Wechsel des Messverfahrens).
//   - gültige Stunde: F und D vorhanden, F ≥ 0, D 0…360. Mindestens MIN_COVERAGE der Stunden des Zeitraums, sonst fällt die
//     Station weg.
//   - Windstille: F < CALM_BELOW_MS (Beaufort 0) oder D = 0 (Schlüssel „windstill“); zählt in keinen Sektor.
//   - 12 Sektoren zu 30°, Mitte 0°, 30°, … 330° (Herkunft). Die Richtung liegt in 10°-Schritten vor: je Sektor genau drei
//     Schritte (z. B. 230, 240, 250 → Sektor 240°); 16 Sektoren zu 22,5° ließen sich daraus nicht gleichmäßig bilden.
//   - `all`: Anteil je Sektor an allen Stunden mit Wind; `strong`: an den Stunden mit F ≥ STRONG_MIN_MS. 3,4 m/s ist die
//     Untergrenze von Beaufort 3 („schwache Brise“: Blätter und dünne Zweige bewegen sich, Wimpel strecken sich) – ab da ist
//     Wind auf einem Freisitz deutlich spürbar; darunter (Bft 1–2) überwiegen an vielen Stationen nächtliche Schwachwinde
//     (Kaltluftabfluss), die die Aufenthaltsqualität am Tag nicht bestimmen. Messhöhe ca. 10 m über freiem Gelände.
//   Anteile in Promille (ganze Zahlen); Summe je Liste 1000 ± Rundung.
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';

const BASE = 'https://opendata.dwd.de/climate_environment/CDC/derived_germany/techn/multi_annual/windroses/';
const USER_AGENT = 'wind-table-builder/1.0';
const ATTRIBUTION = 'Datenbasis: Deutscher Wetterdienst, Stundenwerte zu Richtungsanteilen zusammengefasst';
const SECTORS = 12;
const STRONG_MIN_MS = 3.4;
const CALM_BELOW_MS = 0.3;
const MIN_YEARS = 3;
const MIN_END_YEAR = 2005;
const MIN_COVERAGE = 0.9;
const OUT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'apps', 'api', 'src', 'lib', 'environment', 'windTable.json');

const rawDir = process.argv[2];
const offline = process.argv.includes('--offline');
if (!rawDir || rawDir.startsWith('--')) {
  console.error('Aufruf: node scripts/build-wind-table.mjs <Rohdatenverzeichnis> [--offline]');
  process.exit(2);
}
fs.mkdirSync(rawDir, { recursive: true });

async function get(url) {
  const res = await fetch(url, { headers: { 'User-Agent': USER_AGENT } });
  if (!res.ok) throw new Error(`${res.status} ${url}`);
  return Buffer.from(await res.arrayBuffer());
}

/** Dateinamen des Verzeichnisses (aus der Verzeichnisseite bzw. offline aus dem Rohdatenverzeichnis) */
async function listing() {
  if (offline) return fs.readdirSync(rawDir);
  const html = (await get(BASE)).toString('utf8');
  return [...html.matchAll(/href="([^"?/][^"]*)"/g)].map((m) => decodeURIComponent(m[1]));
}

async function fetchAll(names) {
  const todo = names.filter((n) => !fs.existsSync(path.join(rawDir, n)));
  let done = 0;
  const worker = async () => {
    for (let n = todo.pop(); n; n = todo.pop()) {
      const buf = await get(BASE + encodeURIComponent(n));
      fs.writeFileSync(path.join(rawDir, `${n}.part`), buf);
      fs.renameSync(path.join(rawDir, `${n}.part`), path.join(rawDir, n));
      if (++done % 25 === 0) console.error(`  ${done} geladen …`);
    }
  };
  await Promise.all([worker(), worker()]);
  return done;
}

/** Erste .csv-Datei einer Zip (Zentralverzeichnis lesen, deflate oder gespeichert); ohne fremde Bibliothek */
function csvOfZip(buf) {
  let eocd = buf.length - 22;
  while (eocd >= 0 && buf.readUInt32LE(eocd) !== 0x06054b50) eocd--;
  if (eocd < 0) throw new Error('keine Zip-Datei');
  let p = buf.readUInt32LE(eocd + 16);
  const count = buf.readUInt16LE(eocd + 10);
  for (let i = 0; i < count; i++) {
    if (buf.readUInt32LE(p) !== 0x02014b50) throw new Error('Zip-Verzeichnis beschädigt');
    const method = buf.readUInt16LE(p + 10);
    const csize = buf.readUInt32LE(p + 20);
    const nameLen = buf.readUInt16LE(p + 28);
    const extraLen = buf.readUInt16LE(p + 30);
    const commentLen = buf.readUInt16LE(p + 32);
    const local = buf.readUInt32LE(p + 42);
    const name = buf.toString('latin1', p + 46, p + 46 + nameLen);
    if (name.toLowerCase().endsWith('.csv')) {
      const start = local + 30 + buf.readUInt16LE(local + 26) + buf.readUInt16LE(local + 28);
      const data = buf.subarray(start, start + csize);
      if (method === 0) return data.toString('latin1');
      if (method === 8) return zlib.inflateRawSync(data).toString('latin1');
      throw new Error(`Zip-Verfahren ${method} nicht unterstützt`);
    }
    p += 46 + nameLen + extraLen + commentLen;
  }
  throw new Error('keine CSV in der Zip');
}

function roseOf(csv) {
  const all = new Array(SECTORS).fill(0);
  const strong = new Array(SECTORS).fill(0);
  let valid = 0;
  let calm = 0;
  let speedSum = 0;
  const lines = csv.split(/\r?\n/);
  for (let i = 1; i < lines.length; i++) {
    const c = lines[i].split(';');
    if (c.length < 3 || c[1] === '' || c[2] === '') continue;
    const f = Number(c[1].replace(',', '.'));
    const d = Number(c[2]);
    if (!Number.isFinite(f) || !Number.isFinite(d) || f < 0 || f > 75 || d < 0 || d > 360) continue;
    valid++;
    speedSum += f;
    if (f < CALM_BELOW_MS || d === 0) {
      calm++;
      continue;
    }
    const s = Math.round(d / 30) % SECTORS;
    all[s]++;
    if (f >= STRONG_MIN_MS) strong[s]++;
  }
  return { all, strong, valid, calm, meanSpeed: valid ? speedSum / valid : 0 };
}

const permille = (counts) => {
  const sum = counts.reduce((a, b) => a + b, 0);
  return counts.map((c) => (sum ? Math.round((c / sum) * 1000) : 0));
};

const names = await listing();
const listName = names.filter((n) => /^STATIONSLISTE_.*\.txt$/.test(n)).sort().pop();
if (!listName) throw new Error('Stationsliste nicht gefunden');
const version = /_v([\d.]+)\.txt$/.exec(listName)?.[1] ?? '';
const periods = new Map(); // Station → [{ from, to, name, recent }]
for (const n of names) {
  const m = /^(p10y_)?station_id_(\d+)_01\.01\.(\d{4})-31\.12\.(\d{4})\.zip$/.exec(n);
  if (!m) continue;
  const list = periods.get(m[2]) ?? [];
  list.push({ from: Number(m[3]), to: Number(m[4]), name: n, recent: !!m[1] });
  periods.set(m[2], list);
}
const chosen = new Map();
for (const [id, list] of periods) {
  const ok = list
    .filter((p) => p.to - p.from + 1 >= MIN_YEARS && (p.recent || p.to >= MIN_END_YEAR))
    // erst die letzten zehn Jahre, dann die Gesamtreihe; darin der jüngste, bei gleichem Ende der längere Zeitraum
    .sort((a, b) => Number(b.recent) - Number(a.recent) || b.to - a.to || a.from - b.from);
  if (ok[0]) chosen.set(id, ok[0]);
}
if (!offline) {
  const n = await fetchAll([listName, ...[...chosen.values()].map((p) => p.name)]);
  console.error(`${n} Dateien geladen nach ${rawDir}`);
}

// Stationsliste: "Stationsname";"Station_ID";"Geo. Breite";"Geo. Länge";"Stationshöhe";"Von_Datum";"Bis_Datum" (UTF-8)
const meta = new Map();
for (const line of fs.readFileSync(path.join(rawDir, listName), 'utf8').split(/\r?\n/).slice(1)) {
  const c = line.split(';').map((v) => v.replace(/^"|"$/g, ''));
  if (c.length >= 5 && c[1]) meta.set(c[1], { name: c[0], lat: Number(c[2]), lon: Number(c[3]), alt: Number(c[4]) });
}

const stations = [];
const dropped = { ohneZeitraum: periods.size - chosen.size, ohneStation: 0, lueckenhaft: 0, fehlt: 0 };
for (const [id, p] of [...chosen].sort((a, b) => Number(a[0]) - Number(b[0]))) {
  const m = meta.get(id);
  if (!m || !Number.isFinite(m.lat) || !Number.isFinite(m.lon)) {
    dropped.ohneStation++;
    continue;
  }
  const file = path.join(rawDir, p.name);
  if (!fs.existsSync(file)) {
    dropped.fehlt++;
    continue;
  }
  const r = roseOf(csvOfZip(fs.readFileSync(file)));
  const hours = (Date.UTC(p.to + 1, 0, 1) - Date.UTC(p.from, 0, 1)) / 3_600_000;
  if (r.valid / hours < MIN_COVERAGE) {
    dropped.lueckenhaft++;
    continue;
  }
  const windy = r.valid - r.calm;
  const nStrong = r.strong.reduce((a, b) => a + b, 0);
  stations.push({
    id: Number(id),
    name: m.name,
    lat: Math.round(m.lat * 1e4) / 1e4,
    lon: Math.round(m.lon * 1e4) / 1e4,
    alt: m.alt,
    from: p.from,
    to: p.to,
    n: r.valid,
    calm: Math.round((r.calm / r.valid) * 1000),
    strongShare: Math.round((nStrong / Math.max(1, windy)) * 1000),
    meanMs: Math.round(r.meanSpeed * 10) / 10,
    all: permille(r.all),
    strong: permille(r.strong),
  });
}

const table = {
  source: {
    name_de: `Stärkewindrosen der Jahresstunden in % aus Stationsmessungen für Deutschland in ca. 10 m Höhe${version ? `, Version v${version}` : ''}`,
    publisher: 'Deutscher Wetterdienst (DWD), Climate Data Center',
    url: BASE,
    license: 'CC BY 4.0',
    attribution: ATTRIBUTION,
  },
  sectors: SECTORS,
  strongMinMs: STRONG_MIN_MS,
  calmBelowMs: CALM_BELOW_MS,
  stations,
};
// eine Station je Zeile: kleine, lesbare Unterschiede bei einer Neuerzeugung
const body = `{\n${Object.entries(table)
  .map(([k, v]) => (k === 'stations' ? `  "stations": [\n${stations.map((s) => `    ${JSON.stringify(s)}`).join(',\n')}\n  ]` : `  ${JSON.stringify(k)}: ${JSON.stringify(v)}`))
  .join(',\n')}\n}\n`;
fs.writeFileSync(OUT, body);
console.error(`${stations.length} Stationen → ${path.relative(process.cwd(), OUT)} (${(body.length / 1024).toFixed(1)} kB); weggelassen: ${JSON.stringify(dropped)}`);
