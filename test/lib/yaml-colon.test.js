"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { colonEdit, keySeparator, isBlockEntry } = require("../../lib/yaml-colon.js");
const yaml = require("../../vendor/js-yaml/js-yaml.min.js");

test("Enter assistance accepts a fresh Japanese label or a key in an empty list item", () => {
  assert.equal(keySeparator("", "定義"), ": ");
  assert.equal(keySeparator("    - ", "CD4陽性"), ": ");
  for (const [prefix, text] of [
    ["本文", "定義"], ["メモ: ", "定義"], ["", "plain"],
    ["", "説明します。"], ["", "12：30"], ["", "＃メモ"], ["", ""],
  ]) {
    assert.equal(keySeparator(prefix, text), null);
  }
});

test("input assistance checks that the candidate starts an actual block entry", () => {
  assert.equal(isBlockEntry("定義: []", yaml, "定義"), true);
  assert.equal(isBlockEntry("資料:\r\n    - 定義: []", yaml, "定義"), true);
  assert.equal(isBlockEntry("資料:\n    - []", yaml), true);
  for (const source of [
    "メモ: |\n    定義: []", "メモ: >-\n    定義: []",
    "メモ: [\n    定義: []", "メモ: '未確定\n    定義: []",
    "定義: 既存\n定義: []",
  ]) {
    assert.equal(isBlockEntry(source, yaml, "定義"), false, source);
  }
  assert.equal(isBlockEntry("メモ: |\n    - []", yaml), false);
  assert.equal(isBlockEntry("メモ: |\n    本文\n- []", yaml), false);
});

// column is 1-based and sits just after the typed "："
const typed = (line) => colonEdit(line, line.length + 1);

test("half-width colon conversion is opt-in and leaves URL separators alone", () => {
  assert.deepEqual(colonEdit("定義:", 4, { halfWidth: true }), {
    startColumn: 3, endColumn: 4, text: ": ",
  });
  assert.equal(colonEdit("定義:", 4), null);
  assert.equal(colonEdit("https://example.com", 7, { halfWidth: true }), null);
  assert.equal(colonEdit("https:", 7, { halfWidth: true }), null);
  assert.equal(colonEdit("定義: ", 4, { halfWidth: true }), null);
});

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

const { quoteKeyEdit } = require("../../lib/yaml-colon.js");
const quoted = (line) => quoteKeyEdit(line)?.text ?? null;

test("a key with a description that ends in a colon becomes one quoted key", () => {
  assert.deepEqual(quoteKeyEdit("心不全: ポンプ機能の低下:"), {
    text: '"心不全: ポンプ機能の低下":',
    childIndent: 2,
  });
  assert.equal(quoted("a: b："), '"a: b":');
  assert.equal(quoted("a: b: c:"), '"a: b: c":');
  assert.equal(quoted("a: b :  "), '"a: b":');
  assert.equal(quoted("a: b：　"), '"a: b":');
});

test("list markers stay in front, children go one unit deeper and past the key", () => {
  assert.equal(quoteKeyEdit("a: b:", 4).childIndent, 4);
  assert.deepEqual(quoteKeyEdit("  - a: b:", 4), { text: '  - "a: b":', childIndent: 6 });
  assert.equal(quoteKeyEdit("- a: b:", 4).childIndent, 4);
  assert.deepEqual(quoteKeyEdit("- - a: b:", 4), { text: '- - "a: b":', childIndent: 6 });
});

test("quotes and backslashes in the text are escaped", () => {
  assert.equal(quoted('a: "b" c\\d:'.replace('"b"', 'x "b"')), '"a: x \\"b\\" c\\\\d":');
});

test("lines that are not 'key: description:' are left alone", () => {
  assert.equal(quoted("a:"), null);
  assert.equal(quoted("a: b"), null);
  assert.equal(quoted("12：30："), null); // 区切りの「: 」がない
  assert.equal(quoted("a: :"), null);
  assert.equal(quoted("# a: b:"), null);
  assert.equal(quoted("a: b # メモ:"), null);
  assert.equal(quoted('"a": b:'), null); // 変換は 1 回まで
  assert.equal(quoted('"a: b":'), null);
  for (const value of ['"b"', "'b'", "|", ">", "[b]", "{b}", "&b", "*b", "!b"]) {
    assert.equal(quoted(`a: ${value}:`), null, value);
  }
});

const { unquoteKeyEdit } = require("../../lib/yaml-colon.js");
const unquoted = (line) => unquoteKeyEdit(line)?.text ?? null;

test("deleting the colon of a joined key takes the quotes off", () => {
  assert.equal(unquoted('"心不全: ポンプ機能の低下":'), "心不全: ポンプ機能の低下");
  assert.equal(unquoted('  - "a: b":  '), "  - a: b");
  assert.equal(unquoted('"a: x \\"b\\" c\\\\d":'), 'a: x "b" c\\d');
  for (const line of ['"a: b: c":', '- - "a: b":']) {
    assert.equal(quoteKeyEdit(`${unquoted(line)}:`).text, line);
  }
});

test("keys quoted for another reason keep their quotes", () => {
  assert.equal(unquoted('"yes":'), null);
  assert.equal(unquoted('"a:b":'), null);
  assert.equal(unquoted('"a: b\\nc":'), null);
  assert.equal(unquoted('"a: b # メモ":'), null);
  assert.equal(unquoted('"a: |":'), null);
  assert.equal(unquoted('"a: b"'), null);
  assert.equal(unquoted("'a: b':"), null);
  assert.equal(unquoted('"a: b": c'), null);
});
