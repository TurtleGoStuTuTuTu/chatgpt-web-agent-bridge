# Host the bridge and browser on Unraid

This is an experimental, source-build deployment. It runs the signed-in
Chromium browser and the Bun bridge together in Docker. It does **not** need
your Mac, a desktop launcher, an OpenAI tunnel, or Codex installed in the
container. ChatGPT inference still happens online. Browser automation can
break if the Web UI or sign-in flow changes.

The gateway accepts only two kinds of access:

| Client | Address | Authentication |
| --- | --- | --- |
| Hermes or OpenCode on the shared Docker network | `http://chatgpt-web-bridge:17842/compat/v1` | Shared compatibility bearer token |
| Hermes or OpenCode directly on Unraid | `http://127.0.0.1:17842/compat/v1` | Shared compatibility bearer token |
| OpenCode or Hermes on your tailnet | `https://<unraid-name>.<tailnet>.ts.net:8443/compat/v1` | Tailscale Serve and compatibility bearer token |
| OpenCode on another machine | `http://127.0.0.1:17842/compat/v1` after SSH forwarding | SSH and compatibility bearer token |
| Codex on another machine | `http://127.0.0.1:17841/v1` through its own relay | Tailscale HTTPS or SSH, separate gateway token, and existing Codex login |

Do **not** forward either port to the public internet. A compatibility
token can use your signed-in browser. Keep the Docker network limited to
trusted agents, and use Tailscale HTTPS or SSH for cross-machine traffic. The
raw upstream port and the admin routes aren't exposed by this gateway.
Docker releases before 28 can expose localhost-published ports to devices
on the same L2 network. Check your Docker version; on older engines put
the host behind appropriate firewall or network isolation before enabling
the temporary VNC service. See [Docker's publishing documentation](https://docs.docker.com/engine/network/port-publishing/).

## Unraid setup

1. Install or enable Docker Compose v2 (Unraid does not include Compose
   natively), then clone your fork on Unraid. Run the commands below from
   the patched checkout. See [Unraid container documentation](https://docs.unraid.net/unraid-os/using-unraid-to/run-docker-containers/overview/).
2. Create an appdata directory owned by the non-root UID/GID configured in
   Compose. This is a fresh directory, not your Mac's launcher profile.
   Example for UID/GID 1000 (adjust to your installation):

   ```sh
   install -d -m 0700 -o 1000 -g 1000 /mnt/user/appdata/chatgpt-web-bridge
   docker network inspect agent-net >/dev/null 2>&1 || docker network create agent-net
   umask 077
   printf 'CHATGPT_WEB_COMPAT_TOKEN=%s\nCHATGPT_WEB_CODEX_TOKEN=%s\n' \
     "$(openssl rand -hex 32)" "$(openssl rand -hex 32)" > .env
   ```

   Run the `.env` command only once. Omit the Codex token from `.env` to
   leave Codex gateway routes disabled. Optional values: `BRIDGE_APPDATA`,
   `BRIDGE_UID`, `BRIDGE_GID`, `BRIDGE_NETWORK`. Keep `.env` out of Git and
   never commit or share the signed-in browser state in appdata.
3. Start the **temporary login container**, not the API server:

   ```sh
   export VNC_PASSWORD="$(openssl rand -hex 4)"
   printf 'Temporary VNC password: %s\n' "$VNC_PASSWORD"
   docker compose --profile login run --build --rm --service-ports browser-login
   unset VNC_PASSWORD
   ```

   From a trusted workstation, run `ssh -N -L 5900:127.0.0.1:5900 USER@UNRAID`,
   open your VNC client to `127.0.0.1:5900`, and enter the temporary password.
   Sign in directly to ChatGPT in the Chromium window. If asked to verify,
   do so yourself. Once the composer is visible, quit the dedicated Chromium
   window from its menu. The login command then opens its own verification
   window and saves browser state and account model capabilities. Let it finish;
   the login container exits and VNC goes away. Browser isolation here is the
   dedicated non-root container; Chromium's process sandbox is disabled for
   Docker compatibility. Mount only this appdata directory and never mount
   the Docker socket or any unrelated shares.
4. Start the API container:

   ```sh
   docker compose up -d --build chatgpt-web-bridge
   docker compose logs --tail=40 chatgpt-web-bridge
   set -a; . ./.env; set +a
   curl --fail-with-body -sS http://127.0.0.1:17842/compat/v1/models \
     -H "Authorization: Bearer $CHATGPT_WEB_COMPAT_TOKEN"
   ```

   Use a returned model ID. The model list checks gateway access, not whether
   ChatGPT is still signed in. Test a real prompt next. If the session expires,
   stop the API container before repeating the login step on the same appdata.

For Hermes and OpenCode containers, use the existing trusted user-defined
bridge network or add both containers to `agent-net`. Configure that network in
their templates or Compose files so recreation does not lose it. A host-network
container uses Unraid's loopback address instead. See the [client configs](hermes-opencode.md)
for exact provider fields.

## Tailscale HTTPS (optional)

This uses the [Tailscale plugin on the Unraid host](https://docs.unraid.net/unraid-os/system-administration/secure-your-server/tailscale/).
It needs no extra container, Tailscale auth key, subnet router, or router port
forward. Leave Docker publishing the bridge to `127.0.0.1:17842`; Serve
proxies to that loopback address over private tailnet HTTPS.

1. Connect Unraid and your remote clients to the same tailnet. Enable MagicDNS
   and HTTPS certificates if Tailscale prompts you. The HTTPS certificate's
   device hostname is recorded in public certificate transparency logs;
   that does not make the service public.
2. Start the bridge container, then run from this checkout on Unraid:

   ```sh
   sh deploy/tailscale-serve.sh status
   sh deploy/tailscale-serve.sh up
   ```

   Port `8443` is the default; the helper refuses to take over an existing
   Serve or Funnel listener. Set `TAILSCALE_BRIDGE_PORT` for another HTTPS port
   if needed. The helper requires the running Compose bridge container for
   reading the Serve status. It starts **Serve**, never Funnel. Do not expose
   the API or browser login with Funnel.
3. Copy the HTTPS URL printed by Serve. In your Tailscale access rules, allow
   only your intended devices or users to reach that Unraid port. The gateway
   still requires its existing token; it does not use or forward tailnet
   identity headers. For Hermes or OpenCode on another machine, add
   `/compat/v1` to the URL and use the compatibility bearer token. Example:

   ```sh
   curl --fail-with-body -sS "https://<unraid-name>.<tailnet>.ts.net:8443/compat/v1/models" \
     -H "Authorization: Bearer $CHATGPT_WEB_COMPAT_TOKEN"
   ```

   For Codex, use the same HTTPS origin **without** a path in the workstation
   relay, with its separate `CHATGPT_WEB_CODEX_TOKEN`. Then launch Codex as
   shown below. Local containers can keep their direct Docker-network URL.

To turn it off, run `sh deploy/tailscale-serve.sh down` while the bridge
container is running, with the same port choice. This only removes the dedicated
bridge mapping. Verify that `tailscale serve status` still shows the expected
configuration after a host reboot or plugin update. For more detail, see
[Tailscale Serve](https://tailscale.com/docs/reference/tailscale-cli/serve).

## Other machines

### OpenCode

Keep the SSH session open while using the provider:

```sh
ssh -N -L 17842:127.0.0.1:17842 USER@UNRAID
```

Use `http://127.0.0.1:17842/compat/v1` as the base URL and set
`CHATGPT_WEB_COMPAT_TOKEN` on that machine. Point to another local port if
17842 is already in use.

### Codex CLI

Use the [Tailscale HTTPS origin](#tailscale-https-optional) or the same SSH forward. On that workstation, from the fork checkout, run
the loopback relay with **the separate Codex token** supplied from your
secret store. It preserves your workstation's Codex Authorization header.

```sh
# Replace the origin with your Serve URL when using Tailscale.
CHATGPT_WEB_UNRAID_URL=http://127.0.0.1:17842 bun run deploy/codex-relay.ts
# In a separate terminal, using your usual Codex login:
codex -c 'openai_base_url="http://127.0.0.1:17841/v1"'
```

Try a Web model in a fresh task. Browser-only mode does not expose native
Codex local tools to the browser; the upstream full Codex MCP harness and
Desktop automation are **not** part of this Docker setup. The relay covers the
HTTP model/coding routes, not voice, WebSocket passthrough, or launcher admin
calls. The live native Codex catalog and CLI still need verification with your
account. Stop any existing local bridge occupying port 17841 before running
the relay, or change the relay port and use the matching CLI option.

## Keep a real fork current without auto-deploying

1. Fork [the upstream repository](https://github.com/miuuyy/codex-chatgpt-web)
   into your account. Apply the supplied patch series on its named upstream
   base, then push the resulting branch as a PR to your own default branch.
   If your fork already advanced beyond the base, merge its default branch
   into the integration branch first. Never force-push your default branch.
2. Once merged, enable Actions on your fork. If you want automatic review PRs,
   enable GitHub's [Actions pull-request permission](https://docs.github.com/en/repositories/managing-your-repositorys-settings-and-features/enabling-features-for-your-repository/managing-github-actions-settings-for-a-repository).
   Run **Review upstream updates** once manually. It then checks weekly,
   proposes a clean merge on `sync/upstream`, and stops on conflicts or upstream
   workflow changes. Review the changes and require passing checks before
   merging; a PR created by the built-in token may require manual approval
   or a manual CI run. Do not auto-merge or deploy this branch.
3. After merging and reviewing, on Unraid run `git pull --ff-only` and
   `docker compose up -d --build chatgpt-web-bridge`. Keep the prior Git SHA
   and image available for rollback. Review upstream changes that affect
   login, authorization, and browser access before rebuilding.

For a manual sync when the workflow stops, add the upstream remote, fetch,
merge `upstream/main` on a separate branch, then push that branch and open a
PR. See [GitHub's fork sync guide](https://docs.github.com/en/pull-requests/how-tos/work-with-forks/syncing-a-fork).

## Verification scope

The localhost gateway tests exercise HTTP authorization, allowlisting, query
and body forwarding, and Codex bearer preservation. The Docker build,
interactive Chromium sign-in, and deployment on Unraid need a smoke test on a
Docker host before relying on this. The upstream-managed Chromium path is not
the same as the Electron launcher, and no signed-in test was performed.
The included Docker CI job builds the image and opens a local Chromium fixture
without accessing an account.
