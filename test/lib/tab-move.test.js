"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { moveTabs, rangeBetween } = require("../../lib/tab-move.js");

const tab = (id) => ({ id, title: id, content: id });
const mkState = () => ({
  activeDocumentId: "a",
  documents: [
    { id: "a", updatedAt: 1, activeTabId: "a2", tabs: ["a1", "a2", "a3"].map(tab) },
    { id: "b", updatedAt: 2, activeTabId: "b1", tabs: ["b1", "b2"].map(tab) },
  ],
});
const deps = () => {
  let n = 0;
  return { createTab: () => tab(`new${++n}`), now: () => 50 };
};
const ids = (state, docId) => state.documents.find((doc) => doc.id === docId).tabs.map((t) => t.id);

test("moveTabs: reorders within a document", () => {
  const state = mkState();
  const fx = moveTabs(state, ["a3"], "a", "a1", deps());
  assert.deepEqual(ids(state, "a"), ["a3", "a1", "a2"]);
  assert.deepEqual(fx, { changed: true, movedIds: ["a3"], filledDocIds: [] });
  assert.equal(state.documents[0].updatedAt, 50);
  assert.equal(state.documents[1].updatedAt, 2);
});

test("moveTabs: no beforeTabId puts the tabs at the end", () => {
  const state = mkState();
  moveTabs(state, ["a1"], "a", null, deps());
  assert.deepEqual(ids(state, "a"), ["a2", "a3", "a1"]);
});

test("moveTabs: moves several tabs into another document in the given order", () => {
  const state = mkState();
  const fx = moveTabs(state, ["a3", "a1"], "b", "b2", deps());
  assert.deepEqual(ids(state, "a"), ["a2"]);
  assert.deepEqual(ids(state, "b"), ["b1", "a3", "a1", "b2"]);
  assert.deepEqual(fx.movedIds, ["a3", "a1"]);
  // The destination is newer than the source (so it comes first in the list)
  assert.equal(state.documents[1].updatedAt, 50);
  assert.equal(state.documents[0].updatedAt, 49);
});

test("moveTabs: the open tab moved away falls back to the first tab left", () => {
  const state = mkState();
  moveTabs(state, ["a2"], "b", null, deps());
  assert.equal(state.documents[0].activeTabId, "a1");
  assert.equal(state.documents[1].activeTabId, "b1");
});

test("moveTabs: a document left empty gets one new tab", () => {
  const state = mkState();
  const fx = moveTabs(state, ["b1", "b2"], "a", "a1", deps());
  assert.deepEqual(ids(state, "a"), ["b1", "b2", "a1", "a2", "a3"]);
  assert.deepEqual(ids(state, "b"), ["new1"]);
  assert.equal(state.documents[1].activeTabId, "new1");
  assert.deepEqual(fx.filledDocIds, ["b"]);
});

test("moveTabs: dropping where the tabs already are changes nothing", () => {
  const state = mkState();
  assert.deepEqual(moveTabs(state, ["a2"], "a", "a3", deps()), { changed: false, movedIds: [], filledDocIds: [] });
  assert.deepEqual(mkState(), state);
});

test("moveTabs: unknown tabs and documents are ignored", () => {
  const state = mkState();
  assert.equal(moveTabs(state, ["zz"], "a", null, deps()).changed, false);
  assert.equal(moveTabs(state, ["a1"], "zz", null, deps()).changed, false);
  assert.equal(moveTabs(state, ["a1", "a1", "zz"], "b", "missing", deps()).changed, true);
  assert.deepEqual(ids(state, "b"), ["b1", "b2", "a1"]);
});

test("rangeBetween: both ends included, in either direction", () => {
  const order = ["a", "b", "c", "d"];
  assert.deepEqual(rangeBetween(order, "b", "d"), ["b", "c", "d"]);
  assert.deepEqual(rangeBetween(order, "d", "b"), ["b", "c", "d"]);
  assert.deepEqual(rangeBetween(order, null, "c"), ["c"]);
  assert.deepEqual(rangeBetween(order, "a", "zz"), []);
});
