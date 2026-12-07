/* PLOTRA Funktionskarte „Parken“: Stellplatzwerkzeug auf einem fiktiven Grundstück.
   Rechnet mit dem Rechenkern der App (assets/js/parking-engine.js, erzeugt aus packages/engine/src/parking.ts):
   Anordnung umlaufend oder Doppelreihen, Aufstellwinkel mit Stellplatztiefe und Fahrgasse der App (PARKING_ANGLES),
   Darstellung in der 3D-Szene der App (assets/js/feat-3d.js): Fläche Punkt für Punkt aufspannen, Asphalt mit Markierungen
   schon beim Aufspannen (drawPreview), danach Anordnung und Winkel. Ohne WebGL derselbe Ablauf im Lageplan (SVG). */
(function (root) {
  'use strict';
  if (!root || !root.document || !root.PlotraParking) return;
  var E = root.PlotraParking;
  var doc = root.document;

  var S = 4; // Pixel je Meter, Zeichenfläche 90 × 60 m
  // Parkfläche (Meter), sechs Ecken, schräge Kanten
  var AREA = [[32, 13], [53, 9.5], [80.5, 14.5], [82.5, 39], [71, 48], [32, 49]];
  var POLY = AREA.map(function (p) { return { x: p[0], y: p[1] }; });
  var PLOT = [[5, 52.66], [3.5, 22], [10, 6], [52, 3.5], [84, 10], [86, 50.41]];
  // Ablauf: Vorgabe der App (automatisch → umlaufend, 90°), dann Doppelreihen und die Winkel
  var AUTO = [['perimeter', 90], ['double-rows', 90], ['double-rows', 75], ['double-rows', 60], ['double-rows', 45]];

  var px = function (v) { return Math.round(v * S * 100) / 100; };
  var pts = function (P) { return P.map(function (p) { return px(p[0]) + ',' + px(p[1]); }).join(' '); };
  // 3D: ebene Fläche (Plateau, 45° gedreht) östlich des Grundstücks der Szene (Ost, Nord in m), 56 × 36 m
  var AREA3 = [[28, 99], [71, 85], [49, 36], [28, 35]]; // Freifläche zwischen den Wegen, Wilsdruffer Vorstadt
  var NEED3 = 70;
  var POLY3 = AREA3.map(function (p) { return { x: p[0], y: p[1] }; });
  var AUTO3 = [['perimeter', 90], ['perimeter', 75], ['perimeter', 60], ['double-rows', 60], ['double-rows', 75]];
  var CAM3 = { x: 50, y: 63, dist: 118, az: -30, polar: 50 };
  var avail = E.availableTypologies(POLY, {});
  var cache = {};
  var gl = false; // 3D-Szene aktiv
  /** Wählen eines Winkels setzt Stellplatztiefe und Fahrgasse dieses Winkels (ParkingPanel.setAngle) */
  function layoutOf(typ, a) {
    var k = (gl ? '3' : '2') + typ + a;
    if (cache[k]) return cache[k];
    var spec = E.PARKING_ANGLES.filter(function (x) { return x.spotAngle === a; })[0] || E.PARKING_ANGLES[0];
    var props = { typology: typ, spotAngle: a, spotDepth: spec.spotDepth, aisleWidth: spec.aisleWidth, spotWidth: E.PARKING_DEFAULTS.spotWidth };
    var L = E.parkingLayout(gl ? POLY3 : POLY, props);
    L.props = props;
    L.aisle = Math.max(spec.aisleWidth, E.minAisleWidth(a));
    return (cache[k] = L);
  }

  function siteMarkup(label) {
    var trees = [[14, 50, 2.2], [22, 50.2, 1.8], [60, 51, 2], [77, 50.4, 2.2], [8, 12, 2.4], [26, 28, 1.9], [26.5, 40, 1.7]];
    return '<rect class="fp-ground" width="360" height="240"/>' +
      '<polygon class="fp-street" points="' + pts([[0, 54], [90, 51.5], [90, 60], [0, 60]]) + '"/>' +
      '<line class="fp-kerb" x1="0" y1="' + px(54) + '" x2="360" y2="' + px(51.5) + '"/>' +
      '<polygon class="fp-plot" points="' + pts(PLOT) + '"/>' +
      trees.map(function (t) { return '<g class="fp-tree"><circle cx="' + px(t[0] + 0.5) + '" cy="' + px(t[1] + 0.6) + '" r="' + px(t[2]) + '"/><circle cx="' + px(t[0]) + '" cy="' + px(t[1]) + '" r="' + px(t[2]) + '"/></g>'; }).join('') +
      '<polygon class="fp-bshadow" points="' + pts([[10.2, 16.2], [24.2, 15.2], [25.6, 47.2], [11.6, 48.2]]) + '"/>' +
      '<polygon class="fp-b" points="' + pts([[9, 15], [23, 14], [24.4, 46], [10.4, 47]]) + '"/>' +
      '<g class="fp-area"><polygon points="' + pts(AREA) + '"/><polygon points="' + pts([[43, 48.6], [50, 48.5], [50.2, 52.7], [43.2, 52.9]]) + '"/></g>' +
      '<path class="fp-arrow" d="M' + px(46.6) + ' ' + px(55.2) + 'l-4 6h8z"/>' +
      '<text class="fp-lbl" x="' + px(48.6) + '" y="' + px(57.1) + '">' + label + '</text>' +
      '<g class="fp-marks"></g>' +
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
    var gMarks = q('.fp-marks'), outline = q('.fp-outline'), gPts = q('.fp-pts'), cur = q('.fp-cur');
    var btns = [].slice.call(el.querySelectorAll('[data-fp-a]'));
    var tbtns = [].slice.call(el.querySelectorAll('[data-fp-t]'));
    tbtns.forEach(function (b) { b.hidden = avail.available.indexOf(b.getAttribute('data-fp-t')) < 0; });
    var nEl = el.querySelector('[data-fp-n]'), aisleEl = el.querySelector('[data-fp-aisle]'), stat = el.querySelector('[data-fp-stat]');
    var gen = 0, shown = 0, angle = 90, typ = avail.automatic || 'perimeter', closed = false, visible = false, pausedUntil = 0, resumeT = 0, countRaf = 0;
    var fmt = function (v) { var t = v.toFixed(1); return (en ? t : t.replace('.', ',')) + ' m'; };
    // 3D: Zustand der Zeichnung, den feat-3d.js abfragt
    var G = { n: 0, cursor: null, closed: false, typ: typ, angle: angle }, g3 = null, cur3 = null, stage = svg.parentNode;
    if (root.PlotraFeat3D && !reduce) {
      var cv = doc.createElement('canvas');
      cv.className = 'fp__gl';
      cv.setAttribute('aria-hidden', 'true');
      cur3 = doc.createElement('i');
      cur3.className = 'fp-cur3';
      cur3.setAttribute('aria-hidden', 'true');
      stage.appendChild(cv); stage.appendChild(cur3);
      var pt = function (p) { return { x: p[0], y: p[1] }; };
      g3 = root.PlotraFeat3D.attach({
        canvas: cv, cam: CAM3,
        objects: function () {
          if (!G.closed) return null;
          var L = layoutOf(G.typ, G.angle), pr = L.props;
          return [{ id: 'web-parking', type: 'parking', footprint: { type: 'polygon', polygon: POLY3 }, transformation: { position: { x: 0, y: 0 }, rotation: 0 },
            properties: { name: 'Parking 1', type: 'ground-parking', areaPerParkingSpot: 25, isVisible: true, typology: pr.typology, spotAngle: pr.spotAngle, spotDepth: pr.spotDepth, aisleWidth: pr.aisleWidth, spotWidth: pr.spotWidth } }];
        },
        draw: function () {
          if (G.closed || !G.n) return null;
          var P = AREA3.slice(0, G.n).map(pt), c = G.cursor ? pt(G.cursor) : null;
          return { points: P, cursor: c, polygon: c && P.length >= 2 ? P.concat([c]) : null, opts: { parking: true } };
        }
      });
    }
    function sync3() { if (g3) g3.update(); }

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
      stat.classList.toggle('is-ok', n >= need);
      stat.classList.toggle('is-short', n < need && n > 0);
      if (instant || reduce) { shown = n; nEl.textContent = n; return; }
      var from = shown, t0 = performance.now();
      (function step(t) {
        var k = Math.min(1, (t - t0) / 700), e = 1 - Math.pow(1 - k, 3);
        shown = Math.round(from + (n - from) * e);
        nEl.textContent = shown;
        if (k < 1) countRaf = requestAnimationFrame(step);
      })(t0);
    }

    function press(list, attr, v) {
      list.forEach(function (b) {
        var on = b.getAttribute(attr) === String(v);
        b.classList.toggle('on', on);
        b.setAttribute('aria-pressed', on ? 'true' : 'false');
      });
    }
    function tap(list, attr, v) {
      var b = list.filter(function (x) { return x.getAttribute(attr) === String(v); })[0];
      if (b) { b.classList.add('is-tap'); setTimeout(function () { b.classList.remove('is-tap'); }, 260); }
    }

    /** Markierungen der Anordnung zeichnen; sie laufen von der Zufahrt aus ein */
    function build(t, a, instant) {
      typ = t; angle = a; G.typ = t; G.angle = a; G.closed = closed; sync3();
      var L = layoutOf(t, a), html = '';
      var segs = L.markings.map(function (s) { return [s, 'fp-m']; }).concat(L.hatching.map(function (s) { return [s, 'fp-h']; }));
      var max = 1;
      segs.forEach(function (x) { var s = x[0]; x[2] = Math.hypot((s[0].x + s[1].x) / 2 - 47, (s[0].y + s[1].y) / 2 - 49); max = Math.max(max, x[2]); });
      segs.forEach(function (x) {
        var s = x[0];
        html += '<line class="' + x[1] + '" style="--d:' + Math.round((x[2] / max) * 700) + 'ms" x1="' + px(s[0].x) + '" y1="' + px(s[0].y) + '" x2="' + px(s[1].x) + '" y2="' + px(s[1].y) + '"/>';
      });
      gMarks.classList.toggle('is-instant', !!instant);
      gMarks.innerHTML = html;
      press(btns, 'data-fp-a', a);
      press(tbtns, 'data-fp-t', t);
      aisleEl.textContent = fmt(L.aisle);
      setCount(L.spotCount, instant);
    }

    function showArea(on) {
      closed = on;
      G.closed = on; sync3();
      el.classList.toggle('is-closed', on);
    }

    function drawPts(n, extra) {
      if (gl) { G.n = Math.min(n, AREA3.length); G.cursor = extra || null; sync3(); return; }
      var P = AREA.slice(0, n);
      outline.setAttribute('points', pts(extra ? P.concat([extra]) : n === AREA.length + 1 ? AREA.concat([AREA[0]]) : P));
      var h = '';
      for (var i = 0; i < Math.min(n, AREA.length); i++) h += '<rect x="' + (px(AREA[i][0]) - 2.5) + '" y="' + (px(AREA[i][1]) - 2.5) + '" width="5" height="5"/>';
      gPts.innerHTML = h;
    }

    /** Fertiger Zustand ohne Zeichenphase */
    function showStatic(t, a, instant) {
      gen++;
      cur.setAttribute('transform', 'translate(-40 -40)');
      el.classList.remove('is-drawing');
      drawPts((gl ? AREA3 : AREA).length + 1);
      showArea(true);
      build(t, a, instant);
    }

    function moveCur(p) {
      if (!gl) { cur.setAttribute('transform', 'translate(' + px(p[0]) + ' ' + px(p[1]) + ')'); return; }
      var f = g3.project({ x: p[0], y: p[1] });
      if (f) cur3.style.transform = 'translate(' + (f[0] * stage.clientWidth).toFixed(1) + 'px,' + (f[1] * stage.clientHeight).toFixed(1) + 'px)';
    }
    function press3(on) { (gl ? cur3 : cur).classList.toggle('is-down', on); }

    async function play() {
      var g = ++gen;
      // Ausgangslage: Grundstück ohne Parkfläche
      el.classList.add('is-drawing');
      showArea(false);
      gMarks.innerHTML = '';
      drawPts(0);
      press(btns, 'data-fp-a', 90);
      press(tbtns, 'data-fp-t', (gl ? AUTO3 : AUTO)[0][0]);
      aisleEl.textContent = fmt(layoutOf((gl ? AUTO3 : AUTO)[0][0], 90).aisle);
      setCount(0, true);
      stat.classList.remove('is-ok', 'is-short');
      var AR = gl ? AREA3 : AREA, AU = gl ? AUTO3 : AUTO;
      var from = gl ? [40, 60] : [58, 30];
      moveCur(from);
      await sleep(450, g);
      // Polygon Punkt für Punkt
      for (var i = 0; i <= AR.length; i++) {
        var to = AR[i % AR.length], f0 = from, n = i;
        await tween(i ? 400 : 520, g, function (e) {
          var p = [f0[0] + (to[0] - f0[0]) * e, f0[1] + (to[1] - f0[1]) * e];
          moveCur(p);
          if (n) drawPts(n, p);
        });
        drawPts(i < AR.length ? i + 1 : AR.length + 1);
        press3(true);
        await sleep(110, g);
        press3(false);
        from = to;
      }
      el.classList.remove('is-drawing');
      showArea(true);
      await tween(500, g, function (e) { moveCur([AR[0][0] - 7 * e, AR[0][1] + (gl ? -9 : 9) * e]); });
      await sleep(150, g);
      // Füllen, dann Anordnung und Winkel durchspielen
      for (var k = 0; k < AU.length; k++) {
        if (k) {
          if (AU[k][0] !== AU[k - 1][0]) tap(tbtns, 'data-fp-t', AU[k][0]);
          if (AU[k][1] !== AU[k - 1][1]) tap(btns, 'data-fp-a', AU[k][1]);
        }
        build(AU[k][0], AU[k][1]);
        await sleep(k === AU.length - 1 ? 2200 : 1250, g); // schneller durchschalten (Nutzer 7.12.)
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
      if (!closed || el.classList.contains('is-drawing')) showStatic(typ, angle, true); else gen++;
      clearTimeout(resumeT);
      resumeT = setTimeout(start, 14050);
    }

    btns.forEach(function (b) {
      b.addEventListener('click', function () {
        var a = Number(b.getAttribute('data-fp-a'));
        if (!closed) showStatic(typ, a); else { gen++; build(typ, a); }
      });
    });
    tbtns.forEach(function (b) {
      b.addEventListener('click', function () {
        var t = b.getAttribute('data-fp-t');
        if (!closed) showStatic(t, angle); else { gen++; build(t, angle); }
      });
    });
    el.addEventListener('pointerdown', onUser);
    el.addEventListener('keydown', onUser);

    showStatic(AUTO[1][0], 90, true);
    // sobald die 3D-Szene steht: Lageplan aus, Ablauf in 3D von vorn
    if (g3) g3.ready().then(function (ok) {
      if (!ok) return;
      gl = true;
      need = NEED3;
      var nb = el.querySelector('[data-fp-need]');
      if (nb) nb.textContent = NEED3;
      el.classList.add('is-3d');
      showStatic('double-rows', 90, true);
      if (visible && Date.now() >= pausedUntil) play();
    });
    if (reduce || !('IntersectionObserver' in root)) return;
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
