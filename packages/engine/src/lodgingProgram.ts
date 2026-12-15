/**
 * Raumprogramm für Hotel und Wohnheim (Dok. 121 §15.Ω, 16.12.2026): Soll-Ist des Programms gegen die erzeugten Zimmergrundrisse
 * (lodgingRooms.ts) statt einer Platzierung in Büro-Zonen. Zimmer werden nach Art gezählt – Standard, Suite/Zweier-Apartment,
 * barrierefrei – und je Programmzeile der Größe nach den Zimmern derselben Art zugeordnet (Ist = Zimmer + Bad). Gemeinschaftsräume
 * (Lobby, Frühstück, Tagungsraum, Küche, Gepäck, WC, Etagenoffice) werden über die Raumart den Räumen im Plan zugeordnet.
 * Zusätzlich: Anteil der Paarzimmer im Programm als Vorschlag für den Zimmermix.
 */
import type { V } from './geometry.js';
import type { OfficeLayout, OfficeRoom } from './officeRooms.js';
import { PROGRAM_AREA_TOL, type ProgramPlace, type ProgramPlanResult } from './programPlan.js';
import type { Program, ProgramRoom } from './program.js';

export type LodgingCategory = 'standard' | 'pair' | 'bf';
export interface LodgingCount { category: LodgingCategory; soll: number; ist: number }
export interface LodgingProgramResult extends ProgramPlanResult {
  /** Zimmer je Art: Soll aus dem Programm, Ist aus den Grundrissen */
  counts: LodgingCount[];
  /** Anteil der Zimmer, die laut Programm Suite bzw. Zweier-Apartment sind (für den Zimmermix, 0…0.6) */
  pairShare: number;
}
export interface LodgingLayoutIn { buildingId: string; floor: number; block: number; layout: OfficeLayout }

/** Art eines Programmzimmers nach seinem Namen */
export function lodgingCategoryOf(name: string): LodgingCategory {
  const n = name.toLowerCase();
  if (/barrierefrei|rollstuhl|\bbf\b|\br\b|accessible/.test(n)) return 'bf';
  if (/suite|familien|zweier|doppelapartment|doppel-apartment|wg|zweibett|2er/.test(n)) return 'pair';
  return 'standard';
}
const categoryOfRoom = (r: OfficeRoom): LodgingCategory | null =>
  r.kind !== 'guest' && r.kind !== 'student' ? null : r.name === 'Suite' || r.name === 'Zweier-Apartment' ? 'pair' : /barrierefrei/.test(r.name ?? '') ? 'bf' : 'standard';

const ringArea = (r: readonly V[]) => {
  let s = 0;
  for (let i = 0; i < r.length; i++) s += r[i]!.x * r[(i + 1) % r.length]!.y - r[(i + 1) % r.length]!.x * r[i]!.y;
  return Math.abs(s / 2);
};

/** Räume im Plan, die eine Programmzeile (Nicht-Zimmer) aufnehmen können, nach Raumart */
function serves(raumart: string | undefined, name: string, r: OfficeRoom): boolean {
  const rn = (r.name ?? '').toLowerCase();
  switch (raumart) {
    case 'FOYER': return r.kind === 'lobby';
    case 'SPEISEN': return r.kind === 'breakfast' || /frühstück|restaurant|speise/.test(rn);
    case 'BESPRECHUNG': return r.kind === 'meeting' || /tagung|seminar|besprech/.test(rn);
    case 'KUECHE': case 'TEEKUECHE': return r.kind === 'kitchen' || /küche/.test(rn);
    case 'SANITAER': return r.kind === 'wc' || /\bwc\b/i.test(r.name ?? '');
    case 'LAGER': return r.kind === 'storage' || /gepäck|lager|wäsche|waschküche/.test(rn);
    case 'PERSONAL': case 'TECHNIK': case 'COPY': case 'SONDER': case undefined: return r.kind === 'service' || r.kind === 'common' || (r.kind === 'program' && /etagenoffice|personal|technik/.test(rn));
    case 'GRUPPENRAUM': return r.kind === 'common';
    default: return r.kind === 'common' && /gemeinschaft/.test(name.toLowerCase());
  }
}

export function lodgingProgramFit(p: Program, lays: readonly LodgingLayoutIn[]): LodgingProgramResult {
  // Ist-Zimmer: Hauptraum + Bad derselben Einheit
  type Ist = { area: number; window: boolean; floor: number; buildingId: string; block: number; used: boolean };
  const rooms: Record<LodgingCategory, Ist[]> = { standard: [], pair: [], bf: [] };
  const others: (Ist & { room: OfficeRoom })[] = [];
  for (const L of lays) {
    const bath = new Map<number, number>();
    for (const r of L.layout.rooms) if (r.kind === 'bath') bath.set(r.unit, (bath.get(r.unit) ?? 0) + ringArea(r.ring));
    for (const r of L.layout.rooms) {
      const c = categoryOfRoom(r);
      const base = { window: r.window, floor: L.floor, buildingId: L.buildingId, block: L.block, used: false };
      if (c) rooms[c].push({ ...base, area: ringArea(r.ring) + (bath.get(r.unit) ?? 0) });
      else if (r.kind !== 'corridor' && r.kind !== 'bath') others.push({ ...base, area: ringArea(r.ring), room: r });
    }
  }
  for (const c of Object.keys(rooms) as LodgingCategory[]) rooms[c].sort((a, b) => b.area - a.area);
  others.sort((a, b) => b.area - a.area);
  const places: ProgramPlace[] = [];
  const soll: Record<LodgingCategory, number> = { standard: 0, pair: 0, bf: 0 };
  const place = (r: ProgramRoom, nr: number, ist: Ist | null) => {
    const need = r.tageslicht ?? true;
    const areaOk = !!ist && Math.abs(ist.area - r.flaecheM2) <= PROGRAM_AREA_TOL * r.flaecheM2 + 1e-6;
    const daylight = !!ist && ist.window;
    places.push({
      key: `${r.id}#${nr}`, roomId: r.id, nr, name: r.name, bereich: r.bereich, ...(r.raumart ? { raumart: r.raumart } : {}),
      soll: r.flaecheM2, ist: ist ? Math.round(ist.area * 10) / 10 : null, floor: ist?.floor ?? null, buildingId: ist?.buildingId ?? null, block: ist?.block ?? null,
      daylightNeed: need, daylight, areaOk, edgesOk: true, ok: !!ist && areaOk && (!need || daylight)
    });
  };
  // Zimmer zuerst, je Art getrennt (ein BF-Zimmer zählt nie als Standardzimmer und umgekehrt)
  const guest = p.rooms.filter((r) => r.raumart === 'GASTZIMMER').sort((a, b) => b.flaecheM2 - a.flaecheM2);
  for (const r of guest) {
    const c = lodgingCategoryOf(r.name);
    soll[c] += r.anzahl;
    for (let nr = 1; nr <= r.anzahl; nr++) {
      // das Zimmer derselben Art, das der Sollfläche am nächsten kommt
      const ist = rooms[c].filter((x) => !x.used).sort((x, y) => Math.abs(x.area - r.flaecheM2) - Math.abs(y.area - r.flaecheM2))[0] ?? null;
      if (ist) ist.used = true;
      place(r, nr, ist);
    }
  }
  // Gemeinschaftsräume
  for (const r of p.rooms.filter((x) => x.raumart !== 'GASTZIMMER' && x.raumart !== 'VERKEHR')) {
    for (let nr = 1; nr <= r.anzahl; nr++) {
      const cand = others.filter((x) => !x.used && serves(r.raumart, r.name, x.room));
      const ist = cand.sort((a, b) => Math.abs(a.area - r.flaecheM2) - Math.abs(b.area - r.flaecheM2))[0] ?? null;
      if (ist) ist.used = true;
      place(r, nr, ist);
    }
  }
  const n = places.length || 1;
  const withNeed = places.filter((x) => x.daylightNeed);
  const counts: LodgingCount[] = (['standard', 'pair', 'bf'] as const).map((c) => ({ category: c, soll: soll[c], ist: rooms[c].length }));
  const totalSoll = soll.standard + soll.pair + soll.bf;
  return {
    places,
    edges: [],
    share: places.filter((x) => x.ok).length / n,
    areaShare: places.filter((x) => x.areaOk).length / n,
    daylightShare: withNeed.length ? withNeed.filter((x) => x.daylight).length / withNeed.length : 1,
    edgeShare: 1,
    unplaced: places.filter((x) => x.ist === null).map((x) => x.key),
    tooBig: [],
    layouts: new Map(),
    counts,
    pairShare: totalSoll ? Math.min(0.6, Math.round(((2 * soll.pair) / (totalSoll + soll.pair)) * 100) / 100) : 0
  };
}
