#!/usr/bin/env bash
set -euo pipefail

echo "Cleaning previous state..."
rm -rf .queuectl || true

echo "Installing deps..."
npm install > /dev/null

echo "Setting config (max_retries=2 backoff_base=2)"
node bin/queuectl.js config set max_retries 2
node bin/queuectl.js config set backoff_base 2

echo "Enqueue a success job..."
node bin/queuectl.js enqueue '{"id":"ok1","command":"node -e \"process.exit(0)\""}'

echo "Enqueue a failing job (will go to DLQ after retries)..."
node bin/queuectl.js enqueue '{"id":"bad1","command":"bash -c \"exit 2\"","max_retries":2}'

echo "Start 2 workers in foreground (press Ctrl+C to stop manually if you run this step alone)..."
(node bin/queuectl.js worker start --count 2 & echo $! > .queuectl/run.pid) &
sleep 1

echo "Status while working..."
node bin/queuectl.js status

echo "Wait for retries..."
sleep 8

echo "Stop workers..."
node bin/queuectl.js worker stop || true
sleep 1

echo "Final status:"
node bin/queuectl.js status

echo "List completed:"
node bin/queuectl.js list --state completed

echo "List DLQ:"
node bin/queuectl.js dlq list

echo "Retry DLQ job bad1:"
node bin/queuectl.js dlq retry bad1

echo "Start a single worker to process retried job..."
node bin/queuectl.js worker start --count 1 &
sleep 2
node bin/queuectl.js worker stop || true
sleep 1

echo "Completed after retry:"
node bin/queuectl.js list --state completed

echo "Done."
