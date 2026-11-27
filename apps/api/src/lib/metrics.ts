/**
 * Verwaltung · System: Leistungsdaten der API der letzten Stunde, nur im Speicher des Prozesses (nach Neustart leer).
 * Je Endpunkt (Methode + Route mit :param, sonst Pfad mit IDs als :id): Anzahl, Median, 95-%-Wert, Maximum, 4xx und 5xx.
 * Dazu Anfragen je Minute. Dateien (/api/files) und die Zustandsabfrage zählen nicht mit.
 * Je Endpunkt bleiben höchstens MAX_PROBEN Messungen der letzten Stunde, damit der Speicher begrenzt bleibt.
 */
import type { NextFunction, Request, Response } from 'express';
import { normalizePath } from './serverErrors.js';

const FENSTER_MS = 60 * 60_000;
const MAX_PROBEN = 2000;
const MAX_ENDPUNKTE = 500;

type Probe = { t: number; ms: number; status: number };
const proben = new Map<string, Probe[]>();
const seit = Date.now();

function schluessel(req: Request): string {
  const route = (req.route as { path?: unknown } | undefined)?.path;
  const pfad = typeof route === 'string' ? `${req.baseUrl}${route}` : normalizePath(req.originalUrl ?? req.url ?? '/');
  // nach einem Fehler setzt Express baseUrl zurück: Präfix der API einheitlich ergänzen
  return `${req.method} ${pfad.startsWith('/api') ? pfad : `/api${pfad}`}`;
}

export function metricsMiddleware(req: Request, res: Response, next: NextFunction) {
  if (req.path.startsWith('/files/') || req.path === '/health') return next();
  const start = process.hrtime.bigint();
  res.on('finish', () => {
    const ms = Number(process.hrtime.bigint() - start) / 1e6;
    const key = schluessel(req);
    let l = proben.get(key);
    if (!l) {
      if (proben.size >= MAX_ENDPUNKTE) return;
      l = [];
      proben.set(key, l);
    }
    l.push({ t: Date.now(), ms, status: res.statusCode });
    if (l.length > MAX_PROBEN) l.splice(0, l.length - MAX_PROBEN);
  });
  next();
}

const quantil = (sortiert: number[], q: number) => (sortiert.length ? sortiert[Math.min(sortiert.length - 1, Math.floor(q * sortiert.length))] : 0);
const r1 = (v: number) => Math.round(v * 10) / 10;

export function metricsSnapshot() {
  const jetzt = Date.now();
  const grenze = jetzt - FENSTER_MS;
  const proMinute = new Array<number>(60).fill(0);
  const zeilen: { key: string; n: number; p50: number; p95: number; max: number; s4xx: number; s5xx: number; totalMs: number }[] = [];
  let gesamt = 0;
  let fehler5xx = 0;
  let fehler4xx = 0;
  for (const [key, l] of proben) {
    // alte Messungen verwerfen
    const ab = l.findIndex((p) => p.t >= grenze);
    if (ab === -1) {
      proben.delete(key);
      continue;
    }
    if (ab > 0) l.splice(0, ab);
    const ms = l.map((p) => p.ms).sort((a, b) => a - b);
    const s4xx = l.filter((p) => p.status >= 400 && p.status < 500).length;
    const s5xx = l.filter((p) => p.status >= 500).length;
    for (const p of l) proMinute[Math.min(59, Math.floor((jetzt - p.t) / 60_000))]++;
    gesamt += l.length;
    fehler4xx += s4xx;
    fehler5xx += s5xx;
    zeilen.push({ key, n: l.length, p50: r1(quantil(ms, 0.5)), p95: r1(quantil(ms, 0.95)), max: r1(ms[ms.length - 1]), s4xx, s5xx, totalMs: Math.round(ms.reduce((a, b) => a + b, 0)) });
  }
  zeilen.sort((a, b) => b.totalMs - a.totalMs);
  return {
    since: new Date(seit).toISOString(),
    windowMin: 60,
    total: gesamt,
    errors4xx: fehler4xx,
    errors5xx: fehler5xx,
    // älteste Minute zuerst
    perMinute: proMinute.reverse(),
    rows: zeilen.slice(0, 40),
  };
}

/** nur für Tests */
export function resetMetrics() {
  proben.clear();
}
