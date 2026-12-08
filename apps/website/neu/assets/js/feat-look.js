/* Funktionskarten „Fassaden“ und „Vegetation und Gelände“.
   Beide Karten zeichnen in SVG und rechnen ihre Kennzahlen aus der gezeichneten Geometrie.
   Werte und Regeln folgen der App: Fassadenordnungen und Stile (facadeOrders.ts, facadeDesign.ts),
   Baumreihe (vegetation.ts: pointsAlong), Geländemodellierung (terrainMod.ts: Plateau, Böschung 1 : n, Massenbilanz). */
(() => {
  'use strict';
  const NS = 'http://www.w3.org/2000/svg';
  const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const el = (name, attrs, parent) => {
    const n = document.createElementNS(NS, name);
    for (const k in attrs) n.setAttribute(k, attrs[k]);
    if (parent) parent.appendChild(n);
    return n;
  };
  const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
  const ease = (t) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);
  const f2 = (v) => (Math.round(v * 100) / 100).toString();
  const labels = (root) => { try { return JSON.parse(root.dataset.flT || '{}'); } catch (e) { return {}; } };
  let uid = 0;

  /* ---------- Ablauf: Schritte, Zeiger, Pause nach Nutzereingabe ---------- */
  function player(root, opts) {
    const cur = document.createElement('i');
    cur.className = 'fl-cur';
    cur.setAttribute('aria-hidden', 'true');
    root.appendChild(cur);
    let steps = [], idx = 0, timer = 0, hold = 0, visible = false;
    const rafs = new Set();
    let fresh = true;
    const place = (x, y, ms) => {
      if (fresh) { ms = 0; fresh = false; }
      cur.style.setProperty('--d', (ms || 0) + 'ms');
      cur.style.transform = `translate3d(${x.toFixed(1)}px,${y.toFixed(1)}px,0)`;
    };
    const api = {
      show: () => { if (!cur.classList.contains('on')) fresh = true; cur.classList.add('on'); },
      hide: () => cur.classList.remove('on', 'down'),
      down: () => cur.classList.add('down'),
      up: () => cur.classList.remove('down'),
      click: () => { cur.classList.add('down'); setTimeout(() => cur.classList.remove('down'), 170); },
      /* Zeiger auf ein Element (Anteil fx, fy seiner Fläche) */
      to(target, fx, fy, ms) {
        const c = root.getBoundingClientRect(), r = target.getBoundingClientRect();
        place(r.left - c.left + r.width * fx, r.top - c.top + r.height * fy, ms);
      },
      /* Zeiger auf einen Punkt im Koordinatensystem der Zeichnung */
      toSvg(svg, x, y, ms) {
        const c = root.getBoundingClientRect(), r = svg.getBoundingClientRect(), vb = svg.viewBox.baseVal;
        place(r.left - c.left + (x / vb.width) * r.width, r.top - c.top + (y / vb.height) * r.height, ms);
      },
      /* Anteil des Schiebers (0–1) für einen Wert */
      frac: (input, v) => (v - +input.min) / (+input.max - +input.min),
      toThumb(input, v, ms) {
        const c = root.getBoundingClientRect(), r = input.getBoundingClientRect();
        place(r.left - c.left + 7 + (r.width - 14) * api.frac(input, v), r.top - c.top + r.height / 2, ms);
      },
      /* Zeitverlauf 0–1; bricht ab, wenn der Ablauf pausiert */
      run(ms, fn) {
        const t0 = performance.now();
        let id = 0;
        const tick = (now) => {
          rafs.delete(id);
          const t = clamp((now - t0) / ms, 0, 1);
          fn(ease(t), t);
          if (t < 1) rafs.add((id = requestAnimationFrame(tick)));
        };
        rafs.add((id = requestAnimationFrame(tick)));
      },
      /* Schieber ziehen: Wert rastet auf die Schrittweite, der Zeiger läuft stetig mit */
      drag(input, to, ms, onValue) {
        const from = +input.value, step = +input.step || 1;
        let last = from;
        api.run(ms, (e) => {
          const raw = from + (to - from) * e;
          const v = Math.round(raw / step) * step;
          api.toThumb(input, raw, 0);
          if (v !== last) { last = v; input.value = v; onValue(v); }
        });
      },
    };
    const stop = () => { clearTimeout(timer); timer = 0; rafs.forEach(cancelAnimationFrame); rafs.clear(); };
    const tick = () => {
      timer = 0;
      if (!visible || hold || !steps.length) return;
      const s = steps[idx];
      idx = (idx + 1) % steps.length;
      timer = setTimeout(tick, s() || 0);
    };
    const pause = () => {
      stop();
      api.hide();
      clearTimeout(hold);
      hold = setTimeout(() => { hold = 0; idx = opts.resume ? opts.resume() : 0; if (visible) tick(); }, 14000);
    };
    if (!reduce) {
      root.addEventListener('pointerdown', (e) => { if (e.isTrusted) pause(); }, true);
      root.addEventListener('keydown', (e) => { if (e.isTrusted) pause(); }, true);
      new IntersectionObserver((es) => {
        visible = es[0].isIntersecting;
        if (!visible) { stop(); api.hide(); if (opts.rest) opts.rest(); idx = opts.resume ? opts.resume() : 0; }
        else if (!timer && !hold) tick();
      }, { threshold: 0.3 }).observe(root);
    }
    api.steps = (list) => { steps = list; };
    return api;
  }

  /* ====================================================================
     Fassaden
     ==================================================================== */
  /* Maße in m. Fenster: Brüstung 0,90, Höhe 1,40 (facade3d.ts); Format „Brüstung 50“ = 0,50 (LOW_SILL);
     Kämpfer bzw. Geländer auf der Absturzhöhe; Attika 0,40; Raster 2,50 m (Fenster 1,135 / 1,76) und 3,75 m (1,51 / 2,51). */
  const FA = { W: 22.5, ST: 3, ROWS: 5, COLS: 9, PAR: 0.4, HEAD: 2.3, GUARD: 0.9, RAIL: 1.0, S: 11, GY: 211 };
  FA.X0 = (320 - FA.W * FA.S) / 2;
  const SILL = [0.9, 0.5, 0, 0]; // plan, low, floor, floorTransom
  /* Wand, Rahmen und abgesetztes Material: Farben der App (FACADE_MATS, cornerMatFor) */
  /* dep: Tiefe der Laibung bzw. Vorsprung von Lisenen, Bändern und Gesims in m (Schattenwurf, Licht von links oben) */
  const PRESETS = [
    { id: 'deep', grid: 'narrow', format: 0, division: 'phi', rule: { action: 'loggia', target: 'top', pattern: 'alternate' }, trims: { plinth: 0.9, cornice: 0.45 }, dep: 0.34, wall: '#ebe6dc', frame: '#3a4044', contrast: '#d8d1c3', tex: '', rail: 'glass' },
    { id: 'pilasters', grid: 'narrow', format: 3, division: 'phi', rule: null, trims: { pilaster: 0.45, plinth: 0.9, cornice: 0.35 }, dep: 0.26, wall: '#97503b', frame: '#2f3538', contrast: '#ece9e1', tex: 'brick', rail: 'bars' },
    { id: 'grid', grid: 'wide', format: 1, division: 'phi', rule: null, trims: { pilaster: 0.6, band: 0.55, plinth: 0.6, cornice: 0.5 }, dep: 0.4, wall: '#5c6264', frame: '#262b2d', contrast: '#d9d5cb', tex: '', rail: 'glass' },
    { id: 'loggias', grid: 'wide', format: 2, division: 'phi', rule: { action: 'loggia', target: 'typical', pattern: 'stagger', n: 2 }, trims: { plinth: 0.6, cornice: 0.3 }, dep: 0.24, wall: '#b9925f', frame: '#b08a5e', contrast: '#454b4f', tex: 'timber', rail: 'glass' },
    { id: 'balconies', grid: 'narrow', format: 2, division: 'none', rule: { action: 'balcony', target: 'typical', pattern: 'stagger', n: 3 }, trims: {}, dep: 0.2, wall: '#cdbb9d', frame: '#eef0ed', contrast: '#4b4543', tex: 'brick', rail: 'bars' },
    { id: 'bands', grid: 'wide', format: 0, division: 'phi', ribbon: true, rule: null, trims: { band: 0.6, cornice: 0.3 }, dep: 0.16, wall: '#b4b6b2', frame: '#7a6248', contrast: '#454b4f', tex: '', rail: 'glass' },
  ];
  const WMAP = [0, 1, 1, 2, 3, 3, 4, 5, 5]; // neun Achsen des engen Rasters auf sechs des weiten
  const GHOST = [0, 0, 1, 0, 0, 1, 0, 0, 1];
  const NP = 26, NT = 19;
  const mod = (a, n) => ((a % n) + n) % n;
  /* Regeln der Ordnung (facadeRules.ts: targetMatches, patternMatches) */
  function ruleHits(r, axis, row, rows) {
    if (!r) return false;
    if (r.target === 'top' ? row !== rows - 1 : r.target === 'typical' ? !(row > 0 && row < rows - 1) : false) return false;
    if (r.pattern === 'alternate') return mod(axis, 2) === 0;
    if (r.pattern === 'stagger') return mod(axis - row, r.n || 2) === 0;
    return true;
  }
  /* Teilung „Goldener Schnitt“: bis 1,05 m ungeteilt, bis 1,7 m ein Pfosten bei 0,382 · B, darüber zwei bei 0,236 / 0,764 */
  function mullions(p, w, ribbon) {
    if (ribbon) return [1 / 3, 1, 2 / 3, 1];
    if (p.division === 'none' || w <= 1.05) return [0.382, 0, 0.764, 0];
    if (w <= 1.7) return [0.382, 1, 0.764, 0];
    return [0.236, 1, 0.764, 1];
  }
  function facLayout(p, fmt) {
    const X = (m) => FA.X0 + m * FA.S, Y = (m) => FA.GY - m * FA.S, S = FA.S;
    const wide = p.grid === 'wide', bay = wide ? 3.75 : 2.5;
    const cells = [];
    for (let row = 0; row < FA.ROWS; row++) for (let j = 0; j < FA.COLS; j++) {
      const a = new Float32Array(NP), axis = wide ? WMAP[j] : j, cx = (axis + 0.5) * bay, fy = row * FA.ST;
      const door = row === 0 && j === 4;
      const hit = !door && ruleHits(p.rule, axis, row, FA.ROWS) ? p.rule.action : '';
      let w = wide ? 1.51 : 1.135, x = cx - w / 2, sill = SILL[fmt], transom = fmt === 1 || fmt === 3, rail = fmt === 2 ? 1 : 0;
      let rec = null, slab = null, railX = 0, railW = 0, ribbon = false;
      if (door) { w = 1.26; x = cx - w / 2; sill = 0; transom = false; rail = 0; }
      else if (hit === 'loggia') {
        rec = [cx - (bay - 0.5) / 2, bay - 0.5];
        w = rec[1] - 0.6; x = cx - w / 2; sill = 0; transom = false; rail = 1; railX = rec[0]; railW = rec[1];
      } else if (hit === 'balcony') {
        w = 1.76; x = cx - w / 2; sill = 0; transom = false; rail = 1;
        slab = [cx - (bay - 0.3) / 2, bay - 0.3]; railX = slab[0]; railW = slab[1];
      } else if (p.ribbon) {
        const pair = axis >> 1; ribbon = true; w = 3.3;
        x = axis % 2 ? pair * 7.5 + 3.75 : pair * 7.5 + 0.45;
      }
      if (!railW) { railX = x; railW = w; }
      if (wide && GHOST[j]) { x = cx; w = 0; rec = null; slab = null; railX = cx; railW = 0; rail = 0; transom = false; }
      const m = door || !w ? [0.382, 0, 0.764, 0] : mullions(p, w, ribbon);
      a[0] = X(x); a[1] = Y(fy + FA.HEAD); a[2] = w * S; a[3] = (FA.HEAD - sill) * S;
      a[4] = X(rec ? rec[0] : x); a[5] = Y(fy + FA.HEAD + (rec ? 0.2 : 0)); a[6] = (rec ? rec[1] : w) * S; a[7] = (FA.HEAD + (rec ? 0.2 : 0)) * S; a[8] = rec ? 1 : 0;
      a[9] = X(slab ? slab[0] : x); a[10] = Y(fy + 0.02); a[11] = (slab ? slab[1] : w) * S; a[12] = 0.22 * S; a[13] = slab ? 1 : 0;
      a[14] = X(railX); a[15] = Y(fy + FA.RAIL); a[16] = railW * S; a[17] = FA.RAIL * S; a[18] = rail;
      a[19] = X(x + w * m[0]); a[20] = m[1]; a[21] = X(x + w * m[2]); a[22] = m[3];
      a[23] = Y(fy + FA.GUARD); a[24] = transom && sill < FA.GUARD ? 1 : 0;
      a[25] = (rec ? p.dep + 0.25 : p.dep) * S;
      cells.push(a);
    }
    /* Gliederung: Sockel, Geschossband, Gesims, Lisenen */
    const t = new Float32Array(NT), tr = p.trims;
    t[0] = (tr.plinth || 0.6) * S; t[1] = tr.plinth ? 1 : 0;
    t[2] = (tr.band || 0.3) * S; t[3] = tr.band ? 1 : 0;
    t[4] = (tr.cornice || 0.3) * S; t[5] = tr.cornice ? 1 : 0;
    const pw = tr.pilaster || 0.3;
    t[6] = pw * S; t[7] = tr.pilaster ? 1 : 0;
    t[18] = (p.dep || 0.2) * S;
    for (let k = 0; k < 10; k++) {
      const b = wide ? Math.round((k * 6) / 9) * 3.75 : k * 2.5;
      t[8 + k] = X(clamp(b - pw / 2, 0, FA.W - pw));
    }
    return { cells, t };
  }
  /* Fensteranteil aus den gezeichneten Fensterrechtecken (ohne Hauseingang), bezogen auf die Wand ohne Attika */
  const facShare = (cells) => {
    let a = 0;
    cells.forEach((c, i) => { if (i !== 4) a += c[2] * c[3]; });
    return a / (FA.W * FA.S * FA.ST * FA.ROWS * FA.S);
  };

  function initFac(root) {
    const T = labels(root), de = root.dataset.flLang !== 'en';
    const svg = root.querySelector('.fl-svg'), range = root.querySelector('[data-fl-in="format"]'), out = root.querySelector('output');
    const btns = [...root.querySelectorAll('[data-fl-pre]')], nShare = root.querySelector('[data-fl-share]');
    const capO = root.querySelector('[data-fl-order]'), capS = root.querySelector('[data-fl-style]');
    const id = 'fl' + ++uid, S = FA.S, X0 = FA.X0, GY = FA.GY, WW = FA.W * S, top = GY - (FA.ST * FA.ROWS + FA.PAR) * S;

    const defs = el('defs', {}, svg);
    const pat = (name, w, h, d, cls) => { const p = el('pattern', { id: `${id}-${name}`, width: w, height: h, patternUnits: 'userSpaceOnUse' }, defs); el('path', { d, class: cls || 'fl-f-hatch' }, p); };
    pat('brick', 8, 2.2, 'M0 .5H8');
    pat('timber', 2.4, 8, 'M.5 0V8');
    pat('bars', 1.5, 8, 'M.75 0V8', 'fl-f-bars');
    el('path', { class: 'fl-f-ground', d: `M0 ${GY}H320V220H0Z` }, svg);
    const wall = el('rect', { class: 'fl-f-wall', x: f2(X0), y: f2(top), width: f2(WW), height: f2(GY - top) }, svg);
    const tex = { brick: el('rect', { class: 'fl-f-tex', x: f2(X0), y: f2(top), width: f2(WW), height: f2(GY - top), fill: `url(#${id}-brick)` }, svg), timber: el('rect', { class: 'fl-f-tex', x: f2(X0), y: f2(top), width: f2(WW), height: f2(GY - top), fill: `url(#${id}-timber)` }, svg) };
    /* Schlagschatten der Gliederung: Lisenen nach rechts, Bänder und Gesims nach unten */
    const gS = el('g', { class: 'fl-f-shg' }, svg);
    const pilsS = Array.from({ length: 10 }, () => el('rect', { y: f2(top), height: f2(GY - top) }, gS));
    const bandsS = [1, 2, 3, 4].map(() => el('rect', { x: f2(X0), width: f2(WW) }, gS));
    const corniceS = el('rect', { x: f2(X0), width: f2(WW) }, gS);
    const gT = el('g', { class: 'fl-f-trim' }, svg);
    const plinth = el('rect', { x: f2(X0), width: f2(WW) }, gT);
    const bands = [1, 2, 3, 4].map(() => el('rect', { x: f2(X0), width: f2(WW) }, gT));
    const pils = Array.from({ length: 10 }, () => el('rect', { y: f2(top), height: f2(GY - top) }, gT));
    const cornice = el('rect', { x: f2(X0 - 0.15 * S), width: f2(WW + 0.3 * S), y: f2(top) }, gT);
    const gC = el('g', {}, svg);
    const parts = [];
    for (let i = 0; i < FA.ROWS * FA.COLS; i++) {
      const g = el('g', {}, gC);
      parts.push({
        rec: el('rect', { class: 'fl-f-rec' }, g),
        open: el('rect', { class: i === 4 ? 'fl-f-open fl-f-door' : 'fl-f-open' }, g),
        m1: el('line', { class: 'fl-f-bar' }, g), m2: el('line', { class: 'fl-f-bar' }, g), tr: el('line', { class: 'fl-f-bar' }, g),
        sh: el('path', { class: 'fl-f-sh' }, g),
        ss: el('rect', { class: 'fl-f-sh' }, g),
        slab: el('rect', { class: 'fl-f-slab' }, g),
        rail: el('rect', { class: 'fl-f-rail' }, g),
      });
    }
    el('rect', { class: 'fl-f-edge', x: f2(X0), y: f2(top), width: f2(WW), height: f2(GY - top) }, svg);
    el('path', { class: 'fl-f-base', d: `M8 ${GY}H312` }, svg);

    /* Vorschaubild je Ordnung: drei Achsen, drei Geschosse */
    btns.forEach((b, i) => {
      const p = PRESETS[i], s = el('svg', { viewBox: '0 0 30 22', 'aria-hidden': 'true' }, null);
      el('rect', { width: 30, height: 22, fill: p.wall }, s);
      if (p.trims.band) for (let r = 1; r < 3; r++) el('rect', { y: f2(r * 7 + 0.4), width: 30, height: 1.3, fill: p.contrast }, s);
      if (p.trims.pilaster) for (let c = 0; c <= (p.grid === 'wide' ? 2 : 3); c++) { const x = c * (p.grid === 'wide' ? 15 : 10); el('rect', { x: f2(x - 0.8), width: 1.6, height: 22, fill: p.contrast }, s); el('rect', { x: f2(x + 0.8), width: 0.9, height: 22, fill: 'rgba(24,30,32,.3)' }, s); }
      const cols = p.grid === 'wide' ? 2 : 3, bw = 30 / cols, sill = [2.2, 1.2, 0, 0][p.format];
      for (let r = 0; r < 3; r++) for (let c = 0; c < cols; c++) {
        const hit = ruleHits(p.rule, c, r === 0 ? 4 : r, 5);
        const w = p.ribbon ? bw - 0.6 : hit ? bw - 3 : bw * 0.42, h = hit ? 5.6 : 5.6 - sill;
        el('rect', { x: f2(c * bw + (bw - w) / 2), y: f2(1.6 + r * 7), width: f2(w), height: f2(h), fill: hit && p.rule.action === 'loggia' ? '#3d4a4d' : '#7d9299' }, s);
        if (hit) el('rect', { x: f2(c * bw + 1), y: f2(1.6 + r * 7 + 3.4), width: f2(bw - 2), height: 2.4, fill: 'none', stroke: p.frame === '#eef0ed' ? '#41474b' : p.frame, 'stroke-width': 0.7 }, s);
      }
      b.appendChild(s);
    });

    let cur = null, from = null, to = null, t0 = 0, raf = 0, pi = 0, fmt = PRESETS[0].format;
    const DUR = 720;
    const delay = (i) => (i % FA.COLS) * 28 + (FA.ROWS - 1 - Math.floor(i / FA.COLS)) * 18;
    function paint() {
      const c = cur.cells, t = cur.t;
      for (let i = 0; i < c.length; i++) {
        const a = c[i], p = parts[i];
        p.open.setAttribute('x', f2(a[0])); p.open.setAttribute('y', f2(a[1])); p.open.setAttribute('width', f2(Math.max(0, a[2]))); p.open.setAttribute('height', f2(Math.max(0, a[3])));
        p.open.style.opacity = a[2] < 0.3 ? 0 : 1;
        p.rec.setAttribute('x', f2(a[4])); p.rec.setAttribute('y', f2(a[5])); p.rec.setAttribute('width', f2(Math.max(0, a[6]))); p.rec.setAttribute('height', f2(a[7])); p.rec.style.opacity = f2(a[8]);
        p.slab.setAttribute('x', f2(a[9])); p.slab.setAttribute('y', f2(a[10])); p.slab.setAttribute('width', f2(Math.max(0, a[11]))); p.slab.setAttribute('height', f2(a[12])); p.slab.style.opacity = f2(a[13]);
        p.rail.setAttribute('x', f2(a[14])); p.rail.setAttribute('y', f2(a[15])); p.rail.setAttribute('width', f2(Math.max(0, a[16]))); p.rail.setAttribute('height', f2(a[17])); p.rail.style.opacity = f2(a[18]);
        const y1 = f2(a[1]), y2 = f2(a[1] + a[3]);
        p.m1.setAttribute('x1', f2(a[19])); p.m1.setAttribute('x2', f2(a[19])); p.m1.setAttribute('y1', y1); p.m1.setAttribute('y2', y2); p.m1.style.opacity = f2(a[20]);
        p.m2.setAttribute('x1', f2(a[21])); p.m2.setAttribute('x2', f2(a[21])); p.m2.setAttribute('y1', y1); p.m2.setAttribute('y2', y2); p.m2.style.opacity = f2(a[22]);
        /* Laibungsschatten: Sturz oben, Leibung links */
        const dw = a[25], sx = a[0], sy = a[1], sw = a[2], sh = a[3];
        if (sw > 0.3 && sh > 0.3) {
          const ty = Math.min(sh, dw * 0.85), lx = Math.min(sw, dw * 0.6);
          p.sh.setAttribute('d', `M${f2(sx)} ${f2(sy)}h${f2(sw)}v${f2(ty)}H${f2(sx + lx)}V${f2(sy + sh)}H${f2(sx)}Z`);
        } else p.sh.setAttribute('d', '');
        p.ss.setAttribute('x', f2(a[9] + 0.18 * S)); p.ss.setAttribute('y', f2(a[10] + a[12])); p.ss.setAttribute('width', f2(Math.max(0, a[11]))); p.ss.setAttribute('height', f2(0.6 * S)); p.ss.style.opacity = f2(a[13]);
        p.tr.setAttribute('x1', f2(a[0])); p.tr.setAttribute('x2', f2(a[0] + a[2])); p.tr.setAttribute('y1', f2(a[23])); p.tr.setAttribute('y2', f2(a[23])); p.tr.style.opacity = f2(a[24]);
      }
      plinth.setAttribute('y', f2(GY - t[0])); plinth.setAttribute('height', f2(t[0])); plinth.style.opacity = f2(t[1]);
      bands.forEach((b, k) => { b.setAttribute('y', f2(GY - (k + 1) * FA.ST * S + 0.15 * S - t[2] / 2)); b.setAttribute('height', f2(t[2])); b.style.opacity = f2(t[3]); });
      cornice.setAttribute('height', f2(t[4])); cornice.style.opacity = f2(t[5]);
      pils.forEach((r, k) => { r.setAttribute('x', f2(t[8 + k])); r.setAttribute('width', f2(t[6])); r.style.opacity = f2(t[7]); });
      const ds = t[18] * 0.6;
      pilsS.forEach((r, k) => { r.setAttribute('x', f2(t[8 + k] + t[6])); r.setAttribute('width', f2(ds)); r.style.opacity = f2(t[7]); });
      bandsS.forEach((b, k) => { b.setAttribute('y', f2(GY - (k + 1) * FA.ST * S + 0.15 * S + t[2] / 2)); b.setAttribute('height', f2(t[18] * 0.85)); b.style.opacity = f2(t[3]); });
      corniceS.setAttribute('y', f2(top + t[4])); corniceS.setAttribute('height', f2(t[18] * 1.1)); corniceS.style.opacity = f2(t[5]);
      const pct = Math.round(facShare(c) * 100);
      nShare.textContent = de ? pct + ' %' : pct + '%';
    }
    function frame(now) {
      raf = 0;
      let busy = false;
      const mix = (a, b, o, t) => { const e = ease(t); for (let k = 0; k < o.length; k++) o[k] = a[k] + (b[k] - a[k]) * e; };
      for (let i = 0; i < to.cells.length; i++) {
        const t = clamp((now - t0 - delay(i)) / DUR, 0, 1);
        if (t < 1) busy = true;
        mix(from.cells[i], to.cells[i], cur.cells[i], t);
      }
      mix(from.t, to.t, cur.t, clamp((now - t0) / DUR, 0, 1));
      paint();
      if (busy) raf = requestAnimationFrame(frame);
    }
    function go(instant) {
      to = facLayout(PRESETS[pi], fmt);
      if (instant || reduce || !cur) { cur = to; paint(); return; }
      from = { cells: cur.cells.map((a) => a.slice()), t: cur.t.slice() };
      t0 = performance.now();
      if (!raf) raf = requestAnimationFrame(frame);
    }
    function sync() {
      const p = PRESETS[pi], own = fmt !== p.format;
      btns.forEach((b, i) => { b.classList.toggle('on', i === pi); b.setAttribute('aria-pressed', i === pi ? 'true' : 'false'); });
      capO.textContent = T.presets[pi][0];
      capS.textContent = T.presets[pi][1] + (own ? ' · ' + T.own : '');
      range.value = fmt;
      out.textContent = T.formats[fmt];
      range.setAttribute('aria-valuetext', T.formats[fmt]);
      root.classList.toggle('is-own', own);
    }
    function setPreset(i, instant) {
      pi = i; fmt = PRESETS[i].format;
      const p = PRESETS[i];
      wall.style.fill = p.wall;
      tex.brick.style.opacity = p.tex === 'brick' ? 1 : 0;
      tex.timber.style.opacity = p.tex === 'timber' ? 1 : 0;
      gT.style.fill = p.contrast;
      gC.style.setProperty('--fl-frame', p.frame);
      gC.style.setProperty('--fl-rail', p.rail === 'bars' ? `url(#${id}-bars)` : 'rgba(169,194,196,.5)');
      sync(); go(instant);
    }
    function setFormat(v) { fmt = clamp(Math.round(v), 0, 3); sync(); go(false); }

    btns.forEach((b, i) => b.addEventListener('click', () => setPreset(i)));
    range.addEventListener('input', () => setFormat(+range.value));
    setPreset(0, true);

    if (reduce) return;
    const pl = player(root, { rest: () => setPreset(0, true) });
    const steps = [];
    [1, 2, 3, 4, 5, 0].forEach((i) => {
      steps.push(() => { pl.show(); pl.to(btns[i], 0.55, 0.6, 520); return 580; });
      steps.push(() => { pl.click(); setPreset(i); return 1850; });
    });
    /* eigenes Format: Brüstung 50 cm → bodentief mit Geländer → wie im Grundriss */
    steps.push(() => { pl.toThumb(range, +range.value, 600); return 660; });
    steps.push(() => { pl.down(); pl.drag(range, 2, 650, setFormat); return 650 + 1500; });
    steps.push(() => { pl.drag(range, 0, 850, setFormat); return 850 + 1700; });
    steps.push(() => { pl.up(); return 320; });
    pl.steps(steps);
  }

  /* ====================================================================
     Vegetation und Gelände
     ==================================================================== */
  /* Baumreihe: 4 px je m. Vorgaben der App: Abstand 8 m (2–30), Baumhöhe 8 m (3–30), Krone 0,6 × Höhe (crownFor). */
  const ROW = { K: 4, X0: 32, X1: 288, Y: 75 };
  /* 3D (feat-3d.js): Baumreihe entlang der Bauflucht des Grundstücks der Szene, 63 m (Ost, Nord in m) */
  const ROW3 = { A: { x: -40, y: 62 }, B: { x: -14, y: 18 }, CAM: { x: -27, y: 40, z: 3, dist: 90, az: 105, polar: 58 } }; // entlang der Straße, Wilsdruffer Vorstadt
  /* 3D-Gelände: eigene Szene am Hang (assets/scene-ter: Wiese am Elbhang in Loschwitz, Dresden, rund 1 : 4 geneigt);
     ebene Fläche quer zum Hang, Kamera von unten gegen den Hang wie im Video der App */
  const TER3 = { POLY: [{ x: 236, y: -81 }, { x: 271, y: -85 }, { x: 277, y: -62 }, { x: 240, y: -61 }], CAM: { x: 256, y: -72, z: null, dist: 100, az: 200, polar: 54 } }; // z: null = Bodenhöhe am Ziel (sonst erbt cam3 das z der Baumreihe)
  /* Zahl der Felder wie pointsAlong(): n = round(Länge / Abstand), Bäume an beiden Enden */
  const rowFields = (lenM, spacing) => Math.max(1, Math.round(lenM / spacing));

  /* Gelände: 4 px je m, Aufsicht 80 × 36,5 m, darunter der Schnitt durch die Mitte der Fläche. Böschung 1 : 1,5 (TERRAIN_MOD_DEFAULTS, Regler 0,5–5), Erdarbeiten Beides / Abtrag / Auftrag. */
  const TE = { K: 4, W: 80, H: 36.5, SLOPE: 1.5, POLY: [[27, 9], [55, 9], [55, 27], [27, 27]], SY: 18, S0: 201, SB: 217, BLD: [31, 12.5, 51, 23.5], BH: 6.4 };
  const baseH = (x, y) => 203.2 + 0.105 * x + 0.9 * Math.sin(y / 9 + 0.6) + 0.5 * Math.sin(x / 13 + y / 17);
  /* Abstand zum Vieleck, innen 0 (terrainMod.ts: polygonDistance) */
  function polyDist(poly, x, y) {
    let inside = false, best = Infinity;
    for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
      const a = poly[j], b = poly[i];
      if (b[1] > y !== a[1] > y && x < ((a[0] - b[0]) * (y - b[1])) / (a[1] - b[1]) + b[0]) inside = !inside;
      const dx = b[0] - a[0], dy = b[1] - a[1], L2 = dx * dx + dy * dy;
      const t = L2 > 0 ? clamp(((x - a[0]) * dx + (y - a[1]) * dy) / L2, 0, 1) : 0;
      const d = Math.hypot(x - (a[0] + t * dx), y - (a[1] + t * dy));
      if (d < best) best = d;
    }
    return inside ? 0 : best;
  }
  /* Abtrag und Auftrag: h' = clamp(h, z − d/n, z + d/n) (terrainMod.ts: applyOne) */
  /* nur Abtrag: min(h, z + d/n), nur Auftrag: max(h, z − d/n) */
  /* weiche Böschung (Vorgabe der App): feste Breite w, h' = mix(z, h, smoothstep(d / w)) */
  const modH = (h, d, z, amt, n, mode, prof, w) => {
    let t;
    if (prof === 'smooth') {
      const u = clamp(d / w, 0, 1), m = z + (h - z) * u * u * (3 - 2 * u);
      t = mode === 'cut' ? Math.min(h, m) : mode === 'fill' ? Math.max(h, m) : m;
    } else {
      const lo = z - d / n, hi = z + d / n;
      t = mode === 'cut' ? Math.min(h, hi) : mode === 'fill' ? Math.max(h, lo) : clamp(h, lo, hi);
    }
    return h + (t - h) * amt;
  };
  function field(nx, ny, x0, y0, dx, dy) {
    const h = new Float32Array(nx * ny), d = new Float32Array(nx * ny);
    for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
      const x = x0 + i * dx, y = y0 + j * dy;
      h[j * nx + i] = baseH(x, y); d[j * nx + i] = polyDist(TE.POLY, x, y);
    }
    return { nx, ny, x0, y0, dx, dy, h, d, v: new Float32Array(nx * ny) };
  }
  /* Linien gleicher Höhe eines Rasters (Marching Squares) als Pfad */
  function isoPath(F, level, out) {
    const { nx, ny, v } = F, K = TE.K;
    const px = (i) => f2((F.x0 + i * F.dx) * K), py = (j) => f2((F.y0 + j * F.dy) * K);
    for (let j = 0; j < ny - 1; j++) for (let i = 0; i < nx - 1; i++) {
      const a = v[j * nx + i], b = v[j * nx + i + 1], c = v[(j + 1) * nx + i + 1], d = v[(j + 1) * nx + i];
      const m = (a > level ? 1 : 0) | (b > level ? 2 : 0) | (c > level ? 4 : 0) | (d > level ? 8 : 0);
      if (m === 0 || m === 15) continue;
      const Tp = () => px(i + (level - a) / (b - a)) + ' ' + py(j), Rp = () => px(i + 1) + ' ' + py(j + (level - b) / (c - b));
      const Bp = () => px(i + (level - d) / (c - d)) + ' ' + py(j + 1), Lp = () => px(i) + ' ' + py(j + (level - a) / (d - a));
      const seg = (p, q) => out.push('M' + p() + 'L' + q());
      if (m === 1 || m === 14) seg(Lp, Tp);
      else if (m === 2 || m === 13) seg(Tp, Rp);
      else if (m === 4 || m === 11) seg(Rp, Bp);
      else if (m === 8 || m === 7) seg(Bp, Lp);
      else if (m === 3 || m === 12) seg(Lp, Rp);
      else if (m === 6 || m === 9) seg(Tp, Bp);
      else if (m === 5) { seg(Lp, Tp); seg(Rp, Bp); }
      else { seg(Tp, Rp); seg(Bp, Lp); }
    }
  }

  function initVeg(root) {
    const T = labels(root), de = root.dataset.flLang !== 'en';
    /* jede Karte zeigt eine Szene: 0 Baumreihe (Vegetation), 1 Geländemodellierung (Gelände) */
    const only = +(root.dataset.flScene || 0);
    const svg = root.querySelector('.fl-svg'), kpi = root.querySelector('[data-fl-kpi]');
    const tabs = [...root.querySelectorAll('[data-fl-tab]')], rows = [...root.querySelectorAll('[data-fl-row]')];
    /* Regler der anderen Szene fehlen in dieser Karte: lose Platzhalter, die Rechnung beider Szenen bleibt gleich */
    const stub = () => { const l = document.createElement('label'), i = document.createElement('input'); i.type = 'range'; l.append(i, document.createElement('output')); return i; };
    const inp = (k) => root.querySelector(`[data-fl-in="${k}"]`) || stub(), out = (i) => i.parentNode.querySelector('output');
    const inS = inp('spacing'), inH = inp('height'), inL = inp('level'), inN = inp('slope');
    const outS = out(inS), outH = out(inH), outL = out(inL), outN = out(inN);
    const modes = [...root.querySelectorAll('[data-fl-mode]')], profs = [...root.querySelectorAll('[data-fl-prof]')], slab = root.querySelector('[data-fl-slab]');
    const chip = document.createElement('span');
    chip.className = 'fl-chip';
    svg.parentNode.appendChild(chip);
    /* Baumreihe in der 3D-Szene der App; bis sie geladen ist (oder ohne WebGL) die Aufsicht in SVG */
    let g3 = null, use3 = false, datum = 0, rel3 = null, zMean3 = 0;
    const row3 = { f: 0, drawing: false };
    const cam3 = { ...ROW3.CAM };
    const rowEnd = (f) => ({ x: ROW3.A.x + (ROW3.B.x - ROW3.A.x) * f, y: ROW3.A.y + (ROW3.B.y - ROW3.A.y) * f });
    const ROWLEN3 = Math.hypot(ROW3.B.x - ROW3.A.x, ROW3.B.y - ROW3.A.y);
    if (window.PlotraFeat3D && !reduce) {
      const cv = document.createElement('canvas');
      cv.className = 'fl-gl';
      cv.setAttribute('aria-hidden', 'true');
      svg.after(cv);
      /* Bäume entlang der Linie wie pointsAlong(): n = round(Länge / Abstand) Felder */
      const along = (f) => {
        const e = rowEnd(f), L = ROWLEN3 * f, n = Math.max(1, Math.round(L / A.spacing)), out = [];
        if (L < 0.5) return [];
        for (let k = 0; k <= n; k++) out.push({ x: ROW3.A.x + (e.x - ROW3.A.x) * (k / n), y: ROW3.A.y + (e.y - ROW3.A.y) * (k / n) });
        return out;
      };
      const closed3 = () => B.pts >= 4 && !B.hover3;
      /* Höhengriff wie in der App: Doppelpfeil in der Mitte der Fläche, beim Ziehen rote Lotlinie und Höhenschild */
      const hd = document.createElementNS(NS, 'svg');
      hd.setAttribute('class', 'fl-hd'); hd.setAttribute('aria-hidden', 'true');
      cv.after(hd);
      const hdLine = el('path', { class: 'fl-hd__lot' }, hd), hdDash = el('path', { class: 'fl-hd__lot fl-hd__lot--u' }, hd);
      const hdG = el('g', { class: 'fl-hd__g' }, hd);
      el('circle', { r: 9 }, hdG);
      el('path', { d: 'M0 -6.5L3.6 -1.8H-3.6ZM0 6.5L3.6 1.8H-3.6Z' }, hdG);
      const hdTag = document.createElement('span');
      hdTag.className = 'fl-hd__tag';
      hd.after(hdTag);
      const afterGl = () => {
        const on = scene === 1 && closed3() && B.amt > 0.5;
        hd.classList.toggle('on', on); hdTag.classList.toggle('on', on && performance.now() - B.lift < 1400);
        if (!on) return;
        const W = cv.clientWidth, H = cv.clientHeight, dw = Math.max(W, H * 1.5), dh = dw / 1.5;
        const P = (q) => { const r = g3.project(q); return r && [r[0] * dw - (dw - W) / 2, r[1] * dh - (dh - H) / 2]; };
        let cx = 0, cy = 0;
        TER3.POLY.forEach((q) => { cx += q.x / TER3.POLY.length; cy += q.y / TER3.POLY.length; });
        const z = B.z - datum, m = P({ x: cx, y: cy, z }), t = P({ x: cx, y: cy, z: z + 40 }), u = P({ x: cx, y: cy, z: z - 30 });
        if (!m || !t || !u) return;
        hd.setAttribute('viewBox', `0 0 ${W} ${H}`);
        const lift = hdTag.classList.contains('on');
        hdLine.setAttribute('d', lift ? `M${f2(t[0])} ${f2(t[1])}L${f2(m[0])} ${f2(m[1])}` : '');
        hdDash.setAttribute('d', lift ? `M${f2(m[0])} ${f2(m[1])}L${f2(u[0])} ${f2(u[1])}` : '');
        hdG.setAttribute('transform', `translate(${f2(m[0])} ${f2(m[1])})`);
        hdTag.style.transform = `translate(${f2(m[0] + 16)}px,${f2(m[1] - 11)}px)`;
        hdTag.textContent = dec(B.z, 1) + ' ' + T.asl;
        if (lift) { clearTimeout(hdT); hdT = setTimeout(() => g3.update(), 1450); }
      };
      let hdT = 0;
      g3 = window.PlotraFeat3D.attach({
        scene: only === 1 ? 'ter' : 'feat', canvas: cv, cam: cam3,
        objects: () => {
          if (scene === 1) return closed3() ? [{ id: 'web-terrain', type: 'terrainMod', footprint: { type: 'polygon', polygon: TER3.POLY }, transformation: { position: { x: 0, y: 0 }, rotation: 0 }, properties: { name: 'Geländemodellierung 1', isVisible: true } }] : null;
          return row3.drawing || row3.f <= 0 ? null : [{ id: 'web-treerow', type: 'treeRow', footprint: { type: 'polyline', points: [ROW3.A, rowEnd(row3.f)], width: 1 }, transformation: { position: { x: 0, y: 0 }, rotation: 0 }, properties: { name: 'Baumreihe 1', treeSpacing: A.spacing, treeHeight: A.height, isVisible: true } }];
        },
        draw: () => {
          if (scene === 1) return closed3() || !B.pts ? null : { points: TER3.POLY.slice(0, B.pts), cursor: B.hover3, opts: { zone: true, terrain: true } };
          return row3.drawing ? { points: [ROW3.A], cursor: rowEnd(row3.f), opts: {} } : null;
        },
        ghosts: () => (scene === 0 && row3.drawing ? along(row3.f).map((pos) => ({ pos, h: A.height, crown: Math.max(1.5, A.height * 0.6), id: 'web-ghost' })) : []),
        /* Geländemodellierung der App: Plateauhöhe relativ zum Bezugspunkt der Szene */
        mods: () => (scene === 1 && closed3() && B.amt > 0.5 ? [mod3()] : null),
        selected: () => (scene === 1 && closed3() ? ['web-terrain'] : null),
        after: afterGl,
      });
    }
    const dec = (v, n) => (de ? v.toFixed(n).replace('.', ',') : v.toFixed(n));
    const int = (v) => Math.round(v).toLocaleString(de ? 'de-DE' : 'en-GB');
    const setChip = (s) => { chip.textContent = s || ''; chip.classList.toggle('on', !!s); };
    const gA = el('g', { class: 'fl-sc on' }, svg), gB = el('g', { class: 'fl-sc' }, svg);
    let scene = 0;

    /* ----- a) Baumreihe: Aufsicht einer Straße ----- */
    el('rect', { class: 'fl-v-plot', width: 320, height: 220 }, gA);
    [[14, -8, 90, 44], [122, -8, 84, 40], [224, -8, 82, 44], [20, 152, 104, 80], [146, 158, 70, 70], [238, 150, 70, 80]].forEach(([x, y, w, h]) => el('rect', { class: 'fl-v-bld', x, y, width: w, height: h }, gA));
    [[112, 20], [214, 26], [134, 196], [228, 176]].forEach(([x, y]) => { el('circle', { class: 'fl-v-old', cx: x, cy: y, r: 8 }, gA); });
    el('rect', { class: 'fl-v-walk', x: 0, y: 52, width: 320, height: 82 }, gA);
    el('rect', { class: 'fl-v-park', x: 0, y: 70, width: 320, height: 46 }, gA);
    el('rect', { class: 'fl-v-road', x: 0, y: 80, width: 320, height: 26 }, gA);
    let stalls = '';
    for (let x = 8; x < 320; x += 24) stalls += `M${x} 70V80M${x} 106V116`;
    el('path', { class: 'fl-v-line', d: stalls + 'M0 52H320M0 134H320M0 70H320M0 116H320' }, gA);
    el('path', { class: 'fl-v-mid', d: 'M0 93H320' }, gA);
    const rowLine = el('path', { class: 'fl-v-row' }, gA);
    const gTrees = el('g', {}, gA);
    const rowEnds = [el('rect', { class: 'fl-v-node', x: -2, y: -2, width: 4, height: 4 }, gA), el('rect', { class: 'fl-v-node', x: -2, y: -2, width: 4, height: 4 }, gA)];
    const trees = [];
    const A = { spacing: 8, height: 8, len: ROW.X1 - ROW.X0, drawing: false };
    function tree(i) {
      while (trees.length <= i) {
        const g = el('g', { class: 'fl-tree' }, gTrees), s = el('g', { class: 'fl-tree__s' }, g);
        el('circle', { class: 'fl-tree__sh', cx: 1.6, cy: 2 }, s);
        el('circle', { class: 'fl-tree__c' }, s);
        g.style.transform = `translate(${ROW.X1}px,${ROW.Y}px)`;
        trees.push(g);
      }
      return trees[i];
    }
    tree(33);
    function paintRow() {
      const L = ROW.X1 - ROW.X0, n = rowFields(L / ROW.K, A.spacing), end = ROW.X0 + A.len;
      let shown = 0;
      for (let k = 0; k < Math.max(trees.length, n + 1); k++) {
        const g = tree(k), x = ROW.X0 + (Math.min(k, n) * L) / n, on = k <= n && A.len > 0 && x <= end + 0.5;
        g.style.transform = `translate(${f2(x)}px,${ROW.Y}px)`;
        g.classList.toggle('on', on);
        if (on) shown++;
      }
      /* Krone 0,6 × Baumhöhe, mindestens 1,5 m (crownFor) */
      const r = f2((Math.max(1.5, A.height * 0.6) / 2) * ROW.K);
      trees.forEach((g) => g.querySelectorAll('circle').forEach((c) => c.setAttribute('r', r)));
      const vis = A.len > 0 || A.drawing;
      rowLine.setAttribute('d', vis ? `M${ROW.X0} ${ROW.Y}H${f2(end)}` : '');
      rowLine.classList.toggle('is-draw', A.drawing);
      rowEnds[0].setAttribute('transform', `translate(${ROW.X0} ${ROW.Y})`);
      rowEnds[1].setAttribute('transform', `translate(${f2(end)} ${ROW.Y})`);
      rowEnds.forEach((r) => (r.style.opacity = vis ? 1 : 0));
      if (use3) { row3.f = A.len / L; row3.drawing = A.drawing; g3.update(); }
      inS.value = A.spacing; inH.value = A.height;
      outS.textContent = dec(A.spacing, 1) + ' m';
      outH.textContent = dec(A.height, 1) + ' m';
      const lenM = use3 ? ROWLEN3 * (A.len / L) : A.len / ROW.K;
      if (use3) shown = A.len > 0 ? Math.max(1, Math.round(lenM / A.spacing)) + 1 : 0;
      if (scene === 0) kpi.innerHTML = `<span>${T.length} <b>${dec(lenM, 1)} m</b></span><span><b>${shown}</b> ${T.trees}</span>`;
    }

    /* ----- b) Gelände: Aufsicht mit Höhenlinien und Schnitt ----- */
    const G = field(41, 19, 0, 0, 2, TE.H / 18);       // Höhenlinien
    const M = field(80, 37, 0.5, TE.H / 74, 1, TE.H / 37); // Massenbilanz, Zellen von rund 1 m
    const cellA = TE.H / 37;
    let zMean = 0, kIn = 0;
    for (let i = 0; i < M.h.length; i++) if (M.d[i] === 0) { zMean += M.h[i]; kIn++; }
    zMean = Math.round((zMean / kIn) * 10) / 10; // Vorgabe der Höhe: mittlere Geländehöhe in der Fläche (meanHeightIn)
    const B = { z: zMean, amt: 1, pts: 4, hover: null, hover3: null, bld: 1, n: 1.5, mode: 'cutfill', prof: 'smooth', w: 5, lift: -1e9 };
    const mod3 = () => ({ polygon: TER3.POLY, z: B.z - datum, slope: B.n, mode: B.mode, profile: B.prof, width: B.w });
    const zM = () => (use3 ? zMean3 : zMean);
    inL.min = (zMean - 3).toFixed(1); inL.max = (zMean + 3).toFixed(1); inL.value = zMean;
    const K = TE.K, PH = TE.H * K, sy = (h) => 220 - (h - TE.S0) * K;
    el('rect', { class: 'fl-t-land', width: 320, height: f2(PH) }, gB);
    const pMinor = el('path', { class: 'fl-t-iso' }, gB), pMajor = el('path', { class: 'fl-t-iso fl-t-iso--5' }, gB);
    const pEdge = el('path', { class: 'fl-t-reach' }, gB);
    el('path', { class: 'fl-t-cutline', d: `M0 ${TE.SY * K}H320` }, gB);
    const pPoly = el('path', { class: 'fl-t-poly' }, gB);
    const bldP = el('rect', { class: 'fl-t-bld', x: TE.BLD[0] * K, y: TE.BLD[1] * K, width: (TE.BLD[2] - TE.BLD[0]) * K, height: (TE.BLD[3] - TE.BLD[1]) * K }, gB);
    const nodes = TE.POLY.map(() => el('rect', { class: 'fl-v-node', x: -2, y: -2, width: 4, height: 4 }, gB));
    const isoT = [205, 210].map((lv) => { const t = el('text', { class: 'fl-t-num', x: 4 }, gB); t.textContent = lv; return t; });
    el('rect', { class: 'fl-t-sec', y: f2(PH), width: 320, height: f2(220 - PH) }, gB);
    const sGround = el('path', { class: 'fl-t-ground' }, gB), sCut = el('path', { class: 'fl-t-cut' }, gB), sFill = el('path', { class: 'fl-t-fill' }, gB);
    const sOld = el('path', { class: 'fl-t-old' }, gB);
    const bldS = el('rect', { class: 'fl-t-bld', x: TE.BLD[0] * K, width: (TE.BLD[2] - TE.BLD[0]) * K, height: TE.BH * K }, gB);
    const sNew = el('path', { class: 'fl-t-new' }, gB);
    el('path', { class: 'fl-t-secline', d: `M0 ${f2(PH)}H320` }, gB);
    const secT = el('text', { class: 'fl-t-lab', x: 6, y: f2(PH + 11) }, gB);
    secT.textContent = T.sec;
    /* Schnitt: Stützstellen alle 0,5 m */
    const SX = Array.from({ length: 161 }, (_, i) => i * 0.5), SH = SX.map((x) => baseH(x, TE.SY)), SD = SX.map((x) => polyDist(TE.POLY, x, TE.SY));
    function areaPath(old, cur, sign) {
      let d = '', run = null;
      const close = () => { if (run && run.length > 1) d += 'M' + run.map((i) => f2(SX[i] * K) + ' ' + f2(sy(old[i]))).join('L') + 'L' + run.slice().reverse().map((i) => f2(SX[i] * K) + ' ' + f2(sy(cur[i]))).join('L') + 'Z'; run = null; };
      for (let i = 0; i < SX.length; i++) {
        if ((cur[i] - old[i]) * sign > 0.004) (run = run || (i ? [i - 1] : [])).push(i);
        else if (run) { run.push(i); close(); }
      }
      close();
      return d;
    }
    function paintTerrain() {
      const z = B.z, amt = B.amt, n = B.n, mode = B.mode, pf = B.prof, w = B.w;
      for (let i = 0; i < G.h.length; i++) G.v[i] = modH(G.h[i], G.d[i], z, amt, n, mode, pf, w);
      const minor = [], major = [];
      for (let lv = 202; lv <= 213; lv++) isoPath(G, lv, lv % 5 ? minor : major);
      pMinor.setAttribute('d', minor.join('')); pMajor.setAttribute('d', major.join(''));
      /* Höhenzahlen am linken Rand, auf der jeweiligen Linie */
      isoT.forEach((t, k) => {
        const lv = 205 + k * 5;
        let y = -1;
        for (let j = 0; j < G.ny - 1 && y < 0; j++) { const a = G.v[j * G.nx + 2], b = G.v[(j + 1) * G.nx + 2]; if ((a - lv) * (b - lv) <= 0 && a !== b) y = (j + (lv - a) / (b - a)) * G.dy * K; }
        t.style.opacity = y < 0 ? 0 : 1;
        if (y >= 0) t.setAttribute('y', f2(y - 2));
      });
      /* Rand der bearbeiteten Fläche (Fläche und Böschung) */
      const edge = [];
      if (amt > 0.02) { for (let i = 0; i < G.h.length; i++) G.v[i] = Math.abs(modH(G.h[i], G.d[i], z, 1, n, mode, pf, w) - G.h[i]); isoPath(G, 0.05, edge); }
      pEdge.setAttribute('d', edge.join('')); pEdge.style.opacity = f2(amt);
      /* Massenbilanz gegen das Bestandsgelände (massBalance) */
      let cut = 0, fill = 0;
      if (use3) {
        if (amt > 0.5) { const mb = window.PlotraFeat3D.terrain.massBalance(rel3, mod3(), 1); cut = mb.cut; fill = mb.fill; }
        g3.update();
      } else for (let i = 0; i < M.h.length; i++) { const d = modH(M.h[i], M.d[i], z, amt, n, mode, pf, w) - M.h[i]; if (d > 1e-4) fill += d * cellA; else if (d < -1e-4) cut -= d * cellA; }
      /* Vieleck: gezeichnete Ecken, dazu die Linie zum Zeiger */
      const P = TE.POLY.slice(0, B.pts).map((p) => [p[0] * K, p[1] * K]);
      let d = P.length ? 'M' + P.map((p) => f2(p[0]) + ' ' + f2(p[1])).join('L') : '';
      if (B.pts >= 4 && !B.hover) d += 'Z'; else if (B.hover && P.length) d += 'L' + f2(B.hover[0]) + ' ' + f2(B.hover[1]);
      pPoly.setAttribute('d', d); pPoly.classList.toggle('is-set', B.pts >= 4 && !B.hover);
      nodes.forEach((n, i) => { n.setAttribute('transform', `translate(${TE.POLY[i][0] * K} ${TE.POLY[i][1] * K})`); n.style.opacity = i < B.pts ? 1 : 0; });
      /* Schnitt */
      const cur = SH.map((h, i) => modH(h, SD[i], z, amt, n, mode, pf, w));
      const line = (a) => 'M' + a.map((h, i) => f2(SX[i] * K) + ' ' + f2(sy(h))).join('L');
      sOld.setAttribute('d', line(SH)); sNew.setAttribute('d', line(cur));
      sGround.setAttribute('d', line(cur) + 'L320 220L0 220Z');
      sCut.setAttribute('d', areaPath(SH, cur, -1)); sFill.setAttribute('d', areaPath(SH, cur, 1));
      const zb = modH(baseH(41, TE.SY), 0, z, amt, n, mode, pf, w);
      bldS.setAttribute('y', f2(sy(zb + TE.BH)));
      bldP.style.opacity = bldS.style.opacity = f2(B.bld);
      const sm = pf === 'smooth';
      inN.min = sm ? 2 : 0.5; inN.max = sm ? 15 : 5; inN.step = sm ? 0.5 : 0.1;
      inL.value = z; inN.value = sm ? w : n;
      if (slab) slab.textContent = sm ? T.width : T.slope;
      profs.forEach((b) => { const on = b.dataset.flProf === pf; b.classList.toggle('on', on); b.setAttribute('aria-pressed', on ? 'true' : 'false'); });
      outL.textContent = dec(z, 1) + ' ' + T.asl;
      outN.textContent = sm ? dec(w, 1) + ' m' : dec(n, 1);
      modes.forEach((b) => { const on = b.dataset.flMode === mode; b.classList.toggle('on', on); b.setAttribute('aria-pressed', on ? 'true' : 'false'); });
      /* gerundet auf 10 m³ wie am Zeiger der App */
      const r10 = (v) => int(Math.round(v / 10) * 10);
      const net = fill - cut, sg = Math.round(net / 10) > 0 ? '+' : '';
      if (scene === 1) kpi.innerHTML = `<span><i class="fl-dot fl-dot--cut"></i>${T.cut} <b>${r10(cut)} m³</b></span><span><i class="fl-dot fl-dot--fill"></i>${T.fill} <b>${r10(fill)} m³</b></span>`;
      /* Massenbilanz als Schild in der Zeichnung, sobald die Fläche steht */
      if (scene === 1) setChip(B.pts >= 4 && !B.hover && !B.hover3 && amt > 0.5 ? `${T.net} ${sg}${r10(net)} m³` : '');
    }

    function setScene(i) {
      scene = i;
      gA.classList.toggle('on', i === 0); gB.classList.toggle('on', i === 1);
      root.classList.toggle('is-row', i === 0);
      Object.assign(cam3, i === 0 ? ROW3.CAM : TER3.CAM);
      if (g3) g3.update();
      tabs.forEach((b, k) => { b.classList.toggle('on', k === i); b.setAttribute('aria-pressed', k === i ? 'true' : 'false'); });
      rows.forEach((r) => (r.hidden = +r.dataset.flRow !== i));
      svg.setAttribute('aria-label', T.alt[i]);
      setChip('');
      if (i === 0) paintRow(); else paintTerrain();
    }
    /* fertiger Zustand einer Szene (Nutzer wählt selbst, Ruhezustand, reduzierte Bewegung) */
    function settle(i) {
      if (i === 0) { A.len = ROW.X1 - ROW.X0; A.drawing = false; }
      else { B.amt = 1; B.pts = 4; B.hover = null; B.hover3 = null; B.bld = 1; }
      setScene(i);
    }
    tabs.forEach((b, i) => b.addEventListener('click', () => settle(i)));
    if (g3) g3.ready().then((ok) => {
      if (!ok) return;
      const F = window.PlotraFeat3D;
      use3 = true; datum = g3.datum; rel3 = g3.relief;
      /* Vorgabe der Höhe wie in der App: mittlere Geländehöhe in der Fläche (meanHeightIn), Regler ± 3 m */
      zMean3 = Math.round((datum + F.terrain.meanHeightIn(rel3, TER3.POLY)) * 10) / 10;
      inL.min = (zMean3 - 3).toFixed(1); inL.max = (zMean3 + 3).toFixed(1);
      if (Math.abs(B.z - zMean) < 1e-6) B.z = zMean3;
      root.classList.add('is-3d');
      if (scene === 0) paintRow(); else paintTerrain();
    });
    inS.addEventListener('input', () => { A.spacing = +inS.value; A.len = ROW.X1 - ROW.X0; A.drawing = false; setChip(''); paintRow(); });
    const setB = (patch) => { Object.assign(B, patch, { amt: 1, pts: 4, hover: null, hover3: null, bld: 1 }); paintTerrain(); };
    inL.addEventListener('input', () => setB({ z: +inL.value, lift: performance.now() }));
    inN.addEventListener('input', () => setB(B.prof === 'smooth' ? { w: +inN.value } : { n: +inN.value }));
    profs.forEach((b) => b.addEventListener('click', () => setB({ prof: b.dataset.flProf })));
    modes.forEach((b) => b.addEventListener('click', () => setB({ mode: b.dataset.flMode })));
    inH.addEventListener('input', () => { A.height = +inH.value; A.len = ROW.X1 - ROW.X0; A.drawing = false; setChip(''); paintRow(); });
    settle(only);

    if (reduce) return;
    const pl = player(root, { resume: () => 0, rest: () => { A.spacing = 8; A.height = 8; B.z = zM(); B.n = 1.5; B.w = 5; B.prof = 'smooth'; B.mode = 'cutfill'; settle(scene); } });
    const steps = [];
    /* Zeiger auf einen Punkt der Baumreihe (x in der SVG-Aufsicht); in 3D auf den Punkt im Bild, Leinwand mit object-fit: cover */
    const at3 = (pt, ms) => {
      const p = g3.project(pt);
      if (!p) return;
      const cv = root.querySelector('.fl-gl'), W = cv.clientWidth, H = cv.clientHeight;
      const dw = Math.max(W, H * 1.5), dh = dw / 1.5;
      pl.to(cv, (p[0] * dw - (dw - W) / 2) / W, (p[1] * dh - (dh - H) / 2) / H, ms);
    };
    const rowAt = (x, ms) => (use3 ? at3(rowEnd((x - ROW.X0) / (ROW.X1 - ROW.X0)), ms) : pl.toSvg(svg, x, ROW.Y, ms));
    /* Ecke i der Geländefläche (SVG-Aufsicht oder 3D) */
    const terAt = (i, ms) => (use3 ? at3(TER3.POLY[i], ms) : pl.toSvg(svg, TE.POLY[i][0] * K, TE.POLY[i][1] * K, ms));
    /* a) Linie ziehen, Bäume erscheinen im Abstand, dann Abstand 12 m → 8 m */
    steps.push(() => { A.spacing = 8; A.height = 8; A.len = 0; A.drawing = false; setScene(0); pl.show(); rowAt(ROW.X0, 520); return 600; });
    steps.push(() => {
      pl.click(); A.drawing = true; setChip(T.hint);
      const L = ROW.X1 - ROW.X0;
      pl.run(1900, (e) => { A.len = L * e; paintRow(); rowAt(ROW.X0 + A.len, 0); });
      return 1980;
    });
    steps.push(() => { pl.click(); setTimeout(() => pl.click(), 230); A.drawing = false; setChip(''); paintRow(); return 1000; });
    /* Baumhöhe 8 m → 14 m: die Kronen wachsen mit (0,6 × Höhe), dann Abstand 8 m → 12 m */
    steps.push(() => { pl.toThumb(inH, 8, 560); return 620; });
    steps.push(() => { pl.down(); pl.drag(inH, 14, 1300, (v) => { A.height = v; paintRow(); }); return 1360; });
    steps.push(() => { pl.up(); return 900; });
    steps.push(() => { pl.toThumb(inS, 8, 560); return 620; });
    steps.push(() => { pl.down(); pl.drag(inS, 12, 1200, (v) => { A.spacing = v; paintRow(); }); return 1260; });
    steps.push(() => { pl.up(); return 1600; });
    /* b) ebene Fläche zeichnen, Gelände passt sich an, dann die Höhe absenken */
    const stepB = steps.length;
    steps.push(() => {
      pl.show(); pl.click(); B.z = zM(); B.n = 1.5; B.w = 5; B.prof = 'smooth'; B.mode = 'cutfill'; B.amt = 0; B.pts = 0; B.hover = null; B.hover3 = null; B.bld = 0; setScene(1);
      terAt(0, 520);
      return 640;
    });
    /* Zeigerläufe enden nicht von selbst mit dem nächsten Schritt: ein später Rest darf die geschlossene Fläche nicht wieder öffnen */
    let tg = 0;
    [1, 2, 3, 0].forEach((n) => steps.push(() => {
      pl.click(); B.pts = n === 0 ? 4 : n;
      const a = TE.POLY[(n + 3) % 4], b = TE.POLY[n], a3 = TER3.POLY[(n + 3) % 4], b3 = TER3.POLY[n], my = ++tg;
      pl.run(430, (e) => {
        if (my !== tg) return;
        if (use3) { B.hover3 = { x: a3.x + (b3.x - a3.x) * e, y: a3.y + (b3.y - a3.y) * e }; paintTerrain(); at3(B.hover3, 0); return; }
        B.hover = [(a[0] + (b[0] - a[0]) * e) * K, (a[1] + (b[1] - a[1]) * e) * K]; paintTerrain(); pl.toSvg(svg, B.hover[0], B.hover[1], 0);
      });
      return 500;
    }));
    steps.push(() => { pl.click(); tg++; B.hover = null; B.hover3 = null; B.pts = 4; pl.run(950, (e) => { B.amt = e; paintTerrain(); }); return 1700; });
    /* Höhe: in 3D wie in der App die Fläche anheben (Auftrag mit Böschung), auf der SVG-Aufsicht absenken */
    const zUp = () => (use3 ? zM() + 2.5 : zM() - 1.2);
    steps.push(() => { pl.toThumb(inL, zM(), 620); return 680; });
    steps.push(() => { pl.down(); pl.drag(inL, zUp(), 1500, (v) => { B.z = Math.round(v * 10) / 10; B.lift = performance.now(); paintTerrain(); }); return 1560; });
    steps.push(() => { pl.up(); pl.run(600, (e) => { B.bld = e; paintTerrain(); }); return 1900; });
    /* weiche Böschung breiter: 5 m → 10 m */
    steps.push(() => { pl.toThumb(inN, 5, 560); return 620; });
    steps.push(() => { pl.down(); pl.drag(inN, 10, 1100, (v) => { B.w = Math.round(v * 2) / 2; paintTerrain(); }); return 1160; });
    steps.push(() => { pl.up(); return 1200; });
    /* 3D: Fläche unter das Gelände legen (Abtrag), dann nur Abtrag */
    steps.push(() => { if (!use3) return 0; pl.toThumb(inL, B.z, 560); return 620; });
    steps.push(() => { if (!use3) return 0; pl.down(); pl.drag(inL, zM() - 1.5, 1500, (v) => { B.z = Math.round(v * 10) / 10; B.lift = performance.now(); paintTerrain(); }); return 1560; });
    steps.push(() => { if (!use3) return 0; pl.up(); return 1200; });
    steps.push(() => { pl.to(modes[1], 0.5, 0.6, 520); return 580; });
    steps.push(() => { pl.click(); B.mode = 'cut'; paintTerrain(); return 2200; });
    pl.steps(only ? steps.slice(stepB) : steps.slice(0, stepB));
  }

  const boot = () => {
    document.querySelectorAll('[data-fl="fac"]').forEach((r) => { try { initFac(r); } catch (e) { console.error(e); } });
    document.querySelectorAll('[data-fl="veg"]').forEach((r) => { try { initVeg(r); } catch (e) { console.error(e); } });
  };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot); else boot();
})();
