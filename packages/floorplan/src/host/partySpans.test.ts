/**
 * Paket G2 (Dok. 56 §1.2, Nutzerbefund 18.11.2026): Stoß-Ecken. Stößt ein Arm mit seinem Anfang an die Längsseite des durchlaufenden
 * Arms (Laubengang LG-2, Spänner-Blöcke), ist das Wandstück dort Trennwand. Vorher blieb es Fassade: die Wohnküche 28,5 m² der
 * Eckwohnung bekam zwei Fenster an der Brandwand. Die Stoßspanne geht als GenInput.partyWallSpans an den Generator, der sie als eigenes
 * Fassadenstück mit Tag 'noWindows' führt (Fassaden-IDs der Kante bleiben).
 */
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { blockToGenInput, blockToGenInputs, blocksOfBuilding, laubengangCornerParts, rectifySpans, type BlockGeometry, type PtM } from './adapter';
import { rectifyBends } from './skew';
import { analysePlate, facadeInnerLine, wallHalfOf } from '@/gen/floor/plate';
import { galleryFacades } from '@/gen/detail/detailFloor';
import { generate, newCaches } from '@/host';
import { makeProfileView } from '../../test/fixtures/builders';
import type { GenInput, Vec2 } from '@/model';

const mk = (cl: PtM[], extra: Record<string, unknown> = {}) => ({ centerline: cl, numberOfFloors: 5, firstFloorHeight: 4, floorHeight: 3, ...extra });
const block = (centerline: PtM[], extra: Partial<BlockGeometry> = {}): BlockGeometry => ({ centerline, width: 13, numberOfFloors: 5, firstFloorHeight: 4, floorHeight: 3, ...extra });
const SN = { state: 'SN' as const };
const near = (p: PtM, q: PtM) => {
  expect(p.x).toBeCloseTo(q.x, 3);
  expect(p.y).toBeCloseTo(q.y, 3);
};

describe('blocksOfBuilding: Stoßspanne an der Längsseite', () => {
  it('Stoß eines Blockanfangs: Spanne = Breite des stoßenden Blocks auf der Hofseite des durchlaufenden', () => {
    const bs = blocksOfBuilding({
      footprint: { type: 'polyline', width: 10 },
      detailing: { type: 'detailed', blocks: [mk([{ x: 0, y: 0 }, { x: 45, y: 0 }]), mk([{ x: 40, y: 5 }, { x: 40, y: 35 }])] },
      transformation: { rotation: 0 },
    });
    expect(bs[0]!.partySpans).toHaveLength(1);
    const sp = bs[0]!.partySpans![0]!;
    expect(sp.side).toBe('left');
    near(sp.a, { x: 35, y: 0 });
    near(sp.b, { x: 45, y: 0 });
    expect(bs[1]!.partySpans).toBeUndefined();
    // Generator-Eingabe: linke Längsseite (Kante 2 des Rechtecks), Punkte auf der Fassadenlinie y = 10 m
    const g = blockToGenInput(bs[0]!, SN);
    expect(g.ok).toBe(true);
    if (!g.ok) return;
    expect(g.input.partyWallSpans).toHaveLength(1);
    const pw = g.input.partyWallSpans![0]!;
    expect(pw.edgeIndex).toBe(2);
    expect([pw.a.y, pw.b.y]).toEqual([10_000, 10_000]);
    expect([pw.a.x, pw.b.x].sort((p, q) => p - q)).toEqual([35_000, 45_000]);
  });

  it('T-Stoß in der Mitte (Spänner) und anders tiefer stoßender Block; gemeinsame Enden ergeben keine Spanne', () => {
    const bs = blocksOfBuilding({
      footprint: { type: 'polyline', width: 12 },
      detailing: {
        type: 'detailed',
        blocks: [
          mk([{ x: 0, y: 0 }, { x: 40, y: 0 }]),
          mk([{ x: 20, y: -6 }, { x: 20, y: -30 }], { widths: [11] }),
          mk([{ x: 40, y: 0 }, { x: 60, y: 0 }]),
        ],
      },
      transformation: { rotation: 0 },
    });
    // stoßender Block unterhalb (rechte Seite in Laufrichtung +x), Breite 11 m um x = 20
    expect(bs[0]!.partySpans).toHaveLength(1);
    const sp = bs[0]!.partySpans![0]!;
    expect(sp.side).toBe('right');
    near(sp.a, { x: 14.5, y: 0 });
    near(sp.b, { x: 25.5, y: 0 });
    expect(bs[2]!.partySpans).toBeUndefined();
    expect(bs[0]!.partyEnds).toEqual({ start: false, end: true });
  });

  it('schräger Stoß: Spanne um 1/sin verlängert', () => {
    const d = { x: Math.cos((60 * Math.PI) / 180), y: Math.sin((60 * Math.PI) / 180) };
    const p0 = { x: 20, y: 5 };
    const bs = blocksOfBuilding({
      footprint: { type: 'polyline', width: 10 },
      detailing: { type: 'detailed', blocks: [mk([{ x: 0, y: 0 }, { x: 40, y: 0 }]), mk([p0, { x: p0.x + d.x * 20, y: p0.y + d.y * 20 }])] },
      transformation: { rotation: 0 },
    });
    const sp = bs[0]!.partySpans![0]!;
    const hw = 5 / Math.sin((60 * Math.PI) / 180);
    near(sp.a, { x: 20 - hw, y: 0 });
    near(sp.b, { x: 20 + hw, y: 0 });
  });
});

describe('laubengangCornerParts: Stoß des zweiten Arms ist Trennwand des ersten', () => {
  const rect = (x0: number, y0: number, x1: number, y1: number) => [{ x: x0, y: y0 }, { x: x1, y: y0 }, { x: x1, y: y1 }, { x: x0, y: y1 }];
  const teilung = {
    schema: 'plotra-teilung/1' as const, revision: 7, typologyId: 'LG5_corner', variantId: '1', access: 'laubengang' as const,
    cores: [
      { id: 'c0', kind: 'stair+lift' as const, rect: rect(6, 3.75, 9, 0) },
      { id: 'c1', kind: 'stair+lift' as const, rect: rect(12.25, 30, 15.25, 33) },
    ],
    fields: [
      { id: 'f0', unitType: '1-bed', rects: [rect(0, -5.25, 6, 3.75)] },
      { id: 'f1', unitType: '1-bed', rects: [rect(9, -5.25, 25.25, 3.75)] },
      { id: 'f2', unitType: 'Studio', rects: [rect(15.25, 5.25, 25.25, 20)] },
      { id: 'f3', unitType: '1-bed', rects: [rect(15.25, 20, 25.25, 40)] },
    ],
    galleries: [{ id: 'g0', rect: rect(0, 3.75, 25.25, 5.25) }, { id: 'g1', rect: rect(13.75, 5.25, 15.25, 40) }],
  };

  it('rechtwinklig: die letzten wB m der Hofseite des ersten Teilstücks; Kante und Fassaden-IDs unverändert', () => {
    const cl = [{ x: 0, y: 0 }, { x: 20, y: 0 }, { x: 20, y: 40 }];
    const r = laubengangCornerParts(block(cl, { width: 10.5, teilung: teilung as never }))!;
    const [a, b] = r.parts as [BlockGeometry, BlockGeometry];
    expect(a.partySpans).toHaveLength(1);
    expect(a.partySpans![0]!.side).toBe('left');
    near(a.partySpans![0]!.a, { x: 14.75, y: 0 });
    near(a.partySpans![0]!.b, { x: 25.25, y: 0 });
    expect(b.partySpans ?? []).toHaveLength(0);
    const g = blockToGenInputs(block(cl, { width: 10.5, teilung: teilung as never }), SN);
    expect(g.ok).toBe(true);
    if (!g.ok) return;
    const [ga, gb] = g.parts;
    expect(ga!.input.partyWallSpans).toHaveLength(1);
    expect(ga!.input.partyWallSpans![0]!.edgeIndex).toBe(2);
    expect(gb!.input.partyWallSpans).toBeUndefined();
    // Umriss unverändert vier Ecken (keine kollinearen Zwischenpunkte)
    expect(ga!.input.outline.outer).toHaveLength(4);
  });

  it('schief (98°): Spanne im gerade gerichteten Rahmen des ersten Arms', () => {
    const d = (82 * Math.PI) / 180;
    const cl = [{ x: 0, y: 0 }, { x: 20, y: 0 }, { x: 20 + Math.cos(d) * 40, y: Math.sin(d) * 40 }];
    const r = laubengangCornerParts(block(cl, { width: 10.5, teilung: teilung as never }))!;
    expect(r.bends).toHaveLength(1);
    const [a] = r.parts as [BlockGeometry];
    const sp = a.partySpans![0]!;
    // erster Arm liegt auf y = 0; die Spanne endet an der Außenecke (Ende der Mittellinie des Teilstücks)
    expect(sp.a.y).toBeCloseTo(0, 6);
    expect(sp.b.y).toBeCloseTo(0, 6);
    expect(Math.abs(sp.b.x - sp.a.x)).toBeCloseTo(10.5, 6);
    near(sp.b, a.centerline[1]!);
  });
});

describe('rectifySpans: schiefe Knicke drehen Spannen auf späteren Schenkeln mit', () => {
  it('Spanne auf dem zweiten Schenkel liegt nach dem Geraderichten wieder auf dessen Achse', () => {
    const d = (84 * Math.PI) / 180;
    const K = { x: 30, y: 0 };
    const dB = { x: Math.cos(d), y: Math.sin(d) };
    const at = (s: number) => ({ x: K.x + dB.x * s, y: K.y + dB.y * s });
    const bl = block([{ x: 0, y: 0 }, K, at(40)], { width: 12, partySpans: [{ side: 'right', a: at(15), b: at(26) }, { side: 'left', a: { x: 5, y: 0 }, b: { x: 15, y: 0 } }] });
    const r = rectifyBends(bl)!;
    expect(r).not.toBeNull();
    const out = rectifySpans(bl.partySpans, bl.centerline, r.bends)!;
    // erster Schenkel unverändert
    expect(out[1]).toEqual(bl.partySpans![1]);
    // zweiter Schenkel: auf der gerade gerichteten Achse (x = const), Länge erhalten
    const [p, q] = [out[0]!.a, out[0]!.b];
    const c = r.block.centerline;
    const ab = { x: c[2]!.x - c[1]!.x, y: c[2]!.y - c[1]!.y };
    const l = Math.hypot(ab.x, ab.y);
    const off = (z: PtM) => Math.abs((ab.x * (z.y - c[1]!.y) - ab.y * (z.x - c[1]!.x)) / l);
    expect(off(p)).toBeLessThan(0.01);
    expect(off(q)).toBeLessThan(0.01);
    expect(Math.hypot(q.x - p.x, q.y - p.y)).toBeCloseTo(11, 6);
    // und erreicht die Generator-Eingabe (rechte Seite, zweites Segment = Kante 1)
    const g = blockToGenInputs(bl, SN);
    expect(g.ok).toBe(true);
    if (!g.ok) return;
    const spans = g.parts.flatMap((pt) => pt.input.partyWallSpans ?? []);
    expect(spans.map((s) => s.edgeIndex).sort()).toEqual([1, 4]);
  });
});

/** Rechteck-Riegel 40 × 12 m (Plan-mm), Kante 0 unten (Süd), 2 oben */
const riegel = (spans: GenInput['partyWallSpans']): GenInput => ({
  schemaVersion: 2,
  outline: { outer: [{ x: 0, y: 0 }, { x: 40_000, y: 0 }, { x: 40_000, y: 12_000 }, { x: 0, y: 12_000 }] },
  northDeg: 0,
  ...(spans ? { partyWallSpans: spans } : {}),
  state: 'SN', funding: 'free', mode: 'standard',
  building: { storeys: 5, storeyHeight: 3000, slabThickness: 250, topFloorFFL: 13_000 },
  mix: [{ unitType: '2Zi', share: 0.3 }, { unitType: '3Zi', share: 0.4 }, { unitType: '4Zi', share: 0.3 }],
  preset: 'Default', nVariants: 4, seed: 20261118, effort: 'fast', exploration: false,
} as GenInput);

describe('Plattenanalyse: Trennwand-Spanne als eigenes Fassadenstück', () => {
  const P = makeProfileView('SN');

  it('ohne Spannen unverändert; mit Spanne in der Kantenmitte drei Stücke, das längste behält die ID', () => {
    const base = analysePlate(riegel(undefined), P).facades;
    const span: Vec2[] = [{ x: 14_500, y: 12_000 }, { x: 25_500, y: 12_000 }];
    const fs = analysePlate(riegel([{ edgeIndex: 2, a: span[0]!, b: span[1]! }]), P).facades;
    expect(fs.length).toBe(base.length + 2);
    const top = base.find((f) => f.sourceEdgeIndex === 2)!;
    const pieces = fs.filter((f) => f.sourceEdgeIndex === 2);
    expect(pieces).toHaveLength(3);
    const tw = pieces.filter((f) => f.tags.includes('noWindows'));
    expect(tw).toHaveLength(1);
    expect(tw[0]!.id).toBe(`${top.id}:tw:0`);
    // auf das Raster nach außen gerundet: 14,5 → 14,5 / 25,5 → 25,5 (Vielfache von 125 mm)
    const xs = [tw[0]!.seg.a.x, tw[0]!.seg.b.x].sort((p, q) => p - q);
    expect(xs).toEqual([14_500, 25_500]);
    // längstes offenes Stück behält die ID; übrige Kanten unverändert
    const open = pieces.filter((f) => !f.tags.includes('noWindows'));
    expect(open.map((f) => f.id).sort()).toEqual([top.id, `${top.id}:r:0`].sort());
    for (const f of base.filter((x) => x.sourceEdgeIndex !== 2)) expect(fs.find((x) => x.id === f.id)).toEqual(f);
    // Innenlinien der Stücke überlappen nicht (keine Wandzugabe an der Trennstelle)
    const half = wallHalfOf(P);
    const lines = pieces.map((f) => facadeInnerLine(f, half)).sort((p, q) => p.lo - q.lo);
    for (let i = 1; i < lines.length; i++) expect(lines[i]!.lo).toBe(lines[i - 1]!.hi);
  });

  it('Spanne am Kantenende: kurzer Rest (< 0,625 m) gehört zur Spanne', () => {
    const fs = analysePlate(riegel([{ edgeIndex: 2, a: { x: 29_600, y: 12_000 }, b: { x: 39_700, y: 12_000 } }]), P).facades;
    const pieces = fs.filter((f) => f.sourceEdgeIndex === 2);
    expect(pieces).toHaveLength(2);
    const tw = pieces.find((f) => f.tags.includes('noWindows'))!;
    expect(Math.max(tw.seg.a.x, tw.seg.b.x)).toBe(Math.max(...fs.filter((f) => f.sourceEdgeIndex === 2).flatMap((f) => [f.seg.a.x, f.seg.b.x])));
  });
});

interface FloorLike { units: { windows: { center: Vec2; roughWidth: number; wallId: string }[]; freisitz: { rect: { x0: number; y0: number; x1: number; y1: number } }[] }[] }

/** Fenster und Freisitze einer Variante an der Fassadenachse y = lineY zwischen x0 und x1 (LOCAL = Plan bei achsparallelem Riegel) */
function openingsInSpan(floor: FloorLike, lineY: number, x0: number, x1: number): string[] {
  const out: string[] = [];
  for (const u of floor.units) {
    for (const w of u.windows) if (Math.abs(w.center.y - lineY) <= 400 && w.center.x + w.roughWidth / 2 > x0 && w.center.x - w.roughWidth / 2 < x1) out.push(`Fenster ${w.wallId} @${w.center.x}`);
    for (const f of u.freisitz) if (f.rect.y1 >= lineY - 400 && f.rect.x1 > x0 && f.rect.x0 < x1) out.push(`Freisitz ${f.rect.x0}–${f.rect.x1}`);
  }
  return out;
}

describe('Generator: keine Fenster an der Stoßspanne (synthetischer Spänner, Wohnräume an der Stoßseite)', () => {
  // durchlaufender Block 24 m, Nachbar (12 m) stößt mittig an seine Nordseite (Hof links); Adapterpfad wie auf dem Server
  const input = () => {
    const bs = blocksOfBuilding({
      footprint: { type: 'polyline', width: 12 },
      detailing: { type: 'detailed', blocks: [mk([{ x: 0, y: 0 }, { x: 24, y: 0 }]), mk([{ x: 12, y: 6 }, { x: 12, y: 30 }])] },
      transformation: { rotation: 0 },
    });
    const a = blockToGenInput(bs[0]!, { state: 'SN', effort: 'fast', nVariants: 3, seed: 20261118 });
    if (!a.ok) throw new Error(a.reason_de);
    return a.input;
  };
  const run = (inp: GenInput) => generate(inp, { caches: newCaches() } as never) as unknown as { variants: { floor: FloorLike; flags: { exploration: boolean } }[] };
  // Achse der Nordfassade: y = 12 000 − halbe Außenwand; Spanne x = 6 … 18 m
  const SPAN = [6_000, 18_000] as const;

  it('Eingabe: Stoßspanne auf der Nordkante', () => {
    expect(input().partyWallSpans).toEqual([{ edgeIndex: 2, a: { x: SPAN[0], y: 12_000 }, b: { x: SPAN[1], y: 12_000 } }]);
  });

  // ohne Spanne (Stand vor G2) liegen hier Fenster von Zimmern und Bad (Messung 18.11.2026: 8 Fenster in 3 Varianten)
  it('mit Spanne: keine Fenster/Freisitze dort, regelkonforme Pläne bleiben', () => {
    const res = run(input());
    expect(res.variants.filter((v) => !v.flags.exploration).length).toBeGreaterThan(0);
    for (const v of res.variants) expect(openingsInSpan(v.floor, 11_825, SPAN[0], SPAN[1])).toEqual([]);
  }, 600_000);
});

describe('Generator: Laubengang-Stoß (Regel LG-2, erster Arm der 87°-Ecke)', () => {
  const fixture = JSON.parse(readFileSync(fileURLToPath(new URL('./__fixtures__/lg-corner-arm-a-87deg.input.json', import.meta.url)), 'utf8')) as GenInput;
  const run = (spans: GenInput['partyWallSpans']) =>
    generate({ ...fixture, pipeline: 'v2', ...(spans ? { partyWallSpans: spans } : {}) }, { caches: newCaches() } as never) as unknown as { variants: { floor: FloorLike; flags: { exploration: boolean } }[] };
  const winsOf = (f: FloorLike) => f.units.map((u) => u.windows.map((w) => `${w.center.x},${w.center.y}`).sort().join(' '));

  it('Stoß an der Galerieseite (letzte 10 m): Plan unverändert', () => {
    const before = run(undefined).variants[0]!;
    const after = run([{ edgeIndex: 2, a: { x: 18_875, y: 10_000 }, b: { x: 28_875, y: 10_000 } }]).variants[0]!;
    expect(after.flags.exploration).toBe(false);
    expect(winsOf(after.floor)).toEqual(winsOf(before.floor));
  }, 600_000);

  it('Stoß an der Gartenseite (Galerie gewechselt, Nutzerfall): kein Fenster und kein Freisitz an der Trennwand', () => {
    const res = run([{ edgeIndex: 0, a: { x: 18_875, y: 0 }, b: { x: 28_875, y: 0 } }]);
    expect(res.variants.length).toBeGreaterThan(0);
    // Achse der Gartenfassade y = 175; ein Aufenthaltsraum ohne Fenster macht die Variante zur Erkundung (nicht ausgeliefert)
    for (const v of res.variants) {
      for (const u of v.floor.units) {
        for (const w of u.windows) expect(Math.abs(w.center.y - 175) <= 400 && w.center.x + w.roughWidth / 2 > 18_875).toBe(false);
        for (const fs of u.freisitz) expect(fs.rect.y0 <= 575 && fs.rect.x1 > 18_875).toBe(false);
      }
    }
  }, 600_000);
});

describe('Galerie vor einer geteilten Kante (Bench lg-block-t10.5 b2)', () => {
  it('jedes Kantenstück bekommt seine eigene Galerie-Pseudofassade; das offene behält die ID ohne noWindows', () => {
    const P = makeProfileView('SN');
    const fs = analysePlate(riegel([{ edgeIndex: 2, a: { x: 0, y: 12_000 }, b: { x: 10_500, y: 12_000 } }]), P).facades;
    const gal = { id: 'circ:gallery:0', kind: 'GALLERY', rect: { x0: 175, y0: 10_325, x1: 20_000, y1: 11_825 } } as never;
    const out = galleryFacades([gal], fs, 350);
    expect(out).toHaveLength(2);
    const open = out.find((f) => f.id === 'galfac:circ:gallery:0')!;
    expect(open.tags.includes('noWindows')).toBe(false);
    expect(Math.min(open.seg.a.x, open.seg.b.x)).toBe(10_500);
    const tw = out.find((f) => f.id !== open.id)!;
    expect(tw.tags).toContain('noWindows');
    expect([Math.min(tw.seg.a.x, tw.seg.b.x), Math.max(tw.seg.a.x, tw.seg.b.x)]).toEqual([175, 10_500]);
    // ohne Spanne: eine Pseudofassade über die ganze Galerie (unverändert)
    expect(galleryFacades([gal], analysePlate(riegel(undefined), P).facades, 350)).toHaveLength(1);
  });
});
