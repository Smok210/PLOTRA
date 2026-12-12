/**
 * Leipziger 1 (Dresden-Neustadt), Block B0 mit schiefer Ecke (Δ = 5,7°), Nutzer-Screenshot 16.11.2026: Die 2-Zi im tiefen
 * Streifen neben dem Eckkern (Z2-2Zi-STREIFEN_TIEF-a) liegt starr im zweiten Schenkel, der Kern im ersten. Ihre Diele stößt
 * mit der Wohnungstür ans Podest – knapp außerhalb des Gelenks. Dort ging jeder Punkt an der Kernkontur mit dem Kern, auch
 * wenn er nur an Räumen der anderen Lage lag: Dielenwand und Abstellraum knickten auf die Kernlage (Diele 77°/98°,
 * Abstellraum als Trapez), ebenso Diele, Bad und Abstellraum der 4-Zi auf der anderen Kernseite. Jetzt gilt die
 * Trapezkern-Regel (der Keil wird Kernwand) auch außerhalb des Gelenks für Punkte, die an keinem Ausgleichsraum liegen.
 * Prüfung 16.11.2026: damit hält der kleinste Schnitt die Regeln, und in der 4-Zi auf der anderen Kernseite (EK-4Zi-L-a) nehmen
 * WC und beide Zimmer den Knick auf (Entscheidung 14.11.2026: die Diele bleibt gerade). Türflügel, Aufschläge und Möbel sind
 * starr abgebildet (Angel an der Laibung) – vorher wurden sie in diesen Ausgleichsräumen krumm bzw. zu Parallelogrammen.
 * Nutzerklarstellung mit Skizze: die Wohnungsgrenze zum Treppenhaus ist eine gerade, rechtwinklige Linie, der Keil gehört in
 * das Treppenhaus. Der Abstellraum derselben Wohnung (1,2 m²) bleibt ein Befund (EV-ABSTELL-NUTZBAR): Ableitungskosten für
 * Abstellräume unter 1,5 m² bzw. große Schlafräume kleiner Wohnungen kosteten in der Eck-Matrix drei Pläne bei 96°.
 * Eingabe wie sie der Server aus dem Gebäude baut (blockToGenInputs, mit Knickdaten).
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { generate, newCaches, resetDeriveMemo, resultToDTO, placeDTO, IDENTITY_FRAME, skewAcceptor } from '@/host';

const fx = JSON.parse(readFileSync(fileURLToPath(new URL('../fixtures/leipziger1/leipziger1-b0.skew.json', import.meta.url)), 'utf8'));

type P = { x: number; y: number };
/** Innenwinkel, die mehr als 1° von 90°/180°/270° abweichen */
function skewedAngles(poly: readonly P[]): number[] {
  const out: number[] = [];
  const n = poly.length;
  for (let i = 0; i < n; i++) {
    const a = poly[(i - 1 + n) % n]!, p = poly[i]!, c = poly[(i + 1) % n]!;
    const u = { x: a.x - p.x, y: a.y - p.y }, v = { x: c.x - p.x, y: c.y - p.y };
    const lu = Math.hypot(u.x, u.y), lv = Math.hypot(v.x, v.y);
    if (lu < 0.05 || lv < 0.05) continue;
    const ang = (Math.acos(Math.max(-1, Math.min(1, (u.x * v.x + u.y * v.y) / lu / lv))) * 180) / Math.PI;
    if (Math.min(Math.abs(ang - 90), Math.abs(ang - 180)) > 1) out.push(Math.round(ang * 10) / 10);
  }
  return out;
}

describe('Leipziger 1 B0: Trapezkern auch außerhalb des Gelenks', () => {
  it('Bild-1-Wohnung rechtwinklig, Bäder und Abstellräume rechtwinklig; Türflügel gerade, Aufschläge Kreisbögen an der Laibung', () => {
    resetDeriveMemo();
    expect(fx.skew?.length).toBe(1);
    const accept = skewAcceptor(fx.frame, fx.skew);
    const res = generate({ ...fx.input, pipeline: 'v2' }, { caches: newCaches(), ...(accept ? { accept } : {}) } as never);
    const dto = placeDTO(resultToDTO(res, IDENTITY_FRAME, { buildingId: '', blockIndex: 0, attribution: null, maxVariants: 1 }), fx.frame, fx.skew);
    const v = dto.variants[0]!;
    expect(v, 'B0 ohne Plan').toBeDefined();
    expect(v.conform).toBe(true);
    const gen = res.variants[0]!.floor.units;
    const bad: string[] = [];
    v.units.forEach((u, k) => {
      const pid = gen[k]?.patternId ?? '';
      for (const r of u.rooms) {
        // Nebenräume überall, in der Wohnung aus Bild 1 jeder Raum außer dem Schlafen an der schiefen Fassade
        // seit 11.12.2026 kein Trapezkern mehr (Nutzer: „Alle Ecktreppenhäuser komplett rechtwinklig“): den Keil nehmen Aufenthaltsräume
        // an der schiefen Fassade (hier die Wohnküche), Bäder, Abstellräume und Diele bleiben rechtwinklig
        // seit 12.12.2026 keine keilförmigen Wände mehr: liegt ein Abstell zwischen Kern und Diele, nimmt die Diele den Keil auf
        // (Nutzer: „Diele wird schief“)
        const strict = /^(BAD|ABSTELL|HWR)$/.test(r.type) || (pid === 'Z2-2Zi-STREIFEN_TIEF-a' && !/^(SCHLAFEN|WOHNKUECHE|DIELE|FLUR)$/.test(r.type));
        if (!strict) continue;
        const s = skewedAngles(r.polygon);
        if (s.length) bad.push(`${pid} ${r.type} ${r.areaM2.toFixed(1)} [${s.join(', ')}]`);
      }
    });
    expect(bad, bad.join(' | ')).toEqual([]);
    // Treppenhaus rechtwinklig: Treppe, Podest und Aufzug ohne schiefe Ecken
    const coreBad = v.cores.flatMap((c) => [c.stair, c.landing, ...(c.lift ? [c.lift] : [])].flatMap((q) => skewedAngles(q)));
    expect(coreBad, 'Kern schief').toEqual([]);
    // Zeichnung: jeder Türflügel behält seine Länge (≈ Türbreite), jeder Aufschlag ist ein Kreisbogen, dessen Mitte an einer Laibung liegt
    const jambs = v.doors.flatMap((d) => [d.a, d.b]);
    const near = (p: P) => Math.min(...jambs.map((q) => Math.hypot(q.x - p.x, q.y - p.y)));
    const arcs = v.drawing.filter((d) => d.s === 'doorSwing' && d.p.length >= 3);
    expect(arcs.length).toBeGreaterThan(10);
    for (const d of arcs) {
      const a = d.p[0]!, m = d.p[Math.floor(d.p.length / 2)]!, c = d.p[d.p.length - 1]!;
      const D = 2 * (a.x * (m.y - c.y) + m.x * (c.y - a.y) + c.x * (a.y - m.y));
      const ctr = { x: ((a.x ** 2 + a.y ** 2) * (m.y - c.y) + (m.x ** 2 + m.y ** 2) * (c.y - a.y) + (c.x ** 2 + c.y ** 2) * (a.y - m.y)) / D, y: ((a.x ** 2 + a.y ** 2) * (c.x - m.x) + (m.x ** 2 + m.y ** 2) * (a.x - c.x) + (c.x ** 2 + c.y ** 2) * (m.x - a.x)) / D };
      const rs = d.p.map((q) => Math.hypot(q.x - ctr.x, q.y - ctr.y));
      expect(Math.max(...rs) - Math.min(...rs), 'Aufschlag kein Kreisbogen').toBeLessThan(0.01);
      expect(near(ctr), 'Angel nicht an einer Laibung (Wandachse bis Wandfläche)').toBeLessThan(0.2);
    }
    // dieselbe 2-Zi (Bild 1) bleibt geplant
    const streifen = gen.find((u) => u.patternId === 'Z2-2Zi-STREIFEN_TIEF-a');
    expect(streifen, 'Streifen-2-Zi fehlt').toBeDefined();
    const area = (t: string) => streifen!.rooms.filter((r) => r.type === t).reduce((a, r) => a + r.areaNet, 0);
    expect(area('ABSTELL')).toBeGreaterThanOrEqual(1.0);
    expect(area('WOHNKUECHE')).toBeGreaterThanOrEqual(22);
  }, 300_000);
});
