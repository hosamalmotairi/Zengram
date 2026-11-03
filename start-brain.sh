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
SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
export PATH="/opt/homebrew/opt/postgresql@17/bin:/opt/homebrew/bin:/usr/local/bin:/Users/hosam/.local/bin:$PATH"

# Load a LaunchAgent if it isn't already loaded. bootstrap on an already-loaded
# job errors harmlessly, so check first rather than relying on the exit code.
ensure_agent() {
  local label="$1"
  if launchctl print "$GUI/$label" >/dev/null 2>&1; then
    return 0
  fi
  # A disabled agent refuses bootstrap with a bare "Input/output error" — this is
  # what kept Ollama down 2026-10-30 → 11-04. Re-enable it rather than fail silently.
  if launchctl print-disabled "$GUI" 2>/dev/null | grep -q "\"$label\" => disabled"; then
    echo "   ⚠️  $label was disabled in launchd — re-enabling"
    launchctl enable "$GUI/$label"
  fi
  if ! launchctl bootstrap "$GUI" "$AGENTS/$label.plist" 2>/dev/null; then
    echo "   ❌ could not load $label (launchctl bootstrap failed)"
    return 1
  fi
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
  curl -s http://localhost:11434/api/tags >/dev/null 2>&1 || echo "   ❌ ollama not responding — check /tmp/ollama-serve.log"
fi

# The API refuses to start without its embedding model. The models were deleted
# from outside Ollama once (between 2026-10-20 and 10-30), so check rather than
# assume. Report only: pulling is a large download and stays a manual step.
EMBED_MODEL=$(grep -m1 '^OLLAMA_MODEL=' "$SCRIPT_DIR/api/.env" 2>/dev/null | cut -d= -f2)
EMBED_MODEL=${EMBED_MODEL:-bge-m3}
if ! ollama list 2>/dev/null | awk 'NR>1 {print $1}' | grep -qxE "${EMBED_MODEL}(:latest)?"; then
  echo "   ❌ embedding model '$EMBED_MODEL' is missing — the API cannot start without it"
  echo "      fix: ollama pull $EMBED_MODEL"
fi

echo "[3/3] Zengram API…"
if curl -s http://localhost:8084/health >/dev/null 2>&1; then
  echo "   ✅ API already running"
else
  ensure_agent com.zengram.api
  for i in $(seq 1 30); do curl -s http://localhost:8084/health >/dev/null 2>&1 && { echo "   ✅ API up"; break; }; sleep 1; done
  curl -s http://localhost:8084/health >/dev/null 2>&1 || echo "   ❌ API did not come up — last log line: $(tail -1 /tmp/zengram-api.log 2>/dev/null)"
fi

echo ""
echo "Health:"
# /health returns 503 when a dependency is down, and names it in .detail —
# print the body either way rather than treating non-200 as "no response".
curl -s http://localhost:8084/health && echo "" || echo "   ❌ API not responding — check /tmp/zengram-api.log"
