/*
 * エディタの入力補助（YAML の配列・区切り線・全角コロン・引用符つきキー）。
 * 何を直すかの判断は lib/yaml-list.js と lib/yaml-colon.js が持ち、ここは
 * Monaco のキー割り当てとイベントにつなぐだけ。
 *
 * 設定の「入力の自動変換」（getSettings().autoConvert）がオフなら、「：」「ー」の
 * 変換、引用符付きキーへの変換と戻し、変換中の文字の確定をすべてしない。
 * 「半角の『:』も変換する」（halfWidthColon）がオンなら、半角の「:」も直す。
 * 日本語のキーを確定した直後の Enter で「: 」を足すか（enterColon）の判断は
 * lib/yaml-key-enter.js。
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

    // ⌘S は handleGlobalKeydown、行の移動・複製（⌥↑↓ / ⌥⇧↑↓）は Monaco の標準の
    // キー割り当てが受け持つ。ここでは YAML の配列の入力補助だけを足す
    function installYamlListKeys() {
      const { KeyCode } = monaco;

      // 空の配列項目（"- " だけの行）で Backspace / Enter を押すと、配列を抜けて
      // 1 段上へ戻る。インデントだけの空行で Enter を押したときも、改行せずに
      // その行のまま 1 段浅くする。行き先は lib/yaml-list.js が決める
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

      // ⌘J / Ctrl+J: 区切り線（---）を入れる。空行（空白だけの行も）はその行を
      // --- に置き換え、それ以外の行はその下に --- を入れて、次の行へ進む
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

    // キーのあとに打った全角の「：」を、YAML の区切りの「: 」に直す
    // （どの「：」を直すかは lib/yaml-colon.js）
    function installYamlColonAssist() {
      let composing = false;
      let converting = false;
      // 直前の自動変換の跡。直後に打った空白 1 つを吸収するのに使う
      let lastConversion = null;
      // その場で確定させた文字と、その変換の跡。同時に押したキー（「ー」と「＾」）が
      // あると、日本語入力が確定済みの文字をもう一度変換中の文字として入れ直す
      // ことがある（「- ー＾」）。その重なりを 1 文字消すのに使う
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
          // 打った文字とは別の取り消し単位にして、⌘Z 1 回で打った文字に戻せるようにする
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
          // 変換が空白を足したときだけ、続けて打つ空白を吸収する
          lastConversion = edit.text.endsWith(" ")
            ? { model, lineNumber, column: caret, versionId: model.getVersionId() }
            : null;
        } finally {
          converting = false;
        }
      };

      // 「- 」「: 」と空白まで打つ癖があると、変換で入った空白と二重になる
      // （日本語入力のままだと全角空白が入り、YAML として読めない）。変換の直後に
      // 打った空白 1 つだけは入れない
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

      // 変換中にモデルを書き換えると IME の確定と二重に入力されるため、
      // 確定してから直す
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

      // 変換の直後に、確定済みの文字が入れ直されていたら（「- ー＾」）、重なった
      // 1 文字を消す（「- ＾」）。押した「＾」は残す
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

      // 日本語入力では「：」「ー」が変換中のまま残り、確定するまで直せない。変換中の
      // 文字がそれ 1 文字だけで、確定すれば直る位置なら、その場で確定させる。
      // ブラウザには確定させる命令がないので、入力欄のフォーカスを一瞬外す（Chrome は
      // フォーカスが外れると変換中の文字を確定する）。かなを変換せずに打った
      // 「ていぎ：」は、ひらがなのまま確定してしまうので触らない
      // Monaco が入力欄でイベントを止めることがあるので、外側で先に（capture で）受ける。
      // getDomNode() はモデルが入る前は null なので、常にある外枠に付ける
      editor.getContainerDomNode().addEventListener(
        "compositionupdate",
        (event) => {
          if (isReadOnly() || !converts()) return;
          const textarea = event.target;
          const data = event.data ?? "";
          const recentEcho = echo && !echo.seen && performance.now() - echo.at < ECHO_WINDOW_MS;
          if (recentEcho && data.length > 1 && data.startsWith(echo.char)) {
            // 入れ直された「ー＾」も確定させ、確定したら dropEcho で重なりを消す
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
        // 変換中の文字がもうモデルに入っていれば、カーソルはその直後にある
        const inModel = line[column - 2] === char;
        const typed = inModel ? line : line.slice(0, column - 1) + char + line.slice(column - 1);
        const after = inModel ? column : column + 1;
        if (editFor(typed, after)) return true;
        // 「a: b：」の行末の「：」は文字を変えないが、確定しておかないと、Enter の
        // 1 回目が日本語入力の確定に使われて、キーにまとめる変換が効かない
        return char === "：" && !typed.slice(after - 1).trim() && Boolean(NT.yamlColon.quoteKeyEdit(typed));
      }

      installQuoteKey();
    }

    // 日本語のキーを確定した直後（ENTER_WINDOW_MS 以内）の Enter で、改行の代わりに
    // 「: 」を足す。確定の Enter とそのあとの Enter は別のイベントなので、確定を
    // capture で見ておき（日本語入力のキーは止めない）、次の Enter だけを受ける。
    // 足すのは別の取り消し単位で、⌘Z 1 回で「: 」だけ消える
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
        // 行末で、前が字下げと「- 」だけのときに打ち始めたものだけ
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
          // ほかのコマンドがこの Enter を受けても、次の Enter はふつうの改行に戻す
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

    // 「a: b」に子は付けられない（YAML ではキーの値は文字か子のどちらか）。行末に
    // もう 1 つコロンを打って Enter を押したら、行全体を 1 つのキー「"a: b":」にして、
    // 次の行を子の字下げにする。⌘Z 1 回目でキーの変換だけ、2 回目で改行も戻る。
    // そのキーの末尾の「:」を Backspace で消したら、引用符も外して「a: b」に戻す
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
      // 設定の画面から戻ったとき（自動変換を切り替えたあと）に読み直す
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
