/**
 * Vorspiel der Skript-Sandbox: baut aus der einen Host-Funktion `__host(name, json)` die API, die das Modell sieht
 * (Dok. 88 §4). Geometrie rechnet rein in der VM; alles, was das Szenario liest oder ändert, geht an den Host.
 * Koordinaten: Meter Ost (x) / Nord (y) vom Mittelpunkt des Grundstücks – dieselben Positionen wie in get_scenario.
 */
export const PRELUDE = String.raw`
(function (g) {
  'use strict';
  var H = g.__host;
  var call = function (name, args) {
    var r = JSON.parse(H(name, JSON.stringify(args || [])));
    if (r && r.__error !== undefined) {
      var e = new Error(String(r.__error));
      e.name = r.__fatal ? 'LimitError' : 'PlotraError';
      throw e;
    }
    return r ? r.v : null;
  };

  // feste Zufallsfolge (mulberry32) und feste Zeit: gleiches Skript, gleiches Ergebnis
  var s = __SEED__ >>> 0;
  Math.random = function () {
    s = (s + 0x6d2b79f5) >>> 0;
    var t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  var FIXED = 1767225600000;
  var D = Date;
  g.Date = function (a) { return arguments.length ? new D(a) : new D(FIXED); };
  g.Date.now = function () { return FIXED; };
  g.Date.UTC = D.UTC;
  g.Date.parse = D.parse;

  var fmt = function (v) {
    if (typeof v === 'string') return v;
    try { return JSON.stringify(v); } catch (e) { return String(v); }
  };
  g.log = function () {
    var parts = [];
    for (var i = 0; i < arguments.length; i++) parts.push(fmt(arguments[i]));
    call('log', [parts.join(' ')]);
  };
  g.console = { log: g.log, info: g.log, warn: g.log, error: g.log };

  g.scene = Object.freeze({
    zones: function () { return call('scene.zones'); },
    site: function () { return call('scene.site'); },
    buildings: function (filter) { return call('scene.buildings', [filter || {}]); },
    building: function (id) { return call('scene.building', [id]); },
    stats: function () { return call('scene.stats'); },
    setbacks: function () { return call('scene.setbacks'); },
    neighbours: function (radius) { return call('scene.neighbours', [radius || 80]); },
  });

  g.build = Object.freeze({
    custom: function (input) { return call('build.custom', [input]); },
    update: function (id, patch) { return call('build.update', [id, patch || {}]); },
    remove: function (ids) { return call('build.remove', [Array.isArray(ids) ? ids : [ids]]); },
    toTower: function (id, sectionIndex, extend) { return call('build.toTower', [id, sectionIndex, extend]); },
    facade: function (idOrAll, patch) { return call('build.facade', [idOrAll, patch || {}]); },
    planUnits: function (ids, mix) { return call('build.planUnits', [ids === 'all' ? 'all' : Array.isArray(ids) ? ids : [ids], mix || null]); },
  });

  g.zone = Object.freeze({
    generate: function (input) { return call('zone.generate', [input]); },
  });

  // ---------------- Geometrie (rein rechnend) ----------------
  var P = function (p) { return { x: +p.x, y: +p.y }; };
  var geom = {
    area: function (poly) {
      var a = 0;
      for (var i = 0; i < poly.length; i++) { var p = poly[i], q = poly[(i + 1) % poly.length]; a += p.x * q.y - q.x * p.y; }
      return Math.abs(a) / 2;
    },
    centroid: function (poly) {
      var a = 0, cx = 0, cy = 0;
      for (var i = 0; i < poly.length; i++) {
        var p = poly[i], q = poly[(i + 1) % poly.length], f = p.x * q.y - q.x * p.y;
        a += f; cx += (p.x + q.x) * f; cy += (p.y + q.y) * f;
      }
      if (Math.abs(a) < 1e-9) {
        var sx = 0, sy = 0;
        for (var k = 0; k < poly.length; k++) { sx += poly[k].x; sy += poly[k].y; }
        return { x: sx / poly.length, y: sy / poly.length };
      }
      return { x: cx / (3 * a), y: cy / (3 * a) };
    },
    bbox: function (poly) {
      var b = { minX: Infinity, minY: Infinity, maxX: -Infinity, maxY: -Infinity };
      for (var i = 0; i < poly.length; i++) {
        b.minX = Math.min(b.minX, poly[i].x); b.minY = Math.min(b.minY, poly[i].y);
        b.maxX = Math.max(b.maxX, poly[i].x); b.maxY = Math.max(b.maxY, poly[i].y);
      }
      b.width = b.maxX - b.minX; b.height = b.maxY - b.minY;
      return b;
    },
    translate: function (poly, dx, dy) { return poly.map(function (p) { return { x: p.x + dx, y: p.y + dy }; }); },
    rotate: function (poly, deg, about) {
      var c = about || geom.centroid(poly), a = deg * Math.PI / 180, co = Math.cos(a), si = Math.sin(a);
      return poly.map(function (p) { var x = p.x - c.x, y = p.y - c.y; return { x: c.x + x * co - y * si, y: c.y + x * si + y * co }; });
    },
    distance: function (a, b) {
      if (!Array.isArray(a) && !Array.isArray(b)) return Math.hypot(a.x - b.x, a.y - b.y);
      var A = Array.isArray(a) ? a : [a], B = Array.isArray(b) ? b : [b];
      if (Array.isArray(a) && Array.isArray(b) && (geom.inside(a[0], b) || geom.inside(b[0], a))) return 0;
      var d = Infinity;
      var segs = function (S) { return S.length < 2 ? [[S[0], S[0]]] : S.map(function (p, i) { return [p, S[(i + 1) % S.length]]; }); };
      var pd = function (p, s) {
        var dx = s[1].x - s[0].x, dy = s[1].y - s[0].y, L = dx * dx + dy * dy || 1;
        var t = Math.max(0, Math.min(1, ((p.x - s[0].x) * dx + (p.y - s[0].y) * dy) / L));
        return Math.hypot(p.x - s[0].x - t * dx, p.y - s[0].y - t * dy);
      };
      var sb = segs(B), sa = segs(A);
      A.forEach(function (p) { sb.forEach(function (s) { d = Math.min(d, pd(p, s)); }); });
      B.forEach(function (p) { sa.forEach(function (s) { d = Math.min(d, pd(p, s)); }); });
      return d;
    },
    inside: function (pt, poly) {
      if (Array.isArray(pt)) return pt.every(function (p) { return geom.inside(p, poly); });
      var r = false;
      for (var i = 0, j = poly.length - 1; i < poly.length; j = i++) {
        var a = poly[i], b = poly[j];
        if ((a.y > pt.y) !== (b.y > pt.y) && pt.x < ((b.x - a.x) * (pt.y - a.y)) / (b.y - a.y) + a.x) r = !r;
      }
      return r;
    },
    /** Polygon um d nach außen (d > 0) oder innen (d < 0) versetzen – für konvexe und mäßig konkave Umrisse */
    offset: function (poly, d) {
      var n = poly.length, out = [], ccw = 0;
      for (var i = 0; i < n; i++) { var p = poly[i], q = poly[(i + 1) % n]; ccw += p.x * q.y - q.x * p.y; }
      var sgn = ccw > 0 ? 1 : -1;
      for (var k = 0; k < n; k++) {
        var p0 = poly[(k + n - 1) % n], p1 = poly[k], p2 = poly[(k + 1) % n];
        var e1 = { x: p1.x - p0.x, y: p1.y - p0.y }, e2 = { x: p2.x - p1.x, y: p2.y - p1.y };
        var l1 = Math.hypot(e1.x, e1.y) || 1, l2 = Math.hypot(e2.x, e2.y) || 1;
        var n1 = { x: sgn * e1.y / l1, y: -sgn * e1.x / l1 }, n2 = { x: sgn * e2.y / l2, y: -sgn * e2.x / l2 };
        var bx = n1.x + n2.x, by = n1.y + n2.y, bl = Math.hypot(bx, by) || 1;
        var cos = (n1.x * bx + n1.y * by) / bl;
        var m = d / Math.max(0.25, cos);
        out.push({ x: p1.x + bx / bl * m, y: p1.y + by / bl * m });
      }
      return out;
    },
    /** Punkt auf Kante edge (Index) bei Anteil t (0…1) */
    alongEdge: function (poly, edge, t) {
      var a = poly[((edge % poly.length) + poly.length) % poly.length], b = poly[(edge + 1) % poly.length];
      return { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t };
    },
    /** Kanten mit Länge, Richtung (Grad, gegen den Uhrzeigersinn ab Ost) und Außennormale als Himmelsrichtung */
    edges: function (poly) {
      var ccw = 0;
      for (var i = 0; i < poly.length; i++) { var p = poly[i], q = poly[(i + 1) % poly.length]; ccw += p.x * q.y - q.x * p.y; }
      var C = ['E', 'NE', 'N', 'NW', 'W', 'SW', 'S', 'SE'];
      return poly.map(function (a, i) {
        var b = poly[(i + 1) % poly.length], dx = b.x - a.x, dy = b.y - a.y;
        var nx = ccw > 0 ? dy : -dy, ny = ccw > 0 ? -dx : dx;
        var deg = Math.atan2(ny, nx) * 180 / Math.PI;
        return { index: i, from: a, to: b, length: Math.hypot(dx, dy), angle: Math.atan2(dy, dx) * 180 / Math.PI, faces: C[Math.round(((deg + 360) % 360) / 45) % 8], mid: { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 } };
      });
    },
    rect: function (cx, cy, w, h, deg) {
      var r = [{ x: cx - w / 2, y: cy - h / 2 }, { x: cx + w / 2, y: cy - h / 2 }, { x: cx + w / 2, y: cy + h / 2 }, { x: cx - w / 2, y: cy + h / 2 }];
      return deg ? geom.rotate(r, deg, { x: cx, y: cy }) : r;
    },
    point: P,
  };
  g.geom = Object.freeze(geom);

  // keine Hintertüren
  delete g.__host;
})(globalThis);
`;
