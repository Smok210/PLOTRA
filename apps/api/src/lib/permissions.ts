import type { Ctx } from '../context.js';
import { PERMISSIONS, ROLE_IDS, fromJson } from '../db.js';
import { HttpError } from './errors.js';

export interface ProjectRow {
  id: string;
  name: string;
  city: string | null;
  district: string | null;
  description: string | null;
  default_building_width: number | null;
  building_functions: string;
  unit_distribution_settings: string | null;
  context_bounds: string;
  property: string | null;
  context_status: string;
  usage_mode: string;
  creator_id: string;
  thumbnail: string | null;
  zoomed_thumbnail: string | null;
  /** Isometrie der geplanten Gebäude (Pfad unter filesDir), vom Arbeitsbereich erzeugt */
  iso_image?: string | null;
  image_overlays: string;
  context_buildings: string;
  context_trees: string;
  /** Arbeitsmodus (Dok. 61); NULL = Modus des Erstellers */
  mode?: string | null;
  created_at: string;
  updated_at: string;
  deleted_at: string | null;
}

export interface RoleRow {
  id: string;
  name: string;
  permissions: string;
  assignable: number;
}

export interface ProjectAccess {
  project: ProjectRow;
  role: { _id: string; name: string } | null;
  permissions: string[];
  isCreator: boolean;
}

export function getProject(ctx: Ctx, projectId: string): ProjectRow | undefined {
  return ctx.db.prepare('SELECT * FROM projects WHERE id = ? AND deleted_at IS NULL').get(projectId) as ProjectRow | undefined;
}

export function getRole(ctx: Ctx, roleId: string): RoleRow | undefined {
  return ctx.db.prepare('SELECT * FROM roles WHERE id = ?').get(roleId) as RoleRow | undefined;
}

export function accessFor(ctx: Ctx, userId: string, project: ProjectRow): ProjectAccess {
  const member = ctx.db
    .prepare('SELECT r.* FROM project_members m JOIN roles r ON r.id = m.role_id WHERE m.project_id = ? AND m.user_id = ?')
    .get(project.id, userId) as RoleRow | undefined;
  const isCreator = project.creator_id === userId;
  const perms = new Set<string>(member ? fromJson<string[]>(member.permissions, []) : []);
  if (isCreator) {
    perms.add(PERMISSIONS.IS_CREATOR);
    for (const p of fromJson<string[]>(getRole(ctx, ROLE_IDS.OWNER)?.permissions, [])) perms.add(p);
  }
  return {
    project,
    role: member ? { _id: member.id, name: member.name } : isCreator ? { _id: ROLE_IDS.OWNER, name: 'Owner' } : null,
    permissions: [...perms],
    isCreator,
  };
}

/** Loads the project and checks that the user has `permission` (default READ:PROJECT). 404 if missing/no access, 403 if lacking. */
export function requireProject(ctx: Ctx, userId: string, projectId: string, permission: string = PERMISSIONS.READ_PROJECT): ProjectAccess {
  const project = typeof projectId === 'string' ? getProject(ctx, projectId) : undefined;
  if (!project) throw new HttpError(404, 'Project not found');
  const access = accessFor(ctx, userId, project);
  if (!access.permissions.includes(PERMISSIONS.READ_PROJECT)) throw new HttpError(404, 'Project not found');
  if (!access.permissions.includes(permission)) {
    throw new HttpError(403, `Missing permission ${permission} for this project`);
  }
  return access;
}

export function hasPerm(access: ProjectAccess, permission: string) {
  return access.permissions.includes(permission);
}

export function roleLevelPermission(roleName: string, kind: 'ASSIGN' | 'UNASSIGN'): string | null {
  const n = roleName.toUpperCase();
  if (!['VIEWER', 'CONTRIBUTOR', 'ADMIN'].includes(n)) return null;
  return `${kind}:PROJECT:${n}`;
}
