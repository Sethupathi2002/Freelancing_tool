#!/bin/zsh
# Double-click this file in Finder to start Postgres + backend + frontend together.
# Close this Terminal window (or press Ctrl+C) to stop everything.

set -e
cd "$(dirname "$0")"

PIDS=()
cleanup() {
  echo "\nStopping..."
  for pid in "${PIDS[@]}"; do
    kill "$pid" 2>/dev/null
  done
  wait 2>/dev/null
}
trap cleanup EXIT INT TERM

echo "==> Starting Postgres (docker compose)..."
(cd backend && docker compose up -d)

echo "==> Starting backend (FastAPI on :8000)..."
(
  cd backend
  source .venv/bin/activate
  exec uvicorn app.main:app --reload --port 8000
) &
PIDS+=($!)

echo "==> Starting frontend (Next.js on :3000)..."
(
  cd frontend
  exec npm run dev
) &
PIDS+=($!)

sleep 3
open "http://localhost:3000" 2>/dev/null

echo "\nBoth are running. Backend: http://localhost:8000  Frontend: http://localhost:3000"
echo "Press Ctrl+C or close this window to stop.\n"

wait
