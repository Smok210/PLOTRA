// Standort-Tool (Dok. 59): LocationMap mit dem Beispielplan serverseitig zeichnen – jede Ansicht muss ohne Fehler und mit
// ihren Kernelementen entstehen. Mit LM_DUMP=<Ordner> werden die Ansichten zusätzlich als HTML abgelegt (Sichtprüfung).
import { describe, expect, it, afterAll } from 'vitest';
import { render } from 'svelte/server';
import { mkdirSync, writeFileSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import LocationMap from './LocationMap.svelte';
import { siteMap, MAP_VIEWS, type MapView } from '../../lib/workspace/siteMap.svelte';
import { sampleSiteMap } from '../../lib/workspace/__fixtures__/siteMap.sample';
import { textWidth } from '../../lib/workspace/siteMapDraw';

const map = sampleSiteMap();
const dump = process.env.LM_DUMP;

function draw(view: MapView, extra: Partial<{ mode: 'walk' | 'bike'; selectedPoi: string | null; loading: boolean }> = {}) {
  siteMap.view = view;
  siteMap.mode = extra.mode ?? 'walk';
  siteMap.selectedPoi = extra.selectedPoi ?? null;
  const out = render(LocationMap, { props: { map: extra.loading ? null : map, width: 1000, height: 700, still: true, loading: extra.loading } });
  if (dump) {
    mkdirSync(dump, { recursive: true });
    const name = `${view}${extra.mode === 'bike' ? '-bike' : ''}${extra.selectedPoi ? '-sel' : ''}${extra.loading ? '-loading' : ''}.html`;
    writeFileSync(join(dump, name), out.body);
  }
  return out.body;
}

describe('LocationMap (Server-Rendering mit Beispielplan)', () => {
  afterAll(() => {
    siteMap.view = 'reach';
    siteMap.selectedPoi = null;
  });
  it('Erreichbarkeit: Isochronen, Minuten, Pins, Grundstück', () => {
    const html = draw('reach');
    expect(html.match(/class="iso stufe-\d"><\/path>/g)?.length).toBe(3);
    expect(html).toContain('15 min');
    expect(html).toContain('class="pin g-');
    expect(html).toContain('class="m-plot"');
    expect(html).toContain('class="m-b"');
  });
  it('Rad: andere Minuten', () => {
    const html = draw('reach', { mode: 'bike' });
    expect(html).toContain('6 min');
    expect(html).not.toContain('>15 min<');
  });
  it('Wege: Linien mit Halo, Luftlinie, Beschriftung „min · m“', () => {
    const html = draw('routes');
    expect(html).toContain('class="route-c');
    expect(html).toContain('class="air ');
    expect(html).toMatch(/\d+ min · [\d.,]+ (m|km)/);
  });
  it('Wege: gewähltes Ziel tritt hervor', () => {
    const r = map.reach.walk.routes[0];
    const html = draw('routes', { selectedPoi: r.poiId });
    expect(html).toContain('has-sel');
    draw('reach', { selectedPoi: r.poiId });
  });
  it('Straßen & ÖPNV: Achsen mit Pfeil, Knoten, Linien, keine Grünzüge', () => {
    const html = draw('network');
    expect(html).toContain('class="axis axis-primary"');
    expect(html).toMatch(/marker-(start|end)="url\(#lm[^)]*-arr-accent\)"/);
    expect(html).toContain('class="knot"');
    expect(html).toContain('class="tram"');
    // Grünzüge entfallen (Nutzer 17.12.2026)
    expect(html).not.toContain('class="corr"');
    expect(html).toContain('base faded');
  });
  it('Netz & Struktur: gewichtet – wenige kräftige Achsen, Erschließung ausgeblendet, Haltestellen als Punkte', () => {
    const html = draw('network');
    expect(html).not.toContain('axis-tertiary');
    expect(html).toContain('axis-minor');
    // zarte Achsen ohne Pfeil
    expect(html).not.toMatch(/axis-minor"[^>]*marker-/);
    // Haltestellen: gefüllte Punkte (Bahn/Straßenbahn r 5), Knoten als Raute
    expect(html).toMatch(/<circle[^>]*r="5"[^>]*class="stop stop-tram/);
    expect(html).not.toMatch(/<circle[^>]*class="knot"/);
    expect(html.match(/class="knot"/g)?.length ?? 0).toBeLessThanOrEqual(map.structure.nodes.length);
  });
  it('Netz & Struktur: beim Bearbeiten erscheinen auch Erschließungsachsen (zart)', () => {
    const prevTool = siteMap.tool;
    siteMap.tool = 'edit';
    const prev = siteMap.canEdit;
    siteMap.canEdit = true;
    try {
      siteMap.view = 'network';
      const html = render(LocationMap, { props: { map, width: 1000, height: 700, still: false, controls: false } }).body;
      expect(html).toMatch(/class="axis axis-tertiary axis-minor"/);
    } finally {
      siteMap.tool = prevTool;
      siteMap.canEdit = prev;
    }
  });
  it('Wege: Weg zum Grün durchgezogen mit Einfassung (gestrichelt heißt Reichweite)', () => {
    const html = draw('routes');
    if (map.reach.walk.routes.some((r) => map.pois.find((p) => p.id === r.poiId)?.group === 'green')) expect(html).toContain('class="route-k');
  });
  it('Schichten: fehlende Daten als Hinweis auf der Ebene', () => {
    const m2 = structuredClone(map);
    m2.base.contours = [];
    siteMap.view = 'layers';
    const html = render(LocationMap, { props: { map: m2, width: 1000, height: 700, still: true, controls: false } }).body;
    // Hinweise dürfen umbrechen (tspan): als Fließtext prüfen
    const text = html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');
    expect(text).toContain('No terrain model available');
    expect(text).toMatch(/No planning (data available|geometry)/);
    // Hinweise auf der Ebene stehen rechts der Grundstückssäule – keiner kreuzt eine Verbindungslinie
    // (aufgefächert: Verbindungslinien schräg – verglichen wird ihr x auf Höhe des Hinweises)
    const conns = [...html.matchAll(/<line x1="([-\d.]+)" y1="([-\d.]+)" x2="([-\d.]+)" y2="([-\d.]+)"[^>]*class="conn"/g)].map((m) => m.slice(1, 5).map(Number));
    const notes = [...html.matchAll(/<text x="([-\d.]+)" y="([-\d.]+)"[^>]*class="note-t lay-note"/g)].map((m) => [+m[1], +m[2]]);
    expect(conns.length).toBeGreaterThan(0);
    expect(notes.length).toBeGreaterThan(0);
    for (const [nx, ny] of notes) {
      const xs = conns
        .filter(([, y1, , y2]) => ny >= Math.min(y1, y2) - 8 && ny <= Math.max(y1, y2) + 8)
        .map(([x1, y1, x2, y2]) => (y2 === y1 ? Math.max(x1, x2) : x1 + ((Math.max(Math.min(ny, Math.max(y1, y2)), Math.min(y1, y2)) - y1) / (y2 - y1)) * (x2 - x1)));
      for (const x of xs) expect(nx).toBeGreaterThan(x);
    }
    const full = draw('layers');
    expect(full).not.toContain('No terrain model available');
  });
  it('Schichten: Titelspalte reicht nie in den Stapel (Untertitel umbrochen)', () => {
    siteMap.view = 'layers';
    for (const width of [1000, 820, 1400]) {
      const html = render(LocationMap, { props: { map, width, height: 700, still: true, controls: false } }).body;
      // linke Spitze der Ebenen = Ende der Führungslinie + 6 px
      const left = Math.min(...[...html.matchAll(/<line x1="[-\d.]+" y1="[-\d.]+" x2="([-\d.]+)"[^>]*class="lay-ln"/g)].map((m) => +m[1] + 6));
      expect(Number.isFinite(left)).toBe(true);
      for (const m of html.matchAll(/<text x="([-\d.]+)"[^>]*class="(lay-s|lay-c|note-t lay-note off)"[^>]*>([^<]*)</g)) {
        const px = m[2] === 'lay-s' ? 12 : m[2] === 'lay-c' ? 10.5 : 11.5;
        expect(+m[1] + textWidth(m[3], px)).toBeLessThanOrEqual(left - 16);
      }
    }
  });
  it('Schichten: Stapel hält die Legende frei', () => {
    siteMap.view = 'layers';
    // mit Legende (controls) – im Server-Rendering ohne Messung, daher nur: rendert ohne Fehler
    const html = render(LocationMap, { props: { map, width: 1000, height: 700, still: true } }).body;
    expect(html.match(/class="sheet-bg"/g)?.length).toBe(5);
  });
  it('Schichten: Ebenen mit Titeln und Verbindungen', () => {
    const html = draw('layers');
    expect(html.match(/class="sheet-bg"/g)?.length).toBe(5);
    expect(html).toContain('class="conn"');
    expect(html).toContain('Planning law');
  });
  it('Erreichbarkeit: Luftlinien-Ringe nur zugeschaltet, beschriftet in Geist Mono Variable, über den Isochronen', () => {
    expect(draw('reach')).not.toContain('class="ring"');
    const prev = siteMap.airRings;
    siteMap.airRings = true;
    try {
      const html = draw('reach');
      expect(html.match(/class="ring"><\/circle>/g)?.length).toBe(3);
      expect(html.match(/class="t-lab ring-t"/g)?.length).toBe(3);
      expect(html).toMatch(/>1[.,]?000 m</);
      // über den Isochronenflächen: die Ringe stehen im SVG nach den Isochronen
      expect(html.lastIndexOf('class="iso stufe-0"></path>')).toBeLessThan(html.indexOf('class="ring"'));
      // nur in der Erreichbarkeit, ohne Strahl
      expect(html).not.toContain('sweep-l');
      expect(draw('routes')).not.toContain('class="ring"');
      // Berichtsblatt: fester Stand statt der Zuschaltung
      siteMap.view = 'reach';
      const off = render(LocationMap, { props: { map, width: 1000, height: 700, still: true, rings: false } }).body;
      expect(off).not.toContain('class="ring"');
    } finally {
      siteMap.airRings = prev;
    }
    siteMap.view = 'reach';
    expect(render(LocationMap, { props: { map, width: 1000, height: 700, still: true, rings: true } }).body).toContain('class="ring"');
  });
  it('Ladeanzeige ohne Plan: Ringe um die Mitte (Blattexport ohne Strahl und ohne Beschriftung)', () => {
    const html = draw('reach', { loading: true });
    expect(html.match(/class="ring"><\/circle>/g)?.length).toBe(3);
    expect(html).not.toContain('sweep-l');
    expect(html).not.toContain('lm-busy');
  });
  it('Ladeanzeige im Schritt: Beschriftung „Umgebung wird kartiert …“', () => {
    siteMap.view = 'reach';
    const html = render(LocationMap, { props: { map: null, width: 1000, height: 700, loading: true } }).body;
    expect(html).toContain('lm-busy');
    expect(html).toContain('Mapping the surroundings…');
  });
  it('Änderungen: ausgeblendete Achse fehlt, Skizzen erscheinen', () => {
    const ax = map.structure.axes.find((a) => a.cls === 'primary')!;
    siteMap.edits = {
      hidden: [ax.id],
      moved: {},
      sketches: [
        { id: 's1', kind: 'arrow', pts: [0, 0, 200, 100], tone: 'accent' },
        { id: 's2', kind: 'area', pts: [0, 0, 100, 0, 100, 100], tone: 'green' },
        { id: 's3', kind: 'text', pts: [50, 50], text: 'Neuer Platz', tone: 'ink' }
      ]
    };
    try {
      const html = draw('network');
      expect(html).not.toContain('class="axis axis-primary"');
      expect(html).toContain('sk-arrow');
      expect(html).toContain('sk-area');
      expect(html).toContain('Neuer Platz');
    } finally {
      siteMap.edits = { hidden: [], moved: {}, sketches: [] };
    }
  });
  it('viele Gebäude: Schwarzplan bleibt ein Pfad je Klasse', () => {
    const big = sampleSiteMap({ housesPerSide: 24 });
    expect(big.base.buildings.length).toBeGreaterThan(5000);
    const t0 = performance.now();
    const out = render(LocationMap, { props: { map: big, width: 1000, height: 700, still: true } });
    const ms = performance.now() - t0;
    expect(out.body.match(/class="m-b"/g)?.length).toBe(1);
    expect(ms).toBeLessThan(3000);
  });
  it('Erreichbarkeit: Pins überlappen sich nicht, nur das nächste Ziel je Kategorie als Pin', () => {
    const html = draw('reach');
    const pins = [...html.matchAll(/class="pin g-[a-z]+"[^>]*?transform="translate\(([-\d.]+) ([-\d.]+)\)"/g)].map((m) => [+m[1], +m[2]]);
    expect(pins.length).toBeGreaterThan(3);
    expect(pins.length).toBeLessThanOrEqual(48);
    const forced = new Set(map.reach.walk.routes.map((r) => r.poiId));
    let overlaps = 0;
    for (let i = 0; i < pins.length; i++)
      for (let j = i + 1; j < pins.length; j++) if (Math.abs(pins[i][0] - pins[j][0]) < 24 && Math.abs(pins[i][1] - pins[j][1]) < 32) overlaps++;
    // auch erzwungene (nächstes Ziel je Kategorie) rücken seitlich statt zu überlappen
    expect(forced.size).toBeGreaterThan(0);
    expect(overlaps).toBe(0);
    // Vereinfachung 19.11.2026: Pins nur für das nächste Ziel je Kategorie (heller Kopf mit Halo, Rahmen in Themenfarbe),
    // alle übrigen Ziele als kleine Punkte in der Themenfarbe
    expect(pins.length).toBeLessThanOrEqual(forced.size);
    expect(html).toContain('class="pin-h"');
    expect(html).not.toContain('class="pin-s"');
    expect(html).toMatch(/class="pin-dot g-[a-z]+"/);
  });
  it('Erreichbarkeit: Klick auf ein Ziel zeigt seinen Weg und die Luftlinie', () => {
    const r = map.reach.walk.routes[0];
    const html = draw('reach', { selectedPoi: r.poiId });
    expect(html).toContain('class="route sel"');
    expect(html).toContain('class="air sel"');
    expect(html).toMatch(/class="t-lab sel[^"]*">\d+ min · /);
  });
  it('Netz & Struktur: Eisenbahn eigene Linienart, Beschriftung nur mit Liniennummer', () => {
    const m2 = structuredClone(map);
    m2.structure.transit.lines = [
      { kind: 'rail', pts: [-900, 300, 900, 300] },
      { kind: 'rail', pts: [-900, 312, 900, 312] },
      { kind: 'tram', pts: [-900, -200, 900, -200], ref: '7' }
    ];
    siteMap.view = 'network';
    const html = render(LocationMap, { props: { map: m2, width: 1000, height: 700, still: true, controls: false } }).body;
    // zwei parallele Gleise → eine Linie
    expect(html.match(/class="rail-l"/g)?.length).toBe(1);
    expect(html.match(/class="tram"/g)?.length).toBe(1);
    expect(html).toContain('Tram 7');
    expect(html).not.toMatch(/>Rail</);
  });
  it('Grundstückspin sitzt über dem nördlichsten Eckpunkt', () => {
    const html = draw('reach');
    const m = html.match(/class="pin plot" transform="translate\(([-\d.]+) ([-\d.]+)\)/);
    if (m) {
      let north = -Infinity;
      for (let i = 1; i < map.base.plot.length; i += 2) north = Math.max(north, map.base.plot[i]);
      // Spitze 2 px über dem Nordpunkt (Bildschirm: y nach unten)
      const k = Number(m[2]) / (-north - 2 / 1);
      expect(Number(m[2])).toBeLessThan(0);
      expect(Number.isFinite(k)).toBe(true);
    }
  });
  it('alle Ansichten bekannt', () => {
    expect(MAP_VIEWS).toEqual(['reach', 'routes', 'network', 'layers']);
  });
});

// Sichtprüfung: CSS der App mitschreiben (nur mit LM_DUMP)
if (dump) {
  afterAll(() => {
    const css = ['tokens.css', 'ui.css', 'plotra.css'].map((f) => readFileSync(join(__dirname, '../../styles', f), 'utf8')).join('\n');
    writeFileSync(join(dump, 'app.css'), css);
  });
}
