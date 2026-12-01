import { mails, sendMail } from '../lib/mail.js';
import { contextJobs } from '../lib/contextJobs.js';
import { preloadProjectLayers } from '../lib/layerPreload.js';
import { startSiteAnalysis } from '../lib/site/index.js';
import fs from 'node:fs';
import path from 'node:path';
import { createCanvas, loadImage } from '@napi-rs/canvas';
import { computeContextBuildings, type ContextBuilding } from '../lib/contextBuilder.js';
import { osmGapBuildings } from '../lib/osmBuildings.js';
import { overtureGapBuildings } from '../lib/overtureBuildings.js';
import { computeContextTrees } from '../lib/contextTrees.js';
import { computeLod2Buildings, hasLod2Source, lod2Attribution } from '../lib/lod2Providers.js';
import { LOD2_PARTS_REV } from '../lib/lod2.js';
import { Router } from 'express';
import { z } from 'zod';
import type { Ctx } from '../context.js';
import { later } from '../context.js';
import { PERMISSIONS, ROLE_IDS, fromJson, toJson } from '../db.js';
import { authOf, requireAuth } from '../lib/auth.js';
import { DEFAULT_GLOBAL_INPUTS } from '../lib/defaults.js';
import {
  getUser,
  getUserByEmail,
  initialZone,
  insertEvaluation,
  insertProject,
  projectMembers,
  projectToJson,
  userSettings,
  ISO_STYLE,
} from '../lib/domain.js';
import { HttpError } from '../lib/errors.js';
import { boundsCenter, MAX_CONTEXT_M, validContextBounds, type LonLat } from '../lib/geo.js';
import { nowIso, objectId, randomToken, uuid } from '../lib/ids.js';
import { accessFor, getProject, getRole, hasPerm, requireProject, roleLevelPermission, type ProjectRow } from '../lib/permissions.js';
import { userModeOf, WORK_MODES } from '../lib/modes.js';
import { favouritesByProject, projectFiguresFor } from '../lib/projectFigures.js';
import { queueOverviewSuitability } from '../lib/suitabilityBackground.js';
import { hexColor, lowercaseEmail, objectIdSchema, optionalSanitizedName, parse, sanitizedName } from '../lib/validate.js';

const P = PERMISSIONS;

const unitDistributionSettings = z.object({
  areaSpans: z
    .array(z.object({ name: z.string().min(1), areaSpan: z.object({ t0: z.number().min(0), t1: z.number().min(0) }) }))
    .min(1, 'At least one area range is required'),
  unitTypeOrder: z.array(z.string()),
});

const projectUpdate = z.object({
  projectId: objectIdSchema,
  updates: z
    .object({
      name: sanitizedName.optional(),
      // Stadt und Stadtteil sind freiwillig: leer leert das Feld (sonst scheitert jedes Speichern ohne Stadt)
      city: optionalSanitizedName.optional(),
      district: optionalSanitizedName.optional(),
      description: z.string().max(5000).optional(),
      defaultBuildingWidth: z.number().min(3).max(1000).optional(),
      unitDistributionSettings: unitDistributionSettings.optional(),
      /** Arbeitsmodus am Projekt (Dok. 61 §4); null = wieder dem Modus des Erstellers folgen */
      mode: z.enum(WORK_MODES).nullable().optional(),
    })
    .strict(),
});

function inviteError(status: number, code: string, message: string) {
  return new HttpError(status, message, { code });
}

/** Finishes the asynchronous context computation: creates the first scenario and emits contextReady. */
export function finalizeProjectContext(ctx: Ctx, projectId: string, userId: string) {
  const project = getProject(ctx, projectId);
  if (!project || project.context_status === 'READY') return;
  const count = (ctx.db.prepare('SELECT COUNT(*) AS n FROM evaluations WHERE project_id = ?').get(projectId) as { n: number }).n;
  let evaluationId: string | null = null;
  if (count === 0) {
    const ref = boundsCenter(fromJson<number[]>(project.context_bounds, [0, 0, 0, 0])) as LonLat;
    const user = getUser(ctx, userId);
    const config = user ? userSettings(user).projectDefaults : DEFAULT_GLOBAL_INPUTS;
    const ev = insertEvaluation(ctx, {
      projectId,
      creatorId: userId,
      name: 'Scenario 1',
      plotraObjects: [initialZone(fromJson(project.property, null), ref)],
      referencePoint: ref,
      config,
    });
    evaluationId = ev.id;
  }
  ctx.db.prepare("UPDATE projects SET context_status = 'READY', updated_at = ? WHERE id = ?").run(nowIso(), projectId);
  if (evaluationId) ctx.rt.toProject(projectId, 'evaluationCreated', { projectId, evaluationId });
  const payload = { projectId, contextStatus: 'READY', evaluationId };
  ctx.rt.toUser(userId, 'contextReady', payload);
  ctx.rt.toProject(projectId, 'contextReady', payload);
  ctx.rt.toUser(userId, 'projectUpdated', { projectId });
  // Kartenebenen im Hintergrund vorladen (Dok. 56 §3) und die Standortanalyse anstoßen (Dok. 56 §4)
  void preloadProjectLayers(ctx, projectId, userId, () => ctx.rt.toProject(projectId, 'projectLayersUpdated', projectId));
  void startSiteAnalysis(ctx, projectId);
}

export function projectRouter(ctx: Ctx): Router {
  const r = Router();
  r.use(['/project', '/project-layer'], requireAuth(ctx));

  /* ---------------- list / create / update ---------------- */

  r.get('/project', async (req, res) => {
    const { user } = authOf(req);
    const rows = ctx.db
      .prepare(
        `SELECT p.* FROM projects p JOIN project_members m ON m.project_id = p.id
         WHERE m.user_id = ? AND p.deleted_at IS NULL ORDER BY p.created_at DESC`,
      )
      .all(user.id) as ProjectRow[];
    // Kennwerte der Projektübersicht je Modus (Dok. 61 §5.1): aus dem Zwischenspeicher, bei geändertem Stand einmal neu gerechnet
    const favs = favouritesByProject(ctx, user.id);
    // Eignung im Hintergrund (Stufe 2), nur wenn die Liste Spalten daraus zeigt: Entwicklung (Eignung, offene Prüfungen) und
    // Städtebau (ÖPNV, Lärm, Grünanteil); Entwurf braucht sie nicht
    const viewerMode = userModeOf(user);
    const wantsSuitability = viewerMode === 'development' || viewerMode === 'urban';
    const out = [];
    for (const p of rows) {
      let figures: Awaited<ReturnType<typeof projectFiguresFor>> | null = null;
      try {
        figures = await projectFiguresFor(ctx, p, favs.get(p.id) ?? null);
        if (wantsSuitability && queueOverviewSuitability(ctx, user.id, p, figures)) figures.suitabilityPending = true;
      } catch (e) {
        console.warn('[api] project figures failed', p.id, (e as Error).message);
      }
      out.push({ ...projectToJson(ctx, p, user.id), figures });
    }
    res.json(out);
  });

  r.post('/project', (req, res) => {
    const { user } = authOf(req);
    const body = parse(
      z.object({
        createProject: z.object({
          contextBounds: z.array(z.number()).length(4),
          property: z
            .object({ id: z.string().max(256), designation: z.string().max(200), geometry: z.record(z.string(), z.unknown()) })
            .optional(),
          name: sanitizedName.optional(),
        }),
      }),
      req.body,
    );
    const { contextBounds, property, name } = body.createProject;
    if (!validContextBounds(contextBounds)) throw new HttpError(400, `contextBounds must be [minLon, minLat, maxLon, maxLat], at most ${MAX_CONTEXT_M} m per side`);
    if (user.plan_type === 'FREE') {
      const n = (
        ctx.db
          .prepare("SELECT COUNT(*) AS n FROM projects WHERE creator_id = ? AND usage_mode = 'NORMAL' AND deleted_at IS NULL")
          .get(user.id) as { n: number }
      ).n;
      if (n >= ctx.cfg.freeProjectLimit) {
        throw new HttpError(461, 'Free plan is limited to 1 project. Upgrade your plan to create more projects.');
      }
    }
    const project = insertProject(ctx, { creatorId: user.id, contextBounds, property, name });
    later(ctx, ctx.cfg.contextDelayMs, () => finalizeProjectContext(ctx, project.id, user.id));
    res.status(200).json(projectToJson(ctx, project, user.id));
  });

  r.patch('/project', (req, res) => {
    const { user } = authOf(req);
    const body = parse(projectUpdate, req.body);
    const access = requireProject(ctx, user.id, body.projectId, P.UPDATE_PROJECT);
    const u = body.updates;
    const p = access.project;
    ctx.db
      .prepare(
        `UPDATE projects SET name = ?, city = ?, district = ?, description = ?, default_building_width = ?,
           unit_distribution_settings = ?, mode = ?, updated_at = ? WHERE id = ?`,
      )
      .run(
        u.name?.trim() ?? p.name,
        u.city ?? p.city,
        u.district ?? p.district,
        u.description ?? p.description,
        u.defaultBuildingWidth ?? p.default_building_width,
        u.unitDistributionSettings ? toJson(u.unitDistributionSettings) : p.unit_distribution_settings,
        u.mode === undefined ? (p.mode ?? null) : u.mode,
        // nur der Arbeitsmodus geändert: kein inhaltlicher Stand – „zuletzt geändert“ der Projektübersicht bleibt
        Object.keys(u).every((k) => k === 'mode') ? p.updated_at : nowIso(),
        p.id,
      );
    const updated = projectToJson(ctx, getProject(ctx, p.id)!, user.id);
    ctx.rt.toProject(p.id, 'projectUpdated', { projectId: p.id, updates: Object.keys(u) });
    // answers with a 2-element array: [project, {projectId, updates}]
    res.json([updated, { projectId: p.id, updates: u }]);
  });

  /* ---------------- static paths before /project/:projectId ---------------- */

  r.get('/project/available-roles', (_req, res) => {
    res.json(
      [ROLE_IDS.VIEWER, ROLE_IDS.CONTRIBUTOR, ROLE_IDS.ADMIN].map((id) => {
        const role = getRole(ctx, id)!;
        return { _id: role.id, name: role.name };
      }),
    );
  });

  r.get('/project/invite', (req, res) => {
    const { user } = authOf(req);
    const rows = ctx.db
      .prepare(
        `SELECT i.*, p.name AS project_name, r.name AS role_name, u.first_name, u.last_name, u.email AS inviter_email
         FROM invitations i JOIN projects p ON p.id = i.project_id JOIN roles r ON r.id = i.role_id JOIN users u ON u.id = i.inviter_id
         WHERE i.invitee_email = ? AND i.status = 'PENDING' AND p.deleted_at IS NULL ORDER BY i.created_at DESC`,
      )
      .all(user.email) as Record<string, string>[];
    res.json(rows.map(inviteToJson));
  });

  r.get('/project/invite/:inviteId', (req, res) => {
    const { user } = authOf(req);
    const row = ctx.db
      .prepare(
        `SELECT i.*, p.name AS project_name, r.name AS role_name, u.first_name, u.last_name, u.email AS inviter_email
         FROM invitations i JOIN projects p ON p.id = i.project_id JOIN roles r ON r.id = i.role_id JOIN users u ON u.id = i.inviter_id
         WHERE (i.id = ? OR i.project_id = ?) AND i.invitee_email = ? AND p.deleted_at IS NULL
         ORDER BY i.created_at DESC LIMIT 1`,
      )
      .get(req.params.inviteId, req.params.inviteId, user.email) as Record<string, string> | undefined;
    if (!row) throw new HttpError(404, 'Invitation not found');
    res.json(inviteToJson(row));
  });

  r.post('/project/invite/send', (req, res) => {
    const { user } = authOf(req);
    const body = parse(z.object({ projectId: objectIdSchema, inviteeEmail: lowercaseEmail, roleId: objectIdSchema }), req.body);
    const project = getProject(ctx, body.projectId);
    if (!project) throw inviteError(404, 'PROJECT_DOES_NOT_EXIST', 'Project does not exist');
    const access = accessFor(ctx, user.id, project);
    if (!hasPerm(access, P.UPDATE_MEMBERS)) throw new HttpError(403, 'You are not allowed to invite members to this project');
    const role = getRole(ctx, body.roleId);
    if (!role || role.assignable !== 1) throw inviteError(400, 'NOT_A_PROJECT_ROLE', 'Not a project role');
    const assignPerm = roleLevelPermission(role.name, 'ASSIGN');
    if (!assignPerm || !hasPerm(access, assignPerm)) {
      throw inviteError(403, 'NO_PERMISSION_TO_INVITE_AS_ROLE', `You are not allowed to invite members as ${role.name}`);
    }
    if (body.inviteeEmail === user.email) throw inviteError(400, 'USER_IS_MYSELF', 'You cannot invite yourself');
    const invitee = getUserByEmail(ctx, body.inviteeEmail);
    if (!invitee) throw inviteError(400, 'USER_DOES_NOT_EXIST', 'User does not exist');
    if (ctx.db.prepare('SELECT 1 FROM project_members WHERE project_id = ? AND user_id = ?').get(project.id, invitee.id)) {
      throw inviteError(409, 'USER_ALREADY_MEMBER', 'User is already a member of this project');
    }
    if (ctx.db.prepare("SELECT 1 FROM invitations WHERE project_id = ? AND invitee_email = ? AND status = 'PENDING'").get(project.id, invitee.email)) {
      throw inviteError(409, 'USER_ALREADY_INVITED', 'User has already been invited');
    }
    const id = objectId();
    ctx.db
      .prepare(
        `INSERT INTO invitations (id, project_id, invitee_email, invitee_id, inviter_id, role_id, status, created_at)
         VALUES (?, ?, ?, ?, ?, ?, 'PENDING', ?)`,
      )
      .run(id, project.id, invitee.email, invitee.id, user.id, role.id, nowIso());
    sendMail(ctx, mails.projectInvitation(invitee.email, [user.first_name, user.last_name].filter(Boolean).join(' ') || user.email, project.name, `${ctx.cfg.publicBaseUrl}/`));
    ctx.rt.toUser(invitee.id, 'userInvitedToProject', { projectId: project.id, inviteId: id });
    ctx.rt.toProject(project.id, 'projectMembersUpdated', { projectId: project.id });
    res.json({ success: true, inviteId: id, members: projectMembers(ctx, project.id) });
  });

  const respondInvite = (status: 'ACCEPTED' | 'DECLINED') => (req: import('express').Request, res: import('express').Response) => {
    const { user } = authOf(req);
    const { projectId } = parse(z.object({ projectId: objectIdSchema }), req.body);
    const inv = ctx.db
      .prepare("SELECT * FROM invitations WHERE project_id = ? AND invitee_email = ? AND status = 'PENDING'")
      .get(projectId, user.email) as { id: string; role_id: string } | undefined;
    if (!inv) throw new HttpError(404, 'Invitation not found');
    ctx.db.transaction(() => {
      ctx.db.prepare('UPDATE invitations SET status = ?, responded_at = ?, invitee_id = ? WHERE id = ?').run(status, nowIso(), user.id, inv.id);
      if (status === 'ACCEPTED') {
        ctx.db
          .prepare('INSERT OR REPLACE INTO project_members (project_id, user_id, role_id, joined_at) VALUES (?, ?, ?, ?)')
          .run(projectId, user.id, inv.role_id, nowIso());
      }
    })();
    ctx.rt.toProject(projectId, 'projectMembersUpdated', { projectId });
    const project = getProject(ctx, projectId);
    res.json(status === 'ACCEPTED' && project ? projectToJson(ctx, project, user.id) : { success: true });
  };
  r.patch('/project/invite/accept', respondInvite('ACCEPTED'));
  r.patch('/project/invite/decline', respondInvite('DECLINED'));

  r.patch('/project/members/update-role', (req, res) => {
    const { user } = authOf(req);
    const body = parse(z.object({ projectId: objectIdSchema, userId: objectIdSchema, roleId: objectIdSchema }), req.body);
    const access = requireProject(ctx, user.id, body.projectId, P.UPDATE_MEMBERS);
    const target = ctx.db
      .prepare('SELECT m.role_id, r.name FROM project_members m JOIN roles r ON r.id = m.role_id WHERE m.project_id = ? AND m.user_id = ?')
      .get(body.projectId, body.userId) as { role_id: string; name: string } | undefined;
    const role = getRole(ctx, body.roleId);
    if (!role || role.assignable !== 1) throw inviteError(400, 'NOT_A_PROJECT_ROLE', 'Not a project role');
    if (!target) {
      // pending invitation: change offered role
      const info = ctx.db
        .prepare("UPDATE invitations SET role_id = ? WHERE project_id = ? AND invitee_id = ? AND status = 'PENDING'")
        .run(role.id, body.projectId, body.userId);
      if (info.changes === 0) throw new HttpError(404, 'Member not found');
    } else {
      if (target.role_id === ROLE_IDS.OWNER) throw new HttpError(403, 'The role of the project owner cannot be changed');
      const unassign = roleLevelPermission(target.name, 'UNASSIGN');
      const assign = roleLevelPermission(role.name, 'ASSIGN');
      if (!unassign || !assign || !hasPerm(access, unassign) || !hasPerm(access, assign)) {
        throw inviteError(403, 'NO_PERMISSION_TO_INVITE_AS_ROLE', `You are not allowed to assign the role ${role.name}`);
      }
      ctx.db.prepare('UPDATE project_members SET role_id = ? WHERE project_id = ? AND user_id = ?').run(role.id, body.projectId, body.userId);
    }
    ctx.rt.toProject(body.projectId, 'projectMembersUpdated', { projectId: body.projectId });
    res.json(projectMembers(ctx, body.projectId));
  });

  r.patch('/project/members/remove', (req, res) => {
    const { user } = authOf(req);
    const body = parse(z.object({ projectId: objectIdSchema, targetUserId: objectIdSchema }), req.body);
    const access = requireProject(ctx, user.id, body.projectId, P.UPDATE_MEMBERS);
    const target = ctx.db
      .prepare('SELECT m.role_id, r.name FROM project_members m JOIN roles r ON r.id = m.role_id WHERE m.project_id = ? AND m.user_id = ?')
      .get(body.projectId, body.targetUserId) as { role_id: string; name: string } | undefined;
    if (!target) {
      const info = ctx.db
        .prepare("UPDATE invitations SET status = 'REVOKED', responded_at = ? WHERE project_id = ? AND (invitee_id = ? OR id = ?) AND status = 'PENDING'")
        .run(nowIso(), body.projectId, body.targetUserId, body.targetUserId);
      if (info.changes === 0) throw new HttpError(404, 'Member not found');
    } else {
      if (target.role_id === ROLE_IDS.OWNER) throw new HttpError(403, 'The project owner cannot be removed');
      const unassign = roleLevelPermission(target.name, 'UNASSIGN');
      if (!unassign || !hasPerm(access, unassign)) throw new HttpError(403, `You are not allowed to remove members with the role ${target.name}`);
      ctx.db.prepare('DELETE FROM project_members WHERE project_id = ? AND user_id = ?').run(body.projectId, body.targetUserId);
      ctx.rt.toUser(body.targetUserId, 'projectUpdated', { projectId: body.projectId, removed: true });
    }
    ctx.rt.toProject(body.projectId, 'projectMembersUpdated', { projectId: body.projectId });
    res.json(projectMembers(ctx, body.projectId));
  });

  r.patch('/project/members/remove/myself', (req, res) => {
    const { user } = authOf(req);
    const body = parse(z.object({ projectId: objectIdSchema, targetUserId: objectIdSchema.optional() }), req.body);
    const access = requireProject(ctx, user.id, body.projectId);
    if (access.isCreator || access.role?._id === ROLE_IDS.OWNER) throw new HttpError(403, 'The project owner cannot leave the project');
    ctx.db.prepare('DELETE FROM project_members WHERE project_id = ? AND user_id = ?').run(body.projectId, user.id);
    ctx.rt.toProject(body.projectId, 'projectMembersUpdated', { projectId: body.projectId });
    res.json({ success: true });
  });

  r.get('/project/members/:projectId', (req, res) => {
    const { user } = authOf(req);
    requireProject(ctx, user.id, req.params.projectId, P.READ_MEMBERS);
    res.json(projectMembers(ctx, req.params.projectId));
  });

  r.get('/project/permissions/:projectId', (req, res) => {
    const { user } = authOf(req);
    res.json(requireProject(ctx, user.id, req.params.projectId).permissions);
  });

  r.get('/project/member-keys/:projectId', (req, res) => {
    const { user } = authOf(req);
    requireProject(ctx, user.id, req.params.projectId, P.UPDATE_MEMBERS);
    res.json([]);
  });

  /* ---------------- building functions ---------------- */

  const functionsOf = (p: ProjectRow) => fromJson<{ id: string; name: string; color: string }[]>(p.building_functions, []);
  const saveFunctions = (projectId: string, fns: unknown[]) => {
    ctx.db.prepare('UPDATE projects SET building_functions = ?, updated_at = ? WHERE id = ?').run(toJson(fns), nowIso(), projectId);
    ctx.rt.toProject(projectId, 'projectUpdated', { projectId, buildingFunctions: fns });
  };

  r.post('/project/building-functions/:projectId', (req, res) => {
    const { user } = authOf(req);
    const access = requireProject(ctx, user.id, req.params.projectId, P.UPDATE_PROJECT);
    const body = parse(z.object({ name: sanitizedName, color: hexColor }), req.body);
    const fns = [...functionsOf(access.project), { id: uuid(), name: body.name, color: body.color }];
    saveFunctions(access.project.id, fns);
    res.status(201).json(fns);
  });

  r.patch('/project/building-functions/:projectId', (req, res) => {
    const { user } = authOf(req);
    const access = requireProject(ctx, user.id, req.params.projectId, P.UPDATE_PROJECT);
    const body = parse(z.object({ functionId: z.string().min(1), name: sanitizedName.optional(), color: hexColor.optional() }), req.body);
    const fns = functionsOf(access.project);
    const fn = fns.find((f) => f.id === body.functionId);
    if (!fn) throw new HttpError(404, 'Building function not found');
    if (body.name !== undefined) fn.name = body.name;
    if (body.color !== undefined) fn.color = body.color;
    saveFunctions(access.project.id, fns);
    res.json(fns);
  });

  r.delete('/project/building-functions/:projectId', (req, res) => {
    const { user } = authOf(req);
    const access = requireProject(ctx, user.id, req.params.projectId, P.UPDATE_PROJECT);
    const body = parse(z.object({ functionId: z.string().min(1) }), req.body ?? {});
    const fns = functionsOf(access.project);
    if (!fns.some((f) => f.id === body.functionId)) throw new HttpError(404, 'Building function not found');
    if (fns.length <= 1) throw new HttpError(400, 'At least one building function is required');
    const next = fns.filter((f) => f.id !== body.functionId);
    saveFunctions(access.project.id, next);
    res.json(next);
  });

  /* ---------------- context overrides ---------------- */

  r.patch('/project/context-buildings/:projectId', (req, res) => {
    const { user } = authOf(req);
    const access = requireProject(ctx, user.id, req.params.projectId, P.UPDATE_PROJECT);
    const body = parse(
      z.object({
        buildings: z.array(
          z
            .object({
              mapboxBuildingId: z.number().int(),
              parts: z.array(z.record(z.string(), z.unknown())),
              heightDelta: z.number(),
              elevation: z.number(),
              hidden: z.boolean().optional(),
            })
            .passthrough(),
        ),
      }),
      req.body,
    );
    ctx.db.prepare('UPDATE projects SET context_buildings = ?, updated_at = ? WHERE id = ?').run(toJson(body.buildings), nowIso(), access.project.id);
        res.json(body.buildings);
  });

  r.patch('/project/context-trees/:projectId', (req, res) => {
    const { user } = authOf(req);
    const access = requireProject(ctx, user.id, req.params.projectId, P.UPDATE_PROJECT);
    const body = parse(
      z.object({
        trees: z.array(
          z
            .object({ id: z.string().min(1), position: z.array(z.number()), elevation: z.number(), height: z.number(), hidden: z.boolean().optional() })
            .passthrough(),
        ),
      }),
      req.body,
    );
    ctx.db.prepare('UPDATE projects SET context_trees = ?, updated_at = ? WHERE id = ?').run(toJson(body.trees), nowIso(), access.project.id);
        res.json(body.trees);
  });

  /* ---------------- exports (Pro only) ---------------- */

  r.post('/project/download-3dm/:projectId', (req, res) => {
    const { user } = authOf(req);
    requireProject(ctx, user.id, req.params.projectId);
    if (user.plan_type === 'FREE') throw new HttpError(461, 'Export is a Pro feature. Upgrade your plan to export your project.');
    void res;
    throw new HttpError(501, '3dm export is not available yet.');
  });

  /* ---------------- single project ---------------- */

  r.get('/project/:projectId', (req, res) => {
    const { user } = authOf(req);
    const access = requireProject(ctx, user.id, req.params.projectId);
    res.json(projectToJson(ctx, access.project, user.id));
  });

  r.delete('/project/:projectId', (req, res) => {
    const { user } = authOf(req);
    const access = requireProject(ctx, user.id, req.params.projectId);
    if (!access.isCreator && !hasPerm(access, P.DELETE_PROJECT)) throw new HttpError(403, 'You are not allowed to delete this project');
    ctx.db.prepare('UPDATE projects SET deleted_at = ? WHERE id = ?').run(nowIso(), access.project.id);
    ctx.db.prepare('UPDATE share_links SET revoked_at = ? WHERE project_id = ? AND revoked_at IS NULL').run(nowIso(), access.project.id);
    ctx.rt.toProject(access.project.id, 'projectUpdated', { projectId: access.project.id, deleted: true });
    res.json({ success: true, projectId: access.project.id });
  });

  /** Context: buildings computed once from Mapbox vector tiles (then edited via PATCH context-buildings). */
  const contextTried = new Set<string>();
  const treesTried = new Set<string>();
  const treesJobs = new Map<string, Promise<void>>();
  const lod2Tried = new Set<string>();
  const storeysTried = new Set<string>();
  const lod2Jobs = contextJobs;
  /** Projekte, deren LoD2-Lücken schon mit OSM gefüllt wurden (oder gerade werden) */
  const osmFillTried = new Set<string>();
  /** Projekte, deren Kontext schon mit Overture ergänzt wurde (oder gerade wird) */
  const overtureFillTried = new Set<string>();
  /** Projekte, deren LoD2-Teile schon neu gelesen wurden (oder gerade werden), siehe LOD2_PARTS_REV */
  const partsRevTried = new Set<string>();
  r.get('/project/:projectId/context', async (req, res) => {
    const { user } = authOf(req);
    const access = requireProject(ctx, user.id, req.params.projectId);
    const p = access.project;
    // Wo es ein amtliches LoD2-Modell gibt, zuerst gar keine Mapbox-Klötze (LoD1) speichern und zeigen (Nutzer 01.12.2026: in Dresden
    // erschien erst ein fehlerhaftes LoD1 ohne Bäume, LoD2 deutlich später) – Mapbox nur noch als Rückfall, wenn LoD2 ausbleibt.
    const lod2First = !ctx.cfg.offlineLayers && hasLod2Source(fromJson<number[]>(p.context_bounds, []));
    if (p.context_status === 'READY' && fromJson<unknown[]>(p.context_buildings, []).length === 0 && !contextTried.has(p.id) && !lod2First) {
      contextTried.add(p.id);
      const buildings = await computeContextBuildings(fromJson<number[]>(p.context_bounds, []), ctx.cfg);
      if (buildings.length) {
        ctx.db.prepare('UPDATE projects SET context_buildings = ? WHERE id = ?').run(toJson(buildings), p.id);
        p.context_buildings = toJson(buildings);
      }
    }
    // the context buildings are replaced once by the official LoD2 model of the state(s) (roof shapes, Dok. 89),
    // computed in the background; the client re-requests the context while `buildingsPending` is true
    const bounds = fromJson<number[]>(p.context_bounds, []);
    const stored = fromJson<{ source?: string }[]>(p.context_buildings, []);
    if (p.context_status === 'READY' && !ctx.cfg.offlineLayers && hasLod2Source(bounds) && untouchedMapboxContext(stored) && !lod2Tried.has(p.id)) {
      lod2Tried.add(p.id);
      const id = p.id;
      // Rückfall ohne LoD2-Ergebnis: Mapbox-Gebäude, aber nur, wenn noch nichts gespeichert ist
      const mapboxFallback = async () => {
        const row = ctx.db.prepare('SELECT context_buildings FROM projects WHERE id = ?').get(id) as { context_buildings: string } | undefined;
        if (fromJson<unknown[]>(row?.context_buildings, []).length) return;
        contextTried.add(id);
        const mb = await computeContextBuildings(bounds, ctx.cfg);
        if (mb.length) ctx.db.prepare('UPDATE projects SET context_buildings = ? WHERE id = ?').run(toJson(mb), id);
      };
      const job = computeLod2Buildings(bounds, path.join(path.dirname(ctx.cfg.filesDir), 'lod2'))
        .then(async (bs) => {
          if (!bs?.length) return mapboxFallback();
          // Lücken des LoD2 (Laserscan 2016) mit aktuellen OSM-Gebäuden füllen
          const gaps = await osmGapBuildings(bounds, bs);
          if (gaps) osmFillTried.add(id);
          ctx.db.prepare('UPDATE projects SET context_buildings = ? WHERE id = ?').run(toJson([...bs, ...(gaps ?? [])]), id);
        })
        .catch(async (e) => {
          console.warn('[api] LoD2 failed', (e as Error).message);
          await mapboxFallback().catch(() => undefined);
        })
        .finally(() => {
          lod2Jobs.delete(id);
          // die App sofort benachrichtigen (statt auf die nächste Abfrage zu warten)
          ctx.rt.toProject(id, 'contextBuildingsUpdated', { projectId: id, source: 'lod2' });
        });
      lod2Jobs.set(id, job);
    }
    // LoD2 contexts imported before the storey count was read get it once from the cached tiles (by gmlId);
    // user edits (height, hidden, moved footprints) stay untouched
    if (stored.some((b) => b?.source === 'lod2') && stored.some((b) => b?.source === 'lod2' && !('storeysAboveGround' in (b as object))) && !storeysTried.has(p.id) && !lod2Jobs.has(p.id)) {
      storeysTried.add(p.id);
      const id = p.id;
      const job = computeLod2Buildings(bounds, path.join(path.dirname(ctx.cfg.filesDir), 'lod2'))
        .then((bs) => {
          if (!bs) return;
          const byGml = new Map(bs.map((b) => [b.gmlId, b.storeysAboveGround]));
          const row = ctx.db.prepare('SELECT context_buildings FROM projects WHERE id = ?').get(id) as { context_buildings: string } | undefined;
          const cur = fromJson<Record<string, unknown>[]>(row?.context_buildings, []);
          const next = cur.map((b) => (b.source === 'lod2' && !('storeysAboveGround' in b) ? { ...b, storeysAboveGround: byGml.get(String(b.gmlId)) ?? null } : b));
          ctx.db.prepare('UPDATE projects SET context_buildings = ? WHERE id = ?').run(toJson(next), id);
        })
        .catch((e) => console.warn('[api] LoD2 storeys failed', (e as Error).message))
        .finally(() => lod2Jobs.delete(id));
      lod2Jobs.set(id, job);
    }
    // LoD2-Kontexte von vor dem 01.12.2026: Gebäudeteile einmal neu aus den (gespeicherten) Kacheln lesen – vorher fehlten Teile
    // ohne GroundSurface (Kirchtürme) und aufgesetzte Teile rutschten auf den Boden. Nur `parts` je gmlId; ausgeblendete,
    // in der Höhe geänderte oder verschobene Gebäude behalten ihre Nutzeränderungen (heightDelta, hidden, … bleiben).
    if (stored.some((b) => b?.source === 'lod2' && (b as { partsRev?: number }).partsRev !== LOD2_PARTS_REV) && !partsRevTried.has(p.id) && !lod2Jobs.has(p.id) && !ctx.cfg.offlineLayers) {
      partsRevTried.add(p.id);
      const id = p.id;
      const job = computeLod2Buildings(bounds, path.join(path.dirname(ctx.cfg.filesDir), 'lod2'))
        .then((bs) => {
          if (!bs) return;
          const byGml = new Map(bs.map((b) => [b.gmlId, b]));
          const row = ctx.db.prepare('SELECT context_buildings FROM projects WHERE id = ?').get(id) as { context_buildings: string } | undefined;
          const cur = fromJson<Record<string, unknown>[]>(row?.context_buildings, []);
          let changed = 0;
          const next = cur.map((b) => {
            if (b.source !== 'lod2' || b.partsRev === LOD2_PARTS_REV) return b;
            const fresh = byGml.get(String(b.gmlId));
            // nur unveränderte Gebäude: jeder gespeicherte Teil-Grundriss kommt so auch in der neuen Auslese vor (sonst hat der
            // Nutzer den Grundriss bearbeitet – dann nur markieren)
            const ringKey = (pt: { footprints?: number[][][][] }) => JSON.stringify(pt.footprints?.[0]?.[0] ?? null);
            const freshKeys = new Set((fresh?.parts ?? []).map(ringKey));
            const old = (b.parts as { footprints?: number[][][][] }[] | undefined) ?? [];
            if (!fresh || !old.length || !old.every((pt) => freshKeys.has(ringKey(pt)))) return { ...b, partsRev: LOD2_PARTS_REV };
            changed++;
            return { ...b, parts: fresh.parts, partsRev: LOD2_PARTS_REV };
          });
          ctx.db.prepare('UPDATE projects SET context_buildings = ? WHERE id = ?').run(toJson(next), id);
          if (changed) ctx.rt.toProject(id, 'contextBuildingsUpdated', { projectId: id, source: 'lod2' });
        })
        .catch((e) => console.warn('[api] LoD2 parts refresh failed', (e as Error).message))
        .finally(() => lod2Jobs.delete(id));
      lod2Jobs.set(id, job);
    }
    // LoD2-Kontexte von vor dem 22.11.2026: Lücken einmal mit OSM-Gebäuden füllen (Nutzeränderungen bleiben unberührt)
    if (stored.some((b) => b?.source === 'lod2') && !stored.some((b) => b?.source === 'osm') && !osmFillTried.has(p.id) && !lod2Jobs.has(p.id) && !ctx.cfg.offlineLayers) {
      osmFillTried.add(p.id);
      const id = p.id;
      const job = osmGapBuildings(bounds, stored.filter((b) => b?.source === 'lod2') as unknown as ContextBuilding[])
        .then((gaps) => {
          if (!gaps) {
            osmFillTried.delete(id); // OSM nicht erreichbar: beim nächsten Abruf erneut
            return;
          }
          if (!gaps.length) return;
          const row = ctx.db.prepare('SELECT context_buildings FROM projects WHERE id = ?').get(id) as { context_buildings: string } | undefined;
          const cur = fromJson<Record<string, unknown>[]>(row?.context_buildings, []);
          if (cur.some((b) => b.source === 'osm')) return;
          ctx.db.prepare('UPDATE projects SET context_buildings = ? WHERE id = ?').run(toJson([...cur, ...gaps]), id);
        })
        .catch((e) => console.warn('[api] OSM gap fill failed', (e as Error).message))
        .finally(() => lod2Jobs.delete(id));
      lod2Jobs.set(id, job);
    }
    // Overture-Lückenfüller (Dok. 85 §5): einmal je Projekt Gebäude ergänzen, die in Mapbox/LoD2/OSM fehlen (Esri Community Maps,
    // ML-Gebäude aus Luftbildern). Erst wenn LoD2 und OSM fertig sind (LoD2 ersetzt den Kontext) oder LoD2 ohne Ergebnis blieb; Nutzeränderungen
    // bleiben, gelöschte Gebäude zählen weiter als belegt und kommen nicht wieder.
    if (
      p.context_status === 'READY' &&
      !ctx.cfg.offlineLayers &&
      stored.length > 0 &&
      !stored.some((b) => b?.source === 'overture') &&
      (!hasLod2Source(bounds) || stored.some((b) => b?.source === 'lod2') || lod2Tried.has(p.id)) &&
      !overtureFillTried.has(p.id) &&
      !lod2Jobs.has(p.id)
    ) {
      overtureFillTried.add(p.id);
      const id = p.id;
      const job = overtureGapBuildings(bounds, stored as unknown as ContextBuilding[])
        .then((gaps) => {
          if (!gaps) {
            overtureFillTried.delete(id); // Overture nicht erreichbar: beim nächsten Abruf erneut
            return;
          }
          if (!gaps.length) return;
          const row = ctx.db.prepare('SELECT context_buildings FROM projects WHERE id = ?').get(id) as { context_buildings: string } | undefined;
          const cur = fromJson<Record<string, unknown>[]>(row?.context_buildings, []);
          if (cur.some((b) => b.source === 'overture')) return;
          ctx.db.prepare('UPDATE projects SET context_buildings = ? WHERE id = ?').run(toJson([...cur, ...gaps]), id);
        })
        .catch((e) => console.warn('[api] Overture gap fill failed', (e as Error).message))
        .finally(() => lod2Jobs.delete(id));
      lod2Jobs.set(id, job);
    }
    {
      const job = lod2Jobs.get(p.id);
      if (job) {
        await Promise.race([job, new Promise((r) => setTimeout(r, 1500))]);
        const row = ctx.db.prepare('SELECT context_buildings FROM projects WHERE id = ?').get(p.id) as { context_buildings: string } | undefined;
        if (row) p.context_buildings = row.context_buildings;
      }
    }
    // context trees: register + OSM + procedural fill (computed once, then edited via PATCH context-trees).
    // Computed in the background so slow tree sources never hold back the context buildings; the client
    // re-requests the context while `treesPending` is true.
    if (p.context_status === 'READY' && fromJson<unknown[]>(p.context_trees, []).length === 0 && !treesTried.has(p.id)) {
      treesTried.add(p.id);
      const id = p.id;
      // Bäume auf den endgültigen Gebäuden (LoD2) rechnen: läuft der LoD2-Abruf noch, erst darauf warten, dann die Gebäude neu lesen
      const before = lod2Jobs.get(id) ?? Promise.resolve();
      const job = before
        .catch(() => undefined)
        .then(() => {
          const row = ctx.db.prepare('SELECT context_buildings FROM projects WHERE id = ?').get(id) as { context_buildings: string } | undefined;
          return computeContextTrees(fromJson<number[]>(p.context_bounds, []), ctx.cfg, fromJson(row?.context_buildings ?? p.context_buildings, []));
        })
        .then(({ trees }) => {
          if (trees.length) ctx.db.prepare('UPDATE projects SET context_trees = ? WHERE id = ?').run(toJson(trees), id);
        })
        .catch(() => undefined)
        .finally(() => treesJobs.delete(id));
      treesJobs.set(id, job);
    }
    const job = treesJobs.get(p.id);
    if (job) {
      // fast sources (offline, cached) still answer in one round trip
      await Promise.race([job, new Promise((r) => setTimeout(r, 1500))]);
      const row = ctx.db.prepare('SELECT context_trees FROM projects WHERE id = ?').get(p.id) as { context_trees: string } | undefined;
      if (row) p.context_trees = row.context_trees;
    }
    // solange der Kontext noch berechnet wird (direkt nach dem Anlegen), „ausstehend“ melden: sonst fragt die App nie wieder
    // nach und LoD2/Lückenfüller starten erst beim nächsten Öffnen (Live-Test 28.11.2026)
    res.json({ ...projectContext(ctx, p), treesPending: treesJobs.has(p.id) || p.context_status !== 'READY', buildingsPending: lod2Jobs.has(p.id) || p.context_status !== 'READY' });
  });

  r.get('/project/:projectId/image-overlays', (req, res) => {
    const { user } = authOf(req);
    const access = requireProject(ctx, user.id, req.params.projectId);
    res.json(fromJson(access.project.image_overlays, [] as unknown[]));
  });

  r.patch('/project/:projectId/image-overlays', (req, res) => {
    const { user } = authOf(req);
    const access = requireProject(ctx, user.id, req.params.projectId, P.UPDATE_PROJECT);
    const body = parse(z.object({ imageOverlays: z.array(z.record(z.string(), z.unknown())) }), req.body);
    ctx.db.prepare('UPDATE projects SET image_overlays = ?, updated_at = ? WHERE id = ?').run(toJson(body.imageOverlays), nowIso(), access.project.id);
    ctx.rt.toProject(access.project.id, 'projectUpdated', { projectId: access.project.id });
    res.json(body.imageOverlays);
  });

  /* ---------------- Isometrie für die Projektübersicht ---------------- */

  // Der Arbeitsbereich schickt nach dem Öffnen und nach dem Speichern (gedrosselt) eine Isometrie der geplanten Gebäude.
  // Das Bild wird dekodiert und als JPEG neu kodiert (keine fremden Bytes ablegen), unter einem nicht erratbaren Pfad
  // gespeichert (Abruf über /api/files ohne Anmeldung, wie die Renderings) und ersetzt das vorige. updated_at bleibt:
  // die Isometrie ist keine Änderung am Projekt.
  r.put('/project/:projectId/iso-image', async (req, res) => {
    const { user } = authOf(req);
    const access = requireProject(ctx, user.id, req.params.projectId, P.UPDATE_PROJECT);
    const body = parse(z.object({ image: z.string().min(32).max(8_000_000) }), req.body);
    const m = /^data:image\/(png|jpeg);base64,/i.exec(body.image);
    if (!m) throw new HttpError(400, 'Expected a PNG or JPEG data URL');
    let jpeg: Buffer;
    try {
      const img = await loadImage(Buffer.from(body.image.slice(m[0].length), 'base64'));
      if (img.width < 16 || img.height < 16 || img.width > 2400 || img.height > 2400) throw new Error('size');
      const c = createCanvas(img.width, img.height);
      c.getContext('2d').drawImage(img, 0, 0);
      jpeg = await c.encode('jpeg', 85);
    } catch {
      throw new HttpError(400, 'Invalid image');
    }
    const id = access.project.id;
    const rel = path.posix.join(id, 'iso', `iso-${ISO_STYLE}-${randomToken(18)}.jpg`);
    const abs = path.join(ctx.cfg.filesDir, rel);
    fs.mkdirSync(path.dirname(abs), { recursive: true });
    fs.writeFileSync(abs, jpeg);
    const prev = (ctx.db.prepare('SELECT iso_image FROM projects WHERE id = ?').get(id) as { iso_image: string | null } | undefined)?.iso_image;
    ctx.db.prepare('UPDATE projects SET iso_image = ? WHERE id = ?').run(rel, id);
    if (prev && prev !== rel) fs.rm(path.join(ctx.cfg.filesDir, prev), { force: true }, () => {});
    res.json({ isoImage: `/api/files/${rel}` });
  });

  return r;
}

/** Context geometry: no external data source → empty building/tree lists, but valid shape. */
/**
 * LoD2 replaces only the untouched first context (Mapbox buildings, nothing hidden, raised or filled in yet): projects
 * outside Saxony created before the nationwide LoD2 (28.11.2026) keep their edited context.
 */
function untouchedMapboxContext(stored: { source?: string; hidden?: boolean; heightDelta?: number }[]): boolean {
  return stored.every((b) => !b?.source && !b.hidden && !b.heightDelta);
}

export function projectContext(ctx: Ctx, p: ProjectRow) {
  void ctx;
  const bounds = fromJson<number[]>(p.context_bounds, []);
  return {
    projectId: p.id,
    contextStatus: p.context_status,
    contextBounds: bounds,
    referencePoint: bounds.length === 4 ? boundsCenter(bounds) : null,
    buildings: [],
    trees: [],
    roads: [],
    terrain: null,
    contextBuildings: fromJson(p.context_buildings, [] as unknown[]),
    /** licence notes of the official LoD2 models among the context buildings (one per state) */
    buildingAttribution: lod2Attribution(fromJson(p.context_buildings, [] as { source?: string; state?: string }[])),
    contextTrees: fromJson(p.context_trees, [] as unknown[]),
    property: fromJson(p.property, null),
    // shape: { project, evaluations, references, context: { terrain, buildings, trees } }
    context: { terrain: null, buildings: fromJson(p.context_buildings, [] as unknown[]), trees: fromJson(p.context_trees, [] as unknown[]) },
  };
}

function inviteToJson(row: Record<string, string>) {
  return {
    _id: row.id,
    inviteId: row.id,
    projectId: row.project_id,
    projectName: row.project_name,
    inviteeEmail: row.invitee_email,
    role: { _id: row.role_id, name: row.role_name },
    inviter: { userId: row.inviter_id, firstName: row.first_name, lastName: row.last_name, email: row.inviter_email },
    status: row.status,
    createdAt: row.created_at,
  };
}

