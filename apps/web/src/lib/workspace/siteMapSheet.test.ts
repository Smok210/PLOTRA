import { describe, expect, it } from 'vitest';
import { locale, setLocale } from '../i18n/index.svelte';
import { render } from 'svelte/server';
import LocationMap from '../../workspace/location/LocationMap.svelte';
import { sampleSiteMap } from './__fixtures__/siteMap.sample';
import { siteMap, MAP_VIEWS, type MapView } from './siteMap.svelte';
import {
  DEFAULT_PALETTE,
  PX_MM,
  SHEET_LAYOUT,
  buildSheetSvg,
  chooseScale,
  contentBox,
  esc,
  formatSheetScale,
  mmPerMetre,
  normalizeColors,
  prefixIds,
  scaleBar,
  keepUnits,
  sheetPlanView,
  sheetSlug,
  sketchLegend,
  unwrapSvg,
  wrap,
  type LegendItem,
  type SheetInput
} from './siteMapSheet';

const map = sampleSiteMap();
const groups = [...siteMap.groups];

/** einfache Prüfung auf wohlgeformtes XML: Tags paarig, Attribute in Anführungszeichen, & nur als Entität */
function wellFormed(xml: string): string | null {
  const stack: string[] = [];
  const re = /<(\/?)([a-zA-Z][\w:-]*)((?:\s+[\w:-]+="[^"]*")*)\s*(\/?)>|<!--[\s\S]*?-->|<\?[\s\S]*?\?>|<!\[CDATA\[[\s\S]*?\]\]>/g;
  let last = 0;
  let m: RegExpExecArray | null;
  while ((m = re.exec(xml))) {
    const between = xml.slice(last, m.index);
    if (/</.test(between)) return `ungültiges Tag bei ${last}: ${between.slice(between.indexOf('<'), between.indexOf('<') + 60)}`;
    if (/&(?!(amp|lt|gt|quot|apos|#\d+|#x[0-9a-f]+);)/i.test(between)) return `rohes & bei ${last}`;
    last = re.lastIndex;
    if (!m[2]) continue;
    if (/&(?!(amp|lt|gt|quot|apos|#\d+|#x[0-9a-f]+);)/i.test(m[3] ?? '')) return `rohes & im Attribut von <${m[2]}>`;
    if (m[1]) {
      const top = stack.pop();
      if (top !== m[2]) return `</${m[2]}> schließt <${top}>`;
    } else if (!m[4]) stack.push(m[2]);
  }
  if (/</.test(xml.slice(last))) return 'ungültiges Tag am Ende';
  return stack.length ? `offen: ${stack.join(' > ')}` : null;
}

const texts: SheetInput['texts'] = { legend: 'Legende', facts: 'Kennzahlen', sources: 'Quellen', scale: 'Maßstab', noScale: 'Isometrisch, ohne Maßstab', brand: 'Standort-Tool', analysis: 'Standortanalyse' };
const legend: LegendItem[] = [
  { sym: 'plot', label: 'Grundstück' },
  { sym: 'iso', label: 'Gehzeit 5 / 10 / 15 min' },
  { sym: 'pin', label: 'Bildung', color: '#606060' },
  { sym: 'route', label: 'Weg & Steg <Netz>', color: '#383838' }
];

function sheet(view: MapView, planSvg = '<svg xmlns="http://www.w3.org/2000/svg" width="960" height="820" viewBox="0 0 960 820"><rect id="a" width="10" height="10" fill="url(#a)"/></svg>') {
  return buildSheetSvg({
    planSvg,
    plan: sheetPlanView(map, view, 'walk', groups),
    title: 'Erreichbarkeit',
    caption: 'Was ist zu Fuß in 5, 10 und 15 Minuten erreichbar, entlang echter Wege.',
    project: 'Wohnen am Elbufer',
    date: '18.11.2026',
    page: '3 / 7',
    number: '03',
    legend,
    facts: [
      { label: 'Ziele in 5 min', value: '12' },
      { label: 'Kita', value: '4 min · 320 m' }
    ],
    sources: ['© OpenStreetMap-Mitwirkende · ODbL · Stand 11.11.2026', 'Wege: eigene Berechnung entlang des Wegenetzes'],
    texts,
    idPrefix: 'p1-'
  });
}

describe('Maßstab und Ausschnitt', () => {
  it('Millimeter je Meter', () => {
    expect(mmPerMetre(5000)).toBe(0.2);
    expect(mmPerMetre(10000)).toBe(0.1);
  });

  it('1:5 000, wenn der Inhalt in den Rahmen passt, sonst 1:10 000', () => {
    expect(chooseScale({ x: 0, y: 0, w: 1200, h: 1000 })).toBe(5000);
    expect(chooseScale({ x: 0, y: 0, w: 1500, h: 1000 })).toBe(10000);
    expect(chooseScale({ x: 0, y: 0, w: 1000, h: 1300 })).toBe(10000);
    expect(chooseScale(null)).toBe(10000);
  });

  it('Rahmen in Plan-Pixeln ganzzahlig, Maßstab des Plans passt zum Blatt', () => {
    const f = SHEET_LAYOUT.frame;
    for (const v of MAP_VIEWS) {
      const pv = sheetPlanView(map, v, 'walk', groups);
      expect(pv.wPx * PX_MM).toBeCloseTo(f.w, 6);
      expect(pv.hPx * PX_MM).toBeCloseTo(f.h, 6);
      expect(Number.isInteger(pv.wPx) && Number.isInteger(pv.hPx)).toBe(true);
      if (v === 'layers') {
        expect(pv.scale).toBeNull();
        expect(pv.fixed).toBeUndefined();
      } else {
        expect([5000, 10000]).toContain(pv.scale);
        // k px/m · PX_MM mm/px = mm/m des Blattmaßstabs
        expect(pv.fixed!.k * PX_MM).toBeCloseTo(mmPerMetre(pv.scale!), 9);
        // der Inhalt liegt vollständig im Rahmen
        const box = contentBox(map, v, 'walk', groups)!;
        expect(box.w * mmPerMetre(pv.scale!)).toBeLessThanOrEqual(f.w);
        expect(box.h * mmPerMetre(pv.scale!)).toBeLessThanOrEqual(f.h);
      }
    }
    // Erreichbarkeit mit Luftlinien-Ringen: der 1-km-Ring liegt ganz im Rahmen, also immer 1:10 000
    const rings = sheetPlanView(map, 'reach', 'walk', groups, true);
    expect(rings.scale).toBe(10000);
    const rb = contentBox(map, 'reach', 'walk', groups, map.pois, true)!;
    expect(rb.x).toBeLessThanOrEqual(-1000);
    expect(rb.x + rb.w).toBeGreaterThanOrEqual(1000);
    // ohne Ringe bleibt der Ausschnitt der Isochronen
    expect(contentBox(map, 'reach', 'walk', groups)).toEqual(contentBox(map, 'reach', 'walk', groups, map.pois, false));
  });

  it('Maßstabsleiste: runde Länge, Strecke = Meter × 1000 / Maßstabszahl', () => {
    for (const d of [5000, 10000]) {
      const sb = scaleBar(d);
      expect(sb.mm).toBeCloseTo((sb.metres * 1000) / d, 9);
      expect(sb.mm).toBeGreaterThanOrEqual(30);
      expect(sb.mm).toBeLessThanOrEqual(60);
    }
    expect(scaleBar(5000).metres).toBe(200);
    expect(scaleBar(10000).metres).toBe(500);
    expect(formatSheetScale(10000)).toBe('1:10 000');
  });
});

describe('Textbausteine', () => {
  it('maskiert XML', () => {
    expect(esc('a < b & "c"')).toBe('a &lt; b &amp; &quot;c&quot;');
  });
  it('bricht nach Breite um und kürzt', () => {
    const lines = wrap('eins zwei drei vier fünf sechs sieben acht neun zehn', 20, 3.6);
    expect(lines.length).toBeGreaterThan(1);
    expect(wrap('a b c d e f g h i j k l m n o p', 4, 3.6, 2)).toHaveLength(2);
  });
  it('trennt Zahl und Einheit nie', () => {
    const src = 'Wege: eigene Berechnung entlang des Wegenetzes, zu Fuß 4,8 km/h, Rad 14 km/h.';
    for (const w of [20, 30, 40, 50, 60, 80]) {
      const lines = wrap(src, w, 2.9, 9);
      for (const l of lines) expect(l).not.toMatch(/^(km\/h|%)/);
      expect(lines.join(' ').replace(/\u00a0/g, ' ')).toBe(src);
    }
    expect(keepUnits('+2,1 % p. a.')).toBe('+2,1\u00a0%\u00a0p.\u00a0a.');
    expect(keepUnits('6 min · 480 m, 1,3 ×')).toBe('6\u00a0min · 480\u00a0m, 1,3\u00a0×');
    // keine Einheit: Wort beginnt nur mit m
    expect(keepUnits('3 mal 2 Minuten')).toBe('3 mal 2 Minuten');
  });
  it('Dateiname mit deutscher Umschrift', () => {
    expect(sheetSlug('Neustadt Flurstück 848/a-2')).toBe('neustadt-flurstueck-848-a-2');
    expect(sheetSlug('Öko-Quartier Straße')).toBe('oeko-quartier-strasse');
    expect(sheetSlug('Château Élysée')).toBe('chateau-elysee');
    expect(sheetSlug('a'.repeat(47) + ' b')).toBe('a'.repeat(47));
  });
  it('rechnet color(srgb …) in rgb() um', () => {
    expect(normalizeColors('fill:color(srgb 1 0.5 0);stroke:color(srgb 0 0 0 / 0.5)')).toBe('fill:rgb(255,128,0);stroke:rgba(0,0,0,0.5)');
  });
  it('versieht ids und Verweise mit Präfix, fremde Verweise bleiben', () => {
    const s = '<symbol id="i-kita"/><use href="#i-kita"/><path marker-end="url(#arr)" fill="url(#other)"/><marker id="arr"/><use xlink:href="#arr"/><g style="fill:url(&quot;#arr&quot;)"/>';
    const p = prefixIds(s, 'x-');
    expect(p).toContain('id="x-i-kita"');
    expect(p).toContain('href="#x-i-kita"');
    expect(p).toContain('url(#x-arr)');
    expect(p).toContain('url(#other)');
    expect(p).toContain('xlink:href="#x-arr"');
    expect(p).toContain('url(&quot;#x-arr&quot;)');
  });
  it('löst das äußere svg-Element', () => {
    const u = unwrapSvg('<svg xmlns="http://www.w3.org/2000/svg" width="960" height="820"><g/></svg>');
    expect(u.inner).toBe('<g/>');
    expect(u.viewBox).toBe('0 0 960 820');
  });
  it('Skizzen-Legende: ein Eintrag „Eigene Skizze“ in Tinte', () => {
    const mixed = sketchLegend(
      [
        { id: '1', kind: 'arrow', pts: [], tone: 'accent' },
        { id: '2', kind: 'arrow', pts: [], tone: 'accent' },
        { id: '3', kind: 'area', pts: [], tone: 'green' }
      ],
      DEFAULT_PALETTE,
      'Eigene Skizze'
    );
    expect(mixed).toEqual([{ sym: 'sketch-line', label: 'Eigene Skizze', color: DEFAULT_PALETTE.ink }]);
    const one = sketchLegend([{ id: '1', kind: 'arrow', pts: [], tone: 'green' }], DEFAULT_PALETTE, 'Eigene Skizze');
    expect(one).toEqual([{ sym: 'sketch-arrow', label: 'Eigene Skizze', color: DEFAULT_PALETTE.ink }]);
    expect(sketchLegend([], DEFAULT_PALETTE, 'Eigene Skizze')).toEqual([]);
  });
  it('Legende: Weg zum Grün mit Einfassung, weiteres Ziel, Höhenlinie, Kartenbild, Schraffur', () => {
    const P = DEFAULT_PALETTE;
    const s = buildSheetSvg({
      planSvg: '',
      plan: sheetPlanView(map, 'routes', 'walk', groups),
      title: 'Wege',
      caption: 'x',
      project: 'P',
      date: 'd',
      legend: [
        { sym: 'route', label: 'Weg · Naherholung', color: P.groups.green, casing: P.greenCase },
        { sym: 'route', label: 'Weg · Bildung', color: P.groups.education },
        { sym: 'dot', label: 'Weiteres Ziel', color: P.ink },
        { sym: 'contour', label: 'Höhenlinie' },
        { sym: 'raster', label: 'Planungskarte' },
        { sym: 'hatch', label: 'Planungsrecht (orientierend)' },
        { sym: 'sketch-line', label: 'Eigene Skizze', color: P.ink }
      ],
      facts: [],
      sources: [],
      texts
    });
    // genau eine Einfassung (nur der Weg zum Grün), in deren Farbe
    expect(s.match(/data-casing="1"/g)).toHaveLength(1);
    expect(s).toContain(`stroke="${P.greenCase}" stroke-width="1.55"`);
    expect(s).toContain('Weiteres Ziel');
    expect(s).toContain(`<circle cx="${SHEET_LAYOUT.side.x + 6}"`);
    expect(s).toContain('data-legend="7"');
    expect(wellFormed(s)).toBeNull();
  });
});

describe('Planblatt A3 quer', () => {
  it('Format, Rahmen, Kopf, Legende, Maßstab, Quellen', () => {
    const s = sheet('reach');
    expect(s.startsWith('<svg')).toBe(true);
    expect(s).toContain('width="420mm" height="297mm" viewBox="0 0 420 297"');
    const f = SHEET_LAYOUT.frame;
    expect(s).toContain(`<rect x="${f.x}" y="${f.y}" width="${f.w}" height="${f.h}" fill="none"`);
    expect(s).toContain('data-frame="plan"');
    expect(s).toContain(`data-legend="${legend.length}"`);
    expect(s).toContain('Weg &amp; Steg &lt;Netz&gt;');
    expect(s).toContain('Wohnen am Elbufer');
    // Marke nur im Fuß (Wortmarke „Plotra.“ als Kontur + „Standort-Tool“), im Kopf ohne Untertitel „Standortanalyse“
    expect(s).not.toContain('Standort-Tool · Plotra');
    expect(s.match(/data-marke="Plotra"/g)).toHaveLength(1);
    expect(s.match(/Standort-Tool/g)).toHaveLength(1);
    expect(s.match(/>Standortanalyse</g)).toHaveLength(1);
    expect(s).toContain('18.11.2026');
    expect(s).toContain('3 / 7');
    expect(s).toContain('OpenStreetMap');
    expect(s).toContain('data-north="1"');
    const pv = sheetPlanView(map, 'reach', 'walk', groups);
    const sb = scaleBar(pv.scale!);
    expect(s).toContain(`data-scalebar="${sb.metres}" data-scalebar-mm="${sb.mm.toFixed(2)}"`);
    expect(s).toContain(formatSheetScale(pv.scale!));
    // Plan im Rahmen, ids mit Präfix
    expect(s).toContain(`<svg x="${f.x}" y="${f.y}" width="${f.w}" height="${f.h}" viewBox="0 0 960 820"`);
    expect(s).toContain('id="p1-a"');
    expect(s).toContain('url(#p1-a)');
    expect(wellFormed(s)).toBeNull();
  });

  it('Schichten: ohne Maßstabsleiste, mit Hinweis', () => {
    const s = sheet('layers');
    expect(s).not.toContain('data-scalebar');
    expect(s).toContain('Isometrisch, ohne Maßstab');
    expect(wellFormed(s)).toBeNull();
  });

  it('ohne Plan: Rahmen bleibt, Datei gültig', () => {
    const s = sheet('routes', '');
    expect(s).toContain('data-frame="plan"');
    expect(wellFormed(s)).toBeNull();
  });

  it('mit dem gezeichneten Plan jeder Ansicht (Server-Rendering) wohlgeformt', () => {
    const prev = { view: siteMap.view };
    try {
      for (const v of MAP_VIEWS) {
        const pv = sheetPlanView(map, v, 'walk', groups);
        const body = render(LocationMap, { props: { map, view: v, still: true, width: pv.wPx, height: pv.hPx, controls: false, fixed: pv.fixed } }).body;
        const svg = /<svg[\s\S]*<\/svg>/.exec(body.replace(/<!--[\s\S]*?-->/g, ''))?.[0] ?? '';
        expect(svg.length).toBeGreaterThan(1000);
        const s = buildSheetSvg({
          planSvg: svg,
          plan: pv,
          title: v,
          caption: 'x',
          project: 'P',
          date: 'd',
          legend,
          facts: [],
          sources: ['© OpenStreetMap-Mitwirkende'],
          texts,
          idPrefix: `s${v}-`
        });
        expect(wellFormed(s), v).toBeNull();
        // alle ids des Plans tragen das Präfix
        expect([...s.matchAll(/\sid="([^"]+)"/g)].every((m) => m[1].startsWith(`s${v}-`))).toBe(true);
      }
    } finally {
      siteMap.view = prev.view;
    }
  });

  it('Berichtsblatt mit festgehaltenem Stand: Fortbewegung, Themen und Ebenen kommen aus dem Blatt, nicht aus der Bedienung', () => {
    const prev = { mode: siteMap.mode, groups: siteMap.groups, sheets: siteMap.sheets, sel: siteMap.selectedPoi };
    const plan = (v: MapView, extra: Record<string, unknown>) => {
      const pv = sheetPlanView(map, v, 'walk', groups);
      return render(LocationMap, { props: { map, view: v, still: true, width: pv.wPx, height: pv.hPx, controls: false, fixed: pv.fixed, ...extra } }).body;
    };
    try {
      siteMap.mode = 'walk';
      siteMap.groups = [...groups];
      const walkLive = plan('reach', {});
      const bikeFixed = plan('reach', { mode: 'bike' });
      expect(bikeFixed).not.toBe(walkLive);
      siteMap.mode = 'bike';
      expect(plan('reach', {})).toBe(bikeFixed);
      // Bedienung später umgeschaltet: das Blatt mit festem Stand bleibt gleich
      expect(plan('reach', { mode: 'walk', groups: [...groups] })).toBe(walkLive);
      // Themen
      siteMap.mode = 'walk';
      expect(plan('reach', { groups: ['green'] })).not.toBe(walkLive);
      // gewähltes Ziel der Bedienung gerät nicht ins Blatt
      siteMap.selectedPoi = map.pois[0].id;
      expect(plan('reach', { selected: null })).toBe(walkLive);
    } finally {
      siteMap.mode = prev.mode;
      siteMap.groups = prev.groups;
      siteMap.sheets = prev.sheets;
      siteMap.selectedPoi = prev.sel;
    }
  });
});
