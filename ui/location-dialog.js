/*
 * 保存先（iCloud Drive など）を選ぶダイアログ。
 * 依存: NT.locationForm（lib/location-form.js）, NT.toAppError（lib/errors.js）
 * 公開: NT.locationDialog.create(deps) → { requestLocationSettings }
 *
 * deps（フォルダ同期の状態は editor.js が持ち、ここは関数越しに触る）:
 *   vaultClient            ホストとの通信（無ければ null）
 *   isReadOnly()           別の画面で編集中か
 *   isVaultUsable()        フォルダに保存しているか、ホストにつなげるか
 *   holdVaultWatch()       切り替え中に旧フォルダの変更通知で読み込み直さないようにする
 *   prepareLocationSwitch()  今のノートをフォルダへ送る。送れなければ false
 *   adoptLocation(info)    新しい保存先を読み込んで画面へ反映する
 *   runInBackground, showSnackbar, showErrorSnackbar
 */
(function (root) {
  "use strict";

  const LOCATION_SUBMIT_LABEL = "この保存先を使う";

  function create(deps) {
    const NT = root.NT;
    const $ = (id) => document.getElementById(id);
    const els = {
      dialog: $("location-dialog"),
      form: $("location-form"),
      nameField: $("location-name-field"),
      name: $("location-name"),
      pathField: $("location-path-field"),
      path: $("location-path"),
      current: $("location-current"),
      note: $("location-note"),
      submit: $("location-submit"),
    };
    let pendingLocationConfirm = null;

    function selectedLocationBase() {
      const checked = els.form?.querySelector(
        'input[name="location-base"]:checked'
      );
      return checked?.value || "documents";
    }

    function setLocationNote(text) {
      if (!els.note) return;
      els.note.textContent = text;
      els.note.hidden = !text;
    }

    function resetLocationConfirm() {
      pendingLocationConfirm = null;
      if (els.submit) {
        els.submit.textContent = LOCATION_SUBMIT_LABEL;
      }
    }

    function showLocationError(error) {
      const appError = NT.toAppError(error, "PROTOCOL", "editor.vault");
      // 保存先の誤りは、ホストが返した説明をそのまま見せる
      if (
        appError.code === "HOST_UNAVAILABLE" ||
        appError.code === "HOST_TIMEOUT"
      ) {
        deps.showErrorSnackbar(appError);
        return;
      }
      deps.showSnackbar(
        appError.message || "保存先を変更できませんでした。",
        "",
        null,
        9000
      );
    }

    function updateLocationFields() {
      const base = selectedLocationBase();
      const custom = base === "custom";
      if (els.nameField) els.nameField.hidden = custom;
      if (els.pathField) els.pathField.hidden = !custom;
      if (els.name) els.name.required = !custom;
      if (els.path) els.path.required = custom;
      resetLocationConfirm();

      setLocationNote(
        NT.locationForm.hintText(
          base,
          els.dialog?.dataset.icloudAvailable !== "false",
          els.dialog?.dataset.envOverride === "true"
        )
      );
    }

    function requestLocationSettings() {
      if (deps.isVaultUsable()) {
        deps.runInBackground(openLocationDialog(), "editor.vault");
        return;
      }
      deps.showSnackbar(
        "このブラウザの中に保存しています。保存先を変えるには sympl-host を入れてください（README の「AI との連携」）。",
        "",
        null,
        9000
      );
    }

    async function openLocationDialog() {
      if (!deps.vaultClient) return;
      if (deps.isReadOnly()) {
        deps.showSnackbar("別の画面で編集中のため、保存先を変更できません。");
        return;
      }

      const result = await deps.vaultClient.getLocation();
      if (!result.ok) {
        showLocationError(result.error);
        return;
      }

      const info = result.value || {};
      const base =
        info.base === "icloud" || info.base === "documents"
          ? info.base
          : "custom";
      if (els.dialog) {
        els.dialog.dataset.icloudAvailable = String(
          Boolean(info.iCloudAvailable)
        );
        els.dialog.dataset.envOverride = String(
          Boolean(info.envOverride)
        );
      }
      for (const input of els.form?.querySelectorAll(
        'input[name="location-base"]'
      ) || []) {
        input.checked = input.value === base;
        const disabled = input.value === "icloud" && !info.iCloudAvailable;
        input.disabled = disabled;
        const option = input.closest("label");
        if (option) option.dataset.disabled = String(disabled);
      }
      if (els.name) {
        els.name.value = info.rootName || "Sympl";
      }
      if (els.path) {
        els.path.value = info.path || "";
      }
      if (els.current) {
        els.current.textContent = info.path
          ? `現在の保存先: ${info.path}`
          : "";
      }
      if (els.submit) {
        els.submit.disabled = Boolean(info.envOverride);
      }

      resetLocationConfirm();
      updateLocationFields();
      els.dialog?.showModal();
    }

    async function applyLocation(event) {
      event.preventDefault();
      if (!deps.vaultClient || els.submit?.disabled) return;

      const base = selectedLocationBase();
      const built = NT.locationForm.buildPayload(
        base,
        els.name?.value.trim() || "",
        els.path?.value.trim() || ""
      );
      const payload = built.payload;
      if (built.message) {
        setLocationNote(built.message);
        (built.field === "path" ? els.path : els.name)?.focus();
        return;
      }

      const locationKey = JSON.stringify(payload);
      const confirming = pendingLocationConfirm === locationKey;
      // 切り替え中に旧 Vault の変更通知で読み込み直さない
      deps.holdVaultWatch();
      els.submit.disabled = true;
      try {
        if (!(await deps.prepareLocationSwitch())) {
          setLocationNote(
            "今のフォルダに送れていない変更があるため、保存先を変更できません。つながってからもう一度お試しください。"
          );
          return;
        }

        const result = await deps.vaultClient.setLocation(
          confirming ? { ...payload, confirm: true } : payload
        );

        if (!result.ok) {
          if (!confirming && result.error.hostCode === "CONFLICT") {
            pendingLocationConfirm = locationKey;
            els.submit.textContent = "この保存先に切り替える";
            setLocationNote(
              `${result.error.message} 切り替えると、いまのノートは元の保存先に残ります。`
            );
            return;
          }
          throw result.error;
        }

        await deps.adoptLocation(result.value);
        els.dialog?.close();
        resetLocationConfirm();
        deps.showSnackbar(
          base === "icloud"
            ? "保存先を iCloud Drive に変更しました。iCloud と同期されます。"
            : "保存先を変更しました。"
        );
      } catch (error) {
        showLocationError(error);
      } finally {
        els.submit.disabled = false;
      }
    }

    els.form?.addEventListener("change", updateLocationFields);
    els.form?.addEventListener("input", updateLocationFields);
    els.form?.addEventListener("submit", (event) => {
      deps.runInBackground(applyLocation(event), "editor.vault");
    });
    els.dialog?.addEventListener("close", resetLocationConfirm);

    return { requestLocationSettings };
  }

  const NT = (root.NT = root.NT || {});
  NT.locationDialog = { create };
})(globalThis);
