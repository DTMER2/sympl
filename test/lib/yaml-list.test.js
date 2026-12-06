"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { emptyItemAt, outdentEmptyItem } = require("../../lib/yaml-list.js");

// lines: the tab's lines; the last one is the empty item the cursor is on
function outdent(text) {
  const lines = text.split("\n");
  return outdentEmptyItem(lines, lines.length - 1);
}

test("emptyItemAt finds '- ' with nothing after it", () => {
  assert.equal(emptyItemAt("        - "), 8);
  assert.equal(emptyItemAt("- "), 0);
  assert.equal(emptyItemAt("        -"), 8);
  assert.equal(emptyItemAt("        - x"), -1);
  assert.equal(emptyItemAt("        "), -1);
  assert.equal(emptyItemAt("key: - "), -1);
});

test("an empty item under a key goes back to that key's level as a key position", () => {
  const text = [
    "クッシング症候群:",
    "    身体所見:",
    "        - 中心性肥満",
    "        - ",
  ].join("\n");
  assert.equal(outdent(text), "    ");
});

test("an empty item under an array item goes back as a new item of that array", () => {
  const text = [
    "分類:",
    "    - 一次性",
    "        - 遺伝性",
    "        - ",
  ].join("\n");
  assert.equal(outdent(text), "    - ");
});

test("an array item that holds a map counts as an array item", () => {
  const text = [
    "検査:",
    "    - 名前: デキサメタゾン抑制試験",
    "      結果:",
    "          - 低下しない",
    "          - ",
  ].join("\n");
  assert.equal(outdent(text), "      ");
});

test("a top-level item drops its dash", () => {
  assert.equal(outdent(["- a", "- "].join("\n")), "");
});

test("compact style (items at the key's own indent) goes to that indent without a dash", () => {
  const text = ["親:", "    子:", "    - a", "    - "].join("\n");
  assert.equal(outdent(text), "    ");
});

test("blank lines, comments and deeper continuation lines are skipped", () => {
  const text = [
    "A:",
    "    B:",
    "        - 一行目",
    "          続き",
    "",
    "        # メモ",
    "        - ",
  ].join("\n");
  assert.equal(outdent(text), "    ");
});

test("a document separator ends the search", () => {
  assert.equal(outdent(["x: 1", "---", "    - "].join("\n")), "");
});

test("returns null when the line is not an empty item", () => {
  assert.equal(outdentEmptyItem(["A:", "    - a"], 1), null);
});
