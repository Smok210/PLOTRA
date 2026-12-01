/**
 * Export file names: 'BKG-H_V03_SN_2026-10-30.dxf' (module-contracts §4.11).
 * The date is always passed in by the caller (UI) – export never reads the clock.
 */
import { stateLaw, stateProfileIds } from '@/core';
import type { StateId, Variant } from '@/model';
import type { ExportDataSource } from './meta';

/** Additional, optional export context (passed by the UI; never read from the clock here). */
export interface ExportContext {
  /** ISO date 'YYYY-MM-DD' (or a full ISO timestamp, only the date part is used) */
  isoDate?: string;
  /** Bundesland of the generation; inferred from the report citations when omitted */
  state?: StateId;
  /** data sources named in the file header (JSON meta.dataSources, CSV/DXF comments); omitted = none (AP-12) */
  dataSources?: readonly ExportDataSource[];
}

const pad2 = (n: number): string => (n < 10 ? `0${n}` : String(n));

/**
 * Bundesland of a variant without `Variant.state` (older results, RFC 007): inferred from the statute citations of
 * the report provenance (pattern per profile from the data: SächsBO ⇒ SN, BayBO ⇒ BY, MBO ⇒ MBO). exportFilename prefers `v.state`.
 */
export function inferState(v: Variant): StateId | null {
  const all = [...v.report.hard, ...v.report.warnings, ...v.report.info, ...v.report.notCheckable, ...v.report.passed];
  // Erkennungsmuster je Profil aus den Daten (lawTexts.refPattern); bei Gleichstand gewinnt das frühere Profil der Datei
  const profiles = stateProfileIds().map((id) => ({ id, re: stateLaw(id).texts.refPattern })).filter((p) => p.re).map((p) => ({ id: p.id, re: new RegExp(p.re), n: 0 }));
  for (const f of all) {
    for (const p of f.provenance) {
      for (const pr of profiles) if (pr.re.test(p.ref)) pr.n++;
    }
  }
  let best: { id: StateId; n: number } | null = null;
  for (const pr of profiles) if (pr.n > 0 && (!best || pr.n > best.n)) best = pr;
  return best ? best.id : null;
}

function normDate(isoDate: string): string {
  const m = /^(\d{4}-\d{2}-\d{2})/.exec(isoDate.trim());
  return m ? (m[1] as string) : '';
}

/**
 * 'BKG-H_V<rank>_<state>_<date>.<ext>'. `ext` may carry a suffix before the extension ('raeume.csv' ⇒
 * 'BKG-H_V01_SN_2026-10-30_raeume.csv'). Missing state or date are left out.
 */
export function exportFilename(v: Variant, ext: string, isoDate: string, state?: StateId | null): string {
  const st = state === undefined ? (v.state ?? inferState(v)) : state;
  const parts = ['BKG-H', `V${pad2(Math.max(0, Math.trunc(v.rank)))}`];
  if (st) parts.push(st);
  const d = normDate(isoDate);
  if (d) parts.push(d);
  const clean = ext.replace(/^\.+/, '').replace(/[^A-Za-z0-9._-]/g, '');
  const dot = clean.lastIndexOf('.');
  if (dot > 0) parts.push(clean.slice(0, dot));
  const extension = dot > 0 ? clean.slice(dot + 1) : clean;
  return `${parts.join('_')}.${extension || 'txt'}`;
}

/** File name for an export of several variants (CSV units list). */
export function exportFilenameMulti(ext: string, isoDate: string, state?: StateId | null): string {
  const parts = ['BKG-H', 'Varianten'];
  if (state) parts.push(state);
  const d = normDate(isoDate);
  if (d) parts.push(d);
  const clean = ext.replace(/^\.+/, '').replace(/[^A-Za-z0-9._-]/g, '');
  const dot = clean.lastIndexOf('.');
  if (dot > 0) parts.push(clean.slice(0, dot));
  return `${parts.join('_')}.${dot > 0 ? clean.slice(dot + 1) : clean || 'txt'}`;
}
