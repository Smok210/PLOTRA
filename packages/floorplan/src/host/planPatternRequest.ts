/**
 * Muster aus Plan – Anfrage von außen (Dok. 131 Stufe 2): Der Editor schickt die bearbeitete Wohnung (und die Ausgangsfassung) als
 * Skizze samt Feld; hier wird geprüft, das Muster gebaut, im eigenen Feld wiedererzeugt und in den Probefeldern versucht. Die API
 * speichert das Ergebnis beim Büro bzw. in der allgemeinen Bibliothek (Kopie mit Kennung PLOTRA-…, `releasePlanPattern`).
 */
import { z } from 'zod';
import type { ProjectOptionsInput, UnitPattern } from '@/model';
import { FALLBACK_STATE } from '@/model';
import { hashHex, resolveProjectOptions } from '@/core';
import { certifyLibrary } from '@/graph';
import { profileView, resolveProfile } from '@/rules';
import { activeLibrary } from '@/gen/unit';
import { benchContextOfSpec, forPattern, type BenchVariant, type Spec } from '@/gen/unit/library/derivability';
import { initData } from './index';
import { GENERAL_PATTERN_PREFIX } from '@/gen/unit/engine/derive';
import { checkPlanPattern, PLAN_PATTERN_PREFIX, type PlanChange, type PlanSketch } from './planPatterns';
import { planUnitSketches, type PlanUnitField } from './planFromVariant';
import type { FloorPlanVariantDTO } from './dto';

export { GENERAL_PATTERN_PREFIX };

const side = z.enum(['S', 'N', 'W', 'E']);
const coord = z.number().finite().min(-5000).max(80_000);
const rect = z.strictObject({ x0: coord, y0: coord, x1: coord, y1: coord }).refine((r) => r.x1 > r.x0 && r.y1 > r.y0, 'Rechteck ohne Fläche');
const tag = z.string().min(1).max(32);
const roomType = z.string().min(2).max(24);
const intent = z.strictObject({
  a: tag,
  b: tag,
  kind: z.enum(['door', 'open', 'entrance', 'adjShaft']),
  pos: z.enum(['nahEingang', 'fernEingang', 'mitte']).optional(),
  width: z.literal('schmal').optional(),
});
const door = z.strictObject({ a: tag, b: tag, widthMm: z.number().min(500).max(2500), at: z.strictObject({ x: coord, y: coord }).optional() });
const sketch = z.strictObject({
  unitType: z.string().min(2).max(8),
  W: z.number().min(3000).max(40_000),
  D: z.number().min(3000).max(40_000),
  rooms: z.array(z.strictObject({ tag, type: roomType, rects: z.array(rect).min(1).max(8) })).min(2).max(24),
  intents: z.array(intent).min(1).max(48),
  extraTags: z.array(z.strictObject({ tag, type: roomType })).max(8).optional(),
  voids: z.array(rect).max(12),
  slotKind: z.string().min(1).max(16),
  typology: z.string().min(1).max(24),
  family: z.string().max(24).optional(),
  entry: z.strictObject({ side, lo: coord, hi: coord, at: coord }).optional(),
  doors: z.array(door).max(48).optional(),
  furniture: z.array(z.strictObject({ kind: z.enum(['dining', 'sofa', 'bed', 'kitchenRun', 'garderobe', 'washingMachine']), tag, rect })).max(48).optional(),
});
const interval = z.strictObject({ side, lo: coord, hi: coord });
const spec = z.strictObject({
  W: z.number().min(3000).max(40_000),
  D: z.number().min(3000).max(40_000),
  facades: z.array(z.strictObject({ side, lo: coord.optional(), hi: coord.optional(), tags: z.array(z.string().max(16)).max(4).optional() })).min(1).max(8),
  entry: interval,
  party: z.array(interval).max(8),
  core: z.array(interval).max(8),
  shafts: z.array(rect).max(8),
  voids: z.array(rect).max(12),
  nightSide: side,
});

/** Anfrage aus dem Editor: bearbeitete Wohnung, Ausgangsfassung (für die Änderungsliste) und Feld der Wohnung */
export const planPatternRequestSchema = z.strictObject({
  after: sketch,
  before: sketch.nullable().optional(),
  field: z.strictObject({
    variant: z.enum(['dual', 'laubengang', 'single', 'single-rand', 'single-flur', 'corner', 'head', 'L-dual', 'L-head', 'L-corner', 'L-single']),
    spec,
    /** Zielfläche der Wohnung im Plan (m², Achsmaß); fehlt = Tabellenwert des Wohnungstyps */
    targetM2: z.number().min(15).max(250).optional(),
  }),
  tolerance: z.enum(['eng', 'normal', 'weit']).optional(),
  label_de: z.string().max(120).optional(),
  author: z.string().max(80).optional(),
  state: z.string().max(4).optional(),
  options: z.record(z.string(), z.unknown()).optional(),
});
export type PlanPatternRequest = z.infer<typeof planPatternRequestSchema>;

/** Antwort für API und Prüfansicht (ohne die volle Ableitung) */
export interface PlanPatternOutcome {
  ok: boolean;
  errors: string[];
  pattern: UnitPattern | null;
  reproduced: boolean;
  maxDevMm: number | null;
  devByTag: { tag: string; devMm: number }[];
  probes: { dW: number; dD: number; label_de: string; derived: boolean; reason_de: string | null }[];
  changes: PlanChange[];
  /** Hinweise: Räume des Plans unter einem Maß des Regelwerks, die das Muster einhält (Dok. 131 §9) */
  notes_de?: string[];
}

/**
 * Feld um dW/dD vergrößert: was an der Ost- bzw. Nordkante liegt (bis 0,5 m davor), rückt mit; Abschnitte, die bis an das Ende
 * ihrer Seite reichen, wachsen mit; alles andere bleibt an der West- und Südkante (Eingang, Kerbe, Kern).
 */
export function shiftSpec(s: Spec, dW: number, dD: number): Spec {
  const NEAR = 500;
  const len = (sd: string) => (sd === 'S' || sd === 'N' ? s.W : s.D);
  const dOf = (sd: string) => (sd === 'S' || sd === 'N' ? dW : dD);
  const iv = <T extends { side: Spec['entry']['side']; lo: number; hi: number }>(x: T): T => {
    const L = len(x.side);
    const d = dOf(x.side);
    if (x.lo >= L - NEAR) return { ...x, lo: x.lo + d, hi: x.hi + d };
    return x.hi >= L - 1 ? { ...x, hi: x.hi + d } : x;
  };
  const r = (q: Spec['shafts'][number]) => {
    const sx = q.x1 >= s.W - NEAR ? dW : 0;
    const sy = q.y1 >= s.D - NEAR ? dD : 0;
    // ein Rechteck, das an beiden Kanten einer Richtung liegt, wächst mit (Kerbe über die ganze Tiefe)
    const gx = q.x0 <= 0 && q.x1 >= s.W - NEAR ? 0 : sx;
    const gy = q.y0 <= 0 && q.y1 >= s.D - NEAR ? 0 : sy;
    return { x0: q.x0 + gx, y0: q.y0 + gy, x1: q.x1 + sx, y1: q.y1 + sy };
  };
  return {
    ...s,
    W: s.W + dW,
    D: s.D + dD,
    facades: s.facades.map((f) => {
      const L = len(f.side);
      const d = dOf(f.side);
      const hi = f.hi ?? L;
      const lo = f.lo ?? 0;
      return {
        ...f,
        ...(f.lo !== undefined ? { lo: lo >= L - NEAR ? lo + d : lo } : {}),
        ...(f.hi !== undefined ? { hi: hi >= L - 1 ? hi + d : hi } : {}),
      };
    }),
    entry: iv(s.entry),
    party: s.party.map(iv),
    core: s.core.map(iv),
    shafts: s.shafts.map(r),
    voids: s.voids.map(r),
  };
}

/** Prüft die Anfrage und baut das Muster; Eingabefehler kommen als `errors` (kein Wurf). */
export function planPatternFromRequest(raw: unknown): PlanPatternOutcome {
  const empty = (errors: string[]): PlanPatternOutcome => ({ ok: false, errors, pattern: null, reproduced: false, maxDevMm: null, devByTag: [], probes: [], changes: [] });
  const parsed = planPatternRequestSchema.safeParse(raw);
  if (!parsed.success) return empty(parsed.error.issues.slice(0, 6).map((i) => `Eingabe ${i.path.join('.') || '(Wurzel)'}: ${i.message}`));
  const q = parsed.data;
  const after = q.after as unknown as PlanSketch;
  const before = (q.before ?? null) as unknown as PlanSketch | null;
  if (q.before && q.before.unitType !== q.after.unitType) return empty(['Vorher und Nachher sind verschiedene Wohnungstypen.']);
  const init = initData();
  const P = profileView(resolveProfile(init.rules, init.stateProfiles, { state: (q.state ?? FALLBACK_STATE) as never, funding: 'free', mode: 'standard' }));
  const options = resolveProjectOptions((q.options ?? {}) as ProjectOptionsInput);
  const spec0 = q.field.spec as Spec;
  const variant = q.field.variant as BenchVariant;
  const unitType = after.unitType;
  // das Muster entsteht erst in checkPlanPattern (certify kommt vor den Feldern): forPattern stellt das Feld darauf ein
  let current: UnitPattern | null = null;
  const voidMm2 = spec0.voids.reduce((sum, v) => sum + (v.x1 - v.x0) * (v.y1 - v.y0), 0);
  const fieldOf = (dW: number, dD: number) => {
    try {
      const bc = benchContextOfSpec(unitType, variant, shiftSpec(spec0, dW, dD), `plan|${dW}|${dD}`, undefined, { shaftVoids: false });
      const ctx = current ? forPattern(bc, current) : bc.ctx;
      // Zielfläche wie im Plan (Achsfläche des Feldes, ohne Kerbe): der Prüfstand nimmt sonst die Tabellenwerte des Wohnungstyps
      if (q.field.targetM2 === undefined) return ctx;
      const t = Math.round(q.field.targetM2 * ((spec0.W + dW) * (spec0.D + dD) - voidMm2) / (spec0.W * spec0.D - voidMm2));
      return { ...ctx, targetArea: t, areaBand: [t - 5, t + 5] as [number, number], cacheKey: `${ctx.cacheKey}|t${t}` };
    } catch {
      return null;
    }
  };
  const certify = (p: UnitPattern) => {
    current = p;
    return certifyLibrary(activeLibrary({ ...options, customPatterns: [p] }), init.rules, P);
  };
  let chk;
  try {
    chk = checkPlanPattern(after, before, fieldOf, certify, P, {
      ...(q.tolerance ? { tolerance: q.tolerance } : {}),
      ...(q.label_de ? { label_de: q.label_de } : {}),
      ...(q.author ? { author: q.author } : {}),
      options,
      ...(after.doors ? { doorsAfter: after.doors } : {}),
      ...(before?.doors ? { doorsBefore: before.doors } : {}),
    });
  } catch (e) {
    return empty([`Muster nicht prüfbar: ${e instanceof Error ? e.message : String(e)}`]);
  }
  return {
    ok: chk.ok,
    errors: chk.errors,
    pattern: chk.pattern,
    reproduced: chk.reproduced,
    maxDevMm: chk.replay?.maxDevMm ?? null,
    devByTag: chk.replay?.devByTag ?? [],
    probes: chk.probes,
    changes: chk.changes,
    ...(chk.notes_de.length ? { notes_de: chk.notes_de } : {}),
  };
}

/**
 * Kopie eines Büromusters für die allgemeine Bibliothek (Dok. 131 §5): eigene Kennung PLOTRA-<Typ>-<Hash>, Herkunft anonym.
 * Gleicher Inhalt ergibt dieselbe Kennung (zweite Freigabe überschreibt nicht doppelt).
 */
export function releasePlanPattern(p: UnitPattern): UnitPattern {
  const { id: _id, source_de: _s, ...body } = p;
  const type = p.contract.template;
  return {
    ...p,
    id: `${GENERAL_PATTERN_PREFIX}${type}-${hashHex(body).slice(0, 8)}`,
    source_de: 'Allgemeines Muster von Plotra (aus einem bearbeiteten Grundriss, vom Admin geprüft)',
  };
}

/** true für Kennungen, die als Muster aus Plänen gelten (Büro MU-, allgemein PLOTRA-) */
export const isPlanPatternId = (id: string) => id.startsWith(PLAN_PATTERN_PREFIX) || id.startsWith(GENERAL_PATTERN_PREFIX);

/* ---------------- Stufe 3: Anfrage aus dem Plan (Editor) ---------------- */

const ptm = z.strictObject({ x: z.number().finite().min(-5000).max(5000), y: z.number().finite().min(-5000).max(5000) });
const polyM = z.array(ptm).min(3).max(400);
/** Grundriss-Fassung, wie der Editor sie hält (FloorPlanVariantDTO); nur die Felder, die die Umwandlung liest */
const planVariant = z.object({
  units: z.array(z.object({
    index: z.number().int().min(0).max(999),
    unitType: z.enum(['1Zi', '2Zi', '3Zi', '4Zi', '5Zi']),
    polygon: polyM,
    rooms: z.array(z.object({ type: z.string().max(24), label: z.string().max(80), polygon: polyM })).max(40),
    freisitze: z.array(z.unknown()).max(12),
  })).min(1).max(400),
  walls: z.array(z.object({ a: ptm, b: ptm, thicknessM: z.number().min(0).max(2), kind: z.string().max(16) })).max(20_000),
  doors: z.array(z.object({ a: ptm, b: ptm, kind: z.enum(['entrance', 'interior', 'freisitz']) })).max(5000),
  shafts: z.array(polyM).max(400),
});

export const planPatternFromPlanSchema = z.strictObject({
  after: planVariant,
  before: planVariant.nullable().optional(),
  unitIndex: z.number().int().min(0).max(999),
  tolerance: z.enum(['eng', 'normal', 'weit']).optional(),
  label_de: z.string().max(120).optional(),
  author: z.string().max(80).optional(),
  state: z.string().max(4).optional(),
  options: z.record(z.string(), z.unknown()).optional(),
});

export interface PlanPatternFromPlanOutcome extends PlanPatternOutcome {
  /** Skizzen im Musterrahmen (mm) für die Prüfansicht; null, wenn die Wohnung sich nicht umwandeln ließ */
  sketchAfter: PlanSketch | null;
  sketchBefore: PlanSketch | null;
  field: PlanUnitField | null;
}

/**
 * Editor → Muster: Wohnung `unitIndex` der bearbeiteten Fassung (und der Ausgangsfassung) in Skizze und Feld umwandeln, dann wie
 * `planPatternFromRequest` prüfen. Fehler der Umwandlung kommen als `errors`.
 */
export function planPatternFromPlan(raw: unknown): PlanPatternFromPlanOutcome {
  const none = { sketchAfter: null, sketchBefore: null, field: null };
  const parsed = planPatternFromPlanSchema.safeParse(raw);
  if (!parsed.success) return { ok: false, errors: parsed.error.issues.slice(0, 6).map((i) => `Eingabe ${i.path.join('.') || '(Wurzel)'}: ${i.message}`), pattern: null, reproduced: false, maxDevMm: null, devByTag: [], probes: [], changes: [], ...none };
  const q = parsed.data;
  const conv = planUnitSketches(q.after as unknown as FloorPlanVariantDTO, q.unitIndex, (q.before ?? null) as unknown as FloorPlanVariantDTO | null);
  const shown = { sketchAfter: conv.after.sketch, sketchBefore: conv.before?.sketch ?? null, field: conv.after.field };
  if (!conv.after.ok || !conv.after.sketch || !conv.after.field) return { ok: false, errors: conv.after.errors, pattern: null, reproduced: false, maxDevMm: null, devByTag: [], probes: [], changes: [], ...shown };
  // eine Ausgangsfassung, die sich nicht vergleichen lässt, kostet nur die Änderungsliste
  const before = conv.before?.ok ? conv.before.sketch : null;
  const out = planPatternFromRequest({
    after: conv.after.sketch,
    before,
    field: conv.after.field,
    ...(q.tolerance ? { tolerance: q.tolerance } : {}),
    ...(q.label_de ? { label_de: q.label_de } : {}),
    ...(q.author ? { author: q.author } : {}),
    ...(q.state ? { state: q.state } : {}),
    ...(q.options ? { options: q.options } : {}),
  });
  const warn = conv.before && !conv.before.ok ? conv.before.errors.map((e) => `Ausgangsfassung: ${e}`) : [];
  return { ...out, errors: [...out.errors, ...(out.ok ? [] : warn)], ...shown };
}
