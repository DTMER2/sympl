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
  // Typed just before the space, as in "定義：| 本文"
  assert.deepEqual(colonEdit("定義： 本文", 4), { startColumn: 3, endColumn: 4, text: ":" });
});

test("half-width colons are left alone", () => {
  assert.equal(typed("定義:"), null);
  assert.equal(typed("url: https:"), null);
});

// The "convert half-width ':' too" setting (off by default). From sympl PR #2 by DTMER2
test("with halfWidth, a half-width colon after a key becomes ': '", () => {
  const half = (line) => colonEdit(line, line.length + 1, { halfWidth: true });
  assert.deepEqual(half("定義:"), { startColumn: 3, endColumn: 4, text: ": " });
  assert.equal(half("- CD4:").text, ": ");
  // Full-width works as before
  assert.equal(half("定義：").text, ": ");
});

test("with halfWidth, colons that are already YAML or not a key stay", () => {
  const half = (line, column = line.length + 1) => colonEdit(line, column, { halfWidth: true });
  // A trailing space means it is already a YAML separator
  assert.equal(half("定義: ", 4), null);
  // URL separator
  assert.equal(half("https:"), null);
  assert.equal(half("HTTP:"), null);
  assert.equal(half("https://example.com", 7), null);
  assert.equal(half("mailto:"), null);
  // Time, a second colon on the line, a comment
  assert.equal(half("12:"), null);
  assert.equal(half("時刻: 12:"), null);
  assert.equal(half("# メモ:"), null);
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
  assert.equal(quoted("12：30："), null); // no ": " separator
  assert.equal(quoted("a: :"), null);
  assert.equal(quoted("# a: b:"), null);
  assert.equal(quoted("a: b # メモ:"), null);
  assert.equal(quoted('"a": b:'), null); // converts at most once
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

const { describedKey } = require("../../lib/yaml-colon.js");
const parts = (line) => {
  const found = describedKey(line);
  if (!found) return null;
  const out = {};
  for (const [name, value] of Object.entries(found)) {
    out[name] = Array.isArray(value) ? line.slice(...value) : value;
  }
  return out;
};

test("a described key is split into quotes, head, separator and description", () => {
  assert.deepEqual(parts('    "鬱滞性乳腺炎: 乳汁が乳腺内に溜まる":'), {
    lead: "    ",
    open: '"',
    head: "鬱滞性乳腺炎",
    sep: ": ",
    desc: "乳汁が乳腺内に溜まる",
    close: '"',
    colon: ":",
  });
  assert.deepEqual(describedKey('"a: b":'), {
    lead: [0, 0],
    open: [0, 1],
    head: [1, 2],
    sep: [2, 4],
    desc: [4, 5],
    close: [5, 6],
    colon: [6, 7],
  });
});

test("the first ': ' splits a described key; trailing spaces are ignored", () => {
  const found = parts('  "a: b: c":   ');
  assert.equal(found.head, "a");
  assert.equal(found.desc, "b: c");
  assert.equal(found.colon, ":");
  assert.equal(parts('"a :  b":').head, "a ");
  assert.equal(parts('"a :  b":').desc, " b");
  assert.equal(parts('"a: x \\"b\\" c\\\\d":').desc, 'x \\"b\\" c\\\\d');
  assert.equal(parts('"x\\"y: z":').head, 'x\\"y');
});

test("a described key in a list item keeps the list marker in front", () => {
  assert.deepEqual(parts('- "a: b":'), {
    lead: "- ",
    open: '"',
    head: "a",
    sep: ": ",
    desc: "b",
    close: '"',
    colon: ":",
  });
  assert.equal(parts('    - - "a: b":').lead, "    - - ");
  assert.equal(parts('\t"a: b":').lead, "\t");
});

test("only keys quoteKeyEdit could have made are described keys", () => {
  for (const line of ['"yes":', '"a:b":', '"a: b": c', '"a: b"', "'a: b':", '"a: |":', "a: b:", "a: b"]) {
    assert.equal(describedKey(line), null, line);
  }
  // every key quoteKeyEdit makes is one
  for (const line of ["a: b:", "    心不全: ポンプ機能の低下：", "  - a: x \"y\":"]) {
    assert.ok(describedKey(quoteKeyEdit(line).text), line);
  }
});

const { describedKeyClick } = require("../../lib/yaml-colon.js");

test("a click next to a hidden quote moves inside the quotes", () => {
  // '    "鬱滞: 乳汁":' — open quote col 5, head from col 6, close quote col 12, ':' col 13
  const keyParts = describedKey('    "鬱滞: 乳汁":');
  const headX = 70;
  // before the opening quote, on the head → start of the head
  assert.equal(describedKeyClick(keyParts, 5, 72, headX), 6);
  assert.equal(describedKeyClick(keyParts, 5, 69, headX), 6);
  // before the opening quote, clearly in the indent → left alone
  assert.equal(describedKeyClick(keyParts, 5, 60, headX), null);
  // between the closing quote and ':' → end of the description
  assert.equal(describedKeyClick(keyParts, 13, 200, headX), 12);
  // anywhere else, and after the final ':' → left alone
  for (const column of [1, 6, 7, 12, 14]) assert.equal(describedKeyClick(keyParts, column, 200, headX), null, column);
});

test("a click on a top-level or list-item described key", () => {
  assert.equal(describedKeyClick(describedKey('"a: b":'), 1, 0, 0), 2);
  assert.equal(describedKeyClick(describedKey('"a: b":'), 7, 50, 0), 6);
  assert.equal(describedKeyClick(describedKey('- "a: b":'), 3, 20, 20), 4);
  assert.equal(describedKeyClick(describedKey('- "a: b":'), 9, 60, 20), 8);
});
