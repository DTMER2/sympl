/* global jsyaml */
"use strict";

(() => {
  const VALIDATION_OWNER = "yaml-notes";
  const YAML_LANGUAGE_ID = "yaml-notes";
  const RAIL_PREF_KEY = "yamlNotes.railCollapsed";
  const DRAWER_PREF_KEY = "yamlNotes.drawerOpen";
  // 編集が止まってから保存するまでの時間。Vault 同期と打鍵がぶつからないよう長めにとる
  const SAVE_DELAY = 10000;
  const VALIDATION_DELAY = 320;
  const { t } = NT.i18n;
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
    editModeRow: $("edit-mode-row"),
    editMode: $("edit-mode"),
    openSettings: $("open-settings"),
    docLayout: $("doc-layout"),
    noDoc: $("no-doc"),
    noDocTitle: $("no-doc-title"),
    noDocText: $("no-doc-text"),
    emptyNewDocLabel: $("empty-new-doc-label"),
    toggleRail: $("toggle-rail"),
    drawerClose: $("drawer-close"),
    drawerScrim: $("drawer-scrim"),
    workspace: $("workspace"),
    docTitle: $("doc-title"),
    saveStatus: $("save-status"),
    saveAnnouncement: $("save-announcement"),
    saveDetails: $("save-details"),
    saveDetailsState: $("save-details-state"),
    saveDetailsChange: $("save-details-change"),
    saveDetailsAi: $("save-details-ai"),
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
    problems: $("problems"),
    problemsButton: $("problems-button"),
    problemsCount: $("problems-count"),
    problemsPanel: $("problems-panel"),
    problemsEmpty: $("problems-empty"),
    problemsList: $("problems-list"),
    snackbar: $("snackbar"),
    snackbarText: $("snackbar-text"),
    snackbarAction: $("snackbar-action"),
    contextMenu: $("context-menu"),
    confirmDialog: $("confirm-dialog"),
    confirmText: $("confirm-text"),
    renameDialog: $("rename-dialog"),
    renameTitle: $("rename-title"),
    renameLabel: $("rename-label"),
    renameInput: $("rename-input"),
    helpDialog: $("help-dialog"),
  };

  const compactQuery = window.matchMedia("(max-width: 839px)");
  const darkQuery = window.matchMedia("(prefers-color-scheme: dark)");
  const relativeFormatter = new Intl.RelativeTimeFormat(t("locale.short"), {
    numeric: "auto",
  });
  const wordSegmenter = new Intl.Segmenter(t("locale.short"), { granularity: "word" });
  const uiFont = getComputedStyle(document.documentElement)
    .getPropertyValue("--font-ui")
    .replace(/\s+/g, " ")
    .trim();

  // ---------- 状態（可変の変数はここにまとめる） ----------

  // 編集中のノート
  let state = { documents: [], activeDocumentId: null };
  let monaco = null;
  let editor = null;
  let yamlModuleRef = null;

  const models = new Map();
  const viewStates = new Map();

  let currentModelTabId = null;
  let revision = 0;
  let savedRevision = 0;
  let lastDeletedTab = null;
  let pendingDeleteDocId = null;
  let pendingRename = null;
  let menuToggledOff = null;
  let titleEditStart = "";
  let tabDrag = null;
  let suppressTabClick = false;
  let menuReturnFocus = null;

  // タイマー・通知
  let saveTimer = null;
  let validationTimer = null;
  // 今のタブの YAML のエラー。[{ line, column, message }]。null は検証できない（Monaco の読み込み前）
  let problems = null;
  let snackbarTimer = null;
  let snackbarActionHandler = null;
  let deleteUndoTimer = null;

  // 保存
  let saveInFlight = false;
  let saveRequested = false;
  let saveWaiters = [];
  // 読み込み・保存の失敗（AppError）。null なら正常
  let loadError = null;
  let lastSaveError = null;
  let saveBlocked = false;
  let saveRetryPaused = false;

  // 画面
  let railCollapsed = false;
  let preferredDrawerOpen = false;

  // フォルダとの同期
  const vaultClient = globalThis.YamlNotesVault;
  let vaultMode = false;
  let vaultRoot = "";
  let vaultHashes = {};
  let vaultDocIds = [];
  let vaultImported = false;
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
  // 保存先を切り替えているあいだは、変更の知らせで読み込み直さない。
  // 切り替えるたびに数を進め、切り替えをまたいだ読み込みの結果を捨てる
  let vaultLocationChanging = false;
  let vaultLocationRevision = 0;

  // 面（タブ / サイドパネル）と書き込みロック
  let readOnlyMode = false;
  // 閲覧モード（Android 版だけ）。本文を書き換えられず、触ってもキーボードが出ない。
  // 保存は止めない（readOnlyMode とは別物）。起動するたびに閲覧モードから始める
  const viewModeAvailable = Boolean(globalThis.SymplHost);
  let viewMode = viewModeAvailable;
  let stateLoaded = false;
  let editorLock = null;
  let currentTabId = null;
  const hasRuntime = typeof chrome !== "undefined" && Boolean(chrome.runtime?.id);

  // タブ横断検索（ui/tab-search.js）
  // 設定（入力の自動変換）。値は chrome.storage.local、画面は ui/settings.js
  const settings = NT.settingsUi.create({
    reportError: NT.reportError,
    vault: { status: vaultConnectionStatus, check: checkVaultConnection },
  });

  // ドロワーのタブのドラッグと複数選択（ui/rail-drag.js）
  const railDrag = NT.railDrag.create({
    list: els.docList,
    isBlocked: () => readOnlyMode || saveBlocked,
    moveTabs: (tabIds, docId, beforeTabId) => moveRailTabs(tabIds, docId, beforeTabId),
  });

  const tabSearch = NT.tabSearch.create({
    getActiveDoc: () => getActiveDoc(),
    getActiveTab: () => getActiveTab(),
    setActiveTab: (tabId, options) => setActiveTab(tabId, options),
    getEditor: () => editor,
    getMonaco: () => monaco,
    getModel: (tabId) => models.get(tabId),
    isImeKey: (event) => isImeKey(event),
    isFindBlocked: () =>
      anyDialogOpen() || !els.contextMenu.hidden ||
      !getActiveDoc() || els.docLayout.hidden,
    closeDrawerForFind: () => {
      if (compactQuery.matches && isDrawerOpen()) {
        closeDrawer({ restoreFocus: false });
      }
    },
  });

  try {
    railCollapsed =
      globalThis.localStorage?.getItem(RAIL_PREF_KEY) === "1";
    preferredDrawerOpen =
      globalThis.localStorage?.getItem(DRAWER_PREF_KEY) === "1";
  } catch (error) {
    // 設定を読めなくても初期状態で動作する
    NT.reportError(error, { boundary: "editor.prefs", level: "warn" });
  }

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

  // Monaco 内部の想定内キャンセル（単語ハイライトの破棄など）は報告しない。
  NT.installGlobalHandlers(window, "editor", { ignore: NT.isMonacoCancellation });
  NT.onError(handleReportedError);

  function exportActiveTab() {
    captureActiveContent();
    const doc = getActiveDoc();
    const tab = getActiveTab(doc);
    if (!tab) {
      showSnackbar(t("save.exportNothing"));
      return;
    }
    NT.ui.downloadText(NT.ui.exportFilename(doc.title, tab.title), tab.content);
    showSnackbar(t("save.exported", { title: tab.title }));
  }

  // 設定の「AI と連携する」に出す、フォルダとのつながり
  function vaultConnectionStatus() {
    if (!vaultMode) return { mode: "local", root: "" };
    return { mode: els.vaultStatus.dataset.state === "vault" ? "vault" : "error", root: vaultRoot };
  }

  // 設定の「接続を確かめる」。npx sympl-host setup のあとに押す。Chrome は接続のたびに
  // 登録を読み直すので、拡張を入れ直さなくてもつながる。フォルダを使っていなかったなら、
  // つながったあと画面を読み込み直して、起動の手順（ブラウザのノートをフォルダへ移すなど）を通す
  async function checkVaultConnection() {
    if (!vaultClient) {
      return { ok: false, error: new Error(t("app.surfaceNoHost")) };
    }
    if (vaultMode) {
      const result = await reconnectVault({ quiet: true });
      return result?.ok ? { ok: true, root: vaultRoot } : { ok: false, error: result?.error };
    }
    const result = await vaultClient.reconnect();
    if (!result.ok) return { ok: false, error: result.error };
    // 書きかけをブラウザに書いてから読み込み直す
    if (saveTimer) await saveNow();
    setTimeout(() => location.reload(), 1500);
    return { ok: true, root: result.value?.root || "", reload: true };
  }

  // quiet: 自動の再試行。失敗しても知らせず、次の再試行を予約する
  // Returns { ok, error }（ほかの画面が編集中なら何もしない）
  async function reconnectVault({ quiet = false } = {}) {
    if (!vaultClient || readOnlyMode) return null;
    clearTimeout(vaultRetryTimer);
    vaultRetryTimer = null;
    els.vaultReconnect.disabled = true;
    try {
      const result = await vaultClient.reconnect();
      if (!result.ok) {
        NT.reportError(result.error, { boundary: "editor.vault", level: quiet ? "debug" : "warn" });
        updateVaultStatus("error");
        scheduleVaultRetry();
        return { ok: false, error: result.error };
      }
      vaultRoot = result.value?.root || vaultRoot;
      vaultMode = true;
      vaultRetryAttempt = 0;
      updateVaultStatus("vault");
      if (!quiet) showSnackbar(t("save.reconnected"));
      // 控えにだけある変更を、いつもの突き合わせ（競合コピー）を通して送る
      if (vaultDirty || lastSaveError !== null || revision !== savedRevision) {
        await saveNow();
      }
      // つながらない間に AI などがフォルダに足したものを読み込む
      if (!vaultDirty && revision === savedRevision) await reloadFromVault();
      return { ok: true };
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

  function relativeTime(timestamp) {
    const diff = timestamp - now();
    const absolute = Math.abs(diff);

    if (absolute < 60_000) return t("time.justNow");
    if (absolute < 3_600_000) {
      return relativeFormatter.format(Math.round(diff / 60_000), "minute");
    }
    if (absolute < 86_400_000) {
      return relativeFormatter.format(Math.round(diff / 3_600_000), "hour");
    }
    if (absolute < 2_592_000_000) {
      return relativeFormatter.format(Math.round(diff / 86_400_000), "day");
    }

    return new Intl.DateTimeFormat(t("locale.intl"), {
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
    while (titles.has(t("tab.defaultTitle", { number: index }))) index += 1;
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
      if (hello.ok) {
        const loadedResult = await vaultClient.load();
        if (!loadedResult.ok) throw loadedResult.error;
        const loaded = loadedResult.value;
        vault = {
          state: normalizeState(loaded?.state),
          hashes: loaded?.hashes || {},
          docIds: loaded?.baseDocIds || [],
          root: hello.value.root || "",
        };
      } else if (record) {
        // 使っていたフォルダにつながらない。控えを開いて、再試行を続ける
        NT.reportError(hello.error, { boundary: "editor.vault", level: "warn" });
      } else {
        // sympl-host は任意の機能。使ったことがなければ異常ではないので報告しない
        console.info("Sympl: Vault is not available", hello.error?.message || "");
      }
    } catch (error) {
      NT.reportError(error, { boundary: "editor.vault", level: "warn" });
    }

    const plan = NT.vaultSync.planStartup({ vault, mirror, record });
    if (plan.use === "browser") return mirror;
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
        t("save.localNotMoved"),
        "",
        null,
        15000
      );
    }
    if (vault) loadError = null;

    if (plan.use === "import") {
      try {
        const importedResult = await vaultClient.importState(mirror);
        if (!importedResult.ok) throw importedResult.error;
        const imported = importedResult.value;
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
    return plan.use === "vault" ? NT.vaultSync.keepLocalSelection(vault.state, mirror) : mirror;
  }

  // stateName: local（ブラウザの中）/ vault（PC のフォルダ）/ error（フォルダに接続できない）
  function updateVaultStatus(stateName = vaultMode ? "vault" : "local") {
    els.vaultStatus.dataset.state = stateName;
    els.saveStatus.dataset.vault = stateName;
    renderSaveStatus();
    settings.refreshConnection();
  }

  /* ---------- 保存先（iCloud Drive など） ---------- */

  const locationDialog = NT.locationDialog.create({
    vaultClient,
    isReadOnly: () => readOnlyMode,
    isVaultUsable: () => vaultMode || vaultClient?.isAvailable?.(),
    holdVaultWatch,
    releaseVaultWatch,
    prepareLocationSwitch,
    adoptLocation,
    runInBackground,
    showSnackbar,
    showErrorSnackbar,
  });

  // 切り替え中に旧 Vault の変更通知で読み込み直さない
  function holdVaultWatch() {
    vaultLocationChanging = true;
    vaultLocationRevision += 1;
    clearTimeout(vaultReloadTimer);
    vaultReloadTimer = null;
  }

  // 切り替えが終わった（失敗も含む）。そのあいだに来た知らせがあれば読み込み直す
  function releaseVaultWatch() {
    vaultLocationChanging = false;
    if (remotePending) handleVaultChanged();
  }

  // 今のノートをフォルダへ送る。送れていない変更が残るなら false
  async function prepareLocationSwitch() {
    captureActiveContent();
    if (revision !== savedRevision || vaultDirty) {
      await saveNow();
      // ブラウザに控えただけ（未同期）の変更も、今のフォルダに送れてから切り替える。
      // 切り替えると、写しは新しい保存先の内容で置き換わるため
      if (revision !== savedRevision || vaultDirty) return false;
    }
    return true;
  }

  /* 新しい保存先を読み込む。空なら、いまのノートを取り込む。
   * 保存先に既にノートがある場合は、ホストが CONFLICT を返して切り替えを止める。 */
  async function adoptLocation(info) {
    vaultRoot = info?.root || vaultRoot;
    vaultMode = true;

    const loadedResult = await vaultClient.load();
    if (!loadedResult.ok) throw loadedResult.error;
    const loaded = loadedResult.value;
    let next = normalizeState(loaded?.state);
    let hashes = loaded?.hashes || {};
    let docIds = loaded?.baseDocIds || [];

    if (next.documents.length === 0 && state.documents.length > 0) {
      const importedResult = await vaultClient.importState(state);
      if (!importedResult.ok) throw importedResult.error;
      const imported = importedResult.value;
      next = normalizeState(imported?.state);
      hashes = imported?.hashes || {};
      docIds = imported?.baseDocIds || [];
    }

    adoptVaultState(next, hashes, docIds);
    updateVaultStatus("vault");
  }

  /* 読み込んだ状態を画面へ反映する。保存先の切り替えと外部変更の
   * 再読み込みで同じ処理を使う。preserveTabs: 外部変更の読み込み直しでは、
   * どのタブを開いていたかはこの画面のものを残す（フォルダの値は古いことがある） */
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
      state.activeDocumentId = sortedDocuments()[0]?.id ?? null;
    }

    const activeDoc = getActiveDoc();
    if (activeDoc) ensureActiveTab(activeDoc);

    revision += 1;
    savedRevision = revision;
    vaultDirty = false;
    renderRail({ immediate: !preserveTabs });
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

  // フォルダへの保存結果をノートに反映する。state と vaultHashes の更新は
  // NT.vaultSync.applySaveResult が行い、ここではモデルと画面に反映する。
  // submitted: 送ったときの内容。送ったあとに打った分を上書き・削除しない
  function applyVaultSaveResult(result, submitted) {
    const effects = NT.vaultSync.applySaveResult(state, vaultHashes, result, {
      createId,
      now,
      submitted,
    });

    const disposed = new Set(effects.disposedTabIds);
    for (const tabId of disposed) disposeTabModel(tabId);
    // 同じ結果で更新後に消えたタブはモデルを破棄済みなので入れない
    for (const tabId of effects.contentChanged) {
      if (disposed.has(tabId)) continue;
      const model = models.get(tabId);
      if (!model || model.isDisposed()) continue;
      const tab = findTabById(tabId)?.tab;
      if (!tab) continue;
      replaceModelValue(model, tab.content);
      if (editor?.getModel() === model) {
        scheduleValidation(model);
        imageZones.schedule();
      }
    }

    if (effects.changed) {
      revision += 1;
      renderRail();
      renderWorkspace();
      applyView();
      if (effects.conflictCount > 0) {
        showSnackbar(
          t("save.conflictCopied"),
          "",
          null,
          9000
        );
      }
    }

    return effects.changed;
  }

  // 読み込み直してよいとき: フォルダに送っていない変更がなく、保存先の切り替え中でもない
  function canReloadFromVault() {
    return vaultMode && stateLoaded && !readOnlyMode && !vaultLocationChanging &&
      !vaultLoadInProgress && !vaultDirty && !saveInFlight && revision === savedRevision;
  }

  async function reloadFromVault() {
    if (!canReloadFromVault()) return;

    vaultLoadInProgress = true;
    remotePending = false;
    const startRevision = revision;
    const locationRevision = vaultLocationRevision;
    try {
      const loadedResult = await vaultClient.load();
      // 待つあいだに保存先が変わっていたら、古いフォルダの内容は使わない
      if (locationRevision !== vaultLocationRevision || readOnlyMode) return;
      if (!loadedResult.ok) throw loadedResult.error;
      const loaded = loadedResult.value;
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
    } catch (error) {
      if (locationRevision !== vaultLocationRevision || readOnlyMode) return;
      NT.reportError(error, { boundary: "editor.vault", level: "warn" });
      updateVaultStatus("error");
    } finally {
      vaultLoadInProgress = false;
      // 読み込みのあいだに来た知らせの分
      if (remotePending) handleVaultChanged();
    }
  }

  // フォルダの変更の知らせ。すぐ読み込み直せないときは remotePending に残し、
  // 保存・切り替え・読み込みが終わったところでもう一度ここへ来る
  function handleVaultChanged() {
    if (readOnlyMode) return;
    remotePending = true;
    if (!canReloadFromVault()) return;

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

  function sortedDocuments() {
    return [...state.documents].sort((a, b) => b.updatedAt - a.updatedAt);
  }

  function findTabById(tabId) {
    for (const doc of state.documents) {
      const tab = doc.tabs.find((candidate) => candidate.id === tabId);
      if (tab) return { doc, tab };
    }
    return null;
  }

  /* ---------- Pasted images (ui/image-zones.js) ---------- */

  const imageZones = NT.imageZones.create({
    getEditor: () => editor,
    getMonaco: () => monaco,
    getTabId: () => currentModelTabId,
    isReadOnly: () => readOnlyMode,
    host: els.editorHost,
    vaultClient,
    now,
    showSnackbar,
    icon,
    isImeKey,
    runInBackground,
  });

  /* ---------- Save ---------- */

  function setSaveStatus(statusName) {
    els.saveStatus.dataset.state = statusName;
    // 保存できない間は、内容を手元に控える手段を常に見せておく
    els.saveExport.hidden = !(statusName === "error" && loadError === null);
    renderSaveStatus();
  }

  function renderSaveStatus() {
    const labels = {
      saved: t("save.saved"),
      pending: t("save.pending"),
      saving: t("save.saving"),
      unsynced: t("save.unsynced"),
      error: t("save.error"),
    };
    const stateName = els.saveStatus.dataset.state;
    const connection = els.saveStatus.dataset.vault;
    // フォルダにつながらなくても、控えまで書けていれば「保存できません」ではない
    const indicatorState =
      stateName === "saved" && connection === "error" ? "unsynced" : stateName;
    els.saveStatus.dataset.save = indicatorState;
    els.vaultStatus.dataset.save = indicatorState;
    // フォルダに保存しているなら同期の矢印、ブラウザの中だけならフロッピーディスク
    const iconName = connection === "vault" || connection === "error" ? "sync" : "disk";
    els.saveStatus.dataset.icon = iconName;
    els.vaultStatus.dataset.icon = iconName;
    // 書き終えていても、フォルダとつながっていなければそれを伝える
    const label =
      connection === "error" && stateName === "saved"
        ? t("save.folderUnreachable")
        : labels[stateName];
    els.vaultStatusText.textContent = label;
    els.saveStatus.setAttribute("aria-label", label);
    els.saveStatus.title = label;
    if (els.saveAnnouncement.textContent !== label) {
      els.saveAnnouncement.textContent = label;
    }
    if (!els.saveDetails.open) return;
    els.saveDetailsState.textContent = label;
    els.saveDetailsLocation.textContent = vaultMode && vaultRoot ? vaultRoot : t("save.thisBrowser");
    els.saveDetailsError.textContent =
      lastSaveError?.message ||
      (vaultDirty
        ? t("save.keptInBrowser")
        : "");
    els.saveDetailsError.hidden = !els.saveDetailsError.textContent;
    els.vaultReconnect.hidden = connection !== "error";
    // 保存先を選べるのは sympl-host につながっているときだけ
    els.saveDetailsChange.hidden = connection !== "vault" || readOnlyMode;
    // ブラウザの中だけに保存しているときは、sympl-host の入れ方へ案内する
    els.saveDetailsAi.hidden = connection !== "local";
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

  async function saveToVault() {
    // 送ったときの内容を控える。保存を待つあいだに打った分は、結果で上書きしない
    const submitted = NT.vaultSync.submittedSnapshot(state, vaultHashes);
    // postMessage は呼び出した時点で直列化するので、state を直接渡せる
    const saveResult = await vaultClient.save(
      state,
      { ...submitted.hashes },
      [...vaultDocIds]
    );
    if (!saveResult.ok) throw saveResult.error;
    const result = saveResult.value;
    // エディタが知らないタブ（AI が追加したもの）の hash は base に
    // 含めない。含めると次の保存で「エディタが削除した」と誤判定される。
    // そういうタブがあれば、保存のあとで読み込み直して画面に出す
    const saved = NT.vaultSync.savedHashes(state, result?.hashes, submitted);
    vaultHashes = saved.hashes;
    if (saved.unknown) remotePending = true;
    applyVaultSaveResult(result, submitted);
    vaultDocIds = submitted.docIds;
    vaultDirty = false;
    vaultRetryAttempt = 0;
    clearTimeout(vaultRetryTimer);
    vaultRetryTimer = null;
    updateVaultStatus("vault");
    runInBackground(mirrorToBrowser(false), "editor.mirror");
  }

  async function saveToBrowser() {
    // 変わったドキュメントだけを書く。書き込む値はストアが複製する
    const result = await notesStore.save(state);
    if (!result.ok) throw result.error;
  }

  // 保存に失敗したときに未同期の控えとして残せたら true（呼び出し側は終える）
  async function keepUnsyncedCopy(error, snapshotRevision) {
    if (!vaultMode) return false;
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
      return true;
    } catch (mirrorError) {
      NT.reportError(mirrorError, { boundary: "editor.mirror", level: "warn" });
    }
    return false;
  }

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
          await saveToVault();
        } else {
          await saveToBrowser();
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
      if (await keepUnsyncedCopy(error, snapshotRevision)) return;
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
      // 保存のあいだに来たフォルダの変更の知らせの分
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
  const railRowAnimations = new Map();
  let renderedRailQuery;
  let railRenderPending = false;
  let railWasVisible = false;
  let railOpening;

  function railIsVisible() {
    return compactQuery.matches
      ? els.app.dataset.view !== "doc" || isDrawerOpen()
      : els.app.dataset.rail !== "closed";
  }

  function readRailRows() {
    const top = els.docList.getBoundingClientRect().top;
    const scroll = els.docList.scrollTop;
    return {
      query: railSearchText(els.docSearch.value),
      rows: new Map([...els.docList.children].filter((row) => row.dataset.railDocId)
        .map((row) => [row.dataset.railDocId, {
          row,
          top: row.getBoundingClientRect().top - top + scroll,
        }])),
    };
  }

  function cancelRailRowAnimations() {
    for (const animation of railRowAnimations.values()) animation.cancel();
    railRowAnimations.clear();
  }

  function animateRailOrder(previous, { resume = false } = {}) {
    const current = readRailRows();
    if (!previous || previous.query !== current.query) return;
    const oldOrder = [...previous.rows.keys()];
    const sameOrder = oldOrder.length === current.rows.size &&
      [...current.rows.keys()].every((id, index) => id === oldOrder[index]);
    if (sameOrder && !resume) return;

    const style = getComputedStyle(els.docList);
    const duration = parseFloat(style.getPropertyValue("--md-sys-motion-duration-short4"));
    if (!duration) return;
    const easing = style.getPropertyValue("--md-sys-motion-easing-emphasized-decelerate").trim();
    for (const [id, { row, top }] of current.rows) {
      const offset = (previous.rows.get(id)?.top ?? top) - top;
      if (Math.abs(offset) < 1) continue;
      const animation = row.animate([{ translate: `0 ${offset}px` }, { translate: "none" }], { duration, easing });
      railRowAnimations.set(row, animation);
      animation.finished.then(
        () => { if (railRowAnimations.get(row) === animation) railRowAnimations.delete(row); },
        () => {}
      );
    }
  }

  function updateRailOrderVisibility() {
    const visible = railIsVisible();
    if (railWasVisible === visible) return;
    railWasVisible = visible;
    if (visible) {
      waitForRailOpening();
      if (!railOpening && railRenderPending) renderRail();
    } else {
      railOpening = undefined;
      cancelRailRowAnimations();
    }
  }

  function waitForRailOpening() {
    // 開閉属性を変えた直後の CSS トランジションを取得する。
    els.docRail.getBoundingClientRect();
    const transition = els.docRail.getAnimations()
      .find((animation) => animation.transitionProperty === "transform");
    if (!transition) return;

    railOpening = transition;
    function applyPendingRows() {
      if (railOpening !== transition) return;
      railOpening = undefined;
      if (!railIsVisible() || !railRenderPending) return;
      renderRail();
      if (compactQuery.matches && isDrawerOpen() && !els.docRail.contains(document.activeElement)) {
        focusOpenedDrawer();
      }
    }
    transition.finished.then(applyPendingRows, applyPendingRows);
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
  function renderRail({ immediate = false } = {}) {
    if (!immediate && deferRailRender()) return;
    railRenderPending = false;
    els.docList.inert = false;
    return NT.ui.boundary("editor.rail", els.docList, renderRailContent, {
      onRetry: renderRail,
    });
  }

  function deferRailRender() {
    if (!els.docList.querySelector(".doc-item") || (railIsVisible() && !railOpening)) return false;
    if (railIsVisible() && els.docList.contains(document.activeElement)) {
      els.docSearch.focus({ preventScroll: true });
    }
    railRenderPending = true;
    els.docList.inert = true;
    return true;
  }

  function renderRailContent() {
    // 描き直すと掴んでいた行がなくなるので、ドラッグは元の並びで止める
    railDrag.cancel();
    railDrag.prune(new Set(state.documents.flatMap((doc) => doc.tabs.map((tab) => tab.id))));
    const visible = railWasVisible && railIsVisible();
    const query = railSearchText(els.docSearch.value);
    const previous = visible ? readRailRows() : null;
    if (previous) previous.query = renderedRailQuery;
    const resume = railRowAnimations.size > 0;
    cancelRailRowAnimations();
    const fragment = document.createDocumentFragment();
    const focused = railFocusWithin(els.docList);

    for (const doc of sortedDocuments()) {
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
      disclosure.setAttribute("aria-label", t("doc.tabsFor", { title: doc.title }));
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
      iconWrap.append(icon("notebook"));

      const name = document.createElement("span");
      name.className = "doc-name";
      const count = document.createElement("span");
      count.className = "doc-count";
      count.setAttribute("aria-hidden", "true");

      button.append(iconWrap, name, count);
      button.addEventListener("click", () => openDocument(doc.id));

      const menuButton = document.createElement("button");
      menuButton.type = "button";
      menuButton.className = "icon-btn doc-row-menu";
      menuButton.dataset.menuDocId = doc.id;
      menuButton.dataset.railFocus = `menu-${doc.id}`;
      menuButton.setAttribute("aria-haspopup", "menu");
      menuButton.setAttribute("aria-expanded", "false");
      menuButton.title = t("doc.actions");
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
    renderedRailQuery = query;
    restoreRailFocus(els.docList, focused);

    if (empty) {
      els.railEmpty.hidden = false;
      els.railEmpty.textContent =
        loadError !== null
          ? t("rail.loadFailed")
          : state.documents.length === 0
            ? t("rail.empty")
            : NT.ui.searchEmptyMessage(els.docSearch.value);
    } else {
      els.railEmpty.hidden = true;
    }
    if (visible) animateRailOrder(previous, { resume });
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
    const focused = railFocusWithin(list);
    const fragment = document.createDocumentFragment();
    const { tabs } = railSearchResult(doc, railSearchText(els.docSearch.value));
    for (const tab of tabs) {
      const item = document.createElement("li");
      item.className = "doc-tab-item";
      item.dataset.tabId = tab.id;
      const button = document.createElement("button");
      button.type = "button";
      button.className = "doc-row doc-tab-row";
      button.dataset.railFocus = `rail-tab-${doc.id}-${tab.id}`;
      if (state.activeDocumentId === doc.id && doc.activeTabId === tab.id) {
        button.setAttribute("aria-current", "page");
      }
      button.title = tab.title;
      const name = document.createElement("span");
      name.className = "doc-name";
      name.textContent = tab.title;
      button.append(icon("note"), name);
      // Shift / ⌘ / Ctrl を押してのクリックは選択（ui/rail-drag.js）、ただのクリックは開く
      button.addEventListener("click", (event) => {
        if (railDrag.handleClick(event, tab.id)) return;
        openDocument(doc.id, tab.id);
      });
      button.addEventListener("keydown", (event) => railDrag.handleKeydown(event, tab.id));
      railDrag.decorate(item, button, tab.id);

      // ドキュメントの行と同じ位置に ⋮。上のタブ列の ⋮ と同じ操作を、縦の並びで出す
      const menuButton = document.createElement("button");
      menuButton.type = "button";
      menuButton.className = "icon-btn doc-tab-menu";
      menuButton.dataset.railFocus = `rail-tab-menu-${doc.id}-${tab.id}`;
      menuButton.setAttribute("aria-haspopup", "menu");
      menuButton.setAttribute("aria-expanded", "false");
      menuButton.setAttribute("aria-label", t("tab.actionsFor", { title: tab.title }));
      menuButton.title = t("tab.actions");
      menuButton.append(icon("more"));
      menuButton.addEventListener("click", (event) => {
        event.stopPropagation();
        openTabMenu(tab.id, menuButton, { vertical: true });
      });

      item.append(button, menuButton);
      fragment.append(item);
    }
    list.replaceChildren(fragment);
    restoreRailFocus(list, focused);
  }

  function updateDocRow(doc, row) {
    if (!row && deferRailRender()) return;
    row ??= els.docList.querySelector(`[data-doc-id="${CSS.escape(doc.id)}"]`);
    if (!row) return;

    row.querySelector(".doc-name").textContent = doc.title;
    row.querySelector(".doc-count").textContent = doc.tabs.length;
    row.setAttribute("aria-label", t("doc.rowLabel", { title: doc.title, count: doc.tabs.length }));
    row.title = `${doc.title}\n${relativeTime(doc.updatedAt)}`;
    row.previousElementSibling.setAttribute("aria-label", t("doc.tabsFor", { title: doc.title }));
    row.nextElementSibling.setAttribute("aria-label", t("doc.actionsFor", { title: doc.title }));
  }

  function refreshRailAfterRename(doc) {
    if (railSearchText(els.docSearch.value)) renderRail();
    else refreshRailAfterEdit(doc);
  }

  function refreshRailAfterEdit(doc) {
    if (deferRailRender()) return;
    const query = railSearchText(els.docSearch.value);
    const ordered = sortedDocuments().filter((item) => railSearchResult(item, query).visible);
    const rows = els.docList.children;
    if (ordered.length !== rows.length || ordered.some((item, index) => rows[index].dataset.railDocId !== item.id)) {
      renderRail();
    } else {
      updateDocRow(doc);
    }
  }

  /* ---------- Tabs ---------- */

  function renderTabs() {
    const rendered = NT.ui.boundary("editor.tabs", els.tabs, renderTabsContent, {
      onRetry: renderTabs,
    });
    tabSearch.refresh();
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
      tabButton.title = t("tab.titleHint", { title: tab.title });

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
      more.title = t("tab.actions");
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

    const activeButton = activeTab
      ? document.getElementById(`tab-${activeTab.id}`)
      : null;
    if (activeButton) {
      requestAnimationFrame(() => {
        activeButton.scrollIntoView({ block: "nearest", inline: "nearest" });
      });
    }
  }

  function setActiveTab(tabId, { focus = "editor", atEnd = false } = {}) {
    const doc = getActiveDoc();
    if (!doc) return;

    const tab = doc.tabs.find((candidate) => candidate.id === tabId);
    if (!tab) return;

    if (doc.activeTabId !== tab.id) {
      saveCurrentViewState();
      // 切り替えは編集ではないので updatedAt（一覧の並び順）は変えない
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
      imageZones.clear();
      els.documentStats.textContent = "";
      setProblems(null);
      return;
    }

    const model = getOrCreateModel(tab);

    if (editor.getModel() !== model) {
      if (currentModelTabId && editor.getModel()) {
        viewStates.set(currentModelTabId, editor.saveViewState());
      }

      editor.setModel(model);
      applyYamlLanguageConfiguration();
      imageZones.clear();
      imageZones.schedule(0);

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
      imageZones.schedule();
    }
    if (doc.id === state.activeDocumentId) tabSearch.refresh();

    refreshRailAfterEdit(doc);
    scheduleSave();
  }

  function disposeTabModel(tabId) {
    const model = models.get(tabId);
    if (!model) return;

    if (editor?.getModel() === model) {
      editor.setModel(null);
      currentModelTabId = null;
      imageZones.clear();
    }

    model.dispose();
    models.delete(tabId);
    viewStates.delete(tabId);
  }

  function addTab() {
    const doc = getActiveDoc();
    if (!doc) return;

    saveCurrentViewState();

    const tab = createTab(nextTabNumber(doc));
    doc.tabs.push(tab);
    doc.activeTabId = tab.id;
    doc.updatedAt = now();
    revision += 1;

    renderRail();
    renderTabs();
    syncEditorToActiveTab({ focus: true, atEnd: true });
    refreshRailAfterEdit(doc);
    scheduleSave();

    // 追加したらすぐ名前を付けてもらう。閉じたらエディタへ
    openRenameDialog("tab", tab.id, { added: true });
  }

  function renameTab(tabId, title, { focusEditor = false } = {}) {
    const found = findTabById(tabId);
    if (!found) return;

    const timestamp = now();
    found.tab.title = title;
    found.tab.updatedAt = timestamp;
    found.doc.updatedAt = timestamp;
    revision += 1;

    renderTabs();
    refreshRailAfterRename(found.doc);
    scheduleSave();

    requestAnimationFrame(() => {
      // タブの列から名前を変えたら、そのまま書き続けられるようエディタへ戻す
      if (focusEditor && editor) editor.focus();
      else document.getElementById(`tab-${tabId}`)?.focus();
    });
  }

  function moveTab(tabId, delta, { focusRail = false } = {}) {
    const doc = findTabById(tabId)?.doc;
    if (!doc) return;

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
      const focusTarget = focusRail
        ? els.docList.querySelector(`.doc-tab-item[data-tab-id="${CSS.escape(tabId)}"] .doc-tab-menu`)
        : document.getElementById(`tab-${tabId}`);
      focusTarget?.focus();
    });
  }

  // ドロワーでドラッグしたタブを移す（ui/rail-drag.js から）。どこへ入れるかは
  // lib/tab-move.js。開いていたタブがほかのドキュメントへ移ったら、エディタは
  // 元のドキュメントに残ったタブに切り替わる
  function moveRailTabs(tabIds, docId, beforeTabId) {
    if (readOnlyMode || saveBlocked) return;
    captureActiveContent();
    saveCurrentViewState();
    const result = NT.tabMove.moveTabs(state, tabIds, docId, beforeTabId, {
      createTab: (doc) => createTab(nextTabNumber(doc)),
      now,
    });
    if (!result.changed) return;
    revision += 1;
    renderRail();
    renderWorkspace();
    applyView();
    scheduleSave();
    requestAnimationFrame(() => {
      els.docList
        .querySelector(`.doc-tab-item[data-tab-id="${CSS.escape(result.movedIds[0])}"] .doc-tab-row`)
        ?.focus({ preventScroll: true, focusVisible: false });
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
      showSnackbar(t("tab.lastCannotDeleteNotice"));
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
      imageZones.clear();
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

    showSnackbar(t("tab.deleted", { title: tab.title }), t("common.undo"), () => {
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
    showSnackbar(t("tab.restored"));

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
      x: event.clientX,
      scrollFrame: 0,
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
      tabDrag.grabX =
        tabDrag.startX - tabDrag.item.getBoundingClientRect().left;
      tabDrag.item.classList.add("dragging");
      document.body.classList.add("tab-dragging");
    }

    event.preventDefault();
    tabDrag.x = event.clientX;
    placeDraggedTab(event.clientX);
    updateTabDragScroll();
  }

  const tabAnimations = new WeakMap();

  function tabMotion() {
    const style = getComputedStyle(els.tabs);
    return {
      duration: parseFloat(
        style.getPropertyValue("--md-sys-motion-duration-short4")
      ),
      easing: style
        .getPropertyValue("--md-sys-motion-easing-emphasized-decelerate")
        .trim(),
    };
  }

  // 並びを変える前後の位置の差を、横に滑らせて見せる（FLIP）。
  // update() で描き直しても、同じ tabId の要素どうしで動かす
  function animateTabItems(update, { skip = null } = {}) {
    const { duration, easing } = tabMotion();
    const items = () =>
      [...els.tabs.querySelectorAll(".tab-item")].filter(
        (item) => item.dataset.tabId !== skip
      );
    if (!(duration > 0)) {
      update();
      return;
    }
    const before = new Map(
      items().map((item) => [
        item.dataset.tabId,
        item.getBoundingClientRect().left,
      ])
    );
    for (const item of items()) tabAnimations.get(item)?.cancel();
    update();
    for (const item of items()) {
      const offset = (before.get(item.dataset.tabId) ?? NaN) -
        item.getBoundingClientRect().left;
      if (!Number.isFinite(offset) || Math.abs(offset) < 1) continue;
      tabAnimations.set(
        item,
        item.animate(
          [{ translate: `${offset}px 0` }, { translate: "0 0" }],
          { duration, easing }
        )
      );
    }
  }

  // ポインタの x を、タブの列の中身の座標（スクロールしても変わらない）にする
  function tabContentX(x) {
    const rect = els.tabs.getBoundingClientRect();
    return x - rect.left - els.tabs.clientLeft + els.tabs.scrollLeft;
  }

  // ドラッグ中のタブを、ポインタの位置に合わせて並べ替え、ポインタに付いて動かす
  function placeDraggedTab(x) {
    const drag = tabDrag;
    const contentX = tabContentX(x);
    const items = [...els.tabs.querySelectorAll(".tab-item")].filter(
      (item) => item !== drag.item
    );
    // 掴んだタブの中心で決める。ほかのタブは動いている途中でも、
    // 動き終わった位置（offsetLeft）で比べる
    const center = contentX - drag.grabX + drag.item.offsetWidth / 2;
    const reference =
      items.find((item) => center < item.offsetLeft + item.offsetWidth / 2) ??
      null;

    const moved = reference
      ? drag.item.nextElementSibling !== reference
      : els.tabs.lastElementChild !== drag.item;
    if (moved) {
      animateTabItems(
        () => {
          if (reference) els.tabs.insertBefore(drag.item, reference);
          else els.tabs.append(drag.item);
        },
        { skip: drag.tabId }
      );
    }

    const max = Math.max(0, els.tabs.scrollWidth - drag.item.offsetWidth);
    const left = Math.min(max, Math.max(0, contentX - drag.grabX));
    drag.item.style.translate = `${left - drag.item.offsetLeft}px 0`;
  }

  // タブの列の端（またはその外）までドラッグしたら、列を横にスクロールし続け、
  // 見えていなかったタブの先まで動かせるようにする。端に近いほど速い
  const TAB_DRAG_EDGE = 48;
  const TAB_DRAG_MAX_SPEED = 14;

  function tabDragScrollSpeed(x) {
    const rect = els.tabs.getBoundingClientRect();
    const left = rect.left + TAB_DRAG_EDGE - x;
    const right = x - (rect.right - TAB_DRAG_EDGE);
    const depth = left > 0 ? -left : right > 0 ? right : 0;
    const ratio = Math.max(-1, Math.min(1, depth / TAB_DRAG_EDGE));
    return Math.round(ratio * TAB_DRAG_MAX_SPEED);
  }

  function updateTabDragScroll() {
    if (!tabDrag?.dragging || tabDrag.scrollFrame) return;
    const step = () => {
      const drag = tabDrag;
      if (!drag?.dragging) return;
      drag.scrollFrame = 0;
      const speed = tabDragScrollSpeed(drag.x);
      if (!speed) return;
      const before = els.tabs.scrollLeft;
      els.tabs.scrollLeft = before + speed;
      if (els.tabs.scrollLeft === before) return; // 端まで来た
      placeDraggedTab(drag.x);
      drag.scrollFrame = requestAnimationFrame(step);
    };
    tabDrag.scrollFrame = requestAnimationFrame(step);
  }

  function handleTabPointerUp(event) {
    if (!tabDrag || event.pointerId !== tabDrag.pointerId) return;

    const drag = tabDrag;
    tabDrag = null;
    cancelAnimationFrame(drag.scrollFrame);

    try {
      drag.tabButton.releasePointerCapture(drag.pointerId);
    } catch (error) {
      // すでに解放されていても問題ない
      NT.reportError(error, { boundary: "editor.tabs", level: "debug" });
    }

    document.body.classList.remove("tab-dragging");

    if (!drag.dragging) {
      drag.item.classList.remove("dragging");
      return;
    }

    suppressTabClick = true;
    setTimeout(() => {
      suppressTabClick = false;
    }, 0);
    // 離した位置から、決まった位置へ滑らせて収める
    animateTabItems(() => commitTabOrder(drag.tabId));
  }

  function handleTabPointerCancel(event) {
    if (!tabDrag || event.pointerId !== tabDrag.pointerId) return;

    const drag = tabDrag;
    tabDrag = null;
    cancelAnimationFrame(drag.scrollFrame);
    document.body.classList.remove("tab-dragging");

    try {
      drag.tabButton.releasePointerCapture(drag.pointerId);
    } catch (error) {
      // 解放済みなら問題ない
      NT.reportError(error, { boundary: "editor.tabs", level: "debug" });
    }

    if (drag.dragging) animateTabItems(() => renderTabs());
    else drag.item.classList.remove("dragging");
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
      // 切り替えは編集ではないので updatedAt（一覧の並び順）は変えない
      if (tabChanged) doc.activeTabId = tab.id;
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
    railDrag.clear();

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
    els.confirmText.textContent = t("doc.confirmDelete", { title: doc.title, count: doc.tabs.length });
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
        const next = sortedDocuments()[0] ?? null;
        state.activeDocumentId = next?.id ?? null;
      }
    }

    revision += 1;

    renderRail();
    renderWorkspace();
    applyView();
    scheduleSave();
    showSnackbar(t("doc.deleted", { title: doc.title }));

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
      tabSearch.setOpen(false, { restoreFocus: false });
      els.docLayout.hidden = true;
      els.noDoc.hidden = true;
      return;
    }

    const doc = getActiveDoc();
    const hasDocuments = state.documents.length > 0;
    els.docLayout.hidden = !doc;
    els.noDoc.hidden = Boolean(doc);
    els.noDocTitle.textContent = hasDocuments
      ? t("empty.selectTitle")
      : t("empty.startTitle");
    els.noDocText.textContent = hasDocuments
      ? t("empty.selectBody")
      : t("empty.startBody");
    els.emptyNewDocLabel.textContent = hasDocuments
      ? t("empty.createNew")
      : t("empty.createFirst");

    if (!doc) {
      tabSearch.setOpen(false, { restoreFocus: false });
      if (editor?.getModel()) {
        saveCurrentViewState();
        editor.setModel(null);
        currentModelTabId = null;
      }
      imageZones.clear();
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
        ? t("rail.close")
        : t("rail.open");
      els.toggleRail.setAttribute("aria-label", label);
      els.toggleRail.title = label;
      return;
    }

    const open = els.app.dataset.rail !== "closed";
    els.toggleRail.setAttribute("aria-expanded", String(open));
    const label = open
      ? t("rail.collapse")
      : t("rail.open");
    els.toggleRail.setAttribute("aria-label", label);
    els.toggleRail.title = label;
  }

  function applyRailLayout() {
    const doc = getActiveDoc();
    const collapsed =
      !compactQuery.matches && railCollapsed && Boolean(doc);
    els.app.dataset.rail = collapsed ? "closed" : "open";
    updateRailToggle();
    updateRailOrderVisibility();
  }

  function setRailCollapsed(collapsed, { persist = true } = {}) {
    const hadFocus = els.docRail.contains(document.activeElement);
    railCollapsed = collapsed;

    if (persist) {
      saveRailPreference(RAIL_PREF_KEY, collapsed);
    }

    // ボタンで開け閉めしたときだけ動かす（読み込み直したときは、閉じた状態で出す）
    els.app.dataset.railMotion = "on";
    applyRailLayout();

    if (collapsed && hadFocus) {
      requestAnimationFrame(() => els.toggleRail.focus());
    }
  }

  function saveRailPreference(key, enabled) {
    try {
      globalThis.localStorage?.setItem(key, enabled ? "1" : "0");
    } catch (error) {
      // 設定を保存できなくても表示は切り替える
      NT.reportError(error, { boundary: "editor.prefs", level: "warn" });
    }
  }

  function openDrawer({ persist = true } = {}) {
    if (!compactQuery.matches || !getActiveDoc() || isDrawerOpen()) return;

    if (persist) {
      preferredDrawerOpen = true;
      saveRailPreference(DRAWER_PREF_KEY, true);
    }
    els.app.dataset.drawer = "open";
    els.workspace.inert = true;
    updateRailToggle();
    updateRailOrderVisibility();

    requestAnimationFrame(focusOpenedDrawer);
  }

  function focusOpenedDrawer() {
    if (!compactQuery.matches || !isDrawerOpen()) return;
    if (railRenderPending) {
      if (!els.docRail.contains(document.activeElement)) els.docSearch.focus({ preventScroll: true });
      return;
    }
    const activeRow = els.docList.querySelector('.doc-row[aria-current="true"]');
    if (activeRow && !railRowAnimations.size) {
      activeRow.focus();
      return;
    }
    const rowBounds = activeRow?.getBoundingClientRect();
    const listBounds = els.docList.getBoundingClientRect();
    const visibleRow = rowBounds && rowBounds.top >= listBounds.top && rowBounds.bottom <= listBounds.bottom;
    (visibleRow ? activeRow : els.docSearch).focus({ preventScroll: true });
  }

  // 画面移動などで一時的に閉じても、最後に選んだ開閉状態は保持する。
  function closeDrawer({ restoreFocus = true, persist = restoreFocus } = {}) {
    if (!isDrawerOpen()) return;

    if (persist) {
      preferredDrawerOpen = false;
      saveRailPreference(DRAWER_PREF_KEY, false);
    }
    els.app.dataset.drawer = "closed";
    els.workspace.inert = false;
    updateRailToggle();
    updateRailOrderVisibility();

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

  // vertical: ドロワーのタブの ⋮。並びが縦なので「上へ・下へ移動」と書く
  function openTabMenu(tabId, anchor, { vertical = false } = {}) {
    const found = findTabById(tabId);
    if (!found) return;
    const { doc, tab } = found;

    openMenu(
      anchor,
      [
        {
          label: t("tab.rename"),
          iconName: "edit",
          onSelect: () => openRenameDialog("tab", tab.id, { fromRail: vertical }),
        },
        {
          label: t(vertical ? "tab.moveUp" : "tab.moveLeft"),
          iconName: "back",
          iconClass: vertical ? "menu-icon-vertical" : "",
          disabled: doc.tabs.findIndex((candidate) => candidate.id === tab.id) === 0,
          onSelect: () => moveTab(tab.id, -1, { focusRail: vertical }),
        },
        {
          label: t(vertical ? "tab.moveDown" : "tab.moveRight"),
          iconName: "forward",
          iconClass: vertical ? "menu-icon-vertical" : "",
          disabled:
            doc.tabs.findIndex((candidate) => candidate.id === tab.id) ===
            doc.tabs.length - 1,
          onSelect: () => moveTab(tab.id, 1, { focusRail: vertical }),
        },
        {
          label: t("tab.delete"),
          iconName: "trash",
          danger: true,
          disabled: doc.tabs.length <= 1,
          title: doc.tabs.length <= 1 ? t("tab.lastCannotDelete") : "",
          onSelect: () => deleteTab(tab.id),
        },
      ],
      t("tab.actions")
    );
  }

  function openDocumentMenu(docId, anchor) {
    const doc = state.documents.find((candidate) => candidate.id === docId);
    if (!doc) return;

    openMenu(
      anchor,
      [
        {
          label: t("doc.rename"),
          iconName: "edit",
          onSelect: () => openRenameDialog("document", doc.id),
        },
        {
          label: t("common.delete"),
          iconName: "trash",
          danger: true,
          onSelect: () => requestDeleteDocument(doc.id),
        },
      ],
      t("doc.actions")
    );
  }

  function openMenu(anchor, items, label = t("menu.label")) {
    // 開いているメニューの ⋮ をもう一度押したら、閉じたままにする
    // （押した時点で handleMenuPointerDown が閉じている）
    if (menuToggledOff === anchor) {
      menuToggledOff = null;
      return;
    }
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

      button.append(icon(item.iconName ?? "note", item.iconClass ? `icon ${item.iconClass}` : "icon"));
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
    const onAnchor =
      event.target instanceof Node && Boolean(menuReturnFocus?.contains(event.target));
    if (onAnchor) {
      // このあとの click で開き直さない。click が届かなくても次の click で外す
      menuToggledOff = menuReturnFocus;
      window.addEventListener(
        "click",
        () => setTimeout(() => { menuToggledOff = null; }, 0),
        { once: true, capture: true }
      );
    }
    closeMenu({ restoreFocus: !onAnchor });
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

  function openRenameDialog(kind, id, { fromRail = false, added = false } = {}) {
    let currentTitle = "";
    let dialogTitle = "";
    let fieldLabel = "";

    if (kind === "tab") {
      const found = findTabById(id);
      if (!found) return;
      currentTitle = found.tab.title;
      dialogTitle = t("rename.tabTitle");
      fieldLabel = t("rename.tabLabel");
    } else {
      const doc = state.documents.find((candidate) => candidate.id === id);
      if (!doc) return;
      currentTitle = doc.title;
      dialogTitle = t("rename.docTitle");
      fieldLabel = t("rename.docLabel");
    }

    closeMenu({ restoreFocus: false });
    pendingRename = { kind, id, fromRail, added };
    els.renameTitle.textContent = dialogTitle;
    els.renameLabel.textContent = fieldLabel;
    els.renameInput.maxLength = kind === "document" ? 120 : 80;
    els.renameInput.value = currentTitle;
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
      if (pending.kind === "tab") {
        renameTab(pending.id, title, { focusEditor: !pending.fromRail });
        return;
      }
      renameDocument(pending.id, title);
      return;
    }

    // 追加したタブは、名前を変えずに閉じても書き始められるようエディタへ
    if (pending.added && editor) {
      requestAnimationFrame(() => editor?.focus());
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

  function openSettings() {
    closeMenu({ restoreFocus: false });
    settings.open();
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
        locale: t("locale.short"),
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
  // スキーム（ライト／ダーク）の値を読むので、切り替えのたびに作り直す
  function defineThemes() {
    const styles = getComputedStyle(document.documentElement);
    const readRole = (role) =>
      styles.getPropertyValue(`--md-sys-color-${role}`);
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
      readOnly: readOnlyMode || viewMode,
      domReadOnly: viewMode,
      readOnlyMessage: { value: t("editor.viewModeMessage") },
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
      ariaLabel: t("editor.ariaLabel"),
      contextmenu: true,
      fixedOverflowWidgets: true,
      suggest: { showWords: false },
    });
    applyViewModeToInput();
    if (viewModeAvailable) {
      // getDomNode() はモデルが無いうちは null で、textarea もタブごとに替わる。外枠で受ける
      els.editorHost.addEventListener("focusin", applyViewModeToInput, true);
      editor.onDidChangeModel(() => applyViewModeToInput());
    }
    NT.editorInput.install(editor, monaco, {
      isReadOnly: () => readOnlyMode,
      getSettings: () => settings.get(),
    });
    // 「キー: 値」の折り返しを値の位置に揃え、折り返した行での IME の表示を直す
    NT.monacoWrap?.install(editor, monaco);
    // 「"見出し: 説明":」のキーは、説明を値のように、引用符を薄く描く
    NT.describedKey?.install(editor, monaco);
    tabSearch.attachEditor();

    editor.onDidFocusEditorText(() => {
      // 初回フォーカス時にも言語設定を確実に反映する
      applyYamlLanguageConfiguration();
    });

    let bottomPadding = 0;
    const updateLayout = ({ contentWidth, height }) => {
      const padding = Math.max(0, Math.floor((height - lineHeight) / 2));
      if (padding !== bottomPadding) {
        bottomPadding = padding;
        editor.updateOptions({ padding: { top: lineHeight, bottom: padding } });
      }
      imageZones.handleLayout(contentWidth);
    };
    editor.onDidLayoutChange(updateLayout);
    updateLayout(editor.getLayoutInfo());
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
    els.documentStats.textContent = t("editor.stats", { lines: model.getLineCount(), words });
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

  /* ---------- YAML のエラー（右下の ☒ 件数と、その一覧） ---------- */

  function setProblems(list) {
    problems = list;
    const count = list ? list.length : 0;
    els.problemsButton.hidden = list === null;
    els.problemsButton.dataset.count = String(count);
    els.problemsCount.textContent = String(count);
    const label = count ? t("problems.count", { count }) : t("problems.noneLabel");
    els.problemsButton.setAttribute("aria-label", label);
    els.problemsButton.title = label;
    if (list === null) closeProblems();
    if (!els.problemsPanel.hidden) renderProblemList();
  }

  function renderProblemList() {
    const list = problems || [];
    els.problemsEmpty.hidden = list.length > 0;
    els.problemsList.replaceChildren(
      ...list.map((problem) => {
        const item = document.createElement("li");
        const button = document.createElement("button");
        button.type = "button";
        button.className = "problems-item";
        const where = document.createElement("span");
        where.className = "problems-where";
        where.textContent = t("problems.line", { line: problem.line });
        const message = document.createElement("span");
        message.className = "problems-message";
        message.textContent = problem.message;
        button.append(where, message);
        button.addEventListener("click", () => jumpToProblem(problem));
        item.append(button);
        return item;
      })
    );
  }

  function openProblems() {
    renderProblemList();
    els.problemsPanel.hidden = false;
    els.problemsButton.setAttribute("aria-expanded", "true");
    const first = els.problemsList.querySelector("button");
    (first || els.problemsPanel).focus?.();
  }

  function closeProblems({ restoreFocus = false } = {}) {
    if (els.problemsPanel.hidden) return;
    els.problemsPanel.hidden = true;
    els.problemsButton.setAttribute("aria-expanded", "false");
    if (restoreFocus) els.problemsButton.focus();
  }

  function jumpToProblem(problem) {
    closeProblems();
    if (!editor) return;
    const model = editor.getModel();
    if (!model) return;
    const lineNumber = Math.min(Math.max(problem.line, 1), model.getLineCount());
    const column = Math.min(Math.max(problem.column, 1), model.getLineMaxColumn(lineNumber));
    editor.setPosition({ lineNumber, column });
    editor.revealPositionInCenterIfOutsideViewport({ lineNumber, column });
    editor.focus();
  }

  function bindProblemEvents() {
    els.problemsButton.addEventListener("click", () => {
      if (els.problemsPanel.hidden) openProblems();
      else closeProblems();
    });
    els.problems.addEventListener("keydown", (event) => {
      if (event.key === "Escape" && !els.problemsPanel.hidden) {
        event.preventDefault();
        event.stopPropagation();
        closeProblems({ restoreFocus: true });
        return;
      }
      if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;
      const items = [...els.problemsList.querySelectorAll("button")];
      if (!items.length || els.problemsPanel.hidden) return;
      event.preventDefault();
      const index = items.indexOf(document.activeElement);
      const step = event.key === "ArrowDown" ? 1 : -1;
      items[(index + step + items.length) % items.length].focus();
    });
    // 一覧の外を押したら閉じる
    document.addEventListener("pointerdown", (event) => {
      if (!els.problems.contains(event.target)) closeProblems();
    });
  }

  function validateNow(model) {
    if (!model || model.isDisposed()) return;
    const text = model.getValue();
    updateDocumentStats(model, text);
    const yaml = globalThis.jsyaml;
    if (!yaml || !monaco) {
      setProblems(null);
      return;
    }

    try {
      yaml.loadAll(text, { schema: yaml.DEFAULT_SCHEMA });
      monaco.editor.setModelMarkers(model, VALIDATION_OWNER, []);
      if (model === editor?.getModel()) setProblems([]);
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
      const message = NT.yamlErrors
        .translate(String(error?.reason || error?.message || "").split("\n")[0])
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
        setProblems([{ line, column, message }]);
      }
    }
  }

  /* ---------- Events ---------- */

  function bindStaticEvents() {
    els.newDoc.addEventListener("click", addDocument);
    els.emptyNewDoc.addEventListener("click", addDocument);
    els.addTab.addEventListener("click", addTab);
    els.toggleRail.addEventListener("click", toggleRailPanel);
    els.drawerClose.addEventListener("click", () => closeDrawer());
    els.drawerScrim.addEventListener("click", () => closeDrawer());
    els.openHelp.addEventListener("click", openHelp);
    if (viewModeAvailable) {
      applyViewModeToInput();
      els.editModeRow.hidden = false;
      els.editMode.checked = !viewMode;
      els.editMode.addEventListener("change", () => setViewMode(!els.editMode.checked));
    }
    els.openSettings.addEventListener("click", openSettings);
    settings.bindEvents();
    els.reloadPage.addEventListener("click", () => location.reload());
    els.vaultStatus.addEventListener("click", openSaveDetails);
    bindProblemEvents();
    els.saveDetailsAi.addEventListener("click", () => {
      els.saveDetails.close();
      openSettings();
    });
    els.saveDetailsChange.addEventListener("click", () => {
      els.saveDetails.close();
      locationDialog.requestLocationSettings();
    });

    tabSearch.bindEvents();
    railDrag.bindEvents();

    // 検索で見えなくなったタブを選んだまま運ばないよう、選択は外す
    els.docSearch.addEventListener("input", () => {
      railDrag.clear();
      renderRail();
    });
    NT.searchClear.attach(els.docSearch, document.getElementById("doc-search-clear"));
    NT.searchClear.attach(document.getElementById("tab-search-input"), document.getElementById("tab-search-clear"));
    els.docSearch.addEventListener("keydown", (event) => {
      if (isImeKey(event)) return;
      if (event.key === "Escape" && els.docSearch.value) {
        event.preventDefault();
        event.stopPropagation();
        els.docSearch.value = "";
        els.docSearch.dispatchEvent(new Event("input", { bubbles: true }));
      }
    });

    els.renameInput.addEventListener("keydown", (event) => {
      if (event.key !== "Enter" || isImeKey(event)) return;

      event.preventDefault();
      const title = els.renameInput.value.trim();
      if (!title) {
        els.renameInput.setCustomValidity(t("rename.required"));
        els.renameInput.reportValidity();
        return;
      }

      els.renameInput.setCustomValidity("");
      els.renameDialog.close("ok");
    });

    els.renameInput.addEventListener("input", () => {
      els.renameInput.setCustomValidity("");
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
    els.tabs.addEventListener("pointerdown", handleTabPointerDown);
    // 動かしたタブは並べ替えのたびに DOM の中を移るので、ポインタのキャプチャが
    // 外れることがある。タブの列の外で離しても終わらせるよう、window で受ける
    window.addEventListener("pointermove", handleTabPointerMove, {
      passive: false,
    });
    window.addEventListener("pointerup", handleTabPointerUp);
    window.addEventListener("pointercancel", handleTabPointerCancel);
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

    imageZones.bindEvents();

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


    document.addEventListener("keydown", handleGlobalKeydown);
    document.addEventListener("keydown", tabSearch.handleFindShortcut, true);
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
      imageZones.revokeObjectUrls();
    });

    compactQuery.addEventListener("change", () => {
      if (!compactQuery.matches) {
        closeDrawer({ restoreFocus: false });
      } else if (preferredDrawerOpen) {
        openDrawer({ persist: false });
      } else if (
        getActiveDoc() &&
        els.docRail.contains(document.activeElement)
      ) {
        requestAnimationFrame(() => els.toggleRail.focus());
      }
      applyRailLayout();
      applyView();
    });

    darkQuery.addEventListener("change", updateTheme);
  }

  // Chrome のメニューに奪われない範囲で ⌘Y / Ctrl+Y をやり直しに割り当てる
  function handleRedoShortcut(event) {
    if (event.defaultPrevented || event.isComposing) return;
    if (NT.ui.modifiers(event) !== "Mod") return;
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

    const mods = NT.ui.modifiers(event);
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
      mods === "Mod" &&
      event.key.toLowerCase() === "s"
    ) {
      event.preventDefault();
      runInBackground(saveNow(), "editor.save");
      return;
    }

    if (anyDialogOpen()) return;
    if (!els.contextMenu.hidden) return;

    if (event.key === "Escape" && isDrawerOpen()) {
      event.preventDefault();
      closeDrawer();
      return;
    }

    if (
      mods === "Mod" &&
      event.key.toLowerCase() === "b"
    ) {
      event.preventDefault();
      toggleRailPanel();
      return;
    }

    if (
      !isDrawerOpen() &&
      mods === "Alt"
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
      (mods === "" || mods === "Shift")
    ) {
      if (inEditor || inField) return;
      event.preventDefault();
      openHelp();
      return;
    }

    if (
      event.key === "/" &&
      (mods === "" || mods === "Shift")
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
    els.appVersion.textContent = version ? t("rail.version", { version }) : t("rail.devVersion");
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
      state.activeDocumentId = sortedDocuments()[0].id;
    }
  }

  /* ---------- Surface (tab / side panel) and single-writer lock ---------- */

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
        showSnackbar(t("app.openInTabUnsaved"), "", null, 6000);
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
      showSnackbar(t("app.openInTabFailed"), "", null, 6000);
    }
  }

  // Monaco は読み取り専用でも内部の textarea にフォーカスを入れる（タップやタブの切り替え）。
  // Android はそこでキーボードを出すので、閲覧モードの間は textarea を readonly・inputmode="none" にする。
  // Monaco は設定が変わるたびに readonly を付け直し（domReadOnly が無いと外す）、タブを替えると
  // textarea ごと作り直すので、domReadOnly を閲覧モードに合わせ、inputmode はタブを替えたときと
  // フォーカスのたびに付け直す
  function applyViewModeToInput() {
    // Monaco はモデル（タブ）を替えるたびに textarea を作り直すので、毎回 editorHost から探す
    const input = els.editorHost?.querySelector(".monaco-editor textarea");
    if (!input) return;
    if (viewMode) {
      input.setAttribute("inputmode", "none");
      input.setAttribute("readonly", "");
    } else {
      input.removeAttribute("inputmode");
      if (!readOnlyMode) input.removeAttribute("readonly");
    }
  }

  function setViewMode(next) {
    viewMode = next;
    editor?.updateOptions({ readOnly: readOnlyMode || viewMode, domReadOnly: viewMode });
    applyViewModeToInput();
    if (viewMode) {
      // 開いているキーボードを閉じる
      if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
    } else {
      closeDrawer({ restoreFocus: false });
      editor?.focus();
    }
  }

  function enterReadOnly() {
    if (readOnlyMode) return;
    readOnlyMode = true;
    imageZones.finishRemoval();
    imageZones.cancelResize();
    saveBlocked = true;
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
    for (const slot of document.querySelectorAll(".save-indicator")) {
      slot.replaceWith(NT.saveIcon.create());
    }
    updateVersion();
    await detectSurface();
    bindLockUi();
    await settings.load();

    const lockApi = NT.editorLock;
    if (lockApi?.create) {
      editorLock = lockApi.create({
        onRelease: releaseForNewerInstance,
        onLost: enterReadOnly,
      });
      await editorLock.acquire();
    }
    // 読み込みのあいだに来た変更の知らせも取りこぼさない（読み込み後に処理する）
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
    if (preferredDrawerOpen) openDrawer({ persist: false });
    applyView();
    startVaultSync();

    if (vaultImported) {
      showSnackbar(
        t("save.movedToFolder"),
        "",
        null,
        9000
      );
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
        requestAnimationFrame(() => {
          if (!isDrawerOpen()) editor?.focus();
        });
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
