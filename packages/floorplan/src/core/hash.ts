/**
 * Stable hashing for cache keys, ids and golden result hashes (module-contracts §4.2).
 * FNV-1a 32 bit over the UTF-8 bytes of a canonical JSON string.
 */

const FNV_OFFSET = 0x811c9dc5;
const FNV_PRIME = 0x01000193;
/** Second offset basis for the 64-bit (two-lane) variant. */
const FNV_OFFSET_2 = 0x050c5d1f;

/**
 * Canonical JSON: object keys sorted (code-unit order), -0 → 0, NaN/±Infinity rejected,
 * undefined object members omitted, undefined/function array items → null (as JSON.stringify).
 * Map, Set, BigInt and symbols are rejected (not allowed at module boundaries).
 */
export function stableStringify(v: unknown): string {
  const seen: object[] = [];
  const out: string[] = [];
  write(v, out, seen);
  return out.join('');
}

function write(v: unknown, out: string[], seen: object[]): void {
  switch (typeof v) {
    case 'string':
      out.push(JSON.stringify(v));
      return;
    case 'number':
      if (!Number.isFinite(v)) throw new TypeError(`stableStringify: nicht endliche Zahl (${v})`);
      out.push(v === 0 ? '0' : String(v));
      return;
    case 'boolean':
      out.push(v ? 'true' : 'false');
      return;
    case 'undefined':
    case 'function':
      out.push('null');
      return;
    case 'bigint':
    case 'symbol':
      throw new TypeError(`stableStringify: Typ ${typeof v} nicht erlaubt`);
    case 'object':
      break;
  }
  if (v === null) {
    out.push('null');
    return;
  }
  if (v instanceof Map || v instanceof Set) throw new TypeError('stableStringify: Map/Set nicht erlaubt (Records benutzen)');
  if (seen.includes(v)) throw new TypeError('stableStringify: zyklische Struktur');
  seen.push(v);
  if (Array.isArray(v)) {
    out.push('[');
    for (let i = 0; i < v.length; i++) {
      if (i) out.push(',');
      write(v[i], out, seen);
    }
    out.push(']');
  } else if (ArrayBuffer.isView(v)) {
    out.push('[');
    const arr = Array.from(v as unknown as ArrayLike<number>);
    out.push(arr.map((x) => (x === 0 ? '0' : String(x))).join(','));
    out.push(']');
  } else {
    const obj = v as Record<string, unknown>;
    const keys = Object.keys(obj).sort();
    out.push('{');
    let first = true;
    for (const k of keys) {
      const x = obj[k];
      if (x === undefined || typeof x === 'function') continue;
      if (!first) out.push(',');
      first = false;
      out.push(JSON.stringify(k), ':');
      write(x, out, seen);
    }
    out.push('}');
  }
  seen.pop();
}

/** FNV-1a 32 bit over the UTF-8 encoding of `s`. Returns an unsigned 32-bit integer. */
export function fnv1a32(s: string, seed: number = FNV_OFFSET): number {
  let h = seed >>> 0;
  for (let i = 0; i < s.length; i++) {
    let c = s.charCodeAt(i);
    // UTF-16 → code point
    if (c >= 0xd800 && c <= 0xdbff && i + 1 < s.length) {
      const d = s.charCodeAt(i + 1);
      if (d >= 0xdc00 && d <= 0xdfff) {
        c = 0x10000 + ((c - 0xd800) << 10) + (d - 0xdc00);
        i++;
      }
    }
    // code point → UTF-8 bytes
    if (c < 0x80) {
      h = Math.imul(h ^ c, FNV_PRIME);
    } else if (c < 0x800) {
      h = Math.imul(h ^ (0xc0 | (c >> 6)), FNV_PRIME);
      h = Math.imul(h ^ (0x80 | (c & 0x3f)), FNV_PRIME);
    } else if (c < 0x10000) {
      h = Math.imul(h ^ (0xe0 | (c >> 12)), FNV_PRIME);
      h = Math.imul(h ^ (0x80 | ((c >> 6) & 0x3f)), FNV_PRIME);
      h = Math.imul(h ^ (0x80 | (c & 0x3f)), FNV_PRIME);
    } else {
      h = Math.imul(h ^ (0xf0 | (c >> 18)), FNV_PRIME);
      h = Math.imul(h ^ (0x80 | ((c >> 12) & 0x3f)), FNV_PRIME);
      h = Math.imul(h ^ (0x80 | ((c >> 6) & 0x3f)), FNV_PRIME);
      h = Math.imul(h ^ (0x80 | (c & 0x3f)), FNV_PRIME);
    }
  }
  return h >>> 0;
}

function hex8(n: number): string {
  return (n >>> 0).toString(16).padStart(8, '0');
}

/** 8 hex chars: FNV-1a 32 of stableStringify(v) (strings are hashed as their JSON form too). */
export function hashHex(v: unknown): string {
  return hex8(fnv1a32(stableStringify(v)));
}

/** 16 hex chars: two FNV-1a lanes with different offset bases (resultHash, golden tests). */
export function hash64Hex(v: unknown): string {
  const s = stableStringify(v);
  return hex8(fnv1a32(s, FNV_OFFSET)) + hex8(fnv1a32(s, FNV_OFFSET_2));
}
