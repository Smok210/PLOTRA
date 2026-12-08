const V = Date.now().toString(36);
import { APP_URL, WL } from './content.mjs';
import { esc, em, mark, logo, arrow, plus, check, spin, grain, isoScene, topPlan, floorPlan, VARIANTS } from './parts.mjs';

const pad2 = (n) => String(n).padStart(2, '0');
// Zahlen stehen deutsch im Quelltext; für die englische Seite Punkt und Komma tauschen
const num = (c, s) => (c.lang === 'de' ? s : s.replace(/[.,]/g, (m) => (m === '.' ? ',' : '.')));
// Echte Aufnahmen aus der App (assets/img/app) und Seiten der PDF-Mappe (assets/img/mappe)
// Helle App-Aufnahmen mit dunkler Fassung (tools/bilder-dunkel.py); main.js tauscht die Quelle beim Farbwechsel
export const DUNKEL_BILDER = new Set(['law', 'park', 'sun', 'sun-wohnung', 'sun-simulation', 'sun-fassade', 'fac-holz', 'fac-klinker', 'arch', 'city']);
export const bildDunkel = (r, name) => (DUNKEL_BILDER.has(name) ? ` data-hell="${r}assets/img/app/${name}.webp" data-dunkel="${r}assets/img/app/${name}-dunkel.webp"` : '');
export const shot = (r, name, alt = '', cls = '') => `<img class="shot ${cls}" src="${r}assets/img/app/${name}.webp"${bildDunkel(r, name)} alt="${esc(alt)}" loading="lazy" decoding="async">`;
// Szene des Ablaufs: wird von assets/js/scenes.js in Code gezeichnet und vom Scrollen gesteuert.
const scene = (r, i, alt) => `<div class="proc__seq" data-seq data-scene="${i}" data-img="${r}assets/img/app/rendering.webp" data-v="${V}" role="img" aria-label="${esc(alt)}"><div class="proc__seq-in"></div></div>`;
// Engere Wahl des Generators im Beispielprojekt: O-Form, U-Form, Zeile + U-Form
const AIV = [VARIANTS[5], VARIANTS[2], [[4, 4, 52, 10, 16], [4, 22, 11, 20, 16], [45, 22, 11, 20, 16], [15, 32, 30, 10, 16]]];
const MAPPE = [3, 2, 4, 6, 9];

// ---------- Rahmen ----------
export function page({ c, r, body, title, desc, cls = '', path, altPath, head = '' }) {
  return `<!doctype html>
<html lang="${c.lang}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<title>${esc(title)}</title>
<meta name="description" content="${esc(desc)}">
<meta name="theme-color" content="#AABCB7">
<link rel="alternate" hreflang="${c.lang === 'de' ? 'en' : 'de'}" href="${r}${altPath}">
<link rel="icon" href="${r}assets/img/favicon.svg" type="image/svg+xml">
<link rel="preload" href="${r}assets/fonts/funnel-display.woff2" as="font" type="font/woff2" crossorigin>
<link rel="preload" href="${r}assets/fonts/funnel-sans.woff2" as="font" type="font/woff2" crossorigin>
<link rel="stylesheet" href="${r}assets/css/site.css?v=${V}">
<link rel="stylesheet" href="${r}assets/css/feat-park.css?v=${V}">
<link rel="stylesheet" href="${r}assets/css/feat-look.css?v=${V}">
<link rel="stylesheet" href="${r}assets/css/feat-bim.css?v=${V}">
<link rel="stylesheet" href="${r}assets/css/dunkel.css?v=${V}">
<link rel="stylesheet" href="${r}assets/css/seiten.css?v=${V}">
<script>(function(){var d=document.documentElement,t='auto';try{t=localStorage.getItem('plotra-theme')||'auto'}catch(e){}d.dataset.themeChoice=t;try{if(sessionStorage.getItem('plotra-vorspann'))d.classList.add('vorspann-gesehen')}catch(e){}d.dataset.theme=t==='auto'?(matchMedia('(prefers-color-scheme: dark)').matches?'dark':'light'):t})();document.documentElement.classList.add('js');setTimeout(function(){var l=document.querySelector('.loader');if(l){l.remove();document.body.classList.remove('is-loading');dispatchEvent(new CustomEvent('plotra:intro'));}},6000);</script>
${head}</head>
<body class="${cls}" data-root="${r}" data-app="${APP_URL}">
<a class="skip" href="#inhalt">${c.lang === 'de' ? 'Zum Inhalt' : 'Skip to content'}</a>
${body}
<script src="${r}assets/vendor/gsap.min.js"></script>
<script src="${r}assets/vendor/ScrollTrigger.min.js"></script>
<script src="${r}assets/vendor/SplitText.min.js"></script>
<script src="${r}assets/vendor/lenis.min.js"></script>
<script src="${r}assets/vendor/hairline-kernel.js"></script>
<script src="${r}assets/js/hairline-embed.js"></script>
<script src="${r}assets/js/hairline-figures.js"></script>
<script type="module" src="${r}assets/js/scenes.js?v=${V}"></script>
<script src="${r}assets/js/neigung.js?v=${V}"></script>
<script src="${r}assets/js/proc.js?v=${V}"></script>
<script src="${r}assets/js/main.js?v=${V}"></script>
<script src="${r}assets/js/feat-3d.js?v=${V}"></script>
<script src="${r}assets/js/parking-engine.js?v=${V}"></script>
<script src="${r}assets/js/feat-park.js?v=${V}"></script>
<script src="${r}assets/js/feat-look.js?v=${V}"></script>
<script src="${r}assets/js/feat-bim.js?v=${V}"></script>
</body>
</html>
`;
}

const audUrl = (c, r, key) => `${r}${c.home}${c.sub.pages[key].slug}/`;

export function figure(name, theme = '') {
  return `<div class="fig" data-hairline="${name}"${theme ? ` data-hairline-theme="${theme}"` : ''} aria-hidden="true"></div>`;
}

export function header(c, r, { home = false } = {}) {
  const base = home ? '' : `${r}${c.home}`;
  const to = (it) => (it.page ? `${r}${c.home}${it.href}` : `${base}${it.href}`);
  const link = (it) => `<a class="nav__link" href="${to(it)}"${it.panel ? ' data-panel aria-expanded="false"' : ''}>${esc(it.label)}${it.panel ? '<svg class="nav__caret" viewBox="0 0 10 10" aria-hidden="true"><path d="M2 3.5l3 3 3-3" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"/></svg>' : ''}</a>`;
  return `<header class="hdr">
  ${logo(`${r}${c.home}` || './', 'hdr__logo')}
  <nav class="nav" aria-label="${c.lang === 'de' ? 'Hauptnavigation' : 'Main navigation'}">
    <div class="nav__shell">
      <div class="nav__bar">
        <button class="nav__toggle" type="button" aria-expanded="false" aria-controls="nav-panel">
          <span class="nav__burger"><i></i><i></i></span><span class="nav__toggle-txt" data-open="${esc(c.nav.close)}" data-closed="${esc(c.nav.menu)}">${esc(c.nav.menu)}</span>
        </button>
        <div class="nav__links">${c.nav.items.map(link).join('')}</div>
        <button class="nav__theme" type="button" data-theme-toggle aria-label="${c.lang === 'de' ? 'Hell oder dunkel' : 'Light or dark'}" title="${c.lang === 'de' ? 'Hell oder dunkel' : 'Light or dark'}"><svg viewBox="0 0 20 20" aria-hidden="true"><circle cx="10" cy="10" r="7" fill="none" stroke="currentColor" stroke-width="1.5"/><path d="M10 3a7 7 0 0 1 0 14z" fill="currentColor"/></svg></button>
      </div>
      <div class="nav__panel" id="nav-panel">
        <div class="nav__panel-in">
          <div class="nav__mobile">${c.nav.items.map((it) => `<a class="nav__m" href="${to(it)}">${esc(it.label)}</a>`).join('')}</div>
          <div class="nav__cards">
            ${c.audience.items
              .map(
                (a, i) => `<a class="nav__card" href="${audUrl(c, r, a.key)}" data-hairline-card>
              <span class="nav__card-fig">${figure(a.fig)}</span>
              <span class="nav__card-t">${esc(a.label)}</span>
              <span class="nav__card-p">${esc(a.text)}</span>
            </a>`
              )
              .join('')}
          </div>
          <p class="nav__note">${esc(c.nav.panelNote)}</p>
        </div>
      </div>
    </div>
  </nav>
  <a class="pill pill--accent hdr__cta" href="${WL(c)}"><span>${esc(c.nav.cta)}</span>${arrow}</a>
</header>`;
}

export function footer(c, r, { home = false } = {}) {
  const base = home ? '' : `${r}${c.home}`;
  const href = (h) => (h.startsWith('~') ? `${r}${c.home}${h.slice(1)}` : h.startsWith('@') ? audUrl(c, r, h.slice(1)) : h.startsWith('#') && h.length > 1 ? base + h : h);
  return `<div class="foot-reveal">
<footer class="foot">
  ${grain('foot')}
  <div class="foot__top">
    <div class="foot__lead">
      <p class="foot__claim"><span class="mute">${esc(c.footer.lead[0])}</span><br>${esc(c.footer.lead[1])}</p>
      <a class="pill pill--accent" href="${WL(c)}"><span>${esc(c.nav.cta)}</span>${arrow}</a>
    </div>
    <div class="foot__cols">
      ${c.footer.cols.map((col) => `<div class="foot__col"><h3>${esc(col.h)}</h3><ul>${col.links.map(([l, h]) => `<li><a href="${href(h)}">${esc(l)}</a></li>`).join('')}</ul></div>`).join('')}
    </div>
  </div>
  <div class="foot__meta"><span>${esc(c.footer.legal)}</span>
    <div class="foot__set">
      <nav class="seg" aria-label="${c.lang === 'de' ? 'Sprache' : 'Language'}"><a aria-current="page" lang="${c.lang}">${c.lang.toUpperCase()}</a><a href="${r}${c.other.path}" hreflang="${c.lang === 'de' ? 'en' : 'de'}" lang="${c.lang === 'de' ? 'en' : 'de'}" title="${esc(c.other.title)}">${c.other.label}</a></nav>
      <div class="seg" role="group" aria-label="${c.lang === 'de' ? 'Darstellung' : 'Appearance'}">${(c.lang === 'de' ? [['light', 'Hell'], ['dark', 'Dunkel'], ['auto', 'Auto']] : [['light', 'Light'], ['dark', 'Dark'], ['auto', 'Auto']]).map(([k, l]) => `<button type="button" data-theme-set="${k}" aria-pressed="false">${l}</button>`).join('')}</div>
    </div>
  </div>
  <div class="foot__word" aria-hidden="true"><span>PLOTRA</span></div>
</footer>
</div>`;
}

export function faqList(items) {
  return `<div class="faq__list">${items
    .map(
      ([q, a], i) => `<div class="faq__item">
      <h3><button class="faq__q" type="button" aria-expanded="false" aria-controls="faq-a-${i}" id="faq-q-${i}"><span>${esc(q)}</span><span class="faq__plus">${plus}</span></button></h3>
      <div class="faq__a" id="faq-a-${i}" role="region" aria-labelledby="faq-q-${i}"><div><p>${esc(a)}</p></div></div>
    </div>`
    )
    .join('')}</div>`;
}

function chatBox(c, id) {
  return `<form class="ask" data-ask action="${WL(c)}" method="get">
    <label class="vh" for="${id}">${esc(c.cta.label)}</label>
    <textarea id="${id}" name="q" rows="2" data-typed='${esc(JSON.stringify(c.cta.typed))}' placeholder=""></textarea><input type="hidden" name="von" value="cta">
    <span class="ask__ghost" aria-hidden="true"><span class="ask__typed"></span><i class="caret"></i></span>
    <button class="btn btn--main" type="submit"><span>${esc(c.cta.btn)}</span>${arrow}</button>
  </form>`;
}

// ---------- Startseite ----------
function loader(c) {
  return `<div class="loader" aria-hidden="true">
  <div class="loader__bg"></div>${grain('load')}
  <div class="loader__mid">${mark('loader__mark')}<div class="loader__word"><span>PLOTRA</span></div></div>
  <div class="loader__foot"><span class="loader__step" data-steps='${esc(JSON.stringify(c.loader))}'>${esc(c.loader[0])}</span><span class="loader__num">0</span></div>
</div>`;
}

function hero(c) {
  return `<section class="hero" id="top">
  <div class="field field--hero" aria-hidden="true"><i class="blob b1"></i><i class="blob b2"></i><i class="blob b3"></i><i class="blob b4"></i>${grain('hero')}</div>
  <div class="hero__scene"><canvas data-scene="site"></canvas></div>
  <div class="hero__copy">
    <h1 class="hero__h" data-split="hero">${c.hero.h.map((l, i) => `<span class="hero__l${i ? ' mute-ink' : ''}">${esc(l)}</span>`).join(' ')}</h1>
    <div class="hero__side">
      <p class="hero__teaser" data-split="lines">${esc(c.hero.teaser)}</p>
      <form class="addr addr--hero" data-ask action="${WL(c)}" method="get">
        <label class="vh" for="hero-q">${esc(c.hero.field)}</label>
        <input id="hero-q" name="q" type="text" autocomplete="off" placeholder="${esc(c.hero.field)}"><input type="hidden" name="von" value="hero">
        <button class="addr__go" type="submit" aria-label="${esc(c.hero.cta)}">${arrow}</button>
      </form>
    </div>
  </div>
  <a class="hero__scroll" href="#wert"><span>${esc(c.hero.scroll)}</span><i></i></a>
</section>`;
}

function value(c) {
  const words = c.value.text.split(' ');
  let strong = false;
  const html = words
    .map((w) => {
      let open = false;
      if (w.startsWith('*')) { strong = true; w = w.slice(1); }
      const isStrong = strong;
      if (/\*[.,]?$/.test(w)) { strong = false; w = w.replace('*', ''); }
      return `<span class="w">${esc(w)}</span>`;
    })
    .join(' ');
  return `<section class="value" id="wert">
  <div class="wrap">
    <p class="value__text" data-fill>${html}</p>
  </div>
</section>`;
}

function problem(c) {
  const C = c.pv, loc = c.lang === 'de' ? 'de-DE' : 'en-US';
  return `<section class="problem" id="problem">
  <div class="wrap problem__grid">
    <h2 class="h2 problem__h" data-split="lines">${C.h.map((l, i) => `<span class="${i === C.h.length - 1 ? 'mute' : ''}">${esc(l)}</span>`).join(' ')}</h2>
    <figure class="gapc" data-facts>
      <figcaption class="gapc__lbl">${esc(C.chart.label)}<span>${esc(C.chart.unit)}</span></figcaption>
      <div class="gapc__grid" role="img" aria-label="${esc(`${C.chart.done[0].toLocaleString(loc)} ${C.chart.done[1]}, ${(C.chart.goal[0] - C.chart.done[0]).toLocaleString(loc)} ${C.chart.gap}, ${C.chart.goal[1]} ${C.chart.goal[0].toLocaleString(loc)}`)}">${(() => {
        const n = Math.round(C.chart.goal[0] / 1000), f = Math.round(C.chart.done[0] / 1000);
        return Array.from({ length: n }, (_, i) => (i < f ? `<i class="f" style="--c:${Math.floor(i / 10)}"></i>` : '<i></i>')).join('');
      })()}</div>
      <div class="gapc__keys" style="--w:${(C.chart.done[0] / C.chart.goal[0]).toFixed(3)}">
        <p class="gapc__k gapc__k--done"><b data-count="${C.chart.done[0]}">${C.chart.done[0].toLocaleString(loc)}</b><span>${esc(C.chart.done[1])}</span></p>
        <p class="gapc__k gapc__k--gap"><b data-count="${C.chart.goal[0] - C.chart.done[0]}">${(C.chart.goal[0] - C.chart.done[0]).toLocaleString(loc)}</b><span>${esc(C.chart.gap)}</span></p>
        <p class="gapc__k gapc__k--goal"><b>${C.chart.goal[0].toLocaleString(loc)}</b><span>${esc(C.chart.goal[1])}</span></p>
      </div>
      <p class="gapc__sum">${esc(C.sum)}</p>
    </figure>
  </div>
</section>`;
}

function audience(c, r) {
  return `<section class="aud" id="fuer-wen">
  <div class="wrap">
    <div class="sec-head">
      <h2 class="h2" data-split="lines">${em(c.audience.h)}</h2>
    </div>
    <div class="aud__grid">
      ${c.audience.items
        .map(
          (a, i) => `<a class="aud__card" href="${audUrl(c, r, a.key)}" data-hairline-card data-reveal style="--d:${i * 0.08}s">
        <span class="aud__fig">${figure(a.fig)}</span>
        <span class="aud__foot">
          <span class="aud__t">${esc(a.label)}<span class="aud__go" aria-hidden="true">${arrow}</span></span>
          <span class="aud__p">${esc(a.text)}</span>
        </span>
      </a>`
        )
        .join('')}
    </div>
  </div>
</section>`;
}

// --- Ablauf: links die Bedienfelder als Nachbau mit den Werten des Beispielprojekts, rechts Aufnahmen aus der App
const lupe = '<svg viewBox="0 0 16 16" aria-hidden="true"><circle cx="7" cy="7" r="4.5" fill="none" stroke="currentColor" stroke-width="1.4"/><path d="M10.500 10.500L14 14" stroke="currentColor" stroke-width="1.4" stroke-linecap="round"/></svg>';

// Ablauf als eine Bühne: ein App-Fenster bleibt stehen, die fünf Schritte laufen darin ab.
function proc(c, r) {
  const u = c.how.ui;
  // Die Bedienfelder links baut assets/js/proc.js je Schritt selbst und führt sie mit der Szene mit.
  const side = ['', '', '', '', ''];
  return `<section class="proc" id="so-funktionierts" data-proc>
  <div class="proc__track"><div class="proc__stage">
    <h2 class="proc__kicker">${esc(c.how.kicker)}</h2>
    <div class="proc__win">
      <div class="win__bar"><span class="win__logo">${mark()}</span><span class="win__crumb">Neustadt, Flurstück 849 +2</span>
        <ol class="proc__tabs">${c.how.steps.map((s, i) => `<li><button type="button" data-proc-go="${i}"><span>${i + 1}</span><em>${esc(s.t)}</em><i aria-hidden="true"></i></button></li>`).join('')}</ol></div>
      <div class="proc__body">
        ${c.how.steps.map((s, i) => `<article class="proc__step" data-proc-step="${i}">
          <div class="proc__side"><header class="proc__hd"><span class="proc__n">${pad2(i + 1)}</span><h3 class="proc__t">${esc(s.t)}</h3><p class="proc__p">${esc(s.p)}</p></header><div class="proc__ctl">${side[i]}</div></div>
          <div class="proc__view proc__view--${i + 1}">${scene(r, i, s.t)}</div>
        </article>`).join('\n        ')}
      </div>
      <div class="proc__end" data-proc-end inert>
        <h3 class="proc__end-h">${esc(c.how.end.h)}</h3>
        <p class="proc__end-p">${esc(c.how.end.p)}</p>
        <form class="addr addr--hero addr--end" data-ask action="${WL(c)}" method="get">
          <label class="vh" for="end-q">${esc(c.hero.field)}</label>
          <input id="end-q" name="q" type="text" autocomplete="off" placeholder="${esc(c.hero.field)}"><input type="hidden" name="von" value="ablauf">
          <button class="addr__go" type="submit" aria-label="${esc(c.hero.cta)}">${arrow}</button>
        </form>
      </div>
    </div>
  </div></div>
</section>`;
}

function ai(c) {
  const a = c.ai;
  return `<section class="ai" id="assistent">
  <div class="field field--ai" aria-hidden="true"><i class="blob b1"></i><i class="blob b2"></i><i class="blob b3"></i>${grain('ai')}</div>
  <div class="wrap ai__grid">
    <div class="ai__copy">
      <h2 class="h1" data-split="lines">${em(a.h)}</h2>
      <p class="lead" data-reveal>${esc(a.text)}</p>
    </div>
    <div class="ai__logo" aria-hidden="true"><canvas data-scene="logo"></canvas>
      <div class="ai__variants">${a.variants.map((v, i) => `<div class="avar avar--${i}"><div class="avar__in">${isoScene(AIV[i])}<b>${esc(v)}</b><span>${esc(a.variantMeta[i])}</span></div></div>`).join('')}</div>
    </div>
    <div class="ai__chat">
      <div class="chat" data-chat>
        <div class="chat__bar">${mark('chat__mark')}<b>${esc(a.title)}</b><span class="tag">${esc(a.beta)}</span></div>
        <div class="chat__scroll"><div class="chat__flow">
          <div class="msg msg--user" data-s="user1"><span data-type="${esc(a.user1)}"></span></div>
          <div class="tool" data-s="tool1">${check}<span>${esc(a.tool1)}</span></div>
          <div class="qa" data-s="qa">
            <p class="qa__q">${esc(a.q)}</p>
            ${a.options.map((o, i) => `<div class="opt" data-opt="${i}"><i class="radio"></i><div><p><b>${esc(o.t)}</b>${o.badge ? `<span class="tag tag--on">${esc(o.badge)}</span>` : ''}</p><span>${esc(o.d)}</span></div></div>`).join('')}
            <div class="qa__send"><span class="u-btn" data-send>${esc(a.send)}</span></div>
          </div>
          <div class="msg msg--user" data-s="user2"><span>${esc(a.user2)}</span></div>
          <div class="tool tool--run" data-s="tool2">${spin}${check}<span data-run="${esc(a.tool2)}" data-done="${esc(a.tool2done)}">${esc(a.tool2)}</span></div>
          <div class="res" data-s="res">
            <p class="res__t">${esc(a.result.title)}</p>
            ${topPlan(AIV[0])}
            <dl>${a.result.rows.map(([k, v]) => `<div><dt>${esc(k)}</dt><dd>${esc(v)}</dd></div>`).join('')}</dl>
          </div>
        </div></div>
        <form class="chat__ask" data-ask action="${WL(c)}" method="get">
          <label class="vh" for="ai-q">${esc(a.ask)}</label>
          <input id="ai-q" name="q" type="text" autocomplete="off" placeholder="${esc(a.placeholder)}"><input type="hidden" name="von" value="assistent">
          <button class="addr__go" type="submit" aria-label="${esc(a.ask)}">${arrow}</button>
        </form>
        <i class="chat__cursor" aria-hidden="true"></i>
      </div>
    </div>
  </div>
</section>`;
}

function features(c, r) {
  const f = c.features.items, de = c.lang === 'de';
  // Umschalter zwischen zwei Aufnahmen desselben Modells
  const swap = (states) => `<div class="d-swap" data-swap>
      <div class="d-swap__imgs">${states.map((s, i) => shot(r, s.img, s.alt, i ? '' : 'on')).join('')}</div>
      <div class="d-ctl"><div class="seg seg--btn">${states.map((s, i) => `<button type="button" class="${i ? '' : 'on'}" data-swap-v="${i}">${esc(s.t)}</button>`).join('')}</div>${states.map((s, i) => `<span class="d-swap__c${i ? '' : ' on'}">${s.c}</span>`).join('')}</div>
    </div>`;
  const law = `<div class="d-law" data-law>
      ${shot(r, 'law', f.law.alt)}
      <ul class="d-law__list">${f.law.checks.map(([t, ref], i) => `<li style="--i:${i}"><span class="d-law__ok">${check}</span><span>${esc(t)}</span><em>${esc(ref)}</em></li>`).join('')}</ul>
    </div>`;
  const card = (key, inner, cls = '') => `<article class="fc fc--${key} ${cls}" data-tilt data-speed>
      <div class="fc__in">
        <div class="fc__demo">${inner}</div>
        <div class="fc__txt"><h3>${esc(f[key].t)}</h3><p>${esc(f[key].p)}</p></div>
      </div>
    </article>`;
  // Sonne: Besonnung je Wohnung, Simulation der Sonnenstunden, Belichtung je Fassadenkante (Standardkarte der App)
  const sun = swap(f.sun.tabs.map(([t, c], i) => ({ img: ['sun-wohnung', 'sun-simulation', 'sun-fassade'][i], t, alt: `${f.sun.t}: ${t}`, c })));
  // Baumreihe und Geländemodellierung: gezeichnet und gerechnet in assets/js/feat-look.js
  // Vegetation (Baumreihe) und Gelände (Geländemodellierung): zwei Karten mit demselben Baustein, je eine Szene (feat-look.js)
  const vegCard = (sc) => `<div class="fl fl-veg" data-fl="veg" data-fl-scene="${sc}" data-fl-lang="${c.lang}" data-fl-t="${esc(JSON.stringify(f.veg))}">
      <div class="fl-stage"><svg class="fl-svg" viewBox="0 0 320 220" role="img" aria-label="${esc(f.veg.alt[sc])}"></svg></div>
      ${sc === 0 ? `<label class="fl-row" data-fl-row="0"><span>${esc(f.veg.spacing)}</span><input class="fl-range" type="range" min="2" max="30" step="0.5" value="8" data-fl-in="spacing"><output>8 m</output></label>
      <label class="fl-row" data-fl-row="0"><span>${esc(f.veg.height)}</span><input class="fl-range" type="range" min="3" max="30" step="0.5" value="8" data-fl-in="height"><output>8 m</output></label>` : `<label class="fl-row" data-fl-row="1"><span>${esc(f.veg.level)}</span><input class="fl-range" type="range" min="0" max="1" step="0.1" value="0" data-fl-in="level"><output></output></label>
      <div class="fl-row" data-fl-row="1"><div class="seg seg--btn fl-mode" role="group" aria-label="${esc(f.veg.profile)}">${f.veg.profiles.map(([v, l], i) => `<button type="button" class="${i ? '' : 'on'}" data-fl-prof="${v}" aria-pressed="${i ? 'false' : 'true'}">${esc(l)}</button>`).join('')}</div></div>
      <label class="fl-row" data-fl-row="1"><span data-fl-slab>${esc(f.veg.width)}</span><input class="fl-range" type="range" min="2" max="15" step="0.5" value="5" data-fl-in="slope"><output></output></label>
      <div class="fl-row" data-fl-row="1"><div class="seg seg--btn fl-mode" role="group" aria-label="${esc(f.veg.works)}">${f.veg.modes.map(([v, l], i) => `<button type="button" class="${i ? '' : 'on'}" data-fl-mode="${v}" aria-pressed="${i ? 'false' : 'true'}">${esc(l)}</button>`).join('')}</div></div>`}
      <div class="d-ctl fl-ctl"><span class="fl-kpi" data-fl-kpi></span></div>
    </div>`;
  const veg = vegCard(0), ter = vegCard(1);
  const park = `<div class="fp" data-fpark data-need="59" data-access="${esc(f.park.access)}">
      <div class="fp__stage"><svg class="fp__svg" viewBox="0 0 360 240" role="img" aria-label="${esc(f.park.alt)}"></svg></div>
      <div class="fp__ctl">
        <div class="fp__row"><span>${esc(f.park.layout)}</span><div class="seg seg--btn fp__seg" role="group" aria-label="${esc(f.park.layout)}">${f.park.typs.map(([v, l], i) => `<button type="button" class="${i ? 'on' : ''}" data-fp-t="${v}" aria-pressed="${i ? 'true' : 'false'}">${esc(l)}</button>`).join('')}</div></div>
        <div class="fp__row"><span>${esc(f.park.angle)}</span><div class="seg seg--btn fp__seg" role="group" aria-label="${esc(f.park.angle)}">${[90, 75, 60, 45, 30].map((a, i) => `<button type="button" class="${i ? '' : 'on'}" data-fp-a="${a}" aria-pressed="${i ? 'false' : 'true'}">${a}°</button>`).join('')}</div></div>
        <div class="fp__row"><span class="fp__stat is-ok" data-fp-stat><i></i><b data-fp-n>68</b> ${esc(f.park.stalls)} · ${esc(f.park.need)} <b data-fp-need>59</b></span><span>${esc(f.park.aisle)} <b data-fp-aisle>${num(c, '7,5')} m</b></span></div>
      </div>
    </div>`;
  const viz = `<div class="d-viz d-viz--img" data-viz style="--x:52%">
      <div class="d-viz__a">${shot(r, 'viz-modell', f.viz.a)}</div>
      <div class="d-viz__b">${shot(r, 'viz-rendering', f.viz.b)}</div>
      <span class="d-viz__la">${esc(f.viz.a)}</span><span class="d-viz__lb">${esc(f.viz.b)}</span>
      <i class="d-viz__h"></i>
      <input type="range" min="0" max="100" value="52" aria-label="${esc(f.viz.t)}">
    </div>`;
  // Fassadenordnungen und Fensterformat: gezeichnet und gerechnet in assets/js/feat-look.js
  const fac = `<div class="fl fl-fac" data-fl="fac" data-fl-lang="${c.lang}" data-fl-t="${esc(JSON.stringify(f.fac))}">
      <div class="fl-stage"><svg class="fl-svg" viewBox="0 0 320 220" role="img" aria-label="${esc(f.fac.alt)}"></svg>
        <p class="fl-cap"><b data-fl-order>${esc(f.fac.presets[0][0])}</b><span data-fl-style>${esc(f.fac.presets[0][1])}</span></p></div>
      <label class="fl-row"><span>${esc(f.fac.format)}</span><input class="fl-range" type="range" min="0" max="3" step="1" value="0" data-fl-in="format"><output>${esc(f.fac.formats[0])}</output></label>
      <div class="d-ctl fl-ctl"><div class="fl-presets" role="group" aria-label="${esc(f.fac.order)}">${f.fac.presets.map(([o, s], i) => `<button type="button" class="fl-pre${i ? '' : ' on'}" data-fl-pre="${i}" aria-pressed="${i ? 'false' : 'true'}" aria-label="${esc(`${o}, ${s}`)}" title="${esc(o)}"></button>`).join('')}</div><span>${esc(f.fac.share)} <b data-fl-share>${de ? '28 %' : '28%'}</b></span></div>
    </div>`;
  // Engere Wahl des Generators: BGF, Wohnungen, GFZ, Gebäude
  const data = [['11.733', '108', '3,29', '1'], ['10.777', '98', '3,03', '1'], ['10.647', '≈ 94', '2,99', '2']].map((row) => row.map((v) => num(c, v)));
  const kpi = `<div class="d-kpi" data-kpi='${JSON.stringify(data)}'>
      <div class="seg seg--btn">${f.kpi.tabs.map((t, i) => `<button type="button" class="${i ? '' : 'on'}" data-kpi-v="${i}">${esc(t)}</button>`).join('')}</div>
      <div class="d-kpi__g">${f.kpi.labels.map((l, i) => `<div><b data-kpi-n="${i}">${data[0][i]}</b><span>${esc(l)}</span></div>`).join('')}</div>
      <div class="d-kpi__bar"><span>GFZ</span><i><em data-kpi-bar style="--v:.88"></em><u></u></i><span>${de ? 'Ziel 3,0' : 'Target 3.0'}</span></div>
    </div>`;
  // BIM-Planung: Explosionsisometrie auf Canvas (assets/js/feat-bim.js lädt assets/scene/bim.json erst in Sichtnähe).
  // Eigene Hülle ohne data-tilt/data-speed: die Neigung verschöbe die Bauteile unter dem Zeiger, und main.js kennt für »bim« kein Scrolltempo.
  const bim = `<div class="fb" data-bim role="group" aria-label="${esc(f.bim.aria)}">
      <div class="fb__stage">
        <canvas class="fb__cv" tabindex="0" role="img" aria-label="${esc(f.bim.alt)}"></canvas>
        <div class="fb__info" role="status" aria-live="polite" hidden></div>
        <i class="fb__cur" aria-hidden="true"><svg viewBox="0 0 20 20" width="20" height="20"><path d="M3 2l13.5 6.4-5.8 1.7-1.9 5.9z"/></svg></i>
      </div>
      <div class="d-ctl"><div class="seg seg--btn">${f.bim.views.map((t, i) => `<button type="button" class="${i ? '' : 'on'}" aria-pressed="${i ? 'false' : 'true'}" data-fb-v="${i}">${esc(t)}</button>`).join('')}</div><span>${f.bim.note}</span></div>
    </div>`;
  const bimCard = `<article class="fc fc--bim">
      <div class="fc__in">
        <div class="fc__demo">${bim}</div>
        <div class="fc__txt"><h3>${esc(f.bim.t)}</h3><p>${esc(f.bim.p)}</p></div>
      </div>
    </article>`;
  return `<section class="feat" id="funktionen">
  <div class="feat__gridbg" aria-hidden="true"></div>
  <div class="wrap">
    <div class="sec-head sec-head--feat">
      <h2 class="h1" data-split="lines">${em(c.features.h)}</h2>
      <p class="lead" data-reveal>${esc(c.features.text)}</p>
    </div>
    <div class="feat__cards">
      ${card('law', law)}${card('sun', sun)}${card('kpi', kpi)}${card('park', park)}${card('veg', veg)}${card('ter', ter)}${card('fac', fac)}${card('viz', viz)}${bimCard}
    </div>
  </div>
</section>`;
}

function sheet(c, i, r) {
  return `<div class="sheet sheet--img" data-sheet="${i}" style="--i:${i}"><img src="${r}assets/img/mappe/p${pad2(MAPPE[i])}.webp" alt="${esc(c.exp.doc)}: ${esc(c.exp.sheets[i])}" loading="lazy" decoding="async"></div>`;
}

function exportSec(c, r) {
  return `<section class="exp" id="export">
  ${grain('exp')}
  <div class="wrap">
    <div class="exp__grid">
      <div class="sec-head sec-head--exp">
        <h2 class="h1" data-split="lines">${em(c.exp.h)}</h2>
        <p class="lead" data-reveal>${esc(c.exp.text)}</p>
      </div>
      <ul class="exp__list">
        <li class="exp__row exp__row--pdf" data-exp="pdf"><span class="exp__i">01</span><span class="exp__t">${esc(c.exp.pdf.t)}</span><span class="exp__d">${esc(c.exp.pdf.d)}</span></li>
        ${c.exp.formats.map(([t, d], i) => `<li class="exp__row" data-exp="${t}"><span class="exp__i">${pad2(i + 2)}</span><span class="exp__t">${esc(t)}</span><span class="exp__d">${esc(d)}</span></li>`).join('')}
      </ul>
      <div class="exp__stage">
        <button class="fan" type="button" data-fan aria-label="${esc(c.exp.pdf.hint)}">
          ${[0, 1, 2, 3, 4].map((i) => sheet(c, i, r)).join('')}
        </button>
        <p class="exp__hint"><span class="tag tag--dark">PDF</span>${esc(c.exp.pdf.hint)} <span data-fan-n>01</span> / 05</p>
      </div>
    </div>
  </div>
</section>`;
}

export function cta(c, { pin = true } = {}) {
  return `<section class="cta${pin ? ' cta--pin' : ''}" id="start">
  <div class="cta__stage">
    <div class="cta__zoom" aria-hidden="true"><svg viewBox="0 0 32 32"><defs><linearGradient id="cta-g" x1="0" y1="1" x2="0.4" y2="0"><stop offset="0" stop-color="#c9d9ee"/><stop offset=".45" stop-color="#dde6e3"/><stop offset="1" stop-color="#f9fbfb"/></linearGradient></defs><g fill="url(#cta-g)">${[0, 90, 180, 270].map((a) => `<g class="cta__s"><path d="M17.2 14.8V1L20.4 11.6L31 14.8Z"${a ? ` transform="rotate(${a} 16 16)"` : ''}/></g>`).join('')}</g></svg></div>
    <div class="cta__bg" aria-hidden="true"><i class="blob b1"></i><i class="blob b2"></i>${grain('cta')}</div>
    <div class="cta__content">
      ${mark('cta__mark')}
      <h2 class="h1 cta__h" data-split-manual>${esc(c.cta.h)}</h2>
      <p class="lead cta__p">${esc(c.cta.text)}</p>
      ${chatBox(c, 'cta-q')}
    </div>
  </div>
</section>`;
}

export function faq(c, items, h) {
  return `<section class="faq" id="faq">
  <div class="wrap faq__grid">
    <div class="faq__head">
      <h2 class="h1" data-split="lines">${esc(h[0])} <span class="mute">${esc(h[1])}</span></h2>
      <p class="faq__note">${esc(c.faq.note)} <a href="mailto:${c.faq.mail}">${esc(c.faq.contact)}</a></p>
    </div>
    ${faqList(items)}
  </div>
</section>`;
}

export function homePage(c, r) {
  const body = `${loader(c)}
${header(c, r, { home: true })}
<main id="inhalt" class="main">
${hero(c)}
${value(c)}
${problem(c)}
${audience(c, r)}
${proc(c, r)}
${ai(c)}
${features(c, r)}
${exportSec(c, r)}
${cta(c, { pin: false })}
</main>
${footer(c, r, { home: true })}`;
  return page({ c, r, body, title: c.meta.title, desc: c.meta.desc, cls: 'is-home is-loading', altPath: c.other.path });
}

// ---------- Unterseiten ----------
// Nahaufnahmen aus der App je Abschnitt (assets/img/…)
const BLOCKBILD = {
  dev: ['app/law', 'app/city', 'app/fac-holz', 'mappe/p02'],
  arch: ['app/fac-klinker', 'app/arch', 'app/law', 'mappe/p04'],
  city: ['app/park', 'app/sun-simulation', 'mappe/p06', 'app/city'],
};
export function subPage(c, r, key, other) {
  const p = c.sub.pages[key];
  const figTheme = p.theme === 'sage' ? '' : 'dark';
  const others = c.audience.items.filter((a) => a.key !== key);
  const body = `${header(c, r)}
<main id="inhalt" class="main main--sub">
<section class="shero shero--${p.theme}">
  ${grain('sh')}
  <div class="wrap shero__grid">
    <div class="shero__copy">
      <p class="crumb"><a href="${r}${c.home || './'}">${esc(c.sub.back)}</a><span>/</span>${esc(p.kicker)}</p>
      <h1 class="shero__h" data-split="hero">${esc(p.h[0])} <span class="mute-on">${esc(p.h[1])}</span></h1>
      <p class="lead shero__lead" data-split="lines">${esc(p.lead)}</p>
      <div class="shero__cta"><a class="pill pill--accent pill--lg" href="${WL(c)}"><span>${esc(c.nav.cta)}</span>${arrow}</a><a class="pill pill--ghost pill--lg" href="#ablauf"><span>${esc(c.sub.stepsH)}</span></a></div>
    </div>
    <div class="shero__fig" data-hairline-card>${figure(p.fig, figTheme)}<span class="shero__read" data-hairline-read aria-hidden="true"></span></div>
  </div>
  <div class="wrap shero__stats">${p.stats.map(([n, l]) => `<div><b>${esc(n)}</b><span>${esc(l)}</span></div>`).join('')}</div>
</section>

<section class="blocks blocks--bild" id="ablauf">
  <div class="wrap">
    ${p.blocks
      .map(
        ([tag, t, tx], i) => `<article class="block block--bild" data-reveal>
      <div class="block__txt"><span class="block__tag">${pad2(i + 1)} · ${esc(tag)}</span>
      <h2 class="block__t">${esc(t)}</h2>
      <p class="block__p">${esc(tx)}</p></div>
      <figure class="block__fig${/^mappe|city|arch/.test(BLOCKBILD[key][i]) ? ' block__fig--ganz' : ''}"><img src="${r}assets/img/${BLOCKBILD[key][i]}.webp"${BLOCKBILD[key][i].startsWith('app/') ? bildDunkel(r, BLOCKBILD[key][i].slice(4)) : ''} alt="${esc(t)}" loading="lazy" decoding="async"></figure>
    </article>`
      )
      .join('')}
  </div>
</section>

<section class="proof">
  <div class="wrap proof__grid">
    <div><h2 class="h1" data-split="lines">${esc(p.quoteH)}</h2><p class="lead" data-reveal>${esc(p.quoteP)}</p></div>
    <div class="proof__card" data-tilt data-reveal>
      <div class="proof__in">
        <div class="proof__viz proof__viz--img">${shot(r, { dev: 'rendering', arch: 'arch', city: 'city' }[key], p.kpiNote)}</div>
        <div class="proof__kpis">${p.kpis.map(([n, l]) => `<div><b>${esc(n)}</b><span>${esc(l)}</span></div>`).join('')}</div>
        <p class="proof__note">${esc(p.kpiNote)}</p>
      </div>
    </div>
  </div>
</section>

<section class="aud aud--sub">
  <div class="wrap">
    <h2 class="h2">${esc(c.sub.otherH)}</h2>
    <div class="aud__grid aud__grid--2">
      ${others
        .map(
          (a, i) => `<a class="aud__card" href="${audUrl(c, r, a.key)}" data-hairline-card data-reveal>
        <span class="aud__fig">${figure(a.fig)}</span>
        <span class="aud__foot"><span class="aud__t">${esc(a.label)}</span><span class="aud__p">${esc(a.text)}</span><span class="aud__go">${esc(c.audience.more)}${arrow}</span></span>
      </a>`
        )
        .join('')}
    </div>
  </div>
</section>
${cta(c, { pin: false })}
${faq(c, p.faq.map((i) => c.faq.items[i]), c.sub.faqH)}
</main>
${footer(c, r)}`;
  return page({ c, r, body, title: p.title, desc: p.desc, cls: 'is-sub', altPath: `${other.home}${other.sub.pages[key].slug}/` });
}

// ---------- Preise ----------
export function pageHead(c, r, x, cls = '') {
  return `<section class="phead ${cls}">
  <div class="field field--page" aria-hidden="true">${grain('ph')}</div>
  <div class="wrap">
    <p class="crumb"><a href="${r}${c.home || './'}">${esc(c.sub.back)}</a><span>/</span>${esc(x.crumb)}</p>
    <h1 class="h1 phead__h" data-split="hero">${esc(x.h[0])} <span class="mute">${esc(x.h[1])}</span></h1>
    <p class="lead phead__lead" data-split="lines">${esc(x.lead)}</p>
  </div>
</section>`;
}

export function pricePage(c, r, other) {
  const x = c.pricing;
  const body = `${header(c, r)}
<main id="inhalt" class="main main--sub main--light">
${pageHead(c, r, x)}
<section class="plans">
  <div class="wrap plans__grid">
    ${x.plans
      .map(
        (pl, i) => `<article class="plan${pl.hot ? ' plan--hot' : ''}" data-reveal style="--d:${i * 0.08}s">
      <header class="plan__head"><h2 class="plan__name">${esc(pl.name)}</h2>${pl.hot ? `<span class="plan__hot">${esc(pl.hot)}</span>` : ''}</header>
      <p class="plan__price"><b>${esc(pl.price)}</b>${pl.per ? `<span>${esc(x[pl.per])}</span>` : ''}</p>
      <p class="plan__text">${esc(pl.text)}</p>
      <a class="pill ${pl.hot ? 'pill--accent' : 'pill--line'} plan__cta" href="${pl.mail ? `mailto:${c.faq.mail}` : WL(c)}"><span>${esc(pl.cta)}</span>${arrow}</a>
      <ul class="plan__list">${pl.items.map((t) => `<li><span class="plan__ok">${check}</span>${esc(t)}</li>`).join('')}</ul>
    </article>`
      )
      .join('')}
  </div>
</section>
<section class="credits">
  <div class="wrap credits__grid">
    <div><h2 class="h2" data-split="lines">${esc(x.creditsH)}</h2><p class="lead" data-reveal>${esc(x.creditsP)}</p></div>
    <ul class="credits__list" data-reveal>${x.credits.map(([t, v]) => `<li><span>${esc(t)}</span><b class="${v === '0' ? '' : 'is-cost'}">${esc(v)}</b></li>`).join('')}</ul>
  </div>
</section>
${faq(c, x.faq.map((i) => c.faq.items[i]), c.sub.faqH)}
${cta(c, { pin: false })}
</main>
${footer(c, r)}`;
  return page({ c, r, body, title: x.title, desc: x.desc, cls: 'is-sub is-light', altPath: `${other.home}${other.pricing.slug}/` });
}

// ---------- Blog ----------
const cover = (post, cls = '') => `<span class="cover cover--${post.theme} ${cls}" aria-hidden="true">${grain('cv-' + post.slug)}${isoScene(VARIANTS[post.variant], { cls: 'iso--cover' })}</span>`;
const postMeta = (c, post) => `<span class="post__meta"><span class="post__tag">${esc(post.tag)}</span><span>${esc(post.date)}</span><span>${post.min} ${esc(c.blog.min)}</span></span>`;

export function blogIndex(c, r, other) {
  const x = c.blog, [first, ...rest] = x.posts;
  const url = (post) => `${r}${c.home}${x.slug}/${post.slug}/`;
  const body = `${header(c, r)}
<main id="inhalt" class="main main--sub main--light">
${pageHead(c, r, x)}
<section class="posts">
  <div class="wrap">
    <a class="post post--lead" href="${url(first)}" data-reveal>
      ${cover(first)}
      <span class="post__body">${postMeta(c, first)}<span class="post__t">${esc(first.t)}</span><span class="post__p">${esc(first.p)}</span><span class="post__go">${esc(x.read)}${arrow}</span></span>
    </a>
    <div class="posts__grid">
      ${rest.map((post, i) => `<a class="post" href="${url(post)}" data-reveal style="--d:${i * 0.08}s">
        ${cover(post)}
        <span class="post__body">${postMeta(c, post)}<span class="post__t">${esc(post.t)}</span><span class="post__p">${esc(post.p)}</span><span class="post__go">${esc(x.read)}${arrow}</span></span>
      </a>`).join('')}
    </div>
  </div>
</section>
${cta(c, { pin: false })}
</main>
${footer(c, r)}`;
  return page({ c, r, body, title: x.title, desc: x.desc, cls: 'is-sub is-light', altPath: `${other.home}${other.blog.slug}/` });
}

export function blogPost(c, r, i, other) {
  const x = c.blog, post = x.posts[i], others = x.posts.filter((_, k) => k !== i);
  const url = (q) => `${r}${c.home}${x.slug}/${q.slug}/`;
  const body = `${header(c, r)}
<main id="inhalt" class="main main--sub main--light">
<article class="art">
  <header class="art__head wrap">
    <p class="crumb"><a href="${r}${c.home}${x.slug}/">${esc(x.back)}</a><span>/</span>${esc(post.tag)}</p>
    <h1 class="h1 art__h" data-split="hero">${esc(post.t)}</h1>
    <p class="lead art__lead">${esc(post.p)}</p>
    ${postMeta(c, post)}
  </header>
  <div class="wrap">${cover(post, 'cover--wide')}</div>
  <div class="art__body">
    ${post.body.map(([h, t]) => `${h ? `<h2>${esc(h)}</h2>` : ''}<p${h ? '' : ' class="art__first"'}>${esc(t)}</p>`).join('\n    ')}
  </div>
</article>
<section class="posts posts--more">
  <div class="wrap">
    <h2 class="h2">${esc(x.more)}</h2>
    <div class="posts__grid">
      ${others.map((q) => `<a class="post" href="${url(q)}" data-reveal>
        ${cover(q)}
        <span class="post__body">${postMeta(c, q)}<span class="post__t">${esc(q.t)}</span><span class="post__go">${esc(x.read)}${arrow}</span></span>
      </a>`).join('')}
    </div>
  </div>
</section>
${cta(c, { pin: false })}
</main>
${footer(c, r)}`;
  return page({ c, r, body, title: `${post.t} – PLOTRA`, desc: post.p, cls: 'is-sub is-light', altPath: `${other.home}${other.blog.slug}/${other.blog.posts[i].slug}/` });
}
