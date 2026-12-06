/*
 * Cross-tab search: the search box in the header, its result panel (tabs of
 * matches, paged results), and the highlights in the Monaco editor.
 * The decisions (matching, paging, labels, the highlight cap) are in
 * lib/tab-search.js; this file applies them to the page and to Monaco.
 *
 * Classic script, after lib/tab-search.js. Looks up its own elements by id.
 * Monaco is created later than the search, so the editor calls
 * attachEditor() from createEditor.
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

  const NT = (root.NT = root.NT || {});
  const logic = NT.tabSearch;
  // ⌘ / Ctrl / Alt を押していない（Shift は問わない）
  const noAltMod = (event) => ["", "Shift"].includes(NT.ui.modifiers(event));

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
      tabSearchPages: $("tab-search-pages"),
      tabSearchPagePrev: $("tab-search-page-prev"),
      tabSearchPageNext: $("tab-search-page-next"),
      tabSearchPageNumber: $("tab-search-page-number"),
      toggleTabSearch: $("toggle-tab-search"),
    };

    let tabSearchMatches = [];
    let tabSearchIndex = -1;
    let tabSearchSnapshot = null;
    let tabSearchPage = 0;
    let tabSearchResultTabId = null;
    let tabSearchPanelOpen = false;
    let tabSearchRenderedTabs = null;
    let tabSearchRenderedPage = null;
    let tabSearchDecorations = null;

    function setTabSearchOpen(open, { restoreFocus = true } = {}) {
      els.toggleTabSearch.setAttribute("aria-expanded", String(open));
      els.toggleTabSearch.setAttribute(
        "aria-label", open ? "タブ検索を閉じる" : "タブを横断して検索"
      );
      els.toggleTabSearch.title = els.toggleTabSearch.getAttribute("aria-label");
      els.tabSearch.inert = !open;
      els.docTitle.inert = open;
      tabSearchMatches = [];
      tabSearchIndex = -1;
      tabSearchSnapshot = null;
      tabSearchPage = 0;
      tabSearchResultTabId = null;
      tabSearchPanelOpen = open;
      tabSearchRenderedTabs = null;
      tabSearchRenderedPage = null;
      if (open) {
        refreshTabSearch();
        els.tabSearchInput.focus();
        els.tabSearchInput.select();
      } else if (restoreFocus) {
        els.toggleTabSearch.focus();
      }
      if (!open) tabSearchDecorations?.clear();
    }

    function refreshTabSearch({ reset = false } = {}) {
      if (els.tabSearch.inert) return;
      const activeTabId = deps.getActiveTab()?.id;
      const previous = tabSearchMatches[tabSearchIndex];
      if (reset || previous?.tabId !== activeTabId) tabSearchIndex = -1;

      const query = els.tabSearchInput.value;
      const tabs = deps.getActiveDoc()?.tabs ?? [];
      if (logic.sameSnapshot(tabSearchSnapshot, query, tabs)) {
        renderTabSearchCount();
        return;
      }
      tabSearchSnapshot = logic.makeSnapshot(query, tabs);
      if (reset) tabSearchPage = 0;

      const matches = logic.findMatches(tabSearchSnapshot);
      tabSearchMatches = matches;
      if (tabSearchIndex >= 0) tabSearchIndex = logic.relocate(matches, previous);
      renderTabSearchCount();
    }

    function renderTabSearchCount() {
      const total = tabSearchMatches.length;
      const label = logic.countLabel(total, tabSearchIndex, Boolean(els.tabSearchInput.value));
      if (els.tabSearchCount.textContent !== label) els.tabSearchCount.textContent = label;
      els.tabSearchPrev.disabled = !total || !deps.getEditor();
      els.tabSearchNext.disabled = !total || !deps.getEditor();
      renderTabSearchPanel();
      renderTabSearchHighlights();
    }

    function renderTabSearchPanel() {
      const hasQuery = Boolean(els.tabSearchInput.value);
      els.toggleTabSearchResults.hidden = !hasQuery;
      els.tabSearchPanel.hidden = !hasQuery || !tabSearchPanelOpen;
      els.toggleTabSearchResults.setAttribute("aria-expanded", String(!els.tabSearchPanel.hidden));
      els.toggleTabSearchResults.setAttribute(
        "aria-label", els.tabSearchPanel.hidden ? "検索結果を表示" : "検索結果を閉じる"
      );
      if (els.tabSearchPanel.hidden) return;

      const groups = tabSearchSnapshot.groups;
      let tabIndex = groups.findIndex(({ tab }) => tab.id === tabSearchResultTabId);
      if (tabIndex === -1) {
        tabIndex = Math.max(0, groups.findIndex(({ tab }) => tab.id === deps.getActiveTab()?.id));
        tabSearchResultTabId = groups[tabIndex]?.tab.id ?? null;
        tabSearchPage = 0;
      }

      els.tabSearchEmpty.hidden = groups.length > 0;
      els.tabSearchResultTabs.hidden = !groups.length;
      els.tabSearchResultPane.hidden = !groups.length;
      if (!groups.length) return;

      renderTabSearchResultTabs(groups, tabIndex);
      const group = groups[tabIndex];
      const pageCount = logic.pageCount(group);
      tabSearchPage = logic.clampPage(tabSearchPage, pageCount);
      els.tabSearchPages.hidden = pageCount < 2;
      els.tabSearchPageNumber.textContent = `${tabSearchPage + 1}/${pageCount}`;
      els.tabSearchPagePrev.setAttribute("aria-disabled", String(tabSearchPage === 0));
      els.tabSearchPageNext.setAttribute("aria-disabled", String(tabSearchPage >= pageCount - 1));

      if (
        tabSearchRenderedPage?.snapshot !== tabSearchSnapshot ||
        tabSearchRenderedPage?.tabIndex !== tabIndex ||
        tabSearchRenderedPage?.page !== tabSearchPage
      ) {
        const fragment = document.createDocumentFragment();
        const start = group.start + tabSearchPage * logic.PAGE_SIZE;
        const end = Math.min(start + logic.PAGE_SIZE, group.end);
        for (let index = start; index < end; index++) {
          fragment.append(buildTabSearchResult(tabSearchMatches[index], index));
        }
        els.tabSearchResults.replaceChildren(fragment);
        els.tabSearchResults.scrollTop = 0;
        tabSearchRenderedPage = { snapshot: tabSearchSnapshot, tabIndex, page: tabSearchPage };
      }

      for (const button of els.tabSearchResults.querySelectorAll("button")) {
        button.disabled = !deps.getEditor();
        if (Number(button.dataset.resultIndex) === tabSearchIndex) button.setAttribute("aria-current", "true");
        else button.removeAttribute("aria-current");
      }
    }

    function renderTabSearchResultTabs(groups, tabIndex) {
      if (tabSearchRenderedTabs !== tabSearchSnapshot) {
        const fragment = document.createDocumentFragment();
        groups.forEach(({ tab, start, end }, index) => {
          const button = document.createElement("button");
          button.type = "button";
          button.className = "tab-search-result-tab";
          button.id = `tab-search-result-tab-${index}`;
          button.dataset.resultTabIndex = String(index);
          button.setAttribute("role", "tab");
          button.setAttribute("aria-controls", els.tabSearchResultPane.id);
          button.setAttribute("aria-label", `${tab.title}、${end - start}件`);
          const title = document.createElement("span");
          title.className = "tab-search-result-tab-title";
          title.textContent = tab.title;
          const badge = document.createElement("span");
          badge.className = "tab-search-result-badge";
          badge.textContent = String(end - start);
          button.append(title, badge);
          fragment.append(button);
        });
        els.tabSearchResultTabs.replaceChildren(fragment);
        tabSearchRenderedTabs = tabSearchSnapshot;
      }
      const buttons = els.tabSearchResultTabs.children;
      for (let index = 0; index < buttons.length; index++) {
        const selected = index === tabIndex;
        buttons[index].tabIndex = selected ? 0 : -1;
        buttons[index].setAttribute("aria-selected", String(selected));
      }
      const current = buttons[tabIndex];
      els.tabSearchResultPane.setAttribute("aria-labelledby", current.id);
    }

    function selectTabSearchResultTab(index, { focus = false } = {}) {
      const group = tabSearchSnapshot.groups[index];
      if (!group) return;
      if (tabSearchResultTabId !== group.tab.id) {
        tabSearchResultTabId = group.tab.id;
        tabSearchPage = 0;
        renderTabSearchPanel();
      }
      const button = els.tabSearchResultTabs.children[index];
      if (focus) button.focus();
      button.scrollIntoView({ block: "nearest", inline: "nearest" });
    }

    function stepTabSearchResultTab(direction) {
      const groups = tabSearchSnapshot?.groups ?? [];
      if (groups.length < 2) return false;
      const current = groups.findIndex(({ tab }) => tab.id === tabSearchResultTabId);
      const index = (Math.max(0, current) + direction + groups.length) % groups.length;
      tabSearchPanelOpen = true;
      selectTabSearchResultTab(index);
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

    function moveTabSearch(direction, { keepPanelOpen = false } = {}) {
      if (!deps.getEditor()) return;
      refreshTabSearch();
      const total = tabSearchMatches.length;
      if (!total) return;
      selectTabSearchMatch(logic.stepIndex(tabSearchIndex, total, direction), { keepPanelOpen });
    }

    function selectTabSearchMatch(index, { keepPanelOpen = false } = {}) {
      const match = tabSearchMatches[index];
      const editor = deps.getEditor();
      if (!editor || !match) return;
      const { tabId } = match;
      if (deps.getActiveTab()?.id !== tabId) deps.setActiveTab(tabId, { focus: false });
      const range = tabSearchRange(match);
      editor.setSelection(range);
      tabSearchIndex = index;
      tabSearchResultTabId = tabId;
      const group = tabSearchSnapshot.groups.find(({ tab }) => tab.id === tabId);
      tabSearchPage = logic.pageOfIndex(index, group);
      if (els.tabSearchPanel.contains(document.activeElement)) els.tabSearchInput.focus();
      tabSearchPanelOpen = keepPanelOpen;
      renderTabSearchCount();
      editor.revealRangeInCenter(range);
      if (keepPanelOpen) {
        els.tabSearchResults
          .querySelector('[aria-current="true"]')
          ?.scrollIntoView({ block: "nearest" });
      }
    }

    function setTabSearchPanelOpen(open) {
      tabSearchPanelOpen = open;
      renderTabSearchPanel();
      if (open) {
        els.tabSearchResultTabs.querySelector('[aria-selected="true"]')
          ?.scrollIntoView({ block: "nearest", inline: "nearest" });
        els.tabSearchResults.querySelector('[aria-current="true"]')?.scrollIntoView({ block: "nearest" });
      }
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
      els.toggleTabSearchResults.addEventListener("click", () => {
        setTabSearchPanelOpen(!tabSearchPanelOpen);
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
        moveTabSearch(1);
      });
      els.tabSearchPrev.addEventListener("click", () => moveTabSearch(-1));
      els.tabSearchResultTabs.addEventListener("click", (event) => {
        const target = event.target;
        if (!(target instanceof Element)) return;
        const tab = target.closest("button[data-result-tab-index]");
        if (tab) selectTabSearchResultTab(Number(tab.dataset.resultTabIndex));
      });
      els.tabSearchResultTabs.addEventListener("keydown", (event) => {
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
        selectTabSearchResultTab(positions[event.key], { focus: true });
      });
      els.tabSearchResults.addEventListener("click", (event) => {
        const target = event.target;
        if (!(target instanceof Element)) return;
        const result = target.closest("button[data-result-index]");
        if (result) selectTabSearchMatch(Number(result.dataset.resultIndex));
      });
      for (const [button, direction] of [[els.tabSearchPagePrev, -1], [els.tabSearchPageNext, 1]]) {
        button.addEventListener("click", () => {
          if (button.getAttribute("aria-disabled") === "true") return;
          tabSearchPage += direction;
          renderTabSearchPanel();
        });
      }
      els.tabSearch.addEventListener("keydown", (event) => {
        if (deps.isImeKey(event)) return;
        if (event.key === "Escape") {
          event.preventDefault();
          setTabSearchOpen(false);
        } else if (event.key === "Enter" && event.target === els.tabSearchInput) {
          event.preventDefault();
          moveTabSearch(event.shiftKey ? -1 : 1);
        } else if (
          (event.key === "ArrowDown" || event.key === "ArrowUp") &&
          event.target === els.tabSearchInput &&
          noAltMod(event)
        ) {
          event.preventDefault();
          moveTabSearch(event.key === "ArrowDown" ? 1 : -1, { keepPanelOpen: true });
        } else if (
          // 検索欄では ← / → は文字カーソルを動かす。結果の行にいるときだけタブを替える
          (event.key === "ArrowLeft" || event.key === "ArrowRight") &&
          noAltMod(event) &&
          event.target instanceof Element &&
          event.target.closest(".tab-search-result")
        ) {
          if (stepTabSearchResultTab(event.key === "ArrowRight" ? 1 : -1)) {
            event.preventDefault();
            els.tabSearchResults.querySelector(".tab-search-result")?.focus();
          }
        }
      });
    }

    // ⌘F / Ctrl+F は Monaco の検索ではなく、ヘッダーのタブ検索を開く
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
      } else {
        els.tabSearchInput.focus();
        els.tabSearchInput.select();
        if (els.tabSearchInput.value) setTabSearchPanelOpen(true);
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
