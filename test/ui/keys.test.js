"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { detectPlatform, formatKeys, isMac, modifiers } = require("../../ui/keys.js");

test("detectPlatform prefers userAgentData, then platform, then userAgent", () => {
  assert.equal(detectPlatform({ userAgentData: { platform: "macOS" } }), "mac");
  assert.equal(detectPlatform({ userAgentData: { platform: "Windows" } }), "windows");
  assert.equal(detectPlatform({ userAgentData: { platform: "Linux" } }), "linux");
  assert.equal(detectPlatform({ userAgentData: { platform: "Chrome OS" } }), "chromeos");
  assert.equal(detectPlatform({ platform: "MacIntel" }), "mac");
  assert.equal(detectPlatform({ platform: "Win32" }), "windows");
  assert.equal(detectPlatform({ platform: "Linux x86_64" }), "linux");
  assert.equal(
    detectPlatform({ userAgent: "Mozilla/5.0 (X11; CrOS x86_64 14541.0.0)" }),
    "chromeos"
  );
  assert.equal(detectPlatform({}), "windows");
});

test("formatKeys uses Apple symbols without separators on macOS", () => {
  assert.equal(formatKeys("Mod+Shift+Z", "mac"), "⌘⇧Z");
  assert.equal(formatKeys("Alt+Up", "mac"), "⌥↑");
  assert.equal(formatKeys("Mod+Enter", "mac"), "⌘↩");
  assert.equal(formatKeys("Ctrl+S", "mac"), "⌃S");
  assert.equal(formatKeys("Mod+/", "mac"), "⌘/");
});

test("formatKeys uses Ctrl / Alt / Shift joined with + elsewhere", () => {
  for (const platform of ["windows", "linux", "chromeos"]) {
    assert.equal(formatKeys("Mod+Shift+Z", platform), "Ctrl+Shift+Z");
    assert.equal(formatKeys("Alt+Down", platform), "Alt+↓");
    assert.equal(formatKeys("Mod+Enter", platform), "Ctrl+Enter");
  }
});

test("formatKeys leaves single keys as they are", () => {
  assert.equal(formatKeys("?", "mac"), "?");
  assert.equal(formatKeys("?", "windows"), "?");
  assert.equal(formatKeys("Esc", "linux"), "Esc");
});

test("isMac is true only for macOS", () => {
  assert.equal(isMac("mac"), true);
  assert.equal(isMac("windows"), false);
});

// all 16 combinations of meta, ctrl, alt, shift
function allCombos() {
  const out = [];
  for (let n = 0; n < 16; n++) {
    out.push({
      metaKey: Boolean(n & 1),
      ctrlKey: Boolean(n & 2),
      altKey: Boolean(n & 4),
      shiftKey: Boolean(n & 8),
    });
  }
  return out;
}

test("modifiers names the held modifiers, treating meta and ctrl alike", () => {
  assert.equal(modifiers({}), "");
  assert.equal(modifiers({ metaKey: true }), "Mod");
  assert.equal(modifiers({ ctrlKey: true }), "Mod");
  assert.equal(modifiers({ metaKey: true, ctrlKey: true }), "Mod");
  assert.equal(modifiers({ altKey: true }), "Alt");
  assert.equal(modifiers({ shiftKey: true }), "Shift");
  assert.equal(modifiers({ ctrlKey: true, shiftKey: true }), "Mod+Shift");
  assert.equal(modifiers({ metaKey: true, altKey: true }), "Mod+Alt");
  assert.equal(modifiers({ altKey: true, shiftKey: true }), "Alt+Shift");
  assert.equal(
    modifiers({ metaKey: true, altKey: true, shiftKey: true }),
    "Mod+Alt+Shift"
  );
});

test("modifiers matches the old hand-written checks on all 16 combinations", () => {
  for (const e of allCombos()) {
    const label = JSON.stringify(e);
    // ⌘/Ctrl only (no Alt or Shift)
    assert.equal(
      modifiers(e) === "Mod",
      (e.metaKey || e.ctrlKey) && !e.altKey && !e.shiftKey,
      label
    );
    // Alt only
    assert.equal(
      modifiers(e) === "Alt",
      e.altKey && !e.metaKey && !e.ctrlKey && !e.shiftKey,
      label
    );
    // nothing held
    assert.equal(
      modifiers(e) === "",
      !e.altKey && !e.ctrlKey && !e.metaKey && !e.shiftKey,
      label
    );
    // no ⌘/Ctrl/Alt (Shift is ignored)
    assert.equal(
      ["", "Shift"].includes(modifiers(e)),
      !e.metaKey && !e.ctrlKey && !e.altKey,
      label
    );
  }
});
