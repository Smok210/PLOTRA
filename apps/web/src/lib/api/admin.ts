// Verwaltung (apps/api routes/admin.ts): nur für Verwalter (ADMIN_EMAILS auf dem Server).
import { http } from './http';
type PlanPatternT = import('../workspace/patternLibrary').PlanPattern;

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
  renderCost: number;
  recentRenders: { id: string; project_id: string; output_size: string | null; cost_usd: number; free: number; created_at: string }[];
  note: { note: string; updated_at: string; updated_by: string | null } | null;
  ledger: { amount: number; pool: string; reason: string; ref: string | null; created_at: string }[];
  sessions: { id: string; created_at: string; last_used_at: string; revoked_at: string | null; expires_at: number; user_agent: string | null; ip: string | null }[];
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
  projects: { total: number; new30: number; active7?: number; variants: number };
  renders: { total30: number; costUsd30: number };
  credits: { used30: number; byReason30: { reason: string; used: number }[] };
  signups: { day: string; n: number }[];
  paid: { total: number; trial: number; churned: number };
  floorPlans30: number;
  topUsers30: { id: string; email: string; used: number }[];
}
export interface AdminProjectDetail {
  id: string;
  name: string;
  place: string;
  owner: string;
  ownerId: string;
  mode: string | null;
  contextStatus: string;
  created: string;
  updated: string;
  deleted: string | null;
  variants: { id: string; name: string; updated_at: string; created_at: string }[];
  members: { id: string; email: string; joined_at: string; role: string | null }[];
  shares: { id: string; created_at: string; expires_at: string | null; revoked_at: string | null; evaluation_id: string | null; created_by: string | null }[];
  files: { n: number; bytes: number };
  renders: { n: number; cost: number };
}
export interface AdminSystem {
  time: string;
  revision: string | null;
  services: {
    engine: boolean;
    floorplan: boolean;
    floorplanQueue: number;
    enginePool: { size: number; [k: string]: unknown } | null;
    replayPool: { size: number; [k: string]: unknown } | null;
    zensusDb: { state: string; [k: string]: unknown };
    mail: boolean;
    errors24?: number;
  };
  process: { node: string; uptimeSec: number; rss: number; heapUsed: number; load: number[]; cpus: number; hostMemory: { total: number; free: number } };
  storage: { db: { bytes: number; wal: number }; files: { bytes: number; files: number; partial: boolean }; disk: { total: number; free: number } | null };
  tables: Record<string, number>;
  backups: { latest: AdminBackup | null; count: number };
}
export interface AdminBackup {
  name: string;
  bytes: number;
  time: string;
}
export interface AdminNotification {
  id: string;
  level: 'INFO' | 'WARNING' | 'ERROR';
  message: string;
  audience: NotificationAudience;
  activeFrom: string | null;
  activeUntil: string | null;
  created: string;
  state: 'active' | 'scheduled' | 'ended';
}
/** Zielgruppe nach Tarif: alle, Gratis, Studio-Test, zahlende (Pro, Studio, Enterprise) */
export type NotificationAudience = 'all' | 'free' | 'trial' | 'paid';
export interface NotificationInput {
  level: 'INFO' | 'WARNING' | 'ERROR';
  message: string;
  audience?: NotificationAudience;
  activeFrom?: string | null;
  activeUntil?: string | null;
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

/** Verwaltung · Renderings (GET /admin/renders) */
export interface AdminRenderRow {
  id: string;
  createdAt: string;
  userId: string;
  email: string | null;
  projectId: string;
  project: string | null;
  size: string | null;
  costUsd: number;
  free: boolean;
  provider: string | null;
  model: string | null;
  elapsedMs: number | null;
  thumbnailUrl: string;
  imageUrl: string;
}
export interface AdminRenderGroup {
  key: string;
  n: number;
  cost: number;
}
export interface AdminRenders {
  days: number;
  summary: { count: number; costUsd: number; free: number; users: number; avgCostUsd: number };
  byDay: AdminRenderGroup[];
  bySize: AdminRenderGroup[];
  byProvider: AdminRenderGroup[];
  rows: AdminRenderRow[];
  total: number;
}
export type RenderParams = {
  days: number;
  q?: string;
  provider?: string;
  limit?: number;
  offset?: number;
};

/** Verwaltung · Serverfehler (GET /admin/errors) */
export interface AdminErrorGroup {
  message: string;
  method: string;
  path: string;
  n: number;
  first: string;
  last: string;
  users: number;
}
export interface AdminErrorRow {
  id: number;
  time: string;
  method: string;
  path: string;
  userId: string | null;
  email: string | null;
  message: string;
  stack: string | null;
  revision: string | null;
}
export interface AdminErrors {
  days: number;
  total: number;
  count24: number;
  groups: AdminErrorGroup[];
  rows: AdminErrorRow[];
}

/** Verwaltung · Anfragen (Demo buchen, Business-Tarif) */
export interface AdminContactRequest {
  id: string;
  kind: 'demo' | 'enterprise';
  userId: string | null;
  email: string;
  name: string | null;
  company: string | null;
  phone: string | null;
  message: string | null;
  preferred: string | null;
  status: 'new' | 'done';
  note: string | null;
  created: string;
  handled: string | null;
  handledBy: string | null;
  plan: string | null;
}
export interface AdminContactRequests {
  requests: AdminContactRequest[];
  open: number;
}

/** Verwaltung · System: Leistungsdaten der API, letzte Stunde (GET /admin/metrics) */
export interface AdminMetrics {
  since: string;
  windowMin: number;
  total: number;
  errors4xx: number;
  errors5xx: number;
  perMinute: number[];
  rows: { key: string; n: number; p50: number; p95: number; max: number; s4xx: number; s5xx: number; totalMs: number }[];
}

/** Verwaltung · Credits (GET /admin/credits) */
export interface AdminCreditRow {
  id: string;
  time: string;
  userId: string;
  email: string | null;
  amount: number;
  pool: string;
  reason: string;
  ref: string | null;
}
export interface AdminCredits {
  days: number;
  summary: { used: number; granted: number; users: number; denials: number; denialUsers: number };
  byDay: { day: string; used: number }[];
  byReason: { reason: string; used: number; granted: number; n: number }[];
  denials: { userId: string; email: string | null; plan: string | null; n: number; last: string; reasons: string[] }[];
  rows: AdminCreditRow[];
  total: number;
}
export type CreditParams = { days: number; q?: string; reason?: string; limit?: number; offset?: number };

/** Verwaltung · Schnellsuche (GET /admin/search) */
export interface AdminSearchResult {
  users: { id: string; email: string; name: string; plan: string; status: string }[];
  projects: { id: string; name: string; city: string | null; deleted: string | null; owner: string | null }[];
}

/** Verwaltung · Newsletter (GET /admin/newsletter) */
export interface AdminNewsletter {
  counts: { active: number; pending: number; unsubscribed: number };
  bySource: { source: string; n: number }[];
  neu30: number;
  ab30: number;
  rows: {
    id: string;
    email: string;
    userId: string | null;
    status: 'active' | 'pending' | 'unsubscribed';
    source: string;
    lang: string;
    consentAt: string | null;
    confirmedAt: string | null;
    unsubscribedAt: string | null;
    created: string;
    plan: string | null;
  }[];
  total: number;
}

export const adminApi = {
  status: () => http.get<{ admin: boolean }>('/admin/status'),
  overview: () => http.get<AdminOverview>('/admin/overview'),
  newsletter: (p: { status?: string; q?: string; limit?: number; offset?: number }) => http.get<AdminNewsletter>('/admin/newsletter', { query: p }),
  newsletterCsv: () => http.get<string>('/admin/newsletter.csv'),
  newsletterUnsubscribe: (id: string) => http.post<{ ok: boolean }>(`/admin/newsletter/${id}/unsubscribe`),
  search: (q: string) => http.get<AdminSearchResult>('/admin/search', { query: { q } }),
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
  audit: (limit = 100, offset = 0, filter: { action?: string; target?: string } = {}) =>
    http.get<{ rows: AdminAuditRow[] }>('/admin/audit', { query: { limit, offset, ...filter } }),
  /** CSV mit den Filtern der Liste (Text, wird im Browser als Datei gespeichert) */
  usersCsv: (p: ListParams) => http.get<string>('/admin/users.csv', { query: p }),
  auditCsv: (filter: { action?: string; target?: string } = {}) => http.get<string>('/admin/audit.csv', { query: filter }),
  setNote: async (id: string, note: string) => detail(await http.put<RawDetail>(`/admin/users/${id}/note`, { note })),
  resetMail: async (id: string) => detail(await http.post<RawDetail>(`/admin/users/${id}/reset-mail`)),
  revokeSession: async (id: string, sid: string) => detail(await http.post<RawDetail>(`/admin/users/${id}/sessions/${sid}/revoke`)),
  /** Auskunft nach Art. 15 DSGVO als JSON-Text */
  exportUser: (id: string) => http.get<unknown>(`/admin/users/${id}/export`),
  project: (id: string) => http.get<AdminProjectDetail>(`/admin/projects/${id}`),
  restoreProject: (projectId: string) => http.post<AdminProjectDetail>(`/admin/projects/${projectId}/restore`),
  revokeShare: (projectId: string, shareId: string) => http.post<AdminProjectDetail>(`/admin/projects/${projectId}/shares/${shareId}/revoke`),
  renders: (p: RenderParams) => http.get<AdminRenders>('/admin/renders', { query: p }),
  requests: (status?: 'new' | 'done') => http.get<AdminContactRequests>('/admin/requests', { query: { status } }),
  updateRequest: (id: string, patch: { status?: 'new' | 'done'; note?: string }) => http.patch<AdminContactRequests>(`/admin/requests/${id}`, patch),
  errors: (days: number) => http.get<AdminErrors>('/admin/errors', { query: { days } }),
  clearErrors: () => http.del<{ deleted: number }>('/admin/errors'),
  system: () => http.get<AdminSystem>('/admin/system'),
  metrics: () => http.get<AdminMetrics>('/admin/metrics'),
  mailTest: () => http.post<{ ok: boolean; configured: boolean; error?: string; to: string; from: string; host: string | null }>('/admin/mail-test'),
  credits: (p: CreditParams) => http.get<AdminCredits>('/admin/credits', { query: p }),
  backups: () => http.get<{ dir: string; backups: AdminBackup[] }>('/admin/backups'),
  backupNow: () => http.post<{ dir: string; backups: AdminBackup[] }>('/admin/backups'),
  notifications: () => http.get<{ notifications: AdminNotification[] }>('/admin/notifications'),
  createNotification: (n: NotificationInput) => http.post<{ notifications: AdminNotification[] }>('/admin/notifications', n),
  updateNotification: (id: string, n: Partial<NotificationInput>) => http.patch<{ notifications: AdminNotification[] }>(`/admin/notifications/${id}`, n),
  deleteNotification: (id: string) => http.del<{ notifications: AdminNotification[] }>(`/admin/notifications/${id}`),
  /** Muster aus Plänen (Dok. 131): Prüfliste der Büros, Freigabe als allgemeines Muster, Ablehnung, allgemeine Muster */
  patternQueue: () => http.get<{ patterns: PlanPatternT[] }>('/admin/unit-patterns/queue'),
  releasePattern: (office: string, id: string, label?: string) => http.post<{ pattern: PlanPatternT }>(`/admin/unit-patterns/queue/${encodeURIComponent(office)}/${encodeURIComponent(id)}/release`, label ? { label } : {}),
  rejectPattern: (office: string, id: string, note?: string) => http.post<{ ok: boolean }>(`/admin/unit-patterns/queue/${encodeURIComponent(office)}/${encodeURIComponent(id)}/reject`, note ? { note } : {}),
  /** Dok. 131 §7: „Zurück ans Büro“ mit Notiz (Pflicht) – das Büro überarbeitet und schlägt erneut vor */
  returnPattern: (office: string, id: string, note: string) => http.post<{ ok: boolean }>(`/admin/unit-patterns/queue/${encodeURIComponent(office)}/${encodeURIComponent(id)}/return`, { note }),
  mergePatterns: (items: { office: string; id: string }[], label?: string) => http.post<{ merged: boolean; pattern?: PlanPatternT; errors?: string[] }>('/admin/unit-patterns/merge', label ? { items, label } : { items }),
  patternImpact: (office: string, id: string) => http.post<{ started: boolean }>(`/admin/unit-patterns/impact/${encodeURIComponent(office)}/${encodeURIComponent(id)}`, {}),
  generalPatterns: () => http.get<{ patterns: PlanPatternT[] }>('/admin/unit-patterns/general'),
  setGeneralPattern: (id: string, status: 'active' | 'off') => http.patch<{ pattern: PlanPatternT }>(`/admin/unit-patterns/general/${encodeURIComponent(id)}`, { status }),
  deleteGeneralPattern: (id: string) => http.del<{ ok: boolean }>(`/admin/unit-patterns/general/${encodeURIComponent(id)}`)
};

/** Ist der angemeldete Nutzer Verwalter? Einmal je Anmeldung gefragt (Profilmenü, Einstellungen) */
let cached: { email: string; p: Promise<boolean> } | null = null;
export function isAdminUser(email: string | undefined | null): Promise<boolean> {
  if (!email) return Promise.resolve(false);
  if (cached?.email !== email) cached = { email, p: adminApi.status().then((s) => s.admin, () => false) };
  return cached.p;
}
