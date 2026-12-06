"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");

const E = require("../../lib/errors.js");
const CLIENT_PATH = path.join(__dirname, "..", "..", "vault-client.js");

function fakePort() {
  const messageListeners = [];
  const disconnectListeners = [];
  return {
    sent: [],
    disconnected: false,
    onMessage: { addListener: (f) => messageListeners.push(f) },
    onDisconnect: { addListener: (f) => disconnectListeners.push(f) },
    postMessage(message) { this.sent.push(message); },
    disconnect() { this.disconnected = true; },
    emit(message) { for (const f of messageListeners) f(message); },
    drop() { for (const f of disconnectListeners) f(); },
  };
}

// vault-client.js はモジュールの状態を持つので、テストごとに読み込み直す。
function loadClient(t) {
  const ports = [];
  const prevChrome = globalThis.chrome;
  globalThis.chrome = {
    runtime: {
      lastError: undefined,
      connectNative: () => {
        const port = fakePort();
        ports.push(port);
        return port;
      },
    },
  };
  t.after(() => { globalThis.chrome = prevChrome; });
  delete require.cache[require.resolve(CLIENT_PATH)];
  const client = require(CLIENT_PATH);
  return { client, ports };
}

function captureReports(t) {
  t.mock.method(console, "warn", () => {});
  t.mock.method(console, "error", () => {});
  const reports = [];
  const off = E.onError((error, info) => reports.push({ error, level: info.level }));
  t.after(off);
  return reports;
}

test("rejects pending with AppError on disconnect", async (t) => {
  captureReports(t);
  const { client, ports } = loadClient(t);
  const saving = client.save({ documents: [] }, {}, []);
  ports[0].drop();
  await assert.rejects(saving, (e) => e instanceof E.AppError && e.code === "HOST_UNAVAILABLE" && e.retryable === true);
});

test("a request timeout rejects with HOST_TIMEOUT", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const { client } = loadClient(t);
  const saving = client.save({ documents: [] }, {}, []);
  t.mock.timers.tick(30000);
  await assert.rejects(saving, (e) => e instanceof E.AppError && e.code === "HOST_TIMEOUT" && e.retryable === true);
});

test("an error response from the host rejects with an AppError", async (t) => {
  captureReports(t);
  const { client, ports } = loadClient(t);
  const loading = client.load();
  const request = ports[0].sent.at(-1);
  ports[0].emit({ id: request.id, ok: false, error: { code: "IO_ERROR", message: "読めません" } });
  await assert.rejects(loading, (e) => e instanceof E.AppError && e.code === "PROTOCOL" && e.message === "読めません");
});

test("connectNative throwing rejects with HOST_UNAVAILABLE", async (t) => {
  captureReports(t);
  const { client } = loadClient(t);
  globalThis.chrome.runtime.connectNative = () => { throw new Error("Specified native messaging host not found."); };
  await assert.rejects(client.getTab("x"), (e) => e instanceof E.AppError && e.code === "HOST_UNAVAILABLE");
});

test("init failure returns an AppError in the result", async (t) => {
  captureReports(t);
  const { client, ports } = loadClient(t);
  const pending = client.init();
  ports[0].drop();
  const result = await pending;
  assert.equal(result.ok, false);
  assert.ok(result.error instanceof E.AppError);
  assert.equal(result.error.code, "HOST_UNAVAILABLE");
});

test("chunked change notification: a throwing subscriber does not stop others and is reported once", async (t) => {
  const reports = captureReports(t);
  const { client, ports } = loadClient(t);
  const seen = [];
  client.onChange(() => { throw new Error("subscriber bug"); });
  client.onChange((message) => seen.push(message.event));
  // 最初の要求でポートを作る
  client.getTab("x").catch((e) => e);
  const b64 = Buffer.from(JSON.stringify({ event: "changed" })).toString("base64");
  ports[0].emit({ chunk: true, id: 999, total: 1, index: 0, b64 });
  assert.deepEqual(seen, ["changed"]);
  assert.equal(reports.length, 1);
  assert.equal(reports[0].error.message, "subscriber bug");
});

test("a broken chunk rejects the pending request with PROTOCOL", async (t) => {
  captureReports(t);
  const { client, ports } = loadClient(t);
  const loading = client.load();
  const request = ports[0].sent.at(-1);
  ports[0].emit({ chunk: true, id: request.id, total: 1, index: 0, b64: Buffer.from("{not json").toString("base64") });
  await assert.rejects(loading, (e) => e instanceof E.AppError && e.code === "PROTOCOL");
});

test("reconnect() sends hello on a new port and returns Result {root}", async (t) => {
  captureReports(t);
  const { client, ports } = loadClient(t);

  const first = client.init();
  ports[0].emit({ id: ports[0].sent.at(-1).id, ok: true, data: { root: "/vault-a" } });
  assert.equal((await first).ok, true);

  const reconnecting = client.reconnect();
  assert.equal(ports[0].disconnected, true);
  assert.equal(ports.length, 2);
  const hello = ports[1].sent.at(-1);
  assert.equal(hello.op, "hello");
  ports[1].emit({ id: hello.id, ok: true, data: { root: "/vault-b" } });

  assert.deepEqual(await reconnecting, { ok: true, value: { root: "/vault-b" } });
  assert.equal(client.getRoot(), "/vault-b");

  // 古いポートの切断通知が後から来ても、新しい接続は壊れない
  ports[0].drop();
  assert.equal(client.isAvailable(), true);
});

test("reconnect() returns an AppError result when the host is missing", async (t) => {
  captureReports(t);
  const { client } = loadClient(t);
  globalThis.chrome.runtime.connectNative = () => { throw new Error("not found"); };
  const result = await client.reconnect();
  assert.equal(result.ok, false);
  assert.equal(result.error.code, "HOST_UNAVAILABLE");
});

test("disconnect() rejects requests that are still waiting", async (t) => {
  captureReports(t);
  const { client } = loadClient(t);
  const loading = client.load();
  client.disconnect();
  await assert.rejects(loading, (e) => e instanceof E.AppError && e.code === "HOST_UNAVAILABLE");
});

test("a failure to start watch is reported at debug level", async (t) => {
  const reports = captureReports(t);
  t.mock.method(console, "debug", () => {});
  const { client, ports } = loadClient(t);
  const initializing = client.init();
  const port = ports[0];
  const hello = port.sent.at(-1);
  port.postMessage = (message) => { if (message.op === "watch") throw new Error("port closed"); port.sent.push(message); };
  port.emit({ id: hello.id, ok: true, data: { root: "/v" } });
  assert.equal((await initializing).ok, true);
  assert.equal(reports.length, 1);
  assert.equal(reports[0].level, "debug");
});

test("an exception from port.disconnect is reported at debug level", async (t) => {
  const reports = captureReports(t);
  t.mock.method(console, "debug", () => {});
  const { client, ports } = loadClient(t);
  client.getTab("x").catch((e) => e);
  ports[0].disconnect = () => { throw new Error("already disconnected"); };
  client.disconnect();
  assert.equal(reports.length, 1);
  assert.equal(reports[0].level, "debug");
});

test("reconnect() rejects in-flight requests with an identifiable superseded error", async (t) => {
  captureReports(t);
  const { client, ports } = loadClient(t);
  const saving = client.save({ documents: [] }, {}, []);
  const reconnecting = client.reconnect();
  await assert.rejects(saving, (e) =>
    e instanceof E.AppError && e.code === "HOST_UNAVAILABLE" && e.superseded === true && client.isSuperseded(e) === true);
  ports[1].emit({ id: ports[1].sent.at(-1).id, ok: true, data: { root: "/v" } });
  assert.equal((await reconnecting).ok, true);
});

test("a real disconnect is not marked as superseded", async (t) => {
  captureReports(t);
  const { client, ports } = loadClient(t);
  const saving = client.save({ documents: [] }, {}, []);
  ports[0].drop();
  await assert.rejects(saving, (e) => e.code === "HOST_UNAVAILABLE" && client.isSuperseded(e) === false);
});

test("getLocation() returns the host location and updates the root", async (t) => {
  captureReports(t);
  const { client, ports } = loadClient(t);

  const pending = client.getLocation();
  const request = ports[0].sent.at(-1);
  assert.equal(request.op, "getLocation");
  ports[0].emit({
    id: request.id,
    ok: true,
    data: {
      base: "custom",
      rootName: "Notes",
      path: "/vault/Notes",
      root: "/vault/Notes",
      iCloudAvailable: false,
      envOverride: false,
    },
  });

  const result = await pending;
  assert.equal(result.ok, true);
  assert.equal(result.value.base, "custom");
  assert.equal(client.getRoot(), "/vault/Notes");
});

test("getLocation() returns an AppError result instead of throwing", async (t) => {
  captureReports(t);
  const { client, ports } = loadClient(t);

  const pending = client.getLocation();
  const request = ports[0].sent.at(-1);
  ports[0].emit({
    id: request.id,
    ok: false,
    error: { code: "IO_ERROR", message: "読めません" },
  });

  const result = await pending;
  assert.equal(result.ok, false);
  assert.equal(result.error.code, "PROTOCOL");
  assert.equal(result.error.message, "読めません");
});

test("setLocation() sends the location and adopts the new root", async (t) => {
  captureReports(t);
  const { client, ports } = loadClient(t);

  const pending = client.setLocation({ base: "icloud", rootName: "YAML Notes" });
  const request = ports[0].sent.at(-1);
  assert.equal(request.op, "setLocation");
  assert.equal(request.base, "icloud");
  assert.equal(request.rootName, "YAML Notes");
  ports[0].emit({
    id: request.id,
    ok: true,
    data: {
      base: "icloud",
      rootName: "YAML Notes",
      path: "/iCloud/YAML Notes",
      root: "/iCloud/YAML Notes",
      iCloudAvailable: true,
      envOverride: false,
    },
  });

  const result = await pending;
  assert.equal(result.ok, true);
  assert.equal(result.value.root, "/iCloud/YAML Notes");
  assert.equal(client.getRoot(), "/iCloud/YAML Notes");
  assert.equal(ports[0].sent.at(-1).op, "watch");
});

test("setLocation() keeps the host CONFLICT code available to the caller", async (t) => {
  captureReports(t);
  const { client, ports } = loadClient(t);

  const pending = client.setLocation({ base: "custom", path: "/vault/Notes" });
  const request = ports[0].sent.at(-1);
  ports[0].emit({
    id: request.id,
    ok: false,
    error: { code: "CONFLICT", message: "既にノートがあります" },
  });

  const result = await pending;
  assert.equal(result.ok, false);
  assert.equal(result.error.code, "PROTOCOL");
  assert.equal(result.error.message, "既にノートがあります");
  assert.equal(result.error.cause?.error?.code, "CONFLICT");
});
