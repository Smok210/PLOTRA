// Standort-Tool (Dok. 59), Ansicht „Schichten“: nachgeladene Höhenlinien und Planungsbilder auf den Ebenen. Der Hinweis
// „kein Geländemodell“ steht nur, wenn das Höhenmodell wirklich fehlt; Kartenbilder ersetzen die orientierende Schraffur.
import { afterEach, describe, expect, it } from 'vitest';
import { render } from 'svelte/server';
import LocationMap from '../../workspace/location/LocationMap.svelte';
import { siteMap } from './siteMap.svelte';
import { sampleSiteMap } from './__fixtures__/siteMap.sample';
import { siteMapContext, terrainKey, terrainStateOf, TERRAIN_CREDIT } from './siteMapContext.svelte';

const base = sampleSiteMap();
const noContours = () => {
  const m = structuredClone(base);
  m.base.contours = [];
  m.layers.terrainRange = undefined;
  return m;
};
const text = (html: string) => html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');
const draw = (m = noContours()) => {
  siteMap.view = 'layers';
  return render(LocationMap, { props: { map: m, width: 1000, height: 700, still: true, controls: false } }).body;
};
const key = terrainKey(base.base.origin);

afterEach(() => {
  siteMapContext.terrain = {};
  siteMapContext.loading = {};
  siteMapContext.planning = {};
  siteMap.projectId = null;
  siteMap.view = 'reach';
});

describe('Stand der Höhenlinien', () => {
  it('idle / loading / none / flat / ready', () => {
    expect(terrainStateOf(undefined, false)).toBe('idle');
    expect(terrainStateOf(undefined, true)).toBe('loading');
    expect(terrainStateOf(null, false)).toBe('none');
    expect(terrainStateOf({ contours: [], range: 0.3, min: 100, max: 100.3, interval: 0 }, false)).toBe('flat');
    expect(terrainStateOf({ contours: [{ pts: [0, 0, 10, 10], z: 100 }], range: 4, min: 98, max: 102, interval: 0.5 }, false)).toBe('ready');
  });
});

describe('Ebene „Gelände und Wasser“', () => {
  it('Höhenlinien aus dem Höhenmodell der App werden gezeichnet, mit Quelle und Höhenunterschied', () => {
    siteMapContext.terrain = {
      [key]: { contours: [{ pts: [-300, -200, 0, 0, 300, 200], z: 101 }, { pts: [-300, -100, 300, 100], z: 105 }], range: 20.2, min: 95, max: 115.2, interval: 2 }
    };
    const html = draw();
    expect(html).toMatch(/<path d="M[^"]+"[^>]*class="contour"/);
    expect(html).toMatch(/<path d="M[^"]+"[^>]*class="contour major"/);
    const s = text(html);
    expect(s).not.toContain('No terrain model available');
    expect(s).toContain('20.2');
    expect(s).toContain(TERRAIN_CREDIT.split(' ')[0]);
  });
  it('während des Ladens kein Fehlerhinweis', () => {
    siteMapContext.loading = { [key]: true };
    const s = text(draw());
    expect(s).not.toContain('No terrain model available');
    expect(s).toContain('terrain model is loading');
  });
  it('ebenes Gelände: keine Linien, kein Fehlerhinweis, Höhenunterschied genannt', () => {
    siteMapContext.terrain = { [key]: { contours: [], range: 0.3, min: 100, max: 100.3, interval: 0 } };
    const s = text(draw());
    expect(s).not.toContain('No terrain model available');
    expect(s).toContain('nearly flat terrain');
  });
  it('Höhenmodell fehlt: Hinweis auf der Ebene', () => {
    siteMapContext.terrain = { [key]: null };
    expect(text(draw())).toContain('No terrain model available');
  });
});

describe('Ebene „Planungsrecht“', () => {
  it('Kartenbild der Planungsebene in den Farben des Dienstes, beschnitten, mit Quelle – ohne Schraffurhinweis', () => {
    siteMap.projectId = 'p1';
    siteMapContext.planning = {
      [`p1|${key}`]: [{ id: 'l1', name: 'Bebauungspläne', attribution: 'Stadt Dresden', rect: { x0: -500, y0: -500, x1: 500, y1: 500 }, href: 'data:image/png;base64,AAAA' }]
    };
    const html = draw();
    expect(html).toContain('class="plan-raster"');
    // als Bild, nicht mehr als graue Maske (23.11.2026: die Flächen waren kaum zu sehen)
    // seit 04.12.2026 auf dem Relief: das Bild einmal in <defs>, gezeichnet in Dreieckskacheln (<use>) der Gruppe plan-raster
    expect(html).toMatch(/<image[^>]*id="[^"]+-pr0"[^>]*href="data:image\/png;base64,AAAA"/);
    expect(html).toMatch(/class="plan-raster"[\s\S]*?<use href="#[^"]+-pr0"/);
    expect(html).not.toContain('<mask');
    // innerhalb der beschnittenen Gruppe der Ebene
    expect(html).toMatch(/<g clip-path="url\(#[^)]+-clip\)">[\s\S]*?class="plan-raster"/);
    const s = text(html);
    expect(s).toContain('Bebauungspläne (Stadt Dresden)');
    expect(s).not.toMatch(/No planning (data available|geometry)/);
  });
});
