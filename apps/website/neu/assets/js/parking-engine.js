/* Erzeugt aus packages/engine/src/parking.ts (neu/tools/parking-engine.mjs) – nicht von Hand ändern. */
window.PlotraParking = (() => {
/**
 * Surface parking layout. Pure geometry, no dependencies – used by the web app (markings, spot count) and the generator.
 *
 * Typologies: perimeter (a row along every edge with an aisle inside it, double rows in the middle), double rows
 * (back-to-back rows with aisles opening onto the sides), single row (one row along the long side), parallel (2 × 6 m
 * kerbside spots). Angled spots (75/60/45/30°) are parallelograms with a one-way aisle.
 */

                     
            
            
 

                                                                                      
const PARKING_TYPOLOGIES                    = ['perimeter', 'double-rows', 'single-row', 'parallel'];

                               
                            
                            
                             
                                 
                            
                                    
 

                                
                                                               
                       
                    
                    
                                                                                  
                       
 

/** Defaults of a ground parking */
const PARKING_DEFAULTS = { spotWidth: 2.5, spotDepth: 5, aisleWidth: 7.5, maxSpotsPerRow: null                 , spotAngle: 90, typology: null                           };
/** Per spot angle the spot depth / aisle set when the angle is picked, and the minimum aisle */
const PARKING_ANGLES = [
  { spotAngle: 90, spotDepth: 5, aisleWidth: 7.5, minAisleWidth: 6.1 },
  { spotAngle: 75, spotDepth: 5.3, aisleWidth: 5.2, minAisleWidth: 5.2 },
  { spotAngle: 60, spotDepth: 5.3, aisleWidth: 3.5, minAisleWidth: 3.5 },
  { spotAngle: 45, spotDepth: 4.8, aisleWidth: 3.5, minAisleWidth: 3.5 },
  { spotAngle: 30, spotDepth: 4, aisleWidth: 3.5, minAisleWidth: 3.5 },
];

const EPS = 1e-6;
const TOL = 0.001;
const PARALLEL_PITCH = 6;
const PARALLEL_DEPTH = 2;
const MIN_ANGLE = 30;
const HATCH_STEP = 0.5;
const HATCH_ANGLE = Math.PI / 4;
const FIT = 0.9;
const MAX_DIRECTIONS = 8;
const MIN_EDGE = 1;
const DIR_DEDUPE = (1 * Math.PI) / 180;
const STRAIGHT = (0.5 * Math.PI) / 180;
const NEAR_BEST = 0.1;
const SEARCH_STEP = 0.05;
const EMPTY                = { markings: [], spotCenters: [], spotCount: 0, hatching: [] };

const v = (x        , y        )     => ({ x, y });
const add = (a    , b    )     => v(a.x + b.x, a.y + b.y);
const sub = (a    , b    )     => v(a.x - b.x, a.y - b.y);
const scaled = (a    , d    , k        )     => v(a.x + d.x * k, a.y + d.y * k);
const dot = (a    , b    ) => a.x * b.x + a.y * b.y;
const cross = (a    , b    ) => a.x * b.y - a.y * b.x;
const len = (a    ) => Math.hypot(a.x, a.y);
const dist2 = (a    , b    ) => (a.x - b.x) ** 2 + (a.y - b.y) ** 2;
const clamp = (x        , lo        , hi        ) => Math.max(lo, Math.min(hi, x));
const emod = (n        , m        ) => ((n % m) + m) % m;

/** Minimum aisle width for an angle */
function minAisleWidth(angle        )         {
  const e = PARKING_ANGLES.filter((t) => t.spotAngle >= angle - EPS);
  return (e[e.length - 1] ?? PARKING_ANGLES[0]).minAisleWidth;
}

                  
                
                
                    
                     
                         
 

/** Parallel parking */
const PARALLEL         = { pitch: PARALLEL_PITCH, slant: 0, spotDepth: PARALLEL_DEPTH, aisleWidth: 0, maxSpotsPerRow: Infinity };

function paramsOf(i              )                {
  const w = i.spotWidth ?? PARKING_DEFAULTS.spotWidth;
  const d = i.spotDepth ?? PARKING_DEFAULTS.spotDepth;
  const n = i.maxSpotsPerRow ?? PARKING_DEFAULTS.maxSpotsPerRow;
  const angle = clamp(i.spotAngle ?? PARKING_DEFAULTS.spotAngle, MIN_ANGLE, 90);
  const aisle = Math.max(i.aisleWidth ?? PARKING_DEFAULTS.aisleWidth, minAisleWidth(angle));
  if (!(w > 0) || !(d > 0)) return null;
  const rad = (angle * Math.PI) / 180;
  const square = angle > 90 - EPS;
  return {
    pitch: square ? w : w / Math.sin(rad),
    slant: square ? 0 : d / Math.tan(rad),
    spotDepth: d,
    aisleWidth: aisle,
    maxSpotsPerRow: n !== null && n >= 1 ? Math.floor(n) : Infinity,
  };
}

/** Depth needed for a perimeter layout */
const perimeterDepth = (sd        , aisle        ) => 2 * (sd + aisle) + 2 * sd;

function fits(typ                 , depth        , { spotDepth: sd, aisleWidth: aisle }        )          {
  const narrow = depth < sd + aisle;
  switch (typ) {
    case 'parallel':
      return narrow && depth >= PARALLEL_DEPTH * FIT;
    case 'single-row':
      return narrow && depth >= sd * FIT;
    case 'double-rows':
      return !narrow;
    case 'perimeter':
      return depth >= perimeterDepth(sd, aisle);
  }
}

/** The requested typology if it fits, otherwise the automatic one for the area's depth */
function typologyFor(typ                        , depth        , p        )                  {
  if (typ && fits(typ, depth, p)) return typ;
  const { spotDepth: sd, aisleWidth: aisle } = p;
  return depth < sd * FIT ? 'parallel' : depth < sd + aisle ? 'single-row' : depth < perimeterDepth(sd, aisle) ? 'double-rows' : 'perimeter';
}

                     
                
                                                                                
                    
 

/** The first candidate within 10 % of the best spot count */
function pickLayout(list             )                        {
  const best = Math.max(0, ...list.map((t) => t.spotCount));
  if (best === 0) return undefined;
  return list.find((t) => t.spotCount >= best * (1 - NEAR_BEST));
}

/** Direction (from the edge directions) with the smallest width of the polygon → its angle and depth */
function narrowest(poly      )                                   {
  let e = { angle: 0, depth: Infinity };
  for (const t of directions(poly)) {
    const c = Math.cos(t);
    const s = Math.sin(t);
    let lo = Infinity;
    let hi = -Infinity;
    for (const a of poly) {
      const l = -a.x * s + a.y * c;
      lo = Math.min(lo, l);
      hi = Math.max(hi, l);
    }
    if (hi - lo < e.depth - EPS) e = { angle: t, depth: hi - lo };
  }
  return e;
}

const dedupe = (i      ) => i.filter((e, t) => Math.sqrt(dist2(e, i[(t + 1) % i.length])) > EPS);
/** Counter-clockwise orientation */
function ccw(i      )       {
  let e = 0;
  for (let t = 0, n = i.length - 1; t < i.length; n = t++) e += i[n].x * i[t].y - i[t].x * i[n].y;
  return e < 0 ? [...i].reverse() : i;
}

                
             
               
               
                
                
 

                         
            
                
             
                        
 

/** Perimeter rows along the edges (longest edges first), each spot with its aisle in front */
function perimeterRows(poly      , { pitch, slant, spotDepth: sd, aisleWidth: aisle }        )                  {
  const s = pitch + slant;
  const o = poly.length;
  const edges = poly.map((f, d) => {
    const h = sub(poly[(d + 1) % o], f);
    const p = len(h);
    const dir = v(h.x / p, h.y / p);
    return { start: f, direction: dir, length: p, inward: v(-dir.y, dir.x) };
  });
  const out                  = edges.map(({ start, direction, inward }) => ({ start, direction, inward, spotOffsets: [] }));
  const placed                                                = [];
  const order = edges.map((_, d) => d).sort((f, d) => edges[d].length - edges[f].length);
  for (const f of order) {
    const d = edges[f];
    const h = edges[(f - 1 + o) % o];
    const p = edges[(f + 1) % o];
    const longer = [d.length >= h.length, d.length > p.length];
    const from = cornerTrim(h.direction, d.direction, longer[0], sd, aisle);
    const to = d.length - cornerTrim(d.direction, p.direction, longer[1], sd, aisle);
    if (to - from < s - EPS) continue;
    const at = (T        ) => {
      const spot       = { origin: scaled(d.start, d.direction, T), alongDir: d.direction, depthDir: d.inward, width: s, depth: sd };
      const ais       = { ...spot, origin: scaled(spot.origin, d.inward, sd), depth: aisle };
      return !rectInside(poly, spot) ||
        !pointInPoly(poly, rectCenter(ais)) ||
        placed.some((P) => rectsOverlap(spot, P.spot) || rectsOverlap(spot, P.aisle) || rectsOverlap(ais, P.spot))
        ? null
        : { offset: T, spot, aisle: ais };
    };
    let S                                                = [];
    for (let T = from; T + s <= to + EPS; ) {
      const r = at(T);
      if (r) S.push(r);
      T += r ? pitch : pitch * SEARCH_STEP;
    }
    if (S.length === 0) continue;
    // centre the row in the free length when all spots stay valid
    const E = (to - (S[S.length - 1].offset + s)) / 2;
    if (E > EPS) {
      const T           = [];
      for (const { offset } of S) {
        const A = at(offset + E);
        if (!A) break;
        T.push(A);
      }
      if (T.length === S.length) S = T;
    }
    placed.push(...S);
    out[f].spotOffsets.push(...S.map(({ offset }) => offset));
  }
  for (const f of out) f.spotOffsets.sort((d, h) => d - h);
  return out;
}

/** Length kept free at a corner (the longer edge has priority; the other stops before its row + aisle) */
function cornerTrim(i    , e    , priority         , sd        , aisle        )         {
  const turn = Math.atan2(cross(i, e), dot(i, e));
  const o = Math.PI - turn;
  if (o >= Math.PI - STRAIGHT) return 0;
  const a = Math.sin(o);
  const l = Math.cos(o);
  if (priority) return l > 0 ? (sd * l) / a : 0;
  const c = (sd + aisle + sd * Math.max(0, l)) / a;
  const u = l < 0 ? ((sd + aisle) * a) / -l : Infinity;
  return Math.min(c, u);
}

/** Candidate row directions – the 8 longest edges and their perpendiculars (mod π, 1° apart) */
function directions(poly      )           {
  const e = poly
    .map((n, r) => {
      const s = sub(poly[(r + 1) % poly.length], n);
      return { length: len(s), angle: Math.atan2(s.y, s.x) };
    })
    .filter((n) => n.length >= MIN_EDGE)
    .sort((n, r) => r.length - n.length)
    .slice(0, MAX_DIRECTIONS);
  const t           = [];
  for (const n of e)
    for (const r of [n.angle, n.angle + Math.PI / 2]) {
      const s = emod(r, Math.PI);
      if (!t.some((o) => angleDiff(o, s) < DIR_DEDUPE)) t.push(s);
    }
  return t.length > 0 ? t : [0];
}
function angleDiff(i        , e        )         {
  const t = Math.abs(i - e) % Math.PI;
  return Math.min(t, Math.PI - t);
}

                                                                

/** Rows across the polygon in direction `angle`; three band positions (bottom, top, centred), best phase each */
function rowLayouts(poly      , angle        , inset        , bands                              , p        )              {
  const { pitch, slant, maxSpotsPerRow } = p;
  const l = Math.cos(angle);
  const c = Math.sin(angle);
  const u = poly.map((b) => v(b.x * l + b.y * c, -b.x * c + b.y * l));
  let f = Infinity;
  let d = -Infinity;
  for (const b of u) {
    f = Math.min(f, b.y);
    d = Math.max(d, b.y);
  }
  const h = f + inset;
  const pp = d - inset;
  const g = pp > h ? bands(pp - h) : [];
  if (g.length === 0) return [];
  const total = g[g.length - 1].to;
  return [h, pp - total, h + (pp - h - total) / 2].map((b) => {
    const S = g.map(({ from, to, frontHigh }) => {
      const P = b + from;
      const R = b + to;
      return { vLow: P, vHigh: R, frontHigh, free: freeIntervals(u, P, R, pitch + slant, inset) };
    });
    const E = Number.isFinite(maxSpotsPerRow) ? maxSpotsPerRow : 1;
    let T            = { angle, rows: [], spotCount: -1 };
    for (const { free } of S)
      for (const [A, x] of free)
        for (const P of [A, x])
          for (let R = 0; R < E; R++) {
            const j = P - R * pitch;
            const V = S.map(({ vLow, vHigh, frontHigh, free: Q }) => ({ vLow, vHigh, frontHigh, spotUs: spotsIn(Q, j, p) }));
            const q = V.reduce((Y, re) => Y + re.spotUs.length, 0);
            if (q > T.spotCount) T = { angle, rows: V, spotCount: q };
          }
    return T.spotCount > 0 ? T : { angle, rows: [], spotCount: 0 };
  });
}

/** Spot positions in the free intervals for a phase; with a max per row, gaps of slant + aisle between groups */
function spotsIn(free                    , phase        , { pitch, slant, aisleWidth, maxSpotsPerRow }        )           {
  const o           = [];
  if (!Number.isFinite(maxSpotsPerRow)) {
    for (const [c, u] of free) {
      const f = Math.ceil((c - phase) / pitch - EPS);
      const d = Math.floor((u - phase) / pitch + EPS);
      for (let h = f; h <= d; h++) o.push(phase + h * pitch);
    }
    return o;
  }
  const a = maxSpotsPerRow * pitch + slant + aisleWidth;
  const l = EPS * pitch;
  for (const [c, u] of free) {
    const f = Math.floor((u - phase) / a);
    for (let d = Math.floor((c - phase) / a); d <= f; d++)
      for (let h = 0; h < maxSpotsPerRow; h++) {
        const pp = phase + d * a + h * pitch;
        if (pp >= c - l && pp <= u + l) o.push(pp);
      }
  }
  return o;
}

const bandsFor =
  ({ spotDepth, aisleWidth }        , interior         ) =>
  (depth        ) =>
    rowBands(depth, spotDepth, aisleWidth, interior);

/** Parallel parking rows (one or two 2 m rows) */
function parallelBands(i        )            {
  return i >= 2 * PARALLEL_DEPTH - EPS
    ? [
        { from: 0, to: PARALLEL_DEPTH, frontHigh: false },
        { from: PARALLEL_DEPTH, to: 2 * PARALLEL_DEPTH, frontHigh: true },
      ]
    : i >= PARALLEL_DEPTH * FIT
      ? [{ from: 0, to: Math.min(i, PARALLEL_DEPTH), frontHigh: false }]
      : [];
}

/**
 * Rows across a depth – double rows between aisles; for the double-rows typology single rows at both outer
 * edges (reached from the aisles), inside a perimeter only double rows
 */
function rowBands(depth        , sd        , aisle        , interior         )            {
  let groups = 0;
  let rows = 0;
  for (let c = interior ? 0 : 1; c * aisle <= depth; c++) {
    const u = interior ? 2 * (c + 1) : 2 * c;
    const f = Math.min(u, Math.floor((depth - c * aisle) / sd + EPS));
    if (f > rows) {
      rows = f;
      groups = c;
    }
  }
  const o            = [];
  let a = 0;
  let l = rows;
  for (let c = 0; c <= groups && l > 0; c++) {
    if (c > 0) a += aisle;
    const u = !interior && (c === 0 || c === groups) ? 1 : 2;
    for (let f = 0; f < u && l > 0; f++, l--) {
      const d = u === 1 ? c === 0 : f === 1;
      o.push({ from: a, to: a + sd, frontHigh: d });
      a += sd;
    }
  }
  return o;
}

/** Free start positions along a row (spot fully inside, `inset` away from the boundary) */
function freeIntervals(u      , vLow        , vHigh        , spotLen        , inset        )                     {
  const s = chord(u, (vLow + vHigh) / 2, -Infinity, Infinity, false).map(([a, b]) => [a - spotLen / 2, b - spotLen / 2]                    );
  const o = inset > 0 ? 0 : TOL;
  const a = Math.max(inset - EPS, EPS);
  const l                     = [];
  for (let k = 0, f = u.length - 1; k < u.length; f = k++) {
    const d = blockedBy(u[f], u[k], o, spotLen - o, vLow + o, vHigh - o, a);
    if (d) l.push(d);
  }
  const c = o > 0 ? o - a : 0;
  return subtract(s, l)
    .map(([x, y]) => [x + c, y - c]                    )
    .filter(([x, y]) => y >= x - EPS);
}

/** X-shifts of the rect [x0,x1]×[y0,y1] for which it comes within `r` of the segment i–e */
function blockedBy(i    , e    , x0        , x1        , y0        , y1        , r        )                          {
  const a = [v(x0, y0), v(x1, y0), v(x1, y1), v(x0, y1)];
  let lo = Infinity;
  let hi = -Infinity;
  const u = (f    , d    ) => {
    const h = sweep(f, d, r);
    if (h) {
      lo = Math.min(lo, h[0]);
      hi = Math.max(hi, h[1]);
    }
  };
  for (let f = 0; f < 4; f++) {
    const d = a[f];
    const h = a[(f + 1) % 4];
    u(sub(i, d), sub(e, d));
    u(sub(i, d), sub(i, h));
    u(sub(e, d), sub(e, h));
  }
  return hi > lo ? [lo, hi] : null;
}

/** X-shifts of the origin for which the segment i–e (relative) comes within `t` */
function sweep(i    , e    , t        )                          {
  let n = Infinity;
  let r = -Infinity;
  for (const l of [i, e]) {
    if (Math.abs(l.y) >= t) continue;
    const c = Math.sqrt(t * t - l.y * l.y);
    n = Math.min(n, l.x - c);
    r = Math.max(r, l.x + c);
  }
  const s = e.x - i.x;
  const o = e.y - i.y;
  const a = Math.hypot(s, o);
  if (a > EPS) {
    const l = slab(s / a, (-i.x * s - i.y * o) / a, 0, a);
    const c = slab(o / a, (-i.x * o + i.y * s) / a, -t, t);
    if (l && c) {
      const lo = Math.max(l[0], c[0]);
      const hi = Math.min(l[1], c[1]);
      if (hi > lo) {
        n = Math.min(n, lo);
        r = Math.max(r, hi);
      }
    }
  }
  return r > n ? [n, r] : null;
}

function slab(i        , e        , t        , n        )                          {
  if (t > n) return null;
  if (Math.abs(i) < EPS) return e >= t && e <= n ? [-Infinity, Infinity] : null;
  const r = (t - e) / i;
  const s = (n - e) / i;
  return [Math.min(r, s), Math.max(r, s)];
}

function subtract(i                    , e                    )                     {
  let t = i;
  for (const [n, r] of e)
    t = t.flatMap(([s, o]) => {
      if (r <= s || n >= o) return [[s, o]                    ];
      const a                     = [];
      if (n > s) a.push([s, n]);
      if (r < o) a.push([r, o]);
      return a;
    });
  return t;
}

/** Markings of the perimeter rows (back line, slanted dividers) */
function perimeterMarkings(edges                 , { pitch, slant, spotDepth: sd }        )             {
  const r             = [];
  for (const { start, direction, inward, spotOffsets } of edges) {
    const c = (f        , d        ) => scaled(scaled(start, direction, f), inward, d);
    for (const [f, d] of spans(spotOffsets, pitch)) r.push([c(f, sd), c(d, sd)]);
    const seen = new Set        ();
    for (const f of spotOffsets)
      for (const d of [f, f + pitch]) {
        const h = Math.round(d * 1e3);
        if (!seen.has(h)) {
          seen.add(h);
          r.push([c(d + slant, 0), c(d, sd)]);
        }
      }
  }
  return r;
}

/** Markings of row layouts (front/back lines per row, dividers) */
function rowMarkings({ angle, rows }           , { pitch, slant }        )             {
  const r = Math.cos(angle);
  const s = Math.sin(angle);
  const o = (u        , f        ) => v(u * r - f * s, u * s + f * r);
  const a             = [];
  const l = new Map                                                  ();
  const c = (u        , f                  ) => {
    const d = Math.round(u * 1e3);
    const h = l.get(d) ?? { v: u, spans: [] };
    h.spans.push(f);
    l.set(d, h);
  };
  for (const { vLow, vHigh, frontHigh, spotUs } of rows) {
    const p = frontHigh ? slant : 0;
    const g = frontHigh ? 0 : slant;
    for (const [m, b] of spans(spotUs, pitch)) {
      c(vLow, [m + p, b + p]);
      c(vHigh, [m + g, b + g]);
    }
    const seen = new Set        ();
    for (const m of spotUs)
      for (const b of [m, m + pitch]) {
        const S = Math.round(b * 1e3);
        if (!seen.has(S)) {
          seen.add(S);
          a.push([o(b + p, vLow), o(b + g, vHigh)]);
        }
      }
  }
  for (const { v: u, spans: f } of l.values()) for (const [d, h] of mergeSpans(f)) a.push([o(d, u), o(h, u)]);
  return a;
}

function perimeterCenters(edges                 , { pitch, slant, spotDepth: sd }        )       {
  return edges.flatMap(({ start, direction, inward, spotOffsets }) => spotOffsets.map((l) => scaled(scaled(start, direction, l + (pitch + slant) / 2), inward, sd / 2)));
}

function rowCenters({ angle, rows }           , { pitch, slant }        )       {
  const r = Math.cos(angle);
  const s = Math.sin(angle);
  return rows.flatMap(({ vLow, vHigh, spotUs }) => {
    const c = (vLow + vHigh) / 2;
    return spotUs.map((u) => {
      const f = u + (pitch + slant) / 2;
      return v(f * r - c * s, f * s + c * r);
    });
  });
}

const spans = (i          , e        ) => mergeSpans(i.map((t) => [t, t + e]                    ));
function mergeSpans(i                    )                     {
  const e = [...i].sort((n, r) => n[0] - r[0]);
  const t                     = [];
  for (const [n, r] of e) {
    const s = t[t.length - 1];
    if (s && n <= s[1] + TOL) s[1] = Math.max(s[1], r);
    else t.push([n, r]);
  }
  return t;
}

/** Triangles at both ends of angled perimeter rows */
function endTriangles(edges                 , { pitch, slant, spotDepth: sd }        )                                          {
  if (slant < EPS) return [];
  return edges.flatMap(({ start, direction, inward, spotOffsets }) => {
    const l = (u        , f        ) => scaled(scaled(start, direction, u), inward, f);
    const c = Math.atan2(direction.y, direction.x);
    return spans(spotOffsets, pitch).flatMap(([u, f]) => [
      { triangle: [l(u, 0), l(u + slant, 0), l(u, sd)], edgeAngle: c },
      { triangle: [l(f + slant, 0), l(f + slant, sd), l(f, sd)], edgeAngle: c },
    ]);
  });
}

/** Hatching of a triangle (lines 0.5 m apart at `angle`) */
function hatch(i      , angle        )             {
  const t = Math.cos(angle);
  const n = Math.sin(angle);
  const r = i.map((c) => v(c.x * t + c.y * n, -c.x * n + c.y * t));
  const s = (c        , u        ) => v(c * t - u * n, c * n + u * t);
  const o = Math.min(...r.map(({ y }) => y));
  const a = Math.max(...r.map(({ y }) => y));
  const l             = [];
  for (let c = (Math.floor(o / HATCH_STEP) + 0.5) * HATCH_STEP; c < a; c += HATCH_STEP) {
    const u = scanline(r, c);
    if (u) l.push([s(u[0], c), s(u[1], c)]);
  }
  return l;
}

function scanline(i      , e        )                          {
  let t = Infinity;
  let n = -Infinity;
  for (let r = 0, s = i.length - 1; r < i.length; s = r++) {
    const o = i[s];
    const a = i[r];
    if (o.y > e === a.y > e) continue;
    const l = o.x + ((e - o.y) * (a.x - o.x)) / (a.y - o.y);
    t = Math.min(t, l);
    n = Math.max(n, l);
  }
  return n > t ? [t, n] : null;
}

function pointInPoly(i      , e    )          {
  let t = false;
  for (let n = 0, r = i.length - 1; n < i.length; r = n++) {
    const s = i[n];
    const o = i[r];
    if (s.y > e.y !== o.y > e.y && e.x < ((o.x - s.x) * (e.y - s.y)) / (o.y - s.y) + s.x) t = !t;
  }
  return t;
}

const rectCenter = (i      ) => scaled(scaled(i.origin, i.alongDir, i.width / 2), i.depthDir, i.depth / 2);

/** Rect inside the polygon (centre inside, no edge crossing its interior) */
function rectInside(poly      , r      )          {
  if (!pointInPoly(poly, rectCenter(r))) return false;
  const local = (n    ) => {
    const q = sub(n, r.origin);
    return v(dot(q, r.alongDir), dot(q, r.depthDir));
  };
  for (let n = 0, k = poly.length - 1; n < poly.length; k = n++) {
    const s = local(poly[k]);
    const o = local(poly[n]);
    if (segmentHitsBox(s, o, TOL, TOL, r.width - TOL, r.depth - TOL)) return false;
  }
  return true;
}

/** Liang–Barsky – does the segment i–e enter the box [t,r]×[n,s]? */
function segmentHitsBox(i    , e    , t        , n        , r        , s        )          {
  const o = e.x - i.x;
  const a = e.y - i.y;
  let l = 0;
  let c = 1;
  const u                     = [
    [-o, i.x - t],
    [o, r - i.x],
    [-a, i.y - n],
    [a, s - i.y],
  ];
  for (const [f, d] of u) {
    if (Math.abs(f) < EPS) {
      if (d < 0) return false;
      continue;
    }
    const h = d / f;
    if (f < 0) l = Math.max(l, h);
    else c = Math.min(c, h);
    if (l > c) return false;
  }
  return true;
}

/** Separating-axis overlap test of two rects */
function rectsOverlap(i      , e      )          {
  const t = (Math.hypot(i.width, i.depth) + Math.hypot(e.width, e.depth)) / 2;
  if (dist2(rectCenter(i), rectCenter(e)) >= t * t) return false;
  const n = corners(i);
  const r = corners(e);
  for (const s of [i.alongDir, i.depthDir, e.alongDir, e.depthDir]) {
    const [o, a] = project(n, s);
    const [l, c] = project(r, s);
    if (Math.min(a, c) - Math.max(o, l) <= TOL) return false;
  }
  return true;
}
function corners({ origin, alongDir, depthDir, width, depth }      )       {
  const s = v(alongDir.x * width, alongDir.y * width);
  const o = v(depthDir.x * depth, depthDir.y * depth);
  return [origin, add(origin, s), add(add(origin, s), o), add(origin, o)];
}
function project(i      , e    )                   {
  let t = Infinity;
  let n = -Infinity;
  for (const r of i) {
    const s = dot(r, e);
    t = Math.min(t, s);
    n = Math.max(n, s);
  }
  return [t, n];
}

/** Intervals of a horizontal (or vertical) line inside the polygon */
function chord(i      , e        , t        , n        , vertical         )                     {
  const s           = [];
  for (let a = 0, l = i.length - 1; a < i.length; l = a++) {
    const c = i[a];
    const u = i[l];
    const f = vertical ? c.x : c.y;
    const d = vertical ? u.x : u.y;
    if (f > e === d > e) continue;
    const h = vertical ? c.y : c.x;
    const p = vertical ? u.y : u.x;
    s.push(h + ((e - f) * (p - h)) / (d - f));
  }
  s.sort((a, l) => a - l);
  const o                     = [];
  for (let a = 0; a + 1 < s.length; a += 2) {
    const l = Math.max(s[a], t);
    const c = Math.min(s[a + 1], n);
    if (c - l > EPS) o.push([l, c]);
  }
  return o;
}

/**
 * Layout of a ground parking polygon (plan coordinates). The typology is the requested one if it fits the
 * depth of the area, otherwise the automatic one.
 */
function parkingLayout(polygon      , props               = {})                {
  const t = ccw(dedupe(polygon));
  const n = paramsOf(props);
  if (t.length < 3 || !n) return EMPTY;
  const r = narrowest(t);
  const s = typologyFor(props.typology ?? null, r.depth, n);
  const { spotDepth: o, aisleWidth: a } = n;
  const layoutOf = (m             , b        )                => {
    const S = pickLayout(m);
    return S ? { markings: rowMarkings(S, b), spotCenters: rowCenters(S, b), spotCount: S.spotCount, hatching: [] } : EMPTY;
  };
  switch (s) {
    case 'parallel':
      return layoutOf(rowLayouts(t, r.angle, 0, parallelBands, PARALLEL), PARALLEL);
    case 'single-row': {
      const m = (b        )            => (b >= o * FIT ? [{ from: 0, to: Math.min(b, o), frontHigh: true }] : []);
      return layoutOf(rowLayouts(t, r.angle, 0, m, n), n);
    }
    case 'double-rows':
      return layoutOf(rowLayouts(t, r.angle + Math.PI / 2, 0, bandsFor(n, false), n), n);
  }
  // perimeter: rows along the edges + double rows in the middle (best direction)
  const c = perimeterRows(t, n);
  const u = c.reduce((m, b) => m + b.spotOffsets.length, 0);
  const f = directions(t).flatMap((m) => rowLayouts(t, m, o + a, bandsFor(n, true), n));
  const d = pickLayout(f);
  const h = u + (d?.spotCount ?? 0);
  if (h === 0) return EMPTY;
  const p = perimeterMarkings(c, n);
  const g = perimeterCenters(c, n);
  if (d) {
    p.push(...rowMarkings(d, n));
    g.push(...rowCenters(d, n));
  }
  const hatching             = [];
  for (const { triangle: m, edgeAngle: b } of endTriangles(c, n)) {
    m.forEach((S, E) => p.push([S, m[(E + 1) % m.length]]));
    hatching.push(...hatch(m, b + HATCH_ANGLE));
  }
  return { markings: p, spotCenters: g, spotCount: h, hatching };
}

/** Typologies that fit the area (and give spots) and the automatic one */
function availableTypologies(polygon      , props               = {})                                                                      {
  const t = ccw(dedupe(polygon));
  const n = paramsOf(props);
  if (t.length < 3 || !n) return { available: [], automatic: null };
  const { depth } = narrowest(t);
  return {
    available: PARKING_TYPOLOGIES.filter((o) => fits(o, depth, n) && parkingLayout(polygon, { ...props, typology: o }).spotCount > 0),
    automatic: typologyFor(null, depth, n),
  };
}

/** Spots of a multi-storey / underground parking from its area */
const spotsFromArea = (area        , areaPerSpot        , storeys        ) => (areaPerSpot <= 0 ? 0 : (area / areaPerSpot) * storeys);

return { PARKING_TYPOLOGIES, PARKING_DEFAULTS, PARKING_ANGLES, minAisleWidth, parkingLayout, availableTypologies, spotsFromArea };
})();
