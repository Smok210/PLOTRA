/**
 * Echter Abruf der Legende je Katalogeintrag (wie die Dienstprüfung in Dok. 46) über den Abrufweg des Servers
 * (lib/layerLegends.ts fetchLayerLegend). Nur mit REAL_LEGENDS=1 – nie Live-Dienste im normalen Testlauf.
 * Gibt je Ebene die Herkunft der Legende aus; mit LEGEND_DUMP=<Datei> zusätzlich alle Legenden als JSON.
 *
 *   REAL_LEGENDS=1 npx vitest run test/layerLegendsReal.test.ts --silent=false
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import type { AppConfig } from '../src/config.js';
import { layerCatalog } from '../src/lib/layerCatalog.js';
import { fetchLayerLegend, type LayerLegend } from '../src/lib/layerLegends.js';

describe.skipIf(!process.env.REAL_LEGENDS)('Legenden der Kartenebenen: echter Abruf je Katalogeintrag', () => {
  it('jede Ebene hat eine Legende aus dem Dienst, eine Kataloglegende oder einen begründeten Hinweis', async () => {
    const cfg = { mapboxPublicToken: 'pk.test', publicBaseUrl: 'http://localhost', offlineLayers: false, filesDir: fs.mkdtempSync(path.join(os.tmpdir(), 'plotra-legends-')) } as unknown as AppConfig;
    const all: Record<string, LayerLegend> = {};
    const rows: string[] = [];
    for (const l of layerCatalog(cfg)) {
      const t0 = Date.now();
      const g = await fetchLayerLegend(l, cfg);
      all[l.layerId] = g;
      rows.push([l.layerId, l.layerName, g.origin, `${g.images.length} Bild(er) ${g.images.map((i) => `${i.width}x${i.height}`).join(',')}`, `${g.entries.length} Zeilen`, g.serviceIssue ?? '', `${Date.now() - t0} ms`].join(' | '));
      // nie stumm leer: Legende oder Hinweis
      expect(g.entries.length + g.images.length > 0 || !!g.note, l.layerId).toBe(true);
      // wer im Katalog „aus dem Dienst“ erwartet, bekommt sie auch (sonst ist der Katalogeintrag zu prüfen)
      if ((l.legend?.from ?? 'service') === 'service') expect(g.origin, `${l.layerId}: ${g.serviceIssue ?? ''}`).toBe('service');
    }
    console.log(rows.join('\n'));
    if (process.env.LEGEND_DUMP) fs.writeFileSync(process.env.LEGEND_DUMP, JSON.stringify(all));
  }, 600_000);
});
