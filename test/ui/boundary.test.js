"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { createDocument, installFakeNT } = require("./helpers.js");

const { reports } = installFakeNT();
require("../../ui/feedback.js");
const { boundary, slotBoundary } = require("../../ui/boundary.js");

test("isolates a throwing region", () => {
  reports.length = 0;
  const doc = createDocument();
  const el = doc.createElement("ul");
  el.append(doc.createElement("li"));

  const ok = boundary("rail", el, () => {
    throw new Error("x");
  });

  assert.equal(ok, false);
  assert.equal(el.children.length, 1);
  assert.equal(el.children[0].getAttribute("role"), "alert");
  assert.match(el.textContent, /この部分を表示できませんでした/);
  assert.equal(reports.length, 1);
  assert.equal(reports[0].error.code, "RENDER");
  assert.equal(reports[0].error.boundary, "rail");
  assert.equal(reports[0].options.boundary, "rail");
});

test("returns true and leaves the container alone when rendering succeeds", () => {
  reports.length = 0;
  const doc = createDocument();
  const el = doc.createElement("div");
  const child = doc.createElement("p");
  el.append(child);
  let ran = 0;

  const ok = boundary("tabs", el, () => {
    ran += 1;
  });

  assert.equal(ok, true);
  assert.equal(ran, 1);
  assert.deepEqual(el.children, [child]);
  assert.equal(reports.length, 0);
});

test("offers a retry button only when onRetry is given", () => {
  const doc = createDocument();
  const withRetry = doc.createElement("div");
  const calls = [];
  boundary("workspace", withRetry, () => {
    throw new Error("boom");
  }, { onRetry: () => calls.push("retry") });
  const button = withRetry.find((n) => n.tagName === "BUTTON");
  assert.equal(button.textContent, "再試行");
  button.click();
  assert.deepEqual(calls, ["retry"]);

  const without = doc.createElement("div");
  boundary("workspace", without, () => {
    throw new Error("boom");
  });
  assert.equal(without.find((n) => n.tagName === "BUTTON"), null);
});

test("reports, not throws, when even the fallback cannot be drawn", () => {
  reports.length = 0;
  const broken = {
    ownerDocument: null,
    replaceChildren() {
      throw new Error("detached");
    },
  };
  const ok = boundary("dialog", broken, () => {
    throw new Error("first");
  });
  assert.equal(ok, false);
  assert.equal(reports.length, 2);
  assert.deepEqual(reports.map((r) => r.options.boundary), ["dialog", "dialog.fallback"]);
});

// For a region with static DOM (such as Monaco's host), like the workspace,
// draw the fallback into a dedicated empty slot and leave the region's children alone
test("slotBoundary keeps #editor in the DOM when the workspace render throws", () => {
  reports.length = 0;
  const doc = createDocument();
  const main = doc.createElement("main");
  const editor = doc.createElement("div");
  editor.setAttribute("id", "editor");
  const slot = doc.createElement("div");
  slot.hidden = true;
  main.append(slot, editor);
  let fail = true;
  const render = () => {
    if (fail) throw new Error("broken record");
  };
  const retry = () => slotBoundary("editor.workspace", slot, render, { onRetry: retry });

  const ok = retry();

  assert.equal(ok, false);
  assert.ok(main.children.includes(editor));
  assert.equal(editor.parentNode, main);
  assert.equal(slot.hidden, false);
  assert.match(slot.textContent, /この部分を表示できませんでした/);
  assert.equal(reports[0].options.boundary, "editor.workspace");

  fail = false;
  slot.find((n) => n.tagName === "BUTTON").click();

  assert.equal(slot.hidden, true);
  assert.equal(slot.children.length, 0);
  assert.ok(main.children.includes(editor));
});

test("slotBoundary leaves the slot hidden and empty when rendering succeeds", () => {
  const doc = createDocument();
  const slot = doc.createElement("div");
  slot.hidden = true;
  assert.equal(slotBoundary("editor.workspace", slot, () => {}), true);
  assert.equal(slot.hidden, true);
  assert.equal(slot.children.length, 0);
});
