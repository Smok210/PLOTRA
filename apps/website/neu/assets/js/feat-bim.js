/* PLOTRA Funktionskarte BIM: Explosionsisometrie von Haus 2 mit anklickbaren Bauteilen.
   Geometrie aus assets/scene/bim.json (1. OG aus dem Grundriss der App, Einheit cm), gezeichnet auf Canvas 2D. */
(function () {
  'use strict';

  /* ---------- Projektion: Axonometrie, Blick von Südosten ---------- */
  var TH = Math.PI / 3, COS = Math.cos(TH), SIN = Math.sin(TH), KY = 0.5774, KZ = 0.8165;
  var GX = SIN, GY = COS;        // Bodenrichtung zum Betrachter
  var LX = COS, LY = -SIN;       // Bodenrichtung nach rechts im Bild
  var CUT = 1.1;                 // Schnitthöhe der Wände über dem Boden (m)
  var PLATE = 0.45;              // Dicke einer Geschossplatte im aufgelösten Zustand (m)
  var GAP = 4.2;                 // Abstand der Geschosse in der Explosion (m)
  var TOP = 4.5;                 // zusätzlicher Abstand über dem ausgearbeiteten Geschoss (m)
  var LIFT = 34;                 // Geschosse über dem Fokus fahren so weit nach oben (m)
  var EPS = 0.03;
  var FURN_H = { 'bett-doppel': 0.45, 'bett-einzel': 0.45, kleiderschrank: 1.1, einbauschrank: 1.1, schreibtisch: 0.75, esstisch: 0.75, stuhl: 0.45, sofa: 0.45, couchtisch: 0.4, kuechenzeile: 0.9, wc: 0.4, waschtisch: 0.85, handwaschbecken: 0.85, dusche: 0.06 };

  var pu = function (x, y) { return x * COS - y * SIN; };
  var pd = function (x, y) { return x * SIN + y * COS; };

  /* ---------- Geometrie ---------- */
  function ringOf(flat) {
    var p = [], i, a = 0;
    for (i = 0; i < flat.length; i += 2) p.push([flat[i] / 100, flat[i + 1] / 100]);
    for (i = 0; i < p.length; i++) { var q = p[(i + 1) % p.length]; a += p[i][0] * q[1] - q[0] * p[i][1]; }
    if (a < 0) p.reverse();   // einheitlicher Umlaufsinn: Außennormale einer Kante a→b ist (dy, −dx)
    return p;
  }
  function areaOf(p) { var a = 0; for (var i = 0; i < p.length; i++) { var q = p[(i + 1) % p.length]; a += p[i][0] * q[1] - q[0] * p[i][1]; } return Math.abs(a) / 2; }
  function centroid(p) { var x = 0, y = 0; for (var i = 0; i < p.length; i++) { x += p[i][0]; y += p[i][1]; } return [x / p.length, y / p.length]; }
  function inPoly(x, y, xs, ys) {
    var c = false;
    for (var i = 0, j = xs.length - 1; i < xs.length; j = i++) {
      if ((ys[i] > y) !== (ys[j] > y) && x < (xs[j] - xs[i]) * (y - ys[i]) / (ys[j] - ys[i]) + xs[i]) c = !c;
    }
    return c;
  }

  /** Prisma über einem Grundriss: Punkte, projizierte Punkte, sichtbare Seitenflächen */
  function prism(pts, z0, h, item, kind) {
    var n = pts.length, P = { pts: pts, n: n, z0: z0, h: h, item: item, kind: kind, u: [], v: [], nx: [], ny: [], faces: [], seam: [] };
    var c = centroid(pts);
    P.dep = pd(c[0], c[1]);
    for (var i = 0; i < n; i++) {
      var a = pts[i], b = pts[(i + 1) % n], dx = b[0] - a[0], dy = b[1] - a[1], L = Math.hypot(dx, dy) || 1;
      P.u.push(pu(a[0], a[1])); P.v.push(pd(a[0], a[1]) * KY);
      P.nx.push(dy / L); P.ny.push(-dx / L);
    }
    P.u0 = Math.min.apply(null, P.u); P.u1 = Math.max.apply(null, P.u);
    P.v0 = Math.min.apply(null, P.v) - KZ * (z0 + h); P.v1 = Math.max.apply(null, P.v) - KZ * z0;
    return P;
  }
  function finishFaces(P) {
    P.faces = [];
    for (var i = 0; i < P.n; i++) {
      if (P.seam[i]) continue;
      var f = P.nx[i] * GX + P.ny[i] * GY;
      if (f > 1e-6) {
        var j = (i + 1) % P.n;
        P.faces.push({ i: i, j: j, dark: P.nx[i] * LX + P.ny[i] * LY > 0, dep: (pd(P.pts[i][0], P.pts[i][1]) + pd(P.pts[j][0], P.pts[j][1])) / 2 });
      }
    }
    P.faces.sort(function (a, b) { return a.dep - b.dep; });
  }
  /** Stoß zweier Wandstücke: Kante liegt ganz auf einer Kante des anderen Stücks → keine Seitenfläche */
  function markSeams(list) {
    var onSeg = function (p, a, b) {
      var dx = b[0] - a[0], dy = b[1] - a[1], L2 = dx * dx + dy * dy;
      if (L2 < 1e-9) return false;
      var t = ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / L2;
      if (t < -0.02 || t > 1.02) return false;
      return Math.abs((p[0] - a[0]) * dy - (p[1] - a[1]) * dx) / Math.sqrt(L2) < 0.02;
    };
    for (var x = 0; x < list.length; x++) for (var y = 0; y < list.length; y++) {
      if (x === y) continue;
      var A = list[x], B = list[y];
      if (A.u0 > B.u1 + 0.5 || B.u0 > A.u1 + 0.5) continue;
      for (var i = 0; i < A.n; i++) {
        if (A.seam[i]) continue;
        var a0 = A.pts[i], a1 = A.pts[(i + 1) % A.n];
        for (var k = 0; k < B.n; k++) {
          if (A.nx[i] * B.nx[k] + A.ny[i] * B.ny[k] > -0.9) continue;   // nur gegenüberliegende Flächen
          if (onSeg(a0, B.pts[k], B.pts[(k + 1) % B.n]) && onSeg(a1, B.pts[k], B.pts[(k + 1) % B.n])) { A.seam[i] = true; break; }
        }
      }
    }
  }

  /** Trennachse zweier konvexer Grundrisse: +1 = A vor B zeichnen (B liegt näher), −1 = umgekehrt, 0 = keine Aussage */
  function sep(A, B) {
    var plus = -1e9, minus = -1e9, i, k, g, s, m;
    for (i = 0; i < A.n; i++) {
      s = A.nx[i] * GX + A.ny[i] * GY;
      if (Math.abs(s) < 0.08) continue;
      m = 1e9;
      for (k = 0; k < B.n; k++) m = Math.min(m, (B.pts[k][0] - A.pts[i][0]) * A.nx[i] + (B.pts[k][1] - A.pts[i][1]) * A.ny[i]);
      if (m > -EPS) { if (s > 0) plus = Math.max(plus, m); else minus = Math.max(minus, m); }
    }
    for (i = 0; i < B.n; i++) {
      s = B.nx[i] * GX + B.ny[i] * GY;
      if (Math.abs(s) < 0.08) continue;
      m = 1e9;
      for (k = 0; k < A.n; k++) m = Math.min(m, (A.pts[k][0] - B.pts[i][0]) * B.nx[i] + (A.pts[k][1] - B.pts[i][1]) * B.ny[i]);
      if (m > -EPS) { if (s > 0) minus = Math.max(minus, m); else plus = Math.max(plus, m); }
    }
    g = plus > -1e8; s = minus > -1e8;
    if (g && !s) return 1;
    if (s && !g) return -1;
    return 0;
  }
  /** Zeichenfolge der Prismen von hinten nach vorn (Trennachsen, dann topologisch; Rest nach Tiefe) */
  function orderPrisms(list) {
    var n = list.length, out = [], indeg = new Array(n).fill(0), adj = [], done = new Array(n).fill(false), i, j, cycles = 0;
    for (i = 0; i < n; i++) adj.push([]);
    for (i = 0; i < n; i++) for (j = i + 1; j < n; j++) {
      var A = list[i], B = list[j];
      if (A.u0 > B.u1 + 0.02 || B.u0 > A.u1 + 0.02 || A.v0 > B.v1 + 0.02 || B.v0 > A.v1 + 0.02) continue;
      var r = sep(A, B);
      if (r > 0) { adj[i].push(j); indeg[j]++; } else if (r < 0) { adj[j].push(i); indeg[i]++; }
    }
    for (var step = 0; step < n; step++) {
      var best = -1, any = -1;
      for (i = 0; i < n; i++) {
        if (done[i]) continue;
        if (any < 0 || list[i].dep < list[any].dep) any = i;
        if (indeg[i] === 0 && (best < 0 || list[i].dep < list[best].dep)) best = i;
      }
      if (best < 0) { best = any; cycles++; }
      done[best] = true; out.push(best);
      for (j = 0; j < adj[best].length; j++) indeg[adj[best][j]]--;
    }
    out.cycles = cycles;
    return out;
  }

  /* ---------- Modell aus den Daten ---------- */
  function build(data) {
    var M = { items: [], prisms: [], flats: [], decor: [], storeys: [], detail: data.detail, units: data.units, rooms: data.rooms };
    var add = function (it) { it.id = M.items.length; it.prisms = []; M.items.push(it); return it; };
    var put = function (pts, z0, h, item, kind) { var P = prism(pts, z0, h, item.id, kind); P.idx = M.prisms.length; M.prisms.push(P); item.prisms.push(P.idx); return P; };
    var thin = function (a, b, t) {   // dünner Streifen längs a→b (Türblatt)
      var dx = b[0] - a[0], dy = b[1] - a[1], L = Math.hypot(dx, dy) || 1, nx = -dy / L * t / 2, ny = dx / L * t / 2;
      var p = [[a[0] + nx, a[1] + ny], [b[0] + nx, b[1] + ny], [b[0] - nx, b[1] - ny], [a[0] - nx, a[1] - ny]], s = 0;
      for (var i = 0; i < 4; i++) { var q = p[(i + 1) % 4]; s += p[i][0] * q[1] - q[0] * p[i][1]; }
      if (s < 0) p.reverse();
      return p;
    };
    var flat = function (pts, item, kind) { var F = prism(pts, 0, 0, item.id, kind); M.flats.push(F); return F; };

    M.ring = ringOf(data.ring);
    M.area = areaOf(M.ring);
    M.plate = prism(M.ring, 0, 1, -1, 'plate');
    finishFaces(M.plate);
    var z = 0;
    data.storeys.forEach(function (h, i) { M.storeys.push({ h: h, base: z, item: add({ type: 'storey', i: i, h: h }).id }); z += h; });
    M.height = z;

    // Kern (Treppe, Aufzug): Flächen und Linien auf dem Boden
    M.coreFill = data.core.f.map(function (r) { return prism(ringOf(r), 0, 0, -1, 'core'); });
    M.corePoly = data.core.p.map(function (r) { return prism(ringOf(r), 0, 0, -1, 'core'); });
    // Trittlinien des Antrittslaufs entfallen im Plan: der Lauf steht dort in 3D
    var upPts = [];
    (data.stairs || []).forEach(function (sd) { sd.up.forEach(function (q) { for (var i = 0; i < q.length; i += 2) upPts.push([q[i], q[i + 1]]); }); });
    var onUp = function (x, y) { return upPts.some(function (u) { return Math.abs(u[0] - x) < 3 && Math.abs(u[1] - y) < 3; }); };
    M.coreLine = data.core.l.filter(function (l) { return !(onUp(l[0], l[1]) && onUp(l[2], l[3])); }).map(function (l) { return [pu(l[0] / 100, l[1] / 100), pd(l[0] / 100, l[1] / 100) * KY, pu(l[2] / 100, l[3] / 100), pd(l[2] / 100, l[3] / 100) * KY]; });

    // Treppen: Antrittslauf massiv mit Stufen, geschnitten in Schnitthöhe wie die Wände (Stufe am Schnitt gekappt);
    // der Gegenlauf (abwärts ins Geschoss darunter) liegt als Linien im Plan
    M.stairLines = [];
    (data.stairs || []).forEach(function (sd) {
      var it = add({ type: 'stair', pick: false }), hs = data.storeys[data.detail], r = hs / 2 / (sd.up.length + 1);
      sd.up.forEach(function (q, k) {
        put(ringOf(q), 0, Math.min(CUT, (k + 1) * r), it, 'stair'); // massive Stufe vom Boden, seitlich gestuft
      });
    });
    // Fassade im geschlossenen Zustand: Fenster des ausgearbeiteten Geschosses auf jeder Außenkante, Balkone je Geschoss
    var edgeOf = function (c) {
      var best = -1, bd = 1e9;
      for (var i = 0; i < M.ring.length; i++) {
        var a = M.ring[i], b = M.ring[(i + 1) % M.ring.length], dx = b[0] - a[0], dy = b[1] - a[1], L2 = dx * dx + dy * dy;
        var t = Math.max(0, Math.min(1, ((c[0] - a[0]) * dx + (c[1] - a[1]) * dy) / L2));
        var d = Math.hypot(a[0] + dx * t - c[0], a[1] + dy * t - c[1]);
        if (d < bd) { bd = d; best = i; }
      }
      return best;
    };
    var vis = {};
    M.plate.faces.forEach(function (F) { vis[F.i] = F.dark ? 2 : 1; });
    M.facWins = [];
    data.wins.forEach(function (w) {
      var q = ringOf(w.p), c = centroid(q), i = edgeOf(c);
      if (!vis[i]) return;
      var a = M.ring[i], b = M.ring[(i + 1) % M.ring.length], L = Math.hypot(b[0] - a[0], b[1] - a[1]), dx = (b[0] - a[0]) / L, dy = (b[1] - a[1]) / L, t0 = 1e9, t1 = -1e9;
      q.forEach(function (pt) { var t = (pt[0] - a[0]) * dx + (pt[1] - a[1]) * dy; t0 = Math.min(t0, t); t1 = Math.max(t1, t); });
      M.facWins.push({ a: [a[0] + dx * t0, a[1] + dy * t0], b: [a[0] + dx * t1, a[1] + dy * t1], fd: w.fd, dark: vis[i] === 2 });
    });
    M.facBalc = [];
    data.units.forEach(function (u) {
      if (!u.fs) return;
      var q = ringOf(u.fs);
      if (!vis[edgeOf(centroid(q))]) return;
      var P = prism(q, 0, 0.2, -1, 'balc'), R = prism(q, 0.2, 1.0, -1, 'rail');
      finishFaces(P); finishFaces(R);
      M.facBalc.push({ P: P, R: R });
    });
    data.rooms.forEach(function (r, i) { var it = add({ type: 'room', room: i }); it.flat = flat(ringOf(r.p), it, 'room'); });
    data.units.forEach(function (u, i) { if (u.fs) { var it = add({ type: 'balc', unit: i, a: u.fa }); put(ringOf(u.fs), -0.22, 0.22, it, 'balc'); } });
    var wallPrisms = [];
    data.walls.forEach(function (w) {
      var it = add({ type: 'wall', k: w.k, l: w.l, t: w.t, pick: w.l >= 40 });
      w.p.forEach(function (r) { wallPrisms.push(put(ringOf(r), 0, CUT, it, 'wall')); });
    });
    markSeams(wallPrisms);
    data.wins.forEach(function (w) { var it = add({ type: 'win', fd: w.fd, w: w.w, room: w.r, fs: w.fs }); put(ringOf(w.p), 0, CUT, it, w.fd ? 'glass' : 'win'); });
    data.doors.forEach(function (d) {
      var it = add({ type: 'door', k: d.k, w: d.w, rooms: d.r, sl: !!d.s });
      var h = [d.h[0] / 100, d.h[1] / 100], e = [d.e[0] / 100, d.e[1] / 100], c = [d.c[0] / 100, d.c[1] / 100];
      if (d.s) {
        d.s.forEach(function (s) { put(thin([s[0] / 100, s[1] / 100], [s[2] / 100, s[3] / 100], 0.04), 0, CUT, it, 'door'); });
      } else {
        put(thin(h, e, 0.045), 0, CUT, it, 'door');
        // Aufschlag: Kreissektor Angel → Blattende → geschlossene Lage
        var a0 = Math.atan2(e[1] - h[1], e[0] - h[0]), a1 = Math.atan2(c[1] - h[1], c[0] - h[0]), da = a1 - a0, R = Math.hypot(e[0] - h[0], e[1] - h[1]), sec = [h];
        while (da > Math.PI) da -= 2 * Math.PI;
        while (da < -Math.PI) da += 2 * Math.PI;
        for (var k = 0; k <= 8; k++) sec.push([h[0] + R * Math.cos(a0 + da * k / 8), h[1] + R * Math.sin(a0 + da * k / 8)]);
        var s = 0;
        for (k = 0; k < sec.length; k++) { var q = sec[(k + 1) % sec.length]; s += sec[k][0] * q[1] - q[0] * sec[k][1]; }
        if (s < 0) { sec.reverse(); }
        it.flat = flat(sec, it, 'swing');
      }
    });
    data.furn.forEach(function (f) {
      var it = add({ type: 'furn', t: f.t, w: f.w, d: f.d, room: f.r });
      var h = FURN_H[f.t] || 0.5, P = put(ringOf(f.p), 0, h, it, 'furn');
      P.lines = f.x.map(function (x) {
        var o = { closed: !!x[0], u: [], v: [] };
        for (var i = 1; i < x.length; i += 2) { o.u.push(pu(x[i] / 100, x[i + 1] / 100)); o.v.push(pd(x[i] / 100, x[i + 1] / 100) * KY); }
        return o;
      });
    });
    M.prisms.forEach(finishFaces);
    M.order = orderPrisms(M.prisms);
    M.pickList = M.items.filter(function (it) { return it.type !== 'room' && it.type !== 'storey' && it.type !== 'balc' && it.pick !== false; }).map(function (it) { return it.id; });
    return M;
  }

  /* ---------- Lage der Geschosse und Kamera ---------- */
  var smooth = function (a, b, x) { x = Math.max(0, Math.min(1, (x - a) / (b - a))); return x * x * (3 - 2 * x); };
  /** Unterkante, Höhe und Deckkraft eines Geschosses im Zustand e (Explosion), f (Fokus) */
  function storeyAt(M, i, e, f) {
    var s = M.storeys[i], base = s.base + e * i * GAP, alpha = 1;
    if (i > M.detail) base += e * TOP;   // über dem ausgearbeiteten Geschoss mehr Luft: der Blick fällt hinein
    if (i > M.detail) { base += f * f * LIFT; alpha = Math.pow(1 - f, 1.6); }
    else if (i < M.detail) alpha = 1 - 0.7 * f;
    return { base: base, h: s.h + (PLATE - s.h) * e, alpha: alpha };
  }
  function fitBox(M, e, f, onlyDetail) {
    var u0 = 1e9, u1 = -1e9, v0 = 1e9, v1 = -1e9, P = M.plate, i, k;
    var grow = function (Q, zlo, zhi) {
      for (k = 0; k < Q.n; k++) { u0 = Math.min(u0, Q.u[k]); u1 = Math.max(u1, Q.u[k]); v0 = Math.min(v0, Q.v[k] - KZ * zhi); v1 = Math.max(v1, Q.v[k] - KZ * zlo); }
    };
    for (i = 0; i < M.storeys.length; i++) {
      if (onlyDetail && i !== M.detail) continue;
      var st = storeyAt(M, i, e, f);
      grow(P, st.base, st.base + st.h + (i === M.detail ? CUT * e : 0));
      if (i === M.detail && e > 0.5) M.prisms.forEach(function (Q) { if (Q.kind === 'balc') grow(Q, st.base + st.h - 0.22, st.base + st.h); });
    }
    return [u0, u1, v0, v1];
  }
  /** Kamera: Maßstab s (px je m) und Verschiebung; zwischen »geschlossen«, »Explosion« und »Fokus« überblendet */
  function camFor(M, W, H, e, f) {
    var narrow = W < 520;
    var fit = function (b, l, r, t, bt) {
      var s = Math.min((W - l - r) / (b[1] - b[0]), (H - t - bt) / (b[3] - b[2]));
      return { s: s, cu: (b[0] + b[1]) / 2, cv: (b[2] + b[3]) / 2, cx: l + (W - l - r) / 2, cy: t + (H - t - bt) / 2 };
    };
    var A = fit(fitBox(M, 0, 0), 24, 24, 26, 26), B = fit(fitBox(M, 1, 0), narrow ? 46 : 60, 24, 20, 20);
    var C = fit(fitBox(M, 1, 1, true), 14, 14, narrow ? 104 : 22, 18);
    var mix = function (a, b, t) {
      return { s: Math.exp(Math.log(a.s) + (Math.log(b.s) - Math.log(a.s)) * t), cu: a.cu + (b.cu - a.cu) * t, cv: a.cv + (b.cv - a.cv) * t, cx: a.cx + (b.cx - a.cx) * t, cy: a.cy + (b.cy - a.cy) * t };
    };
    var c = mix(mix(A, B, e), C, f);
    return { s: c.s, ox: c.cx - c.s * c.cu, oy: c.cy - c.s * c.cv };
  }

  /* ---------- Treffer ---------- */
  function hitPrism(P, zb, cam, x, y) {
    // Bildpunkt → projizierte Einheiten; Deckfläche, dann sichtbare Seitenflächen
    var u = (x - cam.ox) / cam.s, v = (y - cam.oy) / cam.s, zt = zb + P.z0 + P.h, zl = zb + P.z0, i;
    var vs = [];
    for (i = 0; i < P.n; i++) vs.push(P.v[i] - KZ * zt);
    if (inPoly(u, v, P.u, vs)) return true;
    for (i = 0; i < P.faces.length; i++) {
      var F = P.faces[i];
      if (inPoly(u, v, [P.u[F.i], P.u[F.j], P.u[F.j], P.u[F.i]], [P.v[F.i] - KZ * zl, P.v[F.j] - KZ * zl, P.v[F.j] - KZ * zt, P.v[F.i] - KZ * zt])) return true;
    }
    return false;
  }
  /** Bauteil unter dem Bildpunkt (Kennung in M.items) oder −1 */
  function hit(M, cam, e, f, x, y) {
    var n = M.storeys.length, i, st, k;
    var plate = function (j) { st = storeyAt(M, j, e, f); return st.alpha > 0.3 && hitPrism({ n: M.plate.n, u: M.plate.u, v: M.plate.v, faces: M.plate.faces, z0: 0, h: st.h }, st.base, cam, x, y); };
    for (i = n - 1; i > M.detail; i--) if (plate(i)) return M.storeys[i].item;
    st = storeyAt(M, M.detail, e, f);
    if (e > 0.6) {
      var zb = st.base + st.h;
      if (f > 0.5) {
        for (k = M.order.length - 1; k >= 0; k--) { var P = M.prisms[M.order[k]]; if (M.items[P.item].pick === false) continue; if (hitPrism(P, zb, cam, x, y)) return P.item; }
        var swing = -1, room = -1;
        for (k = 0; k < M.flats.length; k++) {
          if (!hitPrism(M.flats[k], zb, cam, x, y)) continue;
          if (M.flats[k].kind === 'swing') swing = M.flats[k].item; else room = M.flats[k].item;
        }
        if (swing >= 0) return swing;
        if (room >= 0) return room;
      } else {
        for (k = 0; k < M.prisms.length; k++) if (M.prisms[k].kind === 'wall' && hitPrism(M.prisms[k], zb, cam, x, y)) return M.storeys[M.detail].item;
      }
    }
    for (i = M.detail; i >= 0; i--) if (plate(i)) return M.storeys[i].item;
    return -1;
  }

  /* ---------- Texte ---------- */
  var TXT = {
    de: {
      dec: ',', storey: ['EG', '1. OG', '2. OG', '3. OG', '4. OG', '5. OG'],
      kick: { wall: 'Wand', furn: 'Möbel', door: 'Tür', win: 'Fenster', room: 'Raum', balc: 'Freisitz', storey: 'Geschoss' },
      wall: { o: 'Außenwand', p: 'Wohnungstrennwand', c: 'Kernwand', i: 'Innenwand' },
      door: { e: 'Wohnungseingangstür', i: 'Innentür', s: 'Schiebetür' }, win: ['Fenster', 'Fenstertür'], balc: 'Balkon',
      furn: { 'bett-doppel': 'Doppelbett {w} cm', 'bett-einzel': 'Einzelbett {w} cm', kleiderschrank: 'Kleiderschrank {w} cm', einbauschrank: 'Einbauschrank', schreibtisch: 'Schreibtisch {w} cm', esstisch: 'Esstisch', stuhl: 'Stuhl', sofa: 'Sofa {w} cm', couchtisch: 'Couchtisch', kuechenzeile: 'Küchenzeile {w} cm', wc: 'WC', waschtisch: 'Waschtisch', handwaschbecken: 'Handwaschbecken', dusche: 'Dusche {w} × {d} cm' },
      len: 'Länge', thick: 'Dicke', height: 'Höhe', size: 'Maße', room: 'Raum', unit: 'Wohnung', width: 'Breite', joins: 'Verbindet', leads: 'Führt auf', area: 'Fläche', sh: 'Geschosshöhe', fa: 'Grundfläche', units: 'Wohnungen', in: 'Lage', zi: '{n}-Zi.',
      rooms: {}
    },
    en: {
      dec: '.', storey: ['Ground floor', '1st floor', '2nd floor', '3rd floor', '4th floor', '5th floor'],
      kick: { wall: 'Wall', furn: 'Furniture', door: 'Door', win: 'Window', room: 'Room', balc: 'Outdoor space', storey: 'Storey' },
      wall: { o: 'Exterior wall', p: 'Party wall', c: 'Core wall', i: 'Interior wall' },
      door: { e: 'Apartment entrance door', i: 'Interior door', s: 'Sliding door' }, win: ['Window', 'French window'], balc: 'Balcony',
      furn: { 'bett-doppel': 'Double bed {w} cm', 'bett-einzel': 'Single bed {w} cm', kleiderschrank: 'Wardrobe {w} cm', einbauschrank: 'Built-in cupboard', schreibtisch: 'Desk {w} cm', esstisch: 'Dining table', stuhl: 'Chair', sofa: 'Sofa {w} cm', couchtisch: 'Coffee table', kuechenzeile: 'Kitchen run {w} cm', wc: 'WC', waschtisch: 'Washbasin', handwaschbecken: 'Hand basin', dusche: 'Shower {w} × {d} cm' },
      len: 'Length', thick: 'Thickness', height: 'Height', size: 'Size', room: 'Room', unit: 'Apartment', width: 'Width', joins: 'Connects', leads: 'Leads to', area: 'Area', sh: 'Storey height', fa: 'Floor plate', units: 'Apartments', in: 'Location', zi: '{n}-room',
      rooms: { 'Wohnküche': 'Kitchen-living room', Diele: 'Hall', HWR: 'Utility room', Schlafen: 'Bedroom', Zimmer: 'Room', Bad: 'Bathroom', Abstellraum: 'Storage room', 'Küche': 'Kitchen', 'Wohnen/Essen': 'Living/dining' }
    }
  };
  /** Eigenschaften eines Bauteils: { kick, title, rows: [[Bezeichnung, Wert]] } */
  function describe(M, id, lang) {
    var T = TXT[lang] || TXT.de, it = M.items[id];
    var num = function (v, d) { return v.toFixed(d).replace('.', T.dec); };
    var m = function (cm) { return num(cm / 100, 2) + ' m'; };
    var roomName = function (i) { var n = M.rooms[i].n; return T.rooms[n] || n; };
    var unitOf = function (u) { return T.zi.replace('{n}', M.units[u].zi) + ' · ' + num(M.units[u].a, 1) + ' m²'; };
    var o = { kick: T.kick[it.type], title: '', rows: [] };
    if (it.type === 'wall') {
      o.title = T.wall[it.k];
      o.rows = [[T.len, m(it.l)], [T.thick, Math.round(it.t) + ' cm'], [T.height, m(M.storeys[M.detail].h * 100)]];
    } else if (it.type === 'furn') {
      var lo = Math.min(it.w, it.d), hi = Math.max(it.w, it.d), bed = it.t.indexOf('bett') === 0, w = bed ? lo : hi, d = bed ? hi : lo;
      o.title = T.furn[it.t].replace('{w}', w).replace('{d}', d);
      o.rows = [[T.size, w + ' × ' + d + ' cm']];
      if (it.room != null) o.rows.push([T.room, roomName(it.room)], [T.unit, unitOf(M.rooms[it.room].u)]);
    } else if (it.type === 'door') {
      o.title = it.sl ? T.door.s : T.door[it.k];
      o.rows = [[T.width, num(it.w, it.w % 1 ? 1 : 0) + ' cm']];
      if (it.rooms.length === 2) o.rows.push([T.joins, roomName(it.rooms[0]) + ' ↔ ' + roomName(it.rooms[1])]);
      else if (it.rooms.length === 1) o.rows.push([T.room, roomName(it.rooms[0])]);
      if (it.rooms.length) o.rows.push([T.unit, unitOf(M.rooms[it.rooms[0]].u)]);
    } else if (it.type === 'win') {
      o.title = T.win[it.fd];
      o.rows = [[T.width, m(it.w)]];
      if (it.room != null) o.rows.push([T.room, roomName(it.room)]);
      o.rows.push(it.fd ? [T.leads, T.balc] : [T.in, T.wall.o]);
    } else if (it.type === 'room') {
      var r = M.rooms[it.room];
      o.title = roomName(it.room);
      o.rows = [[T.area, num(r.a, 1) + ' m²'], [T.unit, unitOf(r.u)]];
    } else if (it.type === 'balc') {
      o.title = T.balc;
      o.rows = [[T.area, num(it.a, 1) + ' m²'], [T.unit, unitOf(it.unit)]];
    } else if (it.type === 'storey') {
      o.title = T.storey[it.i];
      o.rows = [[T.sh, m(it.h * 100)], [T.fa, Math.round(M.area) + ' m²']];
      if (it.i === M.detail) o.rows.push([T.units, String(M.units.length)]);
    }
    return o;
  }

  /* ---------- Zeichnen ---------- */
  /* Linienzeichnung: Flächen in der Farbe der Bühne (verdeckte Kanten verschwinden), feine Kanten,
     Wände im Schnitt als volle Fläche. Je eine Palette für hell und dunkel (html[data-theme]). */
  var PAL = {
    light: {
      paper: '#f9fbfb', shade: '#eef2f1',
      col: {
        plate: { top: '#f9fbfb', a: '#f9fbfb', b: '#eef2f1', line: '#5f6669' },
        wall: { top: '#22292b', a: '#f9fbfb', b: '#eef2f1', line: '#5f6669', topLine: '#22292b' },
        furn: { top: '#f9fbfb', a: '#f9fbfb', b: '#f1f4f3', line: '#93989a' },
        door: { top: '#93989a', a: '#f9fbfb', b: '#eef2f1', line: '#93989a' },
        win: { top: '#9fc4c6', a: '#f9fbfb', b: '#eef2f1', line: '#5f9699' },
        glass: { top: '#cfe2e3', a: 'rgba(159,196,198,.32)', b: 'rgba(120,170,173,.4)', line: '#5f9699' },
        balc: { top: '#f9fbfb', a: '#f9fbfb', b: '#eef2f1', line: '#93989a' },
        stair: { top: '#f9fbfb', a: '#f9fbfb', b: '#eef2f1', line: '#5f6669' },
        rail: { top: 'rgba(0,0,0,0)', a: 'rgba(159,196,198,.18)', b: 'rgba(120,170,173,.24)', line: '#93989a' },
        sel: { top: '#3e7c80', a: '#cfe2e3', b: '#9fc4c6', line: '#2c6367', topLine: '#2c6367' },
        hov: { top: '#7fb0b3', a: '#e3efef', b: '#cfe2e3', line: '#3e7c80', topLine: '#3e7c80' }
      },
      facLine: '#5f9699', facA: '#e3efef', facB: '#cfe2e3', core: '#eef2f1', coreLine: '#93989a',
      room: 'rgba(62,124,128,.12)', roomSel: 'rgba(62,124,128,.24)', acc: '#3e7c80', flat: '#c8cbcc', selDetail: '#e3efef', lab: '#5f6669', labAcc: '#2c6367'
    },
    dark: {
      paper: '#121516', shade: '#181c1d',
      col: {
        plate: { top: '#121516', a: '#121516', b: '#181c1d', line: '#6e7b78' },
        wall: { top: '#c9d1cf', a: '#121516', b: '#181c1d', line: '#6e7b78', topLine: '#c9d1cf' },
        furn: { top: '#121516', a: '#121516', b: '#16191a', line: '#5a6366' },
        door: { top: '#6e7b78', a: '#121516', b: '#181c1d', line: '#5a6366' },
        win: { top: '#3e6d70', a: '#121516', b: '#181c1d', line: '#6fa3a5' },
        glass: { top: '#1c2d2f', a: 'rgba(111,163,165,.22)', b: 'rgba(111,163,165,.3)', line: '#6fa3a5' },
        balc: { top: '#121516', a: '#121516', b: '#181c1d', line: '#5a6366' },
        stair: { top: '#121516', a: '#121516', b: '#181c1d', line: '#6e7b78' },
        rail: { top: 'rgba(0,0,0,0)', a: 'rgba(111,163,165,.12)', b: 'rgba(111,163,165,.18)', line: '#5a6366' },
        sel: { top: '#6fa3a5', a: '#24393b', b: '#1c2d2f', line: '#9fc4c6', topLine: '#9fc4c6' },
        hov: { top: '#4f8689', a: '#1c2d2f', b: '#182628', line: '#6fa3a5', topLine: '#6fa3a5' }
      },
      facLine: '#6fa3a5', facA: '#1c2d2f', facB: '#182628', core: '#181c1d', coreLine: '#5a6366',
      room: 'rgba(111,163,165,.12)', roomSel: 'rgba(111,163,165,.24)', acc: '#6fa3a5', flat: '#3a4043', selDetail: '#1c2d2f', lab: '#8a9092', labAcc: '#6fa3a5'
    }
  };
  var PX = PAL.light, COL = PX.col;
  function setPal() { PX = PAL[document.documentElement.dataset.theme === 'dark' ? 'dark' : 'light']; COL = PX.col; }
  function drawPrism(ctx, P, zb, cam, c, lw) {
    var s = cam.s, ox = cam.ox, oy = cam.oy, zl = zb + P.z0, zt = zl + P.h, i;
    ctx.lineWidth = lw; ctx.strokeStyle = c.line;
    for (i = 0; i < P.faces.length; i++) {
      var F = P.faces[i], xa = ox + s * P.u[F.i], xb = ox + s * P.u[F.j];
      ctx.beginPath();
      ctx.moveTo(xa, oy + s * (P.v[F.i] - KZ * zl)); ctx.lineTo(xb, oy + s * (P.v[F.j] - KZ * zl));
      ctx.lineTo(xb, oy + s * (P.v[F.j] - KZ * zt)); ctx.lineTo(xa, oy + s * (P.v[F.i] - KZ * zt));
      ctx.closePath();
      ctx.fillStyle = F.dark ? c.b : c.a; ctx.fill(); ctx.stroke();
    }
    ctx.beginPath();
    for (i = 0; i < P.n; i++) { var X = ox + s * P.u[i], Y = oy + s * (P.v[i] - KZ * zt); if (i) ctx.lineTo(X, Y); else ctx.moveTo(X, Y); }
    ctx.closePath();
    ctx.fillStyle = c.top; ctx.fill();
    if (c.topLine) ctx.strokeStyle = c.topLine;
    ctx.stroke();
  }
  function pathFlat(ctx, P, z, cam) {
    ctx.beginPath();
    for (var i = 0; i < P.n; i++) { var X = cam.ox + cam.s * P.u[i], Y = cam.oy + cam.s * (P.v[i] - KZ * z); if (i) ctx.lineTo(X, Y); else ctx.moveTo(X, Y); }
    ctx.closePath();
  }
  /** ein Bild: Zustand st = { e, f, sel, hov } */
  function render(ctx, M, W, H, st, lang) {
    var e = st.e, f = st.f, cam = camFor(M, W, H, e, f), n = M.storeys.length, T = TXT[lang] || TXT.de, i, k;
    var lw = Math.max(0.6, Math.min(1, cam.s / 14));
    setPal();
    ctx.clearRect(0, 0, W, H);
    ctx.lineJoin = 'round';
    var tone = function (id, base) { return id === st.sel ? COL.sel : id === st.hov ? COL.hov : base; };
    for (i = 0; i < n; i++) {
      var S = storeyAt(M, i, e, f), sid = M.storeys[i].item;
      if (S.alpha < 0.02) continue;
      ctx.globalAlpha = S.alpha;
      M.plate.h = S.h;
      var pc = tone(sid, COL.plate);
      drawPrism(ctx, M.plate, S.base, cam, pc === COL.plate ? pc : { top: i === M.detail && e > 0.6 ? PX.paper : pc.a, a: pc.a, b: pc.b, line: pc.line }, 1);
      var zt = S.base + S.h, det = i === M.detail ? smooth(0.5, 1, e) : 0;
      // Fassade: Fenster und Balkone, solange das Haus geschlossen ist
      var shut = 1 - smooth(0, 0.45, e);
      if (shut > 0.02 && pc === COL.plate) {
        ctx.globalAlpha = S.alpha * shut;
        var zl0 = S.base, wl = lw * 0.7;
        ctx.lineWidth = wl; ctx.strokeStyle = PX.facLine;
        for (k = 0; k < M.facWins.length; k++) {
          var W0 = M.facWins[k], za = zl0 + (W0.fd ? 0.1 : 0.9), zb2 = zl0 + Math.min(S.h - 0.45, 2.35);
          if (zb2 - za < 0.3) continue;
          var ua = cam.ox + cam.s * pu(W0.a[0], W0.a[1]), va = pd(W0.a[0], W0.a[1]) * KY, ub = cam.ox + cam.s * pu(W0.b[0], W0.b[1]), vb = pd(W0.b[0], W0.b[1]) * KY;
          ctx.beginPath();
          ctx.moveTo(ua, cam.oy + cam.s * (va - KZ * za)); ctx.lineTo(ub, cam.oy + cam.s * (vb - KZ * za));
          ctx.lineTo(ub, cam.oy + cam.s * (vb - KZ * zb2)); ctx.lineTo(ua, cam.oy + cam.s * (va - KZ * zb2)); ctx.closePath();
          ctx.fillStyle = W0.dark ? PX.facB : PX.facA; ctx.fill(); ctx.stroke();
        }
        if (i > 0) for (k = 0; k < M.facBalc.length; k++) {
          drawPrism(ctx, M.facBalc[k].P, zl0, cam, COL.balc, wl);
          drawPrism(ctx, M.facBalc[k].R, zl0, cam, COL.rail, wl);
        }
        ctx.globalAlpha = S.alpha;
      }
      // Kern auf jeder Platte: Treppe und Aufzug laufen durch alle Geschosse
      if (e > 0.4) {
        ctx.globalAlpha = S.alpha * smooth(0.4, 1, e) * (i === M.detail ? 1 : 0.55);
        ctx.fillStyle = PX.core; ctx.strokeStyle = PX.coreLine; ctx.lineWidth = lw * 0.8;
        for (k = 0; k < M.coreFill.length; k++) { pathFlat(ctx, M.coreFill[k], zt, cam); ctx.fill(); }
        for (k = 0; k < M.corePoly.length; k++) { pathFlat(ctx, M.corePoly[k], zt, cam); ctx.stroke(); }
        ctx.beginPath();
        for (k = 0; k < M.coreLine.length; k++) { var L = M.coreLine[k]; ctx.moveTo(cam.ox + cam.s * L[0], cam.oy + cam.s * (L[1] - KZ * zt)); ctx.lineTo(cam.ox + cam.s * L[2], cam.oy + cam.s * (L[3] - KZ * zt)); }
        ctx.globalAlpha = S.alpha * smooth(0.4, 1, e) * (i === M.detail ? 0.85 : 0.5); ctx.stroke();
        if (i === M.detail && det > 0.01) {
          // Stufen oberhalb der Schnitthöhe: gestrichelt im Plan (Konvention)
          ctx.setLineDash([3, 3]); ctx.globalAlpha = S.alpha * det * 0.8;
          for (k = 0; k < M.stairLines.length; k++) { pathFlat(ctx, M.stairLines[k], zt, cam); ctx.stroke(); }
          ctx.setLineDash([]);
        }
      }
      if (det > 0.01) {
        ctx.globalAlpha = S.alpha * det;
        // Raumflächen (nur hervorgehoben sichtbar) und Türaufschläge
        for (k = 0; k < M.flats.length; k++) {
          var F = M.flats[k], on = F.item === st.sel || F.item === st.hov;
          if (F.kind === 'room') {
            if (!on) continue;
            pathFlat(ctx, F, zt, cam); ctx.fillStyle = F.item === st.sel ? PX.roomSel : PX.room; ctx.fill();
            ctx.strokeStyle = PX.acc; ctx.lineWidth = lw; ctx.stroke();
          } else if (f > 0.3) {
            pathFlat(ctx, F, zt, cam);
            if (on) { ctx.fillStyle = F.item === st.sel ? PX.roomSel : PX.room; ctx.fill(); }
            ctx.strokeStyle = on ? PX.acc : PX.flat; ctx.lineWidth = lw * 0.7; ctx.stroke();
          }
        }
        for (k = 0; k < M.order.length; k++) {
          var P = M.prisms[M.order[k]], c = tone(P.item, COL[P.kind]);
          if (P.kind === 'win' && c === COL.win) {
            // Fenster: unten Wand, oben Glas (Brüstungshöhe nur zeichnerisch)
            var h = P.h; P.h = h * 0.72; drawPrism(ctx, P, zt, cam, COL.win, lw * 0.7);
            P.h = h * 0.28; P.z0 = h * 0.72; drawPrism(ctx, P, zt, cam, COL.glass, lw * 0.7); P.h = h; P.z0 = 0;
          } else drawPrism(ctx, P, zt, cam, c, P.kind === 'wall' ? lw * 0.8 : lw * 0.7);
          if (P.lines && f > 0.45 && cam.s > 9) {
            ctx.strokeStyle = P.item === st.sel ? PX.selDetail : PX.flat; ctx.lineWidth = lw * 0.6; ctx.beginPath();
            for (var q = 0; q < P.lines.length; q++) {
              var Ln = P.lines[q];
              for (var r = 0; r < Ln.u.length; r++) { var X = cam.ox + cam.s * Ln.u[r], Y = cam.oy + cam.s * (Ln.v[r] - KZ * (zt + P.h)); if (r) ctx.lineTo(X, Y); else ctx.moveTo(X, Y); }
              if (Ln.closed) ctx.closePath();
            }
            ctx.stroke();
          }
        }
        // Auswahl noch einmal durchscheinend obenauf: bleibt sichtbar, auch wenn ein Bauteil davorsteht
        if (st.sel >= 0 && M.items[st.sel].prisms.length && M.items[st.sel].type !== 'storey') {
          ctx.globalAlpha = S.alpha * det * 0.4;
          M.items[st.sel].prisms.forEach(function (pi) { drawPrism(ctx, M.prisms[pi], zt, cam, COL.sel, lw); });
        }
      }
      // Geschossname links neben der Platte
      var la = S.alpha * smooth(0.55, 1, e) * (1 - smooth(0, 0.5, f));
      if (la > 0.02) {
        var li = 0;
        for (k = 1; k < M.plate.n; k++) if (M.plate.u[k] < M.plate.u[li]) li = k;
        ctx.globalAlpha = la;
        ctx.font = (i === M.detail ? '600 ' : '400 ') + '11px "Funnel Sans", system-ui, sans-serif';
        ctx.textAlign = 'right'; ctx.textBaseline = 'middle';
        ctx.fillStyle = i === M.detail || sid === st.sel ? PX.labAcc : PX.lab;
        ctx.fillText(T.storey[i], cam.ox + cam.s * M.plate.u[li] - 9, cam.oy + cam.s * (M.plate.v[li] - KZ * (S.base + S.h / 2)));
      }
    }
    ctx.globalAlpha = 1;
    return cam;
  }

  /** Bildpunkt eines Bauteils (Mitte der Deckfläche) bei gegebener Kamera */
  function anchor(M, id, cam, e, f) {
    var it = M.items[id], S = storeyAt(M, M.detail, e, f), zt = S.base + S.h, P = it.prisms.length ? M.prisms[it.prisms[0]] : it.flat;
    if (it.type === 'wall') {   // längstes Stück
      it.prisms.forEach(function (pi) { if (M.prisms[pi].u1 - M.prisms[pi].u0 > P.u1 - P.u0) P = M.prisms[pi]; });
    }
    var u = 0, v = 0;
    for (var i = 0; i < P.n; i++) { u += P.u[i]; v += P.v[i]; }
    return [cam.ox + cam.s * u / P.n, cam.oy + cam.s * (v / P.n - KZ * (zt + P.z0 + P.h))];
  }
  /** Bauteile, die die Vorführung nacheinander anklickt: Wand, Möbel, Tür, Fenster – über den Plan verteilt */
  function demoPicks(M) {
    var P = M.plate, u0 = Math.min.apply(null, P.u), u1 = Math.max.apply(null, P.u), v0 = Math.min.apply(null, P.v), v1 = Math.max.apply(null, P.v);
    var cam = { s: 1, ox: 0, oy: 0 };
    var near = function (fn, x, y) {
      var best = -1, bd = 1e9;
      M.items.forEach(function (it) {
        if (!fn(it)) return;
        var a = anchor(M, it.id, cam, 0, 0), d = Math.hypot((a[0] - u0) / (u1 - u0) - x, (a[1] + KZ * (M.storeys[M.detail].base + M.storeys[M.detail].h) - v0) / (v1 - v0) - y);
        if (d < bd) { bd = d; best = it.id; }
      });
      return best;
    };
    return [
      near(function (it) { return it.type === 'wall' && it.k === 'i' && it.l >= 300 && it.l <= 650; }, 0.6, 0.42),
      near(function (it) { return it.type === 'furn' && it.t === 'bett-doppel'; }, 0.36, 0.6),
      near(function (it) { return it.type === 'door' && it.k === 'e'; }, 0.5, 0.5),
      near(function (it) { return it.type === 'win' && it.fd === 1; }, 0.75, 0.75)
    ].filter(function (i) { return i >= 0; });
  }

  var API = { build: build, orderPrisms: orderPrisms, camFor: camFor, hit: hit, describe: describe, storeyAt: storeyAt, anchor: anchor, demoPicks: demoPicks, render: render, K: { KY: KY, KZ: KZ, GX: GX, GY: GY, COS: COS, SIN: SIN } };
  if (typeof module !== 'undefined' && module.exports) { module.exports = API; return; }

  /* ---------- Karte ---------- */
  function init(root) {
    var cv = root.querySelector('canvas'), ctx = cv.getContext('2d'), stage = root.querySelector('.fb__stage');
    var info = root.querySelector('.fb__info'), cur = root.querySelector('.fb__cur'), btns = [].slice.call(root.querySelectorAll('[data-fb-v]'));
    var lang = (document.documentElement.lang || 'de').slice(0, 2) === 'en' ? 'en' : 'de';
    var reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;
    var M = null, W = 0, H = 0, dpr = 1, cam = null;
    var st = { e: reduce ? 1 : 0, f: reduce ? 1 : 0, sel: -1, hov: -1 };
    var tw = null, raf = 0, dirty = true, visible = false, hold = 0, holdTimer = 0;
    var auto = { on: false, t0: 0, k: 0, picks: [] }, target = [st.e, st.f], loading = false;
    var VIEWS = [[0, 0], [1, 0], [1, 1]];
    var ease = function (x) { return x < 0.5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2; };

    function size() {
      var w = stage.clientWidth, h = stage.clientHeight;
      if (!w || !h) return;
      dpr = Math.min(window.devicePixelRatio || 1, 2);
      W = w; H = h; cv.width = Math.round(w * dpr); cv.height = Math.round(h * dpr);
      dirty = true; kick();
    }
    function setView(e, f, dur) {
      target = [e, f];
      btns.forEach(function (b, i) { var on = VIEWS[i][0] === e && VIEWS[i][1] === f; b.classList.toggle('on', on); b.setAttribute('aria-pressed', on); });
      if (reduce || !dur) { st.e = e; st.f = f; tw = null; } else tw = { e0: st.e, f0: st.f, e1: e, f1: f, t0: performance.now(), dur: dur * 1000 };
      dirty = true; kick();
    }
    function select(id) {
      if (st.sel === id) return;
      st.sel = id; dirty = true;
      if (id < 0 || !M) { info.hidden = true; kick(); return; }
      var d = describe(M, id, lang);
      info.textContent = '';
      var k = document.createElement('span'); k.className = 'fb__kick'; k.textContent = d.kick;
      var t = document.createElement('strong'); t.textContent = d.title;
      var dl = document.createElement('dl');
      d.rows.forEach(function (r) { var a = document.createElement('dt'), b = document.createElement('dd'); a.textContent = r[0]; b.textContent = r[1]; dl.appendChild(a); dl.appendChild(b); });
      info.appendChild(k); info.appendChild(t); info.appendChild(dl);
      info.hidden = false;
      info.classList.remove('is-in'); void info.offsetWidth; info.classList.add('is-in');
      kick();
    }
    function moveCursor(x, y, show) {
      cur.style.transform = 'translate(' + x.toFixed(1) + 'px,' + y.toFixed(1) + 'px)';
      cur.classList.toggle('is-on', show);
    }
    function clickCursor() { cur.classList.remove('is-click'); void cur.offsetWidth; cur.classList.add('is-click'); }

    /* Vorführung: Zeitpunkte in Sekunden */
    function script() {
      var steps = [
        [0, function () { select(-1); moveCursor(W * 0.86, H * 0.9, false); setView(0, 0, 1.4); }],
        [2.0, function () { setView(1, 0, 2.4); }],
        [5.6, function () { setView(1, 1, 2.0); }]
      ], t = 8.0;
      auto.picks.forEach(function (id, i) {
        steps.push([t, function () { var c = camFor(M, W, H, 1, 1), a = anchor(M, id, c, 1, 1); moveCursor(a[0], a[1], true); }]);
        steps.push([t + 0.95, function () { clickCursor(); select(id); }]);
        t += i === auto.picks.length - 1 ? 3.0 : 2.5;
      });
      steps.push([t, function () { moveCursor(W * 0.86, H * 0.9, false); select(-1); }]);
      steps.push([t + 0.6, function () { auto.t0 = performance.now(); auto.k = 0; }]);
      return steps;
    }
    function startAuto() {
      if (reduce || !M || !visible || performance.now() < hold) return;
      auto.on = true; auto.t0 = performance.now(); auto.k = 0; auto.steps = script(); kick();
    }
    function stopAuto() { auto.on = false; cur.classList.remove('is-on'); }
    function userHold() {
      hold = performance.now() + 14000; stopAuto();
      clearTimeout(holdTimer); holdTimer = setTimeout(startAuto, 14050);
    }

    function frame(now) {
      raf = 0;
      if (!M || !W) return;
      if (auto.on) {
        // Zeit je Schritt neu lesen: der letzte Schritt setzt die Uhr zurück
        while (auto.on && auto.k < auto.steps.length && auto.steps[auto.k][0] <= (now - auto.t0) / 1000) { var fn = auto.steps[auto.k][1]; auto.k++; fn(); }
      }
      if (tw) {
        var x = Math.min(1, (now - tw.t0) / tw.dur), y = ease(x);
        st.e = tw.e0 + (tw.e1 - tw.e0) * y; st.f = tw.f0 + (tw.f1 - tw.f0) * y;
        if (x >= 1) tw = null;
        dirty = true;
      }
      if (dirty) {
        dirty = false;
        ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
        cam = render(ctx, M, W, H, st, lang);
      }
      if (visible && (tw || auto.on)) raf = requestAnimationFrame(frame);
    }
    function kick() { if (!raf && M && visible) raf = requestAnimationFrame(frame); }

    /* Eingabe: Bildpunkt aus dem Zeiger, auch wenn die Karte skaliert oder geneigt ist */
    function local(ev) { var r = cv.getBoundingClientRect(); return [(ev.clientX - r.left) * (W / r.width), (ev.clientY - r.top) * (H / r.height)]; }
    function pick(ev) { if (!M || !cam || tw) return -1; var p = local(ev); return hit(M, cam, st.e, st.f, p[0], p[1]); }
    root.addEventListener('pointerdown', function (ev) { if (ev.isTrusted) userHold(); });
    root.addEventListener('keydown', function (ev) { if (ev.isTrusted) userHold(); });
    cv.addEventListener('pointermove', function (ev) {
      if (ev.pointerType === 'touch') return;
      var id = pick(ev);
      if (id !== st.hov) { st.hov = id; cv.style.cursor = id >= 0 ? 'pointer' : ''; dirty = true; kick(); }
    });
    cv.addEventListener('pointerleave', function () { if (st.hov >= 0) { st.hov = -1; dirty = true; kick(); } });
    cv.addEventListener('click', function (ev) {
      if (!M) return;
      if (tw) { st.e = tw.e1; st.f = tw.f1; tw = null; cam = camFor(M, W, H, st.e, st.f); }
      var id = pick(ev);
      if (id < 0) { select(-1); return; }
      var it = M.items[id];
      if (it.type === 'storey') {
        if (st.e < 0.5) setView(1, 0, 1.6);
        else if (it.i === M.detail && st.f < 0.5) setView(1, 1, 1.4);
      }
      select(id);
    });
    cv.addEventListener('keydown', function (ev) {
      if (!M) return;
      var d = ev.key === 'ArrowRight' || ev.key === 'ArrowDown' ? 1 : ev.key === 'ArrowLeft' || ev.key === 'ArrowUp' ? -1 : 0;
      if (ev.key === 'Escape') { select(-1); return; }
      if (!d) return;
      ev.preventDefault();
      if (target[1] !== 1) setView(1, 1, 1.2);
      var L = M.pickList, i = L.indexOf(st.sel);
      select(L[(i < 0 ? (d > 0 ? 0 : L.length - 1) : i + d + L.length) % L.length]);
    });
    btns.forEach(function (b, i) {
      b.addEventListener('click', function () {
        if (VIEWS[i][1] !== 1 && st.sel >= 0 && M && M.items[st.sel].type !== 'storey') select(-1);
        setView(VIEWS[i][0], VIEWS[i][1], 1.6);
      });
    });

    function ready(data) {
      M = build(data);
      auto.picks = demoPicks(M);
      root.classList.add('is-ready');
      size();
      if (reduce) { setView(1, 1, 0); if (auto.picks.length > 1) select(auto.picks[1]); }
      else setView(0, 0, 0);
      if (visible) startAuto();
    }
    function load() {
      if (loading) return;
      loading = true;
      fetch((document.body.dataset.root || '') + 'assets/scene/bim.json').then(function (r) { if (!r.ok) throw new Error(r.status); return r.json(); }).then(ready).catch(function () { root.classList.add('is-failed'); });
    }
    if ('ResizeObserver' in window) new ResizeObserver(size).observe(stage); else window.addEventListener('resize', size);
    if ('IntersectionObserver' in window) {
      new IntersectionObserver(function (es) { if (es[0].isIntersecting) load(); }, { rootMargin: '700px 0px' }).observe(root);
      new IntersectionObserver(function (es) {
        visible = es[0].isIntersecting;
        if (visible) { dirty = true; kick(); if (!auto.on) startAuto(); } else stopAuto();
      }, { threshold: 0.3 }).observe(root);
    } else { visible = true; load(); }
    window.addEventListener('plotra:theme', function () { dirty = true; kick(); });
    document.addEventListener('visibilitychange', function () { if (document.hidden) stopAuto(); else if (visible) startAuto(); });
  }

  var boot = function () { [].forEach.call(document.querySelectorAll('[data-bim]'), init); };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot); else boot();
})();
