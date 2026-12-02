// Legenden-Baustein (Nutzer 17.11.2026): zeichnet Katalogklassen (Farbe wie hinterlegt, Linie/Fläche), Symbol-Zeilen und Bilder
// eines Dienstes (nur data:-URL) und die eigenen Farbskalen mit Deckkraft und Kante wie in der Szene.
// Sichtprüfung: LEGEND_HTML_OUT=<Ordner> schreibt eine eigenständige HTML-Seite mit allen Legenden in Panel- und Ansichtsbreite;
// LEGEND_DUMP=<Datei> (JSON aus apps/api test/layerLegendsReal.test.ts) nimmt dazu die echten Legenden der Dienste.
import { describe, expect, it } from 'vitest';
import { render } from 'svelte/server';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import Legend from './Legend.svelte';
import { layerLegendModel, noiseLegend, setbackLegend, sunLegend, type LegendModel, type ServerLegend } from '../../lib/workspace/legends';
import { NOISE_COLORS } from '../../lib/workspace/environment';
import { PAL } from '../../lib/palette.gen';
import { SETBACK_STYLE } from '../../lib/scene/SceneView';

const PNG = 'data:image/png;base64,iVBORw0KGgo=';
const html = (legend: LegendModel, props: { compact?: boolean; heading?: boolean } = {}) => render(Legend, { props: { legend, ...props } }).body;

describe('Legend: ein Baustein für alle Legenden', () => {
  it('Katalogklassen: Farbfeld in der hinterlegten Farbe, Linie als Strich, Titel und Hinweis', () => {
    const g = layerLegendModel('Starkregengefahr', {
      layerId: 'r', origin: 'catalog', title: 'Überflutungstiefe', images: [],
      entries: [{ label: '10 bis < 30 cm', color: '#ccecff' }, { label: 'Flurstücksgrenze', color: '#000000', shape: 'line' }], note: 'Unter 10 cm ist nichts dargestellt.'
    });
    const body = html(g, { heading: true });
    expect(body).toContain('Starkregengefahr');
    expect(body).toContain('Überflutungstiefe');
    expect(body).toMatch(/background:\s*#ccecff/);
    expect(body).toMatch(/class="swatch line[^"]*"[^>]*style="--c:\s*#000000/);
    expect(body).toContain('10 bis &lt; 30 cm');
    expect(body).toContain('Unter 10 cm ist nichts dargestellt.');
  });

  it('Dienst: Legendenbild und Symbol-Zeile als data:-URL mit Größe; ohne `heading` kein Name', () => {
    const g = layerLegendModel('Straßenlärm Lden', { layerId: 'n', origin: 'service', title: 'Lärmpegelklasse Lden', entries: [{ label: 'Wasserschutzgebiet', image: PNG }], images: [{ src: PNG, width: 108, height: 108 }] });
    const body = html(g);
    expect(body).not.toContain('class="name');
    expect(body).toMatch(new RegExp(`<img class="pic[^"]*" src="${PNG.replace(/[+/]/g, '\\$&')}" width="108" height="108"`));
    expect(body).toMatch(/<img class="sym[^"]*" src="data:image\/png;base64,/);
    expect(body).not.toMatch(/src="https?:/);
  });

  it('eigene Skalen: Lärmfarben des Farbsaums; Abstandsflächen mit Deckkraft und Kante der Szene', () => {
    const noise = html(noiseLegend(), { compact: true });
    for (const c of Object.values(NOISE_COLORS)) expect(noise).toContain(c);
    expect(noise).toContain('> 70 dB(A)');
    const sb = html(setbackLegend());
    // frei: dunkle Schraffur mit Kante der Szene (Nutzer 18.11.2026, Variante B; Salbei 800 seit 02.12.2026)
    expect(sb).toMatch(new RegExp(`--o:\\s*${PAL.sage800.toLowerCase()}`));
    expect(sb).toMatch(new RegExp(`class="hatch[^>]*--c:\\s*${PAL.sage800.toLowerCase()};\\s*opacity:\\s*${SETBACK_STYLE.free.hatch}`));
    expect(sb).toMatch(new RegExp(`background:\\s*${PAL.orange500.toLowerCase()};\\s*opacity:\\s*${SETBACK_STYLE.conflict.fillOpacity}`));
  });

  it('ohne Legende: nur der Hinweis', () => {
    const body = html(layerLegendModel('Luftbild', { layerId: 'd', origin: 'none', entries: [], images: [], note: 'Luftbild (Foto) – keine Legende.' }));
    expect(body).toContain('Luftbild (Foto) – keine Legende.');
    expect(body).not.toContain('<ul');
    expect(body).not.toContain('<img');
  });

  // Sichtprüfung (nicht Teil des normalen Laufs): alle Legenden auf einer Seite
  it.skipIf(!process.env.LEGEND_HTML_OUT)('schreibt die Sichtprüfungs-Seite', () => {
    const out = process.env.LEGEND_HTML_OUT!;
    mkdirSync(out, { recursive: true });
    const css = (f: string) => readFileSync(new URL(f, import.meta.url), 'utf8');
    const style = /<style>([\s\S]*?)<\/style>/.exec(css('./Legend.svelte'))![1]!;
    const models: LegendModel[] = [noiseLegend(), sunLegend(), setbackLegend()];
    const dump = process.env.LEGEND_DUMP;
    if (dump && existsSync(dump)) for (const [id, g] of Object.entries(JSON.parse(readFileSync(dump, 'utf8')) as Record<string, ServerLegend>)) models.push(layerLegendModel(id, g));
    const cell = (g: LegendModel, w: number, compact: boolean) => `<div class="cell" style="width:${w}px"><div class="tag">${g.origin}</div>${html(g, { compact, heading: true })}</div>`;
    const page = `<!doctype html><meta charset="utf-8"><title>Legenden – Sichtprüfung</title><style>${css('../../styles/tokens.css')}\n${css('../../styles/ui.css')}\n${style}
      body{margin:16px;font-family:'Geist',system-ui,sans-serif;background:#f5f7f5;color:#333}
      h1{font-size:15px;margin:18px 0 8px} .grid{display:flex;flex-wrap:wrap;gap:12px;align-items:flex-start}
      .cell{background:#fff;border-radius:14px;padding:10px 12px;box-shadow:0 1px 2px rgba(0,0,0,.06),0 6px 20px rgba(0,0,0,.08);box-sizing:border-box}
      .tag{font-size:10px;color:#8a857e;text-transform:uppercase;letter-spacing:.04em;margin-bottom:4px}</style>
      <h1>Panel (Breite 250 px)</h1><div class="grid">${models.map((g) => cell(g, 250, false)).join('')}</div>
      <h1>Ansicht, kompakt (Breite 224 px)</h1><div class="grid">${models.map((g) => cell(g, 224, true)).join('')}</div>`;
    writeFileSync(`${out}/legenden.html`, page);
    expect(models.length).toBeGreaterThanOrEqual(3);
  });
});
