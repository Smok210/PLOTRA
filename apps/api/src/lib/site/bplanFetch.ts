// Planunterlagen vom Amt holen (Dok. 75 §6, Stufe 2): wo der Dienst den Plan als PDF führt, lädt der Server ihn selbst.
// Zurzeit Hamburg (alle festgestellten Pläne, WFS mit Attribut `planrecht`). Abgefragt wird nur die Koordinate des Grundstücks.
// Die Adresse des PDF kommt immer aus der Antwort des Dienstes, nie vom Browser, und nur von den hier genannten Rechnern.
import type { LonLat } from './types.js';

export interface PlanDocument {
  /** Kennung des Plans im Dienst, z. B. „Niendorf17“ */
  id: string;
  /** Feststellungsdatum (TT.MM.JJJJ) */
  date?: string;
  /** Baustufen- und Durchführungspläne (alt, großflächig) nach hinten */
  kind: 'bplan' | 'older';
  source: string;
  attribution: string;
  license: string;
  url: string;
}

const HH_WFS = 'https://geodienste.hamburg.de/HH_WFS_Bebauungsplaene';
/** [W, S, O, N] */
const HH_BOUNDS = [9.7, 53.38, 10.35, 53.75] as const;
/** nur von diesen Rechnern wird ein Plan geladen */
export const PLAN_HOSTS = new Set(['www.daten-hamburg.de', 'daten-hamburg.de']);
export const PLAN_MAX_BYTES = 50 * 1024 * 1024;

type Fetch = typeof globalThis.fetch;

export const inHamburg = (at: LonLat): boolean => at[0] >= HH_BOUNDS[0] && at[0] <= HH_BOUNDS[2] && at[1] >= HH_BOUNDS[1] && at[1] <= HH_BOUNDS[3];

const day = (iso: string | undefined): string | undefined => {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso ?? '');
  return m ? `${m[3]}.${m[2]}.${m[1]}` : undefined;
};

/** Pläne am Punkt, die der Dienst als PDF führt; leer außerhalb der abgedeckten Gebiete */
export async function planDocumentsAt(at: LonLat, fetch: Fetch = globalThis.fetch, timeoutMs = 12_000): Promise<PlanDocument[]> {
  if (!inHamburg(at)) return [];
  // rund 2 m um den Punkt; CRS:84 = Länge, Breite
  const e = 0.00002;
  const url = `${HH_WFS}?SERVICE=WFS&VERSION=2.0.0&REQUEST=GetFeature&TYPENAMES=app:hh_hh_festgestellt&COUNT=20&outputFormat=application/geo%2Bjson&BBOX=${at[0] - e},${at[1] - e},${at[0] + e},${at[1] + e},CRS:84`;
  const res = await fetch(url, { signal: AbortSignal.timeout(timeoutMs) });
  if (!res.ok) throw new Error(`plan service answered ${res.status}`);
  const body = (await res.json()) as { features?: { properties?: Record<string, string | null> }[] };
  const out: PlanDocument[] = [];
  for (const f of body.features ?? []) {
    const p = f.properties ?? {};
    const id = (p.geltendes_planrecht ?? '').trim();
    const link = (p.planrecht ?? '').trim();
    if (!id || !allowedPlanUrl(link)) continue;
    // BS… = Baustufenplan, D… + Ziffern = Durchführungsplan, TB… = Teilbebauungsplan
    const older = /^(BS|TB)/.test(id) || /^D\d/.test(id);
    out.push({ id, date: day(p.feststellungsdatum ?? undefined), kind: older ? 'older' : 'bplan', source: 'Bebauungspläne Hamburg', attribution: 'Freie und Hansestadt Hamburg, Landesbetrieb Geoinformation und Vermessung', license: 'Datenlizenz Deutschland – Namensnennung 2.0', url: link });
  }
  // eigentliche Bebauungspläne zuerst, darin die jüngsten
  const t = (d?: string) => (d ? Number(d.slice(6, 10) + d.slice(3, 5) + d.slice(0, 2)) : 0);
  return out.sort((a, b) => (a.kind === b.kind ? t(b.date) - t(a.date) : a.kind === 'bplan' ? -1 : 1));
}

export function allowedPlanUrl(link: string): boolean {
  try {
    const u = new URL(link);
    return u.protocol === 'https:' && PLAN_HOSTS.has(u.hostname) && /\.pdf$/i.test(u.pathname);
  } catch {
    return false;
  }
}

/** PDF laden: nur erlaubte Rechner, keine Umleitung auf fremde, Größenbegrenzung, Prüfung der ersten Bytes */
export async function downloadPlan(link: string, fetch: Fetch = globalThis.fetch, timeoutMs = 60_000): Promise<Buffer> {
  if (!allowedPlanUrl(link)) throw new Error('plan address not allowed');
  const res = await fetch(link, { redirect: 'manual', signal: AbortSignal.timeout(timeoutMs) });
  if (!res.ok) throw new Error(`plan download answered ${res.status}`);
  const len = Number(res.headers.get('content-length') ?? 0);
  if (len > PLAN_MAX_BYTES) throw new Error('plan file too large');
  const buf = Buffer.from(await res.arrayBuffer());
  if (buf.length > PLAN_MAX_BYTES) throw new Error('plan file too large');
  if (buf.subarray(0, 5).toString('latin1') !== '%PDF-') throw new Error('not a PDF');
  return buf;
}
