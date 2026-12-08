/*
 * Cross-tab search: the search box in the header, its result panel (tabs of
 * matches, scrollable results), and the highlights in the Monaco editor.
 * The decisions (matching, labels, the highlight cap) are in
 * lib/tab-search.js; this file applies them to the page and to Monaco.
 *
 * Classic script, after lib/tab-search.js. Looks up its own elements by id.
 * Monaco is created later than the search, so the editor calls
 * attachEditor() from createEditor.
 *
 * Choosing a result in the panel (↑↓ in the list, ← → to another tab of
 * results) also moves the editor behind it to that match, with the panel left
 * open. Deciding on a match (Enter in the box or on a result, a click on a
 * result) jumps there and closes the panel. Esc, ⌘F, an outside click, or its
 * button also closes it. ↓ in the search box focuses the selected result (or
 the first); ↑ goes back from the results to the tab of results, then to the
 box. While focus is in the box, the list shows no selection frame. While
 * choosing from the box (data-browsing on the form, no text cursor shown),
 * ← → change the tab of results and jump to its first match. Typing,
 * Backspace, a click in the box or leaving it goes back to the text.
 * ⌘F opens the search, and closes it (back to the editor) when pressed in it.
 *
 * The result panel overlays the editor without changing its scroll position.
 * A jump made while the panel is open puts the match line right below the
 * panel, and it stays there when the panel closes.
 *
 * NT.tabSearch.create(deps) returns { setOpen, refresh, renderHighlights,
 * attachEditor, bindEvents, handleFindShortcut }.
 * deps: getActiveDoc(), getActiveTab(), setActiveTab(tabId, options),
 * getEditor(), getMonaco(), getModel(tabId), isImeKey(event),
 * isFindBlocked() (a dialog or the context menu is open, or no document is
 * shown), closeDrawerForFind() (close the rail drawer on a narrow screen).
 */
(function (root) {
  "use strict";
  const { t } = root.NT?.i18n ?? require("../lib/i18n.js");

  const NT = (root.NT = root.NT || {});
  const logic = NT.tabSearch;
  // 押しただけでは文字の入力に戻さないキー
  const MODIFIER_KEYS = new Set(["Shift", "Control", "Alt", "Meta", "CapsLock", "Enter", "Escape", "ArrowUp", "ArrowDown", "Tab"]);

  function create(deps) {
    const $ = (id) => document.getElementById(id);
    const els = {
      docTitle: $("doc-title"),
      tabSearch: $("tab-search"),
      tabSearchInput: $("tab-search-input"),
      tabSearchCount: $("tab-search-count"),
      toggleTabSearchResults: $("toggle-tab-search-results"),
      tabSearchPrev: $("tab-search-prev"),
      tabSearchNext: $("tab-search-next"),
      tabSearchPanel: $("tab-search-panel"),
      tabSearchEmpty: $("tab-search-empty"),
      tabSearchResultTabs: $("tab-search-result-tabs"),
      tabSearchResultPane: $("tab-search-result-pane"),
      tabSearchResults: $("tab-search-results"),
      toggleTabSearch: $("toggle-tab-search"),
    };

    let tabSearchMatches = [];
    let tabSearchIndex = -1;
    let tabSearchSnapshot = null;
    let tabSearchResultTabId = null;
    let resumeResultNavigation = false;
    let tabSearchPanelOpen = false;
    let tabSearchRenderedTabs = null;
    let tabSearchRenderedResults = null;
    let tabSearchDecorations = null;
    let stopResultCarousel;
    let resultScrollFrame;
    const tabHighlightResize = new ResizeObserver(updateTabHighlight);
    let framedResult = null;
    const resultFrameResize = new ResizeObserver(updateResultFrame);
    // ↑↓ で結果を選んでいる（← → で結果のタブを替える）
    let browsing = false;

    function setBrowsing(on) {
      browsing = on;
      if (on) els.tabSearch.dataset.browsing = "true";
      else delete els.tabSearch.dataset.browsing;
    }

    function setTabSearchOpen(open, { restoreFocus = true } = {}) {
      els.toggleTabSearch.setAttribute("aria-expanded", String(open));
      els.toggleTabSearch.setAttribute(
        "aria-label", open ? t("search.close") : t("search.toggle")
      );
      els.toggleTabSearch.title = els.toggleTabSearch.getAttribute("aria-label");
      // 開いている間は虫眼鏡を × にして、押すと閉じることを見せる
      els.toggleTabSearch
        .querySelector("use")
        ?.setAttribute("href", open ? "#i-close" : "#i-search");
      els.tabSearch.inert = !open;
      els.docTitle.inert = open;
      if (!resumeResultNavigation) {
        tabSearchMatches = [];
        tabSearchIndex = -1;
        tabSearchSnapshot = null;
        tabSearchResultTabId = null;
      }
      tabSearchPanelOpen = open;
      tabSearchRenderedTabs = null;
      tabSearchRenderedResults = null;
      stopResultCarousel?.();
      if (!open) {
        tabHighlightResize.disconnect();
        trackResultFrame(null);
      }
      setBrowsing(false);
      if (open) {
        tabSearchResultTabId = deps.getActiveTab()?.id ?? null;
        refreshTabSearch();
        if (!revealSelectedResultTab({ focus: true })) {
          els.tabSearchInput.focus({ preventScroll: true });
          els.tabSearchInput.select();
        }
      } else if (restoreFocus) {
        els.toggleTabSearch.focus();
      }
      if (!open) tabSearchDecorations?.clear();
    }

    function refreshTabSearch({ reset = false } = {}) {
      if (els.tabSearch.inert) return;
      const activeTabId = deps.getActiveTab()?.id;
      const previous = tabSearchMatches[tabSearchIndex];
      if (reset || previous?.tabId !== activeTabId) {
        tabSearchIndex = -1;
        resumeResultNavigation = false;
      }

      const query = els.tabSearchInput.value;
      const tabs = deps.getActiveDoc()?.tabs ?? [];
      if (logic.sameSnapshot(tabSearchSnapshot, query, tabs)) {
        renderTabSearchCount();
        return;
      }
      tabSearchSnapshot = logic.makeSnapshot(query, tabs);

      const matches = logic.findMatches(tabSearchSnapshot);
      tabSearchMatches = matches;
      if (tabSearchIndex >= 0) tabSearchIndex = logic.relocate(matches, previous);
      renderTabSearchCount();
    }

    function renderTabSearchCount(direction) {
      const total = tabSearchMatches.length;
      const label = logic.countLabel(total, tabSearchIndex, Boolean(els.tabSearchInput.value));
      if (els.tabSearchCount.textContent !== label) els.tabSearchCount.textContent = label;
      els.tabSearchPrev.disabled = !total || !deps.getEditor();
      els.tabSearchNext.disabled = !total || !deps.getEditor();
      renderTabSearchPanel(direction);
      renderTabSearchHighlights();
    }

    function renderTabSearchPanel(direction) {
      const hasQuery = Boolean(els.tabSearchInput.value);
      els.toggleTabSearchResults.hidden = !hasQuery;
      els.tabSearchPanel.hidden = !hasQuery || !tabSearchPanelOpen;
      els.toggleTabSearchResults.setAttribute("aria-expanded", String(!els.tabSearchPanel.hidden));
      els.toggleTabSearchResults.setAttribute(
        "aria-label", els.tabSearchPanel.hidden ? t("search.showResults") : t("search.hideResults")
      );
      if (els.tabSearchPanel.hidden) {
        stopResultCarousel?.();
        trackResultFrame(null);
        return;
      }

      const groups = tabSearchSnapshot.groups;
      let tabIndex = groups.findIndex(({ tab }) => tab.id === tabSearchResultTabId);
      if (tabIndex === -1) {
        tabIndex = Math.max(0, groups.findIndex(({ tab }) => tab.id === deps.getActiveTab()?.id));
        tabSearchResultTabId = groups[tabIndex]?.tab.id ?? null;
      }

      els.tabSearchEmpty.hidden = groups.length > 0;
      els.tabSearchResultTabs.hidden = !groups.length;
      els.tabSearchResultPane.hidden = !groups.length;
      if (!groups.length) {
        stopResultCarousel?.();
        trackResultFrame(null);
        return;
      }

      renderTabSearchResultTabs(groups, tabIndex);
      const group = groups[tabIndex];
      if (
        tabSearchRenderedResults?.snapshot !== tabSearchSnapshot ||
        tabSearchRenderedResults?.tabIndex !== tabIndex
      ) {
        const previous = tabSearchRenderedResults;
        stopResultCarousel?.();
        const results = els.tabSearchResults;
        const style = getComputedStyle(results);
        const duration = parseFloat(style.getPropertyValue("--md-sys-motion-duration-short4"));
        const switchingTabs = previous?.snapshot === tabSearchSnapshot;
        if (duration && switchingTabs) {
          slideResultLists(direction ?? Math.sign(tabIndex - previous.tabIndex), duration, style);
        }
        if (!switchingTabs) trackResultFrame(null);
        const fragment = document.createDocumentFragment();
        for (let index = group.start; index < group.end; index++) {
          fragment.append(buildTabSearchResult(tabSearchMatches[index], index));
        }
        els.tabSearchResults.replaceChildren(fragment);
        els.tabSearchResults.scrollTo({ top: 0, behavior: "instant" });
        tabSearchRenderedResults = { snapshot: tabSearchSnapshot, tabIndex };
      }

      let currentResult = null;
      for (const button of els.tabSearchResults.querySelectorAll("button")) {
        button.disabled = !deps.getEditor();
        if (Number(button.dataset.resultIndex) === tabSearchIndex) {
          button.setAttribute("aria-current", "true");
          currentResult = button;
        } else {
          button.removeAttribute("aria-current");
        }
      }
      // 検索欄にフォーカスがある間は、一覧の枠を出さない
      trackResultFrame(document.activeElement === els.tabSearchInput ? null : currentResult);
    }

    function trackResultFrame(button) {
      if (button === framedResult) return;
      const results = els.tabSearchResults;
      const canSlide = Boolean(framedResult);
      els.tabSearchResultPane.toggleAttribute("data-current-result", Boolean(button));
      cancelAnimationFrame(resultScrollFrame);
      resultScrollFrame = undefined;
      resultFrameResize.disconnect();
      framedResult = button;
      if (!button) return;
      moveResultFrame(canSlide);
      resultFrameResize.observe(button);
      resultFrameResize.observe(results);
    }

    function updateResultFrame() {
      if (!resultScrollFrame && framedResult?.offsetHeight) {
        const top = framedResult.offsetTop - els.tabSearchResults.scrollTop;
        setResultFrameGeometry(top, framedResult.offsetHeight);
      }
    }

    function setResultFrameGeometry(top, height) {
      const frame = els.tabSearchResultPane.style;
      frame.setProperty("--result-frame-top", `${top}px`);
      frame.setProperty("--result-frame-height", `${height}px`);
      frame.setProperty("--result-frame-left", `${framedResult.offsetLeft}px`);
      frame.setProperty("--result-frame-width", `${framedResult.offsetWidth}px`);
    }

    function moveResultFrame(animate) {
      if (!framedResult?.offsetHeight) return;
      const results = els.tabSearchResults;
      const style = getComputedStyle(els.tabSearchResultPane);
      const duration = parseFloat(style.getPropertyValue("--md-sys-motion-duration-short4"));
      const top = framedResult.offsetTop;
      const height = framedResult.offsetHeight;
      const viewportHeight = results.clientHeight;
      const center = top + (height - viewportHeight) / 2;
      const targetScroll = Math.max(0, Math.min(center, results.scrollHeight - viewportHeight));
      const previousTop = parseFloat(style.getPropertyValue("--result-frame-top"));
      const targetTop = top - targetScroll;
      const startTop = Number.isFinite(previousTop) ? previousTop : targetTop;
      const startHeight = parseFloat(style.getPropertyValue("--result-frame-height")) || height;
      const startScroll = results.scrollTop;
      function update(progress) {
        results.scrollTo({ top: startScroll + (targetScroll - startScroll) * progress, behavior: "instant" });
        setResultFrameGeometry(
          startTop + (targetTop - startTop) * progress,
          startHeight + (height - startHeight) * progress
        );
      }
      if (!animate || !duration) {
        update(1);
        return;
      }
      const start = performance.now();
      function tick(now) {
        const time = Math.max(0, Math.min(1, (now - start) / duration));
        update(1 - (1 - time) ** 3);
        resultScrollFrame = time < 1 ? requestAnimationFrame(tick) : undefined;
        if (time === 1 && (framedResult.offsetTop !== top || framedResult.offsetHeight !== height ||
            results.clientHeight !== viewportHeight)) {
          updateResultFrame();
        }
      }
      resultScrollFrame = requestAnimationFrame(tick);
    }

    function stopResultScroll() {
      if (!resultScrollFrame || !framedResult) return;
      cancelAnimationFrame(resultScrollFrame);
      resultScrollFrame = undefined;
      updateResultFrame();
    }

    function slideResultLists(direction, duration, style) {
      const results = els.tabSearchResults;
      const scrollTop = results.scrollTop;
      const outgoing = results.cloneNode(true);
      outgoing.removeAttribute("id");
      outgoing.inert = true;
      outgoing.classList.add("tab-search-results-outgoing");
      outgoing.style.height = `${results.clientHeight}px`;
      results.before(outgoing);
      outgoing.scrollTo({ top: scrollTop, behavior: "instant" });
      const options = {
        duration,
        easing: style.getPropertyValue("--md-sys-motion-easing-emphasized-decelerate").trim(),
      };
      const exit = outgoing.animate(
        [{ transform: "none" }, { transform: `translateX(${direction * -100}%)` }],
        options
      );
      const enter = results.animate(
        [{ transform: `translateX(${direction * 100}%)` }, { transform: "none" }],
        options
      );
      function stop() {
        outgoing.remove();
        exit.cancel();
        enter.cancel();
        if (stopResultCarousel === stop) stopResultCarousel = undefined;
      }
      stopResultCarousel = stop;
      enter.finished.then(stop, stop);
    }

    function updateTabHighlight() {
      const tabs = els.tabSearchResultTabs;
      const selected = tabs.querySelector('[aria-selected="true"]');
      if (!selected?.offsetWidth) return;
      tabs.style.setProperty("--tab-highlight-left", `${selected.offsetLeft}px`);
      tabs.style.setProperty("--tab-highlight-width", `${selected.offsetWidth}px`);
    }

    function renderTabSearchResultTabs(groups, tabIndex) {
      const rebuild = tabSearchRenderedTabs !== tabSearchSnapshot;
      const tabs = els.tabSearchResultTabs;
      if (rebuild) {
        const fragment = document.createDocumentFragment();
        groups.forEach(({ tab, start, end }, index) => {
          const button = document.createElement("button");
          button.type = "button";
          button.className = "tab-search-result-tab";
          button.id = `tab-search-result-tab-${index}`;
          button.dataset.resultTabIndex = String(index);
          button.setAttribute("role", "tab");
          button.setAttribute("aria-controls", els.tabSearchResultPane.id);
          button.setAttribute("aria-label", t("search.tabCount", { title: tab.title, count: end - start }));
          const title = document.createElement("span");
          title.className = "tab-search-result-tab-title";
          title.textContent = tab.title;
          const badge = document.createElement("span");
          badge.className = "tab-search-result-badge";
          badge.textContent = String(end - start);
          button.append(title, badge);
          fragment.append(button);
        });
        tabs.replaceChildren(fragment);
        tabSearchRenderedTabs = tabSearchSnapshot;
        tabHighlightResize.disconnect();
        for (const button of tabs.children) tabHighlightResize.observe(button);
        tabs.removeAttribute("data-highlight-motion");
      }
      const buttons = tabs.children;
      for (let index = 0; index < buttons.length; index++) {
        const selected = index === tabIndex;
        buttons[index].tabIndex = selected ? 0 : -1;
        buttons[index].setAttribute("aria-selected", String(selected));
      }
      const current = buttons[tabIndex];
      els.tabSearchResultPane.setAttribute("aria-labelledby", current.id);
      if (!rebuild) tabs.setAttribute("data-highlight-motion", "");
      updateTabHighlight();
      if (rebuild) revealSelectedResultTab({ behavior: "instant" });
    }

    function selectTabSearchResultTab(index, { focus = false, direction } = {}) {
      const group = tabSearchSnapshot.groups[index];
      if (!group) return;
      if (tabSearchResultTabId !== group.tab.id) {
        tabSearchResultTabId = group.tab.id;
        resumeResultNavigation = false;
        if (framedResult) {
          tabSearchIndex = group.start;
          renderTabSearchCount(direction);
        } else {
          renderTabSearchPanel(direction);
        }
      }
      const button = els.tabSearchResultTabs.children[index];
      if (focus) button.focus({ preventScroll: true });
      button.scrollIntoView({ block: "nearest", inline: "nearest", container: "nearest" });
    }

    // 結果のタブを 1 つ替え、そのタブの最初の一致へ飛ぶ。結果行にフォーカスがある間は選択だけ移す
    function stepTabSearchResultTab(direction, { focusResultRow }) {
      const groups = tabSearchSnapshot?.groups ?? [];
      if (groups.length < 2) return false;
      const current = groups.findIndex(({ tab }) => tab.id === tabSearchResultTabId);
      const index = (Math.max(0, current) + direction + groups.length) % groups.length;
      selectTabSearchResultTab(index, { direction });
      if (focusResultRow) {
        focusResult(groups[index].start);
      } else {
        browseTo(groups[index].start);
      }
      return true;
    }

    function buildTabSearchResult(match, index) {
      const row = document.createElement("li");
      const button = document.createElement("button");
      button.type = "button";
      button.className = "tab-search-result";
      button.dataset.resultIndex = String(index);

      const preview = document.createElement("span");
      preview.className = "tab-search-preview";
      const { lines } = match.tab;
      for (let i = Math.max(0, match.line - 2); i < Math.min(lines.length, match.line + 1); i++) {
        const line = document.createElement("span");
        line.className = "tab-search-preview-line";
        const number = document.createElement("span");
        number.className = "tab-search-line-number";
        number.textContent = String(i + 1);
        const content = document.createElement("span");
        content.className = "tab-search-line-content";
        const text = lines[i];
        if (i === match.line - 1) {
          line.dataset.match = "true";
          const parts = logic.previewParts(text, match.column, match.length);
          const highlight = document.createElement("mark");
          highlight.className = "tab-search-mark";
          highlight.textContent = parts.mark;
          content.append(parts.head, parts.before, highlight, parts.after, parts.tail);
        } else {
          content.textContent = text.length > 104 ? `${text.slice(0, 104)}…` : text;
        }
        line.append(number, content);
        preview.append(line);
      }
      button.append(preview);
      row.append(button);
      return row;
    }

    function tabSearchRange({ line, column, length }) {
      return new (deps.getMonaco().Range)(line, column, line, column + length);
    }

    function renderTabSearchHighlights() {
      if (!tabSearchDecorations) return;
      const tabId = deps.getActiveTab()?.id;
      const model = deps.getEditor().getModel();
      if (els.tabSearch.inert || !model || deps.getModel(tabId) !== model) {
        tabSearchDecorations.clear();
        return;
      }
      const selected = tabSearchMatches[tabSearchIndex];
      const decorations = logic.highlightPlan(tabSearchMatches, selected, tabId).map(
        ({ match, className }) => ({
          range: tabSearchRange(match),
          options: { inlineClassName: className },
        })
      );
      tabSearchDecorations.set(decorations);
    }

    // 一致へ飛び、一覧は開いたままにする（Enter・結果のクリック）。
    // 検索欄にいれば結果を選んでいる状態に入り、続けて ← → や ↑↓ が使える
    function browseTo(index) {
      selectTabSearchMatch(index, { keepPanelOpen: true });
      if (tabSearchPanelOpen && tabSearchIndex >= 0 && document.activeElement === els.tabSearchInput) {
        setBrowsing(true);
      }
    }

    // 結果の行を選ぶ。背後のエディタもその一致へ動かし、一覧は開いたまま
    function focusResult(index) {
      if (deps.getEditor()) {
        selectTabSearchMatch(index, { keepPanelOpen: true, keepFocus: true });
      } else {
        tabSearchIndex = index;
        tabSearchPanelOpen = true;
        renderTabSearchCount();
      }
      const result = els.tabSearchResults.querySelector('[aria-current="true"]');
      result?.focus({ preventScroll: true });
    }

    // result: フォーカスのある結果の行。行の外（検索欄・結果のタブ）からは、選択中の
    // 結果（このタブに無ければ最初の結果）へ入る。先頭の行で ↑ なら結果のタブへ
    function moveResultFocus(direction, result) {
      if (!deps.getEditor()) return;
      if (!result && !tabSearchPanelOpen) setTabSearchPanelOpen(true);
      const group = tabSearchSnapshot?.groups.find(({ tab }) => tab.id === tabSearchResultTabId);
      if (!group) return;
      if (!result) {
        const selected = tabSearchIndex >= group.start && tabSearchIndex < group.end;
        focusResult(selected ? tabSearchIndex : group.start);
        return;
      }
      const index = Number(result.dataset.resultIndex) + direction;
      if (index < group.start) {
        els.tabSearchResultTabs.querySelector('[aria-selected="true"]')?.focus();
      } else if (index < group.end) {
        focusResult(index);
      }
    }

    // decide: 検索欄の Enter。一致へ飛んで一覧を閉じる（決定）
    function stepBrowse(direction, { decide = false } = {}) {
      if (!deps.getEditor()) return;
      refreshTabSearch();
      const total = tabSearchMatches.length;
      if (!total) return;
      const index = logic.stepIndex(tabSearchIndex, total, direction);
      // Enter と前後のボタンは、閉じた一覧を開かない
      if (tabSearchPanelOpen && !decide) browseTo(index);
      else selectTabSearchMatch(index);
    }

    // keepPanelOpen: 一覧を開いたままにする（閉じれば決定）。
    // keepFocus: 結果の行のフォーカスを動かさない（一覧の中で選んでいるとき）
    function selectTabSearchMatch(index, { keepPanelOpen = false, keepFocus = false } = {}) {
      const match = tabSearchMatches[index];
      const editor = deps.getEditor();
      if (!editor || !match) return;
      // 一覧を閉じる前の高さ。閉じても一致は一覧のすぐ下だった位置に残す
      const covered = coveredHeight();
      const { tabId } = match;
      // 選択を動かす前に決める。先に動かすとカーソルの監視が選択外れと見て
      // 一覧の枠を一度外し、枠が行間を移動しなくなる
      tabSearchIndex = index;
      tabSearchResultTabId = tabId;
      if (deps.getActiveTab()?.id !== tabId) deps.setActiveTab(tabId, { focus: false });
      const range = tabSearchRange(match);
      editor.setSelection(range);
      // 別のタブへ切り替えたときは、モデルの差し替えでカーソルの監視が外していることがある
      tabSearchIndex = index;
      tabSearchResultTabId = tabId;
      resumeResultNavigation = true;
      if (!keepFocus && els.tabSearchPanel.contains(document.activeElement)) els.tabSearchInput.focus();
      tabSearchPanelOpen = keepPanelOpen;
      if (!keepPanelOpen) setBrowsing(false);
      renderTabSearchCount();
      revealBelowPanel(range, covered);
    }

    // 一覧がエディタの上端から隠している高さ（一覧を閉じていれば 0）
    function coveredHeight() {
      const editor = deps.getEditor();
      if (!editor || els.tabSearchPanel.hidden || els.tabSearch.inert) return 0;
      const top = editor.getDomNode()?.getBoundingClientRect().top;
      if (top === undefined) return 0;
      return Math.max(0, Math.round(els.tabSearchPanel.getBoundingClientRect().bottom - top));
    }

    // 一致の行を、一覧のすぐ下に出す（covered: 一覧が隠している高さ）。一覧を開いて
    // いなければ中ほどに出す。ファイルの先頭近くで一覧の下まで下げられない行は、
    // 本文の上に空白を足さず、スクロールを先頭にとどめる
    function revealBelowPanel(range, covered = coveredHeight()) {
      const editor = deps.getEditor();
      const { height } = editor.getLayoutInfo();
      const lineHeight = editor.getOption(deps.getMonaco().editor.EditorOption.lineHeight);
      if (!covered || covered + lineHeight > height) {
        editor.revealRangeInCenter(range);
        return;
      }
      // 横方向（長い行）は Monaco に任せ、縦だけ一覧の下に合わせる
      editor.revealRangeInCenterIfOutsideViewport(range, 1);
      const lineTop = editor.getTopForLineNumber(range.startLineNumber);
      editor.setScrollTop(Math.max(0, lineTop - covered));
    }

    function setTabSearchPanelOpen(open, { focusTab = false } = {}) {
      tabSearchPanelOpen = open;
      if (open) {
        tabSearchResultTabId = deps.getActiveTab()?.id ?? null;
      } else {
        setBrowsing(false);
      }
      renderTabSearchPanel();
      return open && revealSelectedResultTab({ focus: focusTab });
    }

    function revealSelectedResultTab({ focus = false, behavior = "auto" } = {}) {
      if (els.tabSearchPanel.hidden) return false;
      const tab = els.tabSearchResultTabs.querySelector('[aria-selected="true"]');
      if (!tab) return false;
      if (focus) tab.focus({ preventScroll: true });
      tab.scrollIntoView({ block: "nearest", inline: "nearest", container: "nearest", behavior });
      return true;
    }

    // エディタができたあとに呼ぶ。強調の入れ物と、カーソル移動の監視をつなぐ
    function attachEditor() {
      const editor = deps.getEditor();
      tabSearchDecorations = editor.createDecorationsCollection();
      editor.onDidChangeModel(renderTabSearchHighlights);
      editor.onDidChangeCursorSelection(({ selection }) => {
        const match = tabSearchMatches[tabSearchIndex];
        if (!match) return;
        if (
          match.tabId === deps.getActiveTab()?.id &&
          selection.startLineNumber === match.line &&
          selection.endLineNumber === match.line &&
          selection.startColumn === match.column &&
          selection.endColumn === match.column + match.length
        ) {
          return;
        }
        tabSearchIndex = -1;
        resumeResultNavigation = false;
        renderTabSearchCount();
      });
    }

    function bindEvents() {
      els.toggleTabSearch.addEventListener("click", () => setTabSearchOpen(els.tabSearch.inert));
      els.tabSearchInput.addEventListener("input", (event) => {
        if (event.isComposing) return;
        tabSearchPanelOpen = true;
        refreshTabSearch({ reset: true });
      });
      els.tabSearchInput.addEventListener("compositionend", () => {
        tabSearchPanelOpen = true;
        refreshTabSearch({ reset: true });
      });
      els.tabSearchInput.addEventListener("click", () => {
        if (!tabSearchPanelOpen) setTabSearchPanelOpen(true);
      });
      // 検索欄をクリックした・日本語入力を始めた・欄を離れたら、文字の入力に戻る
      els.tabSearchInput.addEventListener("pointerdown", () => setBrowsing(false));
      els.tabSearchInput.addEventListener("compositionstart", () => setBrowsing(false));
      els.tabSearchInput.addEventListener("blur", () => setBrowsing(false));
      els.toggleTabSearchResults.addEventListener("click", () => {
        setTabSearchPanelOpen(!tabSearchPanelOpen, { focusTab: true });
      });
      document.addEventListener("click", (event) => {
        if (els.tabSearch.inert || els.tabSearchPanel.hidden) return;
        if (event.composedPath().includes(els.tabSearch)) return;
        const focusWasInPanel = els.tabSearchPanel.contains(document.activeElement);
        setTabSearchPanelOpen(false);
        if (focusWasInPanel) els.tabSearchInput.focus();
      }, true);
      els.tabSearch.addEventListener("submit", (event) => {
        event.preventDefault();
        stepBrowse(1);
      });
      els.tabSearchPrev.addEventListener("click", () => stepBrowse(-1));
      els.tabSearchResultTabs.addEventListener("click", (event) => {
        const target = event.target;
        if (!(target instanceof Element)) return;
        const tab = target.closest("button[data-result-tab-index]");
        if (tab) selectTabSearchResultTab(Number(tab.dataset.resultTabIndex));
      });
      els.tabSearchResultTabs.addEventListener("keydown", (event) => {
        if (deps.isImeKey(event) || NT.ui.modifiers(event) !== "") return;
        const index = Number(event.target.dataset?.resultTabIndex);
        if (!Number.isInteger(index)) return;
        const total = tabSearchSnapshot.groups.length;
        const positions = {
          ArrowLeft: (index - 1 + total) % total,
          ArrowRight: (index + 1) % total,
          Home: 0,
          End: total - 1,
        };
        if (!Object.hasOwn(positions, event.key)) return;
        event.preventDefault();
        const direction = event.key === "ArrowLeft" || event.key === "Home" ? -1 : 1;
        selectTabSearchResultTab(positions[event.key], { focus: true, direction });
      });
      // 結果のクリック・Enter は決定。一致へ飛んで一覧を閉じる
      els.tabSearchResults.addEventListener("click", (event) => {
        const target = event.target;
        if (!(target instanceof Element)) return;
        const result = target.closest("button[data-result-index]");
        if (result) selectTabSearchMatch(Number(result.dataset.resultIndex));
      });
      // 検索欄に移れば一覧の枠を消し、一覧やタブに戻れば選択中の結果に出す
      els.tabSearch.addEventListener("focusin", (event) => {
        if (els.tabSearchPanel.hidden) return;
        trackResultFrame(event.target === els.tabSearchInput
          ? null
          : els.tabSearchResults.querySelector('[aria-current="true"]'));
      });
      els.tabSearchResults.addEventListener("wheel", stopResultScroll, { passive: true });
      els.tabSearchResults.addEventListener("pointerdown", stopResultScroll);
      els.tabSearchResults.addEventListener("scroll", updateResultFrame, { passive: true });
      els.tabSearch.addEventListener("keydown", (event) => {
        if (deps.isImeKey(event)) return;
        const onInput = event.target === els.tabSearchInput;
        const onPanelToggle = tabSearchPanelOpen && event.target === els.toggleTabSearchResults;
        const onResult = event.target instanceof Element && event.target.closest(".tab-search-result");
        const onResultTab = els.tabSearchResultTabs.contains(event.target);
        const plain = NT.ui.modifiers(event) === "";
        if (event.key === "Escape") {
          event.preventDefault();
          setTabSearchOpen(false);
        } else if (event.key === "Enter" && onInput) {
          event.preventDefault();
          stepBrowse(event.shiftKey ? -1 : 1, { decide: true });
        } else if (event.key === "ArrowUp" && onResultTab && plain) {
          // 結果 → 結果のタブ → 検索欄の順に上がる
          event.preventDefault();
          setBrowsing(false);
          els.tabSearchInput.focus({ preventScroll: true });
        } else if (
          plain &&
          ((event.key === "ArrowDown" && (onInput || onPanelToggle || onResult || onResultTab)) ||
            (event.key === "ArrowUp" && onResult))
        ) {
          event.preventDefault();
          moveResultFocus(event.key === "ArrowDown" ? 1 : -1, onResult);
        } else if (
          (event.key === "ArrowLeft" || event.key === "ArrowRight") &&
          plain &&
          ((browsing && onInput) || onResult)
        ) {
          // 結果を選んでいるあいだ（と、結果の行にいるとき）は、← → で結果のタブを替える
          event.preventDefault();
          stepTabSearchResultTab(event.key === "ArrowRight" ? 1 : -1, { focusResultRow: Boolean(onResult) });
        } else if (browsing && onInput && !MODIFIER_KEYS.has(event.key)) {
          // 文字・Backspace・Shift+← などは、文字の入力に戻してそのまま効かせる
          setBrowsing(false);
        }
      });
    }

    // ⌘F / Ctrl+F は Monaco の検索ではなく、ヘッダーのタブ検索を開く。
    // 検索の中で押したら閉じてエディタに戻る
    function handleFindShortcut(event) {
      if (event.defaultPrevented || event.isComposing) return;
      if (NT.ui.modifiers(event) !== "Mod") return;
      if (event.key.toLowerCase() !== "f") return;
      if (deps.isFindBlocked()) return;

      event.preventDefault();
      event.stopPropagation();

      deps.closeDrawerForFind();
      if (els.tabSearch.inert) {
        setTabSearchOpen(true);
      } else if (els.tabSearch.contains(document.activeElement)) {
        const editor = deps.getEditor();
        setTabSearchOpen(false, { restoreFocus: !editor });
        editor?.focus();
      } else if (!setTabSearchPanelOpen(true, { focusTab: true })) {
        els.tabSearchInput.focus();
        els.tabSearchInput.select();
      }
    }

    return {
      setOpen: setTabSearchOpen,
      refresh: refreshTabSearch,
      renderHighlights: renderTabSearchHighlights,
      attachEditor,
      bindEvents,
      handleFindShortcut,
    };
  }

  NT.tabSearch = Object.assign(NT.tabSearch || {}, { create });
})(globalThis);
