// Hauptwindrichtung des Standorts aus Messdaten (Dok. 49, W2; Nutzer 17.11.2026: „aus Daten, nicht pauschal angenommen“).
//
// Datengrundlage ist eine mitgelieferte Tabelle (windTable.json, erzeugt von scripts/build-wind-table.mjs): Anteil der
// Jahresstunden je Windrichtung für Messstationen des Deutschen Wetterdienstes (Stärkewindrosen, CC BY 4.0). Zur Laufzeit wird
// kein fremder Dienst gefragt und keine Projektkoordinate übertragen; die Auskunft ist eine reine Rechnung ohne Nebenwirkung.
//
// Verfahren:
//   1. Stationen: die nächste Station bis MAX_STATION_KM. Liegt sie näher als NEAR_ALONE_KM, gilt sie allein (sie misst den
//      Ort). Sonst das Mittel der bis zu drei nächsten Stationen bis MAX_STATION_KM, gewichtet mit 1/Entfernung² – ohne
//      Stationen, deren Höhe um mehr als MAX_ALT_DIFF_M von der nächsten abweicht (Bergstation neben Talstation). Die Höhe des
//      Standorts kennt der Server nicht; die nächste Station steht für ihn.
//   2. Verteilung je Station: die kräftigeren Winde (ab 3,4 m/s, Beaufort 3 – ab da ist Wind auf einem Freisitz deutlich
//      spürbar); hat eine Station davon zu wenig (unter MIN_STRONG_SHARE der Stunden mit Wind, geschützte Tallagen), alle Winde.
//   3. Hauptrichtung: die Regel UMW-W1 wertet Fassaden innerhalb ±45° der Richtung als windexponiert, also ein 90°-Fenster.
//      Gesucht ist darum die Mitte des 90°-Fensters (drei Sektoren zu 30°) mit dem größten Anteil – nicht der stärkste
//      Einzelsektor, der bei breiten oder zweigipfligen Verteilungen irreführt. Die Mitte wird innerhalb des Fensters nach den
//      Anteilen der beiden Randsektoren verschoben und auf 10° gerundet (Auflösung der Messwerte).
//   4. Zweitrichtung: das beste 90°-Fenster, das das erste nicht überdeckt (Mitten ≥ 90° auseinander). Sie wird genannt, wenn
//      ihr Anteil mindestens SECONDARY_RATIO des Hauptfensters erreicht (z. B. Dresden: West und Südsüdost, Elbtal). Gerechnet
//      wird mit der Hauptrichtung; die Zweitrichtung ist ein Hinweis für die Anzeige.
//   5. Keine Station bis MAX_STATION_KM (Ausland, Lücken im Messnetz): Rückfall auf die Annahme ASSUMED_WIND_DEG, ausdrücklich
//      als Annahme (`source: 'default'`).
import type { LonLat } from '../geo.js';
import windTableJson from './windTable.json' with { type: 'json' };

/** Version des Verfahrens (Stationswahl, Hauptrichtung); die Tabelle hat ihren eigenen Stand (WindTable.source) */
export const WIND_REVISION = 1;

/** Angenommene Hauptwindrichtung ohne Stationsdaten (Herkunft, Grad ab Nord): West-Südwest, in Deutschland überwiegend */
export const ASSUMED_WIND_DEG = 240;
/** größte Entfernung einer Station, deren Windrose für den Standort noch gilt */
export const MAX_STATION_KM = 60;
/** bis zu dieser Entfernung gilt die nächste Station allein */
export const NEAR_ALONE_KM = 15;
/** größter Höhenunterschied zur nächsten Station, bis zu dem eine weitere Station ins Mittel eingeht */
export const MAX_ALT_DIFF_M = 300;
const MAX_STATIONS = 3;
/** Mindestanteil der kräftigeren Winde an den Stunden mit Wind (Promille), damit ihre Verteilung trägt */
const MIN_STRONG_SHARE = 100;
/** die Zweitrichtung wird genannt, wenn ihr Fenster mindestens diesen Anteil des Hauptfensters erreicht */
const SECONDARY_RATIO = 2 / 3;

export interface WindStation {
  id: number;
  name: string;
  lat: number;
  lon: number;
  /** Stationshöhe über NN (m) */
  alt: number;
  /** Zeitraum der Windrose (volle Jahre) */
  from: number;
  to: number;
  /** Zahl der gültigen Stundenwerte */
  n: number;
  /** Anteil Windstille an allen Stunden (Promille) */
  calm: number;
  /** Anteil der kräftigeren Winde an den Stunden mit Wind (Promille) */
  strongShare: number;
  meanMs: number;
  /** Anteil je Sektor (Promille, Sektor i = Herkunft i·360/sectors Grad): alle Winde bzw. die kräftigeren */
  all: number[];
  strong: number[];
}

export interface WindTable {
  source: { name_de: string; publisher: string; url: string; license: string; attribution: string };
  sectors: number;
  strongMinMs: number;
  calmBelowMs: number;
  stations: WindStation[];
}

export const WIND_TABLE = windTableJson as WindTable;

/** Station, die in die Auskunft eingeht */
export interface WindStationRef {
  id: number;
  name: string;
  distanceKm: number;
  from: number;
  to: number;
  /** Gewicht im Mittel (Summe 1) */
  weight: number;
}

/** Hauptwindrichtung eines Standorts mit Herkunft */
export interface SiteWind {
  revision: number;
  /** Herkunft des Winds, Grad im Uhrzeigersinn ab Nord (wie GenInput.environment.windFromDeg) */
  windFromDeg: number;
  /** 'station': aus Windrosen von Messstationen; 'default': Annahme, keine Station in der Nähe */
  source: 'station' | 'default';
  /** zweite Hauptrichtung, wenn sie nahe an die erste heranreicht (zweigipflige Verteilung) */
  secondaryFromDeg?: number;
  /** verwendete Stationen, nächste zuerst */
  stations?: WindStationRef[];
  /** Verteilung, aus der die Richtung stammt: kräftigere Winde ('strong') oder alle ('all') */
  basis?: 'strong' | 'all';
  /** Anteil je Sektor (Promille), für eine kleine Windrose */
  rose?: number[];
  /** Datensatz und Quellenvermerk (Lizenz CC BY 4.0) */
  sourceName_de?: string;
  attribution?: string;
}

/** Entfernung zweier Punkte auf der Erdkugel (km) */
export function distanceKm(a: LonLat, b: LonLat): number {
  const rad = Math.PI / 180;
  const dLat = (b[1] - a[1]) * rad;
  const dLon = (b[0] - a[0]) * rad;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(a[1] * rad) * Math.cos(b[1] * rad) * Math.sin(dLon / 2) ** 2;
  return 2 * 6371 * Math.asin(Math.min(1, Math.sqrt(h)));
}

const norm360 = (deg: number) => ((deg % 360) + 360) % 360;
const round10 = (deg: number) => norm360(Math.round(deg / 10) * 10);

/**
 * Hauptrichtung einer Richtungsverteilung (Anteile je Sektor, Sektor i = Herkunft i·360/n Grad; n durch 4 teilbar): Mitte des
 * 90°-Fensters mit dem größten Anteil, dazu die Zweitrichtung, wenn ihr Fenster mindestens SECONDARY_RATIO davon erreicht.
 * `share`: Anteil des Fensters an der Summe (0…1). null bei leerer Verteilung.
 */
export function mainWindOf(shares: readonly number[]): { deg: number; share: number; secondary?: { deg: number; share: number } } | null {
  const n = shares.length;
  const total = shares.reduce((a, b) => a + b, 0);
  if (n < 4 || !(total > 0)) return null;
  const step = 360 / n;
  // halbe Fensterbreite in Sektoren: 45° (bei 12 Sektoren je ein Nachbarsektor – Fenster 90°)
  const half = Math.max(1, Math.round(45 / step - 0.5));
  const at = (i: number) => shares[((i % n) + n) % n]!;
  const windowSum = (i: number) => {
    let s = 0;
    for (let k = -half; k <= half; k++) s += at(i + k);
    return s;
  };
  /** Mitte des Fensters um Sektor i, nach den Anteilen im Fenster verschoben */
  const centre = (i: number, sum: number) => {
    let off = 0;
    for (let k = -half; k <= half; k++) off += k * at(i + k);
    return round10(i * step + (sum > 0 ? (off / sum) * step : 0));
  };
  let best = 0;
  for (let i = 1; i < n; i++) if (windowSum(i) > windowSum(best)) best = i;
  const bestSum = windowSum(best);
  // Zweitrichtung: Fenster, das das erste nicht überdeckt
  let second = -1;
  for (let i = 0; i < n; i++) {
    const d = Math.min(norm360((i - best) * step), norm360((best - i) * step));
    if (d < (2 * half + 1) * step) continue;
    if (second < 0 || windowSum(i) > windowSum(second)) second = i;
  }
  const secondSum = second >= 0 ? windowSum(second) : 0;
  return {
    deg: centre(best, bestSum),
    share: bestSum / total,
    ...(second >= 0 && secondSum >= SECONDARY_RATIO * bestSum ? { secondary: { deg: centre(second, secondSum), share: secondSum / total } } : {}),
  };
}

/** Annahme ohne Stationsdaten */
export function assumedWind(): SiteWind {
  return { revision: WIND_REVISION, windFromDeg: ASSUMED_WIND_DEG, source: 'default' };
}

/**
 * Hauptwindrichtung am Punkt `ref` ([Länge, Breite], WGS 84) aus der Tabelle; ohne Station bis MAX_STATION_KM die Annahme.
 * `table` nur für Tests.
 */
export function windForSite(ref: LonLat | null | undefined, table: WindTable = WIND_TABLE): SiteWind {
  if (!ref || !Number.isFinite(ref[0]) || !Number.isFinite(ref[1])) return assumedWind();
  const near = table.stations
    .map((s) => ({ s, d: distanceKm(ref, [s.lon, s.lat]) }))
    .filter((x) => x.d <= MAX_STATION_KM)
    .sort((a, b) => a.d - b.d);
  const first = near[0];
  if (!first) return assumedWind();
  const used = first.d <= NEAR_ALONE_KM ? [first] : near.filter((x) => Math.abs(x.s.alt - first.s.alt) <= MAX_ALT_DIFF_M).slice(0, MAX_STATIONS);
  const raw = used.map((x) => 1 / Math.max(x.d, 0.5) ** 2);
  const rawSum = raw.reduce((a, b) => a + b, 0);
  const weights = raw.map((w) => w / rawSum);
  // trägt die Verteilung der kräftigeren Winde an jeder Station, gilt sie; sonst für alle Stationen die aller Winde
  const basis: 'strong' | 'all' = used.every((x) => x.s.strongShare >= MIN_STRONG_SHARE) ? 'strong' : 'all';
  const rose = new Array<number>(table.sectors).fill(0);
  used.forEach((x, k) => {
    const shares = x.s[basis];
    const sum = shares.reduce((a, b) => a + b, 0) || 1;
    for (let i = 0; i < table.sectors; i++) rose[i]! += (weights[k]! * (shares[i] ?? 0) * 1000) / sum;
  });
  const main = mainWindOf(rose);
  if (!main) return assumedWind();
  return {
    revision: WIND_REVISION,
    windFromDeg: main.deg,
    source: 'station',
    ...(main.secondary ? { secondaryFromDeg: main.secondary.deg } : {}),
    stations: used.map((x, k) => ({ id: x.s.id, name: x.s.name, distanceKm: Math.max(1, Math.round(x.d)), from: x.s.from, to: x.s.to, weight: Math.round(weights[k]! * 100) / 100 })),
    basis,
    rose: rose.map((v) => Math.round(v)),
    sourceName_de: table.source.name_de,
    attribution: table.source.attribution,
  };
}

/** Herkunft der Windrichtung einer Grundrissberechnung */
export type WindSource = 'station' | 'manual' | 'default';

/** Angaben zur Stationsherkunft in den Einstellungen eines Auftrags (JobSettings.wind) */
export interface JobWind {
  /** nächste verwendete Station */
  station: string;
  distanceKm: number;
  from: number;
  to: number;
  /** Zahl der Stationen im Mittel */
  stations: number;
  secondaryFromDeg?: number;
  attribution: string;
}

/**
 * Windrichtung einer Grundrissberechnung. Vorrang: Übersteuerung des Nutzers (`manual`: Grad, oder null = bewusst ohne
 * Windregel) vor dem ermittelten Wert des Standorts vor der Annahme. `undefined` = nicht übersteuert.
 */
export function resolveWind(manual: number | null | undefined, site: SiteWind): { windFromDeg: number | null; windSource: WindSource; wind?: JobWind } {
  if (manual !== undefined) return { windFromDeg: manual === null ? null : norm360(manual), windSource: 'manual' };
  const first = site.stations?.[0];
  if (site.source !== 'station' || !first) return { windFromDeg: site.windFromDeg, windSource: 'default' };
  return {
    windFromDeg: site.windFromDeg,
    windSource: 'station',
    wind: {
      station: first.name,
      distanceKm: first.distanceKm,
      from: first.from,
      to: first.to,
      stations: site.stations!.length,
      ...(site.secondaryFromDeg !== undefined ? { secondaryFromDeg: site.secondaryFromDeg } : {}),
      attribution: site.attribution ?? '',
    },
  };
}
