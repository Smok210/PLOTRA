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

export type FacadeSide = 'right' | 'left' | 'start' | 'end';
export const FACADE_SIDES: readonly FacadeSide[] = ['left', 'right', 'start', 'end'];
export type NoiseClass = StreetNoise;
export type Lpb = 'I' | 'II' | 'III' | 'IV' | 'V' | 'VI' | 'VII';

export interface SideNoise {
  levelDbA?: number;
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
export interface SiteEnvironment {
  revision: number;
  blocks: BlockEnvironment[];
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

/** Farbsaum je Lärmklasse (grün ruhig → rot sehr laut) */
export const NOISE_COLORS: Readonly<Record<NoiseClass, string>> = { quiet: '#3f9b6a', moderate: '#d9b23b', loud: '#e07b35', very_loud: '#c0392b' };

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
  if (!parts.length && c) parts.push(noiseClassLabel(c));
  return parts.join(' · ') || '–';
}

// ------------------------------------------------------------------------------------------------
// Besonnung (DIN EN 17037: 1,5 h gering, 3 h mittel, 4 h hoch am 21.3.)
// ------------------------------------------------------------------------------------------------

export type SunBand = 'none' | 'low' | 'medium' | 'high';
export function sunBandOf(h: number): SunBand {
  if (h < 1.5) return 'none';
  if (h < 3) return 'low';
  if (h < 4) return 'medium';
  return 'high';
}
export const SUN_COLORS: Readonly<Record<SunBand, string>> = { none: '#5d6f8f', low: '#e3cf6d', medium: '#f0a53c', high: '#e4702a' };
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

/**
 * Korrekturen nach einer Neuberechnung des Baukörpers übernehmen (die Engine baut die Blöcke neu): nur bei gleicher Anzahl
 * Blöcke, denn die Seiten gehören zum Block mit gleichem Index; eine Angabe des neuen Gebäudes bleibt.
 */
export function carryOverrides(prev: BuildingObject, next: BuildingObject): BuildingObject {
  if (prev.detailing.type !== 'detailed' || next.detailing.type !== 'detailed') return next;
  if (prev.detailing.blocks.length !== next.detailing.blocks.length || !overrideCount(prev)) return next;
  const old = prev.detailing.blocks as unknown as BlockData[];
  const blocks = next.detailing.blocks.map((bl, i) => {
    const o = old[i]!;
    const n = bl as unknown as BlockData;
    if (!o.sideNoise && !o.sideSun) return bl;
    return {
      ...bl,
      ...(o.sideNoise || n.sideNoise ? { sideNoise: { ...(o.sideNoise ?? {}), ...(n.sideNoise ?? {}) } } : {}),
      ...(o.sideSun || n.sideSun ? { sideSun: { ...(o.sideSun ?? {}), ...(n.sideSun ?? {}) } } : {})
    };
  });
  return { ...next, detailing: { ...next.detailing, blocks } };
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
      out.push({ blockIndex, side: 'left', seg: i, a: add(cl[i], mul(n, h)), b: add(cl[i + 1], mul(n, h)), outward: n, party: false });
      out.push({ blockIndex, side: 'right', seg: i, a: add(cl[i], mul(n, -h)), b: add(cl[i + 1], mul(n, -h)), outward: mul(n, -1), party: false });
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

/** Himmelsrichtung einer Seite (mittlere Außennormale, mit Drehung des Gebäudes); Längsseiten mit Knick: erste Richtung */
export function compassOf(b: BuildingObject, edges: FacadeEdge[], blockIndex: number, side: FacadeSide): (typeof COMPASS)[number] | null {
  const e = edges.filter((x) => x.blockIndex === blockIndex && x.side === side);
  if (!e.length) return null;
  const r = rotationToRad(b.transformation.rotation);
  const n = e.reduce((s, x) => add(s, mul(x.outward, Math.hypot(x.b.x - x.a.x, x.b.y - x.a.y))), { x: 0, y: 0 });
  const wx = n.x * Math.cos(r) - n.y * Math.sin(r);
  const wy = n.x * Math.sin(r) + n.y * Math.cos(r);
  const bearing = ((Math.atan2(wx, wy) * 180) / Math.PI + 360) % 360;
  return COMPASS[Math.round(bearing / 45) % 8];
}

export function compassLabel(c: (typeof COMPASS)[number] | null): string {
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

/** farbige Fassadenkanten eines Gebäudes (gebäude-lokal); Seiten ohne Wert entfallen */
export function facadeBands(b: BuildingObject, env: SiteEnvironment | null | undefined, mode: BandMode): FacadeBand[] {
  if (mode === 'off') return [];
  const out: FacadeBand[] = [];
  for (const e of facadeEdges(b)) {
    if (e.party) continue;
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

// ------------------------------------------------------------------------------------------------
// Gefahren als Hinweisliste (UMW-H1–H4, R1, S1)
// ------------------------------------------------------------------------------------------------

export interface HazardHint {
  id: string;
  severity: 'high' | 'medium' | 'info';
  text: string;
}

export function hazardHints(h: SiteHazards | null | undefined): HazardHint[] {
  if (!h) return [];
  const out: HazardHint[] = [];
  if (h.floodHQ100) out.push({ id: 'flood-hq100', severity: 'high', text: t('Designated flood area (HQ100): building only by exception (§ 78 WHG).') });
  else if (h.floodHQextrem) out.push({ id: 'flood-hqextrem', severity: 'medium', text: t('Flood risk area (HQextreme): build flood-adapted (§ 78b WHG).') });
  if (typeof h.floodDepthM === 'number' && h.floodDepthM > 0)
    out.push({ id: 'flood-depth', severity: 'medium', text: t('Flood water depth at the building about {d} m: ground floor at least 0.5 m above the water level, no habitable rooms in the basement.', { d: formatNumber(h.floodDepthM, 1) }) });
  if (typeof h.heavyRainDepthM === 'number' && h.heavyRainDepthM >= 0.3)
    out.push({ id: 'heavy-rain', severity: h.heavyRainDepthM >= 0.5 ? 'medium' : 'info', text: t('Heavy rain: up to {d} m water depth at the building – no light wells or basement entrances at ground level on that side.', { d: formatNumber(h.heavyRainDepthM, 1) }) });
  if (h.radon?.precautionArea || (typeof h.radon?.potential === 'number' && h.radon.potential >= 44))
    out.push({ id: 'radon', severity: 'info', text: t('Radon: radon-tight base slab and sealing, no habitable rooms in the basement without measures (§ 123 StrlSchG).') });
  if (h.seveso && typeof h.seveso.distanceM === 'number') {
    const inside = typeof h.seveso.guidanceDistanceM === 'number' && h.seveso.distanceM < h.seveso.guidanceDistanceM;
    out.push({
      id: 'seveso',
      severity: inside ? 'high' : 'info',
      text: inside
        ? t('Major-accident establishment {d} m away, within the safety distance ({g} m): case-by-case review needed.', { d: formatNumber(h.seveso.distanceM, 0), g: formatNumber(h.seveso.guidanceDistanceM!, 0) })
        : t('Nearest major-accident establishment {d} m away.', { d: formatNumber(h.seveso.distanceM, 0) })
    });
  }
  return out;
}
