/*
 * hairline-embed.js: the bare host for Hairline figures on the PLOTRA site.
 *
 * Load order (classic scripts):
 *   1. assets/vendor/hairline-kernel.js   defines window.HL (unchanged kernel)
 *   2. assets/js/hairline-embed.js        this file: defines window.hairline(def) and window.PlotraHairline
 *   3. assets/js/hairline-figures.js      the figures; each one ends in a hairline({ ... }) call
 *
 * Markup:
 *   <a data-hairline-card href="...">
 *     <div data-hairline="parzelle"></div>            the stage: 5:4, as wide as its box
 *     <span data-hairline-read>GFZ 1,2</span>          optional read-out; its authored text is what it shows at rest
 *   </a>
 *
 * Colours, as custom properties on the host or any ancestor:
 *   --hl-ground  plate fill        --hl-stroke  silhouettes      --hl-line   plain inner strokes
 *   --hl-dim     creases, walls    --hl-bright  the highlight    --hl-dash   dashed guides
 *   --hl-bright-width  stroke width of the highlight, --hairline-stroke  width of every other stroke
 * data-hairline-theme="dark" on the host or an ancestor switches the defaults to the dark set.
 */
(function () {
  "use strict";
  var HL = window.HL;
  if (!HL) { console.error("hairline-embed: load hairline-kernel.js first."); return; }

  var CSS = [
    // the defaults: a light surface, and the dark one
    '[data-hairline]{--_g:#F9FBFB;--_s:#22292B;--_d:#AABCB7;--_b:#3E7C80;--_k:#93989A}',
    '[data-hairline][data-hairline-theme="dark"],[data-hairline-theme="dark"] [data-hairline]{--_g:#1F4A8C;--_s:#FFFFFF;--_d:rgba(255,255,255,.45);--_b:#EEF39A;--_k:rgba(255,255,255,.6)}',
    // the kernel reads --hairline-*; the site sets --hl-ground and friends
    '[data-hairline]{width:100%;' +
      '--hairline-plate:var(--hl-ground,var(--_g));' +
      '--hairline-edge:var(--hl-stroke,var(--_s));' +
      '--hairline-lo:var(--hl-dim,var(--_d));' +
      '--hairline-hi:var(--hl-bright,var(--_b));' +
      '--hairline-mid:var(--hl-line,color-mix(in srgb,var(--hl-stroke,var(--_s)) 50%,var(--hl-dim,var(--_d))))}',
    '[data-hairline]>svg .dash{stroke:var(--hl-dash,var(--_k))}',
    '[data-hairline]>svg .hi{stroke-width:var(--hl-bright-width,1.5)}'
  ].join("");

  function injectCss() {
    if (document.querySelector("style[data-hairline-embed]")) return;
    var s = document.createElement("style");
    s.setAttribute("data-hairline-embed", "");
    s.textContent = CSS;
    (document.head || document.documentElement).appendChild(s);
  }

  var reduced = function () { return !!(window.matchMedia && matchMedia("(prefers-reduced-motion: reduce)").matches); };

  /* The unseen pointer: walks the stops with synthetic pointer events, which the kernel's own pointer() listens to. */
  var TRAVEL = 900, DWELL = 1100, PAUSE = 1300, START = 160;
  function entry(p) {
    var dx = p[0] - 200, dy = p[1] - 160;
    if (!dx && !dy) return [200, 320];
    var k = Math.min(dx ? (dx > 0 ? 200 : -200) / dx : Infinity, dy ? (dy > 0 ? 160 : -160) / dy : Infinity);
    return [200 + dx * k, 160 + dy * k];
  }
  function walker(stage, stops) {
    var raf = 0, i = 0, t = -1, wait = 0, at = null, origin = null, last = 0, loop = false;
    function send(type, p) {
      var r = stage.getBoundingClientRect();
      if (!r.width) return;
      stage.dispatchEvent(new PointerEvent(type, {
        pointerType: "mouse", pointerId: 1, bubbles: false,
        clientX: r.left + (p[0] / 400) * r.width, clientY: r.top + (p[1] / 320) * r.height
      }));
    }
    function leave() { if (at) { send("pointerleave", at); at = null; } t = -1; }
    function frame(now) {
      var dt = Math.min(50, now - last); last = now; raf = 0;
      if (wait > 0) wait -= dt;
      else if (i >= stops.length) {
        leave();
        if (!loop) return;
        i = 0; wait = PAUSE;
      } else if (stops[i] === null) { leave(); i++; wait = i >= stops.length && !loop ? 0 : PAUSE; }
      else {
        if (t < 0) { origin = at || entry(stops[i]); t = 0; }
        t = Math.min(TRAVEL, t + dt);
        var k = HL.EASE_LIFT(t / TRAVEL);
        at = [origin[0] + (stops[i][0] - origin[0]) * k, origin[1] + (stops[i][1] - origin[1]) * k];
        send("pointermove", at);
        if (t >= TRAVEL) { i++; t = -1; wait = DWELL; }
      }
      raf = requestAnimationFrame(frame);
    }
    return {
      playing: function () { return !!raf; },
      looping: function () { return !!raf && loop; },
      play: function (again) {
        loop = !!again;
        if (raf) return;
        i = 0; t = -1; wait = START; last = performance.now();
        raf = requestAnimationFrame(frame);
      },
      /* handOver: a real pointer took the stage, so no leave is sent */
      stop: function (handOver) {
        if (raf) cancelAnimationFrame(raf);
        raf = 0;
        if (handOver) { at = null; t = -1; } else leave();
      }
    };
  }

  var defs = Object.create(null), mounted = new WeakMap(), seen = null;

  function mount(host) {
    if (mounted.has(host)) return mounted.get(host);
    var def = defs[host.getAttribute("data-hairline")];
    if (!def) return null;
    injectCss();
    HL.inject(document);
    if (!host.hasAttribute("aria-label") && host.getAttribute("aria-hidden") !== "true") {
      host.setAttribute("role", "img");
      host.setAttribute("aria-label", def.means);
    }
    var svg = HL.mk("svg", { viewBox: "0 0 400 320", "aria-hidden": "true", focusable: "false" }, host);

    var card = host.closest("[data-hairline-card]") || host;
    var out = card !== host ? card.querySelector("[data-hairline-read]") : null;
    var idle = out ? (out.hasAttribute("data-hairline-rest") ? out.getAttribute("data-hairline-rest") : out.textContent) : "";
    var text = null;
    var read = {
      get textContent() { return text; },
      set textContent(v) {
        text = v == null ? "" : String(v);
        if (out) out.textContent = text === "rest" ? idle : text;
      }
    };

    var handle = def.mount({ stage: host, svg: svg, read: read }, def.range[1]);
    if (text === null) read.textContent = "rest";

    var tour = walker(host, def.tour || HL.LAP);
    var hover = false, keys = false, hand = false, timer = 0;
    function update() {
      clearTimeout(timer);
      if ((hover || keys) && !hand && !reduced()) { if (!tour.looping()) tour.play(true); }
      else if (tour.looping()) tour.stop(false);
    }
    card.addEventListener("pointerenter", function (e) { if (e.pointerType === "mouse") { hover = true; update(); } });
    card.addEventListener("pointerleave", function () { hover = false; update(); });
    card.addEventListener("focusin", function () { keys = true; update(); });
    card.addEventListener("focusout", function (e) { if (!card.contains(e.relatedTarget)) { keys = false; update(); } });
    /* a real pointer on the stage takes over from the walker, and gives the stage back when it leaves */
    function take(e) { if (!e.isTrusted) return; if (!hand) { hand = true; clearTimeout(timer); tour.stop(true); } }
    host.addEventListener("pointermove", take, true);
    host.addEventListener("pointerdown", take, true);
    host.addEventListener("pointerleave", function (e) {
      if (!e.isTrusted) return;
      hand = false;
      clearTimeout(timer);
      timer = setTimeout(update, 500);
    });

    var state = {
      def: def, handle: handle, tour: tour,
      /* one lap, when the figure first comes into view and nobody is at it */
      once: function () { if (!hover && !keys && !hand && !reduced() && !tour.playing()) tour.play(false); }
    };
    mounted.set(host, state);
    if ("IntersectionObserver" in window) {
      if (!seen) seen = new IntersectionObserver(function (es) {
        es.forEach(function (e) {
          if (!e.isIntersecting) return;
          seen.unobserve(e.target);
          var s = mounted.get(e.target);
          if (s) s.once();
        });
      }, { threshold: 0.6 });
      seen.observe(host);
    }
    return state;
  }

  function mountAll(root) {
    var hosts = (root || document).querySelectorAll("[data-hairline]");
    for (var n = 0; n < hosts.length; n++) {
      try { mount(hosts[n]); } catch (err) { console.error("hairline-embed: " + hosts[n].getAttribute("data-hairline"), err); }
    }
  }

  /* what every figure file ends in: here it only registers the figure, and mounts hosts already waiting for it */
  window.hairline = function (def) {
    defs[def.name] = def;
    if (document.readyState !== "loading") mountAll(document);
  };

  window.PlotraHairline = {
    mountAll: mountAll,
    mount: mount,
    figures: defs,
    play: function (host, loop) { var s = mounted.get(host); if (s && !reduced()) s.tour.play(!!loop); },
    stop: function (host) { var s = mounted.get(host); if (s) s.tour.stop(false); }
  };

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", function () { mountAll(document); });
  else mountAll(document);
})();
