/* Saving YAML notes (format v2: one key per document).
 *
 *   notes.v2.index        = { docIds: string[], activeDocumentId }
 *   notes.v2.doc.<id>     = { id, title, createdAt, updatedAt, activeTabId, tabs }
 *
 * save compares against the last saved strings and writes only changed documents
 * and the index, in one set. Keys of deleted documents are removed.
 * The old format yamlNotes.v1 is not migrated; it is deleted on load (approved 2026-12-05). */
"use strict";

(() => {
  const { t } = globalThis.NT?.i18n ?? require("./i18n.js");
  const E =
    globalThis.NT?.AppError
      ? globalThis.NT
      : typeof require === "function"
        ? require("./errors.js")
        : null;
  if (!E) throw new Error(t("error.loadOrder", { file: "lib/errors.js" }));
  const storage =
    globalThis.NT?.storage ??
    (typeof require === "function" ? require("./storage.js") : null);
  if (!storage) throw new Error(t("error.loadOrder", { file: "lib/storage.js" }));

  const { ok, err, reportError } = E;

  const INDEX_KEY = "notes.v2.index";
  const DOC_PREFIX = "notes.v2.doc.";
  const LEGACY_KEY = "yamlNotes.v1";
  const OLD_STARTER = "# ここに YAML を書きます"; // i18n-ignore: marker to recognize content saved by the old version. Not shown on screen
  const DEFAULT_DOC_TITLE = t("doc.defaultTitle");
  const BOUNDARY = "notesStore";

  const docKey = (id) => `${DOC_PREFIX}${id}`;

  /* ---------- State normalization ---------- */

  const now = () => Date.now();

  function createId(prefix) {
    const random = globalThis.crypto?.randomUUID?.();
    const fallback = `${now().toString(36)}-${Math.random()
      .toString(36)
      .slice(2)}`;
    return `${prefix}-${random ?? fallback}`;
  }

  function safeNumber(value, fallback) {
    return Number.isFinite(value) ? value : fallback;
  }

  function createTab(number) {
    const timestamp = now();
    return {
      id: createId("tab"),
      title: t("tab.defaultTitle", { number }),
      content: "",
      createdAt: timestamp,
      updatedAt: timestamp,
    };
  }

  function normalizeTabs(rawTabs) {
    const tabs = [];
    const seenTabIds = new Set();
    for (let index = 0; index < rawTabs.length; index += 1) {
      const rawTab = rawTabs[index];
      if (!rawTab || typeof rawTab !== "object") continue;

      const tabId =
        typeof rawTab.id === "string" && rawTab.id ? rawTab.id : createId("tab");
      if (seenTabIds.has(tabId)) continue;
      seenTabIds.add(tabId);

      const createdAt = safeNumber(rawTab.createdAt, now());
      tabs.push({
        id: tabId,
        title:
          typeof rawTab.title === "string" && rawTab.title.trim()
            ? rawTab.title
            : t("tab.defaultTitle", { number: index + 1 }),
        content:
          typeof rawTab.content === "string" &&
          rawTab.content.trim() !== OLD_STARTER
            ? rawTab.content
            : "",
        createdAt,
        updatedAt: safeNumber(rawTab.updatedAt, createdAt),
      });
    }
    if (tabs.length === 0) tabs.push(createTab(1));
    return tabs;
  }

  function normalizeDocument(rawDocument, documentId) {
    const tabs = normalizeTabs(Array.isArray(rawDocument.tabs) ? rawDocument.tabs : []);
    const createdAt = safeNumber(rawDocument.createdAt, now());
    const activeTabId = tabs.some((tab) => tab.id === rawDocument.activeTabId)
      ? rawDocument.activeTabId
      : tabs[0].id;
    return {
      id: documentId,
      title:
        typeof rawDocument.title === "string" && rawDocument.title.trim()
          ? rawDocument.title
          : DEFAULT_DOC_TITLE,
      tabs,
      activeTabId,
      createdAt,
      updatedAt: safeNumber(rawDocument.updatedAt, createdAt),
    };
  }

  function normalizeState(value) {
    const source = value && typeof value === "object" ? value : {};
    const documents = [];
    const seenDocumentIds = new Set();

    for (const rawDocument of Array.isArray(source.documents) ? source.documents : []) {
      if (!rawDocument || typeof rawDocument !== "object") continue;
      const documentId =
        typeof rawDocument.id === "string" && rawDocument.id
          ? rawDocument.id
          : createId("doc");
      if (seenDocumentIds.has(documentId)) continue;
      seenDocumentIds.add(documentId);
      documents.push(normalizeDocument(rawDocument, documentId));
    }

    let activeDocumentId =
      typeof source.activeDocumentId === "string" ? source.activeDocumentId : null;
    if (!documents.some((doc) => doc.id === activeDocumentId)) {
      activeDocumentId = null;
    }

    return { documents, activeDocumentId };
  }

  /* ---------- Last saved content ---------- */

  // docId → JSON string last set successfully (or loaded)
  const savedDocStrings = new Map();
  let savedIndexString = null;
  // Keys whose remove failed. They are removed again on the next save
  const pendingRemovals = new Set();

  function copyForStorage(json) {
    return JSON.parse(json);
  }

  /* ---------- load ---------- */

  // Whether the JSON values are equal, ignoring key order
  function sameValue(a, b) {
    if (a === b) return true;
    if (typeof a !== "object" || typeof b !== "object" || a === null || b === null) {
      return false;
    }
    if (Array.isArray(a) !== Array.isArray(b)) return false;
    const keysA = Object.keys(a);
    const keysB = Object.keys(b);
    if (keysA.length !== keysB.length) return false;
    return keysA.every((key) => Object.hasOwn(b, key) && sameValue(a[key], b[key]));
  }

  async function removeLegacy() {
    const removed = await storage.remove([LEGACY_KEY]);
    if (!removed.ok) {
      reportError(removed.error, { boundary: `${BOUNDARY}.legacy`, level: "warn" });
    }
  }

  async function load() {
    // The ids in the index are not known yet, so read everything with one get
    const read = await storage.get(null);
    if (!read.ok) return err(read.error);
    const values = read.value || {};

    if (LEGACY_KEY in values) await removeLegacy();

    const index = values[INDEX_KEY];
    const indexedIds =
      index && typeof index === "object" && Array.isArray(index.docIds)
        ? index.docIds.filter((id) => typeof id === "string")
        : [];
    // Keys of documents not in any index (an old tab overwrote the index,
    // a set actually succeeded, a remove was left over, etc.) are not deleted but
    // appended at the end. The index changes, so they are written into it on the next save.
    const indexed = new Set(indexedIds);
    const orphanIds = Object.keys(values)
      .filter((key) => key.startsWith(DOC_PREFIX))
      .map((key) => key.slice(DOC_PREFIX.length))
      .filter((id) => id && !indexed.has(id))
      .sort();
    const docIds = [...indexedIds, ...orphanIds];
    const rawDocuments = docIds.map((id) => values[docKey(id)]).filter(Boolean);
    const state = normalizeState({
      documents: rawDocuments,
      activeDocumentId: index?.activeDocumentId,
    });

    // Only documents unchanged by normalization count as saved.
    // Changed ones (filled-in ids, titles, etc.) are rewritten on the next save.
    savedDocStrings.clear();
    const rawById = new Map(
      rawDocuments
        .filter((raw) => typeof raw === "object" && typeof raw.id === "string")
        .map((raw) => [raw.id, raw])
    );
    for (const doc of state.documents) {
      if (sameValue(rawById.get(doc.id), doc)) {
        savedDocStrings.set(doc.id, JSON.stringify(doc));
      }
    }
    const indexString = JSON.stringify({
      docIds: state.documents.map((doc) => doc.id),
      activeDocumentId: state.activeDocumentId,
    });
    savedIndexString = sameValue(index, JSON.parse(indexString)) ? indexString : null;

    return ok(state);
  }

  /* ---------- save ---------- */

  async function flushRemovals(keys) {
    if (!keys.length) return;
    const removed = await storage.remove(keys);
    if (removed.ok) {
      for (const key of keys) pendingRemovals.delete(key);
      return;
    }
    // The data is already out of the index, so the save counts as successful. Remaining keys are removed next time
    for (const key of keys) pendingRemovals.add(key);
    reportError(removed.error, { boundary: `${BOUNDARY}.remove`, level: "warn" });
  }

  async function save(state) {
    const documents = Array.isArray(state?.documents) ? state.documents : [];
    const items = {};
    const changed = new Map();

    for (const doc of documents) {
      const json = JSON.stringify(doc);
      if (savedDocStrings.get(doc.id) !== json) {
        changed.set(doc.id, json);
        items[docKey(doc.id)] = copyForStorage(json);
      }
    }

    const indexString = JSON.stringify({
      docIds: documents.map((doc) => doc.id),
      activeDocumentId: state?.activeDocumentId ?? null,
    });
    if (changed.size > 0 || indexString !== savedIndexString) {
      items[INDEX_KEY] = copyForStorage(indexString);
    }

    const liveIds = new Set(documents.map((doc) => doc.id));
    const deletedIds = [...savedDocStrings.keys()].filter((id) => !liveIds.has(id));

    if (Object.keys(items).length > 0) {
      const written = await storage.set(items);
      if (!written.ok) return err(written.error);
      for (const [id, json] of changed) savedDocStrings.set(id, json);
      savedIndexString = indexString;
    }

    for (const id of deletedIds) {
      savedDocStrings.delete(id);
      pendingRemovals.add(docKey(id));
    }
    // Keys written this time (currently live) are not removed even if an earlier removal failed
    for (const id of liveIds) pendingRemovals.delete(docKey(id));
    await flushRemovals([...pendingRemovals]);

    return ok({ written: changed.size });
  }

  const api = {
    INDEX_KEY,
    DOC_PREFIX,
    LEGACY_KEY,
    DEFAULT_DOC_TITLE,
    load,
    save,
    normalizeState,
    createId,
    createTab,
  };

  globalThis.NT = Object.assign(globalThis.NT || {}, { notesStore: api });
  if (typeof module === "object") module.exports = api;
})();
