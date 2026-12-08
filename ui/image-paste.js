/*
 * Pasting image files into the editor: each file is resized (longest side
 * IMAGE_MAX_DIMENSION, canvas), saved by the image store and inserted as a
 * "# yaml-image://<id>?w=<width>" line at the cursor.
 *
 * Classic script, after lib/image-store.js. Used by ui/image-zones.js.
 * Exposes NT.imagePaste.create(deps), deps:
 *   store (NT.imageStore.create()), getEditor, getMonaco, getTabId,
 *   isReadOnly, runInBackground, showSnackbar,
 *   markEntering(ids) (the inserted images appear with motion),
 *   schedule(delay) (redraw the image zones).
 * Returns { handleImagePaste(event) }.
 */
(function (root) {
  "use strict";
  const { t } = root.NT?.i18n ?? require("../lib/i18n.js");

  const NT = (root.NT = root.NT || {});

  function create(deps) {
    const {
      store, getEditor, getMonaco, getTabId, isReadOnly,
      runInBackground, showSnackbar, markEntering, schedule, reportError,
    } = deps;
    const images = NT.imageStore;
    const { IMAGE_DEFAULT_WIDTH } = images;

    function readImageDimensions(file) {
      return new Promise((resolve, reject) => {
        const url = URL.createObjectURL(file);
        const image = new Image();
        image.onload = () => {
          resolve({
            width: image.naturalWidth || IMAGE_DEFAULT_WIDTH,
            height: image.naturalHeight || 480,
          });
          URL.revokeObjectURL(url);
        };
        image.onerror = () => {
          URL.revokeObjectURL(url);
          reject(new Error("Failed to read image"));
        };
        image.src = url;
      });
    }

    async function prepareImageFile(file) {
      let bitmap = null;
      try {
        bitmap = await createImageBitmap(file);
      } catch {
        bitmap = null;
      }

      let width = IMAGE_DEFAULT_WIDTH;
      let height = 480;
      let blob = file;

      if (bitmap) {
        const fitted = images.fitImageSize(bitmap.width, bitmap.height, file.type);
        width = fitted.width;
        height = fitted.height;

        if (fitted.needsConversion) {
          const canvas = document.createElement("canvas");
          canvas.width = width;
          canvas.height = height;
          const context = canvas.getContext("2d");
          if (context) {
            context.drawImage(bitmap, 0, 0, width, height);
            const converted = await new Promise((resolve) => {
              canvas.toBlob(resolve, "image/webp", 0.92);
            });
            if (converted) blob = converted;
          }
        }

        bitmap.close?.();
      } else {
        const dimensions = await readImageDimensions(file);
        width = dimensions.width;
        height = dimensions.height;
      }

      return store.addImage({
        blob,
        width,
        height,
        type: blob.type || file.type || "image/png",
      });
    }

    function handleImagePaste(event) {
      const editor = getEditor();
      if (!editor) return;

      const target = event.target;
      if (
        !(target instanceof Element) ||
        (!target.closest(".inputarea") && !target.closest(".note-image"))
      ) {
        return;
      }

      const files = [];
      const items = event.clipboardData?.items ?? [];
      for (const item of items) {
        if (item.kind !== "file" || !item.type.startsWith("image/")) continue;
        const file = item.getAsFile();
        if (file) files.push(file);
      }

      if (files.length === 0) {
        for (const file of event.clipboardData?.files ?? []) {
          if (file.type.startsWith("image/")) files.push(file);
        }
      }

      if (files.length === 0) return;

      const model = editor.getModel();
      const tabId = getTabId();
      if (!model || !tabId) return;

      event.preventDefault();
      event.stopPropagation();
      runInBackground(
        insertPastedImages(files, { tabId, model }),
        "editor.images"
      );
    }

    async function insertPastedImages(files, context) {
      try {
        const prepared = [];
        for (const file of files) {
          prepared.push(await prepareImageFile(file));
        }
        if (prepared.length === 0) return;

        const model = context?.model;
        const monaco = getMonaco();
        const editor = getEditor();
        if (
          !model ||
          model.isDisposed?.() ||
          !monaco ||
          !editor ||
          editor.getModel() !== model ||
          getTabId() !== context?.tabId ||
          isReadOnly()
        ) {
          return;
        }

        const position = editor.getPosition() ?? {
          lineNumber: 1,
          column: 1,
        };
        const lineNumber = Math.min(
          Math.max(position.lineNumber, 1),
          model.getLineCount()
        );

        // An image is one line of reference; only its display expands inside that line
        const markerLines = prepared.map(
          (image) => `# yaml-image://${image.id}?w=${image.displayWidth}`
        );
        const text = `${markerLines.join("\n")}\n`;

        editor.pushUndoStop();
        const inserted = editor.executeEdits("paste-image", [
          {
            range: new monaco.Range(lineNumber, 1, lineNumber, 1),
            text,
            forceMoveMarkers: true,
          },
        ]);
        editor.pushUndoStop();
        if (!inserted) return;
        markEntering(prepared.map((image) => image.id));

        const cursorLine = Math.min(
          lineNumber + markerLines.length,
          model.getLineCount()
        );
        editor.setPosition({ lineNumber: cursorLine, column: 1 });
        editor.focus();
        schedule(40);
      } catch (error) {
        reportError(NT.toAppError(error, "STORAGE_WRITE", "editor.images"), {
          level: "warn",
        });
        showSnackbar(t("image.pasteFailed"));
      }
    }

    return { handleImagePaste };
  }

  NT.imagePaste = { create };
})(globalThis);
