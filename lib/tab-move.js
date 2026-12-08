/*
 * Moving tabs in the drawer (ui/rail-drag.js): one tab or several selected
 * ones, within a document or into another. The drawer shows the documents in
 * their usual order (latest update first); only tabs move.
 *
 * moveTabs(state, tabIds, targetDocId, beforeTabId, { createTab, now })
 *   puts the tabs, in the order of tabIds, before beforeTabId in the target
 *   document (at its end when beforeTabId is null or not there). A document
 *   left with no tab gets one empty tab, since an empty document cannot be
 *   saved. Every document whose tabs changed counts as updated and keeps its
 *   open tab if it is still there (else its first tab). The drawer lists the
 *   latest update first, so the target gets now() and the documents the tabs
 *   left get now() - 1: the target comes right above them.
 *   Returns { changed, movedIds, filledDocIds }.
 *
 * rangeBetween(order, anchorId, tabId): the ids of order from anchorId to
 *   tabId, both included (Shift+click). anchorId missing: just tabId.
 *
 * Classic script / CommonJS. Exposes NT.tabMove.{moveTabs, rangeBetween}.
 */
(function (root) {
  "use strict";

  function findTab(state, tabId) {
    for (const doc of state.documents) {
      const tab = doc.tabs.find((candidate) => candidate.id === tabId);
      if (tab) return tab;
    }
    return null;
  }

  function sameOrder(a, b) {
    return a.length === b.length && a.every((tab, index) => tab.id === b[index].id);
  }

  function moveTabs(state, tabIds, targetDocId, beforeTabId, { createTab, now }) {
    const none = { changed: false, movedIds: [], filledDocIds: [] };
    const target = state.documents.find((doc) => doc.id === targetDocId);
    if (!target) return none;

    const moving = [];
    for (const tabId of tabIds) {
      const tab = findTab(state, tabId);
      if (tab && !moving.includes(tab)) moving.push(tab);
    }
    if (moving.length === 0) return none;
    const movingIds = new Set(moving.map((tab) => tab.id));

    const rest = target.tabs.filter((tab) => !movingIds.has(tab.id));
    const at = beforeTabId ? rest.findIndex((tab) => tab.id === beforeTabId) : -1;
    const insertAt = at >= 0 ? at : rest.length;
    const nextTarget = [...rest.slice(0, insertAt), ...moving, ...rest.slice(insertAt)];

    let changed = false;
    const timestamp = now();
    for (const doc of state.documents) {
      const next = doc === target ? nextTarget : doc.tabs.filter((tab) => !movingIds.has(tab.id));
      if (sameOrder(next, doc.tabs)) continue;
      doc.tabs = next;
      doc.updatedAt = doc === target ? timestamp : timestamp - 1;
      changed = true;
    }
    if (!changed) return none;

    const filledDocIds = [];
    for (const doc of state.documents) {
      if (doc.tabs.length === 0) {
        doc.tabs.push(createTab(doc));
        filledDocIds.push(doc.id);
      }
      if (!doc.tabs.some((tab) => tab.id === doc.activeTabId)) {
        doc.activeTabId = doc.tabs[0].id;
      }
    }
    return { changed, movedIds: moving.map((tab) => tab.id), filledDocIds };
  }

  function rangeBetween(order, anchorId, tabId) {
    const to = order.indexOf(tabId);
    if (to < 0) return [];
    const from = order.indexOf(anchorId);
    if (from < 0) return [tabId];
    return order.slice(Math.min(from, to), Math.max(from, to) + 1);
  }

  const api = { moveTabs, rangeBetween };
  const NT = (root.NT = root.NT || {});
  NT.tabMove = api;
  if (typeof module === "object" && module.exports) module.exports = api;
})(globalThis);
