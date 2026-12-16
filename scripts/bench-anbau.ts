// Laufzeit-Prüffälle Dok. 121 (synthetisch, ohne Auszug): Rechteck mit Brandwand-Nachbar, Rechteck frei, spitze Ecke (Kopf, K2),
// Mickten-ähnliches Trapez.
// Aufruf: [ENGINE=…/src/index.ts] npx tsx scripts/bench-anbau.ts [--runs=7]
const { generateOnParcel } = (await import(process.env.ENGINE || '../packages/engine/src/index.js')) as typeof import('../packages/engine/src/index.js');
const runs = Number(process.argv.find((x) => x.startsWith('--runs='))?.slice(7) ?? '7');
const zone = (poly: { x: number; y: number }[], halves: number[]) => ({ id: 'z', type: 'zone', footprint: { type: 'polygon', polygon: poly }, transformation: { position: { x: 0, y: 0 }, rotation: 0 }, properties: { isLocked: true, isVisible: true, type: 'generative-zone', name: 'z', streetHalfWidths: halves } });
const R = (w: number, h: number) => [{ x: -w / 2, y: -h / 2 }, { x: w / 2, y: -h / 2 }, { x: w / 2, y: h / 2 }, { x: -w / 2, y: h / 2 }];
const firewall = [{ id: 'n', polygon: [{ x: -50, y: 35.2 }, { x: 50, y: 35.2 }, { x: 50, y: 47 }, { x: -50, y: 47 }], height: 16 }, { id: 'w', polygon: [{ x: -62, y: -35 }, { x: -50.2, y: -35 }, { x: -50.2, y: 35 }, { x: -62, y: 35 }], height: 13 }];
const CASES = [
  { name: 'rechteck-brandwand', zone: zone(R(100, 70), [7.5, 0, 0, 0]), ctx: firewall },
  { name: 'rechteck-frei', zone: zone(R(100, 70), [7.5, 0, 0, 0]), ctx: firewall.map((c) => ({ ...c, polygon: c.polygon.map((p) => ({ x: p.x * 1.08, y: p.y * 1.12 })) })) },
  // spitze Ecke 52° (Dok. 121 K2: Kopf), Darmstadt-ähnlich
  { name: 'spitze', zone: zone([{ x: 0, y: 0 }, { x: 90, y: 0 }, { x: 95, y: 60 }, { x: 67.7, y: 86.7 }], [0, 6, 10, 6]), ctx: [] },
  { name: 'trapez', zone: zone([{ x: -60, y: -40 }, { x: 60, y: -40 }, { x: 35, y: 40 }, { x: -45, y: 40 }], [6, 0, 6, 0]), ctx: [] },
];
const inputs = { setbackRules: { enabled: true, factor: 0.4, minDepth: 3 }, targetFloorAreaRatio: 1.8, averageNumberOfFloorsMin: 4, averageNumberOfFloorsMax: 7 };
for (const c of CASES) for (const seed of [0, 1]) {
  const t: number[] = [];
  let res: any;
  for (let r = 0; r < runs; r++) { const t0 = performance.now(); res = generateOnParcel({ generativeZone: c.zone as any, inputs, plotraObjects: [], contextBuildings: c.ctx, seed, variation: seed ? 0.12 : 0, deferGarage: true } as any); t.push(performance.now() - t0); }
  t.sort((a, b) => a - b);
  const n = res.plotraObjects.filter((o: any) => o.type === 'building').length;
  console.log(`${c.name} s${seed}: Median ${t[t.length >> 1].toFixed(0)} ms (min ${t[0].toFixed(0)}), ${n} Gebäude`);
}
