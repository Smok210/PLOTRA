/**
 * RFC 014 U4 (Referenzmodus, WP-E9): lazy loading of the internal reference library in a worker (or on the main
 * thread for the inline runner). The file is copied only over the internal channel (`copy-data.mjs --internal`,
 * the dev/build data copy of this test build); without it – or outside a browser (node tests: no fetch of file URLs) – the
 * reference mode yields no candidates and the results equal those with the option off.
 *
 * Determinism: every thread loads the same file once; the derive memo key contains the library version
 * (gen/reference referenceMemoTag), so a library loaded later never meets a cached result computed without it.
 *
 * Fixer 1: three outcomes. 'loaded'; 'absent' (no file in this build: file: URL or HTTP 404 – permanent, identical in
 * every thread); 'failed' (network/decode error – NOT cached: the next job retries, and the job reports a German
 * INTERNAL rejection, so a result whose workers ran with and without the library is never silent).
 */
import { decodeReferenceLibrary, referenceLibrary, setReferenceLibrary } from '@/gen/reference';

export type ReferenceLoadState = 'idle' | 'loaded' | 'absent' | 'failed';

let loading: Promise<boolean> | null = null;
let state: ReferenceLoadState = 'idle';

/** State of the last load attempt in this thread. */
export function referenceLoadState(): ReferenceLoadState {
  return referenceLibrary() ? 'loaded' : state;
}

/** German note of a failed load (job rejection); null unless the last attempt failed. */
export const REFERENCE_LOAD_FAILED_DE = 'Referenzbibliothek nicht geladen – Ergebnis ohne Vorbilder (Ladefehler in einem Worker; erneut generieren)';

/** Loads the library once per thread; resolves to true when it is available. Never throws. */
export function ensureReferenceLibrary(fetchImpl: typeof fetch = fetch, url?: URL): Promise<boolean> {
  if (referenceLibrary()) return Promise.resolve(true);
  loading ??= (async () => {
    try {
      const u = url ?? new URL('../data/internal/reference-library.json', import.meta.url);
      if (u.protocol === 'file:') {
        state = 'absent';
        return false;
      }
      const res = await fetchImpl(u);
      if (!res.ok) {
        state = res.status === 404 ? 'absent' : 'failed';
        if (state === 'failed') loading = null;
        return false;
      }
      setReferenceLibrary(decodeReferenceLibrary(await res.json()));
      state = 'loaded';
      return true;
    } catch {
      // transient failure: do not cache it – a later generate retries
      state = 'failed';
      loading = null;
      return false;
    }
  })();
  return loading;
}

/** Test hook: forget the load state (the library itself is reset with setReferenceLibrary(null)). */
export function resetReferenceLoad(): void {
  loading = null;
  state = 'idle';
}
