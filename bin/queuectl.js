#!/usr/bin/env node
import { Command } from 'commander';
import chalk from 'chalk';

import { enqueue, listJobs, status as qStatus, listDLQ, retryDLQ } from '../src/jobQueue.js';
import { startWorkers, stopWorkers } from '../src/worker.js';
import { getAllConfig, setConfig } from '../src/config.js';
import { ensureDataDir } from '../src/db.js';

const program = new Command();
program
  .name('queuectl')
  .description('CLI-based background job queue with workers, retries, backoff, and DLQ')
  .version('1.0.0');

program
  .command('enqueue')
  .argument('<jobJson>', 'JSON job (at least: command)')
  .description('Add a new job to the queue')
  .action((jobJson) => {
    try {
      const job = JSON.parse(jobJson);
      if (!job.command) {
        console.error(chalk.red('Error: job.command is required'));
        process.exit(1);
      }
      const res = enqueue(job);
      console.log(chalk.green(`Enqueued job ${res.id}`));
    } catch (e) {
      console.error(chalk.red(`Failed to enqueue: ${e.message}`));
      process.exit(1);
    }
  });

program
  .command('worker')
  .argument('<op>', 'start|stop')
  .option('--count <n>', 'number of workers to start', '1')
  .description('Start or stop workers')
  .action(async (op, opts) => {
    if (op === 'start') {
      const n = Number(opts.count || 1);
      ensureDataDir();
      console.log(chalk.cyan(`Starting ${n} worker(s)... (Ctrl+C to stop)`));
      await startWorkers(n);
      console.log(chalk.cyan('Workers stopped.'));
    } else if (op === 'stop') {
      stopWorkers();
    } else {
      console.log('Usage: queuectl worker start --count <n> | queuectl worker stop');
    }
  });

program
  .command('status')
  .description('Show summary of all job states & active workers')
  .action(() => {
    const s = qStatus();
    console.log(chalk.bold('Job states:'));
    const states = ['pending','processing','completed','failed','dead'];
    for (const st of states) {
      const val = s.jobs[st] || 0;
      console.log(`  ${st.padEnd(10)}: ${val}`);
    }
    console.log(chalk.bold('\nWorkers:'));
    if (s.workers.length === 0) console.log('  (none)');
    for (const w of s.workers) {
      console.log(`  ${w.id} pid=${w.pid} status=${w.status} heartbeat=${w.heartbeat_at}`);
    }
  });

program
  .command('list')
  .option('--state <state>', 'pending|processing|completed|failed')
  .description('List jobs (optionally by state)')
  .action((opts) => {
    const rows = listJobs(opts.state);
    if (rows.length === 0) { console.log('(no jobs)'); return; }
    for (const r of rows) {
      console.log(`${r.id}  ${r.state}  attempts=${r.attempts}/${r.max_retries}  run_at=${r.run_at}  cmd="${r.command}"`);
    }
  });

program
  .command('dlq')
  .argument('[op]', 'list|retry')
  .argument('[jobId]', 'Job ID for retry')
  .description('Dead Letter Queue operations')
  .action((op, jobId) => {
    if (!op || op === 'list') {
      const rows = listDLQ();
      if (rows.length === 0) { console.log('(DLQ empty)'); return; }
      for (const r of rows) {
        console.log(`${r.id}  attempts=${r.attempts}/${r.max_retries}  failed_at=${r.failed_at}  last_error=${r.last_error}  cmd="${r.command}"`);
      }
    } else if (op === 'retry') {
      if (!jobId) {
        console.error('Usage: queuectl dlq retry <jobId>');
        process.exit(1);
      }
      try {
        retryDLQ(jobId);
        console.log(chalk.green(`DLQ job ${jobId} retried -> pending`));
      } catch (e) {
        console.error(chalk.red(e.message));
        process.exit(1);
      }
    } else {
      console.error('Unknown dlq op. Use: list | retry <jobId>');
      process.exit(1);
    }
  });

program
  .command('config')
  .argument('<op>', 'get|set')
  .argument('[key]', 'config key')
  .argument('[value]', 'value (when set)')
  .description('Manage configuration (max_retries, backoff_base, job_timeout_ms)')
  .action((op, key, value) => {
    if (op === 'get') {
      if (!key) {
        console.log(getAllConfig());
      } else {
        console.log(getAllConfig()[key]);
      }
    } else if (op === 'set') {
      if (!key || typeof value === 'undefined') {
        console.error('Usage: queuectl config set <key> <value>');
        process.exit(1);
      }
      setConfig(key, value);
      console.log(chalk.green(`Config ${key} set to ${value}`));
    } else {
      console.error('Use: queuectl config get [key] | queuectl config set <key> <value>');
    }
  });

program.parse(process.argv);
