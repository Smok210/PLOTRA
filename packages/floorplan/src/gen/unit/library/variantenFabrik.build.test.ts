import { DEFAULT_PROJECT_OPTIONS } from '@/model';
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import type { LibraryCertification, ProfileView, SlotContext, UnitDerivation, UnitPattern } from '@/model';
import { certifyLibrary } from '@/graph';
import { makeProfileView, makeRulesJson } from '../../../../test/fixtures/builders';
import { arrangementSignature } from '../arrangement';
import { flagsOf } from '../engine/design';
import { benchMatrix, benchVariantsOf, derivationQuality, derivePatternOnly, forPattern } from './derivability';
import { FACTORY_PARENTS } from './index';
import { buildVariant, moveCode, parseCode, singleMoves, variantId } from './variantenFabrik';
import { baukastenCandidates } from './zonenBaukasten';

/**
 * Bench run of the Variantenfabrik (variantenFabrik.ts). Gated behind VARIANTEN_BUILD=1 because it runs a few
 * thousand candidate variants through the derivability bench and the field corpus of real sections (most hand
 * patterns only derive with the core, shaft and entry of a real section). Sharded so that it can run in parallel:
 *
 *   VARIANTEN_KORPUS=1 VARIANTEN_TMP=<dir> npx vitest run test/review/varianten-korpus.test.ts   (engine built)
 *   VARIANTEN_BUILD=1 VARIANTEN_SHARD=0/8 VARIANTEN_TMP=<dir> npx vitest run src/gen/unit/library/variantenFabrik.build.test.ts
 *   … one process per shard …
 *   VARIANTEN_MERGE=1 VARIANTEN_TMP=<dir> npx vitest run src/gen/unit/library/variantenFabrik.build.test.ts
 *
 * The merge writes src/gen/unit/library/varianten.json (committed, source of truth for the library).
 *
 * A candidate is kept when its best layout passes the quality check of the bench (derivationQuality) in at least one
 * bench or corpus context, carries no design flag its parent does not carry there (Diele größer als Wohnen, Raumhierarchie,
 * Nassraum an der Tagesfassade …), and differs in at least one context from the layouts of its parent and of the
 * variants kept before it (otherwise it only repeats a mirrored order the parent already tries). Stage 1 runs the
 * single moves; stage 2 the pairs of derivable single moves on different splits. At most MAX_PER_PARENT variants per
 * parent pattern.
 */
const MAX_PER_PARENT = 16;

type Sigs = Map<string, { sig: string; flags: number }>;

/** Raumanordnung ohne Maße (arrangement.ts): eine verschobene Trennwand ist kein neuer Grundriss (Nutzer 05.12.2026). */
function signature(d: UnitDerivation): string {
  return arrangementSignature(d.rooms);
}

/** Fields of real sections (test/review/varianten-korpus.test.ts → <VARIANTEN_TMP>/korpus.json), if built. */
function korpus(): SlotContext[] {
  const f = join(process.env.VARIANTEN_TMP ?? '', 'korpus.json');
  return existsSync(f) ? (JSON.parse(readFileSync(f, 'utf8')) as SlotContext[]) : [];
}
let KORPUS: SlotContext[] | null = null;

/** Contexts of a pattern: the bench contexts of its Zi and slot kinds, then the corpus fields of its unit types. */
function contextsOf(p: UnitPattern): [string, SlotContext][] {
  KORPUS ??= korpus();
  const bench = benchVariantsOf(p).flatMap((v) => benchMatrix(p.contract.template, v).map((bc) => [bc.id, forPattern(bc, p)] as [string, SlotContext]));
  return [...bench, ...KORPUS.filter((c) => p.unitTypes.includes(c.unitType)).map((c) => [`K:${c.cacheKey}`, c] as [string, SlotContext])];
}

/** Best quality-passing layout per context of a pattern (signature, number of design flags). */
function benchSigs(p: UnitPattern, cert: LibraryCertification, P: ProfileView): Sigs {
  const out: Sigs = new Map();
  for (const [key, ctx] of contextsOf(p)) {
    const run = derivePatternOnly(ctx, p, cert, P);
    const best = run.derivations.find((d) => derivationQuality(d, ctx, P).ok);
    if (best) out.set(key, { sig: signature(best), flags: flagsOf(best.costTerms).length });
  }
  return out;
}

/** Proof context of a kept pattern: a context with a new layout, bench contexts first (smaller fixture). */
function proofOf(novel: string[]): string {
  return novel.find((k) => !k.startsWith('K:')) ?? novel[0]!;
}

function runParent(parent: UnitPattern, P: ProfileView): { kept: string[]; base: Sigs; proofs: Record<string, string>; sigs: Record<string, Record<string, string>> } {
  const singles = singleMoves(parent).map(moveCode);
  if (!singles.length) return { kept: [], base: benchSigs(parent, certifyLibrary([parent], makeRulesJson(), P, { templateVariants: DEFAULT_PROJECT_OPTIONS.templateVariants }), P), proofs: {}, sigs: {} };
  const all = (codes: string[]) => codes.map((c) => buildVariant(parent, c));
  const cert = certifyLibrary([parent, ...all(singles)], makeRulesJson(), P, { templateVariants: DEFAULT_PROJECT_OPTIONS.templateVariants });
  const base = benchSigs(parent, cert, P);
  const seen = new Map<string, Set<string>>();
  for (const [k, s] of base) seen.set(k, new Set([s.sig]));
  const kept: string[] = [];
  const proofs: Record<string, string> = {};
  const vsigs: Record<string, Record<string, string>> = {};
  const derivable: string[] = [];
  const consider = (code: string, c: LibraryCertification) => {
    const sigs = benchSigs(buildVariant(parent, code), c, P);
    const ok = [...sigs].filter(([k, s]) => s.flags <= (base.get(k)?.flags ?? 0));
    if (!ok.length) return;
    derivable.push(code);
    if (kept.length >= MAX_PER_PARENT) return;
    const novel = ok.filter(([k, s]) => !seen.get(k)?.has(s.sig)).map(([k]) => k);
    if (!novel.length) return;
    kept.push(code);
    proofs[variantId(parent.id, code)] = proofOf(novel);
    vsigs[variantId(parent.id, code)] = Object.fromEntries(ok.map(([k, s]) => [k, s.sig]));
    for (const [k, s] of ok) (seen.get(k) ?? seen.set(k, new Set()).get(k)!).add(s.sig);
  };
  for (const code of singles) consider(code, cert);
  const ds = derivable.slice();
  const pairs: string[] = [];
  for (let a = 0; a < ds.length; a++) for (let b = a + 1; b < ds.length; b++) {
    if (parseCode(ds[a]!)[0]!.rule !== parseCode(ds[b]!)[0]!.rule) pairs.push(`${ds[a]}+${ds[b]}`);
  }
  if (pairs.length && kept.length < MAX_PER_PARENT) {
    const cert2 = certifyLibrary([parent, ...all(pairs)], makeRulesJson(), P, { templateVariants: DEFAULT_PROJECT_OPTIONS.templateVariants });
    for (const code of pairs) {
      if (kept.length >= MAX_PER_PARENT) break;
      consider(code, cert2);
    }
  }
  return { kept, base, proofs, sigs: vsigs };
}

describe.runIf(process.env.VARIANTEN_BUILD)('Variantenfabrik: Prüfstandlauf', () => {
  it('prüft die Kandidaten eines Teils der Muster und schreibt das Teilergebnis', () => {
    const [i, n] = (process.env.VARIANTEN_SHARD ?? '0/1').split('/').map(Number) as [number, number];
    const dir = process.env.VARIANTEN_TMP!;
    mkdirSync(dir, { recursive: true });
    const P = makeProfileView('SN');
    const out: Record<string, string[]> = {};
    const hand: Record<string, string[]> = {};
    const proofs: Record<string, string> = {};
    const vsigs: Record<string, Record<string, string>> = {};
    FACTORY_PARENTS.forEach((p, k) => {
      if (k % n !== i) return;
      const t = Date.now();
      const r = runParent(p, P);
      out[p.id] = r.kept;
      Object.assign(proofs, r.proofs);
      Object.assign(vsigs, r.sigs);
      for (const [key, s] of r.base) (hand[key] ??= []).push(s.sig);
      console.log(`${p.id}: ${r.kept.length} Varianten (${Math.round((Date.now() - t) / 1000)} s)`);
    });
    writeFileSync(join(dir, `shard-${i}.json`), JSON.stringify(out));
    writeFileSync(join(dir, `hand-${i}.json`), JSON.stringify(hand));
    writeFileSync(join(dir, `proof-${i}.json`), JSON.stringify(proofs));
    writeFileSync(join(dir, `vsig-${i}.json`), JSON.stringify(vsigs));
    // Zonenbaukasten (zonenBaukasten.ts): layouts per context of each derivable candidate without design flags;
    // the novelty check runs in the merge (in id order across all shards)
    const cands = baukastenCandidates();
    const cert = certifyLibrary(cands, makeRulesJson(), P, { templateVariants: DEFAULT_PROJECT_OPTIONS.templateVariants });
    const bk: Record<string, Record<string, string>> = {};
    cands.forEach((p, k) => {
      if (k % n !== i) return;
      const ok = [...benchSigs(p, cert, P)].filter(([, s]) => s.flags === 0);
      if (ok.length) bk[p.id] = Object.fromEntries(ok.map(([key, s]) => [key, s.sig]));
    });
    console.log(`Zonenbaukasten: ${Object.keys(bk).length} ableitbare Kandidaten in diesem Teil`);
    writeFileSync(join(dir, `bk-${i}.json`), JSON.stringify(bk));
  }, 7_200_000);
});

describe.runIf(process.env.VARIANTEN_MERGE)('Variantenfabrik: Teilergebnisse zusammenführen', () => {
  it('schreibt src/gen/unit/library/varianten.json', () => {
    const dir = process.env.VARIANTEN_TMP!;
    const variants: Record<string, string[]> = {};
    for (const f of readdirSync(dir).filter((x) => /^shard-\d+\.json$/.test(x))) Object.assign(variants, JSON.parse(readFileSync(join(dir, f), 'utf8')));
    expect(Object.keys(variants).length).toBe(FACTORY_PARENTS.length);
    const read = <T,>(re: RegExp): T => Object.assign({}, ...readdirSync(dir).filter((x) => re.test(x)).map((f) => JSON.parse(readFileSync(join(dir, f), 'utf8')))) as T;
    // Anordnungen der Handmuster gelten als bekannt: wer nur eine davon wiederholt (auch mit anderen Maßen), ist kein neuer Grundriss.
    // Bekannt heißt: in irgendeinem Feld – ein Muster, das dieselbe Raumanordnung nur in einem anderen Feld (andere Breite/Tiefe)
    // erzeugt, ist ebenfalls kein neuer Grundriss (jeder Bibliothekseintrag = eine eigene Raumanordnung).
    const known = new Set<string>();
    for (const f of readdirSync(dir).filter((x) => /^hand-\d+\.json$/.test(x))) {
      for (const sigs of Object.values(JSON.parse(readFileSync(join(dir, f), 'utf8')) as Record<string, string[]>)) for (const s of sigs) known.add(s);
    }
    const seen = { get: (_k: string) => known };
    const addSeen = (sigs: [string, string][]) => { for (const [, s] of sigs) known.add(s); };
    const proofs: Record<string, string> = {};
    const shardProofs = read<Record<string, string>>(/^proof-\d+\.json$/);
    // Variantenfabrik: eine Variante bleibt, wenn eine ihrer Anordnungen auch gegenüber allen Handmustern und früheren Varianten neu ist
    const vsigs = read<Record<string, Record<string, string>>>(/^vsig-\d+\.json$/);
    const sorted: Record<string, string[]> = {};
    for (const id of FACTORY_PARENTS.map((p) => p.id).sort()) {
      for (const code of variants[id] ?? []) {
        const vid = variantId(id, code);
        const sigs = Object.entries(vsigs[vid] ?? {});
        const novel = sigs.filter(([k, s]) => !seen.get(k)?.has(s)).map(([k]) => k);
        if (!novel.length) continue;
        (sorted[id] ??= []).push(code);
        proofs[vid] = novel.includes(shardProofs[vid]!) ? shardProofs[vid]! : proofOf(novel);
        addSeen(sigs);
      }
    }
    for (const [id, codes] of Object.entries(sorted)) expect(new Set(codes.map((c) => variantId(id, c))).size).toBe(codes.length);
    console.log(`Variantenfabrik: ${Object.values(sorted).flat().length} Varianten aufgenommen`);
    const out = fileURLToPath(new URL('./varianten.json', import.meta.url));
    writeFileSync(out, `${JSON.stringify({ variants: sorted }, null, 2)}\n`);
    // Zonenbaukasten: keep a candidate when one of its layouts is new in its context (candidates in id order)
    const bk = read<Record<string, Record<string, string>>>(/^bk-\d+\.json$/);
    const kept: string[] = [];
    for (const id of Object.keys(bk).sort()) {
      const sigs = Object.entries(bk[id]!);
      const novel = sigs.filter(([k, s]) => !seen.get(k)?.has(s)).map(([k]) => k);
      if (!novel.length) continue;
      kept.push(id);
      proofs[id] = proofOf(novel);
      addSeen(sigs);
    }
    console.log(`Zonenbaukasten: ${kept.length} von ${Object.keys(bk).length} ableitbaren Kandidaten aufgenommen`);
    writeFileSync(fileURLToPath(new URL('./zonenBaukasten.json', import.meta.url)), `${JSON.stringify({ kept }, null, 2)}\n`);
    // Nachweisfelder: one context per kept pattern (bench id, or the corpus field itself) for the always-on test
    const korpusByKey = new Map(korpus().map((c) => [`K:${c.cacheKey}`, c]));
    const proofIds = Object.keys(proofs).sort();
    const contexts = Object.fromEntries([...new Set(proofIds.map((id) => proofs[id]!).filter((k) => k.startsWith('K:')))].sort().map((k) => [k, korpusByKey.get(k)!]));
    expect(Object.values(contexts).every(Boolean)).toBe(true);
    writeFileSync(fileURLToPath(new URL('../__tests__/fixtures/nachweisfelder.json', import.meta.url)), `${JSON.stringify({ proofs: Object.fromEntries(proofIds.map((id) => [id, proofs[id]])), contexts })}\n`);
  });
});
