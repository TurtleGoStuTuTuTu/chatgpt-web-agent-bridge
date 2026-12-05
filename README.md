# ChatGPT Web Agent Bridge

Use the ChatGPT Web models available to your account as a provider for **Hermes Agent**, **OpenCode**, and **Codex**. The bridge runs alongside a signed-in Chromium session and can be hosted in Docker on Unraid, without a Mac on the network.

This is an experimental, unofficial integration. ChatGPT still runs online and account limits still apply.

## Get started

Already installed? [Update your Unraid container](docs/unraid.md#update-an-existing-unraid-container).

1. Start with the [Unraid Docker guide](docs/unraid.md). Use the native Unraid template and a prebuilt image when available, or follow the source-build option.
2. Use the [Hermes and OpenCode configuration examples](docs/hermes-opencode.md#connect-to-the-unraid-bridge) to add the bridge without changing your default model. If the client and bridge share a trusted custom Docker network on Unraid, use `http://chatgpt-web-bridge:17842/compat/v1`. The template does not expose the API on your LAN IP.
3. Test a simple prompt, then a read-only tool call in a disposable workspace. For Codex on another machine, follow the [Codex CLI relay instructions](docs/unraid.md#codex-cli).

| Client | Interface | Tool support |
| --- | --- | --- |
| Hermes Agent | Authenticated Chat Completions | Hermes decides which proposed calls it can execute. |
| OpenCode | Authenticated Chat Completions | OpenCode handles tool calls and permissions. |
| Codex CLI | Responses through a private relay | Browser-only by default. Enable the [optional full MCP harness](docs/unraid.md#optional-codex-mcp-harness) to use tools from the current Codex task. |

Hermes and OpenCode can connect directly from a trusted Docker network. For clients on a different machine, use [Tailscale Serve](docs/unraid.md#tailscale-https-optional) or an SSH tunnel. Don't publish the bridge, its browser session, or its tokens on the public internet.

## Web models and reasoning effort

For Hermes and OpenCode, use a model ID returned by the bridge's
`GET /compat/v1/models` for the signed-in browser account. That endpoint lists
model IDs, not their supported efforts. Availability depends on the Web model
options the bridge detects for that account, not just the subscription name.

| Web model | Supported effort values | Account requirement |
| --- | --- | --- |
| Luna (`chatgpt-web/gpt-5.6-luna`) | `low` (ordinary), `medium` (Think) | Listed when Sol isn't detected |
| GPT-6.2, 6 or 5.6 Sol Instant (e.g. `chatgpt-web/gpt-6.2-sol-instant`) | `low` only | Sol detected |
| GPT-6.2, 6 or 5.6 Sol (e.g. `chatgpt-web/gpt-6.2-sol`) | `medium`, `high`; `xhigh` only if Extra High is detected | Sol detected |
| GPT-6 Pro or GPT-5.6 Pro (`chatgpt-web/gpt-6-pro` or `chatgpt-web/gpt-5.6-pro`) | `max` only | Sol and Pro detected |

`max` is not an option on regular Sol, even when Pro is available. In Hermes,
use `/reasoning low` for Instant, or `/reasoning high` or `/reasoning medium`
for regular Sol. These commands change the current session, not your global
default. [Provider setup](docs/hermes-opencode.md#connect-to-the-unraid-bridge)

## Verification

Protocol and gateway tests cover streaming, tool-call round trips with a mocked browser, and access controls. The Docker CI workflow builds the image and opens a local Chromium fixture without account credentials. That smoke test does not verify a signed-in ChatGPT session or a live Unraid deployment.

## Upstream updates

The fork includes a [weekly GitHub workflow](.github/workflows/fork-upstream-sync.yml) that proposes upstream changes in a review PR. It does not merge changes or deploy them to Unraid. See [how to enable and use it](docs/unraid.md#keep-a-real-fork-current-without-auto-deploying).

## Credits and license

Based on [miuuyy/codex-chatgpt-web](https://github.com/miuuyy/codex-chatgpt-web). The original project is credited under the [MIT license](LICENSE). This fork is independent and is not affiliated with OpenAI.
