"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { emptyItemAt, outdentEmptyItem, blankIndentAt, outdentBlankLine, separatorEdit } = require("../../lib/yaml-list.js");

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

test("a list right under an item's key ('- key:') goes back as a new item of the outer array", () => {
  const text = [
    "anal:",
    "    -  anal:",
    "        - anal:",
    "            - anal",
    "            - ",
  ].join("\n");
  assert.equal(outdent(text), "        - ");
  assert.equal(outdent(["- 名前:", "      - a", "      - "].join("\n")), "- ");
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

// lines: the tab's lines; the last one is the blank line the cursor is on
function outdentBlank(text) {
  const lines = text.split("\n");
  return outdentBlankLine(lines, lines.length - 1);
}

test("blankIndentAt finds lines of spaces only", () => {
  assert.equal(blankIndentAt("    "), 4);
  assert.equal(blankIndentAt(""), -1);
  assert.equal(blankIndentAt("    x"), -1);
  assert.equal(blankIndentAt("    - "), -1);
});

test("an indented blank line moves one level up in place", () => {
  const text = [
    "下垂体前葉ホルモン:",
    "    LH:",
    "        - 卵胞を黄体へ",
    "    ",
  ].join("\n");
  // at LH's column: LH's owner is the top-level key
  assert.equal(outdentBlank(text), "");
  assert.equal(outdentBlank("a:\n    b:\n        - x\n        "), "    ");
});

test("a blank line inside an item's map becomes a new item", () => {
  assert.equal(outdentBlank("list:\n    - name: x\n      "), "    - ");
});

test("comments and blank lines above are skipped; no owner goes to column 0", () => {
  assert.equal(outdentBlank("a:\n    b: 1\n\n    # note\n    "), "");
  assert.equal(outdentBlank("    "), "");
  assert.equal(outdentBlank("a: 1"), null);
  assert.equal(outdentBlank("a:\n"), null);
});

test("separatorEdit replaces a blank line and inserts after any other line", () => {
  assert.deepEqual(separatorEdit([""], 0), { replace: true, text: "---\n" });
  assert.deepEqual(separatorEdit(["a: 1", "    "], 1), { replace: true, text: "---\n" });
  assert.deepEqual(separatorEdit(["a: 1"], 0), { replace: false, text: "\n---\n" });
  assert.deepEqual(separatorEdit(["    - x"], 0), { replace: false, text: "\n---\n" });
});
