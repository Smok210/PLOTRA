/* Gemeinsame 3D-Szene der Funktionskarten „Vegetation“ und „Parken“.
   Ein einziger Betrachter der App (assets/scene/plotra-scene.js) mit eigener gesicherter Szene (assets/scene-feat/:
   ebenes Grundstück in der Wilsdruffer Vorstadt, Dresden, ohne Entwurf) rechnet
   außerhalb des Bildes; jede Karte hat ihre eigene Kamera und ein eigenes Bild, in das nach jedem Zeichnen kopiert wird.
   Die Karten melden ihre Objekte (Baumreihe, Parkfläche) und ihre Zeichenvorschau (Linie, Vorschaubäume, Asphalt mit
   Markierungen) – gezeichnet wird mit den Funktionen der App: setObjects, drawPreview, setVegetationPreview. */
(() => {
  'use strict';
  const small = matchMedia('(max-width: 860px)').matches;
  const W = small ? 540 : 720, H = Math.round(W / 1.5);
  let st = 0, R = null, V = null, BASE = null, OPTS = null, raf = 0, objKey = '', aoT = 0;
  const cards = new Set(), waiting = [];

  function load() {
    if (st) return;
    st = 1;
    const root = document.querySelector('script[src*="feat-3d.js"]').src.replace(/assets\/js\/.*$/, '');
    const mod = new URL('assets/scene/', root).href, base = new URL('assets/scene-feat/', root).href;
    const host = document.createElement('div');
    host.setAttribute('aria-hidden', 'true');
    host.style.cssText = `position:fixed;left:-${W + 400}px;top:0;width:${W}px;height:${H}px;pointer-events:none;contain:strict`;
    document.body.appendChild(host);
    const v = (document.querySelector('[data-v]') || {}).dataset?.v || '1';
    import(mod + 'plotra-scene.js?v=' + v)
      .then((m) => m.mount(host, base, { maxTexture: small ? 2048 : 4096 }))
      .then((r) => {
        R = r; V = r.view;
        cancelAnimationFrame(V.raf); // eigener Takt: gezeichnet wird nur für eine Karte, die sich geändert hat
        V.renderer.setPixelRatio(1); V.resize();
        if (small) V.aoEnabled = false;
        const oa = r.data.calls.find((c) => c[0] === 'setObjects')[1];
        const all = r.revive(oa[0]);
        OPTS = { ...r.revive(oa[1]), selectedId: null, selectedIds: undefined, hoverId: null };
        BASE = all.filter((o) => o.type !== 'zone'); // ohne Zonenrand: die Karten zeigen nur Baumreihe und Parkfläche
        st = 2;
        cards.forEach((c) => (c.dirty = true));
        waiting.splice(0).forEach((f) => f(true));
        kick();
      })
      .catch((e) => { st = -1; console.warn('[PLOTRA] 3D-Szene der Karten nicht geladen', e); waiting.splice(0).forEach((f) => f(false)); });
  }

  const kick = () => { if (!raf && st === 2) raf = requestAnimationFrame(tick); };

  function setCam(c) {
    const k = c.cam, az = (k.az * Math.PI) / 180, po = (k.polar * Math.PI) / 180, t = V.controls.target;
    const z = k.z ?? V.heightAt({ x: k.x, y: k.y }) ?? 0;
    t.set(k.x, z, -k.y);
    V.perspective.position.set(t.x + k.dist * Math.sin(po) * Math.sin(az), t.y + k.dist * Math.cos(po), t.z + k.dist * Math.sin(po) * Math.cos(az));
    V.controls.update();
    V.perspective.updateMatrixWorld();
  }

  function render(c, moving) {
    c.dirty = false;
    setCam(c);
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
    if (!c.shown) { c.shown = true; c.onReady && c.onReady(); }
  }

  function tick() {
    raf = 0;
    if (st !== 2) return;
    const objs = [];
    cards.forEach((c) => { const o = c.objects ? c.objects() : null; if (o) objs.push(...o); });
    const key = JSON.stringify(objs);
    if (key !== objKey) { objKey = key; V.setObjects([...BASE, ...objs], OPTS); cards.forEach((c) => (c.dirty = true)); }
    let any = false;
    cards.forEach((c) => { if (c.dirty && (c.visible || !c.shown)) { render(c, true); any = true; } });
    // Eckverschattung, sobald nichts mehr läuft
    if (any) { clearTimeout(aoT); aoT = setTimeout(() => { if (st === 2 && V.aoEnabled) cards.forEach((c) => c.shown && c.visible && render(c, false)); }, 260); }
  }

  /** Karte anmelden: { canvas, cam, objects(), draw(), ghosts() } → Steuerung */
  function attach(c) {
    c.ctx = c.canvas.getContext('2d');
    c.dirty = true; c.visible = false;
    cards.add(c);
    const box = c.canvas.parentNode; // die Leinwand ist bis zum Laden ausgeblendet: Größe und Sichtbarkeit am Rahmen
    const size = () => { const r = box.getBoundingClientRect(); if (!r.width) return; const w = Math.min(W, Math.round(r.width * Math.min(2, devicePixelRatio || 1))); c.canvas.width = w; c.canvas.height = Math.round(w / 1.5); c.dirty = true; kick(); };
    new ResizeObserver(size).observe(box);
    new IntersectionObserver((es) => { c.visible = es[0].isIntersecting; if (c.visible) { load(); c.dirty = true; kick(); } }, { rootMargin: '300px 0px' }).observe(box);
    return {
      ready: () => (st === 2 ? Promise.resolve(true) : st === -1 ? Promise.resolve(false) : new Promise((f) => waiting.push(f))),
      get ok() { return st === 2; },
      update() { c.dirty = true; kick(); },
      /** Weltpunkt (Ost, Nord) → Anteil am Bild (0–1), auf dem Gelände */
      project(p) {
        if (!c.vp || !R) return null;
        const v = new R.THREE.Vector3(p.x, V.heightAt(p) ?? 0, -p.y).applyMatrix4(c.vp);
        return [(v.x + 1) / 2, (1 - v.y) / 2];
      },
    };
  }

  window.PlotraFeat3D = { attach, cards, kick, get view() { return V; } };
})();
