/**
 * Comlink-Endpunkte für Node `worker_threads` (Server-Betrieb). Bildet die Browser-Ereignisse nach, die
 * orchestratorCore/pool erwarten: 'message' → {data}, 'error'/'messageerror' → {type, message}; ein Worker, der mit
 * Code ≠ 0 endet, meldet 'error' (sonst blieben offene Aufrufe hängen).
 */
import type { MessagePort, Worker as NodeWorker } from 'node:worker_threads';

type Listener = (ev: { data?: unknown; type?: string; message?: string }) => void;
type Port = Pick<MessagePort, 'postMessage' | 'on' | 'off'>;

interface Endpoint {
  postMessage(message: unknown, transfer?: readonly unknown[]): void;
  addEventListener(type: string, listener: Listener): void;
  removeEventListener(type: string, listener: Listener): void;
  start?(): void;
}

function portEndpoint(port: Port): Endpoint {
  const handlers = new Map<Listener, { type: string; fn: (...a: unknown[]) => void }[]>();
  return {
    postMessage(message, transfer) {
      (port.postMessage as (m: unknown, t?: readonly unknown[]) => void)(message, transfer as never);
    },
    addEventListener(type, listener) {
      let fn: ((...a: unknown[]) => void) | null = null;
      if (type === 'message') fn = (data) => listener({ data });
      else if (type === 'messageerror') fn = (err) => listener({ type: 'messageerror', message: String(err) });
      if (!fn) return;
      port.on(type as 'message', fn);
      handlers.set(listener, [...(handlers.get(listener) ?? []), { type, fn }]);
    },
    removeEventListener(type, listener) {
      for (const h of handlers.get(listener) ?? []) if (h.type === type) port.off(type as 'message', h.fn);
      handlers.set(listener, (handlers.get(listener) ?? []).filter((h) => h.type !== type));
    },
  };
}

/** Endpunkt im Worker-Thread (parentPort). */
export function parentEndpoint(port: MessagePort): Endpoint {
  return portEndpoint(port);
}

/** Endpunkt im Hauptthread für einen Worker; `terminate` beendet den Thread. */
export function workerEndpoint(w: NodeWorker): Endpoint & { terminate(): void } {
  const base = portEndpoint(w as unknown as Port);
  const errorListeners = new Set<Listener>();
  let exited = false;
  w.on('error', (err: Error) => {
    for (const l of errorListeners) l({ type: 'error', message: err?.message ?? String(err) });
  });
  w.on('exit', (code: number) => {
    if (exited) return;
    exited = true;
    if (code !== 0) for (const l of errorListeners) l({ type: 'error', message: `Rechenprozess beendet (Code ${code})` });
  });
  return {
    ...base,
    addEventListener(type, listener) {
      if (type === 'error') errorListeners.add(listener);
      else base.addEventListener(type, listener);
    },
    removeEventListener(type, listener) {
      if (type === 'error') errorListeners.delete(listener);
      else base.removeEventListener(type, listener);
    },
    terminate() {
      exited = true;
      void w.terminate();
    },
  };
}
