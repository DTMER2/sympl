/*
 * Decisions of the cross-tab search (no DOM, no Monaco): finding the matches
 * in every tab, grouping them by tab, paging a group, the count label, the
 * next / previous index, the decoration cap and the preview excerpt.
 * ui/tab-search.js applies the results to the page and to Monaco.
 *
 * Classic script, no dependencies.
 * Exposes NT.tabSearch.{PAGE_SIZE, DECORATION_LIMIT, escapeRegExp, sameSnapshot,
 * makeSnapshot, findMatches, relocate, pageCount, clampPage, pageOfIndex,
 * countLabel, stepIndex, highlightPlan, previewParts}.
 * (ui/tab-search.js adds create() to the same object.)
 */
(function (root) {
  "use strict";
  const { t } = root.NT?.i18n ?? require("./i18n.js");

  const PAGE_SIZE = 30;
  const DECORATION_LIMIT = 2000;

  function escapeRegExp(value) {
    return String(value).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  }

  // 前回のスナップショットと、検索語・タブの中身が同じか
  function sameSnapshot(snapshot, query, tabs) {
    return Boolean(
      snapshot && snapshot.query === query &&
      snapshot.tabs.length === tabs.length &&
      tabs.every((tab, i) =>
        tab.id === snapshot.tabs[i].id &&
        tab.title === snapshot.tabs[i].title &&
        tab.content === snapshot.tabs[i].content
      )
    );
  }

  function makeSnapshot(query, tabs) {
    return {
      query,
      tabs: tabs.map(({ id, title, content }) => ({ id, title, content })),
      groups: [],
    };
  }

  // snapshot.tabs の全タブから一致を探し、snapshot.groups にタブごとの範囲を入れる。
  // 各タブに lines を持たせる。返すのは一致の一覧（タブ順、行順、桁順）
  function findMatches(snapshot) {
    const matches = [];
    const query = snapshot.query;
    if (!query) return matches;
    const pattern = new RegExp(escapeRegExp(query), "giu");
    for (const tab of snapshot.tabs) {
      const start = matches.length;
      const lines = tab.content.split(/\r\n|\r|\n/);
      tab.lines = lines;
      for (let i = 0; i < lines.length; i++) {
        for (const match of lines[i].matchAll(pattern)) {
          matches.push({
            tabId: tab.id,
            tab,
            line: i + 1,
            column: match.index + 1,
            length: match[0].length,
          });
        }
      }
      if (matches.length > start) {
        snapshot.groups.push({ tab, start, end: matches.length });
      }
    }
    return matches;
  }

  // 選択中の一致が新しい一覧のどこにあるか。なければ -1
  function relocate(matches, previous) {
    return matches.findIndex(
      ({ tabId, line, column }) =>
        tabId === previous.tabId && line === previous.line && column === previous.column
    );
  }

  function pageCount(group, pageSize = PAGE_SIZE) {
    return Math.ceil((group.end - group.start) / pageSize);
  }

  function clampPage(page, count) {
    return Math.min(page, Math.max(0, count - 1));
  }

  // グループ内で index の一致がある頁
  function pageOfIndex(index, group, pageSize = PAGE_SIZE) {
    return Math.floor((index - group.start) / pageSize);
  }

  function countLabel(total, index, hasQuery) {
    return index >= 0 ? `${index + 1}/${total}` : hasQuery ? t("search.count", { count: total }) : "";
  }

  // 次へ / 前へ。選択がないときは先頭 / 末尾から
  function stepIndex(index, total, direction) {
    return index < 0
      ? (direction > 0 ? 0 : total - 1)
      : (index + direction + total) % total;
  }

  // 本文に付ける強調。選択中以外は上限まで、選択中は最後に 1 つ
  function highlightPlan(matches, selected, tabId, limit = DECORATION_LIMIT) {
    const plan = [];
    for (const match of matches) {
      if (match.tabId !== tabId || match === selected) continue;
      plan.push({ match, className: "tab-search-match" });
      if (plan.length >= limit) break;
    }
    if (selected?.tabId === tabId) {
      plan.push({ match: selected, className: "tab-search-match-current" });
    }
    return plan;
  }

  // 一致した行の抜粋。前 16 文字、後ろは開始から 88 文字まで
  function previewParts(text, column, length) {
    const start = column - 1;
    const excerptStart = Math.max(0, start - 16);
    const matchEnd = start + length;
    const excerptEnd = Math.min(text.length, start + 88);
    return {
      head: excerptStart ? "…" : "",
      before: text.slice(excerptStart, start),
      mark: text.slice(start, Math.min(matchEnd, excerptEnd)),
      after: text.slice(Math.min(matchEnd, excerptEnd), excerptEnd),
      tail: excerptEnd < text.length ? "…" : "",
    };
  }

  const api = {
    PAGE_SIZE, DECORATION_LIMIT, escapeRegExp, sameSnapshot, makeSnapshot,
    findMatches, relocate, pageCount, clampPage, pageOfIndex, countLabel,
    stepIndex, highlightPlan, previewParts,
  };
  const NT = (root.NT = root.NT || {});
  NT.tabSearch = Object.assign(NT.tabSearch || {}, api);
  if (typeof module === "object" && module.exports) module.exports = api;
})(globalThis);
