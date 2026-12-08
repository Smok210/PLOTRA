/**
 * Sandbox für Agent-Skripte (Dok. 88 §5): QuickJS als WebAssembly, eine frische Instanz je Lauf.
 *
 * - Kein Zugriff auf Node (process, require, fetch, Dateien, Zeitgeber, Importe): die VM kennt nur die Standardbibliothek
 *   von JavaScript und die eine Host-Funktion `__host(name, json)`, die das Vorspiel (prelude.ts) zu `scene`, `build` …
 *   verpackt.
 * - Host-Aufrufe sind „asyncified“: das Skript ruft synchron, der Host darf asynchron arbeiten (Engine, Generator).
 * - Grenzen: Speicher, Stack, Rechenzeit in der VM (Zeit in Host-Aufrufen zählt nicht), Gesamtzeit, Zahl der Aufrufe,
 *   Länge der Ausgabe. `Math.random` hat einen festen Startwert, `Date.now`/`new Date()` liefern einen festen Zeitpunkt –
 *   gleiches Skript, gleiches Ergebnis.
 */
import { newQuickJSAsyncWASMModule, type QuickJSAsyncContext, type QuickJSHandle } from 'quickjs-emscripten';
import { PRELUDE } from './prelude.js';

export interface SandboxLimits {
  /** Bytes */
  memory: number;
  /** ms reine Rechenzeit in der VM */
  cpuMs: number;
  /** ms gesamt, inkl. Host-Aufrufe */
  wallMs: number;
  /** Host-Aufrufe insgesamt */
  maxCalls: number;
  /** Zeichen Quelltext */
  maxSource: number;
}

export const DEFAULT_LIMITS: SandboxLimits = { memory: 64 * 1024 * 1024, cpuMs: 2000, wallMs: 180_000, maxCalls: 2000, maxSource: 20_000 };

export type HostFn = (name: string, args: unknown[]) => Promise<unknown>;

export interface SandboxResult {
  ok: boolean;
  /** Rückgabewert des Skripts (letzter Ausdruck oder `return` auf oberster Ebene ist nicht erlaubt → letzter Ausdruck) */
  value?: unknown;
  /** Fehlermeldung für das Modell, mit Zeile wenn bekannt */
  error?: string;
  calls: number;
  cpuMs: number;
  wallMs: number;
}

export class SandboxLimitError extends Error {}

/** Führt `source` aus. `host` bekommt jeden API-Aufruf des Vorspiels (Name + Argumente als JSON-Werte). */
export async function runInSandbox(source: string, host: HostFn, limits: Partial<SandboxLimits> = {}, seed = 1): Promise<SandboxResult> {
  const L = { ...DEFAULT_LIMITS, ...limits };
  const t0 = Date.now();
  if (source.length > L.maxSource) return { ok: false, error: `The script is too long (${source.length} characters, at most ${L.maxSource}). Split the work or use loops.`, calls: 0, cpuMs: 0, wallMs: 0 };

  const mod = await newQuickJSAsyncWASMModule();
  const rt = mod.newRuntime();
  rt.setMemoryLimit(L.memory);
  rt.setMaxStackSize(512 * 1024);
  let hostMs = 0;
  let calls = 0;
  let limitHit: string | null = null;
  rt.setInterruptHandler(() => {
    const now = Date.now();
    if (now - t0 - hostMs > L.cpuMs) {
      limitHit ??= `The script ran longer than ${L.cpuMs / 1000} s of computing time (endless loop?).`;
      return true;
    }
    if (now - t0 > L.wallMs) {
      limitHit ??= `The script took longer than ${Math.round(L.wallMs / 1000)} s in total.`;
      return true;
    }
    return false;
  });
  const vm: QuickJSAsyncContext = rt.newContext();
  try {
    const hostFn = vm.newAsyncifiedFunction('__host', async (nameH: QuickJSHandle, argsH: QuickJSHandle) => {
      const name = vm.getString(nameH);
      const argsJson = vm.getString(argsH);
      if (++calls > L.maxCalls) {
        limitHit ??= `More than ${L.maxCalls} API calls.`;
        return vm.newString(JSON.stringify({ __error: limitHit, __fatal: true }));
      }
      const h0 = Date.now();
      try {
        const out = await host(name, JSON.parse(argsJson) as unknown[]);
        return vm.newString(JSON.stringify({ v: out === undefined ? null : out }));
      } catch (err) {
        const fatal = err instanceof SandboxLimitError;
        if (fatal) limitHit ??= (err as Error).message;
        return vm.newString(JSON.stringify({ __error: err instanceof Error ? err.message : String(err), ...(fatal ? { __fatal: true } : {}) }));
      } finally {
        hostMs += Date.now() - h0;
      }
    });
    vm.setProp(vm.global, '__host', hostFn);
    hostFn.dispose();

    const pre = vm.evalCode(PRELUDE.replace('__SEED__', String(seed >>> 0 || 1)), 'prelude.js');
    if (pre.error) {
      const e = vm.dump(pre.error);
      pre.error.dispose();
      throw new Error(`prelude failed: ${JSON.stringify(e)}`);
    }
    pre.value.dispose();

    // eigener Funktionsrahmen: `return` auf oberster Ebene erlaubt, `var` bleibt lokal; Zeilen um 1 versetzt
    const wrapped = `(function(){"use strict";\n${source}\n})()`;
    const res = await vm.evalCodeAsync(wrapped, 'script.js');
    const wallMs = Date.now() - t0;
    const cpuMs = Math.max(0, wallMs - hostMs);
    if (res.error) {
      const e = vm.dump(res.error) as { name?: string; message?: string; stack?: string } | string;
      res.error.dispose();
      return { ok: false, error: limitHit ?? formatError(e), calls, cpuMs, wallMs };
    }
    const value = vm.dump(res.value);
    res.value.dispose();
    if (limitHit) return { ok: false, error: limitHit, calls, cpuMs, wallMs };
    return { ok: true, value: jsonSafe(value), calls, cpuMs, wallMs };
  } catch (err) {
    const wallMs = Date.now() - t0;
    return { ok: false, error: limitHit ?? (err instanceof Error && /out of memory|memory/i.test(err.message) ? 'The script used too much memory.' : `The script failed: ${err instanceof Error ? err.message : String(err)}`), calls, cpuMs: wallMs - hostMs, wallMs };
  } finally {
    try {
      vm.dispose();
    } catch {
      /* Handles noch offen – Modul wird mit dem Lauf verworfen */
    }
    try {
      rt.dispose();
    } catch {
      /* siehe oben */
    }
  }
}

function formatError(e: { name?: string; message?: string; stack?: string } | string): string {
  if (typeof e === 'string') return e;
  const msg = `${e.name && e.name !== 'Error' && e.name !== 'PlotraError' ? `${e.name}: ` : ''}${e.message ?? 'error'}`;
  // QuickJS-Stack: "    at <anonymous> (script.js:12)" – Zeile 1 ist der Funktionsrahmen
  const m = /script\.js:(\d+)(?::(\d+))?/.exec(e.stack ?? '');
  if (m) return `${msg} (line ${Number(m[1]) - 1})`;
  if (/InternalError: out of memory/i.test(msg)) return 'The script used too much memory.';
  return msg;
}

/** nur JSON-taugliche Werte zurück an das Modell, gekürzt */
function jsonSafe(v: unknown): unknown {
  try {
    const s = JSON.stringify(v);
    if (s === undefined) return null;
    return s.length > 4000 ? `${s.slice(0, 4000)}…` : JSON.parse(s);
  } catch {
    return null;
  }
}
