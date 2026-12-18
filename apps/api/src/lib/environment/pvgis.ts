/**
 * Spezifischer PV-Ertrag (kWh/kWp und Jahr) je Neigung und Ausrichtung aus PVGIS (EU JRC, Dok. 129 S2): kostenlos, Namensnennung
 * „PVGIS © European Union“. Gesendet werden nur der gerundete Standort (0,01°) und Neigung/Ausrichtung, gerundet auf 5° bzw. 15°,
 * damit ein Projekt nur wenige Abfragen braucht. Gespeichert wird je Schlüssel ein Jahr lang (Tabelle pvgis_cache).
 * Fällt PVGIS aus, rechnet die App mit der Näherung (solar.ts) weiter und kennzeichnet das.
 */
import type { Ctx } from '../../context.js';

export const PVGIS_URL = 'https://re.jrc.ec.europa.eu/api/v5_3/PVcalc';
/** Systemverluste (%), PVGIS-Vorgabe */
const LOSS_PCT = 14;
const TTL_MS = 365 * 24 * 3600 * 1000;
const TIMEOUT_MS = 20_000;
/** höchstens so viele verschiedene Ausrichtungen je Anfrage */
export const PVGIS_MAX_ORIENTATIONS = 24;

export interface PvOrientation {
  /** Neigung in Grad (0 = waagerecht) */
  tilt: number;
  /** Ausrichtung in Grad von Nord im Uhrzeigersinn (180 = Süd) */
  azimuth: number;
}

export interface PvYield extends PvOrientation {
  /** kWh je kWp und Jahr (inkl. Systemverluste und Horizont aus dem Geländemodell) */
  kwhPerKwp: number;
  /** Monatswerte (kWh/kWp), Januar zuerst */
  monthly: number[];
}

export type PvFetch = (url: string) => Promise<{ ok: boolean; json(): Promise<unknown> }>;
let fetchOverride: PvFetch | undefined;
/** Nur für Tests: Antworten einspielen (nie Live-Dienste in Tests) */
export function setPvgisFetchOverride(f: PvFetch | undefined): void {
  fetchOverride = f;
}

export const roundOrientation = (o: PvOrientation): PvOrientation => {
  const tilt = Math.max(0, Math.min(90, Math.round(o.tilt / 5) * 5));
  const azimuth = tilt === 0 ? 180 : ((Math.round(o.azimuth / 15) * 15) % 360 + 360) % 360;
  return { tilt, azimuth };
};

/** PVGIS-Ausrichtung: 0 = Süd, 90 = West, −90 = Ost */
export const pvgisAspect = (azimuth: number): number => {
  const a = ((((azimuth - 180) % 360) + 540) % 360) - 180;
  return a === -180 ? 180 : a;
};

const keyOf = (lat: number, lon: number, o: PvOrientation) => `${lat.toFixed(2)},${lon.toFixed(2)},${o.tilt},${o.azimuth}`;

function ensureTable(ctx: Ctx): void {
  ctx.db.exec('CREATE TABLE IF NOT EXISTS pvgis_cache (key TEXT PRIMARY KEY, data TEXT NOT NULL, fetched_at TEXT NOT NULL)');
}

function parse(body: unknown): { kwhPerKwp: number; monthly: number[] } | null {
  const out = (body as { outputs?: { totals?: { fixed?: { E_y?: unknown } }; monthly?: { fixed?: { E_m?: unknown }[] } } })?.outputs;
  const ey = out?.totals?.fixed?.E_y;
  const months = out?.monthly?.fixed?.map((m) => m.E_m);
  if (typeof ey !== 'number' || !Number.isFinite(ey) || !months || months.length !== 12 || months.some((m) => typeof m !== 'number')) return null;
  return { kwhPerKwp: Math.round(ey), monthly: (months as number[]).map((m) => Math.round(m * 10) / 10) };
}

async function fetchOne(lat: number, lon: number, o: PvOrientation): Promise<{ kwhPerKwp: number; monthly: number[] } | null> {
  const url = `${PVGIS_URL}?lat=${lat.toFixed(2)}&lon=${lon.toFixed(2)}&peakpower=1&loss=${LOSS_PCT}&angle=${o.tilt}&aspect=${pvgisAspect(o.azimuth)}&outputformat=json`;
  try {
    const res = fetchOverride ? await fetchOverride(url) : await fetch(url, { signal: AbortSignal.timeout(TIMEOUT_MS) });
    if (!res.ok) return null;
    return parse(await res.json());
  } catch {
    return null;
  }
}

/**
 * Erträge für die Ausrichtungen (gerundet, ohne Doppelte, höchstens PVGIS_MAX_ORIENTATIONS). `live` = Dienst abfragen (sonst nur
 * Zwischenspeicher). Fehlende Werte fehlen in der Antwort; `complete` = alle Ausrichtungen beantwortet.
 */
export async function pvYields(ctx: Ctx, lat: number, lon: number, orientations: readonly PvOrientation[], live: boolean): Promise<{ yields: PvYield[]; complete: boolean }> {
  ensureTable(ctx);
  const uniq = new Map<string, PvOrientation>();
  for (const o of orientations) {
    const r = roundOrientation(o);
    uniq.set(keyOf(lat, lon, r), r);
    if (uniq.size >= PVGIS_MAX_ORIENTATIONS) break;
  }
  const now = Date.now();
  const yields: PvYield[] = [];
  const missing: [string, PvOrientation][] = [];
  const get = ctx.db.prepare('SELECT data, fetched_at FROM pvgis_cache WHERE key = ?');
  for (const [k, o] of uniq) {
    const row = get.get(k) as { data: string; fetched_at: string } | undefined;
    if (row && now - Date.parse(row.fetched_at) < TTL_MS) yields.push({ ...o, ...(JSON.parse(row.data) as { kwhPerKwp: number; monthly: number[] }) });
    else missing.push([k, o]);
  }
  if (live && missing.length) {
    const put = ctx.db.prepare('INSERT OR REPLACE INTO pvgis_cache (key, data, fetched_at) VALUES (?, ?, ?)');
    // vier gleichzeitig: PVGIS begrenzt auf 30 Abfragen je Sekunde
    for (let i = 0; i < missing.length; i += 4) {
      const part = missing.slice(i, i + 4);
      const got = await Promise.all(part.map(([, o]) => fetchOne(lat, lon, o)));
      got.forEach((g, j) => {
        if (!g) return;
        const [k, o] = part[j]!;
        put.run(k, JSON.stringify(g), new Date().toISOString());
        yields.push({ ...o, ...g });
      });
    }
  }
  return { yields, complete: yields.length === uniq.size };
}
