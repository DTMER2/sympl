"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const yaml = require("../../vendor/js-yaml/js-yaml.min.js");
const { keySeparator, isBlockEntry, siblingIsKey, separatorFor } = require("../../lib/yaml-key-enter.js");

// text の最後の行に committed を確定した、として判定する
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
  assert.equal(keySeparator("", "age"), null); // 日本語を含まない
  assert.equal(keySeparator("", "りんご、みかん"), null); // 句読点は文
  assert.equal(keySeparator("a: ", "名前"), null); // 前に文字がある
});

test("isBlockEntry: only where the line can be a block key", () => {
  assert.equal(isBlockEntry("名前: []", yaml, "名前"), true);
  assert.equal(isBlockEntry("メモ: |\n  名前: []", yaml, "名前"), false);
  assert.equal(isBlockEntry("a: [\n名前: []", yaml, "名前"), false);
  assert.equal(isBlockEntry("- 名前: []", yaml, "名前"), true);
});

test("siblingIsKey: looks at the previous line of the same depth", () => {
  const lines = ["人:", "  名前: 太郎", "  趣味:", "    - 釣り", "  ", "- 名前: 花子", "  ", "果物:", "  - りんご", "  "];
  assert.equal(siblingIsKey(lines, 4, 2), true); // 名前 / 趣味 の並び（子の配列は飛ばす）
  assert.equal(siblingIsKey(lines, 6, 2), true); // 「- 名前:」のキーの並び
  assert.equal(siblingIsKey(lines, 6, 0), false); // 配列の項目の並び
  assert.equal(siblingIsKey(lines, 9, 2), false); // 「- りんご」の並び
  assert.equal(siblingIsKey(["果物:", "  "], 1, 2), false); // 最初の子
  assert.equal(siblingIsKey([""], 0, 0), false); // 文書の 1 行目
  assert.equal(siblingIsKey(["# メモ", "名前: a", "", "年齢"], 3, 0), true); // 空行とコメントは飛ばす
});

test("keys mode: adds ': ' where keys line up, not in lists or on the first line", () => {
  assert.equal(decide("keys", "名前: 太郎\n年齢"), ": ");
  assert.equal(decide("keys", "人:\n  名前: 太郎\n  年齢"), ": ");
  assert.equal(decide("keys", "- りんご\n- みかん"), null);
  assert.equal(decide("keys", "- 名前: 太郎\n- 年齢"), null);
  assert.equal(decide("keys", "果物:\n  りんご"), null);
  assert.equal(decide("keys", "年齢"), null);
  assert.equal(decide("keys", "メモ: |\n  名前: 太郎\n  年齢"), null); // 複数行の文字の中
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
