/**
 * Grundriss-Dienst: nimmt Grundriss-Aufträge je Gebäude an, rechnet sie nacheinander im Rechen-Pool von
 * `@plotra/floorplan` (worker_threads), meldet den Fortschritt per socket.io und speichert Ergebnisse im Cache.
 *
 * - Ein Auftrag = ein Gebäude, ein Block nach dem anderen (der Pool verteilt innerhalb eines Blocks auf alle Kerne).
 * - Cache: Schlüssel = sha256(Generatorstand + Blockeingabe); Inhalt = DTO in Plan-Metern, beim Ausliefern in die
 *   Lage des Blocks verschoben. Gleiche Blöcke an anderer Stelle treffen also denselben Eintrag.
 *   Abgebrochene Läufe (Sicherheitsbremse) werden nicht gespeichert.
 * - Aufträge liegen im Speicher (1 h nach Abschluss gelöscht); Ergebnisse überdauern über den Cache.
 */
import { mitreWarp } from '@plotra/engine/mitre';
import { reliefDTO } from '@plotra/engine/relief';
import { reliefPlanModel } from '@plotra/planedit/planRelief';
import { coverDTO } from '@plotra/engine/decompose';
import { STAFFEL_BLOCK, STAFFEL_MIX, staffelFanBuilding, staffelMixFor, staffelPlanBuilding } from '@plotra/engine/staffel';
import crypto from 'node:crypto';
import type { Ctx } from '../context.js';
import { nowIso } from './ids.js';
import type { NoiseMapStatus } from './environment/types.js';
import type { JobWind, WindSource } from './environment/wind.js';
import type { PlanCheckModule } from './planCheck.js';
import type { LearnedInfo, LearnedPrefs } from './learning.js';
import { recordJobPatternUsage } from './patternLearning.js';

/* ---------------- Schnittstelle zu @plotra/floorplan (dynamisch geladen, wie die Engine) ---------------- */

type Pt = { x: number; y: number };
export interface FloorplanBlockGeometry { centerline: Pt[]; width: number; numberOfFloors: number; firstFloorHeight: number; floorHeight: number; [k: string]: unknown }
export interface FloorplanVariantDTO { key: string; aborted: boolean; [k: string]: unknown }
export interface FloorplanDTO { schema: string; buildingId: string; blockIndex: number; variants: FloorplanVariantDTO[]; notice_de: string | null; attribution: string | null }
interface GenResultLike { variants: unknown[]; stats: { safetyBrakeHit?: boolean; candidates?: number; skeletons?: number } }
interface HandleLike { result: Promise<GenResultLike>; onProgress(cb: (p: { phase: string; jobsDone: number; jobsTotal: number; partial?: GenResultLike }) => void): () => void; cancel(): void }
interface GeneratorLike { generate(input: unknown, ro?: { accept?: (v: any) => boolean }): HandleLike; dispose(): void }

/**
 * Landesrecht-Profile, die der Dienst annimmt (= Blöcke in state-profiles.json des Generators, `stateProfileIds()`): alle 16
 * Länder (Sachsen und Bayern seit 2026-11, die übrigen 14 seit 29.11.2026) und die Musterbauordnung (Rückfall für Standorte ohne
 * erkanntes Land, Nutzerentscheidung 17.11.2026). Ein Profil wird hier und in der App (siteDefaults.ts) eingetragen – siehe
 * packages/floorplan/docs/landesprofil-anlegen.md.
 */
export const LEGAL_STATES = ['BW', 'BY', 'BE', 'BB', 'HB', 'HH', 'HE', 'MV', 'NI', 'NW', 'RP', 'SL', 'SN', 'ST', 'SH', 'TH', 'MBO'] as const;
export type LegalState = (typeof LEGAL_STATES)[number];

export interface FloorplanModule {
  blocksOfBuilding(b: unknown): FloorplanBlockGeometry[];
  /** ein oder mehrere Eingaben je Block (schiefe Ecken werden in gerade Teilstücke geteilt) */
  blockToGenInputs(block: FloorplanBlockGeometry, project: unknown): { ok: true; parts: { input: unknown; frame: unknown; skew?: unknown[] }[]; split: boolean; skewed?: boolean; quietRetry?: boolean; reserved?: boolean } | { ok: false; reason_de: string };
  /** Erschließungsanteil (Diele + Flur je Wohnung, größter Wert der ersten Variante); optional (ältere Pakete: keine Auswahl danach) */
  planCirculationShare?(plan: FloorplanDTO): number;
  combinePlans(plans: FloorplanDTO[], ctx: { buildingId: string; blockIndex: number; attribution: string | null }): FloorplanDTO;
  createServerGenerator(o?: { workers?: number; deriveStorePath?: string }): GeneratorLike;
  resultToDTO(r: GenResultLike, frame: unknown, ctx: { buildingId: string; blockIndex: number; attribution: string | null; maxVariants?: number }): FloorplanDTO;
  placeDTO<T>(dto: T, frame: unknown, skew?: unknown[]): T;
  /** Bauteilmodell durch eine Abbildung des Gebäuderahmens (Gelenk-Scherung); optional (ältere Pakete: Modell bleibt rechteckig) */
  warpModel?<M>(md: M, f: (p: Pt) => Pt): M;
  /** Filter der Kandidaten vor der Auswahl (schiefe Ecken: nur Varianten, die sich regelsicher zurückdrehen lassen); optional (ältere Pakete) */
  skewAcceptor?(frame: unknown, skew: unknown[] | undefined): ((v: any) => boolean) | null;
  attributionText(): string | null;
  generatorVersion(): string;
  /** Musterverzeichnis für die Bibliotheksansicht (nur Lesen); optional (ältere Pakete) */
  patternCatalog?(): unknown;
  IDENTITY_FRAME: unknown;
  /** Prüfteile für bearbeitete Grundrisse (lib/planCheck.ts); optional (ältere Pakete: Prüfung nicht verfügbar) */
  checkPlanDTO?: PlanCheckModule['checkPlanDTO'];
  narrowStrips?: PlanCheckModule['narrowStrips'];
  initData?: PlanCheckModule['initData'];
  stateLaw?: PlanCheckModule['stateLaw'];
  /** eigene Wohnungsmuster (Assistent, Nutzer 29.11.2026); optional (ältere Pakete) */
  customPatternFromSpec?(spec: unknown, author?: string): { ok: boolean; pattern: (Record<string, unknown> & { id: string; label_de: string; unitTypes: string[] }) | null; errors: string[] };
  benchCustomPattern?(pattern: unknown, state?: string): Record<string, unknown> & { bound: boolean; passes: boolean; derived: number; applicable: number };
  customPatternGuide?(unitType?: string): unknown;
  validCustomPatterns?(list: unknown): { id: string }[];
  /** Muster aus Plan (Dok. 131 Stufe 2); optional (ältere Pakete) */
  planPatternFromRequest?(raw: unknown): { ok: boolean; errors: string[]; pattern: (Record<string, unknown> & { id: string; label_de: string; unitTypes: string[] }) | null; reproduced: boolean; maxDevMm: number | null; devByTag: unknown[]; probes: unknown[]; changes: unknown[]; notes_de?: string[] };
  /** Stufe 3: Wohnung aus einer Grundriss-Fassung (Editor) – wie planPatternFromRequest, dazu die Skizzen und das Feld */
  planPatternFromPlan?(raw: unknown): { ok: boolean; errors: string[]; pattern: (Record<string, unknown> & { id: string; label_de: string; unitTypes: string[] }) | null; reproduced: boolean; maxDevMm: number | null; devByTag: unknown[]; probes: unknown[]; changes: unknown[]; notes_de?: string[]; sketchAfter: unknown; sketchBefore: unknown; field: unknown };
  releasePlanPattern?(p: unknown): Record<string, unknown> & { id: string; label_de: string; unitTypes: string[] };
  /** Dok. 131 §18: fast gleiche Muster zusammenführen; optional (ältere Pakete) */
  mergePlanPatterns?(sources: { pattern: unknown; request?: unknown }[], opts?: { label_de?: string; state?: string }): { ok: boolean; errors: string[]; pattern: (Record<string, unknown> & { id: string; label_de: string; unitTypes: string[] }) | null; checks: { id: string; derived: boolean | null; reason_de: string | null }[]; spans: unknown[] };
}

/**
 * Staffelgeschoss eines Solitärs mit Windmühlen-/Kreuzteilung (Dok. 118): die Arme der Fächerteilung des Staffelumrisses als Blöcke
 * STAFFEL_BLOCK + Arm (engine staffelFanBuilding), mit dem Mix des Staffelgeschosses.
 */
function staffelFanJobs(mod: FloorplanModule, req: Pick<JobRequest, 'building'>, settings: Record<string, unknown>): ReturnType<typeof staffelJobs> {
  let sf: ReturnType<typeof staffelFanBuilding> = null;
  try {
    sf = staffelFanBuilding(req.building as never);
  } catch {
    sf = null;
  }
  if (!sf) return { jobs: [], skipped: [] };
  if (sf.skipped.length) return { jobs: [], skipped: sf.skipped.map((x) => ({ blockIndex: STAFFEL_BLOCK + x.blockIndex, reason_de: x.reason_de })) };
  const gs = mod.blocksOfBuilding(sf.building);
  return { jobs: gs.map((geom, i) => ({ blockIndex: STAFFEL_BLOCK + i, geom: { ...geom, noBalconies: true }, settings: { ...settings, mix: STAFFEL_MIX } })), skipped: [] };
}

/**
 * Längste Kette von Ersatzteilungen (Teilung.alt → alt.alt …), die der Dienst je Block nacheinander rechnet, bevor an den Ecken geteilt
 * wird: 4 = Laubengang-Ecke mit drei Ersatzteilungen und der Galerie ohne Kerne und Felder (Regel LG-6a, engine building.ts
 * LG_CORNER_ALTS); die Kette der Tiefe je Schenkel hat höchstens drei (engine MAX_ALT_CHAIN)
 */
const MAX_ALT = 4;
/** Windmühle/Kreuzteilung (Dok. 69 §13–15): Ersatzkette je Wohnung – Türlagen × Platten × Typ, zuletzt mit HWR (höchstens 16 Versuche, floorplan windmill.ts fanArmBlocks) */
const FAN_MAX_ALT = 15;

/** Umweltwerte eines Blocks (Dok. 49): Lärm und Besonnung je Seite, Standortgefahren */
const ENV_FIELDS = ['sideNoise', 'sideSun', 'hazards'] as const;

export function hasEnvironmentValues(g: FloorplanBlockGeometry | undefined): boolean {
  return !!g && ENV_FIELDS.some((k) => g[k] !== undefined);
}

/**
 * Blockgeometrie ohne die Umweltwerte der Kartendienste (Rückfall: wie vor Dok. 49 mit Blockrand-Tags und Projekteinstellungen).
 * `user`: dieselbe Blockgeometrie aus dem Gebäude der Anfrage (vor applyEnvironment) – deren eigene Angaben (manuelle Korrektur
 * der App) bleiben; ohne sie fallen alle Umweltwerte weg.
 */
export function withoutEnvironmentValues(g: FloorplanBlockGeometry, user?: FloorplanBlockGeometry): FloorplanBlockGeometry {
  const out = { ...g };
  for (const k of ENV_FIELDS) {
    if (user?.[k] !== undefined) out[k] = user[k];
    else delete out[k];
  }
  return out;
}

/** Die Kartendienste haben dem Block Umweltwerte hinzugefügt (sonst gibt es keinen Rückfall ohne sie) */
export function addedEnvironmentValues(g: FloorplanBlockGeometry | undefined, user?: FloorplanBlockGeometry): boolean {
  if (!g || !hasEnvironmentValues(g)) return false;
  if (!user) return true;
  return ENV_FIELDS.some((k) => JSON.stringify(g[k]) !== JSON.stringify(user[k]));
}

/**
 * Lärmregel der Teilung einer Stufe (Regel UMW-L12, Teilung.noise): Wohnungen mit Schlafraum nur an der lauten Seite und Schlafräume
 * ohne Fenster zur ruhigen Seite; null ohne Teilung.noise (Regel greift nicht)
 */
type NoiseKey = [number, number];
export function noiseKeyOf(g: FloorplanBlockGeometry | undefined): NoiseKey | null {
  const n = (g?.['teilung'] as { noise?: { loudOnlyBedroomUnits?: number; loudBedrooms?: number } } | undefined)?.noise;
  return n ? [n.loudOnlyBedroomUnits ?? 0, n.loudBedrooms ?? 0] : null;
}

/**
 * Ist der Plan einer Stufe besser als der bisher beste der Kette? Regelkonform vor nicht regelkonform; unter regelkonformen mit Lärmregel
 * an beiden Teilungen (Nutzervorgabe 17.11.2026) zuerst weniger Wohnungen mit Schlafraum nur an der lauten Seite, dann weniger
 * Schlafräume ohne Fenster zur ruhigen Seite, erst dann der kleinere Erschließungsanteil; ohne Lärmregel nur der Anteil. Unter nicht
 * regelkonformen bleibt der erste.
 * Beplante Fläche (`area`, Umriss der ersten Variante) geht unter regelkonformen vor: ein Plan, der einen Teil des Abschnitts auslässt,
 * ist nie der bessere – die freie Suche plante am Staffel-Eckabschnitt nur das Rechteck am Kern und gewann mit dem kleineren
 * Erschließungsanteil, der Schenkel (rund 50 m²) blieb im Blatt leer (Winkelbau, 13.12.2026).
 */
export const STAGE_AREA_TOL = 0.05;
type StageKey = { conform: boolean; share: number; noise: NoiseKey | null; area?: number; sameCores?: boolean };
export function betterStage(cur: StageKey, best: StageKey | undefined): boolean {
  if (!best) return true;
  // Staffelgeschoss (Nutzer 13.12.2026: „Treppen und Aufzug (generell Kerne) sollten in allen Geschossen immer gleich sein!“): ein Plan
  // mit den Kernen des Regelgeschosses geht jedem mit anderem Kern vor – auch einem regelkonformen, die Treppe muss durchlaufen
  if (cur.sameCores !== undefined && best.sameCores !== undefined && cur.sameCores !== best.sameCores) return cur.sameCores;
  if (cur.conform !== best.conform) return cur.conform;
  if (!cur.conform) return false;
  if (cur.area && best.area) {
    if (cur.area < best.area * (1 - STAGE_AREA_TOL)) return false;
    if (best.area < cur.area * (1 - STAGE_AREA_TOL)) return true;
  }
  if (cur.noise && best.noise) {
    if (cur.noise[0] !== best.noise[0]) return cur.noise[0] < best.noise[0];
    if (cur.noise[1] !== best.noise[1]) return cur.noise[1] < best.noise[1];
  }
  return cur.share < best.share - 1e-9;
}

/** Treppe und Aufzug eines Kerns (gebäudelokal, m) – Kernlage des Regelgeschosses für das Staffelgeschoss */
export type CoreLayoutRef = { stair: { x: number; y: number }[]; lift?: { x: number; y: number }[] };
/** Abweichung der Ecken von Treppe und Aufzug gegen das Geschoss darunter (m): nur Rundung – die Lage ist exakt dieselbe */
const CORE_SAME_TOL = 0.05;
/**
 * Hat die erste Variante die Kerne des Geschosses darunter – je Kern Treppe und Aufzug exakt an derselben Stelle (jede Ecke ±5 cm)?
 * undefined ohne Bezug oder ohne Kerne im Plan.
 */
export function sameCoresAsBelow(plan: FloorplanDTO | undefined, ref: readonly CoreLayoutRef[] | undefined): boolean | undefined {
  return variantSameCores(plan?.variants[0], ref);
}

/** Varianten mit den Kernen von unten (variantSameCores) vor den übrigen, sonst in ihrer Reihenfolge; Rangnummern bleiben am Platz */
export function byCoreMatch<V extends FloorplanVariantDTO>(variants: V[], ref: readonly CoreLayoutRef[] | undefined): V[] {
  if (!ref?.length || variants.length < 2) return variants;
  const ok = variants.map((v) => variantSameCores(v, ref) !== false);
  if (ok.every(Boolean) || !ok.some(Boolean)) return variants;
  const order = variants.map((v, i) => ({ v, i })).sort((a, b) => Number(ok[b.i]) - Number(ok[a.i]) || a.i - b.i).map((x) => x.v);
  const ranks = variants.map((v) => (v as { rank?: number }).rank);
  return order.map((v, i) => (ranks[i] !== undefined && (v as { rank?: number }).rank !== undefined ? { ...v, rank: ranks[i] } : v));
}

/**
 * Nur Varianten mit Treppe und Aufzug exakt wie im Geschoss darunter (Nutzer 17.12.2026, Regel für die ganze App: „Die Position der
 * Treppen und Aufzüge müssen in ALLEN Geschossen EXAKT an der gleichen Stelle liegen“) – ein anderes Treppenhaus ist kein schlechterer
 * Rang, sondern unzulässig. Varianten ohne Kerne im Plan (Kern außerhalb des Umrisses) bleiben.
 */
export function onlySameCores<V extends FloorplanVariantDTO>(variants: V[], ref: readonly CoreLayoutRef[] | undefined): V[] {
  if (!ref?.length) return variants;
  return variants.filter((v) => variantSameCores(v, ref) !== false);
}

type XY = { x: number; y: number };
/** Wohnungstyp des Generators → Engine-Typ der Teilung */
const ZI_TO_ENGINE: Record<string, string> = { '1Zi': 'Studio', '2Zi': '1-bed', '3Zi': '2-bed', '4Zi': '3-bed', '5Zi': '4-bed' };
/** Koordinaten näher als dies (m) liegen auf derselben Linie (schiefwinklige Lagepläne, Rundung) */
const BELOW_SNAP_M = 0.3;
/** Kachel schmaler als dies (m) fällt beim Beschneiden weg */
const BELOW_TILE_MIN_M = 1.0;
/** Wohnung darunter, die im Staffelgeschoss weniger als diesen Anteil behält, wird nicht übernommen */
const BELOW_KEEP_SHARE = 0.35;
/** achsparallele Zerlegung eines rechtwinkligen Rings (lokale u/v-Koordinaten) in Streifen-Rechtecke [u0, u1, v0, v1] */
function slabRects(ring: readonly { u: number; v: number }[]): [number, number, number, number][] {
  const us = [...new Set(ring.map((p) => Math.round(p.u * 100) / 100))].sort((a, b) => a - b);
  const out: [number, number, number, number][] = [];
  for (let k = 0; k + 1 < us.length; k++) {
    const u0 = us[k]!, u1 = us[k + 1]!, um = (u0 + u1) / 2;
    const vs: number[] = [];
    for (let i = 0; i < ring.length; i++) {
      const a = ring[i]!, b = ring[(i + 1) % ring.length]!;
      if ((a.u > um) !== (b.u > um)) vs.push(a.v + ((um - a.u) / (b.u - a.u)) * (b.v - a.v));
    }
    vs.sort((a, b) => a - b);
    for (let q = 0; q + 1 < vs.length; q += 2) {
      const prev = out.find((r) => Math.abs(r[1] - u0) < 1e-6 && Math.abs(r[2] - vs[q]!) < 0.02 && Math.abs(r[3] - vs[q + 1]!) < 0.02);
      if (prev) prev[1] = u1;
      else out.push([u0, u1, vs[q]!, vs[q + 1]!]);
    }
  }
  return out;
}
/**
 * Staffelgeschoss aus dem Geschoss darunter (Nutzer 17.12.2026: „Also der unten“ – frei geplant entstanden Dreibünder mit langen
 * Fluren, Bädern an der Fassade und offenen Dielen): Die Teilung des Staffelgeschosses sind die Wohnungen der Variante darunter, auf
 * den zurückgesprungenen Umriss beschnitten – gleiche Wohnungsgrenzen, gleicher Typ, mit Kern und Schächten von unten liegen Bad,
 * Küche und Diele wie darunter, die Räume an der zurückspringenden Fassade werden kürzer. Muster der Bibliothek gehen als
 * patternIds mit (Zonenpläne nicht). Die bisherige Teilung bleibt als Rückfall (`alt`). Nur gerade Abschnitte (Rechteck-Staffel).
 */
export function withBelowUnits(geom: FloorplanBlockGeometry, below: FloorplanVariantDTO | undefined): FloorplanBlockGeometry {
  const units = ((below?.units ?? []) as { unitType: string; polygon: XY[]; patternId?: string }[]).filter((u) => u.polygon.length >= 4 && ZI_TO_ENGINE[u.unitType]);
  const t = geom['teilung'] as { fields?: { coreId: string; rects: XY[][] }[] } | undefined;
  // Achsen aus der längsten Kante des Umrisses (Staffel-Vieleck bzw. Rechteck um eine gerade Mittellinie); jede Kante muss
  // rechtwinklig dazu liegen, sonst bleibt die Engine-Teilung
  const cl = geom.centerline as XY[] | undefined;
  if (!units.length || !t?.fields?.length || !cl?.length) return geom;
  const w = Number(geom['width']);
  const so = (geom['staffel'] as { outline?: XY[] } | undefined)?.outline;
  let outline: XY[];
  if (so?.length) outline = so;
  else if (cl.length === 2 && w > 0) {
    const l = Math.hypot(cl[1]!.x - cl[0]!.x, cl[1]!.y - cl[0]!.y), n = { x: -(cl[1]!.y - cl[0]!.y) / l * (w / 2), y: (cl[1]!.x - cl[0]!.x) / l * (w / 2) };
    outline = [{ x: cl[0]!.x - n.x, y: cl[0]!.y - n.y }, { x: cl[1]!.x - n.x, y: cl[1]!.y - n.y }, { x: cl[1]!.x + n.x, y: cl[1]!.y + n.y }, { x: cl[0]!.x + n.x, y: cl[0]!.y + n.y }];
  } else return geom;
  let k = 0, best = 0;
  for (let i = 0; i < outline.length; i++) {
    const a = outline[i]!, b = outline[(i + 1) % outline.length]!, l = Math.hypot(b.x - a.x, b.y - a.y);
    if (l > best) { best = l; k = i; }
  }
  if (best < 1e-6) return geom;
  const o = outline[k]!, q = outline[(k + 1) % outline.length]!;
  const ex = { x: (q.x - o.x) / best, y: (q.y - o.y) / best };
  const ey = { x: -ex.y, y: ex.x };
  const raw = (p: XY) => ({ u: (p.x - o.x) * ex.x + (p.y - o.y) * ex.y, v: (p.x - o.x) * ey.x + (p.y - o.y) * ey.y });
  const glob = (u: number, v: number): XY => ({ x: o.x + ex.x * u + ey.x * v, y: o.y + ex.y * u + ey.y * v });
  // fast rechtwinklige Gebäude (Lageplan bis ≈ 2°): Koordinaten auf gemeinsame Linien rücken (BELOW_SNAP_M)
  const all = [...outline, ...units.flatMap((u) => u.polygon)].map(raw);
  const lines = (vals: number[]) => {
    const out: number[][] = [];
    for (const x of [...vals].sort((a, b) => a - b)) {
      const last = out[out.length - 1];
      if (last && x - last[last.length - 1]! <= BELOW_SNAP_M) last.push(x);
      else out.push([x]);
    }
    return out.map((g) => ({ lo: g[0]!, hi: g[g.length - 1]!, m: g.reduce((a, b) => a + b, 0) / g.length }));
  };
  const uL = lines(all.map((p) => p.u)), vL = lines(all.map((p) => p.v));
  const snap = (L: { lo: number; hi: number; m: number }[], x: number) => L.find((g) => x >= g.lo - 1e-9 && x <= g.hi + 1e-9)?.m ?? x;
  const loc = (p: XY) => { const r = raw(p); return { u: snap(uL, r.u), v: snap(vL, r.v) }; };
  const ol = outline.map(loc);
  for (let i = 0; i < ol.length; i++) {
    const a = ol[i]!, b = ol[(i + 1) % ol.length]!;
    if (Math.abs(a.u - b.u) > 0.03 && Math.abs(a.v - b.v) > 0.03) return geom;
  }
  // Umriss als Rechtecke (L, U …): Kacheln der Wohnungen werden damit beschnitten
  const olRects = slabRects(ol);
  const coreOf = (rs: [number, number, number, number][]): string => {
    // Kern des Engine-Felds, das am meisten überlappt
    let best = t.fields![0]!.coreId, bestA = -1;
    for (const f of t.fields!) {
      const fr = f.rects.map((r) => r.map(loc));
      let a = 0;
      for (const [u0, u1, v0, v1] of rs) for (const q of fr) {
        const qu = q.map((p) => p.u), qv = q.map((p) => p.v);
        a += Math.max(0, Math.min(u1, Math.max(...qu)) - Math.max(u0, Math.min(...qu))) * Math.max(0, Math.min(v1, Math.max(...qv)) - Math.max(v0, Math.min(...qv)));
      }
      if (a > bestA) { bestA = a; best = f.coreId; }
    }
    return best;
  };
  const fields: Record<string, unknown>[] = [];
  for (const [i, u] of units.entries()) {
    const full = slabRects(u.polygon.map(loc));
    const fullA = full.reduce((a, r) => a + (r[1] - r[0]) * (r[3] - r[2]), 0);
    const cut = full
      .flatMap(([u0, u1, v0, v1]) => olRects.map(([a0, a1, b0, b1]) => [Math.max(u0, a0), Math.min(u1, a1), Math.max(v0, b0), Math.min(v1, b1)] as [number, number, number, number]))
      .filter(([u0, u1, v0, v1]) => u1 - u0 >= BELOW_TILE_MIN_M && v1 - v0 >= BELOW_TILE_MIN_M);
    const a = cut.reduce((s, r) => s + (r[1] - r[0]) * (r[3] - r[2]), 0);
    if (!cut.length || a < BELOW_KEEP_SHARE * fullA) continue;
    const pid = u.patternId && !u.patternId.startsWith('GENERIC') && !u.patternId.startsWith('ZONES') ? { patternIds: [u.patternId] } : {};
    fields.push({ id: `unten${i + 1}`, coreId: coreOf(cut), unitType: ZI_TO_ENGINE[u.unitType], rects: cut.map(([u0, u1, v0, v1]) => [glob(u0, v0), glob(u1, v0), glob(u1, v1), glob(u0, v1)]), nominalAreaM2: Math.round(a * 10) / 10, ...pid });
  }
  if (fields.length < 1) return geom;
  return { ...geom, teilung: { ...t, fields, alt: t } } as FloorplanBlockGeometry;
}
/** Abstand der Teilungsfelder von der Umrisslinie (m): die Felder der Engine enden eine halbe Außenwand vor der Außenkante */
const BELOW_FIELD_INSET_M = 0.125;
/** Kante gilt als parallel zur Feldseite bis zu diesem Winkel (Bogenmaß, ≈ 2°) */
const BELOW_PARALLEL_RAD = 0.035;
/** Feldecken dürfen höchstens so weit (m) außerhalb des Staffelumrisses liegen */
const BELOW_OUTSIDE_TOL_M = 0.2;
/** Feld, das im Mittel weniger tief ist als dies (m), ist nach dem Rücksprung zu flach für eine Wohnung: es geht an die Nachbarwohnung */
const BELOW_FLAT_M = 4.5;
/** Feldkanten näher als dies (m) und parallel liegen auf derselben Wohnungsgrenze */
const BELOW_SHARED_TOL_M = 0.3;
/** Engine-Typen aufsteigend: Nachbarwohnung mit dem flachen Feld dazu bekommt ein Zimmer mehr */
const ENGINE_TYPES = ['Studio', '1-bed', '2-bed', '3-bed', '4-bed'];
/**
 * Staffelgeschoss an einer schiefen Ecke aus dem Geschoss darunter (Nutzer 18.12.2026: „Wohnungsteilung im Staffelgeschoss genau wie
 * im Regelgeschoss“; Neustadt Abschnitt 1, 19.12.2026: die Engine-Teilung des Staffelgeschosses erschloss eine Wohnung über die Treppe
 * statt über das Podest, die freie Suche drehte den Kern – kein Grundriss mit dem Treppenhaus darunter). withBelowUnits arbeitet nur
 * in einem rechtwinkligen Rahmen; an der Gehrung bleiben die Felder der Teilung darunter (je Schenkel achsparallele Vierecke), an den
 * zurückspringenden Fassaden parallel gekürzt. Typ und Muster je Feld aus der Wohnung darunter. Ein Feld, das danach zu flach ist
 * (BELOW_FLAT_M, z. B. 3,5 m an der Straße), geht an die Nachbarwohnung mit der längsten gemeinsamen Grenze, die ein Zimmer mehr
 * bekommt. Jedes Feld trägt `below`: ohne Grundriss plant der Generator es einen Typ kleiner. Die bisherige Teilung bleibt `alt`.
 * Gibt geom unverändert zurück, wenn ein gekürztes Feld nicht im Staffelumriss liegt.
 */
export function withBelowFieldsSkew(geom: FloorplanBlockGeometry, belowGeom: FloorplanBlockGeometry | undefined, below: FloorplanVariantDTO | undefined): FloorplanBlockGeometry {
  const t = geom['teilung'] as { fields?: { coreId: string; rects: XY[][] }[] } | undefined;
  const bt = belowGeom?.['teilung'] as { fields?: { id?: string; coreId: string; unitType: string; rects: XY[][] }[] } | undefined;
  const so = (geom['staffel'] as { outline?: XY[] } | undefined)?.outline;
  if (!t?.fields?.length || !bt?.fields?.length || !so || so.length < 4) return geom;
  const n = so.length;
  let area2 = 0;
  for (let i = 0; i < n; i++) area2 += so[i]!.x * so[(i + 1) % n]!.y - so[(i + 1) % n]!.x * so[i]!.y;
  const ccw = area2 > 0;
  const cross = (a: XY, b: XY, c: XY) => (b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x);
  const convex = so.map((p, i) => { const c = cross(so[(i - 1 + n) % n]!, p, so[(i + 1) % n]!); return ccw ? c > 1e-9 : c < -1e-9; });
  // Kanten zwischen zwei konvexen Ecken: ihre Halbebene schneidet nur außerhalb des Baukörpers – Rücksprung an der Fassade
  const cutEdges = so.map((a, i) => ({ a, b: so[(i + 1) % n]!, ok: convex[i]! && convex[(i + 1) % n]! })).filter((e) => e.ok);
  const inPoly = (p: XY) => {
    let inside = false;
    for (let i = 0, j = n - 1; i < n; j = i++) {
      const a = so[i]!, b = so[j]!;
      if (a.y > p.y !== b.y > p.y && p.x < ((b.x - a.x) * (p.y - a.y)) / (b.y - a.y) + a.x) inside = !inside;
    }
    return inside;
  };
  const segDist = (p: XY, a: XY, b: XY) => {
    const dx = b.x - a.x, dy = b.y - a.y, l2 = dx * dx + dy * dy || 1;
    const k = Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / l2));
    return Math.hypot(p.x - a.x - dx * k, p.y - a.y - dy * k);
  };
  const inside = (p: XY) => inPoly(p) || so.some((a, i) => segDist(p, a, so[(i + 1) % n]!) <= BELOW_OUTSIDE_TOL_M);
  const areaOf = (r: XY[]) => Math.abs(r.reduce((s2, p, i) => s2 + p.x * r[(i + 1) % r.length]!.y - r[(i + 1) % r.length]!.x * p.y, 0)) / 2;
  const angle = (a: XY, b: XY) => Math.atan2(b.y - a.y, b.x - a.x);
  const parallel = (u: number, v: number) => { const d = Math.abs(((u - v) % Math.PI + Math.PI) % Math.PI); return Math.min(d, Math.PI - d) <= BELOW_PARALLEL_RAD; };
  // Halbebene innen der Kante (a→b), um BELOW_FIELD_INSET_M eingerückt; Sutherland–Hodgman für ein konvexes Viereck
  const clip = (r: XY[], a: XY, b: XY): XY[] => {
    const l = Math.hypot(b.x - a.x, b.y - a.y);
    const nx = ((ccw ? -1 : 1) * (b.y - a.y)) / l, ny = ((ccw ? 1 : -1) * (b.x - a.x)) / l;
    const off = (p: XY) => (p.x - a.x) * nx + (p.y - a.y) * ny - BELOW_FIELD_INSET_M;
    const out: XY[] = [];
    for (let i = 0; i < r.length; i++) {
      const p = r[i]!, q = r[(i + 1) % r.length]!, dp = off(p), dq = off(q);
      if (dp >= 0) out.push(p);
      if ((dp >= 0) !== (dq >= 0)) { const k = dp / (dp - dq); out.push({ x: p.x + (q.x - p.x) * k, y: p.y + (q.y - p.y) * k }); }
    }
    return out;
  };
  const units = ((below?.units ?? []) as { unitType: string; polygon: XY[]; patternId?: string }[]).filter((u) => u.polygon.length >= 3);
  const inUnit = (p: XY, poly: XY[]) => {
    let c = false;
    for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
      const a = poly[i]!, b = poly[j]!;
      if (a.y > p.y !== b.y > p.y && p.x < ((b.x - a.x) * (p.y - a.y)) / (b.y - a.y) + a.x) c = !c;
    }
    return c;
  };
  const mid = (r: XY[]) => ({ x: r.reduce((s2, p) => s2 + p.x, 0) / r.length, y: r.reduce((s2, p) => s2 + p.y, 0) / r.length });
  const fields: Record<string, unknown>[] = [];
  for (const [i, f] of bt.fields.entries()) {
    const fullA = f.rects.reduce((s2, r) => s2 + areaOf(r), 0);
    const rects: XY[][] = [];
    for (const r0 of f.rects) {
      if (r0.length !== 4) return geom;
      const sides = [angle(r0[0]!, r0[1]!), angle(r0[1]!, r0[2]!)];
      let r = r0.map((p) => ({ ...p }));
      for (const e of cutEdges) if (sides.some((s2) => parallel(s2, angle(e.a, e.b)))) r = clip(r, e.a, e.b);
      if (r.length < 4 || areaOf(r) < BELOW_TILE_MIN_M * BELOW_TILE_MIN_M) continue;
      // die Kürzung parallel zu einer Feldseite lässt ein Viereck stehen; sonst nicht übernehmen
      if (r.length !== 4) return geom;
      const sl = r.map((p, k) => Math.hypot(r[(k + 1) % 4]!.x - p.x, r[(k + 1) % 4]!.y - p.y));
      if (Math.min(...sl) < BELOW_TILE_MIN_M) continue;
      rects.push(r.map((p) => ({ x: Math.round(p.x * 1000) / 1000, y: Math.round(p.y * 1000) / 1000 })));
    }
    if (!rects.length) continue;
    if (rects.some((r) => r.some((p) => !inside(p)))) return geom;
    const a = rects.reduce((s2, r) => s2 + areaOf(r), 0);
    if (a < BELOW_KEEP_SHARE * fullA) continue;
    // Wohnung darunter mit den meisten Feldmitten: ihr Typ und ihr Muster
    const u = units.map((x) => ({ x, k: f.rects.filter((r) => inUnit(mid(r), x.polygon)).length })).sort((p, q) => q.k - p.k)[0];
    const ut = u && u.k > 0 ? ZI_TO_ENGINE[u.x.unitType] : undefined;
    const pid = u && u.k > 0 && u.x.patternId && !u.x.patternId.startsWith('GENERIC') && !u.x.patternId.startsWith('ZONES') ? { patternIds: [u.x.patternId] } : {};
    fields.push({ id: `unten${i + 1}`, coreId: f.coreId, unitType: ut ?? f.unitType, rects, nominalAreaM2: Math.round(a * 10) / 10, ...pid, below: true });
  }
  // zu flache Felder an die Nachbarwohnung mit der längsten gemeinsamen Grenze
  type BF = { id: string; unitType: string; rects: XY[][]; nominalAreaM2: number; patternIds?: string[] };
  const fs = fields as BF[];
  const edgesOf = (f: BF) => f.rects.flatMap((r) => r.map((p, k) => [p, r[(k + 1) % r.length]!] as [XY, XY]));
  const shared = (f: BF, g: BF): number => {
    let len = 0;
    for (const [a, b] of edgesOf(f)) for (const [c, d] of edgesOf(g)) {
      if (!parallel(angle(a, b), angle(c, d))) continue;
      const l = Math.hypot(b.x - a.x, b.y - a.y), ux = (b.x - a.x) / l, uy = (b.y - a.y) / l;
      if (Math.abs((c.x - a.x) * uy - (c.y - a.y) * ux) > BELOW_SHARED_TOL_M) continue;
      const tc = (c.x - a.x) * ux + (c.y - a.y) * uy, td = (d.x - a.x) * ux + (d.y - a.y) * uy;
      len += Math.max(0, Math.min(l, Math.max(tc, td)) - Math.max(0, Math.min(tc, td)));
    }
    return len;
  };
  // Tiefe eines Felds: Fläche durch seine längste Kante (ein L aus schmalen Kacheln ist nicht flach, ein langer Streifen schon)
  const flat = (f: BF) => f.nominalAreaM2 / Math.max(...f.rects.flatMap((r) => r.map((p, k) => Math.hypot(r[(k + 1) % 4]!.x - p.x, r[(k + 1) % 4]!.y - p.y)))) < BELOW_FLAT_M;
  for (let guard = 0; guard < 4; guard++) {
    const f = fs.find(flat);
    if (!f || fs.length < 2) break;
    const g = fs.filter((x) => x !== f).map((x) => ({ x, l: shared(f, x) })).sort((p, q) => q.l - p.l)[0];
    if (!g || g.l < BELOW_TILE_MIN_M) break;
    const k = ENGINE_TYPES.indexOf(g.x.unitType);
    g.x.rects = [...g.x.rects, ...f.rects];
    g.x.nominalAreaM2 = Math.round((g.x.nominalAreaM2 + f.nominalAreaM2) * 10) / 10;
    if (k >= 0 && k + 1 < ENGINE_TYPES.length) g.x.unitType = ENGINE_TYPES[k + 1]!;
    delete g.x.patternIds;
    fs.splice(fs.indexOf(f), 1);
  }
  if (!fs.length) return geom;
  return { ...geom, teilung: { ...t, fields: fs, alt: t } } as FloorplanBlockGeometry;
}
/** Kern weiter als PIN_MAX_M von der Lage darunter: ein anderes Treppenhaus, nicht zurechtrücken */
const PIN_MAX_M = 0.15;
/** Verschiebungsfeld: voll bis PIN_NEAR_M um den Kern (Kernwände), dann weich auslaufend bis PIN_FAR_M */
const PIN_NEAR_M = 0.35;
const PIN_FAR_M = 2.5;
/** Passung ohne nennenswerte Drehung (rad, ≈ 0,1°): der Grundriss rückt starr mit statt weich auszulaufen */
const PIN_RIGID_RAD = 0.002;
/** Punkte bis FACADE_BAND_M an einer Umrisskante gleiten nur längs der Fassade (die Fassade bleibt gerade) */
const FACADE_BAND_M = 0.4;

/**
 * Staffelgeschoss an einer schiefen Ecke (Nutzer 17.12.2026): die Rückverformung der Gehrung (skewDTO) hängt von den Räumen des
 * Geschosses ab – derselbe Kern landet im Staffelgeschoss einige Zentimeter neben dem Kern darunter. Liegt jeder Kern der Variante
 * höchstens PIN_MAX_M neben einem Kern von unten, rückt ein starres Verschiebungsfeld ihn exakt darauf: Kern und Kernwände voll,
 * nach außen weich auslaufend, an der Fassade nur längs. Gibt die Variante unverändert zurück, wenn ein Kern weiter weg liegt.
 */
export function pinCoresToBelow<V extends FloorplanVariantDTO>(v: V, ref: readonly CoreLayoutRef[] | undefined): V {
  const cores = (v['cores'] as (CoreLayoutRef & Record<string, unknown>)[] | undefined) ?? [];
  if (!ref?.length || !cores.length) return v;
  const near = (p: XY, ring: readonly XY[]) => ring.reduce((b, q) => (Math.hypot(p.x - q.x, p.y - q.y) < Math.hypot(p.x - b.x, p.y - b.y) ? q : b), ring[0]!);
  const fits: { rings: XY[][]; T: (p: XY) => XY; snap: Map<XY, XY>[] }[] = [];
  let worst = 0;
  for (const c of cores) {
    let best: { pairs: [XY, XY][]; err: number } | null = null;
    for (const r of ref) {
      if (!c.stair?.length || !r.stair?.length || !!c.lift?.length !== !!r.lift?.length) continue;
      const pairs: [XY, XY][] = [...c.stair.map((p) => [p, near(p, r.stair)] as [XY, XY]), ...(c.lift ?? []).map((p) => [p, near(p, r.lift!)] as [XY, XY])];
      const err = Math.max(...pairs.map(([a, b]) => Math.hypot(a.x - b.x, a.y - b.y)));
      if (!best || err < best.err) best = { pairs, err };
    }
    if (!best || best.err > PIN_MAX_M) return v;
    worst = Math.max(worst, best.err);
    // starre Passung (Drehung + Verschiebung, kleinste Quadrate)
    const n = best.pairs.length;
    const ca = best.pairs.reduce((s, [a]) => ({ x: s.x + a.x / n, y: s.y + a.y / n }), { x: 0, y: 0 });
    const cb = best.pairs.reduce((s, [, b]) => ({ x: s.x + b.x / n, y: s.y + b.y / n }), { x: 0, y: 0 });
    let sxx = 0, sxy = 0;
    for (const [a, b] of best.pairs) {
      const ax = a.x - ca.x, ay = a.y - ca.y, bx = b.x - cb.x, by = b.y - cb.y;
      sxx += ax * bx + ay * by;
      sxy += ax * by - ay * bx;
    }
    const th = Math.atan2(sxy, sxx);
    const co = Math.cos(th), si = Math.sin(th);
    const T = (p: XY): XY => ({ x: cb.x + co * (p.x - ca.x) - si * (p.y - ca.y), y: cb.y + si * (p.x - ca.x) + co * (p.y - ca.y) });
    const rings = Object.values(c).filter((x): x is XY[] => Array.isArray(x) && x.length >= 3 && x.every((q) => typeof (q as XY)?.x === 'number'));
    fits.push({ rings, T, snap: [new Map(best.pairs)] });
  }
  if (worst <= 0.001) return v;
  const inRing = (p: XY, r: readonly XY[]) => {
    let inside = false;
    for (let i = 0, j = r.length - 1; i < r.length; j = i++) {
      const a = r[i]!, b = r[j]!;
      if (a.y > p.y !== b.y > p.y && p.x < ((b.x - a.x) * (p.y - a.y)) / (b.y - a.y) + a.x) inside = !inside;
    }
    return inside;
  };
  const segDist = (p: XY, a: XY, b: XY) => {
    const dx = b.x - a.x, dy = b.y - a.y;
    const l2 = dx * dx + dy * dy || 1;
    const t = Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / l2));
    return Math.hypot(p.x - a.x - dx * t, p.y - a.y - dy * t);
  };
  const ringDist = (p: XY, r: readonly XY[]) => (inRing(p, r) ? 0 : Math.min(...r.map((a, i) => segDist(p, a, r[(i + 1) % r.length]!))));
  const outline = (v['outline'] as XY[] | undefined) ?? [];
  const edges = outline.map((a, i) => [a, outline[(i + 1) % outline.length]!] as [XY, XY]).filter(([a, b]) => Math.hypot(b.x - a.x, b.y - a.y) > 1e-6);
  const coreRings = new Set(fits.flatMap((f) => f.rings));
  // reine Verschiebung (alle Kerne gleich versetzt, ohne Drehung): der ganze Grundriss rückt starr mit, an der Fassade nur längs –
  // keine Wand ändert ihre Richtung (Nutzer 19.12.2026: „Die Wände sind immer noch schief und verzerrt“; das weiche Auslaufen
  // kippte die Wände um den Kern bei 15 cm Versatz um bis zu 2,4°). Nur mit Drehung bleibt das weich auslaufende Feld.
  const shift = (f: (typeof fits)[number]) => f.T({ x: 0, y: 0 });
  const turn = (f: (typeof fits)[number]) => { const o = shift(f), e = f.T({ x: 1, y: 0 }); return Math.atan2(e.y - o.y, e.x - o.x); };
  const rigid = fits.every((f) => Math.abs(turn(f)) < PIN_RIGID_RAD && Math.hypot(shift(f).x - shift(fits[0]!).x, shift(f).y - shift(fits[0]!).y) < 0.01);
  const move = (p: XY, exact: boolean, core = false): XY => {
    let dx = 0, dy = 0;
    for (const f of rigid ? fits.slice(0, 1) : fits) {
      const d = Math.min(...f.rings.map((r) => ringDist(p, r)));
      const t = Math.max(0, Math.min(1, (d - PIN_NEAR_M) / (PIN_FAR_M - PIN_NEAR_M)));
      const w = exact || rigid ? 1 : 1 - t * t * (3 - 2 * t);
      if (w <= 0) continue;
      const q = f.T(p);
      dx += w * (q.x - p.x);
      dy += w * (q.y - p.y);
    }
    // Kernwände und Schächte gehen bei starrem Mitrücken ganz mit dem Kern, auch an der Innenecke der Fassade (sonst kippen sie dort)
    if (!exact && !(rigid && core) && (dx || dy)) {
      const near = edges.filter(([a, b]) => segDist(p, a, b) <= FACADE_BAND_M);
      for (const [a, b] of near) {
        const l = Math.hypot(b.x - a.x, b.y - a.y);
        const nx = -(b.y - a.y) / l, ny = (b.x - a.x) / l;
        const k = dx * nx + dy * ny;
        dx -= k * nx;
        dy -= k * ny;
      }
      if (near.length >= 2) dx = dy = 0;
    }
    return { x: Math.round((p.x + dx) * 1000) / 1000, y: Math.round((p.y + dy) * 1000) / 1000 };
  };
  const isXY = (o: unknown): o is XY => !!o && typeof o === 'object' && typeof (o as XY).x === 'number' && typeof (o as XY).y === 'number';
  const isPair = (o: unknown): o is [number, number] => Array.isArray(o) && o.length === 2 && typeof o[0] === 'number' && typeof o[1] === 'number';
  const SKIP = new Set(['frame', 'skew', 'metrics', 'findings', 'outline']);
  const CORE_TAGS = new Set(['wallCore', 'shaft', 'kern', 'schacht', 'core']);
  const walk = (o: unknown, exact: boolean, core = false): unknown => {
    if (isXY(o)) return { ...o, ...move(o, exact, core) };
    if (Array.isArray(o)) return o.map((x) => walk(x, exact, core));
    if (!o || typeof o !== 'object') return o;
    const r = o as Record<string, unknown>;
    const c = core || CORE_TAGS.has(String(r['s'] ?? '')) || CORE_TAGS.has(String(r['kind'] ?? ''));
    const out: Record<string, unknown> = {};
    for (const [k, x] of Object.entries(o)) {
      if (SKIP.has(k)) out[k] = x;
      else if ((k === 'a' || k === 'b' || k === 'at') && isPair(x)) {
        const q = move({ x: x[0], y: x[1] }, false, c);
        out[k] = [q.x, q.y];
      } else out[k] = walk(x, exact, k === 'shafts' || c);
    }
    return out;
  };
  const next = { ...v } as Record<string, unknown>;
  for (const [k, x] of Object.entries(v)) {
    if (k === 'cores') {
      // Treppe und Aufzug exakt auf die Ecken von unten, Podest starr mit
      next[k] = (x as Record<string, unknown>[]).map((c, i) => {
        const f = fits[i]!;
        const o: Record<string, unknown> = {};
        for (const [ck, cv] of Object.entries(c)) {
          o[ck] = Array.isArray(cv) && coreRings.has(cv as XY[]) ? (cv as XY[]).map((p) => f.snap[0]!.get(p) ?? move(p, true)) : walk(cv, true);
        }
        return o;
      });
    } else if (!SKIP.has(k)) next[k] = walk(x, false, k === 'shafts');
  }
  return next as V;
}

function variantSameCores(v: FloorplanVariantDTO | undefined, ref: readonly CoreLayoutRef[] | undefined): boolean | undefined {
  const cores = (v?.['cores'] as CoreLayoutRef[] | undefined) ?? [];
  if (!ref?.length || !cores.length) return undefined;
  // dieselbe Fläche: jede Ecke des einen liegt auf einer Ecke des anderen (Reihenfolge und Startpunkt egal)
  const sameRing = (a?: { x: number; y: number }[], b?: { x: number; y: number }[]) => {
    if (!a?.length || !b?.length) return !a?.length && !b?.length;
    const hit = (p: { x: number; y: number }, q: { x: number; y: number }[]) => q.some((r) => Math.hypot(p.x - r.x, p.y - r.y) <= CORE_SAME_TOL);
    return a.every((p) => hit(p, b)) && b.every((p) => hit(p, a));
  };
  // jeder Kern des Plans steht exakt über einem Kern von unten (Treppe und Aufzug)
  return cores.every((c) => ref.some((r) => sameRing(c.stair, r.stair) && sameRing(c.lift, r.lift)));
}

/** beplante Fläche eines Plans: Umriss der ersten Variante (m²); 0 ohne Umriss */
export function planArea(p: FloorplanDTO | undefined): number {
  const o = (p?.variants[0] as { outline?: { x: number; y: number }[] } | undefined)?.outline;
  if (!o || o.length < 3) return 0;
  let a = 0;
  for (let i = 0; i < o.length; i++) a += o[i]!.x * o[(i + 1) % o.length]!.y - o[(i + 1) % o.length]!.x * o[i]!.y;
  return Math.abs(a) / 2;
}

/**
 * Staffelgeschoss mit eigenem Umriss (Eckabschnitt): Fläche ohne Wohnung in m², wenn der Plan mehr als STAGE_AREA_TOL des Umrisses
 * auslässt – sonst null. Formenmatrix 13.12.2026: am 15 m tiefen Winkel trägt nur die freie Suche, sie lässt den kurzen Schenkel
 * (4,1 × 13 m, 53 m²) aus; der Nutzer soll das sehen statt eines scheinbar vollständigen Plans.
 */
export function staffelGap(geom: FloorplanBlockGeometry | undefined, plan: FloorplanDTO | undefined): number | null {
  const o = (geom?.['staffel'] as { outline?: { x: number; y: number }[] } | undefined)?.outline;
  if (!o || o.length < 3 || !plan?.variants.length) return null;
  let a = 0;
  for (let i = 0; i < o.length; i++) a += o[i]!.x * o[(i + 1) % o.length]!.y - o[(i + 1) % o.length]!.x * o[i]!.y;
  const want = Math.abs(a) / 2;
  const got = planArea(plan);
  return got > 0 && got < want * (1 - STAGE_AREA_TOL) ? Math.round(want - got) : null;
}

/** Plan mit mindestens einer regelkonformen Variante (ältere DTOs ohne Feld `conform` gelten als regelkonform) */
function conformPlan(p: FloorplanDTO | undefined): boolean {
  return !!p?.variants.some((v) => v.conform !== false);
}

let override: FloorplanModule | null | undefined;
let cached: FloorplanModule | null = null;
let lastError: string | null = null;

/** Test-Hook: Ersatzmodul einsetzen (`null` = nicht verfügbar, `undefined` = echtes Paket). */
export function setFloorplanOverride(m: FloorplanModule | null | undefined) {
  override = m;
}

export async function loadFloorplan(): Promise<FloorplanModule | null> {
  if (override !== undefined) return override;
  if (cached) return cached;
  try {
    const spec = '@plotra/floorplan';
    cached = (await import(spec)) as FloorplanModule;
    lastError = null;
    return cached;
  } catch (err) {
    lastError = err instanceof Error ? err.message : String(err);
    return null;
  }
}
export const floorplanLoadError = () => lastError;

/* ---------------- Aufträge ---------------- */

export type BlockStatus = 'pending' | 'running' | 'done' | 'cached' | 'unsupported' | 'failed' | 'cancelled';
export type JobStatus = 'queued' | 'running' | 'done' | 'failed' | 'cancelled';

export interface BlockJob {
  blockIndex: number;
  /** Gelenk an einem flachen Knick (Dok. 68 §5.2): gerade Mittellinie und halbe Knickwinkel; der gesetzte Plan wird geschert */
  mitre?: { line: [Pt, Pt]; start?: number; end?: number };
  /** Verbund (Dok. 69): verdeckte Fassadenstrecken des Gebäudes – dort keine Fenster/Freisitze (engine coverDTO) */
  covered?: { a: Pt; b: Pt }[];
  /** plastische Fassade (Dok. 68 §5.4): Sprünge des Abschnitts, der gesetzte Plan wird angepasst (engine reliefDTO) */
  relief?: { line: [Pt, Pt]; width: number; jogs: { side: 1 | -1; u0: number; u1: number; d: number }[] };
  status: BlockStatus;
  reason?: string;
  /** schiefe Ecke: in gerade Teilstücke geteilt */
  split?: boolean;
  /** Staffelgeschoss: Fläche ohne Wohnung in m² (staffelGap) */
  gapM2?: number;
  plan?: FloorplanDTO;
  /** Teilstücke (1 ohne schiefe Ecke); je Teilstück eigener Cache-Eintrag */
  parts: PartJob[];
  /** Geometrie und Einstellungen für den Rückfall „Ecken teilen“ (Winkel ohne Variante) */
  geom?: FloorplanBlockGeometry;
  settings?: Record<string, unknown>;
  /** Rückfall bereits versucht */
  retried?: boolean;
  /** Staffelgeschoss: mit den Schächten des Regelgeschosses geplant (ohne Variante: noch einmal ohne) */
  shaftHint?: boolean;
  /** Staffelgeschoss: Treppe und Aufzug der Kerne im Regelgeschoss darunter (sameCoresAsBelow) */
  coreRef?: CoreLayoutRef[];
  /** Staffelgeschoss: Teilung aus den Wohnungen darunter (withBelowUnits) – Nutzer 18.12.2026: „Wohnungsteilung im Staffelgeschoss genau wie im Regelgeschoss“ */
  belowTeilung?: boolean;
  /** Anzahl der schon versuchten Ersatzteilungen (Teilung.alt, dessen alt …; höchstens MAX_ALT; Laubengang: andere Wohnungsfolge,
   * dann dieselbe Galerie ohne Kerne und Felder für die freie Suche) */
  altTried?: number;
  /** Geometrie mit der gewählten Teilung (vor den Ersatzteilungen) – für den Lauf ohne Reserve der schiefen Ecke */
  geom0?: FloorplanBlockGeometry;
  /** Teilstück mit Reserve der spitzen schiefen Ecke geplant (skewRoomMinScale) */
  reserved?: boolean;
  /** Lauf ohne diese Reserve schon versucht */
  noReserveTried?: boolean;
  /** Rückfall ohne angerückten Eckkern (skewCoreInner false) versucht */
  coreInnerTried?: boolean;
  /**
   * bester bisheriger Plan der Kette, solange weitere Ersatzteilungen gerechnet werden: ein regelkonformer vor einem nicht
   * regelkonformen; unter regelkonformen der mit dem kleinsten Erschließungsanteil, unter nicht regelkonformen der erste (er passt zur
   * Teilung, die 3D und Kennzahlen zeigen)
   */
  best?: { plan: FloorplanDTO; share: number; conform: boolean; area?: number; sameCores?: boolean; split?: boolean; status: BlockStatus; depth: number; noise: NoiseKey | null; teilung?: unknown };
  /** Teilung, aus der der ausgelieferte Plan stammt (die Kette lässt in `geom` die zuletzt versuchte Stufe stehen) – Staffelgeschoss darüber */
  planTeilung?: unknown;
  /**
   * ausgelieferter Plan aus einer Ersatzteilung: Stufe der Kette Teilung.alt (1 = erste Ersatzteilung); fehlt = Teilung des Blocks.
   * Das Gebäude übernimmt diese Teilung (engine adoptTeilungAlternatives, routes/floorplans.ts).
   */
  teilungAlt?: number;
  /** schiefe Ecke mit Lärmseite (UMW-L*): ohne Grundriss noch einmal ohne Lärmangaben rechnen (skewNoise false) */
  quietRetry?: boolean;
  /** Rückfall ohne Lärmangaben für die aktuelle Teilung schon versucht */
  quietTried?: boolean;
  /** Rückfall ohne Umweltwerte (sideNoise/sideSun/hazards, Dok. 49) schon versucht */
  envTried?: boolean;
  /** Blockgeometrie aus dem Gebäude der Anfrage vor applyEnvironment (eigene Umweltangaben des Nutzers für den Rückfall) */
  geomUser?: FloorplanBlockGeometry;
  /** vorläufige beste Auswahl während der Berechnung (wird beim Abschluss durch `plan` ersetzt) */
  preview?: FloorplanDTO;
}

interface PartJob {
  input?: unknown;
  frame: unknown;
  /** Knickdaten eines leicht schiefen, rechtwinklig geplanten Blocks (Zurückdrehen beim Platzieren) */
  skew?: unknown[];
  key: string;
  /** platzierter Plan des Teilstücks */
  plan?: FloorplanDTO;
}

export interface FloorplanJob {
  id: string;
  userId: string;
  projectId: string;
  buildingId: string;
  status: JobStatus;
  createdAt: string;
  finishedAt?: string;
  blocks: BlockJob[];
  /** Credits, die bei Erfolg gebucht werden (0 = alles aus dem Cache) */
  cost: number;
  charged: boolean;
  error?: string;
  progress: JobProgress | null;
  /** Teilung nach Lärm (Regel UMW-L12), siehe JobRequest.noise */
  noise?: JobNoise;
  /** Gebäude, aus dem die Grundrisse entstehen (ohne Kartenwerte), für die Übernahme genutzter Ersatzteilungen (siehe JobRequest.adoptBase) */
  adoptBase?: Record<string, unknown>;
  /** Gebäude mit den übernommenen Ersatzteilungen (einmal berechnet, routes/floorplans.ts); null = nichts zu übernehmen */
  adopted?: { building: Record<string, unknown>; blocks: number[] } | null;
  /** Einstellungen, mit denen gerechnet wird (die App zeigt genau diese an), siehe JobSettings */
  settings: JobSettings;
}

/**
 * Einstellungen eines Auftrags, wie sie an den Generator gehen: Landesrecht, Hauptwindrichtung (null = keine Windregel), Straßenlärm
 * von Hand (null = keiner) und die Herkunft des Lärms (Nutzer 17.11.2026: Straße immer nach der Lärmkarte) –
 * 'map': die Lärmkarte hat alle Außenfassaden beantwortet, es gilt allein die Karte (nichts kartiert = unter der Kartierungsschwelle;
 * die Angabe von Hand entfällt); 'partial': die Karte hat nur einen Teil beantwortet, für die übrigen Straßenseiten gilt der Rückfall
 * (streetNoise bzw. Standardannahme); 'manual'/'default': Rückfall, weil die Lärmkarte nicht abrufbar war – Angabe von Hand bzw.
 * Standardannahme des Generators (Straße laut, Hof ruhig). `noiseMap`: Stand der Karte (Abdeckung, Ballungsraum, Zahl der Fassaden).
 */
export interface JobSettings {
  state: LegalState;
  windFromDeg: number | null;
  /**
   * Herkunft der Windrichtung (Nutzer 17.11.2026: aus Daten): 'station' = aus den Windrosen der DWD-Stationen am Bezugspunkt des
   * Projekts (`wind`: nächste Station, Entfernung, Zeitraum, Quellenvermerk); 'manual' = Übersteuerung des Nutzers (auch „keine
   * Windregel“, windFromDeg null); 'default' = Annahme 240°, keine Station in der Nähe (environment/wind.ts)
   */
  windSource: WindSource;
  wind?: JobWind;
  streetNoise: 'quiet' | 'moderate' | 'loud' | 'very_loud' | null;
  /** Balkone und Loggien auf die Wohnfläche: fehlt = ein Viertel (Regel nach § 4 Nr. 4 WoFlV), 0,5 = die Hälfte */
  freisitzShare?: number;
  noiseSource: 'map' | 'partial' | 'manual' | 'default';
  noiseMap?: NoiseMapStatus;
  /**
   * Lernen aus Korrekturen (Dok. 52 §3): gelernte Präferenzen, mit denen gerechnet wurde (Version, Ebene, Faktoren, Text); fehlt =
   * ohne (Standard, oder der Nutzer hat das Lernen abgeschaltet)
   */
  learned?: LearnedInfo;
  /** eigene Wohnungsmuster des Büros, mit denen gerechnet wurde (Bezeichnungen); fehlt = ohne */
  customPatterns?: string[];
}

/**
 * Fortschritt für die Oberfläche: Grundgerüste (Arbeitspakete) erledigt/gesamt, bewertete Kandidaten, gefundene
 * Varianten, Laufzeit. `previewRev` zählt hoch, wenn eine neue vorläufige Auswahl vorliegt (GET liefert sie).
 */
export interface JobProgress {
  blockIndex: number;
  phase: string;
  jobsDone: number;
  jobsTotal: number;
  checked: number;
  found: number;
  elapsedMs: number;
  previewRev: number;
}

export interface JobRequest {
  userId: string;
  projectId: string;
  building: Record<string, unknown> & { id?: string };
  /**
   * Gebäude der Anfrage vor applyEnvironment (Dok. 49): für den Rückfall ohne Kartenwerte, der die eigenen Angaben des Nutzers
   * (sideNoise/sideSun/Gefahren) behält. Ohne Angabe fallen im Rückfall alle Umweltwerte weg.
   */
  userBuilding?: Record<string, unknown>;
  blockIndex?: number;
  /**
   * windFromDeg: Hauptwindrichtung (UMW-W1); streetNoise: Lärmstufe der Straßenseite im geschlossenen Blockrand (UMW-L*,
   * Projekteinstellung der App); Lärmwerte je Fassade kommen mit dem Gebäude (Block.sideNoise, siehe blocksOfBuilding)
   */
  project: { state: LegalState; mix?: Record<string, number>; effort?: 'fast' | 'normal'; windFromDeg?: number; streetNoise?: 'quiet' | 'moderate' | 'loud' | 'very_loud'; facadeGrid?: { fieldMm: number; widthsMm: number[]; sides?: Partial<Record<'N' | 'E' | 'S' | 'W', { fieldMm: number; widthsMm: number[] } | null>> }; freisitzShare?: number };
  /**
   * Regel UMW-L12: der Server hat die Teilung dieser Blöcke mit den Lärmwerten neu abgeleitet (routes/floorplans.ts, environment/teilung.ts);
   * `alternative`: bewertete Laubengang-Fassung bei sehr hohem Lärm (ohne ihr Gebäude)
   */
  noise?: JobNoise;
  /**
   * Gebäude, aus dem die Grundrisse entstehen, wie es die App bekommt (ohne Kartenwerte): plant ein Block erst mit einer Ersatzteilung,
   * übernimmt die Antwort sie in dieses Gebäude (Befund, Teilung.noise und Mixangaben passen dann zum Grundriss)
   */
  adoptBase?: Record<string, unknown>;
  /** Herkunft des Lärms (JobSettings.noiseSource); ohne Angabe aus project.streetNoise abgeleitet ('manual' bzw. 'default') */
  noiseSource?: JobSettings['noiseSource'];
  /** Stand der Lärmkarte (JobSettings.noiseMap) */
  noiseMap?: NoiseMapStatus;
  /** Herkunft der Windrichtung (JobSettings.windSource, .wind); ohne Angabe 'manual' mit project.windFromDeg, sonst keine Windregel */
  windSource?: WindSource;
  wind?: JobWind;
  /** wirksame gelernte Präferenzen des Nutzers (lib/learning.ts effectiveLearned); gehen als ProjectSettings.learned an den Generator */
  learned?: { settings: LearnedPrefs; info: LearnedInfo } | null;
  /** freigegebene eigene Wohnungsmuster des Büros (lib/unitPatterns.ts); gehen als ProjectSettings.customPatterns an den Generator */
  customPatterns?: { patterns: unknown[]; labels: string[] } | null;
}

/** Teilung nach Lärm im Auftrag (Regel UMW-L12) */
export interface JobNoise {
  blocks: number[];
  alternative?: { kind: string; selected: boolean; summary_de: string; base: unknown; alt: unknown; depthReducedM: number };
}

export interface FloorplanServiceDeps {
  /** bucht Credits nach erfolgreichem Lauf (wirft bei Mangel) */
  charge(userId: string, amount: number, ref: string): void;
}

const KEEP_FINISHED_MS = 60 * 60 * 1000;
/**
 * Erschließungsanteil (Diele + Flur ≤ ~15 % der Wohnfläche, Qualitätsmaß des Nutzers), ab dem der Server nach einem gelieferten Plan
 * die übrigen Ersatzteilungen der Kette ebenfalls rechnet und den kompaktesten nimmt (wie CIRCULATION_SHARE_LIMIT in @plotra/floorplan)
 */
const CIRCULATION_LIMIT = 0.15;
const PROGRESS_MIN_MS = 500;
/** vorläufige Auswahl höchstens alle 2 s umrechnen (DTO + Zeichnung kosten Zeit im Hauptthread) */
const PREVIEW_MIN_MS = 2000;
/** Aufträge, die gleichzeitig rechnen (Performance 09.12.2026); die Worker teilt der Generator, ältere Läufe zuerst */
const MAX_RUNNING_JOBS = 3;

/** Schächte von `below`, die die Variante an derselben Stelle (± 0,3 m) weiterführt */
export function shaftMatches(v: { shafts?: unknown }, below: { x: number; y: number }[][]): number {
  const c = (r: { x: number; y: number }[]) => ({ x: r.reduce((t, q) => t + q.x, 0) / r.length, y: r.reduce((t, q) => t + q.y, 0) / r.length });
  const mine = ((v.shafts as { x: number; y: number }[][] | undefined) ?? []).filter((r) => r.length).map(c);
  return below.filter((r) => r.length).map(c).filter((p) => mine.some((q) => Math.abs(q.x - p.x) < 0.3 && Math.abs(q.y - p.y) < 0.3)).length;
}

/** Befunde „Nassraum am Schacht“ (C-H8) einer Variante: Bad/WC fern vom Schacht – Fallleitung über Verzug */
export function wetShaftFindings(v: { findings?: unknown }): number {
  return ((v.findings as { refs?: string[] }[] | undefined) ?? []).filter((f) => (f.refs ?? []).includes('C-H8')).length;
}

/**
 * Varianten eines Staffelgeschosses: regelkonforme zuerst, darunter nach weitergeführten Schächten, dann die mit Bad/WC am Schacht
 * (weniger C-H8-Befunde, 13.12.2026: sonst stand ein Bad 6,55 m vom Schacht vorn), sonst in der bisherigen Reihenfolge
 */
export function byShaftMatch<T extends object>(variants: T[], below: { x: number; y: number }[][]): T[] {
  type V = { conform?: boolean; shafts?: unknown; rank?: number; findings?: unknown };
  const ranks = variants.map((v) => (v as V).rank);
  const sorted = variants
    .map((v, i) => ({ v, i, ok: (v as V).conform !== false ? 1 : 0, n: shaftMatches(v as V, below), w: wetShaftFindings(v as V) }))
    .sort((x, y) => y.ok - x.ok || y.n - x.n || x.w - y.w || x.i - y.i)
    .map((x) => x.v);
  // die Rangnummern bleiben an ihrem Platz (1, 2, 3 …)
  return sorted.map((v, i) => (ranks[i] !== undefined && (v as V).rank !== undefined ? { ...v, rank: ranks[i] } : v));
}

export class FloorplanService {
  private jobs = new Map<string, FloorplanJob>();
  private queue: FloorplanJob[] = [];
  /**
   * laufende Aufträge mit ihren offenen Generatorläufen (Performance 09.12.2026: bis zu MAX_RUNNING_JOBS zugleich, Blöcke eines Auftrags
   * parallel; der Generator verteilt die Skelett-Jobs aller Läufe über eine gemeinsame Schlange, ältere zuerst)
   */
  private running = new Map<FloorplanJob, Set<HandleLike>>();
  /** gleiche Teilstücke, die gerade gerechnet werden (Cache-Schlüssel → Ergebnis), statt sie doppelt zu rechnen */
  private inflight = new Map<string, Promise<{ plan: FloorplanDTO; braked: boolean }>>();
  private gen: GeneratorLike | null = null;
  private mod: FloorplanModule | null = null;

  constructor(private ctx: Ctx, private deps: FloorplanServiceDeps) {}

  get(id: string): FloorplanJob | undefined {
    return this.jobs.get(id);
  }

  /** jüngster Auftrag eines Nutzers für ein Gebäude im Projekt (Assistent: Grundrisse lesen) */
  latestFor(userId: string, projectId: string, buildingId: string): FloorplanJob | undefined {
    let best: FloorplanJob | undefined;
    for (const j of this.jobs.values()) if (j.userId === userId && j.projectId === projectId && j.buildingId === buildingId && (!best || j.createdAt >= best.createdAt)) best = j;
    return best;
  }

  openJobsOf(userId: string): number {
    return [...this.jobs.values()].filter((j) => j.userId === userId && (j.status === 'queued' || j.status === 'running')).length;
  }

  queueLength(): number {
    return this.queue.length + this.running.size;
  }

  /** Legt einen Auftrag an. Blöcke aus dem Cache sind sofort fertig; die übrigen gehen in die Warteschlange. */
  async create(req: JobRequest): Promise<FloorplanJob> {
    const mod = await loadFloorplan();
    if (!mod) throw new Error(`@plotra/floorplan nicht verfügbar${lastError ? `: ${lastError}` : ''}`);
    this.mod = mod;
    const buildingId = String(req.building.id ?? '');
    const geoms = mod.blocksOfBuilding(req.building).map((g, i) => withComplex(req.building, i, g));
    const userGeoms = req.userBuilding && req.userBuilding !== req.building ? mod.blocksOfBuilding(req.userBuilding).map((g, i) => withComplex(req.userBuilding!, i, g)) : null;
    const picked = req.blockIndex === undefined ? geoms.map((g, i) => [i, g] as const) : geoms[req.blockIndex] ? [[req.blockIndex, geoms[req.blockIndex]!] as const] : [];
    const settings = {
      state: req.project.state, mix: req.project.mix, effort: req.project.effort ?? 'normal', nVariants: 10, safetyMs: this.ctx.cfg.floorplanSafetyMs,
      ...(req.project.windFromDeg !== undefined ? { windFromDeg: req.project.windFromDeg } : {}),
      ...(req.project.streetNoise ? { streetNoise: req.project.streetNoise } : {}),
      // Fassadenraster (Dok. 94): Fenster auf Feldmitten, Breiten aus der Formatfamilie; steckt im Eingang des Generators und damit im Cache-Schlüssel
      ...(req.project.facadeGrid ? { facadeGrid: req.project.facadeGrid } : {}),
      // Freisitze auf die Wohnfläche (Nutzer 13.12.2026): nur die Hälfte gesetzt, ein Viertel ist die Regel (Cache-Schlüssel unverändert)
      ...(req.project.freisitzShare === 0.5 ? { freisitzShare: 0.5 } : {}),
      ...(req.learned ? { learned: req.learned.settings } : {}),
      ...(req.customPatterns?.patterns.length ? { customPatterns: req.customPatterns.patterns } : {}),
    };
    // Staffelgeschoss (Dok. 118): je Abschnitt ein weiterer Block STAFFEL_BLOCK + Abschnitt mit zurückgesprungenem Umriss, den Kernen
    // des Regelgeschosses und größeren Wohnungen; im selben Auftrag (keine eigenen Credits)
    const staffel = staffelJobs(mod, req, geoms, userGeoms, settings);
    const pickedAll: (readonly [number, FloorplanBlockGeometry, Record<string, unknown>])[] = [
      ...(req.blockIndex === undefined || req.blockIndex < STAFFEL_BLOCK ? picked.map(([i, g]) => [i, g, settings] as const) : []),
      ...staffel.jobs.filter((x) => req.blockIndex === undefined || req.blockIndex === x.blockIndex).map((x) => [x.blockIndex, x.geom, x.settings] as const),
    ];
    const blocks: BlockJob[] = pickedAll.map(([blockIndex, g, settings]) => {
      const user = blockIndex >= STAFFEL_BLOCK ? staffel.jobs.find((x) => x.blockIndex === blockIndex)?.geomUser : userGeoms?.[blockIndex];
      const b: BlockJob = { blockIndex, status: 'pending', parts: [], geom: g, geom0: g, settings, ...(user ? { geomUser: user } : {}), ...(blockIndex < STAFFEL_BLOCK ? mitreOf(req.building, blockIndex) : {}) };
      if (!this.plan(mod, b, settings)) return b;
      // Rückfallkette (nextStage) sofort aus dem Cache, solange ihre Stufen dort liegen; die erste nicht zwischengespeicherte rechnet
      // die Warteschlange
      // Staffelgeschoss mit Regelgeschoss im selben Auftrag: erst rechnen, wenn dessen Schächte feststehen (runJob)
      const waits = blockIndex >= STAFFEL_BLOCK && pickedAll.some(([k]) => k === blockIndex - STAFFEL_BLOCK);
      while (!waits && b.status === 'pending' && b.parts.every((p) => p.plan)) {
        this.finishBlock(mod, b, buildingId, 'cached');
        this.nextStage(mod, b, settings);
      }
      return b;
    });
    // Abschnitte, deren Staffelgeschoss (noch) keinen Grundriss bekommen kann: mit Grund, damit die App ihn zeigt
    for (const sk of staffel.skipped) if (req.blockIndex === undefined || req.blockIndex === sk.blockIndex) blocks.push({ blockIndex: sk.blockIndex, status: 'unsupported', reason: sk.reason_de, parts: [] });
    const pending = blocks.filter((b) => b.status === 'pending').length;
    const job: FloorplanJob = {
      id: crypto.randomBytes(12).toString('hex'),
      userId: req.userId,
      projectId: req.projectId,
      buildingId,
      status: pending ? 'queued' : 'done',
      createdAt: nowIso(),
      blocks,
      cost: pending ? this.ctx.cfg.floorplanCost : 0,
      charged: false,
      progress: null,
      settings: {
        state: req.project.state,
        windFromDeg: req.project.windFromDeg ?? null,
        windSource: req.windSource ?? 'manual',
        ...(req.wind ? { wind: req.wind } : {}),
        streetNoise: req.project.streetNoise ?? null,
        ...(req.project.freisitzShare === 0.5 ? { freisitzShare: 0.5 } : {}),
        noiseSource: req.noiseSource ?? (req.project.streetNoise ? 'manual' : 'default'),
        ...(req.noiseMap ? { noiseMap: req.noiseMap } : {}),
        ...(req.learned ? { learned: req.learned.info } : {}),
        ...(req.customPatterns?.patterns.length ? { customPatterns: req.customPatterns.labels } : {}),
      },
      ...(req.noise ? { noise: req.noise } : {}),
      ...(req.adoptBase ? { adoptBase: req.adoptBase } : {}),
      ...(pending ? {} : { finishedAt: nowIso() }),
    };
    this.jobs.set(job.id, job);
    if (pending) {
      this.queue.push(job);
      this.pump();
    } else this.emit(job, 'floorPlanReady');
    this.gc();
    return job;
  }

  /**
   * Interner Generatorlauf außerhalb der Warteschlange (Benchmark-Gate des Lernens): ein Block, Ergebnis als DTO; rechnet im
   * selben Pool wie die Aufträge, ohne Cache, ohne Kosten.
   */
  async runInternal(block: unknown, settings: Record<string, unknown>): Promise<{ variants: { grade?: string; conform?: boolean; findings?: unknown[] }[]; meta?: { skeletonKey: string | null; accessPreferenceMissed: boolean } } | null> {
    const mod = await loadFloorplan();
    if (!mod) return null;
    const a = mod.blockToGenInputs(block as never, settings as never) as { parts?: { input: unknown }[] } | null;
    const part = a?.parts?.[0];
    if (!part) return null;
    const r = await this.generator(mod).generate(part.input).result;
    const dto = mod.resultToDTO(r, mod.IDENTITY_FRAME, { buildingId: 'learning-gate', blockIndex: 0, attribution: null, maxVariants: 5 }) as unknown as Record<string, unknown>;
    // für Prüfungen des Assistenten (nicht für die App): gewähltes Skelett und ob ein Erschließungswunsch nicht erfüllbar war
    const rr = r as unknown as { variants?: { decisionPath?: { skeletonKey?: string } }[]; rejections?: { ruleId?: string; key?: string }[] };
    return { ...dto, meta: { skeletonKey: rr.variants?.[0]?.decisionPath?.skeletonKey ?? null, accessPreferenceMissed: (rr.rejections ?? []).some((x) => x.ruleId === 'ACCESS-PREF' && x.key === 'accessPreference') } } as never;
  }

  cancel(id: string): FloorplanJob | undefined {
    const job = this.jobs.get(id);
    if (!job || (job.status !== 'queued' && job.status !== 'running')) return job;
    this.queue = this.queue.filter((j) => j !== job);
    for (const h of this.running.get(job) ?? []) h.cancel();
    for (const b of job.blocks) if (b.status === 'pending' || b.status === 'running') b.status = 'cancelled';
    job.status = 'cancelled';
    job.finishedAt = nowIso();
    this.emit(job, 'floorPlanReady');
    return job;
  }

  dispose() {
    for (const j of this.queue) this.cancel(j.id);
    for (const hs of this.running.values()) for (const h of hs) h.cancel();
    this.gen?.dispose();
    this.gen = null;
  }

  /** öffentliche Sicht eines Auftrags (ohne Eingaben, Rahmen und Cache-Schlüssel) */
  view(job: FloorplanJob) {
    return {
      id: job.id,
      status: job.status,
      buildingId: job.buildingId,
      createdAt: job.createdAt,
      finishedAt: job.finishedAt ?? null,
      cost: job.cost,
      progress: job.progress,
      position: job.status === 'queued' ? this.queue.indexOf(job) + 1 : 0,
      error: job.error ?? null,
      // womit gerechnet wird: die App zeigt diese Werte an (erkannt bzw. übersteuert), Server und App laufen nicht auseinander
      settings: job.settings,
      // Generatorstand (Cache-Schlüssel): der Editor friert ihn mit der Ausgangsfassung ein und erkennt so einen neueren Stand (Dok. 52 E4)
      generatorVersion: this.mod?.generatorVersion() ?? null,
      // Regel UMW-L12: Blöcke mit neu abgeleiteter Teilung und Laubengang-Alternative (Bericht)
      noiseTeilung: job.noise ? { blocks: job.noise.blocks, alternative: job.noise.alternative ?? null } : null,
      blocks: job.blocks.map((b) => ({ blockIndex: b.blockIndex, status: b.status, reason: b.reason ?? null, split: b.split ?? false, plan: b.plan ?? null, preview: b.plan ? null : (b.preview ?? null), ...(b.teilungAlt ? { teilungAlt: b.teilungAlt } : {}), ...(b.gapM2 ? { gapM2: b.gapM2 } : {}) })),
    };
  }

  /* ---------------- intern ---------------- */

  /** Teilstücke eines Blocks anlegen (Cache-Treffer sofort platziert); false = nicht unterstützt */
  private plan(mod: FloorplanModule, b: BlockJob, settings: Record<string, unknown>): boolean {
    const a = mod.blockToGenInputs(b.geom!, settings);
    if (!a.ok) {
      b.status = 'unsupported';
      b.reason = a.reason_de;
      b.parts = [];
      return false;
    }
    b.parts = a.parts.map((p) => {
      // die Auswahl hängt bei schiefen Ecken von den Knickdaten ab (skewAcceptor) – sie gehören dann in den Schlüssel
      const hash = crypto.createHash('sha256').update(mod.generatorVersion()).update(JSON.stringify(p.input));
      if (p.skew?.length) hash.update(JSON.stringify({ skew: p.skew, frame: p.frame }));
      const key = hash.digest('hex');
      const hit = this.cacheGet(key);
      const skew = p.skew?.length ? { skew: p.skew } : {};
      return hit ? { frame: p.frame, ...skew, key, plan: placeMitred(mod, hit, p.frame, p.skew, b) } : { input: p.input, frame: p.frame, ...skew, key };
    });
    b.split = a.split || undefined;
    if (!b.split) delete b.split;
    b.quietRetry = a.quietRetry || undefined;
    if (!b.quietRetry) delete b.quietRetry;
    b.reserved = a.reserved || undefined;
    if (!b.reserved) delete b.reserved;
    return true;
  }

  /**
   * Rückfallkette nach einem fertig zusammengesetzten Plan (finishBlock). Reihenfolge:
   * 0. ohne Plan, schiefe Ecke mit Lärmseite (Regelwerk Umweltfaktoren, `quietRetry`): dieselbe Teilung ohne Lärmangaben
   *    (skewNoise false) – wie vor dem Regelwerk; je Teilung einmal (quietTried wird bei der nächsten Ersatzteilung zurückgesetzt);
   * 0b. ohne Plan, Block mit Umweltwerten der Kartendienste (Dok. 49, sideNoise/sideSun/hazards): dieselbe Teilung ohne sie, eigene
   *    Angaben des Nutzers (userBuilding) bleiben (einmal je Block; danach
   *    rechnen auch die Ersatzteilungen ohne Umweltwerte);
   * 1. Ersatzteilungen der Engine (Teilung.alt → alt.alt …, höchstens MAX_ALT), solange kein Plan der Kette regelkonform ist
   *    (keine Variante oder keine regelkonforme, Zweig Laubengang) oder seine Erschließung über CIRCULATION_LIMIT liegt (Zweig Tiefe
   *    je Schenkel). Laubengang: andere Wohnungsfolge an derselben Galerie, zuletzt dieselbe Galerie ohne Kerne und Felder (freie
   *    Suche an der Galerieseite, Regel LG-6). Von den gelieferten Plänen gilt am Ende ein regelkonformer mit dem kleinsten Anteil,
   *    ohne regelkonformen der erste mit Varianten (gleiche Erschließung wie die Teilung in 3D);
   * 2. ohne Plan (nicht nach SKEW-UNSAFE): die gewählte Teilung ohne Reserve der spitzen schiefen Ecke (die Regelprüfung nach dem
   *    Zurückdrehen bleibt);
   * 3. ohne Plan: an den Ecken in gerade Arme teilen (nicht bei SKEW-UNSAFE, Nutzervorgabe).
   * true = neue Stufe angelegt (Status pending; ihre Teilstücke können schon aus dem Cache kommen).
   */
  private nextStage(mod: FloorplanModule, b: BlockJob, settings: Record<string, unknown>): boolean {
    const has = !!b.plan?.variants.length;
    if (has) {
      const share = mod.planCirculationShare?.(b.plan!) ?? 0;
      const conform = conformPlan(b.plan);
      const noise = noiseKeyOf(b.geom);
      const area = planArea(b.plan);
      const sameCores = sameCoresAsBelow(b.plan, b.coreRef);
      if (betterStage({ conform, share, noise, area, ...(sameCores !== undefined ? { sameCores } : {}) }, b.best)) b.best = { plan: b.plan!, share, conform, area, ...(sameCores !== undefined ? { sameCores } : {}), ...(b.split ? { split: true } : {}), status: b.status, depth: b.altTried ?? 0, noise, teilung: b.geom?.['teilung'] };
    }
    const restart = (geom: FloorplanBlockGeometry, s: Record<string, unknown>, onlyIfNew = false): boolean => {
      // Lässt sich die Stufe gar nicht anlegen (z. B. Ecke teilen: beide Arme unter 6 m), bleibt der Stand davor mit seinem Hinweis
      // stehen. Vorher überschrieb „Teilstücke zu kurz“ den eigentlichen Grund des Generators (23.11.2026: Eckabschnitt mit neun
      // Geschossen, Hochhaus – außerhalb des Anwendungsbereichs).
      const prev = { status: b.status, plan: b.plan, geom: b.geom, parts: b.parts, split: b.split, quietRetry: b.quietRetry, reserved: b.reserved, reason: b.reason };
      b.status = 'pending';
      delete b.plan;
      b.geom = geom;
      // onlyIfNew: dieselben Eingaben wie eben gerechnet (die Einstellung ändert an diesem Abschnitt nichts) sind keine neue Stufe –
      // sonst käme derselbe Stand aus dem Cache zurück und der Block hieße „cached“ statt „done“
      const keys = (ps: BlockJob['parts']) => (ps ?? []).map((q) => q.key).join('|');
      if (this.plan(mod, b, s) && !(onlyIfNew && keys(b.parts) === keys(prev.parts))) return true;
      Object.assign(b, prev);
      for (const k of ['plan', 'geom', 'split', 'quietRetry', 'reserved', 'reason'] as const) if (prev[k] === undefined) delete b[k];
      return false;
    };
    if (!has && b.quietRetry && !b.quietTried) {
      b.quietTried = true;
      if (restart(b.geom!, { ...settings, skewNoise: false })) return true;
    }
    // Umweltwerte (Dok. 49: Lärmkarte, Besonnung, Gefahren) dürfen höchstens umsortieren: ohne Plan dieselbe Teilung ohne sie
    if (!has && !b.envTried && addedEnvironmentValues(b.geom, b.geomUser)) {
      b.envTried = true;
      if (restart(withoutEnvironmentValues(b.geom!, b.geomUser), settings)) return true;
    }
    const alt = (b.geom?.['teilung'] as { alt?: unknown } | undefined)?.alt;
    // Staffelgeschoss mit den Kernen von unten: die Ersatzstufen („nur Kerne“, freie Suche) ändern den Kern – nur noch, wenn kein
    // regelkonformer Plan vorliegt
    const keepCores = b.best?.sameCores === true && b.best.conform;
    // … und die Teilung aus dem Regelgeschoss (Nutzer 18.12.2026, Neustadt Abschnitt 5: die RG-Teilung lag mit 15,8 % Erschließung knapp
    // über CIRCULATION_LIMIT, die Ersatzstufe mit freier Teilung gewann – Bäder nicht mehr über den Bädern): regelkonform bleibt sie
    const keepBelow = b.belowTeilung === true && b.best?.conform === true;
    if ((!b.best || !b.best.conform || (b.best.share > CIRCULATION_LIMIT && !keepCores && !keepBelow)) && alt && (b.altTried ?? 0) < MAX_ALT) {
      b.altTried = (b.altTried ?? 0) + 1;
      b.quietTried = false;
      if (restart({ ...b.geom!, teilung: alt }, settings)) return true;
    }
    // Windmühle (Dok. 69 §13): Wohnung ohne regelkonformen Grundriss – nächste Platte bzw. ein Typ kleiner (fanArm.alt)
    const fanAlt = (b.geom?.['fanArm'] as { alt?: unknown } | undefined)?.alt;
    if ((!b.best || !b.best.conform) && fanAlt && (b.altTried ?? 0) < FAN_MAX_ALT) {
      b.altTried = (b.altTried ?? 0) + 1;
      if (restart({ ...b.geom!, fanArm: fanAlt }, settings)) return true;
    }
    if (b.best) {
      // bester gelieferter Plan der Kette
      b.plan = b.best.plan;
      b.status = b.best.status === 'done' || b.status === 'done' ? 'done' : b.best.status;
      if (b.best.split) b.split = true;
      else delete b.split;
      if (b.best.depth > 0) b.teilungAlt = b.best.depth;
      else delete b.teilungAlt;
      if (b.best.teilung) b.planTeilung = b.best.teilung;
      else delete b.planTeilung;
      const gap = b.blockIndex >= STAFFEL_BLOCK ? staffelGap(b.geom, b.plan) : null;
      if (gap) b.gapM2 = gap;
      else delete b.gapM2;
      delete b.best;
      delete b.preview;
      return false;
    }
    // nicht nach SKEW-UNSAFE: ohne Reserve ließe sich der Grundriss noch schlechter zurückdrehen; die Meldung bleibt (kein Teilen)
    if (b.reserved && !b.noReserveTried && b.geom0 && !b.plan?.notice_de?.startsWith('SKEW-UNSAFE')) {
      b.noReserveTried = true;
      if (restart(b.envTried ? withoutEnvironmentValues(b.geom0, b.geomUser) : b.geom0, { ...settings, skewReserve: false })) return true;
    }
    // schiefe Ecke ohne Variante: noch einmal ohne den an die Fassadeninnenkante gerückten Eckkern (Nutzer 12.12.2026; an der spitzen
    // 84°-Ecke plante der Generator mit ihm nicht)
    if (!b.plan?.variants.length && !b.coreInnerTried && settings['skewCoreInner'] !== false && (b.geom?.centerline.length ?? 0) >= 3) {
      b.coreInnerTried = true;
      if (restart(b.geom ?? b.geom0!, { ...settings, skewCoreInner: false }, true)) return true;
    }
    if (this.needsSplit(b, settings)) {
      b.retried = true;
      return restart(b.geom ?? b.geom0!, { ...settings, splitCorners: 'all' });
    }
    return false;
  }

  /** Winkel (Knick in der Mittellinie) ohne Variante und ohne Rückfall-Versuch */
  private needsSplit(b: BlockJob, settings: Record<string, unknown>): boolean {
    // Teilung mit nur einem Kern (Eckabschnitt der Engine): geteilt bliebe ein Teilstück ohne Kern, das ohne freie Suche nie plant –
    // der Rückfall ersetzte nur den eigentlichen Grund durch „Kern liegt im abgeschnittenen Stück“ (Staging 01.12.2026)
    const t = b.geom?.['teilung'] as { cores?: unknown[]; externalCores?: unknown[] } | undefined;
    const cores = (t?.cores?.length ?? 0) + (t?.externalCores?.length ?? 0);
    if (t && cores < 2 && settings['freeFallback'] !== true) return false;
    // SKEW-UNSAFE: kein Rückfall auf Teilen (Nutzervorgabe), die Meldung wird ausgeliefert
    return !b.retried && !b.plan?.variants.length && !b.plan?.notice_de?.startsWith('SKEW-UNSAFE') && (b.geom?.centerline.length ?? 0) >= 3;
  }

  /** setzt den Plan des Blocks aus den platzierten Teilstücken zusammen (Quellenhinweis aktuell, nicht aus dem Cache) */
  private finishBlock(mod: FloorplanModule, b: BlockJob, buildingId: string, status: 'done' | 'cached') {
    const plans = b.parts.map((p) => p.plan).filter((p): p is FloorplanDTO => !!p);
    b.plan = mod.combinePlans(plans, { buildingId, blockIndex: b.blockIndex, attribution: mod.attributionText() });
    // Staffelgeschoss (Nutzer 12.12.2026: „keine einzelnen Balkone zeichnen“): der Rücksprung ist die Dachterrasse
    if (b.blockIndex >= STAFFEL_BLOCK) b.plan = withoutBalconies(b.plan);
    // Eckteilung aus einer älteren Engine-Version (vor Revision 2: Wohnungen über beliebige Kernseiten erschlossen) ohne Grundriss:
    // Hinweis, den Baukörper neu zu generieren (Nutzer 13.11.2026: Eingänge nur am Geschosspodest, Eckkern mit Stichflur)
    const rev = (b.geom?.['teilung'] as { revision?: number } | undefined)?.revision;
    if (!b.plan.variants.length && (b.geom?.centerline.length ?? 0) >= 3 && b.geom?.['teilung'] && (rev ?? 1) < 2) {
      const hint = 'Die Wohnungsteilung dieser Ecke stammt aus einer älteren Version – bitte den Baukörper neu generieren und die Grundrisse danach berechnen.';
      b.plan = { ...b.plan, notice_de: b.plan.notice_de ? `${b.plan.notice_de} ${hint}` : hint };
    }
    // Punkthaus-Teilung vor Revision 16 (Querkern innen: die Wohnung hinter Treppe und Aufzug hat keinen Eingang) ohne Grundriss:
    // derselbe Hinweis – seit Revision 16 steht dort der Eckkern mit Stichflur, die gespeicherte Teilung muss neu entstehen
    if (!b.plan.variants.length && b.geom && (rev ?? 1) < 16 && isOldPointTeilung(b.geom)) {
      const hint = 'Die Wohnungsteilung dieses Punkthauses stammt aus einer älteren Version (Kern ohne Stichflur) – bitte den Baukörper neu generieren und die Grundrisse danach berechnen.';
      b.plan = { ...b.plan, notice_de: b.plan.notice_de ? `${b.plan.notice_de} ${hint}` : hint };
    }
    const gap = b.blockIndex >= STAFFEL_BLOCK ? staffelGap(b.geom, b.plan) : null;
    if (gap) b.gapM2 = gap;
    else delete b.gapM2;
    delete b.preview;
    b.status = status;
    for (const p of b.parts) delete p.input;
  }

  private generator(mod: FloorplanModule): GeneratorLike {
    const w = this.ctx.cfg.floorplanWorkers;
    const unitCache = this.ctx.cfg.floorplanUnitCache;
    this.gen ??= mod.createServerGenerator({ ...(w > 0 ? { workers: w } : {}), ...(unitCache ? { deriveStorePath: unitCache } : {}) });
    return this.gen;
  }

  private pump() {
    while (this.running.size < MAX_RUNNING_JOBS) {
      const job = this.queue.shift();
      if (!job) return;
      this.running.set(job, new Set());
      job.status = 'running';
      void this.runJob(job).finally(() => {
        this.running.delete(job);
        this.pump();
      });
    }
  }

  private async runJob(job: FloorplanJob) {
    const mod = this.mod ?? (await loadFloorplan());
    if (!mod) {
      job.status = 'failed';
      job.error = 'Grundrissgenerator nicht verfügbar';
      job.finishedAt = nowIso();
      this.emit(job, 'floorPlanReady');
      return;
    }
    let computed = 0;
    // Blöcke gleichzeitig (Performance 09.12.2026): jeder Block geht seine Teilstücke und seine Rückfallkette (nextStage) selbst
    // durch; welcher Plan entsteht, hängt nur von seinen eigenen Eingaben ab, nicht von der Reihenfolge
    const runs = new Map<number, Promise<void>>();
    const start = (b: BlockJob): Promise<void> => {
      let p = runs.get(b.blockIndex);
      if (!p) runs.set(b.blockIndex, (p = runBlock(b).then(() => frontByShafts(b))));
      return p;
    };
    // Staffelgeschoss (Nutzer 12.12.2026: „warum hat die beste Variante das Bad an einer anderen Stelle?“): am Ende – nach allen
    // Rückfallstufen, die die erste Variante bewerten – steht unter den regelkonformen Varianten die vorn, die die meisten Schächte
    // des Regelgeschosses weiterführt
    const frontByShafts = (b: BlockJob): void => {
      if (b.blockIndex < STAFFEL_BLOCK || !b.plan?.variants.length) return;
      // Treppe und Aufzug exakt wie darunter (Nutzer 17.12.2026) – sonst kein Grundriss statt eines anderen Treppenhauses
      if (b.coreRef?.length) {
        // schiefe Ecke: die Rückverformung lässt den Kern um Zentimeter wandern – exakt auf die Lage darunter rücken
        const ref = b.coreRef;
        b.plan = { ...b.plan, variants: b.plan.variants.map((v) => pinCoresToBelow(v, ref)) };
        const keep = onlySameCores(b.plan.variants, b.coreRef);
        if (!keep.length) {
          b.plan = { ...b.plan, variants: [], notice_de: 'Kein Grundriss mit dem Treppenhaus des Geschosses darunter gefunden – Treppen und Aufzüge liegen in allen Geschossen an derselben Stelle.' };
          delete b.gapM2;
          return;
        }
        if (keep.length < b.plan.variants.length) b.plan = { ...b.plan, variants: keep.map((v, i) => ((v as { rank?: number }).rank !== undefined ? { ...v, rank: i + 1 } : v)) };
      }
      if (b.plan.variants.length < 2) return;
      const below = job.blocks.find((x) => x.blockIndex === b.blockIndex - STAFFEL_BLOCK)?.plan;
      const sh = (below?.variants.find((v) => v.conform !== false) ?? below?.variants[0])?.['shafts'] as { x: number; y: number }[][] | undefined;
      if (sh?.length) b.plan = { ...b.plan!, variants: byShaftMatch(b.plan!.variants, sh) };
      // Kerne wie darunter zuerst (Nutzer 13.12.2026) – vor allen anderen Sortierungen
      if (b.coreRef?.length) b.plan = { ...b.plan!, variants: byCoreMatch(b.plan!.variants, b.coreRef) };
    };
    const runBlock = async (b: BlockJob): Promise<void> => {
      // Staffelgeschoss (Nutzer 12.12.2026: Bad über dem Bad des Regelgeschosses): die Schächte der ersten Variante darunter als
      // feste Schächte; liegen sie außerhalb des zurückgesetzten Umrisses, entfallen sie (Adapter)
      const below = b.blockIndex >= STAFFEL_BLOCK ? job.blocks.find((x) => x.blockIndex === b.blockIndex - STAFFEL_BLOCK) : undefined;
      if (below && b.status === 'pending' && b.geom) {
        await start(below);
        const v0 = below.plan?.variants.find((v) => v.conform !== false) ?? below.plan?.variants[0];
        const sh = v0?.['shafts'] as { x: number; y: number }[][] | undefined;
        // Kerne wie darunter (Nutzer 13.12.2026: „Treppen und Aufzug (generell Kerne) sollten in allen Geschossen immer gleich sein!“)
        const cl = ((v0?.['cores'] as { stair?: { x: number; y: number }[]; lift?: { x: number; y: number }[] }[] | undefined) ?? [])
          .filter((c) => (c.stair?.length ?? 0) >= 3)
          .map((c) => ({ stair: c.stair!, ...(c.lift && c.lift.length >= 3 ? { lift: c.lift } : {}) }));
        if (cl.length) b.coreRef = cl;
        if ((sh?.length || cl.length) && b.status === 'pending') {
          // Wohnungen darunter als Teilung (withBelowUnits): das Staffelgeschoss entsteht aus dem Regelgeschoss
          let g0 = withBelowUnits(b.geom, v0);
          if (g0 === b.geom && below.geom) g0 = withBelowFieldsSkew(b.geom, below.planTeilung ? ({ ...below.geom, teilung: below.planTeilung } as FloorplanBlockGeometry) : below.geom, v0);
          if (g0 !== b.geom) b.belowTeilung = true;
          b.geom = { ...g0, ...(sh?.length ? { fixedShafts: sh } : {}), ...(cl.length ? { fixedCoreLayouts: cl } : {}) } as FloorplanBlockGeometry;
          b.shaftHint = !!sh?.length;
          if (!this.plan(mod, b, b.settings ?? {})) {
            // ohne feste Schächte erneut – die Kerne von unten bleiben fest (Nutzer 17.12.2026: Treppen in allen Geschossen gleich)
            b.geom = { ...g0, ...(cl.length ? { fixedCoreLayouts: cl } : {}) } as FloorplanBlockGeometry;
            b.shaftHint = false;
            b.status = 'pending';
            delete b.reason;
            this.plan(mod, b, b.settings ?? {});
          }
        }
      }
      while (b.status === 'pending') {
        if ((job.status as JobStatus) === 'cancelled') return;
        b.status = 'running';
        let fresh = false;
        try {
          await Promise.all(b.parts.map(async (part) => {
            if (part.plan || (job.status as JobStatus) === 'cancelled') return;
            // gleiches Teilstück weiter vorn im Auftrag (oder parallel gerechnet) → aus dem Cache
            const hit = this.cacheGet(part.key);
            if (hit) {
              part.plan = placeMitred(mod, hit, part.frame, part.skew, b);
              return;
            }
            const same = this.inflight.get(part.key);
            if (same) {
              const r = await same;
              if (!r.braked) {
                part.plan = placeMitred(mod, r.plan, part.frame, part.skew, b);
                return;
              }
            }
            const run = this.runPart(mod, job, b, part);
            this.inflight.set(part.key, run);
            try {
              const r = await run;
              part.plan = placeMitred(mod, r.plan, part.frame, part.skew, b);
              fresh = true;
            } finally {
              if (this.inflight.get(part.key) === run) this.inflight.delete(part.key);
            }
          }));
          if ((job.status as JobStatus) === 'cancelled') {
            b.status = 'cancelled';
            return;
          }
          this.finishBlock(mod, b, job.buildingId, fresh ? 'done' : 'cached');
          if (fresh) computed++;
          if (b.shaftHint && !conformPlan(b.plan) && b.geom) {
            // mit den Schächten von unten kein regelkonformer Grundriss: wie bisher frei planen
            b.shaftHint = false;
            // die Kernlage von unten bleibt: sie wählt nur unter gleich guten Skeletten (Generator sameCoreLayout)
            const { fixedShafts: _drop, ...rest } = b.geom as FloorplanBlockGeometry & { fixedShafts?: unknown };
            b.geom = rest as FloorplanBlockGeometry;
            delete b.plan;
            b.status = 'pending';
            if (this.plan(mod, b, b.settings ?? {})) continue;
          }
          // Rückfallkette: ohne Lärmangaben, Ersatzteilungen (auch bei nicht regelkonformen Plänen), ohne Reserve der schiefen Ecke,
          // Ecken teilen (siehe nextStage)
          this.nextStage(mod, b, b.settings ?? {});
        } catch (err) {
          if ((job.status as JobStatus) === 'cancelled') {
            b.status = 'cancelled';
            return;
          }
          b.status = 'failed';
          b.reason = err instanceof Error ? err.message : String(err);
          console.warn('[api] floorplan block failed', job.id, b.blockIndex, b.reason);
        }
      }
    };
    await Promise.all(job.blocks.map(start));
    if ((job.status as JobStatus) === 'cancelled') return;
    const anyOk = job.blocks.some((b) => b.status === 'done' || b.status === 'cached');
    if (computed > 0 && job.cost > 0) {
      try {
        this.deps.charge(job.userId, job.cost, job.id);
        job.charged = true;
      } catch (err) {
        console.warn('[api] floorplan charge failed', job.id, err instanceof Error ? err.message : err);
      }
    }
    job.status = anyOk ? 'done' : 'failed';
    if (!anyOk) job.error = job.blocks.map((b) => b.reason).filter(Boolean).join(' · ') || 'Kein Grundriss gefunden';
    job.finishedAt = nowIso();
    job.progress = null;
    // Dok. 131 Stufe 5: Nutzung der Bibliotheksmuster je Abschnitt (bester Grundriss) – nie blockierend
    recordJobPatternUsage(this.ctx, job.userId, job.projectId, job.buildingId, job.blocks.filter((b) => b.status === 'done' || b.status === 'cached').map((b) => ({ blockIndex: b.blockIndex, plan: b.plan })));
    this.emit(job, 'floorPlanReady');
  }

  /** ein Teilstück im Generator rechnen (mit Fortschritt und Vorschau); Ergebnisse ohne Notbremse kommen in den Cache */
  private async runPart(mod: FloorplanModule, job: FloorplanJob, b: BlockJob, part: BlockJob['parts'][number]): Promise<{ plan: FloorplanDTO; braked: boolean }> {
    const accept = mod.skewAcceptor?.(part.frame, part.skew);
    const h = this.generator(mod).generate(part.input, accept ? { accept } : undefined);
    const handles = this.running.get(job);
    handles?.add(h);
    let last = 0;
    let lastPreview = 0;
    const t0 = Date.now();
    const off = h.onProgress((p) => {
      const now = Date.now();
      const prev = job.progress?.blockIndex === b.blockIndex ? job.progress : null;
      const found = p.partial ? p.partial.variants.length : (prev?.found ?? 0);
      job.progress = {
        blockIndex: b.blockIndex,
        phase: p.phase,
        jobsDone: p.jobsDone,
        jobsTotal: p.jobsTotal,
        checked: Math.max(prev?.checked ?? 0, p.partial?.stats.candidates ?? 0),
        found,
        elapsedMs: now - t0,
        previewRev: prev?.previewRev ?? 0,
      };
      // bereits gefundene Varianten sofort zeigen (vorläufig, ohne Ergebnis-Hash)
      if (p.partial?.variants.length && p.phase !== 'final' && now - lastPreview >= PREVIEW_MIN_MS) {
        lastPreview = now;
        try {
          const dto = mod.resultToDTO(p.partial, mod.IDENTITY_FRAME, { buildingId: job.buildingId, blockIndex: b.blockIndex, attribution: null, maxVariants: 5 });
          dto.variants = dto.variants.map((v, i) => ({ ...v, key: `preview-${i}` }));
          const placed = placeMitred(mod, dto, part.frame, part.skew, b);
          const others = b.parts.filter((q) => q !== part && q.plan).map((q) => q.plan!);
          b.preview = others.length ? mod.combinePlans([...others, placed], { buildingId: job.buildingId, blockIndex: b.blockIndex, attribution: null }) : placed;
          job.progress.previewRev++;
        } catch (err) {
          console.warn('[api] floorplan preview failed', err instanceof Error ? err.message : err);
        }
      }
      if (now - last >= PROGRESS_MIN_MS) {
        last = now;
        this.emit(job, 'floorPlanProgress');
      }
    });
    try {
      const r = await h.result;
      const plan = mod.resultToDTO(r, mod.IDENTITY_FRAME, { buildingId: '', blockIndex: b.blockIndex, attribution: null, maxVariants: 5 });
      // auch Ergebnisse ohne Variante speichern (gleicher erfolgloser Lauf nicht noch einmal); abgebrochene nie
      const braked = !!r.stats.safetyBrakeHit;
      if (!braked) this.cachePut(part.key, plan);
      return { plan, braked };
    } finally {
      off();
      handles?.delete(h);
    }
  }

  private emit(job: FloorplanJob, event: 'floorPlanProgress' | 'floorPlanReady') {
    this.ctx.rt.toUser(job.userId, event, { jobId: job.id, status: job.status, progress: job.progress, buildingId: job.buildingId });
  }

  private cacheGet(key: string): FloorplanDTO | null {
    const row = this.ctx.db.prepare('SELECT dto FROM floorplan_cache WHERE key = ?').get(key) as { dto: string } | undefined;
    if (!row) return null;
    this.ctx.db.prepare('UPDATE floorplan_cache SET hits = hits + 1, last_used_at = ? WHERE key = ?').run(nowIso(), key);
    return JSON.parse(row.dto) as FloorplanDTO;
  }

  private cachePut(key: string, dto: FloorplanDTO) {
    const now = nowIso();
    this.ctx.db
      .prepare('INSERT INTO floorplan_cache (key, dto, created_at, last_used_at, hits) VALUES (?, ?, ?, ?, 0) ON CONFLICT(key) DO UPDATE SET dto = excluded.dto, last_used_at = excluded.last_used_at')
      .run(key, JSON.stringify(dto), now, now);
  }

  private gc() {
    const cutoff = Date.now() - KEEP_FINISHED_MS;
    for (const [id, j] of this.jobs) if (j.finishedAt && Date.parse(j.finishedAt) < cutoff) this.jobs.delete(id);
  }
}

/**
 * Punkthaus-Teilung (Windmühle): gerader Abschnitt mit genau einem Kern und vier Feldern, der Kern liegt innen – jede Kernecke
 * bleibt mindestens 2,5 m hinter der Längsfassade (Abstand zur Mittellinie ≤ halbe Tiefe − 2,5 m).
 */
/**
 * Verbund (Dok. 69 §8): Fugen und verdeckte Strecken des Gebäudes als Trennwände an den Generator (BlockGeometry.partyEnds und
 * partySpans, wie Stoß-Ecken im selben Gebäude). So plant er dort von vornherein keine Fenster und Freisitze und legt Kern und
 * Nebenräume an die Wand, statt dass coverDTO Fenster nachträglich entfernt.
 */
export function withComplex(building: Record<string, unknown>, blockIndex: number, g: FloorplanBlockGeometry): FloorplanBlockGeometry {
  const fp = building.footprint as { type?: string; points?: Pt[]; joints?: { start?: number; end?: number }; covered?: { a: Pt; b: Pt }[] } | undefined;
  if (!fp || (!fp.joints && !fp.covered?.length)) return g;
  const cl = g.centerline;
  const near = (p: Pt, q: Pt | undefined) => !!q && Math.hypot(p.x - q.x, p.y - q.y) <= 0.5;
  const pts = fp.points ?? [];
  const pe = (g.partyEnds ?? {}) as { start?: boolean; end?: boolean };
  const partyEnds = {
    start: pe.start || (fp.joints?.start !== undefined && near(cl[0]!, pts[0])),
    end: pe.end || (fp.joints?.end !== undefined && near(cl[cl.length - 1]!, pts[pts.length - 1])),
  };
  // verdeckte Strecke (auf der Fassadenlinie) auf die Mittellinie projizieren: Segment, dessen halbe Tiefe passt
  const spans: { side: 'left' | 'right'; a: Pt; b: Pt }[] = [...((g.partySpans as { side: 'left' | 'right'; a: Pt; b: Pt }[] | undefined) ?? [])];
  const widths = g.widths as number[] | undefined;
  for (const c of fp.covered ?? []) {
    for (let k = 0; k + 1 < cl.length; k++) {
      const a = cl[k]!;
      const d = { x: cl[k + 1]!.x - a.x, y: cl[k + 1]!.y - a.y };
      const L = Math.hypot(d.x, d.y);
      if (L < 1e-6) continue;
      const u = { x: d.x / L, y: d.y / L };
      const half = (widths?.[k] ?? g.width) / 2;
      const loc = (p: Pt) => ({ s: (p.x - a.x) * u.x + (p.y - a.y) * u.y, n: u.x * (p.y - a.y) - u.y * (p.x - a.x) });
      const la = loc(c.a);
      const lb = loc(c.b);
      if (Math.abs(Math.abs(la.n) - half) > 0.5 || Math.abs(Math.abs(lb.n) - half) > 0.5 || Math.sign(la.n) !== Math.sign(lb.n)) continue;
      const s0 = Math.max(0, Math.min(la.s, lb.s));
      const s1 = Math.min(L, Math.max(la.s, lb.s));
      if (s1 - s0 < 0.5) continue;
      spans.push({ side: la.n > 0 ? 'left' : 'right', a: { x: a.x + u.x * s0, y: a.y + u.y * s0 }, b: { x: a.x + u.x * s1, y: a.y + u.y * s1 } });
    }
  }
  return { ...g, partyEnds, ...(spans.length ? { partySpans: spans } : {}) };
}

/** Gelenkdaten eines Blocks (gerade Mittellinie mit `mitre`, engine segmentation.ts) */
function mitreOf(building: Record<string, unknown>, blockIndex: number): { mitre?: BlockJob['mitre']; relief?: BlockJob['relief']; covered?: BlockJob['covered'] } {
  const bl = ((building.detailing as { blocks?: Record<string, any>[] } | undefined)?.blocks ?? [])[blockIndex];
  const cov = (building.footprint as { covered?: { a: Pt; b: Pt }[] } | undefined)?.covered;
  const clr = bl?.centerline as Pt[] | undefined;
  const jogs = bl?.relief as { side: 1 | -1; u0: number; u1: number; d: number }[] | undefined;
  const width = Number(bl?.widths?.[0] ?? (building.footprint as { width?: number } | undefined)?.width ?? 0);
  const relief = {
    ...(jogs?.length && clr?.length === 2 && width > 0 ? { relief: { line: [clr[0]!, clr[1]!] as [Pt, Pt], width, jogs } } : {}),
    ...(cov?.length ? { covered: cov } : {}),
  };
  const m = bl?.mitre as { start?: number; end?: number } | undefined;
  const cl = bl?.centerline as Pt[] | undefined;
  if (!m || !cl || cl.length !== 2 || !(Math.abs(m.start ?? 0) > 1e-6 || Math.abs(m.end ?? 0) > 1e-6)) return relief;
  return { ...relief, mitre: { line: [cl[0]!, cl[1]!], ...(m.start !== undefined ? { start: m.start } : {}), ...(m.end !== undefined ? { end: m.end } : {}) } };
}

/** Plan setzen und am Gelenk scheren: jeder Punkt {x, y} des gesetzten Plans (Gebäudekoordinaten) geht durch mitreWarp */
function placeMitred<T>(mod: FloorplanModule, dto: T, frame: unknown, skew: unknown[] | undefined, b: BlockJob): T {
  const placed0 = mod.placeDTO(dto, frame, skew);
  // plastische Fassade: Sprünge nach dem Setzen (und nach der Gelenk-Scherung, die die Enden betrifft – Sprünge halten Abstand dazu)
  // das Bauteilmodell des Editors bekommt dieselben Sprünge (planedit planRelief.ts) – sonst zeichnet und rechnet er in der alten Flucht
  const placed1 = b.relief ? reliefPlanModel(placed0, reliefDTO(placed0, b.relief.line[0], b.relief.line[1], b.relief.width, b.relief.jogs), b.relief.line[0], b.relief.line[1], b.relief.width, b.relief.jogs) : placed0;
  // Verbund: an verdeckten Strecken keine Fenster, Freisitz-Türen, Freisitze
  const placed = b.covered?.length ? coverDTO(placed1, b.covered) : placed1;
  if (!b.mitre) return placed;
  const f = mitreWarp(b.mitre.line[0], b.mitre.line[1], b.mitre);
  const walk = (v: unknown, key?: string): unknown => {
    if (Array.isArray(v)) {
      // Bauteilmodell (variants[].model): Wände, Öffnungen, Möbel über den Rahmen mitscheren (Nutzer 13.12.2026: sonst zeichnete die App
      // die Wände am Gelenk rechtwinklig, die Räume schräg – die Flügel eines Verbunds überlappten an der Fuge)
      if (key === 'model' && mod.warpModel) return v.map((md) => (md && typeof md === 'object' && (md as { frame?: unknown }).frame ? mod.warpModel!(md, f) : md));
      return v.map((x) => walk(x));
    }
    if (v && typeof v === 'object') {
      const o = v as Record<string, unknown>;
      if (typeof o.x === 'number' && typeof o.y === 'number' && Object.keys(o).every((k) => k === 'x' || k === 'y' || k === 'z')) {
        const q = f({ x: o.x, y: o.y });
        return { ...o, x: q.x, y: q.y };
      }
      const out: Record<string, unknown> = {};
      // Bauteilmodell ohne warpModel (ältere Pakete): lokale Punkte über den affinen Rahmen {o, ox, oy} – der Rahmen darf nicht geschert
      // werden (das Modell bliebe sonst verzerrt); das Modell bleibt am Gelenk rechteckig
      for (const [k, x] of Object.entries(o)) out[k] = k === 'frame' ? x : walk(x, k);
      return out;
    }
    return v;
  };
  return walk(placed) as T;
}

function isOldPointTeilung(geom: FloorplanBlockGeometry): boolean {
  const t = geom['teilung'] as { cores?: { rect?: { x: number; y: number }[] }[]; fields?: unknown[] } | undefined;
  const cl = geom.centerline;
  if (!t || cl.length !== 2 || t.cores?.length !== 1 || t.fields?.length !== 4) return false;
  const pts = t.cores[0]?.rect ?? [];
  const [a, b] = cl as [{ x: number; y: number }, { x: number; y: number }];
  const len = Math.hypot(b.x - a.x, b.y - a.y);
  if (!pts.length || !(len > 0)) return false;
  const off = (p: { x: number; y: number }) => Math.abs(((p.x - a.x) * (b.y - a.y) - (p.y - a.y) * (b.x - a.x)) / len);
  return pts.every((p) => off(p) <= geom.width / 2 - 2.5);
}

/**
 * Grundriss ohne einzelne Balkone (Staffelgeschoss, Nutzer 12.12.2026): der Rücksprung ist die Dachterrasse, die Fenstertüren führen
 * auf sie. Balkone entfallen in der Wohnungsliste (Plan, 3D ohne Bauteilmodell) und im Bauteilmodell (3D, Editor); ihr Anteil an der
 * Wohnfläche ebenso. Loggien im Umriss bleiben. Der Generator plant unverändert – er verlangt je Wohnung einen Freisitz.
 */
export function withoutBalconies(plan: FloorplanDTO): FloorplanDTO {
  type Fs = { kind?: string; areaM2?: number };
  const variants = (plan.variants as unknown as Record<string, unknown>[]).map((v) => {
    const units = ((v['units'] as Record<string, unknown>[] | undefined) ?? []).map((u) => {
      const fs = (u['freisitze'] as Fs[] | undefined) ?? [];
      const gone = fs.filter((f) => f.kind === 'balcony');
      if (!gone.length) return u;
      const less = gone.reduce((a, f) => a + (f.areaM2 ?? 0), 0);
      return { ...u, freisitze: fs.filter((f) => f.kind !== 'balcony'), ...(typeof u['woflvM2'] === 'number' ? { woflvM2: Math.round((u['woflvM2'] - less) * 100) / 100 } : {}) };
    });
    const model = Array.isArray(v['model']) ? (v['model'] as Record<string, unknown>[]).map((m) => (Array.isArray(m['balconies']) ? { ...m, balconies: (m['balconies'] as Fs[]).filter((x) => x.kind !== 'balcony') } : m)) : v['model'];
    return { ...v, units, ...(model !== undefined ? { model } : {}) };
  });
  return { ...plan, variants: variants as unknown as FloorplanDTO['variants'] };
}

/**
 * Blöcke der Staffelgeschosse eines Auftrags (Dok. 118, Engine staffelPlanBuilding): Geometrie des zurückgesprungenen Abschnitts mit den
 * Trennwand-Enden und Umweltwerten des Regelgeschosses, Wohnungsmix mit größeren Wohnungen. `skipped`: Abschnitte mit Staffelgeschoss,
 * die (noch) keinen Grundriss bekommen können – mit Grund.
 */
export function staffelJobs(mod: FloorplanModule, req: Pick<JobRequest, 'building' | 'userBuilding'>, geoms: FloorplanBlockGeometry[], userGeoms: FloorplanBlockGeometry[] | null, settings: Record<string, unknown>): {
  jobs: { blockIndex: number; geom: FloorplanBlockGeometry; geomUser?: FloorplanBlockGeometry; settings: Record<string, unknown> }[];
  skipped: { blockIndex: number; reason_de: string }[];
} {
  let st: ReturnType<typeof staffelPlanBuilding> = null;
  try {
    st = staffelPlanBuilding(req.building as never);
  } catch {
    st = null; // Zusatz: ohne Staffel bleibt der Auftrag wie bisher
  }
  if (!st) return staffelFanJobs(mod, req, settings);
  const sg = mod.blocksOfBuilding(st.building);
  const jobs = st.blocks.flatMap((s) => {
    const g = sg[s.blockIndex];
    const r = geoms[s.blockIndex];
    if (!g || !r) return [];
    const pick = (src: FloorplanBlockGeometry | undefined) => {
      // keine einzelnen Balkone im Staffelgeschoss (Nutzer 12.12.2026): der Rücksprung ist die Dachterrasse
      const out: FloorplanBlockGeometry = { ...g, partyEnds: r.partyEnds, noBalconies: !process.env.NOBALC_OFF };
      delete out.partySpans;
      for (const k of ENV_FIELDS) {
        if (src?.[k] !== undefined) out[k] = src[k];
        else delete out[k];
      }
      return out;
    };
    const geom = pick(r);
    const u = userGeoms?.[s.blockIndex];
    // Mix des Staffelgeschosses: größere Wohnungen, auf kleinen Geschossen kleinere (engine staffelMixFor)
    return [{ blockIndex: STAFFEL_BLOCK + s.blockIndex, geom, ...(u ? { geomUser: pick(u) } : {}), settings: { ...settings, mix: staffelMixFor(s) } }];
  });
  // ('covered': das Staffelgeschoss liegt im Grundriss des Nachbarabschnitts – kein eigener Block)
  const skipped = st.skipped.filter((x) => x.reason !== 'no-staffel' && x.reason !== 'covered').map((x) => ({ blockIndex: STAFFEL_BLOCK + x.blockIndex, reason_de: x.reason_de }));
  return { jobs, skipped };
}
