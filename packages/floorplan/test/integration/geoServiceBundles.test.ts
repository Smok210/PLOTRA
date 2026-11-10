// Grundstückspakete des lokalen Geodienstes (services/geo/server.mjs): prüft im Cache gespeicherte Antworten
// (databases/geo/cache/<id>/bundle.json, nicht im Repo). Ohne Cache wird übersprungen – kein Netz im Test.
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { assembleSite, contextFigures, lawDefaults, type SiteBundle } from '@/site';
import { generateMassings } from '@/gen/massing';

const CACHE = resolve(__dirname, '../../../databases/geo/cache');
const cached = (prefix: string): string[] =>
  existsSync(CACHE)
    ? readdirSync(CACHE).filter((d) => d.startsWith(prefix) && existsSync(join(CACHE, d, 'bundle.json'))).sort()
    : [];
const read = (d: string) => JSON.parse(readFileSync(join(CACHE, d, 'bundle.json'), 'utf8')) as SiteBundle;

const by = cached('by-');
const sn = cached('sn-');
const osm = cached('osm-');

describe.skipIf(!by.length)('Geodienst Bayern (Cache)', () => {
  it.each(by)('%s: Platzhalter-Flurstück, LoD2, DGM, Luftbild, OSM-Straßen ⇒ assembleSite', (d) => {
    const b = read(d);
    expect(b.state).toBe('BY');
    expect(b.crs).toBe('EPSG:25832');
    const sel = b.parcels.filter((p) => p.selected);
    expect(sel).toHaveLength(1);
    expect(sel[0]!.drawn).toBe(true);
    expect(sel[0]!.areaM2).toBe(1200);
    expect(b.buildings.length).toBeGreaterThan(0);
    expect(b.terrain?.z.some((v) => v != null)).toBe(true);
    expect(b.images.some((im) => im.kind === 'luftbild')).toBe(true);
    for (const id of ['lod2', 'dgm', 'dop', 'osm']) expect(b.sources.find((s) => s.id === id)?.licence).toBeTruthy();
    const { site, lawHints } = assembleSite(b);
    expect(site.state).toBe('BY');
    expect(site.boundary).toHaveLength(4);
    expect(site.parcelsAround?.some((p) => /Straßenverkehr/.test(p.use ?? ''))).toBe(true);
    expect(Array.isArray(site.streetEdges)).toBe(true);
    // Massen lassen sich rechnen (Platzhalter 40 × 30 m)
    const law = lawDefaults(site, contextFigures(site), lawHints);
    expect(() => generateMassings(site, law)).not.toThrow();
  });
});

describe.skipIf(!sn.length)('Geodienst Sachsen (Cache)', () => {
  it.each(sn)('%s ⇒ assembleSite', (d) => {
    const b = read(d);
    expect(b.state).toBe('SN');
    const { site } = assembleSite(b);
    expect(site.parcels.length).toBeGreaterThan(0);
  });
});

describe.skipIf(!osm.length)('Geodienst OSM-Vorschau außerhalb SN/BY (Cache)', () => {
  it.each(osm)('%s: Paket ohne Land (state null), Gebäude als Extrusion, Straßen', (d) => {
    const b = read(d) as unknown as Omit<SiteBundle, 'state'> & { state: unknown };
    expect(b.state).toBeNull();
    expect(['EPSG:25832', 'EPSG:25833']).toContain(b.crs);
    expect(b.buildings.every((g) => g.heightM > 0 && g.footprint.length >= 3)).toBe(true);
    expect(b.parcels.some((p) => /Straßenverkehr/.test(p.nutzung ?? ''))).toBe(true);
    // Geometrie selbst ist zusammensetzbar (Land nur zum Test gesetzt – im Dienst bleibt 422)
    const { site } = assembleSite({ ...(b as SiteBundle), state: 'SN' });
    expect(site.buildings.length).toBe(b.buildings.length);
  });
});
