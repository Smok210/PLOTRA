/* PLOTRA Website: Bewegung und Interaktion. Braucht gsap, ScrollTrigger, SplitText, Lenis. */
(() => {
  const $ = (s, r = document) => r.querySelector(s);
  const $$ = (s, r = document) => [...r.querySelectorAll(s)];
  const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const desktop = matchMedia('(min-width: 861px)');
  const lang = document.documentElement.lang || 'de';
  const fmt = (n) => Math.round(n).toLocaleString(lang === 'de' ? 'de-DE' : 'en-US');
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const body = document.body;

  gsap.registerPlugin(ScrollTrigger, SplitText);
  gsap.defaults({ ease: 'expo.out', duration: 1 });

  /* ---------- Weiches Scrollen ---------- */
  let lenis = null;
  if (!reduce && window.Lenis) {
    lenis = new Lenis({ lerp: 0.1, anchors: false });
    lenis.on('scroll', ScrollTrigger.update);
    gsap.ticker.add((t) => lenis.raf(t * 1000));
    gsap.ticker.lagSmoothing(0);
  }
  const scrollTo = (target) => (lenis ? lenis.scrollTo(target, { duration: 1.4 }) : target.scrollIntoView({ behavior: reduce ? 'auto' : 'smooth' }));
  document.addEventListener('click', (e) => {
    const a = e.target.closest('a[href^="#"]');
    if (!a || a.getAttribute('href').length < 2) return;
    const t = document.getElementById(a.getAttribute('href').slice(1));
    if (!t) return;
    e.preventDefault();
    closeNav();
    scrollTo(t);
    history.replaceState(null, '', a.getAttribute('href'));
  });

  /* ---------- Text einblenden ---------- */
  function splitLines(el) {
    el.classList.add('is-ready');
    if (reduce) return;
    SplitText.create(el, {
      type: 'lines', mask: 'lines', linesClass: 'ln', autoSplit: true, aria: 'none',
      onSplit: (self) => gsap.from(self.lines, { yPercent: 135, duration: 1.1, stagger: 0.09, scrollTrigger: { trigger: el, start: 'top 90%', once: true } }),
    });
  }
  function heroIn(el, delay = 0) {
    el.classList.add('is-ready');
    if (reduce) return;
    const lines = $$('.hero__l', el);
    const targets = lines.length ? lines : [el];
    targets.forEach((line, i) => {
      const s = SplitText.create(line, { type: lines.length ? 'chars' : 'lines,chars', mask: lines.length ? undefined : 'lines', linesClass: 'ln' });
      gsap.from(s.chars, { yPercent: 130, rotationX: -85, opacity: 0, transformOrigin: '50% 100% -30px', duration: 1.2, stagger: 0.022, delay: delay + i * 0.14 });
    });
  }

  /* ---------- Loader und Einstieg ---------- */
  function intro() {
    body.classList.remove('is-loading');
    window.dispatchEvent(new CustomEvent('plotra:intro'));
    $$('[data-split="hero"]').forEach((el) => heroIn(el, 0.05));
    if (!reduce) {
      gsap.from('.hdr > *', { y: -40, opacity: 0, duration: 1.2, stagger: 0.08, delay: 0.3, clearProps: 'transform,opacity' });
      gsap.from('.hero__teaser, .addr--hero, .hero__hud, .shero__lead, .shero__cta, .shero__fig, .crumb', { y: 30, opacity: 0, duration: 1.2, stagger: 0.1, delay: 0.7, clearProps: 'transform,opacity' });
    }
    ScrollTrigger.refresh();
  }

  function runLoader() {
    const loader = $('.loader');
    // Vorspann nur beim ersten Laden je Sitzung (Nutzer 7.12.)
    const seen = document.documentElement.classList.contains('vorspann-gesehen');
    try { sessionStorage.setItem('plotra-vorspann', '1'); } catch (e) { /* privat */ }
    if (!loader || reduce || seen) { loader && loader.remove(); intro(); return; }
    lenis && lenis.stop();
    const shards = $$('.loader__mark .mark__s');
    const dirs = [[1, -1], [1, 1], [-1, 1], [-1, -1]];
    const num = $('.loader__num'), step = $('.loader__step');
    const steps = JSON.parse(step.dataset.steps);
    const count = { v: 0 };
    gsap.set(shards, { svgOrigin: '16 16', x: (i) => dirs[i][0] * 30, y: (i) => dirs[i][1] * 30, rotation: (i) => (i % 2 ? -120 : 120), opacity: 0 });
    gsap.set('.loader__word span', { y: 0, yPercent: 110 }); // y: 0, sonst zählt GSAP die CSS-Startlage als Pixel-Versatz dazu
    const tl = gsap.timeline({ onComplete: () => { loader.classList.add('is-done'); loader.remove(); } });
    // Die Animation darf länger laufen; warten muss die Seite davor höchstens kurz (Schriften max. 250 ms, Nutzer 7.12.)
    tl.to(shards, { x: 0, y: 0, rotation: 0, opacity: 1, duration: 1.5, ease: 'expo.inOut', stagger: 0.07 }, 0.1)
      .to(count, { v: 100, duration: 2.1, ease: 'power2.inOut', onUpdate: () => { num.textContent = Math.round(count.v); step.textContent = steps[Math.min(steps.length - 1, Math.floor(count.v / (100 / steps.length)))]; } }, 0.1)
      // Wortmarke: Zeitpunkte wie vor dem 10.12. (Nutzer: so passte es)
      .to('.loader__word span', { yPercent: 0, duration: 0.9 }, 1.1)
      .to('.loader__mark', { rotation: 90, duration: 1, ease: 'expo.inOut', transformOrigin: '50% 50%' }, 1.5)
      .to('.loader__word span', { yPercent: -110, duration: 0.6, ease: 'expo.in' }, 2.2)
      .to('.loader__foot', { opacity: 0, duration: 0.4 }, 2.3)
      .to('.loader__mark', { scale: 9, rotation: 180, duration: 1.1, ease: 'expo.in', transformOrigin: '50% 50%' }, 2.4)
      .to('.loader__mark', { opacity: 0, duration: 0.35 }, 3.15)
      .add(() => { lenis && lenis.start(); intro(); }, 2.88)
      .to(loader, { clipPath: 'inset(0 0 100% 0)', duration: 1, ease: 'expo.inOut' }, 2.95);
    gsap.set(loader, { clipPath: 'inset(0 0 0% 0)' });
  }

  /* ---------- Logo: auf der Startseite nur nach oben zum Hero, ohne neu zu laden ---------- */
  $$('.hdr__logo').forEach((a) => a.addEventListener('click', (e) => {
    if (!body.classList.contains('is-home') || e.metaKey || e.ctrlKey || e.shiftKey || e.button) return;
    e.preventDefault();
    if (lenis) lenis.scrollTo(0, { duration: 1.2 }); else window.scrollTo({ top: 0, behavior: reduce ? 'auto' : 'smooth' });
    if (location.hash) history.replaceState(null, '', location.pathname + location.search);
  }));

  /* ---------- Kopf und Menü ---------- */
  const nav = $('.nav'), panel = $('.nav__panel'), hdr = $('.hdr');
  let navOpen = false, navTimer, navView = '';
  // Drei Ansichten (Produkt, Für wen, Ressourcen) in einem Feld; am Handy (Menü-Knopf) alle untereinander
  const viewBreite = { produkt: 560, wer: 760, res: 640 };
  function zeigeView(v) {
    navView = v;
    $$('.nav__view', panel).forEach((el) => el.classList.toggle('is-on', !v || el.dataset.view === v));
    $$('[data-panel]', nav).forEach((b) => b.setAttribute('aria-expanded', String(navOpen && (!v || b.dataset.panel === v))));
    nav.classList.toggle('is-alle', !v);
  }
  function breite() { return Math.min(desktop.matches ? (viewBreite[navView] || 760) : 420, innerWidth - 32); }
  function openNav(v) {
    if (!nav) return;
    const shell = $('.nav__shell', nav);
    if (navOpen) {
      if (v === navView) return;
      const h0 = panel.offsetHeight;
      zeigeView(v);
      gsap.to(shell, { width: Math.max(+shell.dataset.w || 0, breite()), duration: reduce ? 0 : 0.5, ease: 'expo.out' });
      gsap.fromTo(panel, { height: h0 }, { height: 'auto', duration: reduce ? 0 : 0.5, ease: 'expo.out' });
      if (!reduce) gsap.fromTo($$('.nav__view.is-on > *', panel), { opacity: 0, y: 8 }, { opacity: 1, y: 0, duration: 0.4, stagger: 0.03 });
      return;
    }
    navOpen = true;
    nav.classList.add('is-open');
    zeigeView(v);
    $('.nav__toggle', nav).setAttribute('aria-expanded', 'true');
    const t = $('.nav__toggle-txt'); if (t) t.textContent = t.dataset.open;
    if (!gsap.isTweening(shell) || !shell.dataset.w) shell.dataset.w = shell.offsetWidth;
    gsap.to(shell, { width: Math.max(shell.offsetWidth, breite()), duration: reduce ? 0 : 0.6, ease: 'expo.out' });
    gsap.to(panel, { height: 'auto', duration: reduce ? 0 : 0.6, ease: 'expo.out' });
    if (!reduce) gsap.fromTo($$('.nav__view.is-on .nav__row, .nav__view.is-on .nav__card, .nav__view.is-on .nav__themen, .nav__view.is-on .nav__note', panel), { opacity: 0, y: 14 }, { opacity: 1, y: 0, duration: 0.6, stagger: 0.04, delay: 0.08 });
  }
  function closeNav() {
    if (!navOpen) return;
    navOpen = false;
    nav.classList.remove('is-open');
    $$('[data-panel], .nav__toggle', nav).forEach((b) => b.setAttribute('aria-expanded', 'false'));
    const t = $('.nav__toggle-txt'); if (t) t.textContent = t.dataset.closed;
    const shell = $('.nav__shell', nav); gsap.to(shell, { width: +shell.dataset.w, duration: reduce ? 0 : 0.45, ease: 'expo.inOut', onComplete: () => !navOpen && gsap.set(shell, { clearProps: 'width' }) });
    gsap.to(panel, { height: 0, duration: reduce ? 0 : 0.45, ease: 'expo.inOut' });
  }
  if (nav) {
    const shell = $('.nav__shell', nav);
    $$('[data-panel]', nav).forEach((trigger) => {
      const v = trigger.dataset.panel;
      trigger.addEventListener('mouseenter', () => { if (desktop.matches) { clearTimeout(navTimer); openNav(v); } });
      trigger.addEventListener('focus', () => desktop.matches && openNav(v));
      // Erster Klick öffnet das Feld, der zweite folgt dem Link
      trigger.addEventListener('click', (e) => { if (desktop.matches && !(navOpen && navView === v)) { e.preventDefault(); e.stopPropagation(); openNav(v); } }, true);
    });
    shell.addEventListener('mouseleave', () => { if (desktop.matches) { clearTimeout(navTimer); navTimer = setTimeout(closeNav, 180); } });
    shell.addEventListener('mouseenter', () => clearTimeout(navTimer));
    $$('.nav__link:not([data-panel])', nav).forEach((l) => l.addEventListener('mouseenter', () => { if (desktop.matches) { clearTimeout(navTimer); navTimer = setTimeout(closeNav, 120); } }));
    $('.nav__toggle', nav).addEventListener('click', () => (navOpen ? closeNav() : openNav('')));
    document.addEventListener('keydown', (e) => e.key === 'Escape' && closeNav());
    document.addEventListener('click', (e) => { if (navOpen && !nav.contains(e.target)) closeNav(); });
    let navY = 0;
    addEventListener('scroll', () => { if (navOpen && desktop.matches && Math.abs(scrollY - navY) > 80) closeNav(); if (!navOpen) navY = scrollY; }, { passive: true });
  }

  // Logo hell/dunkel je nach Abschnitt darunter
  $$('.step__card--blue, .step__card--night, .step__card--navy, .exp, .shero--blue, .shero--night, .foot').forEach((el) => (el.dataset.tone = 'dark'));
  let toneRaf = 0, toneAt = 0, toneT = 0;
  function tone() {
    toneRaf = 0; toneAt = performance.now();
    if (!hdr) return;
    const els = document.elementsFromPoint(Math.min(60, innerWidth / 6), 38);
    let dark = false;
    for (const el of els) {
      if (hdr.contains(el) || el.closest('.loader')) continue;
      const t = el.closest('[data-tone]');
      dark = !!t && t.dataset.tone === 'dark';
      break;
    }
    hdr.classList.toggle('hdr--dark', dark);
  }
  // höchstens alle 120 ms: elementsFromPoint erzwingt Layout und Treffertest, beim Scrollen sonst in jedem Bild
  const queueTone = () => {
    if (toneRaf || toneT) return;
    const w = 120 - (performance.now() - toneAt);
    if (w <= 0) toneRaf = requestAnimationFrame(tone); else toneT = setTimeout(() => { toneT = 0; toneRaf = requestAnimationFrame(tone); }, w);
  };
  addEventListener('scroll', queueTone, { passive: true });
  // Logo weicht beim Abwärtsscrollen, kommt beim Aufwärtsscrollen zurück
  let lastY = scrollY;
  addEventListener('scroll', () => {
    if (!hdr) return;
    const y = scrollY;
    if (Math.abs(y - lastY) < 6) return;
    hdr.classList.toggle('hdr--away', y > lastY && y > innerHeight * 0.6);
    lastY = y;
  }, { passive: true });
  addEventListener('resize', queueTone);

  /* ---------- Allgemeines Einblenden ---------- */
  const io = new IntersectionObserver((es) => es.forEach((e) => { if (e.isIntersecting) { e.target.classList.add('is-in'); io.unobserve(e.target); } }), { rootMargin: '0px 0px -8% 0px' });
  $$('[data-reveal]').forEach((el) => io.observe(el));

  function counters(root) {
    $$('[data-count]', root).forEach((el) => {
      const o = { v: 0 };
      gsap.to(o, { v: +el.dataset.count, duration: reduce ? 0 : 1.6, ease: 'power3.out', delay: 0.4, onUpdate: () => (el.textContent = fmt(o.v)) });
    });
  }
  async function typeInto(el, text, speed = 28) {
    el.textContent = '';
    if (reduce) { el.textContent = text; return; }
    for (const ch of text) { el.textContent += ch; await sleep(speed + Math.random() * 30); }
  }

  /* ---------- Wert: Satz füllt sich beim Scrollen ---------- */
  $$('[data-fill]').forEach((el) => {
    if (reduce) return;
    const ws = $$('.w', el);
    ScrollTrigger.create({
      trigger: el, start: 'top 82%', end: 'bottom 48%', scrub: true,
      onUpdate: (st) => { const p = st.progress * (ws.length + 4); ws.forEach((w, i) => (w.style.opacity = 0.14 + 0.86 * gsap.utils.clamp(0, 1, (p - i) / 4))); },
    });
  });

  /* ---------- Problem: Zahlen zählen hoch ---------- */
  $$('[data-facts]').forEach((root) => {
    if (reduce) { root.classList.add('is-in'); return; }
    const nums = $$('[data-count]', root);
    nums.forEach((b) => (b.textContent = '0'));
    ScrollTrigger.create({ trigger: root, start: 'top 78%', once: true, onEnter: () => root.classList.add('is-in') || nums.forEach((b, k) => { const o = { v: 0 }; gsap.to(o, { v: +b.dataset.count, duration: 1.4, delay: k * 0.25, ease: 'power3.out', onUpdate: () => (b.textContent = fmt(o.v)) }); }) });
  });

  /* ---------- Ablauf: ein Fenster bleibt stehen, fünf Schritte laufen beim Scrollen darin ab ---------- */
  (() => {
    const root = $('[data-proc]');
    if (!root) return;
    const parts = $$('.proc__step', root), views = $$('.proc__view', root), tabs = $$('.proc__tabs li', root), track = $('.proc__track', root);
    // Szenen (assets/js/scenes.js): der Fortschritt p (0–1) eines Schritts bestimmt den Stand der Animation.
    // Am Rechner kommt p aus dem Scrollen, auf dem Telefon läuft jede Szene einmal von selbst durch.
    const clamp01 = (v) => Math.max(0, Math.min(1, v));
    const s1text = $('[data-s1-text]', root), s1total = $('[data-s1-total]', root), s1items = $$('.u-list--sync li', root), s3count = $('[data-s3-count]', root);
    const tweenNum = (el, to) => {
      if (!el || el._to === to) return;
      el._to = to; el._o = el._o || { v: 0 };
      gsap.to(el._o, { v: to, duration: 0.5, ease: 'power2.out', overwrite: true, onUpdate: () => (el.textContent = fmt(el._o.v)) });
    };
    const seqs = views.map((v, i) => {
      const el = $('[data-seq]', v);
      if (!el || !window.PlotraScenes) return null;
      const draw = window.PlotraScenes.mount(el, i);
      return (p) => {
        draw(p);
        if (i === 0 && s1text) {
          // Bedienfeld läuft mit der Szene: Adresse tippen, dann die Flurstücke
          const full = s1text.dataset.s1Text;
          s1text.textContent = full.slice(0, Math.round(clamp01((p - 0.04) / 0.175) * full.length));
          const shown = p < 0.355 ? 0 : p < 0.415 ? 1 : p < 0.475 ? 2 : 3;
          s1items.forEach((li, j) => li.classList.toggle('is-in', j < shown));
          tweenNum(s1total, [0, 180, 440, 3560][shown]);
        }
        if (i === 2 && s3count) { const n = Math.round(20 * clamp01((p - 0.08) / 0.475)); if (s3count._n !== n) { s3count._n = n; s3count.textContent = n; } }
      };
    });
    seqs.forEach((f) => f && f(0)); seqs[0] && seqs[0](0);
    const autoplay = (i) => {
      if (!seqs[i]) return;
      if (reduce) { seqs[i](1); return; }
      const o = { p: 0 };
      gsap.to(o, { p: 1, duration: [5, 8, 14, 12, 10][i], ease: 'none', onUpdate: () => seqs[i](o.p) });
    };
    const seen = new Set();
    const activate = (i) => {
      if (seen.has(i)) return;
      seen.add(i); counters(parts[i]);
      $$('[data-type]', parts[i]).forEach((t) => typeInto(t, t.dataset.type, 40));
    };
    ScrollTrigger.matchMedia({
      '(prefers-reduced-motion: no-preference)': () => {
        let cur = -1;
        const show = (i) => {
          if (i === cur) return;
          cur = i;
          parts.forEach((el, j) => el.classList.toggle('is-on', j === i));
          tabs.forEach((el, j) => el.classList.toggle('is-cur', j === i));
          activate(i);
        };
        gsap.set(views, { autoAlpha: 0 }); gsap.set(views[0], { autoAlpha: 1 });
        // Der Ablauf spielt von selbst, solange die Bühne im Bild ist; die Reiter springen zu einem Schritt.
        const tl = gsap.timeline({
          paused: true,
          defaults: { ease: 'none' },
          onUpdate() {
            const t = tl.time();
            const i = Math.max(0, Math.min(4, Math.floor(t)));
            show(i);
            // kurz vor dem Wechsel übernimmt schon die nächste Szene (die 3D-Fläche wandert mit, die alte behält ein Standbild)
            // jede Szene läuft bis kurz vor den Wechsel, damit am Ende kein langes Standbild steht
            // Grundstück → Standort ist ein durchgehender Zoom: er läuft bis zum Wechsel, ohne Standbild dazwischen
            const ed = i === 0 ? 0.97 : 0.9;
            if (i < 4 && t - i > ed) seqs[i + 1] && seqs[i + 1](0);
            else seqs[i] && seqs[i](clamp01((t - i - 0.02) / (ed - 0.04)));
            tabs.forEach((el, j) => el.style.setProperty('--p', Math.max(0, Math.min(1, t - j)).toFixed(3)));
          },
        });
        // 1 → 2: dieselbe Karte, nur die Ebenen kommen dazu. Ab 2 → 3 seitliche Fahrt, die Karte bleibt flach:
        // das Alte nach links hinaus, das Neue von rechts herein.
        tl.set(views[0], { autoAlpha: 0 }, 0.97).set(views[1], { autoAlpha: 1 }, 0.97)
          .to(views[1], { xPercent: -14, autoAlpha: 0, duration: 0.14, ease: 'power1.in' }, 1.86)
          .fromTo(views[2], { autoAlpha: 0, xPercent: 14 }, { autoAlpha: 1, xPercent: 0, duration: 0.14, ease: 'power2.out' }, 1.9)
          .to(views[2], { xPercent: -14, autoAlpha: 0, duration: 0.14, ease: 'power1.in' }, 2.86)
          .fromTo(views[3], { autoAlpha: 0, xPercent: 14 }, { autoAlpha: 1, xPercent: 0, duration: 0.14, ease: 'power2.out' }, 2.9)
          .to(views[3], { xPercent: -14, autoAlpha: 0, duration: 0.14, ease: 'power1.in' }, 3.86)
          .fromTo(views[4], { autoAlpha: 0, xPercent: 14 }, { autoAlpha: 1, xPercent: 0, duration: 0.14, ease: 'power2.out' }, 3.9)
          .set({}, {}, 5);
        show(0);
        // alle Schritte im Tempo von „Grundstück“ (Nutzer 7.12.): etwa ein Takt je 1,2–1,4 s
        const DUR = [6, 10, 11, 14, 9];
        let t = 0, on = true, st = null;
        const endEl = $('[data-proc-end]', root), endIn = endEl && $('input', endEl);
        const endBusy = () => !!endIn && (document.activeElement === endIn || endIn.value.trim() !== '');
        let endState = null;
        const endOn = (v) => { if (!endEl || v === endState) return; endState = v; root.classList.toggle('is-end', v); endEl.inert = !v; };
        const tick = (time, dt) => {
          if (!on || !st || !st.isActive || document.hidden) return;
          // am Ende steht das Eingabefeld (selbst ausprobieren); solange dort getippt wird, wartet die Schleife
          if (!(t >= 4.95 && endBusy())) t += Math.min(dt, 100) / 1000 / DUR[Math.min(4, Math.floor(t))];
          if (t >= 5.55) t = 0;
          tl.time(Math.min(t, 5)); endOn(t >= 4.95);
        };
        gsap.ticker.add(tick);
        st = ScrollTrigger.create({ trigger: root, start: 'top 55%', end: 'bottom 45%' });
        tl.time(0.0001);
        $$('[data-proc-go]', root).forEach((b) => b.addEventListener('click', () => { t = +b.dataset.procGo + 0.001; tl.time(t); endOn(false); }));
        // Telefon: zum nächsten bzw. vorigen Schritt wischen
        const go = (k) => { t = Math.max(0, Math.min(4, Math.floor(t) + k)) + 0.001; tl.time(t); };
        let sx = 0, sy = 0;
        const body = $('.proc__body', root);
        const onStart = (e) => { sx = e.touches[0].clientX; sy = e.touches[0].clientY; };
        const onEnd = (e) => { const dx = e.changedTouches[0].clientX - sx, dy = e.changedTouches[0].clientY - sy; if (Math.abs(dx) > 48 && Math.abs(dx) > Math.abs(dy) * 1.4) go(dx < 0 ? 1 : -1); };
        const opt = { passive: true };
        body.addEventListener('touchstart', onStart, opt);
        body.addEventListener('touchend', onEnd, opt);
        window.__proc = { set: (v) => { t = v; tl.time(Math.min(v, 5)); endOn(v >= 4.95); }, play: (v) => (on = v), get: () => [t, on, tl.time(), tl.paused()] };
        return () => { gsap.ticker.remove(tick); st.kill(); body.removeEventListener('touchstart', onStart, opt); body.removeEventListener('touchend', onEnd, opt); };
      },
      '(prefers-reduced-motion: reduce)': () => {
        parts.forEach((el, i) => ScrollTrigger.create({ trigger: el, start: 'top 70%', once: true, onEnter: () => { el.classList.add('is-on'); activate(i); autoplay(i); } }));
      },
    });
  })();

  /* Umschalter: gewählten Zustand auch für Screenreader ausweisen */
  $$('.seg--btn button').forEach((b) => b.setAttribute('aria-pressed', b.classList.contains('on')));

  /* ---------- Fassaden: Fensterformat umschalten ---------- */
  $$('[data-fac]').forEach((root) => {
    const share = JSON.parse(root.dataset.share), n = $('[data-fac-n]', root), btns = $$('[data-fac-v]', root);
    btns.forEach((b) => b.addEventListener('click', () => {
      btns.forEach((x) => (x.classList.toggle('on', x === b), x.setAttribute('aria-pressed', x === b)));
      root.dataset.v = b.dataset.facV; n.textContent = share[+b.dataset.facV] + ' %';
    }));
  });

  /* ---------- Umschalter zwischen zwei Aufnahmen ---------- */
  $$('[data-swap]').forEach((root) => {
    const btns = $$('[data-swap-v]', root), imgs = $$('.d-swap__imgs img', root), caps = $$('.d-swap__c', root);
    btns.forEach((b, i) => b.addEventListener('click', () => {
      [btns, imgs, caps].forEach((list) => list.forEach((x, k) => x.classList.toggle('on', k === i)));
      btns.forEach((x, k) => x.setAttribute('aria-pressed', k === i));
    }));
  });

  /* ---------- KI-Chat ---------- */
  $$('[data-chat]').forEach((chat) => {
    const part = (k) => $(`[data-s="${k}"]`, chat);
    const cursor = $('.chat__cursor', chat), avars = $$('.avar');
    const u1 = $('[data-type]', part('user1'));
    const t2 = $('[data-run]', part('tool2'));
    let visible = false, running = false;
    const waitVisible = async () => { while (!visible) await sleep(300); };
    const show = (k) => part(k).classList.add('is-in');
    const moveTo = (el, dx = 0.5, dy = 0.5) => {
      const c = chat.getBoundingClientRect(), r = el.getBoundingClientRect();
      return gsap.to(cursor, { x: r.left - c.left + r.width * dx, y: r.top - c.top + r.height * dy, duration: 0.9, ease: 'power3.inOut' });
    };
    function reset() {
      $$('[data-s]', chat).forEach((e) => e.classList.remove('is-in', 'is-done'));
      $$('.opt', chat).forEach((o) => o.classList.remove('is-sel'));
      u1.textContent = ''; t2.textContent = t2.dataset.run;
      gsap.set(cursor, { opacity: 0, x: chat.offsetWidth - 40, y: chat.offsetHeight - 40 });
      gsap.to(avars, { opacity: 0, scale: 0.7, duration: 0.4 });
      window.dispatchEvent(new CustomEvent('plotra:think', { detail: false }));
    }
    async function run() {
      if (running) return; running = true;
      for (;;) {
        reset();
        await waitVisible(); await sleep(700);
        show('user1'); await typeInto(u1, u1.dataset.type, 22);
        await sleep(500); show('tool1');
        await sleep(700); show('qa');
        await sleep(900);
        const opt = $('[data-opt="0"]', chat), send = $('[data-send]', chat);
        if (!reduce) { gsap.to(cursor, { opacity: 1, duration: 0.3 }); await moveTo(opt, 0.3, 0.5); }
        opt.classList.add('is-sel'); await sleep(600);
        if (!reduce) await moveTo(send, 0.5, 0.6);
        send.classList.add('is-press'); await sleep(180); send.classList.remove('is-press');
        gsap.to(cursor, { opacity: 0, duration: 0.3 });
        await sleep(350);
        part('qa').classList.remove('is-in'); show('user2');
        await sleep(600); show('tool2');
        window.dispatchEvent(new CustomEvent('plotra:think', { detail: true }));
        await sleep(2200);
        part('tool2').classList.add('is-done'); t2.textContent = t2.dataset.done;
        window.dispatchEvent(new CustomEvent('plotra:think', { detail: false }));
        await sleep(300); show('res');
        gsap.fromTo(avars, { opacity: 0, scale: 0.5, rotationY: 50, y: 40 }, { opacity: 1, scale: 1, rotationY: 0, y: 0, duration: reduce ? 0 : 1.1, stagger: 0.18, ease: 'back.out(1.4)' });
        await sleep(reduce ? 60000 : 7000);
        await waitVisible();
      }
    }
    new IntersectionObserver((es) => { visible = es[0].isIntersecting; if (visible) run(); }, { threshold: 0.35 }).observe(chat);
  });

  /* ---------- Funktionskarten ---------- */
  $$('[data-tilt]').forEach((el) => {
    if (reduce || !matchMedia('(hover: hover)').matches) return;
    const inner = el.firstElementChild;
    el.addEventListener('pointermove', (e) => {
      const r = el.getBoundingClientRect();
      inner.style.setProperty('--ry', ((e.clientX - r.left) / r.width - 0.5) * 9 + 'deg');
      inner.style.setProperty('--rx', -((e.clientY - r.top) / r.height - 0.5) * 9 + 'deg');
    });
    el.addEventListener('pointerleave', () => { inner.style.setProperty('--rx', '0deg'); inner.style.setProperty('--ry', '0deg'); });
  });
  ScrollTrigger.matchMedia({
    '(min-width: 861px) and (prefers-reduced-motion: no-preference)': () => {
      const speeds = { sun: -40, viz: -170, veg: -90, ter: -140, park: -200, kpi: -60, law: -120, fac: -80 };
      $$('.fc[data-speed]').forEach((c) => {
        const k = [...c.classList].find((x) => x.startsWith('fc--')).slice(4);
        gsap.fromTo(c, { y: -speeds[k] * 0.6 }, { y: speeds[k], ease: 'none', scrollTrigger: { trigger: '.feat__cards', start: 'top bottom', end: 'bottom top', scrub: 0.6 } });
        gsap.from(c.firstElementChild, { opacity: 0, rotationX: 24, z: -120, duration: 1.4, scrollTrigger: { trigger: c, start: 'top 95%', once: true } });
      });
    },
  });

  // Sonne
  $$('[data-sun]').forEach((root) => {
    const input = $('input', root), label = $('[data-sun-t]', root), sun = $('.d-sunp', root);
    const blds = $$('.d-b', root), shadows = $$('.d-shadow', root);
    const hull = (pts) => {
      pts = pts.slice().sort((a, b) => a[0] - b[0] || a[1] - b[1]);
      const cross = (o, a, b) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
      const lo = [], up = [];
      for (const p of pts) { while (lo.length > 1 && cross(lo[lo.length - 2], lo[lo.length - 1], p) <= 0) lo.pop(); lo.push(p); }
      for (const p of pts.reverse()) { while (up.length > 1 && cross(up[up.length - 2], up[up.length - 1], p) <= 0) up.pop(); up.push(p); }
      return lo.slice(0, -1).concat(up.slice(0, -1));
    };
    function draw() {
      const t = +input.value, a = ((t - 12.5) / 7) * (Math.PI / 2);
      const len = 0.55 + 1.9 * Math.pow(Math.abs(t - 12.5) / 6.5, 1.6);
      blds.forEach((b, i) => {
        const x = +b.getAttribute('x'), y = +b.getAttribute('y'), w = +b.getAttribute('width'), h = +b.getAttribute('height'), z = +b.dataset.h;
        const dx = Math.sin(a) * len * z, dy = -Math.cos(a) * len * z * 0.75;
        const c = [[x, y], [x + w, y], [x + w, y + h], [x, y + h]];
        shadows[i].setAttribute('points', hull(c.concat(c.map(([px, py]) => [px + dx, py + dy]))).map((p) => p.map((n) => n.toFixed(1)).join(',')).join(' '));
      });
      const u = (t - 6) / 13, q = (p0, p1, p2) => (1 - u) * (1 - u) * p0 + 2 * (1 - u) * u * p1 + u * u * p2;
      sun.setAttribute('cx', q(30, 160, 290)); sun.setAttribute('cy', q(60, -30, 60));
      label.textContent = `${String(Math.floor(t)).padStart(2, '0')}:${String(Math.round((t % 1) * 60)).padStart(2, '0')}`;
    }
    input.addEventListener('input', draw); draw();
    if (!reduce) { const o = { v: 7 }; gsap.to(o, { v: 15, duration: 3, ease: 'power2.inOut', scrollTrigger: { trigger: root, start: 'top 80%', once: true }, onUpdate: () => { input.value = o.v; draw(); } }); }
  });
  // Vegetation
  $$('[data-veg]').forEach((root) => {
    const n = $('[data-veg-n]', root), btns = $$('[data-veg-v]', root);
    btns.forEach((b) => b.addEventListener('click', () => {
      btns.forEach((x) => (x.classList.toggle('on', x === b), x.setAttribute('aria-pressed', x === b)));
      const on = b.dataset.vegV === '1';
      root.classList.toggle('is-new', on);
      const o = { v: on ? 24 : 38 }; gsap.to(o, { v: on ? 38 : 24, duration: 0.8, onUpdate: () => (n.textContent = Math.round(o.v) + ' %') });
    }));
    ScrollTrigger.create({ trigger: root, start: 'top 65%', once: true, onEnter: () => btns[1].click() });
  });
  // Parken
  $$('[data-park]').forEach((root) => {
    const g = $('[data-park-g]', root), n = $('[data-park-n]', root), l = $('[data-park-l]', root), btns = $$('[data-park-a]', root);
    const data = { 90: [87, '221 m', 9.2], 60: [74, '204 m', 10.8], 45: [62, '198 m', 13] };
    function draw(angle) {
      const [count, lane, step] = data[angle];
      const slant = 22 / Math.tan((angle * Math.PI) / 180);
      let h = '<line class="lane" x1="30" y1="54" x2="290" y2="54"/><line class="lane" x1="30" y1="146" x2="290" y2="146"/><line class="lane" x1="290" y1="54" x2="290" y2="146"/>';
      const rows = [[20, 42, 1], [66, 88, -1], [112, 134, 1], [158, 180, -1]];
      rows.forEach(([y0, y1, dir], ri) => {
        for (let x = 24, k = 0; x < 276 - Math.abs(slant); x += step, k++) {
          const s = dir * slant;
          h += `<line x1="${(x + (s > 0 ? 0 : -s)).toFixed(1)}" y1="${y0}" x2="${(x + (s > 0 ? s : 0)).toFixed(1)}" y2="${y1}"/>`;
          if ((k * 7 + ri * 3) % 5 < 2) h += `<rect class="car" x="${(x + 1.6 + Math.abs(s) / 2).toFixed(1)}" y="${y0 + 3}" width="${(step - 3.2).toFixed(1)}" height="16" rx="2"/>`;
        }
      });
      g.innerHTML = h;
      const o = { v: +n.textContent }; gsap.to(o, { v: count, duration: 0.6, onUpdate: () => (n.textContent = Math.round(o.v)) });
      l.textContent = lane;
    }
    btns.forEach((b) => b.addEventListener('click', () => { btns.forEach((x) => (x.classList.toggle('on', x === b), x.setAttribute('aria-pressed', x === b))); draw(b.dataset.parkA); }));
    draw(90);
  });
  // Vergleichen
  $$('[data-viz]').forEach((root) => {
    const input = $('input', root);
    input.addEventListener('input', () => root.style.setProperty('--x', input.value + '%'));
    if (!reduce) { const o = { v: 90 }; gsap.to(o, { v: 46, duration: 2.2, ease: 'power3.inOut', scrollTrigger: { trigger: root, start: 'top 75%', once: true }, onUpdate: () => { input.value = o.v; root.style.setProperty('--x', o.v + '%'); } }); }
  });
  // Kennzahlen
  $$('[data-kpi]').forEach((root) => {
    const data = JSON.parse(root.dataset.kpi), btns = $$('[data-kpi-v]', root), bar = $('[data-kpi-bar]', root);
    btns.forEach((b) => b.addEventListener('click', () => {
      btns.forEach((x) => (x.classList.toggle('on', x === b), x.setAttribute('aria-pressed', x === b)));
      const row = data[+b.dataset.kpiV];
      $$('[data-kpi-n]', root).forEach((el, i) => { gsap.fromTo(el, { opacity: 0, y: 8 }, { opacity: 1, y: 0, duration: 0.5, delay: i * 0.05 }); el.textContent = row[i]; });
      bar.style.setProperty('--v', (parseFloat(row[2].replace(',', '.')) / 3.75).toFixed(2));
    }));
  });

  /* ---------- Funktionskarten spielen von selbst, solange sie im Bild sind; wer selbst klickt, übernimmt für eine Weile ---------- */
  if (!reduce && 'IntersectionObserver' in window) {
    const auto = (root, step, every, first = 1200) => {
      let vis = false, hold = 0, timer = 0;
      const run = () => { if (vis && !document.hidden && performance.now() > hold) step(); };
      root.addEventListener('pointerdown', (e) => { if (e.isTrusted) hold = performance.now() + 14000; });
      root.addEventListener('keydown', (e) => { if (e.isTrusted) hold = performance.now() + 14000; });
      new IntersectionObserver(([e]) => {
        vis = e.isIntersecting; clearInterval(timer); clearTimeout(root._first);
        if (vis) { root._first = setTimeout(run, first); timer = setInterval(run, every); }
      }, { threshold: 0.45 }).observe(root);
      return () => vis && performance.now() > hold;
    };
    const cycle = (root, sel, every, first) => { const btns = $$(sel, root); if (btns.length > 1) auto(root, () => btns[(btns.findIndex((b) => b.classList.contains('on')) + 1) % btns.length].click(), every, first); };
    $$('[data-swap]').forEach((root, i) => cycle(root, '[data-swap-v]', 4200, 1600 + i * 700));
    $$('[data-kpi]').forEach((root) => cycle(root, '[data-kpi-v]', 3400, 1400));
    $$('[data-veg]').forEach((root) => cycle(root, '[data-veg-v]', 3800, 3000));
    // Baurecht: die Prüfpunkte haken sich der Reihe nach ab
    $$('[data-law]').forEach((root) => {
      const items = $$('.d-law__list li', root);
      auto(root, () => {
        gsap.killTweensOf(items);
        gsap.timeline()
          .to(items, { opacity: 0.35, duration: 0.3 })
          .set($$('.d-law__ok', root), { scale: 0 })
          .to(items, { opacity: 1, duration: 0.35, stagger: 0.42 }, 0.5)
          .to($$('.d-law__ok', root), { scale: 1, duration: 0.45, ease: 'back.out(2.4)', stagger: 0.42 }, 0.55);
      }, 6500, 900);
    });
    // Stellplätze: die Bilanz zählt hoch
    $$('.d-park').forEach((root) => {
      const nums = $$('.d-ctl b', root).map((b) => ({ b, txt: b.textContent, v: parseFloat(b.textContent.replace(',', '.')), dec: /[.,]/.test(b.textContent), sep: b.textContent.includes(',') ? ',' : '.' }));
      auto(root, () => nums.forEach((n, i) => { const o = { v: 0 }; gsap.to(o, { v: n.v, duration: 1.4, delay: i * 0.12, ease: 'power2.out', onUpdate: () => (n.b.textContent = n.dec ? o.v.toFixed(2).replace('.', n.sep) : Math.round(o.v)), onComplete: () => (n.b.textContent = n.txt) }); }), 7000, 700);
    });
    // Modell und Rendering: der Schieber wandert hin und her
    $$('[data-viz]').forEach((root) => {
      const input = $('input', root), o = { v: 46 };
      const tw = gsap.to(o, { v: 78, duration: 3.4, ease: 'sine.inOut', repeat: -1, yoyo: true, paused: true, onUpdate: () => { input.value = o.v; root.style.setProperty('--x', o.v + '%'); } });
      gsap.set(o, { v: 46 }); tw.progress(0); o.v = 22; tw.invalidate();
      let hold = 0;
      root.addEventListener('pointerdown', (e) => { if (e.isTrusted) { hold = performance.now() + 14000; tw.pause(); } });
      const ok = auto(root, () => { if (tw.paused()) { o.v = +input.value; tw.invalidate().restart(); } }, 2500, 3200);
      new IntersectionObserver(([e]) => { if (!e.isIntersecting) tw.pause(); }, { threshold: 0.2 }).observe(root);
    });
  }

  /* ---------- Export: Mappe fächert auf ---------- */
  $$('[data-fan]').forEach((fan) => {
    const sheets = $$('.sheet', fan), n = $('[data-fan-n]');
    let order = sheets.slice(); // order[0] liegt oben
    let open = false;
    function layout(dur = 1) {
      order.forEach((s, k) => {
        const mid = (order.length - 1) / 2, o = k - mid;
        s.style.zIndex = order.length - k;
        gsap.to(s, open
          ? { rotation: -o * 9 - 6, x: -o * 18, y: Math.abs(o) * 6, rotationX: 0, scale: 1, duration: reduce ? 0 : dur, ease: 'expo.out', delay: reduce ? 0 : k * 0.04 }
          : { rotation: 0, x: k * 3, y: k * -3, rotationX: 58, scale: 0.9, duration: reduce ? 0 : dur });
      });
      if (n) n.textContent = String(+order[0].dataset.sheet + 1).padStart(2, '0');
    }
    layout(0);
    ScrollTrigger.create({ trigger: fan, start: 'top 70%', onEnter: () => { open = true; layout(1.4); }, onLeaveBack: () => { open = false; layout(0.8); } });
    fan.addEventListener('click', () => {
      const top = order.shift();
      if (reduce) { order.push(top); layout(); return; }
      gsap.timeline()
        .to(top, { y: -150, x: 140, rotation: 14, rotationX: -12, duration: 0.45, ease: 'power2.out' })
        .add(() => { order.push(top); layout(0.9); });
    });
    if (!reduce) gsap.fromTo(fan, { rotationY: -22, rotationX: 10 }, { rotationY: 16, rotationX: -4, ease: 'none', scrollTrigger: { trigger: fan, start: 'top bottom', end: 'bottom top', scrub: 0.8 } });
    const pdfRow = $('.exp__row--pdf');
    pdfRow && pdfRow.addEventListener('mouseenter', () => !reduce && gsap.fromTo(fan, { scale: 1 }, { scale: 1.05, duration: 0.3, yoyo: true, repeat: 1, ease: 'power2.out' }));
  });
  if (!reduce) $$('.exp__row').forEach((r, i) => gsap.from(r, { opacity: 0, y: 40, duration: 1, delay: (i % 9) * 0.05, scrollTrigger: { trigger: r, start: 'top 96%', once: true } }));

  /* ---------- CTA: Zeichen dreht ein und wird zum Hintergrund ---------- */
  function typedLoop(form) {
    const ta = $('textarea', form), out = $('.ask__typed', form);
    if (!ta || !out || form.dataset.on) return;
    form.dataset.on = 1;
    const texts = JSON.parse(ta.dataset.typed);
    ta.addEventListener('input', () => form.classList.toggle('is-typing', ta.value.length > 0));
    (async () => {
      for (let i = 0; ; i = (i + 1) % texts.length) {
        await typeInto(out, texts[i], 30);
        await sleep(2400);
        if (reduce) { await sleep(4000); continue; }
        while (out.textContent.length) { out.textContent = out.textContent.slice(0, -1); await sleep(12); }
        await sleep(400);
      }
    })();
  }
  $$('.cta').forEach((cta) => {
    const stage = $('.cta__stage', cta), zoom = $('.cta__zoom', cta), bg = $('.cta__bg', cta), content = $('.cta__content', cta), form = $('.ask', cta);
    if (!cta.classList.contains('cta--pin') || reduce) {
      ScrollTrigger.create({ trigger: cta, start: 'top 70%', once: true, onEnter: () => typedLoop(form) });
      return;
    }
    stage.dataset.tone = 'dark';
    cta.classList.add('cta--aperture');
    gsap.set(bg, { '--o': 0 });
    gsap.set(content, { autoAlpha: 0, y: 60 });
    gsap.set(zoom, { scale: 0, rotation: -180, transformOrigin: '50% 50%' });
    // Blende: Die vier Scherben fahren diagonal auseinander, die helle Flaeche oeffnet sich aus der Mitte des Zeichens.
    const shards = $$('.cta__s', zoom), dirs = [[1, -1], [1, 1], [-1, 1], [-1, -1]];
    const tl = gsap.timeline({
      scrollTrigger: {
        trigger: stage, start: 'top top', end: '+=200%', pin: true, scrub: 0.6, anticipatePin: 1,
        onUpdate: (st) => { const light = st.progress > 0.66; if ((stage.dataset.tone === 'dark') === light) { stage.dataset.tone = light ? 'light' : 'dark'; queueTone(); } if (st.progress > 0.8) typedLoop(form); },
      },
    });
    tl.to(zoom, { scale: 1, rotation: 0, duration: 1, ease: 'power2.out' })
      .to(zoom, { scale: 1.25, rotation: 90, duration: 0.7, ease: 'power2.inOut' })
      .addLabel('open')
      .to(shards, { x: (i) => dirs[i][0] * 130, y: (i) => dirs[i][1] * 130, duration: 1.4, ease: 'power2.in' }, 'open')
      .to(bg, { '--o': 1, duration: 1.4, ease: 'power3.in' }, 'open+=0.05')
      .to(content, { autoAlpha: 1, y: 0, duration: 0.7, ease: 'power2.out' }, '-=0.25')
      .to({}, { duration: 0.5 });
  });

  /* ---------- FAQ ---------- */
  $$('.faq__list').forEach((list) => {
    const items = $$('.faq__item', list);
    items.forEach((item) => {
      const q = $('.faq__q', item);
      q.addEventListener('click', () => {
        const open = !item.classList.contains('is-open');
        items.forEach((it) => { it.classList.remove('is-open'); $('.faq__q', it).setAttribute('aria-expanded', 'false'); });
        if (open) { item.classList.add('is-open'); q.setAttribute('aria-expanded', 'true'); }
        setTimeout(() => ScrollTrigger.refresh(), 550);
      });
    });
    if (!reduce) gsap.from(items, { opacity: 0, y: 30, duration: 0.9, stagger: 0.06, scrollTrigger: { trigger: list, start: 'top 85%', once: true } });
  });

  /* ---------- Fuß: wird freigelegt ---------- */
  const foot = $('.foot'), reveal = $('.foot-reveal');
  function sizeFoot() {
    if (!foot) return;
    const word = $('.foot__word', foot), span = $('span', word);
    word.style.fontSize = '100px';
    const w = span.getBoundingClientRect().width, avail = foot.clientWidth - 2 * parseFloat(getComputedStyle(foot).paddingLeft);
    word.style.fontSize = (100 * avail) / w + 'px';
    foot.style.height = 'auto';
    const h = Math.max(foot.scrollHeight, Math.min(innerHeight, 900));
    foot.style.height = '';
    reveal.classList.toggle('foot-reveal--static', foot.scrollHeight > innerHeight || h > innerHeight);
    reveal.style.setProperty('--foot-h', Math.min(h, innerHeight) + 'px');
  }
  if (foot) {
    sizeFoot();
    addEventListener('resize', () => { sizeFoot(); });
    if (!reduce) {
      gsap.fromTo('.foot__word', { yPercent: 45 }, { yPercent: 0, ease: 'none', scrollTrigger: { trigger: reveal, start: 'top bottom', end: 'bottom bottom', scrub: true } });
      gsap.fromTo('.foot__top, .foot__meta', { y: -80, opacity: 0.2 }, { y: 0, opacity: 1, ease: 'none', scrollTrigger: { trigger: reveal, start: 'top bottom', end: 'bottom bottom', scrub: true } });
    }
  }

  /* ---------- Hero-Anzeige folgt der 3D-Szene ---------- */
  const hud = { n: $('[data-hud="n"]'), form: $('[data-hud="form"]'), gfz: $('[data-hud="gfz"]'), we: $('[data-hud="we"]') };
  if (hud.n) {
    const forms = JSON.parse(hud.form.dataset.forms);
    const vals = [['2,01', 68, 17], ['1,93', 64, 42], ['2,08', 71, 88], ['2,04', 66, 113]];
    window.addEventListener('plotra:variant', (e) => {
      const i = e.detail % forms.length, [g, w, n] = vals[i];
      hud.form.textContent = forms[i]; hud.gfz.textContent = lang === 'de' ? g : g.replace(',', '.'); hud.we.textContent = w; hud.n.textContent = n;
    });
  }

  /* ---------- Start ---------- */
  const start = () => {
    $$('[data-split="lines"]').forEach(splitLines);
    if (body.classList.contains('is-home')) runLoader(); else intro();
    queueTone();
    if (location.hash && $(location.hash)) setTimeout(() => scrollTo($(location.hash)), 400);
  };
  /* ---------- Darstellung: hell, dunkel oder wie das System (wie in der App) ---------- */
  const htmlEl = document.documentElement, darkMq = matchMedia('(prefers-color-scheme: dark)');
  const applyTheme = () => {
    const ch = htmlEl.dataset.themeChoice || 'auto';
    htmlEl.dataset.theme = ch === 'auto' ? (darkMq.matches ? 'dark' : 'light') : ch;
    $$('[data-theme-set]').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.themeSet === ch)));
    const dk = htmlEl.dataset.theme === 'dark';
    $$('img[data-dunkel]').forEach((i) => { const u = dk ? i.dataset.dunkel : i.dataset.hell; if (i.getAttribute('src') !== u) i.setAttribute('src', u); });
    const m = $('meta[name="theme-color"]'); if (m) m.content = htmlEl.dataset.theme === 'dark' ? '#121516' : '#AABCB7';
    window.dispatchEvent(new CustomEvent('plotra:theme', { detail: htmlEl.dataset.theme }));
  };
  $$('[data-theme-set]').forEach((b) => b.addEventListener('click', () => {
    htmlEl.dataset.themeChoice = b.dataset.themeSet;
    try { localStorage.setItem('plotra-theme', b.dataset.themeSet); } catch (e) { /* privat */ }
    applyTheme();
  }));
  // Schalter im Menü oben: wechselt zwischen hell und dunkel (wie der Umschalter im Footer, ohne „Auto")
  $$('[data-theme-toggle]').forEach((b) => b.addEventListener('click', () => {
    const ch = htmlEl.dataset.theme === 'dark' ? 'light' : 'dark';
    htmlEl.dataset.themeChoice = ch;
    try { localStorage.setItem('plotra-theme', ch); } catch (e) { /* privat */ }
    applyTheme();
  }));
  darkMq.addEventListener('change', applyTheme);
  /* ---------- Unterseiten: Ausschnitte der Ablauf-Szenen als Schleife (templates.mjs: live) ---------- */
  // Jeder Ausschnitt spielt den Fortschritt from–to in dur Sekunden, hält kurz am Ende und beginnt von vorn – nur solange er im Bild ist.
  (() => {
    const boxes = $$('[data-live]');
    if (!boxes.length || !window.PlotraScenes) return;
    const HOLD = 1800;
    // Alle Szenen teilen sich eine 3D-Fläche: es läuft nur die am besten sichtbare Schleife, die anderen behalten ihr Standbild.
    let raf = 0, last = 0, cur = null;
    const L = boxes.map((box) => {
      const seq = $('[data-seq]', box), i = +box.dataset.live, a = +box.dataset.from, b = +box.dataset.to, dur = (+box.dataset.dur || 8) * 1000;
      const o = { box, r: 0, t: 0, draw: null };
      o.set = (p) => { if (!o.draw) o.draw = window.PlotraScenes.mount(seq, i); o.draw(p); };
      o.step = (dt) => { o.t += dt; const x = (o.t % (dur + HOLD)) / dur; o.set(a + (b - a) * Math.min(1, x)); };
      o.end = () => o.set(b);
      return o;
    });
    const pick = () => { const v = L.filter((o) => o.r > 0).sort((x, y) => y.r - x.r)[0] || null; if (v !== cur) { cur = v; last = 0; if (v) v.t = 0; } if (cur && !raf && !reduce) raf = requestAnimationFrame(loop); };
    const loop = (now) => { raf = 0; if (!cur) return; const dt = Math.min(64, now - (last || now)); last = now; cur.step(dt); raf = requestAnimationFrame(loop); };
    const io = new IntersectionObserver((es) => {
      es.forEach((e) => { const o = L.find((q) => q.box === e.target); o.r = e.isIntersecting ? e.intersectionRatio : 0; if (o.r > 0 && !o.draw) o.end(); });
      pick();
    }, { threshold: [0, 0.2, 0.4, 0.6, 0.8, 1] });
    L.forEach((o) => io.observe(o.box));
    window.__live = L;
  })();

  applyTheme();

  (document.fonts && document.fonts.ready ? Promise.race([document.fonts.ready, sleep(250)]) : Promise.resolve()).then(start);
  addEventListener('load', () => { sizeFoot(); ScrollTrigger.refresh(); });
})();
