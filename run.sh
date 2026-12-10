#!/usr/bin/env bash
# Sets up dependencies (first run only), builds the React UI if needed and starts Interview Copilot.
set -euo pipefail
cd "$(dirname "$0")"

if [ ! -d .venv ]; then
  python3 -m venv .venv
  .venv/bin/pip install -q -r requirements.txt
fi
[ -f .env ] || cp .env.example .env

# Use nvm's Node if npm isn't already on PATH.
if ! command -v npm >/dev/null 2>&1 && [ -s "$HOME/.nvm/nvm.sh" ]; then
  # shellcheck disable=SC1091
  . "$HOME/.nvm/nvm.sh" >/dev/null
fi

needs_build() {
  [ ! -f frontend/dist/index.html ] && return 0
  [ -n "$(find frontend/src frontend/index.html frontend/package.json -newer frontend/dist/index.html 2>/dev/null | head -1)" ]
}
if needs_build; then
  if ! command -v npm >/dev/null 2>&1; then
    echo "Node.js (npm) is required to build the UI: https://nodejs.org" >&2
    exit 1
  fi
  [ -d frontend/node_modules ] || (cd frontend && npm install --silent)
  echo "Building the React UI…"
  (cd frontend && npm run build --silent)
fi

PORT="$(grep -E '^PORT=' .env | cut -d= -f2 || true)"
PORT="${PORT:-8000}"
echo "Interview Copilot running at http://localhost:${PORT}  (open it in Chrome)"
exec .venv/bin/uvicorn server.main:app --host 127.0.0.1 --port "${PORT}"
