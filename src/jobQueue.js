import { getDB, nowISO, secondsFromNow } from './db.js';
import { v4 as uuidv4 } from 'uuid';
import { getConfig } from './config.js';

export function enqueue(job) {
  const db = getDB();
  const id = job.id || uuidv4();
  const created_at = nowISO();
  const run_at = job.run_at || created_at;
  const max_retries = job.max_retries ?? Number(getConfig('max_retries') || 3);
  const command = job.command;
  const state = 'pending';
  const attempts = 0;
  db.prepare(`
    INSERT INTO jobs(id, command, state, attempts, max_retries, created_at, updated_at, run_at)
    VALUES (?,?,?,?,?,?,?,?)
  `).run(id, command, state, attempts, max_retries, created_at, created_at, run_at);
  return { id, command };
}

export function listJobs(state) {
  const db = getDB();
  if (state) {
    return db.prepare('SELECT * FROM jobs WHERE state=? ORDER BY created_at ASC').all(state);
  }
  return db.prepare('SELECT * FROM jobs ORDER BY created_at ASC').all();
}

export function status() {
  const db = getDB();
  const counts = db.prepare(`
    SELECT state, COUNT(*) as count FROM jobs GROUP BY state
  `).all();
  const summary = Object.fromEntries(counts.map(r => [r.state, r.count]));
  // include DLQ as 'dead'
  const deadCount = db.prepare(`SELECT COUNT(*) as c FROM dlq`).get().c;
  summary['dead'] = deadCount;

  const workers = db.prepare('SELECT * FROM workers').all();
  return { jobs: summary, workers };
}

export function claimNextJob(workerId) {
  const db = getDB();
  const now = nowISO();
  const tx = db.transaction(() => {
    const job = db.prepare(`
      SELECT * FROM jobs
      WHERE state='pending' AND run_at<=?
      ORDER BY created_at ASC
      LIMIT 1
    `).get(now);
    if (!job) return null;
    const changed = db.prepare(`
      UPDATE jobs
      SET state='processing', locked_by=?, updated_at=?
      WHERE id=? AND state='pending'
    `).run(workerId, nowISO(), job.id).changes;
    if (changed === 0) return null;
    return db.prepare('SELECT * FROM jobs WHERE id=?').get(job.id);
  });
  return tx();
}

export function completeJob(id) {
  const db = getDB();
  db.prepare(`
    UPDATE jobs
    SET state='completed', locked_by=NULL, updated_at=?
    WHERE id=?
  `).run(nowISO(), id);
}

export function failJob(id, lastError) {
  const db = getDB();
  const cfgBase = Number(getConfig('backoff_base') || 2);
  const job = db.prepare('SELECT * FROM jobs WHERE id=?').get(id);
  const attempts = job.attempts + 1;

  if (attempts > job.max_retries) {
    const tx = db.transaction(() => {
      db.prepare(`
        INSERT INTO dlq(id, command, attempts, max_retries, created_at, failed_at, last_error)
        SELECT id, command, attempts, max_retries, created_at, ?, ?
        FROM jobs WHERE id=?
      `).run(nowISO(), (lastError?.toString() || null), id);
      db.prepare('DELETE FROM jobs WHERE id=?').run(id);
    });
    tx();
    return { movedToDLQ: true };
  } else {
    const delaySec = Math.pow(cfgBase, attempts);
    db.prepare(`
      UPDATE jobs
      SET state='pending', attempts=?, run_at=?, locked_by=NULL, last_error=?, updated_at=?
      WHERE id=?
    `).run(attempts, secondsFromNow(delaySec), (lastError?.toString() || null), nowISO(), id);
    return { retryAt: secondsFromNow(delaySec) };
  }
}

export function listDLQ() {
  const db = getDB();
  return db.prepare('SELECT * FROM dlq ORDER BY failed_at DESC').all();
}

export function retryDLQ(id) {
  const db = getDB();
  const row = db.prepare('SELECT * FROM dlq WHERE id=?').get(id);
  if (!row) throw new Error(`DLQ job ${id} not found`);
  const tx = db.transaction(() => {
    db.prepare(`
      INSERT INTO jobs(id, command, state, attempts, max_retries, created_at, updated_at, run_at, locked_by, last_error)
      VALUES (?,?,?,?,?,?,?,?,NULL,NULL)
    `).run(row.id, row.command, 'pending', 0, row.max_retries, row.created_at, nowISO(), nowISO());
    db.prepare('DELETE FROM dlq WHERE id=?').run(id);
  });
  tx();
}

export function removeWorker(workerId) {
  const db = getDB();
  const tx = db.transaction(() => {
    const jobs = db.prepare('SELECT id FROM jobs WHERE locked_by=?').all(workerId);
    for (const j of jobs) {
      db.prepare(`
        UPDATE jobs SET state='pending', locked_by=NULL, run_at=?, updated_at=?
        WHERE id=?
      `).run(nowISO(), nowISO(), j.id);
    }
    db.prepare('DELETE FROM workers WHERE id=?').run(workerId);
  });
  tx();
}
