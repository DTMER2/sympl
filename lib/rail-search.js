/*
 * Drawer search decisions. Normalize the query with NFKC, no surrounding
 * spaces and lower case, then filter by whether it is part of a document or
 * tab title. When a tab title matches, return only the matching tabs; when
 * only the document title matches, return every tab.
 * Pass the query through normalize before giving it to match.
 *
 * Classic script, no dependencies.
 * NT.railSearch.{normalize, match}
 *   normalize(text): normalize the query
 *   match(doc, query): { visible, showMatches, tabs }
 *     doc: { title, tabs: [{ id, title, ... }] }
 */
(function (root) {
  "use strict";

  function normalize(text) {
    return text.normalize("NFKC").trim().toLowerCase();
  }

  function match(doc, query) {
    const titleMatches = normalize(doc.title).includes(query);
    const matchingTabs = query
      ? doc.tabs.filter((tab) => normalize(tab.title).includes(query))
      : [];
    return {
      visible: titleMatches || matchingTabs.length > 0,
      showMatches: matchingTabs.length > 0,
      tabs: matchingTabs.length ? matchingTabs : doc.tabs,
    };
  }

  const api = { normalize, match };
  const NT = (root.NT = root.NT || {});
  NT.railSearch = api;
  if (typeof module === "object" && module.exports) module.exports = api;
})(globalThis);
