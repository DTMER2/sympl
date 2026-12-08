/* Unified error type, Result helpers and error reporting for all boundaries. */
"use strict";

(() => {
  const { t } = globalThis.NT?.i18n ?? require("./i18n.js");
  const ErrorCode = Object.freeze({
    STORAGE_READ: "STORAGE_READ",
    STORAGE_WRITE: "STORAGE_WRITE",
    STORAGE_QUOTA: "STORAGE_QUOTA",
    CONTEXT_INVALIDATED: "CONTEXT_INVALIDATED",
    HOST_UNAVAILABLE: "HOST_UNAVAILABLE",
    HOST_TIMEOUT: "HOST_TIMEOUT",
    PROTOCOL: "PROTOCOL",
    TIMEOUT: "TIMEOUT",
    RENDER: "RENDER",
    UNKNOWN: "UNKNOWN",
  });

  const RETRYABLE_CODES = new Set([
    ErrorCode.HOST_UNAVAILABLE,
    ErrorCode.HOST_TIMEOUT,
    ErrorCode.TIMEOUT,
  ]);

  // Mapping from codes returned by the native host to ErrorCode. Unknown codes become PROTOCOL.
  const HOST_CODE_MAP = Object.freeze({
    HOST_UNAVAILABLE: ErrorCode.HOST_UNAVAILABLE,
    TIMEOUT: ErrorCode.HOST_TIMEOUT,
    HOST_TIMEOUT: ErrorCode.HOST_TIMEOUT,
  });

  class AppError extends Error {
    constructor(code, message, { cause, retryable = false, boundary, hostCode } = {}) {
      super(message || code);
      this.name = "AppError";
      this.code = ErrorCode[code] ? code : ErrorCode.UNKNOWN;
      this.boundary = boundary;
      this.retryable = Boolean(retryable);
      this.cause = cause;
      // The original code returned by the host (undefined when not from the host)
      this.hostCode = hostCode;
    }
  }

  function classifyMessage(message) {
    if (/quota/i.test(message)) return ErrorCode.STORAGE_QUOTA;
    if (/extension context invalidated/i.test(message)) {
      return ErrorCode.CONTEXT_INVALIDATED;
    }
    return null;
  }

  function isHostResult(value) {
    return (
      value !== null &&
      typeof value === "object" &&
      value.ok === false &&
      value.error !== null &&
      typeof value.error === "object"
    );
  }

  function toAppError(error, fallbackCode = ErrorCode.UNKNOWN, boundary) {
    if (error instanceof AppError) {
      if (boundary && !error.boundary) error.boundary = boundary;
      return error;
    }

    if (isHostResult(error)) {
      const hostCode = String(error.error.code || "");
      const code = HOST_CODE_MAP[hostCode] || ErrorCode.PROTOCOL;
      return new AppError(code, error.error.message || hostCode, {
        cause: error,
        retryable: RETRYABLE_CODES.has(code),
        boundary,
        hostCode: hostCode || undefined,
      });
    }

    const message =
      typeof error === "string"
        ? error
        : error && typeof error.message === "string"
          ? error.message
          : "";
    const code = classifyMessage(message) || fallbackCode;
    return new AppError(code, message || code, {
      cause: error,
      retryable: RETRYABLE_CODES.has(code),
      boundary,
    });
  }

  const ok = (value) => ({ ok: true, value });
  const err = (error) => ({ ok: false, error });

  function withTimeout(promise, ms, code = ErrorCode.TIMEOUT) {
    let timer;
    const timeout = new Promise((_, reject) => {
      timer = setTimeout(() => {
        reject(
          new AppError(code, t("error.timeout", { ms }), {
            retryable: true,
          })
        );
      }, ms);
    });
    return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
  }

  const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

  async function retry(
    fn,
    { attempts = 3, baseMs = 200, shouldRetry = (e) => Boolean(e?.retryable) } = {}
  ) {
    for (let attempt = 1; ; attempt += 1) {
      try {
        return await fn();
      } catch (error) {
        if (attempt >= attempts || !shouldRetry(error)) throw error;
        await sleep(baseMs * 2 ** (attempt - 1));
      }
    }
  }

  const subscribers = new Set();

  function onError(handler) {
    if (typeof handler !== "function") return () => false;
    subscribers.add(handler);
    return () => subscribers.delete(handler);
  }

  function safeLog(level, ...args) {
    try {
      const log = typeof console[level] === "function" ? console[level] : console.error;
      log.apply(console, args);
    } catch (logError) {
      // In environments where console itself is broken, there is no other way to report.
      return logError;
    }
    return null;
  }

  function reportError(error, { boundary, level = "error" } = {}) {
    const appError = toAppError(error, ErrorCode.UNKNOWN, boundary);
    safeLog(level, `[NT:${appError.boundary || boundary || "unknown"}] ${appError.code}`, appError);
    for (const handler of [...subscribers]) {
      try {
        handler(appError, { level });
      } catch (handlerError) {
        safeLog("error", "[NT:reportError] subscriber failed", handlerError);
      }
    }
    return appError;
  }

  // Whether this is an expected cancellation (CancellationError) thrown internally by Monaco.
  function isMonacoCancellation(reason) {
    return !!reason && typeof reason === "object" && reason.name === "Canceled" && reason.message === "Canceled";
  }

  // Unhandled rejections for which ignore(reason) returns true are not reported and not logged.
  function installGlobalHandlers(target = globalThis, boundary, { ignore } = {}) {
    if (!target || typeof target.addEventListener !== "function") return;
    target.addEventListener("error", (event) => {
      reportError(event.error ?? event.message ?? event, { boundary });
    });
    target.addEventListener("unhandledrejection", (event) => {
      if (typeof ignore === "function" && ignore(event.reason)) {
        event.preventDefault();
        return;
      }
      reportError(event.reason, { boundary });
    });
  }

  const api = {
    ErrorCode,
    AppError,
    toAppError,
    ok,
    err,
    withTimeout,
    retry,
    reportError,
    onError,
    isMonacoCancellation,
    installGlobalHandlers,
  };

  globalThis.NT = Object.assign(globalThis.NT || {}, api);
  if (typeof module === "object") module.exports = api;
})();
