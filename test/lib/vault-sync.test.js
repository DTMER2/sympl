"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const {
  RECORD_KEY,
  readRecord,
  writeRecord,
  planStartup,
  retryDelay,
  knownHashes,
  applySaveResult,
} = require("../../lib/vault-sync.js");

const notes = (...titles) => ({
  documents: titles.map((title, index) => ({ id: `doc-${index}`, title, tabs: [] })),
  activeDocumentId: null,
});

function memoryStorage(initial = {}) {
  const values = { ...initial };
  return {
    values,
    async get(keys) {
      return { ok: true, value: Object.fromEntries(keys.filter((k) => k in values).map((k) => [k, values[k]])) };
    },
    async set(items) {
      Object.assign(values, JSON.parse(JSON.stringify(items)));
      return { ok: true, value: undefined };
    },
  };
}

const vault = (state, extra = {}) => ({
  state,
  hashes: { "tab-1": "h-folder" },
  docIds: ["doc-0"],
  root: "/notes",
  ...extra,
});

const record = (extra = {}) => ({
  root: "/notes",
  hashes: { "tab-1": "h-base" },
  docIds: ["doc-0"],
  unsynced: false,
  ...extra,
});

test("the record is written and read back", async () => {
  const storage = memoryStorage();
  await writeRecord(storage, { root: "/notes", hashes: { a: "1" }, docIds: ["d"], unsynced: true }, 42);
  assert.deepEqual((await readRecord(storage)).value, {
    root: "/notes",
    hashes: { a: "1" },
    docIds: ["d"],
    unsynced: true,
    at: 42,
  });
});

test("a missing or broken record reads as null", async () => {
  assert.equal((await readRecord(memoryStorage())).value, null);
  assert.equal((await readRecord(memoryStorage({ [RECORD_KEY]: "x" }))).value, null);
  assert.equal((await readRecord(memoryStorage({ [RECORD_KEY]: { hashes: {} } }))).value, null);
});

test("with the folder reachable, its notes are opened", () => {
  const plan = planStartup({ vault: vault(notes("folder")), mirror: notes("copy"), record: record() });
  assert.deepEqual(plan, { use: "vault", hashes: { "tab-1": "h-folder" }, docIds: ["doc-0"], dirty: false });
});

test("edits the folder lacks are opened and sent against the last known base", () => {
  const plan = planStartup({
    vault: vault(notes("folder")),
    mirror: notes("copy"),
    record: record({ unsynced: true }),
  });
  assert.deepEqual(plan, { use: "mirror", hashes: { "tab-1": "h-base" }, docIds: ["doc-0"], dirty: true });
});

test("unsynced edits of another folder are not sent to this one", () => {
  const plan = planStartup({
    vault: vault(notes("folder"), { root: "/other" }),
    mirror: notes("copy"),
    record: record({ unsynced: true }),
  });
  assert.equal(plan.use, "vault");
});

test("the first connection moves the browser's notes into an empty folder", () => {
  assert.equal(planStartup({ vault: vault(notes()), mirror: notes("copy"), record: null }).use, "import");
  assert.equal(planStartup({ vault: vault(notes()), mirror: notes(), record: null }).use, "vault");
});

test("an emptied folder that was used before is not refilled from the browser", () => {
  assert.equal(planStartup({ vault: vault(notes()), mirror: notes("copy"), record: record() }).use, "vault");
});

test("with the folder unreachable, the copy is opened if the folder was used", () => {
  assert.deepEqual(planStartup({ vault: null, mirror: notes("copy"), record: record() }), {
    use: "mirror",
    hashes: { "tab-1": "h-base" },
    docIds: ["doc-0"],
    dirty: false,
  });
  assert.equal(planStartup({ vault: null, mirror: notes("copy"), record: record({ unsynced: true }) }).dirty, true);
  assert.equal(planStartup({ vault: null, mirror: notes("copy"), record: null }).use, "browser");
});

test("retries back off, then settle", () => {
  assert.deepEqual([0, 1, 2, 3, 9].map(retryDelay), [5000, 15000, 60000, 180000, 180000]);
});

/* ---------- applySaveResult / knownHashes ---------- */

const mkTab = (id, content = "", title = id) => ({ id, title, content, createdAt: 1, updatedAt: 1 });
const mkState = () => ({
  documents: [
    { id: "d1", title: "d1", updatedAt: 10, activeTabId: "t1", tabs: [mkTab("t1", "a"), mkTab("t2", "b")] },
    { id: "d2", title: "d2", updatedAt: 20, activeTabId: "t3", tabs: [mkTab("t3", "c")] },
  ],
  activeDocumentId: "d2",
});
const deps = () => {
  let n = 0;
  let t = 100;
  return { createId: (prefix) => `${prefix}-new${++n}`, now: () => ++t };
};
const noEffects = { changed: false, conflictCount: 0, contentChanged: [], disposedTabIds: [] };

test("knownHashes: keeps only tab ids in the state", () => {
  const out = knownHashes(mkState(), { t1: "h1", t3: "h3", ghost: "hx" });
  assert.deepEqual(out, { t1: "h1", t3: "h3" });
  assert.deepEqual(knownHashes(mkState(), undefined), {});
});

test("applySaveResult: updated with same content only stores the hash", () => {
  const state = mkState();
  const hashes = {};
  const fx = applySaveResult(state, hashes, { updated: [{ tabId: "t1", content: "a", hash: "H" }] }, deps());
  assert.deepEqual(fx, noEffects);
  assert.deepEqual(hashes, { t1: "H" });
  assert.equal(state.documents[0].tabs[0].updatedAt, 1);
});

test("applySaveResult: updated with new content replaces it", () => {
  const state = mkState();
  const hashes = {};
  const fx = applySaveResult(state, hashes, { updated: [{ tabId: "t1", content: "new", hash: "H" }, { tabId: "zz", content: "x" }] }, deps());
  assert.deepEqual(fx, { changed: true, conflictCount: 0, contentChanged: ["t1"], disposedTabIds: [] });
  assert.equal(state.documents[0].tabs[0].content, "new");
  assert.equal(state.documents[0].tabs[0].updatedAt, 101);
  assert.deepEqual(hashes, { t1: "H" });
});

test("applySaveResult: conflict puts a copy after the tab and gives the original the folder content", () => {
  const state = mkState();
  const hashes = { t1: "old" };
  const fx = applySaveResult(state, hashes, { conflicts: [{ tabId: "t1", content: "folder", hash: "H" }] }, deps());
  const doc = state.documents[0];
  assert.deepEqual(doc.tabs.map((t) => t.id), ["t1", "tab-new1", "t2"]);
  assert.equal(doc.tabs[0].content, "folder");
  assert.equal(doc.tabs[1].content, "a");
  assert.equal(doc.tabs[1].title, "t1（競合コピー）");
  assert.equal(doc.tabs[1].createdAt, 101);
  assert.equal(doc.tabs[1].updatedAt, 102);
  assert.equal(doc.tabs[0].updatedAt, 103);
  assert.equal(doc.updatedAt, 104);
  assert.equal(doc.activeTabId, "t1");
  assert.deepEqual(hashes, { t1: "H" });
  assert.deepEqual(fx, { changed: true, conflictCount: 1, contentChanged: ["t1"], disposedTabIds: [] });
});

test("applySaveResult: conflict with deleted replaces the tab by the copy", () => {
  const state = mkState();
  const hashes = { t1: "old", t2: "h2" };
  const fx = applySaveResult(state, hashes, { conflicts: [{ tabId: "t1", deleted: true }] }, deps());
  const doc = state.documents[0];
  assert.deepEqual(doc.tabs.map((t) => t.id), ["tab-new1", "t2"]);
  assert.equal(doc.tabs[0].content, "a");
  assert.equal(doc.activeTabId, "tab-new1");
  assert.deepEqual(hashes, { t2: "h2" });
  assert.deepEqual(fx, { changed: true, conflictCount: 1, contentChanged: [], disposedTabIds: ["t1"] });
});

test("applySaveResult: removed tab moves the active tab to the previous one", () => {
  const state = mkState();
  state.documents[0].activeTabId = "t2";
  const hashes = { t2: "h2" };
  const fx = applySaveResult(state, hashes, { removed: ["t2", "nope"] }, deps());
  assert.deepEqual(state.documents[0].tabs.map((t) => t.id), ["t1"]);
  assert.equal(state.documents[0].activeTabId, "t1");
  assert.deepEqual(hashes, {});
  assert.deepEqual(fx, { changed: true, conflictCount: 0, contentChanged: [], disposedTabIds: ["t2"] });
});

test("applySaveResult: removing the first active tab falls back to the new first tab", () => {
  const state = mkState();
  applySaveResult(state, {}, { removed: ["t1"] }, deps());
  assert.equal(state.documents[0].activeTabId, "t2");
});

test("applySaveResult: last tab removed drops the doc and falls back to the most recent doc", () => {
  const state = mkState();
  const fx = applySaveResult(state, { t3: "h" }, { removed: ["t3"] }, deps());
  assert.deepEqual(state.documents.map((d) => d.id), ["d1"]);
  assert.equal(state.activeDocumentId, "d1");
  assert.deepEqual(fx.disposedTabIds, ["t3"]);
  const empty = { documents: [{ id: "d", updatedAt: 1, tabs: [mkTab("x")] }], activeDocumentId: "d" };
  applySaveResult(empty, {}, { removed: ["x"] }, deps());
  assert.equal(empty.activeDocumentId, null);
});

test("applySaveResult: removedDocuments drops docs, their hashes and models", () => {
  const state = mkState();
  state.activeDocumentId = "d1";
  const hashes = { t1: "1", t2: "2", t3: "3" };
  const fx = applySaveResult(state, hashes, { removedDocuments: ["d1", "nope"] }, deps());
  assert.deepEqual(state.documents.map((d) => d.id), ["d2"]);
  assert.equal(state.activeDocumentId, "d2");
  assert.deepEqual(hashes, { t3: "3" });
  assert.deepEqual(fx, { changed: true, conflictCount: 0, contentChanged: [], disposedTabIds: ["t1", "t2"] });
});

test("applySaveResult: malformed results change nothing", () => {
  for (const result of [null, undefined, "x", 3]) {
    const state = mkState();
    assert.deepEqual(applySaveResult(state, {}, result, deps()), noEffects);
    assert.deepEqual(state, mkState());
  }
  const state = mkState();
  const fx = applySaveResult(state, {}, { updated: 1, conflicts: "a", removed: {}, removedDocuments: null }, deps());
  assert.deepEqual(fx, noEffects);
  assert.deepEqual(state, mkState());
});
