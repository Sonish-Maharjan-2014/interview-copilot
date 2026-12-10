#!/usr/bin/env bash
# Sets up the virtualenv (first run only) and starts Interview Copilot on http://localhost:$PORT
set -euo pipefail
cd "$(dirname "$0")"
if [ ! -d .venv ]; then
  python3 -m venv .venv
  .venv/bin/pip install -q -r requirements.txt
fi
[ -f .env ] || cp .env.example .env
PORT="$(grep -E '^PORT=' .env | cut -d= -f2)"
PORT="${PORT:-8000}"
echo "Interview Copilot running at http://localhost:${PORT}  (open it in Chrome)"
exec .venv/bin/uvicorn server.main:app --host 127.0.0.1 --port "${PORT}"
