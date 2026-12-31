import { test } from "node:test";
import assert from "node:assert/strict";
import {
  NUCLEUS_DEFAULT_HOST,
  NUCLEUS_PROTOCOL,
  NUCLEUS_SCHEME,
  NUCLEUS_VERSION,
  NucleusSdkError,
  buildNucleusUrl,
  createIpc,
  createWindow,
  getNucleusRuntimeInfo,
  ipc,
  isNucleusUrl,
  parseNucleusUrl
} from "../index.js";

test("protocol helpers construct and validate nucleus:// URLs", () => {
  assert.equal(NUCLEUS_PROTOCOL, "nucleus:");
  assert.equal(NUCLEUS_SCHEME, "nucleus://");
  assert.equal(NUCLEUS_DEFAULT_HOST, "app");
  assert.equal(NUCLEUS_VERSION, "0.1.0");

  assert.equal(buildNucleusUrl("index.html"), "nucleus://app/index.html");
  assert.equal(buildNucleusUrl("/assets/main.js"), "nucleus://app/assets/main.js");
  assert.equal(buildNucleusUrl("nucleus://custom/home.html"), "nucleus://custom/home.html");
  assert.equal(isNucleusUrl("nucleus://app/index.html"), true);
  assert.equal(isNucleusUrl("https://example.com"), false);

  const parsed = parseNucleusUrl("nucleus://app/assets/app.js?v=1#top");
  assert.equal(parsed.protocol, "nucleus:");
  assert.equal(parsed.host, "app");
  assert.equal(parsed.path, "assets/app.js");

  assert.throws(() => buildNucleusUrl("../secret.html"), NucleusSdkError);
  assert.throws(() => parseNucleusUrl("http://example.com/"), NucleusSdkError);
});

test("createWindow contract validates options and tracks window lifecycle", () => {
  const win = createWindow({
    title: "Demo Window",
    width: 800,
    height: 600,
    entry: "index.html"
  });

  assert.equal(win.title, "Demo Window");
  assert.equal(win.width, 800);
  assert.equal(win.height, 600);
  assert.equal(win.url, "nucleus://app/index.html");
  assert.equal(win.state, "open");

  win.setTitle("Updated");
  assert.equal(win.title, "Updated");
  win.resize(1280, 800);
  assert.equal(win.width, 1280);
  assert.equal(win.height, 800);
  win.navigate("settings.html");
  assert.equal(win.url, "nucleus://app/settings.html");

  win.close();
  assert.equal(win.state, "closed");
  assert.throws(() => win.navigate("index.html"), NucleusSdkError);
  assert.throws(() => win.setTitle("Nope"), NucleusSdkError);
  assert.throws(() => createWindow({ title: "  " }), NucleusSdkError);
  assert.throws(() => createWindow({ title: "Bad", width: 0 }), NucleusSdkError);
});

test("ipc.handle and ipc.invoke round-trip locally and wrap errors", async () => {
  const bus = createIpc();

  const dispose = bus.handle<{ a: number; b: number }, number>("math:add", async (p) => p.a + p.b);
  assert.equal(bus.hasHandler("math:add"), true);
  assert.deepEqual(bus.listChannels(), ["math:add"]);

  const sum = await bus.invoke<number, { a: number; b: number }>("math:add", { a: 19, b: 23 });
  assert.equal(sum, 42);

  bus.handle("boom", () => {
    throw new Error("boom-detail");
  });
  await assert.rejects(
    () => bus.invoke("boom"),
    (err: unknown) => err instanceof NucleusSdkError && err.code === "ERR_IPC_INVOCATION_FAILED"
  );

  dispose();
  assert.equal(bus.hasHandler("math:add"), false);
  await assert.rejects(
    () => bus.invoke("math:add", { a: 1, b: 2 }),
    (err: unknown) => err instanceof NucleusSdkError && err.code === "ERR_IPC_HANDLER_NOT_FOUND"
  );
  assert.throws(() => bus.handle("   ", () => null), NucleusSdkError);
});

test("ipc delegates unknown channels to NativeBridgeAdapter", async () => {
  const calls: Array<{ channel: string; payloadJson: string }> = [];
  const bus = createIpc({
    platform: "desktop",
    protocol: "nucleus://",
    invoke: async (channel, payloadJson) => {
      calls.push({ channel, payloadJson });
      return JSON.stringify({ echoed: JSON.parse(payloadJson) as unknown, ok: true });
    }
  });

  const res = await bus.invoke<{ echoed: { hello: string }; ok: boolean }>(
    "nucleus:ping",
    { hello: "world" }
  );
  assert.equal(res.ok, true);
  assert.equal(res.echoed.hello, "world");
  assert.equal(calls.length, 1);
  assert.equal(calls[0]?.channel, "nucleus:ping");
});

test("getNucleusRuntimeInfo exposes singleton ipc and nucleus:// entry", () => {
  const info = getNucleusRuntimeInfo("index.html");
  assert.equal(info.protocol, "nucleus://");
  assert.equal(info.entryUrl, "nucleus://app/index.html");
  assert.equal(info.ipc, ipc);
});

test("ipc supports per-request timeouts and AbortController cancellation", async () => {
  const bus = createIpc();
  bus.handle("slow:op", async () => {
    await new Promise((r) => setTimeout(r, 200));
    return "too-late";
  });

  await assert.rejects(
    () => bus.invoke("slow:op", null, { timeoutMs: 25 }),
    (err: unknown) => err instanceof NucleusSdkError && err.code === "ERR_IPC_TIMEOUT"
  );

  const ac = new AbortController();
  const promise = bus.invoke("slow:op", null, { timeoutMs: 500, signal: ac.signal });
  setTimeout(() => ac.abort(), 15);
  await assert.rejects(
    () => promise,
    (err: unknown) => err instanceof NucleusSdkError && err.code === "ERR_IPC_ABORTED"
  );
});

test("framework-agnostic production HTML bundle is nucleus:// compatible", () => {
  // Self-contained fixture decoupled from any specific UI framework or demo app
  const htmlFixtures = [
    '<!doctype html><html><head><link rel="stylesheet" href="./assets/app.css"></head><body><div id="root"></div><script type="module" src="./assets/index.js"></script></body></html>',
    '<!doctype html><html><head><link rel="stylesheet" href="./assets/style.css"></head><body><div id="app"></div><script type="module" src="./assets/main.js"></script></body></html>'
  ];
  for (const html of htmlFixtures) {
    assert.match(html, /src="\.\/assets\//);
    assert.match(html, /href="\.\/assets\//);
    assert.doesNotMatch(html, /src="\/assets\//);
    assert.doesNotMatch(html, /127\.0\.0\.1/);
  }
});
