const test = require("node:test");
const assert = require("node:assert/strict");
const yaml = require("../../vendor/js-yaml/js-yaml.min.js");
const { translate } = require("../../lib/yaml-errors.js");

function reasonOf(text) {
  try {
    yaml.loadAll(text);
  } catch (error) {
    return error.reason;
  }
  throw new Error("no error");
}

test("translates the errors writers hit most, as js-yaml words them", () => {
  assert.equal(
    translate(reasonOf("a: 1\n b: 2\n")),
    "インデントがずれているか、1行に「: 」が2つあります。同じ階層の行は行頭をそろえ、「: 」を含む値は \" \" で囲んでください"
  );
  assert.equal(
    translate(reasonOf("a: 1\na: 2\n")),
    "同じキーが2回出てきます。どちらかの名前を変えてください"
  );
  assert.equal(
    translate(reasonOf("a: 1\n文章の行\nb: 2\n")),
    "「:」のない行があります。文章は「memo: |」の下にインデントするか、「- 」のリストにしてください"
  );
  assert.equal(translate(reasonOf('a: "abc\n')), "「\"」で始めた文字列が閉じていません");
  assert.equal(translate(reasonOf("a:\n\t- b\n")), "インデントにタブは使えません。スペースにしてください");
});

test("every message js-yaml can throw has a Japanese one", () => {
  const source = require("node:fs").readFileSync(
    require.resolve("../../vendor/js-yaml/js-yaml.min.js"),
    "utf8"
  );
  const reasons = new Set(
    [...source.matchAll(/(?:throwError|[a-zA-Z_$]{1,3})\([a-z],"([a-z%A-Z][^"]{8,})"/g)].map((m) => m[1])
  );
  reasons.delete("unacceptable kind of an object to dump "); // 書き出しのときだけ
  const untranslated = [...reasons].filter((reason) => translate(reason) === reason);
  assert.deepEqual(untranslated, []);
});

test("keeps the detail that follows a fixed prefix", () => {
  assert.equal(translate("tag name is malformed: !a b"), "タグの名前が正しくありません: !a b");
  assert.equal(
    translate(reasonOf("a: *x\n")),
    "「&」で定義されていない名前を「*」で参照しています: \"x\""
  );
});

test("an unknown message is given back as it is, so nothing is lost", () => {
  assert.equal(translate("something new"), "something new");
  assert.equal(translate(""), "YAML の書き方に誤りがあります");
});
