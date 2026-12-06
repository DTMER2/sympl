/*
 * How a "described key" ('"a: b":', made by ui/editor-input.js when the writer
 * gives a "key: description" line children) is drawn. The tokenizer reads the
 * whole quoted text as one bold key; here, with decorations only, the parts
 * are drawn as the writer thinks of them.
 * On a line that is not being edited:
 * - head (before the ": "): bold key, as the tokenizer already draws it
 * - ": " and the description: like the ":" and the value of "key: value"
 * - the two quotes: not drawn (no width), so the head lines up with the keys
 *   next to it at any level, list items too
 * A line with a cursor or touched by a selection is drawn exactly as without
 * this module, so the caret, clicks, selections and the IME work as they
 * always did there.
 * A click that enters a line with hidden quotes is hit-tested against what is
 * drawn, where a quote has no width; it may land on the wrong side of one.
 * Then the cursor is moved into the quotes (fixClick), so typing at the start
 * of the head or the end of the description stays inside the key; the same
 * for the end a shift-click sets. While the mouse button is held, such a
 * line keeps its hidden quotes (the text stays put under a drag) and is
 * drawn as edited once the button is let go. The line has moved by the second
 * click of a double click, so Monaco may not count it as one: a double or
 * triple click right after such a click selects the word or the line at the
 * first click, as Monaco does on a line that stays put (fixMultiClick).
 * Display only: the text, its tokens (which some typing rules read) and the
 * YAML stay as they are. The parts come from lib/yaml-colon.js describedKey.
 * Classic script, after lib/yaml-colon.js. Exposes NT.describedKey.install.
 */
(function (root) {
  "use strict";

  function report(error) {
    root.NT?.reportError?.(error, { boundary: "editor.described-key", level: "debug" });
  }

  function inline(monaco, lineNumber, [start, end], className) {
    return {
      range: new monaco.Range(lineNumber, start + 1, lineNumber, end + 1),
      options: {
        inlineClassName: className,
        // the classes change the width of the text (weight, hidden quotes),
        // so Monaco must measure these lines from the DOM
        inlineClassNameAffectsLetterSpacing: true,
        stickiness: monaco.editor.TrackedRangeStickiness.NeverGrowsWhenTypingAtEdges,
      },
    };
  }

  /** The decorations for a described key on a line not being edited. */
  function keyDecorations(monaco, { lineNumber, parts }) {
    return [
      inline(monaco, lineNumber, parts.open, "nt-dk-hidden"),
      inline(monaco, lineNumber, parts.sep, "nt-dk-sep"),
      inline(monaco, lineNumber, parts.desc, "nt-dk-desc"),
      inline(monaco, lineNumber, parts.close, "nt-dk-hidden"),
    ];
  }

  /** The described keys of a model: [{ lineNumber, parts }]. */
  function findKeys(model) {
    const keys = [];
    const count = model.getLineCount();
    for (let lineNumber = 1; lineNumber <= count; lineNumber++) {
      const text = model.getLineContent(lineNumber);
      if (!text.includes('"')) continue;
      const parts = root.NT.yamlColon.describedKey(text);
      if (parts) keys.push({ lineNumber, parts });
    }
    return keys;
  }

  const key = (range, className) => `${range}${className}`;

  /** Call once after monaco.editor.create. */
  function install(editor, monaco) {
    // Per model (one per note tab): the keys found at a version, and the
    // decorations set: { version, keys, ids, classes }
    const states = new WeakMap();

    // Lines with a cursor or inside / at either end of a selection
    const editingLines = () =>
      (editor.getSelections() ?? []).map((s) => [s.startLineNumber, s.endLineNumber]);
    const isEditing = (lineNumber) =>
      editingLines().some(([from, to]) => lineNumber >= from && lineNumber <= to);

    // While a mouse button is held, the lines whose quotes were hidden when it
    // went down stay hidden, so the text does not move under a drag
    let held = null; // Set of line numbers, or null

    const apply = () => {
      try {
        const model = editor.getModel();
        if (!model) return;
        const state = states.get(model) ?? { version: -1, keys: [], ids: [], classes: [] };
        states.set(model, state);
        const version = model.getVersionId();
        if (state.version !== version) {
          state.keys = findKeys(model);
          state.version = version;
        }
        const editing = editingLines();
        const found = state.keys
          .filter(
            (k) =>
              held?.has(k.lineNumber) ||
              !editing.some(([from, to]) => k.lineNumber >= from && k.lineNumber <= to)
          )
          .flatMap((k) => keyDecorations(monaco, k));
        // Monaco moves decorations along with edits, and most cursor moves
        // do not enter or leave a described key: then there is nothing to set
        const now = state.ids.map((id, i) => key(model.getDecorationRange(id), state.classes[i]));
        const next = found.map(({ range, options }) => key(range, options.inlineClassName));
        if (now.join() === next.join()) return;
        state.ids = model.deltaDecorations(state.ids, found);
        state.classes = found.map(({ options }) => options.inlineClassName);
      } catch (error) {
        report(error);
      }
    };

    // Setting decorations can move the cursor state and so call update again
    // from inside deltaDecorations, which Monaco refuses: run it after instead
    let running = false;
    let again = false;
    const update = () => {
      if (running) {
        again = true;
        return;
      }
      running = true;
      try {
        do {
          again = false;
          apply();
        } while (again);
      } finally {
        running = false;
      }
    };

    const press = () => {
      if (held) return;
      const model = editor.getModel();
      const state = model && states.get(model);
      held = new Set(
        (state?.keys ?? []).filter((k) => !isEditing(k.lineNumber)).map((k) => k.lineNumber)
      );
    };
    const release = () => {
      if (!held) return;
      held = null;
      update();
    };

    // A click on a line whose quotes are hidden, noted on the way down
    // (capture, so before Monaco moves the cursor): { kind, lineNumber, ... }.
    // Monaco acts on mousedown; pointerdown comes first and is noted the same.
    let click = null;
    // The last plain click on such a line, for a double or triple click
    // after it: { lineNumber, column, time }
    let lastClick = null;
    const MULTI_CLICK_MS = 1000;

    // After Monaco has handled the second or third press (its own listener
    // runs after this capture one): the word or the line at the first click
    const fixMultiClick = (count, lineNumber) => {
      const last = lastClick;
      if (!last || last.lineNumber !== lineNumber || Date.now() - last.time > MULTI_CLICK_MS) return;
      if (count > 2) lastClick = null;
      setTimeout(() => {
        try {
          const model = editor.getModel();
          if (!model) return;
          let want = null;
          if (count === 2) {
            const word = model.getWordAtPosition({ lineNumber, column: last.column });
            if (word) want = new monaco.Selection(lineNumber, word.startColumn, lineNumber, word.endColumn);
          } else if (lineNumber < model.getLineCount()) {
            want = new monaco.Selection(lineNumber, 1, lineNumber + 1, 1);
          } else {
            want = new monaco.Selection(lineNumber, 1, lineNumber, model.getLineMaxColumn(lineNumber));
          }
          const now = editor.getSelections() ?? [];
          if (!want || (now.length === 1 && now[0].equalsSelection(want))) return;
          editor.setSelection(want, "mouse");
        } catch (error) {
          report(error);
        }
      }, 0);
    };

    const noteClick = (event) => {
      if (event.button !== 0) return;
      click = null;
      try {
        press();
        if (event.altKey || event.metaKey || event.ctrlKey) return;
        const model = editor.getModel();
        const target = editor.getTargetAtClientPoint(event.clientX, event.clientY);
        const lineNumber = target?.position?.lineNumber;
        if (!model || !lineNumber) return;
        if (event.detail > 1) {
          if (event.type === "mousedown" && !event.shiftKey && event.detail <= 3)
            fixMultiClick(event.detail, lineNumber);
          return;
        }
        const state = states.get(model);
        if (!state || state.version !== model.getVersionId()) return;
        const found = state.keys.find((k) => k.lineNumber === lineNumber);
        if (!found || !held?.has(lineNumber)) return;
        const head = editor.getScrolledVisiblePosition({ lineNumber, column: found.parts.open[1] + 1 });
        const box = editor.getDomNode()?.getBoundingClientRect();
        if (!head || !box) return;
        click = {
          kind: event.shiftKey ? "shift" : "plain",
          lineNumber,
          parts: found.parts,
          clickX: event.clientX - box.left,
          headX: head.left,
        };
      } catch (error) {
        report(error);
      }
    };
    // The element the editor was created in: the editor's own node only
    // exists once a model is set
    const host = editor.getContainerDomNode();
    for (const type of ["pointerdown", "mousedown"]) host?.addEventListener(type, noteClick, true);
    // Let go: after Monaco has seen the mouseup. Also when the pointer is
    // cancelled, leaves the page or the window loses focus, so a line never
    // stays hidden under the cursor.
    const win = host?.ownerDocument?.defaultView ?? root;
    const releaseSoon = () => setTimeout(release, 0);
    for (const type of ["pointerup", "mouseup"]) win.addEventListener(type, releaseSoon, true);
    win.addEventListener("pointercancel", release, true);
    // the window's own blur (an element's blur does not reach here)
    win.addEventListener("blur", (event) => event.target === win && release());
    win.document?.documentElement?.addEventListener("mouseleave", release);
    // keys while held (rare): show the line being edited right away
    host?.addEventListener("keydown", release, true);

    const fixClick = (event) => {
      const noted = click;
      click = null;
      if (!noted || event.source !== "mouse") return;
      const selections = editor.getSelections() ?? [];
      const selection = selections[0];
      if (selections.length !== 1 || selection.positionLineNumber !== noted.lineNumber) return;
      const { lineNumber } = noted;
      const yamlColon = root.NT.yamlColon;

      const column = yamlColon.describedKeyClick(
        noted.parts,
        selection.positionColumn,
        noted.clickX,
        noted.headX
      );
      if (noted.kind === "shift") {
        // only the end the click sets; the anchor stays
        if (column === null) return;
        editor.setSelection(
          new monaco.Selection(
            selection.selectionStartLineNumber,
            selection.selectionStartColumn,
            lineNumber,
            column
          ),
          "mouse"
        );
        return;
      }
      if (!selection.isEmpty()) return;
      if (column !== null) editor.setPosition({ lineNumber, column }, "mouse");
      lastClick = { lineNumber, column: column ?? selection.positionColumn, time: Date.now() };
    };

    // All of these come before Monaco draws the change, so a line never shows
    // the wrong state
    editor.onDidChangeModel(update);
    editor.onDidChangeModelContent(update);
    editor.onDidChangeCursorSelection((event) => {
      try {
        fixClick(event);
      } catch (error) {
        report(error);
      }
      update();
    });
    update();
  }

  const NT = (root.NT = root.NT || {});
  NT.describedKey = { install };
})(globalThis);
