import { describe, expect, it } from 'vitest';
import { packBits, writePsd } from '../src/lib/psd.js';

function unpack(b: Buffer, n: number): number[] {
  const out: number[] = [];
  let i = 0;
  while (out.length < n) {
    const c = b.readInt8(i++);
    if (c >= 0) for (let k = 0; k <= c; k++) out.push(b[i++]!);
    else if (c !== -128) {
      for (let k = 0; k < 1 - c; k++) out.push(b[i]!);
      i++;
    }
  }
  return out;
}

describe('PSD-Export (Dok. 117 §5.7)', () => {
  it('PackBits hin und zurück', () => {
    const row = Uint8Array.from([1, 1, 1, 1, 2, 3, 4, 4, 5, ...Array(300).fill(9), 7]);
    expect(unpack(packBits(row), row.length)).toEqual([...row]);
  });
  it('Kopf, Ebenenzahl, zugeschnittene Ebene', () => {
    const w = 8;
    const h = 6;
    const full = new Uint8Array(w * h * 4).fill(200);
    const obj = new Uint8Array(w * h * 4);
    for (let y = 2; y < 4; y++) for (let x = 3; x < 6; x++) obj.set([10, 20, 30, 255], (y * w + x) * 4);
    const empty = new Uint8Array(w * h * 4);
    const psd = writePsd(w, h, [{ name: 'Umgebung', rgba: full }, { name: 'Baum', rgba: obj }, { name: 'leer', rgba: empty }], full);
    expect(psd.subarray(0, 4).toString('latin1')).toBe('8BPS');
    expect(psd.readUInt32BE(14)).toBe(h);
    expect(psd.readUInt32BE(18)).toBe(w);
    // Farbmodus 0, Ressourcen 0, dann Ebenenabschnitt
    const layerInfo = 26 + 4 + 4 + 4;
    expect(psd.readInt16BE(layerInfo + 4)).toBe(2); // leere Ebene fällt weg
    const rec2 = layerInfo + 6 + (16 + 2 + 4 * 6 + 12 + 4 + 8 + 12); // zweiter Datensatz hinter „Umgebung“ (Name 8 → 12 Byte)
    expect([psd.readInt32BE(rec2), psd.readInt32BE(rec2 + 4), psd.readInt32BE(rec2 + 8), psd.readInt32BE(rec2 + 12)]).toEqual([2, 3, 4, 6]);
  });
});
