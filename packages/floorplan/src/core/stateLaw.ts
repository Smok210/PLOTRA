/**
 * Landesrecht als Daten (Nutzerentscheidung 17.11.2026): Kurzprofil eines Landes aus state-profiles.json für alle
 * Stellen, die keine ProfileView haben (Grundstück, Massenstudie, Export) oder Fundstellen in Meldungen nennen.
 *
 *  - Ein Land ohne eigenen Block rechnet nach der Musterbauordnung (`FALLBACK_STATE`); `fallback` sagt das.
 *  - Fundstellen-Kurztexte (`texts`) stehen im Profilfeld `lawTexts`: Vorgabe im Abschnitt `common`, je Land
 *    überschrieben. Zahlen (Abstandsfläche, Fahrgasse, Spielplatz, Stellplätze) kommen aus denselben Einträgen, die
 *    auch die Regelprüfung liest – nirgends im Code steht ein Wert je Land.
 *  - Ein weiteres Land ist ein weiterer Block in der Datei (docs/landesprofil-anlegen.md), keine Codeänderung.
 */
import { FALLBACK_STATE, type StateId, type StateProfilesFile } from '@/model';
import bundledProfiles from '@/data/state-profiles.json';

/** Fundstellen-Kurztexte eines Profils (Feld `lawTexts`); fehlende Texte sind leer. */
export interface LawTexts {
  /** Kurzname des Gesetzes: „SächsBO“, „BayBO“, „MBO“ */
  shortName: string;
  name_de: string;
  jurisdiction_de: string;
  /** Muster (RegExp-Quelle), an dem Fundstellen dieses Profils erkannt werden (Export älterer Ergebnisse) */
  refPattern: string;
  setbackDepth: string;
  setbackStreetCentre: string;
  setbackBoundaryWall: string;
  deviation: string;
  escapeDistance: string;
  playground: string;
  secondStair: string;
  safetyStairwell: string;
  innerCornerFirewall: string;
  /** nur wo die 15-m-Grenze auch für offene Gänge gilt */
  openWalkwayDeadEnd: string;
  /** Hinweis zur Richtzahl-Spanne der Stellplätze (nur Länder mit Spanne) */
  parkingRangeNote: string;
}

export interface StateLaw {
  /** angefragtes Kürzel */
  requested: string;
  /** Profil, nach dem gerechnet wird (= requested, wenn das Land einen eigenen Block hat) */
  profile: StateId;
  /** true: kein eigenes Profil – gerechnet wird nach der Musterbauordnung */
  fallback: boolean;
  texts: LawTexts;
  /** Abstandsfläche: T = max(factor · H, minM) */
  /** depthByGK: feste Tiefe je Gebäudeklasse statt factor · H (MV § 6 Abs. 5 LBauO M-V) */
  setback: { factor: number; minM: number; depthByGK?: { GK3: number; GK4: number; GK5: number } };
  /** Kinderspielplatz kraft Gesetzes (sonst nur über Gemeindesatzung) */
  playgroundStatutory: boolean;
  /** Fahrgasse bei Senkrechtaufstellung und 2,50 m Stellplatzbreite (m) */
  aisle90M: number;
  /** 15-m-Grenze für Stichwege zum Sicherheitstreppenraum auf offenen Gängen (m); null = gilt dort nicht */
  openWalkwayDeadEndM: number | null;
  /** Stellplätze: Pflicht kraft Gesetzes, sonst nur über Satzung; Planungsannahme je Wohnung, wo das Recht keine Zahl nennt */
  parking: { statutory: boolean; assumedCarPerUnit: number | null; assumption_de: string; ref: string; url: string };
}

type Block = Record<string, { value?: unknown; ref?: unknown; url?: unknown } | undefined>;
type File = Record<string, Block | undefined>;

const isRecord = (v: unknown): v is Record<string, unknown> => v !== null && typeof v === 'object' && !Array.isArray(v);
const rec = (v: unknown): Record<string, unknown> => (isRecord(v) ? v : {});
const str = (v: unknown): string => (typeof v === 'string' ? v : '');
const num = (v: unknown, fallback: number): number => (typeof v === 'number' && Number.isFinite(v) ? v : fallback);

/** Profile der Datei in Dateireihenfolge (alle Blöcke außer `common`). */
export function stateProfileIds(sp: StateProfilesFile = bundledProfiles as unknown as StateProfilesFile): StateId[] {
  return Object.keys(sp).filter((k) => k !== 'common' && isRecord((sp as unknown as File)[k])) as StateId[];
}

/** Hat das Land einen eigenen Block? */
export function hasStateProfile(state: string, sp: StateProfilesFile = bundledProfiles as unknown as StateProfilesFile): boolean {
  return state !== 'common' && isRecord((sp as unknown as File)[state]);
}

/** Profil, nach dem ein Land rechnet: der eigene Block, sonst die Musterbauordnung. */
export function profileIdFor(state: string, sp: StateProfilesFile = bundledProfiles as unknown as StateProfilesFile): StateId {
  return hasStateProfile(state, sp) ? (state as StateId) : FALLBACK_STATE;
}

/** Eintrag eines Profils; ein Landesblock darf einen Eintrag aus `common` ersetzen. */
function entryOf(f: File, profile: string, key: string): { value?: unknown; ref?: unknown; url?: unknown } | undefined {
  return f[profile]?.[key] ?? f['common']?.[key];
}

const CACHE = new Map<string, StateLaw>();

/** Kurzprofil des Landesrechts aus den Profildaten (ohne Angabe: die ausgelieferte state-profiles.json). */
/** feste Tiefen je Gebäudeklasse aus dem Profil ({GK1..GK5} oder {GK3, GK4, GK5}); GK 1–3 zusammengefasst (höchster Wert) */
function depthByGKOf(v: unknown): { depthByGK?: { GK3: number; GK4: number; GK5: number } } {
  if (!v || typeof v !== 'object') return {};
  const o = v as Record<string, unknown>;
  const n = (k: string): number | undefined => (typeof o[k] === 'number' ? (o[k] as number) : undefined);
  const g3 = Math.max(...['GK1', 'GK2', 'GK3'].map((k) => n(k) ?? 0));
  const g4 = n('GK4'), g5 = n('GK5');
  return g3 > 0 && g4 !== undefined && g5 !== undefined ? { depthByGK: { GK3: g3, GK4: g4, GK5: g5 } } : {};
}

export function stateLaw(state: string, sp?: StateProfilesFile): StateLaw {
  if (!sp) {
    const hit = CACHE.get(state);
    if (hit) return hit;
  }
  const f = (sp ?? bundledProfiles) as unknown as File;
  const profile = profileIdFor(state, f as unknown as StateProfilesFile);
  const t = { ...rec(f['common']?.['lawTexts']?.value), ...rec(f[profile]?.['lawTexts']?.value) };
  const texts: LawTexts = {
    shortName: str(t['shortName']) || profile, name_de: str(t['name_de']), jurisdiction_de: str(t['jurisdiction_de']), refPattern: str(t['refPattern']),
    setbackDepth: str(t['setbackDepth']), setbackStreetCentre: str(t['setbackStreetCentre']), setbackBoundaryWall: str(t['setbackBoundaryWall']),
    deviation: str(t['deviation']), escapeDistance: str(t['escapeDistance']), playground: str(t['playground']),
    secondStair: str(t['secondStair']), safetyStairwell: str(t['safetyStairwell']), innerCornerFirewall: str(t['innerCornerFirewall']),
    openWalkwayDeadEnd: str(t['openWalkwayDeadEnd']), parkingRangeNote: str(t['parkingRangeNote']),
  };
  const setback = { ...rec(entryOf(f, profile, 'setbackBase')?.value), ...rec(f[profile]?.['setback']?.value) };
  const aisle = rec(rec(f[profile]?.['parkingFahrgassen']?.value)['deg90']);
  const parkingEntry = f[profile]?.['parking'];
  const parking = rec(parkingEntry?.value);
  const corridor = rec(entryOf(f, profile, 'notwendigerFlur')?.value);
  const law: StateLaw = {
    requested: state, profile, fallback: profile !== state, texts,
    setback: { factor: num(setback['factor'], 0.4), minM: num(setback['min'], 3), ...depthByGKOf(setback['depthByGK']) },
    playgroundStatutory: rec(f[profile]?.['playground']?.value)['statutory'] === true,
    aisle90M: num(aisle['w2.50'], 6),
    openWalkwayDeadEndM: f[profile]?.['openWalkwayDeadEnd15mApplies']?.value === true ? num(corridor['deadEndToSafetyStairMax'], 15) : null,
    parking: {
      statutory: parking['statutory'] === true,
      assumedCarPerUnit: typeof parking['assumedCarPerUnit'] === 'number' ? parking['assumedCarPerUnit'] : null,
      assumption_de: str(parking['assumption_de']), ref: str(parkingEntry?.ref), url: str(parkingEntry?.url),
    },
  };
  if (!sp) CACHE.set(state, law);
  return law;
}
