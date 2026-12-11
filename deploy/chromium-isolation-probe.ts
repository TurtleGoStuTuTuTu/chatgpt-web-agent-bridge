// Run only in a disposable Docker container via scripts/probe-chromium-sandbox.sh.
import { readFileSync } from "node:fs";
import { networkInterfaces } from "node:os";
import { chromium } from "playwright-core";

export function checkOuterBoundary(status: string, uid: number | undefined, externalNetwork: boolean): boolean {
  const field = (name: string) => status.match(new RegExp("^" + name + ":\\s*(\\S+)$", "m"))?.[1];
  return uid === 1000 && !externalNetwork && field("NoNewPrivs") === "1" &&
    field("Seccomp") === "2" && ["CapEff", "CapPrm", "CapBnd"].every(name => /^0+$/.test(field(name) ?? ""));
}

export function namespaceFailure(reason: string): boolean {
  // Match Chromium's errors, not Playwright's generic sandbox troubleshooting advice.
  return /No usable sandbox!|Failed to move to new namespace:[^\n]*(?:Operation not permitted|Permission denied)/i.test(reason);
}

export function reportIsSandboxed(rows: string[][]): boolean {
  const table = new Map(rows.filter(row => row.length === 2).map(row => [row[0], row[1]]));
  return (table.get("Layer 1 Sandbox") === "Namespace" || table.get("Namespace Sandbox") === "Yes") &&
    table.get("PID namespaces") === "Yes" && table.get("Network namespaces") === "Yes" &&
    table.get("Seccomp-BPF sandbox") === "Yes";
}

async function probe(): Promise<number> {
  const external = Object.values(networkInterfaces()).flat().some(address => address && !address.internal);
  if (!checkOuterBoundary(readFileSync("/proc/self/status", "utf8"), process.getuid?.(), external)) {
    throw new Error("Refusing probe: expected UID 1000, zero capabilities, no-new-privileges, active seccomp and loopback only.");
  }
  // Do not use the bridge wrapper: this measures host capability, not the current production setting.
  const browser = await chromium.launch({
    executablePath: "/usr/bin/chromium", chromiumSandbox: true, headless: true,
    args: ["--disable-background-networking", "--no-first-run", "--lang=en-US"], timeout: 15000,
  }).catch((err: unknown) => {
    if (namespaceFailure(String(err))) return null;
    throw err;
  });
  if (!browser) {
    console.info("UNAVAILABLE: Chromium could not initialize its Linux namespace sandbox under this container policy.");
    return 77;
  }
  try {
    const page = await browser.newPage({ offline: true });
    await page.goto("chrome://sandbox");
    await page.locator("#sandbox-status tr td").first().waitFor({ timeout: 5000 });
    const rows = await page.locator("#sandbox-status tr").evaluateAll(nodes =>
      nodes.map(row => Array.from(row.querySelectorAll("td"), cell => (cell.textContent ?? "").trim())));
    if (!reportIsSandboxed(rows)) {
      throw new Error("INCONCLUSIVE: Chromium did not attest namespace, PID, network and seccomp-BPF isolation.");
    }
    await page.goto("data:text/html,<title>bridge-offline-fixture</title>");
    if (await page.title() !== "bridge-offline-fixture") throw new Error("Offline renderer fixture failed.");
    console.info("SUPPORTED ON THIS HOST: sandboxed Chromium rendered the offline fixture. Production settings have not changed.");
    return 0;
  } finally { await browser.close(); }
}

if (import.meta.main) {
  try { process.exitCode = await probe(); }
  catch (error) { console.error("Sandbox probe failed:", error instanceof Error ? error.message : String(error)); process.exitCode = 1; }
}
