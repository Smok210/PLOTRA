import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { assembleSite, contextFigures, lawDefaults, type SiteBundle } from '@/site';
import { generateMassings } from '@/gen/massing';
import { ifcGuid, massingToCityJson, massingToDxf, massingToGeoJson, massingToGlb, massingToIfc } from '@/export';

const b = JSON.parse(readFileSync(resolve(__dirname, '../fixtures/sites/dresden-848/bundle.json'), 'utf8')) as SiteBundle;
const { site, lawHints } = assembleSite(b);
const law = lawDefaults(site, contextFigures(site), lawHints);
const m = generateMassings(site, law).variants[0]!;
/** nur druckbares ASCII plus Tab/Zeilenumbruch */
const asciiOnly = (t: string) => [...t].every((c) => { const k = c.charCodeAt(0); return k === 9 || k === 10 || k === 13 || (k >= 32 && k <= 126); });
const units = [{ buildingId: m.buildings[0]!.id, storeys: [1, 2], storeyHeightM: 3, units: [{ id: 'u1', unitType: '3Zi' as const, ring: m.buildings[0]!.volumes[0]!.footprint }] }];

describe('Massen-Exporte', () => {
  it('IFC 4: Kopf, eindeutige GlobalIds, alle Verweise aufgelöst, Georeferenz', () => {
    const ifc = massingToIfc(site, m, 'Test Dresden', '2026-11-06T12:00:00Z', units, 112);
    expect(ifc.startsWith('ISO-10303-21;')).toBe(true);
    expect(ifc).toContain("FILE_SCHEMA(('IFC4'));");
    expect(ifc.trimEnd().endsWith('END-ISO-10303-21;')).toBe(true);
    const lines = ifc.split('\n').filter((l) => /^#\d+=/.test(l));
    const ids = new Set(lines.map((l) => l.match(/^#(\d+)=/)![1]));
    for (const l of lines) for (const r of l.replace(/^#\d+=/, '').matchAll(/#(\d+)/g)) expect(ids.has(r[1]!)).toBe(true);
    const guids = [...ifc.matchAll(/IFC(?:PROJECT|SITE|BUILDING|BUILDINGSTOREY|BUILDINGELEMENTPROXY|SPACE|RELAGGREGATES|RELCONTAINEDINSPATIALSTRUCTURE)\('([^']+)'/g)].map((x) => x[1]!);
    expect(guids.length).toBeGreaterThan(10);
    expect(new Set(guids).size).toBe(guids.length);
    for (const g of guids) expect(g).toMatch(/^[0-3][0-9A-Za-z_$]{21}$/);
    expect(ifc).toMatch(/IFCMAPCONVERSION\(#\d+,#\d+,411414\.?,5657682\.?,112\.?/);
    expect(ifc).toContain("IFCPROJECTEDCRS('EPSG:25833'");
    expect(ifc).toContain('IFCSPACE(');
    // nur ASCII (Umlaute als \X2\…\X0\)
    expect(asciiOnly(ifc)).toBe(true);
  });
  it('IFC-GlobalId deterministisch', () => {
    expect(ifcGuid('a')).toBe(ifcGuid('a'));
    expect(ifcGuid('a')).not.toBe(ifcGuid('b'));
  });
  it('glb: Kopf, JSON-Block, Puffergröße', () => {
    const g = massingToGlb(site, m, units);
    const dv = new DataView(g.buffer, g.byteOffset, g.byteLength);
    expect(dv.getUint32(0, true)).toBe(0x46546c67);
    expect(dv.getUint32(8, true)).toBe(g.byteLength);
    const jl = dv.getUint32(12, true);
    const json = JSON.parse(new TextDecoder().decode(g.subarray(20, 20 + jl)));
    expect(json.asset.version).toBe('2.0');
    expect(json.meshes.length).toBeGreaterThan(0);
    expect(dv.getUint32(20 + jl, true)).toBe(json.buffers[0].byteLength);
  });
  it('CityJSON: Solids, Vertexindizes gültig, EPSG', () => {
    const c = JSON.parse(massingToCityJson(site, m, 112));
    expect(c.type).toBe('CityJSON');
    expect(c.metadata.referenceSystem).toContain('25833');
    const n = c.vertices.length;
    for (const o of Object.values(c.CityObjects) as { geometry?: { boundaries: number[][][][] }[] }[]) {
      for (const g of o.geometry ?? []) for (const shell of g.boundaries) for (const face of shell) for (const ring of face) for (const i of ring) expect(i).toBeLessThan(n);
    }
  });
  it('GeoJSON in WGS 84 im Raum Dresden', () => {
    const j = JSON.parse(massingToGeoJson(site, m));
    const [lon, lat] = j.features[0].geometry.coordinates[0][0];
    expect(lon).toBeGreaterThan(13.6);
    expect(lon).toBeLessThan(13.9);
    expect(lat).toBeGreaterThan(51.0);
    expect(lat).toBeLessThan(51.1);
  });
  it('DXF: Layer und Abschluss', () => {
    const d = massingToDxf(site, m);
    expect(d).toContain('01 Lageplan-Masse');
    expect(d).toContain('3DFACE');
    expect(d.trimEnd().endsWith('EOF')).toBe(true);
    expect(asciiOnly(d)).toBe(true);
  });
});

describe('Tiefgarage und Kerne im Export (RFC 026 §7/§8)', () => {
  const withTg = m.parking?.garage ? m : generateMassings(site, law).variants.find((v) => v.parking?.garage);
  it('IFC enthält die Tiefgarage als Untergeschoss, DXF eigene Layer für Kerne, Stellplätze und Tiefgarage', () => {
    expect(withTg).toBeDefined();
    const ifc = massingToIfc(site, withTg!, 'Test', '2026-11-06T12:00:00Z', [], 112);
    expect(ifc).toContain("'1. UG'");
    expect(ifc).toContain("'Tiefgarage'");
    const dxf = massingToDxf(site, withTg!);
    expect(dxf).toContain('01 Lageplan-Tiefgarage');
    expect(dxf).toContain('01 Lageplan-Kerne');
  });
});
