/*
 * DOM-free decisions for the "Connect with AI" settings.
 * - setupCommand: the one line to run in a terminal. For a locally loaded Sympl
 *   (whose ID differs from the store build), add --extension-id so the ID need
 *   not be looked up and copied by hand
 * - failureMessage: explanation when the connection fails (turns Chrome's English
 *   reason into what to do next)
 * No dependencies. Exposed as NT.hostSetup (Node tests read it from module.exports).
 */
(function (root) {
  "use strict";
  const { t } = root.NT?.i18n ?? require("./i18n.js");

  const PACKAGE = "sympl-host";
  const GUIDE_URL = "https://github.com/lactam6/sympl-host#readme";

  // IDs allowed without specifying anything to sympl-host setup (kept in sync with mcp/lib/setup/chrome.js)
  const KNOWN_IDS = [
    "pfbddaaongacnhaglbjgddahlojgjkif", // Chrome Web Store
    "idlfakdfgcogclkokoeanmdelegfpkjp", // dist/sympl from npm run dist
  ];

  function setupCommand(extensionId) {
    const base = `npx ${PACKAGE} setup`;
    if (!extensionId || KNOWN_IDS.includes(extensionId)) return base;
    return `${base} --extension-id ${extensionId}`;
  }

  /** error: { code, message } (an AppError from vault-client). extensionId is our own ID. */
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
