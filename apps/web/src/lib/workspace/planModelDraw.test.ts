import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { drawFromModel, wallPieces } from './planModelDraw';
import { parseFpModel, type FpDraw, type FpModel, type FpVariant, type PtM } from './floorPlanDto';
import { isEditableWall, wallChain, wallMoveRange } from './planWall';
import { applyPlanOps, toModel } from './planEdit';

type Fx = Pick<FpVariant, 'model' | 'drawing'> & { skewStage: number | null };
const fx = (name: string): Fx => JSON.parse(readFileSync(new URL(`./__fixtures__/${name}.json`, import.meta.url), 'utf8')) as Fx;
const dist = (a: PtM, b: PtM) => Math.hypot(a.x - b.x, a.y - b.y);
const pointIn = (p: PtM, ring: readonly PtM[]) => { let c = false; for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) { const a = ring[i], b = ring[j]; if (a.y > p.y !== b.y > p.y && p.x < ((b.x - a.x) * (p.y - a.y)) / (b.y - a.y) + a.x) c = !c; } return c; };
const edgeDist = (p: PtM, ring: readonly PtM[]) => Math.min(...ring.map((a, i) => { const b = ring[(i + 1) % ring.length]; const ex = b.x - a.x, ey = b.y - a.y, l2 = ex * ex + ey * ey; const t = l2 > 0 ? Math.max(0, Math.min(1, ((p.x - a.x) * ex + (p.y - a.y) * ey) / l2)) : 0; return Math.hypot(p.x - a.x - ex * t, p.y - a.y - ey * t); }));
const same = (a: readonly PtM[], b: readonly PtM[], tol: number) => a.length === b.length && a.every((p) => b.some((q) => dist(p, q) <= tol));

/** Einheitsrahmen: lokal = gebäudelokal */
const FRAME = { o: { x: 0, y: 0 }, ox: { x: 100, y: 0 }, oy: { x: 0, y: 100 } };
const model = (m: Partial<FpModel>): FpModel => ({ frame: FRAME, walls: [], doors: [], windows: [], furniture: [], balconies: [], rooms: [], ...m });
const CORE: FpDraw = { s: 'core', k: 'line', p: [{ x: 0, y: 0 }, { x: 1, y: 0 }] };

describe('wallPieces', () => {
  it('ohne Öffnung: ein Stück, beidseitig um die halbe Stärke verlängert', () => {
    expect(wallPieces(4, 0.2, [])).toEqual([[-0.1, 4.1]]);
  });
  it('Öffnungen teilen die Wand, überlappende Öffnungen zählen als eine', () => {
    expect(wallPieces(6, 0.2, [{ lo: 1, hi: 2 }, { lo: 1.5, hi: 2.5 }, { lo: 4, hi: 5 }])).toEqual([[-0.1, 1], [2.5, 4], [5, 6.1]]);
  });
  it('Öffnung bis ans Wandende lässt kein Reststück', () => {
    expect(wallPieces(3, 0.2, [{ lo: 2, hi: 3.1 }])).toEqual([[-0.1, 2]]);
  });
});

// Nutzer 29.11.2026: Fahrschacht-Schiebetüren und Treppenraumtür des Hochhauskerns sind nicht im Modell – sie kommen aus `drawing`
describe('drawFromModel: Kerntüren ohne Bauteil', () => {
  const unitDoor: FpDraw = { s: 'door', k: 'line', e: 'd1', p: [{ x: 5, y: 5 }, { x: 5, y: 6 }] };
  const liftDoor: FpDraw = { s: 'door', k: 'line', p: [{ x: 1, y: 2 }, { x: 2, y: 2 }] };
  it('mit Türverweisen in der Zeichnung: Tür ohne Verweis gehört zum Kern', () => {
    const out = drawFromModel({ model: [model({})], drawing: [CORE, unitDoor, liftDoor] })!;
    expect(out.core).toContainEqual(liftDoor);
    expect(out.core).not.toContainEqual(unitDoor);
  });
  it('ältere Zeichnung ohne jeden Türverweis: keine Kerntüren (sonst doppelt zum Modell)', () => {
    const out = drawFromModel({ model: [model({})], drawing: [CORE, liftDoor] })!;
    expect(out.core).not.toContainEqual(liftDoor);
  });
});

describe('drawFromModel: Geometrie am kleinen Modell', () => {
  // Wand längs x von (0,0) nach (4,0), 0,2 m stark; Raum r1 links (y > 0), r2 rechts
  const wall = { id: 'w1', a: [0, 0] as [number, number], b: [4, 0] as [number, number], thickness: 0.2, kind: 'innen' as const, tragend: false, roomLeft: 'r1', roomRight: 'r2' };
  const door = { id: 'd1', wallId: 'w1', t: 2, width: 1.01, height: 2.135, clearWidth: 0.935, clearHeight: 2.06, hinge: 'a' as const, swing: 'in' as const, swingInto: 'r1', kind: 'innen' as const, rooms: ['r1', 'r2'] as [string, string] };
  const draw = (m: Partial<FpModel>, drawing: FpDraw[] = [CORE]) => drawFromModel({ model: [model(m)], drawing })!;

  it('Tür: Angel an der Wandfläche der Aufschlagseite, Blatt senkrecht zur Wand, Bogen mit Radius = lichte Breite', () => {
    const d = draw({ walls: [wall], doors: [door] }).doors[0];
    expect(d.hinge.x).toBeCloseTo(2 - 0.4675, 6);
    expect(d.hinge.y).toBeCloseTo(0.1, 6);
    expect(d.leafEnd.x).toBeCloseTo(d.hinge.x, 6);
    expect(d.leafEnd.y).toBeCloseTo(0.1 + 0.935, 6);
    expect(d.closedEnd.x).toBeCloseTo(2 + 0.4675, 6);
    expect(d.closedEnd.y).toBeCloseTo(0.1, 6);
    expect(dist(d.hinge, d.leafEnd)).toBeCloseTo(dist(d.hinge, d.closedEnd), 6);
    expect(d.sliding).toBeNull();
  });
  it('Tür schlägt in den Raum rechts der Achse: Blatt auf der anderen Wandseite', () => {
    const d = draw({ walls: [wall], doors: [{ ...door, swingInto: 'r2', hinge: 'b' }] }).doors[0];
    expect(d.hinge.x).toBeCloseTo(2 + 0.4675, 6);
    expect(d.hinge.y).toBeCloseTo(-0.1, 6);
    expect(d.leafEnd.y).toBeCloseTo(-0.1 - 0.935, 6);
  });
  it('Aufschlagseite über den Raumpunkt, wenn die Wand den Raum nicht nennt', () => {
    const w = { ...wall, roomLeft: undefined, roomRight: undefined };
    const rooms = [{ id: 'r2', type: 'BAD', unitId: 'u0', wallIds: ['w1'], at: [2, -1.5] as [number, number], areaM2: 4 }];
    expect(draw({ walls: [w], doors: [{ ...door, swingInto: 'r2' }], rooms }).doors[0].leafEnd.y).toBeLessThan(0);
  });
  it('Schiebetür: zwei Linien statt Bogen', () => {
    const d = draw({ walls: [wall], doors: [{ ...door, swing: 'sliding' }] }).doors[0];
    expect(d.sliding).toHaveLength(2);
    expect(d.sliding![0][0].y).toBeCloseTo(0.1 + 0.06, 6);
  });
  it('Freisitztür: Fensterzeichen aus Glaslinie und beiden Wandkanten, kein Flügel', () => {
    const r = draw({ walls: [wall], doors: [{ ...door, kind: 'freisitz' }] });
    expect(r.doors).toHaveLength(0);
    expect(r.windows).toHaveLength(1);
    expect(r.windows[0].frame).toBeNull();
    expect(r.windows[0].lines.map((l) => l[0].y).sort()).toEqual([-0.1, 0, 0.1]);
    expect(dist(r.windows[0].lines[0][0], r.windows[0].lines[0][1])).toBeCloseTo(1.01, 6);
  });
  it('Fenster: Rahmen ±40 mm um die Achse über das Rohbaumaß', () => {
    const win = { id: 'f1', wallId: 'w1', t: 1, width: 1.26, height: 1.5, sill: 0.9, roomId: 'r1', frenchDoor: false };
    const w = draw({ walls: [wall], windows: [win] }).windows[0];
    expect(w.frame!.map((p) => [p.x, p.y])).toEqual([[0.37, -0.04], [1.63, -0.04], [1.63, 0.04], [0.37, 0.04]]);
    expect(w.lines).toHaveLength(3);
  });
  it('Wand: gezeichnete Stücke des Generators bestätigen die Stücke aus dem Modell; Öffnung ohne Tür gilt aus der Zeichnung', () => {
    const pieceA: FpDraw = { s: 'wallInner', k: 'poly', e: 'w1', p: [{ x: -0.1, y: -0.1 }, { x: 1.495, y: -0.1 }, { x: 1.495, y: 0.1 }, { x: -0.1, y: 0.1 }] };
    // rechts der Tür zeichnet der Generator nur bis 3,2 (Wandöffnung ohne Tür von 3,2 bis zum Ende)
    const pieceB: FpDraw = { s: 'wallInner', k: 'poly', e: 'w1', p: [{ x: 2.505, y: -0.1 }, { x: 3.2, y: -0.1 }, { x: 3.2, y: 0.1 }, { x: 2.505, y: 0.1 }] };
    const r = draw({ walls: [wall], doors: [door] }, [CORE, pieceA, pieceB]);
    expect(r.walls).toHaveLength(1);
    expect(r.walls[0].ring[1].x).toBeCloseTo(1.495, 6);
    expect(r.walls[0].dark).toBe(false);
    expect(r.extraWalls).toEqual([pieceB]);
  });
  it('Wandöffnung ohne Tür aus dem Modell (DTO 28): die Wand endet an der Öffnung', () => {
    const left: FpDraw = { s: 'wallInner', k: 'poly', e: 'w1', p: [{ x: -0.1, y: -0.1 }, { x: 1, y: -0.1 }, { x: 1, y: 0.1 }, { x: -0.1, y: 0.1 }] };
    const right: FpDraw = { s: 'wallInner', k: 'poly', e: 'w1', p: [{ x: 2.5, y: -0.1 }, { x: 4.1, y: -0.1 }, { x: 4.1, y: 0.1 }, { x: 2.5, y: 0.1 }] };
    const r = draw({ walls: [wall], openings: [{ id: 'o1', wallId: 'w1', t: 1.75, width: 1.5, rooms: ['r1', 'r2'] }] }, [CORE, left, right]);
    expect(r.walls).toHaveLength(2);
    expect(r.extraWalls).toHaveLength(0);
    // fehlerhafte Öffnung (unbekannte Wand): Modell gilt als fehlerhaft, kein Modellzeichnen
    expect(drawFromModel({ model: [model({ walls: [wall], openings: [{ id: 'o1', wallId: 'w9', t: 1, width: 1, rooms: [null, null] }] })], drawing: [CORE] })).toBeNull();
  });
  it('Möbel: Symbol im Rahmen des Objekts; passt die Drehung des Modells nicht, gilt Wandrichtung + k·90°', () => {
    // Bett 2,0 × 1,6 an der Wandfläche links der Achse, Rückseite mittig bei t = 2
    const rect: FpDraw = { s: 'furniture', k: 'poly', e: 'm1', p: [{ x: 1, y: 0.1 }, { x: 3, y: 0.1 }, { x: 3, y: 1.7 }, { x: 1, y: 1.7 }] };
    const furn = { id: 'm1', type: 'bett-doppel', roomId: 'r1', refWallId: 'w1', t: 2, offset: 0.1, rotation: 0, w: 2, d: 1.6 };
    const ok = draw({ walls: [wall], furniture: [furn] }, [CORE, rect]).symbols[0];
    expect(ok.o).toEqual({ x: 2, y: 0.1 });
    expect(ok.shapes[0].p.map(([x, y]) => [Math.round(x * 1000) / 1000, Math.round(y * 1000) / 1000])).toEqual([[-1, 0], [1, 0], [1, 1.6], [-1, 1.6]]);
    const stale = draw({ walls: [wall], furniture: [{ ...furn, rotation: 37 }] }, [CORE, rect]);
    expect(stale.symbols).toHaveLength(1);
    expect(stale.symbols[0].ux.x).toBeCloseTo(1, 6);
    // ohne Bezugswand: Linien unverändert aus der Zeichnung
    const loose = draw({ walls: [wall], furniture: [{ ...furn, refWallId: null }] }, [CORE, rect]);
    expect(loose.symbols).toHaveLength(0);
    expect(loose.looseFurniture).toEqual([rect]);
  });
  it('kein Modellzeichnen: ohne Modell, ohne Zeichnung, bei fehlerhaftem Modell und im rechtwinkligen Rahmen einer schiefen Ecke', () => {
    expect(drawFromModel({ drawing: [CORE] })).toBeNull();
    expect(drawFromModel({ model: [model({ walls: [wall] })], drawing: [] })).toBeNull();
    expect(drawFromModel({ model: [{ ...model({}), walls: [{ id: 'w1' }] }], drawing: [CORE] })).toBeNull();
    expect(drawFromModel({ model: [model({ walls: [wall], skew: { rectified: true, bends: [] } })], drawing: [CORE] })).toBeNull();
    expect(drawFromModel({ model: [model({ walls: [wall], skew: { rectified: false, bends: [] } })], drawing: [CORE] })).not.toBeNull();
  });
});

describe('drawFromModel: echte Pläne (Mickten)', () => {
  // Stufe 2 ab DTO 29: das Modell liegt auch in den Stufen 1 und 2 im Gebäuderahmen
  for (const [name, stage] of [['planModel-gerade', null], ['planModel-stufe4', 4], ['planModel-stufe2', 2]] as const) {
    it(`${name}: Wände, Türen, Fenster und Möbel decken sich mit der Zeichnung des Generators`, () => {
      const v = fx(name);
      expect(v.skewStage).toBe(stage);
      const pm = drawFromModel(v)!;
      const dr = v.drawing!;
      // Wände: jedes Stück aus dem Modell hat sein gezeichnetes Gegenstück; zusammen ergibt sich jede gezeichnete Wandfläche genau einmal
      const polys = dr.filter((d) => d.k === 'poly' && d.s.startsWith('wall'));
      // gerade und Modellstufe: auf 3 mm; Stufe 1/2: das Modell folgt den Wandachsen des Plans, einzelne Stücke weichen bis 2 cm ab
      const wallTol = stage === 2 ? 0.02 : 0.003;
      // Dok. 56: Wände mit Eckanschluss aus dem Modell – jedes Modellstück liegt in den gezeichneten Wandflächen, jede gezeichnete
      // Wandfläche ist vom Modell bzw. den übrig gebliebenen gezeichneten Stücken abgedeckt (Abtastung, Toleranz wie wallTol + 1 cm)
      const inAny = (q: PtM, rings: readonly (readonly PtM[])[]) => rings.some((r) => pointIn(q, r) || edgeDist(q, r) <= wallTol + 0.01);
      const samples = (r: readonly PtM[]) => { const out: PtM[] = []; for (let i = 1; i + 1 < r.length; i++) for (let a = 0; a <= 8; a++) for (let b = 0; a + b <= 8; b++) { const u = a / 8, v = b / 8, w0 = 1 - u - v; out.push({ x: r[0].x * w0 + r[i].x * u + r[i + 1].x * v, y: r[0].y * w0 + r[i].y * u + r[i + 1].y * v }); } return out; };
      const drawnRings = polys.map((d) => d.p);
      // gedrehte Wohnungen (Stufen 1/2/4): Innen- und Trennwände kommen gerade aus dem Modell, Innenwände 12,5 cm (Nutzer 12.12.2026:
      // „Wohnungswände … sollten niemals ihre Stärke dadurch ändern“) – nicht mehr die keilförmigen Stücke des Generators
      const straight = (w: { kind?: string }) => !!stage && (w.kind === 'innen' || w.kind === 'trenn');
      for (const w of pm.walls) if (!straight(w)) expect(samples(w.ring).every((q) => inAny(q, drawnRings)), `Wandstück ${w.id}`).toBe(true);
      for (const w of pm.walls.filter((x) => straight(x) && x.ring.length === 4)) {
        const e = (i: number) => dist(w.ring[i]!, w.ring[(i + 1) % 4]!);
        const t = Math.min(e(0), e(1));
        // Längsseiten parallel (gleiche Stärke über die ganze Länge; die Enden dürfen schräg verschnitten sein)
        if (Math.max(e(0), e(1)) <= 0.2) continue; // Stummel zwischen Öffnungen
        const k = e(0) >= e(1) ? 0 : 1;
        const d0 = { x: w.ring[k + 1]!.x - w.ring[k]!.x, y: w.ring[k + 1]!.y - w.ring[k]!.y }, d1 = { x: w.ring[(k + 3) % 4]!.x - w.ring[(k + 2) % 4]!.x, y: w.ring[(k + 3) % 4]!.y - w.ring[(k + 2) % 4]!.y };
        expect(Math.abs(d0.x * d1.y - d0.y * d1.x) / (Math.hypot(d0.x, d0.y) * Math.hypot(d1.x, d1.y)), `gerade ${w.id}`).toBeLessThan(0.005);
        if (w.kind === 'innen' && Math.max(e(0), e(1)) > 0.2) expect(t, `Stärke ${w.id}`).toBeCloseTo(0.125, 3);
      }
      const straightIds = new Set(pm.walls.filter(straight).map((w) => w.id));
      const shown = [...pm.walls.map((w) => w.ring), ...pm.extraWalls.map((d) => d.p)];
      // Ausnahme: Innenwand-Stücke, die eine tragende Wand durchqueren, enden an deren Außenseite (kein Stummel in der Nachbarwohnung)
      const heavy = pm.walls.filter((w) => w.dark).map((w) => w.ring);
      const crossesHeavy = (d: FpDraw) => d.s === 'wallInner' && samples(d.p).some((q) => heavy.some((r) => pointIn(q, r)));
      // schräge Stöße enden aus dem Modell verschnitten (Gehrung bzw. Fläche der querenden Wand); das rechtwinklige Ende des Generators
      // ragt an schiefen Ecken bis 10 cm über die Flächen hinaus – diese Spitzen entfallen (Nutzer 28.11.2026). Gerade Pläne: 3 cm
      const inShown = (q: PtM) => shown.some((r) => pointIn(q, r) || edgeDist(q, r) <= wallTol + (stage ? 0.1 : 0.03));
      for (const d of polys) if (!crossesHeavy(d) && !(d.e && straightIds.has(d.e)) && d.s !== 'wallInner') expect(samples(d.p).every(inShown), `gezeichnet ${d.e}`).toBe(true);
      if (!stage) for (const d of polys) if (!crossesHeavy(d) && d.s === 'wallInner') expect(samples(d.p).every(inShown), `gezeichnet ${d.e}`).toBe(true);
      // ältere Fixtures (vor G3, Modell an Ecken nicht geschlossen) behalten einzelne Stücke aus der Zeichnung
      expect(pm.extraWalls.filter((d) => d.e).length / polys.length).toBeLessThan(0.3);
      // Türen: Angel und Bogen wie gezeichnet; das Modell führt die lichte Breite 35 mm größer (Rohbaumaß − 75 mm)
      const drawnDoors = new Set(dr.filter((d) => d.s === 'door' && d.e).map((d) => d.e));
      expect(pm.doors.length).toBe(drawnDoors.size);
      for (const d of pm.doors) {
        const leaf = dr.find((x) => x.s === 'door' && x.e === d.id)!;
        const arc = dr.find((x) => x.s === 'doorSwing' && x.e === d.id)!;
        // gedrehte Wohnungen: die Innenwand ist 12,5 cm statt der Generatorstärke gezeichnet, die Angel sitzt an deren Fläche – bis zur
        // halben Stärkedifferenz (24 → 12,5 cm: 5,75 cm) neben der Generatorzeichnung
        const tolD = stage ? 0.045 + 0.06 : 0.045;
        expect(dist(leaf.p[0], d.hinge), `Angel ${d.id}`).toBeLessThan(tolD);
        expect(dist(leaf.p[1], d.leafEnd), `Blattende ${d.id}`).toBeLessThan(tolD);
        const r = dist(d.hinge, d.leafEnd);
        for (const p of arc.p) expect(Math.abs(dist(p, d.hinge) - r), `Bogen ${d.id}`).toBeLessThan(tolD);
        // Blatt senkrecht zur Wand
        const lx = d.leafEnd.x - d.hinge.x, ly = d.leafEnd.y - d.hinge.y, cx = d.closedEnd.x - d.hinge.x, cy = d.closedEnd.y - d.hinge.y;
        expect(Math.abs(lx * cx + ly * cy) / (r * r)).toBeLessThan(1e-3);
      }
      // Fenster und Freisitztüren: deckungsgleich
      const drawnWin = new Set(dr.filter((d) => d.s === 'window' && d.e).map((d) => d.e));
      expect(pm.windows.length).toBe(drawnWin.size);
      for (const w of pm.windows) {
        const own = dr.filter((x) => x.s === 'window' && x.e === w.id);
        if (w.frame) expect(own.some((x) => x.k === 'poly' && same(w.frame!, x.p, 0.003)), `Rahmen ${w.id}`).toBe(true);
        for (const l of w.lines) expect(own.some((x) => x.k === 'line' && same(l, x.p, 0.003)), `Linie ${w.id}`).toBe(true);
      }
      // Möbel: alle als Symbol; zurück in den Gebäuderahmen gerechnet ergeben sich die gezeichneten Linien
      expect(pm.looseFurniture).toHaveLength(0);
      const drawnFurn = dr.filter((d) => d.s === 'furniture');
      expect(pm.symbols.reduce((n, s) => n + s.shapes.length, 0)).toBe(drawnFurn.length);
      // Glieder einer Gruppe (Stühle, Couchtisch) sind eigene Symbole; ihre Linien stehen in der Zeichnung beim Hauptmöbel
      expect(pm.symbols.some((s) => s.group)).toBe(true);
      const used = new Set<FpDraw>();
      for (const s of pm.symbols) {
        const own = drawnFurn.filter((d) => d.e === (s.group ?? s.id));
        s.shapes.forEach((sh) => {
          const back = sh.p.map(([x, y]) => ({ x: s.o.x + s.ux.x * x + s.uy.x * y, y: s.o.y + s.ux.y * x + s.uy.y * y }));
          const hit = own.find((d) => !used.has(d) && d.p.length === back.length && back.every((p, k) => dist(p, d.p[k]) < 1e-6));
          expect(hit, `Symbol ${s.id}`).toBeTruthy();
          used.add(hit!);
        });
        // Rahmen des Objekts rechtwinklig und unverzerrt
        expect(Math.hypot(s.ux.x, s.ux.y)).toBeCloseTo(1, 3);
        expect(Math.abs(s.ux.x * s.uy.x + s.ux.y * s.uy.y)).toBeLessThan(1e-3);
      }
      // Linien unverändert; Podeste, die aneinanderstoßen, als eine Fläche (Nutzer 13.12.2026)
      expect(pm.core.filter((d) => d.s === 'core' && d.k !== 'poly').length).toBe(dr.filter((d) => d.s === 'core' && d.k !== 'poly').length);
      expect(pm.core.filter((d) => d.s === 'core').length).toBeLessThanOrEqual(dr.filter((d) => d.s === 'core').length);
    });
  }
  it('planModel-stufe1 (DTO 27, älteres Ergebnis): Modell im rechtwinkligen Rahmen – das Web zeichnet weiter aus der Zeichnung', () => {
    const v = fx('planModel-stufe1');
    expect(v.skewStage).toBe(1);
    expect(drawFromModel(v)).toBeNull();
  });
});

describe('drawFromModel nach Bearbeitung (E0): keine Altstücke unter dem Modell', () => {
  // Messung aus Dok. 56 §1.3: jede verschiebbare Wand um 0,5 m (soweit zulässig); kein gezeichnetes Stück der Ausgangsfassung darf im
  // Band der alten Wandlage liegen bleiben (vorher 4 von 41 Verschiebungen in diesem Abschnitt, 17 von 282 im Szenario)
  const v = JSON.parse(readFileSync(new URL('./__fixtures__/planModel-staging-848a.json', import.meta.url), 'utf8')) as FpVariant;
  const parts = parseFpModel(v)!;
  it('+0,5 m an jeder verschiebbaren Wand: 0 Altstücke im Band der alten Lage, nichts Neues aus der Zeichnung', () => {
    const base = drawFromModel(v)!;
    let moves = 0;
    const ghosts: string[] = [];
    for (const p of parts) for (const w of p.walls) {
      if (!isEditableWall(w)) continue;
      const c = wallChain(p, w.id);
      if (!c) continue;
      const [lo, hi] = wallMoveRange(p, c);
      const d = hi >= 0.5 ? 0.5 : lo <= -0.5 ? -0.5 : 0;
      if (!d) continue;
      const r = applyPlanOps(v as FpVariant, [{ op: 'wall.move', id: w.id, delta: d }]);
      if (r.skipped) continue;
      moves++;
      const m = drawFromModel(v, { parts: r.parts!, touchedWalls: r.touchedWalls, removed: r.removed, catalog: r.catalog })!;
      expect(m.extraWalls.length).toBeLessThanOrEqual(base.extraWalls.length);
      const L = Math.hypot(w.b[0] - w.a[0], w.b[1] - w.a[1]);
      const inOldBand = (q: PtM) => {
        const [mx, my] = toModel(p.frame, q);
        const t = ((mx - w.a[0]) * (w.b[0] - w.a[0]) + (my - w.a[1]) * (w.b[1] - w.a[1])) / L;
        const o = (-(mx - w.a[0]) * (w.b[1] - w.a[1]) + (my - w.a[1]) * (w.b[0] - w.a[0])) / L;
        return t > 0.05 && t < L - 0.05 && Math.abs(o) <= w.thickness / 2 + 0.01;
      };
      for (const x of m.extraWalls) if (x.p.some(inOldBand)) ghosts.push(`${w.id}: ${x.e ?? 'ohne Bauteil'}`);
      // die verschobene Wand selbst steht in der neuen Lage
      const now = r.parts!.flatMap((q) => q.walls).find((x) => x.id === w.id)!;
      expect(m.walls.some((x) => x.id === w.id)).toBe(Math.abs(now.thickness) > 0);
    }
    expect(moves).toBeGreaterThan(30);
    expect(ghosts).toEqual([]);
  });
  it('vollständiges Modell: nach einer Bearbeitung ganz aus dem Modell, auch Stücke, die der Generator nicht zeichnet', () => {
    const wall = { id: 'w1', a: [0, 0] as [number, number], b: [4, 0] as [number, number], thickness: 0.2, kind: 'innen' as const, tragend: false, roomLeft: 'r1', roomRight: 'r2' };
    const wall2 = { ...wall, id: 'w2', a: [0, 3] as [number, number], b: [4, 3] as [number, number] };
    const piece = (id: string, y: number): FpDraw => ({ s: 'wallInner', k: 'poly', e: id, p: [{ x: -0.1, y: y - 0.1 }, { x: 4.1, y: y - 0.1 }, { x: 4.1, y: y + 0.1 }, { x: -0.1, y: y + 0.1 }] });
    const md = model({ walls: [wall, wall2] });
    const v2 = { model: [md], drawing: [CORE, piece('w1', 0), piece('w2', 3)] };
    const moved = { ...md, walls: [{ ...wall, a: [0, 0.5] as [number, number], b: [4, 0.5] as [number, number] }, wall2] };
    const r = drawFromModel(v2, { parts: [moved], touchedWalls: new Set(['w1']), removed: new Set() })!;
    expect(r.extraWalls).toHaveLength(0);
    expect(r.walls.map((w) => w.id).sort()).toEqual(['w1', 'w2']);
    expect(r.walls.find((w) => w.id === 'w1')!.ring[0].y).toBeCloseTo(0.4, 6);
  });
  it('Nachbar am berührten Knoten: abweichend gezeichnetes Stück der Kernwand entfällt, die Kernwand kommt aus dem Modell', () => {
    // Innenwand w1 endet bei (4,0) an der Kernwand w2 (senkrecht); der Generator zeichnet w2 über den Knoten hinaus verlängert
    const w1 = { id: 'w1', a: [0, 0] as [number, number], b: [4, 0] as [number, number], thickness: 0.1, kind: 'innen' as const, tragend: false };
    const w2 = { id: 'w2', a: [4, -3] as [number, number], b: [4, 0] as [number, number], thickness: 0.25, kind: 'kern' as const, tragend: true };
    const longCore: FpDraw = { s: 'wallCore', k: 'poly', e: 'w2', p: [{ x: 3.875, y: -3.125 }, { x: 4.125, y: -3.125 }, { x: 4.125, y: 1.2 }, { x: 3.875, y: 1.2 }] };
    const md = model({ walls: [w1, w2] });
    const moved = { ...md, walls: [{ ...w1, b: [4, 0] as [number, number], a: [1, 0] as [number, number] }, w2] };
    const r = drawFromModel({ model: [md], drawing: [CORE, longCore] }, { parts: [moved], touchedWalls: new Set(['w1']), removed: new Set() })!;
    expect(r.extraWalls).toHaveLength(0);
    const core = r.walls.filter((w) => w.id === 'w2');
    expect(core).toHaveLength(1);
    // Eckanschluss: die Kernwand reicht bis zur abgewandten Fläche der Innenwand, die Innenwand um die halbe Kernwandstärke darüber
    expect(Math.max(...core[0].ring.map((p) => p.y))).toBeCloseTo(0.05, 6);
    expect(Math.max(...r.walls.filter((w) => w.id === 'w1')[0].ring.map((p) => p.x))).toBeCloseTo(4.125, 6);
  });
});

describe('Dok. 56 G3: Eckanschlüsse und Vorsatzschalen', () => {
  const g3 = (name: string) => JSON.parse(readFileSync(new URL(`./__fixtures__/planModel-g3-${name}.json`, import.meta.url), 'utf8')) as FpVariant;
  for (const name of ['block2-ecke-84grad', 'block3-gebaeudefuge']) {
    it(`${name}: keine Ersatzstücke mit Modellbezug aus der Zeichnung (vorher 14 bzw. 13)`, () => {
      const v = g3(name);
      const m = drawFromModel(v)!;
      const ids = new Set(parseFpModel(v)!.flatMap((p) => p.walls.map((w) => w.id)));
      expect(m.extraWalls.filter((d) => d.e && ids.has(d.e))).toEqual([]);
    });
  }
  it('Block 2: die drei Keile kommen aus model.linings, die gezeichneten Vorsatzflächen entfallen', () => {
    const v = g3('block2-ecke-84grad');
    const m = drawFromModel(v)!;
    const lin = m.walls.filter((w) => w.lining);
    expect(lin.map((w) => w.id).sort()).toEqual(['v1', 'v2', 'v3']);
    const drawn = v.drawing!.filter((d) => d.art === 'vorsatz');
    for (const w of lin) expect(same(w.ring, drawn.find((d) => d.e === w.id)!.p, 0.002), w.id).toBe(true);
    expect(m.extraWalls.some((d) => d.art === 'vorsatz')).toBe(false);
  });
  it('Block 2: verschiebt sich die Wand eines Keils, wandert der Keil mit; entfällt sie, entfällt er', () => {
    const v = g3('block2-ecke-84grad');
    const md = parseFpModel(v)![0]!;
    const l = md.linings!.find((x) => x.id === 'v1')!;
    const w = md.walls.find((x) => x.id === l.wallId)!;
    const L = Math.hypot(w.b[0] - w.a[0], w.b[1] - w.a[1]);
    const n: [number, number] = [-(w.b[1] - w.a[1]) / L * 0.2, (w.b[0] - w.a[0]) / L * 0.2];
    const moved = { ...md, walls: md.walls.map((x) => (x.id === w.id ? { ...x, a: [x.a[0] + n[0], x.a[1] + n[1]] as [number, number], b: [x.b[0] + n[0], x.b[1] + n[1]] as [number, number] } : x)) };
    const r = drawFromModel(v, { parts: [moved], touchedWalls: new Set([w.id]), removed: new Set() })!;
    const before = drawFromModel(v)!.walls.find((x) => x.id === 'v1')!.ring[0];
    const after = r.walls.find((x) => x.id === 'v1')!.ring[0];
    expect(Math.hypot(after.x - before.x, after.y - before.y)).toBeCloseTo(0.2, 3);
    const gone = drawFromModel(v, { parts: [{ ...md, walls: md.walls.filter((x) => x.id !== w.id) }], touchedWalls: new Set(), removed: new Set() })!;
    expect(gone.walls.some((x) => x.id === 'v1')).toBe(false);
    expect(gone.extraWalls.some((d) => d.e === 'v1')).toBe(false);
  });
  it('Block 2: nach der Knotenverschiebung an der 84°-Ecke ragt die Keilspitze v3 nicht in die Diele (wie die Flächenrechnung)', () => {
    const v = g3('block2-ecke-84grad');
    const r = applyPlanOps(v, [{ op: 'node.move', id: 'w11', p: [6.8675, -28.9693], to: [6.4675, -28.9693] }]);
    expect(r.skipped).toBe(0);
    const m = drawFromModel(v, { parts: r.parts!, touchedWalls: r.touchedWalls, removed: r.removed, catalog: r.catalog })!;
    const diele = r.variant.units.flatMap((u) => u.rooms).filter((x) => x.type === 'DIELE');
    const inside = (q: PtM, poly: readonly PtM[]): boolean => {
      let c = false;
      for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
        const a = poly[i]!, b = poly[j]!;
        if ((a.y > q.y) !== (b.y > q.y) && q.x < ((b.x - a.x) * (q.y - a.y)) / (b.y - a.y) + a.x) c = !c;
      }
      return c;
    };
    const edge = (q: PtM, poly: readonly PtM[]): number => Math.min(...poly.map((a, i) => {
      const b = poly[(i + 1) % poly.length]!, dx = b.x - a.x, dy = b.y - a.y, L = dx * dx + dy * dy || 1;
      const t = Math.max(0, Math.min(1, ((q.x - a.x) * dx + (q.y - a.y) * dy) / L));
      return Math.hypot(q.x - a.x - t * dx, q.y - a.y - t * dy);
    }));
    const v3 = m.walls.filter((w) => w.lining && w.id.startsWith('v3'));
    expect(v3.length).toBeGreaterThan(0);
    // Punkte entlang der Keilkanten (die alte Spitze selbst lag knapp außerhalb, ihre Kante schnitt durch die Diele)
    for (const w of v3) for (let i = 0; i < w.ring.length; i++) {
      const a = w.ring[i]!, b = w.ring[(i + 1) % w.ring.length]!;
      for (let k = 0; k <= 20; k++) {
        const q = { x: a.x + ((b.x - a.x) * k) / 20, y: a.y + ((b.y - a.y) * k) / 20 };
        for (const d of diele) expect(inside(q, d.polygon) && edge(q, d.polygon) > 0.01).toBe(false);
      }
    }
  });
});

describe('drawFromModel: Innenwand-Stücke enden an tragenden Wänden', () => {
  // Zeichnung des Generators führt Innenwände bis zum Rand eines ausgeblendeten Schachts – quer durch die Trennwand in die Nachbarwohnung
  it('planModel-stufe2 w25: kein Stummel jenseits der Trennwand', () => {
    const v = fx('planModel-stufe2');
    const pm = drawFromModel(v)!;
    const shown = [...pm.walls.map((w) => w.ring), ...pm.extraWalls.map((d) => d.p)];
    // w25 kommt gerade aus dem Modell (gedrehte Wohnung), das gezeichnete Stück entfällt
    expect(pm.extraWalls.some((d) => d.e === 'w25')).toBe(false);
    // das freie Ende des gezeichneten Stücks liegt 10 cm jenseits der Trennwand: nicht mehr gezeichnet
    const far = { x: (49.74 + 49.73) / 2 + 0.02, y: (-23.78 + -23.68) / 2 };
    expect(shown.some((r) => pointIn(far, r))).toBe(false);
  });
});
