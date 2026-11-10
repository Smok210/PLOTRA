/**
 * Büro-Prüfbogen für die Datenmuster-Kandidaten (RFC 012, AP-8, datensaetze-integration §1.2.2 Stufe 2/3).
 *
 * Läuft nur mit MUSTER_REVIEW=1 (`npm run review:muster`, ≈ 3–4 min) und schreibt nach app/out/muster-review/:
 *   index.html               eigenständige HTML-Seite (deutsch) – je Kandidat Kennzahlen, Zugangsgraph, zwei vom
 *                            Generator abgeleitete Grundrisse auf typischen Feldern, Ableitbarkeit, Empfehlung
 *   decisions-template.json  Vorlage für research/patterns-accepted.json (eine Zeile je Kandidat)
 *   derivability.json        Prüfstand Ableitbarkeit (Testmatrix je Zi/Slot-Art) je Kandidat und Handmuster
 *   coverage.json            Coverage je zertifizierter Template-Instanz (Hand, Mining, nur GENERIC)
 *
 * Alle Grundrisse sind Ableitungen UNSERES Generators aus der verdichteten Grammatik auf synthetischen Feldern – keine
 * Quellpläne (P1–P3). Die Seite ist deterministisch (keine Zeitstempel).
 */
import { describe, expect, it, vi } from 'vitest';
import { mkdirSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import type { GenInput, GoldenId, ProfileView, RoomType, SlotContext, SlotKind, StateId, Typology, UnitDerivation, UnitPattern, UnitTypeKey, WorkerInitData } from '@/model';
import { certifyLibrary } from '@/graph';
import { makeProfileView, makeRulesJson, makeStateProfiles } from '../fixtures/builders';
import { goldenCase } from '../golden/fixtures';
import { candidateReviewHash, contractKitchenKind, DATA_PATTERNS, HAND_LIBRARY, LIBRARY, LIBRARY_PREVIEW, LIBRARY_VERSION, type PatternCandidate } from '@/gen/unit';
import {
  BENCH_VARIANT_LABEL_DE, benchContext, benchMatrix, benchVariantsOf, coverageReport, derivability, derivationQuality, derivePatternOnly, forPattern, roomNetArea,
  type BenchContext, type BenchNotch, type BenchShaft, type BenchVariant, type DerivabilityResult, type InstanceCoverage,
} from '@/gen/unit/library/derivability';
import { frameOf } from '@/gen/unit/engine/frame';
import { netDims } from '@/gen/unit/engine/roomCost';
import { unitParams } from '@/gen/unit/engine/params';
import { minExtents } from '@/gen/unit/engine/extents';

/**
 * Phase C Fixer 2: MUSTER_REVIEW_SYNTH=<dir> renders the sheet for the synthetic test candidates (renamed hand
 * patterns, gen/unit/__tests__/syntheticCandidates.ts) into <dir> – to check the drawings and checks of the sheet
 * while the shipped file holds no candidate. Never written to out/muster-review/.
 */
const SYNTH_DIR = process.env.MUSTER_REVIEW_SYNTH ?? '';
vi.mock('@/data/derived/pattern-candidates.json', async (importOriginal) => {
  if (!process.env.MUSTER_REVIEW_SYNTH) return importOriginal();
  const { syntheticCandidatesFile } = await import('@/gen/unit/__tests__/syntheticCandidates');
  return { default: syntheticCandidatesFile() };
});
const RUN = process.env.MUSTER_REVIEW === '1' || SYNTH_DIR !== '';
const OUT = SYNTH_DIR ? `${SYNTH_DIR.replace(/\/$/, '')}/` : fileURLToPath(new URL('../../out/muster-review/', import.meta.url));
const INIT: WorkerInitData = { rules: makeRulesJson(), stateProfiles: makeStateProfiles() };
const GOLDENS: readonly GoldenId[] = ['G1-Z2-25x13', 'G2-Z3-30x12.5', 'G3-LG-40x11', 'G4-L-30x32.5', 'G5-PH-22x22'];
const STATES: readonly StateId[] = ['SN', 'BY'];
/** MUSTER_REVIEW_NO_GOLDEN=1 skips the golden runs (≈ 2 min) while iterating on the sheet */
const GOLDEN_RUNS = process.env.MUSTER_REVIEW_NO_GOLDEN !== '1';

// ---------------------------------------------------------------------------------------------------------------------
// formatting
// ---------------------------------------------------------------------------------------------------------------------

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const de = (x: number, d = 2) => x.toFixed(d).replace('.', ',');
/** metres with 2 decimals, 3 where the 125-mm grid needs them (5,875) */
const m = (x: number) => {
  const t = x.toFixed(3);
  return (t.endsWith('0') ? x.toFixed(2) : t).replace('.', ',');
};
const pct = (x: number) => `${Math.round(x * 100)} %`;

const ROOM_DE: Record<RoomType, string> = {
  WOHNEN: 'Wohnen', WOHNKUECHE: 'Wohnküche', ESSEN: 'Essen', KUECHE: 'Küche', KOCHNISCHE: 'Kochnische', SCHLAFEN: 'Schlafen', ZIMMER: 'Zimmer',
  SCHALTZIMMER: 'Schaltzimmer', DIELE: 'Diele', FLUR: 'Flur', BAD: 'Bad', WC: 'WC', ABSTELL: 'Abstellraum', FREISITZ: 'Freisitz', SCHACHT: 'Schacht',
};
const ROOM_COLOR: Record<RoomType, string> = {
  WOHNEN: 'var(--r-live)', WOHNKUECHE: 'var(--r-live)', ESSEN: 'var(--r-live)', KUECHE: 'var(--r-kitchen)', KOCHNISCHE: 'var(--r-kitchen)',
  SCHLAFEN: 'var(--r-sleep)', ZIMMER: 'var(--r-sleep)', SCHALTZIMMER: 'var(--r-sleep)', DIELE: 'var(--r-circ)', FLUR: 'var(--r-circ)',
  BAD: 'var(--r-wet)', WC: 'var(--r-wet)', ABSTELL: 'var(--r-store)', FREISITZ: 'var(--r-store)', SCHACHT: 'var(--r-store)',
};
const KIND_DE: Record<SlotKind, string> = { dual: 'durchgesteckt', single: 'einseitig', corner: 'Ecke', head: 'Kopf', L: 'L-Feld (Kerbe)', point: 'Punkt' };
const TYP_DE: Record<Typology, string> = {
  Einspaenner: 'Einspänner', Zweispaenner: 'Zweispänner', Dreispaenner: 'Dreispänner', Vierspaenner: 'Vierspänner', Punkthaus: 'Punkthaus', Laubengang: 'Laubengang', Mittelgang: 'Mittelgang',
};
const LEVEL_DE: Record<string, string> = {
  A: 'Stufe A – gleicher Zugangsgraph, gleicher Slicing-Baum mit Raumtypen und Eingangslage',
  A2: 'Stufe A2 – gleicher Slicing-Baum mit Raumbezeichnungen, Türvarianten gepoolt',
  B: 'Stufe B – gleiche Bänder, Spalten und Raumstapel; Reihenfolge als Median über die Belege',
};

/** Readable German version of a `requires` guard of the mining run (falls back to the raw expression). */
function requiresDe(src: string): string {
  const parts = src.split('&&').map((s) => s.trim());
  const out: string[] = [];
  let w: [string, string] = ['', ''];
  let d: [string, string] = ['', ''];
  for (const p of parts) {
    let mm: RegExpMatchArray | null;
    if ((mm = p.match(/^ctx\.(width|depth) (>=|<=) ([\d.]+)$/))) {
      const v = m(Number(mm[3]));
      if (mm[1] === 'width') w = mm[2] === '>=' ? [v, w[1]] : [w[0], v];
      else d = mm[2] === '>=' ? [v, d[1]] : [d[0], v];
    } else if (p === "ctx.entrySide == 'N'") out.push('Eingang gegenüber der Tagseite');
    else if (/^\(?ctx\.entrySide == 'W' \|\| ctx\.entrySide == 'E'\)?$/.test(p)) out.push('Eingang seitlich');
    else if ((mm = p.match(/^ctx\.facades (==|>=) (\d)$/))) out.push(`${mm[1] === '==' ? '' : '≥ '}${mm[2]} Fassade${mm[2] === '1' ? '' : 'n'}`);
    else if (p === 'ctx.dual') out.push('durchgesteckt (Tag- und Rückfassade)');
    else if (p === '!ctx.dual') out.push('nicht durchgesteckt');
    else if (p === 'ctx.voids >= 1') out.push('Kerbe oder Schacht im Feld');
    else out.push(p);
  }
  if (w[0] || w[1]) out.push(`Breite ${w[0] || '…'}–${w[1] || '…'} m`);
  if (d[0] || d[1]) out.push(`Tiefe ${d[0] || '…'}–${d[1] || '…'} m`);
  return out.join(' · ');
}

// ---------------------------------------------------------------------------------------------------------------------
// SVG: derived unit on a slot, access graph, grammar schematic
// ---------------------------------------------------------------------------------------------------------------------

interface RoomRow { tag: string; type: RoomType; netM2: number; minNetW: number }

function roomRows(d: UnitDerivation, ctx: SlotContext, P: ProfileView): RoomRow[] {
  const f = frameOf(ctx, 'canon');
  const params = unitParams(P);
  return d.rooms
    .map((r) => {
      // Fixer round 1: net area of the whole room (seams between the pieces of an L-room are no walls); the per-piece
      // sum showed an L-shaped Bad of ≥ 3,8 m² as 3,7 m²
      const a = roomNetArea(r.rects, f, params);
      // clear width of the room's bounding rect (rooms of 2 rects: L-arm or the piece beside a shaft)
      const bb = { x0: Math.min(...r.rects.map((q) => q.x0)), y0: Math.min(...r.rects.map((q) => q.y0)), x1: Math.max(...r.rects.map((q) => q.x1)), y1: Math.max(...r.rects.map((q) => q.y1)) };
      const nb = netDims(bb, f, params);
      return { tag: r.tag, type: r.type, netM2: a / 1e6, minNetW: Math.min(nb.w, nb.h) / 1000 };
    })
    .sort((a, b) => b.netM2 - a.netM2 || (a.tag < b.tag ? -1 : 1));
}

type R4 = { x0: number; y0: number; x1: number; y1: number };

/**
 * Boundary segments of the union of a room's axis rects (Fixer 2: an L-room is drawn as ONE outline – the seams between
 * its pieces are no walls; the review sheet showed the Diele as two rooms and the bath/kitchen slivers as extra rooms).
 * Edges are split at every coordinate of the room; a unit segment covered by two rects is interior and dropped.
 */
function outlineSegments(rects: readonly R4[]): [number, number, number, number][] {
  const xs = [...new Set(rects.flatMap((r) => [r.x0, r.x1]))].sort((a, b) => a - b);
  const ys = [...new Set(rects.flatMap((r) => [r.y0, r.y1]))].sort((a, b) => a - b);
  const count = new Map<string, number>();
  const add = (k: string) => count.set(k, (count.get(k) ?? 0) + 1);
  for (const r of rects) {
    const cx = xs.filter((x) => x >= r.x0 && x <= r.x1);
    const cy = ys.filter((y) => y >= r.y0 && y <= r.y1);
    for (let i = 0; i + 1 < cx.length; i++) { add(`h|${r.y0}|${cx[i]}|${cx[i + 1]}`); add(`h|${r.y1}|${cx[i]}|${cx[i + 1]}`); }
    for (let i = 0; i + 1 < cy.length; i++) { add(`v|${r.x0}|${cy[i]}|${cy[i + 1]}`); add(`v|${r.x1}|${cy[i]}|${cy[i + 1]}`); }
  }
  const out: [number, number, number, number][] = [];
  for (const [k, n] of [...count.entries()].sort((a, b) => (a[0] < b[0] ? -1 : 1))) {
    if (n !== 1) continue;
    const [o, c, a, b] = k.split('|') as [string, string, string, string];
    if (o === 'h') out.push([Number(a), Number(c), Number(b), Number(c)]);
    else out.push([Number(c), Number(a), Number(c), Number(b)]);
  }
  return out;
}

/** Longest shared wall segment between two rect sets (null if none). */
function sharedWall(as: readonly R4[], bs: readonly R4[]): [number, number, number, number] | null {
  let best: [number, number, number, number] | null = null;
  let len = 0;
  for (const a of as) for (const b of bs) {
    if (a.x1 === b.x0 || b.x1 === a.x0) {
      const x = a.x1 === b.x0 ? a.x1 : a.x0;
      const lo = Math.max(a.y0, b.y0);
      const hi = Math.min(a.y1, b.y1);
      if (hi - lo > len) { len = hi - lo; best = [x, lo, x, hi]; }
    }
    if (a.y1 === b.y0 || b.y1 === a.y0) {
      const y = a.y1 === b.y0 ? a.y1 : a.y0;
      const lo = Math.max(a.x0, b.x0);
      const hi = Math.min(a.x1, b.x1);
      if (hi - lo > len) { len = hi - lo; best = [lo, y, hi, y]; }
    }
  }
  return best;
}

function planSvg(d: UnitDerivation, ctx: SlotContext, P: ProfileView, title: string): string {
  const W = ctx.box.x1;
  const D = ctx.box.y1;
  const pad = 700;
  const sx = (x: number) => x + pad;
  const sy = (y: number) => D - y + pad; // day side S at the bottom
  const rows = new Map(roomRows(d, ctx, P).map((r) => [r.tag, r]));
  const parts: string[] = [];
  // fills without stroke, then ONE outline per room (union of its pieces)
  for (const r of d.rooms) for (const rc of r.rects) parts.push(`<rect x="${sx(rc.x0)}" y="${sy(rc.y1)}" width="${rc.x1 - rc.x0}" height="${rc.y1 - rc.y0}" fill="${ROOM_COLOR[r.type]}" stroke="none"/>`);
  for (const v of ctx.voids) parts.push(`<rect x="${sx(v.x0)}" y="${sy(v.y1)}" width="${v.x1 - v.x0}" height="${v.y1 - v.y0}" fill="url(#hatch)" stroke="var(--ink-3)" stroke-width="40"/>`);
  for (const r of d.rooms) {
    const path = outlineSegments(r.rects).map(([x0, y0, x1, y1]) => `M${sx(x0)} ${sy(y0)}L${sx(x1)} ${sy(y1)}`).join('');
    parts.push(`<path d="${path}" fill="none" stroke="var(--ink)" stroke-width="70" stroke-linecap="square"/>`);
  }
  for (const l of ctx.labels) {
    if (l.kind === 'SHAFT' && l.rect) parts.push(`<rect x="${sx(l.rect.x0)}" y="${sy(l.rect.y1)}" width="${l.rect.x1 - l.rect.x0}" height="${l.rect.y1 - l.rect.y0}" fill="var(--ink)" opacity=".75"/>`);
    if ((l.kind === 'FACADE' || l.kind === 'ENTRY') && l.side) {
      const f = frameOf(ctx, 'canon').labels.find((x) => x.id === l.id);
      if (!f || f.side === null) continue;
      const horiz = f.side === 'S' || f.side === 'N';
      const [x0, y0, x1, y1] = horiz ? [f.lo, f.c, f.hi, f.c] : [f.c, f.lo, f.c, f.hi];
      const off = l.kind === 'FACADE' ? (f.side === 'S' || f.side === 'W' ? -170 : 170) : (f.side === 'S' || f.side === 'W' ? -260 : 260);
      const ox = horiz ? 0 : off;
      const oy = horiz ? off : 0;
      // the entry marker sits outside the outline (Fixer 2: it crossed the walls of the plan)
      parts.push(`<line x1="${sx(x0 + ox)}" y1="${sy(y0 + oy)}" x2="${sx(x1 + ox)}" y2="${sy(y1 + oy)}" stroke="${l.kind === 'FACADE' ? 'var(--facade)' : 'var(--entry)'}" stroke-width="${l.kind === 'FACADE' ? 140 : 200}" stroke-linecap="butt"/>`);
    }
  }
  // contract doors (Fixer 2): a gap in the wall with the leaf and its swing; open connections dashed; the entrance at
  // the entry interval
  const rectsOf = new Map(d.rooms.map((r) => [r.tag, r.rects as readonly R4[]]));
  const leaf = 850;
  const doorAt = (seg: [number, number, number, number], kind: string) => {
    const [x0, y0, x1, y1] = seg;
    const horiz = y0 === y1;
    const len = horiz ? x1 - x0 : y1 - y0;
    if (kind === 'open') {
      parts.push(`<line x1="${sx(x0)}" y1="${sy(y0)}" x2="${sx(x1)}" y2="${sy(y1)}" stroke="var(--panel-2)" stroke-width="90"/><line x1="${sx(x0)}" y1="${sy(y0)}" x2="${sx(x1)}" y2="${sy(y1)}" stroke="var(--ink-3)" stroke-width="40" stroke-dasharray="160 120"/>`);
      return;
    }
    const w = Math.min(leaf, len - 100);
    if (w <= 300) return;
    const c = horiz ? (x0 + x1) / 2 : (y0 + y1) / 2;
    const a = c - w / 2;
    const b = c + w / 2;
    const [gx0, gy0, gx1, gy1] = horiz ? [a, y0, b, y0] : [x0, a, x0, b];
    parts.push(`<line x1="${sx(gx0)}" y1="${sy(gy0)}" x2="${sx(gx1)}" y2="${sy(gy1)}" stroke="var(--panel)" stroke-width="110"/>`);
    // leaf perpendicular at the hinge (end a), arc to the other jamb
    const [hx, hy] = [gx0, gy0];
    const [lx, ly] = horiz ? [hx, hy + w] : [hx + w, hy];
    parts.push(`<line x1="${sx(hx)}" y1="${sy(hy)}" x2="${sx(lx)}" y2="${sy(ly)}" stroke="var(--ink)" stroke-width="35"/>`);
    parts.push(`<path d="M${sx(lx)} ${sy(ly)}A${w} ${w} 0 0 ${horiz ? 1 : 0} ${sx(gx1)} ${sy(gy1)}" fill="none" stroke="var(--ink-3)" stroke-width="25"/>`);
  };
  const entry = frameOf(ctx, 'canon').entry;
  for (const it of d.intents) {
    if (it.kind === 'adjShaft') continue;
    if (it.kind === 'entrance') {
      const tag = it.a === 'EXT' || it.a === 'ext' ? String(it.b) : it.a;
      const rs = rectsOf.get(tag) ?? [];
      if (!entry) continue;
      const horiz = entry.side === 'S' || entry.side === 'N';
      for (const q of rs) {
        const lo = Math.max(entry.lo, horiz ? q.x0 : q.y0);
        const hi = Math.min(entry.hi, horiz ? q.x1 : q.y1);
        const on = horiz ? q.y0 === entry.c || q.y1 === entry.c : q.x0 === entry.c || q.x1 === entry.c;
        if (on && hi - lo > 600) { doorAt(horiz ? [lo, entry.c, hi, entry.c] : [entry.c, lo, entry.c, hi], 'door'); break; }
      }
      continue;
    }
    const a = rectsOf.get(it.a);
    const b = rectsOf.get(String(it.b));
    if (!a || !b || a === b) continue;
    const seg = sharedWall(a, b);
    if (seg) doorAt(seg, it.kind);
  }
  for (const r of d.rooms) {
    const big = [...r.rects].sort((a, b) => (b.x1 - b.x0) * (b.y1 - b.y0) - (a.x1 - a.x0) * (a.y1 - a.y0))[0]!;
    const cx = sx((big.x0 + big.x1) / 2);
    const cy = sy((big.y0 + big.y1) / 2);
    const row = rows.get(r.tag);
    const small = Math.min(big.x1 - big.x0, big.y1 - big.y0) < 1600;
    const fs = small ? 300 : 380;
    parts.push(`<text x="${cx}" y="${cy - (small ? 0 : 120)}" font-size="${fs}" text-anchor="middle" fill="var(--ink)">${esc(ROOM_DE[r.type])}</text>`);
    if (!small && row) parts.push(`<text x="${cx}" y="${cy + 330}" font-size="300" text-anchor="middle" fill="var(--ink-2)">${de(row.netM2, 1)} m²</text>`);
  }
  parts.push(`<text x="${sx(W / 2)}" y="${sy(0) + 560}" font-size="300" text-anchor="middle" fill="var(--ink-3)">Tagseite · ${m(W / 1000)} m</text>`);
  const vb = `0 0 ${W + 2 * pad} ${D + 2 * pad}`;
  return `<svg viewBox="${vb}" role="img" aria-label="${esc(title)}" class="plan"><title>${esc(title)}</title><defs><pattern id="hatch" width="300" height="300" patternUnits="userSpaceOnUse" patternTransform="rotate(45)"><rect width="300" height="300" fill="var(--panel-2)"/><line x1="0" y1="0" x2="0" y2="300" stroke="var(--ink-3)" stroke-width="60"/></pattern></defs>${parts.join('')}</svg>`;
}

/** Access graph of the contract: layered by depth from the entrance (door solid, open dashed, shaft contact marked). */
function graphSvg(p: UnitPattern): string {
  const tags = p.contract.tags;
  const typeOf = new Map(tags.map((t) => [t.tag, t.type]));
  const edges = p.contract.intents.filter((i) => i.kind !== 'adjShaft');
  const shaft = new Set(p.contract.intents.filter((i) => i.kind === 'adjShaft').map((i) => i.a));
  const depth = new Map<string, number>([['EXT', 0]]);
  for (let round = 0; round < tags.length + 2; round++) {
    for (const e of edges) {
      const a = e.a;
      const b = e.b;
      const da = depth.get(a);
      const db = depth.get(b);
      if (da !== undefined && (db === undefined || db > da + 1)) depth.set(b, da + 1);
      if (db !== undefined && (da === undefined || da > db + 1)) depth.set(a, db + 1);
    }
  }
  for (const t of tags) if (!depth.has(t.tag)) depth.set(t.tag, 1);
  const layers = new Map<number, string[]>();
  for (const [n, dd] of [...depth.entries()].sort((a, b) => a[1] - b[1] || (a[0] < b[0] ? -1 : 1))) layers.set(dd, [...(layers.get(dd) ?? []), n]);
  const colW = 150;
  const rowH = 54;
  const maxRows = Math.max(...[...layers.values()].map((l) => l.length));
  const pos = new Map<string, [number, number]>();
  for (const [dd, ns] of layers) ns.forEach((n, i) => pos.set(n, [60 + dd * colW, 30 + (i + (maxRows - ns.length) / 2) * rowH]));
  const Wv = 60 + (Math.max(...layers.keys()) + 1) * colW;
  const Hv = 30 + maxRows * rowH;
  const out: string[] = [];
  for (const e of edges) {
    const a = pos.get(e.a);
    const b = pos.get(e.b);
    if (!a || !b) continue;
    out.push(`<line x1="${a[0]}" y1="${a[1]}" x2="${b[0]}" y2="${b[1]}" stroke="var(--ink-2)" stroke-width="${e.kind === 'entrance' ? 3 : 1.6}" ${e.kind === 'open' ? 'stroke-dasharray="5 4"' : ''}/>`);
  }
  for (const [n, [x, y]] of pos) {
    const t = typeOf.get(n);
    const label = n === 'EXT' ? 'Eingang' : t ? ROOM_DE[t] : n;
    out.push(`<rect x="${x - 56}" y="${y - 15}" width="112" height="30" rx="15" fill="${t ? ROOM_COLOR[t] : 'var(--panel-2)'}" stroke="var(--ink-2)" stroke-width="1"/>`);
    out.push(`<text x="${x}" y="${y + 4.5}" font-size="12.5" text-anchor="middle" fill="var(--ink)">${esc(label)}${shaft.has(n) ? ' ▪' : ''}</text>`);
  }
  return `<svg viewBox="0 0 ${Wv} ${Hv}" class="graph" role="img" aria-label="Zugangsgraph ${esc(p.id)}"><title>Zugangsgraph ${esc(p.id)}</title>${out.join('')}</svg>`;
}

/** Schematic of the grammar at preferred sizes (only when no derivation exists – clearly labelled, not checked). */
function schematicSvg(p: UnitPattern, Wmm: number, Dmm: number): string {
  const rules = new Map<string, UnitPattern['rules'][number]>();
  for (const r of p.rules) if (!rules.has(r.lhs)) rules.set(r.lhs, r);
  const leaves: { x0: number; y0: number; x1: number; y1: number; type: RoomType | null }[] = [];
  const place = (sym: string, x0: number, y0: number, x1: number, y1: number, depth: number): void => {
    const r = rules.get(sym);
    if (!r || depth > 12) return;
    const rhs = r.rhs;
    if (rhs.kind === 'room') leaves.push({ x0, y0, x1, y1, type: rhs.type });
    else if (rhs.kind === 'void') leaves.push({ x0, y0, x1, y1, type: null });
    else if (rhs.kind === 'choice') place(rhs.alts[0]!.sym, x0, y0, x1, y1, depth + 1);
    else if (rhs.kind === 'split') {
      const along = rhs.axis === 'along';
      const L = along ? x1 - x0 : y1 - y0;
      const want = rhs.children.map((c) => (c.size.rest ? 0 : (c.size.pref ?? c.size.min ?? 1) * 1000));
      const restIdx = rhs.children.findIndex((c) => c.size.rest);
      const sum = want.reduce((a, b) => a + b, 0);
      if (restIdx >= 0) want[restIdx] = Math.max((rhs.children[restIdx]!.size.min ?? 1) * 1000, L - sum);
      const tot = want.reduce((a, b) => a + b, 0);
      let pcur = along ? x0 : y0;
      rhs.children.forEach((c, i) => {
        const s = (want[i]! / tot) * L;
        if (along) place(c.sym, pcur, y0, pcur + s, y1, depth + 1);
        else place(c.sym, x0, pcur, x1, pcur + s, depth + 1);
        pcur += s;
      });
    }
  };
  place(p.axiom, 0, 0, Wmm, Dmm, 0);
  const pad = 500;
  const parts = leaves.map((l) => `<rect x="${l.x0 + pad}" y="${Dmm - l.y1 + pad}" width="${l.x1 - l.x0}" height="${l.y1 - l.y0}" fill="${l.type ? ROOM_COLOR[l.type] : 'url(#hatch2)'}" stroke="var(--ink-3)" stroke-width="50" stroke-dasharray="160 120"/>` +
    (l.type ? `<text x="${(l.x0 + l.x1) / 2 + pad}" y="${Dmm - (l.y0 + l.y1) / 2 + pad + 100}" font-size="300" text-anchor="middle" fill="var(--ink-2)">${esc(ROOM_DE[l.type])}</text>` : ''));
  return `<svg viewBox="0 0 ${Wmm + 2 * pad} ${Dmm + 2 * pad}" class="plan schematic" role="img" aria-label="Schema ${esc(p.id)}"><title>Schema der Grammatik (Vorzugsmaße) ${esc(p.id)}</title><defs><pattern id="hatch2" width="300" height="300" patternUnits="userSpaceOnUse" patternTransform="rotate(45)"><line x1="0" y1="0" x2="0" y2="300" stroke="var(--ink-3)" stroke-width="50"/></pattern></defs>${parts.join('')}<text x="${Wmm / 2 + pad}" y="${Dmm + pad + 420}" font-size="300" text-anchor="middle" fill="var(--ink-3)">Tagseite</text></svg>`;
}

/** Grammar as a table: rule, axis, children with min/pref/max (m). */
function grammarTable(p: UnitPattern): string {
  const roomOf = new Map<string, string>();
  for (const r of p.rules) if (r.rhs.kind === 'room') roomOf.set(r.lhs, `${ROOM_DE[r.rhs.type]}`);
  for (const r of p.rules) if (r.rhs.kind === 'void') roomOf.set(r.lhs, 'Kerbe');
  const rows: string[] = [];
  for (const r of p.rules) {
    if (r.rhs.kind !== 'split') continue;
    const axis = r.rhs.axis === 'across' ? 'Bänder quer (von der Tagseite)' : `Teilung entlang${r.rhs.order === 'mirrorable' ? ', spiegelbar' : ''}`;
    const kids = r.rhs.children
      .map((c) => {
        const s = c.size;
        const range = s.rest ? `Rest ≥ ${m(s.min ?? 0)}` : `${m(s.min ?? 0)}${s.pref !== undefined ? ` / ${m(s.pref)}` : ''}${s.max !== undefined ? ` / ${m(s.max)}` : ''}`;
        return `<span class="kid"><b>${esc(roomOf.get(c.sym) ?? c.sym)}</b> ${range}</span>`;
      })
      .join(' | ');
    rows.push(`<tr><td><code>${esc(r.lhs)}</code></td><td>${axis}</td><td>${kids}</td></tr>`);
  }
  return `<table class="grammar"><thead><tr><th>Symbol</th><th>Schnitt</th><th>Teile: min / bevorzugt / max (m, Wandachse)</th></tr></thead><tbody>${rows.join('')}</tbody></table>`;
}

// ---------------------------------------------------------------------------------------------------------------------
// typical slots, recommendation
// ---------------------------------------------------------------------------------------------------------------------

interface Typical { bc: BenchContext; ctx: SlotContext; d: UnitDerivation; how_de: string; upper?: boolean }

function typicalSlots(p: UnitPattern, c: PatternCandidate, cert: ReturnType<typeof certifyLibrary>, P: ProfileView, bench: DerivabilityResult): Typical[] {
  const w = c.stats.widthM;
  const dd = c.stats.depthM;
  const sizes: [number, number, string][] = w && dd
    ? [
      [w.p50, dd.p50, 'Median der Belege'], [w.p20, dd.p50, 'schmal (p20)'], [w.p80, dd.p50, 'breit (p80)'], [w.p50, dd.p20, 'flach (p20)'],
      [w.p50, dd.p80, 'tief (p80)'], [w.p20, dd.p20, 'klein (p20/p20)'], [w.p80, dd.p80, 'groß (p80/p80)'],
    ]
    : [];
  const tries: { bc: BenchContext; how_de: string; dist: number }[] = [];
  const variants = benchVariantsOf(p);
  sizes.forEach(([W, D, how], i) => {
    for (const v of variants) for (const sh of ['schacht', 'paar'] as BenchShaft[]) for (const n of (v.startsWith('L-') ? ['schmal', 'breit'] : [null]) as (BenchNotch | null)[]) {
      const bc = benchContext(p.contract.template, v, sh, W, D, n);
      if (bc) tries.push({ bc, how_de: `typisches Feld: ${how}`, dist: i });
    }
  });
  // bench cells that derived, nearest to the median first
  for (const cell of bench.cells.filter((x) => x.derived)) {
    const bc = benchMatrix(p.contract.template, cell.variant).find((x) => x.id === cell.benchId);
    if (bc) tries.push({ bc, how_de: 'Feld der Testmatrix', dist: 100 + (w && dd ? Math.abs(bc.W / 1000 - w.p50) + Math.abs(bc.D / 1000 - dd.p50) : 0) });
  }
  tries.sort((a, b) => a.dist - b.dist || (a.bc.id < b.bc.id ? -1 : 1));
  const out: Typical[] = [];
  const seen = new Set<string>();
  for (const t of tries) {
    if (out.length >= 2) break;
    const geo = `${t.bc.W}x${t.bc.D}`;
    if (seen.has(geo)) continue;
    const ctx = forPattern(t.bc, p);
    const r = derivePatternOnly(ctx, p, cert, P);
    // Fixer round 1: only plans that pass the quality check (Bad am Schacht, Küche mit Fenster oder am Schacht,
    // Mindestflächen auf dem ganzen Raum) are shown as derived
    const d = r.derivations.find((x) => derivationQuality(x, ctx, P).ok);
    if (!d) continue;
    seen.add(geo);
    out.push({ bc: t.bc, ctx, d, how_de: t.how_de });
  }
  // Fixer 2: one field at the UPPER bound of `requires` – the grammar's behaviour at the top of its range (oversized
  // units: Wohnen 87 m² at 11,625 × 13 m for MN-2Zi-ECK-Acb032e) must be visible to the office
  const reqW = p.requires.match(/ctx\.width <= ([\d.]+)/);
  const reqD = p.requires.match(/ctx\.depth <= ([\d.]+)/);
  if (reqW && reqD) {
    up: for (const v of variants) for (const sh of ['schacht', 'paar'] as BenchShaft[]) for (const n of (v.startsWith('L-') ? ['breit', 'schmal'] : [null]) as (BenchNotch | null)[]) {
      const bc = benchContext(p.contract.template, v, sh, Number(reqW[1]), Number(reqD[1]), n);
      if (!bc) continue;
      const ctx = forPattern(bc, p);
      const r = derivePatternOnly(ctx, p, cert, P);
      const d = r.derivations[0];
      if (!d) continue;
      out.push({ bc, ctx, d, how_de: 'Obergrenze des Anwendungsbereichs', upper: true });
      break up;
    }
  }
  return out;
}

/** Phase C Fixer 2: DE room-programme checks of a candidate on its derived fields (review of MN-2Zi-ECK-Acb032e). */
interface ProgrammeFindings { contra: string[]; blocking: string[] }
const NET_P90_FACTOR = 1.15;
const ROOM_TARGET_FACTOR = 1.3;
const DIELE_TARGET_FACTOR_SHEET = 1.5;
const SLIVER_MM = 900;
function programmeChecks(p: UnitPattern, c: PatternCandidate, typical: Typical[], P: ProfileView): ProgrammeFindings {
  const contra: string[] = [];
  const blocking: string[] = [];
  const zimmer = Number.parseInt(p.contract.template, 10);
  const params = unitParams(P);
  const typeOf = new Map(p.contract.tags.map((t) => [t.tag, t.type]));
  // storage (D1, BayBO Art. 46 / SächsBO § 48: Abstellraum je Wohnung)
  if (!p.contract.tags.some((t) => t.type === 'ABSTELL')) {
    blocking.push('Kein Abstellraum/HWR in der Grammatik (D1: 5 m²; BayBO Art. 46, SächsBO § 48: Abstellraum je Wohnung) – nicht freigabefähig ohne Auflage.');
  }
  // entrance straight into the living room: Diele–Wohnen only 'open' (no door between entrance and living)
  for (const it of p.contract.intents) {
    if (it.kind !== 'open') continue;
    const ta = typeOf.get(it.a);
    const tb = typeOf.get(String(it.b));
    const circ = (t: RoomType | undefined) => t === 'DIELE' || t === 'FLUR';
    const living = (t: RoomType | undefined) => t === 'WOHNEN' || t === 'WOHNKUECHE';
    if ((circ(ta) && living(tb)) || (circ(tb) && living(ta))) contra.push('Diele offen zum Wohnen (keine Tür zwischen Eingang und Wohnraum, kein Windfang) – die Küche ist dann nur durch das Wohnen erreichbar, wenn sie am Wohnen hängt.');
  }
  const net90 = c.stats.netAreaM2?.p90;
  for (const t of typical) {
    const rows = roomRows(t.d, t.ctx, P);
    const net = rows.reduce((a, x) => a + x.netM2, 0);
    const where = `Feld ${t.bc.id}${t.upper ? ' (Obergrenze)' : ''}`;
    if (net90 !== undefined && net > NET_P90_FACTOR * net90) blocking.push(`${where}: abgeleitete Wohnung ${de(net, 1)} m² netto über ${de(NET_P90_FACTOR, 2)} × p90 der Belege (${de(net90, 1)} m²) – die Grammatik erzeugt übergroße Wohnungen.`);
    for (const r of rows) {
      const tgt = params.room(r.type, zimmer).targetA / 1e6;
      if (!(tgt > 0)) continue;
      if (r.type === 'DIELE' && r.netM2 > DIELE_TARGET_FACTOR_SHEET * tgt) contra.push(`${where}: Diele ${de(r.netM2, 1)} m² über 1,5 × DE-Richtwert ${de(tgt, 1)} m².`);
      else if (r.type !== 'DIELE' && r.type !== 'ABSTELL' && r.netM2 > ROOM_TARGET_FACTOR * tgt) contra.push(`${where}: ${ROOM_DE[r.type]} ${de(r.netM2, 1)} m² über 1,3 × DE-Richtwert ${de(tgt, 1)} m².`);
    }
    for (const r of t.d.rooms) {
      if (r.rects.length < 2 || r.type === 'DIELE' || r.type === 'FLUR') continue;
      const thin = r.rects.filter((q) => Math.min(q.x1 - q.x0, q.y1 - q.y0) < SLIVER_MM);
      if (thin.length) contra.push(`${where}: ${ROOM_DE[r.type]} mit ${thin.length} Raumteil${thin.length === 1 ? '' : 'en'} unter ${m(SLIVER_MM / 1000)} m Tiefe (nicht nutzbarer Streifen, z. B. neben dem Schacht).`);
    }
  }
  return { contra: [...new Set(contra)], blocking: [...new Set(blocking)] };
}

type Rec = 'empfehlen' | 'prüfen' | 'ablehnen';
interface Recommendation { rec: Rec; pro: string[]; contra: string[] }

/** Minimum share of the evidence that binds exactly to the contract instance for a recommendation (Fixer round 1). */
const BOUND_SHARE_MIN = 0.5;

/** Quality figures of the engine's derivations on the bench (before / after the quality check). */
interface BenchQuality { raw: number; derived: number; bathAtShaftRaw: number; kitchenWindowless: number; kitchenNoVent: number; rejected: number }
function benchQuality(b: DerivabilityResult): BenchQuality {
  const raw = b.cells.filter((c) => c.quality !== null);
  return {
    raw: raw.length,
    derived: b.derived,
    bathAtShaftRaw: raw.filter((c) => c.quality?.bathAtShaft).length,
    kitchenWindowless: raw.filter((c) => c.quality?.kitchenWindowless).length,
    kitchenNoVent: raw.filter((c) => c.quality?.kitchenWindowlessNoShaft).length,
    rejected: b.rejectedByQuality,
  };
}

function topReasons(r: DerivabilityResult, n = 3): { msg: string; count: number }[] {
  const by = new Map<string, number>();
  for (const c of r.cells) if (c.applicable && !c.derived) for (const msg of new Set(c.reasons_de.map((x) => x.replace(/^\S+ verworfen: /, '').replace(/^Grammatik ohne Ableitung in .*$/, 'keine Aufteilung in diesen Feldmaßen (Mindestmaße/Größenspannen der Grammatik)').replace(/-?\d+,\d+ m(²)?/g, '…')))) by.set(msg, (by.get(msg) ?? 0) + 1);
  return [...by.entries()].sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1)).slice(0, n).map(([msg, count]) => ({ msg, count }));
}

function recommend(p: UnitPattern, c: PatternCandidate, bench: DerivabilityResult, benchBY: DerivabilityResult, typical: Typical[], handMedian: number, golden: number, cov: InstanceCoverage | undefined, P: ProfileView): Recommendation {
  const pro: string[] = [];
  const contra: string[] = [];
  const w = c.stats.widthM;
  const dd = c.stats.depthM;
  // geometric self-consistency: minimum extents of the grammar vs its own `requires` range
  const reqW = p.requires.match(/ctx\.width <= ([\d.]+)/);
  const reqD = p.requires.match(/ctx\.depth <= ([\d.]+)/);
  const anyBc = benchMatrix(p.contract.template, benchVariantsOf(p)[0] as BenchVariant)[0];
  const ext = anyBc ? minExtents(p, p.axiom, anyBc.ctx, P) : null;
  if (ext && reqW && ext.mx / 1000 > Number(reqW[1])) contra.push(`Die Grammatik braucht nach den DE-Mindestbreiten ≥ ${m(ext.mx / 1000)} m Breite, ihr Anwendungsbereich endet bei ${m(Number(reqW[1]))} m – sie kann nie greifen.`);
  if (ext && reqD && ext.my / 1000 > Number(reqD[1])) contra.push(`Die Grammatik braucht ≥ ${m(ext.my / 1000)} m Tiefe, ihr Anwendungsbereich endet bei ${m(Number(reqD[1]))} m.`);
  // mining consistency: DE minimum sizes and fixed bands can push the grammar beyond the measured cluster
  // Fixer round 1: a grammar whose minimum extent lies above the evidence p90 can no longer reproduce its source sizes
  // (oversized units on large plots) – blocking
  const tooWide = !!(ext && w && ext.mx / 1000 > w.p90 + 0.0625);
  const tooDeep = !!(ext && dd && ext.my / 1000 > dd.p90 + 0.0625);
  if (tooWide) contra.push(`Mindestbreite der Grammatik ${m(ext!.mx / 1000)} m liegt über 90 % der Belege (p90 ${m(w!.p90)} m) – die Grammatik bildet ihre Belege nicht mehr ab (übergroße Wohnungen).`);
  if (tooDeep) contra.push(`Mindesttiefe der Grammatik ${m(ext!.my / 1000)} m liegt über 90 % der Belege (p90 ${m(dd!.p90)} m) – die Grammatik bildet ihre Belege nicht mehr ab (übergroße Wohnungen).`);
  const q = benchQuality(bench);
  if (q.rejected > 0) contra.push(`${q.rejected} von ${q.raw} Feldern mit Ableitung der Engine wegen der Qualitätsprüfung nicht gezählt (Bad nicht am Schacht, fensterlose Küche ohne Schacht oder Mindestfläche unterschritten).`);
  if (q.kitchenNoVent > 0) contra.push(`Küche ohne Fenster und ohne Schacht in ${q.kitchenNoVent} von ${q.raw} Ableitungen der Engine (KUECHE.windowlessRequires: Lüftung über Schacht).`);
  const kitchenKind = contractKitchenKind(p.contract);
  if (kitchenKind === 'closed' && q.kitchenWindowless > 0) contra.push(`Geschlossene Küche, aber in ${q.kitchenWindowless} Ableitungen ohne Fenster – im Küchenmodus „geschlossen“ (Tageslicht) nicht zulässig.`);
  const derived = bench.derived + typical.length;
  if (!c.appCheck.ok) contra.push('App-Prüfung (Vertragsbindung) des Mining-Laufs nicht bestanden.');
  if (bench.derived === 0) {
    const reasons = topReasons(bench);
    contra.push(`In keinem der ${bench.applicable} anwendbaren Felder der Testmatrix ableitbar${reasons.length ? ` – häufigste Ursache: ${reasons[0]!.msg}` : ''}.`);
    if (c.binding.contractFrom === 'nearest' && reasons.some((r) => /Tür nicht erfüllbar/.test(r.msg))) {
      contra.push('Der Vertrag stammt aus der nächstgelegenen zertifizierten Instanz (kein Beleg bindet exakt) und verlangt Türen, die die gemessene Raumfolge nicht hergibt.');
    }
  } else {
    pro.push(`Ableitbar in ${bench.derived} von ${bench.applicable} anwendbaren Feldern der Testmatrix (${pct(bench.share)}; Handmuster gleicher Zimmerzahl im Median ${pct(handMedian)}).`);
    if (bench.share < handMedian) contra.push(`Ableitbarkeit unter dem Median der Handmuster gleicher Zimmerzahl (${pct(bench.share)} < ${pct(handMedian)}).`);
    const sizes = new Set(bench.cells.filter((x) => x.derived).map((x) => `${x.W}x${x.D}`));
    if (sizes.size < 3) contra.push(`Nur in ${sizes.size} Feldgröße${sizes.size === 1 ? '' : 'n'} der Testmatrix ableitbar – enger Anwendungsbereich.`);
    if (benchBY.derived === 0) contra.push('In Bayern (Profil BY) in keinem Feld ableitbar.');
  }
  if (derived === 0) contra.push('Auch auf den typischen Feldern aus der Clusterstatistik nicht ableitbar.');
  // Fixer round 1: the door contract is evidence too (P1) – how many units / sites bind exactly; a small share is a
  // reason against (blocks 'empfehlen'), never a reason for
  const boundN = c.binding.boundN;
  const boundSites = c.binding.boundSites;
  const boundShare = c.n > 0 ? boundN / c.n : 0;
  const lowBound = c.binding.contractFrom === 'nearest' || boundShare < BOUND_SHARE_MIN || boundN < 10 || boundSites < 3;
  if (c.binding.contractFrom === 'nearest') contra.push('Vertrag aus der nächstgelegenen Instanz übernommen, nicht aus einem exakt bindenden Beleg (Türen bitte prüfen).');
  else if (lowBound) contra.push(`Nur ${boundN} von ${c.n} Belegen (${pct(boundShare)}) aus ${boundSites} Sites haben genau diesen Zugangsgraphen – der Türvertrag ist schwach belegt (Türen bitte prüfen).`);
  else pro.push(`Vertrag aus ${boundN} exakt bindenden Belegen aus ${boundSites} Sites (${pct(boundShare)} der Belege).`);
  if (c.level === 'B') contra.push('Clusterstufe B: Raumreihenfolge als Median über die Belege – stärker verallgemeinert als A/A2.');
  else pro.push(c.level === 'A' ? 'Clusterstufe A (strengster Schlüssel).' : 'Clusterstufe A2 (exakter Slicing-Baum).');
  if (c.sites < 5) contra.push(`Nur ${c.sites} Sites (P1 verlangt ≥ 3) – schmale Datenbasis.`);
  else pro.push(`${c.n} Belege aus ${c.sites} Sites.`);
  const wet = c.stats.wetAtShaftShare?.['b'];
  if (wet !== undefined && wet < 0.65) contra.push(`Bad am Schacht nur in ${pct(wet)} der Belege (Ziel D5 ≥ 65 %).`);
  if (q.raw > 0 && q.bathAtShaftRaw / q.raw < 0.65) contra.push(`Bad am Schacht nur in ${q.bathAtShaftRaw} von ${q.raw} Ableitungen der Engine (Ziel D5 ≥ 65 %).`);
  if (golden > 0) pro.push(`In den Golden-Platten G1–G5 (SN/BY, Vorschau an) in ${golden} Wohnung${golden === 1 ? '' : 'en'} der gewählten Varianten genutzt.`);
  if (cov && cov.handPatternIds.length === 0) pro.push('Deckt eine Zugangsgraph-Instanz ab, für die es kein Handmuster gibt.');
  else if (cov) pro.push(`Ergänzt die Handmuster ${cov.handPatternIds.slice(0, 3).join(', ')} derselben Instanz.`);
  // Fixer 2: DE room programme (storage, Diele, door between entrance and living room, slivers) and oversize at the
  // upper bound of the application range
  const prog = programmeChecks(p, c, typical, P);
  contra.push(...prog.blocking, ...prog.contra);
  // blocking: no compliant derivation, failed app check, grammar beyond its evidence, oversize / missing storage
  const blocking = bench.derived === 0 || !c.appCheck.ok || tooWide || tooDeep || typical.length === 0 || prog.blocking.length > 0;
  // never 'empfehlen' with a weak door contract or a windowless kitchen without shaft in the engine's plans
  const noRecommend = lowBound || q.kitchenNoVent > 0 || q.rejected > 0 || prog.contra.length > 0;
  const rec: Rec = blocking ? 'ablehnen' : noRecommend ? 'prüfen' : contra.length === 0 ? 'empfehlen' : contra.length <= 1 && bench.share >= handMedian ? 'empfehlen' : 'prüfen';
  return { rec, pro, contra };
}

// ---------------------------------------------------------------------------------------------------------------------
// the run
// ---------------------------------------------------------------------------------------------------------------------

describe.skipIf(!RUN)('Büro-Prüfbogen Datenmuster (RFC 012)', () => {
  it('schreibt app/out/muster-review/{index.html, decisions-template.json, derivability.json, coverage.json}', async () => {
    const P = makeProfileView('SN');
    const PB = makeProfileView('BY');
    const cert = certifyLibrary(LIBRARY_PREVIEW, makeRulesJson(), P);
    const certBY = certifyLibrary(LIBRARY_PREVIEW, makeRulesJson(), PB);
    const cands = DATA_PATTERNS.candidates;
    const patOf = new Map(DATA_PATTERNS.preview.map((p) => [p.id, p]));

    // 1. bench: candidates (SN, BY) and hand patterns (reference shares per Zi)
    const bench = new Map<string, DerivabilityResult>();
    const benchBY = new Map<string, DerivabilityResult>();
    for (const p of DATA_PATTERNS.preview) {
      bench.set(p.id, derivability(p, cert, P));
      benchBY.set(p.id, derivability(p, certBY, PB));
    }
    const hand = HAND_LIBRARY.map((p) => derivability(p, cert, P));
    const handMedian = (t: UnitTypeKey): number => {
      const s = hand.filter((r) => r.unitType === t).map((r) => r.share).sort((a, b) => a - b);
      return s.length ? (s[Math.floor((s.length - 1) / 2)] as number) : 0;
    };

    // 2. coverage
    const cov = coverageReport(cert, LIBRARY_PREVIEW);
    const covOf = (id: string) => cov.find((x) => x.minedPatternIds.some((mm) => mm.id === id));

    // 3. golden plates with the preview option (usage of the candidates in the selected variants) vs default
    const { generateSync } = await import('@/gen/pipeline');
    const usage = new Map<string, number>();
    const goldenRows: { id: string; st: StateId; off: { v: number; fb: number; units: number }; on: { v: number; fb: number; units: number; data: number } }[] = [];
    for (const g of GOLDEN_RUNS ? GOLDENS : []) for (const st of STATES) {
      const c = goldenCase(g, st);
      const stat = (opts?: GenInput['options']) => {
        const r = generateSync(opts ? { ...c.input, options: opts } : c.input, INIT);
        let units = 0;
        let fb = 0;
        let data = 0;
        for (const v of r.variants) for (const u of v.floor.units) {
          units++;
          if (u.synthesizer !== 'pattern') fb++;
          if (u.patternId.startsWith('MN-')) {
            data++;
            if (opts) usage.set(u.patternId, (usage.get(u.patternId) ?? 0) + 1);
          }
        }
        return { v: r.variants.length, fb, units, data };
      };
      const off = stat();
      const on = stat({ dataPatternsPreview: true });
      goldenRows.push({ id: g, st, off, on });
    }

    // 4. per candidate: typical slots, recommendation
    const cards: string[] = [];
    const summary: string[] = [];
    const decisions: { id: string; decision: string; reviewer: string; date: string; note: string; contentHash: string }[] = [];
    const recCount: Record<Rec, number> = { empfehlen: 0, prüfen: 0, ablehnen: 0 };
    const derivJson: Record<string, unknown> = {};
    for (const c of cands) {
      const p = patOf.get(c.id);
      if (!p) continue;
      const b = bench.get(c.id)!;
      const bBY = benchBY.get(c.id)!;
      const typ = typicalSlots(p, c, cert, P, b);
      const used = usage.get(c.id) ?? 0;
      const ci = covOf(c.id);
      const r = recommend(p, c, b, bBY, typ, handMedian(p.contract.template), used, ci, P);
      recCount[r.rec]++;
      derivJson[c.id] = { SN: { contexts: b.contexts, applicable: b.applicable, derived: b.derived, share: Math.round(b.share * 1000) / 1000, byVariant: b.byVariant }, BY: { applicable: bBY.applicable, derived: bBY.derived }, typicalSlots: typ.map((t) => t.bc.id), topReasons_de: topReasons(b, 5), cells: b.cells };
      const w = c.stats.widthM;
      const dd = c.stats.depthM;
      const net = c.stats.netAreaM2;
      const recCls = r.rec === 'empfehlen' ? 'ok' : r.rec === 'prüfen' ? 'warn' : 'bad';
      const hash = candidateReviewHash(c);
      const bq = benchQuality(b);
      decisions.push({ id: c.id, decision: 'zurueckgestellt', reviewer: '', date: '', note: `Empfehlung des Prüfbogens: ${r.rec}${r.contra.length ? ` – ${r.contra[0]}` : ''}`, contentHash: hash });
      summary.push(`<tr><td><a href="#${esc(c.id)}"><code>${esc(c.id)}</code></a></td><td>${p.contract.template}</td><td>${p.slotKinds.map((k) => KIND_DE[k]).join(', ')}</td><td class="num">${c.n} / ${c.sites}</td><td>${esc(c.level)}</td><td>${c.binding.contractFrom === 'exact' ? 'exakt' : 'nächste Instanz'}</td><td class="num">${b.derived} / ${b.applicable}</td><td class="num">${used}</td><td><span class="rec rec-${recCls}">${r.rec}</span></td></tr>`);
      const figs = typ.length
        ? typ.map((t, i) => {
          const rows = roomRows(t.d, t.ctx, P);
          const tbl = rows.map((rr) => `<tr><td>${esc(ROOM_DE[rr.type])}</td><td class="num">${de(rr.netM2, 1)}</td><td class="num">${de(rr.minNetW, 2)}</td></tr>`).join('');
          return `<figure>${planSvg(t.d, t.ctx, P, `${c.id} auf Feld ${t.bc.id}`)}<figcaption><b>Feld ${String.fromCharCode(65 + i)}</b>${t.upper ? ' <span class="rec rec-warn">Obergrenze</span>' : ''} (${esc(t.how_de)}): ${esc(t.bc.label_de)}. Summe netto ≈ ${de(rows.reduce((a, x) => a + x.netM2, 0), 1)} m², Ableitungskosten ${de(t.d.cost, 2)} (niedriger = besser).<table class="rooms"><thead><tr><th>Raum</th><th>m² netto</th><th>lichte Breite, Hüllrechteck (m)</th></tr></thead><tbody>${tbl}</tbody></table></figcaption></figure>`;
        }).join('')
        : `<figure class="schematic-fig">${schematicSvg(p, Math.round((w?.p50 ?? 8) * 8) * 125, Math.round((dd?.p50 ?? 9) * 8) * 125)}<figcaption><b>Keine Ableitung möglich.</b> Gezeigt ist nur ein Schema der Grammatik mit den Vorzugsmaßen auf einem Feld ${m(w?.p50 ?? 8)} × ${m(dd?.p50 ?? 9)} m (Median der Belege) – vom Generator nicht geprüft, keine Planinstanz.</figcaption></figure>`;
      const variantRows = Object.entries(b.byVariant)
        .filter(([, v]) => v && v.applicable > 0)
        .map(([k, v]) => `<tr><td>${esc(BENCH_VARIANT_LABEL_DE[k as BenchVariant])}</td><td class="num">${v!.applicable}</td><td class="num">${v!.derived}</td></tr>`)
        .join('');
      const reasons = topReasons(b);
      const st = c.stats as Record<string, unknown>;
      const share = (k: string) => (typeof st[k] === 'number' ? pct(st[k] as number) : '–');
      cards.push(`<article class="card" id="${esc(c.id)}">
<header><h3><code>${esc(c.id)}</code> <span class="rec rec-${recCls}">${r.rec}</span> <span class="tag">ungeprüft</span></h3><p class="lead">${esc(p.label_de)}</p><p class="small muted">Inhalts-Hash für die Freigabe: <code>${esc(hash)}</code></p></header>
<div class="cols">
<dl class="facts">
<dt>Zimmer</dt><dd>${p.contract.template} · Familie ${esc(p.family)}</dd>
<dt>Slot-Art</dt><dd>${p.slotKinds.map((k) => KIND_DE[k]).join(', ')} · ${p.typologies.map((t) => TYP_DE[t]).join(', ')}</dd>
<dt>Cluster</dt><dd><code>${esc(c.clusterId)}</code> · ${esc(LEVEL_DE[c.level] ?? c.level)}</dd>
<dt>Belege</dt><dd>${c.n} verschiedene Wohnungen aus ${c.sites} Sites (vor der Site-Obergrenze ${c.nDistinct}; größter Site-Anteil ${pct(c.maxSiteShare)})${c.shareOfZi !== undefined ? ` · ${pct(c.shareOfZi)} der Mining-Menge ${p.contract.template}` : ''}</dd>
<dt>Vertrag</dt><dd>${c.binding.contractFrom === 'exact' ? 'exakt aus Beleg' : 'nächste zertifizierte Instanz'} · Instanz <code>${esc(c.binding.instanceId)}</code> · ${c.binding.boundN} gebundene Belege aus ${c.binding.boundSites} Sites</dd>
<dt>Anwendung</dt><dd>${esc(requiresDe(p.requires))}</dd>
<dt>Breite</dt><dd>${w ? `${m(w.p10)} – ${m(w.p90)} m (Median ${m(w.p50)})` : '–'}</dd>
<dt>Tiefe</dt><dd>${dd ? `${m(dd.p10)} – ${m(dd.p90)} m (Median ${m(dd.p50)})` : '–'}</dd>
<dt>Nettofläche</dt><dd>${net ? `${de(net.p10, 1)} / ${de(net.p50, 1)} / ${de(net.p90, 1)} m² (p10/p50/p90)` : '–'}</dd>
<dt>Kennzahlen</dt><dd>Bad am Schacht: Belege ${c.stats.wetAtShaftShare?.['b'] !== undefined ? pct(c.stats.wetAtShaftShare['b']!) : '–'} · abgeleitete Pläne ${bq.derived ? '100 %' : '–'} (${bq.derived} Feld${bq.derived === 1 ? '' : 'er'}; Ableitungen der Engine vor der Qualitätsprüfung ${bq.raw ? `${bq.bathAtShaftRaw} von ${bq.raw}` : '–'}) · Küche ohne Fenster ${bq.raw ? `${bq.kitchenWindowless} von ${bq.raw}` : '–'}, davon ohne Schacht ${bq.kitchenNoVent} · Küche offen ${share('kitchenOpenShare')} · Kerbe ${share('notchShare')} · Tür Schlafraum–Freisitz ${share('bedroomFreisitzDoorShare')} · Graph BY bestanden ${share('graphPassShareBY')}</dd>
<dt>Coverage</dt><dd>${ci ? (ci.handPatternIds.length ? `Instanz auch von Handmustern abgedeckt (${ci.handPatternIds.slice(0, 4).map((x) => `<code>${esc(x)}</code>`).join(', ')})` : 'Instanz sonst nur über GENERIC/Zonen-Suche – neue Abdeckung') : '–'}</dd>
<dt>Quelle</dt><dd>${esc(p.source_de ?? '')}</dd>
</dl>
<div class="graphbox"><h4>Zugangsgraph (Vertrag)</h4>${graphSvg(p)}<p class="small muted">durchgezogen = Tür, gestrichelt = offen, ▪ = am Schacht</p></div>
</div>
<h4>Vom Generator abgeleitet auf typischen Feldern</h4>
<div class="figs">${figs}</div>
<div class="cols">
<div><h4>Ableitbarkeit (Prüfstand, §1.2.2 Stufe 2)</h4>
<p>SN: <b>${b.derived}</b> von ${b.applicable} anwendbaren Feldern (${pct(b.share)}), ${b.contexts} Felder geprüft${b.rejectedByQuality ? `, ${b.rejectedByQuality} weitere Felder nur mit Plänen, die die Qualitätsprüfung nicht bestehen` : ''} · BY: ${bBY.derived} von ${bBY.applicable} · Handmuster ${p.contract.template} im Median ${pct(handMedian(p.contract.template))}</p>
${variantRows ? `<table class="small"><thead><tr><th>Felder</th><th>anwendbar</th><th>abgeleitet</th></tr></thead><tbody>${variantRows}</tbody></table>` : ''}
${reasons.length ? `<p class="small">Häufigste Ablehnungsgründe: ${reasons.map((x) => `${esc(x.msg)} (${x.count}×)`).join('; ')}</p>` : ''}
<p class="small">Golden-Platten G1–G5 (SN/BY) mit Vorschau: in <b>${used}</b> Wohnung${used === 1 ? '' : 'en'} der gewählten Varianten genutzt.</p></div>
<div class="recbox rec-${recCls}"><h4>Empfehlung: ${r.rec}</h4>${r.contra.length ? `<p class="small"><b>Dagegen / zu prüfen</b></p><ul>${r.contra.map((x) => `<li>${esc(x)}</li>`).join('')}</ul>` : ''}${r.pro.length ? `<p class="small"><b>Dafür</b></p><ul>${r.pro.map((x) => `<li>${esc(x)}</li>`).join('')}</ul>` : ''}</div>
</div>
<details><summary>Grammatik (Größenspannen aus p20/p50/p80 der Belege, DE-Mindestmaße)</summary>${grammarTable(p)}<p class="small muted"><code>${esc(p.requires)}</code></p></details>
</article>`);
    }

    // 5. coverage summary
    const covRows = (['1Zi', '2Zi', '3Zi', '4Zi', '5Zi'] as UnitTypeKey[]).map((t) => {
      const xs = cov.filter((c) => c.unitType === t);
      const h = xs.filter((c) => c.source === 'hand').length;
      const mi = xs.filter((c) => c.source === 'mined').length;
      const both = xs.filter((c) => c.source === 'hand' && c.minedPatternIds.length).length;
      return `<tr><td>${t}</td><td class="num">${xs.length}</td><td class="num">${h}</td><td class="num">${both}</td><td class="num">${mi}</td><td class="num">${xs.length - h - mi}</td></tr>`;
    }).join('');
    const goldenTbl = goldenRows.map((g) => `<tr><td>${g.id}</td><td>${g.st}</td><td class="num">${g.off.v}</td><td class="num">${g.on.v}</td><td class="num">${g.off.units ? pct(g.off.fb / g.off.units) : '–'}</td><td class="num">${g.on.units ? pct(g.on.fb / g.on.units) : '–'}</td><td class="num">${g.on.data}</td></tr>`).join('');

    const html = `<!doctype html>
<html lang="de"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>Prüfbogen Datenmuster</title>
<style>
:root{--bg:#f6f5f1;--panel:#ffffff;--panel-2:#efeee8;--ink:#1d2321;--ink-2:#46504c;--ink-3:#7c8581;--line:#d9d7cf;--accent:#2f5d62;--ok:#2e6b3a;--ok-soft:#e1efe3;--warn:#8a5a12;--warn-soft:#f6ead2;--bad:#9b2c2c;--bad-soft:#f6dddd;
--r-live:#f3dfb9;--r-kitchen:#f0c99a;--r-sleep:#cfe0ee;--r-circ:#e9e4d6;--r-wet:#bfe3df;--r-store:#e0e0e0;--facade:#3d6a8a;--entry:#b4462f}
@media (prefers-color-scheme:dark){:root:not([data-theme="light"]){--bg:#151918;--panel:#1d2321;--panel-2:#262d2a;--ink:#e8ece9;--ink-2:#bcc5c1;--ink-3:#8b9591;--line:#36403c;--accent:#7fb3b8;--ok:#8fd19c;--ok-soft:#1f3324;--warn:#e7b65e;--warn-soft:#3a2f18;--bad:#ef9a9a;--bad-soft:#3d2222;
--r-live:#5b4a2c;--r-kitchen:#6a4a2a;--r-sleep:#2f4659;--r-circ:#3d3a31;--r-wet:#28504c;--r-store:#3a3a3a;--facade:#7fb0d6;--entry:#f08a6e}}
:root[data-theme="dark"]{--bg:#151918;--panel:#1d2321;--panel-2:#262d2a;--ink:#e8ece9;--ink-2:#bcc5c1;--ink-3:#8b9591;--line:#36403c;--accent:#7fb3b8;--ok:#8fd19c;--ok-soft:#1f3324;--warn:#e7b65e;--warn-soft:#3a2f18;--bad:#ef9a9a;--bad-soft:#3d2222;
--r-live:#5b4a2c;--r-kitchen:#6a4a2a;--r-sleep:#2f4659;--r-circ:#3d3a31;--r-wet:#28504c;--r-store:#3a3a3a;--facade:#7fb0d6;--entry:#f08a6e}
*{box-sizing:border-box}body{margin:0;background:var(--bg);color:var(--ink);font:15px/1.5 system-ui,-apple-system,"Segoe UI",sans-serif}
main{max-width:1180px;margin:0 auto;padding:24px 16px 64px}h1{font-size:26px;margin:0 0 4px}h2{font-size:19px;margin:36px 0 10px}h3{font-size:17px;margin:0}h4{font-size:14px;margin:14px 0 6px;color:var(--ink-2);text-transform:uppercase;letter-spacing:.04em}
.lead{color:var(--ink-2);margin:4px 0 0}.muted{color:var(--ink-3)}.small{font-size:13px}code{font:12.5px ui-monospace,SFMono-Regular,Menlo,monospace}
.box{background:var(--panel);border:1px solid var(--line);border-radius:10px;padding:14px 16px;margin:12px 0}
table{border-collapse:collapse;width:100%;font-size:13.5px}th,td{text-align:left;padding:5px 8px;border-bottom:1px solid var(--line);vertical-align:top}th{color:var(--ink-2);font-weight:600}td.num,th.num{text-align:right;font-variant-numeric:tabular-nums}
.tablewrap{overflow-x:auto}.card{background:var(--panel);border:1px solid var(--line);border-radius:12px;padding:16px 18px;margin:18px 0}
.cols{display:grid;grid-template-columns:minmax(0,1.3fr) minmax(0,1fr);gap:18px}@media (max-width:820px){.cols{grid-template-columns:1fr}}
.facts{display:grid;grid-template-columns:max-content 1fr;gap:3px 12px;margin:12px 0;font-size:13.5px}.facts dt{color:var(--ink-3)}.facts dd{margin:0}
.figs{display:grid;grid-template-columns:repeat(auto-fit,minmax(300px,1fr));gap:16px}figure{margin:0}figcaption{font-size:13px;color:var(--ink-2);margin-top:6px}
svg.plan{width:100%;height:auto;max-height:420px;background:var(--panel-2);border-radius:8px}svg.graph{width:100%;height:auto;max-height:260px}
.schematic-fig{max-width:460px}.rooms{margin-top:6px}td code,th code{white-space:nowrap}.grammar .kid{white-space:nowrap}.rec{display:inline-block;padding:1px 9px;border-radius:999px;font-size:12px;font-weight:700;vertical-align:middle}
.rec-ok{background:var(--ok-soft);color:var(--ok)}.rec-warn{background:var(--warn-soft);color:var(--warn)}.rec-bad{background:var(--bad-soft);color:var(--bad)}
.tag{display:inline-block;padding:1px 8px;border-radius:999px;font-size:12px;border:1px dashed var(--ink-3);color:var(--ink-2);vertical-align:middle}
.recbox{border-radius:10px;padding:10px 14px}.recbox ul{margin:4px 0 8px;padding-left:18px;font-size:13.5px}.recbox h4{margin-top:4px;text-transform:none;letter-spacing:0;font-size:15px}
details summary{cursor:pointer;color:var(--accent);margin-top:10px}ol.steps li{margin:3px 0}
</style></head>
<body><main>
<h1>Prüfbogen Datenmuster</h1>
<p class="lead">Fachliche Durchsicht der Muster-Kandidaten aus dem Muster-Mining (AP-7) vor der Freigabe in die Standardbibliothek (RFC 012, datensaetze-integration §1.2.2 Stufe 3). Alle ${cands.length} Kandidaten sind <b>ungeprüft</b>; ohne Freigabe sind sie nur über die Option „Datenmuster (ungeprüft, Vorschau)“ nutzbar (Standard: aus).</p>
${SYNTH_DIR ? '<div class="box"><b>Testansicht mit synthetischen Kandidaten.</b> Die Kandidaten auf dieser Seite sind umbenannte Handmuster (keine Datensatz-Ableitung) und dienen nur der Prüfung der Zeichnungen und Prüfregeln des Bogens. Nicht freigeben.</div>' : ''}
${cands.length === 0 ? '<div class="box"><b>Kein Kandidat zur Prüfung.</b> Seit mining_version 4 (Phase C, Fixer-Runde 2) zählen Geschosswiederholungen und gespiegelte Zwillinge einer Wohnung mit Toleranz (Fläche ±1,0 m², Rechtecke ±1 Raster) nur einmal. Der bisherige Kandidat <code>MN-2Zi-ECK-Acb032e</code> erreichte n = 10 nur, weil dieselben Wohnungen in mehreren Geschossen mit leicht anderer Nettofläche als verschiedene Wohnungen zählten; nach der Zusammenführung bleiben 6–7 verschiedene Wohnungen, der größte Site-Anteil läge über 40 %. Er erfüllt P1 nicht und wird nicht mehr ausgeliefert. Es gibt nichts freizugeben.</div>' : ''}

<div class="box"><b>Kurzfassung.</b> Empfehlung des Prüfbogens: <span class="rec rec-ok">empfehlen ${recCount.empfehlen}</span> <span class="rec rec-warn">prüfen ${recCount['prüfen']}</span> <span class="rec rec-bad">ablehnen ${recCount.ablehnen}</span>. ${(() => { const zs = new Set(cands.map((c) => c.pattern.contract.template)); const miss = (['1Zi', '2Zi', '3Zi', '4Zi', '5Zi'] as UnitTypeKey[]).filter((z) => !zs.has(z)).map((z) => z.replace('Zi', '')); return miss.length ? `Keine Kandidaten für ${miss.join(', ').replace(/, (\d)$/, ' und $1')} Zimmer.` : ''; })()} Bibliothek heute: ${HAND_LIBRARY.length} Handmuster, ${DATA_PATTERNS.accepted.length} freigegebene Datenmuster. Die Empfehlung ist eine Rechenhilfe; entscheiden muss eine Architektin oder ein Architekt des Büros (rund 15 Minuten je Kandidat).</div>

<h2>So wird entschieden</h2>
<ol class="steps">
<li>Je Kandidat die Karte unten lesen: Grundrisse auf typischen Feldern, Zugangsgraph, Ableitbarkeit, Kennzahlen, Empfehlung.</li>
<li>In <code>app/out/muster-review/decisions-template.json</code> je Kandidat <code>decision</code> setzen: <code>freigegeben</code>, <code>abgelehnt</code> oder <code>zurueckgestellt</code>; bei Freigabe <code>reviewer</code> (Name/Kürzel) und <code>date</code> (JJJJ-MM-TT) eintragen, in <code>note</code> Gründe und Auflagen. <code>contentHash</code> nicht ändern: Er bindet die Entscheidung an den hier geprüften Inhalt.</li>
<li>Die Datei als <code>research/patterns-accepted.json</code> speichern und im App-Ordner <code>node scripts/copy-data.mjs</code> ausführen. Das Lizenz-Gate prüft Kopf, Felder, Prüfer/in und Datum, dass jede Id ein Kandidat ist und dass der Inhalts-Hash noch zum Kandidaten passt (ein neu geminter Kandidat mit gleicher Id muss neu geprüft werden); Fehler brechen ab.</li>
<li><code>npm test</code>: Freigegebene Muster müssen auf dem Prüfstand ableitbar sein. Danach ändern sich <code>LIBRARY_VERSION</code> und die Golden-Hashes (Integrator: <code>npm run golden:update</code> nach Durchsicht).</li>
</ol>

<h2>Übersicht</h2>
<div class="tablewrap"><table><thead><tr><th>Kandidat</th><th>Zi</th><th>Slot-Art</th><th class="num">Belege / Sites</th><th>Stufe</th><th>Vertrag</th><th class="num">ableitbar / anwendbar</th><th class="num">Golden-Nutzung</th><th>Empfehlung</th></tr></thead><tbody>${summary.join('')}</tbody></table></div>

<h2>Kandidaten</h2>
${cards.join('\n')}

<h2>Coverage je Template-Instanz</h2>
<p class="small">Zertifizierte Zugangsgraph-Instanzen (Profil SN, standard) und womit sie realisiert werden können. „Nur GENERIC“ heißt: nur über die GENERIC-Grammatik oder die Zonen-Suche.</p>
<div class="tablewrap"><table><thead><tr><th>Zi</th><th class="num">Instanzen</th><th class="num">Handmuster</th><th class="num">davon auch Datenmuster</th><th class="num">nur Datenmuster</th><th class="num">nur GENERIC</th></tr></thead><tbody>${covRows}</tbody></table></div>

<h2>Golden-Platten mit Vorschau</h2>
<p class="small">G1–G5 je Land einmal ohne und einmal mit „Datenmuster (ungeprüft, Vorschau)“; Anzahl Varianten, Fallback-Anteil der Wohnungen in den gewählten Varianten und Wohnungen aus Datenmustern.</p>
<div class="tablewrap"><table><thead><tr><th>Platte</th><th>Land</th><th class="num">Varianten aus</th><th class="num">Varianten an</th><th class="num">Fallback aus</th><th class="num">Fallback an</th><th class="num">Wohnungen aus Datenmustern</th></tr></thead><tbody>${goldenTbl}</tbody></table></div>

<h2>Prüfstand</h2>
<p class="small">Feste Testmatrix je Zimmerzahl und Slot-Art: Breiten je Zi (1 Zi 3,75–6,25 m … 5 Zi 10,5–14 m), Tiefen 6,5 / 7,5 / 8,5 / 10 / 11,5 / 13 m; Schacht 500 × 1250 am Eingang oder Paarschacht 250 × 1250 an der Trennwand; L-Felder mit Kerbe am Kern (1,375 × 5,0 m wie G1 bzw. 2,5 × 3,5 m). Ein Kandidat läuft allein durch den regulären Musterpfad (Anwendungsbedingung, Expansion, Maßlösung, Kontakt-Reparatur): abgeleitet heißt ohne harten B2-Verstoß, mit erfüllten Tür- und Schachtkontakten und mit bestandener Qualitätsprüfung auf der Raumgeometrie: Bad am Schacht des Feldes (ab 4 Zi Bad oder WC), eine eigene Küche ohne Fensterfront (0,885 m + Pfeiler) liegt am Schacht, jede Mindestfläche gilt für den ganzen Raum (BAD 3,8 m²). „Anwendbar“ zählt die Felder, die Slot-Art, Typologie und Anwendungsbedingung zulassen. Die Schwelle 30 % aus §1.2.2 erreichen auch die Handmuster nicht (Median je Zi ≤ ${pct(Math.max(...(['1Zi', '2Zi', '3Zi', '4Zi', '5Zi'] as UnitTypeKey[]).map(handMedian)))}); verlangt wird daher Ableitbarkeit in mindestens einem Feld, der Anteil dient dem Vergleich.</p>

<h2>Quellen und Leitplanken</h2>
<div class="box small"><p><b>Attribution (CC BY 4.0).</b> ${esc(DATA_PATTERNS.attribution_de ?? '')}</p>
<p><b>Leitplanken.</b> Ausgeliefert werden nur verdichtete parametrische Grammatiken aus Clustern mit ≥ 10 verschiedenen Wohnungen aus ≥ 3 Sites (P1; Geschosswiederholungen und gespiegelte Zwillinge eines Sites zählen mit Toleranz einmal, kein Site über 40 %, der Türvertrag aus ≥ 10 gebundenen Wohnungen aus ≥ 3 Sites), keine Koordinaten oder Ids einzelner Pläne; zur Laufzeit gibt es keinen Abgleich gegen gespeicherte Pläne (P2). Die Grundrisse auf dieser Seite sind Ableitungen des BKG-H-Generators auf synthetischen Feldern, keine Quellpläne. Nur CC-BY-Quellen (3C-SD, Swiss Dwellings v3), nie MSD. FTO-Vorbehalt: architektur-generator §8.3 F1/F7.</p>
<p class="muted">Bibliotheksversion ${esc(LIBRARY_VERSION)} · Standardbibliothek ${LIBRARY.length} Muster, mit Vorschau ${LIBRARY_PREVIEW.length}.</p></div>
</main></body></html>
`;

    const template = {
      schema: 'bkgh-patterns-accepted/1',
      source: 'own',
      licence: 'proprietary-own',
      shippable: true,
      tdmIntermediate: false,
      note_de: 'Vorlage aus dem Prüfbogen app/out/muster-review/index.html. Je Kandidat decision auf freigegeben | abgelehnt | zurueckgestellt setzen; Freigabe nur mit reviewer und date (JJJJ-MM-TT); contentHash nicht ändern (bindet die Entscheidung an den geprüften Inhalt). Als research/patterns-accepted.json speichern, dann im App-Ordner node scripts/copy-data.mjs.',
      decisions,
    };
    mkdirSync(OUT, { recursive: true });
    writeFileSync(`${OUT}index.html`, html);
    writeFileSync(`${OUT}decisions-template.json`, `${JSON.stringify(template, null, 2)}\n`);
    writeFileSync(`${OUT}derivability.json`, `${JSON.stringify({ libraryVersion: LIBRARY_VERSION, profile: 'SN/standard', candidates: derivJson, hand: Object.fromEntries(hand.map((h) => [h.patternId, { unitType: h.unitType, contexts: h.contexts, applicable: h.applicable, derived: h.derived, share: Math.round(h.share * 1000) / 1000 }])) }, null, 2)}\n`);
    writeFileSync(`${OUT}coverage.json`, `${JSON.stringify({ libraryVersion: LIBRARY_VERSION, profile: 'SN/standard', library: 'LIBRARY_PREVIEW', instances: cov }, null, 1)}\n`);
    expect(cards.length).toBe(cands.length);
  }, 1_200_000);
});
