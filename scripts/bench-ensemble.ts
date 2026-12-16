// Ensemble-Suche (Dok. 121 §9 E1–E3, R4) auf den Prüffällen aus §9.9: Rollen, die besten Ensembles als Umrisse, Zeit – und je
// Fall ein Lageplan als SVG (links die Wahl des Generators, daneben die Ensembles).
// Aufruf: npx tsx scripts/bench-ensemble.ts [--svg=<ordner>] [--only=<name>] [--project=<darmstadt.json>]
// Nutzung (Dok. 125 Stufe 2): USE=office|hotel|student [VARIANT=1..3] – je Ort eine Zeile: Verstöße, GFZ, Räume im 1. OG, Rettungswege
import { mkdirSync, writeFileSync } from 'node:fs';
import { loadProject } from './projekt-laden.js';
import { freiraumPlan, freiraumNote, type PlanSpace } from './freiraumplan.js';
const eng: any = await import(process.env.ENGINE || '../packages/engine/src/index.js');
const arg = (k: string, d: string) => process.argv.find((x) => x.startsWith(`--${k}=`))?.slice(k.length + 3) ?? d;
const svgDir = arg('svg', '');
const planDir = arg('plan', '');
if (planDir) mkdirSync(planDir, { recursive: true });
const planRows: { name: string; free: number; mitte: PlanSpace | null; rand: number; randArea: number; sun: number }[] = [];
const only = arg('only', '');
if (svgDir) mkdirSync(svgDir, { recursive: true });
type P = { x: number; y: number };
const zone = (poly: P[], halves: number[], props: Record<string, unknown> = {}) => ({ id: 'z', type: 'zone', footprint: { type: 'polygon', polygon: poly }, transformation: { position: { x: 0, y: 0 }, rotation: 0 }, properties: { streetHalfWidths: halves, ...props } });
const R = (w: number, h: number): P[] => [{ x: -w / 2, y: -h / 2 }, { x: w / 2, y: -h / 2 }, { x: w / 2, y: h / 2 }, { x: -w / 2, y: h / 2 }];
const box = (x: number, y: number, w: number, h: number, height: number, id: string) => ({ id, polygon: [{ x, y }, { x: x + w, y }, { x: x + w, y: y + h }, { x, y: y + h }], height });
const row = (x0: number, x1: number, y: number, h: number, tag: string) => Array.from({ length: Math.floor((x1 - x0) / 20) }, (_, i) => box(x0 + i * 20, y, 18, 12, h, `${tag}${i}`));
const CASES: { name: string; zone: any; ctx: any[] }[] = [
  { name: 'rechteck-strasse-sued', zone: zone(R(100, 70), [10, 0, 0, 0]), ctx: [...row(-50, 50, 50, 15, 'n')] },
  // Brandwände an zwei Seiten: Nachbarhäuser stehen auf der West- und Ostgrenze
  { name: 'brandwaende', zone: zone(R(90, 60), [8, 0, 0, 0]), ctx: [box(-60, -30, 15, 60, 15, 'w'), box(45, -30, 15, 60, 15, 'o'), ...row(-40, 40, 42, 12, 'n')] },
  { name: 'eckgrundstueck', zone: zone(R(80, 60), [8, 6, 0, 0]), ctx: [...row(-40, 40, 40, 15, 'n')] },
  { name: 'tief-schmal', zone: zone(R(40, 110), [6, 0, 0, 0]), ctx: [...row(-80, -25, -40, 12, 'w')] },
  { name: 'l-foermig', zone: zone([{ x: 0, y: 0 }, { x: 110, y: 0 }, { x: 110, y: 45 }, { x: 50, y: 45 }, { x: 50, y: 100 }, { x: 0, y: 100 }], [8, 0, 0, 0, 0, 6]), ctx: [] },
  { name: 'trapez', zone: zone([{ x: -60, y: -40 }, { x: 60, y: -40 }, { x: 35, y: 40 }, { x: -45, y: 40 }], [6, 0, 6, 0]), ctx: [] },
  { name: 'spitze', zone: zone([{ x: 0, y: 0 }, { x: 90, y: 0 }, { x: 95, y: 60 }, { x: 67.7, y: 86.7 }], [0, 6, 10, 6]), ctx: [...row(0, 90, -30, 12, 'h')] },
  { name: 'klein', zone: zone(R(40, 30), [6, 0, 0, 0]), ctx: [...row(-20, 20, 25, 12, 'n')] },
  // weitere Grundstücksformen (Ziel 15.12.2026: jede Grundstücksform)
  { name: 'gross', zone: zone(R(180, 130), [10, 8, 0, 0]), ctx: [...row(-90, 90, 72, 15, 'n')] },
  { name: 'dreieck', zone: zone([{ x: 0, y: 0 }, { x: 120, y: 0 }, { x: 40, y: 95 }], [8, 0, 6]), ctx: [] },
  { name: 'fuenfeck', zone: zone([{ x: 0, y: 0 }, { x: 95, y: -10 }, { x: 120, y: 50 }, { x: 60, y: 95 }, { x: -10, y: 60 }], [8, 0, 6, 0, 0]), ctx: [] },
  { name: 'parallelogramm', zone: zone([{ x: 0, y: 0 }, { x: 110, y: 0 }, { x: 145, y: 75 }, { x: 35, y: 75 }], [8, 0, 6, 0]), ctx: [] },
  { name: 'lang-quer', zone: zone(R(170, 45), [8, 0, 0, 0]), ctx: [...row(-85, 85, 30, 12, 'n')] },
  // Prüffälle ohne Abstimmung (15.12.2026): neue Formen, an denen die Regeln nie geeicht wurden
  { name: 'sechseck', zone: zone([{ x: 0, y: 0 }, { x: 70, y: -12 }, { x: 125, y: 20 }, { x: 115, y: 80 }, { x: 45, y: 100 }, { x: -15, y: 55 }], [8, 6, 0, 0, 0, 0]), ctx: [] },
  { name: 'u-foermig', zone: zone([{ x: 0, y: 0 }, { x: 120, y: 0 }, { x: 120, y: 90 }, { x: 80, y: 90 }, { x: 80, y: 45 }, { x: 40, y: 45 }, { x: 40, y: 90 }, { x: 0, y: 90 }], [8, 0, 0, 0, 0, 0, 0, 0]), ctx: [box(45, 60, 30, 12, 9, 'm')] },
  { name: 'raute', zone: zone([{ x: 0, y: 0 }, { x: 100, y: 0 }, { x: 150, y: 85 }, { x: 50, y: 85 }], [8, 0, 0, 6]), ctx: [] },
  { name: 'rund', zone: zone(Array.from({ length: 10 }, (_, i) => ({ x: 55 * Math.cos((i * Math.PI) / 5 - Math.PI / 2), y: 55 * Math.sin((i * Math.PI) / 5 - Math.PI / 2) })), [8, 0, 0, 0, 0, 0, 0, 0, 0, 0]), ctx: [] },
  { name: 'streifen', zone: zone(R(200, 32), [8, 0, 0, 0]), ctx: [...row(-100, 100, 28, 10, 'n')] },
  { name: 'eck-schief', zone: zone([{ x: 0, y: 0 }, { x: 95, y: 0 }, { x: 70, y: 80 }, { x: -5, y: 70 }], [8, 6, 0, 0]), ctx: [...row(-5, 70, 85, 15, 'n'), box(-40, 0, 25, 60, 12, 'w')] },
  // zweite Runde ohne Eichung (15.12.2026)
  { name: 'vier-strassen', zone: zone(R(110, 80), [8, 6, 8, 6]), ctx: [] },
  { name: 'baulücke', zone: zone(R(28, 55), [8, 0, 0, 0]), ctx: [box(-30, -27.5, 16, 30, 15, 'w'), box(14, -27.5, 16, 30, 15, 'o'), ...row(-40, 40, 40, 12, 'n')] },
  { name: 'zwickel', zone: zone([{ x: 0, y: 0 }, { x: 150, y: 0 }, { x: 20, y: 70 }], [8, 6, 0]), ctx: [] },
  { name: 'siebeneck', zone: zone([{ x: 0, y: 0 }, { x: 60, y: -15 }, { x: 115, y: 5 }, { x: 130, y: 55 }, { x: 95, y: 95 }, { x: 30, y: 90 }, { x: -12, y: 45 }], [0, 8, 0, 0, 6, 0, 0]), ctx: [...row(30, 95, 105, 12, 'n')] },
  { name: 'keil-lang', zone: zone([{ x: 0, y: 0 }, { x: 160, y: 0 }, { x: 160, y: 60 }, { x: 0, y: 25 }], [8, 0, 0, 0]), ctx: [] },
  { name: 'innen-eck', zone: zone([{ x: 0, y: 0 }, { x: 100, y: 0 }, { x: 100, y: 40 }, { x: 45, y: 40 }, { x: 45, y: 95 }, { x: 0, y: 95 }], [0, 8, 0, 0, 0, 6]), ctx: [box(55, 50, 40, 12, 12, 'h')] },
  // Prüfrunde 15.12.2026 (ungesehen): Fahne, stumpfe Ecke, Z-Form, Halbrund, tiefes Trapez, Streifen mit Knick
  { name: 'fahne', zone: zone([{ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 10, y: 30 }, { x: 50, y: 30 }, { x: 50, y: 85 }, { x: -30, y: 85 }, { x: -30, y: 30 }, { x: 0, y: 30 }], [8, 0, 0, 0, 0, 0, 0, 0]), ctx: [box(-30, 2, 26, 22, 10, 'a'), box(16, 2, 30, 22, 10, 'b')] },
  { name: 'stumpf-eck', zone: zone([{ x: 0, y: 0 }, { x: 90, y: 0 }, { x: 90, y: 60 }, { x: 10, y: 60 }, { x: -35, y: 25 }], [8, 0, 0, 0, 6]), ctx: [box(95, 5, 14, 40, 15, 'o')] },
  { name: 'z-form', zone: zone([{ x: 0, y: 0 }, { x: 70, y: 0 }, { x: 70, y: 40 }, { x: 110, y: 40 }, { x: 110, y: 90 }, { x: 40, y: 90 }, { x: 40, y: 50 }, { x: 0, y: 50 }], [8, 0, 0, 0, 6, 0, 0, 0]), ctx: [] },
  { name: 'halbrund', zone: zone([{ x: -50, y: 0 }, { x: 50, y: 0 }, { x: 47.0, y: 17.1 }, { x: 38.3, y: 32.1 }, { x: 25.0, y: 43.3 }, { x: 8.7, y: 49.2 }, { x: -8.7, y: 49.2 }, { x: -25.0, y: 43.3 }, { x: -38.3, y: 32.1 }, { x: -47.0, y: 17.1 }], [8, 0, 0, 0, 0, 0, 0, 0, 0, 0]), ctx: [] },
  { name: 'trapez-tief', zone: zone([{ x: 0, y: 0 }, { x: 30, y: 0 }, { x: 75, y: 100 }, { x: -45, y: 100 }], [8, 0, 0, 0]), ctx: [box(36, 0, 16, 30, 12, 'o'), box(-22, 0, 16, 30, 12, 'w')] },
  { name: 'knick-streifen', zone: zone([{ x: 0, y: 0 }, { x: 80, y: 0 }, { x: 155, y: -27 }, { x: 167, y: 6 }, { x: 92, y: 33 }, { x: 0, y: 35 }], [8, 8, 0, 0, 0, 0]), ctx: [...row(0, 80, 50, 12, 'n')] },
];
const inputs: Record<string, unknown> = { setbackRules: { enabled: true, factor: 0.4, minDepth: 3 }, targetFloorAreaRatio: 1.6, averageNumberOfFloorsMin: 3, averageNumberOfFloorsMax: 7, ...(process.env.USE ? { use: process.env.USE } : {}) };
const useRun = process.env.USE ? { use: process.env.USE, variant: Number(process.env.VARIANT ?? 0) } : null;
const useMods = useRun ? { lodging: await import('../packages/engine/src/lodgingRooms.js'), office: await import('../packages/engine/src/officeRooms.js'), uses: await import('../packages/engine/src/uses.js') } : null;
type Run = { name: string; zone: any; ctx: any[]; req?: any };
const runs: Run[] = CASES.map((c) => ({ ...c }));
const proj = arg('project', '');
if (proj) {
  const p = loadProject(proj);
  runs.push({ name: 'projekt', zone: { ...p.zone, footprint: { type: 'polygon', polygon: p.zpoly } }, ctx: p.near, req: p.request });
}
// Durchklicken wie im Worker der App (CLICKS=1,2,3,4): je Ort die Plätze nacheinander in einem Prozess, Zeit je Klick
const clicks = process.env.CLICKS ? process.env.CLICKS.split(',').map(Number) : null;
if (clicks) {
  const tot = clicks.map(() => 0);
  const sig: string[] = [];
  for (const c of runs) {
    if (only && c.name !== only) continue;
    const ms = clicks.map((v, i) => {
      const t0 = performance.now();
      const seed = process.env.CLICK_SEED ? Number(process.env.CLICK_SEED) : i;
      const res = eng.generateOnParcel(c.req ? { ...c.req, inputs: { ...c.req.inputs, ...(process.env.USE ? { use: process.env.USE } : {}), ensembleVariant: v } } : { generativeZone: c.zone, inputs: { ...inputs, ensembleVariant: v }, plotraObjects: [], contextBuildings: c.ctx, seed, variation: process.env.CLICK_SEED ? 0 : 0.12, deferGarage: true });
      const t = performance.now() - t0;
      tot[i] += t;
      // Kennung des Ergebnisses (Häuser, BGF), damit gemerkte und frische Läufe vergleichbar sind
      if (process.env.CLICK_SEED) sig.push(res.plotraObjects.filter((o: any) => o.type === 'building').map((b: any) => Math.round(eng.buildingTotals(b).gfa ?? 0)).join(','));
      return Math.round(t);
    });
    console.log(`${c.name.padEnd(22)} ${ms.join(' / ')} ms${process.env.CLICK_SEED ? ` ${sig.splice(0).join(' | ')}` : ''}`);
  }
  console.log(`Mittel je Klick: ${tot.map((t) => Math.round(t / runs.length)).join(' / ')} ms`);
  process.exit(0);
}
// Nutzungsmix (Dok. 125 Stufe 4): MIX=office:40 → Wohnen 60 %, Büro 40 %; VARIANT = Angebotsplatz
if (process.env.MIX) {
  const [mu, ms] = process.env.MIX.split(':');
  const share = Number(ms ?? 40);
  const mixV = Number(process.env.VARIANT ?? 1);
  const U = await import('../packages/engine/src/uses.js');
  let bad = 0;
  for (const c of runs) {
    if (only && c.name !== only) continue;
    const t0 = performance.now();
    const mixIn = { use: undefined, useMix: [{ use: 'apartments', share: 100 - share }, { use: mu, share }], ensembleVariant: mixV };
    const req = c.req ? { ...c.req, inputs: { ...c.req.inputs, ...mixIn } } : { generativeZone: c.zone, inputs: { ...inputs, ...mixIn }, plotraObjects: [], contextBuildings: c.ctx, seed: 0, variation: 0, deferGarage: true };
    const res = eng.generateOnParcel(req);
    const ms2 = performance.now() - t0;
    const bs = res.plotraObjects.filter((o: any) => o.type === 'building');
    const zp: P[] = c.zone.footprint.polygon;
    const area = Math.abs(zp.reduce((s2, p, i, a) => s2 + p.x * a[(i + 1) % a.length].y - a[(i + 1) % a.length].x * p.y, 0) / 2);
    const gfa = bs.reduce((s2: number, b: any) => s2 + (eng.buildingTotals(b).gfa ?? 0), 0);
    const viol = res.messages.some((m: any) => /still violate the setback rules/.test(m.message));
    const w = new Map<string, number>();
    for (const b of bs) for (const u of U.floorUsesOf(b)) if (u.floor > 0) w.set(u.use, (w.get(u.use) ?? 0) + u.weight);
    const tot = [...w.values()].reduce((a, x) => a + x, 0) || 1;
    const sh = Math.round(((w.get(mu) ?? 0) / tot) * 100);
    const has = (b: any, f: (fn: string) => boolean) => U.floorUsesOf(b).some((u: any) => f(u.use));
    const off = bs.filter((b: any) => has(b, (fn) => fn === 'office'));
    const lod = bs.filter((b: any) => has(b, (fn) => fn === 'hotel' || fn === 'student'));
    const routes = [...(off.length ? U.officeFindings(off) : []), ...(lod.length ? U.lodgingFindings(lod) : [])].filter((f: any) => f.kind === 'route' || f.kind === 'stairs').length;
    const undet = bs.filter((b: any) => b.footprint.type === 'polyline' && b.detailing.type !== 'detailed').length;
    const note = (res.messages.find((m: any) => /^Composition/.test(m.message))?.message ?? '').replace(/^Composition (\d) of 4: /, 'P$1 ').replace(/\.$/, '');
    if (viol || undet || routes || Math.abs(sh - share) > 10 || Math.abs(gfa / area - 1.6) > 0.08) bad++;
    if (process.env.DETAIL) for (const b of bs) { const by: Record<string, number> = {}; for (const u of U.floorUsesOf(b)) by[u.use] = (by[u.use] ?? 0) + Math.round(u.weight); console.log('   ', b.footprint.type, b.detailing.type, (b.detailing.blocks ?? []).length, JSON.stringify(by)); }
    console.log(`${c.name.padEnd(22)} GFZ ${(gfa / area).toFixed(2)} ${viol ? 'VERSTOSS' : 'ok'} Häuser ${bs.length} ${mu} ${sh} % ohne Grundriss ${undet} Wege ${routes} ${note} ${Math.round(ms2)} ms`);
  }
  console.log(`auffällig: ${bad}`);
  process.exit(0);
}
for (const c of runs) {
  if (only && c.name !== only) continue;
  if (useRun && useMods) {
    const t0 = performance.now();
    const req = c.req ? { ...c.req, inputs: { ...c.req.inputs, use: useRun.use, ensembleVariant: useRun.variant } } : { generativeZone: c.zone, inputs: { ...inputs, ensembleVariant: useRun.variant }, plotraObjects: [], contextBuildings: c.ctx, seed: 0, variation: 0, deferGarage: true };
    const res = eng.generateOnParcel(req);
    const ms = performance.now() - t0;
    const bs = res.plotraObjects.filter((o: any) => o.type === 'building');
    const zp: P[] = c.zone.footprint.polygon;
    const area = Math.abs(zp.reduce((s, p, i, a) => s + p.x * a[(i + 1) % a.length].y - a[(i + 1) % a.length].x * p.y, 0) / 2);
    const gfa = bs.reduce((s: number, b: any) => s + (eng.buildingTotals(b).gfa ?? 0), 0);
    const viol = res.messages.some((m: any) => /still violate the setback rules/.test(m.message));
    const office = useRun.use === 'office';
    const rooms = bs.map((b: any) => b.detailing.type === 'detailed' ? [...(office ? useMods.office.officeBlockLayouts(b.detailing.meshDatas, 1) : useMods.lodging.lodgingBlockLayouts(b.detailing.meshDatas, 1)).values()].reduce((s: number, L: any) => s + L.rooms.length, 0) : 0);
    // Zimmer bzw. Arbeitsplätze über alle Geschosse (Räume im 1. OG hängen an der Geschosszahl der gewählten Komposition)
    const guests = office ? 0 : bs.reduce((s: number, b: any) => s + ((b.detailing.meshDatas ?? []) as any[]).filter((m) => m.properties?.type === 'room' && (m.properties.unitTypeName === 'Room' || m.properties.unitTypeName === 'Room-BF')).length, 0);
    const routes = (office ? useMods.uses.officeFindings(bs) : useMods.uses.lodgingFindings(bs)).filter((f: any) => f.kind === 'route' || f.kind === 'stairs').length;
    const ens = res.messages.find((m: any) => /Urban design variant/.test(m.message)) ? ' Kopf' : '';
    console.log(`${c.name.padEnd(22)} GFZ ${(gfa / area).toFixed(2)} ${viol ? 'VERSTOSS' : 'ok'} Häuser ${bs.length} [${bs.map((b: any) => (b.footprint.type === 'polygon' ? 'V' : `${b.footprint.points.length - 1}S`)).join(' ')}] Tiefe ${bs.map((b: any) => (b.footprint.type === 'polygon' ? '–' : Number(b.footprint.width ?? 0).toFixed(1))).join('/')}${ens} Räume ${rooms.join('/')} Zimmer ${guests} ohne Grundriss ${rooms.filter((r: number) => r === 0).length} Wege ${routes} ${ms.toFixed(0)} ms`);
    continue;
  }
  const got: { zone: P[]; r: any; g: any }[] = [];
  eng.setEnsembleSink((z: P[], r: any, g: any) => got.push({ zone: z, r, g }));
  // Nordrichtung im Zonenrahmen (Freiraumplan, Sonne): aus dem Grundstückskontext der Zone
  let northLocal: P | undefined;
  eng.setSiteContextSink?.((sc: any) => { northLocal ??= { x: -sc.sun.south.x, y: -sc.sun.south.y }; });
  const t0 = performance.now();
  const res = eng.generateOnParcel(c.req ?? { generativeZone: c.zone, inputs, plotraObjects: [], contextBuildings: c.ctx, seed: 0, variation: 0, deferGarage: true });
  const tAll = performance.now() - t0;
  eng.setEnsembleSink(null);
  eng.setSiteContextSink?.(null);
  const t1 = performance.now();
  eng.generateOnParcel(c.req ?? { generativeZone: c.zone, inputs, plotraObjects: [], contextBuildings: c.ctx, seed: 0, variation: 0, deferGarage: true });
  const tGen = performance.now() - t1;
  const bs = res.plotraObjects.filter((o: any) => o.type === 'building');
  const zonePoly: P[] = c.zone.footprint.polygon;
  const area = Math.abs(zonePoly.reduce((s, p, i, a) => s + p.x * a[(i + 1) % a.length].y - a[(i + 1) % a.length].x * p.y, 0) / 2);
  const gfa = bs.reduce((s: number, b: any) => s + (eng.buildingTotals(b).gfa ?? 0), 0);
  for (const { r, g } of got) {
    const roles = r.roles.map((x: any) => x.id).join(' ');
    console.log(`\n${c.name}: Generator GFZ ${(gfa / area).toFixed(2)} [${bs.map((b: any) => (b.footprint.type === 'polygon' ? 'Vieleck' : `${b.footprint.points.length - 1}S`)).join(' ')}] ${tGen.toFixed(0)} ms · Suche ${r.stats.ms.toFixed(0)} ms (${r.stats.states} Zustände, ${r.stats.candidates} Kandidaten, Geschosse ${r.stats.levels.join('/')})`);
    console.log(`  Rollen: ${roles}`);
    const gtop = Object.entries(g.detail as Record<string, number>).filter(([, v]) => v > 0.001).sort((a, b) => b[1] - a[1]).slice(0, 5).map(([k, v]) => `${k} ${v.toFixed(3)}`).join(', ');
    console.log(`  G ${g.score.toFixed(3)} bisherige Suche [${g.buildings.map((b: any) => b.shape).join(' ')}] · ${gtop}${g.detail.spaces ? ` · Räume ${g.detail.spaces}` : ''}`);
    for (const e of r.ensembles) {
      const top = Object.entries(e.detail as Record<string, number>).filter(([, v]) => v > 0.001).sort((a, b) => b[1] - a[1]).slice(0, Number(process.env.TOPN ?? 5)).map(([k, v]) => `${k} ${v.toFixed(3)}`).join(', ');
      console.log(`  ${e.score.toFixed(3)} GFZ ${(e.gfa / area).toFixed(2)} · ${e.houses.map((h: any) => `${h.role.kind}/${h.kind}×${h.floors}${h.area ? `(${h.area.toFixed(0)})` : ''}`).join(' + ')} · ${top}${e.detail.spaces ? ` · Räume ${e.detail.spaces}` : ''}`);
    }
  }
  // Freiraumplan (Dok. 121 §12.25): Platz 1 gemessen, unabhängig von der Bewertung
  if (planDir && got.length && got[0].r.ensembles.length) {
    const e = got[0].r.ensembles[0];
    let streets = got[0].r.roles.filter((x: any) => x.edge && x.kind === 'street').map((x: any) => ({ a: x.edge.a, b: x.edge.b }));
    // ohne Straßenrolle (Fahnenstiel: Ecke statt Straße) zählen die Kanten mit Straßenbreite
    const halves: number[] | undefined = c.zone?.properties?.streetHalfWidths;
    const zp: P[] | undefined = c.zone?.footprint?.polygon;
    if (!streets.length && halves && zp) streets = zp.flatMap((a, i) => (halves[i] > 0 ? [{ a, b: zp[(i + 1) % zp.length] }] : []));
    const ctx = c.req ? [] : c.ctx.map((n: any) => ({ polygon: n.polygon, height: n.height }));
    const tFp = performance.now();
    const pl = freiraumPlan(got[0].zone, streets, e.houses.map((h: any) => ({ bars: h.bars, floors: h.floors })), ctx, { title: `${c.name}, GFZ ${(e.gfa / area).toFixed(2)}`, ...(northLocal ? { north: northLocal } : {}) });
    writeFileSync(`${planDir}/${c.name}.svg`, pl.svg);
    // Nachwahl-Probe: Freiraumnote der Plätze 1–3
    const notes = got[0].r.ensembles.slice(0, 3).map((x: any, i: number) => { if (i === 0) return freiraumNote(pl); const alt = freiraumPlan(got[0].zone, streets, x.houses.map((h: any) => ({ bars: h.bars, floors: h.floors })), ctx, { title: `${c.name} Platz ${i + 1}, GFZ ${(x.gfa / area).toFixed(2)}`, ...(northLocal ? { north: northLocal } : {}) }); if (process.env.ALTPLAN) writeFileSync(`${planDir}/${c.name}-p${i + 1}.svg`, alt.svg); return freiraumNote(alt); });
    console.log(`  Freiraumnote Platz 1–3: ${notes.join(' / ')} · Score ${got[0].r.ensembles.slice(0, 3).map((x: any) => x.score.toFixed(3)).join(' / ')}`);
    const m = pl.spaces.find((x) => x.kind === 'mitte');
    const gard = pl.spaces.filter((x) => x.kind !== 'vorzone');
    const sun = gard.reduce((t, x) => t + x.sun2h * x.area, 0) / Math.max(1, gard.reduce((t, x) => t + x.area, 0));
    const rand = pl.spaces.filter((x) => x.kind === 'rand');
    console.log(`  Freiraum: ${Math.round((pl.free / pl.zoneArea) * 100)} % frei · Mitte ${m ? `${Math.round(m.area)} m² Ø ${Math.round(m.dia)} m Fassung ${Math.round(m.framed * 100)} % Sonne ${Math.round(m.sun2h * 100)} %` : '–'} · Randräume ${rand.length} (${Math.round(rand.reduce((t, x) => t + x.area, 0))} m²) · Gärten ≥ 2 h Sonne ${Math.round(sun * 100)} % · Wege ${pl.access.reached}/${pl.access.streets}${pl.access.gates ? ` (${pl.access.gates} Durchgang EG)` : ""} · Gärten ${Math.round(pl.uses.gardens)} m² Spiel ${Math.round(pl.uses.play)} m² Bäume ${pl.uses.trees} WE ${pl.uses.units} Müll ${pl.uses.bins}+${pl.uses.binsIn} Mulde ${Math.round(pl.uses.swale)}/${Math.round(pl.uses.swaleNeed)} FW ${pl.uses.fire}/${pl.uses.fireOk} Hofwege ${pl.uses.hofWege} Idee ${pl.idea.title} (${Math.round(performance.now() - tFp)} ms)`);
    planRows.push({ name: c.name, free: pl.free / pl.zoneArea, mitte: m ?? null, rand: rand.length, randArea: rand.reduce((t, x) => t + x.area, 0), sun });
  }
  if (svgDir && got.length) {
    const z: P[] = got[0].zone;
    const xs = z.map((p) => p.x), ys = z.map((p) => p.y);
    const [x0, x1, y0, y1] = [Math.min(...xs) - 20, Math.max(...xs) + 20, Math.min(...ys) - 20, Math.max(...ys) + 20];
    const W = x1 - x0, Hh = y1 - y0;
    const panels: string[] = [];
    const panel = (k: number, title: string, body: string) => {
      const ox = (k % 2) * (W + 4), oy = Math.floor(k / 2) * (Hh + 4);
      const Pt = (p: P) => `${(p.x - x0 + ox).toFixed(1)},${(y1 - p.y + oy).toFixed(1)}`;
      return { Pt, svg: `<text x="${ox + 2}" y="${oy + 5}" font-size="4" font-family="sans-serif">${title}</text>${body}` };
    };
    const ens = got[0].r.ensembles;
    const base = (Pt: (p: P) => string) => {
      const out: string[] = [];
      // Nachbarn im Zonenrahmen sind im Ergebnis nicht verfügbar: nur bei unverdrehten Fällen (Prüffälle) zeichnen
      if (!c.req) for (const n of c.ctx) out.push(`<polygon points="${n.polygon.map(Pt).join(' ')}" fill="#ddd" stroke="#aaa" stroke-width="0.3"/>`);
      out.push(`<polygon points="${z.map(Pt).join(' ')}" fill="none" stroke="#888" stroke-width="0.5" stroke-dasharray="2 1"/>`);
      for (const e of got[0].r.roles) if (e.edge && e.kind === 'street') out.push(`<line x1="${Pt(e.edge.a).split(',')[0]}" y1="${Pt(e.edge.a).split(',')[1]}" x2="${Pt(e.edge.b).split(',')[0]}" y2="${Pt(e.edge.b).split(',')[1]}" stroke="#c00" stroke-width="1"/>`);
      for (const e of got[0].r.roles) if (e.edge && e.kind === 'firewall') out.push(`<line x1="${Pt(e.edge.a).split(',')[0]}" y1="${Pt(e.edge.a).split(',')[1]}" x2="${Pt(e.edge.b).split(',')[0]}" y2="${Pt(e.edge.b).split(',')[1]}" stroke="#333" stroke-width="1.5"/>`);
      return out.join('');
    };
    {
      const p0 = panel(0, `bisher ${got[0].g.score.toFixed(3)} GFZ ${(gfa / area).toFixed(2)}`, '');
      const parts: string[] = [];
      for (const b of got[0].g.buildings) for (const pt of b.parts) parts.push(`<polygon points="${pt.quad.map(p0.Pt).join(' ')}" fill="#888" fill-opacity="0.6"/>`);
      if (false)
        for (const b of bs) {
          const pos = b.transformation.position, f = b.footprint, r = ((b.transformation.rotation ?? 0) * Math.PI) / 180;
          const w = (q: P) => ({ x: q.x * Math.cos(r) - q.y * Math.sin(r) + pos.x, y: q.x * Math.sin(r) + q.y * Math.cos(r) + pos.y });
          if (f.type === 'polygon') parts.push(`<polygon points="${f.polygon.map(w).map(p0.Pt).join(' ')}" fill="#888" fill-opacity="0.6"/>`);
          else parts.push(`<polyline points="${f.points.map(w).map(p0.Pt).join(' ')}" fill="none" stroke="#888" stroke-opacity="0.6" stroke-width="${f.width}" stroke-linejoin="miter"/>`);
        }
      panels.push(p0.svg + base(p0.Pt) + parts.join(''));
    }
    const COL: Record<string, string> = { head: '#c2410c', street: '#1d4ed8', corner: '#7c3aed', firewall: '#334155', fill: '#059669' };
    ens.forEach((e: any, k: number) => {
      const p = panel(k + 1, `#${k + 1} ${e.score.toFixed(3)} GFZ ${(e.gfa / area).toFixed(2)}`, '');
      // je Körper die Tiefe (Mitte), je Haus die Geschosse (an der Mittellinie)
      const parts = e.houses.flatMap((h: any) => h.bars.map((q: P[], bi: number) => {
        const c = q.reduce((s0: P, pt: P) => ({ x: s0.x + pt.x / q.length, y: s0.y + pt.y / q.length }), { x: 0, y: 0 });
        const [cx, cy] = p.Pt(c).split(',');
        const w = h.widths?.[bi];
        const depth = w != null ? `<text x="${cx}" y="${cy}" font-size="3" font-family="sans-serif" text-anchor="middle" dominant-baseline="middle" fill="#111">${String(w).replace('.', ',')} m</text>` : '';
        const fl = bi === 0 ? `<text x="${p.Pt(h.points[0] ?? q[0]).split(',')[0]}" y="${p.Pt(h.points[0] ?? q[0]).split(',')[1]}" font-size="2.6" font-family="sans-serif" fill="#333">${h.floors} G</text>` : '';
        return `<polygon points="${q.map(p.Pt).join(' ')}" fill="${COL[h.role.kind]}" fill-opacity="0.55" stroke="${COL[h.role.kind]}" stroke-width="0.3"/>${depth}${fl}`;
      }));
      panels.push(p.svg + base(p.Pt) + parts.join(''));
    });
    const rows = Math.ceil((1 + ens.length) / 2);
    writeFileSync(`${svgDir}/${c.name}.svg`, `<svg xmlns="http://www.w3.org/2000/svg" width="${2 * (W + 4) * 4}" height="${rows * (Hh + 4) * 4}" viewBox="0 0 ${2 * (W + 4)} ${rows * (Hh + 4)}"><rect width="100%" height="100%" fill="#fff"/>${panels.join('')}</svg>`);
  }
}
if (planDir && planRows.length) {
  const pc = (x: number) => `${Math.round(x * 100)} %`;
  const lines = ['| Fall | frei | Mitte m² | Ø Kreis | Fassung | Sonne Mitte | Randräume | Gärten ≥ 2 h |', '|---|---|---|---|---|---|---|---|'];
  for (const r of planRows) lines.push(`| ${r.name} | ${pc(r.free)} | ${r.mitte ? Math.round(r.mitte.area) : '–'} | ${r.mitte ? Math.round(r.mitte.dia) + ' m' : '–'} | ${r.mitte ? pc(r.mitte.framed) : '–'} | ${r.mitte ? pc(r.mitte.sun2h) : '–'} | ${r.rand} (${Math.round(r.randArea)} m²) | ${pc(r.sun)} |`);
  writeFileSync(`${planDir}/freiraum.md`, lines.join('\n') + '\n');
}
