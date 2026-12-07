/* PLOTRA Funktionskarte „Parken“: Stellplatzwerkzeug auf einem fiktiven Grundstück.
   Rechenweg nach dem Werkzeug der App (Doppelreihen an Fahrgassen, Maße je Aufstellwinkel),
   vereinfacht: Reihenrichtungen aus den Polygonkanten, Stellplätze nur ganz innerhalb der Fläche. */
(function (root) {
  'use strict';

  /* ---------- Rechenkern (ohne DOM, mit node prüfbar) ---------- */

  // Maße je Aufstellwinkel wie in der App: Stellplatztiefe (senkrecht zur Gasse) und Fahrgassenbreite
  var ANGLES = [
    { angle: 90, depth: 5, aisle: 7.5 },
    { angle: 75, depth: 5.3, aisle: 5.2 },
    { angle: 60, depth: 5.3, aisle: 3.5 },
    { angle: 45, depth: 4.8, aisle: 3.5 },
    { angle: 30, depth: 4, aisle: 3.5 }
  ];
  var SPOT_W = 2.5;
  var EPS = 1e-6;
  var PHASES = 24;

  function inPoly(P, x, y) {
    var c = false;
    for (var i = 0, j = P.length - 1; i < P.length; j = i++) {
      var a = P[i], b = P[j];
      if ((a[1] > y) !== (b[1] > y) && x < ((b[0] - a[0]) * (y - a[1])) / (b[1] - a[1]) + a[0]) c = !c;
    }
    return c;
  }
  function orient(a, b, c) { return (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]); }
  function crosses(a, b, c, d) {
    var o1 = orient(a, b, c), o2 = orient(a, b, d), o3 = orient(c, d, a), o4 = orient(c, d, b);
    return ((o1 > 0 && o2 < 0) || (o1 < 0 && o2 > 0)) && ((o3 > 0 && o4 < 0) || (o3 < 0 && o4 > 0));
  }
  /** Viereck ganz im Polygon: um 1 cm zur Mitte geschrumpft, alle Ecken innen, keine Kante geschnitten */
  function quadInside(P, Q) {
    var cx = (Q[0][0] + Q[1][0] + Q[2][0] + Q[3][0]) / 4, cy = (Q[0][1] + Q[1][1] + Q[2][1] + Q[3][1]) / 4;
    var S = Q.map(function (p) {
      var dx = p[0] - cx, dy = p[1] - cy, l = Math.hypot(dx, dy) || 1;
      return [p[0] - (dx / l) * 0.01, p[1] - (dy / l) * 0.01];
    });
    for (var i = 0; i < 4; i++) if (!inPoly(P, S[i][0], S[i][1])) return false;
    for (i = 0; i < 4; i++)
      for (var k = 0, j = P.length - 1; k < P.length; j = k++) if (crosses(S[i], S[(i + 1) % 4], P[j], P[k])) return false;
    return true;
  }

  /** Reihen über eine Tiefe: Einzelreihen an den Rändern, Doppelreihen zwischen den Fahrgassen */
  function rowBands(depth, sd, aisle) {
    var groups = 0, rows = 0, c, u, f;
    for (c = 1; c * aisle <= depth; c++) {
      u = 2 * c;
      f = Math.min(u, Math.floor((depth - c * aisle) / sd + EPS));
      if (f > rows) { rows = f; groups = c; }
    }
    var out = [], a = 0, left = rows;
    for (c = 0; c <= groups && left > 0; c++) {
      if (c > 0) a += aisle;
      u = c === 0 || c === groups ? 1 : 2;
      for (f = 0; f < u && left > 0; f++, left--) {
        out.push({ from: a, to: a + sd, frontHigh: u === 1 ? c === 0 : f === 1 });
        a += sd;
      }
    }
    return out;
  }

  /** Reihenrichtungen: Kantenrichtungen und ihre Senkrechten, längste Kante zuerst */
  function directions(P) {
    var E = P.map(function (p, i) {
      var q = P[(i + 1) % P.length];
      return { len: Math.hypot(q[0] - p[0], q[1] - p[1]), ang: Math.atan2(q[1] - p[1], q[0] - p[0]) };
    }).sort(function (a, b) { return b.len - a.len; });
    var out = [];
    E.forEach(function (e) {
      [e.ang, e.ang + Math.PI / 2].forEach(function (t) {
        t = ((t % Math.PI) + Math.PI) % Math.PI;
        if (!out.some(function (o) { var d = Math.abs(o - t) % Math.PI; return Math.min(d, Math.PI - d) < Math.PI / 180; })) out.push(t);
      });
    });
    return out;
  }

  function chords(U, v) {
    var xs = [];
    for (var i = 0, j = U.length - 1; i < U.length; j = i++) {
      var a = U[i], b = U[j];
      if ((a[1] > v) !== (b[1] > v)) xs.push(a[0] + ((v - a[1]) * (b[0] - a[0])) / (b[1] - a[1]));
    }
    xs.sort(function (a, b) { return a - b; });
    var out = [];
    for (i = 0; i + 1 < xs.length; i += 2) out.push([xs[i], xs[i + 1]]);
    return out;
  }

  /**
   * Füllt das Polygon (Meter) mit Stellplätzen im Aufstellwinkel.
   * → { count, angle, aisle, depth, rows: [[Viereck, …], …], lanes: [[[x,y],[x,y]], …], oneWay, dir }
   */
  function layout(poly, angle) {
    var spec = ANGLES.filter(function (a) { return a.angle === angle; })[0] || ANGLES[0];
    var rad = (spec.angle * Math.PI) / 180, square = spec.angle > 90 - EPS;
    var pitch = square ? SPOT_W : SPOT_W / Math.sin(rad);
    var slant = square ? 0 : spec.depth / Math.tan(rad);
    var sd = spec.depth, aisle = spec.aisle;
    var best = null;

    directions(poly).forEach(function (t) {
      var c = Math.cos(t), s = Math.sin(t);
      var U = poly.map(function (p) { return [p[0] * c + p[1] * s, -p[0] * s + p[1] * c]; });
      var u0 = Infinity, u1 = -Infinity, v0 = Infinity, v1 = -Infinity;
      U.forEach(function (p) { u0 = Math.min(u0, p[0]); u1 = Math.max(u1, p[0]); v0 = Math.min(v0, p[1]); v1 = Math.max(v1, p[1]); });
      var bands = rowBands(v1 - v0, sd, aisle);
      if (!bands.length) return;
      var total = bands[bands.length - 1].to;
      [v0, v1 - total, v0 + (v1 - v0 - total) / 2].forEach(function (base) {
        for (var ph = 0; ph < PHASES; ph++) {
          var phase = u0 - slant - pitch + (ph * pitch) / PHASES, count = 0;
          var rows = bands.map(function (b) {
            var lo = base + b.from, hi = base + b.to, p = b.frontHigh ? slant : 0, g = b.frontHigh ? 0 : slant;
            var fv = b.frontHigh ? hi : lo, dir = b.frontHigh ? 1 : -1, spots = [];
            for (var u = phase; u < u1; u += pitch) {
              var Q = [[u + p, lo], [u + p + pitch, lo], [u + g + pitch, hi], [u + g, hi]];
              if (!quadInside(U, Q)) continue;
              // Fahrgasse vor dem Stellplatz muss in der Fläche liegen
              var m = fv + dir * aisle * 0.5;
              if (!inPoly(U, u + pitch * 0.1, m) || !inPoly(U, u + pitch * 0.5, m) || !inPoly(U, u + pitch * 0.9, m) || !inPoly(U, u + pitch * 0.5, fv + dir * aisle * 0.97)) continue;
              spots.push(Q);
            }
            count += spots.length;
            return { spots: spots, lane: fv + dir * aisle * 0.5 };
          });
          if (!best || count > best.count) best = { count: count, rows: rows, c: c, s: s, U: U, t: t };
        }
      });
    });

    var out = { count: 0, angle: spec.angle, aisle: aisle, depth: sd, width: SPOT_W, rows: [], lanes: [], oneWay: !square, dir: 0 };
    if (!best || !best.count) return out;
    var back = function (p) { return [p[0] * best.c - p[1] * best.s, p[0] * best.s + p[1] * best.c]; };
    var seen = {};
    best.rows.forEach(function (r) {
      if (!r.spots.length) return;
      out.rows.push(r.spots.map(function (Q) { return Q.map(back); }));
      var key = Math.round(r.lane * 100);
      if (seen[key]) return;
      seen[key] = 1;
      chords(best.U, r.lane).forEach(function (ch) {
        if (ch[1] - ch[0] > 3) out.lanes.push([back([ch[0], r.lane]), back([ch[1], r.lane])]);
      });
    });
    out.count = best.count;
    out.dir = best.t;
    return out;
  }

  var core = { ANGLES: ANGLES, SPOT_W: SPOT_W, layout: layout, inPoly: inPoly };
  if (typeof module !== 'undefined' && module.exports) { module.exports = core; return; }
  if (!root || !root.document) return;

  /* ---------- Darstellung ---------- */

  var doc = root.document;
  var S = 4; // Pixel je Meter, Zeichenfläche 90 × 60 m
  // Parkfläche (Meter), sechs Ecken, schräge Kanten
  var AREA = [[32, 13], [53, 9.5], [80.5, 14.5], [82.5, 39], [71, 48], [32, 49]];
  var PLOT = [[5, 52.66], [3.5, 22], [10, 6], [52, 3.5], [84, 10], [86, 50.41]];
  var AUTO = [90, 60, 45, 30, 75];

  var px = function (v) { return Math.round(v * S * 100) / 100; };
  var pts = function (P) { return P.map(function (p) { return px(p[0]) + ',' + px(p[1]); }).join(' '); };
  var path = function (P) { return 'M' + P.map(function (p) { return px(p[0]) + ' ' + px(p[1]); }).join('L') + 'Z'; };
  var cache = {};
  var layoutOf = function (a) { return cache[a] || (cache[a] = layout(AREA, a)); };

  function siteMarkup(label) {
    var trees = [[14, 50, 2.2], [22, 50.2, 1.8], [60, 51, 2], [77, 50.4, 2.2], [8, 12, 2.4], [26, 28, 1.9], [26.5, 40, 1.7]];
    return '<rect class="fp-ground" width="360" height="240"/>' +
      '<polygon class="fp-street" points="' + pts([[0, 54], [90, 51.5], [90, 60], [0, 60]]) + '"/>' +
      '<line class="fp-kerb" x1="0" y1="' + px(54) + '" x2="360" y2="' + px(51.5) + '"/>' +
      '<polygon class="fp-plot" points="' + pts(PLOT) + '"/>' +
      trees.map(function (t) { return '<g class="fp-tree"><circle cx="' + px(t[0]) + '" cy="' + px(t[1]) + '" r="' + px(t[2]) + '"/><circle cx="' + px(t[0]) + '" cy="' + px(t[1]) + '" r="' + px(t[2] * 0.45) + '"/></g>'; }).join('') +
      '<polygon class="fp-bshadow" points="' + pts([[10.2, 16.2], [24.2, 15.2], [25.6, 47.2], [11.6, 48.2]]) + '"/>' +
      '<polygon class="fp-b" points="' + pts([[9, 15], [23, 14], [24.4, 46], [10.4, 47]]) + '"/>' +
      '<line class="fp-ridge" x1="' + px(16) + '" y1="' + px(14.5) + '" x2="' + px(17.4) + '" y2="' + px(46.5) + '"/>' +
      '<g class="fp-area"><polygon points="' + pts(AREA) + '"/><polygon points="' + pts([[43, 48.6], [50, 48.5], [50.2, 52.7], [43.2, 52.9]]) + '"/></g>' +
      '<path class="fp-arrow" d="M' + px(46.6) + ' ' + px(55.2) + 'l-4 6h8z"/>' +
      '<text class="fp-lbl" x="' + px(48.6) + '" y="' + px(57.1) + '">' + label + '</text>' +
      '<g class="fp-lanes"></g><g class="fp-spots"></g>' +
      '<polyline class="fp-outline" points=""/><g class="fp-pts"></g>' +
      '<g class="fp-cur" transform="translate(-40 -40)"><path d="M0 0v13.2l3.6-3.2 2.5 5.6 2-.9-2.5-5.5h4.9z"/></g>';
  }

  function init(el) {
    var svg = el.querySelector('svg');
    if (!svg) return;
    var en = (doc.documentElement.lang || 'de').slice(0, 2) === 'en';
    var need = Number(el.getAttribute('data-need')) || 59;
    var reduce = root.matchMedia && root.matchMedia('(prefers-reduced-motion: reduce)').matches;
    svg.innerHTML = siteMarkup(el.getAttribute('data-access') || '');
    var q = function (s) { return svg.querySelector(s); };
    var gArea = q('.fp-area'), gLanes = q('.fp-lanes'), gSpots = q('.fp-spots'), outline = q('.fp-outline'), gPts = q('.fp-pts'), cur = q('.fp-cur');
    var btns = [].slice.call(el.querySelectorAll('[data-fp-a]'));
    var nEl = el.querySelector('[data-fp-n]'), aisleEl = el.querySelector('[data-fp-aisle]'), stat = el.querySelector('[data-fp-stat]');
    var gen = 0, shown = 0, angle = 90, closed = false, visible = false, pausedUntil = 0, resumeT = 0, countRaf = 0;
    var fmt = function (v) { var t = v.toFixed(1); return (en ? t : t.replace('.', ',')) + ' m'; };

    var sleep = function (ms, g) { return new Promise(function (res) { setTimeout(function () { if (g === gen) res(); }, ms); }); };
    var tween = function (ms, g, fn) {
      return new Promise(function (res) {
        var t0 = performance.now();
        (function step(t) {
          if (g !== gen) return;
          var k = Math.min(1, (t - t0) / ms), e = 1 - Math.pow(1 - k, 3);
          fn(e);
          if (k < 1) requestAnimationFrame(step); else res();
        })(t0);
      });
    };

    function setCount(n, instant) {
      cancelAnimationFrame(countRaf);
      var paint = function (v) {
        nEl.textContent = v;
      };
      stat.classList.toggle('is-ok', n >= need);
      stat.classList.toggle('is-short', n < need && n > 0);
      if (instant || reduce) { shown = n; paint(n); return; }
      var from = shown, t0 = performance.now();
      (function step(t) {
        var k = Math.min(1, (t - t0) / 700), e = 1 - Math.pow(1 - k, 3);
        shown = Math.round(from + (n - from) * e);
        paint(shown);
        if (k < 1) countRaf = requestAnimationFrame(step);
      })(t0);
    }

    function setButtons(a) {
      btns.forEach(function (b) {
        var on = Number(b.getAttribute('data-fp-a')) === a;
        b.classList.toggle('on', on);
        b.setAttribute('aria-pressed', on ? 'true' : 'false');
      });
    }

    /** Anordnung für den Winkel zeichnen; Reihen blenden gestaffelt ein */
    function build(a, instant) {
      angle = a;
      var L = layoutOf(a), html = '', i = 0, n = Math.max(1, L.count);
      var per = Math.min(16, 760 / n);
      L.rows.forEach(function (row, r) {
        html += '<g class="fp-row">';
        row.forEach(function (Q) {
          html += '<path class="fp-s" style="--d:' + Math.round(r * 70 + i * per) + 'ms" d="' + path(Q) + '"/>';
          i++;
        });
        html += '</g>';
      });
      var lanes = '';
      L.lanes.forEach(function (ln) {
        var a0 = ln[0], a1 = ln[1], dx = a1[0] - a0[0], dy = a1[1] - a0[1], len = Math.hypot(dx, dy), ux = dx / len, uy = dy / len;
        lanes += '<line class="fp-axis" x1="' + px(a0[0] + ux) + '" y1="' + px(a0[1] + uy) + '" x2="' + px(a1[0] - ux) + '" y2="' + px(a1[1] - uy) + '"/>';
        if (L.oneWay) {
          var deg = (Math.atan2(uy, ux) * 180) / Math.PI;
          for (var k = 1; k <= 2; k++) {
            var f = k / 3;
            lanes += '<path class="fp-chev" transform="translate(' + px(a0[0] + dx * f) + ' ' + px(a0[1] + dy * f) + ') rotate(' + deg.toFixed(1) + ')" d="M-2.6 -2.6L1.6 0L-2.6 2.6"/>';
          }
        }
      });
      gSpots.classList.toggle('is-instant', !!instant);
      gLanes.innerHTML = lanes;
      gSpots.innerHTML = html;
      setButtons(a);
      aisleEl.textContent = fmt(L.aisle);
      setCount(L.count, instant);
    }

    function clearLayout() {
      gSpots.innerHTML = '';
      gLanes.innerHTML = '';
    }

    function showArea(on) {
      closed = on;
      el.classList.toggle('is-closed', on);
    }

    function drawPts(n, extra) {
      var P = AREA.slice(0, n);
      outline.setAttribute('points', pts(extra ? P.concat([extra]) : n === AREA.length + 1 ? AREA.concat([AREA[0]]) : P));
      var h = '';
      for (var i = 0; i < Math.min(n, AREA.length); i++) h += '<circle cx="' + px(AREA[i][0]) + '" cy="' + px(AREA[i][1]) + '" r="2.6"/>';
      gPts.innerHTML = h;
    }

    /** Fertiger Zustand ohne Zeichenphase */
    function showStatic(a, instant) {
      gen++;
      cur.setAttribute('transform', 'translate(-40 -40)');
      el.classList.remove('is-drawing');
      drawPts(AREA.length + 1);
      showArea(true);
      build(a, instant);
    }

    function moveCur(p) { cur.setAttribute('transform', 'translate(' + px(p[0]) + ' ' + px(p[1]) + ')'); }

    async function play() {
      var g = ++gen;
      // Ausgangslage: Grundstück ohne Parkfläche
      el.classList.add('is-drawing');
      showArea(false);
      clearLayout();
      drawPts(0);
      setButtons(90);
      aisleEl.textContent = fmt(layoutOf(90).aisle);
      setCount(0, true);
      stat.classList.remove('is-ok', 'is-short');
      var from = [58, 30];
      moveCur(from);
      await sleep(450, g);
      // Polygon Punkt für Punkt
      for (var i = 0; i <= AREA.length; i++) {
        var to = AREA[i % AREA.length], f0 = from, n = i;
        await tween(i ? 400 : 520, g, function (e) {
          var p = [f0[0] + (to[0] - f0[0]) * e, f0[1] + (to[1] - f0[1]) * e];
          moveCur(p);
          if (n) drawPts(n, p);
        });
        drawPts(i < AREA.length ? i + 1 : AREA.length + 1);
        cur.classList.add('is-down');
        await sleep(110, g);
        cur.classList.remove('is-down');
        from = to;
      }
      el.classList.remove('is-drawing');
      showArea(true);
      await tween(500, g, function (e) { moveCur([AREA[0][0] - 7 * e, AREA[0][1] + 9 * e]); });
      await sleep(150, g);
      // Füllen und Winkel durchspielen
      for (var k = 0; k < AUTO.length; k++) {
        if (k) {
          var b = btns.filter(function (x) { return Number(x.getAttribute('data-fp-a')) === AUTO[k]; })[0];
          if (b) { b.classList.add('is-tap'); setTimeout(function (x) { x.classList.remove('is-tap'); }, 260, b); }
        }
        build(AUTO[k]);
        await sleep(k === AUTO.length - 1 ? 3000 : 2250, g);
      }
      if (g === gen) play();
    }

    function start() {
      if (reduce || !visible || Date.now() < pausedUntil) return;
      play();
    }

    function onUser(e) {
      if (!e.isTrusted) return;
      pausedUntil = Date.now() + 14000;
      if (!closed || el.classList.contains('is-drawing')) showStatic(angle, true); else gen++;
      clearTimeout(resumeT);
      resumeT = setTimeout(start, 14050);
    }

    btns.forEach(function (b) {
      b.addEventListener('click', function () {
        var a = Number(b.getAttribute('data-fp-a'));
        if (!closed) showStatic(a); else { gen++; build(a); }
      });
    });
    el.addEventListener('pointerdown', onUser);
    el.addEventListener('keydown', onUser);

    if (reduce || !('IntersectionObserver' in root)) {
      showStatic(90, true);
      return;
    }
    showStatic(90, true);
    new IntersectionObserver(function (es) {
      es.forEach(function (e) {
        visible = e.isIntersecting;
        if (visible) start(); else if (Date.now() >= pausedUntil) gen++;
      });
    }, { threshold: 0.35 }).observe(el);
  }

  function boot() { [].forEach.call(doc.querySelectorAll('[data-fpark]'), init); }
  if (doc.readyState === 'loading') doc.addEventListener('DOMContentLoaded', boot); else boot();
})(typeof window !== 'undefined' ? window : null);
