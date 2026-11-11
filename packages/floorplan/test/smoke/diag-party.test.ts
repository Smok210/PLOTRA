// DIAG=1: zwei Abschnitte Stoß an Stoß – Wanddicke an der gemeinsamen Grenze (Haustrennwand)
import { writeFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { blocksOfBuilding, blockToGenInputs, generate, IDENTITY_FRAME, placeDTO, resultToDTO } from '@/host';

describe.runIf(process.env.DIAG)('diag Haustrennwand', () => {
  it('one party wall between two sections', () => {
    const b = { footprint: { type: 'polyline', width: 13 }, detailing: { type: 'detailed', blocks: [
      { centerline: [{ x: 0, y: 0 }, { x: 25, y: 0 }], numberOfFloors: 4, firstFloorHeight: 3.5, floorHeight: 3 },
      { centerline: [{ x: 25, y: 0 }, { x: 50, y: 0 }], numberOfFloors: 4, firstFloorHeight: 3.5, floorHeight: 3 },
    ] }, transformation: { rotation: 0 } };
    const walls: { p: { x: number; y: number }[] }[] = [];
    const out: string[] = [];
    for (const [i, g] of blocksOfBuilding(b).entries()) {
      const a = blockToGenInputs(g, { state: 'SN', effort: 'fast' });
      if (!a.ok) throw new Error(a.reason_de);
      for (const part of a.parts) {
        const r = generate(part.input);
        const dto = placeDTO(resultToDTO(r, IDENTITY_FRAME, { buildingId: 'b', blockIndex: i, attribution: null }), part.frame);
        const v = dto.variants[0];
        expect(v).toBeTruthy();
        for (const d of v!.drawing) if (d.k === 'poly' && d.s.startsWith('wall')) { walls.push(d); out.push(`<polygon points="${d.p.map((q) => `${q.x},${-q.y}`).join(' ')}" fill="#16332f"/>`); }
      }
    }
    // along y = 0 (building middle) the dark band around x = 25
    const xs: number[] = [];
    for (let x = 24; x <= 26; x += 0.005) {
      const inside = walls.some((w) => { let c = false; for (let k = 0, j = w.p.length - 1; k < w.p.length; j = k++) { const a = w.p[k]!, bb = w.p[j]!; if ((a.y > 0.3) !== (bb.y > 0.3) && x < ((bb.x - a.x) * (0.3 - a.y)) / (bb.y - a.y) + a.x) c = !c; } return c; });
      if (inside) xs.push(x);
    }
    process.stderr.write(`wall at y=0.3: ${xs.length ? `${Math.min(...xs).toFixed(3)} … ${Math.max(...xs).toFixed(3)} (${(Math.max(...xs) - Math.min(...xs)).toFixed(3)} m)` : 'none'}\n`);
    writeFileSync(process.env.OUT ?? '/tmp/party.svg', `<svg xmlns="http://www.w3.org/2000/svg" viewBox="18 -8 14 16" width="1400" height="1600"><rect x="18" y="-8" width="14" height="16" fill="#fff"/>${out.join('')}</svg>`);
  }, 600_000);
});
