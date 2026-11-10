/**
 * Einfaches Rate-Limit im Speicher (gleitendes Fenster je Schlüssel). Reicht für einen einzelnen API-Prozess;
 * bei mehreren Prozessen müsste der Zähler in einen gemeinsamen Speicher (z. B. SQLite/Redis).
 * Antwort bei Überschreitung: 429 mit `Retry-After` (Sekunden).
 */
import type { NextFunction, Request, Response } from 'express';
import { HttpError } from './errors.js';

export interface Limiter {
  /** true, wenn der Aufruf erlaubt ist (und zählt); sonst Sekunden bis zum nächsten freien Platz */
  hit(key: string): { ok: true } | { ok: false; retryAfterSec: number };
  reset(): void;
}

export function createLimiter(max: number, windowMs: number): Limiter {
  const hits = new Map<string, number[]>();
  let calls = 0;
  return {
    hit(key) {
      const now = Date.now();
      const from = now - windowMs;
      const list = (hits.get(key) ?? []).filter((t) => t > from);
      if (++calls % 1000 === 0) for (const [k, v] of hits) if (!v.some((t) => t > from)) hits.delete(k);
      if (max > 0 && list.length >= max) {
        hits.set(key, list);
        return { ok: false, retryAfterSec: Math.max(1, Math.ceil((list[0]! + windowMs - now) / 1000)) };
      }
      list.push(now);
      hits.set(key, list);
      return { ok: true };
    },
    reset() {
      hits.clear();
    },
  };
}

/** Express-Middleware; `keyOf` liefert z. B. IP oder Nutzer-ID, `null` = nicht begrenzen. */
export function rateLimit(limiter: Limiter, keyOf: (req: Request) => string | null, message = 'Too many requests. Please try again later.') {
  return (req: Request, res: Response, next: NextFunction) => {
    const key = keyOf(req);
    if (key === null) return next();
    const r = limiter.hit(key);
    if (r.ok) return next();
    res.setHeader('Retry-After', String(r.retryAfterSec));
    next(new HttpError(429, message, { retryAfter: r.retryAfterSec }));
  };
}

export const ipKey = (prefix: string) => (req: Request): string => `${prefix}:${req.ip ?? 'unknown'}`;
