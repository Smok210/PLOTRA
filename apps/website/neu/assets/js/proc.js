/* PLOTRA – Ablauf-Szenen. Jede Szene ist in Code gezeichnet (Zeichenfläche + Bedienelemente) und hängt an einem Fortschritt p von 0 bis 1.
   Vorlage für Ablauf und Aussehen sind Bildschirmaufnahmen der App; hier wird nichts abgespielt, alles wird für jedes p neu berechnet. */
(() => {
  const W = 1120, H = 652;
  const cl = (v, a = 0, b = 1) => Math.max(a, Math.min(b, v));
  const seg = (p, a, b) => cl((p - a) / (b - a));
  const lerp = (a, b, t) => a + (b - a) * t;
  const eio = (t) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);
  const eo = (t) => 1 - Math.pow(1 - t, 3);
  const back = (t) => 1 + 2.2 * Math.pow(t - 1, 3) + 1.2 * Math.pow(t - 1, 2);
  const rnd = (seed) => () => (seed = (seed * 1664525 + 1013904223) >>> 0) / 4294967296;
  const de = (document.documentElement.lang || 'de').slice(0, 2) === 'de';
  const nf = (n, d = 0) => n.toLocaleString(de ? 'de-DE' : 'en-US', { minimumFractionDigits: d, maximumFractionDigits: d });
  const mixc = (a, b, t) => [lerp(a[0], b[0], t), lerp(a[1], b[1], t), lerp(a[2], b[2], t)];
  const rgb = (c, a = 1) => `rgba(${c[0] | 0},${c[1] | 0},${c[2] | 0},${a})`;
  const FONT = '"Funnel Sans", system-ui, sans-serif';
  const MARK = `<svg viewBox="0 0 32 32" aria-hidden="true"><g fill="currentColor">${[0, 90, 180, 270].map((a) => `<path d="M17.2 14.8V1L20.4 11.6L31 14.8Z" transform="rotate(${a} 16 16)"/>`).join('')}</g></svg>`;
  const LUPE = '<svg viewBox="0 0 16 16" aria-hidden="true"><circle cx="7" cy="7" r="4.5" fill="none" stroke="currentColor" stroke-width="1.5"/><path d="M10.5 10.5L14 14" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/></svg>';
  const T = de ? {
    newp: 'Neues Projekt erstellen', where: 'Wo möchten Sie bauen?', hint: 'Geben Sie Adresse oder Flurstück ein. Die Karte schlägt das Grundstück vor; danach lädt PLOTRA die Umgebung.',
    next: 'Weiter', addr: 'Leipziger Straße 1, Dresden', sug: [['Leipziger Straße 1', '01097 Dresden, Deutschland'], ['Leipziger Straße 10', '01097 Dresden, Deutschland'], ['Leipziger Straße 1', '04109 Leipzig, Deutschland'], ['Leipziger Straße 12', '01127 Dresden, Deutschland']],
    parcels: 'Flurstücke', create: 'Projekt erstellen', env: 'Umgebung', envp: 'Gelände, Gebäude und Geodaten werden geladen', plot: 'Neustadt, Flurstück 848/a +2', area: 'Fläche', open: 'Generator öffnen', zi: '-Zi.',
    s1: { parc: 'Flurstücke', src: 'Kataster · GeoSN', fl: 'Flurstück', tot: 'm² Grundstück', lay: 'Ebenenkarten', pick: 'Flurstücke anklicken' },
    layers: [['Planungsrecht', '§ 34 BauGB (orientierend)'], ['Gebäudehöhen', '283 Gebäude als Körper'], ['Nutzungen', 'Wohnen 27 %, Gewerbe 21 %'], ['ÖPNV', '17 Haltestellen im Umkreis'], ['Gelände und Wasser', 'Höhenunterschied 20,2 m']],
    s2: { lay: ['Standortschichten', 'Jede Karte liegt als eigene Ebene über dem Grundstück.'], names: ['Grundkarte', 'B-Pläne', 'ÖPNV-Netz', 'Wege', 'Erreichbarkeit'], maps: 'Karten',
      modes: [['Erreichbarkeit', 'Was in 5, 10 und 15 Minuten zu Fuß erreichbar ist, entlang echter Wege.'], ['Wege', 'Der nächste Weg zu jedem Ziel, mit Gehzeit und Entfernung.'], ['ÖPNV-Netz', 'Linien und Haltestellen. Nähe und Takt mindern den Stellplatzbedarf.'], ['B-Pläne', 'Bebauungspläne rund um das Grundstück, direkt aus dem Planungsdienst der Stadt.']],
      reach: [['5 min', '14 Ziele'], ['10 min', '113 Ziele'], ['15 min', '268 Ziele']], wege: [['Straßenbahn', '1 min · 70 m'], ['Supermarkt', '5 min · 410 m'], ['Kita', '12 min · 930 m']],
      stop: ['Straßenbahn 4, 9', '70 m Fußweg'], r300: '300 m', card: 'Stellplatzbedarf', rows: [['Haltestelle', '70 m', 'unter 300 m'], ['Takt', 'alle 5 min', '12 Abfahrten je Stunde']], need: 'Stellplätze je Wohnung', note: 'Stellplatzsatzung Dresden, § 4 Abs. 3 · Ermessen der Behörde' },
    s3: { tabs: ['Ziel', 'Regeln'], dens: 'Dichteszenario', densv: ['Niedrig', 'Mittel', 'Hoch'], gfz: 'GFZ', bgf: '≈ 8.900 m² BGF', fl: 'Ø Geschosse', mix: 'Wohnungsmix', mixv: 'Ausgewogen',
      kv: [['Abstandsflächen', 'Einhalten · 0,4 H'], ['Höhenbild', 'Akzent'], ['Erschließung', 'Automatisch'], ['Parken', 'Tiefgarage']], go: 'Generieren', cnt: 'Varianten durchgespielt',
      gen: 'Gebäude werden generiert …', run: 'Variante', of: 'von', keep: 'Abstandsflächen eingehalten', bad: 'Abstandsflächen verletzt', short: 'Engere Wahl', from: 'aus 128 Varianten', chosen: 'Gewählt', ext: 'Höhe ziehen', extp: 'Geschosse ändern, die Kennzahlen rechnen mit', gs: 'Geschosse',
      kp: ['BGF', 'GFZ', 'Wohnungen', 'Stellplätze'], crit: ['Abstand', 'Licht', 'Lärm', 'Mix'], sbl: 'Abstandsflächen',
      opts: [['L-Form mit Hochpunkt', 'Hochpunkt an der Grundstücksecke'], ['U-Form', 'zur Bahn geschlossen, nach Norden offen'], ['Blockrand', 'geschlossener Block'], ['Zwei L-Formen', 'vermittelt Dichte, Licht, Lärm und Mix']],
      why: ['2 Abstandsflächen verletzt, offen zur Bahn', 'Hof liegt im Schatten, GFZ über dem Ziel', 'GFZ weit über dem Ziel, Hof dunkel', 'Keine Abstandsfläche verletzt, GFZ am Ziel'] },
    s4: { floor: 'Alle Häuser · 1. Obergeschoss', units: 'Wohnungen', esc: 'Rettungswege', escp: 'Laufweg bis zum Treppenraum, zulässig 35 m', max: 'Längster Weg', unit: 'Whg.', all: '19 Wohnungen geprüft',
      div: 'Wohnungsteilung', divp: 'Grenze ziehen, Flächen und Typen rechnen mit', calc: 'Grundrisse werden generiert', done: 'Grundrisse generiert',
      wall: 'Wand verschieben', wallp: 'Tür und Möbel wandern mit', bed: 'Doppelbett 180 cm', bedp: 'Ziehen und ablegen', sleep: 'Schlafen', live: 'Wohnküche',
      chk: 'Barrierefrei · DIN 18040-2', ok: 'Bestanden', one: '1 Befund', oks: ['Bewegungsfläche 1,20 m neben dem Bett', 'Bewegungsfläche 0,90 m gegenüber'], find: 'Am Fenster bleiben 0,38 m, nötig 0,90 m.', miss: 'fehlen 52 cm',
      checks: ['Rettungswege bis 35 m', 'Wohnungsteilung bearbeitet', 'Bewegungsflächen DIN 18040-2'], side: 'Geprüft' },
    s5: { sheet: 'Flächen und Wohnungen', var: 'Variante 1', rows: ['BGF', 'NUF', 'Grundstück'], mix: 'Wohnungsmix', k5: ['m² BGF', 'm² NUF', 'Wohnungen', 'Gebäude'], foot: ['GFZ', 'Geschosse', 'Grundstück'],
      kp: ['BGF', 'GFZ', 'Wohnungen', 'Stellplätze'], eff: 'Prüfung', sb: 'Abstandsflächen', ok: 'eingehalten', all: 'Alle Prüfungen bestanden', exp: 'Exportmappe wird erstellt', expd: 'Machbarkeitsstudie · PDF, 12 Seiten',
      side: [['BGF', 'm²'], ['Nutzfläche', 'm²'], ['GFZ', ''], ['Wohnungen', ''], ['Stellplätze', ''], ['Grundstück', 'm²']], target: 'Ziel' },
  } : {
    newp: 'Create new project', where: 'Where do you want to build?', hint: 'Enter an address or parcel. The map suggests the plot; PLOTRA then loads the surroundings.',
    next: 'Continue', addr: 'Leipziger Straße 1, Dresden', sug: [['Leipziger Straße 1', '01097 Dresden, Germany'], ['Leipziger Straße 10', '01097 Dresden, Germany'], ['Leipziger Straße 1', '04109 Leipzig, Germany'], ['Leipziger Straße 12', '01127 Dresden, Germany']],
    parcels: 'parcels', create: 'Create project', env: 'Surroundings', envp: 'Loading terrain, buildings and geodata', plot: 'Neustadt, parcel 848/a +2', area: 'Area', open: 'Open generator', zi: '-room',
    s1: { parc: 'Parcels', src: 'Cadastre · GeoSN', fl: 'Parcel', tot: 'm² plot', lay: 'Layer maps', pick: 'Click the parcels' },
    layers: [['Planning law', '§ 34 BauGB (indicative)'], ['Building heights', '283 buildings as volumes'], ['Uses', 'Residential 27 %, commercial 21 %'], ['Public transport', '17 stops nearby'], ['Terrain and water', 'Height difference 20.2 m']],
    s2: { lay: ['Site layers', 'Every map sits as its own layer above the plot.'], names: ['Base map', 'Zoning plans', 'Transit network', 'Routes', 'Reachability'], maps: 'Maps',
      modes: [['Reachability', 'What can be reached on foot in 5, 10 and 15 minutes, along real paths.'], ['Routes', 'The nearest route to every destination, with walking time and distance.'], ['Transit network', 'Lines and stops. Proximity and frequency reduce the parking requirement.'], ['Zoning plans', 'Zoning plans around the plot, straight from the city’s planning service.']],
      reach: [['5 min', '14 destinations'], ['10 min', '113 destinations'], ['15 min', '268 destinations']], wege: [['Tram', '1 min · 70 m'], ['Supermarket', '5 min · 410 m'], ['Daycare', '12 min · 930 m']],
      stop: ['Tram 4, 9', '70 m on foot'], r300: '300 m', card: 'Parking requirement', rows: [['Stop', '70 m', 'under 300 m'], ['Frequency', 'every 5 min', '12 departures per hour']], need: 'Spaces per apartment', note: 'Dresden parking statute, § 4 (3) · at the authority’s discretion' },
    s3: { tabs: ['Target', 'Rules'], dens: 'Density scenario', densv: ['Low', 'Medium', 'High'], gfz: 'FAR', bgf: '≈ 8,900 m² GFA', fl: 'Avg. storeys', mix: 'Unit mix', mixv: 'Balanced',
      kv: [['Setbacks', 'Keep · 0.4 H'], ['Height profile', 'Accent'], ['Access', 'Automatic'], ['Parking', 'Underground']], go: 'Generate', cnt: 'options played through',
      gen: 'Generating buildings …', run: 'Option', of: 'of', keep: 'Setbacks kept', bad: 'Setbacks violated', short: 'Shortlist', from: 'from 128 options', chosen: 'Selected', ext: 'Extrude height', extp: 'Change storeys, the figures follow', gs: 'storeys',
      kp: ['GFA', 'FAR', 'Apartments', 'Parking'], crit: ['Setback', 'Light', 'Noise', 'Mix'], sbl: 'Setbacks',
      opts: [['L shape with tower', 'Tower at the corner of the plot'], ['U shape', 'closed to the railway, open to the north'], ['Perimeter block', 'closed block'], ['Two L shapes', 'balances density, light, noise and mix']],
      why: ['2 setbacks violated, open to the railway', 'Courtyard in shade, FAR above target', 'FAR far above target, dark courtyard', 'No setback violated, FAR on target'] },
    s4: { floor: 'All buildings · 1st floor', units: 'apartments', esc: 'Escape routes', escp: 'Walking distance to the stairwell, 35 m allowed', max: 'Longest route', unit: 'Apt.', all: '19 apartments checked',
      div: 'Unit division', divp: 'Drag a boundary, areas and types follow', calc: 'Generating floor plans', done: 'Floor plans generated',
      wall: 'Move wall', wallp: 'Door and furniture move along', bed: 'Double bed 180 cm', bedp: 'Drag and drop', sleep: 'Bedroom', live: 'Kitchen-living',
      chk: 'Accessible · DIN 18040-2', ok: 'Passed', one: '1 finding', oks: ['Clearance 1.20 m beside the bed', 'Clearance 0.90 m opposite'], find: '0.38 m left at the window, 0.90 m required.', miss: '52 cm missing',
      checks: ['Escape routes up to 35 m', 'Unit division edited', 'Clearances DIN 18040-2'], side: 'Checked' },
    s5: { sheet: 'Areas and apartments', var: 'Option 1', rows: ['GFA', 'UFA', 'Plot'], mix: 'Unit mix', k5: ['m² GFA', 'm² UFA', 'apartments', 'buildings'], foot: ['FAR', 'Storeys', 'Plot'],
      kp: ['GFA', 'FAR', 'Apartments', 'Parking'], eff: 'Check', sb: 'Setbacks', ok: 'kept', all: 'All checks passed', exp: 'Creating the export folder', expd: 'Feasibility study · PDF, 12 pages',
      side: [['GFA', 'm²'], ['Usable area', 'm²'], ['FAR', ''], ['Apartments', ''], ['Parking', ''], ['Plot', 'm²']], target: 'Target' },
  };

  /* ---------- Bühne ---------- */
  const show = (el, o, tf) => { o = cl(o); el.style.opacity = o.toFixed(3); el.style.visibility = o < 0.004 ? 'hidden' : 'visible'; if (tf != null) el.style.transform = tf; };
  const text = (el, s) => { if (el._s !== s) { el._s = s; el.textContent = s; } };
  const h = (html) => { const d = document.createElement('div'); d.innerHTML = html.trim(); return d.firstChild; };
  function mount(el, build) {
    const inner = el.querySelector('.proc__seq-in'), cv = document.createElement('canvas'), ui = document.createElement('div');
    ui.className = 'ps-ui'; ui.setAttribute('aria-hidden', 'true'); inner.append(cv, ui);
    const ctx = cv.getContext('2d'); let p = 0, raf = 0, k = 1;
    const draw = () => { raf = 0; ctx.setTransform(k, 0, 0, k, 0, 0); ctx.clearRect(0, 0, W, H); scene(ctx, p); };
    const ask = () => { if (!raf) raf = requestAnimationFrame(draw); };
    const me = G3.reg({ el, inner, ask, snap: document.createElement('canvas'), has: false });
    const scene = build(ui, ask, el, me);
    new ResizeObserver(() => { const w = inner.clientWidth; if (!w) return; k = (w / W) * Math.min(2, window.devicePixelRatio || 1); cv.width = Math.round(W * k); cv.height = Math.round(H * k); ui.style.transform = `scale(${w / W})`; ui.style.setProperty('--s', (w / W).toFixed(4)); SC = w / W; ui.style.setProperty('--ix', Math.max(0, (W - el.clientWidth / (w / W)) / 2).toFixed(1) + 'px'); ui.style.setProperty('--iy', Math.max(0, (H - el.clientHeight / (w / W)) / 2).toFixed(1) + 'px'); ui.classList.toggle('ps-narrow', el.clientWidth / (w / W) < 820); draw(); }).observe(inner);
    if (document.fonts && document.fonts.ready) document.fonts.ready.then(ask);
    addEventListener('plotra:theme', ask);
    return (v) => { p = v; G3.act(me); ask(); };
  }

  /* ---------- Echte 3D-Szene (assets/scene): der Betrachter der App mit der gesicherten Szene Leipziger Straße 1 ---------- */
  // Eine einzige WebGL-Fläche wandert in den jeweils aktiven Schritt; der verlassene Schritt behält ein Standbild.
  const G3 = (() => {
    let st = 0, api = null, view = null, host = null, owner = null, active = null, armed = false, base = '', dk0 = false, rolled = 0;
    addEventListener('scroll', () => { rolled = performance.now(); }, { passive: true });
    const ALL = [], small = window.matchMedia('(max-width: 860px)').matches;
    // gestapelt (alle Schritte untereinander) nur noch mit reduzierter Bewegung; sonst läuft auch auf dem Telefon eine Bühne
    const stacked = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const start = (o) => {
      st = 1; owner = o;
      base = new URL(o.el.dataset.img.replace(/img\/app\/.*$/, 'scene/'), location.href).href;
      host = document.createElement('div'); host.className = 'ps-3d'; o.inner.prepend(host);
      // Aufbau in Schritten (je Schritt ein Bild Pause; solange der Ablauf nicht im Bild ist, zusätzlich warten, bis die Seite
      // steht) und im Dunkelmodus gleich mit dunklen Kartenbildern – sonst steht die Seite beim Heranscrollen 0,4–1 s
      dk0 = DK();
      const step = async () => {
        await new Promise((res) => { let d = 0; const go = () => { if (!d) { d = 1; res(); } }; requestAnimationFrame(() => setTimeout(go, 0)); setTimeout(go, 150); });
        for (let i = 0; i < 300 && performance.now() - rolled < 500; i++) await new Promise((res) => setTimeout(res, 100));
      };
      // die Zeichenschleife des Betrachters ruht, bis die Szene steht (sonst rechnet sie Bilder der halbfertigen Szene)
      // Shader-Programme festhalten (siehe feat-3d.js): sonst übersetzt three sie bei jedem Schrittwechsel neu
      const keep = (R) => { const draw = R.render.bind(R); R.render = (sc, cam) => { draw(sc, cam); const P = R.info.programs; if (P) for (let i = 0; i < P.length; i++) if (!P[i].__keep) { P[i].__keep = true; P[i].usedTimes++; } }; };
      const hold = (V) => { keep(V.renderer); if (V.loop) { V.held = true; cancelAnimationFrame(V.raf); } };
      import(base + 'plotra-scene.js?v=' + (o.el.dataset.v || '1')).then((m) => m.mount(host, base, { maxTexture: small ? 2048 : 4096, step, view: hold,
        args: (k, a) => (k === 'setTheme' ? [dk0] : a), rename: (n) => (dk0 ? n.replace('.webp', '-dunkel.webp') : n) })).then(async (r) => {
        // Shader vorab übersetzen, dann erst – bei stehender Seite – die Zeichenschleife starten
        const V = r.view;
        if (V.held) { await step(); try { await V.renderer.compileAsync(V.scene, V.camera); } catch (e) { /* ohne Vorübersetzung */ } await step(); V.held = false; V.loop(); }
        return r;
      }).then((r) => {
        api = r.api; view = r.view; extend(r); window.__a3 = api; if (small) api.quality(true); st = 2;
        ALL.forEach((q) => q.ask()); requestAnimationFrame(() => requestAnimationFrame(() => host.classList.add('on')));
      }).catch((e) => { st = -1; console.warn('[PLOTRA] 3D-Szene nicht geladen', e); });
    };
    // Eigene Schalter auf dem Betrachter der App: jeder merkt sich seinen Stand und rechnet nur bei einem Wechsel neu.
    const extend = (r) => {
      const D = r.data, call = (n) => (D.calls.find((c) => c[0] === n) || [])[1];
      const oa = call('setObjects'), all = r.revive(oa[0]), oo = { ...r.revive(oa[1]), selectedId: null, selectedIds: undefined, hoverId: null };
      const zs = all.filter((o) => o.type === 'zone'), zone = zs[zs.length - 1], rest = all.filter((o) => o.type !== 'zone');
      const K = { o: 'built', c: null, s: null, p: -1, f: null };
      // Fassaden aus der App (Fassadengenerator, Gebäude mit den Höhen aus Schritt 3): s = mit Wandschicht, f = ohne (Wohnungsfarben bleiben sichtbar)
      let FD = null;
      const getFD = () => { if (FD) return; FD = 1; const u = base + 'fassade.'; Promise.all([fetch(u + 'json').then((r) => r.json()), fetch(u + 'bin').then((r) => r.arrayBuffer())])
        .then(([m, b]) => { const I = new Int16Array(b), dec = (o) => { const a = new Float32Array(o[1]); for (let i = 0; i < a.length; i++) a[i] = I[o[0] + i] / m.q; return a; };
          FD = { items: m.items.map((it) => { const c = {}; Object.entries(it.c).forEach(([k, o]) => (c[k] = dec(o))); const v = (P) => { const r = { ...c }; Object.entries(P).forEach(([k, o]) => (r[k] = dec(o))); return r; }; return { ...it, s: v(it.s), f: v(it.f) }; }) };
          const k = K.f; K.f = null; if (k) api.fac(k); ALL.forEach((q) => q.ask()); }).catch(() => {}); };
      Object.assign(api, {
        THREE: r.THREE, view, data: D, zone, rest,
        show(key, list, extra) { if (K.o === key) return; K.o = key; const l = list(); view.setObjects(l, extra ? { ...oo, ...extra } : oo); view.setUnderground(false, l, 1); view.invalidate(); },
        empty() { api.show('empty', () => [zone]); }, built() { api.show('built', () => [zone, ...rest]); },
        cand(key, c) { if (K.c === key) return; K.c = key; view.setGenCandidate(c || null); view.invalidate(); },
        sb(key, a) { if (K.s === key) return; K.s = key; view.setSetbackAreas(a || null); view.invalidate(); },
        par(n) { if (K.p === n) return; K.p = n; view.setParcels(n < 0 ? null : { parcels: D.parcels || [], selectedIds: (D.parcelSel || []).slice(0, n), hoverId: null }); view.invalidate(); },
        // Punkt (Ost, Nord, Höhe) auf die Zeichenfläche
        at(x, y, z) { const v = new r.THREE.Vector3(x, z, -y).project(view.camera); return [(v.x + 1) / 2 * W, (1 - v.y) / 2 * H]; },
        fov: (view.perspective && view.perspective.fov) || 40,
        fac(k) { if (k) getFD(); if (K.f === k) return; K.f = k; if (k && !FD.items) return;
          view.setFacades(k ? FD.items.map((it) => ({ id: it.id, key: 'web-' + k, position: it.position, rotation: it.rotation, meshes: it[k], wall: it.wall, walls: it.walls, designed: false, reveal: k === 's' ? it.reveal : 0 })) : []); view.invalidate(); },
      });
      view.setParcels(null); view.setGenCandidate(null); view.setSetbackAreas(null);
      // Die weite Umgebungskarte (mit der Elbe) bleibt auch im Nahbereich sichtbar.
      const P = Object.getPrototypeOf(view).updateSurroundFade;
      if (P) view.updateSurroundFade = function () { P.call(this); if (this.surroundMat) this.surroundMat.opacity = 1; if (this.surround) this.surround.visible = true; };
      // Darkmode wie in der App: Betrachter im dunklen Thema, Boden und Umgebung aus den dunklen Kartenbildern (tools/karte-dunkel.py)
      const GR = {}, mx = small ? 2048 : 4096;
      const canv = (n) => GR[n] || (GR[n] = new Promise((res) => { const i = new Image(); i.onerror = () => res(null);
        i.onload = () => { const k = Math.min(1, mx / i.width), c = document.createElement('canvas'); c.width = Math.round(i.width * k); c.height = Math.round(i.height * k); c.getContext('2d').drawImage(i, 0, 0, c.width, c.height); res(c); };
        i.src = base + n; }));
      let thm = dk0;
      const theme = () => { const dk = DK(); if (dk === thm) return; thm = dk; view.setTheme(dk);
        ALL.forEach((q) => { if (q !== owner) q.has = false; });
        ['setGround', 'setSurround'].forEach((fn) => { const a = call(fn); if (!a || !a[2] || !a[2].__canvas) return;
          canv(a[2].__canvas.replace('.webp', dk ? '-dunkel.webp' : '.webp')).then((c) => { if (!c || thm !== dk) return; view[fn](a[0], a[1], c, a[3]); view.invalidate(); ALL.forEach((q) => q.ask()); }); });
        view.invalidate(); ALL.forEach((q) => q.ask()); };
      theme(); addEventListener('plotra:theme', theme);
    };
    const pick = () => {
      let best = null, d = 1e9;
      ALL.forEach((q) => { const r = q.el.getBoundingClientRect(), v = Math.abs(r.top + r.height / 2 - innerHeight / 2); if (v < d) { d = v; best = q; } });
      if (best && best !== active) { active = best; ALL.forEach((q) => q.ask()); }
    };
    if (stacked) addEventListener('scroll', pick, { passive: true });
    // Vorladen: die Szene im Leerlauf aufbauen, während oben gelesen wird – nicht erst, wenn der Ablauf ins Bild rollt
    if (!small && !stacked && !(navigator.connection && navigator.connection.saveData)) {
      const warm = async () => { for (let i = 0; i < 300 && performance.now() - rolled < 500; i++) await new Promise((res) => setTimeout(res, 100)); armed = true; if (!st && ALL[0]) start(ALL[0]); };
      const arm = () => setTimeout(() => ('requestIdleCallback' in window ? requestIdleCallback(warm, { timeout: 3000 }) : warm()), 1200);
      if (document.readyState === 'complete') arm(); else addEventListener('load', arm, { once: true });
    }
    return {
      get base() { return base || (ALL[0] ? new URL(ALL[0].el.dataset.img.replace(/img\/app\/.*$/, 'scene/'), location.href).href : ''); },
      reg(o) {
        ALL.push(o);
        if (ALL.length === 1 && 'IntersectionObserver' in window) new IntersectionObserver((es, io) => { if (es.some((e) => e.isIntersecting)) { armed = true; io.disconnect(); ALL.forEach((q) => q.ask()); } }, { rootMargin: '150% 0px' }).observe(o.el.closest('[data-proc]') || o.el);
        return o;
      },
      // nur der Schritt, den das Scrollen gerade steuert, bekommt die 3D-Fläche
      // am Rechner der Schritt, den das Scrollen steuert; auf dem Telefon der Schritt, der der Bildmitte am nächsten ist
      act(o) { if (!stacked) active = o; else if (!active) pick(); },
      take(o) {
        if (!armed || st < 0 || o !== active) return null;
        if (!st) start(o);
        if (st !== 2) return null;
        if (owner !== o) {
          if (owner) { try { view.renderFrame(view.camera, false); const c = view.renderer.domElement; owner.snap.width = c.width; owner.snap.height = c.height; owner.snap.getContext('2d').drawImage(c, 0, 0); owner.has = true; owner.ask(); } catch (e) { /* ohne Standbild */ } }
          owner = o; o.inner.prepend(host);
        }
        return api;
      },
    };
  })();
  const mixC = (a, b, t) => ({ x: lerp(a.x, b.x, t), y: lerp(a.y, b.y, t), z: lerp(a.z, b.z, t), dist: lerp(a.dist, b.dist, t), az: lerp(a.az, b.az, t), polar: lerp(a.polar, b.polar, t) });
  const cams = (a) => a._c || (a._c = {
    wide: { x: a.plot.x - 60, y: a.plot.y - 15, z: a.plotZ + 6, dist: 430, az: 82, polar: 50 },
    gen: { x: a.plot.x - 26, y: a.plot.y - 6, z: a.plotZ + 6, dist: 330, az: 82, polar: 47 },
    pick: { x: a.plot.x - 11, y: a.plot.y, z: a.plotZ + 6, dist: 240, az: 84, polar: 42 },
    end: { x: a.plot.x - 14, y: a.plot.y - 2, z: a.plotZ + 6, dist: 270, az: 86, polar: 45 },
    out: { x: a.plot.x - 14, y: a.plot.y - 2, z: a.plotZ + 6, dist: 270, az: 92, polar: 45 },
    edit: { x: a.plot.x - 6, y: a.plot.y + 2, z: a.plotZ + 8, dist: 205, az: 78, polar: 43 },
  });
  // Holzmodell aus der App mit geänderten Geschossen: im linken L ändert dA den hinteren Block (in der App 6 G.),
  // dB den breiten Teil vorne links (in der App 5 G.), jeweils in Metern. Die Teile sind in den Meshes nach Blöcken getrennt.
  const WOOD = (a3) => {
    if (a3._wood) return a3._wood;
    const B = a3.rest.filter((o) => o.type === 'building'), o = B.find((b) => b.detailing.blocks.some((k) => k.numberOfFloors === 6)) || B[B.length - 1];
    const bl = o.detailing.blocks, iA = bl.findIndex((k) => k.numberOfFloors === 6), iB = iA === 0 ? 1 : 0;
    const segs = bl.map((k) => k.centerline);
    const dist = (x, y, cl) => { let d = 1e9; for (let i = 1; i < cl.length; i++) { const a = cl[i - 1], b = cl[i], vx = b.x - a.x, vy = b.y - a.y, t = cl01(((x - a.x) * vx + (y - a.y) * vy) / (vx * vx + vy * vy)); d = Math.min(d, Math.hypot(a.x + vx * t - x, a.y + vy * t - y)); } return d; };
    const cl01 = (v) => Math.max(0, Math.min(1, v));
    const md = o.detailing.meshDatas.map((m) => { const p = m.mesh.positions; let x = 0, y = 0, zt = -1e9; for (let i = 0; i < p.length; i += 3) { x += p[i]; y += p[i + 1]; zt = Math.max(zt, p[i + 2]); } const n = p.length / 3; x /= n; y /= n; const k = segs.map((cl) => dist(x, y, cl)); return { m, b: k.indexOf(Math.min(...k)), zt, x, y }; });
    const top = (b) => Math.max(...md.filter((q) => q.b === b && q.m.properties.type === 'block-volume').map((q) => q.zt));
    const tA = top(iA), tB = top(iB), gfa = (b) => { const q = md.filter((r) => r.b === b && r.m.properties.type === 'GFA'); return q.length ? q[0].m.properties.grossFloorArea : 0; };
    const fA = Math.max(...md.filter((q) => q.b === iA).map((q) => q.m.properties.floorIndex)), fB = Math.max(...md.filter((q) => q.b === iB).map((q) => q.m.properties.floorIndex));
    const cen = (b) => { const q = md.filter((r) => r.b === b && r.m.properties.type === 'block-volume'); let x = 0, y = 0; q.forEach((r) => { x += r.x; y += r.y; }); return [x / q.length + o.transformation.position.x, y / q.length + o.transformation.position.y]; };
    const shift = (m, z0, d) => { const p = m.mesh.positions.slice(); for (let i = 2; i < p.length; i += 3) if (p[i] > z0) p[i] += d; return { ...m, mesh: { ...m.mesh, positions: p } }; };
    const vol = (t) => t === 'block-volume' || t === 'staircase';
    // full: Wohnungsansicht (Auswerten) – jedes Geschoss bis unter das Dach bleibt gefüllt, ein aufgestocktes Geschoss
    // übernimmt die Wohnungen des bisher obersten. Ohne full (Holzmodell) fällt die Teilung unter dem Dach weg.
    const mod = (dA, dB, full = false) => {
      const out = [];
      md.forEach((q) => {
        const t = q.m.properties.type, fi = q.m.properties.floorIndex;
        const d = q.b === iA ? dA : q.b === iB ? dB : 0, ft = q.b === iA ? fA : fB, tt = q.b === iA ? tA : tB;
        if (!d) out.push(q.m);
        else if (vol(t)) out.push(shift(q.m, tt - 0.5, d));
        // Wohnungsteilung und Flächen des geänderten obersten Geschosses ausblenden (Nutzer 07.12.): sonst stünden ihre
        // Linien auf dem Dach bzw. über dem Dach; die Geschosse darunter bleiben im Volumen verborgen
        // Beim Absenken zählt die Höhe statt der Geschossnummer: alles, was bis an das neue Dach reicht, fällt weg (auch während des Ziehens)
        else if (full) {
          const nf = Math.round(d / 3);
          if (fi <= ft + Math.min(0, nf)) out.push(q.m);
          if (fi === ft) for (let k = 1; k <= nf; k++) out.push(shift(q.m, -1e9, 3 * k));
        }
        else if (d > 0 ? fi < ft : q.zt < tt + d - 0.4) out.push(q.m);
      });
      // Linien (Geschossdecken, Umriss, Trennwände der Blöcke und Wohnungen, Schacht) mit den Geschossen mitführen; sonst stünden
      // die alten Wohnungsgrenzen und der Dachrand über einem abgesenkten Block bzw. im aufgestockten Geschoss
      const lines = (o.detailing.lineDatas || []).map((l) => {
        const b = l.properties.blockIndex, d = b === iA ? dA : b === iB ? dB : 0; if (!d) return l;
        const tt = b === iA ? tA : tB, top = tt + d, nf = Math.round(d / 3), t = l.properties.type, pl = [];
        const zs = (q) => { let lo = 1e9, hi = -1e9; for (let i = 2; i < q.length; i += 3) { lo = Math.min(lo, q[i]); hi = Math.max(hi, q[i]); } return [lo, hi]; };
        const up = (q, z0, dd) => q.map((v, i) => (i % 3 === 2 && v > z0 ? v + dd : v));
        l.polylines.forEach((q) => {
          const [lo, hi] = zs(q);
          if (t === 'block-outline' || t === 'block-separating-wall' || t === 'shaft-wall') pl.push(up(q, tt - 0.5, d));
          else if (t === 'floor-slab') { if (lo < top - 0.1) pl.push(q); if (full && Math.abs(lo - (tt - 3)) < 0.2) for (let k = 0; k < nf; k++) pl.push(up(q, -1e9, 3 * (k + 1))); }
          else if (t === 'unit-separating-wall') {
            if (full) { if (hi <= top + 0.1) pl.push(q); if (hi > tt - 0.1) for (let k = 1; k <= nf; k++) pl.push(up(q, -1e9, 3 * k)); }
            else if (hi < Math.min(tt, top) - 0.1) pl.push(q);
          } else pl.push(q);
        });
        return { ...l, polylines: pl };
      });
      return { ...o, detailing: { ...o.detailing, meshDatas: out, lineDatas: lines, blocks: bl.map((k, i) => (i === iA ? { ...k, numberOfFloors: k.numberOfFloors + Math.round(dA / 3) } : i === iB ? { ...k, numberOfFloors: k.numberOfFloors + Math.round(dB / 3) } : k)) } };
    };
    // Abstandsflächen 0,4 H (mindestens 3 m) vor jeder Außenwand, aus den Blockachsen der App-Gebäude
    const sb = (dA, dB) => {
      const pts = [], out = [];
      B.forEach((b) => b.detailing.blocks.forEach((k) => k.centerline.forEach((v) => pts.push([v.x + b.transformation.position.x, v.y + b.transformation.position.y]))));
      const joint = (x, y) => pts.filter((q) => Math.hypot(q[0] - x, q[1] - y) < 0.6).length > 1;
      B.forEach((b) => b.detailing.blocks.forEach((k, j) => {
        const T = b.transformation.position, w = (b.footprint.width || 13) / 2;
        const H = k.firstFloorHeight + k.floorHeight * (k.numberOfFloors - 1) + (b === o ? (j === iA ? dA : j === iB ? dB : 0) : 0), d = Math.max(3, 0.4 * H);
        const c = k.centerline.map((v) => [v.x + T.x, v.y + T.y]);
        const rect = (a, e, nx, ny) => out.push({ polygon: [a, e, [e[0] + nx * d, e[1] + ny * d], [a[0] + nx * d, a[1] + ny * d]].map(([x, y]) => ({ x, y })), ok: true });
        for (let i = 1; i < c.length; i++) {
          const p = c[i - 1], q = c[i], L = Math.hypot(q[0] - p[0], q[1] - p[1]), ux = (q[0] - p[0]) / L, uy = (q[1] - p[1]) / L, nx = -uy, ny = ux;
          const P = (s, f) => [p[0] + nx * w * s + ux * f, p[1] + ny * w * s + uy * f];
          rect(P(1, 0), P(1, L), nx, ny); rect(P(-1, L), P(-1, 0), -nx, -ny);
          if (i === 1 && !joint(p[0], p[1])) rect(P(-1, 0), P(1, 0), -ux, -uy);
          if (i === c.length - 1 && !joint(q[0], q[1])) rect(P(1, L), P(-1, L), ux, uy);
        }
      }));
      return out;
    };
    return (a3._wood = { mod, sb, tA, tB, gA: gfa(iA), gB: gfa(iB), cA: cen(iA), cB: cen(iB), o });
  };
  const woodShow = (a3, dA, dB) => { const w = WOOD(a3), k = 'wood' + dA + '|' + dB; a3.show(k, () => [a3.zone, ...a3.rest.map((x) => (x === w.o ? w.mod(dA, dB) : x))]); return w; };
  // Hintergrund, solange die 3D-Szene lädt oder einem anderen Schritt gehört
  const back3 = (ctx, me) => { if (me.has) ctx.drawImage(me.snap, 0, 0, W, H); else { ctx.fillStyle = TB('#eef2ef'); ctx.fillRect(0, 0, W, H); } };

  const side = (el, html) => { const c = el.closest('.proc__step'), k = c && c.querySelector('.proc__ctl'); if (k) { k.innerHTML = html; return k; } const d = document.createElement('div'); d.innerHTML = html; return d; }; // außerhalb der Startseite (Unterseiten): unsichtbares Bedienfeld
  const CUR = '<i class="ps-cur"><svg viewBox="0 0 20 20" aria-hidden="true"><path d="M4 2l11 9.2-5 .6 2.9 5.6-2.1 1-2.8-5.7L4 16.5z" fill="#1b2222" stroke="#fff" stroke-width="1.2" stroke-linejoin="round"/></svg></i>';
  const cur = (e, a, x, y, down) => show(e, a, `translate(${x.toFixed(1)}px,${y.toFixed(1)}px) scale(${down ? 0.86 : 1})`);
  // Punkt auf einem Linienzug: ks = [[p, x, y], …]
  const along = (ks, p) => { if (p <= ks[0][0]) return [ks[0][1], ks[0][2]]; for (let i = 1; i < ks.length; i++) if (p <= ks[i][0]) { const t = eio(seg(p, ks[i - 1][0], ks[i][0])); return [lerp(ks[i - 1][1], ks[i][1], t), lerp(ks[i - 1][2], ks[i][2], t)]; } const l = ks[ks.length - 1]; return [l[1], l[2]]; };
  // Maßstab der Szene (Breite/1120); Schrift auf der Zeichenfläche folgt damit der Type Scale der Website (wie --ps-* in site.css)
  let SC = 1;
  const FS = (px) => (px / Math.max(SC, 0.72)).toFixed(2) + 'px';
  const VQ = (el) => '?v=' + (el.dataset.v || '1');
  // Darkmode wie in der App: dunkle Kartenbilder (tools/karte-dunkel.py) und dunkle Flächen; Bilder je Fassung einmal geladen
  const DK = () => document.documentElement.dataset.theme === 'dark';
  const DN = () => (DK() ? '-dunkel' : '');
  const PIC = {};
  // Bilder erst dekodieren (abseits des Hauptthreads), dann zeichnen: drawImage dekodiert sonst im Bild
  const pic = (url, ask) => { const c = PIC[url]; if (c) return c.ok ? c.i : null; const i = new Image(); i.decoding = 'async'; PIC[url] = { i, ok: false }; i.onload = () => { const ok = () => { PIC[url].ok = true; ask(); }; i.decode ? i.decode().then(ok, ok) : ok(); }; i.src = url; return null; };
  const TB = (l, d = '#15191a') => (DK() ? d : l);
  // Karten doppelt aufgelöst, sobald die Zeichenfläche mehr als ~1900 Gerätepixel breit ist (große Bildschirme, 4K)
  const HI = (el) => ((el.clientWidth || 0) * Math.min(2, window.devicePixelRatio || 1) > 1900 ? '-2x' : '');
  let MAP2D = null; const map2d = (el) => MAP2D || (MAP2D = fetch(G3.base + 'map2d.json' + VQ(el)).then((r) => r.json()));
  let CANDS = null; const cands = (el) => CANDS || (CANDS = fetch(G3.base + 'cands.json' + VQ(el)).then((r) => r.json()).catch(() => null));

  /* ---------- 1 · Grundstück: Adresse → Flurstücke auf der Karte (2D, wie in der App) → Umgebung in 3D ---------- */
  function scene1(ui, ask, el, me) {
    const PAR = [['849/a', 260], ['849', 180], ['848/a', 3120]], LC = ['#2f6fd0', '#8a94a0', '#d9a441', '#2f8f83', '#6fa3c4'];
    const sp = side(el, `<p class="u-label">${T.s1.parc} · <span>${T.s1.src}</span></p>
      <ul class="sp-list">${PAR.map(([n, a]) => `<li><i></i>${T.s1.fl} ${n}<b>${nf(a)} m²</b></li>`).join('')}</ul>
      <div class="sp-total"><b>0</b><span>${T.s1.tot}</span></div>
      <p class="u-label sp-lh">${T.s1.lay}</p>
      <ul class="sp-layers">${T.layers.map(([a, b], i) => `<li><i style="--c:${LC[i]}"></i><span><b>${a}</b><em>${b}</em></span></li>`).join('')}</ul>`);
    const sl = [...sp.querySelectorAll('.sp-list li')], st = sp.querySelector('.sp-total b'), lh = sp.querySelector('.sp-lh'), ll = [...sp.querySelectorAll('.sp-layers li')];
    const start = h(`<div class="ps-start"><p class="ps-start__top">${MARK}<span>${T.newp}</span></p><h4>${T.where}</h4><p class="ps-start__p">${T.hint}</p>
      <div class="ps-in">${LUPE}<span class="ps-in__t"></span><i class="ps-caret"></i><b class="ps-btn">→ ${T.next}</b></div>
      <ul class="ps-dd">${T.sug.map(([a, b]) => `<li><b>${a}</b><span>${b}</span></li>`).join('')}</ul></div>`);
    const field = h(`<div class="ps-chip ps-maptop">${LUPE}<span>${T.sug[0][0]}</span><em>${T.s1.pick}</em></div>`);
    const bar = h(`<div class="ps-bar"><b class="ps-bar__n">0 ${T.parcels}</b><span class="ps-bar__a">0 m²</span><span class="ps-bar__ad">${T.sug[0][0]}, ${T.sug[0][1]}</span><em class="ps-btn">${T.create} →</em></div>`);
    const load = h(`<div class="ps-chip ps-load"><i>${MARK}</i><b>${T.env}</b><span>${T.envp}</span></div>`);
    const card = h(`<div class="ps-card ps-plot"><b>${T.plot}</b><p><span>${T.area}</span><strong>${nf(3566)} m²</strong></p><em>${T.open}</em></div>`);
    const cu = h(CUR);
    ui.append(start, field, bar, load, card, cu);
    const tx = start.querySelector('.ps-in__t'), dd = start.querySelector('.ps-dd'), btn = start.querySelector('.ps-btn'), inp = start.querySelector('.ps-in'), spin = load.querySelector('i');
    const bn = bar.querySelector('.ps-bar__n'), ba = bar.querySelector('.ps-bar__a'), bb = bar.querySelector('.ps-btn');
    const AR = [0, 260, 440, 3560], CL = [0.37, 0.43, 0.49];
    let map = null, img = null, asked = false, cen = [[-20, 20], [-10, 30], [0, 0]];
    const get = () => {
      if (asked) return; asked = true;
      map2d(el).then((d) => {
        map = d;
        d.p.forEach((q) => { if (q.s >= 0 && q.s < 3) { const r = q.r[0]; let a = 0, x = 0, y = 0; r.forEach((v, i) => { const n = r[(i + 1) % r.length], c = v[0] * n[1] - n[0] * v[1]; a += c; x += (v[0] + n[0]) * c; y += (v[1] + n[1]) * c; }); cen[q.s] = [x / (3 * a), y / (3 * a)]; } });
        ask();
      }).catch(() => {});
    };
    const ring = (ctx, r, X, Y) => { r.forEach((v, i) => (i ? ctx.lineTo(X(v[0]), Y(v[1])) : ctx.moveTo(X(v[0]), Y(v[1])))); ctx.closePath(); };
    // Zoom-out am Schluss: von der Flurstückskarte bis in den Maßstab der Standortkarte (site-base.webp, Grundstück bei SB_X/SB_Y, SB_S Bildpunkte je Meter)
    const SB_S = 0.234, SB_X = 516, SB_Y = 336;
    let base = null;
    const getBase = () => { base = pic(G3.base + 'site-base' + HI(el) + DN() + '.webp' + VQ(el), ask); };
    return (ctx, p) => {
      get(); img = pic(G3.base + 'canvas0' + DN() + '.webp' + VQ(el), ask); if (p > 0.4) getBase();
      // 3D-Szene für den Baukörper schon laden; sie liegt unsichtbar unter der Zeichenfläche
      if (p > 0.3) G3.take(me);
      // Startseite
      const out = eio(seg(p, 0.19, 0.23)), ty = seg(p, 0.03, 0.14);
      show(start, 1 - out, `translateY(${-14 * out}px)`);
      text(tx, T.addr.slice(0, Math.round(ty * T.addr.length)));
      inp.classList.toggle('on', p > 0.02); btn.classList.toggle('hot', ty >= 1); btn.classList.toggle('press', p > 0.172 && p < 0.195);
      const d = eo(seg(p, 0.06, 0.1)) * (1 - seg(p, 0.15, 0.172));
      show(dd, d, `translateY(${(1 - d) * -8}px)`); dd.firstChild.classList.toggle('hl', p > 0.12);
      const n = CL.filter((v) => p >= v).length;
      const pc = { x: -3, y: 1 };
      const S0 = lerp(2.3, 4.2, eio(seg(p, 0.2, 0.34))), z = eio(seg(p, 0.6, 1)), S = S0 * Math.pow(SB_S / S0, z);
      // Lage des Grundstücksmittelpunkts auf dem Bild wandert von der Mitte an seinen Platz in der Standortkarte
      const Px = lerp(W / 2 - pc.x * S0, SB_X, z), Py = lerp(H / 2 + pc.y * S0, SB_Y, z);
      const X = (x) => Px + x * S, Y = (y) => Py - y * S;
      const sa = base ? cl((1.7 - S) / 1.2) : 0;
      ctx.fillStyle = TB('#eef1ee'); ctx.fillRect(0, 0, W, H);
      if (sa > 0) { ctx.save(); ctx.globalAlpha = sa; ctx.drawImage(base, X(-SB_X / SB_S), Y(SB_Y / SB_S), W * S / SB_S, H * S / SB_S); ctx.restore(); }
      if (sa < 1) {
        ctx.save(); ctx.globalAlpha = 1 - sa;
        if (img) ctx.drawImage(img, X(-250), Y(250), 500 * S, 500 * S);
        if (map) {
          ctx.beginPath(); map.b.forEach((r) => ring(ctx, r, X, Y)); ctx.fillStyle = DK() ? 'rgba(46,53,55,.85)' : 'rgba(255,255,255,.82)'; ctx.fill(); ctx.strokeStyle = DK() ? 'rgba(150,165,160,.45)' : 'rgba(70,90,84,.5)'; ctx.lineWidth = 0.8; ctx.stroke();
          ctx.beginPath(); map.p.forEach((q) => q.r.forEach((r) => ring(ctx, r, X, Y))); ctx.strokeStyle = 'rgba(47,90,140,.42)'; ctx.lineWidth = 0.9; ctx.stroke();
        }
        ctx.restore();
      }
      if (map) {
        map.p.forEach((q) => {
          if (q.s < 0 || q.s > 2) return;
          const on = seg(p, CL[q.s], CL[q.s] + 0.02), hov = seg(p, CL[q.s] - 0.035, CL[q.s] - 0.01) * (1 - on);
          if (on + hov <= 0) return;
          ctx.beginPath(); q.r.forEach((r) => ring(ctx, r, X, Y));
          ctx.fillStyle = `rgba(47,111,208,${(0.3 * on + 0.13 * hov) * (1 - sa) + 0.62 * on * sa})`; ctx.fill(); ctx.strokeStyle = `rgba(31,74,140,${on + 0.6 * hov})`; ctx.lineWidth = lerp(1 + on, 1.4, sa); ctx.lineJoin = 'round'; ctx.stroke(); // bleibt blau bis in die Standortkarte
        });
      }
      if (out < 1) { ctx.fillStyle = DK() ? `rgba(18,21,22,${1 - out})` : `rgba(244,246,245,${1 - out})`; ctx.fillRect(0, 0, W, H); const g = ctx.createLinearGradient(0, H * 0.55, 0, H); g.addColorStop(0, 'rgba(191,213,227,0)'); g.addColorStop(1, `rgba(176,201,235,${0.55 * (1 - out)})`); ctx.fillStyle = g; ctx.fillRect(0, 0, W, H); }
      const m = seg(p, 0.23, 0.27) * (1 - seg(p, 0.57, 0.6));
      show(field, m, `translate(-50%,${(1 - m) * -10}px)`); show(bar, m, `translate(-50%,${(1 - m) * 14}px)`);
      text(bn, `${n} ${T.parcels}`); text(ba, `${nf(AR[n])} m²`); bb.classList.toggle('press', p > 0.545 && p < 0.575);
      // Zeiger: drei Flurstücke, dann der Knopf
      const pt = (k) => [X(cen[k][0]) - 2, Y(cen[k][1]) - 2], bx = bar.offsetLeft + bar.offsetWidth / 2 - 62, by = bar.offsetTop + 14;
      const a = pt(0), b = pt(1), c = pt(2), xy = along([[0.3, 700, 470], [CL[0] - 0.012, a[0], a[1]], [CL[0] + 0.012, a[0], a[1]], [CL[1] - 0.012, b[0], b[1]], [CL[1] + 0.012, b[0], b[1]], [CL[2] - 0.012, c[0], c[1]], [CL[2] + 0.015, c[0], c[1]], [0.54, bx, by]], p);
      cur(cu, seg(p, 0.3, 0.325) * (1 - seg(p, 0.58, 0.6)), xy[0], xy[1], CL.some((v) => Math.abs(p - v - 0.004) < 0.008) || (p > 0.545 && p < 0.575));
      // Umgebung und Geodaten laden, während die Karte herauszoomt
      const l = seg(p, 0.585, 0.61) * (1 - seg(p, 0.9, 0.97));
      show(load, l, `translate(-50%,${(1 - l) * 10}px)`); spin.style.transform = `rotate(${p * 2600}deg)`;
      show(card, 0);
      // Bedienfeld links
      sl.forEach((li, j) => li.classList.toggle('in', j < n)); text(st, nf(AR[n]));
      lh.classList.toggle('in', p > 0.64); ll.forEach((li, j) => li.classList.toggle('in', p > 0.66 + j * 0.05));
    };
  }

  /* ---------- 2 · Standort (Karten aus der App): Erreichbarkeit → Wege → ÖPNV-Netz auf derselben Karte → am Schluss alle zusammen als Schichten ---------- */
  function scene2(ui, ask, el) {
    const X = T.s2, PX = 0.455 * W, PY = 0.5 * H, ORD = ['base', 'bplan', 'netz', 'wege', 'reach'];
    const sp = side(el, `<p class="u-label">${X.maps}</p>
      <ul class="sp-modes">${X.modes.map((m) => `<li><span>${m[0]}</span><i></i></li>`).join('')}</ul>
      <ul class="sp-facts"></ul>`);
    const sm = [...sp.querySelectorAll('.sp-modes li')], sf = sp.querySelector('.sp-facts');
    const head = h(`<div class="ps-head ps-head--map"><b></b><span></span></div>`);
    const pills = [0, 1, 2].map(() => h(`<div class="ps-pill"><b></b><span></span></div>`));
    const card = h(`<div class="ps-card ps-tr"><p class="ps-tr__h"><b>${X.card}</b><em>−30 %</em></p>
      ${X.rows.map((r) => `<p class="ps-tr__r"><span>${r[0]}</span><b>${r[1]}</b><i>✓ ${r[2]}</i></p>`).join('')}
      <div class="ps-tr__n"><span>${X.need}</span><p><s>${nf(0.8, 2)}</s><b>${nf(0.8, 2)}</b></p><u><i></i></u></div><small>${X.note}</small></div>`);
    ui.append(head, ...pills, card);
    const hb = head.firstChild, hs = head.lastChild, rows = [...card.querySelectorAll('.ps-tr__r')], nb = card.querySelector('.ps-tr__n b'), ns = card.querySelector('.ps-tr__n s'), nu = card.querySelector('.ps-tr__n u i'), ne = card.querySelector('.ps-tr__h em');
    const IM = {}; let asked = false;
    let PAR = null;
    // Erreichbarkeit und Wege als Vektoren aus der App (tools/standort-svg.mjs): die Grenzen zeichnen sich als Kontur ringsherum,
    // die Wege wachsen gleich schnell vom Grundstück bis zum Ziel, Ziele und Schilder erscheinen, wenn ihr Weg ankommt
    const ov = h(`<div class="ps-ov"></div>`); ui.prepend(ov);
    const OV = {};
    const ctr = (e) => { const b = e.getBBox(), m = e.getCTM(); return new DOMPoint(b.x + b.width / 2, b.y + b.height / 2).matrixTransform(m); };
    const inFill = (path, pt) => path.isPointInFill(pt.matrixTransform(path.getCTM().inverse()));
    const area = (e) => { const b = e.getBBox(); return b.width * b.height; };
    const ends = (e) => { const L = e.getTotalLength(), m = e.getCTM(); return [L, e.getPointAtLength(0).matrixTransform(m), e.getPointAtLength(L).matrixTransform(m)]; };
    const dd = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
    const prep = {
      reach(svg) {
        const fills = [...svg.querySelectorAll('[data-c^="iso-f"]')].sort((a, b) => area(a) - area(b));
        const lines = [...svg.querySelectorAll('path[data-c="iso"]')].sort((a, b) => area(a) - area(b)).map((e) => { const L = e.getTotalLength(); e.style.strokeDasharray = `${L.toFixed(1)} ${(L + 2).toFixed(1)}`; return { e, L }; });
        const items = [...svg.querySelectorAll('[data-c="pins"] > g, text[data-c~="iso-t"]')].map((e) => {
          let k = 2;
          if (e.tagName === 'text') { const m = /(\d+)\s*min/.exec(e.textContent); k = m ? Math.max(0, [5, 10, 15].indexOf(+m[1])) : 2; }
          else { const pt = ctr(e); k = fills.findIndex((f) => inFill(f, pt)); if (k < 0) k = 2; }
          return { e, k };
        });
        return { fills, lines, items };
      },
      wege(svg) {
        const pl = svg.querySelector('[data-c="pin plot"]'), P0 = pl ? ctr(pl) : new DOMPoint(516, 336);
        const rt = [...svg.querySelectorAll('path[data-c^="route"]')].map((e) => { const [L, a, b] = ends(e), rev = dd(b, P0) < dd(a, P0); return { e, L, rev, end: rev ? a : b }; });
        const Lmax = Math.max(1, ...rt.map((r) => r.L));
        const near = (pt) => { let best = null, bd = 1e9; rt.forEach((r) => { const d = dd(r.end, pt); if (d < bd) { bd = d; best = r; } }); return best; };
        const items = [...svg.querySelectorAll('[data-c="pins"] > g, path[data-c^="air"], [data-c="routes"] > text')].map((e) => {
          let pt; if (e.tagName === 'path') { const [, a, b] = ends(e); pt = dd(a, P0) > dd(b, P0) ? a : b; } else pt = ctr(e);
          return { e, r: near(pt) };
        });
        return { rt, Lmax, items };
      },
    };
    const getOv = () => ['reach', 'wege'].forEach((n) => fetch(G3.base + 'std/' + n + '.svg' + VQ(el)).then((r) => r.text()).then((t) => {
      const d = document.createElement('div'); d.className = 'ps-ov__l'; d.style.opacity = '0'; d.innerHTML = t; ov.append(d);
      requestAnimationFrame(() => { try { OV[n] = { ...prep[n](d.querySelector('svg')), box: d }; } catch (e) { console.warn(e); }
        // das Grundstück bleibt die blaue Fläche, die Nadel der App fällt weg
        d.querySelectorAll('[data-c="pin plot"]').forEach((e) => (e.style.display = 'none')); ask(); });
    }).catch(() => {}));
    const op = (e, v) => { const s = cl(v).toFixed(3); if (e._o !== s) { e._o = s; e.style.opacity = s; } };
    // Erreichbarkeit, tr 0–3: je Stufe erst die Kontur ringsherum, dann Fläche, Beschriftung und Ziele
    const drawReach = (R, tr) => {
      R.lines.forEach(({ e, L }, k) => { const s = eio(cl((tr - k) / 0.75)), v = (L * (1 - s)).toFixed(1); if (e._d !== v) { e._d = v; e.style.strokeDashoffset = v; } op(e, s > 0 ? 1 : 0); });
      R.fills.forEach((e, k) => op(e, (tr - k - 0.5) / 0.45));
      R.items.forEach(({ e, k }) => op(e, (tr - k - 0.6) / 0.3));
    };
    // Wege: alle Linien wachsen gleich schnell vom Grundstück weg; Ziel, Schild und Luftlinie erscheinen bei Ankunft
    const drawWege = (G, u) => {
      const D = u * G.Lmax;
      G.rt.forEach((r) => { const d = Math.min(r.L, D), k = d.toFixed(1); if (r.e._d === k) return; r.e._d = k;
        r.e.style.strokeDasharray = r.rev ? `0 ${(r.L - d).toFixed(1)} ${k} 1` : `${k} ${(r.L + 1).toFixed(1)}`; });
      G.items.forEach(({ e, r }) => op(e, r ? (D - r.L * 0.96) / (G.Lmax * 0.04) : u));
    };
    const load = () => { ORD.forEach((n) => { IM[n] = pic(G3.base + 'site-' + n + HI(el) + DN() + '.webp' + VQ(el), ask); }); if (asked) return; asked = true;
      getOv(); map2d(el).then((d) => { PAR = d.p.filter((q) => q.s >= 0 && q.s < 3); ask(); }).catch(() => {}); };
    // Grundstück bleibt blau markiert (Flurstücke aus Schritt 1, im Maßstab der Standortkarte)
    const parcels = (ctx, ox = 0, oy = 0) => { if (!PAR) return; ctx.beginPath(); PAR.forEach((q) => q.r.forEach((r) => r.forEach((v, i) => { const x = 516 + v[0] * 0.234 + ox, y = 336 - v[1] * 0.234 + oy; i ? ctx.lineTo(x, y) : ctx.moveTo(x, y); }) || ctx.closePath()));
      ctx.fillStyle = 'rgba(47,111,208,.62)'; ctx.fill(); ctx.strokeStyle = '#1f4a8c'; ctx.lineWidth = 1.4; ctx.lineJoin = 'round'; ctx.stroke(); };
    // Punkte auf der Karte (Bildpunkte der Zeichenfläche) und wohin das Schild zeigt
    const STOP = [530, 337];
    const T0 = [0.3, 0.52, 0.72];
    let mode = -2;
    const dot = (ctx, x, y, a, c = '#1d5e56') => { if (a <= 0) return; ctx.globalAlpha = a; ctx.beginPath(); ctx.arc(x, y, 6.5, 0, 7); ctx.fillStyle = '#fff'; ctx.fill(); ctx.beginPath(); ctx.arc(x, y, 4, 0, 7); ctx.fillStyle = c; ctx.fill(); ctx.globalAlpha = 1; };
    const pulse = (ctx, x, y, t) => { if (t <= 0 || t >= 1) return; ctx.beginPath(); ctx.arc(x, y, 6 + 26 * eo(t), 0, 7); ctx.strokeStyle = `rgba(29,94,86,${0.7 * (1 - t)})`; ctx.lineWidth = 2; ctx.stroke(); };
    // Bis FA laufen die drei Karten nacheinander (alte Zeitachse 0,295–1), danach fächern alle fünf Ebenen auf (mit den B-Plänen aus der App, tools/standort-bplan.py).
    const FA = 0.76;
    return (ctx, p0) => {
      load();
      ctx.fillStyle = TB('#f3f5f4'); ctx.fillRect(0, 0, W, H);
      const p = p0 < FA ? 0.295 + (p0 / FA) * 0.705 : 1, fp = seg(p0, FA, 1);
      // Fächer: 0 = flach als ganze Karte, 1 = fünf Ebenen übereinander, die sich drehen
      const f = eio(seg(fp, 0.02, 0.3)), th = lerp(-0.62, 0.5, seg(fp, 0.02, 1)) * f;
      const sc = lerp(1, 0.52, f), sq = lerp(1, 0.5, f), gap = 80 * f, co = Math.cos(th), si = Math.sin(th), cxs = W / 2 + 30 * f;
      const cyOf = (i) => H / 2 + ((ORD.length - 1) / 2 - i) * gap + 10 * f;
      const edgeP = (i) => { const lx = W * 0.2, ly = H / 2 - 64; return [cxs + (lx * co - ly * si) * sc, cyOf(i) + (lx * si + ly * co) * sc * sq]; };
      const colP = (i) => { const lx = PX - W / 2, ly = PY - H / 2; return [cxs + (lx * co - ly * si) * sc, cyOf(i) + (lx * si + ly * co) * sc * sq]; };
      if (f > 0.002) {
        if (OV.reach) op(OV.reach.box, 0); if (OV.wege) op(OV.wege.box, 0);
        ORD.forEach((n, i) => {
          const im = IM[n] || IM.base; if (!im) return;
          const a = i ? cl(f * 1.6) : 1; if (a <= 0) return;
          ctx.save(); ctx.translate(cxs, cyOf(i)); ctx.scale(1, sq); ctx.rotate(th); ctx.scale(sc, sc);
          ctx.globalAlpha = a * 0.16 * f; ctx.fillStyle = '#16302a'; ctx.fillRect(-W / 2 + 10, -H / 2 + 26, W, H);
          ctx.globalAlpha = a * (i ? 0.95 : 1); ctx.drawImage(im, -W / 2, -H / 2, W, H); parcels(ctx, -W / 2, -H / 2);
          ctx.globalAlpha = a * f; ctx.strokeStyle = TB('#1b2222', '#8d9a97'); ctx.lineWidth = 2.2; ctx.strokeRect(-W / 2, -H / 2, W, H);
          ctx.restore();
          if (i < ORD.length - 1) { const q0 = colP(i), q1 = colP(i + 1); ctx.globalAlpha = f; ctx.beginPath(); ctx.moveTo(q0[0], q0[1]); ctx.lineTo(q1[0], q1[1]); ctx.strokeStyle = '#2f6fd0'; ctx.lineWidth = 2.4; ctx.stroke(); ctx.globalAlpha = 1; }
        });
        ORD.forEach((n, i) => {
          const q = colP(i); dot(ctx, q[0], q[1], f, '#2f6fd0');
          const la = f * seg(fp, 0.2 + i * 0.05, 0.32 + i * 0.05); if (la <= 0) return;
          // Schild am sichtbaren Vorderrand der eigenen Ebene (am Grundstückspunkt läge es über der Ebene darüber)
          const t = X.names[i]; ctx.font = `600 ${FS(13)} ${FONT}`; const lp = edgeP(i), w = ctx.measureText(t).width + 20, x = lp[0] - w / 2, y = lp[1] - 12;
          ctx.globalAlpha = la; ctx.fillStyle = TB('#fff', '#22282a'); ctx.beginPath(); ctx.roundRect(x, y, w, 24, 7); ctx.fill(); ctx.strokeStyle = TB('#dfe5e2', '#3a4244'); ctx.lineWidth = 1; ctx.stroke();
          ctx.fillStyle = TB('#1b2222', '#e6ecea'); ctx.textBaseline = 'middle'; ctx.fillText(t, x + 10, y + 12.5); ctx.globalAlpha = 1;
        });
      } else if (IM.base) {
        const draw = (im) => ctx.drawImage(im, 0, 0, W, H);
        draw(IM.base);
        // Erreichbarkeit: der Kreis wächst in drei Stufen (5, 10, 15 Minuten)
        // Erreichbarkeit zeichnet die echten Grenzen (5, 10, 15 Minuten), Wege laufen als Linien vom Grundstück zu den Zielen, das ÖPNV-Netz blendet über
        const rfade = 1 - seg(p, T0[1], T0[1] + 0.03), uw = seg(p, T0[1] + 0.01, T0[1] + 0.13), w2 = eio(seg(p, T0[2], T0[2] + 0.05));
        if (w2 > 0 && IM.netz) { ctx.globalAlpha = w2; draw(IM.netz); ctx.globalAlpha = 1; }
        parcels(ctx);
        if (OV.reach) { drawReach(OV.reach, 3 * cl((p - 0.3) / 0.2)); op(OV.reach.box, rfade); }
        if (OV.wege) { drawWege(OV.wege, uw); op(OV.wege.box, (uw > 0 ? 1 : 0) * (1 - w2)); }
        // Ziele und Schilder für Erreichbarkeit und Wege kommen aus den App-Vektoren
        if (p >= T0[2]) {
          const sa = seg(p, 0.785, 0.8), ra = eio(seg(p, 0.8, 0.85));
          if (ra > 0) { ctx.save(); ctx.setLineDash([6, 5]); ctx.beginPath(); ctx.arc(STOP[0], STOP[1], 98, -Math.PI / 2, -Math.PI / 2 + 6.2832 * ra); ctx.strokeStyle = '#1d5e56'; ctx.lineWidth = 1.8; ctx.stroke(); ctx.restore();
            ctx.globalAlpha = seg(ra, 0.7, 1); ctx.font = `600 ${FS(12)} ${FONT}`; ctx.fillStyle = '#1d5e56'; ctx.textBaseline = 'middle'; ctx.fillText(X.r300, STOP[0] + 62, STOP[1] + 88); ctx.globalAlpha = 1; }
          if (sa > 0) { ctx.globalAlpha = sa; ctx.beginPath(); ctx.moveTo(PX, PY); ctx.lineTo(STOP[0], STOP[1]); ctx.strokeStyle = '#c4320a'; ctx.lineWidth = 3; ctx.stroke(); ctx.globalAlpha = 1; }
          dot(ctx, STOP[0], STOP[1], sa, '#c4320a'); pulse(ctx, STOP[0], STOP[1], seg(p, 0.785, 0.84));
        }
      }
      // Schilder
      const k = p0 >= FA ? -1 : p < T0[1] ? 0 : p < T0[2] ? 1 : 2;
      if (k !== mode) {
        mode = k; const t = k < 0 ? X.lay : X.modes[k]; text(hb, t[0]); text(hs, t[1]);
        sm.forEach((li, j) => li.classList.toggle('on', k < 0 || j === k));
        const F = k < 0 ? [] : k === 0 ? X.reach : k === 1 ? X.wege : [[X.rows[0][0], X.rows[0][1]], [X.rows[1][0], X.rows[1][1]], [X.need, `${nf(0.8, 2)} → ${nf(0.56, 2)}`]];
        sf.innerHTML = F.map(([a, b]) => `<li><span>${a}</span><b>${b}</b></li>`).join('');
        const L = k === 0 ? X.reach : k === 1 ? X.wege : k === 2 ? [X.stop] : [];
        pills.forEach((e, i) => { if (L[i]) { text(e.firstChild, L[i][0]); text(e.lastChild, L[i][1]); } });
      }
      [...sf.children].forEach((li, j) => li.classList.toggle('in', k === 0 ? p > 0.35 + j * 0.065 : k === 1 ? p > 0.59 + j * 0.038 : p > [0.8, 0.875, 0.92][j]));
      const edges = [T0[1], T0[2]], near = Math.min(...edges.map((e) => Math.abs(p - e)), Math.abs(p0 - FA) * 0.705 / FA);
      show(head, seg(p0, 0.005, 0.04) * cl(near / 0.018));
      pills.forEach((e, i) => {
        let a = 0, q = [0, 0, 0, 0];
        if (k === 2 && i === 0) { q = [STOP[0], STOP[1], -188, 14]; a = seg(p, 0.79, 0.815); }
        if (k < 0) a = 0;
        show(e, a, `translate(${q[0] + q[2]}px,${q[1] + q[3] + (1 - a) * 6}px)`);
      });
      const ca = seg(p, 0.845, 0.875) * (1 - seg(p0, FA, FA + 0.04)); show(card, ca, `translateX(${(1 - eo(ca)) * 24}px)`);
      rows.forEach((r, j) => r.classList.toggle('in', p > 0.875 + j * 0.03));
      const red = eio(seg(p, 0.93, 0.98)); text(nb, nf(lerp(0.8, 0.56, red), 2)); nu.style.transform = `scaleX(${lerp(1, 0.7, red)})`;
      ns.style.opacity = red > 0.02 ? 1 : 0; ne.style.opacity = seg(red, 0.6, 1); card.classList.toggle('done', red >= 1);
    };
  }

  /* ---------- 3 · Baukörper: 128 Varianten im Tempo der App → engere Wahl mit Abstandsflächen → zwei L-Formen, die so stehen bleiben ---------- */
  function scene3(ui, ask, el, me) {
    const X = T.s3, N = 128, FIN = 9071, AREA = 3565.7, G0 = 0.07, G1 = 0.6;
    // engere Wahl: nur Varianten ohne verletzte Abstandsfläche (die L-Form mit Hochpunkt fällt heraus)
    const KEYS = ['u', 'o', 'll'], CLK = [0.68, 0.77, 0.86], INFO = [[10036, 2.81], [12298, 3.45], [FIN, 2.54]], RATE = [[2, 1, 2, 1], [2, 0, 2, 0], [2, 2, 1, 2]];
    const OPTS = X.opts.slice(1), WHY = X.why.slice(1);
    const sp = side(el, `<div class="sp-seg"><span class="on">${X.tabs[0]}</span><span>${X.tabs[1]}</span></div>
      <p class="sp-kv"><span>${X.dens}</span></p><div class="sp-chips">${X.densv.map((d, i) => `<span${i === 1 ? ' class="on"' : ''}>${d}</span>`).join('')}</div>
      <div class="sp-sl"><p><span>${X.gfz}</span><b>${nf(2.5, 1)}</b></p><i style="--v:.42"><em></em></i><small>${X.bgf}</small></div>
      <div class="sp-sl"><p><span>${X.fl}</span><b>V–VII</b></p><i style="--v:.34;--w:.3" class="two"><em></em><em></em></i></div>
      <div class="sp-sl"><p><span>${X.mix}</span><b>${X.mixv}</b></p><u class="sp-mix"><s style="--w:40;--c:var(--apt-2)"></s><s style="--w:40;--c:var(--apt-3)"></s><s style="--w:20;--c:var(--apt-4)"></s></u></div>
      ${X.kv.map(([a, b]) => `<p class="sp-kv"><span>${a}</span><b>${b}</b></p>`).join('')}
      <div class="sp-btn">${MARK}${X.go}</div>
      <p class="sp-count"><b>0</b> ${X.cnt}</p>`);
    const sb = sp.querySelector('.sp-btn'), sc = sp.querySelector('.sp-count b');
    const top = h(`<div class="ps-chip ps-gen"><i>${MARK}</i><span>${X.gen}</span></div>`);
    const kp = h(`<div class="ps-kpi">${X.kp.map((l) => `<p><b>0</b><span>${l}</span></p>`).join('')}</div>`);
    const bot = h(`<div class="ps-chip ps-check"><span></span><em></em></div>`);
    const list = h(`<div class="ps-card ps-short"><p class="ps-short__h"><b>${X.short}</b><span>${X.from}</span></p>${OPTS.map((o, i) => `<div class="ps-opt"><b>${o[0]}<i>${X.chosen}</i></b><span>${X.kp[1]} ${nf(INFO[i][1], 2)} · ${nf(INFO[i][0])} m² ${X.kp[0]}</span><p class="ps-rate">${X.crit.map((c, j) => `<u class="r${RATE[i][j]}">${c}</u>`).join('')}</p><em>${WHY[i]}</em></div>`).join('')}</div>`);
    const tool = h(`<div class="ps-chip ps-tool ps-tool--b"><b>${X.ext}</b><span>${X.extp}</span></div>`);
    const hn = [0, 1].map(() => h(`<div class="ps-hnd"><i></i><b></b></div>`));
    const cu = h(CUR);
    ui.append(top, kp, bot, list, tool, ...hn, cu);
    const kv = [...kp.querySelectorAll('b')], bs = bot.querySelector('span'), be = bot.querySelector('em'), opts = [...list.querySelectorAll('.ps-opt')], spin = top.querySelector('i');
    let CD = null; cands(el).then((d) => { CD = d; ask(); });
    // Höhenwerkzeug am Schluss: hinterer Teil des linken L ein Geschoss niedriger (VI → V), der Teil vorne links ein Geschoss höher (V → VI)
    const GH = 3;
    return (ctx, p) => {
      const P0 = p, E = seg(P0, 0.74, 1);
      p = Math.min(1, P0 / 0.74);
      const e1 = eio(seg(E, 0.2, 0.4)), e2 = eio(seg(E, 0.6, 0.8));
      const dA = -Math.round(e1 * GH * 4) / 4, dB = Math.round(e2 * GH * 4) / 4; // vom Modell der App (hinten VI, vorne links V) zu hinten V, vorne links VI
      let hp = null, wd = null;
      // schneller Durchlauf: die 128 Varianten laufen in gut einem Viertel der Szene, die übrigen Zeiten bleiben wie gestaltet
      p = p <= G0 ? p : p <= 0.34 ? G0 + (p - G0) * ((G1 - G0) / (0.34 - G0)) : G1 + (p - 0.34) * ((1 - G1) / 0.66);
      const g = seg(p, G0, G1), n = Math.min(N, Math.round(N * g)), run = p > G0 && p < G1, sel = CLK.filter((v) => p >= v).length - 1, built = p >= 0.945;
      const a3 = G3.take(me);
      let bgf = FIN, bad = 0;
      if (a3) {
        a3.fac(null);
        const C = cams(a3), GN = a3.data.gen || [], fi = Math.max(0, GN.findIndex((q) => q.c && q.c.final)), fin = GN[fi], fc = fin && fin.c ? (me._fc || (me._fc = { ...fin.c, final: false })) : null;
        a3.par(-1);
        // die gewählte Variante (zwei L-Formen, höherer Teil links) bleibt am Schluss stehen, ohne Wechsel auf ein anderes Modell
        if (built) {
          // das gewählte Modell steht als Holzmodell aus der App; erst danach ändert das Höhenwerkzeug die Geschosse
          a3.cand(null); wd = woodShow(a3, dA, dB);
          if (E > 0.1) a3.sb('wood' + dA + '|' + dB, wd.sb(dA, dB)); else a3.sb(null);
          const z0 = a3.plotZ;
          hp = [a3.at(wd.cA[0], wd.cA[1], z0 + wd.tA + dA), a3.at(wd.cB[0], wd.cB[1], z0 + wd.tB + dB)];
          bgf = FIN + wd.gA * dA / GH + wd.gB * dB / GH;
        }
        else {
          a3.empty();
          if (sel >= 0 && CD) { const k = KEYS[sel]; a3.cand(k, k === 'll' && fc ? fc : CD[k].c); a3.sb(k, CD[k].sb); bgf = INFO[sel][0]; bad = CD[k].bad; }
          else if (run) {
            const q = (Math.floor(n / 3) * 7) % 22; a3.sb(null);
            if (q < 19 && q !== fi && GN[q] && GN[q].c) { a3.cand('g' + q, GN[q].c); bgf = a3.genInfo[q].vol / a3.genInfo[fi].vol * FIN; bad = GN[q].c.violations; }
            else if (CD) { const k = KEYS[(q - 19 + 3) % 3]; a3.cand(k, CD[k].c); bgf = CD[k].bgf; bad = CD[k].bad; }
          } else if (p >= G1 && fc) { a3.cand('ll', fc); a3.sb(null); }
          else { a3.cand(null); a3.sb(null); }
        }
        a3.cam(mixC(mixC(mixC(mixC(C.wide, C.gen, eio(seg(p, 0, 0.09))), C.pick, eio(seg(p, 0.61, 0.68))), C.end, eio(seg(p, 0.925, 1))), { ...C.end, dist: 215, az: 80 }, eio(seg(E, 0, 0.14))));
      } else back3(ctx, me);
      const ra = seg(p, G0, G0 + 0.025) * (1 - seg(p, G1 + 0.01, G1 + 0.035));
      show(top, ra, `translate(-50%,${(1 - ra) * -10}px)`); spin.style.transform = `rotate(${p * 4200}deg)`;
      const ba = seg(p, G0, G0 + 0.025) * (1 - seg(p, 0.93, 0.95));
      show(bot, ba, `translate(-50%,${(1 - ba) * 10}px)`);
      text(bs, sel >= 0 ? `${OPTS[sel][0]} · ${X.sbl}` : `${X.run} ${Math.max(1, n)} ${X.of} ${N}`); text(be, bad ? `✕ ${X.bad}` : `✓ ${X.keep}`); be.classList.toggle('bad', !!bad);
      const ka = seg(p, G0 + 0.01, G0 + 0.04); show(kp, ka, `translateY(${(1 - ka) * -10}px)`);
      const un = Math.round(bgf / 114.13);
      [nf(Math.round(bgf)) + ' m²', nf(bgf / AREA, 2), nf(un), nf(Math.ceil(un * 0.56))].forEach((t, i) => text(kv[i], t));
      const sl = eo(seg(p, 0.615, 0.655)) * (1 - seg(E, 0, 0.08)); show(list, sl, `translateX(${(1 - sl) * 30}px)`);
      const ta = seg(E, 0.08, 0.13) * (1 - seg(E, 0.92, 0.98)); show(tool, ta, `translate(-50%,${(1 - ta) * 10}px)`);
      opts.forEach((o, i) => { o.classList.toggle('on', sel === i); o.classList.toggle('pick', i === 2 && p > 0.915); });
      const rp = (i) => [list.offsetLeft + 150, list.offsetTop + opts[i].offsetTop + 20], r = [0, 1, 2].map(rp);
      const ks = [[0.63, 640, 400]]; r.forEach((q, i) => ks.push([CLK[i] - 0.014, q[0], q[1]], [CLK[i] + 0.016, q[0], q[1]]));
      const xy = along(ks, p);
      if (E > 0 && hp) {
        const ha = [seg(E, 0.12, 0.16) * (1 - seg(E, 0.44, 0.48)), seg(E, 0.5, 0.54) * (1 - seg(E, 0.88, 0.92))];
        const FL = [6 + Math.round(dA / GH), 5 + Math.round(dB / GH)];
        hn.forEach((e, i) => { show(e, ha[i], `translate(${hp[i][0].toFixed(1)}px,${hp[i][1].toFixed(1)}px)`); text(e.lastChild, `${FL[i]} ${X.gs}`); e.classList.toggle('on', i ? E > 0.58 && E < 0.82 : E > 0.18 && E < 0.42); });
        const c2 = along([[0.1, hp[0][0] + 120, hp[0][1] + 90], [0.18, hp[0][0], hp[0][1]]], E), c3 = along([[0.46, hp[0][0], hp[0][1]], [0.58, hp[1][0], hp[1][1]]], E);
        const q = E < 0.42 ? (E < 0.18 ? c2 : hp[0]) : E < 0.58 ? c3 : hp[1];
        cur(cu, seg(E, 0.09, 0.14) * (1 - seg(E, 0.86, 0.92)), q[0], q[1], (E > 0.18 && E < 0.42) || (E > 0.58 && E < 0.82));
      } else {
        hn.forEach((e) => show(e, 0));
        cur(cu, seg(p, 0.63, 0.65) * (1 - seg(p, 0.92, 0.94)), xy[0], xy[1], CLK.some((v) => Math.abs(p - v - 0.003) < 0.008));
      }
      sb.classList.toggle('press', p > 0.045 && p < G0 + 0.005); sb.classList.toggle('busy', run); text(sc, String(p < G0 ? 0 : n));
    };
  }

  /* ---------- 4 · Grundrisse (alle Häuser): Schema → Rettungswege → Wohnungsteilung → Grundrisse → Wand ziehen → DIN-Prüfung → Möbel ziehen ---------- */
  function scene4(ui, ask, el) {
    const X = T.s4, COL = { 1: '#dce8ef', 2: '#bfd5e3', 3: '#9dbcd1', 4: '#7ca4be' }, NS = 'http://www.w3.org/2000/svg';
    const sp = side(el, `<p class="u-label">${X.floor}</p><ul class="sp-rows"></ul><p class="u-label">${X.side}</p><ul class="sp-checks">${X.checks.map((c) => `<li>${c}</li>`).join('')}</ul>`);
    const sr = sp.querySelector('.sp-rows'), sk = [...sp.querySelectorAll('.sp-checks li')];
    const plan = h(`<div class="ps-pl"></div>`);
    const head = h(`<div class="ps-chip ps-floor"><b>${X.floor}</b>${[2, 3, 4].map((n) => `<span><i style="background:${COL[n]}"></i>${n}${T.zi}</span>`).join('')}</div>`);
    const prog = h(`<div class="ps-chip ps-prog"><i>${MARK}</i><span></span><u><s></s></u></div>`);
    const tool = h(`<div class="ps-chip ps-tool"><b></b><span></span></div>`);
    const cEsc = h(`<div class="ps-card ps-c4"><p class="ps-c4__h"><b>${X.esc}</b><em></em></p><p class="ps-c4__s">${X.escp}</p><p class="ps-c4__big"><b>0</b><span>${X.all}</span></p></div>`);
    const cDiv = h(`<div class="ps-card ps-c4"><p class="ps-c4__h"><b>${X.div}</b></p><p class="ps-c4__s">${X.divp}</p><ul><li class="on"><span></span><b></b></li><li class="on"><span></span><b></b></li></ul></div>`);
    const cChk = h(`<div class="ps-card ps-c4 ps-din"><p class="ps-c4__h"><b>${X.chk}</b><em></em></p><ul>${X.oks.map((f) => `<li class="ok"><i></i><span>${f}</span></li>`).join('')}<li class="bad"><i></i><span>${X.find}</span></li></ul></div>`);
    const cu = h(CUR);
    ui.append(plan, head, prog, tool, cEsc, cDiv, cChk, cu);
    const ps = prog.querySelector('span'), pb = prog.querySelector('s'), spin = prog.querySelector('i'), eb = cEsc.querySelector('.ps-c4__big b'), ee = cEsc.querySelector('em'), dl = [...cDiv.querySelectorAll('li')], ce = cChk.querySelector('em');
    let svg = null, M = null, vbs = '', trG = null, hdK = [], E, A, sc, hd, ho, hk, hu, ers, wm, ws, texts = [], rA, rB, tA, tB, hl, gr, gE, gA, wl, zD, zW, tD, tW, tS, bed, side0 = '';
    const S = (tag, at, par) => { const e = document.createElementNS(NS, tag); for (const k in at) e.setAttribute(k, at[k]); par.append(e); return e; };
    const set = (e, k, v) => { v = typeof v === 'number' ? v.toFixed(3) : v; if (e['_' + k] !== v) { e['_' + k] = v; e.setAttribute(k, v); } };
    const o = (e, v) => { if (!e) return; v = cl(v).toFixed(3); if (e._o !== v) { e._o = v; e.style.opacity = v; } };
    const txt = (par, cls) => { const t = S('text', { class: 'lb ' + cls, 'text-anchor': 'middle', 'dominant-baseline': 'middle' }, par); texts.push(t); return t; };
    const rows = (u) => { const c = {}; let a = 0; u.forEach(([t, ar]) => { c[t] = (c[t] || 0) + 1; a += ar; }); const s = Object.keys(c).sort().map((t) => `<li><span>${c[t]} × ${t}${T.zi}</span><i style="background:${COL[t]}"></i></li>`).join('') + `<li><span>${u.length} ${X.units}</span><b>${nf(Math.round(a))} m²</b></li>`; if (s !== side0) { side0 = s; sr.innerHTML = s; } };
    // plan.svg (rund 380 kB) erst laden, wenn der Schritt in die Nähe kommt
    const loadPlan = () => fetch(G3.base + 'plan.svg' + VQ(el)).then((r) => r.text()).then((t) => {
      plan.innerHTML = t; svg = plan.firstElementChild; if (!svg) return;
      M = JSON.parse(svg.dataset.meta); E = M.edit; A = M.apt;
      const q = (s) => svg.querySelector(s), qa = (s) => [...svg.querySelectorAll(s)];
      sc = q('.sc'); hd = q('.hd'); ho = qa('.ho'); hk = qa('.hk'); hu = qa('.hu'); ers = qa('.er'); wm = qa('.wm'); bed = q('.bed');
      ws = qa('.ws').map((e) => ({ e, p: e.dataset.p.split(' ').map((v) => v.split(',').map(Number)) }));
      // Rechen-Animation wie in der App (PlanSheet.svelte, trialLines): Probewände ziehen sich längs und quer durch jede Wohnung,
      // halten kurz und verblassen; fertige Grundrisse legen sich danach Block für Block darüber
      trG = document.createElementNS(NS, 'g'); trG.setAttribute('class', 'trial'); sc.after(trG);
      const tdefs = svg.querySelector('defs') || S('defs', {}, svg);
      hu.forEach((u, ui) => {
        const n = (u.getAttribute('d').match(/-?[\d.]+/g) || []).map(Number), r = []; for (let i = 0; i + 1 < n.length; i += 2) r.push([n[i], n[i + 1]]);
        if (r.length < 3) return;
        const key = 'u' + ui, hash = (i) => { let hh = 2166136261 ^ i; for (let k = 0; k < key.length; k++) hh = Math.imul(hh ^ key.charCodeAt(k), 16777619); return ((hh >>> 0) % 1000) / 1000; };
        let ex = 1, ey = 0, best = 0;
        r.forEach(([ax, ay], i) => { const [bx, by] = r[(i + 1) % r.length], l = Math.hypot(bx - ax, by - ay); if (l > best) { best = l; ex = (bx - ax) / l; ey = (by - ay) / l; } });
        const nx = -ey, ny = ex; let e0 = 1e9, e1 = -1e9, n0 = 1e9, n1 = -1e9;
        r.forEach(([x, y]) => { const pe = x * ex + y * ey, pn = x * nx + y * ny; e0 = Math.min(e0, pe); e1 = Math.max(e1, pe); n0 = Math.min(n0, pn); n1 = Math.max(n1, pn); });
        const id = 'tr-c-' + ui; S('path', { d: u.getAttribute('d') }, S('clipPath', { id }, tdefs));
        const g = S('g', { 'clip-path': `url(#${id})` }, trG);
        for (let i = 0; i < 5; i++) {
          const f = 0.22 + 0.56 * hash(i), ac = i % 2 === 0;
          const [pa, pb] = ac ? [[e0 + f * (e1 - e0), n0 - 1], [e0 + f * (e1 - e0), n1 + 1]] : [[e0 - 1, n0 + f * (n1 - n0)], [e1 + 1, n0 + f * (n1 - n0)]];
          const ln = S('line', { x1: pa[0] * ex + pa[1] * nx, y1: pa[0] * ey + pa[1] * ny, x2: pb[0] * ex + pb[1] * nx, y2: pb[0] * ey + pb[1] * ny, pathLength: 1 }, g);
          ln.style.animationDelay = (-((ui * 0.37 + i * 0.62) % 3.1)).toFixed(2) + 's'; // negativ: die Schleife läuft schon, sobald die Phase beginnt
        }
      });
      hdK = [...hd.children];
      [E.a, E.b].forEach((i) => { const e = q(`.hu[data-i="${i}"]`); if (e) e.style.display = 'none'; });
      const ov = q('.ov');
      gE = S('g', { class: 'ed' }, ov);
      // die beiden Wohnungen folgen dem Umriss aus der App (Außenwand nicht ganz achsparallel): Flächen etwas größer zeichnen und auf die Umrisse zuschneiden
      const rot = q('g[transform]'), cp = S('clipPath', { id: 'ed-clip' }, S('defs', {}, ov));
      [E.a, E.b].forEach((i) => { const e = q(`.hu[data-i="${i}"]`); if (e) S('path', { d: e.getAttribute('d'), transform: rot ? rot.getAttribute('transform') : '' }, cp); });
      gE.setAttribute('clip-path', 'url(#ed-clip)');
      // Bettumriss (erster Pfad) und Drehung des Plans, damit die Bewegungsflächen genau am Bett sitzen
      if (bed && rot) { const n = (bed.querySelector('path').getAttribute('d').match(/-?[\d.]+/g) || []).map(Number); bed._pts = []; for (let i = 0; i + 1 < n.length; i += 2) bed._pts.push([n[i], n[i + 1]]); bed._R = rot.transform.baseVal.consolidate().matrix; }
      rA = S('rect', { class: 'eu', y: E.y0 - 1, height: E.y1 - E.y0 + 2 }, gE); rB = S('rect', { class: 'eu', y: E.y0 - 1, height: E.y1 - E.y0 + 2 }, gE);
      tA = txt(gE, 'ut'); tB = txt(gE, 'ut'); hl = S('line', { class: 'eh', y1: E.y0 - 0.5, y2: E.y1 + 0.5 }, gE); gr = S('circle', { class: 'eg', r: 0.55, cy: (E.y0 + E.y1) / 2 }, gE);
      const esc = q('.esc'); if (esc) esc.before(gE); // die Rettungswege bleiben über der Teilung sichtbar
      gA = S('g', { class: 'ap' }, ov);
      zD = S('rect', { class: 'zn', height: 1.2 }, gA); zW = S('rect', { class: 'zn', height: 0.9 }, gA); tD = txt(gA, 'zt'); tW = txt(gA, 'zt');
      wl = S('line', { class: 'wl', y1: A.yd, y2: A.yf }, gA); tS = txt(gA, 'rt');
      ask();
    }).catch(() => {});
    if ('IntersectionObserver' in window) { const io = new IntersectionObserver((es) => { if (es.some((e) => e.isIntersecting)) { io.disconnect(); loadPlan(); } }, { rootMargin: '150% 0px' }); io.observe(el); } else loadPlan();
    return (ctx, P) => {
      // die Rechenphase (0,385–0,5) bekommt rund viermal so viel Zeit, damit die Probewände zu sehen sind; der Rest läuft etwas schneller
      const CA = 0.38, K = (1 - CA) / 0.885, a1 = 0.385 * K, a2 = a1 + CA, p = P < a1 ? P / K : P < a2 ? 0.385 + (P - a1) / CA * 0.115 : 0.5 + (P - a2) / (1 - a2) * 0.5;
      ctx.fillStyle = TB('#f7f8f7'); ctx.fillRect(0, 0, W, H);
      const escA = seg(p, 0.095, 0.115) * (1 - seg(p, 0.215, 0.235)), z1 = eio(seg(p, 0.235, 0.275)) * (1 - eio(seg(p, 0.365, 0.4)));
      const drag = eio(seg(p, 0.295, 0.345)), divA = seg(p, 0.25, 0.275) * (1 - seg(p, 0.37, 0.39)), det = eio(seg(p, 0.4, 0.47));
      const z2 = eio(seg(p, 0.48, 0.54)) * (1 - eio(seg(p, 0.945, 1))), wt = eio(seg(p, 0.565, 0.62));
      const zon = seg(p, 0.64, 0.67) * (1 - seg(p, 0.93, 0.95)), bt = eio(seg(p, 0.715, 0.77)) * (1 - eio(seg(p, 0.85, 0.9))), err = bt > 0.6;
      let cxy = [0, 0], ca = 0, down = false;
      if (svg && M) {
        const bw = plan.offsetWidth || 1080, bh = plan.offsetHeight || 554, ar = bw / bh, v = M.vb, wide = !ui.classList.contains('ps-narrow');
        const fh = Math.max(v[3], v[2] / ar) * 1.04, fw = fh * ar, off = wide ? 0.1 : 0;
        const fr = (cx, cy, hh) => { const ww = hh * ar; return [cx - ww * (0.5 - off), cy - hh / 2, ww, hh]; };
        const full = [v[0] + v[2] / 2 - fw / 2, v[1] + v[3] / 2 - fh / 2, fw, fh], fe = fr((E.x0 + E.x1) / 2, (E.y0 + E.y1) / 2, 21), fa = fr(A.x10 + 2.2, (A.yd + A.yf) / 2 + 0.2, 9.6);
        const tg = z2 > 0 ? fa : fe, zz = z2 > 0 ? z2 : z1, qv = full.map((f, i) => lerp(f, tg[i], zz)), s = qv.map((f) => f.toFixed(2)).join(' ');
        if (s !== vbs) { vbs = s; svg.setAttribute('viewBox', s); const fs = (12 * qv[3] / bh).toFixed(3); texts.forEach((t) => t.setAttribute('font-size', fs)); }
        const toUi = (x, y) => [plan.offsetLeft + (x - qv[0]) / qv[2] * bw, plan.offsetTop + (y - qv[1]) / qv[3] * bh];
        // Schema
        // Berechnung: Probewände laufen, dann legen sich die fertigen Grundrisse Block für Block über das Schema
        const run = seg(p, 0.385, 0.4) * (1 - seg(p, 0.49, 0.5)), blk = seg(p, 0.42, 0.49);
        o(trG, run); if (trG) trG.classList.toggle('run', run > 0);
        o(sc, 1 - seg(p, 0.49, 0.5)); o(hd, p > 0.42 ? 1 : 0);
        // Abschnitte nacheinander mit deutlichem Versatz: jeder blendet kurz ein, dazwischen rechnen die übrigen weiter
        const nB = hdK.length - 1; hdK.forEach((e, k) => o(e, k === 0 ? seg(blk, 0.97, 1) : seg(blk, (k - 1) / nB, (k - 1) / nB + 0.35 / nB)));
        ho.forEach((e) => o(e, eio(seg(p, 0, 0.03)))); hk.forEach((e) => o(e, seg(p, 0.02, 0.05)));
        hu.forEach((e, n) => o(e, seg(p, 0.03 + n * 0.003, 0.05 + n * 0.003)));
        ers.forEach((e, n) => { const a = seg(p, 0.105 + n * 0.004, 0.14 + n * 0.004); o(e, Math.min(1, a * 4) * (1 - seg(p, 0.215, 0.235))); const d = (1 - eo(a)).toFixed(3); if (e._d !== d) { e._d = d; e.firstChild.style.strokeDashoffset = d; } o(e.lastChild, seg(a, 0.8, 1)); });
        // Wohnungsteilung: die Grenze wandert um ein Achsmaß
        const xb = lerp(E.from, E.to, drag), aA = lerp(E.before[0][1], E.after[0][1], drag), aB = lerp(E.before[1][1], E.after[1][1], drag), tyA = drag < 0.5 ? E.before[0][0] : E.after[0][0], tyB = drag < 0.5 ? E.before[1][0] : E.after[1][0];
        o(gE, seg(p, 0.045, 0.065) * (1 - det));
        set(rA, 'x', E.x0 - 1); set(rA, 'width', xb - E.x0 + 1); set(rA, 'fill', COL[tyA]); set(rB, 'x', xb); set(rB, 'width', E.x1 + 1 - xb); set(rB, 'fill', COL[tyB]);
        [[tA, (E.x0 + xb) / 2, tyA, aA], [tB, (xb + E.x1) / 2, tyB, aB]].forEach(([t, x, ty, a]) => { set(t, 'x', x); set(t, 'y', (E.y0 + E.y1) / 2); text(t, `${ty}${T.zi} · ${Math.round(a)} m²`); o(t, z1); });
        set(hl, 'x1', xb); set(hl, 'x2', xb); set(gr, 'cx', xb); o(hl, divA); o(gr, divA);
        text(dl[0].firstChild, `${E.before[0][0]}${T.zi} · ${E.before[0][1]} m²`); text(dl[0].lastChild, `→ ${tyA}${T.zi} · ${Math.round(aA)} m²`);
        text(dl[1].firstChild, `${E.before[1][0]}${T.zi} · ${E.before[1][1]} m²`); text(dl[1].lastChild, `→ ${tyB}${T.zi} · ${Math.round(aB)} m²`);
        const U = M.units.map((u, i) => (i === E.a ? [tyA, aA] : i === E.b ? [tyB, aB] : u)); rows(U);
        // Wand ziehen: Wand, Tür und Möbel wandern mit, die Räume passen sich an
        const mx = A.mv[0] * wt, my = A.mv[1] * wt, bd = 1.12 * bt, bx = A.down[0] * bd, by = A.down[1] * bd;
        const ws0 = wt.toFixed(3) + '|' + bt.toFixed(3);
        if (svg._w !== ws0) {
          svg._w = ws0;
          wm.forEach((e) => e.setAttribute('transform', e === bed ? `translate(${(mx + bx).toFixed(3)} ${(my + by).toFixed(3)})` : `translate(${mx.toFixed(3)} ${my.toFixed(3)})`));
          ws.forEach((w) => w.e.setAttribute('d', w.p.map((q, i) => `${i ? 'L' : 'M'}${(q[0] + q[2] * mx).toFixed(3)} ${(q[1] + q[2] * my).toFixed(3)}`).join(' ') + 'Z'));
        }
        // Bewegungsflächen sitzen direkt am Bett: Umriss des Betts im Planrahmen messen statt fester Werte
        const dw = A.move * wt;
        let b0 = A.bed[0] + dw, b1 = A.bed[2] + dw, y0 = A.bed[1] + bd, y1 = A.bed[3] + bd;
        if (bed && bed._pts) {
          const R = bed._R, cs = bed._pts.map(([x, y]) => { x += mx + bx; y += my + by; return [R.a * x + R.c * y + R.e, R.b * x + R.d * y + R.f]; });
          b0 = Math.min(...cs.map((c) => c[0])); b1 = Math.max(...cs.map((c) => c[0])); y0 = Math.min(...cs.map((c) => c[1])); y1 = Math.max(...cs.map((c) => c[1]));
        }
        o(gA, z2);
        set(wl, 'x1', A.xw + dw); set(wl, 'x2', A.xw + dw); o(wl, seg(p, 0.545, 0.56) * (1 - seg(p, 0.625, 0.645)));
        set(tS, 'x', A.x10 + 0.95); set(tS, 'y', A.yf - 0.42); text(tS, `${X.sleep} ${nf(A.a4 + A.depth * dw, 1)} m²`); o(tS, seg(p, 0.545, 0.56));
        [[zD, y0 - 1.2], [zW, y1]].forEach(([z, y]) => { set(z, 'x', b0); set(z, 'width', b1 - b0); set(z, 'y', y); o(z, zon); });
        zW.classList.toggle('err', err); if (bed) { bed.classList.toggle('sel', p > 0.7 && p < 0.915); bed.classList.toggle('err', err); }
        set(tD, 'x', (b0 + b1) / 2); set(tD, 'y', y0 - 0.6); text(tD, nf(1.2, 2) + ' m'); o(tD, zon);
        set(tW, 'x', (b0 + b1) / 2); set(tW, 'y', y1 + 0.45); text(tW, err ? X.miss : nf(0.9, 2) + ' m'); tW.classList.toggle('err', err); o(tW, zon);
        // Zeiger
        const mid = (E.y0 + E.y1) / 2, wy = (A.yd + A.yf) / 2 - 0.6, bcx = (b0 + b1) / 2 - 0.2, bcy = (y0 + y1) / 2;
        if (p < 0.42) { const hx = toUi(xb, mid); cxy = along([[0.27, hx[0] + 150, hx[1] + 110], [0.292, hx[0], hx[1]]], p); if (p >= 0.292) cxy = hx; ca = seg(p, 0.27, 0.285) * (1 - seg(p, 0.355, 0.37)); down = p > 0.292 && p < 0.35; }
        else if (p < 0.665) { const wx = toUi(A.xw + dw, wy); cxy = along([[0.54, wx[0] - 170, wx[1] + 120], [0.562, wx[0], wx[1]]], p); if (p >= 0.562) cxy = wx; ca = seg(p, 0.54, 0.555) * (1 - seg(p, 0.635, 0.655)); down = p > 0.562 && p < 0.625; }
        else { const bp = toUi(bcx, bcy); cxy = along([[0.69, bp[0] - 150, bp[1] + 130], [0.712, bp[0], bp[1]]], p); if (p >= 0.712) cxy = bp; ca = seg(p, 0.69, 0.705) * (1 - seg(p, 0.915, 0.935)); down = (p > 0.712 && p < 0.775) || (p > 0.848 && p < 0.905); }
      }
      cur(cu, ca, cxy[0], cxy[1], down);
      const ha = seg(p, 0.02, 0.05) * (1 - seg(p, 0.48, 0.51)); show(head, ha, `translate(-50%,${(1 - ha) * -10}px)`);
      const pr = seg(p, 0.4, 0.49), pa = seg(p, 0.385, 0.4) * (1 - seg(p, 0.49, 0.515));
      show(prog, pa, `translate(-50%,${(1 - pa) * 10}px)`); text(ps, pr < 1 ? `${X.calc} … ${Math.round(pr * 100)} %` : X.done); pb.style.transform = `scaleX(${pr})`; spin.style.transform = `rotate(${p * 4200}deg)`;
      const tw = seg(p, 0.545, 0.565) * (1 - seg(p, 0.64, 0.66)), tb = seg(p, 0.7, 0.72) * (1 - seg(p, 0.92, 0.94)), ta = Math.max(tw, tb);
      show(tool, ta, `translate(-50%,${(1 - ta) * -10}px)`); text(tool.firstChild, tb > 0 ? X.bed : X.wall); text(tool.lastChild, tb > 0 ? X.bedp : X.wallp);
      const card = (c, a) => show(c, a, `translateX(${(1 - eo(a)) * 24}px)`);
      card(cEsc, escA); card(cDiv, divA); card(cChk, seg(p, 0.655, 0.685) * (1 - seg(p, 0.945, 0.965)));
      const en = M ? Math.min(19, Math.max(0, Math.floor((p - 0.105) / 0.004))) : 0, mx2 = M ? Math.max(...M.routes) : 15.8;
      text(eb, `${nf(M && en ? Math.max(...M.routes.slice(0, en)) : 0, 1)} m`); text(ee, `${X.max} ${nf(mx2, 1)} m ≤ 35 m`); cEsc.classList.toggle('done', p > 0.19);
      cChk.classList.toggle('fail', err); text(ce, err ? X.one : X.ok);
      sk[0].classList.toggle('in', p > 0.19); sk[1].classList.toggle('in', p > 0.35); sk[2].classList.toggle('in', p > 0.905); sk[2].classList.toggle('bad', err);
    };
  }

  /* ---------- 5 · Auswerten: Kennzahlen → Wohnungsaufteilung am Modell → alle Prüfungen bestanden (der Baukörper bleibt, wie er gewählt wurde) ---------- */
  function scene5(ui, ask, el, me) {
    // Kennzahlen aus der App (Bericht „Flächen und Wohnungen“ nach dem Höhenwerkzeug): BGF 9.071, NUF 7.167, 79 Wohnungen; Grundstück 3.566 m² (die App zählte eine doppelte Zone mit)
    const GH5 = -3, X = T.s5, AREA = 3565.7, BG = 9071, NU = 7167, UN = 79, PK = 45, GZ = 2.5, MX = { 1: 4, 2: 34, 3: 29, 4: 12 };
    const rows = [[X.rows[0], BG, 1], [X.rows[1], NU, NU / BG], [X.rows[2], AREA, AREA / BG]], mix = [5, 43, 37, 15], K = [BG, NU, UN, 2];
    const sp = side(el, `<ul class="sp-kpis">${X.side.map(([l, u]) => `<li><span>${l}</span><b><em></em>${u ? ` <small>${u}</small>` : ''}</b></li>`).join('')}</ul>
      <div class="sp-gfz"><p><span>GFZ <b></b></span><span>${X.target} ${nf(GZ, 2)}</span></p><i><em></em><u></u></i></div>`);
    const sv = [...sp.querySelectorAll('.sp-kpis em')], sg = sp.querySelector('.sp-gfz b'), sge = sp.querySelector('.sp-gfz em');
    const sheet = h(`<div class="ps-sheet"><header><b>${X.sheet}</b><span>${T.plot} · ${X.var}</span></header>
      <div class="ps-k5">${X.k5.map((l) => `<p><b>0</b><span>${l}</span></p>`).join('')}</div>
      <div class="ps-cols"><div>${rows.map(([l]) => `<p class="ps-row"><span>${l}</span><i><s></s></i><b>0</b></p>`).join('')}</div>
      <div><p class="ps-cols__h">${X.mix}</p>${mix.map((m, i) => `<p class="ps-row ps-row--mix"><span>${i + 1}${T.zi}</span><i><s style="background:var(--apt-${i + 1})"></s></i><b>0 %</b></p>`).join('')}</div></div>
      <footer><span>${X.foot[0]} <b>${nf(BG / AREA, 2)}</b></span><span>${X.foot[1]} <b>5–6</b></span><span>${X.foot[2]} <b>${nf(AREA)} m²</b></span></footer></div>`);
    const kp = h(`<div class="ps-kpi">${X.kp.map((l) => `<p><b>0</b><span>${l}</span></p>`).join('')}</div>`);
    const eff = h(`<div class="ps-card ps-eff"><p class="ps-c4__h"><b>${X.eff}</b></p><p class="ps-cols__h">${X.mix}</p>${[1, 2, 3, 4].map((z) => `<p class="ps-row ps-row--mix"><span>${z}${T.zi}</span><i><s style="background:var(--apt-${z})"></s></i><b>0</b></p>`).join('')}
      <p class="ps-eff__s"><span>${X.sb}</span><b>✓ ${X.ok}</b></p><p class="ps-eff__ok">✓ ${X.all}</p></div>`);
    const mp = (el.dataset.img || '').replace(/app\/[^/]*$/, 'mappe/'), PG = ['p02', 'p04', 'p05', 'p06', 'p09'];
    const exp = h(`<div class="ps-chip ps-prog ps-exp"><i>${MARK}</i><span></span><u><s></s></u></div>`);
    const book = h(`<div class="ps-book">${PG.map((n) => `<img src="${mp}${n}.webp" alt="" decoding="async" loading="lazy">`).join('')}</div>`);
    ui.append(sheet, kp, eff, book, exp);
    const xs = exp.querySelector('span'), xb = exp.querySelector('s'), xi = exp.querySelector('i'), pages = [...book.children];
    const kb = [...sheet.querySelectorAll('.ps-k5 b')], rs = [...sheet.querySelectorAll('.ps-row')], kv = [...kp.querySelectorAll('b')], er = [...eff.querySelectorAll('.ps-row')];
    let CD = null; cands(el).then((d) => { CD = d; ask(); });
    const un = UN, vals = [nf(BG) + ' m²', nf(BG / AREA, 2), nf(un), nf(PK)];
    vals.forEach((t, i) => text(kv[i], t));
    return (ctx, p) => {
      // bis 0,62 Kennzahlen und Prüfung (wie gestaltet, nur schneller), danach die Exportmappe
      const P = p, xp = seg(P, 0.62, 1);
      p = P <= 0.62 ? P * (0.7 / 0.62) : 0.7 + (P - 0.62) * (0.3 / 0.38);
      const cnt = eo(seg(p, 0.14, 0.3)), ed = eio(seg(p, 0.44, 0.56)), units = p > 0.47 && P < 0.665;
      const a3 = G3.take(me);
      if (a3) {
        const C = cams(a3); a3.par(-1); a3.cand(null);
        // Fassaden aus der App am Modell; wie in der App ausgeblendet, solange die Wohnungen farbig sind (zur Exportmappe wieder da)
        a3.fac('s');
        if (!units) { woodShow(a3, GH5, -GH5); a3.sb(null); }
        else {
          { const w = WOOD(a3); a3.show('units', () => [a3.zone, ...a3.rest.map((x) => (x === w.o ? w.mod(GH5, -GH5, true) : x))], { colorBy: 'unit' }); }
          if (CD && p > 0.6) a3.sb('ok', CD.ll.sb.filter((s) => s.k).map((s) => ({ polygon: s.polygon, ok: true }))); else a3.sb(null);
        }
        // ruhige Fahrt: erst etwas drehen, dann näher an die Wohnungen, zum Schluss langsam weiter
        a3.cam(mixC(mixC(mixC(C.end, C.out, eio(seg(p, 0, 0.44))), C.edit, ed), { ...C.edit, az: C.edit.az - 10 }, seg(p, 0.56, 1)));
      } else back3(ctx, me);
      // Auswertung
      const up = eo(seg(p, 0.06, 0.16)), away = eio(seg(p, 0.4, 0.46)); show(sheet, seg(p, 0.06, 0.11) * (1 - away), `translate(-50%,${(1 - up) * 90 - away * 40}px)`);
      kb.forEach((b, i) => text(b, nf(Math.round(K[i] * cnt))));
      rs.forEach((r, i) => { const g = eo(seg(p, 0.15 + i * 0.012, 0.28 + i * 0.012)), q = r.querySelector('s'), b = r.querySelector('b'); if (i < 3) { q.style.transform = `scaleX(${rows[i][2] * g})`; text(b, nf(Math.round(rows[i][1] * g)) + ' m²'); } else { q.style.transform = `scaleX(${(mix[i - 3] / 43) * g})`; text(b, Math.round(mix[i - 3] * g) + ' %'); } });
      // Wohnungen am Modell, Prüfungen
      const gone = seg(P, 0.64, 0.68);
      const ka = seg(p, 0.45, 0.49) * (1 - gone); show(kp, ka, `translateY(${(1 - ka) * -10}px)`);
      const ea = seg(p, 0.5, 0.54) * (1 - gone); show(eff, ea, `translateX(${(1 - eo(ea)) * 24}px)`);
      // Exportmappe: rechnen, dann fächern sich die Blätter auf
      const xa = seg(P, 0.64, 0.67), pr = seg(P, 0.66, 0.82);
      show(exp, xa, `translate(-50%,${(1 - xa) * 10}px)`); xb.style.transform = `scaleX(${pr})`; xi.style.transform = `rotate(${P * 4200}deg)`;
      text(xs, pr < 1 ? `${X.exp} … ${Math.round(pr * 100)} %` : X.expd);
      pages.forEach((e, i) => { const t = eo(seg(P, 0.7 + i * 0.035, 0.8 + i * 0.035)), o = i - (pages.length - 1) / 2;
        show(e, t, `translate(${o * 118 * t}px,${(1 - t) * 160 + Math.abs(o) * 10 * t}px) rotate(${o * 5 * t}deg)`); });
      show(book, xa);
      [1, 2, 3, 4].forEach((z, i) => { const g = eo(seg(p, 0.52 + i * 0.02, 0.6 + i * 0.02)); er[i].querySelector('s').style.transform = `scaleX(${MX[z] / 40 * g})`; text(er[i].querySelector('b'), String(Math.round(MX[z] * g))); });
      eff.classList.toggle('done', p > 0.66);
      // Bedienfeld links
      const sc = p < 0.14 ? 0 : p < 0.3 ? cnt : 1;
      [nf(Math.round(BG * sc)), nf(Math.round(NU * sc)), nf(BG / AREA * sc, 2), nf(Math.round(un * sc)), nf(Math.round(PK * sc)), nf(Math.round(AREA * sc))].forEach((t, i) => text(sv[i], t));
      text(sg, nf(BG / AREA * sc, 2)); sge.style.transform = `scaleX(${cl(BG / AREA * sc / 3.2)})`; sp.querySelector('.sp-gfz u').style.left = `${(GZ / 3.2) * 100}%`;
    };
  }

  const SCENES = [scene1, scene2, scene3, scene4, scene5];
  window.PlotraScenes = { mount: (el, i) => mount(el, SCENES[i]) };
})();
