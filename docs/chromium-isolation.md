# Checking Linux Chromium sandbox support (Docker)

The bridge runs under an unprivileged Docker account, with Linux capabilities dropped and no-new-privileges enabled. **The Docker Chromium wrapper disables Chromium's own sandbox.** The Docker boundary and Chromium's renderer sandbox protect against different risks. Do not assume that running non-root, using headless mode, or seeing `Seccomp: 2` proves the renderer sandbox is active.

To check whether your Docker host could run Chromium with its own Linux namespace and seccomp sandbox, use the following in a checkout matching an **already-built** image containing the probe:

```sh
sh scripts/probe-chromium-sandbox.sh chatgpt-web-bridge:local
```

This starts a separate short-lived container without networking, tokens, profile mounts, or ChatGPT access. It launches the system Chromium directly, verifies Chromium's reported namespace and seccomp protections, and renders a local fixture. It never switches the running bridge or retries with weaker protections.

* **0 / SUPPORTED ON THIS HOST:** sandboxed Chromium passed the fixture on this host. This does **not** enable it in the bridge or demonstrate support on other Docker/Unraid hosts.
* **77 / UNAVAILABLE:** Chromium explicitly reported that it could not initialize its sandbox under these constraints. Do not use privileged containers, add capabilities, relax seccomp, or change host permissions to force a pass.
* **Any other nonzero result:** the probe was inconclusive, the image was missing, or another failure occurred; do not treat this as evidence that the sandbox works.

Docker's [default seccomp profile](https://docs.docker.com/engine/security/seccomp/) restricts namespace operations. Chromium's [Linux sandbox documentation](https://chromium.googlesource.com/chromium/src/+/main/docs/linux/sandboxing.md) describes its separate isolation layers. A successful result on a CI runner cannot replace the same check on the intended host. If the required isolation is not possible under the host's existing policy and a renderer sandbox is a requirement, don't run untrusted browsing in this deployment; use a separately isolated, supported browser environment instead.
