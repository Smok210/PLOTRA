// DIAG=1 B=gebaeude.json OUT=datei.json: sammelt Felder ohne Grundriss (temporärer Hook in deriveUnit)
import { readFileSync, writeFileSync } from 'node:fs';
import { describe, it } from 'vitest';
import { blockToGenInputs, generate, wingsOfBuilding } from '@/host';

describe.runIf(process.env.DIAG && process.env.B)('diag 4Zi-Felder', () => {
  it('collects failed slots', () => {
    const b = JSON.parse(readFileSync(process.env.B!, 'utf8'));
    const g = globalThis as { __failedCtx?: { ctx: { cacheKey: string; unitType: string } }[]; __failedFloor?: { key: string }[]; __part?: number };
    g.__failedCtx = [];
    g.__failedFloor = [];
    g.__part = 0;
    const parts: unknown[] = [];
    for (const w of wingsOfBuilding(b)) {
      const a = blockToGenInputs(w.geom, { state: 'SN', effort: 'fast', safetyMs: 600_000 });
      if (!a.ok) continue;
      for (const part of a.parts) {
        parts.push({ frame: part.frame, skew: part.skew ?? null });
        const t0 = Date.now();
        const r = generate(part.input);
        g.__part!++;
        console.log(`part: ${((Date.now() - t0) / 1000).toFixed(0)} s, ${r.variants.length} Varianten`);
      }
    }
    const seen = new Map<string, unknown>();
    for (const f of g.__failedCtx) if (!seen.has(f.ctx.cacheKey)) seen.set(f.ctx.cacheKey, f);
    writeFileSync(process.env.OUT ?? 'failed.json', JSON.stringify([...seen.values()]));
    const fseen = new Map<string, unknown>();
    for (const f of g.__failedFloor) if (!fseen.has(f.key)) fseen.set(f.key, f);
    writeFileSync((process.env.OUT ?? 'failed.json').replace('.json', '-floor.json'), JSON.stringify({ parts, floors: [...fseen.values()] }));
    console.log('failed', g.__failedCtx.length, 'unique', seen.size);
  }, 3_600_000);
});
