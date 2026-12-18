/**
 * Nachprüfung der Muster aus Plänen nach Generator-Updates (Dok. 131 §9): Jedes gespeicherte Muster (Büro MU-…, allgemein
 * PLOTRA-…) wird mit dem neuen Generator aus seiner gespeicherten Skizze neu gebaut und im eigenen Feld nachgebaut. Gelingt das,
 * gilt der neue Bau unter derselben Kennung (Name, Gewicht und Herkunftstext bleiben). Gelingt es nicht, geht ein aktives Muster
 * auf „aus“ mit Hinweis, statt still zu verschwinden; das Büro sieht den Hinweis in der Bibliothek.
 *
 * Läuft einmal je Generator-Stand (Stand je Muster in `bench.gen`), nach dem Start verzögert und Muster für Muster mit Pausen,
 * damit der Hauptthread frei bleibt; der Admin kann sie anstoßen (POST /admin/unit-patterns/recheck).
 */
import type { Ctx } from '../context.js';
import { fromJson, toJson } from '../db.js';
import { loadFloorplan } from './floorplans.js';
import { nowIso } from './ids.js';
import { GENERAL_OFFICE_KEY, type UnitPatternRow } from './unitPatterns.js';

export interface PatternRecheck {
  ok: boolean;
  gen: string;
  at: string;
  /** nur bei !ok: warum der Nachbau nicht mehr gelingt */
  note_de?: string;
  /** nur bei !ok: war vorher aktiv und wurde ausgeschaltet */
  switchedOff?: boolean;
}
export interface RecheckSummary { gen: string | null; checked: number; ok: number; failed: number; switchedOff: number; skipped: number }

const PLAN_IDS = "(id LIKE 'MU-%' OR id LIKE 'PLOTRA-%')";
const pause = () => new Promise<void>((r) => setImmediate(r));
let running: Promise<RecheckSummary> | null = null;

/** alle Muster aus Plänen nachprüfen, deren Prüfstand nicht vom aktuellen Generator ist (force: alle) */
export function recheckPlanPatterns(ctx: Ctx, opts: { force?: boolean } = {}): Promise<RecheckSummary> {
  running ??= run(ctx, !!opts.force).finally(() => {
    running = null;
  });
  return running;
}

async function run(ctx: Ctx, force: boolean): Promise<RecheckSummary> {
  const sum: RecheckSummary = { gen: null, checked: 0, ok: 0, failed: 0, switchedOff: 0, skipped: 0 };
  const fp = await loadFloorplan();
  if (!fp?.planPatternFromRequest) return sum;
  const gen = fp.generatorVersion();
  sum.gen = gen;
  const rows = ctx.db.prepare(`SELECT * FROM unit_patterns WHERE ${PLAN_IDS} ORDER BY office_key, id`).all() as UnitPatternRow[];
  for (const row of rows) {
    const bench = fromJson<Record<string, unknown>>(row.bench, {});
    if (!force && bench.gen === gen) {
      sum.skipped++;
      continue;
    }
    const src = fromJson<{ request?: Record<string, unknown>; outcome?: unknown }>(row.source ?? '{}', {});
    if (!src.request || typeof src.request !== 'object') {
      sum.skipped++;
      continue;
    }
    await pause();
    // die Zeile kann sich während der Pause geändert haben (gelöscht, neu gespeichert)
    const cur = ctx.db.prepare('SELECT * FROM unit_patterns WHERE office_key = ? AND id = ?').get(row.office_key, row.id) as UnitPatternRow | undefined;
    if (!cur || cur.updated_at !== row.updated_at) {
      sum.skipped++;
      continue;
    }
    sum.checked++;
    let out: ReturnType<NonNullable<typeof fp.planPatternFromRequest>>;
    try {
      out = fp.planPatternFromRequest({ ...src.request, author: 'PLOTRA' });
    } catch (err) {
      out = { ok: false, errors: [`Fehler im Generator: ${err instanceof Error ? err.message : String(err)}`], pattern: null, reproduced: false, maxDevMm: null, devByTag: [], probes: [], changes: [] };
    }
    const outcome = { reproduced: out.reproduced, maxDevMm: out.maxDevMm, devByTag: out.devByTag, probes: out.probes, changes: out.changes, ...(out.notes_de?.length ? { notes_de: out.notes_de } : {}) };
    const at = nowIso();
    if (out.ok && out.pattern && out.reproduced) {
      const old = fromJson<Record<string, unknown>>(row.pattern, {});
      const built = row.office_key === GENERAL_OFFICE_KEY && fp.releasePlanPattern ? fp.releasePlanPattern(out.pattern) : out.pattern;
      // Kennung, Name, Gewicht und Herkunftstext bleiben; Regeln, Vertrag und Feldspanne kommen vom neuen Generator
      const next = { ...built, id: row.id, label_de: old.label_de ?? row.label_de, ...(old.source_de ? { source_de: old.source_de } : {}), ...(old.prior !== undefined ? { prior: old.prior } : {}) };
      const recheck: PatternRecheck = { ok: true, gen, at };
      ctx.db
        .prepare('UPDATE unit_patterns SET pattern = ?, bench = ?, source = ?, updated_at = ? WHERE office_key = ? AND id = ?')
        .run(toJson(next), toJson({ ...bench, passes: true, derived: out.probes.length, applicable: out.probes.length, gen, recheck }), toJson({ ...src, outcome }), at, row.office_key, row.id);
      sum.ok++;
    } else {
      const why = out.errors.slice(0, 2).join(' ') || 'Die Wohnung lässt sich aus dem Muster nicht mehr nachbauen.';
      const switchedOff = row.status === 'active';
      const recheck: PatternRecheck = { ok: false, gen, at, note_de: `Nach einem Update des Grundriss-Generators nicht mehr nachbaubar: ${why}`, ...(switchedOff ? { switchedOff } : {}) };
      ctx.db
        .prepare('UPDATE unit_patterns SET status = ?, bench = ?, source = ?, updated_at = ? WHERE office_key = ? AND id = ?')
        .run(switchedOff ? 'off' : row.status, toJson({ ...bench, passes: false, gen, recheck }), toJson({ ...src, outcome }), at, row.office_key, row.id);
      sum.failed++;
      if (switchedOff) sum.switchedOff++;
    }
  }
  return sum;
}

/** beim Start: einmal verzögert nachprüfen (nur Muster mit älterem Generator-Stand) */
export function scheduleRecheck(ctx: Ctx, delayMs = 60_000): void {
  setTimeout(() => {
    void recheckPlanPatterns(ctx)
      .then((s) => {
        if (s.checked) console.log(`[api] unit patterns rechecked for generator ${s.gen}: ${s.ok} ok, ${s.failed} failed (${s.switchedOff} switched off)`);
      })
      .catch((err) => console.warn('[api] unit pattern recheck failed', err));
  }, delayMs).unref();
}
