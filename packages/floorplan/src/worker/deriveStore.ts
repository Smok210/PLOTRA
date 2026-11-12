/**
 * Persistenter Speicher für Wohnungs-Ableitungen (DeriveResult) hinter dem Arbeitsspeicher-Memo des Rechenprozesses.
 * Schlüssel = deriveMemoKey (kanonische Wohnungsform, Budget, Seed, Optionen), getrennt nach Generator-Version. Werte
 * werden mit v8.serialize abgelegt (verlustfrei: undefined, -0, Map/Set bleiben erhalten), damit ein Treffer bitgleich
 * zum frisch gerechneten Ergebnis ist. Jeder Fehler des Speichers schaltet nur die Persistenz ab – die Generierung
 * läuft dann mit dem Arbeitsspeicher-Memo weiter. Nur Node (worker_threads); nie im Browser-Worker importieren.
 */
import { DatabaseSync, type StatementSync } from 'node:sqlite';
import { deserialize, serialize } from 'node:v8';
import type { DeriveResult } from '@/model';
import { BoundedMap, DERIVE_MEMO_MAX } from '@/gen/pipeline';

export interface DeriveStoreConfig {
  /** Pfad der SQLite-Datei */
  path: string;
  /** Generator-Version (generatorVersion()); Einträge anderer Versionen werden beim Öffnen gelöscht */
  version: string;
}

export class PersistentDeriveMap extends BoundedMap<string, DeriveResult> {
  private db: DatabaseSync | null = null;
  private sel: StatementSync | null = null;
  private ins: StatementSync | null = null;
  readonly stats = { hits: 0, misses: 0, writes: 0, errors: 0 };
  private readonly version: string;

  constructor(cfg: DeriveStoreConfig, max: number = DERIVE_MEMO_MAX) {
    super(max);
    this.version = cfg.version;
    try {
      const db = new DatabaseSync(cfg.path);
      db.exec('PRAGMA journal_mode=WAL; PRAGMA synchronous=NORMAL; PRAGMA busy_timeout=2000;');
      db.exec('CREATE TABLE IF NOT EXISTS unit_derive (ver TEXT NOT NULL, k TEXT NOT NULL, v BLOB NOT NULL, created INTEGER NOT NULL, PRIMARY KEY (ver, k)) WITHOUT ROWID');
      db.prepare('DELETE FROM unit_derive WHERE ver <> ?').run(cfg.version);
      this.sel = db.prepare('SELECT v FROM unit_derive WHERE ver = ? AND k = ?');
      this.ins = db.prepare('INSERT OR IGNORE INTO unit_derive (ver, k, v, created) VALUES (?, ?, ?, ?)');
      this.db = db;
    } catch {
      this.stats.errors++;
      this.disable();
    }
  }

  /** true, solange die Datei benutzbar ist */
  get persistent(): boolean {
    return this.db !== null;
  }

  private disable(): void {
    try {
      this.db?.close();
    } catch {
      /* ignore */
    }
    this.db = null;
    this.sel = null;
    this.ins = null;
  }

  override get(k: string): DeriveResult | undefined {
    const mem = super.get(k);
    if (mem !== undefined) return mem;
    if (!this.sel) return undefined;
    try {
      const row = this.sel.get(this.version, k) as { v: Uint8Array } | undefined;
      if (!row) {
        this.stats.misses++;
        return undefined;
      }
      const v = deserialize(row.v) as DeriveResult;
      super.set(k, v);
      this.stats.hits++;
      return v;
    } catch {
      this.stats.errors++;
      return undefined;
    }
  }

  override set(k: string, v: DeriveResult): this {
    super.set(k, v);
    if (this.ins) {
      try {
        this.ins.run(this.version, k, serialize(v), Date.now());
        this.stats.writes++;
      } catch {
        this.stats.errors++;
      }
    }
    return this;
  }

  /** schließt die Datei (das Arbeitsspeicher-Memo bleibt benutzbar) */
  close(): void {
    this.disable();
  }
}
