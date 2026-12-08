/*
 * Draws the drawer's list (documents and their tabs). Filter by the search
 * query, and open only the active document at first. Expansion memory lives
 * here and is not kept while searching (clearing the search returns to the
 * original expansion). Drawing is confined by NT.ui.boundary("editor.rail",
 * ...): on failure a fallback replaces the list. It touches the reorder drag
 * (ui/rail-drag.js) only by stopping it before a redraw and dropping gone
 * tabs from the selection.
 *
 * Dependencies come through create:
 *   els: { docList, railEmpty, docSearch }
 *   t (text), icon (builds an SVG from a name), relativeTime (update time)
 *   railDrag: the return value of NT.railDrag.create
 *   getState(): the current state ({ documents, activeDocumentId })
 *   sortedDocuments(): documents, latest update first
 *   isLoadFailed(): whether loading failed
 *   openDocument(docId, tabId?), openDocumentMenu(docId, anchor),
 *   openTabMenu(tabId, anchor, { vertical })
 *
 * Classic script. Exposes NT.rail.{create}. Needs NT.railSearch and NT.ui.
 */
(function (root) {
  "use strict";

  const NT = (root.NT = root.NT || {});

  function create({
    els,
    t,
    icon,
    relativeTime,
    railDrag,
    getState,
    sortedDocuments,
    isLoadFailed,
    openDocument,
    openDocumentMenu,
    openTabMenu,
  }) {
    // Take the document from a screen element (a fake document in tests)
    const dom = els.docList.ownerDocument || root.document;
    // Expansion memory. Not kept while searching
    const expansion = new Map();

    // Drawing is confined per region. Only the region that fails becomes a fallback
    function render() {
      return NT.ui.boundary("editor.rail", els.docList, renderContent, {
        onRetry: render,
      });
    }

    function renderContent() {
      // A redraw removes the grabbed row, so stop the drag with the original order
      railDrag.cancel();
      railDrag.prune(new Set(getState().documents.flatMap((doc) => doc.tabs.map((tab) => tab.id))));
      const query = NT.railSearch.normalize(els.docSearch.value);
      const fragment = dom.createDocumentFragment();
      const focused = focusWithin(els.docList);

      for (const doc of sortedDocuments()) {
        const result = NT.railSearch.match(doc, query);
        if (!result.visible) continue;
        const item = dom.createElement("li");
        item.className = "doc-item";
        item.dataset.railDocId = doc.id;

        const heading = dom.createElement("div");
        heading.className = "doc-item-heading";

        const disclosure = dom.createElement("button");
        disclosure.type = "button";
        disclosure.className = "icon-btn doc-disclosure";
        disclosure.dataset.railFocus = `disclosure-${doc.id}`;
        disclosure.setAttribute("aria-label", t("doc.tabsFor", { title: doc.title }));
        disclosure.append(icon("disclosure"));

        const children = dom.createElement("ul");
        children.className = "doc-children";
        children.id = `rail-tabs-${doc.id}`;
        const branch = dom.createElement("div");
        branch.className = "doc-branch";
        branch.append(children);
        disclosure.setAttribute("aria-controls", children.id);
        const setExpanded = (expanded) => {
          if (!expanded && branch.contains(dom.activeElement)) {
            disclosure.focus({ preventScroll: true });
          }
          disclosure.setAttribute("aria-expanded", String(expanded));
          branch.inert = !expanded;
          if (expanded) renderTabs(doc, children);
        };
        setExpanded(result.showMatches || (expansion.get(doc.id) ?? (doc.id === getState().activeDocumentId)));
        disclosure.addEventListener("click", () => {
          const expanded = branch.inert;
          if (!query) expansion.set(doc.id, expanded);
          setExpanded(expanded);
        });

        const button = dom.createElement("button");
        button.type = "button";
        button.className = "doc-row";
        button.dataset.docId = doc.id;
        button.dataset.railFocus = `doc-${doc.id}`;

        if (doc.id === getState().activeDocumentId) {
          button.setAttribute("aria-current", "true");
        }

        const iconWrap = dom.createElement("span");
        iconWrap.className = "doc-row-icon";
        iconWrap.append(icon("notebook"));

        const name = dom.createElement("span");
        name.className = "doc-name";
        const count = dom.createElement("span");
        count.className = "doc-count";
        count.setAttribute("aria-hidden", "true");

        button.append(iconWrap, name, count);
        button.addEventListener("click", () => openDocument(doc.id));

        const menuButton = dom.createElement("button");
        menuButton.type = "button";
        menuButton.className = "icon-btn doc-row-menu";
        menuButton.dataset.menuDocId = doc.id;
        menuButton.dataset.railFocus = `menu-${doc.id}`;
        menuButton.setAttribute("aria-haspopup", "menu");
        menuButton.setAttribute("aria-expanded", "false");
        menuButton.title = t("doc.actions");
        menuButton.append(icon("more"));
        menuButton.addEventListener("click", (event) => {
          event.stopPropagation();
          openDocumentMenu(doc.id, menuButton);
        });

        heading.append(disclosure, button, menuButton);
        item.append(heading, branch);
        updateDocRow(doc, button);
        fragment.append(item);
      }

      const empty = !fragment.firstChild;
      els.docList.replaceChildren(fragment);
      restoreFocus(els.docList, focused);

      if (empty) {
        els.railEmpty.hidden = false;
        els.railEmpty.textContent =
          isLoadFailed()
            ? t("rail.loadFailed")
            : getState().documents.length === 0
              ? t("rail.empty")
              : NT.ui.searchEmptyMessage(els.docSearch.value);
      } else {
        els.railEmpty.hidden = true;
      }
    }

    function focusWithin(list) {
      const focused = dom.activeElement;
      return list.contains(focused) ? focused.dataset.railFocus : null;
    }

    function restoreFocus(list, key) {
      if (!key) return;
      list.querySelector(`[data-rail-focus="${CSS.escape(key)}"]`)
        ?.focus({ preventScroll: true });
    }

    function renderTabs(doc, list) {
      const focused = focusWithin(list);
      const fragment = dom.createDocumentFragment();
      const { tabs } = NT.railSearch.match(doc, NT.railSearch.normalize(els.docSearch.value));
      for (const tab of tabs) {
        const item = dom.createElement("li");
        item.className = "doc-tab-item";
        item.dataset.tabId = tab.id;
        const button = dom.createElement("button");
        button.type = "button";
        button.className = "doc-row doc-tab-row";
        button.dataset.railFocus = `rail-tab-${doc.id}-${tab.id}`;
        if (getState().activeDocumentId === doc.id && doc.activeTabId === tab.id) {
          button.setAttribute("aria-current", "page");
        }
        button.title = tab.title;
        const name = dom.createElement("span");
        name.className = "doc-name";
        name.textContent = tab.title;
        button.append(icon("note"), name);
        // Shift / ⌘ / Ctrl clicks select (ui/rail-drag.js); a plain click opens
        button.addEventListener("click", (event) => {
          if (railDrag.handleClick(event, tab.id)) return;
          openDocument(doc.id, tab.id);
        });
        button.addEventListener("keydown", (event) => railDrag.handleKeydown(event, tab.id));
        railDrag.decorate(item, button, tab.id);

        // The ⋮ in the same place as on a document row. Same actions as the tab strip's ⋮, in a vertical list
        const menuButton = dom.createElement("button");
        menuButton.type = "button";
        menuButton.className = "icon-btn doc-tab-menu";
        menuButton.dataset.railFocus = `rail-tab-menu-${doc.id}-${tab.id}`;
        menuButton.setAttribute("aria-haspopup", "menu");
        menuButton.setAttribute("aria-expanded", "false");
        menuButton.setAttribute("aria-label", t("tab.actionsFor", { title: tab.title }));
        menuButton.title = t("tab.actions");
        menuButton.append(icon("more"));
        menuButton.addEventListener("click", (event) => {
          event.stopPropagation();
          openTabMenu(tab.id, menuButton, { vertical: true });
        });

        item.append(button, menuButton);
        fragment.append(item);
      }
      list.replaceChildren(fragment);
      restoreFocus(list, focused);
    }

    // Redraw if that document's tabs are open in the drawer (from renderTabs in editor.js)
    function renderTabsOf(doc) {
      const list = dom.getElementById(`rail-tabs-${doc.id}`);
      if (list && !list.parentElement.inert) renderTabs(doc, list);
    }

    function updateDocRow(doc, row = els.docList.querySelector(`[data-doc-id="${CSS.escape(doc.id)}"]`)) {
      if (!row) return;

      row.querySelector(".doc-name").textContent = doc.title;
      row.querySelector(".doc-count").textContent = doc.tabs.length;
      row.setAttribute("aria-label", t("doc.rowLabel", { title: doc.title, count: doc.tabs.length }));
      row.title = `${doc.title}\n${relativeTime(doc.updatedAt)}`;
      row.previousElementSibling.setAttribute("aria-label", t("doc.tabsFor", { title: doc.title }));
      row.nextElementSibling.setAttribute("aria-label", t("doc.actionsFor", { title: doc.title }));
    }

    function refreshAfterRename(doc) {
      if (NT.railSearch.normalize(els.docSearch.value)) render();
      else updateDocRow(doc);
    }

    // Drop the expansion memory of a deleted document
    function forget(docId) {
      expansion.delete(docId);
    }

    return { render, renderTabsOf, updateDocRow, refreshAfterRename, forget };
  }

  const api = { create };
  NT.rail = api;
  if (typeof module === "object" && module.exports) module.exports = api;
})(globalThis);
