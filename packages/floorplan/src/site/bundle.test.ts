import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { absArea, assembleSite, contextFigures, lawDefaults, potential, type SiteBundle } from './index';

const load = (id: string): SiteBundle =>
  JSON.parse(readFileSync(resolve(__dirname, `../../test/fixtures/sites/${id}/bundle.json`), 'utf8')) as SiteBundle;

describe('Testgrundstücke', () => {
  it('Dresden 848/a + 849 + 849/a: Fläche, Bestand, Straße, § 34', () => {
    const { site, lawHints } = assembleSite(load('dresden-848'));
    expect(site.parcels).toHaveLength(3);
    expect(absArea(site.boundary)).toBeGreaterThan(3500);
    expect(absArea(site.boundary)).toBeLessThan(3620);
    expect(site.buildings.filter((b) => b.onSite).length).toBeGreaterThanOrEqual(1);
    expect(site.buildings.filter((b) => b.onSite).every((b) => b.demolish)).toBe(true);
    expect(site.streetEdges?.length).toBeGreaterThan(0);
    expect(site.convergenceDeg).toBeLessThan(0);
    const fig = contextFigures(site, 100);
    expect(fig.buildingCount).toBeGreaterThan(5);
    const law = lawDefaults(site, fig, lawHints);
    expect(law.basis.value).toBe('innenbereich');
    expect(law.floodZone?.value).toBe(true);
    expect(law.parkingPerUnit.value).toBe(0.8);
    expect(potential(site, law).units).toBeGreaterThan(10);
  });
  it('Pirna 1675: Eckgrundstück mit zwei Straßenkanten', () => {
    const { site } = assembleSite(load('pirna-1675'));
    expect(absArea(site.boundary)).toBeCloseTo(969, -1);
    expect(site.streetEdges?.length).toBeGreaterThanOrEqual(2);
    expect(site.buildings.some((b) => b.onSite)).toBe(false);
  });
  it('München Freiham: B-Plan, GRZ/GFZ aus GR/GF', () => {
    const { site, lawHints } = assembleSite(load('muenchen-freiham'));
    expect(site.state).toBe('BY');
    expect(site.crs).toBe('EPSG:25832');
    expect(lawHints.basis?.value).toBe('bplan');
    expect(lawHints.gfz?.value).toBeGreaterThan(1.6);
    expect(site.parcels[0]!.source.origin).toBe('annahme');
  });
});
