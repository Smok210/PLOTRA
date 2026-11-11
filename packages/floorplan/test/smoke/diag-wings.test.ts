// Flügel des Projekt-Gebäudes (Blockrand „Neustadt“): bilden, rechnen, zurückdrehen. DIAG=1 B=gebaeude.json [OUT=pfad-präfix]
import { readFileSync, writeFileSync } from 'node:fs';
import { describe, it } from 'vitest';
import { blockToGenInput, blockToGenInputs, generate, IDENTITY_FRAME, placeDTO, resultToDTO, skewDTOAll, wingsOfBuilding } from '@/host';

describe.runIf(process.env.DIAG && process.env.B)('diag Flügel', () => {
  it('builds and computes the wings', () => {
    const b = JSON.parse(readFileSync(process.env.B!, 'utf8'));
    const wings = wingsOfBuilding(b);
    for (const [wi, w] of wings.entries()) {
      const cl = w.geom.centerline;
      const ang = cl.slice(1, -1).map((K, k) => {
        const a = cl[k]!, c = cl[k + 2]!;
        const d1 = Math.atan2(K.y - a.y, K.x - a.x), d2 = Math.atan2(c.y - K.y, c.x - K.x);
        return Math.round(Math.abs(((((d2 - d1) * 180) / Math.PI + 540) % 360) - 180) * 10) / 10;
      });
      console.log(`Flügel ${wi}: Abschnitte ${w.blocks.join(',')}, Punkte ${cl.length}, Knicke ${ang.join('°, ')}°, Enden ${JSON.stringify(w.geom.partyEnds)}`);
      const a = blockToGenInputs(w.geom, { state: 'SN', effort: 'fast', safetyMs: 600_000, ...(process.env.MIX ? { mix: JSON.parse(process.env.MIX) } : {}) });
      if (!a.ok) { console.log('  nicht unterstützt:', a.reason_de); continue; }
      console.log(`  Teile ${a.parts.length}, geteilt ${a.split}, ausgeglichen ${a.skewed ?? false}`);
      for (const part of a.parts) {
        const t0 = Date.now();
        const r = generate(part.input);
        const dto = resultToDTO(r, IDENTITY_FRAME, { buildingId: 'b', blockIndex: wi, attribution: null });
        let placed = placeDTO(dto, part.frame);
        if (part.skew) placed = skewDTOAll(placed, part.skew);
        const v = placed.variants[0];
        console.log(`  ${((Date.now() - t0) / 1000).toFixed(0)} s, ${dto.variants.length} Varianten${v ? `, ${v.metrics.wohnungen} WE, ${v.metrics.wohnflaecheM2} m²` : ` – ${dto.notice_de ?? ''} | ${r.rejections.slice(0, 3).map((x) => x.message_de.slice(0, 80)).join(' | ')}`}`);
        if (v && process.env.OUT) {
          const tru = blockToGenInput(w.geom, { state: 'SN' });
          const ring = tru.ok ? tru.outlineM : [];
          const all = [...ring, ...v.outline];
          const xs = all.map((p) => p.x), ys = all.map((p) => p.y);
          const x0 = Math.min(...xs) - 2, y0 = Math.min(...ys) - 2, ww = Math.max(...xs) - x0 + 2, hh = Math.max(...ys) - y0 + 2;
          const P = (p: { x: number; y: number }) => `${p.x.toFixed(3)},${(-p.y).toFixed(3)}`;
          const poly = (pts: { x: number; y: number }[], st: string) => `<polygon points="${pts.map(P).join(' ')}" ${st}/>`;
          const out: string[] = [poly(v.outline, 'fill="#fff" stroke="#999" stroke-width="0.05"')];
          for (const u of v.units) for (const rm of u.rooms) out.push(poly(rm.polygon, `fill="${/BAD|WC/.test(rm.type) ? '#d8eef0' : '#f4f1ff'}" stroke="none"`));
          for (const d of v.drawing) out.push(d.k === 'poly' ? poly(d.p, d.s.startsWith('wall') ? 'fill="#16332f"' : 'fill="none" stroke="#16332f" stroke-width="0.03"') : `<polyline points="${d.p.map(P).join(' ')}" fill="none" stroke="#16332f" stroke-width="0.03"/>`);
          out.push(poly(ring, 'fill="none" stroke="#e0006a" stroke-width="0.1"'));
          writeFileSync(`${process.env.OUT}-${wi}.svg`, `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${x0} ${-(y0 + hh)} ${ww} ${hh}" width="2000" height="${Math.round((2000 * hh) / ww)}">${out.join('')}</svg>`);
        }
      }
    }
  }, 1_800_000);
});
