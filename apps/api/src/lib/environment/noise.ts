// Anbieter Lärm (Dok. 49, Paket U1, Regeln UMW-L6–L8): Lärmpegel je Fassadenseite aus der EU-Lärmkartierung 2022 des
// Umweltbundesamts (WMS GetFeatureInfo, info_format application/geo+json, Feld `Lärmpegelklasse`), Eigenabschirmung des Neubaus
// (UMW-L7), maßgeblicher Außenlärmpegel La und Lärmpegelbereich nach DIN 4109 (UMW-L8), Lnight für Schlafräume (UMW-L9).
//
// Ablauf: je Fassadenabschnitt 1–4 Stützpunkte 3 m vor der Fassade (EG-Niveau der Karte, 4 m über Gelände); je Stützpunkt eine
// Abfrage der Ballungsraum-Ebenen (schnell), je Abschnitt eine der Ebenen außerhalb der Ballungsräume (Hauptverkehrsstraßen,
// Haupteisenbahnstrecken, Großflughäfen; langsam). Je Quelle gilt die höchste Klasse (an Klassengrenzen liefert der Dienst mehrere
// Flächen → die höhere), als Pegel die Klassenobergrenze. Hofseiten eines geschlossenen Rings werden nicht abgefragt: dort zeigt die
// Karte den Bestand ohne den Neubau. Keine Antwort heißt „nicht kartiert/unter der Kartierungsschwelle“ – nicht „ruhig“: ohne
// Kartenwert bleibt die bisherige Annahme (Blockrand-Tags, Projekteinstellung Straßenlärm). Alle Werte sind orientierend und
// ersetzen kein Schallgutachten.

import type { Point2 } from '../geo.js';
import { localToLonLat, settleLimited, wmsGetFeatureInfo, type WmsFeature } from './wmsQuery.js';
import type { BlockEnvironment, EnvDeps, EnvQuery, EnvSource, FacadeSegment, FacadeSide, Lpb, NoiseClass, ProviderResult, SideNoise } from './types.js';

/** 1 = Lärmkarte UBA 2022 mit Abschirmung und La nach DIN 4109-2 (Dok. 49 U1) */
export const NOISE_REVISION = 1;

export const UBA_NOISE_WMS = 'https://datahub.uba.de/server/services/VeLa/LK/MapServer/WMSServer';
export const UBA_NOISE_ATTRIBUTION = '© Umweltbundesamt (UBA), EU-Lärmkartierung 2022 (Runde 4), Datenlizenz Deutschland – Namensnennung – Version 2.0 (dl-de/by-2-0)';
export const NOISE_DISCLAIMER_DE = 'Lärmwerte orientierend aus der EU-Lärmkartierung 2022 (5-dB-Klassen, Bestand ohne den Neubau, Eigenabschirmung genähert) – ersetzt kein Schallgutachten nach DIN 4109.';

export type NoiseSource = 'road' | 'rail' | 'air' | 'industry';
export type NoiseMetric = 'lden' | 'lnight';

/** Ebenengruppen des UBA-Dienstes (eine Abfrage je Stützpunkt und Gruppe) */
export const NOISE_LAYER_GROUPS = [
  {
    id: 'uba-lk-ballungsraum',
    name_de: 'UBA Lärmkartierung 2022, Ballungsräume (Straße, Schiene, Flug, Industrie; Lden/Lnight)',
    // 27/26 Straße, 20/19 Schiene, 13/12 Flug, 9/8 Industrie – je Lden/Lnight
    layers: ['27', '26', '20', '19', '13', '12', '9', '8'],
    /** an allen Stützpunkten (schnelle Ebenen) */
    everyPoint: true,
  },
  {
    id: 'uba-lk-hauptverkehr',
    name_de: 'UBA Lärmkartierung 2022, Hauptverkehrsstraßen, Haupteisenbahnstrecken, Großflughäfen (Lden/Lnight)',
    // 30/29 Straße, 23/22 Schiene, 16/15 Flug – je Lden/Lnight; langsam (oft > 10 s), daher nur einmal je Blockseite
    layers: ['30', '29', '23', '22', '16', '15'],
    everyPoint: false,
  },
] as const;

/** Ebenennummer → Quelle/Größe (Rückfall, wenn die Antwort keinen layerName trägt) */
const LAYER_BY_ID: Readonly<Record<string, { source: NoiseSource; metric: NoiseMetric }>> = {
  '27': { source: 'road', metric: 'lden' }, '26': { source: 'road', metric: 'lnight' },
  '30': { source: 'road', metric: 'lden' }, '29': { source: 'road', metric: 'lnight' },
  '20': { source: 'rail', metric: 'lden' }, '19': { source: 'rail', metric: 'lnight' },
  '23': { source: 'rail', metric: 'lden' }, '22': { source: 'rail', metric: 'lnight' },
  '13': { source: 'air', metric: 'lden' }, '12': { source: 'air', metric: 'lnight' },
  '16': { source: 'air', metric: 'lden' }, '15': { source: 'air', metric: 'lnight' },
  '9': { source: 'industry', metric: 'lden' }, '8': { source: 'industry', metric: 'lnight' },
};

/** Stützpunkte: Abstand vor der Fassade (m), Anzahl je Abschnitt */
export const PROBE_OFFSET_M = 3;
const PROBES_MIN = 1;
const PROBES_MAX = 4;
const PROBE_SPACING_M = 10;
/** gleichzeitige Abfragen an den Dienst */
export const NOISE_CONCURRENCY = 8;

/** UMW-L7 Eigenabschirmung (Näherung, ISO 9613-2 / VDI 2720 orientierend): Hof eines geschlossenen Rings, Rückseite, Stirnseite */
export const SHIELDING_DB = Object.freeze({ hof: 20, rueckseite: 10, stirnseite: 3 });
/** Hofprüfung: Strahlen im Halbraum vor der Fassade, Anteil mit Treffer am eigenen Baukörper, Reichweite */
const COURT_RAYS = 25;
const COURT_SPREAD_DEG = 80;
const COURT_HIT_SHARE = 0.9;
const COURT_RANGE_M = 250;

/** Kartierungsschwellen (34. BImSchV): darunter liefert die Karte nichts; angesetzt wird die Schwelle − 1 dB */
export const MAP_THRESHOLD_DB: Readonly<Record<NoiseMetric, number>> = Object.freeze({ lden: 55, lnight: 50 });

/** UMW-L8: Zuschlag La = Lr + 3 dB; Nachtregel bei Lr,Tag − Lr,Nacht < 10 dB: La = Lr,Nacht + 10 + 3 dB; Schiene −5 dB */
export const LA_ADD_DB = 3;
export const NIGHT_RULE_DIFF_DB = 10;
export const RAIL_CORRECTION_DB = -5;
/** R′w,ges = La − 30 dB (Aufenthaltsräume in Wohnungen, DIN 4109-1 Gl. 6), mindestens 30 dB */
export const K_RAUMART_DB = 30;

const SOURCE_DE: Readonly<Record<NoiseSource, string>> = { road: 'Straße', rail: 'Schiene', air: 'Flug', industry: 'Industrie' };
const SOURCES: readonly NoiseSource[] = ['road', 'rail', 'air', 'industry'];

// ------------------------------------------------------------------------------------------------
// Klassen und Pegel
// ------------------------------------------------------------------------------------------------

export interface ParsedClass {
  metric: NoiseMetric;
  lo: number;
  /** Obergrenze der Klasse (offen: lo + 4, angesetzt) */
  hi: number;
  open: boolean;
  /** angesetzter Pegel = Klassenobergrenze */
  db: number;
}

/** `Lärmpegelklasse` des UBA-Dienstes lesen: "Lden6569", "Lnight5054", "LdenGreaterThan75", "LnightGreaterThan70". */
export function parseNoiseClass(s: unknown): ParsedClass | null {
  if (typeof s !== 'string') return null;
  const t = s.trim();
  let m = /^L(den|night)(\d{2})(\d{2})$/i.exec(t);
  if (m) {
    const lo = Number(m[2]);
    const hi = Number(m[3]);
    if (!(hi >= lo)) return null;
    return { metric: m[1]!.toLowerCase() === 'den' ? 'lden' : 'lnight', lo, hi, open: false, db: hi };
  }
  m = /^L(den|night)(?:GreaterThan|Gt|>)(\d{2})$/i.exec(t);
  if (m) {
    const lo = Number(m[2]);
    return { metric: m[1]!.toLowerCase() === 'den' ? 'lden' : 'lnight', lo, hi: lo + 4, open: true, db: lo + 4 };
  }
  return null;
}

/** Quelle und Größe eines Merkmals: aus layerName (LK_BLR_road_Den …), sonst aus `source` und der Klasse. */
export function featureSource(f: WmsFeature, layerIds: readonly string[] = []): { source: NoiseSource; metric: NoiseMetric } | null {
  const m = /_(road|rail|air|ind|industry)_(Den|Night)$/i.exec(f.layer);
  if (m) {
    const s = m[1]!.toLowerCase();
    return { source: s === 'ind' || s === 'industry' ? 'industry' : (s as NoiseSource), metric: m[2]!.toLowerCase() === 'den' ? 'lden' : 'lnight' };
  }
  const byId = LAYER_BY_ID[f.layer];
  if (byId) return byId;
  const cls = parseNoiseClass(f.properties['Lärmpegelklasse']);
  const src = String(f.properties['source'] ?? '').toLowerCase();
  const source: NoiseSource | null = src.includes('road') ? 'road' : src.includes('rail') ? 'rail' : src.includes('air') ? 'air' : src.includes('ind') ? 'industry' : null;
  if (cls && source) return { source, metric: cls.metric };
  if (cls && layerIds.length === 1 && LAYER_BY_ID[layerIds[0]!]) return LAYER_BY_ID[layerIds[0]!]!;
  return null;
}

/** je Quelle/Größe die höchste Klasse einer Antwort */
export type SourceLevels = Partial<Record<NoiseSource, Partial<Record<NoiseMetric, ParsedClass>>>>;

export function levelsOfFeatures(fs: readonly WmsFeature[], layerIds: readonly string[] = []): SourceLevels {
  const out: SourceLevels = {};
  for (const f of fs) {
    const cls = parseNoiseClass(f.properties['Lärmpegelklasse']);
    const sm = featureSource(f, layerIds);
    if (!cls || !sm || cls.metric !== sm.metric) continue;
    const cur = (out[sm.source] ??= {});
    const prev = cur[sm.metric];
    if (!prev || cls.db > prev.db) cur[sm.metric] = cls;
  }
  return out;
}

function mergeLevels(into: SourceLevels, add: SourceLevels): void {
  for (const s of SOURCES) {
    const a = add[s];
    if (!a) continue;
    const cur = (into[s] ??= {});
    for (const m of ['lden', 'lnight'] as const) {
      const v = a[m];
      if (v && (!cur[m] || v.db > cur[m]!.db)) cur[m] = v;
    }
  }
}

/** energetische Summe (dB) */
export function energySum(dbs: readonly number[]): number | null {
  if (!dbs.length) return null;
  return 10 * Math.log10(dbs.reduce((s, d) => s + 10 ** (d / 10), 0));
}

/** Lärmpegelbereich nach DIN 4109-1:2018 Tab. 7 (I ≤ 55 … VI ≤ 80, VII darüber) */
export function lpbOfLa(la: number): Lpb {
  if (la <= 55) return 'I';
  if (la <= 60) return 'II';
  if (la <= 65) return 'III';
  if (la <= 70) return 'IV';
  if (la <= 75) return 'V';
  if (la <= 80) return 'VI';
  return 'VII';
}

/** Lärmklasse je LPB wie im Generator (rules/environment.ts LPB_CLASS): I–II ruhig, III mäßig, IV laut, V–VII sehr laut */
export function classOfLpb(l: Lpb): NoiseClass {
  return l === 'I' || l === 'II' ? 'quiet' : l === 'III' ? 'moderate' : l === 'IV' ? 'loud' : 'very_loud';
}

/** Pegel einer Seite je Quelle in dB (nach Abschirmung) */
export type SideDb = Partial<Record<NoiseSource, { lden?: number; lnight?: number; ldenClass?: string; lnightClass?: string; assumed?: NoiseMetric[] }>>;

/**
 * UMW-L8: maßgeblicher Außenlärmpegel je Quelle (Lden ≈ Lr,Tag; Schiene −5 dB), Nachtregel, energetische Summe der Quellen.
 * Gibt außerdem Lnight und Lden (je energetisch summiert, ohne Schienenabschlag) zurück.
 */
export function laOfSide(levels: SideDb): { la: number; perSource: Partial<Record<NoiseSource, number>>; lnight: number | null; lden: number | null } | null {
  const perSource: Partial<Record<NoiseSource, number>> = {};
  const las: number[] = [];
  const nights: number[] = [];
  const dens: number[] = [];
  for (const s of SOURCES) {
    const v = levels[s];
    if (!v || (v.lden === undefined && v.lnight === undefined)) continue;
    const corr = s === 'rail' ? RAIL_CORRECTION_DB : 0;
    const tag = v.lden !== undefined ? v.lden + corr : null;
    const nacht = v.lnight !== undefined ? v.lnight + corr : null;
    let la: number;
    if (tag !== null && nacht !== null) la = tag - nacht < NIGHT_RULE_DIFF_DB ? nacht + NIGHT_RULE_DIFF_DB + LA_ADD_DB : tag + LA_ADD_DB;
    else if (tag !== null) la = tag + LA_ADD_DB;
    else la = nacht! + NIGHT_RULE_DIFF_DB + LA_ADD_DB;
    perSource[s] = round1(la);
    las.push(la);
    if (v.lnight !== undefined) nights.push(v.lnight);
    if (v.lden !== undefined) dens.push(v.lden);
  }
  const la = energySum(las);
  if (la === null) return null;
  // Lnight/Lden ganzzahlig (DIN 1333): sie werden gegen ganzzahlige Orientierungswerte verglichen (UMW-L9 > 45/50/55, UMW-L11 > 65)
  const n = energySum(nights);
  const d = energySum(dens);
  return { la: round1(la), perSource, lnight: n === null ? null : Math.round(n), lden: d === null ? null : Math.round(d) };
}

const round1 = (v: number) => Math.round(v * 10) / 10;

// ------------------------------------------------------------------------------------------------
// Geometrie: Stützpunkte, Hofprüfung
// ------------------------------------------------------------------------------------------------

const sub = (a: Point2, b: Point2): Point2 => ({ x: a.x - b.x, y: a.y - b.y });
const cross = (a: Point2, b: Point2) => a.x * b.y - a.y * b.x;

function insidePoly(poly: readonly Point2[], p: Point2): boolean {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const a = poly[i]!;
    const c = poly[j]!;
    if (a.y > p.y !== c.y > p.y && p.x < ((c.x - a.x) * (p.y - a.y)) / (c.y - a.y) + a.x) inside = !inside;
  }
  return inside;
}

/** Abstand des Strahls p + t·d (t > 0) bis zur ersten Kante der Polygone; Infinity ohne Treffer */
function rayHit(p: Point2, d: Point2, polys: readonly (readonly Point2[])[]): number {
  let best = Infinity;
  for (const poly of polys) {
    for (let i = 0; i < poly.length; i++) {
      const a = poly[i]!;
      const b = poly[(i + 1) % poly.length]!;
      const e = sub(b, a);
      const den = cross(d, e);
      if (Math.abs(den) < 1e-12) continue;
      const w = sub(a, p);
      const t = cross(w, e) / den;
      const u = cross(w, d) / den;
      if (t > 1e-6 && u >= 0 && u <= 1 && t < best) best = t;
    }
  }
  return best;
}

/** Stützpunkte vor einem Fassadenabschnitt (nicht in eigenen Baukörpern – dort liegt ein Stoß, keine Fassade) */
export function probePoints(f: FacadeSegment, own: readonly (readonly Point2[])[]): Point2[] {
  const len = Math.hypot(f.b.x - f.a.x, f.b.y - f.a.y);
  if (len < 1) return [];
  const n = Math.max(PROBES_MIN, Math.min(PROBES_MAX, Math.round(len / PROBE_SPACING_M) + 1));
  const out: Point2[] = [];
  for (let i = 0; i < n; i++) {
    const t = n === 1 ? 0.5 : 0.15 + (0.7 * i) / (n - 1);
    const p = { x: f.a.x + (f.b.x - f.a.x) * t + f.outward.x * PROBE_OFFSET_M, y: f.a.y + (f.b.y - f.a.y) * t + f.outward.y * PROBE_OFFSET_M };
    if (own.some((poly) => insidePoly(poly, p))) continue;
    out.push(p);
  }
  return out;
}

function distToSeg(p: Point2, a: Point2, b: Point2): number {
  const d = sub(b, a);
  const l2 = d.x * d.x + d.y * d.y;
  const t = l2 > 0 ? Math.max(0, Math.min(1, ((p.x - a.x) * d.x + (p.y - a.y) * d.y) / l2)) : 0;
  return Math.hypot(p.x - (a.x + d.x * t), p.y - (a.y + d.y * t));
}

/**
 * Stirnseite an einem anderen Block (Stoß, wie host/adapter blocksOfBuilding partyEnds): ihre Mitte – der Endpunkt der Mittellinie –
 * fällt mit einer Stirnseitenmitte eines anderen Blocks zusammen oder liegt auf dessen Längsseite (≤ 0,5 m). Keine Fassade.
 */
export function isJointEnd(f: FacadeSegment, all: readonly FacadeSegment[]): boolean {
  if (f.side !== 'start' && f.side !== 'end') return false;
  const m = { x: (f.a.x + f.b.x) / 2, y: (f.a.y + f.b.y) / 2 };
  return all.some((g) => {
    if (g.blockIndex === f.blockIndex) return false;
    if (g.side === 'start' || g.side === 'end') return Math.hypot((g.a.x + g.b.x) / 2 - m.x, (g.a.y + g.b.y) / 2 - m.y) <= 0.5;
    return distToSeg(m, g.a, g.b) <= 0.5;
  });
}

/**
 * UMW-L7: Hofseite eines geschlossenen Rings – fast alle Strahlen im Halbraum vor der Fassade treffen den eigenen Baukörper
 * (die Außennormale zeigt ins Innere des Rings). Offene Höfe (U, L) gelten nicht als Hof.
 */
export function isCourtFacade(f: FacadeSegment, p: Point2, own: readonly (readonly Point2[])[]): boolean {
  const base = Math.atan2(f.outward.y, f.outward.x);
  let hits = 0;
  for (let i = 0; i < COURT_RAYS; i++) {
    const a = base + (((i / (COURT_RAYS - 1)) * 2 - 1) * COURT_SPREAD_DEG * Math.PI) / 180;
    if (rayHit(p, { x: Math.cos(a), y: Math.sin(a) }, own) <= COURT_RANGE_M) hits++;
  }
  return hits / COURT_RAYS >= COURT_HIT_SHARE;
}

// ------------------------------------------------------------------------------------------------
// Anbieter
// ------------------------------------------------------------------------------------------------

type Kind = 'exposed' | 'hof';

interface FacadeProbe {
  f: FacadeSegment;
  points: Point2[];
  kind: Kind;
  levels: SourceLevels;
  /** je Gruppe: mindestens eine Antwort / Abfragen gesamt */
  answered: Record<string, number>;
  asked: Record<string, number>;
}

export interface NoiseOptions {
  /** gleichzeitige Abfragen (Standard NOISE_CONCURRENCY) */
  concurrency?: number;
  /** Wiederholungen je Abfrage (Standard 2) */
  retries?: number;
}

const sideKey = (b: number, s: FacadeSide) => `${b}:${s}`;

export async function noiseForFacades(q: EnvQuery, deps: EnvDeps, opts: NoiseOptions = {}): Promise<ProviderResult<BlockEnvironment[]>> {
  const own = q.footprints;
  const probes: FacadeProbe[] = [];
  for (const f of q.facades) {
    if (isJointEnd(f, q.facades)) continue;
    const points = probePoints(f, own);
    if (!points.length) continue;
    const mid = points[Math.floor(points.length / 2)]!;
    probes.push({ f, points, kind: isCourtFacade(f, mid, own) ? 'hof' : 'exposed', levels: {}, answered: {}, asked: {} });
  }
  const exposed = probes.filter((p) => p.kind === 'exposed');
  if (!exposed.length) return { sources: [], notes_de: probes.length ? ['Lärm: keine Außenfassade für die Lärmkarte (nur Hofseiten).'] : [] };

  // Abfragen bündeln: schnelle Gruppe je Stützpunkt (auf 1 m gerastert), langsame Gruppe je Blockseite einmal (Mitte des längsten
  // Abschnitts; sie gilt für alle Abschnitte der Seite) – die langsame zuerst in die Warteschlange
  interface Ask { group: (typeof NOISE_LAYER_GROUPS)[number]; at: Point2; users: FacadeProbe[] }
  const asks = new Map<string, Ask>();
  const ask = (group: Ask['group'], at: Point2, users: readonly FacadeProbe[]) => {
    const key = `${group.id}:${Math.round(at.x)}:${Math.round(at.y)}`;
    const a = asks.get(key) ?? { group, at, users: [] };
    for (const u of users) {
      if (!a.users.includes(u)) a.users.push(u);
      u.asked[group.id] = (u.asked[group.id] ?? 0) + 1;
    }
    asks.set(key, a);
  };
  const segLen = (p: FacadeProbe) => Math.hypot(p.f.b.x - p.f.a.x, p.f.b.y - p.f.a.y);
  for (const group of [...NOISE_LAYER_GROUPS].sort((a, b) => Number(a.everyPoint) - Number(b.everyPoint))) {
    if (group.everyPoint) {
      for (const p of exposed) for (const at of p.points) ask(group, at, [p]);
      continue;
    }
    const bySide = new Map<string, FacadeProbe[]>();
    for (const p of exposed) bySide.set(sideKey(p.f.blockIndex, p.f.side), [...(bySide.get(sideKey(p.f.blockIndex, p.f.side)) ?? []), p]);
    for (const ps of bySide.values()) {
      const longest = [...ps].sort((a, b) => segLen(b) - segLen(a))[0]!;
      ask(group, longest.points[Math.floor(longest.points.length / 2)]!, ps);
    }
  }
  const list = [...asks.values()];
  const settled = await settleLimited(
    list.map((a) => () => wmsGetFeatureInfo(deps, { url: UBA_NOISE_WMS, layers: a.group.layers, at: localToLonLat(a.at, q.ref), featureCount: 5 }, { retries: opts.retries ?? 2 })),
    opts.concurrency ?? NOISE_CONCURRENCY,
  );
  const failures = new Map<string, { n: number; total: number; reason: string }>();
  settled.forEach((r, i) => {
    const a = list[i]!;
    const fl = failures.get(a.group.id) ?? { n: 0, total: 0, reason: '' };
    fl.total++;
    if (r.status === 'rejected') {
      fl.n++;
      fl.reason ||= String((r.reason as Error)?.message ?? r.reason).slice(0, 160);
    } else {
      const lv = levelsOfFeatures(r.value, a.group.layers);
      for (const u of a.users) {
        mergeLevels(u.levels, lv);
        u.answered[a.group.id] = (u.answered[a.group.id] ?? 0) + 1;
      }
    }
    failures.set(a.group.id, fl);
  });

  const sources: EnvSource[] = NOISE_LAYER_GROUPS.map((g) => {
    const fl = failures.get(g.id) ?? { n: 0, total: 0, reason: '' };
    const ok = fl.n === 0;
    return {
      id: g.id,
      name_de: `${g.name_de}, WMS ${UBA_NOISE_WMS}`,
      attribution: UBA_NOISE_ATTRIBUTION,
      ok,
      ...(ok ? {} : { reason_de: `${fl.n} von ${fl.total} Abfragen ohne Ergebnis (${fl.reason})${fl.n === fl.total ? ' – Dienst nicht erreichbar, es gelten die bisherigen Annahmen' : ''}` }),
    };
  });

  // Fassade nur mit Antworten beider Gruppen werten (sonst fehlt evtl. die maßgebliche Quelle)
  const complete = (p: FacadeProbe) => NOISE_LAYER_GROUPS.every((g) => (p.answered[g.id] ?? 0) > 0);
  const usable = exposed.filter(complete);
  const notes_de: string[] = [];
  if (usable.length < exposed.length) notes_de.push(`Lärm: ${exposed.length - usable.length} von ${exposed.length} Außenfassaden ohne vollständige Kartenabfrage – dort gelten die bisherigen Annahmen.`);

  // je Blockseite: Kartenwerte (Maximum über Abschnitte), Art (Hof nur, wenn alle Abschnitte der Seite Hof sind)
  interface Side { block: number; side: FacadeSide; kind: Kind; map: SourceLevels; mapped: boolean; points: number; segs: number }
  const sides = new Map<string, Side>();
  for (const p of probes) {
    const k = sideKey(p.f.blockIndex, p.f.side);
    const s = sides.get(k) ?? { block: p.f.blockIndex, side: p.f.side, kind: 'hof' as Kind, map: {}, mapped: false, points: 0, segs: 0 };
    s.segs++;
    if (p.kind === 'exposed') {
      s.kind = 'exposed';
      if (usable.includes(p)) {
        s.mapped = true;
        s.points += p.points.length;
        mergeLevels(s.map, p.levels);
      }
    }
    sides.set(k, s);
  }

  // Bezugswerte: lauteste Außenfassade des Gebäudes (Hof) bzw. des Blocks (Rückseite/Stirnseite) je Quelle und Größe
  const dbOf = (lv: SourceLevels, s: NoiseSource, m: NoiseMetric) => lv[s]?.[m]?.db;
  const maxOver = (list: readonly Side[], s: NoiseSource, m: NoiseMetric): number | undefined => {
    let best: number | undefined;
    for (const x of list) {
      const v = dbOf(x.map, s, m);
      if (v !== undefined && (best === undefined || v > best)) best = v;
    }
    return best;
  };
  const exposedMapped = [...sides.values()].filter((s) => s.kind === 'exposed' && s.mapped);
  const anyMapped = exposedMapped.some((s) => SOURCES.some((src) => s.map[src]));

  const blocks = new Map<number, BlockEnvironment>();
  for (const s of [...sides.values()].sort((a, b) => a.block - b.block || (a.side < b.side ? -1 : 1))) {
    if (!anyMapped) break;
    const levels: SideDb = {};
    let shielding: { kind: 'hof' | 'rueckseite' | 'stirnseite'; db: number; ref_de: string } | null = null;
    if (s.kind === 'hof') {
      // Hof: Kartenwerte nie übernehmen – lauteste Außenfassade des Gebäudes − 20 dB
      for (const src of SOURCES) {
        for (const m of ['lden', 'lnight'] as const) {
          const ref = maxOver(exposedMapped, src, m);
          if (ref !== undefined) (levels[src] ??= {})[m] = ref - SHIELDING_DB.hof;
        }
      }
      shielding = { kind: 'hof', db: -SHIELDING_DB.hof, ref_de: 'lauteste Außenfassade des Gebäudes' };
    } else {
      if (!s.mapped) continue;
      const long = s.side === 'left' || s.side === 'right';
      // zugewandte Seite: die andere Längsseite (Rückseite) bzw. die Längsseiten des Blocks (Stirnseite)
      const peers = exposedMapped.filter((x) => x.block === s.block && x !== s && (x.side === 'left' || x.side === 'right'));
      const cut = long ? SHIELDING_DB.rueckseite : SHIELDING_DB.stirnseite;
      for (const src of SOURCES) {
        for (const m of ['lden', 'lnight'] as const) {
          const own0 = dbOf(s.map, src, m);
          const front = maxOver(peers, src, m);
          let v = own0;
          // Rückseite/Stirnseite: zeigt die Karte hier eine niedrigere Klasse (oder nichts) als an der zugewandten Seite, stammt
          // der Wert von dort – der Neubau schirmt ab (−10/−3 dB); gleiche oder höhere Klasse = eigene Quelle auf dieser Seite
          if (front !== undefined && (own0 === undefined || own0 < front)) {
            v = Math.min(own0 ?? MAP_THRESHOLD_DB[m] - 1, front - cut);
            shielding = { kind: long ? 'rueckseite' : 'stirnseite', db: -cut, ref_de: long ? 'gegenüberliegende Längsseite' : 'lauteste Längsseite des Blocks' };
          }
          if (v !== undefined) {
            const e = (levels[src] ??= {});
            e[m] = v;
            const cls = s.map[src]?.[m];
            if (cls && v === own0) e[m === 'lden' ? 'ldenClass' : 'lnightClass'] = cls.open ? `≥ ${cls.lo}` : `${cls.lo}–${cls.hi}`;
          }
        }
      }
    }
    // unter der Kartierungsschwelle (nur eine Größe kartiert): Schwelle − 1 dB ansetzen
    for (const src of SOURCES) {
      const e = levels[src];
      if (!e) continue;
      for (const m of ['lden', 'lnight'] as const) {
        if (e[m] === undefined) {
          e[m] = MAP_THRESHOLD_DB[m] - 1;
          (e.assumed ??= []).push(m);
        }
      }
    }
    const la = laOfSide(levels);
    if (!la) continue;
    const lpb = lpbOfLa(la.la);
    const parts = SOURCES.filter((src) => levels[src]).map((src) => `${SOURCE_DE[src]} Lden ${fmt(levels[src]!.lden!)}/Lnight ${fmt(levels[src]!.lnight!)}`);
    const shDe = shielding ? `, ${shielding.kind === 'hof' ? 'Hofseite' : shielding.kind === 'rueckseite' ? 'Rückseite' : 'Stirnseite'} ${shielding.db} dB (Näherung)` : '';
    const value: SideNoise = {
      levelDbA: la.la,
      ...(la.lnight !== null ? { levelNightDbA: la.lnight } : {}),
      ...(la.lden !== null ? { levelDenDbA: la.lden } : {}),
      lpb,
      class: classOfLpb(lpb),
      source_de: `Lärmkarte UBA 2022: ${parts.join(', ')}${shDe}; La ${fmt(la.la)} dB (LPB ${lpb}), orientierend`,
      detail: {
        kind: s.kind,
        sources: levels,
        laPerSource: la.perSource,
        la: la.la,
        lnight: la.lnight,
        lden: la.lden,
        lpb,
        rwGesDb: Math.max(K_RAUMART_DB, Math.ceil(la.la - K_RAUMART_DB)),
        shielding,
        points: s.points,
        segments: s.segs,
        note_de: 'orientierend, ersetzt kein Gutachten',
      },
    };
    const be = blocks.get(s.block) ?? { blockIndex: s.block, sideNoise: {} };
    be.sideNoise![s.side] = value;
    blocks.set(s.block, be);
  }
  if (!anyMapped && usable.length) notes_de.push('Lärm: an den Außenfassaden nichts kartiert (unter der Kartierungsschwelle oder nicht kartierte Straßen) – es gelten die bisherigen Annahmen, nicht „ruhig“.');
  notes_de.push(NOISE_DISCLAIMER_DE);
  const value = [...blocks.values()].sort((a, b) => a.blockIndex - b.blockIndex);
  return { ...(value.length ? { value } : {}), sources, notes_de };
}

const fmt = (v: number) => (Math.round(v * 10) / 10).toLocaleString('de-DE');
