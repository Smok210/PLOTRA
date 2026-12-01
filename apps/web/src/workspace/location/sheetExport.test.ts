// Standort-Tool (Dok. 59): Blattexport – Planrand (Maßstab, Nordpfeil, OSM-Vermerk) kommt nicht doppelt aufs Blatt,
// Untertitel im Kopf ohne die Marke.
import { describe, expect, it } from 'vitest';
import { sheetSubtitle, withoutFurniture } from './sheetExport';

/** kleinstes DOM für withoutFurniture: Knoten mit Kindern, remove/insertBefore/nextSibling/querySelectorAll('.furniture') */
class Node0 {
  children: Node0[] = [];
  parentNode: Node0 | null = null;
  constructor(public cls = '') {}
  add(...n: Node0[]) {
    for (const c of n) this.insertBefore(c, null);
    return this;
  }
  get nextSibling(): Node0 | null {
    const p = this.parentNode;
    return p ? (p.children[p.children.indexOf(this) + 1] ?? null) : null;
  }
  remove() {
    const p = this.parentNode;
    if (p) p.children.splice(p.children.indexOf(this), 1);
    this.parentNode = null;
  }
  insertBefore(n: Node0, ref: Node0 | null) {
    n.remove();
    const i = ref ? this.children.indexOf(ref) : -1;
    if (i < 0) this.children.push(n);
    else this.children.splice(i, 0, n);
    n.parentNode = this;
    return n;
  }
  querySelectorAll(sel: string): Node0[] {
    const want = sel.replace(/^\./, '');
    return this.children.flatMap((c) => [...(c.cls === want ? [c] : []), ...c.querySelectorAll(sel)]);
  }
  names(): string[] {
    return this.children.map((c) => c.cls);
  }
}

describe('Blattexport', () => {
  it('Planrand-Gruppen beim Serialisieren entfernt, danach an derselben Stelle zurück', () => {
    const svg = new Node0('svg').add(new Node0('plan'), new Node0('furniture'), new Node0('pins'));
    const inner = new Node0('layer').add(new Node0('a'), new Node0('furniture'));
    svg.add(inner);
    const seen = withoutFurniture(svg as unknown as Element, () => [svg.names(), inner.names()]);
    expect(seen).toEqual([['plan', 'pins', 'layer'], ['a']]);
    expect(svg.names()).toEqual(['plan', 'furniture', 'pins', 'layer']);
    expect(inner.names()).toEqual(['a', 'furniture']);
  });
  it('auch bei einem Fehler wieder eingesetzt', () => {
    const svg = new Node0('svg').add(new Node0('furniture'), new Node0('plan'));
    expect(() =>
      withoutFurniture(svg as unknown as Element, () => {
        throw new Error('x');
      })
    ).toThrow('x');
    expect(svg.names()).toEqual(['furniture', 'plan']);
  });
  it('Untertitel: „Standortanalyse · Variante“, nicht die Marke', () => {
    expect(sheetSubtitle('Variante 1')).toBe('Location analysis · Variante 1');
    expect(sheetSubtitle()).toBe('Location analysis');
  });
});

describe('Blattinhalte: Legende und Kennzahlen', async () => {
  const { sheetFacts, sheetLegend } = await import('./sheetExport');
  const { sampleSiteMap } = await import('../../lib/workspace/__fixtures__/siteMap.sample');
  const { DEFAULT_PALETTE } = await import('../../lib/workspace/siteMapSheet');
  const { siteMapContext, terrainKey } = await import('../../lib/workspace/siteMapContext.svelte');
  const map = sampleSiteMap();
  const plan = { scale: 5000, wPx: 960, hPx: 820 };
  const st = { mode: 'walk' as const, groups: ['education', 'green'] as ('education' | 'green')[], sheets: ['use', 'ground'] as ('use' | 'ground')[] };
  const rendered = (has: Partial<{ dots: boolean; greenCase: boolean; contours: boolean; raster: boolean; hatch: boolean }> = {}) => ({
    svg: '',
    plan,
    palette: DEFAULT_PALETTE,
    uses: { residential: '#1', mixed: '#2', commercial: '#3', public: '#4', other: '#5' },
    has: { dots: false, greenCase: false, contours: false, raster: false, hatch: false, ...has }
  });

  it('Erreichbarkeit mit Luftlinien-Ringen: Legendenzeile und eine Kennzahl kumuliert unter den Minutenbändern', () => {
    const off = sheetFacts(map, 'reach', st);
    const on = sheetFacts(map, 'reach', { ...st, rings: true });
    expect(on).toHaveLength(off.length + 1);
    const row = on[3];
    expect(row.label).toMatch(/^Straight line up to 250 \/ 500 \/ 1.?000 m$/);
    const n = row.value.split(' / ').map((v) => Number(v.replace(/\D/g, '')));
    expect(n).toHaveLength(3);
    // kumuliert: nie abnehmend
    expect(n[0]).toBeLessThanOrEqual(n[1]);
    expect(n[1]).toBeLessThanOrEqual(n[2]);
    expect(sheetLegend(map, 'reach', rendered(), { ...st, rings: true }).some((i) => i.sym === 'ring')).toBe(true);
    expect(sheetLegend(map, 'reach', rendered(), st).some((i) => i.sym === 'ring')).toBe(false);
    // andere Ansichten kennen keine Ringe
    expect(sheetLegend(map, 'routes', rendered(), { ...st, rings: true }).some((i) => i.sym === 'ring')).toBe(false);
  });
  it('Wege: Weg zum Grün mit Einfassung, weiteres Ziel als Punkt', () => {
    const items = sheetLegend(map, 'routes', rendered({ dots: true }), st);
    const green = items.find((i) => i.sym === 'route' && i.color === DEFAULT_PALETTE.groups.green);
    expect(green?.casing).toBe(DEFAULT_PALETTE.greenCase);
    expect(items.filter((i) => i.casing)).toHaveLength(1);
    expect(items.some((i) => i.sym === 'dot' && i.label === 'Further destination' && i.color === DEFAULT_PALETTE.ink2)).toBe(true);
    expect(sheetLegend(map, 'routes', rendered(), st).some((i) => i.label === 'Further destination')).toBe(false);
  });
  it('Schichten: Höhenlinie, Kartenbild statt Schraffur; Höhenunterschied aus dem nachgeladenen Höhenmodell', () => {
    const items = sheetLegend(map, 'layers', rendered({ contours: true, raster: true, hatch: true }), st);
    expect(items.map((i) => i.sym)).toContain('contour');
    expect(items.map((i) => i.sym)).toContain('raster');
    expect(items.map((i) => i.sym)).not.toContain('hatch');
    expect(sheetLegend(map, 'layers', rendered({ hatch: true }), st).map((i) => i.sym)).toContain('hatch');
    const m2 = structuredClone(map);
    m2.base.contours = [];
    m2.layers.terrainRange = undefined;
    siteMapContext.terrain = { [terrainKey(m2.base.origin)]: { contours: [], range: 20.24, min: 100, max: 120.24, interval: 2 } };
    try {
      expect(sheetFacts(m2, 'layers', st).find((f) => f.label === 'Height difference')?.value).toBe('20.2 m');
    } finally {
      siteMapContext.terrain = {};
    }
  });
});
