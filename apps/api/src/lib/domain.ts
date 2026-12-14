import crypto from 'node:crypto';
import type { Ctx } from '../context.js';
import { ROLE_IDS, fromJson, toJson } from '../db.js';
import type { UserRow } from './auth.js';
import { getCredits } from './credits.js';
import {
  DEFAULT_BUILDING_FUNCTIONS,
  DEFAULT_GLOBAL_INPUTS,
  DEFAULT_MARKETING_CONSENT,
  DEFAULT_UNIT_DISTRIBUTION_SETTINGS,
  DEFAULT_USER_SETTINGS,
} from './defaults.js';
import { boundsCenter, centroid, outerRing, round, toLocal, type LonLat, type Point2 } from './geo.js';
import { nowIso, objectId } from './ids.js';
import { accessFor, type ProjectRow } from './permissions.js';
import { effectiveProjectMode, modeFromRole } from './modes.js';
import { parseGeneratorTargets, type GeneratorTargets } from './generatorTargets.js';

/**
 * Stil-Fassung der Übersichtsbilder (Isometrie, captureIso im Browser). Steht im Dateinamen (iso-<Fassung>-…jpg); die Übersicht
 * zeigt nur Bilder der aktuellen Fassung, ältere erst wieder nach einer neuen Aufnahme (Projekt öffnen). Bei geändertem Bildstil erhöhen.
 * v2 (30.11.2026): helle Karte im Kartenmodell, Nutzungsfarben, ohne Fassadenstruktur und Auswahl.
 * v3 (30.11.2026): wie v2 ohne Nutzungsfarben – zeichnete im Kartenmodell Ahorn statt weiß.
 * v4 (30.11.2026): Weißmodell auf heller Karte, Gebäude weiß (Nutzer).
 * v5 (30.11.2026): dazu Bäume weiß, ohne Holzmaserung (Nutzer).
 * v6 (30.11.2026): Rahmen über die ganzen Gebäude (hohe Teile wurden oben angeschnitten).
 * v7 (30.11.2026): Gelände flach, ohne Relief (Nutzer).
 * v8 (30.11.2026): kräftigere Kanten (geplante Baukörper voll, Umgebung leise) – Weiß auf heller Karte war zu blass.
 */
export const ISO_STYLE = 'v8';
export const isCurrentIsoStyle = (rel: string) => rel.split('/').pop()?.startsWith(`iso-${ISO_STYLE}-`) ?? false;

/* ---------------- users ---------------- */

export function getUser(ctx: Ctx, id: string): UserRow | undefined {
  return ctx.db.prepare('SELECT * FROM users WHERE id = ?').get(id) as UserRow | undefined;
}

export function getUserByEmail(ctx: Ctx, email: string): UserRow | undefined {
  return ctx.db.prepare('SELECT * FROM users WHERE email = ?').get(email.toLowerCase()) as UserRow | undefined;
}

export function userSettings(u: UserRow) {
  const s = fromJson<Record<string, unknown>>(u.settings, {});
  return {
    ...DEFAULT_USER_SETTINGS,
    ...s,
    projectDefaults: { ...DEFAULT_GLOBAL_INPUTS, ...((s.projectDefaults as object) ?? {}) },
    onboarding: { ...DEFAULT_USER_SETTINGS.onboarding, ...((s.onboarding as object) ?? {}) },
  };
}

export function marketingConsent(u: UserRow) {
  return { ...DEFAULT_MARKETING_CONSENT, ...fromJson<Record<string, unknown>>(u.marketing_consent, {}) };
}

export function userToJson(ctx: Ctx, u: UserRow) {
  return {
    _id: u.id,
    email: u.email,
    firstName: u.first_name,
    lastName: u.last_name,
    country: u.country,
    phone: u.phone,
    jobTitle: u.job_title,
    seniorityLevel: u.seniority_level,
    company: fromJson(u.company, null),
    useCase: fromJson(u.use_case, null),
    planType: u.plan_type,
    licenseStatus: u.license_status,
    status: u.status,
    onboardingCompleted: u.onboarding_completed === 1,
    emailConfirmed: u.email_confirmed === 1,
    hasPassword: !!u.password_hash,
    authProviders: [{ provider: 'local' }],
    settings: userSettings(u),
    /** Arbeitsmodus-Vorauswahl aus der Rolle (Dok. 61 §3.2) für die einmalige Auswahl, solange settings.mode fehlt */
    suggestedMode: modeFromRole(u.job_title),
    credits: getCredits(ctx, u.id),
    createdAt: u.created_at,
    updatedAt: u.updated_at,
  };
}

export function creatorOf(ctx: Ctx, userId: string) {
  const u = getUser(ctx, userId);
  if (!u) return { userId, firstName: 'Deleted', lastName: 'User', email: '' };
  return { userId: u.id, firstName: u.first_name, lastName: u.last_name, email: u.email };
}

/* ---------------- projects ---------------- */

export function projectMembers(ctx: Ctx, projectId: string) {
  const rows = ctx.db
    .prepare(
      `SELECT u.id, u.first_name, u.last_name, u.email, r.id AS role_id, r.name AS role_name, m.joined_at
       FROM project_members m JOIN users u ON u.id = m.user_id JOIN roles r ON r.id = m.role_id
       WHERE m.project_id = ? ORDER BY m.joined_at`,
    )
    .all(projectId) as { id: string; first_name: string; last_name: string; email: string; role_id: string; role_name: string; joined_at: string }[];
  const members = rows.map((r) => ({
    _id: r.id,
    userId: r.id,
    firstName: r.first_name,
    lastName: r.last_name,
    email: r.email,
    role: { _id: r.role_id, name: r.role_name },
    isPending: false,
    joinedAt: r.joined_at,
  }));
  const pending = ctx.db
    .prepare(
      `SELECT i.id, i.invitee_email, i.invitee_id, i.created_at, r.id AS role_id, r.name AS role_name, u.first_name, u.last_name
       FROM invitations i JOIN roles r ON r.id = i.role_id LEFT JOIN users u ON u.id = i.invitee_id
       WHERE i.project_id = ? AND i.status = 'PENDING' ORDER BY i.created_at`,
    )
    .all(projectId) as {
    id: string;
    invitee_email: string;
    invitee_id: string | null;
    created_at: string;
    role_id: string;
    role_name: string;
    first_name: string | null;
    last_name: string | null;
  }[];
  return [
    ...members,
    ...pending.map((p) => ({
      _id: p.invitee_id ?? p.id,
      userId: p.invitee_id,
      inviteId: p.id,
      firstName: p.first_name ?? '',
      lastName: p.last_name ?? '',
      email: p.invitee_email,
      role: { _id: p.role_id, name: p.role_name },
      isPending: true,
      invitedAt: p.created_at,
    })),
  ];
}

export function projectReferencePoint(ctx: Ctx, p: ProjectRow): LonLat {
  const ev = ctx.db
    .prepare('SELECT reference_point FROM evaluations WHERE project_id = ? ORDER BY created_at LIMIT 1')
    .get(p.id) as { reference_point: string } | undefined;
  if (ev) return fromJson<LonLat>(ev.reference_point, boundsCenter(fromJson<number[]>(p.context_bounds, [0, 0, 0, 0])));
  return boundsCenter(fromJson<number[]>(p.context_bounds, [0, 0, 0, 0]));
}

export function projectToJson(ctx: Ctx, p: ProjectRow, userId: string | null, opts: { includeMembers?: boolean } = {}) {
  const numberOfEvaluations = (
    ctx.db.prepare('SELECT COUNT(*) AS n FROM evaluations WHERE project_id = ?').get(p.id) as { n: number }
  ).n;
  const access = userId ? accessFor(ctx, userId, p) : null;
  return {
    _id: p.id,
    name: p.name,
    city: p.city ?? undefined,
    district: p.district ?? undefined,
    description: p.description ?? '',
    defaultBuildingWidth: p.default_building_width ?? 13,
    buildingFunctions: fromJson(p.building_functions, [] as unknown[]),
    unitDistributionSettings: fromJson(p.unit_distribution_settings, DEFAULT_UNIT_DISTRIBUTION_SETTINGS),
    contextBounds: fromJson<number[]>(p.context_bounds, []),
    referencePoint: projectReferencePoint(ctx, p),
    property: fromJson(p.property, null),
    contextStatus: p.context_status,
    usageMode: p.usage_mode,
    type: p.usage_mode,
    creator: creatorOf(ctx, p.creator_id),
    createdAt: p.created_at,
    updatedAt: p.updated_at,
    numberOfEvaluations,
    members: opts.includeMembers === false ? undefined : projectMembers(ctx, p.id),
    userPermissions: access?.permissions ?? [],
    userRole: access?.role ?? null,
    thumbnail: p.thumbnail ?? null,
    zoomedThumbnail: p.zoomed_thumbnail ?? null,
    /** Isometrie der geplanten Gebäude (Projektübersicht); null = noch keine */
    // nur Bilder der aktuellen Stil-Fassung (ISO_STYLE): ältere zeigt die Übersicht nicht, bis das Projekt neu aufgenommen ist
    isoImage: p.iso_image && isCurrentIsoStyle(p.iso_image) ? `/api/files/${p.iso_image}` : null,
    imageOverlays: fromJson(p.image_overlays, [] as unknown[]),
    /** Arbeitsmodus am Projekt (Dok. 61 §4); null = Modus des Erstellers */
    mode: p.mode ?? null,
    /** wirksamer Modus: am Projekt gesetzt, sonst der des Erstellers */
    effectiveMode: effectiveProjectMode(p.mode, getUser(ctx, p.creator_id)),
  };
}

export interface CreateProjectInput {
  creatorId: string;
  name?: string;
  city?: string | null;
  district?: string | null;
  description?: string;
  contextBounds: number[];
  property?: unknown;
  contextStatus?: 'PENDING' | 'READY';
  usageMode?: string;
}

export function insertProject(ctx: Ctx, input: CreateProjectInput): ProjectRow {
  const id = objectId();
  const now = nowIso();
  const prop = input.property as { designation?: string } | undefined;
  ctx.db
    .prepare(
      `INSERT INTO projects (id, name, city, district, description, default_building_width, building_functions,
        unit_distribution_settings, context_bounds, property, context_status, usage_mode, creator_id, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .run(
      id,
      input.name ?? prop?.designation ?? 'New project',
      input.city ?? null,
      input.district ?? null,
      input.description ?? '',
      13,
      toJson(DEFAULT_BUILDING_FUNCTIONS),
      toJson(DEFAULT_UNIT_DISTRIBUTION_SETTINGS),
      toJson(input.contextBounds),
      input.property ? toJson(input.property) : null,
      input.contextStatus ?? 'PENDING',
      input.usageMode ?? 'NORMAL',
      input.creatorId,
      now,
      now,
    );
  ctx.db
    .prepare('INSERT INTO project_members (project_id, user_id, role_id, joined_at) VALUES (?, ?, ?, ?)')
    .run(id, input.creatorId, ROLE_IDS.OWNER, now);
  return ctx.db.prepare('SELECT * FROM projects WHERE id = ?').get(id) as ProjectRow;
}

export function touchProject(ctx: Ctx, projectId: string) {
  ctx.db.prepare('UPDATE projects SET updated_at = ? WHERE id = ?').run(nowIso(), projectId);
}

/* ---------------- evaluations ---------------- */

export interface EvaluationRow {
  id: string;
  project_id: string;
  name: string;
  statistics: string;
  statistics_raw: string | null;
  seed: number;
  img_url: string | null;
  creator_id: string;
  plotra_objects: string;
  reference_point: string;
  config: string;
  /** JSON GeneratorTargets (Arbeitsmodi Stufe 3); NULL = keine gespeicherten Ziele (ältere Varianten: Ziele lagen im Browser) */
  generator_targets?: string | null;
  checksum: string;
  version: number;
  invalid: number;
  created_at: string;
  updated_at: string;
}

export function getEvaluation(ctx: Ctx, id: string): EvaluationRow | undefined {
  return ctx.db
    .prepare('SELECT e.* FROM evaluations e JOIN projects p ON p.id = e.project_id WHERE e.id = ? AND p.deleted_at IS NULL')
    .get(id) as EvaluationRow | undefined;
}

/** 16-hex content checksum (64 bit of SHA-256) over objects + config. */
export function computeChecksum(plotraObjects: unknown, config: unknown): string {
  return crypto.createHash('sha256').update(JSON.stringify({ plotraObjects, config })).digest('hex').slice(0, 16);
}

export function favouriteIdFor(ctx: Ctx, userId: string | null, evaluationId: string): string | null {
  if (!userId) return null;
  const f = ctx.db.prepare('SELECT id FROM favourites WHERE user_id = ? AND evaluation_id = ?').get(userId, evaluationId) as
    | { id: string }
    | undefined;
  return f?.id ?? null;
}

export function evaluationSummary(ctx: Ctx, e: EvaluationRow, userId: string | null = null) {
  return {
    _id: e.id,
    projectId: e.project_id,
    name: e.name,
    statistics: fromJson<unknown[]>(e.statistics, []),
    imgUrl: e.img_url ?? 'no-thumbnail',
    creator: creatorOf(ctx, e.creator_id),
    createdAt: e.created_at,
    updatedAt: e.updated_at,
    checksum: e.checksum,
    invalid: e.invalid === 1,
    favouriteId: favouriteIdFor(ctx, userId, e.id),
  };
}

export function evaluationFull(ctx: Ctx, e: EvaluationRow, userId: string | null = null) {
  return {
    ...evaluationSummary(ctx, e, userId),
    seed: e.seed,
    plotraObjects: fromJson<unknown[]>(e.plotra_objects, []),
    referencePoint: fromJson<number[]>(e.reference_point, [0, 0]),
    config: fromJson(e.config, DEFAULT_GLOBAL_INPUTS),
    // Kennzahlen, die der Browser beim Speichern aus der vollen Geometrie berechnet hat (Variantenliste/-vergleich: nicht geöffnete
    // Varianten – aus den gespeicherten Objekten fehlen die Geometriedaten der detaillierten Gebäude)
    statisticsRaw: e.statistics_raw ? fromJson<unknown>(e.statistics_raw, null) : null,
    // Generator-Ziele je Zone (Ziel-GFZ, Geschosse → GRZ-Spanne, Mix); lib/generatorTargets.ts
    generatorTargets: parseGeneratorTargets(e.generator_targets),
  };
}

export interface InsertEvaluationInput {
  projectId: string;
  creatorId: string;
  name: string;
  plotraObjects: unknown[];
  referencePoint: LonLat | number[];
  config: unknown;
  statistics?: unknown[];
  statisticsRaw?: unknown;
  imgUrl?: string | null;
  seed?: number;
  /** Generator-Ziele übernehmen (weitere Variante, Kopie) */
  generatorTargets?: GeneratorTargets | null;
}

export function insertEvaluation(ctx: Ctx, input: InsertEvaluationInput): EvaluationRow {
  const id = objectId();
  const now = nowIso();
  ctx.db
    .prepare(
      `INSERT INTO evaluations (id, project_id, name, statistics, statistics_raw, seed, img_url, creator_id, plotra_objects,
        reference_point, config, checksum, version, invalid, created_at, updated_at, generator_targets)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, 0, ?, ?, ?)`,
    )
    .run(
      id,
      input.projectId,
      input.name,
      toJson(input.statistics ?? []),
      input.statisticsRaw === undefined ? null : toJson(input.statisticsRaw),
      input.seed ?? 1,
      input.imgUrl ?? null,
      input.creatorId,
      toJson(input.plotraObjects),
      toJson(input.referencePoint),
      toJson(input.config),
      computeChecksum(input.plotraObjects, input.config),
      now,
      now,
      input.generatorTargets && Object.keys(input.generatorTargets.zones).length ? toJson(input.generatorTargets) : null,
    );
  touchProject(ctx, input.projectId);
  return ctx.db.prepare('SELECT * FROM evaluations WHERE id = ?').get(id) as EvaluationRow;
}

/** Next free "Scenario N" name in a project. */
export function nextScenarioName(ctx: Ctx, projectId: string): string {
  const names = new Set(
    (ctx.db.prepare('SELECT name FROM evaluations WHERE project_id = ?').all(projectId) as { name: string }[]).map((r) => r.name),
  );
  let i = 1;
  while (names.has(`Scenario ${i}`)) i++;
  return `Scenario ${i}`;
}

/** Zonen, die eine weitere Variante übernimmt: Grundstück, generative Zonen, Statistik-Zonen und Google-3D-Ausblendflächen (Bestand). */
export const VARIANT_BASE_ZONE_TYPES = ['site-boundary', 'generative-zone', 'statistics-zone', 'google-clip'] as const;

/**
 * Grundlage einer weiteren Variante (Vergleichbarkeit): Kopie der Grundstücks-, generativen und Statistik-Zonen sowie
 * der Referenzbilder (imageOverlay), importierten Zeichnungen (cadOverlay) und des Raumprogramms (program) – ohne Bebauung, Stellplätze, Bäume, Straßen und Parks. Die IDs bleiben gleich,
 * damit die im Browser je Zone gespeicherten Generator-Eingaben weiter gelten. Tiefe Kopie, Eingabe bleibt unverändert.
 */
export function variantBaseObjects(objects: unknown[]): unknown[] {
  const keep = (o: unknown): boolean => {
    if (!o || typeof o !== 'object') return false;
    const obj = o as { type?: unknown; properties?: { type?: unknown } };
    // Raumprogramm (Dok. 121 N4): gilt für alle Varianten eines Projekts – die Varianten vergleichen Baukörper gegen dasselbe Programm
    if (obj.type === 'imageOverlay' || obj.type === 'cadOverlay' || obj.type === 'modelOverlay' || obj.type === 'program') return true;
    return obj.type === 'zone' && (VARIANT_BASE_ZONE_TYPES as readonly unknown[]).includes(obj.properties?.type);
  };
  return objects.filter(keep).map((o) => structuredClone(o));
}

/** Initial generative zone: from the property geometry if given, otherwise an 80 × 60 m rectangle at the reference point. */
export function initialZone(property: unknown, ref: LonLat) {
  let pts: Point2[] | null = null;
  const prop = property as { geometry?: unknown; designation?: string } | null;
  const ring = outerRing(prop?.geometry);
  if (ring && ring.length >= 4) {
    const closed = ring[0][0] === ring[ring.length - 1][0] && ring[0][1] === ring[ring.length - 1][1];
    const local = (closed ? ring.slice(0, -1) : ring).map((c) => toLocal(c, ref));
    if (local.length >= 3) pts = local;
  }
  let position: Point2 = { x: 0, y: 0 };
  let rotation = 0;
  if (pts) {
    // oriented like the parcel picker ("Orient site") – longest edge along the zone's x axis,
    // so the generator lays the buildings out parallel to it
    const frame = orientedFrame(pts);
    pts = frame.polygon;
    position = frame.position;
    rotation = frame.rotation;
  } else {
    pts = [
      { x: -40, y: -30 },
      { x: 40, y: -30 },
      { x: 40, y: 30 },
      { x: -40, y: 30 },
    ];
  }
  const name = typeof prop?.designation === 'string' && prop.designation.trim() ? prop.designation.trim().slice(0, 120) : 'Generative zone 1';
  return {
    id: crypto.randomUUID(),
    type: 'zone',
    footprint: { type: 'polygon', polygon: pts },
    transformation: { position, rotation },
    properties: { isLocked: true, isVisible: true, type: 'generative-zone', name },
  };
}

/** Local polygon + transformation (degrees, CCW) with the longest edge along x, centred on its bounding box. */
export function orientedFrame(ring: Point2[]) {
  let best = 0;
  let deg = 0;
  ring.forEach((a, i) => {
    const b = ring[(i + 1) % ring.length]!;
    const l = Math.hypot(b.x - a.x, b.y - a.y);
    if (l > best) {
      best = l;
      deg = (Math.atan2(b.y - a.y, b.x - a.x) * 180) / Math.PI;
    }
  });
  while (deg > 90) deg -= 180;
  while (deg <= -90) deg += 180;
  deg = Math.round(deg * 100) / 100;
  const rad = (deg * Math.PI) / 180;
  const rot = (p: Point2, r: number) => ({ x: p.x * Math.cos(r) - p.y * Math.sin(r), y: p.x * Math.sin(r) + p.y * Math.cos(r) });
  const rotated = ring.map((p) => rot(p, -rad));
  const xs = rotated.map((p) => p.x);
  const ys = rotated.map((p) => p.y);
  const c = { x: (Math.min(...xs) + Math.max(...xs)) / 2, y: (Math.min(...ys) + Math.max(...ys)) / 2 };
  const pos = rot(c, rad);
  return {
    polygon: rotated.map((p) => ({ x: round(p.x - c.x), y: round(p.y - c.y) })),
    position: { x: round(pos.x), y: round(pos.y) },
    rotation: deg,
  };
}

/** Strip server-only render data (meshDatas/lineDatas) from buildings before persisting. */
export function stripMeshData(objects: unknown[]): unknown[] {
  return objects.map((o) => {
    const obj = o as { type?: string; detailing?: Record<string, unknown> };
    if (obj?.type === 'building' && obj.detailing && ('meshDatas' in obj.detailing || 'lineDatas' in obj.detailing)) {
      // eslint-disable-next-line @typescript-eslint/no-unused-vars
      const { meshDatas, lineDatas, ...rest } = obj.detailing;
      return { ...obj, detailing: rest };
    }
    return o;
  });
}
