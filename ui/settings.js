/*
 * 設定の画面と、設定の値の読み書き。値の形と既定は lib/settings.js。
 * 値は chrome.storage.local（lib/storage.js）に置き、変わったら開いている
 * 全部の画面（サイドパネルとタブ）に知らせが来るので、それで読み直す。
 * chrome.storage がないとき（拡張の外で開いたとき）は localStorage の
 * storage イベントで同じことをする。
 *
 * Classic script, after lib/storage.js and lib/settings.js.
 * NT.settingsUi.create({ reportError }) returns { get, load, open, bindEvents }.
 */
(function (root) {
  "use strict";

  const NT = (root.NT = root.NT || {});
  const model = NT.settingsModel;

  function create({ reportError }) {
    const $ = (id) => document.getElementById(id);
    const els = {
      dialog: $("settings-dialog"),
      autoConvert: $("setting-auto-convert"),
      halfWidthColon: $("setting-half-width-colon"),
      halfWidthRow: $("setting-half-width-row"),
    };
    let current = model.normalize(undefined);

    function get() {
      return current;
    }

    function apply(raw) {
      current = model.normalize(raw);
      render();
    }

    async function load() {
      const result = await NT.storage.get(model.KEY);
      if (!result.ok) {
        // 読めなければ既定値で動かす
        reportError(result.error, { boundary: "editor.settings", level: "warn" });
        return;
      }
      apply(result.value[model.KEY]);
    }

    async function save(next) {
      current = model.normalize(next);
      render();
      const result = await NT.storage.set({ [model.KEY]: current });
      if (!result.ok) reportError(result.error, { boundary: "editor.settings", level: "warn" });
    }

    function render() {
      els.autoConvert.checked = current.autoConvert;
      els.halfWidthColon.checked = current.halfWidthColon;
      // 自動変換がオフのあいだ、半角の設定は選べない（値は残す）
      els.halfWidthColon.disabled = !current.autoConvert;
      els.halfWidthRow.dataset.disabled = String(!current.autoConvert);
    }

    function open() {
      render();
      els.dialog.showModal();
    }

    function watch() {
      const changed = root.chrome?.storage?.onChanged;
      if (changed) {
        changed.addListener((changes, area) => {
          if (area === "local" && Object.hasOwn(changes, model.KEY)) {
            apply(changes[model.KEY].newValue);
          }
        });
        return;
      }
      root.addEventListener("storage", (event) => {
        if (event.key !== model.KEY) return;
        try {
          apply(event.newValue === null ? undefined : JSON.parse(event.newValue));
        } catch (error) {
          reportError(error, { boundary: "editor.settings", level: "warn" });
        }
      });
    }

    function bindEvents() {
      watch();
      for (const [input, name] of [
        [els.autoConvert, "autoConvert"],
        [els.halfWidthColon, "halfWidthColon"],
      ]) {
        input.addEventListener("change", () => {
          save({ ...current, [name]: input.checked }).catch((error) =>
            reportError(error, { boundary: "editor.settings", level: "warn" })
          );
        });
      }
    }

    return { get, load, open, bindEvents };
  }

  NT.settingsUi = { create };
})(globalThis);
