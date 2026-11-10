/**
 * Referenzdaten des Realismus-Benchmarks (AP-10): `research/derived/priors.json` und `access-priors.json`
 * (Swiss Dwellings v3.0.0, Archilyse AG, CC BY 4.0, doi:10.5281/zenodo.7788422; abgeleitet in AP-2).
 *
 * Nur test-seitig: Die Dateien werden direkt aus `research/derived/` gelesen, nicht über `copy-data` (das kommt mit
 * AP-3). Interne MSD-Artefakte (`research/derived/internal/`, CC BY-SA 4.0) werden hier bewusst nicht gelesen.
 * Die Typen beschreiben nur die benutzten Felder (vollständig in RFC 010 §8).
 */
import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import type { Quantiles } from './stats';
import type { PriorsForScaling } from './deScaling';

export const DERIVED_DIR = fileURLToPath(new URL('../../../research/derived/', import.meta.url));
export const PRIORS_PATH = `${DERIVED_DIR}priors.json`;
export const ACCESS_PRIORS_PATH = `${DERIVED_DIR}access-priors.json`;
export const MANIFEST_PATH = `${DERIVED_DIR}manifest.json`;

export type ZiKey = '1' | '2' | '3' | '4' | '5';
export const ZI_KEYS: readonly ZiKey[] = ['1', '2', '3', '4', '5'];

export interface RoomCell {
  n: number;
  sites: number;
  presence: number;
  areaM2: Quantiles;
  aspect: Quantiles;
  widthM: Quantiles;
  share?: Quantiles;
}

/** Häufigkeitsverteilung mit P1 je Kategorie (bkgh-priors/2): seltene Kategorien als „andere“, fehlende = unterdrückt. */
export interface Categorical<K extends string = string> {
  n: number;
  sites: number;
  shares: Partial<Record<K | 'andere', number>>;
  otherOf?: K[];
}

export interface UnitCell {
  n: number;
  netM2: Quantiles;
  circShare: Quantiles;
  freisitzM2?: Quantiles;
  kitchenLiving: Categorical<'open' | 'door' | 'none'> | null;
}

/**
 * Schachtnähe (R4). Anteile ohne Zusatz zählen über ALLE Räume des Typs (ohne Schacht ≥ Mindestgröße im Geschoss =
 * nicht am Schacht); `…GivenShaft` nur Räume auf Geschossen mit passendem Schacht. `distM` ist bedingt.
 */
export interface WetCell {
  n: number;
  nGivenShaft: number;
  atShaftShare: number;
  atShaftShareGivenShaft: number;
  atShaftThresholdM: number;
  withShaftShare: number;
  beyondFarShare: number;
  baseRateShare: number;
  baseRateShareGivenShaft: number;
  shaftMinAreaM2: number;
  distM: Quantiles;
  roomPolygon: {
    atShaftShare: number;
    atShaftShareGivenShaft: number;
    atShaftShareAllShafts: number;
    baseRateShareAllShafts: number;
    distM: Quantiles;
  };
  types: string[];
}

export interface PriorsFile extends PriorsForScaling {
  schema: string;
  source: string;
  licence: string;
  attribution_de: string;
  rooms: Record<string, Partial<Record<ZiKey, RoomCell>>>;
  /** Nachträume ohne die 14-m²-Schwelle der Typ-Abbildung: main = Hauptschlafraum, other = übrige */
  nightRooms?: Partial<Record<ZiKey, { main?: RoomCell; other?: RoomCell }>>;
  units: Record<ZiKey, UnitCell>;
  wet: Record<'BAD' | 'WC' | 'KUECHE', WetCell>;
  counts: { apartments: number; sites: number };
}

export interface CanonicalGraph {
  nodes: { id: string; type: string; members?: string[] }[];
  edges: { a: string; b: string; kind: string }[];
}

export interface PatternEntry {
  wlHash: string;
  canonical: CanonicalGraph;
  share: number;
  n: number;
  sites: number;
  dePassShare: number;
}

export interface AccessPriorsFile {
  schema: string;
  source: string;
  licence: string;
  attribution_de: string;
  patterns: Record<ZiKey, PatternEntry[]>;
  coverage: Record<ZiKey, { n: number; inPatternsShare: number; distinctHashes: number }>;
  unitPassRates: Record<ZiKey, Record<string, number>>;
}

export interface ReferenceSet {
  priors: PriorsFile;
  access: AccessPriorsFile;
  /** SHA-256 der gelesenen Dateien (Herkunft im Bericht) */
  sha256: { priors: string; accessPriors: string };
}

export const referenceAvailable = (): boolean => existsSync(PRIORS_PATH) && existsSync(ACCESS_PRIORS_PATH);

function readJson<T>(path: string): { data: T; sha256: string } {
  const buf = readFileSync(path);
  return { data: JSON.parse(buf.toString('utf8')) as T, sha256: createHash('sha256').update(buf).digest('hex') };
}

/** Lädt beide Artefakte und prüft Schema, Quelle und Lizenz (nur SD v3 / CC BY 4.0 als Referenz). */
export function loadReference(): ReferenceSet {
  const p = readJson<PriorsFile>(PRIORS_PATH);
  const a = readJson<AccessPriorsFile>(ACCESS_PRIORS_PATH);
  if (p.data.schema !== 'bkgh-priors/2') throw new Error(`priors.json: unerwartetes Schema ${p.data.schema}`);
  if (a.data.schema !== 'bkgh-access-priors/2') throw new Error(`access-priors.json: unerwartetes Schema ${a.data.schema}`);
  for (const [name, f] of [['priors.json', p.data], ['access-priors.json', a.data]] as const) {
    if (f.source !== 'SDv3' || f.licence !== 'CC-BY-4.0') throw new Error(`${name}: Referenz muss SD v3 / CC BY 4.0 sein (gefunden ${f.source} / ${f.licence})`);
  }
  return { priors: p.data, access: a.data, sha256: { priors: p.sha256, accessPriors: a.sha256 } };
}
