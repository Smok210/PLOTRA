// REST-Client: Access-Token nur im Speicher, Refresh-Token als httpOnly-Cookie.
// 401 → genau EIN gemeinsamer Refresh (Warteschlange), danach einmaliger Retry (Interceptor).

import { t } from '../i18n/index.svelte';

export const API_BASE = (import.meta.env.VITE_API_URL as string | undefined) ?? '/api';

export class ApiError extends Error {
  status: number;
  name: string;
  body: Record<string, unknown>;
  constructor(status: number, name: string, message: string, body: Record<string, unknown> = {}) {
    super(message);
    this.status = status;
    this.name = name;
    this.body = body;
  }
}

/** Anwendungsspezifische HTTP-Status-Codes. */
export const Status = {
  AgreementMissing: 460,
  RequiresPlanUpgrade: 461,
  EmailNotConfirmed: 462,
  RequestAborted: 463,
  UpgradeEvaluationFailed: 464,
  OnboardingRequired: 465
} as const;

export const TIMEOUT = { default: 10_000, long: 60_000, render: 12 * 60_000 } as const;

let accessToken: string | null = null;
let refreshPromise: Promise<string | null> | null = null;
type Listener = (token: string | null) => void;
const tokenListeners = new Set<Listener>();
let onRefreshFailed: (() => void) | null = null;

export function getAccessToken() {
  return accessToken;
}
export function setAccessToken(t: string | null) {
  accessToken = t;
  tokenListeners.forEach((l) => l(t));
}
export function onTokenChange(l: Listener) {
  tokenListeners.add(l);
  return () => tokenListeners.delete(l);
}
export function setRefreshFailedHandler(fn: () => void) {
  onRefreshFailed = fn;
}

/** POST /auth/refresh – parallel aufrufende Requests teilen sich dasselbe Promise. */
export function refreshAccessToken(): Promise<string | null> {
  if (refreshPromise) return refreshPromise;
  refreshPromise = (async () => {
    try {
      const res = await fetch(`${API_BASE}/auth/refresh`, { method: 'POST', credentials: 'include', headers: { Accept: 'application/json' } });
      if (!res.ok) return null;
      const data = (await res.json().catch(() => ({}))) as { accessToken?: string };
      setAccessToken(data.accessToken ?? null);
      return data.accessToken ?? null;
    } catch {
      return null;
    } finally {
      // nächster 401 darf wieder refreshen
      setTimeout(() => (refreshPromise = null), 0);
    }
  })();
  return refreshPromise;
}

export interface RequestOptions {
  method?: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
  body?: unknown;
  query?: Record<string, string | number | boolean | undefined | null>;
  timeout?: number;
  signal?: AbortSignal;
  responseType?: 'json' | 'blob' | 'text';
  /** Kein Auth-Header/Retry (öffentliche Endpunkte). */
  anonymous?: boolean;
  headers?: Record<string, string>;
}

function buildUrl(path: string, query?: RequestOptions['query']) {
  const url = path.startsWith('http') ? path : `${API_BASE}${path}`;
  if (!query) return url;
  const qs = Object.entries(query)
    .filter(([, v]) => v !== undefined && v !== null)
    .map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(String(v))}`)
    .join('&');
  return qs ? `${url}?${qs}` : url;
}

async function parseError(res: Response): Promise<ApiError> {
  let body: Record<string, unknown> = {};
  try {
    body = await res.json();
  } catch {
    /* leerer Body */
  }
  return new ApiError(res.status, String(body.name ?? res.statusText ?? 'Error'), String(body.message ?? t('Request failed ({status})', { status: res.status })), body);
}

async function doFetch(path: string, opts: RequestOptions, token: string | null): Promise<Response> {
  const ctrl = new AbortController();
  const timeout = setTimeout(() => ctrl.abort(), opts.timeout ?? TIMEOUT.default);
  opts.signal?.addEventListener('abort', () => ctrl.abort());
  const headers: Record<string, string> = { Accept: 'application/json, text/plain, */*', ...opts.headers };
  let body: BodyInit | undefined;
  if (opts.body instanceof FormData) body = opts.body;
  else if (opts.body !== undefined) {
    headers['Content-Type'] = 'application/json';
    body = JSON.stringify(opts.body);
  }
  if (token && !opts.anonymous) headers.Authorization = `Bearer ${token}`;
  try {
    return await fetch(buildUrl(path, opts.query), { method: opts.method ?? 'GET', headers, body, credentials: 'include', signal: ctrl.signal });
  } catch (e) {
    if ((e as Error).name === 'AbortError') throw new ApiError(Status.RequestAborted, 'RequestAborted', t('The request was aborted or timed out.'));
    throw new ApiError(0, 'NetworkError', t('Network error. Please check your connection.'));
  } finally {
    clearTimeout(timeout);
  }
}

export async function request<T = unknown>(path: string, opts: RequestOptions = {}): Promise<T> {
  const sentToken = accessToken;
  let res = await doFetch(path, opts, sentToken);
  if (res.status === 401 && sentToken && !opts.anonymous && !path.endsWith('/auth/logout')) {
    const fresh = await refreshAccessToken();
    if (fresh) res = await doFetch(path, opts, fresh);
    else {
      onRefreshFailed?.();
    }
  }
  if (!res.ok) throw await parseError(res);
  if (opts.responseType === 'blob') return (await res.blob()) as T;
  if (opts.responseType === 'text') return (await res.text()) as T;
  if (res.status === 204) return undefined as T;
  const text = await res.text();
  if (!text) return undefined as T;
  try {
    return JSON.parse(text) as T;
  } catch {
    return text as T;
  }
}

export const http = {
  get: <T>(p: string, o: Omit<RequestOptions, 'method' | 'body'> = {}) => request<T>(p, { ...o, method: 'GET' }),
  post: <T>(p: string, body?: unknown, o: RequestOptions = {}) => request<T>(p, { ...o, method: 'POST', body }),
  put: <T>(p: string, body?: unknown, o: RequestOptions = {}) => request<T>(p, { ...o, method: 'PUT', body }),
  patch: <T>(p: string, body?: unknown, o: RequestOptions = {}) => request<T>(p, { ...o, method: 'PATCH', body }),
  del: <T>(p: string, body?: unknown, o: RequestOptions = {}) => request<T>(p, { ...o, method: 'DELETE', body })
};

/** SSE über fetch (POST) – Parser: Split an Leerzeile, `data:`-Zeilen → JSON. Bei 401 einmal Refresh + Retry. */
/** ohne Daten oder Herzschlag so lange (ms) gilt ein Stream als abgebrochen */
export const SSE_IDLE_MS = 60_000;

export async function streamSSE(
  path: string,
  body: unknown,
  onEvent: (ev: Record<string, unknown>) => void,
  signal?: AbortSignal
): Promise<void> {
  const send = (token: string | null) =>
    fetch(buildUrl(path), {
      method: 'POST',
      credentials: 'include',
      signal,
      headers: { 'Content-Type': 'application/json', Accept: 'text/event-stream', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
      body: JSON.stringify(body)
    });
  let res = await send(accessToken);
  if (res.status === 401) {
    const fresh = await refreshAccessToken();
    if (!fresh) {
      onRefreshFailed?.();
      throw new ApiError(401, 'Unauthorized', t('Session expired.'));
    }
    res = await send(fresh);
  }
  if (!res.ok) throw await parseError(res);
  if (!res.body) throw new ApiError(0, 'EmptyStream', t('The assistant sent no answer'));
  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  let received = false;
  for (;;) {
    // Wächter: der Server schickt alle 15 s einen Herzschlag – bleibt der Stream länger still, ist die Verbindung weg
    // (Server neu gestartet, Netz getrennt); sonst bliebe der Chat im Zustand „antwortet …“ hängen
    let idle: ReturnType<typeof setTimeout> | undefined;
    const silent = new Promise<never>((_, reject) => {
      idle = setTimeout(() => {
        void reader.cancel().catch(() => undefined);
        reject(new ApiError(0, 'StreamLost', t('The connection to the assistant was lost. Please send your message again.')));
      }, SSE_IDLE_MS);
    });
    let step: ReadableStreamReadResult<Uint8Array>;
    try {
      step = await Promise.race([reader.read(), silent]);
    } finally {
      clearTimeout(idle);
    }
    const { done, value } = step;
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    let idx: number;
    while ((idx = buffer.search(/\r?\n\r?\n/)) >= 0) {
      const chunk = buffer.slice(0, idx);
      buffer = buffer.slice(idx).replace(/^\r?\n\r?\n/, '');
      const data = chunk
        .split(/\r?\n/)
        .filter((l) => l.startsWith('data:'))
        .map((l) => l.slice(5).trimStart())
        .join('\n');
      if (!data) continue;
      try {
        received = true;
        onEvent(JSON.parse(data));
      } catch {
        /* ungültige Zeile ignorieren */
      }
    }
  }
  if (!received) throw new ApiError(0, 'EmptyStream', t('The assistant sent no answer'));
}
