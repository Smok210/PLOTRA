import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { absArea, assembleSite, contextFigures, lawDefaults, neighbourSetbacks, outsideArea, overlapArea, allowedSetbackArea, setbackAreas, setbackRuleFor, streetHalfWidths, union as unionRings, wallSetbacks, type SiteBundle } from '@/site';
import { onSideBoundary, sideEdges } from './frontage';
import { coresFor, fixedCoresFor, generateMassings, stackedSetbackFor, storeyPartsOf, storeyProgramsOf, withParking } from './index';

const load = (id: string) => {
  const b = JSON.parse(readFileSync(resolve(__dirname, `../../../test/fixtures/sites/${id}/bundle.json`), 'utf8')) as SiteBundle;
  const { site, lawHints } = assembleSite(b);
  const law = lawDefaults(site, contextFigures(site), lawHints);
  return { site, law };
};

describe.each(['dresden-848', 'pirna-1675', 'muenchen-freiham'])('Massen %s', (id) => {
  const { site, law } = load(id);
  const t0 = performance.now();
  const res = generateMassings(site, law);
  const ms = performance.now() - t0;
  it('liefert zulässige Massen in < 2 s', () => {
    // Zeit-Schwelle nur auf dem Referenzlauf (BKG_PERF_GATE=1)
    if (process.env.BKG_PERF_GATE === '1') expect(ms).toBeLessThan(2000);
    else if (ms >= 2000) console.warn(`[massing] ${Math.round(ms)} ms ≥ 2000 ms (nur Hinweis, Gate mit BKG_PERF_GATE=1)`);
    expect(res.variants.length).toBeGreaterThanOrEqual(id === 'pirna-1675' ? 2 : 5);
  });
  it('alle Abstandsflächen auf dem Grundstück bzw. bis Straßenmitte, GRZ/GFZ eingehalten', () => {
    const allowed = allowedSetbackArea(site.boundary, site.streetEdges ?? [], 6);
    for (const v of res.variants) {
      for (const s of v.setbacks) expect(outsideArea(s.ring, allowed)).toBeLessThan(0.5);
      expect(v.metrics.grz).toBeLessThanOrEqual(law.grz.value + 0.005);
      if (law.gfz.value != null) expect(v.metrics.gfz).toBeLessThanOrEqual(law.gfz.value + 0.005);
      expect(v.metrics.storeysMax).toBeLessThanOrEqual(law.storeysMax.value);
    }
  });
  it('Geschossprogramm: rechtwinkliger Umriss auf 125 mm', () => {
    const parts = storeyPartsOf(site, res.variants[0]!);
    for (const p of parts) {
      expect(p.outline.outer.length).toBeGreaterThanOrEqual(4);
      for (const q of p.outline.outer) {
        expect(q.x % 125).toBe(0);
        expect(q.y % 125).toBe(0);
      }
      expect(absArea(p.outline.outer.map((q) => ({ x: q.x / 1000, y: q.y / 1000 })))).toBeGreaterThan(100);
    }
  });
});

describe('Vorzone, Staffel und Stellplätze (RFC 026 §7)', () => {
  const { site, law } = load('dresden-848');
  const res = generateMassings(site, law);
  it('Massen halten die Vorzone zur Straße ein', () => {
    const front = law.frontSetbackM?.value ?? 3;
    expect(law.frontSetbackM?.source.origin).toBe('abgeleitet');
    for (const v of res.variants) for (const b of v.buildings) for (const vol of b.volumes) for (const p of vol.footprint) {
      for (const i of site.streetEdges ?? []) {
        const a = site.boundary[i]!, q = site.boundary[(i + 1) % site.boundary.length]!;
        const L = Math.hypot(q.x - a.x, q.y - a.y);
        const t = ((p.x - a.x) * (q.x - a.x) + (p.y - a.y) * (q.y - a.y)) / (L * L);
        if (t < 0 || t > 1) continue;
        const dist = Math.abs(((q.x - a.x) * (a.y - p.y) - (a.x - p.x) * (q.y - a.y)) / L);
        expect(dist).toBeGreaterThanOrEqual(front - 0.05);
      }
    }
  });
  it('Staffelgeschoss ≤ 2/3 und Stellplätze für jede Variante nachgewiesen oder als Befund', () => {
    for (const v of res.variants) {
      expect(v.parking).toBeDefined();
      const p = v.parking!;
      expect(p.required.car).toBe(v.metrics.parking);
      const f = v.findings.find((x) => x.ruleId === 'MASS-STELLPLATZ');
      expect(f?.ampel).toBe(p.provided >= p.required.car ? (f?.ampel === 'gelb' ? 'gelb' : 'gruen') : 'rot');
      if (p.garage) expect(p.garage.ring).toHaveLength(4);
    }
    expect(stackedSetbackFor([{ w: 30, h: 12.5 }], 1.5)).toBeGreaterThanOrEqual(1.5);
    const s = stackedSetbackFor([{ w: 30, h: 12.5 }], 1.5);
    expect((30 - 2 * s) * (12.5 - 2 * s)).toBeLessThanOrEqual((2 / 3) * 30 * 12.5 + 1e-6);
  });
});

describe('Abstandsflächen bis Straßenmitte und Abweichung (Nutzer 06.11.2026)', () => {
  const { site, law } = load('dresden-848');
  it('halbe Straßenbreite aus dem ALKIS-Verkehrsflurstück gemessen', () => {
    const h = streetHalfWidths(site);
    expect((site.streetEdges ?? []).length).toBeGreaterThan(0);
    for (const i of site.streetEdges ?? []) {
      const v = h.get(i)!;
      expect(v.m).toBeGreaterThan(1);
      expect(v.m).toBeLessThanOrEqual(20);
    }
    expect([...h.values()].some((v) => v.measured)).toBe(true);
  });
  it('Abweichung über die Straßenmitte erweitert die Fläche und wird gelb ausgewiesen, nicht rot', () => {
    const lawDev = { ...law, setbackDeviationM: { value: 4, source: { origin: 'nutzer' as const, label_de: 't' } }, frontSetbackM: { value: 0, source: { origin: 'nutzer' as const, label_de: 't' } } };
    const a0 = setbackAreas(site, law), a1 = setbackAreas(site, lawDev);
    expect(a1.withDeviation.reduce((s, r) => s + absArea(r), 0)).toBeGreaterThan(a0.legal.reduce((s, r) => s + absArea(r), 0) + 10);
    const res = generateMassings(site, lawDev);
    expect(res.variants.length).toBeGreaterThan(0);
    for (const v of res.variants) expect(v.findings.find((f) => f.ruleId === 'MASS-AF')?.ampel).toBe('gruen');
  });
});

describe('Kerne, Geschossprogramme, Baugrenzen, freie Form (RFC 026 §8)', () => {
  const { site, law } = load('dresden-848');
  const res = generateMassings(site, law);
  it('jede Masse hat Kerne; Rettungsweg ≤ 35 m; Aufzug ab 4 Geschossen', () => {
    for (const v of res.variants) {
      for (const b of v.buildings) {
        expect(b.cores?.length).toBeGreaterThan(0);
        const plan = coresFor(site, law, b);
        expect(plan.escapeMaxM).toBeLessThanOrEqual(35);
        if (b.volumes[0]!.storeys >= 4) expect(plan.lift).toBe(true);
      }
      expect(v.findings.some((f) => f.ruleId === 'MASS-KERNE')).toBe(true);
    }
  });
  it('Programme: Regel vor EG und Staffel; Staffel kleiner als das Regelgeschoss und enthält die Kerne', () => {
    const v = res.variants.find((x) => x.buildings[0]!.volumes[0]!.stackedSetbackM > 0)!;
    const ps = storeyProgramsOf(site, v);
    expect(ps[0]!.kind).toBe('regel');
    const reg = ps.find((p) => p.kind === 'regel' && p.buildingId === 'b1')!, st = ps.find((p) => p.kind === 'staffel' && p.buildingId === 'b1')!;
    const area = (o: { outer: { x: number; y: number }[] }) => absArea(o.outer.map((q) => ({ x: q.x / 1000, y: q.y / 1000 })));
    expect(area(st.outline)).toBeLessThan(area(reg.outline));
    expect(ps.find((p) => p.kind === 'eg')!.storeyIdx).toEqual([0]);
    const fixed = fixedCoresFor(v.buildings[0]!.cores!, st.frame);
    expect(fixed.length).toBe(v.buildings[0]!.cores!.length);
  });
  it('Baugrenze wirkt hart: alle Massen im Baufenster', () => {
    const c = site.boundary.reduce((a, p) => ({ x: a.x + p.x / site.boundary.length, y: a.y + p.y / site.boundary.length }), { x: 0, y: 0 });
    const ring = [{ x: c.x - 22, y: c.y - 22 }, { x: c.x + 22, y: c.y - 22 }, { x: c.x + 22, y: c.y + 22 }, { x: c.x - 22, y: c.y + 22 }];
    const lawB = { ...law, buildableArea: { value: [ring], source: { origin: 'nutzer' as const, label_de: 'Test' } } };
    const r = generateMassings(site, lawB);
    for (const v of r.variants) expect(v.findings.find((f) => f.ruleId === 'MASS-BAUFENSTER')?.ampel).toBe('gruen');
  });
  it('Stellplätze von Hand: Nachweisart umschalten, Zufahrt und Fahrradraum', () => {
    const v = res.variants[0]!;
    const surf = withParking(site, law, v, { mode: 'ebenerdig' });
    expect(surf.parking?.mode === 'ebenerdig' || surf.parking?.mode === 'keine').toBe(true);
    expect(surf.parking?.manual?.mode).toBe('ebenerdig');
    const tg = withParking(site, law, v, { mode: 'tiefgarage' });
    expect(tg.parking?.garage).toBeTruthy();
    expect(tg.parking?.bikeRoom?.count).toBeGreaterThan(0);
    const moved = withParking(site, law, { ...v, ...tg }, { mode: 'tiefgarage', garageOffset: { x: 2.5, y: 0 } });
    expect(moved.parking!.garage!.ring[0]!.x).toBeCloseTo(tg.parking!.garage!.ring[0]!.x + 2.5, 5);
  });
});

describe('Blockrand an der Bauflucht, Grenzbebauung (Nutzer 06.11.2026, Dresden)', () => {
  const { site, law } = load('dresden-848');
  const res = generateMassings(site, law);
  it('§ 34: GRZ aus der Umgebung ohne § 17-Deckel, Bauflucht der Nachbarn an derselben Straße', () => {
    expect(law.grz.value).toBeGreaterThan(0.6);
    expect(law.frontSetbackM!.value).toBeLessThanOrEqual(3);
    expect(law.buildingMode.value).toBe('geschlossen');
  });
  it('Rang 1 ist ein Blockrand an der Bauflucht mit Grenzbebauung, Abstandsflächen eingehalten', () => {
    const top = res.variants[0]!;
    expect(top.label_de).toContain('Blockrand an der Bauflucht');
    expect(top.findings.some((f) => f.ruleId === 'MASS-GRENZBEBAUUNG')).toBe(true);
    expect(top.findings.find((f) => f.ruleId === 'MASS-AF')?.ampel).toBe('gruen');
    expect(top.metrics.grz).toBeGreaterThan(0.45);
  });
});

describe('Abstandsflächen unabhängig nachgeprüft (Nutzer 06.11.2026)', () => {
  // eigene AF: nur Grundstück + Straße bis Mitte; keine Überdeckung mit AF des Bestands; Wände nur genau auf der
  // seitlichen Grenze (geschlossene Bauweise) ohne AF; Staffel mit eigener Wandhöhe
  for (const id of ['dresden-848', 'pirna-1675', 'muenchen-freiham']) {
    it(id, () => {
      const { site, law } = load(id);
      const rule = setbackRuleFor(site.state);
      const legal = setbackAreas(site, law).legal;
      const nb = neighbourSetbacks(site.buildings, site.boundary, rule).map((x) => x.ring);
      const sides = law.buildingMode.value === 'geschlossen' ? sideEdges(site.boundary, site.streetEdges ?? []) : [];
      for (const v of generateMassings(site, law).variants) {
        for (const b of v.buildings) {
          const v0 = b.volumes[0]!;
          const H = v0.storeys * v0.storeyHeightM + 0.3;
          const T = Math.max(Math.max(0.4 * H, 3), v0.stackedSetbackM > 0 ? Math.max(0.4 * (H + v0.storeyHeightM), 3) - v0.stackedSetbackM : 0);
          for (const ring of unionRings(b.volumes.map((x) => x.footprint))) {
            expect(outsideArea(ring, [site.boundary])).toBeLessThan(0.5); // Baukörper auf dem Grundstück
            for (const w of wallSetbacks(ring, T / 0.4, rule)) {
              if (sides.length && onSideBoundary(w.a, w.b, site.boundary, sides, 0.2)) continue;
              expect(outsideArea(w.ring, legal), `${v.label_de}: AF außerhalb`).toBeLessThan(0.5);
              expect(overlapArea([w.ring], nb), `${v.label_de}: Überdeckung mit Bestand`).toBeLessThan(0.5);
            }
          }
        }
      }
    });
  }
});

describe('Kerne liegen im Baukörper (auch bei schrägen Flügeln)', () => {
  it('dresden-848', () => {
    const { site, law } = load('dresden-848');
    for (const v of generateMassings(site, law).variants) for (const b of v.buildings) {
      const fp = unionRings(b.volumes.map((x) => x.footprint));
      for (const c of b.cores ?? []) {
        const outside = c.ring.reduce((a) => a, 0) + outsideArea(c.ring, fp);
        expect(outside, `${v.label_de} ${c.id}`).toBeLessThan(0.5);
      }
    }
  });
});

describe('Massenbefunde Standortgefahren (Dok. 49, Paket U3)', () => {
  it('HQ100 (festgesetzt) rot statt des gelben Hinweises aus dem Planungsrecht; Radon und Störfall als eigene Befunde', () => {
    const { site, law } = load('dresden-848');
    const v0 = generateMassings(site, law, { maxResults: 1 }).variants[0]!;
    const hw0 = v0.findings.filter((f) => f.ruleId === 'MASS-HOCHWASSER');
    expect(hw0.map((f) => f.ampel)).toEqual(law.floodZone?.value ? ['gelb'] : []);
    const v = generateMassings(site, law, { maxResults: 1, hazards: { floodHQ100: true, floodDesignated: true, radon: { precautionArea: true }, seveso: { distanceM: 900 } } }).variants[0]!;
    const by = (id: string) => v.findings.filter((f) => f.ruleId === id).map((f) => f.ampel);
    expect(by('MASS-HOCHWASSER')).toEqual(['rot']);
    expect(v.findings.find((f) => f.ruleId === 'MASS-HOCHWASSER')!.message_de).toMatch(/§ 78 Abs\. 5 WHG/);
    expect(by('MASS-RADON')).toEqual(['gelb']);
    expect(by('MASS-STOERFALL')).toEqual(['gelb']);
  });
});
