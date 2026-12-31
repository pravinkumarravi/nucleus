import { test } from "node:test";
import assert from "node:assert/strict";
import {
  CORE_CAPABILITY_CHANNELS,
  NucleusSdkError,
  createIpc,
  createNucleus,
  nucleus
} from "../index.js";

test("nucleus singleton exposes alert, notify, camera, and plugins", () => {
  assert.equal(typeof nucleus.alert.show, "function");
  assert.equal(typeof nucleus.notify.show, "function");
  assert.equal(typeof nucleus.camera.capture, "function");
  assert.equal(typeof nucleus.plugins.register, "function");
});

test("capabilities validate options and reject invalid inputs", async () => {
  const client = createNucleus(createIpc());
  await assert.rejects(
    () => client.alert.show({ title: "  ", message: "hi" }),
    (err: unknown) =>
      err instanceof NucleusSdkError && err.code === "ERR_INVALID_CAPABILITY_OPTIONS"
  );
  await assert.rejects(
    () => client.notify.show({ title: "Hi", body: "" }),
    (err: unknown) =>
      err instanceof NucleusSdkError && err.code === "ERR_INVALID_CAPABILITY_OPTIONS"
  );
  await assert.rejects(
    () => client.camera.capture({ quality: 2 }),
    (err: unknown) =>
      err instanceof NucleusSdkError && err.code === "ERR_INVALID_CAPABILITY_OPTIONS"
  );
  await assert.rejects(
    () => client.camera.capture({ facing: "side" as "front" }),
    (err: unknown) =>
      err instanceof NucleusSdkError && err.code === "ERR_INVALID_CAPABILITY_OPTIONS"
  );
});

test("alert, notify, and camera round-trip over typed IPC and map errors", async () => {
  const bus = createIpc();
  const client = createNucleus(bus);

  bus.handle(CORE_CAPABILITY_CHANNELS.alertShow, (p) => {
    const obj = p as { title: string; buttons: Array<{ label: string }> };
    return {
      buttonIndex: 1,
      label: obj.buttons[1]?.label ?? "OK",
      dismissed: false
    };
  });
  const alertRes = await client.alert.show({
    title: "Confirm",
    message: "Proceed?",
    buttons: [{ label: "Cancel", role: "cancel" }, { label: "Yes" }]
  });
  assert.equal(alertRes.buttonIndex, 1);
  assert.equal(alertRes.label, "Yes");

  bus.handle(CORE_CAPABILITY_CHANNELS.notifyShow, (p) => {
    const obj = p as { id: string; channel: string };
    return { shown: true, id: obj.id, channel: obj.channel, backend: "mock" };
  });
  const noteRes = await client.notify.show({ title: "Done", body: "Saved." });
  assert.equal(noteRes.shown, true);
  assert.equal(noteRes.channel, "default");
  assert.equal(noteRes.backend, "mock");

  bus.handle(CORE_CAPABILITY_CHANNELS.cameraCapture, () => ({
    uri: "nucleus://cache/photo.jpg",
    mimeType: "image/jpeg",
    width: 1280,
    height: 720,
    facing: "front"
  }));
  const photo = await client.camera.capture({ quality: 0.9, facing: "front" });
  assert.equal(photo.uri, "nucleus://cache/photo.jpg");
  assert.equal(photo.facing, "front");
  assert.equal(photo.width, 1280);

  // Permission denial error mapping
  bus.handle(CORE_CAPABILITY_CHANNELS.cameraCapture, () => ({
    errorCode: "ERR_PERMISSION_DENIED",
    error: "Camera permission denied"
  }));
  await assert.rejects(
    () => client.camera.capture(),
    (err: unknown) => err instanceof NucleusSdkError && err.code === "ERR_PERMISSION_DENIED"
  );

  // Cancelled error mapping
  bus.handle(CORE_CAPABILITY_CHANNELS.cameraCapture, () => {
    throw new Error("ERR_CANCELLED: user cancelled camera");
  });
  await assert.rejects(
    () => client.camera.capture(),
    (err: unknown) => err instanceof NucleusSdkError && err.code === "ERR_CANCELLED"
  );

  // Unavailable error mapping
  bus.handle(CORE_CAPABILITY_CHANNELS.cameraCapture, () => ({
    errorCode: "ERR_UNAVAILABLE",
    error: "No camera hardware present"
  }));
  await assert.rejects(
    () => client.camera.capture(),
    (err: unknown) => err instanceof NucleusSdkError && err.code === "ERR_UNAVAILABLE"
  );
});

test("capabilities enforce timeouts and AbortSignal cancellation", async () => {
  const bus = createIpc();
  const client = createNucleus(bus);

  bus.handle(CORE_CAPABILITY_CHANNELS.alertShow, async () => {
    await new Promise((r) => setTimeout(r, 200));
    return { buttonIndex: 0, label: "OK", dismissed: false };
  });

  await assert.rejects(
    () => client.alert.show({ title: "Slow", message: "Wait" }, { timeoutMs: 25 }),
    (err: unknown) => err instanceof NucleusSdkError && err.code === "ERR_IPC_TIMEOUT"
  );

  const ac = new AbortController();
  const pending = client.alert.show(
    { title: "Abort", message: "Cancel me" },
    { timeoutMs: 500, signal: ac.signal }
  );
  setTimeout(() => ac.abort(), 15);
  await assert.rejects(
    () => pending,
    (err: unknown) => err instanceof NucleusSdkError && err.code === "ERR_IPC_ABORTED"
  );
});

test("plugin registry supports registering, querying, and unregistering future APIs", () => {
  const client = createNucleus(createIpc());
  let tornDown = false;

  const api = client.plugins.register({
    name: "haptics",
    version: "1.0.0",
    permissions: ["haptics"],
    setup: () => ({ vibrate: (ms: number) => ms }),
    teardown: () => {
      tornDown = true;
    }
  });

  assert.equal(api.vibrate(50), 50);
  assert.equal(client.plugins.has("haptics"), true);
  assert.deepEqual(client.plugins.list(), ["haptics"]);
  assert.equal(client.plugins.get<{ vibrate(ms: number): number }>("haptics")?.vibrate(10), 10);

  assert.throws(
    () =>
      client.plugins.register({
        name: "haptics",
        version: "1.0.1",
        setup: () => ({})
      }),
    (err: unknown) =>
      err instanceof NucleusSdkError && err.code === "ERR_PLUGIN_ALREADY_REGISTERED"
  );

  assert.equal(client.plugins.unregister("haptics"), true);
  assert.equal(tornDown, true);
  assert.equal(client.plugins.has("haptics"), false);
});
