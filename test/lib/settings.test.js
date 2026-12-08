"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const settings = require("../../lib/settings.js");

test("the settings live under sympl.settings", () => {
  assert.equal(settings.KEY, "sympl.settings");
});

test("nothing stored gives the defaults: conversion on, half-width off", () => {
  assert.deepEqual(settings.normalize(undefined), { autoConvert: true, halfWidthColon: false, enterColon: "keys" });
  assert.deepEqual(settings.normalize(null), { autoConvert: true, halfWidthColon: false, enterColon: "keys" });
  assert.deepEqual(settings.normalize("broken"), { autoConvert: true, halfWidthColon: false, enterColon: "keys" });
});

test("stored switches are read; anything else falls back to the default", () => {
  assert.deepEqual(
    settings.normalize({ autoConvert: false, halfWidthColon: true }),
    { autoConvert: false, halfWidthColon: true, enterColon: "keys" }
  );
  assert.deepEqual(
    settings.normalize({ autoConvert: "no", halfWidthColon: 1, extra: 3 }),
    { autoConvert: true, halfWidthColon: false, enterColon: "keys" }
  );
});

test("half-width conversion counts only while conversion is on", () => {
  assert.equal(settings.convertsHalfWidth({ autoConvert: true, halfWidthColon: true }), true);
  assert.equal(settings.convertsHalfWidth({ autoConvert: false, halfWidthColon: true }), false);
  assert.equal(settings.convertsHalfWidth({ autoConvert: true, halfWidthColon: false, enterColon: "keys" }), false);
});

test("enterColon is one of keys / always / off; anything else is keys", () => {
  for (const mode of ["keys", "always", "off"]) {
    assert.equal(settings.normalize({ enterColon: mode }).enterColon, mode);
  }
  for (const bad of ["sometimes", true, 1, null]) {
    assert.equal(settings.normalize({ enterColon: bad }).enterColon, "keys");
  }
});

test("Enter adds ': ' only while conversion is on", () => {
  assert.equal(settings.enterColonMode({ autoConvert: true, enterColon: "always" }), "always");
  assert.equal(settings.enterColonMode({ autoConvert: false, enterColon: "always" }), "off");
});
