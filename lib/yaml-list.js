/*
 * Input help for YAML block sequences.
 * On an empty item ("- " with nothing after it), Backspace or Enter leaves the
 * list and goes back one nesting level. With 4-space indentation, nothing but
 * another "- " can be written at an item's own column, so staying there with
 * the dash removed would only leave a line that cannot hold a key or a value.
 * Classic script. Exposes NT.yamlList.{emptyItemAt, outdentEmptyItem}.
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
   * - parent "- key:" (a map inside an item) → the map's column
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
      if (trimmed.startsWith("-")) {
        const rest = trimmed.replace(/^-\s*/, "");
        // "- key:" or "- key: value" opens a map inside the item; its keys
        // start after the dash
        if (/^[^\s#][^#]*?:(\s|$)/.test(rest)) {
          return " ".repeat(indent + (trimmed.length - rest.length));
        }
        return `${" ".repeat(indent)}- `;
      }
      // "key:" owns the list: its sibling keys start at its column
      return " ".repeat(indent);
    }
    return "";
  }

  const api = { emptyItemAt, outdentEmptyItem };
  const NT = (root.NT = root.NT || {});
  NT.yamlList = api;
  if (typeof module === "object" && module.exports) module.exports = api;
})(globalThis);
