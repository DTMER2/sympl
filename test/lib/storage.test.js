"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");

require("../../lib/errors.js");
const storage = require("../../lib/storage.js");

function fakeLocalStorage() {
  const map = new Map();
  return {
    map,
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => map.set(k, String(v)),
    removeItem: (k) => map.delete(k),
    key: (i) => [...map.keys()][i] ?? null,
    get length() { return map.size; },
  };
}

function withGlobals(t, { chrome, localStorage }) {
  const prev = { chrome: globalThis.chrome, localStorage: globalThis.localStorage };
  globalThis.chrome = chrome;
  Object.defineProperty(globalThis, "localStorage", { value: localStorage, configurable: true, writable: true });
  t.after(() => {
    globalThis.chrome = prev.chrome;
    Object.defineProperty(globalThis, "localStorage", { value: prev.localStorage, configurable: true, writable: true });
  });
}

test("set maps quota rejection to STORAGE_QUOTA", async (t) => {
  withGlobals(t, { chrome: { storage: { local: { set: async () => { throw new Error("QUOTA_BYTES quota exceeded"); } } } } });
  const r = await storage.set({ a: 1 });
  assert.equal(r.ok, false);
  assert.equal(r.error.code, "STORAGE_QUOTA");
});

test("set maps other rejections to STORAGE_WRITE", async (t) => {
  withGlobals(t, { chrome: { storage: { local: { set: async () => { throw new Error("IO error"); } } } } });
  const r = await storage.set({ a: 1 });
  assert.equal(r.error.code, "STORAGE_WRITE");
});

test("set resolves ok with chrome.storage.local", async (t) => {
  const written = [];
  withGlobals(t, { chrome: { storage: { local: { set: async (items) => { written.push(items); } } } } });
  assert.deepEqual(await storage.set({ a: 1 }), { ok: true, value: undefined });
  assert.deepEqual(written, [{ a: 1 }]);
});

test("get times out with TIMEOUT", async (t) => {
  withGlobals(t, { chrome: { storage: { local: { get: () => new Promise(() => {}) } } } });
  const r = await storage.get("a", { timeoutMs: 10 });
  assert.equal(r.ok, false);
  assert.equal(r.error.code, "TIMEOUT");
});

test("get maps rejection to STORAGE_READ", async (t) => {
  withGlobals(t, { chrome: { storage: { local: { get: async () => { throw new Error("broken"); } } } } });
  const r = await storage.get("a");
  assert.equal(r.error.code, "STORAGE_READ");
});

test("remove maps rejection to STORAGE_WRITE", async (t) => {
  withGlobals(t, { chrome: { storage: { local: { remove: async () => { throw new Error("broken"); } } } } });
  const r = await storage.remove("a");
  assert.equal(r.error.code, "STORAGE_WRITE");
});

test("falls back to localStorage when chrome is undefined", async (t) => {
  const ls = fakeLocalStorage();
  withGlobals(t, { chrome: undefined, localStorage: ls });
  assert.equal((await storage.set({ a: { x: 1 }, b: "s" })).ok, true);
  const r = await storage.get(["a", "b", "missing"]);
  assert.deepEqual(r, { ok: true, value: { a: { x: 1 }, b: "s" } });
  assert.equal((await storage.remove("a")).ok, true);
  assert.deepEqual((await storage.get("a")).value, {});
});

test("localStorage fallback reports corrupt JSON as STORAGE_READ", async (t) => {
  const ls = fakeLocalStorage();
  ls.setItem("a", "{not json");
  withGlobals(t, { chrome: undefined, localStorage: ls });
  const r = await storage.get("a");
  assert.equal(r.ok, false);
  assert.equal(r.error.code, "STORAGE_READ");
});

test("storage is exposed as NT.storage", () => {
  assert.equal(globalThis.NT.storage, storage);
});

test("localStorage fallback get(null) returns every JSON item and skips foreign non-JSON values", async (t) => {
  const ls = fakeLocalStorage();
  ls.setItem("ours", JSON.stringify({ a: 1 }));
  ls.setItem("foreign", "not json at all");
  withGlobals(t, { chrome: undefined, localStorage: ls });
  assert.deepEqual(await storage.get(null), { ok: true, value: { ours: { a: 1 } } });
});
