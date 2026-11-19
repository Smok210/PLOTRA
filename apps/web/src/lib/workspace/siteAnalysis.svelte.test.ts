// Standortanalyse im Browser: Variante (?scenario=) bestimmt das Grundstück der Luftlinien – wie im Standort-Plan.
// Kein Netz: http und Socket sind ersetzt.
import { afterEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn(), handlers: new Map<string, (p: unknown) => void>() }));

vi.mock('../api/http', () => ({ TIMEOUT: { default: 10_000, long: 60_000 }, http: { get: h.get, post: h.post } }));
vi.mock('../socket', () => ({
  on: (ev: string, fn: (p: unknown) => void) => {
    h.handlers.set(ev, fn);
    return () => h.handlers.delete(ev);
  }
}));

import { siteAnalysis } from './siteAnalysis.svelte';

const analysis = (tag: string) => ({ revision: 1, at: [13.7, 51.0], computedAt: tag, failed: [], sources: [] });
const flush = () => new Promise((r) => setTimeout(r, 0));

afterEach(() => {
  siteAnalysis.close();
  h.get.mockReset();
  h.post.mockReset();
});

describe('siteAnalysis: Variante', () => {
  it('sendet ?scenario= und lädt beim Variantenwechsel neu', async () => {
    h.get.mockImplementation(async (url: string) => ({ status: 'ready', analysis: analysis(url) }));
    siteAnalysis.open('p1', 'ev-a');
    await flush();
    expect(h.get).toHaveBeenLastCalledWith('/site-analysis/p1?scenario=ev-a', expect.anything());
    expect(siteAnalysis.analysis?.computedAt).toBe('/site-analysis/p1?scenario=ev-a');

    // gleiche Variante: kein neuer Abruf
    siteAnalysis.open('p1', 'ev-a');
    expect(h.get).toHaveBeenCalledTimes(1);

    siteAnalysis.open('p1', 'ev-b');
    // alte Luftlinien sofort weg, nicht als die der neuen Variante gezeigt
    expect(siteAnalysis.analysis).toBeNull();
    await flush();
    expect(h.get).toHaveBeenLastCalledWith('/site-analysis/p1?scenario=ev-b', expect.anything());
    expect(siteAnalysis.analysis?.computedAt).toBe('/site-analysis/p1?scenario=ev-b');

    // Socket-Ereignis lädt für die offene Variante
    h.handlers.get('siteAnalysisUpdated')?.('p1');
    await flush();
    expect(h.get).toHaveBeenLastCalledWith('/site-analysis/p1?scenario=ev-b', expect.anything());
  });

  it('ohne Variante keine Abfrage-Angabe; „Neu laden“ nimmt die Variante mit', async () => {
    h.get.mockResolvedValue({ status: 'ready', analysis: analysis('x') });
    h.post.mockResolvedValue({ status: 'running' });
    siteAnalysis.open('p2');
    await flush();
    expect(h.get).toHaveBeenLastCalledWith('/site-analysis/p2', expect.anything());
    siteAnalysis.open('p2', 'ev 1');
    await flush();
    await siteAnalysis.refresh();
    expect(h.post).toHaveBeenLastCalledWith('/site-analysis/p2/refresh?scenario=ev%201', {});
  });

  it('verwirft eine verspätete Antwort der vorigen Variante', async () => {
    let release!: (v: unknown) => void;
    h.get.mockImplementationOnce(() => new Promise((r) => (release = r)));
    h.get.mockResolvedValueOnce({ status: 'ready', analysis: analysis('b') });
    siteAnalysis.open('p3', 'ev-a');
    siteAnalysis.open('p3', 'ev-b');
    await flush();
    release({ status: 'ready', analysis: analysis('a') });
    await flush();
    expect(siteAnalysis.analysis?.computedAt).toBe('b');
    expect(siteAnalysis.scenarioId).toBe('ev-b');
  });
});
