/*
 * Sympl service worker: the toolbar icon opens the notes page.
 * If a notes tab is already open, it is brought to the front instead of
 * opening a second one (two editors on the same notes would race on saves).
 * runtime.getContexts needs no "tabs" permission (Chrome 116+).
 */
importScripts("lib/errors.js");

NT.installGlobalHandlers(self, "sw");

const EDITOR_URL = chrome.runtime.getURL("editor.html");

async function openEditor() {
  const contexts = await chrome.runtime.getContexts({
    contextTypes: ["TAB"],
    documentUrls: [EDITOR_URL],
  });
  const open = contexts.find((context) => context.tabId >= 0);
  if (open) {
    await chrome.tabs.update(open.tabId, { active: true });
    await chrome.windows.update(open.windowId, { focused: true });
    return;
  }
  await chrome.tabs.create({ url: EDITOR_URL });
}

function openEditorReporting(boundary) {
  openEditor().catch((error) => NT.reportError(error, { boundary }));
}

chrome.action.onClicked.addListener(() => openEditorReporting("action"));

chrome.runtime.onInstalled.addListener((details) => {
  if (details.reason === "install") openEditorReporting("install");
});
