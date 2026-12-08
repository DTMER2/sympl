"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");

const E = require("../../lib/errors.js");

test("toAppError classifies quota exceeded as STORAGE_QUOTA", () => {
  const e = E.toAppError(new Error("QUOTA_BYTES quota exceeded"), "STORAGE_WRITE");
  assert.ok(e instanceof E.AppError);
  assert.equal(e.code, "STORAGE_QUOTA");
});

test("toAppError classifies invalidated extension context", () => {
  assert.equal(E.toAppError(new Error("Extension context invalidated.")).code, "CONTEXT_INVALIDATED");
});

test("toAppError uses fallback code and keeps cause", () => {
  const cause = new Error("boom");
  const e = E.toAppError(cause, "STORAGE_READ", "editor");
  assert.equal(e.code, "STORAGE_READ");
  assert.equal(e.cause, cause);
  assert.equal(e.boundary, "editor");
  assert.equal(e.message, "boom");
});

test("toAppError maps native host TIMEOUT to HOST_TIMEOUT and keeps message", () => {
  const e = E.toAppError({ ok: false, error: { code: "TIMEOUT", message: "save がタイムアウトしました" } });
  assert.equal(e.code, "HOST_TIMEOUT");
  assert.equal(e.message, "save がタイムアウトしました");
  assert.equal(e.retryable, true);
});

test("toAppError marks HOST_UNAVAILABLE as retryable", () => {
  const e = E.toAppError({ ok: false, error: { code: "HOST_UNAVAILABLE", message: "x" } });
  assert.equal(e.code, "HOST_UNAVAILABLE");
  assert.equal(e.retryable, true);
});

test("toAppError maps unknown host codes to PROTOCOL", () => {
  const e = E.toAppError({ ok: false, error: { code: "NOT_FOUND", message: "y" } });
  assert.equal(e.code, "PROTOCOL");
  assert.equal(e.retryable, false);
});

test("toAppError returns the same AppError instance", () => {
  const original = new E.AppError("RENDER", "r");
  assert.equal(E.toAppError(original, "UNKNOWN"), original);
});

test("toAppError handles strings and null", () => {
  assert.equal(E.toAppError("plain").message, "plain");
  assert.equal(E.toAppError(null).code, "UNKNOWN");
});

test("ok and err build Result values", () => {
  assert.deepEqual(E.ok(1), { ok: true, value: 1 });
  const ae = new E.AppError("UNKNOWN", "u");
  assert.deepEqual(E.err(ae), { ok: false, error: ae });
});

test("withTimeout rejects with TIMEOUT", async () => {
  await assert.rejects(E.withTimeout(new Promise(() => {}), 10), (e) => e instanceof E.AppError && e.code === "TIMEOUT");
});

test("withTimeout resolves with the value", async () => {
  assert.equal(await E.withTimeout(Promise.resolve(5), 50), 5);
});

test("retry calls 3 times when retryable", async () => {
  let calls = 0;
  await assert.rejects(E.retry(async () => { calls++; throw new E.AppError("HOST_TIMEOUT", "t", { retryable: true }); }, { baseMs: 1 }));
  assert.equal(calls, 3);
});

test("retry stops after 1 call when not retryable", async () => {
  let calls = 0;
  await assert.rejects(E.retry(async () => { calls++; throw new E.AppError("PROTOCOL", "p"); }, { baseMs: 1 }));
  assert.equal(calls, 1);
});

test("retry returns the value once it succeeds", async () => {
  let calls = 0;
  const v = await E.retry(async () => {
    calls++;
    if (calls < 2) throw new E.AppError("TIMEOUT", "t", { retryable: true });
    return "done";
  }, { baseMs: 1 });
  assert.equal(v, "done");
  assert.equal(calls, 2);
});

test("reportError never throws even if a subscriber throws", (t) => {
  t.mock.method(console, "error", () => {});
  const seen = [];
  const off1 = E.onError(() => { throw new Error("bad subscriber"); });
  const off2 = E.onError((e) => seen.push(e));
  const result = E.reportError(new Error("x"), { boundary: "test" });
  off1(); off2();
  assert.ok(result instanceof E.AppError);
  assert.equal(result.boundary, "test");
  assert.equal(seen.length, 1);
});

test("reportError logs with [NT:boundary] code at the given level", (t) => {
  const warn = t.mock.method(console, "warn", () => {});
  E.reportError(new E.AppError("STORAGE_WRITE", "w"), { boundary: "editor.save", level: "warn" });
  assert.equal(warn.mock.callCount(), 1);
  assert.equal(warn.mock.calls[0].arguments[0], "[NT:editor.save] STORAGE_WRITE");
});

test("onError unsubscribe stops notifications", (t) => {
  t.mock.method(console, "error", () => {});
  let n = 0;
  const off = E.onError(() => n++);
  off();
  E.reportError(new Error("x"), { boundary: "b" });
  assert.equal(n, 0);
});

test("installGlobalHandlers routes error and unhandledrejection to reportError", (t) => {
  t.mock.method(console, "error", () => {});
  const target = new EventTarget();
  const seen = [];
  const off = E.onError((e) => seen.push(e));
  E.installGlobalHandlers(target, "page");
  const errEvent = new Event("error");
  errEvent.error = new Error("uncaught");
  target.dispatchEvent(errEvent);
  const rej = new Event("unhandledrejection");
  rej.reason = new Error("rejected");
  target.dispatchEvent(rej);
  off();
  assert.equal(seen.length, 2);
  assert.equal(seen[0].boundary, "page");
  assert.equal(seen[1].message, "rejected");
  assert.equal(errEvent.defaultPrevented, false);
});

test("isMonacoCancellation matches only Monaco's Canceled error", () => {
  const c = new Error("Canceled");
  c.name = "Canceled";
  assert.equal(E.isMonacoCancellation(c), true);
  assert.equal(E.isMonacoCancellation(new Error("Canceled")), false);
  const other = new Error("boom");
  other.name = "Canceled";
  assert.equal(E.isMonacoCancellation(other), false);
  assert.equal(E.isMonacoCancellation("Canceled"), false);
  assert.equal(E.isMonacoCancellation(null), false);
});

test("installGlobalHandlers ignore option skips and prevents default only for ignored rejections", (t) => {
  t.mock.method(console, "error", () => {});
  const target = new EventTarget();
  const seen = [];
  const off = E.onError((e) => seen.push(e));
  E.installGlobalHandlers(target, "page", { ignore: E.isMonacoCancellation });
  const cancel = new Error("Canceled");
  cancel.name = "Canceled";
  const a = new Event("unhandledrejection", { cancelable: true });
  a.reason = cancel;
  target.dispatchEvent(a);
  const b = new Event("unhandledrejection", { cancelable: true });
  b.reason = new Error("real");
  target.dispatchEvent(b);
  off();
  assert.equal(a.defaultPrevented, true);
  assert.equal(b.defaultPrevented, false);
  assert.equal(seen.length, 1);
  assert.equal(seen[0].message, "real");
});

test("api is exposed on globalThis.NT", () => {
  assert.equal(globalThis.NT.AppError, E.AppError);
  assert.equal(typeof globalThis.NT.reportError, "function");
});

test("toAppError keeps the host's own code as hostCode", () => {
  const e = E.toAppError({ ok: false, error: { code: "CONFLICT", message: "x" } });
  assert.equal(e.code, "PROTOCOL");
  assert.equal(e.hostCode, "CONFLICT");
  assert.equal(E.toAppError({ ok: false, error: { code: "TIMEOUT", message: "x" } }).hostCode, "TIMEOUT");
});

test("hostCode is undefined when the error is not from a host result", () => {
  assert.equal(E.toAppError(new Error("boom")).hostCode, undefined);
  assert.equal(new E.AppError("PROTOCOL", "x").hostCode, undefined);
  assert.equal(E.toAppError({ ok: false, error: { message: "no code" } }).hostCode, undefined);
});
