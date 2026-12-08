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
 * - enterColon（既定 "keys"）: 日本語のキーを確定した直後の Enter で「: 」を
 *   足すか。"keys"（キーが並ぶところだけ）/ "always" / "off"。判断は
 *   lib/yaml-key-enter.js。autoConvert がオフのあいだは効かない。
 *
 * Classic script / CommonJS. Exposes NT.settingsModel.
 */
"use strict";

(() => {
  const KEY = "sympl.settings";
  const DEFAULTS = Object.freeze({ autoConvert: true, halfWidthColon: false, enterColon: "keys" });
  // 選択肢から選ぶ設定。ここにないものはスイッチ（true / false）
  const CHOICES = Object.freeze({ enterColon: Object.freeze(["keys", "always", "off"]) });

  // 保存された値から、知っている設定だけを読む。型の違う値・知らない選択肢は既定に戻す
  function normalize(raw) {
    const source = raw && typeof raw === "object" ? raw : {};
    const out = {};
    for (const [name, fallback] of Object.entries(DEFAULTS)) {
      const valid = CHOICES[name]
        ? CHOICES[name].includes(source[name])
        : typeof source[name] === "boolean";
      out[name] = valid ? source[name] : fallback;
    }
    return out;
  }

  function convertsHalfWidth(value) {
    return value.autoConvert && value.halfWidthColon;
  }

  // Enter で「: 」を足す方法。自動変換がオフなら "off"
  function enterColonMode(value) {
    return value.autoConvert ? value.enterColon : "off";
  }

  const api = { KEY, DEFAULTS, CHOICES, normalize, convertsHalfWidth, enterColonMode };
  globalThis.NT = Object.assign(globalThis.NT || {}, { settingsModel: api });
  if (typeof module === "object") module.exports = api;
})();
