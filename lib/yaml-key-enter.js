/*
 * 日本語のキーを確定した直後の Enter で「: 」を足す（ui/editor-input.js）。
 * 日本語入力では、確定の Enter のあとにもう一度 Enter を押してキーを終える
 * 書き方になりやすい。そのとき、改行の代わりに「: 」を足す。
 *
 * 設定 enterColon（lib/settings.js）で 3 通り:
 *   "keys"   … キーが並ぶところだけ（既定）。配列の項目（「- 」の行）では
 *               使わず、同じ深さの直前の行が「キー:」のときだけ足す。最初の
 *               1 行目（直前に同じ深さの行がない）では足さない
 *   "always" … 空の行・空の配列の項目なら、いつも足す
 *   "off"    … 足さない（Enter はいつも改行）
 * どの場合も、確定した文字が日本語を含むラベルで（keySeparator）、「: 」を
 * 足した行が YAML のブロックのキー（または配列の項目）として読めるとき
 * だけ（isBlockEntry）。複数行の文字（| や >）、引用、閉じていない [ { の
 * 中では足さない。
 *
 * Classic script / CommonJS. Exposes NT.yamlKeyEnter.{MODES, keySeparator,
 * isBlockEntry, siblingIsKey, separatorFor}.
 */
(function (root) {
  "use strict";

  const MODES = Object.freeze(["keys", "always", "off"]);

  // 確定した文字の前（行頭からカーソルまで）が、字下げと「- 」だけ
  const BLANK_PREFIX = /^ *(?:- +)*$/;
  // 「キー:」または「キー: 値」の行（字下げと「- 」は取ったあと）
  const KEY_LINE = /^(?:"(?:[^"\\]|\\.)*"|'(?:[^']|'')*'|[^\s#'"\-[{][^#]*?|-[^\s][^#]*?)\s*:(?:\s|$)/;

  /** 確定した文字がキーになりそうなら ": "、ならなければ null。 */
  function keySeparator(prefix, committed) {
    if (!BLANK_PREFIX.test(prefix)) return null;
    // 日本語のラベル。英字の略語や数字は混ざってよい
    if (!/^[\p{L}\p{M}\p{N}_・-]+$/u.test(committed)) return null;
    if (!/[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]/u.test(committed)) return null;
    return ": ";
  }

  /**
   * source（文書の先頭から、「: []」などを足した行まで）を読み、末尾の空の
   * 配列が key の値（key が undefined なら配列の項目）になっているか。
   * 複数行の文字・引用・閉じていない [ { の中では、そう読めない。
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
   * lines[lineIndex] の上で、字下げ indent と同じ深さの直前の行がキーか。
   * 深い行（子）は飛ばし、浅い行（親）に着いたら false。「- キー: 値」の行は、
   * 「- 」のあとの深さにあるキーとして見る。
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
   * 足す文字（": "）か null。
   *   mode: MODES のどれか
   *   lines: 文書の行（lines[lineIndex] は prefix + committed）
   *   prefix: 確定した文字の前、committed: 確定した文字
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
