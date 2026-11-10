import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { SiteModel, XY } from '@/model';
import { parseXPlan, xplanToLaw, crsFromSrsName, sumArea } from './index';

const FIXTURE = readFileSync(resolve(__dirname, '../../test/fixtures/xplan/beispiel-bplan.gml'), 'utf8');
const ORIGIN: XY = { x: 411000, y: 5656000 };
const rect = (x0: number, y0: number, x1: number, y1: number): XY[] => [{ x: x0, y: y0 }, { x: x1, y: y0 }, { x: x1, y: y1 }, { x: x0, y: y1 }];
const site = (boundary: XY[]): Pick<SiteModel, 'origin' | 'boundary' | 'crs'> => ({ origin: ORIGIN, boundary, crs: 'EPSG:25833' });

describe('parseXPlan – Fixture', () => {
  const x = parseXPlan(FIXTURE);

  it('liest Plankopf, Version und Koordinatensystem', () => {
    expect(x.plan).toMatchObject({ name: 'Testquartier Am Beispielweg', nummer: 'B-999', rechtsstand: 'In Kraft getreten', inkrafttreten: '2019-06-14', crs: 'EPSG:25833', version: '5.4' });
    expect(x.geltungsbereich).toHaveLength(4);
    expect(x.geltungsbereich?.[0]).toEqual([410980, 5655990]);
  });

  it('liest die Baugebietsteilflächen mit Maß der Nutzung, Bauweise und Höhen', () => {
    expect(x.areas).toHaveLength(2);
    const [wa, mi] = x.areas;
    expect(wa).toMatchObject({ id: 'WA1', use: 'WA', grz: 0.4, gfz: 1.2, zMax: 4, bauweise: 'offen', traufeMaxM: 12.5, firstMaxM: 16, hoehenbezug_de: 'Geländeoberkante' });
    expect(wa?.hoeheMaxM).toBeUndefined(); // absolute Höhe (DHHN) nicht übernommen
    expect(wa?.ring).toHaveLength(4);
    expect(mi).toMatchObject({ id: 'MI2', use: 'MI', gr: 600, gf: 1800, zZwingend: 3, bauweise: 'geschlossen' });
    expect(mi?.grz).toBeUndefined();
    expect(mi?.ring).toEqual([[411025, 5656000], [411080, 5656000], [411080, 5656030], [411025, 5656030]]);
    expect(x.warnings_de.some((w) => w.includes('131,5') && w.includes('absolut DHHN'))).toBe(true);
  });

  it('liest Baufenster, Baugrenzen, Baulinien (Curve aus Segmenten) und Straßenflächen', () => {
    expect(x.buildable).toHaveLength(2);
    expect(x.baugrenzen).toEqual([[[411005, 5656020], [411035, 5656020]]]);
    expect(x.baulinien).toEqual([[[411005, 5656005], [411020, 5656005], [411035, 5656005]]]);
    expect(x.strassen).toHaveLength(1);
    expect(x.gemeinbedarf).toHaveLength(0);
  });
});

describe('xplanToLaw', () => {
  const x = parseXPlan(FIXTURE);

  it('wählt die Teilfläche mit der größten Überdeckung (WA1) und übernimmt die Werte mit Quelle', () => {
    const law = xplanToLaw(x, site(rect(0, 0, 40, 30)));
    expect(law.basis?.value).toBe('bplan');
    expect(law.planName?.value).toBe('Testquartier Am Beispielweg');
    expect(law.landUse?.value).toBe('WA');
    expect(law.grz?.value).toBe(0.4);
    expect(law.gfz?.value).toBe(1.2);
    expect(law.storeysMax?.value).toBe(4);
    expect(law.storeysMandatory).toBeUndefined();
    expect(law.eavesMaxM?.value).toBe(12.5);
    expect(law.ridgeMaxM?.value).toBe(16);
    expect(law.heightMaxM).toBeUndefined();
    expect(law.buildingMode?.value).toBe('offen');
    expect(law.grz?.source).toEqual({ origin: 'daten', label_de: 'B-Plan Testquartier Am Beispielweg (XPlanung), Teilfläche WA1: GRZ 0,4' });
    expect(law.notes_de?.some((n) => n.includes('mehreren Teilflächen') && n.includes('MI2'))).toBe(true);
  });

  it('schneidet das Baufenster mit dem Grundstück (lokale Meter)', () => {
    const law = xplanToLaw(x, site(rect(0, 0, 40, 30)));
    const b = law.buildableArea?.value ?? [];
    expect(sumArea(b)).toBeCloseTo(450, 1); // 30 × 15 m
    const xs = b.flatMap((r) => r.map((p) => p.x));
    expect(Math.min(...xs)).toBeCloseTo(5, 3);
    expect(Math.max(...xs)).toBeCloseTo(35, 3);
  });

  it('rechnet GR/GF absolut über die Grundstücksfläche in GRZ/GFZ um (MI2)', () => {
    const law = xplanToLaw(x, site(rect(30, 0, 70, 30))); // 1 200 m² ganz in MI2
    expect(law.landUse?.value).toBe('MI');
    expect(law.grz?.value).toBeCloseTo(0.5, 6);
    expect(law.gfz?.value).toBeCloseTo(1.5, 6);
    expect(law.grz?.source.label_de).toContain('GR 600 m², umgerechnet über Grundstücksfläche 1.200 m²');
    expect(law.storeysMax?.value).toBe(3);
    expect(law.storeysMandatory?.value).toBe(3);
    expect(law.buildingMode?.value).toBe('geschlossen');
    expect(law.eavesMaxM).toBeUndefined();
    expect(sumArea(law.buildableArea?.value ?? [])).toBeCloseTo(75 + 500, 1);
  });

  it('meldet ein Grundstück außerhalb aller Teilflächen', () => {
    const law = xplanToLaw(x, site(rect(200, 200, 220, 220)));
    expect(law.basis?.value).toBe('bplan');
    expect(law.grz).toBeUndefined();
    expect(law.notes_de?.some((n) => n.includes('keine Baugebietsteilfläche'))).toBe(true);
    expect(law.notes_de?.some((n) => n.includes('Geltungsbereich'))).toBe(true);
  });
});

const mini = (ns: string, prefix: string, gmlNs: string, area: string): string => {
  const p = prefix ? `${prefix}:` : '';
  const decl = prefix ? `xmlns:${prefix}="${ns}"` : `xmlns="${ns}"`;
  return `<?xml version="1.0"?>
<${p}XPlanAuszug ${decl} xmlns:g="${gmlNs}">
  <g:featureMember><${p}BP_Plan g:id="P"><${p}name>Mini &amp; Co</${p}name></${p}BP_Plan></g:featureMember>
  <g:featureMember><${p}BP_BaugebietsTeilFlaeche g:id="T1">
    <${p}position><g:Polygon srsName="urn:ogc:def:crs:EPSG::25832"><g:exterior><g:LinearRing>
      <g:posList srsDimension="3">500000 5500000 0 500010 5500000 0 500010 5500010 0 500000 5500000 0</g:posList>
    </g:LinearRing></g:exterior></g:Polygon></${p}position>
    ${area}
  </${p}BP_BaugebietsTeilFlaeche></g:featureMember>
</${p}XPlanAuszug>`;
};

describe('parseXPlan – Varianten und Warnungen', () => {
  it('liest XPlanung 5.4 (Präfix xplan) und 6.0 (Standard-Namensraum) gleich', () => {
    const body = (p: string): string => `<${p}GRZ>0,35</${p}GRZ><${p}Zmax>3</${p}Zmax><${p}besondereArtDerBaulNutzung>1100</${p}besondereArtDerBaulNutzung>`;
    const v54 = parseXPlan(mini('http://www.xplanung.de/xplangml/5/4', 'xplan', 'http://www.opengis.net/gml/3.2', body('xplan:')));
    const v60 = parseXPlan(mini('http://www.xplanung.de/xplangml/6/0', '', 'http://www.opengis.net/gml/3.2', body('')));
    expect(v54.plan.version).toBe('5.4');
    expect(v60.plan.version).toBe('6.0');
    for (const v of [v54, v60]) {
      expect(v.plan.name).toBe('Mini & Co');
      expect(v.plan.crs).toBe('EPSG:25832');
      expect(v.areas[0]).toMatchObject({ use: 'WR', grz: 0.35, zMax: 3 });
      expect(v.areas[0]?.ring).toEqual([[500000, 5500000], [500010, 5500000], [500010, 5500010]]); // 3D → 2D
    }
  });

  it('warnt bei fehlenden Werten, nur allgemeiner Art und Höhen ohne Bezugspunkt', () => {
    const x = parseXPlan(mini('http://www.xplanung.de/xplangml/6/0', 'xp', 'http://www.opengis.net/gml/3.2',
      `<xp:allgArtDerBaulNutzung>1000</xp:allgArtDerBaulNutzung>
       <xp:hoehenangabe><xp:XP_Hoehenangabe><xp:hoehenbezug>2000</xp:hoehenbezug><xp:hMax>9</xp:hMax></xp:XP_Hoehenangabe></xp:hoehenangabe>`));
    const w = x.warnings_de.join('\n');
    expect(w).toContain('weder GRZ noch GR');
    expect(w).toContain('weder GFZ noch GF');
    expect(w).toContain('keine Zahl der Vollgeschosse');
    expect(w).toContain('nur allgemeine Art');
    expect(w).toContain('ohne Bezugspunkt');
    expect(w).toContain('Rechtsstand');
    expect(w).toContain('Geltungsbereich fehlt');
    expect(x.areas[0]?.use).toBe('WA');
    expect(x.areas[0]?.traufeMaxM).toBeUndefined();
    const law = xplanToLaw(x, { origin: { x: 500000, y: 5500000 }, boundary: rect(0, 0, 10, 10), crs: 'EPSG:25832' });
    expect(law.landUse?.source.origin).toBe('annahme');
    expect(law.grz).toBeUndefined();
    expect(law.notes_de?.some((n) => n.includes('weder GRZ noch GR'))).toBe(true);
  });

  it('übernimmt HBA (5000) als Gebäudehöhe und übergeht Sockelhöhe (4000) mit Hinweis (XP_ArtHoehenbezugspunkt)', () => {
    const h = (pkt: string, v: number): string => `<xp:hoehenangabe><xp:XP_Hoehenangabe><xp:hoehenbezug>2000</xp:hoehenbezug><xp:bezugspunkt>${pkt}</xp:bezugspunkt><xp:hMax>${v}</xp:hMax></xp:XP_Hoehenangabe></xp:hoehenangabe>`;
    const x = parseXPlan(mini('http://www.xplanung.de/xplangml/6/0', 'xp', 'http://www.opengis.net/gml/3.2', h('5000', 18) + h('4000', 0.5)));
    expect(x.areas[0]?.hoeheMaxM).toBe(18);
    expect(x.warnings_de.some((w) => w.includes('Sockelhöhe (SH)') && w.includes('nicht übernommen'))).toBe(true);
  });

  it('erkennt srsName-Schreibweisen', () => {
    expect(crsFromSrsName('EPSG:25833')).toBe('EPSG:25833');
    expect(crsFromSrsName('urn:ogc:def:crs:EPSG::25832')).toBe('EPSG:25832');
    expect(crsFromSrsName('http://www.opengis.net/def/crs/EPSG/0/25833')).toBe('EPSG:25833');
    expect(crsFromSrsName('EPSG:31468')).toBeNull();
  });
});
