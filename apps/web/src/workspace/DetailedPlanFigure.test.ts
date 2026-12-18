// Grundrissblatt im Bericht (Nutzer 26.11.2026): generierter Grundriss mit Möbeln, weißen Wänden und Räumen in der Farbe ihrer
// Wohnung. PM_SVG_OUT=<Ordner> schreibt das Blatt zusätzlich als SVG (Sichtprüfung).
import { describe, expect, it } from 'vitest';
import { render } from 'svelte/server';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import DetailedPlanFigure from './DetailedPlanFigure.svelte';
import { unitTypeColor } from '../lib/scene/SceneView';
import { formatNumber } from '../lib/util/math';
import { ZI_TO_UNIT, type FpVariant } from '../lib/workspace/floorPlanDto';
import type { BuildingObject } from '../lib/types';

const v = JSON.parse(readFileSync(new URL('../lib/workspace/__fixtures__/planModel-zeile-neustadt.json', import.meta.url), 'utf8')) as FpVariant;
const defaults = { rank: 0, aborted: false, walls: [], doors: [], windows: [], cores: [], shafts: [], circulation: [], metrics: { bgfM2: 0, wohnflaecheM2: 0, effizienz: 0, wohnungen: 0, mix: {} }, grade: 'A', findings: [], conform: true };
const variant = { ...defaults, ...v } as FpVariant;
const building = { id: 'b', transformation: { position: { x: 0, y: 0 }, rotation: 0 } } as unknown as BuildingObject;

describe('DetailedPlanFigure: Grundriss im Bericht', () => {
  it('vereinfacht: ohne Möbel, Räume in Wohnungsfarbe, je Wohnung Zimmerzahl und Fläche', () => {
    const body = render(DetailedPlanFigure, { props: { building, items: [{ blockIndex: 0, variant }], order: [] } }).body;
    expect(body).not.toContain('class="fp-symbol'); // keine Möbel
    for (const u of variant.units) expect(body).toContain(`${formatNumber(u.woflvM2, 1)} m²`);
    expect(body).not.toContain('NaN');
    const colors = new Set(variant.units.map((u) => unitTypeColor(ZI_TO_UNIT[u.unitType], [])));
    for (const c of colors) expect(body).toContain(`fill="${c}"`);
    const out = process.env.PM_SVG_OUT;
    if (out) {
      mkdirSync(out, { recursive: true });
      writeFileSync(`${out}/grundrissblatt.svg`, body.replace(/<!--[^>]*-->/g, '').replace('<svg', '<svg xmlns="http://www.w3.org/2000/svg" width="1200"'));
    }
  });
});

describe('DetailedPlanFigure: Farben und Tiefe (Nutzer 17.12.2026)', () => {
  const items = [{ blockIndex: 0, variant }];
  const order = ['Studio', '1-bed', '2-bed', '3-bed', '4-bed'];
  const html = (p: Record<string, unknown>) => render(DetailedPlanFigure, { props: { building, items, order, ...p } as never }).body;
  it('Schema (Nutzer 18.12.2026): nur Außen-, Kern- und Wohnungstrennwände, ohne Innentüren', () => {
    const full = render(DetailedPlanFigure, { props: { building, items: [{ blockIndex: 0, variant }], order: [], labels: 'none', colors: 'none' } }).body;
    const schema = render(DetailedPlanFigure, { props: { building, items: [{ blockIndex: 0, variant }], order: [], labels: 'none', colors: 'none', schematic: true } }).body;
    const doors = (b: string) => (b.match(/class="fp-door/g) ?? []).length;
    const walls = (b: string) => (b.match(/<path data-fp="[^"]+"[^>]*fill="#[0-9A-Fa-f]{6}" stroke="none"/g) ?? []).length;
    const all = ((variant.model ?? []) as unknown as { doors: { kind: string }[] }[]).flatMap((p) => p.doors);
    expect(all.some((d) => d.kind === 'innen')).toBe(true);
    // im Schema nur Wohnungseingänge und Freisitztüren
    expect(doors(schema)).toBe(all.filter((d) => d.kind !== 'innen').length);
    expect(doors(full)).toBeGreaterThan(doors(schema));
    expect(walls(schema)).toBeGreaterThan(0);
    expect(walls(schema)).toBeLessThan(walls(full));
    expect(schema).not.toContain('NaN');
  });
  it('Raumart färbt nach Raumtyp, ohne Farben bleibt alles weiß, Schema ohne Beschriftung', () => {
    const units = html({ colors: 'units' });
    const rooms = html({ colors: 'rooms', labels: 'rooms' });
    const none = html({ colors: 'none', labels: 'rooms' });
    const schema = html({ colors: 'units', labels: 'none', compact: true });
    const furn = html({ colors: 'rooms', labels: 'rooms', furniture: true });
    const col = unitTypeColor(ZI_TO_UNIT[variant.units[0]!.unitType], order);
    expect(units).toContain(`fill="${col}"`);
    expect(rooms).not.toEqual(units);
    expect(none).not.toContain(`fill="${col}" fill-opacity="1" stroke="${'#'}`);
    expect(schema).not.toMatch(/>[^<]*m²<\/text>/);
    expect(furn.length).toBeGreaterThan(rooms.length);
    const out = process.env.PM_SVG_OUT;
    if (out) {
      mkdirSync(out, { recursive: true });
      for (const [n, b] of Object.entries({ units, rooms, none, schema, furn })) writeFileSync(`${out}/plan-${n}.svg`, b.replace('<svg', '<svg xmlns="http://www.w3.org/2000/svg" width="1400" height="700"'));
    }
  });
});
