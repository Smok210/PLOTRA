// Winkelausgleich (E5) am Eck-Abschnitt des Projekts „Neustadt“ (95,7°): rechnen, zurückdrehen, als SVG zeichnen.
// DIAG=1 OUT=datei.svg
import { writeFileSync } from 'node:fs';
import { describe, it } from 'vitest';
import { blockToGenInput, blockToGenInputs, generate, placeDTO, resultToDTO, IDENTITY_FRAME, skewDTOAll } from '@/host';

describe.runIf(process.env.DIAG)('diag Winkelausgleich', () => {
  it('draws the skewed corner block', () => {
    let ringSvg: { x: number; y: number }[] | null = null;
    const block = { centerline: [{ x: -5.5, y: -21.6 }, { x: 0.139, y: -31.436 }, { x: 13.5, y: -21.9 }], width: 13, numberOfFloors: 5, firstFloorHeight: 3.5, floorHeight: 3.0, partyEnds: { start: true, end: true } };
    const a = blockToGenInputs(block, { state: 'SN', effort: 'fast', mix: { '2Zi': 0.5, '3Zi': 0.5 }, safetyMs: 600_000 });
    if (!a.ok) throw new Error(a.reason_de);
    console.log('skewed', a.skewed, 'parts', a.parts.length, 'delta', a.parts[0]?.skew ? ((a.parts[0].skew[0]!.delta * 180) / Math.PI).toFixed(2) : '-');
    const part = a.parts[0]!;
    const area = (r: { x: number; y: number }[]) => Math.abs(r.reduce((t, p, i) => t + p.x * r[(i + 1) % r.length]!.y - r[(i + 1) % r.length]!.x * p.y, 0)) / 2;
    console.log('input outline (m)', JSON.stringify(part.input.outline.outer.map((q) => [q.x / 1000, q.y / 1000])), 'area', (area(part.input.outline.outer) / 1e6).toFixed(1));
    const r = generate(part.input);
    const dto = resultToDTO(r, IDENTITY_FRAME, { buildingId: 'b', blockIndex: 0, attribution: null });
    console.log('variants', dto.variants.length, dto.notice_de ?? '');
    let placed = placeDTO(dto, part.frame);
    console.log('plan outline area before skew', area(placed.variants[0]?.outline ?? []).toFixed(1), 'pts', placed.variants[0]?.outline.length);
    if (part.skew) placed = skewDTOAll(placed, part.skew);
    const v = placed.variants[0];
    if (!v) return;
    // Abweichung vom echten Umriss (Gehrung, schräg): größter Abstand der Planumriss-Ecken zur echten Umrisslinie
    const tru = blockToGenInput(block, { state: 'SN' });
    if (tru.ok) {
      const ring = tru.outlineM;
      const segDist = (p: { x: number; y: number }, a: { x: number; y: number }, b: { x: number; y: number }) => {
        const dx = b.x - a.x, dy = b.y - a.y, l2 = dx * dx + dy * dy;
        const t = Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / (l2 || 1)));
        return Math.hypot(p.x - a.x - t * dx, p.y - a.y - t * dy);
      };
      const toRing = (p: { x: number; y: number }) => Math.min(...ring.map((a, i) => segDist(p, a, ring[(i + 1) % ring.length]!)));
      const d1 = Math.max(...v.outline.map(toRing));
      const d2 = Math.max(...ring.map((p) => Math.min(...v.outline.map((a, i) => segDist(p, a, v.outline[(i + 1) % v.outline.length]!)))));
      console.log('Abweichung Plan→echt', d1.toFixed(2), 'm, echt→Plan', d2.toFixed(2), 'm');
      ringSvg = ring;
    }
    const all = [...v.outline, ...v.units.flatMap((u) => u.polygon)];
    const xs = all.map((p) => p.x), ys = all.map((p) => p.y);
    const x0 = Math.min(...xs) - 2, y0 = Math.min(...ys) - 2, w = Math.max(...xs) - x0 + 2, h = Math.max(...ys) - y0 + 2;
    const P = (p: { x: number; y: number }) => `${p.x.toFixed(3)},${(-p.y).toFixed(3)}`;
    const poly = (pts: { x: number; y: number }[], st: string) => `<polygon points="${pts.map(P).join(' ')}" ${st}/>`;
    const parts: string[] = [];
    parts.push(poly(v.outline, 'fill="#fff" stroke="#999" stroke-width="0.05"'));
    if (ringSvg) parts.push(poly(ringSvg, 'fill="none" stroke="#e0006a" stroke-width="0.08"'));
    for (const u of v.units) for (const rm of u.rooms) parts.push(poly(rm.polygon, `fill="${/BAD|WC/.test(rm.type) ? '#d8eef0' : '#f4f1ff'}" stroke="#bbb" stroke-width="0.03"`));
    for (const d of v.drawing) parts.push(d.k === 'poly' ? poly(d.p, d.s.startsWith('wall') ? 'fill="#16332f"' : 'fill="none" stroke="#16332f" stroke-width="0.03"') : `<polyline points="${d.p.map(P).join(' ')}" fill="none" stroke="#16332f" stroke-width="0.03"/>`);
    for (const u of v.units) {
      const c = u.polygon.reduce((s, p) => ({ x: s.x + p.x / u.polygon.length, y: s.y + p.y / u.polygon.length }), { x: 0, y: 0 });
      parts.push(`<text x="${c.x.toFixed(2)}" y="${(-c.y).toFixed(2)}" font-size="0.9" text-anchor="middle">${u.unitType} ${u.woflvM2}</text>`);
    }
    writeFileSync(process.env.OUT ?? 'skew.svg', `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${x0} ${-(y0 + h)} ${w} ${h}" width="2000" height="${(2000 * h) / w}">${parts.join('')}</svg>`);
  }, 900_000);
});
