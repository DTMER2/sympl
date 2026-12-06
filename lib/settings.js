/*
 * 設定の値（入力の自動変換のスイッチ）。chrome.storage.local の
 * "sympl.settings" に 1 つのオブジェクトで置く。サイドパネルとタブの両方で
 * 開いていても、保存すれば両方に効く（読み書きは ui/settings.js）。
 *
 * - autoConvert（既定オン）: 入力の自動変換をすべて止めるスイッチ。対象は
 *   全角「：」→「: 」、行頭の「ー」「－」→「- 」、「a: b:」+ Enter の引用符付け、
 *   その末尾の「:」の Backspace で引用符を外す処理、変換中の文字の確定
 *   （ui/editor-input.js）。
 * - halfWidthColon（既定オフ）: 半角の「:」も同じ規則で「: 」にする。
 *   autoConvert がオフのあいだは効かない。
 *
 * Classic script / CommonJS. Exposes NT.settingsModel.
 */
"use strict";

(() => {
  const KEY = "sympl.settings";
  const DEFAULTS = Object.freeze({ autoConvert: true, halfWidthColon: false });

  // 保存された値から、知っているスイッチだけを読む。型の違う値は既定に戻す
  function normalize(raw) {
    const source = raw && typeof raw === "object" ? raw : {};
    const out = {};
    for (const [name, fallback] of Object.entries(DEFAULTS)) {
      out[name] = typeof source[name] === "boolean" ? source[name] : fallback;
    }
    return out;
  }

  function convertsHalfWidth(value) {
    return value.autoConvert && value.halfWidthColon;
  }

  const api = { KEY, DEFAULTS, normalize, convertsHalfWidth };
  globalThis.NT = Object.assign(globalThis.NT || {}, { settingsModel: api });
  if (typeof module === "object") module.exports = api;
})();
