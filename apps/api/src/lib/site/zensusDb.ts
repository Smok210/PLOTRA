// Gemeinde-, Kreis- und Bundeswerte aus der Zensus-Datenbank (Markt im Eignungsprofil, Dok. 60 §4.6). Die Zensus-Datenbank
// (ergebnisse.zensus2022.de) ist ein GENESIS-Online-System; Tabellen gibt sie über die REST-Schnittstelle „2020“ nur mit eigenem
// (kostenlosem) Zugang heraus. Der Zugang steht in ZENSUS_DB_USER / ZENSUS_DB_PASSWORD (Server-Umgebung, deploy/set-secret.sh);
// GENESIS nimmt statt Name+Passwort auch ein API-Token als Nutzername mit leerem Passwort. Die Werte verlassen nie den Server und
// werden nie geloggt.
//
// Abfrage (laut GENESIS-Online-Handbuch REST 2020 und den aufgezeichneten Antworten des Pakets pystatis, Destatis/CorrelAid):
//   POST https://ergebnisse.zensus2022.de/api/rest/2020/data/tablefile
//   Kopf: Content-Type application/x-www-form-urlencoded, username, password
//   Rumpf: name=4000W-0004&area=all&format=ffcsv&compress=false&language=de&quality=off&job=false
//          &regionalvariable=GEOGM4&regionalkey=146120000000   (Gemeinde, ARS 12 Stellen)
//          &regionalvariable=GEOLK4&regionalkey=14612*         (Kreis; Schreibweise des Schlüssels offen → Platzhalter)
//          &regionalvariable=GEODL1                            (Deutschland)
// Antwort: ZIP mit einer Datei „…_flat.csv“ (auch bei compress=false; Content-Type application/zip) oder die CSV selbst; Fehler als
// JSON {"Code":15,"Content":"…","Type":"ERROR"} bzw. {"Status":{"Code":…}}. Flat-CSV („ffcsv“), „;“-getrennt, Dezimalkomma (de):
//   statistics_code;statistics_label;time_code;time_label;time;1_variable_code;1_variable_label;1_variable_attribute_code;
//   1_variable_attribute_label;[2_… usw.];value;value_unit;value_variable_code;value_variable_label[;value_q]
// Je Zeile ein Wert; Merkmal 1 ist das räumliche (GEODL1/GEOGM4/GEOLK4, Schlüssel in 1_variable_attribute_code), weitere Merkmale
// mit leerem Ausprägungscode = „Insgesamt“. Kennzahlen: WHG009 Leerstandsquote, WHG014 marktaktive Leerstandsquote, WHG007
// Eigentumsquote, WHG008 Wohnfläche je Wohnung (Codes laut find/find, 20.11.2026); die Nettokaltmiete wird über ihren Namen erkannt
// (ihr Code war ohne Zugang nicht abfragbar). Geheimhaltung „.“, „/“, „x“, „...“, „-“ = fehlt (nie 0).
//
// NICHT LIVE GEPRÜFT: ohne Zugang war nur find/find (Tabellen- und Merkmalsliste) abfragbar; Format und Zip-Verpackung stammen aus
// echten Antworten derselben Schnittstelle (pystatis-Aufzeichnungen 1000A-0000, 4000W-2030). Nach dem Setzen des Zugangs meldet
// das Log einmal „[zensus-db] ok, Tabelle … geladen“ bzw. „[zensus-db] Fehler …“; GET /api/health zeigt den Zustand (zensusDb).
//
// Speicher: SQLite-Tabelle zensus_db_cache je (Tabelle, Ebene, Schlüssel), gültig 30 Tage (Zensus-Werte ändern sich praktisch nie;
// so fragt PLOTRA je Gemeinde höchstens einmal im Monat).
import zlib from 'node:zlib';
import type { Ctx } from '../../context.js';
import { fromJson, toJson } from '../../db.js';
import { nowIso } from '../ids.js';
import type { MarketSource } from './suitabilityTypes.js';
import type { RegionKeys } from './regionKeys.js';

export const ZENSUS_DB_URL = 'https://ergebnisse.zensus2022.de/api/rest/2020';
/** Speicherdauer je Tabelle und Gebiet */
export const ZENSUS_DB_TTL_MS = 30 * 24 * 3600 * 1000;

export type ZensusDbFigure = 'rent' | 'vacancy' | 'market_vacancy' | 'owner_share' | 'flat_size';
export type ZensusDbCell = Partial<Record<ZensusDbFigure, number>>;
export type ZensusDbLevel = 'municipality' | 'district' | 'germany';

/** Tabellen „Wohnungskennzahlen“ der Statistik 4000W (Gebietsstand 15.05.2022) */
export const ZENSUS_DB_TABLES = ['4000W-0001', '4000W-0002', '4000W-0003', '4000W-0004'] as const;
export type ZensusDbTable = (typeof ZENSUS_DB_TABLES)[number];

const REGION_VARIABLE: Record<ZensusDbLevel, string> = { municipality: 'GEOGM4', district: 'GEOLK4', germany: 'GEODL1' };

export const ZENSUS_DB_SOURCE: MarketSource = {
  id: 'zensus2022-db',
  name: 'Zensus 2022 (Zensus-Datenbank, Tabellen 4000W-0001 bis -0004, Gemeinde/Kreis/Deutschland)',
  attribution: '© Statistische Ämter des Bundes und der Länder, Zensus 2022',
  license: 'Datenlizenz Deutschland – Namensnennung 2.0',
  stand: '15.05.2022',
  url: 'https://ergebnisse.zensus2022.de',
};

export interface ZensusDbCreds {
  user: string;
  /** leer bei Anmeldung mit API-Token */
  password: string;
}

export function zensusDbCreds(ctx: Pick<Ctx, 'cfg'>): ZensusDbCreds | null {
  const u = ctx.cfg.zensusDbUser?.trim();
  return u ? { user: u, password: ctx.cfg.zensusDbPassword ?? '' } : null;
}

export interface ZensusDbDeps {
  fetch: (
    url: string,
    init: { method: 'POST'; body: string; headers: Record<string, string>; signal?: AbortSignal },
  ) => Promise<{ ok: boolean; status: number; headers: { get(name: string): string | null }; arrayBuffer(): Promise<ArrayBuffer> }>;
  timeoutMs: number;
}

/** Fehler mit kurzem Kennzeichen (http-401, genesis-15, timeout, zip, parse) – nie mit Zugangsdaten */
export class ZensusDbError extends Error {
  constructor(public code: string, message: string) {
    super(message);
  }
}

/* ------------------------------------------------------------------ */
/* Anfrage und Antwort (rein)                                         */
/* ------------------------------------------------------------------ */

export function regionKeyFor(level: ZensusDbLevel, keys: RegionKeys | null): string {
  if (level === 'germany') return 'DG';
  if (!keys) return '';
  return level === 'municipality' ? keys.ars : keys.district;
}

export function tablefileBody(table: string, level: ZensusDbLevel, key: string): string {
  const q = new URLSearchParams({ name: table, area: 'all', format: 'ffcsv', compress: 'false', language: 'de', quality: 'off', job: 'false', regionalvariable: REGION_VARIABLE[level] });
  if (level === 'municipality') q.set('regionalkey', key);
  if (level === 'district') q.set('regionalkey', `${key}*`);
  return q.toString();
}

/** Erste Datei eines ZIP im Speicher (Methode 0 oder 8); Größe aus dem Zentralverzeichnis (Datendeskriptor-sicher) */
export function unzipFirst(buf: Buffer): Buffer {
  let eocd = -1;
  for (let i = buf.length - 22; i >= Math.max(0, buf.length - 66_000); i--) if (buf.readUInt32LE(i) === 0x06054b50) { eocd = i; break; }
  if (eocd < 0) throw new ZensusDbError('zip', 'ZIP ohne Endsatz');
  const cd = buf.readUInt32LE(eocd + 16);
  if (buf.readUInt32LE(cd) !== 0x02014b50) throw new ZensusDbError('zip', 'ZIP-Verzeichnis fehlt');
  const method = buf.readUInt16LE(cd + 10);
  const csize = buf.readUInt32LE(cd + 20);
  const local = buf.readUInt32LE(cd + 42);
  if (buf.readUInt32LE(local) !== 0x04034b50) throw new ZensusDbError('zip', 'ZIP-Eintrag fehlt');
  const start = local + 30 + buf.readUInt16LE(local + 26) + buf.readUInt16LE(local + 28);
  const data = buf.subarray(start, start + csize);
  if (method === 0) return Buffer.from(data);
  if (method === 8) return zlib.inflateRawSync(data);
  throw new ZensusDbError('zip', `ZIP-Methode ${method}`);
}

/** Antwortkörper → CSV-Text; JSON-Fehlermeldungen der Schnittstelle werden zu ZensusDbError('genesis-<Code>') */
export function decodeTablefile(bytes: Buffer): string {
  if (bytes.length >= 4 && bytes.readUInt32LE(0) === 0x04034b50) bytes = unzipFirst(bytes);
  const text = bytes.toString('utf8').replace(/^﻿/, '');
  const head = text.trimStart();
  if (head.startsWith('{')) {
    let j: { Code?: number; Content?: string; Status?: { Code?: number; Content?: string } };
    try {
      j = JSON.parse(head);
    } catch {
      throw new ZensusDbError('parse', 'JSON-Antwort unlesbar');
    }
    const code = j.Status?.Code ?? j.Code;
    const msg = String(j.Status?.Content ?? j.Content ?? '').slice(0, 160);
    throw new ZensusDbError(`genesis-${code ?? '?'}`, msg || 'Fehlermeldung ohne Text');
  }
  return text;
}

const MISSING = new Set(['', '.', '..', '...', '/', 'x', '-', '–']);
const num = (s: string | undefined): number | undefined => {
  const t = (s ?? '').trim();
  if (MISSING.has(t)) return undefined;
  const v = Number(t.replace(/\s/g, '').replace(/\.(?=\d{3}(\D|$))/g, '').replace(',', '.'));
  return Number.isFinite(v) ? v : undefined;
};

/** Kennzahl einer Zeile über Code bzw. Namen */
function figureOf(code: string, label: string): ZensusDbFigure | null {
  if (code === 'WHG009' || /^leerstandsquote/i.test(label)) return 'vacancy';
  if (code === 'WHG014' || /marktaktive leerstandsquote/i.test(label)) return 'market_vacancy';
  if (code === 'WHG007' || /^eigentu(m|e)s?r?quote/i.test(label) || /^eigentümerquote/i.test(label)) return 'owner_share';
  if (code === 'WHG008' || /wohnfl(ä|ae)che je wohnung/i.test(label)) return 'flat_size';
  if (/nettokaltmiete/i.test(label)) return 'rent';
  return null;
}

/** passt der Gebietsschlüssel der Zeile zur gesuchten Ebene? (Kreis: 5 Stellen oder ARS mit Nullen aufgefüllt) */
function regionMatches(level: ZensusDbLevel, code: string, key: string): boolean {
  if (level === 'germany') return true;
  if (level === 'municipality') return code.padEnd(12, '0') === key.padEnd(12, '0');
  return code === key || (code.startsWith(key) && /^0*$/.test(code.slice(5)));
}

/**
 * Flat-CSV lesen: nur Zeilen des gesuchten Gebiets, bei weiteren Merkmalen nur „Insgesamt“ (leerer Ausprägungscode); Prozent-Werte
 * werden zu Anteilen 0–1. Unbekannte Spalten werden ignoriert (die Kopfzeile bestimmt die Positionen).
 */
export function parseFfcsv(text: string, level: ZensusDbLevel, key: string): ZensusDbCell {
  const lines = text.split(/\r?\n/).filter((l) => l.trim());
  if (!lines.length) return {};
  const head = lines[0]!.split(';').map((h) => h.trim().toLowerCase());
  const col = (n: string) => head.indexOf(n);
  const iValue = col('value');
  const iUnit = col('value_unit');
  const iCode = col('value_variable_code');
  const iLabel = col('value_variable_label');
  if (iValue < 0 || (iCode < 0 && iLabel < 0)) throw new ZensusDbError('parse', `Kopfzeile ohne value-Spalten: ${lines[0]!.slice(0, 120)}`);
  const dims: { code: number; attr: number }[] = [];
  for (let k = 1; col(`${k}_variable_code`) >= 0; k++) dims.push({ code: col(`${k}_variable_code`), attr: col(`${k}_variable_attribute_code`) });
  const out: ZensusDbCell = {};
  for (const line of lines.slice(1)) {
    const p = line.split(';');
    if (!/^\d{4}/.test(p[0] ?? '')) continue; // Fußnoten-/Zusatzzeilen
    let regionOk = level === 'germany';
    let total = true;
    for (const d of dims) {
      const vc = (p[d.code] ?? '').trim();
      const ac = (p[d.attr] ?? '').trim();
      if (/^GEO/.test(vc)) {
        if (vc !== REGION_VARIABLE[level] || !regionMatches(level, ac, key)) regionOk = false;
        else regionOk = true;
      } else if (ac) total = false;
    }
    if (!regionOk || !total) continue;
    const fig = figureOf((p[iCode] ?? '').trim(), (p[iLabel] ?? '').trim());
    if (!fig || out[fig] !== undefined) continue;
    const v = num(p[iValue]);
    if (v === undefined || v < 0) continue;
    const pct = /prozent|%/i.test(p[iUnit] ?? '') || fig === 'vacancy' || fig === 'market_vacancy' || fig === 'owner_share';
    out[fig] = pct ? Math.round(v * 10) / 1000 : v;
  }
  return out;
}

/* ------------------------------------------------------------------ */
/* Abruf, Zustand, Speicher                                           */
/* ------------------------------------------------------------------ */

export interface ZensusDbStatus {
  state: 'not-configured' | 'unchecked' | 'ok' | 'error';
  /** zuletzt geladene Tabelle bzw. Fehlerkennzeichen */
  table?: string;
  code?: string;
  at?: string;
}
let status: ZensusDbStatus = { state: 'unchecked' };
const loggedErrors = new Set<string>();
let loggedOk = false;

export function zensusDbStatus(ctx: Pick<Ctx, 'cfg'>): ZensusDbStatus {
  return zensusDbCreds(ctx) ? status : { state: 'not-configured' };
}
/** Nur für Tests */
export function resetZensusDbStatus(): void {
  status = { state: 'unchecked' };
  loggedErrors.clear();
  loggedOk = false;
}

export async function fetchZensusTable(deps: ZensusDbDeps, creds: ZensusDbCreds, table: string, level: ZensusDbLevel, key: string): Promise<ZensusDbCell> {
  let r: Awaited<ReturnType<ZensusDbDeps['fetch']>>;
  try {
    r = await deps.fetch(`${ZENSUS_DB_URL}/data/tablefile`, {
      method: 'POST',
      body: tablefileBody(table, level, key),
      headers: { 'Content-Type': 'application/x-www-form-urlencoded', 'User-Agent': 'PLOTRA', username: creds.user, password: creds.password },
      signal: AbortSignal.timeout(deps.timeoutMs),
    });
  } catch (e) {
    const name = (e as Error)?.name;
    throw new ZensusDbError(name === 'TimeoutError' || name === 'AbortError' ? 'timeout' : 'network', name === 'TimeoutError' ? 'Zeitüberschreitung' : 'nicht erreichbar');
  }
  const bytes = Buffer.from(await r.arrayBuffer());
  // 401 & Co. kommen mit JSON-Rumpf → decodeTablefile wirft genesis-<Code>; sonst HTTP-Status
  if (!r.ok) {
    try {
      decodeTablefile(bytes);
    } catch (e) {
      if (e instanceof ZensusDbError && e.code.startsWith('genesis-')) throw e;
    }
    throw new ZensusDbError(`http-${r.status}`, `HTTP ${r.status}`);
  }
  return parseFfcsv(decodeTablefile(bytes), level, key);
}

function note(ok: boolean, table: string, level: ZensusDbLevel, key: string, err?: ZensusDbError): void {
  if (ok) {
    status = { state: 'ok', table, at: nowIso() };
    if (!loggedOk) console.log(`[zensus-db] ok, Tabelle ${table} geladen (${REGION_VARIABLE[level]} ${key})`);
    loggedOk = true;
    return;
  }
  status = { state: 'error', table, code: err?.code ?? 'unknown', at: nowIso() };
  const k = `${table}|${err?.code}`;
  if (!loggedErrors.has(k)) console.warn(`[zensus-db] Fehler ${err?.code ?? 'unknown'} bei Tabelle ${table} (${REGION_VARIABLE[level]} ${key}): ${err?.message ?? ''}`);
  loggedErrors.add(k);
}

type CacheRow = { data: string; fetched_at: string };

/** Wert aus dem Speicher (frisch) oder abrufen und speichern; Fehler werden nicht gespeichert */
export async function zensusTableCached(ctx: Ctx, deps: ZensusDbDeps, creds: ZensusDbCreds, table: string, level: ZensusDbLevel, key: string): Promise<ZensusDbCell> {
  const row = ctx.db.prepare('SELECT data, fetched_at FROM zensus_db_cache WHERE table_code = ? AND level = ? AND region_key = ?').get(table, level, key) as CacheRow | undefined;
  if (row && Date.now() - Date.parse(row.fetched_at) < ZENSUS_DB_TTL_MS) return fromJson<ZensusDbCell>(row.data, {});
  try {
    const cell = await fetchZensusTable(deps, creds, table, level, key);
    note(true, table, level, key);
    ctx.db
      .prepare('INSERT INTO zensus_db_cache (table_code, level, region_key, data, fetched_at) VALUES (?, ?, ?, ?, ?) ON CONFLICT(table_code, level, region_key) DO UPDATE SET data = excluded.data, fetched_at = excluded.fetched_at')
      .run(table, level, key, toJson(cell), nowIso());
    return cell;
  } catch (e) {
    const err = e instanceof ZensusDbError ? e : new ZensusDbError('parse', String((e as Error)?.message ?? e).slice(0, 120));
    note(false, table, level, key, err);
    // veralteter Speicherwert ist besser als keiner
    if (row) return fromJson<ZensusDbCell>(row.data, {});
    throw err;
  }
}

export interface ZensusDbCompare {
  municipality: ZensusDbCell;
  district: ZensusDbCell;
  germany: ZensusDbCell;
  /** Kennzeichen des ersten Fehlers, wenn gar nichts kam */
  failed?: string;
}

/** alle Tabellen für Gemeinde, Kreis und Deutschland (parallel); Teilausfälle bleiben leer */
export async function zensusDbCompare(ctx: Ctx, deps: ZensusDbDeps, creds: ZensusDbCreds, keys: RegionKeys | null): Promise<ZensusDbCompare> {
  const levels: ZensusDbLevel[] = keys ? ['municipality', 'district', 'germany'] : ['germany'];
  const out: ZensusDbCompare = { municipality: {}, district: {}, germany: {} };
  let firstError: string | undefined;
  let any = false;
  await Promise.all(
    levels.flatMap((level) =>
      ZENSUS_DB_TABLES.map(async (table) => {
        try {
          Object.assign(out[level], await zensusTableCached(ctx, deps, creds, table, level, regionKeyFor(level, keys)));
          any = true;
        } catch (e) {
          firstError ??= e instanceof ZensusDbError ? e.code : 'unknown';
        }
      }),
    ),
  );
  if (!any && firstError) out.failed = firstError;
  return out;
}

export const DEFAULT_ZENSUS_DB_DEPS: ZensusDbDeps = { fetch: (url, init) => fetch(url, init), timeoutMs: 20_000 };

/**
 * Selbstprüfung (einmal je Prozess, auf Abruf von /api/health): lädt Tabelle 4000W-0004 für Deutschland (über den Speicher) und
 * setzt den Zustand; nach einem Fehler frühestens 10 min später erneut. Nie mit Zugangsdaten im Log.
 */
let checkAt = 0;
export function zensusDbSelfCheck(ctx: Ctx, deps: ZensusDbDeps = DEFAULT_ZENSUS_DB_DEPS): void {
  const creds = zensusDbCreds(ctx);
  if (!creds || ctx.cfg.offlineLayers || status.state === 'ok' || Date.now() - checkAt < 10 * 60 * 1000) return;
  checkAt = Date.now();
  // eigener Abruf ohne Speicher: prüft den Zugang wirklich
  void fetchZensusTable(deps, creds, '4000W-0004', 'germany', 'DG').then(
    () => note(true, '4000W-0004', 'germany', 'DG'),
    (e) => note(false, '4000W-0004', 'germany', 'DG', e instanceof ZensusDbError ? e : new ZensusDbError('unknown', 'Fehler')),
  );
}
