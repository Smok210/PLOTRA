import polygonClipping, { type MultiPolygon, type Polygon } from 'polygon-clipping';

/**
 * Tiefgarage als Gassennetz (Konzept 114, Nutzer 10.12.2026): erst Platzraster, Gassen und Kerne gemeinsam, danach die Rampe.
 *
 * Stufe 1 (dieses Modul): je Winkel (Kanten von Grundstück und Häusern) und Lage des Rasters quer zu den Gassen
 * (aus Grenze und Kernkanten) ein Muster aus Buchten – Reihe · Gasse · Reihe, Rücken an Rücken –, die Gassen an Kernen und an der
 * Grenze in gerade Stücke geteilt, verbunden durch Quergassen (rechtwinklig zu den Gassen) zu einem Netz. Keine Rampe, keine
 * Nebenräume, keine Reparaturen: Plätze, die das Netz nicht erreicht, entfallen; gewählt wird die Variante mit der besten Wertung.
 */

export interface NetV {
  x: number;
  y: number;
}

export interface NetProps {
  /** Platzbreite (m) */
  spotWidth?: number;
  /** Platztiefe (m) */
  spotDepth?: number;
  /** Gassenbreite (m) */
  aisleWidth?: number;
  /** Abstand der Gassen und Plätze zu Kernen (m) */
  coreGap?: number;
  /** Endplatz an der Wand am Gassenende (m, Dok. 116): ersetzt die 25 cm Luft; ohne Angabe Platzbreite + 0,25 m */
  endWidth?: number;
  /** Sackgasse höchstens (m) hinter der letzten Einmündung */
  deadEndMax?: number;
  /** Rampe: Länge (m, ein Geschoss) und Breite (m) */
  rampLength?: number;
  rampWidth?: number;
}

/** Umfeld: Straßenkanten (Rampe an ihnen) und Häuser (Rampe ganz daneben oder ganz darunter) */
export interface NetSite {
  streets?: [NetV, NetV][];
  buildings?: NetV[][];
}

export interface NetLayout {
  /** Winkel der Gassen (Grad, Welt) */
  angle: number;
  spots: NetV[][];
  /** Gassenstücke längs (Rechtecke, Welt) */
  aisles: NetV[][];
  /** Quergassen (Rechtecke, Welt) */
  cross: NetV[][];
  score: number;
  /** Plätze, die ohne Anschluss ans Netz entfielen */
  dropped: number;
  /** Rampe (Rechteck, Welt): [Portal links, Portal rechts, Mündung rechts, Mündung links]; null = keine Lage an einer Straße */
  ramp: NetV[] | null;
  /** Plätze, die der Rampe wichen */
  rampCost: number;
  /** Garagenumriss: Hülle aus Plätzen, Gassen, Quergassen und Rampe (Welt) */
  outline: NetV[];
  /** intern: Umriss erst für das gewählte Muster */
  outlineOf?: () => NetV[];
}

const rot = (p: NetV, deg: number): NetV => {
  const r = (deg * Math.PI) / 180, c = Math.cos(r), s = Math.sin(r);
  return { x: p.x * c - p.y * s, y: p.x * s + p.y * c };
};

const inPoly = (p: NetV, poly: NetV[]): boolean => {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const a = poly[i]!, b = poly[j]!;
    if (a.y > p.y !== b.y > p.y && p.x < ((b.x - a.x) * (p.y - a.y)) / (b.y - a.y) + a.x) inside = !inside;
  }
  return inside;
};

const segX = (a: NetV, b: NetV, c: NetV, d: NetV): boolean => {
  const o = (p: NetV, q: NetV, r: NetV) => (q.x - p.x) * (r.y - p.y) - (q.y - p.y) * (r.x - p.x);
  const d1 = o(c, d, a), d2 = o(c, d, b), d3 = o(a, b, c), d4 = o(a, b, d);
  return d1 * d2 < -1e-12 && d3 * d4 < -1e-12;
};

/** achsparalleles Rechteck (lokal) */
interface R { x0: number; x1: number; y0: number; y1: number; /** Stellplatz: Vorderkante (zur Gasse) oben (1) oder unten (0) */ f?: 0 | 1; /** Stellplatz quer: Vorderkante links (l) oder rechts (r) */ fs?: 'l' | 'r' }
const corners = (r: R): NetV[] => [{ x: r.x0, y: r.y0 }, { x: r.x1, y: r.y0 }, { x: r.x1, y: r.y1 }, { x: r.x0, y: r.y1 }];

const rectInside = (r: R, poly: NetV[]): boolean => {
  const c = corners(r);
  if (!c.every((p) => inPoly(p, poly))) return false;
  for (const v of poly) if (v.x > r.x0 + 1e-6 && v.x < r.x1 - 1e-6 && v.y > r.y0 + 1e-6 && v.y < r.y1 - 1e-6) return false;
  for (let i = 0; i < poly.length; i++) for (let k = 0; k < 4; k++) if (segX(poly[i]!, poly[(i + 1) % poly.length]!, c[k]!, c[(k + 1) % 4]!)) return false;
  return true;
};

const rectHits = (r: R, poly: NetV[]): boolean => {
  const c = corners(r);
  if (c.some((p) => inPoly(p, poly))) return true;
  if (poly.some((v) => v.x > r.x0 && v.x < r.x1 && v.y > r.y0 && v.y < r.y1)) return true;
  for (let i = 0; i < poly.length; i++) for (let k = 0; k < 4; k++) if (segX(poly[i]!, poly[(i + 1) % poly.length]!, c[k]!, c[(k + 1) % 4]!)) return true;
  return false;
};

const grow = (poly: NetV[], g: number): R => {
  const xs = poly.map((p) => p.x), ys = poly.map((p) => p.y);
  return { x0: Math.min(...xs) - g, x1: Math.max(...xs) + g, y0: Math.min(...ys) - g, y1: Math.max(...ys) + g };
};

/** Winkel (Grad, 0…180) der Kanten ab `minLen`, gleiche Richtung (± 2°, auch um 90° gedreht) einmal */
export function netAngles(polys: NetV[][], minLen = 8): number[] {
  const out: { a: number; w: number }[] = [];
  for (const p of polys)
    for (let i = 0; i < p.length; i++) {
      const a = p[i]!, b = p[(i + 1) % p.length]!;
      const L = Math.hypot(b.x - a.x, b.y - a.y);
      if (L < minLen) continue;
      const deg = ((Math.atan2(b.y - a.y, b.x - a.x) * 180) / Math.PI + 360) % 180;
      const hit = out.find((o) => { const d = Math.abs(((deg - o.a) % 90 + 90) % 90); return d < 2 || d > 88; });
      if (hit) hit.w += L;
      else out.push({ a: deg, w: L });
    }
  return out.sort((x, y) => y.w - x.w).map((o) => o.a);
}

/** Lage quer: Takt ab phi oder einzelne Gassenunterkanten */
/** einzeln gelegte Bucht: Gassenunterkante, Platzreihe unten/oben */
interface Bay { y0: number; lo: boolean; hi: boolean }
type Lage = number | Bay[];

interface Seg { bay: number; x0: number; x1: number; y0: number; y1: number; lo?: boolean; hi?: boolean }


type Iv = [number, number];
/** x-Abschnitte, in denen ein Streifen [y0, y1] ganz im Vieleck liegt (Schnitt der Abschnitte an den Rändern und an allen Ecken dazwischen) */
function zoneIv(poly: NetV[], y0: number, y1: number): Iv[] {
  const lines = [y0 + 1e-7, y1 - 1e-7];
  for (const v of poly) if (v.y > y0 && v.y < y1) lines.push(v.y + 1e-7, v.y - 1e-7);
  let acc: Iv[] | null = null;
  for (const y of lines) {
    const xs: number[] = [];
    for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
      const a = poly[i]!, b = poly[j]!;
      if (a.y > y !== b.y > y) xs.push(a.x + ((y - a.y) * (b.x - a.x)) / (b.y - a.y));
    }
    xs.sort((p, q) => p - q);
    const iv: Iv[] = [];
    for (let k = 0; k + 1 < xs.length; k += 2) iv.push([xs[k]!, xs[k + 1]!]);
    acc = acc ? ivAnd(acc, iv) : iv;
    if (!acc.length) return [];
  }
  return acc ?? [];
}
const ivAnd = (A: Iv[], B: Iv[]): Iv[] => {
  const out: Iv[] = [];
  for (const [a0, a1] of A) for (const [b0, b1] of B) { const lo = Math.max(a0, b0), hi = Math.min(a1, b1); if (hi > lo + 1e-9) out.push([lo, hi]); }
  return out.sort((p, q) => p[0] - q[0]);
};
const ivMinus = (A: Iv[], blocks: Iv[]): Iv[] => {
  let cur = A;
  for (const [b0, b1] of blocks) {
    const nx: Iv[] = [];
    for (const [a0, a1] of cur) {
      if (b1 <= a0 || b0 >= a1) { nx.push([a0, a1]); continue; }
      if (b0 > a0) nx.push([a0, b0]);
      if (b1 < a1) nx.push([b1, a1]);
    }
    cur = nx;
  }
  return cur;
};
/** x-Ausdehnung des Vielecks im Streifen [y0, y1] (null = berührt ihn nicht) */
function polyBand(poly: NetV[], y0: number, y1: number): Iv | null {
  let lo = Infinity, hi = -Infinity;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const a = poly[i]!, b = poly[j]!;
    if (a.y > y0 && a.y < y1) { lo = Math.min(lo, a.x); hi = Math.max(hi, a.x); }
    for (const y of [y0, y1]) if ((a.y - y) * (b.y - y) < 0) { const x = a.x + ((y - a.y) * (b.x - a.x)) / (b.y - a.y); lo = Math.min(lo, x); hi = Math.max(hi, x); }
  }
  return lo <= hi ? [lo, hi] : null;
}
/** freie x-Abschnitte je Streifen, je Winkel zwischengespeichert (Umriss und Kerne gleich) */
const bandCache = new WeakMap<NetV[][], Map<string, Iv[]>>();


/** freie x-Abschnitte je Streifen [y0, y1] im Winkel `deg`: im Umriss `Z`, mit Abstand `g` zu den Kernen (zwischengespeichert) */
function makeBand(Z: NetV[], K0: NetV[][], deg: number, g: number): (y0: number, y1: number) => Iv[] {
  let cache = bandCache.get(K0);
  if (!cache) bandCache.set(K0, (cache = new Map()));
  const Zl = Z.map((p) => rot(p, -deg));
  const Kl = K0.map((k) => k.map((p) => rot(p, -deg)));
  const zKey = Z.reduce((t, p, i) => t + (i + 1) * (p.x * 1.618 + p.y * 2.718), 0).toFixed(3);
  return (y0, y1) => {
    const key = `${deg.toFixed(4)}|${y0.toFixed(3)}|${y1.toFixed(3)}|${zKey}`;
    let iv = cache!.get(key);
    if (!iv) {
      const bl = Kl.map((k) => polyBand(k, y0 - g, y1 + g)).filter((b): b is Iv => !!b).map(([p, q]) => [p - g, q + g] as Iv);
      iv = ivMinus(zoneIv(Zl, y0, y1), bl);
      cache!.set(key, iv);
    }
    return iv;
  };
}

/**
 * Buchten einzeln nach dem Kernraster (Nutzer 10.12.2026): statt eines festen Takts liegen die Buchten so, dass sie zusammen die meisten
 * Plätze tragen – zwischen zwei Buchten darf ein Streifen frei bleiben (dort stehen die Kerne). Buchten doppelt (Reihe · Gasse · Reihe,
 * 16,5 m) oder einseitig (Gasse · Reihe bzw. Reihe · Gasse, 11,5 m) für schmale Streifen. Dynamische Programmierung über die Lage
 * (0,5-m-Raster); eine einseitige Bucht zählt nur, wenn sie mehr als ONE_SIDED_MIN Plätze trägt.
 */
const ONE_SIDED_MIN = 3;
/** Abstand der Platzreihe zur Wand am Ende einer Gasse (m) */
const SIDE_GAP = 0.25;
/** Abstand der Plätze an Quergassen und Gassenköpfen von den Enden der Fahrflächenseite (m) */
const FILL_INSET = 0.1;
function bayPlan(Z: NetV[], K: NetV[][], deg: number, pr: Required<NetProps>, oneSided = true): Bay[] {
  const w = pr.spotWidth, d = pr.spotDepth, a = pr.aisleWidth, P = 2 * d + a, S = d + a;
  const band = makeBand(Z, K, deg, pr.coreGap);
  const ys = Z.map((p) => rot(p, -deg).y), ymin = Math.min(...ys), ymax = Math.max(...ys);
  const step = 0.5, n = Math.floor((ymax - ymin) / step) + 1;
  const cnt = (iv: Iv[], lo: number, hi: number) => ivAnd(iv, [[lo, hi]]).reduce((t, [p, q]) => t + Math.floor((q - p + 1e-9) / w), 0);
  /** Plätze einer Bucht mit Gassenunterkante y0 und den Reihen lo/hi */
  const val = (y0: number, lo: boolean, hi: boolean) => {
    let v = 0;
    const L = lo ? band(y0 - d, y0) : [], H = hi ? band(y0 + a, y0 + a + d) : [];
    for (const [p, q] of band(y0, y0 + a)) if (q - p >= 2 * w) v += (lo ? cnt(L, p, q) : 0) + (hi ? cnt(H, p, q) : 0);
    return v;
  };
  const kP = Math.round(P / step), kS = Math.round(S / step);
  // f[e]: beste Summe unterhalb von ymin + e·step
  const f: number[] = new Array(n + 1).fill(0);
  const how: (null | { k: number; bay: Bay })[] = new Array(n + 1).fill(null);
  for (let e = 1; e <= n; e++) {
    f[e] = f[e - 1]!;
    const y = (i: number) => ymin + i * step;
    const opts: { k: number; bay: Bay }[] = [];
    if (e >= kP) opts.push({ k: kP, bay: { y0: y(e - kP) + d, lo: true, hi: true } });
    if (oneSided && e >= kS) {
      opts.push({ k: kS, bay: { y0: y(e - kS) + d, lo: true, hi: false } });
      opts.push({ k: kS, bay: { y0: y(e - kS), lo: false, hi: true } });
    }
    for (const o of opts) {
      const v = val(o.bay.y0, o.bay.lo, o.bay.hi);
      if (!(o.bay.lo && o.bay.hi) && v <= ONE_SIDED_MIN) continue;
      if (f[e - o.k]! + v > f[e]!) { f[e] = f[e - o.k]! + v; how[e] = o; }
    }
  }
  const out: Bay[] = [];
  for (let e = n; e > 0; ) {
    const h = how[e];
    if (h && f[e] !== f[e - 1]) { out.push(h.bay); e -= h.k; } else e--;
  }
  return out.reverse();
}

/** ein Muster: Winkel `deg`, Buchtbeginn `phi` (lokal y) */
/** Querrampe (von der Straße quer zu den Gassen): Sperrfläche fürs Muster, die Rampe (Welt) und ihre Mündung (Welt) */
interface CrossRamp { obs: NetV[]; ramp: NetV[]; mouth: NetV; cost?: number }

function pattern(Z: NetV[], K0: NetV[][], deg: number, lage: Lage, pr: Required<NetProps>, site: NetSite, xr?: CrossRamp, weight?: (r: R) => number): NetLayout | null {
  const K = xr ? [...K0, xr.obs] : K0;
  const w = pr.spotWidth, d = pr.spotDepth, a = pr.aisleWidth, g = pr.coreGap;
  const Zl = Z.map((p) => rot(p, -deg));
  const Kl = K.map((k) => k.map((p) => rot(p, -deg)));
  const ys = Zl.map((p) => p.y);
  const ymin = Math.min(...ys), ymax = Math.max(...ys);
  const P = 2 * d + a;
  // freie Abschnitte eines Streifens: im Umriss, mit Abstand g zu Kernen und Rampe (exakt aus den Kanten, keine Abtastung)
  const band0 = makeBand(Z, K0, deg, g);
  const xrl = Kl.slice(K0.length);
  const band = (y0: number, y1: number): Iv[] => {
    const iv = band0(y0, y1);
    return xrl.length ? ivMinus(iv, xrl.map((k) => polyBand(k, y0 - g, y1 + g)).filter((b): b is Iv => !!b).map(([p, q]) => [p - g, q + g] as Iv)) : iv;
  };
  const free = (r: R) => band(r.y0, r.y1).some(([p, q]) => p <= r.x0 + 1e-6 && q >= r.x1 - 1e-6);
  // Gassenstücke je Bucht: freie Abschnitte des Gassenstreifens (mindestens 2 Plätze lang)
  const segs: Seg[] = [];
  // Lage: fester Takt ab `phi` oder einzeln gelegte Buchten (Gassenunterkanten)
  const bays: Bay[] = [];
  if (typeof lage === 'number') {
    const k0 = Math.floor((ymin - lage) / P) - 1, k1 = Math.ceil((ymax - lage) / P) + 1;
    for (let k = k0; k <= k1; k++) bays.push({ y0: lage + k * P + d, lo: true, hi: true });
  } else bays.push(...lage);
  bays.forEach((b, k) => {
    const y0 = b.y0, y1 = y0 + a;
    if (y0 < ymin - 1e-6 || y1 > ymax + 1e-6) return;
    for (const [p, q] of band(y0, y1)) if (q - p >= 2 * w) segs.push({ bay: k, x0: p, x1: q, y0, y1, lo: b.lo, hi: b.hi });
  });
  if (!segs.length) return null;
  // Quergassen zwischen Gassenstücken benachbarter Buchten (an den gemeinsamen Enden), rechtwinklig zu den Gassen
  interface Cross { i: number; j: number; x0: number; x1: number; y0: number; y1: number }
  const crossC: Cross[] = [];
  for (let i = 0; i < segs.length; i++)
    for (let j = 0; j < segs.length; j++) {
      const s = segs[i]!, t = segs[j]!;
      if (t.bay !== s.bay + 1) continue;
      const lo = Math.max(s.x0, t.x0), hi = Math.min(s.x1, t.x1);
      if (hi - lo < a) continue;
      for (const x0 of [lo, hi - a]) {
        const r = { x0, x1: x0 + a, y0: s.y1, y1: t.y0 };
        if (free(r)) crossC.push({ i, j, ...r });
      }
    }
  // Plätze je Gassenstück (beidseitig, Raster ab dem Anfang des Stücks)
  const spotsOf = (s: Seg, blocks: R[]): R[] => {
    const out: R[] = [];
    for (const [ya, yb] of [...(s.lo !== false ? [[s.y0 - d, s.y0] as const] : []), ...(s.hi !== false ? [[s.y1, s.y1 + d] as const] : [])])
      // je freien Abschnitt neu ansetzen (ein Kern oder eine Quergasse in der Reihe verschiebt das Raster dahinter, statt Lücken zu lassen)
      for (const [p, q] of ivMinus(ivAnd(band(ya, yb), [[s.x0, s.x1]]), blocks.filter((b) => b.y0 < yb - 1e-6 && b.y1 > ya + 1e-6).map((b) => [b.x0, b.x1] as Iv)))
      {
        // Endplatz (Dok. 116, 5.2): wo die Gasse an der Wand endet, ist der Platz dort `endWidth` breit (Einfahrt an der Wand entlang;
        // früher 25 cm Luft + Verbreitern bis an die Wand)
        const f = yb <= s.y0 + 1e-6 ? 1 : 0;
        const lo = Math.abs(p - s.x0) < 1e-6, hi = Math.abs(q - s.x1) < 1e-6, e = pr.endWidth;
        const row: R[] = [];
        let x = p;
        if (lo && x + e <= q + 1e-9) { row.push({ x0: x, x1: x + e, y0: ya, y1: yb, f }); x += e; }
        const qe = hi ? q - e : q;
        for (; x + w <= qe + 1e-9; x += w) row.push({ x0: x, x1: x + w, y0: ya, y1: yb, f });
        // hohes Ende: Endplatz an der Wand, der Rest (< eine Platzbreite) bleibt vor ihm frei
        if (hi && q - e >= x - 1e-9) row.push({ x0: q - e, x1: q, y0: ya, y1: yb, f });
        out.push(...row);
      }
    // vereinzelte Plätze (einzeln zwischen Kernen) entfallen
    const runs: R[][] = [];
    for (const r of out) {
      const last = runs[runs.length - 1];
      const prev = last?.[last.length - 1];
      if (prev && prev.y0 === r.y0 && Math.abs(prev.x1 - r.x0) < 1e-6) last!.push(r);
      else runs.push([r]);
    }
    return runs.filter((g) => g.length >= 2).flat();
  };
  // Netz: Kruskal über die Quergassen (Kosten = Plätze, die sie verdrängen), dann je Stück eine zweite Quergasse am anderen Ende,
  // wenn das Stück sonst eine zu lange Sackgasse ist (Rundfahrt)
  const par = segs.map((_, i) => i);
  const find = (i: number): number => (par[i] === i ? i : (par[i] = find(par[i]!)));
  const base0 = segs.map((sg) => spotsOf(sg, []).length);
  const costOf = (c: Cross) => base0[c.i]! + base0[c.j]! - spotsOf(segs[c.i]!, [c]).length - spotsOf(segs[c.j]!, [c]).length;
  const scored = crossC.map((c) => ({ c, k: costOf(c) })).sort((x, y) => x.k - y.k);
  const chosen: Cross[] = [];
  for (const { c } of scored) {
    if (find(c.i) === find(c.j)) continue;
    par[find(c.i)] = find(c.j);
    chosen.push(c);
  }
  // was dann noch abgehängt ist (Kerne an den gemeinsamen Enden): Quergassen auch zwischen den Enden (2,5-m-Raster)
  const midC: Cross[] = [];
  for (let i = 0; i < segs.length; i++)
    for (let j = 0; j < segs.length; j++) {
      const s0 = segs[i]!, t = segs[j]!;
      if (t.bay !== s0.bay + 1 || find(i) === find(j)) continue;
      const lo = Math.max(s0.x0, t.x0), hi = Math.min(s0.x1, t.x1);
      for (let x0 = lo + w; x0 + a <= hi - w + 1e-9; x0 += w) {
        const r = { x0, x1: x0 + a, y0: s0.y1, y1: t.y0 };
        if (free(r)) midC.push({ i, j, ...r });
      }
    }
  if (midC.length) {
    for (const { c } of midC.map((c) => ({ c, k: costOf(c) })).sort((x, y) => x.k - y.k)) {
      if (find(c.i) === find(c.j)) continue;
      par[find(c.i)] = find(c.j);
      chosen.push(c);
    }
  }
  // Sackgassen: Abstand vom fernen Ende eines Stücks zur nächsten Einmündung
  const junctions = (i: number) => chosen.filter((c) => c.i === i || c.j === i).map((c) => [c.x0, c.x1] as const);
  for (let i = 0; i < segs.length; i++) {
    const s = segs[i]!, js = junctions(i);
    if (!js.length) continue;
    const lo = Math.min(...js.map((q) => q[0])), hi = Math.max(...js.map((q) => q[1]));
    for (const far of [lo - s.x0 > pr.deadEndMax ? 'lo' : null, s.x1 - hi > pr.deadEndMax ? 'hi' : null]) {
      if (!far) continue;
      const c = scored.map((x) => x.c).filter((c) => (c.i === i || c.j === i) && !chosen.includes(c)).sort((x, y) => (far === 'lo' ? x.x0 - y.x0 : y.x1 - x.x1))[0];
      if (c && (far === 'lo' ? c.x0 < lo : c.x1 > hi)) chosen.push(c);
    }
  }
  // größte Netzkomponente (nach Plätzen); der Rest entfällt
  const par2 = segs.map((_, i) => i);
  const f2 = (i: number): number => (par2[i] === i ? i : (par2[i] = f2(par2[i]!)));
  for (const c of chosen) par2[f2(c.i)] = f2(c.j);
  const blocks: R[] = chosen.map((c) => ({ x0: c.x0, x1: c.x1, y0: c.y0, y1: c.y1 }));
  const per = segs.map((s) => spotsOf(s, blocks));
  const byComp = new Map<number, number>();
  per.forEach((sp, i) => byComp.set(f2(i), (byComp.get(f2(i)) ?? 0) + (weight ? sp.reduce((t, r) => t + weight(r), 0) : sp.length)));
  const best = [...byComp.entries()].sort((x, y) => y[1] - x[1])[0]![0];
  const keep = segs.map((_, i) => f2(i) === best);
  // Stichstücke, die mehr Gassenfläche kosten, als sie Plätze bringen, entfallen wieder (von außen nach innen); das Stück an der
  // Rampenmündung bleibt
  const mouthL = xr ? rot(xr.mouth, -deg) : null;
  const atMouth = (i: number) => { const sg = segs[i]!; return !!mouthL && mouthL.x >= sg.x0 - 0.6 && mouthL.x <= sg.x1 + 0.6 && mouthL.y >= sg.y0 - 0.6 && mouthL.y <= sg.y1 + 0.6; };
  const live = (c: Cross) => keep[c.i] && keep[c.j];
  for (let pass = 0, changed = true; changed && pass < 20; pass++) {
    changed = false;
    for (let i = 0; i < segs.length; i++) {
      if (!keep[i] || atMouth(i)) continue;
      const cs = chosen.filter((c) => live(c) && (c.i === i || c.j === i));
      if (cs.length !== 1) continue;
      const c = cs[0]!, sg = segs[i]!;
      if (per[i]!.length - ((sg.x1 - sg.x0) * a + (c.x1 - c.x0) * (c.y1 - c.y0)) / 60 - 1 < 0) { keep[i] = false; changed = true; }
    }
  }
  // ein Platz gehört nur einmal (Rücken an Rücken teilen sich Buchten nichts; doppelt nur bei überlappenden Stücken)
  const seen = new Set<string>();
  const spots: R[] = [];
  let dropped = 0;
  per.forEach((sp, i) => {
    for (const r of sp) {
      const key = `${r.x0.toFixed(2)},${r.y0.toFixed(2)}`;
      if (seen.has(key)) continue;
      seen.add(key);
      if (keep[i]) spots.push(r);
      else dropped++;
    }
  });
  let aislesL: Seg[] = segs.filter((_, i) => keep[i]);
  const crossL = chosen.filter((c) => keep[c.i] && keep[c.j]);
  // ---- Rampe (Konzept 114, 3.6): gerade Verlängerung eines Gassenstücks bis an die Straße – das Portal am Ende des Stücks an der
  // Grenze, die Mündung in der Gasse; die Plätze beiderseits der Rampe entfallen (keine Gasse davor), keine Quergasse unter ihr.
  // Ganz neben oder ganz unter einem Haus. Gewählt: die Lage, die die wenigsten Plätze kostet
  const RL = pr.rampLength, RW = pr.rampWidth;
  const streetsL = (site.streets ?? []).map(([p, q]) => [rot(p, -deg), rot(q, -deg)] as const);
  const bldL = (site.buildings ?? []).map((b) => b.map((p) => rot(p, -deg)));
  const dSeg = (p: NetV, a0: NetV, b0: NetV) => { const dx = b0.x - a0.x, dy = b0.y - a0.y, L2 = dx * dx + dy * dy || 1; const t = Math.max(0, Math.min(1, ((p.x - a0.x) * dx + (p.y - a0.y) * dy) / L2)); return Math.hypot(p.x - a0.x - t * dx, p.y - a0.y - t * dy); };
  const underShare = (r: R) => {
    if (!bldL.length) return 0;
    let n = 0, hit = 0;
    for (let x = r.x0 + 0.5; x < r.x1; x += 1) for (let y = r.y0 + 0.25; y < r.y1; y += 0.75) { n++; if (bldL.some((b) => inPoly({ x, y }, b))) hit++; }
    return n ? hit / n : 0;
  };
  let ramp: { r: R; portalHi: boolean; seg: Seg; cost: number } | null = null;
  // Querrampe vorgegeben: sie mündet in ein Gassenstück des Netzes, sonst taugt die Lage nicht
  let xrOk = false;
  if (xr) {
    // die ganze Mündungsbreite öffnet sich in ein Gassenstück oder eine Quergasse (Mitte und beide Seiten)
    const mid = { x: (xr.ramp[2]!.x + xr.ramp[3]!.x) / 2, y: (xr.ramp[2]!.y + xr.ramp[3]!.y) / 2 };
    const pts = [xr.mouth, ...[xr.ramp[2]!, xr.ramp[3]!].map((c) => ({ x: xr.mouth.x + (c.x - mid.x) * 0.85, y: xr.mouth.y + (c.y - mid.y) * 0.85 }))].map((p) => rot(p, -deg));
    const opens = [...aislesL, ...crossL];
    xrOk = pts.every((m) => opens.some((sg) => m.x >= sg.x0 - 0.05 && m.x <= sg.x1 + 0.05 && m.y >= sg.y0 - 0.05 && m.y <= sg.y1 + 0.05));
  }
  if (streetsL.length && !xr) {
    for (const sg of aislesL) {
      if (sg.x1 - sg.x0 < RL + 2 * w) continue;
      const cy = (sg.y0 + sg.y1) / 2;
      for (const hi of [true, false]) {
        const xp = hi ? sg.x1 : sg.x0, xa = hi ? xp - RL : xp, xb = hi ? xp : xp + RL;
        if (!streetsL.some(([p, q]) => dSeg({ x: xp, y: cy }, p, q) <= PORTAL_SET)) continue;
        if (crossL.some((c) => segs[c.i] === sg || segs[c.j] === sg ? c.x1 > xa + 1e-6 && c.x0 < xb - 1e-6 : false)) continue;
        const r = { x0: xa, x1: xb, y0: cy - RW / 2, y1: cy + RW / 2 };
        const f = underShare(r);
        if (f > 0.02 && f < 0.9) continue;
        const cost = spots.filter((q) => q.x1 > xa + 1e-6 && q.x0 < xb - 1e-6 && q.y1 > sg.y0 - d - 1e-6 && q.y0 < sg.y1 + d + 1e-6).length;
        if (!ramp || cost < ramp.cost) ramp = { r, portalHi: hi, seg: sg, cost };
      }
    }
  }
  if (ramp) {
    const rp = ramp;
    for (let i = spots.length - 1; i >= 0; i--) {
      const q = spots[i]!;
      if (q.x1 > rp.r.x0 + 1e-6 && q.x0 < rp.r.x1 - 1e-6 && q.y1 > rp.seg.y0 - d - 1e-6 && q.y0 < rp.seg.y1 + d + 1e-6) spots.splice(i, 1);
    }
    aislesL = aislesL.map((sg) => (sg === rp.seg ? { ...sg, x0: rp.portalHi ? sg.x0 : rp.r.x1, x1: rp.portalHi ? rp.r.x0 : sg.x1 } : sg));
  }
  // ---- Plätze an Quergassen und Gassenköpfen (Nutzer 10.12.2026: „an der Stirnseite jeder T-förmigen Gabelung“): rechtwinklig an
  // jeder freien Seite einer Fahrfläche – Seiten der Quergassen, Stirnseiten der Gassenenden und die Gasse gegenüber einer Einmündung –,
  // wo Umriss, Kerne, Rampe, Fahrflächen und vorhandene Plätze es zulassen; mindestens zwei nebeneinander
  {
    const xrB: R[] = xr ? [grow(xr.ramp.map((p) => rot(p, -deg)), g)] : [];
    const solid: R[] = [...aislesL, ...crossL.map((c) => ({ x0: c.x0, x1: c.x1, y0: c.y0, y1: c.y1 })), ...(ramp ? [ramp.r] : []), ...xrB];
    const hit = (r: R, o: R) => r.x0 < o.x1 - 1e-6 && r.x1 > o.x0 + 1e-6 && r.y0 < o.y1 - 1e-6 && r.y1 > o.y0 + 1e-6;
    const ok = (r: R) => free(r) && !solid.some((o) => hit(r, o)) && !spots.some((o) => hit(r, o));
    const drives: R[] = [...aislesL, ...crossL];
    for (const dr of drives) {
      // vier Seiten: entlang x (unten/oben, Platz in y-Richtung) und entlang y (links/rechts, Platz in x-Richtung)
      const sides: { run: [number, number]; mk: (t: number) => R }[] = [
        { run: [dr.x0, dr.x1], mk: (t) => ({ x0: t, x1: t + w, y0: dr.y0 - d, y1: dr.y0, f: 1 }) },
        { run: [dr.x0, dr.x1], mk: (t) => ({ x0: t, x1: t + w, y0: dr.y1, y1: dr.y1 + d, f: 0 }) },
        { run: [dr.y0, dr.y1], mk: (t) => ({ x0: dr.x0 - d, x1: dr.x0, y0: t, y1: t + w, fs: 'r' }) },
        { run: [dr.y0, dr.y1], mk: (t) => ({ x0: dr.x1, x1: dr.x1 + d, y0: t, y1: t + w, fs: 'l' }) },
      ];
      for (const sd of sides) {
        // 0,10 m von den Enden der Seite abrücken: dort läuft die Gassenkante in einen Nachbarplatz oder eine Wand weiter, ein bündiger
        // Platz ließe zum Einfahren nur seine halbe Breite bis zur Fahrzeugmitte (Prüfstand 120×40: unerreichbar)
        // nur an einem Ende, hinter dem ein Platz weiterläuft (Probe 0,3 m hinter dem Ende in der Platzreihe); an Wand oder Kern bündig –
        // dort kostete das Abrücken ganze Reihen (UG-Prüfstand 80×60: Rest 56 → 156 m²)
        const r0 = sd.mk(sd.run[0] - 0.3), r1 = sd.mk(sd.run[1]);
        const probe = (r: R, lo: boolean): R => (sd.run === sides[0]!.run || sd.run === sides[1]!.run ? { ...r, x0: lo ? sd.run[0] - 0.3 : sd.run[1], x1: lo ? sd.run[0] : sd.run[1] + 0.3 } : { ...r, y0: lo ? sd.run[0] - 0.3 : sd.run[1], y1: lo ? sd.run[0] : sd.run[1] + 0.3 });
        const closed = (r: R) => spots.some((o) => hit(r, o));
        const p = sd.run[0] + (closed(probe(r0, true)) ? FILL_INSET : 0), q = sd.run[1] - (closed(probe(r1, false)) ? FILL_INSET : 0);
        // beide Ausrichtungen (bündig an einem der Enden), die mit mehr Plätzen gilt
        let bestRun: R[] = [];
        for (const fromHi of [false, true]) {
          const got: R[] = [];
          const n = Math.floor((q - p + 1e-9) / w);
          for (let k = 0; k < n; k++) { const t = fromHi ? q - (k + 1) * w : p + k * w; const r = sd.mk(t); if (ok(r)) got.push(r); }
          if (got.length > bestRun.length) bestRun = got;
        }
        // nur zusammenhängende Gruppen ab zwei Plätzen
        bestRun.sort((x, y) => x.x0 - y.x0 || x.y0 - y.y0);
        const groups: R[][] = [];
        for (const r of bestRun) {
          const last = groups[groups.length - 1], prev = last?.[last.length - 1];
          if (prev && (Math.abs(prev.x1 - r.x0) < 1e-6 && prev.y0 === r.y0 || Math.abs(prev.y1 - r.y0) < 1e-6 && prev.x0 === r.x0)) last!.push(r);
          else groups.push([r]);
        }
        for (const gr of groups) if (gr.length >= 2) for (const r of gr) if (ok(r)) spots.push(r);
      }
    }
  }
  const aisleArea = aislesL.reduce((t, s) => t + (s.x1 - s.x0) * a, 0) + crossL.reduce((t, c) => t + (c.x1 - c.x0) * (c.y1 - c.y0), 0);
  const hasRamp = xr ? xrOk : !!ramp;
  const score = spots.length - aisleArea / 60 - pieceCost() * (aislesL.length + crossL.length) - (streetsL.length && !hasRamp ? 1000 : 0);
  const toW = (r: R) => corners(r).map((p) => rot(p, deg));
  // ---- Umriss (3.7): Hülle aus Plätzen, Gassen, Quergassen und Rampe; Kanten in den Achsen der Reihen
  const mp = (r: R): MultiPolygon => [[[[r.x0, r.y0], [r.x1, r.y0], [r.x1, r.y1], [r.x0, r.y1], [r.x0, r.y0]]]];
  const xrL: R | null = xr ? grow(xr.ramp.map((p) => rot(p, -deg)), 0.05) : null;
  const parts: R[] = [...spots, ...aislesL, ...crossL, ...(ramp ? [ramp.r] : []), ...(xrL ? [xrL] : [])];
  // erst für das gewählte Muster (die Vereinigung ist teuer)
  const outlineOf = (): NetV[] => {
    try {
      const u = polygonClipping.union(mp(parts[0]!), ...parts.slice(1).map(mp));
      const big = u.map((pg) => pg[0]!).sort((x, y) => Math.abs(area(y)) - Math.abs(area(x)))[0];
      return big ? simplify(big.slice(0, -1).map(([x, y]) => ({ x, y }))).map((p) => rot(p, deg)) : [];
    } catch {
      return [];
    }
  };
  const rampW = ramp ? (() => {
    const r = ramp.r;
    // Portal zuerst (an der Straße), dann die Mündung
    const q = ramp.portalHi
      ? [{ x: r.x1, y: r.y1 }, { x: r.x1, y: r.y0 }, { x: r.x0, y: r.y0 }, { x: r.x0, y: r.y1 }]
      : [{ x: r.x0, y: r.y0 }, { x: r.x0, y: r.y1 }, { x: r.x1, y: r.y1 }, { x: r.x1, y: r.y0 }];
    return q.map((p) => rot(p, deg));
  })() : null;
  // Stellplatz wie in garage.ts: [Vorderkante Anfang, Vorderkante Ende, Hinterkante Ende, Hinterkante Anfang]
  const spotW = (r: R) => (r.fs === 'l' ? [{ x: r.x0, y: r.y0 }, { x: r.x0, y: r.y1 }, { x: r.x1, y: r.y1 }, { x: r.x1, y: r.y0 }] : r.fs === 'r' ? [{ x: r.x1, y: r.y1 }, { x: r.x1, y: r.y0 }, { x: r.x0, y: r.y0 }, { x: r.x0, y: r.y1 }] : r.f === 1 ? [{ x: r.x0, y: r.y1 }, { x: r.x1, y: r.y1 }, { x: r.x1, y: r.y0 }, { x: r.x0, y: r.y0 }] : [{ x: r.x0, y: r.y0 }, { x: r.x1, y: r.y0 }, { x: r.x1, y: r.y1 }, { x: r.x0, y: r.y1 }]).map((p) => rot(p, deg));
  return { angle: deg, spots: spots.map(spotW), aisles: aislesL.map(toW), cross: crossL.map(toW), score, dropped, ramp: xr ? (xrOk ? xr.ramp : null) : rampW, rampCost: xr ? xr.cost ?? 0 : ramp?.cost ?? 0, outline: [], outlineOf };
}

/** Aufgeräumte Netze (Nutzer 10.12.2026): so viele Plätze kostet jedes Gassen- oder Quergassenstück, und ein Bereich in einem anderen Winkel */
const PIECE_COST = 1.5, ANGLE_COST = 4;
const pieceCost = () => (globalThis as { NET_PIECE?: number }).NET_PIECE ?? PIECE_COST;
const angleCost = () => (globalThis as { NET_ANGLE?: number }).NET_ANGLE ?? ANGLE_COST;

/** Portal höchstens so weit (m) hinter der Straße: davor die Zufahrt im Freien */
const PORTAL_SET = 10;

const area = (ring: [number, number][]) => ring.reduce((t, p, i) => { const q = ring[(i + 1) % ring.length]!; return t + p[0] * q[1] - q[0] * p[1]; }, 0) / 2;

/** gerade Folgepunkte (kollinear) entfernen */
function simplify(ring: NetV[]): NetV[] {
  const out = ring.filter((p, i) => {
    const a = ring[(i - 1 + ring.length) % ring.length]!, b = ring[(i + 1) % ring.length]!;
    return Math.abs((p.x - a.x) * (b.y - a.y) - (p.y - a.y) * (b.x - a.x)) > 1e-6;
  });
  return out.length >= 3 ? out : ring;
}


/** Fläche (Welt) */
const areaW = (r: NetV[]) => Math.abs(r.reduce((t, p, i) => { const q = r[(i + 1) % r.length]!; return t + p.x * q.y - q.x * p.y; }, 0) / 2);
const toPg = (r: NetV[]): Polygon => [[...r.map((p) => [p.x, p.y] as [number, number]), [r[0]!.x, r[0]!.y]]];
/** Viereck für die Vereinigung: 2 cm aufgeweitet und auf 0,1 mm gerundet (berührende gedrehte Kanten bringen polygon-clipping sonst aus dem Tritt) */
const toPgU = (r: NetV[]): Polygon => {
  const cx = r.reduce((t, p) => t + p.x, 0) / r.length, cy = r.reduce((t, p) => t + p.y, 0) / r.length;
  const q = r.map((p) => { const dx = p.x - cx, dy = p.y - cy, L = Math.hypot(dx, dy) || 1; return [Math.round((p.x + (dx / L) * 0.02) * 1e4) / 1e4, Math.round((p.y + (dy / L) * 0.02) * 1e4) / 1e4] as [number, number]; });
  return [[...q, q[0]!]];
};

/** Umriss (Welt) aus beliebig gedrehten Vierecken: Vereinigung, größtes Stück, gerade Folgepunkte entfernt */
function outlineW(parts: NetV[][]): NetV[] {
  if (!parts.length) return [];
  try {
    const u = polygonClipping.union(toPgU(parts[0]!), ...parts.slice(1).map(toPgU));
    const big = u.map((pg) => pg[0]!).sort((x, y) => Math.abs(area(y)) - Math.abs(area(x)))[0];
    return big ? simplify(big.slice(0, -1).map(([x, y]) => ({ x, y }))) : [];
  } catch {
    return [];
  }
}

/**
 * Bereiche (Nutzer 10.12.2026): was das Hauptnetz nicht erreicht, bekommt ein eigenes Teilnetz mit eigener Richtung und Lage
 * (Winkel aus dem Rest, dem Grundstück und den Häusern). Angeschlossen wird es, indem ein Gassenstück des Teilnetzes gerade bis in eine
 * Gasse oder Quergasse des Hauptnetzes verlängert wird; die Plätze, die dabei im Weg stehen, entfallen. Ein Bereich kommt nur hinzu,
 * wenn er mindestens MIN_GAIN Plätze mehr bringt.
 */
const MIN_GAIN = 4;
function addRegions(main: NetLayout, zone: NetV[], cores: NetV[][], anglePolys: NetV[][], pr: Required<NetProps>): NetLayout {
  const out: NetLayout = { ...main, spots: [...main.spots], aisles: [...main.aisles], cross: [...main.cross] };
  const P = 2 * pr.spotDepth + pr.aisleWidth;
  for (let round = 0; round < 3; round++) {
    const used = outlineW([...out.spots, ...out.aisles, ...out.cross, ...(out.ramp ? [out.ramp] : [])]);
    if (used.length < 3) break;
    let rest: MultiPolygon;
    try {
      rest = polygonClipping.difference(toPg(zone), toPg(used));
    } catch {
      break;
    }
    const pieces = rest.map((pg) => pg[0]!.slice(0, -1).map(([x, y]) => ({ x, y }))).filter((r) => r.length >= 3 && areaW(r) >= 2 * P * 5 * pr.spotWidth);
    if (!pieces.length) break;
    // das Teilnetz darf Plätze des Hauptnetzes übernehmen, nicht seine Gassen, Quergassen und Rampe
    const fixed = [...out.aisles, ...out.cross, ...(out.ramp ? [out.ramp] : [])];
    const K2 = [...cores, ...fixed];
    let bestAdd: { l: NetLayout; ext: NetV[]; lost: Set<number>; gain: number } | null = null;
    // Teilnetz im Rest (je Stück) oder im ganzen Grundstück mit Übernahme von Plätzen
    const targets = [...pieces.map((pc) => ({ Z: pc, K: cores, angs: netAngles([pc, zone, ...anglePolys], 6).slice(0, 4) })), { Z: zone, K: K2, angs: netAngles([...pieces, zone, ...anglePolys], 6).slice(0, 4) }];
    for (const tg of targets)
    for (const a0 of tg.angs)
      for (const deg of [a0, a0 + 90]) {
        const Zl0 = tg.Z.map((p) => rot(p, -deg));
        const ymin = Math.min(...Zl0.map((p) => p.y));
        const phis = new Set<number>();
        for (let y = 0; y < P; y += 0.5) phis.add(Math.round(((((ymin + y) % P) + P) % P) * 10) / 10);
        // auch einzeln gelegte Buchten, doppelt und einseitig
        const lagen: Lage[] = [...phis];
        for (const one of [false, true]) { const bp = bayPlan(tg.Z, tg.K, deg, pr, one); if (bp.length) lagen.push(bp); }
        const tgt = [...out.aisles, ...out.cross].map((q) => q.map((p) => rot(p, -deg)));
        const mainSp = out.spots.map((q) => { const l = q.map((p) => rot(p, -deg)); return { l, b: grow(l, 0) }; });
        const Zl = zone.map((p) => rot(p, -deg)), Kl = cores.map((k) => k.map((p) => rot(p, -deg)));
        const rampL = out.ramp ? out.ramp.map((p) => rot(p, -deg)) : null;
        const hitsMain = (r: R, lost: Set<number>) => {
          const shr: R = { x0: r.x0 + 0.05, x1: r.x1 - 0.05, y0: r.y0 + 0.05, y1: r.y1 - 0.05 };
          mainSp.forEach((sp, i) => { if (!lost.has(i) && sp.b.x0 < shr.x1 && sp.b.x1 > shr.x0 && sp.b.y0 < shr.y1 && sp.b.y1 > shr.y0 && rectHits(shr, sp.l)) lost.add(i); });
        };
        for (const phi of lagen) {
          const l = pattern(tg.Z, tg.K, deg, phi, pr, {}, undefined, (r) => {
            const shr: R = { x0: r.x0 + 0.05, x1: r.x1 - 0.05, y0: r.y0 + 0.05, y1: r.y1 - 0.05 };
            return mainSp.some((sp) => sp.b.x0 < shr.x1 && sp.b.x1 > shr.x0 && sp.b.y0 < shr.y1 && sp.b.y1 > shr.y0 && rectHits(shr, sp.l)) ? 0 : 1;
          });
          if (!l || l.spots.length < MIN_GAIN) continue;
          // verdrängte Plätze des Hauptnetzes
          const lost0 = new Set<number>();
          for (const q of [...l.spots, ...l.aisles, ...l.cross]) hitsMain(grow(q.map((p) => rot(p, -deg)), 0), lost0);
          // aufgeräumt (Nutzer 10.12.2026): jedes weitere Stück und ein anderer Winkel kosten Plätze
          const dA = Math.abs((((deg - main.angle) % 90) + 135) % 90 - 45);
          const tidy = pieceCost() * (l.aisles.length + l.cross.length + 1) + (dA > 1 ? angleCost() : 0);
          const raw = l.spots.length - lost0.size - tidy;
          if (raw < MIN_GAIN || (bestAdd && raw <= bestAdd.gain)) continue;
          // Anschluss: ein Gassenstück gerade verlängern, bis seine ganze Breite in einer Gasse des Hauptnetzes steht
          let conn: { ext: NetV[]; lost: Set<number> } | null = null;
          for (const aw of l.aisles) {
            const A = grow(aw.map((p) => rot(p, -deg)), 0);
            for (const dir of [-1, 1]) {
              const xe = dir > 0 ? A.x1 : A.x0;
              for (let L = 0.5; L <= 14; L += 0.5) {
                const r: R = dir > 0 ? { x0: xe, x1: xe + L, y0: A.y0, y1: A.y1 } : { x0: xe - L, x1: xe, y0: A.y0, y1: A.y1 };
                if (!rectInside(r, Zl) || Kl.some((k) => rectHits(r, k)) || (rampL && rectHits(r, rampL))) break;
                const xf = dir > 0 ? r.x1 - 0.05 : r.x0 + 0.05;
                const far = [{ x: xf, y: A.y0 + 0.1 }, { x: xf, y: (A.y0 + A.y1) / 2 }, { x: xf, y: A.y1 - 0.1 }];
                if (!far.every((q) => tgt.some((t) => inPoly(q, t)))) continue;
                const lost = new Set(lost0);
                hitsMain(r, lost);
                // die Verlängerung darf keine eigenen Plätze überfahren
                const own = l.spots.some((q) => { const g = grow(q.map((p) => rot(p, -deg)), -0.05); return g.x0 < r.x1 && g.x1 > r.x0 && g.y0 < r.y1 && g.y1 > r.y0; });
                if (!own && (!conn || lost.size < conn.lost.size)) conn = { ext: corners(r).map((p) => rot(p, deg)), lost };
                break;
              }
            }
          }
          if (!conn) continue;
          const gain = l.spots.length - conn.lost.size - tidy;
          if (gain >= MIN_GAIN && (!bestAdd || gain > bestAdd.gain)) bestAdd = { l, ext: conn.ext, lost: conn.lost, gain };
        }
      }
    if (!bestAdd) break;
    const b = bestAdd;
    out.spots = [...out.spots.filter((_, i) => !b.lost.has(i)), ...b.l.spots];
    out.aisles = [...out.aisles, ...b.l.aisles];
    out.cross = [...out.cross, ...b.l.cross, b.ext];
    out.score += b.gain;
  }
  out.outline = outlineW([...out.spots, ...out.aisles, ...out.cross, ...(out.ramp ? [out.ramp] : [])]);
  return out;
}

/**
 * Bestes Gassennetz im Umriss `zone` mit den Kernen `cores`. Winkel aus `anglePolys` (Grundstück, Häuser), Lage quer aus der Grenze
 * (Wandreihe an der Grenze), den Kernkanten (Kern im Platzstreifen bzw. an der Gassenkante) und einem 1-m-Raster.
 */
export function garageNet(zone: NetV[], cores: NetV[][], anglePolys: NetV[][], props: NetProps = {}, site: NetSite = {}): NetLayout | null {
  const pr: Required<NetProps> = { spotWidth: props.spotWidth ?? 2.5, spotDepth: props.spotDepth ?? 5, aisleWidth: props.aisleWidth ?? 6.5, coreGap: props.coreGap ?? 0.3, endWidth: props.endWidth ?? (props.spotWidth ?? 2.5) + SIDE_GAP, deadEndMax: props.deadEndMax ?? 15, rampLength: props.rampLength ?? 21, rampWidth: props.rampWidth ?? 5.5 };
  const P = 2 * pr.spotDepth + pr.aisleWidth;
  const angs = netAngles(anglePolys.length ? anglePolys : [zone]).slice(0, 4);
  let best: NetLayout | null = null;
  const all: { l: NetLayout; deg: number; phi: Lage }[] = [];
  const phisOf = (deg: number): Set<number> => {
    const Zl = zone.map((p) => rot(p, -deg));
    const ymin = Math.min(...Zl.map((p) => p.y));
    const phis = new Set<number>();
    const add = (y: number) => phis.add(Math.round((((y % P) + P) % P) * 10) / 10);
    add(ymin);
    for (const k of cores) {
      const ky = k.map((p) => rot(p, -deg).y), lo = Math.min(...ky), hi = Math.max(...ky);
      // Kern im Platzstreifen (Rückwand oder Gassenkante bündig) oder an der Gassenkante
      for (const y of [lo, hi - pr.spotDepth, lo - pr.spotDepth - pr.aisleWidth, hi + pr.spotDepth - P, lo - pr.spotDepth + pr.coreGap, hi - pr.spotDepth - pr.coreGap]) add(y);
    }
    for (let y = 0; y < P; y += 1) add(ymin + y);
    return phis;
  };
  const lagenOf = (deg: number, K: NetV[][] = cores): Lage[] => {
    const bp = bayPlan(zone, K, deg, pr, false), bp1 = bayPlan(zone, K, deg, pr, true);
    return [...phisOf(deg), ...(bp.length ? [bp] : []), ...(bp1.length && JSON.stringify(bp1) !== JSON.stringify(bp) ? [bp1] : [])];
  };
  for (const a0 of angs)
    for (const deg of [a0, a0 + 90]) {
      for (const phi of lagenOf(deg)) {
        const l = pattern(zone, cores, deg, phi, pr, site);
        if (!l) continue;
        all.push({ l, deg, phi });
        if (!best || l.score > best.score) best = l;
      }
    }
  // Querrampen (Konzept 114, 3.6; Nutzer 10.12.2026: Rampe nach Raster und Gassen, beide reagieren aufeinander): für die besten Muster
  // je Lage längs einer Gasse eine Rampe quer zu den Gassen, Portal an der Straße, Mündung an der Gassenkante – das Muster wird mit der
  // Rampe als Sperrfläche neu gelegt (Gassen, die sie quert, enden an ihr)
  const streets = site.streets ?? [];
  if (streets.length) {
    const RL = pr.rampLength, RW = pr.rampWidth;
    const top = all.sort((x, y) => (y.l.score + (y.l.ramp ? 0 : 1000)) - (x.l.score + (x.l.ramp ? 0 : 1000))).slice(0, 8);
    const dSeg = (p: NetV, a0: NetV, b0: NetV) => { const dx = b0.x - a0.x, dy = b0.y - a0.y, L2 = dx * dx + dy * dy || 1; const t = Math.max(0, Math.min(1, ((p.x - a0.x) * dx + (p.y - a0.y) * dy) / L2)); return Math.hypot(p.x - a0.x - t * dx, p.y - a0.y - t * dy); };
    const rampCands: { xr: CrossRamp; deg: number; score: number; base: number }[] = [];
    for (const { l, deg, phi } of top) {
      const Zl = zone.map((p) => rot(p, -deg)), Kl = cores.map((k) => k.map((p) => rot(p, -deg)));
      const bl = (site.buildings ?? []).map((b) => b.map((p) => rot(p, -deg)));
      const stL = streets.map(([p, q]) => [rot(p, -deg), rot(q, -deg)] as const);
      const share = (r: R) => { let n = 0, h = 0; for (let x = r.x0 + 0.25; x < r.x1; x += 0.75) for (let y = r.y0 + 0.5; y < r.y1; y += 1) { n++; if (bl.some((b) => inPoly({ x, y }, b))) h++; } return n ? h / n : 0; };
      const tried = new Set<string>();
      const toW = (q: R) => corners(q).map((p) => rot(p, deg));
      /** Rampe `r` (lokal) mit Portalmitte `portal` und Mündung `mouth`; Sperrfläche ohne die letzten 0,4 m an der Mündung */
      const tryRamp = (r: R, portal: NetV, mouth: NetV, obsR: R, order: number[]) => {
        // Portal höchstens PORTAL_SET m hinter der Straße (davor die Zufahrt im Freien, darunter darf die Garage liegen)
        if (!stL.some(([p, q]) => dSeg(portal, p, q) <= PORTAL_SET)) return;
        const key = `${r.x0.toFixed(1)}|${r.y0.toFixed(1)}|${r.x1.toFixed(1)}|${r.y1.toFixed(1)}`;
        if (tried.has(key)) return;
        tried.add(key);
        if (!rectInside(r, Zl)) return;
        if (Kl.some((k) => rectHits(r, k))) return;
        const f = share(r);
        if (f > 0.02 && f < 0.9) return;
        const rc = corners(r);
        const rampW = order.map((i) => rot(rc[i]!, deg));
        const xr: CrossRamp = { obs: toW(obsR), ramp: rampW, mouth: rot(mouth, deg) };
        const lr = pattern(zone, cores, deg, phi, pr, {}, xr);
        if (!lr || !lr.ramp) return;
        lr.rampCost = Math.max(0, l.spots.length - lr.spots.length);
        rampCands.push({ xr, deg, score: lr.score, base: l.spots.length });
        if (!best || lr.score > best.score || (!best.ramp && lr.ramp)) best = lr;
      };
      // quer zu den Gassen: von der Straße bis an die Kante eines Gassenstücks
      for (const aw of l.aisles) {
        const A = grow(aw.map((p) => rot(p, -deg)), 0);
        for (let x = A.x0 + 0.5; x + RW <= A.x1 - 0.5 + 1e-9; x += pr.spotWidth) {
          tryRamp({ x0: x, x1: x + RW, y0: A.y0 - RL, y1: A.y0 }, { x: x + RW / 2, y: A.y0 - RL }, { x: x + RW / 2, y: A.y0 + 0.3 }, { x0: x, x1: x + RW, y0: A.y0 - RL, y1: A.y0 - 0.4 }, [1, 0, 3, 2]);
          tryRamp({ x0: x, x1: x + RW, y0: A.y1, y1: A.y1 + RL }, { x: x + RW / 2, y: A.y1 + RL }, { x: x + RW / 2, y: A.y1 - 0.3 }, { x0: x, x1: x + RW, y0: A.y1 + 0.4, y1: A.y1 + RL }, [3, 2, 1, 0]);
        }
      }
      // längs der Gassen: von der Straße bis an die Seite einer Quergasse
      for (const cw of l.cross) {
        const C = grow(cw.map((p) => rot(p, -deg)), 0);
        for (let y = C.y0 + 0.25; y + RW <= C.y1 - 0.25 + 1e-9; y += 1) {
          tryRamp({ x0: C.x0 - RL, x1: C.x0, y0: y, y1: y + RW }, { x: C.x0 - RL, y: y + RW / 2 }, { x: C.x0 + 0.3, y: y + RW / 2 }, { x0: C.x0 - RL, x1: C.x0 - 0.4, y0: y, y1: y + RW }, [0, 3, 2, 1]);
          tryRamp({ x0: C.x1, x1: C.x1 + RL, y0: y, y1: y + RW }, { x: C.x1 + RL, y: y + RW / 2 }, { x: C.x1 - 0.3, y: y + RW / 2 }, { x0: C.x1 + 0.4, x1: C.x1 + RL, y0: y, y1: y + RW }, [2, 1, 0, 3]);
        }
      }
    }
    // freie Rampenlagen (Nutzer 10.12.2026: „sie passt doch oberhalb neben das Gebäude, alternativ komplett ins Gebäude“): jede Lage im
    // Grundstück in den Achsen der besten Winkel, Portal an der Straße, ganz neben oder ganz unter einem Haus; das Raster quer folgt
    // der Rampe (längs: Gasse in der Flucht der Rampe; quer: Gassenkante an der Mündung)
    const degs = [...new Set(top.map((t) => t.deg))].slice(0, 3);
    const P = 2 * pr.spotDepth + pr.aisleWidth, d = pr.spotDepth, a = pr.aisleWidth;
    for (const deg of degs) {
      const Zl = zone.map((p) => rot(p, -deg)), Kl = cores.map((k) => k.map((p) => rot(p, -deg)));
      const bl = (site.buildings ?? []).map((b) => b.map((p) => rot(p, -deg)));
      const stL = streets.map(([p, q]) => [rot(p, -deg), rot(q, -deg)] as const);
      const share = (r: R) => { let n = 0, h = 0; for (let x = r.x0 + 0.25; x < r.x1; x += 0.75) for (let y = r.y0 + 0.5; y < r.y1; y += 1) { n++; if (bl.some((b) => inPoly({ x, y }, b))) h++; } return n ? h / n : 0; };
      const nearSt = (p: NetV) => stL.some(([q0, q1]) => dSeg(p, q0, q1) <= PORTAL_SET);
      const xs = Zl.map((p) => p.x), ys = Zl.map((p) => p.y);
      const X0 = Math.min(...xs), X1 = Math.max(...xs), Y0 = Math.min(...ys), Y1 = Math.max(...ys);
      const toW = (q: R) => corners(q).map((p) => rot(p, deg));
      const cands: { r: R; obs: R; mouth: NetV; phi: number; order: number[] }[] = [];
      const ok = (r: R) => rectInside(r, Zl) && !Kl.some((k) => rectHits(r, k)) && (() => { const f = share(r); return f <= 0.02 || f >= 0.9; })();
      // längs (in x): Portal an einem Ende, Mündung am anderen in eine Gasse in derselben Flucht
      for (let cy = Y0 + RW / 2; cy <= Y1 - RW / 2; cy += 1)
        for (let x = X0; x + RL <= X1; x += pr.spotWidth) {
          const r = { x0: x, x1: x + RL, y0: cy - RW / 2, y1: cy + RW / 2 };
          const phi = cy - d - a / 2;
          if (nearSt({ x: r.x0, y: cy }) && ok(r)) cands.push({ r, obs: { ...r, x1: r.x1 - 0.4 }, mouth: { x: r.x1 + 0.5, y: cy }, phi, order: [0, 3, 2, 1] });
          if (nearSt({ x: r.x1, y: cy }) && ok(r)) cands.push({ r, obs: { ...r, x0: r.x0 + 0.4 }, mouth: { x: r.x0 - 0.5, y: cy }, phi, order: [2, 1, 0, 3] });
        }
      // quer (in y): Mündung an der Kante einer Gasse
      for (let cx = X0 + RW / 2; cx <= X1 - RW / 2; cx += 1)
        for (let y = Y0; y + RL <= Y1; y += pr.spotWidth) {
          const r = { x0: cx - RW / 2, x1: cx + RW / 2, y0: y, y1: y + RL };
          if (nearSt({ x: cx, y: r.y0 }) && ok(r)) cands.push({ r, obs: { ...r, y1: r.y1 - 0.4 }, mouth: { x: cx, y: r.y1 + 0.3 }, phi: r.y1 - d, order: [1, 0, 3, 2] });
          if (nearSt({ x: cx, y: r.y1 }) && ok(r)) cands.push({ r, obs: { ...r, y0: r.y0 + 0.4 }, mouth: { x: cx, y: r.y0 - 0.3 }, phi: r.y0 - d - a, order: [3, 2, 1, 0] });
        }
      // höchstens 240 Lagen je Winkel, gleichmäßig verteilt
      const stepC = Math.max(1, Math.ceil(cands.length / 240));
      for (let i = 0; i < cands.length; i += stepC) {
        const c = cands[i]!;
        const rc = corners(c.r);
        const xr: CrossRamp = { obs: toW(c.obs), ramp: c.order.map((k) => rot(rc[k]!, deg)), mouth: rot(c.mouth, deg) };
        // Raster an der Rampe ausgerichtet oder wie im besten Muster dieses Winkels (Mündung dann in eine Quergasse)
        const base = top.find((t) => t.deg === deg);
        for (const phi of new Set<Lage>([Math.round((((c.phi % P) + P) % P) * 10) / 10, ...top.filter((t) => t.deg === deg).slice(0, 2).map((t) => t.phi)])) {
          const lr = pattern(zone, cores, deg, phi, pr, {}, xr);
          if (!lr || !lr.ramp) continue;
          const b0 = base?.l.spots.length ?? lr.spots.length;
          lr.rampCost = Math.max(0, b0 - lr.spots.length);
          rampCands.push({ xr, deg, score: lr.score, base: b0 });
          if (!best || lr.score > best.score || (!best.ramp && lr.ramp)) best = lr;
        }
      }
    }
    // das Netz reagiert auf die Rampe: für die besten Rampenlagen alle Lagen des Rasters quer neu (die Rampe als Sperrfläche)
    const seenR = new Set<string>();
    for (const c of rampCands.sort((x, y) => y.score - x.score)) {
      const key = c.xr.ramp.map((p) => `${p.x.toFixed(0)},${p.y.toFixed(0)}`).join(';');
      if (seenR.has(key)) continue;
      seenR.add(key);
      if (seenR.size > 6) break;
      for (const phi of lagenOf(c.deg, [...cores, c.xr.obs])) {
        const lr = pattern(zone, cores, c.deg, phi, pr, {}, c.xr);
        if (!lr || !lr.ramp) continue;
        lr.rampCost = Math.max(0, c.base - lr.spots.length);
        if (!best || lr.score > best.score || (!best.ramp && lr.ramp)) best = lr;
      }
    }
  }
  if (best?.outlineOf) {
    best.outline = best.outlineOf();
    delete best.outlineOf;
  }
  if (best) best = addRegions(best, zone, cores, anglePolys, pr);
  return best;
}

/**
 * Gassennetz in einem gegebenen Garagenumriss mit gegebener Rampe (App: Aufstellung „Gassennetz“, garage.ts garageLayout). Die Rampe
 * [Portal links, Portal rechts, Mündung …] bleibt, wo sie ist; das Netz wird so gelegt, dass sie mit ganzer Breite in eine Gasse mündet.
 * Ohne Lage mit Anschluss: das beste Netz mit der Rampe als Hindernis.
 */
export function garageNetIn(outline: NetV[], cores: NetV[][], ramp: NetV[] | null, props: NetProps = {}): NetLayout | null {
  const pr: Required<NetProps> = { spotWidth: props.spotWidth ?? 2.5, spotDepth: props.spotDepth ?? 5, aisleWidth: props.aisleWidth ?? 6.5, coreGap: props.coreGap ?? 0.3, endWidth: props.endWidth ?? (props.spotWidth ?? 2.5) + SIDE_GAP, deadEndMax: props.deadEndMax ?? 15, rampLength: props.rampLength ?? 21, rampWidth: props.rampWidth ?? 5.5 };
  const P = 2 * pr.spotDepth + pr.aisleWidth;
  let xr: CrossRamp | undefined;
  if (ramp && ramp.length === 4) {
    const m = { x: (ramp[2]!.x + ramp[3]!.x) / 2, y: (ramp[2]!.y + ramp[3]!.y) / 2 }, pt = { x: (ramp[0]!.x + ramp[1]!.x) / 2, y: (ramp[0]!.y + ramp[1]!.y) / 2 };
    const L = Math.hypot(m.x - pt.x, m.y - pt.y) || 1, u = { x: (m.x - pt.x) / L, y: (m.y - pt.y) / L };
    // Sperrfläche ohne die letzten 0,4 m an der Mündung, Mündungspunkt 0,3 m dahinter
    const obs = [ramp[0]!, ramp[1]!, { x: ramp[2]!.x - u.x * 0.4, y: ramp[2]!.y - u.y * 0.4 }, { x: ramp[3]!.x - u.x * 0.4, y: ramp[3]!.y - u.y * 0.4 }];
    xr = { obs, ramp, mouth: { x: m.x + u.x * 0.3, y: m.y + u.y * 0.3 } };
  }
  const angs = [...new Set([...netAngles([outline]).slice(0, 4), ...(ramp ? netAngles([ramp], 3).slice(0, 1) : [])])];
  let best: NetLayout | null = null, bestFree: NetLayout | null = null;
  const frees: NetLayout[] = [];
  const K = xr ? [...cores, xr.obs] : cores;
  for (const a0 of angs)
    for (const deg of [a0, a0 + 90]) {
      const ys = outline.map((p) => rot(p, -deg).y), ymin = Math.min(...ys);
      const lagen: Lage[] = [];
      for (let y = 0; y < P; y += 0.5) lagen.push(Math.round(((((ymin + y) % P) + P) % P) * 10) / 10);
      // Raster an der Rampenmündung: Gasse in der Flucht der Rampe oder Gassenkante an der Mündung
      if (xr) {
        const m = rot(xr.mouth, -deg);
        for (const y of [m.y - pr.spotDepth - pr.aisleWidth / 2, m.y - pr.spotDepth - 0.3, m.y - pr.spotDepth - pr.aisleWidth + 0.3]) lagen.push(Math.round((((y % P) + P) % P) * 100) / 100);
      }
      for (const one of [false, true]) { const bp = bayPlan(outline, K, deg, pr, one); if (bp.length) lagen.push(bp); }
      for (const lg of lagen) {
        const l = pattern(outline, cores, deg, lg, pr, {}, xr);
        if (!l) continue;
        if (!xr || l.ramp) { if (!best || l.score > best.score) best = l; }
        else {
          if (!bestFree || l.score > bestFree.score) bestFree = l;
          frees.push(l);
        }
      }
    }
  // Netze ohne Anschluss: die Mündung gerade verlängern (bis 12 m, Rampenbreite), bis sie ganz in einer Gasse steht; Plätze darin entfallen
  if (xr && ramp) {
    const m0 = ramp[3]!, m1 = ramp[2]!, pt = { x: (ramp[0]!.x + ramp[1]!.x) / 2, y: (ramp[0]!.y + ramp[1]!.y) / 2 }, mc = { x: (m0.x + m1.x) / 2, y: (m0.y + m1.y) / 2 };
    const Lr = Math.hypot(mc.x - pt.x, mc.y - pt.y) || 1, u = { x: (mc.x - pt.x) / Lr, y: (mc.y - pt.y) / Lr };
    const at = (p: NetV, t: number) => ({ x: p.x + u.x * t, y: p.y + u.y * t });
    for (const l of frees.sort((x, y) => y.score - x.score).slice(0, 30)) {
      if (best && l.spots.length <= best.spots.length) continue;
      const drives = [...l.aisles, ...l.cross];
      for (let L = 0.5; L <= 12; L += 0.5) {
        const ext = [m0, m1, at(m1, L), at(m0, L)];
        if (!ext.every((p) => inPoly(p, outline)) || cores.some((k) => polyOverlap(ext, k))) break;
        const far = [at({ x: m0.x + (m1.x - m0.x) * 0.05, y: m0.y + (m1.y - m0.y) * 0.05 }, L - 0.05), at(mc, L - 0.05), at({ x: m0.x + (m1.x - m0.x) * 0.95, y: m0.y + (m1.y - m0.y) * 0.95 }, L - 0.05)];
        if (!far.every((q) => drives.some((d) => inPoly(q, d)))) continue;
        const spots = l.spots.filter((q) => !polyOverlap(q, ext));
        const cand: NetLayout = { ...l, spots, cross: [...l.cross, ext], ramp, score: l.score - (l.spots.length - spots.length) };
        if (!best || cand.score > best.score) best = cand;
        break;
      }
    }
  }
  let out = best ?? bestFree;
  if (!out) return null;
  if (!best && xr) out = { ...out, ramp: null };
  out = addRegions(out.ramp ? out : { ...out, ramp: xr ? xr.ramp : null }, outline, cores, [outline], pr);
  if (!best) out.ramp = null;
  delete out.outlineOf;
  return out;
}

/** zwei konvexe Vielecke überlappen (mehr als 5 cm, Trennachsen) */
function polyOverlap(a: NetV[], b: NetV[]): boolean {
  for (const poly of [a, b])
    for (let i = 0; i < poly.length; i++) {
      const p = poly[i]!, q = poly[(i + 1) % poly.length]!;
      const nx = -(q.y - p.y), ny = q.x - p.x, L = Math.hypot(nx, ny) || 1;
      const pa = a.map((v) => (v.x * nx + v.y * ny) / L), pb = b.map((v) => (v.x * nx + v.y * ny) / L);
      if (Math.min(Math.max(...pa), Math.max(...pb)) - Math.max(Math.min(...pa), Math.min(...pb)) < 0.05) return false;
    }
  return true;
}

/**
 * Bewertung einer Aufstellung für den Vergleich Gassennetz ↔ Reihenmuster (Nutzer 10.12.2026: „aufgeräumter, die Mitte effizient
 * erschlossen“): Plätze minus Fahrfläche (vereinigt, je 60 m² ein Platz). Stücke zählen hier nicht – die Reihenmuster liefern
 * ihre Fahrflächen in überlappenden Teilen; das Gassennetz ist über PIECE_COST schon aufgeräumt gewählt
 */
export function layoutValue(spots: number, drives: NetV[][]): number {
  if (!drives.length) return spots;
  let area = 0;
  try {
    const u = polygonClipping.union(toPgU(drives[0]!), ...drives.slice(1).map(toPgU));
    for (const pg of u) pg.forEach((ring, k) => { const a = Math.abs(areaW(ring.slice(0, -1).map(([x, y]) => ({ x, y })))); area += k ? -a : a; });
  } catch {
    area = drives.reduce((t, d) => t + Math.abs(areaW(d)), 0);
  }
  return spots - area / 60;
}
