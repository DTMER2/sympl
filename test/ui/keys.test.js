"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { detectPlatform, formatKeys, isMac } = require("../../ui/keys.js");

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
