// Minimaler ZIP-Leser (Gegenstück zu export/zip.ts) für KMZ: zentrales Verzeichnis lesen, Einträge „stored“ direkt,
// „deflate“ über die DecompressionStream-API des Browsers ('deflate-raw'). Ohne Bibliothek.

const MAX_ENTRY = 200 * 1024 * 1024;

async function inflateRaw(data: Uint8Array): Promise<Uint8Array> {
  if (typeof DecompressionStream === 'undefined') throw new Error('This browser cannot unpack compressed archives.');
  const stream = new Blob([data as BlobPart]).stream().pipeThrough(new DecompressionStream('deflate-raw'));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

/** Dateien des Archivs, deren Name `want` erfüllt (Name → Inhalt) */
export async function unzip(data: Uint8Array, want: (name: string) => boolean = () => true): Promise<Map<string, Uint8Array>> {
  const dv = new DataView(data.buffer, data.byteOffset, data.byteLength);
  // Ende des zentralen Verzeichnisses (Signatur 0x06054b50), höchstens 64 KB Kommentar dahinter
  let eocd = -1;
  for (let i = data.length - 22; i >= Math.max(0, data.length - 22 - 65535); i--)
    if (dv.getUint32(i, true) === 0x06054b50) {
      eocd = i;
      break;
    }
  if (eocd < 0) throw new Error('Not a ZIP archive.');
  const count = dv.getUint16(eocd + 10, true);
  let p = dv.getUint32(eocd + 16, true);
  const out = new Map<string, Uint8Array>();
  const dec = new TextDecoder();
  for (let k = 0; k < count; k++) {
    if (p + 46 > data.length || dv.getUint32(p, true) !== 0x02014b50) throw new Error('Damaged ZIP archive.');
    const method = dv.getUint16(p + 10, true);
    const csize = dv.getUint32(p + 20, true);
    const usize = dv.getUint32(p + 24, true);
    const nlen = dv.getUint16(p + 28, true);
    const xlen = dv.getUint16(p + 30, true);
    const clen = dv.getUint16(p + 32, true);
    const lho = dv.getUint32(p + 42, true);
    const name = dec.decode(data.subarray(p + 46, p + 46 + nlen));
    p += 46 + nlen + xlen + clen;
    if (name.endsWith('/') || !want(name)) continue;
    if (usize > MAX_ENTRY) throw new Error('Archive entry too large.');
    if (dv.getUint32(lho, true) !== 0x04034b50) throw new Error('Damaged ZIP archive.');
    const start = lho + 30 + dv.getUint16(lho + 26, true) + dv.getUint16(lho + 28, true);
    const raw = data.subarray(start, start + csize);
    if (method === 0) out.set(name, raw.slice());
    else if (method === 8) out.set(name, await inflateRaw(raw));
    else throw new Error('Unsupported ZIP compression.');
  }
  return out;
}
