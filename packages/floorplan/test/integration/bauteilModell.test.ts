/**
 * Dok. 53, Etappe E2: Konsistenz des Bauteilmodells im DTO (variants[].model) an Mickten-/Leipziger-Fixtures und den
 * Standardfällen des Benchmarks (scripts/bench-buildings.mjs, Pipeline v2: riegel, zeilen, block, schief).
 *
 * Geprüft je Variante: IDs eindeutig und alle Verweise auflösbar; jede Tür sitzt auf ihrer Wand (Modellpunkt = Mitte der
 * ausgelieferten Türöffnung ± 1 mm, ganz innerhalb der Wandlänge), Türbreite DIN 18100 (Freisitztür: Fenstertür n·125 + 10),
 * Türhöhe DIN 18100; Fenster auf ihrer Wand; Möbel (aus Bezugswand, t, offset, rotation, w, d rekonstruiert) liegen im Raum
 * (± 1 cm); Drehung = Wandwinkel + k·90°; Raumfläche aus den Wänden (Wandkörper um `at`) = Nettofläche ± 1 %; Zeichnungs-
 * verweise zeigen auf Bauteile; zweimal erzeugt → gleiches Modell. Dazu die DTO-Größe mit/ohne Modell (Konsole).
 *
 * Bench-Fälle: je Fall höchstens BKG_MODEL_PARTS Teilstücke (Standard 2; 0 = aus).
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { generateOnParcel } from '@plotra/engine';
import {
  blocksOfBuilding, blockToGenInputs, combinePlans, generate, newCaches, placeDTO, resetDeriveMemo, resultToDTO, skewAcceptor, IDENTITY_FRAME, DIN18100_HEIGHTS_MM, DIN18100_WIDTHS_MM, modelToBuilding,
  type BlockFrame, type FloorPlanDTO, type FloorPlanModelDTO, type FloorPlanVariantDTO, type ModelPt, type SkewBend,
} from '@/host';
import { clipUnion, pointInPolygon, polygonArea } from '@/geom';
import type { Polygon, Vec2 } from '@/model';

type Fx = { input: Record<string, unknown>; frame: BlockFrame; skew: SkewBend[] };
const fx = (p: string): Fx => JSON.parse(readFileSync(fileURLToPath(new URL(`../fixtures/${p}`, import.meta.url)), 'utf8'));
const FIXTURES_ALL: Record<string, string> = {
  'mickten-b0-k0': 'mickten/mickten-b0-k0.skew.json',
  'mickten-b0-k1': 'mickten/mickten-b0-k1.skew.json',
  'mickten-b0-k6': 'mickten/mickten-b0-k6.skew.json',
  'mickten-b0-k8': 'mickten/mickten-b0-k8.skew.json',
  'mickten-b1-k2': 'mickten/mickten-b1-k2.skew.json',
  'mickten-b1-k3': 'mickten/mickten-b1-k3.skew.json',
  'leipziger1-b0': 'leipziger1/leipziger1-b0.skew.json',
};
const FIXTURES: Record<string, string> = process.env['BKG_MODEL_ONLY'] ? Object.fromEntries(Object.entries(FIXTURES_ALL).filter(([k]) => process.env['BKG_MODEL_ONLY']!.split(',').includes(k))) : FIXTURES_ALL;

/** ein Teilstück wie der Server: Generator (v2) mit Skew-Filter, DTO im Planrahmen, platziert (mit Knick) */
function planOf(input: Record<string, unknown>, frame: BlockFrame, skew: SkewBend[] | undefined, maxVariants = 2): { raw: FloorPlanDTO; placed: FloorPlanDTO } {
  resetDeriveMemo();
  const accept = skewAcceptor(frame, skew);
  const res = generate({ ...input, pipeline: 'v2' } as never, { caches: newCaches(), ...(accept ? { accept } : {}) } as never);
  const raw = resultToDTO(res, IDENTITY_FRAME, { buildingId: '', blockIndex: 0, attribution: null, maxVariants });
  return { raw, placed: placeDTO<FloorPlanDTO>(raw, frame, skew) };
}

const mm = (p: ModelPt): Vec2 => ({ x: p[0] * 1000, y: p[1] * 1000 });
const OKTA = (w: number): boolean => (Math.round(w * 1000) - 10) % 125 === 0;

/** Raum aus seinen Wänden: Wandkörper (Achse ± Stärke/2, virtuell ± 1 mm) vereinigt, Loch um `at` (mm) */
function roomFromWalls(md: FloorPlanModelDTO, roomId: string): { area: number; poly: Polygon } | null {
  const r = md.rooms.find((x) => x.id === roomId)!;
  const ws = new Map(md.walls.map((w) => [w.id, w]));
  const bodies: Polygon[] = [];
  for (const id of r.wallIds) {
    const w = ws.get(id)!;
    const a = mm(w.a), b = mm(w.b);
    const l = Math.hypot(b.x - a.x, b.y - a.y);
    if (l < 1) continue;
    const h = Math.max(1, (w.thickness * 1000) / 2);
    const n = { x: (-(b.y - a.y) / l) * h, y: ((b.x - a.x) / l) * h };
    bodies.push({ outer: [{ x: a.x + n.x, y: a.y + n.y }, { x: b.x + n.x, y: b.y + n.y }, { x: b.x - n.x, y: b.y - n.y }, { x: a.x - n.x, y: a.y - n.y }] });
  }
  const at = mm(r.at);
  const u = clipUnion(bodies);
  let best: { area: number; ring: Vec2[] } | null = null;
  for (const p of u) for (const h of p.holes ?? []) {
    const hp = { outer: h };
    if (!pointInPolygon(at, hp)) continue;
    const a = polygonArea(hp);
    if (!best || a < best.area) best = { area: a, ring: h };
  }
  if (!best) return null;
  const hole = { outer: best.ring };
  // Wandkörper ganz im Raum (Inseln) abziehen
  let area = best.area;
  for (const p of u) if (p.outer.every((q) => pointInPolygon(q, hole))) area -= polygonArea(p);
  return { area: area / 1e6, poly: hole };
}

/** Rechteck eines Möbels (mm, lokal) aus Bezugswand und Lage */
function furnitureRect(md: FloorPlanModelDTO, f: FloorPlanModelDTO['furniture'][number]): Vec2[] {
  const w = md.walls.find((x) => x.id === f.refWallId)!;
  const a = mm(w.a), b = mm(w.b);
  const l = Math.hypot(b.x - a.x, b.y - a.y);
  const e = { x: (b.x - a.x) / l, y: (b.y - a.y) / l };
  const n = { x: -e.y, y: e.x };
  const B = { x: a.x + e.x * f.t * 1000 + n.x * f.offset * 1000, y: a.y + e.y * f.t * 1000 + n.y * f.offset * 1000 };
  const rad = (f.rotation * Math.PI) / 180;
  const u = { x: Math.cos(rad), y: Math.sin(rad) };
  const v = { x: -u.y, y: u.x };
  const W = f.w * 1000, D = f.d * 1000;
  return [
    { x: B.x - (u.x * W) / 2, y: B.y - (u.y * W) / 2 },
    { x: B.x + (u.x * W) / 2, y: B.y + (u.y * W) / 2 },
    { x: B.x + (u.x * W) / 2 + v.x * D, y: B.y + (u.y * W) / 2 + v.y * D },
    { x: B.x - (u.x * W) / 2 + v.x * D, y: B.y - (u.y * W) / 2 + v.y * D },
  ];
}
const shrink = (pts: Vec2[], d: number): Vec2[] => {
  const c = { x: pts.reduce((s, q) => s + q.x, 0) / pts.length, y: pts.reduce((s, q) => s + q.y, 0) / pts.length };
  return pts.map((q) => {
    const l = Math.hypot(q.x - c.x, q.y - c.y) || 1;
    return { x: q.x - ((q.x - c.x) / l) * d, y: q.y - ((q.y - c.y) / l) * d };
  });
};

export interface ModelStats { walls: number; doors: number; windows: number; furniture: number; balconies: number; rooms: number; roomsDerived: number }

/** Verstöße eines Variantenmodells; `v` im Planrahmen (IDENTITY_FRAME, ohne Knick) */
function checkVariant(name: string, v: FloorPlanVariantDTO, stats: ModelStats): string[] {
  const bad: string[] = [];
  const models = v.model ?? [];
  if (!models.length) return [`${name}: kein Modell`];
  const all = new Set<string>();
  for (const md of models) {
    const ids = [...md.walls, ...md.doors, ...md.windows, ...md.furniture, ...md.balconies, ...md.rooms].map((x) => x.id);
    for (const id of ids) {
      if (all.has(id)) bad.push(`${name}: ID doppelt ${id}`);
      all.add(id);
    }
    const walls = new Map(md.walls.map((w) => [w.id, w]));
    const rooms = new Map(md.rooms.map((r) => [r.id, r]));
    const roomRef = (x: string | null, what: string) => { if (x !== null && !rooms.has(x)) bad.push(`${name}: ${what} verweist auf unbekannten Raum ${x}`); };
    const len = (id: string) => { const w = walls.get(id)!; return Math.hypot(w.b[0] - w.a[0], w.b[1] - w.a[1]); };
    const ang = (id: string) => { const w = walls.get(id)!; return (Math.atan2(w.b[1] - w.a[1], w.b[0] - w.a[0]) * 180) / Math.PI; };
    stats.walls += md.walls.length;
    for (const w of md.walls) { roomRef(w.roomLeft ?? null, `Wand ${w.id}`); roomRef(w.roomRight ?? null, `Wand ${w.id}`); }
    // Türen: auf der Wand, innerhalb der Wandlänge, DIN 18100
    const dtoDoors = v.doors;
    md.doors.forEach((d, i) => {
      stats.doors++;
      const w = walls.get(d.wallId);
      if (!w) return void bad.push(`${name}: Tür ${d.id} ohne Wand ${d.wallId}`);
      const L = len(d.wallId);
      if (d.t - d.width / 2 < -0.001 || d.t + d.width / 2 > L + 0.001) bad.push(`${name}: Tür ${d.id} ragt über die Wand (t ${d.t}, b ${d.width}, L ${L.toFixed(3)})`);
      const e = [(w.b[0] - w.a[0]) / L, (w.b[1] - w.a[1]) / L];
      const pLocal: ModelPt = [w.a[0] + e[0]! * d.t, w.a[1] + e[1]! * d.t];
      const p = modelToBuilding(md.frame, pLocal);
      const o = dtoDoors[i];
      if (models.length === 1 && o) {
        const mid = { x: (o.a.x + o.b.x) / 2, y: (o.a.y + o.b.y) / 2 };
        const dist = Math.hypot(p.x - mid.x, p.y - mid.y);
        if (dist > 0.0015) bad.push(`${name}: Tür ${d.id} nicht an der Öffnung (${(dist * 1000).toFixed(1)} mm)`);
        const ow = Math.hypot(o.b.x - o.a.x, o.b.y - o.a.y);
        if (Math.abs(ow - d.width) > 0.002) bad.push(`${name}: Tür ${d.id} Breite ${d.width} ≠ Öffnung ${ow.toFixed(3)}`);
      }
      const wmm = Math.round(d.width * 1000);
      if (d.kind === 'freisitz' ? !OKTA(d.width) : !DIN18100_WIDTHS_MM.includes(wmm)) bad.push(`${name}: Tür ${d.id} (${d.kind}) Breite ${wmm} kein DIN-18100-Maß`);
      if (!DIN18100_HEIGHTS_MM.includes(Math.round(d.height * 1000))) bad.push(`${name}: Tür ${d.id} Höhe ${d.height}`);
      roomRef(d.swingInto, `Tür ${d.id}`);
    });
    for (const f of md.windows) {
      const w = walls.get(f.wallId);
      if (!w) { bad.push(`${name}: Fenster ${f.id} ohne Wand`); continue; }
      if (f.t - f.width / 2 < -0.001 || f.t + f.width / 2 > len(f.wallId) + 0.001) bad.push(`${name}: Fenster ${f.id} ragt über die Wand`);
      roomRef(f.roomId, `Fenster ${f.id}`);
    }
    stats.windows += md.windows.length;
    // Räume aus Wänden
    const derived = new Map<string, Polygon>();
    for (const r of md.rooms) {
      stats.rooms++;
      for (const id of r.wallIds) if (!walls.has(id)) bad.push(`${name}: Raum ${r.id} mit unbekannter Wand ${id}`);
      if (r.unitId === null || r.type === 'SCHACHT') continue;
      const d = roomFromWalls(md, r.id);
      if (!d) { bad.push(`${name}: Raum ${r.id} (${r.type}) nicht aus Wänden geschlossen`); continue; }
      derived.set(r.id, d.poly);
      if (Math.abs(d.area - r.areaM2) > 0.01 * r.areaM2) bad.push(`${name}: Raum ${r.id} (${r.type}) Fläche aus Wänden ${d.area.toFixed(2)} ≠ ${r.areaM2} m²`);
      else stats.roomsDerived++;
    }
    // Möbel: im Raum, Drehung zur Wand
    for (const f of md.furniture) {
      stats.furniture++;
      if (!f.refWallId || !walls.has(f.refWallId)) { bad.push(`${name}: Möbel ${f.id} (${f.type}) ohne Bezugswand`); continue; }
      const k = (((f.rotation - ang(f.refWallId)) % 90) + 90) % 90;
      if (Math.min(k, 90 - k) > 1e-6) bad.push(`${name}: Möbel ${f.id} Drehung ${f.rotation} nicht Wandwinkel + k·90°`);
      const poly = derived.get(f.roomId);
      if (!poly) continue;
      const out = shrink(furnitureRect(md, f), 10).filter((q) => !pointInPolygon(q, poly));
      if (out.length) bad.push(`${name}: Möbel ${f.id} (${f.type}) nicht im Raum ${f.roomId}`);
    }
    for (const b of md.balconies) {
      stats.balconies++;
      if (!b.facadeWallId || !walls.has(b.facadeWallId)) bad.push(`${name}: Freisitz ${b.id} ohne Fassadenwand`);
      else if (b.t - b.width / 2 < -0.001 || b.t + b.width / 2 > len(b.facadeWallId) + 0.001) bad.push(`${name}: Freisitz ${b.id} länger als seine Fassadenwand`);
    }
  }
  for (const d of v.drawing) if (d.e !== undefined && !all.has(d.e)) bad.push(`${name}: Zeichnung verweist auf unbekanntes Bauteil ${d.e}`);
  return bad;
}

const size = (d: unknown): number => Buffer.byteLength(JSON.stringify(d));
const withoutModel = (d: FloorPlanDTO): FloorPlanDTO => ({ ...d, variants: d.variants.map(({ model: _m, ...v }) => ({ ...v, drawing: v.drawing.map(({ e: _e, ...x }) => x) })) });
const sizes = { before: 0, after: 0, refs: 0 };
function measureSize(d: FloorPlanDTO): void {
  sizes.before += size(withoutModel(d));
  sizes.after += size(d);
  sizes.refs += size(d) - size({ ...d, variants: d.variants.map((v) => ({ ...v, drawing: v.drawing.map(({ e: _e, ...x }) => x) })) });
}

describe('Bauteilmodell im DTO (Dok. 53 E2)', () => {
  const stats: ModelStats = { walls: 0, doors: 0, windows: 0, furniture: 0, balconies: 0, rooms: 0, roomsDerived: 0 };

  it('Mickten/Leipziger 1: Modell konsistent, an schiefen Ecken mit skew-Hinweis', () => {
    const bad: string[] = [];
    const stage3 = { total: 0, moved: 0, kept: [] as string[] };
    for (const [name, file] of Object.entries(FIXTURES)) {
      const f = fx(file);
      const skew = f.skew?.length ? f.skew : undefined;
      const { raw, placed } = planOf(f.input, f.frame, skew);
      expect(raw.variants.length, `${name}: kein Plan`).toBeGreaterThan(0);
      measureSize(raw);
      raw.variants.forEach((v, i) => bad.push(...checkVariant(`${name}#${i}`, v, stats)));
      for (const v of placed.variants) {
        for (const md of v.model ?? []) {
          // Stufe 4 (Dok. 53 E3): Modell selbst zurückgedreht; Stufen 1 und 2 (E5, DTO 29): Modell folgt dem zurückgedrehten
          // Plan in den Gebäuderahmen; nur Stufe 3 (Übergang) bleibt im rechtwinkligen Rahmen
          // Stufe 3 (Nutzer 29.11.2026): das Modell folgt den mit abgebildeten Wandenden in den Gebäuderahmen, wenn es danach geschlossen ist
          if (skew && v.skewStage === 3) { stage3.total++; if (!md.skew?.rectified) stage3.moved++; else stage3.kept.push(name); }
          else if (skew) expect(md.skew?.rectified, `${name} Stufe ${v.skewStage}`).toBe(false);
          else expect(md.skew, name).toBeUndefined();
        }
      }
      // Rahmen nach der Platzierung (ohne Knick): Modellpunkt der ersten Wand = platzierte Wand
      const vRect = placeDTO<FloorPlanDTO>(raw, f.frame).variants[0]!;
      const md = vRect.model![0]!;
      const w0 = md.walls[0]!;
      const p = modelToBuilding(md.frame, w0.a);
      expect(Math.hypot(p.x - vRect.walls[0]!.a.x, p.y - vRect.walls[0]!.a.y), name).toBeLessThan(0.002);
    }
    console.log(`Modell Fixtures: ${JSON.stringify(stats)}; Stufe 3: ${JSON.stringify(stage3)}`);
    expect(bad, bad.slice(0, 40).join('\n')).toEqual([]);
  }, 1_800_000);

  it('deterministisch: zweimal erzeugt → gleiches Modell und gleiche IDs', () => {
    for (const name of ['mickten-b0-k0', 'leipziger1-b0']) {
      const f = fx(FIXTURES[name]!);
      const skew = f.skew?.length ? f.skew : undefined;
      const a = planOf(f.input, f.frame, skew, 1).raw.variants.map((v) => ({ m: v.model, e: v.drawing.map((d) => d.e ?? null) }));
      const b = planOf(f.input, f.frame, skew, 1).raw.variants.map((v) => ({ m: v.model, e: v.drawing.map((d) => d.e ?? null) }));
      expect(JSON.stringify(a) === JSON.stringify(b), name).toBe(true);
    }
  }, 1_800_000);

  const PARTS = Number(process.env['BKG_MODEL_PARTS'] ?? '2');
  it.runIf(PARTS > 0)('Bench-Fälle (v2): Modell konsistent, combinePlans mit eindeutigen IDs', () => {
    const rect = (w: number, h: number) => [{ x: -w / 2, y: -h / 2 }, { x: w / 2, y: -h / 2 }, { x: w / 2, y: h / 2 }, { x: -w / 2, y: h / 2 }];
    const CASES = [
      { name: 'riegel', polygon: rect(80, 30), inputs: { typology: 'single-row' } },
      { name: 'zeilen', polygon: rect(80, 60), inputs: { typology: 'parallel' } },
      { name: 'block', polygon: rect(70, 70), inputs: { typology: 'perimeter' } },
      { name: 'schief', polygon: [{ x: -35, y: -30 }, { x: 35, y: -35 }, { x: 30, y: 35 }, { x: -32, y: 28 }], inputs: { typology: 'perimeter' } },
    ];
    const bad: string[] = [];
    const bstats: ModelStats = { walls: 0, doors: 0, windows: 0, furniture: 0, balconies: 0, rooms: 0, roomsDerived: 0 };
    let parts = 0;
    for (const c of CASES) {
      const zone = { id: 'zone-test-1', type: 'zone', footprint: { type: 'polygon', polygon: c.polygon }, transformation: { position: { x: 0, y: 0 }, rotation: 0 }, properties: { isLocked: true, isVisible: true, type: 'generative-zone', name: 'Generative zone 1' } };
      const result = generateOnParcel({ generativeZone: zone, inputs: c.inputs, plotraObjects: [], seed: 1 } as never) as { plotraObjects: { type: string }[] };
      let n = 0;
      for (const b of result.plotraObjects.filter((o) => o.type === 'building')) {
        for (const block of blocksOfBuilding(b as never)) {
          if (n >= PARTS) break;
          const g = blockToGenInputs(block, { state: 'SN', effort: 'normal' });
          if (g.ok === false) continue;
          const placedParts: FloorPlanDTO[] = [];
          for (const [k, part] of g.parts.entries()) {
            if (n >= PARTS) break;
            n++;
            parts++;
            const skew = (part as { skew?: SkewBend[] }).skew;
            const { raw, placed } = planOf(part.input as never, part.frame, skew?.length ? skew : undefined);
            measureSize(raw);
            raw.variants.forEach((v, i) => bad.push(...checkVariant(`${c.name}/p${k}#${i}`, v, bstats)));
            placedParts.push(placed);
          }
          if (placedParts.length > 1) {
            const comb = combinePlans(placedParts, { buildingId: 'b', blockIndex: 0, attribution: null });
            for (const [i, v] of comb.variants.entries()) {
              const ids = (v.model ?? []).flatMap((md) => [...md.walls, ...md.doors, ...md.windows, ...md.furniture, ...md.balconies, ...md.rooms].map((x) => x.id));
              if (new Set(ids).size !== ids.length) bad.push(`${c.name} combine#${i}: IDs nicht eindeutig`);
              const known = new Set(ids);
              for (const d of v.drawing) if (d.e && !known.has(d.e)) bad.push(`${c.name} combine#${i}: Zeichnung ${d.e} unbekannt`);
              const units = new Set(v.units.map((u) => `u${u.index}`));
              for (const md of v.model ?? []) for (const r of md.rooms) if (r.unitId && !units.has(r.unitId)) bad.push(`${c.name} combine#${i}: Wohnung ${r.unitId} unbekannt`);
            }
          }
        }
      }
    }
    console.log(`Modell Bench: ${parts} Teilstücke, ${JSON.stringify(bstats)}`);
    expect(parts).toBeGreaterThan(0);
    expect(bad, bad.slice(0, 40).join('\n')).toEqual([]);
  }, 3_600_000);

  it('DTO-Größe mit Modell ≤ +30 %', () => {
    if (!sizes.before) return;
    const pct = ((sizes.after - sizes.before) / sizes.before) * 100;
    console.log(`DTO-Größe: ohne Modell ${sizes.before} B, mit Modell ${sizes.after} B (+${pct.toFixed(1)} %), davon Zeichnungsverweise ${sizes.refs} B`);
    expect(pct).toBeLessThanOrEqual(30);
  });
});
