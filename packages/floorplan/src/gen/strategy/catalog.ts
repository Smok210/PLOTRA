/**
 * Strategiekatalog (design/strategie-engine.md §5, §10; RFC 015): lädt die gebündelte Projektion von
 * research/derived/entwurfsstrategien.json ('bkgh-design-strategies/1', Version ≥ 2), prüft sie mit zod und baut die
 * StrategyRegistry: Merkmalsnamen müssen im Vokabular (`features`) stehen, Operatornamen im Operator-Vokabular
 * (`OPERATOR_VOCAB`, operators.ts) – sonst wird der EINTRAG abgelehnt (mit Grund), nicht der Katalog.
 *
 * Bündelung: interner Testgenerator (RFC 014 U4, RFC 015) – scripts/copy-data.mjs schreibt eine strikte Projektion
 * ohne Studienbezug (Kritik Recht R5) nach src/data/derived/. Fehlt die Datei, ist die Registry leer (Engine aus).
 */
import { z } from 'zod';
import { hashHex } from '@/core';
import { OPERATOR_VOCAB, opBase } from './operators';
import strategiesJson from '@/data/derived/entwurfsstrategien.json';

const num = z.number().finite();
const txt = z.string();

export type CondOp = 'in' | 'nin' | 'between' | 'ge' | 'le' | 'gt' | 'lt' | 'eq' | 'is';
export interface CondClause { f: string; op: CondOp; v: unknown }
export type CondNode = { all: CondNode[] } | { any: CondNode[] } | CondClause;

const clause = z.object({ f: z.string().min(1), op: z.enum(['in', 'nin', 'between', 'ge', 'le', 'gt', 'lt', 'eq', 'is']), v: z.unknown() });
const condNode: z.ZodType<CondNode> = z.lazy(() =>
  z.union([z.object({ all: z.array(condNode).min(1) }), z.object({ any: z.array(condNode).min(1) }), clause]),
) as z.ZodType<CondNode>;

export type StrategyModus = 'standard' | 'beides' | 'sonderloesung';
export type StrategyStatus = 'ungeprueft' | 'freigegeben' | 'abgelehnt' | 'zurueckgestellt';
export type OperatorArt =
  | 'topologie' | 'geometrie' | 'geometrie-vorpass' | 'geometrie-nachpass' | 'geschoss' | 'geschoss-operator' | 'parameter' | 'polish' | 'programm' | 'vertrag';

const strategySchema = z.object({
  id: z.string().regex(/^ES-[A-Z]{2}\d{2}[a-z]?$/),
  familie: z.string(),
  name_de: txt,
  kurz_de: txt,
  modus: z.enum(['standard', 'beides', 'sonderloesung']),
  prior: num.min(0).max(1),
  p_konform: num.min(0).max(1).optional(),
  gruppe: z.string().optional(),
  ordnung: z.enum(['linear', 'zentral', 'dezentral', 'wohnflur']).optional(),
  bedingung_de: txt,
  bedingung: condNode,
  zug_de: txt,
  nutzen_de: txt,
  abwaegung: z.array(z.object({ regel: txt, klasse: txt, wirkung_de: txt })),
  evidenz: z.object({ nWhg: num.nullable().optional(), nSites: num.nullable().optional(), basis_de: txt.optional(), hinweis_de: txt.optional() }),
  operator: z.object({
    art: z.enum(['topologie', 'geometrie', 'geometrie-vorpass', 'geometrie-nachpass', 'geschoss', 'geschoss-operator', 'parameter', 'polish', 'programm', 'vertrag']),
    ops: z.array(z.string().min(1)).min(1),
    skizze: txt.optional(),
    benoetigt: z.array(txt).optional(),
  }),
  kombinierbar: z.array(z.string()),
  status: z.enum(['ungeprueft', 'freigegeben', 'abgelehnt', 'zurueckgestellt']),
  wm_de: txt.optional(),
});
const antiSchema = z.object({
  id: z.string().regex(/^ES-X\d{2}$/),
  name_de: txt,
  erkennung_de: txt,
  warum_de: txt,
  stattdessen: z.array(z.string()),
  umsetzung: txt,
  klasse: txt,
});
const catalogueSchema = z.object({
  schema: z.literal('bkgh-design-strategies/1'),
  version: z.number().int().min(2),
  licence: z.string(),
  source: z.string(),
  attribution_de: z.string().min(1),
  features: z.array(z.object({ key: z.string().min(1), de: txt })).min(1),
  regelklassen: z.array(z.object({ regel: txt, klasse: txt, standard: txt, sonderloesung: txt })),
  strategien: z.array(z.unknown()),
  vermeiden: z.array(z.unknown()),
});

export type StrategyDef = z.infer<typeof strategySchema>;
export type AntiPatternDef = z.infer<typeof antiSchema>;

export interface StrategyRegistry {
  /** catalogue version and content hash (trace, cacheKey) */
  version: number;
  hash: string;
  attribution_de: string;
  features: ReadonlySet<string>;
  featureLabels: ReadonlyMap<string, string>;
  /** loaded strategies (status not 'abgelehnt'/'zurueckgestellt'), sorted by id */
  strategies: readonly StrategyDef[];
  byId: ReadonlyMap<string, StrategyDef>;
  antiPatterns: readonly AntiPatternDef[];
  /** entries refused at load time (schema, unknown feature/operator, status) with a German reason */
  refused: readonly { id: string; reason_de: string }[];
  regelklassen: readonly { regel: string; klasse: string; standard: string; sonderloesung: string }[];
}

export class StrategyCatalogueError extends Error {}

function clauses(n: CondNode, out: CondClause[] = []): CondClause[] {
  if ('all' in n) n.all.forEach((c) => clauses(c, out));
  else if ('any' in n) n.any.forEach((c) => clauses(c, out));
  else out.push(n);
  return out;
}

/** Builds the registry from a parsed catalogue JSON (bundled projection or research file). Throws on a broken envelope. */
export function buildRegistry(raw: unknown): StrategyRegistry {
  const top = catalogueSchema.safeParse(raw);
  if (!top.success) throw new StrategyCatalogueError(`Strategiekatalog ungültig: ${top.error.issues.slice(0, 3).map((i) => `${i.path.join('.')}: ${i.message}`).join('; ')}`);
  const cat = top.data;
  const features = new Set(cat.features.map((f) => f.key));
  const featureLabels = new Map(cat.features.map((f) => [f.key, f.de] as const));
  const refused: { id: string; reason_de: string }[] = [];
  const strategies: StrategyDef[] = [];
  for (const e of cat.strategien) {
    const id = typeof (e as { id?: unknown })?.id === 'string' ? (e as { id: string }).id : '?';
    const p = strategySchema.safeParse(e);
    if (!p.success) {
      refused.push({ id, reason_de: `Eintrag ungültig (${p.error.issues[0]?.path.join('.') ?? ''}: ${p.error.issues[0]?.message ?? ''})` });
      continue;
    }
    const s = p.data;
    if (s.status === 'abgelehnt' || s.status === 'zurueckgestellt') {
      refused.push({ id, reason_de: `Status „${s.status}“` });
      continue;
    }
    const unknownF = clauses(s.bedingung).map((c) => c.f).filter((f) => !features.has(f));
    if (unknownF.length) {
      refused.push({ id, reason_de: `unbekanntes Merkmal ${[...new Set(unknownF)].join(', ')}` });
      continue;
    }
    const unknownOp = s.operator.ops.map(opBase).filter((o) => !OPERATOR_VOCAB.has(o));
    if (unknownOp.length) {
      refused.push({ id, reason_de: `unbekannter Operator ${unknownOp.join(', ')}` });
      continue;
    }
    strategies.push(s);
  }
  strategies.sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  const antiPatterns: AntiPatternDef[] = [];
  for (const e of cat.vermeiden) {
    const p = antiSchema.safeParse(e);
    if (p.success) antiPatterns.push(p.data);
    else refused.push({ id: String((e as { id?: unknown })?.id ?? '?'), reason_de: 'Vermeiden-Muster ungültig' });
  }
  return {
    version: cat.version,
    hash: hashHex([cat.version, strategies, antiPatterns]).slice(0, 16),
    attribution_de: cat.attribution_de,
    features,
    featureLabels,
    strategies,
    byId: new Map(strategies.map((s) => [s.id, s] as const)),
    antiPatterns,
    refused,
    regelklassen: cat.regelklassen,
  };
}

/** Empty registry (catalogue not bundled). */
export function emptyRegistry(): StrategyRegistry {
  return { version: 0, hash: 'none', attribution_de: '', features: new Set(), featureLabels: new Map(), strategies: [], byId: new Map(), antiPatterns: [], refused: [], regelklassen: [] };
}

// PLOTRA: statischer Import statt `import.meta.glob` (Kern ohne Vite lauffähig, siehe rules/loader.ts)
const BUNDLED: Record<string, unknown> = { '../../data/derived/entwurfsstrategien.json': strategiesJson };
let REGISTRY: StrategyRegistry | null = null;

/** The bundled catalogue (src/data/derived/entwurfsstrategien.json), validated once; empty when not shipped. */
export function strategyRegistry(): StrategyRegistry {
  if (REGISTRY) return REGISTRY;
  const raw = BUNDLED['../../data/derived/entwurfsstrategien.json'];
  REGISTRY = raw === undefined ? emptyRegistry() : buildRegistry(raw);
  return REGISTRY;
}
