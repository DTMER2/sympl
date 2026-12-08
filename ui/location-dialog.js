/*
 * Dialog for choosing where notes are saved (iCloud Drive and so on).
 * Depends on: NT.locationForm (lib/location-form.js), NT.toAppError (lib/errors.js)
 * Exposes: NT.locationDialog.create(deps) → { requestLocationSettings }
 *
 * deps (editor.js holds the folder sync state; this file reaches it through functions):
 *   vaultClient            communication with the host (null when there is none)
 *   isReadOnly()           whether another screen is editing
 *   isVaultUsable()        whether saving to a folder, or a host can be reached
 *   holdVaultWatch()       keep a change notice from the old folder from reloading during the switch
 *   releaseVaultWatch()    the switch is over (failures too). Resume the reloads that were stopped
 *   prepareLocationSwitch()  send the current note to the folder. false if it cannot
 *   adoptLocation(info)    load the new location and show it on screen
 *   runInBackground, showSnackbar, showErrorSnackbar
 */
(function (root) {
  "use strict";
  const { t } = root.NT?.i18n ?? require("../lib/i18n.js");

  const LOCATION_SUBMIT_LABEL = t("location.submit");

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
      // For a location error, show the explanation the host returned as it is
      if (
        appError.code === "HOST_UNAVAILABLE" ||
        appError.code === "HOST_TIMEOUT"
      ) {
        deps.showErrorSnackbar(appError);
        return;
      }
      deps.showSnackbar(
        appError.message || t("location.changeFailed"),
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
        t("location.needsHost"),
        "",
        null,
        9000
      );
    }

    async function openLocationDialog() {
      if (!deps.vaultClient) return;
      if (deps.isReadOnly()) {
        deps.showSnackbar(t("location.lockedElsewhere"));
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
          ? t("location.current", { path: info.path })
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
      // Do not reload on a change notice from the old vault during the switch
      deps.holdVaultWatch();
      els.submit.disabled = true;
      try {
        if (!(await deps.prepareLocationSwitch())) {
          setLocationNote(
            t("location.unsentChanges")
          );
          return;
        }

        const result = await deps.vaultClient.setLocation(
          confirming ? { ...payload, confirm: true } : payload
        );

        if (!result.ok) {
          if (!confirming && result.error.hostCode === "CONFLICT") {
            pendingLocationConfirm = locationKey;
            els.submit.textContent = t("location.submitSwitch");
            setLocationNote(
              t("location.switchKeepsOld", { message: result.error.message })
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
            ? t("location.changedIcloud")
            : t("location.changed")
        );
      } catch (error) {
        showLocationError(error);
      } finally {
        els.submit.disabled = false;
        deps.releaseVaultWatch();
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
