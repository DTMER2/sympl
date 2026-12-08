/*
 * Keeping the notes safe when the folder (sympl-host's vault) cannot be
 * written. The browser keeps a copy of the notes (lib/notes-store.js) and a
 * record of how that copy stands against the folder:
 *
 *   notes.v2.vaultSync = { root, hashes, docIds, unsynced, at }
 *
 * - After every save to or load from the folder, the copy is the folder's
 *   notes (unsynced: false); hashes and docIds are the folder's, the base for
 *   the next save's conflict check.
 * - When a save to the folder fails, the notes go to the copy instead
 *   (unsynced: true) and hashes / docIds stay the folder's last known ones,
 *   so the edits are sent with the usual conflict check once it connects.
 * - The record's existence also says the folder has been used: when the
 *   folder is unreachable at start, the copy is opened, not the notes the
 *   browser had before the folder was connected.
 *
 * Classic script, after lib/errors.js and lib/storage.js.
 * Also holds the pure decisions of applying a folder save result to the
 * notes (knownHashes, applySaveResult); the editor applies the effects
 * (Monaco models, UI) itself.
 *
 * Exposes NT.vaultSync.{RECORD_KEY, readRecord, writeRecord, planStartup,
 * retryDelay, knownHashes, applySaveResult}.
 */
(function (root) {
  "use strict";
  const { t } = root.NT?.i18n ?? require("./i18n.js");

  const RECORD_KEY = "notes.v2.vaultSync";
  const RETRY_DELAYS = [5000, 15000, 60000];
  const RETRY_LATER = 180000;

  const isObject = (value) => Boolean(value) && typeof value === "object" && !Array.isArray(value);

  function normalizeRecord(value) {
    if (!isObject(value) || typeof value.root !== "string") return null;
    return {
      root: value.root,
      hashes: isObject(value.hashes) ? value.hashes : {},
      docIds: Array.isArray(value.docIds) ? value.docIds.filter((id) => typeof id === "string") : [],
      unsynced: value.unsynced === true,
      at: Number.isFinite(value.at) ? value.at : 0,
    };
  }

  /** Result<record | null>. */
  async function readRecord(storage) {
    const read = await storage.get([RECORD_KEY]);
    if (!read.ok) return read;
    return { ok: true, value: normalizeRecord(read.value?.[RECORD_KEY]) };
  }

  /** Result<undefined>. */
  function writeRecord(storage, { root: vaultRoot, hashes, docIds, unsynced }, now = Date.now()) {
    return storage.set({
      [RECORD_KEY]: {
        root: vaultRoot,
        hashes: { ...(hashes || {}) },
        docIds: [...(docIds || [])],
        unsynced: Boolean(unsynced),
        at: now,
      },
    });
  }

  /**
   * What to open at start.
   *   vault:  null when the folder is unreachable, else { state, hashes, docIds, root }
   *   mirror: the browser's notes (normalized state)
   *   record: the sync record, or null
   * Returns { use, hashes, docIds, dirty }:
   *   use "vault"   … the folder's notes
   *   use "mirror"  … the browser's copy; dirty: it has edits the folder lacks
   *   use "import"  … the folder is empty and was never used: move the
   *                   browser's notes into it (first connection)
   *   use "browser" … no folder, never used one: the browser's notes
   */
  function planStartup({ vault, mirror, record }) {
    const mirrorHasNotes = (mirror?.documents?.length ?? 0) > 0;
    if (!vault) {
      if (!record) return { use: "browser", hashes: {}, docIds: [], dirty: false };
      return { use: "mirror", hashes: record.hashes, docIds: record.docIds, dirty: record.unsynced };
    }
    if (record?.unsynced && record.root === vault.root && mirrorHasNotes) {
      return { use: "mirror", hashes: record.hashes, docIds: record.docIds, dirty: true };
    }
    if (!record && vault.state.documents.length === 0 && mirrorHasNotes) {
      return { use: "import", hashes: {}, docIds: [], dirty: false };
    }
    return { use: "vault", hashes: vault.hashes, docIds: vault.docIds, dirty: false };
  }

  /** Wait before the attempt-th retry (0-based) to reach the folder. */
  function retryDelay(attempt) {
    return RETRY_DELAYS[attempt] ?? RETRY_LATER;
  }

  /** エディタが知らないタブ（AI が追加したもの）の hash を除いた新しい hashes。 */
  function knownHashes(state, hashes) {
    const known = new Set((state?.documents || []).flatMap((doc) => doc.tabs.map((tab) => tab.id)));
    const out = {};
    for (const [tabId, hash] of Object.entries(hashes || {})) {
      if (known.has(tabId)) out[tabId] = hash;
    }
    return out;
  }

  function findTab(state, tabId) {
    for (const doc of state.documents) {
      const tab = doc.tabs.find((candidate) => candidate.id === tabId);
      if (tab) return { doc, tab };
    }
    return null;
  }

  /**
   * フォルダへの保存結果をノートに反映する。state と hashes をその場で書き換え、
   * エディタが Monaco とUIに反映するための結果を返す。
   *   createId(prefix) / now() は呼び出し側から渡す。
   * 戻り値 { changed, conflictCount, contentChanged, disposedTabIds }
   *   conflictCount … result.conflicts の件数（反映できなかった分も含む）
   *   contentChanged … フォルダの内容に置き換えたタブ id
   *   disposedTabIds … state から消えたタブ id
   */
  function applySaveResult(state, hashes, result, { createId, now }) {
    const effects = { changed: false, conflictCount: 0, contentChanged: [], disposedTabIds: [] };
    if (!isObject(result)) return effects;

    const list = (value) => (Array.isArray(value) ? value : []);
    const updated = list(result.updated);
    const conflicts = list(result.conflicts);
    const removed = list(result.removed);
    const removedDocuments = list(result.removedDocuments);
    effects.conflictCount = conflicts.length;

    const latestDocumentId = () =>
      [...state.documents].sort((a, b) => b.updatedAt - a.updatedAt)[0]?.id ?? null;

    const setContent = (tab, content, hash) => {
      tab.content = content;
      tab.updatedAt = now();
      if (hash) hashes[tab.id] = hash;
      effects.contentChanged.push(tab.id);
    };

    for (const entry of updated) {
      const found = findTab(state, entry.tabId);
      if (!found) continue;
      if (found.tab.content !== entry.content) {
        setContent(found.tab, entry.content ?? "", entry.hash);
        effects.changed = true;
      } else if (entry.hash) {
        hashes[entry.tabId] = entry.hash;
      }
    }

    for (const entry of conflicts) {
      const found = findTab(state, entry.tabId);
      if (!found) continue;
      const { doc, tab } = found;
      const index = doc.tabs.findIndex((candidate) => candidate.id === tab.id);
      if (index < 0) continue;

      const copy = {
        id: createId("tab"),
        title: t("tab.conflictCopy", { title: tab.title }),
        content: tab.content,
        createdAt: now(),
        updatedAt: now(),
      };

      if (entry.deleted) {
        effects.disposedTabIds.push(tab.id);
        delete hashes[tab.id];
        doc.tabs.splice(index, 1, copy);
        if (doc.activeTabId === tab.id) doc.activeTabId = copy.id;
      } else {
        setContent(tab, entry.content ?? "", entry.hash);
        doc.tabs.splice(index + 1, 0, copy);
      }

      doc.updatedAt = now();
      effects.changed = true;
    }

    for (const tabId of removed) {
      const found = findTab(state, tabId);
      if (!found) continue;
      const { doc } = found;
      const index = doc.tabs.findIndex((tab) => tab.id === tabId);
      if (index < 0) continue;

      effects.disposedTabIds.push(tabId);
      doc.tabs.splice(index, 1);
      delete hashes[tabId];

      if (doc.tabs.length === 0) {
        const docIndex = state.documents.findIndex((candidate) => candidate.id === doc.id);
        if (docIndex >= 0) state.documents.splice(docIndex, 1);
        if (state.activeDocumentId === doc.id) state.activeDocumentId = latestDocumentId();
      } else if (doc.activeTabId === tabId) {
        doc.activeTabId = doc.tabs[Math.max(0, index - 1)]?.id ?? doc.tabs[0].id;
      }
      effects.changed = true;
    }

    for (const docId of removedDocuments) {
      const index = state.documents.findIndex((doc) => doc.id === docId);
      if (index < 0) continue;
      const [doc] = state.documents.splice(index, 1);
      for (const tab of doc.tabs) {
        effects.disposedTabIds.push(tab.id);
        delete hashes[tab.id];
      }
      if (state.activeDocumentId === docId) state.activeDocumentId = latestDocumentId();
      effects.changed = true;
    }

    return effects;
  }

  const api = { RECORD_KEY, readRecord, writeRecord, planStartup, retryDelay, normalizeRecord, knownHashes, applySaveResult };
  const NT = (root.NT = root.NT || {});
  NT.vaultSync = api;
  if (typeof module === "object" && module.exports) module.exports = api;
})(globalThis);
