/**
 * Abgeknickte Trennwände im Fünfspänner (Nutzer 15.12.2026): die Trennwand verlässt den Kern gerade und knickt dann ab, um rechtwinklig
 * auf die Fassade zu treffen. Die Räume an der Fassade sollen dem Knick folgen (keine spitzen Winkel); der schiefe Übergang liegt in der
 * Diele am Kern (Nutzerentscheidung).
 *
 * Vorgehen: die Wohnung wird „aufgebogen“ geplant – im Armrahmen laufen die Trennwände gerade weiter (Platte wie bisher). Danach bildet
 * eine stückweise lineare Abbildung den aufgebogenen Umriss genau auf den echten ab:
 *  - Fassadenseite A (an Trennwand A) dreht starr um den Knickpunkt von A, Seite B ebenso um ihren Knickpunkt (gerade Wand: keine Drehung);
 *  - alles am Kern bleibt, wie es ist;
 *  - dazwischen ein Fächer aus vier Dreiecken um einen Punkt C0 in der Diele am Kern, je Dreieck affin.
 * Wände bleiben gerade und knicken höchstens an den Fächerkanten (Nutzer 15.12.2026: keine verzogenen, gebogenen Wände).
 * Die Fassade knickt an der Ecke V (stärkster Knick zwischen den Wandenden); im aufgebogenen Umriss liegt dort K, der Schnitt beider
 * aufgebogener Fassaden.
 */
type P = { x: number; y: number };

export interface BendArm {
  coreLen: number;
  coreDepth: number;
  corner?: true;
  rightWall?: true;
  partyLocal?: P[][];
  /** Umriss im Armrahmen */
  local: P[];
}

export interface Bend {
  /** aufgebogener Umriss im Armrahmen (Platte und Ränder) */
  unbent: P[];
  /** Abbildung aufgebogen → echt (Armrahmen) */
  map: (p: P) => P;
  /** Drehung an einem Punkt (aufgebogen, rad) */
  rot: (p: P) => number;
  /** Kanten des Fächers (aufgebogen): Wände und Linien werden dort geteilt */
  cuts: [P, P][];
}

const sub = (a: P, b: P): P => ({ x: a.x - b.x, y: a.y - b.y });
const add = (a: P, b: P): P => ({ x: a.x + b.x, y: a.y + b.y });
const mul = (a: P, k: number): P => ({ x: a.x * k, y: a.y * k });
const len = (a: P): number => Math.hypot(a.x, a.y);
const norm = (a: P): P => mul(a, 1 / (len(a) || 1));
const crs = (a: P, b: P): number => a.x * b.y - a.y * b.x;
const rotAbout = (p: P, c: P, t: number): P => {
  const d = sub(p, c);
  const co = Math.cos(t);
  const si = Math.sin(t);
  return { x: c.x + d.x * co - d.y * si, y: c.y + d.x * si + d.y * co };
};
const near = (a: P, b: P, e = 1e-3): boolean => Math.hypot(a.x - b.x, a.y - b.y) < e;
const area2 = (a: P, b: P, c: P): number => crs(sub(b, a), sub(c, a));
const ringArea = (r: P[]): number => r.reduce((s, q, i) => s + crs(q, r[(i + 1) % r.length]!), 0) / 2;

function inPoly(q: P, poly: P[]): boolean {
  let c = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const a = poly[i]!;
    const b = poly[j]!;
    if (a.y > q.y !== b.y > q.y && q.x < ((b.x - a.x) * (q.y - a.y)) / (b.y - a.y) + a.x) c = !c;
  }
  return c;
}
function segNear(q: P, a: P, b: P): P {
  const v = sub(b, a);
  const t = Math.max(0, Math.min(1, ((q.x - a.x) * v.x + (q.y - a.y) * v.y) / (v.x * v.x + v.y * v.y || 1)));
  return add(a, mul(v, t));
}
function polyNear(q: P, poly: P[]): P {
  let best = q;
  let bd = Infinity;
  for (let i = 0; i < poly.length; i++) {
    const r = segNear(q, poly[i]!, poly[(i + 1) % poly.length]!);
    const d = len(sub(q, r));
    if (d < bd) (bd = d), (best = r);
  }
  return best;
}
/** Strecken schneiden sich echt (ohne Endpunkte) */
function crosses(a: P, b: P, c: P, d: P): boolean {
  const d1 = area2(a, b, c);
  const d2 = area2(a, b, d);
  const d3 = area2(c, d, a);
  const d4 = area2(c, d, b);
  return d1 * d2 < -1e-9 && d3 * d4 < -1e-9;
}
/** affine Abbildung des Dreiecks (a, b, c) auf (A, B, C) */
function affine(a: P, b: P, c: P, A: P, B: P, C: P): { f: (p: P) => P; rot: number } | null {
  const u = sub(b, a);
  const v = sub(c, a);
  const det = crs(u, v);
  if (Math.abs(det) < 1e-9) return null;
  const U = sub(B, A);
  const V = sub(C, A);
  // M · u = U, M · v = V  →  M = [U V] · [u v]⁻¹
  const i11 = v.y / det;
  const i12 = -v.x / det;
  const i21 = -u.y / det;
  const i22 = u.x / det;
  const m11 = U.x * i11 + V.x * i21;
  const m12 = U.x * i12 + V.x * i22;
  const m21 = U.y * i11 + V.y * i21;
  const m22 = U.y * i12 + V.y * i22;
  return { f: (p: P): P => ({ x: A.x + m11 * (p.x - a.x) + m12 * (p.y - a.y), y: A.y + m21 * (p.x - a.x) + m22 * (p.y - a.y) }), rot: Math.atan2(m21 - m12, m11 + m22) };
}

interface Region {
  poly: P[];
  f: (p: P) => P;
  rot: number;
}

/** Gewicht der Scherung im Fächer (je rad Abweichung vom rechten Winkel) */
const W_SHEAR = 1;

/** Knickdaten eines Arms; null ohne abgeknickte Trennwand oder ohne gültigen Fächer */
export function fanBend(a: BendArm): Bend | null {
  // Streifen (Kernseite zwischen zwei Trennwänden, die zur Fassadenecke auseinanderlaufen): aufgebogen mit geraden Wänden nur halb so
  // breit wie an der Fassade – Platten und Räume dort unbrauchbar (Messung 15.12.: Ø 22 plante dann nicht mehr); der Streifen plant ohne
  // Aufbiegen
  if (!a.partyLocal?.length || (a.rightWall && !a.corner)) return null;
  const L = a.local;
  const n = L.length;
  const e = 0.02;
  // Seite A: linke Trennwand (x = 0); Seite B: untere (y = 0) bzw. beim Streifen die rechte (x = coreLen)
  const onA = (q: P): boolean => Math.abs(q.x) < e;
  const onB = (q: P): boolean => (a.rightWall ? Math.abs(q.x - a.coreLen) < e : Math.abs(q.y) < e);
  const keyA = (q: P): number => q.y;
  const keyB = (q: P): number => (a.rightWall ? q.y : q.x);
  let bentA: P[] | null = null;
  let bentB: P[] | null = null;
  for (const seg of a.partyLocal) {
    const p = seg[0]!;
    if (Math.abs(p.x) < e) bentA = seg;
    else if (a.rightWall && Math.abs(p.x - a.coreLen) < e) bentB = seg;
    else if (!a.rightWall && Math.abs(p.y) < e) bentB = seg;
  }
  if (!bentA && !bentB) return null;
  // je Seite: Drehpunkt (Knick bzw. Kernende der geraden Wand), Winkel, Fassadenende
  const side = (bent: P[] | null, on: (q: P) => boolean, key: (q: P) => number, du: P) => {
    if (bent) {
      const B = bent[0]!;
      const C = bent[1]!;
      const dt = norm(sub(C, B));
      const phi = Math.atan2(crs(du, dt), du.x * dt.x + du.y * dt.y);
      const end = L.findIndex((q) => near(q, C));
      return { B, phi, end, Cu: add(B, mul(du, len(sub(C, B)))) };
    }
    let end = -1;
    let lo = -1;
    for (let i = 0; i < n; i++) {
      if (!on(L[i]!)) continue;
      if (end < 0 || key(L[i]!) > key(L[end]!)) end = i;
      if (lo < 0 || key(L[i]!) < key(L[lo]!)) lo = i;
    }
    return end < 0 || lo < 0 ? null : { B: L[lo]!, phi: 0, end, Cu: L[end]! };
  };
  const SA = side(bentA, onA, keyA, { x: 0, y: 1 });
  const SB = side(bentB, onB, keyB, a.rightWall ? { x: 0, y: 1 } : { x: 1, y: 0 });
  if (!SA || !SB || SA.end < 0 || SB.end < 0) return null;
  const RA = (p: P): P => rotAbout(p, SA.B, SA.phi);
  const RAi = (p: P): P => rotAbout(p, SA.B, -SA.phi);
  const RB = (p: P): P => rotAbout(p, SB.B, SB.phi);
  const RBi = (p: P): P => rotAbout(p, SB.B, -SB.phi);
  // Fassadenkette von endA nach endB: die Richtung, deren Zwischenpunkte weiter vom Ursprung liegen
  const walk = (from: number, to: number, step: number): number[] => {
    const out: number[] = [];
    for (let i = (from + step + n) % n, k = 0; i !== to && k < n; i = (i + step + n) % n, k++) out.push(i);
    return out;
  };
  const fwd = walk(SA.end, SB.end, 1);
  const bwd = walk(SA.end, SB.end, -1);
  const score = (ids: number[]) => (ids.length ? ids.reduce((s, i) => s + len(L[i]!), 0) / ids.length : 0);
  const step = score(fwd) >= score(bwd) ? 1 : -1;
  const chain = step === 1 ? fwd : bwd;
  const full = [L[SA.end]!, ...chain.map((i) => L[i]!), L[SB.end]!];
  // Ecke V: der stärkste Knick der Kette; ohne Knick die Mitte der Kette (nach Länge)
  let s = -1;
  let best = 0.05;
  for (let k = 1; k + 1 < full.length; k++) {
    const u = norm(sub(full[k]!, full[k - 1]!));
    const v = norm(sub(full[k + 1]!, full[k]!));
    const t = Math.abs(Math.atan2(crs(u, v), u.x * v.x + u.y * v.y));
    if (t > best) (best = t), (s = k);
  }
  let fc = full;
  if (s < 0) {
    const lens = full.slice(1).map((q, k) => len(sub(q, full[k]!)));
    const tot = lens.reduce((x, y) => x + y, 0);
    let acc = 0;
    let k = 0;
    while (k < lens.length - 1 && acc + lens[k]! < tot / 2) acc += lens[k++]!;
    const t = (tot / 2 - acc) / (lens[k] || 1);
    const M = add(full[k]!, mul(sub(full[k + 1]!, full[k]!), t));
    fc = [...full.slice(0, k + 1), M, ...full.slice(k + 1)];
    s = k + 1;
  }
  const V = fc[s]!;
  // starre Fassadenstücke so lang wie möglich; weitet sich der Arm stark (Streifen: beide Wände knicken auseinander), passen sie
  // aufgebogen nicht nebeneinander – dann kürzer, die Mitte an der Ecke übernimmt der Fächer
  const attempt = (k: number, inward: boolean): Bend | null => {
    const d0 = (q: P): number => Math.min(1.5, 0.45 * len(sub(q, V)));
    const dq = (q: P): number => d0(q) + k * Math.max(0, len(sub(q, V)) - 1.0 - d0(q));
    const QA = add(V, mul(norm(sub(fc[s - 1]!, V)), dq(fc[s - 1]!)));
    const QB = add(V, mul(norm(sub(fc[s + 1]!, V)), dq(fc[s + 1]!)));
    const QAu = RAi(QA);
    const QBu = RBi(QB);
    // K: Schnitt der aufgebogenen Fassaden an V; parallel oder weit weg: Mitte der aufgebogenen Bilder von V
    const VAu = RAi(V);
    const VBu = RBi(V);
    let K = mul(add(QAu, QBu), 0.5);
    {
      const dA = sub(VAu, QAu);
      const dB = sub(VBu, QBu);
      const den = crs(dA, dB);
      if (Math.abs(den) > 1e-6) {
        const t = crs(sub(QBu, QAu), dB) / den;
        const X = add(QAu, mul(dA, t));
        if (t > 0 && len(sub(X, QAu)) < len(sub(VAu, QAu)) + 3 && len(sub(X, QBu)) < len(sub(VBu, QBu)) + 3) K = X;
      }
    }
    // aufgebogener Umriss: Kernseite wie echt, Wände gerade, Fassade A gedreht bis QA, K, Fassade B gedreht ab QB
    const build = (K: P): P[] => {
    const facU = [...fc.slice(1, s).map(RAi), QAu, K, QBu, ...fc.slice(s + 1, fc.length - 1).map(RBi)];
    const facIds = new Set(chain);
    const snap = (v: number, ...to: number[]): number => to.find((t) => Math.abs(v - t) < 0.01) ?? v;
    const unbent: P[] = [];
    for (let i = 0; i < n; i++) {
      if (facIds.has(i)) continue;
      if (i === SA.end) {
        unbent.push(SA.Cu);
        if (step === 1) unbent.push(...facU);
        continue;
      }
      if (i === SB.end) {
        unbent.push(SB.Cu);
        if (step === -1) unbent.push(...facU.slice().reverse());
        continue;
      }
      // Punkte des Umrisses auf die Achsen runden (Rauschen aus Welt ↔ Armrahmen); berechnete Punkte bleiben (die Bereiche nutzen sie)
      const q = L[i]!;
      unbent.push({ x: snap(q.x, 0, a.coreLen), y: snap(q.y, 0, a.coreDepth) });
    }
    return unbent;
    };
    // K so, dass der aufgebogene Umriss die Fläche des echten hat (sonst staucht der Fächer die Räume an der Ecke: Bad, Schlafen zu
    // klein); K wandert auf der Linie von der Mitte QA–QB durch den Schnittpunkt der Fassaden
    {
      const M = mul(add(QAu, QBu), 0.5);
      let d = sub(K, M);
      if (len(d) < 0.05) {
        const t = norm(sub(QBu, QAu));
        d = { x: t.y, y: -t.x };
        const out = add(M, mul(d, 0.1));
        if (inPoly(out, build(M))) d = mul(d, -1);
      }
      d = norm(d);
      const target = Math.abs(ringArea(L));
      const a0 = Math.abs(ringArea(build(M)));
      const a1 = Math.abs(ringArea(build(add(M, d))));
      const h = Math.abs(a1 - a0) > 1e-6 ? (target - a0) / (a1 - a0) : 0;
      K = add(M, mul(d, Math.max(inward ? -0.45 * len(sub(QBu, QAu)) : 0, Math.min(h, len(sub(K, M)) + 3))));
    }
    const unbent = build(K);
    const sgn = Math.sign(ringArea(unbent)) || 1;
    // starre Fassadenseiten (aufgebogen)
    const farA = [SA.B, SA.Cu, ...fc.slice(1, s).map(RAi), QAu];
    const farB = [SB.B, SB.Cu, ...fc.slice(s + 1, fc.length - 1).map(RBi), QBu];
    // Fächerpunkt C0: im Umriss, außerhalb der starren Seiten, Fächer in beiden Fassungen gleich orientiert; bester kleinster Winkel,
    // bei Gleichstand nah am Kern (Diele)
    const core = a.corner ? { x: a.coreLen, y: a.coreDepth } : a.rightWall ? { x: a.coreLen / 2, y: a.coreDepth } : { x: a.coreLen, y: 0 };
    const inside = (q: P): boolean => inPoly(q, unbent);
    const segInside = (p: P, q: P): boolean => {
      for (let k = 1; k < 10; k++) if (!inside(add(p, mul(sub(q, p), k / 10)))) return false;
      for (let i = 0; i < unbent.length; i++) if (crosses(p, q, unbent[i]!, unbent[(i + 1) % unbent.length]!)) return false;
      return true;
    };
    const minAng = (t: P[]): number => {
      let m = Math.PI;
      for (let k = 0; k < 3; k++) {
        const o = t[k]!;
        const u = norm(sub(t[(k + 1) % 3]!, o));
        const v = norm(sub(t[(k + 2) % 3]!, o));
        m = Math.min(m, Math.acos(Math.max(-1, Math.min(1, u.x * v.x + u.y * v.y))));
      }
      return m;
    };
    const fanU = [SA.B, QAu, K, QBu, SB.B];
    const fanR = [SA.B, QA, V, QB, SB.B];
    // Umlaufsinn des Fächers: von A nach B wie der Umriss oder gegen ihn
    const xs = unbent.map((q) => q.x);
    const ys = unbent.map((q) => q.y);
    let C0: P | null = null;
    let bestWarp = 0;
    let bestCost = Infinity;
    for (const dir of [1, -1])
      for (let x = Math.min(...xs) + 0.25; x < Math.max(...xs); x += 0.25)
        for (let y = Math.min(...ys) + 0.25; y < Math.max(...ys); y += 0.25) {
          const c = { x, y };
          if (!inside(c) || inPoly(c, farA) || inPoly(c, farB)) continue;
          let ok = true;
          let ang = Math.PI;
          let warpCost = 0;
          let shear = 0;
          for (let k = 0; k < 4 && ok; k++) {
            const au = area2(c, fanU[k]!, fanU[k + 1]!) * dir;
            const ar = area2(c, fanR[k]!, fanR[k + 1]!) * dir;
            if (au < 0.04 || ar < 0.04) ok = false;
            else ang = Math.min(ang, minAng([c, fanU[k]!, fanU[k + 1]!]), minAng([c, fanR[k]!, fanR[k + 1]!]));
            if (ok) warpCost = Math.max(warpCost, Math.abs(Math.log(ar / au)));
            // Scherung: rechte Winkel der aufgebogenen Platte (Wände längs x/y) bleiben möglichst rechte Winkel (Fünfeck Ø 26 15.12.2026:
            // Räume mit 60–64° im Fächer)
            if (ok) {
              const af = affine(c, fanU[k]!, fanU[k + 1]!, c, fanR[k]!, fanR[k + 1]!);
              if (af) {
                const o = af.f(c);
                const ax = sub(af.f(add(c, { x: 1, y: 0 })), o);
                const ay = sub(af.f(add(c, { x: 0, y: 1 })), o);
                const cs = (ax.x * ay.x + ax.y * ay.y) / ((len(ax) * len(ay)) || 1);
                shear = Math.max(shear, Math.abs(Math.asin(Math.max(-1, Math.min(1, cs)))));
              }
            }
          }
          if (!ok) continue;
          if (!fanU.every((q) => segInside(c, q))) continue;
          // Winkel und Flächentreue: ein Dreieck, das stark staucht oder dehnt, verzerrt die Räume darüber
          const cost = -ang + 0.05 * len(sub(c, core)) + 0.6 * warpCost + W_SHEAR * shear;
          if (cost < bestCost) (bestCost = cost), (C0 = c), (bestWarp = warpCost);
        }
    void sgn;
    // Fächer, der die Fläche mehr als 2,5-fach dehnt oder staucht (Streifen, dessen Wände weit auseinanderlaufen): lieber ohne Aufbiegen planen
    if (C0 && bestWarp > Math.log(2.5)) return null;
    if (!C0) return null;
    const c0 = C0;
    const regions: Region[] = [
      { poly: farA, f: RA, rot: SA.phi },
      { poly: farB, f: RB, rot: SB.phi },
    ];
    for (let k = 0; k < 4; k++) {
      const af = affine(c0, fanU[k]!, fanU[k + 1]!, c0, fanR[k]!, fanR[k + 1]!);
      if (!af) return null;
      regions.push({ poly: [c0, fanU[k]!, fanU[k + 1]!], f: af.f, rot: af.rot });
    }
    const ident: Region = { poly: unbent, f: (p) => p, rot: 0 };
    const cx = unbent.reduce((t, u) => t + u.x, 0) / unbent.length;
    const cy = unbent.reduce((t, u) => t + u.y, 0) / unbent.length;
    const regionOf = (p: P): Region => {
      // außerhalb des Umrisses: wie der nächste Randpunkt (etwas nach innen)
      let q = p;
      if (!inside(q)) {
        const r = polyNear(p, unbent);
        q = add(r, mul(norm(sub({ x: cx, y: cy }, r)), 1e-3));
      }
      for (const rg of regions) if (inPoly(q, rg.poly)) return rg;
      // auf einer Kante zwischen zwei Bereichen: der nächste Bereich (stetig, beide stimmen dort überein)
      let bestR = ident;
      let bd = 2e-3;
      for (const rg of regions) {
        const d = len(sub(q, polyNear(q, rg.poly)));
        if (d < bd) (bd = d), (bestR = rg);
      }
      return bestR;
    };
    const map = (p: P): P => regionOf(p).f(p);
    const rot = (p: P): number => regionOf(p).rot;
    const cuts: [P, P][] = [[SA.B, QAu], [SB.B, QBu], ...fanU.map((q): [P, P] => [c0, q])];
    return { unbent, map, rot, cuts };
  };
  // ohne Kerbe an der Ecke (die Randabbildung Platte → Umriss verträgt keine einspringende Ecke; Messung 15.12.: bis 6 m daneben)
  for (const inward of [false])
    for (const k of [0, 0.2, 0.4, 0.6, 0.8, 1]) {
      const r = attempt(k, inward);
      if (r) return r;
    }
  return null;
}

/** Randabbildung mit Knick: erst die Platte auf den aufgebogenen Umriss, dann aufbiegen rückgängig */
export function bendWarp<W extends ((p: P) => P) & { interior?: (p: P) => P; poly?: unknown; rotAt?: (c: P) => number; cuts?: [P, P][] }>(base: W, b: Bend): W {
  const f = ((p: P): P => b.map(base(p))) as W;
  Object.assign(f, base);
  if (base.interior) f.interior = (p: P): P => b.map(base.interior!(p));
  if (typeof base.poly === 'function') {
    const bp = base.poly as (pts: P[], closed: boolean) => P[];
    f.poly = ((pts: P[], closed: boolean): P[] => bp(pts, closed).map(b.map)) as W['poly'];
  }
  const r0 = base.rotAt;
  f.rotAt = (c: P): number => (r0 ? r0(c) : 0) + b.rot(base.interior ? base.interior(c) : base(c));
  // Fächerkanten in Plattenkoordinaten (Platte ≈ aufgebogener Umriss; Enden über die Umkehrung der Randabbildung)
  const inv = (q: P): P => {
    let p = q;
    for (let k = 0; k < 30; k++) {
      const d = sub(q, base(p));
      if (len(d) < 1e-5) break;
      p = add(p, d);
    }
    return p;
  };
  f.cuts = [...(base.cuts ?? []), ...b.cuts.map(([p, q]): [P, P] => [inv(p), inv(q)])];
  return f;
}
