/**
 * Verteilungsvergleiche für den Realismus-Benchmark (datensaetze-integration §1.4, AP-10). Nur Testcode.
 *
 * Die Referenz liegt nur als Quantile vor (`priors.json`: n, p10, p25, p50, p75, p90). Daraus wird eine
 * stückweise lineare Verteilungsfunktion gebaut (ANNAHME):
 *  - Knoten (p10, 0,10), (p25, 0,25), (p50, 0,50), (p75, 0,75), (p90, 0,90);
 *  - Ränder linear mit der Steigung des Nachbarsegments bis F = 0 bzw. F = 1:
 *    p0 = p10 − (p25 − p10) · 0,10/0,15 (nicht unter 0), p100 = p90 + (p90 − p75) · 0,10/0,15.
 * Mehrere Referenzen (z. B. je Zimmerzahl) werden als Mischung mit Gewichten zusammengefasst.
 *
 * Kennzahlen gegen die (Mischungs-)Referenz F_ref und die empirische Verteilung F_gen der Stichprobe:
 *  - D_KS = sup_x |F_gen(x) − F_ref(x)|: exakt, weil F_gen stückweise konstant und F_ref stückweise linear und
 *    monoton ist; das Supremum liegt an Stichprobenwerten oder Knoten (linke und rechte Grenzwerte).
 *  - W₁ = ∫ |F_gen(x) − F_ref(x)| dx (Wasserstein-1 in der Einheit der Messgröße, z. B. m²): exakt stückweise
 *    integriert.
 *  - Anteile unter p10 und über p90 der Referenz (erwartet je 10 % bei gleicher Verteilung).
 * Alle Funktionen sind rein und deterministisch.
 */

/** Quantile wie in priors.json. */
export interface Quantiles {
  n: number;
  p10: number;
  p25: number;
  p50: number;
  p75: number;
  p90: number;
}

/** Stückweise lineare Verteilungsfunktion: Knoten xs (nicht fallend) mit Werten ys von 0 bis 1. */
export interface PiecewiseCdf {
  xs: number[];
  ys: number[];
}

const LEVELS = [0.1, 0.25, 0.5, 0.75, 0.9] as const;

/** Quantile → stückweise lineare CDF mit linear verlängerten Rändern (ANNAHME, siehe Kopf). */
export function cdfFromQuantiles(q: Quantiles): PiecewiseCdf {
  const v = [q.p10, q.p25, q.p50, q.p75, q.p90];
  for (let i = 1; i < v.length; i++) if ((v[i] as number) < (v[i - 1] as number)) throw new Error(`Quantile nicht monoton: ${v.join(', ')}`);
  const p0 = Math.max(0, Math.min(q.p10, q.p10 - (q.p25 - q.p10) * (0.1 / 0.15)));
  const p100 = Math.max(q.p90, q.p90 + (q.p90 - q.p75) * (0.1 / 0.15));
  return { xs: [p0, ...v, p100], ys: [0, ...LEVELS, 1] };
}

/**
 * Referenz an der Mindestfläche abgeschnitten (Fixer-Runde 1, Review Phase B): Die multiplikativ DE-skalierte
 * Referenz hat Masse unter der harten Mindestfläche (BAD p25 3,3 m² < 3,8 m²), die kein zulässiger Grundriss erreichen
 * kann – D_KS hätte die Untergrenze F_ref(min). Die Masse unter `min` wird auf `min` gelegt (Sprung bei min):
 * F'(x) = 0 für x < min, F'(x) = F(x) für x ≥ min. Liegt min unter dem Träger, bleibt F unverändert.
 */
export function censorAt(c: PiecewiseCdf, min: number): PiecewiseCdf {
  if (!(min > (c.xs[0] as number))) return c;
  const m = c.xs.length - 1;
  if (min >= (c.xs[m] as number)) return { xs: [min, min], ys: [0, 1] };
  const xs: number[] = [min, min];
  const ys: number[] = [0, cdfRight(c, min)];
  for (let i = 0; i <= m; i++) {
    if ((c.xs[i] as number) <= min) continue;
    xs.push(c.xs[i] as number);
    ys.push(c.ys[i] as number);
  }
  return { xs, ys };
}

/** Quantile mit einem Faktor multipliziert (DE-Skalierung der Referenz, ANNAHME). */
export function scaleQuantiles(q: Quantiles, f: number): Quantiles {
  return { n: q.n, p10: q.p10 * f, p25: q.p25 * f, p50: q.p50 * f, p75: q.p75 * f, p90: q.p90 * f };
}

/** Rechtsstetiger Wert F(x). */
export function cdfRight(c: PiecewiseCdf, x: number): number {
  const { xs, ys } = c;
  const m = xs.length - 1;
  if (x < (xs[0] as number)) return 0;
  if (x >= (xs[m] as number)) return 1;
  let k = 0;
  while (k + 1 <= m && (xs[k + 1] as number) <= x) k++;
  if (k >= m) return 1;
  const x0 = xs[k] as number;
  const x1 = xs[k + 1] as number;
  const y0 = ys[k] as number;
  const y1 = ys[k + 1] as number;
  return y0 + ((y1 - y0) * (x - x0)) / (x1 - x0);
}

/** Linksseitiger Grenzwert F(x−). */
export function cdfLeft(c: PiecewiseCdf, x: number): number {
  const { xs, ys } = c;
  const m = xs.length - 1;
  if (x <= (xs[0] as number)) return 0;
  if (x > (xs[m] as number)) return 1;
  let k = 0;
  while ((xs[k] as number) < x) k++;
  const x0 = xs[k - 1] as number;
  const x1 = xs[k] as number;
  const y0 = ys[k - 1] as number;
  const y1 = ys[k] as number;
  return y0 + ((y1 - y0) * (x - x0)) / (x1 - x0);
}

/** Mischung von Verteilungsfunktionen mit Gewichten (werden auf Σ = 1 normiert). */
export interface MixtureCdf {
  parts: { cdf: PiecewiseCdf; w: number }[];
}

export function mixture(parts: readonly { cdf: PiecewiseCdf; w: number }[]): MixtureCdf {
  const s = parts.reduce((a, p) => a + p.w, 0);
  if (!(s > 0)) throw new Error('Mischung ohne Gewicht');
  return { parts: parts.filter((p) => p.w > 0).map((p) => ({ cdf: p.cdf, w: p.w / s })) };
}

const asMix = (r: PiecewiseCdf | MixtureCdf): MixtureCdf => ('parts' in r ? r : { parts: [{ cdf: r, w: 1 }] });
const mixRight = (m: MixtureCdf, x: number) => m.parts.reduce((a, p) => a + p.w * cdfRight(p.cdf, x), 0);
const mixLeft = (m: MixtureCdf, x: number) => m.parts.reduce((a, p) => a + p.w * cdfLeft(p.cdf, x), 0);

/** Empirische Verteilung: sortierte Stichprobe. */
function sorted(sample: readonly number[]): number[] {
  for (const x of sample) if (!Number.isFinite(x)) throw new Error(`Stichprobe enthält ${x}`);
  return [...sample].sort((a, b) => a - b);
}

/** Anzahl Werte ≤ x (rechtsstetig) bzw. < x (links) in einer sortierten Liste. */
function countLe(s: readonly number[], x: number): number {
  let lo = 0;
  let hi = s.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if ((s[mid] as number) <= x) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}
function countLt(s: readonly number[], x: number): number {
  let lo = 0;
  let hi = s.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if ((s[mid] as number) < x) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

function breakpoints(s: readonly number[], m: MixtureCdf): number[] {
  const pts = new Set<number>(s);
  for (const p of m.parts) for (const x of p.cdf.xs) pts.add(x);
  return [...pts].sort((a, b) => a - b);
}

/** Kolmogorow–Smirnow-Abstand sup |F_gen − F_ref| (exakt). null bei leerer Stichprobe. */
export function ksDistance(sample: readonly number[], ref: PiecewiseCdf | MixtureCdf): number | null {
  if (!sample.length) return null;
  const s = sorted(sample);
  const m = asMix(ref);
  const n = s.length;
  let d = 0;
  for (const x of breakpoints(s, m)) {
    d = Math.max(d, Math.abs(countLe(s, x) / n - mixRight(m, x)), Math.abs(countLt(s, x) / n - mixLeft(m, x)));
  }
  return d;
}

/** ∫_a^b |c − L(x)| dx für L linear von la (bei a) bis lb (bei b). */
function absLinearIntegral(a: number, b: number, c: number, la: number, lb: number): number {
  const len = b - a;
  if (len <= 0) return 0;
  const da = c - la;
  const db = c - lb;
  if (da * db >= 0) return (len * Math.abs(da + db)) / 2;
  const t = (da / (da - db)) * len; // Nullstelle von c − L
  return (t * Math.abs(da)) / 2 + ((len - t) * Math.abs(db)) / 2;
}

/** Wasserstein-1-Abstand ∫ |F_gen − F_ref| dx (exakt). null bei leerer Stichprobe. */
export function wasserstein1(sample: readonly number[], ref: PiecewiseCdf | MixtureCdf): number | null {
  if (!sample.length) return null;
  const s = sorted(sample);
  const m = asMix(ref);
  const n = s.length;
  const pts = breakpoints(s, m);
  let w = 0;
  for (let i = 0; i + 1 < pts.length; i++) {
    const a = pts[i] as number;
    const b = pts[i + 1] as number;
    w += absLinearIntegral(a, b, countLe(s, a) / n, mixRight(m, a), mixLeft(m, b));
  }
  return w;
}

/** Empirisches Quantil (lineare Interpolation, wie numpy „linear“). */
export function quantile(sample: readonly number[], p: number): number | null {
  if (!sample.length) return null;
  const s = sorted(sample);
  const h = (s.length - 1) * p;
  const lo = Math.floor(h);
  const hi = Math.ceil(h);
  return (s[lo] as number) + ((s[hi] as number) - (s[lo] as number)) * (h - lo);
}

/** Quantile p10 … p90 einer Stichprobe im Format von priors.json. */
export function sampleQuantiles(sample: readonly number[]): Quantiles | null {
  if (!sample.length) return null;
  const q = (p: number) => quantile(sample, p) as number;
  return { n: sample.length, p10: q(0.1), p25: q(0.25), p50: q(0.5), p75: q(0.75), p90: q(0.9) };
}

/** Anteile der Stichprobe unter p10 bzw. über p90 einer Referenz (Mischung: je Teil gewichtet, ANNAHME). */
export function outsideP10P90(
  parts: readonly { sample: readonly number[]; q: Pick<Quantiles, 'p10' | 'p90'> }[],
): { n: number; below: number; above: number; outside: number } | null {
  let n = 0;
  let below = 0;
  let above = 0;
  for (const p of parts) {
    for (const x of p.sample) {
      n++;
      if (x < p.q.p10) below++;
      else if (x > p.q.p90) above++;
    }
  }
  if (!n) return null;
  return { n, below: below / n, above: above / n, outside: (below + above) / n };
}
