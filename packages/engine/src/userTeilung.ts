/**
 * Teilung als Vorgabe des Nutzers (Dok. 52 Etappe E5, erster Schnitt): Verschiebt der Nutzer im Grundriss-Editor eine
 * Wohnungstrennwand, wandert die Grenze der beiden angrenzenden Felder der Teilung mit. Die betroffenen Felder werden als vom Nutzer
 * verankert markiert (`Teilung.user`); die Engine behält eine solche Teilung bei jeder Neuberechnung des Baukörpers mit unveränderter
 * Geometrie (regenerateBuilding), der Grundrissdienst plant aus ihr wie aus jeder Teilung (Host-Adapter → anchoredDivision).
 *
 * Grundsätze:
 * - Geändert werden nur Feldkanten, die auf der Achse einer verschobenen Trennwand liegen (gleichgerichtet, Abstand ≤ `tol`, Überlappung
 *   längs der Wand ≥ `minOverlap`). Kerne, Galerien und alle übrigen Felder bleiben unverändert.
 * - Die Kante wird auf die neue Wandachse gelegt (absolut, nicht um den Versatz verschoben): eine erneute Übernahme derselben
 *   Bearbeitung ändert nichts mehr. Erkannt wird die Kante an der alten und an der neuen Lage der Wand.
 * - Ein Feld, das dabei schmaler als `minWidth` würde, bleibt unverändert (die ganze Verschiebung entfällt, Meldung `rejected`).
 */
import polygonClipping from 'polygon-clipping';
import type { Teilung, TeilungField, TeilungPt } from './floorplan.js';
import type { Block, Building, DetailedDetailing } from './types.js';
import { keepLegsPlanable, tidyTeilungFields } from './handTeilung.js';

/** Vorgabe des Nutzers an einer Teilung */
export interface TeilungUser {
  /** Herkunft: Bearbeitung im Grundriss-Editor */
  source: 'plan-edit';
  /** Felder, deren Grenzen der Nutzer gesetzt hat (Feld-Ids der Teilung) */
  fields: string[];
}

/** Verschobene Trennwand, gebäude-lokale Meter: Achse vor dem Verschieben (a → b) und neue Lage als Versatz längs der linken Normalen */
export interface BoundaryMove {
  a: TeilungPt;
  b: TeilungPt;
  /** Versatz der Achse in m längs der linken Normalen von a → b (wie PlanOp wall.move) */
  offset: number;
}

export interface BoundaryMoveOptions {
  /** größter Abstand einer Feldkante von der Wandachse, damit sie als Grenze dieser Wand gilt (m) */
  tol?: number;
  /** kleinste Überlappung längs der Wand (m) */
  minOverlap?: number;
  /** kleinste Ausdehnung eines Feldrechtecks quer zur Wand nach dem Verschieben (m) */
  minWidth?: number;
  /** L-Wohnungen planbar halten (Hals ≥ legNeckMin, Vorgabe an); false: wie bis 11.12.2026 */
  legs?: boolean;
}

export interface BoundaryMoveResult {
  teilung: Teilung;
  /** Felder, deren Grenzen sich geändert haben */
  moved: string[];
  /** Verschiebungen ohne passende Feldgrenze bzw. mit zu schmalem Feld (Index in `moves`) */
  rejected: { index: number; reason: 'no-boundary' | 'too-narrow' | 'overlap' }[];
}

const EPS = 1e-6;
/** Rechteck im Rahmen einer Wand: t längs, o quer */
interface LRect { t0: number; t1: number; o0: number; o1: number }
function signedArea(p: readonly TeilungPt[]): number {
  let a = 0;
  for (let i = 0; i < p.length; i++) {
    const q = p[i]!;
    const r = p[(i + 1) % p.length]!;
    a += q.x * r.y - r.x * q.y;
  }
  return a / 2;
}

/**
 * Feldgrenzen der Teilung an verschobene Trennwände anpassen und die betroffenen Felder als Vorgabe des Nutzers markieren. L-Wohnungen
 * bleiben planbar (handTeilung.ts keepLegsPlanable, Nutzer 11.12.2026): wird ein Hals schmaler als legNeckMin, bleibt die Grenze an der
 * Mindestbreite stehen; gelingt das nicht, entfällt die Verschiebung ('too-narrow').
 */
export function moveTeilungBoundaries(teilung: Teilung, moves: readonly BoundaryMove[], opts: BoundaryMoveOptions = {}): BoundaryMoveResult {
  const r = moveRaw(teilung, moves, opts);
  if (!r.moved.length || opts.legs === false) return r;
  const kept = keepLegsPlanable(teilung, r, (s) => {
    const x = moveRaw(teilung, moves.map((m) => ({ ...m, offset: Math.trunc(m.offset * s * 100) / 100 })), opts);
    return x.moved.length ? x : null;
  });
  return kept ?? { teilung, moved: [], rejected: moves.map((_, index) => ({ index, reason: 'too-narrow' as const })) };
}

function moveRaw(teilung: Teilung, moves: readonly BoundaryMove[], opts: BoundaryMoveOptions = {}): BoundaryMoveResult {
  const tol = opts.tol ?? 0.3;
  const minOverlap = opts.minOverlap ?? 0.5;
  const minWidth = opts.minWidth ?? 1.0;
  const fields: TeilungField[] = teilung.fields.map((f) => ({ ...f, rects: f.rects.map((r) => r.map((p) => ({ x: p.x, y: p.y }))) }));
  const moved = new Set<string>();
  const rejected: BoundaryMoveResult['rejected'] = [];

  moves.forEach((mv, index) => {
    const dx = mv.b.x - mv.a.x;
    const dy = mv.b.y - mv.a.y;
    const len = Math.hypot(dx, dy);
    if (!(len > EPS) || !Number.isFinite(mv.offset)) return void rejected.push({ index, reason: 'no-boundary' });
    const u = { x: dx / len, y: dy / len };
    const n = { x: -u.y, y: u.x };
    // Rahmen der Wand: t längs (ab a), o quer (links positiv)
    const toL = (p: TeilungPt): LRect => ({ t0: along(p), t1: along(p), o0: across(p), o1: across(p) });
    const along = (p: TeilungPt) => (p.x - mv.a.x) * u.x + (p.y - mv.a.y) * u.y;
    const across = (p: TeilungPt) => (p.x - mv.a.x) * n.x + (p.y - mv.a.y) * n.y;
    const rectOf = (ring: readonly TeilungPt[]): LRect | null => {
      if (ring.length !== 4) return null;
      const r = ring.map(toL).reduce((a, c) => ({ t0: Math.min(a.t0, c.t0), t1: Math.max(a.t1, c.t1), o0: Math.min(a.o0, c.o0), o1: Math.max(a.o1, c.o1) }));
      // achsparallel im Rahmen der Wand: jede Ecke liegt auf einer Ecke des Hüllrechtecks
      const corner = (p: TeilungPt) => (Math.abs(along(p) - r.t0) < 0.01 || Math.abs(along(p) - r.t1) < 0.01) && (Math.abs(across(p) - r.o0) < 0.01 || Math.abs(across(p) - r.o1) < 0.01);
      return ring.every(corner) ? r : null;
    };
    const ringOf = (r: LRect, ccw: boolean): TeilungPt[] => {
      const P = (t: number, o: number): TeilungPt => ({ x: round(mv.a.x + u.x * t + n.x * o), y: round(mv.a.y + u.y * t + n.y * o) });
      const ring = [P(r.t0, r.o0), P(r.t1, r.o0), P(r.t1, r.o1), P(r.t0, r.o1)];
      return signedArea(ring) > 0 === ccw ? ring : ring.reverse();
    };
    const onLine = (o: number) => Math.abs(o) <= tol || Math.abs(o - mv.offset) <= tol;
    // Felder, deren Grenze der Nutzer schon gesetzt hat: die Kante liegt evtl. an einer Zwischenlage zwischen alter und neuer Achse
    // (zweites Nachjustieren derselben Wand, Review 18.11.: sonst „keine passende Grenze“)
    const userFields = new Set(teilung.user?.fields ?? []);
    const onLineUser = (o: number) => o >= Math.min(0, mv.offset) - tol && o <= Math.max(0, mv.offset) + tol;
    const nearer = (r: LRect, ok: (o: number) => boolean): 'o0' | 'o1' | null => {
      const a = ok(r.o0), b = ok(r.o1);
      if (a && b) return Math.abs(r.o0 - mv.offset) <= Math.abs(r.o1 - mv.offset) ? 'o0' : 'o1';
      return a ? 'o0' : b ? 'o1' : null;
    };
    const minPiece = 1.0;
    // Kacheln an der Wand: an den Wandenden geteilt (nur das Stück längs der Wand wandert), die Kante auf die neue Achse
    const next = fields.map((f) => ({ ...f, rects: f.rects.map((r) => r.map((p) => ({ ...p }))) }));
    const changedTiles: { fi: number; r: LRect }[] = [];
    let found = false;
    let tooNarrow = false as boolean;
    fields.forEach((f, fi) => {
      const rings: TeilungPt[][] = [];
      let changed = false;
      for (const ring of f.rects) {
        const r = rectOf(ring);
        const side = !r ? null : (onLine(r.o0) ? 'o0' : onLine(r.o1) ? 'o1' : null) ?? (userFields.has(f.id) ? nearer(r, onLineUser) : null);
        const c0 = r ? Math.max(r.t0, 0) : 0;
        const c1 = r ? Math.min(r.t1, len) : 0;
        if (!r || !side || c1 - c0 < Math.min(minOverlap, len * 0.5)) {
          rings.push(ring);
          continue;
        }
        found = true;
        const ccw = signedArea(ring) > 0;
        const a0 = c0 - r.t0 < minPiece ? r.t0 : c0;
        const a1 = r.t1 - c1 < minPiece ? r.t1 : c1;
        if (a0 > r.t0 + EPS) rings.push(ringOf({ ...r, t1: a0 }, ccw));
        const mid: LRect = { ...r, t0: a0, t1: a1, [side]: mv.offset };
        if (Math.abs(mid.o1 - mid.o0) < minWidth || mid.o1 < mid.o0) return void (tooNarrow = true);
        rings.push(ringOf(mid, ccw));
        changedTiles.push({ fi, r: mid });
        if (a1 < r.t1 - EPS) rings.push(ringOf({ ...r, t0: a1 }, ccw));
        changed = changed || Math.abs(r[side] - mv.offset) > 1e-4;
      }
      if (changed) next[fi] = { ...f, rects: rings };
    });
    if (!found) return void rejected.push({ index, reason: 'no-boundary' });
    if (tooNarrow || changedTiles.some((c) => c.r.o1 - c.r.o0 < minWidth)) return void rejected.push({ index, reason: 'too-narrow' });
    // keine Überschneidung mit Kernen, Galerien oder anderen Feldern
    const others: { fi: number; r: LRect | null }[] = [
      ...teilung.cores.map((c) => ({ fi: -1, r: rectOf(c.rect) })),
      ...(teilung.galleries ?? []).map((g) => ({ fi: -1, r: rectOf(g.rect) })),
      ...next.flatMap((f, fi) => f.rects.map((ring) => ({ fi, r: rectOf(ring) }))),
    ];
    const overlap = (a: LRect, b: LRect) => Math.max(0, Math.min(a.t1, b.t1) - Math.max(a.t0, b.t0)) * Math.max(0, Math.min(a.o1, b.o1) - Math.max(a.o0, b.o0));
    for (const c of changedTiles) {
      if (others.some((o) => o.r && o.fi !== c.fi && overlap(c.r, o.r) > 0.05)) return void rejected.push({ index, reason: 'overlap' });
    }
    // Kacheln, die im Rahmen der Wand keine Rechtecke sind (schiefe Ecke, Vieleck nach einer Flächenrechnung), mit ihrer Fläche prüfen:
    // sonst wuchs die verschobene Kachel unbemerkt in die Nachbarwohnung (Nutzer 14.12.2026, Darmstadt Haus 3: 17,7 m² doppelt,
    // nach dem Bauen der Volumen ein Loch von 19 m²). Abgelehnt rechnet die App mit den Flächen weiter (sweepTeilungPolygon).
    const skewRings: { fi: number; ring: TeilungPt[] }[] = [
      ...[...teilung.cores.map((c) => c.rect), ...(teilung.galleries ?? []).map((g) => g.rect)].filter((ring) => !rectOf(ring)).map((ring) => ({ fi: -1, ring })),
      ...next.flatMap((f, fi) => f.rects.filter((ring) => !rectOf(ring)).map((ring) => ({ fi, ring }))),
    ];
    for (const c of changedTiles) {
      const mine = [ringOf(c.r, true).map((p) => [p.x, p.y] as [number, number])];
      for (const o of skewRings) {
        if (o.fi === c.fi || o.ring.length < 3) continue;
        let a = 0;
        try {
          a = polygonClipping.intersection(mine, [o.ring.map((p) => [p.x, p.y] as [number, number])]).reduce((s, pg) => s + Math.abs(signedArea(pg[0]!.slice(0, -1).map(([x, y]) => ({ x, y })))), 0);
        } catch {
          a = 1;
        }
        if (a > 0.05) return void rejected.push({ index, reason: 'overlap' });
      }
    }
    next.forEach((f, fi) => {
      if (f.rects !== fields[fi]!.rects && JSON.stringify(f.rects) !== JSON.stringify(fields[fi]!.rects)) moved.add(f.id);
      fields[fi] = f;
    });
  });

  if (!moved.size) return { teilung, moved: [], rejected };
  // Ersatzteilungen der Engine (alt) passen nicht mehr zur Vorgabe des Nutzers und dürfen sie nicht ersetzen (Review 18.11.)
  const { alt: _alt, ...withoutAlt } = teilung as Teilung & { alt?: unknown };
  void _alt;
  const out: Teilung = {
    ...(withoutAlt as Teilung),
    // Machbarkeit (fit) galt für die alte Feldbreite; ohne Messung zeigt die App keine Ampel
    fields: fields.map((f) => {
      if (!moved.has(f.id)) return teilung.fields.find((g) => g.id === f.id) ?? f;
      const { fit: _fit, ...rest } = f;
      void _fit;
      return rest;
    }),
    user: { source: 'plan-edit', fields: [...new Set([...(teilung.user?.fields ?? []), ...moved])] },
  };
  return { teilung: tidyTeilungFields(out), moved: [...moved], rejected };
}

/** Vorgabe des Nutzers aufheben: die Teilung bleibt, wie sie ist, die Engine darf sie bei der nächsten Neuberechnung wieder ändern */
export function releaseUserTeilung(teilung: Teilung): Teilung {
  if (!teilung.user) return teilung;
  const { user: _u, ...rest } = teilung;
  void _u;
  return rest;
}

/** gleiche Lage eines Blocks: Mittellinie (±1 cm), Tiefen je Segment und Typologie */
function sameSection(a: Block, b: Block): boolean {
  if (a.typologyId !== b.typologyId || a.centerline.length !== b.centerline.length) return false;
  if (!a.centerline.every((p, i) => Math.hypot(p.x - b.centerline[i]!.x, p.y - b.centerline[i]!.y) <= 0.01)) return false;
  return JSON.stringify(a.widths ?? null) === JSON.stringify(b.widths ?? null);
}

/**
 * Teilungen mit Vorgabe des Nutzers aus den bisherigen Blöcken in das neu berechnete Gebäude übernehmen (regenerateBuilding ohne
 * Geometrieänderung): gleicher Index, gleiche Lage und Typologie. Die Volumen des Blocks stammen weiter aus der Engine-Teilung; sie
 * folgen dem Grundriss bei dessen Übernahme (adoptFloorplan). `kept`: Blöcke mit übernommener Vorgabe, `lost`: Blöcke, deren Vorgabe
 * nicht mehr passt (andere Lage oder Typologie).
 */
export function carryUserTeilung(before: readonly Block[], out: Building): { building: Building; kept: number[]; lost: number[] } {
  const det = out.detailing as DetailedDetailing | undefined;
  const kept: number[] = [];
  const lost: number[] = [];
  if (det?.type !== 'detailed' || !det.blocks?.length) return { building: out, kept, lost };
  const blocks = det.blocks.map((bl, i) => {
    const old = before[i];
    if (!old?.teilung?.user) return bl;
    // Handteilung einer anderen Typologie als der des Abschnitts (Darmstadt Haus 1, 12.12.2026: nach dem Umstellen des
    // Teilungsvorschlags blieb die alte Handteilung am Abschnitt hängen – Wohnungen und Felder passten nicht mehr zueinander,
    // „Diese Wohnung lässt sich nicht bearbeiten“): sie gilt als verloren, der Abschnitt bekommt die Teilung seiner Typologie
    const stale = !!old.teilung.typologyId && old.teilung.typologyId !== bl.typologyId;
    if (stale || !sameSection(old, bl)) {
      lost.push(i);
      return bl;
    }
    kept.push(i);
    return { ...bl, teilung: JSON.parse(JSON.stringify(old.teilung)) as Teilung };
  });
  for (let i = det.blocks.length; i < before.length; i++) if (before[i]?.teilung?.user) lost.push(i);
  if (!kept.length) return { building: out, kept, lost };
  return { building: { ...out, detailing: { ...det, blocks } }, kept, lost };
}

const round = (v: number): number => Math.round(v * 10000) / 10000;
