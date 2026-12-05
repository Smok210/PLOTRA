// Umweltdaten je Gebäude (Dok. 49, Paket U4): Lärm und Besonnung je Fassadenseite eines Blocks, Standortgefahren und
// Quellen aus dem Umweltdienst des Servers (POST /compute/environment, Vertrag apps/api/src/lib/environment/types.ts).
// Eigene Korrekturen je Seite liegen am Gebäude (detailing.blocks[i].sideNoise / sideSun, Herkunft „manuell“) und haben
// beim Server Vorrang (applyEnvironment); sie gehören deshalb zur Signatur der Grundrisse (detailedPlans.buildingSignature).
// Alle Werte sind abgeleitet: orientierend, ersetzen kein Schall-, Besonnungs- oder Hochwassergutachten.
import { t } from '../i18n/index.svelte';
import { formatNumber } from '../util/math';
import { rotationToRad } from '../util/geo';
import type { BuildingObject, Point2 } from '../types';
import type { StreetNoise } from '../api/endpoints';

import { PAL } from '../palette.gen';
export type FacadeSide = 'right' | 'left' | 'start' | 'end';
export const FACADE_SIDES: readonly FacadeSide[] = ['left', 'right', 'start', 'end'];
export type NoiseClass = StreetNoise;
export type Lpb = 'I' | 'II' | 'III' | 'IV' | 'V' | 'VI' | 'VII';

export interface SideNoise {
  levelDbA?: number;
  /** Lnight der Lärmkarte (Umweltdienst) */
  levelNightDbA?: number;
  lpb?: Lpb;
  class?: NoiseClass;
  source_de?: string;
  detail?: Record<string, unknown>;
}
export interface SideSun {
  hours21Mar?: number;
  hours17Jan?: number;
  vscPct?: number;
  source_de?: string;
  detail?: Record<string, unknown>;
}
export interface SiteHazards {
  floodHQ100?: boolean;
  floodHQextrem?: boolean;
  floodDepthM?: number;
  heavyRainDepthM?: number;
  radon?: { potential?: number; precautionArea?: boolean };
  seveso?: { distanceM: number; guidanceDistanceM?: number };
  sources_de?: string[];
}
export interface EnvSource {
  id: string;
  name_de: string;
  attribution: string;
  ok: boolean;
  reason_de?: string;
}
export interface BlockEnvironment {
  blockIndex: number;
  sideNoise?: Partial<Record<FacadeSide, SideNoise>>;
  sideSun?: Partial<Record<FacadeSide, SideSun>>;
}
/** Stand der Lärmkarte für ein Gebäude (Server: environment/types.ts NoiseMapStatus) */
export interface NoiseMapStatus {
  /** 'map' alle Außenfassaden beantwortet, 'partial' nur ein Teil, 'unavailable' Karte nicht abrufbar (Rückfall auf die Annahme) */
  state: 'map' | 'partial' | 'unavailable';
  /** Standort in einem kartierten Ballungsraum, außerhalb (nur Hauptlärmquellen erfasst) oder nicht abfragbar */
  coverage: 'agglomeration' | 'major-sources' | 'unknown';
  agglomeration?: string;
  facades: number;
  answered: number;
  /** Außenfassaden ohne Kartierung: dort gilt „unter der Kartierungsschwelle“ (Lden < 55 dB, Lnight < 50 dB) */
  belowThreshold: number;
}
export interface SiteEnvironment {
  revision: number;
  blocks: BlockEnvironment[];
  noise?: NoiseMapStatus;
  hazards?: SiteHazards;
  sources: EnvSource[];
  notes_de: string[];
}
/** Antwort des Servers */
export interface EnvironmentResponse {
  enabled: boolean;
  environment: SiteEnvironment | null;
  timedOut: boolean;
}

/** Herkunft einer eigenen Korrektur (wie der Server-Test sie erwartet) */
export const OVERRIDE_SOURCE = 'manuell';

// ------------------------------------------------------------------------------------------------
// Lärm: Klasse wie der Generator (packages/floorplan rules/environment.ts noiseClassOfLevel: dB(A) vor LPB vor Klasse)
// ------------------------------------------------------------------------------------------------

export const NOISE_CLASSES: readonly NoiseClass[] = ['quiet', 'moderate', 'loud', 'very_loud'];

/** Lärmpegelbereich eines maßgeblichen Außenlärmpegels, DIN 4109-1:2018 Tabelle 7 */
export function lpbOfDbA(db: number): Lpb {
  if (db <= 55) return 'I';
  if (db <= 60) return 'II';
  if (db <= 65) return 'III';
  if (db <= 70) return 'IV';
  if (db <= 75) return 'V';
  if (db <= 80) return 'VI';
  return 'VII';
}
const LPB_CLASS: Record<Lpb, NoiseClass> = { I: 'quiet', II: 'quiet', III: 'moderate', IV: 'loud', V: 'very_loud', VI: 'very_loud', VII: 'very_loud' };

export function noiseClassOf(v: SideNoise | null | undefined): NoiseClass | null {
  if (!v) return null;
  if (typeof v.levelDbA === 'number' && Number.isFinite(v.levelDbA)) return LPB_CLASS[lpbOfDbA(v.levelDbA)];
  if (v.lpb && v.lpb in LPB_CLASS) return LPB_CLASS[v.lpb];
  if (v.class && NOISE_CLASSES.includes(v.class)) return v.class;
  return null;
}

/**
 * Bereich des maßgeblichen Außenlärmpegels La je Lärmklasse in dB(A) (aus lpbOfDbA und LPB_CLASS: I–II ruhig, III mäßig, IV laut,
 * V–VII sehr laut) – für die Legende
 */
export const NOISE_CLASS_RANGE: Readonly<Record<NoiseClass, string>> = { quiet: '≤ 60 dB(A)', moderate: '> 60–65 dB(A)', loud: '> 65–70 dB(A)', very_loud: '> 70 dB(A)' };

/** Farbsaum je Lärmklasse (Datenfarben 02.12.2026): Salbei ruhig → Flieder → Lila → dunkles Violett; je lauter, desto dunkler (vorher waren laut/sehr laut vertauscht) */
export const NOISE_COLORS: Readonly<Record<NoiseClass, string>> = { quiet: PAL.noise1, moderate: PAL.noise2, loud: PAL.noise3, very_loud: PAL.noise4 };

export function noiseClassLabel(c: NoiseClass): string {
  return c === 'quiet' ? t('quiet') : c === 'moderate' ? t('moderate') : c === 'loud' ? t('loud') : t('very loud');
}

/** Kurztext eines Lärmwerts: „68 dB(A) · LPB IV“ bzw. Klasse */
export function noiseText(v: SideNoise | null | undefined): string {
  if (!v) return '–';
  const parts: string[] = [];
  if (typeof v.levelDbA === 'number') parts.push(`${formatNumber(v.levelDbA, 0)} dB(A)`);
  const lpb = v.lpb ?? (typeof v.levelDbA === 'number' ? lpbOfDbA(v.levelDbA) : undefined);
  if (lpb) parts.push(t('NLR {lpb}', { lpb }));
  const c = noiseClassOf(v);
  // Kartenwert ohne Kartierung (Server belowThresholdNoise): unter der Kartierungsschwelle, kein Pegel
  if (!parts.length && v.detail?.['unmapped'] === true) parts.push('< 55 dB');
  if (c && (!parts.length || v.detail?.['unmapped'] === true)) parts.push(noiseClassLabel(c));
  return parts.join(' · ') || '–';
}

// ------------------------------------------------------------------------------------------------
// Besonnung (DIN EN 17037: 1,5 h gering, 3 h mittel, 4 h hoch am 21.3.)
// ------------------------------------------------------------------------------------------------

export type SunBand = 'none' | 'low' | 'medium' | 'high';
/** Grenzen der Besonnungsstufen in Stunden am 21.3. (DIN EN 17037): gering, mittel, hoch – auch für die Legende */
export const SUN_BAND_LIMITS = [1.5, 3, 4] as const;
export const SUN_BANDS: readonly SunBand[] = ['none', 'low', 'medium', 'high'];
export function sunBandOf(h: number): SunBand {
  if (h < SUN_BAND_LIMITS[0]) return 'none';
  if (h < SUN_BAND_LIMITS[1]) return 'low';
  if (h < SUN_BAND_LIMITS[2]) return 'medium';
  return 'high';
}
/** Datenfarben 02.12.2026: Schatten Lila (kühl, dunkel) → Orange → Gelborange → Hellgelb (volle Sonne); Helligkeit steigt mit den Stunden */
export const SUN_COLORS: Readonly<Record<SunBand, string>> = { none: PAL.sun1, low: PAL.sun3, medium: PAL.sun4, high: PAL.sun5 };
export const sunColor = (h: number) => SUN_COLORS[sunBandOf(h)];

export function sunText(v: SideSun | null | undefined): string {
  if (!v || typeof v.hours21Mar !== 'number') return '–';
  const parts = [t('{h} h on 21 Mar', { h: formatNumber(v.hours21Mar, 1) })];
  if (typeof v.hours17Jan === 'number') parts.push(t('{h} h on 17 Jan', { h: formatNumber(v.hours17Jan, 1) }));
  if (typeof v.vscPct === 'number') parts.push(`VSC\u00a0${formatNumber(v.vscPct, 0)}\u00a0%`);
  return parts.join(' · ');
}

/** Auswahl für die Korrektur der Sonnenstunden am 21.3. */
export const SUN_OVERRIDE_HOURS: readonly number[] = [0, 1, 1.5, 2, 3, 4, 5, 6, 8, 10];

// ------------------------------------------------------------------------------------------------
// Wirksame Werte: eigene Korrektur am Gebäude vor Wert des Dienstes
// ------------------------------------------------------------------------------------------------

export type EnvKind = 'sideNoise' | 'sideSun';
export type Origin = 'override' | 'computed' | 'none';

type BlockData = { sideNoise?: Partial<Record<FacadeSide, SideNoise>>; sideSun?: Partial<Record<FacadeSide, SideSun>> };

function blockData(b: BuildingObject, i: number): BlockData | undefined {
  return b.detailing.type === 'detailed' ? (b.detailing.blocks[i] as unknown as BlockData | undefined) : undefined;
}

/** eigene Angabe am Gebäude für eine Seite (null ohne) */
export function overrideOf<K extends EnvKind>(b: BuildingObject, blockIndex: number, kind: K, side: FacadeSide): NonNullable<BlockData[K]>[FacadeSide] | null {
  const v = blockData(b, blockIndex)?.[kind]?.[side];
  return v && typeof v === 'object' ? (v as NonNullable<BlockData[K]>[FacadeSide]) : null;
}

export function effective(b: BuildingObject, env: SiteEnvironment | null | undefined, blockIndex: number, kind: 'sideNoise', side: FacadeSide): { value: SideNoise | null; origin: Origin };
export function effective(b: BuildingObject, env: SiteEnvironment | null | undefined, blockIndex: number, kind: 'sideSun', side: FacadeSide): { value: SideSun | null; origin: Origin };
export function effective(b: BuildingObject, env: SiteEnvironment | null | undefined, blockIndex: number, kind: EnvKind, side: FacadeSide): { value: SideNoise | SideSun | null; origin: Origin } {
  const own = overrideOf(b, blockIndex, kind, side);
  if (own) return { value: own, origin: 'override' };
  const v = env?.blocks.find((x) => x.blockIndex === blockIndex)?.[kind]?.[side];
  return v ? { value: v, origin: 'computed' } : { value: null, origin: 'none' };
}

/**
 * Gebäude mit gesetzter (value) bzw. entfernter (null) Korrektur einer Seite; Original bleibt unverändert. Eine Korrektur
 * enthält nur das gewählte Feld und die Herkunft „manuell“ (Lärm: Klasse; Besonnung: Stunden am 21.3.).
 */
export function withOverride(b: BuildingObject, blockIndex: number, kind: 'sideNoise', side: FacadeSide, value: NoiseClass | null): BuildingObject;
export function withOverride(b: BuildingObject, blockIndex: number, kind: 'sideSun', side: FacadeSide, value: number | null): BuildingObject;
export function withOverride(b: BuildingObject, blockIndex: number, kind: EnvKind, side: FacadeSide, value: NoiseClass | number | null): BuildingObject {
  if (b.detailing.type !== 'detailed' || !b.detailing.blocks[blockIndex]) return b;
  const blocks = b.detailing.blocks.map((bl, i) => {
    if (i !== blockIndex) return bl;
    const cur = { ...((bl as unknown as BlockData)[kind] ?? {}) } as Record<string, unknown>;
    if (value === null) delete cur[side];
    else cur[side] = kind === 'sideNoise' ? { class: value, source_de: OVERRIDE_SOURCE } : { hours21Mar: value, source_de: OVERRIDE_SOURCE };
    const next = { ...bl } as Record<string, unknown>;
    if (Object.keys(cur).length) next[kind] = cur;
    else delete next[kind];
    return next as unknown as typeof bl;
  });
  return { ...b, detailing: { ...b.detailing, blocks } };
}

/** Anzahl eigener Korrekturen am Gebäude */
export function overrideCount(b: BuildingObject): number {
  if (b.detailing.type !== 'detailed') return 0;
  let n = 0;
  for (const bl of b.detailing.blocks as unknown as BlockData[]) n += Object.keys(bl.sideNoise ?? {}).length + Object.keys(bl.sideSun ?? {}).length;
  return n;
}

/** Gebäude ohne eigene Korrekturen (alle Blöcke und Seiten, auch nicht angezeigte Stirnseiten an Nachbarblöcken) */
export function clearOverrides(b: BuildingObject): BuildingObject {
  if (b.detailing.type !== 'detailed' || !overrideCount(b)) return b;
  const blocks = b.detailing.blocks.map((bl) => {
    const d = bl as unknown as BlockData;
    if (!d.sideNoise && !d.sideSun) return bl;
    const next = { ...bl } as Record<string, unknown>;
    delete next['sideNoise'];
    delete next['sideSun'];
    return next as unknown as typeof bl;
  });
  return { ...b, detailing: { ...b.detailing, blocks } };
}

const SWAP_SIDE: Record<FacadeSide, FacadeSide> = { left: 'right', right: 'left', start: 'end', end: 'start' };

/**
 * Lage eines neuen Blocks gegenüber einem alten (gebäude-lokal): gleicher Lauf (forward), umgekehrter Lauf (reversed) oder
 * keine Übereinstimmung. Maßgeblich sind Anfangs- und Endpunkt der Mittellinie; jeder darf höchstens 3 m bzw. ein Viertel der
 * Blocklänge abweichen.
 */
function blockMatch(prev: Point2[], next: Point2[]): { reversed: boolean; err: number } | null {
  if (prev.length < 2 || next.length < 2) return null;
  const p0 = prev[0]!, p1 = prev[prev.length - 1]!, n0 = next[0]!, n1 = next[next.length - 1]!;
  const tol = Math.max(3, Math.hypot(p1.x - p0.x, p1.y - p0.y) / 4);
  const d = (a: Point2, c: Point2) => Math.hypot(a.x - c.x, a.y - c.y);
  const fw = Math.max(d(p0, n0), d(p1, n1));
  const rv = Math.max(d(p0, n1), d(p1, n0));
  if (fw <= tol && fw <= rv) return { reversed: false, err: fw };
  if (rv <= tol) return { reversed: true, err: rv };
  return null;
}

/**
 * Korrekturen nach einer Neuberechnung des Baukörpers übernehmen (die Engine baut die Blöcke neu und kann Reihenfolge und
 * Laufrichtung ändern): Jeder neue Block übernimmt die Korrekturen des alten Blocks an gleicher Lage (Anfangs- und
 * Endpunkt der Mittellinie, siehe blockMatch); bei umgekehrtem Lauf tauschen links/rechts und Anfang/Ende. Ohne passenden
 * alten Block entfallen die Korrekturen, damit sie nie an einem falschen Abschnitt landen. Eine Angabe des neuen
 * Gebäudes bleibt.
 */
export function carryOverrides(prev: BuildingObject, next: BuildingObject): BuildingObject {
  if (prev.detailing.type !== 'detailed' || next.detailing.type !== 'detailed' || !overrideCount(prev)) return next;
  const old = prev.detailing.blocks as unknown as (BlockData & { centerline: Point2[] })[];
  const taken = new Set<number>();
  let changed = false;
  const blocks = next.detailing.blocks.map((bl) => {
    let i = -1;
    let reversed = false;
    let err = Infinity;
    for (let k = 0; k < old.length; k++) {
      const o = old[k]!;
      if (taken.has(k) || (!o.sideNoise && !o.sideSun)) continue;
      const m = blockMatch(o.centerline, bl.centerline);
      if (m && m.err < err) (i = k), (reversed = m.reversed), (err = m.err);
    }
    if (i < 0) return bl;
    taken.add(i);
    changed = true;
    const o = old[i]!;
    const n = bl as unknown as BlockData;
    const map = <V>(r: Partial<Record<FacadeSide, V>> | undefined) =>
      r && reversed ? (Object.fromEntries(Object.entries(r).map(([k, v]) => [SWAP_SIDE[k as FacadeSide] ?? k, v])) as Partial<Record<FacadeSide, V>>) : r;
    const on = map(o.sideNoise);
    const os = map(o.sideSun);
    return {
      ...bl,
      ...(on || n.sideNoise ? { sideNoise: { ...(on ?? {}), ...(n.sideNoise ?? {}) } } : {}),
      ...(os || n.sideSun ? { sideSun: { ...(os ?? {}), ...(n.sideSun ?? {}) } } : {})
    };
  });
  return changed ? { ...next, detailing: { ...next.detailing, blocks } } : next;
}

// ------------------------------------------------------------------------------------------------
// Geometrie der Fassadenseiten (gebäude-lokal, wie apps/api/src/lib/environment/geometry.ts ohne Transformation)
// ------------------------------------------------------------------------------------------------

export interface FacadeEdge {
  blockIndex: number;
  side: FacadeSide;
  seg: number;
  a: Point2;
  b: Point2;
  /** Einheitsnormale nach außen (gebäude-lokal) */
  outward: Point2;
  /** Stirnseite an einem Nachbarblock (Brandwand, keine Fassade) */
  party: boolean;
  /** Längsseiten: Punkte der Mittellinie zu a und b (für die Gehrung an Knicken) */
  ca?: Point2;
  cb?: Point2;
}

const sub = (p: Point2, q: Point2): Point2 => ({ x: p.x - q.x, y: p.y - q.y });
const add = (p: Point2, q: Point2): Point2 => ({ x: p.x + q.x, y: p.y + q.y });
const mul = (p: Point2, k: number): Point2 => ({ x: p.x * k, y: p.y * k });
const unit = (p: Point2): Point2 => {
  const l = Math.hypot(p.x, p.y) || 1;
  return { x: p.x / l, y: p.y / l };
};
const leftOf = (d: Point2): Point2 => ({ x: -d.y, y: d.x });

export function facadeEdges(b: BuildingObject): FacadeEdge[] {
  if (b.detailing.type !== 'detailed') return [];
  const blocks = b.detailing.blocks;
  const fpW = (b.footprint as { width?: number }).width;
  const ends = blocks.map((bl) => (bl.centerline.length >= 2 ? [bl.centerline[0], bl.centerline[bl.centerline.length - 1]] : []));
  const isParty = (bi: number, p: Point2) => ends.some((e, j) => j !== bi && e.some((q) => Math.hypot(q.x - p.x, q.y - p.y) < 0.5));
  const out: FacadeEdge[] = [];
  blocks.forEach((bl, blockIndex) => {
    const cl = bl.centerline;
    if (cl.length < 2) return;
    const wOf = (i: number) => bl.widths?.[i] ?? bl.widths?.[0] ?? fpW ?? 12;
    for (let i = 0; i + 1 < cl.length; i++) {
      const d = unit(sub(cl[i + 1], cl[i]));
      const n = leftOf(d);
      const h = wOf(i) / 2;
      out.push({ blockIndex, side: 'left', seg: i, a: add(cl[i], mul(n, h)), b: add(cl[i + 1], mul(n, h)), outward: n, party: false, ca: cl[i], cb: cl[i + 1] });
      out.push({ blockIndex, side: 'right', seg: i, a: add(cl[i], mul(n, -h)), b: add(cl[i + 1], mul(n, -h)), outward: mul(n, -1), party: false, ca: cl[i], cb: cl[i + 1] });
    }
    const end = (p: Point2, d: Point2, w: number, side: 'start' | 'end') => {
      const n = leftOf(d);
      out.push({ blockIndex, side, seg: 0, a: add(p, mul(n, -w / 2)), b: add(p, mul(n, w / 2)), outward: side === 'end' ? d : mul(d, -1), party: isParty(blockIndex, p) });
    };
    end(cl[0], unit(sub(cl[1], cl[0])), wOf(0), 'start');
    end(cl[cl.length - 1], unit(sub(cl[cl.length - 1], cl[cl.length - 2])), wOf(cl.length - 2), 'end');
  });
  return out;
}

/** Seiten eines Blocks, die Fassaden sind (Stirnseiten an Nachbarblöcken entfallen) */
export function facadeSidesOf(edges: FacadeEdge[], blockIndex: number): FacadeSide[] {
  return FACADE_SIDES.filter((s) => edges.some((e) => e.blockIndex === blockIndex && e.side === s && !e.party));
}

const COMPASS = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'] as const;

export type Compass = (typeof COMPASS)[number];

function compassOfNormal(b: BuildingObject, n: Point2): Compass {
  const r = rotationToRad(b.transformation.rotation);
  const wx = n.x * Math.cos(r) - n.y * Math.sin(r);
  const wy = n.x * Math.sin(r) + n.y * Math.cos(r);
  const bearing = ((Math.atan2(wx, wy) * 180) / Math.PI + 360) % 360;
  return COMPASS[Math.round(bearing / 45) % 8]!;
}

/**
 * Himmelsrichtung einer Seite als Mittel der Außennormalen ihrer Abschnitte, nach Länge gewichtet (mit Drehung des
 * Gebäudes). Bei Längsseiten mit Knick ist das nur eine grobe Angabe; für die Beschriftung siehe compassesOf.
 */
export function compassOf(b: BuildingObject, edges: FacadeEdge[], blockIndex: number, side: FacadeSide): Compass | null {
  const e = edges.filter((x) => x.blockIndex === blockIndex && x.side === side);
  if (!e.length) return null;
  return compassOfNormal(b, e.reduce((s, x) => add(s, mul(x.outward, Math.hypot(x.b.x - x.a.x, x.b.y - x.a.y))), { x: 0, y: 0 }));
}

/**
 * Himmelsrichtungen der einzelnen Abschnitte (Schenkel) einer Seite in Laufrichtung, ohne Wiederholung: eine Längsseite
 * eines Eckblocks zeigt z. B. nach Süd und West („S / W“). Eine Korrektur gilt für alle Schenkel der Seite.
 */
export function compassesOf(b: BuildingObject, edges: FacadeEdge[], blockIndex: number, side: FacadeSide): Compass[] {
  const out: Compass[] = [];
  for (const e of edges.filter((x) => x.blockIndex === blockIndex && x.side === side).sort((p, q) => p.seg - q.seg)) {
    const c = compassOfNormal(b, e.outward);
    if (!out.includes(c)) out.push(c);
  }
  return out;
}

/** Anzahl der Abschnitte (Schenkel) einer Seite */
export function legCount(edges: FacadeEdge[], blockIndex: number, side: FacadeSide): number {
  return edges.filter((x) => x.blockIndex === blockIndex && x.side === side).length;
}

export function compassLabel(c: Compass | null): string {
  switch (c) {
    case 'N': return t('N');
    case 'NE': return t('NE');
    case 'E': return t('E');
    case 'SE': return t('SE');
    case 'S': return t('S');
    case 'SW': return t('SW');
    case 'W': return t('W');
    case 'NW': return t('NW');
    default: return '';
  }
}

/**
 * Beschriftung einer Seite: Himmelsrichtung(en) der Schenkel und Art („S / W · Längsseite, 2 Schenkel – die Korrektur gilt
 * für alle“); kurz (Bericht) ohne den Hinweis zur Korrektur
 */
export function sideLabel(b: BuildingObject, edges: FacadeEdge[], blockIndex: number, side: FacadeSide, short = false): string {
  // Eckblock: eine Längsseite hat mehrere Schenkel mit eigener Himmelsrichtung; eine Korrektur gilt für alle
  const legs = legCount(edges, blockIndex, side);
  const kind =
    side === 'start' || side === 'end'
      ? t('gable end')
      : legs > 1
        ? short
          ? t('long side, {n} legs', { n: legs })
          : t('long side, {n} legs – the correction applies to all', { n: legs })
        : t('long side');
  return `${compassesOf(b, edges, blockIndex, side).map(compassLabel).join(' / ')} · ${kind}`;
}

/** Herkunft eines Werts: Lärm aus den Lärmkarten, Besonnung aus einer Rechnung (Sonnenstand und Verschattung) */
export function originLabel(o: Origin, kind: 'noise' | 'sun'): string {
  return o === 'override' ? t('own correction') : o === 'computed' ? (kind === 'noise' ? t('from noise maps') : t('calculated')) : t('standard assumption');
}

export interface EnvReportRow {
  blockIndex: number;
  side: FacadeSide;
  label: string;
  noise: string;
  noiseOrigin: Origin;
  noiseColor: string | null;
  sun: string;
  sunOrigin: Origin;
  sunColor: string | null;
}

/** Fassadenwerte aller Abschnitte eines Gebäudes für den Bericht (wirksame Werte: Korrektur vor Dienst) */
export function environmentReportRows(b: BuildingObject, env: SiteEnvironment | null | undefined): EnvReportRow[] {
  const edges = facadeEdges(b);
  const n = b.detailing.type === 'detailed' ? b.detailing.blocks.length : 0;
  const out: EnvReportRow[] = [];
  for (let i = 0; i < n; i++)
    for (const side of facadeSidesOf(edges, i)) {
      const no = effective(b, env, i, 'sideNoise', side);
      const su = effective(b, env, i, 'sideSun', side);
      const c = noiseClassOf(no.value);
      const h = su.value?.hours21Mar;
      out.push({
        blockIndex: i,
        side,
        label: sideLabel(b, edges, i, side, true),
        noise: noiseText(no.value),
        noiseOrigin: no.origin,
        noiseColor: c ? NOISE_COLORS[c] : null,
        sun: sunText(su.value),
        sunOrigin: su.origin,
        sunColor: typeof h === 'number' ? sunColor(h) : null
      });
    }
  return out;
}

// ------------------------------------------------------------------------------------------------
// Farbsaum am Baukörper (3D und Plan)
// ------------------------------------------------------------------------------------------------

export type BandMode = 'off' | 'noise' | 'sun';

export interface FacadeBand {
  blockIndex: number;
  side: FacadeSide;
  a: Point2;
  b: Point2;
  outward: Point2;
  color: string;
  origin: Origin;
}

const cross = (p: Point2, q: Point2) => p.x * q.y - p.y * q.x;

/**
 * Fassadenkanten für die Darstellung mit Gehrung: An einem Knick der Mittellinie (im Block oder zwischen zwei Blöcken, die
 * sich an einer Brandwand treffen) enden die versetzten Längsseiten am Schnittpunkt ihrer Linien, damit der Farbsaum an
 * Außenecken geschlossen ist und sich an Innenecken nicht kreuzt. Nur Anzeige: Die Werte des Dienstes beziehen sich auf
 * die ungekürzten Abschnitte (facadeEdges, wie der Server). Spitze Winkel (Schnittpunkt weiter als die dreifache halbe
 * Tiefe vom Knick) und Knoten mit mehr als zwei Ästen bleiben ohne Gehrung. offset: Abstand der Linien vor der Fassade (m).
 */
export function facadeOutline(b: BuildingObject, offset = 0): FacadeEdge[] {
  const raw = facadeEdges(b).filter((e) => !e.party);
  const edges = raw.map((e) => ({ ...e, a: add(e.a, mul(e.outward, offset)), b: add(e.b, mul(e.outward, offset)) }));
  // Gebäudeecken (Längsseite an Giebel, Nutzer 04.12.2026: Ausbisse an den Ecken): Kanten, deren Fassadenecken zusammenfallen,
  // enden am Schnittpunkt ihrer versetzten Linien
  const dir = (e: FacadeEdge) => unit(sub(e.b, e.a));
  for (let i = 0; i < raw.length; i++)
    for (const ai of ['a', 'b'] as const)
      for (let j = i + 1; j < raw.length; j++)
        for (const aj of ['a', 'b'] as const) {
          const P = raw[i]![ai], Q = raw[j]![aj];
          if (Math.hypot(P.x - Q.x, P.y - Q.y) > 0.05) continue;
          const di = dir(raw[i]!), dj = dir(raw[j]!);
          const den = cross(di, dj);
          if (Math.abs(den) < 1e-3) continue;
          const pi = edges[i]![ai], pj = edges[j]![aj];
          const t = cross(sub(pj, pi), dj) / den;
          const hit = add(pi, mul(di, t));
          if (Math.hypot(hit.x - P.x, hit.y - P.y) > 3 * Math.max(offset, 0.5) + 1e-6) continue;
          edges[i]![ai] = hit;
          edges[j]![aj] = hit;
        }
  type End = { e: FacadeEdge; at: 'a' | 'b'; v: Point2; away: Point2 };
  const ends: End[] = [];
  for (const e of edges) {
    if (!e.ca || !e.cb) continue;
    ends.push({ e, at: 'a', v: e.ca, away: unit(sub(e.cb, e.ca)) });
    ends.push({ e, at: 'b', v: e.cb, away: unit(sub(e.ca, e.cb)) });
  }
  const done = new Set<End>();
  for (const x of ends) {
    if (done.has(x)) continue;
    const here = ends.filter((y) => Math.hypot(y.v.x - x.v.x, y.v.y - x.v.y) < 0.5);
    // Äste am Knoten: verschiedene Richtungen vom Knoten weg
    const dirs: Point2[] = [];
    for (const y of here) if (!dirs.some((d) => d.x * y.away.x + d.y * y.away.y > 0.999)) dirs.push(y.away);
    here.forEach((y) => done.add(y));
    if (dirs.length !== 2 || Math.abs(cross(dirs[0]!, dirs[1]!)) < 1e-3) continue;
    // Weg über den Knoten: Ast 0 herein (-away), Ast 1 hinaus (away); gleiche Seite = gleiches Vorzeichen zur Laufrichtung
    const sideOf = (y: End, k: number) => Math.sign(cross(k === 0 ? mul(y.away, -1) : y.away, y.e.outward));
    const branch = (y: End) => (dirs[0]!.x * y.away.x + dirs[0]!.y * y.away.y > 0.999 ? 0 : 1);
    for (const p of here.filter((y) => branch(y) === 0)) {
      const q = here.find((y) => branch(y) === 1 && sideOf(y, 1) === sideOf(p, 0));
      if (!q) continue;
      const pp = p.e[p.at];
      const qp = q.e[q.at];
      const den = cross(p.away, q.away);
      if (Math.abs(den) < 1e-9) continue;
      const tP = cross(sub(qp, pp), q.away) / den;
      const hit = add(pp, mul(p.away, tP));
      const half = Math.max(Math.hypot(pp.x - p.v.x, pp.y - p.v.y), Math.hypot(qp.x - q.v.x, qp.y - q.v.y));
      if (Math.hypot(hit.x - p.v.x, hit.y - p.v.y) > 3 * half + 1e-6) continue;
      p.e[p.at] = hit;
      q.e[q.at] = hit;
    }
  }
  return edges;
}

/**
 * farbige Fassadenkanten eines Gebäudes (gebäude-lokal, mit Gehrung an Knicken), um offset (m) vor die Fassade gerückt;
 * Seiten ohne Wert entfallen
 */
export function facadeBands(b: BuildingObject, env: SiteEnvironment | null | undefined, mode: BandMode, offset = 0): FacadeBand[] {
  if (mode === 'off') return [];
  const out: FacadeBand[] = [];
  for (const e of facadeOutline(b, offset)) {
    let color: string | null = null;
    let origin: Origin = 'none';
    if (mode === 'noise') {
      const v = effective(b, env, e.blockIndex, 'sideNoise', e.side);
      const c = noiseClassOf(v.value);
      if (c) (color = NOISE_COLORS[c]), (origin = v.origin);
    } else {
      const v = effective(b, env, e.blockIndex, 'sideSun', e.side);
      if (typeof v.value?.hours21Mar === 'number') (color = sunColor(v.value.hours21Mar)), (origin = v.origin);
    }
    if (color) out.push({ blockIndex: e.blockIndex, side: e.side, a: e.a, b: e.b, outward: e.outward, color, origin });
  }
  return out;
}

/** Farbsaum im Plan: je Kante ein Viereck zwischen inner und outer (m vor der Fassade), an allen Ecken auf Gehrung */
export function facadeBandQuads(b: BuildingObject, env: SiteEnvironment | null | undefined, mode: BandMode, inner: number, outer: number): (FacadeBand & { quad: [Point2, Point2, Point2, Point2] })[] {
  const n = facadeBands(b, env, mode, inner);
  const f = facadeBands(b, env, mode, outer);
  return n.map((x, i) => ({ ...x, quad: [x.a, x.b, f[i]!.b, f[i]!.a] }));
}

export interface FacadeStrip {
  color: string;
  /** Geländestreifen vor der Fassade: Viereck nah a, nah b, fern b, fern a */
  ground: [Point2, Point2, Point2, Point2];
  /** Fußlinie des Sockelbands */
  plinth: [Point2, Point2];
}

/** Farbsaum in 3D: Geländestreifen von near bis far vor der Fassade und Sockelband, alle Linien mit Gehrung */
export function facadeStrips(b: BuildingObject, env: SiteEnvironment | null | undefined, mode: BandMode, near = 0.3, far = 2.3, plinth = 0.06): FacadeStrip[] {
  const n = facadeBands(b, env, mode, near);
  const f = facadeBands(b, env, mode, far);
  const p = facadeBands(b, env, mode, plinth);
  return n.map((x, i) => ({ color: x.color, ground: [x.a, x.b, f[i]!.b, f[i]!.a], plinth: [p[i]!.a, p[i]!.b] }));
}

// ------------------------------------------------------------------------------------------------
// Gefahren als Hinweisliste (UMW-H1–H4, R1, S1)
// ------------------------------------------------------------------------------------------------

/**
 * Radonpotenzial (BfS-Karte, dimensionslos), ab dem auch außerhalb eines Radonvorsorgegebiets ein Hinweis erscheint: Beginn
 * der oberen Klassen der BfS-Legende (40–45, 45–50, > 50). Gleicher Wert wie RADON_POTENTIAL_HINT im Generator (Paket U3,
 * packages/floorplan rules/environment.hazards.ts); die App darf @plotra/floorplan nicht laden, deshalb hier gespiegelt.
 * Orientierend; rechtlich maßgeblich sind nur die Radonvorsorgegebiete (§ 121 StrlSchG).
 */
export const RADON_POTENTIAL_HINT = 40;

export interface HazardHint {
  id: string;
  topic: HazardTopic;
  severity: 'high' | 'medium' | 'info';
  text: string;
}

export function hazardHints(h: SiteHazards | null | undefined): HazardHint[] {
  if (!h) return [];
  const out: HazardHint[] = [];
  if (h.floodHQ100) out.push({ id: 'flood-hq100', topic: 'flood', severity: 'high', text: t('Designated flood area (HQ100): building only by exception (§ 78 (5) WHG).') });
  else if (h.floodHQextrem) out.push({ id: 'flood-hqextrem', topic: 'flood', severity: 'medium', text: t('Flood risk area (HQextreme): build flood-adapted (§ 78b WHG).') });
  if (typeof h.floodDepthM === 'number' && h.floodDepthM > 0)
    out.push({ id: 'flood-depth', topic: 'flood', severity: 'medium', text: t('Flood water depth at the building about {d} m: ground floor at least 0.5 m above the water level, no habitable rooms in the basement.', { d: formatNumber(h.floodDepthM, 1) }) });
  if (typeof h.heavyRainDepthM === 'number' && h.heavyRainDepthM >= 0.3)
    out.push({ id: 'heavy-rain', topic: 'heavyRain', severity: h.heavyRainDepthM >= 0.5 ? 'medium' : 'info', text: t('Heavy rain: up to {d} m water depth at the building – no light wells or basement entrances at ground level on the sides where water collects.', { d: formatNumber(h.heavyRainDepthM, 1) }) });
  if (h.radon?.precautionArea)
    out.push({ id: 'radon', topic: 'radon', severity: 'info', text: t('Radon precaution area: radon-tight base slab and sealing, no habitable rooms in the basement without measures (§ 123 StrlSchG).') });
  else if (typeof h.radon?.potential === 'number' && h.radon.potential >= RADON_POTENTIAL_HINT)
    out.push({ id: 'radon', topic: 'radon', severity: 'info', text: t('Elevated radon potential ({p}), not a radon precaution area: plan the sealing against radon carefully (§ 123 StrlSchG).', { p: formatNumber(h.radon.potential, 0) }) });
  if (h.seveso && typeof h.seveso.distanceM === 'number') {
    const inside = typeof h.seveso.guidanceDistanceM === 'number' && h.seveso.distanceM < h.seveso.guidanceDistanceM;
    out.push({
      id: 'seveso',
      topic: 'seveso',
      severity: inside ? 'high' : 'info',
      text: inside
        ? t('Major-accident establishment {d} m away, within the KAS-18 separation distance ({g} m): case-by-case review needed.', { d: formatNumber(h.seveso.distanceM, 0), g: formatNumber(h.seveso.guidanceDistanceM!, 0) })
        : t('Nearest major-accident establishment {d} m away.', { d: formatNumber(h.seveso.distanceM, 0) })
    });
  }
  return out;
}

// ------------------------------------------------------------------------------------------------
// Prüfstand der Gefahren: Eine Entwarnung gibt es nur für Themen, deren Dienst geantwortet hat
// ------------------------------------------------------------------------------------------------

export type HazardTopic = 'flood' | 'heavyRain' | 'radon' | 'seveso';
export const HAZARD_TOPICS: readonly HazardTopic[] = ['flood', 'heavyRain', 'radon', 'seveso'];

/**
 * Thema einer Quelle des Gefahrendienstes nach ihrer Kennung (Paket U3: hazards-bfg, hazards-sn-ueg, hazards-by-ueg,
 * hazards-starkregen, hazards-radon, hazards-sn-stoerfall); andere Quellen (Lärm, Besonnung) → null.
 */
export function hazardTopicOfSource(id: string): HazardTopic | null {
  const tok = new Set(id.toLowerCase().split(/[^a-z0-9äöüß]+/).filter(Boolean));
  const has = (...w: string[]) => w.some((x) => tok.has(x));
  if (has('radon')) return 'radon';
  if (has('stoerfall', 'störfall', 'seveso')) return 'seveso';
  if (has('starkregen', 'heavyrain', 'rain')) return 'heavyRain';
  if (has('ueg', 'usg', 'bfg', 'flood', 'hochwasser', 'hq100')) return 'flood';
  return null;
}

export interface HazardCoverage {
  /** mindestens ein Dienst des Themas hat geantwortet (oder der Dienst lieferte einen Wert) */
  checked: HazardTopic[];
  /** Dienste des Themas abgefragt, keiner hat geantwortet */
  failed: HazardTopic[];
  /** nicht abgefragt (kein Dienst für diesen Ort oder Dienst noch nicht angebunden) */
  unchecked: HazardTopic[];
}

export function hazardCoverage(env: SiteEnvironment | null | undefined): HazardCoverage {
  const out: HazardCoverage = { checked: [], failed: [], unchecked: [] };
  const h = env?.hazards;
  const delivered: Record<HazardTopic, boolean> = {
    flood: !!h && (h.floodHQ100 !== undefined || h.floodHQextrem !== undefined || h.floodDepthM !== undefined),
    heavyRain: !!h && h.heavyRainDepthM !== undefined,
    radon: !!h && h.radon !== undefined,
    seveso: !!h && h.seveso !== undefined
  };
  for (const topic of HAZARD_TOPICS) {
    const src = (env?.sources ?? []).filter((s) => hazardTopicOfSource(s.id) === topic);
    if (delivered[topic] || src.some((s) => s.ok)) out.checked.push(topic);
    else if (src.length) out.failed.push(topic);
    else out.unchecked.push(topic);
  }
  return out;
}

export function hazardTopicLabel(topic: HazardTopic): string {
  return topic === 'flood' ? t('flood') : topic === 'heavyRain' ? t('heavy rain') : topic === 'radon' ? t('radon') : t('major-accident establishments');
}

/**
 * Zeilen für Panel und Bericht: Hinweise, dann Prüfstand ohne Befund („keine bekannt“ nur für geprüfte Themen ohne
 * Hinweis), Ausfall („Dienst nicht erreichbar“) und nicht geprüfte Themen. So erscheinen fehlende Daten nie als Entwarnung.
 */
export function hazardStatusLines(env: SiteEnvironment | null | undefined, hints: HazardHint[]): { kind: 'clear' | 'failed' | 'unchecked'; text: string }[] {
  const cov = hazardCoverage(env);
  const list = (xs: HazardTopic[]) => xs.map(hazardTopicLabel).join(', ');
  const clear = cov.checked.filter((x) => !hints.some((h) => h.topic === x));
  const out: { kind: 'clear' | 'failed' | 'unchecked'; text: string }[] = [];
  if (clear.length) out.push({ kind: 'clear', text: t('No hazards known for this site: {topics}.', { topics: list(clear) }) });
  if (cov.failed.length) out.push({ kind: 'failed', text: t('Service not reachable, not checked: {topics} (see sources).', { topics: list(cov.failed) }) });
  if (cov.unchecked.length) out.push({ kind: 'unchecked', text: t('Not checked: {topics}.', { topics: list(cov.unchecked) }) });
  return out;
}

/**
 * Lärmwerte des Umweltdienstes je Block für die Teilung der Engine (Regel UMW-L12, RegenerateBuildingRequest.environment): die App
 * schickt die Werte mit, die sie für die aktuelle Geometrie geladen hat (environmentData.of), damit die Vorschau im Browser und das
 * Server-Ergebnis von regenerate-building dieselbe Teilung zeigen wie die Grundrisse – auch wenn der Server die Werte nicht mehr im
 * Zwischenspeicher hat (Neustart). Ohne Herleitung (`detail`); Blockindex des übergebenen Gebäudes. undefined ohne Werte.
 */
export function noiseEnvironmentOf(env: SiteEnvironment | null | undefined): { blocks: { blockIndex: number; sideNoise: Partial<Record<FacadeSide, Omit<SideNoise, 'detail'>>> }[] } | undefined {
  const blocks: { blockIndex: number; sideNoise: Partial<Record<FacadeSide, Omit<SideNoise, 'detail'>>> }[] = [];
  for (const b of env?.blocks ?? []) {
    const sn: Partial<Record<FacadeSide, Omit<SideNoise, 'detail'>>> = {};
    for (const side of FACADE_SIDES) {
      const v = b.sideNoise?.[side];
      if (!v) continue;
      const { detail: _d, ...rest } = v;
      void _d;
      sn[side] = rest;
    }
    if (Object.keys(sn).length) blocks.push({ blockIndex: b.blockIndex, sideNoise: sn });
  }
  return blocks.length ? { blocks } : undefined;
}
