// Vergleichsansicht Staffel im Generator (Dok. 126, nicht Teil der Suite): lokaler Server, rechnet mit der Engine dieses Worktrees
// und zeigt je Zone das Ergebnis ohne und mit Staffel in 3D nebeneinander, mit Abstandsflächen.
// Aufruf: npx vite-node test/staffelViewer.mts   (PORT=5199)
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildingSolid, computeStatistics, generateOnParcel, scenarioSetbackCheck, stackOps } from '../src/index.js';
import { staffelBlocks } from '../src/staffel.js';
import { polygonArea, type V } from '../src/geometry.js';
import type { Building } from '../src/types.js';
import { makeZone, rect, worldZone } from './helpers.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const THREE_DIR = path.resolve(here, '../../../node_modules/three');

const NEUSTADT: V[] = [
    { x: -17.137, y: 38.871 },
    { x: -21.563, y: -0.888 },
    { x: -23.726, y: -24.823 },
    { x: -25.047, y: -38.871 },
    { x: 24.997, y: -38.869 },
    { x: 25.047, y: -10.525 },
    { x: 24.788, y: 37.53 },
  ];
const LGRUND: V[] = [{ x: -55, y: -50 }, { x: 55, y: -50 }, { x: 55, y: -5 }, { x: -5, y: -5 }, { x: -5, y: 50 }, { x: -55, y: 50 }];
const TRAPEZ: V[] = [{ x: 0, y: 0 }, { x: 70, y: 0 }, { x: 55, y: 45 }, { x: 5, y: 40 }];
const DREIECK: V[] = [{ x: -60, y: -50 }, { x: 70, y: -50 }, { x: -50, y: 60 }];
const band = (lo: number, hi: number, gfz: number) => ({ averageNumberOfFloorsMin: lo, averageNumberOfFloorsMax: hi, maxHeight: 3 * hi + 4, targetFloorAreaRatio: gfz });
type Case = { name: string; poly: V[]; rot?: number; streets?: number[]; inputs: Record<string, unknown>; real?: () => { zone: any; ctx: any[]; inputs: Record<string, unknown>; config: unknown } };
// Nutzerprojekt (Leipziger Str., 17.12.2026), wenn die lokale Kopie der Bewertung vorliegt (nur lesend vom Server geholt, nicht im Repo)
const REAL = process.env.STAFFEL_REAL ?? '/private/tmp/claude-501/s/973239508763/scratchpad/neustadt.json';
function realCase(): ReturnType<NonNullable<Case['real']>> {
  const d = JSON.parse(fs.readFileSync(REAL, 'utf8'));
  const ref = JSON.parse(d.evaluation.reference_point) as [number, number];
  const R = 6378137, DEG = Math.PI / 180;
  const ll = (lon: number, lat: number) => ({ x: (lon - ref[0]) * DEG * R * Math.cos(ref[1] * DEG), y: (lat - ref[1]) * DEG * R });
  const ctx: any[] = [];
  for (const b of JSON.parse(d.project.context_buildings)) {
    if (b.hidden) continue;
    let n = 0;
    for (const p of b.parts ?? [b]) {
      let h = Number(p.height ?? b.height ?? 10) + Number(b.heightDelta ?? 0);
      const roof = (p.lod2?.surfaces ?? []).filter((x: any) => x.t === 'r').flatMap((x: any) => x.ring.filter((_: number, i: number) => i % 3 === 2));
      if (roof.length) { const e = Math.min(...roof), r = Math.max(...roof); if (r > e + 0.3) h = e + (r - e) / 3; }
      for (const poly of p.footprints ?? []) {
        const ring = Array.isArray(poly?.[0]?.[0]) ? poly[0] : poly;
        const pg = ring.map((q: number[]) => ll(q[0], q[1]));
        if (pg.length >= 3 && h > 0.5) ctx.push({ id: `${b.mapboxBuildingId ?? b.id}-${n++}`, polygon: pg, height: Math.max(0, h) });
      }
    }
  }
  const zone = JSON.parse(d.evaluation.plotra_objects).find((o: any) => o.type === 'zone');
  return { zone, ctx, inputs: JSON.parse(d.evaluation.generator_targets).zones[zone.id].inputs, config: JSON.parse(d.evaluation.config) };
}
const CASES: Case[] = [
  { name: '50 × 50 m, GFZ 2,8', poly: rect(50, 50), inputs: band(3, 7, 2.8) },
  { name: '80 × 25 m, GFZ 2,5', poly: rect(80, 25), inputs: band(3, 6, 2.5) },
  { name: '60 × 40 m, GFZ 3,0', poly: rect(60, 40), inputs: band(3, 7, 3) },
  { name: '40 × 30 m, GFZ 3,0', poly: rect(40, 30), inputs: band(3, 7, 3) },
  { name: 'Dreieck, GFZ 2,2', poly: DREIECK, inputs: band(4, 7, 2.2) },
  { name: 'L-Grundstück, GFZ 2,4', poly: LGRUND, inputs: band(4, 7, 2.4) },
  { name: '100 × 60 m, GFZ 2,5', poly: rect(100, 60), inputs: band(3, 7, 2.5) },
  { name: 'Trapez, GFZ 2,8', poly: TRAPEZ, inputs: band(3, 7, 2.8) },
  { name: 'Neustadt, GFZ 3,5', poly: NEUSTADT, rot: 35.52, streets: [8.3, 8.3, 8.4, 8.4, 20, 12.2, 0], inputs: band(5, 7, 3.5) },
  ...(fs.existsSync(REAL) ? [{ name: 'Leipziger Str. (Nutzerprojekt), GFZ 4,5', poly: NEUSTADT, inputs: { targetFloorAreaRatio: 4.5 }, real: realCase }] : []),
];
const SB = { setbackRules: { enabled: true, factor: 0.4, minDepth: 3, exemptAngleDeg: 75 } };

function run(c: Case, seed: number, auto: boolean) {
  const real = c.real?.();
  const zone = real ? real.zone : makeZone(c.poly, c.rot ?? 0, 'zone');
  if (c.streets) Object.assign(zone.properties, { streetHalfWidths: c.streets });
  const t0 = performance.now();
  const r = real
    ? generateOnParcel({ generativeZone: zone, inputs: { ...real.inputs, autoStaffel: auto } as never, plotraObjects: [], globalInputs: real.config, contextBuildings: real.ctx, seed, variation: 0.12 } as never)
    : generateOnParcel({ generativeZone: zone, inputs: { ...SB, ...c.inputs, autoStaffel: auto } as never, plotraObjects: [], seed, variation: seed > 1 ? 0.12 : 0 } as never);
  const ms = performance.now() - t0;
  const buildings = r.plotraObjects.filter((o): o is Building => o.type === 'building');
  const stats = computeStatistics(r.plotraObjects, real ? polygonArea(zone.footprint.polygon) : polygonArea(c.poly));
  const stat = (n: string) => stats.find((x) => x.name === n)?.value ?? 0;
  const check = scenarioSetbackCheck([...buildings, zone], undefined, real?.ctx);
  const solids = buildings.map((b) => {
    const s = buildingSolid(b);
    return (s?.parts ?? []).map((p) => ({ quad: p.quad, base: p.base ?? 0, height: p.height, staffel: (p.base ?? 0) > 0.01 }));
  });
  const ops = buildings.flatMap((b) => stackOps(b));
  const staffelUnits = buildings.reduce((a, b) => a + (staffelBlocks(b)?.blocks.reduce((t, s) => t + s.teilung.fields.length * s.floors.length, 0) ?? 0), 0);
  return {
    zone: worldZone(zone),
    solids,
    areas: check.areas.map((a) => ({ polygon: a.polygon, ok: a.ok, base: a.base ?? 0, height: a.height, street: !!a.notes?.includes('street'), parts: a.streetParts ?? [] })),
    middles: check.streetMiddles ?? [],
    streetNotes: check.notes,
    streetExcess: check.streetExcessArea,
    far: stat('FLOOR_AREA_RATIO'),
    gfa: stat('GFA'),
    apts: stat('NUMBER_OF_APTS'),
    violations: check.violations,
    staffel: ops.map((o) => (o.type === 'staffel' ? `Abschnitt ${(o.blocks ?? []).map((k) => k + 1).join(', ')}: ${o.depth.toFixed(2).replace('.', ',')} m ${(o.sides ?? []).join('+')}` : o.type)),
    staffelUnits,
    ms: Math.round(ms),
    messages: r.messages.map((m) => m.message),
    target: Number(c.inputs.targetFloorAreaRatio),
  };
}

const PAGE = `<!doctype html><html lang="de"><head><meta charset="utf-8"><title>Staffel im Generator – Vergleich</title>
<style>
  :root { --ink:#1d2421; --mute:#66706b; --line:#d9dfdb; --bg:#f6f7f5; --petrol:#1f5f61; --staffel:#e0a92e; }
  * { box-sizing:border-box } body { margin:0; font:14px/1.4 system-ui, sans-serif; color:var(--ink); background:var(--bg) }
  header { display:flex; gap:12px; align-items:center; padding:12px 16px; border-bottom:1px solid var(--line); background:#fff; flex-wrap:wrap }
  h1 { font-size:16px; margin:0 12px 0 0 } select,button { font:inherit; padding:6px 10px; border:1px solid var(--line); border-radius:8px; background:#fff }
  label { color:var(--mute) } .legend { margin-left:auto; display:flex; gap:12px; color:var(--mute); font-size:13px }
  .sw { display:inline-block; width:12px; height:12px; border-radius:3px; vertical-align:-2px; margin-right:4px }
  main { display:grid; grid-template-columns:1fr 1fr; gap:12px; padding:12px; height:calc(100vh - 58px) }
  section { background:#fff; border:1px solid var(--line); border-radius:16px; display:flex; flex-direction:column; overflow:hidden; min-height:0 }
  .head { padding:10px 14px; border-bottom:1px solid var(--line) } .head h2 { font-size:15px; margin:0 0 6px }
  .kpi { display:flex; gap:16px; flex-wrap:wrap; font-variant-numeric:tabular-nums } .kpi b { font-size:18px; display:block }
  .kpi span { color:var(--mute); font-size:12px } .better { color:#1f7a3a } .worse { color:#b3541e }
  .view { flex:1; min-height:0; position:relative } .view canvas { display:block; width:100%; height:100% }
  .notes { padding:8px 14px; border-top:1px solid var(--line); color:var(--mute); font-size:12px; max-height:90px; overflow:auto }
  .busy { position:absolute; inset:0; display:grid; place-items:center; color:var(--mute); background:rgba(255,255,255,.7) }
</style>
<script type="importmap">{ "imports": { "three": "/three/build/three.module.js", "three/addons/": "/three/examples/jsm/" } }</script>
</head><body>
<header><h1>Staffel im Generator · ohne / mit</h1>
  <label>Zone <select id="case"></select></label>
  <label>Seed <select id="seed"><option>1</option><option>2</option><option>3</option></select></label>
  <label><input type="checkbox" id="areas" checked> Abstandsflächen</label>
  <div class="legend"><span><i class="sw" style="background:#cfd8d3"></i>Regelgeschosse</span><span><i class="sw" style="background:var(--staffel)"></i>Staffelgeschoss</span><span><i class="sw" style="background:#7fb7b8"></i>Abstandsfläche</span><span><i class="sw" style="background:#d9534f"></i>Verstoß</span></div>
</header>
<main><section id="off"></section><section id="on"></section></main>
<script type="module">
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
const cases = await (await fetch('/api/cases')).json();
const sel = document.getElementById('case');
cases.forEach((n, i) => sel.add(new Option(n, i)));
const panes = {};
function pane(id, title) {
  const el = document.getElementById(id);
  el.innerHTML = '<div class="head"><h2>' + title + '</h2><div class="kpi"></div></div><div class="view"><div class="busy">rechnet …</div></div><div class="notes"></div>';
  const view = el.querySelector('.view');
  const renderer = new THREE.WebGLRenderer({ antialias: true });
  renderer.setPixelRatio(devicePixelRatio);
  view.prepend(renderer.domElement);
  const scene = new THREE.Scene(); scene.background = new THREE.Color('#ffffff');
  const cam = new THREE.PerspectiveCamera(35, 1, 1, 5000); cam.up.set(0, 0, 1);
  const ctl = new OrbitControls(cam, renderer.domElement);
  scene.add(new THREE.HemisphereLight(0xffffff, 0x8899aa, 1.6));
  const sun = new THREE.DirectionalLight(0xffffff, 1.6); sun.position.set(-60, -90, 140); scene.add(sun);
  const group = new THREE.Group(); scene.add(group);
  const resize = () => { const r = view.getBoundingClientRect(); renderer.setSize(r.width, r.height, false); cam.aspect = r.width / Math.max(1, r.height); cam.updateProjectionMatrix(); };
  new ResizeObserver(resize).observe(view);
  const loop = () => { requestAnimationFrame(loop); ctl.update(); renderer.render(scene, cam); }; loop();
  return panes[id] = { el, view, scene, cam, ctl, group, busy: el.querySelector('.busy') };
}
pane('off', 'Ohne Staffel'); pane('on', 'Mit Staffel (Vorgabe)');
// gemeinsame Kamera: Drehen links dreht rechts mit
let syncing = false;
for (const [a, b] of [['off', 'on'], ['on', 'off']]) panes[a].ctl.addEventListener('change', () => { if (syncing) return; syncing = true; panes[b].cam.position.copy(panes[a].cam.position); panes[b].ctl.target.copy(panes[a].ctl.target); panes[b].ctl.update(); syncing = false; });
const shape = (pts) => { const s = new THREE.Shape(); pts.forEach((p, i) => i ? s.lineTo(p.x, p.y) : s.moveTo(p.x, p.y)); return s; };
function prism(pts, z0, z1, mat) {
  const g = new THREE.ExtrudeGeometry(shape(pts), { depth: Math.max(0.01, z1 - z0), bevelEnabled: false });
  const m = new THREE.Mesh(g, mat); m.position.z = z0;
  const e = new THREE.LineSegments(new THREE.EdgesGeometry(g, 20), new THREE.LineBasicMaterial({ color: 0x3a4540, transparent: true, opacity: 0.55 })); e.position.z = z0;
  return [m, e];
}
const matReg = new THREE.MeshLambertMaterial({ color: '#cfd8d3' });
const matSt = new THREE.MeshLambertMaterial({ color: '#e0a92e' });
const matOk = new THREE.MeshBasicMaterial({ color: '#7fb7b8', transparent: true, opacity: 0.28, side: THREE.DoubleSide, depthWrite: false });
const matBad = new THREE.MeshBasicMaterial({ color: '#d9534f', transparent: true, opacity: 0.55, side: THREE.DoubleSide, depthWrite: false });
const matStreet = new THREE.MeshBasicMaterial({ color: '#3346a0', transparent: true, opacity: 0.45, side: THREE.DoubleSide, depthWrite: false });
function draw(p, d, other) {
  p.group.clear();
  const zl = new THREE.Line(new THREE.BufferGeometry().setFromPoints([...d.zone, d.zone[0]].map((v) => new THREE.Vector3(v.x, v.y, 0.05))), new THREE.LineBasicMaterial({ color: 0x1f5f61 }));
  p.group.add(zl);
  const ground = new THREE.Mesh(new THREE.ShapeGeometry(shape(d.zone)), new THREE.MeshBasicMaterial({ color: '#eef3ee' })); p.group.add(ground);
  for (const b of d.solids) for (const part of b) p.group.add(...prism(part.quad, part.base, part.height, part.staffel ? matSt : matReg));
  if (document.getElementById('areas').checked) for (const a of d.areas) {
    const m = new THREE.Mesh(new THREE.ShapeGeometry(shape(a.polygon)), a.ok ? matOk : matBad); m.position.z = 0.1 + (a.ok ? 0 : 0.05); p.group.add(m);
    for (const q of a.parts) { const s2 = new THREE.Mesh(new THREE.ShapeGeometry(shape(q)), matStreet); s2.position.z = 0.2; p.group.add(s2); }
  }
  if (document.getElementById('areas').checked && d.middles.length) {
    const g = new THREE.BufferGeometry().setFromPoints(d.middles.flatMap(([a, b]) => [new THREE.Vector3(a.x, a.y, 0.25), new THREE.Vector3(b.x, b.y, 0.25)]));
    const l = new THREE.LineSegments(g, new THREE.LineDashedMaterial({ color: 0x3346a0, dashSize: 3, gapSize: 1.2 })); l.computeLineDistances(); p.group.add(l);
  }
  const fmt = (v, n = 2) => Number(v).toLocaleString('de-DE', { minimumFractionDigits: n, maximumFractionDigits: n });
  const cls = (a, b, hi = true) => !other ? '' : Math.abs(a - b) < 1e-6 ? '' : (a > b) === hi ? 'better' : 'worse';
  const o = other;
  p.el.querySelector('.kpi').innerHTML =
    '<div><b class="' + cls(d.far, o?.far) + '">' + fmt(d.far) + '</b><span>GFZ (Ziel ' + fmt(d.target, 1) + ')</span></div>' +
    '<div><b class="' + cls(d.gfa, o?.gfa) + '">' + fmt(d.gfa, 0) + ' m²</b><span>BGF</span></div>' +
    '<div><b class="' + cls(d.apts, o?.apts) + '">' + d.apts + '</b><span>Wohnungen' + (d.staffelUnits ? ' (davon ' + d.staffelUnits + ' im Staffelgeschoss)' : '') + '</span></div>' +
    '<div><b class="' + (d.violations ? 'worse' : '') + '">' + d.violations + '</b><span>Verstöße</span></div>' +
    '<div><b class="' + cls(d.streetNotes, o?.streetNotes, false) + '">' + d.streetNotes + (d.streetNotes ? ' · ' + fmt(d.streetExcess, 0) + ' m²' : '') + '</b><span>über die Straßenmitte</span></div>' +
    '<div><b>' + (d.ms / 1000).toLocaleString('de-DE', { maximumFractionDigits: 2 }) + ' s</b><span>Rechenzeit</span></div>';
  p.el.querySelector('.notes').innerHTML = (d.staffel.length ? '<b>Staffeln:</b> ' + d.staffel.join(' · ') + '<br>' : '') + d.messages.join('<br>');
}
let first = true, ticket = 0;
async function load() {
  const t = ++ticket;
  const q = 'case=' + sel.value + '&seed=' + document.getElementById('seed').value;
  for (const id of ['off', 'on']) panes[id].busy.style.display = '';
  const [off, on] = await Promise.all([fetch('/api/run?' + q + '&auto=0').then((r) => r.json()), fetch('/api/run?' + q + '&auto=1').then((r) => r.json())]);
  if (t !== ticket) return;
  draw(panes.off, off, null); draw(panes.on, on, off);
  for (const id of ['off', 'on']) panes[id].busy.style.display = 'none';
  const xs = on.zone.map((v) => v.x), ys = on.zone.map((v) => v.y);
  const cx = (Math.min(...xs) + Math.max(...xs)) / 2, cy = (Math.min(...ys) + Math.max(...ys)) / 2, R = Math.max(Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys));
  if (first || true) { for (const id of ['off', 'on']) { const p = panes[id]; p.ctl.target.set(cx, cy, 8); p.cam.position.set(cx - 0.9 * R, cy - 1.3 * R, 1.1 * R); p.ctl.update(); } first = false; }
  window.__last = { off, on };
}
sel.onchange = load; document.getElementById('seed').onchange = load; document.getElementById('areas').onchange = () => { if (window.__last) { draw(panes.off, window.__last.off, null); draw(panes.on, window.__last.on, window.__last.off); } };
load();
</script></body></html>`;

const port = Number(process.env.PORT ?? 5199);
const cache = new Map<string, string>();
http
  .createServer((req, res) => {
    const url = new URL(req.url ?? '/', 'http://localhost');
    try {
      if (url.pathname === '/') {
        res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
        return res.end(PAGE);
      }
      if (url.pathname === '/api/cases') {
        res.writeHead(200, { 'content-type': 'application/json' });
        return res.end(JSON.stringify(CASES.map((c) => c.name)));
      }
      if (url.pathname === '/api/run') {
        const key = url.search;
        let body = cache.get(key);
        if (!body) {
          const c = CASES[Number(url.searchParams.get('case') ?? 0)] ?? CASES[0];
          body = JSON.stringify(run(c, Number(url.searchParams.get('seed') ?? 1), url.searchParams.get('auto') === '1'));
          cache.set(key, body);
        }
        res.writeHead(200, { 'content-type': 'application/json' });
        return res.end(body);
      }
      if (url.pathname.startsWith('/three/')) {
        const f = path.join(THREE_DIR, url.pathname.slice('/three/'.length));
        if (!f.startsWith(THREE_DIR) || !fs.existsSync(f)) {
          res.writeHead(404);
          return res.end();
        }
        res.writeHead(200, { 'content-type': 'text/javascript' });
        return res.end(fs.readFileSync(f));
      }
      res.writeHead(404);
      res.end();
    } catch (e) {
      res.writeHead(500, { 'content-type': 'text/plain' });
      res.end(String((e as Error).stack ?? e));
    }
  })
  .listen(port, () => console.log(`Staffel-Vergleich: http://localhost:${port}`));
