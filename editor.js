/* global jsyaml */
"use strict";

(() => {
  const VALIDATION_OWNER = "yaml-notes";
  const YAML_LANGUAGE_ID = "yaml-notes";
  const RAIL_PREF_KEY = "yamlNotes.railCollapsed";
  const SETTINGS_KEY = "yamlNotes.settings";
  const IMAGE_DB_NAME = "yamlNotesImages";
  const IMAGE_STORE_NAME = "images";
  const IMAGE_MAX_DIMENSION = 2000;
  const IMAGE_DEFAULT_WIDTH = 640;
  const IMAGE_MIN_WIDTH = 120;
  const IMAGE_ZONE_PADDING = 16;
  const IMAGE_FILENAME = /\.(?:avif|bmp|gif|ico|jpe?g|png|svg|webp)$/i;
  const IMAGE_REFERENCE = /^(\s*#\s*yaml-image:\/\/)([A-Za-z0-9_-]+)(?:\?([^\s]+))?/;
  const TAB_SEARCH_PAGE_SIZE = 30;
  const TAB_SEARCH_DECORATION_LIMIT = 2000;
  // 編集が止まってから保存するまでの時間。Vault 同期と打鍵がぶつからないよう長めにとる
  const SAVE_DELAY = 3000;
  const VALIDATION_DELAY = 320;
  const LOCATION_SUBMIT_LABEL = "この保存先を使う";
  const notesStore = NT.notesStore;
  const DEFAULT_DOC_TITLE = notesStore.DEFAULT_DOC_TITLE;

  const $ = (id) => document.getElementById(id);

  const els = {
    app: $("app"),
    docRail: $("doc-rail"),
    docSearch: $("doc-search"),
    docList: $("doc-list"),
    railEmpty: $("rail-empty"),
    newDoc: $("new-doc"),
    emptyNewDoc: $("empty-new-doc"),
    appVersion: $("app-version"),
    vaultStatus: $("vault-status"),
    vaultStatusText: $("vault-status-text"),
    vaultReconnect: $("vault-reconnect"),
    loadError: $("load-error"),
    workspaceFallback: $("workspace-fallback"),
    loadErrorReload: $("load-error-reload"),
    saveExport: $("save-export"),
    openInTab: $("open-in-tab"),
    lockDialog: $("lock-dialog"),
    lockReload: $("lock-reload"),
    openHelp: $("open-help"),
    openSettings: $("open-settings"),
    docLayout: $("doc-layout"),
    noDoc: $("no-doc"),
    noDocTitle: $("no-doc-title"),
    noDocText: $("no-doc-text"),
    emptyNewDocLabel: $("empty-new-doc-label"),
    toggleRail: $("toggle-rail"),
    drawerScrim: $("drawer-scrim"),
    workspace: $("workspace"),
    docTitle: $("doc-title"),
    tabSearch: $("tab-search"),
    tabSearchInput: $("tab-search-input"),
    tabSearchCount: $("tab-search-count"),
    toggleTabSearchResults: $("toggle-tab-search-results"),
    tabSearchPrev: $("tab-search-prev"),
    tabSearchNext: $("tab-search-next"),
    tabSearchPanel: $("tab-search-panel"),
    tabSearchEmpty: $("tab-search-empty"),
    tabSearchResultTabs: $("tab-search-result-tabs"),
    tabSearchResultPane: $("tab-search-result-pane"),
    tabSearchResults: $("tab-search-results"),
    tabSearchPages: $("tab-search-pages"),
    tabSearchPagePrev: $("tab-search-page-prev"),
    tabSearchPageNext: $("tab-search-page-next"),
    tabSearchPageNumber: $("tab-search-page-number"),
    toggleTabSearch: $("toggle-tab-search"),
    saveStatus: $("save-status"),
    saveAnnouncement: $("save-announcement"),
    saveDetails: $("save-details"),
    saveDetailsState: $("save-details-state"),
    saveDetailsChange: $("save-details-change"),
    saveDetailsLocation: $("save-details-location"),
    saveDetailsError: $("save-details-error"),
    tabs: $("tabs"),
    addTab: $("add-tab"),
    editorPanel: $("editor-panel"),
    editorHost: $("editor"),
    editorLoading: $("editor-loading"),
    editorError: $("editor-error"),
    reloadPage: $("reload-page"),
    documentStats: $("document-stats"),
    statusValidation: $("status-validation"),
    snackbar: $("snackbar"),
    snackbarText: $("snackbar-text"),
    snackbarAction: $("snackbar-action"),
    contextMenu: $("context-menu"),
    confirmDialog: $("confirm-dialog"),
    confirmText: $("confirm-text"),
    renameDialog: $("rename-dialog"),
    renameForm: $("rename-form"),
    renameSubmit: $("rename-submit"),
    renameTitle: $("rename-title"),
    renameLabel: $("rename-label"),
    renameInput: $("rename-input"),
    helpDialog: $("help-dialog"),
    locationDialog: $("location-dialog"),
    settingsDialog: $("settings-dialog"),
    settingEnterKey: $("setting-enter-key"),
    settingEnterKeySeconds: $("setting-enter-key-seconds"),
    settingColonAssist: $("setting-colon-assist"),
    settingColonHalfWidth: $("setting-colon-half-width"),
    settingColonHalfWidthRow: $("colon-half-width-row"),
    settingFileExtension: $("setting-file-extension"),
    settingFileExtensionStatus: $("setting-file-extension-status"),
    settingBackground: $("setting-background"),
    settingText: $("setting-text"),
    resetBackground: $("reset-background"),
    resetText: $("reset-text"),
    locationForm: $("location-form"),
    locationNameField: $("location-name-field"),
    locationName: $("location-name"),
    locationPathField: $("location-path-field"),
    locationPath: $("location-path"),
    locationCurrent: $("location-current"),
    locationNote: $("location-note"),
    locationSubmit: $("location-submit"),
    imagePreviewDialog: $("image-preview-dialog"),
    imagePreviewImage: $("image-preview-image"),
    imagePreviewClose: $("image-preview-close"),
  };

  const compactQuery = window.matchMedia("(max-width: 839px)");
  const darkQuery = window.matchMedia("(prefers-color-scheme: dark)");
  const relativeFormatter = new Intl.RelativeTimeFormat("ja", {
    numeric: "auto",
  });
  const wordSegmenter = new Intl.Segmenter("ja", { granularity: "word" });
  const uiFont = getComputedStyle(document.documentElement)
    .getPropertyValue("--font-ui")
    .replace(/\s+/g, " ")
    .trim();

  let state = { documents: [], activeDocumentId: null };
  let monaco = null;
  let editor = null;
  let yamlModuleRef = null;

  const models = new Map();
  const viewStates = new Map();
  const imageRecordCache = new Map();
  const imageObjectUrls = new Map();
  let imageDbPromise = null;
  let imageZoneIds = [];
  let imageZoneGeneration = 0;
  let imageZoneTimer = null;
  let lastImageContentWidth = 0;
  let lastImageZoneSignature = "";
  let cancelImageResize = null;
  const enteringImageIds = new Set();
  let imageMetadataDecorations = null;
  let fileExtension = null;
  let fileExtensionBusy = false;
  let finishImageRemoval = null;
  let cancelImagePreviewExit = null;
  let imagePreviewOpener = null;

  let currentModelTabId = null;
  let revision = 0;
  let savedRevision = 0;
  let saveTimer = null;
  let validationTimer = null;
  let snackbarTimer = null;
  let snackbarActionHandler = null;
  let lastDeletedTab = null;
  let deleteUndoTimer = null;
  let pendingDeleteDocId = null;
  let pendingRename = null;
  let titleEditStart = "";
  let tabSearchMatches = [];
  let tabSearchIndex = -1;
  let tabSearchSnapshot = null;
  let tabSearchPage = 0;
  let tabSearchResultTabId = null;
  let tabSearchPanelOpen = false;
  let tabSearchRenderedTabs = null;
  let tabSearchRenderedPage = null;
  let tabSearchDecorations = null;
  // 読み込み・保存の失敗（AppError）。null なら正常
  let loadError = null;
  let lastSaveError = null;
  let saveBlocked = false;
  let saveRetryPaused = false;
  let menuReturnFocus = null;
  let tabDrag = null;
  let suppressTabClick = false;
  let railCollapsed = false;

  const vaultClient = globalThis.YamlNotesVault;
  let vaultMode = false;
  let vaultRoot = "";
  let vaultHashes = {};
  let vaultDocIds = [];
  let vaultImported = false;
  // インデックスにはあるがファイルが見つからず、控えから戻したタブ（ホストが返す）
  let vaultRecoveredTabs = [];
  // 起動時にフォルダへつながったか（つながらなくても、使ったことがあれば控えを開く）
  let vaultReachableAtStart = false;
  // フォルダに書けなかった変更が、ブラウザの控えにだけある（lib/vault-sync.js）
  let vaultDirty = false;
  let vaultRetryTimer = null;
  let vaultRetryAttempt = 0;
  let mirrorQueue = Promise.resolve();
  let applyingRemote = false;
  let remotePending = false;
  let vaultLoadInProgress = false;
  let vaultReloadTimer = null;
  let vaultLocationChanging = false;
  let vaultLocationRevision = 0;
  let pendingLocationConfirm = null;

  try {
    railCollapsed =
      globalThis.localStorage?.getItem(RAIL_PREF_KEY) === "1";
  } catch (error) {
    // 設定を読めなくても初期状態で動作する
    NT.reportError(error, { boundary: "editor.prefs", level: "warn" });
  }

  /* ---------- Settings ---------- */

  // 空文字はテーマの既定色（ライト／ダーク）に従う
  const DEFAULT_SETTINGS = Object.freeze({
    enterKey: true,
    enterKeySeconds: 2,
    colonAssist: true,
    colonHalfWidth: false,
    backgroundColor: "",
    textColor: "",
  });
  // 配色を設定したときに作業領域で上書きする M3 カラーロール
  const APPEARANCE_ROLES = Object.freeze([
    "surface",
    "surface-container-lowest",
    "surface-container-low",
    "surface-container",
    "surface-container-high",
    "surface-container-highest",
    "on-surface",
    "on-surface-variant",
    "primary",
    "on-primary",
    "secondary",
    "on-secondary",
    "tertiary",
    "on-tertiary",
    "primary-container",
    "on-primary-container",
    "secondary-container",
    "on-secondary-container",
    "tertiary-container",
    "on-tertiary-container",
    "outline",
    "outline-variant",
  ]);
  const settings = { ...DEFAULT_SETTINGS };

  function hexColor(value) {
    if (typeof value !== "string") return "";
    const trimmed = value.trim();
    return /^#[0-9a-f]{6}$/i.test(trimmed) ? trimmed.toLowerCase() : "";
  }

  function mixHex(foreground, background, ratio) {
    const parse = (hex) => {
      const match = /^#?([0-9a-f]{6})$/i.exec(String(hex).trim());
      if (!match) return null;
      const value = parseInt(match[1], 16);
      return [(value >> 16) & 255, (value >> 8) & 255, value & 255];
    };
    const fg = parse(foreground);
    const bg = parse(background);
    if (!fg || !bg) return foreground;

    const channel = (index) =>
      Math.round(fg[index] * ratio + bg[index] * (1 - ratio));
    return `#${[0, 1, 2]
      .map((index) => channel(index).toString(16).padStart(2, "0"))
      .join("")}`;
  }


  function loadSettings() {
    try {
      const raw = globalThis.localStorage?.getItem(SETTINGS_KEY);
      if (!raw) return;
      const stored = JSON.parse(raw);
      if (!stored || typeof stored !== "object") return;
      settings.enterKey = stored.enterKey !== false;
      if (validEnterKeySeconds(stored.enterKeySeconds)) {
        settings.enterKeySeconds = stored.enterKeySeconds;
      }
      settings.colonAssist = stored.colonAssist !== false;
      settings.colonHalfWidth = stored.colonHalfWidth === true;
      settings.backgroundColor = hexColor(stored.backgroundColor);
      settings.textColor = hexColor(stored.textColor);
    } catch (error) {
      // 壊れた設定は既定値で動かす
      NT.reportError(error, { boundary: "editor.prefs", level: "warn" });
    }
  }

  function saveSettings() {
    try {
      globalThis.localStorage?.setItem(SETTINGS_KEY, JSON.stringify(settings));
    } catch (error) {
      NT.reportError(error, { boundary: "editor.prefs", level: "warn" });
    }
  }

  function validEnterKeySeconds(seconds) {
    return typeof seconds === "number" && seconds >= Number(els.settingEnterKeySeconds.min) &&
      Number.isFinite(seconds * 1000);
  }

  // CSS 側のエディタ配色（.editor-sheet）と Monaco のテーマへ反映する。
  // 作業領域（ヘッダー・タブ・本文・ステータス）の文字色も合わせる
  function applyAppearance() {
    const root = document.documentElement;
    const workspace = els.workspace;
    const styles = getComputedStyle(root);
    const baseBackground =
      hexColor(styles.getPropertyValue("--md-sys-color-surface-container-lowest")) ||
      "#ffffff";
    const baseForeground =
      hexColor(styles.getPropertyValue("--md-sys-color-on-surface")) ||
      "#1c1c1c";
    const background = settings.backgroundColor;
    const foreground = settings.textColor;

    if (background) root.style.setProperty("--nt-editor-bg", background);
    else root.style.removeProperty("--nt-editor-bg");
    if (foreground) root.style.setProperty("--nt-editor-fg", foreground);
    else root.style.removeProperty("--nt-editor-fg");

    // 背景色・文字色から作業領域の M3 ロールを作り直す。タブやボタンの
    // primary が元テーマのままだと、明るい背景に明るい文字が乗って読めなくなる
    for (const role of APPEARANCE_ROLES) {
      workspace.style.removeProperty(`--md-sys-color-${role}`);
    }

    if (background || foreground) {
      const bg = background || baseBackground;
      const fg = foreground || baseForeground;
      const mix = (ratio) => mixHex(fg, bg, ratio);
      const palette = {
        surface: bg,
        "surface-container-lowest": bg,
        "surface-container-low": mix(0.05),
        "surface-container": mix(0.07),
        "surface-container-high": mix(0.09),
        "surface-container-highest": mix(0.12),
        "on-surface": fg,
        "on-surface-variant": mix(0.7),
        primary: mix(0.78),
        "on-primary": bg,
        secondary: mix(0.72),
        "on-secondary": bg,
        tertiary: mix(0.78),
        "on-tertiary": bg,
        "primary-container": mix(0.12),
        "on-primary-container": fg,
        "secondary-container": mix(0.16),
        "on-secondary-container": fg,
        "tertiary-container": mix(0.12),
        "on-tertiary-container": fg,
        outline: mix(0.5),
        "outline-variant": mix(0.24),
      };

      for (const [role, value] of Object.entries(palette)) {
        workspace.style.setProperty(`--md-sys-color-${role}`, value);
      }
    }

    updateTheme();
  }

  loadSettings();
  applyAppearance();

  /* ---------- Helpers ---------- */

  // 待たずに走らせる非同期処理。想定外の reject も reportError に流す
  function runInBackground(promise, boundary) {
    promise.catch((error) => NT.reportError(error, { boundary }));
  }

  /* ---------- Error surface ---------- */

  // 設定と画像の失敗はノートの保存とは別なので、スナックバーには出さない
  // ブラウザの控え（editor.mirror）は、フォルダへの保存が済んでいれば欠けても失うものがない
  const QUIET_BOUNDARIES = ["editor.prefs", "editor.images", "editor.mirror"];

  // describeError の action を実際の操作に結ぶ
  function runErrorAction(actionId) {
    if (actionId === "retry") runInBackground(saveNow(), "editor.save");
    else if (actionId === "export") exportActiveTab();
    else if (actionId === "reconnect") runInBackground(reconnectVault(), "editor.vault");
    else if (actionId === "reload") location.reload();
  }

  function showErrorSnackbar(appError) {
    const copy = NT.ui.describeError(appError);
    const actionId = copy.actions[0];
    showSnackbar(
      `${copy.title}。${copy.body}`,
      actionId ? NT.ui.ACTION_LABELS[actionId] : "",
      actionId ? () => runErrorAction(actionId) : null,
      15000
    );
  }

  function handleReportedError(appError, { level } = {}) {
    // 読み込みの失敗は #load-error が全面で伝える
    if (appError.code === NT.ErrorCode.STORAGE_READ) return;
    if (!NT.ui.shouldNotify(appError, { level, quietBoundaries: QUIET_BOUNDARIES })) {
      return;
    }
    showErrorSnackbar(appError);
  }

  NT.installGlobalHandlers(window, "editor");
  NT.onError(handleReportedError);

  function exportActiveTab() {
    captureActiveContent();
    const doc = getActiveDoc();
    const tab = getActiveTab(doc);
    if (!tab) {
      showSnackbar("書き出すタブがありません。");
      return;
    }
    NT.ui.downloadText(NT.ui.exportFilename(doc.title, tab.title), tab.content);
    showSnackbar(`「${tab.title}」を書き出しました。`);
  }

  // quiet: 自動の再試行。失敗しても知らせず、次の再試行を予約する
  async function reconnectVault({ quiet = false } = {}) {
    if (!vaultClient || readOnlyMode) return;
    clearTimeout(vaultRetryTimer);
    vaultRetryTimer = null;
    els.vaultReconnect.disabled = true;
    try {
      const result = await vaultClient.reconnect();
      if (!result.ok) {
        NT.reportError(result.error, { boundary: "editor.vault", level: quiet ? "debug" : "warn" });
        updateVaultStatus("error");
        scheduleVaultRetry();
        return;
      }
      vaultRoot = result.value?.root || vaultRoot;
      vaultMode = true;
      vaultRetryAttempt = 0;
      updateVaultStatus("vault");
      if (!quiet) showSnackbar("フォルダに再接続しました。");
      // 控えにだけある変更を、いつもの突き合わせ（競合コピー）を通して送る
      if (vaultDirty || lastSaveError !== null || revision !== savedRevision) {
        await saveNow();
      }
      // つながらない間に AI などがフォルダに足したものを読み込む
      if (!vaultDirty && revision === savedRevision) await reloadFromVault();
    } finally {
      els.vaultReconnect.disabled = false;
    }
  }

  function scheduleVaultRetry() {
    if (vaultRetryTimer || !vaultMode || readOnlyMode) return;
    const delay = NT.vaultSync.retryDelay(vaultRetryAttempt);
    vaultRetryAttempt += 1;
    vaultRetryTimer = setTimeout(() => {
      vaultRetryTimer = null;
      runInBackground(reconnectVault({ quiet: true }), "editor.vault");
    }, delay);
  }

  // 画面に戻ったときやネットにつながり直したときは、待たずに試す
  function retryVaultNow() {
    if (!vaultMode || readOnlyMode || !vaultRetryTimer) return;
    runInBackground(reconnectVault({ quiet: true }), "editor.vault");
  }

  // ノートと、フォルダとの突き合わせの基準をブラウザに写す。unsynced: フォルダに
  // 書けなかった変更を控える。書く順番が入れ替わらないよう 1 本の列で書く
  function mirrorToBrowser(unsynced) {
    if (!vaultMode || readOnlyMode) return Promise.resolve();
    const snapshot = JSON.parse(JSON.stringify(state));
    const record = {
      root: vaultRoot,
      hashes: { ...vaultHashes },
      docIds: [...vaultDocIds],
      unsynced,
    };
    const run = mirrorQueue.then(async () => {
      const saved = await notesStore.save(snapshot);
      if (!saved.ok) throw saved.error;
      const written = await NT.vaultSync.writeRecord(NT.storage, record);
      if (!written.ok) throw written.error;
    });
    // 失敗は呼び出し側が報告する。列は止めず、次の書き込みへ進める
    mirrorQueue = run.catch((error) =>
      NT.reportError(error, { boundary: "editor.mirror", level: "debug" })
    );
    return run;
  }

  function now() {
    return Date.now();
  }

  const createId = notesStore.createId;

  function safeNumber(value, fallback) {
    return Number.isFinite(value) ? value : fallback;
  }

  function createImageId() {
    const random = globalThis.crypto?.randomUUID?.()
      ?.replace(/-/g, "")
      .slice(0, 12);
    return `img-${random ?? Math.random().toString(36).slice(2, 14)}`;
  }

  function relativeTime(timestamp) {
    const diff = timestamp - now();
    const absolute = Math.abs(diff);

    if (absolute < 60_000) return "たった今";
    if (absolute < 3_600_000) {
      return relativeFormatter.format(Math.round(diff / 60_000), "minute");
    }
    if (absolute < 86_400_000) {
      return relativeFormatter.format(Math.round(diff / 3_600_000), "hour");
    }
    if (absolute < 2_592_000_000) {
      return relativeFormatter.format(Math.round(diff / 86_400_000), "day");
    }

    return new Intl.DateTimeFormat("ja-JP", {
      year: "numeric",
      month: "short",
      day: "numeric",
    }).format(new Date(timestamp));
  }

  function icon(name, className = "icon") {
    const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    svg.setAttribute("class", className);
    svg.setAttribute("aria-hidden", "true");
    svg.setAttribute("focusable", "false");
    const use = document.createElementNS("http://www.w3.org/2000/svg", "use");
    use.setAttribute("href", `#i-${name}`);
    svg.append(use);
    return svg;
  }

  // IME の変換中のキー（確定の Enter、取り消しの Esc）。入力欄の操作に使わない。
  // keyCode 229 は、変換を確定した直後の keydown で isComposing が false になる環境のため
  function isImeKey(event) {
    return event.isComposing || event.keyCode === 229;
  }

  function isTextEntryTarget(target) {
    if (!(target instanceof Element)) return false;
    return Boolean(
      target.closest(
        'input, textarea, select, [contenteditable="true"], .monaco-editor'
      )
    );
  }

  function anyDialogOpen() {
    return Boolean(document.querySelector("dialog[open]"));
  }

  /* ---------- Data ---------- */

  const createTab = notesStore.createTab;

  function nextDocumentTitle() {
    const base = DEFAULT_DOC_TITLE;
    const titles = new Set(state.documents.map((doc) => doc.title));
    if (!titles.has(base)) return base;
    let index = 2;
    while (titles.has(`${base} ${index}`)) index += 1;
    return `${base} ${index}`;
  }

  function nextTabNumber(doc) {
    const titles = new Set(doc.tabs.map((tab) => tab.title));
    let index = doc.tabs.length + 1;
    while (titles.has(`タブ ${index}`)) index += 1;
    return index;
  }

  function createDocument() {
    const timestamp = now();
    const tab = createTab(1);
    return {
      id: createId("doc"),
      title: nextDocumentTitle(),
      tabs: [tab],
      activeTabId: tab.id,
      createdAt: timestamp,
      updatedAt: timestamp,
    };
  }

  const normalizeState = notesStore.normalizeState;

  async function loadChromeState() {
    const result = await notesStore.load();
    if (result.ok) return result.value;
    loadError = NT.reportError(result.error, { boundary: "editor.load" });
    return normalizeState(null);
  }

  async function loadState() {
    if (!vaultClient) return loadChromeState();

    // ブラウザの控えは毎回読む。notesStore はここで読んだ内容を基準に差分を書く
    const mirror = await loadChromeState();
    const recordRead = await NT.vaultSync.readRecord(NT.storage);
    if (!recordRead.ok) {
      NT.reportError(recordRead.error, { boundary: "editor.vault", level: "warn" });
    }
    const record = recordRead.ok ? recordRead.value : null;

    let vault = null;
    try {
      const hello = await vaultClient.init();
      if (hello?.ok) {
        const loaded = await vaultClient.load();
        vault = {
          state: normalizeState(loaded?.state),
          hashes: loaded?.hashes || {},
          docIds: loaded?.baseDocIds || [],
          root: hello.root || "",
        };
        vaultRecoveredTabs = Array.isArray(loaded?.recovered)
          ? loaded.recovered.filter((id) => typeof id === "string")
          : [];
      } else if (record) {
        // 使っていたフォルダにつながらない。控えを開いて、再試行を続ける
        NT.reportError(hello?.error, { boundary: "editor.vault", level: "warn" });
      } else {
        // sympl-host は任意の機能。使ったことがなければ異常ではないので報告しない
        console.info("Sympl: Vault is not available", hello?.error?.message || "");
      }
    } catch (error) {
      NT.reportError(error, { boundary: "editor.vault", level: "warn" });
    }

    const plan = NT.vaultSync.planStartup({ vault, mirror, record });
    if (plan.use === "browser") return mirror;
    // 控えを開く・取り込むときは、フォルダから戻した内容は使わない
    if (plan.use !== "vault") vaultRecoveredTabs = [];
    // 控えを読めなかったのにフォルダもない: 空の控えで上書きしないよう、保存を止めたままにする
    if (!vault && loadError !== null) return mirror;

    vaultMode = true;
    vaultReachableAtStart = Boolean(vault);
    vaultRoot = vault?.root || record?.root || "";
    vaultDirty = plan.dirty;

    if (vault && loadError !== null && vault.state.documents.length === 0) {
      // フォルダは使えるので画面は開くが、ブラウザのノートは移せていない。
      // 下で loadError を消すので、ここで利用者に知らせる
      showSnackbar(
        "このブラウザに保存していたノートを読み込めなかったため、フォルダには移していません。",
        "",
        null,
        15000
      );
    }
    if (vault) loadError = null;

    if (plan.use === "import") {
      try {
        const imported = await vaultClient.importState(mirror);
        vaultHashes = imported?.hashes || {};
        vaultDocIds = imported?.baseDocIds || [];
        vaultImported = true;
        return normalizeState(imported?.state);
      } catch (error) {
        NT.reportError(error, { boundary: "editor.vault", level: "warn" });
        vaultReachableAtStart = false;
        vaultDirty = false;
        return mirror;
      }
    }

    vaultHashes = plan.hashes;
    vaultDocIds = plan.docIds;
    return plan.use === "vault" ? vault.state : mirror;
  }

  function showRecoveredTabs(count) {
    showSnackbar(
      `フォルダで見つからなかった${count}件のタブの内容を、控えから復元しました。`,
      "",
      null,
      12000
    );
  }

  // stateName: local（ブラウザの中）/ vault（PC のフォルダ）/ error（フォルダに接続できない）
  function updateVaultStatus(stateName = vaultMode ? "vault" : "local") {
    els.vaultStatus.dataset.state = stateName;
    els.saveStatus.dataset.vault = stateName;
    renderSaveStatus();
  }

  /* ---------- 保存先（iCloud Drive など） ---------- */

  function selectedLocationBase() {
    const checked = els.locationForm?.querySelector(
      'input[name="location-base"]:checked'
    );
    return checked?.value || "documents";
  }

  function setLocationNote(text) {
    if (!els.locationNote) return;
    els.locationNote.textContent = text;
    els.locationNote.hidden = !text;
  }

  function resetLocationConfirm() {
    pendingLocationConfirm = null;
    if (els.locationSubmit) {
      els.locationSubmit.textContent = LOCATION_SUBMIT_LABEL;
    }
  }

  function showLocationError(error) {
    const appError = NT.toAppError(error, "PROTOCOL", "editor.vault");
    // 保存先の誤りは、ホストが返した説明をそのまま見せる
    if (
      appError.code === "HOST_UNAVAILABLE" ||
      appError.code === "HOST_TIMEOUT"
    ) {
      showErrorSnackbar(appError);
      return;
    }
    showSnackbar(
      appError.message || "保存先を変更できませんでした。",
      "",
      null,
      9000
    );
  }

  function updateLocationFields() {
    const base = selectedLocationBase();
    const custom = base === "custom";
    if (els.locationNameField) els.locationNameField.hidden = custom;
    if (els.locationPathField) els.locationPathField.hidden = !custom;
    if (els.locationName) els.locationName.required = !custom;
    if (els.locationPath) els.locationPath.required = custom;
    resetLocationConfirm();

    const hints = [];
    if (base === "icloud") {
      hints.push("iCloud Drive の直下にフォルダを作ります。");
    } else if (base === "documents") {
      hints.push("ホームの「ドキュメント」にフォルダを作ります。");
    } else if (base === "custom") {
      hints.push("このパスをそのまま保存先にします。");
    }
    if (els.locationDialog?.dataset.icloudAvailable === "false") {
      hints.push(
        "iCloud Drive が見つかりません。システム設定で iCloud Drive をオンにすると選べます。"
      );
    }
    if (els.locationDialog?.dataset.envOverride === "true") {
      hints.push(
        "環境変数 SYMPL_VAULT で保存先が固定されているため、ここでは変更できません。"
      );
    }
    setLocationNote(hints.join(" "));
  }

  function requestLocationSettings() {
    if (vaultMode || vaultClient?.isAvailable?.()) {
      runInBackground(openLocationDialog(), "editor.vault");
      return;
    }
    showSnackbar(
      "このブラウザの中に保存しています。保存先を変えるには sympl-host を入れてください（README の「AI との連携」）。",
      "",
      null,
      9000
    );
  }

  async function openLocationDialog() {
    if (!vaultClient) return;
    if (readOnlyMode) {
      showSnackbar("別の画面で編集中のため、保存先を変更できません。");
      return;
    }

    const result = await vaultClient.getLocation();
    if (!result.ok) {
      showLocationError(result.error);
      return;
    }

    const info = result.value || {};
    const base =
      info.base === "icloud" || info.base === "documents"
        ? info.base
        : "custom";
    if (els.locationDialog) {
      els.locationDialog.dataset.icloudAvailable = String(
        Boolean(info.iCloudAvailable)
      );
      els.locationDialog.dataset.envOverride = String(
        Boolean(info.envOverride)
      );
    }
    for (const input of els.locationForm?.querySelectorAll(
      'input[name="location-base"]'
    ) || []) {
      input.checked = input.value === base;
      const disabled = input.value === "icloud" && !info.iCloudAvailable;
      input.disabled = disabled;
      const option = input.closest("label");
      if (option) option.dataset.disabled = String(disabled);
    }
    if (els.locationName) {
      els.locationName.value = info.rootName || "Sympl";
    }
    if (els.locationPath) {
      els.locationPath.value = info.path || "";
    }
    if (els.locationCurrent) {
      els.locationCurrent.textContent = info.path
        ? `現在の保存先: ${info.path}`
        : "";
    }
    if (els.locationSubmit) {
      els.locationSubmit.disabled = Boolean(info.envOverride);
    }

    resetLocationConfirm();
    updateLocationFields();
    els.locationDialog?.showModal();
  }

  /* 新しい保存先を読み込む。空なら、いまのノートを取り込む。
   * 保存先に既にノートがある場合は、ホストが CONFLICT を返して切り替えを止める。 */
  async function adoptLocation(info) {
    vaultRoot = info?.root || vaultRoot;
    vaultMode = true;

    const loaded = await vaultClient.load();
    let next = normalizeState(loaded?.state);
    let hashes = loaded?.hashes || {};
    let docIds = loaded?.baseDocIds || [];

    if (next.documents.length === 0 && state.documents.length > 0) {
      const imported = await vaultClient.importState(state);
      next = normalizeState(imported?.state);
      hashes = imported?.hashes || {};
      docIds = imported?.baseDocIds || [];
    }

    adoptVaultState(next, hashes, docIds);
    updateVaultStatus("vault");
  }

  async function applyLocation(event) {
    event.preventDefault();
    if (!vaultClient || els.locationSubmit?.disabled) return;

    const base = selectedLocationBase();
    const payload =
      base === "custom"
        ? { base, path: els.locationPath?.value.trim() || "" }
        : { base, rootName: els.locationName?.value.trim() || "" };

    if (base === "custom" && !payload.path) {
      setLocationNote("フォルダのパスを入力してください。");
      els.locationPath?.focus();
      return;
    }
    if (base !== "custom" && !payload.rootName) {
      setLocationNote("フォルダ名を入力してください。");
      els.locationName?.focus();
      return;
    }

    const locationKey = JSON.stringify(payload);
    const confirming = pendingLocationConfirm === locationKey;
    // 切り替え中に旧 Vault の変更通知で読み込み直さない
    vaultLocationChanging = true;
    vaultLocationRevision += 1;
    clearTimeout(vaultReloadTimer);
    vaultReloadTimer = null;
    els.locationSubmit.disabled = true;
    try {
      captureActiveContent();
      if (revision !== savedRevision || vaultDirty) {
        await saveNow();
        // ブラウザに控えただけ（未同期）の変更も、今のフォルダに送れてから切り替える。
        // 切り替えると、写しは新しい保存先の内容で置き換わるため
        if (revision !== savedRevision || vaultDirty) {
          setLocationNote(
            "今のフォルダに送れていない変更があるため、保存先を変更できません。つながってからもう一度お試しください。"
          );
          return;
        }
      }

      const result = await vaultClient.setLocation(
        confirming ? { ...payload, confirm: true } : payload
      );

      if (!result.ok) {
        if (!confirming && result.error.cause?.error?.code === "CONFLICT") {
          pendingLocationConfirm = locationKey;
          els.locationSubmit.textContent = "この保存先に切り替える";
          setLocationNote(
            `${result.error.message} 切り替えると、いまのノートは元の保存先に残ります。`
          );
          return;
        }
        throw result.error;
      }

      await adoptLocation(result.value);
      els.locationDialog?.close();
      resetLocationConfirm();
      showSnackbar(
        base === "icloud"
          ? "保存先を iCloud Drive に変更しました。iCloud と同期されます。"
          : "保存先を変更しました。"
      );
    } catch (error) {
      showLocationError(error);
    } finally {
      els.locationSubmit.disabled = false;
      vaultLocationChanging = false;
      handleVaultChanged();
    }
  }

  /* 読み込んだ状態を画面へ反映する。保存先の切り替えと外部変更の
   * 再読み込みで同じ処理を使う。 */
  function adoptVaultState(next, hashes, docIds, { preserveTabs = false } = {}) {
    const previousDocId = state.activeDocumentId;
    const previousTabs = preserveTabs
      ? new Map(state.documents.map((doc) => [doc.id, doc.activeTabId]))
      : null;
    const nextTabIds = new Set(
      next.documents.flatMap((doc) => doc.tabs.map((tab) => tab.id))
    );

    for (const doc of state.documents) {
      for (const tab of doc.tabs) {
        if (!nextTabIds.has(tab.id)) disposeTabModel(tab.id);
      }
    }

    for (const doc of next.documents) {
      const previousTab = previousTabs?.get(doc.id);
      if (previousTab && doc.tabs.some((tab) => tab.id === previousTab)) {
        doc.activeTabId = previousTab;
      }
      for (const tab of doc.tabs) {
        replaceModelValue(models.get(tab.id), tab.content);
      }
    }

    state = next;
    vaultHashes = hashes;
    vaultDocIds = docIds;

    if (state.documents.some((doc) => doc.id === previousDocId)) {
      state.activeDocumentId = previousDocId;
    } else if (
      !state.documents.some((doc) => doc.id === state.activeDocumentId)
    ) {
      state.activeDocumentId = state.documents[0]?.id ?? null;
    }

    const activeDoc = getActiveDoc();
    if (activeDoc) ensureActiveTab(activeDoc);

    revision += 1;
    savedRevision = revision;
    vaultDirty = false;
    renderRail();
    renderWorkspace();
    applyView();
    setSaveStatus("saved");
    runInBackground(mirrorToBrowser(false), "editor.mirror");
  }

  // 外から来た内容をモデルに入れる。setValue はカーソルを先頭へ戻すので、
  // 表示中のモデルなら選択位置とスクロールを控えて戻す
  function replaceModelValue(model, content) {
    if (!model || model.isDisposed() || model.getValue() === content) return;
    const visible = editor?.getModel() === model;
    const viewState = visible ? editor.saveViewState() : null;
    applyingRemote = true;
    try {
      model.setValue(content);
    } finally {
      applyingRemote = false;
    }
    if (viewState) editor.restoreViewState(viewState);
  }

  function setTabContentFromVault(tab, content, hash = null) {
    applyingRemote = true;
    try {
      tab.content = content;
      tab.updatedAt = now();
      const model = models.get(tab.id);
      replaceModelValue(model, content);
      if (editor?.getModel() === model) {
        scheduleValidation(model);
        scheduleImageZones();
      }
    } finally {
      applyingRemote = false;
    }
    if (hash) vaultHashes[tab.id] = hash;
  }

  function removeTabFromState(tabId) {
    const found = findTabById(tabId);
    if (!found) return false;

    const { doc } = found;
    const index = doc.tabs.findIndex((tab) => tab.id === tabId);
    if (index < 0) return false;

    disposeTabModel(tabId);
    doc.tabs.splice(index, 1);
    delete vaultHashes[tabId];

    if (doc.tabs.length === 0) {
      const docIndex = state.documents.findIndex(
        (candidate) => candidate.id === doc.id
      );
      if (docIndex >= 0) state.documents.splice(docIndex, 1);
      if (state.activeDocumentId === doc.id) {
        state.activeDocumentId = state.documents[0]?.id ?? null;
      }
    } else if (doc.activeTabId === tabId) {
      doc.activeTabId =
        doc.tabs[Math.max(0, index - 1)]?.id ?? doc.tabs[0].id;
    }

    return true;
  }

  function removeDocumentFromState(docId) {
    const index = state.documents.findIndex((doc) => doc.id === docId);
    if (index < 0) return false;

    const [doc] = state.documents.splice(index, 1);
    for (const tab of doc.tabs) {
      disposeTabModel(tab.id);
      delete vaultHashes[tab.id];
    }
    if (state.activeDocumentId === docId) {
      state.activeDocumentId = state.documents[0]?.id ?? null;
    }
    return true;
  }

  function applyVaultSaveResult(result, submittedTabs, submittedHashes) {
    if (!result || typeof result !== "object") return false;

    const updated = Array.isArray(result.updated) ? result.updated : [];
    const conflicts = Array.isArray(result.conflicts) ? result.conflicts : [];
    const removed = Array.isArray(result.removed) ? result.removed : [];
    const removedDocuments = Array.isArray(result.removedDocuments)
      ? result.removedDocuments
      : [];
    let changed = false;
    let madeConflictCopy = false;

    for (const entry of updated) {
      const found = findTabById(entry.tabId);
      if (!found) continue;
      if (found.tab.content !== submittedTabs.get(entry.tabId)?.content) {
        const previousHash = submittedHashes[entry.tabId];
        if (previousHash) vaultHashes[entry.tabId] = previousHash;
        else delete vaultHashes[entry.tabId];
        continue;
      }
      if (found.tab.content !== entry.content) {
        setTabContentFromVault(found.tab, entry.content ?? "", entry.hash);
        changed = true;
      } else if (entry.hash) {
        vaultHashes[entry.tabId] = entry.hash;
      }
    }

    for (const entry of conflicts) {
      const found = findTabById(entry.tabId);
      if (!found) continue;

      const { doc, tab } = found;
      const index = doc.tabs.findIndex((candidate) => candidate.id === tab.id);
      if (index < 0) continue;

      const copy = makeConflictCopy(tab);

      if (entry.deleted) {
        disposeTabModel(tab.id);
        delete vaultHashes[tab.id];
        doc.tabs.splice(index, 1, copy);
        if (doc.activeTabId === tab.id) doc.activeTabId = copy.id;
      } else {
        setTabContentFromVault(tab, entry.content ?? "", entry.hash);
        doc.tabs.splice(index + 1, 0, copy);
      }

      doc.updatedAt = now();
      madeConflictCopy = true;
      changed = true;
    }

    for (const tabId of removed) {
      const found = findTabById(tabId);
      const submitted = submittedTabs.get(tabId);
      if (!found || !submitted) continue;
      const { doc, tab } = found;
      if (tab.content === submitted.content && tab.title === submitted.title) {
        changed = removeTabFromState(tabId) || changed;
        continue;
      }
      const copy = makeConflictCopy(tab);
      disposeTabModel(tab.id);
      delete vaultHashes[tab.id];
      doc.tabs[doc.tabs.indexOf(tab)] = copy;
      if (doc.activeTabId === tab.id) doc.activeTabId = copy.id;
      doc.updatedAt = now();
      madeConflictCopy = true;
      changed = true;
    }
    for (const docId of removedDocuments) {
      const doc = state.documents.find((candidate) => candidate.id === docId);
      if (doc?.tabs.some((tab) => !submittedTabs.has(tab.id))) continue;
      if (removeDocumentFromState(docId)) changed = true;
    }

    if (changed) {
      revision += 1;
      renderRail();
      renderWorkspace();
      applyView();
      if (madeConflictCopy) {
        showSnackbar(
          "フォルダの内容と食い違いました。この画面の内容を「競合コピー」として残しました。",
          "",
          null,
          9000
        );
      }
    }

    return changed;
  }

  function makeConflictCopy(tab) {
    const timestamp = now();
    return { ...tab, id: createId("tab"), title: `${tab.title}（競合コピー）`,
      createdAt: timestamp, updatedAt: timestamp };
  }

  async function reloadFromVault() {
    if (!vaultMode || vaultLoadInProgress || readOnlyMode || vaultLocationChanging ||
        vaultDirty || saveInFlight || revision !== savedRevision) return;

    vaultLoadInProgress = true;
    remotePending = false;
    const startRevision = revision;
    const locationRevision = vaultLocationRevision;
    try {
      const loaded = await vaultClient.load();
      if (locationRevision !== vaultLocationRevision || readOnlyMode) return;
      // 読み込みを待つ間に打たれた文字があれば、古い内容で上書きしない。
      // 次の保存で Vault 側と突き合わせてから、もう一度読み込む
      if (revision !== startRevision || revision !== savedRevision || saveInFlight || vaultDirty) {
        remotePending = true;
        if (!saveTimer && !saveInFlight) scheduleSave();
        return;
      }
      const next = normalizeState(loaded?.state);
      vaultRoot = loaded?.root || vaultRoot;
      adoptVaultState(next, loaded?.hashes || {}, loaded?.baseDocIds || [], { preserveTabs: true });
      updateVaultStatus("vault");
      const recovered = Array.isArray(loaded?.recovered) ? loaded.recovered : [];
      if (recovered.length > 0) {
        showRecoveredTabs(recovered.length);
        scheduleSave();
      }
    } catch (error) {
      if (locationRevision !== vaultLocationRevision || readOnlyMode) return;
      NT.reportError(error, { boundary: "editor.vault", level: "warn" });
      updateVaultStatus("error");
    } finally {
      vaultLoadInProgress = false;
      if (remotePending) handleVaultChanged();
    }
  }

  function handleVaultChanged() {
    if (readOnlyMode) return;
    remotePending = true;
    if (!vaultMode || !stateLoaded || vaultLocationChanging || vaultLoadInProgress || vaultDirty ||
        saveInFlight || revision !== savedRevision) return;

    clearTimeout(vaultReloadTimer);
    vaultReloadTimer = setTimeout(() => {
      vaultReloadTimer = null;
      runInBackground(reloadFromVault(), "editor.vault");
    }, 250);
  }

  function getActiveDoc() {
    return (
      state.documents.find((doc) => doc.id === state.activeDocumentId) ?? null
    );
  }

  function getActiveTab(doc = getActiveDoc()) {
    if (!doc) return null;
    return (
      doc.tabs.find((tab) => tab.id === doc.activeTabId) ?? doc.tabs[0] ?? null
    );
  }

  function ensureActiveTab(doc) {
    if (!doc) return null;
    if (doc.tabs.length === 0) doc.tabs.push(createTab(1));
    if (!doc.tabs.some((tab) => tab.id === doc.activeTabId)) {
      doc.activeTabId = doc.tabs[0].id;
    }
    return getActiveTab(doc);
  }

  function findTabById(tabId) {
    for (const doc of state.documents) {
      const tab = doc.tabs.find((candidate) => candidate.id === tabId);
      if (tab) return { doc, tab };
    }
    return null;
  }

  /* ---------- Pasted images ---------- */

  function escapeRegExp(value) {
    return String(value).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  }

  function openImageDb() {
    if (imageDbPromise) return imageDbPromise;

    imageDbPromise = new Promise((resolve, reject) => {
      if (!globalThis.indexedDB) {
        reject(new Error("IndexedDB is not available"));
        return;
      }

      const request = indexedDB.open(IMAGE_DB_NAME, 1);
      request.onupgradeneeded = () => {
        const db = request.result;
        if (!db.objectStoreNames.contains(IMAGE_STORE_NAME)) {
          db.createObjectStore(IMAGE_STORE_NAME, { keyPath: "id" });
        }
      };
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    }).catch((error) => {
      imageDbPromise = null;
      throw error;
    });

    return imageDbPromise;
  }

  async function putImageRecord(record) {
    const db = await openImageDb();
    await new Promise((resolve, reject) => {
      const transaction = db.transaction(IMAGE_STORE_NAME, "readwrite");
      transaction.objectStore(IMAGE_STORE_NAME).put(record);
      transaction.oncomplete = () => resolve();
      transaction.onerror = () => reject(transaction.error);
      transaction.onabort = () => reject(transaction.error);
    });
  }

  async function readImageRecord(id) {
    const db = await openImageDb();
    return new Promise((resolve, reject) => {
      const transaction = db.transaction(IMAGE_STORE_NAME, "readonly");
      const request = transaction.objectStore(IMAGE_STORE_NAME).get(id);
      request.onsuccess = () => resolve(request.result ?? null);
      request.onerror = () => reject(request.error);
      // 失敗以外の理由（DB の終了など）でも中断されると、onerror は来ない
      transaction.onabort = () =>
        reject(transaction.error ?? new Error("画像の読み込みが中断されました"));
    });
  }

  function base64ToBlob(base64, type) {
    const binary = atob(base64);
    const bytes = new Uint8Array(binary.length);
    for (let index = 0; index < binary.length; index += 1) {
      bytes[index] = binary.charCodeAt(index);
    }
    return new Blob([bytes], { type: type || "image/png" });
  }

  async function blobToBase64(blob) {
    const bytes = new Uint8Array(await blob.arrayBuffer());
    let binary = "";
    const chunkSize = 0x8000;
    for (let index = 0; index < bytes.length; index += chunkSize) {
      binary += String.fromCharCode(
        ...bytes.subarray(index, index + chunkSize)
      );
    }
    return btoa(binary);
  }

  async function loadVaultImageRecord(id) {
    if (!vaultClient?.isAvailable?.()) return null;

    try {
      const image = await vaultClient.getImage(id);
      if (!image?.data) return null;
      const record = {
        id,
        blob: base64ToBlob(image.data, image.type),
        width: image.width || IMAGE_DEFAULT_WIDTH,
        height: image.height || 480,
        type: image.type || "image/png",
        createdAt: image.createdAt || now(),
      };
      imageRecordCache.set(id, record);
      return record;
    } catch (error) {
      if (error?.code !== "NOT_FOUND") {
        NT.reportError(NT.toAppError(error, "STORAGE_READ", "editor.images"), {
          level: "warn",
        });
      }
      return null;
    }
  }

  async function loadImageRecord(id) {
    if (imageRecordCache.has(id)) return imageRecordCache.get(id);

    let local = null;
    try {
      local = await readImageRecord(id);
    } catch (error) {
      // ローカルにない場合は Vault を試す。読めない画像は「画像なし」にする
      NT.reportError(NT.toAppError(error, "STORAGE_READ", "editor.images"), {
        level: "warn",
      });
    }
    if (local) {
      imageRecordCache.set(id, local);
      return local;
    }

    return loadVaultImageRecord(id);
  }

  async function saveImageToVault(record) {
    if (!vaultClient?.isAvailable?.()) return;
    try {
      const data = await blobToBase64(record.blob);
      await vaultClient.saveImage({
        id: record.id,
        data,
        mimeType: record.type,
        width: record.width,
        height: record.height,
      });
    } catch (error) {
      NT.reportError(NT.toAppError(error, "STORAGE_WRITE", "editor.images"), {
        level: "warn",
      });
    }
  }

  function getImageSource(record) {
    if (record?.source) return record.source;
    if (!record?.blob) return "";

    let url = imageObjectUrls.get(record.id);
    if (!url) {
      url = URL.createObjectURL(record.blob);
      imageObjectUrls.set(record.id, url);
    }
    return url;
  }

  function loadImageDimensions(source) {
    return new Promise((resolve, reject) => {
      const image = new Image();
      image.referrerPolicy = "no-referrer";
      const timer = setTimeout(() => {
        image.removeAttribute("src");
        reject(new Error("Image load timed out"));
      }, 10000);
      image.onload = () => {
        clearTimeout(timer);
        resolve({
          width: image.naturalWidth || IMAGE_DEFAULT_WIDTH,
          height: image.naturalHeight || 480,
        });
      };
      image.onerror = () => {
        clearTimeout(timer);
        reject(new Error("Failed to read image"));
      };
      image.src = source;
    });
  }

  async function readImageDimensions(file) {
    const url = URL.createObjectURL(file);
    try {
      return await loadImageDimensions(url);
    } finally {
      URL.revokeObjectURL(url);
    }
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
      const scale = Math.min(
        1,
        IMAGE_MAX_DIMENSION / Math.max(bitmap.width, bitmap.height)
      );
      width = Math.max(1, Math.round(bitmap.width * scale));
      height = Math.max(1, Math.round(bitmap.height * scale));

      const needsConversion =
        scale < 1 ||
        !["image/png", "image/jpeg", "image/webp"].includes(file.type);

      if (needsConversion) {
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

    const id = createImageId();
    const record = {
      id,
      blob,
      width,
      height,
      type: blob.type || file.type || "image/png",
      createdAt: now(),
    };

    await putImageRecord(record);
    imageRecordCache.set(id, record);
    await saveImageToVault(record);

    return {
      id,
      width,
      height,
      displayWidth: Math.min(Math.max(width || IMAGE_DEFAULT_WIDTH, 120), 640),
    };
  }

  function handleImagePaste(event) {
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
    if (!model || !currentModelTabId || readOnlyMode) return;

    event.preventDefault();
    event.stopPropagation();
    runInBackground(
      insertImages(files, { tabId: currentModelTabId, model }),
      "editor.images"
    );
  }

  function imageUrl(value) {
    if (!value) return null;
    try {
      return new URL(value);
    } catch {
      return null;
    }
  }

  function isRemoteImageUrl(url) {
    return url && (url.protocol === "https:" || url.protocol === "http:") &&
      !url.username && !url.password;
  }

  function draggedImageUrl(transfer) {
    const template = document.createElement("template");
    template.innerHTML = transfer.getData("text/html");
    const source = template.content.querySelector("img")?.getAttribute("src");
    const uris = transfer.getData("text/uri-list").split(/\r?\n/)
      .map((line) => line.trim()).filter((line) => line && !line.startsWith("#"));
    const download = /^image\/[^:]+:[^:]*:(.+)$/i.exec(transfer.getData("DownloadURL"));
    for (const [value, knownImage] of [
      [source, true], [download?.[1], true],
      ...uris.map((uri) => [uri, false]),
      [transfer.getData("text/plain"), false],
    ]) {
      const url = imageUrl(value);
      if (url?.protocol === "data:" && /^data:image\//i.test(url.href)) return url;
      if (isRemoteImageUrl(url) && (knownImage || IMAGE_FILENAME.test(url.pathname))) return url;
    }
    return null;
  }

  async function fetchDroppedImage(url) {
    try {
      const response = await fetch(url, {
        credentials: "omit",
        referrerPolicy: "no-referrer",
        signal: AbortSignal.timeout(8000),
      });
      if (response.ok) {
        const blob = await response.blob();
        if (blob.type.startsWith("image/")) return blob;
      }
    } catch (error) {
      if (url.protocol === "data:") throw error;
    }
    return null;
  }

  function handleImageDrop(event) {
    const transfer = event.dataTransfer;
    const model = editor?.getModel();
    if (!transfer || !model || !currentModelTabId) return;
    const candidates = transfer.files.length ? Array.from(transfer.files) :
      Array.from(transfer.items, (item) => item.getAsFile()).filter(Boolean);
    const files = candidates.filter((file) => file.type.startsWith("image/") ||
      (!file.type && IMAGE_FILENAME.test(file.name)));
    const url = files.length ? null : draggedImageUrl(transfer);
    if (!files.length && !url) return;

    event.preventDefault();
    event.stopPropagation();
    editor.removeDropIndicator?.();
    if (readOnlyMode) return;
    const position = editor.getTargetAtClientPoint(event.clientX, event.clientY)?.position;
    const context = { tabId: currentModelTabId, model };
    const line = position?.lineNumber ?? editor.getPosition()?.lineNumber ?? 1;
    const anchor = model.deltaDecorations([], [{
      range: new monaco.Range(line, 1, line, 1),
      options: { stickiness: monaco.editor.TrackedRangeStickiness.NeverGrowsWhenTypingAtEdges },
    }]);
    runInBackground(
      insertImages(files, context, { url, anchor }).finally(() => {
        if (!model.isDisposed()) model.deltaDecorations(anchor, []);
      }),
      "editor.images"
    );
  }

  async function insertImages(files, { model, tabId }, { url, anchor } = {}) {
    const canInsert = () => !readOnlyMode && !model.isDisposed() &&
      editor?.getModel() === model && currentModelTabId === tabId;
    try {
      const prepared = [];
      if (url) {
        const blob = await fetchDroppedImage(url);
        if (!canInsert()) return;
        if (blob) {
          files = [blob];
        } else if (isRemoteImageUrl(url)) {
          // ブラウザーが画像データの読み取りを許可しない場合も、画像自体は表示できる。
          const { width, height } = await loadImageDimensions(url.href);
          prepared.push({
            id: createImageId(),
            displayWidth: Math.min(Math.max(width, IMAGE_MIN_WIDTH), IMAGE_DEFAULT_WIDTH),
            source: url.href,
            ratio: height / width,
          });
        }
      }
      for (const file of files) {
        if (!canInsert()) return;
        prepared.push(await prepareImageFile(file));
      }
      if (!canInsert()) return;
      if (prepared.length === 0) throw new Error("No image to insert");

      const position = anchor
        ? model.getDecorationRange(anchor[0])?.getStartPosition()
        : editor.getPosition();
      const lineNumber = Math.min(
        Math.max(position?.lineNumber ?? 1, 1),
        model.getLineCount()
      );

      // 画像は「1行の参照」として扱い、表示だけをその行の中に展開する
      const markerLines = prepared.map((image) => {
        const params = new URLSearchParams({ w: image.displayWidth });
        if (image.source) {
          params.set("src", image.source);
          params.set("ratio", image.ratio);
        }
        return `# yaml-image://${image.id}?${params}`;
      });
      const text = `${markerLines.join("\n")}\n`;

      editor.pushUndoStop();
      const inserted = editor.executeEdits("insert-image", [
        {
          range: new monaco.Range(lineNumber, 1, lineNumber, 1),
          text,
          forceMoveMarkers: true,
        },
      ]);
      editor.pushUndoStop();
      if (!inserted) return;
      for (const image of prepared) enteringImageIds.add(image.id);

      const cursorLine = Math.min(
        lineNumber + markerLines.length,
        model.getLineCount()
      );
      editor.setPosition({ lineNumber: cursorLine, column: 1 });
      editor.focus();
      scheduleImageZones(40);
    } catch (error) {
      NT.reportError(NT.toAppError(error, "STORAGE_WRITE", "editor.images"), {
        level: "warn",
      });
      showSnackbar("画像を挿入できませんでした。");
    }
  }

  function scanImageReferences(model) {
    const references = [];

    for (let lineNumber = 1; lineNumber <= model.getLineCount(); lineNumber++) {
      const match = model.getLineContent(lineNumber).match(IMAGE_REFERENCE);
      if (!match) continue;

      const params = new URLSearchParams(match[3]);
      const width = Number(params.get("w"));
      const url = imageUrl(params.get("src"));
      const ratio = Number(params.get("ratio"));
      references.push({
        lineNumber,
        id: match[2],
        source: isRemoteImageUrl(url) ? url.href : null,
        ratio: ratio > 0 && ratio <= IMAGE_MAX_DIMENSION * 16 ? ratio : 0.5,
        metadataColumn: match[0].indexOf("&src=") + 1,
        markerEndColumn: match[0].length + 1,
        width:
          Number.isFinite(width) && width > 0 ? width : IMAGE_DEFAULT_WIDTH,
      });
    }

    return references;
  }

  function scheduleImageZones(delay = 220) {
    clearTimeout(imageZoneTimer);
    imageZoneTimer = setTimeout(() => {
      imageZoneTimer = null;
      runInBackground(refreshImageZones(), "editor.images");
    }, delay);
  }

  function clearImageZones() {
    finishImageRemoval?.();
    cancelImageResize?.();
    enteringImageIds.clear();
    imageMetadataDecorations?.clear();
    imageZoneGeneration += 1;
    clearTimeout(imageZoneTimer);
    imageZoneTimer = null;

    lastImageZoneSignature = "";

    if (!editor || imageZoneIds.length === 0) {
      imageZoneIds = [];
      return;
    }

    const ids = imageZoneIds;
    imageZoneIds = [];
    try {
      editor.changeViewZones((accessor) => {
        for (const zoneId of ids) accessor.removeZone(zoneId);
      });
    } catch (error) {
      // エディタの破棄中は失敗しうる。動作には影響しないので記録だけ残す
      NT.reportError(error, { boundary: "editor.images", level: "debug" });
    }
  }

  async function refreshImageZones() {
    clearTimeout(imageZoneTimer);
    imageZoneTimer = null;
    if (finishImageRemoval) return;

    const model = editor?.getModel();
    if (!model) {
      clearImageZones();
      return;
    }

    const generation = ++imageZoneGeneration;
    const references = scanImageReferences(model);
    if (references.length === 0) {
      clearImageZones();
      return;
    }
    imageMetadataDecorations?.set(references.filter(({ metadataColumn }) => metadataColumn > 0)
      .map(({ lineNumber, metadataColumn, markerEndColumn }) => ({
        range: new monaco.Range(lineNumber, metadataColumn, lineNumber, markerEndColumn),
        options: { inlineClassName: "note-image-metadata" },
      })));

    const entries = [];
    for (const reference of references) {
      const record = reference.source
        ? { source: reference.source, width: 1, height: reference.ratio }
        : await loadImageRecord(reference.id);
      if (generation !== imageZoneGeneration) return;
      entries.push({ reference, record });
    }

    if (
      generation !== imageZoneGeneration ||
      editor?.getModel() !== model ||
      finishImageRemoval
    ) {
      return;
    }

    const layout = editor.getLayoutInfo();
    const maxWidth = Math.max(1, layout.contentWidth - IMAGE_ZONE_PADDING);
    const signature = JSON.stringify([layout.contentWidth, references]);

    if (
      signature === lastImageZoneSignature &&
      imageZoneIds.length > 0
    ) {
      return;
    }

    try {
      cancelImageResize?.();
      const activeControl = document.activeElement;
      const activeImage = activeControl?.closest(".note-image[data-image-key]");
      let nextControl;
      editor.changeViewZones((accessor) => {
        for (const zoneId of imageZoneIds) accessor.removeZone(zoneId);
        imageZoneIds = [];

        for (const { reference, record } of entries) {
          const width = Math.min(Math.max(IMAGE_MIN_WIDTH, reference.width), maxWidth);

          if (!record) {
            const domNode = createMissingImageFigure(reference);
            imageZoneIds.push(
              accessor.addZone({
                afterLineNumber: reference.lineNumber,
                heightInPx: 96,
                domNode,
              })
            );
            continue;
          }

          const ratio = record.width > 0 ? record.height / record.width : 0.5;
          const heightForWidth = (value) => Math.ceil(value * ratio) + IMAGE_ZONE_PADDING;
          const zone = {
            afterLineNumber: reference.lineNumber,
            heightInPx: heightForWidth(width),
            suppressMouseDown: true,
          };
          let zoneId;
          zone.domNode = createImageFigure(reference, record, width, (nextWidth) => {
            zone.heightInPx = heightForWidth(nextWidth);
            editor.changeViewZones((zones) => zones.layoutZone(zoneId));
          });
          zoneId = accessor.addZone(zone);
          imageZoneIds.push(zoneId);
          enteringImageIds.delete(reference.id);

          if (activeImage?.dataset.imageKey === imageReferenceKey(reference)) {
            nextControl = [...zone.domNode.querySelectorAll("button")].find(
              (button) => button.className === activeControl.className
            );
          }
        }
      });
      if (nextControl) {
        nextControl.parentElement.firstElementChild.focus({ preventScroll: true });
        nextControl.focus({ preventScroll: true });
      }
      lastImageZoneSignature = signature;
    } catch (error) {
      NT.reportError(NT.toAppError(error, "RENDER", "editor.images"), {
        boundary: "editor.images",
      });
    }
  }

  function imageReferenceKey(reference) {
    return `${reference.lineNumber}:${reference.id}`;
  }

  function createImageFigure(reference, record, width, layoutImage) {
    const wrapper = document.createElement("div");
    wrapper.className = "note-image-zone";

    const figure = document.createElement("figure");
    figure.className = "note-image";
    figure.style.width = `${width}px`;
    figure.dataset.imageKey = imageReferenceKey(reference);
    if (enteringImageIds.has(reference.id)) figure.dataset.imageMotion = "enter";

    const setWidth = (value) => {
      width = value;
      figure.style.width = `${value}px`;
      layoutImage(value);
    };

    const deleteButton = document.createElement("button");
    deleteButton.type = "button";
    deleteButton.className = "note-image-delete";
    deleteButton.setAttribute("aria-label", "画像を削除");
    deleteButton.setAttribute("aria-keyshortcuts", "Delete Backspace");
    deleteButton.title = "画像を削除";
    deleteButton.append(icon("close"));
    deleteButton.addEventListener("click", (event) => {
      event.preventDefault();
      event.stopPropagation();
      animateImageRemoval(reference, figure);
    });

    const preview = document.createElement("button");
    preview.type = "button";
    preview.className = "note-image-preview";
    preview.setAttribute("aria-label", "画像を拡大");
    preview.title = "クリック、または Enter キーで拡大";
    const image = document.createElement("img");
    image.referrerPolicy = "no-referrer";
    image.src = getImageSource(record);
    if (record.source) {
      image.addEventListener("error", () => {
        image.alt = "画像を読み込めませんでした";
      }, { once: true });
    }
    image.alt = "";
    image.draggable = false;
    image.decoding = "async";
    preview.append(image);
    preview.addEventListener("click", () => {
      openImagePreview(record, figure);
    });

    const handle = document.createElement("button");
    handle.type = "button";
    handle.className = "note-image-resize";
    handle.setAttribute("aria-label", "画像の幅を変更");
    handle.title = "ドラッグ、または ← → キーで幅を変更";
    handle.append(icon("image-resize"));

    handle.addEventListener("pointerdown", (event) => {
      startImageResize(event, reference, width, setWidth);
    });

    handle.addEventListener("keydown", (event) => {
      if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
      event.preventDefault();

      if (readOnlyMode || cancelImageResize || finishImageRemoval) return;
      const nextWidth = clampImageWidth(width + (event.key === "ArrowRight" ? 24 : -24));
      if (nextWidth === width) return;

      setWidth(nextWidth);
      updateImageWidth(reference, nextWidth);
    });

    figure.addEventListener("mousedown", (event) => {
      event.stopPropagation();
    });
    figure.addEventListener("keydown", (event) => {
      if (isImeKey(event)) return;
      if (
        (event.key === "Delete" || event.key === "Backspace") &&
        !event.altKey && !event.ctrlKey && !event.metaKey && !event.shiftKey
      ) {
        event.preventDefault();
        event.stopPropagation();
        if (!event.repeat) animateImageRemoval(reference, figure);
        return;
      }
      if (event.key !== "Escape") return;
      event.preventDefault();
      event.stopPropagation();
      if (cancelImageResize) cancelImageResize();
      else editor?.focus();
    });

    figure.append(preview, deleteButton, handle);
    wrapper.append(figure);
    return wrapper;
  }

  function openImagePreview(record, figure) {
    const source = getImageSource(record);
    if (!source || els.imagePreviewDialog.open) return;
    imagePreviewOpener = {
      model: editor?.getModel(),
      key: figure.dataset.imageKey,
    };
    els.imagePreviewImage.referrerPolicy = "no-referrer";
    els.imagePreviewImage.src = source;
    els.imagePreviewDialog.showModal();
  }

  function closeImagePreview() {
    const dialog = els.imagePreviewDialog;
    if (!dialog.open || dialog.dataset.imageMotion === "exit") return;
    dialog.dataset.imageMotion = "exit";
    cancelImagePreviewExit = afterImageMotion(dialog, "image-preview-exit", () => dialog.close());
  }

  function afterImageMotion(element, name, onFinish) {
    const animation = element.getAnimations().find(({ animationName }) => animationName === name);
    const duration = animation?.effect?.getComputedTiming().endTime || 0;
    let timer;
    let active = true;
    const cancel = () => {
      active = false;
      clearTimeout(timer);
    };
    const finish = () => {
      if (!active) return;
      cancel();
      onFinish();
    };
    if (duration === 0) {
      finish();
    } else {
      timer = setTimeout(finish, duration + 50);
      animation.finished.then(finish, finish);
    }
    return cancel;
  }

  function animateImageRemoval(reference, figure) {
    const model = editor?.getModel();
    if (!model || !monaco || readOnlyMode || figure.inert || finishImageRemoval) return;

    cancelImageResize?.();
    if (!removeImageReference(model, reference)) return;

    editor.focus();
    figure.inert = true;
    figure.dataset.imageMotion = "exit";
    let cancelMotion;
    const finish = () => {
      cancelMotion?.();
      finishImageRemoval = null;
      lastImageZoneSignature = "";
      scheduleImageZones(0);
    };
    finishImageRemoval = finish;
    cancelMotion = afterImageMotion(figure, "note-image-exit", finish);
    showSnackbar("画像を削除しました。");
  }

  function findImageReference(model, reference) {
    const matches = scanImageReferences(model).filter(({ id }) => id === reference.id);
    return matches.find(({ lineNumber }) => lineNumber === reference.lineNumber) ?? matches[0];
  }

  function removeImageReference(model, reference) {
    if (readOnlyMode || model.isDisposed()) return false;
    const target = findImageReference(model, reference);
    if (!target) return false;

    const { lineNumber } = target;
    const lineCount = model.getLineCount();
    const maxColumn = model.getLineMaxColumn(lineNumber);
    const range =
      lineNumber < lineCount
        ? new monaco.Range(lineNumber, 1, lineNumber + 1, 1)
        : lineNumber > 1
          ? new monaco.Range(
              lineNumber - 1,
              model.getLineMaxColumn(lineNumber - 1),
              lineNumber,
              maxColumn
            )
          : new monaco.Range(1, 1, 1, maxColumn);

    const edits = [{ range, text: "", forceMoveMarkers: true }];
    editor.pushUndoStop();
    const removed = editor.executeEdits("remove-image", edits);
    editor.pushUndoStop();
    return removed;
  }

  function createMissingImageFigure(reference) {
    const wrapper = document.createElement("div");
    wrapper.className = "note-image-zone";

    const figure = document.createElement("figure");
    figure.className = "note-image note-image-missing";
    figure.style.width = "360px";
    figure.textContent = `画像が見つかりません（${reference.id}）`;
    wrapper.append(figure);
    return wrapper;
  }

  function clampImageWidth(width) {
    const contentWidth = editor.getLayoutInfo().contentWidth;
    return Math.round(
      Math.min(Math.max(1, contentWidth - IMAGE_ZONE_PADDING), Math.max(IMAGE_MIN_WIDTH, width))
    );
  }

  function startImageResize(event, reference, initialWidth, setWidth) {
    const model = editor?.getModel();
    if (
      !model || readOnlyMode || event.button !== 0 ||
      cancelImageResize || finishImageRemoval
    ) {
      return;
    }

    const handle = event.currentTarget;
    const { pointerId, clientX: startX } = event;
    handle.focus({ preventScroll: true });
    handle.setPointerCapture(pointerId);
    event.preventDefault();
    event.stopPropagation();

    let width = initialWidth;
    let frame = 0;

    const handleMove = (moveEvent) => {
      if (moveEvent.pointerId !== pointerId) return;
      width = clampImageWidth(initialWidth + moveEvent.clientX - startX);
      if (frame) return;
      frame = requestAnimationFrame(() => {
        frame = 0;
        setWidth(width);
      });
    };

    const finish = (commit) => {
      handle.removeEventListener("pointermove", handleMove);
      handle.removeEventListener("pointerup", handleUp);
      handle.removeEventListener("pointercancel", handleCancel);
      handle.removeEventListener("lostpointercapture", handleCancel);
      cancelAnimationFrame(frame);
      cancelImageResize = null;
      if (handle.hasPointerCapture(pointerId)) handle.releasePointerCapture(pointerId);
      document.body.classList.remove("image-resizing");

      if (editor?.getModel() !== model) return;
      const finalWidth = commit ? width : initialWidth;
      setWidth(finalWidth);
      if (finalWidth !== initialWidth) updateImageWidth(reference, finalWidth);
    };
    const handleUp = (upEvent) => {
      if (upEvent.pointerId !== pointerId) return;
      width = clampImageWidth(initialWidth + upEvent.clientX - startX);
      finish(!readOnlyMode);
    };
    const handleCancel = (cancelEvent) => {
      if (cancelEvent.pointerId === pointerId) finish(false);
    };
    cancelImageResize = () => finish(false);

    document.body.classList.add("image-resizing");
    handle.addEventListener("pointermove", handleMove);
    handle.addEventListener("pointerup", handleUp);
    handle.addEventListener("pointercancel", handleCancel);
    handle.addEventListener("lostpointercapture", handleCancel);
  }

  function updateImageWidth(reference, width) {
    const model = editor?.getModel();
    if (!model || !monaco || readOnlyMode) return;

    const target = findImageReference(model, reference);
    if (!target) return;

    const { lineNumber } = target;
    const safeWidth = Math.max(IMAGE_MIN_WIDTH, Math.round(width));
    const match = model.getLineContent(lineNumber).match(IMAGE_REFERENCE);
    if (!match) return;

    const params = new URLSearchParams(match[3]);
    params.set("w", String(safeWidth));
    editor.pushUndoStop();
    editor.executeEdits("resize-image", [
      {
        range: new monaco.Range(
          lineNumber,
          1,
          lineNumber,
          match[0].length + 1
        ),
        text: `${match[1]}${match[2]}?${params}`,
        forceMoveMarkers: true,
      },
    ]);
    editor.pushUndoStop();
    scheduleImageZones(60);
  }

  /* ---------- Save ---------- */

  function setSaveStatus(statusName) {
    els.saveStatus.dataset.state = statusName;
    // 保存できない間は、内容を手元に控える手段を常に見せておく
    els.saveExport.hidden = !(statusName === "error" && loadError === null);
    renderSaveStatus();
  }

  function renderSaveStatus() {
    const labels = {
      saved: "保存済み",
      pending: "未保存",
      saving: "保存中…",
      unsynced: "未同期",
      error: "保存できません",
    };
    const stateName = els.saveStatus.dataset.state;
    const connection = els.saveStatus.dataset.vault;
    // フォルダにつながらなくても、控えまで書けていれば「保存できません」ではない
    const indicatorState =
      stateName === "saved" && connection === "error" ? "unsynced" : stateName;
    els.saveStatus.dataset.save = indicatorState;
    els.vaultStatus.dataset.save = indicatorState;
    // 書き終えていても、フォルダとつながっていなければそれを伝える
    const label =
      connection === "error" && stateName === "saved"
        ? "フォルダに接続できません"
        : labels[stateName];
    els.vaultStatusText.textContent = label;
    els.saveStatus.setAttribute("aria-label", label);
    els.saveStatus.title = label;
    if (els.saveAnnouncement.textContent !== label) {
      els.saveAnnouncement.textContent = label;
    }
    if (!els.saveDetails.open) return;
    els.saveDetailsState.textContent = label;
    els.saveDetailsLocation.textContent = vaultMode && vaultRoot ? vaultRoot : "このブラウザ";
    els.saveDetailsError.textContent =
      lastSaveError?.message ||
      (vaultDirty
        ? "フォルダに書けなかった変更は、このブラウザに控えてあります。つながりしだい自動で送ります。"
        : "");
    els.saveDetailsError.hidden = !els.saveDetailsError.textContent;
    els.vaultReconnect.hidden = connection !== "error";
    // 保存先を選べるのは sympl-host につながっているときだけ
    els.saveDetailsChange.hidden = connection !== "vault" || readOnlyMode;
  }

  function openSaveDetails() {
    els.saveDetails.showModal();
    renderSaveStatus();
  }

  function captureActiveContent() {
    if (!editor) return;
    const doc = getActiveDoc();
    const tab = getActiveTab(doc);
    if (!tab || currentModelTabId !== tab.id) return;
    const model = editor.getModel();
    if (!model) return;
    const value = model.getValue();
    if (tab.content !== value) tab.content = value;
  }

  function scheduleSave() {
    if (saveBlocked || readOnlyMode) return;
    saveRetryPaused = false;
    setSaveStatus("pending");
    clearTimeout(saveTimer);
    saveTimer = setTimeout(() => {
      saveTimer = null;
      runInBackground(saveNow(), "editor.save");
    }, SAVE_DELAY);
  }

  let saveInFlight = false;
  let saveRequested = false;
  let saveWaiters = [];

  async function saveNow() {
    if (saveBlocked) return;
    saveRetryPaused = false;

    clearTimeout(saveTimer);
    saveTimer = null;

    if (saveInFlight) {
      saveRequested = true;
      return new Promise((resolve) => {
        saveWaiters.push(resolve);
      });
    }

    saveInFlight = true;
    let snapshotRevision = revision;

    try {
      do {
        saveRequested = false;
        captureActiveContent();

        snapshotRevision = revision;
        setSaveStatus("saving");

        if (vaultMode) {
          const submittedTabs = new Map(state.documents.flatMap((doc) =>
            doc.tabs.map((tab) => [tab.id, { content: tab.content, title: tab.title }])
          ));
          const submittedDocIds = state.documents.map((doc) => doc.id);
          const submittedHashes = { ...vaultHashes };
          // postMessage は呼び出した時点で直列化するので、state を直接渡せる
          const result = await vaultClient.save(
            state,
            submittedHashes,
            [...vaultDocIds]
          );
          // エディタが知らないタブ（AI が追加したもの）の hash は base に
          // 含めない。含めると次の保存で「エディタが削除した」と誤判定される。
          const knownTabIds = new Set(
            state.documents.flatMap((doc) => doc.tabs.map((tab) => tab.id))
          );
          vaultHashes = {};
          for (const [tabId, hash] of Object.entries(result?.hashes || {})) {
            if (submittedTabs.has(tabId) && knownTabIds.has(tabId)) vaultHashes[tabId] = hash;
            else if (!submittedTabs.has(tabId)) remotePending = true;
          }
          applyVaultSaveResult(result, submittedTabs, submittedHashes);
          vaultDocIds = submittedDocIds;
          vaultDirty = false;
          vaultRetryAttempt = 0;
          clearTimeout(vaultRetryTimer);
          vaultRetryTimer = null;
          updateVaultStatus("vault");
          runInBackground(mirrorToBrowser(false), "editor.mirror");
        } else {
          // 変わったドキュメントだけを書く。書き込む値はストアが複製する
          const result = await notesStore.save(state);
          if (!result.ok) throw result.error;
        }

        savedRevision = snapshotRevision;
        lastSaveError = null;

        if (revision === snapshotRevision) {
          setSaveStatus("saved");
        } else {
          setSaveStatus("saving");
        }
      } while (saveRequested || revision !== savedRevision);

    } catch (error) {
      saveRetryPaused = true;
      if (vaultClient?.isSuperseded?.(error)) {
        // 再接続で古い接続ごと中断されただけ。reconnectVault が接続後に保存し直す
        NT.reportError(error, { boundary: "editor.save", level: "debug" });
        return;
      }
      if (vaultMode) {
        updateVaultStatus("error");
        // フォルダに書けなかった。ブラウザに控えられれば内容は失われないので、
        // 「未同期」として再試行を続ける（つながったら reconnectVault が送る）
        try {
          await mirrorToBrowser(true);
          NT.reportError(error, { boundary: "editor.save", level: "debug" });
          savedRevision = snapshotRevision;
          vaultDirty = true;
          lastSaveError = null;
          saveRetryPaused = false;
          setSaveStatus(revision === savedRevision ? "unsynced" : "pending");
          scheduleVaultRetry();
          return;
        } catch (mirrorError) {
          NT.reportError(mirrorError, { boundary: "editor.mirror", level: "warn" });
        }
      }
      // 保存・Vault の既知のコードは onError の購読者がスナックバーで伝える
      lastSaveError = NT.reportError(error, {
        boundary: "editor.save",
        level: "warn",
      });
      setSaveStatus("error");
      if (!NT.ui.shouldNotify(lastSaveError, { level: "warn" })) {
        showErrorSnackbar(
          new NT.AppError(NT.ErrorCode.STORAGE_WRITE, lastSaveError.message, {
            cause: lastSaveError,
          })
        );
      }
    } finally {
      saveInFlight = false;
      saveWaiters.splice(0).forEach((resolve) => resolve());
      if (revision !== savedRevision && !saveBlocked && !saveRetryPaused) {
        scheduleSave();
      }
      if (remotePending) handleVaultChanged();
    }
  }

  // 起動直後: 控えにだけある変更を送る、フォルダの内容を控える、つながらなければ再試行を始める
  function startVaultSync() {
    if (!vaultMode || readOnlyMode || saveBlocked) return;
    if (vaultDirty) {
      setSaveStatus("unsynced");
      if (vaultReachableAtStart) runInBackground(saveNow(), "editor.save");
    } else if (vaultReachableAtStart) {
      runInBackground(mirrorToBrowser(false), "editor.mirror");
    }
    if (!vaultReachableAtStart) scheduleVaultRetry();
  }

  /* ---------- Rail ---------- */

  const railExpansion = new Map();
  // レールでのタブ複数選択。タブ ID を持ち、描画し直しても選択を保つ
  const railTabSelection = new Set();
  let railSelectionAnchor = null;
  let railDrag = null;
  let railPointer = null;
  let suppressRailClick = false;
  let railGhostReturn = null;
  let railScrollFrame = 0;
  const railRowAnimations = new WeakMap();

  function animateRailRows(update, kind = "tab") {
    const style = getComputedStyle(els.docList);
    const duration = parseFloat(style.getPropertyValue("--md-sys-motion-duration-short4"));
    const easing = style.getPropertyValue("--md-sys-motion-easing-emphasized-decelerate").trim();
    if (!(duration > 0)) {
      update();
      return;
    }

    const visibleRows = () => kind === "document"
      ? [...els.docList.querySelectorAll(".doc-item")]
      : [...els.docList.querySelectorAll(".doc-tab-item:not(.dragging)")]
        .filter((row) => !row.closest(".doc-branch").inert);
    const rowId = (row) => row.dataset.tabId ?? row.dataset.railDocId;
    const previous = visibleRows();
    const tops = new Map(previous.map((row) => [rowId(row), row.getBoundingClientRect().top]));
    if (railDrag?.gap?.isConnected) {
      const { top } = railDrag.gap.getBoundingClientRect();
      const gapSize = parseFloat(getComputedStyle(railDrag.gap.parentElement).rowGap);
      let itemTop = top;
      for (const item of railDrag.items) {
        tops.set(item.dataset.tabId, itemTop);
        itemTop += item.offsetHeight + gapSize;
      }
    }
    for (const row of previous) railRowAnimations.get(row)?.cancel();

    update();

    const offsets = visibleRows().map((row) => [
      row,
      tops.get(rowId(row)) - row.getBoundingClientRect().top,
    ]);
    for (const [row, offset] of offsets) {
      if (Math.abs(offset) < 1 || !Number.isFinite(offset)) continue;
      const animation = row.animate(
        [{ translate: `0 ${offset}px` }, { translate: "0 0" }],
        { duration, easing }
      );
      railRowAnimations.set(row, animation);
    }
  }

  function railSearchText(text) {
    return text.normalize("NFKC").trim().toLowerCase();
  }

  function railSearchResult(doc, query) {
    const titleMatches = railSearchText(doc.title).includes(query);
    const matchingTabs = query
      ? doc.tabs.filter((tab) => railSearchText(tab.title).includes(query))
      : [];
    return {
      visible: titleMatches || matchingTabs.length > 0,
      showMatches: matchingTabs.length > 0,
      tabs: matchingTabs.length ? matchingTabs : doc.tabs,
    };
  }

  // 描画は領域ごとに閉じ込める。失敗した領域だけがフォールバックになる
  function renderRail() {
    endRailDrag();
    return NT.ui.boundary("editor.rail", els.docList, renderRailContent, {
      onRetry: renderRail,
    });
  }

  function renderRailContent() {
    pruneRailTabSelection();
    const query = railSearchText(els.docSearch.value);
    const fragment = document.createDocumentFragment();
    const focused = railFocusWithin(els.docList);

    for (const doc of state.documents) {
      const result = railSearchResult(doc, query);
      if (!result.visible) continue;
      const item = document.createElement("li");
      item.className = "doc-item";
      item.dataset.railDocId = doc.id;

      const heading = document.createElement("div");
      heading.className = "doc-item-heading";

      const disclosure = document.createElement("button");
      disclosure.type = "button";
      disclosure.className = "icon-btn doc-disclosure";
      disclosure.dataset.railFocus = `disclosure-${doc.id}`;
      disclosure.setAttribute("aria-label", `${doc.title}のタブ`);
      disclosure.append(icon("disclosure"));

      const children = document.createElement("ul");
      children.className = "doc-children";
      children.id = `rail-tabs-${doc.id}`;
      const branch = document.createElement("div");
      branch.className = "doc-branch";
      branch.append(children);
      disclosure.setAttribute("aria-controls", children.id);
      const setExpanded = (expanded) => {
        if (!expanded && branch.contains(document.activeElement)) {
          disclosure.focus({ preventScroll: true });
        }
        disclosure.setAttribute("aria-expanded", String(expanded));
        branch.inert = !expanded;
        if (expanded) renderRailTabs(doc, children);
      };
      setExpanded(result.showMatches || (railExpansion.get(doc.id) ?? (doc.id === state.activeDocumentId)));
      disclosure.addEventListener("click", () => {
        const expanded = branch.inert;
        if (!expanded) clearRailTabSelectionForDoc(doc);
        if (!query) railExpansion.set(doc.id, expanded);
        setExpanded(expanded);
      });

      const button = document.createElement("button");
      button.type = "button";
      button.className = "doc-row";
      button.dataset.docId = doc.id;
      button.dataset.railFocus = `doc-${doc.id}`;

      if (doc.id === state.activeDocumentId) {
        button.setAttribute("aria-current", "true");
      }

      const iconWrap = document.createElement("span");
      iconWrap.className = "doc-row-icon";
      iconWrap.append(icon("folder"));

      const name = document.createElement("span");
      name.className = "doc-name";
      const count = document.createElement("span");
      count.className = "doc-count";
      count.setAttribute("aria-hidden", "true");

      button.append(iconWrap, name, count);
      button.addEventListener("click", (event) => {
        if (!event.shiftKey && !event.metaKey && !event.ctrlKey) {
          clearRailTabSelection();
        }
        openDocument(doc.id);
      });

      const menuButton = document.createElement("button");
      menuButton.type = "button";
      menuButton.className = "icon-btn doc-row-menu";
      menuButton.dataset.menuDocId = doc.id;
      menuButton.dataset.railFocus = `menu-${doc.id}`;
      menuButton.setAttribute("aria-haspopup", "menu");
      menuButton.setAttribute("aria-expanded", "false");
      menuButton.title = "ドキュメントの操作";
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
    restoreRailFocus(els.docList, focused);

    if (empty) {
      els.railEmpty.hidden = false;
      els.railEmpty.textContent =
        loadError !== null
          ? "保存データを読み込めなかったため、一覧を表示できません。"
          : state.documents.length === 0
            ? "まだドキュメントがありません。検索欄の右の「＋」から作成できます。"
            : NT.ui.searchEmptyMessage(els.docSearch.value);
    } else {
      els.railEmpty.hidden = true;
    }
  }

  function railFocusWithin(list) {
    const focused = document.activeElement;
    return list.contains(focused) ? focused.dataset.railFocus : null;
  }

  function restoreRailFocus(list, key) {
    if (!key) return;
    list.querySelector(`[data-rail-focus="${CSS.escape(key)}"]`)
      ?.focus({ preventScroll: true });
  }

  function renderRailTabs(doc, list) {
    endRailDrag();
    pruneRailTabSelection();
    const focused = railFocusWithin(list);
    const fragment = document.createDocumentFragment();
    const { tabs } = railSearchResult(doc, railSearchText(els.docSearch.value));
    for (const tab of tabs) {
      const item = document.createElement("li");
      item.className = "doc-tab-item";
      item.dataset.tabId = tab.id;
      item.dataset.selected = String(railTabSelection.has(tab.id));

      const button = document.createElement("button");
      button.type = "button";
      button.className = "doc-row doc-tab-row";
      button.dataset.tabId = tab.id;
      button.dataset.railFocus = `rail-tab-${doc.id}-${tab.id}`;
      button.setAttribute("aria-pressed", String(railTabSelection.has(tab.id)));
      if (state.activeDocumentId === doc.id && doc.activeTabId === tab.id) {
        button.setAttribute("aria-current", "page");
      }
      button.title = tab.title;
      const name = document.createElement("span");
      name.className = "doc-name";
      name.textContent = tab.title;
      button.append(icon("note"), name);
      button.addEventListener("click", (event) => {
        if (event.shiftKey) {
          selectRailTabRange(tab.id, { additive: event.metaKey || event.ctrlKey });
          return;
        }
        if (event.metaKey || event.ctrlKey) {
          toggleRailTabSelection(tab.id);
          return;
        }
        clearRailTabSelection();
        openDocument(doc.id, tab.id);
      });
      button.addEventListener("keydown", (event) => {
        if (event.key !== " ") return;
        event.preventDefault();
        if (event.shiftKey) selectRailTabRange(tab.id, { additive: true });
        else toggleRailTabSelection(tab.id);
      });

      // タブ行の右端にも ⋮ を置く。ドキュメント行と同じ位置でメニューを開く
      const menuButton = document.createElement("button");
      menuButton.type = "button";
      menuButton.className = "icon-btn doc-tab-menu";
      menuButton.dataset.railFocus = `rail-tab-menu-${doc.id}-${tab.id}`;
      menuButton.setAttribute("aria-haspopup", "menu");
      menuButton.setAttribute("aria-expanded", "false");
      menuButton.setAttribute("aria-label", `${tab.title}の操作`);
      menuButton.title = "タブの操作";
      menuButton.append(icon("more"));
      menuButton.addEventListener("click", (event) => {
        event.stopPropagation();
        openTabMenu(tab.id, menuButton);
      });

      item.append(button, menuButton);
      fragment.append(item);
    }
    list.replaceChildren(fragment);
    restoreRailFocus(list, focused);
  }

  function railTabRows() {
    return [...els.docList.querySelectorAll(".doc-tab-row[data-tab-id]")];
  }

  // 消えたタブ（削除・別ウィンドウの変更）を選択から外す
  function pruneRailTabSelection() {
    const alive = new Set(
      state.documents.flatMap((doc) => doc.tabs.map((tab) => tab.id))
    );
    for (const tabId of [...railTabSelection]) {
      if (!alive.has(tabId)) railTabSelection.delete(tabId);
    }
    if (railSelectionAnchor && !alive.has(railSelectionAnchor)) {
      railSelectionAnchor = null;
    }
  }

  function applyRailTabSelection() {
    for (const item of els.docList.querySelectorAll(".doc-tab-item[data-tab-id]")) {
      const selected = railTabSelection.has(item.dataset.tabId);
      item.dataset.selected = String(selected);
      item.querySelector(".doc-tab-row")
        ?.setAttribute("aria-pressed", String(selected));
    }
  }

  function clearRailTabSelection() {
    if (railTabSelection.size === 0) return;
    railTabSelection.clear();
    railSelectionAnchor = null;
    applyRailTabSelection();
  }

  function clearRailTabSelectionForDoc(doc) {
    const ids = new Set(doc.tabs.map((tab) => tab.id));
    let changed = false;
    for (const tabId of [...railTabSelection]) {
      if (!ids.has(tabId)) continue;
      railTabSelection.delete(tabId);
      changed = true;
    }
    if (changed) {
      if (railSelectionAnchor && ids.has(railSelectionAnchor)) {
        railSelectionAnchor = null;
      }
      applyRailTabSelection();
    }
  }

  function toggleRailTabSelection(tabId) {
    if (railTabSelection.has(tabId)) railTabSelection.delete(tabId);
    else railTabSelection.add(tabId);
    railSelectionAnchor = tabId;
    applyRailTabSelection();
  }

  function selectRailTabRange(tabId, { additive = false } = {}) {
    const order = railTabRows().map((row) => row.dataset.tabId);
    const anchor = order.includes(railSelectionAnchor)
      ? railSelectionAnchor
      : tabId;
    const from = order.indexOf(anchor);
    const to = order.indexOf(tabId);
    if (from < 0 || to < 0) return;
    if (!additive) railTabSelection.clear();
    for (const id of order.slice(Math.min(from, to), Math.max(from, to) + 1)) {
      railTabSelection.add(id);
    }
    railSelectionAnchor = anchor;
    applyRailTabSelection();
  }

  function handleRailPointerDown(event) {
    if (!event.isPrimary || event.button !== 0 || event.pointerType === "touch" ||
        readOnlyMode || saveBlocked) return;
    const target = event.target;
    const row = target instanceof Element
      ? target.closest(".doc-tab-row[data-tab-id], .doc-row[data-doc-id]")
      : null;
    if (!row || !els.docList.contains(row)) return;
    railPointer = { id: event.pointerId, row, x: event.clientX, y: event.clientY };
  }

  // 選択済みのタブはまとめて、未選択のタブはその1枚だけ運ぶ。
  function startRailDrag(pointer) {
    railGhostReturn?.();

    const { row } = pointer;
    const docId = row.dataset.docId;
    if (docId) {
      const heading = row.closest(".doc-item-heading");
      railDrag = { kind: "document", docId, items: [heading], destination: null };
      setRailDragImage(heading, pointer);
      document.body.classList.add("rail-tab-dragging");
      return;
    }
    const tabId = row.dataset.tabId;
    const ids = railTabSelection.has(tabId)
      ? railTabRows().map((candidate) => candidate.dataset.tabId)
        .filter((id) => railTabSelection.has(id))
      : [tabId];

    const selectedIds = new Set(ids);
    const items = [...els.docList.querySelectorAll(".doc-tab-item")]
      .filter((item) => selectedIds.has(item.dataset.tabId));
    const gap = document.createElement("li");
    gap.className = "rail-drop-gap";
    gap.setAttribute("aria-hidden", "true");
    const height = items.reduce((total, item) => total +
      item.querySelector(".doc-tab-row").getBoundingClientRect().height, 0);
    gap.style.setProperty("--rail-gap-rows", String(items.length - 1));
    gap.style.setProperty("--rail-gap-height", `${height}px`);
    railDrag = { kind: "tab", ids, selectedIds, items, gap, destination: null, pointer: null, tabId };
    setRailDragImage(row.closest(".doc-tab-item"), pointer);
    document.body.classList.add("rail-tab-dragging");
  }

  function setRailDragImage(item, { x, y }) {
    const rect = item.getBoundingClientRect();
    const ghost = item.cloneNode(true);
    ghost.classList.add("rail-drag-ghost");
    ghost.inert = true;
    ghost.setAttribute("aria-hidden", "true");
    ghost.style.width = `${rect.width}px`;
    document.body.append(ghost);
    railDrag.ghost = ghost;
    railDrag.grabX = x - rect.left;
    railDrag.grabY = y - rect.top;
    item.classList.add("rail-ghost-target");
  }

  function moveRailDragImage(event) {
    if (!railDrag?.ghost) return;
    railDrag.ghost.style.left = `${event.clientX - railDrag.grabX}px`;
    railDrag.ghost.style.top = `${event.clientY - railDrag.grabY}px`;
  }

  function settleRailDrag(destination) {
    if (!railDrag) return;
    const { kind, ids, ghost, docId, tabId } = railDrag;
    // ドラッグ終了とDOMの再描画をまたいで同じ複製を保持する。
    railDrag.ghost = null;
    els.docList.classList.add("rail-drop-settled");
    animateRailRows(() => {
      endRailDrag();
      if (!destination) return;
      if (kind === "document") moveRailDocument(docId, destination.id, destination.after);
      else moveRailTabs(ids, destination.doc.id, destination.beforeTabId);
    }, kind);
    if (!ghost) return;

    const item = kind === "document"
      ? els.docList.querySelector(`.doc-item[data-rail-doc-id="${CSS.escape(docId)}"] > .doc-item-heading`)
      : els.docList.querySelector(`.doc-tab-item[data-tab-id="${CSS.escape(tabId)}"]`);
    const style = getComputedStyle(els.docList);
    const duration = parseFloat(style.getPropertyValue("--md-sys-motion-duration-short4"));
    if (!item || item.closest(".doc-branch")?.inert || !(duration > 0)) {
      ghost.remove();
      return;
    }

    railRowAnimations.get(kind === "document" ? item.parentElement : item)?.cancel();
    const from = ghost.getBoundingClientRect();
    const to = item.getBoundingClientRect();
    item.classList.add("rail-ghost-target");
    const easing = style.getPropertyValue("--md-sys-motion-easing-emphasized-decelerate").trim();
    const animation = ghost.animate([
      { translate: "0 0" },
      { translate: `${to.left - from.left}px ${to.top - from.top}px`, opacity: 1 },
    ], { duration, easing, fill: "forwards" });
    const finish = () => {
      if (railGhostReturn !== finish) return;
      railGhostReturn = null;
      animation.cancel();
      ghost.remove();
      item.classList.remove("rail-ghost-target");
    };
    railGhostReturn = finish;
    animation.finished.then(finish, finish);
  }

  function railDropDestination(event) {
    if (!railDrag || readOnlyMode || saveBlocked) return null;
    const target = document.elementFromPoint(event.clientX, event.clientY);
    if (railDrag.kind === "document") return railDocumentDestination(event, target);
    const list = target?.closest(".doc-children");
    if (!list || !els.docList.contains(list) || list.parentElement.inert) return null;
    const column = list.querySelector(".doc-tab-item:not(.dragging), .rail-drop-gap");
    if (!column) return null;
    const { left, right } = column.getBoundingClientRect();
    const { top: listTop, bottom } = list.getBoundingClientRect();
    if (event.clientX < left || event.clientX >= right ||
        event.clientY < listTop || event.clientY >= bottom) return null;

    // プレビューが行を押し動かしても、ポインターが静止中なら位置を変更しない。
    const pointer = railDrag.pointer;
    if (pointer && pointer.x === event.clientX && pointer.y === event.clientY &&
        pointer.scrollTop === els.docList.scrollTop && railDrag.destination?.list === list) {
      return railDrag.destination;
    }

    const docItem = list.closest(".doc-item");
    const doc = state.documents.find(
      (candidate) => candidate.id === docItem?.dataset.railDocId
    );
    if (!doc) return null;
    const rows = [...list.querySelectorAll(".doc-tab-item")]
      .filter((row) => !railDrag.selectedIds.has(row.dataset.tabId));
    const beforeRow = rows.find((row) => {
      // アニメーション中も、ドロップ位置は移動後のレイアウトで判定する。
      return event.clientY < listTop + row.offsetTop + row.offsetHeight / 2;
    }) ?? null;
    let beforeTabId = beforeRow?.dataset.tabId ?? null;
    if (!beforeRow && rows.length > 0) {
      const lastId = rows.at(-1).dataset.tabId;
      const lastIndex = doc.tabs.findIndex((tab) => tab.id === lastId);
      beforeTabId = doc.tabs.slice(lastIndex + 1)
        .find((tab) => !railDrag.selectedIds.has(tab.id))?.id ?? null;
    }
    return { doc, list, beforeRow, beforeTabId };
  }

  function railDocumentDestination(event, target) {
    if (!els.docList.contains(target)) return null;
    const hovered = target.closest(".doc-item");
    if (hovered) {
      const heading = hovered.firstElementChild.getBoundingClientRect();
      return { row: hovered, id: hovered.dataset.railDocId, after: event.clientY >= heading.top + heading.height / 2 };
    }
    // 行間でも、次の行の直前を指定できるようにする。
    const items = [...els.docList.querySelectorAll(".doc-item")];
    const next = items.find((item) => item.getBoundingClientRect().top > event.clientY);
    const row = next ?? items.at(-1);
    return row ? { row, id: row.dataset.railDocId, after: !next } : null;
  }

  function showRailDropPreview(destination) {
    const previous = railDrag.destination;
    if (railDrag.kind === "document") {
      if (previous?.row === destination.row && previous?.after === destination.after) return;
      previous?.row.removeAttribute("data-rail-drop");
      destination.row.dataset.railDrop = destination.after ? "after" : "before";
      railDrag.destination = destination;
      return;
    }
    const { list, beforeRow } = destination;
    if (previous?.list === list && previous.beforeRow === beforeRow) {
      return;
    }
    animateRailRows(() => {
      for (const item of railDrag.items) item.classList.add("dragging");
      list.insertBefore(railDrag.gap, beforeRow);
      railDrag.destination = destination;
    });
  }

  function clearRailDropPreview() {
    if (!railDrag) return;
    railDrag.pointer = null;
    if (!railDrag.destination) return;
    if (railDrag.kind === "document") {
      railDrag.destination.row.removeAttribute("data-rail-drop");
    } else {
      railDrag.gap.remove();
      for (const item of railDrag.items) item.classList.remove("dragging");
    }
    railDrag.destination = null;
  }

  function handleRailPointerMove(event) {
    const pointer = railPointer;
    if (pointer?.id !== event.pointerId) return;
    if ((event.buttons & 1) === 0) {
      cancelRailPointer(event);
      return;
    }
    if (!railDrag) {
      if (!pointer.row.isConnected || readOnlyMode || saveBlocked) {
        endRailDrag();
        return;
      }
      if (Math.hypot(event.clientX - pointer.x, event.clientY - pointer.y) < 6) return;
      els.docList.setPointerCapture(event.pointerId);
      startRailDrag(pointer);
      suppressRailClick = true;
    }
    event.preventDefault();
    moveRailDragImage(event);
    railDrag.scrollPoint = { clientX: event.clientX, clientY: event.clientY };
    updateRailDropPreview(railDrag.scrollPoint);
    if (!railScrollFrame) railScrollFrame = requestAnimationFrame(scrollRailDuringDrag);
  }

  function updateRailDropPreview(point) {
    const destination = railDropDestination(point);
    if (!destination) {
      if (railDrag.kind === "document") clearRailDropPreview();
      else railDrag.pointer = null;
      return;
    }
    showRailDropPreview(destination);
    railDrag.pointer = { x: point.clientX, y: point.clientY, scrollTop: els.docList.scrollTop };
  }

  function scrollRailDuringDrag(time) {
    railScrollFrame = 0;
    const point = railDrag?.scrollPoint;
    if (!point) return;
    const { left, right, top, bottom, height } = els.docList.getBoundingClientRect();
    if (point.clientX < left || point.clientX >= right || point.clientY < top || point.clientY >= bottom) {
      railDrag.scrollTime = null;
      return;
    }
    const edge = Math.min(48, height / 3);
    if (edge <= 0) return;
    const pressure = Math.max(0, (point.clientY - (bottom - edge)) / edge) -
      Math.max(0, (top + edge - point.clientY) / edge);
    const elapsed = Math.min(32, time - (railDrag.scrollTime ?? time - 16));
    const previous = els.docList.scrollTop;
    if (pressure) els.docList.scrollTop += Math.sign(pressure) * Math.max(1, Math.abs(pressure) * elapsed * 0.8);
    if (els.docList.scrollTop === previous) {
      railDrag.scrollTime = null;
      return;
    }
    railDrag.scrollTime = time;
    updateRailDropPreview(point);
    railScrollFrame = requestAnimationFrame(scrollRailDuringDrag);
  }

  function handleRailPointerUp(event) {
    if (railPointer?.id !== event.pointerId) return;
    if (!railDrag) {
      railPointer = null;
      return;
    }
    moveRailDragImage(event);
    settleRailDrag(railDropDestination(event));
  }

  function cancelRailPointer(event) {
    if (!railPointer || (event && event.pointerId !== railPointer.id)) return;
    if (railDrag) settleRailDrag(null);
    else railPointer = null;
  }

  function endRailDrag() {
    cancelAnimationFrame(railScrollFrame);
    railScrollFrame = 0;
    const pointer = railPointer;
    railPointer = null;
    if (pointer && els.docList.hasPointerCapture(pointer.id)) {
      els.docList.releasePointerCapture(pointer.id);
    }
    railGhostReturn?.();
    clearRailDropPreview();
    if (!railDrag) return;
    railDrag.ghost?.remove();
    for (const item of railDrag.items) item.classList.remove("rail-ghost-target");
    railDrag = null;
    document.body.classList.remove("rail-tab-dragging");
  }

  function moveRailDocument(docId, targetId, after, { focusMenu = false } = {}) {
    if (readOnlyMode || saveBlocked) return;
    if (docId === targetId) return;
    const doc = state.documents.find((candidate) => candidate.id === docId);
    const documents = state.documents.filter((candidate) => candidate.id !== docId);
    const target = documents.findIndex((candidate) => candidate.id === targetId);
    if (!doc || target < 0) return;
    const index = target + Number(after);
    if (index === state.documents.indexOf(doc)) return;
    documents.splice(index, 0, doc);
    state.documents = documents;
    revision += 1;
    renderRail();
    runInBackground(saveNow(), "editor.save");
    if (focusMenu) {
      els.docList.querySelector(`[data-menu-doc-id="${CSS.escape(docId)}"]`)?.focus();
    }
  }

  // tabIds の並び順で、targetDoc の beforeTabId の直前へ移す。
  function moveRailTabs(tabIds, targetDocId, beforeTabId = null) {
    const targetDoc = state.documents.find((doc) => doc.id === targetDocId);
    if (!targetDoc) return false;

    const movedIds = new Set(tabIds);
    const movedTabs = [];
    for (const tabId of tabIds) {
      const found = findTabById(tabId);
      if (!found || movedTabs.includes(found.tab)) continue;
      movedTabs.push(found.tab);
    }
    if (movedTabs.length === 0) return false;

    const remaining = targetDoc.tabs.filter((tab) => !movedIds.has(tab.id));
    let insertAt = remaining.length;
    if (beforeTabId) {
      const position = remaining.findIndex((tab) => tab.id === beforeTabId);
      if (position >= 0) insertAt = position;
    }
    const nextTargetTabs = [
      ...remaining.slice(0, insertAt),
      ...movedTabs,
      ...remaining.slice(insertAt),
    ];

    captureActiveContent();
    let changed = false;
    for (const doc of state.documents) {
      const next = doc.id === targetDoc.id
        ? nextTargetTabs
        : doc.tabs.filter((tab) => !movedIds.has(tab.id));
      if (
        next.length === doc.tabs.length &&
        next.every((tab, index) => tab.id === doc.tabs[index].id)
      ) {
        continue;
      }
      changed = true;
      doc.tabs = next;
      doc.updatedAt = now();
      if (!next.some((tab) => tab.id === doc.activeTabId)) {
        doc.activeTabId = next[0]?.id ?? null;
      }
    }
    if (!changed) return false;

    // すべてのタブが別のドキュメントへ移っても、ドキュメント行は残す。
    // 空のドキュメントは保存できないので、空のタブを 1 つだけ作る
    for (const doc of state.documents) {
      if (doc.tabs.length > 0) continue;
      const tab = createTab(nextTabNumber(doc));
      doc.tabs.push(tab);
      doc.activeTabId = tab.id;
      doc.updatedAt = now();
    }

    revision += 1;
    clearRailTabSelection();
    renderRail();
    renderWorkspace();
    applyView();
    scheduleSave();

    requestAnimationFrame(() => {
      const row = els.docList.querySelector(
        `.doc-tab-row[data-tab-id="${CSS.escape(movedTabs[0].id)}"]`
      );
      const focus = row ?? els.docList.querySelector(
        `[data-doc-id="${CSS.escape(targetDoc.id)}"]`
      );
      focus?.focus({ preventScroll: true, focusVisible: false });
    });
    return true;
  }

  function updateDocRow(doc, row = els.docList.querySelector(`[data-doc-id="${CSS.escape(doc.id)}"]`)) {
    if (!row) return;

    row.querySelector(".doc-name").textContent = doc.title;
    row.querySelector(".doc-count").textContent = doc.tabs.length;
    row.setAttribute("aria-label", `${doc.title}、${doc.tabs.length} タブ`);
    row.title = `${doc.title}\n${relativeTime(doc.updatedAt)}`;
    row.previousElementSibling.setAttribute("aria-label", `${doc.title}のタブ`);
    row.nextElementSibling.setAttribute("aria-label", `${doc.title}の操作`);
  }

  function refreshRailAfterRename(doc) {
    if (railSearchText(els.docSearch.value)) renderRail();
    else updateDocRow(doc);
  }

  /* ---------- Tabs ---------- */

  function setTabSearchOpen(open, { restoreFocus = true } = {}) {
    els.toggleTabSearch.setAttribute("aria-expanded", String(open));
    els.toggleTabSearch.setAttribute(
      "aria-label", open ? "タブ検索を閉じる" : "タブを横断して検索"
    );
    els.toggleTabSearch.title = els.toggleTabSearch.getAttribute("aria-label");
    els.tabSearch.inert = !open;
    els.docTitle.inert = open;
    tabSearchMatches = [];
    tabSearchIndex = -1;
    tabSearchSnapshot = null;
    tabSearchPage = 0;
    tabSearchResultTabId = null;
    tabSearchPanelOpen = open;
    tabSearchRenderedTabs = null;
    tabSearchRenderedPage = null;
    if (open) {
      refreshTabSearch();
      els.tabSearchInput.focus();
      els.tabSearchInput.select();
    } else if (restoreFocus) {
      els.toggleTabSearch.focus();
    }
    if (!open) tabSearchDecorations?.clear();
  }

  function refreshTabSearch({ reset = false } = {}) {
    if (els.tabSearch.inert) return;
    const activeTabId = getActiveTab()?.id;
    const previous = tabSearchMatches[tabSearchIndex];
    if (reset || (!tabSearchPanelOpen && previous?.tabId !== activeTabId)) tabSearchIndex = -1;

    const query = els.tabSearchInput.value;
    const tabs = getActiveDoc()?.tabs ?? [];
    if (
      tabSearchSnapshot && tabSearchSnapshot.query === query &&
      tabSearchSnapshot.tabs.length === tabs.length &&
      tabs.every((tab, i) =>
        tab.id === tabSearchSnapshot.tabs[i].id &&
        tab.title === tabSearchSnapshot.tabs[i].title &&
        tab.content === tabSearchSnapshot.tabs[i].content
      )
    ) {
      renderTabSearchCount();
      return;
    }
    tabSearchSnapshot = {
      query,
      tabs: tabs.map(({ id, title, content }) => ({ id, title, content })),
      groups: [],
    };
    if (reset) tabSearchPage = 0;

    const matches = [];
    if (query) {
      const pattern = new RegExp(escapeRegExp(query), "giu");
      for (const tab of tabSearchSnapshot.tabs) {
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
          tabSearchSnapshot.groups.push({ tab, start, end: matches.length });
        }
      }
    }
    tabSearchMatches = matches;
    if (tabSearchIndex >= 0) tabSearchIndex = matches.findIndex(
      ({ tabId, line, column }) =>
        tabId === previous.tabId && line === previous.line && column === previous.column
    );
    renderTabSearchCount();
  }

  function renderTabSearchCount() {
    const total = tabSearchMatches.length;
    const label = tabSearchIndex >= 0
      ? `${tabSearchIndex + 1}/${total}`
      : els.tabSearchInput.value ? `${total}件` : "";
    if (els.tabSearchCount.textContent !== label) els.tabSearchCount.textContent = label;
    els.tabSearchPrev.disabled = !total || !editor;
    els.tabSearchNext.disabled = !total || !editor;
    renderTabSearchPanel();
    renderTabSearchHighlights();
  }

  function renderTabSearchPanel() {
    const hasQuery = Boolean(els.tabSearchInput.value);
    els.toggleTabSearchResults.hidden = !hasQuery;
    els.tabSearchPanel.hidden = !hasQuery || !tabSearchPanelOpen;
    els.toggleTabSearchResults.setAttribute("aria-expanded", String(!els.tabSearchPanel.hidden));
    els.toggleTabSearchResults.setAttribute(
      "aria-label", els.tabSearchPanel.hidden ? "検索結果を表示" : "検索結果を閉じる"
    );
    if (els.tabSearchPanel.hidden) return;

    const groups = tabSearchSnapshot.groups;
    let tabIndex = groups.findIndex(({ tab }) => tab.id === tabSearchResultTabId);
    if (tabIndex === -1) {
      tabIndex = Math.max(0, groups.findIndex(({ tab }) => tab.id === getActiveTab()?.id));
      tabSearchResultTabId = groups[tabIndex]?.tab.id ?? null;
      tabSearchPage = 0;
    }

    els.tabSearchEmpty.hidden = groups.length > 0;
    els.tabSearchResultTabs.hidden = !groups.length;
    els.tabSearchResultPane.hidden = !groups.length;
    if (!groups.length) return;

    renderTabSearchResultTabs(groups, tabIndex);
    const group = groups[tabIndex];
    const pageCount = Math.ceil((group.end - group.start) / TAB_SEARCH_PAGE_SIZE);
    tabSearchPage = Math.min(tabSearchPage, Math.max(0, pageCount - 1));
    els.tabSearchPages.hidden = pageCount < 2;
    els.tabSearchPageNumber.textContent = `${tabSearchPage + 1}/${pageCount}`;
    els.tabSearchPagePrev.setAttribute("aria-disabled", String(tabSearchPage === 0));
    els.tabSearchPageNext.setAttribute("aria-disabled", String(tabSearchPage >= pageCount - 1));

    if (
      tabSearchRenderedPage?.snapshot !== tabSearchSnapshot ||
      tabSearchRenderedPage?.tabIndex !== tabIndex ||
      tabSearchRenderedPage?.page !== tabSearchPage
    ) {
      const fragment = document.createDocumentFragment();
      const start = group.start + tabSearchPage * TAB_SEARCH_PAGE_SIZE;
      const end = Math.min(start + TAB_SEARCH_PAGE_SIZE, group.end);
      for (let index = start; index < end; index++) {
        fragment.append(buildTabSearchResult(tabSearchMatches[index], index));
      }
      els.tabSearchResults.replaceChildren(fragment);
      els.tabSearchResults.scrollTop = 0;
      tabSearchRenderedPage = { snapshot: tabSearchSnapshot, tabIndex, page: tabSearchPage };
    }

    for (const button of els.tabSearchResults.querySelectorAll("button")) {
      button.disabled = !editor;
      if (Number(button.dataset.resultIndex) === tabSearchIndex) button.setAttribute("aria-current", "true");
      else button.removeAttribute("aria-current");
    }
  }

  function renderTabSearchResultTabs(groups, tabIndex) {
    if (tabSearchRenderedTabs !== tabSearchSnapshot) {
      const fragment = document.createDocumentFragment();
      groups.forEach(({ tab, start, end }, index) => {
        const button = document.createElement("button");
        button.type = "button";
        button.className = "tab-search-result-tab";
        button.id = `tab-search-result-tab-${index}`;
        button.dataset.resultTabIndex = String(index);
        button.setAttribute("role", "tab");
        button.setAttribute("aria-controls", els.tabSearchResultPane.id);
        button.setAttribute("aria-label", `${tab.title}、${end - start}件`);
        const title = document.createElement("span");
        title.className = "tab-search-result-tab-title";
        title.textContent = tab.title;
        const badge = document.createElement("span");
        badge.className = "tab-search-result-badge";
        badge.textContent = String(end - start);
        button.append(title, badge);
        fragment.append(button);
      });
      els.tabSearchResultTabs.replaceChildren(fragment);
      tabSearchRenderedTabs = tabSearchSnapshot;
    }
    const buttons = els.tabSearchResultTabs.children;
    for (let index = 0; index < buttons.length; index++) {
      const selected = index === tabIndex;
      buttons[index].tabIndex = selected ? 0 : -1;
      buttons[index].setAttribute("aria-selected", String(selected));
    }
    const current = buttons[tabIndex];
    els.tabSearchResultPane.setAttribute("aria-labelledby", current.id);
  }

  function selectTabSearchResultTab(index, { focus = false } = {}) {
    const group = tabSearchSnapshot.groups[index];
    if (!group) return;
    if (tabSearchResultTabId !== group.tab.id) {
      previewTabSearchMatch(group.start);
    }
    const button = els.tabSearchResultTabs.children[index];
    if (focus) button.focus();
    button.scrollIntoView({ block: "nearest", inline: "nearest" });
  }

  function stepTabSearchResultTab(direction) {
    const groups = tabSearchSnapshot?.groups ?? [];
    const current = groups.findIndex(({ tab }) => tab.id === tabSearchResultTabId);
    const index = current + direction;
    if (current < 0 || index < 0 || index >= groups.length) return false;
    tabSearchPanelOpen = true;
    selectTabSearchResultTab(index);
    return true;
  }

  function buildTabSearchResult(match, index) {
    const row = document.createElement("li");
    const button = document.createElement("button");
    button.type = "button";
    button.className = "tab-search-result";
    button.dataset.resultIndex = String(index);

    const preview = document.createElement("span");
    preview.className = "tab-search-preview";
    const { lines } = match.tab;
    for (let i = Math.max(0, match.line - 2); i < Math.min(lines.length, match.line + 1); i++) {
      const line = document.createElement("span");
      line.className = "tab-search-preview-line";
      const number = document.createElement("span");
      number.className = "tab-search-line-number";
      number.textContent = String(i + 1);
      const content = document.createElement("span");
      content.className = "tab-search-line-content";
      const text = lines[i];
      if (i === match.line - 1) {
        line.dataset.match = "true";
        const start = match.column - 1;
        const excerptStart = Math.max(0, start - 16);
        const matchEnd = start + match.length;
        const excerptEnd = Math.min(text.length, start + 88);
        const highlight = document.createElement("mark");
        highlight.className = "tab-search-mark";
        highlight.textContent = text.slice(start, Math.min(matchEnd, excerptEnd));
        content.append(
          excerptStart ? "…" : "",
          text.slice(excerptStart, start),
          highlight,
          text.slice(Math.min(matchEnd, excerptEnd), excerptEnd),
          excerptEnd < text.length ? "…" : ""
        );
      } else {
        content.textContent = text.length > 104 ? `${text.slice(0, 104)}…` : text;
      }
      line.append(number, content);
      preview.append(line);
    }
    button.append(preview);
    row.append(button);
    return row;
  }

  function tabSearchRange({ line, column, length }) {
    return new monaco.Range(line, column, line, column + length);
  }

  function renderTabSearchHighlights() {
    if (!tabSearchDecorations) return;
    const tabId = getActiveTab()?.id;
    const model = editor.getModel();
    if (els.tabSearch.inert || !model || models.get(tabId) !== model) {
      tabSearchDecorations.clear();
      return;
    }
    const selected = tabSearchMatches[tabSearchIndex];
    const decorations = [];
    for (const match of tabSearchMatches) {
      if (match.tabId !== tabId || match === selected) continue;
      decorations.push({
        range: tabSearchRange(match),
        options: { inlineClassName: "tab-search-match" },
      });
      if (decorations.length >= TAB_SEARCH_DECORATION_LIMIT) break;
    }
    if (selected?.tabId === tabId) {
      decorations.push({
        range: tabSearchRange(selected),
        options: { inlineClassName: "tab-search-match-current" },
      });
    }
    tabSearchDecorations.set(decorations);
  }

  function moveTabSearch(direction) {
    if (!editor) return;
    refreshTabSearch();
    const total = tabSearchMatches.length;
    if (!total) return;
    const index = tabSearchIndex < 0
      ? (direction > 0 ? 0 : total - 1)
      : (tabSearchIndex + direction + total) % total;
    selectTabSearchMatch(index);
  }

  function focusCurrentTabSearchResult() {
    els.tabSearchResults.querySelector('[aria-current="true"]')?.focus({ preventScroll: true });
  }

  function previewTabSearchMatch(index) {
    const match = tabSearchMatches[index];
    if (!match) return;
    tabSearchIndex = index;
    tabSearchResultTabId = match.tabId;
    const group = tabSearchSnapshot.groups.find(({ tab }) => tab.id === match.tabId);
    tabSearchPage = Math.floor((index - group.start) / TAB_SEARCH_PAGE_SIZE);
    tabSearchPanelOpen = true;
    renderTabSearchCount();
    els.tabSearchResults.querySelector('[aria-current="true"]')
      ?.scrollIntoView({ block: "nearest" });
  }

  function moveTabSearchPreview(direction, result) {
    const group = tabSearchSnapshot?.groups.find(({ tab }) => tab.id === tabSearchResultTabId);
    if (!group) return;
    const first = group.start + tabSearchPage * TAB_SEARCH_PAGE_SIZE;
    const last = Math.min(first + TAB_SEARCH_PAGE_SIZE, group.end) - 1;
    if (!result) {
      const index = tabSearchIndex >= first && tabSearchIndex <= last
        ? tabSearchIndex
        : direction > 0 ? first : last;
      previewTabSearchMatch(index);
    } else {
      const index = Number(result.dataset.resultIndex) + direction;
      if (index > last) return;
      if (index < first) {
        els.tabSearchResultTabs.querySelector('[aria-selected="true"]')?.focus();
        return;
      }
      previewTabSearchMatch(index);
    }
    focusCurrentTabSearchResult();
  }

  function selectTabSearchMatch(index) {
    const match = tabSearchMatches[index];
    if (!editor || !match) return;
    const { tabId } = match;
    if (getActiveTab()?.id !== tabId) setActiveTab(tabId, { focus: false });
    const range = tabSearchRange(match);
    editor.setSelection(range);
    tabSearchIndex = index;
    tabSearchResultTabId = tabId;
    const group = tabSearchSnapshot.groups.find(({ tab }) => tab.id === tabId);
    tabSearchPage = Math.floor((index - group.start) / TAB_SEARCH_PAGE_SIZE);
    if (els.tabSearchPanel.contains(document.activeElement)) {
      els.tabSearchInput.focus();
    }
    tabSearchPanelOpen = false;
    renderTabSearchCount();
    editor.revealRangeInCenter(range);
  }

  function setTabSearchPanelOpen(open) {
    tabSearchPanelOpen = open;
    renderTabSearchPanel();
    if (open) {
      els.tabSearchResultTabs.querySelector('[aria-selected="true"]')
        ?.scrollIntoView({ block: "nearest", inline: "nearest" });
      els.tabSearchResults.querySelector('[aria-current="true"]')?.scrollIntoView({ block: "nearest" });
    }
  }

  function renderTabs() {
    const rendered = NT.ui.boundary("editor.tabs", els.tabs, renderTabsContent, {
      onRetry: renderTabs,
    });
    refreshTabSearch();
    return rendered;
  }

  function renderTabsContent() {
    const doc = getActiveDoc();
    els.tabs.replaceChildren();

    if (!doc) {
      els.editorPanel.removeAttribute("aria-labelledby");
      return;
    }

    const fragment = document.createDocumentFragment();

    for (const tab of doc.tabs) {
      const active = tab.id === doc.activeTabId;
      const item = document.createElement("div");
      item.className = "tab-item";
      item.setAttribute("role", "presentation");
      item.dataset.active = String(active);
      item.dataset.tabId = tab.id;

      const tabButton = document.createElement("button");
      tabButton.type = "button";
      tabButton.className = "tab";
      tabButton.id = `tab-${tab.id}`;
      tabButton.dataset.tabId = tab.id;
      tabButton.setAttribute("role", "tab");
      tabButton.setAttribute("aria-selected", String(active));
      tabButton.setAttribute("aria-controls", "editor-panel");
      tabButton.tabIndex = active ? 0 : -1;
      tabButton.title = `${tab.title}（ダブルクリックで名前を変更）`;

      const label = document.createElement("span");
      label.className = "tab-label";
      label.textContent = tab.title;
      tabButton.append(label);

      tabButton.addEventListener("click", (event) => {
        if (suppressTabClick) {
          event.preventDefault();
          event.stopPropagation();
          return;
        }
        setActiveTab(tab.id);
      });
      tabButton.addEventListener("dblclick", (event) => {
        event.preventDefault();
        openRenameDialog("tab", tab.id);
      });
      tabButton.addEventListener("keydown", (event) => {
        if (event.key === "F2") {
          event.preventDefault();
          openRenameDialog("tab", tab.id);
        } else if (event.key === "ContextMenu" || (event.shiftKey && event.key === "F10")) {
          event.preventDefault();
          openTabMenu(tab.id, tabButton);
        }
      });
      tabButton.addEventListener("contextmenu", (event) => {
        event.preventDefault();
        openTabMenu(tab.id, tabButton);
      });

      // ⋮ はタブの中に置き、タブと一緒にスクロールさせる。tablist の中に置ける
      // のは tab だけなので、ポインタ用の飾りとして読み上げ・Tab 移動からは外す。
      // キーボードでは Shift+F10 / メニューキーで同じメニューが開く
      const more = document.createElement("span");
      more.className = "tab-more";
      more.setAttribute("aria-hidden", "true");
      more.title = "タブの操作";
      more.innerHTML = '<svg class="icon"><use href="#i-more"/></svg>';
      more.addEventListener("click", (event) => {
        event.stopPropagation();
        openTabMenu(tab.id, more);
      });

      item.append(tabButton, more);
      fragment.append(item);
    }

    els.tabs.append(fragment);
    const railTabs = document.getElementById(`rail-tabs-${doc.id}`);
    if (railTabs && !railTabs.parentElement.inert) renderRailTabs(doc, railTabs);

    const activeTab = getActiveTab(doc);
    if (activeTab) {
      els.editorPanel.setAttribute(
        "aria-labelledby",
        `tab-${activeTab.id}`
      );
    }

    if (activeTab) requestAnimationFrame(revealActiveTab);
  }

  function revealActiveTab() {
    els.tabs.querySelector('[aria-selected="true"]')
      ?.scrollIntoView({ block: "nearest", inline: "nearest" });
  }

  function handleTabWheel(event) {
    const mode = event.deltaMode;
    if (event.deltaX || !event.deltaY || event.ctrlKey || event.metaKey ||
        els.tabs.scrollWidth <= els.tabs.clientWidth) return;
    const unit = mode === WheelEvent.DOM_DELTA_PAGE
      ? els.tabs.clientWidth
      : mode === WheelEvent.DOM_DELTA_LINE ? 16 : 1;
    const left = els.tabs.scrollLeft;
    els.tabs.scrollLeft += event.deltaY * unit;
    if (els.tabs.scrollLeft !== left) event.preventDefault();
  }

  function setActiveTab(tabId, { focus = "editor", atEnd = false } = {}) {
    const doc = getActiveDoc();
    if (!doc) return;

    const tab = doc.tabs.find((candidate) => candidate.id === tabId);
    if (!tab) return;

    if (doc.activeTabId !== tab.id) {
      saveCurrentViewState();
      doc.activeTabId = tab.id;
      revision += 1;
      scheduleSave();
    }

    renderTabs();
    syncEditorToActiveTab({ focus: focus === "editor", atEnd });
    updateDocRow(doc);

    if (focus === "tab") {
      document.getElementById(`tab-${tabId}`)?.focus();
    }
  }

  function syncEditorToActiveTab({ focus = false, atEnd = false } = {}) {
    if (!editor || !monaco) return;

    const doc = getActiveDoc();
    const tab = getActiveTab(doc);

    if (!tab) {
      editor.setModel(null);
      currentModelTabId = null;
      clearImageZones();
      els.documentStats.textContent = "";
      setValidationStatus("idle", "");
      return;
    }

    const model = getOrCreateModel(tab);

    if (editor.getModel() !== model) {
      if (currentModelTabId && editor.getModel()) {
        viewStates.set(currentModelTabId, editor.saveViewState());
      }

      editor.setModel(model);
      applyYamlLanguageConfiguration();
      clearImageZones();
      scheduleImageZones(0);

      const savedView = viewStates.get(tab.id);
      if (savedView) {
        editor.restoreViewState(savedView);
      } else if (atEnd) {
        const lineNumber = model.getLineCount();
        editor.setPosition({
          lineNumber,
          column: model.getLineMaxColumn(lineNumber),
        });
      } else {
        editor.setPosition({ lineNumber: 1, column: 1 });
      }

      currentModelTabId = tab.id;
      validateNow(model);
    }

    if (focus) editor.focus();
  }

  function saveCurrentViewState() {
    if (!editor || !currentModelTabId || !editor.getModel()) return;
    viewStates.set(currentModelTabId, editor.saveViewState());
  }

  function getOrCreateModel(tab) {
    if (!monaco) return null;

    let model = models.get(tab.id);
    if (model && !model.isDisposed()) return model;

    model = monaco.editor.createModel(
      tab.content,
      YAML_LANGUAGE_ID,
      monaco.Uri.parse(`inmemory://yaml-notes/${tab.id}.yaml`)
    );
    // モデル生成のタイミングで言語設定が初期化されるため、直後にもう一度入れる
    applyYamlLanguageConfiguration();
    models.set(tab.id, model);
    model.onDidChangeContent(() => handleModelContentChanged(tab.id, model));
    return model;
  }

  function handleModelContentChanged(tabId, model) {
    if (applyingRemote) return;

    const found = findTabById(tabId);
    if (!found) return;

    const { doc, tab } = found;
    const timestamp = now();
    tab.content = model.getValue();
    tab.updatedAt = timestamp;
    doc.updatedAt = timestamp;
    revision += 1;

    if (editor?.getModel() === model) {
      scheduleValidation(model);
      scheduleImageZones();
    }
    if (doc.id === state.activeDocumentId) refreshTabSearch();

    scheduleSave();
  }

  function disposeTabModel(tabId) {
    const model = models.get(tabId);
    if (!model) return;

    if (editor?.getModel() === model) {
      editor.setModel(null);
      currentModelTabId = null;
      clearImageZones();
    }

    model.dispose();
    models.delete(tabId);
    viewStates.delete(tabId);
  }

  function requestAddTab() {
    const doc = getActiveDoc();
    if (!doc || readOnlyMode || saveBlocked) return;
    openRenameDialog("new-tab", doc.id);
  }

  function addTab(docId, title) {
    const doc = getActiveDoc();
    if (doc?.id !== docId || readOnlyMode || saveBlocked) return;
    saveCurrentViewState();

    const tab = createTab(nextTabNumber(doc));
    tab.title = title;
    doc.tabs.push(tab);
    doc.activeTabId = tab.id;
    doc.updatedAt = now();
    revision += 1;

    renderRail();
    renderTabs();
    syncEditorToActiveTab({ focus: true, atEnd: true });
    updateDocRow(doc);
    runInBackground(saveNow(), "editor.save");
  }

  function renameTab(tabId, title) {
    const found = findTabById(tabId);
    if (!found) return;

    const timestamp = now();
    found.tab.title = title;
    found.tab.updatedAt = timestamp;
    found.doc.updatedAt = timestamp;
    revision += 1;

    renderTabs();
    renderRail();
    scheduleSave();

    requestAnimationFrame(() => {
      document.getElementById(`tab-${tabId}`)?.focus();
    });
  }

  function moveTab(tabId, delta) {
    const found = findTabById(tabId);
    if (!found) return;

    const { doc } = found;
    const index = doc.tabs.findIndex((tab) => tab.id === tabId);
    if (index < 0) return;

    const target = index + delta;
    if (target < 0 || target >= doc.tabs.length) return;

    const [tab] = doc.tabs.splice(index, 1);
    doc.tabs.splice(target, 0, tab);
    doc.updatedAt = now();
    revision += 1;

    renderTabs();
    renderRail();
    scheduleSave();
    requestAnimationFrame(() => {
      document.getElementById(`tab-${tabId}`)?.focus();
    });
  }

  function renameDocument(docId, title) {
    const doc = state.documents.find((candidate) => candidate.id === docId);
    if (!doc) return;

    const timestamp = now();
    doc.title = title;
    doc.updatedAt = timestamp;
    revision += 1;

    if (
      state.activeDocumentId === docId &&
      document.activeElement !== els.docTitle
    ) {
      els.docTitle.value = doc.title;
    }

    refreshRailAfterRename(doc);
    scheduleSave();

    requestAnimationFrame(() => {
      const menuButton = els.docList.querySelector(
        `[data-menu-doc-id="${docId}"]`
      );
      (menuButton ?? els.docSearch).focus();
    });
  }

  function deleteTab(tabId) {
    const found = findTabById(tabId);
    if (!found) return;

    const { doc, tab } = found;
    if (doc.tabs.length <= 1) {
      showSnackbar("最後のタブは削除できません。");
      return;
    }

    clearTimeout(deleteUndoTimer);
    deleteUndoTimer = null;
    if (lastDeletedTab) disposeTabModel(lastDeletedTab.tab.id);

    const index = doc.tabs.findIndex((candidate) => candidate.id === tabId);
    if (index < 0) return;

    if (editor?.getModel() === models.get(tabId)) {
      saveCurrentViewState();
      editor.setModel(null);
      currentModelTabId = null;
      clearImageZones();
    }

    doc.tabs.splice(index, 1);
    viewStates.delete(tabId);
    lastDeletedTab = { docId: doc.id, tab, index };

    if (doc.activeTabId === tabId) {
      const next = doc.tabs[Math.max(0, index - 1)] ?? doc.tabs[0];
      doc.activeTabId = next.id;
    }

    doc.updatedAt = now();
    revision += 1;

    renderRail();
    renderTabs();
    syncEditorToActiveTab({ focus: true });
    updateDocRow(doc);
    scheduleSave();

    showSnackbar(`「${tab.title}」を削除しました。`, "元に戻す", () => {
      undoDeleteTab();
    });

    deleteUndoTimer = setTimeout(() => {
      if (lastDeletedTab?.tab.id === tab.id) {
        disposeTabModel(tab.id);
        lastDeletedTab = null;
      }
    }, 8000);
  }

  function undoDeleteTab() {
    const pending = lastDeletedTab;
    if (!pending) return;

    clearTimeout(deleteUndoTimer);
    deleteUndoTimer = null;

    const doc = state.documents.find((candidate) => candidate.id === pending.docId);
    if (!doc) {
      lastDeletedTab = null;
      return;
    }

    if (doc.tabs.some((tab) => tab.id === pending.tab.id)) {
      lastDeletedTab = null;
      return;
    }

    const index = Math.min(pending.index, doc.tabs.length);
    doc.tabs.splice(index, 0, pending.tab);
    doc.activeTabId = pending.tab.id;
    doc.updatedAt = now();
    revision += 1;
    lastDeletedTab = null;

    renderRail();
    renderWorkspace();
    applyView();
    scheduleSave();
    showSnackbar("タブを元に戻しました。");

    requestAnimationFrame(() => {
      document.getElementById(`tab-${pending.tab.id}`)?.focus();
    });
  }

  function handleTabListKeydown(event) {
    if (!["ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key)) {
      return;
    }

    const target = event.target;
    if (!(target instanceof Element) || !target.closest('[role="tab"]')) {
      return;
    }

    const doc = getActiveDoc();
    if (!doc) return;

    event.preventDefault();

    const currentIndex = Math.max(
      0,
      doc.tabs.findIndex((tab) => tab.id === doc.activeTabId)
    );
    let nextIndex = currentIndex;

    if (event.key === "ArrowLeft") {
      nextIndex = (currentIndex - 1 + doc.tabs.length) % doc.tabs.length;
    } else if (event.key === "ArrowRight") {
      nextIndex = (currentIndex + 1) % doc.tabs.length;
    } else if (event.key === "Home") {
      nextIndex = 0;
    } else if (event.key === "End") {
      nextIndex = doc.tabs.length - 1;
    }

    setActiveTab(doc.tabs[nextIndex].id, { focus: "tab" });
  }

  function handleTabPointerDown(event) {
    if (event.button !== 0 || event.pointerType === "touch") return;

    const target = event.target;
    if (!(target instanceof Element)) return;

    const tabButton = target.closest(".tab");
    if (!tabButton) return;

    const doc = getActiveDoc();
    if (!doc || doc.tabs.length < 2) return;

    const item = tabButton.closest(".tab-item");
    if (!item) return;

    tabDrag = {
      tabId: item.dataset.tabId,
      item,
      tabButton,
      pointerId: event.pointerId,
      startX: event.clientX,
      startY: event.clientY,
      dragging: false,
    };

    try {
      tabButton.setPointerCapture(event.pointerId);
    } catch (error) {
      // ポインタキャプチャが使えなくてもドラッグ自体は継続できる
      NT.reportError(error, { boundary: "editor.tabs", level: "debug" });
    }
  }

  function handleTabPointerMove(event) {
    if (!tabDrag || event.pointerId !== tabDrag.pointerId) return;

    if (!tabDrag.dragging) {
      const distance = Math.hypot(
        event.clientX - tabDrag.startX,
        event.clientY - tabDrag.startY
      );
      if (distance < 6) return;

      tabDrag.dragging = true;
      tabDrag.item.classList.add("dragging");
      document.body.classList.add("tab-dragging");
    }

    event.preventDefault();

    const items = [...els.tabs.querySelectorAll(".tab-item")].filter(
      (item) => item !== tabDrag.item
    );
    const x = event.clientX;
    const reference =
      items.find((item) => {
        const rect = item.getBoundingClientRect();
        return x < rect.left + rect.width / 2;
      }) ?? null;

    if (reference) {
      if (tabDrag.item.nextElementSibling !== reference) {
        els.tabs.insertBefore(tabDrag.item, reference);
      }
      return;
    }

    if (els.tabs.lastElementChild !== tabDrag.item) {
      els.tabs.append(tabDrag.item);
    }
  }

  function handleTabPointerUp(event) {
    if (!tabDrag || event.pointerId !== tabDrag.pointerId) return;

    const drag = tabDrag;
    tabDrag = null;

    try {
      drag.tabButton.releasePointerCapture(drag.pointerId);
    } catch (error) {
      // すでに解放されていても問題ない
      NT.reportError(error, { boundary: "editor.tabs", level: "debug" });
    }

    drag.item.classList.remove("dragging");
    document.body.classList.remove("tab-dragging");

    if (!drag.dragging) return;

    suppressTabClick = true;
    setTimeout(() => {
      suppressTabClick = false;
    }, 0);
    commitTabOrder(drag.tabId);
  }

  function handleTabPointerCancel(event) {
    if (!tabDrag || event.pointerId !== tabDrag.pointerId) return;

    const drag = tabDrag;
    tabDrag = null;
    drag.item.classList.remove("dragging");
    document.body.classList.remove("tab-dragging");

    try {
      drag.tabButton.releasePointerCapture(drag.pointerId);
    } catch (error) {
      // 解放済みなら問題ない
      NT.reportError(error, { boundary: "editor.tabs", level: "debug" });
    }

    if (drag.dragging) renderTabs();
  }

  function commitTabOrder(tabId) {
    const doc = getActiveDoc();
    if (!doc) return;

    const order = [...els.tabs.querySelectorAll(".tab-item")].map(
      (item) => item.dataset.tabId
    );

    if (order.length !== doc.tabs.length) {
      renderTabs();
      return;
    }

    const byId = new Map(doc.tabs.map((tab) => [tab.id, tab]));
    const reordered = order.map((id) => byId.get(id));
    if (reordered.some((tab) => !tab)) {
      renderTabs();
      return;
    }

    const changed = reordered.some(
      (tab, index) => tab.id !== doc.tabs[index].id
    );

    if (changed) {
      doc.tabs = reordered;
      doc.updatedAt = now();
      revision += 1;
      renderRail();
      scheduleSave();
    }

    renderTabs();
    requestAnimationFrame(() => {
      document.getElementById(`tab-${tabId}`)?.focus();
    });
  }

  /* ---------- Documents ---------- */

  function openDocument(docId, tabId = null) {
    const doc = state.documents.find((candidate) => candidate.id === docId);
    if (!doc) return;

    const tab = tabId ? doc.tabs.find((candidate) => candidate.id === tabId) : null;
    const tabChanged = tab && doc.activeTabId !== tab.id;
    if (state.activeDocumentId !== docId || tabChanged) {
      saveCurrentViewState();
      state.activeDocumentId = docId;
      if (tabChanged) {
        doc.activeTabId = tab.id;
      }
      ensureActiveTab(doc);
      revision += 1;
      scheduleSave();
    }

    closeDrawer({ restoreFocus: false });
    renderRail();
    renderWorkspace();
    applyView();

    requestAnimationFrame(() => {
      if (editor) editor.focus();
    });
  }

  function addDocument() {
    // 読み込みに失敗した状態で作ると、保存済みのデータを上書きしかねない
    if (loadError !== null) return;
    saveCurrentViewState();
    clearRailTabSelection();

    const doc = createDocument();
    state.documents.unshift(doc);
    state.activeDocumentId = doc.id;
    revision += 1;

    closeDrawer({ restoreFocus: false });
    renderRail();
    renderWorkspace();
    applyView();
    runInBackground(saveNow(), "editor.save");

    requestAnimationFrame(() => {
      if (editor) editor.focus();
    });
  }

  function requestDeleteDocument(docId = state.activeDocumentId) {
    const doc = state.documents.find((candidate) => candidate.id === docId);
    if (!doc) return;

    pendingDeleteDocId = doc.id;
    els.confirmText.textContent = `「${doc.title}」と ${doc.tabs.length} 個のタブを削除します。この操作は取り消せません。`;
    els.confirmDialog.showModal();
  }

  function deleteDocument(docId) {
    const index = state.documents.findIndex((doc) => doc.id === docId);
    if (index < 0) return;

    const wasActive = state.activeDocumentId === docId;
    const [doc] = state.documents.splice(index, 1);
    railExpansion.delete(doc.id);

    for (const tab of doc.tabs) disposeTabModel(tab.id);

    if (lastDeletedTab?.docId === docId) {
      clearTimeout(deleteUndoTimer);
      deleteUndoTimer = null;
      disposeTabModel(lastDeletedTab.tab.id);
      lastDeletedTab = null;
    }

    if (wasActive) {
      if (compactQuery.matches) {
        state.activeDocumentId = null;
      } else {
        const next = state.documents[0] ?? null;
        state.activeDocumentId = next?.id ?? null;
      }
    }

    revision += 1;

    renderRail();
    renderWorkspace();
    applyView();
    scheduleSave();
    showSnackbar(`「${doc.title}」を削除しました。`);

    requestAnimationFrame(() => {
      if (!wasActive) {
        const focusedDoc = state.activeDocumentId
          ? els.docList.querySelector(
              `[data-menu-doc-id="${state.activeDocumentId}"]`
            )
          : null;
        (
          focusedDoc ??
          els.docList.querySelector(".doc-row-menu") ??
          els.docList.querySelector(".doc-row") ??
          els.newDoc
        ).focus();
        return;
      }

      if (compactQuery.matches) {
        els.docSearch.focus();
        return;
      }

      if (editor && getActiveDoc()) editor.focus();
      else els.newDoc.focus();
    });
  }

  /* ---------- Workspace ---------- */

  // 失敗の表示は専用のスロットに出す。Monaco のホストや状態表示の
  // セクションは静的な DOM なので、外さない。再試行はこの部分の再描画
  function renderWorkspace() {
    return NT.ui.slotBoundary(
      "editor.workspace",
      els.workspaceFallback,
      renderWorkspaceContent,
      { onRetry: renderWorkspace }
    );
  }

  function renderWorkspaceContent() {
    // 読み込みに失敗したときは、空のノートに見せずに状況を伝える
    const blocked = loadError !== null;
    els.loadError.hidden = !blocked;
    if (blocked) {
      setTabSearchOpen(false, { restoreFocus: false });
      els.docLayout.hidden = true;
      els.noDoc.hidden = true;
      return;
    }

    const doc = getActiveDoc();
    const hasDocuments = state.documents.length > 0;
    els.docLayout.hidden = !doc;
    els.noDoc.hidden = Boolean(doc);
    els.noDocTitle.textContent = hasDocuments
      ? "ドキュメントを選択してください"
      : "ノートをはじめましょう";
    els.noDocText.textContent = hasDocuments
      ? "左の一覧からドキュメントを選ぶか、新規で作成します。"
      : "YAML 形式でメモやタスクを整理できます。ドキュメントごとに複数のタブを作れます。";
    els.emptyNewDocLabel.textContent = hasDocuments
      ? "新しいドキュメント"
      : "最初のドキュメントを作成";

    if (!doc) {
      setTabSearchOpen(false, { restoreFocus: false });
      if (editor?.getModel()) {
        saveCurrentViewState();
        editor.setModel(null);
        currentModelTabId = null;
      }
      clearImageZones();
      els.docTitle.value = "";
      els.tabs.replaceChildren();
      els.editorPanel.removeAttribute("aria-labelledby");
      return;
    }

    ensureActiveTab(doc);

    if (document.activeElement !== els.docTitle) {
      els.docTitle.value = doc.title;
    }

    renderTabs();
    syncEditorToActiveTab({ focus: false });
  }

  function isDrawerOpen() {
    return els.app.dataset.drawer === "open";
  }

  function updateRailToggle() {
    if (compactQuery.matches) {
      const open = isDrawerOpen();
      els.toggleRail.setAttribute("aria-expanded", String(open));
      const label = open
        ? "ドキュメント一覧を閉じる"
        : "ドキュメント一覧を開く";
      els.toggleRail.setAttribute("aria-label", label);
      els.toggleRail.title = label;
      return;
    }

    const open = els.app.dataset.rail !== "closed";
    els.toggleRail.setAttribute("aria-expanded", String(open));
    const label = open
      ? "ドキュメント一覧を折りたたむ"
      : "ドキュメント一覧を開く";
    els.toggleRail.setAttribute("aria-label", label);
    els.toggleRail.title = label;
  }

  function applyRailLayout() {
    const doc = getActiveDoc();
    const collapsed =
      !compactQuery.matches && railCollapsed && Boolean(doc);
    els.app.dataset.rail = collapsed ? "closed" : "open";
    updateRailToggle();
  }

  function setRailCollapsed(collapsed, { persist = true } = {}) {
    const hadFocus = els.docRail.contains(document.activeElement);
    railCollapsed = collapsed;

    if (persist) {
      try {
        globalThis.localStorage?.setItem(
          RAIL_PREF_KEY,
          collapsed ? "1" : "0"
        );
      } catch (error) {
        // 設定を保存できなくても表示は切り替える
        NT.reportError(error, { boundary: "editor.prefs", level: "warn" });
      }
    }

    applyRailLayout();

    if (collapsed && hadFocus) {
      requestAnimationFrame(() => els.toggleRail.focus());
    }
  }

  function openDrawer() {
    if (!compactQuery.matches || !getActiveDoc() || isDrawerOpen()) return;

    els.app.dataset.drawer = "open";
    els.workspace.inert = true;
    updateRailToggle();

    requestAnimationFrame(() => {
      const activeRow = els.docList.querySelector(
        '.doc-row[aria-current="true"]'
      );
      if (activeRow) {
        activeRow.focus();
      } else {
        els.docSearch.focus();
      }
    });
  }

  function closeDrawer({ restoreFocus = true } = {}) {
    if (!isDrawerOpen()) return;

    els.app.dataset.drawer = "closed";
    els.workspace.inert = false;
    updateRailToggle();

    if (restoreFocus && compactQuery.matches && getActiveDoc()) {
      els.toggleRail.focus();
    }
  }

  function toggleDrawer() {
    if (isDrawerOpen()) closeDrawer();
    else openDrawer();
  }

  function toggleRailPanel() {
    if (compactQuery.matches) {
      toggleDrawer();
      return;
    }

    setRailCollapsed(!railCollapsed);
  }

  function applyView() {
    const doc = getActiveDoc();

    if (!compactQuery.matches || !doc) {
      closeDrawer({ restoreFocus: false });
    }

    els.app.dataset.view = doc ? "doc" : "list";
    applyRailLayout();
  }

  /* ---------- Menus ---------- */

  function openTabMenu(tabId, anchor) {
    const found = findTabById(tabId);
    if (!found) return;

    const { doc, tab } = found;

    openMenu(
      anchor,
      [
        {
          label: "タブ名を変更",
          iconName: "edit",
          onSelect: () => openRenameDialog("tab", tab.id),
        },
        {
          label: "左へ移動",
          iconName: "back",
          disabled: doc.tabs.findIndex((candidate) => candidate.id === tab.id) === 0,
          onSelect: () => moveTab(tab.id, -1),
        },
        {
          label: "右へ移動",
          iconName: "forward",
          disabled:
            doc.tabs.findIndex((candidate) => candidate.id === tab.id) ===
            doc.tabs.length - 1,
          onSelect: () => moveTab(tab.id, 1),
        },
        {
          label: "タブを削除",
          iconName: "trash",
          danger: true,
          disabled: doc.tabs.length <= 1,
          title: doc.tabs.length <= 1 ? "最後のタブは削除できません" : "",
          onSelect: () => deleteTab(tab.id),
        },
      ],
      "タブの操作"
    );
  }

  function openDocumentMenu(docId, anchor) {
    const index = state.documents.findIndex((candidate) => candidate.id === docId);
    if (index < 0) return;
    const previous = state.documents[index - 1];
    const next = state.documents[index + 1];

    openMenu(
      anchor,
      [
        {
          label: "名前を変更",
          iconName: "edit",
          onSelect: () => openRenameDialog("document", docId),
        },
        {
          label: "上へ移動",
          iconName: "chevron",
          flipIcon: true,
          disabled: !previous,
          onSelect: () => moveRailDocument(docId, previous.id, false, { focusMenu: true }),
        },
        {
          label: "下へ移動",
          iconName: "chevron",
          disabled: !next,
          onSelect: () => moveRailDocument(docId, next.id, true, { focusMenu: true }),
        },
        {
          label: "削除",
          iconName: "trash",
          danger: true,
          onSelect: () => requestDeleteDocument(docId),
        },
      ],
      "ドキュメントの操作"
    );
  }

  function openMenu(anchor, items, label = "操作") {
    closeMenu({ restoreFocus: false });
    menuReturnFocus = anchor;
    els.contextMenu.setAttribute("aria-label", label);
    els.contextMenu.replaceChildren();

    for (const item of items) {
      const button = document.createElement("button");
      button.type = "button";
      button.className = `menu-item${item.danger ? " danger" : ""}`;
      button.setAttribute("role", "menuitem");
      button.tabIndex = -1;

      if (item.disabled) {
        button.disabled = true;
        if (item.title) button.title = item.title;
      }

      const symbol = icon(item.iconName ?? "note");
      if (item.flipIcon) symbol.classList.add("menu-icon-flipped");
      button.append(symbol);
      const label = document.createElement("span");
      label.textContent = item.label;
      button.append(label);

      button.addEventListener("click", () => {
        if (item.disabled) return;
        closeMenu();
        item.onSelect?.();
      });

      els.contextMenu.append(button);
    }

    els.contextMenu.hidden = false;
    anchor.setAttribute("aria-expanded", "true");
    positionMenu(anchor);

    document.addEventListener("pointerdown", handleMenuPointerDown, true);
    window.addEventListener("resize", closeMenuOnViewportChange);
    window.addEventListener("scroll", closeMenuOnViewportChange, true);

    els.contextMenu.querySelector(".menu-item:not(:disabled)")?.focus();
  }

  function positionMenu(anchor) {
    const anchorRect = anchor.getBoundingClientRect();
    const menuRect = els.contextMenu.getBoundingClientRect();
    const gutter = 8;

    let left = anchorRect.right - menuRect.width;
    let top = anchorRect.bottom + 6;

    left = Math.max(gutter, Math.min(left, innerWidth - menuRect.width - gutter));

    if (top + menuRect.height > innerHeight - gutter) {
      top = anchorRect.top - menuRect.height - 6;
    }
    top = Math.max(gutter, top);

    els.contextMenu.style.left = `${Math.round(left)}px`;
    els.contextMenu.style.top = `${Math.round(top)}px`;
  }

  function closeMenu({ restoreFocus = true } = {}) {
    if (els.contextMenu.hidden) return;

    els.contextMenu.hidden = true;
    els.contextMenu.replaceChildren();
    menuReturnFocus?.setAttribute("aria-expanded", "false");

    document.removeEventListener("pointerdown", handleMenuPointerDown, true);
    window.removeEventListener("resize", closeMenuOnViewportChange);
    window.removeEventListener("scroll", closeMenuOnViewportChange, true);

    if (restoreFocus) {
      // タブの ⋮ はフォーカスを持たないので、そのタブへ戻す
      const target = menuReturnFocus?.classList?.contains("tab-more")
        ? menuReturnFocus.parentElement?.querySelector(".tab")
        : menuReturnFocus;
      target?.focus();
    }
    menuReturnFocus = null;
  }

  function handleMenuPointerDown(event) {
    if (els.contextMenu.contains(event.target)) return;
    closeMenu({ restoreFocus: event.target !== menuReturnFocus });
  }

  function closeMenuOnViewportChange() {
    closeMenu({ restoreFocus: false });
  }

  function handleMenuKeydown(event) {
    const items = [
      ...els.contextMenu.querySelectorAll(".menu-item:not(:disabled)"),
    ];
    if (items.length === 0) return;

    const currentIndex = items.indexOf(document.activeElement);

    if (event.key === "ArrowDown") {
      event.preventDefault();
      items[(currentIndex + 1) % items.length].focus();
    } else if (event.key === "ArrowUp") {
      event.preventDefault();
      items[(currentIndex - 1 + items.length) % items.length].focus();
    } else if (event.key === "Home") {
      event.preventDefault();
      items[0].focus();
    } else if (event.key === "End") {
      event.preventDefault();
      items[items.length - 1].focus();
    } else if (event.key === "Escape") {
      event.preventDefault();
      closeMenu();
    } else if (event.key === "Tab") {
      closeMenu({ restoreFocus: false });
    }
  }

  /* ---------- Dialogs ---------- */

  function openRenameDialog(kind, id) {
    if (els.renameDialog.open || pendingRename) return;
    let currentTitle = "";
    let dialogTitle = "";
    let fieldLabel = "";

    if (kind === "new-tab") {
      const doc = getActiveDoc();
      if (doc?.id !== id) return;
      currentTitle = `タブ ${nextTabNumber(doc)}`;
      dialogTitle = "新規タブ";
      fieldLabel = "タブ名";
    } else if (kind === "tab") {
      const found = findTabById(id);
      if (!found) return;
      currentTitle = found.tab.title;
      dialogTitle = "タブ名を変更";
      fieldLabel = "タブ名";
    } else {
      const doc = state.documents.find((candidate) => candidate.id === id);
      if (!doc) return;
      currentTitle = doc.title;
      dialogTitle = "ドキュメント名を変更";
      fieldLabel = "ドキュメント名";
    }

    closeMenu({ restoreFocus: false });
    pendingRename = { kind, id, locationRevision: vaultLocationRevision };
    els.renameTitle.textContent = dialogTitle;
    els.renameLabel.textContent = fieldLabel;
    els.renameInput.maxLength = kind === "document" ? 120 : 80;
    els.renameInput.value = currentTitle;
    els.renameSubmit.textContent = kind === "new-tab" ? "作成" : "保存";
    els.renameInput.setCustomValidity("");
    els.renameDialog.returnValue = "";
    els.renameDialog.showModal();

    requestAnimationFrame(() => {
      els.renameInput.focus();
      els.renameInput.select();
    });
  }

  function focusRenameTarget(pending) {
    if (!pending) return;

    if (pending.kind === "new-tab") {
      els.addTab.focus();
      return;
    }

    if (pending.kind === "tab") {
      document.getElementById(`tab-${pending.id}`)?.focus();
      return;
    }

    const menuButton = els.docList.querySelector(
      `[data-menu-doc-id="${pending.id}"]`
    );
    (menuButton ?? els.docSearch).focus();
  }

  function handleRenameClose() {
    const pending = pendingRename;
    pendingRename = null;
    if (!pending) return;

    const title = els.renameInput.value.trim();
    if (els.renameDialog.returnValue === "ok" && title) {
      if (pending.locationRevision !== vaultLocationRevision || readOnlyMode || saveBlocked) return;
      if (pending.kind === "new-tab") {
        addTab(pending.id, title);
        return;
      }
      if (pending.kind === "tab") {
        renameTab(pending.id, title);
        return;
      }
      renameDocument(pending.id, title);
      return;
    }

    focusRenameTarget(pending);
  }

  function handleConfirmClose() {
    const docId = pendingDeleteDocId;
    pendingDeleteDocId = null;
    if (els.confirmDialog.returnValue === "confirm" && docId) {
      deleteDocument(docId);
    }
  }

  function openHelp() {
    closeMenu({ restoreFocus: false });
    els.helpDialog.showModal();
  }

  function updateColonControls() {
    if (!els.settingColonHalfWidth) return;
    els.settingColonHalfWidth.disabled = !settings.colonAssist;
    els.settingColonHalfWidthRow.dataset.disabled = String(
      !settings.colonAssist
    );
  }

  function renderSettings() {
    const styles = getComputedStyle(document.documentElement);
    els.settingEnterKey.checked = settings.enterKey;
    els.settingEnterKeySeconds.value = settings.enterKeySeconds;
    els.settingEnterKeySeconds.disabled = !settings.enterKey;
    els.settingColonAssist.checked = settings.colonAssist;
    els.settingColonHalfWidth.checked = settings.colonHalfWidth;
    updateColonControls();
    els.settingBackground.value =
      settings.backgroundColor ||
      hexColor(styles.getPropertyValue("--md-sys-color-surface-container-lowest")) ||
      "#ffffff";
    els.settingText.value =
      settings.textColor ||
      hexColor(styles.getPropertyValue("--md-sys-color-on-surface")) ||
      "#1c1c1c";
    els.resetBackground.disabled = !settings.backgroundColor;
    els.resetText.disabled = !settings.textColor;
  }

  function showFileExtensionStatus(message) {
    els.settingFileExtension.checked = fileExtension === "md";
    els.settingFileExtension.disabled = fileExtensionBusy || fileExtension === null || readOnlyMode;
    els.settingFileExtensionStatus.textContent = message;
  }

  async function readFileExtension() {
    if (fileExtensionBusy) return;
    fileExtension = null;
    if (!vaultClient?.isAvailable?.()) {
      showFileExtensionStatus("同期フォルダに接続すると変更できます。");
      return;
    }
    fileExtensionBusy = true;
    showFileExtensionStatus("保存形式を確認中…");
    try {
      const result = await vaultClient.getNoteFileExtension();
      if (result.root === vaultRoot) fileExtension = result.extension;
    } catch (error) {
      const message = error.code === "HOST_UNAVAILABLE" || error.code === "HOST_TIMEOUT"
        ? "同期ホストに接続できませんでした。"
        : "形式を確認できません。同期ホストを最新版に更新してください。";
      els.settingFileExtensionStatus.textContent = message;
      return;
    } finally {
      fileExtensionBusy = false;
    }
    showFileExtensionStatus(fileExtension ? `現在の同期フォルダに .${fileExtension} で保存します。` : "同期フォルダが切り替わりました。");
  }

  async function changeFileExtension() {
    if (fileExtensionBusy || !fileExtension || readOnlyMode) return;
    const extension = els.settingFileExtension.checked ? "md" : "yaml";
    fileExtensionBusy = true;
    els.settingFileExtension.disabled = true;
    els.settingFileExtensionStatus.textContent = `既存のノートを .${extension} に変更中…`;
    try {
      const result = await vaultClient.setNoteFileExtension({ root: vaultRoot, extension });
      fileExtension = result.root === vaultRoot ? result.extension : null;
      els.settingFileExtensionStatus.textContent = fileExtension
        ? `現在の同期フォルダに .${fileExtension} で保存します。`
        : "同期フォルダが切り替わりました。";
    } catch (error) {
      if (error.code === "HOST_TIMEOUT" || error.code === "HOST_UNAVAILABLE") fileExtension = null;
      els.settingFileExtensionStatus.textContent = error.message || "保存形式を変更できませんでした。";
    } finally {
      fileExtensionBusy = false;
      els.settingFileExtension.checked = fileExtension === "md";
      els.settingFileExtension.disabled = fileExtension === null || readOnlyMode;
    }
  }

  function openSettings() {
    closeMenu({ restoreFocus: false });
    renderSettings();
    els.settingsDialog.showModal();
    runInBackground(readFileExtension(), "editor.vault");
  }

  /* ---------- Snackbar ---------- */

  function showSnackbar(message, actionLabel = "", action = null, duration = 7000) {
    clearTimeout(snackbarTimer);
    snackbarActionHandler = action;
    els.snackbarText.textContent = message;

    if (actionLabel && action) {
      els.snackbarAction.hidden = false;
      els.snackbarAction.textContent = actionLabel;
    } else {
      els.snackbarAction.hidden = true;
      els.snackbarAction.textContent = "";
    }

    els.snackbar.dataset.open = "true";
    snackbarTimer = setTimeout(hideSnackbar, duration);
  }

  function hideSnackbar() {
    clearTimeout(snackbarTimer);
    snackbarTimer = null;
    snackbarActionHandler = null;
    els.snackbar.dataset.open = "false";
  }

  /* ---------- Monaco ---------- */

  function extensionUrl(path) {
    // 拡張の外（ファイルで開いたときなど）では、このページからの相対 URL にする
    const getURL = globalThis.chrome?.runtime?.getURL;
    return typeof getURL === "function"
      ? getURL.call(chrome.runtime, path)
      : new URL(path, location.href).href;
  }

  function loadMonaco() {
    return new Promise((resolve, reject) => {
      if (typeof globalThis.require !== "function") {
        reject(new Error("Monaco loader is not available"));
        return;
      }

      globalThis.MonacoEnvironment = {
        locale: "ja",
        getWorker(_moduleId, label) {
          const workerLabel = label || "editorWorkerService";
          return new Worker(
            `${extensionUrl(
              "vendor/monaco/vs/base/worker/workerMain.js"
            )}#${workerLabel}`
          );
        },
      };

      globalThis.require.config({
        paths: { vs: extensionUrl("vendor/monaco/vs") },
      });

      const timer = setTimeout(() => {
        reject(new Error("Monaco load timed out"));
      }, 20000);

      globalThis.require(
        ["vs/editor/editor.main"],
        (monacoInstance) => {
          // editor.api が定義されたあとに YAML の言語定義を読み込む
          globalThis.require(
            ["vs/basic-languages/yaml/yaml"],
            (yamlModule) => {
              clearTimeout(timer);
              resolve({ monaco: monacoInstance, yaml: yamlModule });
            },
            (error) => {
              clearTimeout(timer);
              reject(error);
            }
          );
        },
        (error) => {
          clearTimeout(timer);
          reject(error);
        }
      );
    });
  }

  function preferredTheme() {
    return darkQuery.matches ? "yaml-notes-dark" : "yaml-notes-light";
  }

  // Monaco の色は tokens.css の M3 color roles から作る。配色は表示中の
  // スキーム（ライト／ダーク）の値を読むので、切り替えのたびに作り直す。
  // エディタの背景色・文字色が設定されていれば、その 2 色から階調を作る
  function defineThemes() {
    const styles = getComputedStyle(document.documentElement);
    const baseRole = (role) =>
      styles.getPropertyValue(`--md-sys-color-${role}`).trim();
    const background = settings.backgroundColor;
    const foreground = settings.textColor;

    let readRole = baseRole;
    if (background || foreground) {
      const bg = background || baseRole("surface-container-lowest");
      const fg = foreground || baseRole("on-surface");
      const mix = (ratio) => mixHex(fg, bg, ratio);
      readRole = (role) => {
        switch (role) {
          case "surface-container-lowest":
            return bg;
          case "on-surface":
            return fg;
          case "on-surface-variant":
            return mix(0.7);
          case "outline-variant":
            return mix(0.24);
          case "primary":
          case "secondary":
          case "tertiary":
            return mix(0.78);
          case "secondary-container":
            return mix(0.16);
          case "primary-container":
            return mix(0.12);
          case "surface-container-low":
            return mix(0.05);
          case "surface-container":
            return mix(0.07);
          default:
            return baseRole(role);
        }
      };
    }

    monaco.editor.defineTheme(
      preferredTheme(),
      NT.ui.monacoTheme(readRole, { dark: darkQuery.matches })
    );
  }

  function registerYamlLanguage(yamlModule) {
    yamlModuleRef = yamlModule;

    // 独自の言語 ID を使い、Monaco の遅延ロードに設定を上書きされないようにする
    monaco.languages.register({
      id: YAML_LANGUAGE_ID,
      extensions: [".yaml", ".yml"],
      aliases: ["YAML", "yaml", "YML", "yml"],
      mimetypes: ["application/x-yaml", "text/x-yaml"],
    });

    if (yamlModule?.language) {
      monaco.languages.setMonarchTokensProvider(
        YAML_LANGUAGE_ID,
        yamlModule.language
      );
    }

    applyYamlLanguageConfiguration();
  }

  function applyYamlLanguageConfiguration() {
    if (!monaco || !yamlModuleRef) return;

    const IndentAction = monaco.languages.IndentAction;
    const builtIn = yamlModuleRef.conf ?? {};

    monaco.languages.setLanguageConfiguration(YAML_LANGUAGE_ID, {
      ...builtIn,
      comments: { lineComment: "#" },
      brackets: builtIn.brackets ?? [
        ["{", "}"],
        ["[", "]"],
        ["(", ")"],
      ],
      autoClosingPairs: builtIn.autoClosingPairs ?? [
        { open: "{", close: "}" },
        { open: "[", close: "]" },
        { open: "(", close: ")" },
        { open: '"', close: '"', notIn: ["string", "comment"] },
        { open: "'", close: "'", notIn: ["string", "comment"] },
      ],
      surroundingPairs: builtIn.surroundingPairs ?? [
        { open: "{", close: "}" },
        { open: "[", close: "]" },
        { open: "(", close: ")" },
        { open: '"', close: '"' },
        { open: "'", close: "'" },
      ],
      folding: builtIn.folding ?? { offSide: true },
      onEnterRules: [
        {
          beforeText: /^\s*#.*$/,
          action: { indentAction: IndentAction.None },
        },
        {
          beforeText: /^(\s*)-\s+[^#].*:\s*$/,
          action: { indentAction: IndentAction.Indent },
        },
        {
          beforeText: /^(\s*)-\s+[^#].*[|>][+-]?\d*\s*$/,
          action: { indentAction: IndentAction.Indent },
        },
        {
          beforeText: /^(\s*)-\s+.+$/,
          action: { indentAction: IndentAction.None, appendText: "- " },
        },
        {
          beforeText: /^(\s*)[^#\s][^:]*:\s*$/,
          action: { indentAction: IndentAction.Indent },
        },
        {
          // 引用符付きのキー（"a: b": のように中にコロンがあってもよい）
          beforeText: /^(\s*)(?:"(?:[^"\\]|\\.)*"|'(?:[^']|'')*')\s*:\s*$/,
          action: { indentAction: IndentAction.Indent },
        },
        {
          beforeText: /^(\s*)[^#\s][^:]*:\s+[|>][+-]?\d*\s*$/,
          action: { indentAction: IndentAction.Indent },
        },
        {
          beforeText: /^\s*$/,
          action: { indentAction: IndentAction.Outdent },
        },
      ],
    });
  }

  function createEditor() {
    const lineHeight = 25;
    editor = monaco.editor.create(els.editorHost, {
      model: null,
      readOnly: readOnlyMode,
      theme: preferredTheme(),
      fontFamily: uiFont,
      fontSize: 15,
      lineHeight,
      padding: { top: lineHeight, bottom: 0 },
      fontLigatures: false,
      minimap: { enabled: false },
      wordWrap: "on",
      wrappingIndent: "indent",
      automaticLayout: true,
      scrollBeyondLastLine: false,
      smoothScrolling: true,
      cursorBlinking: "smooth",
      cursorSmoothCaretAnimation: "on",
      renderLineHighlight: "all",
      lineNumbers: "on",
      lineNumbersMinChars: 3,
      glyphMargin: false,
      folding: true,
      showFoldingControls: "mouseover",
      renderWhitespace: "selection",
      tabSize: 4,
      insertSpaces: true,
      // 行頭のインデントの中では、←→ で 1 段（4 文字）ずつ動く
      stickyTabStops: true,
      detectIndentation: false,
      trimAutoWhitespace: true,
      bracketPairColorization: { enabled: true },
      guides: {
        indentation: true,
        bracketPairs: false,
        highlightActiveIndentation: true,
      },
      overviewRulerLanes: 0,
      hideCursorInOverviewRuler: true,
      overviewRulerBorder: false,
      scrollbar: {
        vertical: "hidden",
        horizontal: "hidden",
        verticalScrollbarSize: 0,
        horizontalScrollbarSize: 0,
        useShadows: false,
      },
      stickyScroll: { enabled: false },
      unicodeHighlight: {
        ambiguousCharacters: false,
        invisibleCharacters: false,
      },
      accessibilitySupport: "auto",
      ariaLabel: "YAML ノートのエディタ",
      contextmenu: true,
      fixedOverflowWidgets: true,
      suggest: { showWords: false },
    });
    installYamlListKeys();
    installYamlColonAssist();
    installImeKeySeparator();
    // 「キー: 値」の折り返しを値の位置に揃え、折り返した行での IME の表示を直す
    NT.monacoWrap?.install(editor, monaco);
    tabSearchDecorations = editor.createDecorationsCollection();
    imageMetadataDecorations = editor.createDecorationsCollection();
    editor.onDidChangeModel(renderTabSearchHighlights);

    editor.onDidFocusEditorText(() => {
      // 初回フォーカス時にも言語設定を確実に反映する
      applyYamlLanguageConfiguration();
    });
    editor.onDidChangeCursorSelection(({ selection }) => {
      if (tabSearchPanelOpen) return;
      const match = tabSearchMatches[tabSearchIndex];
      if (!match) return;
      if (
        match.tabId === getActiveTab()?.id &&
        selection.startLineNumber === match.line &&
        selection.endLineNumber === match.line &&
        selection.startColumn === match.column &&
        selection.endColumn === match.column + match.length
      ) {
        return;
      }
      tabSearchIndex = -1;
      renderTabSearchCount();
    });

    let bottomPadding = 0;
    const updateLayout = ({ contentWidth, height }) => {
      const padding = Math.max(0, Math.floor((height - lineHeight) / 2));
      if (padding !== bottomPadding) {
        bottomPadding = padding;
        editor.updateOptions({ padding: { top: lineHeight, bottom: padding } });
      }
      if (Math.abs(contentWidth - lastImageContentWidth) > 8) {
        lastImageContentWidth = contentWidth;
        scheduleImageZones(160);
      }
    };
    editor.onDidLayoutChange(updateLayout);
    updateLayout(editor.getLayoutInfo());
  }

  // ⌘S は handleGlobalKeydown、行の移動・複製（⌥↑↓ / ⌥⇧↑↓）は Monaco の標準の
  // キー割り当てが受け持つ。ここでは YAML の配列の入力補助だけを足す
  function installYamlListKeys() {
    const { KeyCode } = monaco;

    // 空の配列項目（"- " だけの行）で Backspace / Enter を押すと、配列を抜けて
    // 1 段上へ戻る。インデントだけの空行で Enter を押したときも、改行せずに
    // その行のまま 1 段浅くする。行き先は lib/yaml-list.js が決める
    const onEmptyItem = editor.createContextKey("ntEmptyYamlItem", false);
    const onBlankIndent = editor.createContextKey("ntBlankIndentLine", false);
    const updateEmptyItem = () => {
      const model = editor.getModel();
      const selections = editor.getSelections() ?? [];
      const selection = selections[0];
      let item = false;
      let blank = false;
      if (model && selections.length === 1 && selection.isEmpty()) {
        const line = model.getLineContent(selection.positionLineNumber);
        const atEnd = selection.positionColumn === line.length + 1;
        item = atEnd && NT.yamlList.emptyItemAt(line) >= 0;
        blank = atEnd && NT.yamlList.blankIndentAt(line) > 0;
      }
      onEmptyItem.set(item);
      onBlankIndent.set(blank);
    };
    editor.onDidChangeCursorSelection(updateEmptyItem);
    editor.onDidChangeModelContent(updateEmptyItem);
    editor.onDidChangeModel(updateEmptyItem);

    const replaceLine = (outdent) => {
      const model = editor.getModel();
      const position = editor.getPosition();
      if (!model || !position) return;
      const lineNumber = position.lineNumber;
      const next = outdent(model.getLinesContent(), lineNumber - 1);
      if (next === null) return;
      const end = model.getLineMaxColumn(lineNumber);
      editor.pushUndoStop();
      editor.executeEdits(
        "yaml-list",
        [{ range: new monaco.Range(lineNumber, 1, lineNumber, end), text: next }],
        [new monaco.Selection(lineNumber, next.length + 1, lineNumber, next.length + 1)]
      );
      editor.pushUndoStop();
    };
    const when = "editorTextFocus && !suggestWidgetVisible && !editorReadonly";
    for (const key of [KeyCode.Backspace, KeyCode.Enter]) {
      editor.addCommand(
        key,
        () => replaceLine(NT.yamlList.outdentEmptyItem),
        `ntEmptyYamlItem && ${when}`
      );
    }
    editor.addCommand(
      KeyCode.Enter,
      () => replaceLine(NT.yamlList.outdentBlankLine),
      `ntBlankIndentLine && ${when}`
    );

    // ⌘J / Ctrl+J: 区切り線（---）を入れる。空行（空白だけの行も）はその行を
    // --- に置き換え、それ以外の行はその下に --- を入れて、次の行へ進む
    editor.addCommand(
      monaco.KeyMod.CtrlCmd | KeyCode.KeyJ,
      insertSeparator,
      "editorTextFocus && !editorReadonly"
    );
  }

  function insertSeparator() {
    const model = editor.getModel();
    const position = editor.getPosition();
    if (!model || !position) return;
    const lineNumber = position.lineNumber;
    const { replace, text } = NT.yamlList.separatorEdit(
      model.getLinesContent(),
      lineNumber - 1
    );
    const end = model.getLineMaxColumn(lineNumber);
    const range = new monaco.Range(lineNumber, replace ? 1 : end, lineNumber, end);
    const next = lineNumber + (replace ? 1 : 2);
    editor.pushUndoStop();
    editor.executeEdits("yaml-separator", [{ range, text }], [
      new monaco.Selection(next, 1, next, 1),
    ]);
    editor.pushUndoStop();
    editor.revealLine(next);
  }

  // キーのあとに打った全角の「：」を、YAML の区切りの「: 」に直す
  // （どの「：」を直すかは lib/yaml-colon.js）
  function installYamlColonAssist() {
    let composing = false;
    let converting = false;
    // 直前の自動変換の跡。直後に打った空白 1 つを吸収するのに使う
    let lastConversion = null;
    const TRIGGERS = new Set(["：", "ー", "－"]);
    const SPACES = new Set([" ", "　"]);

    const convert = () => {
      if (converting || readOnlyMode) return;
      const model = editor.getModel();
      const selections = editor.getSelections();
      if (!model || selections?.length !== 1) return;
      const [selection] = selections;
      if (!selection.isEmpty()) return;

      const { lineNumber, column } = selection.getPosition();
      const line = model.getLineContent(lineNumber);
      let edit = settings.colonAssist
        ? NT.yamlColon.colonEdit(line, column, { halfWidth: settings.colonHalfWidth })
        : null;
      if (!edit) {
        const dash = NT.yamlColon.dashEdit(line, column);
        if (dash && isYamlBlockEntry(model, lineNumber, line.slice(0, dash.startColumn - 1) + "- []")) {
          edit = dash;
        }
      }
      if (!edit) return;

      const caret = edit.startColumn + edit.text.length;
      converting = true;
      try {
        // 打った文字とは別の取り消し単位にして、⌘Z 1 回で打った文字に戻せるようにする
        editor.pushUndoStop();
        editor.executeEdits(
          "yaml-colon",
          [{
            range: new monaco.Range(lineNumber, edit.startColumn, lineNumber, edit.endColumn),
            text: edit.text,
            forceMoveMarkers: true,
          }],
          [new monaco.Selection(lineNumber, caret, lineNumber, caret)]
        );
        editor.pushUndoStop();
        // 変換が空白を足したときだけ、続けて打つ空白を吸収する
        lastConversion = edit.text.endsWith(" ")
          ? { model, lineNumber, column: caret, versionId: model.getVersionId() }
          : null;
      } finally {
        converting = false;
      }
    };

    // 「- 」「: 」と空白まで打つ癖があると、変換で入った空白と二重になる
    // （日本語入力のままだと全角空白が入り、YAML として読めない）。変換の直後に
    // 打った空白 1 つだけは入れない
    const absorbSpace = () => {
      const mark = lastConversion;
      lastConversion = null;
      if (!mark || converting || readOnlyMode) return false;
      const model = editor.getModel();
      const position = editor.getPosition();
      if (model !== mark.model || !position) return false;
      if (model.getVersionId() !== mark.versionId + 1) return false;
      const { lineNumber, column } = position;
      if (lineNumber !== mark.lineNumber || column !== mark.column + 1) return false;
      if (!SPACES.has(model.getLineContent(lineNumber)[column - 2])) return false;
      converting = true;
      try {
        editor.executeEdits(
          "yaml-colon",
          [{ range: new monaco.Range(lineNumber, column - 1, lineNumber, column), text: "" }],
          [new monaco.Selection(lineNumber, column - 1, lineNumber, column - 1)]
        );
        editor.pushUndoStop();
      } finally {
        converting = false;
      }
      return true;
    };

    // 変換中にモデルを書き換えると IME の確定と二重に入力されるため、
    // 確定してから直す
    editor.onDidCompositionStart(() => {
      composing = true;
    });
    editor.onDidType((text) => {
      if (composing) return;
      if (text.length === 1 && SPACES.has(text) && absorbSpace()) return;
      lastConversion = null;
      if ([...text].some((char) => TRIGGERS.has(char)) ||
          (settings.colonAssist && settings.colonHalfWidth && text.includes(":"))) convert();
    });
    editor.onDidCompositionEnd(() => {
      composing = false;
      if (absorbSpace()) return;
      convert();
    });

    installQuoteKey();
  }

  function isYamlBlockEntry(model, lineNumber, probe, key) {
    const yaml = globalThis.jsyaml;
    if (!yaml) return false;
    const before = model.getValueInRange(new monaco.Range(1, 1, lineNumber, 1));
    return NT.yamlColon.isBlockEntry(before + probe, yaml, key);
  }

  function installImeKeySeparator() {
    const container = editor.getContainerDomNode();
    const enabled = editor.createContextKey("ntImeKeySeparator", false);
    let composition = null;
    let pending = null;

    const disarm = () => {
      pending = null;
      enabled.set(false);
    };
    const reset = () => {
      composition = null;
      disarm();
    };
    const matches = (mark) => {
      const selection = editor.getSelection();
      return editor.getModel() === mark.model && editor.getSelections()?.length === 1 &&
        selection?.isEmpty() && selection.positionLineNumber === mark.lineNumber &&
        selection.positionColumn === mark.column;
    };

    editor.onDidCompositionStart(() => {
      reset();
      if (!settings.enterKey || readOnlyMode) return;
      const model = editor.getModel();
      const position = editor.getPosition();
      if (!model || !position) return;
      const { lineNumber, column } = position;
      const prefix = model.getLineContent(lineNumber);
      const start = { model, lineNumber, column, prefix, confirmed: false, text: "" };
      if (column === prefix.length + 1 && matches(start)) {
        composition = start;
      }
    });

    // IME confirmation and the following editor Enter are separate events.
    // Observe the confirmation in capture without intercepting the IME key.
    container.addEventListener("keydown", (event) => {
      const enter = event.key === "Enter" || event.code === "Enter" || event.code === "NumpadEnter";
      const plainEnter = enter && !event.repeat && !event.altKey &&
        !event.ctrlKey && !event.metaKey && !event.shiftKey;
      if (composition) composition.confirmed = plainEnter;
      const mark = pending;
      if (!mark) return;
      if (!plainEnter || event.isComposing ||
          !settings.enterKey || readOnlyMode || performance.now() > pending.expires ||
          !matches(mark) || mark.model.getVersionId() !== mark.version) {
        disarm();
        return;
      }
      // If another command handles this Enter, the following Enter is ordinary.
      setTimeout(() => {
        if (pending === mark) disarm();
      }, 0);
    }, true);
    container.addEventListener("compositionend", (event) => {
      if (composition) composition.text = event.data;
    }, true);

    editor.onDidCompositionEnd(() => {
      const finished = composition;
      composition = null;
      if (!finished?.confirmed || !settings.enterKey || readOnlyMode) return;
      const { model, lineNumber, prefix, text } = finished;
      const separator = NT.yamlColon.keySeparator(prefix, text);
      if (!separator) return;
      const line = prefix + text;
      const mark = { model, lineNumber, column: line.length + 1 };
      if (!matches(mark) || model.getLineContent(lineNumber) !== line ||
          !isYamlBlockEntry(model, lineNumber, line + separator + "[]", text)) return;
      pending = {
        ...mark,
        separator,
        version: model.getVersionId(),
        expires: performance.now() + settings.enterKeySeconds * 1000,
      };
      enabled.set(true);
    });

    container.addEventListener("pointerdown", reset, true);
    editor.onDidBlurEditorText(reset);
    editor.onDidChangeModel(reset);
    editor.onDidChangeModelContent(disarm);
    editor.onDidChangeCursorSelection(() => {
      if (pending && !matches(pending)) disarm();
    });
    editor.addCommand(monaco.KeyCode.Enter, () => {
      const mark = pending;
      disarm();
      if (!mark) return;
      const { lineNumber, column, separator } = mark;
      const caret = column + separator.length;
      editor.pushUndoStop();
      editor.executeEdits("yaml-ime-key", [{
        range: new monaco.Range(lineNumber, column, lineNumber, column),
        text: separator,
      }], [new monaco.Selection(lineNumber, caret, lineNumber, caret)]);
      editor.pushUndoStop();
    }, "ntImeKeySeparator && editorTextFocus && !suggestWidgetVisible && !editorReadonly");
  }

  // 「a: b」に子は付けられない（YAML ではキーの値は文字か子のどちらか）。行末に
  // もう 1 つコロンを打って Enter を押したら、行全体を 1 つのキー「"a: b":」にして、
  // 次の行を子の字下げにする。⌘Z 1 回目でキーの変換だけ、2 回目で改行も戻る。
  // そのキーの末尾の「:」を Backspace で消したら、引用符も外して「a: b」に戻す
  function installQuoteKey() {
    const onQuoteKey = editor.createContextKey("ntQuoteKeyLine", false);
    const onUnquoteKey = editor.createContextKey("ntUnquoteKeyLine", false);
    const update = () => {
      const model = editor.getModel();
      const selections = editor.getSelections() ?? [];
      const selection = selections[0];
      let quote = false;
      let unquote = false;
      if (model && selections.length === 1 && selection.isEmpty()) {
        const line = model.getLineContent(selection.positionLineNumber);
        const before = line.slice(0, selection.positionColumn - 1);
        const atEnd = !line.slice(selection.positionColumn - 1).trim();
        quote = atEnd && Boolean(NT.yamlColon.quoteKeyEdit(line));
        unquote = atEnd && before.endsWith(":") && Boolean(NT.yamlColon.unquoteKeyEdit(line));
      }
      onQuoteKey.set(quote);
      onUnquoteKey.set(unquote);
    };
    editor.onDidChangeCursorSelection(update);
    editor.onDidChangeModelContent(update);
    editor.onDidChangeModel(update);

    editor.addCommand(
      monaco.KeyCode.Enter,
      () => {
        const model = editor.getModel();
        const position = editor.getPosition();
        if (!model || !position) return;
        const { lineNumber } = position;
        const unit = model.getOptions().indentSize;
        const edit = NT.yamlColon.quoteKeyEdit(model.getLineContent(lineNumber), unit);
        if (!edit) return;
        const end = model.getLineMaxColumn(lineNumber);
        const indent = " ".repeat(edit.childIndent);
        const child = new monaco.Selection(lineNumber + 1, indent.length + 1, lineNumber + 1, indent.length + 1);
        editor.pushUndoStop();
        editor.executeEdits(
          "yaml-quote-key",
          [{ range: new monaco.Range(lineNumber, end, lineNumber, end), text: `\n${indent}` }],
          [child]
        );
        editor.pushUndoStop();
        editor.executeEdits(
          "yaml-quote-key",
          [{ range: new monaco.Range(lineNumber, 1, lineNumber, end), text: edit.text }],
          [child]
        );
        editor.pushUndoStop();
        editor.revealLine(lineNumber + 1);
      },
      "ntQuoteKeyLine && editorTextFocus && !suggestWidgetVisible && !editorReadonly"
    );

    editor.addCommand(
      monaco.KeyCode.Backspace,
      () => {
        const model = editor.getModel();
        const position = editor.getPosition();
        if (!model || !position) return;
        const { lineNumber } = position;
        const edit = NT.yamlColon.unquoteKeyEdit(model.getLineContent(lineNumber));
        if (!edit) return;
        const end = model.getLineMaxColumn(lineNumber);
        const caret = edit.text.length + 1;
        editor.pushUndoStop();
        editor.executeEdits(
          "yaml-quote-key",
          [{ range: new monaco.Range(lineNumber, 1, lineNumber, end), text: edit.text }],
          [new monaco.Selection(lineNumber, caret, lineNumber, caret)]
        );
        editor.pushUndoStop();
      },
      "ntUnquoteKeyLine && editorTextFocus && !suggestWidgetVisible && !editorReadonly"
    );
  }

  function updateTheme() {
    if (!monaco) return;
    defineThemes();
    monaco.editor.setTheme(preferredTheme());
  }

  function updateDocumentStats(model, text) {
    let words = 0;
    for (const line of text.split(/\r?\n/)) {
      for (const { isWordLike } of wordSegmenter.segment(line)) {
        if (isWordLike) words++;
      }
    }
    els.documentStats.textContent = `${model.getLineCount()} lines・${words} words`;
  }

  function scheduleValidation(model) {
    clearTimeout(validationTimer);
    validationTimer = setTimeout(() => {
      validationTimer = null;
      if (!model || model.isDisposed()) return;
      if (model !== editor?.getModel()) return;
      validateNow(model);
    }, VALIDATION_DELAY);
  }

  function setValidationStatus(stateName, label, detail = "") {
    els.statusValidation.dataset.state = stateName;
    els.statusValidation.textContent = label;
    if (detail) els.statusValidation.title = detail;
    else els.statusValidation.removeAttribute("title");
  }

  function validateNow(model) {
    if (!model || model.isDisposed()) return;
    const text = model.getValue();
    updateDocumentStats(model, text);
    const yaml = globalThis.jsyaml;
    if (!yaml || !monaco) {
      setValidationStatus("idle", "");
      return;
    }

    try {
      yaml.loadAll(text, { schema: yaml.DEFAULT_SCHEMA });
      monaco.editor.setModelMarkers(model, VALIDATION_OWNER, []);
      setValidationStatus("ok", "OK");
    } catch (error) {
      const mark = error?.mark;
      const lineCount = model.getLineCount();
      const line = Math.min(
        Math.max(safeNumber(mark?.line, 0) + 1, 1),
        lineCount
      );
      const maxColumn = model.getLineMaxColumn(line);
      const column = Math.min(
        Math.max(safeNumber(mark?.column, 0) + 1, 1),
        maxColumn
      );
      const endColumn = Math.min(maxColumn, column + 1);
      const message = String(
        error?.reason || error?.message || "YAML の構文エラー"
      )
        .split("\n")[0]
        .slice(0, 200);

      monaco.editor.setModelMarkers(model, VALIDATION_OWNER, [
        {
          severity: monaco.MarkerSeverity.Error,
          message,
          source: "YAML",
          startLineNumber: line,
          startColumn: column,
          endLineNumber: line,
          endColumn,
        },
      ]);

      if (model === editor?.getModel()) {
        setValidationStatus("error", "NG", message);
      }
    }
  }

  /* ---------- Events ---------- */

  function bindStaticEvents() {
    els.newDoc.addEventListener("click", addDocument);
    els.emptyNewDoc.addEventListener("click", addDocument);
    els.addTab.addEventListener("click", requestAddTab);
    els.toggleRail.addEventListener("click", toggleRailPanel);
    els.drawerScrim.addEventListener("click", () => closeDrawer());
    els.openHelp.addEventListener("click", openHelp);
    els.openSettings.addEventListener("click", openSettings);
    els.settingFileExtension.addEventListener("change", () => {
      runInBackground(changeFileExtension(), "editor.vault");
    });
    els.settingEnterKey.addEventListener("change", () => {
      settings.enterKey = els.settingEnterKey.checked;
      els.settingEnterKeySeconds.disabled = !settings.enterKey;
      saveSettings();
    });
    els.settingEnterKeySeconds.addEventListener("change", () => {
      const input = els.settingEnterKeySeconds;
      if (!input.reportValidity() || !validEnterKeySeconds(input.valueAsNumber)) {
        return;
      }
      settings.enterKeySeconds = input.valueAsNumber;
      saveSettings();
    });
    els.settingColonAssist.addEventListener("change", () => {
      settings.colonAssist = els.settingColonAssist.checked;
      updateColonControls();
      saveSettings();
    });
    els.settingColonHalfWidth.addEventListener("change", () => {
      settings.colonHalfWidth = els.settingColonHalfWidth.checked;
      saveSettings();
    });
    els.settingBackground.addEventListener("input", () => {
      settings.backgroundColor = hexColor(els.settingBackground.value);
      els.resetBackground.disabled = !settings.backgroundColor;
      saveSettings();
      applyAppearance();
    });
    els.settingText.addEventListener("input", () => {
      settings.textColor = hexColor(els.settingText.value);
      els.resetText.disabled = !settings.textColor;
      saveSettings();
      applyAppearance();
    });
    els.resetBackground.addEventListener("click", () => {
      settings.backgroundColor = "";
      saveSettings();
      applyAppearance();
      renderSettings();
    });
    els.resetText.addEventListener("click", () => {
      settings.textColor = "";
      saveSettings();
      applyAppearance();
      renderSettings();
    });
    els.reloadPage.addEventListener("click", () => location.reload());
    els.vaultStatus.addEventListener("click", openSaveDetails);
    els.saveDetailsChange.addEventListener("click", () => {
      els.saveDetails.close();
      requestLocationSettings();
    });

    els.toggleTabSearch.addEventListener("click", () => setTabSearchOpen(els.tabSearch.inert));
    els.tabSearchInput.addEventListener("input", (event) => {
      if (event.isComposing) return;
      tabSearchPanelOpen = true;
      refreshTabSearch({ reset: true });
    });
    els.tabSearchInput.addEventListener("compositionend", () => {
      tabSearchPanelOpen = true;
      refreshTabSearch({ reset: true });
    });
    els.tabSearchInput.addEventListener("click", () => {
      if (!tabSearchPanelOpen) setTabSearchPanelOpen(true);
    });
    els.toggleTabSearchResults.addEventListener("click", () => {
      setTabSearchPanelOpen(!tabSearchPanelOpen);
    });
    document.addEventListener("click", (event) => {
      if (els.tabSearch.inert || els.tabSearchPanel.hidden) return;
      if (event.composedPath().includes(els.tabSearch)) return;
      const focusWasInPanel = els.tabSearchPanel.contains(document.activeElement);
      setTabSearchPanelOpen(false);
      if (focusWasInPanel) els.tabSearchInput.focus();
    }, true);
    els.tabSearch.addEventListener("submit", (event) => {
      event.preventDefault();
      moveTabSearch(1);
    });
    els.tabSearchPrev.addEventListener("click", () => moveTabSearch(-1));
    els.tabSearchResultTabs.addEventListener("click", (event) => {
      const target = event.target;
      if (!(target instanceof Element)) return;
      const tab = target.closest("button[data-result-tab-index]");
      if (tab) selectTabSearchResultTab(Number(tab.dataset.resultTabIndex));
    });
    els.tabSearchResultTabs.addEventListener("keydown", (event) => {
      if (isImeKey(event) || event.metaKey || event.ctrlKey || event.altKey || event.shiftKey) return;
      const target = event.target;
      if (!(target instanceof Element)) return;
      const tab = target.closest("button[data-result-tab-index]");
      if (!tab) return;
      if (event.key === "ArrowUp" || event.key === "ArrowDown") {
        event.preventDefault();
        event.stopPropagation();
        if (event.key === "ArrowUp") els.tabSearchInput.focus({ preventScroll: true });
        else moveTabSearchPreview(1);
        return;
      }
      const index = Number(tab.dataset.resultTabIndex);
      const total = tabSearchSnapshot.groups.length;
      const positions = {
        ArrowLeft: Math.max(0, index - 1),
        ArrowRight: Math.min(total - 1, index + 1),
        Home: 0,
        End: total - 1,
      };
      if (!Object.hasOwn(positions, event.key)) return;
      event.preventDefault();
      selectTabSearchResultTab(positions[event.key], { focus: true });
    });
    els.tabSearchResults.addEventListener("click", (event) => {
      const target = event.target;
      if (!(target instanceof Element)) return;
      const result = target.closest("button[data-result-index]");
      if (!result) return;
      previewTabSearchMatch(Number(result.dataset.resultIndex));
      focusCurrentTabSearchResult();
    });
    els.tabSearchResults.addEventListener("dblclick", (event) => {
      const result = event.target instanceof Element && event.target.closest(".tab-search-result");
      if (result) selectTabSearchMatch(Number(result.dataset.resultIndex));
    });
    for (const [button, direction] of [[els.tabSearchPagePrev, -1], [els.tabSearchPageNext, 1]]) {
      button.addEventListener("click", () => {
        if (button.getAttribute("aria-disabled") === "true") return;
        tabSearchPage += direction;
        renderTabSearchPanel();
      });
    }
    els.tabSearch.addEventListener("keydown", (event) => {
      if (isImeKey(event)) return;
      const onResult = event.target instanceof Element && event.target.closest(".tab-search-result");
      if (event.key === "Escape") {
        event.preventDefault();
        setTabSearchOpen(false);
      } else if (event.key === "Enter" && onResult) {
        event.preventDefault();
        selectTabSearchMatch(Number(onResult.dataset.resultIndex));
      } else if (event.key === "Enter" && event.target === els.tabSearchInput) {
        event.preventDefault();
        moveTabSearch(event.shiftKey ? -1 : 1);
      } else if (
        (event.key === "ArrowDown" || event.key === "ArrowUp") &&
        (event.target === els.tabSearchInput || onResult) &&
        !event.metaKey &&
        !event.ctrlKey &&
        !event.altKey &&
        !event.shiftKey
      ) {
        event.preventDefault();
        moveTabSearchPreview(event.key === "ArrowDown" ? 1 : -1, onResult);
      } else if (
        (event.key === "ArrowLeft" || event.key === "ArrowRight") &&
        !event.metaKey &&
        !event.ctrlKey &&
        !event.altKey &&
        !event.shiftKey &&
        onResult
      ) {
        event.preventDefault();
        if (stepTabSearchResultTab(event.key === "ArrowRight" ? 1 : -1)) {
          focusCurrentTabSearchResult();
        }
      }
    });

    els.docSearch.addEventListener("input", () => {
      clearRailTabSelection();
      renderRail();
    });
    els.docSearch.addEventListener("keydown", (event) => {
      if (isImeKey(event)) return;
      if (event.key === "Escape" && els.docSearch.value) {
        event.preventDefault();
        event.stopPropagation();
        els.docSearch.value = "";
        renderRail();
      }
    });

    els.renameInput.addEventListener("keydown", (event) => {
      if (event.key !== "Enter" || isImeKey(event)) return;

      event.preventDefault();
      const title = els.renameInput.value.trim();
      if (!title) {
        els.renameInput.setCustomValidity("名前を入力してください");
        els.renameInput.reportValidity();
        return;
      }

      els.renameInput.setCustomValidity("");
      els.renameDialog.close("ok");
    });

    els.renameInput.addEventListener("input", () => {
      els.renameInput.setCustomValidity("");
    });
    els.renameForm.addEventListener("submit", (event) => {
      if (els.renameInput.value.trim()) return;
      event.preventDefault();
      els.renameInput.setCustomValidity("名前を入力してください");
      els.renameInput.reportValidity();
    });

    els.docTitle.addEventListener("focus", () => {
      titleEditStart = getActiveDoc()?.title ?? "";
    });

    els.docTitle.addEventListener("input", () => {
      const doc = getActiveDoc();
      if (!doc) return;

      doc.title = els.docTitle.value;
      doc.updatedAt = now();
      revision += 1;
      refreshRailAfterRename(doc);
      scheduleSave();
    });

    els.docTitle.addEventListener("keydown", (event) => {
      if (isImeKey(event)) return;
      if (event.key === "Enter") {
        event.preventDefault();
        els.docTitle.blur();
        requestAnimationFrame(() => editor?.focus());
        return;
      }

      if (event.key === "Escape") {
        event.preventDefault();
        const doc = getActiveDoc();
        if (doc) {
          doc.title = titleEditStart;
          els.docTitle.value = titleEditStart;
          refreshRailAfterRename(doc);
          revision += 1;
          scheduleSave();
        }
        els.docTitle.blur();
      }
    });

    els.docTitle.addEventListener("blur", () => {
      const doc = getActiveDoc();
      if (!doc) return;

      const title = els.docTitle.value.trim() || DEFAULT_DOC_TITLE;
      if (title !== doc.title || els.docTitle.value !== title) {
        doc.title = title;
        els.docTitle.value = title;
        doc.updatedAt = now();
        revision += 1;
        refreshRailAfterRename(doc);
        scheduleSave();
      }
    });

    els.tabs.addEventListener("keydown", handleTabListKeydown);
    els.tabs.addEventListener("wheel", handleTabWheel, { passive: false });
    new ResizeObserver(revealActiveTab).observe(els.tabs);
    els.tabs.addEventListener("pointerdown", handleTabPointerDown);
    els.tabs.addEventListener("pointermove", handleTabPointerMove, {
      passive: false,
    });
    els.tabs.addEventListener("pointerup", handleTabPointerUp);
    els.tabs.addEventListener("pointercancel", handleTabPointerCancel);

    document.addEventListener("pointerdown", () => { suppressRailClick = false; }, true);
    els.docList.addEventListener("pointerdown", handleRailPointerDown);
    document.addEventListener("pointermove", handleRailPointerMove);
    document.addEventListener("pointerup", handleRailPointerUp);
    document.addEventListener("pointercancel", cancelRailPointer);
    els.docList.addEventListener("lostpointercapture", cancelRailPointer);
    window.addEventListener("blur", () => cancelRailPointer());
    document.addEventListener("keydown", (event) => {
      if (event.key !== "Escape" || !railDrag) return;
      event.preventDefault();
      event.stopPropagation();
      cancelRailPointer();
    }, true);
    els.docList.addEventListener("click", (event) => {
      if (!suppressRailClick || event.detail === 0) return;
      suppressRailClick = false;
      event.preventDefault();
      event.stopPropagation();
    }, true);
    document.addEventListener("pointermove", () => els.docList.classList.remove("rail-drop-settled"));
    els.contextMenu.addEventListener("keydown", handleMenuKeydown);

    els.confirmDialog.addEventListener("close", handleConfirmClose);
    els.renameDialog.addEventListener("close", handleRenameClose);

    els.snackbarAction.addEventListener("click", () => {
      const handler = snackbarActionHandler;
      hideSnackbar();
      handler?.();
    });

    document.addEventListener("click", (event) => {
      const target = event.target;
      if (!(target instanceof Element)) return;
      const close = target.closest("[data-close]");
      if (close) close.closest("dialog")?.close();
    });

    els.editorHost.addEventListener("paste", handleImagePaste, true);
    els.editorHost.addEventListener("dragover", (event) => {
      const types = event.dataTransfer?.types ?? [];
      if (readOnlyMode || !types.some((type) =>
        ["Files", "text/html", "text/uri-list", "text/plain", "DownloadURL"].includes(type))) return;
      event.preventDefault();
    }, true);
    els.editorHost.addEventListener("drop", handleImageDrop, true);

    els.imagePreviewDialog.addEventListener("click", (event) => {
      if (event.target === els.imagePreviewDialog) {
        closeImagePreview();
      }
    });
    els.imagePreviewClose.addEventListener("click", closeImagePreview);
    els.imagePreviewDialog.addEventListener("cancel", (event) => {
      event.preventDefault();
      closeImagePreview();
    });

    els.imagePreviewDialog.addEventListener("close", () => {
      cancelImagePreviewExit?.();
      cancelImagePreviewExit = null;
      delete els.imagePreviewDialog.dataset.imageMotion;
      els.imagePreviewImage.removeAttribute("src");
      const opener = imagePreviewOpener;
      imagePreviewOpener = null;
      if (!opener || readOnlyMode || !editor || editor.getModel() !== opener.model) return;
      const preview = els.editorHost.querySelector(
        `[data-image-key="${CSS.escape(opener.key)}"] .note-image-preview`
      );
      if (preview) preview.focus({ preventScroll: true });
      else editor.focus();
    });

    els.loadErrorReload.addEventListener("click", () => location.reload());
    els.saveExport.addEventListener("click", exportActiveTab);
    els.vaultReconnect.addEventListener("click", () => {
      runInBackground(reconnectVault(), "editor.vault");
    });

    // 保存できていない変更があるまま閉じようとしたら、ブラウザの確認を出す。
    // 閉じずに戻れば、画面下部の書き出しボタンで控えを取れる
    window.addEventListener("beforeunload", (event) => {
      captureActiveContent();
      if (revision !== savedRevision && !saveInFlight) {
        runInBackground(saveNow(), "editor.save");
      }
      const unsaved = revision !== savedRevision;
      if (unsaved && (lastSaveError !== null || saveBlocked)) {
        event.preventDefault();
      }
    });


    els.locationForm?.addEventListener("change", updateLocationFields);
    els.locationForm?.addEventListener("input", updateLocationFields);
    els.locationForm?.addEventListener("submit", (event) => {
      runInBackground(applyLocation(event), "editor.vault");
    });
    els.locationDialog?.addEventListener("close", resetLocationConfirm);

    document.addEventListener("keydown", handleGlobalKeydown);
    document.addEventListener("keydown", handleFindShortcut, true);
    document.addEventListener("keydown", handleRedoShortcut, true);

    document.addEventListener("visibilitychange", () => {
      if (document.visibilityState === "hidden" && revision !== savedRevision) {
        runInBackground(saveNow(), "editor.save");
      }
      if (document.visibilityState === "visible") retryVaultNow();
    });
    window.addEventListener("online", retryVaultNow);

    window.addEventListener("pagehide", (event) => {
      captureActiveContent();
      if (revision !== savedRevision) runInBackground(saveNow(), "editor.save");

      if (event.persisted) return;
      for (const url of imageObjectUrls.values()) {
        URL.revokeObjectURL(url);
      }
      imageObjectUrls.clear();
    });

    compactQuery.addEventListener("change", () => {
      if (!compactQuery.matches) {
        closeDrawer({ restoreFocus: false });
      } else if (
        getActiveDoc() &&
        els.docRail.contains(document.activeElement)
      ) {
        requestAnimationFrame(() => els.toggleRail.focus());
      }
      applyRailLayout();
      applyView();
    });

    darkQuery.addEventListener("change", applyAppearance);
  }

  // ⌘F / Ctrl+F でヘッダーのタブ検索を切り替える
  function handleFindShortcut(event) {
    if (event.defaultPrevented || event.isComposing) return;
    if (!(event.metaKey || event.ctrlKey) || event.altKey || event.shiftKey) {
      return;
    }
    if (event.key.toLowerCase() !== "f") return;
    if (anyDialogOpen() || !els.contextMenu.hidden) return;
    if (!getActiveDoc() || els.docLayout.hidden) return;

    event.preventDefault();
    event.stopPropagation();
    if (event.repeat) return;

    if (compactQuery.matches && isDrawerOpen()) {
      closeDrawer({ restoreFocus: false });
    }
    const opening = els.tabSearch.inert;
    setTabSearchOpen(opening, { restoreFocus: !editor });
    if (!opening) editor?.focus();
  }

  // Chrome のメニューに奪われない範囲で ⌘Y / Ctrl+Y をやり直しに割り当てる
  function handleRedoShortcut(event) {
    if (event.defaultPrevented || event.isComposing) return;
    if (!(event.metaKey || event.ctrlKey) || event.altKey || event.shiftKey) {
      return;
    }
    if (event.key.toLowerCase() !== "y") return;

    const target = event.target;
    const inEditor =
      target instanceof Element && Boolean(target.closest(".monaco-editor"));
    if (!inEditor || !editor) return;

    event.preventDefault();
    event.stopPropagation();
    editor.trigger("yaml-notes", "redo", null);
  }

  function handleGlobalKeydown(event) {
    if (event.defaultPrevented) return;
    if (isImeKey(event)) return;

    const target = event.target;
    const inEditor =
      target instanceof Element && Boolean(target.closest(".monaco-editor"));
    const inField =
      target instanceof Element &&
      Boolean(
        target.closest(
          'input, textarea, select, [contenteditable="true"]'
        )
      );

    if (
      (event.metaKey || event.ctrlKey) &&
      !event.altKey &&
      !event.shiftKey &&
      event.key.toLowerCase() === "s"
    ) {
      event.preventDefault();
      runInBackground(saveNow(), "editor.save");
      return;
    }

    if (anyDialogOpen()) return;
    if (!els.contextMenu.hidden) return;

    if (
      (event.metaKey || event.ctrlKey) &&
      !event.altKey &&
      !event.shiftKey &&
      event.key.toLowerCase() === "a" &&
      target instanceof Element &&
      els.docList.contains(target)
    ) {
      const rows = railTabRows();
      if (rows.length > 0) {
        event.preventDefault();
        railTabSelection.clear();
        for (const row of rows) railTabSelection.add(row.dataset.tabId);
        railSelectionAnchor = rows[0].dataset.tabId;
        applyRailTabSelection();
      }
      return;
    }

    if (
      event.key === "Escape" &&
      railTabSelection.size > 0 &&
      !inEditor &&
      !inField
    ) {
      event.preventDefault();
      clearRailTabSelection();
      return;
    }

    if (event.key === "Escape" && isDrawerOpen()) {
      event.preventDefault();
      closeDrawer();
      return;
    }

    if (
      (event.metaKey || event.ctrlKey) &&
      !event.altKey &&
      !event.shiftKey &&
      event.key.toLowerCase() === "b"
    ) {
      event.preventDefault();
      toggleRailPanel();
      return;
    }

    if (
      !isDrawerOpen() &&
      event.altKey &&
      !event.metaKey &&
      !event.ctrlKey &&
      !event.shiftKey
    ) {
      const match = /^Digit([1-9])$/.exec(event.code);
      if (match) {
        const doc = getActiveDoc();
        if (!doc) return;
        const tab = doc.tabs[Number(match[1]) - 1];
        if (tab) {
          event.preventDefault();
          setActiveTab(tab.id);
        }
        return;
      }
    }

    if (
      event.key === "?" &&
      !event.metaKey &&
      !event.ctrlKey &&
      !event.altKey
    ) {
      if (inEditor || inField) return;
      event.preventDefault();
      openHelp();
      return;
    }

    if (
      event.key === "/" &&
      !event.metaKey &&
      !event.ctrlKey &&
      !event.altKey
    ) {
      if (inEditor || inField) return;
      event.preventDefault();

      if (compactQuery.matches) {
        openDrawer();
      } else if (railCollapsed) {
        setRailCollapsed(false);
      }

      requestAnimationFrame(() => {
        els.docSearch.focus();
        els.docSearch.select();
      });
    }
  }

  /* ---------- Init ---------- */

  function updateVersion() {
    const version = globalThis.chrome?.runtime?.getManifest?.().version;
    els.appVersion.textContent = version ? `Sympl v${version}` : "開発版";
  }

  function applyInitialView() {
    if (state.activeDocumentId) {
      const doc = getActiveDoc();
      if (doc) {
        ensureActiveTab(doc);
        return;
      }
    }

    if (!compactQuery.matches && state.documents.length > 0) {
      state.activeDocumentId = state.documents[0].id;
    }
  }

  /* ---------- Surface (tab / side panel) and single-writer lock ---------- */

  let readOnlyMode = false;
  let stateLoaded = false;
  let editorLock = null;
  let currentTabId = null;
  const hasRuntime = typeof chrome !== "undefined" && Boolean(chrome.runtime?.id);

  async function detectSurface() {
    let surface = "tab";
    try {
      if (typeof chrome !== "undefined" && chrome.tabs?.getCurrent) {
        const tab = await chrome.tabs.getCurrent();
        if (tab) currentTabId = tab.id ?? null;
        else if (hasRuntime) surface = "panel";
      }
    } catch (error) {
      NT.reportError(error, { boundary: "editor.surface", level: "debug" });
    }
    document.documentElement.dataset.surface = surface;
    els.openInTab.hidden = !(surface === "panel" && hasRuntime);
  }

  async function openInTab() {
    try {
      captureActiveContent();
      // 開いている書類・タブの切り替えも保存に含めるため、必ず書き込む
      revision += 1;
      await saveNow();
      if (revision !== savedRevision || lastSaveError !== null) {
        showSnackbar("保存できなかったため、タブで開けません。", "", null, 6000);
        return;
      }
      const response = await chrome.runtime.sendMessage({
        type: "sympl:open-in-tab",
      });
      if (response && response.ok === false) {
        throw new Error("sympl:open-in-tab failed");
      }
      window.close();
    } catch (error) {
      NT.reportError(error, { boundary: "editor.surface" });
      showSnackbar("タブで開けませんでした。", "", null, 6000);
    }
  }

  function enterReadOnly() {
    if (readOnlyMode) return;
    readOnlyMode = true;
    finishImageRemoval?.();
    cancelImageResize?.();
    saveBlocked = true;
    endRailDrag();
    clearTimeout(saveTimer);
    saveTimer = null;
    clearTimeout(vaultReloadTimer);
    vaultReloadTimer = null;
    remotePending = false;
    closeDrawer({ restoreFocus: false });
    closeMenu({ restoreFocus: false });
    for (const dialog of document.querySelectorAll("dialog[open]")) {
      if (dialog !== els.lockDialog) dialog.close();
    }
    editor?.updateOptions({ readOnly: true });
    els.docTitle.readOnly = true;
    if (!els.lockDialog.open) els.lockDialog.showModal();
    els.lockReload.focus();
  }

  async function releaseForNewerInstance() {
    // 読み込み前（state が空）に保存すると、保存済みの内容を消しかねない
    if (stateLoaded && loadError === null) {
      captureActiveContent();
      // 保存中ならその完了を待ち、続けて最新の内容をもう一度書く
      await saveNow();
    }
    enterReadOnly();
  }

  function bindLockUi() {
    els.lockReload.addEventListener("click", () => location.reload());
    // Esc で閉じさせない（閉じると読み取り専用のまま編集できてしまう）
    els.lockDialog.addEventListener("cancel", (event) => event.preventDefault());
    els.openInTab.addEventListener("click", () => {
      runInBackground(openInTab(), "editor.surface");
    });
    if (hasRuntime && chrome.runtime.onMessage) {
      chrome.runtime.onMessage.addListener((message) => {
        if (
          message?.type === "sympl:take-over" &&
          document.documentElement.dataset.surface === "tab" &&
          currentTabId !== null &&
          message.tabId === currentTabId &&
          readOnlyMode
        ) {
          location.reload();
        }
      });
    }
  }

  async function init() {
    // ショートカットの表記を OS に合わせる（macOS は ⌘⇧Z、Windows / Linux は Ctrl+Shift+Z）
    NT.ui.applyKeyLabels(document);
    updateVersion();
    await detectSurface();
    bindLockUi();

    const lockApi = NT.editorLock;
    if (lockApi?.create) {
      editorLock = lockApi.create({
        onRelease: releaseForNewerInstance,
        onLost: enterReadOnly,
      });
      await editorLock.acquire();
    }
    vaultClient?.onChange(handleVaultChanged);
    state = await loadState();
    stateLoaded = true;
    applyInitialView();

    if (vaultMode) {
      updateVaultStatus(vaultReachableAtStart ? "vault" : "error");
      if (remotePending) handleVaultChanged();
      vaultClient?.onStatus(({ available, root }) => {
        if (!vaultMode) return;
        if (available) {
          vaultRoot = root || vaultRoot;
          updateVaultStatus("vault");
        } else {
          updateVaultStatus("error");
        }
      });
    } else {
      updateVaultStatus("local");
    }

    if (loadError !== null) {
      saveBlocked = true;
      setSaveStatus("error");
      els.newDoc.disabled = true;
      els.emptyNewDoc.disabled = true;
    }

    bindStaticEvents();
    renderRail();
    renderWorkspace();
    applyView();
    startVaultSync();

    if (vaultImported) {
      showSnackbar(
        "このブラウザのノートをフォルダに移しました。",
        "",
        null,
        9000
      );
    }

    if (vaultRecoveredTabs.length > 0) {
      showRecoveredTabs(vaultRecoveredTabs.length);
      scheduleSave();
    }

    if (loadError !== null) {
      els.loadErrorReload.focus();
    }

    try {
      const loaded = await loadMonaco();
      monaco = loaded.monaco;
      defineThemes();
      createEditor();
      // エディタ生成後に言語設定を入れる（生成時に初期化されるため）
      registerYamlLanguage(loaded.yaml);
      els.editorLoading.hidden = true;
      els.editorError.hidden = true;
      syncEditorToActiveTab({ focus: false });
      renderWorkspace();
      applyView();

      if (getActiveDoc()) {
        requestAnimationFrame(() => editor?.focus());
      }
    } catch (error) {
      NT.reportError(error, { boundary: "editor.monaco" });
      monaco = null;
      editor = null;
      els.editorLoading.hidden = true;
      els.editorError.hidden = false;
      // 編集できない状態なので、次にできる操作（再読み込み）へフォーカスを移す
      els.reloadPage.focus();
    }
  }

  runInBackground(init(), "editor.init");
})();
