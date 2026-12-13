/* chrome.storage.local boundary: every call returns a Result and never throws. */
"use strict";

(() => {
  const { t } = globalThis.NT?.i18n ?? require("./i18n.js");
  const E =
    globalThis.NT?.AppError
      ? globalThis.NT
      : typeof require === "function"
        ? require("./errors.js")
        : null;
  if (!E) throw new Error(t("error.loadOrder", { file: "lib/errors.js" }));

  const { AppError, ErrorCode, toAppError, ok, err, withTimeout } = E;

  const chromeArea = () => globalThis.chrome?.storage?.local || null;

  function toKeyList(keys) {
    if (keys === null || keys === undefined) return null;
    return Array.isArray(keys) ? keys : [keys];
  }

  function parseJsonOrSkip(raw) {
    if (raw === null) return { ok: false };
    try {
      return { ok: true, value: JSON.parse(raw) };
    } catch {
      // This value is not JSON (something else wrote it). Skipping it is the answer
      return { ok: false };
    }
  }

  // Without chrome.storage (e.g. opened as a file), fall back to localStorage,
  // storing JSON per key.
  const fallback = {
    area() {
      const ls = globalThis.localStorage;
      if (!ls) throw new AppError(ErrorCode.STORAGE_READ, t("error.noStorage"));
      return ls;
    },
    get(keys) {
      const ls = this.area();
      const requested = toKeyList(keys);
      if (requested) {
        const out = {};
        for (const key of requested) {
          const raw = ls.getItem(key);
          if (raw !== null) out[key] = JSON.parse(raw);
        }
        return out;
      }
      return this.getAllJson(ls);
    },
    // When reading everything, skip values that are not JSON from other uses.
    // If the JSON of a key read by name is broken, get above returns STORAGE_READ.
    getAllJson(ls) {
      const out = {};
      for (let i = 0; i < ls.length; i += 1) {
        const key = ls.key(i);
        const parsed = parseJsonOrSkip(ls.getItem(key));
        if (parsed.ok) out[key] = parsed.value;
      }
      return out;
    },
    set(items) {
      const ls = this.area();
      for (const [key, value] of Object.entries(items)) {
        ls.setItem(key, JSON.stringify(value));
      }
    },
    remove(keys) {
      const ls = this.area();
      for (const key of toKeyList(keys) ?? []) ls.removeItem(key);
    },
  };

  async function run(operation, fallbackCode, timeoutMs) {
    try {
      const value = await withTimeout(Promise.resolve().then(operation), timeoutMs);
      return ok(value);
    } catch (error) {
      return err(toAppError(error, fallbackCode, "storage"));
    }
  }

  function get(keys, { timeoutMs = 5000 } = {}) {
    return run(
      () => {
        const area = chromeArea();
        return area ? area.get(keys) : fallback.get(keys);
      },
      ErrorCode.STORAGE_READ,
      timeoutMs
    );
  }

  function set(items, { timeoutMs = 10000 } = {}) {
    return run(
      async () => {
        const area = chromeArea();
        if (area) await area.set(items);
        else fallback.set(items);
      },
      ErrorCode.STORAGE_WRITE,
      timeoutMs
    );
  }

  function remove(keys, { timeoutMs = 10000 } = {}) {
    return run(
      async () => {
        const area = chromeArea();
        if (area) await area.remove(keys);
        else fallback.remove(keys);
      },
      ErrorCode.STORAGE_WRITE,
      timeoutMs
    );
  }

  const api = { get, set, remove };

  globalThis.NT = Object.assign(globalThis.NT || {}, { storage: api });
  if (typeof module === "object") module.exports = api;
})();
