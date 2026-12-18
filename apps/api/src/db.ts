import fs from 'node:fs';
import path from 'node:path';
import Database from 'better-sqlite3';

export type DB = Database.Database;

export const ROLE_IDS = {
  VIEWER: '6457939eafd31daa13551827',
  CONTRIBUTOR: '645793ffafd31daa13551828',
  ADMIN: '645ba0b7afd31daa13551840',
  OWNER: '645793000000000000000001',
} as const;

/**
 * SQLite schema.
 * - ObjectId → TEXT (24 hex), enums → TEXT + CHECK, jsonb → TEXT (JSON), timestamptz → TEXT (ISO-8601)
 * - embedded Mongo arrays (buildingFunctions, unitDistributionSettings, plotraObjects, statistics, config) stay JSON columns
 */
const SCHEMA = `
CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY,
  email TEXT NOT NULL UNIQUE CHECK (email = lower(email)),
  password_hash TEXT,
  first_name TEXT NOT NULL,
  last_name TEXT NOT NULL,
  country TEXT,
  phone TEXT,
  job_title TEXT,
  seniority_level TEXT,
  company TEXT,              -- JSON {name,size,type[]}
  use_case TEXT,             -- JSON
  utm_parameters TEXT,       -- JSON
  plan_type TEXT NOT NULL DEFAULT 'FREE' CHECK (plan_type IN ('FREE','TRIAL','PRO','STUDIO','ENTERPRISE')),
  license_status TEXT NOT NULL DEFAULT 'FREE' CHECK (license_status IN ('FREE','PRO','CHURNED')),
  status TEXT NOT NULL DEFAULT 'ACTIVE' CHECK (status IN ('ACTIVE','INACTIVE','BANNED')),
  onboarding_completed INTEGER NOT NULL DEFAULT 1,
  email_confirmed INTEGER NOT NULL DEFAULT 0,
  email_code TEXT,
  email_code_expires_at INTEGER,
  pending_email TEXT,                         -- neue Adresse bis zur Bestätigung per Code (POST/PATCH /user/email)
  reset_code TEXT,
  reset_code_expires_at INTEGER,
  code_attempts INTEGER NOT NULL DEFAULT 0,   -- Fehlversuche für den aktuellen Bestätigungs-/Reset-Code
  token_version INTEGER NOT NULL DEFAULT 1,   -- JWT claim ver
  user_version INTEGER NOT NULL DEFAULT 1,    -- JWT claim uver
  settings TEXT NOT NULL DEFAULT '{}',        -- JSON UserSettings
  marketing_consent TEXT NOT NULL DEFAULT '{}',
  credits_free INTEGER NOT NULL DEFAULT 50,
  credits_free_day TEXT,
  credits_license INTEGER NOT NULL DEFAULT 0,
  credits_license_max INTEGER NOT NULL DEFAULT 0,
  login_count INTEGER NOT NULL DEFAULT 0,
  signup_net TEXT,                            -- gehashtes Netz (IP bzw. IPv6-/64) der Registrierung, für das Konten-Limit je Netz
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS sessions (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  refresh_hash TEXT NOT NULL,
  user_agent TEXT,
  ip TEXT,
  created_at TEXT NOT NULL,
  last_used_at TEXT NOT NULL,
  expires_at INTEGER NOT NULL,
  revoked_at TEXT
);
CREATE INDEX IF NOT EXISTS sessions_user ON sessions(user_id);

CREATE TABLE IF NOT EXISTS agreements (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  contract_type TEXT NOT NULL CHECK (contract_type IN ('terms-of-use','privacy-policy')),
  version TEXT NOT NULL,
  accepted_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS roles (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL UNIQUE,
  permissions TEXT NOT NULL,                 -- JSON string[]
  assignable INTEGER NOT NULL DEFAULT 1
);

CREATE TABLE IF NOT EXISTS projects (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  city TEXT,
  district TEXT,
  description TEXT,
  default_building_width REAL,
  building_functions TEXT NOT NULL DEFAULT '[]',        -- JSON BuildingFunction[]
  unit_distribution_settings TEXT,                      -- JSON
  context_bounds TEXT NOT NULL,                         -- JSON [minLon,minLat,maxLon,maxLat]
  property TEXT,                                        -- JSON {id,designation,geometry}
  context_status TEXT NOT NULL DEFAULT 'PENDING' CHECK (context_status IN ('PENDING','READY','FAILED')),
  usage_mode TEXT NOT NULL DEFAULT 'NORMAL' CHECK (usage_mode IN ('NORMAL','DEFAULT','COPIED','LANDING_DEMO')),
  creator_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  thumbnail TEXT,
  zoomed_thumbnail TEXT,
  image_overlays TEXT NOT NULL DEFAULT '[]',
  context_buildings TEXT NOT NULL DEFAULT '[]',
  context_trees TEXT NOT NULL DEFAULT '[]',
  -- Arbeitsmodus (Dok. 61): development | design | urban; NULL = Modus des Erstellers
  mode TEXT CHECK (mode IS NULL OR mode IN ('development','design','urban','review')),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  deleted_at TEXT
);

CREATE TABLE IF NOT EXISTS project_members (
  project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  role_id TEXT NOT NULL REFERENCES roles(id),
  joined_at TEXT NOT NULL,
  PRIMARY KEY (project_id, user_id)
);

CREATE TABLE IF NOT EXISTS invitations (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  invitee_email TEXT NOT NULL,
  invitee_id TEXT REFERENCES users(id) ON DELETE CASCADE,
  inviter_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  role_id TEXT NOT NULL REFERENCES roles(id),
  status TEXT NOT NULL DEFAULT 'PENDING' CHECK (status IN ('PENDING','ACCEPTED','DECLINED','REVOKED')),
  created_at TEXT NOT NULL,
  responded_at TEXT
);
CREATE UNIQUE INDEX IF NOT EXISTS one_pending_invite ON invitations(project_id, invitee_email) WHERE status = 'PENDING';

CREATE TABLE IF NOT EXISTS evaluations (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  statistics TEXT NOT NULL DEFAULT '[]',     -- JSON Statistic[]
  statistics_raw TEXT,                       -- JSON (client object form, if sent)
  seed INTEGER NOT NULL DEFAULT 1,
  img_url TEXT,
  creator_id TEXT NOT NULL REFERENCES users(id),
  plotra_objects TEXT NOT NULL DEFAULT '[]', -- JSON PlotraObject[]
  reference_point TEXT NOT NULL,             -- JSON [lon,lat]
  config TEXT NOT NULL,                      -- JSON {blockPlanConfig, parkingConfig}
  checksum TEXT NOT NULL,
  version INTEGER NOT NULL DEFAULT 1,
  invalid INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS evaluations_project ON evaluations(project_id);

CREATE TABLE IF NOT EXISTS favourites (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  evaluation_id TEXT NOT NULL REFERENCES evaluations(id) ON DELETE CASCADE,
  created_at TEXT NOT NULL,
  UNIQUE (user_id, evaluation_id)
);

CREATE TABLE IF NOT EXISTS renders (
  id TEXT PRIMARY KEY,
  evaluation_id TEXT NOT NULL REFERENCES evaluations(id) ON DELETE CASCADE,
  project_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  image_path TEXT NOT NULL,
  thumbnail_path TEXT NOT NULL,
  params TEXT NOT NULL DEFAULT '{}',
  free INTEGER NOT NULL DEFAULT 0,            -- im Gratis-Tarif erzeugt (Monatsdeckel, Tagesbudget)
  output_size TEXT,                           -- 1K | 2K | 4K
  cost_usd REAL NOT NULL DEFAULT 0,           -- geschätzte Kosten beim Bilddienst
  net TEXT,                                   -- gehashtes Netz des Aufrufs (Gratis-Limit je Netz)
  created_at TEXT NOT NULL
);

-- gespeicherte Render-Ansichten je Projekt: Kamera + Bildformat (JSON)
CREATE TABLE IF NOT EXISTS render_views (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL,
  name TEXT NOT NULL,
  pose TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS render_views_project ON render_views(project_id);

CREATE TABLE IF NOT EXISTS share_links (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  evaluation_id TEXT REFERENCES evaluations(id) ON DELETE CASCADE,
  token TEXT NOT NULL UNIQUE,
  created_by TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  expires_at INTEGER,                         -- unix ms, NULL = never
  created_at TEXT NOT NULL,
  revoked_at TEXT
);

CREATE TABLE IF NOT EXISTS project_layers (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  layer_id TEXT NOT NULL,
  mode TEXT NOT NULL CHECK (mode IN ('static','live','staticWithFeatures')),
  bbox TEXT,
  width REAL,
  height REAL,
  is_visible INTEGER NOT NULL DEFAULT 1,
  opacity REAL NOT NULL DEFAULT 1,
  sort_order INTEGER NOT NULL DEFAULT 0,
  image_path TEXT,
  imported_at TEXT,
  created_by TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS chat_messages (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  role TEXT NOT NULL CHECK (role IN ('user','assistant')),
  parts TEXT NOT NULL DEFAULT '[]',
  context TEXT,
  feedback TEXT,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS chat_messages_project_user ON chat_messages(project_id, user_id);

CREATE TABLE IF NOT EXISTS chat_approvals (
  id TEXT PRIMARY KEY,                       -- UUID
  project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  message_id TEXT NOT NULL,
  tool TEXT NOT NULL,
  input TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','approved','denied')),
  created_at TEXT NOT NULL
);

-- PLOTRA Agent (Claude): API conversation per project and user, append-only (thinking blocks stay unchanged),
-- plus the tool calls waiting for approval
CREATE TABLE IF NOT EXISTS chat_transcripts (
  project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  messages TEXT NOT NULL DEFAULT '[]',
  pending TEXT,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (project_id, user_id)
);

-- Chat-gesteuerte Generierung (Dok. 88): jede vom Agenten gespeicherte Änderung als Iteration mit Stand davor/danach,
-- Kennzahlen und Skizze – Verlauf im Chat und Wiederherstellen
CREATE TABLE IF NOT EXISTS agent_iterations (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  evaluation_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  message_id TEXT,
  tool TEXT NOT NULL,
  title TEXT NOT NULL,
  before_objects TEXT NOT NULL,
  after_objects TEXT NOT NULL,
  figures TEXT NOT NULL,
  plan TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS agent_iterations_eval ON agent_iterations(project_id, evaluation_id, created_at);

-- Lernendes API-Gedächtnis (Dok. 88 Stufe 5): gesammelte Fehler gescheiterter Agenten-Skripte, je API-Version und Fehlerart
CREATE TABLE IF NOT EXISTS agent_script_errors (
  fingerprint TEXT PRIMARY KEY,
  api_version TEXT NOT NULL,
  pattern TEXT NOT NULL,
  message TEXT NOT NULL,
  sample_title TEXT NOT NULL DEFAULT '',
  sample_code TEXT NOT NULL DEFAULT '',
  count INTEGER NOT NULL DEFAULT 1,
  dry_runs INTEGER NOT NULL DEFAULT 0,
  first_at TEXT NOT NULL,
  last_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS notifications (
  id TEXT PRIMARY KEY,
  level TEXT NOT NULL CHECK (level IN ('ERROR','WARNING','INFO')),
  message TEXT NOT NULL,
  action TEXT,
  active_from TEXT,
  active_until TEXT,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS files (
  id TEXT PRIMARY KEY,
  project_id TEXT,
  user_id TEXT,
  original_name TEXT NOT NULL,
  mime_type TEXT,
  size INTEGER,
  rel_path TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS project_references (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  file_id TEXT NOT NULL,
  original_file_name TEXT NOT NULL,
  name TEXT NOT NULL,
  type TEXT NOT NULL CHECK (type IN ('image','pdf')),
  page_number INTEGER NOT NULL DEFAULT 1,
  coordinates TEXT,
  is_locked INTEGER NOT NULL DEFAULT 0,
  is_visible INTEGER NOT NULL DEFAULT 1,
  opacity REAL NOT NULL DEFAULT 1,
  stack_index INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS api_keys (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  prefix TEXT NOT NULL,
  key_hash TEXT NOT NULL,
  scopes TEXT NOT NULL,
  expires_at TEXT,
  last_used_at TEXT,
  created_at TEXT NOT NULL,
  revoked_at TEXT
);

CREATE TABLE IF NOT EXISTS credit_ledger (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  amount INTEGER NOT NULL,
  pool TEXT NOT NULL,
  reason TEXT NOT NULL,
  ref TEXT,
  created_at TEXT NOT NULL
);

-- Grundriss-Ergebnisse je Blockeingabe (Schlüssel = Hash aus Generatorstand und Eingabe), DTO in Plan-Metern
-- Standortanalyse je Projekt (Dok. 56 §4): Ergebnis als JSON, Revision des Verfahrens, Punkt der Abfrage
CREATE TABLE IF NOT EXISTS site_analysis (
  project_id TEXT PRIMARY KEY REFERENCES projects(id) ON DELETE CASCADE,
  revision INTEGER NOT NULL,
  point TEXT NOT NULL,
  data TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

-- Standort-Tool (Dok. 59): 2D-Analyseplan je Projekt und Grundstück (SiteMap als JSON; Varianten mit eigener Grundstücksgrenze
-- haben eigene Zeilen), Revision des Verfahrens; Änderungen des Nutzers (ausgeblendete/verschobene Achsen und Grünzüge,
-- Skizzen) je Projekt getrennt, damit sie Neuberechnungen überleben
CREATE TABLE IF NOT EXISTS site_map (
  project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  plot_hash TEXT NOT NULL,
  revision INTEGER NOT NULL,
  data TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  -- Stand der Grundlagen-Dateien (plan.sqlite/pois.sqlite), aus denen der Plan gerechnet wurde; nach dem Neuaufbau neu rechnen
  data_stamp TEXT,
  PRIMARY KEY (project_id, plot_hash)
);
-- version: steigt mit jedem Speichern; ältere Stände in site_map_edits_log (Basis für das Zusammenführen gleichzeitiger Änderungen)
CREATE TABLE IF NOT EXISTS site_map_edits (
  project_id TEXT PRIMARY KEY REFERENCES projects(id) ON DELETE CASCADE,
  data TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  version INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS site_map_edits_log (
  project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  version INTEGER NOT NULL,
  data TEXT NOT NULL,
  PRIMARY KEY (project_id, version)
);

-- Eignungsprofil (Dok. 60): Umweltdaten am Grundstück (Gefahren, Lärmkarte) je Projekt und Grundstück (Rechenspeicher), das am
-- Projekt gewählte Profil und die als geprüft markierten Ausschlussgründe bzw. fehlenden Prüfungen je Projekt und Variante
CREATE TABLE IF NOT EXISTS site_environment (
  project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  plot_hash TEXT NOT NULL,
  revision INTEGER NOT NULL,
  data TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (project_id, plot_hash)
);
-- Markt-Kennzahlen am Grundstück (Dok. 60 §4.6, Zensus-Gitterzellen; Punkt und Revision stehen in data), Rechenspeicher
CREATE TABLE IF NOT EXISTS site_market (
  project_id TEXT PRIMARY KEY REFERENCES projects(id) ON DELETE CASCADE,
  revision INTEGER NOT NULL,
  data TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
-- PV-Ertrag aus PVGIS je gerundetem Standort/Neigung/Ausrichtung (Dok. 129 S2), ein Jahr gültig
CREATE TABLE IF NOT EXISTS pvgis_cache (
  key TEXT PRIMARY KEY,
  data TEXT NOT NULL,
  fetched_at TEXT NOT NULL
);
-- Zensus-Datenbank (GENESIS): Wohnungskennzahlen je Tabelle, Ebene (municipality/district/germany) und Gebietsschlüssel, 30 Tage gültig
CREATE TABLE IF NOT EXISTS zensus_db_cache (
  table_code TEXT NOT NULL,
  level TEXT NOT NULL,
  region_key TEXT NOT NULL,
  data TEXT NOT NULL,
  fetched_at TEXT NOT NULL,
  PRIMARY KEY (table_code, level, region_key)
);
-- Besonnung des Baufelds (Dok. 60 Stufe 3) je Projekt und Kennung (Grundstück + Nachbargebäude + Verfahren), Rechenspeicher
CREATE TABLE IF NOT EXISTS site_sun (
  project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  key TEXT NOT NULL,
  data TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (project_id, key)
);
-- Bebauungsplan-Steckbrief (Dok. 75 §3): Festsetzungen je Baugebiet, vom Nutzer erfasst und bestätigt; ein Datensatz je Projekt
CREATE TABLE IF NOT EXISTS site_bplan (
  project_id TEXT PRIMARY KEY REFERENCES projects(id) ON DELETE CASCADE,
  data TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  updated_by TEXT
);
-- Leseergebnisse der Planunterlagen (Dok. 75 Stufe 2): je Inhalt der Dateien, Modell und Fassung des Auftrags; erspart
-- wiederholtes Lesen derselben Unterlagen (Kosten) und ist die Grundlage für das spätere Teilen bestätigter Werte
CREATE TABLE IF NOT EXISTS bplan_reads (
  key TEXT PRIMARY KEY,
  data TEXT NOT NULL,
  created_at TEXT NOT NULL
);
-- Von Nutzern bestätigte Festsetzungen je Plan (Dok. 75 Entscheidung 9.1): nur Werte, keine Dateien, keine Notizen, kein Nutzerbezug
-- in den Daten. plan_key = Dienst + Planbezeichnung am Grundstück (Standortanalyse).
CREATE TABLE IF NOT EXISTS bplan_shared (
  plan_key TEXT PRIMARY KEY,
  plan_label TEXT NOT NULL,
  data TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  updated_by TEXT
);
-- Stilbibliothek der Fassadengestaltung (Dok. 76 §16): gespeicherte Gestaltungen je Nutzer, je Projekt oder je Büro.
-- scope_key = Nutzer-ID, Projekt-ID bzw. Büro-Schlüssel (officeOf in lib/learning.ts); Name je Bereich eindeutig.
CREATE TABLE IF NOT EXISTS facade_styles (
  id TEXT PRIMARY KEY,
  scope TEXT NOT NULL,
  scope_key TEXT NOT NULL,
  name TEXT NOT NULL,
  design TEXT NOT NULL,
  created_by TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE (scope, scope_key, name)
);
CREATE TABLE IF NOT EXISTS suitability_settings (
  project_id TEXT PRIMARY KEY REFERENCES projects(id) ON DELETE CASCADE,
  profile TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  updated_by TEXT
);
-- scenario_key: Variante (evaluations.id) bzw. '' ohne Angabe; kind: 'found' (Befund) oder 'missing' (fehlende Daten)
CREATE TABLE IF NOT EXISTS suitability_marks (
  project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  scenario_key TEXT NOT NULL,
  criterion TEXT NOT NULL,
  kind TEXT NOT NULL,
  user_id TEXT,
  created_at TEXT NOT NULL,
  PRIMARY KEY (project_id, scenario_key, criterion)
);
-- Prüfliste Grundstück (Dok. 60 Stufe 2, Konzept §4.3) je Projekt und Variante; status 'open' | 'checked' | 'problem'. Die
-- Altlastenauskunft ist dieselbe Sache wie die fehlende Auskunft beim Kriterium „Altlasten“ (frühere Häkchen werden überführt)
CREATE TABLE IF NOT EXISTS suitability_checklist (
  project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  scenario_key TEXT NOT NULL,
  item TEXT NOT NULL,
  status TEXT NOT NULL,
  note TEXT,
  user_id TEXT,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (project_id, scenario_key, item)
);

-- Projektübersicht (Dok. 61 §5.1): Kennwerte aller Varianten eines Projekts als JSON (lib/projectFigures.ts), Rechenspeicher;
-- stamp = Stand der Eingaben (Varianten, Standortanalyse, Grundriss-Bearbeitungen) – weicht er ab, wird beim Abruf neu gerechnet
CREATE TABLE IF NOT EXISTS project_figures (
  project_id TEXT PRIMARY KEY REFERENCES projects(id) ON DELETE CASCADE,
  stamp TEXT NOT NULL,
  data TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
-- Eignung je Projekt und Variante in Kurzform für die Projektübersicht (Profil, Note bzw. gesperrt, offene Punkte, ÖPNV-Takt,
-- Lärm, Grünanteil); geschrieben, wenn die Eignung berechnet wird (GET/PUT /api/suitability), scenario_key wie suitability_marks
CREATE TABLE IF NOT EXISTS suitability_summary (
  project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  scenario_key TEXT NOT NULL,
  data TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (project_id, scenario_key)
);

CREATE TABLE IF NOT EXISTS floorplan_cache (
  key TEXT PRIMARY KEY,
  dto TEXT NOT NULL,
  created_at TEXT NOT NULL,
  last_used_at TEXT NOT NULL,
  hits INTEGER NOT NULL DEFAULT 0
);

-- Zuletzt berechnete Grundrisse je Variante und Gebäude (Nutzer 10.12.2026: „Grundrisse behalten beim Neuladen“): Sicht des fertigen
-- Auftrags (Pläne aller Abschnitte), Signatur der App (Gebäude + Einstellungen, veraltet bei Abweichung) und gewählte Variante je Abschnitt
CREATE TABLE IF NOT EXISTS floorplan_results (
  project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  scenario_id TEXT NOT NULL REFERENCES evaluations(id) ON DELETE CASCADE,
  building_id TEXT NOT NULL,
  signature TEXT NOT NULL,
  choice TEXT NOT NULL DEFAULT '{}',
  job TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  updated_by TEXT NOT NULL,
  PRIMARY KEY (project_id, scenario_id, building_id)
);

-- Bearbeitungen eines Grundrisses (Dok. 52, E0): je Abschnitt eines Gebäudes einer Variante die eingefrorene
-- Ausgangsfassung (base, kanonisches JSON) und die Operationen des Nutzers; verschwindet mit Variante oder Projekt
CREATE TABLE IF NOT EXISTS floorplan_edits (
  project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  scenario_id TEXT NOT NULL REFERENCES evaluations(id) ON DELETE CASCADE,
  building_id TEXT NOT NULL,
  block_index INTEGER NOT NULL CHECK (block_index >= 0),
  variant_key TEXT NOT NULL,
  generator_version TEXT,
  base TEXT NOT NULL,                        -- JSON der eingefrorenen Variante (kanonisch serialisiert)
  base_hash TEXT NOT NULL,                   -- SHA-256 (hex) von base
  ops TEXT NOT NULL DEFAULT '[]',            -- JSON PlanOp[]
  revision INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  updated_by TEXT NOT NULL,                  -- Nutzer-Id (ohne Fremdschlüssel: bleibt beim Löschen des Kontos stehen)
  server_result TEXT,                        -- Nachrechnung des Servers beim Speichern (Dok. 57 E4, lib/planReplay.ts); NULL = ältere Fassung
  PRIMARY KEY (project_id, scenario_id, building_id, block_index)
);
CREATE INDEX IF NOT EXISTS floorplan_edits_scenario ON floorplan_edits(scenario_id);

-- Lernen aus Korrekturen (Dok. 52 §3, L-a): je gespeicherter Änderung ein semantisches Signal. Büro-Datensatz mit Projektbezug
-- (office_key, project_id …); der globale Datensatz (global = 1) wird nur über office_hash/project_hash, Art der Änderung und
-- Kontextmerkmale ohne Ortsbezug ausgewertet (keine Adresse, Koordinaten, Projektnamen oder Gesamtgeometrie in context/detail)
CREATE TABLE IF NOT EXISTS plan_feedback (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  created_at TEXT NOT NULL,
  office_key TEXT NOT NULL,                  -- Büro: normalisierter Firmenname bzw. user:<id>
  project_id TEXT,
  scenario_id TEXT,
  building_id TEXT,
  block_index INTEGER,
  user_id TEXT,
  global INTEGER NOT NULL DEFAULT 0,         -- 1 = trägt zum globalen Lernen bei (Einstellung learning = 'on')
  office_hash TEXT NOT NULL,
  project_hash TEXT NOT NULL,
  op TEXT NOT NULL,                          -- Operation des Editors (wall.move …)
  signal TEXT NOT NULL,                      -- room.area | room.retype | room.rename | furniture.* | door.* | wall.move
  element_id TEXT,
  room_type TEXT,
  other_type TEXT,
  value REAL,                                -- room.area: relative Flächenänderung
  value_m REAL,                              -- Betrag in m (Wandversatz)
  dir INTEGER NOT NULL DEFAULT 0,            -- Richtung (−1, 0, +1); 0 = nur Protokoll
  label_de TEXT NOT NULL,
  detail TEXT NOT NULL DEFAULT '{}',
  context TEXT NOT NULL DEFAULT '{}',
  generator_version TEXT
);
CREATE INDEX IF NOT EXISTS plan_feedback_office ON plan_feedback(office_key, id);
CREATE INDEX IF NOT EXISTS plan_feedback_global ON plan_feedback(global, id);

-- Gelernte Präferenzen (L-b), versioniert je Ebene (global bzw. Büro); Rücknahme = neue Version mit den Werten einer früheren
CREATE TABLE IF NOT EXISTS learned_preferences (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  scope TEXT NOT NULL CHECK (scope IN ('global','office')),
  scope_key TEXT NOT NULL,                   -- '' (global) bzw. Büro-Schlüssel
  version INTEGER NOT NULL,
  prefs TEXT NOT NULL,                       -- JSON {roomScale, weightScale}
  evidence TEXT NOT NULL DEFAULT '{}',
  summary_de TEXT NOT NULL,
  reason TEXT NOT NULL CHECK (reason IN ('auto','rollback')),
  based_on INTEGER,                          -- Rücknahme: übernommene Version (0 = Standard)
  since_signal INTEGER NOT NULL DEFAULT 0,   -- Belege: Signale mit id > since_signal
  last_signal INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  created_by TEXT,
  gate TEXT NOT NULL DEFAULT 'none',         -- Benchmark-Gate globaler Anpassungen: none | pending | passed | failed
  gate_detail TEXT NOT NULL DEFAULT '{}',
  UNIQUE (scope, scope_key, version)
);

-- Meldungen an die Admins (stilles Nachjustieren des globalen Standards, Rücknahmen)
CREATE TABLE IF NOT EXISTS learning_notices (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  created_at TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('global-adjust','rollback','gate-failed')),
  scope TEXT NOT NULL,
  scope_key TEXT NOT NULL DEFAULT '',
  version INTEGER NOT NULL,
  summary_de TEXT NOT NULL,
  detail TEXT NOT NULL DEFAULT '{}',
  read_at TEXT
);

-- Eigene Wohnungsmuster des Büros (Nutzer 29.11.2026: vom Assistenten entworfen, auf dem Prüfstand geprüft, vom Büro freigegeben)
CREATE TABLE IF NOT EXISTS unit_patterns (
  office_key TEXT NOT NULL,                  -- Büro-Schlüssel (learning.ts officeOf), ohne Büro 'user:<id>'
  id TEXT NOT NULL,                          -- KI-<Typ>-<Inhalt>
  label_de TEXT NOT NULL,
  unit_type TEXT NOT NULL,
  pattern TEXT NOT NULL,                     -- JSON UnitPattern (@plotra/floorplan)
  bench TEXT NOT NULL DEFAULT '{}',          -- JSON Prüfstand (Ableitung, Beispielgrundriss)
  status TEXT NOT NULL CHECK (status IN ('draft','active','off')),
  project_id TEXT,
  created_by TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (office_key, id)
);

-- Erschließungsvarianten des Büros (Nutzer 29.11.2026): Familien der Baukörper-Teilung (engine typologies.ts KX-…), vom Assistenten
-- entworfen und auf dem Prüfstand geteilt; freigegebene wählt jede Generierung des Büros neben den eingebauten
CREATE TABLE IF NOT EXISTS access_variants (
  office_key TEXT NOT NULL,
  id TEXT NOT NULL,                          -- KX-<Art><n>-<Typen>-<Tiefe>-<Länge>
  label_de TEXT NOT NULL,
  bench TEXT NOT NULL DEFAULT '{}',
  status TEXT NOT NULL CHECK (status IN ('draft','active','off')),
  project_id TEXT,
  created_by TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (office_key, id)
);

CREATE TABLE IF NOT EXISTS feature_flags (
  key TEXT PRIMARY KEY,
  enabled INTEGER NOT NULL
);

-- Verwaltung: Protokoll aller Eingriffe (Tarif, Status, Credits, Abmelden, Schalter)
CREATE TABLE IF NOT EXISTS admin_audit (
  id TEXT PRIMARY KEY,
  admin_id TEXT NOT NULL,
  action TEXT NOT NULL,
  target_type TEXT NOT NULL,
  target_id TEXT,
  detail TEXT NOT NULL DEFAULT '{}',
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS admin_audit_target ON admin_audit(target_type, target_id);
CREATE INDEX IF NOT EXISTS admin_audit_time ON admin_audit(created_at);

-- Verwaltung: interne Notiz je Nutzer (nur für Verwalter sichtbar)
CREATE TABLE IF NOT EXISTS admin_notes (
  user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  note TEXT NOT NULL,
  updated_by TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

-- Verwaltung · Serverfehler: unerwartete Fehler (Antwort 500) mit Pfad, Nutzer und Stack; lib/serverErrors.ts hält die letzten 2000
CREATE TABLE IF NOT EXISTS server_errors (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  created_at TEXT NOT NULL,
  method TEXT NOT NULL,
  path TEXT NOT NULL,                         -- ohne Abfrage, IDs durch :id ersetzt
  user_id TEXT,
  message TEXT NOT NULL,
  stack TEXT,
  revision TEXT
);
CREATE INDEX IF NOT EXISTS server_errors_created ON server_errors(created_at);

-- Anfragen an das Team (Demo buchen, Business-Tarif); lib/contactRequests.ts, Verwaltung · Anfragen
CREATE TABLE IF NOT EXISTS contact_requests (
  id TEXT PRIMARY KEY,
  kind TEXT NOT NULL,                         -- demo | enterprise
  user_id TEXT REFERENCES users(id) ON DELETE SET NULL,
  email TEXT NOT NULL,
  name TEXT,
  company TEXT,
  phone TEXT,
  message TEXT,
  preferred TEXT,                             -- Wunschtermin (Freitext)
  status TEXT NOT NULL DEFAULT 'new',         -- new | done
  note TEXT,                                  -- interne Notiz der Verwaltung
  handled_by TEXT,
  handled_at TEXT,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS contact_requests_user ON contact_requests(user_id, created_at);

-- Newsletter (lib/newsletter.ts): Abonnenten mit Nachweis der Einwilligung; Konten (Registrierung, Einstellungen) und Website
CREATE TABLE IF NOT EXISTS newsletter (
  id TEXT PRIMARY KEY,
  email TEXT NOT NULL UNIQUE,                 -- klein geschrieben
  user_id TEXT REFERENCES users(id) ON DELETE CASCADE,
  status TEXT NOT NULL,                       -- pending | active | unsubscribed
  source TEXT NOT NULL,                       -- signup | settings | website | altbestand
  lang TEXT NOT NULL DEFAULT 'de',
  token TEXT NOT NULL UNIQUE,                 -- Bestätigen und Abmelden ohne Anmeldung
  consent_at TEXT,
  confirmed_at TEXT,
  unsubscribed_at TEXT,
  confirm_sent_at TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS newsletter_user ON newsletter(user_id);
CREATE INDEX IF NOT EXISTS newsletter_status ON newsletter(status, updated_at);

-- Warteliste der Closed Beta (lib/warteliste.ts): Interessenten von der Website, Double-Opt-in, Verwaltung · Warteliste
CREATE TABLE IF NOT EXISTS waitlist (
  id TEXT PRIMARY KEY,
  email TEXT NOT NULL UNIQUE,                 -- klein geschrieben
  status TEXT NOT NULL,                       -- pending | active | removed
  lang TEXT NOT NULL DEFAULT 'de',
  role TEXT,                                  -- Rolle (Freitext der Website, max. 80)
  plot TEXT,                                  -- Grundstück, z. B. eingetippte Adresse (max. 300)
  source TEXT,                                -- Quelle auf der Website, z. B. hero | cta | nav
  token TEXT NOT NULL UNIQUE,                 -- Bestätigen und Austragen ohne Anmeldung
  consent_at TEXT,
  confirmed_at TEXT,
  removed_at TEXT,
  confirm_sent_at TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS waitlist_status ON waitlist(status, updated_at);

-- Abgewiesene Buchungen (keine Credits mehr, Antwort 461): Verwaltung · Credits zeigt, wer an die Grenze stößt
CREATE TABLE IF NOT EXISTS credit_denials (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  reason TEXT NOT NULL,
  required INTEGER NOT NULL,
  available INTEGER NOT NULL,
  plan TEXT,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS credit_denials_created ON credit_denials(created_at);
`;

export const PERMISSIONS = {
  IS_CREATOR: 'IS_CREATOR',
  READ_PROJECT: 'READ:PROJECT',
  READ_MEMBERS: 'READ:PROJECT:MEMBERS',
  UPDATE_MEMBERS: 'UPDATE:PROJECT:MEMBERS',
  CREATE_PROJECT: 'CREATE:PROJECT',
  UPDATE_PROJECT: 'UPDATE:PROJECT',
  DELETE_PROJECT: 'DELETE:PROJECT',
  ASSIGN_VIEWER: 'ASSIGN:PROJECT:VIEWER',
  ASSIGN_CONTRIBUTOR: 'ASSIGN:PROJECT:CONTRIBUTOR',
  ASSIGN_ADMIN: 'ASSIGN:PROJECT:ADMIN',
  UNASSIGN_VIEWER: 'UNASSIGN:PROJECT:VIEWER',
  UNASSIGN_CONTRIBUTOR: 'UNASSIGN:PROJECT:CONTRIBUTOR',
  UNASSIGN_ADMIN: 'UNASSIGN:PROJECT:ADMIN',
  CREATE_EVALUATION: 'CREATE:EVALUATION',
  CREATE_FAVOURITE: 'CREATE:FAVOURITE',
  CREATE_SHARE_LINK: 'CREATE:SHARE_LINK',
  READ_SHARE_LINK: 'READ:SHARE_LINK',
  REVOKE_SHARE_LINK: 'REVOKE:SHARE_LINK',
} as const;

const P = PERMISSIONS;
const VIEWER = [P.READ_PROJECT, P.READ_MEMBERS, P.CREATE_FAVOURITE];
const CONTRIBUTOR = [...VIEWER, P.UPDATE_PROJECT, P.CREATE_EVALUATION, P.READ_SHARE_LINK];
const ADMIN = [
  ...CONTRIBUTOR,
  P.UPDATE_MEMBERS,
  P.ASSIGN_VIEWER,
  P.ASSIGN_CONTRIBUTOR,
  P.UNASSIGN_VIEWER,
  P.UNASSIGN_CONTRIBUTOR,
  P.CREATE_SHARE_LINK,
  P.REVOKE_SHARE_LINK,
];
const OWNER = [...ADMIN, P.CREATE_PROJECT, P.DELETE_PROJECT, P.ASSIGN_ADMIN, P.UNASSIGN_ADMIN];

export const ROLE_DEFS = [
  { id: ROLE_IDS.VIEWER, name: 'Viewer', permissions: VIEWER, assignable: 1 },
  { id: ROLE_IDS.CONTRIBUTOR, name: 'Contributor', permissions: CONTRIBUTOR, assignable: 1 },
  { id: ROLE_IDS.ADMIN, name: 'Admin', permissions: ADMIN, assignable: 1 },
  { id: ROLE_IDS.OWNER, name: 'Owner', permissions: OWNER, assignable: 0 },
];

export function openDb(dbPath: string): DB {
  if (dbPath !== ':memory:') fs.mkdirSync(path.dirname(dbPath), { recursive: true });
  const db = new Database(dbPath);
  if (dbPath !== ':memory:') db.pragma('journal_mode = WAL');
  db.pragma('foreign_keys = ON');
  db.exec(SCHEMA);
  migrate(db);
  const upsertRole = db.prepare(
    `INSERT INTO roles (id, name, permissions, assignable) VALUES (@id, @name, @permissions, @assignable)
     ON CONFLICT(id) DO UPDATE SET name = excluded.name, permissions = excluded.permissions, assignable = excluded.assignable`,
  );
  for (const r of ROLE_DEFS) upsertRole.run({ ...r, permissions: JSON.stringify(r.permissions) });
  db.prepare(`INSERT OR IGNORE INTO feature_flags (key, enabled) VALUES ('charge-on-save', 1)`).run();
  return db;
}

/** Additive column migrations for databases created by older versions. */
function migrate(db: DB) {
  const cols = (t: string) => new Set((db.prepare(`PRAGMA table_info(${t})`).all() as { name: string }[]).map((c) => c.name));
  const pl = cols('project_layers');
  if (!pl.has('image_path')) db.exec('ALTER TABLE project_layers ADD COLUMN image_path TEXT');
  if (!pl.has('imported_at')) db.exec('ALTER TABLE project_layers ADD COLUMN imported_at TEXT');
  // Grundriss-Bearbeitungen: Nachrechnung des Servers (Dok. 57 E4)
  if (!cols('floorplan_edits').has('server_result')) db.exec('ALTER TABLE floorplan_edits ADD COLUMN server_result TEXT');
  if (!cols('users').has('code_attempts')) db.exec('ALTER TABLE users ADD COLUMN code_attempts INTEGER NOT NULL DEFAULT 0');
  // Gratis-Schutz der KI-Renderings (Dok. 64, 20.11.2026)
  if (!cols('users').has('signup_net')) db.exec('ALTER TABLE users ADD COLUMN signup_net TEXT');
  // E-Mail-Adresse ändern (Einstellungen → Konto): neue Adresse bis zur Bestätigung per Code
  if (!cols('users').has('pending_email')) db.exec('ALTER TABLE users ADD COLUMN pending_email TEXT');
  // Iterationen (Dok. 88): Wiederherstellen wird dem Modell in der nächsten Nachricht gemeldet
  const ai = cols('agent_iterations');
  if (!ai.has('restored')) db.exec('ALTER TABLE agent_iterations ADD COLUMN restored TEXT');
  if (!ai.has('restored_at')) db.exec('ALTER TABLE agent_iterations ADD COLUMN restored_at TEXT');
  if (!ai.has('restore_reported')) db.exec('ALTER TABLE agent_iterations ADD COLUMN restore_reported INTEGER NOT NULL DEFAULT 1');
  // Newsletter: bestehende Einwilligungen am Konto übernehmen (Nachweis: Registrierung des Kontos, Quelle „altbestand“)
  db.exec(`INSERT OR IGNORE INTO newsletter (id, email, user_id, status, source, lang, token, consent_at, confirmed_at, created_at, updated_at)
    SELECT lower(hex(randomblob(12))), lower(email), id, 'active', 'altbestand', 'de', lower(hex(randomblob(24))), created_at, created_at, created_at, created_at
    FROM users WHERE email_confirmed = 1 AND json_extract(marketing_consent, '$.newsletterOptIn') = 1
      AND lower(email) NOT IN (SELECT email FROM newsletter)`);
  // Mitteilungen: Zielgruppe nach Tarif (Verwaltung · Mitteilungen)
  const nc = cols('notifications');
  if (!nc.has('audience')) db.exec("ALTER TABLE notifications ADD COLUMN audience TEXT NOT NULL DEFAULT 'all'");
  // Sitzungen: vorheriger Refresh-Token für das Kulanzfenster nach dem Austausch (routes/auth.ts, /auth/refresh)
  const sc = cols('sessions');
  if (!sc.has('prev_refresh_hash')) db.exec('ALTER TABLE sessions ADD COLUMN prev_refresh_hash TEXT');
  if (!sc.has('rotated_at')) db.exec('ALTER TABLE sessions ADD COLUMN rotated_at INTEGER');
  const rc = cols('renders');
  if (!rc.has('free')) db.exec('ALTER TABLE renders ADD COLUMN free INTEGER NOT NULL DEFAULT 0');
  if (!rc.has('output_size')) db.exec('ALTER TABLE renders ADD COLUMN output_size TEXT');
  if (!rc.has('cost_usd')) db.exec('ALTER TABLE renders ADD COLUMN cost_usd REAL NOT NULL DEFAULT 0');
  if (!rc.has('net')) db.exec('ALTER TABLE renders ADD COLUMN net TEXT');
  db.exec('CREATE INDEX IF NOT EXISTS renders_user_created ON renders (user_id, created_at); CREATE INDEX IF NOT EXISTS renders_free_created ON renders (free, created_at);');
  // Abfragen nach Nutzer/Zeit ohne Tabellendurchlauf: Projektliste je Nutzer (project_members), Projekte je Eigentümer
  // (Nutzerliste der Verwaltung zählt sie je Zeile), Credit-Buchungen je Nutzer und Zeitraum, Freigabelinks je Projekt
  db.exec(`CREATE INDEX IF NOT EXISTS project_members_user ON project_members (user_id);
    CREATE INDEX IF NOT EXISTS projects_creator ON projects (creator_id, deleted_at);
    CREATE INDEX IF NOT EXISTS credit_ledger_user_created ON credit_ledger (user_id, created_at);
    CREATE INDEX IF NOT EXISTS credit_ledger_created ON credit_ledger (created_at);
    CREATE INDEX IF NOT EXISTS share_links_project ON share_links (project_id);
    CREATE INDEX IF NOT EXISTS sessions_last_used ON sessions (last_used_at);`);
  // Musterbibliothek aus Plänen (Dok. 131 Stufe 2): Ebene (Büro/allgemein), Prüfung durch den Admin, Quellskizze
  const up = cols('unit_patterns');
  if (!up.has('scope')) db.exec("ALTER TABLE unit_patterns ADD COLUMN scope TEXT NOT NULL DEFAULT 'office'");
  if (!up.has('review')) db.exec('ALTER TABLE unit_patterns ADD COLUMN review TEXT');
  if (!up.has('review_note')) db.exec('ALTER TABLE unit_patterns ADD COLUMN review_note TEXT');
  if (!up.has('released_id')) db.exec('ALTER TABLE unit_patterns ADD COLUMN released_id TEXT');
  if (!up.has('source')) db.exec("ALTER TABLE unit_patterns ADD COLUMN source TEXT NOT NULL DEFAULT '{}'");
  if (!up.has('origin_office')) db.exec('ALTER TABLE unit_patterns ADD COLUMN origin_office TEXT');
  // Dok. 121 §18 / Dok. 131 §18.3: Nutzung und Art (Wohnungsmuster | Zimmer-/Büromodul); bestehende Muster = Wohnen, Wohnung
  if (!up.has('use_id')) db.exec("ALTER TABLE unit_patterns ADD COLUMN use_id TEXT NOT NULL DEFAULT 'apartments'");
  if (!up.has('kind')) db.exec("ALTER TABLE unit_patterns ADD COLUMN kind TEXT NOT NULL DEFAULT 'unit'");
  db.exec(`CREATE INDEX IF NOT EXISTS unit_patterns_review ON unit_patterns (review);
    CREATE TABLE IF NOT EXISTS unit_pattern_opt_out (
      office_key TEXT NOT NULL,
      pattern_id TEXT NOT NULL,
      created_at TEXT NOT NULL,
      PRIMARY KEY (office_key, pattern_id)
    );
    -- Dok. 131 Stufe 5: wie oft ein Bibliotheksmuster im besten Grundriss eines Abschnitts gewählt wurde (je Büro, Projekt und Abschnitt
    -- eine Zeile – Neuberechnungen zählen nicht doppelt)
    CREATE TABLE IF NOT EXISTS unit_pattern_usage (
      office_key TEXT NOT NULL,
      pattern_id TEXT NOT NULL,
      project_id TEXT NOT NULL,
      building_id TEXT NOT NULL,
      block_index INTEGER NOT NULL,
      units INTEGER NOT NULL,
      updated_at TEXT NOT NULL,
      PRIMARY KEY (office_key, pattern_id, project_id, building_id, block_index)
    );
    CREATE INDEX IF NOT EXISTS unit_pattern_usage_pattern ON unit_pattern_usage (pattern_id);`);
  // Lernen: Benchmark-Gate (Autonomlauf 17.11.2026)
  const lp = cols('learned_preferences');
  if (!lp.has('gate')) db.exec("ALTER TABLE learned_preferences ADD COLUMN gate TEXT NOT NULL DEFAULT 'none'");
  if (!lp.has('gate_detail')) db.exec("ALTER TABLE learned_preferences ADD COLUMN gate_detail TEXT NOT NULL DEFAULT '{}'");
  migratePlanTypes(db);
  // Isometrie der geplanten Gebäude für die Projektübersicht (relativer Pfad unter filesDir)
  if (!cols('projects').has('iso_image')) db.exec('ALTER TABLE projects ADD COLUMN iso_image TEXT');
  // eigener Bodenrichtwert (Länder ohne offenen Dienst oder abweichende Auskunft, Dok. 128 §C1): JSON, NULL = keiner
  if (!cols('projects').has('land_value_manual')) db.exec('ALTER TABLE projects ADD COLUMN land_value_manual TEXT');
  // Arbeitsmodi (Dok. 61): Modus am Projekt (NULL = Modus des Erstellers)
  if (!cols('projects').has('mode')) db.exec("ALTER TABLE projects ADD COLUMN mode TEXT CHECK (mode IS NULL OR mode IN ('development','design','urban','review'))");
  // Arbeitsmodus „Prüfung“ (Dok. 75 §4.5): die Prüfregel der Spalte kennt ältere Datenbanken nur mit drei Modi. SQLite kann eine
  // Prüfregel nicht ändern – neue Spalte mit der weiten Regel, Werte übernehmen, alte Spalte entfernen, umbenennen (ohne die
  // Tabelle neu aufzubauen; Fremdschlüssel und Indizes bleiben unberührt, die Spalte steht danach am Ende).
  const pj = db.prepare("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'projects'").get() as { sql: string } | undefined;
  if (pj && !pj.sql.includes("'review'")) {
    db.transaction(() => {
      db.exec("ALTER TABLE projects ADD COLUMN mode_wide TEXT CHECK (mode_wide IS NULL OR mode_wide IN ('development','design','urban','review'))");
      db.exec('UPDATE projects SET mode_wide = mode');
      db.exec('ALTER TABLE projects DROP COLUMN mode');
      db.exec('ALTER TABLE projects RENAME COLUMN mode_wide TO mode');
    })();
  }
  // Arbeitsmodi Stufe 3: Generator-Ziele je Variante (Ziel-GFZ/GRZ, Mix je Zone; vorher nur im Browser) – lib/generatorTargets.ts
  if (!cols('evaluations').has('generator_targets')) db.exec('ALTER TABLE evaluations ADD COLUMN generator_targets TEXT');
  // Standort-Tool: site_map hatte anfangs eine Zeile je Projekt; jetzt je (Projekt, Grundstück). Reiner Rechenspeicher – neu anlegen
  const sm = db.prepare("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'site_map'").get() as { sql: string } | undefined;
  if (sm && !sm.sql.includes('PRIMARY KEY (project_id, plot_hash)')) {
    db.exec(`DROP TABLE site_map;
      CREATE TABLE site_map (project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE, plot_hash TEXT NOT NULL, revision INTEGER NOT NULL, data TEXT NOT NULL, updated_at TEXT NOT NULL, data_stamp TEXT, PRIMARY KEY (project_id, plot_hash));`);
  }
  // Stand der Grundlagen je Plan (ältere Zeilen ohne Stand werden beim nächsten Abruf einmal neu gerechnet)
  if (!cols('site_map').has('data_stamp')) db.exec('ALTER TABLE site_map ADD COLUMN data_stamp TEXT');
  if (!cols('site_map_edits').has('version')) db.exec('ALTER TABLE site_map_edits ADD COLUMN version INTEGER NOT NULL DEFAULT 0');
  // Eignungsprofil Stufe 2: Berichtsblatt am Projekt; Häkchen „Altlastenauskunft fehlt“ → Prüfliste (eine Stelle für dieselbe Sache)
  if (!cols('suitability_settings').has('report')) db.exec('ALTER TABLE suitability_settings ADD COLUMN report INTEGER NOT NULL DEFAULT 0');
  // Berichtsvorlage je Modus (Dok. 61 §5.4, Stufe 2): ausdrücklich gewählt? Sonst gilt die Vorlage. Bisher aufgenommene Blätter gelten als gewählt
  if (!cols('suitability_settings').has('report_chosen')) {
    db.exec('ALTER TABLE suitability_settings ADD COLUMN report_chosen INTEGER NOT NULL DEFAULT 0');
    db.exec('UPDATE suitability_settings SET report_chosen = 1 WHERE report = 1');
  }
  // Eignungsprofil Stufe 5 (Entscheidung B): angepasste Gewichte je Profil als JSON { [profil]: { subAreas?, criteria? } }
  if (!cols('suitability_settings').has('weights')) db.exec('ALTER TABLE suitability_settings ADD COLUMN weights TEXT');
  db.exec(`INSERT OR IGNORE INTO suitability_checklist (project_id, scenario_key, item, status, note, user_id, updated_at)
      SELECT project_id, scenario_key, 'contamination', 'checked', NULL, user_id, created_at FROM suitability_marks WHERE criterion = 'contamination' AND kind = 'missing';
    DELETE FROM suitability_marks WHERE criterion = 'contamination' AND kind = 'missing';`);
  const ln = db.prepare("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'learning_notices'").get() as { sql: string } | undefined;
  if (ln && !ln.sql.includes('gate-failed')) {
    db.exec(`BEGIN;
      ALTER TABLE learning_notices RENAME TO learning_notices_old;
      CREATE TABLE learning_notices (id INTEGER PRIMARY KEY AUTOINCREMENT, created_at TEXT NOT NULL, kind TEXT NOT NULL CHECK (kind IN ('global-adjust','rollback','gate-failed')), scope TEXT NOT NULL, scope_key TEXT NOT NULL DEFAULT '', version INTEGER NOT NULL, summary_de TEXT NOT NULL, detail TEXT NOT NULL DEFAULT '{}', read_at TEXT);
      INSERT INTO learning_notices SELECT * FROM learning_notices_old;
      DROP TABLE learning_notices_old;
      COMMIT;`);
  }
}

/**
 * Tarife Studio/Enterprise (Nutzerentscheidung 18.11.2026): die CHECK-Bedingung von users.plan_type kennt sie in älteren
 * Datenbanken nicht. SQLite ändert CHECK nur über einen Neubau der Tabelle (Ablauf nach sqlite.org/lang_altertable.html:
 * Fremdschlüssel aus, neue Tabelle, Daten nach Spaltennamen kopieren, alte löschen, umbenennen, prüfen).
 * Einmalig dabei: bestehende PRO-Konten werden STUDIO – sie hatten Grundrisse und behalten sie.
 */
function migratePlanTypes(db: DB) {
  const row = db.prepare("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'users'").get() as { sql: string } | undefined;
  if (!row || row.sql.includes("'STUDIO'")) return;
  const create = /CREATE TABLE IF NOT EXISTS users \(([\s\S]*?)\n\);/.exec(SCHEMA);
  if (!create) throw new Error('users schema not found');
  const names = (db.prepare('PRAGMA table_info(users)').all() as { name: string }[]).map((c) => `"${c.name}"`).join(', ');
  db.pragma('foreign_keys = OFF');
  try {
    db.transaction(() => {
      db.exec(`CREATE TABLE users_new (${create[1]}\n);`);
      db.exec(`INSERT INTO users_new (${names}) SELECT ${names} FROM users;`);
      db.exec("UPDATE users_new SET plan_type = 'STUDIO' WHERE plan_type = 'PRO';");
      db.exec('DROP TABLE users; ALTER TABLE users_new RENAME TO users;');
      const broken = db.pragma('foreign_key_check') as unknown[];
      if (broken.length) throw new Error(`foreign key check failed after users migration (${broken.length})`);
    })();
  } finally {
    db.pragma('foreign_keys = ON');
  }
}

export const toJson = (v: unknown): string => JSON.stringify(v ?? null);
export function fromJson<T>(s: string | null | undefined, fallback: T): T {
  if (s === null || s === undefined || s === '') return fallback;
  try {
    return JSON.parse(s) as T;
  } catch {
    return fallback;
  }
}
