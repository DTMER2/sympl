"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { createDocument, installFakeNT } = require("./helpers.js");

const { AppError } = installFakeNT();
const feedback = require("../../ui/feedback.js");

test("describeError returns the agreed copy for every code", () => {
  const expected = {
    STORAGE_READ: ["保存データを読み込めませんでした", ["reload"]],
    STORAGE_WRITE: ["保存できませんでした", ["retry", "export"]],
    STORAGE_QUOTA: ["保存容量が足りません", ["export", "retry"]],
    HOST_UNAVAILABLE: ["フォルダに接続できません", ["reconnect"]],
    HOST_TIMEOUT: ["フォルダの応答がありません", ["reconnect", "retry"]],
    RENDER: ["この部分を表示できませんでした", ["retry"]],
    PROTOCOL: ["問題が発生しました", ["reload"]],
  };
  for (const [code, [title, actions]] of Object.entries(expected)) {
    const described = feedback.describeError(new AppError(code, "x"));
    assert.equal(described.title, title, code);
    assert.deepEqual(described.actions, actions, code);
    assert.ok(described.body.length > 0, code);
  }
});

// Images live in IndexedDB, so deleting images does not free chrome.storage.local
test("describeError quota body points at documents/tabs, not images", () => {
  assert.equal(
    feedback.describeError(new AppError("STORAGE_QUOTA", "x")).body,
    "使っていないドキュメントやタブを削除してから再試行してください。先に書き出して控えを取ってください。"
  );
});

test("describeError falls back for unknown or missing errors", () => {
  assert.equal(feedback.describeError(undefined).title, "問題が発生しました");
  assert.equal(feedback.describeError(new Error("plain")).title, "問題が発生しました");
});

test("describeError returns a fresh actions array each call", () => {
  const first = feedback.describeError(new AppError("STORAGE_WRITE", "x"));
  first.actions.push("reload");
  assert.deepEqual(feedback.describeError(new AppError("STORAGE_WRITE", "x")).actions, ["retry", "export"]);
});

test("ACTION_LABELS names every action in Japanese", () => {
  assert.deepEqual(feedback.ACTION_LABELS, {
    retry: "再試行",
    reload: "再読み込み",
    export: "書き出す",
    reconnect: "再接続",
  });
});

test("renderFallback error has role=alert and replaces the container", () => {
  const doc = createDocument();
  const container = doc.createElement("div");
  container.append(doc.createElement("p"));
  const el = feedback.renderFallback(container, { kind: "error", title: "T", body: "B", actions: [] });
  assert.equal(container.children.length, 1);
  assert.equal(container.children[0], el);
  assert.equal(el.getAttribute("role"), "alert");
  assert.equal(el.getAttribute("data-kind"), "error");
  assert.match(el.textContent, /T/);
  assert.match(el.textContent, /B/);
});

test("renderFallback empty and loading have no alert role", () => {
  const doc = createDocument();
  const empty = feedback.renderFallback(doc.createElement("div"), { kind: "empty", title: "空", body: "", actions: [] });
  assert.equal(empty.getAttribute("role"), null);
  const loading = feedback.renderFallback(doc.createElement("div"), { kind: "loading", title: "読み込み中", actions: [] });
  assert.equal(loading.getAttribute("role"), null);
  assert.equal(loading.getAttribute("aria-busy"), "true");
});

test("renderFallback wires action buttons and can focus the first one", () => {
  const doc = createDocument();
  const calls = [];
  const el = feedback.renderFallback(doc.createElement("div"), {
    kind: "error",
    title: "T",
    body: "B",
    actions: [
      { label: "再読み込み", onSelect: () => calls.push("reload"), primary: true },
      { label: "書き出す", onSelect: () => calls.push("export") },
    ],
    focus: true,
  });
  const buttons = el.all().filter((n) => n.tagName === "BUTTON");
  assert.deepEqual(buttons.map((b) => b.textContent), ["再読み込み", "書き出す"]);
  assert.equal(buttons[0].className, "filled-btn");
  assert.equal(buttons[1].className, "text-btn");
  assert.equal(buttons[0].focused, true);
  buttons[1].click();
  assert.deepEqual(calls, ["export"]);
});

test("downloadText saves the text through a temporary download link", async () => {
  const doc = createDocument();
  const created = [];
  const revoked = [];
  const urlApi = {
    createObjectURL: (blob) => {
      created.push(blob);
      return "blob:fake";
    },
    revokeObjectURL: (url) => revoked.push(url),
  };
  const anchors = [];
  const createElement = doc.createElement;
  doc.createElement = (tag) => {
    const el = createElement(tag);
    if (el.tagName === "A") anchors.push(el);
    return el;
  };
  feedback.downloadText("ノート.yaml", "a: 1\n", { document: doc, URL: urlApi });
  assert.equal(created.length, 1);
  assert.equal(await created[0].text(), "a: 1\n");
  assert.equal(anchors.length, 1);
  assert.equal(anchors[0].download, "ノート.yaml");
  assert.equal(anchors[0].href, "blob:fake");
  assert.equal(anchors[0].clicked, 1);
  assert.equal(anchors[0].parentNode, null, "link is removed after the click");
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.deepEqual(revoked, ["blob:fake"]);
});

test("shouldNotify surfaces save, load and Vault failures only", () => {
  const quiet = ["editor.settings", "editor.images"];
  const yes = ["STORAGE_READ", "STORAGE_WRITE", "STORAGE_QUOTA", "HOST_UNAVAILABLE", "HOST_TIMEOUT"];
  for (const code of yes) {
    assert.equal(feedback.shouldNotify(new AppError(code, "x", { boundary: "storage" }), { level: "warn", quietBoundaries: quiet }), true, code);
  }
  for (const code of ["RENDER", "PROTOCOL", "UNKNOWN", "CONTEXT_INVALIDATED", "TIMEOUT"]) {
    assert.equal(feedback.shouldNotify(new AppError(code, "x"), { level: "error" }), false, code);
  }
});

test("shouldNotify stays quiet for settings and image failures and debug reports", () => {
  const quiet = ["editor.settings", "editor.images"];
  assert.equal(feedback.shouldNotify(new AppError("STORAGE_QUOTA", "x", { boundary: "editor.settings" }), { level: "warn", quietBoundaries: quiet }), false);
  assert.equal(feedback.shouldNotify(new AppError("STORAGE_WRITE", "x", { boundary: "editor.images" }), { level: "warn", quietBoundaries: quiet }), false);
  assert.equal(feedback.shouldNotify(new AppError("STORAGE_WRITE", "x", { boundary: "storage" }), { level: "debug" }), false);
  assert.equal(feedback.shouldNotify(null), false);
});

// A failed settings save is different from a failed note save (QUIET_BOUNDARIES in editor.js)
test("shouldNotify quiets settings boundaries but reports note saves", () => {
  const quietBoundaries = ["editor.settings"];
  assert.equal(
    feedback.shouldNotify(new AppError("STORAGE_WRITE", "x", { boundary: "editor.settings" }), { level: "warn", quietBoundaries }),
    false
  );
  assert.equal(
    feedback.shouldNotify(new AppError("STORAGE_WRITE", "x", { boundary: "editor.settings.layout" }), { level: "warn", quietBoundaries }),
    false
  );
  assert.equal(
    feedback.shouldNotify(new AppError("STORAGE_WRITE", "x", { boundary: "editor.save" }), { level: "warn", quietBoundaries }),
    true
  );
});
