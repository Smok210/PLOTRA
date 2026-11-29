// Einstellungen der Grundrissberechnung, die der Generator aus dem Standort selbst bestimmt (Nutzer 17.11.2026):
// Landesrecht aus dem Bundesland des Projektstandorts, Hauptwindrichtung als dokumentierte Annahme, Straßenlärm aus der
// Lärmkarte (Angabe von Hand nur als Rückfall ohne Daten). Reine Funktionen ohne Netz und ohne Zustand – der Zustand
// (erkannt, übersteuert, je Projekt gespeichert) liegt in detailedPlans.svelte.ts, die Abfrage des Bundeslands in
// util/mapbox.ts (reverseRegion, derselbe Geocoding-Dienst wie beim Anlegen eines Projekts).
//
// Vorrang überall gleich: Übersteuerung des Nutzers vor erkanntem Wert vor Rückfall. Die App sendet immer den Wert, den sie
// anzeigt; der Server nennt in der Antwort (job.settings), womit er gerechnet hat.

/**
 * Landesrecht-Profile des Generators (Blöcke in @plotra/floorplan state-profiles.json; Server: LEGAL_STATES): Länder mit eigenem
 * Profil und die Musterbauordnung (MBO) als Rückfall. Ein weiteres Landesprofil wird hier und in PROFILE_OF_LAND eingetragen.
 */
export const LEGAL_STATES = ['BW', 'BY', 'BE', 'BB', 'HB', 'HH', 'HE', 'MV', 'NI', 'NW', 'RP', 'SL', 'SN', 'ST', 'SH', 'TH', 'MBO'] as const;
export type LegalState = (typeof LEGAL_STATES)[number];
export const isLegalState = (v: unknown): v is LegalState => (LEGAL_STATES as readonly unknown[]).includes(v);
/** Kurzname des Gesetzes */
export const LAW_NAME: Readonly<Record<LegalState, string>> = {
  BW: 'LBO BW', BY: 'BayBO', BE: 'BauO Bln', BB: 'BbgBO', HB: 'BremLBO', HH: 'HBauO', HE: 'HBO', MV: 'LBauO M-V', NI: 'NBauO', NW: 'BauO NRW',
  RP: 'LBauO RP', SL: 'LBO SL', SN: 'SächsBO', ST: 'BauO LSA', SH: 'LBO SH', TH: 'ThürBO', MBO: 'MBO',
};

/** Bundesländer nach ISO 3166-2:DE */
export const LAND_NAMES_DE = {
  BW: 'Baden-Württemberg',
  BY: 'Bayern',
  BE: 'Berlin',
  BB: 'Brandenburg',
  HB: 'Bremen',
  HH: 'Hamburg',
  HE: 'Hessen',
  MV: 'Mecklenburg-Vorpommern',
  NI: 'Niedersachsen',
  NW: 'Nordrhein-Westfalen',
  RP: 'Rheinland-Pfalz',
  SL: 'Saarland',
  SN: 'Sachsen',
  ST: 'Sachsen-Anhalt',
  SH: 'Schleswig-Holstein',
  TH: 'Thüringen'
} as const;
export type LandCode = keyof typeof LAND_NAMES_DE;
const isLand = (v: string): v is LandCode => v in LAND_NAMES_DE;

/** Länder mit eigenem Profil im Generator */
const PROFILE_OF_LAND: Partial<Record<LandCode, LegalState>> = Object.fromEntries(
  LEGAL_STATES.filter((s): s is Exclude<LegalState, 'MBO'> => s !== 'MBO').map((s) => [s, s]),
) as Partial<Record<LandCode, LegalState>>;
/**
 * Profil für Länder ohne eigenes Profil und für nicht erkannte Standorte: die Musterbauordnung (MBO, Fassung 09/2024) der
 * Bauministerkonferenz, an der sich die Landesbauordnungen orientieren (Nutzerentscheidung 17.11.2026; vorher die SächsBO). Das ist
 * eine Näherung, kein Landesrecht des jeweiligen Landes; die Oberfläche sagt das. Die Länderprofile werden stufenweise nachgeführt.
 */
export const FALLBACK_PROFILE: LegalState = 'MBO';

/** Standort aus dem Geocoding: Staat (ISO 3166-1 alpha-2, klein), Bundesland, Anzeigename des Landes in der Sprache der App */
export interface SiteRegion {
  country: string | null;
  land: LandCode | null;
  name: string | null;
}

/** Bundesland aus einem ISO-3166-2-Kürzel wie „DE-SN“ (Mapbox properties.short_code der Region); null außerhalb Deutschlands */
export function landOfShortCode(shortCode: unknown): LandCode | null {
  const m = /^DE-([A-Z]{2})$/.exec(String(shortCode ?? '').trim().toUpperCase());
  return m && isLand(m[1]!) ? m[1] : null;
}

/** Region und Staat aus der Antwort des Mapbox-Geocodings (features mit place_type region/country); null ohne brauchbaren Treffer */
export function regionOfFeatures(features: unknown): SiteRegion | null {
  if (!Array.isArray(features)) return null;
  const of = (type: string) => features.find((f) => Array.isArray(f?.place_type) && f.place_type.includes(type)) as { text?: unknown; properties?: { short_code?: unknown } } | undefined;
  const region = of('region');
  const countryCode = String(of('country')?.properties?.short_code ?? '').trim().toLowerCase();
  const land = landOfShortCode(region?.properties?.short_code);
  const country = countryCode || (land ? 'de' : null);
  if (!country && !land) return null;
  return { country, land, name: typeof region?.text === 'string' && region.text ? region.text : land ? LAND_NAMES_DE[land] : null };
}

/**
 * Erkanntes Landesrecht. `exact`: das Land hat ein eigenes Profil. `nearest`: deutsches Land ohne Profil – Musterbauordnung.
 * `abroad`: Standort außerhalb Deutschlands. `unknown`: Standort nicht bestimmbar (kein Geocoding, Dienst ohne Antwort).
 */
export interface DetectedLaw {
  profile: LegalState;
  kind: 'exact' | 'nearest' | 'abroad' | 'unknown';
  land: LandCode | null;
  /** Anzeigename des Landes (nearest/exact), sonst null */
  landName: string | null;
}

export function lawOfRegion(region: SiteRegion | null | undefined): DetectedLaw {
  if (!region) return { profile: FALLBACK_PROFILE, kind: 'unknown', land: null, landName: null };
  if (region.land) {
    const own = PROFILE_OF_LAND[region.land];
    return { profile: own ?? FALLBACK_PROFILE, kind: own ? 'exact' : 'nearest', land: region.land, landName: region.name ?? LAND_NAMES_DE[region.land] };
  }
  if (region.country && region.country !== 'de') return { profile: FALLBACK_PROFILE, kind: 'abroad', land: null, landName: null };
  return { profile: FALLBACK_PROFILE, kind: 'unknown', land: null, landName: null };
}

/** Vorrang Übersteuerung vor erkanntem Wert: `undefined` = nicht übersteuert (ein übersteuertes `null` bleibt null) */
export function resolveSetting<T>(override: T | undefined, detected: T): { value: T; overridden: boolean } {
  return override === undefined ? { value: detected, overridden: false } : { value: override, overridden: true };
}

/**
 * Angenommene Hauptwindrichtung (Herkunft, Grad ab Nord): West-Südwest; in Deutschland überwiegen Winde aus West bis Südwest. Nur
 * noch der Rückfall: der Server bestimmt die Richtung aus den Windrosen der DWD-Stationen am Bezugspunkt (Dok. 49, W2; siteWind.ts,
 * apps/api environment/wind.ts). Ohne Station in der Nähe bzw. ohne Auskunft gilt dieser Wert, in der Oberfläche als „angenommen“.
 */
export const ASSUMED_WIND_DEG = 240;
/** Windrichtungen, die von Hand wählbar sind */
export const WIND_DIRS: readonly number[] = [0, 45, 90, 135, 180, 225, 270, 315];

/** Übersetzungsschlüssel der Windrichtung („aus Südwesten“); null für Richtungen ohne eigenen Text */
export function windDirectionKey(deg: number): string | null {
  switch (((Math.round(deg) % 360) + 360) % 360) {
    case 0:
      return 'from the north';
    case 45:
      return 'from the north-east';
    case 90:
      return 'from the east';
    case 135:
      return 'from the south-east';
    case 180:
      return 'from the south';
    case 225:
      return 'from the south-west';
    case 240:
      return 'from the west-south-west';
    case 270:
      return 'from the west';
    case 315:
      return 'from the north-west';
    default:
      return null;
  }
}

/**
 * Herkunft des Lärms einer Berechnung, wie der Server sie meldet (job.settings.noiseSource; Nutzer 17.11.2026: Straße immer nach der
 * Lärmkarte). 'map': die Lärmkarte hat geantwortet, es gilt allein die Karte – auch „nichts kartiert“ (unter der Kartierungsschwelle);
 * 'partial': sie hat nur einen Teil der Fassaden beantwortet, für die übrigen Straßenseiten gilt der Rückfall; 'manual'/'default':
 * Rückfall, weil die Karte nicht abrufbar war – Angabe von Hand bzw. Standardannahme (Straße laut, Hof ruhig).
 */
export type NoiseSource = 'map' | 'partial' | 'manual' | 'default';
/** Stand der Lärmkarte nach dem Wissen der App (geladene Umweltdaten): wie NoiseMapStatus.state; null = noch nicht geladen */
export type NoiseMapState = 'map' | 'partial' | 'unavailable';

/**
 * Herkunft des Lärms für die Anzeige. `served`: Meldung des Servers zum aktuellen Ergebnis (maßgeblich, er fragt die Lärmkarte
 * bei jeder Berechnung selbst ab). Sonst nach dem Wissen der App: `mapState` = Stand der Karte in den geladenen Umweltdaten,
 * null = noch nicht geladen → 'pending' (die Karte wird beim Berechnen abgefragt; nur ohne Antwort gilt der Rückfall).
 */
export function noiseSourceOf(served: NoiseSource | null | undefined, mapState: NoiseMapState | null, manual: boolean): NoiseSource | 'pending' {
  if (served) return served;
  if (mapState === null) return 'pending';
  if (mapState === 'map' || mapState === 'partial') return mapState;
  return manual ? 'manual' : 'default';
}

/** Der Handschalter „Straßenlärm“ ist nur der Rückfall: sichtbar, wenn die Lärmkarte nicht oder nur teilweise abrufbar war */
export function noiseFallbackActive(source: NoiseSource | 'pending'): boolean {
  return source === 'manual' || source === 'default' || source === 'partial';
}

type NoiseEnv = {
  blocks: { sideNoise?: Partial<Record<string, { levelDbA?: number; lpb?: string; class?: string } | undefined>> }[];
  noise?: { state: NoiseMapState };
};

/**
 * Stand der Lärmkarte in geladenen Umweltdaten (wie noiseMapState des Servers): der Stand des Anbieters, ohne ihn (ältere Daten)
 * 'map' mit Lärmwerten; ohne Umweltdaten (Dienst abgeschaltet, Zeitgrenze, Fehler) 'unavailable'.
 */
export function noiseMapStateOf(env: NoiseEnv | null | undefined): NoiseMapState {
  if (!env) return 'unavailable';
  if (env.noise) return env.noise.state;
  return hasNoiseValues(env) ? 'map' : 'unavailable';
}

/**
 * Was die Lärmkarte für die Straße sagt, für die Zeile „Straßenlärm“: 'values' = kartierte Pegel an mindestens einer Fassade;
 * 'below' = nichts kartiert, Standort im kartierten Ballungsraum („unter 55 dB laut Lärmkarte“); 'unmapped' = nichts kartiert
 * außerhalb der Ballungsräume bzw. Lage unbekannt (laut Karte unter 55 dB – dort sind nur Hauptverkehrsstraßen erfasst).
 * Ohne Angaben des Servers zur Kartierung (ältere Daten) 'values'.
 */
export function noiseMapFinding(m: { coverage: string; facades: number; belowThreshold: number } | null | undefined): 'values' | 'below' | 'unmapped' {
  if (!m || m.facades <= 0 || m.belowThreshold < m.facades) return 'values';
  return m.coverage === 'agglomeration' ? 'below' : 'unmapped';
}

/** Haben die geladenen Umweltdaten Lärmwerte (wie environmentHasNoise des Servers)? */
export function hasNoiseValues(env: { blocks: { sideNoise?: Partial<Record<string, { levelDbA?: number; lpb?: string; class?: string } | undefined>> }[] } | null | undefined): boolean {
  return !!env?.blocks.some((b) => Object.values(b.sideNoise ?? {}).some((v) => !!v && (v.levelDbA !== undefined || v.lpb !== undefined || v.class !== undefined)));
}
