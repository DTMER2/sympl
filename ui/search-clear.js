/*
 * The small circled × inside a search field that empties it. It shows only
 * while the field has text. Pressing it empties the field, tells the page as
 * if the writer had deleted the text (an "input" event, so the list or the
 * results update), and leaves the text cursor in the field.
 * Esc in the field does the same where the page already handles it; code
 * that sets the field's value itself calls refresh().
 * Classic script. Exposes NT.searchClear.{attach}.
 */
(function (root) {
  "use strict";

  function attach(input, button) {
    function refresh() {
      button.hidden = input.value === "";
    }

    // Keep focus in the field when pressed (the tab search closes its results on blur)
    button.addEventListener("pointerdown", (event) => event.preventDefault());
    button.addEventListener("click", () => {
      input.value = "";
      input.dispatchEvent(new Event("input", { bubbles: true }));
      input.focus();
    });
    input.addEventListener("input", refresh);
    refresh();
    return { refresh };
  }

  const api = { attach };
  const NT = (root.NT = root.NT || {});
  NT.searchClear = api;
  if (typeof module === "object" && module.exports) module.exports = api;
})(globalThis);
