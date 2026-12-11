#!/bin/sh
set -eu
# Never mounts the bridge profile, passes credentials, or contacts a registry.
# Use an already-built image containing /app/deploy/chromium-isolation-probe.ts.
image=${1:-chatgpt-web-bridge:ci}
exec docker run --rm --init --pull never --network none --cap-drop ALL \
  --security-opt no-new-privileges:true --user 1000:1000 --shm-size 1g \
  --env HOME=/tmp --entrypoint bun "$image" /app/deploy/chromium-isolation-probe.ts
