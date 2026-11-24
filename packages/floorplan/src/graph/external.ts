/**
 * Zertifizierung externer Wohnungsgraphen (datensaetze-integration §2.6 „eine Wahrheit“, §1.2.1 M4, §3 AP-9).
 *
 * Die Pipeline (`datapipeline/`, Python) exportiert Graphen im Format `bkgh-unit-graph/1` (io.ts); dieses Modul
 * prüft sie mit DENSELBEN Funktionen wie der Generator:
 *  - `certify` (C-H1, C-H2, C-H3 inkl. En-suite-Ausnahme und ohne Türen zum Freisitz, C-H4, C-H5, C-H9 ohne
 *    Abstellraum-Pflicht (RFC 011 D1/D2), Tiefen der Vorlage) – dieselbe
 *    Regelfunktion, die `certifyAccessGraph` auf extrahierte Graphen anwendet;
 *  - `instanceWlHash` (WL-Hash, maßgeblich für Pipeline und App; kein zweiter Hash in Python);
 *  - Vorlagenbindung wie `bindContracts`: Treffer per WL-Hash auf genau eine zertifizierte Instanz der Vorlage
 *    (`certifyInstances` mit `defaultExpandOptions`, also inklusive Erweiterungsinstanzen; mit der Option
 *    `templateVariants` auch die Instanzen der Vorlagenvarianten, RFC 013); sonst optional die nächste Instanz nach
 *    GED (ged.ts).
 *
 * Nicht geprüft (Geometrie, Sache der Pipeline bzw. von rules/): C-H6 (Fassade/Belichtung), C-H7 (Erschließung im
 * Geschoss), C-H8 (Schachtabstand). Das Urteil heißt deshalb `graphPass`; das `dePass` der Pipeline ist
 * `graphPass ∧ ihre Geometrie-Gates` (§1.2.1 M4, Kritik-Runde §6.3 T3: Bestehensquoten je Wohnung).
 *
 * Alle Ausgaben sind deterministisch (sortierte Listen, keine Zeitstempel); Texte deutsch.
 */
import { cmpStr } from '@/core';
import {
  UNIT_TYPE_KEYS,
  type CertifiedInstance, type GraphRuleViolation, type ProfileView, type RulesJson, type TemplateVariantMode, type UnitTemplate,
  type UnitTypeKey,
} from '@/model';
import { certify, certifyInstances, defaultExpandOptions } from './certify';
import { type GedOptions, nearestByGed, type TypedGraph } from './ged';
import { type UnitGraphJson, parseUnitGraph, unitGraphToInstance } from './io';
import { templateFor } from './templates';
import { variantTemplate } from './variants';

export const CERT_VERDICT_SCHEMA = 'bkgh-cert-verdict/1' as const;

/** Hard graph rules that need geometry and are therefore not part of `graphPass`. */
export const EXTERNAL_NOT_CHECKED: readonly string[] = ['C-H6', 'C-H7', 'C-H8'];

export interface ExternalBinding {
  /** 'exact': WL hash hits exactly one certified instance; 'ambiguous': several; 'none': no hit */
  status: 'exact' | 'ambiguous' | 'none';
  /** instance ids with the same WL hash (sorted) */
  instanceIds: string[];
  /** nearest certified instance by GED (only for status 'none' and when enabled) */
  nearest: { instanceId: string; ged: number; similarity: number; exact: boolean } | null;
  /**
   * RFC 013: id of the template variant of the hit instance (only with ExternalCertifierOptions.templateVariants and
   * an exact hit on a variant instance); the graph is then certified against the variant template.
   */
  variant?: string;
}

/** One verdict line of `certify-external` (JSONL, schema `bkgh-cert-verdict/1`). */
export interface ExternalVerdict {
  schema: typeof CERT_VERDICT_SCHEMA;
  /** 1-based input line (0 when certifying a single object) */
  line: number;
  /** id of the input graph (or '#<line>' if unreadable) */
  id: string;
  /** input passed the schema and the graph consistency checks */
  valid: boolean;
  /** schema/consistency errors (German, sorted); empty when valid */
  errors: string[];
  unitType: UnitTypeKey | null;
  /** WL hash (canon.instanceWlHash) of the graph; null when invalid */
  wlHash: string | null;
  /** all checked hard graph rules pass (false when invalid) */
  graphPass: boolean;
  /** sorted rule ids of the violations (unique) */
  ruleIds: string[];
  violations: GraphRuleViolation[];
  /** '<ruleId>: <detail_de>' per violation, same order */
  reasons_de: string[];
  notChecked: string[];
  binding: ExternalBinding | null;
  /** profile hash of the rule profile used (P.data.hash) */
  profileHash: string;
}

export interface ExternalCertifierOptions {
  /** search the nearest certified instance by GED when the WL hash hits none (default true) */
  nearest?: boolean;
  ged?: GedOptions;
  /**
   * RFC 011 (D2) option „Durchgangszimmer vermeiden“ (default true). false ⇒ C-H3 does not reject pass-through
   * individual rooms (unless funding.noWalkThrough = 'muss'); CLI `--allow-pass-through`.
   */
  avoidPassThrough?: boolean;
  /**
   * RFC 013: also bind to the instances of the template variants ('vorlagen' | 'sonderloesungen'; default 'aus');
   * CLI `--template-variants <modus>`.
   */
  templateVariants?: TemplateVariantMode;
}

export interface ExternalCertifier {
  /** certifies one parsed JSON value */
  certifyValue(json: unknown, line?: number): ExternalVerdict;
  /** certifies one JSONL text line (JSON syntax errors become invalid verdicts) */
  certifyLine(text: string, line: number): ExternalVerdict;
  /** number of certified template instances per unit type (run log) */
  instanceCounts(): Record<UnitTypeKey, number>;
}

function typedOf(g: Pick<CertifiedInstance, 'nodes' | 'accessEdges'>): TypedGraph {
  return { nodes: g.nodes.map((n) => ({ id: n.id, type: n.type })), edges: g.accessEdges };
}

/**
 * Builds a certifier for one rule profile: templates and the certified instance library are prepared once
 * (≈ 100–150 ms), every call is then a pure function of the input.
 */
export function makeExternalCertifier(rules: RulesJson, P: ProfileView, options: ExternalCertifierOptions = {}): ExternalCertifier {
  const withNearest = options.nearest ?? true;
  const certOpts = { avoidPassThrough: options.avoidPassThrough ?? true };
  const templates = new Map<UnitTypeKey, UnitTemplate>();
  for (const t of UNIT_TYPE_KEYS) if (rules.unitTemplates[t]) templates.set(t, templateFor(rules, t));
  const tv = options.templateVariants && options.templateVariants !== 'aus' ? options.templateVariants : undefined;
  const instances = certifyInstances(rules, P, (t) => ({ ...defaultExpandOptions(rules, P, t), ...(tv ? { templateVariants: tv } : {}) }));
  /** RFC 013: effective template per variant (lazily) */
  const variantTpl = new Map<string, UnitTemplate>();
  const tplOfVariant = (tpl: UnitTemplate, id: string): UnitTemplate => {
    const k = `${tpl.key}/${id}`;
    let vt = variantTpl.get(k);
    if (!vt) {
      vt = variantTemplate(tpl, id);
      variantTpl.set(k, vt);
    }
    return vt;
  };
  const typed = new Map<UnitTypeKey, TypedGraph[]>();
  for (const t of UNIT_TYPE_KEYS) typed.set(t, (instances[t] ?? []).map(typedOf));
  const profileHash = P.data.hash;

  const invalid = (line: number, id: string, errors: string[], unitType: UnitTypeKey | null = null): ExternalVerdict => ({
    schema: CERT_VERDICT_SCHEMA, line, id, valid: false, errors, unitType, wlHash: null, graphPass: false,
    ruleIds: [], violations: [], reasons_de: [], notChecked: [...EXTERNAL_NOT_CHECKED], binding: null, profileHash,
  });

  const certifyGraph = (g: UnitGraphJson, line: number): ExternalVerdict => {
    const tpl = templates.get(g.unitType);
    if (!tpl) return invalid(line, g.id, [`unitType: keine Vorlage '${g.unitType}' in rules.json`], g.unitType);
    // merged rooms must name template nodes, otherwise C-H2 (member types) and the WL hash would silently differ
    const tplIds = new Set(tpl.accessGraph.nodes.map((n) => n.id));
    const memberErrors: string[] = [];
    g.nodes.forEach((n, i) => {
      if (!n.members || n.members.length < 2) return;
      const unknown = n.members.filter((m) => !tplIds.has(m));
      if (unknown.length) memberErrors.push(`nodes[${i}].members: unbekannte Vorlagenknoten von ${g.unitType}: ${unknown.join(', ')}`);
    });
    if (memberErrors.length) return invalid(line, g.id, memberErrors.sort(cmpStr), g.unitType);

    const inst = unitGraphToInstance(g);
    const hitInst = (instances[g.unitType] ?? []).filter((c) => c.wlHash === inst.wlHash);
    const hits = hitInst.map((c) => c.id).sort(cmpStr);
    // RFC 013: an exact hit on a variant instance is certified against the variant template (its depth bounds)
    const variant = hitInst.length === 1 ? hitInst[0]?.variant?.id : undefined;
    const cert = certify(inst, variant ? tplOfVariant(tpl, variant) : tpl, P, certOpts);
    let nearest: ExternalBinding['nearest'] = null;
    if (!hits.length && withNearest) {
      const refs = typed.get(g.unitType) ?? [];
      const r = nearestByGed(typedOf(inst), refs, options.ged);
      if (r) nearest = { instanceId: (instances[g.unitType]?.[r.index] as CertifiedInstance).id, ged: r.ged, similarity: r.similarity, exact: r.exact };
    }
    return {
      schema: CERT_VERDICT_SCHEMA,
      line,
      id: g.id,
      valid: true,
      errors: [],
      unitType: g.unitType,
      wlHash: inst.wlHash,
      graphPass: cert.ok,
      ruleIds: [...new Set(cert.violations.map((v) => v.ruleId))].sort(cmpStr),
      violations: cert.violations,
      reasons_de: cert.violations.map((v) => `${v.ruleId}: ${v.detail_de}`),
      notChecked: [...EXTERNAL_NOT_CHECKED],
      binding: { status: hits.length === 1 ? 'exact' : hits.length > 1 ? 'ambiguous' : 'none', instanceIds: hits, nearest, ...(variant ? { variant } : {}) },
      profileHash,
    };
  };

  const certifyValue = (json: unknown, line = 0): ExternalVerdict => {
    const parsed = parseUnitGraph(json);
    if (!parsed.ok) {
      const rawId = json !== null && typeof json === 'object' ? (json as Record<string, unknown>)['id'] : undefined;
      const rawType = json !== null && typeof json === 'object' ? (json as Record<string, unknown>)['unitType'] : undefined;
      const unitType = (UNIT_TYPE_KEYS as readonly unknown[]).includes(rawType) ? (rawType as UnitTypeKey) : null;
      return invalid(line, typeof rawId === 'string' && rawId ? rawId : `#${line}`, parsed.errors, unitType);
    }
    return certifyGraph(parsed.graph, line);
  };

  return {
    certifyValue,
    certifyLine(text: string, line: number): ExternalVerdict {
      let json: unknown;
      try {
        json = JSON.parse(text);
      } catch {
        // engine message deliberately omitted: verdicts must be byte-identical across Node versions
        return invalid(line, `#${line}`, ['$: kein gültiges JSON']);
      }
      return certifyValue(json, line);
    },
    instanceCounts() {
      const out = {} as Record<UnitTypeKey, number>;
      for (const t of UNIT_TYPE_KEYS) out[t] = instances[t]?.length ?? 0;
      return out;
    },
  };
}
