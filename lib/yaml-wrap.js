/*
 * Hanging indent for wrapped YAML lines.
 * A long "key: value" line should continue under the value, not one indent
 * level in, so the key stays readable on its own. Other lines continue under
 * their own text, so a wrapped line starts at the same place as the line above
 * it. This module only measures where the text starts; editor.js feeds that
 * width to Monaco's line breaking. Widths are in half-width columns, counting a
 * full-width character as fullWidthColumns (the font's full-width / half-width
 * ratio), with the same ranges Monaco uses for full-width characters, so the
 * result matches how Monaco measures the line.
 * Classic script. Exposes NT.yamlWrap.{valuePrefix, wrapPrefix, hangingIndent, columnWidth}.
 */
(function (root) {
  "use strict";

  // indent, list dashes, then an optional key followed by ": ", then the value.
  // The key is lazy so the first ": " wins (a URL's "://" is not a separator).
  const KEY_VALUE =
    /^( *(?:- +)*)((?:"(?:[^"\\]|\\.)*"|'(?:[^']|'')*'|[^\s'"#-][^]*?|-[^\s][^]*?):[ ]+)(?=[^\s#])/;
  const LIST_ITEM = /^( *(?:- +)+)(?=[^\s#])/;
  const LEADING_WHITESPACE = /^[ \t\u3000]*/;

  function isFullWidth(code) {
    return (
      (code >= 0x2e80 && code <= 0xd7af) ||
      (code >= 0xf900 && code <= 0xfaff) ||
      (code >= 0xff01 && code <= 0xff5e)
    );
  }

  /** Width of text in half-width columns. */
  function columnWidth(text, fullWidthColumns = 2) {
    let width = 0;
    for (let i = 0; i < text.length; i++) {
      width += isFullWidth(text.charCodeAt(i)) ? fullWidthColumns : 1;
    }
    return width;
  }

  /**
   * The text in front of the value of "key: value" or "- value", in parts:
   * lead (indent and list dashes), key (with its quotes; "" for a list item)
   * and sep (": " and the spaces after it). null when the line has no value to
   * align to (a bare "key:", a comment, plain text).
   */
  function valuePrefix(line) {
    const text = String(line);
    const keyValue = KEY_VALUE.exec(text);
    if (keyValue) {
      const [, lead, keyAndSep] = keyValue;
      const colon = keyAndSep.lastIndexOf(":");
      return { lead, key: keyAndSep.slice(0, colon), sep: keyAndSep.slice(colon) };
    }
    const item = LIST_ITEM.exec(text);
    return item ? { lead: item[1], key: "", sep: "" } : null;
  }

  /**
   * The text in front of this line's own text, for aligning a wrapped
   * continuation: the value's prefix on "key: value" / "- value" lines, and
   * the line's indentation on any other line (so the continuation starts where
   * the line's text does, not one indent level in). null when a tab's width
   * depends on tab stops, which this module does not measure; those lines keep
   * Monaco's own indent.
   */
  function wrapPrefix(line) {
    const text = String(line);
    const value = valuePrefix(text);
    if (value) return value;
    const lead = LEADING_WHITESPACE.exec(text)[0];
    return lead.includes("\t") ? null : { lead, key: "", sep: "" };
  }

  /**
   * Columns a wrapped continuation of this line should be indented by: the
   * start of the value. -1 when there is none (see valuePrefix).
   */
  function hangingIndent(line, fullWidthColumns = 2) {
    const prefix = valuePrefix(line);
    if (!prefix) return -1;
    return Math.round(columnWidth(prefix.lead + prefix.key + prefix.sep, fullWidthColumns));
  }

  const api = { valuePrefix, wrapPrefix, hangingIndent, columnWidth };
  const NT = (root.NT = root.NT || {});
  NT.yamlWrap = api;
  if (typeof module === "object" && module.exports) module.exports = api;
})(globalThis);
