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

/**
 * Client-Netz für Rate-Limits: IPv4 einzeln, IPv6 je /64 (ein Anschluss hat meist ein ganzes /64 – sonst ließe sich
 * das Limit durch Adresswechsel umgehen).
 */
export function clientNet(ip: string | undefined): string {
  if (!ip) return 'unknown';
  const v4 = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/i.exec(ip);
  if (v4) return v4[1]!;
  if (!ip.includes(':')) return ip;
  const [head = '', tail = ''] = ip.split('%')[0]!.split('::');
  const h = head ? head.split(':') : [];
  const t = ip.includes('::') ? (tail ? tail.split(':') : []) : [];
  const groups = ip.includes('::') ? [...h, ...Array(Math.max(0, 8 - h.length - t.length)).fill('0'), ...t] : h;
  return groups.slice(0, 4).map((g) => (parseInt(g, 16) || 0).toString(16)).join(':') + '::/64';
}

export const ipKey = (prefix: string) => (req: Request): string => `${prefix}:${clientNet(req.ip)}`;
