// Kleiner ZIP-Leser ohne Abhängigkeiten (GTFS-Import, Eignungsprofil Stufe 3): Zentralverzeichnis lesen (auch ZIP64 – stop_times.txt
// des Deutschland-Feeds ist entpackt über 2 GB) und einen Eintrag als Datenstrom liefern (Methode 0 gespeichert, 8 Deflate über
// zlib). Liest nur, entpackt nichts auf die Platte und führt nichts aus.
import fs from 'node:fs';
import { Readable } from 'node:stream';
import zlib from 'node:zlib';

export interface ZipEntry {
  name: string;
  method: number;
  compressedSize: number;
  size: number;
  /** Position des lokalen Kopfs in der Datei */
  offset: number;
}

const readU64 = (b: Buffer, at: number) => Number(b.readBigUInt64LE(at));

/** Einträge des Zentralverzeichnisses */
export function zipEntries(file: string): ZipEntry[] {
  const fd = fs.openSync(file, 'r');
  try {
    const size = fs.fstatSync(fd).size;
    const tailLen = Math.min(size, 66_000 + 22);
    const tail = Buffer.alloc(tailLen);
    fs.readSync(fd, tail, 0, tailLen, size - tailLen);
    let eocd = -1;
    for (let i = tailLen - 22; i >= 0; i--) if (tail.readUInt32LE(i) === 0x06054b50) { eocd = i; break; }
    if (eocd < 0) throw new Error('kein ZIP (Endsatz fehlt)');
    let count = tail.readUInt16LE(eocd + 10);
    let cdSize = tail.readUInt32LE(eocd + 12);
    let cdOffset = tail.readUInt32LE(eocd + 16);
    // ZIP64: Locator steht 20 Byte vor dem Endsatz
    const loc = eocd - 20;
    if ((count === 0xffff || cdOffset === 0xffffffff || cdSize === 0xffffffff) && loc >= 0 && tail.readUInt32LE(loc) === 0x07064b50) {
      const z64At = readU64(tail, loc + 8);
      const z = Buffer.alloc(56);
      fs.readSync(fd, z, 0, 56, z64At);
      if (z.readUInt32LE(0) !== 0x06064b50) throw new Error('ZIP64-Endsatz fehlt');
      count = readU64(z, 32);
      cdSize = readU64(z, 40);
      cdOffset = readU64(z, 48);
    }
    const cd = Buffer.alloc(cdSize);
    fs.readSync(fd, cd, 0, cdSize, cdOffset);
    const out: ZipEntry[] = [];
    let p = 0;
    for (let n = 0; n < count && p + 46 <= cd.length; n++) {
      if (cd.readUInt32LE(p) !== 0x02014b50) throw new Error('Zentralverzeichnis beschädigt');
      const method = cd.readUInt16LE(p + 10);
      let compressedSize = cd.readUInt32LE(p + 20);
      let usize = cd.readUInt32LE(p + 24);
      const nameLen = cd.readUInt16LE(p + 28);
      const extraLen = cd.readUInt16LE(p + 30);
      const commentLen = cd.readUInt16LE(p + 32);
      let offset = cd.readUInt32LE(p + 42);
      const name = cd.toString('utf8', p + 46, p + 46 + nameLen);
      // ZIP64-Zusatzfeld: nur die Werte, die im Kopf 0xffffffff sind, in dieser Reihenfolge
      let e = p + 46 + nameLen;
      const eEnd = e + extraLen;
      while (e + 4 <= eEnd) {
        const id = cd.readUInt16LE(e);
        const len = cd.readUInt16LE(e + 2);
        if (id === 0x0001) {
          let q = e + 4;
          if (usize === 0xffffffff) { usize = readU64(cd, q); q += 8; }
          if (compressedSize === 0xffffffff) { compressedSize = readU64(cd, q); q += 8; }
          if (offset === 0xffffffff) offset = readU64(cd, q);
        }
        e += 4 + len;
      }
      out.push({ name, method, compressedSize, size: usize, offset });
      p += 46 + nameLen + extraLen + commentLen;
    }
    return out;
  } finally {
    fs.closeSync(fd);
  }
}

/** Datenstrom eines Eintrags (entpackt) */
export function zipEntryStream(file: string, entry: ZipEntry): NodeJS.ReadableStream {
  const fd = fs.openSync(file, 'r');
  const head = Buffer.alloc(30);
  fs.readSync(fd, head, 0, 30, entry.offset);
  fs.closeSync(fd);
  if (head.readUInt32LE(0) !== 0x04034b50) throw new Error(`lokaler Kopf fehlt: ${entry.name}`);
  const start = entry.offset + 30 + head.readUInt16LE(26) + head.readUInt16LE(28);
  if (entry.compressedSize === 0) return Readable.from([]);
  const raw = fs.createReadStream(file, { start, end: start + entry.compressedSize - 1, highWaterMark: 1 << 20 });
  if (entry.method === 0) return raw;
  if (entry.method !== 8) throw new Error(`ZIP-Methode ${entry.method} nicht unterstützt (${entry.name})`);
  const inflate = zlib.createInflateRaw({ chunkSize: 1 << 20 });
  raw.on('error', (e) => inflate.destroy(e));
  return raw.pipe(inflate);
}
