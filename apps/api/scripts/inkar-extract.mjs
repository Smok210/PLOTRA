#!/usr/bin/env node
// Kreiswerte für den Markt-Block des Eignungsprofils (Dok. 60 §4.6) aus der INKAR-Gesamtdatei des BBSR ziehen – einmal im Jahr neu,
// wenn das BBSR eine neue Ausgabe veröffentlicht (www.inkar.de → „Datenbankdownload – Gesamtdatei“).
//
// Die Gesamtdatei (inkar_<Jahr>.zip, ~430 MB, entpackt ~6,6 GB CSV) ist mit „Deflate64“ gepackt, das zlib nicht kann – darum liest
// das Skript die CSV von stdin, entpackt wird mit `unzip -p` (nichts landet entpackt auf der Platte, nichts aus dem Archiv wird
// ausgeführt):
//
//   mkdir -p apps/api/data/inkar-dl && curl -o apps/api/data/inkar-dl/inkar_2025.zip \
//     https://www.bbr-server.de/imagemap/inkar/download/inkar_2025.zip
//   unzip -p apps/api/data/inkar-dl/inkar_2025.zip inkar_2025.csv \
//     | node apps/api/scripts/inkar-extract.mjs --edition=2025 > apps/api/src/lib/site/inkarKreise.json
//
// Laufzeit ~4 min (eine Zeile je Wert, ~60 Mio. Zeilen). Format der CSV laut Readme: „;“, Dezimalkomma, Kopfzeile
// Bereich;ID;Kuerzel;Indikator;Raumbezug;Kennziffer;Name;Zeitbezug;Wert. Es zählt nur der Bereich LRB (laufende Raumbeobachtung) –
// dieselben Kürzel stehen dort auch unter SDG/ZOM.
// Lizenz: Datenlizenz Deutschland – Namensnennung 2.0 (BBSR, „sofern nicht anders gekennzeichnet“); Quellenvermerk „© BBSR Bonn 2025“.
import readline from 'node:readline';

const arg = (name) => process.argv.find((a) => a.startsWith(`--${name}=`))?.slice(name.length + 3);
const edition = arg('edition') ?? '2025';

/** Reihenfolge = Reihenfolge der Werte je Kreis im Ergebnis */
const INDICATORS = [
  { id: 'offer_rent', kuerzel: 'm_mietpr', name: 'Angebotsmietpreise (Wiedervermietung, nettokalt, 40–100 m²)', unit: 'eur_sqm', digits: 2 },
  { id: 'completions', kuerzel: 'q_fert_wo_bev', name: 'Fertiggestellte Wohnungen in neuen Wohngebäuden je 1.000 Einwohner', unit: 'per_1000', digits: 2 },
  { id: 'pop_change', kuerzel: 'e5_bev', name: 'Bevölkerungsentwicklung über die letzten 5 Jahre (%)', unit: 'pct', digits: 2 },
  { id: 'pop_forecast', kuerzel: 'e_bev2240_rop45', name: 'Prognostizierte Bevölkerungsentwicklung 2022–2040 (%, BBSR-Raumordnungsprognose 2045)', unit: 'pct', digits: 2 },
  { id: 'income', kuerzel: 'd_Hausshaltseinkommen', name: 'Monatliches verfügbares Haushaltseinkommen je Einwohner (€)', unit: 'eur_month', digits: 0 },
];
const byKuerzel = new Map(INDICATORS.map((d, i) => [d.kuerzel, i]));
const LEVELS = new Set(['Kreise', 'Bund']);

/** latest[level][kennziffer][i] = { year, value }; names[kennziffer] */
const latest = { Kreise: new Map(), Bund: new Map() };
const names = new Map();
const num = (s) => {
  const t = (s ?? '').trim();
  if (!t) return null;
  const v = Number(t.replace(/\./g, '').replace(',', '.'));
  return Number.isFinite(v) ? v : null;
};

const rl = readline.createInterface({ input: process.stdin, crlfDelay: Infinity });
let header = true;
let rows = 0;
for await (const line of rl) {
  if (header) {
    header = false;
    const cols = line.replace(/^﻿/, '').split(';');
    if (cols.join(';') !== 'Bereich;ID;Kuerzel;Indikator;Raumbezug;Kennziffer;Name;Zeitbezug;Wert') throw new Error(`unerwartete Kopfzeile: ${line.slice(0, 200)}`);
    continue;
  }
  rows++;
  // schneller Vorfilter: nur LRB und die gesuchten Kürzel
  if (!line.startsWith('LRB;')) continue;
  const p = line.split(';');
  if (p.length < 9) continue;
  const i = byKuerzel.get(p[2]);
  if (i === undefined || !LEVELS.has(p[4])) continue;
  const value = num(p[8]);
  const year = Number(p[7]);
  if (value === null || !Number.isFinite(year)) continue;
  // Kennziffer der Kreise: 8 Stellen ohne führende Null (1001000 = Flensburg) → Kreisschlüssel 5 Stellen
  const key = p[4] === 'Bund' ? 'DG' : p[5].trim().padStart(8, '0').slice(0, 5);
  const lvl = latest[p[4]];
  let arr = lvl.get(key);
  if (!arr) lvl.set(key, (arr = []));
  if (!arr[i] || arr[i].year < year) arr[i] = { year, value };
  if (p[4] === 'Kreise') names.set(key, p[6]);
}

const round = (v, d) => Math.round(v * 10 ** d) / 10 ** d;
// Jahrgang je Kennzahl: der häufigste neueste Jahrgang über alle Kreise (einzelne Kreise können älter sein → dann eigener Jahrgang)
const vintage = INDICATORS.map((_, i) => {
  const count = new Map();
  for (const arr of latest.Kreise.values()) if (arr[i]) count.set(arr[i].year, (count.get(arr[i].year) ?? 0) + 1);
  return [...count.entries()].sort((a, b) => b[1] - a[1] || b[0] - a[0])[0]?.[0] ?? null;
});
const pack = (arr) => INDICATORS.map((d, i) => (arr?.[i] ? (arr[i].year === vintage[i] ? round(arr[i].value, d.digits) : [round(arr[i].value, d.digits), arr[i].year]) : null));

const kreise = {};
for (const key of [...latest.Kreise.keys()].sort()) kreise[key] = { n: names.get(key), v: pack(latest.Kreise.get(key)) };
const out = {
  source: `INKAR ${edition}, Laufende Raumbeobachtung des BBSR`,
  attribution: `© BBSR Bonn ${edition}, INKAR ${edition} (www.inkar.de); Auszug: Kreiswerte, gerundet`,
  license: 'Datenlizenz Deutschland – Namensnennung 2.0',
  url: 'https://www.inkar.de',
  territory: '31.12.2023',
  extracted: new Date().toISOString().slice(0, 10),
  /** Werte je Kreis in dieser Reihenfolge; Zahl = Jahrgang aus `years`, [Wert, Jahr] = abweichender Jahrgang, null = fehlt */
  indicators: INDICATORS.map((d, i) => ({ id: d.id, kuerzel: d.kuerzel, name: d.name, unit: d.unit, year: vintage[i] })),
  germany: pack(latest.Bund.get('DG')),
  kreise,
};
process.stdout.write(`${JSON.stringify(out)}\n`);
process.stderr.write(`[inkar] ${rows} Zeilen gelesen, ${Object.keys(kreise).length} Kreise, Jahrgänge ${INDICATORS.map((d, i) => `${d.id} ${vintage[i]}`).join(', ')}\n`);
