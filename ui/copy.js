/*
 * Interface copy that is built from data (file names, search results, keys).
 * Classic script. Exposes NT.ui.{exportFilename, searchEmptyMessage, shortcutNote}. Load after ui/keys.js.
 */
(function (root) {
  "use strict";

  const UNSAFE_FILENAME = /[\\/:*?"<>|\u0000-\u001f]/g;

  function cleanTitle(value) {
    return typeof value === "string" ? value.replace(UNSAFE_FILENAME, "_").trim() : "";
  }

  /** "<document> - <tab>.yaml", safe for every desktop file system. */
  function exportFilename(documentTitle, tabTitle) {
    const parts = [cleanTitle(documentTitle), cleanTitle(tabTitle)].filter(Boolean);
    return `${parts.length > 0 ? parts.join(" - ") : "Sympl"}.yaml`;
  }

  function searchEmptyMessage(query) {
    return `「${String(query).trim()}」に一致するドキュメントやタブはありません。`;
  }

  // ui/keys.js（OS ごとのキー表記）。Node のテストでは require で読む
  const keys =
    typeof module === "object" && module.exports ? require("./keys.js") : root.NT.ui;
  const SHORTCUTS_PAGE = "chrome://extensions/shortcuts";

  function noteLead(platform) {
    return `${keys.formatKeys("Mod+T", platform)} の直後はアドレスバーにフォーカスが入ります。この拡張は自動でページにフォーカスを戻しますが、`;
  }

  /**
   * The note under the shortcut list.
   * keys: { tempChat, transcription } with the assigned shortcut or null when unassigned.
   * Pass null when the keys could not be read; the defaults are described instead.
   * platform: "mac" | "windows" | "linux" | "chromeos" (detected when omitted).
   */
  function shortcutNote(assignedKeys, platform = keys.detectPlatform()) {
    const lead = noteLead(platform);
    if (!assignedKeys) {
      const defaults = ["Alt+G", "Alt+T"].map((spec) => keys.formatKeys(spec, platform));
      return `${lead}うまくいかない場合は ${defaults.join(" / ")} を使ってください。キーが違う場合は ${SHORTCUTS_PAGE} で確認できます。`;
    }
    const assigned = [assignedKeys.tempChat, assignedKeys.transcription].filter(
      (key) => typeof key === "string" && key
    );
    if (assigned.length === 0) {
      return `${lead}うまくいかない場合に備えて、${SHORTCUTS_PAGE} でキーを割り当ててください。`;
    }
    return `${lead}うまくいかない場合は ${assigned.join(" / ")} を使ってください。キーは ${SHORTCUTS_PAGE} で変更できます。`;
  }

  const api = { exportFilename, searchEmptyMessage, shortcutNote };
  const NT = (root.NT = root.NT || {});
  NT.ui = Object.assign(NT.ui || {}, api);
  if (typeof module === "object" && module.exports) module.exports = api;
})(globalThis);
