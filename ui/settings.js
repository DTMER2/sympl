/*
 * The settings screen and reading/writing settings values. The value shape
 * and defaults are in lib/settings.js.
 * Values live in chrome.storage.local (lib/storage.js), and when one changes
 * every open screen (side panel and tabs) is told, so it reloads them then.
 * Without chrome.storage (opened outside the extension), the localStorage
 * storage event does the same.
 *
 * The "connect with AI" section, when not connected to sympl-host, shows the
 * one-line command to run in a terminal and "check connection". editor.js
 * passes the connection state and how to check it as vault.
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
    // The result of a check. Cleared when reopened or when the connection changes, to show the current state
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
        // Without a readable value, run on the defaults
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
      // While auto-convert is off, the half-width setting cannot be chosen (its value stays)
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

    /* ---------- connect with AI ---------- */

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

    /** When the connection changed (from editor.js updateVaultStatus). */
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
        // If the write fails, select the text so it can be copied by hand
        reportError(error, { boundary: "editor.settings", level: "debug" });
        getSelection()?.selectAllChildren(els.aiCommand);
        return;
      }
      // The snackbar does not show over a dialog, so tell it with the button's icon and label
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
