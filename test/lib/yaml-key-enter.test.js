"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const yaml = require("../../vendor/js-yaml/js-yaml.min.js");
const { keySeparator, isBlockEntry, siblingIsKey, separatorFor } = require("../../lib/yaml-key-enter.js");

// Decide as if committed were confirmed on the last line of text
function decide(mode, text) {
  const lines = text.split("\n");
  const lineIndex = lines.length - 1;
  const match = lines[lineIndex].match(/^( *(?:- +)*)(.*)$/);
  return separatorFor({ mode, lines, lineIndex, prefix: match[1], committed: match[2], yaml });
}

test("keySeparator: a Japanese label on a blank line or list item", () => {
  assert.equal(keySeparator("", "年齢"), ": ");
  assert.equal(keySeparator("  - ", "名前"), ": ");
  assert.equal(keySeparator("", "CT所見"), ": ");
  assert.equal(keySeparator("", "age"), null); // no Japanese
  assert.equal(keySeparator("", "りんご、みかん"), null); // punctuation means prose
  assert.equal(keySeparator("a: ", "名前"), null); // there is text before it
});

test("isBlockEntry: only where the line can be a block key", () => {
  assert.equal(isBlockEntry("名前: []", yaml, "名前"), true);
  assert.equal(isBlockEntry("メモ: |\n  名前: []", yaml, "名前"), false);
  assert.equal(isBlockEntry("a: [\n名前: []", yaml, "名前"), false);
  assert.equal(isBlockEntry("- 名前: []", yaml, "名前"), true);
});

test("siblingIsKey: looks at the previous line of the same depth", () => {
  const lines = ["人:", "  名前: 太郎", "  趣味:", "    - 釣り", "  ", "- 名前: 花子", "  ", "果物:", "  - りんご", "  "];
  assert.equal(siblingIsKey(lines, 4, 2), true); // the 名前 / 趣味 sequence (child arrays are skipped)
  assert.equal(siblingIsKey(lines, 6, 2), true); // the key sequence of "- 名前:"
  assert.equal(siblingIsKey(lines, 6, 0), false); // after a list item
  assert.equal(siblingIsKey(lines, 9, 2), false); // after "- りんご"
  assert.equal(siblingIsKey(["果物:", "  "], 1, 2), false); // the first child
  assert.equal(siblingIsKey([""], 0, 0), false); // the first line of the document
  assert.equal(siblingIsKey(["# メモ", "名前: a", "", "年齢"], 3, 0), true); // blank lines and comments are skipped
});

test("keys mode: adds ': ' where keys line up, not in lists or on the first line", () => {
  assert.equal(decide("keys", "名前: 太郎\n年齢"), ": ");
  assert.equal(decide("keys", "人:\n  名前: 太郎\n  年齢"), ": ");
  assert.equal(decide("keys", "- りんご\n- みかん"), null);
  assert.equal(decide("keys", "- 名前: 太郎\n- 年齢"), null);
  assert.equal(decide("keys", "果物:\n  りんご"), null);
  assert.equal(decide("keys", "年齢"), null);
  assert.equal(decide("keys", "メモ: |\n  名前: 太郎\n  年齢"), null); // inside a multi-line string
});

test("always mode: every blank line and list item that can take a key", () => {
  assert.equal(decide("always", "年齢"), ": ");
  assert.equal(decide("always", "- りんご"), ": ");
  assert.equal(decide("always", "果物:\n  りんご"), ": ");
  assert.equal(decide("always", "メモ: |\n  年齢"), null);
  assert.equal(decide("always", "age"), null);
});

test("off mode and unknown modes add nothing", () => {
  assert.equal(decide("off", "名前: 太郎\n年齢"), null);
  assert.equal(decide("whatever", "名前: 太郎\n年齢"), null);
});
