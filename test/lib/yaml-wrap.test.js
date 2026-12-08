"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { valuePrefix, wrapPrefix, hangingIndent, columnWidth } = require("../../lib/yaml-wrap.js");

test("a key: value line continues under the value", () => {
  // 4 spaces + 定義 (2 full-width = 4) + ": " = 10
  assert.equal(hangingIndent("    定義: 胎盤が剥がれた後に子宮"), 10);
  assert.equal(hangingIndent("name: value"), 6);
  assert.equal(hangingIndent("key:   value"), 7);
});

test("list items align to the item's text or its value", () => {
  assert.equal(hangingIndent("    - 長い項目の本文"), 6);
  assert.equal(hangingIndent("- - nested"), 4);
  assert.equal(hangingIndent("    - 定義: 本文"), 12);
});

test("lines without a value keep Monaco's own indent", () => {
  assert.equal(hangingIndent("弛緩出血:"), -1);
  assert.equal(hangingIndent("    key:   "), -1);
  assert.equal(hangingIndent("# comment: not a key"), -1);
  assert.equal(hangingIndent("key: # comment"), -1);
  assert.equal(hangingIndent("plain text without colon"), -1);
  assert.equal(hangingIndent(""), -1);
  assert.equal(hangingIndent("- "), -1);
});

test("the first ': ' separates; '://' inside a value does not", () => {
  assert.equal(hangingIndent("url: https://example.com/a: b"), 5);
  assert.equal(hangingIndent("a:b: value"), 5);
});

test("quoted keys may contain ': '", () => {
  assert.equal(hangingIndent('"a: b": value'), 8);
  assert.equal(hangingIndent("'it''s: x': value"), 12);
});

test("a dash that starts a key is not a list marker", () => {
  assert.equal(hangingIndent("-5度: 低温"), 6); // "-5" 2 + 度 2 + ": " 2
});

test("full-width width follows the font ratio", () => {
  assert.equal(columnWidth("定義", 1.8), 3.6);
  assert.equal(hangingIndent("定義: x", 1.8), 6); // 3.6 + 2 = 5.6 → 6
});

test("wrapPrefix aligns plain lines to their own text", () => {
  assert.deepEqual(wrapPrefix("plain text without a value"), { lead: "", key: "", sep: "" });
  assert.deepEqual(wrapPrefix("    複数のホルモンが足りないときは"), { lead: "    ", key: "", sep: "" });
  assert.deepEqual(wrapPrefix("\u3000全角の字下げ"), { lead: "\u3000", key: "", sep: "" });
  assert.deepEqual(wrapPrefix("弛緩出血:"), { lead: "", key: "", sep: "" });
  assert.deepEqual(wrapPrefix("    - "), { lead: "    ", key: "", sep: "" });
  // a tab's width depends on tab stops, so those lines keep Monaco's indent
  assert.equal(wrapPrefix("\t複数"), null);
});

test("wrapPrefix keeps the value start for key and list lines", () => {
  assert.deepEqual(wrapPrefix("    定義: 本文"), { lead: "    ", key: "定義", sep: ": " });
  assert.deepEqual(wrapPrefix("    - 本文"), { lead: "    - ", key: "", sep: "" });
});

test("valuePrefix splits the text in front of the value", () => {
  assert.deepEqual(valuePrefix("    定義: 本文"), { lead: "    ", key: "定義", sep: ": " });
  assert.deepEqual(valuePrefix("  - a:  b"), { lead: "  - ", key: "a", sep: ":  " });
  assert.deepEqual(valuePrefix('"a: b": c'), { lead: "", key: '"a: b"', sep: ": " });
  assert.deepEqual(valuePrefix("    - 本文"), { lead: "    - ", key: "", sep: "" });
  assert.equal(valuePrefix("key:"), null);
});
