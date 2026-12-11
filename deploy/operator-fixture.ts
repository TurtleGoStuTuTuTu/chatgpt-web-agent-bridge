import { chromium } from "playwright-core";

// Loaded only by the Docker smoke job in place of the bridge entry module.
// No account, profile, or remote site is involved.
const browser = await chromium.launch({
  executablePath: "/app/deploy/chromium.sh", headless: false, timeout: 20_000,
});
const page = await browser.newPage();
await page.goto("data:text/html,<title>Local operator console fixture</title>");
if (await page.title() !== "Local operator console fixture") throw new Error("Failed to open fixture");
console.log("Operator fixture ready.");
await new Promise<void>(resolve => {
  process.once("SIGTERM", resolve);
  process.once("SIGINT", resolve);
});
await browser.close();
