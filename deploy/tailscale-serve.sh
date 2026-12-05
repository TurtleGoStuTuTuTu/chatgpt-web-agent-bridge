#!/bin/sh
# Run this on the Unraid host, in the directory containing compose.yaml.
set -eu
action="${1:-status}"
port="${TAILSCALE_BRIDGE_PORT:-8443}"
target="http://127.0.0.1:17842"
case "$action" in
  status) exec tailscale serve status ;;
  up|down) ;;
  *) echo "Usage: sh deploy/tailscale-serve.sh [status|up|down]" >&2; exit 2 ;;
esac
# Use the deployed container's Bun binary to inspect structured host Serve
# state. Fail closed if the container is down or the status cannot be read.
state_json="$(tailscale serve status --json)"
state="$(printf '%s' "$state_json" | docker compose exec -T chatgpt-web-bridge \
  bun /app/deploy/tailscale-status.ts "$port")"
case "$state:$action" in
  free:up) exec tailscale serve --bg --https="$port" "$target" ;;
  bridge:down) exec tailscale serve --bg --https="$port" "$target" off ;;
  bridge:up) exec tailscale serve status ;;
  free:down) echo "No bridge Serve listener is configured on port $port." ;;
  *) echo "Port $port already has another Serve or Funnel configuration; refusing to change it." >&2; exit 1 ;;
esac
