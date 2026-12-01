/**
 * Neue Grundrisstypologien aus dem Chat (Nutzer 29.11.2026). Wohnungsmuster sind im Generator Daten – der Assistent entwirft sie,
 * der Prüfstand des Generators leitet sie ab, das Büro gibt sie frei:
 *  - get_floor_plan_patterns: Anleitung (Grammatik, Raumtypen, Zugangsverträge, Beispielmuster) und die Muster des Büros;
 *  - design_unit_pattern: Muster prüfen (Schema, Vertragsbindung, Prüfstand) und als Entwurf beim Büro speichern – ändert keine
 *    Berechnung, daher ohne Freigabekarte; die App zeigt den Beispielgrundriss als Karte;
 *  - set_unit_pattern_status: Muster freigeben (alle Grundrisse des Büros rechnen damit), ausschalten oder löschen – mit Freigabe.
 */
import { z } from 'zod';
import { FLOORPLAN_PLANS } from '../catalog.js';
import { loadFloorplan } from '../floorplans.js';
import { accessVariantView, deleteAccessVariant, getAccessVariant, listAccessVariants, saveAccessVariantDraft, setAccessVariantStatus } from '../accessVariants.js';
import { currentEvaluation, engineFn, objectsOf, saveObjects, siteCentre, summarize } from './tools.js';
import { fromJson } from '../../db.js';
import { deleteUnitPattern, getUnitPattern, listUnitPatterns, patternView, saveUnitPatternDraft, setUnitPatternStatus } from '../unitPatterns.js';
import { de, ToolError, type ToolCtx, type ToolSpec } from './tools.js';

async function fp() {
  const m = await loadFloorplan();
  if (!m?.customPatternFromSpec || !m.benchCustomPattern || !m.customPatternGuide) throw new ToolError('The floor plan generator is not available on this server.');
  return m as typeof m & Required<Pick<NonNullable<typeof m>, 'customPatternFromSpec' | 'benchCustomPattern' | 'customPatternGuide'>>;
}

const UNIT_TYPES = ['1Zi', '2Zi', '3Zi', '4Zi', '5Zi'] as const;

/* ---------------- get_floor_plan_patterns ---------------- */

const guideInput = z.object({ unitType: z.enum(UNIT_TYPES).optional() }).strict();

const getPatterns: ToolSpec<typeof guideInput> = {
  name: 'get_floor_plan_patterns',
  kind: 'read',
  description:
    'Read how unit floor plan patterns (Wohnungsgrundriss-Typologien) of the floor plan generator are written – grammar format, room types, typical sizes, the access contracts per unit type and two example patterns as data – plus the patterns the user\'s office already has (drafts, active, off). Call it before design_unit_pattern (once per conversation and unit type).',
  input_schema: {
    type: 'object',
    properties: { unitType: { type: 'string', enum: [...UNIT_TYPES], description: 'Unit type (rooms): examples and contracts for this type.' } },
    additionalProperties: false,
  },
  schema: guideInput,
  async run(i, t) {
    const m = await fp();
    return {
      guide: m.customPatternGuide(i.unitType),
      accessVariants: {
        about_de:
          'Erschließungsvarianten (Haustypen der Baukörper-Teilung): Art SP = Spänner (Wohnungen am Treppenpodest, Kern innen/an der Fassade; ab 3 Wohnungen je Kern Drei-/Vierspänner), LG = Laubengang (Galerie an der Kernfassade, ein Kern je Abschnitt), MG = Mittelgang (Flur in der Tiefenmitte, Kern an einer Längsfassade). Die Geometrie von Kern, Galerie und Flur ist die der Engine; neu sind Wohnungen je Abschnitt, Wohnungstypen, Tiefen- und Längenbereich und ein Vorrang vor den eingebauten Familien. Völlig neue Formen (Maisonette, Split-Level, Clusterwohnung, Atrium) kann der Generator nicht – das ehrlich sagen.',
        limits: { SP: { depthM: [11, 18.5], lengthM: [12, 34], unitsPerSection: [2, 8] }, LG: { depthM: [9.5, 12], lengthM: [14, 40], unitsPerSection: [2, 8] }, MG: { depthM: [15, 18.5], lengthM: [23, 34], unitsPerSection: [6, 8] } },
        builtIn_de: 'Eingebaut u. a.: Spänner mit 2–8 Wohnungen je Abschnitt (11–18,5 m tief), Laubengang mit 2–6 Wohnungen (9,5–12 m, bis 40 m je Kern), Mittelgang mit 6–8 (15–18,5 m), Eckmodule, Punkthaus, Hochhauskerne.',
        office: listAccessVariants(t.ctx, t.user).map((r) => {
          const v = accessVariantView(r);
          return { id: v.id, label: v.label, status: v.status, sectionsOk: v.casesOk, sectionsTested: v.cases.length };
        }),
      },
      officePatterns: listUnitPatterns(t.ctx, t.user).map((r) => {
        const v = patternView(r);
        return { id: v.id, label: v.label, unitType: v.unitType, status: v.status, slotKinds: v.slotKinds, typologies: v.typologies, bench: { passes: v.bench.passes, derived: v.bench.derived, applicable: v.bench.applicable, widths: v.bench.widths, depths: v.bench.depths } };
      }),
    };
  },
};

/* ---------------- design_unit_pattern ---------------- */

const designInput = z.object({ pattern: z.record(z.string(), z.unknown()) }).strict();

const designPattern: ToolSpec<typeof designInput> = {
  name: 'design_unit_pattern',
  kind: 'write',
  noApproval: true,
  description:
    'Design a new unit floor plan pattern (Wohnungstypologie) for the floor plan generator and test it: the pattern (format from get_floor_plan_patterns: label_de, family, unitType, typologies, slotKinds, modes, requires, axiom, rules, contract) is checked (schema, grammar, conditions), bound to a certified access form of the unit type, and derived on the generator\'s test bench (field widths, depths 6.5–13 m, field kinds, shaft positions; minimum sizes, doors and bath at the shaft are hard). Returns errors to fix, or the bench result: in how many test fields it works, the size range, reasons where it fails, and the rooms of an example plan (the app shows the plan as a card). A pattern that works is saved as a draft of the office (failed attempts are not saved) – no calculation uses it until it is activated (set_unit_pattern_status). Improve and call again until it derives in the fields it is meant for.',
  input_schema: {
    type: 'object',
    properties: { pattern: { type: 'object', description: 'The pattern as data (see get_floor_plan_patterns examples).' } },
    required: ['pattern'],
    additionalProperties: false,
  },
  schema: designInput,
  async run(i, t) {
    if (!FLOORPLAN_PLANS.has(t.user.plan_type)) throw new ToolError('Own floor plan patterns are available from the Studio plan (like the floor plans).');
    const m = await fp();
    const c = m.customPatternFromSpec(i.pattern, 'PLOTRA-Assistent');
    if (!c.ok || !c.pattern) throw new ToolError(`The pattern is not valid yet – fix these points and call again:\n- ${c.errors.join('\n- ')}`);
    const bench = m.benchCustomPattern(c.pattern, 'SN');
    if (!bench.bound) {
      throw new ToolError(`The access contract matches no certified access form of ${c.pattern.unitTypes[0]}: ${String(bench.binding_de ?? '')} Use a named contract from get_floor_plan_patterns or adjust the doors (Diele/Flur as distributor, bath at the shaft).`);
    }
    // Fehlversuch (in keinem Testfeld ableitbar): nicht speichern, keine Karte – nur die Diagnose zum Nachbessern
    if (!bench.passes) {
      const b = bench as Record<string, unknown>;
      return {
        saved: false,
        bench: { works: false, derivedFields: 0, testedFields: bench.applicable, failReasons: b['reasons_de'] ?? [], sizes: b['sizes'] ?? [], diagnosis: b['diagnosis'] ?? null },
        note: 'Not saved: it derives in no test field. sizes lists every tested field size per field kind with the first failure reason. Read diagnosis: minAlongM × minAcrossM is the smallest size the grammar needs (compare with the field sizes; tooSmall = fields below it), frame_de says where facades, entry and shaft lie in each field kind – the Diele must reach the entry, living rooms the facades, the bath the shaft. failReasons name the violated sizes and doors. Adjust and call design_unit_pattern again.',
      };
    }
    let row;
    try {
      row = saveUnitPatternDraft(t.ctx, t.user, c.pattern, bench, t.access.project.id);
    } catch (e) {
      throw new ToolError(e instanceof Error ? e.message : String(e));
    }
    const v = patternView(row);
    t.onPattern?.(v);
    return {
      id: v.id,
      status: v.status,
      label: v.label,
      bench: {
        works: v.bench.passes,
        derivedFields: v.bench.derived,
        testedFields: v.bench.applicable,
        byFieldKind: v.bench.byVariant,
        widthRangeM: v.bench.widths,
        depthRangeM: v.bench.depths,
        failReasons: v.bench.reasons,
        // je Feldart: welche Feldgrößen gelingen, welche nicht (mit Grund) – der Assistent sieht, ob sein Zielfeld dabei ist
        sizes: (bench as Record<string, unknown>)['sizes'] ?? [],
        diagnosis: v.bench.diagnosis,
        exampleRooms: v.bench.rooms,
      },
      saved: true,
      note: 'Saved as a draft of the office. The user sees the example plan in the chat. Activate it only when the user agrees (set_unit_pattern_status). If you improve it further, a better version is saved as a new draft – offer to delete the weaker one.',
    };
  },
};

/* ---------------- set_unit_pattern_status ---------------- */

const statusInput = z.object({ id: z.string().min(3), status: z.enum(['active', 'off', 'delete']) }).strict();

const setStatus: ToolSpec<typeof statusInput> = {
  name: 'set_unit_pattern_status',
  kind: 'write',
  description:
    'Activate an own unit pattern of the office (every floor plan calculation of the office then uses it next to the built-in patterns; floor plans already calculated stay until recalculated), switch it off, or delete it. Only when the user asks or agrees.',
  input_schema: {
    type: 'object',
    properties: {
      id: { type: 'string', description: 'Pattern id (KI-…) from design_unit_pattern or get_floor_plan_patterns.' },
      status: { type: 'string', enum: ['active', 'off', 'delete'] },
    },
    required: ['id', 'status'],
    additionalProperties: false,
  },
  schema: statusInput,
  describe: (i, t) => {
    const r = getUnitPattern(t.ctx, t.user, i.id);
    const name = r?.label_de ?? i.id;
    if (de(t)) return i.status === 'active' ? `Wohnungsmuster „${name}“ für alle Grundrisse des Büros freigeben` : i.status === 'off' ? `Wohnungsmuster „${name}“ ausschalten` : `Wohnungsmuster „${name}“ löschen`;
    return i.status === 'active' ? `Activate the unit pattern "${name}" for all floor plans of the office` : i.status === 'off' ? `Switch off the unit pattern "${name}"` : `Delete the unit pattern "${name}"`;
  },
  async run(i, t) {
    const r = getUnitPattern(t.ctx, t.user, i.id);
    if (!r) throw new ToolError(`Pattern ${i.id} not found in the office.`);
    if (i.status === 'delete') {
      deleteUnitPattern(t.ctx, t.user, i.id);
      return { ok: true, deleted: i.id };
    }
    if (i.status === 'active') {
      if (!FLOORPLAN_PLANS.has(t.user.plan_type)) throw new ToolError('Own floor plan patterns are available from the Studio plan.');
      const bench = JSON.parse(r.bench || '{}') as { passes?: boolean };
      if (!bench.passes) throw new ToolError('This pattern derives in no test field – improve it first (design_unit_pattern).');
    }
    const v = patternView(setUnitPatternStatus(t.ctx, t.user, i.id, i.status)!);
    t.onPattern?.(v);
    return { ok: true, id: v.id, status: v.status, note: i.status === 'active' ? 'Active: the next floor plan calculations of the office use it. Existing floor plans change only when they are recalculated.' : 'Switched off.' };
  },
};

/* ---------------- Erschließungsvarianten ---------------- */

const ZI_TO_ENGINE: Record<string, string> = { '1Zi': 'Studio', '2Zi': '1-bed', '3Zi': '2-bed', '4Zi': '3-bed', '5Zi': '4-bed' };
const ENGINE_TO_ZI: Record<string, string> = Object.fromEntries(Object.entries(ZI_TO_ENGINE).map(([a, b]) => [b, a]));
const zi = (u: string) => ENGINE_TO_ZI[u] ?? u;

const accessInput = z
  .object({
    label: z.string().trim().min(5).max(120),
    kind: z.enum(['SP', 'LG', 'MG']),
    unitsPerSection: z.number().int().min(2).max(8),
    unitTypes: z.array(z.enum(UNIT_TYPES)).min(1).max(5),
    depthM: z.tuple([z.number(), z.number()]),
    lengthM: z.tuple([z.number(), z.number()]),
    priority: z.number().int().min(0).max(50).optional(),
  })
  .strict();

const designAccess: ToolSpec<typeof accessInput> = {
  name: 'design_access_variant',
  kind: 'write',
  noApproval: true,
  description:
    'Design an access variant (Erschließungsvariante) of the office for the building division and test it: kind SP (Spänner), LG (Laubengang) or MG (Mittelgang) with its own number of units per section, unit types, depth and section length range, and a priority over the built-in types (0 = equal, up to 50). The test bench divides test sections over the depth and length range and checks every field against the measured feasibility of the floor plan generator (feasibility atlas) and, for Spänner, which core every unit hangs on (units per core; more than 4 units per section means several cores – a 5-Spänner does not exist); then the floor plan generator plans the shortest and the longest working test section and must give every unit an entrance from the stair landing (gallery/corridor) – this takes up to a minute. Fields without a floor plan are named with their size and the width range that would work. A variant that works in at least one section is saved as a draft of the office (card with a sketch in the chat); generate_zone can use it right away with accessVariant, all generations of the office only after it is activated (set_access_variant_status).',
  input_schema: {
    type: 'object',
    properties: {
      label: { type: 'string', description: 'Name in the language of the user, e.g. "Laubengang 5 Wohnungen, nur 1–2 Zi".' },
      kind: { type: 'string', enum: ['SP', 'LG', 'MG'] },
      unitsPerSection: { type: 'integer', description: 'Units per section and floor (2–8; Mittelgang 6–8).' },
      unitTypes: { type: 'array', items: { type: 'string', enum: [...UNIT_TYPES] }, description: 'Allowed unit types (rooms).' },
      depthM: { type: 'array', items: { type: 'number' }, minItems: 2, maxItems: 2, description: 'Building depth range in m (within the limits of the kind).' },
      lengthM: { type: 'array', items: { type: 'number' }, minItems: 2, maxItems: 2, description: 'Section length range in m.' },
      priority: { type: 'integer', description: 'Priority 0–50 over built-in types of equal fit (default 0).' },
    },
    required: ['label', 'kind', 'unitsPerSection', 'unitTypes', 'depthM', 'lengthM'],
    additionalProperties: false,
  },
  schema: accessInput,
  async run(i, t) {
    if (!FLOORPLAN_PLANS.has(t.user.plan_type)) throw new ToolError('Own access variants are available from the Studio plan.');
    const bench = await engineFn<(s: unknown) => Record<string, any> | Promise<Record<string, any>>>('benchCustomFamily');
    const spec = { kind: i.kind, spans: i.unitsPerSection, units: i.unitTypes.map((u) => ZI_TO_ENGINE[u]), width: i.depthM, length: i.lengthM, ...(i.priority ? { priority: i.priority } : {}) };
    const b = await bench(spec);
    if (b.errors?.length) throw new ToolError(`Not valid – fix and call again:\n- ${b.errors.join('\n- ')}`);
    const cases = (b.cases as Record<string, any>[]).map((c) => ({
      depthM: c.widthM,
      lengthM: c.lengthM,
      units: (c.units as string[]).map(zi),
      fieldsWithPlan: `${c.fieldsOk}/${c.fields}`,
      cores: c.cores,
      ...(i.kind === 'SP' ? { unitsPerCore: c.unitsPerCore, unitsWithoutCore: c.noCore } : {}),
      failing: (c.failing as string[]).map((f) => f.replace(/^(Studio|\d-bed)/, (u) => zi(u))),
    }));
    // Spänner: n Wohnungen je Abschnitt verteilen sich auf mehrere Kerne, sobald es mehr als vier sind – das ist dann kein n-Spänner
    const coreNote =
      i.kind === 'SP' && b.maxUnitsPerCore > 0 && b.maxUnitsPerCore < i.unitsPerSection
        ? `The ${i.unitsPerSection} units per section hang on ${Math.max(...(b.cases as Record<string, any>[]).map((c) => c.cores))} cores (units per core: ${[...new Set((b.cases as Record<string, any>[]).map((c) => (c.unitsPerCore as number[]).join('+')))].join(' or ')}). This is NOT a ${i.unitsPerSection}-Spänner: at most 4 units can be reached from one stair landing (Vierspänner). Name the variant after what it is (e.g. "Dreispänner + Zweispänner je Abschnitt") and tell the user plainly that a ${i.unitsPerSection}-Spänner is not possible.`
        : null;
    if (!b.ok) {
      return { saved: false, id: b.id, sectionsOk: 0, cases, ...(coreNote ? { coreNote } : {}), note: 'Not saved: in no test section every field gets a floor plan and (Spänner) every unit a connection to a core. failing names the unit fields that are too narrow or too wide with the width range that works; unitsWithoutCore counts units without core contact – change the units per section, the unit types or the length range and call again.' };
    }
    // Probe mit dem Grundrissgenerator (kürzester und längster gelungener Testabschnitt): jedes Feld eine Wohnung mit Wohnungstür am
    // Podest bzw. an Galerie/Flur (Nutzer 29.11.2026: „nicht alle Wohnungen haben einen Anschluss an den Kern“)
    let probe: Record<string, any> = { run: false, reason: 'floor plan service not available' };
    if (t.ctx.floorplans && b.probes?.length) {
      const sections: Record<string, unknown>[] = [];
      try {
        for (const blk of b.probes as Record<string, any>[]) {
          const dto = (await t.ctx.floorplans.runInternal(blk, { state: 'SN', effort: 'fast', nVariants: 3, safetyMs: t.ctx.cfg.floorplanSafetyMs })) as { variants?: { units?: unknown[]; doors?: { kind?: string }[] }[] } | null;
          const v = dto?.variants?.[0];
          const fields = (blk.teilung?.fields ?? []).length;
          const entrances = (v?.doors ?? []).filter((d) => d.kind === 'entrance').length;
          const unitsPlanned = (v?.units ?? []).length;
          sections.push({ section: `${blk.centerline[1].x} × ${blk.width} m`, fields, unitsPlanned, entrances, ok: !!v && unitsPlanned >= fields && entrances >= fields });
        }
        probe = { run: true, sections, ok: sections.every((x) => x.ok), fields: sections[0]?.fields, entrances: Math.min(...sections.map((x) => Number(x.entrances))) };
      } catch (e) {
        probe = { run: false, reason: e instanceof Error ? e.message : String(e) };
      }
    }
    if (probe.run && !probe.ok) {
      return { saved: false, id: b.id, sectionsOk: b.casesOk, cases, probe, ...(coreNote ? { coreNote } : {}), note: 'Not saved: the floor plan generator could not plan every unit of the probed test sections with an entrance from the stair landing (gallery/corridor) – see probe.sections (fields, units planned, entrances). Narrow the length range to the sections that work or change the variant and call again.' };
    }
    let row;
    try {
      row = saveAccessVariantDraft(t.ctx, t.user, b.id, i.label, { spec: { ...i }, casesOk: b.casesOk, cases, sketch: b.sketch, probe, ...(coreNote ? { coreNote } : {}) }, t.access.project.id);
    } catch (e) {
      throw new ToolError(e instanceof Error ? e.message : String(e));
    }
    const v = accessVariantView(row);
    t.onPattern?.({ ...v, kind: 'access' });
    return { saved: true, id: v.id, status: v.status, label: v.label, sectionsOk: b.casesOk, sectionsTested: cases.length, cases, probe, ...(coreNote ? { coreNote } : {}), note: 'Saved as a draft of the office; the user sees a sketch. Use it with generate_zone accessVariant to try it on the site, or activate it (set_access_variant_status) when the user agrees.' };
  },
};

const accessStatusInput = z.object({ id: z.string().regex(/^KX-/), status: z.enum(['active', 'off', 'delete']) }).strict();

const setAccessStatus: ToolSpec<typeof accessStatusInput> = {
  name: 'set_access_variant_status',
  kind: 'write',
  description: 'Activate an access variant of the office (every generation of the office can then use it next to the built-in types, where it fits), switch it off, or delete it. Only when the user asks or agrees.',
  input_schema: {
    type: 'object',
    properties: { id: { type: 'string', description: 'Access variant id (KX-…).' }, status: { type: 'string', enum: ['active', 'off', 'delete'] } },
    required: ['id', 'status'],
    additionalProperties: false,
  },
  schema: accessStatusInput,
  describe: (i, t) => {
    const name = getAccessVariant(t.ctx, t.user, i.id)?.label_de ?? i.id;
    if (de(t)) return i.status === 'active' ? `Erschließungsvariante „${name}“ für alle Generierungen des Büros freigeben` : i.status === 'off' ? `Erschließungsvariante „${name}“ ausschalten` : `Erschließungsvariante „${name}“ löschen`;
    return i.status === 'active' ? `Activate the access variant "${name}" for all generations of the office` : i.status === 'off' ? `Switch off the access variant "${name}"` : `Delete the access variant "${name}"`;
  },
  async run(i, t) {
    if (!getAccessVariant(t.ctx, t.user, i.id)) throw new ToolError(`Access variant ${i.id} not found in the office.`);
    if (i.status === 'delete') {
      deleteAccessVariant(t.ctx, t.user, i.id);
      return { ok: true, deleted: i.id };
    }
    if (i.status === 'active' && !FLOORPLAN_PLANS.has(t.user.plan_type)) throw new ToolError('Own access variants are available from the Studio plan.');
    const v = accessVariantView(setAccessVariantStatus(t.ctx, t.user, i.id, i.status)!);
    t.onPattern?.({ ...v, kind: 'access' });
    return { ok: true, id: v.id, status: v.status, note: i.status === 'active' ? 'Active: the next generations of the office (in the app and in the chat) can use it where it fits. Existing buildings change only when they are regenerated.' : 'Switched off.' };
  },
};

/* ---------------- Erschließung eines Gebäudes: Eckkern mit Laubengängen ---------------- */

const buildingAccessInput = z.object({ buildingId: z.string().min(1), access: z.enum(['cornerCoreGalleries', 'standard']) }).strict();

const ECK_LEG = { min: 14, max: 33 };

const setBuildingAccess: ToolSpec<typeof buildingAccessInput> = {
  name: 'set_building_access',
  kind: 'write',
  description:
    'Combine access types on an L-shaped building: cornerCoreGalleries = one stair core (Spänner-Treppenhaus with lift) in the inner corner, from which a Laubengang runs along the inner side of each wing (no cores in the wings; the second escape route is the fire brigade ladder – an outside stair at the end of one gallery is added only where the L needs an inner fire wall (centre line over 40 m) or a built second escape route is set; each gallery ends before a last unit that runs over the full depth and is entered at the end face of the gallery, wherever that plans) – the whole L becomes one section. Works on a detailed building of exactly two straight wings at a right angle, depth 9.5–12 m, each wing 14–33 m along the centre line (escape route 35 m from the gallery end to the core); the living side opposite the galleries must not face north or the noisy side. standard = back to the usual division. The floor plan generator then plans the L once with this access to check it (about 15–60 s): units planned and entrances. Existing floor plans of the building must be recalculated.',
  input_schema: {
    type: 'object',
    properties: {
      buildingId: { type: 'string', description: 'Building id (L-shaped, detailed).' },
      access: { type: 'string', enum: ['cornerCoreGalleries', 'standard'] },
    },
    required: ['buildingId', 'access'],
    additionalProperties: false,
  },
  schema: buildingAccessInput,
  describe: (i, t) =>
    i.access === 'cornerCoreGalleries'
      ? de(t)
        ? 'Erschließung des Gebäudes: Eckkern in der Innenecke mit Laubengängen an beiden Innenseiten (Gebäude wird neu geteilt)'
        : 'Building access: corner core in the inner corner with galleries along both inner sides (the building is divided again)'
      : de(t)
        ? 'Erschließung des Gebäudes zurück auf die übliche Teilung'
        : 'Building access back to the usual division',
  async run(i, t) {
    const ev = currentEvaluation(t);
    const objects = objectsOf(ev);
    const idx = objects.findIndex((o) => o.id === i.buildingId && o.type === 'building');
    if (idx < 0) throw new ToolError(`Building ${i.buildingId} not found.`);
    const b = objects[idx] as Record<string, any>;
    const fp = b.footprint ?? {};
    if (b.detailing?.type !== 'detailed' || fp.type !== 'polyline') throw new ToolError('Only detailed line buildings (with sections) can get this access.');
    const want = i.access === 'cornerCoreGalleries';
    if (want) {
      const pts = (fp.points ?? []) as { x: number; y: number }[];
      const legs = pts.slice(1).map((p, k) => Math.hypot(p.x - pts[k]!.x, p.y - pts[k]!.y));
      const depth = Number(fp.width ?? 0);
      const problems: string[] = [];
      if (pts.length !== 3) problems.push(`the building has ${Math.max(0, pts.length - 1)} wings along its centre line – it needs exactly two (an L)`);
      if (depth < 9.5 || depth > 12) problems.push(`depth ${depth} m – needs 9.5–12 m (gallery depth)`);
      legs.forEach((l, k) => {
        if (l < ECK_LEG.min || l > ECK_LEG.max) problems.push(`wing ${k + 1} is ${Math.round(l * 10) / 10} m along the centre line – needs ${ECK_LEG.min}–${ECK_LEG.max} m`);
      });
      if (problems.length) throw new ToolError(`Not possible on this building: ${problems.join('; ')}. Change the building (e.g. create_custom_building with an L of two wings) first.`);
    }
    const nb0 = { ...b, footprint: { ...fp, ...(want ? { eckkern: true } : {}) } };
    if (!want) delete (nb0.footprint as Record<string, unknown>).eckkern;
    const regen = await engineFn<(r: unknown) => Record<string, any> | Promise<Record<string, any>>>('regenerateBuilding');
    const blocks = (b.detailing.blocks ?? []) as unknown[];
    // (auf dem Server läuft regenerateBuilding im Rechenpool und liefert ein Promise – immer abwarten)
    const res = await regen({
      projectId: t.access.project.id,
      building: nb0,
      blockPlanGenerationParamsList: (blocks.length ? blocks : [null]).map((_, k, a) => ({ buildingId: b.id, blockIndex: k, isStartGable: k === 0, isEndGable: k === a.length - 1 })),
      userProjectDefaults: fromJson(ev.config, {}),
      options: { targetUnitDistribution: b.targets?.targetUnitDistribution, changedParameter: 'floors' },
    });
    const nb = (res?.plotraObjects as Record<string, any>[] | undefined)?.find((o) => o.type === 'building');
    if (!res?.success || !nb) throw new ToolError(res?.messages?.[0]?.message ?? 'Could not divide the building again.');
    const sections = (nb.detailing?.blocks ?? []) as Record<string, any>[];
    const eck = sections.filter((s2) => /^LGE\d+_corner$/.test(String(s2.typologyId ?? '')));
    if (want && !eck.length) throw new ToolError('The engine could not divide this L as one section with a corner core (lengths or depth outside the range of the access type). Nothing was changed.');
    objects[idx] = { ...nb, id: b.id };
    await saveObjects(t, ev, objects);
    // Probe mit dem Grundrissgenerator: der Winkel mit dieser Erschließung, jede Wohnung mit Tür an Galerie oder Podest
    let probe: Record<string, unknown> = { run: false };
    if (want && t.ctx.floorplans) {
      try {
        const fpMod = await loadFloorplan();
        const geoms = (fpMod?.blocksOfBuilding?.(objects[idx]) ?? []) as Record<string, any>[];
        const g = geoms.find((x) => x.teilung?.eckkern);
        if (g) {
          const dto = (await t.ctx.floorplans.runInternal(g, { state: 'SN', effort: 'fast', nVariants: 3, safetyMs: t.ctx.cfg.floorplanSafetyMs })) as { variants?: { units?: { unitType?: string; woflvM2?: number }[]; doors?: { kind?: string }[]; cores?: unknown[]; circulation?: { kind?: string }[] }[]; meta?: { skeletonKey: string | null; accessPreferenceMissed: boolean } } | null;
          const v = dto?.variants?.[0];
          const units = v?.units ?? [];
          const entrances = (v?.doors ?? []).filter((d) => d.kind === 'entrance').length;
          // Nutzer 29.11.2026: „2 Kerne, 2 Galerien“ erfüllt auch ein üblicher Laubengang mit eigenen Kernen – maßgeblich ist das Skelett
          // des Generators: Eckkern („corner:“) mit zwei Laubengängen ab Eckkern (Außentreppe nur bei Brandwand > 40 m oder baulichem 2. Rettungsweg)
          const key = dto?.meta?.skeletonKey ?? '';
          const galleriesFromCore = key.startsWith('corner:') ? key.split('ab Eckkern').length - 1 : 0;
          probe = {
            run: true,
            planned: !!v,
            cornerCore: key.startsWith('corner:'),
            galleriesFromCornerCore: galleriesFromCore,
            outsideStair: key.includes('aussentreppe'),
            galleryEndsBeforeFullDepthUnit: key.split('|Ende').length - 1,
            accessAsRequested: key.startsWith('corner:') && galleriesFromCore >= 2 && !dto?.meta?.accessPreferenceMissed,
            units: units.map((u) => `${u.unitType} ${u.woflvM2} m²`),
            entrances,
            allEntered: !!v && entrances >= units.length,
            note: 'accessAsRequested = the generator planned one corner core with two galleries starting from it; false means it fell back to the usual access – say so plainly, do not report the combination as done; outsideStair only where needed (fire wall over 40 m or built second escape route), otherwise the ladder of the fire brigade; galleryEndsBeforeFullDepthUnit = number of galleries that end before a last unit over the full depth',
          };
        }
      } catch (e) {
        probe = { run: false, reason: e instanceof Error ? e.message : String(e) };
      }
    }
    const ref = siteCentre(objects);
    return {
      ok: true,
      access: want ? 'corner core with galleries' : 'standard',
      building: summarize(objects[idx]!, ref),
      ...(want ? { probe } : {}),
      note: want
        ? 'The L is now one section: core in the inner corner, galleries along both inner sides. 3D and figures show the engine preview; the floor plans come from the generator (probe). Recalculate the floor plans of this building (start_floor_plans) to see them.'
        : 'The building is divided as usual again.',
    };
  },
};

export const PATTERN_TOOLS = [getPatterns, designPattern, setStatus, designAccess, setAccessStatus, setBuildingAccess] as unknown as ToolSpec[];
export type { ToolCtx };
