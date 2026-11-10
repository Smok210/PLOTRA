/** Engineering review (round 2): structural validation of real DXF/CSV exports (REVIEW_ENG2=1); dumps to out/review-r2/. */
import { describe, expect, it } from 'vitest';
import { mkdirSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import type { ExportFormat, Variant, WorkerInitData } from '@/model';
import { CSV_HEADERS, defaultExportOptions, exportVariant } from '@/export';
import { makeGenInput, makeRulesJson, makeStateProfiles } from '../fixtures/builders';

const RUN = process.env.REVIEW_ENG2 === '1';
const OUT = fileURLToPath(new URL('../../out/review-r2/', import.meta.url));
const INIT: WorkerInitData = { rules: makeRulesJson(), stateProfiles: makeStateProfiles() };

interface Issue { where: string; what: string }

function parseDxf(txt: string): Issue[] {
  const issues: Issue[] = [];
  const lines = txt.split('\n');
  if (lines[lines.length - 1] === '') lines.pop();
  if (lines.length % 2) issues.push({ where: 'file', what: `odd line count ${lines.length}` });
  const pairs: [number, string][] = [];
  for (let i = 0; i + 1 < lines.length; i += 2) {
    const c = Number(lines[i]!.trim());
    if (!Number.isInteger(c)) issues.push({ where: `line ${i + 1}`, what: `bad group code '${lines[i]}'` });
    pairs.push([c, lines[i + 1]!]);
  }
  for (const [i, l] of lines.entries()) if (/[^\x20-\x7e]/.test(l)) issues.push({ where: `line ${i + 1}`, what: `non-ASCII ${JSON.stringify(l)}` });
  // numeric groups
  for (const [c, v] of pairs) {
    if ((c >= 10 && c <= 59) || (c >= 70 && c <= 79) || (c >= 60 && c <= 69)) {
      if (!/^-?\d+(\.\d+)?$/.test(v.trim())) issues.push({ where: `code ${c}`, what: `non-numeric '${v}'` });
    }
  }
  // section structure
  let sec: string | null = null;
  let inPoly = false;
  let entity: { type: string; g: Map<number, string[]> } | null = null;
  const entities: { type: string; g: Map<number, string[]> }[] = [];
  for (let k = 0; k < pairs.length; k++) {
    const [c, v] = pairs[k]!;
    if (c === 0) {
      if (entity) entities.push(entity);
      entity = null;
      if (v === 'SECTION') { if (sec) issues.push({ where: v, what: 'nested section' }); sec = pairs[k + 1]?.[1] ?? '?'; continue; }
      if (v === 'ENDSEC') { if (inPoly) issues.push({ where: 'ENDSEC', what: 'POLYLINE without SEQEND' }); sec = null; continue; }
      if (v === 'EOF') continue;
      if (sec === 'ENTITIES') {
        if (v === 'POLYLINE') { if (inPoly) issues.push({ where: v, what: 'nested POLYLINE' }); inPoly = true; }
        else if (v === 'VERTEX') { if (!inPoly) issues.push({ where: v, what: 'VERTEX outside POLYLINE' }); }
        else if (v === 'SEQEND') { if (!inPoly) issues.push({ where: v, what: 'stray SEQEND' }); inPoly = false; }
        else if (inPoly) issues.push({ where: v, what: 'entity inside POLYLINE' });
        entity = { type: v, g: new Map() };
      }
    } else if (entity) {
      entity.g.set(c, [...(entity.g.get(c) ?? []), v]);
    }
  }
  if (pairs[pairs.length - 1]?.[1] !== 'EOF') issues.push({ where: 'end', what: 'missing EOF' });
  const counts: Record<string, number> = {};
  for (const e of entities) {
    counts[e.type] = (counts[e.type] ?? 0) + 1;
    if (!e.g.has(8)) issues.push({ where: e.type, what: 'no layer' });
    if (e.type === 'LINE') {
      const [x0, y0, x1, y1] = [10, 20, 11, 21].map((c) => Number(e.g.get(c)?.[0]));
      if (x0 === x1 && y0 === y1) issues.push({ where: 'LINE', what: `zero length at ${x0},${y0}` });
    }
    if (e.type === 'TEXT' && !(e.g.get(1)?.[0] ?? '').trim()) issues.push({ where: 'TEXT', what: 'empty text' });
    if ((e.type === 'ARC' || e.type === 'CIRCLE') && !(Number(e.g.get(40)?.[0]) > 0)) issues.push({ where: e.type, what: `radius ${e.g.get(40)?.[0]}` });
  }
  console.log('DXF entities', counts);
  return issues;
}

function checkCsv(txt: string, header: readonly string[]): Issue[] {
  const issues: Issue[] = [];
  if (!txt.startsWith('﻿')) issues.push({ where: 'csv', what: 'no BOM' });
  const body = txt.replace(/^\uFEFF/, '');
  if (!body.endsWith('\r\n')) issues.push({ where: 'csv', what: 'no CRLF at end' });
  // minimal RFC4180 split
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let q = false;
  for (let i = 0; i < body.length; i++) {
    const ch = body[i]!;
    if (q) {
      if (ch === '"' && body[i + 1] === '"') { cell += '"'; i++; } else if (ch === '"') q = false; else cell += ch;
    } else if (ch === '"') q = true;
    else if (ch === ';') { row.push(cell); cell = ''; }
    else if (ch === '\r' && body[i + 1] === '\n') { row.push(cell); rows.push(row); row = []; cell = ''; i++; }
    else cell += ch;
  }
  expect(rows[0]).toEqual([...header]);
  for (const [i, r] of rows.entries()) if (r.length !== header.length) issues.push({ where: `row ${i}`, what: `${r.length} cells: ${r.join('|')}` });
  return issues;
}

describe.skipIf(!RUN)('review r2: export validity', () => {
  for (const [id, st] of [['G1-Z2-25x13', 'SN'], ['G4-L-30x32.5', 'BY'], ['G3-LG-40x11', 'BY']] as const) {
    it(`${id} ${st}`, async () => {
      const { generateSync } = await import('@/gen/pipeline');
      const r = generateSync(makeGenInput(id, st), INIT);
      mkdirSync(OUT, { recursive: true });
      const v = r.variants[0] as Variant;
      const all: Issue[] = [];
      for (const f of ['dxf', 'csv-rooms', 'csv-units', 'csv-findings', 'svg', 'json'] as ExportFormat[]) {
        const opts = { ...defaultExportOptions(f), isoDate: '2026-10-30', includeFurniture: true, includeGraphs: true, includeAxisGrid: true };
        const a = await exportVariant(v, opts, r.variants);
        const data = typeof a.data === 'string' ? a.data : Buffer.from(a.data as Uint8Array).toString('utf8');
        writeFileSync(`${OUT}${id}-${st}-${a.filename}`, data);
        if (f === 'dxf') all.push(...parseDxf(data).map((x) => ({ ...x, where: `dxf ${x.where}` })));
        if (f === 'csv-rooms') all.push(...checkCsv(data, CSV_HEADERS.rooms));
        if (f === 'csv-units') all.push(...checkCsv(data, CSV_HEADERS.units));
        if (f === 'csv-findings') all.push(...checkCsv(data, CSV_HEADERS.findings));
      }
      console.log('ISSUES', id, st, all.length, JSON.stringify(all.slice(0, 15)));
      expect(all).toEqual([]);
    }, 120_000);
  }
});
