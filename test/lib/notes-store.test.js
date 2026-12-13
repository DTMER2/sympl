"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");

const E = require("../../lib/errors.js");
require("../../lib/storage.js");
const STORE_PATH = path.join(__dirname, "..", "..", "lib", "notes-store.js");

const INDEX_KEY = "notes.v2.index";
const docKey = (id) => `notes.v2.doc.${id}`;

// Fake for chrome.storage.local. Records calls.
function fakeArea(initial = {}) {
  const data = { ...structuredClone(initial) };
  const calls = { get: [], set: [], remove: [] };
  return {
    data,
    calls,
    async get(keys) {
      calls.get.push(keys);
      if (keys === null || keys === undefined) return structuredClone(data);
      const list = Array.isArray(keys) ? keys : [keys];
      return Object.fromEntries(list.filter((k) => k in data).map((k) => [k, structuredClone(data[k])]));
    },
    async set(items) {
      calls.set.push(structuredClone(items));
      Object.assign(data, structuredClone(items));
    },
    async remove(keys) {
      const list = Array.isArray(keys) ? keys : [keys];
      calls.remove.push(list);
      for (const k of list) delete data[k];
    },
  };
}

function setup(t, area) {
  const prev = globalThis.chrome;
  globalThis.chrome = { storage: { local: area } };
  t.after(() => { globalThis.chrome = prev; });
  t.mock.method(console, "warn", () => {});
  t.mock.method(console, "error", () => {});
  // The store keeps the previous strings internally, so reload it for each test
  delete require.cache[require.resolve(STORE_PATH)];
  return require(STORE_PATH);
}

function makeDoc(i, tabs = 3) {
  return {
    id: `doc-${i}`,
    title: `Doc ${i}`,
    createdAt: 1000 + i,
    updatedAt: 2000 + i,
    activeTabId: `tab-${i}-0`,
    tabs: Array.from({ length: tabs }, (_, j) => ({
      id: `tab-${i}-${j}`,
      title: `タブ ${j + 1}`,
      content: `key: value ${i}-${j}\n`.repeat(20),
      createdAt: 1000,
      updatedAt: 1000,
    })),
  };
}

function makeState(n) {
  return { documents: Array.from({ length: n }, (_, i) => makeDoc(i)), activeDocumentId: "doc-0" };
}

test("save writes the index and only the changed document in a single set", async (t) => {
  const area = fakeArea();
  const store = setup(t, area);
  const state = makeState(30);
  assert.equal((await store.save(state)).value.written, 30);
  area.calls.set.length = 0;

  state.documents[7].tabs[1].content += "x";
  const result = await store.save(state);

  assert.deepEqual(result, { ok: true, value: { written: 1 } });
  assert.equal(area.calls.set.length, 1);
  assert.deepEqual(Object.keys(area.calls.set[0]).sort(), [INDEX_KEY, docKey("doc-7")].sort());
  assert.deepEqual(area.data[INDEX_KEY], { docIds: state.documents.map((d) => d.id), activeDocumentId: "doc-0" });
});

test("a second save without changes does not call set", async (t) => {
  const area = fakeArea();
  const store = setup(t, area);
  const state = makeState(3);
  await store.save(state);
  area.calls.set.length = 0;
  const result = await store.save(state);
  assert.deepEqual(result, { ok: true, value: { written: 0 } });
  assert.equal(area.calls.set.length, 0);
});

test("changing only the active document writes only the index", async (t) => {
  const area = fakeArea();
  const store = setup(t, area);
  const state = makeState(3);
  await store.save(state);
  area.calls.set.length = 0;
  state.activeDocumentId = "doc-2";
  assert.deepEqual(await store.save(state), { ok: true, value: { written: 0 } });
  assert.deepEqual(Object.keys(area.calls.set[0]), [INDEX_KEY]);
});

test("deleting a document removes its key and drops it from the index", async (t) => {
  const area = fakeArea();
  const store = setup(t, area);
  const state = makeState(3);
  await store.save(state);
  state.documents.splice(1, 1);
  const result = await store.save(state);
  assert.equal(result.ok, true);
  assert.deepEqual(area.calls.remove, [[docKey("doc-1")]]);
  assert.deepEqual(area.data[INDEX_KEY].docIds, ["doc-0", "doc-2"]);
  assert.equal(docKey("doc-1") in area.data, false);
});

test("load removes a leftover yamlNotes.v1", async (t) => {
  const area = fakeArea({ "yamlNotes.v1": { documents: [makeDoc(1)] } });
  const store = setup(t, area);
  const result = await store.load();
  assert.equal(result.ok, true);
  assert.deepEqual(result.value, { documents: [], activeDocumentId: null });
  assert.deepEqual(area.calls.remove, [["yamlNotes.v1"]]);
});

test("load reads the index and every document with a single get", async (t) => {
  const area = fakeArea();
  const writer = setup(t, area);
  const state = makeState(4);
  await writer.save(state);
  const store = setup(t, area);
  area.calls.get.length = 0;
  const result = await store.load();
  assert.equal(area.calls.get.length, 1);
  assert.deepEqual(result, { ok: true, value: state });
  // Right after loading, nothing is written if nothing changed
  area.calls.set.length = 0;
  assert.deepEqual(await store.save(result.value), { ok: true, value: { written: 0 } });
  assert.equal(area.calls.set.length, 0);
});

test("mutating the saved state afterwards does not change the remembered strings", async (t) => {
  const area = fakeArea();
  const store = setup(t, area);
  const state = makeState(2);
  await store.save(state);
  state.documents[0].title = "changed";
  area.calls.set.length = 0;
  const result = await store.save(state);
  assert.equal(result.value.written, 1);
  assert.deepEqual(Object.keys(area.calls.set[0]).sort(), [INDEX_KEY, docKey("doc-0")].sort());
});

test("the object passed to set is not the live document", async (t) => {
  let captured = null;
  const area = fakeArea();
  area.set = async (items) => { captured = items; };
  const store = setup(t, area);
  const state = makeState(1);
  await store.save(state);
  state.documents[0].title = "later edit";
  assert.equal(captured[docKey("doc-0")].title, "Doc 0");
});

test("save maps quota errors to STORAGE_QUOTA and retries the same docs next time", async (t) => {
  const area = fakeArea();
  const store = setup(t, area);
  const state = makeState(2);
  const realSet = area.set;
  area.set = async () => { throw new Error("QUOTA_BYTES quota exceeded"); };
  const failed = await store.save(state);
  assert.equal(failed.ok, false);
  assert.equal(failed.error.code, "STORAGE_QUOTA");
  assert.ok(failed.error instanceof E.AppError);

  area.set = realSet;
  const retried = await store.save(state);
  assert.deepEqual(retried, { ok: true, value: { written: 2 } });
});

test("load rejection becomes STORAGE_READ", async (t) => {
  const area = fakeArea();
  area.get = async () => { throw new Error("IO error"); };
  const store = setup(t, area);
  const result = await store.load();
  assert.equal(result.ok, false);
  assert.equal(result.error.code, "STORAGE_READ");
});

test("broken stored values normalize to an empty state with ok:true", async (t) => {
  const area = fakeArea({ [INDEX_KEY]: "garbage", [docKey("x")]: 42 });
  const store = setup(t, area);
  assert.deepEqual(await store.load(), { ok: true, value: { documents: [], activeDocumentId: null } });
});

test("an index pointing at a missing document skips it", async (t) => {
  const area = fakeArea({ [INDEX_KEY]: { docIds: ["doc-1", "gone"], activeDocumentId: "gone" }, [docKey("doc-1")]: makeDoc(1) });
  const store = setup(t, area);
  const result = await store.load();
  assert.deepEqual(result.value.documents.map((d) => d.id), ["doc-1"]);
  assert.equal(result.value.activeDocumentId, null);
});

test("normalizeState fills defaults and drops duplicates", (t) => {
  const store = setup(t, fakeArea());
  const s = store.normalizeState({
    documents: [
      { id: "a", title: " ", tabs: [] },
      { id: "a", title: "dup" },
      null,
    ],
    activeDocumentId: "a",
  });
  assert.equal(s.documents.length, 1);
  assert.equal(s.documents[0].title, "無題のドキュメント");
  assert.equal(s.documents[0].tabs.length, 1);
  assert.equal(s.documents[0].activeTabId, s.documents[0].tabs[0].id);
  assert.equal(s.activeDocumentId, "a");
});

test("notesStore is exposed on NT", (t) => {
  const store = setup(t, fakeArea());
  assert.equal(globalThis.NT.notesStore, store);
});

test("load brings back doc keys missing from the index, and the next save puts them in the index", async (t) => {
  const area = fakeArea({
    [INDEX_KEY]: { docIds: ["doc-1"], activeDocumentId: "doc-1" },
    [docKey("doc-1")]: makeDoc(1),
    [docKey("doc-9")]: makeDoc(9),
    [docKey("doc-5")]: makeDoc(5),
  });
  const store = setup(t, area);
  const loaded = await store.load();
  assert.deepEqual(loaded.value.documents.map((d) => d.id), ["doc-1", "doc-5", "doc-9"]);
  assert.equal(loaded.value.activeDocumentId, "doc-1");
  assert.deepEqual(area.calls.remove, []);

  const saved = await store.save(loaded.value);
  assert.equal(saved.ok, true);
  assert.equal(area.calls.set.length, 1);
  assert.deepEqual(area.data[INDEX_KEY].docIds, ["doc-1", "doc-5", "doc-9"]);
  assert.equal(docKey("doc-9") in area.data, true);
});

test("a key written by this save is not removed by a pending removal", async (t) => {
  const area = fakeArea();
  const store = setup(t, area);
  const state = makeState(2);
  await store.save(state);

  // Delete doc-1, but remove fails and it stays in pendingRemovals
  const removed = state.documents.splice(1, 1)[0];
  const realRemove = area.remove;
  area.remove = async () => { throw new Error("IO error"); };
  assert.equal((await store.save(state)).ok, true);
  area.remove = realRemove;

  // A document with the same id came back (saved from another tab, undo, etc.)
  state.documents.push(removed);
  assert.equal((await store.save(state)).ok, true);
  assert.equal(docKey("doc-1") in area.data, true);
  assert.deepEqual(area.data[INDEX_KEY].docIds, ["doc-0", "doc-1"]);
  for (const call of area.calls.remove) assert.equal(call.includes(docKey("doc-1")), false);
});
