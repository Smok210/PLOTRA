/* Nachgebaute Animationen der Unterseiten (src/bauten.mjs): je Baustein eine GSAP-Zeitleiste als Schleife.
   Läuft nur, solange der Baustein im Bild ist; bei reduzierter Bewegung steht der Endzustand. */
(() => {
  const els = [...document.querySelectorAll('[data-bau]')];
  // Bei reduzierter Bewegung bleibt der Endzustand aus dem Markup stehen
  if (!els.length || !window.gsap || matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  const gsap = window.gsap;
  const de = document.documentElement.lang !== 'en';
  const nf = (v, d = 0) => v.toLocaleString(de ? 'de-DE' : 'en-GB', { minimumFractionDigits: d, maximumFractionDigits: d });
  const $ = (s, el) => el.querySelector(s), $$ = (s, el) => [...el.querySelectorAll(s)];
  const ROEM = ['', 'I', 'II', 'III', 'IV', 'V', 'VI', 'VII', 'VIII', 'IX', 'X'];
  const pts = (q) => q.map(([x, y]) => `${x.toFixed(1)},${(-y).toFixed(1)}`).join(' ');
  const signed = (r) => r.reduce((s, p, i) => { const q = r[(i + 1) % r.length]; return s + p[0] * q[1] - q[0] * p[1]; }, 0);
  const strips = (r, d) => { const s = signed(r) > 0; return r.map((a, i) => { const b = r[(i + 1) % r.length], dx = b[0] - a[0], dy = b[1] - a[1], L = Math.hypot(dx, dy), nx = s ? dy / L : -dy / L, ny = s ? -dx / L : dx / L; return [a, b, [b[0] + nx * d, b[1] + ny * d], [a[0] + nx * d, a[1] + ny * d]]; }); };
  const text = (el, t) => { if (el && el.textContent !== t) el.textContent = t; };

  const B = {
    // Abstandsflächen wachsen mit der Höhe; Haus 1 wird auf IX Geschosse gezogen, eine Fläche läuft über die Grenze
    abstand(el) {
      const G = JSON.parse(el.dataset.geo), grp = G.map((_, i) => $$(`[data-af="${i}"] polygon`, el));
      const roem = $$('[data-roem]', el), haus = $$('[data-haus]', el), vBad = $('[data-v="bad"]', el), vH = $('[data-v="h0"]', el);
      const S = { k: 0, h: G[0].h };
      const draw = () => {
        let bad = 0;
        G.forEach((g, i) => {
          const H = i === 0 ? S.h : g.h, d = Math.max(3, 0.4 * H) * S.k;
          strips(g.r, Math.max(0.01, d)).forEach((q, e) => {
            const b = g.lim[e] != null && d > g.lim[e];
            if (b) bad++;
            grp[i][e].setAttribute('points', pts(q)); grp[i][e].classList.toggle('is-bad', b);
          });
        });
        const f = Math.round(5 + (S.h - G[0].h) / 3);
        text(roem[0], ROEM[f]); haus[0].classList.toggle('is-aktiv', S.h > G[0].h + 0.3);
        text(vBad, String(bad)); vBad.parentNode.classList.toggle('is-bad', bad > 0);
        text(vH, `${nf(S.h, 1)} m · ${de ? 'Tiefe' : 'depth'} ${nf(Math.max(3, 0.4 * S.h), 1)} m`);
      };
      return gsap.timeline({ repeat: -1, onUpdate: draw })
        .fromTo(S, { k: 0 }, { k: 1, duration: 1.4, ease: 'power2.out' })
        .to(S, { h: 28, duration: 2.6, ease: 'power1.inOut' }, '+=1.2')
        .to(S, { h: G[0].h, duration: 1.8, ease: 'power2.inOut' }, '+=1.8')
        .to(S, { k: 1, duration: 2.4 });
    },
    // Grundstück, dann die Grundflächen (GRZ), dann die Geschosse (BGF, GFZ)
    lageplan(el) {
      const F = JSON.parse(el.dataset.f), haus = $$('[data-haus]', el), roem = $$('[data-roem]', el);
      const vB = $('[data-v="bebaut"]', el), vBgf = $('[data-v="bgf"]', el), vGrz = $('[data-v="grz"]', el), vGfz = $('[data-v="gfz"]', el);
      const bGrz = $('[data-bar="grz"]', el), bGfz = $('[data-bar="gfz"]', el);
      const S = { a: 0, g: 0 };
      const draw = () => {
        haus.forEach((h) => { h.style.opacity = Math.min(1, S.a * 1.4); });
        roem.forEach((r, i) => { const f = Math.max(1, Math.round(F[i] * S.g)); text(r, ROEM[f]); r.style.opacity = S.a > 0.6 ? 1 : 0; });
        text(vB, `${nf(Math.round(1754 * S.a))} m²`); text(vGrz, nf(0.49 * S.a, 2)); bGrz.style.setProperty('--v', (0.49 * S.a / 0.8).toFixed(3));
        text(vBgf, `${nf(Math.round(9071 * S.g))} m²`); text(vGfz, nf(2.54 * S.g, 2)); bGfz.style.setProperty('--v', (2.54 * S.g / 3.5).toFixed(3));
      };
      return gsap.timeline({ repeat: -1, repeatDelay: 0.4, onUpdate: draw })
        .fromTo(S, { a: 0, g: 0 }, { a: 1, duration: 1.6, ease: 'power2.out' }, 0.4)
        .to(S, { g: 1, duration: 2.6, ease: 'power1.inOut' }, '+=0.6')
        .to(S, { a: 1, duration: 3 });
    },
    // Uhr von 8 bis 20 Uhr (Normalzeit), hält um 18 Uhr; Schatten nach dem Sonnenstand in Dresden am 21. Juni
    schatten(el) {
      const G = JSON.parse(el.dataset.geo), grp = $('[data-sch]', el), uhr = $('[data-v="uhr"]', el), zeit = $('.bau__zeit', el);
      const polys = $$('polygon', grp), R = Math.PI / 180;
      const sonne = (hUtc) => {
        const g = (2 * Math.PI / 365) * (171 + (hUtc - 12) / 24);
        const eq = 229.18 * (0.000075 + 0.001868 * Math.cos(g) - 0.032077 * Math.sin(g) - 0.014615 * Math.cos(2 * g) - 0.040849 * Math.sin(2 * g));
        const dc = 0.006918 - 0.399912 * Math.cos(g) + 0.070257 * Math.sin(g) - 0.006758 * Math.cos(2 * g) + 0.000907 * Math.sin(2 * g) - 0.002697 * Math.cos(3 * g) + 0.00148 * Math.sin(3 * g);
        const ha = ((hUtc * 60 + eq + 4 * 13.74) / 4 - 180) * R, la = 51.06 * R;
        const cz = Math.sin(la) * Math.sin(dc) + Math.cos(la) * Math.cos(dc) * Math.cos(ha), zen = Math.acos(cz);
        let az = Math.acos(Math.max(-1, Math.min(1, (Math.sin(la) * cz - Math.sin(dc)) / (Math.cos(la) * Math.sin(zen))))) / R;
        az = ha > 0 ? (az + 180) % 360 : (540 - az) % 360;
        return { az, alt: 90 - zen / R };
      };
      const hull = (p0) => { const p = p0.slice().sort((a, b) => a[0] - b[0] || a[1] - b[1]), cr = (o, a, b) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]), lo = [], up = []; for (const q of p) { while (lo.length > 1 && cr(lo[lo.length - 2], lo[lo.length - 1], q) <= 0) lo.pop(); lo.push(q); } for (const q of p.reverse()) { while (up.length > 1 && cr(up[up.length - 2], up[up.length - 1], q) <= 0) up.pop(); up.push(q); } return lo.slice(0, -1).concat(up.slice(0, -1)); };
      const S = { t: 18 };
      const draw = () => {
        const s = sonne(S.t - 1), L0 = 1 / Math.tan(Math.max(1.5, s.alt) * R), a = s.az * R;
        let k = 0;
        G.forEach(({ h, q }) => q.forEach((qq) => { const L = Math.min(160, h * L0), dx = -Math.sin(a) * L, dy = -Math.cos(a) * L; polys[k++].setAttribute('points', pts(hull(qq.concat(qq.map(([x, y]) => [x + dx, y + dy]))))); }));
        const hh = Math.floor(S.t), mm = Math.floor((S.t - hh) * 60 / 15) * 15;
        text(uhr, `${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}`);
        zeit.style.setProperty('--t', ((S.t - 8) / 12).toFixed(3));
      };
      return gsap.timeline({ repeat: -1, onUpdate: draw })
        .fromTo(S, { t: 8 }, { t: 18, duration: 6.5, ease: 'none' })
        .to(S, { t: 20, duration: 1.6, ease: 'none' }, '+=1.8')
        .to(S, { t: 20, duration: 1 });
    },
    // Lärm breitet sich von den Straßen aus, die Fassaden zur Straße färben sich, dahinter Wohnen und Schlafen
    laerm(el) {
      const tl = gsap.timeline({ repeat: -1, repeatDelay: 0.6 });
      const L = $$('[data-l]', el), fl = $$('.bp-fl', el), fr = $$('.bp-fr', el), zw = $$('.bp-zw', el), zs = $$('.bp-zs', el), zt = $$('.bp-zt', el);
      tl.set([...L, ...fl, ...fr, ...zw, ...zs, ...zt], { opacity: 0 })
        .to(L, { opacity: 1, duration: 0.9, stagger: 0.35, ease: 'power1.out' }, 0.2)
        .to(fl, { opacity: 1, duration: 0.5 }, '+=0.2')
        .to(fr, { opacity: 1, duration: 0.5 }, '+=0.3')
        .to(zw, { opacity: 1, duration: 0.6 }, '+=0.4')
        .to(zs, { opacity: 1, duration: 0.6 }, '+=0.3')
        .to(zt, { opacity: 1, duration: 0.4 }, '<')
        .to({}, { duration: 3.2 })
        .to([...L, ...zw, ...zs, ...zt, ...fl, ...fr], { opacity: 0, duration: 0.6 });
      return tl;
    },
    // Zeiger klickt nacheinander drei Wohnungen; die Tafel zeigt Zimmer, Wohnfläche und Rettungsweg
    wohnung(el) {
      const U = $$('[data-u]', el), cur = $('[data-cur]', el), klick = $('.bp-klick', el);
      const vWo = $('[data-v="wo"]', el), vZi = $('[data-v="zi"]', el), vA = $('[data-v="a"]', el), vW = $('[data-v="w"]', el);
      const pick = [3, 2, 4].map((z) => U.find((u) => +u.dataset.z === z)).filter(Boolean);
      const at = (u) => u.dataset.c.split(',').map(Number);
      const zeig = (u) => {
        U.forEach((x) => x.classList.toggle('is-wahl', x === u)); el.classList.toggle('is-wahl', !!u);
        if (!u) return;
        text(vWo, `${de ? 'Haus' : 'Building'} ${u.dataset.h} · ${de ? '1. OG' : '1st floor'}`); text(vZi, `${u.dataset.z}-${de ? 'Zi.' : 'rm'}`);
        text(vA, `${nf(+u.dataset.a, 1)} m²`); text(vW, `${nf(+u.dataset.w, 1)} m`);
      };
      const tl = gsap.timeline({ repeat: -1 });
      const [x0, y0] = at(pick[0]);
      tl.call(() => zeig(null)).set(cur, { x: x0 + 18, y: y0 + 14, opacity: 0 }).to(cur, { opacity: 1, duration: 0.3 });
      pick.forEach((u) => {
        const [x, y] = at(u);
        tl.to(cur, { x, y, duration: 0.9, ease: 'power2.inOut' })
          .fromTo(klick, { attr: { r: 0.5 }, opacity: 0.8 }, { attr: { r: 5 }, opacity: 0, duration: 0.5, ease: 'power1.out' })
          .call(() => zeig(u), null, '<')
          .to({}, { duration: 2 });
      });
      tl.to(cur, { opacity: 0, duration: 0.3 });
      return tl;
    },
    // Beide Varianten bauen sich auf, die Zahlen zählen hoch, dann der Unterschied
    vergleich(el) {
      const I = $$('[data-vgl]', el), tl = gsap.timeline({ repeat: -1, repeatDelay: 0.5 });
      I.forEach((it, k) => {
        const hs = $$('.bp-haus polygon', it), r = $$('.bp-roem', it), z = $$('[data-z]', it), plus = $('.bau__plus', it);
        const S = { v: 0 };
        tl.set([...hs, ...r], { opacity: 0 }, 0).set(it, { opacity: 0.5 }, 0);
        if (plus) tl.set(plus, { opacity: 0 }, 0);
        tl.to(it, { opacity: 1, duration: 0.3 }, k * 1.6 + 0.2)
          .to(hs, { opacity: 1, duration: 0.6, stagger: 0.08 }, '<')
          .to(r, { opacity: 1, duration: 0.3 }, '>-0.1')
          .to(S, { v: 1, duration: 1.2, ease: 'power2.out', onUpdate: () => z.forEach((e) => { const zz = +e.dataset.z; text(e, e.dataset.v === 'gfz' ? nf(zz * S.v, 2) : `${nf(Math.round(zz * S.v))} m²`); }) }, '<');
        if (plus) tl.to(plus, { opacity: 1, duration: 0.4 }, '>');
      });
      tl.to({}, { duration: 3.5 });
      return tl;
    },
    // Rechnung Schritt für Schritt; 64 Plätze, davon fallen 19 durch die Lage weg
    stellplatz(el) {
      const st = $$('[data-step]', el), sl = $$('[data-s]', el), weg = sl.filter((s) => s.classList.contains('weg')), n = $('[data-v="n"]', el), erg = $('.bau__erg', el);
      const S = { n: 0 };
      const tl = gsap.timeline({ repeat: -1, repeatDelay: 0.6 });
      tl.set([...st, erg], { opacity: 0 }).set(sl, { opacity: 0 }).set(weg, { opacity: 0 })
        .call(() => el.classList.remove('is-weg'))
        .to(st[0], { opacity: 1, duration: 0.4 }, 0.2)
        .to(sl, { opacity: 1, duration: 0.25, stagger: 0.012 }, '<')
        .to(st[1], { opacity: 1, duration: 0.4 }, '+=0.6')
        .call(() => el.classList.add('is-weg'))
        .to(weg, { opacity: 0.25, duration: 0.5, stagger: 0.02 }, '<')
        .to(st[2], { opacity: 1, duration: 0.4 }, '+=0.4')
        .to(erg, { opacity: 1, duration: 0.4 }, '+=0.3')
        .fromTo(S, { n: 0 }, { n: 45, duration: 1, ease: 'power2.out', onUpdate: () => text(n, String(Math.round(S.n))) }, '<')
        .to({}, { duration: 3 });
      return tl;
    },
    // Zeiger wandert durch die Formate; je Format erscheint die Datei
    ausgabe(el) {
      const F = $$('[data-f]', el), D = $$('[data-d]', el), tl = gsap.timeline({ repeat: -1 });
      [0, 2, 3, 6, 7].forEach((i) => {
        tl.call(() => { F.forEach((f, k) => f.classList.toggle('on', k === i)); D.forEach((d, k) => d.classList.toggle('on', k === i)); })
          .fromTo(D[i], { y: 14, opacity: 0 }, { y: 0, opacity: 1, duration: 0.5, ease: 'power2.out' })
          .to({}, { duration: 1.6 });
      });
      return tl;
    },
  };

  const io = new IntersectionObserver((es) => es.forEach((e) => {
    const el = e.target;
    if (e.isIntersecting) {
      if (!el._tl) { try { el._tl = B[el.dataset.bau](el); } catch (err) { console.warn('bau', el.dataset.bau, err); return; } }
      el._tl.play();
    } else if (el._tl) el._tl.pause();
  }), { threshold: 0.2 });
  els.forEach((el) => io.observe(el));
})();
