/**
 * Feldkorpus der Variantenfabrik (src/gen/unit/library/variantenFabrik.ts): die Slot-Kontexte echter Abschnitte typischer
 * Engine-Gebäude (dieselben Gebäude wie die Beispielgrundrisse, engineCases.ts). Viele Handmuster sind nur mit der Kern-,
 * Schacht- und Eingangslage echter Abschnitte ableitbar, nicht auf den synthetischen Prüffeldern – der Prüfstandlauf der
 * Fabrik prüft die Varianten deshalb auf Prüffeldern UND diesem Korpus.
 *
 * Läuft nur mit VARIANTEN_KORPUS=1 und schreibt <VARIANTEN_TMP>/korpus.json (vorher `npm run build -w packages/engine`):
 *
 *   VARIANTEN_KORPUS=1 VARIANTEN_TMP=<dir> npx vitest run test/review/varianten-korpus.test.ts
 */
import { describe, expect, it } from 'vitest';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { generateOnParcel } from '@plotra/engine';
import type { SlotContext } from '@/model';
import { blocksOfBuilding, blockToGenInputs } from '@/host';
import { engineCases, makeZone, realContexts } from './engineCases';

describe.runIf(process.env.VARIANTEN_KORPUS === '1')('Variantenfabrik: Feldkorpus', () => {
  it('sammelt die Slot-Kontexte echter Abschnitte', () => {
    const dir = process.env.VARIANTEN_TMP!;
    mkdirSync(dir, { recursive: true });
    const out = new Map<string, SlotContext>();
    for (const c of engineCases()) {
      let result;
      try {
        result = generateOnParcel({ generativeZone: makeZone(c.polygon), inputs: c.inputs, plotraObjects: [], seed: 1 } as Parameters<typeof generateOnParcel>[0]);
      } catch {
        continue;
      }
      for (const b of result.plotraObjects.filter((o: { type: string }) => o.type === 'building')) {
        for (const block of blocksOfBuilding(b as Parameters<typeof blocksOfBuilding>[0])) {
          const g = blockToGenInputs(block, { state: 'SN', effort: 'normal', pipeline: 'v2' });
          if (g.ok === false) continue;
          for (const part of g.parts) {
            try {
              for (const ctx of realContexts(part.input)) if (!out.has(ctx.cacheKey)) out.set(ctx.cacheKey, ctx);
            } catch {
              /* Abschnitt ohne Teilung */
            }
          }
        }
      }
      console.log(`[Korpus] ${c.label_de}: ${out.size} Felder`);
    }
    const ctxs = [...out.values()].sort((a, b) => (a.cacheKey < b.cacheKey ? -1 : 1));
    writeFileSync(join(dir, 'korpus.json'), JSON.stringify(ctxs));
    expect(ctxs.length).toBeGreaterThan(0);
  }, 3_600_000);
});
