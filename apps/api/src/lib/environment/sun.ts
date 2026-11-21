// Anbieter Besonnung/Tageslicht (Dok. 49, Paket U2, Regel UMW-B5): mögliche Sonnenstunden am 21.3. und 17.1. und Vertical
// Sky Component je Fassadenabschnitt und Geschoss, mit Verschattung durch die Umgebungsgebäude des Projekts und die eigenen
// Baukörper aller Blöcke. Dieselbe Rechnung wie die Sonnenanalyse der App (@plotra/engine/sun: Sonnenstand NOAA,
// Höhenraster 1 m, Ray-Marching, 10-min-Schritte).
//
// Zählung: die Werte für den Generator (hours21Mar, hours17Jan) sind die Besonnungsdauer nach DIN 5034-1:2011-07, 3.6
// (Sonne mindestens 6° über dem Horizont), weil der Generator sie mit den Normschwellen vergleicht (UMW-B6: 1,5 h, DIN 5034-1
// 4.4: 4 h am 21.3., 1 h am 17.1.). Die astronomisch möglichen Stunden (Sonne über 0,5°, wie die Anzeige der App) stehen je
// Geschoss in der Herleitung (`detail`, Felder hours21MarAstro/hours17JanAstro); sie liegen bei freier Sicht am 21.3. rund
// 1 h, am 17.1. rund 1,3 h über der DIN-Zählung.
//
// Wert einer Seite: je Mittellinien-Segment das ungünstigste Wohngeschoss (Geschosse ab FacadeSegment.zFirst), Mittel über
// die Probepunkte des Abschnitts (alle 3 m, 0,35 m vor der Fassade, 1,5 m über Fußboden); die Seite selbst als
// längengewichtetes Mittel ihrer Abschnitte, die Abschnitte einzeln in `bySeg` mit ihrer Lage (Kante → Label im Generator).
// Ohne Umgebungsgebäude (nicht geladen) rechnet der Anbieter nur mit den eigenen Baukörpern und den übrigen Gebäuden des
// Szenarios (EnvQuery.own): Innenhof, eigene Flügel und Nachbarblöcke verschatten auch dann, die Werte sind aber zu günstig,
// soweit Nachbarn fehlen – Quelle und Hinweis sagen das. EV-13 bleibt Rückfall nur ohne jeden Baukörper.
// Orientierend, ersetzt kein Besonnungsgutachten (DIN EN 17037).

import { facadeSun, type FacadeFloorSun, type FacadeProbe } from '@plotra/engine/sun';
import type { BlockEnvironment, EnvDeps, EnvQuery, FacadeSegment, FacadeSide, ProviderResult, SideSun } from './types.js';

/**
 * 1 = erste Rechnung (Dok. 49, Paket U2); 2 = Zählung nach DIN 5034-1 (Sonne ≥ 6°), Prismen-Unterkante, Nachbargebäude des
 * Szenarios; 3 = ohne Umgebungsgebäude Rechnung mit den eigenen Baukörpern (statt keiner Werte)
 */
export const SUN_REVISION = 3;

/** Höhe des Bezugspunkts über dem Fußboden (Fenstermitte; DIN EN 17037: mindestens 1,2 m) */
export const SUN_WINDOW_Z_M = 1.5;

export const SUN_SOURCE_DE = 'Besonnungsrechnung PLOTRA (21.3./17.1., Umgebungsgebäude und eigene Baukörper) – orientierend, ersetzt kein Gutachten';
export const SUN_SOURCE_OWN_DE =
  'Besonnungsrechnung PLOTRA (21.3./17.1., nur eigene Baukörper und Gebäude des Szenarios – Umgebungsgebäude nicht geladen, Werte eher zu günstig) – orientierend, ersetzt kein Gutachten';
export const SUN_ATTRIBUTION_OWN = 'Sonnenstand nach NOAA';
export const SUN_ATTRIBUTION =
  'Sonnenstand nach NOAA; Umgebungsgebäude © Mapbox, © OpenStreetMap-Mitwirkende (ODbL), in Sachsen 3D-Stadtmodell LoD2 © GeoSN, dl-de/by-2-0';

const r1 = (v: number): number => Math.round(v * 10) / 10;

/** Fußbodenhöhen über Gelände je Geschoss (EG 0, 1. OG = Höhe EG, dann Geschosshöhe) */
export function floorLevels(f: Pick<FacadeSegment, 'numberOfFloors' | 'zFirst' | 'zTop' | 'floorHeight'>): number[] {
  const n = Math.max(1, f.numberOfFloors);
  const ffh = n > 1 ? f.zTop - (n - 1) * f.floorHeight : f.zTop;
  return Array.from({ length: n }, (_, k) => (k === 0 ? 0 : ffh + (k - 1) * f.floorHeight));
}

interface SegValue {
  seg: number;
  center?: { a: { x: number; y: number }; b: { x: number; y: number } };
  len: number;
  hours21Mar: number;
  hours17Jan: number;
  vscPct: number;
  floors: { floor: number; z: number; hours21Mar: number; hours17Jan: number; hours21MarAstro: number; hours21MarAstroMin: number; hours21MarAstroMax: number; hours17JanAstro: number; vscPct: number; residential: boolean }[];
}

/** Ungünstigstes Wohngeschoss je Kennwert; ohne Wohngeschoss mit gültigem Punkt null */
function segValue(f: FacadeSegment, rows: FacadeFloorSun[]): SegValue | null {
  if (!rows.length) return null;
  const levels = floorLevels(f);
  const floors = rows.map((r, k) => ({
    floor: k,
    z: r.z,
    hours21Mar: r.hours21MarDin,
    hours17Jan: r.hours17JanDin,
    hours21MarAstro: r.hours21Mar,
    hours21MarAstroMin: r.hours21MarMin,
    hours21MarAstroMax: r.hours21MarMax,
    hours17JanAstro: r.hours17Jan,
    vscPct: r.vscPct,
    residential: (levels[k] ?? 0) >= f.zFirst - 1e-6,
  }));
  const res = floors.filter((x) => x.residential);
  const use = res.length ? res : floors;
  return {
    seg: f.seg,
    ...(f.center ? { center: f.center } : {}),
    len: Math.hypot(f.b.x - f.a.x, f.b.y - f.a.y),
    hours21Mar: Math.min(...use.map((x) => x.hours21Mar)),
    hours17Jan: Math.min(...use.map((x) => x.hours17Jan)),
    vscPct: Math.min(...use.map((x) => x.vscPct)),
    floors,
  };
}

/** Wert einer Seite aus ihren Abschnitten: längengewichtetes Mittel, Abschnitte einzeln in bySeg */
function sideValue(segs: SegValue[], sourceDe: string): SideSun {
  const total = segs.reduce((s, x) => s + x.len, 0) || 1;
  const w = (k: 'hours21Mar' | 'hours17Jan' | 'vscPct') => r1(segs.reduce((s, x) => s + x[k] * x.len, 0) / total);
  const out: SideSun = { hours21Mar: w('hours21Mar'), hours17Jan: w('hours17Jan'), vscPct: w('vscPct'), source_de: sourceDe };
  const withCenter = segs.filter((s) => s.center);
  if (withCenter.length > 1) out.bySeg = withCenter.map((s) => ({ a: s.center!.a, b: s.center!.b, hours21Mar: r1(s.hours21Mar), hours17Jan: r1(s.hours17Jan), vscPct: r1(s.vscPct) }));
  out.detail = {
    verfahren: 'je Abschnitt ungünstigstes Wohngeschoss (Mittel der Probepunkte), Seite längengewichtet; Stunden nach DIN 5034-1 (Sonne ≥ 6°), *Astro = Sonne über 0,5° wie die App-Anzeige',
    abschnitte: segs.map((s) => ({ seg: s.seg, laengeM: r1(s.len), geschosse: s.floors })),
  };
  return out;
}

export async function sunForFacades(q: EnvQuery, _deps: EnvDeps): Promise<ProviderResult<BlockEnvironment[]>> {
  const withContext = q.context.length > 0;
  const sourceDe = withContext ? SUN_SOURCE_DE : SUN_SOURCE_OWN_DE;
  const source = { id: 'sun', name_de: sourceDe, attribution: withContext ? SUN_ATTRIBUTION : SUN_ATTRIBUTION_OWN, ok: true };
  if (!q.facades.length) return { sources: [] };
  if (!withContext && !q.own.length) {
    return { sources: [source], notes_de: ['Besonnung: weder Umgebungsgebäude noch eigene Baukörper – im Grundriss gilt die Näherung je Himmelsrichtung (EV-13).'] };
  }
  const probes: FacadeProbe[] = q.facades.map((f) => ({ a: f.a, b: f.b, outward: f.outward, heights: floorLevels(f).map((z) => z + SUN_WINDOW_Z_M) }));
  const prisms = [...q.context.map((c) => ({ polygon: c.polygon, height: c.height })), ...q.own.map((c) => ({ polygon: c.polygon, height: c.height, ...(c.base ? { base: c.base } : {}), scenario: true }))];
  const t0 = Date.now();
  const rows = facadeSun(probes, prisms, { lat: q.ref[1], lon: q.ref[0] });
  const ms = Date.now() - t0;

  const byBlock = new Map<number, Map<FacadeSide, SegValue[]>>();
  q.facades.forEach((f, i) => {
    const sides = byBlock.get(f.blockIndex) ?? new Map<FacadeSide, SegValue[]>();
    byBlock.set(f.blockIndex, sides);
    const e = sides.get(f.side) ?? [];
    sides.set(f.side, e);
    const v = segValue(f, rows[i]!);
    if (v) e.push(v);
  });
  const blocks: BlockEnvironment[] = [];
  for (const [blockIndex, sides] of [...byBlock.entries()].sort((a, b) => a[0] - b[0])) {
    const sideSun: BlockEnvironment['sideSun'] = {};
    for (const [side, e] of sides) if (e.length) sideSun[side] = sideValue(e, sourceDe);
    if (Object.keys(sideSun).length) blocks.push({ blockIndex, sideSun });
  }
  const notes = [`Besonnung: ${q.facades.length} Fassadenabschnitte, ${q.context.length} Umgebungsgebäude, ${q.own.length} eigene/Szenario-Baukörper, ${ms} ms.`];
  if (!withContext) notes.push('Besonnung: keine Umgebungsgebäude geladen – verschattet nur durch eigene Baukörper und Gebäude des Szenarios, Werte eher zu günstig.');
  return { value: blocks, sources: [source], notes_de: notes };
}
