/*
 * Two fixes to Monaco's handling of wrapped lines. Both reach into Monaco's
 * internals (checked against monaco-editor 0.52.2): each checks the shape it
 * needs and does nothing when it is not there, so a Monaco update can only
 * bring back Monaco's own behavior, not break the editor.
 *
 * 1. Hanging indent. Monaco's wrappingIndent indents every continuation by the
 *    line's indent (plus one level). A "key: value" line should continue under
 *    the value instead (lib/yaml-wrap.js measures where). The line break
 *    computers are wrapped: Monaco still decides where the first row ends; the
 *    rest of the line is broken again by Monaco itself as if it started at the
 *    value's column ("same" indent on a line padded to that column), so the
 *    break rules for Japanese and English stay Monaco's.
 *
 * 2. IME on a wrapped line. On macOS the hidden textarea holds the whole model
 *    line. When composition starts, Monaco shows that textarea over the text
 *    from the line's start to the cursor; if they are on different rows of a
 *    wrapped line it gives up positioning it, and the textarea, showing the
 *    whole line, stays at the start of the cursor's row on top of the text.
 *    The visible textarea is clipped to the cursor's visual row.
 *
 * Classic script, after lib/yaml-wrap.js. Exposes NT.monacoWrap.install.
 */
(function (root) {
  "use strict";

  const SAME_INDENT = 1; // Monaco's WrappingIndent.Same
  const MIN_WRAPPED_COLUMNS = 12; // narrower than this, keep Monaco's indent
  const LINKED_IMAGE_MARKER = /^\s*#\s*yaml-image:\/\/[\w-]+\?\S*&src=/;

  function report(error) {
    root.NT?.reportError?.(error, { boundary: "editor.monaco-wrap", level: "debug" });
  }

  /* ---------- 1. Hanging indent ---------- */

  const patchedFactories = new WeakSet();

  let measureContext = null;

  function textWidth(text, fontInfo, weight = fontInfo.fontWeight) {
    if (!text) return 0;
    measureContext ??= root.document.createElement("canvas").getContext("2d");
    measureContext.font = `${weight} ${fontInfo.fontSize}px ${fontInfo.fontFamily}`;
    return measureContext.measureText(text).width;
  }

  // The editor font is proportional, so the value's start is measured in
  // pixels (keys are bold in ui/monaco-theme.js). Two numbers come out of it:
  // columns, the unit Monaco breaks lines in (half-width character widths),
  // and spaces, what the continuation's indent is drawn with.
  function prefixIndent(line, fontInfo) {
    const prefix = root.NT.yamlWrap.valuePrefix(line);
    if (!prefix) return null;
    const width =
      textWidth(prefix.lead, fontInfo) +
      textWidth(prefix.key, fontInfo, "bold") +
      textWidth(prefix.sep, fontInfo);
    return {
      columns: Math.round(width / fontInfo.typicalHalfwidthCharacterWidth),
      spaces: Math.round(width / fontInfo.spaceWidth),
    };
  }

  function hangingRequests(texts, injected, results, fontInfo, wrappingColumn) {
    const requests = [];
    for (let i = 0; i < results.length; i++) {
      const result = results[i];
      if (!result || injected[i] || result.injectionOffsets) continue;
      if (!Array.isArray(result.breakOffsets) || result.breakOffsets.length < 2) continue;
      const indent = prefixIndent(texts[i], fontInfo);
      if (!indent || wrappingColumn - indent.columns < MIN_WRAPPED_COLUMNS) continue;
      requests.push({ index: i, ...indent });
    }
    return requests;
  }

  function wrapComputer(factory, original, args, inner) {
    const [fontInfo, , wrappingColumn] = args;
    const texts = [];
    const injected = [];
    return {
      addRequest(lineText, injectedText) {
        texts.push(lineText);
        injected.push(injectedText);
        // Monaco reuses the previous result when only the width changed; that
        // result may carry our indent, so always break the line afresh
        inner.addRequest(!injectedText && LINKED_IMAGE_MARKER.test(lineText) ? "" : lineText, injectedText, null);
      },
      finalize() {
        const results = inner.finalize();
        try {
          const requests = hangingRequests(texts, injected, results, fontInfo, wrappingColumn);
          if (requests.length === 0) return results;

          const sameArgs = [...args];
          sameArgs[3] = SAME_INDENT;
          const rest = original.apply(factory, sameArgs);
          for (const { index, columns } of requests) {
            const first = results[index].breakOffsets[0];
            rest.addRequest(" ".repeat(columns) + texts[index].slice(first), null, null);
          }
          const restResults = rest.finalize();

          requests.forEach(({ index, columns, spaces }, k) => {
            const result = results[index];
            const tail = restResults[k];
            const first = result.breakOffsets[0];
            const firstColumn = result.breakOffsetsVisibleColumn[0];
            if (!tail) {
              // The rest fits on one row (Monaco returns null for "no wrap").
              // The last entries are the line's end, whatever the indent.
              results[index] = new result.constructor(
                null,
                null,
                [first, result.breakOffsets.at(-1)],
                [firstColumn, result.breakOffsetsVisibleColumn.at(-1)],
                spaces
              );
              return;
            }
            if (tail.wrappedTextIndentLength !== columns) return;
            results[index] = new result.constructor(
              null,
              null,
              [first, ...tail.breakOffsets.map((offset) => offset - columns + first)],
              [
                firstColumn,
                ...tail.breakOffsetsVisibleColumn.map((column) => column - columns + firstColumn),
              ],
              spaces
            );
          });
        } catch (error) {
          report(error);
        }
        return results;
      },
    };
  }

  function patchFactory(factory) {
    const proto = factory && Object.getPrototypeOf(factory);
    if (!proto || patchedFactories.has(proto)) return false;
    const original = proto.createLineBreaksComputer;
    if (typeof original !== "function") return false;
    patchedFactories.add(proto);
    proto.createLineBreaksComputer = function (...args) {
      const inner = original.apply(this, args);
      const wrappingColumn = args[2];
      if (!(wrappingColumn > 0) || !root.NT?.yamlWrap) return inner;
      return wrapComputer(this, original, args, inner);
    };
    return true;
  }

  function installHangingIndent(editor) {
    const lines = editor._modelData?.viewModel?._lines;
    if (!lines) return false;
    const changed = [
      patchFactory(lines._monospaceLineBreaksComputerFactory),
      patchFactory(lines._domLineBreaksComputerFactory),
    ].some(Boolean);
    return changed;
  }

  /* ---------- 2. IME on a wrapped line ---------- */

  function patchVisibleTextArea(handler, editor, monaco) {
    const visible = handler?._visibleTextArea;
    const proto = visible && Object.getPrototypeOf(visible);
    if (!proto || proto.__ntWrapPatched || typeof proto.prepareRender !== "function") return false;
    const original = proto.prepareRender;
    proto.prepareRender = function (visibleRangeProvider) {
      original.call(this, visibleRangeProvider);
      // Called on every render: shift from Monaco's own width each time
      this.__ntHiddenWidth ??= this.widthOfHiddenLineTextBefore;
      this.widthOfHiddenLineTextBefore = this.__ntHiddenWidth;
      try {
        const start = this.startPosition;
        const end = this.endPosition;
        if (!start || !end || start.lineNumber === end.lineNumber) return;
        const viewModel = this._context.viewModel;
        const row = viewModel.getPrimaryCursorState?.()?.viewState?.position?.lineNumber
          ?? end.lineNumber;
        if (row < start.lineNumber || row > end.lineNumber) return;
        const rowStart = row === start.lineNumber
          ? start
          : new start.constructor(row, viewModel.getLineMinColumn(row));
        const rowEnd = row === end.lineNumber
          ? end
          : new end.constructor(row, viewModel.getLineMaxColumn(row));
        const visibleStart = visibleRangeProvider.visibleRangeForPosition(rowStart);
        const visibleEnd = visibleRangeProvider.visibleRangeForPosition(rowEnd);
        if (!visibleStart || !visibleEnd) return;
        const modelStart = viewModel.coordinatesConverter.convertViewPositionToModelPosition(start);
        const modelRowStart = viewModel.coordinatesConverter.convertViewPositionToModelPosition(rowStart);
        const skipped = viewModel.model.getValueInRange({
          startLineNumber: modelStart.lineNumber,
          startColumn: modelStart.column,
          endLineNumber: modelRowStart.lineNumber,
          endColumn: modelRowStart.column,
        });
        const fontInfo = editor.getOption(monaco.editor.EditorOption.fontInfo);
        this.widthOfHiddenLineTextBefore = this.__ntHiddenWidth + textWidth(skipped, fontInfo);
        this.startPosition = rowStart;
        this.endPosition = rowEnd;
        this.visibleTextareaStart = visibleStart;
        this.visibleTextareaEnd = visibleEnd;
      } catch (error) {
        report(error);
      }
    };
    proto.__ntWrapPatched = true;
    return true;
  }

  function installImeFix(editor, monaco) {
    editor.onDidCompositionStart(() => {
      try {
        const handler = editor._modelData?.view?._textAreaHandler;
        // The first composition: patch, then lay this one out again
        if (patchVisibleTextArea(handler, editor, monaco)) {
          handler._visibleTextArea.prepareRender(handler._visibleRangeProvider);
          handler._render();
        }
      } catch (error) {
        report(error);
      }
    });
  }

  /**
   * Call once after monaco.editor.create. Line breaks are computed when a model
   * is set, so the first model after patching is laid out again.
   */
  function install(editor, monaco) {
    installImeFix(editor, monaco);
    let done = false;
    const relayout = () => {
      if (done) return;
      try {
        if (!editor.getModel() || !installHangingIndent(editor)) return;
        done = true;
        const indent = editor.getRawOptions().wrappingIndent;
        editor.updateOptions({ wrappingIndent: indent === "same" ? "none" : "same" });
        editor.updateOptions({ wrappingIndent: indent });
      } catch (error) {
        done = true;
        report(error);
      }
    };
    editor.onDidChangeModel(relayout);
    relayout();
  }

  const NT = (root.NT = root.NT || {});
  NT.monacoWrap = { install };
})(globalThis);
