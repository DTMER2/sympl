/*
 * 保存先ダイアログの、DOM を使わない判断。
 * - buildPayload: 選んだ種類と入力から、ホストへ送る内容と入力の誤りを返す
 * - hintText: 種類と環境から、ダイアログに出す説明文を返す
 * 依存なし。NT.locationForm に出す（Node のテストは module.exports から読む）。
 */
(function (root) {
  "use strict";

  const PATH_REQUIRED = "フォルダのパスを入力してください。";
  const NAME_REQUIRED = "フォルダ名を入力してください。";

  // { payload } か、{ payload, message, field }（field は入力し直す欄）を返す
  function buildPayload(base, name, path) {
    if (base === "custom") {
      const payload = { base, path: path || "" };
      if (!payload.path) return { payload, message: PATH_REQUIRED, field: "path" };
      return { payload };
    }
    const payload = { base, rootName: name || "" };
    if (!payload.rootName) return { payload, message: NAME_REQUIRED, field: "name" };
    return { payload };
  }

  function hintText(base, icloudAvailable, envOverride) {
    const hints = [];
    if (base === "icloud") {
      hints.push("iCloud Drive の直下にフォルダを作ります。");
    } else if (base === "documents") {
      hints.push("ホームの「ドキュメント」にフォルダを作ります。");
    } else if (base === "custom") {
      hints.push("このパスをそのまま保存先にします。");
    }
    if (!icloudAvailable) {
      hints.push(
        "iCloud Drive が見つかりません。システム設定で iCloud Drive をオンにすると選べます。"
      );
    }
    if (envOverride) {
      hints.push(
        "環境変数 SYMPL_VAULT で保存先が固定されているため、ここでは変更できません。"
      );
    }
    return hints.join(" ");
  }

  const api = { buildPayload, hintText };
  const NT = (root.NT = root.NT || {});
  NT.locationForm = api;
  if (typeof module === "object" && module.exports) module.exports = api;
})(globalThis);
