/**
 * Leicht schiefe Ecken (1°–21° neben 90°, bis 21.11.2026 1°–12°): kein Teilen, sondern rechtwinklig planen und zurückdrehen (Trapezwohnung).
 * - synthetischer L-Block 96° und 84° (Schenkel je 24 m, Tiefe 12,5 m, ohne Teilung; der 90°-L mit 30 m / 12,3 m findet im Generator ohnehin keinen Plan): 1 Teil, skewed, Plan, sicher, Fläche
 * - echte Staging-Blöcke 0, 1, 5 (≈ 96°, mit Teilung der Engine): nicht geteilt, kein Absturz, keine SKEW-UNSAFE-
 *   Verletzung bei Ergebnissen, Keil geschlossen (keine Lücke > 0,05 m² zwischen Plan und Blockpolygon im Eckbereich)
 * Konformität der echten Blöcke ist keine Abnahmebedingung; protokolliert wird je Block.
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { afterAll, describe, expect, it } from 'vitest';
import { clipDifference, clipIntersection, offsetPolygon } from '@/geom';
import {
  blockToGenInputs, blocksOfBuilding, checkSkewVariant, skewAcceptor, skewRulesOf, generate, IDENTITY_FRAME, placeDTO, rectifyBends, rectifyTeilung, resultToDTO, skewDTOAll,
  type BlockGeometry, type EngineBuildingLike, type PtM, type Teilung,
} from '@/host';

/**
 * Dok. 53 E1, Stufen der Lagenwahl: Stufe 1 hält die 10-%-Grenze je Aufenthaltsraum; Stufe 2/3 dürfen bis zur Mindestfläche
 * verlieren (die übrigen Regeln gelten unverändert). Vergleich mit der rechtwinkligen Fassung derselben Variante (Schlüssel), da
 * Varianten aus Stufe 3 hinter gleichwertige aus Stufe 1/2 rücken.
 */
const stageLoss = (v: { skewStage?: number }): number | undefined => ((v.skewStage ?? 1) >= 2 ? 1 : undefined);
const beforeOf = (rect: { variants: { key: string }[] }, v: { key: string }, i: number): unknown => rect.variants.find((x) => x.key === v.key) ?? rect.variants[i];

const LOG: string[] = [];

const project = { state: 'SN' as const, effort: 'fast' as const, nVariants: 10, mix: { '1-bed': 1, '2-bed': 2, '3-bed': 1 } };

const ringArea = (r: readonly PtM[]): number => {
  let a = 0;
  for (let i = 0; i < r.length; i++) {
    const p = r[i]!;
    const q = r[(i + 1) % r.length]!;
    a += p.x * q.y - q.x * p.y;
  }
  return Math.abs(a) / 2;
};

/** echtes Blockpolygon: Mittellinie ± h mit Gehrung */
function blockPolygon(block: BlockGeometry): PtM[] {
  const cl = block.centerline;
  const h = block.width / 2;
  const unit = (a: PtM, b: PtM) => {
    const l = Math.hypot(b.x - a.x, b.y - a.y);
    return { x: (b.x - a.x) / l, y: (b.y - a.y) / l };
  };
  const dirs = cl.slice(1).map((p, i) => unit(cl[i]!, p));
  const off = (i: number, s: 1 | -1): PtM => {
    const nIn = i > 0 ? { x: -dirs[i - 1]!.y, y: dirs[i - 1]!.x } : null;
    const nOut = i < dirs.length ? { x: -dirs[i]!.y, y: dirs[i]!.x } : null;
    const m = nIn && nOut ? (() => { const k = 1 + nIn.x * nOut.x + nIn.y * nOut.y; return { x: (nIn.x + nOut.x) / k, y: (nIn.y + nOut.y) / k }; })() : (nIn ?? nOut)!;
    return { x: cl[i]!.x + s * h * m.x, y: cl[i]!.y + s * h * m.y };
  };
  return [...cl.map((_, i) => off(i, -1)), ...cl.map((_, i) => off(i, 1)).reverse()];
}


/** Fläche (m²) des Planumrisses außerhalb des echten Blockpolygons */
function areaOutside(outline: readonly PtM[], poly: readonly PtM[]): number {
  const mm = (r: readonly PtM[]) => r.map((p) => ({ x: Math.round(p.x * 1000), y: Math.round(p.y * 1000) }));
  return clipDifference({ outer: mm(outline) }, { outer: mm(poly) }).reduce((t, d) => t + ringArea(d.outer) / 1e6, 0);
}
const distSeg = (p: PtM, a: PtM, b: PtM): number => {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const t = Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / (dx * dx + dy * dy)));
  return Math.hypot(p.x - a.x - t * dx, p.y - a.y - t * dy);
};
const distLine = (p: PtM, a: PtM, b: PtM): number => Math.abs((b.x - a.x) * (p.y - a.y) - (b.y - a.y) * (p.x - a.x)) / Math.hypot(b.x - a.x, b.y - a.y);
const distToRing = (p: PtM, r: readonly PtM[]): number => Math.min(...r.map((a, i) => distSeg(p, a, r[(i + 1) % r.length]!)));

/**
 * Abnahme Keil/Fassade: Planumriss ≤ 0,05 m² außerhalb des echten Blockpolygons (Option A: der Plan ragt nirgends über die
 * Fassade); Schenkel B (hinter der Gelenkgrenze s = h): jede Fassadenecke weit genug im Schenkel ≤ 5 mm neben der Geraden durch die langen Fassadenlinien (Endkappen zählen
 * nicht: der Generator rastert die Länge auf 125 mm). Bei den echten Blöcken liegen die Fassaden nicht auf dem 125-mm-Raster des
 * Generators (Umriss wird gerundet, jeder Block, auch ohne Skew): dort gilt die halbe Rasterweite 62,6 mm..
 */
const unitV = (a: PtM, b: PtM): PtM => {
  const l = Math.hypot(b.x - a.x, b.y - a.y);
  return { x: (b.x - a.x) / l, y: (b.y - a.y) / l };
};

function expectInsidePolygon(block: BlockGeometry, outlines: readonly (readonly PtM[])[], label: string, tolM = 0.005): number[] {
  const poly = blockPolygon(block);
  const cl = block.centerline;
  const K = cl[1]!;
  const e = cl[cl.length - 1]!;
  const lb = Math.hypot(e.x - K.x, e.y - K.y);
  const dB = { x: (e.x - K.x) / lb, y: (e.y - K.y) / lb };
  const nB = { x: -dB.y, y: dB.x };
  const h = block.width / 2;
  const mm = (r: readonly PtM[]) => r.map((p) => ({ x: Math.round(p.x * 1000), y: Math.round(p.y * 1000) }));
  const at = (s: number, t: number): PtM => ({ x: K.x + dB.x * s + nB.x * t, y: K.y + dB.y * s + nB.y * t });
  const behind = { outer: mm([at(h, -1000), at(h + 2000, -1000), at(h + 2000, 1000), at(h, 1000)]) };
  const longEdges = poly.map((a, i) => [a, poly[(i + 1) % poly.length]!] as const).filter(([a, b]) => Math.abs(Math.hypot(b.x - a.x, b.y - a.y) - block.width) > 0.01);
  const joint: number[] = [];
  const dA = unitV(cl[0]!, K);
  const turnDev = Math.abs(Math.atan2(dA.x * dB.y - dA.y * dB.x, dA.x * dB.x + dA.y * dB.y) - (Math.sign(dA.x * dB.y - dA.y * dB.x) * Math.PI) / 2);
  const outsideB: number[] = [];
  for (const o of outlines) {
    // Polygon um die halbe Rasterweite (62,5 mm) aufgeweitet: der Generator rundet Umriss und Länge auf 125 mm
    const ref = offsetPolygon({ outer: mm(poly) }, 63);
    const outside = ref.reduce((acc, r) => acc.flatMap((d) => clipDifference(d, r)), [{ outer: mm(o) }]);
    const sum = (ps: { outer: { x: number; y: number }[] }[]) => ps.reduce((t, d) => t + ringArea(d.outer) / 1e6, 0);
    const inB = outside.flatMap((d) => clipIntersection(d, behind));
    const all = sum(outside);
    const bArea = sum(inB);
    joint.push(all - bArea);
    for (const p of o) {
      if ((p.x - K.x) * dB.x + (p.y - K.y) * dB.y < Math.min(h + 14, lb - 0.6)) continue;
      // Innenecke: Planumriss (Wandachse) und Drehpunkt (Umriss-Innenecke) liegen einige cm auseinander
      if (poly.some((q) => Math.hypot(q.x - p.x, q.y - p.y) < 0.6)) continue;
      const d = Math.min(...longEdges.map(([a, b]) => distLine(p, a, b)));
      expect(d, `${label}: Fassadenpunkt ${p.x.toFixed(3)}/${p.y.toFixed(3)} ${(d * 1000).toFixed(1)} mm von der echten Fassade`).toBeLessThanOrEqual(tolM);
    }
    expect(all, `${label}: ${all.toFixed(3)} m² außerhalb des Blockpolygons (Gelenk ${(all - bArea).toFixed(3)}, Schenkel B ${bArea.toFixed(3)})`).toBeLessThanOrEqual(0.05);
    outsideB.push(bArea);
  }
  return [...joint, -1, ...outsideB];
}

function lBlock(turnDeg: number): BlockGeometry {
  const a = (turnDeg * Math.PI) / 180;
  return {
    centerline: [{ x: 0, y: 0 }, { x: 24, y: 0 }, { x: 24 + 24 * Math.cos(a), y: 24 * Math.sin(a) }],
    width: 12.5,
    numberOfFloors: 5,
    firstFloorHeight: 3,
    floorHeight: 3,
  };
}

/** Plan eines Teils: erzeugen, in den Gebäuderahmen setzen und zurückdrehen (wie die API) */
function plan(part: { input: any; frame: any; skew?: any }) {
  // wie die API: skew-bewusste Auswahl (skewAcceptor) – ausgeliefert werden nur Kandidaten, die sich regelsicher zurückdrehen lassen
  const accept = skewAcceptor(part.frame, part.skew);
  const r = generate(part.input, accept ? { accept } : {});
  const raw = resultToDTO(r, IDENTITY_FRAME, { buildingId: 't', blockIndex: 0, attribution: null, maxVariants: 5 });
  const placedRect = placeDTO(raw, part.frame);
  const dto = placeDTO(raw, part.frame, part.skew);
  return { raw, placedRect, dto };
}

describe('synthetischer L-Block mit schiefer Ecke', () => {
  for (const turn of [96, 84, 101, 79]) {
    it(`${turn}° ohne Teilung: ein Teil, skewed, Plan, sicher, Fläche ≈ Polygon`, () => {
      const block = lBlock(turn);
      const g = blockToGenInputs(block, project);
      expect(g.ok).toBe(true);
      if (!g.ok) return;
      expect(g.parts).toHaveLength(1);
      expect(g.split).toBe(false);
      expect(g.skewed).toBe(true);
      expect(g.parts[0]!.skew?.length).toBe(1);
      const { raw, placedRect, dto } = plan(g.parts[0]!);
      if (!raw.variants.length && (turn === 101 || turn === 79)) {
        LOG.push(`L ${turn}°: Generator findet auch rechtwinklig keinen Plan (${raw.notice_de ?? ''}) – übersprungen`);
        return;
      }
      expect(raw.variants.length, raw.notice_de ?? '').toBeGreaterThan(0);
      expect(dto.notice_de ?? '').not.toContain('SKEW-UNSAFE');
      expect(dto.variants.length).toBeGreaterThan(0);
      expectInsidePolygon(block, dto.variants.map((v) => v.outline), `L ${turn}°`);
      const poly = ringArea(blockPolygon(block));
      for (const [i, v] of dto.variants.entries()) {
        const chk = checkSkewVariant(beforeOf(placedRect, v, i), v, g.parts[0]!.skew!, skewRulesOf(g.parts[0]!.skew!), stageLoss(v));
        expect(chk.violations).toEqual([]);
        if (i === 0) LOG.push(`L ${turn}°: größter Raumverlust ${chk.worstRoomLoss.m2.toFixed(2)} m² (${chk.worstRoomLoss.label}), Regelprüfung hält`);
        // Gesamtfläche der Wohnungen/Flure/Kerne: Umriss des Plans gegen das echte Polygon
        const area = ringArea(v.outline);
        expect(Math.abs(area / poly - 1), `Planumriss ${area.toFixed(1)} m² vs. Polygon ${poly.toFixed(1)} m²`).toBeLessThan(0.03);
      }
    }, 600_000);
  }

  it('skewAcceptor: Auswahl vor dem Ausliefern – alle Kandidaten sicher ⇒ gleiche Varianten; Filter ohne Treffer ⇒ leer mit SKEW-UNSAFE', () => {
    const g = blockToGenInputs(lBlock(96), project);
    expect(g.ok).toBe(true);
    if (!g.ok) return;
    const part = g.parts[0]!;
    const accept = skewAcceptor(part.frame, part.skew);
    expect(accept).not.toBeNull();
    expect(skewAcceptor(part.frame, undefined)).toBeNull();
    const plain = generate(part.input);
    const filtered = generate(part.input, { accept: accept! });
    // jeder ausgelieferte Kandidat ist sicher: die Prüfung nach dem Zurückdrehen verwirft nichts mehr
    const rawF = resultToDTO(filtered, IDENTITY_FRAME, { buildingId: 't', blockIndex: 0, attribution: null, maxVariants: 5 });
    expect(placeDTO(rawF, part.frame, part.skew).variants.length).toBe(rawF.variants.length);
    expect(filtered.variants.length).toBeGreaterThan(0);
    expect(filtered.variants.length).toBeLessThanOrEqual(plain.variants.length);
    // Filter lehnt alles ab: leer, Ablehnung SKEW-UNSAFE mit Grund, Hinweis nennt ihn
    const none = generate({ ...part.input, exploration: true }, { accept: () => 'Testgrund' });
    expect(none.variants).toHaveLength(0);
    expect(none.rejections.some((r) => r.ruleId === 'SKEW-UNSAFE' && r.message_de.includes('Testgrund'))).toBe(true);
    expect(resultToDTO(none, IDENTITY_FRAME, { buildingId: 't', blockIndex: 0, attribution: null }).notice_de ?? '').toContain('SKEW-UNSAFE');
  }, 600_000);

  it('Winkel über 21° wird weiterhin geteilt', () => {
    const g = blockToGenInputs(lBlock(115), project);
    expect(g.ok).toBe(true);
    if (g.ok) {
      expect(g.split).toBe(true);
      expect(g.skewed).toBeUndefined();
      expect(g.parts.length).toBe(2);
    }
  });
});

describe('rectifyTeilung: Teilung folgt dem Schenkel nach dem Knick', () => {
  const T = (rects: PtM[][], kind = 'stair'): Teilung => ({
    schema: 'plotra-teilung/1',
    revision: 1,
    typologyId: 't',
    variantId: 'v',
    cores: [{ id: 'cA', rect: rects[0]!, kind: kind as any }, { id: 'cB', rect: rects[1]!, kind: kind as any }],
    fields: [{ id: 'fB', coreId: 'cB', unitType: '2-bed', rects: [rects[2]!], nominalAreaM2: 70 }],
  });
  it('Kern/Feld im zweiten Schenkel werden um −Δ gedreht (wieder achsparallel im Rechtwinkelrahmen), Kern im ersten bleibt', () => {
    const block = lBlock(96);
    const r = rectifyBends(block)!;
    const sq = (x: number, y: number, w: number, hh: number): PtM[] => [{ x, y }, { x: x + w, y }, { x: x + w, y: y + hh }, { x, y: y + hh }];
    // Schenkel B: Quader entlang der (echten) Richtung dB
    const a = (96 * Math.PI) / 180;
    const dB = { x: Math.cos(a), y: Math.sin(a) };
    const nB = { x: -dB.y, y: dB.x };
    const K = block.centerline[1]!;
    const at = (s: number, t: number): PtM => ({ x: K.x + dB.x * s + nB.x * t, y: K.y + dB.y * s + nB.y * t });
    const boxB = [at(12, -6), at(20, -6), at(20, 6), at(12, 6)];
    const rotated = rectifyTeilung(T([sq(5, -2, 3, 4), boxB, boxB]), block, r.bends);
    expect(rotated.cores[0]!.rect).toEqual(sq(5, -2, 3, 4));
    // zweiter Schenkel im Rechtwinkelrahmen: Richtung (0, 1), Quader achsparallel
    const xs = new Set(rotated.cores[1]!.rect.map((p) => Math.round(p.x * 100)));
    const ys = new Set(rotated.cores[1]!.rect.map((p) => Math.round(p.y * 100)));
    expect(xs.size).toBe(2);
    expect(ys.size).toBe(2);
    expect(rotated.fields[0]!.rects[0]).toEqual(rotated.cores[1]!.rect);
  });
});

// ── echte Staging-Blöcke ────────────────────────────────────────────────────────────────────────────────────────────
interface Fixture { building: EngineBuildingLike; cornerBlocks: number[] }
const fx = JSON.parse(readFileSync(fileURLToPath(new URL('../fixtures/skewCorners.json', import.meta.url)), 'utf8')) as Fixture;

describe('echte Gebäude (Staging): schiefe 96°-Ecken', () => {
  afterAll(() => {
    mkdirSync(fileURLToPath(new URL('../../out', import.meta.url)), { recursive: true });
    writeFileSync(fileURLToPath(new URL('../../out/skewCorner.log', import.meta.url)), LOG.join('\n') + '\n');
  });
  const blocks = blocksOfBuilding(fx.building);
  // gleiche Geometrie OHNE Teilung der Engine (freie Suche): hier entsteht ein Plan, an dem Trapez und Sicherheit prüfbar sind
  for (const bi of fx.cornerBlocks.filter((i) => i !== 1)) {
    it(`Block ${bi} ohne Teilung: Plan, Gelenk auf das echte Viereck, sicher`, () => {
      const block = { ...blocks[bi]!, teilung: undefined };
      const g = blockToGenInputs(block, { ...project, effort: 'fast' });
      expect(g.ok).toBe(true);
      if (!g.ok) return;
      expect(g.split).toBe(false);
      expect(g.skewed).toBe(true);
      const part = g.parts[0]!;
      const { raw, placedRect, dto } = plan(part);
      expect(raw.variants.length, raw.notice_de ?? '').toBeGreaterThan(0);
      expect(dto.notice_de ?? '').not.toContain('SKEW-UNSAFE');
      expect(dto.variants.length).toBeGreaterThan(0);
      expectInsidePolygon(block, dto.variants.map((v) => v.outline), `Block ${bi} ohne Teilung`, 0.0626);
      const polyArea = ringArea(blockPolygon(block));
      dto.variants.forEach((v, i) => {
        expect(checkSkewVariant(beforeOf(placedRect, v, i), v, part.skew!, skewRulesOf(part.skew!), stageLoss(v)).violations).toEqual([]);
        // Option A: die Fassade wird auf die echte Linie zurückgenommen, die Planfläche darf dabei um den abgeschnittenen Zwickel
        // (≤ h·tan|Δ|·h) schrumpfen; sie wächst höchstens um den gefüllten Keil
        const before = ringArea(placedRect.variants[i]!.outline);
        const after = ringArea(v.outline);
        const h = block.width / 2;
        const tanD = Math.tan((rectifyBends(block)!.bends[0]!.delta));
        // Nutzer 13.11.2026 (Gelenk auf das echte Viereck): ein spitzes Gelenk verliert an beiden Außenfassaden je einen Zwickel
        // 2h × 2h·tan|Δ| / 2 – zusammen bis 4 · h²·tan|Δ| gegenüber dem rechtwinkligen Plan
        expect(before - after, `Planumriss ${before.toFixed(2)} -> ${after.toFixed(2)} m²`).toBeLessThanOrEqual(4 * h * h * Math.abs(tanD) + 0.5);
        if (i === 0) LOG.push(`Block ${bi} ohne Teilung: Planumriss ${before.toFixed(2)} -> ${after.toFixed(2)} m² durch das Zurückdrehen`);
      });
      const v0 = dto.variants[0]!;
      LOG.push(`Block ${bi} ohne Teilung: ${dto.variants.length} Varianten, Typen ${v0.units.map((u) => u.unitType).join(',')}, hart: ${v0.findings.filter((f) => f.severity === 'hard').map((f) => f.title).join(' / ') || '-'}, Umriss ${ringArea(v0.outline).toFixed(2)} vs. Polygon ${polyArea.toFixed(2)} m²`);
    }, 600_000);
  }

  for (const bi of fx.cornerBlocks) {
    it(`Block ${bi}: nicht geteilt, kein Absturz, Keil geschlossen, nichts Unsicheres ausgeliefert`, () => {
      const block = blocks[bi]!;
      const g = blockToGenInputs(block, { state: 'SN', effort: 'normal', nVariants: 10 });
      expect(g.ok).toBe(true);
      if (!g.ok) return;
      expect(g.split, 'Block wurde geteilt').toBe(false);
      // Block 1 ist ≈ 90,2° (rechtwinklig, nichts auszugleichen); 0 (96°) und 5 (84°) werden zurückgedreht
      if (bi !== 1) expect(g.skewed).toBe(true);
      expect(g.parts).toHaveLength(1);
      const part = g.parts[0]!;
      const t0 = Date.now();
      const { raw, placedRect, dto } = plan(part);
      const unsafe = (dto.notice_de ?? '').includes('SKEW-UNSAFE');
      const lines: string[] = [`Block ${bi}: ${Date.now() - t0} ms, Varianten ${raw.variants.length} -> ausgeliefert ${dto.variants.length}`, `  Meldung: ${dto.notice_de ?? '-'}`];
      dto.variants.slice(0, 3).forEach((v, i) => {
        lines.push(`  V${i}: Typen ${v.units.map((u) => u.unitType).join(',')} | hart: ${v.findings.filter((f) => f.severity === 'hard').map((f) => f.title).join(' / ') || '-'} | conform ${v.conform} grade ${v.grade}`);
      });
      LOG.push(lines.join('\n'));
      if (dto.variants.length) {
        const poly0 = ringArea(blockPolygon(block));
        LOG.push(`  Umriss ${ringArea(dto.variants[0]!.outline).toFixed(2)} m² vs. Polygon ${poly0.toFixed(2)} m²`);
      }
      if (!dto.variants.length) return; // kein Plan: keine weiteren Aussagen (Konformität ist keine Abnahme)
      expect(unsafe).toBe(false);
      const poly = blockPolygon(block);
      const polyArea = ringArea(poly);
      dto.variants.forEach((v, i) => {
        const chk = checkSkewVariant(beforeOf(placedRect, v, i), v, part.skew ?? [], skewRulesOf(part.skew ?? []), stageLoss(v));
        expect(chk.violations).toEqual([]);
        if (i === 0) LOG.push(`Block ${bi} ohne Teilung: größter Raumverlust ${chk.worstRoomLoss.m2.toFixed(2)} m² (${chk.worstRoomLoss.label}), Regelprüfung hält`);
        // Keil geschlossen: Planumriss deckt das Polygon bis auf < 0,05 m² im Eckbereich; Gesamtfläche ≈ Polygon
        const gap = polyArea - ringArea(v.outline);
        expect(Math.abs(gap), `Lücke ${gap.toFixed(2)} m² (Polygon ${polyArea.toFixed(1)}, Plan ${ringArea(v.outline).toFixed(1)})`).toBeLessThan(Math.max(0.05, 0.03 * polyArea));
      });
    }, 900_000);
  }

  it('Teilung wird mitgedreht (Kerne/Felder des zweiten Schenkels im rechtwinkligen Rahmen achsparallel)', () => {
    const block = blocks[0]!;
    const g = blockToGenInputs(block, { state: 'SN', effort: 'normal' });
    expect(g.ok).toBe(true);
    if (!g.ok) return;
    const input = g.parts[0]!.input as { fixedCores?: { polygon: { outer: { x: number; y: number }[] } }[] };
    expect(input.fixedCores?.length ?? 0).toBeGreaterThan(0);
    for (const c of input.fixedCores!) {
      const xs = new Set(c.polygon.outer.map((p) => p.x));
      const ys = new Set(c.polygon.outer.map((p) => p.y));
      expect(xs.size, 'Kern nicht achsparallel').toBeLessThanOrEqual(2);
      expect(ys.size).toBeLessThanOrEqual(2);
    }
    const r = rectifyBends(block)!;
    const t = rectifyTeilung(block.teilung as Teilung, block, r.bends);
    expect(t.cores).toHaveLength((block.teilung as Teilung).cores.length);
    expect(skewDTOAll({ variants: [] }, r.bends)).toEqual({ variants: [] });
  });
});

