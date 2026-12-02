// Exportiert Teilungen eines Riegels aus der PLOTRA-Engine (braucht den Build in plotra/packages/engine/dist).
//   L=34 W=12 node scripts/teilungen-aus-engine.mjs AF2_a:1+AF2_a:1 AF2_a:1+AF3_a:13 AF3_a:13+AF3_a:13
// Jedes Argument ist eine Teilung des ganzen Riegels; "+" trennt gleich lange Abschnitte (wie die Engine lange Riegel teilt).
// Optional DATEI=name TITEL_DE=… TITEL_EN=… (nur bei genau einem Argument) für die Zeichnung.
// Ohne Argument: Liste aller Typologien/Varianten eines Abschnitts der Länge L. Ausgabe: JSON für scripts/daten/teilungen-riegel.json.
import * as E from '/Users/nicolai/Desktop/Hektar/plotra/packages/engine/dist/index.js';

const L = +(process.env.L || 34), W = +(process.env.W || 12);
const cfg = { ...E.DEFAULT_BLOCK_PLAN_CONFIG };
const r3 = (v) => Math.round(v * 1000) / 1000;

function abschnitt(key, x0, x1, startGable, endGable) {
  const [typologyId, variantId] = key.split(':');
  const units = E.getVariant(typologyId, variantId).units;
  const res = E.planBlock({ centerline: [{ x: x0, y: 0 }, { x: x1, y: 0 }], width: W, typologyId, variantId, units, numberOfFloors: 4,
    firstFloorHeight: 3.0, floorHeight: 2.9, floorFunctionIds: ['residential', 'residential', 'residential', 'residential'],
    startGable, endGable, blockIndex: 0, buildingId: 'b', cfg });
  const fl = res.units.filter((u) => u.floor === 1);
  const t = res.teilung;
  return {
    geschossflaeche: res.floorGFA, wohnungsflaeche: fl.reduce((s, u) => s + u.area, 0),
    kerne: t.cores.map((c) => c.rect.map((p) => [r3(p.x), r3(p.y)])),
    felder: t.fields.map((f, i) => ({ typ: f.unitType, flaeche: Math.round(fl[i].area * 10) / 10, rects: f.rects.map((r) => r.map((p) => [r3(p.x), r3(p.y)])) })),
    galerien: (t.galleries ?? []).map((g) => g.rect.map((p) => [r3(p.x), r3(p.y)])),
  };
}

const args = process.argv.slice(2);
if (!args.length) {
  const block = { centerline: [{ x: -L / 2, y: 0 }, { x: L / 2, y: 0 }] };
  for (const o of E.getBlockPlanTypologies({ block, width: W, isStartGable: true, isEndGable: true }).blockPlanTypologies) {
    if (o.typologyId === 'Generic_straight') continue;
    const a = abschnitt(o.typologyId + ':' + o.variantId, -L / 2, L / 2, true, true);
    console.log(o.typologyId + ':' + o.variantId, a.felder.map((f) => f.typ + ' ' + f.flaeche).join(', '));
  }
} else {
  const out = args.map((arg) => {
    const keys = arg.split('+');
    const n = keys.length;
    const teile = keys.map((k, i) => abschnitt(k, -L / 2 + (i * L) / n, -L / 2 + ((i + 1) * L) / n, i === 0, i === n - 1));
    return {
      key: arg, laenge: L, tiefe: W, datei: process.env.DATEI, titel: { de: process.env.TITEL_DE, en: process.env.TITEL_EN },
      geschossflaeche: Math.round(teile.reduce((s, a) => s + a.geschossflaeche, 0) * 10) / 10,
      wohnungsflaeche: Math.round(teile.reduce((s, a) => s + a.wohnungsflaeche, 0) * 10) / 10,
      kerne: teile.flatMap((a) => a.kerne), felder: teile.flatMap((a) => a.felder), galerien: teile.flatMap((a) => a.galerien),
    };
  });
  console.log(JSON.stringify(out, null, 1));
}
