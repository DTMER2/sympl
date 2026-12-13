/*
 * Setting values (switches for automatic input conversion). Stored as one
 * object under "sympl.settings" in chrome.storage.local. Both the side panel
 * and a tab see the same values once saved (reading and writing is ui/settings.js).
 *
 * - autoConvert (on by default): master switch that stops all automatic input
 *   conversion. It covers full-width "：" → ": ", leading "ー" / "－" → "- ",
 *   quoting for "a: b:" + Enter, removing the quotes on Backspace after the
 *   trailing ":", and committing text during conversion (ui/editor-input.js).
 * - halfWidthColon (off by default): also turns a half-width ":" into ": " by
 *   the same rules. Has no effect while autoConvert is off.
 * - enterColon (default "keys"): whether Enter right after committing a Japanese
 *   key appends ": ". "keys" (only where keys line up) / "always" / "off". The decision
 *   is in lib/yaml-key-enter.js. Has no effect while autoConvert is off.
 *
 * Classic script / CommonJS. Exposes NT.settingsModel.
 */
"use strict";

(() => {
  const KEY = "sympl.settings";
  const DEFAULTS = Object.freeze({ autoConvert: true, halfWidthColon: false, enterColon: "keys" });
  // Settings chosen from options. Anything not listed here is a switch (true / false)
  const CHOICES = Object.freeze({ enterColon: Object.freeze(["keys", "always", "off"]) });

  // Read only known settings from the saved value. Wrong-typed values and unknown options fall back to defaults
  function normalize(raw) {
    const source = raw && typeof raw === "object" ? raw : {};
    const out = {};
    for (const [name, fallback] of Object.entries(DEFAULTS)) {
      const valid = CHOICES[name]
        ? CHOICES[name].includes(source[name])
        : typeof source[name] === "boolean";
      out[name] = valid ? source[name] : fallback;
    }
    return out;
  }

  function convertsHalfWidth(value) {
    return value.autoConvert && value.halfWidthColon;
  }

  // How Enter appends ": ". "off" when automatic conversion is off
  function enterColonMode(value) {
    return value.autoConvert ? value.enterColon : "off";
  }

  const api = { KEY, DEFAULTS, CHOICES, normalize, convertsHalfWidth, enterColonMode };
  globalThis.NT = Object.assign(globalThis.NT || {}, { settingsModel: api });
  if (typeof module === "object") module.exports = api;
})();
