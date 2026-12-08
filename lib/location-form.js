/*
 * DOM-free decisions for the save-location dialog.
 * - buildPayload: from the chosen kind and input, returns what to send to the host and any input error
 * - hintText: from the kind and environment, returns the explanation shown in the dialog
 * No dependencies. Exposed as NT.locationForm (Node tests read it from module.exports).
 */
(function (root) {
  "use strict";
  const { t } = root.NT?.i18n ?? require("./i18n.js");

  const PATH_REQUIRED = t("location.pathRequired");
  const NAME_REQUIRED = t("location.nameRequired");

  // Returns { payload } or { payload, message, field } (field is the input to redo)
  function buildPayload(base, name, path) {
    if (base === "custom") {
      const payload = { base, path: path || "" };
      if (!payload.path) return { payload, message: PATH_REQUIRED, field: "path" };
      return { payload };
    }
    const payload = { base, rootName: name || "" };
    if (!payload.rootName) return { payload, message: NAME_REQUIRED, field: "name" };
    return { payload };
  }

  function hintText(base, icloudAvailable, envOverride) {
    const hints = [];
    if (base === "icloud") {
      hints.push(t("location.hintIcloud"));
    } else if (base === "documents") {
      hints.push(t("location.hintDocuments"));
    } else if (base === "custom") {
      hints.push(t("location.hintCustom"));
    }
    if (!icloudAvailable) {
      hints.push(t("location.noIcloud"));
    }
    if (envOverride) {
      hints.push(t("location.fixedByEnv"));
    }
    return hints.join(" ");
  }

  const api = { buildPayload, hintText };
  const NT = (root.NT = root.NT || {});
  NT.locationForm = api;
  if (typeof module === "object" && module.exports) module.exports = api;
})(globalThis);
