#!/usr/bin/env bash
# Start the Zengram "Shared Brain" stack locally: Postgres -> Ollama -> API.
# Safe to run repeatedly (idempotent).
#
# Ollama and the API are both LaunchAgents now, so they normally come up on
# their own at login and respawn if they crash (KeepAlive). This script is for
# the cases that don't: right after installing, or after a stop-brain.sh.
set -uo pipefail

AGENTS="$HOME/Library/LaunchAgents"
GUI="gui/$(id -u)"
export PATH="/opt/homebrew/opt/postgresql@17/bin:/opt/homebrew/bin:/Users/hosam/.local/bin:$PATH"

# Load a LaunchAgent if it isn't already loaded. bootstrap on an already-loaded
# job errors harmlessly, so check first rather than relying on the exit code.
ensure_agent() {
  local label="$1"
  if launchctl print "$GUI/$label" >/dev/null 2>&1; then
    return 0
  fi
  launchctl bootstrap "$GUI" "$AGENTS/$label.plist" >/dev/null 2>&1
}

echo "[1/3] Postgres…"
brew services start postgresql@17 >/dev/null 2>&1 || true
for i in $(seq 1 30); do pg_isready -h localhost -p 5432 >/dev/null 2>&1 && { echo "   ✅ postgres ready"; break; }; sleep 1; done

echo "[2/3] Ollama…"
if curl -s http://localhost:11434/api/tags >/dev/null 2>&1; then
  echo "   ✅ ollama already serving"
else
  # Do NOT `open -a Ollama` here — the desktop app binds the same port 11434
  # and would fight the com.ollama.serve agent.
  ensure_agent com.ollama.serve
  for i in $(seq 1 20); do curl -s http://localhost:11434/api/tags >/dev/null 2>&1 && { echo "   ✅ ollama up"; break; }; sleep 1; done
fi

echo "[3/3] Zengram API…"
if curl -s http://localhost:8084/health >/dev/null 2>&1; then
  echo "   ✅ API already running"
else
  ensure_agent com.zengram.api
  for i in $(seq 1 30); do curl -s http://localhost:8084/health >/dev/null 2>&1 && { echo "   ✅ API up"; break; }; sleep 1; done
fi

echo ""
echo "Health:"
# /health returns 503 when a dependency is down, and names it in .detail —
# print the body either way rather than treating non-200 as "no response".
curl -s http://localhost:8084/health && echo "" || echo "   ❌ API not responding — check /tmp/zengram-api.log"
