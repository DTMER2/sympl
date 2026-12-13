/*
 * Input help for YAML block sequences.
 * On an empty item ("- " with nothing after it), Backspace or Enter leaves the
 * list and goes back one nesting level. With 4-space indentation, nothing but
 * another "- " can be written at an item's own column, so staying there with
 * the dash removed would only leave a line that cannot hold a key or a value.
 * Classic script. Exposes NT.yamlList.{emptyItemAt, outdentEmptyItem, blankIndentAt,
 * outdentBlankLine, separatorEdit}. separatorEdit places a "---" line for Mod+J. Enter on an indented blank line also moves it one level
 * up in place (outdentBlankLine) instead of leaving an empty line behind.
 */
(function (root) {
  "use strict";

  const EMPTY_ITEM = /^( *)-[ \t]?$/;
  const SEPARATOR = /^(---|\.\.\.)(\s|$)/;

  function indentOf(line) {
    return line.length - line.trimStart().length;
  }

  /** The dash's column for an empty item, else -1. */
  function emptyItemAt(line) {
    const match = EMPTY_ITEM.exec(String(line));
    return match ? match[1].length : -1;
  }

  /**
   * The string an empty item at lines[index] becomes. Null when it is not an empty item.
   * - Parent is a list item → "- " at the parent's column (a new item there)
   * - Parent is "key:"    → spaces up to the key's column (write a sibling key)
   * - Parent is "- key:" (a map inside an item) → same, "- " at the item's column
   * - No parent (top level) → "" (drop the dash)
   */
  function outdentEmptyItem(lines, index) {
    const column = emptyItemAt(lines[index]);
    if (column < 0) return null;

    for (let i = index - 1; i >= 0; i -= 1) {
      const line = lines[i];
      const trimmed = line.trim();
      if (trimmed === "" || trimmed.startsWith("#")) continue;
      if (SEPARATOR.test(line)) break;

      const indent = indentOf(line);
      if (indent > column) continue;
      if (indent === column) {
        if (trimmed.startsWith("-")) continue; // a list item
        // Compact style: items line up at the same column as the key
        return " ".repeat(indent);
      }

      // indent < column: the line that owns this list
      // An item owns a list ("- key:" too). The level above is a list, so
      // leaving it starts the next item (keys next to the map of a "- key:"
      // item are often not what comes next in the note)
      if (trimmed.startsWith("-")) return `${" ".repeat(indent)}- `;
      // "key:" owns a list: sibling keys start at the same column as this key
      return " ".repeat(indent);
    }
    return "";
  }

  /** Indent of a line of spaces (one or more). Else -1. */
  function blankIndentAt(line) {
    const match = /^( +)$/.exec(String(line));
    return match ? match[1].length : -1;
  }

  /**
   * The string an indented blank line at lines[index] becomes when Enter is
   * pressed on it. Null when it is not an indented blank line. A newline there
   * would only leave a blank line, so move it one level up in place instead.
   * The rules are the same as for an empty item: the owner is the nearest line
   * above with a smaller indent.
   * - Owner is "key:"     → the key's column (a sibling key)
   * - Owner is an item    → "- " at the item's column (a new item)
   * - No owner (top)      → "" (column 0)
   */
  function outdentBlankLine(lines, index) {
    const column = blankIndentAt(lines[index]);
    if (column < 0) return null;

    for (let i = index - 1; i >= 0; i -= 1) {
      const line = lines[i];
      const trimmed = line.trim();
      if (trimmed === "" || trimmed.startsWith("#")) continue;
      if (SEPARATOR.test(line)) break;

      const indent = indentOf(line);
      if (indent >= column) continue;
      if (trimmed.startsWith("-")) return `${" ".repeat(indent)}- `;
      return " ".repeat(indent);
    }
    return "";
  }

  /**
   * Where Mod+J puts a "---" separator at the cursor on lines[index]. A blank
   * line (empty or only spaces) is replaced by the separator; on any other line
   * the text stays and the separator goes on the next line. Either way a blank
   * line at column 0 follows, where the next document starts.
   * Returns { replace, text }: whether to replace the whole line (true) or
   * insert at its end (false), and the text to put there.
   */
  function separatorEdit(lines, index) {
    const blank = /^\s*$/.test(String(lines[index] ?? ""));
    return blank ? { replace: true, text: "---\n" } : { replace: false, text: "\n---\n" };
  }

  const api = { emptyItemAt, outdentEmptyItem, blankIndentAt, outdentBlankLine, separatorEdit };
  const NT = (root.NT = root.NT || {});
  NT.yamlList = api;
  if (typeof module === "object" && module.exports) module.exports = api;
})(globalThis);
