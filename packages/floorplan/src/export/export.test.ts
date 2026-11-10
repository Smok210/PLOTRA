import { describe, expect, it } from 'vitest';
import { DXF_LAYERS, type ExportOptions, type Variant } from '@/model';
import { makeVariantZ2 } from '../../test/fixtures/builders';
import {
  CSV_HEADERS, buildDrawModel, defaultExportOptions, drawModelToDxf, dxfNum, dxfText, exportFilename, exportVariant,
  inferState, pngSize, roomLabel, toCsvFindings, toCsvRooms, toCsvUnits, toDxf, toJson, toPng, toSvg, toSvgString,
} from './index';

const OPTS: ExportOptions = defaultExportOptions('dxf');
const CTX = { isoDate: '2026-10-30' };
const draw = (v: Variant, frame: 'plan' | 'local' = 'plan') =>
  buildDrawModel(v, { frame, includeFurniture: true, includeGraphs: true, includeAxisGrid: true, labels: true });

describe('drawModel', () => {
  it('is deterministic and covers every room, wall and door', () => {
    const v = makeVariantZ2();
    const a = draw(v);
    const b = draw(makeVariantZ2());
    expect(JSON.stringify(a)).toBe(JSON.stringify(b));
    const roomIds = v.floor.units.flatMap((u) => u.rooms.map((r) => r.id));
    for (const id of roomIds) expect(a.primitives.some((p) => p.style === 'room' && p.elementId === id)).toBe(true);
    const doorIds = v.floor.units.flatMap((u) => u.doors.map((d) => d.id));
    for (const id of doorIds) {
      expect(a.primitives.some((p) => p.style === 'door' && p.elementId === id)).toBe(true);
      expect(a.primitives.some((p) => p.style === 'doorSwing' && p.elementId === id)).toBe(true);
    }
    const ids = new Set(a.primitives.map((p) => p.id));
    expect(ids.size).toBe(a.primitives.length);
  });

  it('uses integer mm and only known layers', () => {
    const dm = draw(makeVariantZ2());
    const layers = new Set(Object.values(DXF_LAYERS) as string[]);
    for (const p of dm.primitives) {
      expect(layers.has(p.layer)).toBe(true);
      for (const q of p.pts) {
        expect(Number.isInteger(q.x)).toBe(true);
        expect(Number.isInteger(q.y)).toBe(true);
      }
    }
    // outline 25 × 13 m (+ loggias south of the outline, axis grid overhang)
    expect(dm.bbox.x1 - dm.bbox.x0).toBeGreaterThanOrEqual(25000);
    expect(dm.bbox.y1 - dm.bbox.y0).toBeGreaterThanOrEqual(13000);
  });

  it("frame 'plan' rotates the bbox back (90°)", () => {
    const v = makeVariantZ2();
    const local = buildDrawModel(v, { frame: 'local', includeFurniture: false, includeGraphs: false, includeAxisGrid: false, labels: false });
    v.floor.frameRotationDeg = 90;
    v.floor.frameOrigin = { x: 0, y: 0 };
    const plan = buildDrawModel(v, { frame: 'plan', includeFurniture: false, includeGraphs: false, includeAxisGrid: false, labels: false });
    const lw = local.bbox.x1 - local.bbox.x0;
    const lh = local.bbox.y1 - local.bbox.y0;
    expect(plan.bbox.x1 - plan.bbox.x0).toBe(lh);
    expect(plan.bbox.y1 - plan.bbox.y0).toBe(lw);
    // rotation by +90° about the origin: x' = −y
    expect(plan.bbox.x1).toBe(-local.bbox.y0);
    expect(plan.frame).toBe('plan');
  });

  it('cuts wall gaps for doors and windows', () => {
    const v = makeVariantZ2();
    const dm = buildDrawModel(v, { frame: 'local', includeFurniture: false, includeGraphs: false, includeAxisGrid: false, labels: false });
    const southWall = v.floor.walls.find((w) => w.id.includes('outer') && w.a.y === w.b.y && w.a.y < 1000)!;
    const pieces = dm.primitives.filter((p) => p.elementId === southWall.id);
    const winOnSouth = v.floor.units.flatMap((u) => u.windows).filter((w) => w.wallId === southWall.id).length;
    expect(winOnSouth).toBeGreaterThan(0);
    expect(pieces.length).toBeGreaterThan(1);
  });

  it('roomLabel uses de-DE formatting', () => {
    const r = makeVariantZ2().floor.units[0]!.rooms.find((x) => x.type === 'SCHLAFEN')!;
    expect(roomLabel(r)).toMatch(/^Schlafen\n\d+,\d{2} m²$/);
  });
});

describe('DXF', () => {
  it('number and text encoding', () => {
    expect(dxfNum(-0)).toBe('0');
    expect(dxfNum(12.5)).toBe('12.5');
    expect(dxfNum(1 / 3)).toBe('0.333333');
    expect(dxfText('Wohnküche 14,25 m²')).toBe('Wohnk\\U+00FCche 14,25 m\\U+00B2');
  });

  it('is R12 with mm units, all layers and closed sections', () => {
    const a = toDxf(makeVariantZ2(), { ...OPTS, ...CTX });
    const s = a.data as string;
    expect(a.filename).toBe('BKG-H_V01_SN_2026-10-30.dxf');
    expect(s).toContain('$ACADVER\n  1\nAC1009');
    expect(s).toContain('$INSUNITS\n 70\n4');
    for (const l of Object.values(DXF_LAYERS)) expect(s).toContain(`  2\n${l}\n`);
    expect(s.match(/\n {2}0\nSECTION\n/g)?.length ?? 0).toBe(2); // HEADER is first (no leading \n)
    expect(s.startsWith('  0\nSECTION\n  2\nHEADER')).toBe(true);
    expect(s.trimEnd().endsWith('EOF')).toBe(true);
    // every POLYLINE is terminated
    expect((s.match(/\nPOLYLINE\n/g) ?? []).length).toBe((s.match(/\nSEQEND\n/g) ?? []).length);
    // pure ASCII
    expect([...s].every((ch) => ch === '\n' || (ch >= ' ' && ch <= '~'))).toBe(true);
    expect(s).toContain('ARC');
    expect(s).toContain('TEXT');
  });

  it('snapshot of makeVariantZ2()', async () => {
    const dm = draw(makeVariantZ2());
    await expect(drawModelToDxf(dm)).toMatchFileSnapshot('./__snapshots__/variantZ2.dxf');
  });
});

describe('CSV', () => {
  it('headers, BOM, CRLF, umlauts', () => {
    const v = makeVariantZ2();
    const rooms = toCsvRooms(v, { ...defaultExportOptions('csv-rooms'), ...CTX });
    const s = rooms.data as string;
    expect(s.charCodeAt(0)).toBe(0xfeff);
    expect(s.slice(1).split('\r\n')[0]).toBe(CSV_HEADERS.rooms.join(';'));
    expect(s.slice(1, s.indexOf('\r\n'))).toBe('Wohnung;Raum;Typ;Fläche netto;WoFlV;Breite min;Fassade;Fensterfläche;Fensterquote');
    const bytes = new TextEncoder().encode(s);
    expect([bytes[0], bytes[1], bytes[2]]).toEqual([0xef, 0xbb, 0xbf]);
    expect(s).toContain('Fläche');
    const roomCount = v.floor.units.reduce((a, u) => a + u.rooms.length, 0);
    expect(s.trimEnd().split('\r\n').length).toBe(1 + roomCount);
    expect(rooms.filename).toBe('BKG-H_V01_SN_2026-10-30_raeume.csv');
    expect(rooms.mime).toContain('charset=utf-8');
    // decimal comma, no thousands separator
    expect(s).toMatch(/;\d+,\d{2};/);
  });

  it('units and findings headers', () => {
    const v = makeVariantZ2();
    const u = toCsvUnits([v, v], { ...defaultExportOptions('csv-units'), ...CTX }).data as string;
    expect(u.slice(1).split('\r\n')[0]).toBe('Variante;Wohnung;Typ;Personen;WoFlV;Förderdeckel;in Band;Score');
    expect(u.trimEnd().split('\r\n').length).toBe(1 + 2 * v.floor.units.length);
    const f = toCsvFindings(v, { ...defaultExportOptions('csv-findings'), ...CTX }).data as string;
    expect(f.slice(1).split('\r\n')[0]).toBe('Regel;Kategorie;Grundlage;Schwere;Status;Gemessen;Gefordert;Rechtsbezug;URL;geprüft');
    const nFindings = ['hard', 'warnings', 'info', 'notCheckable', 'passed'].reduce((a, k) => a + (v.report[k as 'hard'] as unknown[]).length, 0);
    expect(f.trimEnd().split('\r\n').length).toBe(1 + nFindings);
    expect(f).toContain('LBO-RETTUNGSWEG-35');
  });

  it("',' delimiter quotes cells with commas", () => {
    const v = makeVariantZ2();
    const s = toCsvRooms(v, { ...defaultExportOptions('csv-rooms'), csvDelimiter: ',', decimalComma: true }).data as string;
    expect(s).toMatch(/,"\d+,\d{2}",/);
  });
});

describe('SVG', () => {
  it('structure', () => {
    const v = makeVariantZ2();
    const s = toSvgString(draw(v), { pxPerM: 40 });
    expect(s.startsWith('<svg xmlns="http://www.w3.org/2000/svg"')).toBe(true);
    expect(s.trimEnd().endsWith('</svg>')).toBe(true);
    expect(s).toContain('class="s-room z-');
    expect(s).toContain('<path class="s-doorSwing"');
    expect(s).toContain('<tspan');
    expect(s).toContain('m²');
    const width = Number(/width="([\d.]+)"/.exec(s)![1]);
    expect(width).toBeGreaterThan(25 * 40);
    const svg = toSvg(v, { ...defaultExportOptions('svg'), ...CTX });
    expect(svg.mime).toBe('image/svg+xml');
    expect(svg.filename.endsWith('.svg')).toBe(true);
  });

  it('escapes XML', () => {
    const v = makeVariantZ2();
    v.floor.units[0]!.rooms[0]!.label_de = 'A & <B>';
    expect(toSvgString(draw(v))).toContain('A &amp; &lt;B&gt;');
  });
});

describe('PNG, JSON, filename, dispatcher', () => {
  it('PNG rejects outside the browser; size is clamped', async () => {
    await expect(toPng(makeVariantZ2(), { ...defaultExportOptions('png') })).rejects.toThrow(/nur im Browser/);
    const s = pngSize(200_000, 100_000, 50);
    expect(s.w).toBeLessThanOrEqual(8192);
    expect(s.w / s.h).toBeCloseTo(2, 2);
  });

  it('JSON is canonical and versioned', () => {
    const a = toJson(makeVariantZ2(), CTX);
    const b = toJson(makeVariantZ2(), CTX);
    expect(a.data).toBe(b.data);
    const parsed = JSON.parse(a.data as string) as { schemaVersion: number; variant: Variant };
    expect(parsed.schemaVersion).toBe(2);
    expect(parsed.variant.id).toBe('var:Z2:0');
    expect(a.filename).toBe('BKG-H_V01_SN_2026-10-30.json');
  });

  it('filename variants', () => {
    const v = makeVariantZ2();
    expect(inferState(v)).toBe('SN');
    v.rank = 3;
    expect(exportFilename(v, 'dxf', '2026-10-30T12:00:00Z')).toBe('BKG-H_V03_SN_2026-10-30.dxf');
    expect(exportFilename(v, 'dxf', '', 'BY')).toBe('BKG-H_V03_BY.dxf');
    expect(exportFilename(v, '.svg', '2026-10-30', null)).toBe('BKG-H_V03_2026-10-30.svg');
  });

  it('exportVariant dispatches every format', async () => {
    const v = makeVariantZ2();
    for (const f of ['dxf', 'csv-rooms', 'csv-units', 'csv-findings', 'svg', 'json'] as const) {
      const a = await exportVariant(v, { ...defaultExportOptions(f), ...CTX });
      expect(a.filename.length).toBeGreaterThan(5);
      expect(typeof a.data).toBe('string');
    }
  });
});

describe('data sources (AP-12) and HWR label (RFC 011)', () => {
  const SRC = [
    {
      id: 'SDv3', title: 'Swiss Dwellings v3.0.0', creator: 'Archilyse AG / Standfest et al.', doi: '10.5281/zenodo.7788422',
      url: 'https://zenodo.org/records/7788422', licence: 'CC BY 4.0', licenceUrl: 'https://creativecommons.org/licenses/by/4.0/',
      modified_de: 'verdichtet', attribution_de: 'Swiss Dwellings v3.0.0, Archilyse AG, doi:10.5281/zenodo.7788422, Lizenz CC BY 4.0; verändert: verdichtet',
    },
  ];

  it('without sources every export is unchanged', () => {
    const v = makeVariantZ2();
    expect(toJson(v, CTX).data).toBe(toJson(v, { ...CTX, dataSources: [] }).data);
    expect(toDxf(v, { ...OPTS, ...CTX }).data).toBe(toDxf(v, { ...OPTS, ...CTX, dataSources: [] }).data);
  });

  it('JSON meta.dataSources, CSV comment line, DXF 999 comment', () => {
    const v = makeVariantZ2();
    const j = JSON.parse(toJson(v, { ...CTX, dataSources: SRC }).data as string) as { meta: { dataSources: typeof SRC } };
    expect(j.meta.dataSources[0]!.doi).toBe('10.5281/zenodo.7788422');
    const c = toCsvRooms(v, { ...defaultExportOptions('csv-rooms'), ...CTX, dataSources: SRC }).data as string;
    const lines = c.slice(1).split('\r\n');
    expect(lines[0]).toBe(`"# Datenquelle: ${SRC[0]!.attribution_de}"`);
    expect(lines[1]).toBe(CSV_HEADERS.rooms.join(';'));
    const d = toDxf(v, { ...OPTS, ...CTX, dataSources: SRC }).data as string;
    expect(d.startsWith('999\nDatenquelle: Swiss Dwellings v3.0.0')).toBe(true);
    expect(d).toContain('\\U+00E4ndert'); // "verändert", ASCII-escaped
    expect(d).toContain('  0\nSECTION\n  2\nHEADER');
    expect([...d].every((ch) => ch === '\n' || (ch >= ' ' && ch <= '~'))).toBe(true);
  });

  it('HWR rooms are stamped "HWR"', () => {
    const v = makeVariantZ2();
    const r = v.floor.units[0]!.rooms[0]!;
    r.variant = 'HWR';
    r.label_de = 'Abstellraum';
    expect(roomLabel(r).split('\n')[0]).toBe('HWR');
  });
});
