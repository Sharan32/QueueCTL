import { getDB } from './db.js';

export function getConfig(key) {
  const db = getDB();
  const row = db.prepare('SELECT value FROM config WHERE key=?').get(key);
  return row ? row.value : null;
}

export function setConfig(key, value) {
  const db = getDB();
  db.prepare(`
    INSERT INTO config(key,value) VALUES(?,?)
    ON CONFLICT(key) DO UPDATE SET value=excluded.value
  `).run(key, String(value));
}

export function getAllConfig() {
  const db = getDB();
  const rows = db.prepare('SELECT key, value FROM config').all();
  const out = {};
  for (const r of rows) out[r.key] = r.value;
  return out;
}
