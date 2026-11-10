import { clamp01 } from './util';

/** Part weights of s_furn (rules.json scoring.terms s_furn, RFC 011 D3): beds, living/kitchen probes, bath width. */
export const FURN_WEIGHTS = { bed: 0.55, living: 0.35, bath: 0.1 } as const;

/**
 * Bath quality of one BAD (RFC 011, D3): clamp((w − minWidth)/(qualityMinWidth − minWidth)) with the clear inner
 * width w (m): 1,50 m ⇒ 0, 1,70 m (WBS quality target, no German norm) ⇒ 1. When the mode's minimum width already
 * reaches the quality width (BF 2,10 m) every legal bath scores 1.
 */
export function bathQuality(innerWidthM: number, minWidthM: number, qualityMinWidthM: number | null | undefined): number {
  if (typeof qualityMinWidthM !== 'number' || !(qualityMinWidthM > minWidthM)) return 1;
  return clamp01((innerWidthM - minWidthM) / (qualityMinWidthM - minWidthM));
}

/**
 * EV-07/EV-08 + D3: 0,55 · mean over bedrooms of min(nBedPositions, 3)/3 + 0,35 · pass share of kitchen run, dining
 * rect, sofa, TV wall, Diele free rect and the kitchen-zone checks (D4) + 0,10 · mean bath quality. Missing parts
 * (1Zi without bedroom, unit without bath or living probes) drop out and the remaining weights are renormalised.
 */
export function sFurn(bedPositions: readonly number[], livingPass: readonly boolean[], bathQualities: readonly number[] = []): number {
  const parts: { v: number; w: number }[] = [];
  if (bedPositions.length) parts.push({ v: bedPositions.reduce((a, n) => a + Math.min(3, Math.max(0, n)) / 3, 0) / bedPositions.length, w: FURN_WEIGHTS.bed });
  if (livingPass.length) parts.push({ v: livingPass.filter(Boolean).length / livingPass.length, w: FURN_WEIGHTS.living });
  if (bathQualities.length) parts.push({ v: bathQualities.reduce((a, q) => a + clamp01(q), 0) / bathQualities.length, w: FURN_WEIGHTS.bath });
  if (!parts.length) return 1;
  const W = parts.reduce((a, p) => a + p.w, 0);
  return clamp01(parts.reduce((a, p) => a + p.v * p.w, 0) / W);
}
