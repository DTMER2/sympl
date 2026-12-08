const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const i18n = require("../../lib/i18n.js");
const ja = require("../../locales/ja.js");

test("t gives the Japanese message and fills in {names}", () => {
  assert.equal(i18n.t("save.saved"), "保存済み");
  assert.equal(i18n.t("doc.deleted", { title: "買い物" }), "「買い物」を削除しました。");
  assert.equal(i18n.t("problems.count", { count: 3 }), "YAML のエラー 3 件");
});

test("a name not given is left as it is, and an unknown key comes back as the key", () => {
  assert.equal(i18n.t("doc.deleted"), "「{title}」を削除しました。");
  assert.equal(i18n.t("no.such.key"), "no.such.key");
  assert.equal(i18n.has("no.such.key"), false);
});

test("a language without a key falls back to Japanese", () => {
  globalThis.NT.locales.xx = { "save.saved": "Saved" };
  try {
    assert.equal(i18n.setLanguage("xx"), "xx");
    assert.equal(i18n.t("save.saved"), "Saved");
    assert.equal(i18n.t("save.pending"), "未保存");
  } finally {
    i18n.setLanguage("ja");
    delete globalThis.NT.locales.xx;
  }
});

const ROOT = path.join(__dirname, "../..");

test("every key the page and scripts ask for is in the Japanese file", () => {
  const files = [
    "editor.html",
    "editor.js",
    "vault-client.js",
    ...fs.readdirSync(path.join(ROOT, "ui")).map((f) => `ui/${f}`),
    ...fs.readdirSync(path.join(ROOT, "lib")).map((f) => `lib/${f}`),
  ].filter((f) => /\.(js|html)$/.test(f) && f !== "lib/i18n.js");
  const missing = [];
  for (const file of files) {
    const source = fs.readFileSync(path.join(ROOT, file), "utf8");
    const keys = [
      ...[...source.matchAll(/\bt\(\s*"([a-zA-Z]+\.[a-zA-Z.]+)"/g)].map((m) => m[1]),
      ...[...source.matchAll(/data-i18n(?:-html)?="([^"]+)"/g)].map((m) => m[1]),
      ...[...source.matchAll(/data-i18n-attr="([^"]+)"/g)].flatMap((m) =>
        m[1].split(";").map((pair) => pair.split(":")[1]?.trim()).filter(Boolean)
      ),
    ];
    for (const key of keys) if (!Object.hasOwn(ja, key)) missing.push(`${file}: ${key}`);
  }
  assert.deepEqual(missing, []);
});

test("the editor's page and scripts carry no Japanese of their own outside comments", () => {
  const files = [
    "editor.html",
    "editor.js",
    "vault-client.js",
    "ui/feedback.js",
    "ui/settings.js",
    "ui/location-dialog.js",
    "ui/image-zones.js",
    "ui/image-paste.js",
    "ui/copy.js",
    "ui/tab-search.js",
    "ui/page-notice.js",
    "lib/location-form.js",
    "lib/host-setup.js",
    "lib/notes-store.js",
    "lib/storage.js",
    "lib/runtime.js",
    "lib/image-store.js",
    "lib/vault-sync.js",
    "lib/tab-search.js",
    "lib/errors.js",
    "lib/editor-launcher.js",
    "lib/yaml-errors.js",
  ];
  const JAPANESE = /[぀-ヿ一-鿿！-～]/;
  const found = [];
  for (const file of files) {
    // ui/page-notice.js and lib/runtime.js exist only in newtab and are not part of the published sympl
    if (!fs.existsSync(path.join(ROOT, file))) continue;
    const lines = fs.readFileSync(path.join(ROOT, file), "utf8").split("\n");
    let inBlockComment = false;
    lines.forEach((line, index) => {
      let code = line;
      if (inBlockComment) {
        const end = code.indexOf("*/");
        if (end < 0) return;
        code = code.slice(end + 2);
        inBlockComment = false;
      }
      code = code.replace(/\/\*.*?\*\//g, "").replace(/<!--.*?-->/g, "");
      const open = code.indexOf("/*");
      if (open >= 0) {
        inBlockComment = true;
        code = code.slice(0, open);
      }
      code = code.replace(/(^|[^:"'`])\/\/.*$/, "$1");
      // Japanese that never reaches the screen and is data (such as telling old-version content apart) is marked and excluded
      if (line.includes("i18n-ignore")) return;
      if (JAPANESE.test(code)) found.push(`${file}:${index + 1}: ${line.trim()}`);
    });
  }
  assert.deepEqual(found, []);
});
