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

  /** Column of the dash when the line is an empty item, else -1. */
  function emptyItemAt(line) {
    const match = EMPTY_ITEM.exec(String(line));
    return match ? match[1].length : -1;
  }

  /**
   * The text the empty item on lines[index] should become, or null when that
   * line is not an empty item.
   * - parent is an array item  → "- " at the parent's column (a new item there)
   * - parent is "key:"          → spaces to the key's column (write a sibling key)
   * - parent "- key:" (a map inside an item) → "- " at the item's column too
   * - no parent (top level)     → "" (the dash is removed)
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
        if (trimmed.startsWith("-")) continue; // a sibling item
        // Compact style: the items sit at their key's own column
        return " ".repeat(indent);
      }

      // indent < column: the line that owns this list
      // An item owns the list, "- key:" included: the level above is an
      // array, so leaving the list starts its next item. (A sibling key of
      // "- key:" in that item's map is rarely what comes next in a note.)
      if (trimmed.startsWith("-")) return `${" ".repeat(indent)}- `;
      // "key:" owns the list: its sibling keys start at its column
      return " ".repeat(indent);
    }
    return "";
  }

  /** Indent of a line holding only spaces (at least one), else -1. */
  function blankIndentAt(line) {
    const match = /^( +)$/.exec(String(line));
    return match ? match[1].length : -1;
  }

  /**
   * The text an indented blank line on lines[index] should become when Enter
   * is pressed on it, or null when it is not an indented blank line. Breaking
   * the line there would only leave an empty line behind, so it moves one
   * level up in place instead, by the same rules as an empty item: the owner
   * is the nearest line above with a smaller indent.
   * - owner "key:"          → the key's column (a sibling key)
   * - owner is an item      → "- " at the item's column (a new item)
   * - no owner (top level)  → "" (column 0)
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
   * Where Mod+J puts a "---" separator for the cursor on lines[index]: a blank
   * line (empty or spaces only) becomes the separator; any other line keeps
   * its text and gets the separator on the next line. Either way a new empty
   * line follows it at column 0, where the next document starts.
   * Returns { replace, text }: replace the whole line (true) or insert at its
   * end (false), and the text to put there.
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
