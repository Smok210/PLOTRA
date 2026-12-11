/**
 * Stapelbetrieb der Gemini-API (Dok. 117 §10, Kosten senken): dieselben Anfragen wie generateContent, gebündelt, zum halben Preis,
 * Ziel laut Google binnen 24 h (meist schneller). Für Schritte, auf die niemand wartet: Tag-bis-Nacht-Serie, Bauablauf mit KI.
 * Anfragen inline (Gesamtgröße < 20 MB); Ergebnis in derselben Reihenfolge, je Anfrage `metadata.key`.
 */
import { HttpError } from './errors.js';
import { geminiRequest, readGeminiResponse, type RenderImageResult, type RenderModelInput, type RenderModelOptions } from './renderImage.js';

const BASE = 'https://generativelanguage.googleapis.com/v1beta';
/** Google: Stapel kostet die Hälfte */
export const BATCH_PRICE_FACTOR = 0.5;
const INLINE_LIMIT = 19_000_000;

export type BatchState = 'pending' | 'running' | 'succeeded' | 'failed';

export interface BatchItem {
  /** null: diese Anfrage hat kein Bild geliefert */
  images: RenderImageResult[] | null;
  costUsd: number;
}

/** Stapel anlegen; liefert den Namen (`batches/…`) zum Abfragen */
export async function submitBatch(opts: RenderModelOptions, inputs: RenderModelInput[], displayName: string): Promise<string> {
  const requests = inputs.map((input, i) => ({ request: geminiRequest(opts, input), metadata: { key: String(i) } }));
  const body = JSON.stringify({ batch: { display_name: displayName.slice(0, 120), input_config: { requests: { requests } } } });
  if (body.length > INLINE_LIMIT) throw new HttpError(413, 'Too many images for one batch. Choose fewer steps.');
  const res = await fetch(`${BASE}/models/${encodeURIComponent(opts.model)}:batchGenerateContent`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-goog-api-key': opts.apiKey },
    body,
    signal: AbortSignal.timeout(120_000),
  }).catch((e) => {
    console.warn('[render] Stapel nicht erreichbar:', (e as Error).name);
    throw new HttpError(502, 'Failed to start the batch.');
  });
  if (!res.ok) {
    console.warn(`[render] Stapel HTTP ${res.status}: ${(await res.text().catch(() => '')).replace(/\s+/g, ' ').slice(0, 900)}`);
    throw new HttpError(502, 'Failed to start the batch.');
  }
  const json = (await res.json()) as { name?: string; metadata?: { name?: string } };
  const name = json.name ?? json.metadata?.name;
  if (!name || !/^batches\//.test(name)) throw new HttpError(502, 'Failed to start the batch.');
  return name;
}

/** Zustand aus beliebiger Verschachtelung (Operation mit metadata oder der Stapel selbst); JOB_STATE_* und BATCH_STATE_* */
export function batchState(json: unknown): BatchState {
  const found: string[] = [];
  const walk = (o: unknown, depth: number) => {
    if (!o || typeof o !== 'object' || depth > 4) return;
    for (const [k, v] of Object.entries(o as Record<string, unknown>)) {
      if (k === 'state' && typeof v === 'string') found.push(v);
      else if (typeof v === 'object' && k !== 'inlinedResponses' && k !== 'inlined_responses') walk(v, depth + 1);
    }
  };
  walk(json, 0);
  const s = found.find((x) => /_STATE_/.test(x)) ?? '';
  if (/SUCCEEDED/.test(s)) return 'succeeded';
  if (/FAILED|CANCELLED|EXPIRED/.test(s)) return 'failed';
  if (/RUNNING/.test(s)) return 'running';
  if ((json as { done?: boolean }).done && (json as { error?: unknown }).error) return 'failed';
  return 'pending';
}

/** Ergebnisliste aus dem fertigen Stapel (inlinedResponses, ggf. doppelt verschachtelt, camelCase oder snake_case) */
export function batchResponses(json: unknown): { key: string | null; response: unknown; error?: unknown }[] {
  let list: unknown = null;
  const walk = (o: unknown, depth: number) => {
    if (list || !o || typeof o !== 'object' || depth > 6) return;
    for (const [k, v] of Object.entries(o as Record<string, unknown>)) {
      if (k === 'inlinedResponses' || k === 'inlined_responses') {
        if (Array.isArray(v)) {
          list = v;
          return;
        }
        walk(v, depth + 1);
      } else if (typeof v === 'object') walk(v, depth + 1);
      if (list) return;
    }
  };
  walk(json, 0);
  if (!Array.isArray(list)) return [];
  return (list as Record<string, unknown>[]).map((x) => ({
    key: ((x.metadata as { key?: string } | undefined)?.key ?? null) as string | null,
    response: x.response,
    error: x.error,
  }));
}

/** Stapel abfragen; fertig → Bilder je Anfrage in Eingabereihenfolge */
export async function pollBatch(
  opts: RenderModelOptions,
  name: string,
  meta: { count: number; imageSize?: string; inputImages: number },
): Promise<{ state: BatchState; items?: BatchItem[] }> {
  const res = await fetch(`${BASE}/${name}`, { headers: { 'x-goog-api-key': opts.apiKey }, signal: AbortSignal.timeout(120_000) });
  if (!res.ok) {
    console.warn(`[render] Stapel ${name} HTTP ${res.status}`);
    return { state: res.status === 404 ? 'failed' : 'pending' };
  }
  const json = await res.json();
  const state = batchState(json);
  if (state !== 'succeeded') return { state };
  const items: BatchItem[] = Array.from({ length: meta.count }, () => ({ images: null, costUsd: 0 }));
  batchResponses(json).forEach((r, i) => {
    const k = r.key !== null && /^\d+$/.test(r.key) ? Number(r.key) : i;
    if (k >= meta.count || !r.response) return;
    const got = readGeminiResponse(opts.model, r.response, meta, BATCH_PRICE_FACTOR);
    items[k] = { images: got.images.length ? got.images : null, costUsd: got.costUsd };
  });
  return { state, items };
}
