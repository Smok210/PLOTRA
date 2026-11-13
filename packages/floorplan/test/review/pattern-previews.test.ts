/**
 * Beispielgrundrisse für die Bibliotheksansicht der Web-App (Schritt „Grundrisse“ → Grundrissbibliothek).
 *
 * Läuft nur mit PATTERN_PREVIEWS=1 (`PATTERN_PREVIEWS=1 npx vitest run test/review/pattern-previews.test.ts`) und
 * schreibt src/data/derived/pattern-previews.json: je Grundmuster der Standardbibliothek (ohne Küchenvarianten -kn/-kg)
 * EINE Ableitung UNSERES Generators auf einem synthetischen Feld der Testmatrix (derivability.ts, wie der Büro-Prüfbogen
 * muster-review.test.ts) – nur Raumrechtecke (Wandachsen, Meter), Kerbe und Schacht, keine Generatorinterna.
 * Gewählt wird das erste Feld (nach Nähe zu einer mittleren Feldgröße), dessen Ableitung die Qualitätsprüfung besteht.
 * Nach jeder Änderung an der Musterbibliothek (HAND_LIBRARY_VERSION) neu erzeugen; die Bibliotheksansicht zeigt den
 * Stand der Datei und meldet veraltete Vorschauen.
 *
 * Grenze (13.11.2026): auf den synthetischen Prüffeldern sind nur 18 von 57 Grundmustern ableitbar – viele Handmuster
 * brauchen die Kern-/Schacht- und Eingangslage echter Engine-Abschnitte (vgl. sectionAtlas.test.ts). Muster ohne
 * Ableitung erscheinen in der Bibliothek ohne Vorschau.
 */
import { describe, expect, it } from 'vitest';
import { writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import type { BoundaryLabel, Rect, UnitPattern, UnitTypeKey } from '@/model';
import { certifyLibrary } from '@/graph';
import { activeLibrary, HAND_LIBRARY_VERSION } from '@/gen/unit';
import { benchContext, benchMatrix, benchVariantsOf, derivationQuality, derivePatternOnly, forPattern, BENCH_VARIANT_LABEL_DE } from '@/gen/unit/library/derivability';
import { defaultProjectOptions } from '@/core';
import { makeProfileView, makeRulesJson } from '../fixtures/builders';

const RUN = process.env.PATTERN_PREVIEWS === '1';
const OUT = fileURLToPath(new URL('../../src/data/derived/pattern-previews.json', import.meta.url));

/** mittlere Feldgröße je Zimmerzahl (m) – Startpunkt der Suche nach einem typischen Feld */
const TYPICAL: Record<UnitTypeKey, [number, number]> = { '1Zi': [5, 8.5], '2Zi': [7.5, 10], '3Zi': [9, 11.5], '4Zi': [10.5, 11.5], '5Zi': [12, 11.5] };
const MAX_TRIES = 40;

const m = (mm: number) => Math.round(mm) / 1000;
const rectM = (r: Rect) => [m(r.x0), m(r.y0), m(r.x1), m(r.y1)] as [number, number, number, number];
const isKitchenVariant = (p: UnitPattern) => /-k[ng]$/.test(p.id);

describe.skipIf(!RUN)('Bibliothek: Beispielgrundrisse je Muster', () => {
  it('schreibt pattern-previews.json', () => {
    const lib = activeLibrary(defaultProjectOptions());
    const P = makeProfileView('SN');
    const cert = certifyLibrary(lib, makeRulesJson(), P);
    const previews: Record<string, unknown> = {};
    let ok = 0;
    for (const p of lib.filter((x) => !isKitchenVariant(x) && !x.mining)) {
      const ut = p.contract.template;
      const [tw, td] = TYPICAL[ut];
      // Felder im Anwendungsbereich des Musters (`requires`: Breite/Tiefe) zuerst, dann die Testmatrix
      const num = (re: RegExp) => { const x = p.requires.match(re); return x ? Number(x[1]) : null; };
      const wLo = num(/ctx\.width >= ([\d.]+)/) ?? tw - 1, wHi = num(/ctx\.width <= ([\d.]+)/) ?? tw + 1;
      const dLo = num(/ctx\.depth >= ([\d.]+)/) ?? td - 1, dHi = num(/ctx\.depth <= ([\d.]+)/) ?? td + 1;
      const inRange = benchVariantsOf(p).flatMap((v) =>
        [0.5, 0.25, 0.75].flatMap((f) =>
          (['schacht', 'paar'] as const).flatMap((sh) =>
            (v.startsWith('L-') ? (['breit', 'schmal'] as const) : [null]).map((n) => benchContext(ut, v, sh, wLo + (wHi - wLo) * f, dLo + (dHi - dLo) * f, n)),
          ),
        ),
      ).filter((c): c is NonNullable<typeof c> => !!c);
      const ctxs = [...inRange, ...benchVariantsOf(p).flatMap((v) => benchMatrix(ut, v)).sort((a, b) => Math.abs(a.W / 1000 - tw) + Math.abs(a.D / 1000 - td) - (Math.abs(b.W / 1000 - tw) + Math.abs(b.D / 1000 - td)) || (a.id < b.id ? -1 : 1))];
      let tries = 0;
      for (const bc of ctxs) {
        if (tries >= MAX_TRIES) break;
        const ctx = forPattern(bc, p);
        const r = derivePatternOnly(ctx, p, cert, P);
        if (!r.applicable) continue;
        tries++;
        const d = r.derivations.find((x) => derivationQuality(x, ctx, P).ok);
        if (!d) continue;
        previews[p.id] = {
          field: { w: m(ctx.box.x1 - ctx.box.x0), d: m(ctx.box.y1 - ctx.box.y0), variant: bc.variant, label_de: BENCH_VARIANT_LABEL_DE[bc.variant] },
          rooms: d.rooms.map((rm) => ({ type: rm.type, rects: rm.rects.map(rectM) })),
          voids: ctx.voids.map(rectM),
          shafts: ctx.labels.filter((l: BoundaryLabel) => l.kind === 'SHAFT' && l.rect).map((l) => rectM(l.rect!)),
        };
        ok++;
        break;
      }
    }
    const missing = lib.filter((x) => !isKitchenVariant(x) && !x.mining && !previews[x.id]).map((x) => x.id);
    console.log(`ohne Beispielgrundriss: ${missing.join(', ')}`);
    const file = { schema: 'plotra-pattern-previews/1', library: HAND_LIBRARY_VERSION, previews };
    writeFileSync(OUT, JSON.stringify(file) + '\n');
    console.log(`pattern-previews: ${ok} Muster mit Beispielgrundriss → ${OUT}`);
    expect(ok).toBeGreaterThan(0);
  });
});
