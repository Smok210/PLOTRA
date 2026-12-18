// Typisierte Endpunkt-Funktionen (Pfade relativ zu /api).
import { http, TIMEOUT } from './http';
import { jobWithModelAreas } from '../workspace/planAreas';
import type { CameraPose } from '../scene/SceneView';
import type {
  AgentMode,
  BuildingFunction,
  BuildingObject,
  ComputeResult,
  Credits,
  Evaluation,
  GenerateOnParcelInputs,
  GlobalInputs,
  PlotraObject,
  Project,
  ProjectMember,
  Render,
  RenderView,
  ShareLink,
  User,
  UserSettings,
  ZoneObject
} from '../types';

type AnyObj = Record<string, any>;

/** Antwortschemata sind nicht überall festgelegt → defensiv entpacken. */
function unwrap<T>(v: any, ...keys: string[]): T {
  if (v && typeof v === 'object' && !Array.isArray(v)) for (const k of keys) if (k in v) return v[k] as T;
  return v as T;
}

export const authApi = {
  refresh: () => http.post<{ accessToken: string }>('/auth/refresh'),
  validateSession: async () => unwrap<User>(await http.get<AnyObj>('/auth/validate-session'), 'user'),
  validateEmail: (email: string) => http.post<AnyObj>('/auth/validate-email', { email }, { anonymous: true }),
  login: (email: string, password: string) => http.post<{ accessToken: string }>('/auth/login', { email, password }, { anonymous: true }),
  logout: () => http.del('/auth/logout'),
  signup: (body: AnyObj) => http.post<AnyObj>('/auth/signup', body, { anonymous: true }),
  /** öffentliche Einstellungen der Registrierung (Turnstile-Site-Key, null = keine Prüfung) */
  signupConfig: () => http.get<{ turnstileSiteKey: string | null }>('/auth/signup-config', { anonymous: true }),
  sendConfirmationMail: (email: string) => http.post('/auth/send-confirmation-mail', { email }, { anonymous: true }),
  confirmEmail: (email: string, code: string) => http.patch<AnyObj>('/auth/confirm-email', { email, code }, { anonymous: true }),
  sendResetCode: (email: string) => http.post('/auth/send-reset-password-code', { email }, { anonymous: true }),
  resetPassword: (email: string, code: string, password: string) =>
    http.patch('/auth/reset-password', { email, code, password }, { anonymous: true }),
  changePassword: (currentPassword: string, newPassword: string) => http.patch('/auth/change-password', { currentPassword, newPassword }),
  sessions: async () => unwrap<AnyObj[]>(await http.get<AnyObj>('/auth/sessions'), 'sessions') ?? [],
  endSession: (id: string) => http.del(`/auth/sessions/${id}`),
  endAllSessions: () => http.del('/auth/sessions'),
  sendReferral: (email: string) => http.post('/auth/send-referal-email', { email }),
  agreeTerms: () => http.post('/agreement/terms-of-use'),
  ssoAuthorizeUrl: (provider: 'google' | 'microsoft', purpose = 'login', returnUrl = location.origin + '/auth/sso-callback') =>
    `/api/sso/${provider}/authorize?purpose=${encodeURIComponent(purpose)}&return_url=${encodeURIComponent(returnUrl)}`,
  ssoDisconnect: (provider: string) => http.del('/sso/disconnect', { provider })
};

export const userApi = {
  credits: () => http.get<Credits>('/user/credits'),
  profile: () => http.get<User>('/user/profile'),
  updateProfile: (body: AnyObj) => http.patch<User>('/user/profile', body),
  /** E-Mail ändern, Schritt 1: Code an die neue Adresse (Antwort gleich, auch wenn die Adresse vergeben ist) */
  requestEmailChange: (newEmail: string, password: string) => http.post<{ success: boolean }>('/user/email', { newEmail, password }),
  /** E-Mail ändern, Schritt 2: Code bestätigen → aktualisiertes Profil */
  confirmEmailChange: (code: string) => http.patch<User>('/user/email', { code }),
  settings: () => http.get<UserSettings>('/user/settings'),
  updateSettings: (patch: Partial<UserSettings>) => http.patch<UserSettings>('/user/settings', patch),
  marketingConsent: () => http.get<AnyObj>('/user/marketing-consent'),
  updateMarketingConsent: (body: AnyObj) => http.patch('/user/marketing-consent', body),
  deleteAccount: () => http.post('/user/delete')
};

export const projectApi = {
  list: async () => unwrap<Project[]>(await http.get<AnyObj>('/project'), 'projects') ?? [],
  get: (id: string) => http.get<Project>(`/project/${id}`),
  create: (contextBounds: [number, number, number, number], extra: AnyObj = {}) =>
    http.post<AnyObj>('/project', { createProject: { contextBounds, ...extra } }, { timeout: TIMEOUT.long }),
  update: (projectId: string, updates: Partial<Project>) => http.patch<AnyObj>('/project', { projectId, updates }),
  remove: (id: string) => http.del(`/project/${id}`),
  context: (id: string) => http.get<AnyObj>(`/project/${id}/context`, { timeout: TIMEOUT.long }),
  updateContextBuildings: (id: string, body: { buildings: AnyObj[] }) => http.patch<AnyObj[]>(`/project/context-buildings/${id}`, body),
  updateContextTrees: (id: string, body: { trees: AnyObj[] }) => http.patch<AnyObj[]>(`/project/context-trees/${id}`, body),
  availableRoles: () => http.get<{ _id: string; name: string }[]>('/project/available-roles'),
  members: async (id: string) => unwrap<ProjectMember[]>(await http.get<AnyObj>(`/project/members/${id}`), 'members') ?? [],
  invite: (projectId: string, inviteeEmail: string, roleId: string) => http.post('/project/invite/send', { projectId, inviteeEmail, roleId }),
  /** Rolle eines Mitglieds bzw. einer offenen Einladung ändern (02.12.2026, API: PATCH /project/members/update-role) */
  updateMemberRole: (projectId: string, userId: string, roleId: string) => http.patch<ProjectMember[]>('/project/members/update-role', { projectId, userId, roleId }),
  /** Mitglied entfernen bzw. Einladung zurückziehen (PATCH /project/members/remove; Eigentümer nicht) */
  removeMember: (projectId: string, targetUserId: string) => http.patch<ProjectMember[]>('/project/members/remove', { projectId, targetUserId }),
  invitations: async () => unwrap<AnyObj[]>(await http.get<AnyObj>('/project/invite'), 'invitations') ?? [],
  acceptInvite: (projectId: string) => http.patch('/project/invite/accept', { projectId }),
  declineInvite: (projectId: string) => http.patch('/project/invite/decline', { projectId }),
  addFunction: (projectId: string, name: string, color: string) =>
    http.post<BuildingFunction[] | AnyObj>(`/project/building-functions/${projectId}`, { name, color }),
  updateFunction: (projectId: string, functionId: string, patch: { name?: string; color?: string }) =>
    http.patch<BuildingFunction[] | AnyObj>(`/project/building-functions/${projectId}`, { functionId, ...patch }),
  deleteFunction: (projectId: string, functionId: string) => http.del(`/project/building-functions/${projectId}`, { functionId }),
  /** amtliche Luftbilder (DOP) für das Projektgebiet: Kandidaten ohne Netzabruf */
  orthoServices: (id: string) => http.get<{ services: AnyObj[] }>(`/project/${id}/ortho`),
  /** Luftbild für das Projektgebiet (site) oder die Umgebung (surround), von der API geholt und abgelegt */
  /** amtliches Geländemodell (DGM1) für den Projektausschnitt: Float32-Raster unter /api/files; 404 ohne Quelle */
  terrainDgm: (id: string) =>
    http.get<{ url: string; width: number; height: number; bounds: number[]; min: number; max: number; resolutionM: number; source: AnyObj }>(`/project/${id}/terrain/dgm`, { timeout: TIMEOUT.long }),
  /** Brückendecks (OSM-Lage, Höhe aus DOM1/DGM1), absolute Höhen */
  terrainBridges: (id: string) => http.get<{ decks: AnyObj[]; source: AnyObj }>(`/project/${id}/terrain/bridges`, { timeout: TIMEOUT.long }),
  orthoImage: (id: string, scope: 'site' | 'surround') =>
    http.get<{ url: string; width: number; height: number; bounds: number[]; service: AnyObj }>(`/project/${id}/ortho/image?scope=${scope}`, { timeout: TIMEOUT.long }),
  /** Bäume aus dem Luftbild neu erkennen (Empfindlichkeit 0…1); Antwort: alle Kontextbäume */
  detectOrthoTrees: (id: string, sensitivity: number) =>
    http.post<{ trees: AnyObj[]; added: number; service: AnyObj | null }>(`/project/${id}/context-trees/ortho`, { sensitivity }, { timeout: TIMEOUT.long }),
  /** Isometrie der geplanten Gebäude für die Projektübersicht ablegen (JPEG-Data-URL, ersetzt die vorige) */
  saveIsoImage: (projectId: string, image: string) => http.put<{ isoImage: string }>(`/project/${projectId}/iso-image`, { image })
};

export const evaluationApi = {
  list: async (projectId: string) => unwrap<Evaluation[]>(await http.get<AnyObj>(`/evaluation/list/${projectId}`), 'evaluations') ?? [],
  get: (id: string) => http.get<Evaluation>(`/evaluation/${id}`, { timeout: TIMEOUT.long }),
  save: (
    id: string,
    body: { plotraObjects: PlotraObject[]; globalInputs: GlobalInputs; duplicate?: boolean; expectedChecksum?: string; statistics?: unknown }
  ) => http.patch<Evaluation>(`/evaluation/${id}`, body, { timeout: TIMEOUT.long }),
  rename: (evaluationId: string, name: string) => http.patch<Evaluation>('/evaluation', { evaluationId, updates: { name } }),
  /** alle Varianten eines Projekts mit Objekten (Vorschaubilder, Vergleich) */
  overview: (projectId: string) => http.get<Evaluation[]>(`/evaluation/overview/${projectId}`, { timeout: TIMEOUT.long }),
  /** neue Variante; mit fromEvaluationId übernimmt sie Grundstück und generative Zonen der Ausgangsvariante */
  create: (projectId: string, opts: { fromEvaluationId?: string } = {}) =>
    http.post<Evaluation>('/evaluation/new', { projectId, ...(opts.fromEvaluationId ? { fromEvaluationId: opts.fromEvaluationId } : {}) }),
  remove: (id: string) => http.del(`/evaluation/${id}`),
  removeMany: (projectId: string, evaluationIds: string[]) => http.del(`/evaluation/list/${projectId}`, { evaluationIds }),
  downloadExcel: (id: string) => http.get<Blob>(`/evaluation/download-excel/${id}`, { responseType: 'blob', timeout: TIMEOUT.long }),
  downloadPdf: (body: AnyObj) => http.post<Blob>('/evaluation/download-pdf', body, { responseType: 'blob', timeout: TIMEOUT.long }),
  download3dm: (projectId: string, body: AnyObj) =>
    http.post<Blob>(`/project/download-3dm/${projectId}`, body, { responseType: 'blob', timeout: TIMEOUT.long }),
  /** Generator-Ziele einer Zone (Arbeitsmodi Stufe 3) bzw. mehrerer Zonen (Migration aus dem Browser) */
  saveGeneratorTargets: (id: string, body: { zoneId: string; inputs: AnyObj | null; preset?: string } | { zones: Record<string, { inputs: AnyObj; preset?: string }> }) =>
    http.put<{ generatorTargets: unknown }>(`/evaluation/${id}/generator-targets`, body),
  favourite: (evaluationId: string) => http.post<AnyObj>('/favourite', { evaluationId }),
  unfavourite: (favouriteId: string) => http.del(`/favourite/${favouriteId}`)
};

export interface SetbackAreaJson {
  buildingId: string;
  polygon: { x: number; y: number }[];
  depth: number;
  height: number;
  ok: boolean;
  issues: ('plot' | 'overlap' | 'building')[];
  conflictArea: number;
  /** note only, no violation: 'street' = the area reaches past the middle of an adjoining street */
  notes?: ('street' | 'boundary')[];
  /** m² past the street middle */
  streetExcess?: number;
  /** Teile der Fläche jenseits der Straßenmitte */
  streetParts?: { x: number; y: number }[][];
}
export interface SetbackCheckJson {
  areas: SetbackAreaJson[];
  violations: number;
  conflictArea: number;
  /** walls with a note only (past the street middle) – not violations */
  notes?: number;
  streetExcessArea?: number;
  rules: { factor: number; minDepth: number };
  /** areas of context (neighbour) buildings reaching onto the plot */
  context?: SetbackAreaJson[];
  /** Linie der Straßenmitte vor den Straßenkanten (Linienstücke) */
  streetMiddles?: [{ x: number; y: number }, { x: number; y: number }][];
  /** Vorbauten, die nach Landesrecht außer Betracht blieben (Dok. 68 §5.5) */
  projections?: { buildingId: string; a: { x: number; y: number }; c: { x: number; y: number }; depth: number; law: string }[];
  /** angewandte Vorbauten-Regel; exact = eigenes Landesrecht, sonst MBO als Näherung */
  projectionRule?: { law: string; maxDepth: number; maxShare: number | null; maxEach: number | null; minBoundaryDist: number; exact: boolean };
}

/** existing neighbour building for setback checks / generation: footprint (local m), wall height H */
export interface ContextSolidJson {
  id: string;
  polygon: { x: number; y: number }[];
  height: number;
}

/** Lärmstufe einer Fassade (Regelwerk Umweltfaktoren des Generators) */
export type StreetNoise = 'quiet' | 'moderate' | 'loud' | 'very_loud';

/** Grundriss-Aufträge (Pro): Server rechnet, Browser zeichnet nur das Ergebnis */
export const floorPlanApi = {
  create: (body: {
    projectId: string;
    building: unknown;
    blockIndex?: number;
    state?: import('../workspace/siteDefaults').LegalState;
    mix?: Record<string, number>;
    effort?: 'fast' | 'normal';
    /**
     * Hauptwindrichtung (Herkunft, Grad ab Nord) für die Freisitzlage, Regel UMW-W1 – nur die Übersteuerung des Nutzers (null = ohne
     * Windregel); ohne Angabe bestimmt der Server sie aus den Windrosen der DWD-Stationen am Bezugspunkt
     */
    windFromDeg?: number | null;
    /** Lärmstufe der Straßenseite im geschlossenen Blockrand (Regeln UMW-L*); ohne Angabe laut */
    streetNoise?: StreetNoise;
    /** Balkone und Loggien zur Hälfte auf die Wohnfläche; ohne: ein Viertel */
    freisitzShare?: 0.5;
    /** Baukörper der übrigen Gebäude des Szenarios (Projekt-Koordinaten, Traufhöhe) für die Besonnung (UMW-B5) */
    scenarioPrisms?: { polygon: { x: number; y: number }[]; height: number }[];
    /** Projekteinstellungen der Engine für die Teilung nach Lärm (Regel UMW-L12) */
    userProjectDefaults?: unknown;
    /** Fassadenraster aus der Fassadengestaltung (Dok. 94 §7 Schritt 1) */
    facadeGrid?: { fieldMm: number; widthsMm: number[]; sides?: Partial<Record<'N' | 'E' | 'S' | 'W', { fieldMm: number; widthsMm: number[] } | null>> };
  }) =>
    http.post<import('../workspace/floorPlanDto').FpJob & { building?: unknown; alternativeBuilding?: unknown }>('/compute/floor-plans', body, { timeout: TIMEOUT.long }).then(jobWithModelAreas),
  // Raumflächen aus dem Bauteilmodell (Dok. 56 G3, planAreas.ts): Beschriftung, Wohnflächen und Kennzahlen folgen dem Modell
  get: (jobId: string) => http.get<import('../workspace/floorPlanDto').FpJob & { building?: unknown }>(`/compute/floor-plans/${jobId}`).then(jobWithModelAreas),
  cancel: (jobId: string) => http.del<import('../workspace/floorPlanDto').FpJob>(`/compute/floor-plans/${jobId}`).then(jobWithModelAreas),
  /** zuletzt berechnete Grundrisse der Variante (Nutzer 10.12.2026: beim Neuladen behalten) */
  saved: async (projectId: string, scenarioId: string) => {
    const r = await http.get<{ results: { buildingId: string; signature: string; choice: Record<string, number>; job: import('../workspace/floorPlanDto').FpJob }[] }>('/compute/floor-plans/saved', { query: { projectId, scenarioId } });
    return (r.results ?? []).map((x) => ({ ...x, job: jobWithModelAreas(x.job) }));
  },
  /** fertigen Auftrag (jobId + signature) bzw. nur die gewählten Varianten ablegen */
  keep: (body: { projectId: string; scenarioId: string; buildingId: string; jobId?: string; signature?: string; choice: Record<number, number> }) =>
    http.put<{ ok: true }>('/compute/floor-plans/saved', body),
  /** Grundrissbibliothek: Musterverzeichnis des Generators (nur Lesen) */
  library: () => http.get<import('../workspace/patternLibrary').PatternCatalog>('/floor-plan-library')
};

/** Erschließungsvarianten des Büros (vom Assistenten entworfen): Liste mit den freigegebenen Kennungen, Freigabe/Ausschalten, Löschen */
export const accessVariantApi = {
  list: () => http.get<{ variants: import('../workspace/accessVariants').AccessVariant[]; active: string[] }>('/access-variants'),
  setStatus: (id: string, status: 'draft' | 'active' | 'off') => http.patch<import('../workspace/accessVariants').AccessVariant>(`/access-variants/${encodeURIComponent(id)}`, { status }),
  remove: (id: string) => http.del(`/access-variants/${encodeURIComponent(id)}`)
};

type PlanPatternT = import('../workspace/patternLibrary').PlanPattern;
type PlanPatternCheckT = import('../workspace/patternLibrary').PlanPatternCheck;
/** Anfrage „Als Muster speichern“: Wohnung der bearbeiteten Fassung, Ausgangsfassung für die Änderungsliste */
export interface PatternFromPlanBody {
  plan: { after: unknown; before?: unknown; unitIndex: number; label_de?: string; tolerance?: 'eng' | 'normal' | 'weit'; state?: string };
  onlyOffice?: boolean;
  projectId?: string | null;
  general?: boolean;
  dryRun?: boolean;
}
/** Eigene Wohnungsmuster des Büros (Assistent, Muster aus Plänen) und allgemeine Muster von PLOTRA */
export const unitPatternApi = {
  list: () => http.get<{ patterns: (import('../workspace/patternLibrary').OfficePattern & Partial<PlanPatternT>)[]; general?: PlanPatternT[] }>('/unit-patterns'),
  /** prüfen (dryRun) bzw. speichern; 422 mit `errors` und `check` im Fehlerkörper */
  fromPlan: (body: PatternFromPlanBody) => http.post<{ saved: boolean; errors: string[]; check: PlanPatternCheckT; pattern: PlanPatternT | { id: string; label_de: string; unitTypes: string[] } }>('/unit-patterns/from-plan', body),
  propose: (id: string, propose: boolean) => http.patch<PlanPatternT>(`/unit-patterns/${encodeURIComponent(id)}`, { propose }),
  /** mit anderer Feldtoleranz neu erzeugen: neues Muster des Büros; 422 mit `errors`, wenn der Nachbau nicht gelingt */
  retolerance: (id: string, tolerance: 'eng' | 'normal' | 'weit') => http.post<{ saved: true; pattern: import('../workspace/patternLibrary').OfficePattern & Partial<PlanPatternT>; previous: string }>(`/unit-patterns/${encodeURIComponent(id)}/tolerance`, { tolerance }),
  optOut: (id: string, off: boolean) => http.post<{ id: string; optedOut: boolean }>(`/unit-patterns/general/${encodeURIComponent(id)}/opt-out`, { off }),
  setStatus: (id: string, status: 'draft' | 'active' | 'off') => http.patch<import('../workspace/patternLibrary').OfficePattern>(`/unit-patterns/${encodeURIComponent(id)}`, { status }),
  remove: (id: string) => http.del(`/unit-patterns/${encodeURIComponent(id)}`)
};

type PlanEdit = import('../workspace/planEditTypes').PlanEdit;
type PlanOp = import('../workspace/planEditTypes').PlanOp;

/** Ort einer Bearbeitung: Abschnitt eines Gebäudes einer Variante (Szenario) eines Projekts */
export interface PlanEditKey {
  projectId: string;
  scenarioId: string;
  buildingId: string;
  blockIndex: number;
}

const planEditPath = (k: PlanEditKey) => `/projects/${k.projectId}/plan-edits/${k.scenarioId}/${encodeURIComponent(k.buildingId)}/${k.blockIndex}`;

/** Bearbeitungen einer Variante (ohne Ausgangsfassungen); ohne `scenarioId` alle des Projekts */
export const listPlanEdits = async (projectId: string, scenarioId?: string) =>
  (await http.get<{ edits: PlanEdit[] }>(`/projects/${projectId}/plan-edits`, { query: { scenarioId } })).edits ?? [];

/** Bearbeitung eines Abschnitts mit eingefrorener Ausgangsfassung (`base` = die Variante); ApiError 404, wenn es keine gibt */
export const getPlanEdit = <B = unknown>(key: PlanEditKey) => http.get<{ edit: PlanEdit; base: B }>(planEditPath(key));

/**
 * Bearbeitung speichern. Erstes Speichern: `base` (die vollständige Variante) ist Pflicht und wird eingefroren. Danach darf sie
 * fehlen. ApiError 409 (body.edit = gespeicherter Stand oder null, body.reason = 'REVISION' | 'VARIANT' | 'BASE'), wenn inzwischen
 * jemand anderes gespeichert hat (`ifRevision`), die Variante eine andere ist oder die mitgesendete Ausgangsfassung abweicht.
 */
export const savePlanEdit = async (
  key: PlanEditKey,
  body: { variantKey: string; generatorVersion?: string | null; base?: unknown; ops: PlanOp[]; ifRevision?: number; learningContext?: Record<string, unknown> }
) => (await http.put<{ edit: PlanEdit }>(planEditPath(key), body, { timeout: TIMEOUT.long })).edit;

/**
 * Bearbeitete Variante auf dem Server prüfen (Dok. 52 E3; Leserecht genügt, nichts wird gespeichert): Befunde der Hausregeln und des
 * Landesrechts (`state` wie bei der Grundrissberechnung), Vergleich mit der gespeicherten Ausgangsfassung, neu berechnete Kennzahlen.
 */
export const checkPlanEdit = <R = unknown>(key: PlanEditKey, body: { variant: { units: unknown; model: unknown }; ops?: unknown[]; state: string; clearanceMode?: 'BF' | 'R' }) =>
  http.post<R>(`${planEditPath(key)}/check`, body, { timeout: TIMEOUT.long });

/** Bearbeitung verwerfen (zurück auf den berechneten Plan) */
export const deletePlanEdit = (key: PlanEditKey) => http.del<void>(planEditPath(key));

/** Umweltdaten je Gebäude (Dok. 49): Lärm und Besonnung je Fassade, Gefahren, Quellen; Pro, ohne Credits */
export const environmentApi = {
  get: (body: { projectId: string; building: unknown }) =>
    http.post<import('../workspace/environment').EnvironmentResponse>('/compute/environment', body, { timeout: TIMEOUT.long }),
  /** Hauptwindrichtung am Bezugspunkt des Projekts mit Herkunft (reine Auskunft: ändert weder Umweltdaten noch Teilung) */
  wind: (projectId: string) => http.get<{ wind: import('../workspace/siteWind').SiteWind }>(`/environment/wind/${projectId}`),
  /** WorldCover-Klassen und blau-grüne OSM-Flächen der Projektgrenzen (Oberflächenwärme, Blau-grünes Gerüst) */
  landcover: (projectId: string) => http.get<import('../scene/terrainAnalysis').LandcoverResponse>(`/environment/landcover/${projectId}`, { timeout: TIMEOUT.long }),
  /** PV-Ertrag (kWh/kWp) je Neigung/Ausrichtung am Bezugspunkt aus PVGIS (Dok. 129 S2) */
  solarYield: (projectId: string, orientations: { tilt: number; azimuth: number }[]) =>
    http.post<import('../workspace/solarYield').SolarYieldResponse>(`/environment/solar-yield/${projectId}`, { orientations }, { timeout: TIMEOUT.long })
};

export const computeApi = {
  /** Abstandsflächen check (SächsBO § 6) */
  setbackCheck: (plotraObjects: PlotraObject[], rules?: { factor?: number; minDepth?: number; depthByGK?: { GK3: number; GK4: number; GK5: number }; overlapSameBuilding?: boolean; projections?: boolean; land?: string | null }, signal?: AbortSignal, context?: ContextSolidJson[]) =>
    http.post<SetbackCheckJson>('/compute/setback-check', { plotraObjects, ...(rules ? { rules } : {}), ...(context?.length ? { context } : {}) }, { signal }),
  optimizeUnitMix: (body: { projectId: string; buildings: unknown[]; targetUnitDistribution?: unknown; userProjectDefaults?: unknown; fixedCounts?: Record<string, number> }) =>
    http.post<ComputeResult & { complianceBefore: number; complianceAfter: number; changedBlocks: number }>('/compute/optimize-unit-mix', body, { timeout: TIMEOUT.long }),
  generateOnParcel: (
    evaluationId: string,
    body: {
      generativeZone: ZoneObject;
      inputs: GenerateOnParcelInputs;
      plotraObjects: PlotraObject[];
      globalInputs: GlobalInputs;
      contextBuildings?: ContextSolidJson[];
      /** new seed per click → new variant among the near-best layouts */
      variantSeed?: number;
      variation?: number;
      /** Tiefgarage als eigener Schritt: Gebäude sofort, Garagenaufträge im Ergebnis (planGarage) */
      deferGarage?: boolean;
    },
    signal?: AbortSignal
  ) => http.post<ComputeResult>(`/compute/generate-on-parcel/${evaluationId}`, body, { timeout: TIMEOUT.long, signal }),
  /** Tiefgarage nach dem Generieren (Aufträge aus generateOnParcel mit deferGarage, dazu die Objekte der Zone) */
  planGarage: (evaluationId: string, body: { garageJobs: unknown[]; plotraObjects: PlotraObject[] }, signal?: AbortSignal) =>
    http.post<ComputeResult>(`/compute/plan-garage/${evaluationId}`, body, { timeout: TIMEOUT.long, signal }),
  regenerateBuilding: (body: {
    projectId: string;
    building: BuildingObject;
    blockPlanGenerationParamsList: { buildingId: string; blockIndex: number; isStartGable: boolean; isEndGable: boolean }[];
    userProjectDefaults: GlobalInputs;
    options: AnyObj;
    /** Regel UMW-L12: Lärmwerte des Umweltdienstes je Block für die Teilung (environment.ts noiseEnvironmentOf) */
    environment?: { blocks: { blockIndex: number; sideNoise: AnyObj }[] };
  }) => http.post<ComputeResult>('/compute/regenerate-building', body, { timeout: TIMEOUT.long }),
  streetNetwork: (body: AnyObj) => http.post<AnyObj>('/compute/street-network', body, { timeout: TIMEOUT.long }),
  /** one section → free-standing rectangular building (point house with inner core when square-ish) */
  sectionToTower: (body: { projectId: string; building: BuildingObject; sectionIndex: number; rect?: { x: number; y: number }[]; extend?: number }) =>
    http.post<ComputeResult>('/compute/section-to-tower', body, { timeout: TIMEOUT.long })
};

export const shareApi = {
  create: (projectId: string, expiresInDays: number | null, evaluationId?: string) =>
    http.post<ShareLink>('/share-link', { projectId, expiresInDays, evaluationId }),
  list: async () => unwrap<ShareLink[]>(await http.get<AnyObj>('/share-link'), 'shareLinks') ?? [],
  revoke: (id: string) => http.del(`/share-link/${id}`),
  sharedProject: (token: string) => http.get<AnyObj>('/shared/project', { query: { token }, anonymous: true }),
  sharedEvaluation: (evaluationId: string, token: string) =>
    http.get<Evaluation>(`/shared/project/evaluation/${evaluationId}`, { query: { token }, anonymous: true }),
  /** Grundriss-Bearbeitungen der Variante mit Ausgangsfassung, nur lesend */
  sharedPlanEdits: async (evaluationId: string, token: string) =>
    (await http.get<{ edits: { edit: PlanEdit; base: unknown }[] }>(`/shared/project/evaluation/${evaluationId}/plan-edits`, { query: { token }, anonymous: true })).edits ?? []
};

export interface RenderQuota {
  plan: string;
  sizes: { size: '1K' | '2K' | '4K'; credits: number; allowed: boolean }[];
  defaultSize: '1K' | '2K' | '4K';
  /** nur Gratis-Tarif: Renders dieses Monats und ob Gratis-Renders heute pausiert sind */
  free: { used: number; limit: number; paused: boolean } | null;
  watermark: boolean;
  /** Admin: sieht Prompt und Treuewert der Renderings */
  admin?: boolean;
  /** Modelle (Dok. 64 Stufe 2): Gemini „Premium“, Qwen „Standard“ (nur zahlende Tarife, wenn eingerichtet) */
  providers?: { id: 'gemini' | 'qwen'; available: boolean; sizes: { size: '1K' | '2K' | '4K'; credits: number }[] }[];
  /** Ebenen (Dok. 115 Stufe B) verfügbar: zahlende Konten mit Gemini */
  layers?: boolean;
  /** Credits für das Nachbessern einer Fläche */
  fixCredits?: number;
  /** Dok. 117: geschätzte Credits je Bild von Nano Banana 3 (abgerechnet wird nach echten API-Kosten) */
  callCredits?: number;
  /** Dok. 117 §5.8: geschätzte Credits fürs Hochskalieren */
  upscaleCredits?: Partial<Record<'4K' | '8K', number>>;
}

/** gespeicherter Stil der Fassadengestaltung (Dok. 76 §16); `mine`: darf gelöscht und überschrieben werden */
export interface FacadeStyleEntry { id: string; scope: 'user' | 'project' | 'office'; name: string; design: AnyObj; updatedAt: string; mine: boolean }
export interface FacadeStyleLibrary { own: FacadeStyleEntry[]; project: FacadeStyleEntry[]; office: FacadeStyleEntry[]; officeName: string | null }
export const facadeStyleApi = {
  list: (projectId?: string) => http.get<FacadeStyleLibrary>('/facade-styles', projectId ? { query: { projectId } } : undefined),
  save: (body: { name: string; scope: FacadeStyleEntry['scope']; projectId?: string; design: AnyObj }) => http.post<FacadeStyleEntry>('/facade-styles', body),
  remove: (id: string) => http.del(`/facade-styles/${id}`),
  /** Stil aus Referenzfoto: Vorschlag einer Gestaltung (Claude), nichts wird gespeichert */
  fromPhoto: (image: string) => http.post<{ design: AnyObj; summary: string }>('/facade-styles/from-photo', { image }, { timeout: TIMEOUT.long * 2 })
};

export const renderApi = {
  quota: () => http.get<RenderQuota>('/render/quota'),
  /** Admin: Prompt zu den Einstellungen, ohne Modellaufruf (Test-Capture) */
  preview: (body: AnyObj) => http.post<{ prompt: string; model: string; materialMap?: string; materialMapText?: string }>('/render/preview', body),
  /** Admin: dasselbe Eingabebild mit dem anderen Modell rechnen */
  compare: (renderId: string, body: AnyObj = {}) => http.post<Render>(`/render/${renderId}/compare`, body, { timeout: TIMEOUT.render }),
  create: (body: AnyObj) => http.post<Render>('/render/image', body, { timeout: TIMEOUT.render }),
  /** Fläche an einer Bildstelle (x, y in 0…1) – Gebäudenummer, Bauteil, Material (Dok. 115 §4.4) */
  part: (renderId: string, p: { x: number; y: number }) =>
    http.post<{ part: { building: number | null; part: string; material: string } | null }>(`/render/${renderId}/part`, p),
  /** nur diese Fläche mit neuem Material neu rechnen → neues Rendering */
  fix: (renderId: string, body: { x: number; y: number; material: string }) => http.post<Render>(`/render/${renderId}/fix`, body, { timeout: TIMEOUT.render }),
  /** Bäume freistellen (Dok. 115 Stufe C) → Rendering mit Baumebenen */
  trees: (renderId: string) => http.post<Render>(`/render/${renderId}/trees`, {}, { timeout: TIMEOUT.render }),
  /** Bäume neu anordnen (Fuß x/y, Maßstab), optional angleichen → neues Rendering */
  arrange: (renderId: string, body: { moves: { key: number; x: number; y: number; scale: number; remove?: boolean }[]; blend?: boolean }) =>
    http.post<Render>(`/render/${renderId}/arrange`, body, { timeout: TIMEOUT.render }),
  /** neuen Baum pflanzen (Dok. 117 E4): Fuß im Bild, Bildhöhe, Weltfuß und Höhe in m → Rendering mit neuer, noch nicht eingefügter Ebene */
  plant: (renderId: string, items: { x: number; y: number; heightFrac: number; world?: { x: number; y: number; z: number }; height?: number; object: string }[]) =>
    http.post<Render>(`/render/${renderId}/plant`, { items }, { timeout: TIMEOUT.render }),
  /** Dok. 117 E5: Personen (und Autos) an Gehwegpunkten setzen */
  populate: (renderId: string, body: { count: number; cars?: number }) => http.post<Render>(`/render/${renderId}/populate`, body, { timeout: TIMEOUT.render }),
  /** Dok. 117 E6: Bild ohne Baumkarte in Ebenen zerlegen; eigenes Foto hochladen */
  decompose: (renderId: string) => http.post<Render>(`/render/${renderId}/decompose`, {}, { timeout: TIMEOUT.render }),
  upload: (evaluationId: string, image: string) => http.post<Render>('/render/upload', { evaluationId, image }, { timeout: TIMEOUT.long }),
  /** Dok. 117 E7: anderer Stil, Tag bis Nacht, Ebenen-Export */
  restyle: (renderId: string, style: string) => http.post<Render>(`/render/${renderId}/restyle`, { style }, { timeout: TIMEOUT.render }),
  relight: (renderId: string, lights: string[], batch = false) =>
    http.post<{ renders: Render[]; source?: Render }>(`/render/${renderId}/relight`, { lights, ...(batch ? { batch } : {}) }, { timeout: TIMEOUT.render }),
  layersPsd: (renderId: string) => http.get<Blob>(`/render/${renderId}/layers.psd`, { responseType: 'blob', timeout: TIMEOUT.long }),
  upscale: (renderId: string, size: '4K' | '8K') => http.post<Render>(`/render/${renderId}/upscale`, { size }, { timeout: TIMEOUT.render }),
  layersZip: (renderId: string) => http.get<Blob>(`/render/${renderId}/layers.zip`, { responseType: 'blob', timeout: TIMEOUT.long }),
  /** Dok. 117 E8: Bauablauf Geschoss für Geschoss (mit `ai` Rohbau gemalt) und Schnitt */
  sequence: (renderId: string, ai: boolean, batch = false) => http.post<Render>(`/render/${renderId}/sequence`, { ai, ...(batch ? { batch } : {}) }, { timeout: TIMEOUT.render }),
  cutaway: (renderId: string) => http.post<Render>(`/render/${renderId}/cutaway`, {}, { timeout: TIMEOUT.render }),
  list: async (evaluationId: string) => unwrap<Render[]>(await http.get<AnyObj>(`/render/evaluation/${evaluationId}`), 'renders') ?? [],
  /** gespeicherte Ansichten des Projekts (Kamera + Bildformat) */
  views: async (projectId: string) => (await http.get<{ views: RenderView[] }>(`/render/views/${projectId}`)).views,
  saveView: (projectId: string, name: string, pose: CameraPose) => http.post<RenderView>(`/render/views/${projectId}`, { name, pose }),
  removeView: (projectId: string, viewId: string) => http.del(`/render/views/${projectId}/${viewId}`),
  remove: (evaluationId: string, renderId: string) => http.del(`/render/evaluation/${evaluationId}`, undefined, { query: { renderId } })
};

export const chatApi = {
  /** Ort aus der Projektbeschreibung (Dok. 88 §14) */
  locate: (text: string) => http.post<{ query: string | null; parcel: string | null; district: string | null; source: string }>('/chat/locate', { text }),
  history: (projectId: string) => http.get<AnyObj>(`/chat/project/${projectId}`),
  clear: (projectId: string) => http.del(`/chat/project/${projectId}`),
  deny: (projectId: string, approvalId: string) => http.post(`/chat/project/${projectId}/deny`, { approvalId }),
  feedback: (projectId: string, body: AnyObj) => http.patch(`/chat/project/${projectId}/feedback`, body),
  messagesPath: (projectId: string) => `/chat/project/${projectId}/messages`,
  approvePath: (projectId: string) => `/chat/project/${projectId}/approve`,
  // Chat-gesteuerte Generierung (Dok. 88): Verlauf der Iterationen, Stand wiederherstellen
  iterations: (projectId: string) => http.get<AnyObj>(`/chat/project/${projectId}/iterations`),
  restoreIteration: (projectId: string, iterationId: string, which: 'before' | 'after') =>
    http.post<AnyObj>(`/chat/project/${projectId}/iterations/${iterationId}/restore`, { which })
};

export type { AgentMode };

export const billingApi = {
  plans: () => http.get<AnyObj>('/billing/plans'),
  subscriptions: () => http.get<AnyObj>('/billing/stripe-subscriptions'),
  upcomingInvoice: () => http.get<AnyObj>('/billing/upcoming-invoice'),
  paymentMethods: () => http.get<AnyObj>('/billing/payment-methods'),
  paymentHistory: () => http.get<AnyObj>('/billing/payment-history'),
  checkout: (body: AnyObj) => http.post<AnyObj>('/billing/checkout', body),
  portal: () => http.get<AnyObj>('/billing/portal'),
  account: () => http.get<AnyObj>('/billing-account'),
  fetchOrCreate: () => http.get<AnyObj>('/billing-account/fetch-or-create'),
  requestEnterprise: (body: AnyObj) => http.post('/billing/request-enterprise', body)
};

export const miscApi = {
  requestDemo: (body: { company?: string; phone?: string; message: string; preferred?: string }) => http.post<{ success: boolean; id: string }>('/contact/demo', body),
  notifications: () => http.get<AnyObj[]>('/notification'),
  contract: (kind: 'terms-of-use' | 'privacy-policy') => http.get<AnyObj | string>(`/contract/${kind}`, { anonymous: true }),
  landingDemo: () => http.get<AnyObj>('/public/landing-demo', { anonymous: true }),
  projectLayers: async (projectId: string) => unwrap<AnyObj[]>(await http.get<AnyObj>(`/project-layer/${projectId}`), 'layers') ?? [],
  layerCatalog: (longitude: number, latitude: number) => http.get<AnyObj[]>('/mapbox/layer', { query: { longitude, latitude } }),
  addLayer: (body: AnyObj) => http.post<AnyObj>('/project-layer', body, { timeout: TIMEOUT.long }),
  removeLayer: (id: string) => http.del(`/project-layer/${id}`),
  refreshLayer: (id: string, body: AnyObj) => http.post<AnyObj>(`/project-layer/${id}/refresh`, body, { timeout: TIMEOUT.long }),
  /** Legenden der Kartenebenen (nur Katalog-Ids; der Server holt sie aus den Diensten und speichert sie zwischen) */
  layerLegends: (layerIds: string[]) => http.get<AnyObj[]>('/mapbox/layer-legend', { query: { layerIds: layerIds.join(',') }, timeout: TIMEOUT.long }),
  layerPreviews: (projectId: string) => http.get<AnyObj[]>(`/project-layer/previews/${projectId}`, { timeout: TIMEOUT.long }),
  reorderLayers: (body: { projectId: string; orderedIds: string[] }) => http.post(`/project-layer/reorder`, body),
  /** Kartenbild einer Projektebene für einen größeren Ausschnitt (bbox EPSG:3857) – Standort-Plan, Ansicht „Schichten“ */
  layerArea: (id: string, bbox: number[]) => http.get<Blob>(`/project-layer/${id}/area?bbox=${bbox.map((v) => v.toFixed(1)).join(',')}`, { responseType: 'blob', timeout: TIMEOUT.long }),
  layerState: (id: string, body: { isVisible?: boolean; opacity?: number }) => http.post(`/project-layer/${id}/state`, body),
  upload: (file: File, projectId: string) => {
    const fd = new FormData();
    fd.append('file', file);
    fd.append('projectId', projectId);
    return http.post<AnyObj>('/file-upload/upload', fd, { timeout: TIMEOUT.long });
  },
  createReference: (body: AnyObj) => http.post<AnyObj>('/reference', body),
  updateReference: (id: string, body: AnyObj) => http.patch<AnyObj>(`/reference/${id}`, body),
  deleteReference: (id: string) => http.del(`/reference/${id}`),
  propertySearch: (q: string) => http.get<AnyObj[]>('/property-search', { query: { q } })
};
