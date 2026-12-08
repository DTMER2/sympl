"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { valuePrefix, hangingIndent, columnWidth } = require("../../lib/yaml-wrap.js");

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

test("lines without a value continue at their own text", () => {
  assert.equal(hangingIndent("    重症妊娠高血圧症候群の妊婦に起こる痙攣"), 4);
  assert.equal(hangingIndent("plain text without colon"), 0);
  assert.equal(hangingIndent("弛緩出血:"), 0);
  assert.equal(hangingIndent("    key:   "), 4);
  assert.equal(hangingIndent("key: # comment"), 0);
  assert.deepEqual(valuePrefix("  本文"), { lead: "  ", key: "", sep: "" });
});

test("comments and blank lines keep Monaco's own indent", () => {
  assert.equal(hangingIndent("# comment: not a key"), -1);
  assert.equal(hangingIndent("    # 字下げしたコメント"), -1);
  assert.equal(hangingIndent(""), -1);
  assert.equal(hangingIndent("    "), -1);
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
  assert.equal(hangingIndent("-5度: 低温"), 6); // "-5" is 2, 度 is 2, ": " is 2
});

test("full-width width follows the font ratio", () => {
  assert.equal(columnWidth("定義", 1.8), 3.6);
  assert.equal(hangingIndent("定義: x", 1.8), 6); // 3.6 + 2 = 5.6 → 6
});

test("valuePrefix splits the text in front of the value", () => {
  assert.deepEqual(valuePrefix("    定義: 本文"), { lead: "    ", key: "定義", sep: ": " });
  assert.deepEqual(valuePrefix("  - a:  b"), { lead: "  - ", key: "a", sep: ":  " });
  assert.deepEqual(valuePrefix('"a: b": c'), { lead: "", key: '"a: b"', sep: ": " });
  assert.deepEqual(valuePrefix("    - 本文"), { lead: "    - ", key: "", sep: "" });
  assert.deepEqual(valuePrefix("key:"), { lead: "", key: "", sep: "" });
});

test("a described key continues under its description, its opening quote not counted", () => {
  assert.deepEqual(valuePrefix('    "検査基準: 以下のいずれか":'), {
    lead: "    ",
    quote: '"',
    key: "検査基準",
    sep: ": ",
  });
  assert.equal(hangingIndent('    "検査基準: 以下のいずれか":'), 14); // 4 + 8 + 2
  assert.equal(hangingIndent('"a: b":'), 3);
  assert.equal(hangingIndent('"a: b":  '), 3); // trailing spaces, as describedKey
  assert.deepEqual(valuePrefix('    - "項目: 説明":'), { lead: "    - ", quote: '"', key: "項目", sep: ": " });
  assert.equal(hangingIndent('    - "項目: 説明":'), 12);
});

test("other quoted keys without a value continue at their own text", () => {
  assert.equal(hangingIndent('    "a:b":'), 4); // quoteKeyEdit does not make this one
  assert.equal(hangingIndent("'a: b':"), 0);
});
