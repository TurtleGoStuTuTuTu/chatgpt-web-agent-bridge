import { expect, test } from "bun:test";
import { ChatGptBrowserWorker, cloudflareStealthInit, waitForCloudflareChallengeToClear } from "../src/adapters/chatgpt-web/browser-worker";
import { CHATGPT_COMPOSER_SELECTOR } from "../src/chatgpt-ui/composer";
import { CHATGPT_NEW_CHAT_URL } from "../src/chatgpt-session";

const CF_MARKER = 'iframe[src*="challenges.cloudflare.com"], #challenge-form, #cf-challenge-running';

// Build a fake page that presents a Cloudflare interstitial and clears it on demand.
function fakePage(options: { clearAfterMs?: number; stubborn?: boolean } = {}) {
  const clearAfterMs = options.clearAfterMs ?? 800;
  let challenged = true;
  let title = "Just a moment...";
  const challengeMarker = { count: async () => (challenged ? 1 : 0) };
  const absent: any = { filter: () => absent, last: () => absent, isVisible: async () => false };
  const composer: any = { count: async () => 1, nth: () => composer, isVisible: async () => true };
  const page: any = {
    url: () => CHATGPT_NEW_CHAT_URL,
    title: async () => title,
    locator: (selector: string) => (selector === CF_MARKER ? challengeMarker : selector === CHATGPT_COMPOSER_SELECTOR ? composer : absent),
    reload: async () => { throw new Error("reload should not be called when the challenge auto-solves"); },
  };
  if (!options.stubborn) {
    setTimeout(() => { challenged = false; title = "ChatGPT"; }, clearAfterMs);
  }
  return page;
}

const workerContext = (composer: any) =>
  ({ config: { useTemporaryChats: false }, activeComposer: async () => composer }) as any;

test("prepareChatSurface waits for a Cloudflare challenge to auto-solve instead of reloading", async () => {
  const prepare = (ChatGptBrowserWorker.prototype as any).prepareChatSurface;
  const composer: any = { count: async () => 1, isVisible: async () => true };
  const page = fakePage({ clearAfterMs: 800 });
  const checkpoints: string[] = [];
  const result = await prepare.call(workerContext(composer), page, async (cp: string) => { checkpoints.push(cp); });
  expect(result).toBe(composer);
  expect(checkpoints).toContain("cloudflare-challenge-autosolved");
  expect(checkpoints).not.toContain("cloudflare-challenge-reloaded");
});

test("waitForCloudflareChallengeToClear resolves true once the challenge clears", async () => {
  const page = fakePage({ clearAfterMs: 600 });
  expect(await waitForCloudflareChallengeToClear(page, 5_000)).toBe(true);
});

test("waitForCloudflareChallengeToClear resolves false when the challenge persists", async () => {
  const page = fakePage({ stubborn: true });
  expect(await waitForCloudflareChallengeToClear(page, 200)).toBe(false);
});

test("cloudflareStealthInit disables automation signals and grants notifications", async () => {
  const original = Object.getOwnPropertyDescriptor(globalThis, "navigator");
  const permissions = { query: async () => "prompt" as PermissionState };
  const fakeNav: any = {
    permissions,
    webdriver: true,
    languages: ["fr-FR"],
    plugins: [],
  };
  Object.defineProperty(globalThis, "navigator", { value: fakeNav, configurable: true, writable: true });
  try {
    cloudflareStealthInit();
    expect(fakeNav.webdriver).toBe(false);
    expect(fakeNav.languages).toEqual(["en-US", "en"]);
    expect(fakeNav.plugins).toEqual([{ length: 5 }]);
    expect(await fakeNav.permissions.query({ name: "notifications" } as PermissionDescriptor)).toBe("granted");
    expect(await fakeNav.permissions.query({ name: "geolocation" } as PermissionDescriptor)).toBe("prompt");
  } finally {
    if (original) Object.defineProperty(globalThis, "navigator", original);
    else delete (globalThis as any).navigator;
  }
});