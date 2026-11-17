// Hauptwindrichtung des Projektstandorts aus Messdaten (Nutzer 17.11.2026: aus Daten, nicht pauschal angenommen). Der Server
// bestimmt sie am Bezugspunkt aus den Windrosen der DWD-Stationen (apps/api/src/lib/environment/wind.ts) und nennt die Herkunft;
// hier liegen nur die Typen der Auskunft und die reine Aufbereitung für die Anzeige.

/** Station, die in die Auskunft eingeht (wie WindStationRef des Servers) */
export interface SiteWindStation {
  id: number;
  name: string;
  distanceKm: number;
  from: number;
  to: number;
  weight: number;
}

/** Auskunft GET /api/environment/wind/:projectId (wie SiteWind des Servers) */
export interface SiteWind {
  revision: number;
  /** Herkunft des Winds, Grad im Uhrzeigersinn ab Nord */
  windFromDeg: number;
  /** 'station': aus Windrosen von Messstationen; 'default': Annahme, keine Station in der Nähe */
  source: 'station' | 'default';
  /** zweite Hauptrichtung bei zweigipfliger Verteilung */
  secondaryFromDeg?: number;
  stations?: SiteWindStation[];
  basis?: 'strong' | 'all';
  /** Anteil je 30°-Sektor (Promille) */
  rose?: number[];
  sourceName_de?: string;
  attribution?: string;
}

/** Herkunft der Windrichtung einer Berechnung (job.settings.windSource) */
export type WindSource = 'station' | 'manual' | 'default';

/** Stationsangaben in den Einstellungen eines Auftrags (job.settings.wind) */
export interface JobWind {
  station: string;
  distanceKm: number;
  from: number;
  to: number;
  stations: number;
  secondaryFromDeg?: number;
  attribution: string;
}

const COMPASS = [
  'from the north',
  'from the north-north-east',
  'from the north-east',
  'from the east-north-east',
  'from the east',
  'from the east-south-east',
  'from the south-east',
  'from the south-south-east',
  'from the south',
  'from the south-south-west',
  'from the south-west',
  'from the west-south-west',
  'from the west',
  'from the west-north-west',
  'from the north-west',
  'from the north-north-west'
] as const;

/** Übersetzungsschlüssel der Windrichtung auf 16 Himmelsrichtungen („aus Westsüdwest“), für beliebige Gradzahlen */
export function windCompassKey(deg: number): string {
  const d = ((deg % 360) + 360) % 360;
  return COMPASS[Math.round(d / 22.5) % 16]!;
}

/**
 * Was die Zeile „Hauptwindrichtung“ nennt. `served`: Einstellungen des aktuellen Ergebnisses (maßgeblich – damit hat der Server
 * gerechnet); sonst die Auskunft für den Standort (`site`; undefined = wird noch geholt, null = nicht abrufbar). `override`: Wahl
 * des Nutzers (undefined = nicht übersteuert, null = ohne Windregel). `assumedDeg`: Annahme ohne Auskunft.
 */
export type WindLine =
  | { kind: 'none' }
  | { kind: 'manual'; deg: number }
  | { kind: 'pending' }
  | { kind: 'assumed'; deg: number }
  | { kind: 'station'; deg: number; station: string; distanceKm: number; from: number; to: number; stations: number; secondaryFromDeg?: number; attribution: string };

export function windLine(
  override: number | null | undefined,
  served: { windFromDeg: number | null; windSource?: WindSource; wind?: JobWind } | null | undefined,
  site: SiteWind | null | undefined,
  assumedDeg: number
): WindLine {
  if (override === null) return { kind: 'none' };
  if (override !== undefined) return { kind: 'manual', deg: override };
  // Ergebnis des Servers ohne Übersteuerung (ältere Antworten ohne windSource zählen nicht)
  if (served?.windSource === 'station' && served.wind && served.windFromDeg !== null) {
    const w = served.wind;
    return { kind: 'station', deg: served.windFromDeg, station: w.station, distanceKm: w.distanceKm, from: w.from, to: w.to, stations: w.stations, ...(w.secondaryFromDeg !== undefined ? { secondaryFromDeg: w.secondaryFromDeg } : {}), attribution: w.attribution };
  }
  if (served?.windSource === 'default' && served.windFromDeg !== null) return { kind: 'assumed', deg: served.windFromDeg };
  if (site === undefined) return { kind: 'pending' };
  const first = site?.stations?.[0];
  if (!site || site.source !== 'station' || !first) return { kind: 'assumed', deg: site?.windFromDeg ?? assumedDeg };
  return {
    kind: 'station',
    deg: site.windFromDeg,
    station: first.name,
    distanceKm: first.distanceKm,
    from: first.from,
    to: first.to,
    stations: site.stations!.length,
    ...(site.secondaryFromDeg !== undefined ? { secondaryFromDeg: site.secondaryFromDeg } : {}),
    attribution: site.attribution ?? ''
  };
}
