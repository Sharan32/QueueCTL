import { getDB, nowISO } from './db.js';
import { claimNextJob, completeJob, failJob } from './jobQueue.js';
import { v4 as uuidv4 } from 'uuid';
import { spawn } from 'child_process';
import fs from 'fs';
import path from 'path';
import { getConfig } from './config.js';

function sleep(ms) { return new Promise(res => setTimeout(res, ms)); }

// --- control files (PID + token separate) ---
function getControlDir() {
  const dir = path.join(process.cwd(), '.queuectl');
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
  return dir;
}
function getPidFilePath() {
  return path.join(getControlDir(), 'workers.pid');   // stores PID only
}
function getTokenFilePath() {
  return path.join(getControlDir(), 'workers.token'); // stores group token
}

function registerMasterPid() {
  fs.writeFileSync(getPidFilePath(), String(process.pid));
}
function unregisterMasterPid() {
  try { fs.rmSync(getPidFilePath()); } catch {}
  try { fs.rmSync(getTokenFilePath()); } catch {}
}

export async function startWorkers(count = 1) {
  const workerGroupId = uuidv4();
  registerMasterPid();

  let stopping = false;
  let shouldStop = false;

  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);

  function shutdown() {
    if (stopping) return;
    stopping = true;
    console.log('Graceful shutdown requested. Waiting for in-flight jobs to finish...');
    shouldStop = true;
  }

  fs.writeFileSync(getTokenFilePath(), workerGroupId);

  const workers = [];
  for (let i = 0; i < count; i++) {
    workers.push(runWorkerLoop(`${workerGroupId}-${i + 1}`, () => shouldStop));
  }

  await Promise.allSettled(workers);
  unregisterMasterPid();
}

export function stopWorkers() {
  const pidPath = getPidFilePath();
  if (!fs.existsSync(pidPath)) {
    console.log('No running workers found.');
    return;
  }
  try {
    const pid = Number(fs.readFileSync(pidPath, 'utf-8').trim());
    if (!Number.isFinite(pid)) throw new Error('Invalid PID in workers.pid');
    process.kill(pid, 'SIGTERM');
    console.log(`Sent stop signal to workers (pid ${pid}).`);
  } catch (e) {
    console.error('Failed to stop workers:', e.message);
  }
}

// Worker loop
async function runWorkerLoop(workerId, shouldStopFn) {
  const db = getDB();
  const insWorker = db.prepare(`
    INSERT INTO workers(id, pid, status, started_at, heartbeat_at)
    VALUES(?,?,?,?,?)
  `);
  const updBeat = db.prepare(`UPDATE workers SET heartbeat_at=?, status=? WHERE id=?`);
  const delWorker = db.prepare(`DELETE FROM workers WHERE id=?`);

  insWorker.run(workerId, process.pid, 'idle', nowISO(), nowISO());

  try {
    while (!shouldStopFn()) {
      updBeat.run(nowISO(), 'idle', workerId);

      const job = claimNextJob(workerId);
      if (!job) {
        await sleep(200);
        continue;
      }

      updBeat.run(nowISO(), 'processing', workerId);

      const timeoutMs = Number(getConfig('job_timeout_ms') || 60000);
      const result = await executeCommand(job.command, timeoutMs).catch(e => ({ code: -1, error: e }));

      if (result.code === 0) {
        completeJob(job.id);
      } else {
        await sleep(50);
        failJob(job.id, result.error || `Exit ${result.code}`);
      }
    }
  } finally {
    delWorker.run(workerId);
  }
}

function executeCommand(command, timeoutMs) {
  return new Promise((resolve, reject) => {
    const child = spawn(command, { shell: true, stdio: 'ignore', detached: false });

    let finished = false;
    const timer = setTimeout(() => {
      if (finished) return;
      finished = true;
      child.kill('SIGKILL');
      reject(new Error(`Timeout after ${timeoutMs}ms`));
    }, timeoutMs);

    child.on('exit', (code) => {
      if (finished) return;
      finished = true;
      clearTimeout(timer);
      if (code === 0) resolve({ code: 0 });
      else reject(new Error(`Process exited with code ${code}`));
    });

    child.on('error', (err) => {
      if (finished) return;
      finished = true;
      clearTimeout(timer);
      reject(err);
    });
  });
}
