#!/usr/bin/env bash
# Deploy Cyber Roadmap to the docker server and publish it through the edge proxy
# as https://roadmap.lan.mmind.network.
#
#   bash scripts/deploy.sh
#
# Uses the `dockerserv` ssh alias. The app has no secrets, so nothing comes from
# Key Vault. No DNS step: *.lan.mmind.network already resolves to the server.
#
# It touches three things on the server and nothing else: ~/ms_cyber_roadmaps, the `roadmap`
# compose project, and one marked block in ~/edge/Caddyfile (added only if missing,
# validated before and after, with a dated backup beside it).
set -euo pipefail

HOST="${HOST:-dockerserv}"
REMOTE_DIR="${REMOTE_DIR:-/home/brandon/ms_cyber_roadmaps}"
PROJECT_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
remote() { ssh -o BatchMode=yes -o ConnectTimeout=15 "$HOST" "$@"; }

echo "==> syncing project files to $HOST:$REMOTE_DIR"
remote "mkdir -p '$REMOTE_DIR'"
tar -C "$PROJECT_ROOT" --exclude=.git --exclude=.claude --exclude=data --exclude=.wrangler --exclude='.env*' -czf - . \
  | remote "tar -C '$REMOTE_DIR' -xzf -"

echo "==> docker compose build (pulling the current base image) and up"
remote "cd '$REMOTE_DIR' && docker compose build --pull && docker compose up -d"

echo "==> edge proxy entry"
remote "bash -s" <<'REMOTE'
set -euo pipefail
CF="$HOME/edge/Caddyfile"
SNIPPET="$HOME/ms_cyber_roadmaps/caddy/roadmap.caddy.snippet"
if grep -q '^roadmap.lan\.mmind\.network' "$CF"; then
  echo "    block already present, left as is"
  exit 0
fi
# Validate the candidate inside the proxy container before the live file changes:
# a bad Caddyfile would take down every site.
{ cat "$CF"; echo; cat "$SNIPPET"; } \
  | docker exec -i edge caddy validate --adapter caddyfile --config /dev/stdin >/dev/null 2>&1 \
  || { echo "    candidate Caddyfile failed validation; live file untouched"; exit 1; }
BAK="$CF.bak.$(date +%Y%m%d-%H%M%S)"
cp -p "$CF" "$BAK"
# Append in place: the file is bind-mounted into the container by inode.
{ echo; cat "$SNIPPET"; } >> "$CF"
if docker exec edge caddy validate --config /etc/caddy/Caddyfile >/dev/null 2>&1; then
  docker exec edge caddy reload --config /etc/caddy/Caddyfile >/dev/null 2>&1
  echo "    block added and proxy reloaded (backup: $BAK)"
else
  cat "$BAK" > "$CF"
  echo "    live Caddyfile failed validation; restored from $BAK, proxy not reloaded"
  exit 1
fi
REMOTE

echo "==> container status"
remote "cd '$REMOTE_DIR' && docker compose ps --format '  {{.Name}}  {{.Status}}'"
echo
echo "Done. https://roadmap.lan.mmind.network"
