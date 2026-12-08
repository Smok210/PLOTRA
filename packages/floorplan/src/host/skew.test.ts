import { describe, expect, it } from 'vitest';
import { ringAreaM2, skewDTO, type SkewBend } from './skew';
import { checkPlanDTO } from './dtoChecks';

type P = { x: number; y: number };
const rect = (x0: number, y0: number, x1: number, y1: number): P[] => [{ x: x0, y: y0 }, { x: x1, y: y0 }, { x: x1, y: y1 }, { x: x0, y: y1 }];

/** Knick bei (0,0): erster Schenkel entlang +x endend, zweiter Schenkel entlang +y; 6° schief, Tiefe 13 m */
function bend(): SkewBend {
  const delta = (6 * Math.PI) / 180;
  const h = 6.5;
  const cl = [{ x: -20, y: 0 }, { x: 0, y: 0 }, { x: 0, y: 20 }];
  return { index: 1, cl, K: { x: 0, y: 0 }, dA: { x: 1, y: 0 }, dBrect: { x: 0, y: 1 }, delta, h, c: h * Math.tan(delta), P: { x: -h, y: h } };
}

/** Gelenk (s 0…6,5, t −6,5…6,5 ⇒ x = −t): Küche außen (x 3…6,5), Bad (x 1…3), Rest innen (x −6,5…1); Bad bei y 3,5…5,5 (knapp) */
function plan() {
  const room = (type: string, p: P[]) => ({ type, polygon: p, areaM2: ringAreaM2(p) });
  const rooms = [room('KUECHE', rect(3, 0.2, 6.5, 6.5)), room('BAD', rect(1, 3.5, 3, 5.5)), room('WOHNEN', rect(-6.5, 0.2, 1, 6.5))];
  return { variants: [{ units: [{ polygon: rect(-6.5, 0.2, 6.5, 6.5), woflvM2: 80, rooms }], metrics: { wohnflaecheM2: 80, bgfM2: 100, effizienz: 0.8 }, cores: [] }] };
}

describe('skewDTO – Gelenk bilinear, zweiter Schenkel starr um die Innenecke', () => {
  const areaOf = (d: ReturnType<typeof plan>, type: string): number => ringAreaM2(d.variants[0]!.units[0]!.rooms.find((r) => r.type === type)!.polygon);
  const shrink = (): SkewBend => ({ ...bend(), delta: -(6 * Math.PI) / 180 });

  it('Fassaden auf den echten Linien: Außenkante des ersten Schenkels bleibt, zweiter Schenkel starr gedreht', () => {
    const b = shrink();
    const leg = { variants: [{ units: [{ polygon: rect(-6.5, 8, -3, 12), woflvM2: 10, rooms: [] }], metrics: { wohnflaecheM2: 10, bgfM2: 10, effizienz: 1 }, cores: [] }] };
    const out = skewDTO(leg, b);
    // Raum im zweiten Schenkel: starr (Fläche und Kantenlängen gleich)
    expect(ringAreaM2(out.variants[0]!.units[0]!.polygon)).toBeCloseTo(14, 2);
    // Gelenkpunkt an der Außenfassade des ersten Schenkels (y = −6,5) bleibt auf y = −6,5
    const j = skewDTO({ variants: [{ units: [{ polygon: rect(-6.5, -6.5, 6.5, 6.5), woflvM2: 1, rooms: [] }], metrics: { wohnflaecheM2: 1, bgfM2: 1, effizienz: 1 }, cores: [] }] }, b);
    for (const q of j.variants[0]!.units[0]!.polygon) if (q.y < -6.4) expect(q.y).toBeCloseTo(-6.5, 3);
  });

  it('spitzes Gelenk: Bad zwischen zwei Räumen bleibt starr (Fläche, rechte Winkel), die Schräge nehmen Aufenthaltsräume auf', () => {
    const before = plan();
    const out = skewDTO(plan(), shrink());
    expect(areaOf(out, 'BAD')).toBeCloseTo(areaOf(before, 'BAD'), 2);
    const bad = out.variants[0]!.units[0]!.rooms.find((r) => r.type === 'BAD')!.polygon;
    for (let i = 0; i < bad.length; i++) {
      const a = bad[i]!, b = bad[(i + 1) % bad.length]!, c = bad[(i + 2) % bad.length]!;
      const dot = (b.x - a.x) * (c.x - b.x) + (b.y - a.y) * (c.y - b.y);
      expect(Math.abs(dot) / (Math.hypot(b.x - a.x, b.y - a.y) * Math.hypot(c.x - b.x, c.y - b.y))).toBeLessThan(2e-3);
    }
  });

  it('Zeichnungslinien bleiben offen: Endpunkte und Rücksprung bleiben, feine Bögen werden nicht zur Sehne', () => {
    const dto = plan() as ReturnType<typeof plan> & { variants: { drawing?: { s: string; k: 'line' | 'poly'; p: P[] }[] }[] };
    // Linienzug, dessen Endpunkt auf der Verbindung zum Anfang liegt: als geschlossene Folge fiele er weg
    const back = [{ x: -12, y: 3 }, { x: -8, y: 3 }, { x: -8, y: 4 }, { x: -12, y: 4 }, { x: -12, y: 3.5 }];
    // Bogen r = 0,12 m in 10°-Schritten (Sehnenhöhe je Doppelschritt 1,8 mm < 2,5 mm) im ersten Schenkel
    const arc = Array.from({ length: 19 }, (_, i) => ({ x: -12 + 0.12 * Math.cos((i * 10 * Math.PI) / 180), y: 5 + 0.12 * Math.sin((i * 10 * Math.PI) / 180) }));
    // Stil 'window': Punkt für Punkt abgebildet (Türen, Aufschläge und Möbel gehen starr, siehe unten)
    dto.variants[0]!.drawing = [{ s: 'window', k: 'line', p: back }, { s: 'window', k: 'line', p: arc }];
    const out = skewDTO(dto, shrink()) as typeof dto;
    const [l0, l1] = out.variants[0]!.drawing!;
    const near = (a: P, b: P) => Math.hypot(a.x - b.x, a.y - b.y) < 2e-3;
    expect(l0!.p.length, JSON.stringify(l0!.p)).toBe(5);
    expect(l0!.p.every((q, k) => near(q, back[k]!)), JSON.stringify(l0!.p)).toBe(true);
    // Endpunkte des Bogens bleiben; jeder ursprüngliche Bogenpunkt liegt höchstens 2,5 mm (+1 mm Rundung) neben der Polylinie
    expect(near(l1!.p[0]!, arc[0]!) && near(l1!.p[l1!.p.length - 1]!, arc[18]!), JSON.stringify(l1!.p)).toBe(true);
    expect(l1!.p.length).toBeLessThan(arc.length);
    const segDist = (q: P, a: P, b: P) => {
      const L2 = (b.x - a.x) ** 2 + (b.y - a.y) ** 2;
      const t = L2 > 0 ? Math.max(0, Math.min(1, ((q.x - a.x) * (b.x - a.x) + (q.y - a.y) * (b.y - a.y)) / L2)) : 0;
      return Math.hypot(q.x - a.x - t * (b.x - a.x), q.y - a.y - t * (b.y - a.y));
    };
    for (const q of arc) expect(Math.min(...l1!.p.slice(1).map((b, k) => segDist(q, l1!.p[k]!, b)))).toBeLessThanOrEqual(0.0035);
  });

  /**
   * Nutzer 14.11.2026, Leipziger 1 B0 (schiefe Ecke 95,7°): die Diele liegt zwischen dem Kern (Lage A, am ersten Schenkel) und
   * den Zimmern an der Fassade des zweiten Schenkels; an ihrem Ende ein WC, das an einen Raum des zweiten Schenkels stößt.
   * Bisher wurde die Diele – ab der Lage ihres Schwerpunkts – Ausgleichsraum (Keil mit schrägem Abschnitt, 14,4 statt 11,1 m²).
   * Jetzt trennt der kleinste Schnitt: Zimmer an der Fassade und WC nehmen die Schräge auf, die Diele bleibt starr mit dem Kern.
   */
  function dieleZwischenKernUndFassade() {
    const room = (type: string, p: P[]) => ({ type, polygon: p, areaM2: ringAreaM2(p) });
    const rooms = [
      room('WOHNEN', rect(-12, -6.4, -6.6, 6.4)), // erster Schenkel (Lage A)
      room('SCHLAFEN', rect(-0.9, 3, 6.4, 12)), // reicht in den zweiten Schenkel (Lage B)
      room('DIELE', rect(-6.4, -0.8, 0.9, 0.9)),
      room('WC', rect(-0.9, 1.0, 0.9, 2.8)),
      room('ZIMMER', rect(1.0, -0.8, 6.4, 2.8)), // an der Fassade des zweiten Schenkels
      room('ZIMMER', rect(1.0, -6.4, 6.4, -0.9)), // Ecke an beiden Fassaden
      room('BAD', rect(-6.4, -6.4, -2.0, -0.9)), // an der Fassade des ersten Schenkels
      room('SCHLAFEN', rect(-1.9, -6.4, 0.9, -0.9)),
    ];
    const cores = [{ stair: rect(-6.4, 1.0, -3.0, 6.4), landing: rect(-3.0, 1.0, -1.6, 6.4) }];
    return { variants: [{ outline: rect(-12, -6.5, 6.5, 12), units: [{ polygon: rect(-12, -6.5, 6.5, 12), woflvM2: 200, rooms }], metrics: { wohnflaecheM2: 200, bgfM2: 240, effizienz: 0.83 }, cores }] };
  }
  const roomsOf = (d: ReturnType<typeof dieleZwischenKernUndFassade>) => d.variants[0]!.units[0]!.rooms;
  const rightAngles = (poly: readonly P[]): boolean => {
    for (let i = 0; i < poly.length; i++) {
      const a = poly[i]!, b = poly[(i + 1) % poly.length]!, c = poly[(i + 2) % poly.length]!;
      const l1 = Math.hypot(b.x - a.x, b.y - a.y), l2 = Math.hypot(c.x - b.x, c.y - b.y);
      if (l1 < 1e-6 || l2 < 1e-6) continue;
      const cos = ((b.x - a.x) * (c.x - b.x) + (b.y - a.y) * (c.y - b.y)) / (l1 * l2);
      if (Math.abs(cos) > 2e-3 && Math.abs(Math.abs(cos) - 1) > 2e-3) return false;
    }
    return true;
  };

  it('Diele zwischen Kern und Zimmern der schiefen Fassade bleibt starr (rechte Winkel, gleiche Fläche); die Zimmer nehmen die Schräge auf, das WC bleibt rechtwinklig', () => {
    const before = dieleZwischenKernUndFassade();
    const out = skewDTO(dieleZwischenKernUndFassade(), bend());
    const diele = roomsOf(out).find((r) => r.type === 'DIELE')!;
    expect(rightAngles(diele.polygon), JSON.stringify(diele.polygon)).toBe(true);
    expect(ringAreaM2(diele.polygon)).toBeCloseTo(ringAreaM2(roomsOf(before).find((r) => r.type === 'DIELE')!.polygon), 2);
    // die Diele geht mit dem Kern in Lage A: Kanten parallel zur rechtwinkligen Fassung (Dok. 53 E1: verschoben mit der
    // Gelenkabbildung ihres Bezugspunkts, nicht verdreht)
    const d0 = roomsOf(before)[2]!.polygon;
    for (let k = 0; k < diele.polygon.length; k++) {
      const a = diele.polygon[k]!, b = diele.polygon[(k + 1) % diele.polygon.length]!;
      const a0 = d0[k]!, b0 = d0[(k + 1) % d0.length]!;
      expect(Math.abs((b.x - a.x) * (b0.y - a0.y) - (b.y - a.y) * (b0.x - a0.x))).toBeLessThan(5e-3);
    }
    // die Zimmer an der Fassade werden Trapeze (Ausgleichsräume); das WC (Dok. 53 E1: Nebenraum nur als letzte Wahl, dann
    // rechtwinklig mit Vorsatzschale) bleibt rechtwinklig
    const zi = roomsOf(out).filter((r) => r.type === 'ZIMMER');
    expect(zi.some((r) => !rightAngles(r.polygon))).toBe(true);
    expect(rightAngles(roomsOf(out).find((r) => r.type === 'WC')!.polygon)).toBe(true);
    // Trennwand zwischen den beiden Zimmern: behält die Richtung der Diele (rechtwinklig zu ihr), statt über das Gelenk zu verziehen
    const zTop = zi[0]!.polygon.filter((q) => Math.abs(q.y + 0.8) < 0.5);
    expect(zTop.length).toBeGreaterThanOrEqual(2);
    for (const q of zTop) expect(q.y).toBeCloseTo(-0.8, 2);
  });

  it('keine Hilfspunkte der Verdichtung auf geraden Kanten: jeder Eckpunkt eines Raums ist ein Knick (> 2,5 mm) oder ein Versprung', () => {
    const out = skewDTO(dieleZwischenKernUndFassade(), bend());
    for (const r of roomsOf(out)) {
      const poly = r.polygon;
      for (let k = 0; k < poly.length; k++) {
        const a = poly[(k - 1 + poly.length) % poly.length]!, p = poly[k]!, b = poly[(k + 1) % poly.length]!;
        const L = Math.hypot(b.x - a.x, b.y - a.y);
        const t = ((p.x - a.x) * (b.x - a.x) + (p.y - a.y) * (b.y - a.y)) / (L * L);
        const off = Math.abs((b.x - a.x) * (p.y - a.y) - (b.y - a.y) * (p.x - a.x)) / L;
        expect(t < 0 || t > 1 || off > 0.0025, `${r.type} Punkt ${k} ${JSON.stringify(p)} liegt auf der Kante ${JSON.stringify([a, b])}`).toBe(true);
      }
    }
  });

  it('Bad an der Stelle des WC: das Bad bleibt rechteckig (gleiche Fläche), die Schräge nimmt ein anderer Raum auf', () => {
    const plan = dieleZwischenKernUndFassade();
    const rooms = roomsOf(plan);
    const wc = rooms.find((r) => r.type === 'WC')!;
    wc.type = 'BAD';
    const out = skewDTO(plan, bend());
    const bad = roomsOf(out).find((r) => r.type === 'BAD' && Math.abs(ringAreaM2(r.polygon) - ringAreaM2(rect(-0.9, 1.0, 0.9, 2.8))) < 0.5)!;
    expect(bad, JSON.stringify(roomsOf(out).map((r) => r.type))).toBeDefined();
    expect(rightAngles(bad.polygon), JSON.stringify(bad.polygon)).toBe(true);
    expect(ringAreaM2(bad.polygon)).toBeCloseTo(ringAreaM2(rect(-0.9, 1.0, 0.9, 2.8)), 2);
    // irgendein anderer Raum ist Ausgleichsraum (nicht rechtwinklig)
    expect(roomsOf(out).some((r) => r !== bad && !rightAngles(r.polygon))).toBe(true);
  });

  it('kein Rückfall: ohne starre Lagenwahl meldet skewDTO die Variante als nicht starr zurückdrehbar', () => {
    // Kern über beiden Schenkeln (Lage nicht wählbar)
    const plan = dieleZwischenKernUndFassade();
    plan.variants[0]!.cores = [{ stair: rect(-8, 1.0, -3.0, 9), landing: rect(-3.0, 1.0, -1.6, 9) }];
    const reasons: string[] = [];
    skewDTO(plan, bend(), { onUnsafe: (r) => reasons.push(r) });
    expect(reasons.length).toBeGreaterThan(0);
  });

  /**
   * Dok. 53 E1 (Nutzer 16.11.2026): Wände sind Achsen mit Stärke, an schiefen Ecken nur gedreht; Türen bleiben rechtwinklig in ihrer
   * Wand (Blatt senkrecht, Aufschlag Kreisbogen); Möbel starr. Trennwand zwischen den beiden Zimmern an der schiefen Fassade mit Tür
   * und einem Bett im oberen Zimmer: nach dem Zurückdrehen keine Verstöße gegen TUER, WAND, RECHTWINKLIG.
   */
  it('Bauteile starr: Trennwand, Tür (Blatt und Bogen) und Möbel im Ausgleichsraum ohne Verstoß gegen TUER/WAND/RECHTWINKLIG', () => {
    const plan = dieleZwischenKernUndFassade() as ReturnType<typeof dieleZwischenKernUndFassade> & { variants: Record<string, unknown>[] };
    const v = plan.variants[0]! as Record<string, unknown>;
    const r = 0.885;
    const hinge = { x: 2.6, y: -0.85 };
    const arc = Array.from({ length: 10 }, (_, i) => { const a = (Math.PI / 2) * (1 - i / 9); return { x: hinge.x + r * Math.cos(a), y: hinge.y + r * Math.sin(a) }; });
    v['units'] = (v['units'] as { rooms: unknown[] }[]).map((u, i) => ({ ...u, index: i + 1, freisitze: [] }));
    v['walls'] = [
      { a: { x: 1.0, y: -0.85 }, b: { x: 6.45, y: -0.85 }, thicknessM: 0.1, kind: 'inner' },
      { a: { x: 6.45, y: -6.5 }, b: { x: 6.45, y: 12 }, thicknessM: 0.1, kind: 'outer' },
      { a: { x: -12, y: -6.45 }, b: { x: 6.5, y: -6.45 }, thicknessM: 0.1, kind: 'outer' },
    ];
    v['doors'] = [{ a: hinge, b: { x: hinge.x + r, y: -0.85 }, kind: 'interior', swing: 'in', hinge: 'a' }];
    v['windows'] = [];
    v['drawing'] = [
      { s: 'wallInner', k: 'poly', p: [{ x: 1.0, y: -0.9 }, { x: 2.6, y: -0.9 }, { x: 2.6, y: -0.8 }, { x: 1.0, y: -0.8 }] },
      { s: 'wallInner', k: 'poly', p: [{ x: 2.6 + r, y: -0.9 }, { x: 6.4, y: -0.9 }, { x: 6.4, y: -0.8 }, { x: 2.6 + r, y: -0.8 }] },
      { s: 'door', k: 'line', p: [hinge, arc[0]!] },
      { s: 'doorSwing', k: 'line', p: arc },
      { s: 'furniture', k: 'poly', p: rect(4.2, 0.2, 6.2, 1.8) },
    ];
    const out = skewDTO(plan, bend()) as unknown as { variants: Parameters<typeof checkPlanDTO>[0][] };
    const vs = checkPlanDTO(out.variants[0]!).filter((x) => x.rule === 'TUER' || x.rule === 'WAND' || x.rule === 'RECHTWINKLIG');
    expect(vs, vs.map((x) => `${x.rule}/${x.code}: ${x.detail}`).join('\n')).toEqual([]);
    // die Trennwand behält Länge bis auf die Verschiebung ihres Fassadenendes und bleibt gerade (eine Strecke)
    expect((out.variants[0] as unknown as { walls: unknown[] }).walls).toHaveLength(3);
  });
});
