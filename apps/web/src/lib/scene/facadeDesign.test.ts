import { describe, expect, it } from 'vitest';
import { FACADE_MATS, FACADE_STYLES, WALL_REF, anchorAs, anchorAt, anchorTo, cleanParts, designPrompt, groupKey, resolveDesign, resolveParts, roundWindowParts, type SymPart } from './facadeDesign';
import { composeFacade, type FacadeLayout, type FormatStats } from './facade3d';

const flags = { guard: false, sill: true };

describe('Fenstersymbole', () => {
  it('Anker: Anfang, Ende, Anteil – Wechsel der Art hält die Lage', () => {
    expect(anchorAt({ at: 'start', d: 0.06 }, 1.2)).toBeCloseTo(0.06);
    expect(anchorAt({ at: 'end', d: -0.06 }, 1.2)).toBeCloseTo(1.14);
    expect(anchorAt({ at: 'frac', d: 0.5 }, 1.2)).toBeCloseTo(0.6);
    const a = anchorAs({ at: 'start', d: 0.3 }, 'end', 1.2);
    expect(a).toEqual({ at: 'end', d: expect.closeTo(-0.9, 6) });
    expect(anchorAt(anchorTo({ at: 'frac', d: 0 }, 0.3, 1.2), 2.4)).toBeCloseTo(0.6);
  });

  it('ein Symbol passt auf alle Formate der Gruppe: Rahmen bleibt 6 cm, Glas füllt die Öffnung', () => {
    const parts = FACADE_STYLES[0]!.groups['window:m']!;
    for (const [W, H] of [[1.01, 1.38], [1.51, 1.38], [1.76, 2.26]] as const) {
      const bx = resolveParts(parts, W, H, 0.16, flags);
      const glass = bx.find((b) => b.part.mat === 'glass')!;
      expect(glass.x1 - glass.x0).toBeCloseTo(W);
      expect(glass.z1 - glass.z0).toBeCloseTo(H);
      const right = bx.find((b) => b.part.name === 'Frame right')!;
      expect(right.x1).toBeCloseTo(W);
      expect(right.x1 - right.x0).toBeCloseTo(0.06);
      // Pfosten erst ab 1,4 m, gleichmäßig geteilt
      const mull = bx.filter((b) => b.part.repeat);
      expect(mull.length).toBe(W < 1.4 ? 0 : Math.max(2, Math.round(W / 1.1)) - 1);
    }
  });

  it('Absturzsicherung nur bei bodentiefen Öffnungen ohne Balkon, Fensterbank nur mit Brüstung', () => {
    const parts = FACADE_STYLES[0]!.groups['french:m']!;
    expect(resolveParts(parts, 1.2, 2.2, 0.16, { guard: false, sill: false }).some((b) => b.part.when === 'guard')).toBe(false);
    expect(resolveParts(parts, 1.2, 2.2, 0.16, { guard: true, sill: false }).some((b) => b.part.when === 'guard')).toBe(true);
    const win = FACADE_STYLES[0]!.groups['window:m']!;
    expect(resolveParts(win, 1.2, 1.4, 0.16, { guard: false, sill: false }).some((b) => b.part.when === 'sill')).toBe(false);
  });

  it('Seitenansicht schräg: Markise steht unten weiter vor als oben', () => {
    const aw = FACADE_STYLES.find((s) => s.id === 'awning')!.groups['window:m']!.find((p) => p.name === 'Awning')!;
    const [b] = resolveParts([aw], 1.2, 1.4, 0.16, flags);
    expect(b!.y0).toBeGreaterThan(b!.yt0 + 0.4);
  });

  it('Gruppen: Fenster nach Breite, übrige Arten je eine', () => {
    expect(groupKey('window', 0.89)).toBe('window:s');
    expect(groupKey('window', 1.26)).toBe('window:m');
    expect(groupKey('french', 2.4)).toBe('french:l');
    expect(groupKey('entrance', 1.4)).toBe('entrance');
  });

  it('alle Stile: jede Gruppe hat Bauteile mit bekanntem Material', () => {
    const ids = new Set(FACADE_MATS.map((m) => m.id));
    for (const st of FACADE_STYLES) {
      expect(ids.has(st.wall) && ids.has(st.roof)).toBe(true);
      for (const [g, parts] of Object.entries(st.groups)) {
        expect(parts.length, `${st.id}/${g}`).toBeGreaterThan(3);
        for (const p of parts) expect(ids.has(p.mat), `${st.id}/${g}/${p.name}`).toBe(true);
      }
    }
  });

  it('gespeicherte Gestaltung: eigene Gruppen ersetzen den Stil, Unbrauchbares fällt weg, Werte bleiben in Grenzen', () => {
    const own: SymPart = { id: 'a', name: 'Blende', mat: 'gibt-es-nicht', x: [{ at: 'start', d: 0 }, { at: 'end', d: 0 }], z: [{ at: 'end', d: 0 }, { at: 'end', d: 0.2 }], y: [{ at: 'end', d: 0 }, { at: 'end', d: 0.05 }] };
    const d = resolveDesign({ style: 'brick', reveal: 9, parapet: -3, wall: 'nope', groups: { 'window:m': [own, { kaputt: true } as unknown as SymPart], unbekannt: [own] } });
    expect(d.style).toBe('brick');
    expect(d.reveal).toBe(0.5);
    expect(d.parapet).toBe(0);
    expect(d.wall).toBe('brick_red');
    expect(d.groups['window:m']).toHaveLength(1);
    expect(d.groups['window:m']![0]!.mat).toBe('frame'); // unbekanntes Material → Standard
    expect(d.custom.has('window:m')).toBe(true);
    expect('unbekannt' in d.groups).toBe(false);
    expect(d.groups['window:s']).toBe(FACADE_STYLES.find((s) => s.id === 'brick')!.groups['window:s']);
    expect(cleanParts('x')).toBeNull();
    expect(resolveDesign(null).style).toBe('render');
    expect(designPrompt(d)).toContain('red clinker brick');
  });

  it('Formate je Gruppe werden über alle Geschosse gezählt', () => {
    const outline = [{ x: 0, y: 0 }, { x: 20, y: 0 }, { x: 20, y: 12 }, { x: 0, y: 12 }];
    const layout: FacadeLayout = {
      outline,
      openings: [
        { kind: 'window', a: { x: 3, y: 0 }, b: { x: 4.26, y: 0 }, n: { x: 0, y: -1 }, sill: 0.9, height: 1.38 },
        { kind: 'window', a: { x: 8, y: 0 }, b: { x: 9.26, y: 0 }, n: { x: 0, y: -1 }, sill: 0.9, height: 1.38 },
        { kind: 'french', a: { x: 12, y: 0 }, b: { x: 12.9, y: 0 }, n: { x: 0, y: -1 }, sill: 0, height: 2.26 },
      ],
      freisitze: [], cores: [], galleries: [], facadeEdges: [], source: 'variant',
    };
    const stats: FormatStats = new Map();
    const floors = [0, 3, 6].map((z) => ({ z, h: 3, commercial: false }));
    const edges = outline.map((p, i) => [p, outline[(i + 1) % 4]!] as [typeof p, typeof p]);
    composeFacade([{ layout, floors, edges, flatRoof: true }], resolveDesign(null), {}, stats);
    expect([...stats.keys()].sort()).toEqual(['french:s', 'window:m']);
    expect([...stats.get('window:m')!.values()]).toEqual([{ w: expect.closeTo(1.26, 5), h: expect.closeTo(1.38, 5), sill: expect.closeTo(0.9, 5), count: 6 }]);
  });

  it('Rundfenster: Wandfüllung mit rundem Ausschnitt im Wandmaterial, Glas als Scheibe; Geländerart aus dem Stil', () => {
    const outline = [{ x: 0, y: 0 }, { x: 20, y: 0 }, { x: 20, y: 12 }, { x: 0, y: 12 }];
    const layout: FacadeLayout = { outline, openings: [{ kind: 'window', a: { x: 3, y: 0 }, b: { x: 4.2, y: 0 }, n: { x: 0, y: -1 }, sill: 0.9, height: 1.2 }], freisitze: [], cores: [], galleries: [], facadeEdges: [], source: 'variant' };
    const edges = outline.map((p, i) => [p, outline[(i + 1) % 4]!] as [typeof p, typeof p]);
    const design = resolveDesign({ style: 'brick', groups: { 'window:m': roundWindowParts() } });
    expect(design.groups['window:m']![0]!.mat).toBe(WALL_REF);
    expect(design.railing).toBe('bars');
    const closed = composeFacade([{ layout: { ...layout, openings: [] }, floors: [{ z: 0, h: 3, commercial: false }], edges, flatRoof: false }], design);
    const m = composeFacade([{ layout, floors: [{ z: 0, h: 3, commercial: false }], edges, flatRoof: false }], design);
    // Fläche der zusätzlichen Wanddreiecke in der Außenebene (Tiefe = Laibung): Rechteck − Kreis, beide Drehrichtungen
    const T = design.reveal;
    const frontArea = (tri: number[]) => {
      let a = 0;
      for (let i = 0; i < tri.length; i += 9) {
        const zs = [tri[i + 2]!, tri[i + 5]!, tri[i + 8]!];
        if (!zs.every((z) => Math.abs(z - T) < 1e-6)) continue;
        const [x0, y0, x1, y1, x2, y2] = [tri[i]!, tri[i + 1]!, tri[i + 3]!, tri[i + 4]!, tri[i + 6]!, tri[i + 7]!];
        a += Math.abs((x1 - x0) * (y2 - y0) - (x2 - x0) * (y1 - y0)) / 2;
      }
      return a;
    };
    const extra = frontArea(m.brick_red!) - frontArea(closed.brick_red!);
    // geschlossene Wand minus Öffnung plus Füllung (doppelt gezählt): −1,44 + 2 · (1,44 − π · 0,36)
    expect(extra).toBeCloseTo(-1.44 + 2 * (1.44 - Math.PI * 0.36), 1);
    expect(m.glass!.length).toBeGreaterThan(0);
  });
});

