/*
 * Fallback UI: what to say about an error, and how to draw a state view.
 * Classic script. Exposes NT.ui.{describeError, renderFallback, downloadText,
 * ACTION_LABELS} and the same object through module.exports for tests.
 */
(function (root) {
  "use strict";

  const ACTION_LABELS = Object.freeze({
    retry: "再試行",
    reload: "再読み込み",
    export: "書き出す",
    reconnect: "再接続",
  });

  const COPY = Object.freeze({
    STORAGE_READ: {
      title: "保存データを読み込めませんでした",
      body: "データは消えていません。ページを再読み込みしてください。直らない場合は Chrome を再起動してください。",
      actions: ["reload"],
    },
    STORAGE_WRITE: {
      title: "保存できませんでした",
      body: "入力した内容はこの画面に残っています。再試行するか、書き出して控えを取ってください。",
      actions: ["retry", "export"],
    },
    STORAGE_QUOTA: {
      title: "保存容量が足りません",
      body: "使っていないドキュメントやタブを削除してから再試行してください。先に書き出して控えを取ってください。",
      actions: ["export", "retry"],
    },
    HOST_UNAVAILABLE: {
      title: "Vault に接続できません",
      body: "編集中の内容はこのページに残っていますが、まだ保存されていません。Native Host が動いているか確認して、再接続してください。",
      actions: ["reconnect"],
    },
    HOST_TIMEOUT: {
      title: "Vault の応答がありません",
      body: "しばらく待ってから再接続してください。",
      actions: ["reconnect", "retry"],
    },
    RENDER: {
      title: "この部分を表示できませんでした",
      body: "他の操作は続けられます。",
      actions: ["retry"],
    },
  });

  const FALLBACK_COPY = Object.freeze({
    title: "問題が発生しました",
    body: "ページを再読み込みしてください。",
    actions: ["reload"],
  });

  const ICONS = Object.freeze({ error: "i-error", empty: "i-note", loading: null });

  // Failures the person has to know about: their notes are not saved or not loaded.
  const NOTIFY_CODES = new Set(["STORAGE_READ", "STORAGE_WRITE", "STORAGE_QUOTA", "HOST_UNAVAILABLE", "HOST_TIMEOUT"]);

  /**
   * Should this reported error be shown to the person (snackbar)?
   * Debug reports and boundaries listed in quietBoundaries (prefixes) stay in the console.
   */
  function shouldNotify(appError, { level = "error", quietBoundaries = [] } = {}) {
    if (!appError || level === "debug") return false;
    if (!NOTIFY_CODES.has(appError.code)) return false;
    const boundary = String(appError.boundary || "");
    return !quietBoundaries.some((prefix) => boundary === prefix || boundary.startsWith(`${prefix}.`));
  }

  /** @returns {{ title: string, body: string, actions: string[] }} */
  function describeError(appError) {
    const code = appError && typeof appError.code === "string" ? appError.code : "";
    const copy = Object.hasOwn(COPY, code) ? COPY[code] : FALLBACK_COPY;
    return { title: copy.title, body: copy.body, actions: copy.actions.slice() };
  }

  function documentOf(container) {
    return (container && container.ownerDocument) || root.document;
  }

  function createIcon(doc, id) {
    const svg = doc.createElementNS("http://www.w3.org/2000/svg", "svg");
    svg.setAttribute("class", "icon");
    svg.setAttribute("aria-hidden", "true");
    const use = doc.createElementNS("http://www.w3.org/2000/svg", "use");
    use.setAttribute("href", `#${id}`);
    svg.append(use);
    return svg;
  }

  /**
   * Replace the contents of `container` with a state view.
   * spec: { kind: "error"|"empty"|"loading", title, body, actions: [{ label, onSelect, primary }], focus }
   * Only "error" is announced as an alert. `focus: true` moves focus to the first action.
   */
  function renderFallback(container, spec) {
    const { kind = "error", title = "", body = "", actions = [], focus = false } = spec || {};
    const doc = documentOf(container);

    const view = doc.createElement("div");
    view.className = "state-view";
    view.setAttribute("data-kind", kind);
    if (kind === "error") view.setAttribute("role", "alert");
    if (kind === "loading") view.setAttribute("aria-busy", "true");

    const card = doc.createElement("div");
    card.className = "empty-card state-card";

    if (kind === "loading") {
      const spinner = doc.createElement("span");
      spinner.className = "spinner";
      spinner.setAttribute("aria-hidden", "true");
      card.append(spinner);
    } else {
      const badge = doc.createElement("span");
      badge.className = "empty-icon";
      badge.setAttribute("aria-hidden", "true");
      badge.append(createIcon(doc, ICONS[kind] || ICONS.error));
      card.append(badge);
    }

    const heading = doc.createElement("h2");
    heading.className = "state-title";
    heading.textContent = title;
    card.append(heading);

    if (body) {
      const text = doc.createElement("p");
      text.className = "state-body";
      text.textContent = body;
      card.append(text);
    }

    const buttons = [];
    if (actions.length > 0) {
      const row = doc.createElement("div");
      row.className = "state-actions";
      for (const action of actions) {
        const button = doc.createElement("button");
        button.type = "button";
        button.className = action.primary ? "filled-btn" : "text-btn";
        button.textContent = action.label;
        if (typeof action.onSelect === "function") {
          button.addEventListener("click", () => action.onSelect());
        }
        row.append(button);
        buttons.push(button);
      }
      card.append(row);
    }

    view.append(card);
    container.replaceChildren(view);
    if (focus && buttons[0]) buttons[0].focus();
    return view;
  }

  /** Save `text` as a file through a temporary <a download>. */
  function downloadText(filename, text, env = {}) {
    const doc = env.document || root.document;
    const urlApi = env.URL || root.URL;
    const blob = new Blob([text], { type: "text/yaml;charset=utf-8" });
    const href = urlApi.createObjectURL(blob);
    const link = doc.createElement("a");
    link.href = href;
    link.download = filename;
    link.style.display = "none";
    doc.body.append(link);
    link.click();
    link.remove();
    // Revoke after the click has been handed to the browser's download manager.
    setTimeout(() => urlApi.revokeObjectURL(href), 0);
  }

  const api = { ACTION_LABELS, describeError, shouldNotify, renderFallback, downloadText };
  const NT = (root.NT = root.NT || {});
  NT.ui = Object.assign(NT.ui || {}, api);
  if (typeof module === "object" && module.exports) module.exports = api;
})(globalThis);
