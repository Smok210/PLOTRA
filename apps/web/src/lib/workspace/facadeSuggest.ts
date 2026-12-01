// Stil passend zum Ort (Dok. 76 §21): aus dem Bundesland und der Nachbarbebauung (Umgebungsgebäude, Höhe und Dichte im Umkreis)
// drei Stile vorschlagen, die nebeneinander gezeigt werden. Faustregeln der frühen Planung, keine Gestaltungssatzung: Backstein
// im Norden, Putz im Süden, Gründerzeit-Putz mit Gliederung in dichten Altbauvierteln, Holz in lockerer, niedriger Umgebung,
// Metall und Beton bei hohen Nachbarn. Derselbe Vorschlag gilt beim ersten Generieren (store.svelte.ts, mergeGenerated).

import { FACADE_STYLES, styleOf, type FacadeDesign } from '../scene/facadeDesign';
import type { LandCode } from './siteDefaults';

type PtM = { x: number; y: number };

export interface SiteFacts {
  land: LandCode | null;
  /** Gebäude im Umkreis */
  neighbours: number;
  /** mittlere Höhe (nach Grundfläche gewichtet), m */
  meanHeight: number;
  /** bebauter Anteil des Umkreises (0 … 1) */
  coverage: number;
}

/** Umkreis für die Nachbarbebauung (m) */
export const SITE_RADIUS = 120;

const area = (r: readonly PtM[]) => Math.abs(r.reduce((s, p, i) => s + p.x * r[(i + 1) % r.length]!.y - r[(i + 1) % r.length]!.x * p.y, 0)) / 2;
const centre = (r: readonly PtM[]): PtM => ({ x: r.reduce((s, p) => s + p.x, 0) / r.length, y: r.reduce((s, p) => s + p.y, 0) / r.length });

/** Kennwerte der Umgebung eines Punkts; `own` = Kennungen eigener Gebäude, die nicht zählen */
export function siteFacts(at: PtM, solids: readonly { polygon: readonly PtM[]; height: number }[], land: LandCode | null): SiteFacts {
  let n = 0, a = 0, ah = 0;
  for (const s of solids) {
    if (s.polygon.length < 3) continue;
    const c = centre(s.polygon);
    if (Math.hypot(c.x - at.x, c.y - at.y) > SITE_RADIUS) continue;
    const f = area(s.polygon);
    n++;
    a += f;
    ah += f * s.height;
  }
  return { land, neighbours: n, meanHeight: a > 0 ? ah / a : 0, coverage: Math.min(1, a / (Math.PI * SITE_RADIUS * SITE_RADIUS)) };
}

const NORTH: readonly LandCode[] = ['HH', 'HB', 'SH', 'NI', 'MV'] as LandCode[];
const WEST: readonly LandCode[] = ['NW'] as LandCode[];
const EAST: readonly LandCode[] = ['SN', 'ST', 'TH', 'BE', 'BB'] as LandCode[];
const SOUTH: readonly LandCode[] = ['BY', 'BW'] as LandCode[];
const CENTRE: readonly LandCode[] = ['HE', 'RP', 'SL'] as LandCode[];

export type SiteCharacter = 'dense' | 'low' | 'tall' | 'mixed' | 'unknown';
export function characterOf(f: SiteFacts): SiteCharacter {
  if (f.neighbours < 3) return 'unknown';
  if (f.meanHeight > 24) return 'tall';
  if (f.coverage > 0.28 && f.meanHeight >= 11) return 'dense';
  if (f.meanHeight < 9.5) return 'low';
  return 'mixed';
}

const TIMBER: ReadonlySet<string> = new Set(['timber', 'timber_grey']);

export interface StyleSuggestion { id: string; score: number }

/** drei Stile mit verschiedenen Wandmaterialien, bester zuerst; `highRise`: ohne Holzfassaden (Außenwände nichtbrennbar, Dok. 81) */
export function suggestStyles(f: SiteFacts, highRise = false): StyleSuggestion[] {
  const sc: Record<string, number> = Object.fromEntries(FACADE_STYLES.map((s, i) => [s.id, -i * 0.01]));
  const add = (v: Record<string, number>) => { for (const [k, x] of Object.entries(v)) sc[k] = (sc[k] ?? 0) + x; };
  const l = f.land;
  if (l && NORTH.includes(l)) add({ brick: 3, brick_dark: 2.5, brick_light: 2, brick_arched: 1.5, top_metal: 1 });
  else if (l && WEST.includes(l)) add({ brick: 2, brick_light: 2, base_brick: 1.5, render: 1 });
  else if (l && EAST.includes(l)) add({ classic: 2.5, surround: 2, render: 1.5, base_brick: 1 });
  else if (l && SOUTH.includes(l)) add({ render: 2.5, timber: 2, surround: 1.5, render_sage: 1.5 });
  else if (l && CENTRE.includes(l)) add({ render: 2, surround: 1.5, brick_light: 1, stone: 1 });
  else add({ render: 1 });
  const ch = characterOf(f);
  if (ch === 'dense') add({ classic: 2, surround: 1.5, base_brick: 1.5, brick_arched: 1 });
  else if (ch === 'low') add({ timber: 1.5, timber_grey: 1.5, render_sage: 1, brick_light: 1 });
  else if (ch === 'tall') add({ metal: 2, concrete: 2, top_metal: 1 });
  else if (ch === 'mixed') add({ render: 0.8, base_brick: 0.8, brick_light: 0.5 });
  const out: StyleSuggestion[] = [];
  const walls = new Set<string>();
  for (const [id, score] of Object.entries(sc).sort((a, b) => b[1] - a[1])) {
    const w = styleOf(id).wall;
    if (walls.has(w) || (highRise && TIMBER.has(w))) continue;
    walls.add(w);
    out.push({ id, score });
    if (out.length === 3) break;
  }
  return out;
}

/** Gestaltung eines vorgeschlagenen Stils (mit seiner eigenen Ordnung), wie beim Wählen in der einfachen Ansicht */
export function designOfStyle(id: string, keep: FacadeDesign = {}): FacadeDesign {
  const st = styleOf(id);
  const k = Object.fromEntries((['shade', 'noise', 'pv', 'terrace', 'corner', 'entrance'] as const).flatMap((x) => (keep[x] ? [[x, structuredClone(keep[x])]] : [])));
  return { style: st.id, ...(st.preset ? structuredClone(st.preset) : {}), ...k };
}

/** Satz für die einfache Ansicht: was der Vorschlag über die Umgebung weiß (Übersetzungsschlüssel und Werte); Land hängt der Aufrufer an */
export function siteNote(f: SiteFacts): { key: string; params: Record<string, number> } {
  const ch = characterOf(f);
  const key = {
    unknown: 'No neighbouring buildings loaded',
    dense: 'Dense surroundings, about {h} m high',
    low: 'Low surroundings, about {h} m high',
    tall: 'Tall surroundings, about {h} m high',
    mixed: 'Mixed surroundings, about {h} m high',
  }[ch];
  return { key, params: { h: Math.round(f.meanHeight) } };
}
