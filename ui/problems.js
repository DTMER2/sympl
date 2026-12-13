/*
 * The ☒ at the bottom right (count of YAML errors) and its list. The count is
 * shown on the button, and pressing it opens the list. Pressing an item moves
 * the editor to that position. Esc closes it and returns focus to the button,
 * ↑↓ cycles through the items, and a press outside the list closes it.
 * It may be created before the editor, so getEditor gives the Monaco editor at
 * that moment (which may be null).
 * Dependencies come through create: els (the problem DOM), t (text), getEditor.
 * Classic script. Exposes NT.problems.{create}.
 */
(function (root) {
  "use strict";

  function create({ els, t, getEditor }) {
    // YAML errors of the current tab: [{ line, column, message }]. null means they cannot be checked (before Monaco loads)
    let problems = null;
    // Take the document from a screen element (a fake document in tests)
    const doc = els.problems.ownerDocument || root.document;

    function set(list) {
      problems = list;
      const count = list ? list.length : 0;
      els.problemsButton.hidden = list === null;
      els.problemsButton.dataset.count = String(count);
      els.problemsCount.textContent = String(count);
      const label = count ? t("problems.count", { count }) : t("problems.noneLabel");
      els.problemsButton.setAttribute("aria-label", label);
      els.problemsButton.title = label;
      if (list === null) close();
      if (!els.problemsPanel.hidden) render();
    }

    function render() {
      const list = problems || [];
      els.problemsEmpty.hidden = list.length > 0;
      els.problemsList.replaceChildren(
        ...list.map((problem) => {
          const item = doc.createElement("li");
          const button = doc.createElement("button");
          button.type = "button";
          button.className = "problems-item";
          const where = doc.createElement("span");
          where.className = "problems-where";
          where.textContent = t("problems.line", { line: problem.line });
          const message = doc.createElement("span");
          message.className = "problems-message";
          message.textContent = problem.message;
          button.append(where, message);
          button.addEventListener("click", () => jumpTo(problem));
          item.append(button);
          return item;
        })
      );
    }

    function open() {
      render();
      els.problemsPanel.hidden = false;
      els.problemsButton.setAttribute("aria-expanded", "true");
      const first = els.problemsList.querySelector("button");
      (first || els.problemsPanel).focus?.();
    }

    function close({ restoreFocus = false } = {}) {
      if (els.problemsPanel.hidden) return;
      els.problemsPanel.hidden = true;
      els.problemsButton.setAttribute("aria-expanded", "false");
      if (restoreFocus) els.problemsButton.focus();
    }

    function jumpTo(problem) {
      close();
      const editor = getEditor();
      if (!editor) return;
      const model = editor.getModel();
      if (!model) return;
      const lineNumber = Math.min(Math.max(problem.line, 1), model.getLineCount());
      const column = Math.min(Math.max(problem.column, 1), model.getLineMaxColumn(lineNumber));
      editor.setPosition({ lineNumber, column });
      editor.revealPositionInCenterIfOutsideViewport({ lineNumber, column });
      editor.focus();
    }

    function bindEvents() {
      els.problemsButton.addEventListener("click", () => {
        if (els.problemsPanel.hidden) open();
        else close();
      });
      els.problems.addEventListener("keydown", (event) => {
        if (event.key === "Escape" && !els.problemsPanel.hidden) {
          event.preventDefault();
          event.stopPropagation();
          close({ restoreFocus: true });
          return;
        }
        if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;
        const items = [...els.problemsList.querySelectorAll("button")];
        if (!items.length || els.problemsPanel.hidden) return;
        event.preventDefault();
        const index = items.indexOf(doc.activeElement);
        const step = event.key === "ArrowDown" ? 1 : -1;
        items[(index + step + items.length) % items.length].focus();
      });
      // A press outside the list closes it
      doc.addEventListener("pointerdown", (event) => {
        if (!els.problems.contains(event.target)) close();
      });
    }

    return { set, close, bindEvents };
  }

  const api = { create };
  const NT = (root.NT = root.NT || {});
  NT.problems = api;
  if (typeof module === "object" && module.exports) module.exports = api;
})(globalThis);
