// Prüflauf Komposition (Dok. 121): Generator auf echten Zonen (Projektauszug aus staging als JSON, nicht im Repo) –
// Laufzeit, gewählte Formen, Abstand zur Grenze. Aufruf: npx tsx scripts/bench-komposition.ts <auszug.json> [--runs=5] [--seeds=1,2,3]
import { readFileSync, writeFileSync } from 'node:fs';
// ENGINE=<Pfad zu packages/engine/src/index.ts> misst einen anderen Stand (z. B. die Basis in einem zweiten Worktree)
const eng = (await import(process.env.ENGINE || '../packages/engine/src/index.js')) as typeof import('../packages/engine/src/index.js');
const { generateOnParcel, buildingTotals } = eng;
// Grundstückskontext (Dok. 121 §11, R1): Zeit von S0 und Kurzfassung; ältere Stände haben ihn nicht
const siteMs: number[] = [];
let siteText = '';
eng.setSiteContextSink?.((c) => { siteMs.push(c.ms); siteText = eng.describeSiteContext(c); });

const file = process.argv[2];
if (!file) throw new Error('Auszug fehlt');
const arg = (k: string, d: string) => process.argv.find((x) => x.startsWith(`--${k}=`))?.slice(k.length + 3) ?? d;
const runs = Number(arg('runs', '3'));
const seeds = arg('seeds', '0').split(',').map(Number);
const j = JSON.parse(readFileSync(file, 'utf8'));
const ev = j.evaluation;
const ref = JSON.parse(ev.reference_point) as [number, number];
const objs = JSON.parse(ev.plotra_objects) as any[];
const zone = objs.find((o) => o.type === 'zone');
const R = 6378137, DEG = Math.PI / 180;
const loc = (lon: number, lat: number) => ({ x: (lon - ref[0]) * DEG * R * Math.cos(ref[1] * DEG), y: (lat - ref[1]) * DEG * R });
const ctx: { id: string; polygon: { x: number; y: number }[]; height: number }[] = [];
for (const b of JSON.parse(j.project.context_buildings) as any[]) {
  if (b.hidden) continue;
  const parts = b.parts?.length ? b.parts : [b];
  let n = 0;
  for (const p of parts) {
    const h = Number(p.height ?? b.height ?? 10) + Number(b.heightDelta ?? 0);
    let eaves = h;
    const roof = (p.lod2?.surfaces ?? []).filter((s: any) => s.t === 'r').flatMap((s: any) => s.ring.filter((_: number, i: number) => i % 3 === 2));
    if (roof.length) { const lo = Math.min(...roof), hi = Math.max(...roof); if (hi > lo + 0.3) eaves = lo + (hi - lo) / 3; }
    for (const poly of p.footprints ?? []) {
      const ring = Array.isArray(poly?.[0]?.[0]) ? poly[0] : poly;
      if (!Array.isArray(ring) || ring.length < 3 || h <= 0.5) continue;
      ctx.push({ id: `${b.mapboxBuildingId ?? b.id}-${n++}`, polygon: ring.map((q: number[]) => loc(q[0], q[1])), height: Math.max(0, eaves) });
    }
  }
}
const zpos = zone.transformation.position;
// Zonenrahmen wie toWorldFn im Generator: Lage + Drehung (Grad, gegen den Uhrzeigersinn)
const rot = (p: any, deg: number) => { const r = (deg * Math.PI) / 180; return { x: p.x * Math.cos(r) - p.y * Math.sin(r), y: p.x * Math.sin(r) + p.y * Math.cos(r) }; };
const zpoly = zone.footprint.polygon.map((p: any) => { const q = rot(p, zone.transformation.rotation ?? 0); return { x: q.x + zpos.x, y: q.y + zpos.y }; });
const near = ctx.filter((c) => c.polygon.some((p) => zpoly.some((q: any) => Math.hypot(p.x - q.x, p.y - q.y) < 150)));
const inputs = JSON.parse(ev.generator_targets).zones[zone.id].inputs;
const cfg = JSON.parse(ev.config);
console.log(`Zone ${zone.properties.name}: ${zpoly.length} Ecken, Nachbarn ${near.length}/${ctx.length}`);
for (const seed of seeds) {
  const times: number[] = [];
  let res: any = null;
  for (let r = 0; r < runs; r++) {
    const t0 = performance.now();
    res = generateOnParcel({ generativeZone: zone, inputs, plotraObjects: objs.filter((o) => o.type !== 'building'), globalInputs: cfg, contextBuildings: near, seed, variation: seed ? 0.12 : 0, deferGarage: true } as any);
    times.push(performance.now() - t0);
  }
  times.sort((a, b) => a - b);
  const bs = (res.plotraObjects ?? res.objects ?? []).filter((o: any) => o.type === 'building');
  const shapes = bs.map((b: any) => b.properties?.shape ?? b.footprint?.type).join(' ');
  const gfa = bs.reduce((s: number, b: any) => s + (buildingTotals(b).gfa ?? 0), 0);
  const area = Math.abs(zpoly.reduce((s: number, p: any, i: number) => { const q = zpoly[(i + 1) % zpoly.length]; return s + p.x * q.y - q.x * p.y; }, 0) / 2);
  if (process.argv.includes('--detail')) for (const b of bs) { const fl = b.detailing?.floors?.length ?? b.detailing?.storeys?.length ?? '?'; console.log(`  ${b.footprint.type} pos ${b.transformation.position.x.toFixed(0)},${b.transformation.position.y.toFixed(0)} G ${fl} BGF ${(buildingTotals(b).gfa ?? 0).toFixed(0)}`); }
  console.log(`  BGF ${gfa.toFixed(0)} / Ziel ${(inputs.targetFloorAreaRatio * area).toFixed(0)} (GFZ ${(gfa / area).toFixed(2)})`);
  if (siteText) {
    const built = siteMs.filter((x) => x > 0);
    console.log(`  Kontext S0: ${built.length ? built.map((x) => x.toFixed(2)).join('/') : '–'} ms gebaut, ${siteMs.length - built.length}× gemerkt · ${siteText}`);
    siteMs.length = 0;
  }
  const st = (eng as any).siteStats;
  if (st) { console.log(`  Lage S1: ${st.computed}× gerechnet (${st.ms.toFixed(1)} ms), ${st.skipped}× gespart`); st.computed = 0; st.skipped = 0; st.ms = 0; }
  console.log(`seed ${seed}: Median ${times[Math.floor(times.length / 2)].toFixed(0)} ms (min ${times[0].toFixed(0)}) · ${bs.length} Gebäude [${shapes}] · Meldungen: ${(res.messages ?? []).map((m: any) => m.message).join(" | ")}`);
}
// --svg=<datei>: Zone, Nachbarn und Gebäude des letzten Laufs (seed wie zuletzt) als Lageplan
const svgOut = arg('svg', '');
if (svgOut) {
  const res: any = generateOnParcel({ generativeZone: zone, inputs, plotraObjects: objs.filter((o) => o.type !== 'building'), globalInputs: cfg, contextBuildings: near, seed: seeds[seeds.length - 1], variation: seeds[seeds.length - 1] ? 0.12 : 0, deferGarage: true } as any);
  const xs = zpoly.map((p: any) => p.x), ys = zpoly.map((p: any) => p.y);
  const [x0, x1, y0, y1] = [Math.min(...xs) - 30, Math.max(...xs) + 30, Math.min(...ys) - 30, Math.max(...ys) + 30];
  const P = (p: any) => `${(p.x - x0).toFixed(1)},${(y1 - p.y).toFixed(1)}`;
  const parts: string[] = [];
  for (const c of near) parts.push(`<polygon points="${c.polygon.map(P).join(' ')}" fill="#ccc" stroke="#999" stroke-width="0.3"/>`);
  parts.push(`<polygon points="${zpoly.map(P).join(' ')}" fill="none" stroke="#c00" stroke-width="0.6"/>`);
  for (const b of (res.plotraObjects ?? []).filter((o: any) => o.type === 'building')) {
    const pos = b.transformation.position, f = b.footprint;
    const w = (q: any) => { const r = rot(q, b.transformation.rotation ?? 0); return { x: r.x + pos.x, y: r.y + pos.y }; };
    if (f.type === 'polygon') parts.push(`<polygon points="${f.polygon.map(w).map(P).join(' ')}" fill="#2a7" fill-opacity="0.6" stroke="#063" stroke-width="0.4"/>`);
    else parts.push(`<polyline points="${f.points.map(w).map(P).join(' ')}" fill="none" stroke="#27a" stroke-opacity="0.6" stroke-width="${f.width}" stroke-linejoin="miter"/>`);
  }
  writeFileSync(svgOut, `<svg xmlns="http://www.w3.org/2000/svg" width="${(x1 - x0) * 5}" height="${(y1 - y0) * 5}" viewBox="0 0 ${x1 - x0} ${y1 - y0}"><rect width="100%" height="100%" fill="#fff"/>${parts.join('')}</svg>`);
}
if (process.argv.includes('--detail')) {
  const n = zpoly.length;
  for (let i = 0; i < n; i++) {
    const a = zpoly[(i - 1 + n) % n], b = zpoly[i], c = zpoly[(i + 1) % n];
    const u = Math.atan2(a.y - b.y, a.x - b.x), v = Math.atan2(c.y - b.y, c.x - b.x);
    let ang = Math.abs(((u - v) * 180) / Math.PI); if (ang > 180) ang = 360 - ang;
    console.log(`Ecke ${i}: ${ang.toFixed(0)}°, Seite ${i}→${(i + 1) % n}: ${Math.hypot(c.x - b.x, c.y - b.y).toFixed(1)} m, Straße ${zone.properties.streetHalfWidths?.[i] ?? '-'}`);
  }
  const res: any = generateOnParcel({ generativeZone: zone, inputs, plotraObjects: objs.filter((o) => o.type !== 'building'), globalInputs: cfg, contextBuildings: near, seed: 0, variation: 0, deferGarage: true, trace: true } as any);
  console.log(Object.keys(res).join(','));
  console.log(JSON.stringify(res.messages ?? res.warnings ?? []).slice(0, 800));
  const tr = res.trace?.[0];
  if (tr && process.argv.includes('--spur')) for (const e of (tr.entries ?? []).slice(0, 25)) console.log('  spur', JSON.stringify(Object.fromEntries(Object.entries(e).filter(([k]) => !['buildings', 'parts', 'layout'].includes(k)))).slice(0, 260));
  if (tr) { const forms = new Map<string, number>(); for (const e of tr.entries ?? tr.layouts ?? []) forms.set(e.shapes.join('+'), Math.min(forms.get(e.shapes.join('+')) ?? Infinity, e.violations)); console.log('Spur', [...forms].map(([k, v]) => `${k}:${v}`).join(' ')); console.log(Object.keys(tr).join(',')); }
}
if (process.argv.includes('--edges')) {
  const n = zpoly.length;
  for (let i = 0; i < n; i++) {
    const a = zpoly[i], b = zpoly[(i + 1) % n];
    const L = Math.hypot(b.x - a.x, b.y - a.y), ex = (b.x - a.x) / L, ey = (b.y - a.y) / L;
    const hits: string[] = [];
    for (const c of near) {
      const m = c.polygon.length;
      let cover = 0, dmin = Infinity;
      for (let k = 0; k < m; k++) {
        const p = c.polygon[k], q = c.polygon[(k + 1) % m];
        const dp = Math.abs((p.x - a.x) * ey - (p.y - a.y) * ex), dq = Math.abs((q.x - a.x) * ey - (q.y - a.y) * ex);
        dmin = Math.min(dmin, dp, dq);
        if (dp < 1.5 && dq < 1.5) { const s0 = (p.x - a.x) * ex + (p.y - a.y) * ey, s1 = (q.x - a.x) * ex + (q.y - a.y) * ey; cover += Math.max(0, Math.min(L, Math.max(s0, s1)) - Math.max(0, Math.min(s0, s1))); }
      }
      if (cover > 2) hits.push(`${c.id} ${cover.toFixed(1)} m h=${c.height.toFixed(1)}`);
    }
    console.log(`Seite ${i} (${L.toFixed(1)} m, Straße ${zone.properties.streetHalfWidths?.[i] ?? '-'}): ${hits.join('; ') || 'keine Grenzbebauung'}`);
  }
}
