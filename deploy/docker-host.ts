import { existsSync } from "node:fs";
import { browserLoginStateExists, loginToChatGpt } from "../src/browser-login";
import { defaultConfig, getConfigPath, loadConfig, saveConfig } from "../src/config";
import { startServer } from "../src/server";
import { gatewayRequest } from "./gateway";

function configForContainer() {
  const existing = existsSync(getConfigPath()) ? loadConfig() : defaultConfig("browser-only");
  if (existing.mode !== "browser-only" || existing.browserHost !== "managed-chrome"
    || existing.browserInteractionMode !== "automatic") {
    throw new Error("Use a fresh Docker-only appdata directory; do not mount a desktop launcher config");
  }
  return { ...existing, chromeExecutablePath: "/app/deploy/chromium.sh", headed: true };
}

if (import.meta.main) {
  const config = configForContainer();
  if (process.argv.includes("--login")) {
    const result = await loginToChatGpt(config);
    saveConfig({ ...config, solAvailable: result.solAvailable,
      extraHighAvailable: result.extraHighAvailable, proAvailable: result.proAvailable });
    console.log("Verified browser login and saved account capabilities.");
  } else {
    const compatToken = process.env.CHATGPT_WEB_COMPAT_TOKEN ?? "";
    const codexToken = process.env.CHATGPT_WEB_CODEX_TOKEN || undefined;
    if (compatToken.length < 32 || (codexToken !== undefined && (codexToken.length < 32 || codexToken === compatToken))) {
      throw new Error("Set a random compatibility token of 32+ characters; optional Codex token must be equally strong and different.");
    }
    if (!existsSync(getConfigPath()) || !browserLoginStateExists(config)) {
      throw new Error("Complete interactive browser sign-in before starting the API service.");
    }
    const bridge = startServer(config);
    const gateway = Bun.serve({
      hostname: "0.0.0.0", port: 17842, idleTimeout: 0,
      fetch: req => gatewayRequest(req, { upstream: `http://127.0.0.1:${bridge.port}`, compatToken, codexToken }),
    });
    console.log(`Private-network gateway listening on container port ${gateway.port}.`);
    await new Promise<void>(resolve => {
      process.once("SIGTERM", resolve);
      process.once("SIGINT", resolve);
    });
    await gateway.stop(true);
    await bridge.stop(true);
  }
}
