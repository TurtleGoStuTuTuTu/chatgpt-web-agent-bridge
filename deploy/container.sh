#!/bin/sh
set -eu
umask 077
if [ "${1:-serve}" = login ]; then
  unset CHATGPT_WEB_OPERATOR_PASSWORD CHATGPT_WEB_COMPAT_TOKEN CHATGPT_WEB_CODEX_TOKEN CHATGPT_WEB_MCP_TUNNEL_ID
  : "${VNC_PASSWORD:?Set an 8-character temporary VNC_PASSWORD}"
  if [ "${#VNC_PASSWORD}" -ne 8 ]; then
    echo 'VNC_PASSWORD must be exactly 8 characters (traditional VNC limit).' >&2
    exit 2
  fi
  passfile="$(mktemp)"
  trap 'rm -f "$passfile"' EXIT
  x11vnc -storepasswd "$VNC_PASSWORD" "$passfile" >/dev/null
  unset VNC_PASSWORD
  VNC_PASSFILE="$passfile" bun /app/deploy/private-display.ts sh -eu -c '
    openbox >/tmp/login-window-manager.log 2>&1 &
    x11vnc -display "$DISPLAY" -rfbport 5900 -rfbauth "$VNC_PASSFILE" -forever -nevershared >/tmp/login-vnc.log 2>&1 &
    vnc_pid=$!
    trap "kill $vnc_pid 2>/dev/null || true" EXIT
    bun /app/deploy/docker-host.ts --login
  '
elif [ "${CHATGPT_WEB_OPERATOR_CONSOLE:-0}" = 1 ]; then
  unset VNC_PASSWORD VNC_PASSFILE
  exec bun /app/deploy/private-display.ts sh /app/deploy/operator-console.sh
elif [ "${CHATGPT_WEB_OPERATOR_CONSOLE:-0}" = 0 ]; then
  unset CHATGPT_WEB_OPERATOR_PASSWORD
  unset VNC_PASSWORD VNC_PASSFILE
  exec bun /app/deploy/private-display.ts bun /app/deploy/docker-host.ts
else
  echo 'CHATGPT_WEB_OPERATOR_CONSOLE must be 0 or 1.' >&2
  exit 2
fi
