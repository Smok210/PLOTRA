/**
 * Prüfstand Eckabschnitte: echte Eckmodule der Baukörper-Engine (Block `perimeter`, Fälle `zeilen`/`riegel` zum
 * Vergleich) durch den Generator (pipeline 'v2', feste Kerne + verankerte Teilung). Misst je Abschnitt Platte,
 * Skelett, Varianten, harte Befunde und Wohnungen; schreibt out/corner/cornerTeilung.json.
 * Abnahme: jede Ecke = Platte mit 2 Armen + 1 Gelenk; Kern der Variante deckt den festen Kern (±0,15 m, an der Innenecke bis eine
 * halbe Außenwandstärke mehr: der Kern rückt dort auf die Achse der Außenwand, Nutzer 04.12.2026);
 * kein ANCHOR-FALLBACK; mindestens die Hälfte der Eckabschnitte hat eine Variante ohne harten Befund.
 */
import { beforeAll, describe, expect, it } from 'vitest';
import { mkdirSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
// @ts-ignore – Workspace-Paket ohne Typ-Abhängigkeit in diesem Paket
import { generateOnParcel } from '@plotra/engine';
import { blockToGenInputs, blocksOfBuilding, generate, initData, newCaches } from '@/host';
import { libraryFor, prepare } from '@/gen/pipeline';
import { buildSlotContexts, canonicalizeContext, partitionFromFields, planShafts } from '@/gen/floor';
import { activeLibrary, deriveUnit } from '@/gen/unit';
import { resolveProjectOptions } from '@/core';
import { profileView } from '@/rules';

const rect = (w: number, h: number) => [{ x: -w / 2, y: -h / 2 }, { x: w / 2, y: -h / 2 }, { x: w / 2, y: h / 2 }, { x: -w / 2, y: h / 2 }];
const makeZone = (polygon: { x: number; y: number }[]): any => ({
  id: 'zone-test-1',
  type: 'zone',
  footprint: { type: 'polygon', polygon },
  transformation: { position: { x: 0, y: 0 }, rotation: 0 },
  properties: { isLocked: true, isVisible: true, type: 'generative-zone', name: 'Generative zone 1' },
});

const buildingsOf = (polygon: { x: number; y: number }[], inputs: Record<string, string>): any[] => {
  const result = generateOnParcel({ generativeZone: makeZone(polygon), inputs, plotraObjects: [], seed: 1 });
  return result.plotraObjects.filter((o: any) => o.type === 'building');
};

interface Section { label: string; corner: boolean; input: any }

function collect(): Section[] {
  const out: Section[] = [];
  const add = (name: string, bs: any[], bIdx: number | null, blockIdx: number | null, onlyCorner: boolean) => {
    bs.forEach((b, bi) => {
      if (bIdx !== null && bi !== bIdx) return;
      blocksOfBuilding(b).forEach((blk, ki) => {
        if (blockIdx !== null && ki !== blockIdx) return;
        const isCorner = blk.centerline.length === 3;
        if (onlyCorner && !isCorner) return;
        const g = blockToGenInputs(blk, { state: 'SN', effort: 'normal' });
        if (!g.ok) return;
        g.parts.forEach((p, pi) => out.push({ label: `${name} g${bi} b${ki} p${pi}`, corner: isCorner, input: p.input }));
      });
    });
  };
  add('block', buildingsOf(rect(70, 70), { typology: 'perimeter' }), null, null, true);
  // Eckabschnitte über das Kennzeichen „corner“ (Mittellinie mit Knick), nicht über feste Blockindizes: die Teilung der
  // Engine spaltet am Riegelende einen geraden Restabschnitt ab, die Ecke rückt dann im Index
  add('zeilen', buildingsOf(rect(80, 60), { typology: 'parallel' }), 1, null, true);
  add('riegel', buildingsOf(rect(80, 30), { typology: 'single-row' }), 1, null, true);
  return out;
}

const m = (v: number) => Math.round(v / 10) / 100;

/** Je Wohnung der übernommenen Teilung: Feldform, Maße, Ableitung (Zahl, Muster) oder häufigste Ablehnung. */
function slotDiagnosis(input: any, caches: ReturnType<typeof newCaches>): any[] | string {
  const prep = prepare(input, initData(), 1);
  const sk = prep.skeletons[0];
  if (!sk) return 'kein Skelett';
  const P = profileView(prep.profile);
  const r = partitionFromFields(sk, prep.plate, P, input.mix, input.anchoredDivision);
  const part = r.partitions[0];
  if (!part) return `keine Feldübernahme: ${r.rejections.map((x) => x.message_de).join(' | ')}`;
  const opts = resolveProjectOptions(input.options);
  const lib = libraryFor(initData(), prep.profile, caches, opts);
  const sp = planShafts(part, sk, prep.plate, P);
  return buildSlotContexts(part, sk, sp, prep.plate, P.track('slotContext'), input.seed).map((c) => {
    const slot = part.slots.find((x) => x.id === c.slotId)!;
    let derive: any;
    try {
      const d = deriveUnit(canonicalizeContext(c), activeLibrary(opts), lib, P, prep.budget, opts);
      const top = [...d.rejections].sort((a, b) => (b.count ?? 1) - (a.count ?? 1))[0];
      derive = { n: d.derivations.length, patterns: [...new Set(d.derivations.map((x) => `${x.patternId}/${x.synthesizer}`))].slice(0, 4), topRejection: top ? `${top.ruleId} x${top.count}: ${String(top.message_de).slice(0, 160)}` : null };
    } catch (e) {
      derive = { n: 0, error: String(e).slice(0, 160) };
    }
    return {
      type: slot.unitType, kind: slot.kind, rects: slot.rects.map(rectOf), bboxM: [m(slot.bbox.x1 - slot.bbox.x0), m(slot.bbox.y1 - slot.bbox.y0)],
      areaM2: Math.round(slot.rects.reduce((a, q) => a + (q.x1 - q.x0) * (q.y1 - q.y0), 0) / 1e4) / 100, entry: slot.entry.side, ...derive,
    };
  });
}
const rectOf = (r: any) => ({ x0: m(r.x0), y0: m(r.y0), x1: m(r.x1), y1: m(r.y1) });

const dev = (a: any, b: any): number => Math.max(Math.abs(a.x0 - b.x0), Math.abs(a.y0 - b.y0), Math.abs(a.x1 - b.x1), Math.abs(a.y1 - b.y1));

function measure(): any[] {
  const records: any[] = [];
  for (const s of collect()) {
    const input = { ...s.input, pipeline: 'v2' as const };
    const prep = prepare(input, initData(), 1);
    const plate = prep.plate;
    const res = generate(input, { caches: newCaches() });
    const best = res.variants.find((v) => v.report.hard.length === 0) ?? res.variants[0];
    const fixed = plate.fixedCoresLocal[0]?.rect;
    const skCore = prep.skeletons[0]?.cores[0]?.rect;
    const core = best?.floor.cores[0]?.placement.rect;
    const diagnosis = !best || best.report.hard.length > 0 ? slotDiagnosis(input, newCaches()) : null;
    records.push({
      label: s.label,
      corner: s.corner,
      plate: { shape: plate.shapeClass, arms: plate.arms.length, joints: plate.joints.length, armRects: plate.arms.map((a) => rectOf(a.rect)), jointRects: plate.joints.map((j) => rectOf(j.rect)) },
      plateWarnings: plate.warnings.map((w) => w.message_de),
      fixedCore: fixed ? rectOf(fixed) : null,
      fields: input.anchoredDivision?.fields.length ?? 0,
      prepRejections: prep.rejections.map((r) => `${r.ruleId}: ${r.message_de}`),
      skeletonKeys: prep.skeletons.map((k) => k.key),
      skeletonCoreDeviationM: fixed && skCore ? m(dev(fixed, skCore)) : null,
      variants: res.variants.length,
      conform: res.variants.filter((v) => v.report.hard.length === 0).length,
      bestHard: best ? best.report.hard.map((f) => `${f.ruleId}: ${f.message_de}`) : null,
      coreDeviationM: fixed && core ? m(dev(fixed, core)) : null,
      units: best ? best.floor.units.map((u) => ({ type: u.unitType, pattern: u.patternId, synth: u.synthesizer, areaM2: Math.round(u.metrics.nuf ?? 0) })) : [],
      rejections: res.rejections.filter((r) => /^(FIELD-NO-PLAN|ANCHOR-)/.test(r.ruleId)).map((r) => `${r.ruleId} x${r.count}: ${r.message_de}`),
      anchorFallback: res.rejections.some((r) => r.ruleId === 'ANCHOR-FALLBACK'),
      ...(diagnosis ? { diagnosis } : {}),
    });
  }
  return records;
}

function summary(r: any): string {
  const lines = [
    `${r.label}: ${r.plate.shape} ${r.plate.arms} Arme/${r.plate.joints} Gelenk, Felder ${r.fields}, Skelett ${r.skeletonKeys.length}, Kernabweichung Skelett ${r.skeletonCoreDeviationM} m, Varianten ${r.variants} (konform ${r.conform}), hart ${JSON.stringify(r.bestHard)}, Rückfall ${r.anchorFallback}`,
    ...r.rejections.map((x: string) => `    ${x}`),
  ];
  if (Array.isArray(r.diagnosis)) for (const u of r.diagnosis) lines.push(`    Feld ${u.type} ${u.kind} ${u.bboxM[0]}×${u.bboxM[1]} m, ${u.areaM2} m²: ${u.n > 0 ? `${u.n} Ableitungen (${(u.patterns ?? []).join(', ')})` : `keine – ${u.topRejection ?? u.error}`}`);
  else if (r.diagnosis) lines.push(`    ${r.diagnosis}`);
  for (const u of r.units) lines.push(`    Wohnung ${u.type} ${u.areaM2} m² ${u.pattern} (${u.synth})`);
  return lines.join('\n');
}

describe('Eckabschnitte mit Teilung', () => {
  const records: any[] = [];
  beforeAll(() => {
    records.push(...measure());
    const dir = new URL('../../out/corner/', import.meta.url);
    mkdirSync(dir, { recursive: true });
    writeFileSync(fileURLToPath(new URL('cornerTeilung.json', dir)), JSON.stringify(records, null, 1));
    console.log(records.map(summary).join('\n'));
  }, 1_800_000);

  it('Eckabschnitte gefunden', () => {
    expect(records.filter((r) => r.corner).length).toBeGreaterThan(0);
  });

  it('Platte: 2 Arme und 1 Gelenk', () => {
    for (const r of records.filter((x) => x.corner)) expect(`${r.label}: ${r.plate.arms} Arme, ${r.plate.joints} Gelenke`).toBe(`${r.label}: 2 Arme, 1 Gelenke`);
  });

  it('Kern liegt deckungsgleich auf dem festen Kern (±0,15 m): Skelett und Variante', () => {
    // Nutzer 04.12.2026: an der Innenecke rückt die Kernkante von der Umrisslinie auf die Achse der Außenwand (≤ 0,175 m,
    // gen/floor/plate.ts snapCoreToFacadeAxes) – Kern- und Außenwand laufen dann in einer Flucht
    const tol = 0.15 + 0.175;
    for (const r of records.filter((x) => x.corner)) {
      expect(`${r.label}: Skelett-Kern ${r.skeletonCoreDeviationM}`).not.toBe(`${r.label}: Skelett-Kern null`);
      expect(r.skeletonCoreDeviationM).toBeLessThanOrEqual(tol);
      if (r.variants > 0) expect(r.coreDeviationM).toBeLessThanOrEqual(tol);
    }
  });

  it('kein ANCHOR-FALLBACK', () => {
    for (const r of records.filter((x) => x.corner)) expect(r.anchorFallback).toBe(false);
  });

  it('alle Eckabschnitte haben eine Variante ohne harten Befund (alle)', () => {
    const corners = records.filter((x) => x.corner);
    const ok = corners.filter((r) => r.conform > 0).length;
    expect(corners.length, 'Anzahl Eckabschnitte').toBeGreaterThanOrEqual(4);
    expect(ok, `Eckabschnitte mit konformer Variante: ${ok} von ${corners.length}`).toBe(corners.length);
  });

  it('mindestens die Hälfte der Eckabschnitte hat eine Variante ohne harten Befund', () => {
    const corners = records.filter((x) => x.corner);
    const ok = corners.filter((r) => r.conform > 0).length;
    expect(ok, `Eckabschnitte mit konformer Variante: ${ok} von ${corners.length}`).toBeGreaterThanOrEqual(Math.ceil(corners.length / 2));
  });
});
