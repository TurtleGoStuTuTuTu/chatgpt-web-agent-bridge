import { expect, test } from "bun:test";
import { EventEmitter } from "node:events";
import { ChatGptBrowserWorker } from "../src/adapters/chatgpt-web/browser-worker";
import { ChatGptStreamDiagnostics, ChatGptStreamProjection } from "../src/adapters/chatgpt-web/stream-diagnostics";

const frame = (value: unknown) => `data: ${JSON.stringify(value)}\n\n`;
const message = (id = "PRIVATE-message") => ({ id, author: { role: "assistant" }, channel: "commentary",
  status: "in_progress", end_turn: false, content: { parts: ["PRIVATE-response-秘密"] } });

test("stream projection reads whole messages, batched patches and inherited value-only updates without retaining content", () => {
  const projection = new ChatGptStreamProjection();
  const input = frame({ message: message() })
    + frame({ p: "/message/content/parts/0", o: "append", v: "PRIVATE-more" })
    + frame({ v: "PRIVATE-continuation" })
    + frame({ p: "", o: "patch", v: [
      { p: "/message/channel", o: "replace", v: "final" },
      { p: "/message/status", o: "replace", v: "finished_successfully" },
      { p: "/message/end_turn", o: "replace", v: false },
      { v: true },
    ] })
    + "data: [DONE]\n\n";
  for (const byte of new TextEncoder().encode(input)) projection.push(Uint8Array.of(byte));
  const result = projection.snapshot();
  expect(result).toMatchObject({ doneMarker: true, unresolvedPatches: 0, malformedFrames: 0,
    incompleteFrame: false, messages: [{ message: 1, role: "assistant", channel: "final",
      status: "finished_successfully", endTurn: true }] });
  expect(JSON.stringify(result)).not.toContain("PRIVATE");
  expect(JSON.stringify(result)).not.toContain("秘密");
});

test("a nested patch cannot steal the root context of subsequent whole messages", () => {
  const projection = new ChatGptStreamProjection();
  const input = frame({ p: "", o: "add", v: { message: message("PRIVATE-history") } })
    + frame({ o: "patch", v: [{ p: "/message/status", o: "replace", v: "finished_successfully" }] })
    + frame({ o: "add", v: { message: message("PRIVATE-current") } })
    + frame({ p: "/message/channel", o: "replace", v: "final" })
    + frame({ p: "/message/end_turn", o: "replace", v: false })
    + frame({ v: true });
  projection.push(Buffer.from(input));
  expect(projection.snapshot().messages).toEqual([
    { message: 1, role: "assistant", channel: "commentary", status: "finished_successfully", endTurn: false },
    { message: 2, role: "assistant", channel: "final", status: "in_progress", endTurn: true },
  ]);
  expect(projection.snapshot().unresolvedPatches).toBe(0);
});

test("unknown context, partial frames and service errors remain explicit diagnostic gaps", () => {
  const projection = new ChatGptStreamProjection();
  projection.push(Buffer.from(frame({ v: true }) + frame({ error: "PRIVATE-error" }) + "data: broken\n\n"
    + frame({ p: "", o: "add", v: { message: message() } })
    + frame({ p: "/message/status", o: "replace", v: "PRIVATE-unknown-status" }) + "data: {"));
  expect(projection.snapshot()).toMatchObject({ serviceError: true, doneMarker: false,
    unresolvedPatches: 2, malformedFrames: 1, incompleteFrame: true });
  expect(JSON.stringify(projection.snapshot())).not.toContain("PRIVATE");
});

test("oversized frames are discarded and observation remains bounded across many messages", () => {
  const projection = new ChatGptStreamProjection();
  projection.push(Buffer.from("data: " + "x".repeat(260_000)));
  projection.push(Buffer.from("y\n\n"));
  for (let i = 0; i < 40; i++) projection.push(Buffer.from(frame({ message: message(`PRIVATE-${i}`) })));
  projection.push(Buffer.from("data: [DONE]\r\n\r\n"));
  expect(projection.snapshot()).toMatchObject({ oversizedFrames: 1, omittedMessages: 8, doneMarker: true });
  expect(projection.snapshot().messages).toHaveLength(32);
  expect(projection.snapshot().messages.at(-1)?.message).toBe(40);
  const { sanitizeForExport } = require("../launcher/electron/logging.cjs");
  const serialized = "[chatgpt-web] stream_lifecycle " + JSON.stringify(projection.snapshot());
  expect(sanitizeForExport(serialized)).not.toContain("[truncated]");
  expect(serialized).not.toContain("PRIVATE");
});

test("CDP observes only owned POSTs after Send and retains DONE across a subsequent network abort", async () => {
  const reports: any[] = [];
  const session = new EventEmitter() as any;
  const initial = frame({ message: message() });
  const buffered = Promise.withResolvers<{ bufferedData: string }>();
  session.send = async (method: string) => method === "Page.getFrameTree" ? { frameTree: { frame: { id: "main" } } }
    : method === "Network.streamResourceContent" ? buffered.promise : {};
  session.detach = async () => {};
  const page = { context: () => ({ newCDPSession: async () => session }) } as any;
  const observer = new ChatGptStreamDiagnostics(value => reports.push(value));
  await observer.attach(page);
  const request = (id: string, owner = "main", url = "https://chatgpt.com/backend-api/f/conversation") =>
    session.emit("Network.requestWillBeSent", { requestId: id, frameId: owner, request: { method: "POST", url } });
  request("before-send");
  observer.begin();
  request("foreign-frame", "other");
  request("foreign-url", "main", "https://chatgpt.com/backend-api/other");
  request("owned");
  for (const id of ["before-send", "foreign-frame", "foreign-url", "owned"]) {
    session.emit("Network.responseReceived", { requestId: id, response: { status: 200, mimeType: "text/event-stream" } });
  }
  session.emit("Network.dataReceived", { requestId: "owned", data: Buffer.from(
    frame({ p: "/message/end_turn", o: "replace", v: true }) + "data: [DONE]\n\n",
  ).toString("base64") });
  session.emit("Network.loadingFailed", { requestId: "owned", canceled: true, errorText: "PRIVATE-error" });
  buffered.resolve({ bufferedData: Buffer.from(initial).toString("base64") });
  await new Promise(resolve => setImmediate(resolve));
  expect(reports).toHaveLength(1);
  expect(reports[0]).toMatchObject({ request: 1, submission: 1, terminal: "aborted", unavailable: false,
    doneMarker: true, messages: [{ message: 1, endTurn: true }] });
  expect(JSON.stringify(reports)).not.toContain("PRIVATE");
  await observer.dispose();
  request("after-dispose");
  await observer.dispose();
  expect(reports).toHaveLength(1);
});

test("unsupported observation does not fail the browser task or claim a successful capture", async () => {
  const reports: any[] = [];
  const observer = new ChatGptStreamDiagnostics(value => reports.push(value));
  await observer.attach({ context: () => ({ newCDPSession: async () => { throw new Error("PRIVATE-failure"); } }) } as any);
  expect(reports).toEqual([{ unavailable: true, reason: "observer_unavailable" }]);
  await observer.dispose();
});

test("failed owned streams export only recognized network codes, including failures before an assistant appears", async () => {
  const reports: any[] = [];
  const session = new EventEmitter() as any;
  session.send = async (method: string) => method === "Page.getFrameTree"
    ? { frameTree: { frame: { id: "main" } } }
    : method === "Network.streamResourceContent" ? { bufferedData: Buffer.from(frame({ message: {
      ...message(), author: { role: "system" }, status: "finished_successfully", end_turn: true,
    } })).toString("base64") } : {};
  session.detach = async () => {};
  const observer = new ChatGptStreamDiagnostics(value => reports.push(value));
  await observer.attach({ context: () => ({ newCDPSession: async () => session }) } as any);
  observer.begin();
  for (const [index, error] of ["net::ERR_CONNECTION_RESET", "net::ERR_CERT_AUTHORITY_INVALID",
    "net::ERR_CONNECTION_RESET PRIVATE-url", "net::ERR_PRIVATE_SECRET", "PRIVATE-error"].entries()) {
    const requestId = String(index);
    session.emit("Network.requestWillBeSent", { requestId, frameId: "main",
      request: { method: "POST", url: "https://chatgpt.com/backend-api/f/conversation" } });
    session.emit("Network.responseReceived", { requestId, response: { status: 200, mimeType: "text/event-stream" } });
    session.emit("Network.loadingFailed", { requestId, canceled: false, errorText: error });
  }
  await new Promise(resolve => setImmediate(resolve));
  expect(reports.map(report => report.networkError)).toEqual([
    "net::ERR_CONNECTION_RESET", "net::ERR_CERT_AUTHORITY_INVALID", "unknown", "unknown", "unknown",
  ]);
  expect(reports.every(report => report.terminal === "failed" && report.doneMarker === false
    && report.messages.length === 1 && report.messages[0].role === "system")).toBeTrue();
  expect(JSON.stringify(reports)).not.toContain("PRIVATE");
  await observer.dispose();
});

test("late events from a detached page cannot change a new page's capture with the same request id", async () => {
  const reports: any[] = [];
  const sessions = [0, 1].map(() => {
    const session = new EventEmitter() as any;
    session.send = async (method: string) => method === "Page.getFrameTree"
      ? { frameTree: { frame: { id: "main" } } } : {};
    session.detach = async () => {};
    return session;
  });
  const observer = new ChatGptStreamDiagnostics(value => reports.push(value));
  const page = (session: any) => ({ context: () => ({ newCDPSession: async () => session }) }) as any;
  await observer.attach(page(sessions[0]));
  observer.begin();
  await observer.attach(page(sessions[1]));
  sessions[1].emit("Network.requestWillBeSent", { requestId: "reused", frameId: "main",
    request: { method: "POST", url: "https://chatgpt.com/backend-api/f/conversation" } });
  sessions[0].emit("Network.loadingFinished", { requestId: "reused" });
  await observer.dispose();
  expect(reports).toHaveLength(1);
  expect(reports[0]).toMatchObject({ terminal: "detached", unavailable: true, doneMarker: false });
});

test("only a finished, unambiguous current stream can signal a service failure; raw errors stay private", async () => {
  const reports: any[] = [];
  const session = new EventEmitter() as any;
  const bodies: Record<string, string> = {};
  session.send = async (method: string, args?: { requestId: string }) => method === "Page.getFrameTree"
    ? { frameTree: { frame: { id: "main" } } }
    : method === "Network.streamResourceContent" ? { bufferedData: Buffer.from(bodies[args!.requestId]!).toString("base64") } : {};
  session.detach = async () => {};
  const observer = new ChatGptStreamDiagnostics(value => reports.push(value));
  try {
    await observer.attach({ context: () => ({ newCDPSession: async () => session }) } as any);
    const start = (id: string, data: string) => {
      bodies[id] = data;
      session.emit("Network.requestWillBeSent", { requestId: id, frameId: "main",
        request: { method: "POST", url: "https://chatgpt.com/backend-api/f/conversation" } });
      session.emit("Network.responseReceived", { requestId: id, response: { status: 200, mimeType: "text/event-stream" } });
    };
    const finish = async (id: string, canceled = true) => {
      session.emit("Network.loadingFailed", { requestId: id, canceled,
        errorText: canceled ? "net::ERR_ABORTED" : "net::ERR_HTTP2_PROTOCOL_ERROR" });
      await new Promise(resolve => setImmediate(resolve));
    };
    const done = "data: [DONE]\n\n";
    const error = frame({ error: { code: "server_error", message: "PRIVATE-free-text" } });
    observer.begin();
    start("primary", error + done);
    expect(observer.terminalServiceFailure()).toBeUndefined();
    await finish("primary");
    expect(observer.terminalServiceFailure()).toEqual({ code: "server_error" });
    expect(reports.at(-1)).toMatchObject({ serviceError: true, serviceErrorCode: "server_error" });
    start("competing", "");
    expect(observer.terminalServiceFailure()).toBeUndefined();
    await finish("competing");
    for (const [id, body] of [
      ["no-done", error],
      ["has-final", error + frame({ message: { ...message(), channel: "final", status: "finished_successfully" } }) + done],
      ["aborted-without-error", done],
      ["nested-data", frame({ p: "/message/content", o: "replace", v: { error: "PRIVATE-tool-data" } }) + done],
    ]) {
      observer.begin();
      start(id!, body!);
      await finish(id!);
      expect(observer.terminalServiceFailure()).toBeUndefined();
    }
    observer.begin();
    start("old", error + done);
    observer.begin();
    await finish("old");
    expect(observer.terminalServiceFailure()).toBeUndefined();
    start("unknown", frame({ error_code: "PRIVATE_SECRET_UNKNOWN_CODE" }) + done);
    await finish("unknown");
    expect(observer.terminalServiceFailure()).toEqual({ code: undefined });
    const user = frame({ message: { ...message("PRIVATE-user"), author: { role: "user" } } });
    const tool = frame({ message: { ...message("PRIVATE-tool"), author: { role: "tool" } } });
    const final = frame({ message: { ...message("PRIVATE-final"), channel: "final",
      status: "finished_successfully", end_turn: true } });
    for (const [id, body, finished] of [
      ["tool-and-final", user + tool + final + done, true],
      ["history-final", final + user + done, false],
      ["unfinished", user + final, false],
      ["newer-partial", user + final + frame({ message: { ...message("PRIVATE-later"),
        channel: "final" } }) + done, false],
      ["provider-error", user + error + final + done, false],
    ] as const) {
      observer.begin();
      start(id, body);
      expect(observer.hasFinishedFinal()).toBeFalse();
      await finish(id);
      expect(observer.hasFinishedFinal()).toBe(finished);
    }
    observer.begin();
    start("http2-failure", user + final.replace("finished_successfully", "in_progress"));
    await finish("http2-failure", false);
    expect(observer.hasFinishedFinal()).toBeFalse();
    expect(observer.terminalServiceFailure()).toBeUndefined();
    expect(reports.at(-1)).toMatchObject({ terminal: "failed", networkError: "net::ERR_HTTP2_PROTOCOL_ERROR" });
    expect(JSON.stringify(reports)).not.toContain("PRIVATE");
  } finally { await observer.dispose(); }
});


test("an early upstream error can stop the assistant wait but cannot replace a bound reply", async () => {
  const worker = Object.create(ChatGptBrowserWorker.prototype) as any;
  worker.reconcileMultipartHistory = async () => {};
  const hidden = { filter() { return this; }, last() { return this; }, isVisible: async () => false };
  const page = { isClosed: () => false, locator: () => hidden };
  const result = { turnIdentities: [], userIdentities: [], responseIdentities: [], visibleStopButtonCount: 0 };
  worker.submissionDomState = async () => result;
  const baseline = { initialTurnIdentities: [], domCache: {} };
  const input = { active: () => false, progress: () => {}, checkMissingAnswer: () => { throw new Error("terminal upstream error"); } };
  const wait = () => worker.waitForNewAssistantTurn(page, baseline, undefined, undefined, undefined, undefined, undefined, undefined, input);
  await expect(wait()).rejects.toThrow("terminal upstream error");
  worker.submissionDomState = async () => ({ ...result, responseIdentities: ["conversation-turn-assistant"] });
  expect((await wait()).identity).toBe("conversation-turn-assistant");
});
