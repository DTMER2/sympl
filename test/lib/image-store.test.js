"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const images = require("../../lib/image-store.js");
const { AppError } = require("../../lib/errors.js");

const {
  IMAGE_DEFAULT_WIDTH,
  createImageId,
  scanImageReferences,
  findImageReference,
  imageReferenceKey,
  zoneSignature,
  clampImageWidth,
  fitImageSize,
  displayWidth,
  imageWidthEdit,
  base64ToBlob,
  blobToBase64,
} = images;

/* ---------- Fakes ---------- */

// Replace only IndexedDB's open / transaction / put / get with a Map
function fakeIndexedDB({ failOpen = false, abortRead = false } = {}) {
  const rows = new Map();
  const opened = { count: 0 };
  const later = (fn) => setTimeout(fn, 0);
  const db = {
    objectStoreNames: { contains: () => true },
    transaction() {
      const transaction = {
        objectStore: () => ({
          put(record) {
            rows.set(record.id, record);
            later(() => transaction.oncomplete?.());
          },
          get(id) {
            const request = {};
            later(() => {
              if (abortRead) {
                transaction.error = null;
                transaction.onabort?.();
                return;
              }
              request.result = rows.get(id);
              request.onsuccess?.();
            });
            return request;
          },
        }),
      };
      return transaction;
    },
  };
  return {
    rows,
    opened,
    open() {
      opened.count += 1;
      const request = {};
      later(() => {
        if (failOpen) {
          request.error = new Error("open failed");
          request.onerror?.();
          return;
        }
        request.result = db;
        request.onsuccess?.();
      });
      return request;
    },
  };
}

function fakeVault({ available = true, images: stored = {}, failGet = null, failSave = null } = {}) {
  const saved = [];
  return {
    saved,
    getCalls: [],
    isAvailable: () => available,
    async getImage(id) {
      this.getCalls.push(id);
      if (failGet) return { ok: false, error: failGet };
      if (!(id in stored)) {
        return { ok: false, error: new AppError("PROTOCOL", "no image", { hostCode: "NOT_FOUND" }) };
      }
      return { ok: true, value: stored[id] };
    },
    async saveImage(image) {
      if (failSave) return { ok: false, error: failSave };
      saved.push(image);
      return { ok: true, value: {} };
    },
  };
}

function makeStore(options = {}) {
  const reports = [];
  const idb = options.idb ?? fakeIndexedDB();
  const store = images.create({
    vaultClient: options.vaultClient,
    now: () => 1000,
    getIndexedDB: () => idb,
    report: (error, opts) => reports.push({ error, opts }),
  });
  return { store, reports, idb };
}

const pngBase64 = Buffer.from([137, 80, 78, 71, 1, 2, 3]).toString("base64");

/* ---------- Pure helpers ---------- */

test("createImageId uses 12 hex chars of randomUUID", () => {
  const id = createImageId({ randomUUID: () => "12345678-9abc-def0-1234-567890abcdef" });
  assert.equal(id, "img-123456789abc");
});

test("createImageId falls back to Math.random without crypto", () => {
  assert.match(createImageId(null), /^img-[a-z0-9]{1,12}$/);
});

test("scanImageReferences finds reference lines with 1-based line numbers", () => {
  const lines = [
    "title: a",
    "# yaml-image://img-abc?w=300",
    "  #  yaml-image://img_2",
    "text # yaml-image://not-a-reference",
    "# yaml-image://img-zero?w=0",
  ];
  assert.deepEqual(scanImageReferences(lines), [
    { lineNumber: 2, id: "img-abc", width: 300 },
    { lineNumber: 3, id: "img_2", width: IMAGE_DEFAULT_WIDTH },
    { lineNumber: 5, id: "img-zero", width: IMAGE_DEFAULT_WIDTH },
  ]);
  assert.deepEqual(scanImageReferences([]), []);
});

test("findImageReference prefers the same line, else the first with the id", () => {
  const references = [
    { lineNumber: 2, id: "a", width: 1 },
    { lineNumber: 5, id: "b", width: 1 },
    { lineNumber: 9, id: "a", width: 1 },
  ];
  assert.equal(findImageReference(references, { lineNumber: 9, id: "a" }).lineNumber, 9);
  assert.equal(findImageReference(references, { lineNumber: 4, id: "a" }).lineNumber, 2);
  assert.equal(findImageReference(references, { lineNumber: 2, id: "c" }), undefined);
});

test("imageReferenceKey and zoneSignature", () => {
  const references = [
    { lineNumber: 2, id: "a", width: 300 },
    { lineNumber: 4, id: "b", width: 640 },
  ];
  assert.equal(imageReferenceKey(references[0]), "2:a");
  assert.equal(zoneSignature(800, references), "800|2:a:300|4:b:640");
  assert.equal(zoneSignature(800, []), "800|");
});

test("clampImageWidth keeps the width between the minimum and the content width", () => {
  assert.equal(clampImageWidth(50, 1000), 120);
  assert.equal(clampImageWidth(300.4, 1000), 300);
  assert.equal(clampImageWidth(2000, 1000), 984);
  assert.equal(clampImageWidth(500, 10), 1);
});

test("fitImageSize shrinks the longest side to 2000 and asks for conversion", () => {
  assert.deepEqual(fitImageSize(4000, 1000, "image/png"), {
    width: 2000,
    height: 500,
    needsConversion: true,
  });
  assert.deepEqual(fitImageSize(800, 600, "image/png"), {
    width: 800,
    height: 600,
    needsConversion: false,
  });
  assert.equal(fitImageSize(800, 600, "image/gif").needsConversion, true);
  assert.deepEqual(fitImageSize(10000, 1, "image/webp"), {
    width: 2000,
    height: 1,
    needsConversion: true,
  });
});

test("displayWidth is between 120 and 640", () => {
  assert.equal(displayWidth(0), 640);
  assert.equal(displayWidth(50), 120);
  assert.equal(displayWidth(300), 300);
  assert.equal(displayWidth(3000), 640);
});

test("imageWidthEdit replaces the reference with the new width", () => {
  assert.deepEqual(imageWidthEdit("# yaml-image://img-a?w=300", "img-a", 412.6), {
    startColumn: 3,
    endColumn: 27,
    text: "yaml-image://img-a?w=413",
  });
  assert.deepEqual(imageWidthEdit("  # yaml-image://img-a", "img-a", 10), {
    startColumn: 5,
    endColumn: 23,
    text: "yaml-image://img-a?w=120",
  });
  assert.equal(imageWidthEdit("# yaml-image://img-b?w=300", "img-a", 300), null);
  // The id is not treated as a regular expression
  assert.equal(imageWidthEdit("# yaml-image://imgxa", "img.a", 300), null);
});

test("base64ToBlob and blobToBase64 round-trip", async () => {
  const blob = base64ToBlob(pngBase64, "image/png");
  assert.equal(blob.type, "image/png");
  assert.equal(blob.size, 7);
  assert.equal(await blobToBase64(blob), pngBase64);
  assert.equal(base64ToBlob(pngBase64).type, "image/png");
});

test("blobToBase64 handles data larger than one chunk", async () => {
  const bytes = new Uint8Array(0x8000 * 2 + 5).map((_, index) => index % 251);
  const encoded = await blobToBase64(new Blob([bytes]));
  assert.equal(encoded, Buffer.from(bytes).toString("base64"));
});

/* ---------- IndexedDB ---------- */

test("putImageRecord and readImageRecord return Results", async () => {
  const { store, idb } = makeStore();
  const record = { id: "img-1", blob: new Blob(["x"]), width: 1, height: 1 };
  assert.deepEqual(await store.putImageRecord(record), { ok: true, value: undefined });
  assert.deepEqual(await store.readImageRecord("img-1"), { ok: true, value: record });
  assert.deepEqual(await store.readImageRecord("img-none"), { ok: true, value: null });
  assert.equal(idb.opened.count, 1);
});

test("IndexedDB failures are STORAGE_WRITE / STORAGE_READ and the open is retried", async () => {
  const { store, idb } = makeStore({ idb: fakeIndexedDB({ failOpen: true }) });
  const put = await store.putImageRecord({ id: "img-1" });
  assert.equal(put.ok, false);
  assert.equal(put.error.code, "STORAGE_WRITE");
  assert.equal(put.error.boundary, "editor.images");
  const read = await store.readImageRecord("img-1");
  assert.equal(read.error.code, "STORAGE_READ");
  assert.equal(idb.opened.count, 2);
});

test("a read aborted without an error is STORAGE_READ", async () => {
  const { store } = makeStore({ idb: fakeIndexedDB({ abortRead: true }) });
  const read = await store.readImageRecord("img-1");
  assert.equal(read.ok, false);
  assert.equal(read.error.code, "STORAGE_READ");
  assert.equal(read.error.message, "画像の読み込みが中断されました");
});

test("without IndexedDB the store reports STORAGE_READ", async () => {
  const reports = [];
  const store = images.create({ getIndexedDB: () => undefined, report: (e) => reports.push(e) });
  assert.equal(await store.loadImageRecord("img-1"), null);
  assert.equal(reports.length, 1);
  assert.equal(reports[0].code, "STORAGE_READ");
});

/* ---------- Loading ---------- */

test("loadImageRecord reads IndexedDB once and then the cache", async () => {
  const { store, idb } = makeStore({ vaultClient: fakeVault() });
  const record = { id: "img-1", blob: new Blob(["x"]) };
  idb.rows.set("img-1", record);
  assert.equal(await store.loadImageRecord("img-1"), record);
  idb.rows.delete("img-1");
  assert.equal(await store.loadImageRecord("img-1"), record);
});

test("loadImageRecord falls back to the folder and caches the record", async () => {
  const vault = fakeVault({
    images: { "img-2": { data: pngBase64, type: "image/png", width: 30, height: 20, createdAt: 5 } },
  });
  const { store, reports } = makeStore({ vaultClient: vault });
  const record = await store.loadImageRecord("img-2");
  assert.equal(record.id, "img-2");
  assert.equal(record.width, 30);
  assert.equal(record.height, 20);
  assert.equal(record.type, "image/png");
  assert.equal(record.createdAt, 5);
  assert.equal(await blobToBase64(record.blob), pngBase64);
  assert.equal(await store.loadImageRecord("img-2"), record);
  assert.deepEqual(vault.getCalls, ["img-2"]);
  assert.equal(reports.length, 0);
});

test("folder record defaults", async () => {
  const vault = fakeVault({ images: { "img-3": { data: pngBase64 } } });
  const { store } = makeStore({ vaultClient: vault });
  const record = await store.loadImageRecord("img-3");
  assert.equal(record.width, IMAGE_DEFAULT_WIDTH);
  assert.equal(record.height, 480);
  assert.equal(record.type, "image/png");
  assert.equal(record.createdAt, 1000);
});

test("an image missing from the folder (NOT_FOUND) is no image and not reported", async () => {
  const { store, reports } = makeStore({ vaultClient: fakeVault() });
  assert.equal(await store.loadImageRecord("img-none"), null);
  assert.equal(reports.length, 0);
});

test("a folder record without data is no image", async () => {
  const { store, reports } = makeStore({ vaultClient: fakeVault({ images: { "img-4": {} } }) });
  assert.equal(await store.loadImageRecord("img-4"), null);
  assert.equal(reports.length, 0);
});

test("other folder errors are reported as STORAGE_READ warnings", async () => {
  const failGet = new AppError("HOST_UNAVAILABLE", "down");
  const { store, reports } = makeStore({ vaultClient: fakeVault({ failGet }) });
  assert.equal(await store.loadImageRecord("img-5"), null);
  assert.equal(reports.length, 1);
  assert.equal(reports[0].error, failGet);
  assert.equal(reports[0].error.boundary, "editor.images");
  assert.deepEqual(reports[0].opts, { level: "warn" });
});

test("without a folder, a missing image is null", async () => {
  const vault = fakeVault({ available: false });
  const { store } = makeStore({ vaultClient: vault });
  assert.equal(await store.loadImageRecord("img-6"), null);
  assert.deepEqual(vault.getCalls, []);
  const { store: noClient } = makeStore();
  assert.equal(await noClient.loadImageRecord("img-6"), null);
});

test("an IndexedDB read failure is reported and the folder is tried", async () => {
  const vault = fakeVault({ images: { "img-7": { data: pngBase64 } } });
  const { store, reports } = makeStore({
    vaultClient: vault,
    idb: fakeIndexedDB({ failOpen: true }),
  });
  const record = await store.loadImageRecord("img-7");
  assert.equal(record.id, "img-7");
  assert.equal(reports.length, 1);
  assert.equal(reports[0].error.code, "STORAGE_READ");
  assert.deepEqual(reports[0].opts, { level: "warn" });
});

/* ---------- Saving ---------- */

test("addImage saves to IndexedDB, the cache and the folder", async () => {
  const vault = fakeVault();
  const { store, idb } = makeStore({ vaultClient: vault });
  const blob = base64ToBlob(pngBase64, "image/png");
  const added = await store.addImage({ blob, width: 900, height: 300, type: "image/png" });
  assert.match(added.id, /^img-/);
  assert.deepEqual(added, { id: added.id, width: 900, height: 300, displayWidth: 640 });
  const row = idb.rows.get(added.id);
  assert.deepEqual(row, { id: added.id, blob, width: 900, height: 300, type: "image/png", createdAt: 1000 });
  idb.rows.clear();
  assert.equal(await store.loadImageRecord(added.id), row);
  assert.deepEqual(vault.saved, [
    { id: added.id, data: pngBase64, mimeType: "image/png", width: 900, height: 300 },
  ]);
});

test("addImage throws the AppError when the browser save fails", async () => {
  const vault = fakeVault();
  const { store } = makeStore({ vaultClient: vault, idb: fakeIndexedDB({ failOpen: true }) });
  await assert.rejects(
    store.addImage({ blob: new Blob(["x"]), width: 1, height: 1, type: "image/png" }),
    (error) => error instanceof AppError && error.code === "STORAGE_WRITE"
  );
  assert.deepEqual(vault.saved, []);
});

test("a folder save failure is reported and the image is still added", async () => {
  const failSave = new AppError("HOST_UNAVAILABLE", "down");
  const { store, reports } = makeStore({ vaultClient: fakeVault({ failSave }) });
  const added = await store.addImage({ blob: new Blob(["x"]), width: 1, height: 1, type: "image/png" });
  assert.equal(added.displayWidth, 120);
  assert.equal(reports.length, 1);
  assert.equal(reports[0].error.code, "HOST_UNAVAILABLE");
  assert.deepEqual(reports[0].opts, { level: "warn" });
});
