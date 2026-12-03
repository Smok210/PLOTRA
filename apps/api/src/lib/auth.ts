import crypto from 'node:crypto';
import type { NextFunction, Request, Response } from 'express';
import type { Ctx } from '../context.js';
import { HttpError } from './errors.js';
import { randomToken, sha256 } from './ids.js';

export interface UserRow {
  id: string;
  email: string;
  password_hash: string | null;
  first_name: string;
  last_name: string;
  country: string | null;
  phone: string | null;
  job_title: string | null;
  seniority_level: string | null;
  company: string | null;
  use_case: string | null;
  utm_parameters: string | null;
  plan_type: 'FREE' | 'TRIAL' | 'PRO' | 'STUDIO' | 'ENTERPRISE';
  license_status: string;
  status: string;
  onboarding_completed: number;
  email_confirmed: number;
  email_code: string | null;
  email_code_expires_at: number | null;
  pending_email: string | null;
  reset_code: string | null;
  reset_code_expires_at: number | null;
  code_attempts: number;
  token_version: number;
  user_version: number;
  settings: string;
  marketing_consent: string;
  credits_free: number;
  credits_free_day: string | null;
  credits_license: number;
  credits_license_max: number;
  login_count: number;
  created_at: string;
  updated_at: string;
}

export interface JwtClaims {
  email: string;
  ver: number;
  uver: number;
  sub: string;
  jti: string;
  iat: number;
  exp: number;
}

export interface AuthInfo {
  user: UserRow;
  sessionId: string;
  claims: JwtClaims;
}

declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace Express {
    interface Request {
      auth?: AuthInfo;
    }
  }
}

/* ---------------- passwords (scrypt) ---------------- */

const SCRYPT = { N: 16384, r: 8, p: 1 } as const;

export function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16);
  const hash = crypto.scryptSync(password, salt, 64, SCRYPT);
  return `scrypt$${salt.toString('hex')}$${hash.toString('hex')}`;
}

export function verifyPassword(password: string, stored: string | null): boolean {
  if (!stored) return false;
  const [algo, saltHex, hashHex] = stored.split('$');
  if (algo !== 'scrypt' || !saltHex || !hashHex) return false;
  const expected = Buffer.from(hashHex, 'hex');
  const actual = crypto.scryptSync(password, Buffer.from(saltHex, 'hex'), expected.length, SCRYPT);
  return crypto.timingSafeEqual(expected, actual);
}

/* ---------------- JWT HS256 ---------------- */

const b64url = (b: Buffer | string) => Buffer.from(b).toString('base64url');

export function signJwt(claims: Record<string, unknown>, secret: string): string {
  const header = b64url(JSON.stringify({ alg: 'HS256', typ: 'JWT' }));
  const payload = b64url(JSON.stringify(claims));
  const sig = crypto.createHmac('sha256', secret).update(`${header}.${payload}`).digest('base64url');
  return `${header}.${payload}.${sig}`;
}

export function verifyJwt(token: string, secret: string): JwtClaims {
  const parts = token.split('.');
  if (parts.length !== 3) throw new HttpError(401, 'Invalid access token');
  const [h, p, s] = parts as [string, string, string];
  let header: { alg?: string };
  try {
    header = JSON.parse(Buffer.from(h, 'base64url').toString('utf8'));
  } catch {
    throw new HttpError(401, 'Invalid access token');
  }
  if (header.alg !== 'HS256') throw new HttpError(401, 'Invalid access token');
  const expected = crypto.createHmac('sha256', secret).update(`${h}.${p}`).digest();
  const actual = Buffer.from(s, 'base64url');
  if (expected.length !== actual.length || !crypto.timingSafeEqual(expected, actual)) {
    throw new HttpError(401, 'Invalid access token');
  }
  let claims: JwtClaims;
  try {
    claims = JSON.parse(Buffer.from(p, 'base64url').toString('utf8'));
  } catch {
    throw new HttpError(401, 'Invalid access token');
  }
  if (typeof claims.exp !== 'number' || claims.exp * 1000 <= Date.now()) {
    throw new HttpError(401, 'Access token expired');
  }
  return claims;
}

export function issueAccessToken(ctx: Ctx, user: UserRow, sessionId: string): string {
  const iat = Math.floor(Date.now() / 1000);
  return signJwt(
    {
      email: user.email,
      ver: user.token_version,
      uver: user.user_version,
      sub: user.id,
      // jti carries the session id so a revoked session also invalidates its access tokens
      jti: `${sessionId}.${crypto.randomBytes(8).toString('hex')}`,
      iat,
      exp: iat + ctx.cfg.accessTokenTtlSec,
    },
    ctx.cfg.jwtSecret,
  );
}

/** Verifies a bearer token: signature, expiry, token version (ver) and session state. */
export function authenticateToken(ctx: Ctx, token: string | undefined | null): AuthInfo {
  if (!token) throw new HttpError(401, 'No access token provided');
  const claims = verifyJwt(token, ctx.cfg.jwtSecret);
  const user = ctx.db.prepare('SELECT * FROM users WHERE id = ?').get(claims.sub) as UserRow | undefined;
  if (!user || user.status !== 'ACTIVE') throw new HttpError(401, 'User not found');
  if (user.token_version !== claims.ver) throw new HttpError(401, 'Access token revoked');
  const sessionId = String(claims.jti ?? '').split('.')[0] ?? '';
  const session = ctx.db.prepare('SELECT revoked_at FROM sessions WHERE id = ? AND user_id = ?').get(sessionId, user.id) as
    | { revoked_at: string | null }
    | undefined;
  if (!session || session.revoked_at) throw new HttpError(401, 'Session revoked');
  return { user, sessionId, claims };
}

export function bearer(req: Request): string | undefined {
  const h = req.headers.authorization;
  if (!h) return undefined;
  const m = /^Bearer\s+(.+)$/i.exec(h);
  return m?.[1];
}

export function requireAuth(ctx: Ctx) {
  return (req: Request, _res: Response, next: NextFunction) => {
    req.auth = authenticateToken(ctx, bearer(req));
    next();
  };
}

export function authOf(req: Request): AuthInfo {
  if (!req.auth) throw new HttpError(401, 'No access token provided');
  return req.auth;
}

/* ---------------- sessions / refresh cookie ---------------- */

export function createSession(ctx: Ctx, req: Request, res: Response, userId: string): string {
  const id = crypto.randomBytes(12).toString('hex');
  const secret = randomToken(32);
  const now = new Date();
  const expires = now.getTime() + ctx.cfg.refreshTtlDays * 86400_000;
  ctx.db
    .prepare(
      `INSERT INTO sessions (id, user_id, refresh_hash, user_agent, ip, created_at, last_used_at, expires_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .run(id, userId, sha256(secret), req.headers['user-agent'] ?? null, req.ip ?? null, now.toISOString(), now.toISOString(), expires);
  setRefreshCookie(ctx, res, `${id}.${secret}`);
  return id;
}

export function setRefreshCookie(ctx: Ctx, res: Response, value: string) {
  res.cookie(ctx.cfg.refreshCookieName, value, {
    httpOnly: true,
    sameSite: 'lax',
    secure: ctx.cfg.cookieSecure,
    path: '/api/auth',
    maxAge: ctx.cfg.refreshTtlDays * 86400_000,
  });
}

export function clearRefreshCookie(ctx: Ctx, res: Response) {
  res.clearCookie(ctx.cfg.refreshCookieName, { httpOnly: true, sameSite: 'lax', secure: ctx.cfg.cookieSecure, path: '/api/auth' });
}

export function parseRefreshCookie(ctx: Ctx, req: Request): { sessionId: string; secret: string } | null {
  const raw = (req.cookies as Record<string, string> | undefined)?.[ctx.cfg.refreshCookieName];
  if (!raw) return null;
  const idx = raw.indexOf('.');
  if (idx <= 0) return null;
  return { sessionId: raw.slice(0, idx), secret: raw.slice(idx + 1) };
}
