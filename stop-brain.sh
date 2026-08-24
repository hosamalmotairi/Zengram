#!/usr/bin/env bash
# Stop the Zengram API (leaves Postgres + Ollama running).
# Pass --all to also stop Ollama and Postgres.
#
# The API and Ollama run as KeepAlive LaunchAgents: plain `kill` is pointless
# because launchd respawns them within seconds. Unloading the agent is what
# actually stops them — start-brain.sh loads them back.
set -uo pipefail

GUI="gui/$(id -u)"

stop_agent() {
  local label="$1" friendly="$2"
  if launchctl print "$GUI/$label" >/dev/null 2>&1; then
    launchctl bootout "$GUI/$label" >/dev/null 2>&1
    echo "✅ stopped $friendly ($label)"
  else
    echo "$friendly was not running"
  fi
}

stop_agent com.zengram.api "Zengram API"

if [ "${1:-}" = "--all" ]; then
  stop_agent com.ollama.serve "Ollama"
  export PATH="/opt/homebrew/bin:$PATH"
  brew services stop postgresql@17 >/dev/null 2>&1 && echo "✅ stopped postgresql@17"
fi
