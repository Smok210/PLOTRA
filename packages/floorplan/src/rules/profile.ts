/**
 * S0 – profile resolution (architektur-generator §4.1, module-contracts §4.4/§6).
 *
 * Layers (later override earlier): rules (base) → common → state → funding → mode → project.
 *  - base entries (rules.json, paramMap constants) are `verified=false`, `level='score'`, ref = Regelwerk path or
 *    'ANNAHME BKG-H'. Explicit "no value" constants (null) count as verified.
 *  - mode is applied by `ProfileView.room()` (minWidthBF/minAreaBF for BF and R); it is part of id and hash.
 *  - project overrides: accepted for `hard_override` params only WITH justification; a relaxation of a `hard`
 *    law param is rejected (only via Abweichung); everything else (tightening, design values) is accepted.
 */
import { ProfileMissingError, hashHex, mm as toMm, profileIdFor, sortedKeys, type FundingCapsExt } from '@/core';
import type {
  DeviationRequest, FundingId, GenInput, Mode, ParamKey, ParamRef, ParamSource, ParamValueMap, ProfileLevel, ProfileView, ProfileGap,
  ProvenanceEntry, ResolvedParam, ResolvedProfileData, ResolvedRoomPrior, RoomSpec, RoomType, RuleId, RulesJson, Severity, Stage,
  StateId, StateProfilesFile, TrackedProfileView, WorkerInitData,
} from '@/model';
import { LEARNED_ROOM_SCALE_MAX, LEARNED_ROOM_SCALE_MIN } from '@/model';
import { findRuleMeta, rulesUsingParam } from './catalog';
import { loadBundledPriors, type LoadedPriors } from './loader';
import { ASSUMPTION_REF, INFORMATIONAL_PROFILE_KEYS, PARAM_KEYS, PARAM_MAP, mappedProfileKeys, type ParamMapping, type ParamSourceSpec } from './paramMap';
import { resolvePriors } from './priors';

export interface ResolveOptions {
  state: StateId; funding: FundingId; mode: Mode; municipality?: string;
  projectOverrides?: GenInput['projectOverrides'];
  overrideJustifications?: GenInput['overrideJustifications'];
  ruleOverrides?: GenInput['ruleOverrides'];
  deviations?: GenInput['deviations'];
  /**
   * Data priors (AP-3, RFC 010): undefined = the bundled src/data/derived/priors.json (if shipped), null = none
   * (generator keeps its built-in targets; profile hash as before RFC 010).
   */
  priors?: LoadedPriors | null;
  /** Lernen aus Korrekturen (GenInput.learnedRoomScale): Faktor je Raumtyp auf Ziel- und Plausibilitätsfläche der Priors */
  roomScale?: GenInput['learnedRoomScale'];
}

const SEVERITY_RANK: Record<Severity, number> = { info: 0, warning: 1, hard: 2 };

// ---------------------------------------------------------------------------------------------------------------------
// lookup
// ---------------------------------------------------------------------------------------------------------------------

interface Hit { value: unknown; ref: string; url?: string; verified: boolean; level?: ProfileLevel; layerId: string; source: ParamSource }

function isRecord(v: unknown): v is Record<string, unknown> {
  return v !== null && typeof v === 'object' && !Array.isArray(v);
}

function drill(root: unknown, segs: string[]): unknown {
  let cur = root;
  for (const sg of segs) {
    if (!isRecord(cur)) return undefined;
    cur = cur[sg];
  }
  return cur;
}

function profileHit(block: Record<string, unknown> | undefined, path: string, layerId: string, source: ParamSource): Hit | null {
  if (!block) return null;
  const [head, ...rest] = path.split('.');
  const entry = block[head as string];
  if (!isRecord(entry) || !('value' in entry)) return null;
  const value = rest.length ? drill(entry, rest) : entry['value'];
  if (value === undefined) return null;
  const hit: Hit = { value, ref: String(entry['ref'] ?? ''), verified: entry['verified'] === true, layerId, source };
  if (typeof entry['url'] === 'string' && entry['url']) hit.url = entry['url'];
  if (typeof entry['level'] === 'string') hit.level = entry['level'] as ProfileLevel;
  return hit;
}

function lookup(src: ParamSourceSpec, rules: RulesJson, sp: StateProfilesFile, o: ResolveOptions): Hit | null {
  if (src.layer === 'funding' && src.fundings && !src.fundings.includes(o.funding)) return null;
  const isConst = 'value' in src;
  if (isConst) {
    const value = src.value;
    const explicitNone = value === null;
    if (src.layer === 'funding') {
      return { value, ref: src.ref ?? ASSUMPTION_REF, verified: true, layerId: `funding:${o.funding}`, source: 'funding', ...(explicitNone ? {} : { level: 'score' as const }) };
    }
    return explicitNone
      ? { value, ref: src.ref ?? ASSUMPTION_REF, verified: true, layerId: 'paramMap', source: 'base' }
      : { value, ref: src.ref ?? ASSUMPTION_REF, verified: false, level: 'score', layerId: 'paramMap', source: 'base' };
  }
  const path = src.path.replace('{funding}', o.funding);
  switch (src.layer) {
    case 'rules': {
      const value = drill(rules, path.split('.'));
      if (value === undefined) return null;
      return { value, ref: src.ref ?? `Regelwerk ${path}`, verified: false, level: 'score', layerId: 'rules.json', source: 'base' };
    }
    case 'common':
      // a profile block may restate a common parameter (own value, Fundstelle, verified) – it then replaces the common entry
      return profileHit((sp as unknown as Record<string, Record<string, unknown>>)[o.state], path, `state-profiles.${o.state}`, 'common')
        ?? profileHit(sp.common as Record<string, unknown>, path, 'state-profiles.common', 'common');
    case 'state':
      return profileHit((sp as unknown as Record<string, Record<string, unknown>>)[o.state], path, `state-profiles.${o.state}`, 'state');
    case 'funding': {
      const [blockId, ...rest] = path.split('.');
      if (blockId === 'rules') {
        const value = drill(rules, rest);
        if (value === undefined) return null;
        return { value, ref: src.ref ?? `Regelwerk ${rest.join('.')}`, verified: false, level: 'score', layerId: `funding:${o.funding}`, source: 'funding' };
      }
      const block = (sp as unknown as Record<string, Record<string, unknown>>)[blockId as string];
      const hit = profileHit(block, rest.join('.'), `funding:${o.funding}`, 'funding');
      return hit;
    }
  }
}

function checkShape(m: ParamMapping, v: unknown): boolean {
  switch (m.expect ?? 'any') {
    case 'any': return v !== undefined;
    case 'number': return typeof v === 'number' && Number.isFinite(v);
    case 'boolean': return typeof v === 'boolean';
    case 'string': return typeof v === 'string';
    case 'object': return isRecord(v);
    case 'array': return Array.isArray(v);
    case 'object|null': return v === null || isRecord(v);
    case 'number|null': return v === null || (typeof v === 'number' && Number.isFinite(v));
  }
}

/** true if `next` is less strict than `cur` (numbers by mapping direction; objects: any lower min / higher max leaf). */
function isRelaxation(m: ParamMapping, next: unknown, cur: unknown): boolean {
  if (typeof next === 'number' && typeof cur === 'number') {
    if (m.strictness === 'max') return next > cur;
    if (m.strictness === 'min') return next < cur;
    return next !== cur;
  }
  if (typeof next === 'boolean' && typeof cur === 'boolean') return cur && !next;
  // structured values: unknown direction – any change of a hard law value counts as relaxation (conservative)
  return JSON.stringify(next) !== JSON.stringify(cur);
}

// ---------------------------------------------------------------------------------------------------------------------
// resolver
// ---------------------------------------------------------------------------------------------------------------------

const LAYERS: ParamSourceSpec['layer'][] = ['rules', 'common', 'state', 'funding'];

/** Resolves all ParamKeys with provenance chain (top layer first), gaps and non-fatal warnings. */
export function resolveProfile(rules: RulesJson, sp: StateProfilesFile, opts: ResolveOptions): ResolvedProfileData {
  const params: Record<string, ResolvedParam> = {};
  const gaps: ProfileGap[] = [];
  const warnings: string[] = [];
  // Land ohne eigenes Profil: gerechnet wird nach der Musterbauordnung (Nutzerentscheidung 17.11.2026), mit Hinweis
  const effective = profileIdFor(opts.state, sp);
  const o: ResolveOptions = effective === opts.state ? opts : { ...opts, state: effective };
  if (effective !== opts.state) warnings.push(`Für ${opts.state} liegt kein Landesprofil vor – gerechnet wird nach der Musterbauordnung (${effective}).`);
  // Profile, die kein geltendes Landesrecht sind oder Annahmen enthalten, sagen das im Bericht (legalBasis.status/assumptions)
  const basis = (sp as unknown as Record<string, Record<string, { value?: unknown }> | undefined>)[effective]?.['legalBasis']?.value;
  if (isRecord(basis)) {
    if (typeof basis['status'] === 'string' && basis['status']) warnings.push(`Profil ${effective}: ${basis['status']}`);
    const assumptions = basis['assumptions'];
    if (isRecord(assumptions)) for (const k of sortedKeys(assumptions)) if (typeof assumptions[k] === 'string') warnings.push(`ANNAHME im Profil ${effective} (${k}): ${assumptions[k] as string}`);
  }
  const ctx = { state: o.state, funding: o.funding, mode: o.mode };

  for (const key of PARAM_KEYS) {
    const m = PARAM_MAP[key];
    const chain: ProvenanceEntry[] = [];
    for (const layer of LAYERS) {
      for (const src of m.sources.filter((x) => x.layer === layer)) {
        const hit = lookup(src, rules, sp, o);
        if (!hit) continue;
        const value = m.transform ? m.transform(hit.value, ctx) : hit.value;
        const e: ProvenanceEntry = { source: hit.source, layerId: hit.layerId, ref: m.refFromValue && typeof value === 'string' ? value : hit.ref, verified: hit.verified, value };
        if (hit.url) e.url = hit.url;
        if (hit.level) e.level = hit.level;
        chain.unshift(e);
        break; // first found source per layer
      }
    }
    // mode layer: room minima of BF/R are applied by ProfileView.room(); recorded here for provenance
    if (key === 'design.rooms' && o.mode !== 'standard' && chain[0]) {
      chain.unshift({ ...chain[0], source: 'mode', layerId: `mode:${o.mode}`, ref: `Modus ${o.mode}: minWidthBF/minAreaBF (Regelwerk roomTypes)` });
    }

    // project override
    const ov = o.projectOverrides?.[key];
    let justification: string | undefined;
    if (ov !== undefined) {
      const top = chain[0];
      const just = o.overrideJustifications?.[key]?.trim();
      if (top?.level === 'hard_override' && !just) {
        warnings.push(`Projektvorgabe für ${key} ohne Begründung verworfen (Wert mit Stufe hard_override braucht eine Begründung).`);
      } else if (m.category === 'law' && top?.level === 'hard' && isRelaxation(m, ov, top.value)) {
        warnings.push(`Lockerung von ${key} ist nur über eine Abweichung zulässig – Projektvorgabe verworfen.`);
      } else if (!checkShape(m, ov)) {
        warnings.push(`Projektvorgabe für ${key} hat einen unpassenden Typ – verworfen.`);
      } else {
        const e: ProvenanceEntry = { source: 'project', layerId: 'project', ref: top?.ref ?? 'Projektvorgabe', verified: top?.verified ?? false, value: ov };
        if (top?.url) e.url = top.url;
        if (top?.level) e.level = top.level;
        chain.unshift(e);
        if (just) justification = just;
      }
    }

    if (!chain.length) {
      gaps.push({ key, usedByRules: rulesUsingParam(key), message_de: 'Profilwert fehlt – Regel nicht prüfbar' });
      continue;
    }
    let value: unknown = (chain[0] as ProvenanceEntry).value;
    if (m.merge) {
      let merged: Record<string, unknown> = {};
      for (const e of [...chain].reverse()) if (isRecord(e.value)) merged = { ...merged, ...e.value };
      value = chain[0]?.source === 'project' ? (chain[0] as ProvenanceEntry).value : merged;
    }
    if (m.supplements?.length && isRecord(value)) {
      const ext: Record<string, unknown> = { ...value };
      for (const sup of m.supplements) {
        const hit = lookup(sup.source, rules, sp, o);
        ext[sup.field] = hit ? hit.value : null;
        if (sup.refField) ext[sup.refField] = hit ? hit.ref : '';
      }
      value = ext;
    }
    if (!checkShape(m, value)) {
      warnings.push(`Profilwert ${key} hat einen unerwarteten Typ (${value === null ? 'null' : typeof value}) – Regel nicht prüfbar.`);
      gaps.push({ key, usedByRules: rulesUsingParam(key), message_de: 'Profilwert mit falschem Typ – Regel nicht prüfbar' });
      continue;
    }
    const top = chain[0] as ProvenanceEntry;
    const rp: ResolvedParam = {
      key,
      value: value as ResolvedParam['value'],
      category: m.category,
      source: top.source,
      ref: top.ref,
      verified: top.verified,
      chain,
    };
    if (top.url) rp.url = top.url;
    if (top.level) rp.level = top.level;
    if (justification) rp.note = justification;
    params[key] = rp;
  }

  // unknown keys in state-profiles.json (common + all state blocks)
  const known = new Set([...mappedProfileKeys(), ...INFORMATIONAL_PROFILE_KEYS]);
  for (const block of sortedKeys(sp as unknown as Record<string, unknown>)) {
    const entries = (sp as unknown as Record<string, unknown>)[block];
    if (!isRecord(entries)) continue;
    for (const k of sortedKeys(entries)) if (!known.has(k)) warnings.push(`Unbekannter Profilschlüssel ${block}.${k} – ignoriert.`);
  }
  // project overrides for unknown keys
  for (const k of sortedKeys((o.projectOverrides ?? {}) as Record<string, unknown>)) {
    if (!(k in PARAM_MAP)) warnings.push(`Projektvorgabe für unbekannten Parameter ${k} – ignoriert.`);
  }

  // rule overrides: lowering a statute rule needs an Abweichung; enabled=false only for design rules
  const ruleOverrides = { ...(o.ruleOverrides ?? {}) };
  const deviations: Record<RuleId, DeviationRequest> = {};
  for (const id of sortedKeys(o.deviations ?? {})) {
    const d = (o.deviations ?? {})[id];
    if (d && d.justification_de.trim()) deviations[id] = { justification_de: d.justification_de };
  }
  for (const id of sortedKeys(ruleOverrides)) {
    const ro = ruleOverrides[id];
    const meta = findRuleMeta(id);
    if (!meta || !ro) {
      warnings.push(`Regel-Override für unbekannte Regel ${id} – ignoriert.`);
      continue;
    }
    if (ro.enabled === false && meta.category !== 'design') {
      warnings.push(`OVERRIDE_REJECTED: ${id} ist eine ${meta.category === 'law' ? 'Bauordnungs' : 'Förder'}regel und kann nicht abgeschaltet werden.`);
    }
    if (ro.severity && meta.basis === 'statute' && SEVERITY_RANK[ro.severity] < SEVERITY_RANK[meta.defaultSeverity] && !deviations[id]) {
      warnings.push(`OVERRIDE_REJECTED: Herabstufung von ${id} nur mit Abweichung (Begründung) zulässig – ignoriert.`);
    }
  }
  for (const id of sortedKeys(o.deviations ?? {})) {
    if (!findRuleMeta(id)) warnings.push(`Abweichung für unbekannte Regel ${id} – ignoriert.`);
    else if (!deviations[id]) warnings.push(`Abweichung für ${id} ohne Begründung – ignoriert.`);
  }

  // data priors (AP-3): DE-scaled with the profile's own (possibly overridden) values; enter the profile hash
  const loaded = o.priors === undefined ? loadBundledPriors() : o.priors;
  let priors: ResolvedProfileData['priors'];
  if (loaded) {
    const rooms = params['design.rooms']?.value as Record<RoomType, RoomSpec> | undefined;
    const unit = params['design.unit']?.value as ParamValueMap['design.unit'] | undefined;
    if (rooms && unit) {
      const fundLabel = o.funding === 'free' ? 'frei finanziert' : `Förderung ${o.funding}`;
      priors = resolvePriors(loaded, {
        rules, mode: o.mode, rooms, unit,
        caps: (params['funding.caps']?.value ?? null) as FundingCapsExt | null,
        profileLabel: `${o.state}, ${fundLabel}, Modus ${o.mode}`,
      });
      if (priors) priors = scalePriors(priors, o.roomScale, rooms, warnings);
    } else {
      warnings.push('Kalibrierungsdaten (priors.json) nicht angewandt: design.rooms oder design.unit fehlt im Profil.');
    }
  }

  const values = Object.fromEntries(sortedKeys(params).map((k) => [k, (params[k] as ResolvedParam).value]));
  const hash = priors ? hashHex({ mode: o.mode, values, priors: priors.hash }) : hashHex({ mode: o.mode, values });
  const data: ResolvedProfileData = {
    id: `${o.state}|${o.funding}|${o.mode}|${hash}`,
    hash,
    state: o.state,
    funding: o.funding,
    mode: o.mode,
    params: params as ResolvedProfileData['params'],
    ruleOverrides,
    deviations,
    gaps,
    warnings_de: warnings,
  };
  if (o.municipality !== undefined) data.municipality = o.municipality;
  if (priors) data.priors = priors;
  return data;
}

/**
 * Gelernte Raumgrößen (Dok. 52 §3, L-b): Ziel- und Plausibilitätsfläche der Priors je Raumtyp mit dem Faktor skalieren (begrenzt auf
 * LEARNED_ROOM_SCALE_MIN…MAX; das Ziel bleibt ≥ Mindestfläche und ≤ harter Höchstfläche des Raumtyps). Breiten und σ bleiben. Der Hash
 * der Priors ändert sich mit den wirksamen Faktoren – Stufen-Caches, die Priors lesen, werden dadurch ungültig. Ohne Faktoren unverändert.
 */
export function scalePriors(
  priors: NonNullable<ResolvedProfileData['priors']>,
  scale: GenInput['learnedRoomScale'] | undefined,
  rooms: Record<RoomType, RoomSpec>,
  warnings: string[],
): NonNullable<ResolvedProfileData['priors']> {
  if (!scale) return priors;
  const eff: [string, number][] = [];
  for (const k of sortedKeys(scale as Record<string, number>)) {
    const f = (scale as Record<string, number>)[k];
    if (typeof f !== 'number' || !Number.isFinite(f) || f <= 0) continue;
    const c = Math.round(Math.min(LEARNED_ROOM_SCALE_MAX, Math.max(LEARNED_ROOM_SCALE_MIN, f)) * 1000) / 1000;
    if (c !== 1) eff.push([k, c]);
  }
  if (!eff.length) return priors;
  const by = new Map(eff);
  const out = priors.rooms.map((r) => {
    const f = by.get(r.type);
    if (f === undefined) return r;
    const spec = rooms[r.type];
    const min = typeof spec?.minArea === 'number' ? spec.minArea : 0;
    const max = typeof spec?.maxArea === 'number' && spec.maxArea > 0 ? spec.maxArea : Infinity;
    const targetM2 = Math.round(Math.min(max, Math.max(min, r.targetM2 * f)) * 1e4) / 1e4;
    const capM2 = Math.round(Math.min(max === Infinity ? Infinity : Math.max(max, targetM2), Math.max(targetM2, r.capM2 * f)) * 1e4) / 1e4;
    return { ...r, targetM2, capM2, provenance_de: `${r.provenance_de}; gelernt ×${String(f).replace('.', ',')}` };
  });
  warnings.push(`Gelernte Raumgrößen angewandt: ${eff.map(([k, f]) => `${k} ×${String(f).replace('.', ',')}`).join(', ')}.`);
  return { ...priors, hash: hashHex({ base: priors.hash, learnedRoomScale: eff }), rooms: out };
}

/** resolveProfile for a GenInput with the worker's static data. */
export function resolveProfileForInput(init: WorkerInitData, input: GenInput): ResolvedProfileData {
  const o: ResolveOptions = { state: input.state, funding: input.funding, mode: input.mode };
  if (input.municipality !== undefined) o.municipality = input.municipality;
  if (input.projectOverrides) o.projectOverrides = input.projectOverrides;
  if (input.overrideJustifications) o.overrideJustifications = input.overrideJustifications;
  if (input.ruleOverrides) o.ruleOverrides = input.ruleOverrides;
  if (input.deviations) o.deviations = input.deviations;
  if (input.learnedRoomScale) o.roomScale = input.learnedRoomScale;
  return resolveProfile(init.rules, init.stateProfiles, o);
}

// ---------------------------------------------------------------------------------------------------------------------
// ProfileView
// ---------------------------------------------------------------------------------------------------------------------

/** (type, zi) → prior, built once per profile data object. */
const PRIOR_INDEX = new WeakMap<ResolvedProfileData, Map<string, ResolvedRoomPrior>>();

function priorIndex(data: ResolvedProfileData): Map<string, ResolvedRoomPrior> {
  let m = PRIOR_INDEX.get(data);
  if (!m) {
    m = new Map((data.priors?.rooms ?? []).map((r) => [`${r.type}|${r.zi}`, r]));
    PRIOR_INDEX.set(data, m);
  }
  return m;
}

function makeView(data: ResolvedProfileData, onRead?: (k: ParamKey) => void, onPriorRead?: () => void): ProfileView {
  const params = data.params as Record<string, ResolvedParam | undefined>;
  const view: ProfileView = {
    data,
    mode: data.mode,
    state: data.state,
    ...(data.priors ? { priorsHash: data.priors.hash } : {}),
    roomPrior(type: RoomType, zi: number): ResolvedRoomPrior | null {
      if (!data.priors) return null;
      onPriorRead?.();
      return priorIndex(data).get(`${type}|${Math.min(5, Math.max(1, Math.round(zi)))}`) ?? null;
    },
    get<K extends ParamKey>(key: K): ParamValueMap[K] {
      onRead?.(key);
      const p = params[key];
      if (!p) throw new ProfileMissingError(key);
      return p.value as ParamValueMap[K];
    },
    tryGet<K extends ParamKey>(key: K): ParamValueMap[K] | undefined {
      onRead?.(key);
      return params[key]?.value as ParamValueMap[K] | undefined;
    },
    prov<K extends ParamKey>(key: K): ResolvedParam<K> {
      const p = params[key];
      if (!p) throw new ProfileMissingError(key);
      return p as unknown as ResolvedParam<K>;
    },
    has(key: ParamKey): boolean {
      onRead?.(key);
      return params[key] !== undefined;
    },
    // eslint-disable-next-line @typescript-eslint/no-explicit-any -- signature fixed by model.ts
    mm(key: ParamKey, pick?: (v: any) => number): number {
      const v: unknown = view.get(key);
      const n = pick ? pick(v) : v;
      if (typeof n !== 'number' || !Number.isFinite(n)) throw new TypeError(`ProfileView.mm: ${key} ist keine Zahl`);
      return toMm(n);
    },
    room(type: RoomType) {
      const spec = view.get('design.rooms')[type] as RoomSpec | undefined;
      if (!spec) throw new ProfileMissingError('design.rooms');
      const bf = data.mode !== 'standard';
      return {
        ...spec,
        effMinWidth: bf && spec.minWidthBF !== undefined ? spec.minWidthBF : spec.minWidth,
        effMinArea: bf && spec.minAreaBF !== undefined ? spec.minAreaBF : spec.minArea,
      };
    },
    refs(keys: ParamKey[]): ParamRef[] {
      const out: ParamRef[] = [];
      for (const k of [...new Set(keys)]) {
        const p = params[k];
        if (!p) {
          out.push({ key: k, ref: 'Profilwert fehlt', verified: false, source: 'missing' });
          continue;
        }
        const ref: ParamRef = { key: k, ref: p.ref, verified: p.verified, source: p.source };
        if (p.url) ref.url = p.url;
        if (p.level) ref.level = p.level;
        if (p.source === 'project') {
          ref.overriddenByUser = true;
          if (p.note) ref.justification = p.note;
        }
        out.push(ref);
      }
      return out;
    },
    track(stage: Stage): TrackedProfileView {
      const reads = new Set<ParamKey>();
      let priorsRead = false;
      const inner = makeView(data, (k) => {
        reads.add(k);
        onRead?.(k);
      }, () => {
        priorsRead = true;
        onPriorRead?.();
      });
      const sorted = (): ParamKey[] => [...reads].sort();
      const tracked: TrackedProfileView = {
        ...inner,
        stage,
        reads: sorted,
        // priors only enter the subset hash when the stage read them (stage caches stay valid otherwise)
        subsetHash: () => {
          const pairs: [string, unknown][] = sorted().map((k) => [k, params[k]?.value ?? null]);
          if (priorsRead && data.priors) pairs.push(['priors', data.priors.hash]);
          return hashHex(pairs);
        },
        // nested tracking: the new view reports its reads to this one as well
        track: (st: Stage) => inner.track(st),
      };
      return tracked;
    },
  };
  return view;
}

/** Accessor view over plain profile data. `track(stage)` records every key read (get/tryGet/has/mm/room). */
export function profileView(data: ResolvedProfileData): ProfileView {
  return makeView(data);
}

/** Deviation entries and justification texts in sorted order (report header). */
export function profileDeviations(data: ResolvedProfileData): { ruleId: RuleId; justification_de: string }[] {
  return sortedKeys(data.deviations).map((id) => ({ ruleId: id, justification_de: (data.deviations[id] as { justification_de: string }).justification_de }));
}
