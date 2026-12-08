/*
 * Typing a key in Japanese input mode gives a full-width "：", which YAML does
 * not read as a separator. When the "：" just typed ends a key, it becomes
 * ": ". Only then:
 * - the full-width "：" (half-width ":" is optional)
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
 * Classic script. Exposes NT.yamlColon.{colonEdit, dashEdit, quoteKeyEdit,
 * unquoteKeyEdit, keySeparator, isBlockEntry}.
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
  function colonEdit(line, column, { halfWidth = false } = {}) {
    const text = String(line);
    const at = column - 2; // index of the character before the cursor
    if (at < 0) return null;
    const typed = text[at];
    if (typed !== FULL_WIDTH_COLON && !(halfWidth && typed === ":")) return null;
    if (typed === ":" && (text[at + 1] === "/" || text[at + 1] === " ")) return null;

    const before = text.slice(0, at);
    if (/[:：]/.test(before)) return null;

    const key = before.replace(/^\s*(?:-\s+)*/, "").trim();
    if (!key || key.startsWith("#") || /^[0-9０-９]+$/.test(key)) return null;
    if (typed === ":" && /^(?:https?|ftp|file|wss?)$/i.test(key)) return null;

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

  function keySeparator(prefix, committed) {
    if (!/^ *(?:- +)*$/.test(prefix)) return null;
    // Japanese labels may contain Latin abbreviations and numbers.
    if (!/^[\p{L}\p{M}\p{N}_・-]+$/u.test(committed) ||
        !/[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]/u.test(committed)) {
      return null;
    }
    return ": ";
  }

  // Probe the document through this line. The empty sequence at the exact
  // end must be the value of the new key or the new list item. Text in a
  // block scalar, an open flow collection, or a quote cannot pass this check.
  function isBlockEntry(source, yaml, key) {
    let probe;
    let found = false;
    try {
      yaml.loadAll(source, {
        listener(event, state) {
          if (event !== "close") return;
          if (state.kind === "sequence" && state.position === source.length &&
              state.result.length === 0) {
            probe = state.result;
          }
          if (!probe || state.position <= source.length) return;
          if (key === undefined) {
            found ||= state.kind === "sequence" && state.result.at(-1) === probe;
          } else {
            found ||= state.kind === "mapping" && Object.hasOwn(state.result, key) &&
              state.result[key] === probe;
          }
        },
      });
      return found;
    } catch (error) {
      if (error instanceof yaml.YAMLException) return false;
      throw error;
    }
  }

  // 値がこれで始まる行は YAML の特別な書き方（引用、複数行、1 行の配列や
  // 対応表、参照、型、コメント）なので触らない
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
    // 引用符付きのキーを、さらに引用符で包むことはしない（変換は 1 回まで）
    if (/^["'#?]/.test(key) || SPECIAL_VALUE.test(value)) return null;
    if (/\s#/.test(body)) return null; // 末尾のコロンはコメントの中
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

  const api = { colonEdit, dashEdit, keySeparator, isBlockEntry, quoteKeyEdit, unquoteKeyEdit };
  const NT = (root.NT = root.NT || {});
  NT.yamlColon = api;
  if (typeof module === "object" && module.exports) module.exports = api;
})(globalThis);
