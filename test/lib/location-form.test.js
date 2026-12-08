"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { buildPayload, hintText } = require("../../lib/location-form.js");

test("buildPayload: custom は path を送る", () => {
  assert.deepEqual(buildPayload("custom", "x", "/a/b"), { payload: { base: "custom", path: "/a/b" } });
});

test("buildPayload: custom で path が空なら入力を促す", () => {
  const r = buildPayload("custom", "x", "");
  assert.equal(r.message, "フォルダのパスを入力してください。");
  assert.equal(r.field, "path");
});

test("buildPayload: icloud / documents は rootName を送る", () => {
  assert.deepEqual(buildPayload("icloud", "Sympl", "/p"), { payload: { base: "icloud", rootName: "Sympl" } });
  assert.deepEqual(buildPayload("documents", "N", ""), { payload: { base: "documents", rootName: "N" } });
});

test("buildPayload: フォルダ名が空なら入力を促す", () => {
  const r = buildPayload("documents", "", "/p");
  assert.equal(r.message, "フォルダ名を入力してください。");
  assert.equal(r.field, "name");
});

test("hintText: 種類ごとの説明", () => {
  assert.equal(hintText("icloud", true, false), "iCloud Drive の直下にフォルダを作ります。");
  assert.equal(hintText("documents", true, false), "ホームの「ドキュメント」にフォルダを作ります。");
  assert.equal(hintText("custom", true, false), "このパスをそのまま保存先にします。");
  assert.equal(hintText("other", true, false), "");
});

test("hintText: iCloud なし・環境変数固定は追記される", () => {
  const t = hintText("documents", false, true);
  assert.equal(
    t,
    "ホームの「ドキュメント」にフォルダを作ります。 iCloud Drive が見つかりません。システム設定で iCloud Drive をオンにすると選べます。 環境変数 SYMPL_VAULT で保存先が固定されているため、ここでは変更できません。"
  );
});
