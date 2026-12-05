# Use ChatGPT Web from Hermes and OpenCode

This experimental compatibility provider lets Hermes Agent and OpenCode **use
ChatGPT Web as a model backend**. It is not a UI for their existing sessions.
The Codex routes and launcher setup are unchanged.

## Start the bridge

1. Set up a signed-in browser using the upstream [README](../README.md). Use
   automatic browser mode, not Zero Risk. Browser-only mode is sufficient;
   the Codex MCP connector and tunnel aren't used by this endpoint. To test an
   existing install, use its current configuration and browser profile. Stop
   the running bridge cleanly before starting the patched server on the same port.
2. From the patched checkout with the Bun version in `package.json`:

   ```sh
   bun install --frozen-lockfile
   export CHATGPT_WEB_COMPAT_TOKEN="$(openssl rand -hex 32)"
   bun run start
   ```

   Save the token in your secret store and use the same value for the server and
   each client. This is a new bridge-only secret, **not** a ChatGPT credential or
   the launcher control token. Restart with the same secret for persistent configs.
3. In another shell with that variable available, list the model IDs:

   ```sh
   curl --fail-with-body -sS http://127.0.0.1:17841/compat/v1/models \
     -H "Authorization: Bearer $CHATGPT_WEB_COMPAT_TOKEN"
   ```

   Use an exact ID from that list in the samples below. Edit the port if you
   changed the upstream default. If the route returns 404, check that the patched
   server was launched with the variable set. A 401 means the client token differs.

## Hermes Agent

Merge this into the existing `config.yaml` rather than replacing it. Put
`CHATGPT_WEB_COMPAT_TOKEN` in the Hermes process environment, or in its
`~/.hermes/.env` file on a default install.

```yaml
providers:
  chatgpt-web-bridge:
    name: ChatGPT Web Bridge
    api: http://127.0.0.1:17841/compat/v1
    key_env: CHATGPT_WEB_COMPAT_TOKEN
    transport: chat_completions
    default_model: chatgpt-web/gpt-6.2-sol
```

Choose the provider via `hermes model` or test without replacing your default:

```sh
hermes chat --provider custom:chatgpt-web-bridge --model chatgpt-web/gpt-6.2-sol
```

See [Hermes custom providers](https://hermes-agent.nousresearch.com/docs/integrations/providers#named-custom-providers).

## OpenCode

For OpenCode 1.x using the `provider` schema, merge this provider into a
disposable project's `opencode.json`. For OpenCode builds using the newer
`providers` schema, see the second example.

```json
{
  "$schema": "https://opencode.ai/config.json",
  "provider": {
    "chatgpt-web-bridge": {
      "npm": "@ai-sdk/openai-compatible",
      "name": "ChatGPT Web Bridge",
      "options": {
        "baseURL": "http://127.0.0.1:17841/compat/v1",
        "apiKey": "{env:CHATGPT_WEB_COMPAT_TOKEN}"
      },
      "models": {
        "chatgpt-web/gpt-6.2-sol": { "name": "ChatGPT Web Sol", "limit": { "context": 32000, "output": 4000 } }
      }
    }
  }
}
```

With the newer [OpenCode provider schema](https://opencode.ai/docs/providers):

```json
{
  "$schema": "https://opencode.ai/config.json",
  "providers": {
    "chatgpt-web-bridge": {
      "name": "ChatGPT Web Bridge",
      "env": ["CHATGPT_WEB_COMPAT_TOKEN"],
      "package": "@opencode/ai/providers/openai-compatible",
      "settings": {
        "baseURL": "http://127.0.0.1:17841/compat/v1"
      },
      "models": {
        "chatgpt-web/gpt-6.2-sol": { "name": "ChatGPT Web Sol" }
      }
    }
  }
}
```

Use `/models` to try it without changing your default model. Grant only the
permissions needed for a disposable project. Start with “Read README.md and
tell me its first heading” and verify that the client actually ran the read tool.

## If Hermes runs in Docker on Unraid

The configured address has to work **from inside the Hermes container**.
`127.0.0.1` there isn't the Mac. Start by testing OpenCode on the browser host;
for Hermes, add a private network path that can forward to the bridge's loopback
listener (for example an authenticated SSH tunnel within a reachable private
network). Without that path the Unraid deployment cannot use a bridge on the Mac.
Do not expose or forward the entire upstream listener to the internet; its
original Codex routes aren't protected by the compatibility token. If using a
reverse proxy, explicitly allowlist only the two `/compat/v1/` endpoints and
retain the bearer requirement.

## What this first version does and doesn't do

- Supports an authenticated model list, streaming and non-streaming chat,
  text and inline user images, and client-side function call/result history.
- For tool turns the browser returns structured JSON, which is buffered before
  any tool suggestions are emitted. Hermes or OpenCode validates the arguments,
  applies its own permission policy, and executes calls. The bridge does not
  execute shell or file operations, connect the Codex MCP tools, or auto-approve
  requests. Do not point it at a client with broad automatic tool approvals.
- The client resends conversation history. Each API call uses a new browser
  conversation; there is no remote session resume or claim of long-context
  reliability. Structured tool calls can fail if the Web model doesn't return
  valid JSON. Custom response formats, hosted tools, remote image URLs,
  multiple choices, and exact API sampling/token limits are not supported.
- Requests use the signed-in ChatGPT account and send the selected client's
  history and tool results to ChatGPT Web. This isn't local inference.
  Browser UI changes and account limits still apply.
