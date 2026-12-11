import { describe, expect, it } from 'vitest';
import { callCostUsd } from '../src/lib/renderImage.js';

describe('Abrechnung nach echten API-Kosten (Nutzer 11.12.)', () => {
  it('Nano Banana 3: Eingabe 1,50 $, Denken 7,50 $, Bild 30 $ je 1 Mio. Tokens', () => {
    const usd = callCostUsd(
      'gemini-nano-banana-3',
      { promptTokenCount: 4000, candidatesTokenCount: 1680, thoughtsTokenCount: 2000, candidatesTokensDetails: [{ modality: 'IMAGE', tokenCount: 1680 }] },
      { images: 1, inputImages: 2 },
    );
    expect(usd).toBeCloseTo((4000 * 1.5 + 2000 * 7.5 + 1680 * 30) / 1e6, 6);
  });
  it('ohne Aufschlüsselung zählen alle Ausgabe-Tokens zum Bildpreis', () => {
    expect(callCostUsd('gemini-nano-banana-3', { promptTokenCount: 0, candidatesTokenCount: 1000 }, { images: 1, inputImages: 0 })).toBeCloseTo(0.03, 6);
  });
  it('ohne Zählung der Listenpreis je Bild: 2K 0,0504 $, Pro-Modell 0,134 $', () => {
    expect(callCostUsd('gemini-nano-banana-3', undefined, { images: 1, imageSize: '2K', inputImages: 1 })).toBeCloseTo(0.0504, 4);
    expect(callCostUsd('gemini-3-pro-image-preview', undefined, { images: 1, imageSize: '1K', inputImages: 1 })).toBeCloseTo(0.134, 3);
  });
});
