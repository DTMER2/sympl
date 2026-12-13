/*
 * Typing a key in Japanese input mode gives a full-width "：", which YAML does
 * not read as a separator. When the "：" just typed ends a key, it becomes
 * ": ". Only then:
 * - the full-width "：" (a half-width ":" is what the writer meant to type),
 *   unless the setting halfWidth asks for half-width ones too; then a ":"
 *   already followed by a space or "/" is left, and so is a URL scheme (https:)
 * - the first colon on the line (later ones are in the value: 時刻: 12：30)
 * - a key with text in it; a key of digits only is a time like 12：30
 * - not in a comment
 * The same for a list item: a "ー" (long vowel mark) or "－" (full-width
 * hyphen) typed right after the indent becomes "- ". Half-width "-" is left
 * alone, and so is a dash after a list marker ("- ー" stays).
 * editor.js applies the edit as its own undo step, so one ⌘Z brings back the
 * typed character, and drops one space typed right after the edit (the
 * writer's habit of "- " / ": " would otherwise double it).
 * A key with a description ("a: b") cannot also have children in YAML. When
 * the writer ends such a line with another colon and presses Enter, the whole
 * line becomes the key: "a: b:" → "\"a: b\":" (quoteKeyEdit).
 * Deleting the last colon of such a key takes the quotes off again
 * (unquoteKeyEdit), but only for a line quoteKeyEdit could have made.
 * describedKey finds the parts of such a key, for drawing it, and
 * describedKeyClick where a click on it lands (ui/described-key.js).
 * Classic script. Exposes NT.yamlColon.{colonEdit, dashEdit, quoteKeyEdit,
 * unquoteKeyEdit, describedKey, describedKeyClick}.
 */
(function (root) {
  "use strict";

  const FULL_WIDTH_COLON = "：";
  const URL_SCHEME = /^(?:https?|ftp|file|wss?|mailto)$/i;

  /**
   * The edit for a "：" just typed before column (1-based, the cursor), or
   * null. { startColumn, endColumn, text } replaces the "：" (and, with
   * endColumn one further, nothing else): text is ": ", or ":" when a space
   * already follows. halfWidth: also a half-width ":" (the setting, off by
   * default).
   */
  function colonEdit(line, column, { halfWidth = false } = {}) {
    const text = String(line);
    const at = column - 2; // index of the character before the cursor
    if (at < 0) return null;
    const half = text[at] === ":";
    if (text[at] !== FULL_WIDTH_COLON && !(halfWidth && half)) return null;
    if (half && (text[at + 1] === " " || text[at + 1] === "/")) return null;

    const before = text.slice(0, at);
    if (/[:：]/.test(before)) return null;

    const key = before.replace(/^\s*(?:-\s+)*/, "").trim();
    if (!key || key.startsWith("#") || /^[0-9０-９]+$/.test(key)) return null;
    if (half && URL_SCHEME.test(key)) return null;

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

  // A value starting with this is special YAML (quoted, multiline, a one-line
  // list or map, an alias, a tag, a comment), so leave it alone
  const SPECIAL_VALUE = /^["'|>[{&*!#]/;

  /**
   * For a line "a: b:" (the last colon may be "：", trailing spaces ignored),
   * the line with its text quoted as one key, or null:
   * { text: '"a: b":', childIndent } where childIndent is the indent for the
   * key's children: one indent unit deeper than the line, as Enter after
   * "a:" gives, and at least past the key. List markers stay in front:
   * '- "a: b":'.
   */
  function quoteKeyEdit(line, unit = 2) {
    const text = String(line).replace(/\s+$/, "");
    const prefix = text.match(/^[ \t]*(?:-[ \t]+)*/)[0];
    const rest = text.slice(prefix.length);
    if (!/[:：]$/.test(rest)) return null;
    const body = rest.slice(0, -1).replace(/\s+$/, "");
    const separator = body.indexOf(": ");
    if (separator < 0) return null;
    const key = body.slice(0, separator).trim();
    const value = body.slice(separator + 2).trim();
    if (!key || !value) return null;
    // Do not wrap an already quoted key in more quotes (the conversion runs once)
    if (/^["'#?]/.test(key) || SPECIAL_VALUE.test(value)) return null;
    if (/\s#/.test(body)) return null; // the trailing colon is inside a comment
    const quoted = body.replace(/\\/g, "\\\\").replace(/"/g, '\\"');
    const indent = prefix.match(/^[ \t]*/)[0].length;
    const childIndent = Math.max(indent + unit, prefix.length + 2);
    return { text: `${prefix}"${quoted}":`, childIndent };
  }

  /**
   * For a line '"a: b":' (trailing spaces ignored), the line once its last
   * colon is deleted: 'a: b', or null. Only a line that quoteKeyEdit makes
   * from 'a: b:' is unquoted, so a key the writer quoted on purpose ("yes":)
   * stays as it is.
   */
  function unquoteKeyEdit(line) {
    const text = String(line).replace(/\s+$/, "");
    const match = text.match(/^([ \t]*(?:-[ \t]+)*)"((?:[^"\\]|\\["\\])*)":$/);
    if (!match) return null;
    const plain = match[1] + match[2].replace(/\\(["\\])/g, "$1");
    if (quoteKeyEdit(`${plain}:`)?.text !== text) return null;
    return { text: plain };
  }

  /**
   * The parts of a "described key" ('"a: b":', the key quoteKeyEdit makes and
   * unquoteKeyEdit can take apart again), or null for any other line.
   * Offsets are 0-based [start, end) into the line:
   * { lead, open, head, sep, desc, close, colon } where lead is the text in
   * front of the opening quote (indent and list dashes), open / close the two
   * quotes, head the key's own text, sep the ': ' after it, desc the
   * description, and colon the final ':'.
   */
  function describedKey(line) {
    const text = String(line);
    if (!unquoteKeyEdit(text)) return null;
    const lead = text.match(/^[ \t]*(?:-[ \t]+)*/)[0];
    const open = lead.length;
    const colon = text.replace(/\s+$/, "").length - 1;
    const close = colon - 1;
    // Escapes (\" and \\) never hold ": ", so the first one in the raw text
    // is the one quoteKeyEdit split at
    const sep = text.indexOf(": ", open + 1);
    return {
      lead: [0, open],
      open: [open, open + 1],
      head: [open + 1, sep],
      sep: [sep, sep + 2],
      desc: [sep + 2, close],
      close: [close, close + 1],
      colon: [colon, colon + 1],
    };
  }

  // px a click may be left of the head and still count as a click on it
  const INDENT_SLACK = 2;

  /**
   * Where a click on a described key whose quotes are hidden (drawn with no
   * width) should put the cursor, or null to leave it where Monaco put it.
   * parts is describedKey's; column is Monaco's (1-based); clickX and headX
   * are the click's x and the head's drawn start, in the same coordinates.
   * - just before the opening quote → the start of the head, unless the click
   *   was clearly in the indent, left of the head
   * - between the closing quote and the final ':' → the end of the description
   */
  function describedKeyClick(parts, column, clickX, headX) {
    if (column === parts.open[0] + 1 && clickX >= headX - INDENT_SLACK) return parts.open[1] + 1;
    if (column === parts.close[1] + 1) return parts.close[0] + 1;
    return null;
  }

  const api = { colonEdit, dashEdit, quoteKeyEdit, unquoteKeyEdit, describedKey, describedKeyClick };
  const NT = (root.NT = root.NT || {});
  NT.yamlColon = api;
  if (typeof module === "object" && module.exports) module.exports = api;
})(globalThis);
