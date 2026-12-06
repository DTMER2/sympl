"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const {
  RECORD_KEY,
  readRecord,
  writeRecord,
  planStartup,
  retryDelay,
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
