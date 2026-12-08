"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const copy = require("../../ui/copy.js");

test("exportFilename joins document and tab titles and ends in .yaml", () => {
  assert.equal(copy.exportFilename("買い物", "タブ 1"), "買い物 - タブ 1.yaml");
});

test("exportFilename replaces characters that are not allowed in file names", () => {
  assert.equal(copy.exportFilename('a/b:c*?"<>|', "t\\1"), "a_b_c______ - t_1.yaml");
});

test("exportFilename falls back when titles are empty or missing", () => {
  assert.equal(copy.exportFilename("", null), "Sympl.yaml");
  assert.equal(copy.exportFilename("  ", "メモ"), "メモ.yaml");
});

test("searchEmptyMessage quotes the query", () => {
  assert.equal(copy.searchEmptyMessage("  会議 "), "「会議」に一致するドキュメントやタブはありません。");
});

test("shortcutNote names the assigned keys", () => {
  const note = copy.shortcutNote({ tempChat: "⌥G", transcription: "⌥T" });
  assert.match(note, /⌥G \/ ⌥T を使ってください/);
  assert.doesNotMatch(note, /Alt\+G/);
  assert.match(note, /chrome:\/\/extensions\/shortcuts/);
});

test("shortcutNote lists only assigned keys", () => {
  const note = copy.shortcutNote({ tempChat: "Alt+G", transcription: null });
  assert.match(note, /うまくいかない場合は Alt\+G を使ってください/);
});

test("shortcutNote asks to assign keys when none are set", () => {
  const note = copy.shortcutNote({ tempChat: null, transcription: null });
  assert.match(note, /キーを割り当ててください/);
});

test("shortcutNote uses the OS defaults when the keys cannot be read", () => {
  const mac = copy.shortcutNote(null, "mac");
  assert.match(mac, /^⌘T の直後は/);
  assert.match(mac, /⌥G \/ ⌥T を使ってください/);
  assert.doesNotMatch(mac, /Ctrl|Alt|Option/);

  const windows = copy.shortcutNote(null, "windows");
  assert.match(windows, /^Ctrl\+T の直後は/);
  assert.match(windows, /Alt\+G \/ Alt\+T を使ってください/);
  assert.doesNotMatch(windows, /⌘|⌥|macOS/);
});

test("shortcutNote names the new-tab key for the OS", () => {
  assert.match(copy.shortcutNote({ tempChat: "⌥G", transcription: "⌥T" }, "mac"), /^⌘T の直後は/);
  assert.match(copy.shortcutNote({ tempChat: "Alt+G", transcription: "Alt+T" }, "linux"), /^Ctrl\+T の直後は/);
});
