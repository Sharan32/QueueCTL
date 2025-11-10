🧩 QueueCTL — CLI-Based Background Job Queue (Node.js)

A minimal, production-grade background job queue system built in Node.js, featuring:

CLI-controlled workers

Persistent storage (SQLite)

Automatic retries with exponential backoff

Dead Letter Queue (DLQ) for permanently failed jobs

Graceful shutdown & configuration management

📗 1. Setup Instructions
Requirements

Node.js (v18+)

npm

Installation
git clone <YOUR_GITHUB_REPO_URL>
cd queuectl-node
npm install
chmod +x bin/queuectl.js

Running Example
node bin/queuectl.js enqueue '{"command":"echo Hello World"}'
node bin/queuectl.js worker start --count 2


Data is stored persistently at:

./.queuectl/queue.db


You can change it with:

export QUEUECTL_DATA_DIR=/path/to/data

📘 2. Usage Examples
🧱 Enqueue a Job
node bin/queuectl.js enqueue '{"id":"job1","command":"echo Hello Queue"}'

⚙️ Start and Stop Workers
# Start 3 workers (foreground)
node bin/queuectl.js worker start --count 3

# Gracefully stop workers
node bin/queuectl.js worker stop

📊 View Job Status
node bin/queuectl.js status


Example Output

Job states:
  pending   : 0
  processing: 0
  completed : 3
  failed    : 0
  dead      : 2

Workers:
  worker-1 pid=12100 status=idle heartbeat=2025-11-10T07:09:00Z

🧾 List Jobs
node bin/queuectl.js list --state completed

🧩 Dead Letter Queue (DLQ)
node bin/queuectl.js dlq list
node bin/queuectl.js dlq retry <jobId>

🔧 Configuration
node bin/queuectl.js config get
node bin/queuectl.js config set max_retries 3
node bin/queuectl.js config set backoff_base 2
node bin/queuectl.js config set job_timeout_ms 60000

🧠 3. Architecture Overview
Core Components
Component	Description
jobs table	Stores all jobs and their states (pending, processing, completed, failed)
workers table	Tracks active worker processes and heartbeats
dlq table	Holds permanently failed jobs
config table	Stores runtime configuration (retry count, backoff base, timeout)
Job Lifecycle

Enqueue → A job enters the queue as pending.

Claim → A worker atomically locks a pending job and marks it processing.

Execution → The worker spawns a subprocess to run the job command.

Success → mark completed.

Failure → increment attempts and schedule retry using exponential backoff (delay = base ^ attempts).

DLQ → If a job exceeds max_retries, it is moved to the dlq table.

Retry from DLQ → The user can re-enqueue the job manually via CLI.

Graceful Shutdown → worker stop signals all workers; they complete current jobs before stopping.

Persistence & Concurrency

All data persisted in SQLite (WAL mode) → safe across restarts.

Workers claim jobs with an atomic transaction to prevent duplicates.

Configurations stored in DB (no hardcoded constants).

⚖️ 4. Assumptions & Trade-offs
Aspect	Decision
Database	SQLite chosen for simplicity and durability on a single machine.
Concurrency	One master process manages multiple workers (safe via PID file).
Backoff Formula	delay = backoff_base ^ attempts, configurable via CLI.
Logging	Suppressed in CLI for clarity; can easily be extended to write logs per job.
Scope	Designed for local CLI environments; distributed mode out of scope.
Default Config	Inserted automatically if not present: retries=3, backoff=2, timeout=60s.
🧪 5. Testing Instructions
✅ Automated Demo Script
bash scripts/test.sh


It performs:

Sets configuration values

Enqueues a success job & a failing job

Starts workers

Waits for retries → DLQ

Stops workers

Lists jobs and DLQ

Retries DLQ jobs

Restarts worker to confirm persistence

🧩 Manual Verification
✅ 1. Successful Job
node bin/queuectl.js enqueue '{"command":"echo Hello"}'
node bin/queuectl.js worker start --count 1


→ Job completes successfully.

🔁 2. Retry & DLQ
node bin/queuectl.js enqueue '{"id":"bad1","command":"bash -c \"exit 2\"","max_retries":2}'
node bin/queuectl.js dlq list


→ Retries with exponential backoff, then moves to DLQ.

⚠️ 3. Invalid Command
node bin/queuectl.js enqueue '{"id":"bad-cmd","command":"foobar-not-a-command","max_retries":1}'
node bin/queuectl.js dlq list

⏱️ 4. Timeout Handling
node bin/queuectl.js config set job_timeout_ms 1000
node bin/queuectl.js enqueue '{"id":"timeout1","command":"sleep 5"}'

🔄 5. Persistence Test
node bin/queuectl.js worker stop
node bin/queuectl.js worker start --count 1
node bin/queuectl.js status


→ All jobs and states still present after restart.





DEMO Drive Link
https://drive.google.com/drive/folders/1B1LYbzlgOqjq9z90wFVAFR6YHb4HF7Jg?usp=sharing
