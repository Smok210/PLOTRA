/**
 * Prüfstand „Ecksituationen“: spielt Zonenformen (Blockrand/O auf Vierecken verschiedener Winkel, L-, U-Zonen,
 * Gebäudetiefen) durch Engine (`generateOnParcel`) und Generator (pipeline 'v2') und meldet je Eckabschnitt
 * (Block mit Knick in der Mittellinie), ob ein sauberer Grundriss mit Mehrspänner-Kern in der Innenecke entsteht.
 *
 * Aufruf (vorher: npm run build -w packages/engine && npm run build -w packages/floorplan; CM_KETTEN=1: Gelenkdaten an den Generator, skewChains):
 *   node scripts/corner-matrix.mjs [--name=cm] [--only=<Teilstring der Fall-ID>] [--shard=i/n]   (i = 0…n-1)
 *   node scripts/corner-matrix.mjs --summary=<name>   fasst out/cornerMatrix/<name>*.json (alle Shards) zusammen
 *   node scripts/corner-matrix.mjs --list             listet die Fälle
 * Ausgabe: packages/floorplan/out/cornerMatrix/<name>[.shardIofN].json (CM_GEOM=<pfad>: Blockgeometrie je Eckabschnitt als <pfad>.<block>.json, z. B. für Testfälle)
 *
 * Eingaben der Engine: die Typologie wird über die Gebäudeformen gewählt (oShapedBuildings = Blockrand/perimeter,
 * lShapedBuildings, uShapedBuildings) und die Gebäudetiefe über oDepth/lDepth/uDepth (Standard 13 m). Ein Eingabefeld
 * `typology` kennt generateOnParcel nicht (wird ignoriert).
 *
 * Urteil „sauber“: Plan vorhanden UND mind. eine konforme Variante UND nicht geteilt UND Kern in der Innenecke
 * (Kernrechteck ≤ 0,5 m vom hofseitigen Eckpunkt) UND ≥ 3 Wohnungen am Eckkern (Kontakt ≥ 1,25 m).
 * cornerViolations der Engine wird als Befund mitgeführt (Spalte cV), ist aber kein eigenes Urteilskriterium.
 */
import * as fsDump from 'node:fs';
import { mkdirSync, writeFileSync, readFileSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { generateOnParcel, planBlock, DEFAULT_BLOCK_PLAN_CONFIG } from '@plotra/engine';
import { blocksOfBuilding, blockToGenInputs, checkPlanDTO, countByRule, generate, newCaches, resetDeriveMemo, resultToDTO, placeDTO, skewAcceptor, IDENTITY_FRAME } from '@plotra/floorplan';

const arg = (k, d) => {
  const a = process.argv.find((x) => x === `--${k}` || x.startsWith(`--${k}=`));
  if (!a) return d;
  return a === `--${k}` ? true : a.slice(k.length + 3);
};
const name = arg('name', 'cm');
const only = arg('only');
const shardArg = arg('shard');
const summaryName = arg('summary');
const [shardI, shardN] = shardArg ? String(shardArg).split('/').map(Number) : [0, 1];
const outDir = new URL('../packages/floorplan/out/cornerMatrix/', import.meta.url);

// ── Geometrie-Helfer ────────────────────────────────────────────────────────────────────────────────────────────────
const r2 = (v) => Math.round(v * 100) / 100;
const rad = (d) => (d * Math.PI) / 180;
const sub = (a, b) => ({ x: a.x - b.x, y: a.y - b.y });
const len = (a) => Math.hypot(a.x, a.y);
const unit = (a) => { const l = len(a) || 1; return { x: a.x / l, y: a.y / l }; };
const dot = (a, b) => a.x * b.x + a.y * b.y;
const centered = (pts) => {
  const cx = pts.reduce((s, p) => s + p.x, 0) / pts.length;
  const cy = pts.reduce((s, p) => s + p.y, 0) / pts.length;
  return pts.map((p) => ({ x: r2(p.x - cx), y: r2(p.y - cy) }));
};
const area = (pts) => { let a = 0; for (let i = 0; i < pts.length; i++) { const p = pts[i], q = pts[(i + 1) % pts.length]; a += p.x * q.y - q.x * p.y; } return a / 2; };
const ccw = (pts) => (area(pts) < 0 ? [...pts].reverse() : pts);

/** Parallelogramm: Basis w, schräge Seite h; Winkel theta (° an der Basis links). Rechteck bei 90°. */
const parallelogram = (w, h, theta) => centered(ccw([{ x: 0, y: 0 }, { x: w, y: 0 }, { x: w + h * Math.cos(rad(theta)), y: h * Math.sin(rad(theta)) }, { x: h * Math.cos(rad(theta)), y: h * Math.sin(rad(theta)) }]));
/** Gleichschenkliges Trapez: Basis w, Höhe h, Basiswinkel theta (obere Seite kürzer bei theta < 90). */
const trapezoid = (w, h, theta) => {
  const off = h / Math.tan(rad(theta));
  return centered(ccw([{ x: 0, y: 0 }, { x: w, y: 0 }, { x: w - off, y: h }, { x: off, y: h }]));
};
/** L-Zone: Schenkel A (Richtung u = x) und B (Richtung v, Winkel psi zu u), Armdicke T. Innenwinkel an der Außenecke = psi. */
const lZone = (A, B, psi, T) => {
  const v = { x: Math.cos(rad(psi)), y: Math.sin(rad(psi)) };
  const nu = { x: 0, y: 1 };
  const nv = { x: Math.sin(rad(psi)), y: -Math.cos(rad(psi)) };
  // Innenecke I: p·nu = T und p·nv = T
  const det = nu.x * nv.y - nu.y * nv.x;
  const I = { x: (T * nv.y - T * nu.y) / det, y: (nu.x * T - nv.x * T) / det };
  const pts = [{ x: 0, y: 0 }, { x: A, y: 0 }, { x: A + T * nu.x, y: T * nu.y }, I, { x: B * v.x + T * nv.x, y: B * v.y + T * nv.y }, { x: B * v.x, y: B * v.y }];
  return centered(ccw(pts));
};
/** U-Zone: Außenmaß W × D, Armdicke T (Öffnung zur +y-Seite) */
const uZone = (W, D, T) => centered([{ x: 0, y: 0 }, { x: W, y: 0 }, { x: W, y: D }, { x: W - T, y: D }, { x: W - T, y: T }, { x: T, y: T }, { x: T, y: D }, { x: 0, y: D }]);

const makeZone = (polygon) => ({
  id: 'zone-test-1',
  type: 'zone',
  footprint: { type: 'polygon', polygon },
  transformation: { position: { x: 0, y: 0 }, rotation: 0 },
  properties: { isLocked: true, isVisible: true, type: 'generative-zone', name: 'Generative zone 1' },
});

// ── Fall-Liste ──────────────────────────────────────────────────────────────────────────────────────────────────────
// Typologie = Gebäudeform-Schalter der Engine (O = Blockrand). Tiefe: oDepth/lDepth/uDepth (Standard 13 m).
const CASES = [];
const add = (id, group, polygon, inputs, meta = {}) => CASES.push({ id, group, polygon, inputs, meta });
const OIN = (d) => ({ oShapedBuildings: true, ...(d ? { oDepth: d } : {}) });
// a) Blockrand auf Vierecken
for (const [w, h] of [[55, 55], [70, 70], [90, 60]]) {
  for (const th of [78, 84, 88, 90, 92, 96, 102]) add(`a-O-${th}-${w}x${h}`, 'a', parallelogram(w, h, th), OIN(), { zone: `Parallelogramm ${w}x${h} ${th}°` });
}
for (const th of [84, 78]) add(`a-O-trap${th}-70x70`, 'a', trapezoid(70, 70, th), OIN(), { zone: `Trapez 70x70 Basiswinkel ${th}°` });
// b) L-Zonen (Schenkel A/B, Armdicke 20 m)
for (const [A, B] of [[30, 30], [40, 25], [60, 30]]) {
  for (const psi of [84, 90, 96]) add(`b-L-${psi}-${A}x${B}`, 'b', lZone(A, B, psi, 20), { lShapedBuildings: true }, { zone: `L-Zone ${A}/${B} m ${psi}°, Armdicke 20 m` });
}
// c) U-Zone
add('c-U-70x50', 'c', uZone(70, 50, 20), { uShapedBuildings: true }, { zone: 'U-Zone 70x50, Armdicke 20 m' });
// d) Gebäudetiefen (oDepth) auf Blockrand 70x70, rechtwinklig und 84°
for (const d of [11.5, 12.5, 13.5, 14]) {
  add(`d-O-90-70x70-t${d}`, 'd', parallelogram(70, 70, 90), OIN(d), { zone: `Rechteck 70x70, Tiefe ${d}` });
  add(`d-O-84-70x70-t${d}`, 'd', parallelogram(70, 70, 84), OIN(d), { zone: `Parallelogramm 70x70 84°, Tiefe ${d}` });
}
// d) Tiefen auch auf L 40/25 90° (lDepth)
for (const d of [11.5, 12.5, 13.5, 14]) add(`d-L-90-40x25-t${d}`, 'd', lZone(40, 25, 90, 20), { lShapedBuildings: true, lDepth: d }, { zone: `L-Zone 40/25 90°, Tiefe ${d}` });

if (arg('list')) {
  CASES.forEach((c, i) => console.log(String(i).padStart(3), c.id, c.meta.zone));
  process.exit(0);
}

// ── Messungen an der Engine-Teilung ─────────────────────────────────────────────────────────────────────────────────
const rectArea = (p) => Math.abs(area(p));
const edgesOf = (p) => p.map((a, i) => [a, p[(i + 1) % p.length]]);
const distPointSeg = (p, a, b) => {
  const ab = sub(b, a);
  const t = Math.max(0, Math.min(1, dot(sub(p, a), ab) / (dot(ab, ab) || 1)));
  return len(sub(p, { x: a.x + ab.x * t, y: a.y + ab.y * t }));
};
const inPoly = (p, poly) => {
  let c = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const a = poly[i], b = poly[j];
    if ((a.y > p.y) !== (b.y > p.y) && p.x < ((b.x - a.x) * (p.y - a.y)) / (b.y - a.y) + a.x) c = !c;
  }
  return c;
};
const distPointPoly = (p, poly) => (inPoly(p, poly) ? 0 : Math.min(...edgesOf(poly).map(([a, b]) => distPointSeg(p, a, b))));
/** Kontaktlänge zweier Polygone: größte Überlappung (anti)paralleler Kanten mit Abstand ≤ tol (Trennwand/Schachtwand) */
function contact(poly, core, tol = 0.5) {
  let best = 0;
  for (const [a, b] of edgesOf(poly)) {
    const da = sub(b, a);
    const L = len(da);
    if (L < 1e-6) continue;
    const d = { x: da.x / L, y: da.y / L };
    const n = { x: -d.y, y: d.x };
    for (const [c, e] of edgesOf(core)) {
      const dc = sub(e, c);
      if (len(dc) < 1e-6) continue;
      if (Math.abs(dot(unit(dc), n)) > 0.25) continue; // nicht parallel (schiefe Ecke: zweiter Arm um bis 12° gedreht)
      if (Math.abs(dot(sub(c, a), n)) > tol) continue;
      const t0 = dot(sub(c, a), d), t1 = dot(sub(e, a), d);
      const ov = Math.min(L, Math.max(t0, t1)) - Math.max(0, Math.min(t0, t1));
      if (ov > best) best = ov;
    }
  }
  return best;
}
// schiefe Ecke: das Feld im zweiten Arm ist um Δ um die Innenecke gedreht, sein Rand liegt am Stichflur-Ende des starren Kerns bis zu
// Kernbreite · sin Δ (≈ 0,7 m) neben der Kernkante – dort fängt der Generator die Räume am Kern (Kernfang); Toleranz 0,9 m
const fieldContact = (f, core) => f.rects.reduce((s, r) => s + contact(r, core, 0.9), 0);
const centroid = (pts) => ({ x: pts.reduce((s, p) => s + p.x, 0) / pts.length, y: pts.reduce((s, p) => s + p.y, 0) / pts.length });

/** hofseitiger innerer Eckpunkt (Gehrung der Innenseite) wie splitObliqueCorners */
function innerCorner(cl, width) {
  const [p0, p, p2] = cl;
  const h = width / 2;
  const dIn = unit(sub(p, p0));
  const dOut = unit(sub(p2, p));
  const cross = dIn.x * dOut.y - dIn.y * dOut.x;
  const s = cross > 0 ? 1 : -1;
  const nIn = { x: -dIn.y, y: dIn.x };
  const nOut = { x: -dOut.y, y: dOut.x };
  const kk = 1 + dot(nIn, nOut);
  return { x: p.x + (s * h * (nIn.x + nOut.x)) / kk, y: p.y + (s * h * (nIn.y + nOut.y)) / kk };
}
const interiorAngleDeg = (cl) => {
  const a = unit(sub(cl[0], cl[1]));
  const b = unit(sub(cl[2], cl[1]));
  return (Math.acos(Math.max(-1, Math.min(1, dot(a, b)))) * 180) / Math.PI;
};

const clipArea = (P, Q) => { const sg = Math.sign(area(Q)); let poly = P; for (let i = 0; i < Q.length && poly.length; i++) { const c = Q[i], d = Q[(i + 1) % Q.length]; const side = (x) => sg * ((d.x - c.x) * (x.y - c.y) - (d.y - c.y) * (x.x - c.x)); const out = []; for (let j = 0; j < poly.length; j++) { const u = poly[j], v = poly[(j + 1) % poly.length]; const su = side(u), sv = side(v); if (su >= 0) out.push(u); if ((su > 0 && sv < 0) || (su < 0 && sv > 0)) { const t = su / (su - sv); out.push({ x: u.x + (v.x - u.x) * t, y: u.y + (v.y - u.y) * t }); } } poly = out; } return poly.length >= 3 ? Math.abs(area(poly)) : 0; };

/** cornerViolations der Engine: planBlock mit denselben Eingaben erneut aufrufen und prüfen, ob die Teilung identisch ist */
function engineViolations(raw, geom, teilung) {
  try {
    const res = planBlock({
      centerline: raw.centerline, width: geom.width, typologyId: raw.typologyId, variantId: raw.variantId,
      units: teilung.fields.map((f) => f.unitType), numberOfFloors: raw.numberOfFloors, firstFloorHeight: raw.firstFloorHeight,
      floorHeight: raw.floorHeight, floorFunctionIds: raw.floorFunctionIds ?? [], startGable: !geom.partyEnds?.start, endGable: !geom.partyEnds?.end,
      blockIndex: 0, buildingId: 'x', cfg: DEFAULT_BLOCK_PLAN_CONFIG,
    });
    const c0 = res.teilung?.cores[0]?.rect?.[0];
    const t0 = teilung.cores[0]?.rect?.[0];
    const same = !!(c0 && t0 && Math.hypot(c0.x - t0.x, c0.y - t0.y) < 0.05 && res.teilung.fields.length === teilung.fields.length);
    // Überschneidung der Wohnungsflächen in der Darstellung (Nutzer 13.11.2026 „Überschneidung in den schematischen Grundrissen an den Ecken“)
    const tris = new Map();
    for (const md of res.meshDatas) {
      const pr = md.properties;
      if (pr.type !== 'apartment' || pr.floorIndex !== 1) continue;
      const P = md.mesh.positions, I = md.mesh.indices;
      let zmin = Infinity; for (let k = 2; k < P.length; k += 3) zmin = Math.min(zmin, P[k]);
      for (let k = 0; k < I.length; k += 3) {
        const v = [I[k], I[k + 1], I[k + 2]].map((j) => ({ x: P[3 * j], y: P[3 * j + 1], z: P[3 * j + 2] }));
        if (v.every((q) => Math.abs(q.z - zmin) < 1e-6) && Math.abs(area(v)) > 1e-6) (tris.get(pr.unitIndex) ?? tris.set(pr.unitIndex, []).get(pr.unitIndex)).push(v);
      }
    }
    const ks = [...tris.keys()];
    let overlap = 0;
    for (let a = 0; a < ks.length; a++) for (let c = a + 1; c < ks.length; c++) for (const t1 of tris.get(ks[a])) for (const t2 of tris.get(ks[c])) overlap += clipArea(t1, t2);
    return { value: res.cornerViolations, verified: same, meshOverlapM2: r2(overlap) };
  } catch (e) {
    return { value: null, verified: false, error: String(e).slice(0, 120) };
  }
}

// ── Messung eines Eckabschnitts ────────────────────────────────────────────────────────────────────────────────────
function measureCorner(c, bIndex, raw, geom, blockIndex, depthM, shape, settings = { state: 'SN', effort: 'normal', ...(process.env.CM_KETTEN ? { skewChains: true } : {}) }) {
  const rec = {
    id: `${c.id}/g${bIndex}b${blockIndex}`, case: c.id, group: c.group, zone: c.meta.zone, building: bIndex, block: blockIndex, shape,
    typologyId: raw.typologyId, variantId: raw.variantId,
    angleDeg: r2(interiorAngleDeg(geom.centerline)), depthM,
    legsM: [r2(len(sub(geom.centerline[0], geom.centerline[1]))), r2(len(sub(geom.centerline[2], geom.centerline[1])))],
    partyEnds: geom.partyEnds,
  };
  const t = raw.teilung;
  if (!t || !t.cores?.length) {
    rec.engine = { teilung: false };
  } else {
    const core = t.cores[0].rect;
    const inner = innerCorner(geom.centerline, geom.width);
    const dRect = distPointPoly(inner, core);
    const contacts = t.fields.map((f) => r2(fieldContact(f, core)));
    const viol = engineViolations(raw, geom, t);
    rec.engine = {
      teilung: true,
      cores: t.cores.length,
      coreRectDims: [r2(len(sub(core[1], core[0]))), r2(len(sub(core[2], core[1])))],
      coreToInnerCentroidM: r2(len(sub(centroid(core), inner))),
      coreToInnerRectM: r2(dRect),
      // im schiefen Knick kann ein rechtwinkliger Kern nicht beide Innenfassaden berühren: Gehrungsanteil h·tan|δ| zulassen
      coreAtInnerCorner: dRect <= 0.5 + (geom.width / 2) * Math.tan((Math.abs((rec.angleDeg ?? 90) - 90) * Math.PI) / 180) + 1e-3,
      fieldsTotal: t.fields.length,
      fieldsAtCore: contacts.filter((x) => x >= 1.25).length,
      fields: t.fields.map((f, i) => ({
        type: f.unitType, nominalM2: r2(f.nominalAreaM2), areaM2: r2(f.rects.reduce((s, r) => s + rectArea(r), 0)),
        rects: f.rects.map((r) => `${r2(len(sub(r[1], r[0])))}x${r2(len(sub(r[2], r[1])))}`), contactM: contacts[i], fit: f.fit ? `${f.fit.kind}:${f.fit.ok ? 'ok' : 'nein'}` : null,
      })),
      cornerViolations: viol.value,
      meshOverlapM2: viol.meshOverlapM2 ?? null,
      cornerViolationsVerified: viol.verified,
    };
  }
  const t0 = performance.now();
  if (process.env.CM_GEOM) fsDump.writeFileSync(`${process.env.CM_GEOM}.${blockIndex}.json`, JSON.stringify(geom));
  const g = blockToGenInputs(geom, settings);
  if (g.ok === false) {
    rec.adapter = { ok: false, reason: g.reason_de };
    rec.gen = null;
    return finish(rec, performance.now() - t0);
  }
  rec.adapter = { ok: true, split: !!g.split, skewed: !!g.skewed, parts: g.parts.length };
  // Generator je Teilstück (wie die API: generate → resultToDTO → placeDTO mit Schiefe)
  const parts = [];
  for (let p = 0; p < g.parts.length; p++) {
    const part = g.parts[p];
    const pr = { part: p };
    try {
      resetDeriveMemo();
      const ts = performance.now();
      if (process.env.CM_DUMP) fsDump.writeFileSync(`${process.env.CM_DUMP}.${blockIndex}.json`, JSON.stringify(part.input));
      const r = generate({ ...part.input, pipeline: 'v2' }, { caches: newCaches(), ...(skewAcceptor(part.frame, part.skew) ? { accept: skewAcceptor(part.frame, part.skew) } : {}) });
      pr.ms = Math.round(performance.now() - ts);
      pr.fields = part.input.anchoredDivision?.fields.length ?? 0;
      pr.fixedCores = part.input.fixedCores?.length ?? 0;
      pr.variants = r.variants.length;
      pr.conform = r.variants.filter((v) => v.report.hard.length === 0).length;
      const best = r.variants.find((v) => v.report.hard.length === 0) ?? r.variants[0];
      pr.topHard = best ? Object.entries(best.report.hard.reduce((m, f) => ((m[f.ruleId] = (m[f.ruleId] ?? 0) + 1), m), {})).sort((a, b) => b[1] - a[1]).slice(0, 4).map(([k, n]) => `${k}${n > 1 ? ` x${n}` : ''}`) : [];
      if (process.env.CM_ROOMS && best) pr.rooms = best.floor.units.map((u) => ({ t: u.unitType, p: u.patternId, rooms: u.rooms.map((q) => `${q.tag} ${q.type} ${q.areaNet} ${q.axisRects.map((a) => `${Math.round(a.x0/10)/100},${Math.round(a.y0/10)/100}..${Math.round(a.x1/10)/100},${Math.round(a.y1/10)/100}`).join('+')}`) }));
      if (process.env.CM_REJ) pr.patRej = r.rejections.filter((x) => String(x.key ?? '').includes(process.env.CM_REJ)).slice(0, 8).map((x) => `${x.key}:${x.ruleId}x${x.count}: ${String(x.message_de).slice(0, 160)}`);
      pr.topHardMsg = best ? best.report.hard.slice(0, 2).map((f) => `${f.ruleId}: ${String(f.message_de).slice(0, 140)}`) : [];
      pr.units = best ? best.floor.units.map((u) => `${u.unitType}:${Math.round(u.metrics.nuf ?? 0)}m2`) : [];
      pr.rejections = r.rejections.filter((x) => /^(FIELD-NO-PLAN|ANCHOR-)/.test(x.ruleId)).slice(0, 4).map((x) => `${x.ruleId} x${x.count}: ${String(x.message_de).slice(0, 200)}`);
      pr.precheckFatal = r.precheck.fatal.map((f) => String(f.message_de).slice(0, 160));
      const dto = resultToDTO(r, IDENTITY_FRAME, { buildingId: 'x', blockIndex, attribution: null, maxVariants: 5 });
      const placed = placeDTO(dto, part.frame, part.skew);
      pr.shippedBeforeSkew = dto.variants.length;
      pr.shipped = placed.variants.length;
      pr.skewStages = placed.variants.map((v) => v.skewStage ?? 0);
      // Prüfregeln (Dok. 53) je ausgelieferter Variante: TUER/WAND/STREIFEN/RECHTWINKLIG/TRAPEZ/LOCH
      pr.dtoChecks = placed.variants.map((v) => countByRule(checkPlanDTO(v)));
      pr.notice = placed.notice_de ? String(placed.notice_de).slice(0, 260) : null;
    } catch (e) {
      pr.error = String(e).slice(0, 200);
    }
    parts.push(pr);
  }
  rec.gen = { parts };
  // wie der Server (apps/api floorplans.ts): schiefe Ecke mit Lärmseite ohne Grundriss → dieselbe Teilung ohne Lärmangaben
  if (g.quietRetry && !parts.some((q) => q.shipped > 0)) {
    const rq = measureCorner(c, bIndex, raw, geom, blockIndex, depthM, shape, { ...settings, skewNoise: false });
    rq.quietUsed = true;
    // warum der Versuch mit Lärmseite nichts lieferte (Hinweis bzw. Ablehnungen des ersten Teilstücks)
    rq.noiseAttempt = parts.map((q) => q.notice ?? q.rejections?.[0] ?? q.error ?? `${q.variants ?? 0} Varianten, ${q.shipped ?? 0} ausgeliefert`).join(' | ').slice(0, 300);
    return rq;
  }
  // wie der Server: ohne Grundriss die Ersatzteilung der Engine (Teilung.alt) rechnen
  if (geom.teilung?.alt && !parts.some((q) => q.shipped > 0)) {
    const r2nd = measureCorner(c, bIndex, { ...raw, teilung: geom.teilung.alt }, { ...geom, teilung: geom.teilung.alt }, blockIndex, depthM, shape);
    r2nd.altUsed = true;
    return r2nd;
  }
  return finish(rec, performance.now() - t0);
}

function finish(rec, ms) {
  rec.ms = Math.round(ms);
  const e = rec.engine;
  const gp = rec.gen?.parts ?? [];
  const reasons = [];
  if (!e.teilung) reasons.push('ENGINE: keine Teilung/kein Kern');
  else {
    if (!e.coreAtInnerCorner) reasons.push('ENGINE: Kern nicht in der Innenecke');
    // Knotenmodul (Keil): am Kern liegen bauartbedingt die Eckwohnung und die Fugenwohnungen der Nachbarabschnitte
    if (e.fieldsAtCore < 3 && rec.typologyId !== 'KN_keil') reasons.push('ENGINE: weniger als 3 Wohnungen am Eckkern');
  }
  if (rec.adapter?.ok === false) reasons.push(`ADAPTER: ${rec.adapter.reason}`);
  else if (rec.adapter?.split) reasons.push('ADAPTER: Ecke geteilt');
  const hasPlan = gp.length > 0 && gp.every((p) => !p.error && p.shipped > 0);
  const conform = gp.length > 0 && gp.every((p) => !p.error && p.conform > 0);
  if (gp.some((p) => p.error)) reasons.push('GENERATOR: Ausnahme');
  else if (rec.adapter?.ok !== false) {
    const noPlan = gp.find((p) => p.variants === 0);
    const unsafe = gp.find((p) => p.variants > 0 && p.shipped === 0);
    if (noPlan) reasons.push(`GENERATOR: kein Plan (${noPlan.rejections[0]?.split(':')[0]?.replace(/ x\d+$/, '') ?? 'ohne Meldung'})`);
    else if (unsafe) reasons.push('GENERATOR: SKEW-UNSAFE (Zurückdrehen verworfen)');
    else if (!conform) reasons.push(`GENERATOR: keine konforme Variante (${gp.find((p) => p.conform === 0)?.topHard?.[0]?.replace(/ x\d+$/, '') ?? '?'})`);
  }
  rec.hasPlan = hasPlan;
  rec.conform = conform;
  rec.reasons = reasons;
  rec.clean = reasons.length === 0 && hasPlan && conform;
  rec.reason = rec.clean ? null : (reasons[0] ?? 'unbekannt');
  return rec;
}

// ── Ausgabe ─────────────────────────────────────────────────────────────────────────────────────────────────────────
const fmt = (v, w) => String(v).padEnd(w);
function printHeader() {
  console.log(`${fmt('ID', 30)} ${fmt('Wkl', 6)} ${fmt('Tf', 5)} ${fmt('Kern-IE', 9)} ${fmt('Whg@K', 6)} ${fmt('cV', 3)} ${fmt('spl/skw', 8)} ${fmt('Var/kf/ausg', 12)} ${fmt('ms', 6)} Grund`);
}
function row(r) {
  const e = r.engine;
  const gp = r.gen?.parts ?? [];
  const v = gp.map((p) => `${p.variants}/${p.conform}/${p.shipped}`).join('+') || '-';
  console.log(`${fmt(r.id, 30)} ${fmt(r.angleDeg, 6)} ${fmt(r.depthM, 5)} ${fmt(e.teilung ? (e.coreAtInnerCorner ? 'ja' : `nein ${e.coreToInnerRectM}`) : '-', 9)} ${fmt(e.teilung ? e.fieldsAtCore : '-', 6)} ${fmt(e.teilung ? e.cornerViolations : '-', 3)} ${fmt(r.adapter?.ok === false ? 'FEHL' : `${r.adapter?.split ? 'S' : '-'}/${r.adapter?.skewed ? 'K' : '-'}`, 8)} ${fmt(v, 12)} ${fmt(r.ms, 6)} ${r.clean ? 'SAUBER' : r.reason}`);
}
function summarize(records) {
  const corners = records.filter((r) => r.id);
  const clean = corners.filter((r) => r.clean);
  console.log(`\nZUSAMMENFASSUNG: ${corners.length} Eckabschnitte, sauber ${clean.length}, nicht sauber ${corners.length - clean.length}`);
  const groups = new Map();
  for (const r of corners.filter((x) => !x.clean)) {
    if (!groups.has(r.reason)) groups.set(r.reason, []);
    groups.get(r.reason).push(r);
  }
  console.log('Nicht sauber nach erster Ursache:');
  for (const [k, rs] of [...groups.entries()].sort((a, b) => b[1].length - a[1].length)) console.log(`  ${String(rs.length).padStart(3)}x  ${k}   z. B. ${rs[0].id}`);
  const crit = {
    'Kern nicht in Innenecke': corners.filter((r) => r.engine.teilung && !r.engine.coreAtInnerCorner).length,
    '<3 Wohnungen am Kern': corners.filter((r) => r.engine.teilung && r.engine.fieldsAtCore < 3).length,
    'Flächen überlappen (Darstellung)': corners.filter((r) => (r.engine?.meshOverlapM2 ?? 0) > 0.05).length,
    'cornerViolations>0': corners.filter((r) => r.engine.teilung && r.engine.cornerViolations > 0).length,
    geteilt: corners.filter((r) => r.adapter?.split).length,
    'skewed': corners.filter((r) => r.adapter?.skewed).length,
    'kein Plan ausgeliefert': corners.filter((r) => !r.hasPlan).length,
    'keine konforme Variante': corners.filter((r) => !r.conform).length,
  };
  // Regelwerk Umweltfaktoren: schiefe Ecken, die erst im Rückfall ohne Lärmangaben (skewNoise: false) einen Grundriss
  // bekamen, mit dem Grund aus dem Versuch mit Lärmseite (rec.noiseAttempt)
  const skewed = corners.filter((r) => r.adapter?.skewed);
  const retry = corners.filter((r) => r.quietUsed);
  console.log(`Lärmseite in schiefen Ecken: Rückfall ohne Lärmangaben in ${retry.length}/${skewed.length} schiefen Abschnitten${retry.length ? ':' : ''}`);
  for (const r of retry) console.log(`    ${r.id}: ${r.hasPlan ? 'Rückfall mit Plan' : 'auch im Rückfall ohne Plan'} – ${r.noiseAttempt ?? '?'}`);
  console.log('Kriterien einzeln (unabhängig gezählt): ' + Object.entries(crit).map(([k, v]) => `${k} ${v}`).join(' | '));
  const bAngle = new Map();
  for (const r of corners) {
    const k = `${Math.round(r.angleDeg)}`;
    const b = bAngle.get(k) ?? { n: 0, clean: 0 };
    b.n++; if (r.clean) b.clean++;
    bAngle.set(k, b);
  }
  // Stufe des Rückdrehens (skewStage im DTO) je sauberem schiefen Abschnitt: höchste Stufe der ersten Variante über alle Teilstücke
  const bStage = new Map();
  for (const r of corners.filter((x) => x.clean && x.adapter?.skewed)) {
    // Rang der Stufen: 1 < 2 < 4 (Modell, Dok. 53 E3) < 3 (Übergang)
    const rank = (s) => (s === 4 ? 2.5 : s);
    const st = (r.gen?.parts ?? []).map((p) => p.skewStages?.[0] ?? 0).reduce((m, s) => (rank(s) > rank(m) ? s : m), 0);
    const k = `${Math.round(r.angleDeg)}`;
    const b = bStage.get(k) ?? { 0: 0, 1: 0, 2: 0, 3: 0, 4: 0 };
    b[st] = (b[st] ?? 0) + 1;
    bStage.set(k, b);
  }
  console.log('Stufe je Winkel (saubere schiefe Abschnitte, S0 = ohne Rückdrehen): ' + [...bStage.entries()].sort((a, b) => Number(a[0]) - Number(b[0])).map(([k, b]) => `${k}° S1 ${b[1]} S2 ${b[2]} Modell ${b[4]} S3 ${b[3]}${b[0] ? ` S0 ${b[0]}` : ''}`).join('  '));
  console.log('Je Winkel (sauber/alle): ' + [...bAngle.entries()].sort((a, b) => Number(a[0]) - Number(b[0])).map(([k, b]) => `${k}° ${b.clean}/${b.n}`).join('  '));
  const noCorner = records.filter((r) => !r.id);
  if (noCorner.length) console.log(`Fälle ohne Eckabschnitt: ${noCorner.map((r) => `${r.case} (${r.note})`).join('; ')}`);
}

if (summaryName) {
  const files = readdirSync(fileURLToPath(outDir)).filter((f) => f.startsWith(String(summaryName)) && f.endsWith('.json'));
  const recs = files.flatMap((f) => JSON.parse(readFileSync(fileURLToPath(new URL(f, outDir)), 'utf8')));
  recs.sort((a, b) => String(a.id ?? a.case).localeCompare(String(b.id ?? b.case)));
  printHeader();
  recs.filter((r) => r.id).forEach(row);
  summarize(recs);
  process.exit(0);
}

// ── Lauf ────────────────────────────────────────────────────────────────────────────────────────────────────────────
mkdirSync(outDir, { recursive: true });
const outFile = new URL(`${name}${shardN > 1 ? `.shard${shardI}of${shardN}` : ''}.json`, outDir);
const records = [];
const flush = () => writeFileSync(outFile, JSON.stringify(records, null, 1));
const T0 = performance.now();
printHeader();
const mine = CASES.filter((c, i) => i % shardN === shardI && (!only || c.id.includes(only)));
for (const c of mine) {
  let result;
  try {
    result = generateOnParcel({ generativeZone: makeZone(c.polygon), inputs: c.inputs, plotraObjects: [], seed: 1 });
  } catch (e) {
    records.push({ case: c.id, note: `Engine-Ausnahme ${String(e).slice(0, 100)}` });
    flush();
    console.log(`${c.id}: Engine-Ausnahme ${e}`);
    continue;
  }
  const buildings = result.plotraObjects.filter((o) => o.type === 'building');
  let found = 0;
  for (let bIndex = 0; bIndex < buildings.length; bIndex++) {
    const b = buildings[bIndex];
    if (b.detailing.type !== 'detailed') continue;
    const raws = b.detailing.blocks ?? [];
    const geoms = blocksOfBuilding(b);
    const shape = `${raws.length}Blk/${raws.filter((x) => x.centerline.length === 3).length}Ecken`;
    for (let k = 0; k < raws.length; k++) {
      if (raws[k].centerline.length !== 3) continue;
      found++;
      let rec;
      try {
        rec = measureCorner(c, bIndex, raws[k], geoms[k], k, b.footprint.width, shape);
      } catch (e) {
        rec = { id: `${c.id}/g${bIndex}b${k}`, case: c.id, group: c.group, building: bIndex, block: k, angleDeg: 0, depthM: b.footprint.width, engine: {}, adapter: {}, clean: false, reason: `SKRIPT: ${String(e).slice(0, 120)}`, reasons: [String(e)], ms: 0 };
      }
      records.push(rec);
      flush();
      row(rec);
    }
  }
  if (!found) {
    const msg = (result.messages ?? []).map((m) => m.message).join(' | ');
    records.push({ case: c.id, note: `kein Eckabschnitt (${buildings.length} Gebäude${msg ? `; ${msg.slice(0, 100)}` : ''})` });
    flush();
    console.log(`${c.id}: kein Eckabschnitt (${buildings.length} Gebäude) ${msg}`);
  }
}
console.log(`\nLaufzeit ${Math.round((performance.now() - T0) / 1000)} s  (Datei ${fileURLToPath(outFile)})`);
summarize(records);
