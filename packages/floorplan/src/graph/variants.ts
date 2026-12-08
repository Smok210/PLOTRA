/**
 * Template variants (RFC 013): named patches on a rules.json access-graph template (`unitTemplates.<Zi>.variants`).
 * A variant is expanded on its own (expandTemplate on the patched template, certified against the patched template:
 * the hard graph rules C-H1 … C-H9 always apply, a variant may only change topology and the depth bounds of
 * Regelwerk C4). Its instances are appended to the base instances, deduplicated by WL hash (a graph the base template
 * already produces stays a base instance) and carry `variant` (id, label, status, deviations) plus
 * `choices.variant`. With ExpandOptions.templateVariants absent or 'aus' nothing changes.
 *
 * Patch order: removeEdges (exact `a`/`b` strings of the template edge), removeNodes (node, its edges, its id in
 * 'd|fl' alternatives), addNodes, addEdges, depth overrides. Forbidden pairs (C-H2) cannot be patched.
 * Variant order: status 'vorlage' before 'sonderloesung', then id – a graph reachable from both keeps the label with
 * fewer deviations.
 */
import { RulesSchemaError, cmpStr } from '@/core';
import type {
  ExpandOptions, GraphInstance, ProfileView, TemplateEdge, TemplateVariant, TemplateVariantMode, UnitTemplate,
} from '@/model';
import { expandTemplate } from './expand';

/** kebab-case ids ('gaeste-wc', 'wc-am-flur'). */
export const VARIANT_ID_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

const STATUS_RANK: Readonly<Record<TemplateVariant['status'], number>> = { vorlage: 0, sonderloesung: 1 };

/** Ids of the variants of `tpl` enabled by `mode` ('vorlage' first, then 'sonderloesung'; by id within). */
export function variantIds(tpl: Pick<UnitTemplate, 'variants'>, mode: TemplateVariantMode | undefined): string[] {
  if (!mode || mode === 'aus' || !tpl.variants) return [];
  return Object.entries(tpl.variants)
    .filter(([, v]) => mode === 'sonderloesungen' || v.status === 'vorlage')
    .sort((a, b) => STATUS_RANK[a[1].status] - STATUS_RANK[b[1].status] || cmpStr(a[0], b[0]))
    .map(([id]) => id);
}

/**
 * Effective template of variant `id` (deep copy, same key, without `variants`). Throws RulesSchemaError for an
 * unknown variant or a patch that does not fit the template (data error in rules.json).
 */
export function applyVariant(tpl: UnitTemplate, id: string): UnitTemplate {
  const path = `unitTemplates.${tpl.key}.variants.${id}`;
  const v = tpl.variants?.[id];
  if (!v) throw new RulesSchemaError(path, 'Vorlagenvariante fehlt');
  if (!VARIANT_ID_RE.test(id)) throw new RulesSchemaError(path, 'Varianten-Id nicht in kebab-case');
  return applyPatch(tpl, path, v.patch);
}

/** Applies a variant patch (see module comment for the order) to a deep copy of `tpl` without `variants`. */
function applyPatch(tpl: UnitTemplate, path: string, patch: TemplateVariant['patch']): UnitTemplate {
  const out: UnitTemplate = structuredClone(tpl);
  delete out.variants;
  const ag = out.accessGraph;
  const p = patch;
  const err = (msg: string): never => {
    throw new RulesSchemaError(`${path}.patch`, msg);
  };

  for (const r of p.removeEdges ?? []) {
    const i = ag.edges.findIndex((e) => e.a === r.a && e.b === r.b);
    if (i < 0) err(`removeEdges: Kante ${r.a}–${r.b} gibt es in der Vorlage nicht`);
    ag.edges.splice(i, 1);
  }
  for (const nid of p.removeNodes ?? []) {
    const n = ag.nodes.find((x) => x.id === nid);
    if (!n) err(`removeNodes: Knoten '${nid}' gibt es in der Vorlage nicht`);
    if (n?.type === 'EXT') err('removeNodes: der Eingang (EXT) kann nicht entfernt werden');
    ag.nodes = ag.nodes.filter((x) => x.id !== nid);
    const ref = ag.nodes.find((x) => x.mayMergeWith === nid || x.inside === nid || x.ensuiteOf === nid);
    if (ref) err(`removeNodes: Knoten '${ref.id}' verweist auf '${nid}'`);
    const kept: TemplateEdge[] = [];
    for (const e of ag.edges) {
      if (e.b === nid) continue;
      const alts = e.a.split('|').filter((x) => x !== nid);
      if (!alts.length) continue;
      kept.push({ ...e, a: alts.join('|') });
    }
    ag.edges = kept;
  }
  for (const n of p.addNodes ?? []) {
    if (ag.nodes.some((x) => x.id === n.id)) err(`addNodes: Knoten-Id '${n.id}' gibt es schon`);
    ag.nodes.push(structuredClone(n));
  }
  const ids = new Set(ag.nodes.map((n) => n.id));
  for (const e of p.addEdges ?? []) {
    const alts = e.a.split('|');
    const bOk = ids.has(e.b) || (e.kind === 'adj' && e.b === 'SCHACHT');
    if (!bOk || alts.some((x) => !ids.has(x))) err(`addEdges: Kante ${e.a}–${e.b} verweist auf einen unbekannten Knoten`);
    if (ag.edges.some((x) => x.a === e.a && x.b === e.b)) err(`addEdges: Kante ${e.a}–${e.b} gibt es schon`);
    ag.edges.push(structuredClone(e));
  }
  if (p.maxDepth !== undefined) ag.maxDepth = p.maxDepth;
  if (p.maxDepthByType) ag.maxDepthByType = { ...ag.maxDepthByType, ...p.maxDepthByType };
  if (p.minDepthByType) ag.minDepthByType = { ...(ag.minDepthByType ?? {}), ...p.minDepthByType };
  // RFC 014 (U3): Wohnflur – certification admits one day room on the path to the bedrooms
  if (p.wohnflur !== undefined) ag.wohnflur = p.wohnflur;
  return out;
}

/**
 * Base instances of `tpl` followed by the new instances of every variant enabled by `opts.templateVariants`
 * (see module comment). Each expansion is capped by `opts.maxInstances` on its own. Deterministic.
 */
export function expandWithVariants(tpl: UnitTemplate, opts: ExpandOptions, P: ProfileView): GraphInstance[] {
  const base = expandTemplate(tpl, opts, P);
  const ids = variantIds(tpl, opts.templateVariants);
  if (!ids.length) return base;
  const seen = new Set(base.map((g) => g.wlHash));
  const extra: GraphInstance[] = [];
  const az = arbeitszimmerVariant(tpl);
  const code = CODE_VARIANTS.filter((c) => c.template === tpl.key);
  for (const id of [...ids, ...(az ? [ARBEITSZIMMER_ID] : []), ...code.map((c) => c.id)]) {
    const cv = code.find((c) => c.id === id);
    const v = id === ARBEITSZIMMER_ID ? ARBEITSZIMMER : cv ? cv.variant : (tpl.variants as Record<string, TemplateVariant>)[id] as TemplateVariant;
    const eff = id === ARBEITSZIMMER_ID ? (az as UnitTemplate) : cv ? applyPatch(tpl, `code.${id}`, cv.variant.patch) : applyVariant(tpl, id);
    for (const g of expandTemplate(eff, opts, P)) {
      if (seen.has(g.wlHash)) continue;
      seen.add(g.wlHash);
      extra.push({
        ...g,
        choices: { ...g.choices, variant: id },
        variant: { id, label_de: v.label_de, status: v.status, deviations_de: [...v.deviations_de] },
      });
    }
  }
  return [...base, ...extra];
}

/** Code-level template variant (Nutzer 05.11.2026), not in rules.json (a change there forces a re-ingest). */
export const ARBEITSZIMMER_ID = 'arbeitszimmer';
const ARBEITSZIMMER: TemplateVariant = {
  label_de: 'Zimmer an der Wohnküche (Arbeitszimmer ohne eigenen Flur)',
  status: 'vorlage',
  deviations_de: [],
  note_de: 'Nutzer 05.11.2026 (Giebelspänner-Nordwohnung): „Eingang → Diele → Bad und Schlafen (Nachtband) → Wohnküche → Zimmer; das Zimmer kann ein Arbeitszimmer sein und braucht keinen eigenen Flur.“',
  patch: {},
} as TemplateVariant;

/**
 * Variant 'arbeitszimmer': the Zimmer with the highest id may open to the Essbereich ('e', merged into the Wohnküche)
 * instead of Diele/Flur; certification admits that one day room on its path (wohnflur flag, check.ts C-H2 exception for
 * WOHNEN–ZIMMER through a merged node with ESSEN). Null for templates without ZIMMER or ESSEN.
 */
export function arbeitszimmerVariant(tpl: UnitTemplate): UnitTemplate | null {
  const ag = tpl.accessGraph;
  const essen = ag.nodes.find((n) => n.type === 'ESSEN');
  const last = ag.nodes.filter((n) => n.type === 'ZIMMER').map((n) => n.id).sort(cmpStr).slice(-1)[0];
  if (!essen || !last) return null;
  const i = ag.edges.findIndex((e) => e.b === last && e.kind === 'door' && e.required);
  if (i < 0) return null;
  const out: UnitTemplate = structuredClone(tpl);
  delete out.variants;
  const e = out.accessGraph.edges[i] as TemplateEdge;
  out.accessGraph.edges[i] = { ...e, a: [...e.a.split('|').filter((x) => x !== essen.id), essen.id].join('|') };
  out.accessGraph.wohnflur = true;
  return out;
}

/**
 * RFC 023 Laubengang tief (Nutzerskizze 05.11.2026), code-level template variants (not in rules.json – a change there
 * forces a re-ingest). Every room is a rectangle, so the Diele at the gallery and the corridor beside the inner bath are
 * two rooms (DIELE + FLUR):
 *  - 'laubengang-flur' (2 Zi; Nutzer 05.11.2026 „Bad breiter … von der Diele aus nur in die Wohnküche, das Bad vom
 *    verkürzten Nachtflur“): Diele at the gallery opens only to Essen/Wohnen (Wohnküche); a short Nachtflur off
 *    Essen/Wohnen serves Schlafen, Bad and Abstellraum (Wohnküche als Verteiler, wohnflur).
 *  - 'laubengang-3zi' (3 Zi): Diele only to Essen/Wohnen; Nachtflur from there to Schlafen, Bad, Abstellraum; the Zimmer
 *    opens to the Wohnküche (Arbeitszimmer without own corridor, Nutzer 05.11.2026); a second Abstellraum (Vorrat/HWR)
 *    off the Küche.
 *  - 'laubengang-ende' (4 Zi, end unit): as the 2 Zi for Diele, Küche, Nachtflur; the gable column (the only one that
 *    reaches into the gallery strip) is entered from Wohnen/Essen through a second Flur 'fl2' that serves both Zimmer
 *    and the WC.
 */
interface CodeVariant { id: string; template: string; variant: TemplateVariant }
const HALLE_NOTE = 'Swiss Dwellings v3 (Auswertung 08.12.2026, CC BY 4.0): Wohnhalle – alle Zimmer vom Wohnraum, rund 8 % von 25.565 Wohnungen; in DE regelkonform über den Essbereich als Halle (C-H2 verbietet Wohnen–Schlafen).';
const LG_NOTE = 'RFC 023 (Nutzerskizze 05.11.2026, Laubengang tief): Diele am Gang, Flur neben dem innenliegenden Bad, alle Räume Rechtecke.';
export const CODE_VARIANTS: readonly CodeVariant[] = [
  {
    // Nutzer 05.11.2026: „Bad breiter, sodass man von der Diele aus nur in die Wohnküche kommt und das Bad von dem
    // verkürzten Nachtflur erschließt“
    id: 'laubengang-flur',
    template: '2Zi',
    variant: {
      label_de: 'Diele am Laubengang nur zur Wohnküche, Nachtflur von der Wohnküche (Laubengang tief)',
      status: 'vorlage',
      deviations_de: [],
      note_de: LG_NOTE,
      patch: {
        removeEdges: [{ a: 'd', b: 's' }, { a: 'd', b: 'b' }, { a: 'd', b: 'a' }],
        addNodes: [{ id: 'fl', type: 'FLUR' }],
        addEdges: [
          { a: 'e|w', b: 'fl', kind: 'door|open', required: true },
          { a: 'fl', b: 's', kind: 'door', required: true },
          { a: 'fl', b: 'b', kind: 'door', required: true },
          { a: 'fl', b: 'a', kind: 'door|open', required: false },
        ],
        maxDepth: 5,
        maxDepthByType: { WOHNEN: 2, ESSEN: 3, KUECHE: 4, FLUR: 4, SCHLAFEN: 5, BAD: 5, ABSTELL: 5, FREISITZ: 4 },
        wohnflur: true,
      },
    } as TemplateVariant,
  },
  {
    // 3 Zi (Nutzer 05.11.2026 „Ja, 3 Zi bauen“): Diele nur zu Essen/Wohnen, Nachtflur von dort zu Schlafen, Bad und
    // Abstellraum, Zimmer an der Wohnküche (Arbeitszimmer ohne eigenen Flur), Vorrat/HWR an der Küche
    id: 'laubengang-3zi',
    template: '3Zi',
    variant: {
      label_de: 'Diele am Laubengang nur zur Wohnküche, Nachtflur und Zimmer von der Wohnküche (Laubengang tief)',
      status: 'vorlage',
      deviations_de: [],
      note_de: LG_NOTE,
      patch: {
        removeEdges: [{ a: 'd|fl', b: 's' }, { a: 'd|fl', b: 'z1' }, { a: 'd|fl', b: 'b' }, { a: 'd', b: 'fl' }, { a: 'd', b: 'k' }, { a: 'd', b: 'a' }],
        addNodes: [{ id: 'a2', type: 'ABSTELL' }],
        addEdges: [
          { a: 'e|w', b: 'fl', kind: 'door|open', required: true },
          { a: 'fl', b: 's', kind: 'door', required: true },
          { a: 'fl', b: 'b', kind: 'door', required: true },
          { a: 'fl', b: 'a', kind: 'door|open', required: false },
          { a: 'e|w', b: 'z1', kind: 'door', required: true },
          { a: 'k', b: 'a2', kind: 'door', required: false },
        ],
        maxDepth: 5,
        maxDepthByType: { WOHNEN: 3, ESSEN: 3, KUECHE: 4, FLUR: 4, SCHLAFEN: 5, ZIMMER: 4, BAD: 5, ABSTELL: 5, FREISITZ: 4 },
        wohnflur: true,
      },
    } as TemplateVariant,
  },
  {
    // RFC 024 § 6 Nr. 2 (Skizze 06.11.2026): 3 Zi Endwohnung neben dem Treppenkern – wie 'laubengang-3zi', aber
    // HWR/Vorrat von Essen/Wohnen (Giebelspalte unter der Treppe)
    id: 'laubengang-3zi-kern',
    template: '3Zi',
    variant: {
      label_de: 'Endwohnung neben dem Treppenkern: Diele nur zur Wohnküche, Nachtflur, Zimmer und HWR von der Wohnküche (Laubengang tief)',
      status: 'vorlage',
      deviations_de: [],
      note_de: LG_NOTE,
      patch: {
        removeEdges: [{ a: 'd|fl', b: 's' }, { a: 'd|fl', b: 'z1' }, { a: 'd|fl', b: 'b' }, { a: 'd', b: 'fl' }, { a: 'd', b: 'k' }, { a: 'd', b: 'a' }],
        addNodes: [{ id: 'a2', type: 'ABSTELL' }],
        addEdges: [
          { a: 'e|w', b: 'fl', kind: 'door|open', required: true },
          { a: 'fl', b: 's', kind: 'door', required: true },
          { a: 'fl', b: 'b', kind: 'door', required: true },
          { a: 'fl', b: 'a', kind: 'door|open', required: false },
          { a: 'e|w', b: 'z1', kind: 'door', required: true },
          { a: 'e|w', b: 'a2', kind: 'door', required: false },
        ],
        maxDepth: 5,
        maxDepthByType: { WOHNEN: 3, ESSEN: 3, KUECHE: 4, FLUR: 4, SCHLAFEN: 5, ZIMMER: 4, BAD: 5, ABSTELL: 5, FREISITZ: 4 },
        wohnflur: true,
      },
    } as TemplateVariant,
  },
  {
    id: 'laubengang-ende',
    template: '4Zi',
    variant: {
      label_de: 'Endwohnung am Laubengang: Diele nur zur Wohnküche, Nachtflur und Giebelflur von der Wohnküche (Laubengang tief)',
      status: 'vorlage',
      deviations_de: [],
      note_de: LG_NOTE,
      patch: {
        removeEdges: [{ a: 'd', b: 'fl' }, { a: 'd', b: 'wc' }, { a: 'fl', b: 'z1' }, { a: 'fl', b: 'z2' }, { a: 'd|fl', b: 'a' }],
        addNodes: [{ id: 'fl2', type: 'FLUR' }],
        addEdges: [
          { a: 'e|w', b: 'fl', kind: 'door|open', required: true },
          { a: 'fl', b: 'a', kind: 'door|open', required: false },
          { a: 'e|w', b: 'fl2', kind: 'door|open', required: true },
          { a: 'fl2', b: 'z1', kind: 'door', required: true },
          { a: 'fl2', b: 'z2', kind: 'door', required: true },
          { a: 'fl2', b: 'wc', kind: 'door', required: true },
        ],
        maxDepth: 6,
        maxDepthByType: { WOHNEN: 2, ESSEN: 3, KUECHE: 4, FLUR: 4, SCHLAFEN: 5, BAD: 5, ABSTELL: 5, ZIMMER: 5, WC: 5, FREISITZ: 4 },
        wohnflur: true,
      },
    } as TemplateVariant,
  },
  {
    // Nutzer 08.12.2026 („Wohnhalle first“): Diele offen in die Esshalle, von dort die Individualräume; Wohnen und Küche
    // offen an der Halle, Bad und Abstellraum an der Diele
    id: 'wohnhalle',
    template: '2Zi',
    variant: {
      label_de: 'Wohnhalle: Diele in die Esshalle, Schlafen von der Halle, Wohnen und Küche offen daran',
      status: 'vorlage',
      deviations_de: [],
      note_de: HALLE_NOTE,
      patch: {
        removeEdges: [
          { a: 'd', b: 'w' },
          { a: 'd', b: 's' },
        ],
        addEdges: [
          { a: 'd', b: 'e', kind: 'door|open', required: true },
          { a: 'e', b: 's', kind: 'door', required: true },
        ],
        maxDepth: 4,
        maxDepthByType: { DIELE: 1, ESSEN: 2, WOHNEN: 3, KUECHE: 3, SCHLAFEN: 3, BAD: 2, ABSTELL: 2, FREISITZ: 4 },
        wohnflur: true,
      },
    } as TemplateVariant,
  },
  {
    // Nutzer 08.12.2026 („Wohnhalle first“): Diele offen in die Esshalle, von dort die Individualräume; Wohnen und Küche
    // offen an der Halle, Bad und Abstellraum an der Diele
    id: 'wohnhalle',
    template: '3Zi',
    variant: {
      label_de: 'Wohnhalle: Diele in die Esshalle, Schlafen und Zimmer von der Halle, Wohnen und Küche offen daran',
      status: 'vorlage',
      deviations_de: [],
      note_de: HALLE_NOTE,
      patch: {
        removeEdges: [
          { a: 'd', b: 'w' },
          { a: 'd|fl', b: 's' },
          { a: 'd|fl', b: 'z1' },
          { a: 'd|fl', b: 'b' },
          { a: 'd', b: 'fl' },
        ],
        removeNodes: ['fl'],
        addEdges: [
          { a: 'd', b: 'e', kind: 'door|open', required: true },
          { a: 'e', b: 's', kind: 'door', required: true },
          { a: 'e', b: 'z1', kind: 'door', required: true },
          { a: 'd', b: 'b', kind: 'door', required: true },
        ],
        maxDepth: 4,
        maxDepthByType: { DIELE: 1, ESSEN: 2, WOHNEN: 3, KUECHE: 3, SCHLAFEN: 3, ZIMMER: 3, BAD: 2, ABSTELL: 2, FREISITZ: 4 },
        wohnflur: true,
      },
    } as TemplateVariant,
  },

];
