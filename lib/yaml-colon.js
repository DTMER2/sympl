/*
 * Typing a key in Japanese input mode gives a full-width "：", which YAML does
 * not read as a separator. When the "：" just typed ends a key, it becomes
 * ": ". Only then:
 * - the full-width "：" (a half-width ":" is what the writer meant to type)
 * - the first colon on the line (later ones are in the value: 時刻: 12：30)
 * - a key with text in it; a key of digits only is a time like 12：30
 * - not in a comment
 * The same for a list item: a "ー" (long vowel mark) or "－" (full-width
 * hyphen) typed right after the indent becomes "- ". Half-width "-" is left
 * alone, and so is a dash after a list marker ("- ー" stays).
 * editor.js applies the edit as its own undo step, so one ⌘Z brings back the
 * typed character, and drops one space typed right after the edit (the
 * writer's habit of "- " / ": " would otherwise double it).
 * Classic script. Exposes NT.yamlColon.{colonEdit, dashEdit}.
 */
(function (root) {
  "use strict";

  const FULL_WIDTH_COLON = "：";

  /**
   * The edit for a "：" just typed before column (1-based, the cursor), or
   * null. { startColumn, endColumn, text } replaces the "：" (and, with
   * endColumn one further, nothing else): text is ": ", or ":" when a space
   * already follows.
   */
  function colonEdit(line, column) {
    const text = String(line);
    const at = column - 2; // index of the character before the cursor
    if (at < 0 || text[at] !== FULL_WIDTH_COLON) return null;

    const before = text.slice(0, at);
    if (/[:：]/.test(before)) return null;

    const key = before.replace(/^\s*(?:-\s+)*/, "").trim();
    if (!key || key.startsWith("#") || /^[0-9０-９]+$/.test(key)) return null;

    const spaced = text[at + 1] === " ";
    return { startColumn: column - 1, endColumn: column, text: spaced ? ":" : ": " };
  }

  const DASHES = new Set(["ー", "－"]);

  /**
   * The edit for a "ー" or "－" just typed before column that starts a list
   * item, or null: { startColumn, endColumn, text: "- " }.
   */
  function dashEdit(line, column) {
    const text = String(line);
    const at = column - 2;
    if (at < 0 || !DASHES.has(text[at])) return null;
    if (!/^[ \t]*$/.test(text.slice(0, at))) return null;
    const spaced = text[at + 1] === " ";
    return { startColumn: column - 1, endColumn: column, text: spaced ? "-" : "- " };
  }

  const api = { colonEdit, dashEdit };
  const NT = (root.NT = root.NT || {});
  NT.yamlColon = api;
  if (typeof module === "object" && module.exports) module.exports = api;
})(globalThis);
