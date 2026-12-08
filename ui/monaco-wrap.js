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
 *    Keep the textarea on the cursor's visual row for IME positioning and
 *    show the composition text through Monaco's own rendered lines.
 *
 * Classic script, after lib/yaml-wrap.js. Exposes NT.monacoWrap.install.
 */
(function (root) {
  "use strict";

  const SAME_INDENT = 1; // Monaco's WrappingIndent.Same
  const MIN_WRAPPED_COLUMNS = 12; // narrower than this keeps Monaco's own indent

  function report(error) {
    root.NT?.reportError?.(error, { boundary: "editor.monaco-wrap", level: "debug" });
  }

  /* ---------- 1. hanging indent ---------- */

  const patchedFactories = new WeakSet();
  const hangingIndents = new WeakMap();

  let measureContext = null;

  function textWidth(text, fontInfo, weight = fontInfo.fontWeight) {
    if (!text) return 0;
    measureContext ??= root.document.createElement("canvas").getContext("2d");
    measureContext.font = `${weight} ${fontInfo.fontSize}px ${fontInfo.fontFamily}`;
    return measureContext.measureText(text).width;
  }

  // The editor font is not monospace, so measure where the value starts in
  // pixels (keys are bold in ui/monaco-theme.js). Monaco's wrapping needs an
  // integer column count, and position mapping needs the virtual spaces.
  function prefixIndent(line, fontInfo) {
    const prefix = root.NT.yamlWrap.valuePrefix(line);
    if (!prefix) return null;
    const width =
      textWidth(prefix.lead, fontInfo) +
      textWidth(prefix.key, fontInfo, "bold") +
      textWidth(prefix.sep, fontInfo);
    return {
      columns: Math.round(width / fontInfo.typicalHalfwidthCharacterWidth),
      spaces: Math.max(1, Math.round(width / fontInfo.spaceWidth)),
      width,
      prefixLength: prefix.lead.length + prefix.key.length + prefix.sep.length,
    };
  }

  function hangingRequests(texts, injected, results, fontInfo, wrappingColumn) {
    const requests = [];
    for (let i = 0; i < results.length; i++) {
      const result = results[i];
      if (!result || injected[i] || result.injectionOffsets) continue;
      if (!Array.isArray(result.breakOffsets) || result.breakOffsets.length < 2) continue;
      const indent = prefixIndent(texts[i], fontInfo);
      if (!indent || result.breakOffsets[0] < indent.prefixLength ||
          wrappingColumn - indent.columns < MIN_WRAPPED_COLUMNS) continue;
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
        // Monaco reuses the previous result when only the width changed. That
        // result may hold our indent, so wrap again every time
        inner.addRequest(lineText, injectedText, null);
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

          requests.forEach(({ index, columns, spaces, width, prefixLength }, k) => {
            const result = results[index];
            const tail = restResults[k];
            const first = result.breakOffsets[0];
            const firstColumn = result.breakOffsetsVisibleColumn[0];
            if (!tail) {
              // The rest fits on one line (Monaco returns null when nothing wraps).
              // The last value is the end of the line whatever the indent.
              results[index] = new result.constructor(
                null,
                null,
                [first, result.breakOffsets.at(-1)],
                [firstColumn, result.breakOffsetsVisibleColumn.at(-1)],
                spaces
              );
              hangingIndents.set(results[index], { width, spaces, prefixLength });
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
            hangingIndents.set(results[index], { width, spaces, prefixLength });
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
    installIndentRendering(editor._modelData.view?._viewLines, lines);
    return changed;
  }

  const patchedViews = new WeakSet();

  function installIndentRendering(viewLines, lines) {
    if (typeof viewLines?.renderText === "function" && viewLines._visibleLines &&
        !patchedViews.has(viewLines)) {
      patchedViews.add(viewLines);
      const renderText = viewLines.renderText;
      viewLines.renderText = function (viewport) {
        renderText.call(this, viewport);
        try {
          const updated = [];
          const measured = new Set();
          for (let row = viewport.startLineNumber; row <= viewport.endLineNumber; row++) {
            const info = lines.getViewLineInfo(row);
            if (!info.modelLineWrappedLineIdx) continue;
            const projection = lines.modelLineProjections[info.modelLineNumber - 1];
            const indent = hangingIndents.get(projection?.getProjectionData());
            if (!indent) continue;
            const span = this._visibleLines.getVisibleLine(row)?.getDomNode()
              ?.firstElementChild?.firstElementChild;
            if (!span || span.textContent !== "\u00a0".repeat(indent.spaces)) continue;
            const firstRow = row - info.modelLineWrappedLineIdx;
            if (firstRow >= viewport.startLineNumber && !measured.has(indent)) {
              measured.add(indent);
              const firstLine = this._visibleLines.getVisibleLine(firstRow)?.getDomNode();
              const width = renderedPrefixWidth(firstLine?.firstElementChild, indent.prefixLength);
              if (width > 0) indent.width = width;
            }
            const width = `${indent.width}px`;
            if (span.style.width !== width) updated.push({ span, width });
          }
          // Keep Monaco's virtual space count for column mapping; only the width changes.
          for (const { span, width } of updated) {
            span.style.display = "inline-block";
            span.style.width = width;
          }
        } catch (error) {
          report(error);
        }
      };
    }
  }

  function renderedPrefixWidth(line, length) {
    if (!line) return 0;
    let remaining = length;
    for (const span of line.children) {
      const text = span.firstChild;
      if (text?.nodeType !== 3 || text !== span.lastChild) return 0;
      // Selected spaces are drawn with a ZWNJ after the mark.
      const stride = text.data.endsWith("\u200c") && /^([·⸱]\u200c)+$/.test(text.data)
        ? 2 : 1;
      const count = text.length / stride;
      if (remaining < count || (remaining === count && !span.nextElementSibling)) {
        const range = line.ownerDocument.createRange();
        range.setStart(text, remaining * stride);
        range.collapse(true);
        return range.getBoundingClientRect().left - line.getBoundingClientRect().left;
      }
      remaining -= count;
    }
    return 0;
  }

  /* ---------- 2. IME on a wrapped line ---------- */

  function patchVisibleTextArea(handler, monaco) {
    const visible = handler?._visibleTextArea;
    const proto = visible && Object.getPrototypeOf(visible);
    if (!proto || proto.__ntWrapPatched || typeof proto.prepareRender !== "function") return false;
    const original = proto.prepareRender;
    proto.prepareRender = function (visibleRangeProvider) {
      original.call(this, visibleRangeProvider);
      // Called on every render: shift from Monaco's width each time
      this.__ntHiddenWidth ??= this.widthOfHiddenLineTextBefore;
      this.widthOfHiddenLineTextBefore = this.__ntHiddenWidth;
      try {
        const start = this.startPosition;
        const end = this.endPosition;
        if (!start || !end || start.lineNumber === end.lineNumber) return;
        const viewModel = this._context.viewModel;
        // Keep only the cursor's row: the textarea is drawn on that row, so
        // make the text it shows start and end on that row too.
        const row =
          viewModel.getPrimaryCursorState?.()?.viewState?.position?.lineNumber ?? end.lineNumber;
        if (row < start.lineNumber || row > end.lineNumber) return;
        const Position = start.constructor;
        const rowStart =
          start.lineNumber < row ? new Position(row, viewModel.getLineMinColumn(row)) : start;
        const rowEnd =
          end.lineNumber > row ? new Position(row, viewModel.getLineMaxColumn(row)) : end;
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
        const fontInfo = this._context.configuration.options.get(monaco.editor.EditorOption.fontInfo);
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
    let composing = false;
    let compositionNode = null;
    const showCompositionInView = () => {
      if (!composing || compositionNode) return;
      const position = editor.getPosition();
      const lines = editor._modelData?.viewModel?._lines;
      if (!position || !lines) return;
      const projection = lines.modelLineProjections?.[position.lineNumber - 1];
      if (projection?.getViewLineCount() > 1) {
        compositionNode = editor.getDomNode();
        compositionNode?.classList.add("nt-wrapped-ime");
      }
    };
    const finishComposition = () => {
      composing = false;
      compositionNode?.classList.remove("nt-wrapped-ime");
      compositionNode = null;
    };
    editor.onDidCompositionStart(() => {
      composing = true;
      showCompositionInView();
      try {
        const handler = editor._modelData?.view?._textAreaHandler;
        const visible = handler?._visibleTextArea;
        if (visible && patchVisibleTextArea(handler, monaco)) {
          visible.prepareRender(handler._visibleRangeProvider);
          handler._render();
        }
      } catch (error) {
        report(error);
      }
    });
    editor.onDidChangeModelContent(showCompositionInView);
    editor.onDidCompositionEnd(finishComposition);
    editor.onDidChangeModel(finishComposition);
    editor.onDidBlurEditorText(finishComposition);
  }

  /**
   * Call once after monaco.editor.create. Wrapping is computed when a model
   * is set, so relayout the first model after the swap.
   */
  function install(editor, monaco) {
    installImeFix(editor, monaco);
    const relayout = () => {
      try {
        if (!editor.getModel() || !installHangingIndent(editor)) return;
        const indent = editor.getRawOptions().wrappingIndent;
        editor.updateOptions({ wrappingIndent: indent === "same" ? "none" : "same" });
        editor.updateOptions({ wrappingIndent: indent });
      } catch (error) {
        report(error);
      }
    };
    editor.onDidChangeModel(relayout);
    relayout();
  }

  const NT = (root.NT = root.NT || {});
  NT.monacoWrap = { install };
})(globalThis);
