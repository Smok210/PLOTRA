// Nachgebaute Animationen der Unterseiten (10.12.): Lagepläne und Rechnungen aus den echten App-Daten
// der Variante „zwei L-Formen“, Leipziger Straße 1 in Dresden. Geometrie: src/bauten-geo.mjs (aus assets/scene).
// Werte aus der Machbarkeitsstudie (assets/img/mappe): GRZ 0,49, bebaut 1.754 m², BGF 9.071 m², GFZ 2,54,
// 0 von 20 Wänden mit Verstoß, 1. OG Haus 1 mit 13 Wohnungen. Stellplätze nach Dresdner Satzung: 79 × 0,56 → 45.
// Bewegung: assets/js/bauten.js (GSAP, läuft nur im Bild, bei reduzierter Bewegung der Endzustand).
import { GEO } from './bauten-geo.mjs';

const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const PT = (r) => r.map(([x, y]) => `${x},${-y}`).join(' ');
const nf = (lang, v, d = 0) => v.toLocaleString(lang === 'de' ? 'de-DE' : 'en-GB', { minimumFractionDigits: d, maximumFractionDigits: d });
const ROEM = ['', 'I', 'II', 'III', 'IV', 'V', 'VI', 'VII', 'VIII', 'IX', 'X'];

// ---------- Geometrie ----------
const signed = (r) => r.reduce((s, p, i) => { const q = r[(i + 1) % r.length]; return s + p[0] * q[1] - q[0] * p[1]; }, 0) / 2;
const pip = ([x, y], r) => { let c = false; for (let i = 0, j = r.length - 1; i < r.length; j = i++) { const [xi, yi] = r[i], [xj, yj] = r[j]; if ((yi > y) !== (yj > y) && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) c = !c; } return c; };
const centroid = (r) => { let a = 0, x = 0, y = 0; r.forEach((p, i) => { const q = r[(i + 1) % r.length], f = p[0] * q[1] - q[0] * p[1]; a += f; x += (p[0] + q[0]) * f; y += (p[1] + q[1]) * f; }); return [x / (3 * a), y / (3 * a)]; };
// Außennormale je Kante
const normals = (r) => { const s = signed(r) > 0; return r.map((a, i) => { const b = r[(i + 1) % r.length], dx = b[0] - a[0], dy = b[1] - a[1], L = Math.hypot(dx, dy); return s ? [dy / L, -dx / L] : [-dy / L, dx / L]; }); };
export const strips = (r, depth) => normals(r).map(([nx, ny], i) => { const a = r[i], b = r[(i + 1) % r.length]; return [a, b, [b[0] + nx * depth, b[1] + ny * depth], [a[0] + nx * depth, a[1] + ny * depth]]; });
const r1 = (v) => Math.round(v * 10) / 10;
const ringStr = (q) => q.map(([x, y]) => `${r1(x)},${r1(-y)}`).join(' ');
// Sonnenstand (NOAA-Näherung): Azimut ab Nord im Uhrzeigersinn, Höhe in Grad
export function sonne(doy, hUtc, lat = 51.06, lon = 13.74) {
  const R = Math.PI / 180, g = (2 * Math.PI / 365) * (doy - 1 + (hUtc - 12) / 24);
  const eq = 229.18 * (0.000075 + 0.001868 * Math.cos(g) - 0.032077 * Math.sin(g) - 0.014615 * Math.cos(2 * g) - 0.040849 * Math.sin(2 * g));
  const de = 0.006918 - 0.399912 * Math.cos(g) + 0.070257 * Math.sin(g) - 0.006758 * Math.cos(2 * g) + 0.000907 * Math.sin(2 * g) - 0.002697 * Math.cos(3 * g) + 0.00148 * Math.sin(3 * g);
  const ha = ((hUtc * 60 + eq + 4 * lon) / 4 - 180) * R, la = lat * R;
  const cz = Math.sin(la) * Math.sin(de) + Math.cos(la) * Math.cos(de) * Math.cos(ha), zen = Math.acos(cz);
  let az = Math.acos(Math.max(-1, Math.min(1, (Math.sin(la) * cz - Math.sin(de)) / (Math.cos(la) * Math.sin(zen))))) / R;
  az = ha > 0 ? (az + 180) % 360 : (540 - az) % 360;
  return { az, alt: 90 - zen / R };
}
// Schatten eines konvexen Vierecks: Hülle aus Grundriss und verschobenem Grundriss
const hull = (pts) => { const p = pts.slice().sort((a, b) => a[0] - b[0] || a[1] - b[1]), cr = (o, a, b) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]); const lo = [], up = []; for (const q of p) { while (lo.length > 1 && cr(lo[lo.length - 2], lo[lo.length - 1], q) <= 0) lo.pop(); lo.push(q); } for (const q of p.reverse()) { while (up.length > 1 && cr(up[up.length - 2], up[up.length - 1], q) <= 0) up.pop(); up.push(q); } return lo.slice(0, -1).concat(up.slice(0, -1)); };
export const schatten = (quad, h, s) => { const L = Math.min(160, h / Math.tan(Math.max(1.5, s.alt) * Math.PI / 180)), a = s.az * Math.PI / 180, dx = -Math.sin(a) * L, dy = -Math.cos(a) * L; return hull(quad.concat(quad.map(([x, y]) => [x + dx, y + dy]))); };

// ---------- Texte ----------
const T = {
  de: {
    haus: 'Haus', verstoss: 'Wände mit Verstoß', regel: 'Regel', regelW: '0,4 H, mindestens 3 m', tiefe: 'Tiefe',
    grund: 'Grundstück', bebaut: 'Bebaut', ziel: 'Ziel', geschosse: 'Geschosse',
    datum: '21. Juni', zeitNote: 'Normalzeit, ohne Sommerzeit', schattenK: 'Schatten der Baukörper',
    laut: 'Fassade zur Straße', ruhig: 'ruhige Seite', wohnen: 'Wohnen', schlafen: 'Schlafen', laermK: 'Straßenlärm',
    laermRows: [['Wohnräume', 'zur Straße'], ['Schlafräume', 'zur ruhigen Seite']],
    zi: 'Zi.', og: '1. OG', weg: 'Rettungsweg', wfl: 'Wohnfläche',
    vgl: [['zwei L-Formen', 'Referenz'], ['U-Form', '+11 % BGF']], abst: 'Abstandsflächen eingehalten',
    stp: { rows: [['79 Wohnungen × 0,8', '63,2'], ['Straßenbahn in 70 m, alle 5 min', '−30 %'], ['0,56 je Wohnung × 79', '44,2']], erg: 'Stellplätze nach Dresdner Satzung' },
    aus: [['PDF', 'Machbarkeitsstudie', 'A3 oder A4 · 12 Seiten'], ['PNG', '3D-Ansicht', 'wie am Bildschirm'], ['DXF', 'Lageplan und Grundrisse', 'alle Geschosse'], ['3DM', 'Modell für Rhino', 'Gebäude auf Ebenen'], ['OBJ', 'Modell', 'georeferenziert'], ['GLB', 'Modell', 'mit den Farben der Ansicht'], ['IFC', 'BIM-Modell', 'IFC4, Wohnungen als Räume'], ['XLSX', 'Tabelle', 'Kennzahlen, Gebäude, Wohnungen']],
    ausDatei: 'Flurstück 848/a +2', ausTeil: ['Machbarkeitsstudie', 'Ansicht', 'Grundrisse', 'Modell', 'Modell', 'Modell', 'Modell', 'Kennzahlen'],
  },
  en: {
    haus: 'Building', verstoss: 'Walls in breach', regel: 'Rule', regelW: '0.4 H, at least 3 m', tiefe: 'depth',
    grund: 'Plot', bebaut: 'Built', ziel: 'Target', geschosse: 'storeys',
    datum: '21 June', zeitNote: 'standard time, no daylight saving', schattenK: 'Shadows of the volumes',
    laut: 'Façade to the street', ruhig: 'quiet side', wohnen: 'Living', schlafen: 'Sleeping', laermK: 'Street noise',
    laermRows: [['Living rooms', 'to the street'], ['Bedrooms', 'to the quiet side']],
    zi: 'rm', og: '1st floor', weg: 'Escape route', wfl: 'Living area',
    vgl: [['two L-shapes', 'reference'], ['U-shape', '+11 % GFA']], abst: 'Setbacks met',
    stp: { rows: [['79 apartments × 0.8', '63.2'], ['Tram 70 m away, every 5 min', '−30 %'], ['0.56 per apartment × 79', '44.2']], erg: 'parking spaces under the Dresden bylaw' },
    aus: [['PDF', 'Feasibility study', 'A3 or A4 · 12 pages'], ['PNG', '3D view', 'as on screen'], ['DXF', 'Site plan and floor plans', 'all storeys'], ['3DM', 'Model for Rhino', 'buildings on layers'], ['OBJ', 'Model', 'georeferenced'], ['GLB', 'Model', 'with the view’s colours'], ['IFC', 'BIM model', 'IFC4, apartments as spaces'], ['XLSX', 'Spreadsheet', 'figures, buildings, apartments']],
    ausDatei: 'Flurstück 848/a +2', ausTeil: ['Feasibility study', 'View', 'Floor plans', 'Model', 'Model', 'Model', 'Model', 'Figures'],
  },
};

// ---------- Gemeinsame Karte ----------
const VB = '-54 -58 186 116'; // Grundstück links, rechts Platz für die Tafel
const karte = (unten = '') => `<rect class="bp-land" x="-200" y="-200" width="400" height="400"/>${unten}
  <g class="bp-str">${Object.values(GEO.streets).map((r) => `<polygon points="${PT(r)}"/>`).join('')}</g>
  <g class="bp-nb">${GEO.nb.map((r) => `<polygon points="${PT(r)}"/>`).join('')}</g>
  <polygon class="bp-plot" points="${PT(GEO.plot)}"/>`;
// Schwerpunkt des Hauptflügels: liegt sicher im Haus (der des ganzen L kann im Hof liegen)
const hausText = (h, i, f = h.f) => { const [x, y] = centroid(h.q[0]); return `<text class="bp-roem" x="${r1(x)}" y="${r1(-y)}" data-roem="${i}">${ROEM[f]}</text>`; };
const haeuser = (cls = '') => `<g class="bp-haus${cls}">${GEO.houses.map((h, i) => `<polygon points="${PT(h.r)}" data-haus="${i}"/>`).join('')}</g><g class="bp-roems">${GEO.houses.map((h, i) => hausText(h, i)).join('')}</g>`;
const svg = (inner, vb = VB) => `<svg class="bau__svg" viewBox="${vb}" preserveAspectRatio="xMidYMid slice" aria-hidden="true">${inner}</svg>`;
const fig = (name, alt, inner, data = '') => `<div class="bau bau--${name}" data-bau="${name}" role="img" aria-label="${esc(alt)}"${data}>${inner}</div>`;
const rows = (list) => `<dl class="bau__rows">${list.map(([k, v, a = '']) => `<div><dt>${esc(k)}</dt><dd${a}>${esc(v)}</dd></div>`).join('')}</dl>`;

// ---------- 1 Abstandsflächen ----------
function abstand(lang, alt) {
  const t = T[lang];
  const af = GEO.houses.map((h, i) => `<g data-af="${i}">${strips(h.r, Math.max(3, 0.4 * h.h)).map((q, e) => `<polygon points="${ringStr(q)}" data-e="${e}"/>`).join('')}</g>`).join('');
  const geo = GEO.houses.map((h) => ({ r: h.r, h: h.h, f: h.f, lim: h.lim }));
  const panel = `<div class="bau__panel">
    <p class="bau__k">${esc(t.verstoss)}</p><p class="bau__big"><b data-v="bad">0</b><span> / 20</span></p>
    ${rows([[`${t.haus} 1`, `${nf(lang, 16, 1)} m · ${t.tiefe} ${nf(lang, 6.4, 1)} m`, ' data-v="h0"'], [`${t.haus} 2`, `${nf(lang, 19, 1)} m · ${t.tiefe} ${nf(lang, 7.6, 1)} m`], [t.regel, t.regelW]])}
  </div>`;
  return fig('abstand', alt, svg(`<defs><pattern id="bp-schraffur" width="1.4" height="1.4" patternUnits="userSpaceOnUse" patternTransform="rotate(45)"><line x1="0" y1="0" x2="0" y2="1.4" class="bp-schraffur"/></pattern></defs>${karte()}<g class="bp-af">${af}</g>${haeuser()}`) + panel, ` data-geo='${JSON.stringify(geo)}'`);
}

// ---------- 2 Lageplan mit GRZ und GFZ ----------
function lageplan(lang, alt) {
  const t = T[lang];
  const bar = (k, wert, max, ziel, name, zielTxt) => `<div class="bau__bar" data-bar="${k}" style="--v:${wert / max};--z0:${ziel[0] / max};--z1:${ziel[1] / max}"><p><span>${name}</span><b data-v="${k}">${nf(lang, wert, 2)}</b><small>${esc(t.ziel)} ${zielTxt}</small></p><i><em></em><u></u></i></div>`;
  const panel = `<div class="bau__panel">
    <p class="bau__k">${esc(t.grund)}</p><p class="bau__big"><b>${nf(lang, 3566)}</b><span> m²</span></p>
    ${rows([[t.bebaut, `${nf(lang, 1754)} m²`, ' data-v="bebaut"'], ['BGF', `${nf(lang, 9071)} m²`, ' data-v="bgf"']])}
    ${bar('grz', 0.49, 0.8, [0.36, 0.5], 'GRZ', `${nf(lang, 0.36, 2)}–${nf(lang, 0.5, 2)}`)}
    ${bar('gfz', 2.54, 3.5, [2.5, 2.5], 'GFZ', nf(lang, 2.5, 2))}
  </div>`;
  return fig('lageplan', alt, svg(`${karte()}${haeuser()}`) + panel, ` data-f='${JSON.stringify(GEO.houses.map((h) => h.f))}'`);
}

// ---------- 3 Schatten 21. Juni ----------
function schattenBau(lang, alt) {
  const t = T[lang], s = sonne(172, 17);
  const quads = GEO.houses.map((h) => ({ h: h.h, q: h.q }));
  const sch = quads.map(({ h, q }) => q.map((qq) => `<polygon points="${ringStr(schatten(qq, h, s))}"/>`).join('')).join('');
  const ticks = [8, 10, 12, 14, 16, 18, 20].map((h) => `<span style="--x:${(h - 8) / 12}">${h}</span>`).join('');
  const panel = `<div class="bau__panel">
    <p class="bau__k">${esc(t.datum)} · ${esc(t.schattenK)}</p><p class="bau__big"><b data-v="uhr">18:00</b></p>
    <div class="bau__zeit" style="--t:${10 / 12}"><i><em></em></i><div>${ticks}</div></div>
    <p class="bau__note">${esc(t.zeitNote)}</p>
  </div>`;
  return fig('schatten', alt, svg(`${karte()}<g class="bp-sch" data-sch>${sch}</g>${haeuser()}`) + panel, ` data-geo='${JSON.stringify(quads)}'`);
}

// ---------- 4 Straßenlärm → ruhige Seite ----------
function laerm(lang, alt) {
  const t = T[lang];
  const baender = [3, 2, 1].map((k) => `<g class="bp-l bp-l${k}" data-l="${k}">${Object.values(GEO.streets).map((r) => `<polygon points="${PT(r)}"/>`).join('')}</g>`).join('');
  // Laute Fassaden und die Zonen dahinter: die halbe Flügeltiefe Wohnen, dahinter Schlafen
  let fas = '', zon = '', lab = '';
  GEO.houses.forEach((h) => {
    const N = normals(h.r);
    h.r.forEach((a, e) => {
      const b = h.r[(e + 1) % h.r.length], L = Math.hypot(b[0] - a[0], b[1] - a[1]);
      fas += `<line class="${h.laut[e] ? 'bp-fl' : 'bp-fr'}" x1="${a[0]}" y1="${-a[1]}" x2="${b[0]}" y2="${-b[1]}"/>`;
      if (!h.laut[e] || L < 20) return;
      const [nx, ny] = [-N[e][0], -N[e][1]], m = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
      let D = 0; while (D < 16 && pip([m[0] + nx * (D + 0.5), m[1] + ny * (D + 0.5)], h.r)) D += 0.5;
      const off = (p, d) => [p[0] + nx * d, p[1] + ny * d], k = 0.06 * L;
      const a2 = [a[0] + (b[0] - a[0]) * 0.06, a[1] + (b[1] - a[1]) * 0.06], b2 = [b[0] - (b[0] - a[0]) * 0.06, b[1] - (b[1] - a[1]) * 0.06];
      zon += `<polygon class="bp-zw" points="${ringStr([a2, b2, off(b2, D / 2), off(a2, D / 2)])}"/><polygon class="bp-zs" points="${ringStr([off(a2, D / 2), off(b2, D / 2), off(b2, D), off(a2, D)])}"/>`;
      const lp = (d) => { const p = off(m, d); return `x="${r1(p[0])}" y="${r1(-p[1])}"`; };
      if (k > 1.2) lab += `<text class="bp-zt" ${lp(D * 0.25)}>${esc(t.wohnen)}</text><text class="bp-zt" ${lp(D * 0.75)}>${esc(t.schlafen)}</text>`;
    });
  });
  const panel = `<div class="bau__panel">
    <p class="bau__k">${esc(t.laermK)}</p>
    <ul class="bau__leg"><li><i class="bau__leg-l"></i>${esc(t.laut)}</li><li><i class="bau__leg-r"></i>${esc(t.ruhig)}</li></ul>
    ${rows(t.laermRows)}
  </div>`;
  return fig('laerm', alt, svg(`<defs><filter id="bp-weich" x="-20%" y="-20%" width="140%" height="140%"><feGaussianBlur stdDeviation="2.4"/></filter></defs>${karte(`<g class="bp-lb" filter="url(#bp-weich)">${baender}</g>`)}${haeuser()}<g class="bp-zonen">${zon}${lab}</g><g class="bp-fas">${fas}</g>`) + panel);
}

// ---------- 5 Wohnung wählen (1. OG beider Häuser) ----------
function wohnung(lang, alt) {
  const t = T[lang];
  // Wie plan.svg der App: um die Achse des langen Flügels gedreht, damit das Geschoss quer liegt
  const M = [0.59, -0.8, 0.8, 0.59], rot = ([x, y]) => [M[0] * x + M[2] * -y, M[1] * x + M[3] * -y];
  const all = GEO.units.flatMap((u) => u.r.map(rot)), xs = all.map((p) => p[0]), ys = all.map((p) => p[1]);
  const x0 = Math.min(...xs) - 3, y0 = Math.min(...ys) - 3, w = Math.max(...xs) + 3 - x0, hh = Math.max(...ys) + 3 - y0;
  const W = Math.max(w / 0.56, hh * 1.6), H = W / 1.6; // links 56 % Plan, rechts die Tafel
  const vb = `${r1(x0 - (W * 0.56 - w) / 2)} ${r1(y0 - (H - hh) / 2)} ${r1(W)} ${r1(H)}`;
  const g = `matrix(${M.join(' ')} 0 0)`;
  const units = GEO.units.map((u) => { const [cx, cy] = rot(centroid(u.r)); return `<polygon class="bp-u bp-u${Math.min(4, u.z)}" points="${PT(u.r)}" data-u="${u.i}" data-z="${u.z}" data-a="${u.a}" data-h="${u.h}" data-w="${u.w}" data-c="${r1(cx)},${r1(cy)}"/>`; }).join('');
  const cores = GEO.cores.map((r) => `<polygon class="bp-kern" points="${PT(r)}"/>`).join('');
  const u0 = GEO.units.find((u) => u.z === 3);
  const panel = `<div class="bau__panel">
    <p class="bau__k" data-v="wo">${esc(t.haus)} ${u0.h} · ${esc(t.og)}</p><p class="bau__big"><b data-v="zi">${u0.z}-${esc(t.zi)}</b></p>
    ${rows([[t.wfl, `${nf(lang, u0.a, 1)} m²`, ' data-v="a"'], [t.weg, `${nf(lang, u0.w, 1)} m`, ' data-v="w"']])}
  </div>`;
  const cursor = `<g class="bp-cur" data-cur><circle class="bp-klick" r="3"/><path transform="scale(.62)" d="M0 0 L0 5.2 L1.4 4 L2.4 6.2 L3.3 5.8 L2.3 3.7 L4.1 3.7 Z"/></g>`;
  return fig('wohnung', alt, svg(`<rect class="bp-land" x="-400" y="-400" width="800" height="800"/><g transform="${g}"><g class="bp-haus bp-haus--og">${GEO.houses.map((h) => `<polygon points="${PT(h.r)}"/>`).join('')}</g>${units}${cores}</g>${cursor}`, vb) + panel, ` data-start="${u0.i}"`);
}

// ---------- 6 Variantenvergleich: L-Formen gegen U-Form ----------
function vergleich(lang, alt) {
  const t = T[lang], V = GEO.var;
  const plan = (v, k) => {
    const b = V[v].b;
    const quads = b.flatMap((x) => x.q);
    const roem = b.map((x) => { const [cx, cy] = centroid(x.q[0]); return `<text class="bp-roem" x="${r1(cx)}" y="${r1(-cy)}">${ROEM[x.f]}</text>`; }).join('');
    return `<div class="bau__vgl-i" data-vgl="${k}"><svg class="bau__mini" viewBox="-48 -52 96 104" aria-hidden="true"><polygon class="bp-plot" points="${PT(GEO.plot)}"/><g class="bp-haus bp-haus--rand">${quads.map((q) => `<polygon points="${PT(q)}"/>`).join('')}</g><g class="bp-haus bp-haus--fuell">${quads.map((q) => `<polygon points="${PT(q)}"/>`).join('')}</g>${roem}</svg>
      <p class="bau__vgl-t"><b>${esc(t.vgl[k][0])}</b><span class="${k ? 'bau__plus' : ''}">${esc(t.vgl[k][1])}</span></p>
      ${rows([['BGF', `${nf(lang, V[v].bgf)} m²`, ` data-v="bgf" data-z="${V[v].bgf}"`], ['GFZ', nf(lang, V[v].gfz, 2), ` data-v="gfz" data-z="${V[v].gfz}"`], [t.abst, '✓']])}</div>`;
  };
  return fig('vergleich', alt, `<div class="bau__vgl">${plan('l', 0)}${plan('u', 1)}</div>`);
}

// ---------- 7 Stellplatznachweis ----------
function stellplatz(lang, alt) {
  const t = T[lang];
  const slots = Array.from({ length: 64 }, (_, i) => `<rect x="${(i % 16) * 6}" y="${Math.floor(i / 16) * 10}" width="5" height="8.6" rx="0.6" data-s="${i}"${i >= 45 ? ' class="weg"' : ''}/>`).join('');
  return fig('stellplatz', alt, `<div class="bau__calc">
    <ol class="bau__steps">${t.stp.rows.map(([k, v], i) => `<li data-step="${i}"><span>${esc(k)}</span><b>${esc(v)}</b></li>`).join('')}</ol>
    <svg class="bau__slots" viewBox="-1 -1 98 42" aria-hidden="true">${slots}</svg>
    <p class="bau__erg"><b data-v="n">45</b> <span>${esc(t.stp.erg)}</span></p>
  </div>`);
}

// ---------- 8 Export ----------
function ausgabe(lang, alt) {
  const t = T[lang];
  const ext = { PDF: 'pdf', PNG: 'png', DXF: 'dxf', '3DM': '3dm', OBJ: 'obj', GLB: 'glb', IFC: 'ifc', XLSX: 'xlsx' };
  return fig('ausgabe', alt, `<div class="bau__aus">
    <ul class="bau__fmt">${t.aus.map(([f, n], i) => `<li data-f="${i}"${i ? '' : ' class="on"'}><b>${f}</b><span>${esc(n)}</span></li>`).join('')}</ul>
    <div class="bau__dateien">${t.aus.map(([f, n, d], i) => `<div class="bau__datei${i ? '' : ' on'}" data-d="${i}"><i>${f}</i><p><b>${esc(t.ausDatei)} – ${esc(t.ausTeil[i])}.${ext[f]}</b><span>${esc(n)} · ${esc(d)}</span></p></div>`).join('')}</div>
  </div>`);
}

const BAU = { abstand, lageplan, schatten: schattenBau, laerm, wohnung, vergleich, stellplatz, ausgabe };
export const istBau = (name) => name in BAU;
export const bau = (name, lang = 'de', alt = '') => BAU[name](lang === 'en' ? 'en' : 'de', alt);
