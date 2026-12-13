/*
 * Keyboard shortcut labels that follow the OS.
 * Markup writes the keys once, as <kbd data-keys="Mod+Shift+Z">; this file
 * turns them into "⌘⇧Z" on macOS and "Ctrl+Shift+Z" on Windows / Linux.
 * "Mod" is ⌘ on macOS and Ctrl elsewhere (the same as Monaco's CtrlCmd).
 * Classic script. Exposes NT.ui.{detectPlatform, formatKeys, isMac, applyKeyLabels, modifiers}.
 */
(function (root) {
  "use strict";

  const MAC = Object.freeze({
    Mod: "⌘",
    Ctrl: "⌃",
    Alt: "⌥",
    Shift: "⇧",
    Enter: "↩",
    Up: "↑",
    Down: "↓",
    Left: "←",
    Right: "→",
  });

  const OTHER = Object.freeze({
    Mod: "Ctrl",
    Ctrl: "Ctrl",
    Alt: "Alt",
    Shift: "Shift",
    Enter: "Enter",
    Up: "↑",
    Down: "↓",
    Left: "←",
    Right: "→",
  });

  /** @returns {"mac"|"windows"|"linux"|"chromeos"} */
  function detectPlatform(nav = root.navigator) {
    const source = [
      nav?.userAgentData?.platform,
      nav?.platform,
      nav?.userAgent,
    ].find((value) => typeof value === "string" && value.length > 0);
    const text = String(source || "").toLowerCase();
    if (/cros|chrome os/.test(text)) return "chromeos";
    if (/mac|iphone|ipad/.test(text)) return "mac";
    if (/linux|x11/.test(text)) return "linux";
    return "windows";
  }

  function isMac(platform) {
    return platform === "mac";
  }

  function formatKeys(spec, platform = detectPlatform()) {
    const parts = String(spec).split("+").filter(Boolean);
    if (parts.length === 0) return String(spec);
    const table = isMac(platform) ? MAC : OTHER;
    const labels = parts.map((part) => table[part] ?? part);
    return labels.join(isMac(platform) ? "" : "+");
  }

  /** Fill every kbd[data-keys] under root, and show only the matching data-os blocks. */
  function applyKeyLabels(container = root.document, platform = detectPlatform()) {
    if (!container?.querySelectorAll) return;
    for (const element of container.querySelectorAll("[data-keys]")) {
      element.textContent = formatKeys(element.dataset.keys, platform);
    }
    for (const element of container.querySelectorAll("[data-os]")) {
      const wanted = element.dataset.os.split(/\s+/);
      element.hidden = !wanted.includes(isMac(platform) ? "mac" : "other");
    }
  }

  /**
   * Names of the held modifier keys. Both ⌘ and Ctrl are "Mod" (either passes on any OS).
   * "" | "Mod" | "Alt" | "Shift" | "Mod+Alt" | "Mod+Shift" | "Alt+Shift" | "Mod+Alt+Shift"
   */
  function modifiers(event) {
    const held = [];
    if (event.metaKey || event.ctrlKey) held.push("Mod");
    if (event.altKey) held.push("Alt");
    if (event.shiftKey) held.push("Shift");
    return held.join("+");
  }

  const api = { detectPlatform, formatKeys, isMac, applyKeyLabels, modifiers };
  const NT = (root.NT = root.NT || {});
  NT.ui = Object.assign(NT.ui || {}, api);
  if (typeof module === "object" && module.exports) module.exports = api;
})(globalThis);
