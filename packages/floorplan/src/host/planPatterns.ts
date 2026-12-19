/**
 * Muster aus Plan (Dok. 131 Stufe 1, Nutzer 17.12.2026: „bearbeitete Wohnungen als Muster in die Bibliothek speichern“).
 *
 * Eine Wohnung mit festen Maßen (Skizze im Musterrahmen: Tagseite S bei y = 0, Achsen längs = x, quer = y) wird zur Grammatik
 * eines Wohnungsmusters:
 *  1. Raster: alle Raumkanten bilden Bänder; jede Zelle gehört dem Raum, der sie deckt. Zellen ohne Raum (Schacht, Kerbe)
 *     gehen an den Nachbarraum mit dem längsten Kontakt (Nassraum zuerst) – der Generator schneidet sie wieder heraus
 *     (carveVoids).
 *  2. Baum: die Räume als Rechtecke (zusammengefasste Zellen) → Guillotine-Baum (buildGuillotine). Geht das nicht, ist der
 *     Zuschnitt nicht als Muster beschreibbar (Meldung mit den Räumen).
 *  3. Regeln: jede Teilungskette einer Achse wird ein `split` mit fester Reihenfolge (Ebene 1 Ordnung), jedes Blatt ein Raum
 *     (Ebene 2 Zuschnitt: ein Raum aus einem Blatt bleibt ein Rechteck). Maße (Ebene 3): `pref` = gemessenes Maß, `min`/`max`
 *     nach der steifsten Raumart, die die Teilung voll durchläuft, und nach der Toleranzstufe (Dok. 131 §4).
 *  4. Vertrag: Raumtags und Türen der Skizze; die Bindung an eine zertifizierte Vorlage prüft der Prüfstand wie bei eigenen
 *     Mustern des Assistenten.
 *
 * Rein und deterministisch; keine Koordinaten des Projekts im Muster (nur die Grammatik, Leitplanke P2).
 */
import type { DoorIntent, DoorPos, GRule, Mm, PatternFamily, PatternFurniture, Vec2, Rect, RoomType, SizeSpec, SlotContext, SlotKind, Typology, UnitDerivation, UnitPattern, UnitTypeKey } from '@/model';
import { GRID_MM } from '@/model';
import { hashHex } from '@/core';
import { applyD4Rect, invertT } from '@/geom';
import { frameOf } from '@/gen/unit/engine/frame';
import { buildGuillotine, decompositions, pLeaf, type PNode } from '@/gen/unit/engine/tree';
import { patternErrors } from '@/gen/unit/engine/extents';
import { compileGuard } from '@/gen/unit/engine/guards';
import type { GenBudget, LibraryCertification, ProfileView, ProjectOptions } from '@/model';
import { BUDGETS, defaultProjectOptions } from '@/core';
import { derivationQuality, derivePatternOnly } from '@/gen/unit/library/derivability';

/** Kennung von Mustern aus Plänen: MU-<Typ>-<Inhalt> (nie gleich einem Hand-, Daten- oder Assistentenmuster) */
export { PLAN_PATTERN_PREFIX } from '@/gen/unit/engine/derive';
import { PLAN_PATTERN_PREFIX } from '@/gen/unit/engine/derive';

/** Toleranzstufe beim Speichern (Dok. 131 §4); Vorgabe 'normal' (Nutzer 17.12.2026) */
export type PatternTolerance = 'eng' | 'normal' | 'weit';

/** Wohnung mit festen Maßen im Musterrahmen (mm, Feld von (0, 0) bis (W, D)) */
export interface PlanSketch {
  unitType: UnitTypeKey;
  W: Mm;
  D: Mm;
  rooms: { tag: string; type: RoomType; rects: Rect[] }[];
  /** Türen und Übergänge zwischen Raumtags (wie der Vertrag) */
  intents: DoorIntent[];
  /** Tags ohne eigenes Blatt (Freisitz), die in Türen vorkommen */
  extraTags?: { tag: string; type: RoomType }[];
  /** Schächte und Kerben des Feldes (Musterrahmen) */
  voids: Rect[];
  slotKind: SlotKind;
  typology: Typology;
  family?: PatternFamily;
  /** Wohnungseingang: Seite des Feldes, Abschnitt (mm) und Lage der Seite (x bzw. y der Kante, nur für O/N nötig) */
  entry?: { side: 'S' | 'N' | 'W' | 'E'; lo: Mm; hi: Mm; at: Mm };
  /** Türen des Plans mit Breite und Mitte (Ebene 4) */
  doors?: SketchDoor[];
  /** Möbel des Plans (Ebene 5): Art, Raum und Lage */
  furniture?: { kind: PatternFurniture['kind']; tag: string; rect: Rect }[];
}

export interface PlanPatternResult {
  ok: boolean;
  pattern: UnitPattern | null;
  errors: string[];
}

/* ---------------- Skizze aus einer Ableitung des Generators (Rücktest, Prüfstand) ---------------- */

/** Skizze einer abgeleiteten Wohnung: Räume aus dem kanonischen Rahmen in den Musterrahmen, Feld bei (0, 0). */
export function sketchFromDerivation(ctx: SlotContext, d: UnitDerivation, contractTags: readonly { tag: string; type: RoomType }[] = []): PlanSketch {
  const f = frameOf(ctx, 'pattern');
  const toPattern = invertT(f.toCanon);
  const ox = f.box.x0;
  const oy = f.box.y0;
  const loc = (r: Rect): Rect => ({ x0: r.x0 - ox, y0: r.y0 - oy, x1: r.x1 - ox, y1: r.y1 - oy });
  const rooms = d.rooms.map((rm) => ({ tag: rm.tag, type: rm.type, rects: rm.rects.map((r) => loc(applyD4Rect(toPattern, r))) }));
  const have = new Set(rooms.map((r) => r.tag));
  return {
    unitType: ctx.unitType,
    W: f.box.x1 - f.box.x0,
    D: f.box.y1 - f.box.y0,
    rooms,
    intents: d.intents.map((i) => ({ ...i })),
    extraTags: contractTags.filter((t) => !have.has(t.tag)).map((t) => ({ ...t })),
    voids: f.voids.map(loc),
    ...(f.entry && f.entry.side
      ? { entry: { side: f.entry.side, lo: f.entry.lo - (f.entry.side === 'S' || f.entry.side === 'N' ? ox : oy), hi: f.entry.hi - (f.entry.side === 'S' || f.entry.side === 'N' ? ox : oy), at: f.entry.c - (f.entry.side === 'S' || f.entry.side === 'N' ? oy : ox) } }
      : {}),
    slotKind: ctx.kind,
    typology: ctx.typology,
  };
}

/* ---------------- Raster → Rechtecke je Raum ---------------- */

const WET: ReadonlySet<RoomType> = new Set<RoomType>(['BAD', 'WC', 'KUECHE', 'KOCHNISCHE', 'WOHNKUECHE']);

/** Rechtecke je Raum, die das Feld lückenlos füllen (Zellen ohne Raum gehen an einen Nachbarn). */
/** Aussparung, die im Muster bleibt (Kerbe einer Nachbarwohnung, Podest): ab dieser Fläche oder kürzesten Seite; kleinere (Schächte) nimmt ein Raum auf */
const KEEP_VOID_MIN_SIDE: Mm = 1250;
const KEEP_VOID_MIN_AREA = 4e6;

export function tileRooms(s: PlanSketch): { tag: string; type: RoomType | null; rects: Rect[] }[] | string {
  const keep = s.voids.filter((v) => Math.min(v.x1 - v.x0, v.y1 - v.y0) >= KEEP_VOID_MIN_SIDE || (v.x1 - v.x0) * (v.y1 - v.y0) >= KEEP_VOID_MIN_AREA);
  const all: { tag: string; type: RoomType | null; rects: Rect[] }[] = [...s.rooms, ...keep.map((v) => ({ tag: '', type: null, rects: [v] }))];
  const xs = [...new Set([0, s.W, ...s.rooms.flatMap((r) => r.rects.flatMap((q) => [q.x0, q.x1])), ...s.voids.flatMap((v) => [v.x0, v.x1])])]
    .filter((x) => x >= 0 && x <= s.W)
    .sort((a, b) => a - b);
  const ys = [...new Set([0, s.D, ...s.rooms.flatMap((r) => r.rects.flatMap((q) => [q.y0, q.y1])), ...s.voids.flatMap((v) => [v.y0, v.y1])])]
    .filter((y) => y >= 0 && y <= s.D)
    .sort((a, b) => a - b);
  const nx = xs.length - 1;
  const ny = ys.length - 1;
  const lab: number[][] = [];
  for (let j = 0; j < ny; j++) {
    const row: number[] = [];
    const cy = ((ys[j] as number) + (ys[j + 1] as number)) / 2;
    for (let i = 0; i < nx; i++) {
      const cx = ((xs[i] as number) + (xs[i + 1] as number)) / 2;
      const inVoid = s.rooms.length + keep.findIndex((q) => cx > q.x0 && cx < q.x1 && cy > q.y0 && cy < q.y1);
      row.push(inVoid >= s.rooms.length ? inVoid : s.rooms.findIndex((r) => r.rects.some((q) => cx > q.x0 && cx < q.x1 && cy > q.y0 && cy < q.y1)));
    }
    lab.push(row);
  }
  // Zellen ohne Raum: Nachbar mit dem längsten Kontakt, Nassraum zuerst (wie gen/reference adapt.ts Schritt 4)
  for (let pass = 0; pass < nx + ny; pass++) {
    let open = 0;
    for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
      if ((lab[j] as number[])[i] !== -1) continue;
      const contact = new Map<number, number>();
      const add = (k: number | undefined, len: number) => {
        if (k === undefined || k < 0) return;
        contact.set(k, (contact.get(k) ?? 0) + len);
      };
      const w = (xs[i + 1] as number) - (xs[i] as number);
      const h = (ys[j + 1] as number) - (ys[j] as number);
      const room = (k: number | undefined) => (k !== undefined && k < s.rooms.length ? k : undefined);
      if (i > 0) add(room(lab[j]?.[i - 1]), h);
      if (i < nx - 1) add(room(lab[j]?.[i + 1]), h);
      if (j > 0) add(room(lab[j - 1]?.[i]), w);
      if (j < ny - 1) add(room(lab[j + 1]?.[i]), w);
      // zuerst der Raum, der mit der Zelle am ehesten ein Rechteck bleibt (Lücke im Hüllrechteck), dann Nassraum, dann Kontakt
      const cell: Rect = { x0: xs[i] as number, y0: ys[j] as number, x1: xs[i + 1] as number, y1: ys[j + 1] as number };
      // Zunahme der Lücke im Hüllrechteck, wenn der Raum die Zelle bekommt (negativ: die Zelle füllt ein Loch)
      const gap = (k: number): number => {
        let area = 0;
        let bb: Rect | null = null;
        for (let jj = 0; jj < ny; jj++) for (let ii = 0; ii < nx; ii++) {
          if ((lab[jj] as number[])[ii] !== k) continue;
          const c: Rect = { x0: xs[ii] as number, y0: ys[jj] as number, x1: xs[ii + 1] as number, y1: ys[jj + 1] as number };
          area += (c.x1 - c.x0) * (c.y1 - c.y0);
          bb = bb ? { x0: Math.min(bb.x0, c.x0), y0: Math.min(bb.y0, c.y0), x1: Math.max(bb.x1, c.x1), y1: Math.max(bb.y1, c.y1) } : c;
        }
        if (!bb) return 0;
        const before = (bb.x1 - bb.x0) * (bb.y1 - bb.y0) - area;
        const bb2 = { x0: Math.min(bb.x0, cell.x0), y0: Math.min(bb.y0, cell.y0), x1: Math.max(bb.x1, cell.x1), y1: Math.max(bb.y1, cell.y1) };
        const after = (bb2.x1 - bb2.x0) * (bb2.y1 - bb2.y0) - area - (cell.x1 - cell.x0) * (cell.y1 - cell.y0);
        return after - before;
      };
      const wet = (k: number) => Number(WET.has((all[k] as { type: RoomType }).type));
      const best = [...contact.entries()].map(([k, len]) => ({ k, len, gap: gap(k) })).sort((a, b) => a.gap - b.gap || wet(b.k) - wet(a.k) || b.len - a.len || a.k - b.k)[0];
      if (best) (lab[j] as number[])[i] = best.k;
      else open++;
    }
    if (!open) break;
  }
  if (lab.some((row) => row.includes(-1))) return 'Das Feld enthält Flächen ohne Raum, die keinem Raum zugeordnet werden können.';
  // Zellen je Raum zu Rechtecken: Läufe je Zeile, gleiche Läufe benachbarter Zeilen zusammen
  const out = all.map((r) => ({ tag: r.tag, type: r.type, rects: [] as Rect[] }));
  const openRuns = new Map<string, Rect>();
  for (let j = 0; j < ny; j++) {
    const runs: { k: number; i0: number; i1: number }[] = [];
    for (let i = 0; i < nx; i++) {
      const k = (lab[j] as number[])[i] as number;
      const last = runs[runs.length - 1];
      if (last && last.k === k && last.i1 === i) last.i1 = i + 1;
      else runs.push({ k, i0: i, i1: i + 1 });
    }
    const next = new Map<string, Rect>();
    for (const r of runs) {
      const key = `${r.k}|${r.i0}|${r.i1}`;
      const prev = openRuns.get(key);
      if (prev) {
        prev.y1 = ys[j + 1] as number;
        next.set(key, prev);
        openRuns.delete(key);
      } else next.set(key, { x0: xs[r.i0] as number, y0: ys[j] as number, x1: xs[r.i1] as number, y1: ys[j + 1] as number });
    }
    for (const [key, rect] of openRuns) out[Number(key.split('|')[0])]?.rects.push(rect);
    openRuns.clear();
    for (const [k, v] of next) openRuns.set(k, v);
  }
  for (const [key, rect] of openRuns) out[Number(key.split('|')[0])]?.rects.push(rect);
  return out.filter((r) => r.rects.length);
}

/* ---------------- Maße und Toleranz (Dok. 131 §4) ---------------- */

type Stiff = 'flex' | 'mid' | 'rigid';
const FLEX: ReadonlySet<RoomType> = new Set<RoomType>(['WOHNEN', 'WOHNKUECHE', 'SCHLAFEN', 'ZIMMER', 'SCHALTZIMMER']);
// Abstellraum mittel: Stauraum darf gestückelt sein und mit dem Keller zählen (Nutzer 17.12.2026) – er gibt ±0,25 m nach
const MID: ReadonlySet<RoomType> = new Set<RoomType>(['KUECHE', 'ESSEN', 'KOCHNISCHE', 'FREISITZ', 'ABSTELL']);
const stiffOf = (t: RoomType): Stiff => (FLEX.has(t) ? 'flex' : MID.has(t) ? 'mid' : 'rigid');
const RANK: Record<Stiff, number> = { flex: 0, mid: 1, rigid: 2 };

/** Abweichung nach unten/oben (mm) je Steifigkeit und Stufe */
function band(e: Mm, s: Stiff, tol: PatternTolerance): { down: Mm; up: Mm } {
  if (s === 'rigid') return tol === 'eng' ? { down: 0, up: 0 } : tol === 'weit' ? { down: 250, up: 250 } : { down: 125, up: 125 };
  if (s === 'mid') return tol === 'eng' ? { down: 125, up: 125 } : tol === 'weit' ? { down: 375, up: 375 } : { down: 250, up: 250 };
  if (tol === 'eng') return { down: 250, up: 250 };
  if (tol === 'weit') return { down: Math.max(0.2 * e, 625), up: Math.max(0.3 * e, 750) };
  return { down: Math.max(0.1 * e, 375), up: Math.max(0.15 * e, 375) };
}

const GROW: Record<Stiff, number> = { flex: 2, mid: 0.6, rigid: 0.1 };
const snapDown = (x: number) => Math.floor(x / GRID_MM) * GRID_MM;
const snapUp = (x: number) => Math.ceil(x / GRID_MM) * GRID_MM;
const m = (mm: Mm) => Math.round(mm) / 1000;

/** Feldspanne, in der das Muster überhaupt versucht wird (längs, quer; m) */
export const FIELD_TOLERANCE_M: Readonly<Record<PatternTolerance, { along: number; across: number }>> = {
  eng: { along: 0.25, across: 0.25 },
  normal: { along: 0.75, across: 0.5 },
  weit: { along: 1.5, across: 1.0 },
};

const leaves = (n: PNode, out: Extract<PNode, { k: 'leaf' }>[] = []): Extract<PNode, { k: 'leaf' }>[] => {
  if (n.k === 'leaf') out.push(n);
  else {
    leaves(n.lo, out);
    leaves(n.hi, out);
  }
  return out;
};
const ext = (r: Rect, a: 'x' | 'y'): Mm => (a === 'x' ? r.x1 - r.x0 : r.y1 - r.y0);

/** Steifigkeit eines Teilstücks längs der Achse: die steifste Raumart, die es voll durchläuft (sonst die weichste darin) */
function stiffAlong(n: PNode, a: 'x' | 'y'): Stiff {
  // Aussparungen (Kerbe) sind durch das Feld festgelegt: wie die steifste Raumart
  const ls = leaves(n);
  const full = ls.filter((l) => ext(l.rect, a) === ext(n.rect, a));
  const pool = full.length ? full : ls;
  let best: Stiff = full.length ? 'flex' : 'rigid';
  for (const l of pool) {
    // Diele/Flur: die Länge des Gangs gibt nach, die Breite nicht
    const corridor = (l.type === 'DIELE' || l.type === 'FLUR') && ext(l.rect, a) >= 1.5 * ext(l.rect, a === 'x' ? 'y' : 'x');
    const s = l.type === null ? 'rigid' : corridor ? 'flex' : stiffOf(l.type);
    if (full.length ? RANK[s] > RANK[best] : RANK[s] < RANK[best]) best = s;
  }
  return best;
}

function sizeOf(n: PNode, a: 'x' | 'y', tol: PatternTolerance): SizeSpec {
  const e = ext(n.rect, a);
  const s = stiffAlong(n, a);
  const b = band(e, s, tol);
  return { min: m(Math.max(GRID_MM, snapDown(e - b.down))), pref: m(e), max: m(snapUp(e + b.up)), grow: GROW[s], shrink: GROW[s] };
}

/* ---------------- Baum → Grammatik ---------------- */

function rulesOf(root: PNode, tol: PatternTolerance): GRule[] {
  const rules: GRule[] = [];
  let k = 0;
  const sym = () => `n${k++}`;
  const emit = (n: PNode, s: string) => {
    if (n.k === 'leaf') {
      rules.push(n.tag ? { id: `${s}:room`, lhs: s, rhs: { kind: 'room', type: n.type as RoomType, tag: n.tag }, refs: [], why_de: 'Raum aus dem Plan' } : { id: `${s}:void`, lhs: s, rhs: { kind: 'void' }, refs: [], why_de: 'Schacht/Kerbe' });
      return;
    }
    // Kette gleicher Achse flach machen: n-stellige Teilung in Planreihenfolge
    const kids: PNode[] = [];
    const flat = (x: PNode) => {
      if (x.k === 'cut' && x.axis === n.axis) {
        flat(x.lo);
        flat(x.hi);
      } else kids.push(x);
    };
    flat(n);
    const syms = kids.map(() => sym());
    const sizes = kids.map((c) => sizeOf(c, n.axis, tol));
    // Weiche Teile ohne Höchstmaß: sie teilen eine Feldänderung nach `grow` (statt eines Restteils, der alles nimmt und dann
    // an der Höchstfläche scheitert); die harte Raumgrenze des Generators (Aufenthaltsräume, Nutzer 05.11.2026) und die
    // Feldspanne (`requires`) begrenzen sie
    let restIdx = -1;
    let anyFlex = false;
    kids.forEach((c, i) => {
      if (stiffAlong(c, n.axis) !== 'flex') return;
      anyFlex = true;
      const sz = sizes[i] as SizeSpec;
      sizes[i] = { min: sz.min, pref: sz.pref, grow: sz.grow, shrink: sz.shrink };
    });
    if (!anyFlex) {
      // keine weiche Raumart: der größte Raum (nie die Kerbe) nimmt die Feldänderung auf, höchstens um die Feldspanne kleiner
      kids.forEach((c, i) => {
        if (c.k === 'leaf' && c.type === null) return;
        if (restIdx < 0 || ext(c.rect, n.axis) > ext((kids[restIdx] as PNode).rect, n.axis)) restIdx = i;
      });
      if (restIdx >= 0) {
        const e = ext((kids[restIdx] as PNode).rect, n.axis);
        const ft = FIELD_TOLERANCE_M[tol][n.axis === 'x' ? 'along' : 'across'] * 1000;
        const sz = sizes[restIdx] as SizeSpec;
        sizes[restIdx] = { min: m(Math.max(GRID_MM, snapDown(e - ft))), pref: sz.pref, rest: true, grow: sz.grow, shrink: sz.shrink };
      }
    }
    rules.push({
      id: `${s}:split`,
      lhs: s,
      rhs: { kind: 'split', axis: n.axis === 'x' ? 'along' : 'across', order: 'fixed', children: kids.map((_, i) => ({ sym: syms[i] as string, size: sizes[i] as SizeSpec })) },
      refs: [],
      why_de: n.axis === 'x' ? 'Reihenfolge längs der Fassade wie im Plan' : 'Zonen von der Tagseite in die Tiefe wie im Plan',
    });
    kids.forEach((c, i) => emit(c, syms[i] as string));
  };
  emit(root, 'U');
  return rules;
}

const ROOM_LABEL_DE: Partial<Record<RoomType, string>> = { WOHNKUECHE: 'Wohnküche', WOHNEN: 'Wohnen', SCHLAFEN: 'Schlafen', ZIMMER: 'Zimmer', BAD: 'Bad', WC: 'WC', ABSTELL: 'Abstell', DIELE: 'Diele', FLUR: 'Flur', KUECHE: 'Küche', ESSEN: 'Essen' };

/* ---------------- Türen und Möbel (Dok. 131 Ebenen 4 und 5) ---------------- */

/** Standardbreite einer Innentür (Rohbau, DIN 18100) und Platz neben der Tür an jeder Seite für die Gegenprobe */
export const STANDARD_DOOR_MM = 885;
const DOOR_SIDE_MM = 125;

/** Punkt des Wohnungseingangs der Skizze (Mitte des Eingangsabschnitts) */
function entryPointOf(s: PlanSketch): Vec2 | null {
  const e = s.entry;
  if (!e) return null;
  const mid = (e.lo + e.hi) / 2;
  return e.side === 'W' ? { x: 0, y: mid } : e.side === 'E' ? { x: e.at, y: mid } : e.side === 'S' ? { x: mid, y: 0 } : { x: mid, y: e.at };
}

/** längste gemeinsame Kante zweier Rechteckmengen: Lage (fest), Anfang, Ende, waagrecht? */
function sharedSeg(a: readonly Rect[], b: readonly Rect[]): { line: Mm; lo: Mm; hi: Mm; h: boolean } | null {
  let best: { line: Mm; lo: Mm; hi: Mm; h: boolean } | null = null;
  const take = (x: { line: Mm; lo: Mm; hi: Mm; h: boolean }) => {
    if (x.hi > x.lo && (!best || x.hi - x.lo > best.hi - best.lo)) best = x;
  };
  for (const p of a) for (const q of b) {
    if (p.x1 === q.x0 || q.x1 === p.x0) take({ line: p.x1 === q.x0 ? p.x1 : p.x0, lo: Math.max(p.y0, q.y0), hi: Math.min(p.y1, q.y1), h: false });
    if (p.y1 === q.y0 || q.y1 === p.y0) take({ line: p.y1 === q.y0 ? p.y1 : p.y0, lo: Math.max(p.x0, q.x0), hi: Math.min(p.x1, q.x1), h: true });
  }
  return best;
}

/**
 * Lage einer Tür auf der gemeinsamen Wand, bezogen auf den Eingang: im Drittel zum Eingang 'nahEingang', im fernen Drittel
 * 'fernEingang', sonst 'mitte'. Wände, auf denen die Tür kaum Spiel hat, bekommen keine Lage (die Heuristik findet sie ebenso).
 */
function doorPosOf(s: PlanSketch, d: SketchDoor): DoorPos | null {
  const e = entryPointOf(s);
  const ra = s.rooms.find((r) => r.tag === d.a);
  const rb = s.rooms.find((r) => r.tag === d.b);
  if (!e || !d.at || !ra || !rb) return null;
  const g = sharedSeg(ra.rects, rb.rects);
  if (!g || g.hi - g.lo < d.widthMm + 2 * DOOR_SIDE_MM + 500) return null;
  const pe = g.h ? e.x : e.y;
  const nearLo = Math.abs(pe - g.lo) <= Math.abs(pe - g.hi);
  const t = g.h ? d.at.x : d.at.y;
  const f = (nearLo ? t - g.lo : g.hi - t) / (g.hi - g.lo);
  return f < 1 / 3 ? 'nahEingang' : f > 2 / 3 ? 'fernEingang' : 'mitte';
}

/** Türangaben des Vertrags aus den Türen des Plans: Lage zum Eingang und – bei schmaler Tür – der Ausweg „schmal“ */
function intentsWithDoors(s: PlanSketch): DoorIntent[] {
  return s.intents.map((i) => {
    if (i.kind !== 'door') return { ...i };
    const d = (s.doors ?? []).find((x) => (x.a === i.a && x.b === i.b) || (x.a === i.b && x.b === i.a));
    if (!d) return { ...i };
    const pos = doorPosOf(s, d);
    return { ...i, ...(pos ? { pos } : {}), ...(d.widthMm < STANDARD_DOOR_MM ? { width: 'schmal' as const } : {}) };
  });
}

/** Möbelorte: je Möbel der nächste Bezug – Grenze zu einem Nachbarraum oder der Eingang */
function furnitureOf(s: PlanSketch): PatternFurniture[] {
  const out: PatternFurniture[] = [];
  const e = entryPointOf(s);
  const dist = (r: Rect, p: Vec2) => Math.hypot(Math.max(r.x0 - p.x, 0, p.x - r.x1), Math.max(r.y0 - p.y, 0, p.y - r.y1));
  for (const f of s.furniture ?? []) {
    const room = s.rooms.find((r) => r.tag === f.tag);
    if (!room) continue;
    let best: { near: string; d: number } | null = e && room.type === 'DIELE' ? { near: 'EINGANG', d: dist(f.rect, e) } : null;
    for (const nb of s.rooms) {
      if (nb.tag === f.tag) continue;
      const g = sharedSeg(room.rects, nb.rects);
      if (!g) continue;
      const mid = g.h ? { x: (g.lo + g.hi) / 2, y: g.line } : { x: g.line, y: (g.lo + g.hi) / 2 };
      const d = dist(f.rect, mid);
      if (!best || d < best.d - 1) best = { near: nb.tag, d };
    }
    if (best && !out.some((x) => x.kind === f.kind && x.tag === f.tag)) out.push({ tag: f.tag, kind: f.kind, near: best.near });
  }
  return out;
}

/**
 * Muster aus einer Skizze. `label_de` ist der Name (mind. 10 Zeichen; ohne: aus Typ und Räumen), `author` geht in die
 * Herkunft. Prüft Schema-nahe Regeln (Autorenprüfung, Bedingung); die Bindung an eine Vorlage und die Ableitung prüft
 * der Prüfstand (benchPlanPattern).
 */
export function patternFromSketch(s: PlanSketch, opts: { tolerance?: PatternTolerance; label_de?: string; author?: string } = {}): PlanPatternResult {
  const tol = opts.tolerance ?? 'normal';
  const tiled = tileRooms(s);
  if (typeof tiled === 'string') return { ok: false, pattern: null, errors: [tiled] };
  const box: Rect = { x0: 0, y0: 0, x1: s.W, y1: s.D };
  // Zerlegung je Raum: zuerst die mit den breitesten Teilstücken (ein 0,625 m schmaler Dielenstreifen scheitert an der
  // Mindestbreite eines Dielenarms; das Eingangsstück mit Garderobe + Flur geht), dann die übrigen, bis der Baum aufgeht
  // … mit möglichst wenigen Stücken (WinkelB Whg. 3: T-Diele in zwei statt drei Stücken) und dann die mit dem breitesten Hauptstück (größte Fläche; es trägt die Mindestbreite des Raums): eine L-Wohnküche um
  // ein Bad zerfiel sonst in einen 2,30 m tiefen Streifen als Hauptstück (WinkelB Whg. 5: 2,25 m < 3,05 m)
  const minSide = (c: Rect[]) => Math.min(...c.map((q) => Math.min(q.x1 - q.x0, q.y1 - q.y0)));
  const mainSide = (c: Rect[]) => {
    const big = c.reduce((a, q) => ((q.x1 - q.x0) * (q.y1 - q.y0) > (a.x1 - a.x0) * (a.y1 - a.y0) ? q : a));
    return Math.min(3000, big.x1 - big.x0, big.y1 - big.y0);
  };
  const options = tiled.map((r) => {
    const cands = decompositions(r.rects).sort(
      (a, b) => Number(minSide(b) >= 900) - Number(minSide(a) >= 900) || a.length - b.length || mainSide(b) - mainSide(a) || minSide(b) - minSide(a),
    );
    const seen = new Set<string>();
    return cands.filter((c) => {
      const k = JSON.stringify(c);
      if (seen.has(k)) return false;
      seen.add(k);
      return true;
    });
  });
  let root: PNode | null = null;
  const pick = options.map(() => 0);
  for (let tries = 0; tries < 64 && !root; tries++) {
    const pieces = tiled.flatMap((r, i) => ((options[i] as Rect[][])[pick[i] as number] as Rect[]).map((q) => pLeaf(q, r.tag, r.type, 'plan')));
    for (const prefer of ['y', 'x'] as const) {
      try {
        root = buildGuillotine(box, pieces, prefer, 'plan');
        break;
      } catch {
        /* andere Achse zuerst versuchen */
      }
    }
    // nächste Kombination (Zähler über die Zerlegungen der Räume)
    let i = 0;
    while (i < pick.length) {
      pick[i] = (pick[i] as number) + 1;
      if ((pick[i] as number) < (options[i] as Rect[][]).length) break;
      pick[i] = 0;
      i++;
    }
    if (i >= pick.length) break;
  }
  if (!root) return { ok: false, pattern: null, errors: ['Die Raumaufteilung lässt sich nicht in durchgehende Teilungen zerlegen (Räume greifen windmühlenartig ineinander).'] };
  const rules = rulesOf(root, tol);
  const ft = FIELD_TOLERANCE_M[tol];
  const W = m(s.W);
  const D = m(s.D);
  const requires = `ctx.width >= ${(W - ft.along).toFixed(3)} && ctx.width <= ${(W + ft.along).toFixed(3)} && ctx.depth >= ${(D - ft.across).toFixed(3)} && ctx.depth <= ${(D + ft.across).toFixed(3)}`;
  const tags = [...new Map([...tiled.filter((r): r is { tag: string; type: RoomType; rects: Rect[] } => r.tag !== '' && r.type !== null).map((r) => [r.tag, r.type] as const), ...(s.extraTags ?? []).map((t) => [t.tag, t.type] as const)]).entries()].map(([tag, type]) => ({ tag, type }));
  const contract: UnitPattern['contract'] = { template: s.unitType, tags, intents: intentsWithDoors(s) };
  const furniture = furnitureOf(s);
  const names = tiled.filter((r) => r.type && FLEX.has(r.type)).map((r) => ROOM_LABEL_DE[r.type as RoomType] ?? r.type);
  const label_de = (opts.label_de?.trim() || `${s.unitType} aus Plan, ${[...new Set(names)].join(', ')}`).slice(0, 120);
  const body = { rules, contract, requires, unitType: s.unitType, kind: s.slotKind, typology: s.typology, furniture };
  const pattern: UnitPattern = {
    id: `${PLAN_PATTERN_PREFIX}${s.unitType}-${hashHex(body).slice(0, 8)}`,
    label_de: label_de.length >= 10 ? label_de : `${label_de} – Muster aus Plan`,
    family: s.family ?? 'GENERIC',
    unitTypes: [s.unitType],
    // Feldart und Erschließung, wie der Generator sie für dieselbe Feldform vergibt (Dok. 131 Stufe 4: eine Wohnung mit Kerbe am
    // Kern liest die Umwandlung als L-Feld, der Generator nennt dasselbe Feld 'dual' – mit nur [L] griff das Muster nie)
    typologies: [...typologiesFor(s.typology)],
    slotKinds: [...slotKindsFor(s.slotKind)],
    modes: ['standard', 'BF', 'R'],
    requires,
    axiom: 'U',
    rules,
    contract,
    prior: 0.05,
    refs: [],
    source_de: `Muster aus einem bearbeiteten Grundriss (${opts.author ?? 'Plotra'})`,
    ...(furniture.length ? { furniture } : {}),
  };
  const errors = patternErrors(pattern).map((e) => e.replace(`${pattern.id}: `, ''));
  try {
    compileGuard(requires);
  } catch (e) {
    errors.push(`Bedingung: ${e instanceof Error ? e.message : String(e)}`);
  }
  return { ok: errors.length === 0, pattern, errors };
}

/**
 * Erschließungen, deren Felder dieselbe Form haben wie die Erschließung des Musters (wie der Prüfstand, derivability
 * TYPOLOGIES_OF): ein Zweispännerfeld kommt auch im Drei- und Vierspänner vor. Ob das Muster dort passt, entscheiden Feldmaße
 * (requires), Eingang, Seiten und die Ableitung.
 */
const TYPOLOGY_FAMILY: Readonly<Partial<Record<Typology, readonly Typology[]>>> = {
  Zweispaenner: ['Zweispaenner', 'Dreispaenner', 'Vierspaenner', 'Einspaenner'],
  Einspaenner: ['Einspaenner', 'Zweispaenner'],
  Mittelgang: ['Mittelgang', 'Dreispaenner', 'Vierspaenner', 'Laubengang'],
  Punkthaus: ['Punkthaus', 'Dreispaenner', 'Vierspaenner', 'Zweispaenner'],
  Vierspaenner: ['Vierspaenner', 'Dreispaenner'],
  Dreispaenner: ['Dreispaenner', 'Vierspaenner', 'Zweispaenner'],
  Laubengang: ['Laubengang'],
};
export function typologiesFor(t: Typology): readonly Typology[] {
  return TYPOLOGY_FAMILY[t] ?? [t];
}
/** Feldarten des Generators für die Feldart der Umwandlung: ein L-Feld (Wohnung mit Kerbe) ist im Generator meist ein Feld mit Kern-Aussparung */
export function slotKindsFor(k: SlotKind): readonly SlotKind[] {
  return k === 'L' ? ['L', 'dual', 'head', 'corner', 'single'] : [k];
}

/* ---------------- Rücktest (Dok. 131 §3 Schritt 6) ---------------- */

export interface PlanPatternReplay {
  /** Muster ist im Feld zulässig (Typ, Feldart, Bedingung) */
  applicable: boolean;
  /** mindestens eine regelkonforme Ableitung */
  derived: boolean;
  /** größte Abweichung einer Raumkante (Hüllrechteck je Raum, mm); null ohne Ableitung oder ohne Vergleich */
  maxDevMm: number | null;
  devByTag: { tag: string; devMm: number }[];
  reasons_de: string[];
}

const bboxOf = (rs: readonly Rect[]): Rect => ({
  x0: Math.min(...rs.map((r) => r.x0)),
  y0: Math.min(...rs.map((r) => r.y0)),
  x1: Math.max(...rs.map((r) => r.x1)),
  y1: Math.max(...rs.map((r) => r.y1)),
});

/**
 * Leitet das Muster im Feld `ctx` ab (nur dieses Muster, kein Ersatz) und vergleicht – wenn `ref` gegeben ist – jeden Raum mit
 * der Skizze (Hüllrechteck, Musterrahmen). `cert` muss eine Zertifizierung einer Bibliothek mit diesem Muster sein.
 */
export function replayPlanPattern(
  pattern: UnitPattern,
  ctx: SlotContext,
  cert: LibraryCertification,
  P: ProfileView,
  ref: PlanSketch | null = null,
  options?: ProjectOptions,
  budget: GenBudget = BUDGETS.fast,
): PlanPatternReplay {
  const opts = options ?? { ...defaultProjectOptions(), customPatterns: [pattern] };
  const run = derivePatternOnly(ctx, pattern, cert, P, budget, opts);
  if (!run.applicable) return { applicable: false, derived: false, maxDevMm: null, devByTag: [], reasons_de: ['Muster im Feld nicht zulässig (Feldgröße, Feldart oder Typ)'] };
  const good = run.derivations.filter((x) => derivationQuality(x, ctx, P, opts).ok);
  if (!good.length) return { applicable: true, derived: false, maxDevMm: null, devByTag: [], reasons_de: run.reasons_de.length ? run.reasons_de : ['keine regelkonforme Ableitung'] };
  if (!ref) return { applicable: true, derived: true, maxDevMm: null, devByTag: [], reasons_de: [] };
  // die Ableitung, die der Skizze am nächsten kommt
  let best: { max: number; by: { tag: string; devMm: number }[] } | null = null;
  for (const d of good) {
    const sk = sketchFromDerivation(ctx, d);
    const by: { tag: string; devMm: number }[] = [];
    for (const r of ref.rooms) {
      const o = sk.rooms.find((x) => x.tag === r.tag);
      if (!o || !o.rects.length || !r.rects.length) {
        by.push({ tag: r.tag, devMm: Number.POSITIVE_INFINITY });
        continue;
      }
      const a = bboxOf(r.rects);
      const b = bboxOf(o.rects);
      by.push({ tag: r.tag, devMm: Math.max(Math.abs(a.x0 - b.x0), Math.abs(a.y0 - b.y0), Math.abs(a.x1 - b.x1), Math.abs(a.y1 - b.y1)) });
    }
    const max = Math.max(0, ...by.map((x) => x.devMm));
    if (!best || max < best.max) best = { max, by };
  }
  return { applicable: true, derived: true, maxDevMm: best ? best.max : null, devByTag: best ? best.by : [], reasons_de: [] };
}

/* ---------------- Vorher/Nachher: Änderungen mit Stärke (Dok. 131 §3a, Nutzer 17.12.2026) ---------------- */

/**
 * Stärke einer Änderung: 'kern' macht das Muster aus (muss gelten), 'ziel' wird angestrebt, 'ausweg' ist eine erlaubte
 * Abweichung vom Standard nur bei Platzmangel. null: Folge einer anderen Änderung, nur zur Information.
 */
export type ChangeStrength = 'kern' | 'ziel' | 'ausweg' | null;

export interface PlanChange {
  /** stabile Nummer in der Liste (①, ②, … in der Prüfansicht) */
  no: number;
  kind: 'raumNeu' | 'raumWeg' | 'lage' | 'zuschnitt' | 'groesse' | 'tuer';
  tag: string;
  text_de: string;
  /** Vorschlag von Plotra; Nutzer und Admin können umstellen */
  strength: ChangeStrength;
  /** Tür: Gegenprobe mit Standardbreite ('passt' → Plotra fragt nach, 'passtNicht' → Zwang, Ausweg) */
  gegenprobe?: 'passt' | 'passtNicht';
}

/** Tür der Skizze (Rohbaumaß, mm) zwischen zwei Raumtags – nur für den Vergleich (Ebene 4 folgt in Stufe 1b) */
export interface SketchDoor {
  a: string;
  b: string;
  /** Rohbaubreite */
  widthMm: Mm;
  /** Mitte der Tür im Feld der Skizze (für die Lage zum Eingang) */
  at?: Vec2;
}


const ROOM_NAME_DE: Partial<Record<RoomType, string>> = {
  ...ROOM_LABEL_DE,
  ABSTELL: 'Abstellraum',
  KOCHNISCHE: 'Kochnische',
  SCHALTZIMMER: 'Schaltzimmer',
  FREISITZ: 'Freisitz',
};
const nameOf = (r: { type: RoomType; tag: string }) => ROOM_NAME_DE[r.type] ?? r.tag;
const areaOf = (rs: readonly Rect[]) => rs.reduce((s, q) => s + (q.x1 - q.x0) * (q.y1 - q.y0), 0);
const m2 = (mm2: number) => (Math.round(mm2 / 1e5) / 10).toFixed(1).replace('.', ',');
const mStr = (mm: number) => (Math.round(mm / 10) / 100).toFixed(2).replace('.', ',');
const doorStr = (mm: number) => String(Math.round(mm) / 1000).replace('.', ',');

/** gemeinsame Kantenlänge zweier Rechteckmengen (mm) */
function sharedEdge(a: readonly Rect[], b: readonly Rect[]): Mm {
  let l = 0;
  for (const p of a) for (const q of b) {
    if (p.x1 === q.x0 || q.x1 === p.x0) l += Math.max(0, Math.min(p.y1, q.y1) - Math.max(p.y0, q.y0));
    if (p.y1 === q.y0 || q.y1 === p.y0) l += Math.max(0, Math.min(p.x1, q.x1) - Math.max(p.x0, q.x0));
  }
  return l;
}

/** Abstand eines Raums vom Eingang (Mitte des Hüllrechtecks zur Eingangsseite, mm); ohne Eingang null */
function entryDist(rs: readonly Rect[], entry: PlanSketch['entry']): number | null {
  if (!entry || !rs.length) return null;
  const b = bboxOf(rs);
  const cx = (b.x0 + b.x1) / 2;
  const cy = (b.y0 + b.y1) / 2;
  const e = (entry.lo + entry.hi) / 2;
  const p = entry.side === 'W' ? { x: 0, y: e } : entry.side === 'E' ? { x: entry.at, y: e } : entry.side === 'S' ? { x: e, y: 0 } : { x: e, y: entry.at };
  return Math.hypot(cx - p.x, cy - p.y);
}

/** Zahl der Rechtecke eines Raums in der besten Zerlegung (1 = Rechteck) */
const pieceCount = (rs: readonly Rect[]) => (rs.length <= 1 ? rs.length : Math.min(...decompositions(rs).map((c) => c.length)));

/**
 * Änderungen zwischen der Ausgangsfassung (Generator) und der bearbeiteten Fassung, mit vorgeschlagener Stärke:
 *  - Raum neu/weg, Lage (anderer Ort, z. B. vom Eingang ans Flurende) und Zuschnitt (Kerbe weg, Aufweitung) → Kern;
 *  - Raum größer → Ziel; kleiner unter den Richtwert → Ausweg; sonst kleiner → Folge (null);
 *  - Tür schmaler als der Standard → Ausweg, mit Gegenprobe: passt die Standardtür auf die gemeinsame Wand, fragt Plotra nach.
 * `targetM2` liefert den Richtwert je Raumart (Bruttofläche wie die Skizze; ohne: keine Ausweg-Erkennung über die Fläche).
 */
export function planChanges(before: PlanSketch, after: PlanSketch, opts: { targetM2?: (t: RoomType) => number | null; doorsBefore?: readonly SketchDoor[]; doorsAfter?: readonly SketchDoor[] } = {}): PlanChange[] {
  const out: Omit<PlanChange, 'no'>[] = [];
  const bt = new Map(before.rooms.map((r) => [r.tag, r]));
  const at = new Map(after.rooms.map((r) => [r.tag, r]));
  for (const r of after.rooms) if (!bt.has(r.tag)) out.push({ kind: 'raumNeu', tag: r.tag, text_de: `${nameOf(r)} neu (${m2(areaOf(r.rects))} m²)`, strength: 'kern' });
  for (const r of before.rooms) if (!at.has(r.tag)) out.push({ kind: 'raumWeg', tag: r.tag, text_de: `${nameOf(r)} entfällt`, strength: 'kern' });
  const dieleB = before.rooms.find((r) => r.type === 'DIELE');
  const dieleA = after.rooms.find((r) => r.type === 'DIELE');
  for (const a of after.rooms) {
    const b = bt.get(a.tag);
    if (!b) continue;
    // Lage: anderer Ort (Hüllrechteck-Mitte > 1,5 m versetzt) oder andere Nachbarn
    const ba = bboxOf(b.rects);
    const aa = bboxOf(a.rects);
    const moved = Math.hypot((aa.x0 + aa.x1 - ba.x0 - ba.x1) / 2, (aa.y0 + aa.y1 - ba.y0 - ba.y1) / 2);
    if (moved > 1500 && a.type !== 'DIELE' && a.type !== 'FLUR') {
      const dB = entryDist(b.rects, before.entry);
      const dA = entryDist(a.rects, after.entry);
      let where = 'an anderer Stelle';
      if (dB !== null && dA !== null) {
        const farEnd = dieleA ? Math.max(...dieleA.rects.map((q) => entryDist([q], after.entry) ?? 0)) : null;
        const atEnd = dieleA && sharedEdge(a.rects, dieleA.rects) > 0 && farEnd !== null && dA >= farEnd - 500;
        where = atEnd ? (dB < 4500 ? 'vom Eingang ans Flurende' : 'ans Flurende') : dA > dB ? `weiter vom Eingang (${mStr(dB)} → ${mStr(dA)} m)` : `näher am Eingang (${mStr(dB)} → ${mStr(dA)} m)`;
      }
      out.push({ kind: 'lage', tag: a.tag, text_de: `${nameOf(a)} ${where}`, strength: 'kern' });
    }
    // Zuschnitt
    const pb = pieceCount(b.rects);
    const pa = pieceCount(a.rects);
    if (pb > 1 && pa === 1) out.push({ kind: 'zuschnitt', tag: a.tag, text_de: `${nameOf(a)} ohne Kerbe, ein Rechteck`, strength: 'kern' });
    else if (pa > pb) {
      const atEntry = a.type === 'DIELE' && after.entry && a.rects.some((q) => (entryDist([q], after.entry) ?? Number.POSITIVE_INFINITY) < 2500) && a.rects.length > 1;
      out.push({ kind: 'zuschnitt', tag: a.tag, text_de: atEntry ? `${nameOf(a)} am Eingang aufgeweitet` : `${nameOf(a)} mit Aufweitung bzw. Nische`, strength: 'kern' });
    } else if (pa > 1 && pb > 1 && JSON.stringify(bboxOf(a.rects)) !== JSON.stringify(bboxOf(b.rects))) out.push({ kind: 'zuschnitt', tag: a.tag, text_de: `${nameOf(a)} anders zugeschnitten`, strength: 'kern' });
    // Größe (Brutto bis Wandachse, wie die Skizze)
    const ab = areaOf(b.rects);
    const aa2 = areaOf(a.rects);
    const d = aa2 - ab;
    if (Math.abs(d) >= 0.75e6 && Math.abs(d) >= 0.08 * ab && a.type !== 'DIELE' && a.type !== 'FLUR') {
      if (d > 0) out.push({ kind: 'groesse', tag: a.tag, text_de: `${nameOf(a)} ${m2(ab)} → ${m2(aa2)} m² (Ziel: nicht unter ${m2((ab + aa2) / 2)} m²)`, strength: 'ziel' });
      else {
        const t = opts.targetM2?.(a.type) ?? null;
        out.push(t !== null && aa2 < t * 1e6 ? { kind: 'groesse', tag: a.tag, text_de: `${nameOf(a)} ${m2(ab)} → ${m2(aa2)} m², unter dem Richtwert ${m2(t * 1e6)} m²`, strength: 'ausweg' } : { kind: 'groesse', tag: a.tag, text_de: `${nameOf(a)} ${m2(ab)} → ${m2(aa2)} m² (Folge)`, strength: null });
      }
    }
  }
  if (dieleB && dieleA && Math.abs(areaOf(dieleA.rects) - areaOf(dieleB.rects)) >= 0.75e6) out.push({ kind: 'groesse', tag: dieleA.tag, text_de: `${nameOf(dieleA)} ${m2(areaOf(dieleB.rects))} → ${m2(areaOf(dieleA.rects))} m² (Folge)`, strength: null });
  // Türen: schmaler als der Standard → Ausweg; Gegenprobe auf der gemeinsamen Wand
  const doorsB = opts.doorsBefore ?? [];
  for (const dr of opts.doorsAfter ?? []) {
    const prev = doorsB.find((x) => (x.a === dr.a && x.b === dr.b) || (x.a === dr.b && x.b === dr.a));
    if (dr.widthMm >= STANDARD_DOOR_MM || (prev && prev.widthMm <= dr.widthMm)) continue;
    const ra = at.get(dr.a);
    const rb = at.get(dr.b);
    const wall = ra && rb ? sharedEdge(ra.rects, rb.rects) : 0;
    const fits = wall >= STANDARD_DOOR_MM + 2 * DOOR_SIDE_MM;
    const room = ra && ra.type !== 'DIELE' && ra.type !== 'FLUR' ? ra : rb ?? ra;
    out.push({
      kind: 'tuer',
      tag: room?.tag ?? dr.a,
      text_de: `${room ? nameOf(room) : dr.a}tür ${doorStr(prev?.widthMm ?? STANDARD_DOOR_MM)} → ${doorStr(dr.widthMm)} m${fits ? ' (Standardtür passt auf die Wand – Absicht?)' : ' (Standardtür passt hier nicht)'}`,
      strength: 'ausweg',
      gegenprobe: fits ? 'passt' : 'passtNicht',
    });
  }
  const order: Record<PlanChange['kind'], number> = { raumNeu: 0, raumWeg: 1, lage: 2, zuschnitt: 3, groesse: 4, tuer: 5 };
  const rank = (s: ChangeStrength) => (s === 'kern' ? 0 : s === 'ziel' ? 1 : s === 'ausweg' ? 2 : 3);
  return out
    .sort((a, b) => rank(a.strength) - rank(b.strength) || order[a.kind] - order[b.kind] || (a.tag < b.tag ? -1 : a.tag > b.tag ? 1 : 0))
    .map((c, i) => ({ no: i + 1, ...c }));
}

/* ---------------- Prüfung beim Speichern (Dok. 131 §3 Schritt 6, §7) ---------------- */

/** größte zulässige Abweichung einer Raumkante beim Rücktest (mm): zwei Rasterschritte, wie der Feinschliff des Generators */
export const REPLAY_TOL_MM = 250;
/** höchstens so viel zusätzliche Abweichung, wenn der Plan ein Maß des Regelwerks unterschreitet (mm) */
export const MAX_RULE_FIX_MM = 500;
/** Probefelder der Prüfansicht: schmaler, breiter, flacher, tiefer (mm) */
export const PROBE_FIELDS: readonly { dW: Mm; dD: Mm; label_de: string }[] = [
  { dW: -500, dD: 0, label_de: '0,5 m schmaler' },
  { dW: 500, dD: 0, label_de: '0,5 m breiter' },
  { dW: 0, dD: -500, label_de: '0,5 m flacher' },
  { dW: 0, dD: 500, label_de: '0,5 m tiefer' },
];

export interface PlanPatternCheck extends PlanPatternResult {
  /** Rücktest im Feld des Plans */
  replay: PlanPatternReplay | null;
  /** Rücktest bestanden: abgeleitet und jede Raumkante ≤ REPLAY_TOL_MM vom Plan */
  reproduced: boolean;
  /** Probefelder: greift das Muster dort? */
  probes: { dW: Mm; dD: Mm; label_de: string; derived: boolean; reason_de: string | null }[];
  /** Änderungen gegenüber der Ausgangsfassung (leer ohne Vorher) */
  changes: PlanChange[];
  /**
   * Hinweise beim Speichern (Dok. 131 §9): Räume des Plans unter einem harten Maß des Regelwerks (Mindestbreite, Seitenverhältnis)
   * – das Muster hält das Maß ein, der Generator weicht dort (und am Nachbarraum) entsprechend vom Plan ab
   */
  notes_de: string[];
}

/**
 * Räume des Plans, die ein Maß des Regelwerks unterschreiten (kürzere Seite < Mindestbreite, Seitenverhältnis > zulässig); je
 * Raum der Hinweis. Gemessen am größten Rechteck des Raums.
 */
function belowRules(after: PlanSketch, P: ProfileView): Map<string, string> {
  const out = new Map<string, string>();
  for (const r of after.rooms) {
    const big = [...r.rects].sort((a, b) => (b.x1 - b.x0) * (b.y1 - b.y0) - (a.x1 - a.x0) * (a.y1 - a.y0))[0];
    if (!big) continue;
    let spec: { effMinWidth?: number; maxAspect?: number } | null = null;
    try {
      spec = P.room(r.type) as { effMinWidth?: number; maxAspect?: number };
    } catch {
      spec = null;
    }
    if (!spec) continue;
    const a = big.x1 - big.x0;
    const b = big.y1 - big.y0;
    const short = Math.min(a, b);
    const aspect = short > 0 ? Math.max(a, b) / short : 0;
    const name = nameOf({ tag: r.tag, type: r.type });
    if (spec.effMinWidth && short < spec.effMinWidth * 1000 - 5) out.set(r.tag, `${name}: ${mStr(short)} m schmaler als die Mindestbreite ${mStr(spec.effMinWidth * 1000)} m – das Muster hält sie ein.`);
    else if (spec.maxAspect && aspect > spec.maxAspect + 0.01) out.set(r.tag, `${name}: Seitenverhältnis ${aspect.toFixed(2).replace('.', ',')} über ${spec.maxAspect.toFixed(1).replace('.', ',')} – der Generator macht den Raum breiter.`);
  }
  return out;
}

/**
 * Alles, was die Prüfansicht braucht: Muster aus der bearbeiteten Fassung, Rücktest im Feld des Plans (`fieldOf(0, 0)`),
 * Probefelder (`fieldOf(dW, dD)`, null = Feld nicht baubar) und die Änderungen gegenüber `before`. `cert` muss die
 * Bibliothek mit dem Muster zertifizieren – dafür `certify(pattern)`.
 */
export function checkPlanPattern(
  after: PlanSketch,
  before: PlanSketch | null,
  fieldOf: (dW: Mm, dD: Mm) => SlotContext | null,
  certify: (pattern: UnitPattern) => LibraryCertification,
  P: ProfileView,
  opts: { tolerance?: PatternTolerance; label_de?: string; author?: string; options?: ProjectOptions; targetM2?: (t: RoomType) => number | null; doorsBefore?: readonly SketchDoor[]; doorsAfter?: readonly SketchDoor[] } = {},
): PlanPatternCheck {
  const res = patternFromSketch(after, opts);
  const changes = before ? planChanges(before, after, opts) : [];
  if (!res.ok || !res.pattern) return { ...res, replay: null, reproduced: false, probes: [], changes, notes_de: [] };
  const pattern = res.pattern;
  const cert = certify(pattern);
  const b = cert.bindings.find((x) => x.patternId === pattern.id);
  if (!b?.ok) return { ok: false, pattern, errors: [`Der Zugang der Wohnung passt zu keiner geprüften Wohnungsvorlage: ${b?.mismatch_de ?? 'nicht zertifiziert'}`], replay: null, reproduced: false, probes: [], changes, notes_de: [] };
  const options = { ...(opts.options ?? defaultProjectOptions()), customPatterns: [pattern] };
  const home = fieldOf(0, 0);
  const replay = home ? replayPlanPattern(pattern, home, cert, P, after, options) : null;
  // Räume unter einem Maß des Regelwerks: dort (und am Nachbarraum, der den Unterschied aufnimmt) darf der Nachbau um diese
  // Korrektur weiter abweichen – Mindestmaße gelten hart, auch wenn der Plan sie unterschritt (Dok. 131 §9, Hinweis beim Speichern)
  const below = belowRules(after, P);
  const fix = replay?.derived ? Math.max(0, ...replay.devByTag.filter((x) => below.has(x.tag)).map((x) => x.devMm)) : 0;
  const tol = REPLAY_TOL_MM + (fix > REPLAY_TOL_MM ? fix - REPLAY_TOL_MM : 0);
  const reproduced = !!replay?.derived && replay.maxDevMm !== null && replay.maxDevMm <= Math.min(tol, REPLAY_TOL_MM + MAX_RULE_FIX_MM);
  const notes_de = replay?.derived && fix > REPLAY_TOL_MM ? replay.devByTag.filter((x) => below.has(x.tag) && x.devMm > REPLAY_TOL_MM).map((x) => below.get(x.tag)!) : [];
  const probes = PROBE_FIELDS.map((f) => {
    const ctx = fieldOf(f.dW, f.dD);
    if (!ctx) return { ...f, derived: false, reason_de: 'Feld so nicht baubar' };
    const r = replayPlanPattern(pattern, ctx, cert, P, null, options);
    return { ...f, derived: r.derived, reason_de: r.derived ? null : r.reasons_de[0] ?? null };
  });
  const errors: string[] = [];
  if (!replay) errors.push('Kein Feld für den Rücktest.');
  else if (!replay.derived) errors.push(`Der Generator kann die Wohnung aus dem Muster nicht wieder erzeugen: ${replay.reasons_de[0] ?? 'ohne Grund'}`);
  else if (!reproduced) {
    const worst = replay.devByTag.filter((x) => x.devMm > tol).map((x) => `${nameOf({ tag: x.tag, type: after.rooms.find((r) => r.tag === x.tag)?.type ?? ('DIELE' as RoomType) })} ${mStr(x.devMm)} m`);
    errors.push(`Der Generator weicht beim Wiedererzeugen um mehr als ${mStr(REPLAY_TOL_MM)} m vom Plan ab (${worst.join(', ')}) – meist eine Vorgabe des Büros oder ein Mindestmaß.`);
  }
  return { ok: errors.length === 0, pattern, errors, replay, reproduced, probes, changes, notes_de };
}
