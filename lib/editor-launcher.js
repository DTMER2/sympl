/*
 * How the notes editor (editor.html) is opened, shared by the service workers
 * of Sympl and My New Tab.
 * - The toolbar icon (and its _execute_action shortcut) opens the side panel:
 *   setPanelBehavior makes Chrome toggle it, so there is no action.onClicked.
 * - The action's context menu "open in tab" and the panel's button (message
 *   "sympl:open-in-tab") open the notes in a tab.
 * Only one place may edit at a time (see lib/editor-lock.js); the others are
 * read-only, because two editors on the same notes would race on saves. So
 * only one notes tab is ever kept: an existing one is brought to the front
 * instead of opening a second. If that tab was read-only (another instance held
 * the lock), it is told with "sympl:take-over" and decides itself whether to
 * reload and become the editor.
 * runtime.getContexts needs no "tabs" permission (Chrome 116+).
 * Classic script for importScripts, after lib/errors.js.
 * Exposes NT.editorLauncher.{install, openEditor}.
 */
(function (root) {
  "use strict";
  const { t } = root.NT?.i18n ?? require("./i18n.js");

  const MENU_ID = "open-in-tab";

  function editorUrl() {
    return chrome.runtime.getURL("editor.html");
  }

  async function openEditor() {
    const contexts = await chrome.runtime.getContexts({
      contextTypes: ["TAB"],
      documentUrls: [editorUrl()],
    });
    const open = contexts.find((context) => context.tabId >= 0);
    if (!open) {
      await chrome.tabs.create({ url: editorUrl() });
      return;
    }
    await chrome.tabs.update(open.tabId, { active: true });
    await chrome.windows.update(open.windowId, { focused: true });
    try {
      await chrome.runtime.sendMessage({ type: "sympl:take-over", tabId: open.tabId });
    } catch (error) {
      // No listener, or listeners that send no reply (the editor never replies
      // to this message), are expected; anything else is not.
      const text = String(error?.message || error);
      if (!/Receiving end does not exist|message port closed/i.test(text)) throw error;
    }
  }

  function openEditorReporting(boundary) {
    openEditor().catch((error) => root.NT.reportError(error, { boundary }));
  }

  function createMenu() {
    chrome.contextMenus.removeAll(() => {
      chrome.contextMenus.create(
        { id: MENU_ID, title: t("launcher.openInTab"), contexts: ["action"] },
        () => {
          if (chrome.runtime.lastError) {
            root.NT.reportError(new Error(chrome.runtime.lastError.message), {
              boundary: "launcher.context-menu",
            });
          }
        }
      );
    });
  }

  /**
   * Registers the listeners. Call once at the service worker's top level so
   * they exist on every start. openOnInstall: open a tab on first install
   * (a side panel cannot open without a user gesture).
   */
  function install({ openOnInstall = false } = {}) {
    chrome.sidePanel
      .setPanelBehavior({ openPanelOnActionClick: true })
      .catch((error) => root.NT.reportError(error, { boundary: "launcher.side-panel" }));

    chrome.contextMenus.onClicked.addListener((info) => {
      if (info.menuItemId === MENU_ID) openEditorReporting("context-menu");
    });

    chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
      if (message?.type !== "sympl:open-in-tab") return false;
      openEditor().then(
        () => sendResponse({ ok: true }),
        (error) => {
          root.NT.reportError(error, { boundary: "launcher.open-in-tab" });
          sendResponse({ ok: false });
        }
      );
      return true;
    });

    chrome.runtime.onInstalled.addListener((details) => {
      createMenu();
      if (openOnInstall && details.reason === "install") openEditorReporting("install");
    });
  }

  const api = { install, openEditor };
  const NT = (root.NT = root.NT || {});
  NT.editorLauncher = api;
})(globalThis);
