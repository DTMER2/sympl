"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { setupCommand, failureMessage, KNOWN_IDS } = require("../../lib/host-setup.js");

const STORE = "pfbddaaongacnhaglbjgddahlojgjkif";
const DEV = "afehoaifemgpgikhogbbpghmlhkfcfjp";

test("setupCommand: ストア版には ID を付けない", () => {
  assert.equal(setupCommand(STORE), "npx sympl-host setup");
  assert.equal(setupCommand(""), "npx sympl-host setup");
});

test("setupCommand: 手元で読み込んだ版には自分の ID を付ける", () => {
  assert.equal(setupCommand(DEV), `npx sympl-host setup --extension-id ${DEV}`);
});

const HOST_SETUP = path.join(__dirname, "../../mcp/lib/setup/chrome.js");

// lactam6/sympl has no mcp/, so check this only in the dev repository
test("KNOWN_IDS は sympl-host setup の既定の ID と同じ", { skip: !fs.existsSync(HOST_SETUP) }, () => {
  const source = fs.readFileSync(HOST_SETUP, "utf8");
  const ids = [...source.matchAll(/_EXTENSION_ID = "([a-p]{32})"/g)].map((m) => m[1]);
  assert.deepEqual([...ids].sort(), [...KNOWN_IDS].sort());
});

test("failureMessage: Chrome の理由を次にすることに直す", () => {
  assert.match(
    failureMessage({ code: "HOST_UNAVAILABLE", message: "Specified native messaging host not found." }),
    /見つかりません/
  );
  const forbidden = failureMessage(
    { code: "HOST_UNAVAILABLE", message: "Access to the specified native messaging host is forbidden." },
    DEV
  );
  assert.match(forbidden, new RegExp(`--extension-id ${DEV}`));
  assert.match(failureMessage({ code: "HOST_UNAVAILABLE", message: "Native host has exited." }), /起動できません/);
  assert.match(failureMessage({ code: "HOST_TIMEOUT", message: "x" }), /返事がありません/);
  assert.equal(failureMessage({ message: "boom" }), "つながりませんでした（boom）。");
});
