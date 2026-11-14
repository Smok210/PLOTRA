/**
 * Beispielgrundrisse für die Bibliotheksansicht der Web-App (Schritt „Grundrisse“ → Grundrissbibliothek).
 *
 * Läuft nur mit PATTERN_PREVIEWS=1 (`PATTERN_PREVIEWS=1 npx vitest run test/review/pattern-previews.test.ts`) und
 * schreibt src/data/derived/pattern-previews.json: je Grundmuster der Standardbibliothek (ohne Küchenvarianten -kn/-kg)
 * EIN Beispielgrundriss UNSERES Generators – nur Raumrechtecke (Wandachsen, Meter), Kerbe und Schacht, keine
 * Generatorinterna. Zwei Quellen, in dieser Reihenfolge:
 *
 * 1. Synthetische Prüffelder der Testmatrix (derivability.ts, wie der Büro-Prüfbogen muster-review.test.ts): gewählt wird
 *    das erste Feld (nach Nähe zu einer mittleren Feldgröße), dessen Ableitung die Qualitätsprüfung besteht. Auf diesen
 *    Feldern sind nur gut ein Drittel der Grundmuster ableitbar – viele Handmuster brauchen die Kern-/Schacht- und
 *    Eingangslage echter Engine-Abschnitte (vgl. sectionAtlas.test.ts).
 * 2. Echte Abschnitte (nur für Muster ohne Vorschau aus 1.): die Engine (`generateOnParcel`, Paket @plotra/engine aus
 *    dem dist – vorher `npm run build -w packages/engine`) erzeugt typische Gebäude (Riegel, Blockrand, L, U, Punkthaus;
 *    Tiefen 11,5–14 m; Geschosshöhe 3,0 m; drei Wohnungsmixe), jeder Block wird mit blocksOfBuilding/blockToGenInputs
 *    zu Generator-Eingaben und mit pipeline 'v2' geplant. Je Muster gilt die erste Wohnung aus einer konformen Variante
 *    (ohne harte Befunde); nur wenn es keine gibt, eine Wohnung ohne eigenen harten Befund aus einer anderen Variante.
 *    Die Wohnung wird gedreht, bis ihr Wohnraum an der unteren Feldkante liegt (Tagseite unten), und auf ihr Hüllrechteck
 *    bezogen; Flächen des Hüllrechtecks ohne Raum erscheinen als Aussparung (`voids`), angrenzende Schächte als `shafts`.
 *
 * Schalter: PATTERN_PREVIEWS_ENGINE=0 überspringt Quelle 2; PATTERN_PREVIEWS_SYNTH=0 übernimmt Quelle 1 aus der
 * vorhandenen Datei (gleicher Bibliotheksstand) statt sie neu zu rechnen; PATTERN_PREVIEWS_BUDGET_S begrenzt die
 * Laufzeit von Quelle 2 (Standard 480 s; danach werden keine weiteren Gebäude begonnen).
 * Nach jeder Änderung an der Musterbibliothek (HAND_LIBRARY_VERSION) neu erzeugen; die Bibliotheksansicht zeigt den
 * Stand der Datei und meldet veraltete Vorschauen.
 */
import { describe, expect, it } from 'vitest';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { generateOnParcel } from '@plotra/engine';
import type { BoundaryLabel, FloorPlan, GenInput, Rect, SlotContext, Unit, UnitDerivation, UnitPattern, UnitTypeKey, Variant } from '@/model';
import { certifyLibrary } from '@/graph';
import { activeLibrary, HAND_LIBRARY_VERSION } from '@/gen/unit';
import { benchContext, benchMatrix, benchVariantsOf, derivationQuality, derivePatternOnly, forPattern, BENCH_VARIANT_LABEL_DE } from '@/gen/unit/library/derivability';
import { defaultProjectOptions } from '@/core';
import { blocksOfBuilding, blockToGenInputs, generate, initData, newCaches, resetDeriveMemo } from '@/host';
import { prepare } from '@/gen/pipeline';
import { buildSlotContexts, canonicalizeContext, partitionFromFields, planShafts } from '@/gen/floor';
import { profileView } from '@/rules';
import { makeProfileView, makeRulesJson } from '../fixtures/builders';

const RUN = process.env.PATTERN_PREVIEWS === '1';
const RUN_ENGINE = process.env.PATTERN_PREVIEWS_ENGINE !== '0';
const RUN_SYNTH = process.env.PATTERN_PREVIEWS_SYNTH !== '0';
const ENGINE_BUDGET_MS = Number(process.env.PATTERN_PREVIEWS_BUDGET_S ?? '480') * 1000;
const OUT = fileURLToPath(new URL('../../src/data/derived/pattern-previews.json', import.meta.url));

/** mittlere Feldgröße je Zimmerzahl (m) – Startpunkt der Suche nach einem typischen Feld */
const TYPICAL: Record<UnitTypeKey, [number, number]> = { '1Zi': [5, 8.5], '2Zi': [7.5, 10], '3Zi': [9, 11.5], '4Zi': [10.5, 11.5], '5Zi': [12, 11.5] };
const MAX_TRIES = 40;

type R4 = [number, number, number, number];
interface Preview {
  field: { w: number; d: number; variant: string; label_de: string };
  rooms: { type: string; rects: R4[] }[];
  voids: R4[];
  shafts: R4[];
}

const m = (mm: number) => Math.round(mm) / 1000;
const rectM = (r: Rect) => [m(r.x0), m(r.y0), m(r.x1), m(r.y1)] as R4;
const KITCHEN = /-k[ng]$/;
const isKitchenVariant = (p: UnitPattern) => KITCHEN.test(p.id);

// ── Quelle 1: synthetische Prüffelder ──────────────────────────────────────────────────────────────────────────────

type Cert = ReturnType<typeof certifyLibrary>;
type PView = ReturnType<typeof makeProfileView>;

function syntheticPreviews(lib: readonly UnitPattern[], cert: Cert, P: PView): Record<string, Preview> {
  const previews: Record<string, Preview> = {};
  for (const p of lib.filter((x) => !isKitchenVariant(x) && !x.mining)) {
    const ut = p.contract.template;
    const [tw, td] = TYPICAL[ut];
    // Felder im Anwendungsbereich des Musters (`requires`: Breite/Tiefe) zuerst, dann die Testmatrix
    const num = (re: RegExp) => { const x = p.requires.match(re); return x ? Number(x[1]) : null; };
    const wLo = num(/ctx\.width >= ([\d.]+)/) ?? tw - 1, wHi = num(/ctx\.width <= ([\d.]+)/) ?? tw + 1;
    const dLo = num(/ctx\.depth >= ([\d.]+)/) ?? td - 1, dHi = num(/ctx\.depth <= ([\d.]+)/) ?? td + 1;
    const inRange = benchVariantsOf(p).flatMap((v) =>
      [0.5, 0.25, 0.75].flatMap((f) =>
        (['schacht', 'paar'] as const).flatMap((sh) =>
          (v.startsWith('L-') ? (['breit', 'schmal'] as const) : [null]).map((n) => benchContext(ut, v, sh, wLo + (wHi - wLo) * f, dLo + (dHi - dLo) * f, n)),
        ),
      ),
    ).filter((c): c is NonNullable<typeof c> => !!c);
    const ctxs = [...inRange, ...benchVariantsOf(p).flatMap((v) => benchMatrix(ut, v)).sort((a, b) => Math.abs(a.W / 1000 - tw) + Math.abs(a.D / 1000 - td) - (Math.abs(b.W / 1000 - tw) + Math.abs(b.D / 1000 - td)) || (a.id < b.id ? -1 : 1))];
    let tries = 0;
    for (const bc of ctxs) {
      if (tries >= MAX_TRIES) break;
      const ctx = forPattern(bc, p);
      const r = derivePatternOnly(ctx, p, cert, P);
      if (!r.applicable) continue;
      tries++;
      const d = r.derivations.find((x) => derivationQuality(x, ctx, P).ok);
      if (!d) continue;
      previews[p.id] = previewOfDerivation(ctx, d, bc.variant, BENCH_VARIANT_LABEL_DE[bc.variant]);
      break;
    }
  }
  return previews;
}

/** Ableitung in einem (kanonischen) Feld → Vorschau, feldlokal (Ursprung = linke untere Ecke des Feldes) */
function previewOfDerivation(ctx: SlotContext, d: UnitDerivation, variant: string, label_de: string): Preview {
  const ox = ctx.box.x0, oy = ctx.box.y0;
  const loc = (r: Rect) => rectM({ x0: r.x0 - ox, y0: r.y0 - oy, x1: r.x1 - ox, y1: r.y1 - oy });
  return {
    field: { w: m(ctx.box.x1 - ctx.box.x0), d: m(ctx.box.y1 - ctx.box.y0), variant, label_de },
    rooms: d.rooms.map((rm) => ({ type: rm.type, rects: rm.rects.map(loc) })),
    voids: ctx.voids.map(loc),
    shafts: ctx.labels.filter((l: BoundaryLabel) => l.kind === 'SHAFT' && l.rect).map((l) => loc(l.rect!)),
  };
}

// ── Quelle 2: echte Engine-Abschnitte ──────────────────────────────────────────────────────────────────────────────

type Pt = { x: number; y: number };
const rectPoly = (w: number, h: number): Pt[] => [{ x: -w / 2, y: -h / 2 }, { x: w / 2, y: -h / 2 }, { x: w / 2, y: h / 2 }, { x: -w / 2, y: h / 2 }];
/** L-Zone (rechtwinklig): Schenkel A (x) und B (y), Armdicke T, zentriert */
const lPoly = (A: number, B: number, T: number): Pt[] => [{ x: 0, y: 0 }, { x: A, y: 0 }, { x: A, y: T }, { x: T, y: T }, { x: T, y: B }, { x: 0, y: B }].map((p) => ({ x: p.x - A / 2, y: p.y - B / 2 }));
/** U-Zone: Außenmaß W × D, Armdicke T (Öffnung nach +y), zentriert */
const uPoly = (W: number, D: number, T: number): Pt[] => [{ x: 0, y: 0 }, { x: W, y: 0 }, { x: W, y: D }, { x: W - T, y: D }, { x: W - T, y: T }, { x: T, y: T }, { x: T, y: D }, { x: 0, y: D }].map((p) => ({ x: p.x - W / 2, y: p.y - D / 2 }));
const makeZone = (polygon: Pt[]) => ({
  id: 'zone-preview-1',
  type: 'zone',
  footprint: { type: 'polygon', polygon },
  transformation: { position: { x: 0, y: 0 }, rotation: 0 },
  properties: { isLocked: true, isVisible: true, type: 'generative-zone', name: 'Generative zone 1' },
});
const dist = (s: number, b1: number, b2: number, b3: number, b4: number) => ({
  targetDistribution: [{ name: 'Studio', percentage: s }, { name: '1-bed', percentage: b1 }, { name: '2-bed', percentage: b2 }, { name: '3-bed', percentage: b3 }, { name: '4-bed', percentage: b4 }],
});
/** Wohnungsmixe der Engine: Standard (2–4 Zi), klein (1–3 Zi), groß (2–5 Zi), Familie (3–5 Zi) */
const MIXES: [string, ReturnType<typeof dist>][] = [
  ['Mix Standard', dist(0, 40, 40, 20, 0)],
  ['Mix klein', dist(30, 40, 30, 0, 0)],
  ['Mix groß', dist(0, 10, 30, 40, 20)],
  ['Mix Familie', dist(0, 0, 20, 50, 30)],
];
interface EngineCase { label_de: string; polygon: Pt[]; inputs: Record<string, unknown> }
const fmt = (x: number) => String(x).replace('.', ',');
/** Gebäudeliste, gemischt nach Form, Tiefe und Mix (früh möglichst verschiedene Abschnitte, Laufzeitgrenze s. o.) */
function engineCases(): EngineCase[] {
  const shapes: [string, (d: number) => { polygon: Pt[]; inputs: Record<string, unknown> }][] = [
    ['Riegel 80 × 30 m', (d) => ({ polygon: rectPoly(80, 30), inputs: { slabBuildings: true, slabDepth: d } })],
    ['Blockrand 70 × 70 m', (d) => ({ polygon: rectPoly(70, 70), inputs: { oShapedBuildings: true, oDepth: d } })],
    ['L-Zone 40/25 m', (d) => ({ polygon: lPoly(40, 25, 20), inputs: { lShapedBuildings: true, lDepth: d } })],
    ['U-Zone 70 × 50 m', (d) => ({ polygon: uPoly(70, 50, 20), inputs: { uShapedBuildings: true, uDepth: d } })],
    ['Riegel 55 × 25 m', (d) => ({ polygon: rectPoly(55, 25), inputs: { slabBuildings: true, slabDepth: d } })],
    ['Blockrand 90 × 60 m', (d) => ({ polygon: rectPoly(90, 60), inputs: { oShapedBuildings: true, oDepth: d } })],
    ['L-Zone 60/30 m', (d) => ({ polygon: lPoly(60, 30, 20), inputs: { lShapedBuildings: true, lDepth: d } })],
    ['Punkthäuser 50 × 50 m (16 m)', () => ({ polygon: rectPoly(50, 50), inputs: { pointHouseBuildings: true, pointHouseVariant: 'pointHouse16m' } })],
    ['Punkthäuser 50 × 50 m (18 m)', () => ({ polygon: rectPoly(50, 50), inputs: { pointHouseBuildings: true, pointHouseVariant: 'pointHouse18m' } })],
  ];
  const depths = [12.5, 11.5, 14, 13.5, 12, 13];
  const out: EngineCase[] = [];
  for (let di = 0; di < depths.length; di++) {
    for (let mi = 0; mi < MIXES.length; mi++) {
      const mix = MIXES[(mi + di) % MIXES.length]!;
      for (const [name, mk] of shapes) {
        const point = name.startsWith('Punkt');
        if (point && di > 0) continue; // Punkthaus: Tiefe aus der Variante, nur einmal je Mix
        const { polygon, inputs } = mk(depths[di]!);
        out.push({ label_de: `${name}${point ? '' : `, Tiefe ${fmt(depths[di]!)} m`}, ${mix[0]}`, polygon, inputs: { ...inputs, floorHeight: 3, targetUnitDistribution: mix[1] } });
      }
    }
  }
  return out;
}

const LIVING = new Set(['WOHNEN', 'WOHNKUECHE', 'ESSEN']);
const overlapArea = (a: Rect, b: Rect) => Math.max(0, Math.min(a.x1, b.x1) - Math.max(a.x0, b.x0)) * Math.max(0, Math.min(a.y1, b.y1) - Math.max(a.y0, b.y0));

/**
 * Wohnung → Vorschau: drehen, bis die Wohnräume an der unteren Kante des Hüllrechtecks liegen, auf das Hüllrechteck
 * beziehen; nicht von Räumen bedeckte Flächen des Hüllrechtecks als Aussparungen, Schächte darin als Schächte.
 */
function previewOfUnit(u: Unit, floor: FloorPlan, label_de: string): Preview {
  const pts = u.polygon.outer;
  const bb = { x0: Math.min(...pts.map((p) => p.x)), y0: Math.min(...pts.map((p) => p.y)), x1: Math.max(...pts.map((p) => p.x)), y1: Math.max(...pts.map((p) => p.y)) };
  for (const r of u.rooms.flatMap((x) => x.axisRects)) {
    bb.x0 = Math.min(bb.x0, r.x0); bb.y0 = Math.min(bb.y0, r.y0); bb.x1 = Math.max(bb.x1, r.x1); bb.y1 = Math.max(bb.y1, r.y1);
  }
  // Kantenlänge der Wohnräume am Hüllrechteck je Seite (unten, oben, links, rechts)
  const TOL = 5;
  const touch: R4 = [0, 0, 0, 0];
  for (const r of u.rooms.filter((x) => LIVING.has(x.type)).flatMap((x) => x.axisRects)) {
    if (Math.abs(r.y0 - bb.y0) <= TOL) touch[0] += r.x1 - r.x0;
    if (Math.abs(r.y1 - bb.y1) <= TOL) touch[1] += r.x1 - r.x0;
    if (Math.abs(r.x0 - bb.x0) <= TOL) touch[2] += r.y1 - r.y0;
    if (Math.abs(r.x1 - bb.x1) <= TOL) touch[3] += r.y1 - r.y0;
  }
  // maßgeblich sind die Fenster der Wohnräume (Fassade, nicht Trennwand); ohne solche alle Fenster, sonst die Kanten
  const livingIds = new Set(u.rooms.filter((x) => LIVING.has(x.type)).map((x) => x.id));
  const win: R4 = [0, 0, 0, 0];
  for (const w of u.windows.filter((x) => livingIds.has(x.roomId)).concat(u.windows.some((x) => livingIds.has(x.roomId)) ? [] : u.windows)) {
    const dd = [w.center.y - bb.y0, bb.y1 - w.center.y, w.center.x - bb.x0, bb.x1 - w.center.x].map(Math.abs);
    win[dd.indexOf(Math.min(...dd)) as 0 | 1 | 2 | 3] += w.roughWidth;
  }
  const score = win.some((x) => x > 0) ? win : touch;
  const side = score.indexOf(Math.max(...score));
  // Drehung um das Hüllrechteck: Ergebnis wieder mit Ursprung (0,0); unten bleibt, oben 180°, links +90°, rechts −90°
  const W = bb.x1 - bb.x0, D = bb.y1 - bb.y0;
  const tp = (x: number, y: number): [number, number] => {
    const lx = x - bb.x0, ly = y - bb.y0;
    if (side === 1) return [W - lx, D - ly];
    if (side === 2) return [D - ly, lx];
    if (side === 3) return [ly, W - lx];
    return [lx, ly];
  };
  const tr = (r: Rect): Rect => {
    const [ax, ay] = tp(r.x0, r.y0), [bx, by] = tp(r.x1, r.y1);
    return { x0: Math.min(ax, bx), y0: Math.min(ay, by), x1: Math.max(ax, bx), y1: Math.max(ay, by) };
  };
  const fw = side >= 2 ? D : W, fd = side >= 2 ? W : D;
  const roomRects = u.rooms.flatMap((x) => x.axisRects.map(tr));
  // Aussparungen: Rasterzellen aus allen Raumkanten, die kein Raum bedeckt (zeilenweise zusammengefasst)
  const xs = [...new Set([0, fw, ...roomRects.flatMap((r) => [r.x0, r.x1])])].filter((x) => x >= 0 && x <= fw).sort((a, b) => a - b);
  const ys = [...new Set([0, fd, ...roomRects.flatMap((r) => [r.y0, r.y1])])].filter((y) => y >= 0 && y <= fd).sort((a, b) => a - b);
  const voids: Rect[] = [];
  for (let j = 0; j + 1 < ys.length; j++) {
    let run: Rect | null = null;
    for (let i = 0; i + 1 < xs.length; i++) {
      const c = { x0: xs[i]!, y0: ys[j]!, x1: xs[i + 1]!, y1: ys[j + 1]! };
      const free = c.x1 - c.x0 >= 50 && c.y1 - c.y0 >= 50 && !roomRects.some((r) => overlapArea(r, c) > 0);
      if (free && run && run.x1 === c.x0) run.x1 = c.x1;
      else if (free) voids.push((run = { ...c }));
      else run = null;
    }
  }
  const field: Rect = { x0: 0, y0: 0, x1: fw, y1: fd };
  const shafts = floor.shafts
    .map((s) => tr(s.rect))
    .map((s) => ({ x0: Math.max(0, s.x0), y0: Math.max(0, s.y0), x1: Math.min(fw, s.x1), y1: Math.min(fd, s.y1) }))
    .filter((s) => s.x1 - s.x0 > 50 && s.y1 - s.y0 > 50 && overlapArea(s, field) > 0 && !roomRects.some((r) => overlapArea(r, s) > 0));
  return {
    field: { w: m(fw), d: m(fd), variant: 'engine', label_de },
    rooms: u.rooms.map((rm) => ({ type: rm.type, rects: rm.axisRects.map((r) => rectM(tr(r))) })),
    voids: voids.map(rectM),
    shafts: shafts.map(rectM),
  };
}

/**
 * Vorschau so drehen, dass die Wohnräume an der unteren Feldkante liegen (Tagseite unten, wie die Prüffelder); maßgeblich
 * ist die Kantenlänge der Wohnräume je Feldseite. Für Feldableitungen (kanonischer Rahmen, ohne Fenster).
 */
function dayBelow(p: Preview): Preview {
  const W = p.field.w, D = p.field.d, T = 0.005;
  const touch: R4 = [0, 0, 0, 0];
  for (const [x0, y0, x1, y1] of p.rooms.filter((r) => LIVING.has(r.type)).flatMap((r) => r.rects)) {
    if (Math.abs(y0) <= T) touch[0] += x1 - x0;
    if (Math.abs(y1 - D) <= T) touch[1] += x1 - x0;
    if (Math.abs(x0) <= T) touch[2] += y1 - y0;
    if (Math.abs(x1 - W) <= T) touch[3] += y1 - y0;
  }
  const side = touch.indexOf(Math.max(...touch));
  if (side === 0) return p;
  const r3 = (v: number) => Math.round(v * 1000) / 1000;
  const tp = (x: number, y: number): [number, number] => (side === 1 ? [W - x, D - y] : side === 2 ? [D - y, x] : [y, W - x]);
  const tr = ([x0, y0, x1, y1]: R4): R4 => {
    const [ax, ay] = tp(x0, y0), [bx, by] = tp(x1, y1);
    return [r3(Math.min(ax, bx)), r3(Math.min(ay, by)), r3(Math.max(ax, bx)), r3(Math.max(ay, by))];
  };
  return {
    field: { ...p.field, w: side >= 2 ? D : W, d: side >= 2 ? W : D },
    rooms: p.rooms.map((r) => ({ type: r.type, rects: r.rects.map(tr) })),
    voids: p.voids.map(tr),
    shafts: p.shafts.map(tr),
  };
}

interface EngineStats {
  buildings: number; parts: number; partsSkipped: number; errors: string[]; ms: number;
  /** Muster-ID → Zahl der Wohnungen, in denen der Generator sie gewählt hat */
  seen: Map<string, number>;
  /** Muster, die in mindestens einem echten Feld anwendbar waren (Wohnungstyp, Typologie, Feldart, `requires`) */
  applicable: Set<string>;
  fromNonConform: string[];
  fromField: string[];
}

/** Slot-Kontexte (kanonisch) eines Abschnitts mit Teilung: Felder der Teilung als Slots, wie pipeline 'v2' */
function realContexts(input: GenInput): SlotContext[] {
  const div = input.anchoredDivision;
  if (!div) return [];
  const prep = prepare(input, initData(), 1);
  const Pr = profileView(prep.profile);
  for (const sk of prep.skeletons) {
    const part = partitionFromFields(sk, prep.plate, Pr, input.mix, div).partitions[0];
    if (!part) continue;
    const sp = planShafts(part, sk, prep.plate, Pr);
    return buildSlotContexts(part, sk, sp, prep.plate, Pr.track('slotContext'), input.seed).map(canonicalizeContext);
  }
  return [];
}

/**
 * Quelle 2. Rangfolge je Muster: (a) vom Generator gewählte Wohnung einer konformen Variante, (b) gewählte Wohnung ohne
 * eigenen harten Befund aus einer nicht konformen Variante, (c) Ableitung NUR dieses Musters in einem Feld eines echten
 * Abschnitts (Kern-, Schacht- und Eingangslage echt), die die Qualitätsprüfung besteht – der Generator hat dort ein
 * anderes Muster gewählt.
 */
function enginePreviews(wanted: Set<string>, lib: readonly UnitPattern[], cert: Cert, P: PView): { previews: Record<string, Preview>; stats: EngineStats } {
  const t0 = performance.now();
  const best: Record<string, Preview> = {};
  const fallback: Record<string, Preview> = {};
  const fieldDer: Record<string, Preview> = {};
  const stats: EngineStats = { buildings: 0, parts: 0, partsSkipped: 0, errors: [], ms: 0, seen: new Map(), applicable: new Set(), fromNonConform: [], fromField: [] };
  const seenInputs = new Set<string>();
  const tried = new Set<string>();
  const missing = () => [...wanted].filter((id) => !best[id]);
  for (const c of engineCases()) {
    if (performance.now() - t0 > ENGINE_BUDGET_MS || missing().length === 0) break;
    let result;
    try {
      result = generateOnParcel({ generativeZone: makeZone(c.polygon), inputs: c.inputs, plotraObjects: [], seed: 1 } as Parameters<typeof generateOnParcel>[0]);
    } catch (e) {
      stats.errors.push(`${c.label_de}: Engine ${String(e).slice(0, 120)}`);
      continue;
    }
    const buildings = result.plotraObjects.filter((o: { type: string }) => o.type === 'building');
    stats.buildings += buildings.length;
    let partsHere = 0;
    for (const b of buildings) {
      for (const block of blocksOfBuilding(b as Parameters<typeof blocksOfBuilding>[0])) {
        const g = blockToGenInputs(block, { state: 'SN', effort: 'normal', pipeline: 'v2' });
        if (g.ok === false) { stats.partsSkipped++; continue; }
        for (const part of g.parts) {
          // gleiche Abschnitte (z. B. die vier Seiten eines Blockrands) nur einmal rechnen
          // (Schlüssel lageunabhängig: Kantenlängen des Umrisses, Feldtypen, Kerne, Tiefe)
          const o = part.outlineM;
          const key = JSON.stringify({ e: o.map((p, i) => Math.round(Math.hypot(o[(i + 1) % o.length]!.x - p.x, o[(i + 1) % o.length]!.y - p.y) * 10)), f: part.input.anchoredDivision?.fields.map((f) => f.unitType), c: part.input.fixedCores?.length ?? 0, d: block.width });
          if (seenInputs.has(key) || partsHere >= 8) { stats.partsSkipped++; continue; }
          seenInputs.add(key);
          partsHere++;
          stats.parts++;
          let variants: Variant[];
          try {
            resetDeriveMemo();
            variants = generate({ ...part.input, pipeline: 'v2' }, { caches: newCaches() }).variants;
          } catch (e) {
            stats.errors.push(`${c.label_de}: Generator ${String(e).slice(0, 120)}`);
            continue;
          }
          // (a)/(b): vom Generator gewählte Wohnungen
          for (const v of variants) {
            const conform = v.report.hard.length === 0;
            const hardIds = new Set(v.report.hard.flatMap((f) => f.elementIds));
            const globalHard = v.report.hard.some((f) => f.scope === 'building' || f.scope === 'floor');
            for (const u of v.floor.units) {
              const base = u.patternId.replace(KITCHEN, '');
              stats.seen.set(base, (stats.seen.get(base) ?? 0) + 1);
              if (!wanted.has(base) || best[base]) continue;
              if (u.synthesizer !== 'pattern' && u.synthesizer !== 'polish') continue;
              if (conform) {
                best[base] = previewOfUnit(u, v.floor, `echter Abschnitt (${c.label_de})`);
                continue;
              }
              const own = [u.id, ...u.rooms.map((r) => r.id), ...u.doors.map((d) => d.id), ...u.walls.map((w) => w.id)];
              if (!fallback[base] && !globalHard && !own.some((id) => hardIds.has(id))) fallback[base] = previewOfUnit(u, v.floor, `echter Abschnitt (${c.label_de})`);
            }
          }
          // (c): fehlende Muster einzeln in den echten Feldern ableiten
          const need = lib.filter((p) => wanted.has(p.id) && !best[p.id] && !fallback[p.id] && !fieldDer[p.id]);
          if (!need.length) continue;
          let ctxs: SlotContext[] = [];
          try {
            ctxs = realContexts(part.input);
          } catch (e) {
            stats.errors.push(`${c.label_de}: Felder ${String(e).slice(0, 120)}`);
          }
          for (const ctx of ctxs) {
            for (const p of need) {
              if (fieldDer[p.id] || !p.unitTypes.includes(ctx.unitType)) continue;
              const mk = `${ctx.cacheKey}|${p.id}`;
              if (tried.has(mk)) continue;
              tried.add(mk);
              const r = derivePatternOnly(ctx, p, cert, P);
              if (!r.applicable) continue;
              stats.applicable.add(p.id);
              const d = r.derivations.find((x) => derivationQuality(x, ctx, P).ok);
              if (d) fieldDer[p.id] = dayBelow(previewOfDerivation(ctx, d, 'engine-feld', `Feld eines echten Abschnitts (${c.label_de})`));
            }
          }
        }
      }
    }
    const nFb = Object.keys(fallback).filter((k) => !best[k]).length;
    const nField = Object.keys(fieldDer).filter((k) => !best[k] && !fallback[k]).length;
    console.log(`[Engine] ${c.label_de}: ${buildings.length} Gebäude, ${partsHere} neue Abschnitte, gewählt ${Object.keys(best).length} (+${nFb} Ersatz, +${nField} Feldableitung), ${Math.round((performance.now() - t0) / 1000)} s`);
  }
  for (const [id, p] of Object.entries(fallback)) if (!best[id]) { best[id] = p; stats.fromNonConform.push(id); }
  for (const [id, p] of Object.entries(fieldDer)) if (!best[id]) { best[id] = p; stats.fromField.push(id); }
  stats.ms = performance.now() - t0;
  return { previews: best, stats };
}

describe.skipIf(!RUN)('Bibliothek: Beispielgrundrisse je Muster', () => {
  it('schreibt pattern-previews.json', () => {
    const lib = activeLibrary(defaultProjectOptions());
    const P = makeProfileView('SN');
    const cert = certifyLibrary(lib, makeRulesJson(), P);
    const ids = lib.filter((x) => !isKitchenVariant(x) && !x.mining).map((x) => x.id);
    let previews: Record<string, Preview> = {};
    if (RUN_SYNTH) previews = syntheticPreviews(lib, cert, P);
    else if (existsSync(OUT)) {
      const old = JSON.parse(readFileSync(OUT, 'utf8')) as { library?: string; previews?: Record<string, Preview> };
      if (old.library === HAND_LIBRARY_VERSION) for (const [id, p] of Object.entries(old.previews ?? {})) if (!p.field.variant.startsWith('engine') && ids.includes(id)) previews[id] = p;
    }
    const nSynth = Object.keys(previews).length;
    console.log(`pattern-previews: ${nSynth} Muster aus synthetischen Prüffeldern`);
    if (RUN_ENGINE) {
      const wanted = new Set(ids.filter((id) => !previews[id]));
      const { previews: eng, stats } = enginePreviews(wanted, lib, cert, P);
      for (const id of ids) if (!previews[id] && eng[id]) previews[id] = eng[id]!;
      const still = [...wanted].filter((id) => !previews[id]);
      console.log(`[Engine] ${Object.keys(eng).length} Muster aus echten Abschnitten (davon ${stats.fromNonConform.length} aus nicht konformen Varianten: ${stats.fromNonConform.join(', ') || '–'}; ${stats.fromField.length} als Feldableitung: ${stats.fromField.join(', ') || '–'}); ${stats.buildings} Gebäude, ${stats.parts} Abschnitte gerechnet, ${stats.partsSkipped} übersprungen, ${Math.round(stats.ms / 1000)} s`);
      if (stats.errors.length) console.log(`[Engine] Fehler:\n  ${stats.errors.join('\n  ')}`);
      console.log(`[Engine] in Abschnitten verwendete Muster: ${[...stats.seen].sort((a, b) => b[1] - a[1]).map(([k, n]) => `${k}×${n}`).join(', ')}`);
      console.log(`[Engine] weiterhin ohne Vorschau (${still.length}): ${still.map((id) => `${id} (${stats.seen.has(id) ? 'gewählt, aber nie konform' : stats.applicable.has(id) ? 'in echten Feldern anwendbar, keine Ableitung besteht die Qualitätsprüfung' : 'in keinem echten Feld anwendbar'})`).join(', ')}`);
    }
    const ordered = Object.fromEntries(ids.filter((id) => previews[id]).map((id) => [id, previews[id]]));
    const missing = ids.filter((id) => !previews[id]);
    console.log(`ohne Beispielgrundriss: ${missing.join(', ')}`);
    const file = { schema: 'plotra-pattern-previews/1', library: HAND_LIBRARY_VERSION, previews: ordered };
    writeFileSync(OUT, JSON.stringify(file) + '\n');
    console.log(`pattern-previews: ${Object.keys(ordered).length} von ${ids.length} Mustern mit Beispielgrundriss → ${OUT}`);
    expect(Object.keys(ordered).length).toBeGreaterThan(0);
  });
});
