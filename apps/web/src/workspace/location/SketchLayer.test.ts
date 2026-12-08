// Standort-Tool (Dok. 59): Skizzierebene im Live-Plan (Server-Rendering) – Fangfläche beim Zeichnen, Griffe an der gewählten
// Skizze und am gewählten Vorschlag, nichts für Leser. Die Bedienung selbst (Zeigerereignisse) prüft das nicht.
import { afterEach, describe, expect, it } from 'vitest';
import { render } from 'svelte/server';
import LocationMap from './LocationMap.svelte';
import { siteMap } from '../../lib/workspace/siteMap.svelte';
import { sampleSiteMap } from '../../lib/workspace/__fixtures__/siteMap.sample';
import { EMPTY_EDITS } from '../../lib/workspace/siteMapTypes';

const map = sampleSiteMap();

function draw() {
  return render(LocationMap, { props: { width: 900, height: 600 } }).body;
}

describe('SketchLayer im Live-Plan', () => {
  afterEach(() => {
    siteMap.map = null;
    siteMap.edits = EMPTY_EDITS;
    siteMap.tool = 'select';
    siteMap.selectedShape = null;
    siteMap.canEdit = false;
    siteMap.view = 'reach';
  });

  it('Zeichenwerkzeug: Fangfläche und Werkzeugleiste ohne Farbtöne', () => {
    siteMap.map = map;
    siteMap.canEdit = true;
    siteMap.view = 'reach';
    siteMap.tool = 'line';
    const html = draw();
    expect(html).toContain('sk-capture');
    expect(html).toContain('sk-bar');
    // Skizzenfarbe entfällt (Dok. 74 Stufe 4): keine Farbtöne mehr in der Leiste
    expect(html).not.toContain('class="tone tone-');
  });

  it('gewählte Skizze: Griffe an den Punkten und Mittelgriffe', () => {
    siteMap.map = map;
    siteMap.canEdit = true;
    siteMap.edits = { ...EMPTY_EDITS, sketches: [{ id: 'k1', kind: 'line', pts: [0, 0, 100, 0, 100, 100], tone: 'accent' }] };
    siteMap.selectedShape = 'k1';
    const html = draw();
    expect(html.match(/class="sk-handle/g)?.length).toBe(3);
    expect(html.match(/class="sk-mid/g)?.length).toBe(2);
  });

  it('Bearbeiten: Griffe am gewählten Vorschlag in Netz & Struktur', () => {
    siteMap.map = map;
    siteMap.canEdit = true;
    siteMap.view = 'network';
    siteMap.tool = 'edit';
    const axis = map.structure.axes[0];
    siteMap.selectedShape = axis.id;
    const html = draw();
    expect(html.match(/class="sk-handle/g)?.length).toBe(axis.pts.length / 2);
  });

  it('Leser: keine Fangfläche, keine Griffe, keine Leiste', () => {
    siteMap.map = map;
    siteMap.canEdit = false;
    siteMap.tool = 'line';
    siteMap.edits = { ...EMPTY_EDITS, sketches: [{ id: 'k1', kind: 'line', pts: [0, 0, 100, 0], tone: 'accent' }] };
    siteMap.selectedShape = 'k1';
    const html = draw();
    expect(html).not.toContain('sk-capture');
    expect(html).not.toContain('sk-handle');
    expect(html).not.toContain('sk-bar');
    // gespeicherte Skizzen bleiben sichtbar
    expect(html).toContain('data-sketch="k1"');
  });
});
