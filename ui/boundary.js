/*
 * Render boundary: run one region's render function; if it throws, report the
 * error and replace only that region with a fallback. Other regions keep working.
 * Classic script. Needs NT.toAppError / NT.reportError (lib/errors.js) and
 * NT.ui.renderFallback / NT.ui.describeError (ui/feedback.js), looked up at call time.
 */
(function (root) {
  "use strict";

  /**
   * @param {string} name       boundary name, e.g. "rail", "tabs", "workspace"
   * @param {Element} container region to replace on failure
   * @param {() => void} renderFn
   * @param {{ onRetry?: () => void }} [options]
   * @returns {boolean} true when renderFn finished without throwing
   */
  function boundary(name, container, renderFn, { onRetry } = {}) {
    const NT = root.NT;
    try {
      renderFn();
      return true;
    } catch (error) {
      const appError = NT.toAppError(error, "RENDER", name);
      NT.reportError(appError, { boundary: name });
      const copy = NT.ui.describeError(appError);
      const actions =
        typeof onRetry === "function" ? [{ label: NT.ui.ACTION_LABELS.retry, onSelect: onRetry, primary: true }] : [];
      try {
        NT.ui.renderFallback(container, { kind: "error", title: copy.title, body: copy.body, actions });
      } catch (fallbackError) {
        NT.reportError(NT.toAppError(fallbackError, "RENDER", `${name}.fallback`), { boundary: `${name}.fallback` });
      }
      return false;
    }
  }

  /**
   * Like boundary(), but for regions that hold static DOM which must never be
   * detached (e.g. the Monaco host). The fallback goes into `slot`, an empty
   * element kept for it; the slot is cleared and hidden before each render and
   * shown only when the render throws.
   * @param {string} name
   * @param {Element} slot  empty element reserved for the fallback
   * @param {() => void} renderFn
   * @param {{ onRetry?: () => void }} [options]
   * @returns {boolean}
   */
  function slotBoundary(name, slot, renderFn, options = {}) {
    slot.replaceChildren();
    slot.hidden = true;
    const ok = boundary(name, slot, renderFn, options);
    slot.hidden = ok;
    return ok;
  }

  const api = { boundary, slotBoundary };
  const NT = (root.NT = root.NT || {});
  NT.ui = Object.assign(NT.ui || {}, api);
  if (typeof module === "object" && module.exports) module.exports = api;
})(globalThis);
