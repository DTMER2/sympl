"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { create } = require("../../lib/editor-lock.js");

const tick = (ms = 0) => new Promise((r) => setTimeout(r, ms));

function abortError() {
  const e = new Error("stolen");
  e.name = "AbortError";
  return e;
}

// Minimal Web Locks: exclusive queue, {steal} rejects the holder and grants now.
function fakeLocks() {
  let holder = null; // { reject, done }
  const queue = [];
  function grant(entry) {
    holder = entry;
    Promise.resolve(entry.cb({ name: "x" })).then(
      (v) => finish(entry, () => entry.resolve(v)),
      (e) => finish(entry, () => entry.reject(e)),
    );
  }
  function finish(entry, settle) {
    if (entry.aborted) return;
    settle();
    if (holder === entry) {
      holder = null;
      const next = queue.shift();
      if (next) grant(next);
    }
  }
  return {
    request(_name, options, cb) {
      return new Promise((resolve, reject) => {
        const entry = { cb, resolve, reject, aborted: false };
        if (options && options.steal) {
          if (holder) {
            holder.aborted = true;
            holder.reject(abortError());
          }
          grant(entry);
        } else if (holder) queue.push(entry);
        else grant(entry);
      });
    },
  };
}

// BroadcastChannel hub: async delivery to all other channels of the same name.
function fakeHub() {
  const channels = [];
  return function make(name) {
    const ch = {
      name,
      onmessage: null,
      postMessage(data) {
        for (const other of channels) {
          if (other !== ch && other.name === name) {
            setTimeout(() => other.onmessage && other.onmessage({ data }), 0);
          }
        }
      },
      close() {
        const i = channels.indexOf(ch);
        if (i >= 0) channels.splice(i, 1);
      },
    };
    channels.push(ch);
    return ch;
  };
}

function setup(extra = {}) {
  const locks = fakeLocks();
  const hub = fakeHub();
  const make = (opts = {}) =>
    create({ locks, channel: hub("t"), claimIntervalMs: 10, stealAfterMs: 200, ...extra, ...opts });
  return { make };
}

test("first instance acquires immediately", async () => {
  const { make } = setup();
  const a = make();
  await a.acquire();
  assert.equal(a.isOwner(), true);
  a.dispose();
});

test("onRelease completes before the claimer's acquire resolves", async () => {
  const { make } = setup();
  const log = [];
  let finishSave;
  const a = make({
    onRelease: async () => {
      log.push("flush-start");
      await new Promise((r) => (finishSave = r));
      log.push("flush-end");
    },
  });
  await a.acquire();
  const b = make();
  const pb = b.acquire().then(() => log.push("b-acquired"));
  await tick(30);
  assert.deepEqual(log, ["flush-start"]);
  assert.equal(a.isOwner(), true);
  finishSave();
  await pb;
  assert.deepEqual(log, ["flush-start", "flush-end", "b-acquired"]);
  assert.equal(a.isOwner(), false);
  assert.equal(b.isOwner(), true);
  a.dispose();
  b.dispose();
});

test("onRelease throwing still hands over", async () => {
  const { make } = setup();
  const a = make({ onRelease: async () => { throw new Error("boom"); } });
  const orig = globalThis.NT && globalThis.NT.reportError;
  const reported = [];
  globalThis.NT = Object.assign(globalThis.NT || {}, {
    reportError: (e, o) => reported.push([e.message, o.boundary]),
  });
  try {
    await a.acquire();
    const b = make();
    await b.acquire();
    assert.equal(b.isOwner(), true);
    assert.equal(a.isOwner(), false);
    assert.deepEqual(reported, [["boom", "editor.lock"]]);
    a.dispose();
    b.dispose();
  } finally {
    globalThis.NT.reportError = orig;
  }
});

test("a claim while not owner is ignored", async () => {
  const { make } = setup();
  let released = 0;
  const a = make({ onRelease: async () => { released += 1; } });
  const b = make({ onRelease: async () => { released += 1; } });
  await a.acquire();
  const pb = b.acquire();
  await pb;
  // b is owner now; a (released) hears further claims and must stay quiet
  assert.equal(released, 1);
  await tick(40);
  assert.equal(released, 1);
  a.dispose();
  b.dispose();
});

test("two racing claimers both get the lock in sequence", async () => {
  const { make } = setup();
  const order = [];
  const mk = (n) => make({ onRelease: async () => { order.push(`release-${n}`); } });
  const a = mk("a");
  await a.acquire();
  const b = mk("b");
  const c = mk("c");
  const pb = b.acquire().then(() => order.push("acq-b"));
  const pc = c.acquire().then(() => order.push("acq-c"));
  await Promise.all([pb, pc]);
  assert.deepEqual(order, ["release-a", "acq-b", "release-b", "acq-c"]);
  assert.equal(c.isOwner(), true);
  assert.equal(a.isOwner() || b.isOwner(), false);
  a.dispose();
  b.dispose();
  c.dispose();
});

test("steals after the timeout when the owner never answers; old owner is told", async () => {
  const { make } = setup();
  let lost = 0;
  const a = make({ onRelease: () => new Promise(() => {}), onLost: () => { lost += 1; } });
  await a.acquire();
  const b = make({ stealAfterMs: 60 });
  await b.acquire();
  assert.equal(b.isOwner(), true);
  assert.equal(lost, 1);
  assert.equal(a.isOwner(), false);
  a.dispose();
  b.dispose();
});

test("without locks the instance is owner immediately", async () => {
  const ch = fakeHub()("t");
  const a = create({ locks: null, channel: ch });
  await a.acquire();
  assert.equal(a.isOwner(), true);
  a.dispose();
});

test("dispose releases the lock and clears timers", async () => {
  const { make } = setup();
  const a = make();
  await a.acquire();
  const b = make({ stealAfterMs: 60000 });
  const pb = b.acquire();
  b.dispose(); // timers cleared; a never hears a further claim
  a.dispose(); // releases the lock
  assert.equal(a.isOwner(), false);
  const c = make();
  await c.acquire();
  assert.equal(c.isOwner(), true);
  c.dispose();
  void pb;
});
