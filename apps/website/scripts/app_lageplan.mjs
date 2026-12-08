#!/usr/bin/env node
// Lagepläne für den Blog aus der App: sitePlanModel/sitePlanSVG (apps/web/src/lib/workspace/sitePlan.ts, dieselbe Funktion wie
// der SVG-Export und die Berichtsblätter) mit den echten Daten des Beispielprojekts Leipziger Straße 1 in Dresden
// (neu/assets/scene: Objekte und Umgebung aus scene.json, Baukörper-Kandidaten des Generators mit Abstandsflächen aus cands.json).
//
// Aufruf (aus apps/website): node scripts/app_lageplan.mjs   → public/img/blog/<name>-{de,en}.svg
// Braucht esbuild (node_modules des Monorepos).
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = fileURLToPath(new URL('.', import.meta.url));
const WEB = resolve(HERE, '..');
const ROOT = resolve(WEB, '../..');
const OUT = process.env.OUT ?? join(WEB, 'public/img/blog');
const tmp = mkdtempSync(join(tmpdir(), 'lageplan-'));
writeFileSync(join(tmp, 'e.ts'), `export { sitePlanModel, sitePlanSVG, boundsOf } from '${ROOT}/apps/web/src/lib/workspace/sitePlan';\n`);
execFileSync(join(ROOT, 'node_modules/.bin/esbuild'), [join(tmp, 'e.ts'), '--bundle', '--format=esm', '--platform=node', `--outfile=${join(tmp, 'sp.mjs')}`, '--log-level=error']);
const { sitePlanModel, sitePlanSVG } = await import(join(tmp, 'sp.mjs'));

const SC = join(WEB, 'neu/assets/scene');
const scene = JSON.parse(readFileSync(join(SC, 'scene.json'), 'utf8'));
const cands = JSON.parse(readFileSync(join(SC, 'cands.json'), 'utf8'));
const call = (n) => scene.calls.find((c) => c[0] === n)[1];
const objects = call('setObjects')[0];
const context = call('setContext')[0];
const zone = objects.filter((o) => o.type === 'zone').at(-1);
const P = (q) => q.map((p) => ({ x: p.x, y: p.y }));

const NAMES = {
  lh: ['L-Form mit Hochpunkt', 'L-shape with tower'],
  u: ['U-Form', 'U-shape'],
  o: ['Blockrand', 'Perimeter block'],
  ll: ['Zwei L-Formen', 'Two L-shapes'],
};
const FONT = "'Funnel Sans', Helvetica, Arial, sans-serif";
const fmt = (v, lang, d = 0) => Number(v).toLocaleString(lang === 'de' ? 'de-DE' : 'en-GB', { minimumFractionDigits: d, maximumFractionDigits: d });

/** Kandidat als Objektliste: Zone (Grundstück) + je Viereck ein Gebäudeteil mit Geschosszahl */
function model(key) {
  const c = cands[key];
  const objs = [{ ...zone, properties: { ...zone.properties, type: 'site-boundary' } }];
  const floors = new Map();
  c.c.buildings.forEach((b, i) => b.quads.forEach((q, j) => {
    const id = `${key}-${i}-${j}`;
    floors.set(id, b.floors);
    objs.push({ id, type: 'building', footprint: { type: 'polygon', polygon: P(q) }, transformation: { position: { x: 0, y: 0 }, rotation: 0 }, properties: { isVisible: true } });
  }));
  const m = sitePlanModel(objs, { floors, context });
  const setbacks = c.sb.map((s) => ({ pts: P(s.polygon), kind: s.ok ? 'free' : 'conflict' }));
  return { m, setbacks, c };
}

/** sitePlanSVG als eingebettete Grafik: Rahmen in Pixel, Inhalt aus der App */
function plan(key, { aspect = 1.4, setbacks = true, labels = true, scaleBar = true, northArrow = true } = {}) {
  const { m, setbacks: sb } = model(key);
  return sitePlanSVG(m, { aspect, labels, scaleBar, northArrow, setbacks: setbacks ? sb : undefined });
}
const embed = (svg, x, y, w, h) => svg.replace('<svg ', `<svg x="${x}" y="${y}" width="${w}" height="${h}" `);
const wrap = (W, H, body) => `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}"><rect width="${W}" height="${H}" fill="#FFFFFF"/>${body}</svg>\n`;
const txt = (x, y, s, size, fill = '#22292B', weight = 400, anchor = 'start') => `<text x="${x}" y="${y}" font-family="${FONT}" font-size="${size}" font-weight="${weight}" fill="${fill}" text-anchor="${anchor}">${s}</text>`;

const T = {
  de: { sb: 'Abstandsflächen frei (0,4 H, SächsBO)', cf: 'Abstandsfläche im Konflikt', site: 'Grundstück', ctx: 'Nachbarbebauung (LoD2)', fl: 'Geschosse (römisch)' },
  en: { sb: 'Setback areas clear (0.4 H, Saxony)', cf: 'Setback area in conflict', site: 'Plot', ctx: 'Neighbouring buildings (LoD2)', fl: 'Storeys (Roman numerals)' },
};
function legend(lang, x, y, items) {
  const L = T[lang];
  let o = '', cx = x;
  for (const k of items) {
    const sw = k === 'sb' ? `<rect x="${cx}" y="${y - 13}" width="18" height="18" fill="#FFFFFF" stroke="#93989A" stroke-width="1.2"/><path d="M${cx} ${y + 1}l14 -14M${cx + 6} ${y + 5}l12 -12" stroke="#93989A" stroke-width="1.2"/>`
      : k === 'cf' ? `<rect x="${cx}" y="${y - 13}" width="18" height="18" fill="#22292B" fill-opacity="0.38" stroke="#22292B" stroke-width="1.6"/>`
      : k === 'site' ? `<path d="M${cx} ${y - 4}h18" stroke="#3E7C80" stroke-width="2.6" stroke-dasharray="7 2 1.5 2"/>`
      : `<rect x="${cx}" y="${y - 13}" width="18" height="18" fill="#FFFFFF" stroke="#BFCDC9" stroke-width="1.2"/>`;
    o += sw + txt(cx + 26, y + 1, L[k], 15, '#5F6669');
    cx += 26 + L[k].length * 7.6 + 30;
  }
  return o;
}

/** Stellplätze aus dem Generator (scripts/daten/stellplaetze-dresden-848.json): ebenerdige Reihen oder Tiefgarage */
const pk = JSON.parse(readFileSync(join(HERE, 'daten/stellplaetze-dresden-848.json'), 'utf8'));
function parkPlan(mode, { aspect, labels = true, scaleBar = false, northArrow = true }) {
  const obj = (id, type, pts, props = {}) => ({ id, type, footprint: { type: 'polygon', polygon: pts }, transformation: { position: { x: 0, y: 0 }, rotation: 0 }, properties: { isVisible: true, ...props } });
  const objs = [obj('site', 'zone', pk.boundary, { type: 'site-boundary' })];
  const floors = new Map();
  pk.buildings.flat().forEach((v, i) => { objs.push(obj(`b${i}`, 'building', v.f)); floors.set(`b${i}`, v.s); });
  if (mode === 'ebenerdig') {
    pk.aisles.forEach((a, i) => objs.push(obj(`a${i}`, 'parking', a)));
    pk.stalls.forEach((s, i) => objs.push(obj(`s${i}`, 'parking', s)));
  }
  const ctx = pk.ctx.map((c, i) => ({ id: `c${i}`, buildingId: `c${i}`, polygon: c.f, height: c.h, base: 0, hidden: false }));
  let svg = sitePlanSVG(sitePlanModel(objs, { floors, context: ctx }), { aspect, labels, scaleBar, northArrow });
  if (mode === 'tiefgarage') {
    const w = Number(svg.match(/viewBox="[-\d.]+ [-\d.]+ ([\d.]+)/)[1]) / 100;
    const d = (pts) => pts.map((p, i) => `${i ? 'L' : 'M'}${p.x.toFixed(2)} ${(-p.y).toFixed(2)}`).join('') + 'Z';
    const tg = `<path d="${d(pk.tg.ring)}" fill="#3E7C80" fill-opacity="0.10" stroke="#3E7C80" stroke-width="${(w * 0.22).toFixed(2)}" stroke-dasharray="${(w * 1.2).toFixed(2)} ${(w * 0.7).toFixed(2)}"/>`
      + `<path d="${d(pk.tg.ramp)}" fill="#3E7C80" fill-opacity="0.45" stroke="#3E7C80" stroke-width="${(w * 0.16).toFixed(2)}"/>`;
    svg = svg.replace('<g id="site"', `${tg}<g id="site"`);
  }
  return svg;
}

const files = [];
for (const lang of ['de', 'en']) {
  // 1 Abstandsflächen in der Aufsicht: gewählte Variante „Zwei L-Formen“ mit allen Abstandsflächen
  {
    const W = 1200, H = 760;
    const body = embed(plan('ll', { aspect: W / (H - 60) }), 0, 0, W, H - 60) + legend(lang, 28, H - 24, ['sb', 'site', 'ctx']);
    files.push([`abstand-aufsicht-${lang}.svg`, wrap(W, H, body)]);
  }
  // 2 Vier Bauformen des Baukörper-Generators auf demselben Grundstück
  {
    const W = 1200, H = 950, cw = 590, ch = 380;
    let body = '';
    ['lh', 'u', 'o', 'll'].forEach((k, i) => {
      const x = (i % 2) * (cw + 20), y = Math.floor(i / 2) * (ch + 62);
      const c = cands[k];
      body += embed(plan(k, { aspect: cw / ch, scaleBar: i === 0, northArrow: i === 0 }), x, y, cw, ch);
      const bad = Number(c.bad);
      body += txt(x + 4, y + ch + 26, NAMES[k][lang === 'de' ? 0 : 1], 18, '#22292B', 600)
        + txt(x + 4, y + ch + 50, `${lang === 'de' ? 'BGF' : 'GFA'} ${fmt(c.bgf, lang)} m² · ${lang === 'de' ? 'GFZ' : 'FAR'} ${fmt(c.gfz, lang, 2)} · ${bad ? (lang === 'de' ? `${bad} Abstandsflächen im Konflikt` : `${bad} setback conflicts`) : (lang === 'de' ? 'Abstandsflächen frei' : 'setbacks clear')}`, 15, '#5F6669');
    });
    body += legend(lang, 4, H - 16, ['sb', 'cf', 'site', 'ctx']);
    files.push([`varianten-${lang}.svg`, wrap(W, H, body)]);
  }
  // 3 Konflikte: L-Form mit Hochpunkt, zwei Abstandsflächen überschneiden sich (vom Generator markiert)
  {
    const W = 1200, H = 760;
    const body = embed(plan('lh', { aspect: W / (H - 60) }), 0, 0, W, H - 60) + legend(lang, 28, H - 24, ['sb', 'cf', 'site', 'ctx']);
    files.push([`forma-lageplan-${lang}.svg`, wrap(W, H, body)]);
  }
  // 4 Stellplätze aus dem Generator: dieselbe Variante ebenerdig und mit Tiefgarage
  {
    const W = 1200, cw = 590, ch = 430, H = ch + 120;
    const de = lang === 'de';
    const cap = [
      [de ? `Ebenerdig: ${pk.provided} Stellplätze` : `Surface: ${pk.provided} spaces`,
        de ? `${fmt(pk.areaM2, lang)} m² versiegelt · ca. ${fmt(pk.costEur, lang)} €` : `${fmt(pk.areaM2, lang)} m² sealed · approx. €${fmt(pk.costEur, lang)}`],
      [de ? `Tiefgarage: ${pk.tg.provided} Stellplätze auf ${pk.tg.levels} Ebenen` : `Underground: ${pk.tg.provided} spaces on ${pk.tg.levels} levels`,
        de ? `${fmt(pk.tg.areaM2, lang)} m² Garage, ${fmt(pk.tg.sealedM2, lang)} m² außerhalb der Gebäude · ca. ${fmt(pk.tg.costEur, lang)} €` : `${fmt(pk.tg.areaM2, lang)} m² garage, ${fmt(pk.tg.sealedM2, lang)} m² outside the buildings · approx. €${fmt(pk.tg.costEur, lang)}`],
    ];
    let body = '';
    ['ebenerdig', 'tiefgarage'].forEach((m, i) => {
      const x = i * (cw + 20);
      body += embed(parkPlan(m, { aspect: cw / ch, northArrow: i === 0, scaleBar: i === 0 }), x, 0, cw, ch);
      body += txt(x + 4, ch + 28, cap[i][0], 18, '#22292B', 600) + txt(x + 4, ch + 52, cap[i][1], 15, '#5F6669');
    });
    body += txt(4, H - 14, de ? `Bedarf nach Stellplatzsatzung Dresden: 65 Wohnungen × 0,8 = ${pk.required} Stellplätze · Kosten: Kennwerte des Generators (Annahmen)` : `Demand under the Dresden parking bylaw: 65 units × 0.8 = ${pk.required} spaces · costs: generator benchmarks (assumptions)`, 14, '#5F6669');
    files.push([`stellplatz-generator-${lang}.svg`, wrap(W, H, body)]);
  }
}
// Titelbilder 1200 × 675 (ohne Text, für beide Sprachen)
{
  const W = 1200, H = 675, A = W / H;
  const site = { ...zone, properties: { ...zone.properties, type: 'site-boundary' } };
  const t = (name, svg) => files.push([`titel-${name}.svg`, wrap(W, H, embed(svg, 0, 0, W, H))]);
  // Abstandsflächen: Zwei L-Formen mit allen Abstandsflächen
  t('abstandsflaechen', plan('ll', { aspect: A, scaleBar: false }));
  // GFZ: Blockrand mit Geschosszahlen, ohne Abstandsflächen
  t('gfz', plan('o', { aspect: A, setbacks: false, scaleBar: false }));
  // Machbarkeitsstudie-Software: U-Form
  t('machbarkeit-software', plan('u', { aspect: A, setbacks: false, scaleBar: false }));
  // § 34: nur Grundstück und Umgebung, noch kein Entwurf
  t('paragraf-34', sitePlanSVG(sitePlanModel([site], { context }), { aspect: A, labels: false, scaleBar: false, northArrow: true }));
  // Grundstücksankauf: Flurstücke aus dem Liegenschaftskataster, die drei gewählten hervorgehoben
  {
    const sel = new Set(scene.parcelSel);
    const rings = scene.parcels.flatMap((p) => p.polygons.map((poly) => ({ sel: sel.has(p.id), pts: P(poly[0]) })));
    const chosen = rings.filter((r) => r.sel);
    const objs = chosen.map((r, i) => ({ id: `fs-${i}`, type: 'zone', footprint: { type: 'polygon', polygon: r.pts }, transformation: { position: { x: 0, y: 0 }, rotation: 0 }, properties: { isVisible: true, type: 'site-boundary' } }));
    let svg = sitePlanSVG(sitePlanModel(objs, { context }), { aspect: A, labels: false, scaleBar: false, northArrow: true });
    const d = (pts) => pts.map((p, i) => `${i ? 'L' : 'M'}${p.x.toFixed(2)} ${(-p.y).toFixed(2)}`).join('') + 'Z';
    const w = Number(svg.match(/viewBox="[-\d.]+ [-\d.]+ ([\d.]+)/)[1]) / 100;
    const lines = `<g fill="none" stroke="#93989A" stroke-width="${(w * 0.1).toFixed(2)}">${rings.filter((r) => !r.sel).map((r) => `<path d="${d(r.pts)}"/>`).join('')}</g>`
      + `<g fill="#3E7C80" fill-opacity="0.12" stroke="none">${chosen.map((r) => `<path d="${d(r.pts)}"/>`).join('')}</g>`;
    svg = svg.replace(/(<g id="(?:building|site)")/, `${lines}$1`);
    t('grundstueck-ankauf', svg);
  }
  // Volumenstudie: vier Bauformen des Generators nebeneinander (2 × 2)
  {
    const cw = (W - 12) / 2, ch = (H - 12) / 2;
    let body = '';
    ['lh', 'u', 'o', 'll'].forEach((k, i) => { body += embed(plan(k, { aspect: cw / ch, scaleBar: false, northArrow: false, labels: false }), (i % 2) * (cw + 12), Math.floor(i / 2) * (ch + 12), cw, ch); });
    files.push(['titel-volumenstudie.svg', wrap(W, H, body)]);
  }
  // Stellplätze: Stellplatzgenerator (withParking, ebenerdig) auf dem Testgrundstück Dresden (Fixture dresden-848)
  t('stellplaetze', parkPlan('ebenerdig', { aspect: A, labels: true }));
}
for (const [n, s] of files) writeFileSync(join(OUT, n), s);
console.log(files.map(([n]) => n).join('\n'));
