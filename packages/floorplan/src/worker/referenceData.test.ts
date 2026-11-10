/** Fixer 1: a failed library load is not cached (retry), 404/file: is a permanent 'absent'. */
import { afterEach, describe, expect, it } from 'vitest';
import { ensureReferenceLibrary, referenceLoadState, resetReferenceLoad } from './referenceData';

const URL_ = new URL('https://example.test/reference-library.json');

describe('ensureReferenceLibrary (Fixer 1)', () => {
  afterEach(() => resetReferenceLoad());

  it('a transient failure is reported as failed and retried by the next call', async () => {
    let calls = 0;
    const failing = (async () => {
      calls++;
      throw new Error('net');
    }) as unknown as typeof fetch;
    expect(await ensureReferenceLibrary(failing, URL_)).toBe(false);
    expect(referenceLoadState()).toBe('failed');
    expect(await ensureReferenceLibrary(failing, URL_)).toBe(false);
    expect(calls).toBe(2);
    const http500 = (async () => ({ ok: false, status: 500 })) as unknown as typeof fetch;
    expect(await ensureReferenceLibrary(http500, URL_)).toBe(false);
    expect(referenceLoadState()).toBe('failed');
  });

  it('a missing file (404 or file: URL) is a permanent, silent absence', async () => {
    let calls = 0;
    const missing = (async () => {
      calls++;
      return { ok: false, status: 404 };
    }) as unknown as typeof fetch;
    expect(await ensureReferenceLibrary(missing, URL_)).toBe(false);
    expect(await ensureReferenceLibrary(missing, URL_)).toBe(false);
    expect(calls).toBe(1);
    expect(referenceLoadState()).toBe('absent');
    resetReferenceLoad();
    expect(await ensureReferenceLibrary(missing, new URL('file:///x.json'))).toBe(false);
    expect(referenceLoadState()).toBe('absent');
  });
});
