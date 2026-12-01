/**
 * Verwaltung · System: Leistungsdaten der API der letzten Stunde, nur im Speicher des Prozesses (nach Neustart leer).
 * Je Endpunkt (Methode + Route mit :param): Anzahl, Median, 95-%-Wert, Maximum, 4xx und 5xx; dazu Anfragen je Minute.
 * - Anzahlen und Fehler zählen je Minute ohne Deckel; für Median/95 %/Max bleiben je Endpunkt höchstens MAX_PROBEN Messungen.
 * - Pfade ohne passende Route (404 von Scannern, Tippfehler) landen gesammelt unter „METHODE /api/(unbekannt)“.
 * - Dateien (/api/files) und die Zustandsabfrage zählen nicht mit. Alte Einträge räumt jeder Aufruf gelegentlich weg.
 */
import type { NextFunction, Request, Response } from 'express';

const FENSTER_MS = 60 * 60_000;
const MAX_PROBEN = 2000;
const MAX_ENDPUNKTE = 500;

type Minute = { n: number; s4xx: number; s5xx: number };
type Eintrag = { proben: { t: number; ms: number }[]; minuten: Map<number, Minute>; zuletzt: number };
const eintraege = new Map<string, Eintrag>();
const seit = Date.now();
let aufrufe = 0;

function schluessel(req: Request): string {
  const route = (req.route as { path?: unknown } | undefined)?.path;
  if (typeof route !== 'string') return `${req.method} /api/(unbekannt)`;
  const pfad = `${req.baseUrl}${route}`;
  // nach einem Fehler setzt Express baseUrl zurück: Präfix der API einheitlich ergänzen
  return `${req.method} ${pfad.startsWith('/api') ? pfad : `/api${pfad}`}`;
}

/** Einträge ohne Anfrage in der letzten Stunde verwerfen */
function aufraeumen(jetzt: number) {
  const grenze = jetzt - FENSTER_MS;
  for (const [key, e] of eintraege) if (e.zuletzt < grenze) eintraege.delete(key);
}

export function metricsMiddleware(req: Request, res: Response, next: NextFunction) {
  if (req.path.startsWith('/files/') || req.path === '/health') return next();
  const start = process.hrtime.bigint();
  res.on('finish', () => {
    const ms = Number(process.hrtime.bigint() - start) / 1e6;
    const jetzt = Date.now();
    if (++aufrufe % 1000 === 0) aufraeumen(jetzt);
    const key = schluessel(req);
    let e = eintraege.get(key);
    if (!e) {
      if (eintraege.size >= MAX_ENDPUNKTE) aufraeumen(jetzt);
      if (eintraege.size >= MAX_ENDPUNKTE) return;
      e = { proben: [], minuten: new Map(), zuletzt: jetzt };
      eintraege.set(key, e);
    }
    e.zuletzt = jetzt;
    e.proben.push({ t: jetzt, ms });
    if (e.proben.length > MAX_PROBEN) e.proben.splice(0, e.proben.length - MAX_PROBEN);
    const minute = Math.floor(jetzt / 60_000);
    const m = e.minuten.get(minute) ?? { n: 0, s4xx: 0, s5xx: 0 };
    m.n++;
    if (res.statusCode >= 500) m.s5xx++;
    else if (res.statusCode >= 400) m.s4xx++;
    e.minuten.set(minute, m);
  });
  next();
}

/** Nearest-Rank: kleinster Wert, unter dem mindestens q·n Messungen liegen */
const quantil = (sortiert: number[], q: number) => (sortiert.length ? sortiert[Math.max(0, Math.ceil(q * sortiert.length) - 1)] : 0);
const r1 = (v: number) => Math.round(v * 10) / 10;

export function metricsSnapshot() {
  const jetzt = Date.now();
  const grenze = jetzt - FENSTER_MS;
  const jetztMinute = Math.floor(jetzt / 60_000);
  const proMinute = new Array<number>(60).fill(0);
  const zeilen: { key: string; n: number; p50: number; p95: number; max: number; s4xx: number; s5xx: number; totalMs: number }[] = [];
  let gesamt = 0;
  let fehler5xx = 0;
  let fehler4xx = 0;
  aufraeumen(jetzt);
  for (const [key, e] of eintraege) {
    const ab = e.proben.findIndex((p) => p.t >= grenze);
    if (ab === -1) e.proben.length = 0;
    else if (ab > 0) e.proben.splice(0, ab);
    let n = 0;
    let s4xx = 0;
    let s5xx = 0;
    for (const [minute, m] of e.minuten) {
      const alter = jetztMinute - minute;
      if (alter >= 60) {
        e.minuten.delete(minute);
        continue;
      }
      n += m.n;
      s4xx += m.s4xx;
      s5xx += m.s5xx;
      proMinute[59 - alter] += m.n;
    }
    if (!n) continue;
    gesamt += n;
    fehler4xx += s4xx;
    fehler5xx += s5xx;
    const ms = e.proben.map((p) => p.ms).sort((a, b) => a - b);
    const mittel = ms.length ? ms.reduce((a, b) => a + b, 0) / ms.length : 0;
    zeilen.push({ key, n, p50: r1(quantil(ms, 0.5)), p95: r1(quantil(ms, 0.95)), max: r1(ms[ms.length - 1] ?? 0), s4xx, s5xx, totalMs: Math.round(mittel * n) });
  }
  zeilen.sort((a, b) => b.totalMs - a.totalMs);
  return {
    since: new Date(seit).toISOString(),
    windowMin: 60,
    total: gesamt,
    errors4xx: fehler4xx,
    errors5xx: fehler5xx,
    // älteste Minute zuerst
    perMinute: proMinute,
    rows: zeilen.slice(0, 40),
  };
}

/** nur für Tests */
export function resetMetrics() {
  eintraege.clear();
}
