"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { colonEdit } = require("../../lib/yaml-colon.js");

// column is 1-based and sits just after the typed "："
const typed = (line) => colonEdit(line, line.length + 1);

test("a full-width colon after a key becomes ': '", () => {
  assert.deepEqual(typed("定義："), { startColumn: 3, endColumn: 4, text: ": " });
  assert.deepEqual(typed("    アンジオテンシン2："), {
    startColumn: 14,
    endColumn: 15,
    text: ": ",
  });
  assert.equal(typed("- CD4：").text, ": ");
  assert.equal(typed("    - - 原因：").text, ": ");
});

test("a space already after the colon is kept", () => {
  // 「定義：| 本文」と、空白の手前で打った
  assert.deepEqual(colonEdit("定義： 本文", 4), { startColumn: 3, endColumn: 4, text: ":" });
});

test("half-width colons are left alone", () => {
  assert.equal(typed("定義:"), null);
  assert.equal(typed("url: https:"), null);
});

test("only the first colon on the line is a separator", () => {
  assert.equal(typed("時刻: 12："), null);
  assert.equal(typed("比：1対2："), null);
});

test("a key of digits only is a time, not a key", () => {
  assert.equal(typed("12："), null);
  assert.equal(typed("- １２："), null);
  assert.equal(typed("    - 9："), null);
});

test("no key, comments and other characters are left alone", () => {
  assert.equal(typed("："), null);
  assert.equal(typed("- ："), null);
  assert.equal(typed("# メモ："), null);
  assert.equal(colonEdit("定義", 3), null);
  assert.equal(colonEdit("", 1), null);
});

const { dashEdit } = require("../../lib/yaml-colon.js");
const dashed = (line) => dashEdit(line, line.length + 1);

test("a long vowel mark or full-width hyphen at the line start becomes '- '", () => {
  assert.deepEqual(dashed("ー"), { startColumn: 1, endColumn: 2, text: "- " });
  assert.deepEqual(dashed("    ー"), { startColumn: 5, endColumn: 6, text: "- " });
  assert.equal(dashed("\t－").text, "- ");
});

test("a space already after the dash is kept", () => {
  assert.deepEqual(dashEdit("ー 項目", 2), { startColumn: 1, endColumn: 2, text: "-" });
});

test("dashes inside text, after a list marker, or half-width are left alone", () => {
  assert.equal(dashed("ラーメン"), null);
  assert.equal(dashed("値ー"), null);
  assert.equal(dashed("- ー"), null);
  assert.equal(dashed("-"), null);
  assert.equal(dashEdit("", 1), null);
});
