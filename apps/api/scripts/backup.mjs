#!/usr/bin/env node
// Konsistente Sicherung der SQLite-Datenbank im laufenden Betrieb (better-sqlite3 backup, WAL-sicher).
// Aufruf: node scripts/backup.mjs [Zielordner]   (Standard: $BACKUP_DIR oder /data/backups); behält 14 Stände.
import Database from 'better-sqlite3';
import fs from 'node:fs';
import path from 'node:path';

const dbPath = process.env.DB_PATH ?? '/data/data.sqlite';
const dir = process.argv[2] ?? process.env.BACKUP_DIR ?? '/data/backups';
const keep = Number(process.env.BACKUP_KEEP ?? 14);
fs.mkdirSync(dir, { recursive: true });
const stamp = new Date().toISOString().replace(/[:T]/g, '-').slice(0, 19);
const target = path.join(dir, `data-${stamp}.sqlite`);
const db = new Database(dbPath, { readonly: true, fileMustExist: true });
await db.backup(target);
db.close();
const old = fs.readdirSync(dir).filter((f) => /^data-.*\.sqlite$/.test(f)).sort().reverse().slice(keep);
for (const f of old) fs.rmSync(path.join(dir, f));
console.log(`backup: ${target} (${(fs.statSync(target).size / 1024).toFixed(0)} kB), ${old.length} alte entfernt`);
