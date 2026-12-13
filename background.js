/*
 * Sympl service worker. Opening the notes (side panel from the toolbar icon,
 * "open in tab" from its context menu or the panel) lives in
 * lib/editor-launcher.js, shared with My New Tab.
 * A tab is opened on install, because a side panel needs a user gesture.
 */
importScripts("locales/ja.js", "lib/i18n.js", "lib/errors.js", "lib/editor-launcher.js");

NT.installGlobalHandlers(self, "sw");
NT.editorLauncher.install({ openOnInstall: true });
