/*
 * Hanging indent for wrapped YAML lines.
 * A long "key: value" line should continue under the value, not one indent
 * level in, so the key stays readable on its own. This module only measures
 * where the value starts; editor.js feeds that width to Monaco's line breaking.
 * Widths are in half-width columns, counting a full-width character as
 * fullWidthColumns (the font's full-width / half-width ratio), with the same
 * ranges Monaco uses for full-width characters, so the result matches how
 * Monaco measures the line.
 * A described key ('"見出し: 説明":', lib/yaml-colon.js describedKey) has no
 * value, but is drawn like one (ui/described-key.js): its continuation goes
 * under the description, measured as drawn on a line not being edited, where
 * the opening quote has no width.
 * Classic script; uses NT.yamlColon when it is there (loaded after this file
 * in the editor, so looked up on each call). Exposes NT.yamlWrap.{valuePrefix, hangingIndent, columnWidth}.
 */
(function (root) {
  "use strict";

  // indent, list dashes, then an optional key followed by ": ", then the value.
  // The key is lazy so the first ": " wins (a URL's "://" is not a separator).
  const KEY_VALUE =
    /^( *(?:- +)*)((?:"(?:[^"\\]|\\.)*"|'(?:[^']|'')*'|[^\s'"#-][^]*?|-[^\s][^]*?):[ ]+)(?=[^\s#])/;
  const LIST_ITEM = /^( *(?:- +)+)(?=[^\s#])/;
  // Lines with no head of a value (plain text, a key without a value). Comments keep Monaco's wrapping
  const TEXT = /^( *)(?=[^\s#])/;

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

  function yamlColon() {
    if (root.NT?.yamlColon) return root.NT.yamlColon;
    return typeof require === "function" ? require("./yaml-colon.js") : null;
  }

  /**
   * The text in front of the value of "key: value" or "- value", in parts:
   * lead (indent and list dashes), key (with its quotes; "" for a list item)
   * and sep (": " and the spaces after it). A line with no value (plain
   * text, a bare "key:") continues at its own text: lead is its indent.
   * null for a comment or a blank line.
   * For a described key the description is the value: key is the head, sep
   * the ": " after it, and quote the opening quote, which is not drawn on a
   * line that is not being edited and so is not counted in the width.
   */
  function valuePrefix(line) {
    const text = String(line);
    const described = yamlColon()?.describedKey?.(text);
    if (described && described.desc[1] > described.desc[0]) {
      const part = ([start, end]) => text.slice(start, end);
      return {
        lead: part(described.lead),
        quote: part(described.open),
        key: part(described.head),
        sep: part(described.sep),
      };
    }
    const keyValue = KEY_VALUE.exec(text);
    if (keyValue) {
      const [, lead, keyAndSep] = keyValue;
      const colon = keyAndSep.lastIndexOf(":");
      return { lead, key: keyAndSep.slice(0, colon), sep: keyAndSep.slice(colon) };
    }
    const item = LIST_ITEM.exec(text);
    if (item) return { lead: item[1], key: "", sep: "" };
    // Plain text continues on line 2 from the start of its own text (Monaco's default indents one level)
    const plain = TEXT.exec(text);
    return plain ? { lead: plain[1], key: "", sep: "" } : null;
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

  const api = { valuePrefix, hangingIndent, columnWidth };
  const NT = (root.NT = root.NT || {});
  NT.yamlWrap = api;
  if (typeof module === "object" && module.exports) module.exports = api;
})(globalThis);
