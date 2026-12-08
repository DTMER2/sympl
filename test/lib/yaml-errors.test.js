const test = require("node:test");
const assert = require("node:assert/strict");
const yaml = require("../../vendor/js-yaml/js-yaml.min.js");
const { translate, problemFrom } = require("../../lib/yaml-errors.js");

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
  reasons.delete("unacceptable kind of an object to dump "); // only when dumping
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

// Turn the error position into a problem clamped to the editor, 1-based
function at(mark, line) {
  return { lineCount: 10, lineMaxColumn: (l) => (l === line ? 20 : 99) };
}

test("problemFrom turns a js-yaml error into a 1-based position and a message", () => {
  const problem = problemFrom(
    { mark: { line: 2, column: 4 }, reason: "duplicated mapping key" },
    at({ line: 2, column: 4 }, 3)
  );
  assert.deepEqual(problem, {
    line: 3,
    column: 5,
    endColumn: 6,
    message: translate("duplicated mapping key"),
  });
});

test("problemFrom starts at the first column when the error has no mark", () => {
  const problem = problemFrom(new Error("一つ目\n二つ目"), at(null, 1));
  assert.deepEqual(problem, { line: 1, column: 1, endColumn: 2, message: "一つ目" });
});

test("problemFrom ignores marks that are not numbers", () => {
  const problem = problemFrom({ mark: { line: NaN, column: "3" } }, at(null, 1));
  assert.equal(problem.line, 1);
  assert.equal(problem.column, 1);
});

test("problemFrom keeps the line inside the document", () => {
  const asked = [];
  const problem = problemFrom(
    { mark: { line: 99, column: 0 } },
    {
      lineCount: 3,
      lineMaxColumn: (line) => {
        asked.push(line);
        return 10;
      },
    }
  );
  assert.equal(problem.line, 3);
  // Ask for the column limit on the clamped line
  assert.deepEqual(asked, [3]);
});

test("problemFrom keeps the column inside the line", () => {
  const problem = problemFrom(
    { mark: { line: 0, column: 50 } },
    { lineCount: 1, lineMaxColumn: () => 10 }
  );
  assert.equal(problem.column, 10);
  assert.equal(problem.endColumn, 10);
});

test("problemFrom ends one column after the start, never past the line end", () => {
  const beforeEnd = problemFrom(
    { mark: { line: 0, column: 8 } },
    { lineCount: 1, lineMaxColumn: () => 10 }
  );
  assert.deepEqual([beforeEnd.column, beforeEnd.endColumn], [9, 10]);

  const atEnd = problemFrom(
    { mark: { line: 0, column: 9 } },
    { lineCount: 1, lineMaxColumn: () => 10 }
  );
  assert.deepEqual([atEnd.column, atEnd.endColumn], [10, 10]);
});

test("problemFrom cuts a long message at 200 characters", () => {
  const problem = problemFrom(
    { reason: "x".repeat(300) },
    { lineCount: 1, lineMaxColumn: () => 10 }
  );
  assert.equal(problem.message.length, 200);
});
