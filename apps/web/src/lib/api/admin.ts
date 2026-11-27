// Verwaltung (apps/api routes/admin.ts): nur für Verwalter (ADMIN_EMAILS auf dem Server).
import { http } from './http';

export interface ListParams {
  q?: string;
  sort?: string;
  dir?: 'asc' | 'desc';
  limit?: number;
  offset?: number;
  [filter: string]: string | number | undefined;
}
export interface ListResult<T> {
  total: number;
  limit: number;
  offset: number;
  rows: T[];
}

export interface AdminCredits {
  free: number;
  license: number;
  licenseMax: number;
}
export interface AdminUserRow {
  id: string;
  email: string;
  name: string;
  company: string | null;
  plan: string;
  licenseStatus: string;
  status: string;
  emailConfirmed: boolean;
  credits: AdminCredits;
  logins: number;
  projects: number;
  lastSeen: string | null;
  created: string;
}
export interface AdminUserDetail extends AdminUserRow {
  projects: number;
  renders: number;
  ledger: { amount: number; pool: string; reason: string; ref: string | null; created_at: string }[];
  sessions: { created_at: string; last_used_at: string; revoked_at: string | null; user_agent: string | null }[];
  audit: { action: string; detail: Record<string, unknown>; created_at: string }[];
}
/** Projektliste des Nutzers in der Detailansicht (eigener Schlüssel, die Zahl steht in `projects`) */
export interface AdminUserProjects {
  id: string;
  name: string;
  city: string | null;
  created_at: string;
  updated_at: string;
  deleted_at: string | null;
  variants: number;
}
export interface AdminProjectRow {
  id: string;
  name: string;
  place: string;
  owner: string;
  ownerId: string;
  variants: number;
  members: number;
  created: string;
  updated: string;
  deleted: string | null;
}
export interface AdminFlag {
  key: string;
  label: string;
  description: string;
  default: boolean;
  enabled: boolean;
}
export interface AdminAuditRow {
  id: string;
  action: string;
  target_type: string;
  target_id: string | null;
  target_label: string | null;
  detail: Record<string, unknown>;
  created_at: string;
  admin: string | null;
}
export interface AdminOverview {
  users: { total: number; new7: number; new30: number; active7: number; active30: number; banned: number; byPlan: Record<string, number> };
  projects: { total: number; new30: number; variants: number };
  renders: { total30: number; costUsd30: number };
  credits: { used30: number; byReason30: { reason: string; used: number }[] };
  signups: { day: string; n: number }[];
}
export interface AdminMeta {
  plans: { planType: string; title: string; credits: number | null }[];
  planTypes: string[];
  statuses: string[];
  licenseStatuses: string[];
}
export interface UserPatch {
  plan?: string;
  status?: string;
  licenseStatus?: string;
  emailConfirmed?: boolean;
  resetCredits?: boolean;
}

type RawDetail = Omit<AdminUserDetail, 'projects'> & { projects: AdminUserProjects[] | number };
/** die Detailantwort trägt die Projektliste; die Zahl kommt aus der Liste */
const detail = (d: RawDetail): { user: AdminUserDetail; projects: AdminUserProjects[] } => {
  const list = Array.isArray(d.projects) ? d.projects : [];
  return { user: { ...d, projects: list.length } as AdminUserDetail, projects: list };
};

export const adminApi = {
  status: () => http.get<{ admin: boolean }>('/admin/status'),
  overview: () => http.get<AdminOverview>('/admin/overview'),
  meta: () => http.get<AdminMeta>('/admin/meta'),
  users: (p: ListParams) => http.get<ListResult<AdminUserRow>>('/admin/users', { query: p }),
  user: async (id: string) => detail(await http.get<RawDetail>(`/admin/users/${id}`)),
  updateUser: async (id: string, patch: UserPatch) => detail(await http.patch<RawDetail>(`/admin/users/${id}`, patch)),
  adjustCredits: async (id: string, pool: 'free' | 'license', amount: number, reason: string) =>
    detail(await http.post<RawDetail>(`/admin/users/${id}/credits`, { pool, amount, reason })),
  signOut: async (id: string) => detail(await http.post<RawDetail>(`/admin/users/${id}/signout`)),
  projects: (p: ListParams) => http.get<ListResult<AdminProjectRow>>('/admin/projects', { query: p }),
  flags: () => http.get<{ flags: AdminFlag[] }>('/admin/flags'),
  setFlag: (key: string, enabled: boolean) => http.put<{ flags: AdminFlag[] }>(`/admin/flags/${encodeURIComponent(key)}`, { enabled }),
  audit: (limit = 100, offset = 0) => http.get<{ rows: AdminAuditRow[] }>('/admin/audit', { query: { limit, offset } })
};

/** Ist der angemeldete Nutzer Verwalter? Einmal je Anmeldung gefragt (Profilmenü, Einstellungen) */
let cached: { email: string; p: Promise<boolean> } | null = null;
export function isAdminUser(email: string | undefined | null): Promise<boolean> {
  if (!email) return Promise.resolve(false);
  if (cached?.email !== email) cached = { email, p: adminApi.status().then((s) => s.admin, () => false) };
  return cached.p;
}
