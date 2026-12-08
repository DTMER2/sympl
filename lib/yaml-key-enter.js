/*
 * Enter right after committing a Japanese key adds ": " (ui/editor-input.js).
 * With the IME on, the habit is to press Enter again after the committing
 * Enter to finish the key. Then add ": " instead of a newline.
 *
 * The enterColon setting (lib/settings.js) has 3 modes:
 *   "keys"   … only where keys line up (default). Not on list items (lines
 *              starting "- "), and only when the line just above at the same depth
 *              is "key:". Not on the very first line (nothing above at that depth)
 *   "always" … always on an empty line or an empty list item
 *   "off"    … never (Enter always makes a newline)
 * In every mode, only when the committed text is a label with Japanese in it
 * (keySeparator) and the line with ": " added reads as a YAML block key (or a
 * list item) (isBlockEntry). Not inside multiline text (| or >), quotes, or an
 * unclosed [ or {.
 *
 * Classic script / CommonJS. Exposes NT.yamlKeyEnter.{MODES, keySeparator,
 * isBlockEntry, siblingIsKey, separatorFor}.
 */
(function (root) {
  "use strict";

  const MODES = Object.freeze(["keys", "always", "off"]);

  // Before the committed text (line start to cursor) is only indentation and "- "
  const BLANK_PREFIX = /^ *(?:- +)*$/;
  // A "key:" or "key: value" line (after removing indentation and "- ")
  const KEY_LINE = /^(?:"(?:[^"\\]|\\.)*"|'(?:[^']|'')*'|[^\s#'"\-[{][^#]*?|-[^\s][^#]*?)\s*:(?:\s|$)/;

  /** ": " when the committed text looks like a key, else null. */
  function keySeparator(prefix, committed) {
    if (!BLANK_PREFIX.test(prefix)) return null;
    // A Japanese label. Latin abbreviations and digits may be mixed in
    if (!/^[\p{L}\p{M}\p{N}_・-]+$/u.test(committed)) return null;
    if (!/[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]/u.test(committed)) return null;
    return ": ";
  }

  /**
   * Read source (from the start of the document to the line with ": []" and
   * the like added) and tell whether the empty list at the end is the value of
   * key (or a list item when key is undefined). Cannot be read that way inside
   * multiline text, quotes, or an unclosed [ or {.
   */
  function isBlockEntry(source, yaml, key) {
    let probe;
    let found = false;
    try {
      yaml.loadAll(source, {
        listener(event, state) {
          if (event !== "close") return;
          if (state.kind === "sequence" && state.position === source.length && state.result.length === 0) {
            probe = state.result;
          }
          if (!probe || state.position <= source.length) return;
          if (key === undefined) {
            found ||= state.kind === "sequence" && state.result.at(-1) === probe;
          } else {
            found ||=
              state.kind === "mapping" && Object.hasOwn(state.result, key) && state.result[key] === probe;
          }
        },
      });
      return found;
    } catch (error) {
      if (error instanceof yaml.YAMLException) return false;
      throw error;
    }
  }

  /**
   * Whether the line just above lines[lineIndex] at depth indent is a key.
   * Skip deeper lines (children) and return false at a shallower one (a
   * parent). A "- key: value" line is seen as a key at the depth after "- ".
   */
  function siblingIsKey(lines, lineIndex, indent) {
    for (let i = lineIndex - 1; i >= 0; i--) {
      const line = lines[i];
      if (!line.trim() || /^\s*#/.test(line)) continue;
      const lead = line.match(/^ */)[0].length;
      const rest = line.slice(lead);
      const item = rest.match(/^(?:- +)+/);
      if (item) {
        if (indent < lead) continue;
        if (indent === lead + item[0].length) return KEY_LINE.test(rest.slice(item[0].length));
        return false;
      }
      if (lead > indent) continue;
      return lead === indent && KEY_LINE.test(rest);
    }
    return false;
  }

  /**
   * The text to add (": ") or null.
   *   mode: one of MODES
   *   lines: the document's lines (lines[lineIndex] is prefix + committed)
   *   prefix: before the committed text, committed: the committed text
   *   yaml: js-yaml
   */
  function separatorFor({ mode, lines, lineIndex, prefix, committed, yaml }) {
    if (mode !== "keys" && mode !== "always") return null;
    const separator = keySeparator(prefix, committed);
    if (!separator) return null;
    if (mode === "keys") {
      if (/-/.test(prefix)) return null;
      if (!siblingIsKey(lines, lineIndex, prefix.length)) return null;
    }
    if (!yaml) return null;
    const before = lines.slice(0, lineIndex).map((line) => `${line}\n`).join("");
    return isBlockEntry(`${before}${prefix}${committed}${separator}[]`, yaml, committed) ? separator : null;
  }

  const api = { MODES, keySeparator, isBlockEntry, siblingIsKey, separatorFor };
  const NT = (root.NT = root.NT || {});
  NT.yamlKeyEnter = api;
  if (typeof module === "object" && module.exports) module.exports = api;
})(globalThis);
