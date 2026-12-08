"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { monacoTheme } = require("../../ui/monaco-theme.js");

const LIGHT = {
  primary: "#266958",
  secondary: "#49645b",
  tertiary: "#2e6578",
  error: "#ba1a1a",
  "on-surface": "#171d1b",
  "on-surface-variant": "#3d4945",
  outline: "#6c7a75",
  "outline-variant": "#bbcac5",
  "secondary-container": "#cbe9df",
  "primary-container": "#acf0db",
  "surface-container-lowest": "#ffffff",
  "surface-container-low": "#eef5f3",
  "surface-container": "#e8efed",
};
const read = (role) => LIGHT[role] ?? "";

test("monacoTheme builds colors from the M3 color roles", () => {
  const theme = monacoTheme(read, { dark: false });
  assert.equal(theme.base, "vs");
  assert.equal(theme.colors["editor.background"], "#ffffff");
  assert.equal(theme.colors["editor.foreground"], "#171d1b");
  assert.equal(theme.colors["editorCursor.foreground"], "#266958");
  assert.equal(theme.colors["editorError.foreground"], "#ba1a1a");
  assert.equal(theme.colors["editorWidget.background"], "#e8efed");
  assert.match(theme.colors["editor.selectionBackground"], /^#cbe9df[0-9a-f]{2}$/);
});

test("monacoTheme token rules use hex without # and the key color is primary", () => {
  const theme = monacoTheme(read, { dark: false });
  const type = theme.rules.find((r) => r.token === "type.yaml");
  assert.equal(type.foreground, "266958");
  assert.ok(theme.rules.every((r) => !String(r.foreground).startsWith("#")));
});

test("monacoTheme uses the dark base in dark mode", () => {
  assert.equal(monacoTheme(read, { dark: true }).base, "vs-dark");
});

test("monacoTheme rejects a missing role instead of producing an invalid color", () => {
  assert.throws(() => monacoTheme(() => "", { dark: false }), /--md-sys-color-/);
});

// outline is for non-text at 3:1. Text (line numbers, comments) uses on-surface-variant
// to keep 4.5:1
test("monacoTheme draws text (line numbers, comments) with a text role, not outline", () => {
  const theme = monacoTheme(read, { dark: false });
  assert.equal(theme.colors["editorLineNumber.foreground"], "#3d4945");
  const comment = theme.rules.find((r) => r.token === "comment.yaml");
  assert.equal(comment.foreground, "3d4945");
});
