import { describe, expect, it } from 'vitest';
import type { DoorIntent, RoomType, UnitNodeType, UnitTypeKey } from '@/model';
import { UNIT_TYPE_KEYS } from '@/model';
import { certifyLibrary, templateEdges } from '@/graph';
import { makeProfileView, makeRulesJson } from '../../../../test/fixtures/builders';
import { compilePattern, patternErrors } from '../engine/extents';
import { typeOfTag } from '../engine/tags';

/** Extension nodes of graph/expand that a contract may carry besides the template nodes (RFC 011/021). */
const EXTENSION_TAGS: ReadonlySet<string> = new Set(['hwr', 'b2', 'ak']);
import { HAND_PREVIEW, LIBRARY, WOHNFLUR_LIBRARY } from './index';

/**
 * Authoring checks of the pattern library against the rules.json unit templates – a local approximation of the
 * graph certification (graph.bindContracts of A3 is the authority; see module-contracts §4.5/§4.7).
 */
const RULES = makeRulesJson();
/** default library and the Phase-D hand patterns under review (preview only) – same authoring checks */
const AUTHORED = [...LIBRARY, ...HAND_PREVIEW];

function templateEdgeFor(t: UnitTypeKey, a: string, b: string, kind: DoorIntent['kind']): boolean {
  const tpl = RULES.unitTemplates[t].accessGraph;
  const ma = a.split('+');
  const mb = b === 'EXT' ? ['ext'] : b.split('+');
  // the edges as the expansion uses them (graph/expand templateEdges: a Zimmer at the Diele of an open corridor)
  return templateEdges(tpl).some((e) => {
    const ea = e.a.split('|');
    const eb = e.b.split('|');
    const kinds = e.kind.split('|');
    const kindOk = kind === 'entrance' ? kinds.includes('door') : kinds.includes(kind);
    const fwd = ea.some((x) => ma.includes(x)) && eb.some((x) => mb.includes(x));
    const bwd = ea.some((x) => mb.includes(x)) && eb.some((x) => ma.includes(x));
    return kindOk && (fwd || bwd);
  });
}

describe('Musterbibliothek', () => {
  it('jedes Muster bindet an genau eine zertifizierte Instanz (graph.certifyLibrary, SN und BY, alle Modi)', () => {
    for (const st of ['SN', 'BY'] as const) for (const mode of ['standard', 'BF', 'R'] as const) {
      const cert = certifyLibrary(AUTHORED, RULES, makeProfileView(st, mode));
      expect(cert.errors).toEqual([]);
      for (const p of AUTHORED) {
        const b = cert.bindings.find((x) => x.patternId === p.id);
        expect(b?.ok, `${st}/${mode} ${p.id}: ${b?.mismatch_de ?? ''}`).toBe(true);
        expect(b?.instanceId).toBeTruthy();
      }
    }
  });

  it('RFC 022: Wohnflur-Muster binden mit Vorlagenvarianten an genau eine zertifizierte Instanz (SN und BY, alle Modi)', () => {
    for (const st of ['SN', 'BY'] as const) for (const mode of ['standard', 'BF', 'R'] as const) {
      const cert = certifyLibrary(WOHNFLUR_LIBRARY, RULES, makeProfileView(st, mode), { templateVariants: 'vorlagen' });
      expect(cert.errors).toEqual([]);
      for (const p of WOHNFLUR_LIBRARY) expect(cert.bindings.find((x) => x.patternId === p.id)?.ok, `${st}/${mode} ${p.id}`).toBe(true);
    }
  });

  it('≥ 10 Muster, eindeutige Ids, alle Typen 1Zi–5Zi, die geforderten Familien', () => {
    expect(LIBRARY.length).toBeGreaterThanOrEqual(10);
    expect(new Set(LIBRARY.map((p) => p.id)).size).toBe(LIBRARY.length);
    for (const t of UNIT_TYPE_KEYS) expect(LIBRARY.some((p) => p.unitTypes.includes(t))).toBe(true);
    const fam = new Set(LIBRARY.map((p) => p.family));
    for (const f of ['DIELE_MITTELZONE', 'DURCHWOHNEN', 'NACHTFLUR', 'LAUBENGANG', 'EINSEITIG', 'PUNKT_ECK'] as const) expect(fam.has(f)).toBe(true);
    // MVP list of module-contracts §4.7
    for (const id of ['Z2-2Zi-DIELE-a', 'Z2-3Zi-DURCH-a', 'Z2-3Zi-DIELE_MZ-a', 'Z2-4Zi-NACHTFLUR-a', 'Z3-2Zi-EINSEITIG-a', 'LG-1Zi-a', 'LG-2Zi-a', 'LG-3Zi-a', 'PH-3Zi-ECK-a', 'PH-4Zi-ECK-a']) {
      expect(LIBRARY.some((p) => p.id === id)).toBe(true);
    }
  });

  for (const p of AUTHORED) {
    describe(p.id, () => {
      it('ist autorenfehlerfrei und kompilierbar, Guards sind gültig', () => {
        expect(patternErrors(p)).toEqual([]);
        expect(() => compilePattern(p)).not.toThrow();
        expect(p.label_de.length).toBeGreaterThan(10);
        expect(p.unitTypes).toContain(p.contract.template);
      });

      it('Vertrag: Tags = Template-Knoten (Merge-Konvention), Typen konsistent', () => {
        const tpl = RULES.unitTemplates[p.contract.template].accessGraph;
        // the extension nodes of graph/expand (HWR, en-suite bath, Ankleide – RFC 011/021) are no template nodes
        const nodeIds = new Set([...tpl.nodes.map((n) => n.id), ...EXTENSION_TAGS]);
        for (const t of p.contract.tags) {
          expect(typeOfTag(t.tag)).toBe(t.type);
          for (const m of t.tag.split('+')) expect(nodeIds.has(m)).toBe(true);
          const members = t.tag.split('+');
          if (members.length > 1) {
            // every member except the first merges into (or lies inside) another member
            const ok = members.every((m) => {
              const n = tpl.nodes.find((x) => x.id === m);
              return members.length === 1 || members.some((o) => o !== m && (n?.mayMergeWith === o || n?.inside === o || tpl.nodes.find((x) => x.id === o)?.mayMergeWith === m || tpl.nodes.find((x) => x.id === o)?.inside === m));
            });
            expect(ok).toBe(true);
          }
        }
        // required (non-optional) template nodes are present
        for (const n of tpl.nodes) {
          if (n.optional || n.type === 'EXT') continue;
          expect(p.contract.tags.some((t) => t.tag.split('+').includes(n.id))).toBe(true);
        }
      });

      it('Vertrag: nur Template-Kanten, keine verbotenen Kanten, kein Durchgangszimmer, ein Eingang über die Diele', () => {
        const t = p.contract.template;
        const tpl = RULES.unitTemplates[t].accessGraph;
        const typeOf = new Map<string, RoomType>(p.contract.tags.map((x) => [x.tag, x.type]));
        const typeU = (tag: string): UnitNodeType => (tag === 'EXT' ? 'EXT' : (typeOf.get(tag) as RoomType));
        let entrances = 0;
        const doorDeg = new Map<string, number>();
        for (const it of p.contract.intents) {
          expect(it.a === 'EXT' || typeOf.has(it.a)).toBe(true);
          if (it.kind === 'adjShaft') {
            expect(it.b).toBe('SHAFT');
            if (!EXTENSION_TAGS.has(it.a)) expect(tpl.edges.some((e) => e.b === 'SCHACHT' && it.a.split('+').includes(e.a))).toBe(true);
            continue;
          }
          // extension edge: the en-suite bath / Ankleide hangs on the bedroom (graph/expand, RFC 011/021)
          if (EXTENSION_TAGS.has(it.b) && it.kind === 'door') {
            expect(typeOf.get(it.a)).toBe('SCHLAFEN');
            continue;
          }
          if (it.kind === 'entrance') {
            entrances++;
            expect(typeOf.get(it.a)).toBe('DIELE');
          } else expect(typeOf.has(it.b)).toBe(true);
          expect(templateEdgeFor(t, it.a, it.b, it.kind)).toBe(true);
          const pair = [typeU(it.a), typeU(it.b === 'EXT' ? 'EXT' : it.b)];
          for (const [x, y] of tpl.forbidden) expect((pair[0] === x && pair[1] === y) || (pair[0] === y && pair[1] === x)).toBe(false);
          if (it.kind !== 'open') for (const tag of [it.a, it.b]) doorDeg.set(tag, (doorDeg.get(tag) ?? 0) + 1);
        }
        expect(entrances).toBe(1);
        for (const [tag, type] of typeOf) {
          if (type === 'SCHLAFEN' || type === 'ZIMMER' || type === 'BAD' || type === 'WC') expect(doorDeg.get(tag) ?? 1).toBe(1);
        }
        // every template SCHACHT adjacency of a present node is in the contract
        for (const e of tpl.edges) {
          if (e.b !== 'SCHACHT') continue;
          const tag = p.contract.tags.find((x) => x.tag.split('+').includes(e.a))?.tag;
          if (tag) expect(p.contract.intents.some((i) => i.kind === 'adjShaft' && i.a === tag)).toBe(true);
        }
      });
    });
  }
});
