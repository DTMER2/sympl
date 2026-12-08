/*
 * Single-editor lock for the YAML notes editor page.
 * The page can be open in several places at once (a browser tab, a side panel
 * per window). If two of them save, the later save overwrites the earlier one,
 * so only one instance may edit. The newest instance that asks takes over:
 * it queues a Web Lock, then broadcasts a claim; the current owner flushes its
 * pending save (onRelease), goes read-only, and releases the lock.
 * Without navigator.locks (very old environment) acquire() resolves at once and
 * the instance acts as owner, which is the behavior from before this lock.
 * Classic script. Exposes NT.editorLock.create.
 */
(function (root) {
  "use strict";

  function randomId() {
    const c = root.crypto;
    if (c && typeof c.randomUUID === "function") return c.randomUUID();
    return Math.random().toString(36).slice(2) + Date.now().toString(36);
  }

  function report(error) {
    const fn = root.NT && root.NT.reportError;
    if (typeof fn === "function") fn(error, { boundary: "editor.lock" });
  }

  function create({
    name = "sympl-editor",
    locks = root.navigator && root.navigator.locks,
    channel,
    onRelease,
    claimIntervalMs = 500,
    stealAfterMs = 5000,
    onLost,
  } = {}) {
    const id = randomId();
    let owner = false;
    let releasing = false;
    let disposed = false;
    let done = false; // released or lost: this instance does not reacquire
    let release = null; // resolves the promise that holds the lock
    let claimTimer = null;
    let stealTimer = null;
    let acquirePromise = null;

    const ch = channel || (locks && typeof root.BroadcastChannel === "function" ? new root.BroadcastChannel(name) : null);

    function clearTimers() {
      if (claimTimer !== null) clearInterval(claimTimer);
      if (stealTimer !== null) clearTimeout(stealTimer);
      claimTimer = null;
      stealTimer = null;
    }

    function broadcastClaim() {
      if (ch) ch.postMessage({ type: "claim", id });
    }

    async function handleMessage(event) {
      const msg = event && event.data;
      if (!msg || msg.type !== "claim" || msg.id === id) return;
      if (!owner || releasing) return;
      releasing = true;
      try {
        if (typeof onRelease === "function") await onRelease();
      } catch (error) {
        // Hand over anyway: keeping the lock would block the new owner.
        report(error);
      }
      owner = false;
      done = true;
      if (release) release();
      release = null;
    }

    if (ch) ch.onmessage = handleMessage;

    function request(options) {
      // Holding the lock means keeping the callback's promise pending.
      const held = locks.request(name, options, (lock) => {
        // Even a stolen or disposed request may be granted later. Return then.
        if (owner || done || disposed || releasing || lock === null) return undefined;
        return new Promise((resolve) => {
          release = resolve;
          owner = true;
          clearTimers();
          if (onAcquired) onAcquired();
        });
      });
      held.catch((error) => {
        // A granted request is rejected only when it was stolen.
        if (error && error.name === "AbortError" && owner) {
          owner = false;
          done = true;
          release = null;
          if (typeof onLost === "function") onLost();
        } else if (!(error && error.name === "AbortError")) {
          report(error);
        }
      });
    }

    let onAcquired = null;

    function acquire() {
      if (acquirePromise) return acquirePromise;
      if (!locks || typeof locks.request !== "function") {
        owner = true;
        acquirePromise = Promise.resolve();
        return acquirePromise;
      }
      acquirePromise = new Promise((resolve) => {
        onAcquired = resolve;
        // Queue first, then claim, so the owner that receives the claim can see the waiter.
        request({});
        // Some implementations grant immediately. Then there is nothing left to wait for.
        if (owner) return;
        broadcastClaim();
        claimTimer = setInterval(broadcastClaim, claimIntervalMs);
        stealTimer = setTimeout(() => {
          stealTimer = null;
          if (!owner && !disposed) request({ steal: true });
        }, stealAfterMs);
      });
      return acquirePromise;
    }

    function dispose() {
      disposed = true;
      clearTimers();
      owner = false;
      if (release) release();
      release = null;
      if (ch) {
        ch.onmessage = null;
        ch.close();
      }
    }

    return { acquire, isOwner: () => owner, dispose };
  }

  const api = { create };
  const NT = (root.NT = root.NT || {});
  NT.editorLock = api;
  if (typeof module === "object" && module.exports) module.exports = api;
})(globalThis);
