// DIAG=1 F=failed.json: jedes 4-Zi-Muster einzeln gegen die gesammelten Felder
import { readFileSync } from 'node:fs';
import { describe, it } from 'vitest';
import { certifyLibrary } from '@/graph';
import { makeProfileView, makeRulesJson } from '../fixtures/builders';
import { derivePatternOnly } from '@/gen/unit/library/derivability';
import { LIBRARY } from '@/gen/unit/library';

describe.runIf(process.env.DIAG && process.env.F)('diag 4Zi-Muster', () => {
  it('runs each pattern', () => {
    const P = makeProfileView('SN');
    const CERT = certifyLibrary(LIBRARY, makeRulesJson(), P);
    const F = JSON.parse(readFileSync(process.env.F!, 'utf8')) as { ctx: any }[];
    const T = process.env.T ?? '4Zi';
    const seen = new Set<string>();
    for (const { ctx } of F) {
      if (ctx.unitType !== T) continue;
      const sig = `${ctx.typology}|${ctx.kind}|${ctx.box.x1}x${ctx.box.y1}|${ctx.voids.length}`;
      if (seen.has(sig)) continue;
      seen.add(sig);
      const lines: string[] = [];
      for (const p of LIBRARY.filter((q) => q.unitTypes.includes(T as never) && !/-k[gn]$/.test(q.id))) {
        const r = derivePatternOnly(ctx, p, CERT, P);
        if (!r.applicable) continue;
        lines.push(`   ${p.id}: ${r.derivations.length ? 'OK' : r.reasons_de.join(' | ').slice(0, 160)}`);
      }
      process.stderr.write(`${sig} entry ${ctx.entry.side} ${ctx.entry.interval.lo}-${ctx.entry.interval.hi}\n${lines.join('\n') || '   (kein Muster anwendbar)'}\n`);
    }
  }, 600_000);
});
