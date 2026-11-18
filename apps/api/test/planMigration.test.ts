/**
 * Tarife Studio/Enterprise (18.11.2026): eine Datenbank mit der alten CHECK-Bedingung (FREE, TRIAL, PRO) wird beim Öffnen
 * neu gebaut. Bestehende PRO-Konten werden einmalig STUDIO (sie hatten Grundrisse und behalten sie), alle anderen Daten
 * und Verweise (Sitzungen) bleiben erhalten; danach ist PRO wieder ein normaler Tarif ohne Grundrisse.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import Database from 'better-sqlite3';
import { afterAll, describe, expect, it } from 'vitest';
import { openDb } from '../src/db.js';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'plotra-plan-migration-'));
afterAll(() => fs.rmSync(dir, { recursive: true, force: true }));

const now = '2026-11-01T00:00:00.000Z';

function oldDatabase(file: string) {
  // aktuelles Schema anlegen, dann die users-Tabelle auf den alten Stand zurückbauen (alte CHECK-Bedingung, code_attempts am Ende)
  openDb(file).close();
  const db = new Database(file);
  db.pragma('foreign_keys = OFF');
  const sql = (db.prepare("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'users'").get() as { sql: string }).sql;
  const oldSql = sql
    .replace("('FREE','TRIAL','PRO','STUDIO','ENTERPRISE')", "('FREE','TRIAL','PRO')")
    .replace(/\n\s*code_attempts INTEGER NOT NULL DEFAULT 0,[^\n]*/, '')
    .replace('CREATE TABLE users', 'CREATE TABLE users_old');
  expect(oldSql).not.toContain('STUDIO');
  db.exec(`${oldSql}; DROP TABLE users; ALTER TABLE users_old RENAME TO users; ALTER TABLE users ADD COLUMN code_attempts INTEGER NOT NULL DEFAULT 0;`);
  const user = db.prepare(
    `INSERT INTO users (id, email, first_name, last_name, plan_type, credits_license, credits_license_max, created_at, updated_at)
     VALUES (?, ?, 'T', 'Est', ?, ?, ?, ?, ?)`,
  );
  user.run('a'.repeat(24), 'pro@example.test', 'PRO', 321, 500, now, now);
  user.run('b'.repeat(24), 'free@example.test', 'FREE', 0, 0, now, now);
  user.run('c'.repeat(24), 'trial@example.test', 'TRIAL', 40, 50, now, now);
  db.prepare(
    `INSERT INTO sessions (id, user_id, refresh_hash, created_at, last_used_at, expires_at) VALUES ('s1', ?, 'h', ?, ?, ?)`,
  ).run('a'.repeat(24), now, now, Date.now() + 3600_000);
  db.close();
}

describe('Tarif-Migration PRO → STUDIO', () => {
  it('baut die users-Tabelle neu, macht PRO zu STUDIO und behält alles andere', () => {
    const file = path.join(dir, 'old.sqlite');
    oldDatabase(file);
    const db = openDb(file);
    const rows = db.prepare('SELECT email, plan_type, credits_license, credits_license_max, code_attempts FROM users ORDER BY email').all();
    expect(rows).toEqual([
      { email: 'free@example.test', plan_type: 'FREE', credits_license: 0, credits_license_max: 0, code_attempts: 0 },
      { email: 'pro@example.test', plan_type: 'STUDIO', credits_license: 321, credits_license_max: 500, code_attempts: 0 },
      { email: 'trial@example.test', plan_type: 'TRIAL', credits_license: 40, credits_license_max: 50, code_attempts: 0 },
    ]);
    // Sitzung hängt noch am Konto, Fremdschlüssel sind wieder an
    expect(db.prepare('SELECT user_id FROM sessions WHERE id = ?').get('s1')).toEqual({ user_id: 'a'.repeat(24) });
    expect(db.pragma('foreign_keys', { simple: true })).toBe(1);
    expect(db.pragma('foreign_key_check')).toEqual([]);
    // neue Tarife sind erlaubt; ein neues PRO-Konto bleibt PRO (Migration läuft nur einmal)
    db.prepare("UPDATE users SET plan_type = 'PRO' WHERE email = 'free@example.test'").run();
    db.prepare("UPDATE users SET plan_type = 'ENTERPRISE' WHERE email = 'trial@example.test'").run();
    expect(() => db.prepare("UPDATE users SET plan_type = 'GOLD' WHERE email = 'free@example.test'").run()).toThrow(/CHECK/);
    db.close();
    const again = openDb(file);
    expect(again.prepare("SELECT plan_type FROM users WHERE email = 'free@example.test'").get()).toEqual({ plan_type: 'PRO' });
    again.close();
  });
});
