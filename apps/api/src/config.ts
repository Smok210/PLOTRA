import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
/** apps/api (works from src/ via tsx and from dist/ after tsc) */
export const API_ROOT = path.resolve(here, '..');

export type RenderSize = '1K' | '2K' | '4K';

export interface AppConfig {
  port: number;
  jwtSecret: string;
  accessTokenTtlSec: number;
  refreshTtlDays: number;
  refreshCookieName: string;
  cookieSecure: boolean;
  corsOrigins: string[];
  /** Website-Adressen, die sich zum Newsletter anmelden dürfen (CORS nur für /api/newsletter, NEWSLETTER_ORIGINS) */
  newsletterOrigins: string[];
  /** Origin of the web app – used for share-link URLs and WMS proxy URLs */
  publicBaseUrl: string;
  dbPath: string;
  filesDir: string;
  /** Feature flag `charge-on-save`: 1 credit per scenario save */
  chargeOnSave: boolean;
  /** Free-Tarif: Credits je Kalendermonat (UTC), Nutzerentscheidung 18.11.2026 – vorher 50 je Tag */
  freeMonthlyCredits: number;
  freeProjectLimit: number;
  saveCost: number;
  renderCost: number;
  chatCost: number;
  /** PLOTRA Agent with Claude: API key (env or .env.local in the repo root, never logged); empty → rule-based local assistant */
  anthropicApiKey: string | null;
  /** Claude model for the agent */
  agentModel: string;
  /** Modell für das Lesen von Bebauungsplänen (Dok. 75 Stufe 2) */
  bplanModel: string;
  /** kleines Modell: Ort aus der Projektbeschreibung lesen (Dok. 88 §14) */
  locateModel: string;
  /** Modell für „Stil aus Referenzfoto“ (Dok. 76 §16) */
  facadeModel: string;
  renderLimitPerHour: number;
  /**
   * Schutz der KI-Renderings im Gratis-Tarif (20.11.2026, Dok. 64): höchstens so viele Renders je Kalendermonat (UTC), nur 1K und
   * mit Wasserzeichen; je Netz (IP bzw. IPv6-/64) und Tag höchstens freeRendersPerNetPerDay Gratis-Renders über alle Konten.
   */
  freeMonthlyRenders: number;
  freeRendersPerNetPerDay: number;
  /** Tagesbudget (USD, UTC-Tag) für alle Gratis-Renders zusammen; erreicht → Gratis-Renders pausiert, Meldung an ADMIN_EMAILS. 0 = keine Gratis-Renders */
  freeRenderDailyBudgetUsd: number;
  /** Credits je Bildgröße (Gemini rechnet 1K/2K gleich ab, 4K teurer) */
  renderCosts: Record<RenderSize, number>;
  /** geschätzte Kosten je Bild beim Bilddienst (USD) – für das Tagesbudget */
  renderCostUsd: Record<RenderSize, number>;
  /** Cloudflare Turnstile bei der Registrierung: Site-Key (öffentlich) und Secret (nur Server); ohne Secret keine Prüfung */
  turnstileSiteKey: string | null;
  turnstileSecret: string | null;
  /** Frontend-Hostnamen, die siteverify melden darf (TURNSTILE_HOSTNAMES, sonst Host von PUBLIC_BASE_URL); in Produktion nie localhost */
  turnstileHostnames: string[];
  /** neue Konten je Netz (IP bzw. IPv6-/64) und 24 h */
  signupsPerNetPerDay: number;
  /** zusätzliche Wegwerf-Mail-Domains (kommagetrennt, ergänzt die eingebaute Liste) */
  extraDisposableDomains: string[];
  /** KI-Rendering über Google Gemini: Schlüssel (env oder .env.local, nie geloggt); leer → Funktion aus */
  geminiApiKey: string | null;
  /** Gemini-Bildmodell für Renderings */
  geminiImageModel: string;
  /** Sampling des Bildmodells (Vorform nutzt 1 / 0,95) */
  renderTemperature: number;
  renderTopP: number;
  /**
   * Treueprüfung (Kanten des Ergebnisses ↔ Linienzeichnung, 0–1): liegt der Wert darunter, wird für zahlende Konten einmal mit neuem
   * Seed neu gerendert und das bessere Bild behalten. 0 = nur messen. Standard 0,7 (Vergleich 20.11.: Gemini zoomte heran → 0,65, Qwen 0,81).
   */
  renderFidelityRetryBelow: number;
  /** Materialkarte gestalteter Gebäude als zweites Bild an Gemini geben (Dok. 76 §15); aus = nur Text */
  renderMaterialMask: boolean;
  /** Bildmodell für Umgebung + Gebäude in Ebenen und Nachbesserung per Maske (Dok. 115 Stufe B) */
  geminiLayerModel: string;
  /** Credits für das Nachbessern einer einzelnen Fläche (Dok. 115 §4.4) */
  renderFixCredits: number;
  /**
   * Wert eines Credits in USD für die Abrechnung nach echten API-Kosten (Nutzer 11.12.: nie draufzahlen). Vorgabe: günstigster Credit
   * (Pro 79 € / 1000 = 0,079 €), Euro vorsichtig 1 : 1 in Dollar gerechnet.
   */
  creditValueUsd: number;
  /** Aufschlag auf die API-Kosten (Zahlungsgebühren, Wechselkurs, Fehlversuche) */
  renderCostMargin: number;
  /** Stufe 2: Qwen-Image-Edit-2511 über fal.ai (FAL_KEY nur serverseitig; leer → Modell „Standard“ nicht wählbar) */
  falKey: string | null;
  qwenModel: string;
  qwenSteps: number;
  qwenGuidance: number;
  /** Credits je Größe für Qwen (günstiger als Gemini: ca. 0,03–0,09 $ je Bild) */
  renderCostsQwen: Record<'1K' | '2K', number>;
  /** Express „trust proxy“: 'loopback' (Standard, Proxy auf demselben Rechner) oder Zahl der Proxy-Stufen (Docker: 1) */
  trustProxy: string | number;
  /** Grundrisse: Rechenprozesse (0 = automatisch: Kerne − 1), Credits je Gebäude, Jobs je Nutzer und Stunde */
  floorplanWorkers: number;
  /** SQLite-Datei für Wohnungs-Ableitungen des Grundrissgenerators; '' = aus */
  floorplanUnitCache: string;
  floorplanCost: number;
  /** Sicherheitsbremse je Teiljob (ms); darunter abgebrochene Läufe werden nicht gecacht */
  floorplanSafetyMs: number;
  /**
   * Umweltdaten aus öffentlichen Karten (Lärm, Besonnung, Gefahren; Dok. 49) vor der Grundrissberechnung holen. Standard: an,
   * außer in Tests (NODE_ENV test) – Tests nutzen eingespielte Antworten, nie Live-Dienste.
   */
  environmentData: boolean;
  floorplanJobsPerHour: number;
  /** maximale Länge der Warteschlange (alle Nutzer) und offene Jobs je Nutzer */
  floorplanQueueMax: number;
  floorplanJobsPerUser: number;
  /** Rate-Limits: Anmeldung je IP und 15 min, Registrierung/Passwort je IP und Stunde, Compute/Chat je Nutzer und Minute */
  loginPer15Min: number;
  signupPerHour: number;
  /** Code-Eingaben (Bestätigung, Passwort-Reset) und E-Mail-Prüfungen je IP und 15 min */
  codePer15Min: number;
  computePerMinute: number;
  chatPerMinute: number;
  /** Delay before the asynchronous context computation finishes after project creation */
  contextDelayMs: number;
  seedPassword: string;
  seedOnStart: boolean;
  /** Codes (Bestätigung, Passwort) ins Log schreiben – nur ohne Mailversand (lokal); LOG_CODES überschreibt */
  logCodes: boolean;
  /** SMTP (IONOS: smtp.ionos.de, Port 465); ohne host/user/pass kein Versand */
  smtp: { host: string | null; port: number; user: string | null; pass: string | null; from: string; replyTo: string; contact: string };
  wmsUpstream: Record<string, string>;
  /** Mapbox token for the live satellite layer (MAPBOX_TOKEN or VITE_MAPBOX_TOKEN from .env.local in the repo root) */
  mapboxToken: string | null;
  /** Token, das an den Browser gehen darf (nur öffentliche pk.-Tokens); nie ein geheimes sk.-Token */
  mapboxPublicToken: string | null;
  /** Disable outbound requests to WMS providers (tests) */
  offlineLayers: boolean;
  /** TopoExport API key (TOPOEXPORT_API_KEY, .env.local in the repo root, never logged) – worldwide context trees; empty → not used */
  topoexportApiKey: string | null;
  /**
   * Zensus-Datenbank (ergebnisse.zensus2022.de, GENESIS REST 2020) für Gemeinde-/Kreiswerte im Markt-Block des Eignungsprofils:
   * Nutzername bzw. API-Token (ZENSUS_DB_USER) und Passwort (ZENSUS_DB_PASSWORD, bei Token leer). Nur Server-Umgebung oder .env.local,
   * nie geloggt; leer → Vergleich „Zugang zur Zensus-Datenbank nicht eingerichtet“.
   */
  zensusDbUser: string | null;
  zensusDbPassword: string | null;
  /**
   * Lernen aus Korrekturen (Dok. 52 §3): Admins = Nutzer mit einer dieser E-Mail-Adressen (ADMIN_EMAILS, kommagetrennt). Sie bekommen
   * die Meldungen zum stillen Nachjustieren per Mail und dürfen Präferenzversionen zurücknehmen.
   */
  adminEmails: string[];
  /** Entprellung der Auswertung nach einem protokollierten Signal (ms) */
  learningDebounceMs: number;
  /** Benchmark-Gate vor globalen Anpassungen (Probelauf des Generators an Referenzblöcken); LEARNING_GATE=off schaltet es ab */
  learningGate: boolean;
  /**
   * Eignung für die Projektübersicht im Hintergrund rechnen (Dok. 61 Stufe 2), wenn die Liste Eignungs-, ÖPNV- oder Lärmspalten zeigt
   * und die Kurzform fehlt oder veraltet ist. SUITABILITY_BACKGROUND=off schaltet ab; in Tests (VITEST) aus, außer ausdrücklich gesetzt.
   */
  suitabilityBackground: boolean;
  /** gleichzeitige Hintergrund-Läufe (1–2; die Läufe fragen öffentliche Dienste ab) */
  suitabilityBackgroundConcurrency: number;
}

/** Read a key from .env.local in the repo root (gitignored) without printing it. */
export function readEnvLocal(key: string): string | null {
  try {
    const file = path.resolve(API_ROOT, '..', '..', '.env.local');
    const line = fs.readFileSync(file, 'utf8').split(/\r?\n/).find((l) => l.startsWith(`${key}=`));
    return line ? line.slice(key.length + 1).trim().replace(/^["']|["']$/g, '') || null : null;
  } catch {
    return null;
  }
}

function hostOf(url: string): string {
  try {
    return new URL(url).hostname;
  } catch {
    return '';
  }
}

function flag(v: string | undefined, def: boolean): boolean {
  if (v === undefined || v === '') return def;
  return !['0', 'false', 'off', 'no'].includes(v.toLowerCase());
}

export function loadConfig(overrides: Partial<AppConfig> = {}): AppConfig {
  const env = process.env;
  const cfg: AppConfig = {
    port: Number(env.PORT ?? 8787),
    jwtSecret: env.JWT_SECRET ?? 'plotra-dev-secret-change-me',
    accessTokenTtlSec: 900,
    refreshTtlDays: Number(env.REFRESH_TTL_DAYS ?? 30),
    refreshCookieName: 'plotra_refresh',
    cookieSecure: flag(env.COOKIE_SECURE, env.NODE_ENV === 'production'),
    corsOrigins: (env.CORS_ORIGINS ?? 'http://localhost:5173').split(',').map((s) => s.trim()).filter(Boolean),
    newsletterOrigins: (env.NEWSLETTER_ORIGINS ?? 'https://plotra.ai,https://www.plotra.ai').split(',').map((s) => s.trim()).filter(Boolean),
    publicBaseUrl: env.PUBLIC_BASE_URL ?? 'http://localhost:5173',
    dbPath: env.DB_PATH ?? path.join(API_ROOT, 'data.sqlite'),
    filesDir: env.FILES_DIR ?? path.join(API_ROOT, 'data', 'files'),
    chargeOnSave: flag(env.FEATURE_CHARGE_ON_SAVE, true),
    // Free-Tarif: 50 Credits je Monat; lokal einstellbar (FREE_MONTHLY_CREDITS, älterer Name FREE_DAILY_CREDITS, in env oder .env.local)
    freeMonthlyCredits:
      Number(env.FREE_MONTHLY_CREDITS ?? readEnvLocal('FREE_MONTHLY_CREDITS') ?? env.FREE_DAILY_CREDITS ?? readEnvLocal('FREE_DAILY_CREDITS') ?? 50) || 50,
    freeProjectLimit: 1,
    saveCost: 1,
    renderCost: 3,
    chatCost: 1,
    anthropicApiKey: env.ANTHROPIC_API_KEY ?? readEnvLocal('ANTHROPIC_API_KEY'),
    agentModel: env.AGENT_MODEL ?? readEnvLocal('AGENT_MODEL') ?? 'claude-sonnet-5-5',
    bplanModel: env.BPLAN_MODEL ?? readEnvLocal('BPLAN_MODEL') ?? 'claude-opus-5-5',
    locateModel: env.LOCATE_MODEL ?? readEnvLocal('LOCATE_MODEL') ?? 'claude-haiku-5-5',
    facadeModel: env.FACADE_MODEL ?? readEnvLocal('FACADE_MODEL') ?? 'claude-opus-5-5',
    renderLimitPerHour: Number(env.RENDER_LIMIT_PER_HOUR ?? 20),
    freeMonthlyRenders: Number(env.FREE_MONTHLY_RENDERS ?? readEnvLocal('FREE_MONTHLY_RENDERS') ?? 3),
    freeRendersPerNetPerDay: Number(env.FREE_RENDERS_PER_NET_PER_DAY ?? 5),
    freeRenderDailyBudgetUsd: Number(env.FREE_RENDER_DAILY_BUDGET_USD ?? readEnvLocal('FREE_RENDER_DAILY_BUDGET_USD') ?? 20),
    renderCosts: { '1K': 3, '2K': 3, '4K': 6 },
    renderCostUsd: { '1K': 0.134, '2K': 0.134, '4K': 0.24 },
    turnstileSiteKey: env.TURNSTILE_SITE_KEY || readEnvLocal('TURNSTILE_SITE_KEY') || null,
    turnstileSecret: env.TURNSTILE_SECRET_KEY || readEnvLocal('TURNSTILE_SECRET_KEY') || null,
    turnstileHostnames: (env.TURNSTILE_HOSTNAMES ?? readEnvLocal('TURNSTILE_HOSTNAMES') ?? hostOf(env.PUBLIC_BASE_URL ?? 'http://localhost:5173'))
      .split(',')
      .map((s) => s.trim().toLowerCase())
      .filter(Boolean),
    signupsPerNetPerDay: Number(env.SIGNUPS_PER_NET_PER_DAY ?? 3),
    extraDisposableDomains: (env.DISPOSABLE_EMAIL_DOMAINS ?? '').split(',').map((s) => s.trim().toLowerCase()).filter(Boolean),
    geminiApiKey: env.GEMINI_API_KEY || readEnvLocal('GEMINI_API_KEY') || null,
    geminiImageModel: env.GEMINI_IMAGE_MODEL || readEnvLocal('GEMINI_IMAGE_MODEL') || 'gemini-3-pro-image-preview',
    renderTemperature: Number(env.RENDER_TEMPERATURE ?? 1),
    renderTopP: Number(env.RENDER_TOP_P ?? 0.95),
    renderFidelityRetryBelow: Number(env.RENDER_FIDELITY_RETRY_BELOW ?? 0.7),
    renderMaterialMask: (env.RENDER_MATERIAL_MASK ?? '1') !== '0',
    geminiLayerModel: env.GEMINI_LAYER_MODEL || readEnvLocal('GEMINI_LAYER_MODEL') || 'gemini-nano-banana-3',
    renderFixCredits: Number(env.RENDER_FIX_CREDITS ?? 2),
    creditValueUsd: Number(env.CREDIT_VALUE_USD ?? 0.079),
    renderCostMargin: Number(env.RENDER_COST_MARGIN ?? 1.3),
    falKey: env.FAL_KEY || readEnvLocal('FAL_KEY') || null,
    qwenModel: env.QWEN_MODEL || 'fal-ai/qwen-image-edit-2511',
    qwenSteps: Number(env.QWEN_STEPS ?? 28),
    qwenGuidance: Number(env.QWEN_GUIDANCE ?? 4.5),
    renderCostsQwen: { '1K': 1, '2K': 2 },
    trustProxy: env.TRUST_PROXY ? (/^\d+$/.test(env.TRUST_PROXY) ? Number(env.TRUST_PROXY) : env.TRUST_PROXY) : 'loopback',
    floorplanWorkers: Number(env.FLOORPLAN_WORKERS ?? 0),
    floorplanUnitCache: env.FLOORPLAN_UNIT_CACHE === 'off' ? '' : (env.FLOORPLAN_UNIT_CACHE ?? path.join(path.dirname(env.DB_PATH ?? path.join(API_ROOT, 'data.sqlite')), 'floorplan-units.sqlite')),
    floorplanCost: Number(env.FLOORPLAN_COST ?? 2),
    floorplanSafetyMs: Number(env.FLOORPLAN_SAFETY_MS ?? 60_000),
    environmentData: flag(env.ENVIRONMENT_DATA, env.NODE_ENV !== 'test'),
    floorplanJobsPerHour: Number(env.FLOORPLAN_JOBS_PER_HOUR ?? 20),
    floorplanQueueMax: Number(env.FLOORPLAN_QUEUE_MAX ?? 30),
    floorplanJobsPerUser: Number(env.FLOORPLAN_JOBS_PER_USER ?? 2),
    loginPer15Min: Number(env.RATE_LOGIN_PER_15MIN ?? 20),
    signupPerHour: Number(env.RATE_SIGNUP_PER_HOUR ?? 10),
    codePer15Min: Number(env.RATE_CODE_PER_15MIN ?? 30),
    computePerMinute: Number(env.RATE_COMPUTE_PER_MINUTE ?? 120),
    chatPerMinute: Number(env.RATE_CHAT_PER_MINUTE ?? 20),
    contextDelayMs: Number(env.CONTEXT_DELAY_MS ?? 500),
    seedPassword: env.SEED_PASSWORD ?? 'demo-password-123',
    seedOnStart: flag(env.SEED_ON_START, true),
    logCodes: env.LOG_CODES !== undefined ? flag(env.LOG_CODES, true) : !(env.SMTP_HOST && env.SMTP_USER && env.SMTP_PASS),
    smtp: {
      host: env.SMTP_HOST ?? null,
      port: Number(env.SMTP_PORT ?? 465),
      user: env.SMTP_USER ?? null,
      pass: env.SMTP_PASS ?? null,
      from: env.MAIL_FROM ?? 'Nicolai von PLOTRA <hello@plotra.ai>',
      replyTo: env.MAIL_REPLY_TO ?? 'hello@plotra.ai',
      contact: env.MAIL_CONTACT ?? 'hello@plotra.ai',
    },
    wmsUpstream: {
      'germany-protected-areas': 'https://geodienste.bfn.de',
      'germany-radon-bfs': 'https://www.imis.bfs.de',
    },
    mapboxToken: env.MAPBOX_TOKEN ?? env.VITE_MAPBOX_TOKEN ?? readEnvLocal('VITE_MAPBOX_TOKEN'),
    mapboxPublicToken: [env.VITE_MAPBOX_TOKEN, readEnvLocal('VITE_MAPBOX_TOKEN'), env.MAPBOX_TOKEN].find((t) => t?.startsWith('pk.')) ?? null,
    offlineLayers: flag(env.OFFLINE_LAYERS, false),
    topoexportApiKey: env.TOPOEXPORT_API_KEY ?? readEnvLocal('TOPOEXPORT_API_KEY'),
    zensusDbUser: env.ZENSUS_DB_USER || readEnvLocal('ZENSUS_DB_USER') || null,
    zensusDbPassword: env.ZENSUS_DB_PASSWORD || readEnvLocal('ZENSUS_DB_PASSWORD') || null,
    adminEmails: (env.ADMIN_EMAILS ?? '').split(',').map((s) => s.trim().toLowerCase()).filter(Boolean),
    learningDebounceMs: Number(env.LEARNING_DEBOUNCE_MS ?? 5000),
    learningGate: (env.LEARNING_GATE ?? 'on') !== 'off',
    suitabilityBackground: flag(env.SUITABILITY_BACKGROUND, !env.VITEST),
    suitabilityBackgroundConcurrency: Math.max(1, Math.min(2, Number(env.SUITABILITY_BACKGROUND_CONCURRENCY ?? 1) || 1)),
    ...overrides,
  };
  return cfg;
}
