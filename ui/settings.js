/*
 * 設定の画面と、設定の値の読み書き。値の形と既定は lib/settings.js。
 * 値は chrome.storage.local（lib/storage.js）に置き、変わったら開いている
 * 全部の画面（サイドパネルとタブ）に知らせが来るので、それで読み直す。
 * chrome.storage がないとき（拡張の外で開いたとき）は localStorage の
 * storage イベントで同じことをする。
 *
 * 「AI と連携する」の欄は、sympl-host につながっていなければ、ターミナルで打つ 1 行と
 * 「接続を確かめる」を出す。つながりの状態と確かめ方は editor.js が vault で渡す。
 *
 * Classic script, after lib/storage.js, lib/settings.js and lib/host-setup.js.
 * NT.settingsUi.create({ reportError, vault }) returns { get, load, open, bindEvents, refreshConnection }.
 *   vault.status(): { mode: "local" | "vault" | "error", root }
 *   vault.check(): Promise<{ ok: true, root, reload } | { ok: false, error }>
 */
(function (root) {
  "use strict";
  const { t } = root.NT?.i18n ?? require("../lib/i18n.js");

  const NT = (root.NT = root.NT || {});
  const model = NT.settingsModel;

  function create({ reportError, vault }) {
    const $ = (id) => document.getElementById(id);
    const els = {
      dialog: $("settings-dialog"),
      autoConvert: $("setting-auto-convert"),
      halfWidthColon: $("setting-half-width-colon"),
      halfWidthRow: $("setting-half-width-row"),
      enterColon: $("setting-enter-colon"),
      ai: $("settings-ai"),
      aiStatus: $("settings-ai-status"),
      aiCommand: $("settings-ai-command"),
      aiCopy: $("settings-ai-copy"),
      aiCheck: $("settings-ai-check"),
    };
    const hostSetup = NT.hostSetup;
    const extensionId = root.chrome?.runtime?.id || "";
    // 確かめた結果。開き直すか、つながりが変わったら消して、今の状態を出す
    let checkResult = null;
    let copiedTimer = null;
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
      for (const radio of els.enterColon.querySelectorAll("input[type=radio]")) {
        radio.checked = radio.value === current.enterColon;
        radio.disabled = !current.autoConvert;
      }
      els.enterColon.dataset.disabled = String(!current.autoConvert);
    }

    function open() {
      render();
      checkResult = null;
      renderConnection();
      els.dialog.showModal();
    }

    /* ---------- AI と連携する ---------- */

    function connectionView() {
      if (checkResult) return checkResult;
      const { mode, root: folder } = vault?.status?.() || { mode: "local", root: "" };
      if (mode === "vault") {
        return { state: "vault", text: t("settings.aiConnected", { folder }) };
      }
      if (mode === "error") {
        return {
          state: "error",
          text: t("settings.aiDisconnected", { folder }),
        };
      }
      return { state: "local", text: t("settings.aiLocal") };
    }

    function renderConnection() {
      const view = connectionView();
      els.ai.dataset.state = view.state;
      els.aiStatus.textContent = view.text;
      els.aiCommand.textContent = hostSetup.setupCommand(extensionId);
    }

    /** つながりが変わったとき（editor.js の updateVaultStatus から）。 */
    function refreshConnection() {
      if (checkResult?.state === "checking" || checkResult?.state === "connected") return;
      checkResult = null;
      if (els.dialog.open) renderConnection();
    }

    async function checkConnection() {
      if (!vault?.check) return;
      els.aiCheck.disabled = true;
      checkResult = { state: "checking", text: t("settings.aiChecking") };
      renderConnection();
      try {
        const result = await vault.check();
        if (result.ok && result.reload) {
          checkResult = { state: "connected", text: t("settings.aiConnectedReload") };
        } else if (result.ok) {
          checkResult = { state: "vault", text: t("settings.aiConnectedAt", { folder: result.root }) };
        } else {
          checkResult = { state: "failed", text: hostSetup.failureMessage(result.error, extensionId) };
        }
      } catch (error) {
        reportError(error, { boundary: "editor.settings", level: "warn" });
        checkResult = { state: "failed", text: hostSetup.failureMessage(error, extensionId) };
      } finally {
        els.aiCheck.disabled = false;
      }
      renderConnection();
    }

    async function copyCommand() {
      try {
        await navigator.clipboard.writeText(els.aiCommand.textContent);
      } catch (error) {
        // 書き込めなければ、文字を選んだ状態にして自分でコピーしてもらう
        reportError(error, { boundary: "editor.settings", level: "debug" });
        getSelection()?.selectAllChildren(els.aiCommand);
        return;
      }
      // ダイアログの上には snackbar が出ないので、ボタンの絵と名前で知らせる
      const use = els.aiCopy.querySelector("use");
      use?.setAttribute("href", "#i-check");
      els.aiCopy.setAttribute("aria-label", t("common.copied"));
      els.aiCopy.title = t("common.copied");
      clearTimeout(copiedTimer);
      copiedTimer = setTimeout(() => {
        use?.setAttribute("href", "#i-copy");
        els.aiCopy.setAttribute("aria-label", t("settings.aiCopy"));
        els.aiCopy.title = t("common.copy");
      }, 2000);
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
      els.aiCheck.addEventListener("click", () => {
        checkConnection().catch((error) => reportError(error, { boundary: "editor.settings", level: "warn" }));
      });
      els.aiCopy.addEventListener("click", () => {
        copyCommand().catch((error) => reportError(error, { boundary: "editor.settings", level: "warn" }));
      });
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
      els.enterColon.addEventListener("change", (event) => {
        const value = event.target?.value;
        if (!event.target?.checked) return;
        save({ ...current, enterColon: value }).catch((error) =>
          reportError(error, { boundary: "editor.settings", level: "warn" })
        );
      });
    }

    return { get, load, open, bindEvents, refreshConnection };
  }

  NT.settingsUi = { create };
})(globalThis);
