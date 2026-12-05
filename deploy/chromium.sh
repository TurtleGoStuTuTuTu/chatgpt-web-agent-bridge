#!/bin/sh
# The dedicated non-root container is the browser isolation boundary.
exec /usr/bin/chromium --no-sandbox --password-store=basic "$@"
