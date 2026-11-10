/**
 * Schächte schwächer gewichtet (Nutzer 03.11.2026): je Fall Rang 1 mit `liftFromStoreys: 4` nach der Umstellung
 * (4-m-Regel als Kosten, Bad ohne Schacht als Abweichung ZIEL-SCHACHT). Vergleich mit app/out/erschliessung-G1/raumpilot/*-ab4.
 * Blau umrandet: eigener Schacht eines Nassraums; rot: Bad/WC weiter ohne Schacht (ZIEL-SCHACHT); orange: Aufzug.
 * Läuft nur mit BKG_ERSCHL=1, schreibt nach app/out/erschliessung-G1/raumpilot/.
 * Gezeigt wird Rang 1. Rot umrandet: Wohnungen, deren Bad/WC nicht am eigenen Schacht liegt (Golden-Invariante
 * wetAtShaft); orange: Aufzugsschacht.
 */
import { describe, it } from 'vitest';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import type { GenInput, Variant, WorkerInitData } from '@/model';
import { buildDrawModel, toSvgString } from '@/export';
import { makeGenInput, makeRulesJson, makeStateProfiles } from '../fixtures/builders';
import { wetNotAtShaft } from '../golden/invariants';

const RUN = process.env.BKG_ERSCHL === '1';
const OUT = fileURLToPath(new URL('../../out/erschliessung-G1/raumpilot/', import.meta.url));
const INIT: WorkerInitData = { rules: makeRulesJson(), stateProfiles: makeStateProfiles() };
const REF_FILE = fileURLToPath(new URL('../../src/data/internal/reference-library.json', import.meta.url));

interface Case { id: string; input: () => GenInput; ref?: boolean }
const CASES: Case[] = [
  { id: 'G1-SN', input: () => makeGenInput('G1-Z2-25x13', 'SN') },
  { id: 'G1-BY', input: () => makeGenInput('G1-Z2-25x13', 'BY') },
  { id: 'G2-SN', input: () => makeGenInput('G2-Z3-30x12.5', 'SN') },
  { id: 'G5-BY', input: () => makeGenInput('G5-PH-22x22', 'BY') },
  { id: 'G3-SN', input: () => makeGenInput('G3-LG-40x11', 'SN') },
  { id: 'G3-BY', input: () => makeGenInput('G3-LG-40x11', 'BY') },
  { id: 'G4-BY', input: () => makeGenInput('G4-L-30x32.5', 'BY') },
  { id: 'G4-SN', input: () => makeGenInput('G4-L-30x32.5', 'SN') },
  { id: 'G2-SN-3Zi-ref', input: () => ({ ...makeGenInput('G2-Z3-30x12.5', 'SN'), mix: [{ unitType: '3Zi', share: 1 }] }), ref: true },
];

function svgWithMarks(v: Variant): string {
  const dm = buildDrawModel(v, { frame: 'plan', includeFurniture: false, includeGraphs: false, includeAxisGrid: false, labels: true });
  const svg = toSvgString(dm, { theme: 'light', pxPerM: 40 });
  const m = 1000;
  const b = dm.bbox;
  const bad = new Set(wetNotAtShaft(v));
  const marks: string[] = [];
  for (const id of bad) {
    const pts = dm.primitives.filter((p) => p.unitId === id).flatMap((p) => p.pts);
    if (!pts.length) continue;
    const x0 = Math.min(...pts.map((p) => p.x)), x1 = Math.max(...pts.map((p) => p.x));
    const y0 = Math.min(...pts.map((p) => p.y)), y1 = Math.max(...pts.map((p) => p.y));
    marks.push(`<rect x="${x0 - b.x0 + m}" y="${b.y1 - y1 + m}" width="${x1 - x0}" height="${y1 - y0}" fill="#e5484d" fill-opacity="0.10" stroke="#e5484d" stroke-width="120" stroke-dasharray="400 200"/>`);
    marks.push(`<text x="${(x0 + x1) / 2 - b.x0 + m}" y="${b.y1 - y1 + m + 700}" font-size="520" text-anchor="middle" fill="#c0262b" font-weight="bold" font-family="Helvetica, Arial, sans-serif">Bad/WC nicht am Schacht</text>`);
  }
  // eigene Schächte der Nassräume (addOwnWetShafts, Nutzer 03.11.2026) blau hervorheben
  for (const sh of v.floor.shafts) {
    if (!sh.id.includes('own')) continue;
    const r = sh.rect;
    marks.push(`<rect x="${r.x0 - b.x0 + m - 150}" y="${b.y1 - r.y1 + m - 150}" width="${r.x1 - r.x0 + 300}" height="${r.y1 - r.y0 + 300}" fill="none" stroke="#1f6feb" stroke-width="90"/>`);
  }
  // Aufzugsschächte orange hervorheben
  for (const c of v.floor.cores) {
    if (!c.liftRect) continue;
    const r = c.liftRect;
    marks.push(`<rect x="${r.x0 - b.x0 + m}" y="${b.y1 - r.y1 + m}" width="${r.x1 - r.x0}" height="${r.y1 - r.y0}" fill="#f5a623" fill-opacity="0.45" stroke="#c77700" stroke-width="80"/>`);
  }
  return svg.replace('</svg>', `${marks.join('')}</svg>`);
}

describe.skipIf(!RUN)('Raumpilot-Vorschläge (RFC 018 §3)', () => {
  for (const c of CASES) {
    for (const lift of [4] as const) {
      it(`${c.id} lift=${lift}`, async () => {
        const R = await import('@/gen/reference');
        if (c.ref && existsSync(REF_FILE)) R.setReferenceLibrary(R.decodeReferenceLibrary(JSON.parse(readFileSync(REF_FILE, 'utf8'))));
        try {
          const { generateSync, resetDeriveMemo } = await import('@/gen/pipeline');
          resetDeriveMemo();
          const base = c.input();
          const run = (exploration: boolean) => generateSync({ ...base, exploration, options: { ...(base.options ?? {}), liftFromStoreys: lift } }, INIT);
          let r = run(false);
          let expl = false;
          if (!r.variants.length) { r = run(true); expl = true; }
          mkdirSync(OUT, { recursive: true });
          const tag = `${c.id}-ab${lift}`;
          const v = r.variants[0];
          const summary = {
            case: c.id, liftFromStoreys: lift, rp: r.variants.slice(0, 3).map((x) => { const rooms = x.floor.units.flatMap((u) => u.rooms); const avg = (t: string) => { const a = rooms.filter((q) => q.type === t).map((q) => q.areaNet); return a.length ? +(a.reduce((p, q) => p + q, 0) / a.length).toFixed(1) : null; }; return { wfPerAVF: x.metrics.reportOnly['wfPerAVF'], zimmer: avg('ZIMMER'), wohnen: avg('WOHNEN'), kueche: avg('KUECHE') }; }), kinds: r.variants.map((x) => x.floor.cores.map((k) => k.placement.baustein.kind).join(',')), top3: r.variants.slice(0, 3).map((x) => ({ S: +x.score.S.toFixed(3), units: x.floor.units.map((u) => `${u.unitType} ${u.metrics.woflv.toFixed(0)}`).join(' | '), wetOff: wetNotAtShaft(x).length, dev: (x.sonderloesung?.deviations ?? []).map((d) => d.ruleId) })), wetTop3: r.variants.slice(0, 3).map((x) => wetNotAtShaft(x).length), refUnits: r.variants.flatMap((x) => x.floor.units).filter((u) => u.patternId.startsWith('REF:')).length, exploration: expl, variants: r.variants.length, liftPlanned: r.precheck.liftPlanned,
            shown: v ? { rank: v.rank, key: v.decisionPath.skeletonKey, cores: v.floor.cores.map((k) => k.placement.baustein.kind), wetNotAtShaft: wetNotAtShaft(v),
              units: v.floor.units.map((u) => ({ id: u.id, type: u.unitType, woflv: +u.metrics.woflv.toFixed(1), synth: u.synthesizer, ref: u.patternId.startsWith('REF:') })), hard: v.report.hard.map((f) => f.ruleId) } : null,
            topRejections: r.rejections.slice(0, 6).map((x) => `${x.ruleId} ×${x.count}: ${x.message_de.slice(0, 110)}`),
          };
          writeFileSync(`${OUT}${tag}.json`, JSON.stringify(summary, null, 1));
          if (v) writeFileSync(`${OUT}${tag}.svg`, svgWithMarks(v));
        } finally {
          if (c.ref) R.setReferenceLibrary(null);
        }
      }, 300_000);
    }
  }
});
