import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { IsoSnapshot } from './isoSnapshot';

describe('IsoSnapshot', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  const make = (over: { ready?: () => boolean; capture?: () => string | null } = {}) => {
    const uploads: string[] = [];
    let n = 0;
    const s = new IsoSnapshot({
      capture: over.capture ?? (() => `img-${++n}`),
      upload: async (img) => void uploads.push(img),
      ready: over.ready ?? (() => true),
      settleMs: 1000,
      minGapMs: 10_000,
      now: () => Date.now()
    });
    return { s, uploads };
  };

  it('nimmt erst nach der Ruhezeit auf; weitere Anforderungen verschieben die Aufnahme', async () => {
    const { s, uploads } = make();
    s.schedule();
    await vi.advanceTimersByTimeAsync(800);
    s.schedule();
    await vi.advanceTimersByTimeAsync(800);
    expect(uploads).toEqual([]);
    await vi.advanceTimersByTimeAsync(300);
    expect(uploads).toEqual(['img-1']);
  });

  it('drosselt auf den Mindestabstand', async () => {
    const { s, uploads } = make();
    s.schedule();
    await vi.advanceTimersByTimeAsync(1000);
    s.schedule();
    await vi.advanceTimersByTimeAsync(1000);
    expect(uploads).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(9000);
    expect(uploads).toEqual(['img-1', 'img-2']);
  });

  it('wartet, solange die Szene nicht bereit ist, und schickt ein unverändertes Bild nicht erneut', async () => {
    let ready = false;
    const { s, uploads } = make({ ready: () => ready, capture: () => 'same' });
    s.schedule();
    await vi.advanceTimersByTimeAsync(3000);
    expect(uploads).toEqual([]);
    ready = true;
    await vi.advanceTimersByTimeAsync(1000);
    expect(uploads).toEqual(['same']);
    await s.run();
    expect(uploads).toEqual(['same']);
  });

  it('ohne Gebäude (null) wird nichts geschickt', async () => {
    const { s, uploads } = make({ capture: () => null });
    await s.run();
    expect(uploads).toEqual([]);
  });
});
