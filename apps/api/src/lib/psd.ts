/**
 * Ebenen-PSD für den Export (Dok. 117 §5.7): 8 Bit RGB, je Ebene R, G, B + Transparenz, PackBits-komprimiert, auf die belegte
 * Fläche zugeschnitten. Photoshop, Affinity und GIMP öffnen das als einzelne, benannte Ebenen; das Gesamtbild liegt als Vorschau bei.
 */

export interface PsdLayer {
  name: string;
  /** RGBA in Bildgröße (width × height × 4) */
  rgba: Uint8ClampedArray | Uint8Array;
  hidden?: boolean;
}

class Out {
  private parts: Buffer[] = [];
  length = 0;
  push(b: Buffer) {
    this.parts.push(b);
    this.length += b.length;
  }
  u8(v: number) {
    const b = Buffer.alloc(1);
    b.writeUInt8(v);
    this.push(b);
  }
  u16(v: number) {
    const b = Buffer.alloc(2);
    b.writeUInt16BE(v);
    this.push(b);
  }
  i16(v: number) {
    const b = Buffer.alloc(2);
    b.writeInt16BE(v);
    this.push(b);
  }
  u32(v: number) {
    const b = Buffer.alloc(4);
    b.writeUInt32BE(v);
    this.push(b);
  }
  i32(v: number) {
    const b = Buffer.alloc(4);
    b.writeInt32BE(v);
    this.push(b);
  }
  str(s: string) {
    this.push(Buffer.from(s, 'latin1'));
  }
  done() {
    return Buffer.concat(this.parts);
  }
}

/** PackBits einer Zeile */
export function packBits(row: Uint8Array): Buffer {
  const out: number[] = [];
  let i = 0;
  while (i < row.length) {
    // Wiederholung suchen
    let run = 1;
    while (i + run < row.length && run < 128 && row[i + run] === row[i]) run++;
    if (run >= 3) {
      out.push(257 - run, row[i]!);
      i += run;
      continue;
    }
    // wörtliche Folge bis zur nächsten Wiederholung ≥ 3
    const start = i;
    let n = 0;
    while (i < row.length && n < 128) {
      if (i + 2 < row.length && row[i] === row[i + 1] && row[i] === row[i + 2]) break;
      i++;
      n++;
    }
    out.push(n - 1);
    for (let k = start; k < start + n; k++) out.push(row[k]!);
  }
  return Buffer.from(out);
}

/** Kanal (Zeilen) als PackBits: Zeilenlängen (je 2 Byte), dann die Daten */
function rleChannel(get: (x: number, y: number) => number, w: number, h: number): { counts: Buffer; data: Buffer } {
  const counts = Buffer.alloc(h * 2);
  const rows: Buffer[] = [];
  const row = new Uint8Array(w);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) row[x] = get(x, y);
    const p = packBits(row);
    counts.writeUInt16BE(p.length, y * 2);
    rows.push(p);
  }
  return { counts, data: Buffer.concat(rows) };
}

function bounds(rgba: Uint8ClampedArray | Uint8Array, w: number, h: number) {
  let x0 = w,
    y0 = h,
    x1 = -1,
    y1 = -1;
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++)
      if (rgba[(y * w + x) * 4 + 3]! > 0) {
        if (x < x0) x0 = x;
        if (x > x1) x1 = x;
        if (y < y0) y0 = y;
        if (y > y1) y1 = y;
      }
  return x1 < 0 ? null : { x0, y0, x1: x1 + 1, y1: y1 + 1 };
}

/** Ebenen von unten nach oben; `composite` = deckendes Gesamtbild (RGBA, Alpha wird ignoriert) */
export function writePsd(width: number, height: number, layers: PsdLayer[], composite: Uint8ClampedArray | Uint8Array): Buffer {
  const o = new Out();
  o.str('8BPS');
  o.u16(1);
  o.push(Buffer.alloc(6));
  o.u16(3);
  o.u32(height);
  o.u32(width);
  o.u16(8);
  o.u16(3);
  o.u32(0); // Farbmodus
  o.u32(0); // Bildressourcen

  const used = layers.map((l) => ({ l, b: bounds(l.rgba, width, height) })).filter((x) => x.b) as { l: PsdLayer; b: NonNullable<ReturnType<typeof bounds>> }[];
  const recs = new Out();
  const chans = new Out();
  recs.i16(used.length);
  for (const { l, b } of used) {
    const w = b.x1 - b.x0;
    const h = b.y1 - b.y0;
    const at = (c: number) => (x: number, y: number) => l.rgba[((b.y0 + y) * width + b.x0 + x) * 4 + c]!;
    const data = [-1, 0, 1, 2].map((id) => ({ id, ...rleChannel(at(id < 0 ? 3 : id), w, h) }));
    recs.i32(b.y0);
    recs.i32(b.x0);
    recs.i32(b.y1);
    recs.i32(b.x1);
    recs.u16(data.length);
    for (const d of data) {
      recs.i16(d.id);
      recs.u32(2 + d.counts.length + d.data.length);
    }
    recs.str('8BIMnorm');
    recs.u8(255);
    recs.u8(0);
    recs.u8(l.hidden ? 2 : 0);
    recs.u8(0);
    const name = Buffer.from(l.name.normalize('NFD').replace(/[^\x20-\x7e]/g, '').slice(0, 63), 'latin1');
    const nameLen = Math.ceil((name.length + 1) / 4) * 4;
    recs.u32(4 + 4 + nameLen);
    recs.u32(0);
    recs.u32(0);
    recs.u8(name.length);
    recs.push(name);
    recs.push(Buffer.alloc(nameLen - 1 - name.length));
    for (const d of data) {
      chans.u16(1);
      chans.push(d.counts);
      chans.push(d.data);
    }
  }
  let info = Buffer.concat([recs.done(), chans.done()]);
  if (info.length % 2) info = Buffer.concat([info, Buffer.alloc(1)]);
  o.u32(4 + info.length + 4);
  o.u32(info.length);
  o.push(info);
  o.u32(0); // globale Maske

  // Gesamtbild: PackBits, erst alle Zeilenlängen aller Kanäle, dann die Daten
  const comp = [0, 1, 2].map((c) => rleChannel((x, y) => composite[(y * width + x) * 4 + c]!, width, height));
  o.u16(1);
  for (const c of comp) o.push(c.counts);
  for (const c of comp) o.push(c.data);
  return o.done();
}
