import Database from 'better-sqlite3';
import fs from 'fs';
import path from 'path';

const defaultDataDir = path.join(process.cwd(), '.queuectl');
const dataDir = process.env.QUEUECTL_DATA_DIR || defaultDataDir;
const dbPath = path.join(dataDir, 'queue.db');

export function ensureDataDir() {
  if (!fs.existsSync(dataDir)) fs.mkdirSync(dataDir, { recursive: true });
}

export function getDB() {
  ensureDataDir();
  const db = new Database(dbPath);
  db.pragma('journal_mode = WAL');
  db.exec(`
    CREATE TABLE IF NOT EXISTS jobs (
      id TEXT PRIMARY KEY,
      command TEXT NOT NULL,
      state TEXT NOT NULL CHECK (state IN ('pending','processing','completed','failed','dead')),
      attempts INTEGER NOT NULL DEFAULT 0,
      max_retries INTEGER NOT NULL DEFAULT 3,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      run_at TEXT NOT NULL,
      locked_by TEXT,
      last_error TEXT
    );
    CREATE INDEX IF NOT EXISTS idx_jobs_state_runat ON jobs(state, run_at);
    CREATE INDEX IF NOT EXISTS idx_jobs_locked_by ON jobs(locked_by);

    CREATE TABLE IF NOT EXISTS dlq (
      id TEXT PRIMARY KEY,
      command TEXT NOT NULL,
      attempts INTEGER NOT NULL,
      max_retries INTEGER NOT NULL,
      created_at TEXT NOT NULL,
      failed_at TEXT NOT NULL,
      last_error TEXT
    );

    CREATE TABLE IF NOT EXISTS config (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS workers (
      id TEXT PRIMARY KEY,
      pid INTEGER NOT NULL,
      status TEXT NOT NULL,
      started_at TEXT NOT NULL,
      heartbeat_at TEXT NOT NULL
    );
  `);
  // defaults
  const upsert = db.prepare(
    'INSERT INTO config(key,value) VALUES(?,?) ON CONFLICT(key) DO NOTHING;'
  );
  upsert.run('max_retries', '3');
  upsert.run('backoff_base', '2');
  upsert.run('job_timeout_ms', '60000'); // 60s
  return db;
}

export function nowISO() {
  return new Date().toISOString();
}

export function secondsFromNow(s) {
  return new Date(Date.now() + s * 1000).toISOString();
}
