/*
 * Editor input helpers (YAML lists, separators, full-width colons, quoted keys).
 * lib/yaml-list.js and lib/yaml-colon.js decide what to fix; this file only
 * wires that to Monaco key bindings and events.
 *
 * When auto-convert in settings (getSettings().autoConvert) is off, nothing is
 * converted: no "：" or "ー" conversion, no quoting or unquoting of keys, and
 * no committing of composing text. When "convert half-width ':' too"
 * (halfWidthColon) is on, half-width ":" is fixed as well.
 * Whether Enter right after committing a Japanese key adds ": " (enterColon)
 * is decided by lib/yaml-key-enter.js.
 *
 * Classic script, after lib/yaml-list.js, lib/yaml-colon.js, lib/yaml-key-enter.js
 * and lib/settings.js.
 * Exposes NT.editorInput.install(editor, monaco, { isReadOnly, getSettings }).
 */
(function (root) {
  "use strict";

  const NT = (root.NT = root.NT || {});

  function install(editor, monaco, { isReadOnly, getSettings }) {
    const converts = () => getSettings().autoConvert;
    const convertsHalfWidth = () => NT.settingsModel.convertsHalfWidth(getSettings());

    installYamlListKeys();
    installYamlColonAssist();
    installKeyEnter();

    // ⌘S is handled by handleGlobalKeydown, and line move/duplicate
    // (⌥↑↓ / ⌥⇧↑↓) by Monaco's standard key bindings. This adds only the
    // YAML list input helpers.
    function installYamlListKeys() {
      const { KeyCode } = monaco;

      // Backspace / Enter on an empty list item (a line with only "- ") leaves
      // the list and goes one level up. Enter on a blank line with only
      // indentation also stays on the line and outdents it by one level.
      // lib/yaml-list.js decides the result.
      const onEmptyItem = editor.createContextKey("ntEmptyYamlItem", false);
      const onBlankIndent = editor.createContextKey("ntBlankIndentLine", false);
      const updateEmptyItem = () => {
        const model = editor.getModel();
        const selections = editor.getSelections() ?? [];
        const selection = selections[0];
        let item = false;
        let blank = false;
        if (model && selections.length === 1 && selection.isEmpty()) {
          const line = model.getLineContent(selection.positionLineNumber);
          const atEnd = selection.positionColumn === line.length + 1;
          item = atEnd && NT.yamlList.emptyItemAt(line) >= 0;
          blank = atEnd && NT.yamlList.blankIndentAt(line) > 0;
        }
        onEmptyItem.set(item);
        onBlankIndent.set(blank);
      };
      editor.onDidChangeCursorSelection(updateEmptyItem);
      editor.onDidChangeModelContent(updateEmptyItem);
      editor.onDidChangeModel(updateEmptyItem);

      const replaceLine = (outdent) => {
        const model = editor.getModel();
        const position = editor.getPosition();
        if (!model || !position) return;
        const lineNumber = position.lineNumber;
        const next = outdent(model.getLinesContent(), lineNumber - 1);
        if (next === null) return;
        const end = model.getLineMaxColumn(lineNumber);
        editor.pushUndoStop();
        editor.executeEdits(
          "yaml-list",
          [{ range: new monaco.Range(lineNumber, 1, lineNumber, end), text: next }],
          [new monaco.Selection(lineNumber, next.length + 1, lineNumber, next.length + 1)]
        );
        editor.pushUndoStop();
      };
      const when = "editorTextFocus && !suggestWidgetVisible && !editorReadonly";
      for (const key of [KeyCode.Backspace, KeyCode.Enter]) {
        editor.addCommand(
          key,
          () => replaceLine(NT.yamlList.outdentEmptyItem),
          `ntEmptyYamlItem && ${when}`
        );
      }
      editor.addCommand(
        KeyCode.Enter,
        () => replaceLine(NT.yamlList.outdentBlankLine),
        `ntBlankIndentLine && ${when}`
      );

      // ⌘J / Ctrl+J: insert a separator (---). On a blank line (or one with
      // only spaces) replace the line with ---; on any other line insert ---
      // below it and move to the next line.
      editor.addCommand(
        monaco.KeyMod.CtrlCmd | KeyCode.KeyJ,
        insertSeparator,
        "editorTextFocus && !editorReadonly"
      );
    }

    function insertSeparator() {
      const model = editor.getModel();
      const position = editor.getPosition();
      if (!model || !position) return;
      const lineNumber = position.lineNumber;
      const { replace, text } = NT.yamlList.separatorEdit(
        model.getLinesContent(),
        lineNumber - 1
      );
      const end = model.getLineMaxColumn(lineNumber);
      const range = new monaco.Range(lineNumber, replace ? 1 : end, lineNumber, end);
      const next = lineNumber + (replace ? 1 : 2);
      editor.pushUndoStop();
      editor.executeEdits("yaml-separator", [{ range, text }], [
        new monaco.Selection(next, 1, next, 1),
      ]);
      editor.pushUndoStop();
      editor.revealLine(next);
    }

    // Fix a full-width "：" typed after a key into the YAML separator ": "
    // (lib/yaml-colon.js decides which "：" to fix)
    function installYamlColonAssist() {
      let composing = false;
      let converting = false;
      // Trace of the last auto-conversion. Used to absorb one space typed right after it
      let lastConversion = null;
      // The character committed in place and the trace of that conversion. With
      // keys pressed together ("ー" and "＾"), the IME sometimes reinserts an
      // already committed character as composing text ("- ー＾"). Used to delete
      // the duplicate character.
      let forced = null;
      let echo = null;
      const ECHO_WINDOW_MS = 300;
      const TRIGGERS = new Set(["：", "ー", "－"]);
      const SPACES = new Set([" ", "　"]);

      const editFor = (line, column) =>
        converts()
          ? NT.yamlColon.colonEdit(line, column, { halfWidth: convertsHalfWidth() }) ||
            NT.yamlColon.dashEdit(line, column)
          : null;

      const convert = () => {
        if (converting || isReadOnly()) return;
        const model = editor.getModel();
        const selections = editor.getSelections();
        if (!model || selections?.length !== 1) return;
        const [selection] = selections;
        if (!selection.isEmpty()) return;

        const { lineNumber, column } = selection.getPosition();
        const edit = editFor(model.getLineContent(lineNumber), column);
        if (!edit) return;

        const caret = edit.startColumn + edit.text.length;
        converting = true;
        try {
          // Make it a separate undo unit so one ⌘Z restores the typed character
          editor.pushUndoStop();
          editor.executeEdits(
            "yaml-colon",
            [{
              range: new monaco.Range(lineNumber, edit.startColumn, lineNumber, edit.endColumn),
              text: edit.text,
              forceMoveMarkers: true,
            }],
            [new monaco.Selection(lineNumber, caret, lineNumber, caret)]
          );
          editor.pushUndoStop();
          const forcedChar = forced && performance.now() - forced.at < ECHO_WINDOW_MS ? forced.char : null;
          forced = null;
          echo = forcedChar
            ? { model, lineNumber, column: caret, char: forcedChar, at: performance.now(), seen: false }
            : null;
          // Only when the conversion added a space, absorb a space typed next
          lastConversion = edit.text.endsWith(" ")
            ? { model, lineNumber, column: caret, versionId: model.getVersionId() }
            : null;
        } finally {
          converting = false;
        }
      };

      // Typing a space after "- " or ": " out of habit doubles the space the
      // conversion added (with the IME on it is a full-width space, which YAML
      // cannot read). Drop exactly one space typed right after a conversion.
      const absorbSpace = () => {
        const mark = lastConversion;
        lastConversion = null;
        if (!mark || converting || isReadOnly()) return false;
        const model = editor.getModel();
        const position = editor.getPosition();
        if (model !== mark.model || !position) return false;
        if (model.getVersionId() !== mark.versionId + 1) return false;
        const { lineNumber, column } = position;
        if (lineNumber !== mark.lineNumber || column !== mark.column + 1) return false;
        if (!SPACES.has(model.getLineContent(lineNumber)[column - 2])) return false;
        converting = true;
        try {
          editor.executeEdits(
            "yaml-colon",
            [{ range: new monaco.Range(lineNumber, column - 1, lineNumber, column), text: "" }],
            [new monaco.Selection(lineNumber, column - 1, lineNumber, column - 1)]
          );
          editor.pushUndoStop();
        } finally {
          converting = false;
        }
        return true;
      };

      // Rewriting the model during composition doubles the text with the IME
      // commit, so fix it only after the commit
      editor.onDidCompositionStart(() => {
        composing = true;
      });
      editor.onDidType((text) => {
        if (composing) return;
        if (text.length === 1 && SPACES.has(text) && absorbSpace()) return;
        lastConversion = null;
        if ([...text].some((char) => TRIGGERS.has(char) || (char === ":" && convertsHalfWidth()))) {
          convert();
        }
      });
      editor.onDidCompositionEnd(() => {
        composing = false;
        if (dropEcho()) return;
        if (absorbSpace()) return;
        convert();
      });

      // If a committed character was reinserted right after the conversion
      // ("- ー＾"), delete the duplicate character ("- ＾"). Keep the "＾" that
      // was pressed.
      function dropEcho() {
        const mark = echo;
        if (!mark?.seen) return false;
        echo = null;
        const model = editor.getModel();
        if (model !== mark.model || isReadOnly()) return false;
        const { lineNumber, column } = mark;
        if (lineNumber > model.getLineCount()) return false;
        if (model.getLineContent(lineNumber)[column - 1] !== mark.char) return false;
        converting = true;
        try {
          editor.executeEdits("yaml-colon", [
            { range: new monaco.Range(lineNumber, column, lineNumber, column + 1), text: "" },
          ]);
          editor.pushUndoStop();
        } finally {
          converting = false;
        }
        return true;
      }

      // With the IME, "：" and "ー" stay composing and cannot be fixed until
      // committed. When the composing text is exactly that one character and
      // committing it would let the fix apply, commit it in place. Browsers have
      // no commit command, so blur the input for a moment (Chrome commits
      // composing text on blur). Do not touch "ていぎ：" typed without
      // converting kana: it would commit as hiragana.
      // Monaco sometimes stops events in the input, so listen first on the
      // outside (capture). getDomNode() is null before a model is set, so attach
      // to the container that always exists.
      editor.getContainerDomNode().addEventListener(
        "compositionupdate",
        (event) => {
          if (isReadOnly() || !converts()) return;
          const textarea = event.target;
          const data = event.data ?? "";
          const recentEcho = echo && !echo.seen && performance.now() - echo.at < ECHO_WINDOW_MS;
          if (recentEcho && data.length > 1 && data.startsWith(echo.char)) {
            // Also commit the reinserted "ー＾"; after the commit dropEcho removes the duplicate
            echo.seen = true;
          } else {
            if (!TRIGGERS.has(data) || !wouldConvert(data)) return;
            forced = { char: data, at: performance.now() };
          }
          setTimeout(() => {
            if (document.activeElement !== textarea) return;
            textarea.blur();
            editor.focus();
          }, 0);
        },
        true
      );

      function wouldConvert(char) {
        const model = editor.getModel();
        const position = editor.getPosition();
        if (!model || !position) return false;
        const { lineNumber, column } = position;
        const line = model.getLineContent(lineNumber);
        // If the composing character is already in the model, the cursor is right after it
        const inModel = line[column - 2] === char;
        const typed = inModel ? line : line.slice(0, column - 1) + char + line.slice(column - 1);
        const after = inModel ? column : column + 1;
        if (editFor(typed, after)) return true;
        // The trailing "：" of "a: b：" changes no characters, but unless it is
        // committed, the first Enter only commits the IME text and the
        // key-bound conversion does not run
        return char === "：" && !typed.slice(after - 1).trim() && Boolean(NT.yamlColon.quoteKeyEdit(typed));
      }

      installQuoteKey();
    }

    // Enter right after committing a Japanese key (within ENTER_WINDOW_MS)
    // adds ": " instead of a newline. The Enter that commits and the Enter after
    // it are separate events, so watch the commit in capture (without stopping
    // the IME's keys) and take only the next Enter. The text is added as its own
    // undo unit, so one ⌘Z removes just ": ".
    function installKeyEnter() {
      const ENTER_WINDOW_MS = 2000;
      const container = editor.getContainerDomNode();
      const armed = editor.createContextKey("ntKeyEnterColon", false);
      const mode = () => NT.settingsModel.enterColonMode(getSettings());
      let composition = null;
      let pending = null;

      const disarm = () => {
        pending = null;
        armed.set(false);
      };
      const reset = () => {
        composition = null;
        disarm();
      };
      const at = (mark) => {
        const selections = editor.getSelections() ?? [];
        const selection = selections[0];
        return (
          editor.getModel() === mark.model && selections.length === 1 && selection.isEmpty() &&
          selection.positionLineNumber === mark.lineNumber && selection.positionColumn === mark.column
        );
      };

      editor.onDidCompositionStart(() => {
        reset();
        if (mode() === "off" || isReadOnly()) return;
        const model = editor.getModel();
        const position = editor.getPosition();
        if (!model || !position) return;
        const { lineNumber, column } = position;
        const prefix = model.getLineContent(lineNumber);
        const start = { model, lineNumber, column, prefix, confirmed: false, text: "" };
        // Only when typing started at the end of a line whose prefix is indentation plus "- "
        if (column === prefix.length + 1 && at(start)) composition = start;
      });

      container.addEventListener(
        "keydown",
        (event) => {
          const enter = event.key === "Enter" || event.code === "Enter" || event.code === "NumpadEnter";
          const plainEnter =
            enter && !event.repeat && !event.altKey && !event.ctrlKey && !event.metaKey && !event.shiftKey;
          if (composition) composition.confirmed = plainEnter;
          const mark = pending;
          if (!mark) return;
          if (
            !plainEnter || event.isComposing || isReadOnly() || performance.now() > mark.expires ||
            !at(mark) || mark.model.getVersionId() !== mark.version
          ) {
            disarm();
            return;
          }
          // Even if another command takes this Enter, the next Enter goes back to a plain newline
          setTimeout(() => {
            if (pending === mark) disarm();
          }, 0);
        },
        true
      );
      container.addEventListener(
        "compositionend",
        (event) => {
          if (composition) composition.text = event.data ?? "";
        },
        true
      );

      editor.onDidCompositionEnd(() => {
        const finished = composition;
        composition = null;
        if (!finished?.confirmed || isReadOnly()) return;
        const { model, lineNumber, prefix, text } = finished;
        const line = prefix + text;
        const mark = { model, lineNumber, column: line.length + 1 };
        if (!at(mark) || model.getLineContent(lineNumber) !== line) return;
        const separator = NT.yamlKeyEnter.separatorFor({
          mode: mode(),
          lines: model.getLinesContent(),
          lineIndex: lineNumber - 1,
          prefix,
          committed: text,
          yaml: root.jsyaml,
        });
        if (!separator) return;
        pending = {
          ...mark,
          separator,
          version: model.getVersionId(),
          expires: performance.now() + ENTER_WINDOW_MS,
        };
        armed.set(true);
      });

      container.addEventListener("pointerdown", reset, true);
      editor.onDidBlurEditorText(reset);
      editor.onDidChangeModel(reset);
      editor.onDidChangeModelContent(disarm);
      editor.onDidChangeCursorSelection(() => {
        if (pending && !at(pending)) disarm();
      });
      editor.addCommand(
        monaco.KeyCode.Enter,
        () => {
          const mark = pending;
          disarm();
          if (!mark) return;
          const { lineNumber, column, separator } = mark;
          const caret = column + separator.length;
          editor.pushUndoStop();
          editor.executeEdits(
            "yaml-key-enter",
            [{ range: new monaco.Range(lineNumber, column, lineNumber, column), text: separator }],
            [new monaco.Selection(lineNumber, caret, lineNumber, caret)]
          );
          editor.pushUndoStop();
        },
        "ntKeyEnterColon && editorTextFocus && !suggestWidgetVisible && !editorReadonly"
      );
    }

    // "a: b" cannot have children (in YAML a key's value is either text or
    // children). Typing one more colon at the end of the line and pressing
    // Enter turns the whole line into one key, '"a: b":', and indents the next
    // line for children. The first ⌘Z undoes only the key conversion, the
    // second also the newline. Backspace on the key's trailing ":" removes the
    // quotes too and returns to "a: b".
    function installQuoteKey() {
      const onQuoteKey = editor.createContextKey("ntQuoteKeyLine", false);
      const onUnquoteKey = editor.createContextKey("ntUnquoteKeyLine", false);
      const update = () => {
        const model = editor.getModel();
        const selections = editor.getSelections() ?? [];
        const selection = selections[0];
        let quote = false;
        let unquote = false;
        if (model && selections.length === 1 && selection.isEmpty() && converts()) {
          const line = model.getLineContent(selection.positionLineNumber);
          const before = line.slice(0, selection.positionColumn - 1);
          const atEnd = !line.slice(selection.positionColumn - 1).trim();
          quote = atEnd && Boolean(NT.yamlColon.quoteKeyEdit(line));
          unquote = atEnd && before.endsWith(":") && Boolean(NT.yamlColon.unquoteKeyEdit(line));
        }
        onQuoteKey.set(quote);
        onUnquoteKey.set(unquote);
      };
      editor.onDidChangeCursorSelection(update);
      editor.onDidChangeModelContent(update);
      editor.onDidChangeModel(update);
      // Re-read when coming back from the settings screen (after toggling auto-convert)
      editor.onDidFocusEditorText(update);

      editor.addCommand(
        monaco.KeyCode.Enter,
        () => {
          const model = editor.getModel();
          const position = editor.getPosition();
          if (!model || !position) return;
          const { lineNumber } = position;
          const unit = model.getOptions().indentSize;
          const edit = NT.yamlColon.quoteKeyEdit(model.getLineContent(lineNumber), unit);
          if (!edit) return;
          const end = model.getLineMaxColumn(lineNumber);
          const indent = " ".repeat(edit.childIndent);
          const child = new monaco.Selection(lineNumber + 1, indent.length + 1, lineNumber + 1, indent.length + 1);
          editor.pushUndoStop();
          editor.executeEdits(
            "yaml-quote-key",
            [{ range: new monaco.Range(lineNumber, end, lineNumber, end), text: `\n${indent}` }],
            [child]
          );
          editor.pushUndoStop();
          editor.executeEdits(
            "yaml-quote-key",
            [{ range: new monaco.Range(lineNumber, 1, lineNumber, end), text: edit.text }],
            [child]
          );
          editor.pushUndoStop();
          editor.revealLine(lineNumber + 1);
        },
        "ntQuoteKeyLine && editorTextFocus && !suggestWidgetVisible && !editorReadonly"
      );

      editor.addCommand(
        monaco.KeyCode.Backspace,
        () => {
          const model = editor.getModel();
          const position = editor.getPosition();
          if (!model || !position) return;
          const { lineNumber } = position;
          const edit = NT.yamlColon.unquoteKeyEdit(model.getLineContent(lineNumber));
          if (!edit) return;
          const end = model.getLineMaxColumn(lineNumber);
          const caret = edit.text.length + 1;
          editor.pushUndoStop();
          editor.executeEdits(
            "yaml-quote-key",
            [{ range: new monaco.Range(lineNumber, 1, lineNumber, end), text: edit.text }],
            [new monaco.Selection(lineNumber, caret, lineNumber, caret)]
          );
          editor.pushUndoStop();
        },
        "ntUnquoteKeyLine && editorTextFocus && !suggestWidgetVisible && !editorReadonly"
      );
    }
  }

  NT.editorInput = { install };
})(globalThis);
