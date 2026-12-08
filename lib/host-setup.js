/*
 * 設定の「AI と連携する」の、DOM を使わない判断。
 * - setupCommand: ターミナルで打つ 1 行。手元で読み込んだ Sympl（ID がストア版と違う）なら
 *   --extension-id を付け、ID を調べて書き写さなくて済むようにする
 * - failureMessage: つながらなかったときの説明（Chrome の英語の理由を、次にすることに直す）
 * 依存なし。NT.hostSetup に出す（Node のテストは module.exports から読む）。
 */
(function (root) {
  "use strict";
  const { t } = root.NT?.i18n ?? require("./i18n.js");

  const PACKAGE = "sympl-host";
  const GUIDE_URL = "https://github.com/lactam6/sympl-host#readme";

  // sympl-host setup が何も指定しなくても許可する ID（mcp/lib/setup/chrome.js と揃える）
  const KNOWN_IDS = [
    "pfbddaaongacnhaglbjgddahlojgjkif", // Chrome ウェブストア
    "idlfakdfgcogclkokoeanmdelegfpkjp", // npm run dist の dist/sympl
  ];

  function setupCommand(extensionId) {
    const base = `npx ${PACKAGE} setup`;
    if (!extensionId || KNOWN_IDS.includes(extensionId)) return base;
    return `${base} --extension-id ${extensionId}`;
  }

  /** error: { code, message }（vault-client の AppError）。extensionId は自分の ID。 */
  function failureMessage(error, extensionId) {
    const message = String(error?.message || "");
    if (error?.code === "HOST_TIMEOUT") {
      return t("host.noReply");
    }
    if (/not found/i.test(message)) {
      return t("host.notFound");
    }
    if (/forbidden/i.test(message)) {
      return t("host.notRegistered", { command: setupCommand(extensionId || "x") });
    }
    if (/exited|failed to start/i.test(message)) {
      return t("host.cannotStart");
    }
    return message ? t("host.failedWith", { message }) : t("host.failed");
  }

  const api = { setupCommand, failureMessage, GUIDE_URL, KNOWN_IDS };
  const NT = (root.NT = root.NT || {});
  NT.hostSetup = api;
  if (typeof module === "object" && module.exports) module.exports = api;
})(globalThis);
