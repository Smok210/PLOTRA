// Grundrissblatt im Bericht (Nutzer 26.11.2026): generierter Grundriss mit Möbeln, weißen Wänden und Räumen in der Farbe ihrer
// Wohnung. PM_SVG_OUT=<Ordner> schreibt das Blatt zusätzlich als SVG (Sichtprüfung).
import { describe, expect, it } from 'vitest';
import { render } from 'svelte/server';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import DetailedPlanFigure from './DetailedPlanFigure.svelte';
import { unitTypeColor } from '../lib/scene/SceneView';
import { ZI_TO_UNIT, type FpVariant } from '../lib/workspace/floorPlanDto';
import type { BuildingObject } from '../lib/types';

const v = JSON.parse(readFileSync(new URL('../lib/workspace/__fixtures__/planModel-zeile-neustadt.json', import.meta.url), 'utf8')) as FpVariant;
const defaults = { rank: 0, aborted: false, walls: [], doors: [], windows: [], cores: [], shafts: [], circulation: [], metrics: { bgfM2: 0, wohnflaecheM2: 0, effizienz: 0, wohnungen: 0, mix: {} }, grade: 'A', findings: [], conform: true };
const variant = { ...defaults, ...v } as FpVariant;
const building = { id: 'b', transformation: { position: { x: 0, y: 0 }, rotation: 0 } } as unknown as BuildingObject;

describe('DetailedPlanFigure: Grundriss im Bericht', () => {
  it('Möbel, weiße Wände, Räume in Wohnungsfarbe', () => {
    const body = render(DetailedPlanFigure, { props: { building, items: [{ blockIndex: 0, variant }], order: [] } }).body;
    expect(body).toContain('class="fp-symbol'); // Möbel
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
