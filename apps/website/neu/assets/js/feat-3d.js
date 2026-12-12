/* Gemeinsame 3D-Szenen der Funktionskarten „Vegetation“, „Parken“ und „Gelände“.
   Je gesicherter Szene ein Betrachter der App (assets/scene/plotra-scene.js), der außerhalb des Bildes rechnet:
   'feat' = assets/scene-feat/ (ebenes Grundstück in der Wilsdruffer Vorstadt, Dresden: Baumreihe, Parken),
   'ter'  = assets/scene-ter/  (Wiese am Elbhang in Loschwitz, Dresden: Geländemodellierung am Hang).
   Jede Karte hat ihre eigene Kamera und ein eigenes Bild, in das nach jedem Zeichnen kopiert wird.
   Die Karten melden ihre Objekte und ihre Zeichenvorschau – gezeichnet wird mit den Funktionen der App:
   setObjects, drawPreview, setVegetationPreview. */
(() => {
  'use strict';
  const small = matchMedia('(max-width: 860px)').matches;
  const W = small ? 540 : 720, H = Math.round(W / 1.5);
  const DIRS = { feat: 'assets/scene-feat/', ter: 'assets/scene-ter/' };
  const scenes = {};
  const sceneOf = (k) => scenes[k] || (scenes[k] = { key: k, st: 0, R: null, V: null, BASE: null, OPTS: null, BASE_RELIEF: null, raf: 0, objKey: '', modKey: '', modBox: null, aoT: 0, cards: new Set(), waiting: [] });

  /* Atempause beim Laden: ein Bild abwarten; solange keine Karte der Szene zu sehen ist (Vorladen), zusätzlich
     warten, bis die Seite nicht mehr rollt – so fällt kein Ladeschritt in eine Scrollbewegung. Das gilt auch, wenn
     die Karte schon im Bild ist: bis die Seite steht, zeigt sie ihren Lageplan (höchstens 30 s Warten je Schritt). */
  let rolled = 0;
  addEventListener('scroll', () => { rolled = performance.now(); }, { passive: true }); // jede Bewegung zählt, auch langsames Rollen
  const frame = () => new Promise((r) => { let d = 0; const go = () => { if (!d) { d = 1; r(); } }; requestAnimationFrame(() => setTimeout(go, 0)); setTimeout(go, 150); });
  async function pause(S) {
    await frame();
    for (let i = 0; i < 300 && performance.now() - rolled < 500; i++) await new Promise((r) => setTimeout(r, 100));
  }

  // Netzweite des Geländebodens: die flache Szene der Wilsdruffer Vorstadt kommt mit 3 m aus (Bild praktisch gleich,
  // Boden 107 000 statt 427 000 Dreiecke, Aufbau 40 statt 110 ms); der Hang in Loschwitz behält 1,5 m für die Modellierung
  const MESH = { feat: 3 };
  const DECKS = { feat: ['w370416702', 'w370416701', 'w370416700'] }; // Bahnbrücken bis 100 m um das Grundstück

  function load(S) {
    if (S.st) return;
    S.st = 1;
    const dk0 = document.documentElement.dataset.theme === 'dark';
    const root = document.querySelector('script[src*="assets/js/plotra.js"], script[src*="feat-3d.js"]').src.replace(/assets\/js\/.*$/, ''); // einzeln oder im Bündel
    const mod = new URL('assets/scene/', root).href, base = new URL(DIRS[S.key], root).href;
    const host = document.createElement('div');
    host.setAttribute('aria-hidden', 'true');
    host.style.cssText = `position:fixed;left:-${W + 400}px;top:0;width:${W}px;height:${H}px;pointer-events:none;contain:strict`;
    document.body.appendChild(host);
    const v = (document.querySelector('[data-v]') || {}).dataset?.v || '1';
    import(mod + 'plotra-scene.js?v=' + v)
      .then((m) => m.mount(host, base, {
        maxTexture: small ? 2048 : 4096,
        // Laden in Schritten: zwischen den aufgezeichneten Aufrufen der App bekommt der Browser ein Bild (pause),
        // sonst steht die Seite beim Aufbau der Szene über eine Sekunde am Stück
        step: () => pause(S),
        // die eigene Zeichenschleife des Betrachters sofort anhalten: sie rechnet sonst schon beim Aufbau Bilder der
        // halbfertigen Szene (bis 470 ms je Bild) – gezeichnet wird hier nur über tick()
        view: (V) => cancelAnimationFrame(V.raf),
        reliefMesh: MESH[S.key],
        // Dunkelmodus gleich mit dunklen Kartenbildern aufbauen statt hell und danach ein zweites Mal
        args: (k, a) => (k === 'setTheme' ? [dk0] : a),
        rename: (n) => (dk0 ? n.replace('.webp', '-dunkel.webp') : n),
        // nur die Brücken im Blickfeld der Karten: die übrigen (zwei Marienbrücken, 300 m entfernt) kosteten
        // 0,5 s Aufbau und 140 000 Dreiecke in jedem Bild, ohne je im Bild zu sein
        decks: (d) => !DECKS[S.key] || DECKS[S.key].includes(d.id),
      }))
      .then((r) => {
        const V = r.view;
        S.R = r; S.V = V;
        cancelAnimationFrame(V.raf); // eigener Takt: gezeichnet wird nur für eine Karte, die sich geändert hat
        V.renderer.setPixelRatio(1); V.resize();
        // Schatten (4096², ganze Szene) nicht in jedem Bild neu: das Licht steht fest, neu gerechnet wird nur,
        // wenn sich Objekte, Boden oder Gelände ändern (tick, theme) – spart rund ein Drittel je Bild
        V.renderer.shadowMap.autoUpdate = false; V.renderer.shadowMap.needsUpdate = true;
        if (small) V.aoEnabled = false;
        keep(V.renderer);
        const oa = r.data.calls.find((c) => c[0] === 'setObjects')[1];
        const all = r.revive(oa[0]);
        S.OPTS = { ...r.revive(oa[1]), selectedId: null, selectedIds: undefined, hoverId: null };
        S.BASE_RELIEF = r.revive({ __fn: 'setRelief' });
        S.BASE = all.filter((o) => o.type !== 'zone'); // ohne Zonenrand: die Karten zeigen nur ihre eigenen Objekte
        // Darkmode wie in der App: dunkles Thema und dunkle Kartenbilder für Boden und Umgebung (tools/karte-dunkel.py)
        const GR = {}, mx = small ? 2048 : 4096, call = (n) => (r.data.calls.find((c) => c[0] === n) || [])[1];
        const canv = (n) => GR[n] || (GR[n] = new Promise((res) => { const i = new Image(); i.onerror = () => res(null);
          i.onload = () => { const k = Math.min(1, mx / i.width), c = document.createElement('canvas'); c.width = Math.round(i.width * k); c.height = Math.round(i.height * k); c.getContext('2d').drawImage(i, 0, 0, c.width, c.height); res(c); };
          i.src = base + n; }));
        let thm = dk0;
        const theme = () => { const dk = document.documentElement.dataset.theme === 'dark'; if (dk === thm) return; thm = dk; V.setTheme(dk);
          const redo = () => { V.renderer.shadowMap.needsUpdate = true; S.cards.forEach((c) => (c.dirty = true)); kick(S); };
          ['setGround', 'setSurround'].forEach((fn) => { const a = call(fn); if (!a || !a[2] || !a[2].__canvas) return;
            canv(a[2].__canvas.replace('.webp', dk ? '-dunkel.webp' : '.webp')).then((c) => { if (!c || thm !== dk) return; V[fn](a[0], a[1], c, a[3]); redo(); }); });
          redo(); };
        theme(); addEventListener('plotra:theme', theme);
        // Shader vorab übersetzen lassen (parallel im Grafiktreiber), damit das erste Bild nicht daran hängt
        const fin = () => {
          S.st = 2;
          S.cards.forEach((c) => (c.dirty = true));
          S.waiting.splice(0).forEach((f) => f(true));
          kick(S);
        };
        return V.renderer.compileAsync ? V.renderer.compileAsync(V.scene, V.camera).then(fin, fin) : fin();
      })
      .catch((e) => { S.st = -1; console.warn('[PLOTRA] 3D-Szene der Karten nicht geladen', e); S.waiting.splice(0).forEach((f) => f(false)); });
  }


  /* ---- Geländemodellierung wie in der App (apps/web/src/lib/scene/terrainMod.ts, ohne Typen übernommen) ----
     Vieleck als ebene Fläche auf Höhe z, ringsum Böschung bis zum Bestandsgelände; Abtrag/Auftrag/Beides.
     Gerade: Neigung 1 : n, h' = clamp(h, z − d/n, z + d/n). Weich: feste Breite w, h' = mix(z, h, smoothstep(d / w)). */
  const MAX_RISE = 60, DEF_W = 5;
  function polygonDistance(poly, x, y) {
    let inside = false, best = Infinity;
    for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
      const a = poly[j], b = poly[i];
      if (b.y > y !== a.y > y && x < ((a.x - b.x) * (y - b.y)) / (a.y - b.y) + b.x) inside = !inside;
      const dx = b.x - a.x, dy = b.y - a.y, L2 = dx * dx + dy * dy;
      const t = L2 > 0 ? Math.max(0, Math.min(1, ((x - a.x) * dx + (y - a.y) * dy) / L2)) : 0;
      const d = Math.hypot(x - (a.x + t * dx), y - (a.y + t * dy));
      if (d < best) best = d;
    }
    return inside ? 0 : best;
  }
  const smooth01 = (t) => { const u = t <= 0 ? 0 : t >= 1 ? 1 : t; return u * u * (3 - 2 * u); };
  /** Höhe mit Abstand d vom Vieleck über dem Gelände h (terrainMod.ts: embankmentHeight) */
  function embankmentHeight(h, d, m) {
    if (m.profile === 'smooth') {
      const w = m.width || DEF_W;
      if (d >= w) return h;
      const t = m.z + (h - m.z) * smooth01(d / w);
      return m.mode === 'cut' ? Math.min(h, t) : m.mode === 'fill' ? Math.max(h, t) : t;
    }
    const band = d / m.slope;
    if (band > MAX_RISE) return h;
    const lo = m.z - band, hi = m.z + band;
    if (m.mode === 'cut') return Math.min(h, hi);
    if (m.mode === 'fill') return Math.max(h, lo);
    return Math.min(hi, Math.max(lo, h));
  }
  function prepare(m) {
    if (m.polygon.length < 3 || !Number.isFinite(m.z)) return null;
    const slope = Math.max(0.05, m.slope || 1.5), profile = m.profile === 'smooth' ? 'smooth' : 'straight', width = Math.max(0.5, m.width || DEF_W);
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    for (const p of m.polygon) { minX = Math.min(minX, p.x); minY = Math.min(minY, p.y); maxX = Math.max(maxX, p.x); maxY = Math.max(maxY, p.y); }
    return { ...m, slope, profile, width, minX, minY, maxX, maxY, reach: profile === 'smooth' ? width : MAX_RISE * slope };
  }
  function applyOne(m, h, x, y) {
    if (x < m.minX - m.reach || x > m.maxX + m.reach || y < m.minY - m.reach || y > m.maxY + m.reach) return h;
    return embankmentHeight(h, polygonDistance(m.polygon, x, y), m);
  }
  function applyTerrainMods(base, mods) {
    const ps = mods.map(prepare).filter(Boolean);
    if (!ps.length) return base;
    return (x, y) => { let h = base(x, y); for (const m of ps) h = applyOne(m, h, x, y); return h; };
  }
  function massBalance(before, m, cell = 1) {
    const p = prepare(m);
    if (!p) return { cut: 0, fill: 0, net: 0 };
    let rise = 0;
    const n = p.polygon.length;
    for (let i = 0; i < n; i++) {
      const a = p.polygon[i], b = p.polygon[(i + 1) % n];
      for (let k = 0; k < 8; k++) { const t = k / 8; rise = Math.max(rise, Math.abs(before(a.x + (b.x - a.x) * t, a.y + (b.y - a.y) * t) - p.z)); }
    }
    const r = (p.profile === 'smooth' ? p.width : Math.min(p.reach, Math.max(1, rise * 1.5 + 2) * p.slope)) + 1;
    const after = applyTerrainMods(before, [p]);
    let cut = 0, fill = 0;
    const A = cell * cell;
    for (let y = p.minY - r + cell / 2; y < p.maxY + r; y += cell)
      for (let x = p.minX - r + cell / 2; x < p.maxX + r; x += cell) {
        const d = after(x, y) - before(x, y);
        if (d > 1e-4) fill += d * A; else if (d < -1e-4) cut -= d * A;
      }
    return { cut, fill, net: fill - cut };
  }
  function meanHeightIn(h, poly, cell = 2) {
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    for (const p of poly) { minX = Math.min(minX, p.x); minY = Math.min(minY, p.y); maxX = Math.max(maxX, p.x); maxY = Math.max(maxY, p.y); }
    let s = 0, k = 0;
    for (let y = minY + cell / 2; y < maxY; y += cell) for (let x = minX + cell / 2; x < maxX; x += cell) if (polygonDistance(poly, x, y) === 0) { s += h(x, y); k++; }
    return k ? s / k : 0;
  }
  /* Boden nur im Ausschnitt der Fläche neu anheben – wie previewGround() der App (Höhe, Normalen, Schummerung wie
     shadeRelief()), aber ohne das ganze 490-m-Netz: sonst kostet jeder Schritt beim Ziehen rund 60 ms */
  function boxOf(mods) {
    let b = null;
    for (const m of mods) {
      const r = (m.profile === 'smooth' ? m.width || DEF_W : (Math.abs(m.z) + 4) * Math.max(0.05, m.slope || 1.5)) + 3;
      for (const p of m.polygon) b = b ? { x0: Math.min(b.x0, p.x - r), y0: Math.min(b.y0, p.y - r), x1: Math.max(b.x1, p.x + r), y1: Math.max(b.y1, p.y + r) } : { x0: p.x - r, y0: p.y - r, x1: p.x + r, y1: p.y + r };
    }
    return b;
  }
  function relift(V, h, box) {
    const lg = V.lastGround;
    if (!lg || !box) return;
    const L = { x: -0.5, y: 0.5, z: Math.SQRT1_2 }, ll = Math.hypot(L.x, L.y, L.z);
    L.x /= ll; L.y /= ll; L.z /= ll;
    for (const c of V.ground.children) {
      const g = c.geometry;
      if (!c.isMesh || !g || g.type !== 'PlaneGeometry' || !(g.parameters?.widthSegments > 1)) continue;
      const { width: w, height: hh, widthSegments: sx, heightSegments: sy } = g.parameters, nx = sx + 1;
      const dx = w / sx, dy = hh / sy;
      const i0 = Math.max(0, Math.floor((box.x0 - lg.center.x + w / 2) / dx) - 1), i1 = Math.min(sx, Math.ceil((box.x1 - lg.center.x + w / 2) / dx) + 1);
      const j0 = Math.max(0, Math.floor((hh / 2 - (box.y1 - lg.center.y)) / dy) - 1), j1 = Math.min(sy, Math.ceil((hh / 2 - (box.y0 - lg.center.y)) / dy) + 1);
      if (i0 > i1 || j0 > j1) continue;
      const pos = g.getAttribute('position'), P = pos.array;
      for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) { const k = j * nx + i; P[k * 3 + 2] = h(lg.center.x + P[k * 3], lg.center.y + P[k * 3 + 1]); }
      pos.needsUpdate = true;
      const nrm = g.getAttribute('normal'), N = nrm && nrm.array, col = g.getAttribute('color'), C = col && col.array;
      if (!N) continue;
      const z = (i, j) => P[(Math.max(0, Math.min(sy, j)) * nx + Math.max(0, Math.min(sx, i))) * 3 + 2];
      for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) {
        const gx = (z(i + 1, j) - z(i - 1, j)) / (2 * dx), gy = (z(i, j - 1) - z(i, j + 1)) / (2 * dy); // j wächst nach Süden
        const l = Math.hypot(gx, gy, 1), k = (j * nx + i) * 3;
        N[k] = -gx / l; N[k + 1] = -gy / l; N[k + 2] = 1 / l;
        if (C && c.material.map) {
          const d = N[k] * L.x + N[k + 1] * L.y + N[k + 2] * L.z;
          C[k] = C[k + 1] = C[k + 2] = Math.min(1.06, Math.max(0.84, 1 + (d / L.z - 1) * 0.75));
        }
      }
      nrm.needsUpdate = true;
      if (C) col.needsUpdate = true;
    }
    V.dirty = true;
  }


  /* Shader-Programme festhalten: jeder Demo-Schritt ersetzt Objekte samt Material; fällt dabei der letzte Nutzer
     eines Programms weg, verwirft three es und übersetzt es beim nächsten Schritt neu – bis zu 50 Übersetzungen je
     Sekunde, ein Kartenbild kostete so 12 statt 2 ms. Ein zusätzlicher Nutzer je Programm verhindert das. */
  function keep(R) {
    const draw = R.render.bind(R);
    R.render = (sc, cam) => { draw(sc, cam); const P = R.info.programs; if (P) for (let i = 0; i < P.length; i++) if (!P[i].__keep) { P[i].__keep = true; P[i].usedTimes++; } };
  }
  const kick = (S) => { if (!S.raf && S.st === 2) S.raf = requestAnimationFrame((t) => tick(S, t)); };
  /* Takt der Karten: je Bild des Browsers höchstens eine Karte, jede Karte höchstens 30-mal je Sekunde.
     Ein Bild der Szene kostet rund 950 000 Dreiecke; zwei Karten im selben Bild bei 60 Hz sprengen die 16 ms,
     dann ruckelt das Scrollen der ganzen Seite. Die Zeiger der Karten sind HTML und laufen weiter mit vollem Takt. */
  const GAP = 28;
  const wants = (c) => (c.dirty || c.settle) && (c.visible || !c.shown);

  function setCam(S, c) {
    const V = S.V, k = c.cam, az = (k.az * Math.PI) / 180, po = (k.polar * Math.PI) / 180, t = V.controls.target;
    const z = k.z ?? (S.BASE_RELIEF ? S.BASE_RELIEF(k.x, k.y) : V.heightAt({ x: k.x, y: k.y })) ?? 0;
    t.set(k.x, z, -k.y);
    V.perspective.position.set(t.x + k.dist * Math.sin(po) * Math.sin(az), t.y + k.dist * Math.cos(po), t.z + k.dist * Math.sin(po) * Math.cos(az));
    V.controls.update();
    V.perspective.updateMatrixWorld();
  }

  function render(S, c, moving) {
    const V = S.V;
    c.dirty = false;
    setCam(S, c);
    const d = c.draw ? c.draw() : null;
    if (d) V.drawPreview(d.points, d.cursor || null, d.polygon || null, 0, !!d.closed, d.opts || {});
    else V.clearOverlay();
    V.setVegetationPreview(c.ghosts ? c.ghosts() : []);
    V.updateSurroundFade();
    if (V.relief) V.reliefPass();
    V.renderFrame(V.camera, moving);
    const cam = V.camera;
    c.vp = cam.projectionMatrix.clone().multiply(cam.matrixWorldInverse);
    const g = c.ctx, cv = c.canvas;
    g.drawImage(V.renderer.domElement, 0, 0, cv.width, cv.height);
    if (c.after) c.after();
    if (!c.shown) { c.shown = true; c.onReady && c.onReady(); }
  }

  function tick(S, t) {
    S.raf = 0;
    if (S.st !== 2) return;
    const V = S.V, cards = S.cards;
    // die Karte, die am längsten nicht gezeichnet wurde; ist sie noch nicht wieder dran, wartet alles ein Bild
    let next = null, more = false;
    cards.forEach((c) => { if (!wants(c)) return; if (next) more = true; if (!next || (c.last || 0) < (next.last || 0)) next = c; });
    if (next && t - (next.last || 0) < GAP) { kick(S); return; }
    // Solange die Seite rollt, wird nicht gezeichnet: ein Bild der Szene kostet 6–10 ms, bei 120 Hz bleiben dem
    // Scrollen (Lenis, Hauptthread) nur 8 ms je Bild. Die Karten holen den Stand nach, sobald die Seite steht.
    if (next && performance.now() - rolled < 140) { kick(S); return; }
    const objs = [];
    cards.forEach((c) => { const o = c.objects ? c.objects() : null; if (o) objs.push(...o); });
    // Geländemodellierung der Karten: neue Höhenfunktion, Boden neu angehoben (previewGround), aufgelegte Flächen neu gebaut
    const mods = [];
    cards.forEach((c) => { const m = c.mods ? c.mods() : null; if (m) mods.push(...m); });
    const mk = JSON.stringify(mods);
    if (mk !== S.modKey) {
      S.modKey = mk;
      V.relief = applyTerrainMods(S.BASE_RELIEF, mods);
      const nb = boxOf(mods), ob = S.modBox, box = nb && ob ? { x0: Math.min(nb.x0, ob.x0), y0: Math.min(nb.y0, ob.y0), x1: Math.max(nb.x1, ob.x1), y1: Math.max(nb.y1, ob.y1) } : nb || ob;
      relift(V, V.relief, box);
      S.modBox = nb;
      S.stale = true; // Schatten auf dem neuen Gelände: erst wenn es ruht
      S.objKey = '';
    }
    const sel = [];
    cards.forEach((c) => { const x = c.selected ? c.selected() : null; if (x) sel.push(...x); });
    const key = JSON.stringify(objs) + sel.join();
    if (key !== S.objKey) { S.objKey = key; V.setObjects([...S.BASE, ...objs], { ...S.OPTS, selectedIds: new Set(sel) }); V.renderer.shadowMap.needsUpdate = true; S.stale = false; cards.forEach((c) => (c.dirty = true)); if (!next) cards.forEach((c) => { if (!next && wants(c)) next = c; else if (wants(c)) more = true; }); else more = true; }
    if (next) {
      next.last = t;
      if (next.dirty) {
        next.settle = false;
        render(S, next, true);
        // Schatten nachziehen, sobald das Gelände ruht (die Eckverschattung ist in jedem Bild schon enthalten)
        clearTimeout(S.aoT);
        S.aoT = setTimeout(() => { if (S.st !== 2 || !S.stale) return; S.stale = false; V.renderer.shadowMap.needsUpdate = true; cards.forEach((c) => { if (c.shown && c.visible) c.settle = true; }); kick(S); }, 260);
      } else { next.settle = false; render(S, next, false); }
    }
    if (more) kick(S);
  }

  /** Karte anmelden: { scene: 'feat' | 'ter', canvas, cam, objects(), draw(), ghosts(), mods(), selected(), after() } → Steuerung */
  function attach(c) {
    const S = sceneOf(c.scene || 'feat');
    c.ctx = c.canvas.getContext('2d');
    c.dirty = true; c.visible = false;
    S.cards.add(c);
    const box = c.canvas.parentNode; // die Leinwand ist bis zum Laden ausgeblendet: Größe und Sichtbarkeit am Rahmen
    const size = () => { const r = box.getBoundingClientRect(); if (!r.width) return; const w = Math.min(W, Math.round(r.width * Math.min(2, devicePixelRatio || 1))); c.canvas.width = w; c.canvas.height = Math.round(w / 1.5); c.dirty = true; kick(S); };
    new ResizeObserver(size).observe(box);
    new IntersectionObserver((es) => { c.visible = es[0].isIntersecting; if (c.visible) { load(S); c.dirty = true; kick(S); } }, { rootMargin: '300px 0px' }).observe(box);
    return {
      ready: () => (S.st === 2 ? Promise.resolve(true) : S.st === -1 ? Promise.resolve(false) : new Promise((f) => S.waiting.push(f))),
      get ok() { return S.st === 2; },
      get view() { return S.V; },
      /** Bestandsgelände (Höhe relativ zum Bezugspunkt) und Höhe des Bezugspunkts über NN */
      get relief() { return S.BASE_RELIEF; },
      get datum() { return S.R ? S.R.meta.reliefDatum : 0; },
      update() { c.dirty = true; kick(S); },
      /** Weltpunkt (Ost, Nord[, Höhe relativ]) → Anteil am Bild (0–1); ohne Höhe auf dem Gelände */
      project(p) {
        if (!c.vp || !S.R) return null;
        const v = new S.R.THREE.Vector3(p.x, p.z ?? S.V.heightAt(p) ?? 0, -p.y).applyMatrix4(c.vp);
        return [(v.x + 1) / 2, (1 - v.y) / 2];
      },
    };
  }

  /* Vorladen: die Szenen nacheinander aufbauen, während oben gelesen wird – nicht erst, wenn die Karten ins Bild
     rollen. Jeder Schritt wartet, bis die Seite still steht (pause). Auf kleinen Geräten und im Sparmodus bleibt es
     beim Laden kurz vor der Karte. */
  const idle = (f) => ('requestIdleCallback' in window ? requestIdleCallback(f, { timeout: 4000 }) : setTimeout(f, 800));
  function preload() {
    const list = Object.values(scenes).filter((S) => S.cards.size);
    const next = () => {
      const S = list.shift();
      if (!S) return;
      idle(async () => { for (let i = 0; i < 300 && performance.now() - rolled < 500; i++) await new Promise((r) => setTimeout(r, 100)); load(S); const done = () => setTimeout(next, 500); if (S.st === 2 || S.st === -1) done(); else S.waiting.push(done); });
    };
    next();
  }
  if (!small && !(navigator.connection && navigator.connection.saveData) && !matchMedia('(prefers-reduced-motion: reduce)').matches) {
    const arm = () => setTimeout(preload, 5000); // nach der Szene des Ablaufs (proc.js, 1,2 s)
    if (document.readyState === 'complete') arm(); else addEventListener('load', arm, { once: true });
  }

  window.PlotraFeat3D = {
    attach,
    get view() { return sceneOf('feat').V; },
    get relief() { return sceneOf('feat').BASE_RELIEF; },
    get datum() { const S = sceneOf('feat'); return S.R ? S.R.meta.reliefDatum : 0; },
    terrain: { applyTerrainMods, massBalance, meanHeightIn },
  };
})();
