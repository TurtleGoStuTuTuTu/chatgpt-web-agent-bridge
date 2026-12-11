#!/bin/sh
set -eu
umask 077
if [ "${1:-serve}" = login ]; then
  : "${VNC_PASSWORD:?Set an 8-character temporary VNC_PASSWORD}"
  if [ "${#VNC_PASSWORD}" -ne 8 ]; then
    echo 'VNC_PASSWORD must be exactly 8 characters (traditional VNC limit).' >&2
    exit 2
  fi
  case "$VNC_PASSWORD" in
    *[[:cntrl:]]*) echo 'VNC_PASSWORD must not contain control characters.' >&2; exit 2 ;;
  esac
  unset login_vnc_secret
  login_vnc_secret=$VNC_PASSWORD
  unset VNC_PASSWORD
  passfile="$(mktemp)"
  trap 'rm -f "$passfile"' EXIT
  # With only a path, x11vnc reads password, verification, and confirmation on stdin.
  # Supply all three through the shell builtin; never put the password in a helper's argv.
  if ! printf '%s\n%s\ny\n' "$login_vnc_secret" "$login_vnc_secret" | x11vnc -storepasswd "$passfile" >/dev/null 2>&1; then
    echo 'Could not prepare the private VNC authentication file.' >&2
    exit 1
  fi
  unset login_vnc_secret
  [ "$(wc -c < "$passfile")" -eq 8 ] || { echo 'Invalid VNC authentication file.' >&2; exit 1; }
  VNC_PASSFILE="$passfile" xvfb-run -a -s "-screen 0 1440x1000x24 -nolisten tcp" sh -eu -c '
    openbox >/tmp/login-window-manager.log 2>&1 &
    x11vnc -display "$DISPLAY" -rfbport 5900 -rfbauth "$VNC_PASSFILE" -forever -nevershared >/tmp/login-vnc.log 2>&1 &
    vnc_pid=$!
    trap "kill $vnc_pid 2>/dev/null || true" EXIT
    bun /app/deploy/docker-host.ts --login
  '
else
  exec xvfb-run -a -s "-screen 0 1440x1000x24 -nolisten tcp" bun /app/deploy/docker-host.ts
fi
