/*
 * Interface copy that is built from data (file names, search results, keys).
 * Classic script. Exposes NT.ui.{exportFilename, searchEmptyMessage, shortcutNote}. Load after ui/keys.js.
 */
(function (root) {
  "use strict";
  const { t } = root.NT?.i18n ?? require("../lib/i18n.js");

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
    return t("rail.noMatch", { query: String(query).trim() });
  }

  // ui/keys.js (key names per OS). Node tests load it with require.
  const keys =
    typeof module === "object" && module.exports ? require("./keys.js") : root.NT.ui;
  const SHORTCUTS_PAGE = "chrome://extensions/shortcuts";

  function noteLead(platform) {
    return t("copy.focusLead", { key: keys.formatKeys("Mod+T", platform) });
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
      return t("copy.focusDefaults", { lead, keys: defaults.join(" / "), page: SHORTCUTS_PAGE });
    }
    const assigned = [assignedKeys.tempChat, assignedKeys.transcription].filter(
      (key) => typeof key === "string" && key
    );
    if (assigned.length === 0) {
      return t("copy.focusUnassigned", { lead, page: SHORTCUTS_PAGE });
    }
    return t("copy.focusAssigned", { lead, keys: assigned.join(" / "), page: SHORTCUTS_PAGE });
  }

  const api = { exportFilename, searchEmptyMessage, shortcutNote };
  const NT = (root.NT = root.NT || {});
  NT.ui = Object.assign(NT.ui || {}, api);
  if (typeof module === "object" && module.exports) module.exports = api;
})(globalThis);
