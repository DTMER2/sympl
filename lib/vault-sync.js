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
 * Exposes NT.vaultSync.{RECORD_KEY, readRecord, writeRecord, planStartup,
 * retryDelay}.
 */
(function (root) {
  "use strict";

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

  const api = { RECORD_KEY, readRecord, writeRecord, planStartup, retryDelay, normalizeRecord };
  const NT = (root.NT = root.NT || {});
  NT.vaultSync = api;
  if (typeof module === "object" && module.exports) module.exports = api;
})(globalThis);
