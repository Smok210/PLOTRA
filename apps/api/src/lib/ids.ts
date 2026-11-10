import crypto from 'node:crypto';

const machine = crypto.randomBytes(5).toString('hex');
let counter = crypto.randomInt(0, 0xffffff);

/** MongoDB-ObjectId-compatible 24-hex id (4 B time, 5 B random, 3 B counter). */
export function objectId(): string {
  const t = Math.floor(Date.now() / 1000).toString(16).padStart(8, '0');
  counter = (counter + 1) % 0xffffff;
  return t + machine + counter.toString(16).padStart(6, '0');
}

export function isObjectId(v: unknown): v is string {
  return typeof v === 'string' && /^[0-9a-fA-F]{24}$/.test(v);
}

export const uuid = (): string => crypto.randomUUID();

export function randomToken(bytes = 32): string {
  return crypto.randomBytes(bytes).toString('base64url');
}

export function sha256(s: string | Buffer): string {
  return crypto.createHash('sha256').update(s).digest('hex');
}

export function sixDigitCode(): string {
  return crypto.randomInt(0, 1_000_000).toString().padStart(6, '0');
}

export const nowIso = (): string => new Date().toISOString();
