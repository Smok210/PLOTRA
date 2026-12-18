/**
 * Eigene Wohnungsmuster (Nutzer 29.11.2026: „Lass den Assistenten neue Grundrisstypologien entwickeln können“).
 *
 * Der Assistent entwirft ein Wohnungsmuster als Daten – dieselbe Grammatik wie die Handmuster (Teilungen, Anker, Auswahl, Räume
 * mit Maßspannen in Metern) und ein Zugangsvertrag (welcher Raum an welchem hängt). Hier wird es
 *  1. streng geprüft (Schema der Datenmuster, Autorenprüfung patternErrors, sichere Bedingungssprache),
 *  2. an eine zertifizierte Instanz der Wohnungsvorlage gebunden (graph.certifyLibrary: Zugang, Belichtung, Nassräume am Schacht),
 *  3. auf dem Prüfstand abgeleitet (dieselbe Testmatrix wie für Datenmuster: Breiten, Tiefen, Feldarten, Schachtlagen; Mindestmaße,
 *     Türen und Schächte sind harte Bedingungen) – mit Beispielgrundriss im Format der Bibliotheksansicht.
 * Freigegebene Muster gehen über ProjectSettings.customPatterns in die Bibliothek jeder Berechnung des Büros.
 *
 * Läuft nur auf dem Server; der Assistent sieht Verträge, Vokabular und zwei Beispielmuster (customPatternGuide), aber keine
 * Bewertungsgewichte.
 */
import { z } from 'zod';
import type { BoundaryLabel, Rect, SlotContext, UnitDerivation, UnitPattern, UnitTypeKey } from '@/model';
import { FALLBACK_STATE } from '@/model';
import { BUDGETS, defaultProjectOptions, hashHex } from '@/core';
import { certifyLibrary } from '@/graph';
import { profileView, resolveProfile } from '@/rules';
import { activeLibrary, HAND_LIBRARY } from '@/gen/unit';
import * as CONTRACTS from '@/gen/unit/library/contracts';
import { unitPatternSchema } from '@/gen/unit/library/dataSchemas';
import { BENCH_SHAFT_LABEL_DE, BENCH_VARIANT_LABEL_DE, benchContext, benchVariantsOf, derivability, derivationQuality, derivePatternOnly, forPattern, type DerivabilityResult } from '@/gen/unit/library/derivability';
import { minExtents, patternErrors } from '@/gen/unit/engine/extents';
import { frameOf, type FCtx } from '@/gen/unit/engine/frame';
import { compileGuard } from '@/gen/unit/engine/guards';
import type { PatternPreview } from './catalog';
import { initData } from './index';

/** Kennung eigener Muster: KI-<Typ>-<Inhalt> (nie gleich einem Hand- oder Datenmuster) */
export const CUSTOM_PATTERN_PREFIX = 'KI-';

type Contract = UnitPattern['contract'];
/** Zugangsverträge der Handmuster, nach Namen (C3_WK …) */
export const NAMED_CONTRACTS: Readonly<Record<string, Contract>> = Object.freeze(
  Object.fromEntries(Object.entries(CONTRACTS).filter(([k, v]) => /^C\d/.test(k) && v && typeof v === 'object' && 'template' in (v as object))) as Record<string, Contract>,
);

const spec = unitPatternSchema.omit({ id: true, source_de: true, prior: true, refs: true, contract: true, unitTypes: true }).extend({
  /** Wohnungstyp (Zimmerzahl) */
  unitType: z.enum(['1Zi', '2Zi', '3Zi', '4Zi', '5Zi']),
  /** Name eines vorhandenen Vertrags (C3_WK …) oder ein eigener Vertrag (Tags, Türen) */
  contract: z.union([z.string().min(2), unitPatternSchema.shape.contract]),
  refs: z.array(z.string()).optional(),
  prior: z.number().min(0).max(1).optional(),
});
export type CustomPatternSpec = z.input<typeof spec>;

export interface CustomPatternCheck {
  ok: boolean;
  /** fertiges Muster (auch bei Prüffehlern, sofern das Schema passt) */
  pattern: UnitPattern | null;
  errors: string[];
}

/** Muster aus der Angabe des Assistenten: Schema, Vertrag, Autorenprüfung, Bedingung. `author` geht in die Herkunft. */
export function customPatternFromSpec(input: unknown, author = 'PLOTRA-Assistent'): CustomPatternCheck {
  const parsed = spec.safeParse(input);
  if (!parsed.success) return { ok: false, pattern: null, errors: parsed.error.issues.slice(0, 12).map((i) => `${i.path.join('.') || 'Muster'}: ${i.message}`) };
  const s = parsed.data;
  const contract = typeof s.contract === 'string' ? NAMED_CONTRACTS[s.contract] : s.contract;
  if (!contract) return { ok: false, pattern: null, errors: [`Vertrag '${String(s.contract)}' unbekannt – vorhanden: ${Object.keys(NAMED_CONTRACTS).join(', ')}`] };
  if (contract.template !== s.unitType) return { ok: false, pattern: null, errors: [`Vertrag ${typeof s.contract === 'string' ? s.contract : ''} gehört zu ${contract.template}, das Muster ist ${s.unitType}`] };
  const body = { label: s.label_de, family: s.family, unitType: s.unitType, typologies: s.typologies, slotKinds: s.slotKinds, modes: s.modes, requires: s.requires, axiom: s.axiom, rules: s.rules, contract };
  const id = `${CUSTOM_PATTERN_PREFIX}${s.unitType}-${hashHex(body).slice(0, 8)}`;
  const pattern: UnitPattern = {
    id,
    label_de: s.label_de,
    family: s.family,
    unitTypes: [s.unitType],
    typologies: s.typologies,
    slotKinds: s.slotKinds,
    modes: s.modes.length ? s.modes : ['standard', 'BF', 'R'],
    requires: s.requires,
    axiom: s.axiom,
    rules: s.rules,
    contract: structuredClone(contract),
    prior: s.prior ?? 0.05,
    refs: s.refs ?? [],
    source_de: `Eigenes Muster des Büros (${author})`,
  };
  const errors = patternErrors(pattern).map((e) => e.replace(`${id}: `, ''));
  try {
    compileGuard(pattern.requires || 'true');
  } catch (e) {
    errors.push(`Bedingung 'requires': ${e instanceof Error ? e.message : String(e)}`);
  }
  for (const r of pattern.rules) {
    if (!r.guard) continue;
    try {
      compileGuard(r.guard);
    } catch (e) {
      errors.push(`Bedingung der Regel ${r.id}: ${e instanceof Error ? e.message : String(e)}`);
    }
  }
  if (pattern.rules.length > 80) errors.push('Höchstens 80 Regeln je Muster.');
  return { ok: errors.length === 0, pattern, errors };
}

/** Gespeichertes Muster vor der Verwendung prüfen (Server-Datenbank → Generator): nur fehlerfreie Muster mit eigener Kennung */
/** Kennungen eigener Muster: Assistent, Muster aus Plan (Büro), allgemein (Admin) */
const CUSTOM_ID_PREFIXES = [CUSTOM_PATTERN_PREFIX, 'MU-', 'PLOTRA-'] as const;
/** Höchstzahl eigener Muster je Lauf (60 Büro + allgemeine) */
export const MAX_CUSTOM_PATTERNS_PER_RUN = 160;

export function validCustomPatterns(list: unknown): UnitPattern[] {
  if (!Array.isArray(list)) return [];
  const out: UnitPattern[] = [];
  // Dok. 131 §5: bis 60 Muster des Büros und die allgemeinen Muster je Lauf
  for (const raw of list.slice(0, MAX_CUSTOM_PATTERNS_PER_RUN)) {
    const p = unitPatternSchema.safeParse(raw);
    // eigene Muster: vom Assistenten (KI-), aus bearbeiteten Plänen (MU-) und allgemeine (PLOTRA-, Dok. 131)
    if (!p.success || !CUSTOM_ID_PREFIXES.some((x) => p.data.id.startsWith(x))) continue;
    const pat = p.data as UnitPattern;
    if (patternErrors(pat).length) continue;
    try {
      compileGuard(pat.requires || 'true');
    } catch {
      continue;
    }
    out.push(pat);
  }
  return out;
}

/* ---------------- Prüfstand ---------------- */

export interface CustomPatternBench {
  /** Vertrag an eine zertifizierte Instanz gebunden */
  bound: boolean;
  binding_de: string | null;
  /**
   * in mindestens einem passenden Prüffeld regelkonform abgeleitet. Der Prüfstand rechnet das Muster allein (ohne Nachbarmuster und
   * freie Suche); auch die Handmuster gelingen dort nur in wenigen Prozent der Felder (Z2-3Zi-WK-a 5 von 136), daher keine Quote.
   */
  passes: boolean;
  applicable: number;
  derived: number;
  share: number;
  byVariant: { variant: string; label_de: string; applicable: number; derived: number }[];
  /** Spannweite der abgeleiteten Felder (m) */
  widths: [number, number] | null;
  depths: [number, number] | null;
  /** häufigste Gründe, wo es nicht ging */
  reasons_de: string[];
  /**
   * Feldgrößen je Feldart (Nutzer 29.11.2026: der Assistent las aus der Spannweite nicht, ob sein Zielfeld dabei ist): „9,375 × 5,375“
   * gelingt, wenn es in einer der Schachtlagen gelingt; Gründe des ersten Fehlschlags je Größe
   */
  sizes: { variant: string; ok: string[]; failed: { size: string; reason_de: string }[] }[];
  /**
   * Hilfe zum Nachbessern: kleinste Ausdehnung des Musters (entlang × quer, m, mit Wänden) und je Feldart, wie ein Testfeld im
   * Musterrahmen liegt (Fassaden, Eingang, Schacht) – mit der kleinsten und größten Feldgröße
   */
  diagnosis: { minAlongM: number; minAcrossM: number; fields: { variant: string; label_de: string; frame_de: string; sizesM: string; tooSmall: number; applicable: number }[] } | null;
  /** Beispielgrundriss (bestes Prüffeld) im Format der Bibliotheksansicht, dazu die Räume mit Fläche */
  preview: PatternPreview | null;
  rooms: { type: string; tag: string; areaM2: number }[];
}

const m = (x: number) => Math.round(x) / 1000;
const rectM = (r: Rect): [number, number, number, number] => [m(r.x0), m(r.y0), m(r.x1), m(r.y1)];

function previewOf(ctx: SlotContext, d: UnitDerivation, variant: string, label_de: string): PatternPreview {
  const ox = ctx.box.x0;
  const oy = ctx.box.y0;
  const loc = (r: Rect) => rectM({ x0: r.x0 - ox, y0: r.y0 - oy, x1: r.x1 - ox, y1: r.y1 - oy });
  return {
    field: { w: m(ctx.box.x1 - ctx.box.x0), d: m(ctx.box.y1 - ctx.box.y0), variant, label_de },
    rooms: d.rooms.map((rm) => ({ type: rm.type, rects: rm.rects.map(loc) })),
    voids: ctx.voids.map(loc),
    shafts: ctx.labels.filter((l: BoundaryLabel) => l.kind === 'SHAFT' && l.rect).map((l) => loc(l.rect!)),
  };
}

/**
 * Prüfstand für ein eigenes Muster: Bindung des Vertrags und Ableitung in der festen Testmatrix (Landesrecht `state`). Etwa eine bis
 * einige Sekunden je Muster (Aufwand 'fast').
 */
export function benchCustomPattern(pattern: UnitPattern, state: string = FALLBACK_STATE): CustomPatternBench {
  const init = initData();
  const profile = resolveProfile(init.rules, init.stateProfiles, { state: state as never, funding: 'free', mode: 'standard' });
  const P = profileView(profile);
  const opts = { ...defaultProjectOptions(), customPatterns: [pattern] };
  const cert = certifyLibrary(activeLibrary(opts), init.rules, P);
  const b = cert.bindings.find((x) => x.patternId === pattern.id);
  const empty: CustomPatternBench = { bound: false, binding_de: b?.mismatch_de ?? 'Muster nicht zertifiziert', passes: false, applicable: 0, derived: 0, share: 0, byVariant: [], widths: null, depths: null, reasons_de: [], sizes: [], diagnosis: null, preview: null, rooms: [] };
  if (!b?.ok) return empty;
  const r: DerivabilityResult = derivability(pattern, cert, P, BUDGETS.fast, opts, benchVariantsOf(pattern, true));
  const ok = r.cells.filter((c) => c.derived);
  const range = (xs: number[]): [number, number] | null => (xs.length ? [m(Math.min(...xs)), m(Math.max(...xs))] : null);
  const reasons = new Map<string, number>();
  for (const c of r.cells) if (c.applicable && !c.derived) for (const x of c.reasons_de) reasons.set(x, (reasons.get(x) ?? 0) + 1);
  // Beispiel: das abgeleitete Feld mit den niedrigsten Kosten, bevorzugt zweiseitig (dual)
  const best = [...ok].sort((a, c) => (a.variant === 'dual' ? 0 : 1) - (c.variant === 'dual' ? 0 : 1) || (a.cost ?? 0) - (c.cost ?? 0))[0];
  let preview: PatternPreview | null = null;
  let rooms: CustomPatternBench['rooms'] = [];
  if (best) {
    const bc = benchContext(pattern.contract.template as UnitTypeKey, best.variant, best.shaft, best.W / 1000, best.D / 1000, best.notch);
    if (bc) {
      const ctx = forPattern(bc, pattern);
      const run = derivePatternOnly(ctx, pattern, cert, P, BUDGETS.fast, opts);
      const d = run.derivations.find((x) => derivationQuality(x, ctx, P, opts).ok) ?? run.derivations[0];
      if (d) {
        preview = previewOf(ctx, d, best.variant, `${BENCH_VARIANT_LABEL_DE[best.variant]}, ${BENCH_SHAFT_LABEL_DE[best.shaft]}`);
        rooms = d.rooms.map((rm) => ({ type: rm.type, tag: rm.tag, areaM2: Math.round(rm.rects.reduce((s, q) => s + (q.x1 - q.x0) * (q.y1 - q.y0), 0) / 1e4) / 100 }));
      }
    }
  }
  return {
    bound: true,
    binding_de: null,
    diagnosis: diagnose(pattern, r, P),
    passes: r.derived > 0,
    applicable: r.applicable,
    derived: r.derived,
    share: Math.round(r.share * 100) / 100,
    byVariant: Object.entries(r.byVariant).map(([v, x]) => ({ variant: v, label_de: BENCH_VARIANT_LABEL_DE[v as keyof typeof BENCH_VARIANT_LABEL_DE] ?? v, applicable: x!.applicable, derived: x!.derived })),
    widths: range(ok.map((c) => c.W)),
    depths: range(ok.map((c) => c.D)),
    reasons_de: [...reasons.entries()].sort((a, c) => c[1] - a[1]).slice(0, 5).map(([x, n]) => `${x} (${n}×)`),
    sizes: sizesOf(r),
    preview,
    rooms,
  };
}

/** Feldgrößen je Feldart: gelungen (in einer Schachtlage) oder mit dem ersten Grund des Fehlschlags */
function sizesOf(r: DerivabilityResult): CustomPatternBench['sizes'] {
  const by = new Map<string, Map<string, { ok: boolean; reason: string }>>();
  for (const c of r.cells) {
    if (!c.applicable) continue;
    const m3 = (v: number): string => String(Math.round(v) / 1000).replace('.', ',');
    const size = `${m3(c.W)} × ${m3(c.D)}`;
    const m0 = by.get(c.variant) ?? new Map<string, { ok: boolean; reason: string }>();
    by.set(c.variant, m0);
    const cur = m0.get(size);
    if (c.derived) m0.set(size, { ok: true, reason: '' });
    else if (!cur) m0.set(size, { ok: false, reason: (c.reasons_de[0] ?? '').replace(/^\S+ verworfen: /, '') });
  }
  return [...by.entries()].map(([variant, m0]) => ({
    variant,
    ok: [...m0.entries()].filter(([, v]) => v.ok).map(([k]) => k),
    failed: [...m0.entries()].filter(([, v]) => !v.ok).map(([size, v]) => ({ size, reason_de: v.reason })),
  }));
}

const fmt = (mmv: number) => (Math.round(mmv / 10) / 100).toFixed(2).replace(/0$/, '').replace('.', ',');
const SIDE_DE: Record<string, string> = { S: 'S (y = 0)', N: 'N (y = D)', W: 'W (x = 0)', E: 'O (x = W)' };

/** Lage eines Testfelds im Musterrahmen in Worten */
function frameText(f: FCtx): string {
  const fac = [...new Set(f.facades.map((l) => l.side).filter(Boolean))].map((x) => SIDE_DE[x!]).join(', ') || 'keine';
  const e = f.entry;
  const entry = e?.side ? `Eingang an ${SIDE_DE[e.side]} bei ${fmt(e.lo)}–${fmt(e.hi)} m` : 'Eingang innen';
  const sh = f.shafts.length ? `Schacht ${f.shafts.map((r) => `x ${fmt(r.x0)}–${fmt(r.x1)}, y ${fmt(r.y0)}–${fmt(r.y1)}`).join('; ')}` : 'kein Schacht';
  return `Fassaden ${fac}; ${entry}; ${sh}; Tagseite ${f.daySide}, Nachtseite ${f.nightSide}`;
}

function diagnose(pattern: UnitPattern, r: DerivabilityResult, P: ReturnType<typeof profileView>): CustomPatternBench['diagnosis'] {
  const ut = pattern.contract.template as UnitTypeKey;
  const fields: NonNullable<CustomPatternBench['diagnosis']>['fields'] = [];
  let ext: { mx: number; my: number } | null = null;
  for (const [variant, agg] of Object.entries(r.byVariant)) {
    const cells = r.cells.filter((c) => c.variant === variant && c.applicable);
    if (!cells.length || !agg) continue;
    const first = cells[0]!;
    const bc = benchContext(ut, first.variant, first.shaft, first.W / 1000, first.D / 1000, first.notch);
    if (!bc) continue;
    const ctx = forPattern(bc, pattern);
    const f = frameOf(ctx, 'pattern');
    try {
      ext ??= minExtents(pattern, pattern.axiom, ctx, P);
    } catch {
      ext = null;
    }
    // Feldgrößen im Musterrahmen (W entlang, D quer) der passenden Felder dieser Art
    const sizes = cells.map((c) => {
      const b2 = benchContext(ut, c.variant, c.shaft, c.W / 1000, c.D / 1000, c.notch);
      const g = b2 ? frameOf(forPattern(b2, pattern), 'pattern') : null;
      return g ? { W: g.W, D: g.D } : null;
    }).filter((x): x is { W: number; D: number } => !!x);
    const tooSmall = ext ? sizes.filter((z) => z.W < ext!.mx || z.D < ext!.my).length : 0;
    const Ws = sizes.map((z) => z.W);
    const Ds = sizes.map((z) => z.D);
    fields.push({
      variant,
      label_de: BENCH_VARIANT_LABEL_DE[variant as keyof typeof BENCH_VARIANT_LABEL_DE] ?? variant,
      frame_de: frameText(f),
      sizesM: Ws.length ? `entlang ${fmt(Math.min(...Ws))}–${fmt(Math.max(...Ws))} m × quer ${fmt(Math.min(...Ds))}–${fmt(Math.max(...Ds))} m` : '–',
      tooSmall,
      applicable: agg.applicable,
    });
  }
  return ext ? { minAlongM: Math.round(ext.mx / 10) / 100, minAcrossM: Math.round(ext.my / 10) / 100, fields } : { minAlongM: 0, minAcrossM: 0, fields };
}

/* ---------------- Anleitung für den Assistenten ---------------- */

/** Muster als Angabe des Assistenten (ohne Kennung und Herkunft; Vertrag mit Namen, falls einer passt) */
function asSpec(p: UnitPattern): Record<string, unknown> {
  const named = Object.entries(NAMED_CONTRACTS).find(([, c]) => JSON.stringify(c) === JSON.stringify(p.contract))?.[0];
  return { label_de: p.label_de, family: p.family, unitType: p.unitTypes[0], typologies: p.typologies, slotKinds: p.slotKinds, modes: p.modes, requires: p.requires, axiom: p.axiom, rules: p.rules, contract: named ?? p.contract };
}

let BOUND: Set<string> | null = null;
/** Namen der Verträge, die mit den Standardoptionen (Profil SN) an eine zertifizierte Instanz binden – einmal je Prozess */
function boundByDefault(): Set<string> {
  if (BOUND) return BOUND;
  const init = initData();
  const P = profileView(resolveProfile(init.rules, init.stateProfiles, { state: FALLBACK_STATE, funding: 'free', mode: 'standard' }));
  const probes: UnitPattern[] = Object.entries(NAMED_CONTRACTS).map(([name, c]) => ({
    id: `probe-${name}`, label_de: name, family: 'GENERIC', unitTypes: [c.template], typologies: [], slotKinds: [], modes: [], requires: 'true', axiom: 'U', rules: [], contract: c, prior: 0, refs: [],
  }));
  const cert = certifyLibrary(probes, init.rules, P);
  BOUND = new Set(cert.bindings.filter((b) => b.ok).map((b) => b.patternId.replace(/^probe-/, '')));
  return BOUND;
}

/** Vokabular, Verträge und Beispiele, aus denen der Assistent ein Muster baut (nur Lesen) */
export function customPatternGuide(unitType?: string) {
  // Beispiele, die auf dem Prüfstand ableitbar sind (zweiseitige Spännerwohnungen, Laubengang, Giebel)
  const byType: Record<string, string[]> = { '1Zi': ['LG-1Zi-a'], '2Zi': ['Z2-2Zi-DIELE-a', 'LG-2Zi-a'], '3Zi': ['Z2-3Zi-WK-a', 'Z2-3Zi-KERN-a'], '4Zi': ['Z2-4Zi-ENDE-a'], '5Zi': ['Z2-5Zi-ENDE-c-LO'] };
  const ids = unitType && byType[unitType] ? [...byType[unitType]!, 'Z2-3Zi-WK-a'] : ['Z2-3Zi-WK-a', 'Z2-2Zi-DIELE-a', 'LG-2Zi-a'];
  const ex = [...new Set(ids)]
    .map((id) => HAND_LIBRARY.find((p) => p.id === id))
    .filter((p): p is UnitPattern => !!p)
    .slice(0, 2);
  return {
    format_de: [
      'Prüfstand: das Muster wird allein (ohne Nachbarmuster und freie Suche) in einer festen Matrix von Feldbreiten, Tiefen 6,5–13 m, Feldarten und Schachtlagen abgeleitet; Mindestmaße, Türen und Bad am Schacht sind hart. Auch bewährte Handmuster gelingen nur in wenigen Prozent der Felder – entscheidend ist, dass es in den Feldern gelingt, für die das Muster gedacht ist.',
      'Ein Muster ist eine Grammatik auf dem Wohnungsfeld (Rechteck, Musterrahmen): along = x (0 … W), across = y (0 … D); die Tagseite liegt bei y = 0 (S). Wo Fassaden, Eingang und Schacht liegen, hängt von der Feldart ab – z. B. durchgesteckt im Zweispänner (dual): Fassaden bei y = 0 und y = D, Eingang SEITLICH an x = 0 (vom Kern/Podest, etwa in der Mitte der Tiefe), Schacht an der Trennwand. Einseitig (single) / Laubengang: Fassade bei y = 0, Eingang an y = D. design_unit_pattern meldet für jede Feldart die genaue Lage (diagnosis.fields[].frame_de) und die Feldgrößen – richte das Muster danach aus.',
      'anchor to "entry" legt ein Rechteck an den Eingang (bei seitlichem Eingang: an x = 0, h = Ausdehnung entlang y); der Rest geht an 1–2 Symbole. Für eine Diele am seitlichen Eingang z. B. zuerst längs (along) eine Spalte an x = 0 abteilen.',
      'Regeln (rules): je Symbol (lhs) eine oder mehrere Regeln, beginnend beim axiom (meist "U"). rhs.kind:',
      '  split  – teilt längs (along) oder quer (across) in children [{sym, size}], order fixed | mirrorable;',
      '  anchor – setzt sym an eine Stelle (to: entry | shaft | core | facadeDay | facadeNight | party) mit Breite w und Höhe h, der Rest geht an 1–2 Symbole rest;',
      '  choice – Alternativen alts [{sym, prior}] (kleiner prior = bevorzugt);',
      '  room   – Blatt: Raum {type, tag}; tag muss im Vertrag stehen und denselben Typ haben. Zwei room-Regeln mit demselben tag ergeben einen L-Raum.',
      '  void   – Kerbe/Schacht (leer).',
      'size: {min, pref, max} in Metern (Raster 0,125 m), rest: true nimmt den Rest, grow/shrink gewichten. Jede Regel hat id (eindeutig), refs (Regelwerk-Kürzel, darf leer sein) und why_de (Begründung).',
      'requires / guard: sichere Bedingungssprache, z. B. "ctx.depth >= 10 && ctx.facades >= 2", "ctx.dual", "box.touches(\'N\')", "ctx.width <= 9". ctx-Felder: width, depth (m), area, facades, dual, entrySide, hasShaft, gallery, voids, nightFacade, kind, typology, mode, unitType.',
      'Vertrag (contract): Name eines vorhandenen Vertrags oder {template, tags: [{tag, type}], intents: [{a, b, kind}]} mit kind door | open | entrance | adjShaft (b = Tag, "EXT" oder "SHAFT"). Ein eigener Vertrag muss einer zertifizierten Zugangsform der Wohnungsvorlage entsprechen (Diele/Flur als Verteiler, Bad am Schacht, Wohnraum am Freisitz) – sonst meldet die Prüfung, was abweicht.',
      'Freisitz (FREISITZ, tag f) steht im Vertrag, wird aber vom Generator gesetzt – keine room-Regel nötig (außer Loggia im Umriss).',
      'slotKinds: dual (zweiseitig belichtet), single (einseitig), corner, head (Kopf), L, point. typologies: Einspaenner, Zweispaenner, Dreispaenner, Vierspaenner, Punkthaus, Laubengang, Mittelgang (leer = alle).',
      'family: DIELE_MITTELZONE, DURCHWOHNEN, NACHTFLUR, RING, KOPF, LAUBENGANG, EINSEITIG, PUNKT_ECK, GENERIC.',
    ],
    roomTypes: ['WOHNEN', 'WOHNKUECHE', 'ESSEN', 'KUECHE', 'KOCHNISCHE', 'SCHLAFEN', 'ZIMMER', 'SCHALTZIMMER', 'DIELE', 'FLUR', 'BAD', 'WC', 'ABSTELL', 'FREISITZ'],
    typicalSizesM: {
      wohnen: { min: 3.125, pref: 4.375 }, wohnkueche: { min: 4.0, pref: 5.0 }, kueche: { min: 2.0, pref: 2.8, max: 3.8 }, schlafen: { min: 2.875, pref: 3.625 }, zimmer: { min: 2.5, pref: 3.0 },
      diele: { min: 1.625, pref: 2.0, max: 3.25 }, flur: { min: 1.125, pref: 1.25, max: 1.625 }, bad: { min: 1.875, pref: 2.375, max: 3.25 }, wc: { min: 1.375, pref: 1.5, max: 2.0 }, abstell: { min: 0.75, pref: 1.25, max: 2.25 },
    },
    // nur Verträge, die in der Standardberechnung an eine zertifizierte Zugangsform binden (ohne Option „Vorlagenvarianten“)
    contracts: Object.entries(NAMED_CONTRACTS)
      .filter(([name, c]) => (!unitType || c.template === unitType) && boundByDefault().has(name))
      .map(([name, c]) => ({ name, unitType: c.template, rooms: c.tags.map((t) => `${t.tag}:${t.type}`).join(', '), doors: c.intents.map((i) => `${i.a}–${i.b}${i.kind === 'door' ? '' : ` (${i.kind})`}`).join(', ') })),
    examples: ex.map(asSpec),
  };
}
